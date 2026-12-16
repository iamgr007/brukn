import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import { ArrowDown, Cross } from "@/components/icons";
import { WaitlistLink } from "@/components/WaitlistLink";
import { StoryRoot } from "@/components/home/StoryRoot";

// The top of the home page: hero, the craving, the four steps and the gooey shot.
//
// Two ways to see the same markup (decided before first paint, see lib/mode-script.ts):
//   plain  ordinary stacked sections, each with a still image
//   3d     one pinned stage; the copy below is layered over a scroll-driven WebGL scene
//
// --len is how many screen-heights of scrolling each scene gets in 3D mode (6.9 in all).
// data-cues are the points inside a scene (0..1) where its extra pieces of copy appear.
// Timing for everything else lives in lib/story/beats.js.
//
// The copy is the founder-approved copy from the website brief: change it there first.

const rise = (i: number) => ({ "--i": i }) as CSSProperties;
const len = (n: number) => ({ "--len": n }) as CSSProperties;

function Still({ name, alt, eager = false }: { name: string; alt: string; eager?: boolean }) {
  return (
    <figure className="scene__still">
      <Image
        src={`/img/still-${name}.webp`}
        width={900}
        height={900}
        alt={alt}
        sizes={eager ? "(min-width: 860px) 480px, 100vw" : "(min-width: 560px) 480px, 92vw"}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : undefined}
      />
    </figure>
  );
}

/**
 * Giant background word, one <i> per letter so letters can move on their own.
 * `split` draws the word as a top and a bottom half, so the top can peel away (TEAR).
 */
function Ghost({
  name,
  word,
  className = "",
  on = false,
  split = false,
}: {
  name: string;
  word: string;
  className?: string;
  on?: boolean;
  split?: boolean;
}) {
  const letters = Array.from(word).map((ch, i) =>
    ch === " " ? (
      <i key={i} className="ghost__gap">
        {"\u00a0"}
      </i>
    ) : (
      <i key={i}>{ch}</i>
    ),
  );
  return (
    <span className={`ghost ${className}`.trim()} data-ghost={name} data-on={on ? "1" : undefined}>
      {split ? (
        <>
          <span className="ghost__half ghost__half--top">{letters}</span>
          <span className="ghost__half ghost__half--bottom">{letters}</span>
        </>
      ) : (
        letters
      )}
    </span>
  );
}

/** The giant words, drawn once on the day backdrop and once on the night sheet (see .stage__night). */
function Ghosts({ night = false }: { night?: boolean }) {
  const k = night ? "night-" : "";
  return (
    <div className="stage__ghosts">
      <Ghost name={`${k}hero`} word="BRUKN" className="ghost--mark ghost--hero" on={!night} />
      <Ghost name={`${k}tear`} word="TEAR" className="ghost--step ghost--tear" split />
      <Ghost name={`${k}pour`} word="POUR" className="ghost--step ghost--pour" />
      <Ghost name={`${k}stir`} word="STIR" className="ghost--step ghost--stir" />
      <Ghost name={`${k}dig`} word="DIG IN" className="ghost--step ghost--dig" />
      <Ghost name={`${k}outro`} word="BRUKN" className="ghost--mark ghost--outro" />
    </div>
  );
}

function Step({
  n,
  scene,
  length,
  title,
  cues,
  cuesEnd,
  first = false,
  still,
  children,
}: {
  n: number;
  scene: string;
  length: number;
  title: string;
  cues?: string;
  cuesEnd?: string;
  first?: boolean;
  still: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      className="scene scene--step"
      id={first ? "how-it-works" : undefined}
      data-scene={scene}
      data-cues={cues}
      data-cues-end={cuesEnd}
      style={len(length)}
      aria-labelledby={`step-${n}`}
    >
      <div className="scene__panel">
        <div className="scene__copy">
          {first ? (
            <p className="kicker step__kicker" data-rise style={rise(0)}>
              How it works
            </p>
          ) : null}
          <p className="tag step__tag" data-rise style={rise(0)}>
            Step {n} of 4
          </p>
          <h2 className="title step__title" id={`step-${n}`} data-rise style={rise(1)}>
            {title}
          </h2>
          {children}
        </div>
        {still}
      </div>
    </section>
  );
}

const cravings = ["Delivery is big, sugary and slow", "Protein bars taste like a supplement", "Baking from scratch means dishes"];

export function Story() {
  return (
    <StoryRoot>
      {/* The pinned 3D stage. Decorative: everything it shows is also said in the copy below. */}
      <div className="stage" data-stage aria-hidden="true">
        <div className="stage__light" />
        <Ghosts />
        <div className="stage__halo" />
        {/* The night is a sheet of dark paper over the day backdrop. The tear pulls it off to the right. */}
        <div className="stage__night" data-night>
          <div className="stage__night-fibre" data-night-fibre />
          <div className="stage__night-dark" data-night-dark>
            <div className="stage__night-fixed">
              <div className="stage__lamp" />
              <div className="stage__halo stage__halo--night" />
              <Ghosts night />
            </div>
          </div>
        </div>
        <div className="stage__canvas-host" data-canvas-host />
        <div className="stage__stills" data-stills />
        <div className="stage__scrim" />
        <div className="stage__vignette" />
      </div>

      {/* 1. Hero */}
      <section className="scene scene--hero" data-scene="hero" data-active="1" style={len(0.8)} aria-labelledby="hero-title">
        <div className="scene__panel">
          <div className="scene__copy">
            <h1 className="display hero__title" id="hero-title" data-rise style={rise(0)}>
              <span className="line">Real dessert.</span> <span className="line">One mug.</span> <span className="line">Two minutes.</span>
            </h1>
            <p className="lede hero__lede" data-rise style={rise(1)}>
              A warm chocolate fudge cake you make in your own mug. Protein-based, and actually gooey.
            </p>
            <div className="hero__cta" data-rise style={rise(2)}>
              <WaitlistLink where="hero" arrow />
              <p className="note">First batch in Bengaluru. Waitlist gets it first.</p>
            </div>
          </div>
          {/* Where the dessert stands: the 3D camera and the still image both line up on this point. */}
          <div className="hero__anchor" data-hero-anchor>
            <Still name="hero" alt="A warm chocolate fudge mug cake beside a kraft BRUKN sachet." eager />
          </div>
          <p className="hero__cue" data-hero-cue aria-hidden="true">
            Scroll to make one
            <ArrowDown />
          </p>
        </div>
      </section>

      {/* 2. The craving */}
      <section
        className="scene scene--craving on-dark"
        data-scene="craving"
        data-cues="0.4,0.48,0.56"
        data-cues-end="0.8"
        style={len(0.9)}
        aria-labelledby="craving-title"
      >
        <div className="scene__panel">
          <div className="scene__copy">
            <h2 className="title craving__title" id="craving-title" data-rise style={rise(0)}>
              <em>It&rsquo;s 10 pm.</em> <span>You want dessert, not a delivery fee.</span>
            </h2>
          </div>
          <ul className="craving__cards">
            {cravings.map((text, i) => (
              <li className="craving__card" key={text} style={rise(i)}>
                <Cross className="craving__x" />
                <span>{text}</span>
              </li>
            ))}
          </ul>
          <Still name="craving" alt="A kraft BRUKN sachet beside an empty mug under warm lamp light at night." />
        </div>
      </section>

      {/* 3. How it works: four steps */}
      <Step n={1} scene="tear" length={0.7} title="Tear" first still={<Still name="tear" alt="The top of a kraft BRUKN sachet being torn open." />} />
      <Step
        n={2}
        scene="pour"
        length={0.9}
        title="Pour into your mug"
        still={<Still name="pour" alt="Chocolate fudge premix pouring from the sachet into a cream mug." />}
      />
      <Step
        n={3}
        scene="stir"
        length={1.2}
        title="Add hot water, stir"
        still={<Still name="stir" alt="A kettle pouring hot water into the mug, then a fork stirring glossy chocolate batter." />}
      />
      <Step
        n={4}
        scene="microwave"
        length={1.4}
        title="Microwave, then dig in"
        cues="0.4"
        cuesEnd="0.62"
        still={<Still name="microwave" alt="The mug inside a warm, glowing microwave as the cake rises." />}
      >
        {/* The whole make, not a cook time: microwave times are published only once tested (lib/site.ts). */}
        <p className="tag step__about">Start to finish: about 2 minutes</p>
      </Step>

      {/* 4. The gooey shot */}
      <section className="scene scene--gooey on-dark" data-scene="gooey" data-cues="0.22,0.46,0.74" style={len(1)} aria-labelledby="gooey-title">
        <div className="scene__panel">
          <div className="scene__copy">
            <h2 className="title gooey__title" id="gooey-title">
              <span className="gooey__cap">Fudgy edges.</span> <em className="gooey__cap">Molten middle.</em>
            </h2>
          </div>
          <div className="gooey__ask">
            <WaitlistLink where="gooey" arrow />
            <p className="note">First batch in Bengaluru. Waitlist gets it first.</p>
          </div>
          <Still name="gooey" alt="A fork lifting a piece of chocolate mug cake, the molten centre stretching." />
        </div>
      </section>

      {/* One more screen of scrolling while the next section slides up over the pinned stage like a sheet of paper. */}
      <div className="story__tail" data-story-tail aria-hidden="true" />
    </StoryRoot>
  );
}
