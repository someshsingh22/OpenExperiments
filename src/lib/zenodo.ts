import { SITE_CONFIG } from "@/lib/constants";
import type { ZenodoMetadata } from "@/lib/doi-snapshot";

export interface ZenodoConfig {
  /** e.g. https://zenodo.org/api, or https://sandbox.zenodo.org/api for testing. */
  apiUrl: string;
  token: string;
  community: string | null;
  contactEmail: string;
}

export function zenodoConfigFromEnv(env: Partial<CloudflareEnv>): ZenodoConfig | null {
  const token = env.ZENODO_TOKEN?.trim();
  if (!token) return null;
  return {
    apiUrl: (env.ZENODO_API_URL?.trim() || "https://zenodo.org/api").replace(/\/+$/, ""),
    token,
    community: env.ZENODO_COMMUNITY?.trim() || null,
    contactEmail: env.ZENODO_CONTACT_EMAIL?.trim() || SITE_CONFIG.contactEmail,
  };
}

export interface ZenodoDeposition {
  id: number;
  submitted: boolean;
  state?: string;
  doi?: string;
  conceptdoi?: string;
  metadata?: { prereserve_doi?: { doi?: string } | boolean };
  files?: { id: string; filename: string }[];
  links: {
    bucket?: string;
    latest_draft?: string;
    record_html?: string;
    html?: string;
  };
}

export class ZenodoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ZenodoError";
  }
}

export function reservedDoi(dep: ZenodoDeposition): string | null {
  if (dep.doi) return dep.doi;
  const pre = dep.metadata?.prereserve_doi;
  return typeof pre === "object" && pre.doi ? pre.doi : null;
}

async function describeFailure(res: Response): Promise<string> {
  let detail = "";
  try {
    const body = (await res.json()) as {
      message?: string;
      errors?: { field?: string; message?: string; messages?: string[] }[];
    };
    const fieldErrors = (body.errors ?? [])
      .map((e) => `${e.field ?? "request"}: ${e.message ?? e.messages?.join(" ") ?? "invalid"}`)
      .join("; ");
    detail = [body.message, fieldErrors].filter(Boolean).join(" — ");
  } catch {
    // Non-JSON body; the status code is enough.
  }
  return `Zenodo ${res.status}${detail ? `: ${detail}` : ""}`.slice(0, 500);
}

export type ZenodoClient = ReturnType<typeof createZenodoClient>;

export function createZenodoClient(config: ZenodoConfig, fetchImpl: typeof fetch = fetch) {
  const origin = new URL(config.apiUrl).origin;
  const userAgent = `${SITE_CONFIG.name}/1.0 (+${SITE_CONFIG.url}; ${config.contactEmail})`;

  async function call<T>(pathOrUrl: string, init: RequestInit = {}): Promise<T> {
    const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${config.apiUrl}${pathOrUrl}`;
    // Bucket and draft links come from API responses; never send the token elsewhere.
    if (new URL(url).origin !== origin) {
      throw new ZenodoError(`Refusing to call non-Zenodo URL ${new URL(url).origin}`, 0);
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${config.token}`);
    headers.set("User-Agent", userAgent);
    headers.set("Accept", "application/json");
    const res = await fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new ZenodoError(await describeFailure(res), res.status);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    createDeposition: () => call<ZenodoDeposition>("/deposit/depositions", json("POST", {})),
    getDeposition: (id: number) => call<ZenodoDeposition>(`/deposit/depositions/${id}`),
    /** Opens (or returns the already open) draft for a new version of the latest published one. */
    async newVersionDraft(latestPublishedId: number): Promise<ZenodoDeposition> {
      const record = await call<ZenodoDeposition>(
        `/deposit/depositions/${latestPublishedId}/actions/newversion`,
        { method: "POST" },
      );
      if (!record.links.latest_draft) throw new ZenodoError("Zenodo returned no new draft", 0);
      return call<ZenodoDeposition>(record.links.latest_draft);
    },
    deleteFile: (id: number, fileId: string) =>
      call<void>(`/deposit/depositions/${id}/files/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
      }),
    uploadFile: (bucketUrl: string, name: string, body: string) =>
      call<unknown>(`${bucketUrl}/${encodeURIComponent(name)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body,
      }),
    updateMetadata: (id: number, metadata: ZenodoMetadata) =>
      call<ZenodoDeposition>(`/deposit/depositions/${id}`, json("PUT", { metadata })),
    publish: (id: number) =>
      call<ZenodoDeposition>(`/deposit/depositions/${id}/actions/publish`, { method: "POST" }),
  };
}
