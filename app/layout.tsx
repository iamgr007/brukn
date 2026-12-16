import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import { InlineScript } from "@/components/InlineScript";
import { ModeKeeper } from "@/components/ModeKeeper";
import { RevealRoot } from "@/components/RevealRoot";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Tracking } from "@/components/Tracking";
import { WaFloat } from "@/components/WaFloat";
import { MODE_SCRIPT } from "@/lib/mode-script";
import { site, whatsappUrl } from "@/lib/site";
import { figtree, playfair, playfairItalic } from "./fonts";

// Site-wide defaults. Each page adds its own title, description, address and share card (lib/seo.ts).
export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: site.title,
    template: `%s \u00b7 ${site.name}`,
  },
  description: site.description,
  applicationName: site.name,
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#EFE4D2",
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const wa = whatsappUrl();
  return (
    <html lang="en-IN" data-mode="plain" className={`${playfair.variable} ${playfairItalic.variable} ${figtree.variable}`} suppressHydrationWarning>
      <head>
        <InlineScript html={MODE_SCRIPT} />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <ModeKeeper />
        <SiteHeader />
        <main id="main">{children}</main>
        <SiteFooter />
        {wa ? <WaFloat href={wa} /> : null}
        <div className="veil" data-veil aria-hidden="true" />
        <RevealRoot />
        <Tracking metaPixelId={site.metaPixelId} />
        {/* Vercel Web Analytics (cookie-free). Only on Vercel deployments; enable it in the project dashboard. */}
        {process.env.VERCEL ? <Analytics /> : null}
      </body>
    </html>
  );
}
