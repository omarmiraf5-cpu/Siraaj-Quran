/**
 * Parents with no email sign in with a family code and a 6-digit PIN that
 * the office prints on a card. Behind it is an ordinary login whose address
 * is made up from the code, at a domain with no inbox: nothing is ever
 * emailed there.
 */

export const PARENT_CODE_EMAIL_DOMAIN = "parents.mydiiwaan.app";

/** Letters and digits that can't be misread on paper (no O/0, I/1/L, S/5, B/8, Z/2). */
export const CODE_ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679";
export const CODE_LENGTH = 7;

export const parentCodeEmail = (code: string) => `family-${code.toLowerCase()}@${PARENT_CODE_EMAIL_DOMAIN}`;

/** The code as typed, made comparable: capitals, no spaces or dashes. */
export const normaliseCode = (raw: string) => raw.toUpperCase().replace(/[\s-]/g, "");
export const isValidCode = (code: string) => new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code);
/**
 * A phone number to tell one parent from another by: its last nine digits,
 * so "+1 612 555 0177" and "612-555-0177" (or "+44 7700 900123" and
 * "07700 900123") are the same number.
 */
export const phoneKey = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "").slice(-9);

export const isValidParentPin = (pin: string) => /^\d{6}$/.test(pin);

/** "ACD-EFGH": the code as printed, in two groups to read off a card. */
export const printedCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;
