export {};

type FbqFunction = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[][];
  push?: unknown;
  loaded?: boolean;
  version?: string;
};

declare global {
  interface Window {
    /** Set by the inline script in app/layout.tsx before first paint. */
    __BRUKN__?: {
      /** Layout mode decided before first paint: pinned 3D story, or plain stacked sections. */
      mode: "plain" | "3d";
      /** True once React has hydrated. */
      booted: boolean;
      /** Drop back to the plain layout (3D failed, or the app never started). */
      fallback: () => void;
    };
    /** True once the page has settled (3D scene live, or plain layout hydrated). Used by tests. */
    __BRUKN_READY__?: boolean;
    /** Dev handle on the running story (scroll controller + 3D experience). */
    __brukn?: unknown;

    fbq?: FbqFunction;
    _fbq?: FbqFunction;
  }
}
