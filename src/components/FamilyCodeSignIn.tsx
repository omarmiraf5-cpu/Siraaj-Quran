"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/components/LanguageProvider";
import { isValidCode, isValidParentPin, normaliseCode } from "@/lib/parentCodes";

const input =
  "w-full backdrop-blur-sm bg-white/[0.08] border border-white/20 rounded-card px-4 py-3.5 text-white placeholder-white/45 focus:outline-none focus:border-brand-gold focus:ring-2 focus:ring-brand-gold/30 focus:bg-white/[0.1] transition-all";

/**
 * For a parent with no email: the family code and PIN from the card the
 * school printed. The server checks them (counting wrong PINs) and hands
 * back a one-time password this device signs in with.
 */
export function FamilyCodeSignIn() {
  const { tr } = useLanguage();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Not a <form> of its own: it sits inside the sign-in page's form, and a
  // form can't hold another. Enter in either box signs in with the code.
  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    const c = normaliseCode(code);
    if (!isValidCode(c) || !isValidParentPin(pin.trim())) {
      setError(tr("Type the family code and the 6-number PIN from your card"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/parent-signin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: c, pin: pin.trim() }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          body.locked_minutes
            ? tr("Too many wrong PINs. Try again in {count} minutes.", { count: body.locked_minutes })
            : body.tries_left !== undefined
              ? `${tr(body.error ?? "That code and PIN didn't work")} ${tr("{count} tries left.", { count: body.tries_left })}`
              : tr(body.error ?? "That code and PIN didn't work")
        );
        return;
      }
      const supabase = createClient();
      let signedIn = await supabase.auth.signInWithPassword({ email: body.email, password: body.password });
      if (signedIn.error) signedIn = await supabase.auth.signInWithPassword({ email: body.email, password: body.password });
      if (signedIn.error) {
        setError(tr("Couldn't sign you in. Please try again."));
        return;
      }
      router.push("/parent");
    } catch {
      setError(tr("Couldn't reach the school. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="block w-full text-center text-white/75 hover:text-white text-[13px] font-semibold underline underline-offset-2">
        {tr("No email? Sign in with your family code")}
      </button>
    );
  }
  return (
    <div
      role="group"
      aria-label={tr("No email? Sign in with your family code")}
      onKeyDown={(e) => {
        if (e.key === "Enter") submit(e);
      }}
      className="space-y-3 rounded-card border border-white/15 bg-white/[0.04] p-4"
    >
      <p className="text-white/80 text-[13px]">{tr("Type the family code and PIN printed on the card from the school.")}</p>
      <input
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        placeholder={tr("Family code")}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        maxLength={12}
        aria-label={tr("Family code")}
        className={`${input} font-semibold ${code ? "tracking-[0.25em]" : ""}`}
      />
      <input
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
        placeholder={tr("6-number PIN")}
        inputMode="numeric"
        type="password"
        aria-label={tr("6-number PIN")}
        className={`${input} ${pin ? "tracking-[0.4em]" : ""}`}
      />
      {error && <p className="text-status-error-text bg-status-error-bg rounded-card px-4 py-2.5 text-sm">{error}</p>}
      <button type="button" onClick={submit} disabled={busy} className="w-full bg-white text-[#0e2347] font-semibold py-3 rounded-card disabled:opacity-60">
        {busy ? tr("Signing in…") : tr("Sign in")}
      </button>
      <p className="text-white/55 text-[12px] text-center">{tr("Lost your card? Ask the school office for a new PIN.")}</p>
    </div>
  );
}
