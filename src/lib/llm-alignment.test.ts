import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestD1, seedHypothesis, type TestD1 } from "@/test-d1";
import {
  arenaLlmCampaigns,
  arenaLlmPairs,
  arenaLlmVotes,
  arenaMatchups,
  arenaVotes,
  hypotheses,
} from "@/db/schema";
import { newPairId } from "@/lib/arena-pairing";
import {
  buildAlignment,
  loadLlmCampaign,
  preferredLlmPairs,
  summarizeLlmCampaign,
  type LlmChoice,
  type LlmJudge,
} from "./llm-alignment";

const mocks = vi.hoisted(() => ({ getDB: vi.fn(), getSession: vi.fn() }));
vi.mock("@/db", () => ({ getDB: mocks.getDB }));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("@/lib/edge-cache", () => ({
  cachedQuery: (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
  invalidateCached: async () => {},
}));
vi.mock("@cloudflare/next-on-pages", () => ({
  getRequestContext: () => {
    throw new Error("no request context");
  },
}));

import { GET as alignment } from "@/app/api/arena/alignment/route";
import { GET as reveal } from "@/app/api/arena/llm/route";
import { GET as summary } from "@/app/api/arena/llm-summary/route";
import { GET as matchup } from "@/app/api/arena/matchup/route";
import { POST as humanVote } from "@/app/api/arena/vote/route";

const judges: LlmJudge[] = ["claude", "grok", "gemini", "kimi", "gpt", "mai"].map((family) => ({
  family,
  label: family.toUpperCase(),
  model: `${family}-medium`,
  effort: "low",
}));
const campaignId = "neurips-2026-temporary";
const now = Math.floor(Date.now() / 1000);
const expiresAt = now + 86400;
const pairId = newPairId("h-a", "h-b");
const request = (path: string) => new Request(`https://example.test/api/arena/${path}`);
let d1: TestD1;

async function seedPair(
  a = "h-a",
  b = "h-b",
  choices: LlmChoice[] = ["a", "b", "tie", "both_weak", "a", "a"],
) {
  await d1.db.insert(arenaLlmPairs).values({
    campaignId,
    pairId: newPairId(a, b),
    hypothesisAId: a,
    hypothesisBId: b,
    statementA: `Statement ${a}`,
    statementB: `Statement ${b}`,
    problemStatement: "Question one",
    createdAt: now,
  });
  if (choices.length)
    await d1.db.insert(arenaLlmVotes).values(
      choices.map((vote, i) => ({
        campaignId,
        pairId: newPairId(a, b),
        family: judges[i].family,
        model: judges[i].model,
        vote,
        reason: "Private reasoning",
        createdAt: now,
      })),
    );
}

async function saveHuman(a = "h-b", b = "h-a", vote = "b", userId = "u-1", id = "legacy") {
  await d1.db.insert(arenaMatchups).values({
    id,
    hypothesisAId: a,
    hypothesisBId: b,
    totalVotes: 1,
    votesA: vote === "a" ? 1 : 0,
    votesB: vote === "b" ? 1 : 0,
    votesTie: vote === "tie" ? 1 : 0,
    createdAt: now,
    updatedAt: now,
  });
  await d1.db.insert(arenaVotes).values({
    id: `v-${id}`,
    matchupId: id,
    userId,
    vote,
    createdAt: now,
  });
}

beforeEach(async () => {
  d1 = createTestD1();
  mocks.getDB.mockReturnValue(d1.db);
  mocks.getSession.mockResolvedValue({ id: "u-1" });
  for (const id of ["h-a", "h-b", "h-c", "h-d"]) seedHypothesis(d1, id);
  d1.sqlite.exec(`
    INSERT INTO users (id, created_at, updated_at) VALUES ('u-1', 1, 1), ('u-2', 1, 1);
  `);
  await d1.db.insert(arenaLlmCampaigns).values({
    id: campaignId,
    enabled: 1,
    expiresAt,
    threshold: 2,
    judges: JSON.stringify(judges),
    createdAt: now,
  });
  await seedPair();
});
afterEach(() => d1.close());

describe("temporary LLM campaign validity and isolation", () => {
  it("counts six separate machine votes without creating human matchups, votes or ratings", async () => {
    const response = await summary();
    expect(await response.json()).toEqual({
      data: { active: true, totalVotes: 6, hypotheses: { "h-a": 6, "h-b": 6 }, expiresAt },
    });
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=15");
    expect(d1.rows("SELECT * FROM arena_votes")).toEqual([]);
    expect(d1.rows("SELECT * FROM arena_matchups")).toEqual([]);
    expect(d1.rows("SELECT arena_total, arena_elo FROM hypotheses WHERE id='h-a'")).toEqual([
      { arena_total: 0, arena_elo: null },
    ]);
  });

  it.each([
    ["disabled", { enabled: 0 }],
    ["expired", { expiresAt: now - 1 }],
    ["at expiry", { expiresAt: now }],
  ])("ignores %s campaigns", async (_label, patch) => {
    await d1.db.update(arenaLlmCampaigns).set(patch);
    expect(await loadLlmCampaign(d1.db, now)).toBeNull();
    expect(summarizeLlmCampaign(await loadLlmCampaign(d1.db, now))).toEqual({
      active: false,
      totalVotes: 0,
      hypotheses: {},
      expiresAt: null,
    });
  });

  it.each([
    ["statement", { statement: "Revised statement" }],
    ["question", { problemStatement: "New question" }],
    ["phase", { phase: "completed" }],
    ["domains", { domains: ["software"] }],
  ])("rejects a pair with a stale %s", async (_label, patch) => {
    await d1.db.update(hypotheses).set(patch).where(eq(hypotheses.id, "h-a"));
    expect((await loadLlmCampaign(d1.db))?.pairs).toEqual([]);
  });

  it("requires all six exact configured models and valid 4-way choices", async () => {
    await d1.db.delete(arenaLlmVotes).where(eq(arenaLlmVotes.family, "mai"));
    expect((await loadLlmCampaign(d1.db))?.pairs).toEqual([]);
    await d1.db.insert(arenaLlmVotes).values({
      campaignId,
      pairId,
      family: "mai",
      model: "different-model",
      vote: "a",
      reason: "",
      createdAt: now,
    });
    expect((await loadLlmCampaign(d1.db))?.pairs).toEqual([]);
    await d1.db
      .update(arenaLlmVotes)
      .set({ model: "mai-medium" })
      .where(eq(arenaLlmVotes.family, "mai"));
    expect((await loadLlmCampaign(d1.db))?.pairs).toHaveLength(1);
    d1.sqlite.exec("UPDATE arena_llm_votes SET vote='invalid' WHERE family='mai'");
    expect((await loadLlmCampaign(d1.db))?.pairs).toEqual([]);
  });

  it("rejects malformed or duplicate campaign judges rather than silently comparing fewer families", async () => {
    await d1.db
      .update(arenaLlmCampaigns)
      .set({ judges: JSON.stringify([...judges.slice(0, 5), judges[0]]) });
    expect(await loadLlmCampaign(d1.db)).toBeNull();
    await d1.db.update(arenaLlmCampaigns).set({ judges: "invalid JSON" });
    expect(await loadLlmCampaign(d1.db)).toBeNull();
  });

  it("removes judgments by campaign cascade without removing human history", async () => {
    await saveHuman();
    await d1.db.delete(arenaLlmCampaigns);
    expect(d1.rows("SELECT * FROM arena_llm_pairs")).toEqual([]);
    expect(d1.rows("SELECT * FROM arena_llm_votes")).toEqual([]);
    expect(d1.rows("SELECT id FROM arena_votes")).toEqual([{ id: "v-legacy" }]);
  });

  it("cascades deleted hypotheses only through temporary judgments", async () => {
    await d1.db.delete(hypotheses).where(eq(hypotheses.id, "h-a"));
    expect((await loadLlmCampaign(d1.db))?.pairs).toEqual([]);
    expect(d1.rows("SELECT * FROM arena_llm_votes")).toEqual([]);
  });
});

describe("personal alignment and post-vote disclosure", () => {
  it("includes the badge participant's own votes without requiring another sign-in", async () => {
    mocks.getSession.mockImplementation(
      async (_request: Request, options?: { allowEvent?: boolean }) =>
        options?.allowEvent ? { id: "u-1", kind: "event" } : null,
    );
    await saveHuman();

    const response = await alignment(request("alignment"));
    expect(await response.json()).toMatchObject({
      data: { comparedCount: 1, remaining: 1 },
    });
    expect((await reveal(request("llm?matchupId=legacy"))).status).toBe(200);
  });

  it("hides family aggregates until distinct eligible comparisons reach the threshold", async () => {
    const campaign = await loadLlmCampaign(d1.db);
    const result = buildAlignment(campaign, [
      { a: "h-b", b: "h-a", vote: "b" },
      { a: "h-a", b: "h-b", vote: "b" },
      { a: "h-a", b: "h-c", vote: "a" },
    ]);
    expect(result).toMatchObject({
      comparedCount: 1,
      totalVotes: 3,
      remaining: 1,
      unlocked: false,
      families: [],
      closest: [],
    });
  });

  it("normalizes legacy row orientation, scores exact 4-way equality, and retains all closest ties", async () => {
    await seedPair("h-c", "h-d", ["tie", "tie", "tie", "tie", "tie", "tie"]);
    const result = buildAlignment(await loadLlmCampaign(d1.db), [
      { a: "h-b", b: "h-a", vote: "b" },
      { a: "h-c", b: "h-d", vote: "tie" },
    ]);
    expect(result).toMatchObject({ comparedCount: 2, remaining: 0, unlocked: true });
    expect(result.closest).toEqual(["claude", "gpt", "mai"]);
    expect(
      result.families.map((family) => [family.matches, family.compared, family.agreement]),
    ).toEqual([
      [2, 2, 100],
      [1, 2, 50],
      [1, 2, 50],
      [1, 2, 50],
      [2, 2, 100],
      [2, 2, 100],
    ]);
  });

  it("includes every family in a tied zero-agreement result, not a fabricated winner", async () => {
    await d1.db.update(arenaLlmCampaigns).set({ threshold: 1 });
    await d1.db.update(arenaLlmVotes).set({ vote: "both_weak" });
    const result = buildAlignment(await loadLlmCampaign(d1.db), [
      { a: "h-a", b: "h-b", vote: "tie" },
    ]);
    expect(result.closest).toEqual(judges.map((judge) => judge.family));
    expect(result.families.every((family) => family.agreement === 0)).toBe(true);
  });

  it("never uses shared-IP anonymous votes as a personal identity", async () => {
    await saveHuman();
    mocks.getSession.mockResolvedValue(null);
    const response = await alignment(request("alignment?userId=u-1"));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      data: {
        requiresSignIn: true,
        comparedCount: 0,
        totalVotes: 0,
        unlocked: false,
        families: [],
      },
    });
    expect((await reveal(request("llm?matchupId=legacy"))).status).toBe(403);
  });

  it("derives account identity server-side and never leaks on account switching", async () => {
    await saveHuman();
    const first = await alignment(request("alignment"));
    expect(await first.json()).toMatchObject({ data: { comparedCount: 1, totalVotes: 1 } });
    mocks.getSession.mockResolvedValue({ id: "u-2" });
    const second = await alignment(request("alignment?userId=u-1"));
    expect(await second.json()).toMatchObject({ data: { comparedCount: 0, totalVotes: 0 } });
    expect((await reveal(request("llm?matchupId=legacy"))).status).toBe(403);
  });

  it("requires a saved vote on this precise matchup before disclosing outcomes", async () => {
    expect((await reveal(request(`llm?matchupId=${encodeURIComponent(pairId)}`))).status).toBe(403);
    await saveHuman();
    expect((await reveal(request("llm?matchupId=other"))).status).toBe(403);
    expect((await reveal(request("llm"))).status).toBe(400);
  });

  it.each([
    ["legacy", ["b", "a", "tie", "both_weak", "b", "b"]],
    ["legacy%23r", ["a", "b", "tie", "both_weak", "a", "a"]],
  ])("reveals canonical judgments in presented orientation for %s", async (id, expected) => {
    await saveHuman();
    const response = await reveal(request(`llm?matchupId=${id}`));
    const body = (await response.json()) as {
      data: { votes: { vote: string; reason?: string }[] };
    };
    expect(body.data.votes.map((vote) => vote.vote)).toEqual(expected);
    expect(body.data.votes.every((vote) => !("reason" in vote))).toBe(true);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("returns null after snapshots change even when the viewer has voted", async () => {
    await saveHuman();
    await d1.db
      .update(hypotheses)
      .set({ statement: "Changed after judging" })
      .where(eq(hypotheses.id, "h-a"));
    expect(await (await reveal(request("llm?matchupId=legacy"))).json()).toEqual({ data: null });
  });
});

describe("judged-pair sampling", () => {
  it("prioritizes an unvoted judged pair without exposing LLM votes", async () => {
    const response = await matchup(request("matchup?domain=persuasion"));
    const body = (await response.json()) as {
      data: Record<string, unknown> & { hypothesisA: { id: string }; hypothesisB: { id: string } };
    };
    expect([body.data.hypothesisA.id, body.data.hypothesisB.id].sort()).toEqual(["h-a", "h-b"]);
    expect(body.data).not.toHaveProperty("llmVoteCount");
    expect(JSON.stringify(body).toLowerCase()).not.toContain("llm");
    expect(JSON.stringify(body)).not.toContain("claude-medium");
    expect(JSON.stringify(body)).not.toContain("Private reasoning");
  });

  it("does not repeat a judged pair voted under a noncanonical legacy matchup", async () => {
    await saveHuman();
    const pool = ["h-a", "h-b", "h-c"].map((id) => ({ id, group: 0, rating: null, battles: 0 }));
    expect(
      await preferredLlmPairs(
        d1.db,
        pool,
        { userId: "u-1", ipHash: null },
        4,
        await loadLlmCampaign(d1.db),
      ),
    ).toEqual([]);
  });

  it("respects selected current shared domains and question groups", async () => {
    const pool = [
      { id: "h-a", group: 0, rating: null, battles: 0 },
      { id: "h-b", group: 1, rating: null, battles: 0 },
    ];
    const campaign = await loadLlmCampaign(d1.db);
    const voter = { userId: "u-1", ipHash: null };
    expect(await preferredLlmPairs(d1.db, pool, voter, 4, campaign)).toEqual([]);
    pool[1].group = 0;
    expect(await preferredLlmPairs(d1.db, pool, voter, 4, campaign, ["software"])).toEqual([]);
    expect(await preferredLlmPairs(d1.db, pool, voter, 4, campaign, ["persuasion"])).toHaveLength(
      1,
    );
  });

  it("falls back to human pairs when campaign is unavailable", async () => {
    await d1.db.update(arenaLlmCampaigns).set({ enabled: 0 });
    const response = await matchup(request("matchup?domain=persuasion"));
    expect(response.status).toBe(200);
    expect(await response.json()).not.toHaveProperty("data.llmVoteCount");
  });

  it("human voting changes human counts but never appends or changes machine judgments", async () => {
    const before = d1.rows("SELECT * FROM arena_llm_votes");
    const response = await humanVote(
      new Request("https://example.test/api/arena/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.8" },
        body: JSON.stringify({ matchupId: pairId, vote: "a" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { totalVotes: 1, votesA: 1 } });
    expect(d1.rows("SELECT * FROM arena_llm_votes")).toEqual(before);
    expect(d1.rows("SELECT id FROM arena_votes")).toHaveLength(1);
  });
});
