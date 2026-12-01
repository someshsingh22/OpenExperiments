#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./register.js";

const env = process.env;
await createServer({
  apiUrl: env.OPENEXPERIMENTS_API_URL || "https://openexperiments.pages.dev",
  getAuthToken: () => env.OPENEXPERIMENTS_TOKEN || undefined,
}).connect(new StdioServerTransport());
