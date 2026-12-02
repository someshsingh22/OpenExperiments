import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";
import {
  REFIT_KEY,
  claimRefitIfDue,
  fitBradleyTerry,
  refreshArenaRatings,
  winProbability,
} from "./arena-ranking";

vi.mock("@/lib/edge-cache", () => ({ invalidateCached: async () => {} }));
vi.mock("@cloudflare/next-on-pages", () => ({ getRequestContext: vi.fn() }));

describe("fitBradleyTerry", () => {
  it("rates evenly matched hypotheses equally around the base rating", () => {
    const ratings = fitBradleyTerry([
      { a: "x", b: "y", winsA: 5, winsB: 5, ties: 0 },
      { a: "y", b: "z", winsA: 0, winsB: 0, ties: 4 },
    ]);
    for (const rating of ratings.values()) expect(rating).toBeCloseTo(1000, 1);
  });

  it("orders by strength, keeps unbeaten hypotheses finite and matches observed odds", () => {
    const ratings = fitBradleyTerry([
      { a: "strong", b: "mid", winsA: 30, winsB: 10, ties: 0 },
      { a: "mid", b: "weak", winsA: 30, winsB: 10, ties: 0 },
      { a: "unbeaten", b: "weak", winsA: 3, winsB: 0, ties: 0 },
    ]);
    const r = (id: string) => ratings.get(id)!;
    expect(r("strong")).toBeGreaterThan(r("mid"));
    expect(r("mid")).toBeGreaterThan(r("weak"));
    expect(Number.isFinite(r("unbeaten"))).toBe(true);
    // 3:1 observed odds, shrunk slightly toward even by the prior.
    expect(winProbability(r("strong"), r("mid"))).toBeGreaterThan(0.65);
    expect(winProbability(r("strong"), r("mid"))).toBeLessThan(0.75);
  });

  it("counts ties as half a win for each side", () => {
    const tied = fitBradleyTerry([{ a: "x", b: "y", winsA: 2, winsB: 0, ties: 2 }]);
    const split = fitBradleyTerry([{ a: "x", b: "y", winsA: 3, winsB: 1, ties: 0 }]);
    expect(tied.get("x")).toBeCloseTo(split.get("x")!, 6);
  });

  it("converges to the same answer from a warm start", () => {
    const results = [
      { a: "x", b: "y", winsA: 7, winsB: 2, ties: 1 },
      { a: "y", b: "z", winsA: 4, winsB: 4, ties: 0 },
    ];
    const cold = fitBradleyTerry(results);
    const warm = fitBradleyTerry(
      results,
      new Map([
        ["x", 1300],
        ["y", 800],
      ]),
    );
    for (const [id, rating] of cold) expect(warm.get(id)).toBeCloseTo(rating, 2);
  });
});

describe("arena refit storage", () => {
  let d1: TestD1;
  beforeEach(() => {
    d1 = createTestD1();
    for (const id of ["h-a", "h-b", "h-idle"]) seedHypothesis(d1, id);
    d1.sqlite.exec("INSERT INTO arena_matchups VALUES ('m-1', 'h-a', 'h-b', 4, 3, 1, 0, 1, 1)");
  });
  afterEach(() => d1.close());

  it("writes only hypotheses whose stored stats change", async () => {
    expect((await refreshArenaRatings(d1.db)).sort()).toEqual(["h-a", "h-b"]);
    const writes = d1.queries.filter((sql) => sql.startsWith("update")).length;

    expect(await refreshArenaRatings(d1.db)).toEqual([]);
    expect(d1.queries.filter((sql) => sql.startsWith("update")).length).toBe(writes);
    expect(d1.rows("SELECT arena_elo FROM hypotheses WHERE id = 'h-idle'")).toEqual([
      { arena_elo: null },
    ]);
  });

  it("lets exactly one caller claim a due refit", async () => {
    const now = 10_000;
    d1.sqlite.exec(`INSERT INTO rate_limits VALUES ('${REFIT_KEY}', ${now - 60}, 3)`);

    expect(await claimRefitIfDue(d1.db, now)).toBe(true);
    expect(await claimRefitIfDue(d1.db, now)).toBe(false);
    d1.sqlite.exec(`UPDATE rate_limits SET count = 2 WHERE key = '${REFIT_KEY}'`);
    expect(await claimRefitIfDue(d1.db, now + 10)).toBe(false);
    expect(await claimRefitIfDue(d1.db, now + 30)).toBe(true);
  });
});
