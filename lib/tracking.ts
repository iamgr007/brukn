// Analytics and ad measurement (browser side).
//
// - Remembers where the visitor came from (utm_* tags, fbclid, referrer) for this
//   browser session and attaches it to the waitlist sign-up, so every sign-up can
//   be traced back to the ad or Reel that brought it.
// - Meta Pixel: loaded only when a Pixel ID is set AND the visitor has not opted
//   out. PageView on load, Lead on a confirmed NEW sign-up, with the same event id
//   the server sends through the Conversions API, so Meta counts the pair once.
// - Vercel Web Analytics (cookie-free): one custom event, waitlist_signup.
//
// The Pixel follows in-app page changes by itself (it watches the browser history),
// so no page views are sent by hand here.

import { track as vercelTrack } from "@vercel/analytics";

const ATTR_KEY = "brukn:attr";
const NO_ADS_KEY = "brukn:no-ads";
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;

type Saved = Partial<Record<(typeof UTM_KEYS)[number] | "fbclid" | "referrer" | "landing", string>> & { ts?: number };

let memory: Saved | null = null;
let pixelOn = false;
let started = false;

// --- Ad-measurement opt-out -------------------------------------------------------------
/** True when the visitor switched ad measurement off on this device, or their browser sends Global Privacy Control. */
export function adsOff(): boolean {
  try {
    if (localStorage.getItem(NO_ADS_KEY) === "1") return true;
  } catch {
    /* storage blocked: fall through */
  }
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

/** Whether the opt-out comes from the browser itself (then the switch on /privacy cannot turn it back on). */
export function adsOffByBrowser(): boolean {
  return (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function setAdsOff(off: boolean) {
  try {
    if (off) localStorage.setItem(NO_ADS_KEY, "1");
    else localStorage.removeItem(NO_ADS_KEY);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
  try {
    if (off && window.fbq) window.fbq("consent", "revoke"); // stop the Pixel on this page too
    if (!off && window.fbq) window.fbq("consent", "grant");
  } catch {
    /* ignore */
  }
}

// --- Where the visitor came from ----------------------------------------------------------
// Keeps the most recent landing that carried campaign tags (utm_* or fbclid) for the session.
// A later page view without tags never overwrites it.
function captureAttribution(): Saved {
  let saved = memory;
  try {
    const q = new URLSearchParams(location.search);
    const fresh: Saved = {};
    for (const k of UTM_KEYS) {
      const v = q.get(k);
      if (v) fresh[k] = v.slice(0, 150);
    }
    const fbclid = q.get("fbclid");
    if (fbclid) fresh.fbclid = fbclid.slice(0, 500);

    try {
      const stored = sessionStorage.getItem(ATTR_KEY);
      if (stored) saved = (JSON.parse(stored) as Saved) || saved;
    } catch {
      /* storage blocked: fall back to memory */
    }

    if (!saved || Object.keys(fresh).length > 0) {
      saved = { ...fresh, ts: Date.now(), landing: location.pathname.slice(0, 200) };
      if (document.referrer) {
        try {
          const ref = new URL(document.referrer);
          if (ref.host !== location.host) saved.referrer = ref.host.slice(0, 150);
        } catch {
          /* ignore an unparseable referrer */
        }
      }
      try {
        sessionStorage.setItem(ATTR_KEY, JSON.stringify(saved));
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* never let analytics break the page */
  }
  memory = saved ?? {};
  return memory;
}

function cookie(name: string): string {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : "";
}

/** Fields to send with the waitlist sign-up. */
export function attribution(): Record<string, string | boolean> {
  const a = memory ?? captureAttribution();
  const out: Record<string, string | boolean> = {};
  for (const k of UTM_KEYS) if (a[k]) out[k] = a[k] as string;
  if (a.fbclid) out.fbclid = a.fbclid;
  if (a.referrer) out.referrer = a.referrer;
  if (a.landing) out.landing = a.landing;
  if (adsOff()) {
    out.noAds = true; // the server then skips the Conversions API call
    return out;
  }
  // Meta browser id and click id, if the Pixel has set them. The server passes them on once and never stores them.
  const fbp = cookie("_fbp");
  if (fbp) out.fbp = fbp.slice(0, 200);
  // Arrived from an ad click before the Pixel wrote its cookie: build the click id the documented way.
  const fbc = cookie("_fbc") || (a.fbclid ? `fb.1.${a.ts ?? Date.now()}.${a.fbclid}` : "");
  if (fbc) out.fbc = fbc.slice(0, 600);
  return out;
}

// --- Meta Pixel ------------------------------------------------------------------------
function loadMetaPixel(id: string) {
  if (pixelOn || !/^\d{5,20}$/.test(id) || adsOff()) return;
  pixelOn = true;
  if (!window.fbq) {
    // Meta's standard bootstrap: a queue that the real library drains once it has loaded.
    const fbq: NonNullable<Window["fbq"]> = (...args: unknown[]) => {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue?.push(args);
    };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    window.fbq = fbq;
    if (!window._fbq) window._fbq = fbq;
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(s);
  }
  // No automatic configuration: the tag must not collect button clicks or page details by itself, or
  // read the form's name, number or email boxes. The site sends only the events it names (PageView, Lead).
  // Automatic advanced matching is also a switch in Events Manager: keep it off (README).
  window.fbq?.("set", "autoConfig", false, id);
  window.fbq?.("init", id);
  window.fbq?.("track", "PageView");
}

/** Call once when the app starts (see components/Tracking.tsx). */
export function initTracking({ metaPixelId }: { metaPixelId: string }) {
  if (started) return;
  started = true;
  captureAttribution();
  if (!metaPixelId) return;
  // Load the tag at the first quiet moment after the page is up, and only once someone is actually
  // looking at it. Not at "load": the 3D film can hold that back, and visitors who leave before it
  // would never be counted.
  const start = () => {
    if (document.visibilityState === "hidden") {
      document.addEventListener("visibilitychange", start, { once: true });
      return;
    }
    loadMetaPixel(metaPixelId);
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(start, { timeout: 1500 });
  else setTimeout(start, 600);
}

/** Small custom event for Vercel Web Analytics. Safe to call when analytics is not running. */
export function track(name: string, params?: Record<string, string | number | boolean | null>) {
  try {
    vercelTrack(name, params);
  } catch {
    /* never let analytics break the page */
  }
}

/** Fire once per confirmed NEW waitlist sign-up (not when someone who is already on the list submits again). */
export function trackLead({ eventId, channel }: { eventId?: string; channel?: string }) {
  try {
    if (pixelOn && window.fbq && !adsOff()) {
      if (eventId) window.fbq("track", "Lead", {}, { eventID: eventId });
      else window.fbq("track", "Lead");
    }
  } catch {
    /* never let analytics break the page */
  }
  track("waitlist_signup", { channel: channel || "unknown" });
}
