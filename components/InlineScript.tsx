"use client";

/**
 * An inline script that runs while the browser parses the HTML (before first paint).
 * On the client it is rendered as inert text so React never tries to run it twice.
 */
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
