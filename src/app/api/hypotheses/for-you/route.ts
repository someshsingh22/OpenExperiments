export const runtime = "edge";

import { getDB } from "@/db";
import { hypotheses } from "@/db/schema";
import { desc, inArray, sql } from "drizzle-orm";
import { getSession, requireSession } from "@/lib/auth";
import {
  listConditions,
  loadListCounts,
  parsePagination,
  serializeListHypothesis,
} from "@/lib/hypothesis-list";
import { loadInterestProfile } from "@/lib/interests";
import { isEmptyProfile, rankForYou } from "@/lib/personalization";

// Ranking happens in memory over the most recent candidates. Plenty for the
// current catalog; revisit with precomputed scores if it grows far past this.
const CANDIDATE_POOL = 500;

export async function GET(request: Request) {
  const user = await getSession(request);
  const unauthorized = requireSession(user);
  if (unauthorized) return unauthorized;

  const url = new URL(request.url);
  const pagination = parsePagination(url.searchParams);
  if (!pagination.ok) return pagination.response;
  const { limit, offset } = pagination;

  const db = getDB();
  const now = Math.floor(Date.now() / 1000);
  const where = listConditions(db, url.searchParams);

  const [profile, [candidates, [{ count }]]] = await Promise.all([
    loadInterestProfile(db, user!.id, now),
    db.batch([
      db
        .select({
          id: hypotheses.id,
          domains: hypotheses.domains,
          submittedAt: hypotheses.submittedAt,
          winRate: hypotheses.winRate,
        })
        .from(hypotheses)
        .where(where)
        .orderBy(desc(hypotheses.submittedAt), desc(hypotheses.id))
        .limit(CANDIDATE_POOL),
      db
        .select({ count: sql<number>`count(*)` })
        .from(hypotheses)
        .where(where),
    ]),
  ]);

  const ranked = rankForYou(candidates, profile, now);
  const page = ranked.slice(offset, offset + limit);
  const ids = page.map((r) => r.id);

  const [rows, counts] = await Promise.all([
    ids.length > 0
      ? db.select().from(hypotheses).where(inArray(hypotheses.id, ids))
      : Promise.resolve([]),
    loadListCounts(db, ids),
  ]);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  const data = page.flatMap((entry) => {
    const row = rowById.get(entry.id);
    if (!row) return [];
    return [
      {
        ...serializeListHypothesis(row, counts.commentCounts, counts.experimentCounts),
        reasons: entry.reasons,
      },
    ];
  });

  return Response.json(
    {
      data,
      total: Math.min(count, CANDIDATE_POOL),
      personalized: !isEmptyProfile(profile),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
