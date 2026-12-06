"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { money, type DemoFee } from "@/data/demo";
import { SectionCard, EmptyNote, Modal } from "@/components/portal-ui";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";
import type { PayMethod } from "@/lib/feePayments";
import { DemoTerminal, type DemoSale } from "@/components/DemoTerminal";

// The card machine's madrasa payments (Square sales of the "Dugsi Payment"
// item), waiting for the office to say which fee each was for. One tap to
// match; a payment that wasn't a madrasa fee can be set aside. Donations never
// get this far: they are dropped before anything is stored.

export interface SquareRow {
  id: string;
  amount: number;
  currency: string;
  card_brand: string | null;
  card_type: string | null;
  last4: string | null;
  receipt_number: string | null;
  note: string | null;
  paid_at: string;
  refunded: number;
  state: "new" | "matched" | "ignored";
  student_id: string | null;
}

interface Status {
  available: boolean;
  encryption: boolean;
  connected: boolean;
  brokenToken?: boolean;
  itemName: string;
  merchantName: string | null;
  environment: "production" | "sandbox" | null;
  hasSignatureKey: boolean;
  payOnline?: boolean;
  hookUrl: string | null;
  lastSyncedAt: string | null;
}

const DEMO_KEY = "demo_square";
const DEMO_ROWS: SquareRow[] = [
  { id: "demo-sq-1", amount: 130, currency: "CAD", card_brand: "INTERAC", card_type: "DEBIT", last4: "1667", receipt_number: "0dGw", note: null, paid_at: "2026-12-06T17:12:00.000Z", refunded: 0, state: "new", student_id: null },
  { id: "demo-sq-2", amount: 45, currency: "CAD", card_brand: "VISA", card_type: "CREDIT", last4: "4242", receipt_number: "k29P", note: "Yusuf Ahmed", paid_at: "2026-12-06T16:40:00.000Z", refunded: 0, state: "new", student_id: null },
  { id: "demo-sq-3", amount: 20, currency: "CAD", card_brand: "INTERAC", card_type: "DEBIT", last4: "8120", receipt_number: "Qm3x", note: null, paid_at: "2026-12-05T15:05:00.000Z", refunded: 0, state: "new", student_id: null },
];

export const methodOfBrand = (brand: string | null, type: string | null): PayMethod =>
  (brand ?? "").toUpperCase() === "INTERAC" || (type ?? "").toUpperCase() === "DEBIT" ? "debit" : "credit";

const net = (r: SquareRow) => Math.round((r.amount - r.refunded) * 100) / 100;
const brandName = (b: string | null) => (b ? b.charAt(0) + b.slice(1).toLowerCase().replace(/_/g, " ") : "Card");

export function SquareInbox({
  isDemo,
  fees,
  studentName,
  onDemoMatch,
  onMatched,
  onLoaded,
}: {
  isDemo: boolean;
  fees: DemoFee[];
  studentName: (id: string) => string;
  /** Sample portal: put this payment on the fee (the page records it like any other). */
  onDemoMatch: (fee: DemoFee, amount: number, method: PayMethod, reference: string, receivedOn: string) => void;
  /** Real: the payment was recorded on the server, so read the fees again. */
  onMatched: () => void;
  onLoaded: (rows: SquareRow[], connected: boolean) => void;
}) {
  const { tr } = useLanguage();
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [rows, setRows] = useState<SquareRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [matching, setMatching] = useState<SquareRow | null>(null);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [showSet, setShowSet] = useState(false);
  // The connect form.
  const [token, setToken] = useState("");
  const [item, setItem] = useState("Dugsi Payment");
  const [env, setEnv] = useState<"production" | "sandbox">("production");
  const [sigKey, setSigKey] = useState("");

  const load = useCallback(async () => {
    if (isDemo) {
      const saved = readDemoStore<SquareRow[] | null>(DEMO_KEY, null);
      const list = saved ?? DEMO_ROWS;
      setRows(list);
      setStatus({ available: true, encryption: true, connected: true, itemName: "Dugsi Payment", merchantName: "Sahaba Youth Center", environment: "production", hasSignatureKey: true, hookUrl: null, lastSyncedAt: null });
      onLoaded(list, true);
      return;
    }
    try {
      const res = await fetch("/api/square");
      if (!res.ok) throw new Error();
      const out = (await res.json()) as Status & { payments?: Array<Omit<SquareRow, "amount" | "refunded"> & { amount: number | string; refunded: number | string }> };
      const list: SquareRow[] = (out.payments ?? []).map((p) => ({ ...p, amount: Number(p.amount), refunded: Number(p.refunded) }));
      setStatus(out);
      setRows(list);
      onLoaded(list, out.connected);
    } catch {
      setStatus(null);
    }
  }, [isDemo, onLoaded]);

  useEffect(() => {
    void load();
  }, [load]);

  const call = async (what: string, run: () => Promise<Response>, okText?: string): Promise<{ ok: boolean; data: Record<string, unknown> }> => {
    setBusy(what);
    setProblem(null);
    try {
      const res = await run();
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "");
      if (okText) toast.success(okText);
      return { ok: true, data };
    } catch (e) {
      const message = e instanceof Error && e.message ? tr(e.message) : navigator.onLine ? tr("That didn't work. Please try again.") : tr("You're offline. Try again when you have signal.");
      setProblem(message);
      toast.error(message);
      return { ok: false, data: {} };
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    const r = await call("connect", () =>
      fetch("/api/square", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, environment: env, item_name: item, signature_key: sigKey || undefined }) }),
      tr("Square is connected."),
    );
    if (r.ok) {
      setToken("");
      setSigKey("");
      await load();
      await check(7);
    }
  };

  const check = async (days = 7) => {
    const r = await call("sync", () => fetch("/api/square/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ days }) }));
    if (r.ok) {
      const imported = Number(r.data.imported ?? 0);
      toast.success(imported > 0 ? tr("{count} new payment brought in.|{count} new payments brought in.", { count: imported }) : tr("Nothing new from Square."));
      await load();
    }
  };

  const saveKey = async () => {
    const r = await call("key", () => fetch("/api/square", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ signature_key: sigKey }) }), tr("Saved."));
    if (r.ok) {
      setSigKey("");
      await load();
    }
  };

  const setPayOnline = async (on: boolean) => {
    const r = await call("payOnline", () => fetch("/api/square", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pay_online: on }) }), on ? tr("Parents can now pay online.") : tr("Online payments are off."));
    if (r.ok) await load();
  };

  const disconnect = async () => {
    if (!window.confirm(tr("Disconnect Square? Payments already brought in stay, but no new ones will arrive."))) return;
    const r = await call("disconnect", () => fetch("/api/square", { method: "DELETE" }), tr("Square is disconnected."));
    if (r.ok) await load();
  };

  const setAside = async (row: SquareRow, action: "ignore" | "restore") => {
    if (isDemo) {
      const next = rows.map((r) => (r.id === row.id ? { ...r, state: action === "ignore" ? ("ignored" as const) : ("new" as const) } : r));
      setRows(next);
      writeDemoStore(DEMO_KEY, next);
      onLoaded(next, true);
      return;
    }
    const r = await call(row.id, () => fetch(`/api/square/payments/${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }));
    if (r.ok) await load();
  };

  const match = async (row: SquareRow, fee: DemoFee) => {
    if (isDemo) {
      onDemoMatch(fee, net(row), methodOfBrand(row.card_brand, row.card_type), row.receipt_number ? `Square ${row.receipt_number}` : "Square", row.paid_at.slice(0, 10));
      const next = rows.map((r) => (r.id === row.id ? { ...r, state: "matched" as const, student_id: fee.studentId } : r));
      setRows(next);
      writeDemoStore(DEMO_KEY, next);
      onLoaded(next, true);
      setMatching(null);
      toast.success(tr("Matched to {name}.", { name: studentName(fee.studentId) }));
      return;
    }
    const r = await call(row.id, () => fetch(`/api/square/payments/${row.id}/match`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fee_id: fee.id }) }));
    if (r.ok) {
      setMatching(null);
      toast.success(tr("Matched to {name}.", { name: studentName(fee.studentId) }));
      onMatched();
      await load();
    }
  };

  // The sample machine took a madrasa payment: it arrives in the list.
  const addDemoSale = (sale: DemoSale) => {
    const row: SquareRow = {
      id: `demo-sq-${Date.now()}`,
      amount: sale.amount,
      currency: "CAD",
      card_brand: sale.brand,
      card_type: sale.type,
      last4: sale.last4,
      receipt_number: sale.receipt,
      note: sale.note,
      paid_at: new Date().toISOString(),
      refunded: 0,
      state: "new",
      student_id: null,
    };
    const next = [row, ...rows];
    setRows(next);
    writeDemoStore(DEMO_KEY, next);
    onLoaded(next, true);
  };

  const open = useMemo(() => fees.filter((f) => f.amountDue - f.amountPaid > 0.004), [fees]);
  const suggestions = useMemo(() => {
    if (!matching) return [];
    const q = query.trim().toLowerCase();
    const note = (matching.note ?? "").toLowerCase();
    const amount = net(matching);
    return open
      .map((f) => {
        const name = studentName(f.studentId);
        const left = Math.round((f.amountDue - f.amountPaid) * 100) / 100;
        const hit = (q ? `${name} ${f.description}`.toLowerCase().includes(q) : true) ? 1 : 0;
        const likely = (note && name.toLowerCase().split(/\s+/).some((w) => w.length > 2 && note.includes(w)) ? 2 : 0) + (left === amount ? 1 : 0);
        return { fee: f, name, left, hit, likely };
      })
      .filter((x) => x.hit)
      .sort((a, b) => b.likely - a.likely || a.name.localeCompare(b.name))
      .slice(0, 40);
  }, [matching, open, query, studentName]);

  const when = (iso: string) => new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" });
  const cardLine = (r: SquareRow) => `${brandName(r.card_brand)}${r.last4 ? ` ••${r.last4}` : ""}`;

  if (status === null) return null;
  if (!isDemo && !status.available) {
    return (
      <SectionCard title={tr("Square card machine")}>
        <EmptyNote>{tr("The card machine connection will be available once the one-time database update has been run.")}</EmptyNote>
      </SectionCard>
    );
  }

  /* ── Not connected yet ── */
  if (!status.connected) {
    const field = "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40";
    return (
      <SectionCard title={tr("Square card machine")} note={tr("not connected")}>
        <p className="text-[13px] text-ink-muted mb-3">
          {tr("Connect your Square account and the madrasa payments taken on the card machine appear here, ready to match to a fee. Only sales of the item named below are brought in. Anything else, like donations, is never stored.")}
        </p>
        {!status.encryption && <p role="alert" className="text-[12.5px] text-status-error-text mb-2">{tr("This site can't keep a Square connection safely yet. Ask whoever runs MyDiiwaan to finish its setup.")}</p>}
        {status.brokenToken && <p role="alert" className="text-[12.5px] text-status-error-text mb-2">{tr("The saved Square token can't be read any more. Paste it again to reconnect.")}</p>}
        <details className="mb-3 rounded-xl border border-surface-border bg-surface-bg-warm px-3.5 py-2.5 text-[13px] text-ink-muted">
          <summary className="cursor-pointer font-semibold text-ink">{tr("How to get the access token")}</summary>
          <ol className="list-decimal ms-5 mt-2 space-y-1">
            <li>{tr("Go to developer.squareup.com and sign in with the Square account the card machine belongs to.")}</li>
            <li>{tr("Create an application, then open Credentials.")}</li>
            <li>{tr("Copy the Production access token and paste it below.")}</li>
          </ol>
        </details>
        <div className="space-y-3">
          <div>
            <label htmlFor="sq-token" className="block text-xs font-semibold text-ink mb-1.5">{tr("Square access token")}</label>
            <input id="sq-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} className={field} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sq-item" className="block text-xs font-semibold text-ink mb-1.5">{tr("Name of the madrasa item in Square")}</label>
              <input id="sq-item" value={item} onChange={(e) => setItem(e.target.value)} className={field} />
            </div>
            <div>
              <label htmlFor="sq-env" className="block text-xs font-semibold text-ink mb-1.5">{tr("Square account")}</label>
              <select id="sq-env" value={env} onChange={(e) => setEnv(e.target.value as "production" | "sandbox")} className={field}>
                <option value="production">{tr("Live")}</option>
                <option value="sandbox">{tr("Test")}</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="sq-sig" className="block text-xs font-semibold text-ink mb-1.5">{tr("Signature key (optional, for instant notices)")}</label>
            <input id="sq-sig" type="password" autoComplete="off" value={sigKey} onChange={(e) => setSigKey(e.target.value)} className={field} />
          </div>
          {problem && <p role="alert" className="text-[12.5px] text-status-error-text">{problem}</p>}
          <button type="button" onClick={connect} disabled={busy !== null || token.trim().length < 20 || !status.encryption} className="gradient-emerald text-white text-sm font-semibold px-4 py-2.5 rounded-xl disabled:opacity-40">
            {busy === "connect" ? tr("Connecting…") : tr("Connect Square")}
          </button>
        </div>
      </SectionCard>
    );
  }

  /* ── Connected ── */
  const fresh = rows.filter((r) => r.state === "new");
  const done = rows.filter((r) => r.state === "matched").slice(0, 8);
  const aside = rows.filter((r) => r.state === "ignored");
  return (
    <>
      <SectionCard title={tr("Square card machine")} note={status.itemName}>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <p className="text-[13px] text-ink-muted flex-1 min-w-[12rem]">
            {isDemo
              ? tr("These are sample payments. In your own portal they come from Square. Try the sample card machine below.")
              : `${status.merchantName ?? "Square"}${status.environment === "sandbox" ? ` · ${tr("Test")}` : ""} · ${status.lastSyncedAt ? tr("Checked {when}", { when: when(status.lastSyncedAt) }) : tr("Not checked yet")}`}
          </p>
          {!isDemo && (
            <button type="button" onClick={() => check(7)} disabled={busy !== null} className="text-[13px] font-semibold px-3.5 py-2 rounded-xl border border-surface-border bg-surface-card hover:bg-surface-bg-warm disabled:opacity-40">
              {busy === "sync" ? tr("Checking…") : tr("Check Square now")}
            </button>
          )}
        </div>
        {problem && <p role="alert" className="text-[12.5px] text-status-error-text mb-2">{problem}</p>}

        {fresh.length === 0 ? (
          <EmptyNote>{tr("Nothing waiting. New madrasa payments appear here.")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-surface-border -my-1">
            {fresh.map((r) => (
              <li key={r.id} className="py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-[14px] font-bold text-ink tabular-nums" dir="ltr">
                    {money(net(r))}
                    {r.refunded > 0 && <span className="ms-2 text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">{tr("{amount} refunded", { amount: money(r.refunded) })}</span>}
                  </p>
                  <p className="text-[12px] text-ink-muted [overflow-wrap:anywhere]">
                    {cardLine(r)} · {when(r.paid_at)}
                    {r.receipt_number ? ` · ${tr("Receipt no.")} ${r.receipt_number}` : ""}
                    {r.note ? ` · ${r.note}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => { setQuery(""); setMatching(r); }} disabled={busy !== null || net(r) <= 0} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-lg gradient-emerald text-white disabled:opacity-40">
                    {tr("Match to a fee")}
                  </button>
                  <button type="button" onClick={() => setAside(r, "ignore")} disabled={busy !== null} className="text-[12.5px] font-semibold px-3 py-1.5 rounded-lg border border-surface-border bg-surface-card hover:bg-surface-bg-warm disabled:opacity-40">
                    {tr("Not a madrasa fee")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {done.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold text-ink mb-1">{tr("Matched recently")}</p>
            <ul className="divide-y divide-surface-border">
              {done.map((r) => (
                <li key={r.id} className="py-2 text-[12.5px] text-ink-muted flex items-center gap-2">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{r.student_id ? studentName(r.student_id) : tr("Matched")} · {cardLine(r)} · {when(r.paid_at)}</span>
                  <span className="font-semibold text-ink tabular-nums" dir="ltr">{money(net(r))}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {aside.length > 0 && (
          <div className="mt-3">
            <button type="button" onClick={() => setShowSet((v) => !v)} aria-expanded={showSet} className="text-[12.5px] font-semibold text-ink-muted hover:text-ink underline underline-offset-2">
              {showSet ? tr("Hide set-aside payments") : tr("{count} set aside", { count: aside.length })}
            </button>
            {showSet && (
              <ul className="mt-1 divide-y divide-surface-border">
                {aside.map((r) => (
                  <li key={r.id} className="py-2 text-[12.5px] text-ink-muted flex items-center gap-2">
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{cardLine(r)} · {when(r.paid_at)} · {money(net(r))}</span>
                    <button type="button" onClick={() => setAside(r, "restore")} disabled={busy !== null} className="text-[12.5px] font-semibold underline underline-offset-2">{tr("Put back")}</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!isDemo && (
          <details className="mt-4 rounded-xl border border-surface-border bg-surface-bg-warm px-3.5 py-2.5 text-[13px] text-ink-muted">
            <summary className="cursor-pointer font-semibold text-ink">{tr("Settings")}</summary>
            <div className="mt-3 space-y-3">
              <label className="flex items-start gap-3 rounded-xl bg-surface-card border border-surface-border px-3.5 py-3 text-ink cursor-pointer">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={status.payOnline === true} disabled={busy !== null} onChange={(e) => setPayOnline(e.target.checked)} />
                <span>
                  <span className="block font-semibold text-[13.5px]">{tr("Let parents pay online")}</span>
                  <span className="block text-[12.5px] text-ink-muted">{tr("Each unpaid charge gets a Pay now button. The parent pays on Square's own secure page, and the payment goes straight onto that charge.")}</span>
                </span>
              </label>
              <p>{status.hasSignatureKey ? tr("Instant notices from Square are on.") : tr("For instant notices, add this address under Webhooks in your Square application, subscribe to payment and refund events, then paste its signature key here. Without it, use Check Square now (it also runs every morning).")}</p>
              {status.hookUrl && (
                <p className="font-mono text-[12px] text-ink [overflow-wrap:anywhere] select-all" dir="ltr">{status.hookUrl}</p>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <input aria-label={tr("Signature key")} type="password" autoComplete="off" value={sigKey} onChange={(e) => setSigKey(e.target.value)} placeholder={tr("Signature key")} className="flex-1 min-w-[10rem] bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-sm text-ink" />
                <button type="button" onClick={saveKey} disabled={busy !== null || sigKey.trim().length < 8} className="text-[13px] font-semibold px-3.5 py-2 rounded-xl border border-surface-border bg-surface-card disabled:opacity-40">{tr("Save key")}</button>
              </div>
              <button type="button" onClick={disconnect} disabled={busy !== null} className="text-[13px] font-semibold text-red-700 dark:text-red-300 hover:underline">{tr("Disconnect Square")}</button>
            </div>
          </details>
        )}
      </SectionCard>

      {isDemo && (
        <SectionCard title={tr("Try the card machine")} note={tr("sample")}>
          <p className="text-[13px] text-ink-muted mb-3">
            {tr("Pick an item, enter an amount and tap a card. A Dugsi Payment arrives in the list above. A donation stays on the machine and never reaches MyDiiwaan.")}
          </p>
          <DemoTerminal onMadrasaSale={addDemoSale} />
        </SectionCard>
      )}

      {matching && (
        <Modal title={tr("Which fee was this for?")} subtitle={`${money(net(matching))} · ${cardLine(matching)}${matching.note ? ` · ${matching.note}` : ""}`} onClose={() => setMatching(null)}>
          <div className="p-5 space-y-3">
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search a name")} aria-label={tr("Search a name")} className="w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink" />
            {problem && <p role="alert" className="text-[12.5px] text-status-error-text">{problem}</p>}
            {suggestions.length === 0 ? (
              <EmptyNote>{tr("No unpaid fee matches that.")}</EmptyNote>
            ) : (
              <ul className="divide-y divide-surface-border max-h-80 overflow-y-auto -mx-1 px-1">
                {suggestions.map((s) => (
                  <li key={s.fee.id}>
                    <button type="button" onClick={() => match(matching, s.fee)} disabled={busy !== null || net(matching) > s.left + 0.0001} className="w-full text-start py-2.5 flex items-center gap-3 hover:bg-surface-bg-warm disabled:opacity-40 px-1 rounded-lg">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">{s.name}{s.likely > 0 && <span className="ms-2 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">{tr("Likely")}</span>}</span>
                        <span className="block text-[12px] text-ink-muted [overflow-wrap:anywhere]">{s.fee.description}</span>
                      </span>
                      <span className="text-[12.5px] font-semibold tabular-nums text-ink" dir="ltr">{tr("{amount} owed", { amount: money(s.left) })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[12px] text-ink-muted">{tr("A payment can't be more than what is still owed on the fee.")}</p>
          </div>
        </Modal>
      )}
    </>
  );
}
