import type { DemoFee } from "@/data/demo";
import { balanceFor } from "@/lib/balances";
import { monthLabel, monthOf, todayIso } from "@/lib/finance";
import { esc, fmt, methodLabel, openDocument, type FeePayment } from "@/lib/feePayments";

// A family's statement: every child's charges and the payments made on them,
// what was owed before this month, this month's fee, what has been paid and
// what remains. One page to print or save, for the office to hand over and
// for a parent to keep.

type Tr = (key: string, vars?: Record<string, string | number>) => string;

export interface StatementFee {
  description: string;
  dueDate: string;
  amountDue: number;
  amountPaid: number;
  payments: FeePayment[];
  /** Paid before individual payments were listed. */
  earlier: number;
}

export interface StatementChild {
  name: string;
  fees: StatementFee[];
}

export interface Statement {
  month: string;
  children: StatementChild[];
  old: number;
  monthBilled: number;
  monthPaid: number;
  remaining: number;
  billed: number;
  paid: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function buildStatement(
  fees: DemoFee[],
  payments: FeePayment[],
  kids: Array<{ id: string; name: string }>,
  month: string = monthOf(todayIso()),
): Statement {
  const ids = new Set(kids.map((k) => k.id));
  const mine = fees.filter((f) => ids.has(f.studentId));
  const b = balanceFor(mine, month);
  return {
    month,
    children: kids.map((k) => ({
      name: k.name,
      fees: mine
        .filter((f) => f.studentId === k.id)
        .sort((a, c) => a.dueDate.localeCompare(c.dueDate))
        .map((f) => {
          const lines = payments.filter((p) => p.feeId === f.id).sort((a, c) => a.receivedOn.localeCompare(c.receivedOn));
          return {
            description: f.description,
            dueDate: f.dueDate,
            amountDue: f.amountDue,
            amountPaid: f.amountPaid,
            payments: lines,
            earlier: Math.max(0, cents(f.amountPaid - lines.reduce((t, p) => t + p.amount, 0))),
          };
        }),
    })),
    old: b.old,
    monthBilled: b.monthBilled,
    monthPaid: b.monthPaid,
    remaining: b.outstanding,
    billed: cents(mine.reduce((t, f) => t + f.amountDue, 0)),
    paid: cents(mine.reduce((t, f) => t + f.amountPaid, 0)),
  };
}

/** Opens the statement ready to print or save as a PDF. False if the browser blocked the window. */
export function printStatement(a: { tr: Tr; schoolName: string; family: string; statement: Statement; ledgerOn?: boolean }): boolean {
  const { tr, statement: st } = a;
  const ledgerOn = a.ledgerOn !== false;
  const sum = (k: string, v: string, strong = false) => `<tr${strong ? ' class="strong"' : ""}><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`;
  const kids = st.children
    .map((c) => {
      const rows = c.fees
        .map((f) => {
          const left = cents(Math.max(0, f.amountDue - f.amountPaid));
          const lines = ledgerOn
            ? f.payments
                .map(
                  (p) =>
                    `<tr class="pay"><td colspan="3">${esc(p.receivedOn)} · ${esc(p.amount < 0 ? tr("Taken back") : methodLabel(p.method))}${p.reference ? " · " + esc(p.reference) : ""}${p.receiptNo ? " · " + esc(tr("Receipt no.")) + " " + p.receiptNo : ""}</td><td class="r">${p.amount < 0 ? "−" : ""}${esc(fmt(p.amount))}</td><td></td></tr>`,
                )
                .join("") +
              (f.earlier > 0.004 ? `<tr class="pay"><td colspan="3">${esc(tr("{amount} paid earlier, before payments were listed here.", { amount: fmt(f.earlier) }))}</td><td class="r"></td><td></td></tr>` : "")
            : "";
          return `<tr><td>${esc(f.description)}</td><td>${esc(f.dueDate)}</td><td class="r">${esc(fmt(f.amountDue))}</td><td class="r">${esc(fmt(f.amountPaid))}</td><td class="r${left > 0 ? " owe" : ""}">${esc(fmt(left))}</td></tr>${lines}`;
        })
        .join("");
      return `<h2>${esc(c.name)}</h2><table class="grid"><tr><th>${esc(tr("Charge"))}</th><th>${esc(tr("Due"))}</th><th class="r">${esc(tr("Amount"))}</th><th class="r">${esc(tr("Paid"))}</th><th class="r">${esc(tr("Still owed"))}</th></tr>${rows || `<tr><td colspan="5" class="muted">${esc(tr("Nothing billed yet."))}</td></tr>`}</table>`;
    })
    .join("");

  const html = `<!doctype html><html dir="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(tr("Family statement"))}</title>
<style>
*{box-sizing:border-box}body{font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1b1b1b;margin:0;padding:26px;max-width:760px;margin-inline:auto;font-size:14px}
h1{font-size:21px;margin:0 0 2px}.sub{color:#555;margin:0 0 16px}h2{font-size:15px;margin:20px 0 6px;color:#0f2a56}
table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;text-align:start;vertical-align:top}.r{text-align:end;white-space:nowrap}
.sum{border:1.5px solid #222;margin:6px 0 4px}.sum td{border-bottom:1px solid #e5e5e5;padding:7px 12px}.sum tr:last-child td{border-bottom:0}.sum .strong td{font-weight:800;font-size:16px}
.grid th{background:#eef1f7;font-size:12px;border:1px solid #d6dbe6}.grid td{border:1px solid #e1e5ee}.grid .pay td{font-size:12px;color:#555;background:#fafbfd}
.owe{color:#b3261e;font-weight:700}.muted{color:#777}.thanks{text-align:center;color:#555;font-size:13px;margin-top:22px}
button{display:block;margin:22px auto 0;padding:11px 22px;font-size:15px;font-weight:600;border-radius:10px;border:0;background:#0f6b4f;color:#fff}
@media print{button{display:none}body{padding:0}}
</style></head><body>
<h1>${esc(a.schoolName)}</h1>
<p class="sub">${esc(tr("Family statement"))} · ${esc(a.family)} · ${esc(tr("As of {date}", { date: todayIso() }))}</p>
<h2 style="margin-top:6px">${esc(tr("For {month}", { month: monthLabel(st.month) }))}</h2>
<table class="sum">
${sum(tr("Outstanding balance"), fmt(st.old))}
${sum(tr("Current month fee"), fmt(st.monthBilled))}
${sum(tr("Amount paid"), fmt(st.monthPaid))}
${sum(tr("Remaining balance"), fmt(st.remaining), true)}
</table>
${kids}
<p class="thanks">${esc(tr("All charges: {billed} billed, {paid} paid.", { billed: fmt(st.billed), paid: fmt(st.paid) }))}<br>${esc(tr("Thank you. Jazakum Allahu khayran."))}</p>
<button onclick="window.print()">${esc(tr("Print or save as PDF"))}</button>
</body></html>`;
  return openDocument(html);
}
