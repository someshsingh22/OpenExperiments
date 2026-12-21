export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { getDB } from "@/db";
import { findUserByEmail } from "@/lib/accounts";
import { authJson, badRequest, readJsonObject } from "@/lib/auth-session";
import { sendEmailCode } from "@/lib/email-codes";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { parseEmail } from "@/lib/validation";

/**
 * Emails a reset code when the address belongs to a member account. The reply is
 * the same either way so it cannot be used to discover who has an account.
 */
export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const body = await readJsonObject(request);
  const email = parseEmail(body?.email);
  if (!email) return badRequest("Please enter a valid email address");

  const db = getDB();
  const user = await findUserByEmail(db, email);
  if (user && user.kind === "member") {
    const failed = await sendEmailCode(db, getRequestContext().env, {
      purpose: "reset",
      email,
      userId: user.id,
    });
    if (failed?.status === 503) return failed;
  }
  return authJson({ verificationRequired: true, purpose: "reset", email }, 202);
}
