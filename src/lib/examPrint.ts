"use client";

import { downloadWorkbook, esc, printDocument, printedOn, type PrintWindow } from "@/lib/exportFiles";
import { STATUS_LABEL, examStatus, longDate, type Exam, type ExamPeriod } from "@/lib/exams";

/**
 * Report cards and the exam result report, made in the browser from what
 * the exams page has loaded: report cards as pages to print or save as
 * PDF; the result report as Excel or a PDF.
 */

type Tr = (s: string, v?: Record<string, string | number>) => string;

export interface CardStudent {
  id: string;
  name: string;
  halaqa: string | null;
  teacher: string | null;
}
export interface Counts {
  present: number;
  late: number;
  absent: number;
  excused: number;
}

const short = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");

/** A student's exams in a period, each Juz once, at its latest make-up. */
export function standing(exams: Exam[]): Array<{ first: Exam; last: Exam; tries: Exam[] }> {
  const live = exams.filter((e) => !e.cancelled_at);
  const firsts = live.filter((e) => !e.makeup_of || !live.some((x) => x.id === e.makeup_of)).sort((a, b) => a.juz - b.juz);
  return firsts.map((first) => {
    const tries = [first];
    for (;;) {
      const next = live.find((x) => x.makeup_of === tries[tries.length - 1].id);
      if (!next) break;
      tries.push(next);
    }
    return { first, last: tries[tries.length - 1], tries };
  });
}

/** The figures a report card and the result report agree on. */
export function summary(exams: Exam[], passMark: number) {
  const rows = standing(exams);
  const scored = rows.map((r) => r.last).filter((e) => e.score !== null);
  const passed = rows.filter((r) => examStatus(r.last, passMark) === "passed").length;
  const average = scored.length ? Math.round(scored.reduce((n, e) => n + (e.score ?? 0), 0) / scored.length) : null;
  return { juz: rows.length, passed, average, marked: rows.filter((r) => r.last.score !== null || r.last.absent).length };
}

const rate = (c: Counts) => {
  const days = c.present + c.late + c.absent + c.excused;
  return days ? Math.round(((c.present + c.late) / days) * 100) : null;
};

function resultCell(e: Exam, passMark: number, tr: Tr): string {
  const s = examStatus(e, passMark);
  if (s === "passed") return `<span class="pass">${esc(tr("Passed"))}</span>`;
  if (s === "failed") return `<span class="fail">${esc(tr("Not passed"))}</span>`;
  if (s === "absent") return `<span class="fail">${esc(tr("Absent"))}</span>`;
  return `<span class="muted">${esc(e.released_at || e.score !== null ? tr(STATUS_LABEL[s]) : tr("Awaiting result"))}</span>`;
}

function cardHtml(school: string, period: ExamPeriod, s: CardStudent, exams: Exam[], counts: Counts | undefined, tr: Tr): string {
  const rows = standing(exams);
  const sum = summary(exams, period.pass_mark);
  const att = counts ? rate(counts) : null;
  const lines = rows
    .flatMap((r) =>
      r.tries.map(
        (e, i) => `<tr>
          <td>${esc(tr("Juz {n}", { n: e.juz }))}${i > 0 ? ` <span class="muted">· ${esc(tr("make-up"))}</span>` : ""}</td>
          <td>${esc(short(e.exam_date))}</td>
          <td>${esc(e.examiner_name ?? "")}</td>
          <td class="n">${e.absent ? "—" : e.score === null ? "" : `${e.score}/100`}</td>
          <td>${resultCell(e, period.pass_mark, tr)}</td>
        </tr>${e.comment ? `<tr><td></td><td colspan="4" class="muted" style="font-style:italic">“${esc(e.comment)}”</td></tr>` : ""}`
      )
    )
    .join("");
  return `<section class="page">
    <div class="school">${esc(school)}</div>
    <h1>${esc(tr("Report card"))}</h1>
    <p class="sub">${esc(period.name)} · ${esc(short(period.starts_on))} – ${esc(short(period.ends_on))}</p>
    <table style="width:auto;margin:0 0 2mm"><tr><td class="muted">${esc(tr("Student"))}</td><td><strong>${esc(s.name)}</strong></td></tr>
      ${s.halaqa ? `<tr><td class="muted">${esc(tr("Halaqa"))}</td><td>${esc(s.halaqa)}</td></tr>` : ""}
      ${s.teacher ? `<tr><td class="muted">${esc(tr("Teacher"))}</td><td>${esc(s.teacher)}</td></tr>` : ""}</table>
    <div style="display:flex;gap:4mm;flex-wrap:wrap">
      <div class="box" style="flex:1;min-width:40mm"><div class="muted">${esc(tr("Average score"))}</div><div class="big">${sum.average === null ? "—" : `${sum.average}/100`}</div></div>
      <div class="box" style="flex:1;min-width:40mm"><div class="muted">${esc(tr("Juz passed"))}</div><div class="big">${sum.passed} / ${sum.juz}</div></div>
      <div class="box" style="flex:1;min-width:40mm"><div class="muted">${esc(tr("Attendance"))}</div><div class="big">${att === null ? "—" : `${att}%`}</div>
        ${counts ? `<div class="muted" style="font-size:9pt">${esc(tr("{present} present · {late} late · {absent} absent · {excused} excused", { ...counts }))}</div>` : ""}</div>
    </div>
    <h2>${esc(tr("Exams"))}</h2>
    ${rows.length ? `<table><thead><tr><th>${esc(tr("Juz"))}</th><th>${esc(tr("Date"))}</th><th>${esc(tr("Examiner"))}</th><th class="n">${esc(tr("Score"))}</th><th>${esc(tr("Result"))}</th></tr></thead><tbody>${lines}</tbody></table>` : `<p class="muted">${esc(tr("No exams this period."))}</p>`}
    <p class="muted" style="margin-top:3mm;font-size:9pt">${esc(tr("Pass mark: {n} out of 100", { n: period.pass_mark }))}</p>
    <div style="display:flex;gap:12mm;margin-top:14mm">
      <div style="flex:1;border-top:0.3mm solid #8a8d96;padding-top:1.5mm" class="muted">${esc(tr("Teacher"))}</div>
      <div style="flex:1;border-top:0.3mm solid #8a8d96;padding-top:1.5mm" class="muted">${esc(tr("Principal"))}</div>
      <div style="flex:1;border-top:0.3mm solid #8a8d96;padding-top:1.5mm" class="muted">${esc(tr("Parent"))}</div>
    </div>
    <p class="foot">${esc(printedOn())}</p>
  </section>`;
}

/** Report cards, one page each: for a parent their child's, for the office a whole period's. */
export function printReportCards(
  school: string,
  period: ExamPeriod,
  students: CardStudent[],
  exams: Exam[],
  attendance: Record<string, Counts> | undefined,
  tr: Tr,
  into?: PrintWindow | null
): boolean {
  const pages = students
    .map((s) => ({ s, mine: exams.filter((e) => e.student_id === s.id && e.period_id === period.id) }))
    .filter((x) => x.mine.length > 0)
    .map((x) => cardHtml(school, period, x.s, x.mine, attendance?.[x.s.id], tr))
    .join("");
  const title = students.length === 1 ? `${tr("Report card")} · ${students[0].name}` : `${tr("Report cards")} · ${period.name}`;
  return printDocument(title, pages || `<p>${esc(tr("No exams this period."))}</p>`, { printLabel: tr("Print / Save as PDF"), closeLabel: tr("Close"), into });
}

/** Per halaqa: how many sat, passed, missed, and the average. */
function byHalaqa(exams: Exam[], passMark: number) {
  const groups = new Map<string, { halaqa: string; teacher: string; exams: Exam[] }>();
  for (const e of exams.filter((x) => !x.cancelled_at)) {
    const k = e.halaqa ?? "—";
    const g = groups.get(k) ?? { halaqa: k, teacher: e.teacher ?? "", exams: [] };
    g.exams.push(e);
    groups.set(k, g);
  }
  return [...groups.values()]
    .sort((a, b) => a.halaqa.localeCompare(b.halaqa))
    .map((g) => {
      const students = new Set(g.exams.map((e) => e.student_id));
      const all = [...students].flatMap((id) => standing(g.exams.filter((e) => e.student_id === id)).map((r) => r.last));
      const scored = all.filter((e) => e.score !== null);
      const passed = all.filter((e) => examStatus(e, passMark) === "passed").length;
      const failed = all.filter((e) => examStatus(e, passMark) === "failed").length;
      const absent = all.filter((e) => e.absent).length;
      const average = scored.length ? Math.round(scored.reduce((n, e) => n + (e.score ?? 0), 0) / scored.length) : null;
      const done = passed + failed + absent;
      return { ...g, students: students.size, juz: all.length, passed, failed, absent, average, passRate: done ? Math.round((passed / done) * 100) : null };
    });
}

export async function resultsWorkbook(school: string, period: ExamPeriod, exams: Exam[], tr: Tr): Promise<void> {
  const live = exams.filter((e) => !e.cancelled_at).sort((a, b) => (a.halaqa ?? "").localeCompare(b.halaqa ?? "") || a.student_name.localeCompare(b.student_name) || a.juz - b.juz);
  const groups = byHalaqa(exams, period.pass_mark);
  await downloadWorkbook(`${school} ${period.name} exam results`, [
    {
      name: tr("By halaqa"),
      columns: [tr("Halaqa"), tr("Teacher"), tr("Students"), tr("Juz exams"), tr("Passed"), tr("Not passed"), tr("Absent"), tr("Average score"), tr("Pass rate %")],
      widths: [24, 22, 10, 11, 9, 11, 9, 14, 12],
      rows: groups.map((g) => [g.halaqa, g.teacher, g.students, g.juz, g.passed, g.failed, g.absent, g.average, g.passRate]),
    },
    {
      name: tr("Every exam"),
      columns: [tr("Student"), tr("Halaqa"), tr("Teacher"), tr("Juz"), tr("Make-up"), tr("Date"), tr("Time"), tr("Examiner"), tr("Score"), tr("Result"), tr("Released"), tr("Comment")],
      widths: [26, 20, 20, 6, 9, 12, 8, 20, 8, 12, 10, 40],
      rows: live.map((e) => [
        e.student_name,
        e.halaqa,
        e.teacher,
        e.juz,
        e.makeup_of ? tr("Yes") : "",
        e.exam_date,
        e.exam_time,
        e.examiner_name,
        e.score,
        tr(STATUS_LABEL[examStatus(e, period.pass_mark)]),
        e.released_at ? tr("Yes") : tr("No"),
        e.comment,
      ]),
    },
  ]);
}

export function resultsPdf(school: string, period: ExamPeriod, exams: Exam[], tr: Tr): boolean {
  const groups = byHalaqa(exams, period.pass_mark);
  const live = exams.filter((e) => !e.cancelled_at);
  const html = `
    <div class="school">${esc(school)}</div>
    <h1>${esc(tr("Exam results"))}</h1>
    <p class="sub">${esc(period.name)} · ${esc(longDate(period.starts_on))} – ${esc(longDate(period.ends_on))} · ${esc(tr("Pass mark: {n} out of 100", { n: period.pass_mark }))}</p>
    <h2>${esc(tr("By halaqa"))}</h2>
    <table><thead><tr><th>${esc(tr("Halaqa"))}</th><th>${esc(tr("Teacher"))}</th><th class="n">${esc(tr("Students"))}</th><th class="n">${esc(tr("Passed"))}</th><th class="n">${esc(tr("Not passed"))}</th><th class="n">${esc(tr("Absent"))}</th><th class="n">${esc(tr("Average"))}</th><th class="n">${esc(tr("Pass rate"))}</th></tr></thead>
    <tbody>${groups
      .map(
        (g) =>
          `<tr><td>${esc(g.halaqa)}</td><td>${esc(g.teacher)}</td><td class="n">${g.students}</td><td class="n">${g.passed}</td><td class="n">${g.failed}</td><td class="n">${g.absent}</td><td class="n">${g.average ?? "—"}</td><td class="n">${g.passRate === null ? "—" : `${g.passRate}%`}</td></tr>`
      )
      .join("")}</tbody></table>
    ${groups
      .map(
        (g) => `<h2>${esc(g.halaqa)}</h2>
      <table><thead><tr><th>${esc(tr("Student"))}</th><th>${esc(tr("Juz"))}</th><th>${esc(tr("Date"))}</th><th>${esc(tr("Examiner"))}</th><th class="n">${esc(tr("Score"))}</th><th>${esc(tr("Result"))}</th></tr></thead>
      <tbody>${live
        .filter((e) => (e.halaqa ?? "—") === g.halaqa)
        .sort((a, b) => a.student_name.localeCompare(b.student_name) || a.juz - b.juz)
        .map(
          (e) =>
            `<tr><td>${esc(e.student_name)}</td><td>${e.juz}${e.makeup_of ? ` <span class="muted">· ${esc(tr("make-up"))}</span>` : ""}</td><td>${esc(short(e.exam_date))}</td><td>${esc(e.examiner_name ?? "")}</td><td class="n">${e.absent ? "—" : e.score ?? ""}</td><td>${resultCell(e, period.pass_mark, tr)}</td></tr>`
        )
        .join("")}</tbody></table>`
      )
      .join("")}
    <p class="foot">${esc(printedOn())}</p>`;
  return printDocument(`${tr("Exam results")} · ${period.name}`, html, { printLabel: tr("Print / Save as PDF"), closeLabel: tr("Close") });
}
