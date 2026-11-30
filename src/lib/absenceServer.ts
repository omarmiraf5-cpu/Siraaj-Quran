import "server-only";

import type { Db } from "@/lib/attendanceServer";
import type { AbsenceReport, Reason, ReportKind } from "@/lib/absence";
import { hhmm } from "@/lib/absence";
import type { StudentInfo } from "@/lib/juzTestsServer";
import { peopleNames } from "@/lib/opsServer";

export const REPORT_COLUMNS =
  "id, student_id, reported_by, kind, start_date, end_date, arrive_time, leave_time, return_time, reason, note, seen_by, seen_at, cancelled_at, created_at, updated_at";

export interface ReportRow {
  id: string;
  student_id: string;
  reported_by: string | null;
  kind: ReportKind;
  start_date: string;
  end_date: string;
  arrive_time: string | null;
  leave_time: string | null;
  return_time: string | null;
  reason: Reason;
  note: string | null;
  seen_by: string | null;
  seen_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Report rows as the pages read them: with the child's, the reporter's and the reader's names. */
export async function asReports(admin: Db, rows: ReportRow[], info: Map<string, StudentInfo>): Promise<AbsenceReport[]> {
  const names = await peopleNames(admin, rows.flatMap((r) => [r.reported_by, r.seen_by]));
  return rows.map((r) => {
    const s = info.get(r.student_id);
    return {
      id: r.id,
      student_id: r.student_id,
      student_name: s?.name ?? "",
      halaqa: s?.halaqa ?? null,
      teacher: s?.teacher ?? null,
      kind: r.kind,
      start_date: r.start_date,
      end_date: r.end_date,
      arrive_time: hhmm(r.arrive_time),
      leave_time: hhmm(r.leave_time),
      return_time: hhmm(r.return_time),
      reason: r.reason,
      note: r.note,
      reported_by_name: r.reported_by ? names.get(r.reported_by) ?? null : null,
      seen_at: r.seen_at,
      seen_by_name: r.seen_by ? names.get(r.seen_by) ?? null : null,
      cancelled_at: r.cancelled_at,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });
}
