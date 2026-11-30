"use client";

import { esc, printDocument } from "@/lib/exportFiles";
import { printedCode } from "@/lib/parentCodes";
import { SITE_URL } from "@/lib/site";

export interface CardParent {
  name: string;
  code: string;
  pin: string;
  children: string[];
}

/** Printed login cards for parents with no email, one under another, for the office to cut out and hand over. */
export function printParentCards(school: string, parents: CardParent[], tr: (s: string, v?: Record<string, string | number>) => string): boolean {
  const host = SITE_URL.replace(/^https?:\/\//, "");
  const card = (p: CardParent) => `
      <div class="box" style="break-inside: avoid; margin-bottom: 8mm;">
        <div class="school">${esc(school)}</div>
        <h2 style="margin-top:1mm">${esc(tr("Your parent login"))}</h2>
        <p style="margin:0 0 3mm">${esc(p.name)}${p.children.length ? ` · ${esc(p.children.join(", "))}` : ""}</p>
        <table style="width:auto;margin:0 0 3mm">
          <tr><td class="muted">${esc(tr("Family code"))}</td><td class="big" style="letter-spacing:2px">${esc(printedCode(p.code))}</td></tr>
          <tr><td class="muted">${esc(tr("PIN"))}</td><td class="big" style="letter-spacing:4px">${esc(p.pin)}</td></tr>
        </table>
        <ol style="margin:0;padding-inline-start:5mm;font-size:10.5pt;line-height:1.5">
          <li>${esc(tr("Open {site}/login on your phone.", { site: host }))}</li>
          <li>${esc(tr("Choose Parent, then “No email? Sign in with your family code”."))}</li>
          <li>${esc(tr("Type the family code and the PIN."))}</li>
        </ol>
        <p class="muted" style="margin:3mm 0 0;font-size:9pt">${esc(tr("Keep this card safe. Lost it? Ask the school office for a new PIN."))}</p>
      </div>`;
  return printDocument(tr("Parent login cards"), parents.map(card).join(""), { printLabel: tr("Print / Save as PDF"), closeLabel: tr("Close") });
}
