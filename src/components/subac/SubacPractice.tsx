"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { Confetti } from "@/components/student-ui";
import { SURAHS } from "@/data/mushaf-index";
import { RECITERS, getAudioSources } from "@/lib/recitation";
import { checkAyah, reciterOf, type Check } from "@/lib/subac";

/*
 * Subac: the qari recites an ayah, the student recites the next, in turns,
 * through a surah or part of one. The student's ayahs are heard by the
 * phone's own speech recognition and checked word by word against the
 * Mushaf text (lib/subac.ts). Where the browser has no speech recognition,
 * the student checks themselves against the text instead.
 */

type Who = "qari" | "student";
type Step = "qari" | "ready" | "listening" | "checked" | "replay" | "self";
interface Result {
  right: boolean;
  tries: number;
  helped: boolean;
  missed: string[];
}

/* The browser's speech recognition, as much of it as this page uses. */
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const field =
  "w-full min-h-11 bg-surface-card border border-surface-border rounded-2xl px-3 py-2.5 text-[15px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";
/** A pause this long after the last word heard ends the student's turn. */
const SILENCE_MS = 2500;

export function SubacPractice() {
  const { tr, language } = useLanguage();
  const [quran, setQuran] = useState<string[][] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [canHear, setCanHear] = useState<boolean | null>(null);

  // Setup
  const [surah, setSurah] = useState(93);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(11);
  const [first, setFirst] = useState<Who>("qari");
  const [reciterId, setReciterId] = useState(RECITERS.find((r) => r.id === "husary")?.id ?? RECITERS[0].id);

  // The session
  const [phase, setPhase] = useState<"setup" | "running" | "done">("setup");
  const [ayah, setAyah] = useState(1);
  const [step, setStep] = useState<Step>("qari");
  const [heardSoFar, setHeardSoFar] = useState("");
  const [check, setCheck] = useState<Check | null>(null);
  const [peek, setPeek] = useState(false);
  const [qariFailed, setQariFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<Record<number, Result>>({});
  const [burst, setBurst] = useState(0);

  const audio = useRef<HTMLAudioElement | null>(null);
  const rec = useRef<Recognition | null>(null);
  const timers = useRef<number[]>([]);
  const live = useRef(true);

  useEffect(() => {
    // Set here as well as in useRef: React may mount a page, unmount it and
    // mount it again, and the unmount below turns this off.
    live.current = true;
    setCanHear(recognitionClass() !== null);
    fetch("/mushaf/search.json")
      .then((r) => r.json())
      .then((data: string[][]) => setQuran(data))
      .catch(() => setLoadError(tr("Could not load the Quran text. Check your connection.")));
    return () => {
      live.current = false;
      timers.current.forEach((t) => window.clearTimeout(t));
      rec.current?.abort();
      audio.current?.pause();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = SURAHS[surah - 1];
  const reciter = RECITERS.find((r) => r.id === reciterId) ?? RECITERS[0];
  const textOf = useCallback((a: number) => quran?.[surah - 1]?.[a - 1] ?? "", [quran, surah]);
  const surahName = (id: number) => (language === "ar" ? SURAHS[id - 1].name : SURAHS[id - 1].englishName);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(() => live.current && fn(), ms));
  };
  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  /* ── The qari ── */
  const play = useCallback(
    (a: number, then: () => void) => {
      const el = audio.current ?? (audio.current = new Audio());
      const urls = getAudioSources(reciter, surah, a);
      let i = 0;
      setQariFailed(false);
      const tryNext = () => {
        if (i >= urls.length) {
          setQariFailed(true);
          return;
        }
        el.src = urls[i++];
        el.onended = () => live.current && then();
        el.onerror = tryNext;
        el.play().catch(tryNext);
      };
      tryNext();
    },
    [reciter, surah]
  );

  const goTo = useCallback(
    (a: number) => {
      clearTimers();
      if (a > to) {
        audio.current?.pause();
        setPhase("done");
        setBurst((b) => b + 1);
        return;
      }
      setAyah(a);
      setCheck(null);
      setPeek(false);
      setHeardSoFar("");
      setNotice("");
      if (reciterOf(a, from, first) === "qari") {
        setStep("qari");
        play(a, () => goTo(a + 1));
      } else {
        setStep(canHear ? "ready" : "self");
      }
    },
    [to, from, first, play, canHear]
  );

  const start = () => {
    // Made here, in the tap, so a phone lets it play from now on.
    if (!audio.current) audio.current = new Audio();
    setResults({});
    setPhase("running");
    goTo(from);
  };

  const stop = () => {
    clearTimers();
    rec.current?.abort();
    audio.current?.pause();
    setPhase("setup");
  };

  const record = (a: number, patch: (r: Result) => Result) =>
    setResults((all) => ({ ...all, [a]: patch(all[a] ?? { right: false, tries: 0, helped: false, missed: [] }) }));

  /* ── The student's turn ── */
  const judge = (heard: string) => {
    const c = checkAyah(textOf(ayah), heard);
    setCheck(c);
    setStep("checked");
    record(ayah, (r) => ({
      ...r,
      tries: r.tries + 1,
      right: r.right || c.right,
      missed: c.right ? [] : c.words.filter((w) => w.state === "missed").map((w) => w.shown),
    }));
    if (c.right) later(() => goTo(ayah + 1), 1600);
  };

  const listen = () => {
    const Rec = recognitionClass();
    if (!Rec) return;
    audio.current?.pause();
    setNotice("");
    setHeardSoFar("");
    const r = new Rec();
    rec.current = r;
    r.lang = "ar-SA";
    r.continuous = true;
    r.interimResults = true;
    let finalText = "";
    let latest = "";
    let silence = 0;
    let failed = "";
    const quiet = () => {
      window.clearTimeout(silence);
      silence = window.setTimeout(() => r.stop(), SILENCE_MS);
    };
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += ` ${piece}`;
        else interim += ` ${piece}`;
      }
      latest = `${finalText} ${interim}`.trim();
      setHeardSoFar(latest);
      quiet();
    };
    r.onerror = (e) => {
      failed = e.error;
    };
    r.onend = () => {
      window.clearTimeout(silence);
      if (!live.current) return;
      if (failed === "not-allowed" || failed === "service-not-allowed") {
        setNotice(tr("Allow the microphone so I can hear you, then tap again."));
        setStep("ready");
        return;
      }
      if (!latest) {
        setNotice(tr("I didn't hear anything. Tap the microphone and recite again."));
        setStep("ready");
        return;
      }
      judge(latest);
    };
    setStep("listening");
    try {
      r.start();
      // Nothing at all for a while: stop rather than listen for ever.
      silence = window.setTimeout(() => r.stop(), 12000);
    } catch {
      setNotice(tr("The microphone didn't start. Tap it again."));
      setStep("ready");
    }
  };

  const finished = () => rec.current?.stop();

  const tryAgain = () => {
    clearTimers();
    setCheck(null);
    setStep("ready");
  };

  const hearIt = () => {
    clearTimers();
    record(ayah, (r) => ({ ...r, helped: true }));
    setStep("replay");
    play(ayah, () => {
      setCheck(null);
      setStep(canHear ? "ready" : "self");
    });
  };

  const markRight = () => {
    record(ayah, (r) => ({ ...r, right: true, missed: [], tries: Math.max(r.tries, 1) }));
    goTo(ayah + 1);
  };

  /* ── What the screen shows ── */
  const mine = useMemo(() => {
    const out: number[] = [];
    for (let a = from; a <= to; a++) if (reciterOf(a, from, first) === "student") out.push(a);
    return out;
  }, [from, to, first]);

  if (loadError) return <p className="text-[14px] text-red-700 dark:text-red-300">{loadError}</p>;

  if (phase === "setup") {
    return (
      <div className="space-y-4">
        <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-5 space-y-4">
          <label className="block">
            <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Surah")}</span>
            <select
              value={surah}
              onChange={(e) => {
                const s = Number(e.target.value);
                setSurah(s);
                setFrom(1);
                setTo(SURAHS[s - 1].ayahs);
              }}
              className={field}
            >
              {SURAHS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}. {surahName(s.id)} · {tr("{count} ayah|{count} ayahs", { count: s.ayahs })}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("From ayah")}</span>
              <input
                type="number"
                min={1}
                max={meta.ayahs}
                value={from}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(meta.ayahs, Number(e.target.value) || 1));
                  setFrom(v);
                  if (to < v) setTo(v);
                }}
                className={field}
              />
            </label>
            <label className="block">
              <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("To ayah")}</span>
              <input
                type="number"
                min={from}
                max={meta.ayahs}
                value={to}
                onChange={(e) => setTo(Math.max(from, Math.min(meta.ayahs, Number(e.target.value) || from)))}
                className={field}
              />
            </label>
          </div>
          <div>
            <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Who starts?")}</span>
            <div className="grid grid-cols-2 gap-2">
              {(["qari", "student"] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setFirst(w)}
                  aria-pressed={first === w}
                  className={`rounded-2xl border-2 px-3 py-3 text-[15px] font-semibold transition ${
                    first === w ? "border-brand-navy bg-brand-navy text-white" : "border-surface-border text-ink"
                  }`}
                >
                  {w === "qari" ? `🎧 ${tr("The qari")}` : `🎙️ ${tr("Me")}`}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Qari")}</span>
            <select value={reciterId} onChange={(e) => setReciterId(e.target.value)} className={field}>
              {RECITERS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[13px] text-ink-muted leading-snug">
            {tr("You'll recite {count} ayahs and the qari the rest.", { count: mine.length })}{" "}
            {canHear === false
              ? tr("This browser can't hear you, so you'll check yourself against the text. For voice checking, use Chrome, Edge or Safari.")
              : tr("Recite clearly, close to the phone. It checks your words, not your tajweed.")}
          </p>
          <button type="button" disabled={!quran} onClick={start} className="btn btn-primary w-full text-[16px] min-h-12">
            {tr("Start subac")}
          </button>
        </div>
      </div>
    );
  }

  if (phase === "done") {
    const scores = mine.map((a) => ({ a, r: results[a] }));
    const firstTime = scores.filter(({ r }) => r?.right && r.tries === 1 && !r.helped).length;
    const helped = scores.filter(({ r }) => r?.helped).length;
    return (
      <div className="space-y-4">
        <Confetti burstKey={firstTime === mine.length && mine.length > 0 ? burst : 0} />
        <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-5 text-center space-y-2">
          <p className="text-4xl" aria-hidden>
            {firstTime === mine.length ? "🌟" : "👏"}
          </p>
          <p className="page-title text-2xl">{firstTime === mine.length ? tr("MashaAllah, every ayah!") : tr("Subac finished")}</p>
          <p className="text-[14px] text-ink-muted">
            {surahName(surah)} · {tr("ayahs {from} to {to}", { from, to })}
          </p>
          <div className="grid grid-cols-3 gap-2 pt-2">
            {[
              [mine.length, tr("Your ayahs")],
              [firstTime, tr("Right first time")],
              [helped, tr("With the qari's help")],
            ].map(([v, label]) => (
              <div key={String(label)} className="rounded-2xl bg-surface-bg px-2 py-3">
                <p className="text-[24px] font-bold tabular-nums text-ink leading-none">{v}</p>
                <p className="text-[11px] text-ink-muted mt-1.5 leading-tight">{label}</p>
              </div>
            ))}
          </div>
        </div>
        {scores.some(({ r }) => r && (!r.right || r.helped || r.tries > 1)) && (
          <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-5">
            <p className="page-title text-[17px] mb-2">{tr("Practise these again")}</p>
            <ul className="divide-y divide-surface-border">
              {scores
                .filter(({ r }) => r && (!r.right || r.helped || r.tries > 1))
                .map(({ a, r }) => (
                  <li key={a} className="py-2.5">
                    <p className="text-[14px] font-semibold text-ink">
                      {tr("Ayah {n}", { n: a })} · {r!.helped ? tr("heard from the qari") : tr("{count} try|{count} tries", { count: r!.tries })}
                    </p>
                    {r!.missed.length > 0 && (
                      <p className="font-arabic text-[20px] text-red-700 dark:text-red-300 mt-1" dir="rtl" lang="ar">
                        {r!.missed.join(" ")}
                      </p>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={start} className="btn btn-primary">
            {tr("Again")}
          </button>
          <button type="button" onClick={() => setPhase("setup")} className="btn btn-secondary">
            {tr("Another surah")}
          </button>
        </div>
      </div>
    );
  }

  // Running
  const words = (text: string) => <AyahText text={text} />;
  const yourTurn = reciterOf(ayah, from, first) === "student";
  return (
    <div className="space-y-4">
      <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="page-title text-[18px]">{surahName(surah)}</p>
            <p className="text-[13px] text-ink-muted">{tr("Ayah {n} of {total}", { n: ayah, total: to })}</p>
          </div>
          <button type="button" onClick={stop} className="text-[13px] font-semibold text-ink-muted hover:text-ink">
            {tr("Stop")}
          </button>
        </div>
        {/* One dot per ayah: the qari's grey, the student's by how it went. */}
        <div className="flex flex-wrap gap-1.5 mt-3" dir="ltr" aria-hidden>
          {Array.from({ length: to - from + 1 }, (_, i) => from + i).map((a) => {
            const r = results[a];
            const qari = reciterOf(a, from, first) === "qari";
            const tone = qari
              ? "bg-slate-300 dark:bg-slate-600"
              : !r
                ? "bg-surface-bg border border-surface-border"
                : r.right && !r.helped && r.tries === 1
                  ? "bg-green-500"
                  : r.right
                    ? "bg-amber-400"
                    : "bg-red-400";
            return <span key={a} className={`w-3.5 h-3.5 rounded-full ${tone} ${a === ayah ? "ring-2 ring-brand-navy ring-offset-1" : ""}`} />;
          })}
        </div>
      </div>

      <div className={`rounded-3xl border shadow-card p-5 space-y-4 ${yourTurn ? "bg-surface-card border-brand-navy/30" : "bg-surface-card border-surface-border"}`}>
        {(step === "qari" || step === "replay") && (
          <>
            <div className="flex items-center gap-3">
              <span className="text-3xl" aria-hidden>
                🎧
              </span>
              <div>
                <p className="page-title text-[18px]">
                  {step === "qari" ? tr("The qari recites ayah {n}", { n: ayah }) : tr("Listen, then try again")}
                </p>
                <p className="text-[13px] text-ink-muted">{reciter.name}</p>
              </div>
              {!qariFailed && <Bars />}
            </div>
            {words(textOf(ayah))}
            {qariFailed && (
              <div className="space-y-2">
                <p className="text-[13px] text-amber-700 dark:text-amber-300">{tr("The qari's recording didn't play. Read the ayah, then carry on.")}</p>
                <button
                  type="button"
                  onClick={() => (step === "qari" ? goTo(ayah + 1) : setStep(canHear ? "ready" : "self"))}
                  className="btn btn-secondary"
                >
                  {tr("Carry on")}
                </button>
              </div>
            )}
          </>
        )}

        {step === "ready" && (
          <>
            <p className="page-title text-[20px] text-center">{tr("Your turn: ayah {n}", { n: ayah })}</p>
            <div className="flex justify-center">
              <button
                type="button"
                onClick={listen}
                aria-label={tr("Tap and recite")}
                className="w-28 h-28 rounded-full bg-brand-navy text-white text-5xl shadow-lg active:scale-95 transition-transform"
              >
                🎙️
              </button>
            </div>
            <p className="text-center text-[14px] text-ink-muted">{tr("Tap and recite")}</p>
            {notice && <p className="text-center text-[13px] text-amber-700 dark:text-amber-300">{notice}</p>}
            <div className="text-center">
              <button type="button" onClick={() => setPeek((p) => !p)} className="text-[13px] font-semibold text-ink-muted underline underline-offset-2">
                {peek ? tr("Hide the ayah") : tr("Stuck? Show the ayah")}
              </button>
            </div>
            {peek && words(textOf(ayah))}
          </>
        )}

        {step === "listening" && (
          <>
            <p className="page-title text-[20px] text-center">{tr("Listening… recite ayah {n}", { n: ayah })}</p>
            <div className="flex justify-center">
              <span className="relative w-28 h-28 rounded-full bg-red-600 text-white text-5xl grid place-items-center shadow-lg">
                <span className="absolute inset-0 rounded-full bg-red-500 animate-ping opacity-40" aria-hidden />
                <span className="relative" aria-hidden>
                  🎙️
                </span>
              </span>
            </div>
            <p className="font-arabic text-[18px] text-ink-muted text-center min-h-[2em]" dir="rtl" lang="ar">
              {heardSoFar}
            </p>
            <div className="text-center">
              <button type="button" onClick={finished} className="btn btn-secondary">
                {tr("I've finished")}
              </button>
            </div>
          </>
        )}

        {step === "checked" && check && (
          <>
            <p className={`page-title text-[20px] text-center ${check.right ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`}>
              {check.right
                ? tr("MashaAllah! That was right.")
                : check.offTrack
                  ? tr("That didn't sound like ayah {n}.", { n: ayah })
                  : tr("Some words were missing.")}
            </p>
            <AyahText text={textOf(ayah)} check={check} />
            {!check.right && (
              <>
                <p className="text-[12px] text-ink-muted text-center">{tr("Red words weren't heard. It checks your words, not your tajweed.")}</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button type="button" onClick={tryAgain} className="btn btn-primary">
                    🎙️ {tr("Try again")}
                  </button>
                  <button type="button" onClick={hearIt} className="btn btn-secondary">
                    🎧 {tr("Hear it from the qari")}
                  </button>
                  <button type="button" onClick={markRight} className="btn btn-ghost">
                    {tr("It was right, carry on")}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {step === "self" && (
          <>
            <p className="page-title text-[20px] text-center">{tr("Your turn: ayah {n}", { n: ayah })}</p>
            {!peek ? (
              <div className="text-center space-y-2">
                <p className="text-[14px] text-ink-muted">{tr("Recite it out loud, then check yourself.")}</p>
                <button type="button" onClick={() => setPeek(true)} className="btn btn-primary">
                  {tr("Check myself")}
                </button>
              </div>
            ) : (
              <>
                {words(textOf(ayah))}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      record(ayah, (r) => ({ ...r, right: true, tries: r.tries + 1 }));
                      goTo(ayah + 1);
                    }}
                    className="btn btn-primary"
                  >
                    ✓ {tr("I got it right")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      record(ayah, (r) => ({ ...r, tries: r.tries + 1, helped: true }));
                      goTo(ayah + 1);
                    }}
                    className="btn btn-secondary"
                  >
                    {tr("I needed help")}
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** An ayah in the Mushaf's Arabic, each word coloured once it has been checked. */
function AyahText({ text, check }: { text: string; check?: Check }) {
  const words = check ? check.words : text.split(/\s+/).filter(Boolean).map((shown) => ({ shown, state: "mark" as const }));
  const tone = (state: string) =>
    !check || state === "mark"
      ? "text-ink"
      : state === "heard"
        ? "text-green-700 dark:text-green-300"
        : check.right
          ? "text-amber-600 dark:text-amber-300"
          : "text-red-700 dark:text-red-300 underline decoration-2 underline-offset-8";
  return (
    <p className="font-arabic text-[26px] leading-[2.1] text-center" dir="rtl" lang="ar">
      {words.map((w, i) => (
        <span key={i} className={tone(w.state)}>
          {w.shown}{" "}
        </span>
      ))}
    </p>
  );
}

/** The qari's voice, as three bars that rise and fall. */
function Bars() {
  return (
    <span className="ms-auto flex items-end gap-1 h-6" aria-hidden>
      {[0, 150, 300].map((d) => (
        <span key={d} className="w-1.5 rounded-full bg-brand-navy animate-pulse" style={{ height: `${60 + (d / 15)}%`, animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}
