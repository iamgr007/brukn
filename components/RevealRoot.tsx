"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

// Where a hidden item waits, and how it arrives (the same curve as --ease-out in globals.css).
const AWAY: Keyframe = { opacity: 0, transform: "translate3d(0, 26px, 0)" };
const HERE: Keyframe = { opacity: 1, transform: "none" };
const EASE = "cubic-bezier(.16, 1, .3, 1)";

/**
 * Reveal-on-scroll for anything marked data-reveal.
 * The server's HTML hides nothing. Once this runs, items still below the screen are held out of
 * sight and slide in when they are scrolled to; items already on screen are left alone. So nothing
 * is ever invisible while the scripts load, or after a jump straight to a section.
 *
 * It works through the Web Animations API and never touches the items' attributes: this component
 * sits in the layout and can run before React has taken over the page's own markup, and a changed
 * attribute there would be a hydration mismatch.
 */
export function RevealRoot() {
  const pathname = usePathname();

  useEffect(() => {
    if (!("IntersectionObserver" in window) || typeof Element.prototype.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const held = new Map<Element, Animation>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          io.unobserve(el);
          const i = parseFloat(getComputedStyle(el).getPropertyValue("--i")) || 0;
          // fill "backwards" keeps it out of sight through the stagger delay; when it ends, the item's own styles apply.
          el.animate([AWAY, HERE], { duration: 900, delay: i * 80, easing: EASE, fill: "backwards" });
          held.get(el)?.cancel();
          held.delete(el);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );

    for (const el of document.querySelectorAll<HTMLElement>("[data-reveal]")) {
      if (el.getBoundingClientRect().top < window.innerHeight) continue; // on screen, or already passed
      held.set(el, el.animate([AWAY, AWAY], { duration: 1, fill: "forwards" })); // two keyframes: older Safari wants both ends
      io.observe(el);
    }

    return () => {
      io.disconnect();
      for (const hold of held.values()) hold.cancel(); // never leave anything hidden behind
    };
  }, [pathname]);

  return null;
}
