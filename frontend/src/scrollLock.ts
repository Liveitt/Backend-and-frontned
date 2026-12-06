/**
 * One body-scroll lock shared by every dialog.
 *
 * Each modal used to save and restore `document.body.style.overflow` on its
 * own. With two dialogs open (the command palette over a day report) the
 * first cleanup restored a value the second had already changed, and the
 * page stayed unscrollable after both closed. A counter makes overlapping
 * dialogs safe.
 */
let depth = 0;
let previous = "";

export function lockBodyScroll(): void {
  if (depth === 0) {
    previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  depth += 1;
}

export function unlockBodyScroll(): void {
  depth = Math.max(0, depth - 1);
  if (depth === 0) {
    document.body.style.overflow = previous;
  }
}
