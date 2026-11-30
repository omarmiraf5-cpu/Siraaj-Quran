import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { studentLoginEmail, isValidPin } from "@/lib/studentAuth";
import { randomStudentPassword } from "@/lib/studentAuthServer";
import { NextRequest, NextResponse } from "next/server";
import { createProvisionedUser } from "@/lib/accountProvisioning";
import { audit } from "@/lib/audit";
import type { Db } from "@/lib/attendanceServer";

// Setting a child's PIN is really three things at once: create their auth
// account the first time, move its password to match the new PIN, and record
// the PIN so the office can read it back to whoever forgets it. All three
// need the service-role key, so all three happen here rather than client-side.
export async function POST(req: NextRequest) {
  const supabase = await createClient();

  try {
    const { student_id, pin } = await req.json();

    if (!student_id || !isValidPin(String(pin ?? ""))) {
      return NextResponse.json({ error: "A student and a 4-digit PIN are required" }, { status: 400 });
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: caller, error: callerError } = await supabase
      .from("profiles")
      .select("role, school_id, full_name")
      .eq("id", user.id)
      .single();
    if (callerError || !caller || caller.role !== "admin") {
      console.error("Admin check failed for student PIN:", {
        userId: user.id,
        callerError: callerError?.message,
        callerErrorCode: callerError?.code,
        caller,
      });
      return NextResponse.json(
        {
          error: "Only an admin can set a student's PIN",
          debug: callerError
            ? `${callerError.code ?? ""} ${callerError.message}`.trim()
            : caller
            ? `signed-in account has role "${caller.role}", not admin`
            : "no profile row is visible for this session",
        },
        { status: 403 }
      );
    }

    // Read through the caller's own session, so RLS confirms this student
    // really is one of theirs before the service role touches anything.
    const { data: student } = await supabase
      .from("students")
      .select("id, full_name, profile_id, school_id")
      .eq("id", student_id)
      .single();
    if (!student) {
      return NextResponse.json({ error: "Student not found" }, { status: 404 });
    }

    const admin = createAdminClient();
    const email = studentLoginEmail(student.id);
    const password = randomStudentPassword();

    let profileId = student.profile_id as string | null;

    if (profileId) {
      const { error } = await admin.auth.admin.updateUserById(profileId, { password });
      if (error) throw error;
    } else {
      const { data: created, error } = await createProvisionedUser(admin, {
        email,
        password,
        user_metadata: {
          role: "student",
          full_name: student.full_name,
          school_id: student.school_id,
        },
      });
      if (error) throw error;
      profileId = created.user.id;
    }

    const { error: updateError } = await supabase
      .from("students")
      .update({ pin: String(pin), profile_id: profileId })
      .eq("id", student.id);
    if (updateError) throw updateError;
    // A new PIN starts with a clean slate of tries.
    await admin.from("student_signin_guard").delete().eq("student_id", student.id);

    await audit(
      admin as unknown as Db,
      { id: user.id, full_name: caller.full_name as string | null, school_id: caller.school_id as string },
      "pin.reset",
      student.full_name as string,
      student.profile_id ? "Set a new PIN" : "Made their PIN login"
    );
    return NextResponse.json({ student_id: student.id, pin: String(pin) }, { status: 200 });
  } catch (error) {
    console.error("Error setting student PIN:", error);
    const message = error instanceof Error ? error.message : "Failed to set PIN";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
