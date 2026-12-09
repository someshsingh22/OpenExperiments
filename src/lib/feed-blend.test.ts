import { describe, expect, it } from "vitest";
import {
  MAX_TOPIC_RUN,
  blendFeed,
  exploreDataKey,
  secondsLeftInHour,
  seededShuffle,
  trendingScore,
  wilsonLowerBound,
  type BlendCandidate,
  type BlendedEntry,
} from "./feed-blend";

function candidate(id: string, overrides: Partial<BlendCandidate> = {}): BlendCandidate {
  return { id, topic: "t", arenaWins: 0, arenaTotal: 0, recentVotes: 0, ...overrides };
}

/** n candidates spread round-robin over `topics` topics. */
function pool(n: number, topics: number, extra?: (i: number) => Partial<BlendCandidate>) {
  return Array.from({ length: n }, (_, i) =>
    candidate(`h-${String(i).padStart(3, "0")}`, { topic: `topic-${i % topics}`, ...extra?.(i) }),
  );
}

function longestRun(entries: BlendedEntry[], candidates: BlendCandidate[]): number {
  const topic = new Map(candidates.map((c) => [c.id, c.topic]));
  let longest = 0;
  let run = 0;
  let previous: string | undefined;
  for (const { id } of entries) {
    run = topic.get(id) === previous ? run + 1 : 1;
    previous = topic.get(id);
    longest = Math.max(longest, run);
  }
  return longest;
}

describe("seeded randomness", () => {
  it("is deterministic per seed and differs across seeds", () => {
    const items = Array.from({ length: 30 }, (_, i) => i);
    expect(seededShuffle(items, "100")).toEqual(seededShuffle(items, "100"));
    expect(seededShuffle(items, "100")).not.toEqual(seededShuffle(items, "101"));
    expect([...seededShuffle(items, "100")].sort((a, b) => a - b)).toEqual(items);
  });

  it("blends identically for the same hour and input order, differently next hour", () => {
    const candidates = pool(40, 4);
    const a = blendFeed(candidates, { seed: "500" });
    expect(blendFeed([...candidates].reverse(), { seed: "500" })).toEqual(a);
    expect(blendFeed(candidates, { seed: "501" })).not.toEqual(a);
  });

  it("keys the explore cache by hour and bounds TTLs by the hour's end", () => {
    expect(exploreDataKey(7_200)).toBe("explore:data:2");
    expect(exploreDataKey(10_799)).toBe("explore:data:2");
    expect(secondsLeftInHour(7_200)).toBe(3_600);
    expect(secondsLeftInHour(10_799)).toBe(1);
  });
});

describe("trending score", () => {
  it("prefers confident win rates and adds recent arena activity", () => {
    expect(wilsonLowerBound(0, 0)).toBe(0);
    expect(wilsonLowerBound(1, 1)).toBeLessThan(wilsonLowerBound(90, 100));
    expect(wilsonLowerBound(90, 100)).toBeCloseTo(0.826, 2);
    const base = candidate("a", { arenaWins: 5, arenaTotal: 10 });
    expect(trendingScore({ ...base, recentVotes: 10 })).toBeGreaterThan(trendingScore(base));
  });
});

describe("blendFeed", () => {
  it("fills each block of 10 with 5 interest, 3 trending and 2 random", () => {
    const candidates = pool(60, 6, (i) => (i < 20 ? { arenaWins: i, arenaTotal: 20 } : {}));
    const interestIds = candidates.slice(30).map((c) => c.id);
    const entries = blendFeed(candidates, { seed: "1", interestIds });
    for (const block of [entries.slice(0, 10), entries.slice(10, 20)]) {
      const count = (slot: string) => block.filter((e) => e.slot === slot).length;
      expect([count("interest"), count("trending"), count("random")]).toEqual([5, 3, 2]);
    }
    // Trending slots take the strongest arena record first.
    expect(entries.find((e) => e.slot === "trending")?.id).toBe("h-019");
  });

  it("returns every candidate exactly once, even with duplicate inputs", () => {
    const candidates = pool(37, 3, (i) => (i % 4 === 0 ? { arenaWins: 1, arenaTotal: 2 } : {}));
    const interestIds = ["h-001", "h-001", "missing", ...candidates.slice(5, 15).map((c) => c.id)];
    const entries = blendFeed([...candidates, candidates[0]], { seed: "9", interestIds });
    const ids = entries.map((e) => e.id);
    expect(ids).toHaveLength(37);
    expect(new Set(ids)).toEqual(new Set(candidates.map((c) => c.id)));
  });

  it(`caps same-topic runs at ${MAX_TOPIC_RUN}`, () => {
    // Interests and trending both point at one topic; others must break it up.
    const candidates = pool(30, 3, (i) =>
      i % 3 === 0 ? { arenaWins: 9, arenaTotal: 10, recentVotes: 5 } : {},
    );
    const interestIds = candidates.filter((c) => c.topic === "topic-0").map((c) => c.id);
    const entries = blendFeed(candidates, { seed: "3", interestIds });
    expect(longestRun(entries.slice(0, 25), candidates)).toBeLessThanOrEqual(MAX_TOPIC_RUN);
  });

  it("relaxes the run cap only when a single topic remains", () => {
    const candidates = [...pool(6, 1), candidate("other", { topic: "x" })];
    const entries = blendFeed(candidates, { seed: "4" });
    expect(entries).toHaveLength(7);
    expect(entries.slice(0, 3).map((e) => e.id)).toContain("other");
  });

  it("degrades gracefully when buckets are empty", () => {
    expect(blendFeed([], { seed: "1" })).toEqual([]);
    // Anonymous with no arena data: everything comes from the random bucket.
    const quiet = blendFeed(pool(12, 4), { seed: "2" });
    expect(quiet).toHaveLength(12);
    expect(quiet.every((e) => e.slot === "random")).toBe(true);
    // Anonymous with arena data: interest slots alternate trending and random.
    const voted = pool(20, 4, () => ({ arenaWins: 1, arenaTotal: 2 }));
    const block = blendFeed(voted, { seed: "2" }).slice(0, 10);
    expect(block.filter((e) => e.slot === "interest")).toHaveLength(0);
    expect(block.filter((e) => e.slot === "trending")).toHaveLength(6);
    expect(block.filter((e) => e.slot === "random")).toHaveLength(4);
  });
});
