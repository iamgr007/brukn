import type { ReactNode } from "react";
import { CtaBand } from "@/components/site/CtaBand";

/** Common frame for the inner pages: heading block, content, then the waitlist band. */
export function PageShell({
  name,
  kicker,
  title,
  lede,
  children,
}: {
  /** Short page name for analytics ("how-to", "faq", ...). */
  name: string;
  kicker?: string;
  title: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="page-head">
        <div className="wrap">
          {kicker ? <p className="kicker">{kicker}</p> : null}
          <h1 className="title title--page">{title}</h1>
          {lede ? <p className="lede">{lede}</p> : null}
        </div>
      </header>
      <div className="page-body">
        <div className="wrap">{children}</div>
      </div>
      <CtaBand where={`${name}-band`} />
    </>
  );
}
