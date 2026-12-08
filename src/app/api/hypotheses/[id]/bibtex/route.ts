export const runtime = "edge";

import { getDB } from "@/db";
import { hypotheses, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { generateHypothesisBibtex } from "@/lib/citation";
import type { Source } from "@/lib/types";
import { getLatestDoiVersion } from "@/lib/hypothesis-doi";
import { visibleHypothesisAuthors } from "@/lib/authors";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const accessed = new URL(request.url).searchParams.get("accessed");
  const db = getDB();

  const [row] = await db
    .select({
      id: hypotheses.id,
      statement: hypotheses.statement,
      source: hypotheses.source,
      agentName: hypotheses.agentName,
      agentModel: hypotheses.agentModel,
      authors: hypotheses.authors,
      isAnonymous: hypotheses.isAnonymous,
      submittedAt: hypotheses.submittedAt,
      submitterName: users.name,
    })
    .from(hypotheses)
    .leftJoin(users, eq(hypotheses.submittedBy, users.id))
    .where(eq(hypotheses.id, id))
    .limit(1);

  if (!row) {
    return new Response("Not found", { status: 404 });
  }

  const isAnonymous = row.isAnonymous === 1;
  const latestDoi = await getLatestDoiVersion(db, id);
  const bibtex = generateHypothesisBibtex(
    {
      id: row.id,
      statement: row.statement,
      source: row.source as Source,
      agentName: row.agentName,
      agentModel: row.agentModel,
      authors: visibleHypothesisAuthors(row),
      isAnonymous,
      submittedAt: new Date(row.submittedAt * 1000).toISOString(),
      // Viewer-independent: this response is publicly cached.
      submitterName: isAnonymous ? null : row.submitterName,
    },
    {
      accessedOn: accessed && /^\d{4}-\d{2}-\d{2}$/.test(accessed) ? accessed : undefined,
      doi: latestDoi?.citation,
    },
  );

  return new Response(`${bibtex}\n`, {
    headers: {
      "Content-Type": "application/x-bibtex; charset=utf-8",
      "Cache-Control": "public, max-age=120, s-maxage=600",
    },
  });
}
