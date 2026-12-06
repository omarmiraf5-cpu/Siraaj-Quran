"use client";

import { useEffect, useState } from "react";
import {
  DEMO_STUDENTS,
  DEMO_CHILDREN,
  DEMO_FEES,
  DEMO_CREATED_FEES_KEY,
  DEMO_FEE_OVERRIDES_KEY,
  DEMO_CREATED_STUDENTS_KEY,
  DEMO_STUDENT_OVERRIDES_KEY,
  allFees,
  allStudents,
  feeStatus,
  money,
  FEE_STATUS_LABELS,
  FEE_STATUS_STYLES,
  type DemoFee,
  type FeeOverride,
  type DemoStudent,
  type StudentOverride,
} from "@/data/demo";
import { PortalHero } from "@/components/PortalHero";
import { SectionCard, StatTile, EmptyNote, LoadingNote, RowChevron, OPEN_ROW, Avatar } from "@/components/portal-ui";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";
import { createClient } from "@/lib/supabase/client";
import { sessionUser } from "@/lib/supabase/sessionUser";
import { SalariesPanel } from "@/components/SalariesPanel";
import { ExpensesPanel } from "@/components/ExpensesPanel";
import { FinanceOverview } from "@/components/FinanceOverview";
import { PaymentsSheet } from "@/components/PaymentsSheet";
import { balanceFor } from "@/lib/balances";
import { monthOf, todayIso } from "@/lib/finance";
import { useLanguage } from "@/components/LanguageProvider";
import { SegmentedControl } from "@/components/SegmentedControl";
import { phrase } from "@/lib/i18n/phrases";
import { useToast } from "@/components/Toast";
import { readCache, patchCache } from "@/lib/pageCache";
import { TakingsPanel } from "@/components/TakingsPanel";
import { FeeReminders } from "@/components/FeeReminders";
import { SquareInbox, type SquareRow } from "@/components/SquareInbox";
import { buildStatement, printStatement } from "@/lib/statement";
import { applyVocabulary } from "@/lib/i18n/vocabulary";
import { useSchoolBranding } from "@/hooks/useSchoolBranding";
import {
  PAY_METHODS,
  FEE_PAYMENT_COLUMNS,
  DEMO_FEE_PAYMENTS_KEY,
  ledgerMissing,
  methodLabel,
  methodTakesReference,
  paymentFromRow,
  openReceipt,
  type FeePayment,
  type PayMethod,
} from "@/lib/feePayments";

type Tab = "overview" | "fees" | "takings" | "salaries" | "expenses";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "overview", get label() { return phrase("Overview"); } },
  { id: "fees", get label() { return phrase("Fees"); } },
  { id: "takings", get label() { return phrase("Takings"); } },
  { id: "salaries", get label() { return phrase("Salaries"); } },
  { id: "expenses", get label() { return phrase("Expenses"); } },
];
const TAB_KEY = "payments_tab";

const SNAPSHOT_KEY = "admin-payments";
interface PaymentsSnapshot {
  fees: DemoFee[];
  students: DemoStudent[];
  schoolId: string | null;
  userId: string | null;
}

export default function AdminPaymentsPage() {
  const { tr, orgKind } = useLanguage();
  const toast = useToast();
  const supabase = createClient();
  // Last visit's fees, shown at once while they're read again.
  const seen = readCache<Partial<PaymentsSnapshot>>(SNAPSHOT_KEY);
  const [isDemo, setIsDemo] = useState(false);
  const [ready, setReady] = useState(Boolean(seen?.fees && seen.students));
  const [schoolId, setSchoolId] = useState<string | null>(seen?.schoolId ?? null);
  const [userId, setUserId] = useState<string | null>(seen?.userId ?? null);
  // The tab the office was last on, on this device.
  const [tab, setTab] = useState<Tab>("overview");
  useEffect(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY);
      if (saved === "fees" || saved === "takings" || saved === "salaries" || saved === "expenses") setTab(saved);
    } catch {
      /* private mode */
    }
  }, []);
  const chooseTab = (next: Tab) => {
    setTab(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      /* private mode */
    }
  };

  const [fees, setFees] = useState<DemoFee[]>(seen?.fees ?? []);
  const [students, setStudents] = useState<DemoStudent[]>(seen?.students ?? []);
  const [created, setCreated] = useState<DemoFee[]>([]);
  const [overrides, setOverrides] = useState<Record<string, FeeOverride>>({});

  const [showForm, setShowForm] = useState(false);
  const [newStudent, setNewStudent] = useState("");
  const [newDescription, setNewDescription] = useState("Term 1 tuition");
  // The suggested description says "program fees" in a youth center.
  useEffect(() => {
    setNewDescription((d) => (d === "Term 1 tuition" || d === "Term 1 program fees" ? applyVocabulary("Term 1 tuition", orgKind) : d));
  }, [orgKind]);
  const [newAmount, setNewAmount] = useState("");
  const [newDueDate, setNewDueDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [openId, setOpenId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [takeBack, setTakeBack] = useState("");
  const branding = useSchoolBranding();
  // The history of payments behind the fees' running totals.
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [ledgerOn, setLedgerOn] = useState(true);
  const [payMethod, setPayMethod] = useState<PayMethod>("debit");
  const [payDate, setPayDate] = useState(todayIso());
  const [payRef, setPayRef] = useState("");
  // Madrasa payments from the card machine, once Square is connected.
  const [squareRows, setSquareRows] = useState<SquareRow[]>([]);
  const [squareOn, setSquareOn] = useState(false);
  const [fixing, setFixing] = useState(false);
  // A school of a few hundred has a few hundred charges a term: the list is
  // searched and narrowed rather than scrolled.
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"all" | "unpaid" | "partial" | "paid">("all");

  const loadRealStudents = async (): Promise<DemoStudent[]> => {
    const { data } = await supabase
      .from("students")
      .select("id, full_name, active")
      .order("full_name");
    return (data ?? []).map((s) => ({ id: s.id, name: s.full_name, halaqa: "", active: s.active }));
  };

  const loadRealFees = async () => {
    const { data } = await supabase
      .from("fees")
      .select("id, student_id, description, amount_due, amount_paid, due_date, term")
      .order("due_date");
    const list = (data ?? []).map((f) => ({
      id: f.id,
      studentId: f.student_id,
      description: f.description,
      amountDue: Number(f.amount_due),
      amountPaid: Number(f.amount_paid),
      dueDate: f.due_date,
      term: f.term,
    }));
    setFees(list);
    patchCache<PaymentsSnapshot>(SNAPSHOT_KEY, { fees: list });
  };

  const loadRealPayments = async () => {
    const { data, error } = await supabase
      .from("fee_payments")
      .select(FEE_PAYMENT_COLUMNS)
      .order("received_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(3000);
    if (error) {
      // Just "the table isn't there yet": payments still work, without history.
      if (ledgerMissing(error)) setLedgerOn(false);
      return;
    }
    setLedgerOn(true);
    setPayments((data ?? []).map(paymentFromRow));
  };

  // Demo: the history lives on this device, like the rest of the demo data.
  const addDemoPayment = (list: FeePayment[], line: Omit<FeePayment, "id" | "receiptNo" | "createdAt">): FeePayment[] => {
    const receiptNo = list.reduce((m, p) => Math.max(m, p.receiptNo ?? 1000), 1000) + 1;
    const next = [{ ...line, id: `local-pay-${Date.now()}-${list.length}`, receiptNo, createdAt: new Date().toISOString() }, ...list];
    writeDemoStore(DEMO_FEE_PAYMENTS_KEY, next);
    return next;
  };

  useEffect(() => {
    const load = async () => {
      const user = await sessionUser(supabase);

      if (!user) {
        setIsDemo(true);
        const c = readDemoStore<DemoFee[]>(DEMO_CREATED_FEES_KEY, []);
        const o = readDemoStore<Record<string, FeeOverride>>(DEMO_FEE_OVERRIDES_KEY, {});
        setCreated(c);
        setOverrides(o);
        setFees(allFees(c, o));
        setPayments(readDemoStore<FeePayment[]>(DEMO_FEE_PAYMENTS_KEY, []));
        setStudents(
          allStudents(
            readDemoStore(DEMO_CREATED_STUDENTS_KEY, []),
            readDemoStore<Record<string, StudentOverride>>(DEMO_STUDENT_OVERRIDES_KEY, {})
          )
        );
        return;
      }

      setUserId(user.id);
      patchCache<PaymentsSnapshot>(SNAPSHOT_KEY, { userId: user.id });
      const { data: profile } = await supabase
        .from("profiles")
        .select("school_id")
        .eq("id", user.id)
        .single();
      setSchoolId(profile?.school_id ?? null);
      patchCache<PaymentsSnapshot>(SNAPSHOT_KEY, { schoolId: profile?.school_id ?? null });
      await Promise.all([
        loadRealFees(),
        loadRealPayments(),
        loadRealStudents().then((list) => {
          setStudents(list);
          patchCache<PaymentsSnapshot>(SNAPSHOT_KEY, { students: list });
        }),
      ]);
    };
    load().finally(() => setReady(true));
  }, []);

  const addFee = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(newAmount);
    if (!newStudent || !newDescription.trim() || !amount || !newDueDate) return;
    setFormError(null);

    if (isDemo) {
      const fee: DemoFee = {
        id: `local-fee-${Date.now()}`,
        studentId: newStudent,
        description: newDescription.trim(),
        amountDue: amount,
        amountPaid: 0,
        dueDate: newDueDate,
        term: 1,
      };
      const next = [...created, fee];
      setCreated(next);
      writeDemoStore(DEMO_CREATED_FEES_KEY, next);
      setFees(allFees(next, overrides));
      resetForm();
      return;
    }

    setSaving(true);
    const { error } = await supabase.from("fees").insert({
      student_id: newStudent,
      school_id: schoolId,
      term: 1,
      description: newDescription.trim(),
      amount_due: amount,
      amount_paid: 0,
      due_date: newDueDate,
      status: "due",
    });
    setSaving(false);
    if (error) {
      setFormError(tr(error.message));
      return;
    }
    await loadRealFees();
    resetForm();
    toast.success(tr("Fee recorded."));
  };

  const resetForm = () => {
    setNewStudent("");
    setNewDescription(applyVocabulary("Term 1 tuition", orgKind));
    setNewAmount("");
    setNewDueDate("");
    setShowForm(false);
  };

  // A payment is entered as "how much came in now", not as a new running
  // total — that's how it arrives at the desk, and it keeps a part payment
  // from being mistyped as a smaller total than what's already been paid.
  const recordPayment = async (fee: DemoFee) => {
    const amount = Number(payAmount);
    // More than is owed is refused, not quietly cut down: the desk has
    // either mistyped or taken too much, and either way should know.
    if (!amount || amount < 0 || amount > fee.amountDue - fee.amountPaid || paying) return;
    const amountPaid = Math.round((fee.amountPaid + amount) * 100) / 100;
    const reference = methodTakesReference(payMethod) && payRef.trim() ? payRef.trim() : null;
    setPayError(null);

    if (isDemo) {
      const next = { ...overrides, [fee.id]: { ...overrides[fee.id], amountPaid } };
      setOverrides(next);
      writeDemoStore(DEMO_FEE_OVERRIDES_KEY, next);
      setFees(allFees(created, next));
      setPayments(addDemoPayment(payments, { feeId: fee.id, studentId: fee.studentId, amount, method: payMethod, receivedOn: payDate, reference, note: null }));
      setPayAmount("");
      setPayRef("");
      toast.success(tr("Payment of {amount} recorded for {name}.", { amount: money(amount), name: studentName(fee.studentId) }));
      return;
    }

    setPaying(true);
    try {
      const res = await fetch(`/api/admin/fees/${fee.id}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, method: payMethod, received_on: payDate, reference: reference ?? undefined }),
      });
      if (!res.ok) {
        const out = (await res.json().catch(() => ({}))) as { error?: string };
        throw Object.assign(new Error(out.error ?? ""), { fromServer: res.status < 500 && Boolean(out.error) });
      }
      await Promise.all([loadRealFees(), loadRealPayments()]);
      // Stays open, so the new line and its receipt are right there.
      setPayAmount("");
      setPayRef("");
      setPayDate(todayIso());
      toast.success(tr("Payment of {amount} recorded for {name}.", { amount: money(amount), name: studentName(fee.studentId) }));
    } catch (e) {
      // The form stays open with the amount still in it, ready to retry.
      const message =
        e instanceof Error && (e as Error & { fromServer?: boolean }).fromServer
          ? tr(e.message)
          : navigator.onLine
            ? tr("The payment wasn't saved. Please try again.")
            : tr("You're offline. The payment wasn't saved — try again when you have signal.");
      setPayError(message);
      toast.error(message);
    } finally {
      setPaying(false);
    }
  };

  // One statement for the whole family: the parents' other children too.
  const printFamily = async (studentId: string) => {
    let kids = [{ id: studentId, name: studentName(studentId) }];
    let family = studentName(studentId);
    if (isDemo) {
      if (DEMO_CHILDREN.some((c) => c.id === studentId)) {
        kids = DEMO_CHILDREN.map((c) => ({ id: c.id, name: studentName(c.id) }));
        family = kids.map((k) => k.name).join(", ");
      }
    } else {
      try {
        const { data: links } = await supabase.from("parent_students").select("parent_id").eq("student_id", studentId);
        const parentIds = [...new Set((links ?? []).map((l) => l.parent_id as string))];
        if (parentIds.length) {
          const [{ data: siblings }, { data: parents }] = await Promise.all([
            supabase.from("parent_students").select("student_id").in("parent_id", parentIds),
            supabase.from("profiles").select("full_name").in("id", parentIds),
          ]);
          const ids = [...new Set((siblings ?? []).map((r) => r.student_id as string))];
          if (ids.length) kids = ids.map((id) => ({ id, name: studentName(id) }));
          const names = (parents ?? []).map((r) => r.full_name as string).filter(Boolean);
          if (names.length) family = names.join(" & ");
        }
      } catch {
        // No family link to read: the one child's statement still prints.
      }
    }
    const ok = printStatement({ tr, schoolName: branding.name, family, statement: buildStatement(fees, payments, kids), ledgerOn });
    if (!ok) toast.error(tr("Your browser blocked the receipt window. Allow pop-ups for this site and try again."));
  };

  // The sample portal's version of matching a card payment to a fee.
  const applyDemoCardPayment = (fee: DemoFee, amount: number, method: PayMethod, reference: string, receivedOn: string) => {
    const amountPaid = Math.round((fee.amountPaid + amount) * 100) / 100;
    const next = { ...overrides, [fee.id]: { ...overrides[fee.id], amountPaid } };
    setOverrides(next);
    writeDemoStore(DEMO_FEE_OVERRIDES_KEY, next);
    setFees(allFees(created, next));
    setPayments(addDemoPayment(payments, { feeId: fee.id, studentId: fee.studentId, amount, method, receivedOn, reference, note: "Square" }));
  };

  const showReceipt = (p: FeePayment, fee: DemoFee) => {
    const ok = openReceipt({ tr, schoolName: branding.name, payment: p, student: studentName(fee.studentId), description: fee.description, balance: fee.amountDue - fee.amountPaid });
    if (!ok) toast.error(tr("Your browser blocked the receipt window. Allow pop-ups for this site and try again."));
  };

  // Putting right a mistake. A payment is a running total on its fee, so taking
  // one back means taking that amount off the total; deleting a fee takes the
  // payments recorded on it too. Both are asked about first, and the office's
  // audit log records them.
  const takeBackPayment = async (fee: DemoFee) => {
    const amount = Number(takeBack);
    if (!(amount > 0) || amount > fee.amountPaid || fixing) return;
    if (!window.confirm(tr("Take {amount} back off {name}'s \"{description}\"? It will show as {left} paid.", { amount: money(amount), name: studentName(fee.studentId), description: fee.description, left: money(Math.round((fee.amountPaid - amount) * 100) / 100) }))) return;
    setFixing(true);
    setPayError(null);
    try {
      if (isDemo) {
        const amountPaid = Math.round((fee.amountPaid - amount) * 100) / 100;
        const next = { ...overrides, [fee.id]: { ...overrides[fee.id], amountPaid } };
        setOverrides(next);
        writeDemoStore(DEMO_FEE_OVERRIDES_KEY, next);
        setFees(allFees(created, next));
        setPayments(addDemoPayment(payments, { feeId: fee.id, studentId: fee.studentId, amount: -amount, method: "other", receivedOn: todayIso(), reference: null, note: "Taken back" }));
      } else {
        const res = await fetch(`/api/admin/fees/${fee.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ take_back: amount, received_on: todayIso() }) });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't take that back. Please try again.");
        await Promise.all([loadRealFees(), loadRealPayments()]);
      }
      setOpenId(null);
      setTakeBack("");
      toast.success(tr("{amount} taken back from {name}.", { amount: money(amount), name: studentName(fee.studentId) }));
    } catch (e) {
      const message = e instanceof Error ? tr(e.message) : tr("Couldn't take that back. Please try again.");
      setPayError(message);
      toast.error(message);
    } finally {
      setFixing(false);
    }
  };

  const deleteFee = async (fee: DemoFee) => {
    if (fixing) return;
    const ask = fee.amountPaid > 0
      ? tr("Delete the fee \"{description}\" for {name}? The {paid} paid on it goes too. This can't be undone.", { description: fee.description, name: studentName(fee.studentId), paid: money(fee.amountPaid) })
      : tr("Delete the fee \"{description}\" for {name}? This can't be undone.", { description: fee.description, name: studentName(fee.studentId) });
    if (!window.confirm(ask)) return;
    setFixing(true);
    setPayError(null);
    try {
      if (isDemo) {
        if (created.some((c) => c.id === fee.id)) {
          const next = created.filter((c) => c.id !== fee.id);
          setCreated(next);
          writeDemoStore(DEMO_CREATED_FEES_KEY, next);
          setFees(allFees(next, overrides));
        } else {
          const next = { ...overrides, [fee.id]: { ...overrides[fee.id], deleted: true } };
          setOverrides(next);
          writeDemoStore(DEMO_FEE_OVERRIDES_KEY, next);
          setFees(allFees(created, next));
        }
        const kept = payments.filter((p) => p.feeId !== fee.id);
        setPayments(kept);
        writeDemoStore(DEMO_FEE_PAYMENTS_KEY, kept);
      } else {
        const res = await fetch(`/api/admin/fees/${fee.id}`, { method: "DELETE" });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't delete that fee. Please try again.");
        await Promise.all([loadRealFees(), loadRealPayments()]);
      }
      setOpenId(null);
      toast.success(tr("Fee deleted."));
    } catch (e) {
      const message = e instanceof Error ? tr(e.message) : tr("Couldn't delete that fee. Please try again.");
      setPayError(message);
      toast.error(message);
    } finally {
      setFixing(false);
    }
  };

  const studentName = (id: string) => students.find((s) => s.id === id)?.name ?? phrase("Unknown student");

  const billed = fees.reduce((sum, f) => sum + f.amountDue, 0);
  const collected = fees.reduce((sum, f) => sum + f.amountPaid, 0);
  const outstanding = billed - collected;
  const unpaidCount = fees.filter((f) => feeStatus(f) !== "paid").length;

  const counts = {
    all: fees.length,
    unpaid: fees.filter((f) => feeStatus(f) === "due").length,
    partial: fees.filter((f) => feeStatus(f) === "partial").length,
    paid: fees.filter((f) => feeStatus(f) === "paid").length,
  };
  const needle = query.trim().toLocaleLowerCase();
  const sorted = fees
    .filter((f) => show === "all" || feeStatus(f) === (show === "unpaid" ? "due" : show))
    .filter((f) => !needle || `${studentName(f.studentId)} ${f.description}`.toLocaleLowerCase().includes(needle))
    .sort((a, b) => {
    const rank = { due: 0, partial: 1, paid: 2 } as const;
    const byStatus = rank[feeStatus(a)] - rank[feeStatus(b)];
    return byStatus !== 0 ? byStatus : a.dueDate.localeCompare(b.dueDate);
  });


  // The charges now on screen (search and filter applied), as a spreadsheet.
  const exportCsv = () => {
    const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
      ["Student", "Charge", "Due date", "Amount due", "Amount paid", "Status"],
      ...sorted.map((f) => [studentName(f.studentId), f.description, f.dueDate, f.amountDue.toFixed(2), f.amountPaid.toFixed(2), feeStatus(f)]),
    ];
    const blob = new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `charges-${todayIso()}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="max-w-5xl mx-auto pb-20 space-y-4 pt-2">
      <PortalHero
        eyebrow={tr("Finance")}
        title={tr("Payments")}
        meta={
          tab === "fees"
            ? [{ text: tr("{amount} collected", { amount: money(collected) }), tone: "green" as const }, { text: tr("{amount} outstanding", { amount: money(outstanding) }), tone: "amber" as const }]
            : tab === "overview"
              ? [tr("{amount} outstanding", { amount: money(balanceFor(fees, monthOf(todayIso())).outstanding) }), tr("Fees, salaries and expenses together")]
              : [tab === "salaries" ? tr("What the school pays its staff") : tr("What the school spends")]
        }
        actions={
          tab === "fees" ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-semibold transition-all active:scale-95"
            >
              {showForm ? tr("Cancel") : tr("+ Record fee")}
            </button>
          ) : undefined
        }
      />

      <SegmentedControl
        role="tablist"
        label={tr("Payments")}
        value={tab}
        onChange={chooseTab}
        options={TABS.map((t) => ({ value: t.id, label: t.label }))}
      />

      {tab === "overview" && <FinanceOverview isDemo={isDemo} fees={fees} students={students} feesReady={ready} />}
      {tab === "takings" && ready && (
        <div className="space-y-4">
          <SquareInbox
            isDemo={isDemo}
            fees={fees}
            studentName={studentName}
            onDemoMatch={applyDemoCardPayment}
            onMatched={() => {
              void loadRealFees();
              void loadRealPayments();
            }}
            onLoaded={(rows, connected) => {
              setSquareRows(rows);
              setSquareOn(connected);
            }}
          />
          <TakingsPanel
            ledgerOn={ledgerOn}
            payments={payments}
            fees={fees}
            studentName={studentName}
            schoolName={branding.name}
            square={{ rows: squareRows, connected: squareOn }}
          />
        </div>
      )}
      {tab === "salaries" && ready && <SalariesPanel isDemo={isDemo} schoolId={schoolId} userId={userId} />}
      {tab === "expenses" && ready && <ExpensesPanel isDemo={isDemo} schoolId={schoolId} userId={userId} />}

      {tab === "fees" && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <StatTile value={money(billed)} label={tr("Billed")} sub={tr("{count} charges", { count: fees.length })} />
            <StatTile value={money(collected)} label={tr("Collected")} sub={tr("received to date")} />
            <StatTile value={money(outstanding)} label={tr("Remaining balance")} sub={tr("still owed")} />
            <StatTile value={unpaidCount} label={tr("Unpaid")} sub={tr("charge|charges", { count: unpaidCount })} />
          </div>

          {showForm && (
            <form onSubmit={addFee} className="card-quiet p-5 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-ink mb-2">{tr("Student *")}</label>
                <select
                  value={newStudent}
                  onChange={(e) => setNewStudent(e.target.value)}
                  className="w-full bg-surface-card border border-surface-border rounded-2xl px-4 py-3 text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                >
                  <option value="">{tr("Choose a student…")}</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-ink mb-2">{tr("Description *")}</label>
                <input
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder={tr("e.g. Term 1 tuition")}
                  className="w-full bg-surface-card border border-surface-border rounded-2xl px-4 py-3 text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-ink mb-2">{tr("Amount *")}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={newAmount}
                    onChange={(e) => setNewAmount(e.target.value)}
                    placeholder="300"
                    className="w-full bg-surface-card border border-surface-border rounded-2xl px-4 py-3 text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-ink mb-2">{tr("Due date *")}</label>
                  <input
                    type="date"
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="w-full bg-surface-card border border-surface-border rounded-2xl px-4 py-3 text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                  />
                </div>
              </div>
              {formError && <p className="text-sm text-status-error-text">{formError}</p>}
              <button
                type="submit"
                disabled={!newStudent || !newAmount || !newDueDate || saving}
                className="w-full gradient-emerald text-white font-semibold py-3 rounded-2xl disabled:opacity-40 hover:opacity-90 active:scale-95 transition-all"
              >
                {saving ? tr("Saving…") : tr("Record fee")}
              </button>
            </form>
          )}

          {ready && fees.length > 0 && <FeeReminders isDemo={isDemo} fees={fees} studentName={studentName} />}

          {ready && fees.length > 0 && (
            <SectionCard title={tr("Payments by student")} note={tr("Outstanding balance + current month fee − amount paid = remaining balance")}>
              <PaymentsSheet
                fees={fees}
                studentName={studentName}
                onPick={(name) => {
                  setQuery(name);
                  setShow("all");
                  document.getElementById("all-charges")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              />
            </SectionCard>
          )}

          <div id="all-charges" className="scroll-mt-4" />
          <SectionCard
            title={tr("All charges")}
            note={sorted.length === fees.length ? tr("{count} total", { count: fees.length }) : tr("{shown} of {count}", { shown: sorted.length, count: fees.length })}
          >
            {ready && fees.length > 0 && (
              <div className="flex flex-col sm:flex-row gap-2 mb-3">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr("Search by student or charge")}
                  aria-label={tr("Search by student or charge")}
                  className="flex-1 min-w-0 bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                />
                <button
                  type="button"
                  onClick={exportCsv}
                  disabled={sorted.length === 0}
                  className="flex-shrink-0 rounded-xl border border-surface-border bg-surface-card px-3 py-2 text-[13px] font-semibold text-ink hover:bg-surface-bg disabled:opacity-40"
                >
                  {tr("Export CSV")}
                </button>
                <div role="group" aria-label={tr("Show")} className="flex flex-wrap gap-1.5">
                  {(["all", "unpaid", "partial", "paid"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={show === k}
                      onClick={() => setShow(k)}
                      className={`flex-shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                        show === k
                          ? "border-brand-navy bg-brand-navy text-white"
                          : "border-surface-border text-ink-muted hover:text-ink"
                      }`}
                    >
                      {k === "all" ? tr("All") : FEE_STATUS_LABELS[k === "unpaid" ? "due" : k]}{" "}
                      <span className="tabular-nums opacity-75">{counts[k]}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!ready ? (
              <LoadingNote />
            ) : fees.length === 0 ? (
              <EmptyNote>{tr("No fees recorded yet.")}</EmptyNote>
            ) : sorted.length === 0 ? (
              <div className="py-2">
                <EmptyNote>{tr("No charges match.")}</EmptyNote>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setShow("all");
                  }}
                  className="text-[12px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  {tr("Clear search and filters")}
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-surface-border -my-1">
                {sorted.map((f) => {
                  const status = feeStatus(f);
                  const isOpen = openId === f.id;
                  const remaining = f.amountDue - f.amountPaid;
                  return (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenId(isOpen ? null : f.id);
                          setPayAmount("");
                          setTakeBack("");
                          setPayError(null);
                        }}
                        aria-expanded={isOpen}
                        className={`group w-full flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 py-3 text-start rounded-xl -mx-2 px-2 transition-colors ${isOpen ? OPEN_ROW : "hover:bg-surface-bg-warm"}`}
                      >
                        <Avatar name={studentName(f.studentId)} onDark={isOpen} />
                        <div className="flex-1 min-w-[7rem] sm:min-w-0">
                          <p className={`text-[13px] font-semibold [overflow-wrap:anywhere] ${isOpen ? "text-white" : "text-ink"}`}>{studentName(f.studentId)}</p>
                          <p className={`text-[11px] [overflow-wrap:anywhere] ${isOpen ? "text-white/75" : "text-ink-muted"}`}>
                            {tr("{description} · due {dueDate}", { description: f.description, dueDate: f.dueDate })}
                          </p>
                        </div>
                        <div className="text-end flex-shrink-0 ms-auto">
                          <p className={`text-[13px] font-semibold ${isOpen ? "text-white" : "text-ink"}`}>
                            {money(f.amountPaid)} <span className={`font-normal ${isOpen ? "text-white/75" : "text-ink-muted"}`}>/ {money(f.amountDue)}</span>
                          </p>
                          <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full mt-0.5 ${FEE_STATUS_STYLES[status]}`}>
                            {FEE_STATUS_LABELS[status]}
                          </span>
                        </div>
                        <RowChevron open={isOpen} />
                      </button>

                      {isOpen && (
                        <div className="mb-3 rounded-2xl border border-surface-border bg-surface-bg-warm p-4 space-y-3">
                          {status === "paid" ? (
                            <p className="text-[13px] text-ink-muted">
                              {tr("Paid in full. It was due on {dueDate}. Nothing outstanding.", { dueDate: f.dueDate })}
                            </p>
                          ) : (
                            <>
                              <p className="text-[13px] text-ink-muted">
                                {tr("{amount} still outstanding.", { amount: money(remaining) })}
                              </p>
                              <div>
                                <label className="block text-xs font-semibold text-ink mb-1.5">{tr("Payment received")}</label>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  max={remaining}
                                  value={payAmount}
                                  onChange={(e) => setPayAmount(e.target.value)}
                                  placeholder={String(remaining)}
                                  aria-invalid={Number(payAmount) > remaining}
                                  className="w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                                />
                                {Number(payAmount) > remaining && (
                                  <p className="text-[12px] text-status-error-text mt-1.5">
                                    {tr("That's more than the {amount} still owed.", { amount: money(remaining) })}
                                  </p>
                                )}
                              </div>
                              <div>
                                <span className="block text-xs font-semibold text-ink mb-1.5">{tr("Paid by")}</span>
                                <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr("Paid by")}>
                                  {PAY_METHODS.map((m) => (
                                    <button
                                      key={m}
                                      type="button"
                                      aria-pressed={payMethod === m}
                                      onClick={() => setPayMethod(m)}
                                      className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold border transition ${
                                        payMethod === m
                                          ? "bg-emerald-700 text-white border-emerald-700"
                                          : "bg-surface-card border-surface-border text-ink-muted hover:text-ink"
                                      }`}
                                    >
                                      {methodLabel(m)}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label htmlFor="pay-date" className="block text-xs font-semibold text-ink mb-1.5">{tr("Date received")}</label>
                                  <input
                                    id="pay-date"
                                    type="date"
                                    value={payDate}
                                    max={todayIso()}
                                    onChange={(e) => setPayDate(e.target.value || todayIso())}
                                    className="w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                                  />
                                </div>
                                {methodTakesReference(payMethod) && (
                                  <div>
                                    <label htmlFor="pay-ref" className="block text-xs font-semibold text-ink mb-1.5">
                                      {payMethod === "cheque" ? tr("Cheque number (optional)") : tr("Approval or reference no. (optional)")}
                                    </label>
                                    <input
                                      id="pay-ref"
                                      type="text"
                                      value={payRef}
                                      maxLength={80}
                                      onChange={(e) => setPayRef(e.target.value)}
                                      className="w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                                    />
                                  </div>
                                )}
                              </div>
                              {payError && <p className="text-[12px] text-status-error-text">{payError}</p>}
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => recordPayment(f)}
                                  disabled={!(Number(payAmount) > 0) || Number(payAmount) > remaining || paying}
                                  className="flex-1 gradient-emerald text-white text-sm font-semibold py-2.5 rounded-xl disabled:opacity-40 hover:opacity-90 active:scale-[.98] transition-all"
                                >
                                  {paying ? tr("Saving…") : tr("Record payment")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPayAmount(String(remaining))}
                                  className="text-[13px] font-semibold text-ink-muted hover:text-ink px-3 transition-colors"
                                >
                                  {tr("Paid in full")}
                                </button>
                              </div>
                            </>
                          )}

                          <div className="pt-3 border-t border-surface-border">
                            <button
                              type="button"
                              onClick={() => printFamily(f.studentId)}
                              className="text-[13px] font-semibold px-3.5 py-2 rounded-xl border border-surface-border bg-surface-card hover:bg-surface-bg-warm"
                            >
                              {tr("Print family statement")}
                            </button>
                          </div>

                          {/* The payments behind this fee's total, each with a receipt. */}
                          {ledgerOn && (() => {
                            const logged = payments.filter((p) => p.feeId === f.id);
                            const earlier = Math.round((f.amountPaid - logged.reduce((t, p) => t + p.amount, 0)) * 100) / 100;
                            if (logged.length === 0 && earlier <= 0.004) return null;
                            return (
                              <div className="pt-3 border-t border-surface-border">
                                <p className="text-xs font-semibold text-ink mb-1.5">{tr("Payments on this fee")}</p>
                                <ul className="divide-y divide-surface-border">
                                  {logged.map((p) => (
                                    <li key={p.id} className="py-2 flex items-center gap-2 text-[13px]">
                                      <div className="min-w-0 flex-1">
                                        <p className="font-semibold text-ink">
                                          <span dir="ltr" className={p.amount < 0 ? "text-red-700 dark:text-red-300" : ""}>{p.amount < 0 ? "−" : ""}{money(Math.abs(p.amount))}</span>
                                          <span className="font-normal text-ink-muted"> · {p.amount < 0 ? tr("Taken back") : methodLabel(p.method)}</span>
                                        </p>
                                        <p className="text-[11.5px] text-ink-muted [overflow-wrap:anywhere]">
                                          {p.receivedOn}{p.reference ? ` · ${p.reference}` : ""}{p.receiptNo ? ` · ${tr("Receipt no.")} ${p.receiptNo}` : ""}
                                        </p>
                                      </div>
                                      {p.amount > 0 && (
                                        <button type="button" onClick={() => showReceipt(p, f)} className="flex-shrink-0 text-[12.5px] font-semibold px-3 py-1.5 rounded-lg border border-surface-border bg-surface-card hover:bg-surface-bg-warm">
                                          {tr("Receipt")}
                                        </button>
                                      )}
                                    </li>
                                  ))}
                                  {earlier > 0.004 && (
                                    <li className="py-2 text-[12.5px] text-ink-muted">
                                      {tr("{amount} paid earlier, before payments were listed here.", { amount: money(earlier) })}
                                    </li>
                                  )}
                                </ul>
                              </div>
                            );
                          })()}

                          {/* For a charge or a payment entered by mistake. */}
                          <div className="pt-3 border-t border-surface-border space-y-3">
                            {f.amountPaid > 0 && (
                              <div>
                                <label className="block text-xs font-semibold text-ink mb-1.5">
                                  {tr("Entered a payment by mistake? Take it back")}
                                </label>
                                <p className="text-[12px] text-ink-muted mb-1.5">{tr("{amount} has been paid so far.", { amount: money(f.amountPaid) })}</p>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    max={f.amountPaid}
                                    value={takeBack}
                                    onChange={(e) => setTakeBack(e.target.value)}
                                    placeholder={tr("Amount to take back")}
                                    aria-label={tr("Amount to take back")}
                                    aria-invalid={Number(takeBack) > f.amountPaid}
                                    className="flex-1 min-w-0 bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-red-600 focus:ring-1 focus:ring-red-600/30 transition"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => takeBackPayment(f)}
                                    disabled={!(Number(takeBack) > 0) || Number(takeBack) > f.amountPaid || fixing}
                                    className="flex-shrink-0 text-[13px] font-semibold px-3.5 py-2.5 rounded-xl border border-red-300 text-red-700 dark:text-red-300 dark:border-red-800/60 disabled:opacity-40 hover:bg-red-50 dark:hover:bg-red-950/30 transition"
                                  >
                                    {tr("Take back")}
                                  </button>
                                </div>
                                {Number(takeBack) > f.amountPaid && (
                                  <p className="text-[12px] text-status-error-text mt-1.5">
                                    {tr("Only {amount} has been paid on this fee.", { amount: money(f.amountPaid) })}
                                  </p>
                                )}
                              </div>
                            )}
                            {payError && status === "paid" && <p className="text-[12px] text-status-error-text">{payError}</p>}
                            <button
                              type="button"
                              onClick={() => deleteFee(f)}
                              disabled={fixing}
                              className="text-[13px] font-semibold text-red-700 dark:text-red-300 hover:underline disabled:opacity-50"
                            >
                              {tr("Delete this fee")}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
