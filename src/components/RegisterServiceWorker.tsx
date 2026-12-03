"use client";

import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import "@/lib/installApp";

/**
 * Registers the service worker that makes the site installable and shows a
 * page when it's opened with no connection (public/sw.js). Only on the live
 * site, so a developer's machine never has an old copy in the way, and not in
 * the store apps. Importing the install file above starts listening for the
 * browser's install offer on every page.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    try {
      if (Capacitor.isNativePlatform()) return;
    } catch {
      return;
    }
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Not installable on this browser; the site works as before.
    });
  }, []);
  return null;
}
