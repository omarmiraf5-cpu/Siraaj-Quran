"use client";

import { useCallback, useEffect, useState } from "react";
import { DEMO_CHILDREN, formatDay, money, type DemoFee } from "@/data/demo";
import { SectionCard, EmptyNote } from "@/components/portal-ui";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { balancesByStudent } from "@/lib/balances";
import { monthOf, todayIso } from "@/lib/finance";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";

// Families who still owe, and a reminder to each one's parents: an email where
// there is an address, and a notice on their dashboard. A family can be
// reminded once a day.

interface Family {
  key: string;
  parents: Array<{ name: string; hasEmail: boolean }>;
  children: Array<{ id: string; name: string; remaining: number }>;
  remaining: number;
  lastReminded: string | null;
}

const DEMO_REMINDERS_KEY = "demo_fee_reminders";

export function FeeReminders({ isDemo, fees, studentName }: { isDemo: boolean; fees: DemoFee[]; studentName: (id: string) => string }) {
  const { tr, language } = useLanguage();
  const toast = useToast();
  const [families, setFamilies] = useState<Family[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isDemo) {
      const sent = readDemoStore<Record<string, string>>(DEMO_REMINDERS_KEY, {});
      const owing = balancesByStudent(fees, monthOf(todayIso())).filter((b) => b.outstanding > 0);
      const kids = new Set(DEMO_CHILDREN.map((c) => c.id));
      const fams: Family[] = [];
      const together = owing.filter((b) => kids.has(b.studentId));
      if (together.length) {
        fams.push({
          key: "demo-family",
          parents: [{ name: "Maryan Abdi", hasEmail: true }],
          children: together.map((b) => ({ id: b.studentId, name: studentName(b.studentId), remaining: b.outstanding })),
          remaining: Math.round(together.reduce((t, b) => t + b.outstanding, 0) * 100) / 100,
          lastReminded: sent["demo-family"] ?? null,
        });
      }
      for (const b of owing.filter((x) => !kids.has(x.studentId))) {
        fams.push({ key: `solo:${b.studentId}`, parents: [], children: [{ id: b.studentId, name: studentName(b.studentId), remaining: b.outstanding }], remaining: b.outstanding, lastReminded: null });
      }
      setFamilies(fams.sort((a, b) => b.remaining - a.remaining));
      return;
    }
    try {
      const res = await fetch("/api/admin/fees/remind");
      if (!res.ok) throw new Error();
      setFamilies(((await res.json()) as { families: Family[] }).families);
      setProblem(null);
    } catch {
      setFamilies([]);
      setProblem(tr("Couldn't load the list. Please try again."));
    }
  }, [isDemo, fees, studentName, tr]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (who: Family | "all") => {
    if (busy) return;
    const list = who === "all" ? (families ?? []).filter((f) => f.parents.length > 0) : [who];
    if (list.length === 0) return;
    if (who === "all" && !window.confirm(tr("Send a reminder to {count} families?", { count: list.length }))) return;
    setBusy(who === "all" ? "all" : who.key);
    setProblem(null);
    try {
      if (isDemo) {
        const sent = readDemoStore<Record<string, string>>(DEMO_REMINDERS_KEY, {});
        for (const f of list) sent[f.key] = new Date().toISOString();
        writeDemoStore(DEMO_REMINDERS_KEY, sent);
        toast.success(tr("Reminder sent. (In the sample portal nothing is really emailed.)"));
      } else {
        const res = await fetch("/api/admin/fees/remind", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ student_ids: list.flatMap((f) => f.children.map((c) => c.id)) }),
        });
        const out = (await res.json().catch(() => ({}))) as { error?: string; families?: number; emails?: number; alreadyToday?: number; noEmail?: number; emailProblem?: string | null };
        if (!res.ok) throw new Error(out.error ?? "");
        if (out.emailProblem) setProblem(tr("The notices went out, but the emails didn't: {reason}", { reason: out.emailProblem }));
        if ((out.families ?? 0) > 0) toast.success(tr("{count} family reminded.|{count} families reminded.", { count: out.families ?? 0 }));
        else toast.error(tr("Everyone on the list was already reminded today."));
      }
      await load();
    } catch (e) {
      const message = e instanceof Error && e.message ? tr(e.message) : tr("The reminders weren't sent. Please try again.");
      setProblem(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  if (families === null) return null;
  if (families.length === 0 && !problem) return null;
  const reachable = families.filter((f) => f.parents.length > 0).length;

  return (
    <SectionCard title={tr("Families who owe")} note={tr("{count} family|{count} families", { count: families.length })}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <p className="text-[13px] text-ink-muted flex-1 min-w-[12rem]">{tr("A reminder goes to the parents by email and as a notice on their dashboard, once a day at most.")}</p>
        <button
          type="button"
          onClick={() => send("all")}
          disabled={busy !== null || reachable === 0}
          className="text-[13px] font-semibold px-3.5 py-2 rounded-xl gradient-emerald text-white disabled:opacity-40"
        >
          {busy === "all" ? tr("Sending…") : tr("Remind everyone ({count})", { count: reachable })}
        </button>
      </div>
      {problem && <p role="alert" className="text-[12.5px] text-status-error-text mb-2">{problem}</p>}
      {families.length === 0 ? (
        <EmptyNote>{tr("Every family is paid up.")}</EmptyNote>
      ) : (
        <ul className="divide-y divide-surface-border -my-1">
          {families.map((f) => {
            const noParent = f.parents.length === 0;
            const someNoEmail = f.parents.some((p) => !p.hasEmail);
            return (
              <li key={f.key} className="py-3 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">{f.children.map((c) => c.name).join(", ")}</p>
                  <p className="text-[12px] text-ink-muted [overflow-wrap:anywhere]">
                    {noParent ? tr("No parent linked") : f.parents.map((p) => p.name).join(" & ")}
                    {!noParent && someNoEmail ? ` · ${tr("No email: notice only")}` : ""}
                    {" · "}
                    {f.lastReminded ? tr("Reminded {date}", { date: formatDay(f.lastReminded.slice(0, 10), language) }) : tr("Not reminded yet")}
                  </p>
                </div>
                <span dir="ltr" className="text-[14px] font-bold tabular-nums text-red-700 dark:text-red-300 flex-shrink-0">{money(f.remaining)}</span>
                <button
                  type="button"
                  onClick={() => send(f)}
                  disabled={noParent || busy !== null}
                  className="flex-shrink-0 text-[12.5px] font-semibold px-3 py-1.5 rounded-lg border border-surface-border bg-surface-card hover:bg-surface-bg-warm disabled:opacity-40"
                >
                  {busy === f.key ? tr("Sending…") : tr("Remind")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
