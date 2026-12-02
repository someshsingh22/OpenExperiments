import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { users } from "@/db/schema";
import { loadAuthorAccounts } from "@/lib/authors";
import {
  buildSnapshotForHypothesis,
  canRegisterDoi,
  doiAdminIds,
  verifiedAccountEmail,
} from "@/lib/hypothesis-doi";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";

const ORCID = "0000-0002-1825-0097";
const authors = [
  { name: "Somesh Singh", email: "Somesh@x.org" },
  { name: "S I Harini", email: "harini@x.org" },
];

let d1: TestD1;

beforeEach(async () => {
  d1 = createTestD1();
  const account = { orcid: ORCID, affiliation: "Lab", createdAt: 1, updatedAt: 1 };
  await d1.db.insert(users).values([
    { id: "google-somesh", googleId: "g-1", email: "somesh@x.org", ...account },
    // Password sign-up never proves email ownership: this could be a squatter.
    { id: "password-harini", passwordHash: "h", email: "harini@x.org", ...account },
  ]);
  seedHypothesis(d1, "h-1", { authors });
});
afterEach(() => d1.close());

describe("author email trust", () => {
  it("links only Google-verified accounts to an author", async () => {
    const accounts = await loadAuthorAccounts(d1.db, [authors]);
    expect([...accounts]).toEqual([["somesh@x.org", "google-somesh"]]);
  });

  it("grants DOI rights to verified authors and admins only", async () => {
    const h = { submittedBy: null, authors };
    const admins = doiAdminIds({ ADMIN_USER_IDS: " admin-1 , " });
    const asUser = async (id: string) => ({
      id,
      verifiedEmail: await verifiedAccountEmail(d1.db, id),
    });
    expect(canRegisterDoi(h, await asUser("google-somesh"), admins)).toBe(true);
    expect(canRegisterDoi(h, await asUser("password-harini"), admins)).toBe(false);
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
      ],
    });
    expect(JSON.stringify(snapshot)).not.toMatch(/@x\.org/);
  });
});
