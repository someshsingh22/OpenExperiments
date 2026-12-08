import type { getDB } from "@/db";
import { arenaMatchups, arenaVotes, hypotheses } from "@/db/schema";
import { desc, eq, gt, sql, type SQL } from "drizzle-orm";
import { TRENDING_WINDOW_SECONDS, type BlendCandidate } from "@/lib/feed-blend";

type DB = ReturnType<typeof getDB>;

// Ranking happens in memory over the most recent candidates. Plenty for the
// current catalog; revisit with precomputed scores if it grows far past this.
export const CANDIDATE_POOL = 500;

export interface FeedCandidate extends BlendCandidate {
  domains: string[];
  submittedAt: number;
  winRate: number | null;
}

/**
 * Lightweight rows for in-memory ranking (filters already applied), the
 * filtered total, and arena votes per hypothesis over the trending window.
 */
export async function loadFeedCandidates(
  db: DB,
  where: SQL | undefined,
  now: number,
): Promise<{ candidates: FeedCandidate[]; total: number }> {
  const [rows, [{ count }], recent] = await db.batch([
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
    db
      .select({
        a: arenaMatchups.hypothesisAId,
        b: arenaMatchups.hypothesisBId,
        votes: sql<number>`count(*)`,
      })
      .from(arenaVotes)
      .innerJoin(arenaMatchups, eq(arenaVotes.matchupId, arenaMatchups.id))
      .where(gt(arenaVotes.createdAt, now - TRENDING_WINDOW_SECONDS))
      .groupBy(arenaVotes.matchupId),
  ]);

  const recentVotes = new Map<string, number>();
  for (const { a, b, votes } of recent) {
    recentVotes.set(a, (recentVotes.get(a) ?? 0) + votes);
    recentVotes.set(b, (recentVotes.get(b) ?? 0) + votes);
  }

  return {
    candidates: rows.map((row) => ({
      id: row.id,
      topic: row.problemStatement,
      domains: row.domains,
      submittedAt: row.submittedAt,
      winRate: row.winRate,
      arenaWins: row.arenaWins ?? 0,
      arenaTotal: row.arenaTotal ?? 0,
      recentVotes: recentVotes.get(row.id) ?? 0,
    })),
    total: Math.min(count, CANDIDATE_POOL),
  };
}
