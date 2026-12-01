export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { and, asc, eq, isNull, lt, ne, or } from "drizzle-orm";
import { getDB } from "@/db";
import { hypotheses, hypothesisDois } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { processHypothesisDoi, recoverStalledMint } from "@/lib/doi-mint";
import { snapshotContentKey, type HypothesisSnapshot } from "@/lib/doi-snapshot";
import { buildSnapshotForHypothesis, toDoiPending, toDoiVersion } from "@/lib/hypothesis-doi";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import type { HypothesisDoiStatus, HypothesisDoiVersion } from "@/lib/types";
import { createZenodoClient, zenodoConfigFromEnv } from "@/lib/zenodo";

const NO_STORE = { "Cache-Control": "private, no-store" };

function startMint(rowId: string) {
  const { env, ctx } = getRequestContext();
  const config = zenodoConfigFromEnv(env);
  if (!config) return;
  ctx.waitUntil(processHypothesisDoi(getDB(), createZenodoClient(config), config.community, rowId));
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDB();
  const rows = await db
    .select()
    .from(hypothesisDois)
    .where(eq(hypothesisDois.hypothesisId, id))
    .orderBy(asc(hypothesisDois.version));

  const versions = rows
    .map(toDoiVersion)
    .filter((v): v is HypothesisDoiVersion => v !== null)
    .reverse();
  const unfinished = rows.find((r) => r.status !== "published") ?? null;
  const configured = zenodoConfigFromEnv(getRequestContext().env) !== null;
  if (unfinished && configured) {
    // Cloudflare Pages has no cron, so viewers' requests resume interrupted mints.
    await recoverStalledMint(db, unfinished, () => startMint(unfinished.id));
  }

  let isAuthor = false;
  const user = await getSession(request);
  if (user) {
    const [h] = await db
      .select({ submittedBy: hypotheses.submittedBy })
      .from(hypotheses)
      .where(eq(hypotheses.id, id))
      .limit(1);
    isAuthor = !!h && h.submittedBy === user.id;
  }

  const data: HypothesisDoiStatus = {
    versions,
    pending: isAuthor && unfinished ? toDoiPending(unfinished) : null,
    canRegister: isAuthor && configured,
  };
  return Response.json({ data }, { headers: NO_STORE });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;

  const user = await getSession(request);
  if (!user) return Response.json({ error: "Authentication required" }, { status: 401 });

  if (!zenodoConfigFromEnv(getRequestContext().env)) {
    return Response.json({ error: "DOI registration is not configured" }, { status: 503 });
  }

  const body = (await request.json().catch(() => null)) as { consent?: unknown } | null;
  if (body?.consent !== true) {
    return Response.json(
      { error: "You must agree to publish this snapshot under CC BY 4.0" },
      { status: 400 },
    );
  }

  const { id } = await params;
  const db = getDB();
  const [h] = await db.select().from(hypotheses).where(eq(hypotheses.id, id)).limit(1);
  if (!h) return Response.json({ error: "Not found" }, { status: 404 });
  if (h.submittedBy !== user.id) {
    return Response.json({ error: "Only the author can register a DOI" }, { status: 403 });
  }

  const rows = await db
    .select()
    .from(hypothesisDois)
    .where(eq(hypothesisDois.hypothesisId, id))
    .orderBy(asc(hypothesisDois.version));
  const now = Math.floor(Date.now() / 1000);
  const unfinished = rows.find((r) => r.status !== "published");

  if (unfinished) {
    if (unfinished.status === "pending" && (unfinished.lockedUntil ?? 0) >= now) {
      return Response.json({ data: { pending: toDoiPending(unfinished) } }, { status: 202 });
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
    if (!retry) {
      return Response.json({ error: "Registration is already in progress" }, { status: 409 });
    }
    startMint(retry.id);
    return Response.json({ data: { pending: toDoiPending(retry) } }, { status: 202 });
  }

  const latest = rows.at(-1);
  const snapshot = await buildSnapshotForHypothesis(db, h, (latest?.version ?? 0) + 1, new Date());
  if (
    latest &&
    snapshotContentKey(JSON.parse(latest.snapshot) as HypothesisSnapshot) ===
      snapshotContentKey(snapshot)
  ) {
    return Response.json(
      { error: `Nothing has changed since version ${latest.version}` },
      { status: 409 },
    );
  }

  let inserted: typeof hypothesisDois.$inferSelect | undefined;
  try {
    [inserted] = await db
      .insert(hypothesisDois)
      .values({
        id: crypto.randomUUID(),
        hypothesisId: id,
        version: snapshot.version,
        status: "pending",
        requestedBy: user.id,
        snapshot: JSON.stringify(snapshot),
        createdAt: now,
        updatedAt: now,
      })
      .returning();
  } catch {
    // Unique (hypothesis, version): a concurrent request created this version.
    return Response.json({ error: "Registration is already in progress" }, { status: 409 });
  }

  startMint(inserted.id);
  return Response.json({ data: { pending: toDoiPending(inserted) } }, { status: 202 });
}
