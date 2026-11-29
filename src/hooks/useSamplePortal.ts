"use client";

import { useEffect, useState } from "react";
import { SHOW_DEMO_LOGINS } from "@/lib/demoMode";

/**
 * Whether this is the sample portal on the showcase site: signed in with a
 * sample login, not a real school's. For features shown there first, before
 * any school has them. Null until known; always false on the live site,
 * where the sample logins don't sign in at all.
 */
export function useSamplePortal(): boolean | null {
  const [sample, setSample] = useState<boolean | null>(null);
  useEffect(() => {
    if (!SHOW_DEMO_LOGINS) {
      setSample(false);
      return;
    }
    try {
      setSample(Boolean(localStorage.getItem("demo_user")) && !document.cookie.includes("auth-token"));
    } catch {
      setSample(false);
    }
  }, []);
  return sample;
}
