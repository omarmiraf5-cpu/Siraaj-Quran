import { to16k } from "@/lib/quranVoice";

/**
 * The qari played through the Web Audio API instead of an <audio> element.
 *
 * On iPhone and iPad, once an <audio> element has played, Safari's speech
 * recognition hears nothing the next time it starts (WebKit bug 321436):
 * the first turn is heard, every turn after the qari is not. Pausing or
 * unloading the element doesn't help, and neither does waiting. Sound played
 * through Web Audio leaves recognition alone.
 *
 * Each ayah's file is fetched and decoded: straight from its server where it
 * allows that, otherwise through this site (/api/qari-audio).
 */

type Ctx = AudioContext;

/** An ayah file through this site: for players that can't load it from its own server. */
export function relayed(url: string): string {
  return `/api/qari-audio?u=${encodeURIComponent(url)}`;
}

export function webAudioAvailable(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    AudioContext?: unknown;
    webkitAudioContext?: unknown;
  };
  return !!(w.AudioContext ?? w.webkitAudioContext);
}

/**
 * Where the sound in a recording starts and ends: the ayah files carry up to
 * a second of silence at each end, which would otherwise be waited through
 * at every change of turn. A little is kept either side, for the voice's
 * own fade.
 */
const spans = new WeakMap<AudioBuffer, [number, number]>();
function soundSpan(buffer: AudioBuffer): [number, number] {
  const had = spans.get(buffer);
  if (had) return had;
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i += 16)
    peak = Math.max(peak, Math.abs(data[i]));
  const quiet = Math.max(0.003, peak * 0.02);
  let first = 0;
  while (first < data.length && Math.abs(data[first]) < quiet) first++;
  let last = data.length - 1;
  while (last > first && Math.abs(data[last]) < quiet) last--;
  const rate = buffer.sampleRate;
  const from = Math.max(0, first / rate - 0.05);
  const to = Math.min(buffer.duration, last / rate + 0.15);
  const span: [number, number] =
    to > from ? [from, to - from] : [0, buffer.duration];
  spans.set(buffer, span);
  return span;
}

/** Keeps the last few ayahs decoded: the one playing and the ones coming up. */
const KEEP = 8;

export class QariPlayer {
  private ctx: Ctx;
  private node: AudioBufferSourceNode | null = null;
  private turn = 0;
  private guard = 0;
  private cache = new Map<string, Promise<AudioBuffer>>();
  /** Per server: whether it lets this page fetch from it directly (so later files go the quicker way first). */
  private direct = new Map<string, boolean>();

  constructor() {
    const w = window as unknown as {
      AudioContext?: new () => Ctx;
      webkitAudioContext?: new () => Ctx;
    };
    const C = (w.AudioContext ?? w.webkitAudioContext)!;
    this.ctx = new C();
  }

  /** "running", or "suspended" or "interrupted" when the phone has paused the page's sound. */
  get state(): string {
    return this.ctx.state;
  }

  /** Called in a tap: a phone lets the page make sound from then on. */
  unlock() {
    this.ctx.resume().catch(() => {});
    try {
      const s = this.ctx.createBufferSource();
      s.buffer = this.ctx.createBuffer(1, 1, 22050);
      s.connect(this.ctx.destination);
      s.start(0);
    } catch {}
  }

  /** The ayah's sound, from the first of its sources that gives one. Kept, so asking early makes it ready. */
  load(urls: string[]): Promise<AudioBuffer> {
    const key = urls.join(" ");
    const had = this.cache.get(key);
    if (had) {
      // Most recently wanted goes to the back of the queue.
      this.cache.delete(key);
      this.cache.set(key, had);
      return had;
    }
    const p = this.fetchFirst(urls);
    p.catch(() => this.cache.delete(key));
    this.cache.set(key, p);
    while (this.cache.size > KEEP)
      this.cache.delete(this.cache.keys().next().value as string);
    return p;
  }

  private async fetchFirst(urls: string[]): Promise<AudioBuffer> {
    for (const url of urls) {
      const host = new URL(url).hostname;
      const through = relayed(url);
      const ways = this.direct.get(host) === false ? [through] : [url, through];
      for (const via of ways) {
        try {
          const r = await fetch(via).catch((e) => {
            if (via === url) this.direct.set(host, false);
            throw e;
          });
          if (!r.ok) continue;
          const bytes = await r.arrayBuffer();
          // The callback form: older Safari has no promise form.
          return await new Promise<AudioBuffer>((resolve, reject) =>
            this.ctx.decodeAudioData(bytes, resolve, reject)
          );
        } catch {
          // Refused across sites, or not audio: try the next way.
        }
      }
    }
    throw new Error(`no audio from ${urls.length} sources`);
  }

  /**
   * Plays the ayah; `onEnded` when it has finished (not when stopped).
   * Rejects if no source could be loaded or the sound can't start, so the
   * caller can fall back to the <audio> element.
   */
  async play(urls: string[], onEnded: () => void): Promise<void> {
    this.stop();
    const turn = this.turn;
    const buffer = await this.load(urls);
    if (turn !== this.turn) return; // Stopped while loading.
    // An iPhone or iPad can pause the page's sound around the microphone's
    // turn; it usually lets it go again within a moment or two.
    if (this.ctx.state !== "running") {
      await Promise.race([
        this.ctx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
      if (turn !== this.turn) return;
      if ((this.ctx.state as string) !== "running")
        throw new Error(`audio ${this.ctx.state}`);
    }
    const node = this.ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(this.ctx.destination);
    const done = () => {
      if (this.node !== node) return;
      this.node = null;
      window.clearTimeout(this.guard);
      onEnded();
    };
    node.onended = done;
    this.node = node;
    const [from, length] = soundSpan(buffer);
    node.start(0, from, length);
    // If the phone pauses the sound mid-ayah, the ayah never ends: carry on
    // once it should have.
    window.clearTimeout(this.guard);
    this.guard = window.setTimeout(done, (length + 4) * 1000);
  }

  /** The ayah's recording as the model reads it: its sound only, one channel, 16 kHz. */
  async mono16k(urls: string[]): Promise<Float32Array> {
    const buffer = await this.load(urls);
    const [from, length] = soundSpan(buffer);
    const rate = buffer.sampleRate;
    const data = buffer
      .getChannelData(0)
      .subarray(Math.floor(from * rate), Math.floor((from + length) * rate));
    return to16k(data, rate);
  }

  stop() {
    this.turn++;
    window.clearTimeout(this.guard);
    const node = this.node;
    this.node = null;
    if (!node) return;
    node.onended = null;
    try {
      node.stop();
    } catch {}
    try {
      node.disconnect();
    } catch {}
  }

  close() {
    this.stop();
    this.cache.clear();
    this.ctx.close().catch(() => {});
  }
}
