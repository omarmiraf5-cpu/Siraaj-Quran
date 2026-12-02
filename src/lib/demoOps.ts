import { DEMO_ATTENDANCE, DEMO_STUDENTS, DEMO_TEACHER_NAME, DEMO_TODAY } from "@/data/demo";
import { checkReport, covers, isAbsence, pastCutoff, stillOpen, takesInToday, TIME, type AbsenceReport, type Reason } from "@/lib/absence";
import { DEFAULT_REMINDER_DAYS, okReminderDays } from "@/lib/exams";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";

/**
 * The sample portal's answers to the absence report, away list, settings,
 * exam, report and audit routes: the same shapes as the server's, from
 * sample data kept in this browser, so every page can be tried without a
 * school.
 */

export type DemoOpsRole = "teacher" | "admin" | "parent";
type Excused = "excused" | "excused_by_name" | "excused_at";

const KEY = "demo_ops_v1";
export const DEMO_OPS_TODAY = DEMO_TODAY;
/** The sample parent is Amina's and Omar's. */
export const DEMO_PARENT_CHILDREN = ["s1", "s2"];
export const DEMO_PARENT_NAME = "Hodan Warsame";
export const DEMO_OFFICE_NAME = "Khalid Nur";

export interface DemoAudit {
  id: string;
  actor_name: string;
  action: string;
  subject: string | null;
  summary: string;
  created_at: string;
}

export interface DemoOpsState {
  reports: Array<Omit<AbsenceReport, "student_name" | "halaqa" | "teacher" | Excused> & Partial<Pick<AbsenceReport, Excused>>>;
  details: Record<string, { arrived_at: string | null; late_reason: Reason | null; left_at: string | null; left_reason: Reason | null }>;
  settings: { attendance_emails: boolean; exams_enabled: boolean; absence_report_cutoff?: string | null; exam_reminder_days?: number };
  audit: DemoAudit[];
  codes?: Array<{ profile_id: string; name: string; phone: string | null; code: string; pin: string; children: Array<{ id: string; name: string }>; active: boolean; created_at: string }>;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const at = (date: string, time: string) => `${date}T${time}:00.000Z`;

function seed(): DemoOpsState {
  const t = DEMO_OPS_TODAY;
  return {
    reports: [
      {
        id: "ar1", student_id: "s2", kind: "full_day", start_date: t, end_date: t, arrive_time: null, leave_time: null, return_time: null,
        reason: "sick", note: "He has a fever since last night.", reported_by_name: DEMO_PARENT_NAME, seen_at: null, seen_by_name: null,
        cancelled_at: null, created_at: at(t, "07:10"), updated_at: at(t, "07:10"),
      },
      {
        id: "ar2", student_id: "s5", kind: "late", start_date: t, end_date: t, arrive_time: "10:15", leave_time: null, return_time: null,
        reason: "appointment", note: "Dentist at 9.", reported_by_name: "Sahra Mohamed", seen_at: at(t, "08:05"), seen_by_name: DEMO_TEACHER_NAME,
        cancelled_at: null, created_at: at(addDays(t, -1), "19:40"), updated_at: at(addDays(t, -1), "19:40"),
      },
      {
        id: "ar3", student_id: "s1", kind: "early_pickup", start_date: addDays(t, 2), end_date: addDays(t, 2), arrive_time: null, leave_time: "13:30", return_time: null,
        reason: "family", note: "Family wedding.", reported_by_name: DEMO_PARENT_NAME, seen_at: null, seen_by_name: null,
        cancelled_at: null, created_at: at(t, "06:55"), updated_at: at(t, "06:55"),
      },
    ],
    details: { s4: { arrived_at: null, late_reason: null, left_at: null, left_reason: null }, s7: { arrived_at: "09:25", late_reason: "other", left_at: null, left_reason: null }, s6: { arrived_at: null, late_reason: null, left_at: "12:40", left_reason: "sick" } },
    settings: { attendance_emails: true, exams_enabled: true, absence_report_cutoff: "09:00", exam_reminder_days: DEFAULT_REMINDER_DAYS },
    audit: [
      { id: "au1", actor_name: DEMO_TEACHER_NAME, action: "attendance.changed", subject: "Yusuf Ahmed", summary: `${addDays(t, -1)}: present → late`, created_at: at(addDays(t, -1), "09:40") },
      { id: "au2", actor_name: DEMO_OFFICE_NAME, action: "password.reset", subject: "Ms. Farah", summary: "Sent a password reset email", created_at: at(addDays(t, -2), "15:02") },
      { id: "au3", actor_name: DEMO_PARENT_NAME, action: "absence_report.created", subject: "Omar Warsame", summary: "Away all day, today", created_at: at(t, "07:10") },
    ],
  };
}

export function loadOps(): DemoOpsState {
  const s = readDemoStore<DemoOpsState | null>(KEY, null);
  return s && Array.isArray(s.reports) ? s : seed();
}
export function saveOps(s: DemoOpsState) {
  writeDemoStore(KEY, s);
}
export function demoAudit(s: DemoOpsState, actor: string, action: string, subject: string | null, summary: string) {
  s.audit.unshift({ id: `au${Date.now()}${Math.random().toString(36).slice(2, 6)}`, actor_name: actor, action, subject, summary, created_at: new Date().toISOString() });
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const demoStudent = (id: string) => DEMO_STUDENTS.find((s) => s.id === id);
export const actorName = (role: DemoOpsRole) => (role === "admin" ? DEMO_OFFICE_NAME : role === "parent" ? DEMO_PARENT_NAME : DEMO_TEACHER_NAME);

function named(r: DemoOpsState["reports"][number]): AbsenceReport {
  const s = demoStudent(r.student_id);
  return { excused: null, excused_by_name: null, excused_at: null, ...r, student_name: s?.name ?? "", halaqa: s?.halaqa ?? null, teacher: DEMO_TEACHER_NAME };
}

/** The sample school's settings, with what a browser that kept older ones lacks. */
export function demoSettings(s: DemoOpsState) {
  return {
    attendance_emails: s.settings.attendance_emails,
    exams_enabled: s.settings.exams_enabled,
    absence_report_cutoff: s.settings.absence_report_cutoff === undefined ? "09:00" : s.settings.absence_report_cutoff,
    exam_reminder_days: s.settings.exam_reminder_days ?? DEFAULT_REMINDER_DAYS,
  };
}
const CLOSED = "Reports for today are closed. Please call the school office.";
const nowClock = () => new Date().toTimeString().slice(0, 5);

export function demoOpsFetch(role: DemoOpsRole) {
  return async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input, "https://demo.local");
    const path = url.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const s = loadOps();
    const today = DEMO_OPS_TODAY;
    const me = actorName(role);

    // ── Settings ──
    if (path === "/api/school-settings") {
      if (method === "PATCH") {
        if (role !== "admin") return json({ error: "Only the office can change this" }, 403);
        const said: string[] = [];
        for (const k of ["attendance_emails", "exams_enabled"] as const) {
          if (typeof body[k] === "boolean") {
            s.settings[k] = body[k];
            said.push(`${k === "attendance_emails" ? "Absent and late emails to parents" : "Quarterly exams"}: ${body[k] ? "on" : "off"}`);
          }
        }
        if ("absence_report_cutoff" in body) {
          const v = body.absence_report_cutoff;
          if (v !== null && v !== "" && !(typeof v === "string" && TIME.test(v))) return json({ error: "Choose a time for the cutoff" }, 400);
          s.settings.absence_report_cutoff = v || null;
          said.push(v ? `Parents' reports for today close at ${v}` : "Parents' reports for today: no cutoff");
        }
        if ("exam_reminder_days" in body) {
          const n = Number(body.exam_reminder_days);
          if (!okReminderDays(n)) return json({ error: "The reminder can go 1 to 14 days before" }, 400);
          s.settings.exam_reminder_days = n;
          said.push(`Exam reminders: ${n === 1 ? "the day before" : `${n} days before`}`);
        }
        if (said.length === 0) return json({ error: "Nothing to change" }, 400);
        demoAudit(s, me, "settings.changed", null, said.join("; "));
        saveOps(s);
      }
      return json(demoSettings(s));
    }

    // ── Absence reports ──
    if (path === "/api/absence-reports" && method === "GET") {
      if (role === "parent") {
        const { absence_report_cutoff: cutoff } = demoSettings(s);
        return json({
          today,
          cutoff,
          closed_today: pastCutoff(cutoff, nowClock()),
          children: DEMO_PARENT_CHILDREN.map((id) => ({ id, name: demoStudent(id)?.name ?? id })),
          reports: s.reports.filter((r) => DEMO_PARENT_CHILDREN.includes(r.student_id)).sort((a, b) => b.start_date.localeCompare(a.start_date)).map(named),
        });
      }
      const date = url.searchParams.get("date") ?? today;
      return json({ today, date, reports: s.reports.filter((r) => covers(r, date)).map(named) });
    }
    if (path === "/api/absence-reports" && method === "POST") {
      const c = checkReport(body, today);
      if (!c.ok) return json({ error: c.error }, 400);
      if (!DEMO_PARENT_CHILDREN.includes(c.value.student_id)) return json({ error: "You can only report for your own children" }, 403);
      if (takesInToday(c.value, today) && pastCutoff(demoSettings(s).absence_report_cutoff, nowClock())) return json({ error: CLOSED }, 400);
      const now = new Date().toISOString();
      const row = { ...c.value, id: `ar${Date.now()}`, reported_by_name: DEMO_PARENT_NAME, seen_at: null, seen_by_name: null, cancelled_at: null, created_at: now, updated_at: now };
      s.reports.push(row);
      demoAudit(s, me, "absence_report.created", demoStudent(row.student_id)?.name ?? null, `${row.kind}, ${row.start_date}`);
      saveOps(s);
      return json({ report: named(row) });
    }
    const one = path.match(/^\/api\/absence-reports\/([^/]+)$/);
    if (one) {
      const r = s.reports.find((x) => x.id === one[1]);
      if (!r) return json({ error: "That report isn't there any more" }, 404);
      const now = new Date().toISOString();
      const closed = pastCutoff(demoSettings(s).absence_report_cutoff, nowClock());
      if (method === "PATCH" && body.seen === true) {
        if (role === "parent") return json({ error: "Only the child's teachers can mark it seen" }, 403);
        r.seen_at = now;
        r.seen_by_name = me;
      } else if (method === "PATCH" && typeof body.excused === "boolean") {
        if (role !== "admin") return json({ error: "Only the office can say whether an absence is excused" }, 403);
        if (r.cancelled_at) return json({ error: "The parent cancelled this report" }, 400);
        if (!isAbsence(r.kind)) return json({ error: "Only a day away can be excused or not" }, 400);
        Object.assign(r, { excused: body.excused, excused_by_name: me, excused_at: now }, r.seen_at ? {} : { seen_at: now, seen_by_name: me });
        demoAudit(s, me, body.excused ? "absence_report.excused" : "absence_report.not_excused", demoStudent(r.student_id)?.name ?? null, `${r.kind}, ${r.start_date}`);
      } else if (method === "PATCH") {
        if (role !== "parent") return json({ error: "Only the child's parents can change it" }, 403);
        if (!stillOpen(r, today)) return json({ error: "This report's day has passed, so it can't be changed" }, 400);
        const c = checkReport({ ...body, student_id: r.student_id }, today);
        if (!c.ok) return json({ error: c.error }, 400);
        if (closed && (takesInToday(r, today) || takesInToday(c.value, today))) return json({ error: CLOSED }, 400);
        Object.assign(r, c.value, { seen_at: null, seen_by_name: null, updated_at: now });
        demoAudit(s, me, "absence_report.changed", demoStudent(r.student_id)?.name ?? null, `Now: ${r.kind}, ${r.start_date}`);
      } else if (method === "DELETE") {
        if (role !== "parent") return json({ error: "Only the child's parents can cancel it" }, 403);
        if (!stillOpen(r, today)) return json({ error: "This report's day has passed, so it can't be cancelled" }, 400);
        if (closed && takesInToday(r, today)) return json({ error: CLOSED }, 400);
        r.cancelled_at = now;
        r.updated_at = now;
        demoAudit(s, me, "absence_report.cancelled", demoStudent(r.student_id)?.name ?? null, `${r.kind}, ${r.start_date}`);
      }
      saveOps(s);
      return json({ report: named(r) });
    }

    // ── Who's away on a day ──
    if (path === "/api/attendance/day" && method === "GET") {
      const date = url.searchParams.get("date") ?? today;
      const marks = DEMO_STUDENTS.flatMap((st) => {
        const day = (DEMO_ATTENDANCE[st.id] ?? []).find((d) => d.date === date);
        const d = date === today ? s.details[st.id] : undefined;
        if (!day || (day.status === "present" && !d?.left_at)) return [];
        return [{
          student_id: st.id, student_name: st.name, halaqa: st.halaqa, teacher: DEMO_TEACHER_NAME, status: day.status,
          arrived_at: day.status === "late" ? d?.arrived_at ?? null : null, late_reason: day.status === "late" ? d?.late_reason ?? null : null,
          left_at: d?.left_at ?? null, left_reason: d?.left_reason ?? null,
        }];
      });
      return json({ today, date, reports: s.reports.filter((r) => covers(r, date)).map(named), marks });
    }

    // ── The attendance export ──
    if (path === "/api/attendance/export" && method === "GET") {
      const halaqaNames = [...new Set(DEMO_STUDENTS.map((st) => st.halaqa))];
      const halaqas = halaqaNames.map((name, i) => ({ id: `h${i + 1}`, name }));
      if (url.searchParams.get("options") === "1") return json({ today, school: "Sample School", halaqas });
      const from = url.searchParams.get("from") ?? today;
      const to = url.searchParams.get("to") ?? today;
      const h = halaqas.find((x) => x.id === url.searchParams.get("halaqa"));
      const one = url.searchParams.get("student");
      const students = DEMO_STUDENTS.filter((st) => (!h || st.halaqa === h.name) && (!one || st.id === one));
      const marks = students.flatMap((st) =>
        (DEMO_ATTENDANCE[st.id] ?? [])
          .filter((d) => d.date >= from && d.date <= to)
          .map((d) => {
            const det = d.date === today ? s.details[st.id] : undefined;
            return {
              student_id: st.id, date: d.date, status: d.status,
              arrived_at: d.status === "late" ? det?.arrived_at ?? null : null, late_reason: d.status === "late" ? det?.late_reason ?? null : null,
              left_at: det?.left_at ?? null, left_reason: det?.left_reason ?? null,
            };
          })
      ).sort((a, b) => a.date.localeCompare(b.date));
      return json({ school: "Sample School", from, to, students: students.map((st) => ({ id: st.id, name: st.name, halaqa: st.halaqa, teacher: DEMO_TEACHER_NAME })), marks });
    }

    // ── Parents without email ──
    if (path === "/api/parent-codes") {
      if (role !== "admin") return json({ error: "This page isn't available for your account" }, 403);
      const students = DEMO_STUDENTS.map((st) => ({ id: st.id, name: st.name, halaqa: st.halaqa }));
      const pin = () => String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
      const code = () => Array.from({ length: 7 }, () => "ACDEFGHJKMNPQRTUVWXY34679"[Math.floor(Math.random() * 25)]).join("");
      s.codes ??= [{ profile_id: "pc1", name: "Maryan Abdi", phone: "780 555 0142", code: "KQ7HMTA", pin: "493017", children: [{ id: "s3", name: "Safia Abdi" }], active: true, created_at: `${addDays(today, -6)}T10:00:00.000Z` }];
      if (method === "POST") {
        const ids: string[] = Array.isArray(body.student_ids) ? body.student_ids : [];
        if (String(body.name ?? "").trim().length < 2) return json({ error: "Type the parent's name" }, 400);
        if (ids.length === 0) return json({ error: "Choose their children" }, 400);
        const p = { profile_id: `pc${Date.now()}`, name: String(body.name).trim(), phone: String(body.phone ?? "").trim() || null, code: code(), pin: pin(), children: ids.map((id) => ({ id, name: demoStudent(id)?.name ?? id })), active: true, created_at: new Date().toISOString() };
        s.codes.push(p);
        demoAudit(s, me, "parent_code.created", p.name, `Family-code login for ${p.children.map((c) => c.name).join(", ")}`);
        saveOps(s);
        return json({ parent: p });
      }
      if (method === "PATCH") {
        const p = s.codes.find((x) => x.profile_id === body.profile_id);
        if (!p) return json({ error: "That family code isn't at this school" }, 404);
        p.pin = pin();
        demoAudit(s, me, "password.reset", p.name, "New PIN for a family-code login");
        saveOps(s);
        return json({ parent: p });
      }
      saveOps(s);
      return json({ parents: s.codes, students, school: "Sample School" });
    }

    // ── The audit log ──
    if (path === "/api/audit" && method === "GET") {
      if (role !== "admin") return json({ error: "Only the office can read the audit log" }, 403);
      return json({ entries: [...s.audit].sort((a, b) => b.created_at.localeCompare(a.created_at)) });
    }

    // ── Exams and reports ──
    // Loaded when first asked for: it reads this module's constants as it loads.
    const { demoExamsRoute } = await import("@/lib/demoExams");
    const exams = await demoExamsRoute(role, path, method, url, body);
    if (exams) return exams;

    return json({ error: "Not in the sample school" }, 404);
  };
}
