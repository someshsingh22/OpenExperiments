"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Bot, Check, Copy, ExternalLink, KeyRound, Loader2, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { installTargets, MCP_URL, SKILL_URL } from "@/lib/agent-install";
import { createMcpToken, getMcpTokens, revokeMcpToken } from "@/lib/api";
import { SITE_CONFIG } from "@/lib/constants";
import type { CreatedMcpToken, McpTokenSummary } from "@/lib/types";

function formatDate(value: string | null): string {
  if (!value) return "Never";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function sourceLabel(source: McpTokenSummary["source"]): string {
  return source === "oauth" ? "Remote connector" : "Personal";
}

export function McpSettingsClient() {
  const { user, loading: authLoading, setShowAuthModal } = useAuth();
  const [tokens, setTokens] = useState<McpTokenSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [label, setLabel] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<"7" | "30" | "90" | "365" | "none">("90");
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<CreatedMcpToken | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [siteOrigin, setSiteOrigin] = useState<string>(SITE_CONFIG.url);

  useEffect(() => {
    setSiteOrigin(window.location.origin);
  }, []);

  const targets = useMemo(
    () => installTargets(createdToken?.token ?? "<paste-token-shown-once>", siteOrigin),
    [createdToken, siteOrigin],
  );

  const loadTokens = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError("");
    try {
      const res = await getMcpTokens();
      setTokens(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load MCP tokens");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadTokens();
    }
  }, [loadTokens, user]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setError("");
    setCreatedToken(null);
    try {
      const expires =
        expiresInDays === "none" ? null : (Number(expiresInDays) as 7 | 30 | 90 | 365);
      const token = await createMcpToken({
        label: label.trim() || undefined,
        expiresInDays: expires,
      });
      setCreatedToken(token);
      setLabel("");
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create MCP token");
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(key);
    window.setTimeout(() => setCopied(null), 1500);
  };

  const handleRevoke = async (id: string) => {
    setError("");
    try {
      await revokeMcpToken(id);
      setTokens((current) => current.filter((token) => token.id !== id));
      if (createdToken?.id === id) setCreatedToken(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke MCP token");
    }
  };

  if (authLoading) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-stone-400" />
      </div>
    );
  }

  const copyButton = (key: string, value: string, label = "Copy") => (
    <button
      onClick={() => handleCopy(key, value)}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
    >
      {copied === key ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied === key ? "Copied" : label}
    </button>
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <div className="mb-8">
        <div className="mb-2 flex items-center gap-2">
          <Bot className="h-5 w-5 text-stone-500" />
          <h1 className="text-2xl font-semibold text-stone-900">Use with AI</h1>
        </div>
        <p className="text-sm text-stone-500">
          Explore ideas, draft well-formed hypotheses, and submit them from Claude, ChatGPT, Cursor,
          VS Code, or any MCP client.
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-stone-600">
          <li>
            Agents can explore ideas and submit hypotheses and experiments. Voting stays human-only
            on the website.
          </li>
          <li>
            Every submission is <strong>Agent-only</strong> or <strong>Agent + Human</strong> (you
            reviewed and confirmed it).
          </li>
          <li>
            Limits per account: 30 explore calls/hour, 10 Agent + Human submissions/day, 3
            Agent-only submissions/day. Ideation guides are unlimited.
          </li>
        </ul>
      </div>

      {error && (
        <div className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <section className="mb-8 rounded-xl border border-stone-200 bg-white p-5">
        <h2 className="mb-1 text-lg font-semibold text-stone-900">Connect your AI assistant</h2>
        <p className="mb-4 text-sm text-stone-500">
          Remote connectors need no token: exploring works signed out, and submitting asks you to
          sign in with your OpenExperiments account. Server URL:{" "}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs text-stone-700">
            {MCP_URL}
          </code>
        </p>
        <div className="divide-y divide-stone-100 rounded-lg border border-stone-200">
          {targets.map((t) => (
            <div key={t.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-stone-800">{t.label}</h3>
                <div className="flex gap-2">
                  {t.href && (
                    <a
                      href={t.href}
                      className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                    >
                      {t.href.startsWith("https:") ? "Open" : "Install"}
                    </a>
                  )}
                  {copyButton(t.id, t.copy)}
                </div>
              </div>
              <p className="text-xs text-stone-500">{t.hint}</p>
              {t.copy.includes("\n") && (
                <pre className="overflow-x-auto rounded-md bg-stone-950 p-3 text-xs text-stone-100">
                  {t.copy}
                </pre>
              )}
              {!t.copy.includes("\n") && t.copy !== MCP_URL && (
                <code className="block overflow-x-auto rounded-md bg-stone-50 px-3 py-2 text-xs text-stone-700">
                  {t.copy}
                </code>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="mb-8 rounded-xl border border-stone-200 bg-white p-5">
        <h2 className="mb-1 text-lg font-semibold text-stone-900">OpenExperiments Skill</h2>
        <p className="mb-3 text-sm text-stone-500">
          The Skill teaches your agent the platform, collaborative and agent-only submission flows,
          constructs, and citations. The plugin installs above (Claude, Claude Code, Copilot CLI,
          Codex) include it, and MCP clients that support skills get it from the server. Otherwise,
          install it yourself:
        </p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-stone-600">
          <li>
            <strong>Agents that read skill folders:</strong> copy the folder to your agent&apos;s
            skills directory, e.g. <code className="text-xs">~/.claude/skills/openexperiments</code>
          </li>
          <li>
            <strong>Claude.ai:</strong> zip the folder and upload it under Customize → Skills
          </li>
        </ul>
        <a
          href={SKILL_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-stone-900 underline underline-offset-2"
        >
          View Skill on GitHub <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </section>

      {!user ? (
        <section className="rounded-xl border border-stone-200 bg-white p-5 text-center">
          <KeyRound className="mx-auto mb-3 h-8 w-8 text-stone-300" />
          <p className="mb-4 text-sm text-stone-500">
            Sign in to create personal tokens for local (stdio) clients.
          </p>
          <button
            onClick={() => setShowAuthModal(true)}
            className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
          >
            Sign in
          </button>
        </section>
      ) : (
        <>
          {createdToken && (
            <section className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-5">
              <h2 className="mb-2 text-sm font-semibold text-amber-900">Copy your token now</h2>
              <p className="mb-3 text-sm text-amber-800">
                This plaintext token is shown once and is already filled into the local stdio config
                above. Store it securely before leaving this page.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-md bg-white px-3 py-2 text-xs text-stone-800">
                  {createdToken.token}
                </code>
                {copyButton("token", createdToken.token)}
              </div>
            </section>
          )}

          <section className="rounded-xl border border-stone-200 bg-white p-5">
            <h2 className="mb-4 text-lg font-semibold text-stone-900">Tokens</h2>
            <form onSubmit={handleCreate} className="mb-6 grid gap-3 md:grid-cols-[1fr_160px_auto]">
              <input
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                maxLength={100}
                placeholder="Label (optional)"
                className="rounded-md border border-stone-200 px-3 py-2 text-sm text-stone-800 placeholder-stone-400 focus:border-stone-300 focus:ring-1 focus:ring-stone-300 focus:outline-none"
              />
              <select
                value={expiresInDays}
                onChange={(event) =>
                  setExpiresInDays(event.target.value as "7" | "30" | "90" | "365" | "none")
                }
                className="rounded-md border border-stone-200 px-3 py-2 text-sm text-stone-800 focus:border-stone-300 focus:ring-1 focus:ring-stone-300 focus:outline-none"
              >
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">365 days</option>
                <option value="none">No expiry</option>
              </select>
              <button
                type="submit"
                disabled={creating}
                className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creating ? "Creating..." : "Create token"}
              </button>
            </form>

            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-stone-400" />
              </div>
            ) : tokens.length === 0 ? (
              <p className="rounded-lg bg-stone-50 px-4 py-6 text-center text-sm text-stone-500">
                No active tokens or connected assistants yet.
              </p>
            ) : (
              <div className="overflow-hidden rounded-lg border border-stone-200">
                {tokens.map((token) => (
                  <div
                    key={token.id}
                    className="grid gap-3 border-b border-stone-100 p-4 last:border-b-0 md:grid-cols-[1fr_auto]"
                  >
                    <div>
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className="font-medium text-stone-900">
                          {token.label || "Untitled"}
                        </span>
                        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-500">
                          {sourceLabel(token.source)}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500">
                        Created {formatDate(token.createdAt)} · Last used{" "}
                        {formatDate(token.lastUsedAt)} · Expires{" "}
                        {token.expiresAt ? formatDate(token.expiresAt) : "Never"}
                      </p>
                    </div>
                    <button
                      onClick={() => handleRevoke(token.id)}
                      className="inline-flex items-center justify-center gap-2 rounded-md border border-stone-200 px-3 py-2 text-sm font-medium text-stone-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
