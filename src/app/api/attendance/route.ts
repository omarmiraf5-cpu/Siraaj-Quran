import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { NextRequest, NextResponse } from "next/server";
import { addDays } from "@/lib/planDates";
import {
  ABSENCE_ALERT_DAYS,
  absenceRunContaining,
  type RegisterStatus,
} from "@/lib/attendanceRules";
import {
  isError,
  loadSchoolSettings,
  notify,
  requireMember,
  schoolAdmins,
  schoolToday,
  shortDate,
  type Db,
  type NewNotification,
} from "@/lib/attendanceServer";
import { cleanDetail, type MarkDetail } from "@/lib/absence";
import { excusedOn } from "@/lib/absenceServer";
import { auditMany } from "@/lib/audit";
import { attendanceMessage, officeEmail, parentContacts, sendAll } from "@/lib/schoolEmails";

/**
 * Saving a day's register — and, once it is saved, telling a child's
 * parents and the office when it makes ABSENCE_ALERT_DAYS school days in a
 * row that the child was marked absent.
 *
 * The register itself is written through the teacher's own session, the
 * same rows and the same "own classes" policy the page used to write
 * directly. Working out the run needs every teacher's marks for the child,
 * not just this one's, so that read — and writing notices for other
 * people — uses the service role, only for children the teacher's own
 * session has already shown it can see.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES: RegisterStatus[] = ["present", "late", "absent", "excused"];

// POST { date, records: { [student_id]: "present" | "late" | "absent" | "excused" },
//        cleared?: student_id[], details?: { [student_id]: { arrived_at, late_reason, left_at, left_reason } } }
export async function POST(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const me = await requireMember(supabase, ["teacher", "admin"]);
  if (isError(me)) return me.error;

  try {
    const body = (await req.json().catch(() => null)) ?? {};
    const date = String(body.date ?? "");
    const records = (body.records ?? {}) as Record<string, string>;
    if (!ISO_DATE.test(date)) return NextResponse.json({ error: "Which day is this register for?" }, { status: 400 });
    const settings = await loadSchoolSettings(supabase, me.school_id);
    if (date > addDays(schoolToday(settings), 1)) {
      return NextResponse.json({ error: "A register can't be taken for a day that hasn't come yet" }, { status: 400 });
    }
    const entries = Object.entries(records);
    if (entries.some(([, s]) => !STATUSES.includes(s as RegisterStatus))) {
      return NextResponse.json({ error: "Each mark must be present, late, absent or excused" }, { status: 400 });
    }
    // The register page sends just what it changed since it opened or last
    // saved: the marks it set (records) and the ones it took off (cleared).
    // So two teachers sharing a halaqa each change only what they touched,
    // and each child keeps one mark a day. A page from before this sends no
    // `cleared`, and its marks replace its own for the day, as they did.
    const cleared: string[] | null = Array.isArray(body.cleared)
      ? [...new Set((body.cleared as unknown[]).filter((x): x is string => typeof x === "string"))]
      : null;

    const ids = [...new Set([...entries.map(([id]) => id), ...(cleared ?? [])])];
    const { data: visible, error: visError } = ids.length
      ? await supabase.from("students").select("id, full_name").in("id", ids)
      : { data: [], error: null };
    if (visError) throw visError;
    const names = new Map((visible ?? []).map((s) => [s.id as string, s.full_name as string]));
    if (names.size !== ids.length) {
      return NextResponse.json({ error: "Some of those students aren't in your school" }, { status: 400 });
    }
    // A late arrival's time and reason, and an early departure's, by child.
    const details = (body.details && typeof body.details === "object" ? body.details : {}) as Record<string, unknown>;
    const detailOf = (id: string, status: string): MarkDetail => cleanDetail(details[id], status);

    // The day's marks before this save, whoever made them: what changed is
    // what parents hear about and what the audit log keeps.
    const service = createAdminClient() as unknown as Db;
    const { data: beforeRows } = ids.length
      ? await service.from("attendance").select("student_id, status").eq("school_id", me.school_id).eq("class_date", date).in("student_id", ids)
      : { data: [] };
    const before = new Map(((beforeRows ?? []) as Array<{ student_id: string; status: string }>).map((r) => [r.student_id, r.status]));

    // A child whose parent reported them away all day counts as excused,
    // unless the office has said that absence isn't excused.
    const reported = await excusedOn(service, me.school_id, entries.filter(([, s]) => s === "absent").map(([id]) => id), date);
    for (const e of entries) if (e[1] === "absent" && reported.has(e[0])) e[1] = "excused";

    // Marks are replaced rather than upserted: class_id is null on every row
    // here, and Postgres never treats two nulls as equal, so an upsert would
    // pile up duplicates on every re-save.
    if (cleared) {
      // Each child this save touched loses the day's mark it had: this
      // teacher's own, or one a teacher sharing their halaqa set.
      const shared = me.role === "teacher" ? await taughtStudentIds(supabase) : new Set<string>();
      const theirs = ids.filter((id) => shared.has(id));
      if (ids.length > 0) {
        const { error } = await supabase
          .from("attendance")
          .delete()
          .eq("teacher_id", me.id)
          .eq("class_date", date)
          .in("student_id", ids);
        if (error) throw error;
      }
      if (theirs.length > 0) {
        const { error } = await supabase.from("attendance").delete().eq("class_date", date).in("student_id", theirs);
        if (error) throw error;
      }
    } else {
      const { error: deleteError } = await supabase
        .from("attendance")
        .delete()
        .eq("teacher_id", me.id)
        .eq("class_date", date);
      if (deleteError) throw deleteError;
    }
    if (entries.length > 0) {
      const rows = entries.map(([student_id, status]) => ({
        student_id,
        class_date: date,
        status,
        teacher_id: me.id,
        school_id: me.school_id,
        ...detailOf(student_id, status),
      }));
      let { error: insertError } = await supabase.from("attendance").insert(rows);
      // Before the update that adds the times and reasons: the marks alone.
      if (insertError && (insertError.code === "42703" || insertError.code === "PGRST204")) {
        ({ error: insertError } = await supabase
          .from("attendance")
          .insert(rows.map(({ arrived_at: _a, late_reason: _l, left_at: _t, left_reason: _r, ...mark }) => mark)));
      }
      if (insertError) throw insertError;
    }

    // Changes to marks already there, and marks taken off, for the audit log.
    const changes = [
      ...entries
        .filter(([id, status]) => before.has(id) && before.get(id) !== status)
        .map(([id, status]) => ({ action: "attendance.changed", subject: names.get(id) ?? null, summary: `${date}: ${before.get(id)} → ${status}` })),
      ...(cleared ?? [])
        .filter((id) => before.has(id) && !records[id])
        .map((id) => ({ action: "attendance.cleared", subject: names.get(id) ?? null, summary: `${date}: ${before.get(id)} mark removed` })),
    ];
    await auditMany(service, me, changes);

    const absent = entries.filter(([, s]) => s === "absent").map(([id]) => id);
    const alerts = absent.length ? await alertLongAbsences(me, absent, names, date) : [];
    // Newly absent or late, today: their parents get an email, where the school has them on.
    const fresh = entries.filter(([id, s]) => (s === "absent" || s === "late") && before.get(id) !== s);
    const emailed = fresh.length ? await emailParents(service, me, fresh, names, date, detailOf) : 0;
    return NextResponse.json({ ok: true, saved: entries.length, alerts, emailed, excused_by_report: [...reported] });
  } catch (error) {
    console.error("Attendance: could not save the register", error);
    return NextResponse.json({ error: "Could not save the register — please try again" }, { status: 500 });
  }
}

/**
 * An email to each parent of a child just marked absent or late — once per
 * child, day and mark, whoever saves the register and however often, kept
 * track of as a notice (which also shows in the parent's portal and on
 * their phone). Only where the office has switched these emails on, and
 * only for today's register: a mark put right later isn't news at home.
 */
async function emailParents(
  service: Db,
  me: { id: string; school_id: string },
  fresh: Array<[string, string]>,
  names: Map<string, string>,
  date: string,
  detailOf: (id: string, status: string) => MarkDetail
): Promise<number> {
  try {
    const [{ data: school, error }, settings] = await Promise.all([
      service.from("schools").select("name, email, attendance_emails").eq("id", me.school_id).maybeSingle(),
      loadSchoolSettings(service, me.school_id),
    ]);
    if (error || school?.attendance_emails !== true || date !== schoolToday(settings)) return 0;
    const contacts = await parentContacts(service, fresh.map(([id]) => id));
    const notices: NewNotification[] = [];
    for (const [sid, status] of fresh) {
      const child = names.get(sid) ?? "Your child";
      for (const p of contacts.get(sid) ?? []) {
        notices.push({
          school_id: me.school_id,
          recipient_id: p.id,
          student_id: sid,
          kind: "attendance_mark" as NewNotification["kind"],
          title: status === "absent" ? `${child} was absent today` : `${child} was late today`,
          body: status === "absent" ? `${child} was marked absent on ${shortDate(date)}.` : `${child} arrived late on ${shortDate(date)}.`,
          dedupe_key: `mark:${sid}:${date}:${status}`,
        });
      }
    }
    if (notices.length === 0) return 0;
    // Claimed first: only the notices this save made new are emailed.
    const { data: claimed, error: claimError } = await service
      .from("notifications")
      .upsert(notices, { onConflict: "recipient_id,dedupe_key", ignoreDuplicates: true })
      .select("recipient_id, student_id, dedupe_key");
    if (claimError) {
      console.error("Attendance emails: could not record", claimError);
      return 0;
    }
    const replyTo = await officeEmail(service, me.school_id, (school?.email as string | null) ?? null);
    const emails = ((claimed ?? []) as Array<{ recipient_id: string; student_id: string; dedupe_key: string }>).flatMap((c) => {
      const p = (contacts.get(c.student_id) ?? []).find((x) => x.id === c.recipient_id);
      const status = c.dedupe_key.endsWith(":absent") ? "absent" : "late";
      if (!p) return [];
      const d = detailOf(c.student_id, status);
      return [
        attendanceMessage(
          school!.name as string,
          p,
          { child: names.get(c.student_id) ?? "Your child", status, date, arrivedAt: d.arrived_at, reason: d.late_reason },
          replyTo
        ),
      ];
    });
    return (await sendAll("Attendance emails", emails)).sent;
  } catch (e) {
    console.error("Attendance emails: failed", e);
    return 0;
  }
}

interface LongAbsence {
  student_id: string;
  name: string;
  count: number;
  from: string;
  to: string;
  parents_notified: number;
  /** True the save that first took the run to the threshold; false on the
   *  days after, when everyone has already been told about this run. */
  newly_notified: boolean;
}

async function alertLongAbsences(
  me: { id: string; school_id: string },
  studentIds: string[],
  names: Map<string, string>,
  date: string
): Promise<LongAbsence[]> {
  const admin = createAdminClient() as unknown as Db;
  const [{ data: rows, error }, { data: links }] = await Promise.all([
    admin
      .from("attendance")
      .select("student_id, class_date, status")
      .in("student_id", studentIds)
      .eq("school_id", me.school_id),
    admin.from("parent_students").select("parent_id, student_id").in("student_id", studentIds),
  ]);
  if (error) throw error;

  const parentIds = [...new Set((links ?? []).map((l) => l.parent_id as string))];
  const { data: parents } = parentIds.length
    ? await admin.from("profiles").select("id, active, school_id").in("id", parentIds)
    : { data: [] };
  const activeParents = new Set(
    (parents ?? []).filter((p) => p.active !== false && p.school_id === me.school_id).map((p) => p.id as string)
  );
  const admins = await schoolAdmins(admin, me.school_id);

  const out: LongAbsence[] = [];
  const notices: NewNotification[] = [];
  const keyOf = (sid: string, from: string) => `absence-run:${sid}:${from}`;
  const { data: sent } = await admin
    .from("notifications")
    .select("dedupe_key")
    .eq("school_id", me.school_id)
    .in("student_id", studentIds)
    .eq("kind", "absence_streak");
  const alreadySent = new Set((sent ?? []).map((n) => n.dedupe_key as string));
  for (const sid of studentIds) {
    const run = absenceRunContaining(
      (rows ?? [])
        .filter((r) => r.student_id === sid)
        .map((r) => ({ date: r.class_date as string, status: r.status as RegisterStatus })),
      date
    );
    if (!run || run.count < ABSENCE_ALERT_DAYS) continue;

    const name = names.get(sid) ?? "A student";
    const first = name.split(" ")[0];
    const span = `from ${shortDate(run.from)} to ${shortDate(run.to)}`;
    const key = keyOf(sid, run.from);
    const parents = (links ?? [])
      .filter((l) => l.student_id === sid && activeParents.has(l.parent_id as string))
      .map((l) => l.parent_id as string);

    for (const parent of parents) {
      notices.push({
        school_id: me.school_id,
        recipient_id: parent,
        student_id: sid,
        kind: "absence_streak",
        title: `${first} has missed ${run.count} school days in a row`,
        body: `${name} was marked absent on ${run.count} school days in a row, ${span}. Please get in touch with the school to let them know what's happening.`,
        dedupe_key: key,
      });
    }
    for (const a of admins) {
      notices.push({
        school_id: me.school_id,
        recipient_id: a.id,
        student_id: sid,
        kind: "absence_streak",
        title: `${name}: absent ${run.count} school days in a row`,
        body:
          `Marked absent ${span}. ` +
          (parents.length > 0
            ? `${parents.length === 1 ? "Their parent has" : "Their parents have"} been notified in the portal.`
            : "No parent account is linked to this student, so nobody at home has been told — call the family."),
        dedupe_key: key,
      });
    }
    out.push({
      student_id: sid,
      name,
      count: run.count,
      from: run.from,
      to: run.to,
      parents_notified: parents.length,
      newly_notified: !alreadySent.has(key),
    });
  }
  await notify(admin, notices);
  return out;
}

/** The children in the halaqas this teacher teaches, alone or with others. */
async function taughtStudentIds(supabase: Db): Promise<Set<string>> {
  // A teacher's session sees the enrolments of exactly those halaqas.
  const { data, error } = await supabase.from("class_enrollments").select("student_id");
  if (error) throw error;
  return new Set(((data ?? []) as Array<{ student_id: string }>).map((e) => e.student_id));
}
