"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { Confetti } from "@/components/student-ui";
import { HIZB_STARTS, SURAHS, TOTAL_PAGES } from "@/data/mushaf-index";
import { JUZ_STARTS } from "@/data/juz-index";
import { RUB_STARTS } from "@/data/hizb-quarters";
import { RECITERS, getAudioSources } from "@/lib/recitation";
import { QariPlayer, relayed, webAudioAvailable } from "@/lib/qariAudio";
import { MicRecorder, RESTARTED, quranVoice, voiceCheckPossible, voiceModelDownloaded, VOICE_MB, type Heard, type Verified, type VoiceState } from "@/lib/quranVoice";
import { pageOfPosition } from "@/lib/mushafPlan";
import { QcfMushafPage, useCarriedWords, usePageLayout } from "@/components/QcfMushafPage";
import {
  ayahsBetween,
  checkAyah,
  missedWordPlaces,
  nearMiss,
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
 * Bismillah). The student's ayah is recorded and written out by a speech
 * model trained on Qur'an recitation, running on the device
 * (lib/quranVoice.ts), then checked word by word against the Mushaf text
 * (lib/subac.ts). Where the model can't run, the device's own speech
 * recognition hears it instead; where there is neither, the student checks
 * themselves against the text.
 */

type Who = "qari" | "student";
type Step = "bismillah" | "qari" | "ready" | "listening" | "checking" | "checked" | "replay" | "self";
/** What hears the student: the Qur'an model on the device, or the device's own dictation. */
type Engine = "model" | "dictation";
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
  onaudiostart?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** An iPhone or iPad, whatever the browser says it is (an iPad asks for desktop sites, so it says it's a Mac). */
function appleTouch(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Safari's engine: every browser on an iPhone or iPad (Chrome, Firefox and
 * Edge there are Safari underneath, as Apple requires), and Safari on a Mac.
 */
function webkitOnly(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return appleTouch() || /CriOS|FxiOS|EdgiOS/.test(ua) || (/AppleWebKit/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/.test(ua));
}

/** The device and browser, for the details line: "ipad chrome", "computer chrome", "iphone safari". */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /CriOS/.test(ua)
    ? "chrome"
    : /FxiOS/.test(ua)
      ? "firefox"
      : /EdgiOS|Edg\//.test(ua)
        ? "edge"
        : /Chrome|Chromium/.test(ua)
          ? "chrome"
          : /Safari/.test(ua)
            ? "safari"
            : "other";
  const device = /iPhone|iPod/.test(ua) ? "iphone" : appleTouch() ? "ipad" : /Android/.test(ua) ? "android" : "computer";
  return `${device} ${browser}`;
}

const field =
  "w-full min-h-11 bg-surface-card border border-surface-border rounded-2xl px-3 py-2.5 text-[15px] text-ink focus:outline-none focus:border-brand-navy focus:ring-2 focus:ring-brand-gold/35 transition";
/** A pause this long after the last word heard ends the student's turn: the app takes the ayah and carries on. */
const SILENCE_MS = 3000;
/** How long after the qari stops the microphone opens by itself (longer on iPhone and iPad, whose sound settles slower). */
const AUTO_LISTEN_MS = 600;
const AUTO_LISTEN_WEBKIT_MS = 1200;
/** With the Qur'an model the microphone is already open: listening starts almost at once, so a quick start isn't cut off. */
const AUTO_LISTEN_MODEL_MS = 150;
/** How long "MashaAllah" shows before the qari carries on. */
const RIGHT_MS = 300;
/**
 * A pause this long in the student's recitation, and the recording so far
 * is checked in the background: if the whole ayah is there, the turn ends
 * at once rather than after SILENCE_MS. A pause mid-ayah checks as
 * incomplete, and the student still has the full SILENCE_MS to carry on.
 */
const PAUSE_MS = 400;
/** How long a wrong ayah stays on screen, its missed words in red, before the qari recites it. */
const CORRECT_MS = 3000;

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
  /** Recognition just failed: offer the student another way through this ayah. */
  const [stuck, setStuck] = useState(false);
  /** How the last failed listen failed, in a line small enough to send in a screenshot. */
  const [details, setDetails] = useState("");
  const [engine, setEngine] = useState<Engine | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [voiceProgress, setVoiceProgress] = useState(0);
  /** Whether the model is already on this device (no download to start). */
  const [downloaded, setDownloaded] = useState<boolean | null>(null);
  /** How long the model took over the last ayah, shown small under the result. */
  const [checkedIn, setCheckedIn] = useState("");
  /** What was heard, shown under a result that wasn't right. */
  const [heardText, setHeardText] = useState("");
  /** The model is listening to the ayah once more, after a near miss. */
  const [secondLook, setSecondLook] = useState(false);
  /** The microphone's loudness while the student recites, for the meter (kept out of state: it changes 12 times a second). */
  const level = useRef(0);
  const mic = useRef<MicRecorder | null>(null);
  /** Prepares the reference for the student's current or next ayah (set each render, called when the model becomes ready). */
  const prepareNext = useRef<() => void>(() => {});
  /** Why the Qur'an checker stopped, while the device's own recognition stands in; "" when it's running. */
  const [checkerStopped, setCheckerStopped] = useState("");
  /** The checker is restarted by itself once a page; after that, by the button. */
  const restartedOnce = useRef(false);
  const [results, setResults] = useState<Record<number, Result>>({});
  const [burst, setBurst] = useState(0);

  const audio = useRef<HTMLAudioElement | null>(null);
  const rec = useRef<Recognition | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  /** A recognition is running, or hasn't yet said it has ended. */
  const openRef = useRef(false);
  /** Ends the running recognition on purpose: nothing it heard or didn't hear is acted on. */
  const cancelRef = useRef<(() => void) | null>(null);
  /**
   * On iPhone and iPad the qari plays through Web Audio, not the <audio>
   * element: after the element has played, Safari's speech recognition
   * hears nothing the next time it starts. The element stays as the
   * fallback where Web Audio can't play.
   */
  const player = useRef<QariPlayer | null>(null);
  /** How the qari was last played, for the details line. */
  const qariVia = useRef("");
  /** The student's turn has just come round: open the microphone without a tap. */
  const autoListen = useRef(false);
  const timers = useRef<number[]>([]);
  const live = useRef(true);

  useEffect(() => {
    // Set here as well as in useRef: React may mount a page, unmount it and
    // mount it again, and the unmount below turns this off.
    live.current = true;
    const eng: Engine | null = voiceCheckPossible() ? "model" : recognitionClass() ? "dictation" : null;
    engineRef.current = eng;
    setEngine(eng);
    setCanHear(eng !== null);
    const voice = quranVoice();
    const sync = () => {
      setVoiceState(voice.state);
      setVoiceProgress(voice.progress);
      if (voice.state === "ready") {
        // Back after a restart: the Qur'an checker hears the student again.
        if (engineRef.current !== "model" && voiceCheckPossible()) {
          engineRef.current = "model";
          setEngine("model");
          setCanHear(true);
          setCheckerStopped("");
        }
        prepareNext.current();
      }
      // The checker stopped (it couldn't load, or the phone stopped it): the
      // device's own recognition stands in, from the next turn on (or
      // checking yourself, where there is none), and the checker is
      // restarted once by itself.
      if (voice.state === "failed" && engineRef.current === "model") {
        const fallback: Engine | null = recognitionClass() ? "dictation" : null;
        engineRef.current = fallback;
        setEngine(fallback);
        setCanHear(fallback !== null);
        setCheckerStopped(voice.failure || "stopped");
        mic.current?.close();
        if (!restartedOnce.current) {
          restartedOnce.current = true;
          window.setTimeout(() => live.current && voice.restart(), 1500);
        }
      }
    };
    const unsubscribe = voice.subscribe(sync);
    sync();
    // Already on this device: load it now, so the first check is quick.
    if (eng === "model")
      voiceModelDownloaded().then((d) => {
        if (!live.current) return;
        setDownloaded(d);
        if (d) voice.load();
      });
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
      unsubscribe();
      mic.current?.dispose();
      mic.current = null;
      player.current?.close();
      player.current = null;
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
      const urls = getAudioSources(qari, s, a);
      setQariFailed(false);
      const withElement = () => {
        qariVia.current = "player";
        const el = audio.current ?? (audio.current = new Audio());
        let i = 0;
        const tryNext = () => {
          if (i >= urls.length) {
            setQariFailed(true);
            return;
          }
          // Through this site: the page is cross-origin isolated, and the
          // element may not load audio from a site that hasn't agreed to it.
          el.src = relayed(urls[i++]);
          el.onended = () => live.current && then();
          el.onerror = tryNext;
          el.play().catch(tryNext);
        };
        tryNext();
      };
      const p = player.current;
      if (!p) return withElement();
      qariVia.current = "web audio";
      // The element makes the next turn deaf on iPhone and iPad, so Web
      // Audio gets a second go before falling back to it.
      const viaWebAudio = (again: boolean) =>
        p.play(urls, () => live.current && then()).catch((e: Error) => {
          if (!live.current) return;
          if (!again) {
            timers.current.push(window.setTimeout(() => live.current && viaWebAudio(true), 1000));
            return;
          }
          withElement();
          qariVia.current = `player, after web audio: ${e.message}`;
        });
      viaWebAudio(false);
    },
    [qari]
  );

  /**
   * Each of the student's ayahs, written out by the model from the qari's
   * recording of it, ahead of time (while the qari recites the ayah before):
   * the reference the student's recitation is checked against in one pass.
   * Kept only when it matches the Mushaf text.
   */
  const references = useRef(new Map<string, { text: string; secs: number }>());
  const preparing = useRef(new Set<string>());
  const prepareReference = (at: Place | undefined) => {
    const p = player.current;
    const voice = quranVoice();
    if (!at || !p || engineRef.current !== "model" || voice.state !== "ready") return;
    const key = `${at[0]}:${at[1]}`;
    if (references.current.has(key) || preparing.current.has(key)) return;
    preparing.current.add(key);
    p.mono16k(getAudioSources(qari, at[0], at[1]))
      .then((pcm) => {
        const secs = pcm.length / 16000;
        return voice.prepare(key, pcm).then((h) => {
          if (checkAyah(textAt(at), h.text, { strict: true }).right) references.current.set(key, { text: h.text, secs });
        });
      })
      .catch(() => {})
      .finally(() => preparing.current.delete(key));
  };

  prepareNext.current = () => {
    if (phase !== "running") return;
    const next = seq.findIndex((_, j) => j >= idx && whoRecites(j, first) === "student");
    if (next >= 0) prepareReference(seq[next]);
  };

  const goTo = useCallback(
    (i: number, bismillahDone = false) => {
      clearTimers();
      if (i >= seq.length) {
        audio.current?.pause();
        player.current?.stop();
        mic.current?.close();
        setPhase("done");
        setBurst((b) => b + 1);
        return;
      }
      setIdx(i);
      setCheck(null);
      setPeek(false);
      setHeardSoFar("");
      setNotice("");
      // Fetch the sound of this ayah and the next two while this one goes on,
      // so the qari starts without waiting (the student's too, for a replay).
      const p = player.current;
      if (p) for (const at of seq.slice(i, i + 3)) p.load(getAudioSources(qari, at[0], at[1])).catch(() => {});
      // The student's next ayah: its reference, written out while the qari recites.
      const next = seq.findIndex((_, j) => j >= i && whoRecites(j, first) === "student");
      if (next >= 0) prepareReference(seq[next]);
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
        autoListen.current = canHear === true;
        setStep(canHear ? "ready" : "self");
      }
    },
    [seq, first, play, canHear, qari, textAt]
  );

  const start = () => {
    // Made here, in the tap, so a phone lets it play from now on.
    if (!audio.current) audio.current = new Audio();
    if (webAudioAvailable() && !player.current) {
      try {
        player.current = new QariPlayer();
      } catch {}
    }
    player.current?.unlock();
    // The Qur'an model: start loading it, and ask for the microphone now,
    // in the tap, rather than in the middle of the first turn.
    if (engineRef.current === "model") {
      quranVoice().load();
      if (!mic.current) mic.current = new MicRecorder();
      void mic.current.prepare();
    }
    try {
      localStorage.setItem(SETUP_KEY, JSON.stringify({ choice, first, qariId }));
    } catch {}
    setResults({});
    setPhase("running");
    goTo(0);
  };

  const stop = () => {
    clearTimers();
    cancelRef.current?.();
    audio.current?.pause();
    player.current?.stop();
    mic.current?.close();
    setPhase("setup");
  };

  const record = (i: number, patch: (r: Result) => Result) =>
    setResults((all) => ({ ...all, [i]: patch(all[i] ?? { right: false, tries: 0, helped: false, missed: [] }) }));

  /* ── The student's turn ── */
  const judge = (heard: string, strict = false) => {
    const c = checkAyah(textAt(place), heard, { strict });
    setHeardText(heard);
    setCheck(c);
    setStep("checked");
    record(idx, (r) => ({
      ...r,
      tries: r.tries + 1,
      right: r.right || c.right,
      missed: c.right ? [] : c.words.filter((w) => w.state === "missed").map((w) => w.shown),
    }));
    // Right: on to the next. Wrong: the student sees what was missed, then
    // the qari recites their ayah and carries on with his own.
    if (c.right) later(() => goTo(idx + 1), RIGHT_MS);
    else later(() => correct(), CORRECT_MS);
  };

  /**
   * Listens to the student's ayah until they have been quiet for
   * SILENCE_MS. `carry` is what was heard before Safari stopped at a pause
   * in the middle of the ayah; listening picks up again from there.
   */
  const listen = (carry = "", restarts = 0, retry = 0, note = "") => {
    if (engineRef.current === "model") return listenForModel(note);
    const Rec = recognitionClass();
    if (!Rec) return;
    // A tap on the microphone while a retry waits: this is the retry.
    clearTimers();
    // Safari runs one recognition at a time; one not quite finished makes
    // the next end at once, having heard nothing. Close it first, give it a
    // moment, then start.
    if (openRef.current) {
      cancelRef.current?.();
      setStep("listening");
      later(() => listen(carry, restarts, retry, note), 400);
      return;
    }
    // Let go of the qari's audio first: on an iPhone or iPad, a page still
    // holding its player can leave the microphone with nothing to hear.
    player.current?.stop();
    const el = audio.current;
    if (el) {
      el.pause();
      el.onended = null;
      el.onerror = null;
      el.removeAttribute?.("src");
      el.load?.();
    }
    setNotice(note);
    setDetails("");
    setStuck(false);
    setHeardSoFar(carry);
    const r = new Rec();
    rec.current = r;
    openRef.current = true;
    const startedAt = Date.now();
    r.lang = "ar-SA";
    // Safari's continuous listening is unreliable on iPhone and iPad: there
    // it listens for one stretch of speech and ends at the pause after it.
    r.continuous = !webkitOnly();
    r.interimResults = true;
    let finalText = carry;
    let latest = carry;
    let lastWordAt = carry ? Date.now() : 0;
    let silence = 0;
    let failed = "";
    let ended = false;
    let stoppedByUs = false;
    // Which of recognition's signs it gave: the microphone started, it
    // picked up sound, it picked up speech.
    const signs: string[] = [];
    cancelRef.current = () => {
      ended = true;
      window.clearTimeout(silence);
      stopRef.current = null;
      openRef.current = false;
      try {
        r.abort();
      } catch {}
    };
    const quiet = () => {
      window.clearTimeout(silence);
      silence = window.setTimeout(() => stopNow(), SILENCE_MS);
    };
    // Ask it to stop, and if it never says it has (a browser can leave
    // recognition hanging), carry on as if it had.
    const stopNow = () => {
      stoppedByUs = true;
      try {
        r.stop();
      } catch {}
      window.setTimeout(() => finish(), 1500);
    };
    stopRef.current = stopNow;
    const finish = () => {
      if (ended) return;
      ended = true;
      window.clearTimeout(silence);
      stopRef.current = null;
      openRef.current = false;
      try {
        r.abort();
      } catch {}
      if (!live.current) return;
      // Safari stopped by itself at a pause, before the student had been
      // quiet for the full SILENCE_MS: they may be mid-ayah, so listen on.
      if (!stoppedByUs && latest && restarts < 6 && Date.now() - lastWordAt < SILENCE_MS) {
        listen(latest, restarts + 1);
        return;
      }
      if (!latest) {
        // Nothing came back, and listening ended almost as soon as it began
        // (Safari's way of failing to start). Unless the phone said no
        // outright, try once more, quietly, before troubling the student.
        const refused = failed === "not-allowed" || failed === "service-not-allowed" || failed === "language-not-supported";
        const quick = Date.now() - startedAt < 4000 || failed === "aborted";
        if (!refused && quick && retry < 1) {
          later(() => listen(carry, restarts, retry + 1, note), 500);
          return;
        }
        // On iPhone and iPad recognition sometimes starts deaf after the
        // qari, and starting it again a few seconds later hears (at once
        // doesn't help). Twice, with a longer wait the second time.
        const waits = [1500, 3500];
        if (!refused && webkitOnly() && retry < waits.length) {
          setNotice(tr("I didn't catch that. Listening again in a moment…"));
          setStep("ready");
          later(() => listen(carry, restarts, retry + 1, tr("Recite the ayah again.")), waits[retry]);
          return;
        }
        setNotice(failed ? whyFailed(failed) : tr("I didn't hear anything. Tap the microphone and recite again."));
        setDetails(
          [
            failed || "no error",
            `${((Date.now() - startedAt) / 1000).toFixed(1)} s`,
            deviceLabel(),
            `got: ${signs.join(" ") || "nothing"}`,
            `try ${retry + 1}`,
            qariVia.current ? `qari: ${qariVia.current}` : "",
            player.current ? `sound ${player.current.state}` : "",
          ]
            .filter(Boolean)
            .join(" · ")
        );
        setStuck(true);
        setStep("ready");
        return;
      }
      judge(latest);
    };
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += ` ${piece}`;
        else interim += ` ${piece}`;
      }
      latest = `${finalText} ${interim}`.trim();
      lastWordAt = Date.now();
      setHeardSoFar(latest);
      quiet();
    };
    r.onerror = (e) => {
      failed = e.error;
    };
    r.onaudiostart = () => signs.push("mic");
    r.onsoundstart = () => signs.push("sound");
    r.onspeechstart = () => signs.push("speech");
    r.onend = finish;
    setStep("listening");
    try {
      r.start();
      // Nothing heard at all for a while: stop rather than listen for ever.
      // Picking up mid-ayah, the usual pause ends it.
      silence = window.setTimeout(() => stopNow(), carry ? SILENCE_MS : 8000);
    } catch {
      if (carry) {
        judge(carry);
        return;
      }
      setNotice(tr("The microphone didn't start. Tap it again."));
      setStuck(true);
      setStep("ready");
    }
  };

  /**
   * The student's turn with the Qur'an model: record until they have been
   * quiet for SILENCE_MS after reciting, then have the model write out what
   * it heard, and check that.
   */
  const listenForModel = (note = "") => {
    clearTimers();
    player.current?.stop();
    audio.current?.pause();
    const m = mic.current ?? (mic.current = new MicRecorder());
    setNotice(note);
    setDetails("");
    setStuck(false);
    setHeardSoFar("");
    setCheckedIn("");
    level.current = 0;
    setStep("listening");
    const startedAt = Date.now();
    const voice = quranVoice();
    const expected = textAt(place);
    const key = `${place[0]}:${place[1]}`;
    if (!references.current.has(key)) prepareReference(place);
    // Checks taken at pauses: the latest, and one whose result ended the turn.
    let ended = false;
    let checking = false;
    let latest: { version: number; heard: Promise<Heard> } | null = null;
    let complete: Heard | null = null;
    // The last one-pass check, and the recording it checked (its version).
    let verified: { version: number; result: Promise<Verified | null> } | null = null;
    const take = m.record({
      quietMs: SILENCE_MS,
      noVoiceMs: 8000,
      maxMs: 180000,
      onLevel: (l) => (level.current = l),
      pauseMs: PAUSE_MS,
      onPause: () => {
        if (ended || checking || voice.state !== "ready") return;
        const snap = take.snapshot();
        if (!snap) return;
        const reference = references.current.get(key);
        if (reference) {
          // Too short yet to be the whole ayah: leave the model free.
          if (snap.audio.length / 16000 < reference.secs * 0.5) return;
          checking = true;
          const result = voice.verify(key, snap.audio).catch(() => null);
          verified = { version: snap.version, result };
          result
            .then((v) => {
              if (ended || !live.current) return;
              if (v?.match || v?.close) {
                // The whole ayah (a misheard letter aside): no need to wait out the silence.
                complete = { text: reference.text, ms: v.ms };
                take.finish();
              } else if (v && (v.from < 0.3 || v.misses <= 3)) {
                // Not the reference from early on (a different ayah, or a
                // wrong start), or only a piece or two off (perhaps misheard):
                // write it out now, so that if this was the end, the answer is
                // ready when the silence runs out. Parting from it only near
                // the end is an ayah not yet finished: leave the model free.
                latest = { version: snap.version, heard: voice.hear(snap.audio) };
              }
            })
            .catch(() => {})
            .finally(() => {
              checking = false;
            });
          return;
        }
        checking = true;
        const mine = { version: snap.version, heard: voice.hear(snap.audio) };
        latest = mine;
        mine.heard
          .then((h) => {
            if (ended || !live.current) return;
            // The whole ayah is there: no need to wait out the silence.
            if (checkAyah(expected, h.text, { strict: true }).right) {
              complete = h;
              take.finish();
            }
          })
          .catch(() => {})
          .finally(() => {
            checking = false;
          });
      },
    });
    stopRef.current = take.finish;
    cancelRef.current = take.cancel;
    const giveUp = (message: string, why: string) => {
      setNotice(message);
      setDetails([`model`, why, `${((Date.now() - startedAt) / 1000).toFixed(1)} s`, deviceLabel()].join(" · "));
      setStuck(true);
      setStep("ready");
    };
    take.done
      .then(async (t) => {
        stopRef.current = null;
        cancelRef.current = null;
        ended = true;
        if (!t || !live.current) return; // Stopped, or "check myself".
        if (!t.spoke) return giveUp(tr("I didn't hear anything. Tap the microphone and recite again."), t.gotSound ? "only quiet" : "no sound from the microphone");
        setSecondLook(false);
        // Checked already: at the pause that ended the turn, or at the last
        // pause, if nothing has been said since.
        let ready: Heard | null = complete;
        const fresh = latest as { version: number; heard: Promise<Heard> } | null;
        if (!ready) setStep("checking");
        try {
          // The reference in one pass first; writing it out only if that doesn't confirm it.
          const reference = references.current.get(key);
          if (!ready && reference) {
            // Nothing said since the last pause's check: its answer stands.
            const last = verified as { version: number; result: Promise<Verified | null> } | null;
            const v = last && last.version === t.version ? await last.result : await voice.verify(key, t.audio).catch(() => null);
            if (!live.current) return;
            if (v?.match || v?.close) ready = { text: reference.text, ms: v.ms };
          }
          const h = ready ?? (fresh && fresh.version === t.version ? await fresh.heard.catch(() => voice.hear(t.audio)) : await voice.hear(t.audio));
          if (!live.current) return;
          let text = h.text;
          let ms = h.ms;
          // Only just wrong, the way a mishearing is: listen once or twice
          // more, a little differently, before saying so. A word the student
          // didn't say isn't in the recording, so this doesn't let it through.
          if (nearMiss(checkAyah(textAt(place), text, { strict: true }))) {
            setSecondLook(true);
            for (const temperature of [0.4, 0.7, 1.0]) {
              const more = await voice.again(temperature);
              if (!live.current) return;
              ms += more.ms;
              if (checkAyah(textAt(place), more.text, { strict: true }).right) {
                text = more.text;
                break;
              }
            }
          }
          setCheckedIn(tr("Checked on this device in {secs} s", { secs: (ms / 1000).toFixed(1) }));
          judge(text, true);
        } catch (e) {
          if (!live.current) return;
          // The model couldn't check it: the device's own recognition stands
          // in while the checker restarts.
          const reason = (e as Error).message;
          if (recognitionClass()) {
            engineRef.current = "dictation";
            setEngine("dictation");
          }
          setCheckerStopped(reason || "stopped");
          if (voice.state !== "failed" && reason !== RESTARTED) voice.restart();
          giveUp(tr("The Qur'an checker couldn't run on this device, so its own speech recognition is used instead. Tap the microphone and recite again."), `failed: ${reason}`.slice(0, 120));
        }
      })
      .catch((e: Error) => {
        stopRef.current = null;
        cancelRef.current = null;
        if (!live.current) return;
        giveUp(whyFailed(e.name === "NotAllowedError" ? "not-allowed" : e.name === "NotFoundError" ? "audio-capture" : ""), `microphone: ${e.name || e.message}`);
      });
  };

  const finished = () => (stopRef.current ? stopRef.current() : rec.current?.stop());

  /** Why the phone's speech recognition gave up, and what to do about it. */
  const whyFailed = (error: string): string => {
    switch (error) {
      case "not-allowed":
        return tr("Allow the microphone for this site, then tap again.");
      case "service-not-allowed":
        return tr("Speech recognition is switched off on this device. On an iPhone or iPad, turn on Dictation in Settings, General, Keyboard, then try again.");
      case "language-not-supported":
        return tr("This device can't recognise Arabic speech yet.");
      case "network":
        return tr("Speech recognition needs the internet. Check your connection.");
      case "audio-capture":
        return tr("The microphone is busy or missing.");
      default:
        return tr("I didn't hear anything. Tap the microphone and recite again.");
    }
  };

  /** This turn without the voice check: recite, then check yourself against the page. */
  const checkMyself = () => {
    clearTimers();
    cancelRef.current?.();
    stopRef.current = null;
    setStuck(false);
    setNotice("");
    setPeek(false);
    setStep("self");
  };

  const tryAgain = () => {
    clearTimers();
    setCheck(null);
    listen();
  };

  // On the student's turn the microphone opens by itself, a moment after
  // the qari stops. A tap on the microphone still works, and after a failed
  // attempt it waits for one.
  useEffect(() => {
    if (phase !== "running" || step !== "ready" || !autoListen.current) return;
    autoListen.current = false;
    const wait = engineRef.current === "model" ? AUTO_LISTEN_MODEL_MS : webkitOnly() ? AUTO_LISTEN_WEBKIT_MS : AUTO_LISTEN_MS;
    const t = window.setTimeout(() => live.current && listen(), wait);
    return () => window.clearTimeout(t);
  }, [phase, step, idx]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The qari recites the ayah the student got wrong, then the session carries on with his. */
  const correct = () => {
    clearTimers();
    record(idx, (r) => ({ ...r, helped: true }));
    setStep("replay");
    play(place, () => goTo(idx + 1));
  };

  const markRight = () => {
    record(idx, (r) => ({ ...r, right: true, missed: [], tries: Math.max(r.tries, 1) }));
    goTo(idx + 1);
  };

  const mine = useMemo(() => seq.map((_, i) => i).filter((i) => whoRecites(i, first) === "student"), [seq, first]);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (phase !== "running") return;
    const key = `${seq[idx]?.[0]}:${seq[idx]?.[1]}`;
    let tries = 0;
    // The page's words arrive once its font has: look for a moment.
    const look = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(`.mushaf-page [data-ayah="${key}"]`);
      if (!el && ++tries < 20) return;
      window.clearInterval(look);
      if (!el) return;
      const wide = window.matchMedia("(min-width: 1024px)").matches;
      const top = wide ? 16 : (panelRef.current?.getBoundingClientRect().bottom ?? 0) + 8;
      const bottom = window.innerHeight - 110;
      const r = el.getBoundingClientRect();
      if (r.top < top || r.bottom > bottom) window.scrollBy({ top: r.top - (top + bottom) / 2 + r.height / 2, behavior: "smooth" });
    }, 150);
    return () => window.clearInterval(look);
  }, [phase, idx, step, seq]);

  const pageNum = pageOfPosition({ surah: place[0], ayah: place[1] });
  const layout = usePageLayout(pageNum);
  const carried = useCarriedWords(pageNum, layout);
  const position = useMemo(() => new Map(seq.map(([s, a], i) => [`${s}:${a}`, i])), [seq]);
  const ayahState = useCallback(
    (s: number, a: number): "hidden" | "turn" | "dim" | undefined => {
      const i = position.get(`${s}:${a}`);
      if (i === undefined) {
        // Before the range: there for context, faintly. After it: not part of today.
        const [s0, a0] = range[0];
        return s < s0 || (s === s0 && a < a0) ? "dim" : "hidden";
      }
      if (i < idx) return undefined;
      if (i > idx) return "hidden";
      if (step === "bismillah") return "hidden";
      if (step === "ready" || step === "listening" || step === "checking" || step === "self") return peek ? undefined : "turn";
      return undefined;
    },
    [position, range, idx, step, peek]
  );
  // The words not heard, coloured on the page while the student looks.
  const missed = useMemo(() => (step === "checked" && check && !check.right ? missedWordPlaces(place, check) : []), [step, check, place]);
  const marks = useMemo(
    () => Object.fromEntries(missed.map((w) => [`${place[0]}:${place[1]}:${w}`, "memorization" as const])),
    [missed, place]
  );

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
          {engine === "model" && (
            <p className="text-[12px] text-ink-muted leading-snug">
              🔒 {tr("Voice check: a model trained on Qur'an recitation, running on this device. Your voice never leaves it.")}
              {downloaded === false && ` ${tr("The first time, it downloads about {mb} MB.", { mb: VOICE_MB })}`}
            </p>
          )}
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
  const a = place[1];
  return (
    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-5 lg:items-start">
      {/* On a phone these two sit above the page and the turn panel stays pinned while it scrolls; on a wide screen they sit beside it. */}
      <div className="contents lg:block lg:order-2 lg:sticky lg:top-4 lg:space-y-3">
      <div className="bg-surface-card rounded-3xl border border-surface-border shadow-card p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="page-title text-[18px]">{where(place)}</p>
            <p className="text-[13px] text-ink-muted">{tr("Ayah {n} of {total}", { n: idx + 1, total: seq.length })}</p>
            {engine === "model" && voiceState === "loading" && (
              <p className="text-[12px] text-ink-muted tabular-nums">{tr("Getting the Qur'an checker ready… {percent}%", { percent: Math.round(voiceProgress * 100) })}</p>
            )}
            {checkerStopped && engine !== "model" && (
              <div className="mt-1.5 space-y-1">
                <p className="text-[12px] font-semibold text-amber-700 dark:text-amber-300">
                  {voiceState === "loading"
                    ? tr("Getting the Qur'an checker ready… {percent}%", { percent: Math.round(voiceProgress * 100) })
                    : tr("The Qur'an checker stopped, so this device's own speech recognition is listening for now.")}
                </p>
                <p className="text-[11px] text-ink-muted" dir="ltr">{checkerStopped.slice(0, 140)}</p>
                {voiceState === "failed" && (
                  <button
                    type="button"
                    onClick={() => {
                      setCheckerStopped(tr("Restarting…"));
                      quranVoice().restart();
                    }}
                    className="text-[12px] font-semibold text-brand-navy dark:text-brand-gold underline underline-offset-2"
                  >
                    {tr("Try the Qur'an checker again")}
                  </button>
                )}
              </div>
            )}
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

      {/* Whose turn it is, and what to do about it. */}
      <div
        ref={panelRef}
        className={`sticky top-2 z-20 lg:static rounded-3xl border shadow-card p-4 bg-surface-card ${yourTurn ? "border-brand-navy/40" : "border-surface-border"}`}
      >
        {(step === "bismillah" || step === "qari" || step === "replay") && (
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <span className="text-3xl" aria-hidden>
                🎧
              </span>
              <div className="min-w-0">
                <p className="page-title text-[17px]">
                  {step === "bismillah"
                    ? tr("Surah {name} begins", { name: surahName(place[0]) })
                    : step === "qari"
                      ? tr("The qari recites ayah {n}", { n: a })
                      : tr("The qari recites ayah {n} for you", { n: a })}
                </p>
                <p className="text-[13px] text-ink-muted">{qari.name}</p>
              </div>
              {!qariFailed && <Bars />}
            </div>
            {qariFailed && (
              <QariFailed
                onCarryOn={() =>
                  step === "bismillah" ? goTo(idx, true) : goTo(idx + 1)
                }
              />
            )}
          </div>
        )}

        {step === "ready" && (
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="page-title text-[18px]">{tr("Your turn: ayah {n}", { n: a })}</p>
                <p className="text-[13px] text-ink-muted">{tr("Tap and recite")}</p>
                <button
                  type="button"
                  onClick={() => setPeek((p) => !p)}
                  className="mt-1 text-[13px] font-semibold text-ink-muted underline underline-offset-2"
                >
                  {peek ? tr("Hide the ayah") : tr("Stuck? Show the ayah")}
                </button>
              </div>
              <button
                type="button"
                onClick={() => listen()}
                aria-label={tr("Tap and recite")}
                className="w-20 h-20 rounded-full bg-brand-navy text-white text-4xl shadow-lg active:scale-95 transition-transform flex-shrink-0"
              >
                🎙️
              </button>
            </div>
            {notice && <p className="text-[13px] text-amber-700 dark:text-amber-300">{notice}</p>}
            {details && <p className="text-[11px] text-ink-muted tabular-nums" dir="ltr">{details}</p>}
            {stuck && (
              <button type="button" onClick={checkMyself} className="btn btn-secondary">
                {tr("Check myself instead")}
              </button>
            )}
          </div>
        )}

        {step === "listening" && (
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="page-title text-[18px]">{tr("Listening… recite ayah {n}", { n: a })}</p>
                <button type="button" onClick={finished} className="btn btn-secondary mt-2">
                  {tr("I've finished")}
                </button>
              </div>
              <span className="relative w-20 h-20 rounded-full bg-red-600 text-white text-4xl grid place-items-center shadow-lg flex-shrink-0">
                <span className="absolute inset-0 rounded-full bg-red-500 animate-ping opacity-40" aria-hidden />
                <span className="relative" aria-hidden>
                  🎙️
                </span>
              </span>
            </div>
            {notice && <p className="text-[13px] font-semibold text-amber-700 dark:text-amber-300">{notice}</p>}
            {engine === "model" ? (
              <LevelMeter level={level} />
            ) : (
              <p className="font-arabic text-[18px] text-ink-muted min-h-[1.6em]" dir="rtl" lang="ar">
                {heardSoFar}
              </p>
            )}
            <p className="text-[12px] text-ink-muted">{tr("Recite your ayah. When you stop for 3 seconds, I'll take it and carry on.")}</p>
            <button type="button" onClick={checkMyself} className="text-[13px] font-semibold text-ink-muted underline underline-offset-2">
              {tr("Not working? Check myself")}
            </button>
          </div>
        )}

        {step === "checking" && (
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full border-4 border-brand-navy/20 border-t-brand-navy animate-spin flex-shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="page-title text-[18px]">{secondLook ? tr("Listening to it once more…") : tr("Checking your recitation…")}</p>
              {voiceState === "loading" && (
                <p className="text-[12px] text-ink-muted tabular-nums">{tr("Getting the Qur'an checker ready… {percent}%", { percent: Math.round(voiceProgress * 100) })}</p>
              )}
            </div>
          </div>
        )}

        {step === "checked" && check && (
          <div className="space-y-3">
            <p className={`page-title text-[18px] ${check.right ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`}>
              {check.right
                ? tr("MashaAllah! That was right.")
                : check.offTrack
                  ? tr("That didn't sound like ayah {n}.", { n: a })
                  : tr("Some words were missing.")}
            </p>
            {checkedIn && <p className="text-[11px] text-ink-muted tabular-nums">{checkedIn}</p>}
            {!check.right && heardText && (
              <div>
                <p className="text-[12px] text-ink-muted">{tr("What I heard")}</p>
                <p className="font-arabic text-[17px] text-ink-muted leading-relaxed" dir="rtl" lang="ar">
                  {heardText}
                </p>
              </div>
            )}
            {!check.right && (
              <>
                {missed.length > 0 ? (
                  <p className="text-[12px] text-ink-muted">{tr("The words in red weren't heard. It checks your words, not your tajweed.")}</p>
                ) : (
                  <p className="font-arabic text-[20px] text-red-700 dark:text-red-300" dir="rtl" lang="ar">
                    {check.words.filter((w) => w.state === "missed").map((w) => w.shown).join(" ")}
                  </p>
                )}
                <p className="text-[13px] font-semibold text-ink">🎧 {tr("The qari will recite it for you, then carry on.")}</p>
                {/* The 3 seconds before he does, running out. */}
                <div className="h-1.5 rounded-full bg-surface-bg overflow-hidden" dir="ltr" aria-hidden>
                  <div key={`${idx}-${results[idx]?.tries ?? 0}`} className="h-full bg-brand-navy rounded-full subac-countdown" style={{ animationDuration: `${CORRECT_MS}ms` }} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={tryAgain} className="btn btn-primary">
                    🎙️ {tr("Try again myself")}
                  </button>
                  <button type="button" onClick={markRight} className="btn btn-ghost">
                    {tr("It was right")}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {step === "self" && (
          <div className="space-y-3">
            <p className="page-title text-[18px]">{tr("Your turn: ayah {n}", { n: a })}</p>
            {!peek ? (
              <>
                <p className="text-[14px] text-ink-muted">{tr("Recite it out loud, then check yourself.")}</p>
                <button type="button" onClick={() => setPeek(true)} className="btn btn-primary">
                  {tr("Check myself")}
                </button>
              </>
            ) : (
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
            )}
          </div>
        )}
      </div>

      </div>

      {/* The Mushaf: what has been recited shows, the rest stays hidden until its turn. Sized to fit the screen. */}
      <div className="mushaf-root lg:order-1 [--subac-page-h:min(calc(100svh-170px),142cqw)] lg:[--subac-page-h:min(calc(100svh-140px),142cqw)]">
        <div
          style={{ height: "var(--subac-page-h)" }}
          className="mushaf-page relative mx-auto bg-[var(--mushaf-page)] text-[var(--mushaf-ink)] flex flex-col aspect-[1/1.545] overflow-hidden rounded-sm shadow-[0_1px_4px_rgba(60,45,20,0.12)]">
          <div className="relative px-[5%] pt-[3%] pb-[4%] flex flex-col flex-1 min-h-0" dir="rtl" lang="ar">
            <QcfMushafPage
              pageNum={pageNum}
              layout={carried === null ? null : layout}
              playingKey={step === "qari" || step === "replay" ? `${place[0]}:${place[1]}` : null}
              onAyahClick={() => {}}
              still
              wordMarks={marks}
              carriedWords={carried ?? 0}
              ayahState={ayahState}
            />
          </div>
        </div>
        <p className="text-center text-[12px] text-ink-muted mt-1.5 tabular-nums">{tr("page {page}", { page: pageNum })}</p>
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

/** The student's voice, as five bars that follow the microphone's loudness (read from a ref, drawn without re-rendering the page). */
function LevelMeter({ level }: { level: { current: number } }) {
  const bars = useRef<Array<HTMLSpanElement | null>>([]);
  useEffect(() => {
    let frame = 0;
    let shown = 0;
    const draw = () => {
      shown = Math.max(level.current, shown * 0.85);
      bars.current.forEach((b, i) => {
        if (b) b.style.height = `${Math.max(12, Math.min(100, shown * 100 * [0.6, 0.85, 1, 0.85, 0.6][i] * 1.6))}%`;
      });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);
  return (
    <span className="flex items-center justify-center gap-1.5 h-10" dir="ltr" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} ref={(el) => void (bars.current[i] = el)} className="w-2 rounded-full bg-red-500 transition-[height] duration-75" style={{ height: "12%" }} />
      ))}
    </span>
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
