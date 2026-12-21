import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDB } from "@/db";
import { emailCodes, sessions, userAffiliations, users } from "@/db/schema";
import { hashPassword } from "@/lib/password";
import { createTestD1, type TestD1 } from "@/test-d1";
import { POST as login } from "./route";
import { POST as register } from "../register/route";
import { POST as verifyEmail } from "../verify-email/route";
import { POST as forgot } from "../password/forgot/route";
import { POST as reset } from "../password/reset/route";
import { POST as addAffiliation } from "../../affiliations/route";
import { POST as verifyAffiliation } from "../../affiliations/verify/route";

vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => ({
    env: {
      APP_URL: "https://example.test",
      BREVO_API_KEY: "xkeysib-test",
      EMAIL_FROM: "OpenExperiments <auth@example.test>",
    },
  }),
}));
vi.mock("@/db", () => ({ getDB: vi.fn() }));

let d1: TestD1;
let sent: { to: { email: string }[]; textContent: string }[];

beforeEach(() => {
  d1 = createTestD1();
  vi.mocked(getDB).mockReturnValue(d1.db);
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ id: "email-1" });
    }),
  );
});
afterEach(() => {
  d1.close();
  vi.unstubAllGlobals();
});

let ip = 0;
const post = (body: unknown, cookie?: string) =>
  new Request("https://example.test/api", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // A fresh IP per request keeps the per-IP auth limit out of these tests.
      "cf-connecting-ip": `10.0.0.${++ip}`,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
const lastCode = () => sent.at(-1)!.textContent.match(/\b(\d{6})\b/)![1];
const sessionOf = (res: Response) => res.headers.get("Set-Cookie")?.match(/session=([^;]+)/)?.[1];

describe("email + password signup", () => {
  it("creates the account only after the emailed code is confirmed", async () => {
    const res = await register(
      post({ name: "Ada Lovelace", email: "Ada@Lab.Example", password: "correct horse" }),
    );
    expect(res.status).toBe(202);
    expect(await d1.db.select().from(users)).toHaveLength(0);
    expect(sent[0].to).toEqual([{ email: "ada@lab.example" }]);

    const wrong = await verifyEmail(
      post({
        email: "ada@lab.example",
        code: lastCode() === "000000" ? "111111" : "000000",
        purpose: "signup",
      }),
    );
    expect(wrong.status).toBe(400);

    const ok = await verifyEmail(
      post({ email: "ada@lab.example", code: lastCode(), purpose: "signup" }),
    );
    expect(ok.status).toBe(201);
    expect(await ok.json()).toMatchObject({ isNewUser: true, user: { name: "Ada Lovelace" } });
    expect(sessionOf(ok)).toBeTruthy();
    const [user] = await d1.db.select().from(users);
    expect(user.email).toBe("ada@lab.example");
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(await d1.db.select().from(emailCodes)).toHaveLength(0);

    const again = await verifyEmail(
      post({ email: "ada@lab.example", code: lastCode(), purpose: "signup" }),
    );
    expect(again.status).toBe(400);
    expect(
      (await register(post({ name: "Ada", email: "ada@lab.example", password: "another pass" })))
        .status,
    ).toBe(409);

    const signedIn = await login(post({ email: "ADA@lab.example", password: "correct horse" }));
    expect(signedIn.status).toBe(200);
    expect(sessionOf(signedIn)).toBeTruthy();
    expect((await login(post({ email: "ada@lab.example", password: "wrong pass!" }))).status).toBe(
      401,
    );
  });

  it("discards a code after five wrong guesses", async () => {
    await register(post({ name: "Ada", email: "ada@lab.example", password: "correct horse" }));
    const code = lastCode();
    const bad = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) {
      const r = await verifyEmail(post({ email: "ada@lab.example", code: bad, purpose: "signup" }));
      expect(((await r.json()) as { code: string }).code).toBe("code_invalid");
    }
    const locked = await verifyEmail(
      post({ email: "ada@lab.example", code: bad, purpose: "signup" }),
    );
    expect(((await locked.json()) as { code: string }).code).toBe("code_locked");
    const late = await verifyEmail(post({ email: "ada@lab.example", code, purpose: "signup" }));
    expect(late.status).toBe(400);
    expect(await d1.db.select().from(users)).toHaveLength(0);
  });
});

describe("legacy and recovery flows", () => {
  beforeEach(async () => {
    await d1.db.insert(users).values({
      id: "legacy",
      email: "old@lab.example",
      passwordHash: await hashPassword("old password"),
      profileCompleted: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    await d1.db
      .insert(sessions)
      .values({ id: "stale", userId: "legacy", expiresAt: 9e9, createdAt: 1 });
  });

  it("makes an unverified password account confirm its email before signing in", async () => {
    const res = await login(post({ email: "old@lab.example", password: "old password" }));
    expect(res.status).toBe(202);
    expect(sessionOf(res)).toBeUndefined();
    const ok = await verifyEmail(
      post({ email: "old@lab.example", code: lastCode(), purpose: "verify" }),
    );
    expect(ok.status).toBe(200);
    expect(sessionOf(ok)).toBeTruthy();
    const [user] = await d1.db.select().from(users);
    expect(user.emailVerifiedAt).not.toBeNull();
  });

  it("resets the password and signs out other sessions without revealing unknown emails", async () => {
    expect((await forgot(post({ email: "nobody@lab.example" }))).status).toBe(202);
    expect(sent).toHaveLength(0);

    expect((await forgot(post({ email: "old@lab.example" }))).status).toBe(202);
    const res = await reset(
      post({ email: "old@lab.example", code: lastCode(), password: "brand new pass" }),
    );
    expect(res.status).toBe(200);
    const rows = await d1.db.select().from(sessions);
    expect(rows.map((s) => s.id)).toEqual([sessionOf(res)]);
    expect(
      (await login(post({ email: "old@lab.example", password: "brand new pass" }))).status,
    ).toBe(200);
  });
});

describe("affiliations", () => {
  beforeEach(async () => {
    await d1.db.insert(users).values([
      { id: "ada", email: "ada@gmail.com", emailVerifiedAt: 1, createdAt: 1, updatedAt: 1 },
      { id: "bob", email: "bob@lab.example", emailVerifiedAt: 1, createdAt: 1, updatedAt: 1 },
    ]);
    await d1.db.insert(sessions).values([
      { id: "ada-session", userId: "ada", expiresAt: 9e9, createdAt: 1 },
      { id: "bob-session", userId: "bob", expiresAt: 9e9, createdAt: 1 },
    ]);
  });
  const ada = "session=ada-session";

  it("verifies a work email and records it on the profile", async () => {
    const res = await addAffiliation(post({ name: "Example Lab", email: "ada@lab.example" }, ada));
    expect(res.status).toBe(202);
    // Another user cannot redeem Ada's code.
    const stolen = await verifyAffiliation(
      post({ email: "ada@lab.example", code: lastCode() }, "session=bob-session"),
    );
    expect(stolen.status).toBe(400);
    const ok = await verifyAffiliation(post({ email: "ada@lab.example", code: lastCode() }, ada));
    expect(ok.status).toBe(201);
    const [row] = await d1.db.select().from(userAffiliations);
    expect(row).toMatchObject({ userId: "ada", name: "Example Lab", email: "ada@lab.example" });
    const [user] = await d1.db.select().from(users).limit(1);
    expect(user.affiliation).toBe("Example Lab");
  });

  it("rejects personal webmail and emails owned by someone else", async () => {
    expect(
      (await addAffiliation(post({ name: "Gmail", email: "ada2@gmail.com" }, ada))).status,
    ).toBe(400);
    expect(
      (await addAffiliation(post({ name: "Lab", email: "bob@lab.example" }, ada))).status,
    ).toBe(409);
    expect((await addAffiliation(post({ name: "Lab", email: "x@lab.example" }))).status).toBe(401);
    expect(sent).toHaveLength(0);
  });
});
