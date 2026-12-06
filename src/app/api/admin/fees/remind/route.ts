import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminFor } from "@/lib/adminFor";
import { owingFamilies, sendFeeReminders } from "@/lib/feeReminders";
import type { Db } from "@/lib/attendanceServer";

// The office's fee reminders: who still owes (GET), and reminding their
// parents (POST). Admins only, and only for their own school.

export async function GET() {
  try {
    const found = await adminFor("Only an admin can see fee reminders.");
    if ("error" in found) return found.error;
    const admin = createAdminClient() as unknown as Db;
    const families = await owingFamilies(admin, found.who.school_id);
    return NextResponse.json({
      families: families.map((f) => ({
        key: f.key,
        parents: f.parents.map((p) => ({ name: p.name, hasEmail: Boolean(p.email) })),
        children: f.children,
        remaining: f.remaining,
        lastReminded: f.lastReminded,
      })),
    });
  } catch (error) {
    console.error("Error listing families who owe:", error);
    return NextResponse.json({ error: "Couldn't load the list. Please try again." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const found = await adminFor("Only an admin can send fee reminders.");
    if ("error" in found) return found.error;
    const body = await req.json().catch(() => ({}));
    const ids = Array.isArray(body?.student_ids) ? (body.student_ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 500) : null;
    if (!body?.all && (!ids || ids.length === 0)) {
      return NextResponse.json({ error: "Choose who to remind." }, { status: 400 });
    }
    const admin = createAdminClient() as unknown as Db;
    const result = await sendFeeReminders(admin, found.who, body?.all ? null : ids);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Error sending fee reminders:", error);
    return NextResponse.json({ error: "The reminders weren't sent. Please try again." }, { status: 500 });
  }
}
