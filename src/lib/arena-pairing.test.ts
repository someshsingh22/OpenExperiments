import { describe, expect, it, vi } from "vitest";
import {
  newPairId,
  parseNewPairId,
  parsePresentedMatchupId,
  presentMatchupId,
  samplePairs,
  type PoolEntry,
} from "./arena-pairing";

vi.mock("@cloudflare/next-on-pages", () => ({ getRequestContext: vi.fn() }));

function seeded(seed: number) {
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return seed / 2 ** 31;
  };
}

const entry = (
  id: string,
  group: number,
  battles = 0,
  rating: number | null = null,
): PoolEntry => ({
  id,
  group,
  battles,
  rating,
});

describe("samplePairs", () => {
  const pool = [
    entry("a1", 0),
    entry("a2", 0),
    entry("a3", 0),
    entry("b1", 1),
    entry("b2", 1),
    entry("lonely", 2),
  ];

  it("returns distinct same-question pairs in both orientations", () => {
    const random = seeded(7);
    const orientations = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const pairs = samplePairs(pool, 4, random);
      expect(pairs.length).toBeGreaterThan(0);
      const keys = pairs.map(([x, y]) => [x.id, y.id].sort().join());
      expect(new Set(keys).size).toBe(keys.length);
      for (const [x, y] of pairs) {
        expect(x.group).toBe(y.group);
        expect(x.id).not.toBe(y.id);
        orientations.add(`${x.id}>${y.id}`);
      }
    }
    expect(orientations).toContain("a1>a2");
    expect(orientations).toContain("a2>a1");
  });

  it("returns nothing when no question has two hypotheses", () => {
    expect(samplePairs([entry("x", 0), entry("y", 1)], 4)).toEqual([]);
  });

  it("deduplicates hypotheses sharing several domain groups", () => {
    const pairs = samplePairs(
      [entry("a", 0), entry("b", 0), entry("a", 1), entry("b", 1)],
      4,
      seeded(7),
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0].map((hypothesis) => hypothesis.id).sort()).toEqual(["a", "b"]);
  });

  function tally(pool: PoolEntry[]) {
    const random = seeded(3);
    const counts = new Map<string, number>();
    for (let i = 0; i < 2000; i++) {
      for (const [x, y] of samplePairs(pool, 1, random)) {
        const key = [x.id, y.id].sort().join();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return (key: string) => counts.get(key) ?? 0;
  }

  it("favours hypotheses with few votes", () => {
    const n = tally([entry("new", 0), entry("v1", 0, 400, 1000), entry("v2", 0, 400, 1000)]);
    expect(n("new,v1") + n("new,v2")).toBeGreaterThan(10 * n("v1,v2"));
  });

  it("favours closely rated opponents", () => {
    const n = tally([
      entry("anchor", 0, 50, 1000),
      entry("close", 0, 50, 1010),
      entry("far", 0, 50, 1600),
    ]);
    expect(n("anchor,close")).toBeGreaterThan(2 * n("anchor,far"));
  });
});

describe("matchup IDs", () => {
  it("round-trips canonical pair IDs regardless of argument order", () => {
    const id = newPairId("h:b#2", "h a");
    expect(newPairId("h a", "h:b#2")).toBe(id);
    expect(parseNewPairId(id)).toEqual(["h a", "h:b#2"]);
    expect(parsePresentedMatchupId(presentMatchupId(id, true))).toEqual({
      baseId: id,
      reversed: true,
    });
    expect(parsePresentedMatchupId("m-1")).toEqual({ baseId: "m-1", reversed: false });
  });

  it.each([
    "m-1",
    "pair:",
    "pair:a",
    "pair:b:a",
    "pair:a:a",
    "pair:a:b:c",
    "pair:%E0:b",
    "pair:%61:b",
  ])("rejects %s as a new pair", (id) => {
    expect(parseNewPairId(id)).toBeNull();
  });
});
