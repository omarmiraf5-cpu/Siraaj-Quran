import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { bad, isError, needsUpdate, opsContext, updateFirst } from "@/lib/opsServer";
import { audit } from "@/lib/audit";

/**
 * The office's switches: emails to parents when a child is marked absent
 * or late, and quarterly exams.
 *
 * GET           any member of the school.
 * PATCH { attendance_emails?, exams_enabled? }   the office.
 */
export async function GET() {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase);
  if (isError(ctx)) return ctx.error;
  return NextResponse.json({ attendance_emails: ctx.school.attendance_emails, exams_enabled: ctx.school.exams_enabled });
}

export async function PATCH(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const patch: Record<string, boolean> = {};
  for (const k of ["attendance_emails", "exams_enabled"] as const) if (typeof body[k] === "boolean") patch[k] = body[k] as boolean;
  if (Object.keys(patch).length === 0) return bad("Nothing to change");
  const { error } = await ctx.admin.from("schools").update(patch).eq("id", ctx.me.school_id);
  if (needsUpdate(error)) return updateFirst();
  if (error) return bad("Couldn't save the setting", 500);
  const words: Record<string, string> = { attendance_emails: "Absent and late emails to parents", exams_enabled: "Quarterly exams" };
  await audit(ctx.admin, ctx.me, "settings.changed", null, Object.entries(patch).map(([k, v]) => `${words[k]}: ${v ? "on" : "off"}`).join("; "));
  return NextResponse.json({ ...{ attendance_emails: ctx.school.attendance_emails, exams_enabled: ctx.school.exams_enabled }, ...patch });
}
