// =============================================================================
// BRUKN site settings: the one file to edit before launch.
//
// Anything left empty is simply not rendered (no broken links, no placeholder
// text), so the site is safe to publish with gaps and fill in later.
// Secrets (database, API tokens) do NOT go here: see .env.example.
// =============================================================================

export type Quote = { text: string; name: string };

export const site = {
  name: "BRUKN",
  // The site's public address: canonical links, the sitemap, share previews and the "Tell a friend" link.
  // 1. NEXT_PUBLIC_SITE_URL, if it is set.
  // 2. On Vercel: the project's production domain, which Vercel fills in at build time. That is the custom
  //    domain once one is added (from the next deployment on), otherwise the .vercel.app address, so links
  //    never point at a domain that is not connected yet.
  // 3. Otherwise (your own computer): https://brukn.in.
  // `||` throughout: a variable saved empty counts as unset.
  url: (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL}` : "") ||
    "https://brukn.in"
  ).replace(/\/+$/, ""),

  title: "BRUKN · Chocolate mug dessert in 2 minutes · Bengaluru",
  description:
    "A warm chocolate fudge cake you make in your own mug. Protein-based, and actually gooey. First batch in Bengaluru: join the waitlist.",
  tagline: "Real dessert. One mug. Two minutes.",

  // --- Contact ---------------------------------------------------------------
  // WhatsApp number in international format, digits only (no "+" or spaces).
  // Example for an Indian number: "919876543210". Empty = no WhatsApp buttons anywhere.
  whatsappNumber: "",
  whatsappMessage: "Hi BRUKN! I have a question.",
  // Text for the "Tell a friend" button shown after someone joins the waitlist.
  shareMessage:
    "I just joined the BRUKN waitlist. A warm chocolate fudge cake you make in your own mug. Have a look:",
  instagramUrl: "", // e.g. "https://www.instagram.com/yourhandle/"
  email: "", // e.g. "hello@brukn.in"

  // --- Legal -----------------------------------------------------------------
  fssaiLicence: "", // shown in the footer once issued
  legalName: "", // registered business / owner name, shown on the policy pages
  postalAddress: "", // business address, shown on the privacy page (the law asks for it)
  // The named person who answers privacy questions and "remove me" requests.
  privacyContactName: "",
  policyUpdated: "4 December 2026",

  // --- Tracking ----------------------------------------------------------------
  // Meta Pixel ID (digits only). Set NEXT_PUBLIC_META_PIXEL_ID on Vercel, or type it here.
  // Empty = the Pixel is not loaded and nothing is sent to Meta.
  metaPixelId: process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "",

  // --- Content that must come from the founder --------------------------------
  // Each block stays hidden until its content is filled in.
  ingredients: "", // the ingredient list EXACTLY as printed on the pack
  founder: {
    photo: "", // e.g. "/img/founder.jpg": a real photo in the kitchen
    photoAlt: "", // what the photo shows, read out by screen readers (the section stays hidden without it)
    heading: "", // a short line above the three lines
    lines: [] as string[], // three short lines on why BRUKN was started
  },
  quotes: [] as Quote[], // real quotes only, with written consent

  // "Our story" page: 150 to 250 words in the founder's own voice, one string per paragraph.
  // The page and its menu links appear once this has text.
  story: [] as string[],

  // "How to make it": microwave timings by wattage. Shown as a table only when ALL THREE are
  // filled in with final, tested timings (for example "70 to 80 seconds").
  microwaveTimings: { w700: "", w900: "", w1100: "" },

  // FAQ answers that only the founder can give. Each question appears once its answer is filled in.
  faq: {
    shelfLife: "", // "How long does a sachet keep?"
    storage: "", // "How should I store it?"
    deliveryArea: "", // adds detail to "Where do you deliver?", e.g. the pin codes or areas covered
  },
};

/** "Our story" exists (page and menu links) once the founder's words are in `site.story`. */
export const hasStory = () => site.story.some((p) => p.trim().length > 0);

export const hasWhatsapp = () => site.whatsappNumber.replace(/\D/g, "").length > 0;

/** wa.me click-to-chat link with a pre-filled message. Empty string when no number is set. */
export function whatsappUrl(text: string = site.whatsappMessage): string {
  const digits = site.whatsappNumber.replace(/\D/g, "");
  if (!digits) return "";
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
