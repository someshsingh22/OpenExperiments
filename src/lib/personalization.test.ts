import { describe, expect, it } from "vitest";
import {
  EXPLORE_EVERY,
  affinity,
  implicitWeights,
  rankForYou,
  type InterestProfile,
  type RankCandidate,
} from "./personalization";
import { matchFreeText, splitFreeText } from "./topics";

const NOW = 1_800_000_000;
const DAY = 86_400;

function profile(explicit: string[] = [], implicit: [string, number][] = []): InterestProfile {
  return { explicit: new Map(explicit.map((s) => [s, 1])), implicit: new Map(implicit) };
}

function candidate(id: string, domains: string[], ageDays = 1, winRate: number | null = null) {
  return { id, domains, submittedAt: NOW - ageDays * DAY, winRate } satisfies RankCandidate;
}

describe("implicitWeights", () => {
  it("weights submissions over stars over comments and decays old activity", () => {
    const weights = implicitWeights(
      [
        { kind: "submission", domains: ["humor"], at: NOW },
        { kind: "star", domains: ["policy"], at: NOW },
        { kind: "comment", domains: ["media"], at: NOW },
        { kind: "submission", domains: ["software"], at: NOW - 120 * DAY },
      ],
      NOW,
    );
    expect(weights.get("humor")).toBe(1);
    expect(weights.get("policy")).toBeCloseTo(2 / 3);
    expect(weights.get("media")).toBeCloseTo(1 / 3);
    // Two half-lives old: a quarter of a fresh submission.
    expect(weights.get("software")).toBeCloseTo(0.25);
  });

  it("returns no weights without activity", () => {
    expect(implicitWeights([], NOW).size).toBe(0);
  });
});

describe("affinity", () => {
  it("uses the best single topic and labels why it matched", () => {
    const result = affinity(["humor", "media", "policy"], profile(["humor"], [["media", 1]]));
    expect(result.value).toBe(1);
    expect(result.reasons).toEqual([
      { slug: "humor", via: "interest" },
      { slug: "media", via: "activity" },
    ]);
  });

  it("counts activity-only matches at half strength", () => {
    expect(affinity(["media"], profile([], [["media", 1]])).value).toBe(0.5);
  });
});

describe("rankForYou", () => {
  it("lifts matching items above fresher unmatched ones", () => {
    const ranked = rankForYou(
      [candidate("fresh-other", ["policy"], 0), candidate("older-match", ["humor"], 20)],
      profile(["humor"]),
      NOW,
    );
    expect(ranked.map((r) => r.id)).toEqual(["older-match", "fresh-other"]);
    expect(ranked[0].reasons).toEqual([{ slug: "humor", via: "interest" }]);
    expect(ranked[1].reasons).toEqual([]);
  });

  it("reserves every Nth slot for something outside the profile", () => {
    const matches = Array.from({ length: 8 }, (_, i) => candidate(`m${i}`, ["humor"], i));
    const others = [candidate("x0", ["policy"], 30), candidate("x1", ["policy"], 31)];
    const ranked = rankForYou([...others, ...matches], profile(["humor"]), NOW).map((r) => r.id);
    expect(ranked[EXPLORE_EVERY - 1]).toBe("x0");
    expect(ranked[2 * EXPLORE_EVERY - 1]).toBe("x1");
    expect(ranked).toHaveLength(10);
  });

  it("falls back to recency and quality with an empty profile", () => {
    const ranked = rankForYou(
      [
        candidate("old-loser", ["humor"], 60, 10),
        candidate("new", ["policy"], 0),
        candidate("old-winner", ["media"], 60, 95),
      ],
      profile(),
      NOW,
    );
    expect(ranked.map((r) => r.id)).toEqual(["new", "old-winner", "old-loser"]);
  });
});

describe("free-text matching", () => {
  const topics = [
    { slug: "humor", label: "Humor", aliases: ["jokes", "comedy"] },
    { slug: "software", label: "Software collaboration", aliases: ["open source"] },
  ];

  it("maps labels and aliases onto slugs and keeps the rest as suggestions", () => {
    expect(matchFreeText("Jokes; open-source,\nAI ethics, comedy, ai  ethics", topics)).toEqual({
      matched: ["humor", "software"],
      unmatched: ["AI ethics"],
    });
  });

  it("ignores empty fragments", () => {
    expect(splitFreeText(" , ;\n ")).toEqual([]);
  });
});
