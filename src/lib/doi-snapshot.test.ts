import { describe, expect, it } from "vitest";
import {
  buildHypothesisSnapshot,
  buildZenodoMetadata,
  normalizeOrcid,
  snapshotContentKey,
  type SnapshotInput,
} from "./doi-snapshot";

const input = (overrides: Partial<SnapshotInput["hypothesis"]> = {}): SnapshotInput => ({
  version: 1,
  now: new Date("2027-01-15T10:00:00Z"),
  hypothesis: {
    id: "h-1",
    statement: "Shorter posts win",
    rationale: "Attention is scarce.",
    problemStatement: "Engagement",
    domains: ["marketing"],
    submittedAt: 1_790_000_000,
    phase: "completed",
    status: "data_tested",
    source: "ai_agent",
    agentName: "Experi",
    isAnonymous: false,
    citations: ["10.1/abc", "https://arxiv.org/abs/2401.01234"],
    winRate: 0.6,
    arenaElo: 1500,
    evidenceScore: 70,
    pValue: 0.01,
    effectSize: 0.3,
    ...overrides,
  },
  author: { name: "Ada Lovelace", orcid: "https://orcid.org/0000-0002-1825-0097", affiliation: "" },
  experiments: [],
});

describe("buildHypothesisSnapshot", () => {
  it("credits the author with a validated ORCID once revealed", () => {
    const s = buildHypothesisSnapshot(input());
    expect(s.credit).toEqual({
      kind: "person",
      name: "Ada Lovelace",
      orcid: "0000-0002-1825-0097",
      affiliation: null,
    });
    expect(s.evaluation?.agentName).toBe("Experi");
  });

  it("withholds identity and evaluation while the hypothesis is live", () => {
    for (const isAnonymous of [false, true]) {
      const s = buildHypothesisSnapshot(input({ phase: "live", isAnonymous }));
      expect(s.credit).toEqual({ kind: "contributor" });
      expect(s.evaluation).toBeNull();
      expect(JSON.stringify(s)).not.toMatch(/Ada|Experi"/);
    }
  });

  it("keeps the agent of collaborative hypotheses and discloses it on Zenodo", () => {
    const s = buildHypothesisSnapshot(input({ source: "human_agent", agentName: "Claude" }));
    expect(s.evaluation).toMatchObject({ source: "human_agent", agentName: "Claude" });
    expect(buildZenodoMetadata(s).notes).toBe("Hypothesis developed with AI agent Claude.");
  });

  it("keeps anonymous authors anonymous after reveal", () => {
    expect(buildHypothesisSnapshot(input({ isAnonymous: true })).credit).toEqual({
      kind: "anonymous",
    });
  });

  it("credits explicit authors and the agent even while live, withholding results", () => {
    const s = buildHypothesisSnapshot({
      ...input({ phase: "live", agentName: "ExperiGen", agentModel: "Claude Sonnet 5.5" }),
      authors: [
        {
          name: "Somesh Singh",
          family: "Singh",
          given: "Somesh",
          orcid: null,
          affiliation: "Adobe",
        },
        { name: "S I Harini", family: null, given: null, orcid: null, affiliation: null },
      ],
    });
    expect(s.credit.kind).toBe("authors");
    expect(s.evaluation).toBeNull();
    expect(s.agent).toEqual({ source: "ai_agent", name: "ExperiGen", model: "Claude Sonnet 5.5" });
    const meta = buildZenodoMetadata(s);
    expect(meta.creators).toEqual([
      { name: "Singh, Somesh", affiliation: "Adobe" },
      { name: "S I Harini" },
    ]);
    expect(meta.notes).toContain("ExperiGen");
    expect(meta.notes).toContain("Claude Sonnet 5.5");
    expect(meta.description).toContain("results are withheld");
  });

  it("does not let explicit authors override anonymity", () => {
    const s = buildHypothesisSnapshot({
      ...input({ phase: "live", isAnonymous: true }),
      authors: [
        { name: "Somesh Singh", family: null, given: null, orcid: null, affiliation: null },
      ],
    });
    expect(s.credit).toEqual({ kind: "contributor" });
    expect(s.agent).toBeUndefined();
  });

  it("ignores version and timestamp when detecting unchanged content", () => {
    const a = buildHypothesisSnapshot(input());
    const b = buildHypothesisSnapshot({ ...input(), version: 2, now: new Date("2028-01-01") });
    expect(snapshotContentKey(a)).toBe(snapshotContentKey(b));
    const c = buildHypothesisSnapshot(input({ statement: "Longer posts win" }));
    expect(snapshotContentKey(c)).not.toBe(snapshotContentKey(a));
  });
});

describe("normalizeOrcid", () => {
  it("accepts checksum-valid iDs only", () => {
    expect(normalizeOrcid("0000-0002-1825-0097")).toBe("0000-0002-1825-0097");
    expect(normalizeOrcid("0000-0002-1825-0098")).toBeNull();
    expect(normalizeOrcid(null)).toBeNull();
  });
});

describe("buildZenodoMetadata", () => {
  it("produces a versioned, licensed record linked to the living page", () => {
    const m = buildZenodoMetadata(buildHypothesisSnapshot(input()), { community: "oe" });
    expect(m).toMatchObject({
      upload_type: "publication",
      title: "Shorter posts win",
      publication_date: "2027-01-15",
      creators: [{ name: "Lovelace, Ada", orcid: "0000-0002-1825-0097" }],
      license: "cc-by-4.0",
      version: "v1",
      communities: [{ identifier: "oe" }],
    });
    expect(m.related_identifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ identifier: "https://openexperiments.pages.dev/hypothesis/h-1" }),
        expect.objectContaining({ identifier: "10.1/abc", relation: "references" }),
      ]),
    );
  });
});
