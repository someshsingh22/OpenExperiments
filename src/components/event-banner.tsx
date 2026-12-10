"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { finishEventSession, isKiosk } from "@/lib/event-client";

const KIOSK_IDLE_MS = 5 * 60 * 1000;

/** Persistent strip for restricted badge participants: where to go next, and how to finish. */
export function EventBanner() {
  const { user } = useAuth();
  const active = user?.kind === "event";

  useEffect(() => {
    if (!active || !isKiosk()) return;
    let timer = setTimeout(finishEventSession, KIOSK_IDLE_MS);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(finishEventSession, KIOSK_IDLE_MS);
    };
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [active]);

  if (!active) return null;
  return (
    <div className="sticky top-0 z-40 border-b border-[#916BA4]/40 bg-[#F4EFF7] text-sm text-[#3D2752]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <span className="flex items-center gap-2 font-medium">
          <Image
            src="/neurips-mark.svg"
            alt=""
            width={20}
            height={20}
            unoptimized
            className="h-5 w-5"
          />
          NeurIPS fast track
        </span>
        <span className="truncate text-[#55396F]">{user?.name}</span>
        <nav className="ml-auto flex items-center gap-3">
          <Link href="/arena" className="underline-offset-4 hover:underline">
            Vote
          </Link>
          <Link href="/submit/quick" className="underline-offset-4 hover:underline">
            Pitch an idea
          </Link>
          <Link href="/poster" className="underline-offset-4 hover:underline">
            Fast track home
          </Link>
          <button
            type="button"
            onClick={finishEventSession}
            className="rounded-md bg-stone-900 px-3 py-1.5 font-medium text-white hover:bg-stone-700"
          >
            Finish
          </button>
        </nav>
      </div>
    </div>
  );
}
