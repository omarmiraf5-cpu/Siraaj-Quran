import { HIZB_STARTS, PAGE_STARTS, SURAHS, TOTAL_PAGES } from "@/data/mushaf-index";
import { JUZ_STARTS } from "@/data/juz-index";
import { RUB_STARTS } from "@/data/hizb-quarters";

/**
 * Subac: the qari recites an ayah, the student the next, in turns. This is
 * the part that hears whether the student's ayah was the right one.
 *
 * Speech recognition writes Arabic the everyday way ("الصلاة", "العالمين")
 * while the Mushaf text is Uthmani ("ٱلصَّلَوٰةَ", "ٱلْعَٰلَمِينَ"), so both are
 * brought down to a bare skeleton before they are compared: no vowel marks,
 * no Qur'anic annotation signs, no alif in any of its forms, and the letters
 * that are written several ways folded to one. Words are then matched in
 * order, loosely (a letter or two may differ), allowing for the recogniser
 * to split one word in two or run two together.
 *
 * What was heard comes from the Qur'an voice model (lib/quranVoice.ts) or,
 * where that can't run, the device's dictation.
 *
 * It checks memorization: the right words in the right order. It cannot
 * judge tajweed, and the screen never claims to.
 */

// Harakat, shadda, sukun, maddah and hamza marks; the dagger alif; the
// Qur'anic annotation signs (waqf marks, small waw and ya, sajda, rub'); tatweel.
const MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿـ]/g;
// Alif in every form, including the wasla.
const ALIF = /[اأإآٱٲٳٵ]/g;

// A letter's marks: harakat, the dagger alif, maddah, Qur'anic signs.
const MARK = "[\u064B-\u065F\u0670\u06D6-\u06ED]*";
// ى or و carrying the dagger alif and followed by more of the word: the
// Mushaf's way of writing a long "a" mid-word (ءَاتَىٰكَ, ٱلصَّلَوٰةَ), which
// everyday spelling writes with an alif (آتاك, الصلاة). At the end of a word
// (سَجَىٰ) everyday spelling keeps the ى.
const LONG_A = new RegExp(`[ىو]\u0670(?=${MARK}[\u0621-\u064A])`, "g");
const WAW_ALIF_END = /و\u0670/g;

/**
 * A final ى as it's said: a long "a", like an alif, which one spelling writes
 * with ى and the other with ا (رَأَى / رَءَا, طغى / طَغَا, على / عَلَىٰ), so it
 * goes; unless it is a "ya": after a kasra (فِى, ٱلَّذِى) or carrying a
 * vowel of its own (بُنَىَّ).
 */
const FINAL_YA = /ى([\u064B-\u065F\u0670\u06D6-\u06ED]*)$/;
function finalAlifMaqsura(word: string): string {
  const m = word.match(FINAL_YA);
  if (!m || m.index === undefined) return word;
  const ownVowel = /[\u064B-\u064F\u0651]/.test(m[1]);
  const afterKasra = /\u0650\u0651?$|\u0651\u0650$/.test(word.slice(0, m.index));
  return ownVowel || afterKasra ? word : word.slice(0, m.index) + m[1];
}

/** A word's bare skeleton, the same for Uthmani and everyday spelling. */
export function skeleton(word: string): string {
  return (
    finalAlifMaqsura(word.normalize("NFC"))
      .replace(LONG_A, "")
      .replace(WAW_ALIF_END, "") // ٱلرِّبَوٰا۟ → الربا
      .replace(/[يى]\u0655/g, "") // a ي carrying the hamza below: ٱمْرِيٕٖ → امرئ
      .replace(MARKS, "")
      .replace(ALIF, "")
      .replace(/[ىی]/g, "ي") // ى ی → ي
      // The hamza and whatever carries it: the Mushaf often sets it on a
      // tatweel (شَيْـٔٗا, جَزَـٰٓؤُاْ) where everyday spelling gives it a seat
      // (شيئا, جزاء).
      .replace(/[ءئؤ]/g, "")
      .replace(/ة/g, "ه") // ة → ه
      .replace(/[^ء-ي]/g, "") // anything else: digits, Latin, punctuation
  );
}

/** The words of an ayah as shown, each with its skeleton ("" for a mark that stands alone). */
export function ayahWords(text: string): Array<{ shown: string; bare: string }> {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((shown) => ({ shown, bare: skeleton(shown) }));
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

// Letters said in nearly the same place, which a recogniser (or a child)
// easily swaps: ص س ث, ذ ز ظ, ض د, ط ت, ق ك, ح ه, غ خ. Subac checks the
// words, not makharij, so these count as the same letter.
const ALIKE: Record<string, string> = { ص: "س", ث: "س", ذ: "ز", ظ: "ز", ض: "د", ط: "ت", ق: "ك", ح: "ه", غ: "خ" };
const alike = (w: string) => w.replace(/[صثذظضطقحغ]/g, (c) => ALIKE[c]);

/** Whether two skeletons are the same, letters said alike counted as one. */
function sameExactly(a: string, b: string): boolean {
  return !!a && !!b && alike(a) === alike(b);
}

/** Whether two skeletons are the same word, give or take a letter. */
export function sameWord(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [x, y] = [alike(a), alike(b)];
  if (x === y) return true;
  const longest = Math.max(x.length, y.length);
  // Short words must match exactly: one letter is the whole difference
  // between لم and لن.
  if (longest <= 3) return false;
  return 1 - distance(x, y) / longest >= 0.7;
}

export interface Check {
  /** Per word of the ayah as shown: heard, missed, or a mark not to judge. */
  words: Array<{ shown: string; state: "heard" | "missed" | "mark" }>;
  heard: number;
  total: number;
  /** All the words, or close enough that a missed one is likely the recogniser's. */
  right: boolean;
  /** Almost nothing matched: likely a different ayah, or not heard at all. */
  offTrack: boolean;
}

/**
 * Lines what was heard up against the ayah, in order, and says which of the
 * ayah's words were heard. Longest common run of words, where a word may
 * match loosely, or match two heard words run together, or two of its words
 * may match one heard word.
 */
export function checkAyah(ayahText: string, heardText: string, opts: { strict?: boolean } = {}): Check {
  const shown = ayahWords(ayahText);
  const exp = shown.map((w, i) => ({ ...w, i })).filter((w) => w.bare);
  const got = heardText.split(/\s+/).map(skeleton).filter(Boolean);
  const n = exp.length;
  const m = got.length;
  // best[i][j]: most ayah words matched using the first i ayah words and the first j heard words.
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const how = Array.from({ length: n + 1 }, () => new Array<string>(m + 1).fill(""));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let v = best[i - 1][j];
      let h = "skipE";
      if (best[i][j - 1] > v) {
        v = best[i][j - 1];
        h = "skipH";
      }
      if (sameWord(exp[i - 1].bare, got[j - 1]) && best[i - 1][j - 1] + 1 > v) {
        v = best[i - 1][j - 1] + 1;
        h = "one";
      }
      // One word heard as two, or two as one: only when they spell it
      // exactly, or a long word heard could swallow a short one never said
      // (فالمغيرات for فالمغيرات صبحا).
      if (j >= 2 && sameExactly(exp[i - 1].bare, got[j - 2] + got[j - 1]) && best[i - 1][j - 2] + 1 > v) {
        v = best[i - 1][j - 2] + 1;
        h = "split";
      }
      if (i >= 2 && sameExactly(exp[i - 2].bare + exp[i - 1].bare, got[j - 1]) && best[i - 2][j - 1] + 2 > v) {
        v = best[i - 2][j - 1] + 2;
        h = "joined";
      }
      best[i][j] = v;
      how[i][j] = h;
    }
  }
  const matched = new Set<number>();
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const h = how[i][j];
    if (h === "one") {
      matched.add(exp[i - 1].i);
      i--;
      j--;
    } else if (h === "split") {
      matched.add(exp[i - 1].i);
      i--;
      j -= 2;
    } else if (h === "joined") {
      matched.add(exp[i - 1].i);
      matched.add(exp[i - 2].i);
      i -= 2;
      j--;
    } else if (h === "skipH") j--;
    else i--;
  }
  const heard = matched.size;
  // A long ayah may lose a word or two to the recogniser; a short one may not.
  // `strict` is for the Qur'an model, which mishears far less than a
  // phone's dictation: one word in fifteen, and the ayah's last word must
  // be there (stopping short is the commonest slip). Tried on six qaris'
  // recitations, the model missed only the odd word mid-way through a
  // long ayah, never the last.
  const allowance = opts.strict ? Math.floor(n / 15) : n >= 6 ? Math.floor(n * 0.15) : 0;
  const endHeard = !opts.strict || n === 0 || matched.has(exp[n - 1].i);
  return {
    words: shown.map((w, i) => ({ shown: w.shown, state: !w.bare ? "mark" : matched.has(i) ? "heard" : "missed" })),
    heard,
    total: n,
    right: n > 0 && n - heard <= allowance && endHeard,
    offTrack: n > 0 && heard / n < 0.3,
  };
}

/**
 * A check that only just failed, the way a mishearing fails: one or two
 * words missed, not at the end. Worth asking the model to listen once more.
 * Words missing from the end mean the student stopped early, and the audio
 * doesn't have them, however closely it is listened to.
 */
export function nearMiss(c: Check): boolean {
  if (c.right || c.offTrack) return false;
  const states = c.words.filter((w) => w.state !== "mark").map((w) => w.state);
  const missed = states.filter((s) => s === "missed").length;
  if (missed === 0 || missed > 2) return false;
  return states[states.length - 1] === "heard";
}

/** Who recites the nth ayah of a session (from 0): turns, starting with `first`. */
export function whoRecites(index: number, first: "qari" | "student"): "qari" | "student" {
  return index % 2 === 0 ? first : first === "qari" ? "student" : "qari";
}

/* ── What to practise: a surah, a juz, a hizb, a quarter or pages ── */

export type Place = [surah: number, ayah: number];
export type RangeBy = "surah" | "juz" | "hizb" | "rub" | "pages";
export interface RangeChoice {
  by: RangeBy;
  surah: number;
  fromAyah: number;
  toAyah: number;
  juz: number;
  hizb: number;
  /** The quarter's hizb, and which quarter of it (1 to 4). */
  rubHizb: number;
  rubQuarter: number;
  fromPage: number;
  toPage: number;
}

const LAST: Place = [114, SURAHS[113].ayahs];

/** The ayah before this one, across surahs. */
function before([s, a]: Place): Place {
  return a > 1 ? [s, a - 1] : [s - 1, SURAHS[s - 2].ayahs];
}

/** Where a unit starts, and where it ends: just before the next one starts, or the end of the Qur'an. */
function unit(starts: Place[], n: number): [Place, Place] {
  const i = Math.max(1, Math.min(starts.length, Math.round(n))) - 1;
  return [starts[i], i + 1 < starts.length ? before(starts[i + 1]) : LAST];
}

/** The first and last ayah a choice covers. */
export function rangeOf(c: RangeChoice): [Place, Place] {
  switch (c.by) {
    case "juz":
      return unit(JUZ_STARTS.map((j) => [j.surah, j.ayah] as Place), c.juz);
    case "hizb":
      return unit(HIZB_STARTS as Place[], c.hizb);
    case "rub":
      return unit(RUB_STARTS as Place[], (c.rubHizb - 1) * 4 + c.rubQuarter);
    case "pages": {
      const from = Math.max(1, Math.min(TOTAL_PAGES, c.fromPage));
      const to = Math.max(from, Math.min(TOTAL_PAGES, c.toPage));
      return [PAGE_STARTS[from - 1] as Place, to < TOTAL_PAGES ? before(PAGE_STARTS[to] as Place) : LAST];
    }
    default: {
      const s = Math.max(1, Math.min(114, c.surah));
      const n = SURAHS[s - 1].ayahs;
      const from = Math.max(1, Math.min(n, c.fromAyah));
      return [[s, from], [s, Math.max(from, Math.min(n, c.toAyah))]];
    }
  }
}

/** Every ayah from `start` to `end`, in order, across surahs. */
export function ayahsBetween(start: Place, end: Place): Place[] {
  const out: Place[] = [];
  for (let s = start[0]; s <= end[0]; s++) {
    const first = s === start[0] ? start[1] : 1;
    const last = s === end[0] ? end[1] : SURAHS[s - 1].ayahs;
    for (let a = first; a <= last; a++) out.push([s, a]);
  }
  return out;
}

/**
 * The 21 ayahs whose words the text and the Mushaf page count differently
 * (most carry a sajda sign the page draws as a word of its own; three split
 * a word in two). Their checked words are listed but not coloured on the
 * page, where they could land one word off. Found by counting both, ayah
 * by ayah, across all 604 pages.
 */
const WORDS_DIFFER = new Set([
  "2:72", "7:206", "13:15", "15:7", "16:50", "17:109", "19:58", "22:18", "22:77", "25:60", "27:20",
  "27:26", "32:15", "36:22", "37:164", "38:24", "41:38", "41:47", "53:62", "84:21", "96:19",
]);

/** Each missed word's place in its ayah (from 1), for colouring it on the Mushaf page; none where the counts differ. */
export function missedWordPlaces([s, a]: Place, check: Check): number[] {
  if (WORDS_DIFFER.has(`${s}:${a}`)) return [];
  const out: number[] = [];
  let n = 0;
  for (const w of check.words) {
    if (w.state === "mark") continue;
    n++;
    if (w.state === "missed") out.push(n);
  }
  return out;
}

/** Whether the qari opens this ayah with the Bismillah: the start of every surah but Al-Fatihah (where it is the first ayah) and At-Tawbah. */
export function opensWithBismillah([s, a]: Place): boolean {
  return a === 1 && s !== 1 && s !== 9;
}
