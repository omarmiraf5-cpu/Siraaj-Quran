import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isError, requireMember, type Db } from "@/lib/attendanceServer";
import { createPayLink, payOnlineEnabled } from "@/lib/squareServer";

// Parents paying online. GET says whether the Pay now button is on for this
// school (only yes or no). POST makes a payment link for one of the caller's
// own children's fees; the parent then pays on Square's own page, and MyDiiwaan
// never sees a card number.

export async function GET() {
  try {
    const me = await requireMember((await createClient()) as unknown as Db);
    if (isError(me)) return me.error;
    const admin = createAdminClient() as unknown as Db;
    return NextResponse.json({ enabled: await payOnlineEnabled(admin, me.school_id) });
  } catch (error) {
    console.error("Error reading online payment status:", error);
    return NextResponse.json({ enabled: false });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = (await createClient()) as unknown as Db;
    const me = await requireMember(supabase);
    if (isError(me)) return me.error;
    const body = await req.json().catch(() => ({}));
    const feeId = typeof body?.fee_id === "string" ? body.fee_id : "";
    if (!feeId) return NextResponse.json({ error: "Choose the charge to pay." }, { status: 400 });
    const amount = body?.amount === undefined || body?.amount === null || body?.amount === "" ? null : Number(body.amount);
    if (amount !== null && !Number.isFinite(amount)) return NextResponse.json({ error: "Enter the amount to pay." }, { status: 400 });

    const admin = createAdminClient() as unknown as Db;
    const { data: profile } = await admin.from("profiles").select("email").eq("id", me.id).maybeSingle();
    const email = ((profile?.email as string | null) ?? "").trim();
    const result = await createPayLink(admin, {
      schoolId: me.school_id,
      parent: { id: me.id, name: me.full_name, email: email.includes("@") && !/@(students|parents)\.mydiiwaan\.app$/.test(email) ? email : null },
      feeId,
      amount,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, url: result.url });
  } catch (error) {
    console.error("Error making a payment link:", error);
    return NextResponse.json({ error: "Couldn't start the payment. Please try again." }, { status: 500 });
  }
}
