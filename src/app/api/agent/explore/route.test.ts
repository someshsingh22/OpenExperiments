import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getDB: vi.fn(),
  ipLimit: vi.fn(),
  userLimit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => ({ env: { MCP_SERVER_SECRET: "worker-secret" } }),
}));
vi.mock("@/lib/rate-limit", async (load) => ({
  ...(await load<typeof import("@/lib/rate-limit")>()),
  enforceIpRateLimit: mocks.ipLimit,
  enforceUserRateLimit: mocks.userLimit,
}));
vi.mock("@/db", () => ({ getDB: mocks.getDB }));
vi.mock("@/lib/edge-cache", () => ({
  cachedQuery: (_key: string, _ttl: number, load: () => unknown) => load(),
}));
vi.mock("@/lib/analytics/record", () => ({ recordTraffic: vi.fn() }));

import { GET } from "./route";

const get = (query: string, token = true, headers: Record<string, string> = {}) =>
  GET(
    new Request(`https://example.test/api/agent/explore?${query}`, {
      headers: token ? { Authorization: "Bearer oe_token", ...headers } : headers,
    }),
  );

describe("GET /api/agent/explore", () => {
  beforeEach(() => {
    mocks.getSession.mockReset().mockResolvedValue({ id: "agent-user" });
    mocks.ipLimit.mockReset().mockResolvedValue({ response: null, headers: {} });
    mocks.userLimit.mockReset().mockResolvedValue({ response: null, headers: {} });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("serves anonymous reads without a session lookup", async () => {
    const response = await get("view=hot", false);
    expect(response.status).toBe(400);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.userLimit).not.toHaveBeenCalled();
    expect(mocks.ipLimit).toHaveBeenCalledWith(expect.any(Request), expect.anything(), undefined);
  });

  it("limits signed-in agents per user", async () => {
    await get("view=hot");
    expect(mocks.userLimit).toHaveBeenCalledWith("agent-user", expect.anything());
    expect(mocks.ipLimit).not.toHaveBeenCalled();
  });

  it.each([
    ["worker-secret", "203.0.113.7"],
    ["wrong", undefined],
  ])("trusts a forwarded client IP only with the worker secret (%s)", async (secret, ip) => {
    await get("view=hot", false, {
      "X-MCP-Secret": secret,
      "X-OpenExperiments-Client-IP": "203.0.113.7",
    });
    expect(mocks.ipLimit).toHaveBeenCalledWith(expect.any(Request), expect.anything(), ip);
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
