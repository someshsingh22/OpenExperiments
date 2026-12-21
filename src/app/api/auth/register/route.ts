export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { getDB } from "@/db";
import { emailTaken } from "@/lib/accounts";
import { authJson, badRequest, readJsonObject } from "@/lib/auth-session";
import { sendEmailCode } from "@/lib/email-codes";
import { hashPassword } from "@/lib/password";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { validateRegistration } from "@/lib/validation";

/**
 * Starts email + password signup. No account exists until the emailed code is
 * confirmed at /api/auth/verify-email, so nobody can squat on someone else's address.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const body = await readJsonObject(request);
  if (!body) return badRequest();
  const result = validateRegistration(body);
  if (!result.ok) return authJson({ errors: result.errors }, 400);
  const { email, password, name } = result.data;

  const db = getDB();
  if (await emailTaken(db, email)) {
    return authJson(
      { error: "An account with this email already exists. Sign in instead.", code: "email_taken" },
      409,
    );
  }

  const passwordHash = await hashPassword(password);
  const failed = await sendEmailCode(db, getRequestContext().env, {
    purpose: "signup",
    email,
    payload: { name, passwordHash },
  });
  if (failed) return failed;
  return authJson({ verificationRequired: true, purpose: "signup", email }, 202);
}
