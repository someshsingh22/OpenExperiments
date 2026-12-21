export const runtime = "edge";

import { getDB } from "@/db";
import { userAffiliations } from "@/db/schema";
import { emailTaken } from "@/lib/accounts";
import { syncUserAffiliation } from "@/lib/affiliations";
import { rejectBearer } from "@/lib/agent";
import { getSession } from "@/lib/auth";
import { authJson, badRequest, readJsonObject } from "@/lib/auth-session";
import { codeErrorResponse, consumeEmailCode } from "@/lib/email-codes";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { parseEmail } from "@/lib/validation";

export async function POST(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const user = await getSession(request);
  if (!user) return authJson({ error: "Unauthorized" }, 401);
  const limited = await enforceRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const body = await readJsonObject(request);
  const email = parseEmail(body?.email);
  if (!email || typeof body?.code !== "string") return badRequest();

  const db = getDB();
  const result = await consumeEmailCode(db, {
    purpose: "affiliation",
    email,
    code: body.code,
    userId: user.id,
  });
  if (!result.ok) return codeErrorResponse(result.error);
  const name = result.payload.name;
  if (!name) return codeErrorResponse("invalid");
  if (await emailTaken(db, email)) {
    return authJson(
      { error: "This email is already linked to an account or affiliation.", code: "email_taken" },
      409,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  await db.insert(userAffiliations).values({
    id: crypto.randomUUID(),
    userId: user.id,
    name,
    email,
    verifiedAt: now,
    createdAt: now,
  });
  return authJson({ data: await syncUserAffiliation(db, user.id, now) }, 201);
}
