import { getRequestContext } from "@cloudflare/next-on-pages";
import { ANALYTICS_HOSTS, privacyOptOut, trafficPoint, type ResponseMeasurement } from "./traffic";

// Analytics must never affect the response: every failure path returns silently.
export function recordTraffic(request: Request, response?: ResponseMeasurement): void {
  if (!ANALYTICS_HOSTS.includes(new URL(request.url).hostname) || privacyOptOut(request.headers)) {
    return;
  }
  try {
    const env = getRequestContext().env;
    if (env.ANALYTICS_ENABLED !== "true" || !env.TRAFFIC_ANALYTICS) return;
    const point = trafficPoint(request, response);
    if (point) env.TRAFFIC_ANALYTICS.writeDataPoint(point);
  } catch {
    console.warn("[traffic-analytics] event write failed");
  }
}
