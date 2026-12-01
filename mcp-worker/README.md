# OpenExperiments Remote MCP Worker

Cloudflare Worker that exposes OpenExperiments as a remote MCP connector for Claude.ai, ChatGPT, Claude Code, and other MCP clients. The connector can explore hypotheses and submit hypotheses and experiments (Agent only or Agent + Human). It cannot vote, comment, star, edit profiles or upload datasets.

## Architecture

- `@cloudflare/workers-oauth-provider` implements OAuth 2.1 discovery, dynamic client registration, token issuance, and token validation.
- Stateless: each `POST /mcp` builds a fresh `McpServer` + Streamable HTTP transport (JSON responses) via `@openexperiments/mcp-server/http`. No Durable Objects, no SSE, no session state. `GET`/`DELETE /mcp` return 405.
- Tools, prompts and resources come from `../mcp-server` (built `dist/`), shared with the stdio server.
- Access tokens live 30 days and refresh tokens 180 days, to keep KV writes low (free tier: 1k/day).
- Public reads: a `POST /mcp` without `Authorization` is served anonymously unless it calls `submit_hypothesis` / `submit_experiment`. Those (and every request carrying a token) go through the OAuth provider, so a signed-out submit gets the standard `401` + `WWW-Authenticate: resource_metadata` challenge and the client opens sign-in. New users sign up with Google there. ChatGPT (detected by `params._meta["openai/subject"]`) ignores 401 on tool calls, so its signed-out submits are answered with an `isError` result carrying `_meta["mcp/www_authenticate"]` instead; tools advertise `_meta.securitySchemes` for its "OAuth or no authentication" mode. Anonymous calls forward `CF-Connecting-IP` to the app as `X-OpenExperiments-Client-IP` with `X-MCP-Secret`, so per-IP read limits apply to the real client.
- The worker delegates user login to the Next.js app, exchanges the app one-time code for an OpenExperiments bearer token, and stores that token in OAuth grant props.

## OAuth flow

```text
MCP client
  -> GET /.well-known/oauth-authorization-server
  -> POST /register
  -> GET /authorize?client_id=...&redirect_uri=...&state=client-state&code_challenge=...
Worker
  -> validates the OAuth request with workers-oauth-provider
  -> stores request in OAUTH_KV under a random nonce
  -> shows consent page with CSRF protection
User approves
  -> POST /authorize
Worker
  -> redirects to {OPENEXPERIMENTS_API_URL}/api/auth/mcp/authorize?redirect_uri={worker}/callback&state={nonce}
OpenExperiments app
  -> requires app login, then redirects to {worker}/callback?code=...&state={nonce}
Worker
  -> verifies nonce cookie + KV state
  -> POSTs code to /api/auth/mcp/token with X-MCP-Secret
  -> completes OAuth authorization and stores { userId, appToken } in grant props
MCP client
  -> calls POST /mcp with the issued bearer token
```

## Local development

1. Run the OpenExperiments app on `http://localhost:3000` with matching `MCP_SERVER_SECRET` and `MCP_WORKER_URL=http://localhost:8787`.
2. Create local worker vars:

   ```bash
   cd mcp-worker
   cp .dev.vars.example .dev.vars
   ```

3. Start the worker:

   ```bash
   npm run dev -- --port 8787
   ```

Useful local endpoints:

- Landing page: `http://localhost:8787/`
- Health: `http://localhost:8787/health`
- Streamable HTTP MCP: `http://localhost:8787/mcp`

## Deployment

1. Create the OAuth KV namespace from this directory and copy the generated ID into `wrangler.jsonc`:

   ```bash
   cd mcp-worker
   npx wrangler kv namespace create OAUTH_KV
   ```

2. Set worker secrets:

   ```bash
   npx wrangler secret put MCP_SERVER_SECRET
   ```

3. Configure worker vars in `wrangler.jsonc`:
   - `OPENEXPERIMENTS_API_URL` — app API origin, e.g. `https://openexperiments.pages.dev`
   - `OPENEXPERIMENTS_SITE_URL` — public website origin; defaults in code to the API URL if omitted

4. Configure matching app environment:
   - `MCP_WORKER_URL=https://<worker-origin>`
   - `NEXT_PUBLIC_MCP_WORKER_URL=https://<worker-origin>`
   - `MCP_SERVER_SECRET=<same secret as worker>`

5. Deploy:

   ```bash
   npm run deploy
   ```

`predev` and `predeploy` build `../mcp-server` first so the worker imports the latest shared `dist/` module.

## Adding the connector

- Claude Code:

  ```bash
  claude mcp add --transport http openexperiments https://<worker-origin>/mcp
  ```

- Claude.ai / ChatGPT: add a custom remote MCP connector URL using `https://<worker-origin>/mcp`.

## Security notes

- OAuth state is an unguessable nonce stored server-side in KV for 10 minutes and bound to a `__Host-` HttpOnly cookie.
- The consent screen HTML escapes all dynamic client values, uses a strict CSP, and denies framing.
- Approval POSTs require a CSRF token stored in KV and in a `__Host-` cookie.
- App code exchange is server-to-server only and requires `X-MCP-Secret`.
- Upstream token-exchange error bodies are not reflected to users.
- Missing `MCP_SERVER_SECRET` fails closed.
