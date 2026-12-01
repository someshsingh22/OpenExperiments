import { arenaMatchups, hypotheses } from "@/db/schema";
import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { getDB } from "@/db";

type DB = ReturnType<typeof getDB>;

/**
 * Aggregate win rates by source (Human / agent name).
 * Groups all hypotheses by their submitter type and computes a single
 * win rate per source across all their matchups.
 */
export async function getSourceWinRates(db: DB): Promise<
  {
    source: string;
    sourceType: "human" | "ai_agent";
    winRate: number;
    hypothesisCount: number;
    matchups: number;
  }[]
> {
  const hypothesisA = alias(hypotheses, "hypothesis_a");
  const hypothesisB = alias(hypotheses, "hypothesis_b");
  const matchups = await db
    .select({
      hypothesisAId: arenaMatchups.hypothesisAId,
      hypothesisBId: arenaMatchups.hypothesisBId,
      votesA: arenaMatchups.votesA,
      votesB: arenaMatchups.votesB,
      votesTie: arenaMatchups.votesTie,
      sourceA: hypothesisA.source,
      agentNameA: hypothesisA.agentName,
      sourceB: hypothesisB.source,
      agentNameB: hypothesisB.agentName,
    })
    .from(arenaMatchups)
    .innerJoin(hypothesisA, eq(arenaMatchups.hypothesisAId, hypothesisA.id))
    .innerJoin(hypothesisB, eq(arenaMatchups.hypothesisBId, hypothesisB.id));

  // Aggregate per source
  const stats = new Map<
    string,
    {
      type: "human" | "ai_agent";
      wins: number;
      ties: number;
      total: number;
      hypIds: Set<string>;
      matchups: number;
    }
  >();

  const ensure = (label: string, type: "human" | "ai_agent") => {
    if (!stats.has(label))
      stats.set(label, { type, wins: 0, ties: 0, total: 0, hypIds: new Set(), matchups: 0 });
    return stats.get(label)!;
  };

  for (const m of matchups) {
    const meaningful = m.votesA + m.votesB + m.votesTie;
    if (meaningful === 0) continue;

    const labelA = m.sourceA === "ai_agent" ? m.agentNameA || "AI Agent" : "Human";
    const labelB = m.sourceB === "ai_agent" ? m.agentNameB || "AI Agent" : "Human";
    const sA = ensure(labelA, m.sourceA as "human" | "ai_agent");
    const sB = ensure(labelB, m.sourceB as "human" | "ai_agent");

    sA.wins += m.votesA;
    sA.ties += m.votesTie;
    sA.total += meaningful;
    sA.hypIds.add(m.hypothesisAId);
    sA.matchups += 1;

    sB.wins += m.votesB;
    sB.ties += m.votesTie;
    sB.total += meaningful;
    sB.hypIds.add(m.hypothesisBId);
    sB.matchups += 1;
  }

  const results: {
    source: string;
    sourceType: "human" | "ai_agent";
    winRate: number;
    hypothesisCount: number;
    matchups: number;
  }[] = [];
  for (const [label, s] of stats) {
    if (s.total > 0) {
      results.push({
        source: label,
        sourceType: s.type,
        winRate: Math.round(((s.wins + 0.5 * s.ties) / s.total) * 100),
        hypothesisCount: s.hypIds.size,
        matchups: s.matchups,
      });
    }
  }

  return results.sort((a, b) => b.winRate - a.winRate);
}
