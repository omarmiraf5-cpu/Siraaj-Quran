import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminFor } from "@/lib/adminFor";
import { audit } from "@/lib/audit";
import { DEFAULT_ITEM, listLocations, SquareError, type SquareEnv } from "@/lib/square";
import { encryptionReady, hookUrl, loadConnection, removeConnection, saveConnection, updateConnectionOptions } from "@/lib/squareServer";
import type { Db } from "@/lib/attendanceServer";

// The office's Square connection: what's connected and the madrasa payments
// waiting to be matched (GET), connecting or changing it (PUT), and
// disconnecting (DELETE). Admins only. The token is checked with Square before
// it's kept, and it's never sent back.

const COLUMNS = "id, square_payment_id, amount, currency, card_brand, card_type, last4, receipt_number, receipt_url, note, paid_at, refunded, state, student_id";

export async function GET() {
  try {
    const found = await adminFor("Only an admin can see the Square connection.");
    if ("error" in found) return found.error;
    const admin = createAdminClient() as unknown as Db;
    const { data: row, error } = await admin.from("square_connections").select("school_id").eq("school_id", found.who.school_id).maybeSingle();
    // The update that creates the tables hasn't been run.
    if (error && ["42P01", "PGRST205"].includes((error as { code?: string }).code ?? "")) {
      return NextResponse.json({ available: false, encryption: encryptionReady() });
    }
    const conn = row ? await loadConnection(admin, found.who.school_id) : null;
    const supabase = (await createClient()) as unknown as Db;
    const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
    const { data: payments } = conn
      ? await supabase.from("square_payments").select(COLUMNS).gte("paid_at", since).order("paid_at", { ascending: false }).limit(200)
      : { data: [] };
    return NextResponse.json({
      available: true,
      encryption: encryptionReady(),
      connected: Boolean(conn),
      brokenToken: Boolean(row) && !conn,
      itemName: conn?.itemName ?? DEFAULT_ITEM,
      merchantName: conn?.merchantName ?? null,
      environment: conn?.creds.env ?? null,
      hasSignatureKey: Boolean(conn?.signatureKey),
      payOnline: Boolean(conn?.payOnline),
      hookUrl: conn ? hookUrl(conn.hookId) : null,
      lastSyncedAt: conn?.lastSyncedAt ?? null,
      payments: payments ?? [],
    });
  } catch (error) {
    console.error("Error reading the Square connection:", error);
    return NextResponse.json({ error: "Couldn't read the Square connection. Please try again." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const found = await adminFor("Only an admin can connect Square.");
    if ("error" in found) return found.error;
    const { who } = found;
    if (!encryptionReady()) {
      return NextResponse.json({ error: "This site can't keep a Square connection safely yet. Ask whoever runs MyDiiwaan to finish its setup." }, { status: 503 });
    }
    const body = await req.json().catch(() => ({}));
    const admin = createAdminClient() as unknown as Db;
    const existing = await loadConnection(admin, who.school_id);

    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const signatureKey = typeof body?.signature_key === "string" ? body.signature_key.trim() : undefined;
    const itemName = typeof body?.item_name === "string" && body.item_name.trim() ? body.item_name.trim().slice(0, 120) : undefined;
    const env: SquareEnv = body?.environment === "sandbox" ? "sandbox" : "production";
    const payOnline = typeof body?.pay_online === "boolean" ? body.pay_online : undefined;

    if (!token) {
      // No new token: only the options of an existing connection change.
      if (!existing) return NextResponse.json({ error: "Paste your Square access token to connect." }, { status: 400 });
      await updateConnectionOptions(admin, who, { signatureKey: signatureKey === "" ? null : signatureKey, itemName, payOnline });
      if (payOnline !== undefined) await audit(admin, who, "square.changed", null, `Parents paying online: ${payOnline ? "on" : "off"}`);
      await audit(admin, who, "square.changed", null, "Square settings changed");
      return NextResponse.json({ ok: true });
    }
    if (token.length < 20) return NextResponse.json({ error: "That doesn't look like a Square access token." }, { status: 400 });

    let merchantName: string | null = null;
    let locationId: string | null = null;
    let currency: string | null = null;
    try {
      const places = await listLocations({ token, env });
      if (places.length === 0) return NextResponse.json({ error: "That Square account has no locations." }, { status: 400 });
      merchantName = places[0].name ?? null;
      locationId = places[0].id;
      currency = places[0].currency ?? null;
    } catch (error) {
      const message = error instanceof SquareError ? error.message : "Couldn't reach Square. Please try again.";
      return NextResponse.json({ error: message }, { status: 400 });
    }
    await saveConnection(admin, who, {
      token,
      env,
      itemName: itemName ?? existing?.itemName ?? DEFAULT_ITEM,
      merchantName,
      locationId,
      currency,
      ...(signatureKey !== undefined ? { signatureKey: signatureKey || null } : {}),
    });
    await audit(admin, who, "square.connected", null, `Square connected${merchantName ? ` (${merchantName})` : ""}`);
    return NextResponse.json({ ok: true, merchantName });
  } catch (error) {
    console.error("Error connecting Square:", error);
    return NextResponse.json({ error: "Couldn't save the Square connection. Please try again." }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const found = await adminFor("Only an admin can disconnect Square.");
    if ("error" in found) return found.error;
    await removeConnection(createAdminClient() as unknown as Db, found.who);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error disconnecting Square:", error);
    return NextResponse.json({ error: "Couldn't disconnect Square. Please try again." }, { status: 500 });
  }
}
