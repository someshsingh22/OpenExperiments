import { describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_PATHS,
  attribution,
  browserAnalyticsAllowed,
  classifyTraffic,
  latencyBucket,
  trafficPoint,
} from "./traffic";
import { config } from "@/middleware";

vi.mock("./record", () => ({ recordTraffic: vi.fn() }));

function request(path = "/explore", headers: Record<string, string> = {}, method = "GET") {
  return new Request(`https://openexperiments.ai${path}`, { headers, method });
}

const browserHeaders = {
  "user-agent": "Mozilla/5.0 Chrome/130.0 Safari/537.36",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
  accept: "text/html",
};

describe("human and agent evidence", () => {
  it("counts self-declared agents without JavaScript and keeps source separate", () => {
    const point = trafficPoint(
      request("/explore?source=newsletter", {
        "x-openexperiments-actor": "agent",
        "x-openexperiments-agent": "claude",
        "x-openexperiments-contract": "1",
      }),
      1,
    );
    expect(point?.blobs.slice(4, 10)).toEqual([
      "agent_declared",
      "voluntary_header",
      "claude",
      "unknown",
      "newsletter",
      "source",
    ]);
  });

  it("does not classify an LLM referral as an agent", () => {
    const point = trafficPoint(request("/explore?source=ChatGPT", browserHeaders), 1);
    expect(point?.blobs[4]).toBe("human_likely");
    expect(point?.blobs[8]).toBe("chatgpt");
    expect(classifyTraffic(new Headers())).toMatchObject({ actor: "unknown" });
  });

  it.each([
    ["GPTBot/1.0", "ai_bot_likely", "chatgpt", "training"],
    ["OAI-SearchBot/1.0", "ai_bot_likely", "chatgpt", "search"],
    ["Claude-User/1.0", "ai_bot_likely", "claude", "user_retrieval"],
    ["PerplexityBot/1.0", "ai_bot_likely", "perplexity", "search"],
    ["Googlebot/1.0", "other_bot_likely", "google", "search"],
    ["curl/8.0", "other_bot_likely", "other", "automation"],
    ["HeadlessChrome/130.0", "other_bot_likely", "other", "automation"],
  ])("classifies %s with bounded evidence", (ua, actor, provider, purpose) => {
    expect(classifyTraffic(new Headers({ ...browserHeaders, "user-agent": ua }))).toMatchObject({
      actor,
      provider,
      purpose,
    });
  });

  it("retains uncertainty for conflicting or malformed declarations", () => {
    expect(
      classifyTraffic(
        new Headers({
          "user-agent": "GPTBot/1.0",
          "x-openexperiments-actor": "agent",
          "x-openexperiments-agent": "claude",
        }),
      ),
    ).toMatchObject({ actor: "unknown", conflict: true });
    expect(
      classifyTraffic(new Headers({ ...browserHeaders, "x-openexperiments-actor": "human" })),
    ).toMatchObject({ actor: "unknown", invalid: true });
    expect(
      classifyTraffic(new Headers({ "user-agent": "GPTBot/1.0 Googlebot/1.0" })),
    ).toMatchObject({
      actor: "unknown",
      conflict: true,
    });
  });
});

describe("privacy and attribution", () => {
  it("uses deterministic fallbacks without retaining invalid/raw labels", () => {
    const url = new URL("https://openexperiments.ai/explore?source=a&source=b&utm_source=Claude");
    expect(attribution(url, new Headers())).toMatchObject({
      source: "claude",
      basis: "utm_source",
      invalid: true,
    });
    const point = trafficPoint(
      request("/hypothesis/private-record?source=secret%40email.test&search=PRIVATE", {
        referer: "https://chatgpt.com/c/private-conversation?token=PRIVATE",
        "user-agent": "PRIVATE",
      }),
      1,
    );
    expect(point?.blobs[2]).toBe("/hypothesis/:id");
    expect(point?.blobs[8]).toBe("chatgpt");
    expect(point?.blobs[11]).toBe("invalid");
    expect(JSON.stringify(point)).not.toMatch(/PRIVATE|private-record|secret|conversation/);
    expect(
      attribution(new URL("https://openexperiments.ai/?source=custom-tool"), new Headers()),
    ).toMatchObject({ source: "other", invalid: false });
  });

  it.each(["sec-gpc", "dnt"])("excludes opt-out %s", (header) => {
    expect(trafficPoint(request("/explore", { [header]: "1" }), 1)).toBeNull();
  });

  it("does not load browser analytics for previews or privacy opt-outs", () => {
    expect(browserAnalyticsAllowed("openexperiments.ai", {})).toBe(true);
    expect(browserAnalyticsAllowed("abc.openexperiments.pages.dev", {})).toBe(false);
    expect(browserAnalyticsAllowed("localhost", {})).toBe(false);
    expect(browserAnalyticsAllowed("openexperiments.ai", { globalPrivacyControl: true })).toBe(
      false,
    );
    expect(browserAnalyticsAllowed("openexperiments.ai", { doNotTrack: "1" })).toBe(false);
  });

  it.each([
    "/api/auth/google/callback",
    "/api/hypotheses/stars",
    "/data/submit",
    "/logo.svg",
    "/robots.txt",
    "/profile/id",
  ])("excludes non-traffic or sensitive surface %s", (path) => {
    expect(trafficPoint(request(path), 1)).toBeNull();
  });

  it("does not record mutation payloads", () => {
    expect(trafficPoint(request("/api/hypotheses", {}, "POST"), 1)).toBeNull();
  });
});

describe("request counting and sampling", () => {
  it.each([
    [0, "lt_50ms"],
    [49.9, "lt_50ms"],
    [50, "50_199ms"],
    [199.9, "50_199ms"],
    [200, "200_999ms"],
    [999.9, "200_999ms"],
    [1000, "gte_1000ms"],
    [NaN, "not_observed"],
    [-1, "not_observed"],
    [Infinity, "not_observed"],
  ])("buckets %s ms as %s", (duration, bucket) => {
    expect(latencyBucket(duration)).toBe(bucket);
  });

  it("distinguishes measured API responses from unobserved page outcomes", () => {
    expect(trafficPoint(request(), 1)?.blobs.slice(12)).toEqual(["not_observed", "not_observed"]);
    expect(
      trafficPoint(request("/api/datasets/missing"), 1, () => 0, {
        status: 404,
        durationMs: 200,
      })?.blobs.slice(12),
    ).toEqual(["404", "200_999ms"]);
  });

  it.each([
    ["/explore", { "next-router-prefetch": "1" }, "GET", "prefetch"],
    ["/explore", { "sec-purpose": "prefetch" }, "GET", "prefetch"],
    ["/explore?_rsc=123", {}, "GET", "rsc"],
    ["/explore", {}, "HEAD", "head"],
    ["/api/hypotheses", {}, "GET", "api"],
  ])("separates navigation from %s %s", (path, headers, method, kind) => {
    expect(trafficPoint(request(path, headers, method), 1)?.blobs[1]).toBe(kind);
  });

  it("includes probability for unbiased estimates and excludes unsampled arrivals", () => {
    const sampled = trafficPoint(request(), 0.25, () => 0.2);
    expect(sampled?.doubles).toEqual([0.25]);
    expect(trafficPoint(request(), 0.25, () => 0.25)).toBeNull();
    // Four expected arrivals for one retained event; storage sampling composes separately.
    expect(2 / sampled!.doubles[0]).toBe(8);
    expect(() => trafficPoint(request(), 0)).toThrow("sample rate");
  });

  it("keeps middleware constrained to the declared route inventory", () => {
    expect(config.matcher).toEqual(ANALYTICS_PATHS);
    expect(config.matcher).not.toContain("/:path*");
  });
});
