# Vorleser – KI-Stimme offline (Firefox und Chrome)

Vorleser liest Texte im Browser vor – mit einer **natürlich klingenden KI-Stimme**, die **komplett offline** auf deinem Rechner läuft. Mit der KI-Stimme verlässt der vorgelesene Text nie deinen Computer.

![Steuerleiste beim Vorlesen](docs/1-steuerleiste.png)

## Funktionen

- Text markieren → Rechtsklick → **„Auswahl vorlesen“**
- Ganze Seite: Rechtsklick → **„Seite vorlesen“** (der Hauptartikel wird erkannt)
- Eigenen Text im Add-on-Fenster einfügen und vorlesen lassen
- Tastenkürzel: `Alt+Shift+L` vorlesen · `Alt+Shift+P` Pause · `Alt+Shift+S` Stopp
- Steuerleiste auf der Seite mit aktuellem Satz, Zurück, Pause, Weiter, Stopp
- Tempo einstellbar, alternativ die eingebaute Stimme des Browsers

![Einstellungen](docs/2-einstellungen.png)

## Installation

### Firefox

- **Über Mozilla:** [Vorleser – KI-Stimme offline](https://addons.mozilla.org/de/firefox/addon/vorleser-ki-stimme-offline/) auf addons.mozilla.org.
- **Zum Ausprobieren aus diesem Repository:** In Firefox `about:debugging#/runtime/this-firefox` öffnen → „Temporäres Add-on laden …“ → `addon/manifest.json` auswählen.

### Chrome (ab Version 116)

1. Dieses Repository herunterladen (**Code → Download ZIP**) und entpacken.
2. `chrome://extensions` öffnen und den **Entwicklermodus** einschalten.
3. **„Entpackte Erweiterung laden“** → den Ordner `chrome` auswählen. Der Ordner muss danach an seinem Platz bleiben.

Unter „Browser-Stimme“ kann Chrome auch Online-Stimmen anbieten, die den Text an den Anbieter (z. B. Google) schicken. Sie sind mit „online“ gekennzeichnet und werden nie automatisch gewählt.

### Stimmen-Download

Beim ersten Vorlesen wird die gewählte Stimme einmalig von [huggingface.co/rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) heruntergeladen (ca. 63 MB) und lokal gespeichert.

## Stimmen

| Stimme | Sprache | Herkunft / Lizenz |
|---|---|---|
| Thorsten (männlich) | Deutsch | Thorsten Müller ([Thorsten-Voice](https://github.com/thorstenMueller/Thorsten-Voice)), Daten CC0 |
| Kerstin (weiblich) | Deutsch | Kerstin-Datensatz (rhasspy), Daten CC0; Basismodell „Ryan“ CC BY-NC-SA 4.0 |
| LJ (weiblich) | Englisch | [LJ Speech Dataset](https://keithito.com/LJ-Speech-Dataset/), gemeinfrei |

## Wie es funktioniert

1. Text → Lautschrift mit **piper-phonemize / eSpeak NG** (WebAssembly)
2. Lautschrift → Audio mit dem **Piper**-Stimmenmodell (VITS, ONNX) über **ONNX Runtime Web** in einem eigenen Worker
3. Wiedergabe über die Web-Audio-API im Hintergrund; die nächsten Sätze werden schon vorausberechnet

```
addon/
  manifest.json      Add-on-Beschreibung (Manifest V2)
  background.js      Kontextmenü, Tastenkürzel, Wiedergabe der KI-Stimme
  tts-worker.js      Sprachsynthese (Phonemizer + ONNX) im Worker
  content.js         Texterkennung auf der Seite, Steuerleiste, Firefox-Stimme
  popup.*            Einstellungsfenster
  voices.js          Liste der Stimmen
  idb.js             Speicher für heruntergeladene Stimmen (IndexedDB)
  lib/               Bibliotheken von Drittanbietern (siehe unten)
chrome/              Chrome-Version (Manifest V3), gleicher Aufbau, zusätzlich:
  background.js      Service Worker: Kontextmenü, Tastenkürzel, Nachrichten
  offscreen.*        unsichtbares Dokument für KI-Stimme und Wiedergabe
build/
  build-libs.cjs     erzeugt addon/lib aus den npm-Paketen
  package.cjs        packt addon/ als vorleser.xpi
  package-chrome.cjs gleicht gemeinsame Dateien ab und packt chrome/ als vorleser-chrome.zip
```

## Selbst bauen

Die Dateien in `addon/lib/` sind bereits enthalten. Um sie aus den Original-Paketen neu zu erzeugen:

```bash
npm install
npm run build:libs   # kopiert ONNX Runtime + piper-phonemize, kürzt eSpeak-Daten auf de/en
npm run package      # erzeugt vorleser.xpi
npm run package:chrome  # erzeugt vorleser-chrome.zip
```

`build-libs.cjs` übernimmt alle Dateien unverändert, nur `piper_phonemize.data` wird auf die deutschen und englischen Wörterbücher gekürzt (die Lautschrift bleibt identisch) und `piper_phonemize.mjs` erhält eine `export default`-Zeile, damit es als ES-Modul geladen werden kann.

## Neue Version veröffentlichen

Das gilt für Firefox; die Chrome-Version wird nicht automatisch eingereicht. Neue Firefox-Versionen werden automatisch bei addons.mozilla.org eingereicht (GitHub Actions, [`.github/workflows/amo-submit.yml`](.github/workflows/amo-submit.yml)):

1. In `addon/manifest.json` die `version` erhöhen (z. B. `2.2.2`) und die Änderung auf GitHub hochladen.
2. Auf GitHub ein **Release** erstellen: Tag `v` + Versionsnummer (z. B. `v2.2.2`). Der Release-Text wird als Versionshinweis bei Mozilla übernommen.
3. GitHub reicht das Add-on samt Quelltext ein. Mozilla prüft die Version und schickt eine E-Mail, sobald sie freigegeben ist.

Einmalig nötig sind zwei Repository-Secrets (Settings → Secrets and variables → Actions) mit den Werten von [addons.mozilla.org/developers/addon/api/key/](https://addons.mozilla.org/developers/addon/api/key/): `AMO_JWT_ISSUER` (JWT-Aussteller) und `AMO_JWT_SECRET` (JWT-Geheimnis).

Hinweis: Eine neue Einreichung ersetzt eine Version, die noch auf die Prüfung wartet.

## Lizenz und Danksagungen

Vorleser ist freie Software unter der **GNU General Public License v3.0** (siehe [LICENSE](LICENSE)).

Verwendete Projekte:

- [Piper](https://github.com/rhasspy/piper) (Rhasspy / Michael Hansen) – MIT
- [eSpeak NG](https://github.com/espeak-ng/espeak-ng) – GPL v3
- [piper-wasm](https://github.com/diffusion-studio/piper-wasm) (Diffusion Studio) – MIT
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (Microsoft) – MIT
- Stimmen: siehe Tabelle oben – vielen Dank an alle, die ihre Stimmen frei zur Verfügung gestellt haben.
