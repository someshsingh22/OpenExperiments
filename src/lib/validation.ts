import { FOREKNOWLEDGE_CODES, OSF_SECTIONS, type OsfCharacterization } from "@/lib/osf";
import {
  CONSTRUCT_EXTRACTIONS,
  PREDICTION_DIRECTIONS,
  type Construct,
  type HypothesisConstructs,
} from "@/lib/types";

export type FieldError = { field: string; message: string };
type ValidationResult<T> = { ok: true; data: T } | { ok: false; errors: FieldError[] };

function trimmed(s: unknown): string {
  return typeof s === "string" ? s.trim() : "";
}

function between(
  s: string,
  min: number,
  max: number,
  field: string,
  label: string,
): FieldError | null {
  if (s.length < min) return { field, message: `${label} must be at least ${min} characters` };
  if (s.length > max) return { field, message: `${label} must be at most ${max} characters` };
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /^https?:\/\/.+/;
const DOI_RE = /^10\.\d{4,9}\/[^\s]+$/;
const ORCID_RE = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
// Hugging Face dataset URL: huggingface.co/datasets/<owner>[/<name>]
const HF_DATASET_RE = /^https?:\/\/huggingface\.co\/datasets\/[\w.-]+(\/[\w.-]+)?\/?$/i;

const ARXIV_RE = /^(arxiv:)?\d{4}\.\d{4,5}(v\d+)?$/i;
const HTTPS_RE = /^https:\/\/\S+$/;

const VALID_SOURCES = ["human", "ai_agent", "human_agent"] as const;
const CONSTRUCT_LISTS = [
  "independent",
  "dependent",
  "moderators",
  "mediators",
  "controls",
] as const;

const strings = (v: unknown) =>
  Array.isArray(v) ? v.filter((d): d is string => typeof d === "string").map((d) => d.trim()) : [];

function text(v: unknown, field: string, max: number, errors: FieldError[], required = true) {
  const s = trimmed(v);
  if (required && !s) errors.push({ field, message: `${field} is required` });
  else if (s.length > max)
    errors.push({ field, message: `${field} must be at most ${max} characters` });
  return s;
}

/** Structured constructs (see docs/agent-access.md); pushes field errors. */
export function validateConstructs(value: unknown, errors: FieldError[]): HypothesisConstructs {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push({ field: "constructs", message: "constructs object is required" });
    return value as HypothesisConstructs;
  }
  const c = value as Record<string, unknown>;
  const lists = {} as Record<(typeof CONSTRUCT_LISTS)[number], Construct[]>;
  for (const list of CONSTRUCT_LISTS) {
    const field = `constructs.${list}`;
    const items = c[list] ?? [];
    const min = list === "independent" || list === "dependent" ? 1 : 0;
    if (!Array.isArray(items) || items.length < min || items.length > 8) {
      errors.push({ field, message: `${field} must list ${min}–8 constructs` });
      lists[list] = [];
      continue;
    }
    lists[list] = items.map((item: unknown, i) => {
      const o = (item ?? {}) as Record<string, unknown>;
      const f = `${field}[${i}]`;
      const extraction = trimmed(o.extraction) as Construct["extraction"];
      if (!CONSTRUCT_EXTRACTIONS.includes(extraction)) {
        errors.push({
          field: `${f}.extraction`,
          message: `extraction must be one of ${CONSTRUCT_EXTRACTIONS.join(", ")}`,
        });
      }
      return {
        name: text(o.name, `${f}.name`, 120, errors),
        definition: text(o.definition, `${f}.definition`, 1000, errors),
        operationalization: text(o.operationalization, `${f}.operationalization`, 1000, errors),
        extraction,
      };
    });
  }
  const p = (c.prediction ?? {}) as Record<string, unknown>;
  const direction = trimmed(p.direction) as HypothesisConstructs["prediction"]["direction"];
  if (!PREDICTION_DIRECTIONS.includes(direction)) {
    errors.push({
      field: "constructs.prediction.direction",
      message: `direction must be one of ${PREDICTION_DIRECTIONS.join(", ")}`,
    });
  }
  const expectedEffect = text(
    p.expectedEffect,
    "constructs.prediction.expectedEffect",
    300,
    errors,
    false,
  );
  const datasetIds = strings(c.datasetIds).filter(Boolean);
  if (datasetIds.length > 10) {
    errors.push({ field: "constructs.datasetIds", message: "At most 10 dataset ids" });
  }
  return {
    ...lists,
    prediction: expectedEffect ? { direction, expectedEffect } : { direction },
    unitOfAnalysis: text(c.unitOfAnalysis, "constructs.unitOfAnalysis", 300, errors),
    falsification: text(c.falsification, "constructs.falsification", 1000, errors),
    datasetIds,
  };
}

/**
 * `agent` = token submission: needs problemStatementId + constructs, stricter citations.
 * `body.quick` (human only) makes the rationale optional.
 */
export function validateHypothesis(
  body: Record<string, unknown>,
  agent = false,
): ValidationResult<{
  statement: string;
  rationale: string;
  problemStatement: string;
  problemStatementId: string;
  domains: string[];
  source: string;
  agentName: string | null;
  citationDois: string[];
  relatedHypothesisIds: string[];
  constructs: HypothesisConstructs | null;
  isAnonymous: boolean;
}> {
  const errors: FieldError[] = [];
  const statement = trimmed(body.statement);
  const rationale = trimmed(body.rationale);
  const problemStatement = trimmed(body.problemStatement);
  const domains = Array.isArray(body.domains)
    ? body.domains.filter((d): d is string => typeof d === "string")
    : [];
  const source = trimmed(body.source);
  const agentName = body.agentName ? trimmed(body.agentName) : null;
  const citationDois = Array.isArray(body.citationDois)
    ? body.citationDois.filter((d): d is string => typeof d === "string")
    : [];
  const isAnonymous = !!body.isAnonymous;

  if (!statement) errors.push({ field: "statement", message: "Please provide your hypothesis" });
  else {
    const e = between(statement, 10, 2000, "statement", "Hypothesis");
    if (e) errors.push(e);
  }

  // Quick (one-sentence) submissions from the NeurIPS fast track may omit the rationale.
  const quick = !agent && body.quick === true;
  if (!rationale) {
    if (!quick) errors.push({ field: "rationale", message: "Please provide your rationale" });
  } else {
    const e = between(rationale, 10, 5000, "rationale", "Rationale");
    if (e) errors.push(e);
  }

  const problemStatementId = agent
    ? text(body.problemStatementId, "problemStatementId", 100, errors)
    : "";
  // Agents reference an existing problem statement by id; the route resolves its text.
  if (!agent && !problemStatement)
    errors.push({
      field: "problemStatement",
      message: "Please select or enter a problem statement",
    });
  else if (!agent) {
    const e = between(problemStatement, 5, 500, "problemStatement", "Problem statement");
    if (e) errors.push(e);
  }

  if (domains.length === 0)
    errors.push({ field: "domains", message: "Please select at least one domain" });
  else if (domains.some((d) => !d.trim())) {
    errors.push({ field: "domains", message: "Domain names cannot be empty" });
  }

  if (source && !VALID_SOURCES.includes(source as (typeof VALID_SOURCES)[number])) {
    errors.push({
      field: "source",
      message: "Source must be 'human', 'ai_agent' or 'human_agent'",
    });
  }

  if (agentName) {
    const e = between(agentName, 1, 100, "agentName", "Agent name");
    if (e) errors.push(e);
  }

  for (const doi of citationDois) {
    const valid = agent
      ? DOI_RE.test(doi) || ARXIV_RE.test(doi) || HTTPS_RE.test(doi)
      : !doi || DOI_RE.test(doi) || URL_RE.test(doi);
    if (!valid) {
      errors.push({ field: "citationDois", message: `Invalid DOI or URL: ${doi}` });
      break;
    }
  }

  const relatedHypothesisIds = agent ? [...new Set(strings(body.relatedHypothesisIds))] : [];
  const constructs =
    agent || body.constructs != null ? validateConstructs(body.constructs, errors) : null;
  if (agent && citationDois.length > 20) {
    errors.push({ field: "citationDois", message: "At most 20 citations" });
  }
  if (relatedHypothesisIds.length > 10 || relatedHypothesisIds.some((id) => !id)) {
    errors.push({ field: "relatedHypothesisIds", message: "At most 10 hypothesis ids" });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      statement,
      rationale,
      problemStatement,
      problemStatementId,
      domains,
      source: VALID_SOURCES.includes(source as (typeof VALID_SOURCES)[number]) ? source : "human",
      agentName,
      citationDois,
      relatedHypothesisIds,
      constructs,
      isAnonymous,
    },
  };
}

export function validateComment(body: Record<string, unknown>): ValidationResult<{
  hypothesisId: string;
  content: string;
  doi: string | null;
  parentId: string | null;
}> {
  const errors: FieldError[] = [];
  const hypothesisId = trimmed(body.hypothesisId);
  const content = trimmed(body.content);
  const doi = body.doi ? trimmed(body.doi) : null;
  const parentId = body.parentId ? trimmed(body.parentId) : null;

  if (!hypothesisId) {
    errors.push({ field: "hypothesisId", message: "Invalid hypothesis reference" });
  }

  if (!content) errors.push({ field: "content", message: "Please write a comment" });
  else {
    const e = between(content, 1, 5000, "content", "Comment");
    if (e) errors.push(e);
  }

  if (doi && !DOI_RE.test(doi) && !URL_RE.test(doi)) {
    errors.push({ field: "doi", message: "Please enter a valid DOI (e.g., 10.1234/example)" });
  }

  if (parentId && parentId.length === 0) {
    errors.push({ field: "parentId", message: "Invalid parent comment reference" });
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: { hypothesisId, content, doi, parentId } };
}

const CITATION_RE =
  /^(10\.\d{4,9}\/[^\s]+|https?:\/\/(www\.)?arxiv\.org\/(abs|pdf)\/\d{4}\.\d{4,5}(v\d+)?)$/;

export function validateProfile(body: Record<string, unknown>): ValidationResult<{
  name: string;
  position: string | null;
  scholarUrl: string | null;
  website: string | null;
  bio: string | null;
  orcid: string | null;
  twitterHandle: string | null;
}> {
  const errors: FieldError[] = [];
  const name = trimmed(body.name);
  const position = body.position ? trimmed(body.position) : null;
  const scholarUrl = body.scholarUrl ? trimmed(body.scholarUrl) : null;
  const website = body.website ? trimmed(body.website) : null;
  const bio = body.bio ? trimmed(body.bio) : null;
  const orcid = body.orcid ? trimmed(body.orcid) : null;
  const twitterHandle = body.twitterHandle ? trimmed(body.twitterHandle) : null;

  if (!name) errors.push({ field: "name", message: "Please provide your name" });
  else {
    const e = between(name, 2, 100, "name", "Name");
    if (e) errors.push(e);
  }

  if (position) {
    const e = between(position, 2, 100, "position", "Position");
    if (e) errors.push(e);
  }

  if (scholarUrl && !URL_RE.test(scholarUrl)) {
    errors.push({ field: "scholarUrl", message: "Please enter a valid URL for Google Scholar" });
  }

  if (website && !URL_RE.test(website)) {
    errors.push({ field: "website", message: "Please enter a valid URL for your website" });
  }

  if (bio) {
    const e = between(bio, 1, 500, "bio", "Bio");
    if (e) errors.push(e);
  }

  if (orcid && !ORCID_RE.test(orcid)) {
    errors.push({
      field: "orcid",
      message: "Please enter a valid ORCID (e.g., 0000-0002-1825-0097)",
    });
  }

  if (twitterHandle) {
    const clean = twitterHandle.startsWith("@") ? twitterHandle.slice(1) : twitterHandle;
    if (clean.length < 1 || clean.length > 15 || !/^[a-zA-Z0-9_]+$/.test(clean)) {
      errors.push({ field: "twitterHandle", message: "Please enter a valid X/Twitter handle" });
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: { name, position, scholarUrl, website, bio, orcid, twitterHandle } };
}

export function validateCitation(citation: string): boolean {
  return CITATION_RE.test(citation);
}

export function validateDataset(body: Record<string, unknown>): ValidationResult<{
  name: string;
  huggingfaceUrl: string;
  description: string | null;
  domain: string | null;
  license: string | null;
  foreknowledgeStatus: string;
  unitOfAnalysis: string;
  osf: OsfCharacterization;
}> {
  const errors: FieldError[] = [];

  const name = trimmed(body.name);
  const huggingfaceUrl = trimmed(body.huggingfaceUrl);
  const description = body.description ? trimmed(body.description) : null;
  const domain = body.domain ? trimmed(body.domain) : null;
  const license = body.license ? trimmed(body.license) : null;
  const foreknowledgeStatus = trimmed(body.foreknowledgeStatus);
  const unitOfAnalysis = trimmed(body.unitOfAnalysis);
  const osfInput =
    body.osf && typeof body.osf === "object" ? (body.osf as Record<string, unknown>) : {};
  const tags = Array.isArray((osfInput as Record<string, unknown>).tags)
    ? ((osfInput as Record<string, unknown>).tags as unknown[]).filter(
        (t): t is string => typeof t === "string" && t.trim().length > 0,
      )
    : [];

  if (!name) errors.push({ field: "name", message: "Please provide a dataset name" });
  else {
    const e = between(name, 3, 120, "name", "Name");
    if (e) errors.push(e);
  }

  // Hugging Face URL is validated by shape only (no metadata is scraped).
  if (!huggingfaceUrl)
    errors.push({
      field: "huggingfaceUrl",
      message: "Please provide the Hugging Face dataset URL",
    });
  else if (!HF_DATASET_RE.test(huggingfaceUrl)) {
    errors.push({
      field: "huggingfaceUrl",
      message:
        "Must be a Hugging Face dataset URL (e.g. https://huggingface.co/datasets/owner/name)",
    });
  }

  if (description) {
    const e = between(description, 1, 2000, "description", "Description");
    if (e) errors.push(e);
  }

  if (domain) {
    const e = between(domain, 2, 60, "domain", "Domain");
    if (e) errors.push(e);
  }

  if (!foreknowledgeStatus) {
    errors.push({
      field: "foreknowledgeStatus",
      message: "Please select the foreknowledge status of the data",
    });
  } else if (!FOREKNOWLEDGE_CODES.includes(foreknowledgeStatus)) {
    errors.push({ field: "foreknowledgeStatus", message: "Invalid foreknowledge status" });
  }

  if (!unitOfAnalysis)
    errors.push({ field: "unitOfAnalysis", message: "Please describe the unit of analysis" });
  else {
    const e = between(unitOfAnalysis, 3, 300, "unitOfAnalysis", "Unit of analysis");
    if (e) errors.push(e);
  }

  // OSF prose sections, driven by the shared section metadata so the form,
  // validation, and detail page never drift.
  const osf: Partial<OsfCharacterization> = { tags };
  for (const section of OSF_SECTIONS) {
    const value = trimmed(osfInput[section.key]);
    if (section.required && !value) {
      errors.push({ field: section.key, message: `Please complete "${section.title}"` });
    } else if (value && value.length < section.minLength) {
      errors.push({
        field: section.key,
        message: `"${section.title}" must be at least ${section.minLength} characters`,
      });
    } else if (value.length > 8000) {
      errors.push({ field: section.key, message: `"${section.title}" is too long (max 8000)` });
    }
    if (value) osf[section.key] = value;
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: {
      name,
      huggingfaceUrl: huggingfaceUrl.replace(/\/$/, ""),
      description,
      domain,
      license,
      foreknowledgeStatus,
      unitOfAnalysis,
      osf: osf as OsfCharacterization,
    },
  };
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 256;

/** Trimmed, lowercased email, or null when it is not a plausible address. */
export function parseEmail(value: unknown): string | null {
  const email = trimmed(value).toLowerCase();
  return email && email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

export function passwordError(password: string): FieldError | null {
  if (!password) return { field: "password", message: "Please create a password" };
  if (password.length < PASSWORD_MIN)
    return { field: "password", message: `Password must be at least ${PASSWORD_MIN} characters` };
  if (password.length > PASSWORD_MAX)
    return { field: "password", message: `Password must be at most ${PASSWORD_MAX} characters` };
  return null;
}

export function validateRegistration(body: Record<string, unknown>): ValidationResult<{
  email: string;
  password: string;
  name: string;
}> {
  const errors: FieldError[] = [];
  const email = parseEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const name = trimmed(body.name);

  if (!trimmed(body.email))
    errors.push({ field: "email", message: "Please provide your email address" });
  else if (!email) errors.push({ field: "email", message: "Please enter a valid email address" });

  const pwError = passwordError(password);
  if (pwError) errors.push(pwError);

  if (!name) errors.push({ field: "name", message: "Please provide your name" });
  else {
    const e = between(name, 2, 100, "name", "Name");
    if (e) errors.push(e);
  }

  if (errors.length > 0 || !email) return { ok: false, errors };
  return { ok: true, data: { email, password, name } };
}
