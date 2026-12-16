import Link from "next/link";
import { CtaBand } from "@/components/site/CtaBand";

export default function NotFound() {
  return (
    <>
      <header className="page-head">
        <div className="wrap">
          <p className="kicker">Page not found</p>
          <h1 className="title title--page">Nothing baking here.</h1>
          <p className="lede">That page does not exist, or it moved.</p>
          <p>
            <Link className="textlink textlink--solo" href="/">
              Back to the home page
            </Link>
          </p>
        </div>
      </header>
      <CtaBand where="not-found-band" />
    </>
  );
}
