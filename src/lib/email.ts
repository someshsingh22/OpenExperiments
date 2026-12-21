// Transactional email. Resend is the only provider; swapping it means changing sendEmail.

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type EmailEnv = Pick<CloudflareEnv, "APP_URL" | "RESEND_API_KEY" | "EMAIL_FROM">;

const isLocal = (appUrl: string | undefined) =>
  !!appUrl && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(appUrl);

/** Sends one email, or throws. Without Resend credentials, local dev logs the message instead. */
export async function sendEmail(env: EmailEnv, message: EmailMessage): Promise<void> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    if (isLocal(env.APP_URL)) {
      console.info(`[email] to ${message.to}: ${message.subject}\n${message.text}`);
      return;
    }
    throw new Error("Email delivery is not configured (RESEND_API_KEY, EMAIL_FROM)");
  }
  // One key for every retry of this message, so Resend never delivers it twice.
  const idempotencyKey = crypto.randomUUID();
  const body = JSON.stringify({
    from: env.EMAIL_FROM,
    to: [message.to],
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  for (let attempt = 1; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body,
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS) throw error;
    }
    if (res?.ok) return;
    const retryable = !res || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_ATTEMPTS) {
      throw new Error(`Resend rejected the email (${res?.status}): ${await res?.text()}`);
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
