import type { Metadata } from "next";
import { site } from "@/lib/site";

// One helper so every page states its own title, description, address and share
// card in full. (Next.js replaces nested metadata objects such as `openGraph`
// as a whole, it does not merge them, so nothing here relies on inheritance.)

export const shareImage = {
  url: "/opengraph-image.jpg",
  width: 1200,
  height: 630,
  alt: "A warm chocolate fudge mug cake with a fork lifting a gooey bite, beside a kraft BRUKN sachet.",
};

export function pageMeta({
  title,
  description,
  path,
  absoluteTitle = false,
}: {
  /** Page name. The site name is added automatically (" · BRUKN") unless absoluteTitle is set. */
  title: string;
  description: string;
  /** Path on the site, starting with "/". */
  path: `/${string}`;
  absoluteTitle?: boolean;
}): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} · ${site.name}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: site.name,
      locale: "en_IN",
      url: path,
      title: fullTitle,
      description,
      images: [shareImage],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [shareImage.url],
    },
  };
}
