import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { withTraffic } from "./with-traffic";
import { middleware } from "@/middleware";

const mocks = vi.hoisted(() => ({ context: vi.fn(), writeDataPoint: vi.fn() }));
vi.mock("@cloudflare/next-on-pages", () => ({ getRequestContext: mocks.context }));

describe("read API response telemetry", () => {
  beforeEach(() => {
    mocks.context.mockReturnValue({
      env: {
        ANALYTICS_ENABLED: "true",
        ANALYTICS_SAMPLE_RATE: "1",
        TRAFFIC_ANALYTICS: { writeDataPoint: mocks.writeDataPoint },
      },
    });
  });

  it.each([200, 400, 404, 429])(
    "records actual %s once without modifying response, context or body",
    async (status) => {
      const request = new NextRequest("https://openexperiments.ai/api/datasets/missing");
      const context = { params: Promise.resolve({ id: "missing" }) };
      const response = Response.json(
        { result: "original" },
        { status, headers: { "Cache-Control": "public, max-age=600" } },
      );
      const handler = vi.fn(async (receivedRequest: Request, receivedContext: typeof context) => {
        expect(receivedRequest).toBe(request);
        expect(receivedContext).toBe(context);
        return response;
      });
      vi.spyOn(performance, "now").mockReturnValueOnce(100).mockReturnValueOnce(150);
      middleware(request);
      expect(mocks.writeDataPoint).not.toHaveBeenCalled();
      const result = await withTraffic(handler)(request, context);
      expect(result).toBe(response);
      expect(handler).toHaveBeenCalledWith(request, context);
      expect(await result.json()).toEqual({ result: "original" });
      expect(result.headers.get("Cache-Control")).toBe("public, max-age=600");
      expect(mocks.writeDataPoint).toHaveBeenCalledTimes(1);
      expect(mocks.writeDataPoint.mock.calls[0][0].blobs.slice(12)).toEqual([
        String(status),
        "50_199ms",
      ]);
    },
  );

  it("preserves thrown errors without inventing a final HTTP status", async () => {
    const error = new Error("private handler details");
    const handler = withTraffic(async () => {
      throw error;
    });
    vi.spyOn(performance, "now").mockReturnValueOnce(10).mockReturnValueOnce(1010);
    await expect(handler(new Request("https://openexperiments.ai/api/hypotheses"))).rejects.toBe(
      error,
    );
    const point = mocks.writeDataPoint.mock.calls[0][0];
    expect(point.blobs.slice(12)).toEqual(["handler_error", "gte_1000ms"]);
    expect(JSON.stringify(point)).not.toContain("private");
  });

  it.each(["sec-gpc", "dnt"])(
    "preserves %s opt-out after the handler completes",
    async (header) => {
      const request = new Request("https://openexperiments.ai/api/datasets", {
        headers: { [header]: "1" },
      });
      const response = new Response("original", { status: 200 });
      expect(await withTraffic(async () => response)(request)).toBe(response);
      expect(mocks.context).not.toHaveBeenCalled();
      expect(mocks.writeDataPoint).not.toHaveBeenCalled();
    },
  );

  it("preserves the response when ingestion fails", async () => {
    mocks.writeDataPoint.mockImplementationOnce(() => {
      throw new Error("private ingestion details");
    });
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = new Response("original");
    expect(
      await withTraffic(async () => response)(
        new Request("https://openexperiments.ai/api/experiments"),
      ),
    ).toBe(response);
    expect(warning).toHaveBeenCalledWith("[traffic-analytics] event write failed");
  });
});
