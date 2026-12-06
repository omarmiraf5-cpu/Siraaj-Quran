import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminFor } from "@/lib/adminFor";
import { SquareError } from "@/lib/square";
import { loadConnection, syncConnection } from "@/lib/squareServer";
import type { Db } from "@/lib/attendanceServer";

// "Check Square now": looks at the last few days of Square's payments and
// brings in the madrasa ones not seen yet. Admins only.

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const found = await adminFor("Only an admin can check Square.");
    if ("error" in found) return found.error;
    const body = await req.json().catch(() => ({}));
    const days = Math.max(1, Math.min(31, Number(body?.days) || 7));
    const admin = createAdminClient() as unknown as Db;
    const conn = await loadConnection(admin, found.who.school_id);
    if (!conn) return NextResponse.json({ error: "Square isn't connected." }, { status: 400 });
    const result = await syncConnection(admin, conn, days);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Error checking Square:", error);
    const message = error instanceof SquareError ? error.message : "Couldn't check Square. Please try again.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
