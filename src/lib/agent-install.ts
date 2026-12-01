export const MCP_NAME = "openexperiments";
export const MCP_URL = `${(process.env.NEXT_PUBLIC_MCP_WORKER_URL || "https://mcp.openexperiments.workers.dev").replace(/\/+$/, "")}/mcp`;
export const REPO = "someshsingh22/OpenExperiments";
export const REPO_URL = `https://github.com/${REPO}`;
export const SKILL_URL = `${REPO_URL}/tree/main/plugins/openexperiments/skills/openexperiments`;
/** `<plugin>@<marketplace>`; both are "openexperiments" (plugins/openexperiments, .claude-plugin/marketplace.json). */
const PLUGIN = `${MCP_NAME}@${MCP_NAME}`;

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
      href: "https://claude.ai/customize/plugins/yours",
      copy: REPO_URL,
      hint: "Plugin (connector + Skill): Add → Add marketplace, paste this URL, install OpenExperiments, then connect its connector. Connector only: Settings → Connectors → Add custom connector with the server URL.",
    },
    {
      id: "chatgpt",
      label: "ChatGPT",
      href: "https://chatgpt.com/plugins",
      copy: url,
      hint: "+ → Add custom MCP server, paste the URL, choose “OAuth or no authentication”, then Create as a plugin. Type @OpenExperiments in a chat.",
    },
    {
      id: "claude-code",
      label: "Claude Code",
      copy: `/plugin marketplace add ${REPO}\n/plugin install ${PLUGIN}`,
      hint: "Run inside Claude Code. Installs the connector and the Skill; /mcp signs you in when you submit.",
    },
    {
      id: "copilot-cli",
      label: "GitHub Copilot CLI",
      copy: `copilot plugin marketplace add ${REPO}\ncopilot plugin install ${PLUGIN}`,
      hint: "Run in a terminal. Installs the connector and the Skill.",
    },
    {
      id: "codex",
      label: "Codex",
      copy: `codex plugin marketplace add ${REPO}`,
      hint: "Run in a terminal, then install OpenExperiments from /plugins in Codex.",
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
      id: "gemini",
      label: "Gemini CLI",
      copy: `gemini mcp add --transport http ${MCP_NAME} ${url}`,
      hint: "Run in a terminal. For the Skill too, clone the repo and run gemini extensions install ./plugins/openexperiments.",
    },
    {
      id: "stdio",
      label: "Any client (local stdio)",
      copy: stdioConfig(token, apiUrl),
      hint: "Add to your client's MCP JSON config. Needs a personal token from below.",
    },
  ];
}
