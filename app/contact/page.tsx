import { Camera, Mail } from "@/components/icons";
import { ContactForm } from "@/components/site/ContactForm";
import { PageShell } from "@/components/site/PageShell";
import { WaitlistLink } from "@/components/WaitlistLink";
import { pageMeta } from "@/lib/seo";
import { site } from "@/lib/site";

// The description names only the channels that are filled in (lib/site.ts), so a search result never
// promises a way to reach BRUKN that the page does not have yet.
const channels = [site.email && "email", site.instagramUrl && "Instagram"].filter(Boolean) as string[];
const channelList = channels.length > 1 ? `${channels.slice(0, -1).join(", ")} or ${channels[channels.length - 1]}` : channels[0];

export const metadata = pageMeta({
  title: "Contact",
  description: channelList
    ? `Say hello to BRUKN on ${channelList}. Collaborations and bulk orders welcome.`
    : "Get in touch with BRUKN, the chocolate mug dessert from Bengaluru. Collaborations and bulk orders welcome.",
  path: "/contact",
});

function instagramHandle(url: string) {
  const m = url.match(/instagram\.com\/([^/?#]+)/i);
  return m ? `@${m[1]}` : "Instagram";
}

export default function ContactPage() {
  const any = Boolean(site.email || site.instagramUrl);

  return (
    <PageShell name="contact" kicker="Say hello" title="Contact">
      {any ? (
        <ul className="contact-list">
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
          <p>We are still setting up our email and social channels. Join the waitlist and we will contact you when the first batch is ready.</p>
          <p>
            <WaitlistLink where="contact-empty" className="textlink textlink--solo">
              Join the waitlist
            </WaitlistLink>
          </p>
        </div>
      )}

      {site.email ? (
        <section className="contact-form" aria-labelledby="collab-title">
          <h2 className="title title--sm" id="collab-title">
            Collaborations and bulk orders
          </h2>
          <div className="waitlist__card">
            <ContactForm email={site.email} />
          </div>
        </section>
      ) : null}
    </PageShell>
  );
}
