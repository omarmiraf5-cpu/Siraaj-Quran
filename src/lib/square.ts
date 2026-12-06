import "server-only";

import { createHmac, timingSafeEqual } from "crypto";

// Talking to Square: reading a school's card payments so the ones for the
// madrasa (the saved item "Dugsi Payment" by default) can be matched to fees.
// Read-only: MyDiiwaan never charges a card or moves money, and anything the
// machine takes that isn't that item (donations) is dropped here, before
// anything is stored.

export const SQUARE_VERSION = "2024-12-18";
export type SquareEnv = "production" | "sandbox";
export const DEFAULT_ITEM = "Dugsi Payment";

const BASE: Record<SquareEnv, string> = {
  production: "https://connect.squareup.com",
  sandbox: "https://connect.squareupsandbox.com",
};

export interface SquareCreds {
  token: string;
  env: SquareEnv;
}

type Fetch = typeof fetch;

export class SquareError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(creds: SquareCreds, path: string, init: RequestInit = {}, fetchImpl: Fetch = fetch): Promise<T> {
  const response = await fetchImpl(`${BASE[creds.env]}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${creds.token}`,
      "Square-Version": SQUARE_VERSION,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let body: { errors?: Array<{ detail?: string; code?: string }> } & T;
  try {
    body = JSON.parse(text);
  } catch {
    throw new SquareError(`Square sent back something unexpected (${response.status}).`, response.status);
  }
  if (!response.ok) {
    const first = body.errors?.[0];
    const reason = response.status === 401 ? "Square didn't accept that access token." : (first?.detail ?? first?.code ?? `Square refused the request (${response.status}).`);
    throw new SquareError(reason, response.status);
  }
  return body;
}

/* ── What Square sends ── */

export interface SquarePayment {
  id: string;
  created_at: string;
  status?: string;
  order_id?: string;
  location_id?: string;
  note?: string;
  receipt_number?: string;
  receipt_url?: string;
  amount_money?: { amount?: number; currency?: string };
  total_money?: { amount?: number; currency?: string };
  refunded_money?: { amount?: number };
  card_details?: { card?: { card_brand?: string; card_type?: string; last_4?: string } };
}

export interface SquareOrder {
  id: string;
  line_items?: Array<{ name?: string }>;
  /** How the order was paid: each tender names its payment. */
  tenders?: Array<{ payment_id?: string }>;
}

/** One sale of the madrasa item, as MyDiiwaan keeps it. */
export interface MadrasaSale {
  square_payment_id: string;
  order_id: string | null;
  /** Dollars. */
  amount: number;
  currency: string;
  card_brand: string | null;
  card_type: string | null;
  last4: string | null;
  receipt_number: string | null;
  receipt_url: string | null;
  note: string | null;
  paid_at: string;
  /** Dollars. */
  refunded: number;
}

/** Whether one of the order's items is the madrasa item. Case and spacing don't matter. */
export function hasItem(order: SquareOrder | null | undefined, wanted: string): boolean {
  const want = wanted.trim().toLowerCase();
  if (!want) return false;
  return (order?.line_items ?? []).some((i) => (i.name ?? "").trim().toLowerCase() === want);
}

const dollars = (cents: number | undefined) => Math.round(Number(cents ?? 0)) / 100;

/** The sale, if this finished payment was for the madrasa item; otherwise null (a donation, an unfinished payment...). */
export function madrasaSaleFrom(payment: SquarePayment, order: SquareOrder | null | undefined, itemName: string): MadrasaSale | null {
  if (!hasItem(order, itemName)) return null;
  return saleOf(payment);
}

/** Any finished payment, as MyDiiwaan keeps it (a payment made through a link MyDiiwaan created needs no item check). */
export function saleOf(payment: SquarePayment): MadrasaSale | null {
  if (payment.status !== "COMPLETED") return null;
  const card = payment.card_details?.card;
  const money = payment.total_money ?? payment.amount_money;
  return {
    square_payment_id: payment.id,
    order_id: payment.order_id ?? null,
    amount: dollars(money?.amount),
    currency: money?.currency ?? "CAD",
    card_brand: card?.card_brand ?? null,
    card_type: card?.card_type ?? null,
    last4: card?.last_4 ?? null,
    receipt_number: payment.receipt_number ?? null,
    receipt_url: payment.receipt_url ?? null,
    note: payment.note?.trim() ? payment.note.trim().slice(0, 300) : null,
    paid_at: payment.created_at,
    refunded: dollars(payment.refunded_money?.amount),
  };
}

/** Interac and other debit cards are debit payments; the rest are credit. */
export const methodOfCard = (brand: string | null, type: string | null): "debit" | "credit" =>
  (brand ?? "").toUpperCase() === "INTERAC" || (type ?? "").toUpperCase() === "DEBIT" ? "debit" : "credit";

/* ── Calls ── */

export async function listLocations(creds: SquareCreds, fetchImpl?: Fetch): Promise<Array<{ id: string; name?: string; currency?: string }>> {
  const r = await call<{ locations?: Array<{ id: string; name?: string; business_name?: string; currency?: string; status?: string }> }>(creds, "/v2/locations", {}, fetchImpl);
  return (r.locations ?? [])
    .filter((l) => !l.status || l.status === "ACTIVE")
    .map((l) => ({ id: l.id, name: l.business_name ?? l.name, currency: l.currency }));
}

/** A link a parent opens to pay one amount on Square's own secure page. The order carries the fee's id so the payment can be found again. */
export async function createPaymentLink(
  creds: SquareCreds,
  args: { idempotencyKey: string; locationId: string; itemName: string; note: string; amountCents: number; currency: string; referenceId: string; redirectUrl: string; buyerEmail?: string | null },
  fetchImpl?: Fetch,
): Promise<{ id: string; orderId: string | null; url: string }> {
  const r = await call<{ payment_link?: { id: string; order_id?: string; url?: string; long_url?: string } }>(
    creds,
    "/v2/online-checkout/payment-links",
    {
      method: "POST",
      body: JSON.stringify({
        idempotency_key: args.idempotencyKey,
        order: {
          location_id: args.locationId,
          reference_id: args.referenceId,
          line_items: [
            {
              name: args.itemName,
              quantity: "1",
              note: args.note,
              base_price_money: { amount: args.amountCents, currency: args.currency },
            },
          ],
        },
        checkout_options: { redirect_url: args.redirectUrl, ask_for_shipping_address: false },
        ...(args.buyerEmail ? { pre_populated_data: { buyer_email: args.buyerEmail } } : {}),
      }),
    },
    fetchImpl,
  );
  const link = r.payment_link;
  const url = link?.url ?? link?.long_url;
  if (!link || !url) throw new SquareError("Square didn't give back a payment link.", 502);
  return { id: link.id, orderId: link.order_id ?? null, url };
}

export async function retrievePayment(creds: SquareCreds, id: string, fetchImpl?: Fetch): Promise<SquarePayment | null> {
  const r = await call<{ payment?: SquarePayment }>(creds, `/v2/payments/${encodeURIComponent(id)}`, {}, fetchImpl);
  return r.payment ?? null;
}

export async function retrieveOrder(creds: SquareCreds, id: string, fetchImpl?: Fetch): Promise<SquareOrder | null> {
  const r = await call<{ order?: SquareOrder }>(creds, `/v2/orders/${encodeURIComponent(id)}`, {}, fetchImpl);
  return r.order ?? null;
}

/** Orders by id, a place at a time (up to 100 each call). */
export async function retrieveOrders(creds: SquareCreds, locationId: string, ids: string[], fetchImpl?: Fetch): Promise<Map<string, SquareOrder>> {
  const out = new Map<string, SquareOrder>();
  for (let i = 0; i < ids.length; i += 100) {
    const r = await call<{ orders?: SquareOrder[] }>(
      creds,
      "/v2/orders/batch-retrieve",
      { method: "POST", body: JSON.stringify({ location_id: locationId, order_ids: ids.slice(i, i + 100) }) },
      fetchImpl,
    );
    for (const o of r.orders ?? []) out.set(o.id, o);
  }
  return out;
}

/** Payments taken since `since` (an ISO time), newest first, across all pages. */
export async function listPayments(creds: SquareCreds, since: string, fetchImpl?: Fetch): Promise<SquarePayment[]> {
  const out: SquarePayment[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ begin_time: since, sort_order: "DESC", limit: "100" });
    if (cursor) q.set("cursor", cursor);
    const r = await call<{ payments?: SquarePayment[]; cursor?: string }>(creds, `/v2/payments?${q}`, {}, fetchImpl);
    out.push(...(r.payments ?? []));
    cursor = r.cursor;
    if (!cursor) break;
  }
  return out;
}

/* ── Webhooks ── */

/**
 * Whether a webhook really came from Square: its signature is the HMAC-SHA256,
 * under the subscription's signature key, of the notification address plus the
 * exact body it sent.
 */
export function signatureMatches(args: { signatureKey: string; notificationUrl: string; body: string; header: string | null }): boolean {
  if (!args.header || !args.signatureKey) return false;
  const expected = createHmac("sha256", args.signatureKey).update(args.notificationUrl + args.body).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(args.header);
  return a.length === b.length && timingSafeEqual(a, b);
}
