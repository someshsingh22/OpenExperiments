export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { asc, eq } from "drizzle-orm";
import { getDB } from "@/db";
import { hypotheses, hypothesisDois } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { processHypothesisDoi, recoverStalledMint } from "@/lib/doi-mint";
import {
  canRegisterDoi,
  doiAdminIds,
  requestHypothesisDoi,
  toDoiPending,
  toDoiVersion,
  verifiedAccountEmails,
} from "@/lib/hypothesis-doi";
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
      .select({ submittedBy: hypotheses.submittedBy, authors: hypotheses.authors })
      .from(hypotheses)
      .where(eq(hypotheses.id, id))
      .limit(1);
    const verifiedEmails = h ? await verifiedAccountEmails(db, user.id) : [];
    isAuthor =
      !!h &&
      canRegisterDoi(h, { id: user.id, verifiedEmails }, doiAdminIds(getRequestContext().env));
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
  const verifiedEmails = await verifiedAccountEmails(db, user.id);
  if (!canRegisterDoi(h, { id: user.id, verifiedEmails }, doiAdminIds(getRequestContext().env))) {
    return Response.json(
      { error: "Only the submitter or a listed author can register a DOI" },
      { status: 403 },
    );
  }

  const result = await requestHypothesisDoi(db, h, user.id);
  switch (result.kind) {
    case "in_progress":
      return Response.json({ data: { pending: toDoiPending(result.row) } }, { status: 202 });
    case "busy":
      return Response.json({ error: "Registration is already in progress" }, { status: 409 });
    case "unchanged":
      return Response.json(
        { error: `Nothing has changed since version ${result.version}` },
        { status: 409 },
      );
    case "queued":
      startMint(result.row.id);
      return Response.json({ data: { pending: toDoiPending(result.row) } }, { status: 202 });
  }
}
