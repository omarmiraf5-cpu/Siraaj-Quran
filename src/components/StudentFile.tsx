"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatDay, summariseAttendance, type DemoStudent } from "@/data/demo";
import { getSurahById } from "@/data/mushaf-index";
import { useLanguage } from "@/components/LanguageProvider";
import { PortalHero } from "@/components/PortalHero";
import {
  AttendanceLegend,
  AttendanceStrip,
  EmptyNote,
  LoadingNote,
  ProgressBar,
  RatingPill,
  SectionCard,
  SegmentedSwitch,
  StatTile,
  TeacherNote,
} from "@/components/portal-ui";
import { AchievementsCard } from "@/components/AchievementsCard";
import { ChildQaidahCard } from "@/components/QaidahLessonCard";
import { JuzChildCard } from "@/components/juz-tests/JuzChildCard";
import { ParentClassWork } from "@/components/class-work-ui";
import ParentQuranProgressPage from "@/app/(parent)/parent/quran-progress/page";
import ParentYearlyPlanPage from "@/app/(parent)/parent/yearly-plan/page";
import { StudentFocusProvider } from "@/hooks/studentFocus";
import { demoSchoolRoster, useStudentRecord, type PortalMode } from "@/hooks/usePortalRoster";
import { useQaidahLessons } from "@/hooks/useQaidahLessons";
import { useQaidahRecordings } from "@/hooks/useQaidahRecordings";
import { createClient } from "@/lib/supabase/client";
import { sessionUser } from "@/lib/supabase/sessionUser";
import { autoStars } from "@/lib/progress";
import { ASSIGNMENT_STATUS_KEY } from "@/lib/i18n/translations";

type Tab = "overview" | "quran" | "plan" | "classwork";
const TABS: Tab[] = ["overview", "quran", "plan", "classwork"];

/**
 * One student's whole file, for the office: attendance, their Qur'an work
 * and every session their teacher graded, their yearly plan and its
 * milestones, Islamic & Arabic class work, the Qa'idah, Juz tests, and
 * stars and badges. Read-only: the same views their parent has, for any
 * student at the school.
 */
export function StudentFile({ studentId }: { studentId: string }) {
  const { tr } = useLanguage();
  const [mode, setMode] = useState<PortalMode>("loading");
  const [student, setStudent] = useState<DemoStudent | null>(null);
  const [teacher, setTeacher] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === "undefined") return "overview";
    const asked = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    return asked && TABS.includes(asked) ? asked : "overview";
  });

  useEffect(() => {
    let live = true;
    (async () => {
      const supabase = createClient();
      const user = await sessionUser(supabase);
      if (!user) {
        const s = demoSchoolRoster().find((x) => x.id === studentId) ?? null;
        if (!live) return;
        setStudent(s);
        setMissing(!s);
        setMode("demo");
        return;
      }
      const [{ data: row }, { data: enrol }] = await Promise.all([
        supabase.from("students").select("id, full_name").eq("id", studentId).maybeSingle(),
        supabase.from("class_enrollments").select("classes(name, teacher_id)").eq("student_id", studentId),
      ]);
      if (!live) return;
      if (!row) {
        setMissing(true);
        setMode("real");
        return;
      }
      const halaqas = ((enrol ?? []) as unknown as Array<{ classes: { name: string; teacher_id: string | null } | null }>)
        .map((e) => e.classes)
        .filter((c): c is { name: string; teacher_id: string | null } => Boolean(c));
      setStudent({ id: row.id as string, name: row.full_name as string, halaqa: halaqas.map((h) => h.name).join(" · ") });
      const lead = halaqas.find((h) => h.teacher_id)?.teacher_id;
      if (lead) {
        const { data: p } = await supabase.from("profiles").select("full_name").eq("id", lead).maybeSingle();
        if (live) setTeacher((p?.full_name as string) ?? null);
      }
      setMode("real");
    })().catch(() => live && setMissing(true));
    return () => {
      live = false;
    };
  }, [studentId]);

  const choose = (next: Tab) => {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "overview") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      // The tab still changes; only the address doesn't remember it.
    }
  };

  const focus = useMemo(() => (student && mode !== "loading" ? { student, mode } : null), [student, mode]);

  if (!focus) {
    return (
      <div className="max-w-6xl mx-auto space-y-4 pb-10">
        <BackLink />
        <PortalHero eyebrow={tr("Student file")} title={missing ? tr("Student not found") : "…"} />
        {missing ? <EmptyNote>{tr("This student isn't at your school, or was removed.")}</EmptyNote> : <LoadingNote rows={4} />}
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-4 pb-10">
      <BackLink />
      <PortalHero
        eyebrow={tr("Student file")}
        title={focus.student.name}
        meta={[...(focus.student.halaqa ? [focus.student.halaqa] : []), ...(teacher ? [tr("Teacher: {name}", { name: teacher })] : [])]}
      />
      <SegmentedSwitch
        label={tr("Student file")}
        value={tab}
        onChange={choose}
        options={[
          { value: "overview", label: tr("Overview") },
          { value: "quran", label: tr("Qur'an progress") },
          { value: "plan", label: tr("Yearly plan") },
          { value: "classwork", label: tr("Islamic & Arabic") },
        ]}
      />
      <StudentFocusProvider value={focus}>
        {tab === "overview" && <Overview student={focus.student} mode={focus.mode} onOpen={choose} />}
        {tab === "quran" && <ParentQuranProgressPage />}
        {tab === "plan" && <ParentYearlyPlanPage />}
        {tab === "classwork" && <ParentClassWork />}
      </StudentFocusProvider>
    </div>
  );
}

function BackLink() {
  const { tr } = useLanguage();
  return (
    <Link href="/admin/students" className="inline-flex items-center gap-1 text-[13px] font-semibold text-ink-muted hover:text-ink">
      <span aria-hidden>←</span> {tr("All students")}
    </Link>
  );
}

/** At a glance: attendance, their latest Qur'an work as the teacher graded it, Qa'idah, Juz tests, stars. */
function Overview({ student, mode, onOpen }: { student: DemoStudent; mode: PortalMode; onOpen: (t: Tab) => void }) {
  const { t, tr, language } = useLanguage();
  const { attendance, assignments, ready } = useStudentRecord(student.id, mode);
  const ids = useMemo(() => [student.id], [student.id]);
  const { rows: qaidahRows } = useQaidahLessons(mode, ids);
  const { recordings } = useQaidahRecordings(mode);
  const summary = summariseAttendance(attendance);
  const open = assignments.filter((a) => a.status !== "completed").length;
  const latest = [...assignments].sort((a, b) => (a.assigned_at < b.assigned_at ? 1 : -1)).slice(0, 5);
  const firstName = student.name.split(" ")[0];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <StatTile value={`${summary.rate}%`} label={t("common.attendanceStat")} sub={t("common.thisTerm")} />
        <StatTile value={open} label={t("common.openWork")} />
        <StatTile value={assignments.length - open} label={t("assignment.completed")} />
      </div>

      <SectionCard title={t("common.attendanceStat")} note={`${summary.rate}% ${t("common.thisTerm")}`}>
        {!ready ? (
          <LoadingNote rows={2} />
        ) : attendance.length === 0 ? (
          <EmptyNote>{tr("No attendance recorded yet.")}</EmptyNote>
        ) : (
          <>
            <AttendanceLegend counts={summary} />
            <div className="mt-3">
              <AttendanceStrip days={attendance} />
            </div>
          </>
        )}
      </SectionCard>

      <SectionCard
        title={tr("Latest Qur'an work")}
        note={
          <button type="button" onClick={() => onOpen("quran")} className="underline underline-offset-2">
            {tr("Every session the teacher graded")} →
          </button>
        }
      >
        {!ready ? (
          <LoadingNote rows={3} />
        ) : latest.length === 0 ? (
          <EmptyNote>{t("common.noAssignmentsYet")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-surface-border">
            {latest.map((a) => {
              const surah = getSurahById(a.surah);
              const surahEnd = a.surah_end !== a.surah ? getSurahById(a.surah_end) : null;
              return (
                <li key={a.id} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="eyebrow">{t(`portion.${a.portion}`)}</p>
                      <p className="text-[14px] font-semibold text-ink">
                        {surahEnd
                          ? `${surah?.englishName ?? a.surah} ${a.ayah_start} – ${surahEnd.englishName} ${a.ayah_end}`
                          : `${surah?.englishName ?? tr("Surah {surah}", { surah: a.surah })} · ${t("common.ayahs")} ${a.ayah_start}–${a.ayah_end}`}
                      </p>
                      <p className="text-[11px] text-ink-muted">{formatDay(a.assigned_at.slice(0, 10), language)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {a.daily_rating && <RatingPill rating={a.daily_rating} />}
                      <span className="text-[11px] font-semibold text-ink-muted">{t(ASSIGNMENT_STATUS_KEY[a.status])}</span>
                    </div>
                  </div>
                  <div className="mt-2">
                    <ProgressBar value={a.memorization_level} />
                  </div>
                  {a.teacher_notes && <TeacherNote>{a.teacher_notes}</TeacherNote>}
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <ChildQaidahCard rows={qaidahRows.filter((r) => r.student_id === student.id)} childName={firstName} recordings={recordings} />
      <JuzChildCard studentId={student.id} firstName={firstName} />
      <AchievementsCard studentId={student.id} studentFirstName={firstName} bonusStars={autoStars(assignments)} />
    </div>
  );
}
