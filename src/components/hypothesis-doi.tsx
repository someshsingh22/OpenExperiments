"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { formatDate } from "@/lib/format";
import type { HypothesisDoiPending, HypothesisDoiStatus, HypothesisDoiVersion } from "@/lib/types";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const POLL_MS = 4000;

interface HypothesisDoiProps {
  hypothesisId: string;
  revealed: boolean;
  isAnonymous: boolean;
  onLatestChange: (latest: HypothesisDoiVersion | null) => void;
}

function DoiLink({ doi }: { doi: string }) {
  return (
    <a
      href={`https://doi.org/${doi}`}
      target="_blank"
      rel="noopener noreferrer"
      className="font-mono break-all text-stone-800 underline decoration-stone-400 underline-offset-2 hover:decoration-stone-800"
    >
      {doi}
    </a>
  );
}

export function HypothesisDoi({
  hypothesisId,
  revealed,
  isAnonymous,
  onLatestChange,
}: HypothesisDoiProps) {
  const { user } = useAuth();
  const [status, setStatus] = useState<HypothesisDoiStatus | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const closeDialog = useCallback(() => setDialogOpen(false), []);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/hypotheses/${hypothesisId}/doi`, { cache: "no-store" });
      if (!res.ok) return;
      const { data } = (await res.json()) as { data: HypothesisDoiStatus };
      setStatus(data);
    } catch {
      // Leave the last known state; the next poll or reload will retry.
    }
  }, [hypothesisId]);

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  const latest = status?.versions[0] ?? null;
  useEffect(() => {
    onLatestChange(latest);
  }, [latest, onLatestChange]);

  const pendingState = status?.pending?.status;
  useEffect(() => {
    if (pendingState !== "pending") return;
    const timer = setTimeout(() => void load(), POLL_MS);
    return () => clearTimeout(timer);
  }, [pendingState, status, load]);

  async function register(): Promise<boolean> {
    setRequestError("");
    setSubmitting(true);
    try {
      const res = await fetch(`/api/hypotheses/${hypothesisId}/doi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consent: true }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { pending: HypothesisDoiPending | null };
        error?: string;
      };
      if (!res.ok) {
        setRequestError(body.error || "Could not start DOI registration. Please try again.");
        return false;
      }
      setStatus((prev) => (prev ? { ...prev, pending: body.data?.pending ?? prev.pending } : prev));
      void load();
      return true;
    } catch {
      setRequestError("Network error. Please try again.");
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  if (!status) return null;
  const { versions, pending, canRegister } = status;
  if (versions.length === 0 && !pending && !canRegister) return null;

  const earlier = versions.slice(1);

  return (
    <div className="w-full">
      <span className="mb-2 block text-xs font-semibold tracking-wider text-stone-600 uppercase">
        DOI
      </span>

      {latest && (
        <div className="rounded-lg border border-stone-200 bg-white p-4 text-sm text-stone-700">
          <p>
            <DoiLink doi={latest.citation.doi} />
          </p>
          <p className="mt-1 text-xs text-stone-600">
            Version {latest.citation.version} · archived on Zenodo{" "}
            <time dateTime={latest.citation.publishedAt}>
              {formatDate(latest.citation.publishedAt)}
            </time>
            {latest.recordUrl && (
              <>
                {" · "}
                <a
                  href={latest.recordUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2 hover:text-stone-800"
                >
                  View record
                </a>
              </>
            )}
          </p>
          {latest.conceptDoi && versions.length > 1 && (
            <p className="mt-1 text-xs text-stone-600">
              Cite all versions: <DoiLink doi={latest.conceptDoi} />
            </p>
          )}
          {earlier.length > 0 && (
            <details className="mt-2 text-xs text-stone-600">
              <summary className="cursor-pointer">Earlier versions ({earlier.length})</summary>
              <ul className="mt-1 space-y-1">
                {earlier.map((v) => (
                  <li key={v.citation.doi}>
                    Version {v.citation.version},{" "}
                    <time dateTime={v.citation.publishedAt}>
                      {formatDate(v.citation.publishedAt)}
                    </time>
                    : <DoiLink doi={v.citation.doi} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {pending?.status === "pending" && (
        <p role="status" className="mt-2 text-sm text-stone-700">
          Registering version {pending.version} with Zenodo…
          {pending.reservedDoi && (
            <>
              {" "}
              Reserved DOI <span className="font-mono">{pending.reservedDoi}</span> (active once
              published).
            </>
          )}
        </p>
      )}

      {pending?.status === "failed" && (
        <div role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
          <p className="font-medium text-red-800">
            Registration of version {pending.version} failed.
          </p>
          {pending.lastError && <p className="mt-1 text-red-800">{pending.lastError}</p>}
          <button
            type="button"
            onClick={() => void register()}
            disabled={submitting}
            className="mt-2 inline-flex min-h-11 items-center rounded-md border border-stone-300 bg-white px-4 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-60"
          >
            {submitting ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}

      {requestError && !dialogOpen && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {requestError}
        </p>
      )}

      {canRegister && !pending && (
        <button
          type="button"
          onClick={() => {
            setRequestError("");
            setDialogOpen(true);
          }}
          className="mt-2 inline-flex min-h-11 items-center rounded-md border border-stone-300 bg-white px-4 text-sm font-medium text-stone-800 hover:bg-stone-50"
        >
          {latest ? "Publish new version" : "Get a DOI"}
        </button>
      )}

      {dialogOpen && (
        <DoiConsentDialog
          nextVersion={(latest?.citation.version ?? 0) + 1}
          revealed={revealed}
          isAnonymous={isAnonymous}
          submitting={submitting}
          error={requestError}
          onClose={closeDialog}
          onConfirm={async () => {
            if (await register()) setDialogOpen(false);
          }}
        />
      )}
    </div>
  );
}

interface DoiConsentDialogProps {
  nextVersion: number;
  revealed: boolean;
  isAnonymous: boolean;
  submitting: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

function DoiConsentDialog({
  nextVersion,
  revealed,
  isAnonymous,
  submitting,
  error,
  onClose,
  onConfirm,
}: DoiConsentDialogProps) {
  const [agreed, setAgreed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const descriptionId = `${idPrefix}-description`;
  const errorId = `${idPrefix}-error`;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!dialogRef.current.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus();
    };
  }, [onClose]);

  const credit = isAnonymous
    ? "Anonymous"
    : revealed
      ? "your profile name, ORCID iD and affiliation"
      : "“OpenExperiments Contributor”, because this hypothesis is still under blind evaluation";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="relative mx-4 max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-stone-200 bg-white p-6 shadow-2xl"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close DOI dialog"
          className="absolute top-3 right-3 inline-flex h-11 w-11 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-stone-800"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <h2 id={titleId} className="pr-10 text-lg font-semibold text-stone-900">
          {nextVersion === 1 ? "Register a DOI" : `Publish version ${nextVersion}`}
        </h2>
        <div id={descriptionId} className="mt-3 space-y-3 text-sm text-stone-700">
          <p>
            A snapshot of this hypothesis will be archived on Zenodo (CERN) and given a permanent
            DOI through DataCite.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Included: statement, rationale, problem statement, domains and references
              {revealed ? ", plus experiments and evaluation results" : ""}.
            </li>
            <li>Credited to {credit}.</li>
            <li>Published under the Creative Commons Attribution 4.0 (CC BY 4.0) licence.</li>
            <li>
              The record is permanent and cannot be deleted. Later changes need a new version; the
              earlier DOI keeps resolving.
            </li>
          </ul>
          {!revealed && !isAnonymous && (
            <p>Once results are revealed, you can publish a new version credited to you.</p>
          )}
        </div>
        <label className="mt-4 flex items-start gap-3 text-sm text-stone-800">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-stone-400"
          />
          <span>I am the author and agree to publish this snapshot under CC BY 4.0.</span>
        </label>
        {error && (
          <p id={errorId} role="alert" className="mt-3 text-sm text-red-800">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center rounded-md border border-stone-300 bg-white px-4 text-sm font-medium text-stone-800 hover:bg-stone-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!agreed || submitting}
            aria-describedby={error ? errorId : undefined}
            onClick={() => void onConfirm()}
            className="inline-flex min-h-11 items-center rounded-md bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-60"
          >
            {submitting ? "Submitting…" : "Publish"}
          </button>
        </div>
      </div>
    </div>
  );
}
