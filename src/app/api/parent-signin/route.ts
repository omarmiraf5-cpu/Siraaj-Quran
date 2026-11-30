import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidCode, isValidParentPin, normaliseCode, parentCodeEmail } from "@/lib/parentCodes";
import { PIN_REST_MINUTES, PIN_TRIES, randomStudentPassword } from "@/lib/studentAuthServer";

/**
 * Signing in with a family code and PIN, for a parent with no email. A
 * right PIN gets the login a fresh random password, handed back for the
 * parent's own device to sign in with; wrong ones count, and after
 * PIN_TRIES in a row that code rests for PIN_REST_MINUTES, so a PIN can't be
 * found by trying them all.
 *
 * POST { code, pin } → { email, password } | { error, locked_minutes?, tries_left? }
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { code?: unknown; pin?: unknown };
  const code = normaliseCode(String(body.code ?? ""));
  const pin = String(body.pin ?? "").trim();
  if (!isValidCode(code) || !isValidParentPin(pin)) {
    return NextResponse.json({ error: "Type the family code and the 6-number PIN from your card" }, { status: 400 });
  }
  const admin = createAdminClient();
  const { data: row, error } = await admin.from("parent_codes").select("profile_id, pin, tries, rest_until").eq("code", code).maybeSingle();
  if (error || !row) return NextResponse.json({ error: "That code and PIN didn't work" }, { status: 401 });

  const now = Date.now();
  const restUntil = row.rest_until ? Date.parse(row.rest_until as string) : 0;
  if (restUntil > now) {
    return NextResponse.json({ error: "Too many wrong PINs", locked_minutes: Math.ceil((restUntil - now) / 60_000) }, { status: 429 });
  }
  if (row.pin !== pin) {
    const tries = (restUntil ? 0 : Number(row.tries ?? 0)) + 1;
    const rest = tries >= PIN_TRIES;
    await admin
      .from("parent_codes")
      .update({ tries: rest ? 0 : tries, rest_until: rest ? new Date(now + PIN_REST_MINUTES * 60_000).toISOString() : null })
      .eq("code", code);
    if (rest) return NextResponse.json({ error: "Too many wrong PINs", locked_minutes: PIN_REST_MINUTES }, { status: 429 });
    return NextResponse.json({ error: "That code and PIN didn't work", tries_left: PIN_TRIES - tries }, { status: 401 });
  }

  const { data: profile } = await admin.from("profiles").select("active").eq("id", row.profile_id as string).maybeSingle();
  if (!profile || profile.active === false) {
    return NextResponse.json({ error: "This account has been switched off. Please contact your school." }, { status: 403 });
  }
  const password = randomStudentPassword();
  const { error: passwordError } = await admin.auth.admin.updateUserById(row.profile_id as string, { password });
  if (passwordError) {
    console.error("Family code sign-in: couldn't ready the login", passwordError);
    return NextResponse.json({ error: "Couldn't sign you in. Please try again." }, { status: 500 });
  }
  if (Number(row.tries ?? 0) > 0) await admin.from("parent_codes").update({ tries: 0, rest_until: null }).eq("code", code);
  return NextResponse.json({ email: parentCodeEmail(code), password });
}
