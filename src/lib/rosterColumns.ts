/**
 * What the roster import reads from a sheet, and which column holds each:
 * matched from the headings, or by the office on the matching screen.
 */
export const ROSTER_FIELDS = ["name", "first_name", "last_name", "age", "grade", "halaqa", "campus", "parent_name", "parent_email", "parent_phone"] as const;
export type RosterField = (typeof ROSTER_FIELDS)[number];
/** Each field's column index (-1: none), and the row the headings are on. */
export type RosterMapping = Record<RosterField, number> & { header_row: number };

export const FIELD_LABEL: Record<RosterField, string> = {
  name: "Student's full name",
  first_name: "First name",
  last_name: "Last name",
  age: "Age",
  grade: "Grade",
  halaqa: "Halaqa or teacher",
  campus: "Campus",
  parent_name: "Parent's name",
  parent_email: "Parent's email",
  parent_phone: "Parent's phone",
};

export interface RosterColumns {
  headers: string[];
  mapping: RosterMapping;
  /** The first few rows under the headings, to match columns by. */
  sample: string[][];
}
