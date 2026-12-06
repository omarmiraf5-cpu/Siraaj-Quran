import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminFor } from "@/lib/adminFor";
import type { Db } from "@/lib/attendanceServer";

// Setting a Square payment aside (it wasn't a madrasa fee after all), or
// putting it back. A payment already matched to a fee stays as it is.

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const found = await adminFor("Only an admin can sort Square payments.");
    if ("error" in found) return found.error;
    const body = await req.json().catch(() => ({}));
    const to = body?.action === "ignore" ? "ignored" : body?.action === "restore" ? "new" : null;
    if (!to) return NextResponse.json({ error: "Choose what to do with it." }, { status: 400 });
    const admin = createAdminClient() as unknown as Db;
    const from = to === "ignored" ? "new" : "ignored";
    const { data, error } = await admin
      .from("square_payments")
      .update({ state: to })
      .eq("id", id)
      .eq("school_id", found.who.school_id)
      .eq("state", from)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) return NextResponse.json({ error: "That payment has already been dealt with." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error sorting a Square payment:", error);
    return NextResponse.json({ error: "Couldn't change that. Please try again." }, { status: 500 });
  }
}
