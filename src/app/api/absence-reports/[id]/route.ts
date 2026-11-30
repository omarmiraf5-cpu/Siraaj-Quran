import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { shortDate, type Db } from "@/lib/attendanceServer";
import { KIND_LABEL, checkReport, stillOpen } from "@/lib/absence";
import { asReports, REPORT_COLUMNS, type ReportRow } from "@/lib/absenceServer";
import { childIds } from "@/lib/juzTestsServer";
import { bad, isError, mayAct, namesOf, needsUpdate, opsContext, updateFirst, visibleStudentIds } from "@/lib/opsServer";
import { audit } from "@/lib/audit";

/**
 * One report.
 *
 * PATCH { seen: true }   a teacher of the child, or the office, marks it seen.
 * PATCH { ...report }    the parent changes it, until its last day is over; it's unseen again.
 * DELETE                 the parent cancels it, until then.
 */

async function load(admin: Db, id: string, schoolId: string): Promise<ReportRow | null | "update"> {
  const { data, error } = await admin.from("absence_reports").select(REPORT_COLUMNS).eq("id", id).eq("school_id", schoolId).maybeSingle();
  if (needsUpdate(error)) return "update";
  return (data as ReportRow | null) ?? null;
}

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
    const { data, error } = await admin
      .from("absence_reports")
      .update({ seen_by: me.id, seen_at: new Date().toISOString() })
      .eq("id", id)
      .select(REPORT_COLUMNS)
      .single();
    if (error || !data) return bad("Couldn't mark it seen", 500);
    const [report] = await asReports(admin, [data as ReportRow], await namesOf(ctx, [row.student_id]));
    return NextResponse.json({ report });
  }

  if (!(await childIds(admin, me.id)).has(row.student_id)) return bad("Only the child's parents can change it", 403);
  if (!stillOpen(row, today)) return bad("This report's day has passed, so it can't be changed");
  const checked = checkReport({ ...body, student_id: row.student_id }, today);
  if (!checked.ok) return bad(checked.error);
  const { student_id: _same, ...fields } = checked.value;
  const { data, error } = await admin
    .from("absence_reports")
    // Changed, so the teacher should read it again.
    .update({ ...fields, seen_by: null, seen_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(REPORT_COLUMNS)
    .single();
  if (error || !data) return bad("Couldn't save the change", 500);
  const info = await namesOf(ctx, [row.student_id]);
  const [report] = await asReports(admin, [data as ReportRow], info);
  const when = fields.start_date === fields.end_date ? shortDate(fields.start_date) : `${shortDate(fields.start_date)} – ${shortDate(fields.end_date)}`;
  await audit(admin, me, "absence_report.changed", info.get(row.student_id)?.name ?? null, `Now: ${KIND_LABEL[fields.kind]}, ${when}`);
  return NextResponse.json({ report });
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
  const { data, error } = await admin
    .from("absence_reports")
    .update({ cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(REPORT_COLUMNS)
    .single();
  if (error || !data) return bad("Couldn't cancel it", 500);
  const info = await namesOf(ctx, [row.student_id]);
  const [report] = await asReports(admin, [data as ReportRow], info);
  await audit(admin, me, "absence_report.cancelled", info.get(row.student_id)?.name ?? null, `${KIND_LABEL[row.kind]}, ${shortDate(row.start_date)}`);
  return NextResponse.json({ report });
}
