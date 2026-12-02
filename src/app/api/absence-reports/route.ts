import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { notify, shortDate, type Db, type NewNotification } from "@/lib/attendanceServer";
import { ISO_DATE, KIND_LABEL, checkReport, covers, pastCutoff, takesInToday } from "@/lib/absence";
import { asReports, followReport, readReports, type ReportRow } from "@/lib/absenceServer";
import { localClock } from "@/lib/attendanceRules";
import { childIds } from "@/lib/juzTestsServer";
import { bad, isError, namesOf, needsUpdate, opsContext, teachersOf, updateFirst, visibleStudentIds } from "@/lib/opsServer";
import { audit } from "@/lib/audit";

/**
 * Parents' reports of a child being away.
 *
 * GET            a parent: their children's reports, recent and to come, the
 *                children to report for, and the office's same-day cutoff.
 * GET ?date=D    staff: the reports about day D (today if not given) for the students they see.
 * POST           a parent reports one; the child's teachers get a notice. An
 *                absence counts as excused in the register straight away,
 *                unless the office later says it isn't. Past the cutoff,
 *                nothing about today: the parent calls the office.
 */
type Read<T> = PromiseLike<{ data: T | null; error: { code?: string } | null }>;
const CLOSED = "Reports for today are closed. Please call the school office.";
export async function GET(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase);
  if (isError(ctx)) return ctx.error;
  const { admin, me, today } = ctx;
  const asParent = me.role === "parent" || req.nextUrl.searchParams.get("mine") === "1";

  if (asParent) {
    const mine = [...(await childIds(admin, me.id))];
    const info = await namesOf(ctx, mine);
    const children = mine.map((id) => info.get(id)).filter((s) => s && s.active).map((s) => ({ id: s!.id, name: s!.name }));
    const cutoff = { cutoff: ctx.school.absence_report_cutoff, closed_today: pastCutoff(ctx.school.absence_report_cutoff, localClock(new Date(), ctx.timeZone).time) };
    if (mine.length === 0) return NextResponse.json({ today, ...cutoff, children, reports: [] });
    const since = new Date(Date.parse(`${today}T12:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await readReports<ReportRow[]>(
      (columns) =>
        admin
          .from("absence_reports")
          .select(columns)
          .in("student_id", mine)
          .gte("end_date", since)
          .order("start_date", { ascending: false })
          .limit(200) as unknown as Read<ReportRow[]>
    );
    if (needsUpdate(error)) return NextResponse.json({ today, ...cutoff, children, reports: [], needs_update: true });
    if (error) return bad("Couldn't load the reports", 500);
    return NextResponse.json({ today, ...cutoff, children, reports: await asReports(admin, data ?? [], info) });
  }

  if (me.role !== "admin" && me.role !== "teacher") return bad("This page isn't available for your account", 403);
  const date = req.nextUrl.searchParams.get("date") ?? today;
  if (!ISO_DATE.test(date)) return bad("Which day?");
  const seen = await visibleStudentIds(ctx);
  if (seen !== "all" && seen.size === 0) return NextResponse.json({ today, date, reports: [] });
  const { data, error } = await readReports<ReportRow[]>((columns) => {
    let q = admin
      .from("absence_reports")
      .select(columns)
      .eq("school_id", me.school_id)
      .lte("start_date", date)
      .gte("end_date", date)
      .is("cancelled_at", null);
    if (seen !== "all") q = q.in("student_id", [...seen]);
    return q.order("created_at") as unknown as Read<ReportRow[]>;
  });
  if (needsUpdate(error)) return NextResponse.json({ today, date, reports: [], needs_update: true });
  if (error) return bad("Couldn't load the reports", 500);
  const rows = data ?? [];
  const info = await namesOf(ctx, [...new Set(rows.map((r) => r.student_id))]);
  return NextResponse.json({ today, date, reports: (await asReports(admin, rows, info)).filter((r) => covers(r, date)) });
}

export async function POST(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase);
  if (isError(ctx)) return ctx.error;
  const { admin, me, today } = ctx;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const checked = checkReport(body, today);
  if (!checked.ok) return bad(checked.error);
  const r = checked.value;
  if (!(await childIds(admin, me.id)).has(r.student_id)) return bad("You can only report for your own children", 403);
  if (takesInToday(r, today) && pastCutoff(ctx.school.absence_report_cutoff, localClock(new Date(), ctx.timeZone).time)) return bad(CLOSED);

  const { data, error } = await readReports<ReportRow>(
    (columns) =>
      admin
        .from("absence_reports")
        .insert({ ...r, school_id: me.school_id, reported_by: me.id })
        .select(columns)
        .single() as unknown as Read<ReportRow>
  );
  if (needsUpdate(error)) return updateFirst();
  if (error || !data) return bad("Couldn't send the report", 500);
  // A day already marked absent (reported after the fact) is excused now.
  await followReport(admin, me.school_id, data, today);

  const info = await namesOf(ctx, [r.student_id]);
  const [report] = await asReports(admin, [data], info);
  const child = info.get(r.student_id)?.name ?? "A student";
  const when = r.start_date === r.end_date ? shortDate(r.start_date) : `${shortDate(r.start_date)} – ${shortDate(r.end_date)}`;
  const teachers = await teachersOf(admin, me.school_id, r.student_id);
  const notices: NewNotification[] = teachers.map((t) => ({
    school_id: me.school_id,
    recipient_id: t,
    student_id: r.student_id,
    kind: "absence_report",
    title: `${child}: ${KIND_LABEL[r.kind].toLowerCase()}, ${when}`,
    body: `${me.full_name} reported it in the parent portal${r.note ? `: "${r.note}"` : "."}`,
    dedupe_key: `absence-report:${report.id}`,
  }));
  await notify(admin, notices);
  await audit(admin, me, "absence_report.created", child, `${KIND_LABEL[r.kind]}, ${when}`);
  return NextResponse.json({ report });
}
