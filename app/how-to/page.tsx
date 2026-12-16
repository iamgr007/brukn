import { PageShell } from "@/components/site/PageShell";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

export const metadata = pageMeta({
  title: "How to make it",
  description: "Tear, pour into your mug, add hot water, stir, microwave. A warm chocolate fudge mug dessert in about 2 minutes.",
  path: "/how-to",
});

// The four step names are the founder-approved copy from the brief. Keep them word for word.
const steps = [
  { title: "Tear", text: "One sachet is one serve." },
  { title: "Pour into your mug", text: "Your own mug. No bowl, no baking tin." },
  { title: "Add hot water, stir", text: "Stir until it is smooth." },
  { title: "Microwave, then dig in", text: "Eat it warm, straight from the mug." },
];

export default function HowToPage() {
  const t = site.microwaveTimings;
  // The wattage guide is published only once all three timings are final (see lib/site.ts).
  const timings = t.w700 && t.w900 && t.w1100 ? [["700 W", t.w700], ["900 W", t.w900], ["1100 W", t.w1100]] : null;

  return (
    <PageShell name="how-to" kicker="Four steps" title="How to make it" lede="Made in your mug, in about 2 minutes.">
      <ol className="steps">
        {steps.map((step) => (
          <li className="steps__item card" key={step.title}>
            <div>
              <h2>{step.title}</h2>
              <p>{step.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <section className="tips" aria-labelledby="tips-title">
        <h2 className="title title--sm" id="tips-title">
          Two tips for a gooey middle
        </h2>
        <ul className="tips__list">
          <li className="tag">Stop while the centre is glossy.</li>
          <li className="tag">Let it rest for 1 minute.</li>
        </ul>
      </section>

      {timings ? (
        <section className="tips" aria-labelledby="watt-title">
          <h2 className="title title--sm" id="watt-title">
            Microwave guide
          </h2>
          <table className="watts">
            <thead>
              <tr>
                <th scope="col">Your microwave</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {timings.map(([watt, time]) => (
                <tr key={watt}>
                  <th scope="row">{watt}</th>
                  <td>{time}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </PageShell>
  );
}
