import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONFIG, SITE_CONFIG } from "@/lib/constants";

export const metadata: Metadata = {
  title: "Cookie & Privacy Notice",
  description: `What ${SITE_CONFIG.name} stores, which cookies it uses, and your choices.`,
  alternates: { canonical: `${SITE_CONFIG.url}/cookies` },
};

const h2 = "type-heading mb-4 text-stone-900";
const section = "border-t border-stone-100 py-8";
const body = "space-y-3 text-base leading-relaxed text-stone-700";
const list = "list-disc space-y-2 pl-5";
const cell = "border-b border-stone-100 px-3 py-2 align-top";
const link = "underline underline-offset-2";

const COOKIES = [
  { name: "session", purpose: "Keeps you signed in.", lifetime: "30 days, or until sign-out" },
  {
    name: "oauth_state",
    purpose: "Protects Google sign-in against forged requests.",
    lifetime: "10 minutes",
  },
  {
    name: "code_verifier",
    purpose: "Completes Google sign-in securely (PKCE).",
    lifetime: "10 minutes",
  },
];

export default function CookiesPage() {
  const email = SITE_CONFIG.contactEmail;
  return (
    <article className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
      <header className="pb-8">
        <h1 className="type-title mb-3 text-stone-900">Cookie &amp; Privacy Notice</h1>
        <p className="text-sm text-stone-600">Last updated: {LEGAL_CONFIG.lastUpdated}</p>
        <p className="mt-4 text-base leading-relaxed text-stone-700">
          Short version: we use only cookies that are strictly necessary to sign you in. We do not
          use advertising or cross-site tracking cookies, and we do not sell personal data.
        </p>
      </header>

      <section className={section} aria-labelledby="cookies">
        <h2 id="cookies" className={h2}>
          Cookies we set
        </h2>
        <div className={body}>
          <p>
            All are first-party, HTTP-only, secure, and strictly necessary, so they do not need a
            consent banner. Browsing without signing in sets none of them.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="text-stone-900">
                  <th scope="col" className={cell}>
                    Cookie
                  </th>
                  <th scope="col" className={cell}>
                    Purpose
                  </th>
                  <th scope="col" className={cell}>
                    Lifetime
                  </th>
                </tr>
              </thead>
              <tbody>
                {COOKIES.map((c) => (
                  <tr key={c.name}>
                    <td className={`${cell} font-mono`}>{c.name}</td>
                    <td className={cell}>{c.purpose}</td>
                    <td className={cell}>{c.lifetime}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Unfinished form drafts may be kept in your browser&apos;s local storage so you
            don&apos;t lose them. They stay on your device until you submit, and you can clear them
            in your browser settings.
          </p>
        </div>
      </section>

      <section className={section} aria-labelledby="analytics">
        <h2 id="analytics" className={h2}>
          Analytics
        </h2>
        <div className={body}>
          <p>
            We may measure aggregate traffic&mdash;including how much comes from people versus AI
            agents and crawlers&mdash;using cookieless, privacy-focused tools such as Cloudflare Web
            Analytics. We record coarse categories (page type, referrer category, declared agent
            type), not IP addresses, full URLs, or persistent visitor IDs. If your browser sends a
            Global Privacy Control or Do Not Track signal, we skip analytics for your requests.
          </p>
        </div>
      </section>

      <section className={section} aria-labelledby="data">
        <h2 id="data" className={h2}>
          What we store
        </h2>
        <div className={body}>
          <ul className={list}>
            <li>
              <strong>Account:</strong> name, email, and avatar from Google sign-in, plus any
              profile details you choose to add (affiliation, links, bio).
            </li>
            <li>
              <strong>Contributions:</strong> votes, hypotheses, comments, stars, and submissions,
              linked to your account if you are signed in.
            </li>
            <li>
              <strong>Anonymous votes:</strong> a one-way hash of your IP address, used only to stop
              duplicate voting. It is never published.
            </li>
            <li>
              <strong>Security:</strong> short-lived rate-limit counters and standard request logs
              from our hosting provider, Cloudflare.
            </li>
          </ul>
          <p>
            We use this to run the service, prevent abuse, and conduct research. Votes and
            contributions may be released in pseudonymised research datasets as described in the{" "}
            <Link href="/terms#research-data" className={link}>
              Terms of Use
            </Link>
            . Hosting and sign-in are provided by Cloudflare and Google.
          </p>
        </div>
      </section>

      <section className={section} aria-labelledby="choices">
        <h2 id="choices" className={h2}>
          Your choices
        </h2>
        <div className={body}>
          <p>
            You can block cookies in your browser, but you will not be able to sign in. To access,
            correct, export, or delete your account data, or to exclude your votes from future
            dataset releases, email{" "}
            <a href={`mailto:${email}`} className={link}>
              {email}
            </a>
            . If we ever add non-essential cookies, we will ask for consent first and update this
            page.
          </p>
        </div>
      </section>
    </article>
  );
}
