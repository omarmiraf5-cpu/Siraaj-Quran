import "server-only";

import type { Db } from "@/lib/attendanceServer";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { ledgerMissing, type PayMethod } from "@/lib/feePayments";

// Putting a payment on a fee: a line in the fee's payment history (with its
// method, date and receipt number) and the same amount added to the fee's
// running total, in one step. Used by the office's Record payment form and
// by matching a card-machine payment to a fee. If the history table isn't
// there yet the total is still updated, so payments never stop.

const money = (n: number) => `$${Number(n).toFixed(2)}`;

export interface PaymentInput {
  amount: number;
  method: PayMethod;
  receivedOn: string;
  reference: string | null;
  note: string | null;
}

export type RecordResult =
  | { ok: true; amountPaid: number; status: string; payment: { id: string; receipt_no: number | null } | null; studentId: string }
  | { ok: false; status: number; error: string };

/** `supabase` is the signed-in admin's own client, so the database's rules keep them to their school. */
export type Actor = { id: string | null; full_name: string | null; school_id: string };

/** `who` is the admin, or the parent who paid online (whose account may be gone: then no one is named). */
export async function recordFeePayment(supabase: Db, who: Actor, feeId: string, input: PaymentInput, options: { admin?: Db } = {}): Promise<RecordResult> {
  const serverDb = () => options.admin ?? (createAdminClient() as unknown as Db);
  const { data: fee } = await supabase.from("fees").select("id, student_id, description, amount_due, amount_paid").eq("id", feeId).maybeSingle();
  if (!fee) return { ok: false, status: 404, error: "That fee isn't there any more." };

  const due = Number(fee.amount_due);
  const paid = Number(fee.amount_paid);
  if (input.amount > due - paid + 0.0001) {
    return { ok: false, status: 400, error: `That's more than the ${money(due - paid)} still owed.` };
  }

  // The history line first; the fee's total only moves if it's saved.
  let payment: { id: string; receipt_no: number | null } | null = null;
  const { data: row, error: ledgerError } = await supabase
    .from("fee_payments")
    .insert({
      fee_id: fee.id,
      student_id: fee.student_id,
      school_id: who.school_id,
      amount: input.amount,
      method: input.method,
      received_on: input.receivedOn,
      reference: input.reference,
      note: input.note,
      recorded_by: who.id ?? null,
    })
    .select("id, receipt_no")
    .single();
  if (ledgerError) {
    if (!ledgerMissing(ledgerError)) throw ledgerError;
  } else if (row) {
    payment = { id: row.id as string, receipt_no: row.receipt_no === null ? null : Number(row.receipt_no) };
  }

  const amountPaid = Math.round((paid + input.amount) * 100) / 100;
  const status = amountPaid >= due ? "paid" : amountPaid > 0 ? "partial" : "due";
  const { error } = await supabase.from("fees").update({ amount_paid: amountPaid, status }).eq("id", feeId);
  if (error) {
    // Don't leave a history line for money the fee never took.
    if (payment) await serverDb().from("fee_payments").delete().eq("id", payment.id);
    throw error;
  }

  const admin = serverDb();
  const { data: student } = await admin.from("students").select("full_name").eq("id", fee.student_id).maybeSingle();
  await audit(
    admin,
    who as Parameters<typeof audit>[1],
    "fee.payment_recorded",
    (student?.full_name as string) ?? null,
    `${money(input.amount)} by ${input.method} on "${fee.description}"${payment?.receipt_no ? `, receipt ${payment.receipt_no}` : ""}`,
  );
  return { ok: true, amountPaid, status, payment, studentId: fee.student_id as string };
}
