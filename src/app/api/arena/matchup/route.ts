export const runtime = "edge";

import { getDB } from "@/db";
import { arenaVoter } from "@/lib/arena-pairing";
import { loadMatchupForVoter } from "@/lib/arena-matchup";

export async function GET(request: Request) {
  const db = getDB();
  const { searchParams } = new URL(request.url);
  const domains = searchParams.getAll("domain").filter(Boolean);
  const matchup = await loadMatchupForVoter(db, arenaVoter(request), domains);
  if (!matchup) {
    return Response.json({ error: "No matchups available" }, { status: 404 });
  }

  return Response.json(
    { data: matchup },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
  );
}
