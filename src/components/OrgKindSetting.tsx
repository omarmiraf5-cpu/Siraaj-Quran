"use client";

import { useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { OrgKindChooser } from "@/components/OrgKindChooser";
import type { OrgKind } from "@/lib/i18n/vocabulary";

/** For the office: whether this is a school or a youth center, which decides the words the screens use. */
export function OrgKindSetting({ demo }: { demo: boolean }) {
  const { tr, orgKind, setOrgKind } = useLanguage();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const choose = async (kind: OrgKind) => {
    if (kind === orgKind || busy) return;
    if (demo) {
      setOrgKind(kind);
      toast.success(tr("Saved. (This is the sample portal, so it only changes on this device.)"));
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/school-settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ org_kind: kind }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "");
      setOrgKind(kind);
      toast.success(tr("Saved."));
    } catch (e) {
      toast.error(e instanceof Error && e.message ? tr(e.message) : tr("Couldn't save that. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card-quiet p-5 space-y-3">
      <div>
        <p className="eyebrow">{tr("Organization type")}</p>
        <p className="text-[13px] text-ink-muted mt-1">{tr("This decides the words used on every screen.")}</p>
      </div>
      <OrgKindChooser value={orgKind} onChange={choose} disabled={busy} />
    </section>
  );
}
