export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { getDB } from "@/db";
import { authUser, findUserByEmail } from "@/lib/accounts";
import { authJson, badRequest, readJsonObject, startSession } from "@/lib/auth-session";
import { sendEmailCode } from "@/lib/email-codes";
import { verifyPassword } from "@/lib/password";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { parseEmail } from "@/lib/validation";

const WRONG = "Incorrect email or password.";

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const body = await readJsonObject(request);
  if (!body) return badRequest();
  const email = parseEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || password.length > 256) return authJson({ error: WRONG }, 401);

  const db = getDB();
  const user = await findUserByEmail(db, email);
  if (!user?.passwordHash || user.kind !== "member") {
    return authJson({ error: WRONG }, 401);
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    return authJson({ error: WRONG }, 401);
  }

  // Accounts created before verification existed must prove the inbox once.
  if (user.emailVerifiedAt === null) {
    const failed = await sendEmailCode(db, getRequestContext().env, {
      purpose: "verify",
      email,
      userId: user.id,
    });
    if (failed) return failed;
    return authJson({ verificationRequired: true, purpose: "verify", email }, 202);
  }

  const cookie = await startSession(db, user.id);
  return authJson({ user: authUser(user) }, 200, cookie);
}
