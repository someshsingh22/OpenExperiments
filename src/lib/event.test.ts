import { describe, expect, it } from "vitest";
import { emailDigest, parseBadgeQr, suggestAffiliation } from "./event";

describe("parseBadgeQr", () => {
  it("reads the email from a neurips.cc badge URL", () => {
    expect(parseBadgeQr("https://neurips.cc/scan?code=x&email=Ada%40Example.org")).toBe(
      "ada@example.org",
    );
  });

  it.each([
    ["http://neurips.cc/scan?email=a@b.org"],
    ["https://neurips.cc.evil.com/scan?email=a@b.org"],
    ["https://example.com/scan?email=a@b.org"],
    ["https://neurips.cc/scan?code=x"],
    ["https://neurips.cc/scan?email=not-an-email"],
    ["a@b.org"],
  ])("rejects %s", (payload) => {
    expect(parseBadgeQr(payload)).toBeNull();
  });
});

describe("suggestAffiliation", () => {
  it.each([
    ["a@cs.stanford.edu", "Stanford"],
    ["a@mit.edu", "MIT"],
    ["a@ox.ac.uk", "OX"],
    ["a@unsw.edu.au", "UNSW"],
    ["a@adobe.com", "Adobe"],
    ["a@gmail.com", null],
    ["a@proton.me", null],
  ])("%s -> %s", (email, expected) => {
    expect(suggestAffiliation(email)).toBe(expected);
  });
});

describe("emailDigest", () => {
  it("is case-insensitive and event-scoped", async () => {
    const a = await emailDigest("e1", "Ada@Example.org ");
    expect(a).toBe(await emailDigest("e1", "ada@example.org"));
    expect(a).not.toBe(await emailDigest("e2", "ada@example.org"));
  });
});
