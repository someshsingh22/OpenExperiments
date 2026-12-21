import { lt, sql } from "drizzle-orm";
import { getDB } from "@/db";
import { rateLimits } from "@/db/schema";

export interface RateLimitPolicy {
  bucket: string;
  limit: number;
  windowSeconds: number;
}

export const RATE_LIMITS = {
  // Credential guessing and account creation.
  auth: { bucket: "auth", limit: 10, windowSeconds: 10 * 60 },
  // In-person badge signup; a shared kiosk sits behind one venue IP.
  eventSignup: { bucket: "event_signup", limit: 60, windowSeconds: 10 * 60 },
  // Verification/reset codes sent to one address, so nobody can flood an inbox.
  emailCode: { bucket: "email_code", limit: 5, windowSeconds: 60 * 60 },
  // Every code email across the site; matches the Resend free tier's 100/day.
  emailDaily: { bucket: "email_daily", limit: 100, windowSeconds: 24 * 60 * 60 },
  // Submissions, comments, edits, stars.
  write: { bucket: "write", limit: 30, windowSeconds: 60 },
  // Arena votes are cheap but should not be scriptable at scale.
  vote: { bucket: "vote", limit: 60, windowSeconds: 60 },
  // Agent policies, keyed by user id (anonymous reads: by IP). See docs/agent-access.md.
  agent_explore: { bucket: "agent_explore", limit: 30, windowSeconds: 60 * 60 },
  agent_submit_collab: { bucket: "agent_submit_collab", limit: 10, windowSeconds: 24 * 60 * 60 },
  agent_submit_solo: { bucket: "agent_submit_solo", limit: 3, windowSeconds: 24 * 60 * 60 },
} satisfies Record<string, RateLimitPolicy>;

export interface RateLimitResult {
  /** 429 response when over the limit, otherwise null. */
  response: Response | null;
  /** X-RateLimit-* headers to attach to a successful response. */
  headers: Record<string, string>;
}

const STALE_AFTER_SECONDS = 24 * 60 * 60;
const BLOCKED_MAX = 1000;
// Over-limit keys -> window end, so a client hammering a limit costs no D1 writes.
const blocked = new Map<string, number>();

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function clientIp(request: Request) {
  // Cloudflare sets cf-connecting-ip and overwrites any client-supplied value.
  return request.headers.get("cf-connecting-ip")?.trim() || "unknown";
}

function limitHeaders(policy: RateLimitPolicy, remaining: number, reset: number) {
  return {
    "X-RateLimit-Limit": String(policy.limit),
    "X-RateLimit-Remaining": String(Math.max(0, remaining)),
    "X-RateLimit-Reset": String(reset),
  };
}

/**
 * Counts one request for `identity` against the fixed-window policy. Fails
 * open if the counter store is unavailable so an outage never blocks the site.
 */
async function hit(
  identity: string,
  policy: RateLimitPolicy,
  now: number,
): Promise<RateLimitResult> {
  const windowStart = now - (now % policy.windowSeconds);
  const reset = windowStart + policy.windowSeconds;
  const key = `${policy.bucket}:${identity}`;
  if ((blocked.get(key) ?? 0) <= now) {
    try {
      const db = getDB();
      const [row] = await db
        .insert(rateLimits)
        .values({ key, windowStart, count: 1 })
        .onConflictDoUpdate({
          target: rateLimits.key,
          set: {
            count: sql`CASE WHEN ${rateLimits.windowStart} = ${windowStart} THEN ${rateLimits.count} + 1 ELSE 1 END`,
            windowStart,
          },
        })
        .returning({ count: rateLimits.count });

      if (Math.random() < 0.02) {
        await db.delete(rateLimits).where(lt(rateLimits.windowStart, now - STALE_AFTER_SECONDS));
      }
      if (!row || row.count <= policy.limit) {
        return {
          response: null,
          headers: limitHeaders(policy, policy.limit - (row?.count ?? 0), reset),
        };
      }
      if (blocked.size >= BLOCKED_MAX) blocked.delete(blocked.keys().next().value!);
      blocked.set(key, reset);
    } catch (error) {
      console.error("Rate limit check failed", error);
      return { response: null, headers: {} };
    }
  }
  const retryAfter = Math.max(1, reset - now);
  return {
    response: Response.json(
      {
        error: "Rate limit reached",
        code: "rate_limited",
        bucket: policy.bucket,
        limit: policy.limit,
        windowSeconds: policy.windowSeconds,
        retryAfter,
      },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfter), ...limitHeaders(policy, 0, reset) },
      },
    ),
    headers: {},
  };
}

/** IP-keyed limit with quota headers. `ip` defaults to the connecting client. */
export async function enforceIpRateLimit(
  request: Request,
  policy: RateLimitPolicy,
  ip = clientIp(request),
  now = Math.floor(Date.now() / 1000),
): Promise<RateLimitResult> {
  return hit(await sha256(`${ip}-openexperiments-rl`), policy, now);
}

/** IP-keyed limit: returns a 429 response when over the limit, otherwise null. */
export async function enforceRateLimit(
  request: Request,
  policy: RateLimitPolicy,
  now = Math.floor(Date.now() / 1000),
): Promise<Response | null> {
  return (await enforceIpRateLimit(request, policy, undefined, now)).response;
}

/** Limit keyed by an arbitrary string (e.g. an email address); the key is hashed before storage. */
export async function enforceKeyRateLimit(
  key: string,
  policy: RateLimitPolicy,
  now = Math.floor(Date.now() / 1000),
): Promise<Response | null> {
  return (await hit(await sha256(`key:${key}-openexperiments-rl`), policy, now)).response;
}

/** User-keyed limit for agent (token) requests. */
export function enforceUserRateLimit(
  userId: string,
  policy: RateLimitPolicy,
  now = Math.floor(Date.now() / 1000),
): Promise<RateLimitResult> {
  return hit(`user:${userId}`, policy, now);
}
