"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { Confetti } from "@/components/student-ui";
import { HIZB_STARTS, SURAHS, TOTAL_PAGES } from "@/data/mushaf-index";
import { JUZ_STARTS } from "@/data/juz-index";
import { RUB_STARTS } from "@/data/hizb-quarters";
import { RECITERS, getAudioSources } from "@/lib/recitation";
import {
  ayahsBetween,
  checkAyah,
  opensWithBismillah,
  rangeOf,
  whoRecites,
  type Check,
  type Place,
  type RangeBy,
  type RangeChoice,
} from "@/lib/subac";

/*
 * Subac: the qari recites an ayah, the student recites the next, in turns,
 * through a surah, a juz, a hizb, a quarter or a run of pages, across surahs
 * where the range crosses them (the qari opens each new surah with the
 * Bismillah). The student's ayahs are heard by the phone's own speech
 * recognition and checked word by word against the Mushaf text
 * (lib/subac.ts). Where the browser has no speech recognition, the student
 * checks themselves against the text instead.
 */

type Who = "qari" | "student";
type Step = "bismillah" | "qari" | "ready" | "listening" | "checked" | "replay" | "self";
interface Result {
  right: boolean;
  tries: number;
  helped: boolean;
  missed: string[];
}

/** The two qaris subac offers. */
const QARI_IDS = ["muaiqly", "ayyub"];
const QARIS = QARI_IDS.map((id) => RECITERS.find((r) => r.id === id)).filter((r): r is (typeof RECITERS)[number] => !!r);

const DEFAULT_CHOICE: RangeChoice = {
  by: "surah",
  surah: 93,
  fromAyah: 1,
  toAyah: 11,
  juz: 30,
  hizb: 60,
  rubHizb: 60,
  rubQuarter: 4,
  fromPage: 582,
  toPage: 582,
};
const SETUP_KEY = "subac_setup_v1";
/** Above this many ayahs, progress is a bar rather than a dot per ayah. */
const MAX_DOTS = 60;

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

  // Setup, remembered on this device for next time.
  const [choice, setChoice] = useState<RangeChoice>(DEFAULT_CHOICE);
  const [first, setFirst] = useState<Who>("qari");
  const [qariId, setQariId] = useState(QARIS[0]?.id ?? RECITERS[0].id);

  // The session
  const [phase, setPhase] = useState<"setup" | "running" | "done">("setup");
  const [idx, setIdx] = useState(0);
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
    try {
      const saved = JSON.parse(localStorage.getItem(SETUP_KEY) ?? "null");
      if (saved?.choice) setChoice({ ...DEFAULT_CHOICE, ...saved.choice });
      if (saved?.first === "qari" || saved?.first === "student") setFirst(saved.first);
      if (QARI_IDS.includes(saved?.qariId)) setQariId(saved.qariId);
    } catch {}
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

  const range = useMemo(() => rangeOf(choice), [choice]);
  const seq = useMemo(() => ayahsBetween(range[0], range[1]), [range]);
  const qari = RECITERS.find((r) => r.id === qariId) ?? QARIS[0] ?? RECITERS[0];
  const place = seq[idx] ?? seq[0];
  const textAt = useCallback(([s, a]: Place) => quran?.[s - 1]?.[a - 1] ?? "", [quran]);
  const surahName = (id: number) => (language === "ar" ? SURAHS[id - 1].name : SURAHS[id - 1].englishName);
  const where = ([s, a]: Place) => `${surahName(s)} ${s}:${a}`;
  const set = (patch: Partial<RangeChoice>) => setChoice((c) => ({ ...c, ...patch }));
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(() => live.current && fn(), ms));
  };
  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  /* ── The qari ── */
  const play = useCallback(
    ([s, a]: Place, then: () => void) => {
      const el = audio.current ?? (audio.current = new Audio());
      const urls = getAudioSources(qari, s, a);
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
    [qari]
  );

  const goTo = useCallback(
    (i: number, bismillahDone = false) => {
      clearTimers();
      if (i >= seq.length) {
        audio.current?.pause();
        setPhase("done");
        setBurst((b) => b + 1);
        return;
      }
      setIdx(i);
      setCheck(null);
      setPeek(false);
      setHeardSoFar("");
      setNotice("");
      // A new surah opens with the qari reciting the Bismillah, whoever's turn it is.
      if (!bismillahDone && opensWithBismillah(seq[i])) {
        setStep("bismillah");
        play([1, 1], () => goTo(i, true));
        return;
      }
      if (whoRecites(i, first) === "qari") {
        setStep("qari");
        play(seq[i], () => goTo(i + 1));
      } else {
        setStep(canHear ? "ready" : "self");
      }
    },
    [seq, first, play, canHear]
  );

  const start = () => {
    // Made here, in the tap, so a phone lets it play from now on.
    if (!audio.current) audio.current = new Audio();
    try {
      localStorage.setItem(SETUP_KEY, JSON.stringify({ choice, first, qariId }));
    } catch {}
    setResults({});
    setPhase("running");
    goTo(0);
  };

  const stop = () => {
    clearTimers();
    rec.current?.abort();
    audio.current?.pause();
    setPhase("setup");
  };

  const record = (i: number, patch: (r: Result) => Result) =>
    setResults((all) => ({ ...all, [i]: patch(all[i] ?? { right: false, tries: 0, helped: false, missed: [] }) }));

  /* ── The student's turn ── */
  const judge = (heard: string) => {
    const c = checkAyah(textAt(place), heard);
    setCheck(c);
    setStep("checked");
    record(idx, (r) => ({
      ...r,
      tries: r.tries + 1,
      right: r.right || c.right,
      missed: c.right ? [] : c.words.filter((w) => w.state === "missed").map((w) => w.shown),
    }));
    if (c.right) later(() => goTo(idx + 1), 1600);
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
    record(idx, (r) => ({ ...r, helped: true }));
    setStep("replay");
    play(place, () => {
      setCheck(null);
      setStep(canHear ? "ready" : "self");
    });
  };

  const markRight = () => {
    record(idx, (r) => ({ ...r, right: true, missed: [], tries: Math.max(r.tries, 1) }));
    goTo(idx + 1);
  };

  const mine = useMemo(() => seq.map((_, i) => i).filter((i) => whoRecites(i, first) === "student"), [seq, first]);

  if (loadError) return <p className="text-[14px] text-red-700 dark:text-red-300">{loadError}</p>;

  /* ── Setup ── */
  if (phase === "setup") {
    const BY: Array<[RangeBy, string]> = [
      ["surah", tr("Surah")],
      ["juz", tr("Juz")],
      ["hizb", tr("Hizb")],
      ["rub", tr("Quarter")],
      ["pages", tr("Pages")],
    ];
    const meta = SURAHS[choice.surah - 1];
    return (
      <div className="space-y-4">
        <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-5 space-y-4">
          <div>
            <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Practise by")}</span>
            <div className="grid grid-cols-5 gap-1.5">
              {BY.map(([by, label]) => (
                <button
                  key={by}
                  type="button"
                  onClick={() => set({ by })}
                  aria-pressed={choice.by === by}
                  className={`rounded-xl border px-1 py-2.5 text-[13px] font-semibold transition ${
                    choice.by === by ? "border-brand-navy bg-brand-navy text-white" : "border-surface-border text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {choice.by === "surah" && (
            <>
              <label className="block">
                <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Surah")}</span>
                <select
                  value={choice.surah}
                  onChange={(e) => {
                    const s = Number(e.target.value);
                    set({ surah: s, fromAyah: 1, toAyah: SURAHS[s - 1].ayahs });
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
                    value={choice.fromAyah}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(meta.ayahs, Number(e.target.value) || 1));
                      set({ fromAyah: v, toAyah: Math.max(v, choice.toAyah) });
                    }}
                    className={field}
                  />
                </label>
                <label className="block">
                  <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("To ayah")}</span>
                  <input
                    type="number"
                    min={choice.fromAyah}
                    max={meta.ayahs}
                    value={choice.toAyah}
                    onChange={(e) => set({ toAyah: Math.max(choice.fromAyah, Math.min(meta.ayahs, Number(e.target.value) || choice.fromAyah)) })}
                    className={field}
                  />
                </label>
              </div>
            </>
          )}

          {choice.by === "juz" && (
            <label className="block">
              <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Juz")}</span>
              <select value={choice.juz} onChange={(e) => set({ juz: Number(e.target.value) })} className={field}>
                {JUZ_STARTS.map((j) => (
                  <option key={j.juz} value={j.juz}>
                    {tr("Juz {n}", { n: j.juz })} · {where([j.surah, j.ayah])}
                  </option>
                ))}
              </select>
            </label>
          )}

          {choice.by === "hizb" && (
            <label className="block">
              <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Hizb")}</span>
              <select value={choice.hizb} onChange={(e) => set({ hizb: Number(e.target.value) })} className={field}>
                {HIZB_STARTS.map((p, i) => (
                  <option key={i} value={i + 1}>
                    {tr("Hizb {n}", { n: i + 1 })} · {where(p as Place)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {choice.by === "rub" && (
            <div className="grid grid-cols-1 gap-3">
              <label className="block">
                <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Hizb")}</span>
                <select value={choice.rubHizb} onChange={(e) => set({ rubHizb: Number(e.target.value) })} className={field}>
                  {HIZB_STARTS.map((_, i) => (
                    <option key={i} value={i + 1}>
                      {tr("Hizb {n}", { n: i + 1 })}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Quarter")}</span>
                <select value={choice.rubQuarter} onChange={(e) => set({ rubQuarter: Number(e.target.value) })} className={field}>
                  {[1, 2, 3, 4].map((q) => (
                    <option key={q} value={q}>
                      {tr("Quarter {n}", { n: q })} · {where(RUB_STARTS[(choice.rubHizb - 1) * 4 + q - 1] as Place)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {choice.by === "pages" && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("From page")}</span>
                <input
                  type="number"
                  min={1}
                  max={TOTAL_PAGES}
                  value={choice.fromPage}
                  onChange={(e) => {
                    const v = Math.max(1, Math.min(TOTAL_PAGES, Number(e.target.value) || 1));
                    set({ fromPage: v, toPage: Math.max(v, choice.toPage) });
                  }}
                  className={field}
                />
              </label>
              <label className="block">
                <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("To page")}</span>
                <input
                  type="number"
                  min={choice.fromPage}
                  max={TOTAL_PAGES}
                  value={choice.toPage}
                  onChange={(e) => set({ toPage: Math.max(choice.fromPage, Math.min(TOTAL_PAGES, Number(e.target.value) || choice.fromPage)) })}
                  className={field}
                />
              </label>
            </div>
          )}

          <p className="rounded-2xl bg-surface-bg px-3 py-2.5 text-[13px] text-ink">
            {tr("From {start} to {end}", { start: where(range[0]), end: where(range[1]) })} ·{" "}
            {tr("{count} ayah|{count} ayahs", { count: seq.length })}
          </p>

          <div>
            <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Who recites the first ayah?")}</span>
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

          <div>
            <span className="block text-[13px] font-semibold text-ink-muted mb-1.5">{tr("Qari")}</span>
            <div className="grid grid-cols-2 gap-2">
              {QARIS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setQariId(r.id)}
                  aria-pressed={qariId === r.id}
                  className={`rounded-2xl border-2 px-3 py-3 text-[14px] font-semibold transition ${
                    qariId === r.id ? "border-brand-navy bg-brand-navy text-white" : "border-surface-border text-ink"
                  }`}
                >
                  {r.name}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[13px] text-ink-muted leading-snug">
            {tr("You'll recite {count} ayahs and the qari the rest.", { count: mine.length })}{" "}
            {canHear === false
              ? tr("This browser can't hear you, so you'll check yourself against the text. For voice checking, use Chrome, Edge or Safari.")
              : tr("Recite clearly, close to the phone. It checks your words, not your tajweed.")}
          </p>
          <button type="button" disabled={!quran || seq.length === 0} onClick={start} className="btn btn-primary w-full text-[16px] min-h-12">
            {tr("Start subac")}
          </button>
        </div>
      </div>
    );
  }

  /* ── Summary ── */
  if (phase === "done") {
    const scores = mine.map((i) => ({ i, r: results[i] }));
    const firstTime = scores.filter(({ r }) => r?.right && r.tries === 1 && !r.helped).length;
    const helped = scores.filter(({ r }) => r?.helped).length;
    const again = scores.filter(({ r }) => r && (!r.right || r.helped || r.tries > 1));
    const all = firstTime === mine.length && mine.length > 0;
    return (
      <div className="space-y-4">
        <Confetti burstKey={all ? burst : 0} />
        <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-5 text-center space-y-2">
          <p className="text-4xl" aria-hidden>
            {all ? "🌟" : "👏"}
          </p>
          <p className="page-title text-2xl">{all ? tr("MashaAllah, every ayah!") : tr("Subac finished")}</p>
          <p className="text-[14px] text-ink-muted">{tr("From {start} to {end}", { start: where(range[0]), end: where(range[1]) })}</p>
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
        {again.length > 0 && (
          <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-5">
            <p className="page-title text-[17px] mb-2">{tr("Practise these again")}</p>
            <ul className="divide-y divide-surface-border">
              {again.map(({ i, r }) => (
                <li key={i} className="py-2.5">
                  <p className="text-[14px] font-semibold text-ink">
                    {where(seq[i])} · {r!.helped ? tr("heard from the qari") : tr("{count} try|{count} tries", { count: r!.tries })}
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
            {tr("Choose another")}
          </button>
        </div>
      </div>
    );
  }

  /* ── The session ── */
  const yourTurn = step !== "bismillah" && whoRecites(idx, first) === "student";
  const [s, a] = place;
  return (
    <div className="space-y-4">
      <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="page-title text-[18px]">{where(place)}</p>
            <p className="text-[13px] text-ink-muted">{tr("Ayah {n} of {total}", { n: idx + 1, total: seq.length })}</p>
          </div>
          <button type="button" onClick={stop} className="text-[13px] font-semibold text-ink-muted hover:text-ink">
            {tr("Stop")}
          </button>
        </div>
        {seq.length <= MAX_DOTS ? (
          // One dot per ayah: the qari's grey, the student's by how it went.
          <div className="flex flex-wrap gap-1.5 mt-3" dir="ltr" aria-hidden>
            {seq.map((_, i) => {
              const r = results[i];
              const tone =
                whoRecites(i, first) === "qari"
                  ? "bg-slate-300 dark:bg-slate-600"
                  : !r
                    ? "bg-surface-bg border border-surface-border"
                    : r.right && !r.helped && r.tries === 1
                      ? "bg-green-500"
                      : r.right
                        ? "bg-amber-400"
                        : "bg-red-400";
              return <span key={i} className={`w-3.5 h-3.5 rounded-full ${tone} ${i === idx ? "ring-2 ring-brand-navy ring-offset-1" : ""}`} />;
            })}
          </div>
        ) : (
          <div className="mt-3 h-2.5 rounded-full bg-surface-bg overflow-hidden" dir="ltr" aria-hidden>
            <div className="h-full bg-brand-navy rounded-full transition-all" style={{ width: `${(idx / seq.length) * 100}%` }} />
          </div>
        )}
      </div>

      <div className={`rounded-3xl border shadow-card p-5 space-y-4 bg-surface-card ${yourTurn ? "border-brand-navy/30" : "border-surface-border"}`}>
        {step === "bismillah" && (
          <>
            <div className="flex items-center gap-3">
              <span className="text-3xl" aria-hidden>
                🎧
              </span>
              <div>
                <p className="page-title text-[18px]">{tr("Surah {name} begins", { name: surahName(s) })}</p>
                <p className="text-[13px] text-ink-muted">{qari.name}</p>
              </div>
              {!qariFailed && <Bars />}
            </div>
            <AyahText text={textAt([1, 1])} />
            {qariFailed && <QariFailed onCarryOn={() => goTo(idx, true)} />}
          </>
        )}

        {(step === "qari" || step === "replay") && (
          <>
            <div className="flex items-center gap-3">
              <span className="text-3xl" aria-hidden>
                🎧
              </span>
              <div>
                <p className="page-title text-[18px]">
                  {step === "qari" ? tr("The qari recites ayah {n}", { n: a }) : tr("Listen, then try again")}
                </p>
                <p className="text-[13px] text-ink-muted">{qari.name}</p>
              </div>
              {!qariFailed && <Bars />}
            </div>
            <AyahText text={textAt(place)} />
            {qariFailed && <QariFailed onCarryOn={() => (step === "qari" ? goTo(idx + 1) : setStep(canHear ? "ready" : "self"))} />}
          </>
        )}

        {step === "ready" && (
          <>
            <p className="page-title text-[20px] text-center">{tr("Your turn: ayah {n}", { n: a })}</p>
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
            {peek && <AyahText text={textAt(place)} />}
          </>
        )}

        {step === "listening" && (
          <>
            <p className="page-title text-[20px] text-center">{tr("Listening… recite ayah {n}", { n: a })}</p>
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
                  ? tr("That didn't sound like ayah {n}.", { n: a })
                  : tr("Some words were missing.")}
            </p>
            <AyahText text={textAt(place)} check={check} />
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
            <p className="page-title text-[20px] text-center">{tr("Your turn: ayah {n}", { n: a })}</p>
            {!peek ? (
              <div className="text-center space-y-2">
                <p className="text-[14px] text-ink-muted">{tr("Recite it out loud, then check yourself.")}</p>
                <button type="button" onClick={() => setPeek(true)} className="btn btn-primary">
                  {tr("Check myself")}
                </button>
              </div>
            ) : (
              <>
                <AyahText text={textAt(place)} />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      record(idx, (r) => ({ ...r, right: true, tries: r.tries + 1 }));
                      goTo(idx + 1);
                    }}
                    className="btn btn-primary"
                  >
                    ✓ {tr("I got it right")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      record(idx, (r) => ({ ...r, tries: r.tries + 1, helped: true }));
                      goTo(idx + 1);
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

function QariFailed({ onCarryOn }: { onCarryOn: () => void }) {
  const { tr } = useLanguage();
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-amber-700 dark:text-amber-300">{tr("The qari's recording didn't play. Read the ayah, then carry on.")}</p>
      <button type="button" onClick={onCarryOn} className="btn btn-secondary">
        {tr("Carry on")}
      </button>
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
        <span key={d} className="w-1.5 rounded-full bg-brand-navy animate-pulse" style={{ height: `${60 + d / 15}%`, animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}
