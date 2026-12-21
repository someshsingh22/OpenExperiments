"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { BadgeCheck, Building2, Trash2 } from "lucide-react";

interface Affiliation {
  id: string;
  name: string;
  email: string;
  verifiedAt: number;
}

interface Reply {
  data?: Affiliation[];
  error?: string;
  errors?: { message: string }[];
}

const MAX = 5;

async function call(
  url: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; body: Reply }> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  return { ok: res.ok, status: res.status, body: (await res.json().catch(() => ({}))) as Reply };
}

const message = (status: number, body: Reply) =>
  status === 429
    ? "Too many attempts. Please wait a few minutes and try again."
    : body.errors?.map((e) => e.message).join(" ") || body.error || "Something went wrong.";

/**
 * Owner-only editor for work and university affiliations. Each is confirmed by
 * a code sent to that address, so a personal-email account can still prove
 * where its owner works. Verified affiliation emails also count for authorship.
 */
export function ProfileAffiliations({ onChange }: { onChange?: () => void }) {
  const [items, setItems] = useState<Affiliation[] | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const idPrefix = useId();

  const load = useCallback(() => {
    call("/api/affiliations")
      .then(({ ok, body }) => setItems(ok ? (body.data ?? []) : []))
      .catch(() => setItems([]));
  }, []);
  useEffect(load, [load]);

  const updated = (data: Affiliation[] | undefined) => {
    if (data) setItems(data);
    onChange?.();
  };

  const reset = () => {
    setAdding(false);
    setPending(null);
    setName("");
    setEmail("");
    setCode("");
    setError("");
  };

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { ok, status, body } = await call("/api/affiliations", {
        method: "POST",
        body: JSON.stringify({ name, email }),
      });
      if (!ok) return setError(message(status, body));
      setPending(email.trim().toLowerCase());
      setCode("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { ok, status, body } = await call("/api/affiliations/verify", {
        method: "POST",
        body: JSON.stringify({ email: pending, code }),
      });
      if (!ok) return setError(message(status, body));
      updated(body.data);
      reset();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: Affiliation) => {
    if (!window.confirm(`Remove ${item.name} (${item.email}) from your profile?`)) return;
    setBusy(true);
    setError("");
    try {
      const { ok, status, body } = await call(`/api/affiliations/${item.id}`, { method: "DELETE" });
      if (!ok) return setError(message(status, body));
      updated(body.data);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    "w-full rounded-md border border-stone-200 px-3 py-2 text-sm text-stone-800 placeholder-stone-500 focus:border-stone-600 focus:ring-1 focus:ring-stone-600 focus:outline-none";
  const labelClass = "mb-1 block text-xs font-medium text-stone-700";
  const primary =
    "min-h-10 rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-60";
  const secondary = "min-h-10 px-2 text-sm text-stone-600 hover:text-stone-900 disabled:opacity-60";

  return (
    <div className="space-y-3">
      {items === null ? (
        <div className="h-10 animate-pulse rounded-md bg-stone-100" />
      ) : items.length > 0 ? (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-md border border-stone-200 bg-white px-3 py-2"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-medium text-stone-900">
                  {item.name}
                  <BadgeCheck className="h-3.5 w-3.5 text-emerald-700" aria-label="Verified" />
                </p>
                <p className="truncate text-xs text-stone-600">{item.email}</p>
              </div>
              <button
                type="button"
                onClick={() => remove(item)}
                disabled={busy}
                aria-label={`Remove ${item.name}`}
                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-red-700 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !adding && (
          <p className="text-sm text-stone-600">
            No affiliations yet. Add your work or university email to show where you do research.
          </p>
        )
      )}

      {pending ? (
        <form
          onSubmit={verify}
          className="space-y-2 rounded-md border border-stone-200 bg-white p-3"
        >
          <p className="text-sm text-stone-700">
            We sent a 6-digit code to <span className="font-medium">{pending}</span>. It expires in
            10 minutes.
          </p>
          <label htmlFor={`${idPrefix}-code`} className={labelClass}>
            6-digit code
          </label>
          <input
            id={`${idPrefix}-code`}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            className={`${inputClass} font-mono tracking-[0.4em]`}
          />
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy || code.length !== 6} className={primary}>
              Verify
            </button>
            <button type="button" onClick={() => sendCode()} disabled={busy} className={secondary}>
              Send a new code
            </button>
            <button type="button" onClick={reset} disabled={busy} className={secondary}>
              Cancel
            </button>
          </div>
        </form>
      ) : adding ? (
        <form
          onSubmit={sendCode}
          className="space-y-2 rounded-md border border-stone-200 bg-white p-3"
        >
          <div>
            <label htmlFor={`${idPrefix}-name`} className={labelClass}>
              Organisation
            </label>
            <input
              id={`${idPrefix}-name`}
              type="text"
              required
              minLength={2}
              maxLength={120}
              autoComplete="organization"
              placeholder="e.g., Stanford University, Adobe Research"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor={`${idPrefix}-email`} className={labelClass}>
              Work or university email
            </label>
            <input
              id={`${idPrefix}-email`}
              type="email"
              required
              autoComplete="work email"
              placeholder="you@organisation.org"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
            />
            <p className="mt-1 text-xs text-stone-600">
              We email a code to confirm it. Only the domain is shown publicly; the address can also
              match you to hypotheses that list it as an author.
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className={primary}>
              {busy ? "Sending..." : "Send code"}
            </button>
            <button type="button" onClick={reset} disabled={busy} className={secondary}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        items &&
        items.length < MAX && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-stone-700 hover:text-stone-900"
          >
            <Building2 className="h-4 w-4" />
            Add affiliation
          </button>
        )
      )}
      {!pending && !adding && error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
