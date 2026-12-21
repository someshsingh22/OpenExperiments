import type { getDB } from "@/db";
import { sessions } from "@/db/schema";
import { sessionCookie } from "@/lib/event";

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Creates a 30-day session and returns its Set-Cookie value. */
export async function startSession(
  db: ReturnType<typeof getDB>,
  userId: string,
  now = Math.floor(Date.now() / 1000),
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .insert(sessions)
    .values({ id, userId, expiresAt: now + SESSION_SECONDS, createdAt: now });
  return sessionCookie(id, SESSION_SECONDS);
}

/** JSON response that is never cached and optionally sets the session cookie. */
export function authJson(body: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers(NO_STORE);
  if (cookie) headers.append("Set-Cookie", cookie);
  return Response.json(body, { status, headers });
}

/** Parses a JSON object body; returns null for anything else. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

export const badRequest = (error = "Invalid request body") => authJson({ error }, 400);
