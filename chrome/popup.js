import { VOICES, DEFAULTS } from "./voices.js";

const $ = (id) => document.getElementById(id);

function setStatus(text, ok) {
  $("status").textContent = text || "";
  $("status").style.color = ok ? "var(--muted)" : "";
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToPage(msg) {
  setStatus("");
  try {
    const tab = await activeTab();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    const res = await chrome.tabs.sendMessage(tab.id, msg);
    if (res && res.ok === false) setStatus(res.error);
    return res;
  } catch (e) {
    setStatus("Auf dieser Seite kann nicht vorgelesen werden (z. B. Chrome-interne Seiten oder der Web Store).");
    console.warn(e);
  }
}

async function control(action) {
  const tab = await activeTab();
  chrome.runtime.sendMessage({ cmd: "control", action, tabId: tab && tab.id });
}

// ---------- Buttons ----------
$("readSelection").onclick = () => sendToPage({ cmd: "speak", mode: "selection" });
$("readPage").onclick = () => sendToPage({ cmd: "speak", mode: "page" });
$("pause").onclick = () => control("togglePause");
$("prev").onclick = () => control("prev");
$("next").onclick = () => control("next");
$("stop").onclick = () => control("stop");
$("readCustom").onclick = () => {
  const text = $("customText").value.trim();
  if (!text) return setStatus("Bitte zuerst Text eingeben.");
  sendToPage({ cmd: "speak", mode: "text", text });
};

// ---------- Stimmenlisten ----------
async function fillPiperVoices(selected, selectedEn) {
  const downloaded = new Set(await chrome.runtime.sendMessage({ cmd: "voicesDownloaded" }).catch(() => []));
  const label = (v) => `${v.name} – ${downloaded.has(v.id) ? "✓ geladen" : v.mb + " MB"}`;
  const sel = $("piperVoice"), selEn = $("piperVoiceEn");
  sel.innerHTML = ""; selEn.innerHTML = "";
  for (const v of VOICES) sel.add(new Option(label(v), v.id));
  selEn.add(new Option("Gleiche Stimme wie oben", ""));
  for (const v of VOICES.filter((x) => x.lang === "en")) selEn.add(new Option(label(v), v.id));
  sel.value = selected;
  selEn.value = selectedEn;
}

function fillSystemVoices(selectedURI) {
  const voices = speechSynthesis.getVoices();
  const sel = $("voice");
  sel.innerHTML = "";
  sel.add(new Option("Automatisch (Sprache der Seite)", ""));
  const sorted = [...voices].sort((a, b) => {
    const ad = a.lang.startsWith("de") ? 0 : 1, bd = b.lang.startsWith("de") ? 0 : 1;
    return ad - bd || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name);
  });
  for (const v of sorted) sel.add(new Option(`${v.name} (${v.lang})${v.localService ? "" : " – online"}`, v.voiceURI));
  sel.value = selectedURI;
  if (sel.value !== selectedURI) sel.value = "";
}

// ---------- Einstellungen ----------
function showValues() {
  $("rateVal").textContent = Number($("rate").value).toFixed(1) + "×";
  $("pitchVal").textContent = Number($("pitch").value).toFixed(1);
  const piper = $("engine").value === "piper";
  $("piperSettings").hidden = !piper;
  $("systemSettings").hidden = piper;
}

function save() {
  showValues();
  chrome.storage.local.set({
    engine: $("engine").value,
    piperVoice: $("piperVoice").value,
    piperVoiceEn: $("piperVoiceEn").value,
    rate: Number($("rate").value),
    pitch: Number($("pitch").value),
    voiceURI: $("voice").value,
    showBar: $("showBar").checked,
  });
}

(async () => {
  const s = await chrome.storage.local.get(DEFAULTS);
  $("engine").value = s.engine;
  $("rate").value = s.rate;
  $("pitch").value = s.pitch;
  $("showBar").checked = s.showBar;
  showValues();
  await fillPiperVoices(s.piperVoice, s.piperVoiceEn);
  fillSystemVoices(s.voiceURI);
  speechSynthesis.addEventListener("voiceschanged", () => fillSystemVoices($("voice").value || s.voiceURI));
  const st = await chrome.runtime.sendMessage({ cmd: "piperState" }).catch(() => null);
  if (st && st.progress) showProgress(st.progress);
})();

for (const id of ["engine", "piperVoice", "piperVoiceEn", "rate", "pitch", "voice", "showBar"]) {
  $(id).addEventListener("input", save);
  $(id).addEventListener("change", save);
}

// ---------- Download-Fortschritt ----------
function showProgress(p) {
  if (p.done) {
    $("progress").hidden = true;
    chrome.storage.local.get(DEFAULTS).then((s) => fillPiperVoices(s.piperVoice, s.piperVoiceEn));
    return;
  }
  const pct = p.total ? Math.min(100, Math.round((p.loaded / p.total) * 100)) : 0;
  $("progress").hidden = false;
  $("progressFill").style.width = pct + "%";
  $("progressText").textContent = `Stimme wird heruntergeladen … ${pct} % (nur beim ersten Mal)`;
}
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.cmd === "progress") showProgress(msg);
});

// ---------- Test ----------
$("test").onclick = async () => {
  setStatus("");
  if ($("engine").value === "piper") {
    save();
    setStatus("Einen Moment …", true);
    try {
      const r = await chrome.runtime.sendMessage({ cmd: "piperTest" });
      setStatus(r && r.ok === false ? r.error : "");
    } catch (e) { setStatus(String(e.message || e)); }
    return;
  }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance("Hallo! So klinge ich mit diesen Einstellungen.");
  const v = speechSynthesis.getVoices().find((x) => x.voiceURI === $("voice").value);
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "de-DE";
  u.rate = Number($("rate").value);
  u.pitch = Number($("pitch").value);
  speechSynthesis.speak(u);
};

for (const v of VOICES) {
  const li = document.createElement("li");
  li.textContent = `${v.name.split(" (")[0]}: ${v.credit}`;
  $("voiceCredits").appendChild(li);
}

$("deleteVoices").onclick = async (e) => {
  e.preventDefault();
  await chrome.runtime.sendMessage({ cmd: "deleteVoices" });
  const s = await chrome.storage.local.get(DEFAULTS);
  await fillPiperVoices(s.piperVoice, s.piperVoiceEn);
  setStatus("Heruntergeladene Stimmen wurden gelöscht.", true);
};
