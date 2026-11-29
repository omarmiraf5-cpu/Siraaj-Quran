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
//
// Requests:
// - hear: write out what a recording says (step by step, a word piece at a time).
// - again: the last recording once more, with a little chance in the decoding.
// - prepare: write out the qari's recording of an ayah and keep it, word
//   piece by word piece, as that ayah's reference.
// - verify: whether a recording says the reference, in one pass:
//   the model is shown the reference and, at each step, asked which piece it
//   would have written. If it would have chosen the reference's piece every
//   time, writing it out step by step would have given the reference: the
//   same answer as "hear", much sooner. It also says whether it came
//   "close": where its first choice differs, the reference's piece was a
//   near second (ranked within the top 6, with some real chance), at no more
//   than 4 places, and none in the last fifth of the ayah. That is how a
//   misheard letter looks (عائلا written out as عائدة); a different word
//   or ayah scores far lower, and a cut-short ending differs at the end.
//   Anything else, and the page falls back to "hear".

import { env, pipeline, Tensor } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js";

const MODEL = "Rayen0/whisper-base-ar-quran-onnx";
const REVISION = "5bd7cf8f87512f0f951b0a03b485ff1bb895cc23";

env.allowLocalModels = false;
env.useBrowserCache = true;
if (self.crossOriginIsolated) env.backends.onnx.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 1);

let loading = null;
// The last ayah heard, kept for listening to it once more.
let lastAudio = null;
// References: an ayah's key → the model's word pieces for the qari's recitation of it.
const references = new Map();
/** Whisper reads 30 seconds at a time; one pass checks no more. */
const ONE_PASS_SAMPLES = 16000 * 29.5;

function prefixAndEnd(model) {
  const g = model.generation_config;
  return {
    prefix: [g.decoder_start_token_id, g.lang_to_id["<|ar|>"], g.task_to_id.transcribe, g.no_timestamps_token_id],
    end: Array.isArray(g.eos_token_id) ? g.eos_token_id[0] : g.eos_token_id,
  };
}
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
  if (data.type === "prepare") {
    try {
      const asr = await load();
      const started = performance.now();
      if (data.audio.length > ONE_PASS_SAMPLES) throw new Error("too long for one pass");
      const { model, processor, tokenizer } = asr;
      const { prefix, end } = prefixAndEnd(model);
      const inputs = await processor(data.audio);
      const out = await model.generate({ ...inputs, language: "arabic", task: "transcribe", max_new_tokens: 220 });
      const ids = out.tolist()[0].map(Number);
      const pieces = ids.slice(ids.indexOf(prefix[3]) + 1).filter((t) => t !== end);
      references.set(data.key, pieces);
      if (references.size > 24) references.delete(references.keys().next().value);
      postMessage({ type: "heard", id: data.id, text: tokenizer.decode(pieces, { skip_special_tokens: true }).trim(), ms: performance.now() - started });
    } catch (e) {
      postMessage({ type: "error", id: data.id, message: String((e && e.message) || e) });
    }
    return;
  }
  if (data.type === "verify") {
    try {
      const asr = await load();
      const started = performance.now();
      const pieces = references.get(data.key);
      if (!pieces || data.audio.length > ONE_PASS_SAMPLES) {
        postMessage({ type: "verified", id: data.id, match: null, ms: 0 });
        return;
      }
      const { model, processor } = asr;
      const { prefix, end } = prefixAndEnd(model);
      const inputs = await processor(data.audio);
      const featured = performance.now();
      const seq = [...prefix, ...pieces, end];
      const out = await model({ ...inputs, decoder_input_ids: new Tensor("int64", BigInt64Array.from(seq.map(BigInt)), [1, seq.length]) });
      const modelled = performance.now();
      const [, length, vocab] = out.logits.dims;
      const logits = out.logits.data;
      let misses = 0;
      let firstMiss = -1;
      let close = true;
      const steps = length - prefix.length;
      for (let p = prefix.length - 1; p < length - 1; p++) {
        const o = p * vocab;
        let best = 0;
        let top = -Infinity;
        for (let v = 0; v < vocab; v++) {
          if (logits[o + v] > top) {
            top = logits[o + v];
            best = v;
          }
        }
        const want = seq[p + 1];
        if (best === want) continue;
        const at = p - (prefix.length - 1);
        if (firstMiss < 0) firstMiss = at;
        misses++;
        // How near a second the reference's piece was.
        const mine = logits[o + want];
        let rank = 0;
        let sum = 0;
        for (let v = 0; v < vocab; v++) {
          sum += Math.exp(logits[o + v] - top);
          if (logits[o + v] > mine) rank++;
        }
        const chance = Math.exp(mine - top) / sum;
        if (want === end || rank > 5 || chance < 0.01 || at / (steps - 1) >= 0.8) close = false;
      }
      if (misses > 4) close = false;
      // Where it first parts from the reference, as a share of the way through:
      // early on, a different ayah; only near the end, an ayah not yet finished.
      postMessage({ type: "verified", id: data.id, match: misses === 0, close: misses === 0 || close, misses, from: firstMiss < 0 ? 1 : firstMiss / steps, ms: performance.now() - started, parts: [featured - started, modelled - featured, performance.now() - modelled] });
    } catch (e) {
      postMessage({ type: "error", id: data.id, message: String((e && e.message) || e) });
    }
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
