import { ContactLine } from "@/components/site/ContactLine";
import { PageShell } from "@/components/site/PageShell";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

export const metadata = pageMeta({
  title: "Terms",
  description: "The simple terms for using the BRUKN website and joining the waitlist.",
  path: "/terms",
});

// A plain-language draft for the waitlist phase. Terms of sale are added before orders open.
export default function TermsPage() {
  return (
    <PageShell name="terms" kicker="Plain words" title="Terms">
      <div className="prose">
        <p>This website tells you about BRUKN and lets you join our waitlist{site.legalName ? `. It is run by ${site.legalName}` : ""}. Nothing is on sale here yet.</p>

        <h2>The waitlist</h2>
        <p>Joining is free. It is not an order and it does not reserve stock. It means we message you first when the first batch is ready, and you can leave at any time.</p>

        <h2>About the product</h2>
        <p>BRUKN contains milk, almond and wheat. Always read the pack before you eat: the label on the pack is the final word on ingredients and allergens.</p>
        <p>The pictures and animations on this site show how the dessert is made. What you make at home may look a little different.</p>

        <h2>Our words and pictures</h2>
        <p>The BRUKN name and the words and pictures on this site belong to us. Please ask before you reuse them.</p>

        <h2>The fine print</h2>
        <p>We work to keep this site accurate and running, but it may have mistakes or go down now and then. These terms follow the laws of India.</p>
        <p>When orders open, the terms of sale will be added here.</p>

        <h2>Contact</h2>
        <p>
          <ContactLine />
        </p>

        <p className="prose__meta">Last updated {site.policyUpdated}.</p>
      </div>
    </PageShell>
  );
}
