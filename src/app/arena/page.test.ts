import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArenaClient as ArenaPage, type ArenaClientProps } from "@/components/arena-client";
import { ArenaReveal } from "@/components/arena-reveal";

const api = vi.hoisted(() => ({
  getMatchup: vi.fn(),
  getProblemStatements: vi.fn(),
  getArenaRankings: vi.fn(),
  getStarsBatch: vi.fn(),
  toggleStar: vi.fn(),
  castVote: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  setShowAuthModal: vi.fn(),
}));

// Exercise the page's request/effect logic without adding a DOM or renderer dependency.
const hooks = vi.hoisted(() => {
  const state = {
    slots: [] as unknown[],
    cursor: 0,
    effects: [] as (() => void)[],
  };
  const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  return {
    state,
    useState<T>(initial: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void] {
      const index = state.cursor++;
      if (!(index in state.slots)) {
        state.slots[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      return [
        state.slots[index] as T,
        (value) => {
          state.slots[index] =
            typeof value === "function"
              ? (value as (previous: T) => T)(state.slots[index] as T)
              : value;
        },
      ];
    },
    useRef<T>(initial: T): { current: T } {
      const index = state.cursor++;
      if (!(index in state.slots)) state.slots[index] = { current: initial };
      return state.slots[index] as { current: T };
    },
    useCallback<T>(callback: T, deps: readonly unknown[]): T {
      const index = state.cursor++;
      const previous = state.slots[index] as { callback: T; deps: readonly unknown[] } | undefined;
      if (!previous || !sameDeps(previous.deps, deps)) state.slots[index] = { callback, deps };
      return (state.slots[index] as { callback: T }).callback;
    },
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]) {
      const index = state.cursor++;
      const previous = state.slots[index] as
        | { deps?: readonly unknown[]; cleanup?: () => void }
        | undefined;
      if (previous && sameDeps(previous.deps, deps)) return;
      const next = { deps, cleanup: undefined as (() => void) | undefined };
      state.slots[index] = next;
      state.effects.push(() => {
        previous?.cleanup?.();
        next.cleanup = effect() || undefined;
      });
    },
    unmount() {
      for (const slot of state.slots) {
        if (slot && typeof slot === "object" && "cleanup" in slot) {
          (slot as { cleanup?: () => void }).cleanup?.();
        }
      }
    },
  };
});

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useCallback: hooks.useCallback,
  useEffect: hooks.useEffect,
}));
vi.mock("@/lib/api", () => api);
vi.mock("@/components/auth-provider", () => ({ useAuth: () => auth }));
vi.mock("@/components/domain-tag", () => ({ DomainTag: "span" }));
vi.mock("next/link", () => ({ default: "a" }));

type Props = {
  role?: string;
  "aria-pressed"?: boolean;
  children?: React.ReactNode;
  onClick?: () => void | Promise<void>;
  onStar?: (id: string) => Promise<void>;
  hypothesis?: { id: string; statement: string };
  starred?: boolean;
  starPending?: boolean;
  disabled?: boolean;
};
let tree: React.ReactNode;
function elements(node: React.ReactNode = tree): React.ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap((child) => elements(child ?? null));
  if (!React.isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children ?? null)];
}
function text(node: React.ReactNode = tree): string {
  if (Array.isArray(node)) return node.map((child) => text(child ?? null)).join("");
  if (React.isValidElement<Props>(node)) return text(node.props.children ?? null);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
}
function button(label: string) {
  const node = elements().find((element) => element.type === "button" && text(element) === label);
  if (!node?.props.onClick) throw new Error(`Missing button: ${label}`);
  return node.props.onClick;
}
function card(id: string) {
  const node = elements().find((element) => element.props.hypothesis?.id === id);
  if (!node?.props.onStar) throw new Error(`Missing card: ${id}`);
  return node.props as Props & { onStar: (id: string) => Promise<void>; revealed?: boolean };
}
function domainCard(label: string) {
  const node = elements().find((element) => element.type === "button" && text(element) === label);
  if (!node) throw new Error(`Missing domain card: ${label}`);
  return node.props;
}
function toggleDomain(label: string) {
  button(label)();
  render();
}
let currentProps: ArenaClientProps | undefined;
function render(props?: ArenaClientProps) {
  if (props !== undefined) currentProps = props;
  hooks.state.cursor = 0;
  hooks.state.effects = [];
  tree = ArenaPage(currentProps);
  for (const effect of hooks.state.effects) effect();
}
async function flush() {
  for (let i = 0; i < 4; i++) {
    await Promise.resolve();
    render();
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const matchup = {
  id: "match-1",
  totalVotes: 0,
  votesA: 0,
  votesB: 0,
  votesTie: 0,
  hypothesisA: { id: "a", statement: "Idea A", domain: [], source: "human" },
  hypothesisB: {
    id: "b",
    statement: "Idea B",
    domain: [],
    source: "ai_agent",
    agentName: "Agent B",
  },
};
const stars = {
  data: { a: { starred: false, count: 2 }, b: { starred: false, count: 3 } },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  currentProps = undefined;
  hooks.state.slots = [];
  auth.user = { id: "user-1" };
  api.getMatchup.mockResolvedValue({ data: matchup });
  api.getProblemStatements.mockResolvedValue({
    data: [
      { id: "ps-1", question: "Persuasion question", domain: "persuasion" },
      { id: "ps-2", question: "Memory question", domain: "memorability" },
      { id: "ps-3", question: "Another persuasion question", domain: "persuasion" },
      { id: "ps-4", question: "Software question", domain: "software" },
    ],
  });
  api.getArenaRankings.mockResolvedValue({
    data: [
      { id: "a", statement: "Initial ranking", domain: [], rating: 1000, winRate: 50, battles: 2 },
    ],
  });
  api.getStarsBatch.mockResolvedValue(stars);
  api.toggleStar.mockResolvedValue({ data: { starred: true, count: 3 } });
  api.castVote.mockResolvedValue({ data: { totalVotes: 1, votesA: 1, votesB: 0, votesTie: 0 } });
});
afterEach(() => {
  hooks.unmount();
  vi.unstubAllGlobals();
});

describe("arena request and mutation guards", () => {
  it("uses one-word domain cards with independent multi-selection and no dropdowns", async () => {
    render();
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: [] });
    expect(elements().some((element) => element.type === "select")).toBe(false);
    expect(
      elements().filter((element) => element.type === "button" && text(element) === "Persuasion"),
    ).toHaveLength(1);
    expect(domainCard("Persuasion")["aria-pressed"]).toBe(false);
    expect(domainCard("Software")["aria-pressed"]).toBe(false);
    toggleDomain("Persuasion");
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: ["persuasion"] });
    expect(domainCard("Persuasion")["aria-pressed"]).toBe(true);
    toggleDomain("Memorability");
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({
      domains: ["persuasion", "memorability"],
    });
    expect(domainCard("Persuasion")["aria-pressed"]).toBe(true);
    expect(domainCard("Memorability")["aria-pressed"]).toBe(true);
    await button("Both equally")();
    await flush();
    await button("Next matchup")();
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({
      domains: ["persuasion", "memorability"],
    });
    toggleDomain("Persuasion");
    await flush();
    expect(domainCard("Persuasion")["aria-pressed"]).toBe(false);
    expect(domainCard("Memorability")["aria-pressed"]).toBe(true);
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: ["memorability"] });
    toggleDomain("Memorability");
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: [] });
  });

  it("preserves the selected domains when retrying a failed matchup", async () => {
    render();
    await flush();
    api.getMatchup.mockRejectedValueOnce(new Error("offline"));
    toggleDomain("Memorability");
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: ["memorability"] });
    expect(text()).not.toContain("Test A");
    await button("Retry matchup")();
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: ["memorability"] });
    expect(text()).toContain("Test A");
  });

  it("discards old matchups and callbacks across rapid filter changes", async () => {
    render();
    await flush();
    const oldVote = button("Test A");
    const first = deferred<{ data: typeof matchup }>();
    const second = deferred<{ data: typeof matchup }>();
    api.getMatchup.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    toggleDomain("Persuasion");
    toggleDomain("Memorability");
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: ["persuasion", "memorability"] });
    expect(elements().some((element) => element.props.hypothesis)).toBe(false);
    await oldVote();
    expect(api.castVote).not.toHaveBeenCalled();
    first.resolve({ data: matchup });
    await flush();
    expect(elements().some((element) => element.props.hypothesis)).toBe(false);
    expect(text()).toContain("Loading matchup");
    second.resolve({
      data: {
        ...matchup,
        id: "new",
        hypothesisA: { ...matchup.hypothesisA, statement: "Filtered idea" },
      },
    });
    await flush();
    expect(card("a").hypothesis?.statement).toBe("Filtered idea");
  });

  it("clears voted results for an empty selection and can return to all hypotheses", async () => {
    render();
    await flush();
    await button("Both equally")();
    await flush();
    api.getMatchup.mockResolvedValueOnce({ data: null });
    toggleDomain("Memorability");
    await flush();
    expect(text()).not.toContain("Agent B");
    expect(text()).not.toContain("Next matchup");
    expect(text()).toContain("No matchups available.");
    expect(text()).toContain("No pairs of live hypotheses");
    expect(text()).not.toContain("Could not load matchup");
    await button("All")();
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: [] });
    expect(domainCard("Memorability")["aria-pressed"]).toBe(false);
    expect(text()).toContain("Test A");
  });

  it("does not allow a filter change while a vote is being submitted", async () => {
    render();
    await flush();
    const vote = deferred<{ data: { totalVotes: number } }>();
    api.castVote.mockReturnValueOnce(vote.promise);
    const pending = button("Both equally")();
    render();
    expect(domainCard("Persuasion").disabled).toBe(true);
    expect(domainCard("Memorability").disabled).toBe(true);
    toggleDomain("Memorability");
    expect(api.getMatchup).toHaveBeenCalledTimes(1);
    vote.resolve({ data: { totalVotes: 1 } });
    await pending;
    await flush();
    expect(text()).toContain("Next matchup");
    expect(domainCard("Memorability")["aria-pressed"]).toBe(false);
  });

  it("reports catalog failures and retries without blocking unfiltered voting", async () => {
    api.getProblemStatements.mockRejectedValueOnce(new Error("catalog offline"));
    render();
    await flush();
    expect(text()).toContain("Could not load domains: catalog offline");
    expect(text()).toContain("Test A");
    expect(domainCard("Persuasion").disabled).toBe(false);
    await button("Retry domains")();
    await flush();
    expect(text()).not.toContain("catalog offline");
    expect(domainCard("Software")["aria-pressed"]).toBe(false);
  });

  it("starts matchup/rankings in parallel and does not re-fetch stars for votes or same-user objects", async () => {
    render();
    expect(api.getMatchup).toHaveBeenCalledTimes(1);
    expect(api.getArenaRankings).toHaveBeenCalledTimes(1);
    await flush();
    expect(api.getStarsBatch).toHaveBeenCalledExactlyOnceWith(["a", "b"]);
    auth.user = { id: "user-1" };
    await flush();
    await button("Test A")();
    await flush();
    expect(api.castVote).toHaveBeenCalledExactlyOnceWith("match-1", "a");
    expect(api.getArenaRankings).toHaveBeenCalledTimes(2);
    expect(api.getStarsBatch).toHaveBeenCalledTimes(1);
    expect(card("b").revealed).toBe(true);
  });

  it("serializes each star ID and merges other IDs without overwriting a newer mutation", async () => {
    const batch = deferred<typeof stars>();
    const mutation = deferred<{ data: { starred: boolean; count: number } }>();
    api.getStarsBatch.mockReturnValue(batch.promise);
    api.toggleStar.mockReturnValue(mutation.promise);
    render();
    await flush();
    const star = card("a").onStar;
    const first = star("a");
    await star("a");
    expect(api.toggleStar).toHaveBeenCalledTimes(1);
    render();
    expect(card("a").starPending).toBe(true);
    mutation.resolve({ data: { starred: true, count: 9 } });
    await first;
    batch.resolve(stars);
    await flush();
    expect(card("a").starred).toBe(true);
    expect(card("a").starPending).toBe(false);
    expect(card("b").starred).toBe(false);
  });

  it("rolls back failed stars and releases the per-ID lock", async () => {
    render();
    await flush();
    api.toggleStar.mockRejectedValueOnce(new Error("offline"));
    await card("a").onStar("a");
    await flush();
    expect(card("a").starred).toBe(false);
    expect(card("a").starPending).toBe(false);
    await card("a").onStar("a");
    await flush();
    expect(api.toggleStar).toHaveBeenCalledTimes(2);
    expect(card("a").starred).toBe(true);
  });

  it("clears account state and rejects old batch/mutation responses across logout and login", async () => {
    const oldBatch = deferred<typeof stars>();
    const oldMutation = deferred<{ data: { starred: boolean; count: number } }>();
    api.getStarsBatch.mockReturnValueOnce(oldBatch.promise);
    api.toggleStar.mockReturnValueOnce(oldMutation.promise);
    render();
    await flush();
    const pending = card("a").onStar("a");
    auth.user = null;
    render();
    expect(card("a").starred).toBe(false);
    await flush();
    await card("a").onStar("a");
    expect(auth.setShowAuthModal).toHaveBeenCalledWith(true);
    auth.user = { id: "user-2" };
    await flush();
    expect(api.getStarsBatch).toHaveBeenCalledTimes(2);
    oldBatch.resolve({
      data: { a: { starred: true, count: 99 }, b: { starred: true, count: 99 } },
    });
    oldMutation.resolve({ data: { starred: true, count: 100 } });
    await pending;
    await flush();
    expect(card("a").starred).toBe(false);
    expect(card("a").starPending).toBe(false);
  });

  it("does not let an old account mutation release the new account's star lock", async () => {
    const oldMutation = deferred<{ data: { starred: boolean; count: number } }>();
    const newMutation = deferred<{ data: { starred: boolean; count: number } }>();
    api.toggleStar
      .mockReturnValueOnce(oldMutation.promise)
      .mockReturnValueOnce(newMutation.promise);
    render();
    await flush();
    const oldPending = card("a").onStar("a");
    auth.user = { id: "user-2" };
    await flush();
    const newPending = card("a").onStar("a");
    oldMutation.resolve({ data: { starred: true, count: 99 } });
    await oldPending;
    await flush();
    expect(card("a").starPending).toBe(true);
    expect(card("a").starred).toBe(true);
    await card("a").onStar("a");
    expect(api.toggleStar).toHaveBeenCalledTimes(2);
    newMutation.resolve({ data: { starred: true, count: 4 } });
    await newPending;
    await flush();
    expect(card("a").starPending).toBe(false);
    expect(card("a").starred).toBe(true);
  });

  it("discards an older matchup's star batch even for a shared hypothesis ID", async () => {
    const oldBatch = deferred<typeof stars>();
    api.getStarsBatch.mockReturnValueOnce(oldBatch.promise).mockResolvedValueOnce({
      data: { c: { starred: false, count: 4 }, b: { starred: true, count: 10 } },
    });
    render();
    await flush();
    await button("Test A")();
    await flush();
    api.getMatchup.mockResolvedValueOnce({
      data: { ...matchup, id: "match-2", hypothesisA: { ...matchup.hypothesisA, id: "c" } },
    });
    await button("Next matchup")();
    await flush();
    oldBatch.resolve(stars);
    await flush();
    expect(card("b").starred).toBe(true);
    expect(card("c").starred).toBe(false);
  });

  it("keeps the latest rankings when the initial response arrives after a successful vote", async () => {
    const initial = deferred<{
      data: Awaited<ReturnType<typeof import("@/lib/api").getArenaRankings>>["data"];
    }>();
    api.getArenaRankings.mockReturnValueOnce(initial.promise).mockResolvedValueOnce({
      data: [
        { id: "b", statement: "New ranking", domain: [], rating: 1100, winRate: 75, battles: 4 },
      ],
    });
    render();
    await flush();
    await button("Test B")();
    await flush();
    initial.resolve({
      data: [
        { id: "a", statement: "Stale ranking", domain: [], rating: 1000, winRate: 50, battles: 2 },
      ],
    });
    await flush();
    expect(text()).toContain("New ranking");
    expect(text()).not.toContain("Stale ranking");
  });

  it("exposes ranking refresh failures with retry without undoing a successful vote", async () => {
    render();
    await flush();
    api.getArenaRankings.mockRejectedValueOnce(new Error("rankings offline"));
    await button("Both equally")();
    await flush();
    expect(text()).toContain("Initial ranking");
    expect(text()).toContain("Could not refresh rankings: rankings offline");
    expect(text()).toContain("Next matchup");
    expect(text()).not.toContain("Test A");
    await button("Retry rankings")();
    await flush();
    expect(text()).not.toContain("rankings offline");
    expect(api.castVote).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale rankings failure after a newer refresh succeeds", async () => {
    const initial = deferred<{ data: [] }>();
    api.getArenaRankings.mockReturnValueOnce(initial.promise);
    render();
    await flush();
    await button("Both equally")();
    await flush();
    initial.reject(new Error("stale rankings failure"));
    await flush();
    expect(text()).not.toContain("stale rankings failure");
    expect(text()).toContain("Initial ranking");
    expect(text()).not.toContain("Refreshing rankings");
  });

  it("preserves voted results on failed Next, locks duplicate loads, and retries a new matchup", async () => {
    render();
    await flush();
    const oldVote = button("Test A");
    await oldVote();
    await flush();
    const callsBeforeNext = api.getMatchup.mock.calls.length;
    const next = deferred<{ data: typeof matchup }>();
    api.getMatchup.mockReturnValueOnce(next.promise);
    const load = button("Next matchup");
    load();
    load();
    expect(api.getMatchup).toHaveBeenCalledTimes(callsBeforeNext + 1);
    next.reject(new Error("matchup offline"));
    await flush();
    expect(card("b").revealed).toBe(true);
    expect(text()).toContain("Could not load matchup: matchup offline");
    expect(text()).not.toContain("Test A");
    api.getMatchup.mockResolvedValueOnce({
      data: { ...matchup, id: "match-2", hypothesisA: { ...matchup.hypothesisA, id: "c" } },
    });
    await button("Retry matchup")();
    await flush();
    expect(text()).toContain("Test A");
    expect(text()).not.toContain("Agent B");
    expect(api.getStarsBatch).toHaveBeenLastCalledWith(["c", "b"]);
    await oldVote();
    expect(api.castVote).toHaveBeenCalledTimes(1);
  });

  it("shows retry for initial matchup failure instead of reporting an empty arena", async () => {
    api.getMatchup.mockRejectedValueOnce(new Error("initial offline"));
    render();
    await flush();
    expect(text()).toContain("Could not load matchup: initial offline");
    expect(text()).not.toContain("No matchups available.");
    await button("Retry matchup")();
    await flush();
    expect(text()).toContain("Test A");
  });

  it("locks duplicate votes synchronously and permits retry only after a failed submission", async () => {
    const vote = deferred<{ data: { totalVotes: number } }>();
    api.castVote.mockReturnValueOnce(vote.promise);
    render();
    await flush();
    const submit = button("Neither");
    const first = submit();
    await submit();
    expect(api.castVote).toHaveBeenCalledExactlyOnceWith("match-1", "both_weak");
    vote.reject(new Error("vote offline"));
    await first;
    await flush();
    expect(text()).toContain("vote offline");
    await button("Neither")();
    await flush();
    expect(api.castVote).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Next matchup");
  });

  it("mutually excludes matchup loads and votes even through stale event callbacks", async () => {
    render();
    await flush();
    await button("Test A")();
    await flush();
    const load = button("Next matchup");
    api.getMatchup.mockResolvedValueOnce({ data: { ...matchup, id: "match-2" } });
    await load();
    await flush();
    const vote = deferred<{ data: { totalVotes: number } }>();
    api.castVote.mockReturnValueOnce(vote.promise);
    const submit = button("Both equally");
    const callsBeforeVote = api.getMatchup.mock.calls.length;
    const pendingVote = submit();
    load();
    expect(api.getMatchup).toHaveBeenCalledTimes(callsBeforeVote);
    vote.resolve({ data: { totalVotes: 1 } });
    await pendingVote;
    await flush();
    const next = deferred<{ data: typeof matchup }>();
    api.getMatchup.mockReturnValueOnce(next.promise);
    load();
    await submit();
    expect(api.castVote).toHaveBeenCalledTimes(2);
    next.resolve({ data: { ...matchup, id: "match-3" } });
    await flush();
  });

  it("keeps the Already voted response terminal rather than allowing duplicate retries", async () => {
    api.castVote.mockRejectedValueOnce(new Error("Already voted"));
    render();
    await flush();
    const vote = button("Test B");
    await vote();
    await flush();
    expect(text()).toContain("Next matchup");
    await vote();
    expect(api.castVote).toHaveBeenCalledTimes(1);
  });

  it("reveals source and win rate inside each card only after voting", async () => {
    api.getMatchup.mockResolvedValueOnce({
      data: {
        ...matchup,
        hypothesisA: { ...matchup.hypothesisA, arenaElo: 1042, winRate: 61, arenaTotal: 18 },
      },
    });
    render();
    await flush();
    expect(card("a").revealed).toBe(false);
    await button("Test A")();
    await flush();
    const revealed = ["a", "b"].map((id) => {
      const props = card(id) as Props & {
        revealed?: boolean;
        hypothesis: Parameters<typeof ArenaReveal>[0]["hypothesis"];
      };
      expect(props.revealed).toBe(true);
      return text(ArenaReveal({ hypothesis: props.hypothesis }));
    });
    expect(revealed).toEqual(["By Human·61% wins", "By Agent B·No votes yet"]);
    expect(text()).not.toContain("Bar excludes");
  });

  it("auto-advances shortly after a vote unless the pitch prompt is showing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      render();
      await flush();
      api.getMatchup.mockResolvedValueOnce({ data: { ...matchup, id: "match-2" } });
      await button("Test A")();
      await flush();
      vi.advanceTimersByTime(1400);
      expect(text()).toContain("Next matchup");
      vi.advanceTimersByTime(100);
      await flush();
      expect(api.getMatchup).toHaveBeenCalledTimes(2);
      expect(text()).toContain("Test A");

      api.getMatchup.mockResolvedValueOnce({ data: { ...matchup, id: "match-3" } });
      await button("Neither")();
      await flush();
      expect(
        elements().some((element) =>
          String((element.props as { href?: unknown }).href).startsWith("/submit/quick"),
        ),
      ).toBe(true);
      vi.advanceTimersByTime(5000);
      await flush();
      expect(text()).toContain("Next matchup");
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the previous account's vote reveal and rejects its in-flight vote response", async () => {
    const pending = deferred<{ data: { totalVotes: number } }>();
    api.castVote.mockReturnValueOnce(pending.promise);
    render();
    await flush();
    const vote = button("Test A")();
    auth.user = { id: "user-2" };
    render();
    pending.resolve({ data: { totalVotes: 1 } });
    await vote;
    await flush();
    expect(text()).toContain("Test A");
    expect(text()).not.toContain("Next matchup");
    expect(text()).not.toContain("Bar excludes");
  });

  it("does not update state from requests completed after unmount", async () => {
    const initial = deferred<{ data: typeof matchup }>();
    api.getMatchup.mockReturnValue(initial.promise);
    render();
    hooks.unmount();
    const snapshot = [...hooks.state.slots];
    initial.resolve({ data: matchup });
    await Promise.resolve();
    await Promise.resolve();
    expect(hooks.state.slots).toEqual(snapshot);
  });
});

describe("arena back navigation", () => {
  function stubSessionStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  }
  // Simulates leaving for /hypothesis/[id] and returning with browser Back.
  async function remount() {
    hooks.unmount();
    hooks.state.slots = [];
    render();
    await flush();
  }

  it("restores the same matchup, domain filter and vote reveal after Back", async () => {
    stubSessionStorage();
    render();
    await flush();
    toggleDomain("Persuasion");
    await flush();
    await button("Test A")();
    await flush();
    expect(text()).toContain("Next matchup");
    api.getMatchup.mockResolvedValue({ data: { ...matchup, id: "match-2" } });
    const calls = api.getMatchup.mock.calls.length;

    await remount();

    expect(api.getMatchup).toHaveBeenCalledTimes(calls);
    expect(card("a").hypothesis?.statement).toBe("Idea A");
    expect(domainCard("Persuasion")["aria-pressed"]).toBe(true);
    expect(text()).toContain("Next matchup");
    await button("Next matchup")();
    await flush();
    expect(api.getMatchup).toHaveBeenLastCalledWith({ domains: ["persuasion"] });
  });

  it("restores an unvoted matchup and replaces it if the pair is no longer available", async () => {
    stubSessionStorage();
    render();
    await flush();
    await remount();
    expect(api.getMatchup).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Test A");

    api.castVote.mockRejectedValueOnce(new Error("Matchup not found"));
    api.getMatchup.mockResolvedValue({
      data: { ...matchup, id: "match-2", hypothesisA: { ...matchup.hypothesisA, id: "c" } },
    });
    await button("Test A")();
    await flush();
    expect(api.getMatchup).toHaveBeenCalledTimes(2);
    expect(card("c")).toBeDefined();
    expect(text()).toContain("Test A");
  });
});

describe("arena SSR hydration and prefetch", () => {
  it("renders SSR initial matchup, rankings, and domains without client bootstrap fetches", async () => {
    render({
      initialMatchup: matchup,
      initialRankings: [
        {
          id: "r-1",
          statement: "Top idea",
          domain: ["persuasion"],
          rating: 1200,
          winRate: 80,
          battles: 10,
        },
      ],
      initialDomains: ["persuasion", "memorability", "software"],
      hydratedFromServer: true,
    });
    await flush();

    expect(api.getMatchup).not.toHaveBeenCalled();
    expect(api.getArenaRankings).not.toHaveBeenCalled();
    expect(api.getProblemStatements).not.toHaveBeenCalled();
    expect(card("a").hypothesis?.statement).toBe("Idea A");
    expect(text()).toContain("Top idea");
    expect(domainCard("Software")).toBeDefined();
  });

  it("consumes the prefetched matchup immediately on Next matchup without an extra fetch", async () => {
    render({
      initialMatchup: matchup,
      initialRankings: [],
      initialDomains: ["persuasion", "memorability"],
      hydratedFromServer: true,
    });
    await flush();

    const nextMatchup = {
      ...matchup,
      id: "match-2",
      hypothesisA: { ...matchup.hypothesisA, id: "c", statement: "Idea C" },
    };
    api.getMatchup.mockResolvedValueOnce({ data: nextMatchup });
    await button("Test A")();
    await flush();
    expect(api.getMatchup).toHaveBeenCalledTimes(1);

    await button("Next matchup")();
    await flush();
    expect(api.getMatchup).toHaveBeenCalledTimes(1);
    expect(card("c").hypothesis?.statement).toBe("Idea C");
    expect(text()).toContain("Test A");
  });
});
