import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ context: vi.fn() }));
vi.mock("@cloudflare/next-on-pages", () => ({ getRequestContext: mocks.context }));

describe("edge telemetry failure isolation", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("writes one point for an eligible arrival without waiting on persistence", async () => {
    const writeDataPoint = vi.fn();
    mocks.context.mockReturnValue({
      env: {
        ANALYTICS_ENABLED: "true",
        TRAFFIC_ANALYTICS: { writeDataPoint },
      },
    });
    const { recordTraffic } = await import("./record");
    recordTraffic(new Request("https://openexperiments.pages.dev/explore"));
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
    expect(writeDataPoint.mock.calls[0][0].blobs[4]).toBe("unknown");
  });

  it.each([
    ["binding missing", "true", false],
    ["disabled", "false", true],
  ])("is a silent no-op when %s", async (_label, enabled, bound) => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const writeDataPoint = vi.fn();
    mocks.context.mockReturnValue({
      env: {
        ANALYTICS_ENABLED: enabled,
        TRAFFIC_ANALYTICS: bound ? { writeDataPoint } : undefined,
      },
    });
    const { recordTraffic } = await import("./record");
    expect(() =>
      recordTraffic(new Request("https://openexperiments.pages.dev/explore")),
    ).not.toThrow();
    expect(writeDataPoint).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it("logs a generic warning on write failure", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.context.mockReturnValue({
      env: {
        ANALYTICS_ENABLED: "true",
        TRAFFIC_ANALYTICS: {
          writeDataPoint: () => {
            throw new Error("PRIVATE upstream details");
          },
        },
      },
    });
    const { middleware } = await import("@/middleware");
    const { NextRequest } = await import("next/server");
    expect(middleware(new NextRequest("https://openexperiments.pages.dev/explore")).status).toBe(
      200,
    );
    expect(warning).toHaveBeenCalledWith("[traffic-analytics] event write failed");
  });

  it("never accesses account bindings on previews or opted-out requests", async () => {
    const { recordTraffic } = await import("./record");
    recordTraffic(new Request("https://preview.openexperiments.pages.dev/explore"));
    recordTraffic(
      new Request("https://openexperiments.pages.dev/explore", { headers: { "sec-gpc": "1" } }),
    );
    expect(mocks.context).not.toHaveBeenCalled();
  });
});
