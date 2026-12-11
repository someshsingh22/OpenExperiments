import { and, desc, eq, gt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { getDB } from "@/db";
import {
  arenaLlmCampaigns,
  arenaLlmPairs,
  arenaLlmVotes,
  arenaMatchups,
  arenaVotes,
  hypotheses,
} from "@/db/schema";
import { newPairId, type PoolEntry } from "@/lib/arena-pairing";
import { cachedQuery } from "@/lib/edge-cache";

type DB = ReturnType<typeof getDB>;
export const LLM_CAMPAIGN_CACHE_KEY = "arena:llm-campaign:v1";
const LLM_CAMPAIGN_TTL_SECONDS = 60;
export type LlmChoice = "a" | "b" | "tie" | "both_weak";
export interface LlmJudge {
  family: string;
  label: string;
  model: string;
  effort: string;
}
export interface LlmFamilyResult {
  family: string;
  label: string;
  model: string;
  effort: string;
  matches: number;
  compared: number;
  agreement: number | null;
}
export interface ArenaAlignment {
  active: boolean;
  campaignId: string | null;
  threshold: number;
  comparedCount: number;
  totalVotes: number;
  remaining: number;
  unlocked: boolean;
  families: LlmFamilyResult[];
  closest: string[];
  expiresAt: number | null;
  requiresSignIn?: boolean;
}
export interface JudgedPair {
  pairId: string;
  a: string;
  b: string;
  sharedDomains: string[];
  votes: { family: string; label: string; model: string; vote: LlmChoice }[];
}
export interface LlmCampaign {
  id: string;
  threshold: number;
  expiresAt: number;
  judges: LlmJudge[];
  pairs: JudgedPair[];
}
export interface HumanComparison {
  a: string;
  b: string;
  vote: string;
}

const FAMILIES = ["claude", "grok", "gemini", "kimi", "gpt", "mai"];
const CHOICES: readonly string[] = ["a", "b", "tie", "both_weak"];

function parseJudges(value: string): LlmJudge[] | null {
  try {
    const judges: unknown = JSON.parse(value);
    if (
      !Array.isArray(judges) ||
      judges.length !== FAMILIES.length ||
      !judges.every(
        (judge: unknown): judge is LlmJudge =>
          typeof judge === "object" &&
          judge !== null &&
          ["family", "label", "model", "effort"].every(
            (key) =>
              key in judge &&
              typeof (judge as Record<string, unknown>)[key] === "string" &&
              (judge as Record<string, string>)[key].length > 0,
          ),
      ) ||
      !FAMILIES.every((family) => judges.filter((judge) => judge.family === family).length === 1)
    ) {
      return null;
    }
    return judges;
  } catch {
    return null;
  }
}

export function orientLlmChoice(vote: LlmChoice, reversed: boolean): LlmChoice {
  return reversed && vote === "a" ? "b" : reversed && vote === "b" ? "a" : vote;
}

/** Recheck snapshots and live eligibility on every read, never from a cached pool. */
export async function loadLlmCampaign(
  db: DB,
  now = Math.floor(Date.now() / 1000),
): Promise<LlmCampaign | null> {
  const [campaign] = await db
    .select()
    .from(arenaLlmCampaigns)
    .where(and(eq(arenaLlmCampaigns.enabled, 1), gt(arenaLlmCampaigns.expiresAt, now)))
    .orderBy(desc(arenaLlmCampaigns.createdAt), desc(arenaLlmCampaigns.id))
    .limit(1);
  if (!campaign) return null;
  const judges = parseJudges(campaign.judges);
  if (!judges || !Number.isInteger(campaign.threshold) || campaign.threshold < 1) return null;

  const a = alias(hypotheses, "llm_a");
  const b = alias(hypotheses, "llm_b");
  const [pairs, votes] = await db.batch([
    db
      .select({
        pairId: arenaLlmPairs.pairId,
        a: arenaLlmPairs.hypothesisAId,
        b: arenaLlmPairs.hypothesisBId,
        // D1 batches key results by SQL column name, not select-object key.
        domainsA: sql`${a.domains}`.mapWith(a.domains).as("domains_a"),
        domainsB: sql`${b.domains}`.mapWith(b.domains).as("domains_b"),
      })
      .from(arenaLlmPairs)
      .innerJoin(a, eq(a.id, arenaLlmPairs.hypothesisAId))
      .innerJoin(b, eq(b.id, arenaLlmPairs.hypothesisBId))
      .where(
        and(
          eq(arenaLlmPairs.campaignId, campaign.id),
          eq(a.phase, "live"),
          eq(b.phase, "live"),
          eq(a.statement, arenaLlmPairs.statementA),
          eq(b.statement, arenaLlmPairs.statementB),
          eq(a.problemStatement, arenaLlmPairs.problemStatement),
          eq(b.problemStatement, arenaLlmPairs.problemStatement),
        ),
      ),
    db.select().from(arenaLlmVotes).where(eq(arenaLlmVotes.campaignId, campaign.id)),
  ]);
  const byPair = new Map<string, typeof votes>();
  for (const vote of votes) {
    const bucket = byPair.get(vote.pairId) ?? [];
    bucket.push(vote);
    byPair.set(vote.pairId, bucket);
  }
  const valid = pairs.flatMap((pair): JudgedPair[] => {
    if (
      pair.a >= pair.b ||
      pair.pairId !== newPairId(pair.a, pair.b) ||
      !pair.domainsA.some((domain) => pair.domainsB.includes(domain))
    ) {
      return [];
    }
    const judgments = byPair.get(pair.pairId) ?? [];
    if (
      judgments.length !== judges.length ||
      !judges.every((judge) =>
        judgments.some(
          (vote) =>
            vote.family === judge.family &&
            vote.model === judge.model &&
            CHOICES.includes(vote.vote),
        ),
      )
    ) {
      return [];
    }
    return [
      {
        pairId: pair.pairId,
        a: pair.a,
        b: pair.b,
        sharedDomains: pair.domainsA.filter((domain) => pair.domainsB.includes(domain)),
        votes: judges.map((judge) => ({
          family: judge.family,
          label: judge.label,
          model: judge.model,
          vote: judgments.find((vote) => vote.family === judge.family)!.vote,
        })),
      },
    ];
  });
  return {
    id: campaign.id,
    threshold: campaign.threshold,
    expiresAt: campaign.expiresAt,
    judges,
    pairs: valid,
  };
}

/**
 * Edge-cached wrapper around `loadLlmCampaign` so matchup and alignment reads
 * avoid running 3 D1 queries per request. Invalidated on hypothesis changes.
 */
export function loadCachedLlmCampaign(db: DB): Promise<LlmCampaign | null> {
  return cachedQuery(LLM_CAMPAIGN_CACHE_KEY, LLM_CAMPAIGN_TTL_SECONDS, () => loadLlmCampaign(db));
}

export async function loadVoterPairIds(
  db: DB,
  voter: { userId: string | null; ipHash: string | null },
): Promise<Set<string>> {
  const history =
    voter.userId === null
      ? await db
          .select({
            a: arenaMatchups.hypothesisAId,
            b: arenaMatchups.hypothesisBId,
          })
          .from(arenaVotes)
          .innerJoin(arenaMatchups, eq(arenaMatchups.id, arenaVotes.matchupId))
          .where(eq(arenaVotes.voterIpHash, voter.ipHash ?? ""))
      : await db
          .select({
            a: arenaMatchups.hypothesisAId,
            b: arenaMatchups.hypothesisBId,
          })
          .from(arenaVotes)
          .innerJoin(arenaMatchups, eq(arenaMatchups.id, arenaVotes.matchupId))
          .where(eq(arenaVotes.userId, voter.userId));
  return new Set(history.map((vote) => newPairId(vote.a, vote.b)));
}

export async function loadHumanComparisons(db: DB, userId: string): Promise<HumanComparison[]> {
  return db
    .select({
      a: arenaMatchups.hypothesisAId,
      b: arenaMatchups.hypothesisBId,
      vote: arenaVotes.vote,
    })
    .from(arenaVotes)
    .innerJoin(arenaMatchups, eq(arenaMatchups.id, arenaVotes.matchupId))
    .where(eq(arenaVotes.userId, userId))
    .orderBy(desc(arenaVotes.createdAt), desc(arenaVotes.id));
}

/**
 * Personal post-vote comparison. Model choices are never exposed per matchup;
 * only aggregate agreement after the campaign threshold of shared votes.
 */
export function buildAlignment(
  campaign: LlmCampaign | null,
  history: HumanComparison[],
  requiresSignIn = false,
): ArenaAlignment {
  const threshold = campaign?.threshold ?? 12;
  const base: ArenaAlignment = {
    active: campaign !== null,
    campaignId: campaign?.id ?? null,
    threshold,
    comparedCount: 0,
    totalVotes: requiresSignIn ? 0 : history.length,
    remaining: threshold,
    unlocked: false,
    families: [],
    closest: [],
    expiresAt: campaign?.expiresAt ?? null,
    ...(requiresSignIn ? { requiresSignIn: true } : {}),
  };
  if (!campaign || requiresSignIn) return base;

  // Latest vote wins for legacy duplicate matchup rows; each canonical pair
  // counts once and every family uses exactly the same comparison denominator.
  const canonical = new Map<string, LlmChoice>();
  for (const comparison of history) {
    const key = newPairId(comparison.a, comparison.b);
    if (!canonical.has(key) && CHOICES.includes(comparison.vote)) {
      canonical.set(
        key,
        orientLlmChoice(comparison.vote as LlmChoice, comparison.a > comparison.b),
      );
    }
  }
  const compared = campaign.pairs.filter((pair) => canonical.has(pair.pairId));
  base.comparedCount = compared.length;
  base.remaining = Math.max(0, threshold - compared.length);
  base.unlocked = compared.length >= threshold;
  if (!base.unlocked) return base;
  base.families = campaign.judges.map((judge) => {
    const matches = compared.filter((pair) =>
      pair.votes.some(
        (vote) => vote.family === judge.family && vote.vote === canonical.get(pair.pairId),
      ),
    ).length;
    return {
      family: judge.family,
      label: judge.label,
      model: judge.model,
      effort: judge.effort,
      matches,
      compared: compared.length,
      agreement: compared.length ? (100 * matches) / compared.length : null,
    };
  });
  const highest = Math.max(...base.families.map((family) => family.matches));
  base.closest = base.families
    .filter((family) => family.matches === highest)
    .map((family) => family.family);
  return base;
}

export async function preferredLlmPairs(
  db: DB,
  pool: PoolEntry[],
  voter: { userId: string | null; ipHash: string | null },
  count: number,
  campaign: LlmCampaign | null,
  domains: string[] = [],
  votedPairs?: ReadonlySet<string>,
): Promise<[PoolEntry, PoolEntry][]> {
  if (!campaign?.pairs.length) return [];
  // IP identities may be used for legacy sampling/dedup, never personal results.
  const voted = votedPairs ?? (await loadVoterPairIds(db, voter));
  const byId = new Map<string, PoolEntry[]>();
  for (const entry of pool) {
    const entries = byId.get(entry.id) ?? [];
    entries.push(entry);
    byId.set(entry.id, entries);
  }
  const eligible = campaign.pairs.flatMap((pair): [PoolEntry, PoolEntry][] => {
    if (
      voted.has(pair.pairId) ||
      (domains.length > 0 && !pair.sharedDomains.some((domain) => domains.includes(domain)))
    )
      return [];
    const left = byId.get(pair.a) ?? [];
    const right = byId.get(pair.b) ?? [];
    for (const a of left) {
      const b = right.find((entry) => entry.group === a.group);
      if (b) return [[a, b]];
    }
    return [];
  });
  // Fisher–Yates avoids stable side/order bias without inspecting outcomes.
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  return eligible.slice(0, count).map(([a, b]) => (Math.random() < 0.5 ? [a, b] : [b, a]));
}
