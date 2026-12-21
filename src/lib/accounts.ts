import { eq, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { userAffiliations, users } from "@/db/schema";

type DB = ReturnType<typeof getDB>;

/** Case-insensitive lookup; older rows may store mixed-case addresses. */
export async function findUserByEmail(db: DB, email: string) {
  const [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  return user ?? null;
}

/** Whether `email` is any account's sign-in email or anyone's verified affiliation. */
export async function emailTaken(db: DB, email: string): Promise<boolean> {
  if (await findUserByEmail(db, email)) return true;
  const [affiliation] = await db
    .select({ id: userAffiliations.id })
    .from(userAffiliations)
    .where(eq(userAffiliations.email, email))
    .limit(1);
  return !!affiliation;
}

export function authUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
    profileCompleted: user.profileCompleted === 1,
    kind: user.kind,
  };
}
