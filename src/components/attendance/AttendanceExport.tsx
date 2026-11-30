"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { SectionCard } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { useSchoolSwitches } from "@/hooks/useSchoolSwitches";
import { REASON_LABEL, type Reason } from "@/lib/absence";
import { downloadWorkbook, esc, openPrintWindow, printDocument, printedOn } from "@/lib/exportFiles";

const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-[14px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

interface Mark {
  student_id: string;
  date: string;
  status: "present" | "late" | "absent" | "excused";
  arrived_at: string | null;
  late_reason: Reason | null;
  left_at: string | null;
  left_reason: Reason | null;
}
interface Student {
  id: string;
  name: string;
  halaqa: string | null;
  teacher: string | null;
}
interface Totals {
  present: number;
  late: number;
  absent: number;
  excused: number;
  left: number;
  marked: number;
  rate: number | null;
}

function totalsOf(marks: Mark[]): Totals {
  const t = { present: 0, late: 0, absent: 0, excused: 0, left: 0, marked: marks.length, rate: null as number | null };
  for (const m of marks) {
    t[m.status]++;
    if (m.left_at) t.left++;
  }
  // Excused days don't count against a child.
  const counted = t.present + t.late + t.absent;
  t.rate = counted ? Math.round(((t.present + t.late) / counted) * 100) : null;
  return t;
}

const firstOfMonth = (iso: string) => `${iso.slice(0, 8)}01`;

/**
 * The attendance for a span of days, a halaqa or one student, as an Excel
 * workbook (totals per student, and every mark with its times and reasons)
 * or a page to print or save as a PDF.
 */
export function AttendanceExport({ role }: { role: "admin" | "teacher" }) {
  const { tr } = useLanguage();
  const { mode, api } = useOpsApi(role);
  const [school, setSchool] = useState("");
  const [halaqas, setHalaqas] = useState<Array<{ id: string; name: string }>>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [halaqa, setHalaqa] = useState("");
  const [students, setStudents] = useState<Student[]>([]);
  const [student, setStudent] = useState("");
  const [busy, setBusy] = useState<"" | "excel" | "pdf">("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (mode === "loading") return;
    callOps<{ today: string; school: string; halaqas: Array<{ id: string; name: string }> }>(api, "/api/attendance/export?options=1")
      .then((r) => {
        setSchool(r.school);
        setHalaqas(r.halaqas);
        setFrom(firstOfMonth(r.today));
        setTo(r.today);
      })
      .catch((e) => setError(tr((e as Error).message)));
  }, [mode, api, tr]);

  // The students of the chosen halaqa, to pick one from.
  useEffect(() => {
    setStudent("");
    if (mode === "loading" || !halaqa || !from || !to) {
      setStudents([]);
      return;
    }
    callOps<{ students: Student[] }>(api, `/api/attendance/export?from=${from}&to=${from}&halaqa=${halaqa}`)
      .then((r) => setStudents(r.students))
      .catch(() => setStudents([]));
  }, [mode, api, halaqa]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchData = async () => {
    const qs = new URLSearchParams({ from, to, ...(halaqa ? { halaqa } : {}), ...(student ? { student } : {}) });
    return callOps<{ school: string; from: string; to: string; students: Student[]; marks: Mark[] }>(api, `/api/attendance/export?${qs}`);
  };
  const scope = () => [halaqas.find((h) => h.id === halaqa)?.name, students.find((s) => s.id === student)?.name].filter(Boolean).join(" · ");
  const label = (s: Mark["status"]) => tr(s === "present" ? "Present" : s === "late" ? "Late" : s === "absent" ? "Absent" : "Excused");
  const reason = (r: Reason | null) => (r ? tr(REASON_LABEL[r]) : "");

  const excel = async () => {
    setBusy("excel");
    setError("");
    try {
      const d = await fetchData();
      const byStudent = new Map<string, Mark[]>();
      for (const m of d.marks) byStudent.set(m.student_id, [...(byStudent.get(m.student_id) ?? []), m]);
      const names = new Map(d.students.map((s) => [s.id, s]));
      await downloadWorkbook(`${d.school || school} attendance ${d.from} to ${d.to}`, [
        {
          name: tr("Totals"),
          columns: [tr("Student"), tr("Halaqa"), tr("Teacher"), tr("Present"), tr("Late"), tr("Absent"), tr("Excused"), tr("Left early"), tr("Days marked"), tr("Attendance %")],
          widths: [28, 22, 20, 10, 8, 9, 9, 11, 12, 13],
          rows: d.students.map((s) => {
            const t = totalsOf(byStudent.get(s.id) ?? []);
            return [s.name, s.halaqa, s.teacher, t.present, t.late, t.absent, t.excused, t.left, t.marked, t.rate];
          }),
        },
        {
          name: tr("Every mark"),
          columns: [tr("Date"), tr("Student"), tr("Halaqa"), tr("Mark"), tr("Arrived at"), tr("Why late"), tr("Left early at"), tr("Why they left early")],
          widths: [12, 28, 22, 10, 11, 16, 13, 18],
          rows: d.marks.map((m) => [m.date, names.get(m.student_id)?.name ?? "", names.get(m.student_id)?.halaqa ?? "", label(m.status), m.arrived_at, reason(m.late_reason), m.left_at, reason(m.left_reason)]),
        },
      ]);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setBusy("");
    }
  };

  const pdf = async () => {
    setBusy("pdf");
    setError("");
    // Opened now, while the tap counts: an iPad blocks a window opened after loading.
    const win = openPrintWindow(tr("Preparing…"));
    try {
      const d = await fetchData();
      const byStudent = new Map<string, Mark[]>();
      for (const m of d.marks) byStudent.set(m.student_id, [...(byStudent.get(m.student_id) ?? []), m]);
      const names = new Map(d.students.map((s) => [s.id, s]));
      const all = totalsOf(d.marks);
      const notable = d.marks.filter((m) => m.status !== "present" || m.left_at);
      const html = `
        <div class="school">${esc(d.school || school)}</div>
        <h1>${esc(tr("Attendance"))}</h1>
        <p class="sub">${esc(d.from)} – ${esc(d.to)}${scope() ? ` · ${esc(scope())}` : ""} · ${esc(tr("{count} students", { count: d.students.length }))} · ${esc(tr("Attendance %"))}: ${all.rate ?? "—"}</p>
        <table>
          <thead><tr><th>${esc(tr("Student"))}</th><th>${esc(tr("Halaqa"))}</th><th class="n">${esc(tr("Present"))}</th><th class="n">${esc(tr("Late"))}</th><th class="n">${esc(tr("Absent"))}</th><th class="n">${esc(tr("Excused"))}</th><th class="n">${esc(tr("Left early"))}</th><th class="n">%</th></tr></thead>
          <tbody>${d.students
            .map((s) => {
              const t = totalsOf(byStudent.get(s.id) ?? []);
              return `<tr><td>${esc(s.name)}</td><td>${esc(s.halaqa)}</td><td class="n">${t.present}</td><td class="n">${t.late}</td><td class="n">${t.absent}</td><td class="n">${t.excused}</td><td class="n">${t.left}</td><td class="n">${t.rate ?? "—"}</td></tr>`;
            })
            .join("")}
          <tr><th>${esc(tr("Total"))}</th><th></th><th class="n">${all.present}</th><th class="n">${all.late}</th><th class="n">${all.absent}</th><th class="n">${all.excused}</th><th class="n">${all.left}</th><th class="n">${all.rate ?? "—"}</th></tr>
          </tbody>
        </table>
        ${
          notable.length
            ? `<h2>${esc(tr("Absences, late arrivals and early departures"))}</h2>
        <table><thead><tr><th>${esc(tr("Date"))}</th><th>${esc(tr("Student"))}</th><th>${esc(tr("Mark"))}</th><th>${esc(tr("Arrived at"))}</th><th>${esc(tr("Left early at"))}</th><th>${esc(tr("Reason"))}</th></tr></thead>
        <tbody>${notable
          .map(
            (m) =>
              `<tr><td>${esc(m.date)}</td><td>${esc(names.get(m.student_id)?.name)}</td><td>${esc(label(m.status))}</td><td>${esc(m.arrived_at)}</td><td>${esc(m.left_at)}</td><td>${esc([reason(m.late_reason), reason(m.left_reason)].filter(Boolean).join(" / "))}</td></tr>`
          )
          .join("")}</tbody></table>`
            : ""
        }
        <p class="foot">${esc(printedOn())}</p>`;
      if (!printDocument(`${tr("Attendance")} ${d.from} – ${d.to}`, html, { printLabel: tr("Print / Save as PDF"), closeLabel: tr("Close"), into: win })) {
        setError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."));
      }
    } catch (e) {
      win?.close();
      setError(tr((e as Error).message));
    } finally {
      setBusy("");
    }
  };

  return (
    <SectionCard title={tr("Export attendance")} note={tr("Excel or PDF, with totals per student")}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="block">
          <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("From")}</span>
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={field} />
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("To")}</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={field} />
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Halaqa")}</span>
          <select value={halaqa} onChange={(e) => setHalaqa(e.target.value)} className={field}>
            <option value="">{tr("All")}</option>
            {halaqas.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Student")}</span>
          <select value={student} disabled={!halaqa} onChange={(e) => setStudent(e.target.value)} className={field}>
            <option value="">{halaqa ? tr("Everyone in the halaqa") : tr("Choose a halaqa first")}</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="text-[13px] text-red-700 dark:text-red-300 mt-3">{error}</p>}
      <div className="flex flex-wrap gap-2 mt-4">
        <button type="button" disabled={!!busy || !from || !to} onClick={excel} className="btn btn-primary">
          {busy === "excel" ? tr("Preparing…") : tr("Download Excel")}
        </button>
        <button type="button" disabled={!!busy || !from || !to} onClick={pdf} className="btn btn-secondary">
          {busy === "pdf" ? tr("Preparing…") : tr("Print or save as PDF")}
        </button>
      </div>
    </SectionCard>
  );
}

/** The office's switch for the absent and late emails to parents. */
export function AttendanceEmailsSwitch() {
  const { tr } = useLanguage();
  const { mode, api } = useOpsApi("admin");
  const switches = useSchoolSwitches("admin");
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (switches.ready) setOn(switches.attendance_emails);
  }, [switches.ready, switches.attendance_emails]);
  const flip = async () => {
    if (on === null || mode === "loading") return;
    setError("");
    try {
      const r = await callOps<{ attendance_emails: boolean }>(api, "/api/school-settings", "PATCH", { attendance_emails: !on });
      setOn(r.attendance_emails);
    } catch (e) {
      setError(tr((e as Error).message));
    }
  };
  return (
    <div className="card-quiet p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[14px] text-ink">{tr("Email parents when their child is absent or late")}</p>
        <p className="text-[12px] text-ink-muted">{tr("Sent once, when today's register is saved. Parents also see it in their portal.")}</p>
        {error && <p className="text-[12px] text-red-700 dark:text-red-300">{error}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on === true}
        disabled={on === null}
        onClick={flip}
        className={`relative w-12 h-7 rounded-full transition-colors flex-shrink-0 ${on ? "bg-green-600" : "bg-slate-300 dark:bg-slate-600"}`}
      >
        <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow transition-all ${on ? "start-[22px]" : "start-0.5"}`} />
        <span className="sr-only">{tr("Email parents when their child is absent or late")}</span>
      </button>
    </div>
  );
}
