import { WaitlistLink } from "@/components/WaitlistLink";

/** The closing call to action on every inner page: one action, "Join the waitlist". */
export function CtaBand({ where }: { where: string }) {
  return (
    <section className="section cta-band on-dark" aria-labelledby="cta-band-title">
      <div className="wrap">
        <h2 className="title" id="cta-band-title">
          Be first to <em>taste it.</em>
        </h2>
        <p>First batch in Bengaluru. Waitlist gets it first.</p>
        <WaitlistLink where={where} arrow />
      </div>
    </section>
  );
}
