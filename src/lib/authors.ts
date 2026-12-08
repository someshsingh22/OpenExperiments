import { and, inArray, isNotNull, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { users } from "@/db/schema";
import type { CitationAuthor } from "@/lib/types";

type AuthorList = CitationAuthor[] | null | undefined;

const emailKey = (email: string) => email.trim().toLowerCase();

/**
 * Password sign-up does not verify email ownership, so only Google-backed
 * accounts may claim an author's email (profile link, DOI rights, ORCID).
 */
export const verifiedEmailAccount = (emails: string[]) =>
  and(inArray(sql`lower(${users.email})`, emails), isNotNull(users.googleId));

/**
 * Stored hypothesis authors that may be shown publicly. Anonymity hides who
 * submitted, so anonymous hypotheses never expose (or resolve) their authors.
 */
export function visibleHypothesisAuthors<T>(h: {
  authors: T[] | null | undefined;
  isAnonymous: number | boolean | null | undefined;
}): T[] {
  return h.isAnonymous === 1 || h.isAnonymous === true ? [] : (h.authors ?? []);
}

// Resolved on every read rather than stored, so an author's mailto: link turns
// into their profile link as soon as they sign in with Google using that email.
export async function loadAuthorAccounts(
  db: ReturnType<typeof getDB>,
  lists: AuthorList[],
): Promise<Map<string, string>> {
  const emails = [
    ...new Set(
      lists.flatMap((list) => list ?? []).flatMap((a) => (a.email ? [emailKey(a.email)] : [])),
    ),
  ];
  if (emails.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(verifiedEmailAccount(emails));
  return new Map(rows.flatMap((r) => (r.email ? [[emailKey(r.email), r.id] as const] : [])));
}

// Account holders get `userId` and lose `email` (account emails stay private);
// everyone else keeps `email` for a mailto: link.
export function publicAuthors(
  authors: AuthorList,
  accounts: Map<string, string>,
): CitationAuthor[] {
  return (authors ?? []).map(({ name, family, given, email }) => {
    const author: CitationAuthor = { name };
    if (family) author.family = family;
    if (given) author.given = given;
    const userId = email ? accounts.get(emailKey(email)) : undefined;
    if (userId) author.userId = userId;
    else if (email) author.email = email;
    return author;
  });
}
