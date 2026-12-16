import { hasStory } from "@/lib/site";

export type NavLink = { href: string; label: string };

/** Main menu (header). "Our story" appears once the founder's story is written (lib/site.ts). */
export const mainNav: NavLink[] = [
  { href: "/how-to", label: "How to make it" },
  ...(hasStory() ? [{ href: "/story", label: "Our story" }] : []),
  { href: "/faq", label: "FAQ" },
];

export const policyNav: NavLink[] = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/refunds", label: "Refunds and cancellation" },
  { href: "/shipping", label: "Shipping and delivery" },
];
