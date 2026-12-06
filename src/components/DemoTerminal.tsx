"use client";

import { useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { money } from "@/data/demo";

// A pretend card machine for the sample portal: ring up an item, tap a card,
// and see what MyDiiwaan does with it. A Dugsi Payment arrives in the list to
// be matched to a fee; anything else (a donation) stays on the machine and
// never reaches MyDiiwaan. Nothing here is real, and nothing leaves the page.

export interface DemoSale {
  amount: number;
  brand: string;
  type: "DEBIT" | "CREDIT";
  last4: string;
  receipt: string;
  note: string | null;
}

const ITEMS = ["Alfaruq", "Dugsi Payment", "Sahaba Youth Center"] as const;
const MADRASA_ITEM = "Dugsi Payment";
const CARDS = [
  { label: "Interac ••1667", brand: "INTERAC", type: "DEBIT" as const, last4: "1667" },
  { label: "Interac ••8120", brand: "INTERAC", type: "DEBIT" as const, last4: "8120" },
  { label: "Visa ••4242", brand: "VISA", type: "CREDIT" as const, last4: "4242" },
  { label: "Mastercard ••5454", brand: "MASTERCARD", type: "CREDIT" as const, last4: "5454" },
];

type Step = "library" | "amount" | "card" | "working" | "done";

const receiptCode = () => Array.from({ length: 4 }, () => "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 54)]).join("");

export function DemoTerminal({ onMadrasaSale }: { onMadrasaSale: (sale: DemoSale) => void }) {
  const { tr } = useLanguage();
  const [step, setStep] = useState<Step>("library");
  const [item, setItem] = useState<string>(MADRASA_ITEM);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [last, setLast] = useState<{ item: string; amount: number; card: string; receipt: string; sent: boolean } | null>(null);
  const [history, setHistory] = useState<Array<{ item: string; amount: number; sent: boolean; receipt: string }>>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const value = Number(amount);
  const valid = Number.isFinite(value) && value > 0 && value < 100000;
  const reset = () => {
    setStep("library");
    setAmount("");
    setNote("");
  };

  const pay = (card: (typeof CARDS)[number]) => {
    setStep("working");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const receipt = receiptCode();
      const sent = item === MADRASA_ITEM;
      const sale: DemoSale = { amount: Math.round(value * 100) / 100, brand: card.brand, type: card.type, last4: card.last4, receipt, note: note.trim() || null };
      if (sent) onMadrasaSale(sale);
      setLast({ item, amount: sale.amount, card: card.label, receipt, sent });
      setHistory((h) => [{ item, amount: sale.amount, sent, receipt }, ...h].slice(0, 6));
      setStep("done");
    }, 900);
  };

  const key = "w-full text-start px-4 py-3 text-[15px] border-b border-[#e6e8ee] active:bg-[#eef0f5]";
  return (
    <div className="space-y-3">
      {/* The machine: a dark bezel around a light screen. */}
      <div className="mx-auto max-w-[19rem] rounded-[28px] bg-[#16181d] p-3 shadow-e3">
        <div className="rounded-[18px] bg-white text-[#14161a] overflow-hidden min-h-[19rem] flex flex-col" aria-live="polite">
          <div className="flex items-center justify-between px-4 py-2 text-[11px] text-[#6b7280] bg-[#f4f5f8]">
            <span>{tr("Sample card machine")}</span>
            <span aria-hidden>▮▮▯</span>
          </div>

          {step === "library" && (
            <div className="flex-1">
              <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[#6b7280]">{tr("Library")}</p>
              {ITEMS.map((name) => (
                <button key={name} type="button" onClick={() => { setItem(name); setStep("amount"); }} className={`${key} flex items-center justify-between`}>
                  <span className="font-semibold">{name}</span>
                  <span className="text-[12px] text-[#6b7280]">{tr("Variable")}</span>
                </button>
              ))}
            </div>
          )}

          {step === "amount" && (
            <div className="flex-1 p-4 space-y-3">
              <p className="text-[15px] font-semibold">{item}</p>
              <div>
                <label htmlFor="dt-amount" className="block text-[11px] font-semibold text-[#6b7280] mb-1">{tr("Amount")}</label>
                <input id="dt-amount" type="number" inputMode="decimal" min="0" step="0.01" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className="w-full rounded-xl border border-[#d5d9e2] px-3 py-2.5 text-[18px] font-bold tabular-nums" />
                <div className="mt-2 flex gap-2">
                  {[20, 45, 130].map((n) => (
                    <button key={n} type="button" onClick={() => setAmount(String(n))} className="flex-1 rounded-lg bg-[#eef0f5] py-1.5 text-[13px] font-semibold">${n}</button>
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="dt-note" className="block text-[11px] font-semibold text-[#6b7280] mb-1">{tr("Note (optional)")}</label>
                <input id="dt-note" value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} placeholder={tr("e.g. a child's name")} className="w-full rounded-xl border border-[#d5d9e2] px-3 py-2 text-[14px]" />
              </div>
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={reset} className="rounded-xl border border-[#d5d9e2] px-4 py-2.5 text-[14px] font-semibold">{tr("Back")}</button>
                <button type="button" onClick={() => setStep("card")} disabled={!valid} className="flex-1 rounded-xl bg-[#14161a] text-white py-2.5 text-[14px] font-semibold disabled:opacity-40">
                  {valid ? tr("Charge {amount}", { amount: money(value) }) : tr("Charge")}
                </button>
              </div>
            </div>
          )}

          {step === "card" && (
            <div className="flex-1 p-4 space-y-2">
              <p className="text-center text-[13px] text-[#6b7280]">{tr("Tap, insert or swipe a card")}</p>
              <p className="text-center text-[26px] font-bold tabular-nums">{money(value)}</p>
              {CARDS.map((c) => (
                <button key={c.label} type="button" onClick={() => pay(c)} className="w-full rounded-xl border border-[#d5d9e2] px-4 py-2.5 text-start text-[14px] font-semibold active:bg-[#eef0f5]">
                  {c.label}
                </button>
              ))}
              <button type="button" onClick={() => setStep("amount")} className="w-full text-[13px] font-semibold text-[#6b7280] pt-1">{tr("Cancel")}</button>
            </div>
          )}

          {step === "working" && (
            <div className="flex-1 grid place-items-center p-6 text-center">
              <p className="text-[15px] font-semibold animate-pulse">{tr("Processing…")}</p>
            </div>
          )}

          {step === "done" && last && (
            <div className="flex-1 p-4 text-center space-y-2">
              <p className="text-[34px] leading-none text-emerald-600" aria-hidden>✓</p>
              <p className="text-[16px] font-bold">{tr("Approved")}</p>
              <p className="text-[22px] font-bold tabular-nums">{money(last.amount)}</p>
              <p className="text-[12.5px] text-[#6b7280]">{last.item} · {last.card}<br />{tr("Receipt no.")} {last.receipt}</p>
              <button type="button" onClick={reset} className="mt-2 w-full rounded-xl bg-[#14161a] text-white py-2.5 text-[14px] font-semibold">{tr("New sale")}</button>
            </div>
          )}
        </div>
      </div>

      {last && step === "done" && (
        <p role="status" className={`mx-auto max-w-[19rem] rounded-xl px-3.5 py-2.5 text-[13px] font-semibold ${last.sent ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"}`}>
          {last.sent ? tr("Sent to MyDiiwaan. It's in the list above, waiting to be matched to a fee.") : tr("Not a madrasa payment, so MyDiiwaan never sees it. It stays on the machine.")}
        </p>
      )}

      {history.length > 0 && (
        <div className="mx-auto max-w-[19rem]">
          <p className="text-xs font-semibold text-ink mb-1">{tr("Taken on this machine")}</p>
          <ul className="divide-y divide-surface-border">
            {history.map((h) => (
              <li key={h.receipt} className="py-1.5 flex items-center gap-2 text-[12.5px]">
                <span className="min-w-0 flex-1 text-ink-muted [overflow-wrap:anywhere]">{h.item}</span>
                <span className="font-semibold tabular-nums" dir="ltr">{money(h.amount)}</span>
                <span className={`flex-shrink-0 text-[11px] font-bold ${h.sent ? "text-emerald-700 dark:text-emerald-300" : "text-ink-muted"}`}>{h.sent ? tr("In MyDiiwaan") : tr("Left out")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
