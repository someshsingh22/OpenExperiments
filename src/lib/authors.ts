import { and, inArray, isNotNull, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { userAffiliations, users } from "@/db/schema";
import type { CitationAuthor } from "@/lib/types";

type AuthorList = CitationAuthor[] | null | undefined;

const emailKey = (email: string) => email.trim().toLowerCase();

/**
 * Accounts that have proven they own each email: a verified sign-in email, or a
 * verified affiliation (work) email. Only these may claim an author's email
 * (profile link, DOI rights, ORCID). A sign-in email beats an affiliation.
 */
export async function loadVerifiedEmailOwners(
  db: ReturnType<typeof getDB>,
  emails: string[],
): Promise<Map<string, string>> {
  const keys = [...new Set(emails.map(emailKey))];
  if (keys.length === 0) return new Map();
  const [primary, affiliated] = await Promise.all([
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(inArray(sql`lower(${users.email})`, keys), isNotNull(users.emailVerifiedAt))),
    db
      .select({ id: userAffiliations.userId, email: userAffiliations.email })
      .from(userAffiliations)
      .where(inArray(userAffiliations.email, keys)),
  ]);
  const owners = new Map<string, string>();
  for (const r of affiliated) owners.set(emailKey(r.email), r.id);
  for (const r of primary) if (r.email) owners.set(emailKey(r.email), r.id);
  return owners;
}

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
// into their profile link as soon as they verify that email (sign-in or affiliation).
export async function loadAuthorAccounts(
  db: ReturnType<typeof getDB>,
  lists: AuthorList[],
): Promise<Map<string, string>> {
  const emails = lists.flatMap((list) => list ?? []).flatMap((a) => (a.email ? [a.email] : []));
  return loadVerifiedEmailOwners(db, emails);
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
