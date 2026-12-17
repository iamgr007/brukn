import { site } from "@/lib/site";

/** Email contact link, with an optional pre-filled message. */
export function ContactLine({ message }: { message?: string }) {
  if (!site.email) return <>Our email contact is being set up and will be listed here.</>;
  const href = `mailto:${site.email}${message ? `?subject=${encodeURIComponent("BRUKN waitlist")}&body=${encodeURIComponent(message)}` : ""}`;
  return (
    <>
      email <a href={href}>{site.email}</a>
      .
    </>
  );
}
