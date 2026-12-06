"use client";

import { useState } from "react";
import { money, type DemoFee } from "@/data/demo";
import { Modal } from "@/components/portal-ui";
import { useLanguage } from "@/components/LanguageProvider";

// Paying a charge online. The parent chooses how much, then pays on Square's
// own secure page: MyDiiwaan never sees a card number. In the sample portal the
// secure page is imitated, so the whole thing can be tried without paying.

const cents = (n: number) => Math.round(n * 100) / 100;

export function PayNowModal({
  fee,
  childName,
  demo,
  onClose,
  onDemoPaid,
}: {
  fee: DemoFee;
  childName: string;
  demo: boolean;
  onClose: () => void;
  onDemoPaid: (fee: DemoFee, amount: number) => void;
}) {
  const { tr } = useLanguage();
  const remaining = cents(fee.amountDue - fee.amountPaid);
  const [amount, setAmount] = useState(String(remaining));
  const [step, setStep] = useState<"form" | "checkout" | "working">("form");
  const [error, setError] = useState<string | null>(null);
  const value = cents(Number(amount));
  const valid = Number.isFinite(value) && value >= 1 && value <= remaining;
  const field = "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40";

  const start = async () => {
    if (!valid) return;
    setError(null);
    if (demo) {
      setStep("checkout");
      return;
    }
    setStep("working");
    try {
      const res = await fetch("/api/square/pay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fee_id: fee.id, amount: value }) });
      const out = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !out.url) throw new Error(out.error ?? "");
      // To Square's own page; it brings the parent back here afterwards.
      window.location.assign(out.url);
    } catch (e) {
      setStep("form");
      setError(e instanceof Error && e.message ? tr(e.message) : navigator.onLine ? tr("Couldn't start the payment. Please try again.") : tr("You're offline. Try again when you have signal."));
    }
  };

  const payDemo = () => {
    setStep("working");
    setTimeout(() => onDemoPaid(fee, value), 900);
  };

  return (
    <Modal title={step === "checkout" ? tr("Secure payment") : tr("Pay now")} subtitle={`${fee.description} · ${childName}`} onClose={onClose}>
      <div className="p-5 space-y-4">
        {step === "checkout" || (step === "working" && demo) ? (
          <>
            <div className="rounded-2xl border border-surface-border bg-surface-bg-warm p-4 space-y-3">
              <p className="text-[12px] font-semibold uppercase tracking-wide text-ink-muted">{tr("Sample of Square's payment page")}</p>
              <p className="text-[20px] font-bold tabular-nums text-ink">{money(value)}</p>
              <input className={field} aria-label={tr("Card number")} value="4242 4242 4242 4242" disabled readOnly />
              <div className="grid grid-cols-[1fr_1fr_1.5fr] gap-2">
                <input className={field} aria-label={tr("Expiry")} value="12/29" disabled readOnly />
                <input className={field} aria-label="CVV" value="123" disabled readOnly />
                <input className={field} aria-label={tr("Postal code")} value="M5V 2T6" disabled readOnly />
              </div>
            </div>
            <button type="button" onClick={payDemo} disabled={step === "working"} className="w-full gradient-emerald text-white text-sm font-semibold py-3 rounded-xl disabled:opacity-60">
              {step === "working" ? tr("Processing…") : tr("Pay {amount}", { amount: money(value) })}
            </button>
            <p className="text-[12px] text-ink-muted">{tr("This is only a sample. In your real portal this is Square's own secure page, and no money moves here.")}</p>
          </>
        ) : (
          <>
            <p className="text-[13px] text-ink-muted">{tr("{amount} is still owed on this charge.", { amount: money(remaining) })}</p>
            <div>
              <label htmlFor="pay-amount" className="block text-xs font-semibold text-ink mb-1.5">{tr("Amount to pay")}</label>
              <input id="pay-amount" type="number" inputMode="decimal" min="1" max={remaining} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} aria-invalid={!valid} />
              {!valid && amount !== "" && <p className="text-[12px] text-status-error-text mt-1.5">{tr("Enter an amount from $1.00 up to {amount}.", { amount: money(remaining) })}</p>}
              {value !== remaining && (
                <button type="button" onClick={() => setAmount(String(remaining))} className="mt-2 text-[12.5px] font-semibold underline underline-offset-2 text-ink-muted hover:text-ink">
                  {tr("Pay all {amount}", { amount: money(remaining) })}
                </button>
              )}
            </div>
            {error && <p role="alert" className="text-[12.5px] text-status-error-text">{error}</p>}
            <button type="button" onClick={start} disabled={!valid || step === "working"} className="w-full gradient-emerald text-white text-sm font-semibold py-3 rounded-xl disabled:opacity-40">
              {step === "working" ? tr("One moment…") : tr("Continue to secure payment")}
            </button>
            <p className="text-[12px] text-ink-muted">{tr("You'll pay on Square's own secure page. MyDiiwaan never sees your card number.")}</p>
          </>
        )}
      </div>
    </Modal>
  );
}
