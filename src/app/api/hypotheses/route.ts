export const runtime = "edge";

import { getDB } from "@/db";
import { withTraffic } from "@/lib/analytics/with-traffic";
import { hypotheses, problemStatements } from "@/db/schema";
import { eq, and, desc, gt, sql, inArray } from "drizzle-orm";
import { validateHypothesis } from "@/lib/validation";
import { blendFeed, hourBucket, secondsLeftInHour } from "@/lib/feed-blend";
import { loadFeedCandidates } from "@/lib/feed-data";
import { invalidateHypothesisCaches } from "@/lib/edge-cache";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import {
  listConditions,
  loadListCounts,
  parsePagination,
  serializeListHypothesis,
} from "@/lib/hypothesis-list";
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

const PUBLIC_CACHE = "public, max-age=60, s-maxage=300";

// The blend reshuffles every hour, so shared copies must not outlive it.
function hourlyCache(now: number): string {
  const left = secondsLeftInHour(now);
  return `public, max-age=${Math.min(60, left)}, s-maxage=${Math.min(300, left)}`;
}

async function getHypotheses(request: Request) {
  const url = new URL(request.url);
  const page = parsePagination(url.searchParams);
  if (!page.ok) return page.response;
  const { limit, offset } = page;

  const db = getDB();

  // Fast path: fetch by specific IDs (for related hypotheses)
  const idsParam = url.searchParams.get("ids");
  if (idsParam) {
    const ids = idsParam.split(",").filter(Boolean);
    if (ids.length === 0) {
      return Response.json(
        { data: [], total: 0 },
        {
          headers: { "Cache-Control": PUBLIC_CACHE },
        },
      );
    }
    const rows = await db.select().from(hypotheses).where(inArray(hypotheses.id, ids));
    return Response.json(
      {
        data: rows.map((r) => serializeListHypothesis(r)),
        total: rows.length,
      },
      {
        headers: { "Cache-Control": PUBLIC_CACHE },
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

  const sort = url.searchParams.get("sort") || "newest";

  const filters = listConditions(db, url.searchParams);
  const where = viewerId ? and(eq(hypotheses.submittedBy, viewerId), filters) : filters;

  if (sort === "recommended") {
    // Viewer-independent blend (trending + seeded random); personal interests
    // only enter through the private /api/hypotheses/for-you feed.
    const now = Math.floor(Date.now() / 1000);
    const { candidates, total } = await loadFeedCandidates(db, where, now);
    const ids = blendFeed(candidates, { seed: `${hourBucket(now)}` })
      .slice(offset, offset + limit)
      .map((entry) => entry.id);
    const [rows, counts] = await Promise.all([
      ids.length > 0
        ? db.select().from(hypotheses).where(inArray(hypotheses.id, ids))
        : Promise.resolve([]),
      loadListCounts(db, ids),
    ]);
    const rowById = new Map(rows.map((row) => [row.id, row]));
    return Response.json(
      {
        data: ids.flatMap((id) => {
          const row = rowById.get(id);
          return row
            ? [serializeListHypothesis(row, counts.commentCounts, counts.experimentCounts)]
            : [];
        }),
        total,
      },
      { headers: { "Cache-Control": mine ? "private, no-store" : hourlyCache(now) } },
    );
  }

  let orderBy;
  switch (sort) {
    case "top_rated":
      // Bradley–Terry rating refit from arena votes (NULLs — unrated — sort last).
      orderBy = desc(hypotheses.arenaElo);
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

  const { commentCounts, experimentCounts } = await loadListCounts(
    db,
    rows.map((r) => r.id),
  );

  return Response.json(
    {
      data: rows.map((r) => serializeListHypothesis(r, commentCounts, experimentCounts)),
      total: count,
    },
    {
      headers: {
        "Cache-Control": mine ? "private, no-store" : PUBLIC_CACHE,
      },
    },
  );
}

export async function POST(request: Request) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;
  const { getSession } = await import("@/lib/auth");
  const user = await getSession(request, { allowBearer: true, allowEvent: true });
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
