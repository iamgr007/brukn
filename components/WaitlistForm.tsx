"use client";

// Waitlist form: validation, submit, and the "You're number N on the list" state.
//
// Honest by design: the success state is shown ONLY after the server confirms the
// sign-up was saved. If the request fails, the person is told and nothing is faked.

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Check } from "@/components/icons";
import { site, whatsappUrl } from "@/lib/site";
import { attribution, trackLead } from "@/lib/tracking";
import { CONSENT_LABEL, CONSENT_NOTICE, CONSENT_VERSION } from "@/lib/waitlist/consent";
import { cleanName, messages, normaliseEmail, normaliseIndianMobile, type Channel, type WaitlistError } from "@/lib/waitlist/validate";

// The server refuses anything sent sooner than 2 s after the form appeared (a cheap bot filter).
// A real person is never that fast, but if they are, the request simply waits out the difference.
const MIN_FILL_MS = 2300;

// --- "Already joined on this device" memory ---------------------------------------
const STORE_KEY = "brukn:waitlist";
type Saved = { position: number | null };

let memory: Saved | null = null; // set after a sign-up in this visit (works even when storage is blocked)
let cache: { raw: string | null; value: Saved | null } = { raw: null, value: null };
const listeners = new Set<() => void>();

function readSaved(): Saved | null {
  if (memory) return memory;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cache.raw) return cache.value;
  let value: Saved | null = null;
  try {
    const v = raw ? (JSON.parse(raw) as { joined?: unknown; position?: unknown }) : null;
    if (v && v.joined === true) {
      const n = Number(v.position);
      value = { position: Number.isFinite(n) && n > 0 ? n : null };
    }
  } catch {
    value = null;
  }
  cache = { raw, value };
  return value;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORE_KEY || e.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function save(value: Saved) {
  memory = value;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ joined: true, position: value.position, at: Date.now() }));
  } catch {
    /* private mode: fine, the page still shows the result for this visit */
  }
  for (const l of listeners) l();
}

const noSaved = () => null;

// True once this runs in the browser; false in the server's HTML (and while React takes it over).
const noSubscribe = () => () => {};
const inBrowser = () => true;
const onServer = () => false;

// --- The form ------------------------------------------------------------------------
type FieldName = "name" | "phone" | "email" | "consent";
type Errors = Partial<Record<FieldName, string>>;
type Status = { text: string; offerWhatsapp: boolean; name: string } | null;

type ApiReply = { ok?: boolean; created?: boolean; position?: number; eventId?: string; error?: WaitlistError };

export function WaitlistForm() {
  const saved = useSyncExternalStore(subscribe, readSaved, noSaved);
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  const hydrated = useSyncExternalStore(noSubscribe, inBrowser, onServer);

  const formRef = useRef<HTMLFormElement>(null);
  const joinedRef = useRef<HTMLParagraphElement>(null);
  const startedAt = useRef(0);
  const justJoined = useRef(false);

  useEffect(() => {
    startedAt.current = Date.now();
    // The WhatsApp/Email switch works before this script starts (CSS in globals.css), so a slow phone
    // may already have picked Email: keep that choice.
    const picked = formRef.current?.querySelector<HTMLInputElement>('input[name="channel"]:checked');
    if (picked?.value === "email") setChannel("email");
  }, []);

  // After a fresh sign-up, move focus to the confirmation line itself, so screen readers read
  // "You're number N on the list." (a status region created in the same render is often dropped).
  useEffect(() => {
    if (saved && justJoined.current) {
      justJoined.current = false;
      joinedRef.current?.focus({ preventScroll: true });
    }
  }, [saved]);

  // Things the person can fix are shown at the field; everything else gets one honest line.
  function showError(code: WaitlistError | undefined, name: string) {
    if (code === "invalid_name") setErrors({ name: messages.name });
    else if (code === "invalid_contact") setErrors(channel === "whatsapp" ? { phone: messages.phone } : { email: messages.email });
    else if (code === "consent_required") setErrors({ consent: messages.consent });
    else if (code === "rate_limited") setStatus({ text: messages.rateLimited, offerWhatsapp: true, name });
    else if (code === "stale_page") setStatus({ text: messages.stale, offerWhatsapp: false, name });
    else setStatus({ text: messages.retry, offerWhatsapp: true, name });
  }

  const clearError = (name: FieldName) => {
    setErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setStatus(null);

    // --- validate ---
    const found: Errors = {};
    const name = cleanName(data.get("name"));
    if (!name) found.name = messages.name;
    const phone = channel === "whatsapp" ? normaliseIndianMobile(data.get("phone")) : null;
    const email = channel === "email" ? normaliseEmail(data.get("email")) : null;
    if (channel === "whatsapp" && !phone) found.phone = messages.phone;
    if (channel === "email" && !email) found.email = messages.email;
    if (data.get("consent") !== "yes") found.consent = messages.consent;
    setErrors(found);
    const firstBad = (["name", "phone", "email", "consent"] as const).find((k) => found[k]);
    if (firstBad) {
      form.querySelector<HTMLElement>(`[name="${firstBad}"]`)?.focus();
      return;
    }

    // --- send ---
    setBusy(true);
    const waited = startedAt.current ? Date.now() - startedAt.current : 0;
    if (waited < MIN_FILL_MS) await new Promise((r) => window.setTimeout(r, MIN_FILL_MS - waited));
    const payload = {
      ...attribution(),
      name,
      channel,
      contact: channel === "whatsapp" ? phone : email,
      consent: true,
      consentVersion: CONSENT_VERSION,
      trap: String(data.get("contact_me_by_fax_only") ?? ""), // honeypot, must stay empty
      elapsedMs: startedAt.current ? Date.now() - startedAt.current : 0,
    };

    const abort = new AbortController();
    const timer = window.setTimeout(() => abort.abort(), 15000);
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
        signal: abort.signal,
      });
      let body: ApiReply | null = null;
      try {
        body = (await res.json()) as ApiReply;
      } catch {
        body = null;
      }
      if (!res.ok || !body || body.ok !== true) {
        showError(body?.error, name ?? "");
        return;
      }
      const position = Number(body.position);
      // Only a brand-new sign-up counts as a lead. Someone already on the list just sees their number again.
      if (body.created === true) trackLead({ eventId: body.eventId, channel });
      justJoined.current = true;
      save({ position: Number.isInteger(position) && position > 0 ? position : null });
    } catch {
      setStatus({ text: messages.offline, offerWhatsapp: true, name: name ?? "" });
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
    }
  }

  if (saved) {
    const shareText = site.shareMessage ? `${site.shareMessage} ${site.url}` : "";
    return (
      <div className="joined">
        <span className="joined__badge" aria-hidden="true">
          <Check />
        </span>
        <p className="joined__title" tabIndex={-1} ref={joinedRef}>
          {saved.position ? (
            <>
              You&rsquo;re number <b>{saved.position}</b> on the list.
            </>
          ) : (
            <>You&rsquo;re on the list.</>
          )}
        </p>
        <p>First batch in Bengaluru. Waitlist gets it first.</p>
        {shareText ? (
          <a className="btn btn--wide" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} rel="noopener noreferrer">
            Tell a friend on WhatsApp
          </a>
        ) : null}
      </div>
    );
  }

  const waFallback = status?.offerWhatsapp ? whatsappUrl(`Hi BRUKN! Please add me to the waitlist. My name is ${status.name}.`) : "";

  return (
    // method and action matter only before this script starts: then the browser posts the form to
    // the API (never putting the fields in the page address) and the server answers with a small page.
    <form className="form" method="post" action="/api/waitlist" onSubmit={onSubmit} noValidate ref={formRef}>
      <input type="hidden" name="consentVersion" value={CONSENT_VERSION} />
      <div className="field">
        <label className="field__label" htmlFor="wl-name">
          Your name
        </label>
        <input
          className="input"
          id="wl-name"
          name="name"
          type="text"
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="next"
          maxLength={80}
          required
          onKeyDown={(e) => {
            // The keyboard's "next" key moves on to the contact box; it does not send the form half-filled.
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            document.getElementById(channel === "whatsapp" ? "wl-phone" : "wl-email")?.focus();
          }}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "wl-name-error" : undefined}
          onInput={() => clearError("name")}
        />
        {errors.name ? (
          <p className="field__error" id="wl-name-error">
            {errors.name}
          </p>
        ) : null}
      </div>

      <fieldset className="field">
        <legend className="field__label">Where should we reach you?</legend>
        <div className="segmented">
          <label>
            <input type="radio" name="channel" value="whatsapp" defaultChecked onChange={() => setChannel("whatsapp")} />
            <span>WhatsApp</span>
          </label>
          <label>
            <input type="radio" name="channel" value="email" onChange={() => setChannel("email")} />
            <span>Email</span>
          </label>
        </div>
      </fieldset>

      {/* Until the script starts, CSS shows the box that matches the switch and both boxes are sent;
          the server reads the one the switch names. */}
      <div className="field field--phone" hidden={hydrated && channel !== "whatsapp"}>
        <label className="field__label" htmlFor="wl-phone">
          WhatsApp number
        </label>
        <div className="input-group" data-invalid={errors.phone ? "1" : undefined}>
          <span className="input-group__prefix" aria-hidden="true">
            +91
          </span>
          <input
            className="input"
            id="wl-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            enterKeyHint="done"
            placeholder="98765 43210"
            aria-invalid={errors.phone ? true : undefined}
            aria-describedby={errors.phone ? "wl-phone-hint wl-phone-error" : "wl-phone-hint"}
            onInput={() => clearError("phone")}
          />
        </div>
        <p className="field__hint" id="wl-phone-hint">
          Indian mobile number, 10 digits.
        </p>
        {errors.phone ? (
          <p className="field__error" id="wl-phone-error">
            {errors.phone}
          </p>
        ) : null}
      </div>

      <div className="field field--email" hidden={hydrated && channel !== "email"}>
        <label className="field__label" htmlFor="wl-email">
          Email
        </label>
        <input
          className="input"
          id="wl-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          placeholder="you@example.com"
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "wl-email-error" : undefined}
          onInput={() => clearError("email")}
        />
        {errors.email ? (
          <p className="field__error" id="wl-email-error">
            {errors.email}
          </p>
        ) : null}
      </div>

      {/* Honeypot: people never see or reach this field; form-filling scripts fill it in.
          The odd name keeps browser autofill away from it. */}
      <div className="form__trap" aria-hidden="true">
        <label htmlFor="wl-fax">Leave this empty</label>
        <input id="wl-fax" name="contact_me_by_fax_only" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div className="field">
        {/* The notice stands by itself, directly above the box (the wording lives in lib/waitlist/consent.ts). */}
        <p className="form__notice" id="wl-notice">
          {CONSENT_NOTICE} <Link href="/privacy">Privacy note</Link>
        </p>
        <label className="check">
          <input
            type="checkbox"
            name="consent"
            value="yes"
            required
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? "wl-notice wl-consent-error" : "wl-notice"}
            onChange={() => clearError("consent")}
          />
          <span>{CONSENT_LABEL}</span>
        </label>
        {errors.consent ? (
          <p className="field__error" id="wl-consent-error">
            {errors.consent}
          </p>
        ) : null}
      </div>

      <button className="btn btn--wide" type="submit" aria-disabled={busy || undefined}>
        {busy ? "Adding you…" : "Join the waitlist"}
      </button>

      <p className="form__status" role="status" aria-live="polite" data-kind={status ? "error" : undefined}>
        {status ? (
          <>
            {status.text}
            {waFallback ? (
              <>
                {" "}
                Or{" "}
                <a className="textlink" href={waFallback} rel="noopener noreferrer">
                  message us on WhatsApp
                </a>
                .
              </>
            ) : null}
          </>
        ) : null}
      </p>
    </form>
  );
}
