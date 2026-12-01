// Stateless remote MCP: a fresh McpServer per request. Exploring is public; submitting needs
// OAuth 2.1 (DCR + resource metadata), so signed-out submit calls get the provider's 401
// challenge and the MCP client opens OpenExperiments sign-in (new users sign up there).
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { handleMcpRequest } from "@openexperiments/mcp-server/http";
import app, { AUTH_HELP, SIGN_IN_HELP, type Bindings } from "./app-handler";

const DAY = 86_400;
const AUTH_TOOLS = new Set(["submit_hypothesis", "submit_experiment"]);

const mcpOptions = (env: Bindings) => ({
  apiUrl: env.OPENEXPERIMENTS_API_URL,
  siteUrl: env.OPENEXPERIMENTS_SITE_URL || env.OPENEXPERIMENTS_API_URL,
  authHelp: AUTH_HELP,
  signInHelp: SIGN_IN_HELP,
});

const provider = new OAuthProvider<Bindings>({
  apiHandlers: {
    "/mcp": {
      fetch: (request, env, ctx) =>
        handleMcpRequest(request, {
          ...mcpOptions(env),
          getAuthToken: () =>
            (ctx as ExecutionContext & { props?: { appToken?: string } }).props?.appToken,
        }),
    },
  },
  defaultHandler: app,
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
  allowPlainPKCE: false,
  scopesSupported: ["openexperiments"],
  // Long TTLs: every token issue/refresh is a KV write (free tier: 1k/day).
  accessTokenTTL: 30 * DAY,
  refreshTokenTTL: 180 * DAY,
  resourceMetadata: {
    resource_name: "OpenExperiments MCP Connector",
    scopes_supported: ["openexperiments"],
    bearer_methods_supported: ["header"],
  },
});

/** True when a JSON-RPC message (or batch) calls a tool that needs a signed-in user. */
export async function needsAuth(request: Request): Promise<boolean> {
  const body = await request.json().catch(() => null);
  return (Array.isArray(body) ? body : [body]).some(
    (m) =>
      m?.method === "tools/call" &&
      typeof m.params?.name === "string" &&
      AUTH_TOOLS.has(m.params.name),
  );
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const anonymous =
      new URL(request.url).pathname === "/mcp" &&
      !request.headers.has("Authorization") &&
      !(request.method === "POST" && (await needsAuth(request.clone())));
    if (!anonymous) return provider.fetch(request, env, ctx);
    const ip = request.headers.get("CF-Connecting-IP");
    return handleMcpRequest(request, {
      ...mcpOptions(env),
      getAuthToken: () => undefined,
      headers:
        ip && env.MCP_SERVER_SECRET
          ? { "X-MCP-Secret": env.MCP_SERVER_SECRET, "X-OpenExperiments-Client-IP": ip }
          : undefined,
    });
  },
} satisfies ExportedHandler<Bindings>;
