import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { bad, isError, needsUpdate, opsContext, updateFirst, type OpsContext } from "@/lib/opsServer";
import { TIME } from "@/lib/absence";
import { okReminderDays } from "@/lib/exams";
import { audit } from "@/lib/audit";

/**
 * The office's settings: emails to parents when a child is absent or late,
 * quarterly exams, the time after which parents can't report an absence
 * for today, and how many days before an exam parents get its reminder.
 *
 * GET           any member of the school.
 * PATCH { attendance_emails?, exams_enabled?, absence_report_cutoff?: "HH:MM" | null, exam_reminder_days?: 1–14, org_kind?: "school" | "youth_center" }   the office.
 */
const settingsOf = (school: OpsContext["school"]) => ({
  attendance_emails: school.attendance_emails,
  exams_enabled: school.exams_enabled,
  absence_report_cutoff: school.absence_report_cutoff,
  exam_reminder_days: school.exam_reminder_days,
  org_kind: school.org_kind,
});

export async function GET() {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase);
  if (isError(ctx)) return ctx.error;
  return NextResponse.json(settingsOf(ctx.school));
}

export async function PATCH(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const patch: Record<string, boolean | string | number | null> = {};
  const said: string[] = [];
  const words: Record<string, string> = { attendance_emails: "Absent and late emails to parents", exams_enabled: "Quarterly exams" };
  for (const k of ["attendance_emails", "exams_enabled"] as const) {
    if (typeof body[k] === "boolean") {
      patch[k] = body[k] as boolean;
      said.push(`${words[k]}: ${body[k] ? "on" : "off"}`);
    }
  }
  if ("absence_report_cutoff" in body) {
    const v = body.absence_report_cutoff;
    if (v === null || v === "") {
      patch.absence_report_cutoff = null;
      said.push("Parents' reports for today: no cutoff");
    } else if (typeof v === "string" && TIME.test(v.slice(0, 5))) {
      patch.absence_report_cutoff = v.slice(0, 5);
      said.push(`Parents' reports for today close at ${v.slice(0, 5)}`);
    } else {
      return bad("Choose a time for the cutoff");
    }
  }
  if ("exam_reminder_days" in body) {
    const n = typeof body.exam_reminder_days === "string" ? Number(body.exam_reminder_days) : body.exam_reminder_days;
    if (!okReminderDays(n)) return bad("The reminder can go 1 to 14 days before");
    patch.exam_reminder_days = n;
    said.push(`Exam reminders: ${n === 1 ? "the day before" : `${n} days before`}`);
  }
  if ("org_kind" in body) {
    if (body.org_kind !== "school" && body.org_kind !== "youth_center") return bad("Choose a school or a youth center");
    patch.org_kind = body.org_kind;
    said.push(`Organization type: ${body.org_kind === "youth_center" ? "youth center" : "school"}`);
  }
  if (Object.keys(patch).length === 0) return bad("Nothing to change");
  const { error } = await ctx.admin.from("schools").update(patch).eq("id", ctx.me.school_id);
  if (needsUpdate(error)) return updateFirst();
  if (error) return bad("Couldn't save the setting", 500);
  await audit(ctx.admin, ctx.me, "settings.changed", null, said.join("; "));
  return NextResponse.json({ ...settingsOf(ctx.school), ...patch });
}
