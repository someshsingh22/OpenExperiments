// Stateless Streamable HTTP (used by mcp-worker): a fresh server + transport per request,
// JSON responses, no sessions, no SSE, no Durable Objects. Runtime-neutral (Web APIs only).
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer, type Options } from "./register.js";

export async function handleMcpRequest(request: Request, opts: Options): Promise<Response> {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await createServer(opts).connect(transport);
  return transport.handleRequest(request);
}
