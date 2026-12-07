"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  DEMO_CREATED_STUDENTS_KEY,
  DEMO_STUDENT_OVERRIDES_KEY,
  DEMO_CREATED_HALAQAS_KEY,
  DEMO_HALAQA_OVERRIDES_KEY,
  DEMO_CREATED_TEACHERS_KEY,
  DEMO_TEACHER_OVERRIDES_KEY,
  allStudents,
  allHalaqas,
  allTeachers,
  initials,
  type StudentOverride,
  type HalaqaOverride,
} from "@/data/demo";
import type { DemoStudent, DemoHalaqa, DemoTeacher, TeacherOverride } from "@/data/demo";
import { loadSchoolTeachers, saveOtherTeachers } from "@/lib/schoolTeachers";
import { PortalHero } from "@/components/PortalHero";
import { SectionCard, EmptyNote, LoadingNote, RowChevron, OPEN_ROW, Avatar } from "@/components/portal-ui";
import StudentImport from "@/components/StudentImport";
import WeeklyReportsCard from "@/components/WeeklyReportsCard";
import StudentPins from "@/components/StudentPins";
import { LongInactiveCard } from "@/components/LongInactiveCard";
import { readDemoStore, writeDemoStore } from "@/lib/demoStore";
import { mySchool } from "@/lib/mySchool";
import { createClient } from "@/lib/supabase/client";
import { GRADES, gradeLabel, coversGrade } from "@/lib/grades";
import { loadSchoolShape, loadAlsoGrades, halaqaCampusId, ONE_HALAQA_FROM_GRADE, type Campus } from "@/lib/schoolStructure";
import { isProgramHalaqa } from "@/lib/programHalaqa";
import { StudentRecord } from "@/components/StudentRecord";
import { loadRoster, type RosterStudent } from "@/lib/rosterExport";
import { download, fileNameFor } from "@/lib/sheetTools";
import { useLanguage } from "@/components/LanguageProvider";
import { phrase } from "@/lib/i18n/phrases";
import { useToast } from "@/components/Toast";
import { readCache, patchCache } from "@/lib/pageCache";

const bigField =
  "w-full min-h-11 bg-surface-card border border-surface-border rounded-2xl px-4 py-3 text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";
const smallField =
  "w-full min-h-11 bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

/** A button in a grade's heading, beside its student count. Undoes the
 *  note's small capitals: these are actions, written as words. */
const GRADE_ACTION =
  "inline-flex items-center rounded-full border px-3 py-1 text-[12px] font-semibold normal-case tracking-normal not-italic whitespace-nowrap transition-colors";

const SNAPSHOT_KEY = "admin-students";
interface Snapshot {
  students: DemoStudent[];
  halaqas: DemoHalaqa[];
  teachers: DemoTeacher[];
  graded: boolean;
  campuses: Campus[];
  schoolId: string | null;
  schoolSlug: string | null;
  schoolName: string;
  reportsReady: boolean;
  studentCampusReady: boolean;
}

export default function AdminStudentsPage() {
  const { tr } = useLanguage();
  const toast = useToast();
  const supabase = createClient();
  // Last visit's list, shown at once while it's read again.
  const seen = readCache<Partial<Snapshot>>(SNAPSHOT_KEY);
  const [isDemo, setIsDemo] = useState(false);
  // The code students type in the app (the school's slug), and whether the
  // sign-in link was just copied.
  const [schoolSlug, setSchoolSlug] = useState<string | null>(seen?.schoolSlug ?? null);
  const [schoolName, setSchoolName] = useState(seen?.schoolName ?? "");
  const [copied, setCopied] = useState(false);
  // Permanent deletion: which student's confirm box is open, what's been
  // typed into it, and any error from the attempt.
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteText, setDeleteText] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [ready, setReady] = useState(Boolean(seen?.students));
  const [schoolId, setSchoolId] = useState<string | null>(seen?.schoolId ?? null);
  // An academic school keeps its students in grades, and may have campuses.
  const [graded, setGraded] = useState(seen?.graded ?? false);
  const [campuses, setCampuses] = useState<Campus[]>(seen?.campuses ?? []);

  const [students, setStudents] = useState<DemoStudent[]>(seen?.students ?? []);
  const [halaqas, setHalaqas] = useState<DemoHalaqa[]>(seen?.halaqas ?? []);
  const [created, setCreated] = useState<DemoStudent[]>([]);
  const [overrides, setOverrides] = useState<Record<string, StudentOverride>>({});

  const [record, setRecord] = useState<{ id: string; name: string; place: string } | null>(null);
  const [search, setSearch] = useState("");
  const [gradeFilter, setGradeFilter] = useState("");
  const [campusFilter, setCampusFilter] = useState("");
  // Just the students still waiting for a teacher.
  const [unplacedOnly, setUnplacedOnly] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [newName, setNewName] = useState("");
  // A halaqa by its id; in the sample school, by its name.
  const [newHalaqa, setNewHalaqa] = useState("");
  const [newGrade, setNewGrade] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftHalaqa, setDraftHalaqa] = useState("");
  // In a school kept in grades: the teachers ticked on a student's own row —
  // one, or two or more to share a halaqa.
  const [draftTeachers, setDraftTeachers] = useState<string[]>([]);
  const [draftGrade, setDraftGrade] = useState("");
  const [draftActive, setDraftActive] = useState(true);
  const [draftReport, setDraftReport] = useState(true);
  // Whether the weekly reports update has been run, so each child has a switch.
  const [reportsReady, setReportsReady] = useState(seen?.reportsReady ?? false);
  const [gradeBusy, setGradeBusy] = useState<number | null>(null);
  const [draftPin, setDraftPin] = useState("");
  const [pinSaving, setPinSaving] = useState(false);
  const [pinNote, setPinNote] = useState<string | null>(null);
  // The open student's PIN as it stands, so the office can read it out or change it.
  const [currentPin, setCurrentPin] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  // Putting a grade's students into its halaqas, several at once: which
  // grade is open for it, who's ticked, and the halaqa they're going to.
  const [assignGrade, setAssignGrade] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [assignTo, setAssignTo] = useState("");
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignNote, setAssignNote] = useState<string | null>(null);
  // The school's teachers: students can be put with one straight from here,
  // and the campus of the halaqa made for them if they have none yet.
  const [teachers, setTeachers] = useState<DemoTeacher[]>(seen?.teachers ?? []);
  const [assignCampus, setAssignCampus] = useState("");
  // Whether students have a campus of their own (update 14), and a campus
  // for a new or edited student.
  const [studentCampusReady, setStudentCampusReady] = useState(seen?.studentCampusReady ?? false);
  const [newCampus, setNewCampus] = useState("");
  const [draftCampus, setDraftCampus] = useState("");
  const [campusBusy, setCampusBusy] = useState(false);

  const loadRealHalaqas = async (): Promise<DemoHalaqa[]> => {
    const also = await loadAlsoGrades(supabase);
    const first = await supabase.from("classes").select("id, name, teacher_id, schedule, grade, campus_id").order("name");
    // Before the grades update, there's no campus to ask for.
    const { data } = first.error
      ? await supabase.from("classes").select("id, name, teacher_id, schedule, grade").order("name")
      : first;
    // Each halaqa's other teachers, so one shared by two can be found by
    // who teaches it. (A database without them answers with an error.)
    const { data: shares } = await supabase.from("class_teachers").select("class_id, teacher_id");
    const others = new Map<string, string[]>();
    for (const r of (shares ?? []) as Array<{ class_id: string; teacher_id: string }>) {
      others.set(r.class_id, [...(others.get(r.class_id) ?? []), r.teacher_id]);
    }
    return ((data ?? []) as Array<{ id: string; name: string; teacher_id: string | null; schedule: string | null; grade: number; campus_id?: string | null }>).map((c) => ({
      id: c.id,
      name: c.name,
      teacherId: c.teacher_id,
      coTeacherIds: others.get(c.id) ?? [],
      schedule: c.schedule ?? "",
      grade: c.grade,
      alsoGrades: also.get(c.id) ?? [],
      campusId: c.campus_id ?? null,
    }));
  };

  // A student's halaqa is a separate enrollment row in the real schema
  // (many-to-many), unlike the demo model's plain name field — this folds
  // it back down to one halaqa per student, by id as well as name, since a
  // name can repeat across an academic school's grades and campuses.
  const loadRealStudents = async () => {
    // The students, their halaqas and their parents asked for together, not
    // one after another: on a phone signal each round trip is felt.
    const [withCampus, { data: enrollments }, parents] = await Promise.all([
      supabase.from("students").select("id, full_name, active, grade, weekly_report, campus_id").order("full_name"),
      supabase.from("class_enrollments").select("student_id, class_id, classes(name)"),
      // Each student's parents, by name, in the same request as the links.
      supabase.from("parent_students").select("student_id, profiles(full_name)"),
    ]);
    // Each newer column asked for only once the database has it.
    setStudentCampusReady(!withCampus.error);
    const first = withCampus.error
      ? await supabase.from("students").select("id, full_name, active, grade, weekly_report").order("full_name")
      : withCampus;
    setReportsReady(!first.error);
    const { data: studentRows } = first.error
      ? await supabase.from("students").select("id, full_name, active, grade").order("full_name")
      : first;
    // A database that won't join the two (it should) gets the old two steps.
    if (parents.error) {
      const { data: links } = await supabase.from("parent_students").select("parent_id, student_id");
      const ids = [...new Set((links ?? []).map((l) => l.parent_id as string))];
      const pages = await Promise.all(
        Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) =>
          supabase.from("profiles").select("id, full_name").in("id", ids.slice(i * 200, i * 200 + 200))
        )
      );
      const name = new Map(pages.flatMap((p) => (p.data ?? []) as Array<{ id: string; full_name: string }>).map((p) => [p.id, p.full_name]));
      parents.data = (links ?? []).map((l) => ({ student_id: l.student_id, profiles: name.has(l.parent_id) ? { full_name: name.get(l.parent_id)! } : null })) as never;
    }
    const parentsOf = new Map<string, string[]>();
    for (const l of (parents.data ?? []) as unknown as Array<{ student_id: string; profiles: { full_name: string } | { full_name: string }[] | null }>) {
      const n = (Array.isArray(l.profiles) ? l.profiles[0] : l.profiles)?.full_name;
      if (n) parentsOf.set(l.student_id, [...(parentsOf.get(l.student_id) ?? []), n]);
    }
    // Their own halaqa, and any program (a Hifd program) beside it.
    const halaqaByStudent = new Map<string, { id: string; name: string }>();
    const programsOf = new Map<string, Array<{ id: string; name: string }>>();
    for (const e of enrollments ?? []) {
      const className = (e as unknown as { classes: { name: string } | null }).classes?.name;
      if (!className) continue;
      if (isProgramHalaqa(className)) programsOf.set(e.student_id, [...(programsOf.get(e.student_id) ?? []), { id: e.class_id, name: className }]);
      else halaqaByStudent.set(e.student_id, { id: e.class_id, name: className });
    }
    const list: DemoStudent[] = (
      (studentRows ?? []) as Array<{ id: string; full_name: string; active: boolean; grade: number; weekly_report?: boolean; campus_id?: string | null }>
    ).map((s) => ({
        id: s.id,
        name: s.full_name,
        halaqa: halaqaByStudent.get(s.id)?.name ?? "",
        halaqaId: halaqaByStudent.get(s.id)?.id,
        programs: programsOf.get(s.id),
        grade: s.grade,
        active: s.active,
        weeklyReport: s.weekly_report !== false,
        parentNames: parentsOf.get(s.id) ?? [],
        campusId: s.campus_id ?? null,
      }));
    setStudents(list);
    patchCache<Snapshot>(SNAPSHOT_KEY, { students: list, reportsReady: !first.error, studentCampusReady: !withCampus.error });
  };

  useEffect(() => {
    const load = async () => {
      // Who's signed in, from the session on this device rather than a round
      // trip to the auth server; every query below is checked by the
      // database's own policies all the same.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;

      if (!user) {
        setIsDemo(true);
        const c = readDemoStore<DemoStudent[]>(DEMO_CREATED_STUDENTS_KEY, []);
        const o = readDemoStore<Record<string, StudentOverride>>(DEMO_STUDENT_OVERRIDES_KEY, {});
        setCreated(c);
        setOverrides(o);
        setStudents(allStudents(c, o));
        setHalaqas(
          allHalaqas(
            readDemoStore(DEMO_CREATED_HALAQAS_KEY, []),
            readDemoStore<Record<string, HalaqaOverride>>(DEMO_HALAQA_OVERRIDES_KEY, {})
          )
        );
        return;
      }

      // The roster starts loading now; only the school's own details wait
      // for its id.
      const school = async () => {
        const { data: profile } = await supabase
          .from("profiles")
          .select("school_id")
          .eq("id", user.id)
          .single();
        setSchoolId(profile?.school_id ?? null);
        patchCache<Snapshot>(SNAPSHOT_KEY, { schoolId: profile?.school_id ?? null });
        if (profile?.school_id) {
          supabase
            .from("schools")
            .select("slug, name")
            .eq("id", profile.school_id)
            .single()
            .then(({ data }) => {
              setSchoolSlug(data?.slug ?? null);
              setSchoolName(data?.name ?? "");
              patchCache<Snapshot>(SNAPSHOT_KEY, { schoolSlug: data?.slug ?? null, schoolName: data?.name ?? "" });
            });
        }
        const shape = await loadSchoolShape(supabase, profile?.school_id ?? null);
        setGraded(shape.graded);
        setCampuses(shape.campuses);
        patchCache<Snapshot>(SNAPSHOT_KEY, { graded: shape.graded, campuses: shape.campuses });
      };
      await Promise.all([
        school(),
        loadRealStudents(),
        loadRealHalaqas().then((h) => {
          setHalaqas(h);
          patchCache<Snapshot>(SNAPSHOT_KEY, { halaqas: h });
        }),
        loadSchoolTeachers(supabase, { everyAdmin: true })
          .then((t) => {
            const active = t.filter((x) => x.active !== false);
            setTeachers(active);
            patchCache<Snapshot>(SNAPSHOT_KEY, { teachers: active });
          })
          .catch(() => {}),
      ]);
    };
    load().finally(() => setReady(true));
  }, []);

  const campusName = (id: string | null | undefined) => campuses.find((c) => c.id === id)?.name;
  const halaqaById = (id: string) => halaqas.find((h) => h.id === id);
  // A halaqa as it reads in a grade's list: "North · Halaqa A".
  const halaqaInGrade = (h: DemoHalaqa) => [campusName(h.campusId), h.name].filter(Boolean).join(" · ");
  // The halaqas a student of this grade can be in: campus by campus.
  // Never a program (a Hifd program): that's beside a student's halaqa, not it.
  const halaqasFor = (grade: string) =>
    graded
      ? grade === ""
        ? []
        : halaqas
            .filter((h) => coversGrade(h.grade ?? 0, h.alsoGrades, Number(grade)) && !isProgramHalaqa(h.name))
            .sort((a, b) => (campusName(a.campusId) ?? "").localeCompare(campusName(b.campusId) ?? "") || a.name.localeCompare(b.name))
      : halaqas.filter((h) => !isProgramHalaqa(h.name));
  // Out of whatever halaqa these students are in — but not a program.
  const leaveHalaqas = (ids: string[]) => {
    const programIds = halaqas.filter((h) => isProgramHalaqa(h.name)).map((h) => h.id);
    const q = supabase.from("class_enrollments").delete().in("student_id", ids);
    return programIds.length > 0 ? q.not("class_id", "in", `(${programIds.join(",")})`) : q;
  };
  const studentHalaqa = (s: DemoStudent) =>
    isDemo ? halaqas.find((h) => h.name === s.halaqa) : s.halaqaId ? halaqaById(s.halaqaId) : undefined;
  // The campus a student attends: their own, or else their halaqa's.
  const campusOfStudent = (s: DemoStudent) => s.campusId ?? studentHalaqa(s)?.campusId ?? null;
  // Students' campus set in one go (a whole school's list, or those ticked).
  const setCampusFor = async (ids: string[], campusId: string) => {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from("students").update({ campus_id: campusId }).in("id", ids.slice(i, i + 200));
      if (error) throw error;
    }
  };

  // Who teaches this student. In a halaqa one teacher has, that teacher. In a
  // halaqa several share, the one the child was handed to — or "Not assigned
  // yet" while nobody has them.
  const teacherNamesOf = (rs: RosterStudent): string => {
    // The sample school never loads its teachers into this page, so it reads
    // them the way the Teachers page does.
    const people = isDemo
      ? allTeachers(
          readDemoStore<DemoTeacher[]>(DEMO_CREATED_TEACHERS_KEY, []),
          readDemoStore<Record<string, TeacherOverride>>(DEMO_TEACHER_OVERRIDES_KEY, {})
        )
      : teachers;
    const nameOf = (id: string) => people.find((t) => t.id === id)?.name;
    const names = new Set<string>();
    for (const rh of rs.halaqas) {
      // By id where we have it: two halaqas can share a name.
      const h = (rh.id ? halaqas.find((x) => x.id === rh.id) : undefined) ??
        halaqas.find((x) => x.name === rh.name && (x.campusId ?? null) === (rh.campusId ?? null)) ??
        halaqas.find((x) => x.name === rh.name);
      if (!h) continue;
      const ids = teachersOf(h);
      if (ids.length > 1) {
        const own = isDemo ? students.find((x) => x.id === rs.id)?.assignedTo : rh.teacherId;
        names.add(own ? nameOf(own) ?? "A teacher" : "Not assigned yet");
      } else {
        for (const id of ids) {
          const n = nameOf(id);
          if (n) names.add(n);
        }
      }
    }
    return [...names].join(", ");
  };

  // Every student as a spreadsheet: where they are, who teaches them, their
  // PIN, their parents. The sample school builds it from what's on the page.
  const downloadList = async () => {
    setExporting(true);
    try {
      const roster: RosterStudent[] = isDemo
        ? students.map((s) => ({
            id: s.id,
            name: s.name,
            grade: null,
            active: s.active !== false,
            pin: null,
            halaqas: s.halaqa ? [{ name: s.halaqa, grade: null, campusId: null }] : [],
            parents: [],
          }))
        : await loadRoster(supabase);
      const where = (h: { name: string; campusId: string | null }) => [campusName(h.campusId), h.name].filter(Boolean).join(" · ");
      const name = isDemo ? "Sample school" : schoolName || (await mySchool<{ name: string }>(supabase, "name"))?.name || "";
      download(fileNameFor(name, "students"), [
        ["Name", ...(graded ? ["Grade"] : []), "Halaqa", "Teacher", "Active", "PIN", "Parents", "Parent emails"],
        ...roster.map((s) => [
          s.name,
          ...(graded ? [s.grade == null ? "" : gradeLabel(s.grade)] : []),
          s.halaqas.map(where).join(", "),
          teacherNamesOf(s),
          s.active ? "Yes" : "No",
          s.pin ?? "",
          s.parents.map((p) => p.name).join(", "),
          s.parents.map((p) => p.email).join(", "),
        ]),
      ]);
    } finally {
      setExporting(false);
    }
  };

  const addStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || (graded ? newGrade === "" : !newHalaqa)) return;

    if (isDemo) {
      const student: DemoStudent = {
        id: `local-student-${Date.now()}`,
        name: newName.trim(),
        halaqa: halaqaById(newHalaqa)?.name ?? "",
      };
      const next = [...created, student];
      setCreated(next);
      writeDemoStore(DEMO_CREATED_STUDENTS_KEY, next);
      setStudents(allStudents(next, overrides));
      setNewName("");
      setNewHalaqa("");
      setShowForm(false);
      return;
    }

    if (!schoolId) {
      setFormError(tr("Your account isn't linked to a school yet — contact support."));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const name = newName.trim();
      const { data: student, error: studentError } = await supabase
        .from("students")
        .insert({
          full_name: name,
          grade: graded ? Number(newGrade) : 0,
          avatar_initials: initials(name),
          school_id: schoolId,
          ...(studentCampusReady && campuses.length > 0 ? { campus_id: halaqaById(newHalaqa)?.campusId ?? (newCampus || null) } : {}),
        })
        .select("id")
        .single();
      if (studentError) throw studentError;

      if (newHalaqa) {
        const { error: enrollError } = await supabase
          .from("class_enrollments")
          .insert({ class_id: newHalaqa, student_id: student.id });
        if (enrollError) throw enrollError;
      }

      await loadRealStudents();
      setNewName("");
      setNewHalaqa("");
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? tr(err.message) : tr("Failed to add student"));
    } finally {
      setSaving(false);
    }
  };

  const startEditing = (s: DemoStudent) => {
    setEditingId(s.id === editingId ? null : s.id);
    setDraftName(s.name);
    setDraftHalaqa(studentHalaqa(s)?.id ?? "");
    setDraftTeachers(teachersOf(studentHalaqa(s)));
    setDraftGrade(String(s.grade ?? 0));
    setDraftCampus(campusOfStudent(s) ?? "");
    setDraftActive(s.active !== false);
    setDraftReport(s.weeklyReport !== false);
    setDraftPin("");
    setPinNote(null);
    setEditError(null);
    setCurrentPin(null);
    if (!isDemo && s.id !== editingId) {
      supabase
        .from("students")
        .select("pin")
        .eq("id", s.id)
        .maybeSingle()
        .then(({ data }) => setCurrentPin((data?.pin as string | null) ?? null));
    }
  };

  const savePin = async (s: DemoStudent) => {
    setPinSaving(true);
    setPinNote(null);
    try {
      const res = await fetch("/api/admin/student-pin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ student_id: s.id, pin: draftPin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error([data.error, data.debug].filter(Boolean).join(" — ") || phrase("Failed to set PIN"));
      setPinNote(tr(currentPin ? "PIN changed. {name} now signs in with {pin}." : "PIN set. {name} now signs in with {pin}.", { name: s.name.split(" ")[0], pin: draftPin }));
      setCurrentPin(draftPin);
      setDraftPin("");
    } catch (err) {
      setPinNote(err instanceof Error ? tr(err.message) : tr("Failed to set PIN"));
    } finally {
      setPinSaving(false);
    }
  };

  const saveEdit = async (s: DemoStudent) => {
    if (isDemo) {
      const patch: StudentOverride = {
        name: draftName.trim() || s.name,
        halaqa: halaqaById(draftHalaqa)?.name ?? s.halaqa,
        active: draftActive,
      };
      const next = { ...overrides, [s.id]: { ...overrides[s.id], ...patch } };
      setOverrides(next);
      writeDemoStore(DEMO_STUDENT_OVERRIDES_KEY, next);
      setStudents(allStudents(created, next));
      setEditingId(null);
      return;
    }

    setEditError(null);
    try {
      // A teacher chosen rather than a halaqa: theirs in this grade, at the
      // student's campus, made now if they have none.
      const chosenCampus = draftCampus || campusOfStudent(s) || null;
      const byTeachers = graded && !isDemo;
      const made = byTeachers
        ? await halaqaForTeachers(draftTeachers, Number(draftGrade), chosenCampus, studentHalaqa(s))
        : draftHalaqa.startsWith("t:")
          ? await halaqaForTeacher(draftHalaqa.slice(2), Number(draftGrade), chosenCampus)
          : null;
      const halaqaId = byTeachers ? made?.id ?? "" : made ? made.id : draftHalaqa;
      const placedIn = made ?? halaqaById(halaqaId);
      // The student's own campus: from Grade 3 up their halaqa may be at
      // another (the main) campus, and they stay at theirs.
      const campusId =
        Number(draftGrade) >= ONE_HALAQA_FROM_GRADE ? draftCampus || s.campusId || null : placedIn?.campusId ?? (draftCampus || null);
      // The student's details and their halaqa saved side by side.
      const details = supabase
        .from("students")
        .update({
          full_name: draftName.trim() || s.name,
          active: draftActive,
          ...(graded ? { grade: Number(draftGrade) } : {}),
          ...(reportsReady ? { weekly_report: draftReport } : {}),
          // A halaqa's campus is its students'; without one, the campus chosen.
          ...(studentCampusReady && campuses.length > 0 ? { campus_id: campusId } : {}),
        })
        .eq("id", s.id);
      const enrolment = async () => {
        if (halaqaId === (s.halaqaId ?? "")) return;
        const { error: outError } = await leaveHalaqas([s.id]);
        if (outError) throw outError;
        if (halaqaId) {
          const { error: enrollError } = await supabase
            .from("class_enrollments")
            .insert({ class_id: halaqaId, student_id: s.id });
          if (enrollError) throw enrollError;
        }
      };
      const [{ error }] = await Promise.all([details, enrolment()]);
      if (error) throw error;

      // Shown as saved straight away; the list is then read again quietly
      // in the background to pick up anything else that changed.
      setStudents((now) =>
        now.map((x) =>
          x.id === s.id
            ? {
                ...x,
                name: draftName.trim() || s.name,
                active: draftActive,
                ...(graded ? { grade: Number(draftGrade) } : {}),
                ...(reportsReady ? { weeklyReport: draftReport } : {}),
                ...(studentCampusReady && campuses.length > 0 ? { campusId } : {}),
                halaqa: placedIn?.name ?? "",
                halaqaId: halaqaId || undefined,
              }
            : x
        )
      );
      setEditingId(null);
      toast.success(tr("Saved {name}.", { name: draftName.trim() || s.name }));
      void loadRealStudents();
    } catch (err) {
      setEditError(err instanceof Error ? tr(err.message) : tr("That didn't save. Please try again."));
    }
  };

  const deleteStudent = async (s: DemoStudent) => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/admin/students/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? phrase("Couldn't delete the student"));
      setDeletingId(null);
      setEditingId(null);
      await loadRealStudents();
    } catch (err) {
      setDeleteError(err instanceof Error ? tr(err.message) : tr("Couldn't delete the student"));
    } finally {
      setDeleteBusy(false);
    }
  };

  const filtered = students.filter(
    (s) =>
      [s.name, ...(s.parentNames ?? [])].some((n) => n.toLowerCase().includes(search.trim().toLowerCase())) &&
      (!graded || gradeFilter === "" || (s.grade ?? 0) === Number(gradeFilter)) &&
      (campusFilter === "" || (campusFilter === "none" ? !campusOfStudent(s) : campusOfStudent(s) === campusFilter)) &&
      (!unplacedOnly || !studentHalaqa(s))
  );
  const activeCount = students.filter((s) => s.active !== false).length;
  // An academic school's students, by grade.
  const byGrade = graded
    ? GRADES.map((g) => ({ grade: g, students: filtered.filter((s) => (s.grade ?? 0) === g) })).filter((x) => x.students.length > 0)
    : null;

  // A whole grade's weekly reports, on or off at once — both campuses.
  const gradeAllOn = (grade: number) => students.filter((s) => (s.grade ?? 0) === grade).every((s) => s.weeklyReport !== false);
  const setGradeReports = async (grade: number, on: boolean) => {
    if (!schoolId) return;
    setGradeBusy(grade);
    const { error } = await supabase.from("students").update({ weekly_report: on }).eq("school_id", schoolId).eq("grade", grade);
    if (error) window.alert(tr(error.message));
    await loadRealStudents();
    setGradeBusy(null);
  };

  const startAssigning = (grade: number | null) => {
    setAssignGrade(grade);
    setPicked(new Set());
    setAssignTo("");
    setAssignCampus(campuses.some((c) => c.id === campusFilter) ? campusFilter : campuses[0]?.id ?? "");
    setAssignNote(null);
    setEditingId(null);
  };
  const togglePicked = (id: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // The ticked students into the chosen halaqa (or out of any): a student
  // is in one halaqa, so whatever they were in before is left.
  const teacherName = (id: string | null | undefined) => teachers.find((t) => t.id === id)?.name;
  // Choosing a teacher: their halaqa in this grade (at the chosen campus),
  // or a new one in their name when they don't have one yet.
  const halaqaForTeacher = async (
    teacherId: string,
    grade: number,
    atCampus?: string | null
  ): Promise<{ id: string; label: string; name: string; campusId: string | null }> => {
    // From Grade 3 up, one halaqa per teacher and grade, at the main campus.
    const campusId = campuses.length > 0 ? halaqaCampusId(grade, atCampus || assignCampus || campuses[0].id, campuses) : null;
    return once(`${teacherId}|${grade}|${campusId}`, async () => {
      const theirs = halaqasFor(String(grade)).find(
        (h) => h.teacherId === teacherId && (campuses.length === 0 || (h.campusId ?? null) === campusId)
      );
      if (theirs) return { id: theirs.id, label: halaqaInGrade(theirs), name: theirs.name, campusId: theirs.campusId ?? null };
      // The list on screen can be behind — another pick a moment ago may have
      // just made it — so the database is asked before a new one is made.
      let ask = supabase
        .from("classes")
        .select("id, name, campus_id")
        .eq("school_id", schoolId as string)
        .eq("teacher_id", teacherId)
        .eq("grade", grade);
      ask = campuses.length === 0 ? ask : campusId ? ask.eq("campus_id", campusId) : ask.is("campus_id", null);
      const { data: found } = await ask.order("created_at");
      const existing = ((found ?? []) as Array<{ id: string; name: string; campus_id: string | null }>).filter((h) => !isProgramHalaqa(h.name));
      if (existing[0]) {
        const h = existing[0];
        return { id: h.id, label: [campusName(h.campus_id), h.name].filter(Boolean).join(" · "), name: h.name, campusId: h.campus_id ?? null };
      }
      const name = teacherName(teacherId) ?? "New halaqa";
      const { data, error } = await supabase
        .from("classes")
        .insert({
          name,
          subject: "Qur'an & Hifz",
          grade,
          schedule: "",
          teacher_id: teacherId,
          school_id: schoolId,
          ...(campusId ? { campus_id: campusId } : {}),
        })
        .select("id")
        .single();
      if (error) throw error;
      // Added here as made, rather than every halaqa asked for again.
      setHalaqas((now) => [...now, { id: data.id as string, name, teacherId, schedule: "", grade, campusId }]);
      return { id: data.id as string, label: [campusName(campusId), name].filter(Boolean).join(" · "), name, campusId };
    });
  };

  // A halaqa being found or made, by teacher(s), grade and campus: picks made
  // in quick succession share the one answer instead of each making another.
  const pending = useRef(new Map<string, Promise<unknown>>());
  const once = <T,>(key: string, make: () => Promise<T>): Promise<T> => {
    const now = pending.current.get(key) as Promise<T> | undefined;
    if (now) return now;
    const p = make().finally(() => setTimeout(() => pending.current.delete(key), 3000));
    pending.current.set(key, p);
    return p;
  };

  /** Who teaches a halaqa: its lead first, then the rest. */
  const teachersOf = (h: DemoHalaqa | undefined | null): string[] =>
    h ? [...new Set([h.teacherId, ...(h.coTeacherIds ?? [])].filter((x): x is string => Boolean(x)))] : [];
  const sameTeachers = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

  // The halaqa for exactly these teachers in a grade (at the campus): the
  // student's own if it already is, else one they share, else one made now —
  // in the first one's name with the rest alongside, named after them all.
  const halaqaForTeachers = async (
    ids: string[],
    grade: number,
    atCampus: string | null,
    current: DemoHalaqa | undefined
  ): Promise<{ id: string; name: string; campusId: string | null } | null> => {
    if (ids.length === 0) return null;
    const campusId = campuses.length > 0 ? halaqaCampusId(grade, atCampus || campuses[0].id, campuses) : null;
    const atHere = (h: DemoHalaqa) => campuses.length === 0 || (h.campusId ?? null) === campusId;
    if (current && (current.grade ?? 0) === grade && atHere(current) && sameTeachers(teachersOf(current), ids)) {
      return { id: current.id, name: current.name, campusId: current.campusId ?? null };
    }
    const shared = halaqasFor(String(grade)).find((h) => atHere(h) && sameTeachers(teachersOf(h), ids));
    if (shared) return { id: shared.id, name: shared.name, campusId: shared.campusId ?? null };
    if (ids.length === 1) return halaqaForTeacher(ids[0], grade, campusId);
    return once(`${[...ids].sort().join("+")}|${grade}|${campusId}`, async () => {
      // As for one teacher: the database is asked before a new one is made.
      let ask = supabase.from("classes").select("id, name, campus_id, teacher_id").eq("school_id", schoolId as string).eq("grade", grade).in("teacher_id", ids);
      ask = campuses.length === 0 ? ask : campusId ? ask.eq("campus_id", campusId) : ask.is("campus_id", null);
      const { data: found } = await ask.order("created_at");
      const leads = ((found ?? []) as Array<{ id: string; name: string; campus_id: string | null; teacher_id: string }>).filter((h) => !isProgramHalaqa(h.name));
      if (leads.length > 0) {
        const { data: rest } = await supabase.from("class_teachers").select("class_id, teacher_id").in("class_id", leads.map((l) => l.id as string));
        const match = (leads as Array<{ id: string; name: string; campus_id: string | null; teacher_id: string }>).find((l) =>
          sameTeachers([l.teacher_id, ...((rest ?? []) as Array<{ class_id: string; teacher_id: string }>).filter((r) => r.class_id === l.id).map((r) => r.teacher_id)], ids)
        );
        if (match) return { id: match.id, name: match.name, campusId: match.campus_id ?? null };
      }
      const name = ids.map((id) => teacherName(id) ?? "").filter(Boolean).join(" & ") || "New halaqa";
      const { data, error } = await supabase
        .from("classes")
        .insert({
          name,
          subject: "Qur'an & Hifz",
          grade,
          schedule: "",
          teacher_id: ids[0],
          school_id: schoolId,
          ...(campusId ? { campus_id: campusId } : {}),
        })
        .select("id")
        .single();
      if (error) throw error;
      // The others through the office's server route: one may be an admin who teaches.
      await saveOtherTeachers(data.id as string, ids.slice(1));
      setHalaqas((now) => [...now, { id: data.id as string, name, teacherId: ids[0], coTeacherIds: ids.slice(1), schedule: "", grade, campusId }]);
      return { id: data.id as string, name, campusId };
    });
  };

  // Students into a halaqa, a teacher's ("t:<id>", made if need be at
  // `atCampus`), or out of any ("__none"). What it says it did, for the note.
  const placeStudents = async (ids: string[], to: string, grade: number, atCampus?: string | null): Promise<string> => {
    const target = to.startsWith("t:") ? await halaqaForTeacher(to.slice(2), grade, atCampus) : null;
    const classId = target ? target.id : to;
    const { error: outError } = await leaveHalaqas(ids);
    if (outError) throw outError;
    if (classId !== "__none") {
      const { error: inError } = await supabase
        .from("class_enrollments")
        .insert(ids.map((student_id) => ({ class_id: classId, student_id })));
      if (inError) throw inError;
    }
    // Below Grade 3 they attend their halaqa's campus; from Grade 3 up the
    // halaqa is at the main campus and each child keeps their own.
    const placedAt =
      classId !== "__none" && grade < ONE_HALAQA_FROM_GRADE
        ? halaqas.find((h) => h.id === classId)?.campusId ?? (target && campuses.length > 0 ? atCampus || assignCampus || campuses[0].id : null)
        : null;
    if (studentCampusReady && placedAt) await setCampusFor(ids, placedAt);
    const h = halaqaById(classId);
    // On screen now; the reload that follows only confirms it.
    const moved = new Set(ids);
    const placedName = target ? target.name : h?.name ?? "";
    setStudents((now) =>
      now.map((x) =>
        moved.has(x.id)
          ? classId === "__none"
            ? { ...x, halaqa: "", halaqaId: undefined }
            : { ...x, halaqa: placedName, halaqaId: classId, campusId: placedAt ?? x.campusId }
          : x
      )
    );
    const where = target ? target.label : h ? halaqaInGrade(h) : "the halaqa";
    return classId === "__none"
      ? phrase("{count} student taken away from their teacher.|{count} students taken away from their teacher.", { count: ids.length })
      : phrase("{count} student put with {where}.|{count} students put with {where}.", { count: ids.length, where });
  };

  // One student's teacher, chosen on their own row.
  const placeOne = async (s: DemoStudent, to: string, grade: number) => {
    setAssignBusy(true);
    setAssignNote(null);
    try {
      const said = await placeStudents([s.id], to || "__none", grade, campusOfStudent(s));
      void loadRealStudents();
      setAssignNote(`${s.name}: ${said.replace(/^1 student /, "")}`);
      toast.success(`${s.name}: ${said.replace(/^1 student /, "")}`);
    } catch (err) {
      setAssignNote(err instanceof Error ? tr(err.message) : tr("That didn't save. Please try again."));
    } finally {
      setAssignBusy(false);
    }
  };

  const assignPicked = async () => {
    const ids = [...picked];
    if (ids.length === 0 || !assignTo || assignGrade === null) return;
    setAssignBusy(true);
    setAssignNote(null);
    try {
      const said = await placeStudents(ids, assignTo, assignGrade, assignCampus);
      void loadRealStudents();
      setAssignNote(said);
      toast.success(said);
      setPicked(new Set());
    } catch (err) {
      setAssignNote(err instanceof Error ? tr(err.message) : tr("That didn't save. Please try again."));
    } finally {
      setAssignBusy(false);
    }
  };
  // Each grade at a glance: its students, how many still need a halaqa,
  // and its halaqas. Grades with neither are left out.
  const gradeSummary = graded
    ? GRADES.map((g) => {
        const inGrade = students.filter(
          (s) =>
            (s.grade ?? 0) === g &&
            s.active !== false &&
            (campusFilter === "" || (campusFilter === "none" ? !campusOfStudent(s) : campusOfStudent(s) === campusFilter))
        );
        return {
          grade: g,
          students: inGrade.length,
          unplaced: inGrade.filter((s) => !studentHalaqa(s)).length,
          halaqas: halaqasFor(String(g)).filter((h) => campusFilter === "" || campusFilter === "none" || h.campusId === campusFilter).length,
        };
      }).filter((x) => x.students > 0 || x.halaqas > 0)
    : [];

  // Teachers to offer on a student's own row: those without a halaqa in the
  // grade at the student's campus yet (one who has one is listed by it).
  const draftTeacherChoices = (() => {
    const editing = students.find((x) => x.id === editingId);
    if (!editing) return [];
    const campusId = campuses.length > 0 ? draftCampus || campusOfStudent(editing) || campuses[0].id : null;
    const inGrade = halaqasFor(draftGrade);
    return teachers.filter((t) => !inGrade.some((h) => h.teacherId === t.id && (campuses.length === 0 || (h.campusId ?? null) === campusId)));
  })();

  const halaqaOptions = (grade: string) =>
    halaqasFor(grade).map((h) => (
      <option key={h.id} value={h.id}>
        {graded ? halaqaInGrade(h) : h.name}
      </option>
    ));

  const renderStudent = (s: DemoStudent) => {
    const isOpen = editingId === s.id;
    const inactive = s.active === false;
    const halaqa = studentHalaqa(s);
    return (
      <li key={s.id}>
        <button
          type="button"
          onClick={() => startEditing(s)}
          aria-expanded={isOpen}
          className={`group w-full flex items-center gap-3 py-3 text-start rounded-xl -mx-2 px-2 transition-colors ${isOpen ? OPEN_ROW : "hover:bg-surface-bg-warm"}`}
        >
          <Avatar name={s.name} muted={inactive} onDark={isOpen} />
          <div className="flex-1 min-w-0">
            <p className={`text-[13px] font-semibold [overflow-wrap:anywhere] ${isOpen ? "text-white" : inactive ? "text-ink-muted" : "text-ink"}`}>
              {s.name}
            </p>
            <p className={`text-[11px] [overflow-wrap:anywhere] ${isOpen ? "text-white/75" : "text-ink-muted"}`}>
              {graded ? (halaqa ? halaqaInGrade(halaqa) : [campusName(s.campusId), phrase("No teacher yet")].filter(Boolean).join(" · ")) : s.halaqa}
              {s.programs?.map((p) => ` · ${p.name}`).join("")}
              {s.parentNames && s.parentNames.length > 0 && <>{" "}{tr("· Parent: {names}|· Parents: {names}", { n: s.parentNames.length, names: s.parentNames.join(", ") })}</>}
            </p>
          </div>
          {!isDemo && reportsReady && s.weeklyReport === false && !inactive && (
            <span className="text-[10px] font-semibold px-2 py-1 rounded-full bg-slate-100 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 flex-shrink-0">
              {tr("No weekly report")}
            </span>
          )}
          {inactive && (
            <span className="text-[10px] font-semibold px-2 py-1 rounded-full bg-slate-100 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 flex-shrink-0">
              {tr("Inactive")}
            </span>
          )}
          <RowChevron open={isOpen} />
        </button>

        {isOpen && (
          <div className="mb-3 rounded-2xl border border-surface-border bg-surface-bg-warm p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/admin/students/${s.id}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand-navy text-white text-[12.5px] font-semibold px-3.5 py-1.5 hover:opacity-90 transition-opacity"
              >
                {tr("Student file")} <span aria-hidden>→</span>
              </Link>
              <button
                type="button"
                onClick={() => setRecord({ id: s.id, name: s.name, place: s.halaqa })}
                className="inline-flex items-center gap-2 rounded-full border border-brand-navy/30 text-brand-navy dark:text-brand-gold dark:border-brand-gold/40 text-[12.5px] font-semibold px-3.5 py-1.5 hover:bg-brand-navy/5 transition-colors"
              >
                {tr("View record")}
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink mb-1.5">{tr("Full name")}</label>
              <input value={draftName} onChange={(e) => setDraftName(e.target.value)} className={smallField} />
            </div>
            <div className={graded ? "grid grid-cols-2 gap-3" : ""}>
              {graded && (
                <label className="block">
                  <span className="block text-xs font-semibold text-ink mb-1.5">{tr("Grade")}</span>
                  <select
                    value={draftGrade}
                    onChange={(e) => {
                      setDraftGrade(e.target.value);
                      // A halaqa is in one grade: a new grade starts from none.
                      if (halaqaById(draftHalaqa)?.grade !== Number(e.target.value)) setDraftHalaqa("");
                    }}
                    className={smallField}
                  >
                    {GRADES.map((g) => (
                      <option key={g} value={g}>
                        {gradeLabel(g)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {studentCampusReady && campuses.length > 1 && (
                <label className="block">
                  <span className="block text-xs font-semibold text-ink mb-1.5">{tr("Campus")}</span>
                  <select
                    value={halaqaById(draftHalaqa)?.campusId ?? draftCampus}
                    onChange={(e) => {
                      setDraftCampus(e.target.value);
                      // Their teacher is at one campus: a new campus starts from none.
                      if (halaqaById(draftHalaqa)?.campusId && halaqaById(draftHalaqa)?.campusId !== e.target.value) setDraftHalaqa("");
                    }}
                    className={smallField}
                  >
                    <option value="">{tr("Not set")}</option>
                    {campuses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {graded && !isDemo ? (
                <fieldset className="block">
                  <legend className="block text-xs font-semibold text-ink mb-1.5">{tr("Teachers")}</legend>
                  {teachers.length === 0 ? (
                    <span className="block text-[12px] text-ink-muted">
                      {tr("No teachers yet.")}{" "}
                      <Link href="/admin/teachers" className="font-semibold text-ink underline underline-offset-2">
                        {tr("Add a teacher")}
                      </Link>
                    </span>
                  ) : (
                    <>
                      {/* One teacher, or two or more to share a halaqa: saving
                          puts the student in the halaqa they teach together
                          in this grade, made if there isn't one. */}
                      <div className="max-h-56 overflow-y-auto rounded-xl border border-surface-border bg-surface-card divide-y divide-surface-border">
                        {teachers.map((t) => {
                          const on = draftTeachers.includes(t.id);
                          return (
                            <label key={t.id} className="flex items-center gap-2.5 px-3 py-2.5 text-[13px] text-ink cursor-pointer hover:bg-surface-bg-warm">
                              <input
                                type="checkbox"
                                checked={on}
                                onChange={() =>
                                  setDraftTeachers((now) => (on ? now.filter((x) => x !== t.id) : [...now, t.id]))
                                }
                                className="w-4 h-4 flex-shrink-0"
                              />
                              <span className="[overflow-wrap:anywhere]">{t.name}</span>
                            </label>
                          );
                        })}
                      </div>
                      <span className="block text-[11.5px] text-ink-muted mt-1.5">
                        {draftTeachers.length === 0
                          ? tr("No teacher yet. Tick one, or two to share a halaqa.")
                          : draftTeachers.length === 1
                            ? tr("Tick another teacher to share the halaqa.")
                            : tr("They'll share one halaqa in this grade.")}
                      </span>
                    </>
                  )}
                </fieldset>
              ) : (
              <label className="block">
                <span className="block text-xs font-semibold text-ink mb-1.5">{graded ? tr("Teacher") : tr("Halaqa")}</span>
                <select value={draftHalaqa} onChange={(e) => setDraftHalaqa(e.target.value)} className={smallField}>
                  {(graded || !draftHalaqa) && <option value="">{graded ? tr("No teacher yet") : tr("Select a halaqa")}</option>}
                  {halaqaOptions(draftGrade)}
                  {/* A grade with no halaqas yet still has teachers to choose:
                      saving makes the teacher's halaqa for this grade, the way
                      "Assign to a teacher" does. */}
                  {graded && !isDemo && draftTeacherChoices.length > 0 && (
                    <optgroup label={tr("Teachers")}>
                      {draftTeacherChoices.map((t) => (
                        <option key={t.id} value={`t:${t.id}`}>
                          {t.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {graded && !isDemo && teachers.length === 0 && halaqasFor(draftGrade).length === 0 && (
                  <span className="block text-[12px] text-ink-muted mt-1.5">
                    {tr("No teachers yet.")}{" "}
                    <Link href="/admin/teachers" className="font-semibold text-ink underline underline-offset-2">
                      {tr("Add a teacher")}
                    </Link>
                  </span>
                )}
              </label>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={draftActive}
                onChange={(e) => setDraftActive(e.target.checked)}
                className="w-4 h-4 rounded"
              />
              {tr("Active")}
            </label>
            {!isDemo && reportsReady && (
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={draftReport}
                  onChange={(e) => setDraftReport(e.target.checked)}
                  className="w-4 h-4 rounded mt-0.5"
                />
                <span>
                  {tr("Weekly progress report")}
                  <span className="block text-[11px] text-ink-muted">
                    {tr("Their parents get one on Fridays when they've had lessons that week. Untick to leave them out.")}
                  </span>
                </span>
              </label>
            )}

            {/* A child signs in with four digits rather than an
                email, so the PIN is set here and read back to
                whoever forgets it. */}
            {!isDemo && (
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">
                  {tr("Sign-in PIN")}
                  <span className="font-normal text-ink-muted">
                    {" "}· {currentPin ? <>{tr("now")}{" "}<span className="font-semibold text-ink tracking-[0.2em]">{currentPin}</span></> : tr("none yet")}
                  </span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    inputMode="numeric"
                    maxLength={4}
                    value={draftPin}
                    onChange={(e) => setDraftPin(e.target.value.replace(/\D/g, ""))}
                    placeholder={currentPin ? tr("New 4-digit PIN") : tr("4 digits")}
                    className="flex-1 bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink tracking-[0.4em] focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition"
                  />
                  <button
                    type="button"
                    onClick={() => savePin(s)}
                    disabled={draftPin.length !== 4 || pinSaving}
                    className="text-[13px] font-semibold text-ink-muted hover:text-ink px-3 disabled:opacity-40 transition-colors"
                  >
                    {pinSaving ? tr("Saving…") : currentPin ? tr("Change PIN") : tr("Set PIN")}
                  </button>
                </div>
                {pinNote && <p className="text-[11px] text-ink-muted mt-1">{pinNote}</p>}
              </div>
            )}
            {editError && <p className="text-[11.5px] text-red-700 dark:text-red-300">{editError}</p>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveEdit(s)}
                className="flex-1 gradient-emerald text-white text-sm font-semibold py-2.5 rounded-xl hover:opacity-90 active:scale-[.98] transition-all"
              >
                {tr("Save")}
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="text-[13px] font-semibold text-ink-muted hover:text-ink px-3 transition-colors"
              >
                {tr("Cancel")}
              </button>
            </div>

            {/* Deactivating (above) can be undone. This can't: it
                is for a family that has left and asked for the
                child's data to be removed, or a child's own
                request from their Account page. */}
            {!isDemo && (
              <div className="border-t border-surface-border pt-3">
                {deletingId !== s.id ? (
                  <button
                    type="button"
                    onClick={() => { setDeletingId(s.id); setDeleteText(""); setDeleteError(null); }}
                    className="text-[12px] font-semibold text-red-700 dark:text-red-300 hover:underline"
                  >
                    {tr("Delete permanently…")}
                  </button>
                ) : (
                  <div className="space-y-2">
                    <p className="text-[12px] text-ink leading-relaxed">
                      {tr("This deletes {value}'s record, attendance, lessons, plans, messages and sign-in for good. To keep their history, untick Active instead. Type", { value: s.name.split(" ")[0] })}{" "}
                      <span className="font-semibold">{s.name}</span>{" "}{tr("to confirm.")}
                    </p>
                    <input
                      value={deleteText}
                      onChange={(e) => setDeleteText(e.target.value)}
                      placeholder={s.name}
                      className="w-full bg-surface-card border border-red-300 dark:border-red-800/60 rounded-xl px-3 py-2 text-sm text-ink focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => deleteStudent(s)}
                        disabled={deleteBusy || deleteText.trim().toLowerCase() !== s.name.trim().toLowerCase()}
                        className="btn btn-destructive text-[12.5px] disabled:opacity-40"
                      >
                        {deleteBusy ? tr("Deleting…") : tr("Delete permanently")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingId(null)}
                        className="text-[12.5px] font-semibold text-ink-muted hover:text-ink px-2"
                      >
                        {tr("Keep")}
                      </button>
                    </div>
                    {deleteError && <p className="text-[11.5px] text-red-700 dark:text-red-300">{deleteError}</p>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="max-w-5xl mx-auto pb-20 space-y-4 pt-2">
      <PortalHero
        eyebrow={tr("Roster")}
        title={tr("Students")}
        meta={[tr("{count} total", { count: students.length }), tr("{count} active", { count: activeCount }), tr("{count} halaqa|{count} halaqas", { count: halaqas.length })]}
      />

      {schoolSlug && (
        <div className="card-quiet p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">{tr("Student sign-in")}</p>
            <p className="text-[13px] text-ink mt-1">
              {tr("School code:")}{" "}<span className="font-mono font-semibold">{schoolSlug}</span>
            </p>
            <p className="text-[11.5px] text-ink-muted mt-0.5 leading-relaxed">
              {tr("Students type this code once in the MyDiiwaan app, or open the sign-in link. Then they tap their name and enter their PIN.")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const link = `${window.location.origin}/login?school=${schoolSlug}`;
              navigator.clipboard?.writeText(link).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }).catch(() => {});
            }}
            className="btn btn-secondary flex-shrink-0 text-[12.5px]"
          >
            {copied ? tr("Copied") : tr("Copy sign-in link")}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tr("Search students or parents…")}
          className="basis-full sm:basis-auto flex-1 min-w-[180px] min-h-11 bg-surface-card border border-surface-border rounded-2xl px-4 text-sm text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/40 transition"
        />
        {!isDemo && (
          <button
            type="button"
            onClick={() => { setShowImport((v) => !v); setShowForm(false); }}
            aria-expanded={showImport}
            className="btn btn-secondary flex-shrink-0"
          >
            {tr("Import from a spreadsheet")}
          </button>
        )}
        <button
          type="button"
          onClick={downloadList}
          disabled={exporting}
          className="btn btn-secondary flex-shrink-0 disabled:opacity-50"
        >
          {exporting ? tr("Getting them…") : tr("Download the list")}
        </button>
        <button
          type="button"
          onClick={() => { setShowForm((v) => !v); setShowImport(false); }}
          className="btn btn-primary flex-shrink-0"
        >
          {showForm ? tr("Cancel") : tr("+ Add student")}
        </button>
      </div>

      {graded && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            aria-label={tr("Grade")}
            className="bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-[13px] text-ink"
          >
            <option value="">{tr("Every grade")}</option>
            {GRADES.map((g) => (
              <option key={g} value={g}>
                {gradeLabel(g)}
              </option>
            ))}
          </select>
          {campuses.length > 0 && (
            <select
              value={campusFilter}
              onChange={(e) => setCampusFilter(e.target.value)}
              aria-label={tr("Campus")}
              className="bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-[13px] text-ink"
            >
              <option value="">{tr("Both campuses")}</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="none">{studentCampusReady ? tr("No campus yet") : tr("No teacher yet")}</option>
            </select>
          )}
          <button
            type="button"
            aria-pressed={unplacedOnly}
            onClick={() => setUnplacedOnly((v) => !v)}
            className={`rounded-xl border px-3 py-2 text-[13px] font-semibold transition-colors ${
              unplacedOnly
                ? "border-amber-700 bg-amber-700 text-white"
                : "border-surface-border bg-surface-card text-ink hover:border-amber-700"
            }`}
          >
            {tr("Without a teacher only")}
          </button>
        </div>
      )}

      {!isDemo && schoolId && <WeeklyReportsCard schoolId={schoolId} graded={graded} />}

      {!isDemo && schoolId && ready && <LongInactiveCard onRemoved={() => loadRealStudents()} />}

      {!isDemo && schoolId && ready && (
        <StudentPins
          schoolName={schoolName}
          refreshKey={students.length}
          placeOf={(id) => {
            const s = students.find((x) => x.id === id);
            const h = s ? studentHalaqa(s) : undefined;
            return [graded && s?.grade !== undefined ? gradeLabel(s.grade) : null, h ? halaqaInGrade(h) : null].filter(Boolean).join(" · ");
          }}
          onDone={() => loadRealStudents()}
        />
      )}

      {showImport && (
        <StudentImport
          graded={graded}
          campuses={campuses}
          halaqas={halaqas}
          schoolName={schoolName}
          onDone={() => {
            loadRealStudents();
            loadRealHalaqas().then(setHalaqas);
            loadSchoolShape(supabase, schoolId).then((shape) => setCampuses(shape.campuses));
          }}
          onClose={() => setShowImport(false)}
        />
      )}

      {showForm && (
        <form onSubmit={addStudent} className="card-quiet p-5 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-ink mb-2">{tr("Full name *")}</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={tr("e.g. Zainab Ali")}
              className={bigField}
            />
          </div>
          <div className={graded ? "grid grid-cols-2 gap-3" : ""}>
            {graded && (
              <label className="block">
                <span className="block text-sm font-semibold text-ink mb-2">{tr("Grade *")}</span>
                <select
                  value={newGrade}
                  onChange={(e) => {
                    setNewGrade(e.target.value);
                    setNewHalaqa("");
                  }}
                  className={bigField}
                >
                  <option value="">{tr("Choose…")}</option>
                  {GRADES.map((g) => (
                    <option key={g} value={g}>
                      {gradeLabel(g)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {studentCampusReady && campuses.length > 1 && (
              <label className="block">
                <span className="block text-sm font-semibold text-ink mb-2">{tr("Campus")}</span>
                <select value={newCampus} onChange={(e) => setNewCampus(e.target.value)} className={bigField}>
                  <option value="">{tr("Not set")}</option>
                  {campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className="block text-sm font-semibold text-ink mb-2">{graded ? tr("Teacher") : tr("Halaqa *")}</span>
              <select
                value={newHalaqa}
                onChange={(e) => setNewHalaqa(e.target.value)}
                disabled={graded && newGrade === ""}
                className={`${bigField} disabled:opacity-50`}
              >
                <option value="">{graded ? (newGrade === "" ? tr("Choose the grade first") : tr("Not yet")) : tr("Select a halaqa")}</option>
                {halaqaOptions(newGrade)}
              </select>
            </label>
          </div>
          {formError && <p className="text-xs text-red-600 dark:text-red-400">{formError}</p>}
          <button
            type="submit"
            disabled={!newName.trim() || (graded ? newGrade === "" : !newHalaqa) || saving}
            className="btn btn-primary w-full rounded-2xl disabled:opacity-40"
          >
            {saving ? tr("Adding…") : tr("Add student")}
          </button>
        </form>
      )}

      {!isDemo && ready && studentCampusReady && campuses.length > 1 && (() => {
        const noCampus = students.filter((s) => s.active !== false && !campusOfStudent(s));
        if (noCampus.length === 0) return null;
        return (
          <section className="rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-950/25 dark:border-amber-800/40 p-4 flex flex-wrap items-center gap-3" data-section="no-campus">
            <p className="text-[13px] text-ink flex-1 min-w-[14rem]">
              {tr("{count} student has no campus yet. If they're all at one campus, put them there in one go — or set each one's campus with|{count} students have no campus yet. If they're all at one campus, put them there in one go — or set each one's campus with", { count: <strong>{noCampus.length}</strong>, n: noCampus.length })}{" "}<em>{tr("Assign to a teacher")}</em>.
            </p>
            <div className="flex flex-wrap gap-2">
              {campuses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={campusBusy}
                  onClick={async () => {
                    if (!window.confirm(tr("Put all {count} students with no campus at {name}?", { count: noCampus.length, name: c.name }))) return;
                    setCampusBusy(true);
                    try {
                      await setCampusFor(noCampus.map((s) => s.id), c.id);
                      await loadRealStudents();
                    } catch (err) {
                      window.alert(err instanceof Error ? tr(err.message) : tr("That didn't save. Please try again."));
                    } finally {
                      setCampusBusy(false);
                    }
                  }}
                  className="text-[13px] font-semibold px-3.5 py-2 rounded-xl bg-brand-navy text-white disabled:opacity-40"
                >
                  {campusBusy ? tr("Saving…") : tr("All at {name}", { name: c.name })}
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      {graded && ready && gradeSummary.length > 0 && (
        <SectionCard
          title={tr("Grades")}
          note={tr("{unplaced} without a teacher", { unplaced: gradeSummary.reduce((n, g) => n + g.unplaced, 0) })}
        >
          <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2" data-section="grades">
            {gradeSummary.map((g) => {
              const on = gradeFilter === String(g.grade);
              return (
                <button
                  key={g.grade}
                  type="button"
                  onClick={() => setGradeFilter(on ? "" : String(g.grade))}
                  aria-pressed={on}
                  className={`text-start rounded-2xl border px-3 py-2.5 transition-colors ${
                    on ? "border-brand-navy bg-brand-navy text-white" : "border-surface-border bg-surface-card hover:border-brand-navy"
                  }`}
                >
                  <span className="block text-[13.5px] font-semibold">{gradeLabel(g.grade)}</span>
                  {/* One fact to a line: a narrow card never breaks "0 teachers" in two. */}
                  <span className={`block text-[11px] whitespace-nowrap ${on ? "text-white/80" : "text-ink-muted"}`}>
                    {tr("{count} student|{count} students", { count: g.students })}
                  </span>
                  <span className={`block text-[11px] whitespace-nowrap ${on ? "text-white/80" : "text-ink-muted"}`}>
                    {tr("{count} teacher|{count} teachers", { count: g.halaqas })}
                  </span>
                  {g.unplaced > 0 && (
                    <span className={`block text-[11px] font-semibold ${on ? "text-amber-200" : "text-amber-700 dark:text-amber-300"}`}>
                      {tr("{unplaced} without a teacher", { unplaced: g.unplaced })}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {gradeFilter !== "" && (
            <button type="button" onClick={() => setGradeFilter("")} className="mt-3 text-[12px] font-semibold text-ink-muted hover:text-ink underline">
              {tr("Show every grade")}
            </button>
          )}
        </SectionCard>
      )}

      {!ready ? (
        <SectionCard title={tr("All students")}>
          <LoadingNote />
        </SectionCard>
      ) : filtered.length === 0 ? (
        <SectionCard title={tr("All students")} note={tr("0 shown")}>
          <EmptyNote>{students.length === 0 ? tr("No students yet.") : unplacedOnly && !search.trim() ? tr("Every student here has a teacher.") : tr("No students match that search.")}</EmptyNote>
        </SectionCard>
      ) : byGrade ? (
        byGrade.map(({ grade, students: inGrade }) => (
          <SectionCard
            key={grade}
            title={gradeLabel(grade)}
            note={
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-2">
                {tr("{count} student|{count} students", { count: inGrade.length })}
                {/* The grade's actions as buttons, not the note's small capitals. */}
                {!isDemo && (
                  <>
                    {halaqasFor(String(grade)).length === 0 && teachers.length === 0 ? (
                      <Link href="/admin/halaqas" className={`${GRADE_ACTION} border-brand-navy text-brand-navy dark:border-brand-gold dark:text-brand-gold hover:bg-brand-navy hover:text-white`}>
                        {tr("Add teachers for this grade")}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startAssigning(assignGrade === grade ? null : grade)}
                        aria-pressed={assignGrade === grade}
                        className={`${GRADE_ACTION} ${
                          assignGrade === grade
                            ? "border-brand-navy bg-brand-navy text-white"
                            : "border-brand-navy text-brand-navy dark:border-brand-gold dark:text-brand-gold hover:bg-brand-navy hover:text-white dark:hover:bg-brand-gold dark:hover:text-brand-navy"
                        }`}
                      >
                        {assignGrade === grade ? tr("Done") : tr("Assign to a teacher")}
                      </button>
                    )}
                  </>
                )}
                {reportsReady && (
                  <>
                    <button
                      type="button"
                      onClick={() => setGradeReports(grade, !gradeAllOn(grade))}
                      disabled={gradeBusy !== null}
                      className={`${GRADE_ACTION} border-surface-border text-ink-muted hover:text-ink hover:border-ink-muted disabled:opacity-50`}
                    >
                      {gradeBusy === grade ? tr("Saving…") : gradeAllOn(grade) ? tr("Weekly reports off for this grade") : tr("Weekly reports on for this grade")}
                    </button>
                  </>
                )}
              </span>
            }
          >
            {assignGrade === grade ? (
              <div className="space-y-3" data-section="assign">
                {/* While students are ticked, a bar stays at the foot of the
                    screen so one teacher can be given to all of them without
                    scrolling back up a long grade. */}
                {picked.size > 0 && (
                  <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] md:bottom-0 z-40 md:start-60 px-3 pb-3 pointer-events-none" data-section="bulk-bar">
                    <div className="max-w-3xl mx-auto pointer-events-auto rounded-2xl border border-emerald-500/50 bg-surface-card shadow-2xl p-3 flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-semibold text-ink">
                        {tr("{count} ticked", { count: picked.size })}
                      </span>
                      <select
                        value={assignTo}
                        onChange={(e) => setAssignTo(e.target.value)}
                        aria-label={tr("Teacher for everyone ticked")}
                        className="flex-1 min-w-[10rem] bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-[13px] text-ink"
                      >
                        <option value="">{tr("Choose a teacher…")}</option>
                        {teachers.map((t) => (
                          <option key={t.id} value={`t:${t.id}`}>
                            {t.name}
                          </option>
                        ))}
                        <option value="__none">{tr("No teacher (take them out)")}</option>
                      </select>
                      <button
                        type="button"
                        onClick={assignPicked}
                        disabled={!assignTo || assignBusy}
                        className="gradient-emerald text-white text-[13px] font-semibold px-4 py-2 rounded-xl disabled:opacity-40"
                      >
                        {assignBusy ? tr("Saving…") : tr("Give the {count} student this teacher|Give all {count} students this teacher", { count: picked.size })}
                      </button>
                      <button type="button" onClick={() => setPicked(new Set())} className="text-[12px] font-semibold text-ink-muted underline">
                        {tr("Clear")}
                      </button>
                    </div>
                  </div>
                )}
                <div
                  className={`rounded-2xl border p-3 space-y-2.5 ${
                    picked.size > 0 ? "border-emerald-500/50 bg-surface-card" : "border-surface-border bg-surface-bg-warm"
                  }`}
                  data-section="bulk-teacher"
                >
                  <p className="text-[12.5px] font-semibold text-ink">
                    {picked.size > 0
                      ? tr("{count} student ticked — choose one teacher for them:|{count} students ticked — choose one teacher for them all:", { count: picked.size })
                      : tr("Tick students below to give them one teacher together.")}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={assignTo}
                      onChange={(e) => setAssignTo(e.target.value)}
                      aria-label={tr("Teacher or halaqa to put them with")}
                      className="bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-[13px] text-ink max-w-full"
                    >
                      <option value="">{tr("Choose a teacher or halaqa…")}</option>
                      {teachers.length > 0 && (
                        <optgroup label={tr("Teachers")}>
                          {teachers.map((t) => (
                            <option key={t.id} value={`t:${t.id}`}>
                              {t.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {halaqasFor(String(grade)).some((h) => !h.teacherId) && (
                        <optgroup label={tr("{gradeLabel}: halaqas without a teacher", { gradeLabel: gradeLabel(grade) })}>
                          {halaqasFor(String(grade)).filter((h) => !h.teacherId).map((h) => (
                            <option key={h.id} value={h.id}>
                              {halaqaInGrade(h)}
                              {teacherName(h.teacherId) && teacherName(h.teacherId) !== h.name ? ` (${teacherName(h.teacherId)})` : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <option value="__none">{tr("No teacher (take them out)")}</option>
                    </select>
                    {assignTo.startsWith("t:") && campuses.length > 1 && (
                      <select
                        value={assignCampus}
                        onChange={(e) => setAssignCampus(e.target.value)}
                        aria-label={tr("Campus")}
                        className="bg-surface-card border border-surface-border rounded-xl px-3 py-2 text-[13px] text-ink"
                      >
                        {campuses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={assignPicked}
                      disabled={picked.size === 0 || !assignTo || assignBusy}
                      className="gradient-emerald text-white text-[13px] font-semibold px-4 py-2 rounded-xl disabled:opacity-40"
                    >
                      {assignBusy
                        ? tr("Saving…")
                        : picked.size > 0
                          ? tr("Give the {count} student this teacher|Give all {count} students this teacher", { count: picked.size })
                          : tr("Assign")}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[12px] font-semibold text-ink-muted">
                    <button type="button" onClick={() => setPicked(new Set(inGrade.filter((s) => !studentHalaqa(s)).map((s) => s.id)))} className="hover:text-ink underline">
                      {tr("Select those without a teacher")}
                    </button>
                    <button type="button" onClick={() => setPicked(new Set(inGrade.map((s) => s.id)))} className="hover:text-ink underline">
                      {tr("Select all")}
                    </button>
                    {picked.size > 0 && (
                      <button type="button" onClick={() => setPicked(new Set())} className="hover:text-ink underline">
                        {tr("Clear")}
                      </button>
                    )}
                  </div>
                  {studentCampusReady && campuses.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className="text-ink-muted">{tr("Or set their campus:")}</span>
                      {campuses.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          disabled={picked.size === 0 || assignBusy}
                          onClick={async () => {
                            setAssignBusy(true);
                            setAssignNote(null);
                            try {
                              await setCampusFor([...picked], c.id);
                              await loadRealStudents();
                              setAssignNote(tr("{count} student set to {name}.|{count} students set to {name}.", { count: picked.size, name: c.name }));
                              setPicked(new Set());
                            } catch (err) {
                              setAssignNote(err instanceof Error ? tr(err.message) : tr("That didn't save. Please try again."));
                            } finally {
                              setAssignBusy(false);
                            }
                          }}
                          className="font-semibold px-2.5 py-1 rounded-lg border border-surface-border bg-surface-card hover:border-brand-navy disabled:opacity-40"
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="text-[11.5px] text-ink-muted">
                    {tr("Choose each student's teacher on their row — or tap several to select them and give them one teacher together. In this school the teacher is the halaqa: a teacher new to {gradeLabel} gets one in their name.", { gradeLabel: gradeLabel(grade) })}
                  </p>
                  {assignNote && <p className="text-[12.5px] text-ink">{assignNote}</p>}
                </div>
                <ul className="divide-y divide-surface-border -my-1">
                  {inGrade.map((s) => {
                    const h = studentHalaqa(s);
                    return (
                      <li key={s.id} className={`flex items-center gap-2 px-2 -mx-2 rounded-xl transition-colors ${picked.has(s.id) ? "bg-emerald-50 dark:bg-emerald-950/30" : "hover:bg-surface-bg-warm"}`}>
                        <label className="flex flex-1 min-w-0 items-center gap-3 py-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={picked.has(s.id)}
                            onChange={() => togglePicked(s.id)}
                            aria-label={s.name}
                            className="w-4 h-4 accent-emerald-700 flex-shrink-0"
                          />
                          <span className="flex-1 min-w-0">
                            <span className={`block text-[13px] font-semibold [overflow-wrap:anywhere] ${s.active === false ? "text-ink-muted" : "text-ink"}`}>{s.name}</span>
                            <span className={`block text-[11px] ${h ? "text-ink-muted" : "text-amber-700 dark:text-amber-300 font-semibold"}`}>
                              {h ? halaqaInGrade(h) : [campusName(s.campusId), phrase("No teacher yet")].filter(Boolean).join(" · ")}
                              {s.parentNames && s.parentNames.length > 0 && <span className="font-normal text-ink-muted"> · {s.parentNames.join(", ")}</span>}
                            </span>
                          </span>
                        </label>
                        {/* This one student's teacher, straight from their row. */}
                        <select
                          value={h ? (h.teacherId ? `t:${h.teacherId}` : h.id) : ""}
                          onChange={(e) => placeOne(s, e.target.value, grade)}
                          disabled={assignBusy}
                          aria-label={tr("Teacher for {name}", { name: s.name })}
                          className="flex-shrink-0 w-40 sm:w-52 bg-surface-card border border-surface-border rounded-lg px-2 py-1.5 text-[12px] text-ink disabled:opacity-50"
                        >
                          <option value="">{tr("No teacher yet")}</option>
                          {teachers.map((t) => (
                            <option key={t.id} value={`t:${t.id}`}>
                              {t.name}
                            </option>
                          ))}
                          {halaqasFor(String(grade))
                            .filter((x) => !x.teacherId)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {halaqaInGrade(x)}
                              </option>
                            ))}
                        </select>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <ul className="divide-y divide-surface-border -my-1">{inGrade.map(renderStudent)}</ul>
            )}
          </SectionCard>
        ))
      ) : (
        <SectionCard title={tr("All students")} note={tr("{count} shown", { count: filtered.length })}>
          <ul className="divide-y divide-surface-border -my-1">{filtered.map(renderStudent)}</ul>
        </SectionCard>
      )}
      {record && <StudentRecord studentId={record.id} name={record.name} halaqa={record.place} onClose={() => setRecord(null)} />}
    </div>
  );
}
