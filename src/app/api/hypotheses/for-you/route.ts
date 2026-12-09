export const runtime = "edge";

import { getDB } from "@/db";
import { hypotheses } from "@/db/schema";
import { inArray } from "drizzle-orm";
import { getSession, requireSession } from "@/lib/auth";
import {
  listConditions,
  loadListCounts,
  parsePagination,
  serializeListHypothesis,
} from "@/lib/hypothesis-list";
import { loadInterestProfile } from "@/lib/interests";
import { isEmptyProfile, rankForYou } from "@/lib/personalization";
import { blendFeed, hourBucket } from "@/lib/feed-blend";
import { loadFeedCandidates } from "@/lib/feed-data";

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

  const [profile, { candidates, total }] = await Promise.all([
    loadInterestProfile(db, user!.id, now),
    loadFeedCandidates(db, where, now),
  ]);

  // Interest slots draw from the personalized ranking's topic matches; the
  // trending and random slots keep the feed from collapsing onto them.
  const reasonsById = new Map(
    rankForYou(candidates, profile, now)
      .filter((entry) => entry.reasons.length > 0)
      .map((entry) => [entry.id, entry.reasons]),
  );
  const ids = blendFeed(candidates, {
    seed: `${hourBucket(now)}:${user!.id}`,
    interestIds: [...reasonsById.keys()],
  })
    .slice(offset, offset + limit)
    .map((entry) => entry.id);

  const [rows, counts] = await Promise.all([
    ids.length > 0
      ? db.select().from(hypotheses).where(inArray(hypotheses.id, ids))
      : Promise.resolve([]),
    loadListCounts(db, ids),
  ]);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  const data = ids.flatMap((id) => {
    const row = rowById.get(id);
    if (!row) return [];
    return [
      {
        ...serializeListHypothesis(row, counts.commentCounts, counts.experimentCounts),
        reasons: reasonsById.get(id) ?? [],
      },
    ];
  });

  return Response.json(
    {
      data,
      total,
      personalized: !isEmptyProfile(profile),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
