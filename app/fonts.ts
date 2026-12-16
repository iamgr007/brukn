import localFont from "next/font/local";

// Self-hosted variable fonts (latin subset, SIL Open Font License): no requests to Google.
// The constant names matter: Next.js uses them as the generated font-family names.

/** Playfair Display, upright: headings and the wordmark. */
export const playfair = localFont({
  src: "./fonts/playfair-display-latin.woff2",
  weight: "400 900",
  style: "normal",
  display: "swap",
  variable: "--font-serif",
  adjustFontFallback: "Times New Roman",
  fallback: ["Georgia", "serif"],
});

/** Playfair Display, italic: a few emphasised words, all below the first screen, so it is not preloaded. */
export const playfairItalic = localFont({
  src: "./fonts/playfair-display-italic-latin.woff2",
  weight: "400 900",
  style: "italic",
  display: "swap",
  variable: "--font-serif-italic",
  adjustFontFallback: "Times New Roman",
  fallback: ["Georgia", "serif"],
  preload: false,
});

/** Figtree: body text and buttons. */
export const figtree = localFont({
  src: "./fonts/figtree-latin.woff2",
  weight: "300 900",
  style: "normal",
  display: "swap",
  variable: "--font-sans",
  adjustFontFallback: "Arial",
  fallback: ["system-ui", "sans-serif"],
});
