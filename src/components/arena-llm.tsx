"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "./auth-provider";
import { getArenaAlignment } from "@/lib/api";
import { FAST_TRACK_PATH } from "@/lib/event";
import type { ArenaAlignment } from "@/lib/llm-alignment";

const linkClass =
  "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-stone-800 underline underline-offset-4 hover:text-stone-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
const primaryClass =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-stone-900 px-5 text-sm font-medium text-white transition-colors hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
const disclaimer =
  "A playful comparison, not a personality test or scientific assessment. Model judgments were collected once and never affect human rankings.";

function expiryDate(value: number) {
  return new Date(value < 1e12 ? value * 1000 : value);
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function AlignmentChart({ alignment }: { alignment: ArenaAlignment }) {
  const closest = alignment.families.filter((family) => alignment.closest.includes(family.family));
  const names = joinNames(closest.map((family) => family.label));
  return (
    <div>
      <h2 className="font-serif text-2xl leading-tight font-medium text-balance text-stone-900 sm:text-3xl">
        {closest.length === 0
          ? "Your research instincts are still taking shape."
          : closest.length === 1
            ? `Your research instincts think most like ${names}.`
            : `Your research instincts sit between ${names}.`}
      </h2>
      <p className="mt-2 max-w-prose text-sm text-stone-600">
        How often each model picked the same option as you on the matchups you both judged,
        including &ldquo;Both equally&rdquo; and &ldquo;Neither&rdquo;.
      </p>
      <figure className="mt-6" aria-label="Agreement with each model family">
        <div
          aria-hidden="true"
          className="mb-2 grid grid-cols-[4.5rem_1fr_3.5rem] gap-3 text-xs text-stone-600 sm:grid-cols-[6rem_1fr_4rem_6rem]"
        >
          <span>Model</span>
          <div className="flex justify-between">
            <span>0%</span>
            <span>100%</span>
          </div>
          <span className="text-right">Agree</span>
          <span className="hidden text-right sm:block">Shared votes</span>
        </div>
        <ul className="divide-y divide-stone-100 border-y border-stone-200">
          {alignment.families.map((family) => {
            const isClosest = alignment.closest.includes(family.family);
            return (
              <li
                key={family.family}
                className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[6rem_1fr_4rem_6rem]"
              >
                <span
                  className={`text-sm ${isClosest ? "font-semibold text-stone-950" : "font-medium text-stone-700"}`}
                  title={family.model}
                >
                  {family.label}
                </span>
                <div
                  aria-hidden="true"
                  className="relative h-6 border-x border-stone-300 bg-stone-50"
                >
                  <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-stone-200" />
                  {family.agreement !== null && (
                    <div
                      className={`absolute top-2.5 left-0 h-1 ${isClosest ? "bg-stone-800" : "bg-stone-400"}`}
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
            );
          })}
        </ul>
        <figcaption className="mt-3 text-xs leading-relaxed text-stone-600">
          Missing comparisons appear as —, not zero.
        </figcaption>
      </figure>
    </div>
  );
}

/**
 * Personal result for the NeurIPS fast track: progress toward the shared-vote
 * threshold, then the agreement chart. Each state ends in a pitch-your-own-idea CTA.
 */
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
      aria-label="Your research instincts compared with AI models"
      className="mb-8 rounded-lg border border-stone-300 bg-white p-5 sm:p-7"
    >
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600">
          <p>Your model comparison is unavailable right now. Your votes still count.</p>
          <button onClick={() => setRetry((value) => value + 1)} className={linkClass}>
            Retry comparison
          </button>
        </div>
      ) : (
        alignment && (
          <>
            {alignment.requiresSignIn ? (
              <div>
                <h2 className="font-serif text-xl leading-snug font-medium text-balance text-stone-900 sm:text-2xl">
                  Do your research instincts think like Claude, GPT, or Gemini?
                </h2>
                <p className="mt-2 max-w-prose text-sm text-stone-600">
                  Sign in or scan your NeurIPS badge, then vote on {alignment.threshold} matchups to
                  see which model agrees with you most. Anonymous votes still count toward the
                  rankings, but can&rsquo;t unlock a result.
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <Link href={FAST_TRACK_PATH} className={primaryClass}>
                    Scan your badge
                  </Link>
                  <button
                    type="button"
                    onClick={() => setShowAuthModal(true)}
                    className="inline-flex min-h-11 items-center justify-center rounded-md border border-stone-300 px-5 text-sm font-medium text-stone-800 hover:border-stone-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                  >
                    Sign in with Google
                  </button>
                </div>
              </div>
            ) : alignment.unlocked ? (
              <>
                <AlignmentChart alignment={alignment} />
                <div className="mt-6 flex flex-col gap-4 border-t border-stone-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-serif text-lg text-stone-900">
                      You&rsquo;ve judged other people&rsquo;s ideas. Now pitch your own.
                    </p>
                    <p className="mt-1 text-sm text-stone-600">
                      One sentence is enough. It goes straight into the Arena.
                    </p>
                  </div>
                  <Link href="/submit/quick?from=result" className={`${primaryClass} shrink-0`}>
                    Pitch your idea
                  </Link>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-serif text-xl leading-snug font-medium text-stone-900 sm:text-2xl">
                    Claude, GPT, or Gemini: who thinks like you?
                  </h2>
                  <span className="type-data text-sm text-stone-700">
                    {alignment.comparedCount}/{alignment.threshold}
                  </span>
                </div>
                <p className="mt-2 max-w-prose text-sm text-stone-600">
                  {alignment.remaining} more {alignment.remaining === 1 ? "vote" : "votes"} to see
                  which of Claude, GPT, Gemini, Grok, Kimi and MAI agrees with you most.
                </p>
                <progress
                  aria-label="Votes toward your model comparison"
                  value={alignment.comparedCount}
                  max={Math.max(1, alignment.threshold)}
                  className="mt-4 h-2 w-full overflow-hidden rounded-full accent-stone-800 [&::-webkit-progress-bar]:bg-stone-100 [&::-webkit-progress-value]:bg-stone-800"
                />
              </>
            )}
            <p className="mt-5 max-w-prose border-t border-stone-200 pt-4 text-xs leading-relaxed text-stone-600">
              {disclaimer}
              {alignment.expiresAt && (
                <>
                  {" "}
                  Available until{" "}
                  <time dateTime={expiryDate(alignment.expiresAt).toISOString()}>
                    {expiryDate(alignment.expiresAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      timeZone: "UTC",
                    })}
                  </time>
                  .
                </>
              )}
            </p>
          </>
        )
      )}
    </section>
  );
}
