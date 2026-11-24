interface CloudflareEnv {
  DB: D1Database;
  APP_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  TRAFFIC_ANALYTICS?: AnalyticsEngineDataset;
  ANALYTICS_ENABLED?: string;
  ANALYTICS_SAMPLE_RATE?: string;
}
