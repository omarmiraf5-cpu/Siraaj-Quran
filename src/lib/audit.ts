import "server-only";

import type { Db } from "@/lib/attendanceServer";

/**
 * One line in the school's audit log: who did what, to what, when. Written
 * by the server after the thing itself has happened, through the service
 * role. Never throws: failing to log must not undo what was done, and
 * before the update that makes the table exists, there's nowhere to write.
 */
export async function audit(
  admin: Db,
  who: { id: string; full_name?: string | null; school_id: string },
  action: string,
  subject: string | null,
  summary: string
): Promise<void> {
  try {
    const { error } = await admin.from("audit_log").insert({
      school_id: who.school_id,
      actor_id: who.id,
      actor_name: who.full_name ?? null,
      action: action.slice(0, 60),
      subject: subject ? subject.slice(0, 200) : null,
      summary: summary.slice(0, 1000),
    });
    if (error && error.code !== "42P01") console.error("Audit log: could not write", error);
  } catch (e) {
    console.error("Audit log: could not write", e);
  }
}

/** Several at once (a register save, a whole period released). */
export async function auditMany(
  admin: Db,
  who: { id: string; full_name?: string | null; school_id: string },
  rows: Array<{ action: string; subject: string | null; summary: string }>
): Promise<void> {
  if (rows.length === 0) return;
  try {
    const { error } = await admin.from("audit_log").insert(
      rows.map((r) => ({
        school_id: who.school_id,
        actor_id: who.id,
        actor_name: who.full_name ?? null,
        action: r.action.slice(0, 60),
        subject: r.subject ? r.subject.slice(0, 200) : null,
        summary: r.summary.slice(0, 1000),
      }))
    );
    if (error && error.code !== "42P01") console.error("Audit log: could not write", error);
  } catch (e) {
    console.error("Audit log: could not write", e);
  }
}
