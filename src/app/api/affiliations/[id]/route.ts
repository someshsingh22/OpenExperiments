export const runtime = "edge";

import { and, eq } from "drizzle-orm";
import { getDB } from "@/db";
import { userAffiliations } from "@/db/schema";
import { syncUserAffiliation } from "@/lib/affiliations";
import { rejectBearer } from "@/lib/agent";
import { getSession } from "@/lib/auth";
import { authJson } from "@/lib/auth-session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const user = await getSession(request);
  if (!user) return authJson({ error: "Unauthorized" }, 401);
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;

  const { id } = await params;
  const db = getDB();
  const removed = await db
    .delete(userAffiliations)
    .where(and(eq(userAffiliations.id, id), eq(userAffiliations.userId, user.id)))
    .returning({ id: userAffiliations.id });
  if (removed.length === 0) return authJson({ error: "Affiliation not found" }, 404);
  return authJson({ data: await syncUserAffiliation(db, user.id) });
}
