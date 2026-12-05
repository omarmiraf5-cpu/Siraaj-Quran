import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export type AdminWho = { id: string; full_name: string | null; school_id: string };

/** The signed-in admin and their school, or the error response to send back. */
export async function adminFor(message = "Only an admin can change fees."): Promise<{ who: AdminWho } | { error: NextResponse }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { data: me } = await supabase.from("profiles").select("role, school_id, full_name").eq("id", user.id).maybeSingle();
  if (!me || me.role !== "admin" || !me.school_id) {
    return { error: NextResponse.json({ error: message }, { status: 403 }) };
  }
  return { who: { id: user.id, full_name: me.full_name ?? null, school_id: me.school_id } };
}
