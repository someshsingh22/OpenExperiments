export const runtime = "edge";

import { getDB } from "@/db";
import { hypotheses } from "@/db/schema";
import { and, desc, eq, isNotNull } from "drizzle-orm";

/** Top completed hypotheses by Bradley–Terry rating (see lib/arena-ranking). */
export async function GET() {
  const db = getDB();
  const ranked = await db
    .select({
      id: hypotheses.id,
      statement: hypotheses.statement,
      domain: hypotheses.domains,
      rating: hypotheses.arenaElo,
      winRate: hypotheses.winRate,
      battles: hypotheses.arenaTotal,
    })
    .from(hypotheses)
    .where(and(eq(hypotheses.phase, "completed"), isNotNull(hypotheses.arenaElo)))
    .orderBy(desc(hypotheses.arenaElo), hypotheses.id)
    .limit(10);

  return Response.json(
    {
      data: ranked.map((h) => ({
        ...h,
        rating: h.rating ?? 0,
        winRate: h.winRate ?? 0,
        battles: h.battles ?? 0,
      })),
    },
    { headers: { "Cache-Control": "public, max-age=120, s-maxage=300" } },
  );
}
