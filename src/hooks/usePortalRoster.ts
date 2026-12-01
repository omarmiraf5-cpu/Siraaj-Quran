"use client";

import { useEffect, useMemo, useState } from "react";
import {
  DEMO_ATTENDANCE,
  DEMO_CHILDREN,
  DEMO_STUDENTS,
  DEMO_CREATED_ASSIGNMENTS_KEY,
  DEMO_CREATED_STUDENTS_KEY,
  DEMO_STUDENT_OVERRIDES_KEY,
  allStudents,
  demoAssignmentsFor,
  type AttendanceDay,
  type AttendanceStatus,
  type DemoStudent,
  type StudentOverride,
} from "@/data/demo";
import type { QuranicAssignment, HifzPortion, DailyRating } from "@/hooks/useQuranicAssignments";
import { readDemoStore } from "@/lib/demoStore";
import { createClient } from "@/lib/supabase/client";
import { sessionUser } from "@/lib/supabase/sessionUser";
import { myHalaqaStudents, narrowToMine } from "@/lib/teacherScope";
import { myChildIds } from "@/hooks/useMyChildren";
import { readCache, writeCache } from "@/lib/pageCache";
import { useStudentFocus } from "@/hooks/studentFocus";

export type PortalMode = "loading" | "demo" | "real";

/**
 * Whose students a portal should show is already decided by row-level
 * security: a parent's session sees only their own children, a teacher's
 * sees their school, a student's sees themselves. So this asks for the same
 * roster in all three portals and lets the database narrow it, rather than
 * each portal carrying its own idea of scope that could drift from the
 * policy that actually enforces it.
 */
export function usePortalRoster(demoFallback: DemoStudent[] = DEMO_CHILDREN, { mineOnly = false, myChildren = false } = {}) {
  // Last time's roster straight away, if there is one; the load below
  // refreshes it.
  const key = `roster:${mineOnly}:${myChildren}`;
  const seen = readCache<{ mode: PortalMode; students: DemoStudent[] }>(key);
  const [mode, setMode] = useState<PortalMode>(seen?.mode ?? "loading");
  const [students, setStudents] = useState<DemoStudent[]>(seen?.students ?? []);
  // In a student file the office has opened: just that student.
  const focus = useStudentFocus();

  useEffect(() => {
    if (focus) return;
    const supabase = createClient();

    const load = async () => {
      const user = await sessionUser(supabase);

      if (!user) {
        setStudents(demoFallback);
        setMode("demo");
        return;
      }

      const [{ data }, mine, children] = await Promise.all([
        supabase.from("students").select("id, full_name, active").eq("active", true).order("full_name"),
        // A teacher in an academic school: just the children of their own halaqas.
        mineOnly ? myHalaqaStudents(supabase) : Promise.resolve(null),
        // The parent pages: just the children linked to this login as their
        // parent — a teacher in parent mode sees their own, not their class.
        myChildren ? myChildIds(supabase) : Promise.resolve(null),
      ]);
      const rows = children ? (data ?? []).filter((s) => children.includes(s.id)) : data ?? [];
      const roster = narrowToMine(rows.map((s) => ({ id: s.id, name: s.full_name, halaqa: "" })), mine);
      setStudents(roster);
      setMode("real");
      writeCache(key, { mode: "real", students: roster });
    };

    load().catch(() => {
      setStudents(demoFallback);
      setMode("demo");
    });
    // The fallback is a module constant at every call site; re-running on a
    // fresh array identity would reload the roster on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focused = useMemo(() => (focus ? [focus.student] : null), [focus]);
  if (focus && focused) return { mode: focus.mode, students: focused };
  return { mode, students };
}

/** The whole roster rather than just this user's slice — for the admin and
 *  teacher views that list every child in the school; in an academic
 *  school, a teacher's own halaqas'. */
export function useSchoolRoster() {
  return usePortalRoster(DEMO_STUDENTS, { mineOnly: true });
}

export interface StudentRecord {
  attendance: AttendanceDay[];
  assignments: QuranicAssignment[];
  ready: boolean;
}

/**
 * One child's register and Qur'an work. In demo mode this is the sample
 * data plus whatever a teacher has created in the browser this session;
 * against a real school it's their own rows, again scoped by RLS rather
 * than by a filter written here.
 */
export function useStudentRecord(studentId: string | null, mode: PortalMode): StudentRecord {
  const [attendance, setAttendance] = useState<AttendanceDay[]>([]);
  const [assignments, setAssignments] = useState<QuranicAssignment[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (mode === "loading" || !studentId) return;
    // This child as last seen, if they have been, while it's refreshed.
    const key = `record:${studentId}`;
    const seen = mode === "real" ? readCache<{ attendance: AttendanceDay[]; assignments: QuranicAssignment[] }>(key) : undefined;
    if (seen) {
      setAttendance(seen.attendance);
      setAssignments(seen.assignments);
      setReady(true);
    } else setReady(false);

    if (mode === "demo") {
      setAttendance(DEMO_ATTENDANCE[studentId] ?? []);
      setAssignments(
        demoAssignmentsFor(studentId, readDemoStore(DEMO_CREATED_ASSIGNMENTS_KEY, []))
      );
      setReady(true);
      return;
    }

    const supabase = createClient();
    const load = async () => {
      const [{ data: attendanceRows }, { data: assignmentRows }] = await Promise.all([
        supabase
          .from("attendance")
          .select("class_date, status")
          .eq("student_id", studentId)
          .order("class_date", { ascending: false })
          .limit(20),
        supabase
          .from("quranic_assignments")
          .select("*")
          .eq("student_id", studentId)
          .order("assigned_at", { ascending: false }),
      ]);

      const days: AttendanceDay[] = (attendanceRows ?? []).map((a) => ({
        date: a.class_date,
        status: a.status as AttendanceStatus,
      }));
      const work: QuranicAssignment[] = (assignmentRows ?? []).map((a) => ({
        id: a.id,
        student_id: a.student_id,
        teacher_id: a.teacher_id,
        surah: a.surah,
        ayah_start: a.ayah_start,
        surah_end: a.surah_end ?? a.surah,
        ayah_end: a.ayah_end,
        portion: (a.portion ?? "new") as HifzPortion,
        assigned_at: a.assigned_at,
        due_date: a.due_date,
        status: a.status,
        memorization_level: a.memorization_level ?? 0,
        daily_rating: (a.daily_rating ?? null) as DailyRating | null,
        teacher_notes: a.teacher_notes,
        student_notes: a.student_notes,
        created_at: a.created_at,
        updated_at: a.updated_at,
      }));
      setAttendance(days);
      setAssignments(work);
      writeCache(key, { attendance: days, assignments: work });
    };

    load().finally(() => setReady(true));
  }, [studentId, mode]);

  return { attendance, assignments, ready };
}

/** The demo roster merged with anything the admin portal added locally —
 *  used as the demo-mode fallback where the full school list is wanted. */
export function demoSchoolRoster(): DemoStudent[] {
  return allStudents(
    readDemoStore(DEMO_CREATED_STUDENTS_KEY, []),
    readDemoStore<Record<string, StudentOverride>>(DEMO_STUDENT_OVERRIDES_KEY, {})
  );
}
