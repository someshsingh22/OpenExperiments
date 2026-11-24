export const ANALYTICS_HOSTS = ["openexperiments.ai", "openexperiments.pages.dev"];

export const ANALYTICS_PATHS = [
  "/",
  "/explore",
  "/data",
  "/data/:id",
  "/hypothesis/:id",
  "/experiments",
  "/experiments/:id",
  "/api/hypotheses",
  "/api/hypotheses/:id",
  "/api/datasets",
  "/api/datasets/:id",
  "/api/experiments",
  "/api/experiments/:id",
  "/api/problem-statements",
] as const;

type Actor = "agent_declared" | "ai_bot_likely" | "other_bot_likely" | "human_likely" | "unknown";

interface Classification {
  actor: Actor;
  evidence: string;
  provider: string;
  purpose: string;
  conflict: boolean;
  invalid: boolean;
}

const SOURCES = new Set([
  "chatgpt",
  "claude",
  "perplexity",
  "gemini",
  "copilot",
  "google",
  "bing",
  "github",
  "newsletter",
  "social",
  "other",
]);
const PROVIDERS = new Set(["chatgpt", "claude", "perplexity", "gemini", "copilot", "other"]);

const BOT_SIGNATURES = [
  { pattern: /\bGPTBot\b/i, provider: "chatgpt", purpose: "training", ai: true },
  { pattern: /\bOAI-SearchBot\b/i, provider: "chatgpt", purpose: "search", ai: true },
  { pattern: /\bChatGPT-User\b/i, provider: "chatgpt", purpose: "user_retrieval", ai: true },
  { pattern: /\bClaudeBot\b/i, provider: "claude", purpose: "training", ai: true },
  { pattern: /\bClaude-SearchBot\b/i, provider: "claude", purpose: "search", ai: true },
  { pattern: /\bClaude-User\b/i, provider: "claude", purpose: "user_retrieval", ai: true },
  { pattern: /\bPerplexityBot\b/i, provider: "perplexity", purpose: "search", ai: true },
  {
    pattern: /\bPerplexity-User\b/i,
    provider: "perplexity",
    purpose: "user_retrieval",
    ai: true,
  },
  { pattern: /\bGooglebot\b/i, provider: "google", purpose: "search", ai: false },
  { pattern: /\bbingbot\b/i, provider: "bing", purpose: "search", ai: false },
  {
    pattern: /\b(Twitterbot|facebookexternalhit|Slackbot|Discordbot)\b/i,
    provider: "social",
    purpose: "preview",
    ai: false,
  },
  {
    pattern: /\b(curl|wget|python-requests|HeadlessChrome)\b/i,
    provider: "other",
    purpose: "automation",
    ai: false,
  },
];

function boundedLabel(value: string | null, allowed: Set<string>) {
  if (value === null) return { value: "", invalid: false };
  if (value.length > 32 || !/^[a-z0-9_-]+$/i.test(value)) {
    return { value: "", invalid: true };
  }
  const normalized = value.toLowerCase();
  return { value: allowed.has(normalized) ? normalized : "other", invalid: false };
}

export function classifyTraffic(headers: Headers): Classification {
  const ua = headers.get("user-agent") ?? "";
  const matches = ua.length <= 2048 ? BOT_SIGNATURES.filter((bot) => bot.pattern.test(ua)) : [];
  const bot = matches[0];
  const actor = headers.get("x-openexperiments-actor");
  const agent = boundedLabel(headers.get("x-openexperiments-agent"), PROVIDERS);
  const contract = headers.get("x-openexperiments-contract");
  const declared = actor?.toLowerCase() === "agent";
  const invalid =
    agent.invalid ||
    ua.length > 2048 ||
    (actor !== null && !declared) ||
    (contract !== null && contract !== "1") ||
    (!declared && (agent.value !== "" || contract !== null));
  const conflict =
    matches.length > 1 ||
    (declared &&
      !!bot &&
      (!bot.ai || (agent.value !== "" && agent.value !== "other" && agent.value !== bot.provider)));
  if (conflict) {
    return {
      actor: "unknown",
      evidence: "conflicting_signals",
      provider: "unknown",
      purpose: "unknown",
      conflict: true,
      invalid,
    };
  }
  if (declared && !invalid) {
    return {
      actor: "agent_declared",
      evidence: "voluntary_header",
      provider: agent.value || bot?.provider || "other",
      purpose: bot?.purpose || "unknown",
      conflict: false,
      invalid,
    };
  }
  if (bot) {
    return {
      actor: bot.ai ? "ai_bot_likely" : "other_bot_likely",
      evidence: "user_agent_signature",
      provider: bot.provider,
      purpose: bot.purpose,
      conflict: false,
      invalid,
    };
  }
  const browser =
    !invalid &&
    /\b(Chrome|Firefox|Safari|Edg)\//.test(ua) &&
    headers.get("sec-fetch-mode") === "navigate" &&
    headers.get("sec-fetch-dest") === "document" &&
    (headers.get("accept") ?? "").includes("text/html");
  return {
    actor: browser ? "human_likely" : "unknown",
    evidence: browser ? "browser_navigation" : "insufficient_signals",
    provider: "unknown",
    purpose: "unknown",
    conflict: false,
    invalid,
  };
}

function parameter(url: URL, name: string) {
  const values = url.searchParams.getAll(name);
  if (values.length > 1) return { value: "", invalid: true };
  return boundedLabel(values[0] ?? null, SOURCES);
}

export function attribution(url: URL, headers: Headers) {
  const source = parameter(url, "source");
  const utm = parameter(url, "utm_source");
  let referrer = "none";
  let referrerInvalid = false;
  const rawReferrer = headers.get("referer");
  if (rawReferrer) {
    try {
      if (rawReferrer.length > 4096) throw new Error("oversized referrer");
      const ref = new URL(rawReferrer);
      if (!["https:", "http:"].includes(ref.protocol)) throw new Error("invalid protocol");
      const host = ref.hostname.toLowerCase();
      if (host === url.hostname) referrer = "internal";
      else if (["chatgpt.com", "chat.openai.com"].includes(host)) referrer = "chatgpt";
      else if (host === "claude.ai") referrer = "claude";
      else if (["perplexity.ai", "www.perplexity.ai"].includes(host)) referrer = "perplexity";
      else if (host === "gemini.google.com") referrer = "gemini";
      else if (host === "copilot.microsoft.com") referrer = "copilot";
      else if (["google.com", "www.google.com"].includes(host)) referrer = "google";
      else if (["bing.com", "www.bing.com"].includes(host)) referrer = "bing";
      else if (host === "github.com") referrer = "github";
      else referrer = "other";
    } catch {
      referrerInvalid = true;
    }
  }
  return {
    source:
      source.value ||
      utm.value ||
      (referrer !== "none" && referrer !== "internal" ? referrer : "direct_or_unknown"),
    basis: source.value
      ? "source"
      : utm.value
        ? "utm_source"
        : referrer === "none"
          ? "none"
          : "referrer",
    referrer,
    invalid: source.invalid || utm.invalid || referrerInvalid,
  };
}

export function routeTemplate(path: string): string | null {
  const normalized = path.replace(/\/$/, "") || "/";
  for (const template of ANALYTICS_PATHS) {
    const segments = template.split("/");
    const actual = normalized.split("/");
    if (
      segments.length === actual.length &&
      segments.every((segment, i) =>
        segment === ":id" ? actual[i].length > 0 : segment === actual[i],
      )
    ) {
      // /data/submit is a private workflow, not a dataset ID.
      if (normalized === "/data/submit" || normalized === "/api/hypotheses/stars") return null;
      return template;
    }
  }
  return null;
}

export function privacyOptOut(headers: Headers): boolean {
  return headers.get("sec-gpc") === "1" || headers.get("dnt") === "1";
}

export function browserAnalyticsAllowed(
  hostname: string,
  preferences: { globalPrivacyControl?: boolean; doNotTrack?: string | null },
): boolean {
  return (
    ANALYTICS_HOSTS.includes(hostname) &&
    preferences.globalPrivacyControl !== true &&
    preferences.doNotTrack !== "1"
  );
}

function requestKind(request: Request, url: URL): string {
  const headers = request.headers;
  if (
    headers.get("next-router-prefetch") === "1" ||
    /\bprefetch\b/i.test(`${headers.get("purpose") ?? ""} ${headers.get("sec-purpose") ?? ""}`)
  ) {
    return "prefetch";
  }
  if (headers.get("rsc") === "1" || url.searchParams.has("_rsc")) return "rsc";
  if (request.method === "HEAD") return "head";
  if (url.pathname.startsWith("/api/")) return "api";
  return "document_request";
}

export interface ResponseMeasurement {
  status: number | "handler_error";
  durationMs: number;
}

export function latencyBucket(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return "not_observed";
  if (durationMs < 50) return "lt_50ms";
  if (durationMs < 200) return "50_199ms";
  if (durationMs < 1000) return "200_999ms";
  return "gte_1000ms";
}

export function trafficPoint(
  request: Request,
  probability: number,
  random = Math.random,
  response?: ResponseMeasurement,
) {
  if (!Number.isFinite(probability) || probability <= 0 || probability > 1) {
    throw new Error("Invalid analytics sample rate");
  }
  const url = new URL(request.url);
  const route = routeTemplate(url.pathname);
  if (
    !route ||
    !["GET", "HEAD"].includes(request.method) ||
    privacyOptOut(request.headers) ||
    random() >= probability
  ) {
    return null;
  }
  const classified = classifyTraffic(request.headers);
  const acquisition = attribution(url, request.headers);
  const kind = requestKind(request, url);
  const validation = classified.conflict
    ? "conflict"
    : classified.invalid || acquisition.invalid
      ? "invalid"
      : "ok";
  return {
    indexes: [kind],
    blobs: [
      "2",
      kind,
      route,
      request.method,
      classified.actor,
      classified.evidence,
      classified.provider,
      classified.purpose,
      acquisition.source,
      acquisition.basis,
      acquisition.referrer,
      validation,
      response ? String(response.status) : "not_observed",
      response ? latencyBucket(response.durationMs) : "not_observed",
    ],
    doubles: [probability],
  };
}
