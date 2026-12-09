"use client";

import { Suspense, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check } from "lucide-react";
import { getProblemStatements, submitHypothesis } from "@/lib/api";
import { validateQuickHypothesis } from "@/lib/hypothesis-submission";
import { useAuth } from "@/components/auth-provider";
import { draftStatusText, useFormDraft } from "@/lib/use-form-draft";
import { FAST_TRACK_PATH } from "@/lib/event";
import { topicLabel } from "@/lib/topics";
import { useTopics } from "@/lib/use-topics";
import type { ProblemStatement } from "@/lib/types";

const DRAFT_KEY = "submit:quick:v1";
const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
const primaryClass = `inline-flex min-h-11 items-center justify-center rounded-md bg-stone-900 px-5 text-sm font-medium text-white transition-colors hover:bg-stone-700 disabled:opacity-50 ${focusRing}`;
const secondaryClass = `inline-flex min-h-11 items-center justify-center rounded-md border border-stone-300 bg-white px-5 text-sm font-medium text-stone-800 hover:border-stone-500 ${focusRing}`;

function QuickSubmitForm() {
  const params = useSearchParams();
  const { user, loading: authLoading, setShowAuthModal } = useAuth();
  const { topics } = useTopics();
  const prefilledQuestion = params.get("question") ?? "";
  const prefilledDomains = (params.get("domains") ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);
  const from = params.get("from");

  const [catalog, setCatalog] = useState<ProblemStatement[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [question, setQuestion] = useState(prefilledQuestion);
  const [picking, setPicking] = useState(!prefilledQuestion);
  const [statement, setStatement] = useState("");
  const [rationale, setRationale] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const inFlight = useRef(false);
  const statementId = useId();
  const rationaleId = useId();

  const { status: draftStatus, clear: clearDraft } = useFormDraft({
    key: DRAFT_KEY,
    values: { statement, rationale, question },
    isEmpty: !statement.trim() && !rationale.trim(),
    restore: !prefilledQuestion,
    onRestore: (draft) => {
      if (typeof draft.statement === "string") setStatement(draft.statement);
      if (typeof draft.rationale === "string") setRationale(draft.rationale);
      if (typeof draft.question === "string" && draft.question) {
        setQuestion(draft.question);
        setPicking(false);
      }
    },
  });

  useEffect(() => {
    const controller = new AbortController();
    getProblemStatements(undefined, { signal: controller.signal })
      .then((res) => setCatalog(res.data))
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setCatalogError(err instanceof Error ? err.message : "Could not load questions");
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });
    return () => controller.abort();
  }, []);

  const selected = catalog.find((ps) => ps.question === question);
  const domains =
    question === prefilledQuestion && prefilledDomains.length > 0
      ? prefilledDomains
      : selected
        ? [selected.domain]
        : [];

  if (submittedId) {
    return (
      <div className="rounded-lg border border-stone-300 bg-white p-6 sm:p-8">
        <Check aria-hidden="true" className="h-6 w-6 text-stone-900" />
        <h1 className="mt-3 font-serif text-2xl font-medium text-stone-900">
          Your idea is in the Arena.
        </h1>
        <p className="mt-2 max-w-prose text-sm text-stone-600">
          Other researchers will now vote on it against ideas for the same question. Ideas that rank
          highly are tested against real data.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/arena" className={primaryClass}>
            Keep voting
          </Link>
          <Link href={`/hypothesis/${submittedId}`} className={secondaryClass}>
            See your idea
          </Link>
          <button
            type="button"
            onClick={() => {
              setSubmittedId(null);
              setStatement("");
              setRationale("");
            }}
            className={secondaryClass}
          >
            Pitch another
          </button>
        </div>
      </div>
    );
  }

  const signedOut = !authLoading && !user;

  return (
    <>
      <h1 className="font-serif text-3xl leading-tight font-medium text-balance text-stone-900 sm:text-4xl">
        {from === "arena" ? "What would you test instead?" : "Pitch your own idea"}
      </h1>
      <p className="mt-3 max-w-prose text-base text-stone-600">
        One or two sentences is enough. It goes live in the Arena right away, where other
        researchers vote on it.
      </p>

      {signedOut && (
        <div className="mt-6 flex flex-col gap-3 rounded-lg border border-stone-300 bg-stone-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-stone-700">
            Scan your NeurIPS badge or sign in so your idea is credited to you.
          </p>
          <div className="flex shrink-0 gap-2">
            <Link href={FAST_TRACK_PATH} className={primaryClass}>
              Scan badge
            </Link>
            <button type="button" onClick={() => setShowAuthModal(true)} className={secondaryClass}>
              Sign in
            </button>
          </div>
        </div>
      )}

      <form
        className="mt-8 space-y-7"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (inFlight.current || authLoading) return;
          if (!user) {
            setShowAuthModal(true);
            return;
          }
          const found = validateQuickHypothesis({
            statement,
            rationale,
            problemStatement: question,
          });
          if (!found.problemStatement && domains.length === 0)
            found.problemStatement = "Choose the question it answers";
          setErrors(found);
          setSubmitError("");
          if (Object.keys(found).length > 0) return;
          inFlight.current = true;
          setSubmitting(true);
          try {
            const res = await submitHypothesis({
              statement,
              rationale,
              problemStatement: question,
              domains,
              source: "human",
              quick: true,
            });
            clearDraft();
            setSubmittedId(res.data.id);
          } catch (err) {
            setSubmitError(err instanceof Error ? err.message : "Submission failed");
          } finally {
            inFlight.current = false;
            setSubmitting(false);
          }
        }}
      >
        <fieldset>
          <legend className="text-sm font-semibold text-stone-800">Question it answers</legend>
          {!picking && question ? (
            <div className="mt-2 flex flex-col gap-2 rounded-lg border border-stone-200 bg-white p-4 sm:flex-row sm:items-start sm:justify-between">
              <p className="font-serif text-lg leading-snug text-stone-900">{question}</p>
              <button
                type="button"
                onClick={() => setPicking(true)}
                className={`min-h-11 shrink-0 self-start rounded-md px-2 text-sm font-medium text-stone-700 underline underline-offset-4 hover:text-stone-950 ${focusRing}`}
              >
                Change
              </button>
            </div>
          ) : catalogLoading ? (
            <p role="status" className="mt-2 text-sm text-stone-600">
              Loading questions…
            </p>
          ) : catalogError ? (
            <p role="alert" className="mt-2 text-sm text-red-700">
              Could not load questions: {catalogError}. Reload to try again.
            </p>
          ) : (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {catalog.map((ps) => {
                const active = ps.question === question;
                return (
                  <button
                    key={ps.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setQuestion(ps.question);
                      setPicking(false);
                      setErrors((prev) => {
                        const next = { ...prev };
                        delete next.problemStatement;
                        return next;
                      });
                    }}
                    className={`flex min-h-16 flex-col items-start gap-1 rounded-lg border px-4 py-3 text-left transition-colors ${focusRing} ${
                      active
                        ? "border-indigo-600 bg-indigo-50"
                        : "border-stone-200 bg-white hover:border-stone-400"
                    }`}
                  >
                    <span className="text-xs font-medium text-stone-600">
                      {topicLabel(ps.domain, topics)}
                    </span>
                    <span className="text-sm leading-snug text-stone-900">{ps.question}</span>
                  </button>
                );
              })}
            </div>
          )}
          {errors.problemStatement && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {errors.problemStatement}
            </p>
          )}
        </fieldset>

        <div>
          <label htmlFor={statementId} className="text-sm font-semibold text-stone-800">
            Your hypothesis
          </label>
          <textarea
            id={statementId}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="e.g. Headlines phrased as a question get more clicks than the same claim stated flatly."
            aria-invalid={!!errors.statement}
            aria-describedby={errors.statement ? `${statementId}-error` : undefined}
            className={`mt-2 w-full rounded-lg border border-stone-300 bg-white px-4 py-3 font-serif text-lg leading-snug text-stone-900 placeholder:text-stone-500 ${focusRing}`}
          />
          {errors.statement && (
            <p id={`${statementId}-error`} role="alert" className="mt-1 text-sm text-red-700">
              {errors.statement}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={rationaleId} className="text-sm font-semibold text-stone-800">
            Why you think so <span className="font-normal text-stone-600">(optional)</span>
          </label>
          <textarea
            id={rationaleId}
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            rows={2}
            maxLength={5000}
            aria-invalid={!!errors.rationale}
            aria-describedby={errors.rationale ? `${rationaleId}-error` : undefined}
            className={`mt-2 w-full rounded-lg border border-stone-300 bg-white px-4 py-3 text-sm text-stone-900 ${focusRing}`}
          />
          {errors.rationale && (
            <p id={`${rationaleId}-error`} role="alert" className="mt-1 text-sm text-red-700">
              {errors.rationale}
            </p>
          )}
        </div>

        {submitError && (
          <p role="alert" className="text-sm text-red-700">
            {submitError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-4 border-t border-stone-200 pt-6">
          <button type="submit" disabled={submitting || authLoading} className={primaryClass}>
            {submitting ? "Submitting…" : signedOut ? "Sign in and submit" : "Submit to the Arena"}
          </button>
          <Link
            href="/submit"
            className={`text-sm text-stone-700 underline underline-offset-4 hover:text-stone-950 ${focusRing}`}
          >
            Use the full form instead
          </Link>
          {draftStatusText(draftStatus) && (
            <span role="status" className="text-xs text-stone-600 sm:ml-auto">
              {draftStatusText(draftStatus)}
            </span>
          )}
        </div>
        <p className="text-xs text-stone-600">
          Submissions are public. See our{" "}
          <Link href="/terms" className="underline underline-offset-2">
            terms
          </Link>
          .
        </p>
      </form>
    </>
  );
}

export default function QuickSubmitPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <Suspense fallback={null}>
        <QuickSubmitForm />
      </Suspense>
    </div>
  );
}
