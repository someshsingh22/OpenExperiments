import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  primaryKey,
  foreignKey,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { OsfCharacterization } from "@/lib/osf";
import type { CitationAuthor, HypothesisConstructs } from "@/lib/types";

// -- Phase B tables (defined now for FK references) --

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  googleId: text("google_id").unique(),
  email: text("email").unique(),
  name: text("name"),
  avatarUrl: text("avatar_url"),
  passwordHash: text("password_hash"),
  // Set once the user proves they own `email` (Google's email_verified or an emailed code).
  // Only verified emails may claim author links, DOI rights or ORCID credit.
  emailVerifiedAt: integer("email_verified_at"),
  // Denormalized "; "-joined names from user_affiliations, read by profiles and DOI snapshots.
  affiliation: text("affiliation"),
  position: text("position"),
  scholarUrl: text("scholar_url"),
  website: text("website"),
  bio: text("bio"),
  orcid: text("orcid"),
  twitterHandle: text("twitter_handle"),
  profileCompleted: integer("profile_completed").notNull().default(0),
  // What the user wants to do on the platform, e.g. ["propose", "review"]. See RESEARCH_INTENTS.
  researchIntents: text("research_intents", { mode: "json" }).$type<string[]>(),
  // "event" users come from in-person badge signup: unverified, email NULL, restricted
  // to voting and submitting (see getSession's allowEvent). Never merged into members.
  kind: text("kind").notNull().default("member").$type<"member" | "event">(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const eventParticipants = sqliteTable(
  "event_participants",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id),
    eventSlug: text("event_slug").notNull(),
    // Self-entered or read from a badge QR; never proof of inbox ownership.
    email: text("email").notNull(),
    emailDigest: text("email_digest").notNull(),
    affiliation: text("affiliation").notNull(),
    source: text("source").notNull().$type<"badge" | "manual">(),
    followUpOptIn: integer("follow_up_opt_in").notNull().default(0),
    consentedAt: integer("consented_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [uniqueIndex("idx_event_participants_digest").on(table.eventSlug, table.emailDigest)],
);

export const eventHandoffs = sqliteTable(
  "event_handoffs",
  {
    codeHash: text("code_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_event_handoffs_expires_at").on(table.expiresAt)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("idx_sessions_user_id").on(table.userId),
    index("idx_sessions_expires_at").on(table.expiresAt),
  ],
);

export const mcpAuthCodes = sqliteTable(
  "mcp_auth_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_mcp_auth_codes_expires_at").on(table.expiresAt)],
);

export const mcpTokens = sqliteTable(
  "mcp_tokens",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    label: text("label"),
    source: text("source").notNull().$type<"oauth" | "personal">(),
    expiresAt: integer("expires_at"),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
  },
  (table) => [
    uniqueIndex("idx_mcp_tokens_token_hash").on(table.tokenHash),
    index("idx_mcp_tokens_user_id").on(table.userId),
    index("idx_mcp_tokens_expires_at").on(table.expiresAt),
  ],
);

// -- Phase A tables --

export const hypotheses = sqliteTable(
  "hypotheses",
  {
    id: text("id").primaryKey(),
    statement: text("statement").notNull(),
    rationale: text("rationale").notNull(),
    source: text("source").notNull(), // "human" | "ai_agent" | "human_agent"
    agentName: text("agent_name"),
    domains: text("domains", { mode: "json" }).notNull().$type<string[]>(),
    problemStatement: text("problem_statement").notNull(),
    status: text("status").notNull(), // "proposed" | "arena_ranked" | "data_tested" | "field_validated"
    phase: text("phase").notNull(), // "live" | "completed"
    submittedAt: integer("submitted_at").notNull(),
    submittedBy: text("submitted_by").references(() => users.id),
    arenaElo: integer("arena_elo"),
    evidenceScore: integer("evidence_score"),
    pValue: real("p_value"),
    effectSize: real("effect_size"),
    isAnonymous: integer("is_anonymous").notNull().default(0),
    winRate: integer("win_rate"),
    arenaWins: integer("arena_wins").default(0),
    arenaTotal: integer("arena_total").default(0),
    commentCount: integer("comment_count").notNull().default(0),
    citationDois: text("citation_dois", { mode: "json" }).notNull().$type<string[]>(),
    relatedHypothesisIds: text("related_hypothesis_ids", { mode: "json" })
      .notNull()
      .$type<string[]>(),
    constructs: text("constructs", { mode: "json" }).$type<HypothesisConstructs>(),
    // Model behind agentName, e.g. "Claude Sonnet 5.5". Agents are credited in a note, never as authors.
    agentModel: text("agent_model"),
    // Human authors in citation order; emails are resolved to profiles at read time (src/lib/authors.ts).
    authors: text("authors", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<CitationAuthor[]>(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_hypotheses_status").on(table.status),
    index("idx_hypotheses_phase").on(table.phase),
    index("idx_hypotheses_submitted_at_id").on(table.submittedAt, table.id),
    index("idx_hypotheses_submitted_by_created_at_id").on(
      table.submittedBy,
      table.createdAt,
      table.id,
    ),
    index("idx_hypotheses_phase_submitted_at_id").on(table.phase, table.submittedAt, table.id),
    index("idx_hypotheses_win_rate_id").on(table.winRate, table.id),
    index("idx_hypotheses_phase_win_rate_id").on(table.phase, table.winRate, table.id),
    index("idx_hypotheses_arena_elo").on(table.arenaElo),
  ],
);

// One row per Zenodo version of a hypothesis snapshot. Rows are never deleted:
// a published DOI is permanent. `status` drives a resumable mint state machine.
export const hypothesisDois = sqliteTable(
  "hypothesis_dois",
  {
    id: text("id").primaryKey(),
    hypothesisId: text("hypothesis_id")
      .notNull()
      .references(() => hypotheses.id),
    version: integer("version").notNull(),
    status: text("status").notNull(), // "pending" | "published" | "failed"
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id),
    snapshot: text("snapshot").notNull(), // JSON HypothesisSnapshot frozen at request time
    depositionId: integer("deposition_id"),
    doi: text("doi"), // reserved while pending, registered once published
    conceptDoi: text("concept_doi"),
    recordUrl: text("record_url"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    lockedUntil: integer("locked_until"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    publishedAt: integer("published_at"),
  },
  (table) => [
    uniqueIndex("idx_hypothesis_dois_hypothesis_version").on(table.hypothesisId, table.version),
  ],
);

export const problemStatements = sqliteTable(
  "problem_statements",
  {
    id: text("id").primaryKey(),
    question: text("question").notNull(),
    description: text("description").notNull(),
    domain: text("domain").notNull(), // "persuasion" | "memorability"
    hypothesisCount: integer("hypothesis_count").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_problem_statements_domain").on(table.domain),
    uniqueIndex("idx_problem_statements_question").on(table.question),
  ],
);

export const datasets = sqliteTable(
  "datasets",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    huggingfaceUrl: text("huggingface_url").notNull(),
    // Legacy ML-benchmark framing — deprecated in favor of the OSF-style
    // scientific characterization below. Kept nullable for back-compat reads.
    taskDescription: text("task_description"),
    dataColumnNames: text("data_column_names", { mode: "json" }).$type<string[]>(),
    targetColumnName: text("target_column_name"),
    description: text("description"),
    domain: text("domain"), // nullable — "persuasion" | "memorability"
    // OSF-style scientific characterization: the dataset as a research
    // instrument. Prose answers live in the JSON blob; a few fields are
    // promoted to indexed columns for filtering and display.
    osfCharacterization: text("osf_characterization", {
      mode: "json",
    }).$type<OsfCharacterization>(),
    license: text("license"),
    foreknowledgeStatus: text("foreknowledge_status"), // OSF foreknowledge code
    unitOfAnalysis: text("unit_of_analysis"),
    submittedBy: text("submitted_by").references(() => users.id),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_datasets_domain").on(table.domain),
    index("idx_datasets_submitted_by").on(table.submittedBy),
    index("idx_datasets_license").on(table.license),
    index("idx_datasets_foreknowledge").on(table.foreknowledgeStatus),
  ],
);

export const datasetProblemStatements = sqliteTable(
  "dataset_problem_statements",
  {
    datasetId: text("dataset_id")
      .notNull()
      .references(() => datasets.id, { onDelete: "cascade" }),
    problemStatementId: text("problem_statement_id")
      .notNull()
      .references(() => problemStatements.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.datasetId, table.problemStatementId] }),
    index("idx_dps_dataset_id").on(table.datasetId),
    index("idx_dps_ps_id").on(table.problemStatementId),
  ],
);

export const experiments = sqliteTable(
  "experiments",
  {
    id: text("id").primaryKey(),
    hypothesisId: text("hypothesis_id")
      .notNull()
      .references(() => hypotheses.id),
    problemStatementId: text("problem_statement_id"),
    type: text("type").notNull(), // "observational" | "survey" | "ab_test" | "pre_registered"
    status: text("status").notNull(), // "running" | "completed" | "planned"
    datasetId: text("dataset_id").references(() => datasets.id),
    datasetName: text("dataset_name").notNull(),
    methodology: text("methodology"),
    analysisPlan: text("analysis_plan"),
    startedAt: integer("started_at").notNull(),
    completedAt: integer("completed_at"),
    osfLink: text("osf_link"),
    // DOI of the OSF registration at osfLink; cleared whenever osfLink changes.
    registrationDoi: text("registration_doi"),
    authors: text("authors", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<CitationAuthor[]>(),
    submittedBy: text("submitted_by").references(() => users.id),
    source: text("source"), // "human" | "human_agent" | "ai_agent"; null = legacy/human
    agentName: text("agent_name"),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_experiments_hypothesis_started_at_id").on(
      table.hypothesisId,
      table.startedAt,
      table.id,
    ),
    index("idx_experiments_started_at_id").on(table.startedAt, table.id),
    index("idx_experiments_submitted_by").on(table.submittedBy),
    index("idx_experiments_status").on(table.status),
    index("idx_experiments_dataset_id").on(table.datasetId),
  ],
);

export const experimentVersions = sqliteTable(
  "experiment_versions",
  {
    id: text("id").primaryKey(),
    experimentId: text("experiment_id")
      .notNull()
      .references(() => experiments.id),
    version: integer("version").notNull(),
    status: text("status").notNull(),
    methodology: text("methodology"),
    analysisPlan: text("analysis_plan"),
    osfLink: text("osf_link"),
    pValue: real("p_value"),
    effectSize: real("effect_size"),
    sampleSize: integer("sample_size"),
    confidenceIntervalLow: real("confidence_interval_low"),
    confidenceIntervalHigh: real("confidence_interval_high"),
    summary: text("summary"),
    changeSummary: text("change_summary"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("idx_exp_versions_experiment_id").on(table.experimentId),
    uniqueIndex("idx_exp_versions_exp_version").on(table.experimentId, table.version),
  ],
);

export const experimentResults = sqliteTable("experiment_results", {
  experimentId: text("experiment_id")
    .primaryKey()
    .references(() => experiments.id),
  pValue: real("p_value").notNull(),
  effectSize: real("effect_size").notNull(),
  confidenceIntervalLow: real("confidence_interval_low").notNull(),
  confidenceIntervalHigh: real("confidence_interval_high").notNull(),
  sampleSize: integer("sample_size").notNull(),
  summary: text("summary").notNull(),
  uplift: text("uplift"),
  createdAt: integer("created_at").notNull(),
});

export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    hypothesisId: text("hypothesis_id")
      .notNull()
      .references(() => hypotheses.id),
    userId: text("user_id").references(() => users.id),
    body: text("body").notNull(),
    doi: text("doi"),
    parentId: text("parent_id"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("idx_comments_hypothesis_id").on(table.hypothesisId),
    index("idx_comments_user_id").on(table.userId),
    index("idx_comments_parent_id").on(table.parentId),
  ],
);

export const arenaMatchups = sqliteTable(
  "arena_matchups",
  {
    id: text("id").primaryKey(),
    hypothesisAId: text("hypothesis_a_id")
      .notNull()
      .references(() => hypotheses.id),
    hypothesisBId: text("hypothesis_b_id")
      .notNull()
      .references(() => hypotheses.id),
    totalVotes: integer("total_votes").notNull().default(0),
    votesA: integer("votes_a").notNull().default(0),
    votesB: integer("votes_b").notNull().default(0),
    votesTie: integer("votes_tie").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  // Lookups by either hypothesis column (pair dedup, per-hypothesis history)
  // use these; index both plus the composite pair so SQLite can resolve pair
  // lookups directly without intersecting two single-column indexes.
  (table) => [
    index("idx_arena_matchups_hyp_a").on(table.hypothesisAId),
    index("idx_arena_matchups_hyp_b").on(table.hypothesisBId),
    index("idx_arena_matchups_hyp_a_hyp_b").on(table.hypothesisAId, table.hypothesisBId),
  ],
);

export const arenaVotes = sqliteTable(
  "arena_votes",
  {
    id: text("id").primaryKey(),
    matchupId: text("matchup_id")
      .notNull()
      .references(() => arenaMatchups.id),
    userId: text("user_id").references(() => users.id), // nullable for anonymous
    voterIpHash: text("voter_ip_hash"), // hashed IP for anonymous dedup
    vote: text("vote").notNull(), // "a" | "b" | "tie" | "both_weak"
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("idx_arena_votes_matchup_id").on(table.matchupId),
    index("idx_arena_votes_user_id").on(table.userId),
    // Trending in Explore counts votes over a recent window.
    index("idx_arena_votes_created_at").on(table.createdAt),
    uniqueIndex("idx_arena_votes_ip_matchup").on(table.matchupId, table.voterIpHash),
    // Enforce one vote per authenticated user per matchup at the DB level.
    // Partial (user_id IS NOT NULL) so anonymous rows — deduped by the IP
    // index above — don't collide on NULL user_id.
    uniqueIndex("idx_arena_votes_user_matchup")
      .on(table.matchupId, table.userId)
      .where(sql`${table.userId} IS NOT NULL`),
  ],
);

// Temporary machine judgments never enter arena_votes or human ranking counters.
export const arenaLlmCampaigns = sqliteTable("arena_llm_campaigns", {
  id: text("id").primaryKey(),
  enabled: integer("enabled").notNull().default(1),
  expiresAt: integer("expires_at").notNull(),
  threshold: integer("threshold").notNull().default(12),
  judges: text("judges").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const arenaLlmPairs = sqliteTable(
  "arena_llm_pairs",
  {
    campaignId: text("campaign_id")
      .notNull()
      .references(() => arenaLlmCampaigns.id, { onDelete: "cascade" }),
    pairId: text("pair_id").notNull(),
    hypothesisAId: text("hypothesis_a_id")
      .notNull()
      .references(() => hypotheses.id, { onDelete: "cascade" }),
    hypothesisBId: text("hypothesis_b_id")
      .notNull()
      .references(() => hypotheses.id, { onDelete: "cascade" }),
    statementA: text("statement_a").notNull(),
    statementB: text("statement_b").notNull(),
    problemStatement: text("problem_statement").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.campaignId, table.pairId] })],
);

export const arenaLlmVotes = sqliteTable(
  "arena_llm_votes",
  {
    campaignId: text("campaign_id").notNull(),
    pairId: text("pair_id").notNull(),
    family: text("family").notNull(),
    model: text("model").notNull(),
    vote: text("vote", { enum: ["a", "b", "tie", "both_weak"] }).notNull(),
    reason: text("reason").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.pairId, table.family] }),
    foreignKey({
      columns: [table.campaignId, table.pairId],
      foreignColumns: [arenaLlmPairs.campaignId, arenaLlmPairs.pairId],
    }).onDelete("cascade"),
  ],
);

export const stars = sqliteTable(
  "stars",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    hypothesisId: text("hypothesis_id")
      .notNull()
      .references(() => hypotheses.id),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.hypothesisId] }),
    index("idx_stars_user_id").on(table.userId),
    index("idx_stars_hypothesis_id").on(table.hypothesisId),
  ],
);

// -- Personalization --

// Controlled interest vocabulary. Slugs match the values stored in
// hypotheses.domains / problem_statements.domain so interests can rank them.
// Curated rows come from research-catalog.json; "proposed" rows await review.
export const topics = sqliteTable(
  "topics",
  {
    slug: text("slug").primaryKey(),
    label: text("label").notNull(),
    kind: text("kind").notNull().default("domain"), // "domain" (more facets later)
    description: text("description").notNull(),
    aliases: text("aliases", { mode: "json" })
      .notNull()
      .default(sql`'[]'`)
      .$type<string[]>(),
    status: text("status").notNull().default("active"), // "active" | "proposed" | "retired"
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("idx_topics_status_sort").on(table.status, table.sortOrder)],
);

// Explicit interests a user (or their agent, later) chose. Implicit interest
// from stars/comments/submissions is derived at read time, not stored here.
export const userInterests = sqliteTable(
  "user_interests",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicSlug: text("topic_slug")
      .notNull()
      .references(() => topics.slug, { onDelete: "cascade" }),
    weight: real("weight").notNull().default(1),
    source: text("source").notNull(), // "onboarding" | "profile" | "agent"
    rationale: text("rationale"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.topicSlug] }),
    index("idx_user_interests_topic").on(table.topicSlug),
  ],
);

// Free-text interests that did not match the vocabulary; reviewed and
// promoted into `topics` once enough people ask for the same thing.
export const topicSuggestions = sqliteTable(
  "topic_suggestions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    normalized: text("normalized").notNull(),
    source: text("source").notNull(), // "onboarding" | "profile" | "agent"
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_topic_suggestions_user_normalized").on(table.userId, table.normalized),
    index("idx_topic_suggestions_normalized").on(table.normalized),
  ],
);

export type EmailCodePurpose = "signup" | "verify" | "reset" | "affiliation";
export interface EmailCodePayload {
  name?: string;
  passwordHash?: string;
}

// One pending 6-digit code per (purpose, email); issuing a new one replaces the old.
// Signup codes carry the pending account in `payload`, so no user row exists until
// the email is verified.
export const emailCodes = sqliteTable(
  "email_codes",
  {
    id: text("id").primaryKey(),
    purpose: text("purpose").notNull().$type<EmailCodePurpose>(),
    email: text("email").notNull(),
    userId: text("user_id").references(() => users.id),
    codeHash: text("code_hash").notNull(),
    payload: text("payload", { mode: "json" }).$type<EmailCodePayload>(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_email_codes_purpose_email").on(table.purpose, table.email),
    index("idx_email_codes_expires_at").on(table.expiresAt),
  ],
);

// Verified institutional emails. Each address belongs to at most one account and
// counts as that account's email when matching hypothesis/experiment authors.
export const userAffiliations = sqliteTable(
  "user_affiliations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    email: text("email").notNull(),
    verifiedAt: integer("verified_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_user_affiliations_email").on(table.email),
    index("idx_user_affiliations_user_id").on(table.userId),
  ],
);

// Fixed-window request counters keyed by bucket + SHA-256 of the client IP.
export const rateLimits = sqliteTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull(),
  },
  (table) => [index("idx_rate_limits_window_start").on(table.windowStart)],
);
