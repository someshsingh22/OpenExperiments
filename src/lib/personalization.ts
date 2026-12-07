import type { FeedReason } from "@/lib/types";

const DAY_SECONDS = 86_400;

// Recency half-life for the base score: a month-old hypothesis scores half a new one.
const RECENCY_HALF_LIFE_DAYS = 30;
// Activity half-life: what you starred last quarter matters less than last week.
const ACTIVITY_HALF_LIFE_DAYS = 60;
// How strongly a full topic match multiplies the base score.
const MATCH_BOOST = 2;
// Implicit (activity-derived) interest counts for half an explicit pick.
const IMPLICIT_SHARE = 0.5;
// Every Nth slot goes to the best item outside the user's interests, if any.
export const EXPLORE_EVERY = 5;

const ACTIVITY_WEIGHTS = { submission: 3, star: 2, comment: 1 } as const;

export type ActivityKind = keyof typeof ACTIVITY_WEIGHTS;

export interface ActivityEvent {
  kind: ActivityKind;
  domains: string[];
  at: number; // unix seconds
}

export interface InterestProfile {
  explicit: Map<string, number>; // slug -> weight (0..1]
  implicit: Map<string, number>; // slug -> normalized weight (0..1]
}

export interface RankCandidate {
  id: string;
  domains: string[];
  submittedAt: number; // unix seconds
  winRate: number | null;
}

export interface RankedCandidate {
  id: string;
  score: number;
  reasons: FeedReason[];
}

function decay(ageSeconds: number, halfLifeDays: number): number {
  return Math.pow(0.5, Math.max(0, ageSeconds) / (halfLifeDays * DAY_SECONDS));
}

/** Folds recent activity into per-topic weights normalized so the strongest topic is 1. */
export function implicitWeights(events: ActivityEvent[], now: number): Map<string, number> {
  const totals = new Map<string, number>();
  for (const event of events) {
    const weight = ACTIVITY_WEIGHTS[event.kind] * decay(now - event.at, ACTIVITY_HALF_LIFE_DAYS);
    for (const domain of new Set(event.domains)) {
      totals.set(domain, (totals.get(domain) ?? 0) + weight);
    }
  }
  const max = Math.max(0, ...totals.values());
  if (max === 0) return new Map();
  return new Map([...totals].map(([slug, total]) => [slug, total / max]));
}

export function isEmptyProfile(profile: InterestProfile): boolean {
  return profile.explicit.size === 0 && profile.implicit.size === 0;
}

/**
 * Affinity is the best single-topic match, so multi-domain hypotheses are not
 * favoured just for listing more domains. Explicit picks outrank activity.
 */
export function affinity(
  domains: string[],
  profile: InterestProfile,
): { value: number; reasons: FeedReason[] } {
  let value = 0;
  const reasons: FeedReason[] = [];
  for (const slug of new Set(domains)) {
    const explicit = profile.explicit.get(slug) ?? 0;
    const implicit = (profile.implicit.get(slug) ?? 0) * IMPLICIT_SHARE;
    value = Math.max(value, Math.min(1, explicit + implicit));
    if (explicit > 0) reasons.push({ slug, via: "interest" });
    else if (implicit > 0) reasons.push({ slug, via: "activity" });
  }
  return { value, reasons };
}

export function baseScore(candidate: RankCandidate, now: number): number {
  const recency = decay(now - candidate.submittedAt, RECENCY_HALF_LIFE_DAYS);
  // Unvoted hypotheses get a neutral quality so new ideas still surface.
  const quality = candidate.winRate == null ? 0.5 : candidate.winRate / 100;
  return 0.6 * recency + 0.4 * quality;
}

function compare(
  a: RankedCandidate & { submittedAt: number },
  b: RankedCandidate & { submittedAt: number },
) {
  return b.score - a.score || b.submittedAt - a.submittedAt || (b.id < a.id ? -1 : 1);
}

/**
 * Boosts, never filters: matching items rise, the rest stay reachable, and
 * every EXPLORE_EVERY-th slot is reserved for something outside the profile.
 */
export function rankForYou(
  candidates: RankCandidate[],
  profile: InterestProfile,
  now: number,
): RankedCandidate[] {
  const matched: (RankedCandidate & { submittedAt: number })[] = [];
  const unmatched: (RankedCandidate & { submittedAt: number })[] = [];
  for (const candidate of candidates) {
    const { value, reasons } = affinity(candidate.domains, profile);
    const entry = {
      id: candidate.id,
      submittedAt: candidate.submittedAt,
      score: baseScore(candidate, now) * (1 + MATCH_BOOST * value),
      reasons,
    };
    (value > 0 ? matched : unmatched).push(entry);
  }
  matched.sort(compare);
  unmatched.sort(compare);

  const ranked: RankedCandidate[] = [];
  let m = 0;
  let u = 0;
  while (m < matched.length || u < unmatched.length) {
    const exploreSlot = (ranked.length + 1) % EXPLORE_EVERY === 0;
    const takeUnmatched =
      u < unmatched.length &&
      (m >= matched.length || exploreSlot || compare(unmatched[u], matched[m]) < 0);
    const next = takeUnmatched ? unmatched[u++] : matched[m++];
    ranked.push({ id: next.id, score: next.score, reasons: next.reasons });
  }
  return ranked;
}
