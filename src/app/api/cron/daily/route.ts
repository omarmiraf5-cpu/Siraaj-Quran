import { createAdminClient } from "@/lib/supabase/admin";
import { NextRequest, NextResponse } from "next/server";
import { loadSchoolSettings, schoolToday, type Db } from "@/lib/attendanceServer";
import { sendExamReminders } from "@/lib/examsServer";
import { syncAllConnections } from "@/lib/squareServer";

// Each morning's run (vercel.json schedules it): the reminder to parents
// as many days before an exam as the office chose (three unless it said
// otherwise). Like the weekly reports, it needs the project's CRON_SECRET,
// which Vercel sends with the call.

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET isn't set for this deployment, so nothing is sent." }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const admin = createAdminClient() as unknown as Db;
    const reminders = await sendExamReminders(admin, async (schoolId) => schoolToday(await loadSchoolSettings(admin, schoolId)));
    // The card machine too: any madrasa payment whose notice was missed.
    const square = await syncAllConnections(admin).catch((e) => {
      console.error("Square sync failed", e);
      return null;
    });
    return NextResponse.json({ reminders, square });
  } catch (error) {
    console.error("Daily run failed", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Daily run failed" }, { status: 500 });
  }
}
