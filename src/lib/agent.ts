import { getSession } from "@/lib/auth";
import { SITE_CONFIG } from "@/lib/constants";
import { isValidSecret } from "@/lib/mcp-worker-auth";
import { enforceIpRateLimit, enforceUserRateLimit, RATE_LIMITS } from "@/lib/rate-limit";

// Agent (token) access helpers. Contract: docs/agent-access.md.

export const NO_STORE = { "Cache-Control": "private, no-store" };

export type AgentSource = "ai_agent" | "human_agent";

export function agentError(
  status: number,
  code: string,
  error: string,
  extra?: Record<string, unknown>,
): Response {
  return Response.json({ error, code, ...extra }, { status, headers: NO_STORE });
}

export const isBearer = (request: Request) =>
  request.headers.get("authorization")?.startsWith("Bearer ") === true;

/** Non-agent mutating routes: tokens may only submit hypotheses and experiments. */
export function rejectBearer(request: Request): Response | null {
  return isBearer(request)
    ? agentError(
        403,
        "agent_action_not_allowed",
        "Agent tokens can only submit hypotheses and experiments",
      )
    : null;
}

export const authRequired = () => agentError(401, "auth_required", "Authentication required");

export const validationFailed = (errors: { field: string; message: string }[]) =>
  agentError(400, "validation_failed", errors[0]?.message ?? "Invalid request", { errors });

export const hypothesisUrl = (id: string) => `${SITE_CONFIG.url}/hypothesis/${id}`;

export const truncate = (s: string, max = 400) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Authorship mode for token submissions, or the error response to return. */
export function agentMode(
  body: Record<string, unknown>,
): { source: AgentSource; agentName: string } | Response {
  const { source, agentName, humanConfirmed } = body;
  if (source !== "ai_agent" && source !== "human_agent") {
    return agentError(
      403,
      "human_only_via_website",
      'Agent submissions must set source to "ai_agent" or "human_agent"; human-only submissions use the website',
    );
  }
  const name = typeof agentName === "string" ? agentName.trim() : "";
  const errors = [];
  if (!name || name.length > 100) {
    errors.push({ field: "agentName", message: "agentName is required (max 100 characters)" });
  }
  if (source === "human_agent" && humanConfirmed !== true) {
    errors.push({
      field: "humanConfirmed",
      message: "humanConfirmed must be true when source is human_agent",
    });
  }
  return errors.length ? validationFailed(errors) : { source, agentName: name };
}

/** Per-mode submission bucket, shared by hypotheses and experiments. */
export const submitLimit = (userId: string, source: AgentSource) =>
  enforceUserRateLimit(
    userId,
    source === "human_agent" ? RATE_LIMITS.agent_submit_collab : RATE_LIMITS.agent_submit_solo,
  );

/**
 * Client IP for anonymous agent reads. The remote MCP worker calls from Cloudflare's
 * egress, so it forwards the end client's IP, trusted only with the shared secret.
 */
async function anonymousIp(request: Request): Promise<string | undefined> {
  const forwarded = request.headers.get("x-openexperiments-client-ip")?.trim();
  if (!forwarded || forwarded.length > 64) return undefined;
  let secret: string | undefined;
  try {
    // Lazy: next-on-pages pulls in `server-only`, which shared importers' tests can't load.
    const { getRequestContext } = await import("@cloudflare/next-on-pages");
    secret = getRequestContext().env.MCP_SERVER_SECRET;
  } catch {
    return undefined;
  }
  return (await isValidSecret(request.headers.get("x-mcp-secret"), secret)) ? forwarded : undefined;
}

/**
 * Agent GET handler wrapper: public reads, `agent_explore` bucket, no-store JSON.
 * Signed-in agents are limited per user; anonymous ones per IP. A token that is
 * sent but invalid still fails with auth_required so clients know to reconnect.
 */
export async function agentRead(
  request: Request,
  run: () => Promise<Response | object>,
): Promise<Response> {
  let limit;
  if (isBearer(request)) {
    const user = await getSession(request, { allowBearer: true });
    if (!user) return authRequired();
    limit = await enforceUserRateLimit(user.id, RATE_LIMITS.agent_explore);
  } else {
    limit = await enforceIpRateLimit(
      request,
      RATE_LIMITS.agent_explore,
      await anonymousIp(request),
    );
  }
  if (limit.response) return limit.response;
  const out = await run();
  if (out instanceof Response) return out;
  return Response.json(out, { headers: { ...limit.headers, ...NO_STORE } });
}
