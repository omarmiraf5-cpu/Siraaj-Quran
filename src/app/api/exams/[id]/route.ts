import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { taughtStudentIds } from "@/lib/juzTestsServer";
import { bad, isError, opsContext } from "@/lib/opsServer";

/**
 * GET   an exam's change log, with its make-ups': who chose, booked, moved,
 *       marked, changed, released or cancelled it, and when. Staff who can
 *       see the exam.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin", "teacher"]);
  if (isError(ctx)) return ctx.error;
  const { admin, me } = ctx;
  const { data: exam } = await admin.from("exams").select("id, student_id, examiner_id").eq("id", id).eq("school_id", me.school_id).maybeSingle();
  if (!exam) return bad("That exam isn't here any more", 404);
  if (me.role !== "admin" && exam.examiner_id !== me.id && !(await taughtStudentIds(admin, me.id, me.school_id)).has(exam.student_id as string)) {
    return bad("You can't see this exam", 403);
  }
  // The exam and the chain of make-ups after it.
  const ids = [id];
  for (let i = 0; i < 6; i++) {
    const { data: next } = await admin.from("exams").select("id").eq("makeup_of", ids[ids.length - 1]).limit(1);
    if (!next?.length) break;
    ids.push(next[0].id as string);
  }
  const { data, error } = await admin
    .from("exam_changes")
    .select("id, exam_id, changed_by_name, change, created_at")
    .in("exam_id", ids)
    .order("created_at");
  if (error) return bad("Couldn't load the changes", 500);
  return NextResponse.json({ changes: data ?? [] });
}
