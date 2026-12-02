"use client";

import { useEffect, useMemo, useState } from "react";
import { formatDay } from "@/data/demo";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import { EmptyNote, LoadingNote, Modal, SectionCard, SegmentedSwitch, StatTile } from "@/components/portal-ui";
import { callOps, type OpsApi } from "@/hooks/useOpsApi";
import { REMINDER_DAY_CHOICES, type Exam, type ExamPeriod } from "@/lib/exams";
import { printReportCards, resultsPdf, resultsWorkbook, standing, summary } from "@/lib/examPrint";
import { ExamPill, JuzChooser, MarkRow, PeriodPicker, field, small, useStaffExams } from "@/components/exams/ExamParts";

type Tab = "juz" | "booking" | "marking" | "results";
type Draft = { exam_date: string; exam_time: string; examiner_id: string };
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The office's exams page: switch on, periods, the Juz, booking, marking, release and reports. */
export function AdminExams() {
  const { tr, language } = useLanguage();
  const x = useStaffExams("admin");
  const { data, error, act } = x;
  const [tab, setTab] = useState<Tab>("juz");
  const [periodForm, setPeriodForm] = useState<null | { id?: string; name: string; starts_on: string; ends_on: string; pass_mark: string }>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (tab === "results") x.wantCards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const setExams = async (on: boolean) => {
    if (!on && !window.confirm(tr("Switch off quarterly exams? Teachers and parents stop seeing the Exams page. Nothing is deleted."))) return;
    setBusy(true);
    try {
      await callOps(x.api, "/api/school-settings", "PATCH", { exams_enabled: on });
      await x.load();
    } catch (e) {
      x.setError(tr((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const savePeriod = async () => {
    if (!periodForm) return;
    setBusy(true);
    const r = await act<{ period: ExamPeriod }>({ action: periodForm.id ? "period.update" : "period.create", ...periodForm, pass_mark: Number(periodForm.pass_mark) || 70 });
    setBusy(false);
    if (r) {
      setPeriodForm(null);
      x.choosePeriod(r.period.id);
    }
  };
  const newPeriod = () => {
    const today = data?.today ?? new Date().toISOString().slice(0, 10);
    const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
    const year = today.slice(0, 4);
    const end = ["03-31", "06-30", "09-30", "12-31"][q - 1];
    setPeriodForm({ name: tr("Term {n} {year}", { n: q, year }), starts_on: today, ends_on: `${year}-${end}`, pass_mark: "70" });
  };

  if (!data) {
    return (
      <div className="max-w-5xl mx-auto space-y-4 pb-10">
        <PortalHero eyebrow={tr("Exams")} title={tr("Quarterly exams")} />
        {error ? <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p> : <LoadingNote rows={4} />}
      </div>
    );
  }
  const period = data.period;
  const exams = data.exams;
  const live = exams.filter((e) => !e.cancelled_at);
  const pm = period?.pass_mark ?? 70;

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-10">
      <PortalHero
        eyebrow={tr("Exams")}
        title={tr("Quarterly exams")}
        meta={period ? [period.name, `${formatDay(period.starts_on, language)} – ${formatDay(period.ends_on, language)}`, tr("Pass mark {n}", { n: pm })] : []}
        stats={
          period
            ? [
                { value: live.length, label: tr("Juz exams") },
                { value: live.filter((e) => !e.exam_date && e.score === null && !e.absent).length, label: tr("To book") },
                { value: live.filter((e) => (e.score !== null || e.absent) && !e.released_at).length, label: tr("To release") },
              ]
            : undefined
        }
      />
      {error && <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p>}
      {note && <p className="text-[13px] text-green-700 dark:text-green-300">{note}</p>}

      {!data.enabled ? (
        <SectionCard title={tr("Switch on quarterly exams")}>
          <p className="text-[14px] text-ink-body mb-3">
            {tr("Four times a year: teachers choose each student's Juz, the office books a date, time and examiner, the examiner marks it out of 100, and the office releases the results. Parents are emailed when an exam is booked, a few days before it (you choose how many), and when the result is released.")}
          </p>
          <button type="button" disabled={busy || data.needs_update} onClick={() => setExams(true)} className="btn btn-primary">
            {tr("Switch on exams")}
          </button>
        </SectionCard>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <PeriodPicker periods={data.periods} value={period?.id ?? null} onChange={x.choosePeriod} />
            {period && (
              <button
                type="button"
                onClick={() => setPeriodForm({ id: period.id, name: period.name, starts_on: period.starts_on, ends_on: period.ends_on, pass_mark: String(period.pass_mark) })}
                className="btn btn-secondary text-[13px]"
              >
                {tr("Edit period")}
              </button>
            )}
            <button type="button" onClick={newPeriod} className="btn btn-primary text-[13px]">
              {tr("+ New exam period")}
            </button>
          </div>

          {!period ? (
            <EmptyNote>{tr("No exam periods yet. Start one for this term.")}</EmptyNote>
          ) : (
            <>
              <SegmentedSwitch
                label={tr("Exams")}
                value={tab}
                onChange={setTab}
                options={[
                  { value: "juz", label: tr("1 · Juz chosen") },
                  { value: "booking", label: tr("2 · Booking") },
                  { value: "marking", label: tr("3 · Marking") },
                  { value: "results", label: tr("4 · Results") },
                ]}
              />
              {tab === "juz" && (
                <SectionCard title={tr("The Juz each student sits")} note={tr("Teachers choose these for their halaqas")}>
                  <JuzChooser
                    students={data.students}
                    exams={exams}
                    passMark={pm}
                    busy={busy}
                    limit={data.limit_to_passed === true}
                    passed={data.passed}
                    canRemove={(e) => e.score === null && !e.absent && !e.released_at}
                    onAdd={async (picks, override) => {
                      setBusy(true);
                      await act({ action: "choose", period_id: period.id, picks, override });
                      setBusy(false);
                    }}
                    onRemove={async (e) => {
                      if (!window.confirm(tr("Take Juz {n} off for {name}?", { n: e.juz, name: e.student_name }))) return;
                      setBusy(true);
                      await act({ action: "cancel", id: e.id });
                      setBusy(false);
                    }}
                  />
                </SectionCard>
              )}
              {tab === "booking" && <Booking period={period} exams={live} examiners={data.examiners} today={data.today} act={act} onNote={setNote} />}
              {tab === "marking" && <Marking exams={live} all={exams} passMark={pm} me={data.me} today={data.today} act={act} api={x.api} />}
              {tab === "results" && (
                <Results
                  school={data.school}
                  period={period}
                  exams={exams}
                  students={data.students}
                  attendance={data.attendance}
                  act={act}
                  onNote={setNote}
                />
              )}
            </>
          )}
        </>
      )}

      {data.enabled && !data.needs_update && <ReminderDays api={x.api} />}

      {data.enabled && (
        <p className="text-[12px] text-ink-muted">
          {tr("Quarterly exams are on for this school.")}{" "}
          <button type="button" disabled={busy} onClick={() => setExams(false)} className="underline underline-offset-2">
            {tr("Switch them off")}
          </button>
        </p>
      )}

      {periodForm && (
        <Modal title={periodForm.id ? tr("Edit exam period") : tr("New exam period")} onClose={() => setPeriodForm(null)}>
          <div className="space-y-3">
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Name")}</span>
              <input value={periodForm.name} onChange={(e) => setPeriodForm({ ...periodForm, name: e.target.value })} className={field} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Starts")}</span>
                <input type="date" value={periodForm.starts_on} onChange={(e) => setPeriodForm({ ...periodForm, starts_on: e.target.value })} className={field} />
              </label>
              <label className="block">
                <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Ends")}</span>
                <input type="date" value={periodForm.ends_on} onChange={(e) => setPeriodForm({ ...periodForm, ends_on: e.target.value })} className={field} />
              </label>
            </div>
            <label className="block max-w-[10rem]">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Pass mark (out of 100)")}</span>
              <input value={periodForm.pass_mark} inputMode="numeric" onChange={(e) => setPeriodForm({ ...periodForm, pass_mark: e.target.value.replace(/\D/g, "").slice(0, 3) })} className={field} />
            </label>
            {error && <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={savePeriod} className="btn btn-primary">
                {tr("Save")}
              </button>
              {periodForm.id && live.length === 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm(tr("Delete this exam period?"))) return;
                    const r = await act({ action: "period.delete", id: periodForm.id });
                    if (r) {
                      setPeriodForm(null);
                      x.load(null);
                    }
                  }}
                  className="btn btn-ghost text-red-700"
                >
                  {tr("Delete period")}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ── 2 · Booking ── */

function Booking({
  period,
  exams,
  examiners,
  today,
  act,
  onNote,
}: {
  period: ExamPeriod;
  exams: Exam[];
  examiners: Array<{ id: string; name: string }>;
  today: string;
  act: <T>(body: Record<string, unknown>) => Promise<T | null>;
  onNote: (s: string) => void;
}) {
  const { tr } = useLanguage();
  const open = useMemo(
    () =>
      exams
        .filter((e) => e.score === null && !e.absent)
        .sort((a, b) => (a.exam_date ?? "9999").localeCompare(b.exam_date ?? "9999") || (a.exam_time ?? "").localeCompare(b.exam_time ?? "") || (a.halaqa ?? "").localeCompare(b.halaqa ?? "") || a.student_name.localeCompare(b.student_name)),
    [exams]
  );
  const initial = () => new Map(open.map((e) => [e.id, { exam_date: e.exam_date ?? "", exam_time: e.exam_time ?? "", examiner_id: e.examiner_id ?? "" }]));
  const [drafts, setDrafts] = useState<Map<string, Draft>>(initial);
  useEffect(() => setDrafts(initial()), [exams]); // eslint-disable-line react-hooks/exhaustive-deps
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [fill, setFill] = useState({ from: today > period.starts_on ? today : period.starts_on, first: "09:00", last: "12:00", minutes: "20", examiners: [] as string[], days: [1, 2, 3, 4, 5, 6, 0] });
  const [busy, setBusy] = useState(false);

  const changed = open.filter((e) => {
    const d = drafts.get(e.id);
    return d && (d.exam_date !== (e.exam_date ?? "") || d.exam_time !== (e.exam_time ?? "") || d.examiner_id !== (e.examiner_id ?? ""));
  });
  const shown = open.filter((e) => !onlyOpen || !e.exam_date || !e.exam_time || !e.examiner_id || changed.includes(e));
  const set = (id: string, patch: Partial<Draft>) => setDrafts((m) => new Map(m).set(id, { ...m.get(id)!, ...patch }));

  /** Fills each empty booking with the next free slot: examiners side by side, day by day. */
  const autoFill = () => {
    const step = Math.max(5, Number(fill.minutes) || 20);
    const taken = new Set<string>();
    const studentAt = new Set<string>();
    for (const e of open) {
      const d = drafts.get(e.id)!;
      if (d.exam_date && d.exam_time && d.examiner_id) {
        taken.add(`${d.exam_date} ${d.exam_time} ${d.examiner_id}`);
        studentAt.add(`${e.student_id} ${d.exam_date} ${d.exam_time}`);
      }
    }
    const next = new Map(drafts);
    const todo = open.filter((e) => {
      const d = drafts.get(e.id)!;
      return !d.exam_date || !d.exam_time || !d.examiner_id;
    });
    let day = fill.from;
    let t = toMin(fill.first);
    let guard = 0;
    while (todo.length && guard++ < 20000) {
      if (!fill.days.includes(new Date(`${day}T12:00:00Z`).getUTCDay()) || t > toMin(fill.last)) {
        day = addDays(day, 1);
        t = toMin(fill.first);
        if (day > addDays(period.ends_on, 60)) break;
        continue;
      }
      for (const ex of fill.examiners) {
        const key = `${day} ${toTime(t)} ${ex}`;
        if (taken.has(key)) continue;
        const i = todo.findIndex((e) => !studentAt.has(`${e.student_id} ${day} ${toTime(t)}`));
        if (i < 0) break;
        const e = todo.splice(i, 1)[0];
        next.set(e.id, { exam_date: day, exam_time: toTime(t), examiner_id: ex });
        taken.add(key);
        studentAt.add(`${e.student_id} ${day} ${toTime(t)}`);
      }
      t += step;
    }
    setDrafts(next);
  };

  const save = async () => {
    setBusy(true);
    const r = await act<{ updated: number; skipped: string[]; emailed: number }>({
      action: "schedule",
      items: changed.map((e) => {
        const d = drafts.get(e.id)!;
        return { id: e.id, exam_date: d.exam_date || null, exam_time: d.exam_time || null, examiner_id: d.examiner_id || null };
      }),
    });
    setBusy(false);
    if (r) onNote(tr("{count} bookings saved. {emailed} emails sent to parents.", { count: r.updated, emailed: r.emailed }));
  };

  return (
    <div className="space-y-4">
      <SectionCard title={tr("Fill the empty bookings")} note={tr("You can change any of them after")}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("From")}</span>
            <input type="date" value={fill.from} onChange={(e) => setFill({ ...fill, from: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("First exam at")}</span>
            <input type="time" value={fill.first} onChange={(e) => setFill({ ...fill, first: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Last exam at")}</span>
            <input type="time" value={fill.last} onChange={(e) => setFill({ ...fill, last: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Minutes each")}</span>
            <input value={fill.minutes} inputMode="numeric" onChange={(e) => setFill({ ...fill, minutes: e.target.value.replace(/\D/g, "").slice(0, 3) })} className={field} />
          </label>
        </div>
        <p className="text-[12px] font-semibold text-ink-muted mt-3 mb-1.5">{tr("On these days")}</p>
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <label key={d} className={`rounded-full border px-3 py-1.5 text-[13px] cursor-pointer ${fill.days.includes(d) ? "bg-brand-navy text-white border-brand-navy" : "border-surface-border"}`}>
              <input
                type="checkbox"
                className="sr-only"
                checked={fill.days.includes(d)}
                onChange={(e) => setFill({ ...fill, days: e.target.checked ? [...fill.days, d] : fill.days.filter((x) => x !== d) })}
              />
              {tr(WEEK[d])}
            </label>
          ))}
        </div>
        <p className="text-[12px] font-semibold text-ink-muted mt-3 mb-1.5">{tr("Examiners")}</p>
        <div className="flex flex-wrap gap-1.5">
          {examiners.map((p) => (
            <label key={p.id} className={`rounded-full border px-3 py-1.5 text-[13px] cursor-pointer ${fill.examiners.includes(p.id) ? "bg-brand-navy text-white border-brand-navy" : "border-surface-border"}`}>
              <input
                type="checkbox"
                className="sr-only"
                checked={fill.examiners.includes(p.id)}
                onChange={(e) => setFill({ ...fill, examiners: e.target.checked ? [...fill.examiners, p.id] : fill.examiners.filter((x) => x !== p.id) })}
              />
              {p.name}
            </label>
          ))}
        </div>
        <button type="button" disabled={fill.examiners.length === 0 || fill.days.length === 0} onClick={autoFill} className="btn btn-secondary mt-3">
          {tr("Fill the empty ones")}
        </button>
      </SectionCard>

      <SectionCard title={tr("Bookings")} note={changed.length ? tr("{count} not saved yet", { count: changed.length }) : undefined}>
        <label className="flex items-center gap-2 text-[13px] mb-2">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} className="w-4 h-4 accent-emerald-700" />
          {tr("Only the ones not fully booked")}
        </label>
        {shown.length === 0 ? (
          <EmptyNote>{open.length ? tr("Every exam is booked.") : tr("No exams to book yet. Teachers choose the Juz first.")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-surface-border">
            {shown.map((e) => {
              const d = drafts.get(e.id) ?? { exam_date: "", exam_time: "", examiner_id: "" };
              return (
                <li key={e.id} className="py-2 flex flex-wrap items-center gap-2" data-booking={e.student_name}>
                  <span className="min-w-[11rem] flex-1 text-[14px]">
                    <span className="font-semibold text-ink">{e.student_name}</span> · {tr("Juz {n}", { n: e.juz })}
                    {e.makeup_of && <span className="text-ink-muted"> · {tr("make-up")}</span>}
                    {e.halaqa && <span className="block text-[12px] text-ink-muted">{e.halaqa}</span>}
                  </span>
                  <input type="date" value={d.exam_date} onChange={(ev) => set(e.id, { exam_date: ev.target.value })} aria-label={tr("Date")} className={small} />
                  <input type="time" value={d.exam_time} onChange={(ev) => set(e.id, { exam_time: ev.target.value })} aria-label={tr("Time")} className={small} />
                  <select value={d.examiner_id} onChange={(ev) => set(e.id, { examiner_id: ev.target.value })} aria-label={tr("Examiner")} className={small}>
                    <option value="">{tr("Examiner…")}</option>
                    {examiners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy || changed.length === 0} onClick={save} className="btn btn-primary">
            {busy ? tr("Saving…") : tr("Save {count} bookings", { count: changed.length })}
          </button>
          <span className="text-[12px] text-ink-muted">{tr("Parents are emailed once a booking has a date, time and examiner, and again if it moves.")}</span>
        </div>
      </SectionCard>
    </div>
  );
}

/* ── 3 · Marking ── */

function Marking({
  exams,
  all,
  passMark,
  me,
  today,
  act,
  api,
}: {
  exams: Exam[];
  all: Exam[];
  passMark: number;
  me: string;
  today: string;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  api: ReturnType<typeof useStaffExams>["api"];
}) {
  const { tr, language } = useLanguage();
  const booked = exams.filter((e) => e.exam_date).sort((a, b) => a.exam_date!.localeCompare(b.exam_date!) || (a.exam_time ?? "").localeCompare(b.exam_time ?? ""));
  const days = [...new Set(booked.map((e) => e.exam_date!))];
  const [day, setDay] = useState<string>(days.includes(today) ? today : "");
  const [mine, setMine] = useState(false);
  const shown = booked.filter((e) => (!day || e.exam_date === day) && (!mine || e.examiner_id === me));
  return (
    <SectionCard title={tr("Marking")} note={tr("Out of 100")}>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <select value={day} onChange={(e) => setDay(e.target.value)} className={small}>
          <option value="">{tr("Every day")}</option>
          {days.map((d) => (
            <option key={d} value={d}>
              {formatDay(d, language)} ({booked.filter((e) => e.exam_date === d).length})
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="w-4 h-4 accent-emerald-700" />
          {tr("Only the ones I examine")}
        </label>
      </div>
      {shown.length === 0 ? (
        <EmptyNote>{tr("No booked exams here yet.")}</EmptyNote>
      ) : (
        <ul className="divide-y divide-surface-border">
          {shown.map((e) => (
            <MarkRow key={e.id} exam={e} all={all} passMark={passMark} canMark canMakeup canCancel act={act} api={api} />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/* ── 4 · Results ── */

function Results({
  school,
  period,
  exams,
  students,
  attendance,
  act,
  onNote,
}: {
  school: string;
  period: ExamPeriod;
  exams: Exam[];
  students: Array<{ id: string; name: string; halaqa: string | null; teacher: string | null }>;
  attendance: Record<string, { present: number; late: number; absent: number; excused: number }> | undefined;
  act: <T>(body: Record<string, unknown>) => Promise<T | null>;
  onNote: (s: string) => void;
}) {
  const { tr } = useLanguage();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const live = exams.filter((e) => !e.cancelled_at);
  const waiting = live.filter((e) => (e.score !== null || e.absent) && !e.released_at);
  const released = live.filter((e) => e.released_at);
  const sum = summary(live, period.pass_mark);
  const ids = [...new Set(live.map((e) => e.student_id))];
  const cardStudents = students.filter((s) => ids.includes(s.id));
  for (const e of live) if (!cardStudents.some((s) => s.id === e.student_id)) cardStudents.push({ id: e.student_id, name: e.student_name, halaqa: e.halaqa, teacher: e.teacher });
  cardStudents.sort((a, b) => (a.halaqa ?? "").localeCompare(b.halaqa ?? "") || a.name.localeCompare(b.name));
  const blocked = () => setError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."));

  const release = async () => {
    if (!window.confirm(tr("Release {count} results to parents? Each family is emailed their child's result.", { count: waiting.length }))) return;
    setBusy("release");
    const r = await act<{ released: number; emailed: number }>({ action: "release", period_id: period.id });
    setBusy("");
    if (r) onNote(tr("{count} results released. {emailed} emails sent to parents.", { count: r.released, emailed: r.emailed }));
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile label={tr("Juz exams")} value={sum.juz} />
        <StatTile label={tr("Passed")} value={sum.passed} />
        <StatTile label={tr("Average score")} value={sum.average ?? "—"} />
        <StatTile label={tr("Released")} value={`${released.length} / ${live.filter((e) => e.score !== null || e.absent).length}`} />
      </div>
      {error && <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p>}
      <SectionCard title={tr("Release to parents")}>
        {waiting.length === 0 ? (
          <EmptyNote>{tr("No marked results are waiting. Each one is released once it's marked and you release it here.")}</EmptyNote>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[14px] text-ink-body flex-1">{tr("{count} marked results haven't been released to parents yet.", { count: waiting.length })}</p>
            <button type="button" disabled={busy === "release"} onClick={release} className="btn btn-primary">
              {tr("Release {count} results", { count: waiting.length })}
            </button>
          </div>
        )}
      </SectionCard>
      <SectionCard title={tr("Reports")}>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy === "excel" || live.length === 0}
            onClick={async () => {
              setBusy("excel");
              try {
                await resultsWorkbook(school, period, live, tr);
              } finally {
                setBusy("");
              }
            }}
            className="btn btn-secondary"
          >
            {tr("Exam results · Excel")}
          </button>
          <button type="button" disabled={live.length === 0} onClick={() => resultsPdf(school, period, live, tr) || blocked()} className="btn btn-secondary">
            {tr("Exam results · PDF")}
          </button>
          <button
            type="button"
            disabled={live.length === 0 || !attendance}
            onClick={() => printReportCards(school, period, cardStudents, live, attendance, tr) || blocked()}
            className="btn btn-primary"
          >
            {attendance ? tr("Print all report cards") : tr("Loading…")}
          </button>
        </div>
      </SectionCard>
      <SectionCard title={tr("Each student")}>
        {cardStudents.length === 0 ? (
          <EmptyNote>{tr("No exams this period.")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-surface-border">
            {cardStudents.map((s) => {
              const mine = live.filter((e) => e.student_id === s.id);
              return (
                <li key={s.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="min-w-[11rem] flex-1 text-[14px]">
                    <span className="font-semibold text-ink">{s.name}</span>
                    {s.halaqa && <span className="block text-[12px] text-ink-muted">{s.halaqa}</span>}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {standing(mine).map((r) => (
                      <span key={r.first.id} className="inline-flex items-center gap-1 text-[12px]">
                        <span className="text-ink-muted">{tr("Juz {n}", { n: r.last.juz })}</span>
                        <ExamPill exam={r.last} passMark={period.pass_mark} />
                      </span>
                    ))}
                  </span>
                  <button
                    type="button"
                    disabled={!attendance}
                    onClick={() => printReportCards(school, period, [s], live, attendance, tr) || blocked()}
                    className="btn btn-ghost text-[12px]"
                  >
                    {tr("Report card")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}


/** How many days before an exam parents get its reminder email: the office's choice. */
function ReminderDays({ api }: { api: OpsApi }) {
  const { tr } = useLanguage();
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => {
    callOps<{ exam_reminder_days?: number }>(api, "/api/school-settings")
      .then((r) => setDays(r.exam_reminder_days ?? 3))
      .catch(() => setDays(3));
  }, [api]);
  const change = async (n: number) => {
    const was = days;
    setDays(n);
    setBusy(true);
    setError("");
    setDone(false);
    try {
      const r = await callOps<{ exam_reminder_days: number }>(api, "/api/school-settings", "PATCH", { exam_reminder_days: n });
      setDays(r.exam_reminder_days);
      setDone(true);
    } catch (e) {
      setDays(was);
      setError(tr((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card-quiet p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[14px] text-ink">{tr("Exam reminder to parents")}</p>
        <p className="text-[12px] text-ink-muted">{tr("An email and a notice before each booked exam, with its day, time and examiner.")}</p>
        {error && <p className="text-[12px] text-red-700 dark:text-red-300">{error}</p>}
      </div>
      <label className="flex items-center gap-2 text-[13px] text-ink-body">
        <select
          value={days ?? ""}
          disabled={days === null || busy}
          onChange={(e) => change(Number(e.target.value))}
          className={small}
          aria-label={tr("Exam reminder to parents")}
        >
          {days === null && <option value="">…</option>}
          {REMINDER_DAY_CHOICES.map((n) => (
            <option key={n} value={n}>
              {n === 1 ? tr("The day before") : tr("{count} days before", { count: n })}
            </option>
          ))}
        </select>
        {done && <span className="text-[12px] font-semibold text-green-700 dark:text-green-300">✓ {tr("Saved")}</span>}
      </label>
    </div>
  );
}
