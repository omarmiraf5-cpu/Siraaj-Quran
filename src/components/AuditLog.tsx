"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import { EmptyNote, LoadingNote, SectionCard } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { downloadWorkbook } from "@/lib/exportFiles";

interface Entry {
  id: string;
  actor_name: string | null;
  action: string;
  subject: string | null;
  summary: string;
  created_at: string;
}

const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-[14px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

/** What each kind of line is called, by the start of its action. */
const KINDS: Array<{ value: string; label: string }> = [
  { value: "", label: "Everything" },
  { value: "password", label: "Password resets" },
  { value: "pin", label: "PIN changes" },
  { value: "attendance", label: "Register changes" },
  { value: "absence_report", label: "Parents' absence reports" },
  { value: "exam", label: "Exams" },
  { value: "juz_test", label: "Juz tests" },
  { value: "assignment", label: "Qur'an assignments" },
  { value: "fee", label: "Fees and payments" },
  { value: "account", label: "Accounts" },
  { value: "parent_code", label: "Family codes" },
  { value: "settings", label: "Settings" },
];

const ACTION_LABEL: Record<string, string> = {
  "password.reset": "Password reset",
  "pin.reset": "PIN reset",
  "pin.changed": "PIN changed",
  "attendance.changed": "Register changed",
  "attendance.cleared": "Register mark removed",
  "absence_report.created": "Absence reported",
  "absence_report.changed": "Absence report changed",
  "absence_report.cancelled": "Absence report cancelled",
  "absence_report.excused": "Absence excused",
  "absence_report.not_excused": "Absence not excused",
  "exam.cancelled": "Exam cancelled",
  "exam.juz_override": "Juz chosen before it was passed",
  "exam.moved": "Exam moved",
  "exam.result_changed": "Exam result changed",
  "exams.released": "Results released",
  "exam_period.created": "Exam period added",
  "exam_period.changed": "Exam period changed",
  "exam_period.deleted": "Exam period deleted",
  "juz_test.cancelled": "Juz test cancelled",
  "assignment.deleted": "Assignment deleted",
  "fee.deleted": "Fee deleted",
  "fee.payment_recorded": "Payment recorded",
  "fee.reminder_sent": "Fee reminders sent",
  "square.connected": "Square connected",
  "square.changed": "Square settings changed",
  "square.disconnected": "Square disconnected",
  "fee.payment_taken_back": "Payment taken back",
  "account.changed": "Account changed",
  "account.switched_off": "Account switched off",
  "account.deleted": "Account deleted",
  "parent_code.created": "Family code made",
  "settings.changed": "Setting changed",
};

/** The office's audit log: every edit, cancellation and password reset, by whom and when. */
export function AuditLog() {
  const { tr } = useLanguage();
  const { mode, api } = useOpsApi("admin");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [more, setMore] = useState(false);
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState("");

  const query = useCallback(
    (before?: string) => new URLSearchParams({ ...(kind ? { kind } : {}), ...(text.trim() ? { q: text.trim() } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(before ? { before } : {}) }),
    [kind, text, from, to]
  );
  const load = useCallback(async () => {
    setError("");
    try {
      const r = await callOps<{ entries: Entry[]; more?: boolean; needs_update?: boolean }>(api, `/api/audit?${query()}`);
      // The sample portal answers with everything: narrowed here the same way.
      const shown = mode === "demo" ? r.entries.filter((e) => (!kind || e.action.startsWith(kind)) && (!text.trim() || `${e.subject} ${e.summary} ${e.actor_name}`.toLowerCase().includes(text.trim().toLowerCase()))) : r.entries;
      setEntries(shown);
      setMore(Boolean(r.more));
      if (r.needs_update) setError(tr("The audit log needs the attendance and exams update run in Supabase first."));
    } catch (e) {
      setError(tr((e as Error).message));
      setEntries([]);
    }
  }, [api, query, mode, kind, text, tr]);
  useEffect(() => {
    if (mode === "loading") return;
    const t = setTimeout(load, text ? 300 : 0);
    return () => clearTimeout(t);
  }, [mode, load, text]);

  const loadMore = async () => {
    if (!entries?.length) return;
    const r = await callOps<{ entries: Entry[]; more?: boolean }>(api, `/api/audit?${query(entries[entries.length - 1].created_at)}`);
    setEntries([...entries, ...r.entries]);
    setMore(Boolean(r.more));
  };
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const label = (a: string) => tr(ACTION_LABEL[a] ?? a);

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-10">
      <PortalHero eyebrow={tr("Audit log")} title={tr("Who changed what")} meta={[tr("Every edit, cancellation and password reset")]} />
      <SectionCard title={tr("Audit log")} note={entries ? tr("{count} shown", { count: entries.length }) : undefined}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Kind")}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)} className={field}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {tr(k.label)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Name or words")}</span>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr("e.g. a student's name")} className={field} />
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("From")}</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} />
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("To")}</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} />
          </label>
        </div>
        <button
          type="button"
          disabled={!entries?.length}
          onClick={() =>
            downloadWorkbook(`Audit log`, [
              {
                name: tr("Audit log"),
                columns: [tr("When"), tr("Who"), tr("What"), tr("About"), tr("Details")],
                widths: [20, 22, 24, 26, 60],
                rows: (entries ?? []).map((e) => [new Date(e.created_at).toLocaleString(), e.actor_name, label(e.action), e.subject, e.summary]),
              },
            ])
          }
          className="btn btn-secondary text-[13px] mb-3"
        >
          {tr("Download as Excel")}
        </button>
        {error && <p className="text-[13px] text-red-700 dark:text-red-300 mb-2">{error}</p>}
        {entries === null ? (
          <LoadingNote rows={4} />
        ) : entries.length === 0 ? (
          <EmptyNote>{tr("Nothing recorded for this choice.")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-surface-border">
            {entries.map((e) => (
              <li key={e.id} className="py-2.5 text-[13px]">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold text-ink">
                    {label(e.action)}
                    {e.subject && <span className="font-normal text-ink-body"> · {e.subject}</span>}
                  </span>
                  <span className="text-[12px] text-ink-muted tabular-nums">{when(e.created_at)}</span>
                </div>
                <p className="text-ink-body">{e.summary}</p>
                <p className="text-[12px] text-ink-muted">{tr("By {name}", { name: e.actor_name ?? tr("someone no longer here") })}</p>
              </li>
            ))}
          </ul>
        )}
        {more && (
          <button type="button" onClick={loadMore} className="btn btn-ghost mt-2">
            {tr("Show older")}
          </button>
        )}
      </SectionCard>
    </div>
  );
}
