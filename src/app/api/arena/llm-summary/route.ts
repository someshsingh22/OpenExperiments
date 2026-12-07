export const runtime = "edge";

import { getDB } from "@/db";
import { loadLlmCampaign, summarizeLlmCampaign } from "@/lib/llm-alignment";

export async function GET() {
  const campaign = await loadLlmCampaign(getDB());
  const now = Math.floor(Date.now() / 1000);
  const ttl = campaign ? Math.max(0, Math.min(15, campaign.expiresAt - now)) : 15;
  return Response.json(
    { data: summarizeLlmCampaign(campaign) },
    { headers: { "Cache-Control": `public, max-age=${ttl}` } },
  );
}
