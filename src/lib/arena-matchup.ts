import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import type { getDB } from "@/db";
import { arenaMatchups, arenaVotes, hypotheses, problemStatements, rateLimits } from "@/db/schema";
import { cachedQuery } from "@/lib/edge-cache";
import {
  loadArenaPoolData,
  newPairId,
  presentMatchupId,
  samplePairs,
  type ArenaHypothesisCard,
} from "@/lib/arena-pairing";
import {
  REFIT_KEY,
  claimRefitIfDue,
  inBackground,
  refitDue,
  runClaimedRefit,
} from "@/lib/arena-ranking";
import {
  loadCachedLlmCampaign,
  loadVoterPairIds,
  preferredLlmPairs,
  type LlmCampaign,
} from "@/lib/llm-alignment";

type DB = ReturnType<typeof getDB>;

/** Pairs fetched per request so one this voter already judged can be skipped. */
const CANDIDATES = 4;
const POOL_TTL_SECONDS = 60;
const RANKINGS_TTL_SECONDS = 300;
const DOMAINS_TTL_SECONDS = 3600;

export const ARENA_RANKINGS_CACHE_KEY = "arena:rankings:v1";
export const ARENA_DOMAINS_CACHE_KEY = "arena:domains:v1";

export type ArenaVoter = { userId: string; ipHash: null } | { userId: null; ipHash: string };

export interface ServedArenaMatchup {
  id: string;
  totalVotes: number;
  votesA: number;
  votesB: number;
  votesTie: number;
  hypothesisA: ArenaHypothesisCard;
  hypothesisB: ArenaHypothesisCard;
}

export interface ArenaRankingEntry {
  id: string;
  statement: string;
  domain: string[];
  rating: number;
  winRate: number;
  battles: number;
}

export function arenaPoolCacheKey(domains: string[]): string {
  return `arena:pool:v3:${JSON.stringify(domains)}`;
}

export async function loadMatchupForVoter(
  db: DB,
  voterInput: ArenaVoter | Promise<ArenaVoter>,
  rawDomains: string[] = [],
  prefetchedCampaign?: LlmCampaign | null,
): Promise<ServedArenaMatchup | null> {
  const domains = [...new Set(rawDomains.filter(Boolean))].sort();
  const [poolData, voter, campaign] = await Promise.all([
    cachedQuery(arenaPoolCacheKey(domains), POOL_TTL_SECONDS, () =>
      loadArenaPoolData(db, { domains }),
    ),
    Promise.resolve(voterInput),
    prefetchedCampaign !== undefined
      ? Promise.resolve(prefetchedCampaign)
      : loadCachedLlmCampaign(db),
  ]);

  const votedPairIds = campaign?.pairs.length ? await loadVoterPairIds(db, voter) : null;
  const preferred = campaign?.pairs.length
    ? await preferredLlmPairs(
        db,
        poolData.entries,
        voter,
        CANDIDATES,
        campaign,
        domains,
        votedPairIds ?? undefined,
      )
    : [];
  const preferredIds = new Set(preferred.map(([a, b]) => newPairId(a.id, b.id)));
  const sampled = samplePairs(poolData.entries, CANDIDATES).filter(
    ([a, b]) => !preferredIds.has(newPairId(a.id, b.id)),
  );
  // When we already loaded the voter's pair history for the LLM campaign,
  // prioritize unvoted sampled pairs before touching arena_matchups.
  const orderedSampled = votedPairIds
    ? [
        ...sampled.filter(([a, b]) => !votedPairIds.has(newPairId(a.id, b.id))),
        ...sampled.filter(([a, b]) => votedPairIds.has(newPairId(a.id, b.id))),
      ]
    : sampled;
  const candidates = [...preferred, ...orderedSampled];
  if (candidates.length === 0) return null;

  const samePair = (x: string, y: string) =>
    or(
      and(eq(arenaMatchups.hypothesisAId, x), eq(arenaMatchups.hypothesisBId, y)),
      and(eq(arenaMatchups.hypothesisAId, y), eq(arenaMatchups.hypothesisBId, x)),
    );

  // One round trip: refit marker + any existing rows for the candidate pairs.
  // Hypothesis card details already live in the cached pool (no 3rd query).
  const refitQuery = db
    .select({ windowStart: rateLimits.windowStart, count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.key, REFIT_KEY));

  let markers: { windowStart: number; count: number }[];
  let rows: {
    id: string;
    a: string;
    b: string;
    totalVotes: number;
    votesA: number;
    votesB: number;
    votesTie: number;
    vote: string | null;
  }[];

  if (votedPairIds !== null) {
    const [m, r] = await db.batch([
      refitQuery,
      db
        .select({
          id: arenaMatchups.id,
          a: arenaMatchups.hypothesisAId,
          b: arenaMatchups.hypothesisBId,
          totalVotes: arenaMatchups.totalVotes,
          votesA: arenaMatchups.votesA,
          votesB: arenaMatchups.votesB,
          votesTie: arenaMatchups.votesTie,
        })
        .from(arenaMatchups)
        .where(or(...candidates.map(([x, y]) => samePair(x.id, y.id)))),
    ]);
    markers = m;
    rows = r.map((row) => ({ ...row, vote: null }));
  } else {
    const byThisVoter = and(
      eq(arenaVotes.matchupId, arenaMatchups.id),
      voter.userId !== null
        ? eq(arenaVotes.userId, voter.userId)
        : eq(arenaVotes.voterIpHash, voter.ipHash),
    );
    const [m, r] = await db.batch([
      refitQuery,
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
    ]);
    markers = m;
    rows = r;
  }

  const now = Math.floor(Date.now() / 1000);
  if (refitDue(markers[0], now)) {
    await inBackground(async () => {
      if (await claimRefitIfDue(db, now)) await runClaimedRefit(db);
    });
  }

  const options = candidates.flatMap(([x, y]) => {
    const hypothesisA = poolData.hypotheses[x.id];
    const hypothesisB = poolData.hypotheses[y.id];
    if (!hypothesisA || !hypothesisB) return [];
    const existing = rows.filter(
      (row) => (row.a === x.id && row.b === y.id) || (row.a === y.id && row.b === x.id),
    );
    const voted =
      votedPairIds !== null
        ? votedPairIds.has(newPairId(x.id, y.id))
        : existing.some((row) => row.vote !== null);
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
  return choice?.matchup ?? null;
}

/** Top completed hypotheses by Bradley–Terry rating, cached at the edge. */
export function loadArenaRankings(db: DB): Promise<ArenaRankingEntry[]> {
  return cachedQuery(ARENA_RANKINGS_CACHE_KEY, RANKINGS_TTL_SECONDS, async () => {
    const ranked = await db
      .select({
        id: hypotheses.id,
        statement: hypotheses.statement,
        domain: hypotheses.domains,
        rating: hypotheses.arenaElo,
        winRate: hypotheses.winRate,
        battles: hypotheses.arenaTotal,
      })
      .from(hypotheses)
      .where(and(eq(hypotheses.phase, "completed"), isNotNull(hypotheses.arenaElo)))
      .orderBy(desc(hypotheses.arenaElo), hypotheses.id)
      .limit(10);

    return ranked.map((h) => ({
      ...h,
      rating: h.rating ?? 0,
      winRate: h.winRate ?? 0,
      battles: h.battles ?? 0,
    }));
  });
}

/** Distinct problem-statement domains for the Arena filter bar, cached at the edge. */
export function loadArenaDomains(db: DB): Promise<string[]> {
  return cachedQuery(ARENA_DOMAINS_CACHE_KEY, DOMAINS_TTL_SECONDS, async () => {
    const rows = await db.select({ domain: problemStatements.domain }).from(problemStatements);
    return [...new Set(["persuasion", "memorability", ...rows.map((ps) => ps.domain)])];
  });
}
