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

type Rpc = { method?: string; params?: { name?: unknown; _meta?: Record<string, unknown> } };

/**
 * Inspects a signed-out POST /mcp: does it call a submit tool, and is it from ChatGPT?
 * ChatGPT ignores HTTP 401 on tool calls; it opens sign-in only for tool results carrying
 * `_meta["mcp/www_authenticate"]`. Its `openai/subject` hint picks that format only; both
 * paths still deny the call.
 */
export async function inspect(request: Request): Promise<{ submit: boolean; chatgpt: boolean }> {
  const body: unknown = await request.json().catch(() => null);
  const calls = (Array.isArray(body) ? body : [body]).filter(
    (m): m is Rpc => (m as Rpc | null)?.method === "tools/call",
  );
  return {
    submit: calls.some((m) => typeof m.params?.name === "string" && AUTH_TOOLS.has(m.params.name)),
    chatgpt: calls.some((m) => typeof m.params?._meta?.["openai/subject"] === "string"),
  };
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp" || request.headers.has("Authorization"))
      return provider.fetch(request, env, ctx);
    const { submit, chatgpt } =
      request.method === "POST"
        ? await inspect(request.clone())
        : { submit: false, chatgpt: false };
    // Spec clients: HTTP 401 + WWW-Authenticate starts OAuth (sign-in, or sign-up for new users).
    if (submit && !chatgpt) return provider.fetch(request, env, ctx);
    const ip = request.headers.get("CF-Connecting-IP");
    return handleMcpRequest(request, {
      ...mcpOptions(env),
      getAuthToken: () => undefined,
      authChallenge: `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource", error="invalid_token", error_description="Sign in to OpenExperiments (or create a free account) to submit"`,
      headers:
        ip && env.MCP_SERVER_SECRET
          ? { "X-MCP-Secret": env.MCP_SERVER_SECRET, "X-OpenExperiments-Client-IP": ip }
          : undefined,
    });
  },
} satisfies ExportedHandler<Bindings>;
