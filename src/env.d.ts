interface CloudflareEnv {
  DB: D1Database;
  APP_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  MCP_SERVER_SECRET: string;
  MCP_WORKER_URL?: string;
  TRAFFIC_ANALYTICS?: AnalyticsEngineDataset;
  ANALYTICS_ENABLED?: string;
}
