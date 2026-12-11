"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useAuth } from "./auth-provider";
import { FAST_TRACK_HEADLINE, FAST_TRACK_PATH } from "@/lib/event";
import type { ArenaAlignment } from "@/lib/llm-alignment";
import {
  AlignmentError,
  LAB_ORDER,
  LabMark,
  LabToken,
  ProfileArrow,
  alignmentExpired,
  joinNames,
  percent,
  profileLinkClass,
  rankFamilies,
  useArenaAlignment,
} from "./research-taste";

const shellClass = "mb-6 rounded-lg border bg-white";
const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";

function Progress({ alignment }: { alignment: ArenaAlignment }) {
  const { comparedCount, threshold, remaining } = alignment;
  return (
    <section
      aria-labelledby="taste-progress-title"
      className={`${shellClass} overflow-hidden border-stone-200`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
        <p id="taste-progress-title" className="text-sm text-stone-700">
          Claude, GPT, Gemini, Grok, Kimi or MAI:{" "}
          <span className="font-medium text-stone-900">who shares your research taste?</span>{" "}
          <span className="text-stone-600">
            {remaining} more {remaining === 1 ? "vote" : "votes"} to find out.
          </span>
        </p>
        <span className="flex items-center gap-3">
          <span aria-hidden="true" className="flex items-center gap-2.5 text-stone-900">
            {LAB_ORDER.map((family) => (
              <span key={family} className="opacity-40 grayscale">
                <LabMark family={family} />
              </span>
            ))}
          </span>
          <span className="type-data text-sm text-indigo-700">
            {comparedCount}/{threshold}
          </span>
        </span>
      </div>
      <div
        role="progressbar"
        aria-labelledby="taste-progress-title"
        aria-valuemin={0}
        aria-valuemax={threshold}
        aria-valuenow={comparedCount}
        className="h-1 bg-stone-100"
      >
        <div
          className="h-full bg-indigo-600 transition-[width] duration-500 ease-out motion-reduce:transition-none"
          style={{ width: `${(100 * comparedCount) / Math.max(1, threshold)}%` }}
        />
      </div>
    </section>
  );
}

function Reveal({ alignment, profileHref }: { alignment: ArenaAlignment; profileHref: string }) {
  const ranked = rankFamilies(alignment);
  const closest = ranked.filter((family) => family.top);
  const lead = closest[0];
  const matched = !!lead && lead.matches > 0;
  return (
    <section
      aria-labelledby="taste-reveal-title"
      className={`${shellClass} border-indigo-200 px-4 py-4 sm:px-5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2
            id="taste-reveal-title"
            className="font-serif text-lg leading-snug font-medium text-balance text-stone-900 sm:text-xl"
          >
            {matched ? (
              <>
                <span className="mr-2 inline-flex -space-x-1 align-middle">
                  {closest.map((family) => (
                    <LabToken key={family.family} family={family.family} top />
                  ))}
                </span>
                Your research taste matches {joinNames(closest.map((family) => family.label))}{" "}
                <span className="type-data ml-1 text-base font-normal whitespace-nowrap text-indigo-700">
                  {percent(lead.agreement)}
                </span>
              </>
            ) : (
              "No model has matched your picks yet."
            )}
          </h2>
          {matched && (
            <p className="type-data mt-1 text-xs text-stone-600">
              {closest.map((family) => `${family.model} · ${family.effort} effort`).join(" / ")}
              {" · "}agreed on {lead.matches} of {lead.compared}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5">
          <Link href={profileHref} className={profileLinkClass}>
            Open your taste profile
            <ProfileArrow />
          </Link>
          <Link
            href="/submit/quick?from=result"
            className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-stone-700 underline decoration-stone-300 underline-offset-4 hover:text-stone-950 hover:decoration-stone-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            Pitch your idea
          </Link>
        </div>
      </div>
      <ul
        aria-label="Agreement with each model"
        className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
      >
        {ranked.map((family) => (
          <li
            key={family.family}
            title={`${family.model} · ${family.effort} effort`}
            className={`inline-flex flex-none items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1.5 text-xs ${
              family.top
                ? "border-indigo-300 bg-indigo-50 text-indigo-950"
                : "border-stone-200 bg-white text-stone-700"
            }`}
          >
            <LabMark family={family.family} />
            <span className="font-medium">{family.label}</span>
            <span className="type-data">{percent(family.agreement)}</span>
            <span className="sr-only"> agreement</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProfileLink({
  alignment,
  profileHref,
}: {
  alignment: ArenaAlignment;
  profileHref: string;
}) {
  return (
    <section
      aria-label="Your research taste"
      className={`${shellClass} flex flex-wrap items-center justify-between gap-x-6 border-stone-200 py-1.5 pr-3 pl-5`}
    >
      <p className="flex items-center gap-2.5 text-sm text-stone-700">
        <span className="flex -space-x-1">
          {rankFamilies(alignment)
            .slice(0, 3)
            .map((family) => (
              <LabToken key={family.family} family={family.family} size="sm" />
            ))}
        </span>
        Your ranking updates as you vote.
      </p>
      <Link href={profileHref} className={profileLinkClass}>
        View your up-to-date research taste alignment
        <ProfileArrow />
      </Link>
    </section>
  );
}

function SignIn({ threshold }: { threshold: number }) {
  const { setShowAuthModal } = useAuth();
  return (
    <section
      aria-labelledby="taste-signin-title"
      className={`${shellClass} flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-stone-200 px-5 py-3`}
    >
      <div className="max-w-prose min-w-0">
        <h2
          id="taste-signin-title"
          className="font-serif text-lg leading-snug font-medium text-stone-900"
        >
          {FAST_TRACK_HEADLINE}
        </h2>
        <p className="mt-0.5 text-sm text-stone-600">
          Sign in or scan your NeurIPS badge, then vote on {threshold} matchups to find out.
          Anonymous votes still count toward the rankings.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          href={FAST_TRACK_PATH}
          className={`${buttonClass} bg-indigo-600 text-white transition-colors hover:bg-indigo-700`}
        >
          Scan your badge
        </Link>
        <button
          type="button"
          onClick={() => setShowAuthModal(true)}
          className={`${buttonClass} border border-stone-300 text-stone-800 hover:border-stone-500`}
        >
          Sign in with Google
        </button>
      </div>
    </section>
  );
}

/**
 * Arena slot for the NeurIPS fast track: compact progress toward the threshold,
 * a one-time reveal when the result unlocks, then a link to the always-current
 * ranking on the voter's profile (`#research-taste`).
 */
export function ArenaAlignmentReward({ refreshKey }: { refreshKey: number }) {
  const { userId, alignment, revealing, error, retry } = useArenaAlignment(refreshKey, {
    trackReveal: true,
  });
  const profileHref = userId ? `/profile/${userId}#research-taste` : "/arena";
  let content: ReactNode = null;
  if (error) {
    content = (
      <section className={`${shellClass} border-stone-200 px-5 py-1.5`}>
        <AlignmentError onRetry={retry} />
      </section>
    );
  } else if (alignment?.active && !alignmentExpired(alignment)) {
    content = alignment.requiresSignIn ? (
      <SignIn threshold={alignment.threshold} />
    ) : !alignment.unlocked ? (
      <Progress alignment={alignment} />
    ) : revealing ? (
      <Reveal alignment={alignment} profileHref={profileHref} />
    ) : (
      <ProfileLink alignment={alignment} profileHref={profileHref} />
    );
  }
  // A persistent live region so progress and the reveal are announced.
  return <div aria-live="polite">{content}</div>;
}
