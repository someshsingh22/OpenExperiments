"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import jsQR from "jsqr";
import QRCode from "qrcode";
import { useAuth } from "@/components/auth-provider";
import {
  FAST_TRACK_HEADLINE,
  NEURIPS_LOGO,
  FAST_TRACK_SUBLINE,
  parseBadgeQr,
  suggestAffiliation,
} from "@/lib/event";
import { clearDrafts, finishEventSession, isKiosk, setKiosk } from "@/lib/event-client";

type Step = "welcome" | "scan" | "confirm" | "handoff";

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

const primary =
  "flex w-full items-center justify-center rounded-xl bg-stone-900 px-5 py-4 text-lg font-medium text-white hover:bg-stone-700 disabled:opacity-50";
const secondary =
  "flex w-full items-center justify-center rounded-xl border border-stone-300 bg-white px-5 py-4 text-lg font-medium text-stone-900 hover:bg-stone-50";

type Badge = { raw: string; email: string };

function BadgeScanner({
  kiosk,
  onBadge,
  onBack,
}: {
  kiosk: boolean;
  onBadge: (badge: Badge) => void;
  onBack: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
      .BarcodeDetector;
    const detector = Detector ? new Detector({ formats: ["qr_code"] }) : null;

    const handle = (raw: string | null) => {
      if (!raw || stopped) return false;
      const email = parseBadgeQr(raw);
      if (email) {
        stopped = true;
        onBadge({ raw, email });
        return true;
      }
      setUnreadable(true);
      return false;
    };

    const tick = async () => {
      const video = videoRef.current;
      if (stopped || !video || !ctx) return;
      if (video.readyState >= 2 && video.videoWidth) {
        let raw: string | null = null;
        if (detector) {
          raw = (await detector.detect(video).catch(() => []))[0]?.rawValue ?? null;
        } else {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          raw = jsQR(img.data, img.width, img.height)?.data ?? null;
        }
        if (handle(raw)) return;
      }
      raf = requestAnimationFrame(tick);
    };

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((s) => {
        stream = s;
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = s;
        video.play().catch(() => {});
        raf = requestAnimationFrame(tick);
      })
      .catch((err: unknown) =>
        setError(
          err instanceof DOMException && err.name === "NotAllowedError"
            ? "Camera permission was blocked. Allow camera access for this site in your browser settings, then reload."
            : "Camera unavailable.",
        ),
      );
    if (!navigator.mediaDevices) setError("Camera unavailable.");

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      canvas.width = canvas.height = 0;
    };
  }, [onBadge]);

  return (
    <div className="space-y-4">
      <p className="text-stone-700">
        Hold the QR code on your NeurIPS badge up to the camera. It is read on this device and only
        your email is kept; nothing is sent to NeurIPS.
      </p>
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">
          {error}
        </p>
      ) : (
        <video
          ref={videoRef}
          playsInline
          muted
          className="aspect-square w-full rounded-xl bg-stone-900 object-cover"
        />
      )}
      {unreadable && (
        <p role="status" className="text-amber-900">
          That code is not a NeurIPS badge with an email. Try again.
        </p>
      )}
      {!kiosk && (
        <Link href="/arena" className={secondary}>
          No badge? Vote without signing up
        </Link>
      )}
      <button
        type="button"
        className="block w-full text-center text-stone-700 underline"
        onClick={onBack}
      >
        Back
      </button>
    </div>
  );
}

function ConfirmForm({
  badge,
  kiosk,
  onDone,
  onBack,
}: {
  badge: Badge;
  kiosk: boolean;
  onDone: () => void;
  onBack: () => void;
}) {
  const [affiliation, setAffiliation] = useState(() => suggestAffiliation(badge.email) ?? "");
  const [followUp, setFollowUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/event/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ badge: badge.raw, affiliation, kiosk, followUp, consent: true }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          errors?: { message: string }[];
        };
        setError(data.errors?.map((x) => x.message).join(". ") || data.error || "Try again");
        return;
      }
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <span className="mb-1 block font-medium">Email from your badge</span>
        <p className="w-full rounded-lg bg-stone-100 px-4 py-3 text-lg break-all">{badge.email}</p>
      </div>
      <label className="block">
        <span className="mb-1 block font-medium">Affiliation</span>
        <input
          type="text"
          required
          maxLength={200}
          autoComplete="off"
          placeholder="University, company or lab"
          value={affiliation}
          onChange={(e) => setAffiliation(e.target.value)}
          className="w-full rounded-lg border border-stone-300 px-4 py-3 text-lg"
        />
        <button
          type="button"
          className="mt-2 text-sm text-stone-700 underline underline-offset-4"
          onClick={() => setAffiliation("Independent / unaffiliated")}
        >
          Independent / unaffiliated
        </button>
      </label>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={followUp}
          onChange={(e) => setFollowUp(e.target.checked)}
          className="mt-1 h-5 w-5"
        />
        <span className="text-stone-700">Email me about OpenExperiments after NeurIPS.</span>
      </label>
      <p className="text-sm text-stone-700">
        Continue saves this email and affiliation to OpenExperiments for the NeurIPS fast track. You
        can vote and submit ideas right away. Ideas you submit show your email as the author unless
        you choose to post anonymously. This is not a full account; you can claim your contributions
        later with Google sign-in.
      </p>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">
          {error}
        </p>
      )}
      <button type="submit" className={primary} disabled={busy}>
        {busy ? "Saving…" : "Continue"}
      </button>
      <button type="button" className={secondary} onClick={onBack}>
        Cancel
      </button>
    </form>
  );
}

function Handoff({ url, expiresIn }: { url: string; expiresIn: number }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    QRCode.toString(url, { type: "svg", margin: 1 })
      .then(setSvg)
      .catch(() => setSvg(""));
  }, [url]);
  return (
    <div className="space-y-5 text-center">
      <h2 className="text-2xl font-semibold">Scan with your phone</h2>
      <p className="text-stone-700">
        Works once, for {Math.round(expiresIn / 60)} minutes. This iPad is already signed out.
      </p>
      <div
        className="mx-auto w-72 rounded-xl bg-white p-3"
        aria-label="Handoff QR code"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <button type="button" className={primary} onClick={finishEventSession}>
        Done
      </button>
    </div>
  );
}

function PosterInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading, refresh } = useAuth();
  const [kiosk, setKioskState] = useState(false);
  const [step, setStep] = useState<Step>("welcome");
  const [badge, setBadge] = useState<Badge | null>(null);
  const [handoff, setHandoff] = useState<{ url: string; expiresIn: number } | null>(null);
  const [posterUrlSvg, setPosterUrlSvg] = useState("");

  useEffect(() => {
    if (params.get("kiosk") === "1") setKiosk(true);
    setKioskState(isKiosk());
  }, [params]);

  useEffect(() => {
    if (!kiosk) return;
    QRCode.toString(`${window.location.origin}/poster`, { type: "svg", margin: 1 })
      .then(setPosterUrlSvg)
      .catch(() => {});
  }, [kiosk]);

  const onBadge = useCallback((scanned: Badge) => {
    setBadge(scanned);
    setStep("confirm");
  }, []);

  const startHandoff = async () => {
    const res = await fetch("/api/event/handoff", { method: "POST" });
    if (!res.ok) return;
    clearDrafts();
    setHandoff((await res.json()) as { url: string; expiresIn: number });
    setStep("handoff");
  };

  if (loading) return null;

  if (step === "handoff" && handoff) return <Handoff {...handoff} />;

  if (user && step !== "confirm") {
    return (
      <div className="space-y-4">
        <h1 className="font-serif text-3xl font-medium text-stone-900">You&apos;re in.</h1>
        <p className="text-stone-700">
          Vote on 12 matchups to see whether you think like Claude, GPT, or Gemini.
        </p>
        <Link href="/arena" className={primary}>
          Start voting
        </Link>
        <Link href="/submit/quick" className={secondary}>
          Pitch your own idea
        </Link>
        {user.kind === "event" && kiosk && (
          <button type="button" className={secondary} onClick={startHandoff}>
            Continue on my phone
          </button>
        )}
        {user.kind === "event" && (
          <button type="button" className={secondary} onClick={finishEventSession}>
            Finish
          </button>
        )}
      </div>
    );
  }

  if (step === "scan") {
    return <BadgeScanner kiosk={kiosk} onBadge={onBadge} onBack={() => setStep("welcome")} />;
  }

  if (step === "confirm" && badge) {
    return (
      <ConfirmForm
        badge={badge}
        kiosk={kiosk}
        onBack={() => {
          setBadge(null);
          setStep("welcome");
        }}
        onDone={async () => {
          setBadge(null);
          await refresh();
          // Phones go straight to voting; kiosks stay here to offer the phone handoff.
          if (kiosk) setStep("welcome");
          else router.push("/arena");
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <Image
        src={NEURIPS_LOGO}
        alt="NeurIPS 2026"
        width={125}
        height={56}
        unoptimized
        className="h-14 w-auto"
      />
      <h1 className="font-serif text-3xl leading-[1.15] font-medium text-balance text-stone-900 sm:text-4xl">
        {FAST_TRACK_HEADLINE}
      </h1>
      <p className="pb-2 text-stone-700">{FAST_TRACK_SUBLINE}</p>
      {params.get("handoff") === "expired" && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
          That handoff code has expired or was already used. Scan your badge again.
        </p>
      )}
      <button type="button" className={primary} onClick={() => setStep("scan")}>
        Start: scan your badge
      </button>
      {!kiosk && (
        <>
          <a href="/api/auth/google?returnTo=%2Farena" className={secondary}>
            Continue with Google
          </a>
          <Link
            href="/arena"
            className="flex min-h-11 items-center justify-center text-center text-stone-700 underline underline-offset-4"
          >
            Just vote, no sign-up (no result at the end)
          </Link>
          <p className="border-t border-stone-200 pt-4 text-center text-stone-700">
            Already have an idea?{" "}
            <Link
              href="/submit/quick"
              className="font-medium text-stone-900 underline underline-offset-4"
            >
              Submit it in 1 minute
            </Link>
          </p>
        </>
      )}
      {kiosk && posterUrlSvg && (
        <div className="pt-6 text-center">
          <p className="mb-2 text-stone-700">Prefer your own phone? Scan this.</p>
          <div
            className="mx-auto w-40 rounded-lg bg-white p-2"
            aria-label="QR code for this page"
            dangerouslySetInnerHTML={{ __html: posterUrlSvg }}
          />
        </div>
      )}
    </div>
  );
}

export default function PosterPage() {
  return (
    <div className="mx-auto max-w-md px-5 py-10">
      <Suspense fallback={null}>
        <PosterInner />
      </Suspense>
    </div>
  );
}
