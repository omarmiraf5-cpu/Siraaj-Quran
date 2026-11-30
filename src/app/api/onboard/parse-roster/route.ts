import { NextRequest, NextResponse } from "next/server";
import mammoth from "mammoth";
import { matchColumn, parseCsv, parseXlsx } from "@/lib/parseDelimited";
import { gradeInName, gradeLabel, parseGrade } from "@/lib/grades";
import { ROSTER_FIELDS, type RosterColumns, type RosterMapping } from "@/lib/rosterColumns";

// Reads a school's existing roster out of a spreadsheet or Word document so
// an admin isn't stuck typing every student in by hand during onboarding.
// Runs before any account exists (same reasoning as /api/onboard itself),
// so it's unauthenticated — it only ever parses the file it's handed and
// returns rows, never touches the database, so there's nothing here for
// that to expose.
//
// CSV/XLSX parsing lives in @/lib/parseDelimited — shared with the school
// calendar upload, so quoted-CSV-field handling exists in exactly one
// place rather than being retyped a second time with its own chance of a
// subtly different bug. This route still owns .docx, which nothing else
// needs. Legacy binary .xls isn't supported — callers are asked to save
// as .xlsx or .csv instead.

const MAX_FILE_BYTES = 5 * 1024 * 1024; // A roster is a few hundred rows at most.

interface ParsedStudent {
  name: string;
  age: number | null;
  halaqa: string;
  // Most schools already keep a parent contact next to each child, so the
  // roster they upload can build the parent accounts too. Two siblings
  // carrying the same parent email become one parent with two children —
  // grouping happens on the client, which owns the parent list.
  parentName: string;
  parentEmail: string;
  // For a school kept in grades (Admin → Students → Import): the grade as a
  // number (0 is Kindergarten) when the sheet's Grade cell reads as one, the
  // cell as written either way, and the campus it names.
  grade: number | null;
  gradeText: string;
  campus: string;
  // A parent with no email: their name and phone, for a family-code login
  // the school prints on a card. Empty when the row has an email.
  parentContactName: string;
  parentPhone: string;
}

// Which column holds what, by its index (-1: none). Sent back so the page
// can show it, and taken from the page when the office matches the columns
// by hand for a layout these patterns don't know.
const FIELDS = ROSTER_FIELDS;
type Mapping = RosterMapping;

// "Child's name" too: a parents sheet is laid out from the child's side.
// Arabic and Somali headings as well: الاسم، اسم الطالب؛ Magaca, Magaca ardayga.
const NAME_PATTERNS = [
  /^(full[ _-]?name|student[ _-]?(full[ _-]?)?name|name|student|child(?:['’]?s)?(?:[ _-]?(full[ _-]?)?name)?|pupil|learner)$/i,
  /^(الاسم|اسم الطالب|اسم الطالبة|الاسم الكامل|اسم الطفل)$/,
  /^(magaca|magaca ardayga|magaca ilmaha)$/i,
];
const FIRST_NAME_PATTERNS = [/^(first[ _-]?name|given[ _-]?name|forename|first|student[ _-]?first[ _-]?name)$/i, /^(الاسم الأول)$/];
const LAST_NAME_PATTERNS = [/^(last[ _-]?name|surname|family[ _-]?name|last|student[ _-]?last[ _-]?name)$/i, /^(اسم العائلة|اللقب)$/];
const AGE_PATTERNS = [/^(age|العمر|da'?da)$/i];
const GRADE_PATTERNS = [/^(grade|grade[ _-]?level|grade[ _-]?\/[ _-]?class|gr|year|year[ _-]?level|level|الصف|المستوى|fasal(ka)?|heerka)$/i];
const HALAQA_PATTERNS = [/^(halaqa|halaqah|halqa|class|group|section|الحلقة|الفصل|المجموعة|xalqad(da|a)?|halqad(da|a)?|kooxda|koox)$/i];
// In an academic school the teacher is the halaqa: a "Teacher" column, when
// there's no Halaqa one, says the same thing.
const TEACHER_PATTERNS = [/^((homeroom|class|halaqa|quran|qur'an)[ _-]?)?teacher([ _-]?name)?$/i];
const CAMPUS_PATTERNS = [/^(campus|site|branch|location)$/i];
// Ordered: the more specific header wins, so a sheet with both "Parent
// Email" and a bare "Email" column doesn't mistake the student's own
// address for the parent's.
const PARENT_NAME_PATTERNS = [
  /^(parent|guardian)[ _-]?(full[ _-]?)?name$/i,
  /^(parent|guardian|father|mother|father'?s name|mother'?s name|contact[ _-]?name)$/i,
  /^(ولي الأمر|اسم ولي الأمر|اسم الأب|اسم الأم|waalid(ka)?|magaca waalidka|hooyo(da)?|aabe(ha)?|magaca (hooyada|aabaha))$/i,
];
const PARENT_EMAIL_PATTERNS = [
  /^(parent|guardian)[ _-]?e[ _-]?mail( address)?$/i,
  /^e[ _-]?mail( address)?$/i,
  /^(البريد الإلكتروني|البريد|الإيميل|ii?mayl(ka)?|ii?meel(ka)?|email(ka)?( waalidka)?)$/i,
];
const PARENT_PHONE_PATTERNS = [
  /^(parent|guardian|father|mother|contact)?[ _-]?(phone|tel|telephone|mobile|cell)( number| no\.?)?$/i,
  /^(الهاتف|رقم الهاتف|الجوال|رقم الجوال|tele?foon(ka)?|tal?ee?fan(ka)?|lambar(ka)?( (telefoonka|taleefanka|waalidka))?|nambar(ka)?)$/i,
];

/** The header row: the first of the top rows with a name heading, else the fullest one. */
function headerRow(rows: string[][]): number {
  const top = rows.slice(0, 10);
  const named = top.findIndex((r) => {
    const h = r.map((c) => String(c ?? ""));
    return matchColumn(h, NAME_PATTERNS) !== -1 || matchColumn(h, FIRST_NAME_PATTERNS) !== -1;
  });
  if (named !== -1) return named;
  let best = 0;
  top.forEach((r, i) => {
    const filled = (x: string[]) => x.filter((c) => String(c ?? "").trim()).length;
    if (filled(r) > filled(top[best])) best = i;
  });
  return best;
}

/** The columns, as matched from their headings. */
function autoMapping(headers: string[], header_row: number, below: string[][]): Mapping {
  let halaqa = matchColumn(headers, HALAQA_PATTERNS);
  if (halaqa === -1) halaqa = matchColumn(headers, TEACHER_PATTERNS);
  let grade = matchColumn(headers, GRADE_PATTERNS);
  // A "class" column ("Fasalka") holding halaqa names rather than grades: the halaqa.
  if (grade !== -1 && halaqa === -1) {
    const values = below.map((r) => String(r[grade] ?? "").trim()).filter(Boolean);
    if (values.length && values.filter((v) => parseGrade(v) !== null).length < values.length / 2) {
      halaqa = grade;
      grade = -1;
    }
  }
  return {
    header_row,
    name: matchColumn(headers, NAME_PATTERNS),
    first_name: matchColumn(headers, FIRST_NAME_PATTERNS),
    last_name: matchColumn(headers, LAST_NAME_PATTERNS),
    age: matchColumn(headers, AGE_PATTERNS),
    grade,
    halaqa,
    campus: matchColumn(headers, CAMPUS_PATTERNS),
    parent_name: matchColumn(headers, PARENT_NAME_PATTERNS),
    parent_email: matchColumn(headers, PARENT_EMAIL_PATTERNS),
    parent_phone: matchColumn(headers, PARENT_PHONE_PATTERNS),
  };
}

/** A matching sent by the page, made safe: whole numbers inside the sheet, or -1. */
function givenMapping(raw: unknown, width: number, height: number): Mapping | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const col = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < width ? (v as number) : -1);
  const header_row = Number.isInteger(r.header_row) && (r.header_row as number) >= 0 && (r.header_row as number) < Math.min(height, 20) ? (r.header_row as number) : 0;
  return Object.fromEntries([["header_row", header_row], ...FIELDS.map((f) => [f, col(r[f])])]) as Mapping;
}

type Columns = RosterColumns;

function rowsToStudents(rows: string[][], given: unknown): { students: ParsedStudent[]; warnings: string[]; columns: Columns | null } {
  const warnings: string[] = [];
  if (rows.length === 0) return { students: [], warnings: ["The file has no rows."], columns: null };

  const width = Math.max(...rows.slice(0, 50).map((r) => r.length));
  const chosen = givenMapping(given, width, rows.length);
  const header_row = chosen?.header_row ?? headerRow(rows);
  const headers = Array.from({ length: width }, (_, i) => String(rows[header_row]?.[i] ?? "").trim());
  const mapping = chosen ?? autoMapping(headers, header_row, rows.slice(header_row + 1, header_row + 31));
  const columns: Columns = { headers, mapping, sample: rows.slice(header_row + 1, header_row + 6).map((r) => headers.map((_, i) => String(r[i] ?? ""))) };
  const nameCol = mapping.name;
  const ageCol = mapping.age;
  const gradeCol = mapping.grade;
  const halaqaCol = mapping.halaqa;
  const parentNameCol = mapping.parent_name;
  const parentEmailCol = mapping.parent_email;
  const parentPhoneCol = mapping.parent_phone;
  const campusCol = mapping.campus;
  const firstCol = mapping.first_name;
  const lastCol = mapping.last_name;

  if (nameCol === -1 && firstCol === -1) {
    const found = headers.filter(Boolean).join(", ");
    return {
      students: [],
      warnings: [`Couldn't find a "Name" column.${found ? ` Found: ${found}` : ""}`],
      columns,
    };
  }

  const students: ParsedStudent[] = [];
  // Names that carried their grade ("… GR6"), where the Grade column said otherwise.
  const fromName: string[] = [];
  const cell = (row: string[], col: number) => (col !== -1 ? String(row[col] ?? "").replace(/\s+/g, " ").trim() : "");
  for (let i = header_row + 1; i < rows.length; i++) {
    const row = rows[i];
    // "Ayah  Abdelhamid": spaces doubled in a sheet aren't part of a name.
    // A name in one column, or first and last in two.
    let name = nameCol !== -1 ? cell(row, nameCol) : [cell(row, firstCol), cell(row, lastCol)].filter(Boolean).join(" ");
    if (!name) continue;

    let age: number | null = null;
    if (ageCol !== -1) {
      const raw = Number(row[ageCol]);
      if (Number.isFinite(raw) && raw > 0) age = Math.round(raw);
    }
    let gradeText = gradeCol !== -1 ? String(row[gradeCol] ?? "").trim() : "";
    let grade = parseGrade(gradeText);
    // "Ayyub Abasha GR6": the grade in the name is the one meant, and
    // isn't part of the name.
    const named = gradeInName(name);
    if (named) {
      if (grade !== null && grade !== named.grade) fromName.push(`${named.name} (${gradeLabel(named.grade)}, not ${gradeLabel(grade)})`);
      name = named.name;
      grade = named.grade;
      gradeText = gradeLabel(named.grade);
    }
    if (age === null && grade !== null) age = grade + 6;

    const halaqa = halaqaCol !== -1 ? String(row[halaqaCol] ?? "").trim() : "";

    // An email is what actually creates the account, so a parent name with
    // no address behind it is dropped rather than carried forward as an
    // account nobody can sign into. A missing name falls back to the
    // child's — "Yusuf Ali's parent" reads better in a list than a blank.
    const parentEmail =
      parentEmailCol !== -1 ? String(row[parentEmailCol] ?? "").trim().toLowerCase() : "";
    const rawParentName = parentNameCol !== -1 ? String(row[parentNameCol] ?? "").replace(/\s+/g, " ").trim() : "";
    const parentName = parentEmail
      ? rawParentName || `${name}'s parent`
      : "";

    const campus = campusCol !== -1 ? String(row[campusCol] ?? "").trim() : "";
    const parentPhone = cell(row, parentPhoneCol);
    // No email: the parent's name (and phone) is kept for a family-code login.
    const parentContactName = !parentEmail && (rawParentName || parentPhone) ? rawParentName || `${name}'s parent` : "";

    students.push({ name, age, halaqa, parentName, parentEmail: parentEmail || "", grade, gradeText, campus, parentContactName, parentPhone: parentEmail ? "" : parentPhone });
  }

  if (fromName.length > 0) {
    warnings.push(
      `${fromName.length} name${fromName.length === 1 ? " ends" : "s end"} with a grade that the Grade column disagrees with, so the grade in the name was used — please check: ${fromName.slice(0, 8).join(", ")}${fromName.length > 8 ? "…" : ""}`
    );
  }
  if (ageCol === -1 && gradeCol === -1) {
    warnings.push("No \"Age\" or \"Grade\" column found — set each student's age by hand.");
  }
  if (halaqaCol === -1) {
    warnings.push("No \"Halaqa\" or \"Teacher\" column found — put students with their teacher on the Students page.");
  }
  if (parentEmailCol === -1) {
    warnings.push(
      "No \"Parent Email\" column found — add parent accounts on the next step, or later from Admin → Parents."
    );
  }

  return { students, warnings, columns };
}

async function parseDocx(buffer: ArrayBuffer): Promise<string[][]> {
  const { value: html } = await mammoth.convertToHtml({ buffer: Buffer.from(buffer) });
  // Word's tables come through as plain <table>/<tr>/<td> — no nested
  // tables expected in a student roster, so a small regex walk covers it
  // without pulling in a full HTML parser for this one narrow case.
  const rows: string[][] = [];
  const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) return rows;
  const rowMatches = tableMatch[0].match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? [];
    rows.push(cellMatches.map((c) => c.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));
  }
  return rows;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file received." }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: "That file is too large (5MB max)." }, { status: 400 });
    }

    const lowerName = file.name.toLowerCase();
    let rows: string[][];
    if (lowerName.endsWith(".csv")) {
      rows = parseCsv(await file.text());
    } else if (lowerName.endsWith(".xlsx")) {
      rows = await parseXlsx(await file.arrayBuffer());
    } else if (lowerName.endsWith(".docx")) {
      rows = await parseDocx(await file.arrayBuffer());
    } else {
      return NextResponse.json(
        {
          error:
            "Unsupported file type. Upload a .xlsx or .csv spreadsheet, or a .docx document with a table (legacy .xls and .doc aren't supported — save as .xlsx first).",
        },
        { status: 400 }
      );
    }

    let given: unknown = null;
    try {
      const raw = formData.get("mapping");
      if (typeof raw === "string" && raw) given = JSON.parse(raw);
    } catch {
      given = null;
    }
    const { students, warnings, columns } = rowsToStudents(rows, given);
    if (students.length === 0) {
      return NextResponse.json(
        { error: warnings[0] || "Couldn't find any students in that file.", columns },
        { status: 400 }
      );
    }

    return NextResponse.json({ students, warnings, columns });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? `Couldn't read that file: ${err.message}` : "Couldn't read that file.",
      },
      { status: 400 }
    );
  }
}
