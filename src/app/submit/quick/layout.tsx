import type { Metadata } from "next";
import { SITE_CONFIG } from "@/lib/constants";

export const metadata: Metadata = {
  title: "Pitch your idea",
  description: "Submit a one-sentence hypothesis straight into the OpenExperiments Arena.",
  alternates: { canonical: `${SITE_CONFIG.url}/submit/quick` },
};

export default function QuickSubmitLayout({ children }: { children: React.ReactNode }) {
  return children;
}
