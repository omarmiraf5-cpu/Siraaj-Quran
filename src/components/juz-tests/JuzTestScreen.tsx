"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { LoadingNote, Modal, SectionCard } from "@/components/portal-ui";
import { QcfMushafPage, usePageLayout, useCarriedWords, wordKey, type WordPlace } from "@/components/QcfMushafPage";
import { callJuz, useJuzApi } from "@/hooks/useJuzTests";
import { getSurahsOnPage } from "@/data/mushaf-index";
import { MISTAKE_KINDS, juzPages, testStatus, type JuzMistake, type JuzTest, type MistakeKind } from "@/lib/juzTests";
import { DEDUCT, DEFAULT_PASS_MARK, MARKS, PERFORMANCE_STEPS, questionOf, scoreOf, type JuzQuestion } from "@/lib/juzQuestions";
import { ErrorNote, MISTAKE_DOT, MistakeList, StatusPill, useDayName, useMistakeCount, useMistakeLabel, useSurahName } from "@/components/juz-tests/shared";

const field =
  "w-full bg-surface-card border border-surface-border rounded-xl px-3 py-2.5 text-sm text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";

const KIND_STYLE: Record<MistakeKind, string> = {
  tanbih: "border-violet-500 bg-violet-50 dark:bg-violet-950/30 text-violet-800 dark:text-violet-200",
  memorization: "border-red-600 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200",
  tajweed: "border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200",
};

const half = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const key = (surah: number, ayah: number) => surah * 1000 + ayah;

/**
 * Hearing one test, the way the Dubai International Holy Quran Award asks:
 * the questions drawn across the Juz, one at a time. The examiner reads
 * the opening of each passage and the student carries on; the rest of the
 * page is dimmed. Tapping a word marks a slip put right at the bell
 * (tanbih, −½), a word the examiner had to give (−1), or a tajweed mistake
 * (−½). The score comes to 100 with the performance mark (out of 5), the
 * pass mark suggests Pass or Fail, and the examiner decides. The result and
 * comment go to the child's teacher and parents.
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

  const [picked, setPicked] = useState<(WordPlace & { page: number }) | null>(null);
  const [kind, setKind] = useState<MistakeKind>("tanbih");
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [performance, setPerformance] = useState<number>(MARKS.performance);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");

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
      return k < lo || k > hi ? ("dim" as const) : undefined;
    };
  }, [current]);

  const ask = (q: JuzQuestion | null) => {
    setAsking(q?.n ?? null);
    if (q) setPage(q.page);
  };
  const inQuestion = (q: JuzQuestion) => mistakes.filter((m) => questionOf(questions, m.surah, m.ayah)?.n === q.n);

  const openWord = (w: WordPlace, onPage = page) => {
    if (!canMark) return;
    const had = mistakes.find((m) => wordKey(m) === wordKey(w));
    setPicked({ ...w, page: onPage });
    setKind(had?.kind ?? "tanbih");
    setNote(had?.note ?? "");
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
  const removeMistake = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      const r = await callJuz<{ mistakes: JuzMistake[] }>(api, `/api/juz-tests/${id}/mistakes?mistake_id=${encodeURIComponent(existing.id)}`, "DELETE");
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

  return (
    <div className="space-y-4 max-w-3xl">
      <Link href={backHref} className="text-[13px] font-semibold text-ink-muted hover:text-ink"><span aria-hidden className="inline-block rtl:rotate-180">←</span> {tr("Back to the day's tests")}</Link>

      <div className="card-quiet p-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="w-11 h-11 rounded-full bg-brand-navy text-white grid place-items-center text-[16px] font-bold tabular-nums">{test.slot}</span>
        <div className="min-w-0 flex-1">
          <p className="page-title text-xl">{test.student_name}</p>
          <p className="text-[13px] text-ink-muted">
            {tr("Juz {juz}", { juz: test.juz })} · {tr("page {page}", { page })} · {surahsHere.map((s) => surahName(s.id)).join(" · ")}
          </p>
          <p className="text-[12px] text-ink-muted">
            {dayName(test.test_date, today)}
            {test.teacher_name ? ` · ${tr("Teacher: {name}", { name: test.teacher_name })}` : ""}
          </p>
        </div>
        {test.score !== null && <span className="text-[15px] font-bold tabular-nums text-ink">{half(test.score)}/100</span>}
        <StatusPill status={status} waitingLabel={tr("Not yet")} />
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      {questions && (
        <SectionCard title={tr("Questions")} note={tr("{count} across the Juz", { count: questions.length })}>
          <ol className="grid gap-1.5">
            {questions.map((q) => {
              const here = inQuestion(q);
              const on = q.n === asking;
              return (
                <li key={q.n}>
                  <button
                    type="button"
                    onClick={() => ask(on ? null : q)}
                    aria-pressed={on}
                    className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2 text-start transition ${
                      on ? "border-brand-navy bg-brand-navy/5 dark:bg-brand-gold/10" : "border-surface-border hover:bg-surface-bg"
                    }`}
                  >
                    <span className={`w-7 h-7 rounded-full grid place-items-center text-[13px] font-bold tabular-nums flex-shrink-0 ${on ? "bg-brand-navy text-white" : "bg-surface-bg text-ink"}`}>
                      {q.n}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-ink">
                        {where(q.surah, q.ayah)} <span className="text-ink-muted font-normal">→ {q.end_surah === q.surah ? q.end_ayah : `${surahName(q.end_surah)} ${q.end_surah}:${q.end_ayah}`}</span>
                      </span>
                      <span className="block text-[12px] text-ink-muted">
                        {q.page === q.end_page ? tr("page {page}", { page: q.page }) : tr("pages {from}–{to}", { from: q.page, to: q.end_page })}
                        {here.length ? ` · ${count(here)}` : ""}
                      </span>
                    </span>
                    {here.length > 0 && (
                      <span className="flex gap-0.5" aria-hidden>
                        {here.slice(0, 6).map((m) => (
                          <span key={m.id} className={`w-2 h-2 rounded-full ${MISTAKE_DOT[m.kind]}`} />
                        ))}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </SectionCard>
      )}

      {current && (
        <div className="rounded-2xl border-2 border-brand-navy/30 bg-brand-navy/5 dark:bg-brand-gold/10 p-4 space-y-2">
          <p className="eyebrow">{tr("Question {n} of {count}", { n: current.n, count: questions?.length ?? 0 })}</p>
          <p className="text-[15px] text-ink">
            {tr("Read the opening of {start} to the student. They carry on to {end}.", {
              start: where(current.surah, current.ayah),
              end: where(current.end_surah, current.end_ayah),
            })}
          </p>
          {canMark && (
            <p className="text-[12px] text-ink-muted">
              {tr("Ring the bell at a slip: if they put it right, tap the word as a bell (−½). If you have to give them the word, mark it memorization (−1). Tajweed mistakes are −½.")}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {nextQuestion ? (
              <button type="button" onClick={() => ask(nextQuestion)} className="btn btn-primary text-[13px]">
                {tr("Next question")} →
              </button>
            ) : (
              <button type="button" onClick={() => ask(null)} className="btn btn-primary text-[13px]">
                {tr("Done: to the result")}
              </button>
            )}
            {canMark && !test.result && inQuestion(current).length === 0 && (
              <button type="button" disabled={saving} onClick={() => redraw(current)} className="btn btn-secondary text-[13px]">
                {tr("Change this question")}
              </button>
            )}
            <button type="button" onClick={() => ask(null)} className="btn btn-ghost text-[13px]">
              {tr("Show the whole Juz")}
            </button>
          </div>
        </div>
      )}

      {canMark && !current && (
        <p className="text-[12px] text-ink-muted">{tr("Tap a word to mark it: violet a bell, red memorization, amber tajweed.")}</p>
      )}

      <div className="mushaf-root">
        <div className="mushaf-page relative mx-auto bg-[var(--mushaf-page)] text-[var(--mushaf-ink)] flex flex-col aspect-[1/1.545] overflow-hidden rounded-sm shadow-[0_1px_4px_rgba(60,45,20,0.12)]">
          <div className="relative px-[5%] pt-[3%] pb-[4%] flex flex-col flex-1 min-h-0" dir="rtl" lang="ar">
            <QcfMushafPage
              pageNum={page}
              layout={carried === null ? null : layout}
              playingKey={null}
              onAyahClick={() => {}}
              onWordClick={canMark ? (w) => openWord(w) : undefined}
              wordMarks={marks}
              carriedWords={carried ?? 0}
              ayahState={ayahState}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2" dir="ltr">
        {/* The Mushaf turns to the left: the next page is on the left. */}
        <button type="button" disabled={page >= last} onClick={() => setPage((p) => Math.min(last, p + 1))} className="btn btn-secondary">
          ← {tr("Next page")}
        </button>
        <span className="text-[13px] text-ink-muted tabular-nums">
          {page - first + 1} / {last - first + 1}
        </span>
        <button type="button" disabled={page <= first} onClick={() => setPage((p) => Math.max(first, p - 1))} className="btn btn-secondary">
          {tr("Previous page")} →
        </button>
      </div>

      <SectionCard title={tr("Mistakes")} note={mistakes.length ? count(mistakes) : undefined}>
        <MistakeList
          mistakes={mistakes}
          questions={questions}
          onPick={
            canMark
              ? (m) => {
                  setPage(m.page);
                  openWord(m, m.page);
                }
              : (m) => setPage(m.page)
          }
        />
      </SectionCard>

      <SectionCard title={tr("Result")} note={test.tested_at && test.examiner_name ? tr("Heard by {name}", { name: test.examiner_name }) : undefined}>
        <div className="space-y-3">
          {showScore && (
            <div className="rounded-xl border border-surface-border divide-y divide-surface-border">
              <ScoreRow
                label={tr("Memorization")}
                of={MARKS.memorization}
                value={score.memorization}
                detail={[
                  score.counts.tanbih ? tr("{count} × bell −{each}", { count: score.counts.tanbih, each: half(DEDUCT.tanbih) }) : "",
                  score.counts.memorization ? tr("{count} × word given −{each}", { count: score.counts.memorization, each: half(DEDUCT.memorization) }) : "",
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
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-[14px] text-ink">
                  {tr("Performance and voice")} <span className="text-ink-muted">/ {MARKS.performance}</span>
                </span>
                {canMark ? (
                  <select
                    value={performance}
                    onChange={(e) => setPerformance(Number(e.target.value))}
                    aria-label={tr("Performance and voice")}
                    className="bg-surface-card border border-surface-border rounded-lg px-2 py-1 text-[14px] tabular-nums"
                  >
                    {PERFORMANCE_STEPS.map((p) => (
                      <option key={p} value={p}>
                        {half(p)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[14px] font-semibold tabular-nums">{half(score.performance)}</span>
                )}
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-2.5 bg-surface-bg/60">
                <span className="text-[14px] font-semibold text-ink">{tr("Score")}</span>
                <span className="text-[18px] font-bold tabular-nums text-ink">
                  {half(canMark ? score.total : test.score ?? score.total)} <span className="text-[13px] font-normal text-ink-muted">/ 100</span>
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
                  className={`btn ${test.result === "pass" ? "bg-green-700 text-white" : "btn-secondary"} w-full ${
                    !test.result && suggests === "pass" ? "ring-2 ring-green-600 ring-offset-2 ring-offset-surface-card" : ""
                  }`}
                >
                  ✓ {tr("Pass")}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => decide("fail")}
                  className={`btn ${test.result === "fail" ? "bg-red-700 text-white" : "btn-secondary"} w-full ${
                    !test.result && suggests === "fail" ? "ring-2 ring-red-600 ring-offset-2 ring-offset-surface-card" : ""
                  }`}
                >
                  ✕ {tr("Fail")}
                </button>
              </div>
              {saved && <p className="text-[13px] font-semibold text-green-700 dark:text-green-300">{saved}</p>}
            </>
          ) : test.comment ? (
            <p className="text-[14px] text-ink-body font-serif italic">“{test.comment}”</p>
          ) : (
            !showScore && <p className="text-[13px] text-ink-muted">{test.test_date > today ? tr("This test is booked for a later day.") : tr("No result yet.")}</p>
          )}
        </div>
      </SectionCard>

      {picked && (
        <Modal
          title={existing ? tr("Change this mistake") : tr("Mark a mistake")}
          subtitle={`${surahName(picked.surah)} ${picked.surah}:${picked.ayah} · ${tr("word {word}", { word: picked.word })}`}
          onClose={() => setPicked(null)}
        >
          <div className="p-5 space-y-4">
            <div className="grid gap-2">
              {MISTAKE_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  aria-pressed={kind === k}
                  className={`rounded-xl border-2 px-3 py-2.5 text-start transition ${kind === k ? KIND_STYLE[k] : "border-surface-border text-ink"}`}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="text-[14px] font-semibold">{kindLabel(k)}</span>
                    <span className="text-[13px] font-bold tabular-nums">−{half(DEDUCT[k])}</span>
                  </span>
                  <span className="block text-[12px] opacity-80">
                    {k === "tanbih"
                      ? tr("A slip they put right when you rang the bell")
                      : k === "memorization"
                        ? tr("You had to give them the word")
                        : tr("A tajweed rule not kept")}
                  </span>
                </button>
              ))}
            </div>
            <label className="block">
              <span className="block text-[12px] font-semibold text-ink-muted mb-1.5">{tr("Note (optional)")}</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={field} placeholder={tr("e.g. Madd too short")} />
            </label>
            <div className="flex gap-2">
              <button type="button" disabled={saving} onClick={saveMistake} className="btn btn-primary flex-1">
                {tr("Save")}
              </button>
              {existing && (
                <button type="button" disabled={saving} onClick={removeMistake} className="btn btn-destructive">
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
