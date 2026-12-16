// POST /api/waitlist
//
// Saves one waitlist sign-up and answers with the person's true place in the queue.
// Two ways in, the same checks for both:
// - JSON from the page script (the normal path): answers { ok, created, position, eventId }
//   or { ok: false, error }.
// - A plain form post, when someone submits before the page script has started (without this the
//   browser would put the fields in the page address). It is answered with a small page of its own:
//   "You're number N on the list." or what went wrong, with a way back.
// Order of work: cheap checks first, the database last, extras (Google Sheet, Meta) after the answer.

import { after } from "next/server";
import { sendMetaLead, sha256Hex, syncSheet } from "@/lib/waitlist/feeds";
import { consentVersionKnown, countHit, saveSignup, WaitlistUnavailableError } from "@/lib/waitlist/store";
import { cleanName, messages, normaliseEmail, normaliseIndianMobile, type Channel, type WaitlistError } from "@/lib/waitlist/validate";
import { site } from "@/lib/site";

// From the form appearing to submit, as the page reports it. It only stops naive scripts: anything that builds
// the JSON can send a big number. What protects the ads is feeds.ts (no Meta lead without Meta's browser
// cookie or an ad click), and the hourly limit below caps the rest.
const MIN_FILL_MS = 2000;
const MAX_BODY_CHARS = 8192;
// Per network address and clock hour. Generous on purpose: hostel and campus Wi-Fi and mobile carriers put
// many people behind one IPv4 address. Floods are the Vercel Firewall rule's job (README).
const RATE_LIMIT_PER_HOUR = 40;
const CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"] as const;

type Outcome =
  | { ok: true; created: boolean; position: number; eventId: string }
  | { ok: false; status: number; error: WaitlistError; channel?: Channel };

const fail = (status: number, error: WaitlistError): Outcome => ({ ok: false, status, error });

/** Error text for the logs: never names or contacts, and never a database connection string. */
const logText = (err: unknown) =>
  err instanceof Error ? err.message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, "postgresql://[redacted]") : "unknown";

export async function POST(request: Request) {
  const formPost = (request.headers.get("content-type") || "").toLowerCase().startsWith("application/x-www-form-urlencoded");
  let outcome: Outcome;
  try {
    outcome = await handle(request, formPost);
  } catch (err) {
    console.error("waitlist_error", logText(err));
    outcome = err instanceof WaitlistUnavailableError ? fail(503, "unavailable") : fail(500, "server_error");
  }
  if (formPost) return formPostPage(outcome);
  const body = outcome.ok
    ? { ok: true, created: outcome.created, position: outcome.position, eventId: outcome.eventId }
    : { ok: false, error: outcome.error };
  return Response.json(body, { status: outcome.ok ? 200 : outcome.status, headers: { "cache-control": "no-store" } });
}

async function handle(request: Request, formPost: boolean): Promise<Outcome> {
  const h = request.headers;

  // 1. Same origin only. Another site cannot send application/json here without a CORS preflight,
  //    which this endpoint never answers. A form post can come from any site, so it must carry this
  //    site's Origin (browsers always send one with a form post).
  if (!formPost && !(h.get("content-type") || "").toLowerCase().startsWith("application/json")) return fail(415, "bad_request");
  const origin = h.get("origin");
  if (formPost ? !origin || !sameHost(origin, h) : origin !== null && !sameHost(origin, h)) return fail(403, "bad_request");

  // 2. A small body that parses.
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return fail(413, "bad_request");
  const b = formPost ? fromForm(raw, h.get("referer")) : fromJson(raw);
  if (!b) return fail(400, "bad_request");

  // 3. Bot traps. They answer with a visible error, never a pretend success, so a real person who
  //    trips one can try again or use WhatsApp, and no sign-up is lost silently.
  if (String(b.trap ?? "").trim() !== "") return fail(400, "blocked");
  // A form post comes from someone whose page script had not started, so there is no timer to check.
  if (!formPost && !(Number(b.elapsedMs) >= MIN_FILL_MS)) return fail(400, "too_fast");

  // 4. Validate and normalise.
  const name = cleanName(b.name);
  if (!name) return fail(400, "invalid_name");
  const channel: Channel | null = b.channel === "whatsapp" || b.channel === "email" ? b.channel : null;
  const contact = channel === "whatsapp" ? normaliseIndianMobile(b.contact) : channel === "email" ? normaliseEmail(b.contact) : null;
  if (!channel || !contact) return { ok: false, status: 400, error: "invalid_contact", channel: channel ?? undefined };
  if (b.consent !== true) return fail(400, "consent_required");
  const consentVersion = typeof b.consentVersion === "string" ? b.consentVersion : "";
  if (!/^[\w.-]{1,32}$/.test(consentVersion)) return fail(400, "bad_request");

  // 5. Per-address limit, kept in the database so it holds across server instances.
  //    Only a salted one-way hash of the address is stored, and only for a day.
  const ip = clientIp(h);
  const salt = process.env.IP_HASH_SALT || process.env.DATABASE_URL || "";
  const hits = await countHit(await sha256Hex(`${salt}|${ipBucket(ip)}`));
  if (hits > RATE_LIMIT_PER_HOUR) return fail(429, "rate_limited");

  // 6. The wording they agreed to must be one this site has shown (every version is kept), so the
  //    record of what each person consented to stays complete.
  if (!(await consentVersionKnown(consentVersion))) return fail(409, "stale_page");

  // 7. Save (or find) the row and count the people ahead.
  const text = (key: string, max = 150) => {
    const v = b[key];
    if (typeof v !== "string") return null;
    return (
      v
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max) || null
    );
  };
  const saved = await saveSignup({
    name,
    channel,
    contact,
    consentVersion,
    eventId: crypto.randomUUID(),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    metaClick: typeof b.fbclid === "string" && b.fbclid.length > 0,
    referrer: hostOnly(b.referrer),
    landingPath: text("landing", 200),
  });

  // 8. After the answer has gone out: Google Sheet copy, Meta Conversions API, housekeeping.
  const lead = {
    eventId: saved.eventId,
    ip,
    userAgent: h.get("user-agent") || "",
    sourceUrl: h.get("referer") || `${site.url}/`,
    fbp: typeof b.fbp === "string" ? b.fbp : "",
    fbc: typeof b.fbc === "string" ? b.fbc : "",
  };
  const tellMeta = saved.created && b.noAds !== true;
  after(async () => {
    const results = await Promise.allSettled([syncSheet(), tellMeta ? sendMetaLead(lead) : null]);
    for (const r of results) {
      if (r.status === "rejected") console.error("waitlist_side_effect", logText(r.reason));
    }
  });

  return { ok: true, created: saved.created, position: saved.position, eventId: saved.eventId };
}

// --- the two request shapes ---------------------------------------------------------------
function fromJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The form's own field names (see components/WaitlistForm.tsx), mapped onto the JSON shape. */
function fromForm(raw: string, referer: string | null): Record<string, unknown> {
  const f = new URLSearchParams(raw);
  let channel = f.get("channel");
  const phone = (f.get("phone") ?? "").trim();
  const email = (f.get("email") ?? "").trim();
  let contact = channel === "email" ? email : phone;
  // Before the page script starts, both boxes are sent, and only CSS swaps them on screen (a browser
  // without :has() shows both). So if the box the switch names is empty, take the one that was filled,
  // and read its channel from it.
  if (!contact) {
    if (channel === "email" && phone) {
      contact = phone;
      channel = phone.includes("@") ? "email" : "whatsapp";
    } else if (channel !== "email" && email) {
      contact = email;
      channel = "email";
    }
  }
  const b: Record<string, unknown> = {
    name: f.get("name") ?? "",
    channel,
    contact,
    consent: f.get("consent") === "yes",
    consentVersion: f.get("consentVersion") ?? "",
    trap: f.get("contact_me_by_fax_only") ?? "",
    // The visitor's ad-measurement choice lives in their browser, which has not run any script yet:
    // so Meta is never told about these sign-ups.
    noAds: true,
  };
  // Campaign tags from the address the form was on (same site, so the browser sends the full address).
  try {
    const page = new URL(referer || "");
    for (const k of CAMPAIGN_KEYS) {
      const v = page.searchParams.get(k);
      if (v) b[k] = v;
    }
    b.landing = page.pathname;
  } catch {
    /* no usable referer: the sign-up is saved without campaign tags */
  }
  return b;
}

/** Form posts: a small page with the outcome (the same words the form would show), and a way back. */
function formPostPage(outcome: Outcome): Response {
  let title: string;
  let line: string;
  let link: { href: string; text: string };
  if (outcome.ok) {
    title = `You’re number ${outcome.position} on the list.`;
    line = "First batch in Bengaluru. Waitlist gets it first.";
    link = { href: "/", text: "Back to BRUKN" };
  } else {
    const byCode: Partial<Record<WaitlistError, string>> = {
      invalid_name: messages.name,
      invalid_contact: outcome.channel === "email" ? messages.email : messages.phone,
      consent_required: messages.consent,
      rate_limited: messages.rateLimited,
      stale_page: messages.stale,
    };
    title = "That did not go through.";
    line = byCode[outcome.error] ?? messages.retry;
    link = { href: "/#waitlist", text: "Go back and try again" };
  }
  // Everything below is fixed text from this file or validate.ts, plus a whole number: nothing to escape.
  const html = `<!doctype html>
<html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>BRUKN waitlist</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#EFE4D2;color:#2E2017;font:17px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:26rem;margin:24px;padding:32px 28px;background:#FBF6EE;border:1.5px dashed #A55E31;border-radius:14px}
h1{font:700 1.75rem/1.2 Georgia,"Times New Roman",serif;margin:0 0 12px}p{margin:0}
a{display:inline-flex;align-items:center;min-height:44px;margin-top:20px;padding:0 22px;border-radius:999px;background:#2E2017;color:#FBF6EE;text-decoration:none;font-weight:600}
</style></head>
<body><main><h1>${title}</h1><p>${line}</p><a href="${link.href}">${link.text}</a></main></body></html>`;
  return new Response(html, {
    status: outcome.ok ? 200 : outcome.status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

// --- request helpers ------------------------------------------------------------------
function sameHost(origin: string, h: Headers): boolean {
  try {
    const host = new URL(origin).host;
    return host === h.get("x-forwarded-host") || host === h.get("host");
  } catch {
    return false;
  }
}

/** On Vercel, x-forwarded-for is set by the platform to the visitor's public address and cannot be spoofed. */
function clientIp(h: Headers): string {
  return (h.get("x-forwarded-for") || h.get("x-real-ip") || "").split(",")[0].trim();
}

/** IPv6: limit the /64 network, not the single (rotating) address. */
function ipBucket(ip: string): string {
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
}

/** Keep only the host of the referring page, never the full address. */
function hostOnly(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).host.slice(0, 150) || null;
  } catch {
    return null;
  }
}
