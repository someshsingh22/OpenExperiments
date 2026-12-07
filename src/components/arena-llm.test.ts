import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArenaAlignment } from "@/lib/llm-alignment";
import {
  AlignmentChart,
  ArenaAlignmentReward,
  MatchupLlmVotes,
  TemporaryLlmBadge,
} from "./arena-llm";

const api = vi.hoisted(() => ({
  getArenaAlignment: vi.fn(),
  getLlmVoteSummary: vi.fn(),
  getTemporaryLlmVotes: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  user: { id: "one" } as { id: string } | null,
  loading: false,
  setShowAuthModal: vi.fn(),
}));
const hooks = vi.hoisted(() => {
  const state = { slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[] };
  return {
    state,
    useState<T>(initial: T) {
      const index = state.cursor++;
      if (!(index in state.slots)) state.slots[index] = initial;
      return [
        state.slots[index],
        (next: T | ((old: T) => T)) => {
          state.slots[index] =
            typeof next === "function" ? (next as (old: T) => T)(state.slots[index] as T) : next;
        },
      ];
    },
    useRef<T>(initial: T) {
      const index = state.cursor++;
      if (!(index in state.slots)) state.slots[index] = { current: initial };
      return state.slots[index];
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const index = state.cursor++;
      const previous = state.slots[index] as { deps: unknown[]; cleanup?: () => void } | undefined;
      if (
        previous?.deps.length === deps.length &&
        deps.every((value, i) => Object.is(value, previous.deps[i]))
      )
        return;
      const next = { deps, cleanup: undefined as (() => void) | undefined };
      state.slots[index] = next;
      state.effects.push(() => {
        previous?.cleanup?.();
        next.cleanup = effect() || undefined;
      });
    },
    unmount() {
      for (const slot of state.slots) {
        if (slot && typeof slot === "object" && "cleanup" in slot)
          (slot as { cleanup?: () => void }).cleanup?.();
      }
    },
  };
});

vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useEffect: hooks.useEffect,
}));
vi.mock("@/lib/api", () => api);
vi.mock("./auth-provider", () => ({ useAuth: () => auth }));
vi.mock("next/link", () => ({ default: "a" }));

const alignment: ArenaAlignment = {
  active: true,
  campaignId: "event",
  threshold: 12,
  comparedCount: 2,
  totalVotes: 3,
  remaining: 10,
  unlocked: false,
  closest: [],
  expiresAt: 2_000_000_000,
  families: [],
};
const families = ["Claude", "Gemini", "GPT", "Grok", "Kimi", "MAI"].map((label, index) => ({
  family: label.toLowerCase(),
  label,
  model: `${label} model`,
  matches: index < 2 ? 9 : 6,
  compared: 12,
  agreement: index < 2 ? 75 : 50,
}));
const summary = { active: true, totalVotes: 60, hypotheses: { a: 12 }, expiresAt: 2_000_000_000 };
const votes = {
  campaignId: "event",
  expiresAt: 2_000_000_000,
  totalVotes: 6,
  votes: families.map((family) => ({ ...family, vote: "a" })),
};
let tree: React.ReactNode;
let component: () => React.ReactNode;
function render() {
  hooks.state.cursor = 0;
  hooks.state.effects = [];
  tree = component();
  for (const effect of hooks.state.effects) effect();
}
async function flush() {
  for (let i = 0; i < 4; i++) {
    await Promise.resolve();
    render();
  }
}
function markup() {
  return renderToStaticMarkup(React.createElement(React.Fragment, null, tree));
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function click(label: string, node: React.ReactNode = tree): boolean {
  if (Array.isArray(node)) return node.some((child) => click(label, child));
  if (!React.isValidElement<{ children?: React.ReactNode; onClick?: () => void }>(node))
    return false;
  if (node.type === "button" && node.props.children === label) {
    node.props.onClick?.();
    return true;
  }
  return click(label, node.props.children);
}
beforeEach(() => {
  vi.resetAllMocks();
  hooks.state.slots = [];
  auth.user = { id: "one" };
  auth.loading = false;
  vi.stubGlobal("React", React);
  api.getArenaAlignment.mockResolvedValue({ data: alignment });
  api.getLlmVoteSummary.mockResolvedValue({ data: summary });
  api.getTemporaryLlmVotes.mockResolvedValue({ data: votes });
});
afterEach(() => {
  hooks.unmount();
  vi.unstubAllGlobals();
});

describe("temporary LLM comparison", () => {
  it("uses the server threshold and progress without exposing scores early", async () => {
    component = () => ArenaAlignmentReward({ refreshKey: 0 });
    render();
    await flush();
    expect(markup()).toContain("2/12 shared votes");
    expect(markup()).toContain("Vote on 10 more shared");
    expect(markup()).not.toContain("75%");
    expect(markup()).toContain("not a personality test");
    expect(markup()).toContain("removed after");
  });

  it("gates personal progress behind sign-in when required", async () => {
    auth.user = null;
    api.getArenaAlignment.mockResolvedValue({ data: { ...alignment, requiresSignIn: true } });
    component = () => ArenaAlignmentReward({ refreshKey: 0 });
    render();
    await flush();
    expect(markup()).not.toContain("2/12");
    expect(click("Sign in to compare")).toBe(true);
    expect(auth.setShowAuthModal).toHaveBeenCalledWith(true);
  });

  it("does not fetch or expose pair choices before a human vote", async () => {
    component = () => MatchupLlmVotes({ matchupId: "pair", hasVoted: false, voteCount: 6 });
    render();
    await flush();
    expect(api.getTemporaryLlmVotes).not.toHaveBeenCalled();
    expect(markup()).toContain("6 temporary LLM votes · revealed after your vote");
    expect(markup()).not.toContain("Test A");
  });

  it("does not invent votes for an unjudged pair", async () => {
    component = () => MatchupLlmVotes({ matchupId: "pair", hasVoted: false, voteCount: 0 });
    render();
    await flush();
    expect(markup()).toContain("No temporary LLM votes for this matchup.");
    expect(markup()).not.toContain("6 temporary");
  });

  it("refreshes the reward after a saved vote and unlocks only from server state", async () => {
    let revision = 0;
    component = () => ArenaAlignmentReward({ refreshKey: revision });
    render();
    await flush();
    api.getArenaAlignment.mockResolvedValue({
      data: {
        ...alignment,
        comparedCount: 12,
        remaining: 0,
        unlocked: true,
        families,
        closest: ["claude", "gemini"],
      },
    });
    revision++;
    render();
    await flush();
    expect(api.getArenaAlignment).toHaveBeenCalledTimes(2);
    expect(markup()).toContain("Which LLM families vote like you?");
    expect(markup()).toContain("75%");
  });

  it("reveals all six families separately after saving a human vote", async () => {
    component = () => MatchupLlmVotes({ matchupId: "pair", hasVoted: true });
    render();
    await flush();
    for (const family of families) expect(markup()).toContain(family.label);
    expect(markup()).toContain("Separate from human votes");
    expect(markup().match(/Test A/g)).toHaveLength(6);
  });

  it("keeps a failed disclosure separate from human vote success and can retry", async () => {
    api.getTemporaryLlmVotes.mockRejectedValueOnce(new Error("unavailable"));
    component = () => MatchupLlmVotes({ matchupId: "pair", hasVoted: true });
    render();
    await flush();
    expect(markup()).toContain("Your human vote is saved.");
    expect(click("Retry LLM votes")).toBe(true);
    render();
    await flush();
    expect(markup()).toContain("6 temporary LLM votes");
  });

  it("does not request protected choices for anonymous voters", async () => {
    auth.user = null;
    component = () => MatchupLlmVotes({ matchupId: "pair", hasVoted: true });
    render();
    await flush();
    expect(api.getTemporaryLlmVotes).not.toHaveBeenCalled();
    expect(markup()).toContain("Sign in to reveal");
  });

  it("does not leak late choices into a different matchup", async () => {
    let matchupId = "old";
    let hasVoted = true;
    const pending = deferred<{ data: typeof votes }>();
    api.getTemporaryLlmVotes.mockReturnValue(pending.promise);
    component = () => MatchupLlmVotes({ matchupId, hasVoted, voteCount: 6 });
    render();
    await flush();
    matchupId = "new";
    hasVoted = false;
    render();
    pending.resolve({ data: votes });
    await flush();
    expect(markup()).not.toContain("Test A");
    expect(markup()).toContain("revealed after your vote");
  });

  it("clears scores immediately across accounts and rejects late responses after unmount", async () => {
    api.getArenaAlignment.mockResolvedValueOnce({
      data: { ...alignment, unlocked: true, families, closest: ["claude"] },
    });
    const pending = deferred<{ data: ArenaAlignment }>();
    component = () => ArenaAlignmentReward({ refreshKey: 0 });
    render();
    await flush();
    expect(markup()).toContain("75%");
    api.getArenaAlignment.mockReturnValue(pending.promise);
    auth.user = { id: "two" };
    render();
    expect(markup()).not.toContain("75%");
    hooks.unmount();
    const snapshot = [...hooks.state.slots];
    pending.resolve({ data: { ...alignment, unlocked: true, families } });
    await Promise.resolve();
    await Promise.resolve();
    expect(hooks.state.slots).toEqual(snapshot);
  });

  it("hides the feature when no campaign is active", async () => {
    api.getArenaAlignment.mockResolvedValue({ data: { ...alignment, active: false } });
    component = () => ArenaAlignmentReward({ refreshKey: 0 });
    render();
    await flush();
    expect(markup()).toBe("");
  });

  it("renders honest ties, aligned percentages and missing-data markers", () => {
    const chart = renderToStaticMarkup(
      AlignmentChart({
        alignment: {
          ...alignment,
          unlocked: true,
          closest: ["claude", "gemini"],
          families: [
            ...families.slice(0, -1),
            { ...families[5], matches: 0, compared: 0, agreement: null },
          ],
        },
      }),
    );
    expect(chart).toContain("Claude and Gemini are tied closest");
    expect(chart).toContain("75%");
    expect(chart).toContain("9/12");
    expect(chart).toContain("No shared votes");
    expect(chart).toContain("0/0");
    expect(chart).toContain('href="/submit"');
  });

  it("shows hypothesis counts without any model preferences", async () => {
    component = () => TemporaryLlmBadge({ hypothesisId: "a" });
    render();
    await flush();
    expect(markup()).toContain(">12</span>");
    expect(markup()).toContain("temporary LLM votes");
    expect(markup()).not.toContain("Claude");
  });
});
