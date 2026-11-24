import { getRequestContext } from "@cloudflare/next-on-pages";
import { ANALYTICS_HOSTS, privacyOptOut, trafficPoint, type ResponseMeasurement } from "./traffic";

const warned = new Set<string>();

function warn(operation: string) {
  if (warned.has(operation)) return;
  warned.add(operation);
  console.warn(`[traffic-analytics] ${operation}`);
}

export function recordTraffic(request: Request, response?: ResponseMeasurement): void {
  if (!ANALYTICS_HOSTS.includes(new URL(request.url).hostname) || privacyOptOut(request.headers)) {
    return;
  }
  let env: CloudflareEnv;
  try {
    env = getRequestContext().env;
  } catch {
    warn("request context unavailable");
    return;
  }
  if (env.ANALYTICS_ENABLED !== "true") {
    warn(
      env.ANALYTICS_ENABLED === "false" ? "disabled by configuration" : "missing enable setting",
    );
    return;
  }
  if (!env.TRAFFIC_ANALYTICS) {
    warn("dataset binding missing");
    return;
  }
  const rawRate = env.ANALYTICS_SAMPLE_RATE;
  const probability = rawRate && /^(?:1(?:\.0+)?|0\.\d+)$/.test(rawRate) ? Number(rawRate) : NaN;
  if (!Number.isFinite(probability) || probability <= 0 || probability > 1) {
    warn("invalid sample rate");
    return;
  }
  try {
    const point = trafficPoint(request, probability, Math.random, response);
    if (point) env.TRAFFIC_ANALYTICS.writeDataPoint(point);
  } catch {
    warn("event write failed");
  }
}
