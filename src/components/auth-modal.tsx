"use client";

import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "./auth-provider";
import { postLoginPath } from "@/lib/safe-redirect";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Step =
  | { kind: "login" }
  | { kind: "register" }
  | { kind: "code"; purpose: "signup" | "verify" }
  | { kind: "forgot" }
  | { kind: "reset" };

interface ApiReply {
  error?: string;
  errors?: { field: string; message: string }[];
  verificationRequired?: boolean;
  purpose?: "signup" | "verify" | "reset";
  isNewUser?: boolean;
}

async function postJson(url: string, body: unknown): Promise<{ status: number; data: ApiReply }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as ApiReply;
  return { status: res.status, data };
}

function errorText(status: number, data: ApiReply): string {
  if (status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  return data.errors?.map((e) => e.message).join(" ") || data.error || "Something went wrong.";
}

export function AuthModal() {
  const { showAuthModal, setShowAuthModal, refresh } = useAuth();
  const [step, setStep] = useState<Step>({ kind: "login" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const googleButtonRef = useRef<HTMLButtonElement>(null);
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const descriptionId = `${idPrefix}-description`;
  const errorId = `${idPrefix}-error`;

  useEffect(() => {
    if (!showAuthModal) return;

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    googleButtonRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setShowAuthModal(false);
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!dialogRef.current.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      setGoogleLoading(false);
      setStep({ kind: "login" });
      setEmail("");
      setPassword("");
      setName("");
      setCode("");
      setError("");
      setNotice("");
      setSubmitting(false);
      if (opener?.isConnected) opener.focus();
    };
  }, [showAuthModal, setShowAuthModal]);

  if (!showAuthModal) return null;

  const close = () => setShowAuthModal(false);
  const go = (next: Step, message = "") => {
    setStep(next);
    setError("");
    setNotice(message);
    setCode("");
  };
  const here = () => `${window.location.pathname}${window.location.search}`;

  const handleGoogle = () => {
    setGoogleLoading(true);
    window.location.href = `/api/auth/google?returnTo=${encodeURIComponent(here())}`;
  };

  const signedIn = async (isNewUser: boolean | undefined) => {
    if (isNewUser) {
      window.location.href = postLoginPath(here(), true);
      return;
    }
    await refresh();
    close();
  };

  const run = async (action: () => Promise<void>) => {
    setError("");
    setSubmitting(true);
    try {
      await action();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const sentTo = (address: string) =>
    `We sent a 6-digit code to ${address}. It expires in 10 minutes; check spam if you don't see it.`;

  const submitCredentials = (e: React.FormEvent) => {
    e.preventDefault();
    const registering = step.kind === "register";
    void run(async () => {
      const { status, data } = await postJson(
        registering ? "/api/auth/register" : "/api/auth/login",
        registering ? { name, email, password } : { email, password },
      );
      if (status === 202 && data.verificationRequired) {
        const purpose = data.purpose === "verify" ? "verify" : "signup";
        go({ kind: "code", purpose }, sentTo(email.trim()));
        return;
      }
      if (status >= 400) return setError(errorText(status, data));
      await signedIn(data.isNewUser);
    });
  };

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (step.kind !== "code") return;
    void run(async () => {
      const { status, data } = await postJson("/api/auth/verify-email", {
        email,
        code,
        purpose: step.purpose,
      });
      if (status >= 400) return setError(errorText(status, data));
      await signedIn(data.isNewUser);
    });
  };

  const resendCode = () => {
    if (step.kind !== "code") return;
    void run(async () => {
      const { status, data } =
        step.purpose === "signup"
          ? await postJson("/api/auth/register", { name, email, password })
          : await postJson("/api/auth/login", { email, password });
      if (status >= 400) return setError(errorText(status, data));
      setNotice(sentTo(email.trim()));
    });
  };

  const submitForgot = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { status, data } = await postJson("/api/auth/password/forgot", { email });
      if (status >= 400) return setError(errorText(status, data));
      go(
        { kind: "reset" },
        `If ${email.trim()} has an account, we sent it a 6-digit reset code. It expires in 10 minutes.`,
      );
    });
  };

  const submitReset = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { status, data } = await postJson("/api/auth/password/reset", {
        email,
        code,
        password,
      });
      if (status >= 400) return setError(errorText(status, data));
      await signedIn(data.isNewUser);
    });
  };

  const inputClass = `w-full rounded-md border px-3 py-2.5 text-sm text-stone-800 placeholder-stone-500 focus:outline-none focus:ring-1 ${
    error
      ? "border-red-700 focus:border-red-700 focus:ring-red-700"
      : "border-stone-200 focus:border-stone-600 focus:ring-stone-600"
  }`;
  const labelClass = "mb-1 block text-sm font-medium text-stone-700";
  const primaryClass =
    "min-h-11 w-full rounded-md bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-800 disabled:opacity-60";
  const linkClass =
    "min-h-11 text-sm text-stone-600 underline underline-offset-2 hover:text-stone-900 disabled:opacity-60";
  const describedBy = error ? errorId : undefined;
  const isCredentials = step.kind === "login" || step.kind === "register";

  const emailField = (autoFocus = false) => (
    <div>
      <label htmlFor={`${idPrefix}-email`} className={labelClass}>
        Email
      </label>
      <input
        id={`${idPrefix}-email`}
        name="email"
        type="email"
        autoComplete="email"
        required
        autoFocus={autoFocus}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={describedBy}
        className={inputClass}
      />
    </div>
  );

  const passwordField = (label: string, autoComplete: "current-password" | "new-password") => (
    <div>
      <label htmlFor={`${idPrefix}-password`} className={labelClass}>
        {label}
      </label>
      <input
        id={`${idPrefix}-password`}
        name="password"
        type="password"
        autoComplete={autoComplete}
        required
        minLength={autoComplete === "new-password" ? 8 : undefined}
        maxLength={256}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={
          [describedBy, autoComplete === "new-password" && `${idPrefix}-pw-hint`]
            .filter(Boolean)
            .join(" ") || undefined
        }
        className={inputClass}
      />
      {autoComplete === "new-password" && (
        <p id={`${idPrefix}-pw-hint`} className="mt-1 text-xs text-stone-600">
          At least 8 characters.
        </p>
      )}
    </div>
  );

  const codeField = (
    <div>
      <label htmlFor={`${idPrefix}-code`} className={labelClass}>
        6-digit code
      </label>
      <input
        id={`${idPrefix}-code`}
        name="code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        autoFocus
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        aria-invalid={!!error}
        aria-describedby={describedBy}
        className={`${inputClass} font-mono tracking-[0.4em]`}
      />
    </div>
  );

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={close} />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="relative mx-4 max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-xl border border-stone-200 bg-white p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close sign-in dialog"
          className="absolute top-1.5 right-1.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-stone-600 hover:bg-stone-100 hover:text-stone-700"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 id={titleId} className="mb-1 pr-8 font-serif text-xl font-medium text-stone-900">
          {step.kind === "code"
            ? "Check your email"
            : step.kind === "forgot" || step.kind === "reset"
              ? "Reset your password"
              : "Welcome to OpenExperiments"}
        </h2>
        <p id={descriptionId} className="mb-5 text-sm text-stone-600">
          {notice ||
            (isCredentials
              ? "Sign in to submit hypotheses, comment, and vote. Use Google, or any email address you can receive a code at."
              : "Enter your email and we'll send you a code to choose a new password.")}
        </p>

        {isCredentials && (
          <>
            <button
              ref={googleButtonRef}
              type="button"
              onClick={handleGoogle}
              disabled={googleLoading}
              aria-busy={googleLoading}
              className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-md border border-stone-200 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-60"
            >
              {googleLoading ? (
                <>
                  <div
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-stone-300 border-t-stone-600"
                  />
                  Redirecting to Google...
                </>
              ) : (
                <>
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                  Continue with Google
                </>
              )}
            </button>

            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-stone-200" />
              <span className="text-xs text-stone-600">or use email</span>
              <div className="h-px flex-1 bg-stone-200" />
            </div>

            <div
              role="group"
              aria-label="Choose sign in or create account"
              className="mb-4 flex rounded-md border border-stone-200 p-0.5"
            >
              {(
                [
                  ["login", "Sign in"],
                  ["register", "Create account"],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={step.kind === kind}
                  onClick={() => go({ kind })}
                  className={`min-h-10 flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                    step.kind === kind
                      ? "bg-stone-900 text-white"
                      : "text-stone-600 hover:text-stone-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <form onSubmit={submitCredentials} className="space-y-3">
              {step.kind === "register" && (
                <div>
                  <label htmlFor={`${idPrefix}-name`} className={labelClass}>
                    Full name
                  </label>
                  <input
                    id={`${idPrefix}-name`}
                    name="name"
                    type="text"
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-invalid={!!error}
                    aria-describedby={describedBy}
                    className={inputClass}
                  />
                </div>
              )}
              {emailField()}
              {passwordField(
                "Password",
                step.kind === "register" ? "new-password" : "current-password",
              )}
              <ErrorLine id={errorId} error={error} />
              <button type="submit" disabled={submitting} className={primaryClass}>
                {submitting
                  ? "Please wait..."
                  : step.kind === "register"
                    ? "Create account"
                    : "Sign in"}
              </button>
              {step.kind === "login" && (
                <button type="button" onClick={() => go({ kind: "forgot" })} className={linkClass}>
                  Forgot password?
                </button>
              )}
              {step.kind === "register" && (
                <p className="text-xs text-stone-600">
                  Personal email is fine. You can add verified work or university affiliations from
                  your profile later.
                </p>
              )}
            </form>
          </>
        )}

        {step.kind === "code" && (
          <form onSubmit={submitCode} className="space-y-3">
            {codeField}
            <ErrorLine id={errorId} error={error} />
            <button
              type="submit"
              disabled={submitting || code.length !== 6}
              className={primaryClass}
            >
              {submitting ? "Checking..." : "Verify and continue"}
            </button>
            <div className="flex justify-between gap-3">
              <button
                type="button"
                onClick={resendCode}
                disabled={submitting}
                className={linkClass}
              >
                Send a new code
              </button>
              <button type="button" onClick={() => go({ kind: "login" })} className={linkClass}>
                Back
              </button>
            </div>
          </form>
        )}

        {step.kind === "forgot" && (
          <form onSubmit={submitForgot} className="space-y-3">
            {emailField(true)}
            <ErrorLine id={errorId} error={error} />
            <button type="submit" disabled={submitting} className={primaryClass}>
              {submitting ? "Sending..." : "Send reset code"}
            </button>
            <button type="button" onClick={() => go({ kind: "login" })} className={linkClass}>
              Back to sign in
            </button>
          </form>
        )}

        {step.kind === "reset" && (
          <form onSubmit={submitReset} className="space-y-3">
            {codeField}
            {passwordField("New password", "new-password")}
            <ErrorLine id={errorId} error={error} />
            <button
              type="submit"
              disabled={submitting || code.length !== 6}
              className={primaryClass}
            >
              {submitting ? "Saving..." : "Set new password"}
            </button>
            <button type="button" onClick={() => go({ kind: "forgot" })} className={linkClass}>
              Send a new code
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function ErrorLine({ id, error }: { id: string; error: string }) {
  if (!error) return null;
  return (
    <p id={id} role="alert" className="text-sm text-red-700">
      {error}
    </p>
  );
}
