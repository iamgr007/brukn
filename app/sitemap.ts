import type { MetadataRoute } from "next";
import { hasStory, site } from "@/lib/site";

// A fixed date (not "now"), so this file is built once instead of on every request.
// Update it when the pages change in a way search engines should notice.
const LAST_MODIFIED = "2026-12-04";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["", "/how-to", ...(hasStory() ? ["/story"] : []), "/faq", "/contact", "/privacy", "/terms", "/refunds", "/shipping"];
  return pages.map((path) => ({
    url: `${site.url}${path || "/"}`,
    lastModified: LAST_MODIFIED,
    changeFrequency: path === "" ? "weekly" : "monthly",
    priority: path === "" ? 1 : path === "/how-to" || path === "/faq" ? 0.7 : 0.4,
  }));
}
