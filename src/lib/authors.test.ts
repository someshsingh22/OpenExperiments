import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userAffiliations, users } from "@/db/schema";
import { loadAuthorAccounts } from "@/lib/authors";
import {
  buildSnapshotForHypothesis,
  canRegisterDoi,
  doiAdminIds,
  verifiedAccountEmails,
} from "@/lib/hypothesis-doi";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";

const ORCID = "0000-0002-1825-0097";
const authors = [
  { name: "Somesh Singh", email: "Somesh@x.org" },
  { name: "S I Harini", email: "harini@x.org" },
  { name: "Ada Lovelace", email: "ada@lab.example" },
];

let d1: TestD1;

beforeEach(async () => {
  d1 = createTestD1();
  const account = { orcid: ORCID, affiliation: "Lab", createdAt: 1, updatedAt: 1 };
  await d1.db.insert(users).values([
    { id: "verified-somesh", email: "somesh@x.org", emailVerifiedAt: 1, ...account },
    // Never proved email ownership (legacy password signup): this could be a squatter.
    { id: "unverified-harini", passwordHash: "h", email: "harini@x.org", ...account },
    // Signed up with a personal address, then verified a work affiliation.
    { id: "personal-ada", email: "ada@gmail.com", emailVerifiedAt: 1, ...account, orcid: null },
  ]);
  await d1.db.insert(userAffiliations).values({
    id: "aff-1",
    userId: "personal-ada",
    name: "Example Lab",
    email: "ada@lab.example",
    verifiedAt: 1,
    createdAt: 1,
  });
  seedHypothesis(d1, "h-1", { authors });
});
afterEach(() => d1.close());

describe("author email trust", () => {
  it("links accounts through verified sign-in or affiliation emails only", async () => {
    const accounts = await loadAuthorAccounts(d1.db, [authors]);
    expect(Object.fromEntries(accounts)).toEqual({
      "somesh@x.org": "verified-somesh",
      "ada@lab.example": "personal-ada",
    });
  });

  it("grants DOI rights to verified authors and admins only", async () => {
    const h = { submittedBy: null, authors };
    const admins = doiAdminIds({ ADMIN_USER_IDS: " admin-1 , " });
    const asUser = async (id: string) => ({
      id,
      verifiedEmails: await verifiedAccountEmails(d1.db, id),
    });
    expect(canRegisterDoi(h, await asUser("verified-somesh"), admins)).toBe(true);
    expect(canRegisterDoi(h, await asUser("personal-ada"), admins)).toBe(true);
    expect(canRegisterDoi(h, await asUser("unverified-harini"), admins)).toBe(false);
    expect(canRegisterDoi(h, await asUser("admin-1"), admins)).toBe(true);
    expect(canRegisterDoi(h, null, admins)).toBe(false);
  });

  it("copies ORCID and affiliation into the snapshot from verified accounts only", async () => {
    const [h] = await d1.db.query.hypotheses.findMany();
    const snapshot = await buildSnapshotForHypothesis(d1.db, h, 1, new Date());
    expect(snapshot.credit).toMatchObject({
      kind: "authors",
      authors: [
        { name: "Somesh Singh", orcid: ORCID, affiliation: "Lab" },
        { name: "S I Harini", orcid: null, affiliation: null },
        { name: "Ada Lovelace", orcid: null, affiliation: "Lab" },
      ],
    });
    expect(JSON.stringify(snapshot)).not.toMatch(/@x\.org|@lab\.example/);
  });
});
