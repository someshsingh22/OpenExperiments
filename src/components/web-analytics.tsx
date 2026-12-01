"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { browserAnalyticsAllowed } from "@/lib/analytics/traffic";

export function WebAnalytics() {
  const token = process.env.NEXT_PUBLIC_CF_WEB_ANALYTICS_TOKEN;
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (token && !/^[a-f0-9]{32}$/i.test(token)) {
      console.warn("[web-analytics] invalid beacon token");
      return;
    }
    setAllowed(
      browserAnalyticsAllowed(window.location.hostname, {
        globalPrivacyControl:
          "globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true,
        doNotTrack: navigator.doNotTrack,
      }),
    );
  }, [token]);

  if (!token || !allowed) return null;
  return (
    <Script
      id="cloudflare-web-analytics"
      src="https://static.cloudflareinsights.com/beacon.min.js"
      strategy="afterInteractive"
      data-cf-beacon={JSON.stringify({ token })}
    />
  );
}
