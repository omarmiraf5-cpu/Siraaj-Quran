/**
 * The examiner's bell, as at the Dubai International Holy Quran Award: a
 * bright desk-bell ring when the student slips.
 *
 * Made here rather than fetched: a struck bell's partials (a fundamental
 * and the higher, inharmonic overtones a metal bell has), each dying away
 * at its own rate, written out once as a WAV. Played through an audio
 * element rather than Web Audio, because an iPad set to silent mutes Web
 * Audio but still plays an element started from a tap.
 */

const RATE = 22050;
const SECONDS = 1.6;
/** The bell's pitch, and each partial as [ratio to it, loudness, seconds to fade]. */
const PITCH = 1180;
const PARTIALS: Array<[number, number, number]> = [
  [1, 1, 0.7],
  [2.32, 0.55, 0.42],
  [4.25, 0.3, 0.25],
  [6.63, 0.18, 0.16],
  [9.1, 0.1, 0.1],
];

let url: string | null = null;
let element: HTMLAudioElement | null = null;

function bellUrl(): string {
  if (url) return url;
  const n = Math.floor(RATE * SECONDS);
  const samples = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let v = 0;
    for (const [ratio, amp, fade] of PARTIALS) v += amp * Math.exp(-t / fade) * Math.sin(2 * Math.PI * PITCH * ratio * t);
    // The strike: a couple of milliseconds to full ring, not a click.
    v *= Math.min(1, t / 0.002);
    samples[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  // 16-bit mono WAV.
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const text = (at: number, s: string) => [...s].forEach((c, k) => view.setUint8(at + k, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + n * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, n * 2, true);
  const gain = peak ? 0.85 / peak : 1;
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i] * gain)) * 32767), true);
  url = URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
  return url;
}

/** Rings the bell, from the start if it's still ringing. Must be called from a tap. */
export function ringBell() {
  try {
    element ??= new Audio(bellUrl());
    element.currentTime = 0;
    void element.play().catch(() => {});
  } catch {
    // No audio on this device: the examiner can still say it.
  }
}
