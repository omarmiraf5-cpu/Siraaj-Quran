import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminFor } from "@/lib/adminFor";
import { loadSchoolSettings, type Db } from "@/lib/attendanceServer";
import { methodOfCard } from "@/lib/square";
import { recordFeePayment } from "@/lib/recordFeePayment";

// Matching a madrasa payment from Square to a fee: it's recorded on the fee
// like any other payment (by debit or credit, with Square's receipt number
// as the reference), and the Square payment is marked as matched. A payment
// can be matched once.

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const found = await adminFor("Only an admin can match Square payments.");
    if ("error" in found) return found.error;
    const { who } = found;
    const body = await req.json().catch(() => ({}));
    const feeId = typeof body?.fee_id === "string" ? body.fee_id : "";
    if (!feeId) return NextResponse.json({ error: "Choose the fee it was for." }, { status: 400 });

    const admin = createAdminClient() as unknown as Db;
    // Claimed first, so two taps can't both record it.
    const { data: claimed, error: claimError } = await admin
      .from("square_payments")
      .update({ state: "matched" })
      .eq("id", id)
      .eq("school_id", who.school_id)
      .eq("state", "new")
      .select("id, amount, refunded, card_brand, card_type, last4, receipt_number, paid_at");
    if (claimError) throw claimError;
    const sale = claimed?.[0] as
      | { id: string; amount: number | string; refunded: number | string; card_brand: string | null; card_type: string | null; last4: string | null; receipt_number: string | null; paid_at: string }
      | undefined;
    if (!sale) return NextResponse.json({ error: "That payment has already been dealt with." }, { status: 409 });

    const release = () => admin.from("square_payments").update({ state: "new" }).eq("id", id);
    try {
      const net = Math.round((Number(sale.amount) - Number(sale.refunded)) * 100) / 100;
      if (net <= 0) {
        await release();
        return NextResponse.json({ error: "That payment was refunded in full." }, { status: 409 });
      }
      const settings = await loadSchoolSettings(admin, who.school_id);
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: settings.timeZone }).format(new Date(sale.paid_at));
      const supabase = (await createClient()) as unknown as Db;
      const result = await recordFeePayment(supabase, who, feeId, {
        amount: net,
        method: methodOfCard(sale.card_brand, sale.card_type),
        receivedOn: day,
        reference: sale.receipt_number ? `Square ${sale.receipt_number}` : "Square",
        note: sale.last4 ? `Square card ending ${sale.last4}` : "Square",
      });
      if (!result.ok) {
        await release();
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      await admin.from("square_payments").update({ fee_payment_id: result.payment?.id ?? null, student_id: result.studentId }).eq("id", id);
      return NextResponse.json({ ok: true, amount_paid: result.amountPaid, status: result.status, payment: result.payment });
    } catch (error) {
      await release();
      throw error;
    }
  } catch (error) {
    console.error("Error matching a Square payment:", error);
    return NextResponse.json({ error: "Couldn't match that payment. Please try again." }, { status: 500 });
  }
}
