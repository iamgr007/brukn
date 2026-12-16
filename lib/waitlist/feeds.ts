// What happens after a sign-up has been saved and the visitor has their answer:
//   1. the Google Sheet copy is brought up to date,
//   2. Meta is told about the lead through the Conversions API.
// Both are optional (they do nothing until their environment variables are set) and neither can
// fail a sign-up: the database is the record. Nothing here ever logs a name or a contact.

import "server-only";
import { site } from "@/lib/site";
import { markSheetSynced, unsyncedForSheet } from "@/lib/waitlist/store";

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, "0")).join("");
}

// --- Google Sheet (Apps Script web app, see docs/google-sheet-feed.md) -------------------
// Sends every row the sheet has not confirmed yet, so a failed push heals itself on the next sign-up.
export async function syncSheet(): Promise<string> {
  const url = process.env.SHEET_WEBHOOK_URL;
  const secret = process.env.SHEET_WEBHOOK_SECRET;
  if (!url || !secret) return "sheet: not configured";
  const rows = await unsyncedForSheet(50);
  if (rows.length === 0) return "sheet: nothing to sync";
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret, rows }),
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  // fetch follows the Apps Script redirect to script.googleusercontent.com by itself.
  const out = (await res.json().catch(() => null)) as { ok?: boolean; ids?: unknown; error?: string } | null;
  if (!out || out.ok !== true || !Array.isArray(out.ids)) {
    throw new Error(`sheet: ${res.status} ${out?.error || "bad response"}`);
  }
  await markSheetSynced(out.ids.map(String));
  return `sheet: ${out.ids.length} confirmed`;
}

// --- Meta Conversions API -----------------------------------------------------------------
// Same event name and event id as the browser's fbq('track', 'Lead', …, { eventID }) call, so Meta
// counts the pair once.
export type MetaLead = {
  eventId: string;
  ip: string;
  userAgent: string;
  sourceUrl: string;
  fbp: string;
  fbc: string;
};

export async function sendMetaLead(lead: MetaLead): Promise<string> {
  const pixelId = site.metaPixelId;
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  if (!/^\d{5,20}$/.test(pixelId) || !token) return "meta: not configured";

  const user_data: Record<string, unknown> = {
    client_ip_address: lead.ip, // sent as it is, never hashed
    client_user_agent: lead.userAgent, // sent as it is, never hashed
  };
  if (/^fb\.\d\.\d{10,13}\.\d{1,20}$/.test(lead.fbp)) user_data.fbp = lead.fbp;
  if (/^fb\.\d\.\d{10,13}\.[\w-]{1,500}$/.test(lead.fbc)) user_data.fbc = lead.fbc;
  // Only for a browser that ran the tag (fbp) or arrived from an ad (fbc). A script posting straight to
  // the API has neither, and its sign-ups must not reach Meta as leads that steer the ads.
  if (!user_data.fbp && !user_data.fbc) return "meta: skipped (no browser or ad click id)";
  // Never the name, number or email, not even hashed: the consent wording people agree to says their
  // details are used for one thing only (lib/waitlist/consent.ts).

  const payload: Record<string, unknown> = {
    data: [
      {
        event_name: "Lead",
        event_time: Math.floor(Date.now() / 1000),
        event_id: lead.eventId,
        action_source: "website",
        event_source_url: lead.sourceUrl,
        user_data,
      },
    ],
  };
  // Test events are processed like real ones: set this in Preview only, never in Production.
  if (process.env.META_CAPI_TEST_EVENT_CODE) payload.test_event_code = process.env.META_CAPI_TEST_EVENT_CODE;

  const version = /^v\d{1,3}\.\d$/.test(process.env.META_GRAPH_VERSION || "") ? process.env.META_GRAPH_VERSION : "v27.0";
  const res = await fetch(`https://graph.facebook.com/${version}/${pixelId}/events?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const out = (await res.json().catch(() => ({}))) as { events_received?: number; error?: { message?: string } };
  if (!res.ok) throw new Error(`meta: ${res.status} ${out?.error?.message || ""}`);
  return `meta: events_received=${out.events_received}`;
}
