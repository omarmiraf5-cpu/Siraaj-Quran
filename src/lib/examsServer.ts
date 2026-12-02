import "server-only";

import { NextResponse } from "next/server";
import { notify, shortDate, type Db, type NewNotification } from "@/lib/attendanceServer";
import { hhmm } from "@/lib/absence";
import { DEFAULT_REMINDER_DAYS, okReminderDays, type Exam, type ExamPeriod } from "@/lib/exams";
import type { StudentInfo } from "@/lib/juzTestsServer";
import type { OpsContext } from "@/lib/opsServer";
import { examBookedMessage, examReminderMessage, examResultMessage, officeEmail, parentContacts, sendAll } from "@/lib/schoolEmails";

/**
 * Quarterly exams on the server: reading them with names, the change log,
 * and the emails to parents (booked or moved, the days before the office chose, the
 * result once released). Each email is claimed in the exam's own row
 * before it goes, so it goes once however often a page is saved.
 */

export const PERIOD_COLUMNS = "id, name, starts_on, ends_on, pass_mark, created_at";
export const EXAM_COLUMNS =
  "id, school_id, period_id, student_id, juz, exam_date, exam_time, examiner_id, score, absent, comment, makeup_of, released_at, cancelled_at, marked_at, created_at, booked_email_for, reminder_sent_for, result_emailed_at";

export interface ExamRow {
  id: string;
  school_id: string;
  period_id: string;
  student_id: string;
  juz: number;
  exam_date: string | null;
  exam_time: string | null;
  examiner_id: string | null;
  score: number | null;
  absent: boolean;
  comment: string | null;
  makeup_of: string | null;
  released_at: string | null;
  cancelled_at: string | null;
  marked_at: string | null;
  created_at: string;
  booked_email_for: string | null;
  reminder_sent_for: string | null;
  result_emailed_at: string | null;
}

export const notEnabled = () =>
  NextResponse.json({ error: "Exams aren't switched on for this school. The office can turn them on." }, { status: 409 });

/** The rows as the pages read them, with the student's, halaqa's, teacher's and examiner's names. */
export function asExams(rows: ExamRow[], info: Map<string, StudentInfo>, people: Map<string, string>): Exam[] {
  return rows.map((r) => ({
    id: r.id,
    period_id: r.period_id,
    student_id: r.student_id,
    student_name: info.get(r.student_id)?.name ?? "A student",
    halaqa: info.get(r.student_id)?.halaqa ?? null,
    teacher: info.get(r.student_id)?.teacher ?? null,
    juz: r.juz,
    exam_date: r.exam_date,
    exam_time: hhmm(r.exam_time),
    examiner_id: r.examiner_id,
    examiner_name: r.examiner_id ? people.get(r.examiner_id) ?? null : null,
    score: r.score,
    absent: r.absent,
    comment: r.comment,
    makeup_of: r.makeup_of,
    released_at: r.released_at,
    cancelled_at: r.cancelled_at,
    marked_at: r.marked_at,
    created_at: r.created_at,
  }));
}

/** For a parent: nothing of the result until the office releases it. */
export function withheld(e: Exam): Exam {
  return e.released_at ? e : { ...e, score: null, absent: false, comment: null, marked_at: null };
}

export const periodOf = (p: Record<string, unknown>): ExamPeriod => p as unknown as ExamPeriod;

/** Who can examine: the school's teachers and office, switched on. */
export async function staffOf(admin: Db, schoolId: string): Promise<Array<{ id: string; name: string; role: "admin" | "teacher" }>> {
  const [{ data: here }, { data: members }] = await Promise.all([
    admin.from("profiles").select("id, full_name, role, active").eq("school_id", schoolId).in("role", ["teacher", "admin"]),
    admin.from("school_memberships").select("user_id, active").eq("school_id", schoolId),
  ]);
  const rows = (here ?? []) as Array<{ id: string; full_name: string; role: "admin" | "teacher"; active: boolean | null }>;
  const extra = ((members ?? []) as Array<{ user_id: string; active: boolean | null }>)
    .filter((m) => m.active !== false && !rows.some((r) => r.id === m.user_id))
    .map((m) => m.user_id);
  if (extra.length) {
    const { data } = await admin.from("profiles").select("id, full_name, role, active").in("id", extra).in("role", ["teacher", "admin"]);
    rows.push(...((data ?? []) as typeof rows));
  }
  return rows
    .filter((r) => r.active !== false)
    .map((r) => ({ id: r.id, name: r.full_name, role: r.role }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Lines in an exam's change log, by the caller. */
export async function logChanges(ctx: OpsContext, rows: Array<{ exam_id: string; change: string }>): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await ctx.admin.from("exam_changes").insert(
    rows.map((r) => ({
      exam_id: r.exam_id,
      school_id: ctx.me.school_id,
      changed_by: ctx.me.id,
      changed_by_name: ctx.me.full_name,
      change: r.change.slice(0, 500),
    }))
  );
  if (error) console.error("Exam changes: could not write", error);
}

/** What a booking was last emailed as: the day, time and examiner. */
export const bookingKey = (e: Pick<ExamRow, "exam_date" | "exam_time" | "examiner_id">) =>
  e.exam_date && e.exam_time && e.examiner_id ? `${e.exam_date} ${hhmm(e.exam_time)} ${e.examiner_id}` : null;

/** "Tue 3 Mar at 10:30 with Ms. Farah" for the change log. */
export function bookingWords(e: Pick<ExamRow, "exam_date" | "exam_time" | "examiner_id">, people: Map<string, string>): string {
  if (!e.exam_date) return "not booked";
  return `${shortDate(e.exam_date)}${e.exam_time ? ` at ${hhmm(e.exam_time)}` : ""}${e.examiner_id ? ` with ${people.get(e.examiner_id) ?? "an examiner"}` : ""}`;
}

/**
 * Emails the parents of each exam whose booking (day, time and examiner)
 * is complete and not yet emailed as it now stands: "booked", or "moved"
 * when an earlier booking had been emailed. Never throws.
 */
export async function sendBookingEmails(ctx: OpsContext, rows: ExamRow[], info: Map<string, StudentInfo>, people: Map<string, string>): Promise<number> {
  try {
    const due = rows.filter((e) => {
      const key = bookingKey(e);
      return key && key !== e.booked_email_for && !e.cancelled_at && e.score === null && !e.absent && e.exam_date! >= ctx.today;
    });
    if (due.length === 0) return 0;
    // Claimed against the value read, so two saves at once send it once.
    const claimed: Array<{ row: ExamRow; moved: boolean }> = [];
    for (const e of due) {
      const key = bookingKey(e)!;
      let q = ctx.admin.from("exams").update({ booked_email_for: key }).eq("id", e.id);
      q = e.booked_email_for === null ? q.is("booked_email_for", null) : q.eq("booked_email_for", e.booked_email_for);
      const { data } = await q.select("id");
      if (data?.length) claimed.push({ row: e, moved: e.booked_email_for !== null });
    }
    if (claimed.length === 0) return 0;
    const contacts = await parentContacts(ctx.admin, [...new Set(claimed.map((c) => c.row.student_id))]);
    const replyTo = await officeEmail(ctx.admin, ctx.me.school_id, ctx.school.email);
    const notices: NewNotification[] = [];
    const emails = claimed.flatMap(({ row, moved }) => {
      const child = info.get(row.student_id)?.name ?? "Your child";
      const examiner = row.examiner_id ? people.get(row.examiner_id) ?? null : null;
      return (contacts.get(row.student_id) ?? []).map((p) => {
        notices.push({
          school_id: ctx.me.school_id,
          recipient_id: p.id,
          student_id: row.student_id,
          kind: "exam",
          title: moved ? `${child}'s exam has moved` : `${child}'s exam is booked`,
          body: `Juz ${row.juz}: ${shortDate(row.exam_date!)} at ${hhmm(row.exam_time)}${examiner ? ` with ${examiner}` : ""}.`,
          dedupe_key: `exam:booked:${row.id}:${bookingKey(row)}`,
        });
        // The reminder comes that many days before, or the day after the
        // booking if that's later than the reminder day.
        const days = ctx.school.exam_reminder_days;
        const reminded = row.exam_date! >= addDays(ctx.today, days) ? days : null;
        return examBookedMessage(ctx.school.name, p, { child, juz: row.juz, date: row.exam_date!, time: hhmm(row.exam_time), examiner }, moved, replyTo, reminded);
      });
    });
    await notify(ctx.admin, notices);
    return (await sendAll("Exam booking emails", emails)).sent;
  } catch (e) {
    console.error("Exam booking emails: failed", e);
    return 0;
  }
}

/** Emails each released result not yet emailed. Never throws. */
export async function sendResultEmails(ctx: OpsContext, ids: string[], period: ExamPeriod): Promise<number> {
  try {
    if (ids.length === 0) return 0;
    const now = new Date().toISOString();
    const claimed: ExamRow[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await ctx.admin
        .from("exams")
        .update({ result_emailed_at: now })
        .in("id", ids.slice(i, i + 200))
        .is("result_emailed_at", null)
        .not("released_at", "is", null)
        .is("cancelled_at", null)
        .select(EXAM_COLUMNS);
      claimed.push(...((data ?? []) as ExamRow[]));
    }
    if (claimed.length === 0) return 0;
    const studentIds = [...new Set(claimed.map((r) => r.student_id))];
    const [contacts, replyTo, names] = await Promise.all([
      parentContacts(ctx.admin, studentIds),
      officeEmail(ctx.admin, ctx.me.school_id, ctx.school.email),
      ctx.admin.from("students").select("id, full_name").in("id", studentIds),
    ]);
    const nameOf = new Map(((names.data ?? []) as Array<{ id: string; full_name: string }>).map((s) => [s.id, s.full_name]));
    const notices: NewNotification[] = [];
    const emails = claimed.flatMap((row) => {
      const child = nameOf.get(row.student_id) ?? "Your child";
      return (contacts.get(row.student_id) ?? []).map((p) => {
        notices.push({
          school_id: ctx.me.school_id,
          recipient_id: p.id,
          student_id: row.student_id,
          kind: "exam",
          title: `${child}'s exam result`,
          body: row.absent ? `Absent from the Juz ${row.juz} exam.` : `Juz ${row.juz}: ${row.score} out of 100.`,
          dedupe_key: `exam:result:${row.id}`,
        });
        return examResultMessage(
          ctx.school.name,
          p,
          { child, juz: row.juz, score: row.score, absent: row.absent, passMark: period.pass_mark, comment: row.comment, period: period.name },
          replyTo
        );
      });
    });
    await notify(ctx.admin, notices);
    return (await sendAll("Exam result emails", emails)).sent;
  } catch (e) {
    console.error("Exam result emails: failed", e);
    return 0;
  }
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The daily run: a reminder to the parents of every exam as many days away
 * as the school's office chose (or a day fewer, if a day's run was
 * missed), at every school with exams on.
 * `todayOf` gives each school's own date.
 */
export async function sendExamReminders(admin: Db, todayOf: (schoolId: string) => Promise<string>): Promise<{ schools: number; sent: number }> {
  const utc = new Date().toISOString().slice(0, 10);
  const { data, error } = await admin
    .from("exams")
    .select(EXAM_COLUMNS)
    .gte("exam_date", addDays(utc, 0))
    .lte("exam_date", addDays(utc, 16))
    .is("cancelled_at", null)
    .is("score", null)
    .eq("absent", false)
    .not("exam_time", "is", null)
    .not("examiner_id", "is", null);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { schools: 0, sent: 0 };
    throw error;
  }
  const bySchool = new Map<string, ExamRow[]>();
  for (const r of (data ?? []) as ExamRow[]) bySchool.set(r.school_id, [...(bySchool.get(r.school_id) ?? []), r]);
  let sent = 0;
  for (const [schoolId, rows] of bySchool) {
    const { data: school } = await admin.from("schools").select("name, email, exams_enabled").eq("id", schoolId).maybeSingle();
    if (school?.exams_enabled !== true) continue;
    // How far ahead the office wants it (before the update that adds the
    // setting: three days).
    const { data: setting, error: settingError } = await admin.from("schools").select("exam_reminder_days").eq("id", schoolId).maybeSingle();
    const days = !settingError && okReminderDays(setting?.exam_reminder_days) ? (setting!.exam_reminder_days as number) : DEFAULT_REMINDER_DAYS;
    const today = await todayOf(schoolId);
    // On the day, or the day after if that morning's run was missed — never on the exam day itself.
    const due = rows.filter(
      (r) => r.reminder_sent_for !== r.exam_date && r.exam_date! > today && r.exam_date! <= addDays(today, days) && r.exam_date! >= addDays(today, days - 1)
    );
    const claimed: ExamRow[] = [];
    for (const r of due) {
      let q = admin.from("exams").update({ reminder_sent_for: r.exam_date }).eq("id", r.id);
      q = r.reminder_sent_for === null ? q.is("reminder_sent_for", null) : q.eq("reminder_sent_for", r.reminder_sent_for);
      const { data: got } = await q.select("id");
      if (got?.length) claimed.push(r);
    }
    if (claimed.length === 0) continue;
    const studentIds = [...new Set(claimed.map((r) => r.student_id))];
    const [contacts, replyTo, students, examiners] = await Promise.all([
      parentContacts(admin, studentIds),
      officeEmail(admin, schoolId, (school.email as string | null) ?? null),
      admin.from("students").select("id, full_name").in("id", studentIds),
      admin.from("profiles").select("id, full_name").in("id", [...new Set(claimed.map((r) => r.examiner_id!))]),
    ]);
    const child = new Map(((students.data ?? []) as Array<{ id: string; full_name: string }>).map((s) => [s.id, s.full_name]));
    const examiner = new Map(((examiners.data ?? []) as Array<{ id: string; full_name: string }>).map((p) => [p.id, p.full_name]));
    const notices: NewNotification[] = [];
    const emails = claimed.flatMap((r) =>
      (contacts.get(r.student_id) ?? []).map((p) => {
        const name = child.get(r.student_id) ?? "Your child";
        notices.push({
          school_id: schoolId,
          recipient_id: p.id,
          student_id: r.student_id,
          kind: "exam",
          title: `${name}'s exam is coming up`,
          body: `Juz ${r.juz}: ${shortDate(r.exam_date!)} at ${hhmm(r.exam_time)}.`,
          dedupe_key: `exam:reminder:${r.id}:${r.exam_date}`,
        });
        return examReminderMessage(
          school.name as string,
          p,
          { child: name, juz: r.juz, date: r.exam_date!, time: hhmm(r.exam_time), examiner: examiner.get(r.examiner_id!) ?? null },
          replyTo
        );
      })
    );
    await notify(admin, notices);
    sent += (await sendAll("Exam reminders", emails)).sent;
  }
  return { schools: bySchool.size, sent };
}

/**
 * The Juz each of these students has passed in a Juz test, for choosing
 * their exam Juz. `limit` says whether the choice keeps to them: where the
 * school has Juz tests on and has heard at least one pass. A school that
 * doesn't use Juz tests chooses freely, as before.
 */
export async function passedJuz(admin: Db, schoolId: string, studentIds: string[]): Promise<{ limit: boolean; passed: Map<string, Set<number>> }> {
  const passed = new Map<string, Set<number>>();
  const [{ data: school, error: schoolError }, { count }] = await Promise.all([
    admin.from("schools").select("juz_tests_enabled").eq("id", schoolId).maybeSingle(),
    admin.from("juz_tests").select("id", { count: "exact", head: true }).eq("school_id", schoolId).eq("result", "pass").is("cancelled_at", null),
  ]);
  const limit = !schoolError && school?.juz_tests_enabled === true && (count ?? 0) > 0;
  if (!limit || studentIds.length === 0) return { limit, passed };
  for (let i = 0; i < studentIds.length; i += 300) {
    const { data } = await admin
      .from("juz_tests")
      .select("student_id, juz")
      .eq("school_id", schoolId)
      .eq("result", "pass")
      .is("cancelled_at", null)
      .in("student_id", studentIds.slice(i, i + 300));
    for (const r of (data ?? []) as Array<{ student_id: string; juz: number }>) {
      passed.set(r.student_id, (passed.get(r.student_id) ?? new Set()).add(r.juz));
    }
  }
  return { limit, passed };
}
