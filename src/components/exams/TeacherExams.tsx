"use client";

import { useEffect, useState } from "react";
import { formatDay } from "@/data/demo";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import { EmptyNote, LoadingNote, SectionCard, SegmentedSwitch } from "@/components/portal-ui";
import { printReportCards } from "@/lib/examPrint";
import { JuzChooser, MarkRow, PeriodPicker, useStaffExams } from "@/components/exams/ExamParts";

type Tab = "choose" | "examine" | "results";

/** A teacher's exams page: the Juz for their students, the exams they examine, and their students' results. */
export function TeacherExams() {
  const { tr, language } = useLanguage();
  const x = useStaffExams("teacher");
  const { data, error, act } = x;
  const [tab, setTab] = useState<Tab>("choose");
  const [busy, setBusy] = useState(false);
  const [printError, setPrintError] = useState("");

  useEffect(() => {
    if (tab === "results") x.wantCards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  // Straight to marking on a day with exams to mark.
  useEffect(() => {
    if (data && data.exams.some((e) => e.examiner_id === data.me && e.exam_date === data.today && e.score === null && !e.absent && !e.cancelled_at)) setTab("examine");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.period?.id]);

  if (!data) {
    return (
      <div className="max-w-4xl mx-auto space-y-4 pb-10">
        <PortalHero eyebrow={tr("Exams")} title={tr("Quarterly exams")} />
        {error ? <p className="text-[13px] text-red-700 dark:text-red-300">{error}</p> : <LoadingNote rows={4} />}
      </div>
    );
  }
  const period = data.period;
  const pm = period?.pass_mark ?? 70;
  const live = data.exams.filter((e) => !e.cancelled_at);
  const mineToMark = live
    .filter((e) => e.examiner_id === data.me)
    .sort((a, b) => (a.exam_date ?? "9").localeCompare(b.exam_date ?? "9") || (a.exam_time ?? "").localeCompare(b.exam_time ?? ""));
  const taught = new Set(data.students.map((s) => s.id));
  const myStudents = live.filter((e) => taught.has(e.student_id)).sort((a, b) => a.student_name.localeCompare(b.student_name) || a.juz - b.juz);

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-10">
      <PortalHero
        eyebrow={tr("Exams")}
        title={tr("Quarterly exams")}
        meta={period ? [period.name, `${formatDay(period.starts_on, language)} – ${formatDay(period.ends_on, language)}`] : []}
        stats={
          period
            ? [
                { value: myStudents.length, label: tr("My students' exams") },
                { value: mineToMark.filter((e) => e.score === null && !e.absent).length, label: tr("To mark") },
              ]
            : undefined
        }
      />
      {(error || printError) && <p className="text-[13px] text-red-700 dark:text-red-300">{error || printError}</p>}
      {!data.enabled ? (
        <EmptyNote>{tr("The office hasn't switched on quarterly exams yet.")}</EmptyNote>
      ) : !period ? (
        <EmptyNote>{tr("The office hasn't opened an exam period yet.")}</EmptyNote>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <PeriodPicker periods={data.periods} value={period.id} onChange={x.choosePeriod} />
          </div>
          <SegmentedSwitch
            label={tr("Exams")}
            value={tab}
            onChange={setTab}
            options={[
              { value: "choose", label: tr("Choose the Juz") },
              { value: "examine", label: tr("To examine ({count})", { count: mineToMark.filter((e) => e.score === null && !e.absent).length }) },
              { value: "results", label: tr("My students") },
            ]}
          />
          {tab === "choose" && (
            <SectionCard title={tr("The Juz each student sits")} note={tr("The office books the date, time and examiner")}>
              <JuzChooser
                students={data.students}
                exams={data.exams}
                passMark={pm}
                busy={busy}
                limit={data.limit_to_passed === true}
                passed={data.passed}
                canRemove={(e) => !e.exam_date && e.score === null && !e.absent}
                onAdd={async (picks, override) => {
                  setBusy(true);
                  await act({ action: "choose", period_id: period.id, picks, override });
                  setBusy(false);
                }}
                onRemove={async (e) => {
                  if (!window.confirm(tr("Take Juz {n} off for {name}?", { n: e.juz, name: e.student_name }))) return;
                  setBusy(true);
                  await act({ action: "cancel", id: e.id });
                  setBusy(false);
                }}
              />
            </SectionCard>
          )}
          {tab === "examine" && (
            <SectionCard title={tr("Exams you examine")} note={tr("Out of 100")}>
              {mineToMark.length === 0 ? (
                <EmptyNote>{tr("The office hasn't booked you to examine anyone this period.")}</EmptyNote>
              ) : (
                <ul className="divide-y divide-surface-border">
                  {mineToMark.map((e) => (
                    <MarkRow key={e.id} exam={e} all={data.exams} passMark={pm} canMark={!e.released_at} canMakeup={false} canCancel={false} act={act} api={x.api} />
                  ))}
                </ul>
              )}
            </SectionCard>
          )}
          {tab === "results" && (
            <SectionCard title={tr("My students' exams")}>
              {myStudents.length === 0 ? (
                <EmptyNote>{tr("No Juz chosen for your students yet.")}</EmptyNote>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!data.attendance}
                    onClick={() =>
                      printReportCards(data.school, period, data.students, myStudents, data.attendance, tr) ||
                      setPrintError(tr("Your browser blocked the new window. Allow pop-ups for this site, then try again."))
                    }
                    className="btn btn-secondary text-[13px] mb-2"
                  >
                    {data.attendance ? tr("Print report cards") : tr("Loading…")}
                  </button>
                  <ul className="divide-y divide-surface-border">
                    {myStudents.map((e) => (
                      <MarkRow
                        key={e.id}
                        exam={e}
                        all={data.exams}
                        passMark={pm}
                        canMark={e.examiner_id === data.me && !e.released_at}
                        canMakeup
                        canCancel={!e.exam_date}
                        act={act}
                        api={x.api}
                      />
                    ))}
                  </ul>
                </>
              )}
            </SectionCard>
          )}
        </>
      )}
    </div>
  );
}
