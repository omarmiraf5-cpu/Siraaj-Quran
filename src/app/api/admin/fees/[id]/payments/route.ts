import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { adminFor } from "@/lib/adminFor";
import { PAY_METHODS, type PayMethod } from "@/lib/feePayments";
import { recordFeePayment } from "@/lib/recordFeePayment";
import type { Db } from "@/lib/attendanceServer";

// Recording a payment on a fee, from the office's form. The payment is
// written to the fee's history (with its method, date and receipt number)
// and added to the fee's running total in the same step; see recordFeePayment.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const found = await adminFor();
    if ("error" in found) return found.error;

    const body = await req.json().catch(() => ({}));
    const amount = Math.round(Number(body?.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Enter the amount that came in." }, { status: 400 });
    }
    const method: PayMethod = PAY_METHODS.includes(body?.method) ? body.method : "other";
    const receivedOn = typeof body?.received_on === "string" && DATE.test(body.received_on) ? body.received_on : new Date().toISOString().slice(0, 10);
    const reference = typeof body?.reference === "string" && body.reference.trim() ? body.reference.trim().slice(0, 80) : null;
    const note = typeof body?.note === "string" && body.note.trim() ? body.note.trim().slice(0, 300) : null;

    const supabase = (await createClient()) as unknown as Db;
    const result = await recordFeePayment(supabase, found.who, id, { amount, method, receivedOn, reference, note });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, amount_paid: result.amountPaid, status: result.status, payment: result.payment, history: Boolean(result.payment) });
  } catch (error) {
    console.error("Error recording a payment:", error);
    return NextResponse.json({ error: "The payment wasn't saved. Please try again." }, { status: 500 });
  }
}
