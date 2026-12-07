export const runtime = "edge";

import { getDB } from "@/db";
import { eventParticipants, sessions, users } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { rejectBearer } from "@/lib/agent";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import {
  EVENT_SLUG,
  KIOSK_SESSION_SECONDS,
  PHONE_SESSION_SECONDS,
  emailDigest,
  parseBadgeQr,
  sessionCookie,
} from "@/lib/event";

const noStore = { "Cache-Control": "no-store" };

/** Starts a restricted event session from a scanned NeurIPS badge QR + affiliation. */
export async function POST(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
  }
  const limited = await enforceRateLimit(request, RATE_LIMITS.eventSignup);
  if (limited) return limited;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  // Only a badge QR payload is accepted; there is no manual email route.
  const email = typeof body.badge === "string" ? parseBadgeQr(body.badge) : null;
  const affiliation = typeof body.affiliation === "string" ? body.affiliation.trim() : "";
  const source = "badge";
  const kiosk = body.kiosk === true;
  const followUp = body.followUp === true;

  const errors: { field: string; message: string }[] = [];
  if (!email) errors.push({ field: "badge", message: "Scan a NeurIPS badge QR code" });
  if (!affiliation || affiliation.length > 200) {
    errors.push({ field: "affiliation", message: "Enter your affiliation (up to 200 characters)" });
  }
  if (body.consent !== true) errors.push({ field: "consent", message: "Consent is required" });
  if (errors.length || !email)
    return Response.json({ error: "Validation failed", errors }, { status: 400 });

  const db = getDB();
  const now = Math.floor(Date.now() / 1000);
  const digest = await emailDigest(EVENT_SLUG, email);
  const byDigest = and(
    eq(eventParticipants.eventSlug, EVENT_SLUG),
    eq(eventParticipants.emailDigest, digest),
  );

  const [existing] = await db
    .select({ userId: eventParticipants.userId })
    .from(eventParticipants)
    .where(byDigest)
    .limit(1);

  let userId = existing?.userId;
  if (!userId) {
    userId = crypto.randomUUID();
    try {
      await db.batch([
        // email stays NULL: an unverified badge address must never claim the unique
        // member email, author links or a later Google sign-in.
        db.insert(users).values({
          id: userId,
          kind: "event",
          name: email,
          affiliation,
          profileCompleted: 1,
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(eventParticipants).values({
          userId,
          eventSlug: EVENT_SLUG,
          email,
          emailDigest: digest,
          affiliation,
          source,
          followUpOptIn: followUp ? 1 : 0,
          consentedAt: now,
          createdAt: now,
          updatedAt: now,
        }),
      ]);
    } catch (err) {
      if (!(err instanceof Error && err.message.includes("UNIQUE"))) throw err;
      const [raced] = await db
        .select({ userId: eventParticipants.userId })
        .from(eventParticipants)
        .where(byDigest)
        .limit(1);
      if (!raced) throw err;
      userId = raced.userId;
    }
  }

  const ttl = kiosk ? KIOSK_SESSION_SECONDS : PHONE_SESSION_SECONDS;
  const sessionId = crypto.randomUUID();
  await db.batch([
    db
      .update(eventParticipants)
      .set({
        affiliation,
        source,
        followUpOptIn: followUp ? 1 : 0,
        consentedAt: now,
        updatedAt: now,
      })
      .where(eq(eventParticipants.userId, userId)),
    db.update(users).set({ affiliation, updatedAt: now }).where(eq(users.id, userId)),
    db.insert(sessions).values({ id: sessionId, userId, expiresAt: now + ttl, createdAt: now }),
  ]);

  const headers = new Headers(noStore);
  headers.append("Set-Cookie", sessionCookie(sessionId, ttl));
  return Response.json({ ok: true }, { status: 201, headers });
}
