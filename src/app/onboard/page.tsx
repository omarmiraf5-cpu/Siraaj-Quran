"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { countriesByName, countryOfTimeZone, countryTimeZones, placeLabel, timeZoneLabel } from "@/lib/places";
import { createClient } from "@/lib/supabase/client";
import { useLanguage } from "@/components/LanguageProvider";
import { labels, phrase } from "@/lib/i18n/phrases";
import { plainWords, type OrgKind } from "@/lib/i18n/vocabulary";
import { OrgKindChooser } from "@/components/OrgKindChooser";

type Step =
  | "welcome"
  | "school"
  | "admin"
  | "teachers"
  | "students"
  | "parents"
  | "halaqas"
  | "review"
  | "complete";

// Parents sit after students because a parent is only meaningful once
// there's a child to attach them to — the step lists the students just
// entered and asks which ones belong to whom.
const STEPS: Step[] = ["welcome", "school", "admin", "teachers", "students", "parents", "halaqas", "review"];
const STEP_LABELS: Record<Step, string> = labels({
  welcome: "Welcome",
  school: "School",
  admin: "Admin",
  teachers: "Teachers",
  students: "Students",
  parents: "Parents",
  halaqas: "Halaqas",
  review: "Review",
  complete: "Done",
});

interface SchoolForm {
  name: string;
  city: string;
  /** ISO 3166 code, e.g. "CA", "SO". */
  country: string;
  /** A Canadian province's code; anywhere else, whatever state or region was typed (may be blank). */
  province: string;
  /** IANA zone; "" until one is chosen in a country with several. */
  timezone: string;
  /** A Qur'an school's students are in halaqas; an academic school's in grades, with halaqas inside each. */
  kind: "quran" | "academic";
  /** A school, or a youth center that says Members and Staff where a school says Students and Teachers. */
  orgKind: OrgKind;
  /** An academic school's sites, as typed: "North, South". */
  campuses: string;
}

// An academic school brings its students and their parents in afterwards,
// from its own spreadsheet, grade by grade — so it skips those steps.
const ACADEMIC_STEPS: Step[] = ["welcome", "school", "admin", "teachers", "review"];
const campusList = (text: string) => [...new Set(text.split(/[,\n]/).map((c) => c.trim()).filter(Boolean))];

const CA_PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];

// Canada's main zones, and the province most of each one's schools are in,
// so a Canadian device starts on a sensible province. Anyone else picks.
const CA_PROVINCE_BY_ZONE: Record<string, string> = {
  "America/Vancouver": "BC",
  "America/Edmonton": "AB",
  "America/Regina": "SK",
  "America/Winnipeg": "MB",
  "America/Toronto": "ON",
  "America/Halifax": "NS",
  "America/Moncton": "NB",
  "America/St_Johns": "NL",
  "America/Whitehorse": "YT",
};

/** The time zone this device is set to, e.g. "Africa/Mogadishu". */
function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
}

/**
 * The school step's fields for a country: its only time zone, or the
 * device's own if it's one of several there (else left for the person to
 * choose), and for Canada the province that zone points to.
 */
function placeFor(country: string, deviceZone: string): Pick<SchoolForm, "country" | "province" | "timezone"> {
  const zones = countryTimeZones(country);
  const timezone = zones.includes(deviceZone) ? deviceZone : zones.length === 1 ? zones[0] : "";
  return { country, timezone, province: country === "CA" ? (CA_PROVINCE_BY_ZONE[timezone] ?? "") : "" };
}
interface AdminForm {
  fullName: string;
  email: string;
  password: string;
}
interface Teacher {
  id: string;
  name: string;
  email: string;
  halaqa: string;
}
interface Student {
  id: string;
  name: string;
  age: string;
  halaqa: string;
}
interface Parent {
  id: string;
  name: string;
  email: string;
  // Client-side Student.id values, translated to row positions at submit.
  childIds: string[];
}
interface StudentPin {
  name: string;
  halaqa: string;
  pin: string;
}
interface TeacherLogin {
  name: string;
  email: string;
  password: string;
}
interface ParentLogin {
  name: string;
  email: string;
  password: string;
  children: string[];
}

const inputClass =
  "w-full bg-surface-card border border-surface-border rounded-2xl px-4 py-3 text-ink focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600/40 transition";
const labelClass = "block text-sm font-semibold text-ink mb-2";
const primaryBtn =
  "gradient-emerald text-white font-semibold py-3 px-6 rounded-2xl disabled:opacity-40 hover:opacity-90 active:scale-[.98] transition-all";
const ghostBtn =
  "px-6 py-3 rounded-2xl border border-surface-border text-ink hover:bg-surface-bg-warm transition";

export default function OnboardPage() {
  const { tr, setOrgKind } = useLanguage();
  const router = useRouter();
  const [step, setStep] = useState<Step>("welcome");
  const [loading, setLoading] = useState(false);
  // The last step's two ticks: the terms, and parents' agreement.
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [agreedConsent, setAgreedConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    slug: string;
    adminEmail: string;
    /** The admin's own login, already theirs, made this school's. */
    existingAccount?: boolean;
    /** The halaqas the admin teaches, with that same login. */
    adminTeaches?: string[];
    teachers: TeacherLogin[];
    students: StudentPin[];
    parents: ParentLogin[];
  } | null>(null);

  // Read after mount rather than at render: the completion screen prints
  // links a school is meant to copy and hand out, and a bare "/login?school="
  // is not something a non-technical admin can paste anywhere useful.
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const [school, setSchool] = useState<SchoolForm>({
    name: "",
    city: "",
    country: "CA",
    province: "AB",
    timezone: "America/Edmonton",
    kind: "quran",
    orgKind: "school",
    campuses: "",
  });
  const countries = useMemo(() => countriesByName("en"), []);
  const zones = useMemo(() => countryTimeZones(school.country), [school.country]);
  const pickCountry = (country: string) => setSchool((s) => ({ ...s, ...placeFor(country, deviceZone()) }));

  // Start where the device is: a school signing up from Mogadishu opens on
  // Somalia, one in Toronto on Canada and Ontario. A device whose zone isn't
  // any country's keeps the defaults above.
  useEffect(() => {
    const zone = deviceZone();
    const country = countryOfTimeZone(zone);
    if (country) setSchool((s) => ({ ...s, ...placeFor(country, zone) }));
  }, []);
  const [admin, setAdmin] = useState<AdminForm>({ fullName: "", email: "", password: "" });
  // Who is signed in on this device, if anyone: someone with a MyDiiwaan
  // login of their own (the platform's owner) can make it the new school's
  // admin, and keep its password.
  const [signedIn, setSignedIn] = useState<string | null>(null);
  useEffect(() => {
    const supabase = createClient();
    supabase.auth
      .getUser()
      .then(({ data: { user } }) => setSignedIn(user?.email?.toLowerCase() ?? null))
      .catch(() => {});
  }, []);
  // A Qur'an school (students in halaqas) or an academic school (students in
  // grades, with campuses): every school chooses.
  const academic = school.kind === "academic";
  const steps = academic ? ACADEMIC_STEPS : STEPS;
  const adminEmail = admin.email.trim().toLowerCase();
  const ownLogin = !!signedIn && adminEmail === signedIn;
  // The admin, listed as a teacher too: they teach with the same login.
  const isAdminEmail = (email: string) => !!adminEmail && email.trim().toLowerCase() === adminEmail;
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [parents, setParents] = useState<Parent[]>([]);
  const [tempTeacher, setTempTeacher] = useState({ name: "", email: "", halaqa: "" });
  const [tempStudent, setTempStudent] = useState({ name: "", age: "10", halaqa: "" });
  const [tempParent, setTempParent] = useState<{ name: string; email: string; childIds: string[] }>({
    name: "",
    email: "",
    childIds: [],
  });
  const [parentError, setParentError] = useState<string | null>(null);
  const [childFilter, setChildFilter] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const addTeacher = () => {
    if (!tempTeacher.name || !tempTeacher.email || (!academic && !tempTeacher.halaqa)) return;
    setTeachers([...teachers, { id: crypto.randomUUID(), ...tempTeacher }]);
    setTempTeacher({ name: "", email: "", halaqa: "" });
  };
  const removeTeacher = (id: string) => setTeachers(teachers.filter((t) => t.id !== id));

  const addStudent = () => {
    if (!tempStudent.name || !tempStudent.halaqa) return;
    setStudents([...students, { id: crypto.randomUUID(), ...tempStudent }]);
    setTempStudent({ name: "", age: "10", halaqa: "" });
  };
  // Dropping a student also drops them from any parent who was linked to
  // them, and a parent left with no children goes too — a parent account
  // exists only to watch a child, so an empty one is just a login into a
  // blank portal.
  const removeStudent = (id: string) => {
    setStudents(students.filter((s) => s.id !== id));
    setParents(
      parents
        .map((p) => ({ ...p, childIds: p.childIds.filter((c) => c !== id) }))
        .filter((p) => p.childIds.length > 0)
    );
    setTempParent((p) => ({ ...p, childIds: p.childIds.filter((c) => c !== id) }));
  };

  const emailTaken = (email: string, ignoreParentId?: string) => {
    const e = email.trim().toLowerCase();
    if (admin.email.trim().toLowerCase() === e) return "the admin";
    if (teachers.some((t) => t.email.trim().toLowerCase() === e)) return "a teacher";
    if (parents.some((p) => p.id !== ignoreParentId && p.email.trim().toLowerCase() === e)) {
      return "another parent";
    }
    return null;
  };

  const toggleChild = (studentId: string) =>
    setTempParent((p) => ({
      ...p,
      childIds: p.childIds.includes(studentId)
        ? p.childIds.filter((c) => c !== studentId)
        : [...p.childIds, studentId],
    }));

  const addParent = () => {
    const name = tempParent.name.trim();
    const email = tempParent.email.trim();
    if (!name || !email || tempParent.childIds.length === 0) return;

    // The server refuses a duplicate too, but only after the whole form is
    // submitted — catching it here means the admin fixes one field instead
    // of being bounced off the last screen.
    const clash = emailTaken(email);
    if (clash) {
      setParentError(tr("{email} is already used by {clash}. Each account needs its own email.", { email, clash }));
      return;
    }

    setParents([...parents, { id: crypto.randomUUID(), name, email, childIds: tempParent.childIds }]);
    setTempParent({ name: "", email: "", childIds: [] });
    setParentError(null);
    setChildFilter("");
  };
  const removeParent = (id: string) => setParents(parents.filter((p) => p.id !== id));

  const importRoster = async (file: File) => {
    setImporting(true);
    setImportError(null);
    setImportWarnings([]);
    setImportNotice(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/onboard/parse-roster", { method: "POST", body });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || phrase("Couldn't read that file."));

      type ParsedRow = {
        name: string;
        age: number | null;
        halaqa: string;
        parentName?: string;
        parentEmail?: string;
      };
      const rows: ParsedRow[] = payload.students;

      const imported: Student[] = rows.map((s) => ({
        id: crypto.randomUUID(),
        name: s.name,
        age: s.age != null ? String(s.age) : "10",
        halaqa: s.halaqa,
      }));
      setStudents([...students, ...imported]);

      // If the sheet carried a parent contact, build the parent accounts
      // from it too. Siblings share one row each but one parent email, so
      // rows are grouped by address — the family gets a single login that
      // sees both children, not two logins seeing one each.
      const nextParents: Parent[] = parents.map((p) => ({ ...p }));
      const byEmail = new Map(nextParents.map((p) => [p.email.trim().toLowerCase(), p]));
      const skipped: string[] = [];
      let added = 0;
      let linked = 0;

      rows.forEach((row, i) => {
        const email = (row.parentEmail ?? "").trim().toLowerCase();
        if (!email) return;

        // Reusing an admin's or teacher's address would collide server-side
        // and fail the whole submission, so those rows are reported instead.
        if (
          admin.email.trim().toLowerCase() === email ||
          teachers.some((t) => t.email.trim().toLowerCase() === email)
        ) {
          if (!skipped.includes(email)) skipped.push(email);
          return;
        }

        const existing = byEmail.get(email);
        if (existing) {
          if (!existing.childIds.includes(imported[i].id)) {
            existing.childIds.push(imported[i].id);
            linked++;
          }
          return;
        }
        const parent: Parent = {
          id: crypto.randomUUID(),
          name: (row.parentName ?? "").trim() || `${row.name}'s parent`,
          email,
          childIds: [imported[i].id],
        };
        byEmail.set(email, parent);
        nextParents.push(parent);
        added++;
        linked++;
      });

      setParents(nextParents);
      const notices: string[] = [];
      if (added > 0) {
        notices.push(
          tr("Also read {parents} covering {children} — check them on the Parents step.", {
            parents: tr("{count} parent|{count} parents", { count: added }),
            children: tr("{count} child|{count} children", { count: linked }),
          })
        );
      }
      if (skipped.length > 0) {
        notices.push(
          tr("Skipped {emails} as a parent — already used by the admin or a teacher.", { emails: skipped.join(", ") })
        );
      }
      setImportNotice(notices.length > 0 ? notices.join(" ") : null);

      setImportWarnings(payload.warnings ?? []);
    } catch (err) {
      setImportError(err instanceof Error ? tr(err.message) : tr("Couldn't read that file."));
    } finally {
      setImporting(false);
    }
  };

  const halaqas = Array.from(
    new Set([...teachers.map((t) => t.halaqa), ...students.map((s) => s.halaqa)])
  )
    .filter(Boolean)
    .sort();

  const unclaimedStudents = students.filter(
    (s) => !parents.some((p) => p.childIds.includes(s.id))
  );

  const canProceed = () => {
    switch (step) {
      case "school":
        return (
          school.name.trim() &&
          school.city.trim() &&
          school.timezone &&
          (school.country !== "CA" || school.province)
        );
      case "admin":
        return admin.fullName.trim() && admin.email.trim() && (ownLogin || admin.password.length >= 8);
      case "teachers":
        return academic || teachers.length > 0;
      case "students":
        return students.length > 0;
      default:
        return true;
    }
  };

  const goNext = () => {
    const i = steps.indexOf(step);
    if (i < steps.length - 1) setStep(steps[i + 1]);
  };
  const goBack = () => {
    const i = steps.indexOf(step);
    if (i > 0) setStep(steps[i - 1]);
  };

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          school: {
            name: school.name,
            city: school.city,
            country: school.country,
            province: school.province,
            timezone: school.timezone,
            orgKind: school.orgKind,
            ...(academic ? { organisedByGrade: true, campuses: campusList(school.campuses) } : {}),
          },
          // A login of their own keeps its password: none is sent for it.
          admin: ownLogin ? { ...admin, password: "" } : admin,
          teachers: teachers.map((t) => ({ name: t.name, email: t.email, halaqa: academic ? "" : t.halaqa })),
          students: academic ? [] : students.map((s) => ({ name: s.name, age: parseInt(s.age, 10) || 0, halaqa: s.halaqa })),
          // Children go over as positions in the students array above, not
          // names: the server inserts students in that order and links each
          // parent to the ids it gets back, so two children with the same
          // name can't be confused for one another.
          agreements: { terms: agreedTerms, parentConsent: agreedConsent },
          parents: (academic ? [] : parents).map((p) => ({
            name: p.name,
            email: p.email,
            studentIndexes: p.childIds
              .map((id) => students.findIndex((s) => s.id === id))
              .filter((i) => i >= 0),
          })),
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || phrase("Onboarding failed"));
      setResult(payload);
      setStep("complete");
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("Something went wrong"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-bg">
      <header className="gradient-navy px-6 py-10 relative overflow-hidden">
        <div className="pattern-lattice absolute inset-0 opacity-40 pointer-events-none" />
        <div className="max-w-4xl mx-auto relative">
          <h1 className="font-display text-3xl font-bold text-white">
            {tr("Set up your school on")}{" "}<span className="gold-foil">MyDiiwaan</span>
          </h1>
          <p className="text-white/60 mt-2 text-[15px]">{tr("A few minutes to add your teachers, students, parents, and halaqas.")}</p>
        </div>
      </header>

      {step !== "complete" && (
        <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6">
          <div className="flex justify-between">
            {steps.map((s, i) => (
              <div key={s} className="flex flex-col items-center flex-1 min-w-0">
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold mb-1.5 transition-colors ${
                    s === step
                      ? "bg-brand-navy text-white"
                      : steps.indexOf(step) > i
                      ? "bg-brand-emerald text-white"
                      : "bg-surface-border text-ink-muted"
                  }`}
                >
                  {steps.indexOf(step) > i ? "✓" : i + 1}
                </div>
                {/* The numbered dots are enough on the narrowest phones;
                    the names come in once there's room for all eight. */}
                <span className="hidden min-[400px]:block text-[10px] text-center text-ink-muted leading-tight">{STEP_LABELS[s]}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="max-w-4xl mx-auto px-6 py-8">
        {step === "welcome" && (
          <div className="card-quiet p-8 text-center space-y-5">
            <div className="text-5xl">🕌</div>
            <h2 className="text-xl font-bold text-ink">{tr("Let's get your school set up")}</h2>
            <p className="text-ink-muted text-[15px]">
              {tr("You'll add your school's name, create your admin login, then add your teachers, students, parents, and halaqas. Have your roster ready — this takes about 5 minutes.")}
            </p>
            <div className="bg-status-info-bg rounded-2xl p-4 text-start">
              <p className="text-sm text-status-info-text">
                {tr("💡 Each student gets a 4-digit PIN generated automatically — you'll get a printable list at the end to hand out.")}
              </p>
            </div>
            <button onClick={goNext} className={primaryBtn}>
              {tr("Get started →")}
            </button>
          </div>
        )}

        {step === "school" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("School information")}</h2>
            <div>
              <label className={labelClass}>{plainWords(() => tr("What are you setting up?"))}</label>
              <OrgKindChooser
                value={school.orgKind}
                onChange={(kind) => {
                  setSchool({ ...school, orgKind: kind });
                  setOrgKind(kind);
                }}
              />
            </div>
            <div>
              <label className={labelClass}>{tr("School name")}</label>
              <input
                value={school.name}
                onChange={(e) => setSchool({ ...school, name: e.target.value })}
                placeholder={tr("e.g., Al Taqwa Academy")}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>{tr("Country")}</label>
              <select value={school.country} onChange={(e) => pickCountry(e.target.value)} className={inputClass}>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>{tr("City")}</label>
                <input
                  value={school.city}
                  onChange={(e) => setSchool({ ...school, city: e.target.value })}
                  placeholder={school.country === "CA" ? tr("e.g., Edmonton") : tr("City or town")}
                  className={inputClass}
                />
              </div>
              {school.country === "CA" ? (
                <div>
                  <label className={labelClass}>{tr("Province")}</label>
                  <select
                    value={school.province}
                    onChange={(e) => setSchool({ ...school, province: e.target.value })}
                    className={inputClass}
                  >
                    {!school.province && <option value="">{tr("Choose…")}</option>}
                    {CA_PROVINCES.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className={labelClass}>
                    {tr("State or region")}{" "}<span className="font-normal text-ink-muted">{tr("(optional)")}</span>
                  </label>
                  <input
                    value={school.province}
                    onChange={(e) => setSchool({ ...school, province: e.target.value })}
                    placeholder={tr("State, province or region")}
                    className={inputClass}
                  />
                </div>
              )}
            </div>
            <div>
              <label className={labelClass}>{tr("Time zone")}</label>
              <select
                value={school.timezone}
                onChange={(e) => setSchool({ ...school, timezone: e.target.value })}
                className={inputClass}
              >
                {!school.timezone && <option value="">{tr("Choose a time zone…")}</option>}
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {timeZoneLabel(z)}
                  </option>
                ))}
              </select>
            </div>
            <fieldset>
              <legend className={labelClass}>{tr("What kind of school is it?")}</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {([
                  ["quran", "A Qur'an school", "Students in halaqas."],
                  ["academic", "An academic school", "Students in grades, Pre-K to Grade 12, with halaqas inside each grade."],
                ] as const).map(([kind, title, note]) => (
                  <label
                    key={kind}
                    className={`block rounded-2xl border p-4 cursor-pointer transition ${
                      school.kind === kind ? "border-emerald-600 ring-1 ring-emerald-600/40 bg-surface-card" : "border-surface-border bg-surface-card hover:border-emerald-600/50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="school-kind"
                      value={kind}
                      checked={school.kind === kind}
                      onChange={() => setSchool({ ...school, kind })}
                      className="sr-only"
                    />
                    <span className="block text-sm font-semibold text-ink">{title}</span>
                    <span className="block text-xs text-ink-muted mt-1 leading-relaxed">{note}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {academic && (
              <div>
                <label className={labelClass}>
                  {tr("Campuses")}{" "}<span className="font-normal text-ink-muted">{tr("(if it has more than one)")}</span>
                </label>
                <input
                  value={school.campuses}
                  onChange={(e) => setSchool({ ...school, campuses: e.target.value })}
                  placeholder={tr("e.g., North, South")}
                  className={inputClass}
                />
                <p className="text-xs text-ink-muted mt-1.5">
                  {tr("Each campus has the same grades, and its own pin for staff sign-in. You bring your students in after setup, from a spreadsheet.")}
                </p>
              </div>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn}>{tr("← Back")}</button>
              <button onClick={goNext} disabled={!canProceed()} className={primaryBtn}>{tr("Next →")}</button>
            </div>
          </div>
        )}

        {step === "admin" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("Create your admin login")}</h2>
            <p className="text-ink-muted text-sm">{tr("This is what you'll use to sign into the Admin Portal.")}</p>
            <div>
              <label className={labelClass}>{tr("Full name")}</label>
              <input
                value={admin.fullName}
                onChange={(e) => setAdmin({ ...admin, fullName: e.target.value })}
                placeholder={tr("e.g., Ahmed Hassan")}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>{tr("Email")}</label>
              <input
                type="email"
                value={admin.email}
                onChange={(e) => setAdmin({ ...admin, email: e.target.value })}
                placeholder="you@yourschool.com"
                className={inputClass}
              />
              {signedIn && !admin.email.trim() && (
                <button
                  type="button"
                  onClick={() => setAdmin({ ...admin, email: signedIn })}
                  className="mt-2 text-sm font-semibold text-emerald-700 hover:underline"
                >
                  {tr("Use your login, {signedIn}", { signedIn })}
                </button>
              )}
            </div>
            {ownLogin ? (
              <p className="text-sm text-status-info-text bg-status-info-bg rounded-2xl px-4 py-3">
                {tr("You're signed in as {signedIn}. That login becomes this school's admin, and keeps the password it already has.", { signedIn })}
              </p>
            ) : (
              <div>
                <label className={labelClass}>{tr("Password")}</label>
                <input
                  type="password"
                  value={admin.password}
                  onChange={(e) => setAdmin({ ...admin, password: e.target.value })}
                  placeholder={tr("At least 8 characters")}
                  className={inputClass}
                />
                <p className="text-xs text-ink-muted mt-2">
                  {tr("If this email already has a MyDiiwaan login with no school yet, enter its password, or sign in to it first.")}
                </p>
              </div>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn}>{tr("← Back")}</button>
              <button onClick={goNext} disabled={!canProceed()} className={primaryBtn}>{tr("Next →")}</button>
            </div>
          </div>
        )}

        {step === "teachers" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("Add your teachers")}</h2>
            <p className="text-ink-muted text-sm">
              {academic
                ? tr("Each gets their own login. You'll put them on their halaqas after setup, once your students' spreadsheet has made them — or add teachers later, from Admin → Teachers.")
                : tr("Each teacher gets their own halaqa (class).")}
            </p>
            {adminEmail && !academic && (
              <p className="text-ink-muted text-sm">
                {tr("Teaching a halaqa yourself? Add yourself with your admin email, {adminEmail}: you'll teach it with the same login.", { adminEmail })}
              </p>
            )}
            <div className={`grid grid-cols-1 gap-3 ${academic ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
              <input
                value={tempTeacher.name}
                onChange={(e) => setTempTeacher({ ...tempTeacher, name: e.target.value })}
                placeholder={tr("Name")}
                className={inputClass}
              />
              <input
                value={tempTeacher.email}
                onChange={(e) => setTempTeacher({ ...tempTeacher, email: e.target.value })}
                placeholder={tr("Email")}
                className={inputClass}
              />
              {!academic && (
                <input
                  value={tempTeacher.halaqa}
                  onChange={(e) => setTempTeacher({ ...tempTeacher, halaqa: e.target.value })}
                  placeholder={tr("Halaqa (e.g., Halaqa A)")}
                  className={inputClass}
                />
              )}
            </div>
            <button
              onClick={addTeacher}
              disabled={!tempTeacher.name || !tempTeacher.email || (!academic && !tempTeacher.halaqa)}
              className="w-full py-2.5 rounded-2xl border-2 border-dashed border-surface-border text-ink-muted hover:border-emerald-600 hover:text-emerald-600 disabled:opacity-40 transition"
            >
              {tr("+ Add teacher")}
            </button>
            {teachers.length > 0 && (
              <ul className="divide-y divide-surface-border">
                {teachers.map((t) => (
                  <li key={t.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-ink">{t.name}</p>
                      <p className="text-xs text-ink-muted">
                        {t.email}
                        {!academic && ` · ${t.halaqa}`}
                        {isAdminEmail(t.email) && tr(" · you, with your admin login")}
                      </p>
                    </div>
                    <button onClick={() => removeTeacher(t.id)} className="text-status-error-text text-sm hover:underline">
                      {tr("Remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn}>{tr("← Back")}</button>
              <button onClick={goNext} disabled={!canProceed()} className={primaryBtn}>{tr("Next →")}</button>
            </div>
          </div>
        )}

        {step === "students" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("Add your students")}</h2>
            <p className="text-ink-muted text-sm">{tr("Assign each student to a halaqa. PINs are generated automatically.")}</p>

            <div className="rounded-2xl border border-dashed border-surface-border p-4 flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="text-sm font-semibold text-ink">{tr("Already have a roster?")}</p>
                <p className="text-xs text-ink-muted mt-0.5">
                  {tr("Upload a spreadsheet or Word doc with Name, Age (or Grade), and Halaqa columns — we'll add everyone we can read from it. Add a")}{" "}
                  <span className="font-semibold">{tr("Parent Email")}</span>{" "}{tr("column and we'll build the parent accounts too.")}
                </p>
              </div>
              <label className={`${ghostBtn} cursor-pointer flex-shrink-0 ${importing ? "opacity-50 pointer-events-none" : ""}`}>
                {importing ? tr("Reading…") : tr("Upload file")}
                <input
                  type="file"
                  accept=".xlsx,.csv,.docx"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) importRoster(file);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            {importError && (
              <p className="text-sm text-status-error-text bg-status-error-bg rounded-xl px-3 py-2">{importError}</p>
            )}
            {importNotice && (
              <p className="text-sm text-status-info-text bg-status-info-bg rounded-xl px-3 py-2">
                {importNotice}
              </p>
            )}
            {importWarnings.length > 0 && (
              <div className="text-sm text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/25 rounded-xl px-3 py-2 space-y-0.5">
                {importWarnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                value={tempStudent.name}
                onChange={(e) => setTempStudent({ ...tempStudent, name: e.target.value })}
                placeholder={tr("Name")}
                className={inputClass}
              />
              <select
                value={tempStudent.age}
                onChange={(e) => setTempStudent({ ...tempStudent, age: e.target.value })}
                className={inputClass}
              >
                {Array.from({ length: 15 }, (_, i) => i + 4).map((age) => (
                  <option key={age} value={age}>{tr("{age} years old", { age })}</option>
                ))}
              </select>
              <select
                value={tempStudent.halaqa}
                onChange={(e) => setTempStudent({ ...tempStudent, halaqa: e.target.value })}
                className={inputClass}
              >
                <option value="">{tr("Select halaqa…")}</option>
                {Array.from(new Set(teachers.map((t) => t.halaqa))).map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
            <button
              onClick={addStudent}
              disabled={!tempStudent.name || !tempStudent.halaqa}
              className="w-full py-2.5 rounded-2xl border-2 border-dashed border-surface-border text-ink-muted hover:border-emerald-600 hover:text-emerald-600 disabled:opacity-40 transition"
            >
              {tr("+ Add student")}
            </button>
            {students.length > 0 && (
              <ul className="divide-y divide-surface-border">
                {students.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-ink">{s.name}</p>
                      <p className="text-xs text-ink-muted">{tr("{age} years old · {halaqa}", { age: s.age, halaqa: s.halaqa })}</p>
                    </div>
                    <button onClick={() => removeStudent(s.id)} className="text-status-error-text text-sm hover:underline">
                      {tr("Remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn}>{tr("← Back")}</button>
              <button onClick={goNext} disabled={!canProceed()} className={primaryBtn}>{tr("Next →")}</button>
            </div>
          </div>
        )}

        {step === "parents" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("Add parent accounts")}</h2>
            <p className="text-ink-muted text-sm">
              {tr("A parent signs in and sees only their own children's attendance and memorisation. Tick every child who belongs to them — one login covers a whole family.")}
            </p>

            <div className="bg-status-info-bg rounded-2xl p-4">
              <p className="text-sm text-status-info-text">
                {tr("💡 This step is optional. Skip it and add parents later from")}{" "}
                <span className="font-semibold">{tr("Admin → Parents")}</span>{" "}{tr("— nothing else waits on it.")}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={tempParent.name}
                onChange={(e) => setTempParent({ ...tempParent, name: e.target.value })}
                placeholder={tr("Parent name")}
                className={inputClass}
              />
              <input
                type="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={tempParent.email}
                onChange={(e) => {
                  setTempParent({ ...tempParent, email: e.target.value });
                  setParentError(null);
                }}
                placeholder={tr("Parent email")}
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>
                {tr("Their children")}
                {tempParent.childIds.length > 0 && (
                  <span className="font-normal text-ink-muted">{" "}{tr("· {count} selected", { count: tempParent.childIds.length })}</span>
                )}
              </label>
              {students.length > 8 && (
                <input
                  value={childFilter}
                  onChange={(e) => setChildFilter(e.target.value)}
                  placeholder={tr("Search students…")}
                  className={`${inputClass} mb-2`}
                />
              )}
              <div className="border border-surface-border rounded-2xl max-h-56 overflow-y-auto divide-y divide-surface-border">
                {students
                  .filter((s) => s.name.toLowerCase().includes(childFilter.trim().toLowerCase()))
                  .map((s) => {
                    // A child already spoken for stays tickable — a second
                    // parent or a guardian is a normal second account, and
                    // the note just says who already has them.
                    const claimedBy = parents.find((p) => p.childIds.includes(s.id));
                    return (
                      <label
                        key={s.id}
                        className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-surface-bg-warm transition"
                      >
                        <input
                          type="checkbox"
                          checked={tempParent.childIds.includes(s.id)}
                          onChange={() => toggleChild(s.id)}
                          className="w-4 h-4 accent-emerald-600 flex-shrink-0"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-ink [overflow-wrap:anywhere]">{s.name}</span>
                          <span className="block text-xs text-ink-muted [overflow-wrap:anywhere]">
                            {s.halaqa}
                            {claimedBy ? tr(" · already linked to {name}", { name: claimedBy.name }) : ""}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                {students.filter((s) => s.name.toLowerCase().includes(childFilter.trim().toLowerCase()))
                  .length === 0 && (
                  <p className="px-4 py-3 text-sm text-ink-muted">{tr("No student matches that search.")}</p>
                )}
              </div>
            </div>

            {parentError && (
              <p className="text-sm text-status-error-text bg-status-error-bg rounded-xl px-3 py-2">
                {parentError}
              </p>
            )}

            <button
              onClick={addParent}
              disabled={!tempParent.name.trim() || !tempParent.email.trim() || tempParent.childIds.length === 0}
              className="w-full py-2.5 rounded-2xl border-2 border-dashed border-surface-border text-ink-muted hover:border-emerald-600 hover:text-emerald-600 disabled:opacity-40 transition"
            >
              {tr("+ Add parent")}
            </button>

            {parents.length > 0 && (
              <ul className="divide-y divide-surface-border">
                {parents.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">{p.name}</p>
                      <p className="text-xs text-ink-muted break-all">{p.email}</p>
                      <p className="text-xs text-ink-muted">
                        {p.childIds
                          .map((id) => students.find((s) => s.id === id)?.name)
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    </div>
                    <button
                      onClick={() => removeParent(p.id)}
                      className="text-status-error-text text-sm hover:underline flex-shrink-0"
                    >
                      {tr("Remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {unclaimedStudents.length > 0 && parents.length > 0 && (
              <p className="text-xs text-ink-muted">
                {tr("{count} student has no parent account yet:|{count} students have no parent account yet:", { count: unclaimedStudents.length })}{" "}{unclaimedStudents.slice(0, 6).map((s) => s.name).join(", ")}
                {unclaimedStudents.length > 6 ? tr(", and {n} more", { n: unclaimedStudents.length - 6 }) : ""}.
              </p>
            )}

            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn}>{tr("← Back")}</button>
              <button onClick={goNext} className={primaryBtn}>
                {parents.length === 0 ? tr("Skip for now →") : tr("Next →")}
              </button>
            </div>
          </div>
        )}

        {step === "halaqas" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("Your halaqas")}</h2>
            <p className="text-ink-muted text-sm">{tr("Built automatically from the teachers and students you added.")}</p>
            <ul className="divide-y divide-surface-border">
              {halaqas.map((h) => {
                const teacher = teachers.find((t) => t.halaqa === h);
                const count = students.filter((s) => s.halaqa === h).length;
                return (
                  <li key={h} className="py-3">
                    <p className="text-sm font-semibold text-ink">{h}</p>
                    <p className="text-xs text-ink-muted">
                      {teacher ? teacher.name : tr("No teacher assigned")}{" "}· {tr("{count} student|{count} students", { count })}
                    </p>
                  </li>
                );
              })}
            </ul>
            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn}>{tr("← Back")}</button>
              <button onClick={goNext} className={primaryBtn}>{tr("Next →")}</button>
            </div>
          </div>
        )}

        {step === "review" && (
          <div className="card-quiet p-8 space-y-5">
            <h2 className="text-xl font-bold text-ink">{tr("Review & confirm")}</h2>
            <div className="space-y-3 text-sm">
              <p><span className="text-ink-muted">{tr("School:")}</span> <span className="font-semibold text-ink">{school.name}, {placeLabel(school.city, school.province, school.country)}</span></p>
              <p><span className="text-ink-muted">{tr("Time zone:")}</span> <span className="font-semibold text-ink">{school.timezone ? timeZoneLabel(school.timezone) : "—"}</span></p>
              <p><span className="text-ink-muted">{tr("Admin:")}</span> <span className="font-semibold text-ink">{admin.fullName} ({admin.email})</span></p>
              <p>
                <span className="text-ink-muted">{tr("Teachers:")}</span>{" "}
                <span className="font-semibold text-ink">
                  {new Set(teachers.map((t) => t.email.trim().toLowerCase())).size}
                  {teachers.some((t) => isAdminEmail(t.email)) && tr(" — including you")}
                </span>
              </p>
              {academic ? (
                <>
                  <p>
                    <span className="text-ink-muted">{tr("Kind:")}</span>{" "}
                    <span className="font-semibold text-ink">{tr("Academic school — Pre-K to Grade 12, halaqas inside each grade")}</span>
                  </p>
                  <p>
                    <span className="text-ink-muted">{tr("Campuses:")}</span>{" "}
                    <span className="font-semibold text-ink">{campusList(school.campuses).join(", ") || tr("just the one")}</span>
                  </p>
                  <p>
                    <span className="text-ink-muted">{tr("Students, parents and halaqas:")}</span>{" "}
                    <span className="font-semibold text-ink">{tr("after setup, from your spreadsheet (Admin → Students → Import)")}</span>
                  </p>
                </>
              ) : (
                <>
                  <p><span className="text-ink-muted">{tr("Students:")}</span> <span className="font-semibold text-ink">{students.length}</span></p>
                  <p>
                    <span className="text-ink-muted">{tr("Parents:")}</span>{" "}
                    <span className="font-semibold text-ink">
                      {parents.length === 0 ? tr("none — add them later from Admin → Parents") : parents.length}
                    </span>
                  </p>
                  <p><span className="text-ink-muted">{tr("Halaqas:")}</span> <span className="font-semibold text-ink">{halaqas.length}</span></p>
                </>
              )}
            </div>
            <div className="space-y-2.5 border-t border-surface-border pt-4" data-section="agreements">
              <label className="flex items-start gap-2.5 text-sm text-ink">
                <input type="checkbox" checked={agreedTerms} onChange={(e) => setAgreedTerms(e.target.checked)} className="mt-0.5 w-4 h-4 accent-emerald-700 flex-shrink-0" />
                <span>
                  {tr("I accept MyDiiwaan's")}{" "}
                  <a href="/terms" target="_blank" rel="noreferrer" className="underline font-semibold">{tr("Terms of Service and School Data Agreement")}</a>{" "}{tr("on behalf of the school.")}
                </span>
              </label>
              <label className="flex items-start gap-2.5 text-sm text-ink">
                <input type="checkbox" checked={agreedConsent} onChange={(e) => setAgreedConsent(e.target.checked)} className="mt-0.5 w-4 h-4 accent-emerald-700 flex-shrink-0" />
                <span>
                  {tr("The school has (or will get, before adding them) parents' agreement to their children's records being kept in MyDiiwaan, as described in the")}{" "}
                  <a href="/privacy" target="_blank" rel="noreferrer" className="underline font-semibold">{tr("privacy policy")}</a>.
                </span>
              </label>
            </div>
            {error && (
              <p className="text-status-error-text bg-status-error-bg rounded-card px-4 py-2.5 text-sm">{error}</p>
            )}
            <div className="flex justify-between pt-2">
              <button onClick={goBack} className={ghostBtn} disabled={loading}>{tr("← Back")}</button>
              <button onClick={submit} disabled={loading || !agreedTerms || !agreedConsent} className={primaryBtn}>
                {loading ? tr("Setting up…") : tr("Confirm & create school")}
              </button>
            </div>
          </div>
        )}

        {step === "complete" && result && (
          <div className="space-y-5">
            <div className="card-quiet p-8 text-center space-y-4">
              <div className="text-5xl">🎉</div>
              <h2 className="text-xl font-bold text-ink">{tr("Your school is ready!")}</h2>
              <p className="text-ink-muted text-sm">
                {tr("Sign in at")}{" "}<span className="font-semibold text-ink">/login</span>{" "}{tr("with")}{" "}<span className="font-semibold text-ink">{result.adminEmail}</span>{" "}{tr("and")}{" "}
                {result.existingAccount ? tr("the password you already use") : tr("the password you chose")}.
              </p>
              {result.adminTeaches && result.adminTeaches.length > 0 && (
                <p className="text-ink-muted text-sm">
                  {tr("You teach")}{" "}<span className="font-semibold text-ink">{result.adminTeaches.join(", ")}</span>{" "}{tr("with that same login: open")}{" "}<span className="font-semibold text-ink">{tr("My halaqa")}</span>{" "}{tr("in your admin menu.")}
                </p>
              )}
              {academic && (
                <div className="rounded-2xl border border-emerald-600/30 p-4 text-start space-y-1.5">
                  <p className="text-sm font-semibold text-ink">{tr("Next: your students")}</p>
                  <p className="text-[13px] text-ink-muted leading-relaxed">
                    {tr("Sign in, open")}{" "}<span className="font-semibold text-ink">{tr("Students")}</span>{" "}{tr("and tap")}{" "}
                    <span className="font-semibold text-ink">{tr("Import from a spreadsheet")}</span>{tr(". One row per student, with their Name, Grade (Pre-K, K, or 1 to 12), Campus, Halaqa, and Parent Name and Parent Email. Each grade's halaqas are made from it, every student gets a PIN, and every parent a login. Then put your teachers on their halaqas under")}{" "}<span className="font-semibold text-ink">{tr("Halaqas")}</span>{tr(", and set each campus's pin under")}{" "}<span className="font-semibold text-ink">{tr("Staff attendance")}</span>.
                  </p>
                </div>
              )}
              <div className="bg-status-info-bg rounded-2xl p-4 text-start space-y-1.5">
                <p className="text-sm font-semibold text-status-info-text">{tr("Your students' login link")}</p>
                <p className="font-mono text-[12px] text-status-info-text break-all">
                  {origin}/login?school={result.slug}
                </p>
                <p className="text-[11px] text-status-info-text/80">
                  {tr("Students must use this exact link — it's what shows them your school's names to tap. The plain login page won't know which school they belong to.")}
                </p>
              </div>
              <button onClick={() => router.push("/login")} className={primaryBtn}>{tr("Go to login →")}</button>
            </div>

            {result.teachers.length > 0 && (
              <div className="card-quiet p-6">
                <h3 className="font-bold text-ink mb-1">{tr("Teacher logins")}</h3>
                <p className="text-ink-muted text-xs mb-4">
                  {tr("We've emailed each teacher a link to choose their own password. If it doesn't reach them (it may be in Junk), give them their email and temporary password below: they sign in at")}{" "}<span className="font-mono">{origin}/login</span>{" "}{tr("under “Teacher”, and will be asked to set their own password the first time.")}
                </p>
                <ul className="divide-y divide-surface-border">
                  {result.teachers.map((t) => (
                    <li key={t.email} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink">{t.name}</p>
                        <p className="text-xs text-ink-muted break-all">{t.email}</p>
                      </div>
                      <span className="font-mono text-sm font-bold text-brand-navy dark:text-brand-gold flex-shrink-0">
                        {t.password}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.parents?.length > 0 && (
              <div className="card-quiet p-6">
                <h3 className="font-bold text-ink mb-1">{tr("Parent logins")}</h3>
                <p className="text-ink-muted text-xs mb-4">
                  {tr("We've emailed each family a link to choose their own password. If it doesn't reach them (it may be in Junk), send them their email and temporary password below: they sign in at")}{" "}<span className="font-mono">{origin}/login</span>{" "}{tr("under “Parent”, and will be asked to set their own password the first time.")}
                </p>
                <ul className="divide-y divide-surface-border">
                  {result.parents.map((p) => (
                    <li key={p.email} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-ink">{p.name}</p>
                        <p className="text-xs text-ink-muted break-all">{p.email}</p>
                        <p className="text-xs text-ink-muted">{p.children.join(", ")}</p>
                      </div>
                      <span className="font-mono text-sm font-bold text-brand-navy dark:text-brand-gold flex-shrink-0">
                        {p.password}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="card-quiet p-6">
              <h3 className="font-bold text-ink mb-1">{tr("Student PINs")}</h3>
              <p className="text-ink-muted text-xs mb-4">{tr("Print this and hand a PIN to each student — they'll tap their name on the login screen and enter it.")}</p>
              <ul className="divide-y divide-surface-border">
                {/* Keyed by position, not name: two children called Muhammad
                    Ali is normal, and a duplicate key lets React drop one of
                    them — which would hand the school a PIN list missing a
                    student. */}
                {result.students.map((s, i) => (
                  <li key={`${s.name}-${i}`} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-ink">{s.name}</p>
                      <p className="text-xs text-ink-muted">{s.halaqa}</p>
                    </div>
                    <span className="font-mono text-lg font-bold text-brand-navy dark:text-brand-gold tracking-widest">{s.pin}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
