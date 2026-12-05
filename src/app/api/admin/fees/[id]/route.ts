import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { adminFor } from "@/lib/adminFor";
import type { Db } from "@/lib/attendanceServer";

// Putting right a fee or a payment entered by mistake. A payment is kept as a
// running total on its fee (with a line in its payment history), so taking
// one back means taking that amount off the total, and deleting a fee takes
// the payments recorded on it too. Admins only; the database's own rules also
// keep each admin to their own school's fees. Both are written to the audit log.

const money = (n: number) => `$${Number(n).toFixed(2)}`;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const found = await adminFor();
    if ("error" in found) return found.error;
    const body = await req.json().catch(() => ({}));
    const takeBack = Number(body?.take_back);
    if (!Number.isFinite(takeBack) || takeBack <= 0) {
      return NextResponse.json({ error: "Enter the amount to take back." }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: fee } = await supabase
      .from("fees")
      .select("id, student_id, description, amount_due, amount_paid")
      .eq("id", id)
      .maybeSingle();
    if (!fee) return NextResponse.json({ error: "That fee isn't there any more." }, { status: 404 });
    const paid = Number(fee.amount_paid);
    if (takeBack > paid + 0.0001) {
      return NextResponse.json({ error: `Only ${money(paid)} has been paid on this fee.` }, { status: 400 });
    }
    const amountPaid = Math.max(0, Math.round((paid - takeBack) * 100) / 100);
    const due = Number(fee.amount_due);
    const status = amountPaid >= due ? "paid" : amountPaid > 0 ? "partial" : "due";
    const { error } = await supabase.from("fees").update({ amount_paid: amountPaid, status }).eq("id", id);
    if (error) throw error;

    // Kept in the payment history too, as a negative line, so a day's money
    // still adds up. If the history table isn't there yet, that's skipped.
    await supabase.from("fee_payments").insert({
      fee_id: fee.id,
      student_id: fee.student_id,
      school_id: found.who.school_id,
      amount: -Math.round(takeBack * 100) / 100,
      method: "other",
      received_on: typeof body?.received_on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.received_on) ? body.received_on : new Date().toISOString().slice(0, 10),
      note: "Taken back",
      recorded_by: found.who.id,
    });

    const admin = createAdminClient() as unknown as Db;
    const { data: student } = await admin.from("students").select("full_name").eq("id", fee.student_id).maybeSingle();
    await audit(admin, found.who, "fee.payment_taken_back", (student?.full_name as string) ?? null, `${money(takeBack)} off "${fee.description}": paid ${money(paid)} → ${money(amountPaid)}`);
    return NextResponse.json({ ok: true, amount_paid: amountPaid, status });
  } catch (error) {
    console.error("Error taking back a payment:", error);
    return NextResponse.json({ error: "Couldn't take that back. Please try again." }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const found = await adminFor();
    if ("error" in found) return found.error;
    const supabase = await createClient();
    const { data: fee } = await supabase
      .from("fees")
      .select("id, student_id, description, amount_due, amount_paid")
      .eq("id", id)
      .maybeSingle();
    if (!fee) return NextResponse.json({ error: "That fee is already gone." }, { status: 404 });
    const { data, error } = await supabase.from("fees").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || data.length === 0) return NextResponse.json({ error: "That couldn't be deleted." }, { status: 409 });

    const admin = createAdminClient() as unknown as Db;
    const { data: student } = await admin.from("students").select("full_name").eq("id", fee.student_id).maybeSingle();
    await audit(admin, found.who, "fee.deleted", (student?.full_name as string) ?? null, `"${fee.description}", due ${money(Number(fee.amount_due))}, ${money(Number(fee.amount_paid))} paid`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error deleting a fee:", error);
    return NextResponse.json({ error: "Couldn't delete that fee. Please try again." }, { status: 500 });
  }
}
