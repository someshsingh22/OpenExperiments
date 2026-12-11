export const runtime = "edge";

import { getDB } from "@/db";
import { loadArenaRankings } from "@/lib/arena-matchup";

/** Top completed hypotheses by Bradley–Terry rating (see lib/arena-ranking). */
export async function GET() {
  const db = getDB();
  const data = await loadArenaRankings(db);

  return Response.json(
    { data },
    { headers: { "Cache-Control": "public, max-age=120, s-maxage=300" } },
  );
}
