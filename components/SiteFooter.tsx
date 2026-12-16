import Link from "next/link";
import { mainNav, policyNav } from "@/lib/nav";
import { site, whatsappUrl } from "@/lib/site";

export function SiteFooter() {
  const wa = whatsappUrl();
  return (
    <footer className="site-footer">
      <div className="wrap">
        <Link className="wordmark" href="/" aria-label="BRUKN home">
          BRUKN
        </Link>
        <p className="footer__tagline">{site.tagline}</p>

        <div className="footer__cols">
          <nav className="footer__links" aria-label="Site">
            <p className="footer__title">Explore</p>
            <ul>
              {mainNav.map((item) => (
                <li key={item.href}>
                  <Link href={item.href}>{item.label}</Link>
                </li>
              ))}
              <li>
                <Link href="/contact">Contact</Link>
              </li>
            </ul>
          </nav>

          <nav className="footer__links" aria-label="Say hello">
            <p className="footer__title">Say hello</p>
            <ul>
              {site.instagramUrl ? (
                <li>
                  <a href={site.instagramUrl} rel="noopener noreferrer">
                    Instagram
                  </a>
                </li>
              ) : null}
              {wa ? (
                <li>
                  <a href={wa} rel="noopener noreferrer">
                    WhatsApp
                  </a>
                </li>
              ) : null}
              {site.email ? (
                <li>
                  <a href={`mailto:${site.email}`}>{site.email}</a>
                </li>
              ) : null}
              <li>
                <Link href="/contact">Collaborations and bulk orders</Link>
              </li>
            </ul>
          </nav>

          <nav className="footer__links" aria-label="Policies">
            <p className="footer__title">Policies</p>
            <ul>
              {policyNav.map((item) => (
                <li key={item.href}>
                  <Link href={item.href}>{item.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="footer__base">
          <span>Made in Bengaluru</span>
          {site.fssaiLicence ? <span>FSSAI Lic. No. {site.fssaiLicence}</span> : null}
          <span>&copy; BRUKN</span>
        </div>
        {site.metaPixelId ? (
          <p className="footer__notice">
            We use the Meta Pixel and cookie-free analytics to see which ads work.{" "}
            <Link href="/privacy#ads">Privacy and choices</Link>
          </p>
        ) : null}
      </div>
    </footer>
  );
}
