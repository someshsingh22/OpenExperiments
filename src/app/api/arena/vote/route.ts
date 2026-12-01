export const runtime = "edge";

import { getDB } from "@/db";
import { arenaVotes, arenaMatchups, hypotheses } from "@/db/schema";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { arenaVoter, parseNewPairId, parsePresentedMatchupId } from "@/lib/arena-pairing";
import {
  claimedRefit,
  inBackground,
  recordVoteForRefit,
  runClaimedRefit,
} from "@/lib/arena-ranking";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { rejectBearer } from "@/lib/agent";

export async function POST(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const limited = await enforceRateLimit(request, RATE_LIMITS.vote);
  if (limited) return limited;
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return Response.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  const origin = request.headers.get("origin");
  if (
    (origin !== null && origin !== new URL(request.url).origin) ||
    request.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site"
  ) {
    return Response.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Body must be a JSON object" }, { status: 400 });
  }
  const { matchupId, vote } = body as Record<string, unknown>;

  if (typeof matchupId !== "string" || typeof vote !== "string" || !matchupId || !vote) {
    return Response.json({ error: "matchupId and vote are required" }, { status: 400 });
  }

  if (!["a", "b", "tie", "both_weak"].includes(vote)) {
    return Response.json({ error: "vote must be a, b, tie, or both_weak" }, { status: 400 });
  }

  const { baseId, reversed } = parsePresentedMatchupId(matchupId);
  // Votes are stored relative to the matchup row, not the on-screen order.
  const stored = reversed && vote === "a" ? "b" : reversed && vote === "b" ? "a" : vote;
  const voter = await arenaVoter(request);
  const db = getDB();

  const [votes, matchups] = await db.batch([
    db
      .select({ id: arenaVotes.id })
      .from(arenaVotes)
      .where(
        and(
          eq(arenaVotes.matchupId, baseId),
          voter.userId !== null
            ? eq(arenaVotes.userId, voter.userId)
            : eq(arenaVotes.voterIpHash, voter.ipHash),
        ),
      )
      .limit(1),
    db
      .select({ a: arenaMatchups.hypothesisAId, b: arenaMatchups.hypothesisBId })
      .from(arenaMatchups)
      .where(eq(arenaMatchups.id, baseId))
      .limit(1),
  ]);
  if (votes.length > 0) {
    return Response.json({ error: "Already voted on this matchup" }, { status: 409 });
  }

  let pair = matchups[0];
  if (!pair) {
    // First vote on a pair served on the fly: it must still be a valid pairing
    // that has no row under another ID (e.g. one seeded by the launch script).
    const ids = parseNewPairId(baseId);
    if (!ids) return Response.json({ error: "Matchup not found" }, { status: 404 });
    const [a, b] = ids;
    const [members, existing] = await db.batch([
      db
        .select({ problemStatement: hypotheses.problemStatement })
        .from(hypotheses)
        .where(and(inArray(hypotheses.id, ids), eq(hypotheses.phase, "live"))),
      db
        .select({ id: arenaMatchups.id })
        .from(arenaMatchups)
        .where(
          or(
            and(eq(arenaMatchups.hypothesisAId, a), eq(arenaMatchups.hypothesisBId, b)),
            and(eq(arenaMatchups.hypothesisAId, b), eq(arenaMatchups.hypothesisBId, a)),
          ),
        )
        .limit(1),
    ]);
    if (
      members.length !== 2 ||
      members[0].problemStatement !== members[1].problemStatement ||
      existing.length > 0
    ) {
      return Response.json({ error: "Matchup not found" }, { status: 404 });
    }
    pair = { a, b };
  }

  const now = Math.floor(Date.now() / 1000);

  // Build the counter update (both_weak bumps only total_votes).
  const base = {
    totalVotes: sql`${arenaMatchups.totalVotes} + 1`,
    updatedAt: now,
  };
  const counters =
    stored === "a"
      ? { ...base, votesA: sql`${arenaMatchups.votesA} + 1` }
      : stored === "b"
        ? { ...base, votesB: sql`${arenaMatchups.votesB} + 1` }
        : stored === "tie"
          ? { ...base, votesTie: sql`${arenaMatchups.votesTie} + 1` }
          : base;

  // One atomic D1 batch: create the row on a pair's first vote (a no-op
  // otherwise), insert the vote, bump the counters, and mark ratings dirty.
  // The unique vote indexes make a concurrent double-vote fail here rather
  // than slip past the check above (TOCTOU). Ratings are refit in aggregate
  // at most every REFIT_INTERVAL_SECONDS, not per vote.
  let counts: { totalVotes: number; votesA: number; votesB: number; votesTie: number };
  let marker: { windowStart: number; count: number } | undefined;
  try {
    const [, , updated, markers] = await db.batch([
      db
        .insert(arenaMatchups)
        .values({
          id: baseId,
          hypothesisAId: pair.a,
          hypothesisBId: pair.b,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing(),
      db.insert(arenaVotes).values({
        id: crypto.randomUUID(),
        matchupId: baseId,
        userId: voter.userId,
        voterIpHash: voter.ipHash,
        vote: stored,
        createdAt: now,
      }),
      db.update(arenaMatchups).set(counters).where(eq(arenaMatchups.id, baseId)).returning({
        totalVotes: arenaMatchups.totalVotes,
        votesA: arenaMatchups.votesA,
        votesB: arenaMatchups.votesB,
        votesTie: arenaMatchups.votesTie,
      }),
      recordVoteForRefit(db, now),
    ]);
    counts = updated[0];
    marker = markers[0];
  } catch (err) {
    if (err instanceof Error && err.message.includes("UNIQUE")) {
      return Response.json({ error: "Already voted on this matchup" }, { status: 409 });
    }
    throw err;
  }

  if (claimedRefit(marker, now)) await inBackground(() => runClaimedRefit(db));

  return Response.json({
    data: {
      id: matchupId,
      totalVotes: counts.totalVotes,
      votesA: reversed ? counts.votesB : counts.votesA,
      votesB: reversed ? counts.votesA : counts.votesB,
      votesTie: counts.votesTie,
    },
  });
}
