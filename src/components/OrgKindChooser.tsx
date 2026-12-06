"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { plainWords, type OrgKind } from "@/lib/i18n/vocabulary";

/**
 * School or youth center. Each option is written in its own words, whichever
 * is chosen: a youth center's screens say Members, but this choice still says
 * Students beside School.
 */
export function OrgKindChooser({ value, onChange, disabled }: { value: OrgKind; onChange: (kind: OrgKind) => void; disabled?: boolean }) {
  const { tr } = useLanguage();
  const options: Array<{ kind: OrgKind; title: string; detail: string }> = plainWords(() => [
    { kind: "school", title: tr("School"), detail: tr("Students, teachers and tuition.") },
    { kind: "youth_center", title: tr("Youth center"), detail: tr("Members, staff and program fees.") },
  ]);
  return (
    <div role="radiogroup" aria-label={plainWords(() => tr("Organization type"))} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      {options.map((o) => {
        const on = value === o.kind;
        return (
          <button
            key={o.kind}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.kind)}
            className={`text-start rounded-2xl border px-4 py-3 transition disabled:opacity-60 ${
              on ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 ring-1 ring-emerald-600/40" : "border-surface-border bg-surface-card hover:bg-surface-bg-warm"
            }`}
          >
            <span className="block text-[14px] font-semibold text-ink">{o.title}</span>
            <span className="block text-[12.5px] text-ink-muted mt-0.5">{o.detail}</span>
          </button>
        );
      })}
    </div>
  );
}
