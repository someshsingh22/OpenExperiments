export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { getDB } from "@/db";
import { eventHandoffs, sessions } from "@/db/schema";
import { and, eq, gt } from "drizzle-orm";
import { getSession } from "@/lib/auth";
import { rejectBearer } from "@/lib/agent";
import { HANDOFF_SECONDS, PHONE_SESSION_SECONDS, sessionCookie, sha256Hex } from "@/lib/event";

const noStore = { "Cache-Control": "no-store" };

/** Kiosk → phone: mint a single-use code and end the kiosk session. */
export async function POST(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
  }
  const user = await getSession(request, { allowEvent: true });
  if (!user || user.kind !== "event") {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }

  const code = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const now = Math.floor(Date.now() / 1000);
  const db = getDB();
  const kioskSession = (request.headers.get("cookie") || "").match(/session=([^;]+)/)?.[1] ?? "";
  await db.batch([
    db.insert(eventHandoffs).values({
      codeHash: await sha256Hex(code),
      userId: user.id,
      expiresAt: now + HANDOFF_SECONDS,
      createdAt: now,
    }),
    db.delete(sessions).where(eq(sessions.id, kioskSession)),
  ]);

  const { env } = getRequestContext();
  const base = env.APP_URL || new URL(request.url).origin;
  const headers = new Headers(noStore);
  headers.append("Set-Cookie", "session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
  return Response.json(
    { url: `${base}/api/event/handoff?code=${code}`, expiresIn: HANDOFF_SECONDS },
    { headers },
  );
}

/** Phone redeems the code once, gets its own event session, lands on /poster. */
export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  const now = Math.floor(Date.now() / 1000);
  const db = getDB();
  const [row] = code
    ? await db
        .delete(eventHandoffs)
        .where(
          and(eq(eventHandoffs.codeHash, await sha256Hex(code)), gt(eventHandoffs.expiresAt, now)),
        )
        .returning({ userId: eventHandoffs.userId })
    : [];

  const headers = new Headers(noStore);
  if (!row) {
    headers.set("Location", "/poster?handoff=expired");
    return new Response(null, { status: 302, headers });
  }
  const sessionId = crypto.randomUUID();
  await db.insert(sessions).values({
    id: sessionId,
    userId: row.userId,
    expiresAt: now + PHONE_SESSION_SECONDS,
    createdAt: now,
  });
  headers.set("Location", "/poster");
  headers.append("Set-Cookie", sessionCookie(sessionId, PHONE_SESSION_SECONDS));
  return new Response(null, { status: 302, headers });
}
