import type { Metadata } from "next";
import { SITE_CONFIG } from "@/lib/constants";
import { FAST_TRACK_HEADLINE, FAST_TRACK_SUBLINE } from "@/lib/event";

export const metadata: Metadata = {
  title: "NeurIPS fast track",
  description: FAST_TRACK_SUBLINE,
  openGraph: {
    title: FAST_TRACK_HEADLINE,
    description: FAST_TRACK_SUBLINE,
    url: `${SITE_CONFIG.url}/poster`,
  },
  twitter: {
    card: "summary_large_image",
    title: FAST_TRACK_HEADLINE,
    description: FAST_TRACK_SUBLINE,
  },
  alternates: { canonical: `${SITE_CONFIG.url}/poster` },
};

export default function PosterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
