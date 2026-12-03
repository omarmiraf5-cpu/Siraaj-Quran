"use client";

import { SidebarNav } from "@/components/SidebarNav";
import { PageFade } from "@/components/motion-ui";
import { useSignInGuard } from "@/hooks/useSignInGuard";
import { useRequirePasswordChange } from "@/hooks/useRequirePasswordChange";
import { useStaffRoles } from "@/hooks/useStaffRoles";
import { useMyChildren } from "@/hooks/useMyChildren";
import { useJuzAccess } from "@/hooks/useJuzTests";
import { useSchoolSwitches } from "@/hooks/useSchoolSwitches";

// Grouped under short headings — Today, Students, Plans, Library — so the
// sidebar reads as four short lists. The four a teacher opens every day come
// first: SidebarNav keeps only that many as mobile tabs and folds everything
// after into a "More" sheet, so this order decides which four.
const NAV = [
  {
    href: "/teacher",
    section: "Today",
    labelKey: "nav.dashboard",
    art: "keypad" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>,
  },
  {
    href: "/teacher/attendance",
    section: "Today",
    labelKey: "nav.attendance",
    art: "calendarCheck" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M9 16l2 2 4-4"/></svg>,
  },
  {
    href: "/teacher/away",
    section: "Today",
    labelKey: "nav.away",
    art: "pin" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/></svg>,
  },
  {
    href: "/teacher/quran-assignments",
    section: "Today",
    labelKey: "nav.assignments",
    art: "pen" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>,
  },
  {
    href: "/teacher/my-attendance",
    section: "Today",
    labelKey: "nav.signIn",
    art: "clock" as const,
    // A clock face: signing in and out, and being on time.
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>,
  },
  {
    href: "/teacher/halaqas",
    section: "Students",
    labelKey: "nav.myHalaqas",
    art: "rehal" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M19 8v6M16 11h6"/></svg>,
  },
  {
    href: "/teacher/awards",
    section: "Students",
    labelKey: "nav.awards",
    art: "badge" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="5"/><path d="M8.2 12.5 7 22l5-2.5L17 22l-1.2-9.5"/></svg>,
  },
  {
    href: "/teacher/messages",
    section: "Students",
    labelKey: "nav.messages",
    art: "mail" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>,
  },
  {
    href: "/teacher/yearly-plan",
    section: "Plans",
    labelKey: "nav.yearlyPlan",
    art: "track" as const,
    // A milestone track: a rule with three stops. Geometric by
    // construction — the module carries no figurative marks anywhere.
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 12h18"/><circle cx="6.5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="17.5" cy="12" r="2"/></svg>,
  },
  {
    href: "/teacher/class-work",
    section: "Plans",
    labelKey: "nav.classWork",
    art: "document" as const,
    // Islamic Studies and Arabic: a worksheet with lines of writing.
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 12h7M9 16h5"/></svg>,
  },
  {
    href: "/teacher/mushaf",
    section: "Library",
    labelKey: "nav.mushaf",
    art: "rehal" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>,
  },
  {
    href: "/teacher/hadith",
    section: "Library",
    labelKey: "nav.hadith",
    art: "star" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.2l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8Z"/></svg>,
  },
  {
    href: "/account",
    labelKey: "nav.account",
    art: "lock" as const,
    icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>,
  },
];

// Juz tests, for a school that runs them: booking for every teacher, and the
// day's tests for those the office made examiners. Just after the halaqas.
const JUZ_TESTS = {
  href: "/teacher/juz-tests",
  section: "Students",
  labelKey: "nav.juzTests",
  art: "check" as const,
  // An open book with a tick: a Juz heard and passed.
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 6.5C10.5 5 8.5 4.4 4 4.4v13.2c4.5 0 6.5.6 8 2.1 1.5-1.5 3.5-2.1 8-2.1V4.4c-4.5 0-6.5.6-8 2.1Z"/><path d="m8.5 11 2 2 4-4"/></svg>,
};
const EXAMINE = {
  href: "/teacher/examine",
  section: "Students",
  labelKey: "nav.examine",
  art: "pen" as const,
  // A list with a pen: marking the day's tests.
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h10M4 11h7M4 16h5"/><path d="m14.5 19.5 6-6-2-2-6 6-.5 2.5z"/></svg>,
};

// Quarterly exams, for a school that runs them: picking each student's Juz,
// the bookings, and marking the ones they examine.
const EXAMS = {
  href: "/teacher/exams",
  section: "Students",
  labelKey: "nav.exams",
  art: "badge" as const,
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 3h6l1 3H8z"/><rect x="5" y="5" width="14" height="16" rx="2"/><path d="m9 13 2 2 4-4"/></svg>,
};

// For the school's admin, teaching a halaqa here: back to running the school.
const SCHOOL_OFFICE = {
  href: "/admin",
  labelKey: "nav.office",
  art: "building" as const,
  // A building with a door.
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18"/><path d="M5 21V8l7-4 7 4v13"/><path d="M10 21v-5h4v5"/></svg>,
};

// For a teacher who is also a parent of a child here: their children, as a parent.
const PARENT_MODE = {
  href: "/parent",
  labelKey: "nav.parentMode",
  art: "people" as const,
  icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="7" r="3.2"/><circle cx="17" cy="9.5" r="2.4"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M14.5 20a4.5 4.5 0 0 1 7 0"/></svg>,
};

export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  useRequirePasswordChange();
  const { admin } = useStaffRoles();
  const { blocked } = useSignInGuard();
  // Just before their own account, at the end.
  const { hasChildren } = useMyChildren();
  const juz = useJuzAccess("teacher");
  const extras = [...(admin ? [SCHOOL_OFFICE] : []), ...(hasChildren ? [PARENT_MODE] : [])];
  const switches = useSchoolSwitches("teacher");
  const tests = [...(juz.enabled ? [JUZ_TESTS, ...(juz.examiner ? [EXAMINE] : [])] : []), ...(switches.exams_enabled ? [EXAMS] : [])];
  const afterHalaqas = NAV.findIndex((n) => n.href === "/teacher/halaqas") + 1;
  const nav = [...NAV.slice(0, afterHalaqas), ...tests, ...NAV.slice(afterHalaqas)];
  const items = [...nav.slice(0, -1), ...extras, nav[nav.length - 1]];

  return (
    <div className="flex min-h-screen bg-surface-bg">
      <SidebarNav items={items} roleKey={admin ? "role.admin" : "role.teacher"} />
      {/* min-w-0: a row that scrolls sideways inside a page (the yearly plan's milestone strip, the examiner's pens) must not stretch the whole page past a phone's width. */}
      <main className="flex-1 min-w-0 px-4 md:px-8 pt-20 md:pt-10 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-8 overflow-x-clip">{blocked ? null : <PageFade>{children}</PageFade>}</main>
    </div>
  );
}
