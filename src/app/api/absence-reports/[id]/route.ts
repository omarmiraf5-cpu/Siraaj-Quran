import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { shortDate, type Db } from "@/lib/attendanceServer";
import { KIND_LABEL, checkReport, isAbsence, pastCutoff, stillOpen, takesInToday } from "@/lib/absence";
import { asReports, followReport, readReports, type ReportRow } from "@/lib/absenceServer";
import { localClock } from "@/lib/attendanceRules";
import { childIds } from "@/lib/juzTestsServer";
import { bad, isError, mayAct, namesOf, needsUpdate, opsContext, updateFirst, visibleStudentIds, type OpsContext } from "@/lib/opsServer";
import { audit } from "@/lib/audit";

/**
 * One report.
 *
 * PATCH { seen: true }         a teacher of the child, or the office, marks it seen.
 * PATCH { excused: boolean }   the office says whether an absence is excused; the register follows.
 * PATCH { ...report }          the parent changes it, until its last day is over; it's unseen again.
 * DELETE                       the parent cancels it, until then.
 *
 * Past the office's same-day cutoff, a parent can't change or cancel a
 * report about today: the office takes it from there.
 */

async function load(admin: Db, id: string, schoolId: string): Promise<ReportRow | null | "update"> {
  const { data, error } = await readReports<ReportRow>((columns) =>
    admin.from("absence_reports").select(columns).eq("id", id).eq("school_id", schoolId).maybeSingle() as unknown as PromiseLike<{ data: ReportRow | null; error: { code?: string } | null }>
  );
  if (needsUpdate(error)) return "update";
  return data ?? null;
}

/** Saves a change and reads the report back as the pages show it. */
async function save(ctx: OpsContext, id: string, studentId: string, fields: Record<string, unknown>) {
  const { data, error } = await readReports<ReportRow>((columns) =>
    ctx.admin.from("absence_reports").update(fields).eq("id", id).select(columns).single() as unknown as PromiseLike<{ data: ReportRow | null; error: { code?: string } | null }>
  );
  if (error || !data) return { error };
  const [report] = await asReports(ctx.admin, [data], await namesOf(ctx, [studentId]));
  return { row: data, report };
}

const closedToday = (ctx: OpsContext) => pastCutoff(ctx.school.absence_report_cutoff, localClock(new Date(), ctx.timeZone).time);
const CLOSED = "Reports for today are closed. Please call the school office.";
const range = (r: { start_date: string; end_date: string }) =>
  r.start_date === r.end_date ? shortDate(r.start_date) : `${shortDate(r.start_date)} – ${shortDate(r.end_date)}`;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase);
  if (isError(ctx)) return ctx.error;
  const { admin, me, today } = ctx;
  const row = await load(admin, id, me.school_id);
  if (row === "update") return updateFirst();
  if (!row) return bad("That report isn't there any more", 404);
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  if (body.seen === true) {
    if (me.role !== "admin" && me.role !== "teacher") return bad("Only the child's teachers can mark it seen", 403);
    if (!mayAct(await visibleStudentIds(ctx), row.student_id)) return bad("Only the child's teachers can mark it seen", 403);
    const saved = await save(ctx, id, row.student_id, { seen_by: me.id, seen_at: new Date().toISOString() });
    if (!saved.report) return bad("Couldn't mark it seen", 500);
    return NextResponse.json({ report: saved.report });
  }

  if (typeof body.excused === "boolean") {
    if (me.role !== "admin") return bad("Only the office can say whether an absence is excused", 403);
    if (row.cancelled_at) return bad("The parent cancelled this report");
    if (!isAbsence(row.kind)) return bad("Only a day away can be excused or not");
    const excused = body.excused;
    const saved = await save(ctx, id, row.student_id, {
      excused,
      excused_by: me.id,
      excused_at: new Date().toISOString(),
      // The office has read it too.
      ...(row.seen_at ? {} : { seen_by: me.id, seen_at: new Date().toISOString() }),
    });
    if (needsUpdate(saved.error)) return updateFirst();
    if (!saved.report) return bad("Couldn't save that", 500);
    const changed = await followReport(admin, me.school_id, { ...row, excused }, today);
    const child = saved.report.student_name || null;
    await audit(
      admin,
      me,
      excused ? "absence_report.excused" : "absence_report.not_excused",
      child,
      `${KIND_LABEL[row.kind]}, ${range(row)}${changed.length ? `; register: ${changed.length === 1 ? "1 day" : `${changed.length} days`} now ${excused ? "excused" : "absent"}` : ""}`
    );
    return NextResponse.json({ report: saved.report, register_days: changed });
  }

  if (!(await childIds(admin, me.id)).has(row.student_id)) return bad("Only the child's parents can change it", 403);
  if (!stillOpen(row, today)) return bad("This report's day has passed, so it can't be changed");
  const checked = checkReport({ ...body, student_id: row.student_id }, today);
  if (!checked.ok) return bad(checked.error);
  const { student_id: _same, ...fields } = checked.value;
  if (closedToday(ctx) && (takesInToday(row, today) || takesInToday(fields, today))) return bad(CLOSED);
  // Changed, so the teacher should read it again. The office's say on
  // whether it's excused stands.
  const saved = await save(ctx, id, row.student_id, { ...fields, seen_by: null, seen_at: null, updated_at: new Date().toISOString() });
  if (!saved.report || !saved.row) return bad("Couldn't save the change", 500);
  await followReport(admin, me.school_id, saved.row, today);
  await audit(admin, me, "absence_report.changed", saved.report.student_name || null, `Now: ${KIND_LABEL[fields.kind]}, ${range(fields)}`);
  return NextResponse.json({ report: saved.report });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase);
  if (isError(ctx)) return ctx.error;
  const { admin, me, today } = ctx;
  const row = await load(admin, id, me.school_id);
  if (row === "update") return updateFirst();
  if (!row) return bad("That report isn't there any more", 404);
  if (!(await childIds(admin, me.id)).has(row.student_id)) return bad("Only the child's parents can cancel it", 403);
  if (!stillOpen(row, today)) return bad("This report's day has passed, so it can't be cancelled");
  if (closedToday(ctx) && takesInToday(row, today)) return bad(CLOSED);
  const saved = await save(ctx, id, row.student_id, { cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  if (!saved.report) return bad("Couldn't cancel it", 500);
  await audit(admin, me, "absence_report.cancelled", saved.report.student_name || null, `${KIND_LABEL[row.kind]}, ${shortDate(row.start_date)}`);
  return NextResponse.json({ report: saved.report });
}
