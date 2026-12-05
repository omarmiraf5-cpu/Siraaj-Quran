import { createClient } from "@/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";
import { announceMilestones } from "@/lib/milestoneServer";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import type { Db } from "@/lib/attendanceServer";
import { creditPlanForLesson, statusForRating, type GradedLesson } from "@/lib/autoAssignments";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();

  try {
    const body = await req.json();
    const {
      memorization_level,
      daily_rating,
      student_notes,
      teacher_notes,
    } = body;
    // Grading a lesson is how a teacher says it was heard, so a rating
    // settles its status too unless the caller set one explicitly: Excellent
    // to Good is completed, Weak needs another go, and clearing the rating
    // puts it back to not yet heard. Without this every graded lesson sat
    // on "To start" for good, since nothing else ever moved it.
    const status =
      body.status !== undefined
        ? body.status
        : daily_rating !== undefined
          ? statusForRating(daily_rating)
          : undefined;

    // Get current user
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Read first, so a lesson moving into or out of "completed" can be
    // carried through to the yearly plan below.
    const { data: before, error: readError } = await supabase
      .from("quranic_assignments")
      .select("student_id, source, portion, due_date, status, surah, ayah_start, surah_end, ayah_end")
      .eq("id", id)
      .maybeSingle();
    if (readError) throw readError;
    if (!before) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 }
      );
    }

    // Update assignment
    const { data, error } = await supabase
      .from("quranic_assignments")
      .update({
        status,
        memorization_level,
        daily_rating,
        student_notes,
        teacher_notes,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;
    if (!data) {
      return NextResponse.json(
        { error: "Assignment not found" },
        { status: 404 }
      );
    }

    await creditPlanForLesson(supabase, user.id, before as GradedLesson, data as GradedLesson);
    // A finished surah or juz', or one nearly halfway, is told to the parents.
    if (data.status === "completed" && data.portion === "new" && before.status !== "completed") {
      await announceMilestones(String(data.student_id));
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("Error updating assignment:", error);
    return NextResponse.json(
      { error: "Failed to update assignment" },
      { status: 500 }
    );
  }
}

/**
 * Takes away a piece of work this teacher set: straight after saving (the
 * Undo), or later, when it was entered by mistake. Only the teacher who set
 * it. One that has been graded goes only when the caller says so
 * (`?withGrade=1`), and then its grade's entry in the child's history goes
 * with it, so a mistaken "Create and grade" leaves nothing behind.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const withGrade = new URL(req.url).searchParams.get("withGrade") === "1";
  const supabase = await createClient();
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: row } = await supabase
      .from("quranic_assignments")
      .select("id, student_id, teacher_id, surah, surah_end, ayah_start, ayah_end, portion, daily_rating")
      .eq("id", id)
      .maybeSingle();
    if (!row) return NextResponse.json({ error: "That assignment is already gone." }, { status: 404 });
    if (row.teacher_id !== user.id) {
      return NextResponse.json({ error: "Only the teacher who set this can delete it." }, { status: 403 });
    }
    if (row.daily_rating !== null && !withGrade) {
      return NextResponse.json({ error: "This has been graded.", graded: true }, { status: 409 });
    }

    if (row.daily_rating !== null) {
      // The history entry made when it was graded; the link is only set null on delete.
      const { error: logError } = await supabase.from("recitation_log").delete().eq("assignment_id", id);
      if (logError) throw logError;
    }
    const { data, error } = await supabase
      .from("quranic_assignments")
      .delete()
      .eq("id", id)
      .eq("teacher_id", user.id)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "That couldn't be deleted." }, { status: 409 });
    }

    // For the office's audit log: who deleted what, for whom.
    try {
      const admin = createAdminClient() as unknown as Db;
      const [{ data: me }, { data: student }] = await Promise.all([
        admin.from("profiles").select("full_name, school_id").eq("id", user.id).maybeSingle(),
        admin.from("students").select("full_name").eq("id", row.student_id).maybeSingle(),
      ]);
      if (me?.school_id) {
        const where = row.surah === (row.surah_end ?? row.surah) ? `${row.surah}:${row.ayah_start}-${row.ayah_end}` : `${row.surah}:${row.ayah_start} to ${row.surah_end}:${row.ayah_end}`;
        await audit(
          admin,
          { id: user.id, full_name: me.full_name, school_id: me.school_id },
          "assignment.deleted",
          (student?.full_name as string) ?? null,
          `${row.portion} ${where}${row.daily_rating !== null ? ", with its grade" : ""}`
        );
      }
    } catch (e) {
      console.error("Assignment delete: could not log it", e);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error deleting assignment:", error);
    return NextResponse.json({ error: "Couldn't delete that. Please try again." }, { status: 500 });
  }
}
