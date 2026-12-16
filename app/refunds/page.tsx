import { ContactLine } from "@/components/site/ContactLine";
import { PageShell } from "@/components/site/PageShell";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

export const metadata = pageMeta({
  title: "Refunds and cancellation",
  description: "Nothing is on sale yet. Joining the BRUKN waitlist is free, and you can leave at any time.",
  path: "/refunds",
});

export default function RefundsPage() {
  return (
    <PageShell name="refunds" kicker="Nothing to refund yet" title="Refunds and cancellation">
      <div className="prose">
        <p>Nothing is on sale yet, so there is nothing to refund. Joining the waitlist is free.</p>
        <h2>Leaving the waitlist</h2>
        <p>
          Message us &ldquo;remove me&rdquo; and we take you off the list. <ContactLine message="remove me" />
        </p>
        <h2>When orders open</h2>
        <p>Our refund, replacement and cancellation policy will be published on this page before the first paid order.</p>
        <p className="prose__meta">Last updated {site.policyUpdated}.</p>
      </div>
    </PageShell>
  );
}
