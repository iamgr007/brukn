import { AdsOptOut } from "@/components/site/AdsOptOut";
import { ContactLine } from "@/components/site/ContactLine";
import { PageShell } from "@/components/site/PageShell";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

export const metadata = pageMeta({
  title: "Privacy",
  description: "What BRUKN collects when you join the waitlist, why, who handles it, and how to be removed.",
  path: "/privacy",
});

// A plain-language draft that describes what this site actually does.
// It adapts to the configuration: the Meta and Google Sheet parts only appear when those are switched on.
// Have it read by a lawyer before paid traffic scales (see README).
export default function PrivacyPage() {
  const pixel = /^\d{5,20}$/.test(site.metaPixelId);
  const sheet = Boolean(process.env.SHEET_WEBHOOK_URL);
  const who = site.privacyContactName;

  return (
    <PageShell name="privacy" kicker="The short version: very little" title="Privacy">
      <div className="prose">
        <p>We collect very little, we use it for one thing, and you can leave whenever you like.</p>

        <h2>Who we are</h2>
        <p>
          BRUKN is a dessert premix brand starting in Bengaluru{site.legalName ? `, run by ${site.legalName}` : ""}.
          {site.postalAddress ? ` Our address: ${site.postalAddress}.` : ""}
        </p>
        <p>
          Reach us: <ContactLine />
        </p>

        <h2>What we collect when you join the waitlist</h2>
        <ul>
          <li>Your name.</li>
          <li>Your WhatsApp number or your email address, whichever you choose.</li>
          <li>The date you joined and the exact wording you agreed to.</li>
          <li>How you found us: the campaign tags on the link you tapped, the site that sent you here, and whether you came from a Facebook or Instagram link.</li>
        </ul>

        <h2>What we use but do not keep</h2>
        <ul>
          <li>Your network (IP) address is turned into a scrambled, one-way code and kept for one day, only to stop the sign-up form being flooded.</li>
          {pixel ? (
            <li>
              When you join, we tell Meta that a sign-up happened so we can see which ads work. That message carries your network address, your browser type and Meta&rsquo;s own cookie
              values. It does not carry your name, your number or your email.
            </li>
          ) : null}
        </ul>

        <h2>Why we collect it</h2>
        <ul>
          <li>To hold your place on the waitlist.</li>
          <li>To message you when the first batch is ready.</li>
          <li>To see which posts and ads bring people here.</li>
        </ul>
        <p>We do not sell your details and we do not use them for anything else.</p>

        <h2>Who handles it for us</h2>
        <ul>
          <li>Vercel hosts this website and counts visits without cookies.</li>
          <li>Neon runs the database where the waitlist is kept.</li>
          {sheet ? <li>Google holds a private spreadsheet copy of the waitlist that only we can open.</li> : null}
          {pixel ? <li>Meta measures our ads, as described above.</li> : null}
          <li>WhatsApp or your email provider carries the messages we send you.</li>
        </ul>
        <p>These services keep data on servers outside India.</p>

        <h2>How long we keep it</h2>
        <p>While the waitlist is running. When it closes, or as soon as you ask, we delete your details.</p>

        <h2 id="choices">Your choices</h2>
        <ul>
          <li>
            Leave the waitlist: message us &ldquo;remove me&rdquo; and we delete your details{sheet ? " from the database and the spreadsheet" : ""}. <ContactLine message="remove me" />
          </li>
          <li>Fix a detail: message us and we will correct it.</li>
          {pixel ? <li>Switch off ad measurement on this device with the button below.</li> : null}
        </ul>
        {pixel ? <AdsOptOut /> : null}

        <h2 id="ads">Cookies and similar things</h2>
        <ul>
          <li>This site sets no cookies of its own, and the visit counter uses none.</li>
          {pixel ? <li>The Meta Pixel sets cookies so Meta can measure our ads and show them to people likely to care. You can switch it off above.</li> : null}
          <li>Your browser remembers two small things on your device: that you already joined (so we can show your number again) and, for this visit only, which link brought you here.</li>
        </ul>

        <h2>Age</h2>
        <p>The waitlist is for people aged 18 and over.</p>

        <h2>Questions and complaints</h2>
        <p>
          {who ? `${who} answers privacy questions for BRUKN. ` : ""}We reply within one month. <ContactLine />
        </p>
        <p>If our answer does not settle it, Indian law lets you take a complaint to the Data Protection Board of India.</p>

        <p className="prose__meta">Last updated {site.policyUpdated}.</p>
      </div>
    </PageShell>
  );
}
