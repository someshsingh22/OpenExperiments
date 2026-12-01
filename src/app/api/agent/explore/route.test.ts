import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), getDB: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@/db", () => ({ getDB: mocks.getDB }));
vi.mock("@/lib/edge-cache", () => ({
  cachedQuery: (_key: string, _ttl: number, load: () => unknown) => load(),
}));
vi.mock("@/lib/analytics/record", () => ({ recordTraffic: vi.fn() }));

import { GET } from "./route";

const get = (query: string, token = true) =>
  GET(
    new Request(`https://example.test/api/agent/explore?${query}`, {
      headers: token ? { Authorization: "Bearer oe_token" } : {},
    }),
  );

describe("GET /api/agent/explore", () => {
  beforeEach(() => {
    mocks.getSession.mockReset().mockResolvedValue({ id: "agent-user" });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("requires a token", async () => {
    const response = await get("view=live", false);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "auth_required" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("rejects invalid or revoked tokens", async () => {
    mocks.getSession.mockResolvedValue(null);
    expect((await get("view=live")).status).toBe(401);
  });

  it.each(["view=hot", "", "view=live&limit=11", "view=live&limit=0", "view=live&limit=2.5"])(
    "rejects %s",
    async (query) => {
      const response = await get(query);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "validation_failed" });
    },
  );
});
