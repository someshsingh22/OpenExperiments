import { describe, expect, it } from "vitest";
import type { hypotheses } from "@/db/schema";
import { serializeListHypothesis } from "./hypothesis-list";

const row = {
  id: "h-1",
  statement: "Statement",
  rationale: "Rationale",
  source: "human",
  agentName: null,
  agentModel: null,
  domains: ["psychology"],
  problemStatement: "Problem",
  status: "proposed",
  phase: "live",
  submittedAt: 0,
  submittedBy: "user-1",
  isAnonymous: 1,
  authors: [{ name: "reddit_That_Murse" }],
  citationDois: [],
  relatedHypothesisIds: [],
  commentCount: 0,
} as unknown as typeof hypotheses.$inferSelect;

describe("serializeListHypothesis", () => {
  it("never exposes the submitter or authors of an anonymous hypothesis", () => {
    const out = serializeListHypothesis(row);
    expect(out).toMatchObject({ submittedBy: null, isAnonymous: true, source: "human" });
    expect(JSON.stringify(out)).not.toMatch(/user-1|reddit_That_Murse/);
  });

  it("keeps the submitter of a named hypothesis", () => {
    expect(serializeListHypothesis({ ...row, isAnonymous: 0 }).submittedBy).toBe("user-1");
  });
});
