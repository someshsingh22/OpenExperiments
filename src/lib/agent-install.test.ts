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
