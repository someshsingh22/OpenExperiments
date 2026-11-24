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
        ANALYTICS_SAMPLE_RATE: "1",
        TRAFFIC_ANALYTICS: { writeDataPoint },
      },
    });
    const { recordTraffic } = await import("./record");
    recordTraffic(new Request("https://openexperiments.ai/explore"));
    expect(writeDataPoint).toHaveBeenCalledTimes(1);
    expect(writeDataPoint.mock.calls[0][0].blobs[4]).toBe("unknown");
  });

  it.each([
    ["binding", { ANALYTICS_ENABLED: "true", ANALYTICS_SAMPLE_RATE: "1" }],
    ["configuration", { ANALYTICS_ENABLED: "true", ANALYTICS_SAMPLE_RATE: "invalid" }],
    ["disabled", { ANALYTICS_ENABLED: "false" }],
  ])("reports missing or invalid %s without affecting the response", async (_label, env) => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.context.mockReturnValue({ env });
    const { recordTraffic } = await import("./record");
    const req = new Request("https://openexperiments.ai/explore?secret=PRIVATE");
    expect(() => recordTraffic(req)).not.toThrow();
    recordTraffic(req);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warning.mock.calls)).not.toContain("PRIVATE");
  });

  it("logs a bounded warning on write failure", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.context.mockReturnValue({
      env: {
        ANALYTICS_ENABLED: "true",
        ANALYTICS_SAMPLE_RATE: "1",
        TRAFFIC_ANALYTICS: {
          writeDataPoint: () => {
            throw new Error("PRIVATE upstream details");
          },
        },
      },
    });
    const { middleware } = await import("@/middleware");
    const { NextRequest } = await import("next/server");
    expect(middleware(new NextRequest("https://openexperiments.ai/explore")).status).toBe(200);
    expect(warning).toHaveBeenCalledWith("[traffic-analytics] event write failed");
  });

  it("never accesses account bindings on previews or opted-out requests", async () => {
    const { recordTraffic } = await import("./record");
    recordTraffic(new Request("https://preview.openexperiments.pages.dev/explore"));
    recordTraffic(
      new Request("https://openexperiments.ai/explore", { headers: { "sec-gpc": "1" } }),
    );
    expect(mocks.context).not.toHaveBeenCalled();
  });
});
