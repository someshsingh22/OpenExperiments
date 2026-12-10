"use client";

import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import {
  Brain,
  Cpu,
  Calendar,
  ExternalLink,
  MessageSquare,
  FlaskConical,
  TrendingUp,
  Lock,
  ArrowRight,
  Share2,
  Copy,
  Twitter,
  Linkedin,
  Plus,
  Link2,
  FileText,
} from "lucide-react";
import Link from "next/link";
import { addCitation, postComment } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { EvidenceBadge } from "@/components/evidence-badge";
import { DomainTag } from "@/components/domain-tag";
import { HypothesisCard } from "@/components/hypothesis-card";
import { HypothesisDoi } from "@/components/hypothesis-doi";
import type { Hypothesis, HypothesisDoiVersion, Experiment, Comment, Domain } from "@/lib/types";
import { generateHypothesisBibtex } from "@/lib/citation";
import { indexCommentThreads } from "@/lib/comment-threads";
import { formatDate, formatPValue, sourceByline } from "@/lib/format";
import { HypothesisConstructs } from "@/components/hypothesis-constructs";
import { ResearchPlanText } from "@/components/research-plan-text";
import { AuthorList } from "@/components/author-list";

const EXP_TYPE_LABELS: Record<Experiment["type"], { label: string; cls: string }> = {
  observational: { label: "Observational", cls: "bg-stone-50 text-stone-600 ring-stone-200" },
  survey: { label: "Survey", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  ab_test: { label: "A/B Test", cls: "bg-teal-50 text-teal-700 ring-teal-200" },
  pre_registered: { label: "Pre-registered", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
};

const EXP_STATUS_LABELS: Record<Experiment["status"], { label: string; cls: string }> = {
  running: { label: "Running", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  completed: { label: "Completed", cls: "bg-teal-50 text-teal-700 ring-teal-200" },
  planned: { label: "Planned", cls: "bg-stone-50 text-stone-600 ring-stone-200" },
};

function fmtDate(d: string): string {
  return formatDate(d);
}

const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/;
const URL_PATTERN = /^https?:\/\/.+/;
const CITATION_PATTERN =
  /^(10\.\d{4,9}\/\S+|https?:\/\/(www\.)?arxiv\.org\/(abs|pdf)\/\d{4}\.\d{4,5}(v\d+)?)$/;
const CITATION_FORMAT_MESSAGE =
  "Enter an arXiv link (arxiv.org/abs/2401.01234) or a DOI (10.1234/abc).";
const COMMENT_DOI_FORMAT_MESSAGE = "Enter a DOI such as 10.1234/abc, or a full https:// link.";

function normalizeCitation(value: string): string {
  const trimmed = value.trim();
  return /^(www\.)?arxiv\.org\//i.test(trimmed) ? `https://${trimmed}` : trimmed;
}

function doiUrl(doi: string): string {
  return `https://doi.org/${doi.replace(/^https?:\/\//, "").replace("doi.org/", "")}`;
}

// Drops ?from=arena so shared links show the page unmasked.
function shareUrl(): string {
  return typeof window === "undefined"
    ? ""
    : `${window.location.origin}${window.location.pathname}`;
}

function isRevealed(h: Hypothesis): boolean {
  return h.phase === "completed";
}

interface HypothesisDetailContentProps {
  hypothesis: Hypothesis;
  experiments: Experiment[];
  comments: Comment[];
  related: Hypothesis[];
  /** Live hypothesis opened from the Arena: mask authors and agent. */
  blind?: boolean;
}

export function HypothesisDetailContent({
  hypothesis: initialHypothesis,
  experiments: hExperiments,
  comments: initialComments,
  related,
  blind = false,
}: HypothesisDetailContentProps) {
  const id = initialHypothesis.id;
  const [activeTab, setActiveTab] = useState<"community" | "evidence" | "experiments">("community");
  const [showShare, setShowShare] = useState(false);
  const [copying, setCopying] = useState(false);
  const [arxivLink, setArxivLink] = useState("");
  const [citationError, setCitationError] = useState("");
  const shareRef = useRef<HTMLDivElement>(null);

  const [hypothesis, setHypothesis] = useState(initialHypothesis);
  const [hComments, setComments] = useState(initialComments);
  const { roots, childrenByParent } = useMemo(() => indexCommentThreads(hComments), [hComments]);
  const [commentText, setCommentText] = useState("");
  const [commentDoi, setCommentDoi] = useState("");
  const [commentDoiError, setCommentDoiError] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const { user, setShowAuthModal } = useAuth();
  const [latestDoi, setLatestDoi] = useState<HypothesisDoiVersion | null>(null);
  const handleLatestDoi = useCallback((v: HypothesisDoiVersion | null) => setLatestDoi(v), []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (shareRef.current && !shareRef.current.contains(event.target as Node)) {
        setShowShare(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const revealed = isRevealed(hypothesis);
  const citationInput = { ...hypothesis, blind };
  const completedExp = hExperiments.find((e) => e.status === "completed");
  const abWithUplift = hExperiments.find((e) => e.type === "ab_test" && e.results?.uplift);

  const tabClass = (t: string) =>
    `pb-2.5 text-sm font-medium transition-colors ${
      activeTab === t
        ? "border-b-2 border-stone-800 text-stone-800"
        : "text-stone-600 hover:text-stone-700"
    }`;

  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {/* Header */}
        <header className="mb-8">
          <div className="mb-3">
            <EvidenceBadge status={hypothesis.status} phase={hypothesis.phase} size="lg" />
          </div>
          <h1 className="type-statement mb-4 text-2xl leading-snug text-stone-900 sm:text-3xl">
            {hypothesis.statement}
          </h1>
          <div className="flex flex-wrap items-center gap-1.5">
            {hypothesis.domain.map((d) => (
              <DomainTag key={d} domain={d as Domain} size="md" />
            ))}
            <div className="relative ml-auto" ref={shareRef}>
              <button
                type="button"
                onClick={() => setShowShare(!showShare)}
                aria-expanded={showShare}
                className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-all hover:border-stone-400 hover:text-stone-900"
              >
                <Share2 className="h-3.5 w-3.5" />
                Share
              </button>

              {showShare && (
                <div className="animate-in fade-in slide-in-from-top-2 absolute top-full right-0 z-50 mt-2 w-48 rounded-lg border border-stone-200 bg-white p-2 shadow-xl">
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(shareUrl());
                      setCopying(true);
                      setTimeout(() => setCopying(false), 2000);
                      setShowShare(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copying ? "Copied!" : "Copy Link"}
                  </button>
                  <a
                    href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl())}&text=${encodeURIComponent(hypothesis.statement)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowShare(false)}
                    className="flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900"
                  >
                    <Twitter className="h-3.5 w-3.5 text-[#1DA1F2]" />
                    Share on Twitter
                  </a>
                  <a
                    href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl())}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowShare(false)}
                    className="flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-50 hover:text-stone-900"
                  >
                    <Linkedin className="h-3.5 w-3.5 text-[#0077b5]" />
                    Share on LinkedIn
                  </a>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-sm text-stone-600">
            {!blind ? (
              <span className="flex items-center gap-1">
                {hypothesis.source !== "human" ? (
                  <>
                    <Cpu className="h-4 w-4 text-indigo-700" />
                    <span className="font-medium text-indigo-700">
                      {sourceByline(
                        hypothesis.source,
                        hypothesis.agentName,
                        hypothesis.agentModel,
                        hypothesis.isAnonymous,
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <Brain className="h-4 w-4" />
                    <span>
                      {sourceByline(hypothesis.source, null, null, hypothesis.isAnonymous)}
                    </span>
                  </>
                )}
              </span>
            ) : (
              <span className="flex items-center gap-1 text-stone-600 italic">
                <Lock className="h-3.5 w-3.5" /> Source hidden during evaluation
              </span>
            )}
            <span className="flex items-center gap-1">
              <Calendar className="h-4 w-4" />
              {fmtDate(hypothesis.submittedAt)}
            </span>
            {!blind && !hypothesis.isAnonymous && <AuthorList authors={hypothesis.authors} />}
          </div>
          {hypothesis.problemStatement && (
            <p className="mt-2 text-sm text-stone-600">Problem: {hypothesis.problemStatement}</p>
          )}
          <div className="mt-6 flex flex-col gap-6">
            <div>
              <p className="mb-2 text-sm font-medium text-stone-600">
                Are you a Social Scientist or Experimenter?
              </p>
              <Link
                href="/experiments"
                className="inline-flex items-center gap-2 rounded-md border border-stone-200 bg-stone-50 px-5 py-2.5 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-100 hover:text-stone-900"
              >
                Submit an Experiment
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <HypothesisDoi
              hypothesisId={id}
              revealed={revealed}
              isAnonymous={!!hypothesis.isAnonymous}
              onLatestChange={handleLatestDoi}
            />
            <div className="w-full">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wider text-stone-600 uppercase">
                  BibTeX Citation
                </span>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(
                      generateHypothesisBibtex(citationInput, {
                        accessedOn: new Date().toISOString().slice(0, 10),
                        doi: latestDoi?.citation,
                      }),
                    );
                    setCopying(true);
                    setTimeout(() => setCopying(false), 2000);
                  }}
                  className="text-xs font-bold text-stone-600 hover:text-stone-700"
                >
                  {copying ? "COPIED" : "COPY"}
                </button>
              </div>
              <div className="rounded-lg border border-stone-200 bg-stone-50 p-4">
                <pre className="max-h-40 overflow-y-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-stone-700">
                  {generateHypothesisBibtex(citationInput, { doi: latestDoi?.citation })}
                </pre>
              </div>
            </div>
          </div>
        </header>

        {/* Rationale */}
        <section className="mb-8 rounded-lg border border-stone-200 bg-stone-50/50 p-5">
          <h2 className="mb-2 text-xs font-medium tracking-wider text-stone-600 uppercase">
            Rationale
          </h2>
          <ResearchPlanText text={hypothesis.rationale} />
        </section>

        {hypothesis.constructs && <HypothesisConstructs constructs={hypothesis.constructs} />}

        {/* Live notice */}
        {!revealed && (
          <div className="mb-8 rounded-lg border border-amber-200 bg-amber-50/50 p-4 text-sm text-amber-700">
            This hypothesis is currently live.{" "}
            {blind
              ? "Evidence, scores, authors and source will be revealed once evaluation completes."
              : "Evidence and scores will be revealed once evaluation completes."}
          </div>
        )}

        {/* Tabs */}
        <div className="mb-6">
          <div className="flex gap-5 border-b border-stone-200">
            <button onClick={() => setActiveTab("community")} className={tabClass("community")}>
              <span className="flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5" /> Community
              </span>
            </button>
            {revealed && (
              <>
                <button onClick={() => setActiveTab("evidence")} className={tabClass("evidence")}>
                  <span className="flex items-center gap-1.5">
                    <TrendingUp className="h-3.5 w-3.5" /> Evidence
                  </span>
                </button>
                <button
                  onClick={() => setActiveTab("experiments")}
                  className={tabClass("experiments")}
                >
                  <span className="flex items-center gap-1.5">
                    <FlaskConical className="h-3.5 w-3.5" /> Experiments
                  </span>
                </button>
              </>
            )}
          </div>

          <div className="mt-5">
            {/* Community */}
            {activeTab === "community" && (
              <div className="space-y-5">
                {revealed && hypothesis.winRate != null && (
                  <div className="rounded-lg border border-stone-200 bg-white p-5">
                    <h3 className="mb-2 text-sm font-medium text-stone-600">Arena Win Rate</h3>
                    <div className="mb-2 flex items-baseline gap-2">
                      <span className="type-data text-3xl font-semibold text-stone-800">
                        {hypothesis.winRate}%
                      </span>
                      <span className="text-sm text-stone-600">win rate</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-stone-100">
                      <div
                        className="h-full rounded-full bg-stone-600 transition-all"
                        style={{ width: `${hypothesis.winRate}%` }}
                      />
                    </div>
                  </div>
                )}

                <div>
                  <h3 className="mb-3 text-sm font-medium text-stone-600">Discussion</h3>
                  <div className="space-y-2">
                    {hComments.length > 0 ? (
                      roots.map((root) => (
                        <CommentThread
                          key={root.id}
                          comment={root}
                          childrenByParent={childrenByParent}
                          hypothesisId={id}
                          user={user}
                          onReply={(c) => setComments((prev) => [...prev, c])}
                          setShowAuthModal={setShowAuthModal}
                        />
                      ))
                    ) : (
                      <p className="text-sm text-stone-600">No comments yet.</p>
                    )}
                  </div>
                  <div className="mt-4">
                    {user ? (
                      <div>
                        <textarea
                          aria-label="Add a comment"
                          placeholder="Add a comment..."
                          rows={2}
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          className="mb-2 w-full rounded-md border border-stone-200 px-3 py-2 text-sm text-stone-700 placeholder-stone-500 focus:border-stone-600 focus:ring-1 focus:ring-stone-600 focus:outline-none"
                        />
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="flex flex-col gap-1">
                            <label
                              htmlFor="comment-doi"
                              className="text-sm font-medium text-stone-700"
                            >
                              DOI <span className="font-normal text-stone-600">(optional)</span>
                            </label>
                            <input
                              id="comment-doi"
                              type="text"
                              inputMode="url"
                              autoComplete="off"
                              spellCheck={false}
                              placeholder="10.1234/abc"
                              value={commentDoi}
                              onChange={(e) => {
                                setCommentDoi(e.target.value);
                                setCommentDoiError("");
                              }}
                              aria-invalid={commentDoiError ? true : undefined}
                              aria-describedby={commentDoiError ? "comment-doi-error" : undefined}
                              className={`rounded-md border px-2 py-1.5 text-xs text-stone-700 placeholder-stone-500 focus:outline-none ${
                                commentDoiError
                                  ? "border-red-700 focus:ring-1 focus:ring-red-700"
                                  : "border-stone-200 focus:border-stone-600"
                              }`}
                            />
                          </div>
                          <button
                            type="button"
                            disabled={postingComment || !commentText.trim()}
                            onClick={async () => {
                              const doi = commentDoi.trim();
                              if (doi && !DOI_PATTERN.test(doi) && !URL_PATTERN.test(doi)) {
                                setCommentDoiError(COMMENT_DOI_FORMAT_MESSAGE);
                                return;
                              }
                              setPostingComment(true);
                              try {
                                const res = await postComment({
                                  hypothesisId: id,
                                  content: commentText.trim(),
                                  doi: doi || undefined,
                                });
                                setComments((prev) => [...prev, res.data]);
                                setCommentText("");
                                setCommentDoi("");
                              } catch (err) {
                                window.alert(err instanceof Error ? err.message : "Failed to post");
                              } finally {
                                setPostingComment(false);
                              }
                            }}
                            className="rounded-md border border-stone-800 px-3 py-1.5 text-[13px] font-medium text-stone-800 transition-colors hover:bg-stone-800 hover:text-white disabled:opacity-50"
                          >
                            {postingComment ? "Posting..." : "Post"}
                          </button>
                        </div>
                        {commentDoiError && (
                          <p
                            id="comment-doi-error"
                            role="alert"
                            className="mt-1.5 text-xs text-red-700"
                          >
                            {commentDoiError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-md border border-stone-200 bg-stone-50 p-3">
                        <p className="text-sm text-stone-600 italic">
                          <button
                            onClick={() => setShowAuthModal(true)}
                            className="font-medium text-stone-600 underline underline-offset-2 hover:text-stone-800"
                          >
                            Sign in
                          </button>{" "}
                          to join the discussion
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Evidence */}
            {activeTab === "evidence" && revealed && (
              <div>
                {(hypothesis.status === "data_tested" || hypothesis.status === "field_validated") &&
                completedExp?.results ? (
                  <div className="space-y-4 rounded-lg border border-stone-200 bg-white p-5">
                    <h3 className="text-sm font-medium text-stone-600">Results</h3>
                    {hypothesis.evidenceScore != null && (
                      <div>
                        <div className="mb-1.5 flex justify-between text-sm">
                          <span className="text-stone-600">Evidence Score</span>
                          <span className="font-medium text-stone-700">
                            {hypothesis.evidenceScore}/100
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-stone-100">
                          <div
                            className="h-full rounded-full bg-teal-500"
                            style={{ width: `${hypothesis.evidenceScore}%` }}
                          />
                        </div>
                      </div>
                    )}
                    <div className="grid gap-4 sm:grid-cols-3">
                      {completedExp.results.pValue != null && (
                        <div>
                          <p className="text-xs text-stone-600">p-value</p>
                          <p className="type-data text-sm font-medium text-stone-800">
                            {formatPValue(completedExp.results.pValue)}
                          </p>
                        </div>
                      )}
                      {completedExp.results.effectSize != null && (
                        <div>
                          <p className="text-xs text-stone-600">Effect Size</p>
                          <p className="type-data text-sm font-medium text-stone-800">
                            {completedExp.results.effectSize}
                          </p>
                        </div>
                      )}
                      {completedExp.results.confidenceInterval && (
                        <div>
                          <p className="text-xs text-stone-600">95% CI</p>
                          <p className="type-data text-sm font-medium text-stone-800">
                            [{completedExp.results.confidenceInterval[0].toFixed(2)},{" "}
                            {completedExp.results.confidenceInterval[1].toFixed(2)}]
                          </p>
                        </div>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-xs text-stone-600">Methodology</p>
                      <p className="text-sm text-stone-600">{completedExp.methodology}</p>
                    </div>
                    <div className="mt-4 flex gap-3">
                      <Link
                        href={`/procedures/${completedExp.id}`}
                        className="inline-flex items-center gap-1.5 rounded-md border border-stone-900 bg-stone-900 px-4 py-2 text-xs font-medium text-white hover:bg-stone-800"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Detailed Procedures
                      </Link>
                    </div>
                  </div>
                ) : completedExp ? (
                  <div className="space-y-4 rounded-lg border border-stone-200 bg-white p-5">
                    <h3 className="text-sm font-medium text-stone-600">Source-reported analysis</h3>
                    <p className="text-sm text-stone-600">
                      This analysis is complete, but a full structured result is not available.
                    </p>
                    {completedExp.methodology && (
                      <ResearchPlanText text={completedExp.methodology} />
                    )}
                    <Link
                      href={`/experiments/${completedExp.id}`}
                      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-stone-800 underline"
                    >
                      Detailed Procedures
                    </Link>
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-stone-300 p-8 text-center">
                    <p className="text-sm text-stone-600">
                      Not yet tested against observational data.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Experiments */}
            {activeTab === "experiments" && revealed && (
              <div className="space-y-4">
                {abWithUplift && (
                  <div className="rounded-md border border-teal-200 bg-teal-50/50 p-4">
                    <div className="mb-0.5 flex items-center gap-1.5 text-teal-700">
                      <TrendingUp className="h-4 w-4" />
                      <span className="text-xs font-medium">Field Validation</span>
                    </div>
                    <p className="text-2xl font-semibold text-teal-700">
                      {abWithUplift.results?.uplift}
                    </p>
                    <p className="mt-0.5 text-xs text-teal-700">
                      uplift in {abWithUplift.datasetName}
                    </p>
                  </div>
                )}
                {hExperiments.length > 0 ? (
                  hExperiments.map((exp) => (
                    <ExperimentCard key={exp.id} experiment={exp} blind={blind} />
                  ))
                ) : (
                  <p className="text-sm text-stone-600">No experiments yet.</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Related & Bibliography */}
        <section className="mb-8">
          <h2 className="mb-4 text-sm font-semibold tracking-[0.1em] text-stone-600 uppercase">
            Related & Bibliography
          </h2>

          <div className="mb-6">
            <h3 className="mb-3 text-sm font-medium text-stone-800">Similar Ideas</h3>
            <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              {related.length > 0 ? (
                related.map((h) => (
                  <div key={h.id} className="max-w-[300px] min-w-[260px] shrink-0">
                    <HypothesisCard hypothesis={h} />
                  </div>
                ))
              ) : (
                <p className="text-sm text-stone-600">No related hypotheses found.</p>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-stone-200 bg-stone-50/50 p-5">
            <h3 className="mb-4 flex items-center gap-2 text-sm font-medium text-stone-800">
              <Link2 className="h-4 w-4" />
              Bibliography
            </h3>

            <div className="mb-6 space-y-3">
              {hypothesis.citationDois.map((doi) => (
                <div key={doi} className="flex items-start gap-2">
                  <FileText className="mt-0.5 h-4 w-4 text-stone-600" />
                  <a
                    href={doiUrl(doi)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-stone-600 decoration-stone-300 hover:text-stone-900 hover:underline"
                  >
                    {doi}
                  </a>
                </div>
              ))}
              {hypothesis.citationDois.length === 0 && (
                <p className="text-sm text-stone-600 italic">No citations added yet.</p>
              )}
            </div>

            <div className="mt-4 border-t border-stone-200 pt-4">
              <label
                htmlFor="citation-link"
                className="mb-1.5 block text-sm font-medium text-stone-700"
              >
                If you see this idea in recent arXiv papers, add a link
              </label>
              <p id="citation-help" className="mb-3 text-xs text-stone-600">
                Only arXiv URLs (https://arxiv.org/abs/...) or DOIs (10.xxxx/...) are accepted.
              </p>
              <form
                noValidate
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const citation = normalizeCitation(arxivLink);
                  if (!citation) return;
                  if (!CITATION_PATTERN.test(citation)) {
                    setCitationError(CITATION_FORMAT_MESSAGE);
                    return;
                  }
                  setCitationError("");
                  try {
                    const res = await addCitation(id, citation);
                    setHypothesis((prev) => ({
                      ...prev,
                      citationDois: res.data.citationDois,
                    }));
                    setArxivLink("");
                  } catch (err) {
                    setCitationError(err instanceof Error ? err.message : "Failed to add citation");
                  }
                }}
              >
                <input
                  id="citation-link"
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="arxiv.org/abs/2401.01234 or 10.1234/abc"
                  value={arxivLink}
                  onChange={(e) => {
                    setArxivLink(e.target.value);
                    setCitationError("");
                  }}
                  aria-invalid={citationError ? true : undefined}
                  aria-describedby={
                    citationError ? "citation-help citation-error" : "citation-help"
                  }
                  className={`min-w-0 flex-1 rounded-md border px-3 py-2 text-sm text-stone-700 placeholder-stone-500 focus:outline-none ${
                    citationError
                      ? "border-red-700 focus:ring-1 focus:ring-red-700"
                      : "border-stone-200 focus:border-stone-600"
                  }`}
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-md border border-stone-800 bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </form>
              {citationError && (
                <p id="citation-error" role="alert" className="mt-2 text-xs text-red-700">
                  {citationError}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function CommentThread({
  comment,
  childrenByParent,
  hypothesisId,
  user,
  onReply,
  setShowAuthModal,
}: {
  comment: Comment & {
    author?: { id: string; name: string | null; avatarUrl: string | null } | null;
  };
  childrenByParent: ReadonlyMap<
    string,
    (Comment & {
      author?: { id: string; name: string | null; avatarUrl: string | null } | null;
    })[]
  >;
  hypothesisId: string;
  user: { id: string; name: string | null; avatarUrl: string | null } | null;
  onReply: (
    c: Comment & { author?: { id: string; name: string | null; avatarUrl: string | null } | null },
  ) => void;
  setShowAuthModal: (v: boolean) => void;
}) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [posting, setPosting] = useState(false);
  const replies = childrenByParent.get(comment.id) ?? [];
  const author = comment.author;

  const handleReply = async () => {
    if (!replyText.trim()) return;
    setPosting(true);
    try {
      const res = await postComment({
        hypothesisId,
        content: replyText.trim(),
        parentId: comment.id,
      });
      onReply(res.data);
      setReplyText("");
      setReplying(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "Failed to post reply");
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className={comment.parentId ? "ml-4 border-l border-stone-100 pl-3" : ""}>
      <div className="rounded-md border border-stone-100 bg-white px-3.5 py-2.5">
        <div className="mb-1 flex items-center gap-1.5">
          <span className="text-xs font-semibold text-stone-700">
            {author?.name || "Anonymous"}
          </span>
          <span className="text-xs text-stone-600">{fmtDate(comment.createdAt)}</span>
        </div>
        <p className="max-w-prose text-sm leading-relaxed text-stone-700">{comment.body}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {comment.doi && (
            <a
              href={doiUrl(comment.doi)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 rounded bg-stone-50 px-1.5 py-0.5 text-xs font-medium text-stone-600 hover:text-stone-700"
            >
              <ExternalLink className="h-2.5 w-2.5" />
              {comment.doi}
            </a>
          )}
          {user ? (
            <button
              onClick={() => setReplying(!replying)}
              className="text-xs font-medium text-stone-600 hover:text-stone-700"
            >
              Reply
            </button>
          ) : (
            <button
              onClick={() => setShowAuthModal(true)}
              className="text-xs font-medium text-stone-600 hover:text-stone-700"
            >
              Reply
            </button>
          )}
        </div>
      </div>
      {replying && (
        <div className="mt-1.5 ml-4 space-y-1.5">
          <textarea
            aria-label={`Reply to ${author?.name || "Anonymous"}`}
            placeholder="Write a reply..."
            rows={2}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            className="w-full rounded-md border border-stone-200 px-2.5 py-1.5 text-xs text-stone-700 placeholder-stone-500 focus:border-stone-600 focus:ring-1 focus:ring-stone-600 focus:outline-none"
          />
          <div className="flex gap-1.5">
            <button
              disabled={posting || !replyText.trim()}
              onClick={handleReply}
              className="rounded-md border border-stone-800 px-2.5 py-1 text-xs font-medium text-stone-800 hover:bg-stone-800 hover:text-white disabled:opacity-50"
            >
              {posting ? "Posting..." : "Post"}
            </button>
            <button
              onClick={() => {
                setReplying(false);
                setReplyText("");
              }}
              className="rounded-md px-2.5 py-1 text-xs text-stone-600 hover:text-stone-700"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {replies.length > 0 && (
        <div className="mt-1.5 space-y-1.5">
          {replies.map((r) => (
            <CommentThread
              key={r.id}
              comment={r}
              childrenByParent={childrenByParent}
              hypothesisId={hypothesisId}
              user={user}
              onReply={onReply}
              setShowAuthModal={setShowAuthModal}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ExperimentCard({ experiment, blind }: { experiment: Experiment; blind: boolean }) {
  const t = EXP_TYPE_LABELS[experiment.type];
  const s = EXP_STATUS_LABELS[experiment.status];
  return (
    <div className="rounded-lg border border-stone-200 bg-white p-5">
      <div className="mb-2.5 flex flex-wrap gap-1.5">
        <span className={`rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${t.cls}`}>
          {t.label}
        </span>
        <span className={`rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.cls}`}>
          {s.label}
        </span>
      </div>
      <p className="mb-1.5 text-sm font-medium text-stone-700">{experiment.datasetName}</p>
      <div className="mb-1.5 flex flex-wrap gap-3 text-xs text-stone-600">
        <span>Started: {fmtDate(experiment.startedAt)}</span>
        {experiment.completedAt && <span>Completed: {fmtDate(experiment.completedAt)}</span>}
        {!blind && <AuthorList authors={experiment.authors} iconClassName="h-3.5 w-3.5" />}
      </div>
      {experiment.results && <p className="text-sm text-stone-600">{experiment.results.summary}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {experiment.osfLink && (
          <a
            href={experiment.osfLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-md border border-stone-900 bg-stone-900 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-stone-800"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            View study on OSF
          </a>
        )}
        {experiment.registrationDoi && (
          <a
            href={doiUrl(experiment.registrationDoi)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center px-1 py-2 font-mono text-xs text-stone-600 hover:text-stone-900 hover:underline"
          >
            DOI {experiment.registrationDoi}
          </a>
        )}
        <Link
          href={`/experiments/${experiment.id}`}
          className="inline-flex items-center gap-2 rounded-md border border-stone-300 px-5 py-2 text-xs font-semibold text-stone-700 transition-colors hover:border-stone-400 hover:text-stone-900"
        >
          Study plan
        </Link>
      </div>
    </div>
  );
}
