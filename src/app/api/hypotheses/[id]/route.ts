export const runtime = "edge";

import { getDB } from "@/db";
import { withTraffic } from "@/lib/analytics/with-traffic";
import { hypotheses, experiments, experimentResults, comments } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { readHypothesisDetailChunks } from "@/lib/hypothesis-detail-chunks";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { rejectBearer } from "@/lib/agent";
import { loadAuthorAccounts, publicAuthors, visibleHypothesisAuthors } from "@/lib/authors";

export const GET = withTraffic(getHypothesis);

async function getHypothesis(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDB();

  const [hypothesis] = await db.select().from(hypotheses).where(eq(hypotheses.id, id)).limit(1);

  if (!hypothesis) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const [{ exps, allResults }, comms] = await Promise.all([
    (async () => {
      const exps = await db.select().from(experiments).where(eq(experiments.hypothesisId, id));
      const expIds = exps.map((e) => e.id);
      const allResults = await readHypothesisDetailChunks(expIds, (chunk) =>
        db.select().from(experimentResults).where(inArray(experimentResults.experimentId, chunk)),
      );
      return { exps, allResults };
    })(),
    db.select().from(comments).where(eq(comments.hypothesisId, id)),
  ]);
  // Anonymity hides who submitted: no authors, no submitter id.
  const hypothesisAuthors = visibleHypothesisAuthors(hypothesis);
  const authorAccounts = await loadAuthorAccounts(db, [
    hypothesisAuthors,
    ...exps.map((e) => e.authors),
  ]);
  const results: Record<string, typeof experimentResults.$inferSelect> = {};
  for (const r of allResults) {
    results[r.experimentId] = r;
  }

  // Win rate: use the denormalized column only (refreshed with the arena
  // Bradley–Terry refit, at most ~30s behind). null means "no votes yet".
  // The old fallback scanned the entire arena_matchups table on every request.
  const winRate = hypothesis.winRate;

  // Actual discussion comment count
  const actualCommentCount = comms.length;

  // Anonymous visibility. The body is served via a shared (public) edge cache,
  // so it MUST be viewer-independent: anonymous hypotheses always hide the
  // author and authors, regardless of who is asking. Special-casing the owner here would
  // let a cached owner response leak the author id to other viewers.
  const isAnon = hypothesis.isAnonymous === 1;

  return Response.json(
    {
      data: {
        id: hypothesis.id,
        statement: hypothesis.statement,
        rationale: hypothesis.rationale,
        source: hypothesis.source,
        agentName: hypothesis.agentName,
        agentModel: hypothesis.agentModel,
        authors: publicAuthors(hypothesisAuthors, authorAccounts),
        domain: hypothesis.domains,
        problemStatement: hypothesis.problemStatement,
        status: hypothesis.status,
        phase: hypothesis.phase,
        submittedAt: new Date(hypothesis.submittedAt * 1000).toISOString().split("T")[0],
        submittedBy: isAnon ? null : hypothesis.submittedBy,
        isAnonymous: isAnon,
        arenaElo: hypothesis.arenaElo,
        winRate,
        evidenceScore: hypothesis.evidenceScore,
        pValue: hypothesis.pValue,
        effectSize: hypothesis.effectSize,
        commentCount: actualCommentCount,
        citationDois: hypothesis.citationDois,
        relatedHypothesisIds: hypothesis.relatedHypothesisIds,
      },
      experiments: exps.map((e) => ({
        id: e.id,
        hypothesisId: e.hypothesisId,
        type: e.type,
        status: e.status,
        datasetName: e.datasetName,
        methodology: e.methodology,
        startedAt: new Date(e.startedAt * 1000).toISOString().split("T")[0],
        completedAt: e.completedAt
          ? new Date(e.completedAt * 1000).toISOString().split("T")[0]
          : undefined,
        osfLink: e.osfLink,
        registrationDoi: e.registrationDoi,
        authors: publicAuthors(e.authors, authorAccounts),
        results: results[e.id]
          ? {
              pValue: results[e.id].pValue,
              effectSize: results[e.id].effectSize,
              confidenceInterval: [
                results[e.id].confidenceIntervalLow,
                results[e.id].confidenceIntervalHigh,
              ],
              sampleSize: results[e.id].sampleSize,
              summary: results[e.id].summary,
              uplift: results[e.id].uplift,
            }
          : undefined,
      })),
      comments: comms.map((c) => ({
        id: c.id,
        hypothesisId: c.hypothesisId,
        body: c.body,
        doi: c.doi,
        createdAt: new Date(c.createdAt * 1000).toISOString().split("T")[0],
        parentId: c.parentId,
      })),
    },
    {
      headers: { "Cache-Control": "public, max-age=120, s-maxage=600" },
    },
  );
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;
  const { id } = await params;

  // Editing citations is a write: require an authenticated owner. Without this
  // check any anonymous caller could append citations to anyone's hypothesis.
  const { getSession } = await import("@/lib/auth");
  const user = await getSession(request);
  if (!user) {
    return Response.json({ error: "Authentication required" }, { status: 401 });
  }

  const db = getDB();
  const body = await request.json();
  const { addCitation } = body as { addCitation?: string };

  if (!addCitation) {
    return Response.json({ error: "addCitation is required" }, { status: 400 });
  }

  // Validate citation: must be an arXiv URL or a DOI
  const { validateCitation } = await import("@/lib/validation");
  if (!validateCitation(addCitation)) {
    return Response.json(
      {
        error:
          "Citation must be a valid arXiv URL (https://arxiv.org/abs/...) or DOI (10.xxxx/...)",
      },
      { status: 400 },
    );
  }

  const [hypothesis] = await db.select().from(hypotheses).where(eq(hypotheses.id, id)).limit(1);

  if (!hypothesis) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  if (hypothesis.submittedBy !== user.id) {
    return Response.json({ error: "Only the author can edit this hypothesis" }, { status: 403 });
  }

  const existing = hypothesis.citationDois as string[];
  if (existing.includes(addCitation)) {
    return Response.json({ error: "Citation already exists" }, { status: 409 });
  }

  const updated = [...existing, addCitation];
  const now = Math.floor(Date.now() / 1000);

  await db
    .update(hypotheses)
    .set({ citationDois: updated, updatedAt: now })
    .where(eq(hypotheses.id, id));

  const { invalidateHypothesisCaches } = await import("@/lib/edge-cache");
  await invalidateHypothesisCaches(id);

  return Response.json({ data: { citationDois: updated } });
}
