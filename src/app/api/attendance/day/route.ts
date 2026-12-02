import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { ISO_DATE, covers, hhmm, type Reason } from "@/lib/absence";
import { asReports, readReports, type ReportRow } from "@/lib/absenceServer";
import { bad, isError, namesOf, needsUpdate, opsContext, visibleStudentIds } from "@/lib/opsServer";

/**
 * Who's away on a day, for a teacher (their students) or the office (the
 * school): what parents reported, and what the register says — absent,
 * excused, late (and when, and why) or gone early (and when, and why).
 *
 * GET ?date=YYYY-MM-DD (today if not given)
 */
export interface DayMark {
  student_id: string;
  student_name: string;
  halaqa: string | null;
  teacher: string | null;
  status: "present" | "late" | "absent" | "excused";
  arrived_at: string | null;
  late_reason: Reason | null;
  left_at: string | null;
  left_reason: Reason | null;
}

export async function GET(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin", "teacher"]);
  if (isError(ctx)) return ctx.error;
  const { admin, me, today } = ctx;
  const date = req.nextUrl.searchParams.get("date") ?? today;
  if (!ISO_DATE.test(date)) return bad("Which day?");
  const seen = await visibleStudentIds(ctx);
  if (seen !== "all" && seen.size === 0) return NextResponse.json({ today, date, reports: [], marks: [] });

  const reportsQ = readReports<ReportRow[]>((columns) => {
    let q = admin.from("absence_reports").select(columns).eq("school_id", me.school_id).lte("start_date", date).gte("end_date", date).is("cancelled_at", null);
    if (seen !== "all") q = q.in("student_id", [...seen]);
    return q as unknown as PromiseLike<{ data: ReportRow[] | null; error: { code?: string } | null }>;
  });
  let marksQ = admin.from("attendance").select("student_id, status, arrived_at, late_reason, left_at, left_reason").eq("school_id", me.school_id).eq("class_date", date);
  if (seen !== "all") marksQ = marksQ.in("student_id", [...seen]);
  const [reports, marks] = await Promise.all([reportsQ, marksQ]);
  let markRows = (marks.data ?? []) as Array<Omit<DayMark, "student_name" | "halaqa" | "teacher">>;
  if (needsUpdate(marks.error)) {
    // Before the update: the marks without times and reasons.
    let plain = admin.from("attendance").select("student_id, status").eq("school_id", me.school_id).eq("class_date", date);
    if (seen !== "all") plain = plain.in("student_id", [...seen]);
    const { data } = await plain;
    markRows = ((data ?? []) as Array<{ student_id: string; status: DayMark["status"] }>).map((m) => ({ ...m, arrived_at: null, late_reason: null, left_at: null, left_reason: null }));
  }
  const reportRows = needsUpdate(reports.error) ? [] : reports.data ?? [];
  const away = markRows.filter((m) => m.status !== "present" || m.left_at);
  const info = await namesOf(ctx, [...new Set([...reportRows.map((r) => r.student_id), ...away.map((m) => m.student_id)])]);
  return NextResponse.json({
    today,
    date,
    reports: (await asReports(admin, reportRows, info)).filter((r) => covers(r, date)),
    marks: away
      .map((m) => {
        const s = info.get(m.student_id);
        return { ...m, arrived_at: hhmm(m.arrived_at), left_at: hhmm(m.left_at), student_name: s?.name ?? "", halaqa: s?.halaqa ?? null, teacher: s?.teacher ?? null };
      })
      .sort((a, b) => a.student_name.localeCompare(b.student_name)),
    needs_update: needsUpdate(reports.error) || needsUpdate(marks.error) || undefined,
  });
}
