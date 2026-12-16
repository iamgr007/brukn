"use client";

import { useEffect, useLayoutEffect } from "react";

/**
 * Companion to the inline mode script (lib/mode-script.ts).
 * - Tells the failsafe that the app has started.
 * - Re-applies the attributes the script put on <html>: in development React's
 *   Strict Mode resets <html> to the attributes written in JSX. No-op in production.
 */
export function ModeKeeper() {
  useLayoutEffect(() => {
    const state = window.__BRUKN__;
    if (!state) return; // the inline script did not run: stay on the plain layout
    const html = document.documentElement;
    if (html.dataset.mode !== state.mode) html.dataset.mode = state.mode;
    if (html.dataset.js !== "1") html.dataset.js = "1";
  }, []);

  useEffect(() => {
    const state = window.__BRUKN__;
    if (!state) {
      window.__BRUKN_READY__ = true;
      return;
    }
    state.booted = true;
    // In 3D mode on the home page the story marks the page ready once the scene is live.
    const waitsForScene = state.mode === "3d" && document.querySelector("[data-story]");
    if (!waitsForScene) window.__BRUKN_READY__ = true;
  }, []);

  return null;
}
