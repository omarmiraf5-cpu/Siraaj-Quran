"use client";

import { useEffect, useState } from "react";
import {
  DEMO_CHILDREN,
  DEMO_CREATED_FEES_KEY,
  DEMO_FEE_OVERRIDES_KEY,
  allFees,
  feeStatus,
  formatDay,
  money,
  FEE_STATUS_STYLES,
  type DemoFee,
  type FeeOverride,
  type DemoStudent,
} from "@/data/demo";
import { PortalHero } from "@/components/PortalHero";
import { SectionCard, StatTile, EmptyNote, LoadingNote } from "@/components/portal-ui";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";
import { createClient } from "@/lib/supabase/client";
import { sessionUser } from "@/lib/supabase/sessionUser";
import { useLanguage } from "@/components/LanguageProvider";
import { countLabel } from "@/lib/i18n/phrases";
import { balanceFor, balancesByStudent } from "@/lib/balances";
import { monthOf, todayIso } from "@/lib/finance";
import { myChildIds } from "@/hooks/useMyChildren";
import { useSchoolBranding } from "@/hooks/useSchoolBranding";
import {
  DEMO_FEE_PAYMENTS_KEY,
  FEE_PAYMENT_COLUMNS,
  ledgerMissing,
  methodLabel,
  openReceipt,
  paymentFromRow,
  type FeePayment,
} from "@/lib/feePayments";
import { useToast } from "@/components/Toast";
import { buildStatement, printStatement } from "@/lib/statement";
import { PayNowModal } from "@/components/PayNowModal";

export default function ParentPaymentsPage() {
  const supabase = createClient();
  const { t, tr, language } = useLanguage();
  const toast = useToast();
  const branding = useSchoolBranding();
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [ledgerOn, setLedgerOn] = useState(true);
  // Paying online: whether the school has it on, the charge being paid, and a nudge to read everything again.
  const [payOnline, setPayOnline] = useState(false);
  const [payFor, setPayFor] = useState<DemoFee | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [ready, setReady] = useState(false);
  const [fees, setFees] = useState<DemoFee[]>([]);
  const [children, setChildren] = useState<DemoStudent[]>([]);

  useEffect(() => {
    const load = async () => {
      const user = await sessionUser(supabase);

      if (!user) {
        const c = readDemoStore<DemoFee[]>(DEMO_CREATED_FEES_KEY, []);
        const o = readDemoStore<Record<string, FeeOverride>>(DEMO_FEE_OVERRIDES_KEY, {});
        const childIds = new Set(DEMO_CHILDREN.map((s) => s.id));
        setFees(allFees(c, o).filter((f) => childIds.has(f.studentId)));
        setPayments(readDemoStore<FeePayment[]>(DEMO_FEE_PAYMENTS_KEY, []).filter((p) => childIds.has(p.studentId)));
        setChildren(DEMO_CHILDREN);
        setPayOnline(true);
        return;
      }

      fetch("/api/square/pay")
        .then((r) => (r.ok ? r.json() : { enabled: false }))
        .then((o: { enabled?: boolean }) => setPayOnline(o.enabled === true))
        .catch(() => {});

      // RLS already limits both tables to this parent's own children, so
      // neither query needs a filter of its own.
      // Their own children — for a teacher or admin in parent mode, not the
      // school's.
      const ids = await myChildIds(supabase);
      const { data: studentRows } = await supabase
        .from("students")
        .select("id, full_name")
        .in("id", ids)
        .order("full_name");
      setChildren((studentRows ?? []).map((s) => ({ id: s.id, name: s.full_name, halaqa: "" })));

      const { data } = await supabase
        .from("fees")
        .select("id, student_id, description, amount_due, amount_paid, due_date, term")
        .in("student_id", ids)
        .order("due_date");
      setFees(
        (data ?? []).map((f) => ({
          id: f.id,
          studentId: f.student_id,
          description: f.description,
          amountDue: Number(f.amount_due),
          amountPaid: Number(f.amount_paid),
          dueDate: f.due_date,
          term: f.term,
        }))
      );

      // The payments behind each charge. Where the history isn't switched on
      // yet, the charges still show; only the lines under them are left off.
      const { data: lines, error: linesError } = await supabase
        .from("fee_payments")
        .select(FEE_PAYMENT_COLUMNS)
        .in("student_id", ids)
        .order("received_on", { ascending: false })
        .order("created_at", { ascending: false });
      if (linesError) {
        if (ledgerMissing(linesError)) setLedgerOn(false);
      } else {
        setPayments((lines ?? []).map(paymentFromRow));
      }
    };
    load().finally(() => setReady(true));
  }, [reloadKey]);

  // Back from Square's page: bring in what was just paid, so the balance is right at once.
  useEffect(() => {
    if (typeof window === "undefined" || !window.location.search.includes("paid=1")) return;
    window.history.replaceState(null, "", window.location.pathname);
    fetch("/api/square/pay/refresh", { method: "POST" })
      .then((r) => (r.ok ? r.json() : { paid: 0 }))
      .then((o: { paid?: number }) => {
        setReloadKey((k) => k + 1);
        if ((o.paid ?? 0) > 0) toast.success(tr("Thank you. Your payment is recorded."));
        else toast.success(tr("Thank you. If you finished paying, it will show here in a moment."));
      })
      .catch(() => toast.success(tr("Thank you. If you finished paying, it will show here in a moment.")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The sample portal's Square page: the payment lands on the charge like a real one.
  const payDemo = (fee: DemoFee, amount: number) => {
    const o = readDemoStore<Record<string, FeeOverride>>(DEMO_FEE_OVERRIDES_KEY, {});
    o[fee.id] = { ...o[fee.id], amountPaid: Math.round((fee.amountPaid + amount) * 100) / 100 };
    writeDemoStore(DEMO_FEE_OVERRIDES_KEY, o);
    const ledger = readDemoStore<FeePayment[]>(DEMO_FEE_PAYMENTS_KEY, []);
    const receiptNo = ledger.reduce((m, p) => Math.max(m, p.receiptNo ?? 1000), 1000) + 1;
    writeDemoStore(DEMO_FEE_PAYMENTS_KEY, [
      { id: `local-pay-${Date.now()}`, receiptNo, feeId: fee.id, studentId: fee.studentId, amount, method: "credit", receivedOn: todayIso(), reference: "Square (sample)", note: "Paid online by a parent", createdAt: new Date().toISOString() },
      ...ledger,
    ]);
    setPayFor(null);
    setReloadKey((k) => k + 1);
    toast.success(tr("Thank you. Your payment is recorded."));
  };

  const childName = (id: string) => children.find((s) => s.id === id)?.name ?? t("common.yourChild");

  const showReceipt = (p: FeePayment, fee: DemoFee) => {
    const ok = openReceipt({ tr, schoolName: branding.name, payment: p, student: childName(fee.studentId), description: fee.description, balance: fee.amountDue - fee.amountPaid });
    if (!ok) toast.error(tr("Your browser blocked the receipt window. Allow pop-ups for this site and try again."));
  };

  const printFamily = () => {
    const kids = children.map((c) => ({ id: c.id, name: c.name }));
    const ok = printStatement({ tr, schoolName: branding.name, family: kids.map((k) => k.name).join(", "), statement: buildStatement(fees, payments, kids), ledgerOn });
    if (!ok) toast.error(tr("Your browser blocked the receipt window. Allow pop-ups for this site and try again."));
  };

  const billed = fees.reduce((sum, f) => sum + f.amountDue, 0);
  const paid = fees.reduce((sum, f) => sum + f.amountPaid, 0);
  // Seen from this month: unpaid from earlier months, this month's, and both.
  const month = monthOf(todayIso());
  const balance = balanceFor(fees, month);
  const outstanding = balance.outstanding;
  const perChild = balancesByStudent(fees, month);

  return (
    <div className="max-w-5xl mx-auto pb-20 space-y-4 pt-2">
      <PortalHero
        eyebrow={t("common.fees")}
        title={t("nav.payments")}
        meta={
          outstanding > 0
            ? [{ text: `${money(outstanding)} ${t("parent.payments.remainingBalance").toLowerCase()}`, tone: "amber" as const }]
            : [{ text: t("common.allPaidUp"), tone: "green" as const }]
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-section="balances">
        <StatTile value={money(balance.old)} label={t("parent.payments.outstandingBalance")} sub={t("parent.payments.fromEarlierMonths")} />
        <StatTile value={money(balance.monthBilled)} label={t("parent.payments.currentMonthFee")} sub={t("parent.payments.billedThisMonth")} />
        <StatTile value={money(balance.monthPaid)} label={t("parent.payments.amountPaid")} sub={t("parent.payments.paidThisMonth")} />
        <StatTile value={money(balance.outstanding)} label={t("parent.payments.remainingBalance")} sub={t("common.stillOwed")} />
      </div>
      <p className="text-[12px] text-ink-muted px-1" dir="auto">
        {money(paid)} {t("common.paid").toLowerCase()} · {money(billed)} {t("common.billed").toLowerCase()} · {countLabel("{count} charge|{count} charges", fees.length, `${fees.length} ${t("common.charges")}`)}
        {balance.upcoming > 0 && ` · ${money(balance.upcoming)} ${t("parent.payments.notDueYet")}`}
      </p>

      {perChild.length > 1 && (
        <SectionCard title={t("parent.payments.byChild")}>
          <ul className="divide-y divide-surface-border -my-1" data-section="by-child">
            {perChild.map((b) => (
              <li key={b.studentId} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3">
                <p className="text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">{childName(b.studentId)}</p>
                <p className="text-[12px] text-ink-muted sm:text-end" dir="ltr">
                  {t("parent.payments.outstandingBalance")} {money(b.old)} · {t("parent.payments.currentMonthFee")} {money(b.monthBilled)} · {t("parent.payments.amountPaid")} {money(b.monthPaid)} ·{" "}
                  <span className={`font-semibold ${b.outstanding > 0 ? "text-red-800 dark:text-red-300" : "text-ink"}`}>
                    {t("parent.payments.remainingBalance")} {money(b.outstanding)}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      <SectionCard title={t("common.yourCharges")} note={countLabel("{count} total", fees.length, `${fees.length} ${t("common.total")}`)}>
        {!ready ? (
          <LoadingNote />
        ) : fees.length === 0 ? (
          <EmptyNote>{t("common.nothingBilledYet")}</EmptyNote>
        ) : (
          <>
          <div className="mb-2 flex justify-end">
            <button type="button" onClick={printFamily} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-lg border border-surface-border bg-surface-card hover:bg-surface-bg-warm">
              {tr("Print family statement")}
            </button>
          </div>
          <ul className="divide-y divide-surface-border -my-1">
            {fees.map((f) => {
              const status = feeStatus(f);
              return (
                <li key={f.id} className="py-3">
                  <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">{f.description}</p>
                    <p className="text-[11px] text-ink-muted [overflow-wrap:anywhere]">
                      {childName(f.studentId)} · {t("common.due").toLowerCase()} {formatDay(f.dueDate, language)}
                    </p>
                  </div>
                  <div className="text-end flex-shrink-0">
                    <p className="text-[13px] font-semibold text-ink" dir="ltr">
                      {money(f.amountPaid)} <span className="text-ink-muted font-normal">/ {money(f.amountDue)}</span>
                    </p>
                    <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full mt-0.5 ${FEE_STATUS_STYLES[status]}`}>
                      {t(`common.${status}`)}
                    </span>
                    {payOnline && f.amountDue - f.amountPaid > 0.004 && (
                      <div className="mt-1.5">
                        <button type="button" onClick={() => setPayFor(f)} className="text-[12.5px] font-semibold px-3.5 py-1.5 rounded-lg gradient-emerald text-white active:scale-95 transition">
                          {tr("Pay now")}
                        </button>
                      </div>
                    )}
                  </div>
                  </div>
                  {ledgerOn && (() => {
                    const lines = payments.filter((p) => p.feeId === f.id && p.amount > 0);
                    const logged = payments.filter((p) => p.feeId === f.id).reduce((t2, p) => t2 + p.amount, 0);
                    const earlier = Math.round((f.amountPaid - logged) * 100) / 100;
                    if (lines.length === 0 && earlier <= 0.004) return null;
                    return (
                      <ul className="mt-2 rounded-xl bg-surface-bg-warm px-3 py-1 divide-y divide-surface-border">
                        {lines.map((p) => (
                          <li key={p.id} className="flex items-center gap-2 py-2 text-[12px]">
                            <span className="min-w-0 flex-1 text-ink-muted [overflow-wrap:anywhere]">
                              <span className="font-semibold text-ink" dir="ltr">{money(p.amount)}</span> · {methodLabel(p.method)} · {formatDay(p.receivedOn, language)}
                              {p.receiptNo ? ` · ${tr("Receipt no.")} ${p.receiptNo}` : ""}
                            </span>
                            <button type="button" onClick={() => showReceipt(p, f)} className="flex-shrink-0 text-[12px] font-semibold px-2.5 py-1 rounded-lg border border-surface-border bg-surface-card hover:bg-surface-bg-warm">
                              {tr("Receipt")}
                            </button>
                          </li>
                        ))}
                        {earlier > 0.004 && (
                          <li className="py-2 text-[12px] text-ink-muted">{tr("{amount} paid earlier, before payments were listed here.", { amount: money(earlier) })}</li>
                        )}
                      </ul>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
          </>
        )}
      </SectionCard>

      <p className="text-[11px] text-ink-muted px-1">{t("parent.payments.footerNote")}</p>

      {payFor && <PayNowModal fee={payFor} childName={childName(payFor.studentId)} demo={children === DEMO_CHILDREN} onClose={() => setPayFor(null)} onDemoPaid={payDemo} />}
    </div>
  );
}
