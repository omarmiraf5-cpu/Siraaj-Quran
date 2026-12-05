import type { QuranicAssignment, HifzPortion, DailyRating } from "@/hooks/useQuranicAssignments";
import { currentLanguage } from "@/lib/i18n/current";
import { labels, phrase } from "@/lib/i18n/phrases";

// Sample data used to populate the portals before a school has real records
// in the database. Every screen draws from this one file so the same students
// and the same numbers appear whichever portal you are looking at.
//
// Dates are fixed rather than derived from today's date: these pages render on
// the server as well as the client, and a value that changes between the two
// causes a hydration mismatch.

export interface DemoStudent {
  id: string;
  name: string;
  halaqa: string;
  /** Absent means active — only ever written explicitly by the admin
      portal's deactivate action, so the seven seed students below don't
      all need touching. */
  active?: boolean;
  /** In a real school: the halaqa's own id, where its name may repeat
      across a school's grades and campuses. */
  halaqaId?: string;
  /** In a real school: the program halaqas (a Hifd program) they're in as
      well as their own halaqa — see programHalaqa.ts. */
  programs?: Array<{ id: string; name: string }>;
  /** In a halaqa several teachers share: which of them has this child (null: nobody yet, so all of them see them). */
  assignedTo?: string | null;
  /** In a school kept in grades: the grade they're in (0 is Kindergarten). */
  grade?: number;
  /** Whether their parents get the Friday report; false when the office has switched it off. */
  weeklyReport?: boolean;
  /** In a real school: the names of the parents linked to them. */
  parentNames?: string[];
  /** In a school with campuses: the campus they attend, whatever halaqa they're in. */
  campusId?: string | null;
}

export const DEMO_STUDENTS: DemoStudent[] = [
  { id: "s1", name: "Amina Hassan", halaqa: "Halaqa A" },
  { id: "s2", name: "Omar Warsame", halaqa: "Halaqa A" },
  { id: "s3", name: "Safia Abdi", halaqa: "Halaqa A" },
  { id: "s4", name: "Yusuf Ahmed", halaqa: "Halaqa B" },
  { id: "s5", name: "Hawa Mohamed", halaqa: "Halaqa B" },
  { id: "s6", name: "Ibrahim Osman", halaqa: "Halaqa B" },
  { id: "s7", name: "Fatuma Ali", halaqa: "Halaqa B" },
];

// Students the admin portal creates in the demo, kept in localStorage under
// this key. Merged into the roster everywhere a student list is drawn from
// — the teacher's assignment and attendance rosters included — the same
// way DEMO_CREATED_ASSIGNMENTS_KEY already works for assignments.
export const DEMO_CREATED_STUDENTS_KEY = "demo_created_students";
export const DEMO_STUDENT_OVERRIDES_KEY = "demo_student_overrides";

export type StudentOverride = Partial<Pick<DemoStudent, "name" | "halaqa" | "active">>;

export function withStudentOverride(
  s: DemoStudent,
  overrides: Record<string, StudentOverride>
): DemoStudent {
  const o = overrides[s.id];
  return o ? { ...s, ...o } : s;
}

export function allStudents(
  created: DemoStudent[] = [],
  overrides: Record<string, StudentOverride> = {}
): DemoStudent[] {
  return [...DEMO_STUDENTS, ...created].map((s) => withStudentOverride(s, overrides));
}

// ── Admin: teachers & halaqas ────────────────────────────────────────────
// Matches DEMO_ACCOUNTS.teacher.name (src/lib/demo.ts) — used to name a
// different teacher than the one a demo teacher login actually signs in
// as, which the parent-teacher messages thread made obvious.
export const DEMO_TEACHER_NAME = "Ms. Farah";

export interface DemoTeacher {
  id: string;
  name: string;
  email: string;
  active?: boolean;
  /** Runs the school, and teaches with that same login. */
  admin?: boolean;
  /** Teaches at another school too, with this same login. */
  otherSchools?: boolean;
}

// Every existing assignment and message uses teacher_id "t1", so that one
// has to stay Ms. Farah. A second, halaqa-less teacher exists so the admin
// roster has an "assign them to a halaqa" flow to demonstrate on day one
// instead of a list of exactly one name.
export const DEMO_TEACHERS: DemoTeacher[] = [
  { id: "t1", name: DEMO_TEACHER_NAME, email: "ms.farah@mydiiwaan.com" },
  { id: "t2", name: "Ustadh Bilal", email: "bilal@mydiiwaan.com" },
];

export const DEMO_CREATED_TEACHERS_KEY = "demo_created_teachers";
export const DEMO_TEACHER_OVERRIDES_KEY = "demo_teacher_overrides";

export type TeacherOverride = Partial<Pick<DemoTeacher, "name" | "email" | "active">>;

export function withTeacherOverride(
  t: DemoTeacher,
  overrides: Record<string, TeacherOverride>
): DemoTeacher {
  const o = overrides[t.id];
  return o ? { ...t, ...o } : t;
}

export function allTeachers(
  created: DemoTeacher[] = [],
  overrides: Record<string, TeacherOverride> = {}
): DemoTeacher[] {
  return [...DEMO_TEACHERS, ...created].map((t) => withTeacherOverride(t, overrides));
}

export function teacherName(id: string | null, teachers: DemoTeacher[] = DEMO_TEACHERS): string {
  if (!id) return "Unassigned";
  return teachers.find((t) => t.id === id)?.name ?? "Unknown";
}

export interface DemoHalaqa {
  id: string;
  /** Matches DemoStudent.halaqa — a plain name rather than a foreign key,
      since that field already exists everywhere a student's halaqa is
      shown and re-keying it to an id would touch every one of those. */
  name: string;
  teacherId: string | null;
  /** Its other teachers, when more than one teaches it (class_teachers). */
  coTeacherIds?: string[];
  schedule: string;
  /** In a school kept in grades: the grade it's for (0 is Kindergarten). */
  grade?: number;
  /** Other grades it takes as well, e.g. [9] for a halaqa of Grades 8 and 9. */
  alsoGrades?: number[];
  /** The campus it meets at, when the school has more than one. */
  campusId?: string | null;
}

export const DEMO_HALAQAS: DemoHalaqa[] = [
  { id: "h1", name: "Halaqa A", teacherId: "t1", schedule: "Sun–Thu · 4:00–5:30pm" },
  { id: "h2", name: "Halaqa B", teacherId: "t1", schedule: "Sun–Thu · 5:30–7:00pm" },
];

export const DEMO_CREATED_HALAQAS_KEY = "demo_created_halaqas";
export const DEMO_HALAQA_OVERRIDES_KEY = "demo_halaqa_overrides";

export type HalaqaOverride = Partial<Pick<DemoHalaqa, "name" | "teacherId" | "coTeacherIds" | "schedule">>;

/** Everyone who teaches a halaqa, its first teacher first. */
export function halaqaTeacherIds(h: Pick<DemoHalaqa, "teacherId" | "coTeacherIds">): string[] {
  return [...new Set([h.teacherId, ...(h.coTeacherIds ?? [])].filter((id): id is string => Boolean(id)))];
}

/** "Ms. Farah", "Ms. Farah & Ustadh Bilal", or "Unassigned". */
export function halaqaTeacherNames(h: Pick<DemoHalaqa, "teacherId" | "coTeacherIds">, teachers: DemoTeacher[] = DEMO_TEACHERS): string {
  const ids = halaqaTeacherIds(h);
  return ids.length === 0 ? "Unassigned" : ids.map((id) => teacherName(id, teachers)).join(" & ");
}

export function withHalaqaOverride(
  h: DemoHalaqa,
  overrides: Record<string, HalaqaOverride>
): DemoHalaqa {
  const o = overrides[h.id];
  return o ? { ...h, ...o } : h;
}

export function allHalaqas(
  created: DemoHalaqa[] = [],
  overrides: Record<string, HalaqaOverride> = {}
): DemoHalaqa[] {
  return [...DEMO_HALAQAS, ...created].map((h) => withHalaqaOverride(h, overrides));
}

export function studentsInHalaqa(halaqaName: string, students: DemoStudent[]): DemoStudent[] {
  return students.filter((s) => s.halaqa === halaqaName);
}

// The student whose own portal is being previewed.
export const DEMO_CURRENT_STUDENT = DEMO_STUDENTS[0];

export type AttendanceStatus = "present" | "late" | "absent" | "excused";

export interface AttendanceDay {
  date: string; // ISO, most recent first
  status: AttendanceStatus;
}

// Twenty school days, most recent first.
const DAYS = [
  "2026-08-12", "2026-08-11", "2026-08-10", "2026-08-07", "2026-08-06",
  "2026-08-05", "2026-08-04", "2026-08-03", "2026-07-31", "2026-07-30",
  "2026-07-29", "2026-07-28", "2026-07-27", "2026-07-24", "2026-07-23",
  "2026-07-22", "2026-07-21", "2026-07-20", "2026-07-17", "2026-07-16",
];

// One pattern per student, so each has a believable and distinct record
// rather than everyone looking identical.
const PATTERNS: Record<string, AttendanceStatus[]> = {
  s1: ["present","present","present","present","late","present","present","present","present","present","present","present","absent","present","present","present","late","present","present","present"],
  // Omar's last five school days are all absences — the run that sends his
  // parent and the office a notice, so the sample portal shows it.
  s2: ["absent","absent","absent","absent","absent","present","late","present","present","excused","present","present","present","late","present","present","present","present","absent","present"],
  s3: ["present","present","present","present","present","present","present","present","present","present","present","present","present","present","present","late","present","present","present","present"],
  s4: ["absent","absent","late","present","present","late","present","absent","present","present","late","present","present","present","absent","present","present","late","present","present"],
  s5: ["present","present","late","present","present","present","excused","excused","present","present","present","late","present","present","present","present","present","absent","present","late"],
  s6: ["present","present","present","late","present","present","present","present","late","present","absent","present","present","present","present","present","late","present","present","present"],
  s7: ["late","present","present","present","present","absent","present","present","present","late","present","present","excused","present","present","present","present","present","late","present"],
};

export const DEMO_ATTENDANCE: Record<string, AttendanceDay[]> = Object.fromEntries(
  DEMO_STUDENTS.map((s) => [
    s.id,
    DAYS.map((date, i) => ({ date, status: PATTERNS[s.id][i] })),
  ])
);

export interface AttendanceSummary {
  present: number;
  late: number;
  absent: number;
  excused: number;
  total: number;
  rate: number; // percent of days present or late
}

export function summariseAttendance(days: AttendanceDay[]): AttendanceSummary {
  const count = (s: AttendanceStatus) => days.filter((d) => d.status === s).length;
  const present = count("present");
  const late = count("late");
  const absent = count("absent");
  const excused = count("excused");
  const total = days.length;
  // Excused days are not counted against a student, so they leave the
  // denominator rather than lowering the rate.
  const assessed = total - excused;
  return {
    present,
    late,
    absent,
    excused,
    total,
    rate: assessed > 0 ? Math.round(((present + late) / assessed) * 100) : 0,
  };
}

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  late: "Late",
  absent: "Absent",
  excused: "Excused",
};

// Solid fills for dots and the day strip, where a tinted chip would disappear.
export const ATTENDANCE_DOT: Record<AttendanceStatus, string> = {
  present: "bg-attend-present",
  late: "bg-attend-late",
  absent: "bg-attend-absent",
  excused: "bg-attend-excused",
};

// Tailwind classes per status, shared so the three portals agree on colour.
export const ATTENDANCE_STYLES: Record<AttendanceStatus, string> = {
  present: "bg-attend-present-bg text-attend-present-ink",
  late: "bg-attend-late-bg text-attend-late-ink",
  absent: "bg-attend-absent-bg text-attend-absent-ink",
  excused: "bg-attend-excused-bg text-attend-excused-ink",
};

// Assignments shaped exactly like the ones the API returns, so a screen can
// fall back to these without any special casing beyond choosing the source.
function assignment(
  id: string,
  studentId: string,
  portion: HifzPortion,
  surah: number,
  from: number,
  to: number,
  status: QuranicAssignment["status"],
  level: number,
  due: string | null,
  assigned: string,
  notes: string | null,
  rating: DailyRating | null = null,
  surahEnd: number = surah
): QuranicAssignment {
  return {
    id,
    student_id: studentId,
    teacher_id: "t1",
    surah,
    ayah_start: from,
    surah_end: surahEnd,
    ayah_end: to,
    portion,
    assigned_at: assigned,
    due_date: due,
    status,
    memorization_level: level,
    daily_rating: rating,
    teacher_notes: notes,
    student_notes: null,
    created_at: assigned,
    updated_at: assigned,
  };
}

// Every student carries all three portions, which is how a maktab actually
// runs: a new lesson to learn, the recent ground to keep warm, and the older
// ground cycled so it is not lost. The old revision is deliberately the
// largest range and the new lesson the smallest.
//
// A hifz student here works backward through the mushaf from An-Nas (114)
// toward Al-Fatihah, so surah number only ever falls as they progress: the
// old revision — settled longest ago, closest to where they started — is
// always the highest surah number of the three, the new lesson — today's
// frontier, furthest toward the front of the mushaf — is always the lowest,
// and recent revision sits in between.
export const DEMO_ASSIGNMENTS: QuranicAssignment[] = [
  // Amina Hassan — finished Juz Amma down to An-Naba, now starting Al-Mulk,
  // one of the first surahs commonly taught right after Juz Amma.
  assignment("a1", "s1", "new", 67, 1, 30, "in_progress", 60, "2026-08-20", "2026-08-12",
    "Careful with the madd in ayah 13 — hold it the full six counts.", "good"),
  assignment("a2", "s1", "recent", 78, 1, 20, "needs_review", 45, "2026-08-14", "2026-08-10",
    "Revise ayahs 8 to 12, the endings are running together.", "weak"),
  assignment("a3", "s1", "old", 79, 1, 46, "completed", 100, "2026-08-16", "2026-07-30",
    "Beautifully held. This one is settled.", "excellent"),

  // Omar Warsame — settled the end of Juz Amma, now working through Ar-Rahman.
  assignment("a4", "s2", "new", 55, 1, 25, "in_progress", 35, "2026-08-20", "2026-08-12", null, null),
  assignment("a5", "s2", "recent", 80, 1, 42, "assigned", 0, "2026-08-18", "2026-08-11",
    "Listen to the recitation twice before you start.", null),
  assignment("a6", "s2", "old", 81, 1, 29, "completed", 95, "2026-08-17", "2026-07-28",
    "Excellent tajweed throughout.", "excellent"),

  // Safia Abdi — settled Al-Waqi'ah, now working back through Ar-Rahman
  // toward Ya-Sin.
  assignment("a7", "s3", "new", 36, 1, 25, "assigned", 0, "2026-08-21", "2026-08-12", null, null),
  assignment("a8", "s3", "recent", 55, 1, 35, "in_progress", 55, "2026-08-19", "2026-08-09", null, "good"),
  assignment("a9", "s3", "old", 56, 1, 96, "completed", 100, "2026-08-16", "2026-07-27",
    "Al-Waqi'ah is solid. Keep it in the weekly cycle.", "excellent"),

  // Yusuf Ahmed
  assignment("a10", "s4", "new", 2, 255, 257, "in_progress", 70, "2026-08-18", "2026-08-12",
    "Ayat al-Kursi — focus on the stops.", "very_good"),
  assignment("a11", "s4", "recent", 18, 1, 10, "needs_review", 40, "2026-08-15", "2026-08-08",
    "The first ten of Al-Kahf need another week.", "weak"),
  assignment("a12", "s4", "old", 78, 1, 40, "completed", 90, "2026-08-17", "2026-07-29", null, "very_good"),

  // Hawa Mohamed
  assignment("a13", "s5", "new", 18, 1, 10, "assigned", 0, "2026-08-22", "2026-08-12", null, null),
  assignment("a14", "s5", "recent", 19, 1, 15, "in_progress", 45, "2026-08-19", "2026-08-10", null, "good"),
  assignment("a15", "s5", "old", 67, 1, 30, "completed", 100, "2026-08-16", "2026-07-31",
    "Held well. Recite it to your parents this week.", "excellent"),

  // Ibrahim Osman — settled An-Naba and Qaf, now on Al-Hujurat.
  assignment("a16", "s6", "new", 49, 1, 8, "in_progress", 60, "2026-08-20", "2026-08-12", null, "good"),
  assignment("a17", "s6", "recent", 50, 1, 45, "completed", 95, "2026-08-15", "2026-08-07",
    "Very strong. A little more fluency on ayah 11.", "excellent"),
  assignment("a18", "s6", "old", 78, 1, 40, "completed", 100, "2026-08-17", "2026-07-29", null, "excellent"),

  // Fatuma Ali — settled At-Tin and Ad-Duha, now on Al-A'la.
  assignment("a19", "s7", "new", 87, 1, 11, "needs_review", 55, "2026-08-16", "2026-08-12",
    "Good effort — practise the last three ayahs again.", "weak"),
  assignment("a20", "s7", "recent", 93, 1, 11, "in_progress", 70, "2026-08-19", "2026-08-10", null, "very_good"),
  assignment("a21", "s7", "old", 95, 1, 8, "completed", 100, "2026-08-17", "2026-07-30", null, "excellent"),
];

// Assignments a teacher creates while browsing without a real Supabase
// session, kept in localStorage under this key. Read by every portal that
// shows an assignment, not just the teacher's own page — a parent or
// student who can't see what was just assigned would make the whole demo
// look broken.
export const DEMO_CREATED_ASSIGNMENTS_KEY = "demo_created_assignments";

export function demoAssignmentsFor(
  studentId: string,
  extra: QuranicAssignment[] = []
): QuranicAssignment[] {
  return [...extra, ...DEMO_ASSIGNMENTS].filter((a) => a.student_id === studentId);
}

// ── Daily rating ─────────────────────────────────────────────────────────
// What a teacher grades today's recitation as, read before any percentage.
export const DAILY_RATING_ORDER: DailyRating[] = ["excellent", "very_good", "good", "weak", "not_recited"];

export const DAILY_RATING_LABELS: Record<DailyRating, string> = {
  excellent: "Excellent",
  very_good: "Very good",
  good: "Good",
  weak: "Weak",
  not_recited: "Did not recite",
};

export const DAILY_RATING_STYLES: Record<DailyRating, string> = {
  excellent: "bg-green-100 dark:bg-green-950/30 text-green-700 dark:text-green-300",
  very_good: "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300",
  good: "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300",
  weak: "bg-red-100 dark:bg-red-950/30 text-red-700 dark:text-red-300",
  not_recited: "bg-slate-200 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300",
};

// Solid fills for the calendar dots, where a tinted pill would disappear.
export const DAILY_RATING_DOT: Record<DailyRating, string> = {
  excellent: "bg-green-600",
  very_good: "bg-emerald-500",
  good: "bg-amber-500",
  weak: "bg-red-600",
  not_recited: "bg-slate-400",
};

/**
 * Merges a teacher's demo-mode edit (set via localStorage, since the sample
 * assignments themselves are static data) on top of an assignment. Applied
 * the same way in every portal so an edited rating shows everywhere.
 */
export type AssignmentOverride = Partial<
  Pick<QuranicAssignment, "daily_rating" | "teacher_notes" | "status" | "memorization_level">
> & {
  /** Deleted by the teacher: the sample assignments are static, so they are hidden rather than removed. */
  deleted?: boolean;
};

export function withOverride(
  a: QuranicAssignment,
  overrides: Record<string, AssignmentOverride>
): QuranicAssignment {
  const o = overrides[a.id];
  return o ? { ...a, ...o } : a;
}

// The date every portal treats as "today": the most recent day in the register.
// Fixed rather than read from the clock, for the same hydration reason as the
// dates above — and shared, because the portals used to disagree by a day, so
// the same assignment read "due tomorrow" to a student and "due today" to a
// parent.
export const DEMO_TODAY = DAYS[0];

const DAY_MS = 86_400_000;

/** Days from today to an ISO date; negative is in the past. */
export function daysFromToday(iso: string): number {
  return Math.round(
    (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${DEMO_TODAY}T00:00:00Z`)) / DAY_MS
  );
}

export interface DueLabel {
  text: string;
  /** Due within three days, or already past. */
  urgent: boolean;
  overdue: boolean;
}

export function dueLabel(due: string | null): DueLabel | null {
  if (!due) return null;
  const days = daysFromToday(due);
  if (days < 0) {
    const n = Math.abs(days);
    return { text: phrase("{count} day overdue|{count} days overdue", { count: n }), urgent: true, overdue: true };
  }
  if (days === 0) return { text: phrase("Due today"), urgent: true, overdue: false };
  if (days === 1) return { text: phrase("Due tomorrow"), urgent: true, overdue: false };
  return { text: phrase("Due in {count} days", { count: days }), urgent: days <= 3, overdue: false };
}

// ── The three daily portions ────────────────────────────────────────────
// Ordered as they are recited in the halaqa: the new lesson first while the
// student is freshest, then the recent ground, then the old.
export const HIFZ_PORTIONS: HifzPortion[] = ["new", "recent", "old"];

export const PORTION_LABELS: Record<HifzPortion, string> = labels({
  new: "New lesson",
  recent: "Recent revision",
  old: "Old revision",
});

// Shown beside the English heading; in Arabic the heading already is the
// Arabic, so this goes quiet rather than say it twice.
export const PORTION_ARABIC: Record<HifzPortion, string> = {
  new: "الدَّرْسُ الْجَدِيدُ",
  recent: "الْمُرَاجَعَةُ الْقَرِيبَةُ",
  old: "الْمُرَاجَعَةُ الْبَعِيدَةُ",
};
for (const k of Object.keys(PORTION_ARABIC) as HifzPortion[]) {
  const arabic = PORTION_ARABIC[k];
  Object.defineProperty(PORTION_ARABIC, k, { enumerable: true, get: () => (currentLanguage() === "ar" ? "" : arabic) });
}

/** What each portion is for, in a line. */
export const PORTION_BLURB: Record<HifzPortion, string> = labels({
  new: "Today's new memorisation.",
  recent: "What was learnt lately, kept warm.",
  old: "Older ground, cycled so it is not lost.",
});

export function assignmentsByPortion(
  assignments: QuranicAssignment[]
): Record<HifzPortion, QuranicAssignment[]> {
  return {
    new: assignments.filter((a) => a.portion === "new"),
    recent: assignments.filter((a) => a.portion === "recent"),
    old: assignments.filter((a) => a.portion === "old"),
  };
}

export const ASSIGNMENT_LABELS: Record<QuranicAssignment["status"], string> = labels({
  assigned: "To start",
  in_progress: "In progress",
  completed: "Completed",
  needs_review: "Needs review",
});

// Status chips, shared so an assignment looks the same in every portal.
export const ASSIGNMENT_STYLES: Record<QuranicAssignment["status"], string> = {
  assigned: "bg-blue-100 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300",
  in_progress: "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300",
  completed: "bg-green-100 dark:bg-green-950/30 text-green-700 dark:text-green-300",
  needs_review: "bg-red-100 dark:bg-red-950/30 text-red-700 dark:text-red-300",
};

/** The children a signed-in parent can see. Two, so the switcher is visible. */
export const DEMO_CHILDREN = DEMO_STUDENTS.slice(0, 2);

export function studentName(id: string, roster: DemoStudent[] = DEMO_STUDENTS): string {
  return roster.find((s) => s.id === id)?.name ?? "Student";
}

export function initials(name: string): string {
  return name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase();
}

const WEEKDAYS = ["Sun.", "Mon.", "Tue.", "Wed.", "Thu.", "Fri.", "Sat."];
export const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
export const MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.",
                "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];

const WEEKDAYS_SO = ["Axad", "Isniin", "Talaado", "Arbaco", "Khamiis", "Jimco", "Sabti"];
const MONTHS_SO = ["Jannaayo", "Febraayo", "Maarso", "Abriil", "Maayo", "Juun",
                "Luuliyo", "Agoosto", "Sebtembar", "Oktoobar", "Nofembar", "Diisembar"];

const WEEKDAYS_FR = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin",
                "juil.", "août", "sept.", "oct.", "nov.", "déc."];

const WEEKDAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
                "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

// Built by hand rather than with toLocaleDateString: Node and the browser ship
// different ICU builds, and the same call returned "Thu, 13 Aug" on the server
// against "Thu 13 Aug" in the browser, which React reports as a hydration
// mismatch. Reading the parts in UTC keeps it stable everywhere. `lang`
// defaults to English so the ~20 call sites that haven't been threaded
// through with the current language yet keep working unchanged.
export function formatDay(iso: string, lang: "en" | "so" | "ar" | "fr" = currentLanguage()): string {
  const d = new Date(iso + "T00:00:00Z");
  const day = d.getUTCDay();
  const date = d.getUTCDate();
  const month = d.getUTCMonth();
  if (lang === "so") return `${WEEKDAYS_SO[day]}, ${date} ${MONTHS_SO[month]}`;
  if (lang === "ar") return `${WEEKDAYS_AR[day]}، ${date} ${MONTHS_AR[month]}`;
  if (lang === "fr") return `${WEEKDAYS_FR[day]} ${date} ${MONTHS_FR[month]}`;
  return `${WEEKDAYS[day]} ${date} ${MONTHS[month]}`;
}

// ── Parent ↔ teacher communication ──────────────────────────────────────
// One thread per student, shared by that student's parent and the teacher.
// An "absence" message carries a specific date rather than free text, so it
// shows up distinctly from a general concern.

export type MessageAuthor = "parent" | "teacher";
export type MessageKind = "message" | "absence";

export interface ThreadMessage {
  id: string;
  student_id: string;
  author: MessageAuthor;
  author_name: string;
  kind: MessageKind;
  /** Who a teacher's message is for. Missing means the parent, as ever. */
  audience?: "parent" | "student";
  body: string;
  /** ISO date, only set when kind is "absence". */
  absence_date?: string;
  /** ISO datetime. */
  created_at: string;
}

export const DEMO_MESSAGES: ThreadMessage[] = [
  {
    id: "m1",
    student_id: "s1",
    author: "parent",
    author_name: "Amina's parent",
    kind: "message",
    body: "Salaam ustadh, Amina says the new lesson felt quite long this week — is that expected?",
    created_at: "2026-08-11T18:20:00Z",
  },
  {
    id: "m2",
    student_id: "s1",
    author: "teacher",
    author_name: DEMO_TEACHER_NAME,
    kind: "message",
    body: "Wa alaykum salaam. Surah An-Naba is longer than her usual portion — we can split it over two days if that helps her.",
    created_at: "2026-08-11T19:05:00Z",
  },
  {
    id: "m3",
    student_id: "s1",
    author: "parent",
    author_name: "Amina's parent",
    kind: "absence",
    body: "Amina has a dentist appointment and will miss halaqa.",
    absence_date: "2026-08-13",
    created_at: "2026-08-12T09:00:00Z",
  },
  {
    id: "m4",
    student_id: "s2",
    author: "teacher",
    author_name: DEMO_TEACHER_NAME,
    kind: "message",
    body: "Omar recited beautifully today, mashaAllah. Encourage him to keep revising Surah An-Nazi'at at home too.",
    created_at: "2026-08-10T17:40:00Z",
  },
  {
    id: "m5",
    student_id: "s2",
    author: "parent",
    author_name: "Omar's parent",
    kind: "message",
    body: "JazakAllah khair for letting us know, we'll go over it with him tonight.",
    created_at: "2026-08-10T20:15:00Z",
  },
];

export function demoMessagesFor(studentId: string, extra: ThreadMessage[] = []): ThreadMessage[] {
  return [...DEMO_MESSAGES, ...extra]
    .filter((m) => m.student_id === studentId)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

// Built by hand rather than toLocaleTimeString, for the same server/client
// ICU mismatch reason as formatDay above — the input is a fixed ISO string
// either way, so this stays stable between the two renders.
export function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const ampm = currentLanguage() === "ar" ? (h < 12 ? " ص" : " م") : h < 12 ? "am" : "pm";
  return `${formatDay(iso.slice(0, 10))} · ${h12}:${String(m).padStart(2, "0")}${ampm}`;
}

// ── Recitation history ───────────────────────────────────────────────────
// A daily_rating on an assignment is only ever today's snapshot — grading a
// session again tomorrow overwrites it. Every graded session also becomes
// its own dated entry here, so a parent or teacher can look back over the
// whole month rather than only ever seeing the latest mark.
export interface RecitationLogEntry {
  id: string;
  student_id: string;
  portion: HifzPortion;
  surah: number;
  ayah_start: number;
  /** Equal to surah for the common single-surah case. */
  surah_end: number;
  ayah_end: number;
  rating: DailyRating;
  notes: string | null;
  /** ISO date — the day this session was heard and graded. */
  date: string;
  /** Who heard and graded it, where the reader is shown that (the office). */
  teacher_name?: string | null;
}

// All three portions are heard the same day — the new lesson, then the
// recent ground, then the old, in one sitting, exactly as HIFZ_PORTIONS is
// ordered above. So every school day gets one entry per portion, not one
// portion rotating across days.
//
// Ratings vary without a literal 420-value table (7 students × 20 days × 3
// portions) by drawing from a per-portion weighted pool: repeating a rating
// in its pool biases the draw toward it without separate probability math.
// The old ground is the most rehearsed material a student has, so it skews
// toward excellent; the new lesson is the least secure, so it skews toward
// the middle and dips into weak more often — the same shape a real hifz
// record has, where today's newest work is shakier than what was settled
// weeks ago.
const PORTION_RATING_POOL: Record<HifzPortion, DailyRating[]> = {
  new: ["excellent", "very_good", "good", "good", "good", "weak", "weak"],
  recent: ["excellent", "very_good", "very_good", "good", "good", "weak"],
  old: ["excellent", "excellent", "excellent", "very_good", "very_good", "good"],
};

// Deterministic, not Math.random(): this file runs on the server for the
// first paint and in the browser for hydration, and two different random
// draws for the same entry would be reported as a mismatch between them.
function pseudoIndex(seed: number, buckets: number): number {
  const x = Math.abs(Math.sin(seed * 12.9898) * 43758.5453);
  return Math.floor((x - Math.floor(x)) * buckets);
}

function buildRecitationLog(): RecitationLogEntry[] {
  const orderedDays = DAYS.slice().reverse(); // oldest first

  const entries = DEMO_STUDENTS.flatMap((student, studentIndex) => {
    const portions = assignmentsByPortion(demoAssignmentsFor(student.id));

    const studentEntries = orderedDays.flatMap((date, dayIndex) =>
      HIFZ_PORTIONS.flatMap((portion) => {
        const current = portions[portion][0];
        if (!current) return [];
        const pool = PORTION_RATING_POOL[portion];
        const seed = studentIndex * 97 + dayIndex * 13 + portion.length;
        const entry: RecitationLogEntry = {
          id: `log-${student.id}-${portion}-${dayIndex}`,
          student_id: student.id,
          portion,
          surah: current.surah,
          ayah_start: current.ayah_start,
          surah_end: current.surah_end,
          ayah_end: current.ayah_end,
          rating: pool[pseudoIndex(seed, pool.length)],
          notes: null,
          date,
        };
        return [entry];
      })
    );

    // The most recent session for each portion should read exactly like
    // that portion's assignment card — same rating, same remark — rather
    // than an independent value the draw above happened to land on.
    for (const portion of HIFZ_PORTIONS) {
      const current = portions[portion][0];
      if (!current || !current.daily_rating) continue;
      const last = [...studentEntries].reverse().find((e) => e.portion === portion);
      if (last) {
        last.rating = current.daily_rating;
        last.notes = current.teacher_notes;
      }
    }

    return studentEntries;
  });

  return entries;
}

export const DEMO_RECITATION_LOG: RecitationLogEntry[] = buildRecitationLog();

export function recitationLogFor(
  studentId: string,
  extra: RecitationLogEntry[] = []
): RecitationLogEntry[] {
  return [...DEMO_RECITATION_LOG, ...extra]
    .filter((e) => e.student_id === studentId)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}

export function tallyRatings(entries: RecitationLogEntry[]): Record<DailyRating, number> {
  const tally: Record<DailyRating, number> = { excellent: 0, very_good: 0, good: 0, weak: 0, not_recited: 0 };
  for (const e of entries) tally[e.rating]++;
  return tally;
}

// ── School-wide summary (admin dashboard) ────────────────────────────────
// Aggregated from raw day counts across every student rather than
// averaging each student's own rate, so one student with a short history
// doesn't count for as much as one with a full term of records.
export function schoolAttendanceRate(students: DemoStudent[]): number {
  let presentOrLate = 0;
  let assessed = 0;
  for (const s of students) {
    for (const day of DEMO_ATTENDANCE[s.id] ?? []) {
      if (day.status === "excused") continue;
      assessed++;
      if (day.status === "present" || day.status === "late") presentOrLate++;
    }
  }
  return assessed > 0 ? Math.round((presentOrLate / assessed) * 100) : 0;
}

// ── Fees ─────────────────────────────────────────────────────────────────
// A fee's status isn't stored: "paid"/"partial"/"due" is entirely a function
// of what's owed against what's come in, so deriving it keeps the two from
// ever drifting apart. The real `fees` table does carry a status column —
// the admin portal writes the derived value into it on every change so
// database-side reporting sees the same answer.
export interface DemoFee {
  id: string;
  studentId: string;
  description: string;
  amountDue: number;
  amountPaid: number;
  dueDate: string;
  term: number;
}

export type FeeStatus = "paid" | "partial" | "due";

export function feeStatus(fee: Pick<DemoFee, "amountDue" | "amountPaid">): FeeStatus {
  if (fee.amountPaid >= fee.amountDue) return "paid";
  if (fee.amountPaid > 0) return "partial";
  return "due";
}

export const FEE_STATUS_LABELS: Record<FeeStatus, string> = labels({
  paid: "Paid",
  partial: "Partial",
  due: "Due",
});

export const FEE_STATUS_STYLES: Record<FeeStatus, string> = {
  paid: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  partial: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  due: "bg-slate-100 text-slate-700 dark:bg-slate-800/40 dark:text-slate-300",
};

export const DEMO_FEES: DemoFee[] = [
  { id: "f1", studentId: "s1", description: "Term 1 tuition", amountDue: 300, amountPaid: 300, dueDate: "2026-09-15", term: 1 },
  { id: "f2", studentId: "s2", description: "Term 1 tuition", amountDue: 300, amountPaid: 150, dueDate: "2026-09-15", term: 1 },
  { id: "f3", studentId: "s3", description: "Term 1 tuition", amountDue: 300, amountPaid: 0, dueDate: "2026-09-15", term: 1 },
  { id: "f4", studentId: "s4", description: "Term 1 tuition", amountDue: 300, amountPaid: 300, dueDate: "2026-09-15", term: 1 },
  { id: "f5", studentId: "s5", description: "Term 1 tuition", amountDue: 300, amountPaid: 0, dueDate: "2026-09-15", term: 1 },
  { id: "f6", studentId: "s1", description: "Mushaf & workbook", amountDue: 45, amountPaid: 45, dueDate: "2026-09-01", term: 1 },
  { id: "f7", studentId: "s4", description: "Mushaf & workbook", amountDue: 45, amountPaid: 0, dueDate: "2026-09-01", term: 1 },
];

export const DEMO_CREATED_FEES_KEY = "demo_created_fees";
export const DEMO_FEE_OVERRIDES_KEY = "demo_fee_overrides";

export type FeeOverride = Partial<Pick<DemoFee, "description" | "amountDue" | "amountPaid" | "dueDate">> & {
  /** Deleted by the office: the sample fees are static, so they are hidden rather than removed. */
  deleted?: boolean;
};

export function allFees(created: DemoFee[], overrides: Record<string, FeeOverride>): DemoFee[] {
  return [...DEMO_FEES, ...created].filter((f) => !overrides[f.id]?.deleted).map((f) => ({ ...f, ...overrides[f.id] }));
}

export function money(amount: number): string {
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ── Announcements ────────────────────────────────────────────────────────
// School-wide notices from the office. Audience narrows who sees one; a
// pinned notice stays at the top of every feed until it's unpinned.
export type AnnouncementAudience = "all" | "teachers" | "parents" | "students";

export interface DemoAnnouncement {
  id: string;
  title: string;
  body: string;
  /** Only set on the seeded samples below, so the demo notice board reads
      in the current language; a real or admin-created announcement is
      free text with no key to translate, so it always falls back to
      `title`/`body` as authored. */
  titleKey?: string;
  bodyKey?: string;
  audience: AnnouncementAudience;
  authorName: string;
  pinned: boolean;
  createdAt: string;
}

export const ANNOUNCEMENT_AUDIENCE_LABELS: Record<AnnouncementAudience, string> = labels({
  all: "Everyone",
  teachers: "Teachers",
  parents: "Parents",
  students: "Students",
});

export const DEMO_ANNOUNCEMENTS: DemoAnnouncement[] = [
  {
    id: "a1",
    title: "No classes this Saturday",
    titleKey: "announcement.noClasses.title",
    body: "There will be no classes this Saturday. Halaqas resume Sunday at the regular time. Jazakumullah khair.",
    bodyKey: "announcement.noClasses.body",
    audience: "all",
    authorName: "School office",
    pinned: true,
    createdAt: "2026-09-04",
  },
  {
    id: "a2",
    title: "Term 1 fees now due",
    titleKey: "announcement.feesDue.title",
    body: "Term 1 tuition is due by the 15th. Payments can be made at the office before or after halaqa.",
    bodyKey: "announcement.feesDue.body",
    audience: "parents",
    authorName: "School office",
    pinned: false,
    createdAt: "2026-09-02",
  },
  {
    id: "a3",
    title: "Bring your Mushaf every session",
    titleKey: "announcement.bringMushaf.title",
    body: "Please make sure your Mushaf is with you for every halaqa — we will be revising from it directly.",
    bodyKey: "announcement.bringMushaf.body",
    audience: "students",
    authorName: "School office",
    pinned: false,
    createdAt: "2026-08-30",
  },
];

export const DEMO_CREATED_ANNOUNCEMENTS_KEY = "demo_created_announcements";
export const DEMO_REMOVED_ANNOUNCEMENTS_KEY = "demo_removed_announcements";

export function allAnnouncements(created: DemoAnnouncement[], removed: string[]): DemoAnnouncement[] {
  const gone = new Set(removed);
  return [...created, ...DEMO_ANNOUNCEMENTS]
    .filter((a) => !gone.has(a.id))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
}

/** What a given portal should see: notices for everyone, plus those aimed
 *  at that role specifically. */
export function announcementsFor(
  audience: Exclude<AnnouncementAudience, "all">,
  list: DemoAnnouncement[]
): DemoAnnouncement[] {
  return list.filter((a) => a.audience === "all" || a.audience === audience);
}
