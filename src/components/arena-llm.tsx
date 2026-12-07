"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "./auth-provider";
import {
  getArenaAlignment,
  getLlmVoteSummary,
  getTemporaryLlmVotes,
  type LlmVoteSummary,
  type TemporaryLlmVotes,
} from "@/lib/api";
import type { ArenaAlignment } from "@/lib/llm-alignment";

const retryClass =
  "min-h-11 rounded-md px-2 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
const disclaimer =
  "A playful comparison of these choices, not a personality test or scientific assessment. LLM votes do not affect human rankings.";

function expiryDate(value: number) {
  return new Date(value < 1e12 ? value * 1000 : value);
}

function TemporaryNotice({ expiresAt }: { expiresAt: number | null }) {
  return (
    <p className="text-xs leading-relaxed text-stone-600">
      Temporary NeurIPS comparison
      {expiresAt ? (
        <>
          {" "}
          · removed after{" "}
          <time dateTime={expiryDate(expiresAt).toISOString()}>
            {expiryDate(expiresAt).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              timeZone: "UTC",
            })}
          </time>{" "}
          (UTC)
        </>
      ) : (
        " · removed when this event ends"
      )}
      .
    </p>
  );
}

export function TemporaryLlmBadge({ hypothesisId }: { hypothesisId: string }) {
  const [summary, setSummary] = useState<LlmVoteSummary | null>(null);
  useEffect(() => {
    let active = true;
    getLlmVoteSummary()
      .then((result) => {
        if (active) setSummary(result.data);
      })
      .catch((error: unknown) => {
        console.error("Unable to load temporary LLM vote counts", error);
      });
    return () => {
      active = false;
    };
  }, []);
  const count = summary?.active ? summary.hypotheses[hypothesisId] : 0;
  if (!count || (summary?.expiresAt && expiryDate(summary.expiresAt).getTime() <= Date.now())) {
    return null;
  }
  return (
    <span className="inline-flex rounded-md border border-stone-200 bg-stone-50 px-2 py-1 text-xs text-stone-600">
      <span className="type-data mr-1">{count}</span> temporary LLM votes
    </span>
  );
}

export function AlignmentChart({ alignment }: { alignment: ArenaAlignment }) {
  const closest = alignment.families.filter((family) => alignment.closest.includes(family.family));
  return (
    <div>
      <h2 className="type-heading text-stone-900">Which LLM families vote like you?</h2>
      <p className="mt-2 text-sm text-stone-600">
        {closest.length === 1
          ? `Your closest match is ${closest[0].label}.`
          : closest.length > 1
            ? `${closest.map((family) => family.label).join(" and ")} are tied closest.`
            : "Keep voting to build your comparison."}{" "}
        Agreement on shared matchups, including ties and neither.
      </p>
      <figure className="mt-6" aria-label="Agreement with each LLM family">
        <div
          aria-hidden="true"
          className="mb-2 grid grid-cols-[4.5rem_1fr_3.5rem] gap-3 text-xs text-stone-600 sm:grid-cols-[6rem_1fr_4rem_6rem]"
        >
          <span>Family</span>
          <div className="flex justify-between">
            <span>0%</span>
            <span>100%</span>
          </div>
          <span className="text-right">Agree</span>
          <span className="hidden text-right sm:block">Shared votes</span>
        </div>
        <ul className="divide-y divide-stone-100 border-y border-stone-200">
          {alignment.families.map((family) => (
            <li
              key={family.family}
              className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[6rem_1fr_4rem_6rem]"
            >
              <span className="text-sm font-medium text-stone-800" title={family.model}>
                {family.label}
              </span>
              <div
                aria-hidden="true"
                className="relative h-6 border-x border-stone-300 bg-stone-50"
              >
                <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-stone-200" />
                {family.agreement !== null && (
                  <div
                    className="absolute top-2.5 left-0 h-1 bg-stone-400"
                    style={{ width: `${Math.min(100, Math.max(0, family.agreement))}%` }}
                  >
                    <span className="absolute -top-1 -right-1 h-3 w-3 rounded-full border-2 border-white bg-stone-800" />
                  </div>
                )}
              </div>
              <span className="type-data text-right text-stone-900">
                {family.agreement === null ? "—" : `${Math.round(family.agreement)}%`}
                <span className="sr-only">
                  {family.agreement === null ? "No shared votes" : " agreement"}
                </span>
              </span>
              <span className="col-start-2 text-xs text-stone-600 sm:col-auto sm:text-right">
                <span className="type-data">
                  {family.matches}/{family.compared}
                </span>
                <span className="sm:sr-only"> shared votes matched</span>
              </span>
            </li>
          ))}
        </ul>
        <figcaption className="mt-3 text-xs leading-relaxed text-stone-600">
          All rows use the same matchups, judged by you and all six models. Missing comparisons
          appear as —, not zero.
        </figcaption>
      </figure>
      <Link href="/submit" className={`${retryClass} mt-3 inline-flex items-center text-stone-900`}>
        Have a hypothesis of your own? Submit an idea →
      </Link>
    </div>
  );
}

export function ArenaAlignmentReward({ refreshKey }: { refreshKey: number }) {
  const { user, loading, setShowAuthModal } = useAuth();
  const userId = user?.id;
  const generation = useRef(0);
  const [result, setResult] = useState<{ userId: string | undefined; data: ArenaAlignment } | null>(
    null,
  );
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = ++generation.current;
    const controller = new AbortController();
    setResult((previous) => (previous?.userId === userId ? previous : null));
    setError(false);
    if (!loading) {
      getArenaAlignment({ signal: controller.signal })
        .then(({ data }) => {
          if (!controller.signal.aborted && request === generation.current)
            setResult({ userId, data });
        })
        .catch(() => {
          if (!controller.signal.aborted && request === generation.current) setError(true);
        });
    }
    return () => {
      controller.abort();
    };
  }, [userId, loading, refreshKey, retry]);
  const alignment = result?.userId === userId ? result?.data : null;
  if (
    (!alignment?.active && !error) ||
    (alignment?.expiresAt && expiryDate(alignment.expiresAt).getTime() <= Date.now())
  )
    return null;
  return (
    <section
      aria-label="Temporary LLM voting comparison"
      className="mb-8 rounded-lg border border-stone-200 bg-white p-5 sm:p-6"
    >
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600">
          <p>LLM comparison is unavailable. You can still vote as usual.</p>
          <button onClick={() => setRetry((value) => value + 1)} className={retryClass}>
            Retry comparison
          </button>
        </div>
      ) : (
        alignment && (
          <>
            {alignment.requiresSignIn ? (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="type-heading text-stone-900">Meet your voting counterparts</h2>
                  <p className="mt-2 max-w-prose text-sm text-stone-600">
                    Sign in to compare your choices with Claude, Gemini, GPT, Grok, Kimi and MAI
                    after {alignment.threshold} shared votes. Anonymous votes still count toward
                    human rankings.
                  </p>
                </div>
                <button
                  onClick={() => setShowAuthModal(true)}
                  className="min-h-11 rounded-md bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                >
                  Sign in to compare
                </button>
              </div>
            ) : alignment.unlocked ? (
              <AlignmentChart alignment={alignment} />
            ) : (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="type-heading text-stone-900">Meet your voting counterparts</h2>
                  <span className="type-data text-sm text-stone-700">
                    {alignment.comparedCount}/{alignment.threshold} shared votes
                  </span>
                </div>
                <p className="mt-2 max-w-prose text-sm text-stone-600">
                  Vote on {alignment.remaining} more shared{" "}
                  {alignment.remaining === 1 ? "matchup" : "matchups"} to reveal your agreement
                  chart with Claude, Gemini, GPT, Grok, Kimi and MAI.
                </p>
                <progress
                  aria-label="Shared votes toward your LLM comparison"
                  value={alignment.comparedCount}
                  max={Math.max(1, alignment.threshold)}
                  className="mt-4 h-2 w-full overflow-hidden rounded-full accent-stone-800 [&::-webkit-progress-bar]:bg-stone-100 [&::-webkit-progress-value]:bg-stone-800"
                />
              </>
            )}
            <div className="mt-5 space-y-2 border-t border-stone-200 pt-4">
              <p className="max-w-prose text-xs leading-relaxed text-stone-600">{disclaimer}</p>
              <TemporaryNotice expiresAt={alignment.expiresAt} />
            </div>
          </>
        )
      )}
    </section>
  );
}

const choices: Record<string, string> = {
  a: "Test A",
  b: "Test B",
  tie: "Both equally",
  both_weak: "Neither",
};

export function MatchupLlmVotes({
  matchupId,
  hasVoted,
  voteCount,
}: {
  matchupId: string;
  hasVoted: boolean;
  voteCount?: number;
}) {
  const { user, setShowAuthModal } = useAuth();
  const userId = user?.id;
  const [summary, setSummary] = useState<LlmVoteSummary | null>(null);
  const [result, setResult] = useState<{
    matchupId: string;
    userId: string;
    data: TemporaryLlmVotes | null;
  } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    getLlmVoteSummary()
      .then(({ data }) => {
        if (active) setSummary(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError(false);
    if (hasVoted && userId)
      getTemporaryLlmVotes(matchupId, { signal: controller.signal })
        .then(({ data }) => {
          if (!controller.signal.aborted) setResult({ matchupId, userId, data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setError(true);
        });
    return () => controller.abort();
  }, [matchupId, hasVoted, userId, retry]);
  if (
    !summary?.active ||
    (summary.expiresAt && expiryDate(summary.expiresAt).getTime() <= Date.now())
  )
    return null;
  const data =
    hasVoted && result?.matchupId === matchupId && result.userId === userId ? result.data : null;
  return (
    <div className="mt-5 border-t border-stone-200 pt-4 text-sm text-stone-600">
      {!hasVoted ? (
        <p>
          {voteCount === 0
            ? "No temporary LLM votes for this matchup."
            : voteCount
              ? `${voteCount} temporary LLM votes · revealed after your vote`
              : "6 LLM families · temporary votes revealed after your vote"}
        </p>
      ) : !userId ? (
        <p>
          Your human vote is saved.{" "}
          <button onClick={() => setShowAuthModal(true)} className={retryClass}>
            Sign in to reveal temporary LLM votes
          </button>
        </p>
      ) : error ? (
        <p>
          Your human vote is saved. LLM votes could not load.{" "}
          <button onClick={() => setRetry((value) => value + 1)} className={retryClass}>
            Retry LLM votes
          </button>
        </p>
      ) : !result ? (
        <p role="status">Your human vote is saved. Loading temporary LLM votes…</p>
      ) : data ? (
        <>
          <h3 className="font-medium text-stone-900">{data.totalVotes} temporary LLM votes</h3>
          <p className="mt-1 text-xs">Separate from human votes; these do not affect rankings.</p>
          <dl className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
            {data.votes.map((vote) => (
              <div
                key={vote.family}
                className="flex items-center justify-between gap-3 border-b border-stone-100 py-2.5"
              >
                <dt title={vote.model}>{vote.label}</dt>
                <dd className="font-medium text-stone-800">
                  {choices[vote.vote] ?? "Unavailable"}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-3">
            <TemporaryNotice expiresAt={data.expiresAt} />
          </div>
        </>
      ) : (
        <p>No temporary LLM votes for this matchup.</p>
      )}
    </div>
  );
}
