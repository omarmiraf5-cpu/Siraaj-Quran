import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isError, type Db, type NewNotification } from "@/lib/attendanceServer";
import { sendPush } from "@/lib/pushServer";
import { juzContext, mayHear, maySee, mistakesOf, notOn, oneTest, questionSettings, withNames, type JuzContext } from "@/lib/juzTestsServer";
import { PERFORMANCE_STEPS, drawQuestions, questionOf, redrawQuestion, scoreOf } from "@/lib/juzQuestions";
import { juzTestResultMessage, mistakeWords, officeEmail, parentContacts, sendAll } from "@/lib/schoolEmails";

/**
 * One Juz test. Its teacher, its parent, the office and the examiners can
 * read it with every mistake; the student's own teacher, an examiner or the
 * office records the result. The child's parents hear it: a notice in their
 * portal and on their phone, and an email where they have one.
 *
 * Asked the way the Dubai International Holy Quran Award asks: the
 * questions (five, unless the office says otherwise) are drawn across the
 * Juz the first time an examiner opens the test on its day, and kept with
 * it. The score is out of 100 (memorization 70, tajweed 25, performance 5).
 */

const missingColumn = (e: { code?: string } | null | undefined) => e?.code === "42703" || e?.code === "PGRST204";

// GET → the test, its mistakes, and how it's marked. Its questions are
// drawn here, once, when an examiner first opens it on its day.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await juzContext(supabase);
  if (isError(ctx)) return ctx.error;
  if (!ctx.enabled) return notOn();

  try {
    let row = await oneTest(ctx.admin, id);
    if (!row || row.school_id !== ctx.me.school_id || row.cancelled_at || !(await maySee(ctx, row.student_id))) {
      return NextResponse.json({ error: "No such test" }, { status: 404 });
    }
    const [examiner, marking] = await Promise.all([mayHear(ctx, row.student_id), questionSettings(ctx.admin, ctx.me.school_id)]);
    // Questions for a test being heard: on its day (or after), not yet
    // marked, and only once the update that keeps them has been run.
    if (examiner && marking.ready && "questions" in row && !row.questions && !row.result && row.test_date <= ctx.today) {
      const questions = drawQuestions(row.juz, marking.questions, marking.pages);
      // Only where none were drawn meanwhile, in another tab.
      await ctx.admin.from("juz_tests").update({ questions }).eq("id", id).is("questions", null);
      row = (await oneTest(ctx.admin, id)) ?? row;
    }
    const { school_id: _school, ...test } = row;
    const [[named], mistakes] = await Promise.all([withNames(ctx.admin, ctx.me.school_id, [test]), mistakesOf(ctx.admin, [id])]);
    return NextResponse.json({
      // A test's questions stay with the examiners until it's marked.
      test: examiner || named.result ? named : { ...named, questions: null },
      mistakes: mistakes.get(id) ?? [],
      examiner,
      today: ctx.today,
      marking: { ready: marking.ready, pass_mark: marking.passMark, questions: marking.questions, pages: marking.pages },
    });
  } catch (error) {
    console.error("Juz tests: could not load a test", error);
    return NextResponse.json({ error: "Could not load the test — please try again" }, { status: 500 });
  }
}

// PATCH { result?: "pass" | "fail", comment?, performance?: 0–5 } → the
// examiner's verdict, saved with its score, when it was given and who gave it.
// PATCH { redraw: n } → question n asked from a different place in its part
// of the Juz, while nothing in it has been marked.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await juzContext(supabase, ["admin", "teacher"]);
  if (isError(ctx)) return ctx.error;
  if (!ctx.enabled) return notOn();
  if (!ctx.examiner) return NextResponse.json({ error: "Only examiners can record a result" }, { status: 403 });

  try {
    const body = (await req.json().catch(() => null)) ?? {};
    const row = await oneTest(ctx.admin, id);
    if (!row || row.school_id !== ctx.me.school_id || row.cancelled_at) {
      return NextResponse.json({ error: "No such test" }, { status: 404 });
    }
    if (!(await mayHear(ctx, row.student_id))) {
      return NextResponse.json({ error: "Only the student's teacher or an examiner can record a result" }, { status: 403 });
    }
    if (row.test_date > ctx.today) {
      return NextResponse.json({ error: "This test is booked for a later day" }, { status: 409 });
    }

    // ── Another place for one question ──
    if (body.redraw !== undefined) {
      const n = Number(body.redraw);
      const [{ questions: list }, marking, mistakes] = await Promise.all([
        withNames(ctx.admin, ctx.me.school_id, [row]).then(([t]) => t),
        questionSettings(ctx.admin, ctx.me.school_id),
        mistakesOf(ctx.admin, [id]),
      ]);
      const q = list?.find((x) => x.n === n);
      if (!list || !q) return NextResponse.json({ error: "No such question" }, { status: 404 });
      if (row.result) return NextResponse.json({ error: "This test has its result: its questions stay as they were asked" }, { status: 409 });
      if ((mistakes.get(id) ?? []).some((m) => questionOf(list, m.surah, m.ayah)?.n === n)) {
        return NextResponse.json({ error: "Mistakes are marked in this question, so it can't be changed" }, { status: 409 });
      }
      const questions = redrawQuestion(row.juz, list, n, marking.pages);
      const { error } = await ctx.admin.from("juz_tests").update({ questions }).eq("id", id);
      if (error) throw error;
      const fresh = await oneTest(ctx.admin, id);
      const { school_id: _school, ...test } = fresh!;
      const [named] = await withNames(ctx.admin, ctx.me.school_id, [test]);
      return NextResponse.json({ ok: true, test: named });
    }

    const patch: Record<string, unknown> = {};
    if ("comment" in body) patch.comment = body.comment == null ? null : String(body.comment).trim().slice(0, 1000) || null;
    if ("performance" in body) {
      const p = Number(body.performance);
      if (!PERFORMANCE_STEPS.includes(p)) return NextResponse.json({ error: "Performance is marked from 0 to 5" }, { status: 400 });
      patch.performance = p;
    }
    if ("result" in body) {
      if (body.result !== "pass" && body.result !== "fail") {
        return NextResponse.json({ error: "The result is Pass or Fail" }, { status: 400 });
      }
      // Passing a Juz they had passed already would be a second pass of it.
      if (body.result === "pass" && row.result !== "pass") {
        const { data: other } = await ctx.admin
          .from("juz_tests")
          .select("id")
          .eq("student_id", row.student_id)
          .eq("juz", row.juz)
          .eq("result", "pass")
          .is("cancelled_at", null)
          .neq("id", id)
          .limit(1);
        if ((other ?? []).length > 0) {
          return NextResponse.json({ error: "This student has already passed this Juz in another test" }, { status: 409 });
        }
      }
      patch.result = body.result;
      patch.examiner_id = ctx.me.id;
      patch.tested_at = new Date().toISOString();
      // The score, from the mistakes marked and the performance mark.
      const mistakes = (await mistakesOf(ctx.admin, [id])).get(id) ?? [];
      const performance = "performance" in patch ? (patch.performance as number) : row.performance;
      patch.score = scoreOf(mistakes, performance === undefined || performance === null ? null : Number(performance)).total;
      if (!("performance" in patch) && (row.performance === undefined || row.performance === null)) patch.performance = 5;
    }
    if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nothing to save" }, { status: 400 });
    let { error } = await ctx.admin.from("juz_tests").update(patch).eq("id", id);
    // Before the update that adds the marks: the result and comment alone.
    if (missingColumn(error)) {
      const { performance: _p, score: _s, ...plain } = patch;
      ({ error } = Object.keys(plain).length ? await ctx.admin.from("juz_tests").update(plain).eq("id", id) : { error: null });
    }
    if (error) throw error;
    const fresh = await oneTest(ctx.admin, id);
    const { school_id: _school, ...test } = fresh!;
    const [named] = await withNames(ctx.admin, ctx.me.school_id, [test]);
    // A new result, or one changed: the parents hear it once.
    const told =
      patch.result && patch.result !== row.result ? await tellParents(ctx, id, row.student_id, row.juz, patch.result === "pass", named.comment, named.score) : 0;
    return NextResponse.json({ ok: true, test: named, parents_told: told });
  } catch (error) {
    console.error("Juz tests: could not save a result", error);
    return NextResponse.json({ error: "Could not save the result — please try again" }, { status: 500 });
  }
}

/**
 * A Juz test's result for the child's parents: a notice in the portal and
 * on the phone for each (family-code logins too), and an email for each
 * with a real address. Keyed on the test and the result, so saving the same
 * result again, or changing only the comment, tells no one twice.
 */
async function tellParents(
  ctx: JuzContext,
  testId: string,
  studentId: string,
  juz: number,
  passed: boolean,
  comment: string | null,
  score: number | null
): Promise<number> {
  try {
    const { admin, me } = ctx;
    const [{ data: links }, { data: student }, { data: school }, mistakes] = await Promise.all([
      admin.from("parent_students").select("parent_id").eq("student_id", studentId),
      admin.from("students").select("full_name").eq("id", studentId).maybeSingle(),
      admin.from("schools").select("name, email").eq("id", me.school_id).maybeSingle(),
      mistakesOf(admin, [testId]),
    ]);
    const parentIds = [...new Set(((links ?? []) as Array<{ parent_id: string }>).map((l) => l.parent_id))];
    if (parentIds.length === 0) return 0;
    const { data: people } = await admin.from("profiles").select("id, active").in("id", parentIds);
    const active = ((people ?? []) as Array<{ id: string; active: boolean | null }>).filter((p) => p.active !== false).map((p) => p.id);
    if (active.length === 0) return 0;

    const child = (student?.full_name as string | undefined) ?? "Your child";
    const list = mistakes.get(testId) ?? [];
    const tajweed = list.filter((m) => m.kind === "tajweed").length;
    const memorization = list.filter((m) => m.kind === "memorization").length;
    const tanbih = list.filter((m) => m.kind === "tanbih").length;
    const marked = mistakeWords(tajweed, memorization, tanbih);
    const scored = score !== null ? ` ${score}/100.` : "";
    const key = `juz-test:${testId}:${passed ? "pass" : "fail"}`;
    const notices: NewNotification[] = active.map((id) => ({
      school_id: me.school_id,
      recipient_id: id,
      student_id: studentId,
      kind: "exam",
      title: passed ? `${child} passed Juz ${juz}` : `${child}'s Juz ${juz} test`,
      body: passed
        ? `Passed the Juz test, MashaAllah.${scored}${marked ? ` ${marked[0].toUpperCase()}${marked.slice(1)}.` : ""}`
        : `Not passed this time.${scored}${marked ? ` ${marked[0].toUpperCase()}${marked.slice(1)}.` : ""} Their teacher will book it again.`,
      dedupe_key: key,
    }));
    // Claimed first: only parents this save told for the first time hear it.
    const { data: claimed, error } = await admin
      .from("notifications")
      .upsert(notices, { onConflict: "recipient_id,dedupe_key", ignoreDuplicates: true })
      .select("recipient_id");
    if (error) {
      console.error("Juz tests: could not record the parents' notice", error);
      return 0;
    }
    const fresh = new Set(((claimed ?? []) as Array<{ recipient_id: string }>).map((c) => c.recipient_id));
    if (fresh.size === 0) return 0;
    // And to their phones.
    await sendPush(notices.filter((n) => fresh.has(n.recipient_id)).map((n) => ({ userId: n.recipient_id, message: { title: n.title, body: n.body } })));
    const contacts = (await parentContacts(admin, [studentId])).get(studentId) ?? [];
    const replyTo = await officeEmail(admin, me.school_id, (school?.email as string | null) ?? null);
    const emails = contacts
      .filter((p) => fresh.has(p.id))
      .map((p) => juzTestResultMessage((school?.name as string) ?? "Your school", p, { child, juz, passed, comment, tajweed, memorization, tanbih, score }, replyTo));
    await sendAll("Juz test results", emails);
    return fresh.size;
  } catch (e) {
    console.error("Juz tests: telling the parents failed", e);
    return 0;
  }
}
