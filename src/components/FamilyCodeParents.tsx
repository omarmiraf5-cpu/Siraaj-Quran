"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { EmptyNote, LoadingNote, SectionCard } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { printedCode } from "@/lib/parentCodes";
import { printParentCards } from "@/lib/parentCards";

const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-[14px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

interface CodeParent {
  profile_id: string;
  name: string;
  phone: string | null;
  code: string;
  pin: string;
  children: Array<{ id: string; name: string }>;
  active: boolean;
  created_at: string;
}

/**
 * Parents with no email: a family code and PIN for each, printed on a card
 * to hand over, with a new PIN when a card is lost. The office only.
 */
export function FamilyCodeParents() {
  const { tr } = useLanguage();
  const { mode, api } = useOpsApi("admin");
  const [parents, setParents] = useState<CodeParent[] | null>(null);
  const [students, setStudents] = useState<Array<{ id: string; name: string; halaqa: string | null }>>([]);
  const [school, setSchool] = useState("");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await callOps<{ parents: CodeParent[]; students: Array<{ id: string; name: string; halaqa: string | null }>; school: string; needs_update?: boolean }>(api, "/api/parent-codes");
      setParents(r.parents);
      setStudents(r.students);
      setSchool(r.school);
      if (r.needs_update) setError(tr("Family-code logins need the attendance and exams update run in Supabase first."));
    } catch (e) {
      setError(tr((e as Error).message));
      setParents([]);
    }
  }, [api, tr]);
  useEffect(() => {
    if (mode !== "loading") load();
  }, [mode, load]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? students.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 8) : [];
  }, [search, students]);

  const add = async () => {
    setBusy(true);
    setError("");
    try {
      const { parent } = await callOps<{ parent: CodeParent }>(api, "/api/parent-codes", "POST", { name, phone, student_ids: picked });
      setParents((all) => [...(all ?? []), parent]);
      setName("");
      setPhone("");
      setPicked([]);
      setSearch("");
      setOpen(false);
      print([parent]);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const newPin = async (p: CodeParent) => {
    if (!window.confirm(tr("Give {name} a new PIN? The old card stops working.", { name: p.name }))) return;
    try {
      const { parent } = await callOps<{ parent: CodeParent }>(api, "/api/parent-codes", "PATCH", { profile_id: p.profile_id, new_pin: true });
      setParents((all) => (all ?? []).map((x) => (x.profile_id === p.profile_id ? parent : x)));
      print([parent]);
    } catch (e) {
      setError(tr((e as Error).message));
    }
  };

  const print = (list: CodeParent[]) => {
    if (!printParentCards(school, list.map((p) => ({ name: p.name, code: p.code, pin: p.pin, children: p.children.map((c) => c.name) })), tr)) {
      setError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."));
    }
  };

  return (
    <SectionCard title={tr("Parents without email")} note={parents?.length ? String(parents.length) : undefined}>
      <p className="text-[12px] text-ink-muted mb-3">{tr("They sign in with a family code and PIN printed on a card, instead of an email and password.")}</p>
      <div className="flex flex-wrap gap-2 mb-3">
        <button type="button" onClick={() => setOpen((v) => !v)} className="btn btn-primary text-[13px]">
          {open ? tr("Cancel") : tr("+ Parent without email")}
        </button>
        {parents && parents.length > 0 && (
          <button type="button" onClick={() => print(parents.filter((p) => p.active))} className="btn btn-secondary text-[13px]">
            {tr("Print all cards")}
          </button>
        )}
      </div>
      {error && <p className="text-[13px] text-red-700 dark:text-red-300 mb-2">{error}</p>}
      {open && (
        <div className="rounded-2xl border border-surface-border p-4 mb-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Parent's name")}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
            </label>
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Phone (optional)")}</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" className={field} />
            </label>
          </div>
          <label className="block">
            <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Their children")}</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Type a child's name")} className={field} />
          </label>
          {matches.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {matches.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setPicked((p) => (p.includes(s.id) ? p : [...p, s.id]));
                    setSearch("");
                  }}
                  className="rounded-full border border-surface-border px-3 py-1.5 text-[13px] hover:border-brand-navy"
                >
                  + {s.name}
                  {s.halaqa && <span className="text-ink-muted"> · {s.halaqa}</span>}
                </button>
              ))}
            </div>
          )}
          {picked.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {picked.map((id) => (
                <span key={id} className="rounded-full bg-brand-navy text-white px-3 py-1.5 text-[13px]">
                  {students.find((s) => s.id === id)?.name}{" "}
                  <button type="button" aria-label={tr("Remove")} onClick={() => setPicked((p) => p.filter((x) => x !== id))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <button type="button" disabled={busy || name.trim().length < 2 || picked.length === 0} onClick={add} className="btn btn-primary">
            {tr("Make the login and print the card")}
          </button>
        </div>
      )}
      {parents === null ? (
        <LoadingNote rows={2} />
      ) : parents.length === 0 ? (
        <EmptyNote>{tr("No family-code logins yet.")}</EmptyNote>
      ) : (
        <ul className="divide-y divide-surface-border">
          {parents.map((p) => (
            <li key={p.profile_id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-[14px] text-ink">
                  {p.name}
                  {!p.active && <span className="text-ink-muted font-normal"> · {tr("switched off")}</span>}
                </p>
                <p className="text-[12px] text-ink-muted">
                  {p.children.map((c) => c.name).join(", ") || tr("No child linked")}
                  {p.phone && <> · {p.phone}</>}
                </p>
              </div>
              <span className="text-[13px] font-semibold tabular-nums tracking-wider" dir="ltr">
                {printedCode(p.code)}
              </span>
              <button type="button" onClick={() => print([p])} className="btn btn-secondary text-[12px]">
                {tr("Print card")}
              </button>
              <button type="button" onClick={() => newPin(p)} className="btn btn-ghost text-[12px]">
                {tr("New PIN")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
