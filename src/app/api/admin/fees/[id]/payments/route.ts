import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { adminFor } from "@/lib/adminFor";
import { PAY_METHODS, ledgerMissing, type PayMethod } from "@/lib/feePayments";
import type { Db } from "@/lib/attendanceServer";

// Recording a payment on a fee. The payment is written to the fee's history
// (with its method, date and receipt number) and added to the fee's running
// total in the same step. If the history table hasn't been created yet, the
// total is still updated, so the office can keep taking payments; the history
// starts once the one-time database update has been run.

const money = (n: number) => `$${Number(n).toFixed(2)}`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const found = await adminFor();
    if ("error" in found) return found.error;
    const { who } = found;

    const body = await req.json().catch(() => ({}));
    const amount = Math.round(Number(body?.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Enter the amount that came in." }, { status: 400 });
    }
    const method: PayMethod = PAY_METHODS.includes(body?.method) ? body.method : "other";
    const receivedOn = typeof body?.received_on === "string" && DATE.test(body.received_on) ? body.received_on : new Date().toISOString().slice(0, 10);
    const reference = typeof body?.reference === "string" && body.reference.trim() ? body.reference.trim().slice(0, 80) : null;
    const note = typeof body?.note === "string" && body.note.trim() ? body.note.trim().slice(0, 300) : null;

    const supabase = await createClient();
    const { data: fee } = await supabase
      .from("fees")
      .select("id, student_id, description, amount_due, amount_paid")
      .eq("id", id)
      .maybeSingle();
    if (!fee) return NextResponse.json({ error: "That fee isn't there any more." }, { status: 404 });

    const due = Number(fee.amount_due);
    const paid = Number(fee.amount_paid);
    if (amount > due - paid + 0.0001) {
      return NextResponse.json({ error: `That's more than the ${money(due - paid)} still owed.` }, { status: 400 });
    }

    // The history line first; the fee's total only moves if it's saved.
    let payment: { id: string; receipt_no: number | null } | null = null;
    const { data: row, error: ledgerError } = await supabase
      .from("fee_payments")
      .insert({
        fee_id: fee.id,
        student_id: fee.student_id,
        school_id: who.school_id,
        amount,
        method,
        received_on: receivedOn,
        reference,
        note,
        recorded_by: who.id,
      })
      .select("id, receipt_no")
      .single();
    if (ledgerError) {
      if (!ledgerMissing(ledgerError)) throw ledgerError;
    } else if (row) {
      payment = { id: row.id as string, receipt_no: row.receipt_no === null ? null : Number(row.receipt_no) };
    }

    const amountPaid = Math.round((paid + amount) * 100) / 100;
    const status = amountPaid >= due ? "paid" : amountPaid > 0 ? "partial" : "due";
    const { error } = await supabase.from("fees").update({ amount_paid: amountPaid, status }).eq("id", id);
    if (error) {
      // Don't leave a history line for money the fee never took.
      if (payment) await (createAdminClient() as unknown as Db).from("fee_payments").delete().eq("id", payment.id);
      throw error;
    }

    const admin = createAdminClient() as unknown as Db;
    const { data: student } = await admin.from("students").select("full_name").eq("id", fee.student_id).maybeSingle();
    await audit(
      admin,
      who,
      "fee.payment_recorded",
      (student?.full_name as string) ?? null,
      `${money(amount)} by ${method} on "${fee.description}"${payment?.receipt_no ? `, receipt ${payment.receipt_no}` : ""}`,
    );
    return NextResponse.json({ ok: true, amount_paid: amountPaid, status, payment, history: Boolean(payment) });
  } catch (error) {
    console.error("Error recording a payment:", error);
    return NextResponse.json({ error: "The payment wasn't saved. Please try again." }, { status: 500 });
  }
}
