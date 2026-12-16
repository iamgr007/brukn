"use client";

// The "switch off ad measurement on this device" control on the privacy page.
// Honoured in three places: the Meta Pixel is not loaded, the sign-up form tells the
// server, and the server then skips its own message to Meta.

import { useSyncExternalStore } from "react";
import { adsOff, adsOffByBrowser, setAdsOff } from "@/lib/tracking";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
};
const read = () => (adsOffByBrowser() ? "browser" : adsOff() ? "off" : "on");
const readOnServer = () => "on";

export function AdsOptOut() {
  const state = useSyncExternalStore(subscribe, read, readOnServer);

  if (state === "browser") {
    return <p className="optout__note">Your browser sends a &ldquo;do not sell or share&rdquo; signal (Global Privacy Control), so ad measurement is already off for you here.</p>;
  }
  const off = state === "off";
  return (
    <p className="optout">
      <button
        className="btn btn--sm btn--ghost"
        type="button"
        aria-pressed={off}
        onClick={() => {
          setAdsOff(!off);
          for (const l of listeners) l();
        }}
      >
        {off ? "Turn ad measurement back on" : "Turn off ad measurement on this device"}
      </button>
      <span className="optout__note" role="status">
        {off ? "Ad measurement is off on this device." : ""}
      </span>
    </p>
  );
}
