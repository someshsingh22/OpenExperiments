// OAuth consent + callback: Worker consent page → OpenExperiments sign-in → code exchange → props { userId, appToken }.
import { Hono } from "hono";
import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export type Bindings = {
  OPENEXPERIMENTS_API_URL: string;
  OPENEXPERIMENTS_SITE_URL?: string;
  MCP_SERVER_SECRET: string;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
};
type State = { oauthReqInfo: AuthRequest; csrfToken: string };

export const AUTH_HELP =
  "Your OpenExperiments connection has expired or was revoked — reconnect the OpenExperiments connector in your AI assistant's settings.";
export const SIGN_IN_HELP =
  "Call submit_hypothesis or submit_experiment and your AI assistant will open OpenExperiments sign-in — new users can create a free account with Google there. Or connect the OpenExperiments connector with sign-in in your assistant's settings.";
const TTL = 600;
const STATE_COOKIE = "__Host-oe_mcp_state";
const CSRF_COOKIE = "__Host-oe_mcp_csrf";
const key = (nonce: string) => `oauth-state:${nonce}`;
const trim = (url: string) => url.replace(/\/+$/, "");

const esc = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const random = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
const getCookie = (req: Request, name: string) =>
  req.headers
    .get("Cookie")
    ?.split(";")
    .map((p) => p.trim().split("="))
    .find(([n]) => n === name)
    ?.slice(1)
    .join("=");
const redirect = (location: string, ...cookies: string[]) => {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
};
const fail = (message: string, status: number) =>
  new Response(message, { status, headers: { "Set-Cookie": cookie(STATE_COOKIE, "", 0) } });
const loadState = async (kv: KVNamespace, nonce: string) => {
  const raw = await kv.get(key(nonce));
  try {
    return raw ? (JSON.parse(raw) as State) : null;
  } catch {
    return null;
  }
};
const page = (title: string, body: string) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>` +
      `<style>body{font-family:system-ui,sans-serif;line-height:1.6;margin:2rem auto;max-width:720px;padding:0 1rem;color:#17202a}code{background:#f3f4f6;padding:0 .25rem}` +
      `dd{margin:0 0 .5rem;overflow-wrap:anywhere}button{border:0;border-radius:.5rem;cursor:pointer;font-weight:700;margin-right:.75rem;padding:.7rem 1rem}.ok{background:#0f766e;color:#fff}</style>` +
      `</head><body><h1>${title}</h1>${body}</body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      },
    },
  );

const app = new Hono<{ Bindings: Bindings }>();

app.get("/", (c) =>
  page(
    "OpenExperiments MCP Connector",
    `<p>Remote MCP endpoint (Streamable HTTP): <code>${esc(new URL(c.req.url).origin)}/mcp</code></p>` +
      "<p>Add it as a custom connector in your AI assistant. Exploring works without an account; when you submit, sign in to OpenExperiments (or create a free account with Google) and approve.</p>",
  ),
);
app.get("/health", (c) => c.json({ ok: true }));

app.use("/authorize", async (c, next) =>
  c.env.MCP_SERVER_SECRET ? next() : c.text("Connector is not configured", 500),
);
app.use("/callback", async (c, next) =>
  c.env.MCP_SERVER_SECRET ? next() : c.text("Connector is not configured", 500),
);

app.get("/authorize", async (c) => {
  const info = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw).catch(() => null);
  const client = info?.clientId ? await c.env.OAUTH_PROVIDER.lookupClient(info.clientId) : null;
  if (!info || !client) return c.text("Invalid OAuth request or unknown client", 400);
  const nonce = random();
  const csrfToken = random();
  await c.env.OAUTH_KV.put(
    key(nonce),
    JSON.stringify({ oauthReqInfo: info, csrfToken } satisfies State),
    { expirationTtl: TTL },
  );
  const res = page(
    "Approve OpenExperiments access?",
    `<p><strong>${esc(client.clientName || client.clientId)}</strong> wants to act as you on OpenExperiments.</p>` +
      `<dl><dt>Client website</dt><dd>${esc(client.clientUri || "Not provided")}</dd><dt>Redirect URI</dt><dd>${esc(info.redirectUri)}</dd></dl>` +
      "<p>It will be able to <strong>explore</strong> hypotheses, research context and guides, and <strong>submit hypotheses and experiments</strong> " +
      "labelled Agent only or Agent + Human (rate-limited). It cannot vote, comment, star, edit your profile or upload datasets. Revoke any time in Settings → MCP.</p>" +
      `<form method="post" action="/authorize"><input type="hidden" name="nonce" value="${esc(nonce)}"><input type="hidden" name="csrf_token" value="${esc(csrfToken)}">` +
      `<button class="ok" name="decision" value="approve">Approve</button><button name="decision" value="deny">Deny</button></form>`,
  );
  res.headers.append("Set-Cookie", cookie(CSRF_COOKIE, `${nonce}.${csrfToken}`, TTL));
  return res;
});

app.post("/authorize", async (c) => {
  const form = await c.req.raw.formData().catch(() => null);
  const [nonce, csrfToken, decision] = ["nonce", "csrf_token", "decision"]
    .map((n) => form?.get(n))
    .map((v) => (typeof v === "string" ? v : ""));
  if (!nonce || !csrfToken || getCookie(c.req.raw, CSRF_COOKIE) !== `${nonce}.${csrfToken}`)
    return c.text("Invalid CSRF token", 403);
  const state = await loadState(c.env.OAUTH_KV, nonce);
  if (state?.csrfToken !== csrfToken)
    return c.text("Expired or invalid authorization request", 400);
  if (decision === "deny") {
    await c.env.OAUTH_KV.delete(key(nonce));
    const deny = new URL(state.oauthReqInfo.redirectUri);
    deny.searchParams.set("error", "access_denied");
    if (state.oauthReqInfo.state) deny.searchParams.set("state", state.oauthReqInfo.state);
    return redirect(deny.href, cookie(CSRF_COOKIE, "", 0), cookie(STATE_COOKIE, "", 0));
  }
  if (decision !== "approve") return c.text("Invalid decision", 400);
  const dest = new URL(`${trim(c.env.OPENEXPERIMENTS_API_URL)}/api/auth/mcp/authorize`);
  dest.searchParams.set("redirect_uri", `${new URL(c.req.url).origin}/callback`);
  dest.searchParams.set("state", nonce);
  return redirect(dest.href, cookie(STATE_COOKIE, nonce, TTL), cookie(CSRF_COOKIE, "", 0));
});

app.get("/callback", async (c) => {
  const { code, state: nonce } = c.req.query();
  if (!code || !nonce) return c.text("Missing code or state", 400);
  if (getCookie(c.req.raw, STATE_COOKIE) !== nonce) return fail("Invalid OAuth state", 400);
  const state = await loadState(c.env.OAUTH_KV, nonce);
  await c.env.OAUTH_KV.delete(key(nonce));
  if (!state) return fail("Expired or invalid OAuth state", 400);

  const res = await fetch(`${trim(c.env.OPENEXPERIMENTS_API_URL)}/api/auth/mcp/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MCP-Secret": c.env.MCP_SERVER_SECRET },
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res?.ok)
    return fail(
      `OpenExperiments token exchange failed (${res?.status ?? "unreachable"})`,
      !res || res.status >= 500 ? 502 : 400,
    );
  const t = (await res.json().catch(() => null)) as { token?: unknown; userId?: unknown } | null;
  if (typeof t?.token !== "string" || typeof t.userId !== "string")
    return fail("Invalid token exchange response", 502);

  const { redirectTo } = await c.env.OAUTH_PROVIDER.completeAuthorization({
    request: state.oauthReqInfo,
    userId: t.userId,
    metadata: { clientId: state.oauthReqInfo.clientId },
    scope: state.oauthReqInfo.scope || [],
    props: { userId: t.userId, appToken: t.token },
  });
  return redirect(redirectTo, cookie(STATE_COOKIE, "", 0));
});

app.all("*", (c) => c.text("Not found", 404));

export default app;
