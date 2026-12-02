import { notFound } from "next/navigation";

/**
 * Server-side 404 for client-rendered detail pages. Fails open on lookup errors so a
 * transient DB failure shows the page's own error state instead of a false 404.
 */
export async function notFoundUnless(lookup: () => Promise<unknown>): Promise<void> {
  let found: unknown;
  try {
    found = await lookup();
  } catch {
    return;
  }
  if (!found) notFound();
}
