// Hintergrund: Kontextmenü, Tastenkürzel und Wiedergabe der KI-Stimme.
import { DEFAULTS, voiceById } from "./voices.js";
import { idbKeys, idbDelete } from "./idb.js";

// ================= Kontextmenü =================

browser.contextMenus.removeAll().then(() => {
  browser.contextMenus.create({ id: "read-selection", title: "Auswahl vorlesen", contexts: ["selection"] });
  browser.contextMenus.create({ id: "read-page", title: "Seite vorlesen", contexts: ["page"] });
  browser.contextMenus.create({ id: "stop", title: "Vorlesen stoppen", contexts: ["page", "selection"] });
});

async function sendToTab(tabId, msg) {
  await browser.tabs.executeScript(tabId, { file: "/content.js" });
  return browser.tabs.sendMessage(tabId, msg);
}

browser.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || tab.id == null) return;
  if (info.menuItemId === "read-selection") {
    sendToTab(tab.id, { cmd: "speak", mode: "selection", fallbackText: info.selectionText || "" }).catch(warn);
  } else if (info.menuItemId === "read-page") {
    sendToTab(tab.id, { cmd: "speak", mode: "page" }).catch(warn);
  } else if (info.menuItemId === "stop") {
    control(tab.id, "stop");
  }
});

browser.commands.onCommand.addListener(async (command) => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  if (command === "read") sendToTab(tab.id, { cmd: "speak", mode: "auto" }).catch(warn);
  else if (command === "toggle-pause") control(tab.id, "togglePause");
  else if (command === "stop") control(tab.id, "stop");
});

function warn(e) { console.warn("Vorleser:", e); }

// Steuerung: Bei aktiver KI-Stimme hier, sonst im Tab (System-Stimme).
function control(tabId, action) {
  if (P.active) {
    if (action === "togglePause") piperTogglePause();
    else if (action === "prev") piperJump(-1);
    else if (action === "next") piperJump(1);
    else if (action === "stop") piperStop();
    return;
  }
  if (tabId != null) sendToTab(tabId, { cmd: action }).catch(warn);
}

// ================= KI-Stimme (Piper) =================

let worker = null;
let reqId = 0;
const pending = new Map();
let idleTimer = null;
let progress = null; // laufender Download { voice, loaded, total }

function getWorker() {
  clearTimeout(idleTimer);
  if (!worker) {
    worker = new Worker("tts-worker.js", { type: "module" });
    worker.onmessage = (e) => {
      const d = e.data;
      if (d.type === "progress") return onProgress(d);
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      d.ok ? p.resolve(d) : p.reject(Object.assign(new Error(d.error), { canceled: !!d.canceled }));
    };
    worker.onerror = (e) => {
      const err = new Error("Die KI-Stimme konnte nicht gestartet werden: " + (e.message || "unbekannter Fehler"));
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      worker = null;
    };
  }
  return worker;
}

function callWorker(msg) {
  return new Promise((resolve, reject) => {
    const id = ++reqId;
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ ...msg, id });
  });
}

// Nach 5 Minuten ohne Vorlesen den Speicher wieder freigeben.
function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!P.active && worker && pending.size === 0) { worker.terminate(); worker = null; }
  }, 5 * 60 * 1000);
}

function onProgress(d) {
  progress = d.done ? null : d;
  browser.runtime.sendMessage({ cmd: "progress", ...d }).catch(() => {});
  if (P.active) sendUi({ state: d.done ? "loading" : "download", loaded: d.loaded, total: d.total });
}

const P = {
  active: false, paused: false, tabId: null,
  chunks: [], idx: 0, voice: null, lengthScale: 1,
  gen: 0, cache: new Map(), source: null, ctx: null,
};

function sendUi(extra) {
  if (P.tabId == null) return;
  browser.tabs.sendMessage(P.tabId, {
    cmd: "piperUi", idx: P.idx, total: P.chunks.length,
    text: P.chunks[P.idx] || "", paused: P.paused, ...extra,
  }).catch(() => {});
}

async function piperStart(tabId, chunks, lang) {
  piperStop(true);
  const s = await browser.storage.local.get(DEFAULTS);
  let id = s.piperVoice;
  if ((lang || "").toLowerCase().startsWith("en") && s.piperVoiceEn) id = s.piperVoiceEn;
  Object.assign(P, {
    active: true, paused: false, tabId, chunks, idx: 0,
    voice: voiceById(id), lengthScale: 1 / (Number(s.rate) || 1), gen: P.gen + 1,
  });
  P.cache.clear();
  if (!P.ctx) P.ctx = new AudioContext();
  if (P.ctx.state === "suspended") await P.ctx.resume();
  playCurrent();
}

function synthChunk(i) {
  if (!P.cache.has(i)) {
    const p = callWorker({ type: "synth", voice: P.voice, text: P.chunks[i], lengthScale: P.lengthScale });
    p.catch(() => {});
    P.cache.set(i, p);
  }
  return P.cache.get(i);
}

async function playCurrent() {
  const gen = P.gen, i = P.idx;
  if (!P.active || gen !== P.gen) return;
  if (i >= P.chunks.length) return piperFinish();

  sendUi({ state: progress ? "download" : "loading", loaded: progress?.loaded, total: progress?.total });
  const job = synthChunk(i);
  for (let k = 1; k <= 2; k++) if (i + k < P.chunks.length) synthChunk(i + k); // vorausberechnen
  for (const key of P.cache.keys()) if (key < i - 1) P.cache.delete(key);

  let res;
  try { res = await job; }
  catch (e) {
    if (gen !== P.gen) return;
    if (e.canceled) { P.cache.delete(i); return playCurrent(); }
    // Ein einzelnes Textstück, das nicht klappt, überspringen statt alles abzubrechen
    console.warn("Vorleser: Textstück übersprungen:", P.chunks[i], e);
    P.failures = (P.failures || 0) + 1;
    if (P.failures <= 3 && P.idx === i) {
      P.cache.delete(i);
      P.idx++;
      return playCurrent();
    }
    sendUi({ state: "error", error: e.message });
    P.active = false;
    scheduleIdle();
    return;
  }
  if (gen !== P.gen || !P.active) return;
  P.failures = 0;

  const pauseSec = 0.25;
  const len = res.audio.length + Math.round(res.sampleRate * pauseSec);
  const buf = P.ctx.createBuffer(1, Math.max(1, len), res.sampleRate);
  if (res.audio.length) buf.copyToChannel(res.audio, 0);
  const src = P.ctx.createBufferSource();
  src.buffer = buf;
  src.connect(P.ctx.destination);
  src.onended = () => {
    if (P.source !== src) return;
    P.source = null;
    P.idx++;
    playCurrent();
  };
  P.source = src;
  src.start();
  sendUi({ state: "playing" });
}

function stopSource() {
  if (P.source) { const s = P.source; P.source = null; try { s.stop(); } catch {} }
}

function piperJump(delta) {
  if (!P.active) return;
  P.idx = Math.max(0, Math.min(P.chunks.length - 1, P.idx + delta));
  P.gen++;
  stopSource();
  if (P.paused) { P.paused = false; P.ctx.resume(); }
  playCurrent();
}

function piperTogglePause() {
  if (!P.active) return;
  P.paused = !P.paused;
  P.paused ? P.ctx.suspend() : P.ctx.resume();
  sendUi({ state: "playing" });
}

function piperStop(silent) {
  const wasActive = P.active;
  P.active = false;
  P.paused = false;
  P.gen++;
  stopSource();
  P.cache.clear();
  if (worker) worker.postMessage({ type: "cancel" });
  if (P.ctx && P.ctx.state === "suspended") P.ctx.resume();
  if (wasActive && !silent) sendUi({ state: "stopped" });
  scheduleIdle();
}

function piperFinish() {
  P.active = false;
  sendUi({ state: "stopped" });
  scheduleIdle();
}

// ================= Nachrichten =================

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg.cmd) {
    case "piperSpeak":
      return piperStart(sender.tab ? sender.tab.id : msg.tabId, msg.chunks, msg.lang)
        .then(() => ({ ok: true }));
    case "control":
      control(msg.tabId ?? (sender.tab && sender.tab.id), msg.action);
      return Promise.resolve({ ok: true });
    case "piperTest": {
      // Probe im Popup: kein Tab, nur Ton.
      return piperStart(null, ["Hallo! So klinge ich. Ich laufe komplett offline auf deinem Rechner."], "de")
        .then(() => ({ ok: true }));
    }
    case "piperState":
      return Promise.resolve({ active: P.active, paused: P.paused, progress });
    case "voicesDownloaded":
      return idbKeys().catch(() => []);
    case "deleteVoices":
      return (async () => {
        piperStop();
        if (worker) { worker.terminate(); worker = null; }
        for (const k of await idbKeys()) await idbDelete(k);
        return { ok: true };
      })();
  }
});
