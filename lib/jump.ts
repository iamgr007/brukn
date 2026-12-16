// "Join the waitlist" buttons on the home page.
//
// The home page is a long pinned 3D story. Scrolling smoothly from the top to the
// form would replay the whole animation in fast-forward, so the buttons jump there
// instantly behind a very short fade instead.

const FADE_MS = 190;

/** Jump to the waitlist form. Returns false if there is no form on this page. */
export function jumpToWaitlist(): boolean {
  const target = document.getElementById("waitlist");
  if (!target) return false;

  const land = () => {
    target.scrollIntoView({ behavior: "instant", block: "start" });
    // Move keyboard / screen-reader focus to the section without opening the phone keyboard.
    const heading = target.querySelector<HTMLElement>("[data-waitlist-heading]");
    if (heading) heading.focus({ preventScroll: true });
  };

  const veil = document.querySelector<HTMLElement>("[data-veil]");
  const pinned = document.documentElement.dataset.story === "pinned";
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!veil || !pinned || calm) {
    land();
    return true;
  }

  veil.dataset.on = "1";
  window.setTimeout(() => {
    land();
    // two frames so the page has painted at its new position before the fade lifts
    requestAnimationFrame(() => requestAnimationFrame(() => delete veil.dataset.on));
  }, FADE_MS);
  return true;
}
