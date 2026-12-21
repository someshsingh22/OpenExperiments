import { and, eq, lt, sql } from "drizzle-orm";
import type { getDB } from "@/db";
import { emailCodes, type EmailCodePayload, type EmailCodePurpose } from "@/db/schema";
import { sha256Hex } from "@/lib/event";
import { escapeHtml, sendEmail, type EmailEnv } from "@/lib/email";
import { constantTimeEqual } from "@/lib/password";
import { enforceKeyRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { authJson } from "@/lib/auth-session";

type DB = ReturnType<typeof getDB>;

export const CODE_TTL_SECONDS = 10 * 60;
export const MAX_CODE_ATTEMPTS = 5;
const CODE_RE = /^\d{6}$/;

function generateCode(): string {
  // 2^32 is not a multiple of 10^6; the resulting bias is below 0.03% and harmless here.
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
}

const hashCode = (purpose: EmailCodePurpose, email: string, code: string) =>
  sha256Hex(`${purpose}:${email}:${code}:openexperiments-email-code`);

interface IssueInput {
  purpose: EmailCodePurpose;
  /** Already normalized (trimmed, lowercased). */
  email: string;
  userId?: string | null;
  payload?: EmailCodePayload | null;
}

/** Stores a fresh code for (purpose, email), replacing any earlier one, and returns it. */
export async function issueEmailCode(
  db: DB,
  { purpose, email, userId = null, payload = null }: IssueInput,
  now = Math.floor(Date.now() / 1000),
): Promise<string> {
  const code = generateCode();
  const values = {
    userId,
    payload,
    codeHash: await hashCode(purpose, email, code),
    attempts: 0,
    expiresAt: now + CODE_TTL_SECONDS,
    createdAt: now,
  };
  await db
    .insert(emailCodes)
    .values({ id: crypto.randomUUID(), purpose, email, ...values })
    .onConflictDoUpdate({ target: [emailCodes.purpose, emailCodes.email], set: values });
  if (Math.random() < 0.05) await db.delete(emailCodes).where(lt(emailCodes.expiresAt, now));
  return code;
}

export type CodeError = "invalid" | "expired" | "locked";
export type ConsumeResult =
  | { ok: true; userId: string | null; payload: EmailCodePayload }
  | { ok: false; error: CodeError };

/**
 * Checks and deletes the pending code. Wrong guesses count against the code and
 * the fifth one discards it. When `userId` is given, only that user's code matches.
 */
export async function consumeEmailCode(
  db: DB,
  input: { purpose: EmailCodePurpose; email: string; code: string; userId?: string },
  now = Math.floor(Date.now() / 1000),
): Promise<ConsumeResult> {
  const { purpose, email, userId } = input;
  const [row] = await db
    .select()
    .from(emailCodes)
    .where(and(eq(emailCodes.purpose, purpose), eq(emailCodes.email, email)))
    .limit(1);
  if (!row || (userId !== undefined && row.userId !== userId)) {
    return { ok: false, error: "invalid" };
  }
  if (row.expiresAt <= now) {
    await db.delete(emailCodes).where(eq(emailCodes.id, row.id));
    return { ok: false, error: "expired" };
  }

  const code = input.code.trim();
  const matches =
    CODE_RE.test(code) && constantTimeEqual(await hashCode(purpose, email, code), row.codeHash);
  if (!matches) {
    const [counted] = await db
      .update(emailCodes)
      .set({ attempts: sql`${emailCodes.attempts} + 1` })
      .where(eq(emailCodes.id, row.id))
      .returning({ attempts: emailCodes.attempts });
    if (!counted || counted.attempts >= MAX_CODE_ATTEMPTS) {
      await db.delete(emailCodes).where(eq(emailCodes.id, row.id));
      return { ok: false, error: "locked" };
    }
    return { ok: false, error: "invalid" };
  }

  // Deleting by hash too means two concurrent submissions cannot both succeed.
  const deleted = await db
    .delete(emailCodes)
    .where(and(eq(emailCodes.id, row.id), eq(emailCodes.codeHash, row.codeHash)))
    .returning({ id: emailCodes.id });
  if (deleted.length === 0) return { ok: false, error: "invalid" };
  return { ok: true, userId: row.userId, payload: row.payload ?? {} };
}

const CODE_ERRORS: Record<CodeError, string> = {
  invalid: "That code is not right. Check the latest email we sent and try again.",
  expired: "That code has expired. Request a new one.",
  locked: "Too many incorrect attempts. Request a new code.",
};

export function codeErrorResponse(error: CodeError): Response {
  return authJson({ error: CODE_ERRORS[error], code: `code_${error}` }, 400);
}

const COPY: Record<EmailCodePurpose, { subject: string; intro: (email: string) => string }> = {
  signup: {
    subject: "Your OpenExperiments verification code",
    intro: () => "Use this code to finish creating your OpenExperiments account.",
  },
  verify: {
    subject: "Your OpenExperiments verification code",
    intro: () => "Use this code to verify your email and sign in to OpenExperiments.",
  },
  reset: {
    subject: "Reset your OpenExperiments password",
    intro: () => "Use this code to choose a new OpenExperiments password.",
  },
  affiliation: {
    subject: "Confirm your affiliation on OpenExperiments",
    intro: (email) =>
      `Use this code to confirm ${email} as a verified affiliation on your OpenExperiments profile.`,
  },
};

/**
 * Rate-limits, issues and emails a code. Returns an error response, or null once sent.
 * Callers decide whether to reveal that an account exists.
 */
export async function sendEmailCode(
  db: DB,
  env: EmailEnv,
  input: IssueInput,
  now = Math.floor(Date.now() / 1000),
): Promise<Response | null> {
  const limited =
    (await enforceKeyRateLimit(input.email, RATE_LIMITS.emailCode, now)) ??
    (await enforceKeyRateLimit("all", RATE_LIMITS.emailDaily, now));
  if (limited) return limited;

  const code = await issueEmailCode(db, input, now);
  const { subject, intro } = COPY[input.purpose];
  const minutes = CODE_TTL_SECONDS / 60;
  const footer = "If you did not request this, you can ignore this email.";
  try {
    await sendEmail(env, {
      to: input.email,
      subject,
      text: `${intro(input.email)}\n\n${code}\n\nThe code expires in ${minutes} minutes. ${footer}\n`,
      html: `<p>${escapeHtml(intro(input.email))}</p><p style="font-size:28px;font-weight:600;letter-spacing:6px;font-family:monospace">${code}</p><p>The code expires in ${minutes} minutes. ${footer}</p>`,
    });
  } catch (error) {
    console.error("Verification email failed", error);
    await db
      .delete(emailCodes)
      .where(and(eq(emailCodes.purpose, input.purpose), eq(emailCodes.email, input.email)));
    return authJson({ error: "We could not send the email right now. Try again later." }, 503);
  }
  return null;
}
