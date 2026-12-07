export const runtime = "edge";

import { getDB } from "@/db";
import { loadActiveTopics } from "@/lib/interests";

export async function GET() {
  const data = await loadActiveTopics(getDB());
  return Response.json(
    { data },
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } },
  );
}
