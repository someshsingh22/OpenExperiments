"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useAuth } from "./auth-provider";
import { getArenaAlignment } from "@/lib/api";
import type { ArenaAlignment, LlmFamilyResult } from "@/lib/llm-alignment";

/** Lab that ships each judged model family, shown next to its mark. */
export const LAB_NAMES: Record<string, string> = {
  claude: "Anthropic",
  gpt: "OpenAI",
  gemini: "Google DeepMind",
  grok: "xAI",
  kimi: "Moonshot AI",
  mai: "Microsoft AI",
};
export const LAB_ORDER = ["claude", "gpt", "gemini", "grok", "kimi", "mai"];

export const profileLinkClass =
  "inline-flex min-h-11 items-center gap-1.5 rounded-md text-sm font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-4 transition-colors hover:text-indigo-900 hover:decoration-indigo-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";

export function ProfileArrow() {
  return <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />;
}

// Lab marks: @lobehub/icons-static-svg 1.107.0 (MIT, © LobeHub).
function GeminiMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const path =
    "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z";
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path d={path} fill="#3186FF" />
      <path d={path} fill={`url(#${id}-0)`} />
      <path d={path} fill={`url(#${id}-1)`} />
      <path d={path} fill={`url(#${id}-2)`} />
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${id}-0`}
          x1="7"
          x2="11"
          y1="15.5"
          y2="12"
        >
          <stop stopColor="#08B962" />
          <stop offset="1" stopColor="#08B962" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${id}-1`}
          x1="8"
          x2="11.5"
          y1="5.5"
          y2="11"
        >
          <stop stopColor="#F94543" />
          <stop offset="1" stopColor="#F94543" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${id}-2`}
          x1="3.5"
          x2="17.5"
          y1="13.5"
          y2="12"
        >
          <stop stopColor="#FABC12" />
          <stop offset=".46" stopColor="#FABC12" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function LabMark({ family, className = "h-4 w-4" }: { family: string; className?: string }) {
  const svg = { viewBox: "0 0 24 24", className, "aria-hidden": true, focusable: false } as const;
  switch (family) {
    case "claude":
      return (
        <svg {...svg}>
          <path
            fill="#D97757"
            d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
          />
        </svg>
      );
    case "gpt":
      return (
        <svg {...svg} fill="currentColor" fillRule="evenodd">
          <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
        </svg>
      );
    case "gemini":
      return <GeminiMark className={className} />;
    case "grok":
      return (
        <svg {...svg} fill="currentColor" fillRule="evenodd">
          <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
        </svg>
      );
    case "kimi":
      return (
        <svg {...svg}>
          <path
            fill="#1783FF"
            d="M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z"
          />
          <path
            fill="currentColor"
            d="M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z"
          />
        </svg>
      );
    case "mai":
      return (
        <svg {...svg}>
          <path fill="#F25022" d="M11.49 2H2v9.492h9.492V2h-.002z" />
          <path fill="#7FBA00" d="M22 2h-9.492v9.492H22V2z" />
          <path fill="#00A4EF" d="M11.49 12.508H2V22h9.492v-9.492h-.002z" />
          <path fill="#FFB900" d="M22 12.508h-9.492V22H22v-9.492z" />
        </svg>
      );
    default:
      return (
        <svg {...svg}>
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      );
  }
}

/** A lab mark on a white disc; `top` rings it in the accent for the closest model. */
export function LabToken({
  family,
  size = "md",
  top = false,
}: {
  family: string;
  size?: "sm" | "md";
  top?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-grid flex-none place-items-center rounded-full bg-white text-stone-900 ${
        size === "sm" ? "h-6 w-6" : "h-8 w-8"
      } ${
        top
          ? "shadow-[0_4px_10px_-2px_rgb(79_70_229/0.35)] ring-2 ring-indigo-600"
          : "shadow-[0_1px_2px_rgb(28_25_23/0.08)] ring-1 ring-stone-300"
      }`}
    >
      <LabMark
        family={family}
        className={size === "sm" ? "h-3.5 w-3.5" : "h-[1.125rem] w-[1.125rem]"}
      />
    </span>
  );
}

export type RankedFamily = LlmFamilyResult & { rank: number; top: boolean };

/** Most matches first; tied families share a rank (1, 1, 3). */
export function rankFamilies(alignment: ArenaAlignment): RankedFamily[] {
  const sorted = [...alignment.families].sort((a, b) => b.matches - a.matches);
  return sorted.map((family) => ({
    ...family,
    rank: sorted.findIndex((other) => other.matches === family.matches) + 1,
    top: alignment.closest.includes(family.family),
  }));
}

export function percent(value: number | null) {
  return value === null ? "—" : `${Math.round(value)}%`;
}

export function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function alignmentExpired(alignment: ArenaAlignment) {
  if (!alignment.expiresAt) return false;
  const ms = alignment.expiresAt < 1e12 ? alignment.expiresAt * 1000 : alignment.expiresAt;
  return ms <= Date.now();
}

const revealedInMemory = new Set<string>();

/** True the first time this account sees its unlocked result for a campaign. */
function claimReveal(campaignId: string, userId: string) {
  const key = `oe:research-taste-revealed:${campaignId}:${userId}`;
  try {
    if (window.localStorage.getItem(key) !== null) return false;
    window.localStorage.setItem(key, "1");
    return true;
  } catch {
    if (revealedInMemory.has(key)) return false;
    revealedInMemory.add(key);
    return true;
  }
}

/**
 * The signed-in account's alignment, refetched whenever `refreshKey` changes.
 * With `trackReveal`, `revealing` is true only for the response that first
 * shows an unlocked result, until the next refresh.
 */
export function useArenaAlignment(refreshKey = 0, { trackReveal = false } = {}) {
  const { user, loading } = useAuth();
  const userId = user?.id;
  const generation = useRef(0);
  const [result, setResult] = useState<{
    userId: string | undefined;
    data: ArenaAlignment;
    key: number;
    reveal: boolean;
  } | null>(null);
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
          if (controller.signal.aborted || request !== generation.current) return;
          const reveal =
            trackReveal &&
            data.unlocked &&
            !!userId &&
            !!data.campaignId &&
            claimReveal(data.campaignId, userId);
          setResult({ userId, data, key: refreshKey, reveal });
        })
        .catch(() => {
          if (!controller.signal.aborted && request === generation.current) setError(true);
        });
    }
    return () => {
      controller.abort();
    };
  }, [userId, loading, refreshKey, retry, trackReveal]);
  const current = result?.userId === userId ? result : null;
  return {
    userId,
    alignment: current?.data ?? null,
    revealing: !!current?.reveal && current.key === refreshKey,
    error,
    retry: () => setRetry((value) => value + 1),
  };
}

const retryClass =
  "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-stone-800 underline underline-offset-4 hover:text-stone-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";

export function AlignmentError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-stone-600">
      <p>Your model comparison is unavailable right now. Your votes still count.</p>
      <button type="button" onClick={onRetry} className={retryClass}>
        Retry comparison
      </button>
    </div>
  );
}

/** Every family, best match first, with its exact model, effort and agreement. */
export function TasteLedger({ alignment }: { alignment: ArenaAlignment }) {
  return (
    <ol className="divide-y divide-stone-100 border-t border-stone-100">
      {rankFamilies(alignment).map((family) => (
        <li
          key={family.family}
          className={`grid grid-cols-[1rem_2rem_minmax(0,1fr)_3.25rem] items-center gap-3 px-4 py-3 sm:grid-cols-[1.25rem_2rem_minmax(0,15rem)_1fr_4rem] sm:px-6 ${
            family.top ? "bg-indigo-50/60" : ""
          }`}
        >
          <span className="type-data text-xs text-stone-600">
            <span className="sr-only">Rank </span>
            {family.rank}
          </span>
          <LabToken family={family.family} top={family.top} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-stone-900">
              {family.label}
              {LAB_NAMES[family.family] && (
                <span className="font-normal text-stone-600"> {LAB_NAMES[family.family]}</span>
              )}
            </span>
            <span className="type-data block truncate text-xs text-stone-600">
              {family.model} · {family.effort} effort
            </span>
          </span>
          <span
            aria-hidden="true"
            className="relative hidden h-2 rounded-full bg-stone-100 sm:block"
          >
            <span
              className={`absolute inset-y-0 left-0 rounded-full ${
                family.top ? "bg-indigo-600" : "bg-stone-500"
              }`}
              style={{ width: `${Math.min(100, Math.max(0, family.agreement ?? 0))}%` }}
            />
          </span>
          <span
            className={`type-data text-right text-sm ${
              family.top ? "font-medium text-indigo-700" : "text-stone-800"
            }`}
          >
            {percent(family.agreement)}
            <span className="block text-xs font-normal text-stone-600">
              {family.matches}/{family.compared}
              <span className="sr-only"> matchups agreed</span>
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Owner-only profile card: the always-current research taste ranking. The
 * Arena links here (`#research-taste`) once the result has been revealed.
 */
export function ResearchTasteCard() {
  const { alignment, error, retry } = useArenaAlignment();
  const section = useRef<HTMLElement>(null);
  const visible = !!alignment?.active && !alignmentExpired(alignment);
  useEffect(() => {
    if (visible && window.location.hash === "#research-taste") {
      section.current?.scrollIntoView({ block: "start" });
    }
  }, [visible]);

  if (error) {
    return (
      <section
        id="research-taste"
        className="mb-8 scroll-mt-20 rounded-lg border border-stone-200 bg-white px-5 py-3"
      >
        <AlignmentError onRetry={retry} />
      </section>
    );
  }
  if (!alignment || !visible) return null;

  return (
    <section
      ref={section}
      id="research-taste"
      aria-labelledby="research-taste-title"
      className="mb-8 scroll-mt-20 overflow-hidden rounded-lg border border-stone-200 bg-white"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-5 sm:px-6 sm:pt-6">
        <h2 id="research-taste-title" className="font-serif text-2xl font-medium text-stone-900">
          Research taste
        </h2>
        {alignment.unlocked && (
          <span className="type-data text-xs text-stone-600">
            {alignment.comparedCount} shared votes · updates as you vote
          </span>
        )}
      </div>
      {alignment.unlocked ? (
        <>
          <p className="mt-1 max-w-prose px-4 text-sm text-stone-600 sm:px-6">
            How often each model picked what you picked on the matchups you both judged, including
            &ldquo;Both equally&rdquo; and &ldquo;Neither&rdquo;.
          </p>
          <div className="mt-5">
            <TasteLedger alignment={alignment} />
          </div>
        </>
      ) : (
        <div className="px-4 pb-5 sm:px-6 sm:pb-6">
          <p className="mt-1 max-w-prose text-sm text-stone-600">
            Vote on {alignment.remaining} more {alignment.remaining === 1 ? "matchup" : "matchups"}{" "}
            in the Arena to see which of Claude, GPT, Gemini, Grok, Kimi and MAI shares your
            research taste.
          </p>
          <div
            role="progressbar"
            aria-label="Votes toward your model comparison"
            aria-valuemin={0}
            aria-valuemax={alignment.threshold}
            aria-valuenow={alignment.comparedCount}
            className="mt-4 h-1 overflow-hidden rounded-full bg-stone-100"
          >
            <div
              className="h-full bg-indigo-600"
              style={{
                width: `${(100 * alignment.comparedCount) / Math.max(1, alignment.threshold)}%`,
              }}
            />
          </div>
          <Link href="/arena" className={`${profileLinkClass} mt-2`}>
            Vote in the Arena
            <ProfileArrow />
          </Link>
        </div>
      )}
    </section>
  );
}
