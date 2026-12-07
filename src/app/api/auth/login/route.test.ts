import { describe, expect, it } from "vitest";
import { POST as login } from "./route";
import { POST as register } from "../register/route";

describe("disabled password authentication", () => {
  it.each([
    ["sign-in", login],
    ["signup", register],
  ])("rejects password %s without issuing a session", async (_name, handler) => {
    const response = await handler();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: expect.stringContaining("Continue with Google"),
    });
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
