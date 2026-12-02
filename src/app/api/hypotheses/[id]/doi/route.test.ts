import { beforeEach, describe, expect, it, vi } from "vitest";
import { canRegisterDoi, doiAdminIds } from "@/lib/hypothesis-doi";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  env: {} as Record<string, string | undefined>,
  hypothesis: { id: "h-1", submittedBy: "author-1" } as Record<string, unknown> | undefined,
}));

vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: async () => null,
  RATE_LIMITS: { write: {} },
}));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => ({ env: mocks.env, ctx: { waitUntil: vi.fn() } }),
}));
vi.mock("@/db", () => ({
  getDB: () => ({
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => (mocks.hypothesis ? [mocks.hypothesis] : []) }),
      }),
    }),
  }),
}));

const post = (body: unknown) =>
  POST(
    new Request("https://example.test/api/hypotheses/h-1/doi", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "h-1" }) },
  );

describe("POST /api/hypotheses/[id]/doi guards", () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue({ id: "author-1" });
    mocks.env = { ZENODO_TOKEN: "t" };
    mocks.hypothesis = { id: "h-1", submittedBy: "author-1" };
  });

  it("requires sign-in", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    expect((await post({ consent: true })).status).toBe(401);
  });

  it("is unavailable until Zenodo is configured", async () => {
    mocks.env = {};
    expect((await post({ consent: true })).status).toBe(503);
  });

  it("requires explicit licence consent", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ consent: "yes" })).status).toBe(400);
  });

  it("only lets the author register", async () => {
    mocks.hypothesis = { id: "h-1", submittedBy: "someone-else" };
    expect((await post({ consent: true })).status).toBe(403);
    mocks.hypothesis = undefined;
    expect((await post({ consent: true })).status).toBe(404);
  });

  it("also lets a listed author (by account email) or an admin register", () => {
    const h = { submittedBy: null, authors: [{ name: "S I Harini", email: "Harini@x.org" }] };
    const admins = doiAdminIds({ ADMIN_USER_IDS: " admin-1 , " });
    expect(canRegisterDoi(h, { id: "u-2", email: "harini@x.org" }, admins)).toBe(true);
    expect(canRegisterDoi(h, { id: "admin-1", email: null }, admins)).toBe(true);
    expect(canRegisterDoi(h, { id: "u-3", email: "other@x.org" }, admins)).toBe(false);
    expect(canRegisterDoi(h, null, admins)).toBe(false);
  });
});
