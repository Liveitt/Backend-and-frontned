/**
 * A tiny, local-only "thank you" signal for the donation link.
 *
 * Liveit takes no payments, so it cannot know whether a visitor actually
 * donated on Buy Me a Coffee. Clicking the support link is the best signal
 * available: it records a single flag (no name, no amount, nothing else) so
 * the site can show a thank-you note afterwards. Clearing site data removes it.
 */
const DONATED_KEY = "liveit.donated";

export function hasDonated(): boolean {
  try {
    return window.localStorage.getItem(DONATED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markDonated(): void {
  try {
    window.localStorage.setItem(DONATED_KEY, "1");
  } catch {
    /* private mode: the note just won't persist */
  }
}
