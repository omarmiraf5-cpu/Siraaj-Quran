// The Qur'an voice checker: a speech model trained on Qur'an recitation,
// run in the browser, off the page's thread. The student's voice never
// leaves the device.
//
// Model: tarteel-ai/whisper-base-ar-quran (Apache-2.0), a fine-tune of
// OpenAI's Whisper on recitation, in the int8 ONNX build for Transformers.js
// (Rayen0/whisper-base-ar-quran-onnx), fixed to one revision so it can't
// change under us. About 76 MB, downloaded once and kept in the browser's
// cache. It writes what it hears as plain Arabic with harakat; lib/subac.ts
// brings that and the Mushaf text to the same skeleton to compare them.

import { env, pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js";

const MODEL = "Rayen0/whisper-base-ar-quran-onnx";
const REVISION = "5bd7cf8f87512f0f951b0a03b485ff1bb895cc23";

env.allowLocalModels = false;
env.useBrowserCache = true;
if (self.crossOriginIsolated) env.backends.onnx.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 1);

let loading = null;
// The last ayah heard, kept for listening to it once more.
let lastAudio = null;
const files = new Map(); // file → [loaded, total]

function load() {
  if (!loading) {
    loading = pipeline("automatic-speech-recognition", MODEL, {
      dtype: "q8",
      device: "wasm",
      revision: REVISION,
      progress_callback: (p) => {
        if (p.status !== "progress" || !p.file || !p.total) return;
        files.set(p.file, [p.loaded, p.total]);
        let loaded = 0;
        let total = 0;
        for (const [l, t] of files.values()) {
          loaded += l;
          total += t;
        }
        postMessage({ type: "progress", loaded, total });
      },
    })
      .then((asr) => {
        postMessage({ type: "ready" });
        return asr;
      })
      .catch((e) => {
        loading = null;
        postMessage({ type: "failed", message: String((e && e.message) || e) });
        throw e;
      });
  }
  return loading;
}

onmessage = async ({ data }) => {
  if (data.type === "load") {
    load().catch(() => {});
    return;
  }
  if (data.type === "hear" || data.type === "again") {
    try {
      const asr = await load();
      const started = performance.now();
      if (data.type === "hear") lastAudio = data.audio;
      if (!lastAudio) throw new Error("nothing heard yet");
      // "again": the same recording, decoded with a little chance in it, so
      // a word it misheard the first time can come out differently.
      const chance = data.type === "again" ? { do_sample: true, temperature: data.temperature, top_k: 30 } : {};
      const out = await asr(lastAudio, { language: "arabic", task: "transcribe", chunk_length_s: 30, stride_length_s: 5, ...chance });
      postMessage({ type: "heard", id: data.id, text: String(out.text || "").trim(), ms: performance.now() - started });
    } catch (e) {
      postMessage({ type: "error", id: data.id, message: String((e && e.message) || e) });
    }
  }
};
