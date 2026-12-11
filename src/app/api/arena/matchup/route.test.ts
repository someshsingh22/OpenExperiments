import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";
import { newPairId } from "@/lib/arena-pairing";
import { REFIT_KEY } from "@/lib/arena-ranking";
import { cachedQuery } from "@/lib/edge-cache";

const mocks = vi.hoisted(() => ({ getDB: vi.fn(), getSession: vi.fn() }));
vi.mock("@/db", () => ({ getDB: mocks.getDB }));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@/lib/edge-cache", () => ({
  cachedQuery: vi.fn((_key: string, _ttl: number, load: () => Promise<unknown>) => load()),
  invalidateCached: async () => {},
}));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => {
    throw new Error("no request context");
  },
}));

import { GET, runtime } from "./route";

interface Matchup {
  id: string;
  totalVotes: number;
  votesA: number;
  votesB: number;
  votesTie: number;
  hypothesisA: { id: string; statement: string; domain: string[] };
  hypothesisB: { id: string; statement: string; domain: string[] };
}

let d1: TestD1;
const request = (query = "") =>
  new Request(`https://example.test/api/arena/matchup${query}`, {
    headers: { "cf-connecting-ip": "203.0.113.7" },
  });

async function serve(query = "") {
  const response = await GET(request(query));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  return ((await response.json()) as { data: Matchup }).data;
}

beforeEach(() => {
  d1 = createTestD1();
  mocks.getDB.mockReturnValue(d1.db);
  mocks.getSession.mockResolvedValue(null);
});
afterEach(() => {
  d1.close();
  vi.restoreAllMocks();
});

describe("arena matchup GET", () => {
  function seedFilteredPool() {
    seedHypothesis(d1, "h-a");
    seedHypothesis(d1, "h-b", { domains: ["persuasion", "memorability"] });
    for (const id of ["h-c", "h-d"]) {
      seedHypothesis(d1, id, { problemStatement: "Question two", domains: ["memorability"] });
    }
    seedHypothesis(d1, "h-archived", {
      problemStatement: "Question two",
      domains: ["memorability"],
      phase: "completed",
    });
  }

  it.each([
    ["?domain=persuasion", ["h-a", "h-b"]],
    ["?domain=memorability", ["h-c", "h-d"]],
    ["?domain=memorability&domain=unknown", ["h-c", "h-d"]],
  ])("restricts both sides before sampling for %s", async (query, expected) => {
    seedFilteredPool();
    for (let i = 0; i < 5; i++) {
      const matchup = await serve(query);
      expect([matchup.hypothesisA.id, matchup.hypothesisB.id].sort()).toEqual(expected);
    }
  });

  it.each(["?domain=missing", "?domain=missing&domain=unknown", "?domain=%25", "?domain=persua"])(
    "never falls back to unrelated pairs for %s",
    async (query) => {
      seedFilteredPool();
      const response = await GET(request(query));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "No matchups available" });
    },
  );

  it("samples multiple selected domains without crossing domains within a pair", async () => {
    for (const id of ["p1", "p2"]) seedHypothesis(d1, id);
    for (const id of ["m1", "m2"]) seedHypothesis(d1, id, { domains: ["memorability"] });
    seedHypothesis(d1, "other", { domains: ["software"] });
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const matchup = await serve("?domain=persuasion&domain=memorability");
      const ids = [matchup.hypothesisA.id, matchup.hypothesisB.id].sort().join();
      expect(["m1,m2", "p1,p2"]).toContain(ids);
      seen.add(ids);
    }
    expect(seen).toEqual(new Set(["m1,m2", "p1,p2"]));
  });

  it.each(["", "?domain=persuasion", "?domain=persuasion&domain=memorability"])(
    "keeps problem statements separate even when they share selected domains for %s",
    async (query) => {
      for (const id of ["q1-a", "q1-b"]) seedHypothesis(d1, id);
      for (const id of ["q2-a", "q2-b"]) {
        seedHypothesis(d1, id, {
          problemStatement: "Question two",
          domains: ["persuasion", "memorability"],
        });
      }

      for (let i = 0; i < 12; i++) {
        const matchup = await serve(query);
        const ids = [matchup.hypothesisA.id, matchup.hypothesisB.id].sort().join();
        expect(["q1-a,q1-b", "q2-a,q2-b"]).toContain(ids);
      }
    },
  );

  it.each(["?domain=persuasion", "?domain=persuasion&domain=memorability"])(
    "does not combine singleton problem statements to fill a selected domain for %s",
    async (query) => {
      seedHypothesis(d1, "q1-only");
      seedHypothesis(d1, "q2-only", { problemStatement: "Question two" });
      const response = await GET(request(query));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "No matchups available" });
    },
  );

  it.each(["", "?domain=persuasion&domain=memorability"])(
    "returns no pair when hypotheses have no domain in common for %s",
    async (query) => {
      seedHypothesis(d1, "h-a");
      seedHypothesis(d1, "h-b", { domains: ["memorability"] });
      expect((await GET(request(query))).status).toBe(404);
    },
  );

  it("separates cached selections and canonicalizes duplicate domains", async () => {
    seedFilteredPool();
    await serve("?domain=persuasion&domain=memorability&domain=persuasion");
    expect(cachedQuery).toHaveBeenCalledWith(
      'arena:pool:v3:["memorability","persuasion"]',
      60,
      expect.any(Function),
    );
    expect(cachedQuery).toHaveBeenCalledWith("arena:llm-campaign:v1", 60, expect.any(Function));
    await serve("?domain=persuasion");
    expect(cachedQuery).toHaveBeenCalledWith(
      'arena:pool:v3:["persuasion"]',
      60,
      expect.any(Function),
    );
    await serve();
    expect(cachedQuery).toHaveBeenCalledWith("arena:pool:v3:[]", 60, expect.any(Function));
  });

  it("returns 404 when no question has two live hypotheses", async () => {
    seedHypothesis(d1, "h-a");
    seedHypothesis(d1, "h-b", { problemStatement: "Question two" });
    seedHypothesis(d1, "h-c", { phase: "completed" });

    const response = await GET(request());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No matchups available" });
    expect(runtime).toBe("edge");
  });

  it("serves a same-question pair on the fly without writing it", async () => {
    seedHypothesis(d1, "h-a");
    seedHypothesis(d1, "h-b");
    seedHypothesis(d1, "h-x", { problemStatement: "Question two" });
    d1.sqlite.exec(`INSERT INTO rate_limits VALUES ('${REFIT_KEY}', ${Date.now()}, 0)`);

    for (let i = 0; i < 10; i++) {
      const matchup = await serve();
      const ids = [matchup.hypothesisA.id, matchup.hypothesisB.id];
      expect([...ids].sort()).toEqual(["h-a", "h-b"]);
      expect(matchup).toMatchObject({ totalVotes: 0, votesA: 0, votesB: 0, votesTie: 0 });
      expect(matchup.id).toBe(`${newPairId("h-a", "h-b")}${ids[0] === "h-b" ? "#r" : ""}`);
      expect(matchup.hypothesisA).toMatchObject({ statement: `Statement ${ids[0]}` });
      expect(matchup.hypothesisA).not.toHaveProperty("rationale");
    }
    expect(d1.rows("SELECT * FROM arena_matchups")).toEqual([]);
    // Pool + campaign reads, then one batch of marker + matchups (card details come from cached pool).
    expect(d1.roundTrips.slice(0, 3)).toEqual([1, 1, 2]);
  });

  it("presents an existing row in the sampled orientation with matching counters", async () => {
    seedHypothesis(d1, "h-a");
    seedHypothesis(d1, "h-b");
    d1.sqlite.exec("INSERT INTO arena_matchups VALUES ('m-1', 'h-a', 'h-b', 8, 3, 2, 1, 1, 1)");

    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const matchup = await serve();
      seen.add(matchup.id);
      const reversed = matchup.id === "m-1#r";
      expect(matchup.hypothesisA.id).toBe(reversed ? "h-b" : "h-a");
      expect([matchup.votesA, matchup.votesB]).toEqual(reversed ? [2, 3] : [3, 2]);
      expect(matchup).toMatchObject({ totalVotes: 8, votesTie: 1 });
    }
    expect(seen).toEqual(new Set(["m-1", "m-1#r"]));
  });

  it("prefers a pair this voter has not judged", async () => {
    for (const id of ["h-a", "h-b", "h-c"]) seedHypothesis(d1, id);
    d1.sqlite.exec(`
      INSERT INTO users (id, created_at, updated_at) VALUES ('user-1', 1, 1);
      INSERT INTO arena_matchups VALUES ('m-ab', 'h-a', 'h-b', 1, 1, 0, 0, 1, 1);
      INSERT INTO arena_votes VALUES ('v-1', 'm-ab', 'user-1', NULL, 'a', 1);
    `);
    mocks.getSession.mockResolvedValue({ id: "user-1" });
    // Candidates in order: a–b (anchor a, uniform pick b), then a–c.
    const draws = [0, 0, 0, 0, 0, 0, 0.99, 0];
    vi.spyOn(Math, "random").mockImplementation(() => draws.shift() ?? 0.5);

    const matchup = await serve();

    expect([matchup.hypothesisA.id, matchup.hypothesisB.id]).toEqual(["h-a", "h-c"]);
    expect(matchup.id).toBe(newPairId("h-a", "h-c"));
  });

  it("triggers a due refit in the background but not a throttled one", async () => {
    seedHypothesis(d1, "h-a");
    seedHypothesis(d1, "h-b");
    d1.sqlite.exec("INSERT INTO arena_matchups VALUES ('m-1', 'h-a', 'h-b', 3, 3, 0, 0, 1, 1)");
    const now = Math.floor(Date.now() / 1000);
    d1.sqlite.exec(`INSERT INTO rate_limits VALUES ('${REFIT_KEY}', ${now}, 4)`);

    await serve();
    expect(d1.rows("SELECT arena_elo FROM hypotheses WHERE arena_elo IS NOT NULL")).toEqual([]);

    d1.sqlite.exec(`UPDATE rate_limits SET window_start = ${now - 60} WHERE key = '${REFIT_KEY}'`);
    await serve();
    const [a, b] = d1.rows("SELECT arena_elo FROM hypotheses ORDER BY id") as {
      arena_elo: number;
    }[];
    expect(a.arena_elo).toBeGreaterThan(1000);
    expect(b.arena_elo).toBeLessThan(1000);
    expect(d1.rows(`SELECT count FROM rate_limits WHERE key = '${REFIT_KEY}'`)).toEqual([
      { count: 0 },
    ]);
  });
});
