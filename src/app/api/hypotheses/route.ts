export const runtime = "edge";

import { getDB } from "@/db";
import { withTraffic } from "@/lib/analytics/with-traffic";
import { hypotheses, comments, experiments, problemStatements } from "@/db/schema";
import { eq, and, or, like, desc, gt, sql, inArray, type SQL } from "drizzle-orm";
import { validateHypothesis } from "@/lib/validation";
import { invalidateHypothesisCaches } from "@/lib/edge-cache";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import {
  agentError,
  agentMode,
  authRequired,
  hypothesisUrl,
  isBearer,
  submitLimit,
  validationFailed,
} from "@/lib/agent";

export const GET = withTraffic(getHypotheses);

async function getHypotheses(request: Request) {
  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit");
  const offsetParam = url.searchParams.get("offset");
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
    return Response.json({ error: "Invalid pagination parameters", errors }, { status: 400 });
  }

  const db = getDB();

  // Fast path: fetch by specific IDs (for related hypotheses)
  const idsParam = url.searchParams.get("ids");
  if (idsParam) {
    const ids = idsParam.split(",").filter(Boolean);
    if (ids.length === 0) {
      return Response.json(
        { data: [], total: 0 },
        {
          headers: { "Cache-Control": "public, max-age=60, s-maxage=300" },
        },
      );
    }
    const rows = await db.select().from(hypotheses).where(inArray(hypotheses.id, ids));
    return Response.json(
      {
        data: rows.map((r) => deserializeHypothesis(r)),
        total: rows.length,
      },
      {
        headers: { "Cache-Control": "public, max-age=60, s-maxage=300" },
      },
    );
  }

  // `mine=true` is user-scoped: resolve the viewer and never let the response
  // be stored in a shared cache.
  const mine = url.searchParams.get("mine") === "true";
  let viewerId: string | null = null;
  if (mine) {
    const { getSession } = await import("@/lib/auth");
    const viewer = await getSession(request);
    if (!viewer) {
      return Response.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    viewerId = viewer.id;
  }

  const domain = url.searchParams.get("domain");
  const phase = url.searchParams.get("phase");
  const status = url.searchParams.get("status");
  const search = url.searchParams.get("search");
  const problemStatementId = url.searchParams.get("problemStatementId");
  const sort = url.searchParams.get("sort") || "newest";

  const conditions: SQL[] = [];
  if (viewerId) {
    conditions.push(eq(hypotheses.submittedBy, viewerId));
  }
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

  let orderBy;
  switch (sort) {
    case "top_rated":
      // arena_elo is never updated after seeding; rank by the live win rate
      // that voting actually maintains (NULLs — no votes yet — sort last).
      orderBy = desc(hypotheses.winRate);
      break;
    case "most_discussed":
      // Sort by the same live comment count the response displays, not the
      // denormalized comment_count column which can drift from it.
      orderBy = desc(
        sql`(select count(*) from comments where comments.hypothesis_id = ${hypotheses.id})`,
      );
      break;
    case "newest":
    default:
      orderBy = desc(hypotheses.submittedAt);
      break;
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [rows, [{ count }]] = await db.batch([
    db
      .select()
      .from(hypotheses)
      .where(where)
      .orderBy(orderBy, desc(hypotheses.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)` })
      .from(hypotheses)
      .where(where),
  ]);

  // Compute actual comment counts from comments table
  const hypothesisIds = rows.map((r) => r.id);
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
    for (const r of ccRows) {
      commentCounts.set(r.hypothesisId, r.count);
    }

    for (const r of ecRows) {
      experimentCounts.set(r.hypothesisId, r.count);
    }
  }

  return Response.json(
    {
      data: rows.map((r) => deserializeHypothesis(r, commentCounts, experimentCounts)),
      total: count,
    },
    {
      headers: {
        "Cache-Control": mine ? "private, no-store" : "public, max-age=60, s-maxage=300",
      },
    },
  );
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;
  const { getSession } = await import("@/lib/auth");
  const user = await getSession(request, { allowBearer: true });
  if (!user) return authRequired();

  const db = getDB();
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const agent = isBearer(request) ? agentMode(body) : null;
  if (agent instanceof Response) return agent;
  const result = validateHypothesis(body, agent !== null);
  if (!result.ok) return validationFailed(result.errors);

  const {
    statement,
    rationale,
    problemStatementId,
    domains,
    source,
    agentName,
    citationDois,
    relatedHypothesisIds,
    constructs,
    isAnonymous,
  } = result.data;
  let { problemStatement } = result.data;

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  let psId: string | undefined;
  let limitHeaders: Record<string, string> = {};

  if (agent) {
    // One D1 round trip for every agent-side existence/duplicate check.
    const [ps, related, duplicate] = await db.batch([
      db
        .select({ id: problemStatements.id, question: problemStatements.question })
        .from(problemStatements)
        .where(eq(problemStatements.id, problemStatementId))
        .limit(1),
      db
        .select({ id: hypotheses.id })
        .from(hypotheses)
        .where(inArray(hypotheses.id, relatedHypothesisIds)),
      db
        .select({ id: hypotheses.id })
        .from(hypotheses)
        .where(
          and(
            eq(hypotheses.submittedBy, user.id),
            gt(hypotheses.createdAt, now - 24 * 60 * 60),
            eq(hypotheses.statement, statement),
          ),
        )
        .limit(1),
    ]);
    if (!ps[0]) {
      return agentError(400, "unknown_problem_statement", "Unknown problemStatementId", {
        errors: [{ field: "problemStatementId", message: "Problem statement not found" }],
      });
    }
    if (related.length !== relatedHypothesisIds.length) {
      const found = new Set(related.map((r) => r.id));
      return validationFailed([
        {
          field: "relatedHypothesisIds",
          message: `Unknown hypothesis id(s): ${relatedHypothesisIds.filter((r) => !found.has(r)).join(", ")}`,
        },
      ]);
    }
    if (duplicate[0]) {
      return agentError(
        409,
        "duplicate_submission",
        "Identical statement submitted in the last 24 h",
        {
          data: { id: duplicate[0].id, url: hypothesisUrl(duplicate[0].id) },
        },
      );
    }
    const limit = await submitLimit(user.id, agent.source);
    if (limit.response) return limit.response;
    limitHeaders = limit.headers;
    psId = ps[0].id;
    problemStatement = ps[0].question;
  } else {
    // Ensure problem statement exists in the catalog
    const existingPS = await db
      .select({ id: problemStatements.id })
      .from(problemStatements)
      .where(eq(problemStatements.question, problemStatement))
      .limit(1);
    psId = existingPS[0]?.id;
  }

  if (!psId) {
    psId = crypto.randomUUID();
    try {
      await db.insert(problemStatements).values({
        id: psId,
        question: problemStatement,
        description: "",
        domain: domains[0],
        hypothesisCount: 0,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      // Race condition: another request created it first
      if (err instanceof Error && err.message.includes("UNIQUE")) {
        const retry = await db
          .select({ id: problemStatements.id })
          .from(problemStatements)
          .where(eq(problemStatements.question, problemStatement))
          .limit(1);
        psId = retry[0]?.id;
      } else {
        throw err;
      }
    }
  }

  // Increment the problem-statement counter and insert the hypothesis in one
  // D1 transaction, so a failed insert can't leave hypothesisCount inflated.
  const insertHypothesis = db.insert(hypotheses).values({
    id,
    statement,
    rationale,
    source: agent?.source ?? source,
    agentName: agent?.agentName ?? (agentName || null),
    domains,
    problemStatement,
    status: "proposed",
    phase: "live",
    submittedAt: now,
    submittedBy: user.id,
    isAnonymous: isAnonymous ? 1 : 0,
    commentCount: 0,
    citationDois: citationDois ?? [],
    relatedHypothesisIds,
    constructs,
    createdAt: now,
    updatedAt: now,
  });

  if (psId) {
    await db.batch([
      db
        .update(problemStatements)
        .set({
          hypothesisCount: sql`${problemStatements.hypothesisCount} + 1`,
          updatedAt: now,
        })
        .where(eq(problemStatements.id, psId)),
      insertHypothesis,
    ]);
  } else {
    await insertHypothesis;
  }

  // A new hypothesis appears on the home, explore, and sitemap listings.
  await invalidateHypothesisCaches();

  return Response.json(
    { data: { id, url: hypothesisUrl(id) } },
    { status: 201, headers: limitHeaders },
  );
}

// The list body is served via a shared (public) edge cache, so it MUST be
// viewer-independent: anonymous hypotheses always hide the author, regardless
// of who is asking. Special-casing the owner here would let a cached owner
// response leak the author id to other viewers.
function deserializeHypothesis(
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
