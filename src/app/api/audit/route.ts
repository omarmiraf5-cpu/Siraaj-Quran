import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Db } from "@/lib/attendanceServer";
import { ISO_DATE } from "@/lib/absence";
import { bad, isError, needsUpdate, opsContext } from "@/lib/opsServer";

/**
 * GET [?from=D&to=D][&kind=password|pin|attendance|exam|account|...][&q=text][&before=ISO]
 * The office: the school's audit log, newest first, 200 at a time
 * (`before` is the last one's created_at, for the next 200).
 */
const PAGE = 200;

export async function GET(req: NextRequest) {
  const supabase = (await createClient()) as unknown as Db;
  const ctx = await opsContext(supabase, ["admin"]);
  if (isError(ctx)) return ctx.error;
  const q = req.nextUrl.searchParams;
  const from = q.get("from");
  const to = q.get("to");
  if ((from && !ISO_DATE.test(from)) || (to && !ISO_DATE.test(to))) return bad("Which days?");
  let query = ctx.admin
    .from("audit_log")
    .select("id, actor_name, action, subject, summary, created_at")
    .eq("school_id", ctx.me.school_id)
    .order("created_at", { ascending: false })
    .limit(PAGE);
  if (from) query = query.gte("created_at", `${from}T00:00:00Z`);
  if (to) query = query.lte("created_at", `${to}T23:59:59.999Z`);
  const kind = q.get("kind");
  if (kind && /^[a-z_]{2,30}$/.test(kind)) query = query.like("action", `${kind}%`);
  const text = (q.get("q") ?? "").trim().slice(0, 60).replace(/[%,()*]/g, " ");
  if (text) query = query.or(`subject.ilike.*${text}*,summary.ilike.*${text}*,actor_name.ilike.*${text}*`);
  const before = q.get("before");
  if (before && !Number.isNaN(Date.parse(before))) query = query.lt("created_at", before);
  const { data, error } = await query;
  if (needsUpdate(error)) return NextResponse.json({ entries: [], needs_update: true });
  if (error) return bad("Couldn't load the audit log", 500);
  return NextResponse.json({ entries: data ?? [], more: (data ?? []).length === PAGE });
}
