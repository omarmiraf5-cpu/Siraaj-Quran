"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDay } from "@/data/demo";
import { useLanguage } from "@/components/LanguageProvider";
import { EmptyNote, LoadingNote, Modal, SectionCard } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { KIND_LABEL, REASONS, REASON_LABEL, REPORT_KINDS, stillOpen, takesInToday, type AbsenceReport, type Reason, type ReportKind } from "@/lib/absence";
import { formatClock } from "@/lib/attendanceRules";
import { ExcusedPill, ReportSummary } from "@/components/attendance/AwayToday";

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-[14px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

interface Draft {
  id: string | null;
  student_id: string;
  kind: ReportKind;
  start_date: string;
  end_date: string;
  arrive_time: string;
  leave_time: string;
  return_time: string;
  reason: Reason | "";
  note: string;
}

/**
 * A parent telling the school their child will be away — all day, late,
 * collected early, out and back, or several days — and seeing whether the
 * teacher has read it, and whether the office counts an absence as
 * excused. A report can be changed or cancelled until its day is over; a
 * change puts it back to unread. Past the office's same-day cutoff, today
 * is closed: the parent calls the office instead.
 */
export function ParentAbsenceReports({ childId }: { childId: string | null }) {
  const { tr, language } = useLanguage();
  const { mode, api } = useOpsApi("parent");
  const [today, setToday] = useState("");
  const [children, setChildren] = useState<Array<{ id: string; name: string }>>([]);
  const [reports, setReports] = useState<AbsenceReport[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const [cutoff, setCutoff] = useState<string | null>(null);
  const [closedToday, setClosedToday] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await callOps<{
        today: string;
        cutoff?: string | null;
        closed_today?: boolean;
        children: Array<{ id: string; name: string }>;
        reports: AbsenceReport[];
        needs_update?: boolean;
      }>(api, "/api/absence-reports");
      setToday(r.today);
      setCutoff(r.cutoff ?? null);
      setClosedToday(r.closed_today === true);
      setChildren(r.children);
      setReports(r.reports);
    } catch (e) {
      setError(tr((e as Error).message));
      setReports([]);
    }
  }, [api, tr]);
  useEffect(() => {
    if (mode !== "loading") load();
  }, [mode, load]);

  // Past the cutoff, a new report starts on the next day.
  const firstOpen = closedToday ? nextDay(today) : today;
  const fresh = (): Draft => ({
    id: null,
    student_id: childId && children.some((c) => c.id === childId) ? childId : children[0]?.id ?? "",
    kind: "full_day",
    start_date: firstOpen,
    end_date: firstOpen,
    arrive_time: "",
    leave_time: "",
    return_time: "",
    reason: "",
    note: "",
  });
  const edit = (r: AbsenceReport): Draft => ({
    id: r.id,
    student_id: r.student_id,
    kind: r.kind,
    start_date: r.start_date,
    end_date: r.end_date,
    arrive_time: r.arrive_time ?? "",
    leave_time: r.leave_time ?? "",
    return_time: r.return_time ?? "",
    reason: r.reason,
    note: r.note ?? "",
  });

  const send = async () => {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      const body = { ...draft, end_date: draft.kind === "multi_day" ? draft.end_date : draft.start_date };
      const { report } = draft.id
        ? await callOps<{ report: AbsenceReport }>(api, `/api/absence-reports/${draft.id}`, "PATCH", body)
        : await callOps<{ report: AbsenceReport }>(api, "/api/absence-reports", "POST", body);
      setReports((all) => [report, ...(all ?? []).filter((r) => r.id !== report.id)].sort((a, b) => b.start_date.localeCompare(a.start_date)));
      setDraft(null);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setSaving(false);
    }
  };
  const cancel = async (r: AbsenceReport) => {
    if (!window.confirm(tr("Cancel this report?"))) return;
    try {
      const { report } = await callOps<{ report: AbsenceReport }>(api, `/api/absence-reports/${r.id}`, "DELETE");
      setReports((all) => (all ?? []).map((x) => (x.id === r.id ? report : x)));
    } catch (e) {
      setError(tr((e as Error).message));
    }
  };

  if (mode === "loading" || reports === null) {
    return (
      <SectionCard title={tr("Absence reports")}>
        <LoadingNote rows={2} />
      </SectionCard>
    );
  }
  if (children.length === 0) return null;
  const current = reports.filter((r) => !r.cancelled_at && r.end_date >= today);
  const past = reports.filter((r) => r.cancelled_at || r.end_date < today);
  const when = (r: AbsenceReport) =>
    r.start_date === r.end_date ? formatDay(r.start_date, language) : `${formatDay(r.start_date, language)} – ${formatDay(r.end_date, language)}`;
  // Past the cutoff, a report about today is the office's to change.
  const locked = (r: AbsenceReport) => closedToday && takesInToday(r, today);
  const row = (r: AbsenceReport) => (
    <li key={r.id} className="py-3 flex flex-wrap items-start gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[14px] text-ink">
          {children.length > 1 && <>{children.find((c) => c.id === r.student_id)?.name.split(" ")[0]} · </>}
          {when(r)}
        </p>
        <p className="text-[13px] text-ink-body">
          <ReportSummary r={r} />
        </p>
        {r.note && <p className="text-[12px] text-ink-muted italic">“{r.note}”</p>}
        <p className="flex flex-wrap items-center gap-2 mt-0.5">
          <span className={`text-[12px] font-semibold ${r.cancelled_at ? "text-ink-muted" : r.seen_at ? "text-green-700 dark:text-green-300" : "text-amber-700 dark:text-amber-300"}`}>
            {r.cancelled_at ? tr("Cancelled") : r.seen_at ? `✓ ${tr("Seen by {name}", { name: r.seen_by_name ?? tr("the teacher") })}` : tr("Not seen by the teacher yet")}
          </span>
          <ExcusedPill r={r} />
        </p>
        {stillOpen(r, today) && locked(r) && <p className="text-[12px] text-ink-muted mt-1">{tr("To change today's report now, call the school office.")}</p>}
      </div>
      {stillOpen(r, today) && !locked(r) && (
        <div className="flex gap-2">
          <button type="button" onClick={() => setDraft(edit(r))} className="btn btn-secondary text-[13px]">
            {tr("Change")}
          </button>
          <button type="button" onClick={() => cancel(r)} className="btn btn-ghost text-[13px] text-red-700 dark:text-red-300">
            {tr("Cancel it")}
          </button>
        </div>
      )}
    </li>
  );

  return (
    <SectionCard
      title={tr("Absence reports")}
      note={
        <button type="button" onClick={() => setDraft(fresh())} className="btn btn-primary text-[13px]">
          {tr("Report an absence")}
        </button>
      }
    >
      {error && !draft && <p className="text-[13px] text-red-700 dark:text-red-300 mb-2">{error}</p>}
      {cutoff && (
        <p className={`text-[12px] mb-2 ${closedToday ? "text-amber-800 dark:text-amber-200 font-semibold" : "text-ink-muted"}`}>
          {closedToday
            ? tr("Reports for today closed at {time}. For today, please call the school office.", { time: formatClock(cutoff) })
            : tr("Reports for today close at {time}.", { time: formatClock(cutoff) })}
        </p>
      )}
      {current.length === 0 ? (
        <EmptyNote>{tr("Will your child be away, late or collected early? Tell the school here.")}</EmptyNote>
      ) : (
        <ul className="divide-y divide-surface-border -my-1">{current.map(row)}</ul>
      )}
      {past.length > 0 && (
        <div className="mt-3">
          <button type="button" onClick={() => setShowPast((v) => !v)} className="text-[12px] font-semibold text-ink-muted underline underline-offset-2">
            {showPast ? tr("Hide earlier reports") : tr("Earlier reports ({count})", { count: past.length })}
          </button>
          {showPast && <ul className="divide-y divide-surface-border mt-1">{past.map(row)}</ul>}
        </div>
      )}

      {draft && (
        <Modal title={draft.id ? tr("Change the report") : tr("Report an absence")} onClose={() => setDraft(null)}>
          <div className="p-5 space-y-4">
            {children.length > 1 && (
              <label className="block">
                <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Child")}</span>
                <select value={draft.student_id} disabled={!!draft.id} onChange={(e) => setDraft({ ...draft, student_id: e.target.value })} className={field}>
                  {children.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div>
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("What's happening")}</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {REPORT_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={draft.kind === k}
                    onClick={() => setDraft({ ...draft, kind: k })}
                    className={`rounded-xl border-2 px-3 py-2.5 text-[14px] font-semibold text-start transition ${
                      draft.kind === k ? "border-brand-navy bg-brand-navy text-white" : "border-surface-border text-ink"
                    }`}
                  >
                    {tr(KIND_LABEL[k])}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{draft.kind === "multi_day" ? tr("First day") : tr("Day")}</span>
                <input type="date" value={draft.start_date} onChange={(e) => setDraft({ ...draft, start_date: e.target.value })} className={field} />
              </label>
              {draft.kind === "multi_day" && (
                <label className="block">
                  <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Last day")}</span>
                  <input type="date" value={draft.end_date} min={draft.start_date} onChange={(e) => setDraft({ ...draft, end_date: e.target.value })} className={field} />
                </label>
              )}
              {draft.kind === "late" && (
                <label className="block">
                  <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Arriving at")}</span>
                  <input type="time" value={draft.arrive_time} onChange={(e) => setDraft({ ...draft, arrive_time: e.target.value })} className={field} />
                </label>
              )}
              {(draft.kind === "early_pickup" || draft.kind === "leave_return") && (
                <label className="block">
                  <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{draft.kind === "early_pickup" ? tr("Collected at") : tr("Leaving at")}</span>
                  <input type="time" value={draft.leave_time} onChange={(e) => setDraft({ ...draft, leave_time: e.target.value })} className={field} />
                </label>
              )}
              {draft.kind === "leave_return" && (
                <label className="block">
                  <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Back at")}</span>
                  <input type="time" value={draft.return_time} onChange={(e) => setDraft({ ...draft, return_time: e.target.value })} className={field} />
                </label>
              )}
            </div>
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Reason")}</span>
              <select value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value as Reason })} className={field}>
                <option value="">{tr("Choose…")}</option>
                {REASONS.map((r) => (
                  <option key={r} value={r}>
                    {tr(REASON_LABEL[r])}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Note for the teacher (optional)")}</span>
              <textarea value={draft.note} maxLength={500} rows={2} onChange={(e) => setDraft({ ...draft, note: e.target.value })} className={`${field} resize-none`} />
            </label>
            {closedToday && takesInToday({ start_date: draft.start_date, end_date: draft.kind === "multi_day" ? draft.end_date : draft.start_date }, today) && (
              <p className="text-[13px] font-semibold text-amber-800 dark:text-amber-200">{tr("Reports for today are closed. Please call the school office.")}</p>
            )}
            {error && <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p>}
            <button type="button" disabled={saving} onClick={send} className="btn btn-primary w-full">
              {draft.id ? tr("Save the change") : tr("Send to the school")}
            </button>
          </div>
        </Modal>
      )}
    </SectionCard>
  );
}
