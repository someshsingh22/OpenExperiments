export const runtime = "edge";

import type { Metadata } from "next";
import { McpSettingsClient } from "@/components/mcp-settings-client";

export const metadata: Metadata = {
  title: "Use with AI",
  description: "Connect Claude, ChatGPT, Cursor, VS Code, or any MCP client to OpenExperiments.",
};

export default function McpSettingsPage() {
  return <McpSettingsClient />;
}
