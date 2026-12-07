export const runtime = "edge";

import { getDB } from "@/db";
import { getSession } from "@/lib/auth";
import { buildAlignment, loadHumanComparisons, loadLlmCampaign } from "@/lib/llm-alignment";

export async function GET(request: Request) {
  const db = getDB();
  const [user, campaign] = await Promise.all([
    getSession(request, { allowEvent: true }),
    loadLlmCampaign(db),
  ]);
  const history = user ? await loadHumanComparisons(db, user.id) : [];
  return Response.json(
    { data: buildAlignment(campaign, history, !user) },
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
  );
}
