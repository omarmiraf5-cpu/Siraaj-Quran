import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { bad, isError, opsContext } from "@/lib/opsServer";
import { attendanceCounts, type AttendanceCounts } from "@/lib/attendanceCounts";
import { staffOf } from "@/lib/examsServer";
import { isProgramHalaqa } from "@/lib/programHalaqa";

/**
 * GET ?month=YYYY-MM   the office: a month by teacher. For each teacher,
 * their halaqas and students; the days they took the register and what it
 * says; the recitations they heard; Juz tests and exams their students
 * sat; and their own days signed in. With each halaqa's own figures.
 */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const zero = (): AttendanceCounts => ({ present: 0, late: 0, absent: 0, excused: 0 });
const add = (a: AttendanceCounts, b: AttendanceCounts | undefined) => {
  if (b) for (const k of Object.keys(a) as Array<keyof AttendanceCounts>) a[k] += b[k];
  return a;
};

async function all<T>(get: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await get(from, from + 999);
    // A table a school's database doesn't have yet (Juz tests, exams): nothing to count.
    if (error) return rows;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

export async function GET(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const { admin, me } = ctx;
  const month = req.nextUrl.searchParams.get("month") ?? ctx.today.slice(0, 7);
  if (!MONTH.test(month)) return bad("Which month?");
  const from = `${month}-01`;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const to = `${month}-${String(last).padStart(2, "0")}`;

  const [staff, { data: classRows }] = await Promise.all([
    staffOf(admin, me.school_id),
    admin.from("classes").select("id, name, teacher_id, active").eq("school_id", me.school_id),
  ]);
  const classes = ((classRows ?? []) as Array<{ id: string; name: string; teacher_id: string | null; active: boolean | null }>).filter((c) => c.active !== false);
  const classIds = new Set(classes.map((c) => c.id));
  const [{ data: shareRows }, { data: enrolRows }] = classes.length
    ? await Promise.all([
        admin.from("class_teachers").select("class_id, teacher_id").in("class_id", [...classIds]),
        admin.from("class_enrollments").select("class_id, student_id").in("class_id", [...classIds]),
      ])
    : [{ data: [] }, { data: [] }];
  const shares = (shareRows ?? []) as Array<{ class_id: string; teacher_id: string }>;
  const { data: studentRows } = await admin.from("students").select("id, active").eq("school_id", me.school_id);
  const activeStudents = new Set(((studentRows ?? []) as Array<{ id: string; active: boolean | null }>).filter((s) => s.active !== false).map((s) => s.id));
  const inClass = new Map<string, string[]>();
  for (const e of (enrolRows ?? []) as Array<{ class_id: string; student_id: string }>) {
    if (!activeStudents.has(e.student_id)) continue;
    inClass.set(e.class_id, [...(inClass.get(e.class_id) ?? []), e.student_id]);
  }

  const everyone = [...new Set([...inClass.values()].flat())];
  const [counts, marks, recitations, tests, exams, periods, ownDays] = await Promise.all([
    attendanceCounts(admin, me.school_id, everyone, from, to),
    all<{ teacher_id: string; class_date: string }>((a, b) =>
      admin.from("attendance").select("teacher_id, class_date").eq("school_id", me.school_id).gte("class_date", from).lte("class_date", to).order("id").range(a, b)
    ),
    all<{ teacher_id: string; student_id: string }>((a, b) =>
      admin.from("recitation_log").select("teacher_id, student_id").eq("school_id", me.school_id).gte("session_date", from).lte("session_date", to).order("id").range(a, b)
    ),
    all<{ student_id: string; result: string | null }>((a, b) =>
      admin.from("juz_tests").select("student_id, result").eq("school_id", me.school_id).gte("test_date", from).lte("test_date", to).is("cancelled_at", null).order("id").range(a, b)
    ),
    all<{ student_id: string; score: number | null; absent: boolean; period_id: string }>((a, b) =>
      admin
        .from("exams")
        .select("student_id, score, absent, period_id")
        .eq("school_id", me.school_id)
        .gte("exam_date", from)
        .lte("exam_date", to)
        .is("cancelled_at", null)
        .order("id")
        .range(a, b)
    ),
    all<{ id: string; pass_mark: number }>((a, b) => admin.from("exam_periods").select("id, pass_mark").eq("school_id", me.school_id).range(a, b)),
    all<{ teacher_id: string; signed_in_at: string | null; override_status: string | null }>((a, b) =>
      admin.from("staff_attendance").select("teacher_id, signed_in_at, override_status").eq("school_id", me.school_id).gte("work_date", from).lte("work_date", to).order("id").range(a, b)
    ),
  ]);
  const passMark = new Map(periods.map((p) => [p.id, p.pass_mark]));
  const markedExams = exams.filter((e) => e.score !== null || e.absent);

  const examFigures = (ids: Set<string>) => {
    const mine = markedExams.filter((e) => ids.has(e.student_id));
    const scored = mine.filter((e) => e.score !== null);
    return {
      exams: mine.length,
      passed: mine.filter((e) => e.score !== null && e.score >= (passMark.get(e.period_id) ?? 70)).length,
      average: scored.length ? Math.round(scored.reduce((n, e) => n + (e.score ?? 0), 0) / scored.length) : null,
    };
  };

  const teachers = staff
    .map((t) => {
      const mine = classes.filter((c) => c.teacher_id === t.id || shares.some((s) => s.class_id === c.id && s.teacher_id === t.id));
      const students = new Set(mine.flatMap((c) => inClass.get(c.id) ?? []));
      const recited = recitations.filter((r) => r.teacher_id === t.id);
      const own = ownDays.filter((d) => d.teacher_id === t.id);
      const studentTests = tests.filter((x) => students.has(x.student_id));
      return {
        id: t.id,
        name: t.name,
        halaqas: mine.map((c) => c.name),
        students: students.size,
        days_marked: new Set(marks.filter((m) => m.teacher_id === t.id).map((m) => m.class_date)).size,
        attendance: [...students].reduce((acc, id) => add(acc, counts.get(id)), zero()),
        recitations: recited.length,
        recitation_students: new Set(recited.map((r) => r.student_id)).size,
        juz_tests: { passed: studentTests.filter((x) => x.result === "pass").length, failed: studentTests.filter((x) => x.result === "fail").length },
        ...examFigures(students),
        own_days: {
          worked: own.filter((d) => (d.override_status ? d.override_status === "present" || d.override_status === "late" : Boolean(d.signed_in_at))).length,
          absent: own.filter((d) => d.override_status === "absent").length,
        },
        halaqa_rows: mine
          .filter((c) => c.teacher_id === t.id || !isProgramHalaqa(c.name))
          .map((c) => {
            const ids = new Set(inClass.get(c.id) ?? []);
            return { name: c.name, students: ids.size, attendance: [...ids].reduce((acc, id) => add(acc, counts.get(id)), zero()), ...examFigures(ids) };
          }),
      };
    })
    // Office staff with no halaqa and nothing heard aren't teachers this month.
    .filter((t) => t.halaqas.length > 0 || t.recitations > 0 || t.days_marked > 0 || staff.find((s) => s.id === t.id)?.role === "teacher")
    .sort((a, b) => a.name.localeCompare(b.name));

  return NextResponse.json({ month, from, to, school: ctx.school.name, teachers });
}
