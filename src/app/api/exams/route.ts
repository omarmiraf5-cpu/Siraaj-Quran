import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { shortDate, type Db } from "@/lib/attendanceServer";
import { ISO_DATE, TIME, hhmm } from "@/lib/absence";
import { examStatus, type ExamPeriod } from "@/lib/exams";
import { childIds, taughtStudentIds } from "@/lib/juzTestsServer";
import { bad, isError, namesOf, needsUpdate, opsContext, peopleNames, updateFirst, type OpsContext } from "@/lib/opsServer";
import { audit, auditMany } from "@/lib/audit";
import {
  EXAM_COLUMNS,
  PERIOD_COLUMNS,
  asExams,
  bookingWords,
  logChanges,
  notEnabled,
  passedJuz,
  sendBookingEmails,
  sendResultEmails,
  staffOf,
  withheld,
  type ExamRow,
} from "@/lib/examsServer";
import { attendanceCounts } from "@/lib/attendanceCounts";

/**
 * Quarterly exams.
 *
 * GET [?period=ID][&cards=1]
 *   staff: the periods, one period's exams (the office all; a teacher their
 *   own students' and the ones they examine), the students they may choose
 *   for, and the examiners. With cards=1, each student's attendance in the
 *   period too, for report cards.
 *   a parent: their children's exams in every period, results only once
 *   released, and their attendance in each period.
 *
 * POST { action, ... }
 *   period.create | period.update | period.delete   the office
 *   choose { period_id, picks: [{ student_id, juz }] }   a teacher for their students, the office for any
 *   schedule { items: [{ id, exam_date, exam_time, examiner_id }] }   the office; parents are emailed
 *   mark { id, score, absent, comment }   the examiner, or the office
 *   makeup { id }   a new exam for one missed or not passed
 *   cancel { id }
 *   release { period_id }   the office; parents are emailed the results
 */

const MAX_PERIODS = 40;

export async function GET(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin", "teacher", "parent"]);
  if (isError(ctx)) return ctx.error;
  const { admin, me, today, school } = ctx;
  const base = { enabled: school.exams_enabled, today, role: me.role, me: me.id, school: school.name };

  const { data: periodRows, error } = await admin
    .from("exam_periods")
    .select(PERIOD_COLUMNS)
    .eq("school_id", me.school_id)
    .order("starts_on", { ascending: false })
    .limit(MAX_PERIODS);
  if (needsUpdate(error)) return NextResponse.json({ ...base, enabled: false, needs_update: true, periods: [], period: null, exams: [], students: [], examiners: [] });
  if (error) return bad("Couldn't load the exams", 500);
  const periods = (periodRows ?? []) as ExamPeriod[];

  if (me.role === "parent") {
    const kids = [...(await childIds(admin, me.id))];
    const info = await namesOf(ctx, kids);
    const children = kids.map((id) => info.get(id)).filter((s) => s && s.active).map((s) => ({ id: s!.id, name: s!.name, halaqa: s!.halaqa, teacher: s!.teacher }));
    if (kids.length === 0 || periods.length === 0) return NextResponse.json({ ...base, periods, children, exams: [], attendance: {} });
    const { data } = await admin
      .from("exams")
      .select(EXAM_COLUMNS)
      .in("student_id", kids)
      .in("period_id", periods.map((p) => p.id))
      .is("cancelled_at", null)
      .order("exam_date", { ascending: true, nullsFirst: false });
    const rows = (data ?? []) as ExamRow[];
    const people = await peopleNames(admin, rows.map((r) => r.examiner_id));
    // Attendance in each period with a released result, for its report card.
    const attendance: Record<string, Record<string, ReturnType<typeof emptyCounts>>> = {};
    for (const p of periods.filter((p) => rows.some((r) => r.period_id === p.id && r.released_at))) {
      attendance[p.id] = Object.fromEntries(await attendanceCounts(admin, me.school_id, kids, p.starts_on, p.ends_on));
    }
    return NextResponse.json({ ...base, periods, children, exams: asExams(rows, info, people).map(withheld), attendance });
  }

  const wanted = req.nextUrl.searchParams.get("period");
  const period =
    periods.find((p) => p.id === wanted) ??
    periods.find((p) => p.starts_on <= today && p.ends_on >= today) ??
    [...periods].reverse().find((p) => p.starts_on > today) ??
    periods[0] ??
    null;
  const taught = me.role === "admin" ? null : await taughtStudentIds(admin, me.id, me.school_id);
  let rows: ExamRow[] = [];
  if (period) {
    const { data, error: examError } = await admin.from("exams").select(EXAM_COLUMNS).eq("period_id", period.id).eq("school_id", me.school_id);
    if (examError) return bad("Couldn't load the exams", 500);
    rows = ((data ?? []) as ExamRow[]).filter((r) => !taught || taught.has(r.student_id) || r.examiner_id === me.id);
  }
  const [info, staff] = await Promise.all([
    taught ? namesOf(ctx, [...new Set([...taught, ...rows.map((r) => r.student_id)])]) : namesOf(ctx),
    staffOf(admin, me.school_id),
  ]);
  const people = new Map(staff.map((s) => [s.id, s.name]));
  const missing = rows.map((r) => r.examiner_id).filter((id) => id && !people.has(id));
  if (missing.length) for (const [id, name] of await peopleNames(admin, missing)) people.set(id, name);
  const students = [...info.values()]
    .filter((s) => s.active && (!taught || taught.has(s.id)))
    .map((s) => ({ id: s.id, name: s.name, halaqa: s.halaqa, teacher: s.teacher }))
    .sort((a, b) => (a.halaqa ?? "~").localeCompare(b.halaqa ?? "~") || a.name.localeCompare(b.name));
  let attendance: Record<string, ReturnType<typeof emptyCounts>> | undefined;
  if (period && req.nextUrl.searchParams.get("cards") === "1") {
    attendance = Object.fromEntries(await attendanceCounts(admin, me.school_id, [...new Set(rows.map((r) => r.student_id))], period.starts_on, period.ends_on));
  }
  // The Juz each student has passed, which the chooser keeps to.
  const juz = await passedJuz(admin, me.school_id, students.map((s) => s.id));
  return NextResponse.json({
    ...base,
    periods,
    period,
    exams: asExams(rows, info, people),
    students,
    examiners: staff,
    limit_to_passed: juz.limit,
    passed: Object.fromEntries([...juz.passed].map(([id, set]) => [id, [...set].sort((a, b) => b - a)])),
    ...(attendance ? { attendance } : {}),
  });
}

const emptyCounts = () => ({ present: 0, late: 0, absent: 0, excused: 0 });

const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : NaN);

export async function POST(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin", "teacher"]);
  if (isError(ctx)) return ctx.error;
  if (!ctx.school.exams_enabled) return notEnabled();
  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const action = String(body.action ?? "");
  try {
    if (action.startsWith("period.")) return await periods(ctx, action, body);
    switch (action) {
      case "choose":
        return await choose(ctx, body);
      case "schedule":
        return await schedule(ctx, body);
      case "mark":
        return await mark(ctx, body);
      case "makeup":
        return await makeup(ctx, body);
      case "cancel":
        return await cancel(ctx, body);
      case "release":
        return await release(ctx, body);
      default:
        return bad("What should be done?");
    }
  } catch (e) {
    if (needsUpdate(e as { code?: string })) return updateFirst();
    console.error("Exams:", e);
    return bad("Couldn't save that. Please try again.", 500);
  }
}

const officeOnly = () => bad("Only the office can do this", 403);

async function loadPeriod(ctx: OpsContext, id: unknown): Promise<ExamPeriod | null> {
  if (typeof id !== "string" || !id) return null;
  const { data, error } = await ctx.admin.from("exam_periods").select(PERIOD_COLUMNS).eq("id", id).eq("school_id", ctx.me.school_id).maybeSingle();
  if (error) throw error;
  return (data as ExamPeriod | null) ?? null;
}

async function loadExam(ctx: OpsContext, id: unknown): Promise<ExamRow | null> {
  if (typeof id !== "string" || !id) return null;
  const { data, error } = await ctx.admin.from("exams").select(EXAM_COLUMNS).eq("id", id).eq("school_id", ctx.me.school_id).maybeSingle();
  if (error) throw error;
  return (data as ExamRow | null) ?? null;
}

async function studentName(ctx: OpsContext, id: string): Promise<string> {
  const { data } = await ctx.admin.from("students").select("full_name").eq("id", id).maybeSingle();
  return (data?.full_name as string) ?? "A student";
}

/* ── Periods ── */

async function periods(ctx: OpsContext, action: string, body: Record<string, unknown>) {
  if (ctx.me.role !== "admin") return officeOnly();
  const { admin, me } = ctx;
  if (action === "period.delete") {
    const p = await loadPeriod(ctx, body.id);
    if (!p) return bad("That exam period isn't here any more", 404);
    const { count } = await admin.from("exams").select("id", { count: "exact", head: true }).eq("period_id", p.id);
    if ((count ?? 0) > 0) return bad("This period has exams in it. Cancel them rather than deleting the period.");
    await admin.from("exam_periods").delete().eq("id", p.id);
    await audit(admin, me, "exam_period.deleted", p.name, `${p.starts_on} to ${p.ends_on}`);
    return NextResponse.json({ ok: true });
  }
  const name = String(body.name ?? "").trim().slice(0, 80);
  const starts_on = String(body.starts_on ?? "");
  const ends_on = String(body.ends_on ?? "");
  const pass_mark = body.pass_mark === undefined || body.pass_mark === "" ? 70 : int(body.pass_mark);
  if (!name) return bad("Give the period a name, like “Term 1 2026”");
  if (!ISO_DATE.test(starts_on) || !ISO_DATE.test(ends_on)) return bad("Choose when the period starts and ends");
  if (ends_on < starts_on) return bad("The period has to end after it starts");
  if (!(pass_mark >= 1 && pass_mark <= 100)) return bad("The pass mark is a number from 1 to 100");
  const values = { name, starts_on, ends_on, pass_mark };
  if (action === "period.create") {
    const { data, error } = await admin.from("exam_periods").insert({ ...values, school_id: me.school_id, created_by: me.id }).select(PERIOD_COLUMNS).single();
    if (error) throw error;
    await audit(admin, me, "exam_period.created", name, `${starts_on} to ${ends_on}, pass mark ${pass_mark}`);
    return NextResponse.json({ period: data });
  }
  if (action === "period.update") {
    const p = await loadPeriod(ctx, body.id);
    if (!p) return bad("That exam period isn't here any more", 404);
    const { data, error } = await admin.from("exam_periods").update(values).eq("id", p.id).select(PERIOD_COLUMNS).single();
    if (error) throw error;
    const changed = (Object.keys(values) as Array<keyof typeof values>).filter((k) => String(p[k]) !== String(values[k]));
    if (changed.length) await audit(admin, me, "exam_period.changed", name, changed.map((k) => `${k}: ${p[k]} → ${values[k]}`).join(", "));
    return NextResponse.json({ period: data });
  }
  return bad("What should be done?");
}

/* ── Teachers choose the Juz ── */

async function choose(ctx: OpsContext, body: Record<string, unknown>) {
  const { admin, me } = ctx;
  const period = await loadPeriod(ctx, body.period_id);
  if (!period) return bad("Choose an exam period first", 404);
  const picks = (Array.isArray(body.picks) ? body.picks : []).slice(0, 500) as Array<{ student_id?: unknown; juz?: unknown }>;
  if (picks.length === 0) return bad("Choose a Juz for at least one student");
  const allowed = me.role === "admin" ? null : await taughtStudentIds(admin, me.id, me.school_id);
  const clean: Array<{ student_id: string; juz: number }> = [];
  for (const p of picks) {
    const student_id = typeof p.student_id === "string" ? p.student_id : "";
    const juz = int(p.juz);
    if (!student_id || !(juz >= 1 && juz <= 30)) return bad("Each choice needs a student and a Juz from 1 to 30");
    if (allowed && !allowed.has(student_id)) return bad("You can only choose for students in your own halaqas", 403);
    if (!clean.some((c) => c.student_id === student_id && c.juz === juz)) clean.push({ student_id, juz });
  }
  const ids = [...new Set(clean.map((c) => c.student_id))];
  // A Juz the student hasn't passed in a Juz test needs the teacher to say
  // so: "override" on the request.
  const juz = await passedJuz(admin, me.school_id, ids);
  const unpassed = juz.limit ? clean.filter((c) => !juz.passed.get(c.student_id)?.has(c.juz)) : [];
  if (unpassed.length && body.override !== true) {
    return NextResponse.json({ error: "Some of those students haven't passed that Juz in a Juz test yet", code: "not_passed", not_passed: unpassed }, { status: 409 });
  }
  const early = new Set(unpassed.map((c) => `${c.student_id}:${c.juz}`));
  const { data: atSchool } = await admin.from("students").select("id").eq("school_id", me.school_id).in("id", ids);
  const here = new Set(((atSchool ?? []) as Array<{ id: string }>).map((s) => s.id));
  const { data: have, error } = await admin
    .from("exams")
    .select("student_id, juz")
    .eq("period_id", period.id)
    .in("student_id", ids)
    .is("cancelled_at", null)
    .is("makeup_of", null);
  if (error) throw error;
  const taken = new Set(((have ?? []) as Array<{ student_id: string; juz: number }>).map((h) => `${h.student_id}:${h.juz}`));
  const fresh = clean.filter((c) => here.has(c.student_id) && !taken.has(`${c.student_id}:${c.juz}`));
  if (fresh.length === 0) return NextResponse.json({ added: 0 });
  const { data: made, error: insertError } = await admin
    .from("exams")
    .insert(fresh.map((c) => ({ ...c, school_id: me.school_id, period_id: period.id, chosen_by: me.id })))
    .select("id, juz, student_id");
  if (insertError) {
    if (insertError.code === "23505") return bad("One of those was chosen at the same moment by someone else. Refresh and try again.", 409);
    throw insertError;
  }
  const madeRows = (made ?? []) as Array<{ id: string; juz: number; student_id: string }>;
  const isEarly = (m: { student_id: string; juz: number }) => early.has(`${m.student_id}:${m.juz}`);
  await logChanges(ctx, madeRows.map((m) => ({ exam_id: m.id, change: `Juz ${m.juz} chosen${isEarly(m) ? " (not yet passed in a Juz test)" : ""}` })));
  const overrides = madeRows.filter(isEarly);
  if (overrides.length) {
    const names = await namesOf(ctx, [...new Set(overrides.map((m) => m.student_id))]);
    await auditMany(
      admin,
      me,
      overrides.map((m) => ({ action: "exam.juz_override", subject: names.get(m.student_id)?.name ?? null, summary: `Juz ${m.juz} chosen for the exam before passing it in a Juz test` }))
    );
  }
  return NextResponse.json({ added: madeRows.length });
}

/* ── The office books a date, time and examiner ── */

async function schedule(ctx: OpsContext, body: Record<string, unknown>) {
  if (ctx.me.role !== "admin") return officeOnly();
  const { admin, me } = ctx;
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 500) as Array<Record<string, unknown>>;
  if (items.length === 0) return bad("Nothing to book");
  const staff = await staffOf(admin, me.school_id);
  const people = new Map(staff.map((s) => [s.id, s.name]));
  const wanted = new Map<string, { exam_date: string | null; exam_time: string | null; examiner_id: string | null }>();
  for (const it of items) {
    const id = typeof it.id === "string" ? it.id : "";
    const exam_date = it.exam_date ? String(it.exam_date) : null;
    const exam_time = it.exam_time ? String(it.exam_time).slice(0, 5) : null;
    const examiner_id = it.examiner_id ? String(it.examiner_id) : null;
    if (!id) return bad("Which exam?");
    if (exam_date && !ISO_DATE.test(exam_date)) return bad("That date doesn't look right");
    if (exam_time && !TIME.test(exam_time)) return bad("That time doesn't look right");
    if (examiner_id && !people.has(examiner_id)) return bad("The examiner has to be a teacher or the office at this school");
    wanted.set(id, { exam_date, exam_time, examiner_id });
  }
  const { data, error } = await admin.from("exams").select(EXAM_COLUMNS).eq("school_id", me.school_id).in("id", [...wanted.keys()]);
  if (error) throw error;
  const rows = (data ?? []) as ExamRow[];
  const skipped: string[] = [];
  const changes: Array<{ exam_id: string; change: string }> = [];
  const moves: Array<{ action: string; subject: string | null; summary: string }> = [];
  const updated: ExamRow[] = [];
  const info = await namesOf(ctx, [...new Set(rows.map((r) => r.student_id))]);
  for (const r of rows) {
    const w = wanted.get(r.id)!;
    const same = r.exam_date === w.exam_date && hhmm(r.exam_time) === w.exam_time && r.examiner_id === w.examiner_id;
    if (same) continue;
    if (r.cancelled_at || r.score !== null || r.absent) {
      skipped.push(info.get(r.student_id)?.name ?? "A student");
      continue;
    }
    const { error: upError } = await admin
      .from("exams")
      .update({ ...w, updated_at: new Date().toISOString() })
      .eq("id", r.id);
    if (upError) throw upError;
    const before = bookingWords(r, people);
    const after = bookingWords(w, people);
    const wasBooked = Boolean(r.exam_date || r.exam_time || r.examiner_id);
    changes.push({ exam_id: r.id, change: wasBooked ? `Booking changed from ${before} to ${after}` : `Booked for ${after}` });
    if (r.booked_email_for) moves.push({ action: "exam.moved", subject: info.get(r.student_id)?.name ?? null, summary: `Juz ${r.juz}: ${before} → ${after}` });
    updated.push({ ...r, ...w });
  }
  await logChanges(ctx, changes);
  await auditMany(admin, me, moves);
  const emailed = await sendBookingEmails(ctx, updated, info, people);
  return NextResponse.json({ updated: updated.length, skipped, emailed });
}

/* ── The examiner marks it out of 100 ── */

async function mark(ctx: OpsContext, body: Record<string, unknown>) {
  const { admin, me } = ctx;
  const r = await loadExam(ctx, body.id);
  if (!r) return bad("That exam isn't here any more", 404);
  if (r.cancelled_at) return bad("That exam was cancelled");
  const isAdmin = me.role === "admin";
  if (!isAdmin && r.examiner_id !== me.id) return bad("Only the exam's examiner, or the office, can mark it", 403);
  if (r.released_at && !isAdmin) return bad("The result has been released to parents. Ask the office to change it.", 409);
  const absent = body.absent === true;
  const score = absent || body.score === null || body.score === undefined || body.score === "" ? null : int(body.score);
  if (score !== null && !(score >= 0 && score <= 100)) return bad("The score is out of 100");
  const comment = typeof body.comment === "string" && body.comment.trim() ? body.comment.trim().slice(0, 1000) : null;
  const marked = absent || score !== null;
  if (!marked && r.released_at) return bad("A released result can be changed, but not cleared");
  const now = new Date().toISOString();
  const { error } = await admin
    .from("exams")
    .update({ score, absent, comment, marked_by: marked ? me.id : null, marked_at: marked ? now : null, updated_at: now })
    .eq("id", r.id);
  if (error) throw error;
  const show = (x: { score: number | null; absent: boolean }) => (x.absent ? "absent" : x.score === null ? "not marked" : `${x.score}/100`);
  const lines: string[] = [];
  if (show(r) !== show({ score, absent })) lines.push(r.score === null && !r.absent ? `Marked ${show({ score, absent })}` : `Result changed from ${show(r)} to ${show({ score, absent })}`);
  if ((r.comment ?? "") !== (comment ?? "")) lines.push(comment ? (r.comment ? "Comment changed" : "Comment added") : "Comment removed");
  if (lines.length) await logChanges(ctx, [{ exam_id: r.id, change: lines.join("; ") }]);
  // A result put right after it was first given goes in the audit log too.
  if ((r.score !== null || r.absent) && show(r) !== show({ score, absent })) {
    await audit(admin, me, "exam.result_changed", await studentName(ctx, r.student_id), `Juz ${r.juz}: ${show(r)} → ${show({ score, absent })}${r.released_at ? " (after release)" : ""}`);
  }
  return NextResponse.json({ ok: true });
}

/* ── A make-up for a missed or not passed exam ── */

async function makeup(ctx: OpsContext, body: Record<string, unknown>) {
  const { admin, me } = ctx;
  const r = await loadExam(ctx, body.id);
  if (!r) return bad("That exam isn't here any more", 404);
  if (me.role !== "admin" && !(await taughtStudentIds(admin, me.id, me.school_id)).has(r.student_id)) return bad("You can only do this for your own students", 403);
  const period = await loadPeriod(ctx, r.period_id);
  if (!period) return bad("That exam period isn't here any more", 404);
  const status = examStatus({ ...r, exam_time: hhmm(r.exam_time) }, period.pass_mark);
  if (status !== "absent" && status !== "failed") return bad("A make-up is for an exam that was missed or not passed");
  const { data: have } = await admin.from("exams").select("id").eq("makeup_of", r.id).is("cancelled_at", null).limit(1);
  if (have?.length) return bad("This exam already has a make-up");
  const { data, error } = await admin
    .from("exams")
    .insert({ school_id: me.school_id, period_id: r.period_id, student_id: r.student_id, juz: r.juz, makeup_of: r.id, chosen_by: me.id })
    .select("id")
    .single();
  if (error) throw error;
  await logChanges(ctx, [
    { exam_id: r.id, change: "Make-up set up" },
    { exam_id: data.id as string, change: `Make-up of the ${status === "absent" ? "missed" : "not passed"} Juz ${r.juz} exam` },
  ]);
  return NextResponse.json({ id: data.id });
}

/* ── Cancel ── */

async function cancel(ctx: OpsContext, body: Record<string, unknown>) {
  const { admin, me } = ctx;
  const r = await loadExam(ctx, body.id);
  if (!r) return bad("That exam isn't here any more", 404);
  if (r.cancelled_at) return NextResponse.json({ ok: true });
  if (r.released_at) return bad("A released result can't be cancelled");
  if (me.role !== "admin") {
    if (!(await taughtStudentIds(admin, me.id, me.school_id)).has(r.student_id)) return bad("You can only do this for your own students", 403);
    if (r.exam_date || r.score !== null || r.absent) return bad("It's booked already. Ask the office to cancel it.", 409);
  }
  const { error } = await admin.from("exams").update({ cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", r.id);
  if (error) throw error;
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null;
  await logChanges(ctx, [{ exam_id: r.id, change: `Cancelled${reason ? `: ${reason}` : ""}` }]);
  await audit(
    admin,
    me,
    "exam.cancelled",
    await studentName(ctx, r.student_id),
    `Juz ${r.juz}${r.exam_date ? `, booked for ${shortDate(r.exam_date)}` : ""}${r.makeup_of ? " (make-up)" : ""}${reason ? `: ${reason}` : ""}`
  );
  return NextResponse.json({ ok: true });
}

/* ── Release the results to parents ── */

async function release(ctx: OpsContext, body: Record<string, unknown>) {
  if (ctx.me.role !== "admin") return officeOnly();
  const { admin, me } = ctx;
  const period = await loadPeriod(ctx, body.period_id);
  if (!period) return bad("Choose an exam period first", 404);
  const { data, error } = await admin
    .from("exams")
    .select("id, score, absent")
    .eq("period_id", period.id)
    .is("released_at", null)
    .is("cancelled_at", null);
  if (error) throw error;
  const ready = ((data ?? []) as Array<{ id: string; score: number | null; absent: boolean }>).filter((e) => e.score !== null || e.absent).map((e) => e.id);
  if (ready.length === 0) return bad("There are no marked results waiting to be released");
  const now = new Date().toISOString();
  for (let i = 0; i < ready.length; i += 200) {
    const { error: upError } = await admin.from("exams").update({ released_at: now }).in("id", ready.slice(i, i + 200));
    if (upError) throw upError;
  }
  await logChanges(ctx, ready.map((id) => ({ exam_id: id, change: "Result released to parents" })));
  await audit(admin, me, "exams.released", period.name, `${ready.length} result${ready.length === 1 ? "" : "s"} released to parents`);
  const emailed = await sendResultEmails(ctx, ready, period);
  return NextResponse.json({ released: ready.length, emailed });
}
