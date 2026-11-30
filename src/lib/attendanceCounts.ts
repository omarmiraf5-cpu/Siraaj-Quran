import "server-only";

import type { Db } from "@/lib/attendanceServer";

export interface AttendanceCounts {
  present: number;
  late: number;
  absent: number;
  excused: number;
}

const WORST: Record<keyof AttendanceCounts, number> = { present: 0, excused: 1, late: 2, absent: 3 };

/**
 * Each student's days present, late, absent and excused between two dates:
 * one mark per day (the less good one, when a child was marked in two
 * halaqas). For report cards and the monthly reports.
 */
export async function attendanceCounts(admin: Db, schoolId: string, studentIds: string[], from: string, to: string): Promise<Map<string, AttendanceCounts>> {
  const out = new Map<string, AttendanceCounts>();
  if (studentIds.length === 0) return out;
  const day = new Map<string, keyof AttendanceCounts>();
  for (let i = 0; i < studentIds.length; i += 300) {
    const ids = studentIds.slice(i, i + 300);
    for (let page = 0; ; page += 1000) {
      const { data, error } = await admin
        .from("attendance")
        .select("student_id, class_date, status")
        .eq("school_id", schoolId)
        .in("student_id", ids)
        .gte("class_date", from)
        .lte("class_date", to)
        .order("id")
        .range(page, page + 999);
      if (error) throw error;
      for (const r of (data ?? []) as Array<{ student_id: string; class_date: string; status: keyof AttendanceCounts }>) {
        const k = `${r.student_id}|${r.class_date}`;
        const had = day.get(k);
        if (!had || WORST[r.status] > WORST[had]) day.set(k, r.status);
      }
      if (!data || data.length < 1000) break;
    }
  }
  for (const [k, status] of day) {
    const sid = k.slice(0, k.indexOf("|"));
    const c = out.get(sid) ?? { present: 0, late: 0, absent: 0, excused: 0 };
    c[status] += 1;
    out.set(sid, c);
  }
  return out;
}
