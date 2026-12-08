// Snapshots the hypothesis catalog (hypotheses, their experiments, versions and
// results, the placeholder `reddit_*` submitters, and any problem statements/topics
// they use that research-catalog.json lacks) into scripts/hypotheses.sql.
// Reads with SELECTs only. The output is idempotent: apply it after seed.sql.
//   node scripts/export-hypotheses.mjs            # from production (--remote)
//   node scripts/export-hypotheses.mjs --local    # from the local D1
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({
  options: {
    local: { type: "boolean", default: false },
    "persist-to": { type: "string" },
    output: { type: "string", default: resolve(root, "scripts/hypotheses.sql") },
  },
});

// Every column must be classified so new schema columns fail loudly instead of
// silently dropping out of the snapshot.
const TABLES = {
  topics: {
    update: ["label", "kind", "description", "aliases", "status", "sort_order"],
    insert: ["slug", "created_at", "updated_at"],
    skip: [],
    key: "slug",
  },
  problem_statements: {
    update: ["question", "description", "domain"],
    insert: ["id", "created_at", "updated_at"],
    // Recounted at the end of the snapshot.
    skip: ["hypothesis_count"],
  },
  hypotheses: {
    // Refreshed on re-run: display wording, attribution and citations.
    update: [
      "statement",
      "rationale",
      "source",
      "agent_name",
      "agent_model",
      "domains",
      "problem_statement",
      "submitted_by",
      "is_anonymous",
      "citation_dois",
      "related_hypothesis_ids",
      "constructs",
      "authors",
    ],
    // Inserted once; lifecycle state is never regressed by an older snapshot.
    insert: [
      "id",
      "status",
      "phase",
      "submitted_at",
      "evidence_score",
      "p_value",
      "effect_size",
      "created_at",
      "updated_at",
    ],
    // Volatile arena/comment stats keep their column defaults.
    skip: ["arena_elo", "win_rate", "arena_wins", "arena_total", "comment_count"],
  },
  experiments: {
    update: [
      "problem_statement_id",
      "type",
      "dataset_id",
      "dataset_name",
      "methodology",
      "analysis_plan",
      "osf_link",
      "authors",
      "submitted_by",
      "source",
      "agent_name",
    ],
    insert: [
      "id",
      "hypothesis_id",
      "status",
      "started_at",
      "completed_at",
      "registration_doi",
      "version",
      "created_at",
      "updated_at",
    ],
    skip: [],
  },
  experiment_versions: { update: [], skip: [] },
  experiment_results: { update: [], skip: [], key: "experiment_id" },
};

const wrangler = (sql) => {
  const out = execFileSync(
    "npm",
    [
      "run",
      "-s",
      "wrangler",
      "--",
      "d1",
      "execute",
      "openexperiments-db",
      values.local ? "--local" : "--remote",
      "--json",
      ...(values["persist-to"] ? [`--persist-to=${values["persist-to"]}`] : []),
      `--command=${sql}`,
    ],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const [result] = JSON.parse(out);
  if (!result?.success) throw new Error(`Query failed: ${sql}`);
  return result.results;
};

const literal = (value) => {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Non-finite number: ${value}`);
    return String(value);
  }
  if (typeof value !== "string") throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
  if (value.includes("\0")) throw new Error("NUL byte in exported text");
  return `'${value.replaceAll("'", "''")}'`;
};

const columnsOf = (table) => {
  const actual = wrangler(`SELECT name FROM pragma_table_info('${table}')`).map((r) => r.name);
  const spec = TABLES[table];
  if (!spec.insert) return actual.filter((c) => !spec.skip.includes(c));
  const known = new Set([...spec.update, ...spec.insert, ...spec.skip]);
  const unknown = actual.filter((c) => !known.has(c));
  const missing = [...known].filter((c) => !actual.includes(c));
  if (unknown.length || missing.length) {
    throw new Error(
      `${table}: classify columns in export-hypotheses.mjs (new: ${unknown.join(", ") || "-"}; gone: ${missing.join(", ") || "-"})`,
    );
  }
  return actual.filter((c) => !spec.skip.includes(c));
};

const upsert = (table, columns, rows) => {
  const { update, key = "id" } = TABLES[table];
  const conflict = update.length
    ? `ON CONFLICT(${key}) DO UPDATE SET ${[...update.map((c) => `${c}=excluded.${c}`), "updated_at=excluded.updated_at"].join(", ")} WHERE ${update.map((c) => `${table}.${c} IS NOT excluded.${c}`).join(" OR ")}`
    : `ON CONFLICT(${key}) DO NOTHING`;
  return rows.map(
    (row) =>
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((c) => literal(row[c])).join(", ")}) ${conflict};`,
  );
};

const select = (table, columns, where = "", order = "id") =>
  wrangler(`SELECT ${columns.join(", ")} FROM ${table} ${where} ORDER BY ${order}`);

const catalog = JSON.parse(
  readFileSync(resolve(root, "src/lib/data/research-catalog.json"), "utf8"),
);
const list = (ids) => ids.map(literal).join(", ");
const curatedStatements = catalog.problemStatements.map((ps) => ps.id);
const curatedTopics = catalog.topics.map((topic) => topic.slug);

const hypothesisColumns = columnsOf("hypotheses");
const hypotheses = select("hypotheses", hypothesisColumns);
const experimentColumns = columnsOf("experiments");
const experiments = select("experiments", experimentColumns);
const versionColumns = columnsOf("experiment_versions");
const versions = select("experiment_versions", versionColumns, "", "experiment_id, version");
const resultColumns = columnsOf("experiment_results");
const results = select("experiment_results", resultColumns, "", "experiment_id");

// Problem statements and topics used by hypotheses but absent from research-catalog.json.
const statementColumns = columnsOf("problem_statements");
const statements = select(
  "problem_statements",
  statementColumns,
  `WHERE id NOT IN (${list(curatedStatements)}) AND question IN (SELECT problem_statement FROM hypotheses)`,
);
const questions = new Set([
  ...catalog.problemStatements.map((ps) => ps.question),
  ...statements.map((ps) => ps.question),
]);
const unmatched = [...new Set(hypotheses.map((h) => h.problem_statement))].filter(
  (q) => !questions.has(q),
);
if (unmatched.length) throw new Error(`Hypotheses use unknown questions: ${unmatched.join(" | ")}`);
const domains = [...new Set(statements.map((ps) => ps.domain))].filter(
  (slug) => !curatedTopics.includes(slug),
);
const topicColumns = columnsOf("topics");
const topics = domains.length
  ? select("topics", topicColumns, `WHERE slug IN (${list(domains)})`, "slug")
  : [];
if (topics.length !== domains.length) throw new Error(`Missing topics: ${domains.join(", ")}`);

const submitters = [
  ...new Set(
    [...hypotheses, ...experiments].map((row) => row.submitted_by).filter((id) => id != null),
  ),
];
const placeholders = submitters.filter((id) => id.startsWith("reddit_"));
const realSubmitters = submitters.filter((id) => !id.startsWith("reddit_"));
if (realSubmitters.length) {
  // Real accounts can't be seeded; the FK would fail on a fresh database.
  throw new Error(`Catalog rows reference real accounts: ${realSubmitters.join(", ")}`);
}
const userColumns = ["id", "name", "kind", "created_at", "updated_at"];
const users = placeholders.length
  ? select(
      "users",
      userColumns,
      `WHERE id IN (${list(placeholders)}) AND email IS NULL AND google_id IS NULL`,
    )
  : [];
if (users.length !== placeholders.length) {
  throw new Error("Some reddit_* submitters are missing or are not email-less placeholders.");
}

const sql = [
  "-- Generated by node scripts/export-hypotheses.mjs; do not edit by hand.",
  "-- Snapshot of the hypothesis catalog: current display wording and attribution.",
  "-- Apply after migrations and scripts/seed.sql. Idempotent: refreshes wording/attribution,",
  "-- never touches arena stats, existing accounts, experiment history or results.",
  `-- ${hypotheses.length} hypotheses, ${experiments.length} experiments, ${versions.length} versions, ${results.length} results, ${users.length} placeholder users.`,
  "",
  "-- Topics and problem statements not (yet) in research-catalog.json.",
  ...upsert("topics", topicColumns, topics),
  ...upsert("problem_statements", statementColumns, statements),
  "",
  "-- Anonymous Reddit submitters (no email, cannot sign in).",
  ...users.map(
    (row) =>
      `INSERT INTO users (${userColumns.join(", ")}) VALUES (${userColumns.map((c) => literal(row[c])).join(", ")}) ON CONFLICT(id) DO NOTHING;`,
  ),
  "",
  ...upsert("hypotheses", hypothesisColumns, hypotheses),
  "",
  ...upsert("experiments", experimentColumns, experiments),
  "",
  ...upsert("experiment_versions", versionColumns, versions),
  "",
  ...upsert("experiment_results", resultColumns, results),
  "",
  "UPDATE problem_statements SET hypothesis_count=(SELECT count(*) FROM hypotheses WHERE hypotheses.problem_statement=problem_statements.question);",
  "",
].join("\n");

writeFileSync(values.output, sql);
console.log(
  `Wrote ${values.output}: ${topics.length} topics, ${statements.length} problem statements, ${hypotheses.length} hypotheses, ${experiments.length} experiments, ${versions.length} versions, ${results.length} results, ${users.length} users.`,
);
