const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export function isSafeReturnTo(value: string): boolean {
  return (
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !CONTROL_CHARS.test(value)
  );
}

export function decodeSafeReturnTo(value: string | null): string | null {
  if (!value) return null;

  try {
    const decoded = decodeURIComponent(value);
    return isSafeReturnTo(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/** Where to send a user after sign-in; new users finish their profile first, then resume. */
export function postLoginPath(returnTo: string | null, isNewUser: boolean): string {
  if (returnTo && isNewUser) return `/complete-profile?returnTo=${encodeURIComponent(returnTo)}`;
  return returnTo ?? (isNewUser ? "/complete-profile" : "/");
}
