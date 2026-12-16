// Service Worker: Kontextmenü, Tastenkürzel und Vermittlung der Nachrichten.
// Chrome legt ihn nach kurzer Zeit schlafen. Der Ton läuft deshalb im
// Offscreen-Dokument (offscreen.js), und hier wird kein Zustand gehalten.
import { DEFAULTS, voiceById } from "./voices.js";
import { idbKeys, idbDelete } from "./idb.js";

function warn(e) { console.warn("Vorleser:", e); }

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: "read-selection", title: "Auswahl vorlesen", contexts: ["selection"] });
  chrome.contextMenus.create({ id: "read-page", title: "Seite vorlesen", contexts: ["page"] });
  chrome.contextMenus.create({ id: "stop", title: "Vorlesen stoppen", contexts: ["page", "selection"] });
});

// ================= Offscreen-Dokument =================

let creating = null;

async function hasOffscreen() {
  return (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length > 0;
}

async function ensureOffscreen() {
  if (creating) return creating;
  creating = (async () => {
    if (await hasOffscreen()) return;
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      // WORKERS hält das Dokument auch in Pausen und beim Stimmen-Download am Leben.
      reasons: ["AUDIO_PLAYBACK", "WORKERS"],
      justification: "Berechnet die KI-Stimme und spielt den vorgelesenen Text ab.",
    });
  })().finally(() => { creating = null; });
  return creating;
}

const toOffscreen = (msg) => chrome.runtime.sendMessage({ ...msg, target: "offscreen" });

async function speak(tabId, chunks, lang) {
  const s = await chrome.storage.local.get(DEFAULTS);
  let id = s.piperVoice;
  if ((lang || "").toLowerCase().startsWith("en") && s.piperVoiceEn) id = s.piperVoiceEn;
  await ensureOffscreen();
  return toOffscreen({ cmd: "start", tabId, chunks, voice: voiceById(id), rate: Number(s.rate) || 1 });
}

// ================= Steuerung =================

async function sendToTab(tabId, msg) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  return chrome.tabs.sendMessage(tabId, msg);
}

// Liest die KI-Stimme gerade vor, geht der Befehl an sie, sonst an den Tab (System-Stimme).
async function control(tabId, action) {
  if (await hasOffscreen()) {
    const r = await toOffscreen({ cmd: "control", action });
    if (r && r.handled) return;
  }
  if (tabId != null) await sendToTab(tabId, { cmd: action });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || tab.id == null) return;
  if (info.menuItemId === "read-selection") {
    sendToTab(tab.id, { cmd: "speak", mode: "selection", fallbackText: info.selectionText || "" }).catch(warn);
  } else if (info.menuItemId === "read-page") {
    sendToTab(tab.id, { cmd: "speak", mode: "page" }).catch(warn);
  } else if (info.menuItemId === "stop") {
    control(tab.id, "stop").catch(warn);
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  if (command === "read") sendToTab(tab.id, { cmd: "speak", mode: "auto" }).catch(warn);
  else if (command === "toggle-pause") control(tab.id, "togglePause").catch(warn);
  else if (command === "stop") control(tab.id, "stop").catch(warn);
});

// ================= Nachrichten =================

async function handle(msg, sender) {
  switch (msg.cmd) {
    case "piperSpeak":
      return speak(sender.tab ? sender.tab.id : null, msg.chunks, msg.lang);
    case "piperTest":
      return speak(null, ["Hallo! So klinge ich. Ich laufe komplett offline auf deinem Rechner."], "de");
    case "control":
      await control(msg.tabId ?? (sender.tab && sender.tab.id), msg.action);
      return { ok: true };
    case "stopPiper":
      if (await hasOffscreen()) await toOffscreen({ cmd: "control", action: "stop" });
      return { ok: true };
    case "ui":   // Anzeige aus dem Offscreen-Dokument an die Steuerleiste im Tab
      await chrome.tabs.sendMessage(msg.tabId, msg.ui).catch(() => {});
      return { ok: true };
    case "piperState":
      return (await hasOffscreen()) ? toOffscreen({ cmd: "state" }) : { active: false, paused: false, progress: null };
    case "voicesDownloaded":
      return idbKeys().catch(() => []);
    case "deleteVoices":
      if (await hasOffscreen()) await toOffscreen({ cmd: "shutdown" });
      for (const k of await idbKeys()) await idbDelete(k);
      return { ok: true };
  }
}

const COMMANDS = ["piperSpeak", "piperTest", "control", "stopPiper", "ui", "piperState", "voicesDownloaded", "deleteVoices"];

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target === "offscreen" || !COMMANDS.includes(msg.cmd)) return false;
  handle(msg, sender).then(sendResponse, (e) => {
    warn(e);
    sendResponse({ ok: false, error: String((e && e.message) || e) });
  });
  return true; // Antwort folgt später
});
