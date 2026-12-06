/*
 * What an organization calls things. A school says School, Students and
 * Teachers; a youth center says Center, Members and Staff. Rather than
 * rewrite every screen, the English text passes through here on its way out,
 * once, in `tr` and `t`.
 *
 * Only the words in the table change, and only as whole words, so a name that
 * happens to contain one is untouched (names are filled in afterwards). The
 * Arabic and French text is left as it is.
 */

export type OrgKind = "school" | "youth_center";
export const ORG_KINDS: OrgKind[] = ["school", "youth_center"];

let current: OrgKind = "school";

export function setCurrentOrgKind(kind: OrgKind) {
  current = kind;
}

export function currentOrgKind(): OrgKind {
  return current;
}

export const isOrgKind = (v: unknown): v is OrgKind => v === "school" || v === "youth_center";

// Longer forms first; each keeps its capital letter.
const YOUTH_CENTER: Array<[RegExp, string]> = [
  [/\bSchools\b/g, "Centers"],
  [/\bSchool\b/g, "Center"],
  [/\bschools\b/g, "centers"],
  [/\bschool\b/g, "center"],
  [/\bStudents\b/g, "Members"],
  [/\bStudent\b/g, "Member"],
  [/\bstudents\b/g, "members"],
  [/\bstudent\b/g, "member"],
  [/\bTeachers\b/g, "Staff"],
  [/\bTeacher\b/g, "Staff member"],
  [/\bteachers\b/g, "staff"],
  [/\bteacher\b/g, "staff member"],
  [/\bTuition\b/g, "Program fees"],
  [/\btuition\b/g, "program fees"],
];

/** The English text as this kind of organization says it. */
export function applyVocabulary(text: string, kind: OrgKind = current): string {
  if (kind !== "youth_center") return text;
  let out = text;
  for (const [pattern, word] of YOUTH_CENTER) out = out.replace(pattern, word);
  return out;
}

/**
 * Runs `fn` with the school's own words, for the screen that offers the
 * choice between a school and a youth center: its labels must not change as
 * soon as the choice is made.
 */
export function plainWords<T>(fn: () => T): T {
  const kind = current;
  current = "school";
  try {
    return fn();
  } finally {
    current = kind;
  }
}
