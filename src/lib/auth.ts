import { getDB } from "@/db";
import { sessions, users } from "@/db/schema";
import { eq, and, gt } from "drizzle-orm";

export interface SessionUser {
  id: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  profileCompleted: boolean;
  kind: "member" | "event";
}

export type SessionSource = "cookie" | "bearer";

export interface SessionWithSource {
  user: SessionUser;
  source: SessionSource;
}

export interface SessionOptions {
  /** Accept `Authorization: Bearer` agent tokens. Only agent-facing routes opt in. */
  allowBearer?: boolean;
  /** Accept restricted badge users on event-compatible vote/submit/comparison/me routes. */
  allowEvent?: boolean;
}

export async function getSessionWithSource(
  request: Request,
  { allowBearer = false, allowEvent = false }: SessionOptions = {},
): Promise<SessionWithSource | null> {
  const authHeader = request.headers.get("authorization") || "";
  if (allowBearer && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7);
    const { resolveTokenToUser } = await import("@/lib/mcp-tokens");
    const db = getDB();
    const row = await resolveTokenToUser(db, token);
    if (row) {
      return {
        source: "bearer",
        user: {
          id: row.id,
          email: row.email,
          name: row.name,
          avatarUrl: row.avatarUrl,
          profileCompleted: row.profileCompleted === 1,
          kind: "member",
        },
      };
    }
    return null;
  }

  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(/session=([^;]+)/);
  if (!match) return null;

  const sessionId = match[1];
  const db = getDB();
  const now = Math.floor(Date.now() / 1000);

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      avatarUrl: users.avatarUrl,
      profileCompleted: users.profileCompleted,
      kind: users.kind,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  const kind = rows[0].kind === "event" ? "event" : "member";
  if (kind === "event" && !allowEvent) return null;

  return {
    source: "cookie",
    user: {
      id: rows[0].userId,
      email: rows[0].email,
      name: rows[0].name,
      avatarUrl: rows[0].avatarUrl,
      profileCompleted: rows[0].profileCompleted === 1,
      kind,
    },
  };
}

export async function getSession(
  request: Request,
  options?: SessionOptions,
): Promise<SessionUser | null> {
  const session = await getSessionWithSource(request, options);
  return session?.user ?? null;
}

export function requireSession(user: SessionUser | null): Response | null {
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
