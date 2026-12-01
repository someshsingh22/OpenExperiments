export const runtime = "edge";

import { getDB } from "@/db";
import { experimentResults, experiments, hypotheses, users } from "@/db/schema";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { agentError, agentRead, hypothesisUrl, truncate } from "@/lib/agent";
import { cachedQuery } from "@/lib/edge-cache";
import { withTraffic } from "@/lib/analytics/with-traffic";

async function loadHypothesis(id: string) {
  const db = getDB();
  const [[h], related, exps] = await db.batch([
    db
      .select({
        id: hypotheses.id,
        statement: hypotheses.statement,
        rationale: hypotheses.rationale,
        constructs: hypotheses.constructs,
        source: hypotheses.source,
        agentName: hypotheses.agentName,
        status: hypotheses.status,
        phase: hypotheses.phase,
        domains: hypotheses.domains,
        problemStatement: hypotheses.problemStatement,
        submittedAt: hypotheses.submittedAt,
        submittedBy: hypotheses.submittedBy,
        authorName: users.name,
        isAnonymous: hypotheses.isAnonymous,
        winRate: hypotheses.winRate,
        arenaWins: hypotheses.arenaWins,
        arenaTotal: hypotheses.arenaTotal,
        citationDois: hypotheses.citationDois,
        commentCount: sql<number>`(select count(*) from comments where comments.hypothesis_id = hypotheses.id)`,
        starCount: sql<number>`(select count(*) from stars where stars.hypothesis_id = hypotheses.id)`,
      })
      .from(hypotheses)
      .leftJoin(users, eq(users.id, hypotheses.submittedBy))
      .where(eq(hypotheses.id, id))
      .limit(1),
    db
      .select({ id: hypotheses.id, statement: hypotheses.statement })
      .from(hypotheses)
      .where(
        inArray(
          hypotheses.id,
          sql`(select value from json_each((select ${hypotheses.relatedHypothesisIds} from ${hypotheses} where ${hypotheses.id} = ${id})))`,
        ),
      ),
    db
      .select({
        id: experiments.id,
        type: experiments.type,
        status: experiments.status,
        datasetId: experiments.datasetId,
        pValue: experimentResults.pValue,
        effectSize: experimentResults.effectSize,
        sampleSize: experimentResults.sampleSize,
        summary: experimentResults.summary,
      })
      .from(experiments)
      .leftJoin(experimentResults, eq(experimentResults.experimentId, experiments.id))
      .where(eq(experiments.hypothesisId, id))
      .orderBy(desc(experiments.startedAt)),
  ]);
  if (!h) return null;
  const { submittedBy, authorName, isAnonymous, submittedAt, ...rest } = h;
  return {
    data: {
      ...rest,
      url: hypothesisUrl(h.id),
      submittedAt: new Date(submittedAt * 1000).toISOString().split("T")[0],
      // Anonymous hypotheses never expose the author.
      author: isAnonymous || !submittedBy ? null : { id: submittedBy, name: authorName },
      relatedHypotheses: related.map((r) => ({
        id: r.id,
        statement: truncate(r.statement),
        url: hypothesisUrl(r.id),
      })),
      experiments: exps.map(({ pValue, effectSize, sampleSize, summary, ...e }) => ({
        ...e,
        results: summary === null ? undefined : { pValue, effectSize, sampleSize, summary },
      })),
    },
  };
}

export const GET = withTraffic(
  (request: Request, { params }: { params: Promise<{ id: string }> }) =>
    agentRead(request, async () => {
      const { id } = await params;
      const found = await cachedQuery(`agent:hypothesis:${id}`, 60, () => loadHypothesis(id));
      return found ?? agentError(404, "not_found", "Hypothesis not found");
    }),
);
