"use client";

/**
 * Files the office takes away: an Excel workbook, and a page laid out for
 * printing or saving as a PDF. Both are made in the browser from what the
 * page already has.
 */

export type Cell = string | number | null;
export interface Sheet {
  name: string;
  columns: string[];
  rows: Cell[][];
  /** Column widths, in characters. */
  widths?: number[];
}

/** An .xlsx with a sheet for each table: bold header row, frozen, filterable. Excel is loaded only when asked for. */
export async function downloadWorkbook(fileName: string, sheets: Sheet[]): Promise<void> {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  book.creator = "MyDiiwaan";
  book.created = new Date();
  for (const s of sheets) {
    const ws = book.addWorksheet(s.name.slice(0, 31).replace(/[\\/?*[\]:]/g, " "), { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = s.columns.map((header, i) => ({ header, width: s.widths?.[i] ?? Math.max(10, Math.min(40, header.length + 4)) }));
    for (const r of s.rows) ws.addRow(r.map((c) => (c === null ? "" : c)));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE9EEF6" } };
    if (s.rows.length > 0) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } };
  }
  const buffer = await book.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const esc = (s: string | number | null | undefined) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const PRINT_CSS = `
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, "Noto Naskh Arabic", "Amiri", Arial, sans-serif; color: #1f2430; margin: 0; font-size: 11pt; }
  h1 { font-family: Georgia, "Times New Roman", serif; color: #0e2347; font-size: 20pt; margin: 0 0 2mm; }
  h2 { font-family: Georgia, "Times New Roman", serif; color: #0e2347; font-size: 13pt; margin: 6mm 0 2mm; }
  .sub { color: #6b6f7a; font-size: 10pt; margin: 0 0 5mm; }
  .school { color: #a8853c; font-size: 9pt; letter-spacing: 1.5px; text-transform: uppercase; font-weight: 700; margin-bottom: 1mm; }
  table { width: 100%; border-collapse: collapse; margin-top: 2mm; }
  th, td { border-bottom: 0.3mm solid #d9dde5; padding: 1.6mm 2mm; text-align: start; vertical-align: top; font-size: 9.5pt; }
  th { background: #eef2f8; color: #0e2347; font-weight: 700; }
  td.n, th.n { text-align: end; font-variant-numeric: tabular-nums; }
  tr { break-inside: avoid; }
  .page { break-after: page; }
  .page:last-child { break-after: auto; }
  .box { border: 0.4mm solid #d9dde5; border-radius: 3mm; padding: 4mm 5mm; margin-top: 4mm; }
  .big { font-size: 24pt; font-weight: 700; color: #0e2347; }
  .muted { color: #6b6f7a; }
  .pass { color: #1f7a3d; font-weight: 700; }
  .fail { color: #b42318; font-weight: 700; }
  .foot { margin-top: 8mm; color: #8a8d96; font-size: 8.5pt; }
  .toolbar { position: sticky; top: 0; background: #0e2347; color: #fff; padding: 10px 14px; display: flex; gap: 10px; align-items: center; justify-content: space-between; font-size: 14px; }
  .toolbar button { background: #d9bd74; color: #0e2347; border: 0; border-radius: 8px; font-weight: 700; padding: 8px 14px; font-size: 14px; }
  .sheet { padding: 6mm; }
  @media print { .toolbar { display: none; } .sheet { padding: 0; } }
  @media screen { .page { border-bottom: 0.6mm dashed #c9ced8; padding-bottom: 8mm; margin-bottom: 8mm; } .page:last-child { border-bottom: 0; } }
`;

/** A window opened at the tap, to be filled once what it shows has loaded. */
export type PrintWindow = Window;

/**
 * Opens an empty window now, while the tap still counts, for a page that
 * needs loading first: Safari and Chrome on an iPad block a window opened
 * after waiting on the network. Returns null when blocked.
 */
export function openPrintWindow(waitLabel = "Preparing…"): PrintWindow | null {
  const w = window.open("", "_blank");
  if (!w) return null;
  w.document.write(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><p style="font:15px -apple-system,Segoe UI,Arial,sans-serif;color:#6b6f7a;padding:24px">${esc(waitLabel)}</p>`);
  return w;
}

/**
 * Opens a page of its own with `html` laid out for A4, and the print
 * dialog, where "Save as PDF" (on an iPad, Share › Save to Files) makes
 * the PDF. Must be called from a tap, or the browser blocks the window,
 * unless `into` is a window opened at the tap with openPrintWindow.
 */
export function printDocument(
  title: string,
  html: string,
  opts: { dir?: "ltr" | "rtl"; printLabel?: string; closeLabel?: string; into?: PrintWindow | null } = {}
): boolean {
  const w = opts.into && !opts.into.closed ? opts.into : window.open("", "_blank");
  if (!w) return false;
  const dir = opts.dir ?? (document.documentElement.dir === "rtl" ? "rtl" : "ltr");
  w.document.open();
  w.document.write(`<!doctype html><html lang="${esc(document.documentElement.lang || "en")}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${PRINT_CSS}</style></head><body>
<div class="toolbar"><span>${esc(title)}</span><span><button onclick="window.print()">${esc(opts.printLabel ?? "Print / Save as PDF")}</button> <button onclick="window.close()">${esc(opts.closeLabel ?? "Close")}</button></span></div>
<div class="sheet">${html}</div>
<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 350); });</script>
</body></html>`);
  w.document.close();
  return true;
}

/** "MyDiiwaan · printed 3 March 2026" for the foot of a page. */
export const printedOn = () => `MyDiiwaan · ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
