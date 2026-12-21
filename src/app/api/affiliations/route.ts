export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { count, eq } from "drizzle-orm";
import { getDB } from "@/db";
import { userAffiliations } from "@/db/schema";
import { emailTaken } from "@/lib/accounts";
import { listAffiliations, MAX_AFFILIATIONS } from "@/lib/affiliations";
import { rejectBearer } from "@/lib/agent";
import { getSession } from "@/lib/auth";
import { authJson, badRequest, readJsonObject } from "@/lib/auth-session";
import { sendEmailCode } from "@/lib/email-codes";
import { isPersonalEmail } from "@/lib/event";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { parseEmail } from "@/lib/validation";

export async function GET(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const user = await getSession(request);
  if (!user) return authJson({ error: "Unauthorized" }, 401);
  return authJson({ data: await listAffiliations(getDB(), user.id) });
}

/** Emails a code to a work or university address; /api/affiliations/verify confirms it. */
export async function POST(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const user = await getSession(request);
  if (!user) return authJson({ error: "Unauthorized" }, 401);
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;

  const body = await readJsonObject(request);
  if (!body) return badRequest();
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = parseEmail(body.email);
  if (name.length < 2 || name.length > 120) {
    return authJson(
      { errors: [{ field: "name", message: "Organisation name must be 2–120 characters" }] },
      400,
    );
  }
  if (!email) {
    return authJson(
      { errors: [{ field: "email", message: "Please enter a valid email address" }] },
      400,
    );
  }
  if (isPersonalEmail(email)) {
    return authJson(
      {
        errors: [
          {
            field: "email",
            message: "Use your work or university email, not a personal webmail address",
          },
        ],
      },
      400,
    );
  }

  const db = getDB();
  const [{ total }] = await db
    .select({ total: count() })
    .from(userAffiliations)
    .where(eq(userAffiliations.userId, user.id));
  if (total >= MAX_AFFILIATIONS) {
    return authJson({ error: `You can add up to ${MAX_AFFILIATIONS} affiliations.` }, 400);
  }
  if (await emailTaken(db, email)) {
    return authJson(
      { error: "This email is already linked to an account or affiliation.", code: "email_taken" },
      409,
    );
  }

  const failed = await sendEmailCode(db, getRequestContext().env, {
    purpose: "affiliation",
    email,
    userId: user.id,
    payload: { name },
  });
  if (failed) return failed;
  return authJson({ verificationRequired: true, email }, 202);
}
