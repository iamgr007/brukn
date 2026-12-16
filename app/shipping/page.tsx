import { PageShell } from "@/components/site/PageShell";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

export const metadata = pageMeta({
  title: "Shipping and delivery",
  description: "BRUKN is starting in Bengaluru with its first batch. People on the waitlist hear first.",
  path: "/shipping",
});

export default function ShippingPage() {
  return (
    <PageShell name="shipping" kicker="Starting in Bengaluru" title="Shipping and delivery">
      <div className="prose">
        <p>We are starting in Bengaluru with our first batch. People on the waitlist hear first.</p>
        {site.faq.deliveryArea ? <p>{site.faq.deliveryArea}</p> : null}
        <h2>When orders open</h2>
        <p>Delivery areas, charges and timings will be published on this page before the first paid order.</p>
        <p className="prose__meta">Last updated {site.policyUpdated}.</p>
      </div>
    </PageShell>
  );
}
