export const runtime = "edge";

import { getDB } from "@/db";
import { hypotheses, problemStatements } from "@/db/schema";
import { and, asc, desc, eq, gte, inArray, isNotNull, like, or, sql, type SQL } from "drizzle-orm";
import { agentRead, hypothesisUrl, truncate, validationFailed } from "@/lib/agent";
import { cachedQuery } from "@/lib/edge-cache";
import { withTraffic } from "@/lib/analytics/with-traffic";

const VIEWS = ["live", "winning", "losing", "popular", "discussed", "tested", "new"] as const;
type View = (typeof VIEWS)[number];

// Correlated subqueries are spelled out with qualified names: Drizzle leaves columns
// unqualified when the outer query has no join, which would bind them to the inner table.
const count = (table: "comments" | "stars" | "experiments") =>
  sql<number>`(select count(*) from ${sql.raw(table)} where ${sql.raw(table)}.hypothesis_id = hypotheses.id)`;
const commentCount = count("comments");
const starCount = count("stars");
const experimentCount = count("experiments");
const completed = sql`from experiments e join experiment_results r on r.experiment_id = e.id where e.hypothesis_id = hypotheses.id and e.status = 'completed'`;
const testedAt = sql<number | null>`(select max(e.completed_at) ${completed})`;
const result = sql<
  string | null
>`(select json_object('pValue', r.p_value, 'effectSize', r.effect_size) ${completed} order by e.completed_at desc limit 1)`;
const judged = gte(hypotheses.arenaTotal, 5);

const VIEW_QUERY: Record<View, { where?: SQL; order: SQL[] }> = {
  live: { where: eq(hypotheses.phase, "live"), order: [desc(hypotheses.submittedAt)] },
  winning: { where: judged, order: [desc(hypotheses.winRate), desc(hypotheses.arenaTotal)] },
  losing: { where: judged, order: [asc(hypotheses.winRate), desc(hypotheses.arenaTotal)] },
  popular: { order: [desc(starCount), desc(hypotheses.arenaTotal)] },
  discussed: { order: [desc(commentCount)] },
  tested: { where: isNotNull(testedAt), order: [desc(testedAt)] },
  new: { order: [desc(hypotheses.submittedAt)] },
};

async function explore(view: View, limit: number, domain: string, psId: string, q: string) {
  const db = getDB();
  const where = and(
    VIEW_QUERY[view].where,
    domain ? like(hypotheses.domains, `%"${domain}"%`) : undefined,
    psId
      ? inArray(
          hypotheses.problemStatement,
          db
            .select({ question: problemStatements.question })
            .from(problemStatements)
            .where(eq(problemStatements.id, psId)),
        )
      : undefined,
    q ? or(like(hypotheses.statement, `%${q}%`), like(hypotheses.rationale, `%${q}%`)) : undefined,
  );
  const [rows, [{ total }]] = await db.batch([
    db
      .select({
        id: hypotheses.id,
        statement: hypotheses.statement,
        source: hypotheses.source,
        agentName: hypotheses.agentName,
        status: hypotheses.status,
        phase: hypotheses.phase,
        domains: hypotheses.domains,
        problemStatement: hypotheses.problemStatement,
        winRate: hypotheses.winRate,
        arenaTotal: hypotheses.arenaTotal,
        commentCount,
        experimentCount,
        starCount,
        result,
      })
      .from(hypotheses)
      .where(where)
      .orderBy(...VIEW_QUERY[view].order, desc(hypotheses.id))
      .limit(limit),
    db
      .select({ total: sql<number>`count(*)` })
      .from(hypotheses)
      .where(where),
  ]);
  return {
    data: rows.map((r) => ({
      ...r,
      url: hypothesisUrl(r.id),
      statement: truncate(r.statement),
      result: r.result ? (JSON.parse(r.result) as { pValue: number; effectSize: number }) : null,
    })),
    view,
    total,
  };
}

export const GET = withTraffic((request: Request) =>
  agentRead(request, async () => {
    const params = new URL(request.url).searchParams;
    const view = params.get("view") as View;
    const limitParam = params.get("limit") ?? "5";
    const limit = Number(limitParam);
    const errors = [];
    if (!VIEWS.includes(view)) {
      errors.push({ field: "view", message: `view must be one of ${VIEWS.join(", ")}` });
    }
    if (!/^\d+$/.test(limitParam) || limit < 1 || limit > 10) {
      errors.push({ field: "limit", message: "limit must be an integer between 1 and 10" });
    }
    if (errors.length) return validationFailed(errors);
    const domain = params.get("domain")?.trim() ?? "";
    const psId = params.get("problemStatementId")?.trim() ?? "";
    const q = params.get("q")?.trim().slice(0, 200) ?? "";
    return cachedQuery(`agent:explore:${JSON.stringify([view, limit, domain, psId, q])}`, 60, () =>
      explore(view, limit, domain, psId, q),
    );
  }),
);
