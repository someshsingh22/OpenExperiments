export const MCP_NAME = "openexperiments";
export const MCP_URL = `${(process.env.NEXT_PUBLIC_MCP_WORKER_URL || "https://openexperiments-mcp.singhksomesh.workers.dev").replace(/\/+$/, "")}/mcp`;
export const SKILL_URL =
  "https://github.com/someshsingh22/OpenExperiments/tree/main/skills/openexperiments";

export interface InstallTarget {
  id: string;
  label: string;
  /** One-click deeplink, when the client supports it. */
  href?: string;
  /** Text to copy (command, URL, or JSON). */
  copy: string;
  hint: string;
}

const b64 = (s: string) =>
  typeof btoa === "function" ? btoa(s) : Buffer.from(s, "utf8").toString("base64");

export function cursorInstallUrl(url = MCP_URL): string {
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${MCP_NAME}&config=${encodeURIComponent(b64(JSON.stringify({ url })))}`;
}

export function vscodeInstallUrl(url = MCP_URL): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: MCP_NAME, type: "http", url }))}`;
}

export function stdioConfig(token: string, apiUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_NAME]: {
          command: "npx",
          args: ["-y", "@openexperiments/mcp-server"],
          env: { OPENEXPERIMENTS_TOKEN: token, OPENEXPERIMENTS_API_URL: apiUrl },
        },
      },
    },
    null,
    2,
  );
}

/** Remote targets sign in with OAuth (no token); stdio needs a personal token. */
export function installTargets(token: string, apiUrl: string, url = MCP_URL): InstallTarget[] {
  return [
    {
      id: "claude",
      label: "Claude.ai / Claude Desktop",
      copy: url,
      hint: "Settings → Connectors → Add custom connector, paste the URL, sign in. The Skill loads automatically.",
    },
    {
      id: "chatgpt",
      label: "ChatGPT",
      copy: url,
      hint: "Settings → Apps & Connectors → Create (developer mode), paste the URL, sign in.",
    },
    {
      id: "claude-code",
      label: "Claude Code",
      copy: `claude mcp add --transport http ${MCP_NAME} ${url}`,
      hint: "Run in a terminal, then /mcp to sign in.",
    },
    {
      id: "cursor",
      label: "Cursor",
      href: cursorInstallUrl(url),
      copy: url,
      hint: "One-click install, then sign in when prompted.",
    },
    {
      id: "vscode",
      label: "VS Code (Copilot)",
      href: vscodeInstallUrl(url),
      copy: url,
      hint: "One-click install, then sign in when prompted.",
    },
    {
      id: "stdio",
      label: "Any client (local stdio)",
      copy: stdioConfig(token, apiUrl),
      hint: "Add to your client's MCP JSON config. Needs a personal token from below.",
    },
  ];
}
