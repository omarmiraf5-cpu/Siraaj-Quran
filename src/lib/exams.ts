/**
 * Quarterly exams: what a period and an exam look like to the pages, and
 * how an exam stands. Shared by the routes, the pages and the sample portal.
 */

export interface ExamPeriod {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  pass_mark: number;
  created_at: string;
}

export interface Exam {
  id: string;
  period_id: string;
  student_id: string;
  student_name: string;
  halaqa: string | null;
  teacher: string | null;
  juz: number;
  exam_date: string | null;
  exam_time: string | null;
  examiner_id: string | null;
  examiner_name: string | null;
  /** Out of 100; null until marked (and, for a parent, until released). */
  score: number | null;
  absent: boolean;
  comment: string | null;
  makeup_of: string | null;
  released_at: string | null;
  cancelled_at: string | null;
  marked_at: string | null;
  created_at: string;
}

export interface ExamChange {
  id: string;
  exam_id: string;
  changed_by_name: string | null;
  change: string;
  created_at: string;
}

export type ExamStatus = "to_schedule" | "scheduled" | "absent" | "passed" | "failed" | "cancelled";

export function examStatus(e: Pick<Exam, "cancelled_at" | "absent" | "score" | "exam_date" | "exam_time" | "examiner_id">, passMark: number): ExamStatus {
  if (e.cancelled_at) return "cancelled";
  if (e.absent) return "absent";
  if (e.score !== null) return e.score >= passMark ? "passed" : "failed";
  if (e.exam_date && e.exam_time && e.examiner_id) return "scheduled";
  return "to_schedule";
}

export const STATUS_LABEL: Record<ExamStatus, string> = {
  to_schedule: "To schedule",
  scheduled: "Booked",
  absent: "Absent",
  passed: "Passed",
  failed: "Not passed",
  cancelled: "Cancelled",
};

/** An exam that was missed or not passed, with no make-up booked for it yet. */
export function needsMakeup(e: Exam, all: Exam[], passMark: number): boolean {
  const s = examStatus(e, passMark);
  if (s !== "absent" && s !== "failed") return false;
  return !all.some((x) => x.makeup_of === e.id && !x.cancelled_at);
}

/** The exam a student's Juz stands on now: the latest make-up if there is one. */
export function latestFor(e: Exam, all: Exam[]): Exam {
  let cur = e;
  for (;;) {
    const next = all.find((x) => x.makeup_of === cur.id && !x.cancelled_at);
    if (!next) return cur;
    cur = next;
  }
}

export const JUZ_NUMBERS = Array.from({ length: 30 }, (_, i) => i + 1);

/** Parents hear about an exam this many days before it, unless the office says otherwise (1 to 14). */
export const DEFAULT_REMINDER_DAYS = 3;
export const REMINDER_DAY_CHOICES = Array.from({ length: 14 }, (_, i) => i + 1);
export const okReminderDays = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 14;

/** "Tue 3 Mar 2026, 10:30" for an email or a card, spelled out by hand so every runtime writes it the same. */
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function longDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export function clock(t: string | null): string {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${suffix}`;
}
