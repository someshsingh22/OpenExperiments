import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDB } from "@/db";
import { users, sessions } from "@/db/schema";
import { createTestD1, type TestD1 } from "@/test-d1";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  exchange: vi.fn(async () => ({ accessToken: () => "test-access-token" })),
}));
vi.mock("arctic", () => ({
  Google: class {
    validateAuthorizationCode = mocks.exchange;
  },
}));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => ({
    env: {
      APP_URL: "https://example.test",
      GOOGLE_CLIENT_ID: "test-client",
      GOOGLE_CLIENT_SECRET: "test-secret",
    },
  }),
}));
vi.mock("@/db", () => ({ getDB: vi.fn() }));

let d1: TestD1;
const identity = {
  sub: "google-1",
  email: "researcher@example.test",
  email_verified: true,
  name: "Researcher",
  picture: "https://example.test/avatar.png",
};

function callback() {
  return GET(
    new Request("https://example.test/api/auth/google/callback?code=test-code&state=test-state", {
      headers: {
        Cookie: "oauth_state=test-state; code_verifier=test-verifier; login_return_to=%2Fsubmit",
      },
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  d1 = createTestD1();
  vi.mocked(getDB).mockReturnValue(d1.db);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(identity)),
  );
});
afterEach(() => {
  d1.close();
  vi.unstubAllGlobals();
});

describe("Google-only authentication", () => {
  it.each([false, undefined, "true"])(
    "rejects email_verified=%s before any database write",
    async (verified) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ ...identity, email_verified: verified })),
      );
      const response = await callback();
      expect(response.status).toBe(403);
      expect(response.headers.get("Set-Cookie")).toBeNull();
      expect(vi.mocked(getDB)).not.toHaveBeenCalled();
    },
  );

  it("creates a verified Google account and preserves the onboarding return path", async () => {
    const response = await callback();
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(
      "https://example.test/complete-profile?returnTo=%2Fsubmit",
    );
    const [account] = await d1.db.select().from(users);
    expect(account.googleId).toBe(identity.sub);
    expect(account.passwordHash).toBeNull();
    const [session] = await d1.db.select().from(sessions);
    expect(session.userId).toBe(account.id);
    expect(response.headers.get("Set-Cookie")).toContain("HttpOnly; Secure; SameSite=Lax");
  });

  it("signs in an existing Google user without changing their account ID", async () => {
    await d1.db.insert(users).values({
      id: "existing",
      googleId: identity.sub,
      email: identity.email,
      name: "Old name",
      profileCompleted: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    const response = await callback();
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://example.test/submit");
    const [session] = await d1.db.select().from(sessions);
    expect(session.userId).toBe("existing");
    expect(await d1.db.select().from(users)).toHaveLength(1);
  });

  it("rejects a password-account email collision without linking or overwriting it", async () => {
    await d1.db.insert(users).values({
      id: "password-account",
      email: identity.email,
      passwordHash: "existing-hash",
      name: "Existing researcher",
      createdAt: 1,
      updatedAt: 1,
    });
    const response = await callback();
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("Account linking is not enabled");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    const [account] = await d1.db.select().from(users);
    expect(account.googleId).toBeNull();
    expect(account.passwordHash).toBe("existing-hash");
    expect(await d1.db.select().from(sessions)).toHaveLength(0);
  });

  it("links Google to a verified password account for the same email", async () => {
    await d1.db.insert(users).values({
      id: "password-account",
      email: identity.email.toUpperCase(),
      passwordHash: "existing-hash",
      name: "Existing researcher",
      emailVerifiedAt: 5,
      profileCompleted: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    const response = await callback();
    expect(response.status).toBe(302);
    const [account] = await d1.db.select().from(users);
    expect(account.googleId).toBe(identity.sub);
    expect(account.name).toBe("Existing researcher");
    expect(account.passwordHash).toBe("existing-hash");
    const [session] = await d1.db.select().from(sessions);
    expect(session.userId).toBe("password-account");
  });

  it("rejects a Google email change that collides with another account", async () => {
    await d1.db.insert(users).values([
      {
        id: "existing",
        googleId: identity.sub,
        email: "old@example.test",
        createdAt: 1,
        updatedAt: 1,
      },
      { id: "other", email: identity.email, createdAt: 1, updatedAt: 1 },
    ]);
    const response = await callback();
    expect(response.status).toBe(409);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await d1.db.select().from(sessions)).toHaveLength(0);
  });
});
