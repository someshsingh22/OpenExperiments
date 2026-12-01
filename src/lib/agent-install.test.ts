import { describe, expect, it } from "vitest";
import { cursorInstallUrl, installTargets, vscodeInstallUrl } from "./agent-install";

const url = "https://mcp.example.com/mcp";

describe("agent install links", () => {
  it("encodes the Cursor deeplink config as base64 JSON", () => {
    const link = new URL(cursorInstallUrl(url));
    expect(link.protocol).toBe("cursor:");
    expect(link.searchParams.get("name")).toBe("openexperiments");
    const config = Buffer.from(link.searchParams.get("config") ?? "", "base64").toString("utf8");
    expect(JSON.parse(config)).toEqual({ url });
  });

  it("encodes the VS Code deeplink as URL-encoded JSON", () => {
    const link = vscodeInstallUrl(url);
    expect(link.startsWith("vscode:mcp/install?")).toBe(true);
    expect(JSON.parse(decodeURIComponent(link.split("?")[1]))).toEqual({
      name: "openexperiments",
      type: "http",
      url,
    });
  });

  it("puts the token only in the stdio target", () => {
    const targets = installTargets("oe_secret", "https://openexperiments.pages.dev", url);
    const withToken = targets.filter((t) => t.copy.includes("oe_secret")).map((t) => t.id);
    expect(withToken).toEqual(["stdio"]);
    expect(JSON.parse(targets.at(-1)!.copy).mcpServers.openexperiments.args).toEqual([
      "-y",
      "@openexperiments/mcp-server",
    ]);
  });
});

describe("plugin install commands", () => {
  it("match the plugin and marketplace manifests", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (p: string) =>
      JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), "utf8"));
    const market = read(".claude-plugin/marketplace.json");
    const plugin = read("plugins/openexperiments/.claude-plugin/plugin.json");
    expect(market.plugins.map((p: { name: string }) => p.name)).toContain(plugin.name);
    const cmd = installTargets("t", "https://x", url).find((t) => t.id === "claude-code")!.copy;
    expect(cmd).toContain(`/plugin install ${plugin.name}@${market.name}`);
    for (const f of ["mcp.json", ".mcp.json"]) {
      const servers = read(`plugins/openexperiments/${f}`).mcpServers;
      expect(Object.values(servers).map((s) => (s as { url: string }).url)).toEqual([
        "https://mcp.openexperiments.workers.dev/mcp",
      ]);
    }
  });
});
