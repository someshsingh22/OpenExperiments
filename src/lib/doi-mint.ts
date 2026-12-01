import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { hypothesisDois } from "@/db/schema";
import {
  buildZenodoMetadata,
  snapshotFiles,
  type HypothesisSnapshot,
  type ZenodoMetadata,
} from "@/lib/doi-snapshot";
import { reservedDoi, type ZenodoClient, type ZenodoDeposition } from "@/lib/zenodo";

type DB = ReturnType<typeof getDB>;

/** A claimed mint may run this long before another request can resume it. */
export const MINT_LOCK_SECONDS = 120;
/** Automatic resumes after crashes; author-initiated retries reset the count. */
export const MAX_AUTO_ATTEMPTS = 4;

export interface MintResult {
  depositionId: number;
  doi: string;
  conceptDoi: string | null;
  recordUrl: string | null;
}

/**
 * Drives one Zenodo deposition to "published". Every step is safe to repeat:
 * an existing draft is re-read, its files are replaced and its metadata
 * overwritten, and an already published deposition is simply returned.
 */
export async function runMint(
  client: ZenodoClient,
  state: { depositionId: number | null; previousDepositionId: number | null },
  payload: { metadata: ZenodoMetadata; files: { name: string; body: string }[] },
  onProgress: (p: { depositionId: number; reservedDoi: string | null }) => Promise<void>,
): Promise<MintResult> {
  let dep: ZenodoDeposition;
  if (state.depositionId === null) {
    dep =
      state.previousDepositionId === null
        ? await client.createDeposition()
        : await client.newVersionDraft(state.previousDepositionId);
    await onProgress({ depositionId: dep.id, reservedDoi: reservedDoi(dep) });
  } else {
    dep = await client.getDeposition(state.depositionId);
  }

  if (!dep.submitted) {
    const bucket = dep.links.bucket;
    if (!bucket) throw new Error("Zenodo draft has no file bucket");
    // New-version drafts inherit the previous files; retries see our own.
    for (const file of dep.files ?? []) await client.deleteFile(dep.id, file.id);
    for (const file of payload.files) await client.uploadFile(bucket, file.name, file.body);
    dep = await client.updateMetadata(dep.id, payload.metadata);
    await onProgress({ depositionId: dep.id, reservedDoi: reservedDoi(dep) });
    dep = await client.publish(dep.id);
  }

  if (!dep.doi) throw new Error("Zenodo published the record without a DOI");
  return {
    depositionId: dep.id,
    doi: dep.doi,
    conceptDoi: dep.conceptdoi ?? null,
    recordUrl: dep.links.record_html ?? dep.links.html ?? null,
  };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Claims a pending row and mints it. Returns without work if another request holds it. */
export async function processHypothesisDoi(
  db: DB,
  client: ZenodoClient,
  community: string | null,
  rowId: string,
): Promise<void> {
  const now = nowSeconds();
  const [row] = await db
    .update(hypothesisDois)
    .set({
      lockedUntil: now + MINT_LOCK_SECONDS,
      attempts: sql`${hypothesisDois.attempts} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(hypothesisDois.id, rowId),
        eq(hypothesisDois.status, "pending"),
        or(isNull(hypothesisDois.lockedUntil), lt(hypothesisDois.lockedUntil, now)),
        lt(hypothesisDois.attempts, MAX_AUTO_ATTEMPTS),
      ),
    )
    .returning();
  if (!row) return;

  try {
    let previousDepositionId: number | null = null;
    if (row.depositionId === null && row.version > 1) {
      const [previous] = await db
        .select({ depositionId: hypothesisDois.depositionId })
        .from(hypothesisDois)
        .where(
          and(
            eq(hypothesisDois.hypothesisId, row.hypothesisId),
            eq(hypothesisDois.status, "published"),
            lt(hypothesisDois.version, row.version),
          ),
        )
        .orderBy(desc(hypothesisDois.version))
        .limit(1);
      previousDepositionId = previous?.depositionId ?? null;
    }

    const snapshot = JSON.parse(row.snapshot) as HypothesisSnapshot;
    const result = await runMint(
      client,
      { depositionId: row.depositionId, previousDepositionId },
      { metadata: buildZenodoMetadata(snapshot, { community }), files: snapshotFiles(snapshot) },
      async ({ depositionId, reservedDoi: doi }) => {
        await db
          .update(hypothesisDois)
          .set({ depositionId, ...(doi ? { doi } : {}), updatedAt: nowSeconds() })
          .where(eq(hypothesisDois.id, row.id));
      },
    );

    const publishedAt = nowSeconds();
    await db
      .update(hypothesisDois)
      .set({
        status: "published",
        depositionId: result.depositionId,
        doi: result.doi,
        conceptDoi: result.conceptDoi,
        recordUrl: result.recordUrl,
        lastError: null,
        lockedUntil: null,
        publishedAt,
        updatedAt: publishedAt,
      })
      .where(eq(hypothesisDois.id, row.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    await db
      .update(hypothesisDois)
      .set({
        status: "failed",
        lastError: message.slice(0, 500),
        lockedUntil: null,
        updatedAt: nowSeconds(),
      })
      .where(eq(hypothesisDois.id, row.id));
  }
}

/** Pending rows whose worker died: resume them, or fail them once auto attempts run out. */
export async function recoverStalledMint(
  db: DB,
  row: typeof hypothesisDois.$inferSelect,
  resume: () => void,
): Promise<void> {
  const now = nowSeconds();
  if (row.status !== "pending" || (row.lockedUntil !== null && row.lockedUntil >= now)) return;
  if (row.attempts < MAX_AUTO_ATTEMPTS) {
    resume();
    return;
  }
  await db
    .update(hypothesisDois)
    .set({
      status: "failed",
      lastError: "Registration timed out. Retry to continue.",
      lockedUntil: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(hypothesisDois.id, row.id),
        eq(hypothesisDois.status, "pending"),
        or(isNull(hypothesisDois.lockedUntil), lt(hypothesisDois.lockedUntil, now)),
      ),
    );
}
