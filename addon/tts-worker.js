// KI-Sprachsynthese (Piper) – läuft in einem eigenen Thread, damit nichts ruckelt.
// Text -> Lautschrift (Original-Piper-Phonemizer mit eSpeak NG) -> neuronales Netz (ONNX Runtime) -> Audio.
import * as ort from "./lib/ort.wasm.bundle.min.mjs";
import createPiperPhonemize from "./lib/piper_phonemize.mjs";
import { idbGet, idbPut } from "./idb.js";

const LIB = new URL("./lib/", import.meta.url).href;
ort.env.wasm.wasmPaths = LIB;
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

let phonemizer = null; // Piper-Phonemizer-Modul
let printed = [];      // Ausgabe des Phonemizers
let session = null;    // geladenes Stimmenmodell
let cfg = null;        // Konfiguration der Stimme
let voiceId = "";
let voiceLoading = null;

// ---------- Text -> Lautschrift (genau wie beim Training der Stimmen) ----------

// Das Modul verträgt nur begrenzt viele Aufrufe hintereinander (es startet bei
// jedem Aufruf eSpeak neu und verbraucht dabei Speicher). Deshalb wird es
// regelmäßig frisch erzeugt.
const PHONEMIZER_MAX_CALLS = 20;
let phonemizerCalls = 0;

async function getPhonemizer() {
  if (phonemizer && phonemizerCalls >= PHONEMIZER_MAX_CALLS) phonemizer = null;
  if (!phonemizer) {
    phonemizerCalls = 0;
    phonemizer = await createPiperPhonemize({
      print: (line) => printed.push(line),
      printErr: (line) => console.warn("Phonemizer:", line),
      locateFile: (file) => LIB + file,
    });
  }
  return phonemizer;
}

// Liefert pro Satz eine Liste von Lautschrift-IDs (mit Anfang ^=1 und Ende $=2).
async function runPhonemizer(text, lang) {
  const m = await getPhonemizer();
  phonemizerCalls++;
  printed = [];
  m.callMain(["-l", lang, "--input", JSON.stringify([{ text }]), "--espeak_data", "/espeak-ng-data"]);
  const line = printed.find((l) => l.trim().startsWith("{"));
  if (!line) throw new Error("Lautschrift konnte nicht erzeugt werden.");
  return JSON.parse(line).phoneme_ids || [];
}

async function phonemizeToIds(text, lang) {
  const clean = text
    .replace(/[­​-‏⁠﻿]/g, "")   // weiche Trennstriche, unsichtbare Zeichen
    .replace(/\s+/g, " ").trim();
  if (!clean) return [];
  let ids;
  try {
    ids = await runPhonemizer(clean, lang);
  } catch (e) {
    // Modul ist abgestürzt: frisch starten und einmal neu versuchen
    console.warn("Phonemizer neu gestartet:", e);
    phonemizer = null;
    ids = await runPhonemizer(clean, lang);
  }
  // Nur IDs durchlassen, die das Stimmenmodell kennt
  const maxId = (cfg.num_symbols || 256) - 1;
  ids = ids.filter((id) => Number.isInteger(id) && id >= 0 && id <= maxId);
  const sentences = [];
  let cur = [];
  for (const id of ids) {
    cur.push(id);
    if (id === 2) { sentences.push(cur); cur = []; }   // Satzende
  }
  if (cur.length > 1) sentences.push(cur);
  return sentences.filter((s) => s.length > 4);
}

// ---------- Stimme laden (einmalig herunterladen, dann aus dem Speicher) ----------

async function download(url, onProgress, expectedBytes) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Download fehlgeschlagen (HTTP ${resp.status})`);
  const total = Number(resp.headers.get("content-length")) || expectedBytes || 0;
  const reader = resp.body.getReader();
  const parts = [];
  let got = 0, lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (got - lastReport > 512 * 1024) { lastReport = got; onProgress(got, total); }
  }
  const buf = new Uint8Array(got);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  return buf.buffer;
}

async function loadVoice(voice) {
  let rec = await idbGet(voice.id).catch(() => null);
  if (!rec) {
    const progress = (loaded, total) =>
      postMessage({ type: "progress", voice: voice.id, loaded, total });
    progress(0, voice.mb * 1e6);
    const jsonResp = await fetch(voice.url + ".onnx.json");
    if (!jsonResp.ok) throw new Error(`Stimmen-Konfiguration nicht gefunden (HTTP ${jsonResp.status})`);
    const json = await jsonResp.json();
    const onnx = await download(voice.url + ".onnx", progress, voice.mb * 1e6);
    rec = { json, onnx };
    await idbPut(voice.id, rec).catch((e) => console.warn("Stimme konnte nicht gespeichert werden:", e));
    postMessage({ type: "progress", voice: voice.id, loaded: 1, total: 1, done: true });
  }
  if (session) { await session.release().catch(() => {}); session = null; }
  session = await ort.InferenceSession.create(new Uint8Array(rec.onnx), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  cfg = rec.json;
  voiceId = voice.id;
}

function ensureVoice(voice) {
  if (voiceId === voice.id && session) return Promise.resolve();
  if (!voiceLoading || voiceLoading.id !== voice.id) {
    const p = loadVoice(voice).finally(() => { if (voiceLoading && voiceLoading.p === p) voiceLoading = null; });
    voiceLoading = { id: voice.id, p };
  }
  return voiceLoading.p;
}

// ---------- Sprachsynthese ----------

// Wie Piper: jeden Satz einzeln berechnen und mit kurzer Pause aneinanderhängen.
async function synth(text, lengthScale) {
  const sentences = await phonemizeToIds(text, (cfg.espeak && cfg.espeak.voice) || "de");
  const sr = cfg.audio.sample_rate;
  const gap = Math.round(sr * 0.2);
  const parts = [];
  for (const ids of sentences) parts.push(await runModel(ids, lengthScale));
  const total = parts.reduce((n, p) => n + p.length, 0) + gap * Math.max(0, parts.length - 1);
  const out = new Float32Array(total);
  let off = 0;
  parts.forEach((p, i) => { out.set(p, off); off += p.length + (i < parts.length - 1 ? gap : 0); });
  return out;
}

async function runModel(ids, lengthScale) {
  const inf = cfg.inference || {};
  const feeds = {
    input: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor("float32", Float32Array.from([
      inf.noise_scale ?? 0.667,
      (inf.length_scale ?? 1) * lengthScale,
      inf.noise_w ?? 0.8,
    ]), [3]),
  };
  if ((cfg.num_speakers || 1) > 1) feeds.sid = new ort.Tensor("int64", BigInt64Array.from([0n]), [1]);
  const out = await session.run(feeds);
  return new Float32Array(out[session.outputNames[0]].data);
}

// ---------- Auftragswarteschlange ----------

const queue = [];
let busy = false;

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "cancel") {
    // offene Aufträge verwerfen (der laufende wird noch fertig)
    for (const job of queue.splice(0)) postMessage({ id: job.id, ok: false, error: "abgebrochen", canceled: true });
    return;
  }
  queue.push(msg);
  pump();
};

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    try {
      await ensureVoice(job.voice);
      if (job.type === "load") {
        postMessage({ id: job.id, ok: true });
      } else if (job.type === "synth") {
        const audio = await synth(job.text, job.lengthScale || 1);
        postMessage({ id: job.id, ok: true, audio, sampleRate: cfg.audio.sample_rate }, [audio.buffer]);
      }
    } catch (err) {
      postMessage({ id: job.id, ok: false, error: String((err && err.message) || err) });
    }
  }
  busy = false;
}
