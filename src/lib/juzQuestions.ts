/**
 * A Juz test asked the way the Dubai International Holy Quran Award asks:
 * a set number of questions (five) drawn across the whole Juz, each a
 * passage of no more than two pages of the Madinah Mushaf. The examiner
 * reads its opening and the student carries on.
 *
 * Marked out of 100: memorization 70, tajweed 25, performance and voice 5.
 * A slip the student puts right when the examiner rings the bell (tanbih)
 * costs half a mark, a word the examiner has to give them (fath) a whole
 * mark, and a tajweed mistake half a mark.
 *
 * Shared by the routes, the test screen and the sample portal.
 */

import { JUZ_STARTS } from "@/data/juz-index";
import { PAGE_STARTS, SURAHS } from "@/data/mushaf-index";

export interface JuzQuestion {
  /** 1, 2, 3… in the order they're asked, front of the Juz to back. */
  n: number;
  surah: number;
  ayah: number;
  page: number;
  end_surah: number;
  end_ayah: number;
  end_page: number;
}

export const DEFAULT_QUESTIONS = 5;
export const MAX_QUESTIONS = 10;
/** How long an answer runs, in Mushaf pages: Dubai's limit is two. */
export const ANSWER_PAGES = [0.5, 1, 2] as const;
export type AnswerPages = (typeof ANSWER_PAGES)[number];
export const DEFAULT_ANSWER_PAGES: AnswerPages = 2;
export const DEFAULT_PASS_MARK = 80;

export const okQuestionCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_QUESTIONS;
export const okAnswerPages = (n: unknown): n is AnswerPages => typeof n === "number" && (ANSWER_PAGES as readonly number[]).includes(n);
export const okPassMark = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100;

/* ── The Juz, ayah by ayah ── */

interface Place {
  surah: number;
  ayah: number;
  page: number;
  /** Where it sits in the Mushaf, in pages: its page, and how far down it. */
  at: number;
}

const key = (surah: number, ayah: number) => surah * 1000 + ayah;
const PAGE_KEYS = PAGE_STARTS.map(([s, a]) => key(s, a));

/** The page an ayah begins on. */
export function pageOfAyah(surah: number, ayah: number): number {
  const k = key(surah, ayah);
  let lo = 0;
  let hi = PAGE_KEYS.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (PAGE_KEYS[mid] <= k) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const placesCache = new Map<number, Place[]>();

/** Every ayah in a Juz, in order, with the page it begins on. */
export function ayahsOfJuz(juz: number): Place[] {
  const j = Math.max(1, Math.min(30, Math.round(juz)));
  const cached = placesCache.get(j);
  if (cached) return cached;
  const from = JUZ_STARTS[j - 1];
  const to = JUZ_STARTS[j];
  const out: Array<Omit<Place, "at">> = [];
  for (let s = from.surah; s <= 114; s++) {
    const count = SURAHS[s - 1]?.ayahs ?? 0;
    for (let a = s === from.surah ? from.ayah : 1; a <= count; a++) {
      if (to && key(s, a) >= key(to.surah, to.ayah)) break;
      out.push({ surah: s, ayah: a, page: pageOfAyah(s, a) });
    }
    if (to && s >= to.surah) break;
  }
  // How far down its page each ayah starts, by its place among the
  // page's ayahs: near enough to measure a page or two of reciting.
  const onPage = new Map<number, number>();
  for (const p of out) onPage.set(p.page, (onPage.get(p.page) ?? 0) + 1);
  const seen = new Map<number, number>();
  const places = out.map((p) => {
    const i = seen.get(p.page) ?? 0;
    seen.set(p.page, i + 1);
    return { ...p, at: p.page + i / (onPage.get(p.page) ?? 1) };
  });
  placesCache.set(j, places);
  return places;
}

/* ── Drawing the questions ── */

/** The parts of the Juz the questions come from, one each, front to back. */
function parts(count: number, total: number): Array<[number, number]> {
  return Array.from({ length: count }, (_, i) => [Math.floor((i * total) / count), Math.floor(((i + 1) * total) / count)] as [number, number]).filter(
    ([a, b]) => b > a
  );
}

/**
 * One question from a part of the Juz: a start where a whole answer fits
 * before the next part begins (or the part's own first ayah when none
 * does), and its end, as far as the answer's length reaches.
 */
function drawOne(places: Place[], [from, to]: [number, number], pages: number, n: number, random: () => number, not?: number): JuzQuestion {
  const limit = to < places.length ? places[to].at : places[places.length - 1].at + 0.5;
  let starts: number[] = [];
  for (let i = from; i < to; i++) if (places[i].at + pages <= limit + 1e-9) starts.push(i);
  if (starts.length === 0) starts = [from];
  // A fresh question when one is changed, where the part has another.
  const others = starts.filter((i) => i !== not);
  const pool = others.length ? others : starts;
  const start = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  let end = start;
  while (end + 1 < to && places[end + 1].at < places[start].at + pages - 1e-9) end++;
  const s = places[start];
  const e = places[end];
  return { n, surah: s.surah, ayah: s.ayah, page: s.page, end_surah: e.surah, end_ayah: e.ayah, end_page: e.page };
}

/** A test's questions: one from each part of the Juz, so they reach across all of it. */
export function drawQuestions(juz: number, count: number, pages: number, random: () => number = Math.random): JuzQuestion[] {
  const places = ayahsOfJuz(juz);
  return parts(Math.min(count, places.length), places.length).map((part, i) => drawOne(places, part, pages, i + 1, random));
}

/** Question n asked again from the same part of the Juz, at a different place where there is one. */
export function redrawQuestion(juz: number, questions: JuzQuestion[], n: number, pages: number, random: () => number = Math.random): JuzQuestion[] {
  const places = ayahsOfJuz(juz);
  const all = parts(Math.min(questions.length, places.length), places.length);
  const part = all[n - 1];
  const old = questions.find((q) => q.n === n);
  if (!part || !old) return questions;
  const at = places.findIndex((p) => p.surah === old.surah && p.ayah === old.ayah);
  return questions.map((q) => (q.n === n ? drawOne(places, part, pages, n, random, at) : q));
}

/** The question an ayah is in, or null when it's outside all of them. */
export function questionOf(questions: JuzQuestion[] | null | undefined, surah: number, ayah: number): JuzQuestion | null {
  const k = key(surah, ayah);
  return (questions ?? []).find((q) => key(q.surah, q.ayah) <= k && k <= key(q.end_surah, q.end_ayah)) ?? null;
}

/** Whether a stored value is a list of questions (a test from before them has none). */
export function asQuestions(raw: unknown): JuzQuestion[] | null {
  if (!Array.isArray(raw)) return null;
  const ok = raw.every(
    (q) => q && typeof q === "object" && ["n", "surah", "ayah", "page", "end_surah", "end_ayah", "end_page"].every((k) => Number.isInteger((q as Record<string, unknown>)[k]))
  );
  return ok && raw.length > 0 ? (raw as JuzQuestion[]) : null;
}

/* ── The marks ── */

export const MARKS = { memorization: 70, tajweed: 25, performance: 5 } as const;
/** Off the memorization marks: a bell the student answers, a word the examiner gives. Off tajweed: each mistake. */
export const DEDUCT = { tanbih: 0.5, memorization: 1, tajweed: 0.5 } as const;

export interface Score {
  memorization: number;
  tajweed: number;
  performance: number;
  total: number;
  counts: { tanbih: number; memorization: number; tajweed: number };
}

const half = (n: number) => Math.round(n * 2) / 2;

/** The marks a test's mistakes and the examiner's performance mark come to, out of 100. */
export function scoreOf(mistakes: Array<{ kind: string }>, performance: number | null | undefined): Score {
  const counts = {
    tanbih: mistakes.filter((m) => m.kind === "tanbih").length,
    memorization: mistakes.filter((m) => m.kind === "memorization").length,
    tajweed: mistakes.filter((m) => m.kind === "tajweed").length,
  };
  const memorization = Math.max(0, MARKS.memorization - counts.tanbih * DEDUCT.tanbih - counts.memorization * DEDUCT.memorization);
  const tajweed = Math.max(0, MARKS.tajweed - counts.tajweed * DEDUCT.tajweed);
  const perf = Math.max(0, Math.min(MARKS.performance, half(performance ?? MARKS.performance)));
  return { memorization, tajweed, performance: perf, total: half(memorization + tajweed + perf), counts };
}

/** The performance marks an examiner can give: 0 to 5 in halves. */
export const PERFORMANCE_STEPS = Array.from({ length: MARKS.performance * 2 + 1 }, (_, i) => MARKS.performance - i / 2);
