export const runtime = "edge";

import { getRequestContext } from "@cloudflare/next-on-pages";
import { getDB } from "@/db";
import { consumeAuthCode, createMcpToken } from "@/lib/mcp-tokens";
import { isValidSecret } from "@/lib/mcp-worker-auth";

export async function POST(request: Request) {
  const { env } = getRequestContext();

  if (!env.MCP_SERVER_SECRET) {
    return Response.json({ error: "MCP token exchange is not configured" }, { status: 503 });
  }

  const secret = request.headers.get("x-mcp-secret");
  if (!(await isValidSecret(secret, env.MCP_SERVER_SECRET))) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const body: unknown = await request.json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("code" in body) ||
    typeof (body as Record<string, unknown>).code !== "string"
  ) {
    return Response.json({ error: "Request body must include a string `code`" }, { status: 400 });
  }

  const { code } = body as { code: string };
  const db = getDB();

  const userId = await consumeAuthCode(db, code);
  if (!userId) {
    return Response.json({ error: "Invalid or expired authorization code" }, { status: 400 });
  }

  const created = await createMcpToken(db, userId, {
    label: "Remote MCP connector",
    source: "oauth",
  });
  return Response.json({ token: created.token, userId });
}
