"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDay } from "@/data/demo";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import { EmptyNote, LoadingNote, SectionCard } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { demoOpsFetch } from "@/lib/demoOps";
import { KIND_LABEL, REASON_LABEL, reportTimes, type AbsenceReport, type Reason } from "@/lib/absence";

/** What parents said about a day, by child: for the register's notes. */
export function useAwayToday(role: "teacher" | "admin", isDemo: boolean, date: string): Map<string, AbsenceReport[]> {
  const [byChild, setByChild] = useState<Map<string, AbsenceReport[]>>(new Map());
  useEffect(() => {
    let cancelled = false;
    const send = isDemo ? demoOpsFetch(role) : fetch;
    send(`/api/absence-reports?date=${date}`)
      .then((r) => (r.ok ? r.json() : { reports: [] }))
      .then((d: { reports?: AbsenceReport[] }) => {
        if (cancelled) return;
        const m = new Map<string, AbsenceReport[]>();
        for (const r of d.reports ?? []) m.set(r.student_id, [...(m.get(r.student_id) ?? []), r]);
        setByChild(m);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [role, isDemo, date]);
  return byChild;
}

/** "Arriving late ≈ 10:15 · Appointment": a report in a line, translated. */
export function ReportSummary({ r }: { r: Pick<AbsenceReport, "kind" | "arrive_time" | "leave_time" | "return_time" | "reason"> }) {
  const { tr } = useLanguage();
  const times = reportTimes(r);
  return (
    <>
      {tr(KIND_LABEL[r.kind])}
      {times && <span className="tabular-nums" dir="ltr"> {times}</span>} · {tr(REASON_LABEL[r.reason])}
    </>
  );
}

/** Under a child's name on the register: what their parent reported for today. */
export function RegisterAwayNotes({ reports }: { reports: AbsenceReport[] }) {
  const { tr } = useLanguage();
  if (reports.length === 0) return null;
  return (
    <div className="w-full ps-12 space-y-1">
      {reports.map((r) => (
        <p key={r.id} className="text-[12px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 rounded-xl px-2.5 py-1.5">
          <span className="font-semibold">{tr("Parent reported")}:</span> <ReportSummary r={r} />
          {r.note && <span className="text-amber-700 dark:text-amber-300"> — “{r.note}”</span>}
        </p>
      ))}
    </div>
  );
}

interface DayMark {
  student_id: string;
  student_name: string;
  halaqa: string | null;
  status: "present" | "late" | "absent" | "excused";
  arrived_at: string | null;
  late_reason: Reason | null;
  left_at: string | null;
  left_reason: Reason | null;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Who's away on a day: what parents reported (to read and mark seen), and
 * what the register says. For a teacher, their own students; for the
 * office, the whole school.
 */
export function AwayTodayView({ role }: { role: "teacher" | "admin" }) {
  const { tr, language } = useLanguage();
  const { mode, api } = useOpsApi(role);
  const [date, setDate] = useState<string | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [reports, setReports] = useState<AbsenceReport[] | null>(null);
  const [marks, setMarks] = useState<DayMark[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    async (day: string | null) => {
      try {
        const r = await callOps<{ today: string; date: string; reports: AbsenceReport[]; marks: DayMark[]; needs_update?: boolean }>(
          api,
          `/api/attendance/day${day ? `?date=${day}` : ""}`
        );
        setToday(r.today);
        setDate(r.date);
        setReports(r.reports);
        setMarks(r.marks);
        setError(r.needs_update ? tr("Parents' reports need the attendance and exams update run in Supabase first.") : "");
      } catch (e) {
        setError(tr((e as Error).message));
        setReports([]);
      }
    },
    [api, tr]
  );
  useEffect(() => {
    if (mode !== "loading") load(null);
  }, [mode, load]);

  const markSeen = async (id: string) => {
    setBusy(id);
    try {
      const { report } = await callOps<{ report: AbsenceReport }>(api, `/api/absence-reports/${id}`, "PATCH", { seen: true });
      setReports((all) => (all ?? []).map((r) => (r.id === id ? report : r)));
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setBusy(null);
    }
  };

  const go = (n: number) => {
    if (!date) return;
    setReports(null);
    load(addDays(date, n));
  };
  const absent = marks.filter((m) => m.status === "absent" || m.status === "excused");
  const late = marks.filter((m) => m.status === "late");
  const leftEarly = marks.filter((m) => m.left_at);
  const unseen = (reports ?? []).filter((r) => !r.seen_at).length;

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-10">
      <PortalHero
        eyebrow={tr("Attendance")}
        title={tr("Who's away")}
        meta={[
          ...(date ? [formatDay(date, language)] : []),
          ...(reports ? [{ text: tr("{count} reported by parents", { count: reports.length }), tone: unseen ? ("amber" as const) : ("green" as const) }] : []),
        ]}
      />
      <div className="flex items-center justify-between gap-2" dir="ltr">
        <button type="button" onClick={() => go(-1)} className="btn btn-secondary">
          ← {tr("Day before")}
        </button>
        {date && today && date !== today && (
          <button type="button" onClick={() => { setReports(null); load(today); }} className="text-[13px] font-semibold underline underline-offset-2">
            {tr("Today")}
          </button>
        )}
        <button type="button" onClick={() => go(1)} className="btn btn-secondary">
          {tr("Day after")} →
        </button>
      </div>
      {error && <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p>}
      {reports === null ? (
        <LoadingNote rows={4} />
      ) : (
        <>
          <SectionCard title={tr("Reported by parents")} note={unseen ? tr("{count} not seen yet", { count: unseen }) : undefined}>
            {reports.length === 0 ? (
              <EmptyNote>{tr("No parent has reported an absence for this day.")}</EmptyNote>
            ) : (
              <ul className="divide-y divide-surface-border">
                {reports.map((r) => (
                  <li key={r.id} className="py-3 flex flex-wrap items-start gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[14px] text-ink">
                        {r.student_name}
                        {r.halaqa && <span className="font-normal text-ink-muted"> · {r.halaqa}</span>}
                      </p>
                      <p className="text-[13px] text-ink-body">
                        <ReportSummary r={r} />
                        {r.start_date !== r.end_date && (
                          <span className="text-ink-muted"> · {formatDay(r.start_date, language)} – {formatDay(r.end_date, language)}</span>
                        )}
                      </p>
                      {r.note && <p className="text-[13px] text-ink-muted italic">“{r.note}”</p>}
                      <p className="text-[11px] text-ink-muted">{tr("From {name}", { name: r.reported_by_name ?? tr("a parent") })}</p>
                    </div>
                    {r.seen_at ? (
                      <span className="text-[12px] font-semibold text-green-700 dark:text-green-300">
                        ✓ {tr("Seen by {name}", { name: r.seen_by_name ?? "" })}
                      </span>
                    ) : (
                      <button type="button" disabled={busy === r.id} onClick={() => markSeen(r.id)} className="btn btn-primary text-[13px]">
                        {tr("Mark as seen")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title={tr("In the register")}>
            {absent.length + late.length + leftEarly.length === 0 ? (
              <EmptyNote>{tr("Nobody is marked away, late or gone early for this day.")}</EmptyNote>
            ) : (
              <div className="space-y-3">
                {absent.length > 0 && (
                  <MarkGroup title={tr("Absent")} rows={absent.map((m) => ({ m, line: m.status === "excused" ? tr("Excused") : tr("Absent") }))} />
                )}
                {late.length > 0 && (
                  <MarkGroup
                    title={tr("Late")}
                    rows={late.map((m) => ({ m, line: [m.arrived_at ? tr("Arrived at {time}", { time: m.arrived_at }) : tr("Late"), m.late_reason ? tr(REASON_LABEL[m.late_reason]) : null].filter(Boolean).join(" · ") }))}
                  />
                )}
                {leftEarly.length > 0 && (
                  <MarkGroup
                    title={tr("Left early")}
                    rows={leftEarly.map((m) => ({ m, line: [tr("Left at {time}", { time: m.left_at ?? "" }), m.left_reason ? tr(REASON_LABEL[m.left_reason]) : null].filter(Boolean).join(" · ") }))}
                  />
                )}
              </div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}

function MarkGroup({ title, rows }: { title: string; rows: Array<{ m: DayMark; line: string }> }) {
  return (
    <div>
      <p className="eyebrow mb-1">{title}</p>
      <ul className="divide-y divide-surface-border">
        {rows.map(({ m, line }) => (
          <li key={m.student_id + title} className="py-2 flex flex-wrap justify-between gap-x-3 text-[13px]">
            <span className="font-semibold text-ink">
              {m.student_name}
              {m.halaqa && <span className="font-normal text-ink-muted"> · {m.halaqa}</span>}
            </span>
            <span className="text-ink-body tabular-nums">{line}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
