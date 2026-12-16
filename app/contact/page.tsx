import { Camera, Chat, Mail } from "@/components/icons";
import { ContactForm } from "@/components/site/ContactForm";
import { PageShell } from "@/components/site/PageShell";
import { WaitlistLink } from "@/components/WaitlistLink";
import { pageMeta } from "@/lib/seo";
import { site, whatsappUrl } from "@/lib/site";

// The description names only the channels that are filled in (lib/site.ts), so a search result never
// promises a way to reach BRUKN that the page does not have yet.
const channels = [site.whatsappNumber && "WhatsApp", site.email && "email", site.instagramUrl && "Instagram"].filter(Boolean) as string[];
const channelList = channels.length > 1 ? `${channels.slice(0, -1).join(", ")} or ${channels[channels.length - 1]}` : channels[0];

export const metadata = pageMeta({
  title: "Contact",
  description: channelList
    ? `Say hello to BRUKN on ${channelList}. Collaborations and bulk orders welcome.`
    : "Get in touch with BRUKN, the chocolate mug dessert from Bengaluru. Collaborations and bulk orders welcome.",
  path: "/contact",
});

/** "919876543210" -> "+91 98765 43210" for display. Other lengths are shown with a plus and no grouping. */
function prettyNumber(digits: string) {
  if (/^91\d{10}$/.test(digits)) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

function instagramHandle(url: string) {
  const m = url.match(/instagram\.com\/([^/?#]+)/i);
  return m ? `@${m[1]}` : "Instagram";
}

export default function ContactPage() {
  const waDigits = site.whatsappNumber.replace(/\D/g, "");
  const wa = whatsappUrl();
  const any = Boolean(wa || site.email || site.instagramUrl);

  return (
    <PageShell name="contact" kicker="Say hello" title="Contact">
      {any ? (
        <ul className="contact-list">
          {wa ? (
            <li>
              <a className="card" href={wa} rel="noopener noreferrer">
                <Chat />
                <span>
                  WhatsApp
                  <small>{prettyNumber(waDigits)}</small>
                </span>
              </a>
            </li>
          ) : null}
          {site.email ? (
            <li>
              <a className="card" href={`mailto:${site.email}`}>
                <Mail />
                <span>
                  Email
                  <small>{site.email}</small>
                </span>
              </a>
            </li>
          ) : null}
          {site.instagramUrl ? (
            <li>
              <a className="card" href={site.instagramUrl} rel="noopener noreferrer">
                <Camera />
                <span>
                  Instagram
                  <small>{instagramHandle(site.instagramUrl)}</small>
                </span>
              </a>
            </li>
          ) : null}
        </ul>
      ) : (
        <div className="prose">
          <p>We are still setting up our WhatsApp and email. Join the waitlist and we will message you first.</p>
          <p>
            <WaitlistLink where="contact-empty" className="textlink textlink--solo">
              Join the waitlist
            </WaitlistLink>
          </p>
        </div>
      )}

      {wa || site.email ? (
        <section className="contact-form" aria-labelledby="collab-title">
          <h2 className="title title--sm" id="collab-title">
            Collaborations and bulk orders
          </h2>
          <div className="waitlist__card">
            <ContactForm whatsappNumber={waDigits} email={site.email} />
          </div>
        </section>
      ) : null}
    </PageShell>
  );
}
