interface CloudflareEnv {
  DB: D1Database;
  APP_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  /** Resend API key for verification and password-reset emails. */
  RESEND_API_KEY?: string;
  /** Sender on a Resend-verified domain, e.g. "OpenExperiments <auth@example.org>". */
  EMAIL_FROM?: string;
  MCP_SERVER_SECRET: string;
  MCP_WORKER_URL?: string;
  ZENODO_TOKEN?: string;
  ZENODO_API_URL?: string;
  ZENODO_COMMUNITY?: string;
  ZENODO_CONTACT_EMAIL?: string;
  /** Comma-separated user ids allowed to register DOIs for any hypothesis. */
  ADMIN_USER_IDS?: string;
  TRAFFIC_ANALYTICS?: AnalyticsEngineDataset;
  ANALYTICS_ENABLED?: string;
}
