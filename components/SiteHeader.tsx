"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { WaitlistLink } from "@/components/WaitlistLink";
import { mainNav } from "@/lib/nav";

export function SiteHeader() {
  const pathname = usePathname();
  // The menu is open on the page it was opened on, so any route change (the browser's back button
  // included) closes it by itself.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);

  // Frosted bar once the page has moved. On the home page the story controller
  // takes over while the 3D stage is pinned (it sets data-locked="1").
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    let ticking = false;
    const apply = () => {
      ticking = false;
      if (header.dataset.locked === "1") return;
      const stuck = window.scrollY > 12 ? "1" : "0";
      if (header.dataset.stuck !== stuck) header.dataset.stuck = stuck;
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(apply);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    apply();
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname]);

  // Mobile menu: lock the page behind it, keep focus inside, close on Escape or when the layout turns desktop.
  useEffect(() => {
    if (!open) return;
    const toggle = toggleRef.current;
    const menu = menuRef.current;
    if (!toggle || !menu) return;

    document.body.dataset.menuOpen = "1";
    // The sheet covers the page: take the page out of reach for screen readers and keyboards until it closes.
    const behind = Array.from(document.querySelectorAll<HTMLElement>("#main, .site-footer, .skip"));
    for (const el of behind) el.inert = true;
    const focusables = () => Array.from(menu.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
    focusables()[0]?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenOn(null);
        toggle.focus();
      } else if (e.key === "Tab") {
        const items = [toggle, ...focusables()];
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const wide = window.matchMedia("(min-width: 860px)");
    const onWide = (e: MediaQueryListEvent) => {
      if (e.matches) setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      delete document.body.dataset.menuOpen;
      for (const el of behind) el.inert = false;
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    };
  }, [open]);

  const isCurrent = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      <header className="site-header" data-header ref={headerRef}>
        <Link className="wordmark" href="/" aria-label="BRUKN home" onClick={() => setOpenOn(null)}>
          BRUKN
        </Link>
        <nav className="site-nav" aria-label="Main">
          {mainNav.map((item) => (
            <Link key={item.href} href={item.href} aria-current={isCurrent(item.href) ? "page" : undefined}>
              {item.label}
            </Link>
          ))}
        </nav>
        <WaitlistLink where="header" className="btn btn--sm" onGo={() => setOpenOn(null)} />
        <button
          className="menu-toggle"
          type="button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          ref={toggleRef}
          onClick={() => setOpenOn((on) => (on === pathname ? null : pathname))}
        >
          <span className="sr-only">Menu</span>
          <svg viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
            <path className="bar bar--1" d="M4 8h18" />
            <path className="bar bar--2" d="M4 13h18" />
            <path className="bar bar--3" d="M4 18h18" />
          </svg>
        </button>
      </header>

      <nav
        className="mobile-menu"
        id="mobile-menu"
        aria-label="Menu"
        ref={menuRef}
        data-open={open ? "1" : undefined}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) setOpenOn(null);
        }}
      >
        {mainNav.map((item) => (
          <Link key={item.href} href={item.href} aria-current={isCurrent(item.href) ? "page" : undefined}>
            {item.label}
          </Link>
        ))}
        <Link href="/contact" aria-current={isCurrent("/contact") ? "page" : undefined}>
          Contact
        </Link>
        <WaitlistLink where="menu" className="btn btn--wide" />
      </nav>
    </>
  );
}
