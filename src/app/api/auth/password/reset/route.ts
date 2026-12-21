export const runtime = "edge";

import { eq } from "drizzle-orm";
import { getDB } from "@/db";
import { sessions, users } from "@/db/schema";
import { authUser } from "@/lib/accounts";
import { authJson, badRequest, readJsonObject, startSession } from "@/lib/auth-session";
import { codeErrorResponse, consumeEmailCode } from "@/lib/email-codes";
import { hashPassword } from "@/lib/password";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { parseEmail, passwordError } from "@/lib/validation";

/** Sets a new password with an emailed reset code, signing out every other session. */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const body = await readJsonObject(request);
  const email = parseEmail(body?.email);
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || typeof body?.code !== "string") return badRequest();
  const pwError = passwordError(password);
  if (pwError) return authJson({ errors: [pwError] }, 400);

  const db = getDB();
  const result = await consumeEmailCode(db, { purpose: "reset", email, code: body.code });
  if (!result.ok) return codeErrorResponse(result.error);
  if (!result.userId) return codeErrorResponse("invalid");

  const now = Math.floor(Date.now() / 1000);
  const [current] = await db
    .select({ emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, result.userId))
    .limit(1);
  if (!current) return codeErrorResponse("invalid");
  const [user] = await db
    .update(users)
    .set({
      passwordHash: await hashPassword(password),
      emailVerifiedAt: current.emailVerifiedAt ?? now,
      updatedAt: now,
    })
    .where(eq(users.id, result.userId))
    .returning();
  await db.delete(sessions).where(eq(sessions.userId, user.id));
  const cookie = await startSession(db, user.id, now);
  return authJson({ user: authUser(user), isNewUser: user.profileCompleted === 0 }, 200, cookie);
}
