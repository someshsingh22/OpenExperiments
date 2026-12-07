export const runtime = "edge";

import { and, eq } from "drizzle-orm";
import { getDB } from "@/db";
import { arenaMatchups, arenaVotes } from "@/db/schema";
import { getSession } from "@/lib/auth";
import { newPairId, parsePresentedMatchupId } from "@/lib/arena-pairing";
import { loadLlmCampaign, orientLlmChoice } from "@/lib/llm-alignment";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET(request: Request) {
  const user = await getSession(request, { allowEvent: true });
  if (!user) {
    return Response.json(
      { error: "Sign in to view personal LLM comparisons" },
      { status: 403, headers },
    );
  }
  const matchupId = new URL(request.url).searchParams.get("matchupId");
  if (!matchupId) {
    return Response.json({ error: "matchupId is required" }, { status: 400, headers });
  }
  const { baseId, reversed } = parsePresentedMatchupId(matchupId);
  const db = getDB();
  const [saved] = await db
    .select({ a: arenaMatchups.hypothesisAId, b: arenaMatchups.hypothesisBId })
    .from(arenaMatchups)
    .innerJoin(arenaVotes, eq(arenaVotes.matchupId, arenaMatchups.id))
    .where(and(eq(arenaMatchups.id, baseId), eq(arenaVotes.userId, user.id)))
    .limit(1);
  if (!saved) {
    return Response.json({ error: "Vote on this matchup first" }, { status: 403, headers });
  }
  const campaign = await loadLlmCampaign(db);
  const pair = campaign?.pairs.find((pair) => pair.pairId === newPairId(saved.a, saved.b));
  if (!campaign || !pair) return Response.json({ data: null }, { headers });
  // Canonical -> saved legacy row -> presented orientation.
  const flip = saved.a > saved.b !== reversed;
  return Response.json(
    {
      data: {
        campaignId: campaign.id,
        expiresAt: campaign.expiresAt,
        totalVotes: pair.votes.length,
        votes: pair.votes.map((vote) => ({ ...vote, vote: orientLlmChoice(vote.vote, flip) })),
      },
    },
    { headers },
  );
}
