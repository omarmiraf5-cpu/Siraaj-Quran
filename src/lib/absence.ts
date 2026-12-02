/**
 * Being away from school: the reasons a late arrival, an early departure
 * or an absence can have, and the reports parents make ahead of one. Shared
 * by the routes, the pages and the sample portal.
 */

export const REASONS = ["sick", "appointment", "family", "other"] as const;
export type Reason = (typeof REASONS)[number];
export const REASON_LABEL: Record<Reason, string> = {
  sick: "Sick",
  appointment: "Appointment",
  family: "Family matter",
  other: "Other",
};
export const isReason = (x: unknown): x is Reason => typeof x === "string" && (REASONS as readonly string[]).includes(x);

export const REPORT_KINDS = ["full_day", "late", "early_pickup", "leave_return", "multi_day"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const KIND_LABEL: Record<ReportKind, string> = {
  full_day: "Away all day",
  late: "Arriving late",
  early_pickup: "Collected early",
  leave_return: "Leaving and coming back",
  multi_day: "Away several days",
};
export const isKind = (x: unknown): x is ReportKind => typeof x === "string" && (REPORT_KINDS as readonly string[]).includes(x);

/** "09:30", a time on the school clock. */
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A time as the database gives it back ("09:30:00") as typed ("09:30"). */
export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : null);

/** How far back a parent can still report (a child off sick yesterday), and how long a run of days can be. */
export const REPORT_BACK_DAYS = 7;
export const REPORT_MAX_DAYS = 60;

export interface AbsenceReport {
  id: string;
  student_id: string;
  student_name: string;
  halaqa: string | null;
  teacher: string | null;
  kind: ReportKind;
  start_date: string;
  end_date: string;
  arrive_time: string | null;
  leave_time: string | null;
  return_time: string | null;
  reason: Reason;
  note: string | null;
  reported_by_name: string | null;
  seen_at: string | null;
  seen_by_name: string | null;
  /** The office's say: true excused, false not excused, null not looked at (an absence still counts as excused). */
  excused: boolean | null;
  excused_by_name: string | null;
  excused_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReportInput {
  student_id: string;
  kind: ReportKind;
  start_date: string;
  end_date: string;
  arrive_time: string | null;
  leave_time: string | null;
  return_time: string | null;
  reason: Reason;
  note: string | null;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/**
 * A report as a parent filled it in, checked and tidied: the times its
 * kind needs and no others, one day unless it's several. Errors are in the
 * words the form shows.
 */
export function checkReport(raw: Record<string, unknown>, today: string): { ok: true; value: ReportInput } | { ok: false; error: string } {
  const kind = raw.kind;
  if (!isKind(kind)) return { ok: false, error: "Choose what kind of absence it is" };
  const reason = raw.reason;
  if (!isReason(reason)) return { ok: false, error: "Choose a reason" };
  const student_id = String(raw.student_id ?? "");
  if (!student_id) return { ok: false, error: "Choose your child" };
  const start = String(raw.start_date ?? "");
  if (!ISO_DATE.test(start)) return { ok: false, error: "Choose the day" };
  if (start < addDays(today, -REPORT_BACK_DAYS)) return { ok: false, error: "That day is too long ago to report" };
  let end = start;
  if (kind === "multi_day") {
    end = String(raw.end_date ?? "");
    if (!ISO_DATE.test(end)) return { ok: false, error: "Choose the last day they'll be away" };
    if (end < start) return { ok: false, error: "The last day can't be before the first" };
    if (dayCount(start, end) > REPORT_MAX_DAYS) return { ok: false, error: "That's too many days for one report" };
  }
  const time = (k: string) => {
    const v = raw[k];
    return typeof v === "string" && TIME.test(v.slice(0, 5)) ? v.slice(0, 5) : null;
  };
  const arrive_time = kind === "late" ? time("arrive_time") : null;
  const leave_time = kind === "early_pickup" || kind === "leave_return" ? time("leave_time") : null;
  const return_time = kind === "leave_return" ? time("return_time") : null;
  if (kind === "late" && !arrive_time) return { ok: false, error: "When will they arrive?" };
  if ((kind === "early_pickup" || kind === "leave_return") && !leave_time) return { ok: false, error: "When will they be collected?" };
  if (kind === "leave_return" && !return_time) return { ok: false, error: "When will they be back?" };
  if (kind === "leave_return" && return_time! <= leave_time!) return { ok: false, error: "They have to be back after they leave" };
  const noteText = typeof raw.note === "string" ? raw.note.trim() : "";
  if (noteText.length > 500) return { ok: false, error: "The note is too long" };
  return {
    ok: true,
    value: { student_id, kind, start_date: start, end_date: end, arrive_time, leave_time, return_time, reason, note: noteText || null },
  };
}

/** Whether a report is about this day. */
export const covers = (r: Pick<AbsenceReport, "start_date" | "end_date" | "cancelled_at">, date: string) =>
  !r.cancelled_at && r.start_date <= date && date <= r.end_date;

/** Away the whole day (or days), as opposed to arriving late or leaving early. */
export const isAbsence = (kind: ReportKind) => kind === "full_day" || kind === "multi_day";

/**
 * Whether a report makes its days' absence count as excused in the
 * register: an absence a parent reported does, unless the office has said
 * it isn't excused.
 */
export const excuses = (r: Pick<AbsenceReport, "kind" | "excused" | "cancelled_at">) => !r.cancelled_at && isAbsence(r.kind) && r.excused !== false;

/** Whether it's past the office's same-day cutoff ("HH:MM" on the school clock); no cutoff, never. */
export const pastCutoff = (cutoff: string | null | undefined, now: string) => Boolean(cutoff) && now >= cutoff!.slice(0, 5);

/** Whether a report's days take in today. */
export const takesInToday = (r: { start_date: string; end_date: string }, today: string) => r.start_date <= today && today <= r.end_date;

/** A parent can change or cancel a report until its last day is over. */
export const stillOpen = (r: Pick<AbsenceReport, "end_date" | "cancelled_at">, today: string) => !r.cancelled_at && r.end_date >= today;

/** "Arriving late, 09:30" — what the report says about the day, in English (pages translate the parts). */
export function reportTimes(r: Pick<AbsenceReport, "kind" | "arrive_time" | "leave_time" | "return_time">): string {
  if (r.kind === "late" && r.arrive_time) return `≈ ${hhmm(r.arrive_time)}`;
  if (r.kind === "early_pickup" && r.leave_time) return `${hhmm(r.leave_time)}`;
  if (r.kind === "leave_return" && r.leave_time && r.return_time) return `${hhmm(r.leave_time)}–${hhmm(r.return_time)}`;
  return "";
}

/* ── The register's own details ── */

/** A late arrival's or early departure's time and reason, as the register keeps them. */
export interface MarkDetail {
  arrived_at: string | null;
  late_reason: Reason | null;
  left_at: string | null;
  left_reason: Reason | null;
}
export const NO_DETAIL: MarkDetail = { arrived_at: null, late_reason: null, left_at: null, left_reason: null };

/** A detail as sent, made safe: a late time only on a late mark, a left time with its reason. */
export function cleanDetail(raw: unknown, status: string | null): MarkDetail {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const t = (k: string) => (typeof d[k] === "string" && TIME.test((d[k] as string).slice(0, 5)) ? (d[k] as string).slice(0, 5) : null);
  const r = (k: string) => (isReason(d[k]) ? (d[k] as Reason) : null);
  const late = status === "late";
  // Leaving early only means something for a child who was there.
  const there = status === "present" || status === "late";
  const left_at = there ? t("left_at") : null;
  return {
    arrived_at: late ? t("arrived_at") : null,
    late_reason: late ? r("late_reason") : null,
    left_at,
    left_reason: left_at ? r("left_reason") : null,
  };
}
