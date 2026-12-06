"use client";

import { useMemo, useState } from "react";
import { money, type DemoFee } from "@/data/demo";
import { SectionCard, StatTile, EmptyNote } from "@/components/portal-ui";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { todayIso } from "@/lib/finance";
import { PAY_METHODS, isMachineMethod, methodLabel, openReceipt, type FeePayment } from "@/lib/feePayments";
import type { SquareRow } from "@/components/SquareInbox";

// A day's money at the desk: what came in, by cash, debit, cheque and so on,
// and a check of the card payments against the card machine's own report for
// the day. If the machine and this list disagree, a payment was missed or
// entered twice — the difference says which.

const cents = (n: number) => Math.round(n * 100) / 100;

export function TakingsPanel({
  ledgerOn,
  payments,
  fees,
  studentName,
  schoolName,
  square,
}: {
  ledgerOn: boolean;
  payments: FeePayment[];
  fees: DemoFee[];
  studentName: (id: string) => string;
  schoolName: string;
  /** Madrasa payments from the card machine, when Square is connected: they stand in for typing in the machine's total. */
  square?: { rows: SquareRow[]; connected: boolean };
}) {
  const { tr } = useLanguage();
  const toast = useToast();
  const [date, setDate] = useState(todayIso());
  const [machine, setMachine] = useState("");

  const day = useMemo(() => payments.filter((p) => p.receivedOn === date), [payments, date]);
  const byMethod = useMemo(
    () =>
      PAY_METHODS.map((m) => {
        const lines = day.filter((p) => p.method === m);
        return { method: m, count: lines.length, total: cents(lines.reduce((t, p) => t + p.amount, 0)) };
      }).filter((g) => g.count > 0),
    [day],
  );
  const total = cents(day.reduce((t, p) => t + p.amount, 0));
  const cardTotal = cents(day.filter((p) => isMachineMethod(p.method)).reduce((t, p) => t + p.amount, 0));
  const sqDay = square?.connected ? square.rows.filter((r) => r.state !== "ignored" && new Date(r.paid_at).toLocaleDateString("en-CA") === date) : null;
  const sqTotal = sqDay ? cents(sqDay.reduce((t, r) => t + r.amount - r.refunded, 0)) : null;
  const sqToMatch = sqDay ? sqDay.filter((r) => r.state === "new").length : 0;
  const machineNum = sqTotal !== null ? sqTotal : machine.trim() === "" ? null : cents(Number(machine));
  const diff = machineNum === null || !Number.isFinite(machineNum) ? null : cents(machineNum - cardTotal);

  const feeOf = (p: FeePayment) => fees.find((f) => f.id === p.feeId);

  const showReceipt = (p: FeePayment) => {
    const fee = feeOf(p);
    const ok = openReceipt({
      tr,
      schoolName,
      payment: p,
      student: studentName(p.studentId),
      description: fee?.description ?? tr("Fee"),
      balance: fee ? fee.amountDue - fee.amountPaid : 0,
    });
    if (!ok) toast.error(tr("Your browser blocked the receipt window. Allow pop-ups for this site and try again."));
  };

  const exportCsv = () => {
    const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      ["Date", "Receipt no.", "Student", "For", "Paid by", "Reference", "Amount"],
      ...day.map((p) => [p.receivedOn, p.receiptNo ?? "", studentName(p.studentId), feeOf(p)?.description ?? "", methodLabel(p.method), p.reference ?? "", p.amount.toFixed(2)]),
      ["", "", "", "", "", "Total", total.toFixed(2)],
    ];
    const blob = new Blob(["﻿" + lines.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `takings-${date}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!ledgerOn) {
    return (
      <SectionCard title={tr("Daily takings")}>
        <EmptyNote>{tr("The daily list will start once the one-time database update has been run. Payments can still be recorded in the meantime.")}</EmptyNote>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-4">
      <SectionCard title={tr("Daily takings")} note={tr("what came in, and a check against the card machine")}>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-semibold text-ink" htmlFor="takings-date">{tr("Date")}</label>
          <input
            id="takings-date"
            type="date"
            value={date}
            max={todayIso()}
            onChange={(e) => setDate(e.target.value || todayIso())}
            className="bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40"
          />
          {date !== todayIso() && (
            <button type="button" onClick={() => setDate(todayIso())} className="rounded-xl border border-surface-border bg-surface-card px-3 py-2 text-[13px] font-semibold">
              {tr("Today")}
            </button>
          )}
          <button type="button" onClick={exportCsv} disabled={day.length === 0} className="ms-auto rounded-xl border border-surface-border bg-surface-card px-3 py-2 text-[13px] font-semibold disabled:opacity-40">
            {tr("Export CSV")}
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 xl:grid-cols-4 gap-3">
          <StatTile value={money(total)} label={tr("Total taken")} sub={tr("{count} payments", { count: day.length })} />
          {byMethod.map((g) => (
            <StatTile key={g.method} value={money(g.total)} label={methodLabel(g.method)} sub={tr("{count} payments", { count: g.count })} />
          ))}
        </div>
      </SectionCard>

      <SectionCard title={tr("Check against the card machine")} note={tr("debit and credit")}>
        {sqTotal !== null ? (
          <p className="text-[13px] text-ink-muted mb-3">
            {tr("Square says {amount} was paid for madrasa fees on this day ({count} payments). It is compared with the debit and credit payments recorded here.", { amount: money(sqTotal), count: sqDay!.length })}
            {sqToMatch > 0 && <strong className="text-ink"> {tr("{count} still to match above.", { count: sqToMatch })}</strong>}
          </p>
        ) : (
          <>
            <p className="text-[13px] text-ink-muted mb-3">
              {tr("Type the total from the card machine's report for this day. It's compared with the debit and credit payments recorded here.")}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5" htmlFor="machine-total">{tr("Card machine total")}</label>
                <input
                  id="machine-total"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={machine}
                  onChange={(e) => setMachine(e.target.value)}
                  placeholder="0.00"
                  className="w-40 bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40"
                />
              </div>
              <p className="text-[13px] text-ink-muted pb-2.5">{tr("Recorded here by debit and credit: {amount}", { amount: money(cardTotal) })}</p>
            </div>
          </>
        )}
        {diff !== null && (
          <p
            role="status"
            className={`mt-3 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold ${
              diff === 0
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
            }`}
          >
            {diff === 0
              ? tr("Matches the machine.")
              : diff > 0
                ? tr("The machine shows {amount} more than is recorded here. A payment may not have been entered.", { amount: money(diff) })
                : tr("The machine shows {amount} less than is recorded here. A payment may have been entered twice, or by mistake.", { amount: money(-diff) })}
          </p>
        )}
      </SectionCard>

      <SectionCard title={tr("Payments on {date}", { date })} note={tr("{count} payments", { count: day.length })}>
        {day.length === 0 ? (
          <EmptyNote>{tr("No payments were recorded on this day.")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-surface-border -my-1">
            {day.map((p) => (
              <li key={p.id} className="py-3 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">{studentName(p.studentId)}</p>
                  <p className="text-[12px] text-ink-muted [overflow-wrap:anywhere]">
                    {feeOf(p)?.description ?? tr("Fee")} · {p.amount < 0 ? tr("Taken back") : methodLabel(p.method)}
                    {p.reference ? ` · ${p.reference}` : ""}
                    {p.receiptNo ? ` · ${tr("Receipt no.")} ${p.receiptNo}` : ""}
                  </p>
                </div>
                <span dir="ltr" className={`text-[14px] font-bold tabular-nums ${p.amount < 0 ? "text-red-700 dark:text-red-300" : "text-ink"}`}>
                  {p.amount < 0 ? "−" : ""}{money(Math.abs(p.amount))}
                </span>
                {p.amount > 0 && (
                  <button type="button" onClick={() => showReceipt(p)} className="flex-shrink-0 text-[12.5px] font-semibold px-3 py-1.5 rounded-lg border border-surface-border bg-surface-card hover:bg-surface-bg-warm">
                    {tr("Receipt")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
