import "server-only";

import type { Db } from "@/lib/attendanceServer";
import { balancesByStudent } from "@/lib/balances";
import { audit } from "@/lib/audit";
import { sendEmailBatch, type OutgoingEmail } from "@/lib/email";
import { monthOf, todayIso } from "@/lib/finance";
import { feeReminderMessage, joinNames, officeEmail } from "@/lib/schoolEmails";
import { PARENT_CODE_EMAIL_DOMAIN } from "@/lib/parentCodes";
import { STUDENT_EMAIL_DOMAIN } from "@/lib/studentAuth";

// Chasing fees: which families still owe, and a reminder to each one's
// parents. A reminder is an email (where the parent has a real address) and a
// notice on their dashboard. A family is reminded at most once a day, so a
// second tap can't send the same message twice.

export interface OwingFamily {
  /** The parents' ids joined, or the child's id when no parent is linked. */
  key: string;
  parents: Array<{ id: string; name: string; email: string | null }>;
  children: Array<{ id: string; name: string; remaining: number }>;
  remaining: number;
  lastReminded: string | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const moneyText = (n: number) => `$${n.toFixed(2)}`;

/** Families whose children still owe something, those owing most first. */
export async function owingFamilies(admin: Db, schoolId: string): Promise<OwingFamily[]> {
  const { data: feeRows } = await admin.from("fees").select("student_id, amount_due, amount_paid, due_date").eq("school_id", schoolId);
  const fees = ((feeRows ?? []) as Array<{ student_id: string; amount_due: number | string; amount_paid: number | string; due_date: string }>).map((r) => ({
    studentId: r.student_id,
    amountDue: Number(r.amount_due),
    amountPaid: Number(r.amount_paid),
    dueDate: r.due_date,
  }));
  const owing = balancesByStudent(fees, monthOf(todayIso())).filter((b) => b.outstanding > 0);
  if (owing.length === 0) return [];
  const ids = owing.map((b) => b.studentId);

  const [{ data: students }, { data: links }] = await Promise.all([
    admin.from("students").select("id, full_name, active").in("id", ids),
    admin.from("parent_students").select("parent_id, student_id").in("student_id", ids),
  ]);
  const nameOf = new Map<string, string>();
  const gone = new Set<string>();
  for (const s of (students ?? []) as Array<{ id: string; full_name: string; active: boolean | null }>) {
    nameOf.set(s.id, s.full_name);
    if (s.active === false) gone.add(s.id);
  }
  const linkRows = (links ?? []) as Array<{ parent_id: string; student_id: string }>;
  const parentIds = [...new Set(linkRows.map((l) => l.parent_id))];
  const { data: people } = parentIds.length
    ? await admin.from("profiles").select("id, full_name, email, active").in("id", parentIds)
    : { data: [] };
  const parentOf = new Map<string, { id: string; name: string; email: string | null }>();
  for (const p of (people ?? []) as Array<{ id: string; full_name: string; email: string | null; active: boolean | null }>) {
    if (p.active === false) continue;
    const e = (p.email ?? "").trim();
    // Logins made for a PIN or a family code have no inbox behind them.
    const real = e.includes("@") && !e.endsWith(`@${STUDENT_EMAIL_DOMAIN}`) && !e.endsWith(`@${PARENT_CODE_EMAIL_DOMAIN}`);
    parentOf.set(p.id, { id: p.id, name: p.full_name, email: real ? e : null });
  }

  const byFamily = new Map<string, OwingFamily>();
  for (const b of owing) {
    if (gone.has(b.studentId)) continue;
    const mine = [...new Set(linkRows.filter((l) => l.student_id === b.studentId).map((l) => l.parent_id))].filter((id) => parentOf.has(id)).sort();
    const key = mine.length ? mine.join("+") : `solo:${b.studentId}`;
    const fam =
      byFamily.get(key) ??
      ({ key, parents: mine.map((id) => parentOf.get(id)!), children: [], remaining: 0, lastReminded: null } as OwingFamily);
    fam.children.push({ id: b.studentId, name: nameOf.get(b.studentId) ?? "Student", remaining: b.outstanding });
    fam.remaining = cents(fam.remaining + b.outstanding);
    byFamily.set(key, fam);
  }
  const families = [...byFamily.values()];

  // When each family was last reminded, from the notices already sent.
  const allParents = [...new Set(families.flatMap((f) => f.parents.map((p) => p.id)))];
  if (allParents.length) {
    const { data: sent } = await admin
      .from("notifications")
      .select("recipient_id, created_at")
      .eq("kind", "fee_reminder")
      .in("recipient_id", allParents)
      .order("created_at", { ascending: false });
    const last = new Map<string, string>();
    for (const n of (sent ?? []) as Array<{ recipient_id: string; created_at: string }>) if (!last.has(n.recipient_id)) last.set(n.recipient_id, n.created_at);
    for (const f of families) {
      f.lastReminded = f.parents.map((p) => last.get(p.id) ?? "").sort().pop() || null;
    }
  }
  return families.sort((a, b) => b.remaining - a.remaining);
}

export interface ReminderResult {
  /** Families reminded. */
  families: number;
  emails: number;
  notices: number;
  /** Parents already reminded today. */
  alreadyToday: number;
  /** Families with no parent linked, so nobody to tell. */
  noParent: number;
  /** Parents with no email, who got the notice only. */
  noEmail: number;
  emailProblem: string | null;
}

/** Reminds the parents of these children (or of every family still owing, when studentIds is null). */
export async function sendFeeReminders(
  admin: Db,
  who: { id: string; full_name: string | null; school_id: string },
  studentIds: string[] | null,
): Promise<ReminderResult> {
  const schoolId = who.school_id;
  const families = (await owingFamilies(admin, schoolId)).filter((f) => !studentIds || f.children.some((c) => studentIds.includes(c.id)));
  const { data: school } = await admin.from("schools").select("name, email").eq("id", schoolId).maybeSingle();
  const schoolName = (school?.name as string) ?? "Your school";
  const replyTo = await officeEmail(admin, schoolId, (school?.email as string | null) ?? null);
  const today = todayIso();

  const result: ReminderResult = { families: 0, emails: 0, notices: 0, alreadyToday: 0, noParent: 0, noEmail: 0, emailProblem: null };
  const emails: OutgoingEmail[] = [];
  for (const f of families) {
    if (f.parents.length === 0) {
      result.noParent++;
      continue;
    }
    const names = f.children.map((c) => c.name);
    let reached = false;
    for (const p of f.parents) {
      const { error } = await admin.from("notifications").insert({
        school_id: schoolId,
        recipient_id: p.id,
        kind: "fee_reminder",
        title: "Fee reminder",
        body: `The remaining fee balance for ${joinNames(names)} is ${moneyText(f.remaining)}. If you've already paid, thank you.`,
        dedupe_key: `fee_reminder:${today}`,
      });
      if (error && (error as { code?: string }).code === "23505") {
        result.alreadyToday++;
        continue;
      }
      // Any other refusal (the notice type not switched on yet) still lets the email go.
      if (!error) result.notices++;
      reached = true;
      if (p.email) {
        emails.push(feeReminderMessage(schoolName, { id: p.id, name: p.name, email: p.email }, names, f.remaining, replyTo));
      } else {
        result.noEmail++;
      }
    }
    if (reached) result.families++;
  }
  if (emails.length) {
    const sent = await sendEmailBatch("Fee reminders", () => emails);
    if (sent.ok) result.emails = emails.length;
    else result.emailProblem = sent.reason;
  }
  if (result.families > 0) {
    await audit(admin, who, "fee.reminder_sent", null, `${result.families} ${result.families === 1 ? "family" : "families"} reminded (${result.emails} emails, ${result.notices} notices)`);
  }
  return result;
}
