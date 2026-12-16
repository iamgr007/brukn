"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ArrowRight } from "@/components/icons";
import { jumpToWaitlist } from "@/lib/jump";
import { track } from "@/lib/tracking";

type Props = {
  /** Where the button sits (header, hero, gooey, menu, page-end ...): reported to analytics. */
  where: string;
  className?: string;
  arrow?: boolean;
  children?: ReactNode;
  onGo?: () => void;
};

/**
 * The one action on the site: "Join the waitlist".
 * On the home page it jumps straight to the form; elsewhere it goes to the home page's form.
 * Without JavaScript it is an ordinary link to /#waitlist.
 */
export function WaitlistLink({ where, className = "btn", arrow = false, children, onGo }: Props) {
  const pathname = usePathname();
  return (
    <Link
      href="/#waitlist"
      className={className}
      data-cta={where}
      onClick={(event) => {
        track("cta_click", { location: where });
        onGo?.();
        if (pathname === "/" && jumpToWaitlist()) event.preventDefault();
      }}
    >
      {children ?? "Join the waitlist"}
      {arrow ? <ArrowRight className="btn__arrow" /> : null}
    </Link>
  );
}
