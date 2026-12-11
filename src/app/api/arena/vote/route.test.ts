import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";
import { newPairId } from "@/lib/arena-pairing";
import { REFIT_KEY } from "@/lib/arena-ranking";
import { exploreDataKey } from "@/lib/feed-blend";

const mocks = vi.hoisted(() => ({
  getDB: vi.fn(),
  getSession: vi.fn(),
  invalidateCached: vi.fn<(key: string) => Promise<void>>(async () => {}),
}));
vi.mock("@/db", () => ({ getDB: mocks.getDB }));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@/lib/edge-cache", () => ({ invalidateCached: mocks.invalidateCached }));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => {
    throw new Error("no request context");
  },
}));

import { POST, runtime } from "./route";

const url = "https://openexperiments.example/api/arena/vote";
const origin = new URL(url).origin;
const validBody = JSON.stringify({ matchupId: "m-1", vote: "a" });
const pairAB = newPairId("h-a", "h-b");

let d1: TestD1;

function request(body = validBody, headers: Record<string, string> = {}) {
  const requestHeaders = new Headers({
    "Content-Type": "application/json",
    "cf-connecting-ip": "203.0.113.7",
  });
  for (const [name, value] of Object.entries(headers)) {
    requestHeaders.set(name, value);
  }
  return new Request(url, { method: "POST", headers: requestHeaders, body });
}

const vote = (matchupId: string, choice: string, headers: Record<string, string> = {}) =>
  POST(request(JSON.stringify({ matchupId, vote: choice }), headers));

const arenaQueries = () => d1.queries.filter((sql) => /arena_/.test(sql));

function expectNoArenaWork() {
  expect(mocks.getSession).not.toHaveBeenCalled();
  expect(arenaQueries()).toEqual([]);
}

const matchupRow = (id: string) =>
  d1.rows(
    `SELECT hypothesis_a_id a, hypothesis_b_id b, total_votes, votes_a, votes_b, votes_tie FROM arena_matchups WHERE id = '${id}'`,
  )[0];

beforeEach(() => {
  d1 = createTestD1();
  mocks.getDB.mockReturnValue(d1.db);
  mocks.getSession.mockResolvedValue(null);
  seedHypothesis(d1, "h-a");
  seedHypothesis(d1, "h-b");
  d1.sqlite.exec(`
    INSERT INTO users (id, created_at, updated_at) VALUES ('user-1', 1, 1);
    INSERT INTO arena_matchups VALUES ('m-1', 'h-a', 'h-b', 5, 2, 1, 1, 1, 1);
  `);
});
afterEach(() => d1.close());

describe("arena vote request policy", () => {
  it.each([
    [
      "cross-origin anonymous text/plain",
      { "Content-Type": "text/plain", Origin: "https://evil.example" },
      415,
    ],
    ["cross-origin JSON", { Origin: "https://evil.example" }, 403],
    ["opaque origin", { Origin: "null" }, 403],
    ["cross-site fetch metadata without Origin", { "Sec-Fetch-Site": "cross-site" }, 403],
    [
      "cross-site metadata despite same Origin",
      { Origin: origin, "Sec-Fetch-Site": "Cross-Site" },
      403,
    ],
    ["different scheme", { Origin: origin.replace("https:", "http:") }, 403],
    ["different port", { Origin: `${origin}:8443` }, 403],
    [
      "forwarded origin spoof",
      {
        Origin: "https://evil.example",
        "X-Forwarded-Host": "evil.example",
        "X-Forwarded-Proto": "https",
        Host: "evil.example",
      },
      403,
    ],
    ["non-JSON media", { "Content-Type": "application/jsonp" }, 415],
    ["empty media", { "Content-Type": "" }, 415],
  ] as const)(
    "rejects %s before parsing, authentication or arena DB access",
    async (_name, headers, status) => {
      const incoming = request(validBody, headers);
      const parse = vi.spyOn(incoming, "json");

      const response = await POST(incoming);

      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error:
          status === 415
            ? "Content-Type must be application/json"
            : "Cross-site requests are not allowed",
      });
      expect(parse).not.toHaveBeenCalled();
      expectNoArenaWork();
    },
  );

  it("requires the media header even on an origin-absent client", async () => {
    const incoming = request();
    incoming.headers.delete("Content-Type");

    expect((await POST(incoming)).status).toBe(415);
    expectNoArenaWork();
  });

  it.each([
    ["{", "Invalid JSON body"],
    ["", "Invalid JSON body"],
    ["null", "Body must be a JSON object"],
    ['"string"', "Body must be a JSON object"],
    ["1", "Body must be a JSON object"],
    ["true", "Body must be a JSON object"],
    ["[]", "Body must be a JSON object"],
  ])("returns explicit 400 for body %s without auth/DB work", async (body, error) => {
    const response = await POST(request(body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
    expectNoArenaWork();
  });

  it.each([
    {},
    { matchupId: "m-1" },
    { matchupId: 1, vote: "a" },
    { matchupId: "m-1", vote: ["a"] },
    { matchupId: "", vote: "a" },
    { matchupId: "m-1", vote: "invalid" },
  ])("rejects invalid vote fields before auth/DB work: %j", async (body) => {
    expect((await POST(request(JSON.stringify(body)))).status).toBe(400);
    expectNoArenaWork();
  });

  it("rejects agent bearer tokens before any database work", async () => {
    const response = await POST(request(validBody, { Authorization: "Bearer oe_token" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "agent_action_not_allowed" });
    expectNoArenaWork();
  });

  it.each([
    ["same-origin browser", { Origin: origin, "Sec-Fetch-Site": "same-origin" }],
    ["origin-absent MCP/server", {}],
    [
      "header case and charset",
      {
        "CONTENT-TYPE": "Application/JSON; Charset=UTF-8",
        ORIGIN: origin,
        "SEC-FETCH-SITE": "SAME-ORIGIN",
      },
    ],
    [
      "origin-absent client with untrusted forwarded headers",
      { "X-Forwarded-Host": "evil.example", "X-Forwarded-Proto": "http" },
    ],
  ] as const)("accepts anonymous voting for %s", async (_name, headers) => {
    const response = await POST(request(validBody, headers));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { id: "m-1", totalVotes: 6, votesA: 3, votesB: 1, votesTie: 1 },
    });
    expect(d1.rows("SELECT user_id, voter_ip_hash, vote FROM arena_votes")).toEqual([
      { user_id: null, voter_ip_hash: expect.stringMatching(/^[a-f0-9]{64}$/), vote: "a" },
    ]);
    expect(runtime).toBe("edge");
  });
});

describe("arena vote recording", () => {
  it.each([
    ["a", [6, 3, 1, 1]],
    ["b", [6, 2, 2, 1]],
    ["tie", [6, 2, 1, 2]],
    ["both_weak", [6, 2, 1, 1]],
  ] as const)("records an authenticated %s vote", async (choice, counts) => {
    mocks.getSession.mockResolvedValue({ id: "user-1" });

    expect((await vote("m-1", choice)).status).toBe(200);

    expect(Object.values(matchupRow("m-1")).slice(2)).toEqual(counts);
    expect(d1.rows("SELECT user_id, voter_ip_hash, vote FROM arena_votes")).toEqual([
      { user_id: "user-1", voter_ip_hash: null, vote: choice },
    ]);
  });

  it("maps a vote on a swapped presentation back to the stored side", async () => {
    const response = await vote("m-1#r", "a");

    expect(await response.json()).toEqual({
      data: { id: "m-1#r", totalVotes: 6, votesA: 2, votesB: 2, votesTie: 1 },
    });
    expect(d1.rows("SELECT vote FROM arena_votes")).toEqual([{ vote: "b" }]);
  });

  it("uses one read batch and one atomic write batch", async () => {
    const before = d1.roundTrips.length;
    d1.sqlite.exec(
      `INSERT INTO rate_limits VALUES ('${REFIT_KEY}', ${Math.floor(Date.now() / 1000)}, 0)`,
    );

    expect((await vote("m-1", "a")).status).toBe(200);

    // Reads (dedup + matchup), then writes (row + vote + counters + marker).
    expect(d1.roundTrips.slice(before)).toEqual([2, 4]);
  });

  it("rejects a repeat vote from the same voter in either orientation", async () => {
    expect((await vote("m-1", "a")).status).toBe(200);
    const repeat = await vote("m-1#r", "b");

    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toEqual({ error: "Already voted on this matchup" });
    expect(matchupRow("m-1")).toMatchObject({ total_votes: 6 });
  });

  it("creates an on-the-fly pair on its first vote in canonical orientation", async () => {
    seedHypothesis(d1, "h-c");
    const pairCA = newPairId("h-a", "h-c");

    const first = await vote(`${pairCA}#r`, "a");
    expect(await first.json()).toEqual({
      data: { id: `${pairCA}#r`, totalVotes: 1, votesA: 1, votesB: 0, votesTie: 0 },
    });
    expect(matchupRow(pairCA)).toEqual({
      a: "h-a",
      b: "h-c",
      total_votes: 1,
      votes_a: 0,
      votes_b: 1,
      votes_tie: 0,
    });

    const second = await vote(pairCA, "a", { "cf-connecting-ip": "198.51.100.1" });
    expect(await second.json()).toMatchObject({ data: { totalVotes: 2, votesA: 1, votesB: 1 } });
    expect((await vote(pairCA, "a")).status).toBe(409);
  });

  it.each([
    ["an unknown ID", "m-missing", () => {}],
    ["a malformed pair", "pair:h-b:h-a", () => {}],
    ["a pair with an unknown hypothesis", newPairId("h-a", "h-zz"), () => {}],
    [
      "a cross-question pair",
      newPairId("h-a", "h-q"),
      () => seedHypothesis(d1, "h-q", { problemStatement: "Question two" }),
    ],
    [
      "a pair with a finished hypothesis",
      newPairId("h-a", "h-done"),
      () => seedHypothesis(d1, "h-done", { phase: "completed" }),
    ],
    ["a pair that already has a row under another ID", pairAB, () => {}],
  ])("returns 404 without writes for %s", async (_name, matchupId, setup) => {
    setup();

    const response = await vote(matchupId, "a");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Matchup not found" });
    expect(d1.rows("SELECT id FROM arena_matchups")).toEqual([{ id: "m-1" }]);
    expect(d1.rows("SELECT id FROM arena_votes")).toEqual([]);
  });

  it("turns a concurrent duplicate into 409 and rolls back the batch", async () => {
    // Learn this voter's IP hash from a vote on another pair.
    seedHypothesis(d1, "h-c");
    expect((await vote(newPairId("h-a", "h-c"), "a")).status).toBe(200);
    const batch = d1.db.batch.bind(d1.db);
    vi.spyOn(d1.db, "batch")
      .mockImplementationOnce(batch)
      .mockImplementationOnce(async (statements) => {
        // A concurrent request lands between the dedup read and the write.
        d1.sqlite.exec(
          "INSERT INTO arena_votes SELECT 'raced', 'm-1', NULL, voter_ip_hash, 'a', 1 FROM arena_votes",
        );
        return batch(statements);
      });

    expect((await vote("m-1", "a")).status).toBe(409);
    expect(matchupRow("m-1")).toMatchObject({ total_votes: 5 });
    expect(d1.rows("SELECT count(*) n FROM arena_votes")).toEqual([{ n: 2 }]);
  });

  it("does not swallow unexpected database failures", async () => {
    const error = new Error("D1 unavailable");
    vi.spyOn(d1.db, "batch").mockRejectedValue(error);

    await expect(vote("m-1", "a")).rejects.toBe(error);
  });
});

describe("arena vote rating refits", () => {
  it("claims a due refit, then batches votes until the interval passes", async () => {
    expect((await vote("m-1", "a")).status).toBe(200);
    const rated = () =>
      d1.rows("SELECT id, arena_elo, win_rate, arena_total FROM hypotheses ORDER BY id");
    expect(rated()).toEqual([
      // The seeded row holds one both_weak vote, which BT and win rate ignore.
      { id: "h-a", arena_elo: expect.any(Number), win_rate: 70, arena_total: 5 },
      { id: "h-b", arena_elo: expect.any(Number), win_rate: 30, arena_total: 5 },
    ]);
    const [a, b] = rated() as { arena_elo: number }[];
    expect(a.arena_elo).toBeGreaterThan(1000);
    expect(a.arena_elo + b.arena_elo).toBeCloseTo(2000, -1);
    expect(mocks.invalidateCached.mock.calls.map(([key]) => key).sort()).toEqual([
      "arena:rankings:v1",
      exploreDataKey(),
      "home:data",
      "hypothesis:h-a",
      "hypothesis:h-b",
    ]);

    const snapshot = rated();
    expect((await vote("m-1", "b", { "cf-connecting-ip": "198.51.100.1" })).status).toBe(200);
    expect(rated()).toEqual(snapshot);
    expect(d1.rows(`SELECT count FROM rate_limits WHERE key = '${REFIT_KEY}'`)).toEqual([
      { count: 1 },
    ]);
  });
});
