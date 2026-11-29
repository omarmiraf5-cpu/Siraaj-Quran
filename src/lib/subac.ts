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
 * It checks memorization: the right words in the right order. It cannot
 * judge tajweed, and the screen never claims to.
 */

// Harakat, shadda, sukun, maddah and hamza marks; the dagger alif; the
// Qur'anic annotation signs (waqf marks, small waw and ya, sajda, rub'); tatweel.
const MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿـ]/g;
// Alif in every form, including the wasla.
const ALIF = /[اأإآٱٲٳٵ]/g;

/** A word's bare skeleton, the same for Uthmani and everyday spelling. */
export function skeleton(word: string): string {
  return word
    .normalize("NFC")
    .replace(MARKS, "")
    .replace(ALIF, "")
    .replace(/[ىئی]/g, "ي") // ى ئ ی → ي
    .replace(/ؤ/g, "و") // ؤ → و
    .replace(/ة/g, "ه") // ة → ه
    .replace(/ء/g, "") // ء
    .replace(/[^ء-ي]/g, ""); // anything else: digits, Latin, punctuation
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

/** Whether two skeletons are the same word, give or take a letter. */
export function sameWord(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const longest = Math.max(a.length, b.length);
  // Short words must match exactly: one letter is the whole difference
  // between لم and لن.
  if (longest <= 3) return false;
  return 1 - distance(a, b) / longest >= 0.7;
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
export function checkAyah(ayahText: string, heardText: string): Check {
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
      if (j >= 2 && sameWord(exp[i - 1].bare, got[j - 2] + got[j - 1]) && best[i - 1][j - 2] + 1 > v) {
        v = best[i - 1][j - 2] + 1;
        h = "split";
      }
      if (i >= 2 && sameWord(exp[i - 2].bare + exp[i - 1].bare, got[j - 1]) && best[i - 2][j - 1] + 2 > v) {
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
  const allowance = n >= 6 ? Math.floor(n * 0.15) : 0;
  return {
    words: shown.map((w, i) => ({ shown: w.shown, state: !w.bare ? "mark" : matched.has(i) ? "heard" : "missed" })),
    heard,
    total: n,
    right: n > 0 && n - heard <= allowance,
    offTrack: n > 0 && heard / n < 0.3,
  };
}

/** Who recites each ayah: turns, starting with `first`. */
export function reciterOf(ayah: number, from: number, first: "qari" | "student"): "qari" | "student" {
  const own = (ayah - from) % 2 === 0;
  return own ? first : first === "qari" ? "student" : "qari";
}
