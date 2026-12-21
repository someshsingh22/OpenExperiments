// Transactional email. Brevo is the only provider; swapping it means changing sendEmail.

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type EmailEnv = Pick<CloudflareEnv, "APP_URL" | "BREVO_API_KEY" | "EMAIL_FROM">;

const isLocal = (appUrl: string | undefined) =>
  !!appUrl && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(appUrl);

/** Parses `Name <addr>` or a bare address into Brevo's sender object. */
export function parseSender(from: string): { name?: string; email: string } {
  const match = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(from);
  if (!match) return { email: from.trim() };
  const name = match[1].replace(/^"|"$/g, "");
  return name ? { name, email: match[2] } : { email: match[2] };
}

/** Sends one email, or throws. Without Brevo credentials, local dev logs the message instead. */
export async function sendEmail(env: EmailEnv, message: EmailMessage): Promise<void> {
  if (!env.BREVO_API_KEY || !env.EMAIL_FROM) {
    if (isLocal(env.APP_URL)) {
      console.info(`[email] to ${message.to}: ${message.subject}\n${message.text}`);
      return;
    }
    throw new Error("Email delivery is not configured (BREVO_API_KEY, EMAIL_FROM)");
  }
  const body = JSON.stringify({
    sender: parseSender(env.EMAIL_FROM),
    to: [{ email: message.to }],
    subject: message.subject,
    textContent: message.text,
    htmlContent: message.html,
  });
  // Brevo has no idempotency key; a rare duplicate code email is harmless.
  for (let attempt = 1; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": env.BREVO_API_KEY,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body,
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;
    }
    if (res?.ok) return;
    const retryable = !res || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_ATTEMPTS) {
      throw new Error(`Brevo rejected the email (${res?.status}): ${await res?.text()}`);
    }
    await sleep(retryDelayMs(res, attempt));
  }
}

const MAX_ATTEMPTS = 3;
const MAX_DELAY_MS = 2000;

/** Honours Retry-After (seconds), capped so a sign-up request never hangs. */
function retryDelayMs(res: Response | null, attempt: number): number {
  const retryAfter = Number(res?.headers.get("retry-after"));
  const delay = retryAfter > 0 ? retryAfter * 1000 : 250 * 2 ** attempt;
  return Math.min(delay, MAX_DELAY_MS);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}
