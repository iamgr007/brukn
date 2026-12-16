"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { track } from "@/lib/tracking";

/**
 * Wrapper around the home page story (hero -> craving -> four steps -> gooey shot).
 *
 * The markup inside is plain server-rendered HTML that reads fine as stacked
 * sections. When the page is in 3D mode (decided before first paint, see
 * lib/mode-script.ts) this starts the scroll controller and loads the WebGL
 * scene; if anything about the 3D fails, the page drops back to the plain layout.
 */
export function StoryRoot({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    const state = window.__BRUKN__;
    if (!root || !state || state.mode !== "3d") return;

    let stop: (() => void) | null = null;
    let cancelled = false;

    import("@/lib/story/boot.js")
      .then(({ mountStory }) => {
        if (cancelled) return;
        stop = mountStory(root, {
          onReady: () => {
            window.__BRUKN_READY__ = true;
          },
          onFallback: () => state.fallback(),
          // How far people watch: one event the first time each scene shows ("hero" ... "gooey", then "end").
          onScene: (name: string) => track("story_scene", { scene: name }),
        });
      })
      .catch((err) => {
        console.warn("[brukn] story unavailable, using the plain layout", err);
        state.fallback();
      });

    return () => {
      cancelled = true;
      if (stop) stop();
    };
  }, []);

  return (
    <div className="story" data-story ref={ref}>
      {children}
    </div>
  );
}
