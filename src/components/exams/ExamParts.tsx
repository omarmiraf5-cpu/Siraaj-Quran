"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDay } from "@/data/demo";
import { useLanguage } from "@/components/LanguageProvider";
import { EmptyNote } from "@/components/portal-ui";
import { callOps, useOpsApi, type OpsApi } from "@/hooks/useOpsApi";
import { JUZ_NUMBERS, STATUS_LABEL, examStatus, needsMakeup, type Exam, type ExamChange, type ExamPeriod, type ExamStatus } from "@/lib/exams";
import type { CardStudent, Counts } from "@/lib/examPrint";

export const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-[14px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";
export const small = "bg-surface-card border border-surface-border rounded-lg px-2 py-1.5 text-[13px] text-ink focus:outline-none focus:border-brand-navy";

export interface StaffExamsData {
  enabled: boolean;
  needs_update?: boolean;
  today: string;
  role: "admin" | "teacher";
  me: string;
  school: string;
  periods: ExamPeriod[];
  period: ExamPeriod | null;
  exams: Exam[];
  students: CardStudent[];
  examiners: Array<{ id: string; name: string; role: "admin" | "teacher" }>;
  attendance?: Record<string, Counts>;
  /** Whether the Juz chosen keep to ones the student has passed in a Juz test (a teacher can still override). */
  limit_to_passed?: boolean;
  /** The Juz each student has passed in a Juz test. */
  passed?: Record<string, number[]>;
}

/** One period's exams for the office or a teacher, reloaded after each change. */
export function useStaffExams(role: "admin" | "teacher") {
  const { mode, api } = useOpsApi(role);
  const { tr } = useLanguage();
  const [data, setData] = useState<StaffExamsData | null>(null);
  const [error, setError] = useState("");
  const [periodId, setPeriodId] = useState<string | null>(null);
  const [cards, setCards] = useState(false);

  const load = useCallback(
    async (pid: string | null = periodId, withCards = cards) => {
      try {
        const qs = new URLSearchParams({ ...(pid ? { period: pid } : {}), ...(withCards ? { cards: "1" } : {}) });
        const d = await callOps<StaffExamsData>(api, `/api/exams${qs.toString() ? `?${qs}` : ""}`);
        setData(d);
        if (d.period) setPeriodId(d.period.id);
        setError(d.needs_update ? tr("Exams need the attendance and exams update run in Supabase first.") : "");
      } catch (e) {
        setError(tr((e as Error).message));
      }
    },
    [api, tr, periodId, cards]
  );
  useEffect(() => {
    if (mode !== "loading") load(null, cards);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  /** Does it, then reloads; the server's own message on a refusal. */
  const act = useCallback(
    async <T,>(body: Record<string, unknown>): Promise<T | null> => {
      setError("");
      try {
        const r = await callOps<T>(api, "/api/exams", "POST", body);
        await load();
        return r;
      } catch (e) {
        setError(tr((e as Error).message));
        return null;
      }
    },
    [api, load, tr]
  );

  const choosePeriod = (id: string) => {
    setPeriodId(id);
    load(id);
  };
  /** Each student's attendance in the period as well, for report cards. */
  const wantCards = () => {
    if (cards) return;
    setCards(true);
    // Before the sample portal or the live school is known, the first load asks for them.
    if (mode !== "loading") load(periodId, true);
  };
  return { mode, api, data, error, setError, load, act, choosePeriod, wantCards };
}

const PILL: Record<ExamStatus, string> = {
  to_schedule: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  scheduled: "bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200",
  absent: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
  passed: "bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-200",
  failed: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-200",
  cancelled: "bg-slate-100 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400",
};

export function ExamPill({ exam, passMark }: { exam: Exam; passMark: number }) {
  const { tr } = useLanguage();
  const s = examStatus(exam, passMark);
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap ${PILL[s]}`}>
      {tr(STATUS_LABEL[s])}
      {exam.score !== null && !exam.absent && <span className="tabular-nums ms-1">· {exam.score}</span>}
    </span>
  );
}

/** "Tue 3 Mar · 10:30 · Ms. Farah", or "Not booked yet". */
export function ExamWhen({ exam }: { exam: Exam }) {
  const { tr, language } = useLanguage();
  if (!exam.exam_date) return <span className="text-ink-muted">{tr("Not booked yet")}</span>;
  return (
    <span className="tabular-nums">
      {formatDay(exam.exam_date, language)}
      {exam.exam_time && <> · <span dir="ltr">{exam.exam_time}</span></>}
      {exam.examiner_name && <> · {exam.examiner_name}</>}
    </span>
  );
}

export function PeriodPicker({ periods, value, onChange }: { periods: ExamPeriod[]; value: string | null; onChange: (id: string) => void }) {
  const { tr } = useLanguage();
  if (periods.length === 0) return null;
  return (
    <label className="block min-w-[12rem]">
      <span className="sr-only">{tr("Exam period")}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={field}>
        {periods.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The Juz each student sits this period: a chip for each (× takes off one
 * not yet booked), and a picker to add one. By halaqa. Where the school
 * hears Juz tests, the picker leads with the Juz each student has passed;
 * one not passed yet takes the teacher's say-so.
 */
export function JuzChooser({
  students,
  exams,
  passMark,
  canRemove,
  onAdd,
  onRemove,
  busy,
  limit = false,
  passed = {},
}: {
  students: CardStudent[];
  exams: Exam[];
  passMark: number;
  canRemove: (e: Exam) => boolean;
  /** override: the teacher chose a Juz the student hasn't passed yet, knowingly. */
  onAdd: (picks: Array<{ student_id: string; juz: number }>, override: boolean) => void;
  onRemove: (e: Exam) => void;
  busy: boolean;
  /** Keep to the Juz each student has passed in a Juz test, unless the teacher says otherwise. */
  limit?: boolean;
  passed?: Record<string, number[]>;
}) {
  const { tr } = useLanguage();
  const [search, setSearch] = useState("");
  const [bulk, setBulk] = useState<{ halaqa: string; juz: string } | null>(null);
  const live = exams.filter((e) => !e.cancelled_at && !e.makeup_of);
  const shown = students.filter((s) => !search.trim() || s.name.toLowerCase().includes(search.trim().toLowerCase()));
  const groups = useMemo(() => {
    const m = new Map<string, CardStudent[]>();
    for (const s of shown) m.set(s.halaqa ?? tr("No halaqa"), [...(m.get(s.halaqa ?? tr("No halaqa")) ?? []), s]);
    return [...m.entries()];
  }, [shown, tr]);
  const none = students.filter((s) => !live.some((e) => e.student_id === s.id)).length;
  const hasPassed = (studentId: string, juz: number) => !limit || (passed[studentId] ?? []).includes(juz);

  const pickOne = (s: CardStudent, juz: number) => {
    if (hasPassed(s.id, juz)) return onAdd([{ student_id: s.id, juz }], false);
    if (window.confirm(tr("{name} hasn't passed Juz {n} in a Juz test yet. Choose it for the exam anyway?", { name: s.name, n: juz }))) {
      onAdd([{ student_id: s.id, juz }], true);
    }
  };
  const juzOption = (n: number) => (
    <option key={n} value={n}>
      {tr("Juz {n}", { n })}
    </option>
  );

  if (students.length === 0) return <EmptyNote>{tr("No students to choose for.")}</EmptyNote>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Find a student")} className={`${field} max-w-xs`} />
        <span className={`text-[13px] font-semibold ${none ? "text-amber-700 dark:text-amber-300" : "text-green-700 dark:text-green-300"}`}>
          {none === 0 ? tr("Every student has a Juz chosen") : none === 1 ? tr("1 student has no Juz chosen yet") : tr("{count} students have no Juz chosen yet", { count: none })}
        </span>
      </div>
      {limit && (
        <p className="text-[12px] text-ink-muted">
          {tr("Each student's list starts with the Juz they've passed in a Juz test. To choose one they haven't passed yet, pick it under “Not passed yet” and confirm.")}
        </p>
      )}
      {groups.map(([halaqa, list]) => {
        const waiting = list.filter((s) => !live.some((e) => e.student_id === s.id));
        const juz = bulk?.halaqa === halaqa && bulk.juz ? Number(bulk.juz) : null;
        const ready = juz ? waiting.filter((s) => hasPassed(s.id, juz)) : [];
        const notYet = juz ? waiting.filter((s) => !hasPassed(s.id, juz)) : [];
        return (
          <div key={halaqa}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <p className="eyebrow">{halaqa}</p>
              {bulk?.halaqa === halaqa ? (
                <span className="flex flex-wrap items-center gap-2 text-[12px]">
                  {tr("Same Juz for everyone with none:")}
                  <select value={bulk.juz} onChange={(e) => setBulk({ halaqa, juz: e.target.value })} className={small}>
                    <option value="">—</option>
                    {JUZ_NUMBERS.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  {juz && notYet.length > 0 ? (
                    <>
                      <button
                        type="button"
                        disabled={busy || ready.length === 0}
                        onClick={() => {
                          onAdd(ready.map((s) => ({ student_id: s.id, juz })), false);
                          setBulk(null);
                        }}
                        className="btn btn-primary text-[12px]"
                      >
                        {ready.length === 1 ? tr("Add for the 1 who passed it") : tr("Add for the {count} who passed it", { count: ready.length })}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm(tr("{count} of them haven't passed Juz {n} in a Juz test yet. Choose it for them too?", { count: notYet.length, n: juz }))) return;
                          onAdd(waiting.map((s) => ({ student_id: s.id, juz })), true);
                          setBulk(null);
                        }}
                        className="btn btn-secondary text-[12px]"
                      >
                        {tr("Add for all {count}", { count: waiting.length })}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!juz || busy || waiting.length === 0}
                      onClick={() => {
                        if (!juz) return;
                        onAdd(waiting.map((s) => ({ student_id: s.id, juz })), false);
                        setBulk(null);
                      }}
                      className="btn btn-primary text-[12px]"
                    >
                      {tr("Add")}
                    </button>
                  )}
                  <button type="button" onClick={() => setBulk(null)} className="underline">
                    {tr("Cancel")}
                  </button>
                </span>
              ) : (
                <button type="button" onClick={() => setBulk({ halaqa, juz: "" })} className="text-[12px] font-semibold underline underline-offset-2">
                  {tr("Same Juz for the halaqa")}
                </button>
              )}
            </div>
            <ul className="divide-y divide-surface-border">
              {list.map((s) => {
                const mine = live.filter((e) => e.student_id === s.id).sort((a, b) => a.juz - b.juz);
                const open = JUZ_NUMBERS.filter((n) => !mine.some((e) => e.juz === n));
                const done = [...(passed[s.id] ?? [])].sort((a, b) => b - a);
                const openPassed = open.filter((n) => hasPassed(s.id, n)).sort((a, b) => b - a);
                return (
                  <li key={s.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5" data-student={s.name}>
                    <span className="min-w-[10rem] flex-1">
                      <span className="block font-semibold text-[14px] text-ink">{s.name}</span>
                      {limit && (
                        <span className="block text-[11px] text-ink-muted">
                          {done.length ? tr("Passed: Juz {list}", { list: done.join(", ") }) : tr("No Juz passed in a Juz test yet")}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {mine.map((e) => (
                        <span key={e.id} className="inline-flex items-center gap-1 rounded-full border border-surface-border px-2.5 py-1 text-[12px]">
                          {tr("Juz {n}", { n: e.juz })}
                          {!hasPassed(s.id, e.juz) && ["to_schedule", "scheduled"].includes(examStatus(e, passMark)) && (
                            <span className="text-amber-700 dark:text-amber-300">· {tr("Juz test not passed yet")}</span>
                          )}
                          {examStatus(e, passMark) !== "to_schedule" && <span className="text-ink-muted">· {tr(STATUS_LABEL[examStatus(e, passMark)])}</span>}
                          {canRemove(e) && (
                            <button type="button" disabled={busy} aria-label={tr("Remove")} onClick={() => onRemove(e)} className="text-ink-muted hover:text-red-700 ms-0.5">
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                      <select
                        value=""
                        disabled={busy}
                        aria-label={tr("Add a Juz for {name}", { name: s.name })}
                        onChange={(e) => e.target.value && pickOne(s, Number(e.target.value))}
                        className={small}
                      >
                        <option value="">{tr("+ Juz")}</option>
                        {limit ? (
                          <>
                            {openPassed.length > 0 && <optgroup label={tr("Passed in a Juz test")}>{openPassed.map(juzOption)}</optgroup>}
                            <optgroup label={tr("Not passed yet (needs your OK)")}>{open.filter((n) => !hasPassed(s.id, n)).map(juzOption)}</optgroup>
                          </>
                        ) : (
                          open.map(juzOption)
                        )}
                      </select>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Marking an exam: a score out of 100, or absent, and a comment. */
export function MarkRow({
  exam,
  all,
  passMark,
  canMark,
  canMakeup,
  canCancel,
  act,
  api,
}: {
  exam: Exam;
  all: Exam[];
  passMark: number;
  canMark: boolean;
  canMakeup: boolean;
  canCancel: boolean;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  api: OpsApi;
}) {
  const { tr } = useLanguage();
  const [score, setScore] = useState(exam.score === null ? "" : String(exam.score));
  const [absent, setAbsent] = useState(exam.absent);
  const [comment, setComment] = useState(exam.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<ExamChange[] | null>(null);
  const [showLog, setShowLog] = useState(false);
  useEffect(() => {
    setScore(exam.score === null ? "" : String(exam.score));
    setAbsent(exam.absent);
    setComment(exam.comment ?? "");
  }, [exam.score, exam.absent, exam.comment]);
  const dirty = score !== (exam.score === null ? "" : String(exam.score)) || absent !== exam.absent || comment !== (exam.comment ?? "");
  const n = Number(score);
  const valid = absent || score === "" || (/^\d{1,3}$/.test(score) && n >= 0 && n <= 100);

  const save = async () => {
    setBusy(true);
    await act({ action: "mark", id: exam.id, score: absent || score === "" ? null : n, absent, comment });
    setBusy(false);
    if (showLog) openLog(true);
  };
  const openLog = async (force = false) => {
    if (showLog && !force) {
      setShowLog(false);
      return;
    }
    setShowLog(true);
    try {
      const r = await callOps<{ changes: ExamChange[] }>(api, `/api/exams/${exam.id}`);
      setLog(r.changes);
    } catch {
      setLog([]);
    }
  };

  return (
    <li className="py-3" data-exam={exam.id}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[14px] text-ink">
            {exam.student_name} · {tr("Juz {n}", { n: exam.juz })}
            {exam.makeup_of && <span className="font-normal text-ink-muted"> · {tr("make-up")}</span>}
          </p>
          <p className="text-[12px] text-ink-muted">
            <ExamWhen exam={exam} />
            {exam.halaqa && <> · {exam.halaqa}</>}
          </p>
        </div>
        <ExamPill exam={exam} passMark={passMark} />
        {exam.released_at && <span className="text-[11px] font-semibold text-green-700 dark:text-green-300">{tr("Released")}</span>}
      </div>
      {canMark && !exam.cancelled_at && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[13px]">
            <input
              value={absent ? "" : score}
              disabled={absent}
              onChange={(e) => setScore(e.target.value.replace(/\D/g, "").slice(0, 3))}
              inputMode="numeric"
              placeholder="—"
              aria-label={tr("Score out of 100")}
              className={`${small} w-16 text-center tabular-nums`}
            />
            <span className="text-ink-muted">/ 100</span>
          </label>
          <label className="flex items-center gap-1.5 text-[13px]">
            <input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} className="w-4 h-4 accent-amber-600" />
            {tr("Absent")}
          </label>
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder={tr("Comment (optional)")} maxLength={1000} className={`${small} flex-1 min-w-[10rem]`} />
          <button type="button" disabled={!dirty || !valid || busy} onClick={save} className="btn btn-primary text-[13px]">
            {busy ? tr("Saving…") : tr("Save")}
          </button>
        </div>
      )}
      {!canMark && exam.comment && <p className="mt-1 text-[13px] text-ink-muted italic">“{exam.comment}”</p>}
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
        {canMakeup && needsMakeup(exam, all, passMark) && (
          <button type="button" onClick={() => act({ action: "makeup", id: exam.id })} className="font-semibold text-brand-navy dark:text-brand-gold-light underline underline-offset-2">
            {tr("Set up a make-up")}
          </button>
        )}
        {canCancel && !exam.cancelled_at && !exam.released_at && (
          <button
            type="button"
            onClick={() => {
              const reason = window.prompt(tr("Cancel this exam? You can say why (optional)."), "");
              if (reason !== null) act({ action: "cancel", id: exam.id, reason });
            }}
            className="text-red-700 dark:text-red-300 underline underline-offset-2"
          >
            {tr("Cancel exam")}
          </button>
        )}
        <button type="button" onClick={() => openLog()} className="text-ink-muted underline underline-offset-2">
          {showLog ? tr("Hide changes") : tr("Changes")}
        </button>
      </div>
      {showLog && (
        <ol className="mt-2 ms-1 border-s-2 border-surface-border ps-3 space-y-1 text-[12px]">
          {log === null ? (
            <li className="text-ink-muted">{tr("Loading…")}</li>
          ) : log.length === 0 ? (
            <li className="text-ink-muted">{tr("No changes recorded.")}</li>
          ) : (
            log.map((c) => (
              <li key={c.id}>
                <span className="text-ink-muted tabular-nums">{new Date(c.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>{" "}
                <span className="text-ink">{c.change}</span>
                {c.changed_by_name && <span className="text-ink-muted"> — {c.changed_by_name}</span>}
              </li>
            ))
          )}
        </ol>
      )}
    </li>
  );
}
