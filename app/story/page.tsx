import { notFound } from "next/navigation";
import { PageShell } from "@/components/site/PageShell";
import { pageMeta } from "@/lib/seo";
import { hasStory, site } from "@/lib/site";

export const metadata = pageMeta({
  title: "Our story",
  description: "Why BRUKN exists, in the founder's own words.",
  path: "/story",
});

// The founder's own words live in lib/site.ts (site.story). Until they are written this page does not exist.
export default function StoryPage() {
  if (!hasStory()) notFound();
  return (
    <PageShell name="story" kicker="From the founder" title="Our story">
      <div className="prose prose--story">
        {site.story
          .filter((p) => p.trim())
          .map((p) => (
            <p key={p}>{p}</p>
          ))}
      </div>
    </PageShell>
  );
}
