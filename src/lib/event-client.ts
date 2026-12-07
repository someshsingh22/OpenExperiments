"use client";

const KIOSK_KEY = "oe:kiosk";

export function isKiosk(): boolean {
  try {
    return window.sessionStorage.getItem(KIOSK_KEY) === "1";
  } catch {
    return false;
  }
}

export function setKiosk(on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(KIOSK_KEY, "1");
    else window.sessionStorage.removeItem(KIOSK_KEY);
  } catch {
    // Storage unavailable; kiosk mode then only lasts for this page.
  }
}

/** Drops form drafts so the next person on a shared device sees a clean form. */
export function clearDrafts() {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("oe:draft:")) window.localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable; nothing persisted.
  }
}

/** Ends the event session and resets the device for the next attendee. */
export async function finishEventSession() {
  const kiosk = isKiosk();
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  clearDrafts();
  window.location.replace(kiosk ? "/poster?kiosk=1" : "/poster");
}
