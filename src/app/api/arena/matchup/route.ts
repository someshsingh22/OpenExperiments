export const runtime = "edge";

import { getDB } from "@/db";
import { arenaMatchups, arenaVotes, hypotheses, rateLimits } from "@/db/schema";
import { and, eq, inArray, or } from "drizzle-orm";
import { cachedQuery } from "@/lib/edge-cache";
import {
  arenaVoter,
  loadArenaPool,
  newPairId,
  presentMatchupId,
  samplePairs,
} from "@/lib/arena-pairing";
import {
  REFIT_KEY,
  claimRefitIfDue,
  inBackground,
  refitDue,
  runClaimedRefit,
} from "@/lib/arena-ranking";
import { loadLlmCampaign, preferredLlmPairs } from "@/lib/llm-alignment";

/** Pairs fetched per request so one this voter already judged can be skipped. */
const CANDIDATES = 4;
const POOL_TTL_SECONDS = 60;

export async function GET(request: Request) {
  const db = getDB();
  const { searchParams } = new URL(request.url);
  const filters = {
    domains: [...new Set(searchParams.getAll("domain").filter(Boolean))].sort(),
  };
  const poolKey = `arena:pool:v2:${JSON.stringify(filters.domains)}`;
  const [pool, voter, campaign] = await Promise.all([
    cachedQuery(poolKey, POOL_TTL_SECONDS, () => loadArenaPool(db, filters)),
    arenaVoter(request),
    loadLlmCampaign(db),
  ]);

  const preferred = await preferredLlmPairs(db, pool, voter, CANDIDATES, campaign, filters.domains);
  const preferredIds = new Set(preferred.map(([a, b]) => newPairId(a.id, b.id)));
  const candidates = [
    ...preferred,
    ...samplePairs(pool, CANDIDATES).filter(([a, b]) => !preferredIds.has(newPairId(a.id, b.id))),
  ];
  if (candidates.length === 0) {
    return Response.json({ error: "No matchups available" }, { status: 404 });
  }

  const samePair = (x: string, y: string) =>
    or(
      and(eq(arenaMatchups.hypothesisAId, x), eq(arenaMatchups.hypothesisBId, y)),
      and(eq(arenaMatchups.hypothesisAId, y), eq(arenaMatchups.hypothesisBId, x)),
    );
  const byThisVoter = and(
    eq(arenaVotes.matchupId, arenaMatchups.id),
    voter.userId !== null
      ? eq(arenaVotes.userId, voter.userId)
      : eq(arenaVotes.voterIpHash, voter.ipHash),
  );

  // One round trip: refit marker, any existing rows for the candidate pairs
  // (with this voter's vote), and display fields for every candidate.
  const [markers, rows, details] = await db.batch([
    db
      .select({ windowStart: rateLimits.windowStart, count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.key, REFIT_KEY)),
    db
      .select({
        id: arenaMatchups.id,
        a: arenaMatchups.hypothesisAId,
        b: arenaMatchups.hypothesisBId,
        totalVotes: arenaMatchups.totalVotes,
        votesA: arenaMatchups.votesA,
        votesB: arenaMatchups.votesB,
        votesTie: arenaMatchups.votesTie,
        // Not arenaVotes.id: D1 batch rows are keyed by column name, so a
        // second "id" column would overwrite the matchup's.
        vote: arenaVotes.vote,
      })
      .from(arenaMatchups)
      .leftJoin(arenaVotes, byThisVoter)
      .where(or(...candidates.map(([x, y]) => samePair(x.id, y.id)))),
    db
      .select({
        id: hypotheses.id,
        statement: hypotheses.statement,
        domain: hypotheses.domains,
        arenaElo: hypotheses.arenaElo,
        source: hypotheses.source,
        agentName: hypotheses.agentName,
      })
      .from(hypotheses)
      .where(inArray(hypotheses.id, [...new Set(candidates.flat().map((entry) => entry.id))])),
  ]);

  const now = Math.floor(Date.now() / 1000);
  if (refitDue(markers[0], now)) {
    await inBackground(async () => {
      if (await claimRefitIfDue(db, now)) await runClaimedRefit(db);
    });
  }

  const byId = new Map(details.map((h) => [h.id, h]));
  const options = candidates.flatMap(([x, y]) => {
    const hypothesisA = byId.get(x.id);
    const hypothesisB = byId.get(y.id);
    if (!hypothesisA || !hypothesisB) return [];
    const existing = rows.filter(
      (row) => (row.a === x.id && row.b === y.id) || (row.a === y.id && row.b === x.id),
    );
    const voted = existing.some((row) => row.vote !== null);
    const row = existing[0];
    if (!row) {
      return [
        {
          voted,
          matchup: {
            id: presentMatchupId(newPairId(x.id, y.id), x.id > y.id),
            totalVotes: 0,
            votesA: 0,
            votesB: 0,
            votesTie: 0,
            hypothesisA,
            hypothesisB,
          },
        },
      ];
    }
    const reversed = row.a !== x.id;
    return [
      {
        voted,
        matchup: {
          id: presentMatchupId(row.id, reversed),
          totalVotes: row.totalVotes,
          votesA: reversed ? row.votesB : row.votesA,
          votesB: reversed ? row.votesA : row.votesB,
          votesTie: row.votesTie,
          hypothesisA,
          hypothesisB,
        },
      },
    ];
  });

  const choice = options.find((option) => !option.voted) ?? options[0];
  if (!choice) {
    return Response.json({ error: "No matchups available" }, { status: 404 });
  }

  const pairId = newPairId(choice.matchup.hypothesisA.id, choice.matchup.hypothesisB.id);
  const llmVoteCount = campaign?.pairs.find((pair) => pair.pairId === pairId)?.votes.length ?? 0;
  return Response.json(
    { data: { ...choice.matchup, llmVoteCount } },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
  );
}
