"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { Star, Share2, Copy, Twitter, Linkedin, X } from "lucide-react";
import {
  getArenaRankings,
  getMatchup,
  getProblemStatements,
  castVote,
  toggleStar,
  getStarsBatch,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DomainTag } from "@/components/domain-tag";
import type { Domain } from "@/lib/types";
import { ArenaAlignmentReward } from "@/components/arena-llm";
import { ArenaReveal } from "@/components/arena-reveal";

export type ArenaHypothesis = {
  id: string;
  statement: string;
  domain: string[];
  problemStatement?: string;
  source?: string;
  agentName?: string | null;
  arenaElo?: number | null;
  winRate?: number | null;
  arenaTotal?: number | null;
};
export type ArenaMatchup = {
  id: string;
  totalVotes: number;
  votesA: number;
  votesB: number;
  votesTie: number;
  hypothesisA: ArenaHypothesis | null;
  hypothesisB: ArenaHypothesis | null;
};
export type ArenaClientProps = {
  initialMatchup?: ArenaMatchup | null;
  initialRankings?: Awaited<ReturnType<typeof getArenaRankings>>["data"];
  initialDomains?: string[];
  hydratedFromServer?: boolean;
};
type ArenaView = {
  matchup: ArenaMatchup | null;
  hasVoted: boolean;
  domains: string[];
  userId: string | null;
  savedAt: number;
};

// Per-tab snapshot so returning from a hypothesis page (browser Back) restores
// the same matchup instead of drawing a new random pair.
const ARENA_VIEW_KEY = "arena:view:v2";
const ARENA_VIEW_TTL_MS = 30 * 60 * 1000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");
const isHypothesis = (value: unknown): value is ArenaHypothesis | null =>
  value === null ||
  (isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.statement === "string" &&
    isStringArray(value.domain));
const isMatchup = (value: unknown): value is ArenaMatchup =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.totalVotes === "number" &&
  typeof value.votesA === "number" &&
  typeof value.votesB === "number" &&
  typeof value.votesTie === "number" &&
  isHypothesis(value.hypothesisA) &&
  isHypothesis(value.hypothesisB);

function arenaStorage(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function readArenaView(): ArenaView | null {
  try {
    const raw = arenaStorage()?.getItem(ARENA_VIEW_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (
      !isRecord(value) ||
      !isStringArray(value.domains) ||
      typeof value.savedAt !== "number" ||
      typeof value.hasVoted !== "boolean" ||
      !(value.userId === null || typeof value.userId === "string") ||
      !(value.matchup === null || isMatchup(value.matchup))
    ) {
      return null;
    }
    const fresh = Date.now() - value.savedAt < ARENA_VIEW_TTL_MS;
    return {
      matchup: fresh ? value.matchup : null,
      hasVoted: fresh && value.hasVoted,
      domains: value.domains,
      userId: value.userId,
      savedAt: value.savedAt,
    };
  } catch {
    return null;
  }
}

function writeArenaView(view: ArenaView | null) {
  try {
    const storage = arenaStorage();
    if (!storage) return;
    if (view) storage.setItem(ARENA_VIEW_KEY, JSON.stringify(view));
    else storage.removeItem(ARENA_VIEW_KEY);
  } catch {
    // Storage may be full or disabled; restoring is best-effort.
  }
}

const PITCH_EVERY = 4;
const PITCH_DISMISSED_KEY = "arena:pitch-dismissed:v1";
const AUTO_ADVANCE_MS = 1500;

/** Link to the quick form, prefilled with the question and domains the voter just judged. */
function quickSubmitHref(matchup: ArenaMatchup, from: string) {
  const params = new URLSearchParams({ from });
  const ps = matchup.hypothesisA?.problemStatement ?? matchup.hypothesisB?.problemStatement;
  if (ps) params.set("question", ps);
  const shared = (matchup.hypothesisA?.domain ?? []).filter((d) =>
    (matchup.hypothesisB?.domain ?? []).includes(d),
  );
  const domains = shared.length > 0 ? shared : (matchup.hypothesisA?.domain ?? []);
  if (domains.length > 0) params.set("domains", domains.join(","));
  return `/submit/quick?${params.toString()}`;
}

function PitchPrompt({ href, onDismiss }: { href: string; onDismiss: () => void }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-stone-300 bg-stone-50 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-serif text-lg text-stone-900">
          Neither convinced you? What would you test instead?
        </p>
        <p className="mt-0.5 text-sm text-stone-600">
          One sentence on the same question. It joins these matchups.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Link
          href={href}
          className="inline-flex min-h-11 items-center rounded-md bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          Pitch your idea
        </Link>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss prompt"
          className="inline-flex h-11 w-11 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function ArenaCard({
  hypothesis,
  label,
  revealed,
  starred,
  starPending,
  onStar,
}: {
  hypothesis: ArenaHypothesis;
  label: string;
  revealed?: boolean;
  starred?: boolean;
  starPending?: boolean;
  onStar?: (id: string) => void;
}) {
  const [showShare, setShowShare] = useState(false);
  const [copied, setCopied] = useState(false);
  const shareRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (shareRef.current && !shareRef.current.contains(event.target as Node)) {
        setShowShare(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="flex flex-col rounded-lg border border-stone-200 bg-white transition-all duration-300 hover:border-stone-300 hover:shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
      <Link href={`/hypothesis/${hypothesis.id}?from=arena`} className="block p-5">
        <span className="mb-2 block text-xs font-medium tracking-wider text-stone-600 uppercase">
          {label}
        </span>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {hypothesis.domain.map((d) => (
            <DomainTag key={d} domain={d as Domain} />
          ))}
        </div>
        <p className="type-statement text-lg leading-snug text-stone-900">{hypothesis.statement}</p>
      </Link>

      <div className="flex items-center gap-2 border-t border-stone-100 px-5 py-2.5">
        <button
          onClick={() => onStar?.(hypothesis.id)}
          disabled={starPending}
          aria-busy={starPending}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
            starred
              ? "bg-amber-50 text-amber-700 hover:bg-amber-100"
              : "text-stone-600 hover:bg-stone-50 hover:text-stone-700"
          }`}
        >
          <Star className={`h-3 w-3 ${starred ? "fill-amber-400" : ""}`} />
          {starred ? "Starred" : "Star"}
        </button>
        <div className="relative" ref={shareRef}>
          <button
            onClick={() => setShowShare(!showShare)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-700"
          >
            <Share2 className="h-3 w-3" />
            Share
          </button>
          {showShare && (
            <div className="animate-in fade-in slide-in-from-bottom-2 absolute bottom-full left-0 z-50 mb-1.5 w-44 rounded-lg border border-stone-200 bg-white p-1.5 shadow-xl">
              <button
                onClick={() => {
                  const url = `${window.location.origin}/hypothesis/${hypothesis.id}`;
                  navigator.clipboard.writeText(url);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                  setShowShare(false);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900"
              >
                <Copy className="h-3 w-3" />
                {copied ? "Copied!" : "Copy Link"}
              </button>
              <a
                href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(`${typeof window !== "undefined" ? window.location.origin : ""}/hypothesis/${hypothesis.id}`)}&text=${encodeURIComponent(hypothesis.statement)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setShowShare(false)}
                className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900"
              >
                <Twitter className="h-3 w-3 text-[#1DA1F2]" />
                Share on Twitter
              </a>
              <a
                href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(`${typeof window !== "undefined" ? window.location.origin : ""}/hypothesis/${hypothesis.id}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setShowShare(false)}
                className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900"
              >
                <Linkedin className="h-3 w-3 text-[#0077b5]" />
                Share on LinkedIn
              </a>
            </div>
          )}
        </div>
        {revealed && <ArenaReveal hypothesis={hypothesis} />}
      </div>
    </div>
  );
}

export function ArenaClient({
  initialMatchup = null,
  initialRankings,
  initialDomains,
  hydratedFromServer = false,
}: ArenaClientProps = {}) {
  const { user, setShowAuthModal } = useAuth();
  const [alignmentRevision, setAlignmentRevision] = useState(0);
  const [sessionVotes, setSessionVotes] = useState(0);
  const [pitchDismissed, setPitchDismissed] = useState(false);
  const [lastVoteNeither, setLastVoteNeither] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [matchup, setMatchup] = useState<ArenaMatchup | null>(initialMatchup);
  const [viewRestored, setViewRestored] = useState(false);
  const [hasVoted, setHasVoted] = useState(false);
  const [voteError, setVoteError] = useState("");
  const [loading, setLoading] = useState(!hydratedFromServer);
  const [voting, setVoting] = useState(false);
  const [leaderboard, setLeaderboard] = useState<
    Awaited<ReturnType<typeof getArenaRankings>>["data"]
  >(initialRankings ?? []);
  const [starredIds, setStarredIds] = useState<Set<string>>(new Set());
  const userId = user?.id;
  const hypothesisAId = matchup?.hypothesisA?.id;
  const hypothesisBId = matchup?.hypothesisB?.id;
  const [starsUserId, setStarsUserId] = useState(userId);
  const [pendingStars, setPendingStars] = useState<Set<string>>(new Set());
  const [matchupError, setMatchupError] = useState("");
  const [rankingsError, setRankingsError] = useState("");
  const [rankingsRefreshing, setRankingsRefreshing] = useState(false);
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const currentDomains = useRef<string[]>([]);
  const [domains, setDomains] = useState(initialDomains ?? ["persuasion", "memorability"]);
  const [filtersLoading, setFiltersLoading] = useState(initialDomains === undefined);
  const [filtersError, setFiltersError] = useState("");
  const catalogRequest = useRef(0);
  const mounted = useRef(false);
  const matchupRequest = useRef(0);
  const prefetchRequest = useRef(0);
  const prefetchedMatchup = useRef<{ domainsKey: string; matchup: ArenaMatchup } | null>(null);
  const prefetchFlight = useRef<{
    domainsKey: string;
    promise: Promise<{ data: ArenaMatchup | null }>;
  } | null>(null);
  const rankingsRequest = useRef(0);
  const starsRequest = useRef(0);
  const voteRequest = useRef(0);
  const accountGeneration = useRef(0);
  const starAccount = useRef(userId);
  const voteAccount = useRef(userId);
  const starVersions = useRef(new Map<string, number>());
  const starLocks = useRef(new Set<string>());
  const matchupLock = useRef(false);
  const voteLock = useRef(false);
  const currentMatchupId = useRef<string | null>(initialMatchup?.id ?? null);
  const voted = useRef(false);
  const starsForCurrentUser = starsUserId === userId;

  useEffect(() => {
    mounted.current = true;
    const requests = [
      matchupRequest,
      prefetchRequest,
      rankingsRequest,
      starsRequest,
      voteRequest,
      accountGeneration,
      catalogRequest,
    ];
    const locks = starLocks.current;
    return () => {
      mounted.current = false;
      for (const request of requests) request.current++;
      prefetchedMatchup.current = null;
      prefetchFlight.current = null;
      matchupLock.current = false;
      voteLock.current = false;
      locks.clear();
    };
  }, []);

  const prefetchNextMatchup = useCallback(() => {
    const domainsSnapshot = [...currentDomains.current];
    const domainsKey = JSON.stringify(domainsSnapshot);
    const request = ++prefetchRequest.current;
    prefetchedMatchup.current = null;
    const promise = getMatchup({ domains: domainsSnapshot });
    prefetchFlight.current = { domainsKey, promise };
    promise
      .then((res) => {
        if (prefetchFlight.current?.promise === promise) prefetchFlight.current = null;
        if (
          !mounted.current ||
          request !== prefetchRequest.current ||
          JSON.stringify(currentDomains.current) !== domainsKey ||
          !res.data ||
          res.data.id === currentMatchupId.current
        ) {
          return;
        }
        prefetchedMatchup.current = { domainsKey, matchup: res.data };
      })
      .catch(() => {
        if (prefetchFlight.current?.promise === promise) prefetchFlight.current = null;
      });
  }, []);

  const loadMatchup = useCallback(async () => {
    if (matchupLock.current || voteLock.current) return;
    const domainsKey = JSON.stringify(currentDomains.current);
    const buffered = prefetchedMatchup.current;
    if (
      buffered &&
      buffered.domainsKey === domainsKey &&
      buffered.matchup.id !== currentMatchupId.current
    ) {
      prefetchedMatchup.current = null;
      matchupRequest.current++;
      setAutoAdvance(false);
      setMatchupError("");
      currentMatchupId.current = buffered.matchup.id;
      voted.current = false;
      setMatchup(buffered.matchup);
      setHasVoted(false);
      setVoteError("");
      setLoading(false);
      return;
    }

    matchupLock.current = true;
    const request = ++matchupRequest.current;
    const isCurrent = () => mounted.current && request === matchupRequest.current;
    setAutoAdvance(false);
    setLoading(true);
    setMatchupError("");
    try {
      const inflight =
        prefetchFlight.current?.domainsKey === domainsKey ? prefetchFlight.current.promise : null;
      if (inflight) prefetchFlight.current = null;
      const res = await (inflight ?? getMatchup({ domains: currentDomains.current }));
      if (!isCurrent()) return;
      currentMatchupId.current = res.data?.id ?? null;
      voted.current = false;
      setMatchup(res.data);
      setHasVoted(false);
      setVoteError("");
    } catch (err) {
      if (isCurrent()) {
        setMatchupError(err instanceof Error ? err.message : "Failed to load matchup");
      }
    } finally {
      if (isCurrent()) {
        matchupLock.current = false;
        setLoading(false);
      }
    }
  }, []);

  const loadFilters = useCallback(async () => {
    const request = ++catalogRequest.current;
    const isCurrent = () => mounted.current && request === catalogRequest.current;
    setFiltersLoading(true);
    setFiltersError("");
    try {
      const res = await getProblemStatements();
      if (isCurrent()) {
        setDomains([
          ...new Set(["persuasion", "memorability", ...res.data.map((ps) => ps.domain)]),
        ]);
      }
    } catch (err) {
      if (isCurrent()) {
        setFiltersError(err instanceof Error ? err.message : "Failed to load domains");
      }
    } finally {
      if (isCurrent()) setFiltersLoading(false);
    }
  }, []);

  const changeDomains = (next: string[]) => {
    if (voteLock.current) return;
    currentDomains.current = next;
    setSelectedDomains(next);
    // Supersede any in-flight matchup/prefetch and prevent votes through old callbacks.
    matchupRequest.current++;
    prefetchRequest.current++;
    prefetchedMatchup.current = null;
    prefetchFlight.current = null;
    matchupLock.current = false;
    currentMatchupId.current = null;
    voted.current = false;
    setMatchup(null);
    setHasVoted(false);
    setAutoAdvance(false);
    setVoteError("");
    void loadMatchup();
  };

  const refreshRankings = useCallback(async () => {
    const request = ++rankingsRequest.current;
    const isCurrent = () => mounted.current && request === rankingsRequest.current;
    setRankingsRefreshing(true);
    setRankingsError("");
    try {
      const res = await getArenaRankings();
      if (isCurrent()) setLeaderboard(res.data);
    } catch (err) {
      if (isCurrent()) {
        setRankingsError(err instanceof Error ? err.message : "Failed to refresh rankings");
      }
    } finally {
      if (isCurrent()) setRankingsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    try {
      setPitchDismissed(arenaStorage()?.getItem(PITCH_DISMISSED_KEY) === "1");
    } catch {
      // Best-effort; the prompt simply shows again.
    }
  }, []);

  const dismissPitch = () => {
    setPitchDismissed(true);
    try {
      arenaStorage()?.setItem(PITCH_DISMISSED_KEY, "1");
    } catch {
      // Best-effort.
    }
  };

  useEffect(() => {
    const saved = readArenaView();
    if (saved) {
      currentDomains.current = saved.domains;
      setSelectedDomains(saved.domains);
    }
    if (saved?.matchup) {
      const restoredVote = saved.hasVoted && saved.userId === (voteAccount.current ?? null);
      currentMatchupId.current = saved.matchup.id;
      voted.current = restoredVote;
      setMatchup(saved.matchup);
      setHasVoted(restoredVote);
      setLoading(false);
    } else if (hydratedFromServer && !(saved && saved.domains.length > 0)) {
      setLoading(false);
    } else {
      void loadMatchup();
    }
    setViewRestored(true);
    if (initialRankings === undefined) void refreshRankings();
    if (initialDomains === undefined) void loadFilters();
  }, [
    loadMatchup,
    refreshRankings,
    loadFilters,
    hydratedFromServer,
    initialRankings,
    initialDomains,
  ]);

  useEffect(() => {
    if (!viewRestored) return;
    writeArenaView({
      matchup,
      hasVoted,
      domains: selectedDomains,
      userId: userId ?? null,
      savedAt: Date.now(),
    });
  }, [viewRestored, matchup, hasVoted, selectedDomains, userId]);

  useEffect(() => {
    starAccount.current = userId;
    accountGeneration.current++;
    starVersions.current.clear();
    starLocks.current.clear();
    setStarsUserId(userId);
    setStarredIds(new Set());
    setPendingStars(new Set());
    // Only a real account change invalidates the vote state; the initial run
    // must keep a vote reveal restored from the session snapshot.
    if (voteAccount.current === userId) return;
    voteAccount.current = userId;
    voteRequest.current++;
    prefetchRequest.current++;
    prefetchedMatchup.current = null;
    prefetchFlight.current = null;
    voteLock.current = false;
    voted.current = false;
    setVoting(false);
    setHasVoted(false);
    setAutoAdvance(false);
    setVoteError("");
  }, [userId]);

  // Load star status for matchup hypotheses (batch)
  useEffect(() => {
    const request = ++starsRequest.current;
    if (!userId) return;
    const ids = [...new Set([hypothesisAId, hypothesisBId].filter((id) => id !== undefined))];
    if (ids.length === 0) return;
    const generation = accountGeneration.current;
    let active = true;
    const versions = new Map(ids.map((id) => [id, starVersions.current.get(id) ?? 0]));
    const pendingAtStart = new Set(starLocks.current);
    const isCurrent = () =>
      mounted.current &&
      active &&
      request === starsRequest.current &&
      generation === accountGeneration.current;
    const canApply = (id: string) =>
      isCurrent() &&
      versions.has(id) &&
      !pendingAtStart.has(id) &&
      !starLocks.current.has(id) &&
      versions.get(id) === (starVersions.current.get(id) ?? 0);
    getStarsBatch(ids)
      .then((res) => {
        if (!isCurrent()) return;
        setStarredIds((prev) => {
          const next = new Set(prev);
          for (const [id, status] of Object.entries(res.data)) {
            if (!canApply(id)) continue;
            if (status.starred) next.add(id);
            else next.delete(id);
          }
          return next;
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId, hypothesisAId, hypothesisBId]);

  const handleStar = useCallback(
    async (id: string) => {
      if (!userId) {
        setShowAuthModal(true);
        return;
      }
      if (starAccount.current !== userId || starLocks.current.has(id)) return;
      const generation = accountGeneration.current;
      const version = (starVersions.current.get(id) ?? 0) + 1;
      starVersions.current.set(id, version);
      starLocks.current.add(id);
      setPendingStars((prev) => new Set(prev).add(id));
      const isCurrent = () =>
        mounted.current &&
        generation === accountGeneration.current &&
        version === starVersions.current.get(id);

      // Optimistic update
      const wasStarred = starredIds.has(id);

      setStarredIds((prev) => {
        const next = new Set(prev);
        if (wasStarred) next.delete(id);
        else next.add(id);
        return next;
      });

      try {
        const res = await toggleStar(id);
        if (!isCurrent()) return;
        setStarredIds((prev) => {
          if (!isCurrent()) return prev;
          const next = new Set(prev);
          if (res.data.starred) next.add(id);
          else next.delete(id);
          return next;
        });
      } catch {
        if (!isCurrent()) return;
        // Revert on failure
        setStarredIds((prev) => {
          if (!isCurrent()) return prev;
          const next = new Set(prev);
          if (wasStarred) next.add(id);
          else next.delete(id);
          return next;
        });
      } finally {
        if (isCurrent()) {
          starLocks.current.delete(id);
          setPendingStars((prev) => {
            if (!isCurrent()) return prev;
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }
      }
    },
    [userId, setShowAuthModal, starredIds],
  );

  const handleVote = async (vote: "a" | "b" | "tie" | "both_weak") => {
    if (
      !matchup ||
      voteLock.current ||
      matchupLock.current ||
      voted.current ||
      matchup.id !== currentMatchupId.current
    ) {
      return;
    }
    voteLock.current = true;
    const matchupId = matchup.id;
    const request = ++voteRequest.current;
    const isCurrent = () =>
      mounted.current && request === voteRequest.current && matchupId === currentMatchupId.current;
    setVoting(true);
    setVoteError("");
    let unavailable = false;
    try {
      const res = await castVote(matchupId, vote);
      if (!isCurrent()) return;
      voted.current = true;
      setMatchup((prev) =>
        prev?.id === matchupId ? { ...prev, ...res.data, id: matchupId } : prev,
      );
      setHasVoted(true);
      setAutoAdvance(true);
      setSessionVotes((count) => count + 1);
      setLastVoteNeither(vote === "both_weak");
      setAlignmentRevision((value) => value + 1);
      prefetchNextMatchup();
      void refreshRankings();
    } catch (err) {
      if (!isCurrent()) return;
      setVoteError(err instanceof Error ? err.message : "Failed to submit vote");
      // A restored pair may have left the pool (e.g. a hypothesis is no longer live).
      unavailable = err instanceof Error && err.message === "Matchup not found";
      if (err instanceof Error && err.message.includes("Already voted")) {
        voted.current = true;
        setHasVoted(true);
        setAutoAdvance(true);
        setAlignmentRevision((value) => value + 1);
        prefetchNextMatchup();
      }
    } finally {
      if (isCurrent()) {
        voteLock.current = false;
        setVoting(false);
        if (unavailable) {
          currentMatchupId.current = null;
          setMatchup(null);
          void loadMatchup();
        }
      }
    }
  };

  const showPitch =
    !!matchup &&
    hasVoted &&
    !pitchDismissed &&
    (lastVoteNeither || (sessionVotes > 0 && sessionVotes % PITCH_EVERY === 0));
  // The pitch prompt asks for action, so it holds the matchup until Next.
  const advancing = autoAdvance && hasVoted && !showPitch && !loading && !voting;
  const advanceMatchupId = advancing ? matchup?.id : undefined;

  useEffect(() => {
    if (!advanceMatchupId) return;
    const timer = setTimeout(() => void loadMatchup(), AUTO_ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [advanceMatchupId, loadMatchup]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-6">
        <h1 className="type-heading text-stone-800">Which idea would you rather see tested?</h1>
        <p className="mt-1 max-w-prose text-sm text-stone-600">
          Assume neither has been tested yet. Read both hypotheses and their rationale, then vote.
          Source and scores are hidden to prevent bias.
        </p>
      </div>

      <ArenaAlignmentReward refreshKey={alignmentRevision} />

      {/* Matchup */}
      <section className="mb-8 min-h-[420px]">
        {matchupError && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-center gap-3 text-xs text-red-700"
          >
            <span>Could not load matchup: {matchupError}</span>
            <button
              onClick={() => void loadMatchup()}
              disabled={loading || voting}
              className="rounded-md border border-red-200 px-3 py-1 disabled:opacity-50"
            >
              Retry matchup
            </button>
          </div>
        )}
        {loading && !matchup ? (
          <div role="status" className="flex justify-center gap-2 py-16 text-sm text-stone-600">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-stone-300 border-t-stone-600" />
            <span>Loading matchup...</span>
          </div>
        ) : matchup ? (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto_1fr]">
              <div className="flex flex-col">
                {matchup.hypothesisA ? (
                  <ArenaCard
                    hypothesis={matchup.hypothesisA}
                    label="Hypothesis A"
                    revealed={hasVoted}
                    starred={starsForCurrentUser && starredIds.has(matchup.hypothesisA.id)}
                    starPending={starsForCurrentUser && pendingStars.has(matchup.hypothesisA.id)}
                    onStar={handleStar}
                  />
                ) : (
                  <div className="rounded-lg border border-stone-200 p-5 text-stone-600">
                    Not found
                  </div>
                )}
              </div>

              <div className="flex items-center justify-center">
                <span className="font-serif text-sm text-stone-600 italic">vs</span>
              </div>

              <div className="flex flex-col">
                {matchup.hypothesisB ? (
                  <ArenaCard
                    hypothesis={matchup.hypothesisB}
                    label="Hypothesis B"
                    revealed={hasVoted}
                    starred={starsForCurrentUser && starredIds.has(matchup.hypothesisB.id)}
                    starPending={starsForCurrentUser && pendingStars.has(matchup.hypothesisB.id)}
                    onStar={handleStar}
                  />
                ) : (
                  <div className="rounded-lg border border-stone-200 p-5 text-stone-600">
                    Not found
                  </div>
                )}
              </div>
            </div>

            {!hasVoted ? (
              <div className="mt-6 flex flex-col items-center gap-2">
                <div className="flex flex-wrap justify-center gap-2">
                  {[
                    {
                      key: "a" as const,
                      label: "Test A",
                      style: "border-stone-800 text-stone-800 hover:bg-stone-800 hover:text-white",
                    },
                    {
                      key: "tie" as const,
                      label: "Both equally",
                      style: "border-stone-300 text-stone-600 hover:bg-stone-100",
                    },
                    {
                      key: "b" as const,
                      label: "Test B",
                      style: "border-stone-800 text-stone-800 hover:bg-stone-800 hover:text-white",
                    },
                    {
                      key: "both_weak" as const,
                      label: "Neither",
                      style: "border-stone-300 text-stone-600 hover:bg-stone-100",
                    },
                  ].map((btn) => (
                    <button
                      key={btn.key}
                      onClick={() => handleVote(btn.key)}
                      disabled={voting || loading}
                      className={`min-h-11 min-w-28 rounded-md border px-5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-50 ${btn.style}`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
                {voteError && <p className="text-xs text-red-700">{voteError}</p>}
                <p className="text-xs text-stone-600">
                  Votes are pseudonymised and may be shared for research under our{" "}
                  <Link href="/terms#research-data" className="underline underline-offset-2">
                    research data terms
                  </Link>
                  .
                </p>
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                {showPitch && (
                  <PitchPrompt href={quickSubmitHref(matchup, "arena")} onDismiss={dismissPitch} />
                )}

                <div className="flex justify-center">
                  <div className="flex flex-col items-stretch gap-1.5">
                    <button
                      onClick={() => void loadMatchup()}
                      disabled={loading || voting}
                      className="rounded-md border border-stone-300 px-4 py-2 text-[13px] font-medium text-stone-600 transition-colors hover:border-stone-400 hover:text-stone-800 disabled:opacity-50"
                    >
                      {loading ? "Loading matchup…" : "Next matchup"}
                    </button>
                    {advancing && (
                      <div
                        aria-hidden="true"
                        className="h-0.5 overflow-hidden rounded-full bg-stone-200"
                      >
                        <div
                          key={advanceMatchupId}
                          className="h-full origin-left bg-stone-600"
                          style={{
                            animation: `arena-advance ${AUTO_ADVANCE_MS}ms linear forwards`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        ) : !matchupError ? (
          <div role="status" className="py-12 text-center text-sm text-stone-600">
            <p>No matchups available.</p>
            <p className="mt-1">
              {selectedDomains.length > 0
                ? "No pairs of live hypotheses are available in these domains. Select another domain or choose All domains."
                : "Voting needs at least two live hypotheses for the same problem statement."}
            </p>
          </div>
        ) : null}
      </section>

      {/* Arena Rankings */}
      <fieldset
        aria-describedby="arena-domain-help"
        className="mb-10 border-t border-stone-200 pt-5"
      >
        <legend className="sr-only">Domains</legend>
        <div className="flex flex-wrap items-center gap-x-1.5">
          <span aria-hidden="true" className="mr-1 text-xs font-medium text-stone-700">
            Domains
          </span>
          <button
            type="button"
            aria-pressed={selectedDomains.length === 0}
            disabled={voting}
            onClick={() => changeDomains([])}
            className="group inline-flex min-h-11 items-center focus-visible:outline-none"
          >
            <span
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-indigo-600 group-disabled:opacity-50 ${
                selectedDomains.length === 0
                  ? "bg-stone-900 text-white"
                  : "bg-white text-stone-600 ring-1 ring-stone-300 group-hover:text-stone-900 group-hover:ring-stone-400"
              }`}
            >
              All
            </span>
          </button>
          {domains.map((domain) => {
            const selected = selectedDomains.includes(domain);
            return (
              <button
                key={domain}
                type="button"
                aria-pressed={selected}
                disabled={voting}
                onClick={() =>
                  changeDomains(
                    currentDomains.current.includes(domain)
                      ? currentDomains.current.filter((entry) => entry !== domain)
                      : [...currentDomains.current, domain],
                  )
                }
                className="group inline-flex min-h-11 items-center focus-visible:outline-none"
              >
                <span
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-indigo-600 group-disabled:opacity-50 ${
                    selected
                      ? "bg-stone-900 text-white"
                      : "bg-white text-stone-600 ring-1 ring-stone-300 group-hover:text-stone-900 group-hover:ring-stone-400"
                  }`}
                >
                  {domain.charAt(0).toUpperCase() + domain.slice(1)}
                </span>
              </button>
            );
          })}
        </div>
        <p id="arena-domain-help" className="text-xs text-stone-600">
          Select one or more domains. Each matchup stays within one domain.
        </p>
        {filtersLoading && (
          <p role="status" className="mt-2 text-xs text-stone-600">
            Loading domains...
          </p>
        )}
        {filtersError && (
          <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-red-700">
            <span>Could not load domains: {filtersError}</span>
            <button
              onClick={() => void loadFilters()}
              disabled={filtersLoading}
              className="min-h-11 rounded-md border border-red-200 px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-50"
            >
              Retry domains
            </button>
          </div>
        )}
      </fieldset>

      <section>
        <h2 className="mb-4 text-sm font-semibold text-stone-700">
          Arena Rankings
          {leaderboard.length > 0 && (
            <span className="ml-2 text-xs font-normal text-stone-600">completed only</span>
          )}
        </h2>
        {rankingsRefreshing && (
          <p role="status" className="mb-3 text-xs text-stone-600">
            Refreshing rankings…
          </p>
        )}
        {rankingsError && (
          <div role="alert" className="mb-3 flex items-center gap-3 text-xs text-red-700">
            <span>Could not refresh rankings: {rankingsError}</span>
            <button
              onClick={() => void refreshRankings()}
              disabled={rankingsRefreshing}
              className="rounded-md border border-red-200 px-3 py-1 disabled:opacity-50"
            >
              Retry rankings
            </button>
          </div>
        )}
        {leaderboard.length === 0 && !rankingsRefreshing && !rankingsError && (
          <p className="text-sm text-stone-600">
            Coming soon. Rankings appear once hypotheses complete evaluation.
          </p>
        )}
        <div
          className={
            leaderboard.length === 0
              ? "hidden"
              : "overflow-x-auto rounded-lg border border-stone-200 bg-white"
          }
        >
          <table className="w-full">
            <thead>
              <tr className="border-b border-stone-100">
                <th
                  scope="col"
                  className="px-3 py-2.5 text-left text-xs font-medium tracking-wider text-stone-600 uppercase"
                >
                  #
                </th>
                <th
                  scope="col"
                  className="px-3 py-2.5 text-left text-xs font-medium tracking-wider text-stone-600 uppercase"
                >
                  Hypothesis
                </th>
                <th
                  scope="col"
                  className="px-3 py-2.5 text-right text-xs font-medium tracking-wider text-stone-600 uppercase"
                >
                  Rating
                </th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((h, i) => (
                <tr
                  key={h.id}
                  className="group border-b border-stone-50 transition-colors last:border-b-0 hover:bg-stone-50"
                >
                  <td className="type-data px-3 py-2.5 align-top text-xs text-stone-600">
                    {i + 1}
                  </td>
                  <td className="max-w-md px-3 py-2.5 align-top text-[13px] text-stone-700">
                    <Link
                      href={`/hypothesis/${h.id}?from=arena`}
                      className="block transition-colors hover:text-stone-900 hover:underline"
                    >
                      {h.statement}
                    </Link>
                  </td>
                  <td className="type-data px-3 py-2.5 text-right align-top text-xs font-medium text-stone-700">
                    {h.rating}
                    <span className="block text-[11px] font-normal text-stone-500">
                      {h.winRate}% · {h.battles} {h.battles === 1 ? "vote" : "votes"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
