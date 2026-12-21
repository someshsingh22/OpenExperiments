import { asc, eq } from "drizzle-orm";
import type { getDB } from "@/db";
import { userAffiliations, users } from "@/db/schema";

type DB = ReturnType<typeof getDB>;

export const MAX_AFFILIATIONS = 5;

export function emailDomain(email: string): string {
  return email.split("@")[1]?.toLowerCase() ?? "";
}

export function listAffiliations(db: DB, userId: string) {
  return db
    .select({
      id: userAffiliations.id,
      name: userAffiliations.name,
      email: userAffiliations.email,
      verifiedAt: userAffiliations.verifiedAt,
    })
    .from(userAffiliations)
    .where(eq(userAffiliations.userId, userId))
    .orderBy(asc(userAffiliations.createdAt), asc(userAffiliations.id));
}

/** Rewrites users.affiliation from the verified affiliation rows. */
export async function syncUserAffiliation(
  db: DB,
  userId: string,
  now = Math.floor(Date.now() / 1000),
) {
  const rows = await listAffiliations(db, userId);
  await db
    .update(users)
    .set({ affiliation: rows.map((r) => r.name).join("; ") || null, updatedAt: now })
    .where(eq(users.id, userId));
  return rows;
}
