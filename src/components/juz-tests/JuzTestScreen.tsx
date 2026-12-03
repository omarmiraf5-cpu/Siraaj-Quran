"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { LoadingNote, Modal, SectionCard } from "@/components/portal-ui";
import { QcfMushafPage, usePageLayout, useCarriedWords, wordKey, type WordPlace } from "@/components/QcfMushafPage";
import { callJuz, useJuzApi } from "@/hooks/useJuzTests";
import { getSurahsOnPage } from "@/data/mushaf-index";
import { MISTAKE_KINDS, juzPages, testStatus, type JuzMistake, type JuzTest, type MistakeKind } from "@/lib/juzTests";
import { DEDUCT, DEFAULT_PASS_MARK, MARKS, PERFORMANCE_STEPS, questionOf, scoreOf, type JuzQuestion } from "@/lib/juzQuestions";
import { ErrorNote, MISTAKE_DOT, MistakeList, StatusPill, useDayName, useMistakeCount, useMistakeLabel, useSurahName } from "@/components/juz-tests/shared";
import { ayahTrack, ayahTrackId, playTracks, stopPlayback, usePlayback, useQaidahReciter } from "@/components/QaidahPlayer";
import { RECITERS } from "@/lib/recitation";
import { ringBell } from "@/lib/bell";

const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

/** Each kind of mark, as a pen in the toolbar and a choice when changing a mark. */
const PEN_ON: Record<MistakeKind, string> = {
  tanbih: "bg-violet-600 border-violet-600 text-white",
  memorization: "bg-red-600 border-red-600 text-white",
  tajweed: "bg-amber-500 border-amber-500 text-white",
};
const PEN_OFF: Record<MistakeKind, string> = {
  tanbih: "border-violet-300 text-violet-800 dark:border-violet-700 dark:text-violet-200",
  memorization: "border-red-300 text-red-800 dark:border-red-800 dark:text-red-200",
  tajweed: "border-amber-300 text-amber-800 dark:border-amber-700 dark:text-amber-200",
};

const half = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const key = (surah: number, ayah: number) => surah * 1000 + ayah;

/**
 * Hearing one test, the way the Dubai International Holy Quran Award asks.
 *
 * A toolbar stays at the top: the questions as numbered buttons, and three
 * pens: tanbih, a slip the student corrects themselves once alerted (−½);
 * fath, a word the examiner has to give them (−1); and tajweed (−½). With a pen picked, one tap on a word
 * marks it, with an Undo; tapping a marked word opens it to change, note or
 * remove. The Mushaf sits right under the toolbar, the passage asked in
 * full and the rest dimmed; a swipe turns the page. The score adds up as
 * words are marked, the pass mark suggests Pass or Fail, and the examiner
 * decides. The result and comment go to the child's teacher and parents.
 */
export function JuzTestScreen({ id, role, backHref }: { id: string; role: "teacher" | "admin"; backHref: string }) {
  const { tr } = useLanguage();
  const dayName = useDayName();
  const surahName = useSurahName();
  const count = useMistakeCount();
  const kindLabel = useMistakeLabel();
  const { mode, api } = useJuzApi(role);
  const [test, setTest] = useState<JuzTest | null>(null);
  const [mistakes, setMistakes] = useState<JuzMistake[]>([]);
  const [examiner, setExaminer] = useState(false);
  const [today, setToday] = useState("");
  const [passMark, setPassMark] = useState(DEFAULT_PASS_MARK);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  /** The question being asked, by its number; null shows the Juz as it is. */
  const [asking, setAsking] = useState<number | null>(null);
  /** The pen a tap marks a word with. */
  const [pen, setPen] = useState<MistakeKind>("tanbih");
  /** The last word marked by a tap, for Undo. */
  const [lastMark, setLastMark] = useState<JuzMistake | null>(null);
  /** When the bell was last rung: the line under the pens says what to do next. */
  const [rang, setRang] = useState(0);
  // A qari reciting the opening ayah of the question, in the voice chosen
  // (remembered in this browser, as in the Qa'idah).
  const [reciter, chooseReciter] = useQaidahReciter();
  const playback = usePlayback();
  useEffect(() => () => stopPlayback(), []);
  useEffect(() => {
    if (!rang) return;
    const t = setTimeout(() => setRang(0), 8000);
    return () => clearTimeout(t);
  }, [rang]);

  const [picked, setPicked] = useState<(WordPlace & { page: number }) | null>(null);
  const [kind, setKind] = useState<MistakeKind>("tanbih");
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [performance, setPerformance] = useState<number>(MARKS.performance);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [showMistakes, setShowMistakes] = useState(false);
  const mushafRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  /** The day's next test still to hear, once this one has its result: null while unknown, false when there's none. */
  const [nextTest, setNextTest] = useState<JuzTest | false | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await callJuz<{ test: JuzTest; mistakes: JuzMistake[]; examiner: boolean; today: string; marking?: { pass_mark: number } }>(
        api,
        `/api/juz-tests/${id}`
      );
      setTest(r.test);
      setMistakes(r.mistakes);
      setExaminer(r.examiner);
      setToday(r.today);
      setPassMark(r.marking?.pass_mark ?? DEFAULT_PASS_MARK);
      setComment(r.test.comment ?? "");
      setPerformance(r.test.performance ?? MARKS.performance);
      // An unheard test opens on its first question; one heard, on the Juz.
      const first = r.test.questions?.[0];
      if (first && !r.test.result) {
        setAsking(first.n);
        setPage(first.page);
      } else {
        setPage(juzPages(r.test.juz)[0]);
      }
    } catch (e) {
      setError(tr((e as Error).message));
    }
  }, [api, id, tr]);
  useEffect(() => {
    if (mode !== "loading") load();
  }, [mode, load]);

  // With a result in, the day's next student, so the examiner goes straight on.
  const resultIn = Boolean(test?.result) && examiner;
  const testDate = test?.test_date;
  useEffect(() => {
    if (!resultIn || !testDate) return;
    let live = true;
    callJuz<{ tests: JuzTest[] }>(api, `/api/juz-tests/day?date=${testDate}`)
      .then((r) => {
        if (!live) return;
        const waiting = r.tests.filter((t) => !t.result && t.id !== id).sort((a, b) => a.slot - b.slot);
        setNextTest(waiting.find((t) => t.slot > (test?.slot ?? 0)) ?? waiting[0] ?? false);
      })
      .catch(() => live && setNextTest(false));
    return () => {
      live = false;
    };
  }, [resultIn, testDate, api, id, test?.slot]);

  const [first, last] = test ? juzPages(test.juz) : [1, 1];
  const layout = usePageLayout(page);
  const carried = useCarriedWords(page, layout);
  const marks = useMemo(() => Object.fromEntries(mistakes.map((m) => [wordKey(m), m.kind])), [mistakes]);
  const existing = picked ? mistakes.find((m) => wordKey(m) === wordKey(picked)) : undefined;
  const canMark = examiner && !!test && test.test_date <= today;
  const questions = test?.questions ?? null;
  const current = questions?.find((q) => q.n === asking) ?? null;
  const score = scoreOf(mistakes, canMark ? performance : test?.performance ?? null);
  const suggests: "pass" | "fail" = score.total >= passMark ? "pass" : "fail";

  // Outside the question being asked, the page is dimmed.
  const ayahState = useMemo(() => {
    if (!current) return undefined;
    const lo = key(current.surah, current.ayah);
    const hi = key(current.end_surah, current.end_ayah);
    return (surah: number, ayah: number) => {
      const k = key(surah, ayah);
      return k < lo || k > hi ? ("dim" as const) : k === lo ? ("start" as const) : undefined;
    };
  }, [current]);

  const toMushaf = () => mushafRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const ask = (q: JuzQuestion | null) => {
    stopPlayback();
    setAsking(q?.n ?? null);
    if (q) setPage(q.page);
    toMushaf();
  };
  const inQuestion = (q: JuzQuestion) => mistakes.filter((m) => questionOf(questions, m.surah, m.ayah)?.n === q.n);
  const turn = (by: number) => setPage((p) => Math.max(first, Math.min(last, p + by)));

  /** A tap on a word: marked at once with the pen, or, if already marked, opened to change. */
  const tapWord = async (w: WordPlace) => {
    if (!canMark || saving) return;
    const had = mistakes.find((m) => wordKey(m) === wordKey(w));
    if (had) {
      setPicked({ ...w, page });
      setKind(had.kind);
      setNote(had.note ?? "");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const r = await callJuz<{ mistakes: JuzMistake[] }>(api, `/api/juz-tests/${id}/mistakes`, "POST", { ...w, page, kind: pen, note: "" });
      setMistakes(r.mistakes);
      setLastMark(r.mistakes.find((m) => wordKey(m) === wordKey(w)) ?? null);
      setRang(0);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (m: JuzMistake) => {
    setSaving(true);
    try {
      const r = await callJuz<{ mistakes: JuzMistake[] }>(api, `/api/juz-tests/${id}/mistakes?mistake_id=${encodeURIComponent(m.id)}`, "DELETE");
      setMistakes(r.mistakes);
      setPicked(null);
      if (lastMark?.id === m.id) setLastMark(null);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setSaving(false);
    }
  };

  const saveMistake = async () => {
    if (!picked) return;
    setSaving(true);
    try {
      const r = await callJuz<{ mistakes: JuzMistake[] }>(api, `/api/juz-tests/${id}/mistakes`, "POST", { ...picked, kind, note });
      setMistakes(r.mistakes);
      setPicked(null);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setSaving(false);
    }
  };

  const redraw = async (q: JuzQuestion) => {
    setSaving(true);
    setError("");
    try {
      const r = await callJuz<{ test: JuzTest }>(api, `/api/juz-tests/${id}`, "PATCH", { redraw: q.n });
      setTest(r.test);
      const next = r.test.questions?.find((x) => x.n === q.n);
      if (next) ask(next);
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setSaving(false);
    }
  };

  const decide = async (result: "pass" | "fail") => {
    setSaving(true);
    setSaved("");
    try {
      const r = await callJuz<{ test: JuzTest }>(api, `/api/juz-tests/${id}`, "PATCH", { result, comment, performance });
      setTest(r.test);
      setSaved(result === "pass" ? tr("Saved: passed.") : tr("Saved: failed."));
    } catch (e) {
      setError(tr((e as Error).message));
    } finally {
      setSaving(false);
    }
  };

  if (!test) {
    return (
      <div className="space-y-4 max-w-3xl">
        <Link href={backHref} className="text-[13px] font-semibold text-ink-muted hover:text-ink"><span aria-hidden className="inline-block rtl:rotate-180">←</span> {tr("Back to the day's tests")}</Link>
        {error ? <ErrorNote>{error}</ErrorNote> : <LoadingNote rows={5} />}
      </div>
    );
  }

  const surahsHere = getSurahsOnPage(page);
  const status = testStatus(test, today);
  const where = (s: number, a: number) => `${surahName(s)} ${s}:${a}`;
  const nextQuestion = current && questions ? questions.find((q) => q.n === current.n + 1) ?? null : null;
  const showScore = canMark || test.score !== null;
  const shownScore = canMark ? score.total : test.score ?? score.total;
  const toolbar = canMark || (questions && questions.length > 0);

  return (
    <div className="space-y-3 max-w-3xl">
      <Link href={backHref} className="text-[13px] font-semibold text-ink-muted hover:text-ink"><span aria-hidden className="inline-block rtl:rotate-180">←</span> {tr("Back to the day's tests")}</Link>

      <div className="card-quiet p-3 sm:p-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="w-10 h-10 rounded-full bg-brand-navy text-white grid place-items-center text-[15px] font-bold tabular-nums">{test.slot}</span>
        <div className="min-w-0 flex-1">
          <p className="page-title text-lg sm:text-xl leading-tight">{test.student_name}</p>
          <p className="text-[12px] text-ink-muted">
            {tr("Juz {juz}", { juz: test.juz })} · {dayName(test.test_date, today)}
            {test.teacher_name ? ` · ${tr("Teacher: {name}", { name: test.teacher_name })}` : ""}
          </p>
        </div>
        {showScore && (
          <button
            type="button"
            onClick={() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className="text-end leading-tight"
            aria-label={tr("Score")}
          >
            <span className="block text-[20px] font-bold tabular-nums text-ink">
              {half(shownScore)}
              <span className="text-[12px] font-normal text-ink-muted">/100</span>
            </span>
            {canMark && !test.result && (
              <span className={`block text-[11px] font-semibold ${suggests === "pass" ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`}>
                {suggests === "pass" ? tr("On course to pass") : tr("Below the pass mark")}
              </span>
            )}
          </button>
        )}
        <StatusPill status={status} waitingLabel={tr("Not yet")} />
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {/* The toolbar: questions and pens, always in reach while listening. */}
      {toolbar && (
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] md:top-0 z-30 -mx-1 px-1 py-1.5 sm:py-2 bg-surface-bg/95 backdrop-blur space-y-1.5 sm:space-y-2">
          {questions && questions.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-2.5 pe-2.5 -mt-2" role="group" aria-label={tr("Questions")}>
              {questions.map((q) => {
                const on = q.n === asking;
                const n = inQuestion(q).length;
                return (
                  <button
                    key={q.n}
                    type="button"
                    onClick={() => ask(on ? null : q)}
                    aria-pressed={on}
                    aria-label={tr("Question {n}", { n: q.n })}
                    className={`relative min-w-10 h-10 sm:min-w-11 sm:h-11 px-3 rounded-xl border-2 text-[15px] font-bold tabular-nums flex-shrink-0 transition ${
                      on ? "bg-brand-navy border-brand-navy text-white" : "border-surface-border bg-surface-card text-ink"
                    }`}
                  >
                    {q.n}
                    {n > 0 && (
                      <span className="absolute -top-1.5 -end-1.5 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] leading-5 font-bold">{n}</span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => ask(null)}
                aria-pressed={asking === null}
                className={`h-10 sm:h-11 px-3 rounded-xl border-2 text-[13px] font-semibold flex-shrink-0 transition ${
                  asking === null ? "bg-brand-navy border-brand-navy text-white" : "border-surface-border bg-surface-card text-ink"
                }`}
              >
                {tr("Whole Juz")}
              </button>
            </div>
          )}
          {canMark && (
            <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => {
                  ringBell();
                  setPen("tanbih");
                  setRang(Date.now());
                }}
                aria-label={tr("Ring the bell")}
                className="h-10 sm:h-11 px-2.5 max-[380px]:px-2 sm:px-3.5 rounded-xl border-2 border-amber-500 bg-amber-400 text-amber-950 text-[13px] font-bold whitespace-nowrap flex-shrink-0 flex items-center gap-1 sm:gap-1.5 active:scale-95 transition"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                {tr("Ring")}
              </button>
              <span className="w-px h-7 bg-surface-border flex-shrink-0 mx-0 sm:mx-0.5" aria-hidden />
              <div className="flex items-center gap-1 sm:gap-1.5" role="radiogroup" aria-label={tr("Mark with")}>
              {MISTAKE_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={pen === k}
                  onClick={() => setPen(k)}
                  className={`h-10 sm:h-11 px-2 max-[380px]:px-1.5 sm:px-3 rounded-xl border-2 text-[12.5px] max-[380px]:text-[12px] sm:text-[13px] font-semibold whitespace-nowrap flex-shrink-0 transition ${pen === k ? PEN_ON[k] : PEN_OFF[k]}`}
                >
                  {k === "tanbih" ? tr("Tanbih") : k === "memorization" ? tr("Fath") : tr("Tajweed")}{" "}
                  <span className="tabular-nums opacity-90">−{half(DEDUCT[k])}</span>
                </button>
              ))}
              </div>
            </div>
          )}
          {canMark && (
            // One line, always there, so the toolbar keeps its height: the last
            // mark with its Undo, or how marking works.
            <p className="min-h-5 flex items-center gap-2 text-[12px] text-ink-muted" aria-live="polite">
              {rang ? (
                <span className="truncate font-semibold text-amber-800 dark:text-amber-200">
                  {tr("Bell rung. Tap the word: Tanbih if they put it right, Fath if you give it.")}
                </span>
              ) : lastMark ? (
                <>
                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${MISTAKE_DOT[lastMark.kind]}`} aria-hidden />
                  <span className="truncate">
                    {tr("{kind} marked on {where}", { kind: kindLabel(lastMark.kind), where: `${surahName(lastMark.surah)} ${lastMark.surah}:${lastMark.ayah}` })}
                  </span>
                  <button type="button" disabled={saving} onClick={() => remove(lastMark)} className="font-semibold text-ink underline underline-offset-2 flex-shrink-0">
                    {tr("Undo")}
                  </button>
                </>
              ) : (
                <span className="truncate">{tr("Pick a pen, then tap the word. Tap a marked word to change it.")}</span>
              )}
            </p>
          )}
        </div>
      )}

      {current && (
        <div className="rounded-xl border border-brand-navy/25 bg-brand-navy/5 dark:bg-brand-gold/10 px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 flex-1 text-[14px] text-ink">
            <span className="font-semibold">{tr("Question {n} of {count}", { n: current.n, count: questions?.length ?? 0 })}:</span>{" "}
            {tr("read from {start} (in blue), they carry on to {end}", {
              start: where(current.surah, current.ayah),
              end: current.end_surah === current.surah ? `${current.end_surah}:${current.end_ayah}` : where(current.end_surah, current.end_ayah),
            })}
          </p>
          {canMark && !test.result && inQuestion(current).length === 0 && (
            <button type="button" disabled={saving} onClick={() => redraw(current)} className="text-[12px] font-semibold text-ink-muted underline underline-offset-2">
              {tr("Change this question")}
            </button>
          )}
          {(() => {
            // The opening ayah, recited by a qari, for the student to carry on from.
            const lesson = `juz-test:${test.id}:${current.n}`;
            const track = ayahTrackId([current.surah, current.ayah]);
            const playing = playback.lesson === lesson && playback.track === track;
            const failed = playback.failed?.lesson === lesson;
            return (
              <div className="w-full flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => (playing ? stopPlayback() : playTracks(lesson, [ayahTrack(reciter, [current.surah, current.ayah])]))}
                  className={`h-10 px-3.5 rounded-xl border-2 text-[13px] font-semibold flex items-center gap-2 transition ${
                    playing ? "bg-brand-navy border-brand-navy text-white" : "bg-surface-card border-brand-navy/40 text-ink"
                  } ${playing && playback.loading ? "animate-pulse" : ""}`}
                >
                  <span aria-hidden>{playing ? "■" : "▶"}</span>
                  {playing ? tr("Stop") : tr("Qari recites {where}", { where: `${current.surah}:${current.ayah}` })}
                </button>
                <label className="flex items-center gap-1.5 text-[12px] text-ink-muted">
                  <span className="sr-only">{tr("Reciter")}</span>
                  <select
                    value={reciter.id}
                    onChange={(e) => chooseReciter(e.target.value)}
                    className="h-10 bg-surface-card border border-surface-border rounded-lg px-2 text-[13px] text-ink"
                    aria-label={tr("Reciter")}
                  >
                    {RECITERS.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-[12px] text-ink-muted">
                  {failed ? tr("The recitation didn't play. Check the internet connection and try again.") : tr("The student carries on from the next ayah.")}
                </span>
              </div>
            );
          })()}
        </div>
      )}

      <div
        ref={mushafRef}
        className="mushaf-root scroll-mt-36"
        onTouchStart={(e) => (swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
        onTouchEnd={(e) => {
          const s = swipe.current;
          swipe.current = null;
          if (!s) return;
          const dx = e.changedTouches[0].clientX - s.x;
          const dy = e.changedTouches[0].clientY - s.y;
          // The Mushaf turns to the left: a swipe to the right brings the next page.
          if (Math.abs(dx) > 70 && Math.abs(dy) < 50) turn(dx > 0 ? 1 : -1);
        }}
      >
        <div className="mushaf-page relative mx-auto bg-[var(--mushaf-page)] text-[var(--mushaf-ink)] flex flex-col aspect-[1/1.545] overflow-hidden rounded-sm shadow-[0_1px_4px_rgba(60,45,20,0.12)]">
          <div className="relative px-[5%] pt-[3%] pb-[4%] flex flex-col flex-1 min-h-0" dir="rtl" lang="ar">
            <QcfMushafPage
              pageNum={page}
              layout={carried === null ? null : layout}
              playingKey={null}
              onAyahClick={() => {}}
              onWordClick={canMark ? (w) => tapWord(w) : undefined}
              wordMarks={marks}
              carriedWords={carried ?? 0}
              ayahState={ayahState}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2" dir="ltr">
        {/* The Mushaf turns to the left: the next page is on the left. */}
        <button type="button" disabled={page >= last} onClick={() => turn(1)} className="btn btn-secondary">
          ← {tr("Next page")}
        </button>
        <span className="text-[12px] text-ink-muted tabular-nums text-center">
          {tr("page {page}", { page })}
          <span className="hidden sm:inline"> · {surahsHere.map((s) => surahName(s.id)).join(" · ")}</span>
        </span>
        <button type="button" disabled={page <= first} onClick={() => turn(-1)} className="btn btn-secondary">
          {tr("Previous page")} →
        </button>
      </div>

      {current &&
        (nextQuestion ? (
          <button type="button" onClick={() => ask(nextQuestion)} className="btn btn-primary w-full min-h-12 text-[15px]">
            {tr("Next question")} ({nextQuestion.n}/{questions?.length}) →
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAsking(null);
              resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className="btn btn-primary w-full min-h-12 text-[15px]"
          >
            {tr("Done: to the result")} ↓
          </button>
        ))}

      <SectionCard
        title={tr("Mistakes")}
        note={
          mistakes.length ? (
            <button type="button" onClick={() => setShowMistakes((v) => !v)} className="underline underline-offset-2">
              {count(mistakes)} · {showMistakes ? tr("Hide") : tr("Show")}
            </button>
          ) : undefined
        }
      >
        {mistakes.length === 0 || showMistakes ? (
          <MistakeList
            mistakes={mistakes}
            questions={questions}
            onPick={(m) => {
              setPage(m.page);
              if (canMark) {
                setPicked({ surah: m.surah, ayah: m.ayah, word: m.word, page: m.page });
                setKind(m.kind);
                setNote(m.note ?? "");
              } else toMushaf();
            }}
          />
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {mistakes.map((m) => (
              <span key={m.id} className={`w-2.5 h-2.5 rounded-full ${MISTAKE_DOT[m.kind]}`} aria-hidden />
            ))}
          </div>
        )}
      </SectionCard>

      <div ref={resultRef} className="scroll-mt-36">
        <SectionCard title={tr("Result")} note={test.tested_at && test.examiner_name ? tr("Heard by {name}", { name: test.examiner_name }) : undefined}>
          <div className="space-y-3">
            {showScore && (
              <div className="rounded-xl border border-surface-border divide-y divide-surface-border">
                <ScoreRow
                  label={tr("Memorization")}
                  of={MARKS.memorization}
                  value={score.memorization}
                  detail={[
                    score.counts.tanbih ? tr("{count} × tanbih −{each}", { count: score.counts.tanbih, each: half(DEDUCT.tanbih) }) : "",
                    score.counts.memorization ? tr("{count} × fath −{each}", { count: score.counts.memorization, each: half(DEDUCT.memorization) }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
                <ScoreRow
                  label={tr("Tajweed")}
                  of={MARKS.tajweed}
                  value={score.tajweed}
                  detail={score.counts.tajweed ? tr("{count} × tajweed −{each}", { count: score.counts.tajweed, each: half(DEDUCT.tajweed) }) : ""}
                />
                <div className="px-3 py-2 space-y-1.5">
                  <span className="block text-[14px] text-ink">
                    {tr("Performance and voice")} <span className="text-ink-muted">/ {MARKS.performance}</span>
                  </span>
                  {canMark ? (
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={tr("Performance and voice")}>
                      {[...PERFORMANCE_STEPS].reverse().map((p) => (
                        <button
                          key={p}
                          type="button"
                          role="radio"
                          aria-checked={performance === p}
                          onClick={() => setPerformance(p)}
                          className={`min-w-10 h-10 px-2 rounded-lg border text-[13px] font-semibold tabular-nums transition ${
                            performance === p ? "bg-brand-navy border-brand-navy text-white" : "border-surface-border text-ink"
                          }`}
                        >
                          {half(p)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[14px] font-semibold tabular-nums">{half(score.performance)}</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-3 px-3 py-2.5 bg-surface-bg/60">
                  <span className="text-[14px] font-semibold text-ink">{tr("Score")}</span>
                  <span className="text-[18px] font-bold tabular-nums text-ink">
                    {half(shownScore)} <span className="text-[13px] font-normal text-ink-muted">/ 100</span>
                  </span>
                </div>
              </div>
            )}
            {canMark ? (
              <>
                <p className="text-[12px] text-ink-muted">
                  {tr("Pass mark {mark}: this score suggests {result}. The result is yours to give.", {
                    mark: passMark,
                    result: suggests === "pass" ? tr("Pass") : tr("Fail"),
                  })}
                </p>
                <label className="block">
                  <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Comment for the teacher and parent")}</span>
                  <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={1000} className={`${field} resize-none`} />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => decide("pass")}
                    className={`btn ${test.result === "pass" ? "bg-green-700 text-white" : "btn-secondary"} w-full min-h-12 ${
                      !test.result && suggests === "pass" ? "ring-2 ring-green-600 ring-offset-2 ring-offset-surface-card" : ""
                    }`}
                  >
                    ✓ {tr("Pass")}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => decide("fail")}
                    className={`btn ${test.result === "fail" ? "bg-red-700 text-white" : "btn-secondary"} w-full min-h-12 ${
                      !test.result && suggests === "fail" ? "ring-2 ring-red-600 ring-offset-2 ring-offset-surface-card" : ""
                    }`}
                  >
                    ✕ {tr("Fail")}
                  </button>
                </div>
                {saved && <p className="text-[13px] font-semibold text-green-700 dark:text-green-300">{saved}</p>}
                {test.result &&
                  nextTest !== null &&
                  (nextTest ? (
                    <Link
                      href={`${backHref}/${nextTest.id}`}
                      className="flex items-center gap-3 rounded-xl bg-brand-navy text-white px-4 py-3 hover:opacity-95 transition"
                    >
                      <span className="w-9 h-9 rounded-full bg-white/15 grid place-items-center text-[14px] font-bold tabular-nums flex-shrink-0">{nextTest.slot}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12px] opacity-80">{tr("Next student")}</span>
                        <span className="block text-[15px] font-semibold truncate">
                          {nextTest.student_name} · {tr("Juz {juz}", { juz: nextTest.juz })}
                        </span>
                      </span>
                      <span aria-hidden className="text-[18px] rtl:rotate-180">→</span>
                    </Link>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-green-300 dark:border-green-800/50 bg-green-50 dark:bg-green-950/30 px-4 py-3">
                      <span className="text-[14px] font-semibold text-green-800 dark:text-green-200">✓ {tr("Everyone booked for this day has been heard.")}</span>
                      <Link href={backHref} className="text-[13px] font-semibold underline underline-offset-2 text-green-800 dark:text-green-200">
                        {tr("Back to the day's tests")}
                      </Link>
                    </div>
                  ))}
              </>
            ) : test.comment ? (
              <p className="text-[14px] text-ink-body font-serif italic">“{test.comment}”</p>
            ) : (
              !showScore && <p className="text-[13px] text-ink-muted">{test.test_date > today ? tr("This test is booked for a later day.") : tr("No result yet.")}</p>
            )}
          </div>
        </SectionCard>
      </div>

      {picked && (
        <Modal
          title={existing ? tr("Change this mistake") : tr("Mark a mistake")}
          subtitle={`${surahName(picked.surah)} ${picked.surah}:${picked.ayah} · ${tr("word {word}", { word: picked.word })}`}
          onClose={() => setPicked(null)}
        >
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {MISTAKE_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  aria-pressed={kind === k}
                  className={`rounded-xl border-2 px-2 py-2.5 text-center transition ${kind === k ? PEN_ON[k] : PEN_OFF[k]}`}
                >
                  <span className="block text-[13px] font-semibold">{k === "tanbih" ? tr("Tanbih") : k === "memorization" ? tr("Fath") : tr("Tajweed")}</span>
                  <span className="block text-[12px] tabular-nums opacity-90">−{half(DEDUCT[k])}</span>
                </button>
              ))}
            </div>
            <p className="text-[12px] text-ink-muted">
              {kindLabel(kind)}:{" "}
              {kind === "tanbih"
                ? tr("A slip they corrected themselves after your tanbih")
                : kind === "memorization"
                  ? tr("You had to give them the word")
                  : tr("A tajweed rule not kept")}
            </p>
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Note (optional)")}</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} placeholder={tr("e.g. Madd too short")} />
            </label>
            <div className="flex gap-2">
              <button type="button" disabled={saving} onClick={saveMistake} className="btn btn-primary flex-1">
                {tr("Save")}
              </button>
              {existing && (
                <button type="button" disabled={saving} onClick={() => remove(existing)} className="btn btn-destructive">
                  {tr("Remove")}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ScoreRow({ label, of, value, detail }: { label: string; of: number; value: number; detail: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="min-w-0">
        <span className="block text-[14px] text-ink">
          {label} <span className="text-ink-muted">/ {of}</span>
        </span>
        {detail && <span className="block text-[12px] text-ink-muted">{detail}</span>}
      </span>
      <span className="text-[14px] font-semibold tabular-nums">{half(value)}</span>
    </div>
  );
}
