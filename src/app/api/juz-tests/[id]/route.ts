import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isError, type Db, type NewNotification } from "@/lib/attendanceServer";
import { sendPush } from "@/lib/pushServer";
import { juzContext, mayHear, maySee, mistakesOf, notOn, oneTest, withNames, type JuzContext } from "@/lib/juzTestsServer";
import { juzTestResultMessage, mistakeWords, officeEmail, parentContacts, sendAll } from "@/lib/schoolEmails";

/**
 * One Juz test. Its teacher, its parent, the office and the examiners can
 * read it with every mistake; the student's own teacher, an examiner or the
 * office records the result. The child's parents hear it: a notice in their
 * portal and on their phone, and an email where they have one.
 */

// GET → the test and its mistakes.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await juzContext(supabase);
  if (isError(ctx)) return ctx.error;
  if (!ctx.enabled) return notOn();

  try {
    const row = await oneTest(ctx.admin, id);
    if (!row || row.school_id !== ctx.me.school_id || row.cancelled_at || !(await maySee(ctx, row.student_id))) {
      return NextResponse.json({ error: "No such test" }, { status: 404 });
    }
    const { school_id: _school, ...test } = row;
    const [[named], mistakes] = await Promise.all([
      withNames(ctx.admin, ctx.me.school_id, [test]),
      mistakesOf(ctx.admin, [id]),
    ]);
    return NextResponse.json({ test: named, mistakes: mistakes.get(id) ?? [], examiner: await mayHear(ctx, row.student_id), today: ctx.today });
  } catch (error) {
    console.error("Juz tests: could not load a test", error);
    return NextResponse.json({ error: "Could not load the test — please try again" }, { status: 500 });
  }
}

// PATCH { result?: "pass" | "fail", comment? } → the examiner's verdict,
// saved with when it was given and who gave it.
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
    const patch: Record<string, unknown> = {};
    if ("comment" in body) patch.comment = body.comment == null ? null : String(body.comment).trim().slice(0, 1000) || null;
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
    }
    if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nothing to save" }, { status: 400 });
    const { error } = await ctx.admin.from("juz_tests").update(patch).eq("id", id);
    if (error) throw error;
    const fresh = await oneTest(ctx.admin, id);
    const { school_id: _school, ...test } = fresh!;
    const [named] = await withNames(ctx.admin, ctx.me.school_id, [test]);
    // A new result, or one changed: the parents hear it once.
    const told = patch.result && patch.result !== row.result ? await tellParents(ctx, id, row.student_id, row.juz, patch.result === "pass", (fresh?.comment as string | null) ?? null) : 0;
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
async function tellParents(ctx: JuzContext, testId: string, studentId: string, juz: number, passed: boolean, comment: string | null): Promise<number> {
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
    const marked = mistakeWords(tajweed, memorization);
    const key = `juz-test:${testId}:${passed ? "pass" : "fail"}`;
    const notices: NewNotification[] = active.map((id) => ({
      school_id: me.school_id,
      recipient_id: id,
      student_id: studentId,
      kind: "exam",
      title: passed ? `${child} passed Juz ${juz}` : `${child}'s Juz ${juz} test`,
      body: passed
        ? `Passed the Juz test, MashaAllah.${marked ? ` ${marked[0].toUpperCase()}${marked.slice(1)} marked.` : ""}`
        : `Not passed this time${marked ? ` (${marked})` : ""}. Their teacher will book it again.`,
      dedupe_key: key,
    }));
    // Claimed first: only parents this save told for the first time are emailed.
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
      .map((p) => juzTestResultMessage((school?.name as string) ?? "Your school", p, { child, juz, passed, comment, tajweed, memorization }, replyTo));
    await sendAll("Juz test results", emails);
    return fresh.size;
  } catch (e) {
    console.error("Juz tests: telling the parents failed", e);
    return 0;
  }
}
