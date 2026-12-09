// Blended Explore ordering: interest, trending and random slots, pure and deterministic.

export type FeedSlot = "interest" | "trending" | "random";

/** Every block of 10 positions: 5 interest, 3 trending, 2 random. */
export const SLOT_PATTERN: readonly FeedSlot[] = [
  "interest",
  "trending",
  "interest",
  "random",
  "interest",
  "trending",
  "interest",
  "random",
  "trending",
  "interest",
];

// At most this many consecutive cards may share a problem statement.
export const MAX_TOPIC_RUN = 2;

const HOUR_SECONDS = 3600;
const Z_95 = 1.96;
// log1p(votes in the last 7 days) is scaled by this before adding to the Wilson bound.
const RECENT_VOTE_WEIGHT = 0.25;
export const TRENDING_WINDOW_SECONDS = 7 * 86_400;

export interface BlendCandidate {
  id: string;
  topic: string;
  arenaWins: number;
  arenaTotal: number;
  recentVotes: number;
}

export interface BlendedEntry {
  id: string;
  slot: FeedSlot;
}

export function hourBucket(nowSeconds: number): number {
  return Math.floor(nowSeconds / HOUR_SECONDS);
}

export function secondsLeftInHour(nowSeconds: number): number {
  return HOUR_SECONDS - (Math.floor(nowSeconds) % HOUR_SECONDS);
}

/** Shared SSR cache key for the default Explore listing; rotates with the blend seed. */
export function exploreDataKey(nowSeconds = Math.floor(Date.now() / 1000)): string {
  return `explore:data:${hourBucket(nowSeconds)}`;
}

/** 32-bit FNV-1a hash, used to turn a seed string into PRNG state. */
export function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: small, fast, deterministic PRNG returning floats in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  const random = seededRandom(hashSeed(seed));
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Lower bound of the 95% Wilson score interval for wins/total (0 when unvoted). */
export function wilsonLowerBound(wins: number, total: number, z = Z_95): number {
  if (total <= 0) return 0;
  const p = Math.min(Math.max(wins, 0), total) / total;
  const z2 = z * z;
  const centre = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (centre - margin) / (1 + z2 / total));
}

export function trendingScore(candidate: BlendCandidate): number {
  return (
    wilsonLowerBound(candidate.arenaWins, candidate.arenaTotal) +
    RECENT_VOTE_WEIGHT * Math.log1p(Math.max(0, candidate.recentVotes))
  );
}

function fallbacks(slot: FeedSlot, interestSlotIndex: number): FeedSlot[] {
  switch (slot) {
    // Without interests, alternate their slots between trending and random.
    case "interest":
      return interestSlotIndex % 2 === 0 ? ["trending", "random"] : ["random", "trending"];
    case "trending":
      return ["random", "interest"];
    case "random":
      return ["trending", "interest"];
  }
}

/**
 * Orders every candidate into the slot pattern. `interestIds` is the viewer's
 * personalized ranking of matching candidates (empty for anonymous viewers).
 * Empty buckets fall back to the others, nothing repeats, and no more than
 * MAX_TOPIC_RUN consecutive cards share a topic unless nothing else is left.
 * The same candidates, interests and seed always produce the same order.
 */
export function blendFeed(
  candidates: readonly BlendCandidate[],
  options: { seed: string; interestIds?: readonly string[] },
): BlendedEntry[] {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const trending = candidates
    .map((c) => ({ c, score: trendingScore(c) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0))
    .map((entry) => entry.c);
  const sortedById = [...candidates].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const queues: Record<FeedSlot, BlendCandidate[]> = {
    interest: [...new Set(options.interestIds ?? [])].flatMap((id) => byId.get(id) ?? []),
    trending,
    random: seededShuffle(sortedById, options.seed),
  };
  const heads: Record<FeedSlot, number> = { interest: 0, trending: 0, random: 0 };
  const used = new Set<string>();
  const out: BlendedEntry[] = [];
  let runTopic: string | null = null;
  let runLength = 0;
  let interestSlots = 0;

  const pick = (slot: FeedSlot, topicOk: boolean): BlendCandidate | null => {
    const queue = queues[slot];
    while (heads[slot] < queue.length && used.has(queue[heads[slot]].id)) heads[slot]++;
    for (let i = heads[slot]; i < queue.length; i++) {
      const c = queue[i];
      if (used.has(c.id)) continue;
      if (!topicOk && c.topic === runTopic) continue;
      return c;
    }
    return null;
  };

  while (out.length < byId.size) {
    const slot = SLOT_PATTERN[out.length % SLOT_PATTERN.length];
    const order = [slot, ...fallbacks(slot, interestSlots)];
    if (slot === "interest") interestSlots++;
    const capped = runLength >= MAX_TOPIC_RUN;
    let chosen: { c: BlendCandidate; slot: FeedSlot } | null = null;
    for (const s of order) {
      const c = pick(s, !capped);
      if (c) {
        chosen = { c, slot: s };
        break;
      }
    }
    // Only one topic remains: relax the run cap rather than drop candidates.
    if (!chosen) {
      for (const s of order) {
        const c = pick(s, true);
        if (c) {
          chosen = { c, slot: s };
          break;
        }
      }
    }
    if (!chosen) break;
    used.add(chosen.c.id);
    out.push({ id: chosen.c.id, slot: chosen.slot });
    if (chosen.c.topic === runTopic) runLength++;
    else {
      runTopic = chosen.c.topic;
      runLength = 1;
    }
  }
  return out;
}
