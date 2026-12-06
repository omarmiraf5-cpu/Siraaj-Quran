import "server-only";

import type { AdminWho } from "@/lib/adminFor";
import type { Db } from "@/lib/attendanceServer";
import { audit } from "@/lib/audit";
import { decryptField, encryptField, fieldContext, isEncryptionConfigured } from "@/lib/planCrypto";
import { UNREADABLE } from "@/lib/yearlyPlan";
import {
  DEFAULT_ITEM,
  listPayments,
  madrasaSaleFrom,
  retrieveOrder,
  retrieveOrders,
  retrievePayment,
  signatureMatches,
  type SquareCreds,
  type SquareEnv,
  type SquareOrder,
  type SquarePayment,
} from "@/lib/square";
import { SITE_URL } from "@/lib/site";

// A school's Square connection and the madrasa sales brought in through it.
// The access token and the webhook signature key are sealed with the
// server's key before they're stored, and only the server ever reads them
// back; the pages never see either.

type Fetch = typeof fetch;

export interface Connection {
  schoolId: string;
  hookId: string;
  creds: SquareCreds;
  signatureKey: string | null;
  itemName: string;
  merchantName: string | null;
  connectedAt: string | null;
  lastSyncedAt: string | null;
}

export const hookUrl = (hookId: string) => `${SITE_URL}/api/square/webhook/${hookId}`;
export const encryptionReady = () => isEncryptionConfigured();

const ctx = (schoolId: string, column: string) => fieldContext("square_connections", schoolId, column);

type Row = {
  school_id: string;
  hook_id: string;
  token_enc: string;
  signature_key_enc: string | null;
  environment: SquareEnv;
  item_name: string;
  merchant_name: string | null;
  connected_at: string | null;
  last_synced_at: string | null;
};

function fromRow(r: Row): Connection | null {
  const token = decryptField(r.token_enc, ctx(r.school_id, "token_enc"));
  if (!token || token === UNREADABLE) return null;
  const key = r.signature_key_enc ? decryptField(r.signature_key_enc, ctx(r.school_id, "signature_key_enc")) : null;
  return {
    schoolId: r.school_id,
    hookId: r.hook_id,
    creds: { token, env: r.environment },
    signatureKey: key && key !== UNREADABLE ? key : null,
    itemName: r.item_name || DEFAULT_ITEM,
    merchantName: r.merchant_name,
    connectedAt: r.connected_at,
    lastSyncedAt: r.last_synced_at,
  };
}

const COLUMNS = "school_id, hook_id, token_enc, signature_key_enc, environment, item_name, merchant_name, connected_at, last_synced_at";

export async function loadConnection(admin: Db, schoolId: string): Promise<Connection | null> {
  const { data, error } = await admin.from("square_connections").select(COLUMNS).eq("school_id", schoolId).maybeSingle();
  if (error || !data) return null;
  return fromRow(data as Row);
}

export async function loadConnectionByHook(admin: Db, hookId: string): Promise<Connection | null> {
  const { data, error } = await admin.from("square_connections").select(COLUMNS).eq("hook_id", hookId).maybeSingle();
  if (error || !data) return null;
  return fromRow(data as Row);
}

/** Saves a connection (or updates the one there), sealing the secrets. */
export async function saveConnection(
  admin: Db,
  who: AdminWho,
  input: { token: string; signatureKey?: string | null; env: SquareEnv; itemName: string; merchantName: string | null },
): Promise<void> {
  const row: Record<string, unknown> = {
    school_id: who.school_id,
    token_enc: encryptField(input.token, ctx(who.school_id, "token_enc")),
    environment: input.env,
    item_name: input.itemName,
    merchant_name: input.merchantName,
    connected_by: who.id,
  };
  if (input.signatureKey !== undefined) {
    row.signature_key_enc = input.signatureKey ? encryptField(input.signatureKey, ctx(who.school_id, "signature_key_enc")) : null;
  }
  const { data: existing } = await admin.from("square_connections").select("school_id").eq("school_id", who.school_id).maybeSingle();
  const { error } = existing
    ? await admin.from("square_connections").update(row).eq("school_id", who.school_id)
    : await admin.from("square_connections").insert(row);
  if (error) throw error;
}

/** Only the signature key (or item name) changes; the token stays. */
export async function updateConnectionOptions(admin: Db, who: AdminWho, input: { signatureKey?: string | null; itemName?: string }): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.signatureKey !== undefined) {
    patch.signature_key_enc = input.signatureKey ? encryptField(input.signatureKey, ctx(who.school_id, "signature_key_enc")) : null;
  }
  if (input.itemName !== undefined) patch.item_name = input.itemName;
  if (Object.keys(patch).length === 0) return;
  const { error } = await admin.from("square_connections").update(patch).eq("school_id", who.school_id);
  if (error) throw error;
}

export async function removeConnection(admin: Db, who: AdminWho): Promise<void> {
  const { error } = await admin.from("square_connections").delete().eq("school_id", who.school_id);
  if (error) throw error;
  await audit(admin, who, "square.disconnected", null, "Square disconnected");
}

/* ── Bringing sales in ── */

export type Ingested = "imported" | "updated" | "skipped";

/** Stores this payment if it was a madrasa sale; if already stored, refreshes what a refund can change. */
async function store(admin: Db, conn: Connection, payment: SquarePayment, order: SquareOrder | null): Promise<Ingested> {
  const sale = madrasaSaleFrom(payment, order, conn.itemName);
  if (!sale) return "skipped";
  const { data: existing } = await admin
    .from("square_payments")
    .select("id, refunded")
    .eq("school_id", conn.schoolId)
    .eq("square_payment_id", sale.square_payment_id)
    .maybeSingle();
  if (existing) {
    if (Number(existing.refunded) !== sale.refunded) {
      await admin.from("square_payments").update({ refunded: sale.refunded }).eq("id", existing.id);
      return "updated";
    }
    return "skipped";
  }
  const { error } = await admin.from("square_payments").insert({ school_id: conn.schoolId, ...sale });
  // Two notices for one payment can arrive together: the second finds it there.
  if (error && (error as { code?: string }).code === "23505") return "skipped";
  if (error) throw error;
  return "imported";
}

/** One payment, fetched fresh from Square (what a webhook asks for). */
export async function ingestPaymentById(admin: Db, conn: Connection, paymentId: string, fetchImpl?: Fetch): Promise<Ingested> {
  const payment = await retrievePayment(conn.creds, paymentId, fetchImpl);
  if (!payment || payment.status !== "COMPLETED") return "skipped";
  const order = payment.order_id ? await retrieveOrder(conn.creds, payment.order_id, fetchImpl) : null;
  return store(admin, conn, payment, order);
}

export interface SyncResult {
  seen: number;
  imported: number;
  updated: number;
  skipped: number;
}

/** Everything Square took in the last few days, keeping only the madrasa sales. */
export async function syncConnection(admin: Db, conn: Connection, days: number, fetchImpl?: Fetch): Promise<SyncResult> {
  const since = new Date(Date.now() - Math.max(1, Math.min(days, 31)) * 86_400_000).toISOString();
  const payments = (await listPayments(conn.creds, since, fetchImpl)).filter((p) => p.status === "COMPLETED");
  // The orders in batches, a place at a time, rather than one call a payment.
  const orders = new Map<string, SquareOrder>();
  const byPlace = new Map<string, string[]>();
  for (const p of payments) {
    if (!p.order_id || !p.location_id) continue;
    byPlace.set(p.location_id, [...(byPlace.get(p.location_id) ?? []), p.order_id]);
  }
  for (const [place, ids] of byPlace) {
    for (const [id, o] of await retrieveOrders(conn.creds, place, [...new Set(ids)], fetchImpl)) orders.set(id, o);
  }
  const result: SyncResult = { seen: payments.length, imported: 0, updated: 0, skipped: 0 };
  for (const p of payments) {
    const outcome = await store(admin, conn, p, p.order_id ? (orders.get(p.order_id) ?? null) : null);
    result[outcome]++;
  }
  await admin.from("square_connections").update({ last_synced_at: new Date().toISOString() }).eq("school_id", conn.schoolId);
  return result;
}

/** The morning safety net: any connection's last few days, in case a notice was missed. */
export async function syncAllConnections(admin: Db, days = 3): Promise<{ schools: number; imported: number; failed: number }> {
  const { data } = await admin.from("square_connections").select("school_id");
  const out = { schools: 0, imported: 0, failed: 0 };
  for (const r of (data ?? []) as Array<{ school_id: string }>) {
    const conn = await loadConnection(admin, r.school_id);
    if (!conn) {
      out.failed++;
      continue;
    }
    try {
      out.imported += (await syncConnection(admin, conn, days)).imported;
      out.schools++;
    } catch (error) {
      console.error("Square sync failed for a school:", error);
      out.failed++;
    }
  }
  return out;
}

/* ── Webhooks ── */

export interface WebhookOutcome {
  status: number;
  body: { ok?: boolean; error?: string; result?: Ingested };
}

/**
 * A notice from Square. Only one signed with this school's own signature key
 * is believed, against the address it was registered with.
 */
export async function handleWebhook(
  admin: Db,
  args: { hookId: string; rawBody: string; signature: string | null; urls: string[]; fetchImpl?: Fetch },
): Promise<WebhookOutcome> {
  const conn = await loadConnectionByHook(admin, args.hookId);
  if (!conn) return { status: 404, body: { error: "Unknown connection." } };
  if (!conn.signatureKey) return { status: 403, body: { error: "Notices from Square aren't switched on for this school." } };
  const signed = args.urls.some((url) => signatureMatches({ signatureKey: conn.signatureKey!, notificationUrl: url, body: args.rawBody, header: args.signature }));
  if (!signed) return { status: 403, body: { error: "That didn't come from Square." } };

  let event: { type?: string; data?: { object?: { payment?: { id?: string }; refund?: { payment_id?: string } } } };
  try {
    event = JSON.parse(args.rawBody);
  } catch {
    return { status: 400, body: { error: "Unreadable notice." } };
  }
  const type = event.type ?? "";
  const paymentId = type.startsWith("payment.") ? event.data?.object?.payment?.id : type.startsWith("refund.") ? event.data?.object?.refund?.payment_id : undefined;
  if (!paymentId) return { status: 200, body: { ok: true, result: "skipped" } };
  const result = await ingestPaymentById(admin, conn, paymentId, args.fetchImpl);
  return { status: 200, body: { ok: true, result } };
}
