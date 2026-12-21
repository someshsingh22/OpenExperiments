"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { InterestForm, type InterestSaveResult } from "@/components/interest-picker";
import { ProfileAffiliations } from "@/components/profile-affiliations";
import { ArrowRight } from "lucide-react";
import { isSafeReturnTo } from "@/lib/safe-redirect";

export default function CompleteProfilePage() {
  const { user, loading, refresh, setShowAuthModal } = useAuth();
  const router = useRouter();
  const done = () => {
    const returnTo = new URLSearchParams(window.location.search).get("returnTo");
    // Full navigation: returnTo may be an API route (e.g. the MCP connector authorize step).
    if (returnTo && isSafeReturnTo(returnTo)) window.location.assign(returnTo);
    else router.push("/explore");
  };
  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [scholarUrl, setScholarUrl] = useState("");
  const [website, setWebsite] = useState("");
  const [bio, setBio] = useState("");
  const [orcid, setOrcid] = useState("");
  const [twitterHandle, setTwitterHandle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // Interests come first: they shape the Explore page the user lands on next.
  const [step, setStep] = useState<"interests" | "profile">("interests");
  const [interestNote, setInterestNote] = useState("");

  useEffect(() => {
    if (user) {
      setName(user.name || "");
    }
  }, [user]);

  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-stone-300 border-t-stone-600" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 sm:px-6">
        <h1 className="type-title text-stone-900">Complete your profile</h1>
        <p className="mt-3 text-base leading-relaxed text-stone-700">
          This page finishes setting up your OpenExperiments profile once you have signed in, so the
          community can see who is behind your hypotheses and comments.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <button
            type="button"
            onClick={() => setShowAuthModal(true)}
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-stone-900 bg-stone-900 px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-stone-800"
          >
            Sign in
          </button>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center text-sm font-medium text-stone-700 underline underline-offset-4 hover:text-stone-900"
          >
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Name is required");
      return;
    }
    setSubmitting(true);
    setError("");

    try {
      const res = await fetch("/api/auth/complete-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          position: position.trim(),
          scholarUrl: scholarUrl.trim(),
          website: website.trim(),
          bio: bio.trim(),
          orcid: orcid.trim(),
          twitterHandle: twitterHandle.trim(),
        }),
      });

      if (!res.ok) {
        const data = (await res.json()) as {
          error?: string;
          errors?: { field: string; message: string }[];
        };
        if (data.errors?.length) {
          setError(data.errors.map((e) => e.message).join(". "));
        } else {
          setError(data.error || "Something went wrong");
        }
        return;
      }

      await refresh();
      done();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full rounded-md border border-stone-200 px-3 py-2.5 text-sm text-stone-800 placeholder-stone-500 transition-colors focus:border-stone-600 focus:outline-none focus:ring-1 focus:ring-stone-600";

  const handleInterestsSaved = ({ suggested }: InterestSaveResult) => {
    setInterestNote(
      suggested.length > 0
        ? `Saved. We noted ${suggested.map((term) => `“${term}”`).join(", ")} as topics to consider adding.`
        : "",
    );
    setStep("profile");
  };

  if (step === "interests") {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <header className="mb-8 text-center">
          <p className="mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">
            Step 1 of 2
          </p>
          <h1 className="type-title text-stone-900">What are you curious about?</h1>
          <p className="mt-2 text-sm text-stone-600">
            We use this to order Explore for you. You can change it any time from your profile.
          </p>
        </header>
        <InterestForm
          source="onboarding"
          submitLabel="Continue"
          onSaved={handleInterestsSaved}
          secondaryLabel="Skip for now"
          onSecondary={() => setStep("profile")}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-12 sm:px-6">
      <header className="mb-8 text-center">
        <p className="mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">
          Step 2 of 2
        </p>
        <h1 className="type-title text-stone-900">Complete your profile</h1>
        <p className="mt-2 text-sm text-stone-600">
          Tell us a bit about yourself so the community knows who you are.
        </p>
      </header>

      {interestNote && (
        <p
          role="status"
          className="mb-6 rounded-md border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700"
        >
          {interestNote}
        </p>
      )}

      {/* Verified affiliations: its own forms, so it sits outside the profile form. */}
      <section aria-labelledby="affiliations-heading" className="mb-6">
        <h2 id="affiliations-heading" className="mb-1.5 text-sm font-semibold text-stone-700">
          Affiliations
        </h2>
        <p className="mb-2 text-xs text-stone-600">
          Optional. Confirm a work or university email to show where you do research. Signed up with
          a personal email? This is how you link your organisation.
        </p>
        <ProfileAffiliations />
      </section>

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Name */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">
            Name <span className="text-red-700">*</span>
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your full name"
            className={inputClass}
            required
          />
          <p className="mt-1 text-xs text-stone-600">Displayed on your comments and hypotheses.</p>
        </div>

        {/* Contact email — shown but read-only */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">Contact email</label>
          <input
            type="email"
            value={user.email || ""}
            readOnly
            className={`${inputClass} bg-stone-50 text-stone-600`}
          />
          <p className="mt-1 text-xs text-stone-600">From your sign-in. Never shown publicly.</p>
        </div>

        {/* Position */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">Position</label>
          <input
            type="text"
            value={position}
            onChange={(e) => setPosition(e.target.value)}
            placeholder="e.g., Research Scientist, Engineer, PhD Student, Professor"
            className={inputClass}
          />
          <p className="mt-1 text-xs text-stone-600">
            Your role or title. This helps the community understand your background.
          </p>
        </div>

        {/* Google Scholar */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">
            Google Scholar profile
          </label>
          <input
            type="url"
            value={scholarUrl}
            onChange={(e) => setScholarUrl(e.target.value)}
            placeholder="https://scholar.google.com/citations?user=..."
            className={inputClass}
          />
        </div>

        {/* Website */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">
            Personal website
          </label>
          <input
            type="url"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="https://yourwebsite.com"
            className={inputClass}
          />
        </div>

        {/* Bio */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">Bio</label>
          <textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="A short bio about yourself and your research interests"
            rows={3}
            className={inputClass}
            maxLength={500}
          />
          <p className="mt-1 text-right text-xs text-stone-600">{bio.length}/500</p>
        </div>

        {/* ORCID */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">ORCID</label>
          <input
            type="text"
            value={orcid}
            onChange={(e) => setOrcid(e.target.value)}
            placeholder="0000-0002-1825-0097"
            className={inputClass}
          />
        </div>

        {/* Twitter / X */}
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-stone-700">
            X / Twitter handle
          </label>
          <input
            type="text"
            value={twitterHandle}
            onChange={(e) => setTwitterHandle(e.target.value)}
            placeholder="@handle"
            className={inputClass}
          />
        </div>

        {error && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="flex items-center gap-2 rounded-md border border-stone-900 bg-stone-900 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-800 disabled:opacity-50"
          >
            {submitting ? "Saving..." : "Save & Continue"}
            {!submitting && <ArrowRight className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setStep("interests")}
            className="text-sm text-stone-600 hover:text-stone-900"
          >
            Back
          </button>
          <button
            type="button"
            onClick={done}
            className="text-sm text-stone-600 hover:text-stone-900"
          >
            Skip for now
          </button>
        </div>
      </form>
    </div>
  );
}
