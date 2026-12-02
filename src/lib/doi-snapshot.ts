import { SITE_CONFIG } from "@/lib/constants";
import {
  agentDisclosure,
  creditName,
  creditNames,
  hypothesisUrl,
  type DoiCitation,
  type SnapshotCredit,
  type SnapshotPerson,
} from "@/lib/citation";
import type { Source } from "@/lib/types";

export const SNAPSHOT_SCHEMA = "openexperiments.hypothesis-snapshot/v1";
export const SNAPSHOT_LICENSE = "cc-by-4.0";

export interface SnapshotExperiment {
  id: string;
  type: string;
  status: string;
  datasetName: string;
  datasetUrl: string | null;
  methodology: string | null;
  startedAt: string;
  completedAt: string | null;
  osfLink: string | null;
  results: {
    pValue: number;
    effectSize: number;
    confidenceInterval: [number, number];
    sampleSize: number;
    summary: string;
    uplift: string | null;
  } | null;
}

/** Evaluation data. Only captured once the hypothesis has left blind evaluation. */
export interface SnapshotEvaluation {
  source: Source;
  agentName: string | null;
  status: string;
  winRate: number | null;
  arenaElo: number | null;
  evidenceScore: number | null;
  pValue: number | null;
  effectSize: number | null;
  experiments: SnapshotExperiment[];
}

/** The AI agent credited as a contributor (never a creator). */
export interface SnapshotAgent {
  source: "ai_agent" | "human_agent";
  name: string | null;
  model: string | null;
}

/** Frozen, self-describing record uploaded to Zenodo as hypothesis.json. */
export interface HypothesisSnapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  version: number;
  snapshotAt: string;
  url: string;
  license: typeof SNAPSHOT_LICENSE;
  credit: SnapshotCredit;
  /** Disclosed whenever identity is public: explicit authors, or after the reveal. */
  agent?: SnapshotAgent | null;
  hypothesis: {
    id: string;
    statement: string;
    rationale: string;
    problemStatement: string;
    domains: string[];
    submittedAt: string;
    phase: "live" | "completed";
    citations: string[];
  };
  evaluation: SnapshotEvaluation | null;
}

export interface SnapshotInput {
  version: number;
  now: Date;
  hypothesis: {
    id: string;
    statement: string;
    rationale: string;
    problemStatement: string;
    domains: string[];
    /** Unix seconds */
    submittedAt: number;
    phase: string;
    status: string;
    source: string;
    agentName: string | null;
    agentModel?: string | null;
    isAnonymous: boolean;
    citations: string[];
    winRate: number | null;
    arenaElo: number | null;
    evidenceScore: number | null;
    pValue: number | null;
    effectSize: number | null;
  };
  author: { name: string | null; orcid: string | null; affiliation: string | null };
  /** Explicit human authors (resolved, without emails). Credited even while live. */
  authors?: SnapshotPerson[];
  experiments: SnapshotExperiment[];
}

/** Returns a checksum-valid ORCID iD (0000-0002-1825-0097) or null. Zenodo rejects invalid ones. */
export function normalizeOrcid(value: string | null | undefined): string | null {
  const match = value?.match(/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])/i);
  if (!match) return null;
  const id = match[1].toUpperCase();
  const digits = id.replace(/-/g, "");
  let total = 0;
  for (const ch of digits.slice(0, 15)) total = (total + Number(ch)) * 2;
  const remainder = (12 - (total % 11)) % 11;
  return (remainder === 10 ? "X" : String(remainder)) === digits[15] ? id : null;
}

export function buildHypothesisSnapshot(input: SnapshotInput): HypothesisSnapshot {
  const h = input.hypothesis;
  const revealed = h.phase === "completed";
  const name = input.author.name?.trim();
  const authors = (input.authors ?? [])
    .filter((a) => a.name.trim())
    .map((a) => ({
      name: a.name.trim(),
      family: a.family?.trim() || null,
      given: a.given?.trim() || null,
      orcid: normalizeOrcid(a.orcid),
      affiliation: a.affiliation?.trim() || null,
    }));
  const isAgent = h.source === "ai_agent" || h.source === "human_agent";

  // Explicit authors are public, so they are credited even while live. Otherwise,
  // while live, any identity (even "Anonymous") would hint at the hidden source.
  const credit: SnapshotCredit =
    authors.length && !h.isAnonymous
      ? { kind: "authors", authors }
      : !revealed
        ? { kind: "contributor" }
        : h.isAnonymous
          ? { kind: "anonymous" }
          : name
            ? {
                kind: "person",
                name,
                orcid: normalizeOrcid(input.author.orcid),
                affiliation: input.author.affiliation?.trim() || null,
              }
            : { kind: "contributor" };
  const agent: SnapshotAgent | null =
    isAgent && (credit.kind === "authors" || revealed)
      ? {
          source: h.source as SnapshotAgent["source"],
          name: h.agentName?.trim() || null,
          model: h.agentModel?.trim() || null,
        }
      : null;

  return {
    schema: SNAPSHOT_SCHEMA,
    version: input.version,
    snapshotAt: input.now.toISOString(),
    url: hypothesisUrl(h.id),
    license: SNAPSHOT_LICENSE,
    credit,
    ...(agent ? { agent } : {}),
    hypothesis: {
      id: h.id,
      statement: h.statement.trim(),
      rationale: h.rationale.trim(),
      problemStatement: h.problemStatement.trim(),
      domains: h.domains,
      submittedAt: new Date(h.submittedAt * 1000).toISOString().slice(0, 10),
      phase: revealed ? "completed" : "live",
      citations: h.citations,
    },
    evaluation: revealed
      ? {
          source: h.source === "ai_agent" || h.source === "human_agent" ? h.source : "human",
          agentName: h.source === "ai_agent" || h.source === "human_agent" ? h.agentName : null,
          status: h.status,
          winRate: h.winRate,
          arenaElo: h.arenaElo,
          evidenceScore: h.evidenceScore,
          pValue: h.pValue,
          effectSize: h.effectSize,
          experiments: [...input.experiments].sort(
            (a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id),
          ),
        }
      : null,
  };
}

/** Equal keys mean a new version would publish identical content. */
export function snapshotContentKey(s: HypothesisSnapshot): string {
  const { version: _version, snapshotAt: _snapshotAt, ...content } = s;
  return JSON.stringify(content);
}

/** Matches the registered DataCite record (its publication date is the snapshot date). */
export function doiCitationFromSnapshot(s: HypothesisSnapshot, doi: string): DoiCitation {
  return {
    doi,
    version: s.version,
    publishedAt: s.snapshotAt.slice(0, 10),
    credit: s.credit,
    source: s.agent?.source ?? s.evaluation?.source ?? null,
    agentName: s.agent ? s.agent.name : (s.evaluation?.agentName ?? null),
    agentModel: s.agent?.model ?? null,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function paragraphs(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export interface ZenodoRelatedIdentifier {
  identifier: string;
  relation: string;
  resource_type?: string;
}

export interface ZenodoMetadata {
  upload_type: "publication";
  publication_type: "other";
  publication_date: string;
  title: string;
  creators: { name: string; orcid?: string; affiliation?: string }[];
  description: string;
  access_right: "open";
  license: typeof SNAPSHOT_LICENSE;
  keywords: string[];
  related_identifiers: ZenodoRelatedIdentifier[];
  version: string;
  language: "eng";
  notes?: string;
  communities?: { identifier: string }[];
  prereserve_doi: true;
}

export function buildZenodoMetadata(
  s: HypothesisSnapshot,
  options: { community?: string | null } = {},
): ZenodoMetadata {
  const h = s.hypothesis;
  const people =
    s.credit.kind === "authors" ? s.credit.authors : s.credit.kind === "person" ? [s.credit] : [];
  const creators: ZenodoMetadata["creators"] = creditNames(s.credit).map((name, i) => {
    const creator: ZenodoMetadata["creators"][number] = { name };
    if (people[i]?.orcid) creator.orcid = people[i].orcid;
    if (people[i]?.affiliation) creator.affiliation = people[i].affiliation;
    return creator;
  });

  const description = [
    h.problemStatement && `<p><strong>Problem:</strong> ${escapeHtml(h.problemStatement)}</p>`,
    `<p><strong>Rationale</strong></p>`,
    paragraphs(h.rationale),
    `<p>Version ${s.version} snapshot of a hypothesis submitted to ${SITE_CONFIG.name} on ${h.submittedAt}. ` +
      `The living page, with later discussion and results, is <a href="${escapeHtml(s.url)}">${escapeHtml(s.url)}</a>.</p>`,
    s.evaluation
      ? `<p>Includes evaluation status (${escapeHtml(s.evaluation.status)}) and ${s.evaluation.experiments.length} experiment(s); see hypothesis.json.</p>`
      : s.agent || s.credit.kind === "authors"
        ? `<p>Captured before evaluation completed, so results are withheld.</p>`
        : `<p>Captured during blind evaluation, so the author, source and results are withheld.</p>`,
  ]
    .filter(Boolean)
    .join("");

  const related: ZenodoRelatedIdentifier[] = [
    // The snapshot is a frozen, differently packaged form of the living page.
    { identifier: s.url, relation: "isVariantFormOf" },
    ...h.citations.map((c) => ({ identifier: c, relation: "references" })),
    ...(s.evaluation?.experiments ?? [])
      .map((e) => e.datasetUrl)
      .filter((u): u is string => !!u)
      .map((u) => ({ identifier: u, relation: "references", resource_type: "dataset" })),
  ];
  const seen = new Set<string>();
  const relatedIdentifiers = related.filter((r) => {
    const key = `${r.relation}|${r.identifier}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const metadata: ZenodoMetadata = {
    upload_type: "publication",
    publication_type: "other",
    publication_date: s.snapshotAt.slice(0, 10),
    title: h.statement,
    creators,
    description,
    access_right: "open",
    license: SNAPSHOT_LICENSE,
    keywords: [...new Set([...h.domains, "hypothesis", SITE_CONFIG.name])],
    related_identifiers: relatedIdentifiers,
    version: `v${s.version}`,
    language: "eng",
    prereserve_doi: true,
  };
  const disclosure = s.agent
    ? agentDisclosure(s.agent.source, s.agent.name, s.agent.model)
    : agentDisclosure(s.evaluation?.source ?? null, s.evaluation?.agentName);
  if (disclosure) metadata.notes = `${escapeHtml(disclosure)}.`;
  if (options.community) metadata.communities = [{ identifier: options.community }];
  return metadata;
}

function sourceLabel(ev: SnapshotEvaluation): string {
  const agent = ev.agentName?.trim() || "unnamed";
  if (ev.source === "ai_agent") return `AI agent (${agent})`;
  if (ev.source === "human_agent") return `Human with AI agent (${agent})`;
  return "Human";
}

function fmt(n: number | null): string {
  return n === null ? "n/a" : String(n);
}

export function renderSnapshotMarkdown(s: HypothesisSnapshot): string {
  const h = s.hypothesis;
  const lines = [
    `# ${h.statement}`,
    "",
    `- Credited to: ${creditName(s.credit)}`,
    ...(s.agent
      ? [`- AI contributor: ${agentDisclosure(s.agent.source, s.agent.name, s.agent.model)}`]
      : []),
    `- Submitted to ${SITE_CONFIG.name}: ${h.submittedAt}`,
    `- Snapshot: version ${s.version}, ${s.snapshotAt}`,
    `- Living page: ${s.url}`,
    `- Domains: ${h.domains.join(", ") || "none"}`,
    `- Licence: CC BY 4.0`,
    "",
    "## Problem",
    "",
    h.problemStatement || "Not stated.",
    "",
    "## Rationale",
    "",
    h.rationale,
    "",
  ];
  if (h.citations.length) {
    lines.push("## References", "", ...h.citations.map((c) => `- ${c}`), "");
  }
  const ev = s.evaluation;
  if (!ev) {
    lines.push(
      "## Evaluation",
      "",
      s.agent || s.credit.kind === "authors"
        ? "Captured before evaluation completed: results are withheld."
        : "Captured during blind evaluation: the author, source and results are withheld.",
      "",
    );
  } else {
    lines.push(
      "## Evaluation",
      "",
      `- Source: ${sourceLabel(ev)}`,
      `- Status: ${ev.status}`,
      `- Arena win rate: ${ev.winRate === null ? "n/a" : `${ev.winRate}%`}`,
      `- Evidence score: ${fmt(ev.evidenceScore)}`,
      "",
    );
    for (const e of ev.experiments) {
      lines.push(`### Experiment ${e.id} (${e.type}, ${e.status})`, "");
      lines.push(`- Dataset: ${e.datasetName}${e.datasetUrl ? ` (${e.datasetUrl})` : ""}`);
      if (e.osfLink) lines.push(`- OSF: ${e.osfLink}`);
      if (e.results) {
        const r = e.results;
        lines.push(
          `- p = ${r.pValue}, effect size = ${r.effectSize}, CI [${r.confidenceInterval.join(", ")}], n = ${r.sampleSize}`,
          "",
          r.summary,
        );
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function snapshotFiles(s: HypothesisSnapshot): { name: string; body: string }[] {
  return [
    { name: "hypothesis.json", body: `${JSON.stringify(s, null, 2)}\n` },
    { name: "hypothesis.md", body: renderSnapshotMarkdown(s) },
  ];
}
