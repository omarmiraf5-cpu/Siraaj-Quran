import "server-only";

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isError, loadSchoolSettings, requireMember, schoolToday, type Db, type Member } from "@/lib/attendanceServer";
import { childIds, studentInfo, taughtStudentIds, type StudentInfo } from "@/lib/juzTestsServer";
import { DEFAULT_REMINDER_DAYS, okReminderDays } from "@/lib/exams";

/**
 * Who is asking, about which school, and how the school is set up: what the
 * attendance, absence report, exam and report routes start from. Every
 * route reads and writes through the service role once this has said who
 * the caller is, and limits what it reads to what they may see.
 */
export interface OpsContext {
  me: Member;
  admin: Db;
  today: string;
  timeZone: string;
  school: {
    id: string;
    name: string;
    email: string | null;
    attendance_emails: boolean;
    exams_enabled: boolean;
    /** After this time ("HH:MM", school clock) parents can't report for today; null: no cutoff. */
    absence_report_cutoff: string | null;
    /** How many days before an exam parents get its reminder. */
    exam_reminder_days: number;
    /** A school or a youth center: what the screens call people (Students or Members). */
    org_kind: "school" | "youth_center";
  };
}


export async function opsContext(supabase: Db, roles?: Member["role"][]): Promise<OpsContext | { error: NextResponse }> {
  const me = await requireMember(supabase, roles);
  if (isError(me)) return me;
  const admin = createAdminClient() as unknown as Db;
  const [settings, school, flags, times, kindRow] = await Promise.all([
    loadSchoolSettings(supabase, me.school_id),
    admin.from("schools").select("id, name, email").eq("id", me.school_id).maybeSingle(),
    // Before the update that adds them, the switches aren't there: both off.
    admin.from("schools").select("attendance_emails, exams_enabled").eq("id", me.school_id).maybeSingle(),
    // And before the one after it: no cutoff, reminders three days ahead.
    admin.from("schools").select("absence_report_cutoff, exam_reminder_days").eq("id", me.school_id).maybeSingle(),
    // And before the one that adds organization types: every organization is a school.
    admin.from("schools").select("org_kind").eq("id", me.school_id).maybeSingle(),
  ]);
  const cutoff = !times.error ? (times.data?.absence_report_cutoff as string | null | undefined) : null;
  const days = !times.error ? Number(times.data?.exam_reminder_days) : NaN;
  return {
    me,
    admin,
    today: schoolToday(settings),
    timeZone: settings.timeZone,
    school: {
      id: me.school_id,
      name: (school.data?.name as string) ?? "",
      email: (school.data?.email as string | null) ?? null,
      attendance_emails: !flags.error && flags.data?.attendance_emails === true,
      exams_enabled: !flags.error && flags.data?.exams_enabled === true,
      absence_report_cutoff: cutoff ? cutoff.slice(0, 5) : null,
      exam_reminder_days: okReminderDays(days) ? days : DEFAULT_REMINDER_DAYS,
      org_kind: !kindRow.error && kindRow.data?.org_kind === "youth_center" ? "youth_center" : "school",
    },
  };
}

/** The students the caller may see: the whole school for the office, a teacher's own, a parent's children. */
export async function visibleStudentIds(ctx: OpsContext): Promise<Set<string> | "all"> {
  if (ctx.me.role === "admin") return "all";
  if (ctx.me.role === "teacher") {
    const [taught, own] = await Promise.all([taughtStudentIds(ctx.admin, ctx.me.id, ctx.me.school_id), childIds(ctx.admin, ctx.me.id)]);
    return new Set([...taught, ...own]);
  }
  return childIds(ctx.admin, ctx.me.id);
}

export const mayAct = (seen: Set<string> | "all", studentId: string) => seen === "all" || seen.has(studentId);

/** Names, halaqas and teachers, for exactly these students (or the school's). */
export async function namesOf(ctx: OpsContext, ids?: string[]): Promise<Map<string, StudentInfo>> {
  return studentInfo(ctx.admin, ctx.me.school_id, ids);
}

/** Names of staff and parents by id. */
export async function peopleNames(admin: Db, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter(Boolean))] as string[];
  if (want.length === 0) return new Map();
  const { data } = await admin.from("profiles").select("id, full_name").in("id", want);
  return new Map(((data ?? []) as Array<{ id: string; full_name: string }>).map((p) => [p.id, p.full_name]));
}

/** The teachers of a child (lead and shared), to tell about a report. */
export async function teachersOf(admin: Db, schoolId: string, studentId: string): Promise<string[]> {
  const { data: enrol } = await admin.from("class_enrollments").select("class_id, teacher_id").eq("student_id", studentId);
  const rows = (enrol ?? []) as Array<{ class_id: string; teacher_id: string | null }>;
  if (rows.length === 0) return [];
  const classIds = rows.map((r) => r.class_id);
  const [{ data: classes }, { data: shares }] = await Promise.all([
    admin.from("classes").select("id, teacher_id").eq("school_id", schoolId).in("id", classIds),
    admin.from("class_teachers").select("class_id, teacher_id").in("class_id", classIds),
  ]);
  const out = new Set<string>();
  for (const r of rows) if (r.teacher_id) out.add(r.teacher_id);
  for (const c of (classes ?? []) as Array<{ teacher_id: string | null }>) if (c.teacher_id) out.add(c.teacher_id);
  for (const s of (shares ?? []) as Array<{ teacher_id: string | null }>) if (s.teacher_id) out.add(s.teacher_id);
  return [...out];
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** A table the update hasn't made yet: say what to run, rather than "relation does not exist". */
export const needsUpdate = (e: { code?: string } | null | undefined) => e?.code === "42P01" || e?.code === "42703" || e?.code === "PGRST205" || e?.code === "PGRST204";
export const updateFirst = () =>
  NextResponse.json({ error: "This needs the attendance and exams update run in Supabase first." }, { status: 409 });

export { isError } from "@/lib/attendanceServer";
