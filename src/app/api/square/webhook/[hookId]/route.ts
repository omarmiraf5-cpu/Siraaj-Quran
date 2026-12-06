import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleWebhook, hookUrl } from "@/lib/squareServer";
import type { Db } from "@/lib/attendanceServer";

// Where Square sends a notice when a payment is taken or refunded. It's open
// to the world, so it believes only a notice signed with the school's own
// signature key, and it only ever reads Square's records.

export const maxDuration = 30;

export async function POST(req: NextRequest, { params }: { params: Promise<{ hookId: string }> }) {
  const { hookId } = await params;
  try {
    const rawBody = await req.text();
    const outcome = await handleWebhook(createAdminClient() as unknown as Db, {
      hookId,
      rawBody,
      signature: req.headers.get("x-square-hmacsha256-signature"),
      // The address it was registered under, and the one this request came to.
      urls: [hookUrl(hookId), req.nextUrl.origin + req.nextUrl.pathname],
    });
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    console.error("Square notice failed:", error);
    // Square tries again later on a 5xx.
    return NextResponse.json({ error: "Couldn't process that." }, { status: 500 });
  }
}
