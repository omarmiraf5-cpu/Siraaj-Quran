"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { initials, money, type DemoFee, type DemoStudent } from "@/data/demo";
import { SectionCard, StatTile, EmptyNote, LoadingNote } from "@/components/portal-ui";
import { MonthBar } from "@/components/financeUi";
import { demoSalaryPayments } from "@/components/SalariesPanel";
import { demoExpenses } from "@/components/ExpensesPanel";
import { financeProblem, monthLabel, monthOf, sum, todayIso } from "@/lib/finance";
import { balanceFor, balancesByStudent } from "@/lib/balances";
import { useLanguage } from "@/components/LanguageProvider";
import { phrase } from "@/lib/i18n/phrases";

// The office's money on one page: fees, salaries and expenses — for a month
// and in all — and what families owe: the outstanding balance, the month's fee,
// and the remaining balance, school-wide and student by student.

// Whole dollars show without cents, like the school's own sheet.
const m = (n: number) => (Number.isInteger(n) ? `$${n.toLocaleString("en-US")}` : money(n));
const fig = "py-2 px-0.5 sm:px-2 text-end tabular-nums whitespace-nowrap text-[11px] sm:text-[13px]";

interface Dated {
  amount: number;
  /** The month it belongs to, YYYY-MM-01. */
  month: string;
}

export function FinanceOverview({
  isDemo,
  fees,
  students,
  feesReady,
}: {
  isDemo: boolean;
  fees: DemoFee[];
  students: DemoStudent[];
  feesReady: boolean;
}) {
  const { tr } = useLanguage();
  const supabase = createClient();
  const thisMonth = monthOf(todayIso());
  const [month, setMonth] = useState(thisMonth);
  const [salaries, setSalaries] = useState<Dated[]>([]);
  const [expenses, setExpenses] = useState<Dated[]>([]);
  const [ready, setReady] = useState(false);
  // Why salaries or expenses couldn't be counted, if they couldn't.
  const [problem, setProblem] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const load = async () => {
      if (isDemo) {
        setSalaries(demoSalaryPayments(thisMonth).map((p) => ({ amount: p.amount, month: p.payMonth })));
        setExpenses(demoExpenses(thisMonth).map((e) => ({ amount: e.amount, month: monthOf(e.spentOn) })));
        return;
      }
      const [pay, spent] = await Promise.all([
        supabase.from("salary_payments").select("amount, pay_month"),
        supabase.from("expenses").select("amount, spent_on"),
      ]);
      if (pay.error) setProblem(financeProblem(pay.error, "Salaries"));
      else if (spent.error) setProblem(financeProblem(spent.error, "Expenses"));
      setSalaries((pay.data ?? []).map((p) => ({ amount: Number(p.amount), month: monthOf(p.pay_month as string) })));
      setExpenses((spent.data ?? []).map((e) => ({ amount: Number(e.amount), month: monthOf(e.spent_on as string) })));
    };
    load().finally(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemo]);

  const inMonth = (xs: Dated[]) => sum(xs.filter((x) => x.month === month).map((x) => x.amount));
  const school = balanceFor(fees, month);
  const salariesMonth = inMonth(salaries);
  const expensesMonth = inMonth(expenses);
  const netMonth = school.monthPaid - salariesMonth - expensesMonth;

  const collected = sum(fees.map((f) => Math.min(f.amountPaid, f.amountDue)));
  const salariesAll = sum(salaries.map((x) => x.amount));
  const expensesAll = sum(expenses.map((x) => x.amount));
  const netAll = collected - salariesAll - expensesAll;

  const name = (id: string) => students.find((s) => s.id === id)?.name ?? phrase("Unknown student");
  const rows = balancesByStudent(fees, month).filter((r) => r.outstanding > 0 || r.monthBilled > 0);
  const owing = rows.filter((r) => r.outstanding > 0);
  const shown = showAll ? rows : owing;

  if (!ready || !feesReady) return <LoadingNote />;

  const signed = (n: number) => (n < 0 ? `−${money(-n)}` : money(n));

  return (
    <div className="space-y-4">
      <MonthBar month={month} onChange={setMonth} thisMonth={thisMonth} />

      {problem && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-950/25 dark:border-amber-800/40 p-4 text-[13px] text-amber-800 dark:text-amber-300">
          {problem}
        </div>
      )}

      <SectionCard title={tr("{month} totals", { month: monthLabel(month) })} note={tr("money in and out")}>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3" data-section="month-totals">
          <StatTile value={money(school.monthPaid)} label={tr("Fees")} sub={tr("paid of {amount} billed", { amount: money(school.monthBilled) })} />
          <StatTile value={money(salariesMonth)} label={tr("Salaries")} sub={tr("paid to staff")} />
          <StatTile value={money(expensesMonth)} label={tr("Expenses")} sub={tr("spent")} />
          <StatTile value={signed(netMonth)} label={tr("Left over")} sub={tr("fees − salaries − expenses")} />
        </div>
      </SectionCard>

      <SectionCard title={tr("All-time totals")} note={tr("since records began")}>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3" data-section="all-totals">
          <StatTile value={money(collected)} label={tr("Fees collected")} sub={tr("of {amount} billed", { amount: money(sum(fees.map((f) => f.amountDue))) })} />
          <StatTile value={money(salariesAll)} label={tr("Salaries")} sub={tr("{count} payments", { count: salaries.length })} />
          <StatTile value={money(expensesAll)} label={tr("Expenses")} sub={tr("{count} records", { count: expenses.length })} />
          <StatTile value={signed(netAll)} label={tr("Balance")} sub={tr("collected − paid out")} />
        </div>
      </SectionCard>

      <SectionCard title={tr("Fee balances")} note={tr("as of {month}", { month: monthLabel(month) })}>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3" data-section="balances">
          <StatTile value={money(school.old)} label={tr("Outstanding balance")} sub={tr("unpaid from before {month}", { month: monthLabel(month) })} />
          <StatTile value={money(school.monthBilled)} label={tr("Current month fee")} sub={tr("billed for {month}", { month: monthLabel(month) })} />
          <StatTile value={money(school.monthPaid)} label={tr("Amount paid")} sub={tr("paid toward {month}", { month: monthLabel(month) })} />
          <StatTile value={money(school.outstanding)} label={tr("Remaining balance")} sub={tr("still owed")} />
        </div>
        {school.upcoming > 0 && (
          <p className="mt-3 text-[12px] text-ink-muted">
            {tr("{amount} more is billed for after {month} and isn't due yet.", { amount: money(school.upcoming), month: monthLabel(month) })}
          </p>
        )}
      </SectionCard>

      <SectionCard
        title={tr("Balance by student")}
        note={tr("{count} owing", { count: owing.length })}
      >
        {rows.length === 0 ? (
          <EmptyNote>{tr("No fees billed up to {month}.", { month: monthLabel(month) })}</EmptyNote>
        ) : (
          <>
            {shown.length === 0 ? (
              <EmptyNote>{tr("Every student is paid up.")}</EmptyNote>
            ) : (
              <div className="overflow-x-auto -mx-1 px-1">
                <table className="w-full table-fixed border-collapse text-[13px]" data-section="by-student">
                  <colgroup>
                    <col className="w-[20%] min-[385px]:w-[23%]" />
                    <col className="w-[20%] min-[385px]:w-[19.25%]" />
                    <col className="w-[20%] min-[385px]:w-[19.25%]" />
                    <col className="w-[20%] min-[385px]:w-[19.25%]" />
                    <col className="w-[20%] min-[385px]:w-[19.25%]" />
                  </colgroup>
                  <thead>
                    <tr className="text-[8px] min-[385px]:text-[9px] min-[400px]:text-[10.5px] sm:text-[11.5px] tracking-tight sm:tracking-normal leading-tight text-ink-muted">
                      <th className="text-start font-bold py-2 px-0.5 sm:px-2 [overflow-wrap:anywhere]">{tr("Student's name")}</th>
                      <th className="text-end font-bold py-2 px-0.5 sm:px-2 [overflow-wrap:anywhere]">{tr("Outstanding balance")}</th>
                      <th className="text-end font-bold py-2 px-0.5 sm:px-2 [overflow-wrap:anywhere]">{tr("Current month fee")}</th>
                      <th className="text-end font-bold py-2 px-0.5 sm:px-2 [overflow-wrap:anywhere]">{tr("Amount paid")}</th>
                      <th className="text-end font-bold py-2 px-0.5 sm:px-2 [overflow-wrap:anywhere]">{tr("Remaining balance")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-border">
                    {shown.map((r) => (
                      <tr key={r.studentId}>
                        <td className="py-2 px-1 sm:px-2">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="hidden xl:flex w-7 h-7 rounded-lg bg-brand-navy/10 text-brand-navy dark:text-brand-gold items-center justify-center font-bold text-[10px] flex-shrink-0">
                              {initials(name(r.studentId))}
                            </span>
                            <span className="font-semibold text-ink text-[10px] min-[400px]:text-[11.5px] sm:text-[13px] [overflow-wrap:anywhere]">{name(r.studentId)}</span>
                          </span>
                        </td>
                        <td className={`${fig} text-ink-body`} dir="ltr">{m(r.old)}</td>
                        <td className={`${fig} text-ink-body`} dir="ltr">{m(r.monthBilled)}</td>
                        <td className={`${fig} text-ink-body`} dir="ltr">{m(r.monthPaid)}</td>
                        <td className={`${fig} font-semibold ${r.outstanding > 0 ? "text-red-800 dark:text-red-300" : "text-ink"}`} dir="ltr">
                          {m(r.outstanding)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > owing.length && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="mt-3 text-[12px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                {showAll ? tr("Show only students who owe") : tr("Show paid-up students too ({n})", { n: rows.length - owing.length })}
              </button>
            )}
          </>
        )}
        <p className="mt-3 text-[11px] text-ink-muted">
          {tr("A charge counts in the month it's due. Anything still unpaid from earlier months is the outstanding balance.")}
        </p>
      </SectionCard>
    </div>
  );
}
