import { phrase } from "@/lib/i18n/phrases";

// One line per payment that comes in on a fee. The fee itself keeps only the
// running total; this is the history behind it — when, how, how much, and the
// receipt number — so the office can hand over a receipt and check a day's
// money against the card machine's own report.

export type PayMethod = "cash" | "debit" | "credit" | "etransfer" | "cheque" | "other";
export const PAY_METHODS: PayMethod[] = ["debit", "cash", "credit", "etransfer", "cheque", "other"];

const LABELS: Record<PayMethod, string> = {
  get cash() { return phrase("Cash"); },
  get debit() { return phrase("Debit"); },
  get credit() { return phrase("Credit card"); },
  get etransfer() { return phrase("E-transfer"); },
  get cheque() { return phrase("Cheque"); },
  get other() { return phrase("Other"); },
};
export const methodLabel = (m: PayMethod | string): string => (m in LABELS ? LABELS[m as PayMethod] : String(m));

/** Methods that go through the card machine, so they're checked against its report. */
export const isMachineMethod = (m: PayMethod | string) => m === "debit" || m === "credit";

/** What was typed as a reference only makes sense for these. */
export const methodTakesReference = (m: PayMethod | string) => m !== "cash";

export interface FeePayment {
  id: string;
  receiptNo: number | null;
  feeId: string;
  studentId: string;
  /** Negative for a payment taken back. */
  amount: number;
  method: PayMethod;
  /** YYYY-MM-DD */
  receivedOn: string;
  reference: string | null;
  note: string | null;
  createdAt: string;
}

export const DEMO_FEE_PAYMENTS_KEY = "demo_fee_payments";

export const FEE_PAYMENT_COLUMNS = "id, receipt_no, fee_id, student_id, amount, method, received_on, reference, note, created_at";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function paymentFromRow(r: any): FeePayment {
  return {
    id: r.id,
    receiptNo: r.receipt_no === null || r.receipt_no === undefined ? null : Number(r.receipt_no),
    feeId: r.fee_id,
    studentId: r.student_id,
    amount: Number(r.amount),
    method: (r.method ?? "other") as PayMethod,
    receivedOn: r.received_on,
    reference: r.reference ?? null,
    note: r.note ?? null,
    createdAt: r.created_at ?? "",
  };
}

/** True when the error is just "the payments table isn't there yet". */
export function ledgerMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /fee_payments/.test(error.message ?? "") && /(does not exist|schema cache|not find)/i.test(error.message ?? "");
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
export const fmt = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface ReceiptInput {
  schoolName: string;
  receiptNo: number | null;
  date: string;
  student: string;
  description: string;
  amount: number;
  method: string;
  reference?: string | null;
  /** What's still owed on the fee. */
  balance: number;
  labels: {
    title: string;
    receiptNo: string;
    date: string;
    student: string;
    forWhat: string;
    method: string;
    reference: string;
    amount: string;
    balance: string;
    thanks: string;
    print: string;
  };
}

/** Opens a receipt ready to print or save as a PDF. Returns false if the browser blocked the window. */
/** Opens a page in a new window, ready to print. False if the browser blocked the window. */
export function openDocument(html: string): boolean {
  const w = window.open("", "_blank", "width=720,height=900");
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  return true;
}

export function printReceipt(r: ReceiptInput): boolean {
  const row = (k: string, v: string) => `<tr><td class="k">${esc(k)}</td><td class="v">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html dir="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.labels.title)}${r.receiptNo ? " " + r.receiptNo : ""}</title>
<style>
  *{box-sizing:border-box}body{font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1b1b1b;margin:0;padding:28px;max-width:480px;margin-inline:auto}
  h1{font-size:20px;margin:0 0 2px}.sub{color:#666;font-size:13px;margin:0 0 18px}
  .box{border:1.5px solid #222;border-radius:10px;padding:16px 18px}
  table{width:100%;border-collapse:collapse}td{padding:7px 0;border-bottom:1px solid #e5e5e5;font-size:14px;vertical-align:top}
  tr:last-child td{border-bottom:0}.k{color:#666;width:42%}.v{font-weight:600;text-align:end}
  .amt td{font-size:20px;font-weight:800;padding-top:12px;border-top:2px solid #222}
  .thanks{text-align:center;color:#555;font-size:13px;margin-top:18px}
  button{display:block;margin:22px auto 0;padding:11px 22px;font-size:15px;font-weight:600;border-radius:10px;border:0;background:#0f6b4f;color:#fff}
  @media print{button{display:none}body{padding:0}}
</style></head><body>
<h1>${esc(r.schoolName)}</h1><p class="sub">${esc(r.labels.title)}${r.receiptNo ? " · " + esc(r.labels.receiptNo) + " " + r.receiptNo : ""}</p>
<div class="box"><table>
${row(r.labels.date, r.date)}${row(r.labels.student, r.student)}${row(r.labels.forWhat, r.description)}${row(r.labels.method, r.method)}${r.reference ? row(r.labels.reference, r.reference) : ""}
<tr class="amt"><td class="k">${esc(r.labels.amount)}</td><td class="v">${r.amount < 0 ? "−" : ""}${esc(fmt(r.amount))}</td></tr>
${row(r.labels.balance, fmt(r.balance))}
</table></div>
<p class="thanks">${esc(r.labels.thanks)}</p>
<button onclick="window.print()">${esc(r.labels.print)}</button>
</body></html>`;
  return openDocument(html);
}

type Tr = (key: string) => string;

export function receiptLabels(tr: Tr): ReceiptInput["labels"] {
  return {
    title: tr("Payment receipt"),
    receiptNo: tr("Receipt no."),
    date: tr("Date"),
    student: tr("Student"),
    forWhat: tr("For"),
    method: tr("Paid by"),
    reference: tr("Reference"),
    amount: tr("Amount received"),
    balance: tr("Still owed on this fee"),
    thanks: tr("Thank you. Jazakum Allahu khayran."),
    print: tr("Print or save as PDF"),
  };
}

/** Opens one payment's receipt. Returns false if the browser blocked the window. */
export function openReceipt(a: { tr: Tr; schoolName: string; payment: FeePayment; student: string; description: string; balance: number }): boolean {
  return printReceipt({
    schoolName: a.schoolName,
    receiptNo: a.payment.receiptNo,
    date: a.payment.receivedOn,
    student: a.student,
    description: a.description,
    amount: a.payment.amount,
    method: methodLabel(a.payment.method),
    reference: a.payment.reference,
    balance: Math.max(0, Math.round(a.balance * 100) / 100),
    labels: receiptLabels(a.tr),
  });
}
