// Validation shared by the waitlist form (browser) and the API route (server),
// so both always agree on what a valid sign-up is.

export type Channel = "whatsapp" | "email";

export const NAME_MAX = 80;
export const EMAIL_MAX = 254;

/**
 * Normalise an Indian mobile number to +91XXXXXXXXXX, or return null if it is not one.
 * Accepts the ways people actually type it: "98765 43210", "+91-98765-43210",
 * "098765 43210", "0091 98765 43210".
 */
export function normaliseIndianMobile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > 24 || /[^\d\s()+.-]/.test(s)) return null;
  let d = s.replace(/\D/g, "");
  if (d.length === 14 && d.startsWith("0091")) d = d.slice(4);
  else if (d.length === 13 && d.startsWith("091")) d = d.slice(3);
  else if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

/** Lower-cased, trimmed email, or null if it does not look like one. Deliberately light. */
export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (s.length < 6 || s.length > EMAIL_MAX) return null;
  // Control characters are never part of an address, and the database cannot store \u0000 at all.
  if (/[\u0000-\u001f\u007f]/.test(s)) return null;
  return /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/.test(s) ? s : null;
}

/** Trimmed name with single spaces, or null if it is empty, too long, or looks like a link or markup. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length < 1 || s.length > NAME_MAX) return null;
  if (/[<>]|:\/\//.test(s)) return null;
  return s;
}

/** Error codes the API can answer with. The words people see live in `messages` below. */
export type WaitlistError =
  | "invalid_name"
  | "invalid_contact"
  | "consent_required"
  | "too_fast"
  | "blocked"
  | "rate_limited"
  | "stale_page"
  | "bad_request"
  | "unavailable"
  | "server_error";

export const messages = {
  name: "Please tell us your name.",
  phone: "Please enter a 10-digit Indian mobile number, or switch to Email.",
  email: "Please enter a valid email address.",
  consent: "Please tick the box so we are allowed to message you.",
  rateLimited: "Too many sign-ups from this network in the last hour. Please try again a little later.",
  stale: "This page has changed since you opened it. Please refresh it and try again.",
  retry: "That did not go through. Please try again in a moment.",
  offline: "That did not go through. Please check your connection and try again.",
} as const;
