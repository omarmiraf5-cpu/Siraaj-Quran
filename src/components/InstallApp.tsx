"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { Modal } from "@/components/portal-ui";
import { bannerQuiet, promptInstall, quietBanner, useInstallKind } from "@/lib/installApp";

/** The Share button on an iPhone or iPad: a square with an arrow rising from it. */
function ShareIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 15V3" />
      <path d="m8 7 4-4 4 4" />
      <path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2" />
    </svg>
  );
}

/** The browser's menu button on Android: three dots, one above the other. */
function MenuDotsIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="12" cy="5" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="12" cy="19" r="2" />
    </svg>
  );
}

function PhoneIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="6" y="2" width="12" height="20" rx="2.5" />
      <path d="M12 6v6" />
      <path d="m9.5 9.5 2.5 2.5 2.5-2.5" />
      <path d="M11 19h2" />
    </svg>
  );
}

/** The steps where the page can't offer the install itself: an iPhone or iPad, or an Android browser that hasn't sent the offer. */
function HomeScreenSteps({ android, onClose }: { android: boolean; onClose: () => void }) {
  const { tr } = useLanguage();
  const steps = android
    ? [
        { icon: <MenuDotsIcon size={22} />, text: tr("Tap the menu button in your browser. It's the three dots, usually at the top right.") },
        { icon: <span className="text-[18px] font-bold leading-none">+</span>, text: tr("Tap “Add to Home screen” or “Install app”.") },
        { icon: <span className="text-[15px] font-bold leading-none">✓</span>, text: tr("Tap “Add” or “Install”. MyDiiwaan now opens from your home screen, like an app.") },
      ]
    : [
        { icon: <ShareIcon size={22} />, text: tr("Tap the Share button in your browser. It's a square with an arrow pointing up.") },
        { icon: <span className="text-[18px] font-bold leading-none">+</span>, text: tr("Scroll down and tap “Add to Home Screen”.") },
        { icon: <span className="text-[15px] font-bold leading-none">✓</span>, text: tr("Tap “Add”. MyDiiwaan now opens from your home screen, like an app.") },
      ];
  return (
    <Modal title={tr("Add to home screen")} subtitle={tr("No app store needed")} onClose={onClose}>
      <div className="p-5 space-y-4">
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-brand-navy/10 text-brand-navy dark:text-brand-gold grid place-items-center flex-shrink-0">{s.icon}</span>
              <span className="text-[14px] text-ink-body leading-snug pt-1.5">
                <span className="font-semibold text-ink">{i + 1}. </span>
                {s.text}
              </span>
            </li>
          ))}
        </ol>
        <p className="text-[12px] text-ink-muted">
          {android ? tr("Don't see it? Open this page in Chrome and try again.") : tr("Don't see “Add to Home Screen”? Open this page in Safari and try again.")}
        </p>
        <button type="button" onClick={onClose} className="btn btn-primary w-full">
          {tr("Got it")}
        </button>
      </div>
    </Modal>
  );
}

/** Starts the install: the browser's own dialog where there is one, the steps otherwise. */
function useAdd() {
  const kind = useInstallKind();
  const [steps, setSteps] = useState(false);
  const add = async () => {
    if (kind === "prompt") await promptInstall();
    else if (kind === "ios" || kind === "android") setSteps(true);
  };
  return { kind, add, steps, closeSteps: () => setSteps(false) };
}

/**
 * "Add to home screen" in the side menu, which is what an iPad and a computer
 * show. Only where the device can do it, and not once it has.
 */
export function InstallMenuItem() {
  const { tr } = useLanguage();
  const { kind, add, steps, closeSteps } = useAdd();
  if (kind === "none") return null;
  return (
    <>
      <button
        type="button"
        onClick={add}
        className="w-full flex items-center gap-3 min-h-11 px-3 rounded-xl text-sm font-medium text-ink-muted hover:text-ink hover:bg-brand-navy/5 transition-colors"
      >
        <PhoneIcon size={20} />
        <span>{tr("Add to home screen")}</span>
      </button>
      {steps && <HomeScreenSteps android={kind === "android"} onClose={closeSteps} />}
    </>
  );
}

/**
 * "Add to home screen" as a row in a list of links (the Account page, for
 * every role) and in the phone's More sheet: somewhere it can always be found
 * after the card on phones has been closed.
 */
export function InstallRow({ variant = "account" }: { variant?: "account" | "sheet" }) {
  const { tr } = useLanguage();
  const { kind, add, steps, closeSteps } = useAdd();
  if (kind === "none") return null;
  return (
    <>
      <button
        type="button"
        onClick={add}
        className={
          variant === "sheet"
            ? "w-full flex items-center gap-3 min-h-11 px-3 rounded-2xl text-sm font-medium text-ink hover:bg-brand-navy/5 transition-colors active:scale-[.99]"
            : "w-full flex items-center justify-between gap-3 px-5 py-3.5 text-[14px] font-semibold text-ink hover:bg-surface-bg-warm transition text-start"
        }
      >
        <span className="flex items-center gap-3">
          <span className={variant === "sheet" ? "w-7 h-7 grid place-items-center text-brand-navy dark:text-brand-gold" : "text-brand-navy dark:text-brand-gold"}>
            <PhoneIcon size={variant === "sheet" ? 22 : 18} />
          </span>
          {tr("Add to home screen")}
        </span>
        {variant === "account" && <span aria-hidden className="text-ink-muted">›</span>}
      </button>
      {steps && <HomeScreenSteps android={kind === "android"} onClose={closeSteps} />}
    </>
  );
}

/**
 * A card above the tab bar on phones, offering the same. Closing it keeps it
 * away for a month; the menu item is always there.
 */
export function InstallBanner() {
  const { tr } = useLanguage();
  const { kind, add, steps, closeSteps } = useAdd();
  // Read after the page loads: the answer is in this browser, not on the server.
  const [quiet, setQuiet] = useState(true);
  useEffect(() => setQuiet(bannerQuiet()), []);
  if (kind === "none" || quiet) return null;
  return (
    <>
      <div className="md:hidden fixed bottom-24 start-3 end-3 z-40 pointer-events-none">
        <div
          role="region"
          aria-label={tr("Add to home screen")}
          className="pointer-events-auto mx-auto max-w-lg flex items-center gap-3 rounded-2xl bg-brand-navy text-white shadow-e3 ps-3 pe-2 py-2.5"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={40} height={40} className="w-10 h-10 rounded-xl flex-shrink-0" />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[13.5px] font-semibold">{tr("Add MyDiiwaan to your home screen")}</span>
            <span className="block text-[11.5px] text-white/75">{tr("Opens like an app. Nothing to download from an app store.")}</span>
          </span>
          <button type="button" onClick={add} className="min-h-10 px-3.5 rounded-xl bg-[#e6cd8a] text-[#1c1408] text-[13px] font-bold flex-shrink-0 active:scale-95 transition">
            {tr("Add")}
          </button>
          <button
            type="button"
            onClick={() => {
              quietBanner();
              setQuiet(true);
            }}
            aria-label={tr("Not now")}
            className="w-9 h-9 grid place-items-center rounded-full text-white/70 hover:text-white flex-shrink-0"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
      </div>
      {steps && <HomeScreenSteps android={kind === "android"} onClose={closeSteps} />}
    </>
  );
}
