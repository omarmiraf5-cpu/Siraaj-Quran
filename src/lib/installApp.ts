import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";

/**
 * Putting MyDiiwaan on the home screen. Two ways, by device:
 *
 *  - Android phones and tablets, and Chrome or Edge on a computer, offer an
 *    install of their own: the browser hands the page an event, kept here and
 *    played when someone taps Add.
 *  - The browser doesn't always send that event: Chrome holds it back on some
 *    visits, and other Android browsers (Samsung Internet, Firefox, the ones
 *    inside WhatsApp or Facebook) may not send it at all. An Android device
 *    without it is shown the steps for the browser's menu instead.
 *  - iPhones and iPads give the page no such offer: the person has to use
 *    the browser's Share menu, so they're shown the steps.
 *
 * Nothing shows once it's installed (the page is open from the home screen)
 * or inside the store apps, which are already installed.
 *
 * The listener is registered when this file loads, which the root layout does
 * on every page, because the browser sends its event early and only once.
 */

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let offered: InstallEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offered = e as InstallEvent;
    tell();
  });
  window.addEventListener("appinstalled", () => {
    offered = null;
    installed = true;
    tell();
  });
}

export type InstallKind = "none" | "prompt" | "ios" | "android";

/** Opened from the home screen rather than in a browser tab. */
function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}

/** An iPhone, or an iPad (which calls itself a Mac, but has a touch screen). */
function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function kindNow(): InstallKind {
  if (typeof window === "undefined" || installed) return "none";
  try {
    if (Capacitor.isNativePlatform() || isStandalone()) return "none";
  } catch {
    return "none";
  }
  if (offered) return "prompt";
  if (isIos()) return "ios";
  return isAndroid() ? "android" : "none";
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** How this device can add the portal to its home screen, or "none" if it can't (or already has). */
export function useInstallKind(): InstallKind {
  return useSyncExternalStore(subscribe, kindNow, () => "none");
}

/** Shows the browser's own install dialog (Android, Chrome, Edge). True if they said yes. */
export async function promptInstall(): Promise<boolean> {
  const event = offered;
  if (!event) return false;
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    // The browser lets each event be used once.
    offered = null;
    tell();
    return outcome === "accepted";
  } catch {
    return false;
  }
}

const DISMISSED_KEY = "mydiiwaan_install_banner_dismissed";
const QUIET_DAYS = 30;

/** Whether the banner on phones was closed lately; it comes back after a month. */
export function bannerQuiet(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISSED_KEY));
    return Boolean(at) && Date.now() - at < QUIET_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

export function quietBanner() {
  try {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
  } catch {
    // Shown again next time; nothing is lost.
  }
}
