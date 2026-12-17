"use client";

// A short form for collaborations and bulk orders.
// It does not store anything on the site: it writes the message and hands it to
// the visitor's email app, where they press send. Nothing is collected here.

import { useState, type FormEvent } from "react";
import { track } from "@/lib/tracking";

const topics = ["Collaboration", "Bulk order", "Something else"];

export function ContactForm({ email }: { email: string }) {
  const [error, setError] = useState("");

  function compose(form: HTMLFormElement) {
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const topic = String(data.get("topic") ?? topics[0]);
    const message = String(data.get("message") ?? "").trim();
    if (!name || !message) {
      setError("Please add your name and a short message.");
      (form.querySelector(name ? "#ct-message" : "#ct-name") as HTMLElement | null)?.focus();
      return null;
    }
    setError("");
    return { topic, text: `Hi BRUKN! ${topic}.\n\n${message}\n\n${name}` };
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const msg = compose(event.currentTarget);
    if (!msg) return;
    track("contact_start", { via: "email", topic: msg.topic });
    window.location.href = `mailto:${email}?subject=${encodeURIComponent(`BRUKN: ${msg.topic}`)}&body=${encodeURIComponent(msg.text)}`;
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <div className="field">
        <label className="field__label" htmlFor="ct-name">
          Your name
        </label>
        <input className="input" id="ct-name" name="name" type="text" autoComplete="name" autoCapitalize="words" enterKeyHint="next" maxLength={80} required />
      </div>
      <fieldset className="field">
        <legend className="field__label">What is it about?</legend>
        <div className="segmented segmented--three">
          {topics.map((topic, i) => (
            <label key={topic}>
              <input type="radio" name="topic" value={topic} defaultChecked={i === 0} />
              <span>{topic}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label className="field__label" htmlFor="ct-message">
          Message
        </label>
        <textarea className="input input--area" id="ct-message" name="message" rows={4} maxLength={1200} required />
      </div>
      <p className="form__status" role="status" aria-live="polite" data-kind={error ? "error" : undefined}>
        {error}
      </p>
      <div className="form__actions">
        <button className="btn btn--wide" type="submit">
          Continue in email
        </button>
      </div>
      <p className="field__hint">This opens your email app with the message ready. You press send there.</p>
    </form>
  );
}
