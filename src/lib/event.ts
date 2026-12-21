export const EVENT_SLUG = "neurips-2026";
export const EVENT_NAME = "NeurIPS 2026";
export const KIOSK_SESSION_SECONDS = 30 * 60;
export const PHONE_SESSION_SECONDS = 7 * 24 * 60 * 60;
export const HANDOFF_SECONDS = 5 * 60;

/** Fast-track promos (home strip, nav link, Arena banner) disappear after this instant. */
export const FAST_TRACK_ENDS_AT = Date.UTC(2027, 0, 8);
export const FAST_TRACK_PATH = "/poster";
export const FAST_TRACK_HEADLINE = "Does your research taste match Claude, GPT, or Gemini?";
export const QUIZ_HEADLINE = "Which LLMs do your research tastes align with? Take our quiz!";
export const NEURIPS_LOGO = "/neurips-logo.svg";
export const FAST_TRACK_SUBLINE =
  "Find out in 12 votes. Pick the hypothesis you'd rather see tested, then see which of Claude, GPT, Gemini, Grok, Kimi and MAI shares your taste.";

export function fastTrackActive(now: number = Date.now()): boolean {
  return now < FAST_TRACK_ENDS_AT;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isPlausibleEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

/**
 * Reads the attendee email from a NeurIPS badge QR payload without visiting it.
 * Badges encode an https://neurips.cc/... URL with an `email` query parameter.
 */
export function parseBadgeQr(payload: string): string | null {
  let url: URL;
  try {
    url = new URL(payload.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || (host !== "neurips.cc" && !host.endsWith(".neurips.cc"))) {
    return null;
  }
  const email = url.searchParams.get("email");
  if (!email) return null;
  const normalized = normalizeEmail(email);
  return isPlausibleEmail(normalized) ? normalized : null;
}

const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "protonmail.com",
  "proton.me",
  "icloud.com",
  "me.com",
  "mail.com",
  "aol.com",
  "qq.com",
  "163.com",
  "126.com",
  "gmx.com",
  "gmx.de",
  "yandex.com",
  "naver.com",
  "ymail.com",
  "msn.com",
  "hotmail.co.uk",
  "outlook.in",
  "pm.me",
  "fastmail.com",
  "hey.com",
  "duck.com",
  "zoho.com",
  "tutanota.com",
  "mail.ru",
]);

// Second-level labels under country codes, e.g. ox.ac.uk, unsw.edu.au, tsinghua.edu.cn.
const GENERIC_SECOND_LEVEL = new Set(["ac", "edu", "co", "com", "org", "gov", "net", "or", "ne"]);

/** Free webmail address, which says nothing about where the owner works or studies. */
export function isPersonalEmail(email: string): boolean {
  const domain = normalizeEmail(email).split("@")[1];
  return !domain || PERSONAL_DOMAINS.has(domain);
}

/** A rough organisation guess from an email domain; null for personal or unknown domains. */
export function suggestAffiliation(email: string): string | null {
  if (isPersonalEmail(email)) return null;
  const domain = normalizeEmail(email).split("@")[1];
  const parts = domain.split(".").filter(Boolean);
  if (parts.length < 2) return null;
  let i = parts.length - 2;
  if (i > 0 && GENERIC_SECOND_LEVEL.has(parts[i]) && parts[parts.length - 1].length === 2) i -= 1;
  const name = parts[i];
  if (!name || GENERIC_SECOND_LEVEL.has(name)) return null;
  return name.length <= 4 ? name.toUpperCase() : name.charAt(0).toUpperCase() + name.slice(1);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function emailDigest(eventSlug: string, email: string): Promise<string> {
  return sha256Hex(`${eventSlug}:${normalizeEmail(email)}:openexperiments-event`);
}

export function sessionCookie(sessionId: string, maxAge: number): string {
  return `session=${sessionId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
