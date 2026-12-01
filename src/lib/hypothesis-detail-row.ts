import { cache } from "react";
import { getDB } from "@/db";
import { hypotheses, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getLatestDoiVersion } from "@/lib/hypothesis-doi";

// Request-local only: metadata stays fresh even when the detail payload is cached.
export const getHypothesisDetailRow = cache(async (id: string) => {
  const db = getDB();
  const [row] = await db.select().from(hypotheses).where(eq(hypotheses.id, id)).limit(1);
  return row ?? null;
});

/** Public display name of a hypothesis author, or null when anonymous or unknown. */
export const getHypothesisSubmitterName = cache(
  async (submittedBy: string | null, isAnonymous: boolean): Promise<string | null> => {
    if (isAnonymous || !submittedBy) return null;
    const db = getDB();
    const [user] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, submittedBy))
      .limit(1);
    return user?.name?.trim() || null;
  },
);

export const getLatestHypothesisDoi = cache(async (id: string) => getLatestDoiVersion(getDB(), id));
