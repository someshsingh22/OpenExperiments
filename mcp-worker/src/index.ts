// Stateless remote MCP: OAuth 2.1 (DCR + resource metadata) in front of a fresh McpServer per request.
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { handleMcpRequest } from "@openexperiments/mcp-server/http";
import app, { AUTH_HELP, type Bindings } from "./app-handler";

const DAY = 86_400;

export default new OAuthProvider<Bindings>({
  apiHandlers: {
    "/mcp": {
      fetch: (request, env, ctx) =>
        handleMcpRequest(request, {
          apiUrl: env.OPENEXPERIMENTS_API_URL,
          siteUrl: env.OPENEXPERIMENTS_SITE_URL || env.OPENEXPERIMENTS_API_URL,
          getAuthToken: () =>
            (ctx as ExecutionContext & { props?: { appToken?: string } }).props?.appToken,
          authHelp: AUTH_HELP,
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
