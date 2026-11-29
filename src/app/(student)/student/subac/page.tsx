"use client";

import { StudentPageHeader } from "@/components/student-ui";
import { SubacPractice } from "@/components/subac/SubacPractice";
import { useLanguage } from "@/components/LanguageProvider";
import { useSamplePortal } from "@/hooks/useSamplePortal";

// Subac: the qari recites an ayah, the student the next. For now only in the
// sample portal on the showcase site; a real school sees a note instead.
export default function StudentSubacPage() {
  const { tr } = useLanguage();
  const sample = useSamplePortal();
  return (
    <div className="px-4 pt-4 pb-4 space-y-4">
      <StudentPageHeader
        emoji="🎙️"
        eyebrow={tr("Practise with the qari")}
        title={tr("Subac")}
        subtitle={tr("The qari recites an ayah, you recite the next.")}
        back={{ href: "/student/learn", label: tr("Learn") }}
      />
      {sample === null ? null : sample ? (
        <SubacPractice />
      ) : (
        <p className="bg-surface-card rounded-3xl border border-surface-border p-5 text-[14px] text-ink-muted">
          {tr("Subac isn't available at your school yet.")}
        </p>
      )}
    </div>
  );
}
