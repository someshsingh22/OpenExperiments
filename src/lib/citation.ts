import { SITE_CONFIG } from "@/lib/constants";
import type { CitationAuthor, Source } from "@/lib/types";

export interface HypothesisCitationInput {
  id: string;
  statement: string;
  source: Source;
  agentName?: string | null;
  /** Model behind agentName, disclosed alongside it. */
  agentModel?: string | null;
  isAnonymous?: boolean;
  /** Live hypothesis opened from the Arena: authors and agent are masked. */
  blind?: boolean;
  /** YYYY-MM-DD (or any ISO string starting with it). */
  submittedAt: string;
  /** Display name of the submitting account; omit when unknown or anonymous. */
  submitterName?: string | null;
  /** Explicit human authors, credited instead of the submitter. Ignored when anonymous. */
  authors?: Pick<CitationAuthor, "name" | "family" | "given">[] | null;
}

/** A credited person in a frozen DOI snapshot. Never carries an email. */
export interface SnapshotPerson {
  name: string;
  family: string | null;
  given: string | null;
  orcid: string | null;
  affiliation: string | null;
}

/** Who a frozen DOI snapshot credits. Mirrors the Zenodo creators that were registered. */
export type SnapshotCredit =
  | { kind: "person"; name: string; orcid: string | null; affiliation: string | null }
  | { kind: "authors"; authors: SnapshotPerson[] }
  | { kind: "contributor" }
  | { kind: "anonymous" };

/** A published Zenodo version, cited instead of the living page when available. */
export interface DoiCitation {
  doi: string;
  version: number;
  /** YYYY-MM-DD */
  publishedAt: string;
  credit: SnapshotCredit;
  /** Present when the snapshot credits explicit authors or was taken after the reveal. */
  source: Source | null;
  agentName: string | null;
  agentModel?: string | null;
}

export const CONTRIBUTOR_PLACEHOLDER = `${SITE_CONFIG.name} Contributor`;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const LATEX_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  "%": "\\%",
  "&": "\\&",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "^": "\\^{}",
  "~": "\\~{}",
};

export function escapeBibtex(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\{}%&$#_^~]/g, (c) => LATEX_ESCAPES[c]);
}

export function hypothesisUrl(id: string): string {
  return `${SITE_CONFIG.url}/hypothesis/${id}`;
}

/** "Ada King Lovelace" → "Lovelace, Ada King". Names that already contain a comma are kept. */
export function toFamilyGiven(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim();
  if (clean.includes(",")) return clean;
  const split = clean.lastIndexOf(" ");
  return split === -1 ? clean : `${clean.slice(split + 1)}, ${clean.slice(0, split)}`;
}

function personName(p: Pick<SnapshotPerson, "name" | "family" | "given">): string {
  if (!p.family) return p.name.trim();
  return p.given ? `${p.family}, ${p.given}` : p.family;
}

/** Creator names as registered with Zenodo/DataCite, in order. */
export function creditNames(credit: SnapshotCredit): string[] {
  if (credit.kind === "authors") return credit.authors.map(personName);
  if (credit.kind === "person") return [toFamilyGiven(credit.name)];
  return [credit.kind === "anonymous" ? "Anonymous" : CONTRIBUTOR_PLACEHOLDER];
}

/** All creators as one display string. */
export function creditName(credit: SnapshotCredit): string {
  return creditNames(credit).join("; ");
}

/** Plain-text authors for HTML meta tags and JSON-LD; empty when no person can be credited. */
export function citationAuthorNames(
  h: Pick<HypothesisCitationInput, "isAnonymous" | "submitterName" | "blind" | "authors">,
): string[] {
  if (h.blind || h.isAnonymous) return [];
  const explicit = (h.authors ?? []).map((a) => a.name.trim()).filter(Boolean);
  if (explicit.length) return explicit;
  const name = citationAuthorName(h);
  return name ? [name] : [];
}

/** Plain-text author for HTML meta tags and JSON-LD; null when no person can be credited. */
export function citationAuthorName(
  h: Pick<HypothesisCitationInput, "isAnonymous" | "submitterName" | "blind">,
): string | null {
  if (h.isAnonymous || h.blind) return null;
  const name = h.submitterName?.trim();
  return name ? name : null;
}

// BibTeX splits names on " and " and treats commas as "Last, First"; brace
// such names (and non-person names) so they are kept verbatim.
function bibtexPerson(a: { name: string; family?: string | null; given?: string | null }): string {
  if (a.family) {
    const name = a.given ? `${a.family}, ${a.given}` : a.family;
    return /\band\b/i.test(name) ? `{${escapeBibtex(name)}}` : escapeBibtex(name);
  }
  // Without a structured name, keep it verbatim rather than guess the family name.
  return `{${escapeBibtex(a.name)}}`;
}

function bibtexAuthor(h: HypothesisCitationInput): string {
  if (h.blind) return `{${CONTRIBUTOR_PLACEHOLDER}}`;
  if (h.isAnonymous) return "{Anonymous}";
  const explicit = (h.authors ?? []).filter((a) => a.name.trim());
  if (explicit.length) return explicit.map(bibtexPerson).join(" and ");
  const name = citationAuthorName(h);
  if (!name) return `{${CONTRIBUTOR_PLACEHOLDER}}`;
  const escaped = escapeBibtex(name);
  return /,|\band\b/i.test(name) ? `{${escaped}}` : escaped;
}

function bibtexCreditAuthor(credit: SnapshotCredit): string {
  if (credit.kind === "authors") return credit.authors.map(bibtexPerson).join(" and ");
  if (credit.kind !== "person") return `{${creditName(credit)}}`;
  // Already "Family, Given", which BibTeX parses natively.
  const name = creditName(credit);
  return /\band\b/i.test(name) ? `{${escapeBibtex(name)}}` : escapeBibtex(name);
}

/** Unescaped disclosure of AI involvement; null for human-only hypotheses. */
export function agentDisclosure(
  source: string | null,
  agentName: string | null | undefined,
  agentModel?: string | null,
): string | null {
  const model = agentModel?.trim();
  const name = `${agentName?.trim() || "(unnamed)"}${model ? ` (${model})` : ""}`;
  if (source === "ai_agent") return `Hypothesis generated by AI agent ${name}`;
  if (source === "human_agent") return `Hypothesis developed with AI agent ${name}`;
  return null;
}

function aiNote(
  source: string | null,
  agentName: string | null | undefined,
  agentModel?: string | null,
): string | null {
  const note = agentDisclosure(source, agentName, agentModel);
  return note ? escapeBibtex(note) : null;
}

function dateFields(isoDate: string): [string, string | null][] {
  const [year, month] = isoDate.slice(0, 10).split("-");
  // Values include their own delimiters: month uses BibTeX's unbraced macros.
  return [
    ["year", year ? `{${year}}` : null],
    ["month", MONTHS[Number(month) - 1] ?? null],
  ];
}

function renderEntry(key: string, fields: [string, string | null][]): string {
  const body = fields
    .filter((field): field is [string, string] => field[1] !== null)
    .map(([name, value]) => `  ${name} = ${value}`)
    .join(",\n");
  return `@misc{${key},\n${body}\n}`;
}

/**
 * Cites the latest published DOI version when one is given (matching the
 * DataCite record exactly), otherwise the living hypothesis page.
 */
export function generateHypothesisBibtex(
  h: HypothesisCitationInput,
  options: { accessedOn?: string; doi?: DoiCitation | null } = {},
): string {
  const key = `openexperiments_${h.id.replace(/[^A-Za-z0-9]/g, "_")}`;
  // Double braces stop bibliography styles from lowercasing proper nouns.
  const title: [string, string] = ["title", `{{${escapeBibtex(h.statement)}}}`];
  const urldate: [string, string | null] = [
    "urldate",
    options.accessedOn ? `{${options.accessedOn}}` : null,
  ];

  const doi = options.doi;
  if (doi) {
    const note = aiNote(doi.source, doi.agentName, doi.agentModel);
    return renderEntry(`${key}_v${doi.version}`, [
      title,
      ["author", `{${bibtexCreditAuthor(doi.credit)}}`],
      ...dateFields(doi.publishedAt),
      ["publisher", "{Zenodo}"],
      ["version", `{v${doi.version}}`],
      ["doi", `{${doi.doi}}`],
      ["url", `{https://doi.org/${doi.doi}}`],
      urldate,
      ["note", note ? `{${note}}` : null],
    ]);
  }

  const url = hypothesisUrl(h.id);
  const note = h.blind ? null : aiNote(h.source, h.agentName, h.agentModel);
  return renderEntry(key, [
    title,
    ["author", `{${bibtexAuthor(h)}}`],
    ...dateFields(h.submittedAt),
    ["publisher", `{${SITE_CONFIG.name}}`],
    ["howpublished", `{\\url{${url}}}`],
    ["url", `{${url}}`],
    urldate,
    ["note", note ? `{${note}}` : null],
  ]);
}
