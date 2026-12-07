import type {
  Hypothesis,
  Experiment,
  ExperimentVersion,
  Comment,
  ProblemStatement,
  Dataset,
  McpTokenSummary,
  CreatedMcpToken,
  UserInterests,
} from "./types";
import type { Topic } from "./topics";
import type { OsfCharacterization } from "./osf";
import { STAR_BATCH_LIMIT } from "./star-batch";
import type { ArenaFilters } from "./arena-pairing";
import type { ArenaAlignment } from "./llm-alignment";

const BASE = "";

async function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${url}`, options);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

// Hypotheses
export async function getHypotheses(params?: {
  domain?: string;
  phase?: string;
  status?: string;
  sort?: string;
  search?: string;
  problemStatementId?: string;
  limit?: number;
  offset?: number;
  ids?: string;
}): Promise<{ data: Hypothesis[]; total: number }> {
  const query = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") query.set(k, String(v));
    });
  }
  const qs = query.toString();
  return fetchJSON(`/api/hypotheses${qs ? `?${qs}` : ""}`);
}

// Personalized feed for the signed-in viewer (never shared-cached).
export async function getForYouHypotheses(
  params?: {
    domain?: string;
    phase?: string;
    search?: string;
    problemStatementId?: string;
    limit?: number;
    offset?: number;
  },
  options?: { signal?: AbortSignal },
): Promise<{ data: Hypothesis[]; total: number; personalized: boolean }> {
  const query = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") query.set(k, String(v));
    });
  }
  const qs = query.toString();
  return fetchJSON(`/api/hypotheses/for-you${qs ? `?${qs}` : ""}`, options);
}

export async function getHypothesis(id: string): Promise<{
  data: Hypothesis;
  experiments: Experiment[];
  comments: Comment[];
}> {
  return fetchJSON(`/api/hypotheses/${id}`);
}

export async function submitHypothesis(data: {
  statement: string;
  rationale: string;
  problemStatement: string;
  domains: string[];
  source: string;
  agentName?: string;
  citationDois?: string[];
  isAnonymous?: boolean;
}): Promise<{ data: { id: string } }> {
  const res = await fetch(`${BASE}/api/hypotheses`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const parsed = err as { error?: string; errors?: { field: string; message: string }[] };
    if (parsed.errors?.length) {
      throw new Error(parsed.errors.map((e) => e.message).join(". "));
    }
    throw new Error(parsed.error || `API error: ${res.status}`);
  }
  return res.json();
}

export async function addCitation(
  hypothesisId: string,
  citation: string,
): Promise<{ data: { citationDois: string[] } }> {
  const res = await fetch(`${BASE}/api/hypotheses/${hypothesisId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addCitation: citation }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

// Comments (write)
export async function postComment(data: {
  hypothesisId: string;
  content: string;
  doi?: string;
  parentId?: string;
}): Promise<{
  data: Comment & { author: { id: string; name: string | null; avatarUrl: string | null } };
}> {
  const res = await fetch(`${BASE}/api/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

// Experiments
export async function getExperiments(hypothesisId?: string): Promise<{ data: Experiment[] }> {
  const qs = hypothesisId ? `?hypothesisId=${hypothesisId}` : "";
  return fetchJSON(`/api/experiments${qs}`);
}

export async function getExperiment(
  id: string,
  version?: number,
): Promise<{
  data: Experiment;
  hypothesis: {
    id: string;
    statement: string;
    status: string;
    phase: string;
    domains: string[];
  } | null;
  versions?: ExperimentVersion[];
}> {
  const qs = version ? `?version=${version}` : "";
  return fetchJSON(`/api/experiments/${id}${qs}`);
}

// Problem Statements
export async function getProblemStatements(
  params?: { includeDatasets?: boolean },
  options?: { signal?: AbortSignal },
): Promise<{ data: ProblemStatement[] }> {
  const qs = params?.includeDatasets ? "?includeDatasets=true" : "";
  return fetchJSON(`/api/problem-statements${qs}`, options);
}

// Datasets
export async function getDatasets(params?: { domain?: string }): Promise<{ data: Dataset[] }> {
  const query = new URLSearchParams();
  if (params?.domain) query.set("domain", params.domain);
  const qs = query.toString();
  return fetchJSON(`/api/datasets${qs ? `?${qs}` : ""}`);
}

export async function getDataset(id: string): Promise<{
  data: Dataset;
  problemStatements: Array<{
    id: string;
    question: string;
    domain: string;
    hypothesisCount: number;
  }>;
  experiments: Array<{
    id: string;
    hypothesisId: string;
    type: string;
    status: string;
    methodology: string;
    startedAt: string;
  }>;
}> {
  return fetchJSON(`/api/datasets/${id}`);
}

export async function submitDataset(data: {
  name: string;
  huggingfaceUrl: string;
  description?: string;
  domain?: string;
  license?: string;
  foreknowledgeStatus: string;
  unitOfAnalysis: string;
  osf: OsfCharacterization;
}): Promise<{ data: { id: string } }> {
  const res = await fetch(`${BASE}/api/datasets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const parsed = err as { error?: string; errors?: { field: string; message: string }[] };
    if (parsed.errors?.length) {
      throw new Error(parsed.errors.map((e) => e.message).join(". "));
    }
    throw new Error(parsed.error || `API error: ${res.status}`);
  }
  return res.json();
}

// Submit Experiment
export async function submitExperiment(data: {
  hypothesisId: string;
  problemStatementId?: string;
  type: string;
  datasetId?: string;
  datasetName?: string;
  status?: string;
  methodology?: string;
  analysisPlan?: string;
  osfLink?: string;
  results?: {
    pValue?: number;
    effectSize?: number;
    sampleSize?: number;
    confidenceIntervalLow?: number;
    confidenceIntervalHigh?: number;
    summary?: string;
  };
}): Promise<{ data: { id: string } }> {
  const res = await fetch(`${BASE}/api/experiments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

// Update Experiment
export async function updateExperiment(
  id: string,
  data: {
    status?: string;
    methodology?: string;
    analysisPlan?: string;
    osfLink?: string;
    results?: {
      pValue?: number;
      effectSize?: number;
      sampleSize?: number;
      confidenceIntervalLow?: number;
      confidenceIntervalHigh?: number;
      summary?: string;
    };
    changeSummary?: string;
  },
): Promise<{ data: { id: string; version: number } }> {
  const res = await fetch(`${BASE}/api/experiments/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

// Arena
export function getArenaAlignment(options?: { signal?: AbortSignal }): Promise<{
  data: ArenaAlignment;
}> {
  return fetchJSON("/api/arena/alignment", { ...options, cache: "no-store" });
}

export interface TemporaryLlmVotes {
  campaignId: string;
  expiresAt: number;
  totalVotes: number;
  votes: { family: string; label: string; model: string; vote: string }[];
}

export function getTemporaryLlmVotes(
  matchupId: string,
  options?: { signal?: AbortSignal },
): Promise<{ data: TemporaryLlmVotes | null }> {
  return fetchJSON(`/api/arena/llm?${new URLSearchParams({ matchupId })}`, {
    ...options,
    cache: "no-store",
  });
}

export interface LlmVoteSummary {
  active: boolean;
  totalVotes: number;
  hypotheses: Record<string, number>;
  expiresAt: number | null;
}

let llmSummaryRequest: Promise<{ data: LlmVoteSummary }> | undefined;
let llmSummaryFetchedAt = 0;

// All hypothesis cards share one public count request, never one request per card.
export function getLlmVoteSummary(): Promise<{ data: LlmVoteSummary }> {
  if (!llmSummaryRequest || Date.now() - llmSummaryFetchedAt > 60_000) {
    llmSummaryFetchedAt = Date.now();
    llmSummaryRequest = fetchJSON<{ data: LlmVoteSummary }>("/api/arena/llm-summary").catch(
      (error: unknown) => {
        llmSummaryRequest = undefined;
        throw error;
      },
    );
  }
  return llmSummaryRequest;
}

export async function getMatchup(params: ArenaFilters = {}): Promise<{
  data: {
    id: string;
    totalVotes: number;
    votesA: number;
    votesB: number;
    votesTie: number;
    llmVoteCount?: number;
    hypothesisA: { id: string; statement: string; domain: string[]; arenaElo: number | null };
    hypothesisB: { id: string; statement: string; domain: string[]; arenaElo: number | null };
  } | null;
}> {
  const query = new URLSearchParams();
  for (const domain of params.domains ?? []) query.append("domain", domain);
  const qs = query.toString();
  const res = await fetch(`/api/arena/matchup${qs ? `?${qs}` : ""}`);
  if (res.status === 404) return { data: null };
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function getArenaRankings(): Promise<{
  data: {
    id: string;
    statement: string;
    domain: string[];
    rating: number;
    winRate: number;
    battles: number;
  }[];
}> {
  return fetchJSON("/api/arena/rankings");
}

export async function castVote(
  matchupId: string,
  vote: "a" | "b" | "tie" | "both_weak",
): Promise<{
  data: { id: string; totalVotes: number; votesA: number; votesB: number; votesTie: number };
}> {
  const res = await fetch(`${BASE}/api/arena/vote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ matchupId, vote }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

// Stars
export async function toggleStar(
  hypothesisId: string,
): Promise<{ data: { count: number; starred: boolean } }> {
  const res = await fetch(`${BASE}/api/hypotheses/${hypothesisId}/star`, {
    method: "POST",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

export async function getStarsBatch(
  ids: string[],
): Promise<{ data: Record<string, { count: number; starred: boolean }> }> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const data: Record<string, { count: number; starred: boolean }> = {};
  for (let offset = 0; offset < uniqueIds.length; offset += STAR_BATCH_LIMIT) {
    const query = new URLSearchParams({
      ids: uniqueIds.slice(offset, offset + STAR_BATCH_LIMIT).join(","),
    });
    const batch = await fetchJSON<{ data: typeof data }>(`/api/hypotheses/stars?${query}`);
    Object.assign(data, batch.data);
  }
  return { data };
}

// Profile update
export async function updateProfile(
  userId: string,
  data: {
    name?: string;
    position?: string;
    scholarUrl?: string;
    website?: string;
    bio?: string;
    orcid?: string;
    twitterHandle?: string;
  },
): Promise<{ ok: boolean }> {
  const res = await fetch(`${BASE}/api/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const parsed = err as { error?: string; errors?: { field: string; message: string }[] };
    if (parsed.errors?.length) {
      throw new Error(parsed.errors.map((e) => e.message).join(". "));
    }
    throw new Error(parsed.error || `API error: ${res.status}`);
  }
  return res.json();
}

export async function getMcpTokens(): Promise<{ data: McpTokenSummary[] }> {
  return fetchJSON("/api/auth/mcp/tokens");
}

export async function createMcpToken(data: {
  label?: string;
  expiresInDays?: 7 | 30 | 90 | 365 | null;
}): Promise<CreatedMcpToken> {
  const res = await fetch(`${BASE}/api/auth/mcp/tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

export async function revokeMcpToken(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`${BASE}/api/auth/mcp/tokens/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `API error: ${res.status}`);
  }
  return res.json();
}

// Interests
export async function getTopics(): Promise<{ data: Topic[] }> {
  return fetchJSON("/api/topics");
}

export async function getInterests(): Promise<{ data: UserInterests }> {
  return fetchJSON("/api/interests");
}

export async function saveInterests(data: {
  topics: string[];
  intents: string[];
  freeText?: string;
  source: "onboarding" | "profile";
}): Promise<{ data: UserInterests; matchedFromText: string[]; suggested: string[] }> {
  const res = await fetch(`${BASE}/api/interests`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const parsed = err as { error?: string; errors?: { field: string; message: string }[] };
    if (parsed.errors?.length) {
      throw new Error(parsed.errors.map((e) => e.message).join(". "));
    }
    throw new Error(parsed.error || `API error: ${res.status}`);
  }
  return res.json();
}
