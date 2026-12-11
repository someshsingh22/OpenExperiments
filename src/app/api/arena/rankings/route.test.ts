import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";

const mocks = vi.hoisted(() => ({ getDB: vi.fn() }));
vi.mock("@/db", () => ({ getDB: mocks.getDB }));
vi.mock("@/lib/edge-cache", () => ({
  cachedQuery: vi.fn((_key: string, _ttl: number, load: () => Promise<unknown>) => load()),
  invalidateCached: async () => {},
}));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => {
    throw new Error("no request context");
  },
}));

import { cachedQuery } from "@/lib/edge-cache";
import { GET, runtime } from "./route";

let d1: TestD1;

beforeEach(() => {
  d1 = createTestD1();
  mocks.getDB.mockReturnValue(d1.db);
});
afterEach(() => d1.close());

describe("arena rankings GET", () => {
  it("returns empty rankings with the public cache policy", async () => {
    const response = await GET();

    expect(await response.json()).toEqual({ data: [] });
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=120, s-maxage=300");
    expect(runtime).toBe("edge");
  });

  it("ranks rated completed hypotheses by rating with stable ID ties, in one read", async () => {
    const rated = { phase: "completed", winRate: 50, arenaWins: 1, arenaTotal: 2 } as const;
    seedHypothesis(d1, "h-b", { ...rated, arenaElo: 1_050 });
    seedHypothesis(d1, "h-a", { ...rated, arenaElo: 1_050 });
    seedHypothesis(d1, "h-top", { ...rated, arenaElo: 1_200, winRate: 40, arenaTotal: 5 });
    seedHypothesis(d1, "h-live", { arenaElo: 2_000 });
    seedHypothesis(d1, "h-unrated", { phase: "completed" });

    const body = (await (await GET()).json()) as {
      data: { id: string; rating: number; winRate: number; battles: number }[];
    };

    expect(body.data.map((row) => [row.id, row.rating])).toEqual([
      ["h-top", 1_200],
      ["h-a", 1_050],
      ["h-b", 1_050],
    ]);
    expect(body.data[0]).toMatchObject({ winRate: 40, battles: 5, domain: ["persuasion"] });
    expect(cachedQuery).toHaveBeenCalledWith("arena:rankings:v1", 300, expect.any(Function));
    expect(d1.roundTrips).toEqual([1]);
  });
});
