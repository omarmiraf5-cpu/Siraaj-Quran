import "server-only";

import { randomInt } from "crypto";
import { createProvisionedUser } from "@/lib/accountProvisioning";
import { randomStudentPassword } from "@/lib/studentAuthServer";
import { CODE_ALPHABET, CODE_LENGTH, parentCodeEmail } from "@/lib/parentCodes";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export const newPin = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

/** A family code no one at any school has yet. */
async function freshCode(admin: Admin): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)]).join("");
    const { data } = await admin.from("parent_codes").select("code").eq("code", code).maybeSingle();
    if (!data) return code;
  }
  throw new Error("Couldn't find a free family code");
}

export interface CodeLogin {
  profile_id: string;
  code: string;
  pin: string;
}

/**
 * A parent login with no email: a family code and a PIN for the office to
 * print. The login's address is made from the code at a domain with no
 * inbox; its password is random and is replaced at each sign-in.
 */
export async function createCodeParent(
  admin: Admin,
  schoolId: string,
  fullName: string,
  phone: string | null
): Promise<CodeLogin | { error: string }> {
  const { error: tableError } = await admin.from("parent_codes").select("code").limit(1);
  if (tableError) return { error: "This needs the attendance and exams update run in Supabase first." };
  let code: string;
  try {
    code = await freshCode(admin);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const made = await createProvisionedUser(admin, {
    email: parentCodeEmail(code),
    password: randomStudentPassword(),
    user_metadata: { role: "parent", full_name: fullName, school_id: schoolId, family_code: true },
  });
  if (made.error || !made.data.user) return { error: made.error?.message ?? "Couldn't make the login" };
  const id = made.data.user.id;
  if (phone) await admin.from("profiles").update({ phone }).eq("id", id);
  const pin = newPin();
  const { error } = await admin.from("parent_codes").insert({ profile_id: id, school_id: schoolId, code, pin });
  if (error) {
    await admin.auth.admin.deleteUser(id);
    return { error: "Couldn't save the family code" };
  }
  return { profile_id: id, code, pin };
}

/** A new PIN for a family-code login (a forgotten one), and its wrong tries forgotten. */
export async function newCodePin(admin: Admin, schoolId: string, profileId: string): Promise<string | null> {
  const pin = newPin();
  const { data, error } = await admin
    .from("parent_codes")
    .update({ pin, tries: 0, rest_until: null })
    .eq("profile_id", profileId)
    .eq("school_id", schoolId)
    .select("profile_id");
  if (error || !data?.length) return null;
  return pin;
}
