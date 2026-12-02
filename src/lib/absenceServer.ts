import "server-only";

import type { Db } from "@/lib/attendanceServer";
import type { AbsenceReport, Reason, ReportKind } from "@/lib/absence";
import { excuses, hhmm, isAbsence } from "@/lib/absence";
import type { StudentInfo } from "@/lib/juzTestsServer";
import { peopleNames } from "@/lib/opsServer";

/** Every column, and the ones there were before the update that adds the office's excused mark. */
export const REPORT_COLUMNS_BEFORE =
  "id, student_id, reported_by, kind, start_date, end_date, arrive_time, leave_time, return_time, reason, note, seen_by, seen_at, cancelled_at, created_at, updated_at";
export const REPORT_COLUMNS = `${REPORT_COLUMNS_BEFORE}, excused, excused_by, excused_at`;

const missingColumn = (e: { code?: string } | null | undefined) => e?.code === "42703" || e?.code === "PGRST204";

/**
 * Reads reports with every column, and again without the office's excused
 * mark if the update that adds it hasn't been run: those read as not
 * looked at, so an absence still counts as excused.
 */
export async function readReports<T>(
  run: (columns: string) => PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>
): Promise<{ data: T | null; error: { code?: string; message?: string } | null }> {
  const first = await run(REPORT_COLUMNS);
  return missingColumn(first.error) ? run(REPORT_COLUMNS_BEFORE) : first;
}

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
  excused?: boolean | null;
  excused_by?: string | null;
  excused_at?: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Report rows as the pages read them: with the child's, the reporter's and the reader's names. */
export async function asReports(admin: Db, rows: ReportRow[], info: Map<string, StudentInfo>): Promise<AbsenceReport[]> {
  const names = await peopleNames(admin, rows.flatMap((r) => [r.reported_by, r.seen_by, r.excused_by]));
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
      excused: r.excused ?? null,
      excused_by_name: r.excused_by ? names.get(r.excused_by) ?? null : null,
      excused_at: r.excused_at ?? null,
      cancelled_at: r.cancelled_at,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });
}

/**
 * The register follows a report about a child being away all day: on its
 * days up to today, "absent" becomes "excused" while the report excuses it,
 * and back to "absent" once the office says it isn't excused. Marks the
 * teacher gave otherwise (present, late) stay as they are. Returns the days
 * changed.
 */
export async function followReport(
  admin: Db,
  schoolId: string,
  r: Pick<ReportRow, "student_id" | "kind" | "start_date" | "end_date"> & { cancelled_at?: string | null; excused?: boolean | null },
  today: string
): Promise<string[]> {
  if (!isAbsence(r.kind) || r.start_date > today) return [];
  const excused = excuses({ kind: r.kind, excused: r.excused ?? null, cancelled_at: r.cancelled_at ?? null });
  const { data, error } = await admin
    .from("attendance")
    .update({ status: excused ? "excused" : "absent" })
    .eq("school_id", schoolId)
    .eq("student_id", r.student_id)
    .gte("class_date", r.start_date)
    .lte("class_date", r.end_date < today ? r.end_date : today)
    .eq("status", excused ? "absent" : "excused")
    .select("class_date");
  if (error) return [];
  return ((data ?? []) as Array<{ class_date: string }>).map((d) => d.class_date).sort();
}

/** The children, of these, a report excuses on this day. */
export async function excusedOn(admin: Db, schoolId: string, studentIds: string[], date: string): Promise<Set<string>> {
  if (studentIds.length === 0) return new Set();
  const { data, error } = await readReports<ReportRow[]>((columns) =>
    admin
      .from("absence_reports")
      .select(columns)
      .eq("school_id", schoolId)
      .in("student_id", studentIds)
      .lte("start_date", date)
      .gte("end_date", date)
      .is("cancelled_at", null) as unknown as PromiseLike<{ data: ReportRow[] | null; error: { code?: string } | null }>
  );
  if (error) return new Set();
  return new Set((data ?? []).filter((r) => excuses({ kind: r.kind, excused: r.excused ?? null, cancelled_at: r.cancelled_at })).map((r) => r.student_id));
}
