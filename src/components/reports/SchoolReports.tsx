"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import { EmptyNote, LoadingNote, SectionCard } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { downloadWorkbook, esc, printDocument, printedOn } from "@/lib/exportFiles";
import { printReportCards, resultsPdf, resultsWorkbook } from "@/lib/examPrint";
import { PeriodPicker, field, useStaffExams } from "@/components/exams/ExamParts";

interface Counts {
  present: number;
  late: number;
  absent: number;
  excused: number;
}
interface HalaqaRow {
  name: string;
  students: number;
  attendance: Counts;
  exams: number;
  passed: number;
  average: number | null;
}
interface TeacherRow extends Omit<HalaqaRow, "name"> {
  id: string;
  name: string;
  halaqas: string[];
  days_marked: number;
  recitations: number;
  recitation_students: number;
  juz_tests: { passed: number; failed: number };
  own_days: { worked: number; absent: number };
  halaqa_rows: HalaqaRow[];
}
interface Monthly {
  month: string;
  school: string;
  teachers: TeacherRow[];
}

const rate = (c: Counts) => {
  const d = c.present + c.late + c.absent + c.excused;
  return d ? Math.round(((c.present + c.late) / d) * 100) : null;
};
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The office's reports: each month by teacher, and each exam period's results and report cards. */
export function SchoolReports() {
  const { tr } = useLanguage();
  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-10">
      <PortalHero eyebrow={tr("Reports")} title={tr("Monthly and exam reports")} />
      <MonthlyByTeacher />
      <ExamResultReports />
    </div>
  );
}

function MonthlyByTeacher() {
  const { tr } = useLanguage();
  const { mode, api } = useOpsApi("admin");
  const [month, setMonth] = useState("");
  const [data, setData] = useState<Monthly | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(
    async (m: string) => {
      setData(null);
      setError("");
      try {
        const d = await callOps<Monthly>(api, `/api/reports/monthly${m ? `?month=${m}` : ""}`);
        setData(d);
        setMonth(d.month);
      } catch (e) {
        setError(tr((e as Error).message));
      }
    },
    [api, tr]
  );
  useEffect(() => {
    if (mode !== "loading") load("");
  }, [mode, load]);

  const monthName = (m: string) => `${tr(MONTHS[Number(m.slice(5, 7)) - 1])} ${m.slice(0, 4)}`;
  const blocked = () => setError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."));

  const excel = async () => {
    if (!data) return;
    await downloadWorkbook(`${data.school} monthly report ${data.month}`, [
      {
        name: tr("By teacher"),
        columns: [
          tr("Teacher"), tr("Halaqas"), tr("Students"), tr("Days register taken"), tr("Present"), tr("Late"), tr("Absent"), tr("Excused"), tr("Attendance %"),
          tr("Recitations heard"), tr("Students heard"), tr("Juz tests passed"), tr("Juz tests not passed"), tr("Exams marked"), tr("Exams passed"), tr("Average exam score"), tr("Days signed in"), tr("Days absent"),
        ],
        widths: [22, 30, 10, 12, 9, 8, 9, 9, 12, 12, 12, 12, 14, 12, 12, 14, 12, 10],
        rows: data.teachers.map((t) => [
          t.name, t.halaqas.join(", "), t.students, t.days_marked, t.attendance.present, t.attendance.late, t.attendance.absent, t.attendance.excused, rate(t.attendance),
          t.recitations, t.recitation_students, t.juz_tests.passed, t.juz_tests.failed, t.exams, t.passed, t.average, t.own_days.worked, t.own_days.absent,
        ]),
      },
      {
        name: tr("By halaqa"),
        columns: [tr("Halaqa"), tr("Teacher"), tr("Students"), tr("Present"), tr("Late"), tr("Absent"), tr("Excused"), tr("Attendance %"), tr("Exams marked"), tr("Exams passed"), tr("Average exam score")],
        widths: [24, 22, 10, 9, 8, 9, 9, 12, 12, 12, 14],
        rows: data.teachers.flatMap((t) =>
          t.halaqa_rows.map((h) => [h.name, t.name, h.students, h.attendance.present, h.attendance.late, h.attendance.absent, h.attendance.excused, rate(h.attendance), h.exams, h.passed, h.average])
        ),
      },
    ]);
  };

  const pdf = () => {
    if (!data) return;
    const html = `
      <div class="school">${esc(data.school)}</div>
      <h1>${esc(tr("Monthly report"))}</h1>
      <p class="sub">${esc(monthName(data.month))} · ${esc(tr("By teacher"))}</p>
      <table><thead><tr><th>${esc(tr("Teacher"))}</th><th class="n">${esc(tr("Students"))}</th><th class="n">${esc(tr("Days register taken"))}</th><th class="n">${esc(tr("Attendance %"))}</th><th class="n">${esc(tr("Absent"))}</th><th class="n">${esc(tr("Late"))}</th><th class="n">${esc(tr("Recitations heard"))}</th><th class="n">${esc(tr("Juz tests"))}</th><th class="n">${esc(tr("Exams"))}</th><th class="n">${esc(tr("Days signed in"))}</th></tr></thead>
      <tbody>${data.teachers
        .map(
          (t) => `<tr><td><strong>${esc(t.name)}</strong>${t.halaqas.length ? `<br><span class="muted">${esc(t.halaqas.join(", "))}</span>` : ""}</td>
          <td class="n">${t.students}</td><td class="n">${t.days_marked}</td><td class="n">${pct(rate(t.attendance))}</td><td class="n">${t.attendance.absent}</td><td class="n">${t.attendance.late}</td>
          <td class="n">${t.recitations}</td><td class="n">${t.juz_tests.passed}/${t.juz_tests.passed + t.juz_tests.failed}</td>
          <td class="n">${t.exams ? `${t.passed}/${t.exams}${t.average !== null ? ` · ${t.average}` : ""}` : "—"}</td><td class="n">${t.own_days.worked}</td></tr>`
        )
        .join("")}</tbody></table>
      <h2>${esc(tr("By halaqa"))}</h2>
      <table><thead><tr><th>${esc(tr("Halaqa"))}</th><th>${esc(tr("Teacher"))}</th><th class="n">${esc(tr("Students"))}</th><th class="n">${esc(tr("Attendance %"))}</th><th class="n">${esc(tr("Absent"))}</th><th class="n">${esc(tr("Late"))}</th><th class="n">${esc(tr("Exams passed"))}</th><th class="n">${esc(tr("Average exam score"))}</th></tr></thead>
      <tbody>${data.teachers
        .flatMap((t) =>
          t.halaqa_rows.map(
            (h) =>
              `<tr><td>${esc(h.name)}</td><td>${esc(t.name)}</td><td class="n">${h.students}</td><td class="n">${pct(rate(h.attendance))}</td><td class="n">${h.attendance.absent}</td><td class="n">${h.attendance.late}</td><td class="n">${h.exams ? `${h.passed}/${h.exams}` : "—"}</td><td class="n">${h.average ?? "—"}</td></tr>`
          )
        )
        .join("")}</tbody></table>
      <p class="foot">${esc(printedOn())}</p>`;
    if (!printDocument(`${tr("Monthly report")} · ${monthName(data.month)}`, html, { printLabel: tr("Print / Save as PDF"), closeLabel: tr("Close") })) blocked();
  };

  return (
    <SectionCard title={tr("Monthly report by teacher")} note={data ? monthName(data.month) : undefined}>
      <div className="flex flex-wrap items-end gap-2 mb-3">
        <label className="block">
          <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Month")}</span>
          <input type="month" value={month} onChange={(e) => e.target.value && load(e.target.value)} className={field} />
        </label>
        <button type="button" disabled={!data} onClick={excel} className="btn btn-secondary">
          {tr("Excel")}
        </button>
        <button type="button" disabled={!data} onClick={pdf} className="btn btn-secondary">
          {tr("PDF")}
        </button>
      </div>
      {error && <p className="text-[13px] text-red-700 dark:text-red-300 mb-2">{error}</p>}
      {!data ? (
        !error && <LoadingNote rows={3} />
      ) : data.teachers.length === 0 ? (
        <EmptyNote>{tr("No teachers yet.")}</EmptyNote>
      ) : (
        <ul className="space-y-2.5">
          {data.teachers.map((t) => (
            <li key={t.id} className="rounded-2xl border border-surface-border">
              <button type="button" onClick={() => setOpen(open === t.id ? null : t.id)} className="w-full text-start p-3" aria-expanded={open === t.id}>
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-semibold text-[15px] text-ink">{t.name}</span>
                  <span className="text-[12px] text-ink-muted">{t.halaqas.join(", ") || tr("No halaqa")}</span>
                </span>
                <span className="mt-2 grid grid-cols-3 sm:grid-cols-7 gap-1.5">
                  <Figure label={tr("Students")} value={t.students} />
                  <Figure label={tr("Register days")} value={t.days_marked} />
                  <Figure label={tr("Attendance")} value={pct(rate(t.attendance))} />
                  <Figure label={tr("Recitations")} value={t.recitations} />
                  <Figure label={tr("Juz tests")} value={t.juz_tests.passed + t.juz_tests.failed ? `${t.juz_tests.passed}/${t.juz_tests.passed + t.juz_tests.failed}` : "—"} />
                  <Figure label={tr("Exams")} value={t.exams ? `${t.passed}/${t.exams}${t.average !== null ? ` · ${t.average}` : ""}` : "—"} />
                  <Figure label={tr("Signed in")} value={t.own_days.worked} />
                </span>
              </button>
              {open === t.id && t.halaqa_rows.length > 0 && (
                <ul className="border-t border-surface-border divide-y divide-surface-border text-[13px]">
                  {t.halaqa_rows.map((h) => (
                    <li key={h.name} className="px-3 py-2 flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                      <span className="font-semibold text-ink-body">
                        {h.name} <span className="font-normal text-ink-muted">· {tr("{count} students", { count: h.students })}</span>
                      </span>
                      <span className="tabular-nums text-ink-body">
                        {pct(rate(h.attendance))} <span className="text-ink-muted">({tr("{absent} absent, {late} late", { absent: h.attendance.absent, late: h.attendance.late })})</span>
                        {h.exams > 0 && <> · {tr("Exams")} {h.passed}/{h.exams}{h.average !== null ? ` · ${h.average}` : ""}</>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && data.teachers.length > 0 && (
        <p className="text-[11px] text-ink-muted mt-2">{tr("Tap a teacher to see each of their halaqas. Exams: passed / marked · average score.")}</p>
      )}
    </SectionCard>
  );
}

function Figure({ label, value }: { label: string; value: string | number }) {
  return (
    <span className="rounded-xl bg-surface-bg-warm px-2 py-1.5 block">
      <span className="block text-[15px] font-semibold text-ink tabular-nums">{value}</span>
      <span className="block text-[10.5px] leading-tight text-ink-muted">{label}</span>
    </span>
  );
}

function ExamResultReports() {
  const { tr } = useLanguage();
  const x = useStaffExams("admin");
  const [error, setError] = useState("");
  useEffect(() => {
    x.wantCards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const data = x.data;
  const period = data?.period ?? null;
  const live = (data?.exams ?? []).filter((e) => !e.cancelled_at);
  const blocked = () => setError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."));
  return (
    <SectionCard title={tr("Exam results")} note={period?.name}>
      {!data ? (
        <LoadingNote rows={2} />
      ) : !data.enabled || !period ? (
        <EmptyNote>{tr("No exam periods yet. Quarterly exams are set up on the Exams page.")}</EmptyNote>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <PeriodPicker periods={data.periods} value={period.id} onChange={x.choosePeriod} />
            <button type="button" disabled={live.length === 0} onClick={() => resultsWorkbook(data.school, period, live, tr)} className="btn btn-secondary">
              {tr("Excel")}
            </button>
            <button type="button" disabled={live.length === 0} onClick={() => resultsPdf(data.school, period, live, tr) || blocked()} className="btn btn-secondary">
              {tr("PDF")}
            </button>
            <button
              type="button"
              disabled={live.length === 0 || !data.attendance}
              onClick={() => printReportCards(data.school, period, data.students, live, data.attendance, tr) || blocked()}
              className="btn btn-primary"
            >
              {tr("Print all report cards")}
            </button>
          </div>
          <p className="text-[12px] text-ink-muted mt-2">
            {tr("{count} Juz exams · {marked} marked · {released} released to parents", {
              count: live.length,
              marked: live.filter((e) => e.score !== null || e.absent).length,
              released: live.filter((e) => e.released_at).length,
            })}
          </p>
          {(error || x.error) && <p className="text-[13px] text-red-700 dark:text-red-300 mt-2">{error || x.error}</p>}
        </>
      )}
    </SectionCard>
  );
}
