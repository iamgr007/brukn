// The exact words people agree to when they join the waitlist.
//
// These two strings are shown at the form AND recorded in the database
// (table waitlist_consent_text), and every sign-up stores which wording it saw.
// That is the proof of consent. The version is worked out from the text itself,
// so changing a single character here automatically starts a new version:
// there is nothing to remember to bump.

/** Shown by itself, directly above the tick box. Followed by a link to the privacy page. */
export const CONSENT_NOTICE =
  "We use your name, mobile number and email address to save your place and contact you about the first batch. To leave the waitlist, email us “remove me” and we will delete your details.";

/** The tick-box label. The box is never ticked for the visitor. */
export const CONSENT_LABEL =
  "Yes, BRUKN may contact me by phone or email about the first batch. I’m 18 or older.";

function fingerprint(text: string): string {
  // FNV-1a, 32 bit. Not security: just a short, stable name for one exact wording.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export const CONSENT_VERSION = `c-${fingerprint(`${CONSENT_NOTICE}\n${CONSENT_LABEL}`)}`;
