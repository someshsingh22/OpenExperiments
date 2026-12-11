import type { getDB } from "@/db";
import { arenaMatchups, arenaVotes, hypotheses } from "@/db/schema";
import { desc, eq, gt, sql, type SQL } from "drizzle-orm";
import { cachedQuery } from "@/lib/edge-cache";
import { TRENDING_WINDOW_SECONDS, type BlendCandidate } from "@/lib/feed-blend";

type DB = ReturnType<typeof getDB>;

// Ranking happens in memory over the most recent candidates. Plenty for the
// current catalog; revisit with precomputed scores if it grows far past this.
export const CANDIDATE_POOL = 500;
export const FEED_TRENDING_VOTES_CACHE_KEY = "feed:trending-votes:v1";
export const FEED_CANDIDATES_CACHE_KEY = "feed:candidates:v1";

const FEED_CACHE_TTL_SECONDS = 300;

export interface FeedCandidate extends BlendCandidate {
  domains: string[];
  submittedAt: number;
  winRate: number | null;
}

async function loadTrendingVotes(db: DB, now: number): Promise<Record<string, number>> {
  return cachedQuery(FEED_TRENDING_VOTES_CACHE_KEY, FEED_CACHE_TTL_SECONDS, async () => {
    const recent = await db
      .select({
        a: arenaMatchups.hypothesisAId,
        b: arenaMatchups.hypothesisBId,
        votes: sql<number>`count(*)`,
      })
      .from(arenaVotes)
      .innerJoin(arenaMatchups, eq(arenaVotes.matchupId, arenaMatchups.id))
      .where(gt(arenaVotes.createdAt, now - TRENDING_WINDOW_SECONDS))
      .groupBy(arenaVotes.matchupId);

    const counts: Record<string, number> = {};
    for (const { a, b, votes } of recent) {
      counts[a] = (counts[a] ?? 0) + votes;
      counts[b] = (counts[b] ?? 0) + votes;
    }
    return counts;
  });
}

async function fetchFeedCandidates(
  db: DB,
  where: SQL | undefined,
  now: number,
): Promise<{ candidates: FeedCandidate[]; total: number }> {
  const [[rows, [{ count }]], recentVotes] = await Promise.all([
    db.batch([
      db
        .select({
          id: hypotheses.id,
          domains: hypotheses.domains,
          problemStatement: hypotheses.problemStatement,
          submittedAt: hypotheses.submittedAt,
          winRate: hypotheses.winRate,
          arenaWins: hypotheses.arenaWins,
          arenaTotal: hypotheses.arenaTotal,
        })
        .from(hypotheses)
        .where(where)
        .orderBy(desc(hypotheses.submittedAt), desc(hypotheses.id))
        .limit(CANDIDATE_POOL),
      db
        .select({ count: sql<number>`count(*)` })
        .from(hypotheses)
        .where(where),
    ]),
    loadTrendingVotes(db, now),
  ]);

  return {
    candidates: rows.map((row) => ({
      id: row.id,
      topic: row.problemStatement,
      domains: row.domains,
      submittedAt: row.submittedAt,
      winRate: row.winRate,
      arenaWins: row.arenaWins ?? 0,
      arenaTotal: row.arenaTotal ?? 0,
      recentVotes: recentVotes[row.id] ?? 0,
    })),
    total: Math.min(count, CANDIDATE_POOL),
  };
}

/**
 * Lightweight rows for in-memory ranking (filters already applied), the
 * filtered total, and arena votes per hypothesis over the trending window.
 * Unfiltered listings and the trending-votes window are edge-cached.
 */
export async function loadFeedCandidates(
  db: DB,
  where: SQL | undefined,
  now: number,
): Promise<{ candidates: FeedCandidate[]; total: number }> {
  if (!where) {
    return cachedQuery(FEED_CANDIDATES_CACHE_KEY, FEED_CACHE_TTL_SECONDS, () =>
      fetchFeedCandidates(db, undefined, now),
    );
  }
  return fetchFeedCandidates(db, where, now);
}
