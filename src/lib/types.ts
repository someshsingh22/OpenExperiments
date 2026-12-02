import type { DoiCitation } from "@/lib/citation";
import type { OsfCharacterization } from "@/lib/osf";

export type HypothesisStatus = "proposed" | "arena_ranked" | "data_tested" | "field_validated";
export type Phase = "live" | "completed";
export type Source = "human" | "ai_agent" | "human_agent";

export const CONSTRUCT_EXTRACTIONS = [
  "code",
  "llm",
  "vlm",
  "existing_column",
  "human_annotation",
  "new_data",
] as const;
export const PREDICTION_DIRECTIONS = [
  "positive",
  "negative",
  "difference",
  "nonmonotonic",
  "interaction",
  "null_effect",
] as const;

export interface Construct {
  name: string;
  definition: string;
  operationalization: string;
  extraction: (typeof CONSTRUCT_EXTRACTIONS)[number];
}

export interface HypothesisConstructs {
  independent: Construct[];
  dependent: Construct[];
  moderators: Construct[];
  mediators: Construct[];
  controls: Construct[];
  prediction: { direction: (typeof PREDICTION_DIRECTIONS)[number]; expectedEffect?: string };
  unitOfAnalysis: string;
  falsification: string;
  datasetIds: string[];
}
export type Domain = string;

// Stored rows carry `email`; publicAuthors() swaps it for `userId` when the
// email belongs to an account, so account emails never reach clients.
export interface CitationAuthor {
  name: string;
  family?: string;
  given?: string;
  email?: string;
  userId?: string;
}

export interface Hypothesis {
  id: string;
  statement: string;
  rationale: string;
  source: Source;
  agentName?: string;
  domain: Domain[];
  problemStatement: string;
  status: HypothesisStatus;
  phase: Phase;
  submittedAt: string;
  arenaElo?: number;
  evidenceScore?: number;
  pValue?: number;
  effectSize?: number;
  isAnonymous?: boolean;
  submittedBy?: string | null;
  submitterName?: string | null;
  winRate?: number | null;
  commentCount: number;
  experimentCount?: number;
  citationDois: string[];
  relatedHypothesisIds: string[];
  constructs?: HypothesisConstructs;
  authors?: CitationAuthor[];
  agentModel?: string;
  // Present on the personalized feed: why this item was ranked for the viewer.
  reasons?: FeedReason[];
}

export interface FeedReason {
  slug: string;
  via: "interest" | "activity";
}

export interface UserInterests {
  topics: { slug: string; label: string; source: string; weight: number }[];
  intents: string[];
}

/** A published Zenodo version of a hypothesis snapshot. */
export interface HypothesisDoiVersion {
  citation: DoiCitation;
  conceptDoi: string | null;
  recordUrl: string | null;
}

/** The author's unfinished registration; only ever shown to the author. */
export interface HypothesisDoiPending {
  version: number;
  status: "pending" | "failed";
  reservedDoi: string | null;
  lastError: string | null;
}

export interface HypothesisDoiStatus {
  versions: HypothesisDoiVersion[];
  pending: HypothesisDoiPending | null;
  /** True when the viewer is the author and DOI registration is configured. */
  canRegister: boolean;
}

export interface ArenaMatchup {
  id: string;
  hypothesisA: string;
  hypothesisB: string;
  totalVotes: number;
  votesA: number;
  votesB: number;
  votesTie: number;
}

export interface Experiment {
  id: string;
  hypothesisId: string;
  problemStatementId?: string;
  type: "observational" | "survey" | "ab_test" | "pre_registered";
  status: "running" | "completed" | "planned";
  datasetId?: string;
  datasetName: string;
  methodology?: string;
  analysisPlan?: string;
  results?: ExperimentResult;
  submitter?: { id: string; name: string | null; avatarUrl: string | null } | null;
  startedAt: string;
  completedAt?: string;
  osfLink?: string;
  registrationDoi?: string;
  authors?: CitationAuthor[];
  version: number;
  totalVersions?: number;
}

export interface ExperimentResult {
  pValue?: number;
  effectSize?: number;
  confidenceInterval?: [number, number];
  sampleSize?: number;
  summary?: string;
  uplift?: string;
}

export interface ExperimentVersion {
  version: number;
  status: string;
  methodology?: string;
  analysisPlan?: string;
  osfLink?: string;
  results?: Partial<ExperimentResult>;
  changeSummary?: string;
  createdAt: string;
}

export interface ProblemStatement {
  id: string;
  question: string;
  description: string;
  domain: Domain;
  hypothesisCount: number;
  datasets?: Array<{ id: string; name: string; huggingfaceUrl: string }>;
}

export interface Dataset {
  id: string;
  name: string;
  huggingfaceUrl: string;
  // Legacy ML-benchmark fields — nullable; only present on pre-OSF datasets.
  taskDescription?: string | null;
  dataColumnNames?: string[] | null;
  targetColumnName?: string | null;
  description?: string | null;
  domain?: Domain | null;
  // OSF-style scientific characterization.
  license?: string | null;
  foreknowledgeStatus?: string | null;
  unitOfAnalysis?: string | null;
  osfCharacterization?: OsfCharacterization | null;
  createdAt: string;
  problemStatementCount?: number;
  experimentCount?: number;
}

export interface Comment {
  id: string;
  hypothesisId: string;
  body: string;
  doi?: string;
  createdAt: string;
  parentId?: string;
}

export type McpTokenSource = "oauth" | "personal";

export interface McpTokenSummary {
  id: string;
  label: string | null;
  source: McpTokenSource;
  createdAt: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface CreatedMcpToken {
  token: string;
  id: string;
  label: string | null;
  source: "personal";
  createdAt: string | null;
  expiresAt: string | null;
}
