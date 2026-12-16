"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Chat } from "@/components/icons";

/**
 * Floating WhatsApp chat button. Rendered only when a WhatsApp number is set in lib/site.ts.
 * It tucks away while the waitlist form is on screen (it would sit on the submit button);
 * the stylesheet also hides it while the 3D story is pinned.
 */
export function WaFloat({ href }: { href: string }) {
  const pathname = usePathname();
  const ref = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const el = ref.current;
    const form = document.getElementById("waitlist");
    if (!el) return;
    if (!form || !("IntersectionObserver" in window)) {
      delete el.dataset.tucked;
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) el.dataset.tucked = "1";
        else delete el.dataset.tucked;
      },
      { threshold: 0.12 },
    );
    io.observe(form);
    return () => io.disconnect();
  }, [pathname]);

  return (
    <a className="wa-float" href={href} ref={ref} rel="noopener noreferrer" aria-label="Chat with BRUKN on WhatsApp">
      <Chat />
    </a>
  );
}
