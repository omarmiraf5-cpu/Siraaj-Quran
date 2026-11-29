/**
 * The Qur'an voice checker, on the page's side.
 *
 * Subac used to rely on the device's own speech recognition, which is made
 * for everyday speech and, on iPhone and iPad, goes deaf after the qari has
 * played. Instead, the student's ayah is recorded here and written out by a
 * speech model trained on Qur'an recitation, running in the browser
 * (public/quran-voice-worker.js). Nothing is sent anywhere.
 *
 * - QuranVoice: the model in its worker. Downloads once (about 76 MB), then
 *   loads from the browser's cache.
 * - MicRecorder: the microphone, held for the session. Records one ayah:
 *   it waits for a voice, and ends after a stretch of quiet once there has
 *   been one.
 */

export const VOICE_MODEL = "Rayen0/whisper-base-ar-quran-onnx";
export const VOICE_REVISION = "5bd7cf8f87512f0f951b0a03b485ff1bb895cc23";
/** What the first use downloads, for telling the student. */
export const VOICE_MB = 76;

export type VoiceState = "idle" | "loading" | "ready" | "failed";
/** What requests still waiting are told when the checker is restarted (not a failure of theirs). */
export const RESTARTED = "restarted";
export interface Heard {
  text: string;
  /** How long the model took, in milliseconds. */
  ms: number;
}
export interface Verified {
  /** Whether the recording says exactly the ayah's reference; null when there's no reference to check against. */
  match: boolean | null;
  /** Exactly the reference, or near enough that the differences are mishearings (a near second choice, not at the end). */
  close: boolean;
  /** How many word pieces differ from the reference. */
  misses: number;
  /** Where, as a share of the way through, it first differs (1: nowhere). */
  from: number;
  ms: number;
}

type AudioContextClass = new () => AudioContext;
function audioContextClass(): AudioContextClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: AudioContextClass;
    webkitAudioContext?: AudioContextClass;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Whether this browser can record and run the model at all. */
export function voiceCheckPossible(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Worker !== "undefined" &&
    typeof WebAssembly === "object" &&
    !!audioContextClass() &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

/** Whether the model is already in this browser's cache (so starting costs no download). */
export async function voiceModelDownloaded(): Promise<boolean> {
  try {
    if (typeof caches === "undefined") return false;
    const cache = await caches.open("transformers-cache");
    const base = `https://huggingface.co/${VOICE_MODEL}/resolve/${VOICE_REVISION}/onnx/`;
    const [enc, dec] = await Promise.all([
      cache.match(`${base}encoder_model_quantized.onnx`),
      cache.match(`${base}decoder_model_merged_quantized.onnx`),
    ]);
    return !!enc && !!dec;
  } catch {
    return false;
  }
}

class QuranVoice {
  state: VoiceState = "idle";
  /** Share of the download done, from 0 to 1. */
  progress = 0;
  failure = "";
  private worker: Worker | null = null;
  private next = 1;
  private waiting = new Map<
    number,
    { resolve: (answer: never) => void; reject: (e: Error) => void }
  >();
  private listeners = new Set<() => void>();
  /** Requests go to the worker one at a time: the model runs one at once. */
  private chain: Promise<unknown> = Promise.resolve();

  private inTurn<T>(send: () => Promise<T>): Promise<T> {
    const p = this.chain.then(send, send);
    this.chain = p.catch(() => {});
    return p;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    this.listeners.forEach((fn) => fn());
  }

  private fail(message: string) {
    this.state = "failed";
    this.failure = message;
    this.worker?.terminate();
    this.worker = null;
    this.waiting.forEach((w) => w.reject(new Error(message)));
    this.waiting.clear();
    this.changed();
  }

  /** After a failure: a fresh worker, and the model loaded again (from the browser's cache). */
  restart() {
    this.worker?.terminate();
    this.worker = null;
    this.waiting.forEach((w) => w.reject(new Error(RESTARTED)));
    this.waiting.clear();
    this.chain = Promise.resolve();
    this.state = "idle";
    this.load();
  }

  /** Starts the model loading (downloading the first time). Safe to call again. */
  load() {
    if (this.worker || typeof Worker === "undefined") return;
    this.state = "loading";
    this.failure = "";
    this.changed();
    let w: Worker;
    try {
      w = new Worker("/quran-voice-worker.js", { type: "module" });
    } catch (e) {
      this.fail(`worker: ${(e as Error).message}`);
      return;
    }
    this.worker = w;
    w.onerror = (e) => this.fail(`worker: ${e.message || "could not start"}`);
    w.onmessage = ({ data }) => {
      if (data.type === "progress") {
        this.progress = data.total ? data.loaded / data.total : 0;
        this.changed();
      } else if (data.type === "ready") {
        this.state = "ready";
        this.progress = 1;
        this.changed();
      } else if (data.type === "failed") {
        this.fail(data.message);
      } else if (
        data.type === "heard" ||
        data.type === "verified" ||
        data.type === "error"
      ) {
        const wait = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.type === "heard")
          wait?.resolve({ text: data.text, ms: data.ms } as never);
        else if (data.type === "verified")
          wait?.resolve({
            match: data.match,
            close: !!data.close,
            misses: data.misses ?? 0,
            from: data.from ?? 1,
            ms: data.ms,
          } as never);
        else wait?.reject(new Error(data.message));
      }
    };
    w.postMessage({ type: "load" });
  }

  /** Sends one request when the worker is free, and waits for its answer. */
  private ask<T>(
    message: Record<string, unknown>,
    transfer: Transferable[] = []
  ): Promise<T> {
    if (this.state === "failed") return Promise.reject(new Error(this.failure));
    this.load();
    return this.inTurn(
      () =>
        new Promise<T>((resolve, reject) => {
          if (!this.worker)
            return reject(
              new Error(this.failure || `not loaded (${this.state})`)
            );
          const id = this.next++;
          // A worker the phone has stopped (for memory, say) may never
          // answer: once the model is loaded, no answer in good time is a
          // failure, not an endless "Checking…".
          const audio = message.audio as Float32Array | undefined;
          const limit =
            this.state === "ready"
              ? 25000 + 3000 * (audio ? audio.length / 16000 : 20)
              : 0;
          const timer = limit
            ? window.setTimeout(
                () =>
                  this.fail(
                    `no answer in ${Math.round(limit / 1000)} s (${String(
                      message.type
                    )})`
                  ),
                limit
              )
            : 0;
          this.waiting.set(id, {
            resolve: ((answer: never) => {
              window.clearTimeout(timer);
              (resolve as (a: never) => void)(answer);
            }) as (answer: never) => void,
            reject: (e: Error) => {
              window.clearTimeout(timer);
              reject(e);
            },
          });
          this.worker.postMessage({ ...message, id }, transfer);
        })
    );
  }

  /** The last recording, listened to once more with a little chance in the decoding (`temperature`). */
  again(temperature: number): Promise<Heard> {
    return this.ask<Heard>({ type: "again", temperature });
  }

  /** What the model hears in 16 kHz mono audio, written out. Waits for the model if it's still loading. The audio is handed over. */
  hear(audio: Float32Array): Promise<Heard> {
    return this.ask<Heard>({ type: "hear", audio }, [audio.buffer]);
  }

  /** Writes out the qari's recitation of an ayah and keeps it as that ayah's reference, under `key`. */
  prepare(key: string, audio: Float32Array): Promise<Heard> {
    return this.ask<Heard>({ type: "prepare", key, audio }, [audio.buffer]);
  }

  /** Whether a recording says exactly the ayah's reference, checked in one pass. The audio is copied, not handed over. */
  verify(key: string, audio: Float32Array): Promise<Verified> {
    return this.ask<Verified>({ type: "verify", key, audio });
  }
}

let shared: QuranVoice | null = null;
/** The one checker for the page: its model stays loaded between sessions. */
export function quranVoice(): QuranVoice {
  return (shared ??= new QuranVoice());
}

/* ── The microphone ── */

export interface Take {
  /** The recording, 16 kHz mono, trimmed to the voice; empty when no voice came. */
  audio: Float32Array;
  /** Whether a voice was heard at all. */
  spoke: boolean;
  /** Seconds of recording kept. */
  secs: number;
  /** Whether the microphone sent any sound at all (not even quiet). */
  gotSound: boolean;
  /** Goes up each time the voice starts again after a pause: a snapshot with the same number has everything said. */
  version: number;
}

export interface Snapshot {
  audio: Float32Array;
  version: number;
}

export interface Recording {
  done: Promise<Take | null>;
  /** End now and keep what was recorded ("I've finished"). */
  finish: () => void;
  /** End now and keep nothing. */
  cancel: () => void;
  /** The recording so far, trimmed like a finished one; null before any voice. */
  snapshot: () => Snapshot | null;
}

/** Averages the samples each 16 kHz sample spans: a low-pass and a resample in one. */
export function to16k(input: Float32Array, rate: number): Float32Array {
  if (rate === 16000) return input;
  const ratio = rate / 16000;
  const n = Math.floor(input.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.max(
      from + 1,
      Math.min(input.length, Math.floor((i + 1) * ratio))
    );
    let sum = 0;
    for (let j = from; j < to; j++) sum += input[j];
    out[i] = sum / (to - from);
  }
  return out;
}

export class MicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private stopCurrent: (() => void) | null = null;

  /** Called in a tap: a phone lets the page record from then on. Asks for the microphone. */
  prepare(): Promise<void> {
    const C = audioContextClass();
    if (C && !this.ctx) this.ctx = new C();
    this.ctx?.resume().catch(() => {});
    return this.open().then(
      () => undefined,
      () => undefined
    );
  }

  private async open(): Promise<MediaStream> {
    if (this.stream?.getAudioTracks().some((t) => t.readyState === "live"))
      return this.stream;
    this.stream?.getTracks().forEach((t) => t.stop());
    // No echo cancellation (or the noise and gain processing that comes
    // with it): the ayah is recorded only while the qari is silent, and on
    // an iPhone or iPad that processing turns down everything else playing,
    // the qari included.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    return this.stream;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  /**
   * Records one ayah. Ends `quietMs` after the voice stops, or after
   * `noVoiceMs` if no voice comes, or at `maxMs`.
   */
  record(opts: {
    quietMs: number;
    noVoiceMs: number;
    maxMs: number;
    onLevel?: (level: number) => void;
    onVoice?: () => void;
    /** Quiet this long after the voice is a pause: `onPause` is called, once per pause. */
    pauseMs?: number;
    onPause?: () => void;
  }): Recording {
    this.stopCurrent?.();
    let snap: () => Snapshot | null = () => null;
    // A tap on "I've finished" or Stop while the microphone is still opening.
    let early: boolean | null = null;
    let end: (keep: boolean) => void = (keep) => {
      early = keep;
    };
    const done = new Promise<Take | null>((resolve, reject) => {
      const go = async () => {
        const C = audioContextClass();
        if (!C) throw new Error(`no audio context (${typeof window})`);
        if (!this.ctx) this.ctx = new C();
        const ctx = this.ctx;
        const stream = await this.open();
        if (ctx.state !== "running")
          await Promise.race([
            ctx.resume(),
            new Promise((r) => setTimeout(r, 1500)),
          ]);
        const source = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const mute = ctx.createGain();
        mute.gain.value = 0;
        source.connect(proc);
        proc.connect(mute);
        mute.connect(ctx.destination);

        const rate = ctx.sampleRate;
        const chunks: Float32Array[] = [];
        let floor = 0.004;
        let loudRun = 0;
        let firstVoice = -1;
        let lastVoice = -1;
        let gotSound = false;
        const startedAt = performance.now();
        let voiceAt = 0;
        let finished = false;
        let paused = false;
        let version = 0;

        // A little before the voice began and after it ended, at 16 kHz.
        const trimmed = (): Float32Array => {
          const per = 4096 / rate;
          const from = Math.max(0, firstVoice - Math.ceil(0.5 / per));
          const to = Math.min(
            chunks.length,
            lastVoice + 1 + Math.ceil(0.6 / per)
          );
          const kept = chunks.slice(from, to);
          const flat = new Float32Array(kept.reduce((n, c) => n + c.length, 0));
          let at = 0;
          for (const c of kept) {
            flat.set(c, at);
            at += c.length;
          }
          return to16k(flat, rate);
        };
        snap = () =>
          firstVoice < 0 || finished ? null : { audio: trimmed(), version };

        const stop = (keep: boolean) => {
          if (finished) return;
          finished = true;
          window.clearInterval(watch);
          proc.onaudioprocess = null;
          try {
            source.disconnect();
            proc.disconnect();
            mute.disconnect();
          } catch {}
          this.stopCurrent = null;
          if (!keep) return resolve(null);
          const spoke = firstVoice >= 0;
          if (!spoke)
            return resolve({
              audio: new Float32Array(0),
              spoke,
              secs: 0,
              gotSound,
              version,
            });
          const audio = trimmed();
          resolve({
            audio,
            spoke,
            secs: audio.length / 16000,
            gotSound,
            version,
          });
        };
        end = stop;
        this.stopCurrent = () => stop(false);
        if (early !== null) return stop(early);

        proc.onaudioprocess = (e) => {
          if (finished) return;
          const data = new Float32Array(e.inputBuffer.getChannelData(0));
          chunks.push(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
          const rms = Math.sqrt(sum / data.length);
          if (rms > 0) gotSound = true;
          const threshold = Math.max(0.006, floor * 3);
          opts.onLevel?.(Math.min(1, rms / 0.12));
          if (rms > threshold) {
            loudRun++;
            if (firstVoice < 0 && loudRun >= 2) {
              firstVoice = chunks.length - 2;
              opts.onVoice?.();
            }
            if (firstVoice >= 0) {
              lastVoice = chunks.length - 1;
              voiceAt = performance.now();
              if (paused) {
                paused = false;
                version++;
              }
            }
          } else {
            loudRun = 0;
            // The room's own noise, learnt from the quiet moments.
            floor = Math.min(0.03, floor * 0.95 + rms * 0.05);
            if (firstVoice >= 0 && rms > threshold * 0.6)
              voiceAt = performance.now();
          }
        };

        // Timed by the clock, not by the audio: if the phone pauses the
        // sound, no audio arrives, and the turn must still end.
        const watch = window.setInterval(() => {
          const now = performance.now();
          if (
            firstVoice >= 0 &&
            !paused &&
            opts.pauseMs &&
            now - voiceAt >= opts.pauseMs
          ) {
            paused = true;
            opts.onPause?.();
          }
          if (
            firstVoice >= 0
              ? now - voiceAt >= opts.quietMs
              : now - startedAt >= opts.noVoiceMs
          )
            stop(true);
          else if (now - startedAt >= opts.maxMs) stop(true);
        }, 100);
      };
      go().catch(reject);
    });
    return {
      done,
      finish: () => end(true),
      cancel: () => end(false),
      snapshot: () => snap(),
    };
  }

  /** Lets go of the microphone (the end of the session). */
  close() {
    this.stopCurrent?.();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  /** Lets go of everything (leaving the page). */
  dispose() {
    this.close();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
