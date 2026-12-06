import "server-only";

import type { AdminWho } from "@/lib/adminFor";
import { loadSchoolSettings, type Db } from "@/lib/attendanceServer";
import { childIds } from "@/lib/juzTestsServer";
import { recordFeePayment } from "@/lib/recordFeePayment";
import { audit } from "@/lib/audit";
import { decryptField, encryptField, fieldContext, isEncryptionConfigured } from "@/lib/planCrypto";
import { UNREADABLE } from "@/lib/yearlyPlan";
import {
  DEFAULT_ITEM,
  SquareError,
  createPaymentLink,
  listLocations,
  listPayments,
  madrasaSaleFrom,
  methodOfCard,
  saleOf,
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
  locationId: string | null;
  currency: string | null;
  /** Whether the office has switched the parents' Pay now button on. */
  payOnline: boolean;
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
  location_id?: string | null;
  currency?: string | null;
  pay_online?: boolean | null;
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
    locationId: r.location_id ?? null,
    currency: r.currency ?? null,
    payOnline: r.pay_online === true,
  };
}

const COLUMNS = "*";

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
  input: { token: string; signatureKey?: string | null; env: SquareEnv; itemName: string; merchantName: string | null; locationId?: string | null; currency?: string | null },
): Promise<void> {
  const row: Record<string, unknown> = {
    school_id: who.school_id,
    token_enc: encryptField(input.token, ctx(who.school_id, "token_enc")),
    environment: input.env,
    item_name: input.itemName,
    merchant_name: input.merchantName,
    connected_by: who.id,
    // Before the update that adds them, these columns aren't there; the first
    // read (a payment link) fills them in.
    ...(input.locationId !== undefined ? { location_id: input.locationId } : {}),
    ...(input.currency !== undefined ? { currency: input.currency } : {}),
  };
  if (input.signatureKey !== undefined) {
    row.signature_key_enc = input.signatureKey ? encryptField(input.signatureKey, ctx(who.school_id, "signature_key_enc")) : null;
  }
  const { data: existing } = await admin.from("square_connections").select("school_id").eq("school_id", who.school_id).maybeSingle();
  const write = (r: Record<string, unknown>) => (existing ? admin.from("square_connections").update(r).eq("school_id", who.school_id) : admin.from("square_connections").insert(r));
  let { error } = await write(row);
  // A database that hasn't had the online-payments update yet has nowhere for the
  // location and currency: the connection is saved without them.
  if (error && ["42703", "PGRST204"].includes((error as { code?: string }).code ?? "") && /location_id|currency/.test(error.message)) {
    const { location_id: _l, currency: _c, ...plain } = row;
    void _l;
    void _c;
    ({ error } = await write(plain));
  }
  if (error) throw error;
}

/** Only the signature key (or item name) changes; the token stays. */
export async function updateConnectionOptions(admin: Db, who: AdminWho, input: { signatureKey?: string | null; itemName?: string; payOnline?: boolean }): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (input.payOnline !== undefined) patch.pay_online = input.payOnline;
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

/** The parent's payment link this order was made for, if it was one of ours. */
async function findLink(admin: Db, schoolId: string, orderId: string | null | undefined) {
  if (!orderId) return null;
  const { data } = await admin.from("square_pay_links").select("id, fee_id, student_id, parent_id, status").eq("school_id", schoolId).eq("order_id", orderId).maybeSingle();
  return (data as { id: string; fee_id: string; student_id: string; parent_id: string | null; status: string } | null) ?? null;
}

/** The date of this moment on the school's own clock, as YYYY-MM-DD. */
async function schoolDay(admin: Db, schoolId: string, iso: string): Promise<string> {
  const settings = await loadSchoolSettings(admin, schoolId);
  return new Intl.DateTimeFormat("en-CA", { timeZone: settings.timeZone }).format(new Date(iso));
}

/**
 * A payment made through a link a parent opened: it goes straight onto the fee
 * the link was made for. If it can't (the fee was paid another way meanwhile and
 * is now covered), it waits in the office's list with the reason instead, so a
 * parent's money is never lost track of.
 */
async function storeLinkPayment(admin: Db, conn: Connection, payment: SquarePayment, link: NonNullable<Awaited<ReturnType<typeof findLink>>>): Promise<Ingested> {
  const sale = saleOf(payment);
  if (!sale) return "skipped";
  const { data: existing } = await admin.from("square_payments").select("id, refunded").eq("school_id", conn.schoolId).eq("square_payment_id", sale.square_payment_id).maybeSingle();
  if (existing) {
    if (Number(existing.refunded) !== sale.refunded) {
      await admin.from("square_payments").update({ refunded: sale.refunded }).eq("id", existing.id);
      return "updated";
    }
    return "skipped";
  }
  // Claimed first, so two notices for one payment can't both record it.
  const { data: inserted, error } = await admin
    .from("square_payments")
    .insert({ school_id: conn.schoolId, ...sale, state: "matched", student_id: link.student_id })
    .select("id")
    .maybeSingle();
  if (error && (error as { code?: string }).code === "23505") return "skipped";
  if (error) throw error;
  const rowId = (inserted as { id?: string } | null)?.id;

  let parentName: string | null = null;
  if (link.parent_id) {
    const { data: p } = await admin.from("profiles").select("full_name").eq("id", link.parent_id).maybeSingle();
    parentName = (p?.full_name as string | undefined) ?? null;
  }
  const net = Math.round((sale.amount - sale.refunded) * 100) / 100;
  const result = await recordFeePayment(admin, { id: link.parent_id, full_name: parentName, school_id: conn.schoolId }, link.fee_id, {
    amount: net,
    method: methodOfCard(sale.card_brand, sale.card_type),
    receivedOn: await schoolDay(admin, conn.schoolId, sale.paid_at),
    reference: sale.receipt_number ? `Square ${sale.receipt_number}` : "Square",
    note: "Paid online by a parent",
  }, { admin }).catch((e) => ({ ok: false as const, status: 500, error: e instanceof Error ? e.message : "Couldn't record it." }));

  if (result.ok) {
    await admin.from("square_payments").update({ fee_payment_id: result.payment?.id ?? null, student_id: result.studentId }).eq("id", rowId ?? "");
  } else {
    await admin
      .from("square_payments")
      .update({ state: "new", note: `Paid online by a parent, but it couldn't go on the fee: ${result.error}`.slice(0, 300) })
      .eq("id", rowId ?? "");
  }
  await admin.from("square_pay_links").update({ status: "paid" }).eq("id", link.id);
  return "imported";
}

/** Stores this payment if it was a madrasa sale; if already stored, refreshes what a refund can change. */
async function store(admin: Db, conn: Connection, payment: SquarePayment, order: SquareOrder | null): Promise<Ingested> {
  if (payment.status !== "COMPLETED") return "skipped";
  const link = await findLink(admin, conn.schoolId, payment.order_id);
  if (link) return storeLinkPayment(admin, conn, payment, link);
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


/* ── Parents paying online ── */

export type PayLinkResult = { ok: true; url: string } | { ok: false; status: number; error: string };

/**
 * A payment link for one fee, for a parent of that fee's child. The amount can
 * be any part of what is still owed. A link just made for the same fee and
 * amount is given again rather than making another.
 */
export async function createPayLink(
  admin: Db,
  args: { schoolId: string; parent: { id: string; name: string | null; email: string | null }; feeId: string; amount: number | null },
  fetchImpl?: Fetch,
): Promise<PayLinkResult> {
  const conn = await loadConnection(admin, args.schoolId);
  if (!conn || !conn.payOnline) return { ok: false, status: 409, error: "Online payments aren't switched on for this school." };

  const { data: fee } = await admin.from("fees").select("id, school_id, student_id, description, amount_due, amount_paid").eq("id", args.feeId).maybeSingle();
  if (!fee || fee.school_id !== args.schoolId) return { ok: false, status: 404, error: "That charge isn't there any more." };
  if (!(await childIds(admin, args.parent.id)).has(fee.student_id as string)) return { ok: false, status: 403, error: "That charge isn't for one of your children." };

  const remaining = Math.round((Number(fee.amount_due) - Number(fee.amount_paid)) * 100) / 100;
  if (remaining <= 0) return { ok: false, status: 409, error: "That charge is already paid." };
  const amount = Math.round((args.amount ?? remaining) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 1) return { ok: false, status: 400, error: "The smallest online payment is $1.00." };
  if (amount > remaining + 0.0001) return { ok: false, status: 400, error: `That's more than the ${`$${remaining.toFixed(2)}`} still owed.` };

  const since = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data: recent } = await admin
    .from("square_pay_links")
    .select("url, amount")
    .eq("fee_id", args.feeId)
    .eq("parent_id", args.parent.id)
    .eq("status", "open")
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  const again = ((recent ?? []) as Array<{ url: string | null; amount: number | string }>).find((r) => r.url && Number(r.amount) === amount);
  if (again?.url) return { ok: true, url: again.url };

  try {
    let locationId = conn.locationId;
    let currency = conn.currency;
    if (!locationId || !currency) {
      const places = await listLocations(conn.creds, fetchImpl);
      if (places.length === 0) return { ok: false, status: 502, error: "That Square account has no locations." };
      locationId = places[0].id;
      currency = places[0].currency ?? "CAD";
      await admin.from("square_connections").update({ location_id: locationId, currency }).eq("school_id", args.schoolId);
    }
    const { data: student } = await admin.from("students").select("full_name").eq("id", fee.student_id).maybeSingle();
    const link = await createPaymentLink(
      conn.creds,
      {
        idempotencyKey: crypto.randomUUID(),
        locationId,
        itemName: conn.itemName,
        note: `${fee.description}${student?.full_name ? ` · ${student.full_name}` : ""}`.slice(0, 200),
        amountCents: Math.round(amount * 100),
        currency: currency ?? "CAD",
        referenceId: args.feeId,
        redirectUrl: `${SITE_URL}/parent/payments?paid=1`,
        buyerEmail: args.parent.email,
      },
      fetchImpl,
    );
    await admin.from("square_pay_links").insert({
      school_id: args.schoolId,
      fee_id: args.feeId,
      student_id: fee.student_id,
      parent_id: args.parent.id,
      amount,
      square_link_id: link.id,
      order_id: link.orderId,
      url: link.url,
    });
    return { ok: true, url: link.url };
  } catch (error) {
    console.error("Couldn't make a payment link:", error);
    return { ok: false, status: 502, error: error instanceof SquareError ? error.message : "Couldn't reach Square. Please try again." };
  }
}

/**
 * Looks at this parent's payment links from the last few days and brings in
 * any that were paid, so their balance is right the moment they come back,
 * without waiting for Square's notice.
 */
export async function refreshPayLinks(admin: Db, schoolId: string, parentId: string, fetchImpl?: Fetch): Promise<{ paid: number }> {
  const conn = await loadConnection(admin, schoolId);
  if (!conn) return { paid: 0 };
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const { data } = await admin.from("square_pay_links").select("order_id").eq("school_id", schoolId).eq("parent_id", parentId).eq("status", "open").gte("created_at", since);
  let paid = 0;
  for (const row of (data ?? []) as Array<{ order_id: string | null }>) {
    if (!row.order_id) continue;
    try {
      const order = await retrieveOrder(conn.creds, row.order_id, fetchImpl);
      for (const t of order?.tenders ?? []) {
        if (t.payment_id && (await ingestPaymentById(admin, conn, t.payment_id, fetchImpl)) === "imported") paid++;
      }
    } catch (error) {
      console.error("Couldn't refresh a payment link:", error);
    }
  }
  return { paid };
}

/** Whether this school's parents can pay online. Read by the server for any member; the pages only learn yes or no. */
export async function payOnlineEnabled(admin: Db, schoolId: string): Promise<boolean> {
  const conn = await loadConnection(admin, schoolId);
  return Boolean(conn?.payOnline);
}
