import { DEMO_ATTENDANCE, DEMO_STUDENTS, DEMO_TEACHER_NAME } from "@/data/demo";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";
import { demoPassedJuz } from "@/lib/demoJuzTests";
import { examStatus, needsMakeup, type Exam, type ExamChange, type ExamPeriod } from "@/lib/exams";
import { DEMO_OFFICE_NAME, DEMO_OPS_TODAY, DEMO_PARENT_CHILDREN, actorName, demoAudit, json, loadOps, saveOps, type DemoOpsRole } from "@/lib/demoOps";

/**
 * The sample portal's exams and monthly reports: the same answers as
 * /api/exams, /api/exams/[id] and /api/reports/monthly, from a sample
 * school kept in this browser. Nothing is emailed; the counts say what
 * would have been.
 */

const KEY = "demo_exams_v1";
const ME = "t1";
const STAFF = [
  { id: "t1", name: DEMO_TEACHER_NAME, role: "teacher" as const },
  { id: "t2", name: "Ustadh Bilal", role: "teacher" as const },
  { id: "office", name: DEMO_OFFICE_NAME, role: "admin" as const },
];
/** Sample families with an email (Fatuma's parent has a family-code login instead). */
const EMAILED = new Set(["s1", "s2", "s3", "s4", "s5", "s6"]);
const SCHOOL = "Darul Arqam (sample)";

type Row = Omit<Exam, "student_name" | "halaqa" | "teacher" | "examiner_name">;
interface State {
  periods: ExamPeriod[];
  exams: Row[];
  changes: ExamChange[];
}

const T = DEMO_OPS_TODAY;
const day = (n: number) => {
  const d = new Date(`${T}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const stamp = (date: string, time = "12:00") => `${date}T${time}:00.000Z`;

function row(id: string, period_id: string, student_id: string, juz: number, more: Partial<Row> = {}): Row {
  return {
    id, period_id, student_id, juz, exam_date: null, exam_time: null, examiner_id: null, score: null, absent: false, comment: null,
    makeup_of: null, released_at: null, cancelled_at: null, marked_at: null, created_at: stamp(day(-40)), ...more,
  };
}

function seed(): State {
  const last = "dp2";
  const now = "dp3";
  const done = (date: string, examiner: string, score: number | null, comment: string | null = null, absent = false): Partial<Row> => ({
    exam_date: date, exam_time: "10:00", examiner_id: examiner, score, absent, comment, marked_at: stamp(date, "11:00"), released_at: stamp("2026-06-28"),
  });
  return {
    periods: [
      { id: now, name: "Term 3 2026", starts_on: "2026-07-01", ends_on: "2026-09-30", pass_mark: 70, created_at: stamp("2026-06-30") },
      { id: last, name: "Term 2 2026", starts_on: "2026-04-01", ends_on: "2026-06-30", pass_mark: 70, created_at: stamp("2026-03-30") },
    ],
    exams: [
      // Last term: all marked and released, with two make-ups.
      row("de1", last, "s1", 30, done("2026-06-14", "t2", 92, "Beautiful tajweed, very steady.")),
      row("de2", last, "s2", 30, done("2026-06-14", "t2", 64, "Needs more revision of the last ten surahs.")),
      row("de3", last, "s2", 30, { ...done("2026-06-24", "t1", 81, "Much better — well done."), makeup_of: "de2" }),
      row("de4", last, "s3", 29, done("2026-06-15", "t1", 88)),
      row("de5", last, "s4", 30, done("2026-06-15", "t2", null, null, true)),
      row("de6", last, "s4", 30, { ...done("2026-06-25", "t2", 75), makeup_of: "de5" }),
      row("de7", last, "s5", 28, done("2026-06-16", "t1", 95, "Excellent.")),
      row("de8", last, "s6", 30, done("2026-06-16", "t1", 71)),
      row("de9", last, "s7", 29, done("2026-06-17", "t2", 58, "Mixes up similar ayahs in Surah al-Mulk.")),
      // This term: some booked, two marked and waiting to be released, some still to book.
      row("df1", now, "s1", 29, { exam_date: day(3), exam_time: "10:00", examiner_id: "t2" }),
      row("df2", now, "s2", 29, { exam_date: T, exam_time: "09:00", examiner_id: ME }),
      row("df3", now, "s3", 28, { exam_date: T, exam_time: "09:20", examiner_id: ME, score: 86, comment: "Strong memorisation.", marked_at: stamp(T, "09:40") }),
      row("df4", now, "s4", 29),
      row("df5", now, "s5", 27),
      row("df6", now, "s5", 26),
      row("df7", now, "s6", 29, { exam_date: day(-1), exam_time: "11:00", examiner_id: "t2", score: 77, marked_at: stamp(day(-1), "11:30") }),
    ],
    changes: [
      { id: "dc1", exam_id: "df1", changed_by_name: DEMO_TEACHER_NAME, change: "Juz 29 chosen", created_at: stamp(day(-20)) },
      { id: "dc2", exam_id: "df1", changed_by_name: DEMO_OFFICE_NAME, change: `Booked for ${day(1)} at 10:00 with Ustadh Bilal`, created_at: stamp(day(-10)) },
      { id: "dc3", exam_id: "df1", changed_by_name: DEMO_OFFICE_NAME, change: `Booking changed from ${day(1)} at 10:00 with Ustadh Bilal to ${day(3)} at 10:00 with Ustadh Bilal`, created_at: stamp(day(-4)) },
      { id: "dc4", exam_id: "df3", changed_by_name: DEMO_TEACHER_NAME, change: "Marked 86/100; Comment added", created_at: stamp(T, "09:40") },
      { id: "dc5", exam_id: "de2", changed_by_name: DEMO_TEACHER_NAME, change: "Make-up set up", created_at: stamp("2026-06-18") },
    ],
  };
}

const load = (): State => {
  const s = readDemoStore<State | null>(KEY, null);
  return s && Array.isArray(s.exams) ? s : seed();
};
const save = (s: State) => writeDemoStore(KEY, s);

const student = (id: string) => DEMO_STUDENTS.find((s) => s.id === id);
const staffName = (id: string | null) => STAFF.find((p) => p.id === id)?.name ?? null;
const named = (r: Row): Exam => ({
  ...r,
  student_name: student(r.student_id)?.name ?? "A student",
  halaqa: student(r.student_id)?.halaqa ?? null,
  teacher: DEMO_TEACHER_NAME,
  examiner_name: staffName(r.examiner_id),
});
const withheld = (e: Exam): Exam => (e.released_at ? e : { ...e, score: null, absent: false, comment: null, marked_at: null });

type Counts = { present: number; late: number; absent: number; excused: number };

/** Attendance in a span: the sample register where it has days, a believable record where it doesn't. */
function counts(ids: string[], from: string, to: string): Record<string, Counts> {
  return Object.fromEntries(
    ids.map((id) => {
      const days = (DEMO_ATTENDANCE[id] ?? []).filter((d) => d.date >= from && d.date <= to);
      const c: Counts = { present: 0, late: 0, absent: 0, excused: 0 };
      for (const d of days) c[d.status] += 1;
      if (days.length === 0) {
        const n = Number(id.replace(/\D/g, "")) || 1;
        Object.assign(c, { present: 52 - n * 2, late: (n % 3) + 1, absent: n % 4, excused: n % 2 });
      }
      return [id, c];
    })
  );
}

function log(s: State, exam_id: string, change: string, who: string) {
  s.changes.push({ id: `dc${Date.now()}${Math.random().toString(36).slice(2, 6)}`, exam_id, changed_by_name: who, change, created_at: new Date().toISOString() });
}

export async function demoExamsRoute(role: DemoOpsRole, path: string, method: string, url: URL, body: Record<string, unknown>): Promise<Response | null> {
  if (path === "/api/reports/monthly") return monthly(role, url);
  if (!path.startsWith("/api/exams")) return null;
  const ops = loadOps();
  const enabled = ops.settings.exams_enabled;
  const s = load();
  const who = actorName(role);
  const isAdmin = role === "admin";
  const me = isAdmin ? "office" : ME;
  const base = { enabled, today: T, role, me, school: SCHOOL };

  const one = path.match(/^\/api\/exams\/([^/]+)$/);
  if (one && method === "GET") {
    if (role === "parent") return json({ error: "You can't see this exam" }, 403);
    const ids = [one[1]];
    for (;;) {
      const next = s.exams.find((e) => e.makeup_of === ids[ids.length - 1]);
      if (!next) break;
      ids.push(next.id);
    }
    return json({ changes: s.changes.filter((c) => ids.includes(c.exam_id)).sort((a, b) => a.created_at.localeCompare(b.created_at)) });
  }
  if (path !== "/api/exams") return null;

  if (method === "GET") {
    const periods = [...s.periods].sort((a, b) => b.starts_on.localeCompare(a.starts_on));
    if (role === "parent") {
      const mine = s.exams.filter((e) => DEMO_PARENT_CHILDREN.includes(e.student_id) && !e.cancelled_at).map(named).map(withheld);
      return json({
        ...base,
        periods,
        children: DEMO_PARENT_CHILDREN.map((id) => ({ id, name: student(id)?.name ?? id, halaqa: student(id)?.halaqa ?? null, teacher: DEMO_TEACHER_NAME })),
        exams: mine,
        attendance: Object.fromEntries(periods.map((p) => [p.id, counts(DEMO_PARENT_CHILDREN, p.starts_on, p.ends_on)])),
      });
    }
    const passed = demoPassedJuz();
    const wanted = url.searchParams.get("period");
    const period = periods.find((p) => p.id === wanted) ?? periods.find((p) => p.starts_on <= T && p.ends_on >= T) ?? periods[0] ?? null;
    const exams = period ? s.exams.filter((e) => e.period_id === period.id).map(named) : [];
    return json({
      ...base,
      periods,
      period,
      exams,
      students: DEMO_STUDENTS.map((x) => ({ id: x.id, name: x.name, halaqa: x.halaqa, teacher: DEMO_TEACHER_NAME })),
      examiners: STAFF,
      limit_to_passed: passed !== null,
      passed: passed ?? {},
      ...(period && url.searchParams.get("cards") === "1" ? { attendance: counts(DEMO_STUDENTS.map((x) => x.id), period.starts_on, period.ends_on) } : {}),
    });
  }

  if (method !== "POST") return null;
  if (role === "parent") return json({ error: "This page isn't available for your account" }, 403);
  if (!enabled) return json({ error: "Exams aren't switched on for this school. The office can turn them on." }, 409);
  const action = String(body.action ?? "");
  const find = (id: unknown) => s.exams.find((e) => e.id === id);
  const done = (payload: unknown) => {
    save(s);
    saveOps(ops);
    return json(payload);
  };

  if (action.startsWith("period.")) {
    if (!isAdmin) return json({ error: "Only the office can do this" }, 403);
    if (action === "period.delete") {
      const p = s.periods.find((x) => x.id === body.id);
      if (!p) return json({ error: "That exam period isn't here any more" }, 404);
      if (s.exams.some((e) => e.period_id === p.id)) return json({ error: "This period has exams in it. Cancel them rather than deleting the period." }, 400);
      s.periods = s.periods.filter((x) => x.id !== p.id);
      demoAudit(ops, who, "exam_period.deleted", p.name, `${p.starts_on} to ${p.ends_on}`);
      return done({ ok: true });
    }
    const name = String(body.name ?? "").trim();
    const starts_on = String(body.starts_on ?? "");
    const ends_on = String(body.ends_on ?? "");
    const pass_mark = Number(body.pass_mark) || 70;
    if (!name) return json({ error: "Give the period a name, like “Term 1 2026”" }, 400);
    if (!starts_on || !ends_on || ends_on < starts_on) return json({ error: "The period has to end after it starts" }, 400);
    if (action === "period.create") {
      const p = { id: `dp${Date.now()}`, name, starts_on, ends_on, pass_mark, created_at: new Date().toISOString() };
      s.periods.push(p);
      demoAudit(ops, who, "exam_period.created", name, `${starts_on} to ${ends_on}, pass mark ${pass_mark}`);
      return done({ period: p });
    }
    const p = s.periods.find((x) => x.id === body.id);
    if (!p) return json({ error: "That exam period isn't here any more" }, 404);
    Object.assign(p, { name, starts_on, ends_on, pass_mark });
    demoAudit(ops, who, "exam_period.changed", name, `${starts_on} to ${ends_on}, pass mark ${pass_mark}`);
    return done({ period: p });
  }

  if (action === "choose") {
    const picks = (Array.isArray(body.picks) ? body.picks : []) as Array<{ student_id: string; juz: number }>;
    const passed = demoPassedJuz();
    const early = (p: { student_id: string; juz: number }) => passed !== null && !(passed[p.student_id] ?? []).includes(Number(p.juz));
    const unpassed = picks.filter(early);
    if (unpassed.length && body.override !== true) {
      return json({ error: "Some of those students haven't passed that Juz in a Juz test yet", code: "not_passed", not_passed: unpassed }, 409);
    }
    let added = 0;
    for (const p of picks) {
      if (s.exams.some((e) => e.period_id === body.period_id && e.student_id === p.student_id && e.juz === Number(p.juz) && !e.cancelled_at && !e.makeup_of)) continue;
      const id = `dx${Date.now()}${added}`;
      s.exams.push(row(id, String(body.period_id), p.student_id, Number(p.juz), { created_at: new Date().toISOString() }));
      log(s, id, `Juz ${p.juz} chosen${early(p) ? " (not yet passed in a Juz test)" : ""}`, who);
      if (early(p)) demoAudit(ops, who, "exam.juz_override", student(p.student_id)?.name ?? null, `Juz ${p.juz} chosen for the exam before passing it in a Juz test`);
      added++;
    }
    return done({ added });
  }

  if (action === "schedule") {
    if (!isAdmin) return json({ error: "Only the office can do this" }, 403);
    let updated = 0;
    let emailed = 0;
    for (const it of (Array.isArray(body.items) ? body.items : []) as Array<{ id: string; exam_date: string | null; exam_time: string | null; examiner_id: string | null }>) {
      const e = find(it.id);
      if (!e || e.cancelled_at || e.score !== null || e.absent) continue;
      const before = e.exam_date ? `${e.exam_date} at ${e.exam_time ?? "?"} with ${staffName(e.examiner_id) ?? "?"}` : null;
      const wasFull = Boolean(e.exam_date && e.exam_time && e.examiner_id);
      Object.assign(e, { exam_date: it.exam_date, exam_time: it.exam_time, examiner_id: it.examiner_id });
      const after = `${e.exam_date ?? "?"} at ${e.exam_time ?? "?"} with ${staffName(e.examiner_id) ?? "?"}`;
      log(s, e.id, before ? `Booking changed from ${before} to ${after}` : `Booked for ${after}`, who);
      if (wasFull) demoAudit(ops, who, "exam.moved", student(e.student_id)?.name ?? null, `Juz ${e.juz}: ${before} → ${after}`);
      if (e.exam_date && e.exam_time && e.examiner_id && e.exam_date >= T && EMAILED.has(e.student_id)) emailed++;
      updated++;
    }
    return done({ updated, skipped: [], emailed });
  }

  if (action === "mark") {
    const e = find(body.id);
    if (!e) return json({ error: "That exam isn't here any more" }, 404);
    if (!isAdmin && e.examiner_id !== ME) return json({ error: "Only the exam's examiner, or the office, can mark it" }, 403);
    if (e.released_at && !isAdmin) return json({ error: "The result has been released to parents. Ask the office to change it." }, 409);
    const absent = body.absent === true;
    const score = absent || body.score === null || body.score === "" ? null : Number(body.score);
    const show = (x: { score: number | null; absent: boolean }) => (x.absent ? "absent" : x.score === null ? "not marked" : `${x.score}/100`);
    const was = show(e);
    const hadMark = e.score !== null || e.absent;
    const comment = typeof body.comment === "string" && body.comment.trim() ? body.comment.trim() : null;
    Object.assign(e, { score, absent, comment, marked_at: absent || score !== null ? new Date().toISOString() : null });
    if (was !== show(e)) log(s, e.id, hadMark ? `Result changed from ${was} to ${show(e)}` : `Marked ${show(e)}`, who);
    if (hadMark && was !== show(e)) demoAudit(ops, who, "exam.result_changed", student(e.student_id)?.name ?? null, `Juz ${e.juz}: ${was} → ${show(e)}`);
    return done({ ok: true });
  }

  if (action === "makeup") {
    const e = find(body.id);
    const p = s.periods.find((x) => x.id === e?.period_id);
    if (!e || !p) return json({ error: "That exam isn't here any more" }, 404);
    if (!needsMakeup(named(e), s.exams.map(named), p.pass_mark)) return json({ error: "A make-up is for an exam that was missed or not passed" }, 400);
    const id = `dx${Date.now()}`;
    s.exams.push(row(id, e.period_id, e.student_id, e.juz, { makeup_of: e.id, created_at: new Date().toISOString() }));
    log(s, e.id, "Make-up set up", who);
    log(s, id, `Make-up of the ${examStatus(named(e), p.pass_mark) === "absent" ? "missed" : "not passed"} Juz ${e.juz} exam`, who);
    return done({ id });
  }

  if (action === "cancel") {
    const e = find(body.id);
    if (!e) return json({ error: "That exam isn't here any more" }, 404);
    if (e.released_at) return json({ error: "A released result can't be cancelled" }, 400);
    if (!isAdmin && (e.exam_date || e.score !== null || e.absent)) return json({ error: "It's booked already. Ask the office to cancel it." }, 409);
    e.cancelled_at = new Date().toISOString();
    const reason = typeof body.reason === "string" && body.reason.trim() ? `: ${body.reason.trim()}` : "";
    log(s, e.id, `Cancelled${reason}`, who);
    demoAudit(ops, who, "exam.cancelled", student(e.student_id)?.name ?? null, `Juz ${e.juz}${reason}`);
    return done({ ok: true });
  }

  if (action === "release") {
    if (!isAdmin) return json({ error: "Only the office can do this" }, 403);
    const p = s.periods.find((x) => x.id === body.period_id);
    if (!p) return json({ error: "Choose an exam period first" }, 404);
    const ready = s.exams.filter((e) => e.period_id === p.id && !e.released_at && !e.cancelled_at && (e.score !== null || e.absent));
    if (ready.length === 0) return json({ error: "There are no marked results waiting to be released" }, 400);
    const now = new Date().toISOString();
    for (const e of ready) {
      e.released_at = now;
      log(s, e.id, "Result released to parents", who);
    }
    demoAudit(ops, who, "exams.released", p.name, `${ready.length} results released to parents`);
    return done({ released: ready.length, emailed: ready.filter((e) => EMAILED.has(e.student_id)).length });
  }
  return json({ error: "What should be done?" }, 400);
}

/* ── Monthly report by teacher ── */

function monthly(role: DemoOpsRole, url: URL): Response {
  if (role !== "admin") return json({ error: "Only the office can see the reports" }, 403);
  const month = url.searchParams.get("month") ?? T.slice(0, 7);
  const from = `${month}-01`;
  const to = `${month}-31`;
  const ids = DEMO_STUDENTS.map((x) => x.id);
  const c = counts(ids, from, to);
  const s = load();
  const tally = (list: string[]) => {
    const t: Counts = { present: 0, late: 0, absent: 0, excused: 0 };
    for (const id of list) for (const k of Object.keys(t) as Array<keyof Counts>) t[k] += c[id][k];
    return t;
  };
  const inMonth = s.exams.filter((e) => e.exam_date && e.exam_date >= from && e.exam_date <= to && !e.cancelled_at && (e.score !== null || e.absent));
  const examsOf = (list: string[]) => {
    const mine = inMonth.filter((e) => list.includes(e.student_id));
    const scored = mine.filter((e) => e.score !== null);
    return {
      exams: mine.length,
      passed: mine.filter((e) => (e.score ?? 0) >= 70).length,
      average: scored.length ? Math.round(scored.reduce((n, e) => n + (e.score ?? 0), 0) / scored.length) : null,
    };
  };
  const inHalaqa = (h: string) => ids.filter((id) => student(id)?.halaqa === h);
  const n = Number(month.slice(5, 7));
  return json({
    month,
    school: SCHOOL,
    teachers: [
      {
        id: "t1",
        name: DEMO_TEACHER_NAME,
        halaqas: ["Halaqa A", "Halaqa B"],
        students: ids.length,
        days_marked: 16 + (n % 4),
        attendance: tally(ids),
        recitations: 212 + n * 3,
        recitation_students: ids.length,
        juz_tests: { passed: 4, failed: 1 },
        ...examsOf(ids),
        own_days: { worked: 17 + (n % 3), absent: 1 },
        halaqa_rows: ["Halaqa A", "Halaqa B"].map((h) => ({ name: h, students: inHalaqa(h).length, attendance: tally(inHalaqa(h)), ...examsOf(inHalaqa(h)) })),
      },
      {
        id: "t2",
        name: "Ustadh Bilal",
        halaqas: [],
        students: 0,
        days_marked: 0,
        attendance: { present: 0, late: 0, absent: 0, excused: 0 },
        recitations: 0,
        recitation_students: 0,
        juz_tests: { passed: 0, failed: 0 },
        exams: 0,
        passed: 0,
        average: null,
        own_days: { worked: 15 + (n % 2), absent: 0 },
        halaqa_rows: [],
      },
    ],
  });
}
