import { describe, expect, it } from "vitest";
import { postLoginPath } from "./safe-redirect";

describe("postLoginPath", () => {
  const mcp = "/api/auth/mcp/authorize?nonce=a%2Bb&x=1";

  it("sends new users through complete-profile, then back to returnTo", () => {
    const path = postLoginPath(mcp, true);
    expect(path).toBe(`/complete-profile?returnTo=${encodeURIComponent(mcp)}`);
    expect(new URL(path, "https://x").searchParams.get("returnTo")).toBe(mcp);
  });

  it.each([
    [mcp, false, mcp],
    [null, true, "/complete-profile"],
    [null, false, "/"],
  ])("returnTo=%s new=%s -> %s", (returnTo, isNew, expected) => {
    expect(postLoginPath(returnTo, isNew)).toBe(expected);
  });
});
