import type { ReactNode } from "react";
import { PageShell } from "@/components/site/PageShell";
import { WaitlistLink } from "@/components/WaitlistLink";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

export const metadata = pageMeta({
  title: "FAQ",
  description: "Is it vegetarian? What about allergens? Do I need a microwave? Short, honest answers about the BRUKN mug dessert.",
  path: "/faq",
});

type Item = { q: string; a: ReactNode };

export default function FaqPage() {
  // Only questions we can answer truthfully today. The rest appear when lib/site.ts has their answers.
  const items: Item[] = [
    {
      q: "What is BRUKN?",
      a: <p>A single-serve chocolate fudge dessert premix. You make it in your own mug: a warm, gooey chocolate fudge cake. Protein-based.</p>,
    },
    {
      q: "How do I make it?",
      a: <p>Tear. Pour into your mug. Add hot water, stir. Microwave, then dig in. About 2 minutes.</p>,
    },
    { q: "Is it vegetarian?", a: <p>Yes. BRUKN is vegetarian.</p> },
    { q: "What about allergens?", a: <p>It contains milk, almond and wheat.</p> },
    { q: "Do I need a microwave?", a: <p>Yes. It is made in your mug, in the microwave.</p> },
    ...(site.faq.shelfLife ? [{ q: "How long does a sachet keep?", a: <p>{site.faq.shelfLife}</p> }] : []),
    ...(site.faq.storage ? [{ q: "How should I store it?", a: <p>{site.faq.storage}</p> }] : []),
    {
      q: "Where do you deliver?",
      a: (
        <>
          <p>We are starting in Bengaluru with our first batch.</p>
          {site.faq.deliveryArea ? <p>{site.faq.deliveryArea}</p> : null}
        </>
      ),
    },
    {
      q: "How do I order?",
      a: (
        <>
          <p>Orders are not open yet. Join the waitlist and we will message you when the first batch is ready. Waitlist gets it first.</p>
          <p>
            <WaitlistLink where="faq-answer" className="textlink textlink--solo">
              Join the waitlist
            </WaitlistLink>
          </p>
        </>
      ),
    },
  ];

  return (
    <PageShell name="faq" kicker="Good questions" title="FAQ">
      <div className="faq">
        {items.map((item) => (
          <details key={item.q}>
            <summary>{item.q}</summary>
            <div className="faq__answer">{item.a}</div>
          </details>
        ))}
      </div>
    </PageShell>
  );
}
