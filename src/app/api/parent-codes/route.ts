import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/attendanceServer";
import { bad, isError, namesOf, needsUpdate, opsContext, updateFirst } from "@/lib/opsServer";
import { createCodeParent, newCodePin } from "@/lib/parentCodesServer";
import { audit } from "@/lib/audit";

/**
 * Parents with no email, who sign in with a family code and PIN printed by
 * the office. The office only.
 *
 * GET                                                   every family-code login, its children and its PIN, for printing.
 * POST  { name, phone?, student_ids: [] }               a new one, linked to those children.
 * PATCH { profile_id, new_pin: true }                   a new PIN for a forgotten one.
 */
export interface CodeParent {
  profile_id: string;
  name: string;
  phone: string | null;
  code: string;
  pin: string;
  children: Array<{ id: string; name: string }>;
  active: boolean;
  created_at: string;
}

async function list(admin: Db, schoolId: string): Promise<CodeParent[] | "update"> {
  const { data: codes, error } = await admin.from("parent_codes").select("profile_id, code, pin, created_at").eq("school_id", schoolId).order("created_at");
  if (needsUpdate(error)) return "update";
  const rows = (codes ?? []) as Array<{ profile_id: string; code: string; pin: string; created_at: string }>;
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.profile_id);
  const [{ data: people }, { data: links }] = await Promise.all([
    admin.from("profiles").select("id, full_name, phone, active").in("id", ids),
    admin.from("parent_students").select("parent_id, student_id").in("parent_id", ids),
  ]);
  const studentIds = [...new Set(((links ?? []) as Array<{ student_id: string }>).map((l) => l.student_id))];
  const { data: students } = studentIds.length ? await admin.from("students").select("id, full_name").in("id", studentIds) : { data: [] };
  const studentName = new Map(((students ?? []) as Array<{ id: string; full_name: string }>).map((s) => [s.id, s.full_name]));
  const person = new Map(((people ?? []) as Array<{ id: string; full_name: string; phone: string | null; active: boolean | null }>).map((p) => [p.id, p]));
  return rows.map((r) => ({
    profile_id: r.profile_id,
    name: person.get(r.profile_id)?.full_name ?? "",
    phone: person.get(r.profile_id)?.phone ?? null,
    code: r.code,
    pin: r.pin,
    active: person.get(r.profile_id)?.active !== false,
    created_at: r.created_at,
    children: ((links ?? []) as Array<{ parent_id: string; student_id: string }>)
      .filter((l) => l.parent_id === r.profile_id)
      .map((l) => ({ id: l.student_id, name: studentName.get(l.student_id) ?? "" })),
  }));
}

export async function GET() {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const [parents, info] = await Promise.all([list(ctx.admin, ctx.me.school_id), namesOf(ctx)]);
  // The school's children, to link a new login to.
  const students = [...info.values()].filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, halaqa: s.halaqa })).sort((a, b) => a.name.localeCompare(b.name));
  if (parents === "update") return NextResponse.json({ parents: [], students, school: ctx.school.name, needs_update: true });
  return NextResponse.json({ parents, students, school: ctx.school.name });
}

export async function POST(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const body = ((await req.json().catch(() => null)) ?? {}) as { name?: unknown; phone?: unknown; student_ids?: unknown };
  const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
  const phone = String(body.phone ?? "").trim().slice(0, 40) || null;
  const studentIds = Array.isArray(body.student_ids) ? [...new Set(body.student_ids.filter((x): x is string => typeof x === "string"))] : [];
  if (name.length < 2 || name.length > 120) return bad("Type the parent's name");
  if (studentIds.length === 0) return bad("Choose their children");
  const { data: kids } = await ctx.admin.from("students").select("id, full_name").eq("school_id", ctx.me.school_id).in("id", studentIds);
  if ((kids ?? []).length !== studentIds.length) return bad("Some of those children aren't at this school");

  const made = await createCodeParent(createAdminClient(), ctx.me.school_id, name, phone);
  if ("error" in made) return made.error.includes("update") ? updateFirst() : bad(made.error, 500);
  const { error: linkError } = await ctx.admin.from("parent_students").insert(studentIds.map((student_id) => ({ parent_id: made.profile_id, student_id, relation: "parent" })));
  if (linkError) return bad("The login was made, but linking the children didn't work. Link them on the Parents page.", 500);
  await audit(ctx.admin, ctx.me, "parent_code.created", name, `Family-code login for ${((kids ?? []) as Array<{ full_name: string }>).map((k) => k.full_name).join(", ")}`);
  const parents = await list(ctx.admin, ctx.me.school_id);
  return NextResponse.json({ parent: parents === "update" ? null : parents.find((p) => p.profile_id === made.profile_id) });
}

export async function PATCH(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const body = ((await req.json().catch(() => null)) ?? {}) as { profile_id?: unknown; new_pin?: unknown };
  const id = String(body.profile_id ?? "");
  if (body.new_pin !== true || !id) return bad("Nothing to change");
  const pin = await newCodePin(createAdminClient(), ctx.me.school_id, id);
  if (!pin) return bad("That family code isn't at this school", 404);
  const { data: p } = await ctx.admin.from("profiles").select("full_name").eq("id", id).maybeSingle();
  await audit(ctx.admin, ctx.me, "password.reset", (p?.full_name as string) ?? null, "New PIN for a family-code login");
  const parents = await list(ctx.admin, ctx.me.school_id);
  return NextResponse.json({ parent: parents === "update" ? null : parents.find((x) => x.profile_id === id) });
}
