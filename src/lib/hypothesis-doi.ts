import { and, desc, eq } from "drizzle-orm";
import type { getDB } from "@/db";
import {
  datasets,
  experimentResults,
  experiments,
  hypotheses,
  hypothesisDois,
  users,
} from "@/db/schema";
import {
  buildHypothesisSnapshot,
  doiCitationFromSnapshot,
  type HypothesisSnapshot,
} from "@/lib/doi-snapshot";
import type { HypothesisDoiPending, HypothesisDoiVersion } from "@/lib/types";

type DB = ReturnType<typeof getDB>;
export type HypothesisDoiRow = typeof hypothesisDois.$inferSelect;

export function toDoiVersion(row: HypothesisDoiRow): HypothesisDoiVersion | null {
  if (row.status !== "published" || !row.doi) return null;
  const snapshot = JSON.parse(row.snapshot) as HypothesisSnapshot;
  return {
    citation: doiCitationFromSnapshot(snapshot, row.doi),
    conceptDoi: row.conceptDoi,
    recordUrl: row.recordUrl,
  };
}

export function toDoiPending(row: HypothesisDoiRow): HypothesisDoiPending | null {
  if (row.status !== "pending" && row.status !== "failed") return null;
  return {
    version: row.version,
    status: row.status,
    reservedDoi: row.doi,
    lastError: row.status === "failed" ? row.lastError : null,
  };
}

export async function getLatestDoiVersion(
  db: DB,
  hypothesisId: string,
): Promise<HypothesisDoiVersion | null> {
  const [row] = await db
    .select()
    .from(hypothesisDois)
    .where(
      and(eq(hypothesisDois.hypothesisId, hypothesisId), eq(hypothesisDois.status, "published")),
    )
    .orderBy(desc(hypothesisDois.version))
    .limit(1);
  return row ? toDoiVersion(row) : null;
}

type HypothesisRow = typeof hypotheses.$inferSelect;

/** Reads everything a snapshot needs. Evaluation data is only loaded once revealed. */
export async function buildSnapshotForHypothesis(
  db: DB,
  h: HypothesisRow,
  version: number,
  now: Date,
): Promise<HypothesisSnapshot> {
  const revealed = h.phase === "completed";
  const [authorRows, experimentRows] = await Promise.all([
    h.submittedBy
      ? db
          .select({ name: users.name, orcid: users.orcid, affiliation: users.affiliation })
          .from(users)
          .where(eq(users.id, h.submittedBy))
          .limit(1)
      : Promise.resolve([]),
    revealed
      ? db
          .select({ e: experiments, r: experimentResults, datasetUrl: datasets.huggingfaceUrl })
          .from(experiments)
          .leftJoin(experimentResults, eq(experimentResults.experimentId, experiments.id))
          .leftJoin(datasets, eq(datasets.id, experiments.datasetId))
          .where(eq(experiments.hypothesisId, h.id))
      : Promise.resolve([]),
  ]);
  const isoDate = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

  return buildHypothesisSnapshot({
    version,
    now,
    hypothesis: {
      id: h.id,
      statement: h.statement,
      rationale: h.rationale,
      problemStatement: h.problemStatement,
      domains: h.domains,
      submittedAt: h.submittedAt,
      phase: h.phase,
      status: h.status,
      source: h.source,
      agentName: h.agentName,
      isAnonymous: h.isAnonymous === 1,
      citations: h.citationDois,
      winRate: h.winRate,
      arenaElo: h.arenaElo,
      evidenceScore: h.evidenceScore,
      pValue: h.pValue,
      effectSize: h.effectSize,
    },
    author: authorRows[0] ?? { name: null, orcid: null, affiliation: null },
    experiments: experimentRows.map(({ e, r, datasetUrl }) => ({
      id: e.id,
      type: e.type,
      status: e.status,
      datasetName: e.datasetName,
      datasetUrl: datasetUrl ?? null,
      methodology: e.methodology,
      startedAt: isoDate(e.startedAt),
      completedAt: e.completedAt ? isoDate(e.completedAt) : null,
      osfLink: e.osfLink,
      results: r
        ? {
            pValue: r.pValue,
            effectSize: r.effectSize,
            confidenceInterval: [r.confidenceIntervalLow, r.confidenceIntervalHigh],
            sampleSize: r.sampleSize,
            summary: r.summary,
            uplift: r.uplift,
          }
        : null,
    })),
  });
}
