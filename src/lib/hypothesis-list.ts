import type { getDB } from "@/db";
import { hypotheses, comments, experiments, problemStatements } from "@/db/schema";
import { eq, and, or, like, sql, inArray, type SQL } from "drizzle-orm";

type DB = ReturnType<typeof getDB>;

/** Filters shared by the public listing and the personalized feed. */
export function listConditions(db: DB, params: URLSearchParams): SQL | undefined {
  const domain = params.get("domain");
  const phase = params.get("phase");
  const status = params.get("status");
  const search = params.get("search");
  const problemStatementId = params.get("problemStatementId");

  const conditions: SQL[] = [];
  if (phase) conditions.push(eq(hypotheses.phase, phase));
  if (status) conditions.push(eq(hypotheses.status, status));
  if (search) {
    const term = `%${search}%`;
    conditions.push(
      or(
        like(hypotheses.statement, term),
        like(hypotheses.rationale, term),
        like(hypotheses.problemStatement, term),
      )!,
    );
  }
  if (domain) {
    conditions.push(like(hypotheses.domains, `%"${domain}"%`));
  }
  if (problemStatementId) {
    conditions.push(
      inArray(
        hypotheses.problemStatement,
        db
          .select({ question: problemStatements.question })
          .from(problemStatements)
          .where(eq(problemStatements.id, problemStatementId)),
      ),
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

/** Live comment and experiment counts for the given hypotheses, in one batch. */
export async function loadListCounts(
  db: DB,
  hypothesisIds: string[],
): Promise<{ commentCounts: Map<string, number>; experimentCounts: Map<string, number> }> {
  const commentCounts = new Map<string, number>();
  const experimentCounts = new Map<string, number>();
  if (hypothesisIds.length > 0) {
    const [ccRows, ecRows] = await db.batch([
      db
        .select({
          hypothesisId: comments.hypothesisId,
          count: sql<number>`count(*)`,
        })
        .from(comments)
        .where(inArray(comments.hypothesisId, hypothesisIds))
        .groupBy(comments.hypothesisId),
      db
        .select({
          hypothesisId: experiments.hypothesisId,
          count: sql<number>`count(*)`,
        })
        .from(experiments)
        .where(inArray(experiments.hypothesisId, hypothesisIds))
        .groupBy(experiments.hypothesisId),
    ]);
    for (const r of ccRows) commentCounts.set(r.hypothesisId, r.count);
    for (const r of ecRows) experimentCounts.set(r.hypothesisId, r.count);
  }
  return { commentCounts, experimentCounts };
}

/** Full hypothesis rows plus live comment and experiment counts in one batch. */
export async function loadHypothesesWithCounts(
  db: DB,
  hypothesisIds: string[],
): Promise<{
  rows: (typeof hypotheses.$inferSelect)[];
  commentCounts: Map<string, number>;
  experimentCounts: Map<string, number>;
}> {
  const commentCounts = new Map<string, number>();
  const experimentCounts = new Map<string, number>();
  if (hypothesisIds.length === 0) {
    return { rows: [], commentCounts, experimentCounts };
  }
  const [rows, ccRows, ecRows] = await db.batch([
    db.select().from(hypotheses).where(inArray(hypotheses.id, hypothesisIds)),
    db
      .select({
        hypothesisId: comments.hypothesisId,
        count: sql<number>`count(*)`,
      })
      .from(comments)
      .where(inArray(comments.hypothesisId, hypothesisIds))
      .groupBy(comments.hypothesisId),
    db
      .select({
        hypothesisId: experiments.hypothesisId,
        count: sql<number>`count(*)`,
      })
      .from(experiments)
      .where(inArray(experiments.hypothesisId, hypothesisIds))
      .groupBy(experiments.hypothesisId),
  ]);
  for (const r of ccRows) commentCounts.set(r.hypothesisId, r.count);
  for (const r of ecRows) experimentCounts.set(r.hypothesisId, r.count);
  return { rows, commentCounts, experimentCounts };
}

// Viewer-independent: anonymous hypotheses always hide the author, regardless
// of who is asking, because the public listing is served from a shared cache.
export function serializeListHypothesis(
  row: typeof hypotheses.$inferSelect,
  commentCounts?: Map<string, number>,
  experimentCounts?: Map<string, number>,
) {
  const isAnon = row.isAnonymous === 1;
  return {
    id: row.id,
    statement: row.statement,
    rationale: row.rationale,
    source: row.source,
    agentName: row.agentName,
    domain: row.domains,
    problemStatement: row.problemStatement,
    status: row.status,
    phase: row.phase,
    submittedAt: new Date(row.submittedAt * 1000).toISOString().split("T")[0],
    submittedBy: isAnon ? null : row.submittedBy,
    isAnonymous: isAnon,
    arenaElo: row.arenaElo,
    evidenceScore: row.evidenceScore,
    pValue: row.pValue,
    effectSize: row.effectSize,
    commentCount: commentCounts ? (commentCounts.get(row.id) ?? 0) : row.commentCount,
    experimentCount: experimentCounts?.get(row.id) ?? 0,
    citationDois: row.citationDois,
    relatedHypothesisIds: row.relatedHypothesisIds,
  };
}

export function parsePagination(
  params: URLSearchParams,
): { ok: true; limit: number; offset: number } | { ok: false; response: Response } {
  const limitParam = params.get("limit");
  const offsetParam = params.get("offset");
  const limit = limitParam === null ? 50 : Number(limitParam);
  const offset = offsetParam === null ? 0 : Number(offsetParam);
  const errors: { field: string; message: string }[] = [];
  if (
    (limitParam !== null && !/^\d+$/.test(limitParam)) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    errors.push({ field: "limit", message: "limit must be an integer between 1 and 100." });
  }
  if (
    (offsetParam !== null && !/^\d+$/.test(offsetParam)) ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    errors.push({ field: "offset", message: "offset must be a nonnegative safe integer." });
  }
  if (errors.length > 0) {
    return {
      ok: false,
      response: Response.json({ error: "Invalid pagination parameters", errors }, { status: 400 }),
    };
  }
  return { ok: true, limit, offset };
}
