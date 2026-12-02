import { describe, expect, it, vi } from "vitest";
import { notFoundUnless } from "./not-found-unless";

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
vi.mock("next/navigation", () => ({ notFound }));

describe("notFoundUnless", () => {
  it("returns a 404 when the row is missing", async () => {
    await expect(notFoundUnless(async () => undefined)).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("renders when the row exists", async () => {
    notFound.mockClear();
    await notFoundUnless(async () => ({ id: "x" }));
    expect(notFound).not.toHaveBeenCalled();
  });

  it("fails open when the lookup throws", async () => {
    notFound.mockClear();
    await notFoundUnless(async () => {
      throw new Error("D1 unavailable");
    });
    expect(notFound).not.toHaveBeenCalled();
  });
});
