// Liste der KI-Stimmen (Piper, von huggingface.co/rhasspy/piper-voices).
// Nur Stimmen, deren Trainingsdaten frei nutzbar sind (siehe Lizenz-Angaben).
export const PIPER_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main/";

export const VOICES = [
  {
    id: "de_DE-thorsten-medium", name: "Thorsten (männlich) – empfohlen", lang: "de",
    path: "de/de_DE/thorsten/medium/de_DE-thorsten-medium", mb: 63,
    credit: "Thorsten Müller (Thorsten-Voice), Daten: CC0",
  },
  {
    id: "de_DE-kerstin-low", name: "Kerstin (weiblich, einfachere Qualität)", lang: "de",
    path: "de/de_DE/kerstin/low/de_DE-kerstin-low", mb: 63,
    credit: "Kerstin-Datensatz (rhasspy), Daten: CC0; Basismodell „Ryan“: CC BY-NC-SA 4.0",
  },
  {
    id: "en_US-ljspeech-medium", name: "LJ (Englisch, weiblich)", lang: "en",
    path: "en/en_US/ljspeech/medium/en_US-ljspeech-medium", mb: 64,
    credit: "LJ Speech Dataset (Keith Ito, Linda Johnson), gemeinfrei",
  },
];

export const DEFAULTS = {
  engine: "piper",            // "piper" = KI-Stimme, "system" = Firefox-Stimme
  piperVoice: "de_DE-thorsten-medium",
  piperVoiceEn: "",           // eigene Stimme für englische Seiten ("" = gleiche Stimme)
  rate: 1,
  pitch: 1,
  voiceURI: "",
  showBar: true,
};

export function voiceById(id) {
  const v = VOICES.find((x) => x.id === id) || VOICES[0];
  return { ...v, url: PIPER_BASE + v.path };
}
