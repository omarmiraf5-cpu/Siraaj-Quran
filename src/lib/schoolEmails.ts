import "server-only";

import { emailButton, emailLayout, escapeHtml, sendEmailBatch, type OutgoingEmail } from "@/lib/email";
import { EMAIL_FROM, SITE_URL } from "@/lib/site";
import { greetingName } from "@/lib/names";
import { STUDENT_EMAIL_DOMAIN } from "@/lib/studentAuth";
import { PARENT_CODE_EMAIL_DOMAIN } from "@/lib/parentCodes";
import type { Db } from "@/lib/attendanceServer";
import { REASON_LABEL, type Reason } from "@/lib/absence";
import { clock, longDate } from "@/lib/exams";

/**
 * The emails a school sends a child's parents about attendance and exams:
 * marked absent or late, an exam booked (or moved), a reminder the days
 * before it the office chose, and the result once the office releases it. Sent from MyDiiwaan,
 * with replies going to the school's office.
 */

export interface ParentContact {
  id: string;
  name: string;
  email: string;
}

/** Each child's parents who can be emailed: an active login with a real address. */
export async function parentContacts(admin: Db, studentIds: string[]): Promise<Map<string, ParentContact[]>> {
  const out = new Map<string, ParentContact[]>();
  if (studentIds.length === 0) return out;
  const { data: links } = await admin.from("parent_students").select("parent_id, student_id").in("student_id", studentIds);
  const linkRows = (links ?? []) as Array<{ parent_id: string; student_id: string }>;
  if (linkRows.length === 0) return out;
  const { data: people } = await admin
    .from("profiles")
    .select("id, full_name, email, active")
    .in("id", [...new Set(linkRows.map((l) => l.parent_id))]);
  const byId = new Map<string, ParentContact>();
  for (const p of (people ?? []) as Array<{ id: string; full_name: string; email: string | null; active: boolean | null }>) {
    const email = (p.email ?? "").trim();
    if (p.active === false || !email.includes("@")) continue;
    // Logins made for a PIN or a family code have no inbox behind them.
    if (email.endsWith(`@${STUDENT_EMAIL_DOMAIN}`) || email.endsWith(`@${PARENT_CODE_EMAIL_DOMAIN}`)) continue;
    byId.set(p.id, { id: p.id, name: p.full_name, email });
  }
  for (const l of linkRows) {
    const p = byId.get(l.parent_id);
    if (!p) continue;
    const list = out.get(l.student_id) ?? [];
    if (!list.some((x) => x.id === p.id)) list.push(p);
    out.set(l.student_id, list);
  }
  return out;
}

/** Where replies go: the school's own address, else its first admin's. */
export async function officeEmail(admin: Db, schoolId: string, schoolEmail: string | null): Promise<string | undefined> {
  if (schoolEmail?.includes("@")) return schoolEmail;
  const { data } = await admin.from("profiles").select("email").eq("school_id", schoolId).eq("role", "admin").limit(5);
  const found = ((data ?? []) as Array<{ email: string | null }>).find((p) => p.email?.includes("@"));
  return found?.email ?? undefined;
}

const para = "margin:10px 0 0;font-size:15px;line-height:1.55;color:#1f2430;";
const quiet = `${para}color:#6b6f7a;`;

function frame(eyebrow: string, title: string, greeting: string, lines: string[], button: { href: string; label: string } | null, school: string): string {
  return emailLayout({
    eyebrow: escapeHtml(eyebrow),
    content: `<tr><td style="padding:26px 28px 24px;">
    <div style="font-family:Georgia,'Times New Roman',serif;font-size:23px;line-height:1.25;color:#0e2347;">${escapeHtml(title)}</div>
    <p style="margin:16px 0 0;font-size:15px;line-height:1.55;">${escapeHtml(greeting)}</p>
    ${lines.map((l, i) => `<p style="${i === lines.length - 1 && lines.length > 1 ? quiet : para}">${l}</p>`).join("\n    ")}
    ${button ? `<div style="margin-top:18px;">${emailButton(button.href, escapeHtml(button.label))}</div>` : ""}
  </td></tr>`,
    footer: `${escapeHtml(school)} · sent with MyDiiwaan · <a href="${SITE_URL}" style="color:#8a8d96;">mydiiwaan.com</a>`,
  });
}

const greetingFor = (name: string) => {
  const first = greetingName(name);
  return first ? `Assalamu alaikum ${first},` : "Assalamu alaikum,";
};
const b = (s: string) => `<strong>${escapeHtml(s)}</strong>`;

/* ── Attendance ── */

export interface MarkEmail {
  child: string;
  status: "absent" | "late";
  date: string;
  arrivedAt: string | null;
  reason: Reason | null;
}

export function attendanceMessage(school: string, to: ParentContact, m: MarkEmail, replyTo?: string): OutgoingEmail {
  const day = longDate(m.date);
  const greeting = greetingFor(to.name);
  const reason = m.reason ? REASON_LABEL[m.reason] : null;
  const what =
    m.status === "absent"
      ? `${m.child} was marked absent at ${school} today, ${day}.`
      : `${m.child} arrived late at ${school} today, ${day}${m.arrivedAt ? `, at ${clock(m.arrivedAt)}` : ""}${reason ? ` (${reason.toLowerCase()})` : ""}.`;
  const whatHtml =
    m.status === "absent"
      ? `${b(m.child)} was marked <strong>absent</strong> at ${escapeHtml(school)} today, ${escapeHtml(day)}.`
      : `${b(m.child)} arrived <strong>late</strong> at ${escapeHtml(school)} today, ${escapeHtml(day)}${m.arrivedAt ? `, at ${escapeHtml(clock(m.arrivedAt))}` : ""}${reason ? ` (${escapeHtml(reason.toLowerCase())})` : ""}.`;
  const next = m.status === "absent" ? "If you didn't know, or the school should know why, please reply to this email or report it in the parent portal." : "If there's anything the school should know, reply to this email.";
  const title = m.status === "absent" ? `${m.child} was absent today` : `${m.child} was late today`;
  return {
    from: EMAIL_FROM,
    to: to.email,
    replyTo,
    subject: `${school}: ${title}`,
    text: [greeting, "", what, "", next, "", `${SITE_URL}/parent/attendance`, "", school].join("\n"),
    html: frame("Attendance", title, greeting, [whatHtml, escapeHtml(next)], { href: `${SITE_URL}/parent/attendance`, label: "Open attendance" }, school),
  };
}

/* ── Fees ── */

/** "Omar", "Omar and Amina", "Omar, Amina and Yusuf". */
export const joinNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export function feeReminderMessage(school: string, to: ParentContact, children: string[], remaining: number, replyTo?: string): OutgoingEmail {
  const greeting = greetingFor(to.name);
  const who = joinNames(children);
  const amount = `$${remaining.toFixed(2)}`;
  const line = `A friendly reminder from ${school}: the remaining fee balance for ${who} is ${amount}.`;
  const note = "If you've already paid, thank you, and please ignore this. If anything looks wrong, reply to this email.";
  return {
    from: EMAIL_FROM,
    to: to.email,
    replyTo,
    subject: `${school}: fee reminder`,
    text: [greeting, "", line, "", note, "", `${SITE_URL}/parent/payments`, "", school].join("\n"),
    html: frame(
      "Fees",
      "A fee reminder",
      greeting,
      [`A friendly reminder from ${b(school)}: the remaining fee balance for ${b(who)} is ${b(amount)}.`, escapeHtml(note)],
      { href: `${SITE_URL}/parent/payments`, label: "View payments" },
      school,
    ),
  };
}

/* ── Exams ── */

export interface ExamEmail {
  child: string;
  juz: number;
  date: string;
  time: string | null;
  examiner: string | null;
}

/** "three days before", "the day before": when the reminder comes, as the booking email says it. */
const DAY_WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen"];
export const reminderWhen = (days: number) => (days === 1 ? "the day before" : `${DAY_WORDS[days] ?? days} days before`);

/** reminderDays: when the reminder will come, or null if the exam is too close for one. */
export function examBookedMessage(school: string, to: ParentContact, e: ExamEmail, moved: boolean, replyTo?: string, reminderDays: number | null = 3): OutgoingEmail {
  const greeting = greetingFor(to.name);
  const when = `${longDate(e.date)}${e.time ? ` at ${clock(e.time)}` : ""}`;
  const title = moved ? `${e.child}'s exam has moved` : `${e.child}'s exam is booked`;
  const text = `${e.child}'s exam on Juz ${e.juz} is ${moved ? "now " : ""}on ${when}${e.examiner ? `, with ${e.examiner}` : ""}.`;
  const html = `${b(e.child)}'s exam on ${b(`Juz ${e.juz}`)} is ${moved ? "now " : ""}on ${b(when)}${e.examiner ? `, with ${escapeHtml(e.examiner)}` : ""}.`;
  const note = `${reminderDays ? `You'll get a reminder ${reminderWhen(reminderDays)}. ` : ""}The result comes once the school releases it.`;
  return {
    from: EMAIL_FROM,
    to: to.email,
    replyTo,
    subject: `${school}: ${title}`,
    text: [greeting, "", text, "", note, "", `${SITE_URL}/parent/exams`, "", school].join("\n"),
    html: frame("Exams", title, greeting, [html, escapeHtml(note)], { href: `${SITE_URL}/parent/exams`, label: "See the exam" }, school),
  };
}

export function examReminderMessage(school: string, to: ParentContact, e: ExamEmail, replyTo?: string): OutgoingEmail {
  const greeting = greetingFor(to.name);
  const when = `${longDate(e.date)}${e.time ? ` at ${clock(e.time)}` : ""}`;
  const title = `${e.child}'s exam is coming up`;
  const text = `A reminder: ${e.child}'s exam on Juz ${e.juz} is on ${when}${e.examiner ? `, with ${e.examiner}` : ""}.`;
  const html = `A reminder: ${b(e.child)}'s exam on ${b(`Juz ${e.juz}`)} is on ${b(when)}${e.examiner ? `, with ${escapeHtml(e.examiner)}` : ""}.`;
  const note = "A little revision each day until then helps most.";
  return {
    from: EMAIL_FROM,
    to: to.email,
    replyTo,
    subject: `${school}: ${title}`,
    text: [greeting, "", text, "", note, "", school].join("\n"),
    html: frame("Exams", title, greeting, [html, escapeHtml(note)], { href: `${SITE_URL}/parent/exams`, label: "See the exam" }, school),
  };
}

export interface ResultEmail {
  child: string;
  juz: number;
  score: number | null;
  absent: boolean;
  passMark: number;
  comment: string | null;
  period: string;
}

export function examResultMessage(school: string, to: ParentContact, r: ResultEmail, replyTo?: string): OutgoingEmail {
  const greeting = greetingFor(to.name);
  const passed = r.score !== null && r.score >= r.passMark;
  const title = `${r.child}'s exam result`;
  const result = r.absent
    ? `${r.child} was absent from the exam on Juz ${r.juz} (${r.period}). The school will arrange a make-up.`
    : `${r.child} scored ${r.score} out of 100 on Juz ${r.juz} (${r.period})${passed ? " — passed, MashaAllah." : `. The pass mark is ${r.passMark}; the school will arrange a make-up.`}`;
  const resultHtml = r.absent
    ? `${b(r.child)} was absent from the exam on ${b(`Juz ${r.juz}`)} (${escapeHtml(r.period)}). The school will arrange a make-up.`
    : `${b(r.child)} scored ${b(`${r.score} out of 100`)} on ${b(`Juz ${r.juz}`)} (${escapeHtml(r.period)})${passed ? " — passed, MashaAllah." : `. The pass mark is ${r.passMark}; the school will arrange a make-up.`}`;
  const lines = [resultHtml, ...(r.comment ? [`The examiner wrote: “${escapeHtml(r.comment)}”`] : []), escapeHtml("The report card is in the parent portal.")];
  return {
    from: EMAIL_FROM,
    to: to.email,
    replyTo,
    subject: `${school}: ${title}`,
    text: [greeting, "", result, ...(r.comment ? ["", `The examiner wrote: "${r.comment}"`] : []), "", `${SITE_URL}/parent/exams`, "", school].join("\n"),
    html: frame("Exam result", title, greeting, lines, { href: `${SITE_URL}/parent/exams`, label: "See the report card" }, school),
  };
}

/* ── Juz tests ── */

export interface JuzResultEmail {
  child: string;
  juz: number;
  passed: boolean;
  comment: string | null;
  tajweed: number;
  memorization: number;
  /** Slips put right at the examiner's bell. */
  tanbih?: number;
  /** Out of 100, where the test was marked that way. */
  score?: number | null;
}

/** "2 tanbih (slips they corrected themselves), 1 fath (a word the examiner gave) and 1 tajweed mistake": what the examiner marked, or null for none. */
export function mistakeWords(tajweed: number, memorization: number, tanbih = 0): string | null {
  const s = (n: number) => (n === 1 ? "" : "s");
  const parts = [
    ...(tanbih ? [`${tanbih} tanbih (${tanbih === 1 ? "a slip they corrected themselves" : "slips they corrected themselves"})`] : []),
    ...(memorization ? [`${memorization} fath (${memorization === 1 ? "a word the examiner gave them" : "words the examiner gave them"})`] : []),
    ...(tajweed ? [`${tajweed} tajweed mistake${s(tajweed)}`] : []),
  ];
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** A Juz test heard: passed, or to be revised and booked again. */
export function juzTestResultMessage(school: string, to: ParentContact, r: JuzResultEmail, replyTo?: string): OutgoingEmail {
  const greeting = greetingFor(to.name);
  const title = r.passed ? `${r.child} passed Juz ${r.juz}` : `${r.child}'s Juz ${r.juz} test`;
  const scored = r.score !== null && r.score !== undefined ? ` with ${r.score} out of 100` : "";
  const result = r.passed
    ? `${r.child} passed the test on Juz ${r.juz}${scored}, MashaAllah.`
    : `${r.child} didn't pass the test on Juz ${r.juz} this time${scored}. Their teacher will help them revise it and book it again.`;
  const resultHtml = r.passed
    ? `${b(r.child)} passed the test on ${b(`Juz ${r.juz}`)}${scored ? ` with ${b(`${r.score} out of 100`)}` : ""}, MashaAllah.`
    : `${b(r.child)} didn't pass the test on ${b(`Juz ${r.juz}`)} this time${scored ? ` (${b(`${r.score} out of 100`)})` : ""}. Their teacher will help them revise it and book it again.`;
  const marked = mistakeWords(r.tajweed, r.memorization, r.tanbih ?? 0);
  const extra = [...(marked ? [`The examiner marked ${marked}.`] : []), ...(r.comment ? [`The examiner wrote: “${r.comment}”`] : [])];
  return {
    from: EMAIL_FROM,
    to: to.email,
    replyTo,
    subject: `${school}: ${title}`,
    text: [greeting, "", result, ...extra.flatMap((l) => ["", l]), "", `${SITE_URL}/parent`, "", school].join("\n"),
    html: frame("Juz test", title, greeting, [resultHtml, ...extra.map(escapeHtml), escapeHtml("It's in the parent portal too.")], { href: `${SITE_URL}/parent`, label: "See it in the portal" }, school),
  };
}

/** Sends a batch; never throws (see sendEmailBatch). */
export async function sendAll(what: string, emails: OutgoingEmail[]): Promise<{ sent: number; error?: string }> {
  if (emails.length === 0) return { sent: 0 };
  const r = await sendEmailBatch(what, () => emails);
  return r.ok ? { sent: emails.length } : { sent: 0, error: r.reason };
}
