import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { ISO_DATE, hhmm, type Reason } from "@/lib/absence";
import { bad, isError, namesOf, opsContext, visibleStudentIds } from "@/lib/opsServer";
import { isProgramHalaqa } from "@/lib/programHalaqa";

/**
 * Everything the attendance export needs for a span of days: the students
 * (with their halaqa and teacher) and every mark, with late and early
 * details. The office sees the school; a teacher their own students.
 *
 * GET ?options=1                                   the halaqas to filter by.
 * GET ?from=YYYY-MM-DD&to=YYYY-MM-DD[&halaqa=id][&student=id]
 */
export interface ExportMark {
  student_id: string;
  date: string;
  status: "present" | "late" | "absent" | "excused";
  arrived_at: string | null;
  late_reason: Reason | null;
  left_at: string | null;
  left_reason: Reason | null;
}

const MAX_DAYS = 400;

async function everyPage<T>(get: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await get(from, from + 999);
    if (error) return { rows, error };
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return { rows, error: null };
  }
}

export async function GET(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin", "teacher"]);
  if (isError(ctx)) return ctx.error;
  const { admin, me } = ctx;
  const q = req.nextUrl.searchParams;
  const seen = await visibleStudentIds(ctx);

  // The halaqas the caller can filter by: their own, or the school's.
  const { data: classRows } = await admin.from("classes").select("id, name, active").eq("school_id", me.school_id).order("name");
  let halaqas = ((classRows ?? []) as Array<{ id: string; name: string; active: boolean | null }>).filter((c) => c.active !== false);
  if (seen !== "all") {
    const { data: enrol } = await admin.from("class_enrollments").select("class_id, student_id").in("student_id", [...seen].slice(0, 1000));
    const mine = new Set(((enrol ?? []) as Array<{ class_id: string }>).map((e) => e.class_id));
    halaqas = halaqas.filter((h) => mine.has(h.id));
  }
  if (q.get("options") === "1") {
    return NextResponse.json({ today: ctx.today, school: ctx.school.name, halaqas: halaqas.map((h) => ({ id: h.id, name: h.name, program: isProgramHalaqa(h.name) })) });
  }

  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || to < from) return bad("Choose the first and last day");
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_DAYS) return bad("Choose a span of a year or less");

  let ids: string[] | null = seen === "all" ? null : [...seen];
  const halaqa = q.get("halaqa");
  if (halaqa) {
    if (!halaqas.some((h) => h.id === halaqa)) return bad("That halaqa isn't one you can export", 403);
    const { data: enrol } = await admin.from("class_enrollments").select("student_id").eq("class_id", halaqa);
    const inIt = ((enrol ?? []) as Array<{ student_id: string }>).map((e) => e.student_id);
    ids = ids ? inIt.filter((id) => ids!.includes(id)) : inIt;
  }
  const student = q.get("student");
  if (student) {
    if (ids ? !ids.includes(student) : seen !== "all") return bad("That student isn't one you can export", 403);
    ids = [student];
  }
  if (ids && ids.length === 0) return NextResponse.json({ school: ctx.school.name, from, to, students: [], marks: [] });

  const info = await namesOf(ctx, ids ?? undefined);
  const studentIds = ids ?? [...info.keys()];
  const withDetail = "student_id, class_date, status, arrived_at, late_reason, left_at, left_reason";
  const page = (cols: string) => (f: number, t: number) => {
    let qq = admin.from("attendance").select(cols).eq("school_id", me.school_id).gte("class_date", from).lte("class_date", to);
    if (ids) qq = qq.in("student_id", studentIds);
    return qq.order("class_date").order("student_id").range(f, t);
  };
  let { rows, error } = await everyPage<Record<string, unknown>>(page(withDetail) as never);
  if (error) ({ rows, error } = await everyPage<Record<string, unknown>>(page("student_id, class_date, status") as never));
  if (error) return bad("Couldn't read the attendance", 500);

  const marks: ExportMark[] = rows.map((r) => ({
    student_id: r.student_id as string,
    date: r.class_date as string,
    status: r.status as ExportMark["status"],
    arrived_at: hhmm((r.arrived_at as string | null) ?? null),
    late_reason: (r.late_reason as Reason | null) ?? null,
    left_at: hhmm((r.left_at as string | null) ?? null),
    left_reason: (r.left_reason as Reason | null) ?? null,
  }));
  const students = studentIds
    .map((id) => info.get(id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s) && (s!.active || marks.some((m) => m.student_id === s!.id)))
    .map((s) => ({ id: s.id, name: s.name, halaqa: s.halaqa, teacher: s.teacher }))
    .sort((a, b) => (a.halaqa ?? "").localeCompare(b.halaqa ?? "") || a.name.localeCompare(b.name));
  return NextResponse.json({ school: ctx.school.name, from, to, students, marks });
}
