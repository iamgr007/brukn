import { site, whatsappUrl } from "@/lib/site";

/** "WhatsApp +91 ... or email ..." with whatever contact details are set in lib/site.ts. */
export function ContactLine({ message }: { message?: string }) {
  const wa = whatsappUrl(message);
  const digits = site.whatsappNumber.replace(/\D/g, "");
  const pretty = /^91\d{10}$/.test(digits) ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`;
  if (!wa && !site.email) return <>Our contact details are being set up and will be listed here.</>;
  return (
    <>
      {wa ? (
        <>
          WhatsApp{" "}
          <a href={wa} rel="noopener noreferrer">
            {pretty}
          </a>
        </>
      ) : null}
      {wa && site.email ? " or " : null}
      {site.email ? (
        <>
          email <a href={`mailto:${site.email}`}>{site.email}</a>
        </>
      ) : null}
      .
    </>
  );
}
