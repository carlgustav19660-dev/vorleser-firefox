// Vorlese-Logik: läuft im Tab, nutzt die eingebaute Sprachausgabe (Web Speech API).
(() => {
  if (window.__vorleserLoaded) return;
  window.__vorleserLoaded = true;

  const synth = window.speechSynthesis;
  let chunks = [];
  let idx = 0;
  let active = false;
  let paused = false;
  let current = null;
  let voice = null;
  let piperMode = false; // true, wenn die KI-Stimme (im Hintergrund) vorliest
  const DEFAULTS = { engine: "piper", rate: 1, pitch: 1, voiceURI: "", showBar: true };
  let settings = { ...DEFAULTS };

  // ---------- Text holen ----------

  function getSelectionText() {
    return (window.getSelection() || "").toString().trim();
  }

  function getPageText() {
    const candidates = ["article", "main", "[role=main]", "#content", ".post", ".article", ".content"];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el && el.innerText && el.innerText.trim().length > 300) return el.innerText;
    }
    return document.body ? document.body.innerText : "";
  }

  // Text in kurze Stücke teilen (lange Texte werden sonst manchmal abgeschnitten).
  function splitText(text, max = 220) {
    const clean = text.replace(/[ \t ]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    const sentences = clean.match(/[^.!?…\n]+[.!?…]*["»«“”')\]]*\s*|\n/g) || [];
    const out = [];
    let buf = "";
    const push = (s) => { s = s.trim(); if (s) out.push(s); };

    for (const raw of sentences) {
      const s = raw === "\n" ? "" : raw;
      if (raw === "\n") { push(buf); buf = ""; continue; }
      if (s.length > max) {
        push(buf); buf = "";
        // sehr lange Sätze an Kommas bzw. Leerzeichen teilen
        let rest = s;
        while (rest.length > max) {
          let cut = rest.lastIndexOf(",", max);
          if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
          if (cut < 1) cut = max;
          push(rest.slice(0, cut + 1));
          rest = rest.slice(cut + 1);
        }
        buf = rest;
      } else if ((buf + s).length > max) {
        push(buf); buf = s;
      } else {
        buf += s;
      }
    }
    push(buf);
    return out;
  }

  // ---------- Stimmen & Einstellungen ----------

  function getVoices() {
    return new Promise((resolve) => {
      const v = synth.getVoices();
      if (v.length) return resolve(v);
      const done = () => resolve(synth.getVoices());
      synth.addEventListener("voiceschanged", done, { once: true });
      setTimeout(done, 1500);
    });
  }

  async function loadSettings() {
    settings = await chrome.storage.local.get(DEFAULTS);
    const voices = await getVoices();
    const local = voices.filter((v) => v.localService);
    const pageLang = (document.documentElement.lang || navigator.language || "de").slice(0, 2).toLowerCase();
    voice =
      voices.find((v) => v.voiceURI === settings.voiceURI) ||
      // Automatisch nur Stimmen vom eigenen Rechner: Chromes "Google"-Stimmen
      // schicken den Text an Google.
      local.find((v) => v.lang.toLowerCase().startsWith(pageLang) && v.default) ||
      local.find((v) => v.lang.toLowerCase().startsWith(pageLang)) ||
      local[0] ||
      null;
  }

  // ---------- Wiedergabe ----------

  function pageLang() {
    return document.documentElement.lang || navigator.language || "de";
  }

  async function start(text) {
    stop();
    await chrome.runtime.sendMessage({ cmd: "stopPiper" }).catch(() => {});
    await loadSettings();

    if (settings.engine === "piper") {
      const parts = splitText(text || "", 160);
      if (!parts.length) return { ok: false, error: "Kein Text zum Vorlesen gefunden." };
      piperMode = true;
      chunks = parts;
      idx = 0;
      if (settings.showBar) { showBar(); setBar({ state: "loading", idx: 0, total: parts.length, text: "" }); }
      const r = await chrome.runtime.sendMessage({ cmd: "piperSpeak", chunks: parts, lang: pageLang() });
      if (r && r.ok === false) { setBar({ state: "error", error: r.error, total: parts.length }); return r; }
      return { ok: true, count: parts.length };
    }

    piperMode = false;
    chunks = splitText(text || "");
    idx = 0;
    if (!chunks.length) return { ok: false, error: "Kein Text zum Vorlesen gefunden." };
    active = true;
    paused = false;
    if (settings.showBar) showBar();
    speakCurrent();
    return { ok: true, count: chunks.length };
  }

  function speakCurrent() {
    if (!active) return;
    if (idx >= chunks.length) return finish();
    const u = new SpeechSynthesisUtterance(chunks[idx]);
    u.rate = Number(settings.rate) || 1;
    u.pitch = Number(settings.pitch) || 1;
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    else u.lang = document.documentElement.lang || "de-DE";
    u.onend = () => {
      if (u !== current) return;
      idx++;
      speakCurrent();
    };
    u.onerror = (e) => {
      if (u !== current || e.error === "interrupted" || e.error === "canceled") return;
      idx++;
      speakCurrent();
    };
    current = u;
    updateBar();
    synth.speak(u);
  }

  function jump(delta) {
    if (!active) return;
    idx = Math.max(0, Math.min(chunks.length - 1, idx + delta));
    current = null;
    synth.cancel();
    paused = false;
    speakCurrent();
  }

  function togglePause() {
    if (!active) return;
    if (paused) { synth.resume(); paused = false; }
    else { synth.pause(); paused = true; }
    updateBar();
  }

  function stop() {
    active = false;
    paused = false;
    current = null;
    synth.cancel();
    hideBar();
  }

  function finish() {
    active = false;
    current = null;
    hideBar();
  }

  // ---------- Steuerleiste auf der Seite ----------

  let host = null, ui = {};

  function showBar() {
    if (host) { host.style.display = ""; return; }
    host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .bar{font:13px/1.35 system-ui,sans-serif;background:#1e293b;color:#f8fafc;border-radius:12px;
             box-shadow:0 6px 24px rgba(0,0,0,.3);padding:10px 12px;width:300px;box-sizing:border-box}
        .top{display:flex;align-items:center;gap:6px}
        .title{font-weight:600;flex:1}
        .prog{opacity:.7;font-variant-numeric:tabular-nums}
        .text{margin:8px 0;max-height:4.1em;overflow:hidden;opacity:.9}
        .btns{display:flex;gap:6px}
        button{all:unset;cursor:pointer;background:#334155;border-radius:8px;padding:6px 0;flex:1;text-align:center;font-size:14px}
        button:hover{background:#475569}
        button.main{background:#2563eb}
        button.main:hover{background:#1d4ed8}
        .bg{height:3px;background:#334155;border-radius:2px;margin-top:8px;overflow:hidden}
        .fill{height:100%;background:#60a5fa;width:0;transition:width .3s}
      </style>
      <div class="bar">
        <div class="top"><span class="title">🔊 Vorleser</span><span class="prog"></span></div>
        <div class="text"></div>
        <div class="btns">
          <button class="prev" title="Zurück">⏮</button>
          <button class="pause main" title="Pause / Fortsetzen">⏸</button>
          <button class="next" title="Weiter">⏭</button>
          <button class="stop" title="Stopp">⏹</button>
        </div>
        <div class="bg"><div class="fill"></div></div>
      </div>`;
    ui.prog = root.querySelector(".prog");
    ui.text = root.querySelector(".text");
    ui.pause = root.querySelector(".pause");
    ui.fill = root.querySelector(".fill");
    const piperCtl = (action) => chrome.runtime.sendMessage({ cmd: "control", action }).catch(() => {});
    root.querySelector(".prev").onclick = () => piperMode ? piperCtl("prev") : jump(-1);
    root.querySelector(".next").onclick = () => piperMode ? piperCtl("next") : jump(1);
    root.querySelector(".stop").onclick = () => { if (piperMode) { piperCtl("stop"); hideBar(); } else stop(); };
    ui.pause.onclick = () => piperMode ? piperCtl("togglePause") : togglePause();
    document.documentElement.appendChild(host);
  }

  // Anzeige für die KI-Stimme (Zustand kommt vom Hintergrund)
  function setBar(s) {
    if (!host) return;
    const total = s.total || 1;
    ui.prog.textContent = `${(s.idx || 0) + 1} / ${total}`;
    ui.fill.style.width = `${(((s.idx || 0) + 1) / total) * 100}%`;
    ui.pause.textContent = s.paused ? "▶" : "⏸";
    if (s.state === "download") {
      const pct = s.total ? Math.min(100, Math.round((s.loaded / s.total) * 100)) : 0;
      ui.text.textContent = `KI-Stimme wird heruntergeladen … ${pct} % (nur beim ersten Mal)`;
      ui.fill.style.width = `${pct}%`;
    } else if (s.state === "loading") {
      ui.text.textContent = s.text ? s.text : "KI-Stimme wird vorbereitet …";
    } else if (s.state === "error") {
      ui.text.textContent = "Fehler: " + s.error;
    } else {
      ui.text.textContent = s.text || "";
    }
  }

  function updateBar() {
    if (!host || !active) return;
    ui.prog.textContent = `${idx + 1} / ${chunks.length}`;
    ui.text.textContent = chunks[idx] || "";
    ui.pause.textContent = paused ? "▶" : "⏸";
    ui.fill.style.width = `${((idx + 1) / chunks.length) * 100}%`;
  }

  function hideBar() {
    if (host) host.style.display = "none";
  }

  // ---------- Nachrichten vom Popup / Hintergrund ----------

  function handle(msg) {
    switch (msg.cmd) {
      case "speak": {
        let text = "";
        if (msg.mode === "text") text = msg.text;
        else if (msg.mode === "selection") text = getSelectionText() || msg.fallbackText || "";
        else if (msg.mode === "page") text = getPageText();
        else text = getSelectionText() || getPageText(); // "auto"
        return start(text);
      }
      case "piperUi":
        if (msg.state === "stopped") { piperMode = false; hideBar(); break; }
        piperMode = true;
        if (settings.showBar) { showBar(); setBar(msg); }
        break;
      case "togglePause": togglePause(); break;
      case "prev": jump(-1); break;
      case "next": jump(1); break;
      case "stop": stop(); break;
    }
    return Promise.resolve({ ok: true, active, paused });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    handle(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true; // Antwort folgt später
  });

  window.addEventListener("pagehide", () => synth.cancel());
})();
