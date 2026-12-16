import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import { Story } from "@/components/home/Story";
import { WaitlistForm } from "@/components/WaitlistForm";
import { pageMeta } from "@/lib/seo";
import { hasStory, site } from "@/lib/site";

export const metadata = pageMeta({ title: site.title, description: site.description, path: "/", absoluteTitle: true });

const stagger = (i: number) => ({ "--i": i }) as CSSProperties;

const tags = ["Protein-based", "Vegetarian", "Single serve", "Made in your mug"];

export default function HomePage() {
  const founder = site.founder;
  const showFounder = Boolean(founder.photo && founder.photoAlt && founder.lines.length);
  const quotes = site.quotes.filter((q) => q.text && q.name);

  return (
    <>
      {/* 1-4. Hero, the craving, how it works, the gooey shot */}
      <Story />

      {/* 5. What's inside */}
      <section className="section inside" id="inside" aria-labelledby="inside-title">
        <div className="wrap">
          <div className="section__head">
            <p className="kicker" data-reveal>
              Simple, honest
            </p>
            <h2 className="title" id="inside-title" data-reveal style={stagger(1)}>
              What&rsquo;s inside
            </h2>
          </div>
          <ul className="inside__tags" aria-label="What it is">
            {tags.map((tag, i) => (
              <li className="tag" key={tag} data-reveal style={stagger(i + 1)}>
                {tag}
              </li>
            ))}
          </ul>
          <div className={site.ingredients ? "inside__grid inside__grid--two" : "inside__grid"}>
            {/* Ingredients: exactly as printed on the pack, or not at all. */}
            {site.ingredients ? (
              <div className="inside__block" data-reveal>
                <p className="inside__label">Ingredients</p>
                <p className="inside__text">{site.ingredients}</p>
              </div>
            ) : null}
            <div className="inside__block" data-reveal style={stagger(1)}>
              <p className="inside__label">Allergens</p>
              <p className="inside__allergens">Contains milk, almond, wheat.</p>
            </div>
          </div>
        </div>
      </section>

      {/* 6. From the founder: shown once lib/site.ts has a real photo, its description and the three lines */}
      {showFounder ? (
        <section className="section founder" id="founder" aria-labelledby="founder-title">
          <div className="wrap founder__grid">
            <figure className="founder__photo" data-reveal>
              <Image src={founder.photo} width={800} height={1000} alt={founder.photoAlt} sizes="(min-width: 860px) 40vw, 100vw" />
            </figure>
            <div className="founder__text">
              <p className="kicker" data-reveal>
                From the founder
              </p>
              {founder.heading ? (
                <h2 className="title title--sm" id="founder-title" data-reveal style={stagger(1)}>
                  {founder.heading}
                </h2>
              ) : (
                <h2 className="sr-only" id="founder-title">
                  From the founder
                </h2>
              )}
              <div data-reveal style={stagger(2)}>
                {founder.lines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
              {hasStory() ? (
                <p data-reveal style={stagger(3)}>
                  <Link className="textlink textlink--solo" href="/story">
                    Our story
                  </Link>
                </p>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* 7. People who tried it: real quotes with consent only, otherwise the section does not exist */}
      {quotes.length ? (
        <section className="section proof" id="tried-it" aria-labelledby="proof-title">
          <div className="wrap">
            <div className="section__head">
              <h2 className="title" id="proof-title" data-reveal>
                People who tried it
              </h2>
            </div>
            <ul className="proof__list">
              {quotes.map((q, i) => (
                <li className="card" key={`${q.name}-${i}`} data-reveal style={stagger(i)}>
                  <p className="proof__quote">&ldquo;{q.text}&rdquo;</p>
                  <p className="proof__who">{q.name}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* 8. Waitlist band */}
      <section className="section waitlist on-dark" id="waitlist" aria-labelledby="waitlist-title">
        <div className="wrap waitlist__grid">
          {/* No reveal animation here: the sign-up is on screen the moment anyone lands on it. */}
          <div className="waitlist__head">
            <p className="kicker">The waitlist</p>
            <h2 className="title" id="waitlist-title" tabIndex={-1} data-waitlist-heading>
              Be first to <em>taste it.</em>
            </h2>
            <p>First batch in Bengaluru. Waitlist gets it first.</p>
          </div>
          <div className="waitlist__card">
            <WaitlistForm />
          </div>
        </div>
      </section>
    </>
  );
}
