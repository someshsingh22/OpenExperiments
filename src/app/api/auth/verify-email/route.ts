export const runtime = "edge";

import { eq } from "drizzle-orm";
import { getDB } from "@/db";
import { users } from "@/db/schema";
import { authUser, emailTaken } from "@/lib/accounts";
import { authJson, badRequest, readJsonObject, startSession } from "@/lib/auth-session";
import { codeErrorResponse, consumeEmailCode } from "@/lib/email-codes";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { parseEmail } from "@/lib/validation";

/** Confirms a signup or login verification code and signs the user in. */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const body = await readJsonObject(request);
  const email = parseEmail(body?.email);
  const purpose = body?.purpose;
  if (!email || typeof body?.code !== "string" || (purpose !== "signup" && purpose !== "verify")) {
    return badRequest();
  }

  const db = getDB();
  const result = await consumeEmailCode(db, { purpose, email, code: body.code });
  if (!result.ok) return codeErrorResponse(result.error);
  const now = Math.floor(Date.now() / 1000);

  if (purpose === "signup") {
    const { name, passwordHash } = result.payload;
    if (!name || !passwordHash) return codeErrorResponse("invalid");
    if (await emailTaken(db, email)) {
      return authJson(
        {
          error: "An account with this email already exists. Sign in instead.",
          code: "email_taken",
        },
        409,
      );
    }
    const [user] = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        email,
        name,
        passwordHash,
        emailVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const cookie = await startSession(db, user.id, now);
    return authJson({ user: authUser(user), isNewUser: true }, 201, cookie);
  }

  if (!result.userId) return codeErrorResponse("invalid");
  const [user] = await db
    .update(users)
    .set({ emailVerifiedAt: now, updatedAt: now })
    .where(eq(users.id, result.userId))
    .returning();
  if (!user) return codeErrorResponse("invalid");
  const cookie = await startSession(db, user.id, now);
  return authJson({ user: authUser(user), isNewUser: user.profileCompleted === 0 }, 200, cookie);
}
