import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isError, requireMember, type Db } from "@/lib/attendanceServer";
import { refreshPayLinks } from "@/lib/squareServer";

// A parent coming back from Square's page: bring in whatever they just paid,
// so their balance is right at once.

export async function POST() {
  try {
    const me = await requireMember((await createClient()) as unknown as Db);
    if (isError(me)) return me.error;
    const result = await refreshPayLinks(createAdminClient() as unknown as Db, me.school_id, me.id);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Error refreshing online payments:", error);
    return NextResponse.json({ ok: true, paid: 0 });
  }
}
