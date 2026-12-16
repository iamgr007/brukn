"use client";

import { useEffect } from "react";
import { initTracking } from "@/lib/tracking";

/** Starts attribution capture and, only when a Pixel ID is set and the visitor has not opted out, the Meta Pixel. */
export function Tracking({ metaPixelId }: { metaPixelId: string }) {
  useEffect(() => {
    initTracking({ metaPixelId });
  }, [metaPixelId]);
  return null;
}
