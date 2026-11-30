"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import { EmptyNote, LoadingNote, SectionCard, SegmentedSwitch } from "@/components/portal-ui";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import type { Exam, ExamPeriod } from "@/lib/exams";
import { printReportCards, standing, summary, type CardStudent, type Counts } from "@/lib/examPrint";
import { ExamPill, ExamWhen } from "@/components/exams/ExamParts";

interface ParentData {
  enabled: boolean;
  today: string;
  school: string;
  periods: ExamPeriod[];
  children: CardStudent[];
  exams: Exam[];
  attendance: Record<string, Record<string, Counts>>;
  needs_update?: boolean;
}

/** A parent's exams page: what's booked for each child, and their released results and report cards. */
export function ParentExams() {
  const { tr } = useLanguage();
  const { mode, api } = useOpsApi("parent");
  const [data, setData] = useState<ParentData | null>(null);
  const [error, setError] = useState("");
  const [child, setChild] = useState<string>("");

  useEffect(() => {
    if (mode === "loading") return;
    callOps<ParentData>(api, "/api/exams")
      .then((d) => {
        setData(d);
        setChild((c) => c || d.children[0]?.id || "");
      })
      .catch((e) => setError(tr((e as Error).message)));
  }, [mode, api, tr]);

  if (!data) {
    return (
      <div className="max-w-3xl mx-auto space-y-4 pb-10">
        <PortalHero eyebrow={tr("Exams")} title={tr("Exams and report cards")} />
        {error ? <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p> : <LoadingNote rows={3} />}
      </div>
    );
  }
  const kid = data.children.find((c) => c.id === child) ?? data.children[0];
  const mine = data.exams.filter((e) => e.student_id === kid?.id);
  const coming = mine
    .filter((e) => e.exam_date && e.exam_date >= data.today && !e.released_at)
    .sort((a, b) => a.exam_date!.localeCompare(b.exam_date!) || (a.exam_time ?? "").localeCompare(b.exam_time ?? ""));
  const periods = data.periods.filter((p) => mine.some((e) => e.period_id === p.id));

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-10">
      <PortalHero eyebrow={tr("Exams")} title={tr("Exams and report cards")} meta={kid ? [kid.name, ...(kid.halaqa ? [kid.halaqa] : [])] : []} />
      {error && <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p>}
      <SegmentedSwitch label={tr("Child")} value={kid?.id ?? ""} onChange={setChild} options={data.children.map((c) => ({ value: c.id, label: c.name }))} />
      {!kid ? (
        <EmptyNote>{tr("No children are linked to your account yet.")}</EmptyNote>
      ) : (
        <>
          <SectionCard title={tr("Coming up")}>
            {coming.length === 0 ? (
              <EmptyNote>{tr("No exams booked for {name} right now.", { name: kid.name })}</EmptyNote>
            ) : (
              <ul className="divide-y divide-surface-border">
                {coming.map((e) => (
                  <li key={e.id} className="py-2.5 text-[14px]">
                    <p className="font-semibold text-ink">
                      {tr("Juz {n}", { n: e.juz })}
                      {e.makeup_of && <span className="font-normal text-ink-muted"> · {tr("make-up")}</span>}
                    </p>
                    <p className="text-[13px] text-ink-body">
                      <ExamWhen exam={e} />
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          {periods.length === 0 ? (
            <SectionCard title={tr("Results")}>
              <EmptyNote>{tr("No exams yet.")}</EmptyNote>
            </SectionCard>
          ) : (
            periods.map((p) => {
              const these = mine.filter((e) => e.period_id === p.id);
              const out = these.filter((e) => e.released_at);
              const sum = summary(out, p.pass_mark);
              return (
                <SectionCard key={p.id} title={p.name} note={out.length ? tr("Average {n}/100", { n: sum.average ?? "—" }) : undefined}>
                  <ul className="divide-y divide-surface-border">
                    {standing(these).map((r) => (
                      <li key={r.first.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="flex-1 min-w-[9rem] text-[14px]">
                          <span className="font-semibold text-ink">{tr("Juz {n}", { n: r.last.juz })}</span>
                          {r.tries.length > 1 && <span className="text-ink-muted"> · {tr("make-up")}</span>}
                          <span className="block text-[12px] text-ink-muted">
                            <ExamWhen exam={r.last} />
                          </span>
                          {r.last.released_at && r.last.comment && <span className="block text-[13px] text-ink-muted italic">“{r.last.comment}”</span>}
                        </span>
                        {r.last.released_at ? (
                          <ExamPill exam={r.last} passMark={p.pass_mark} />
                        ) : r.last.exam_date ? (
                          <span className="text-[12px] font-semibold text-ink-muted">{r.last.exam_date < data.today ? tr("Awaiting result") : tr("Booked")}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {out.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        printReportCards(data.school, p, [kid], out, data.attendance[p.id], tr) ||
                        setError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."))
                      }
                      className="btn btn-secondary text-[13px] mt-3"
                    >
                      {tr("Report card")}
                    </button>
                  )}
                </SectionCard>
              );
            })
          )}
        </>
      )}
    </div>
  );
}
