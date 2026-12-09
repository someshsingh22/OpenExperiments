import { and, asc, desc, eq, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { verifiedEmailAccount, visibleHypothesisAuthors } from "@/lib/authors";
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
  snapshotContentKey,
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

/** Comma-separated user ids allowed to register DOIs for any hypothesis. */
export function doiAdminIds(env: { ADMIN_USER_IDS?: string }): Set<string> {
  return new Set(
    (env.ADMIN_USER_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

/** The user's email if it is verified (a Google-backed account), else null. */
export async function verifiedAccountEmail(db: DB, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: users.email })
    .from(users)
    .where(and(eq(users.id, userId), isNotNull(users.googleId)))
    .limit(1);
  return row?.email ?? null;
}

/** The submitter, any listed author (matched by verified email) or an admin. */
export function canRegisterDoi(
  h: Pick<HypothesisRow, "submittedBy" | "authors">,
  user: { id: string; verifiedEmail: string | null } | null,
  adminIds: Set<string>,
): boolean {
  if (!user) return false;
  if (h.submittedBy === user.id || adminIds.has(user.id)) return true;
  const email = user.verifiedEmail?.trim().toLowerCase();
  return !!email && h.authors.some((a) => a.email?.trim().toLowerCase() === email);
}

export type DoiRequestResult =
  | { kind: "queued"; row: HypothesisDoiRow }
  | { kind: "in_progress"; row: HypothesisDoiRow }
  | { kind: "busy" }
  | { kind: "unchanged"; version: number };

/**
 * Creates (or resets for retry) the pending row for the next DOI version. The
 * caller then mints it with processHypothesisDoi. Authorization is the caller's job.
 */
export async function requestHypothesisDoi(
  db: DB,
  h: HypothesisRow,
  requestedBy: string,
): Promise<DoiRequestResult> {
  const rows = await db
    .select()
    .from(hypothesisDois)
    .where(eq(hypothesisDois.hypothesisId, h.id))
    .orderBy(asc(hypothesisDois.version));
  const now = Math.floor(Date.now() / 1000);
  const unfinished = rows.find((r) => r.status !== "published");

  if (unfinished) {
    if (unfinished.status === "pending" && (unfinished.lockedUntil ?? 0) >= now) {
      return { kind: "in_progress", row: unfinished };
    }
    // Nothing is published for this version yet, so refresh its content on retry.
    const snapshot = await buildSnapshotForHypothesis(db, h, unfinished.version, new Date());
    const [retry] = await db
      .update(hypothesisDois)
      .set({
        status: "pending",
        snapshot: JSON.stringify(snapshot),
        attempts: 0,
        lastError: null,
        lockedUntil: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(hypothesisDois.id, unfinished.id),
          ne(hypothesisDois.status, "published"),
          or(isNull(hypothesisDois.lockedUntil), lt(hypothesisDois.lockedUntil, now)),
        ),
      )
      .returning();
    return retry ? { kind: "queued", row: retry } : { kind: "busy" };
  }

  const latest = rows.at(-1);
  const snapshot = await buildSnapshotForHypothesis(db, h, (latest?.version ?? 0) + 1, new Date());
  if (
    latest &&
    snapshotContentKey(JSON.parse(latest.snapshot) as HypothesisSnapshot) ===
      snapshotContentKey(snapshot)
  ) {
    return { kind: "unchanged", version: latest.version };
  }

  try {
    const [inserted] = await db
      .insert(hypothesisDois)
      .values({
        id: crypto.randomUUID(),
        hypothesisId: h.id,
        version: snapshot.version,
        status: "pending",
        requestedBy,
        snapshot: JSON.stringify(snapshot),
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return { kind: "queued", row: inserted };
  } catch {
    // Unique (hypothesis, version): a concurrent request created this version.
    return { kind: "busy" };
  }
}

/** Reads everything a snapshot needs. Evaluation data is only loaded once revealed. */
export async function buildSnapshotForHypothesis(
  db: DB,
  h: HypothesisRow,
  version: number,
  now: Date,
): Promise<HypothesisSnapshot> {
  const revealed = h.phase === "completed";
  // Anonymous snapshots credit "Anonymous", so their authors are never read.
  const hypothesisAuthors = visibleHypothesisAuthors(h);
  const authorEmails = [
    ...new Set(
      hypothesisAuthors.map((a) => a.email?.trim().toLowerCase()).filter((e): e is string => !!e),
    ),
  ];
  const [authorRows, experimentRows, accountRows] = await Promise.all([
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
    authorEmails.length
      ? db
          .select({ email: users.email, orcid: users.orcid, affiliation: users.affiliation })
          .from(users)
          .where(verifiedEmailAccount(authorEmails))
      : Promise.resolve([]),
  ]);
  // Account holders contribute their ORCID and affiliation; emails never enter the snapshot.
  const accounts = new Map(accountRows.map((r) => [r.email?.toLowerCase(), r]));
  const authors = hypothesisAuthors.map((a) => {
    const account = a.email ? accounts.get(a.email.trim().toLowerCase()) : undefined;
    return {
      name: a.name,
      family: a.family ?? null,
      given: a.given ?? null,
      orcid: account?.orcid ?? null,
      affiliation: account?.affiliation ?? null,
    };
  });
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
      agentModel: h.agentModel,
      isAnonymous: h.isAnonymous === 1,
      citations: h.citationDois,
      winRate: h.winRate,
      arenaElo: h.arenaElo,
      evidenceScore: h.evidenceScore,
      pValue: h.pValue,
      effectSize: h.effectSize,
    },
    author: authorRows[0] ?? { name: null, orcid: null, affiliation: null },
    authors,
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
