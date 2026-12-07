// Sprache (1.3) im Hauptprozess: bestimmt sie für die ganze Sitzung und gibt sie dem Fenster mit (preload →
// window.formwerkSprache, src/sprache/sprache.ts). Reihenfolge: FORMWERK_SPRACHE (Tests, Bildschirmfotos) → Wahl in
// den Einstellungen (userData/sprache.json: { "wahl": "system" | "de" | "en" }) → Systemsprache. Jede Systemsprache
// außer Deutsch ergibt Englisch; im Testmodus (E2E) gilt ohne Angabe Deutsch. Ein Wechsel wirkt nach dem Neustart.
// tr() übersetzt Texte des Hauptprozesses (Dialoge, Updater, Plugin-Regal) aus sprache-en.json – Schlüssel ist der
// deutsche Text, Vorlagen mit {0}, {1} … wie im Fenster.

const fs = require("node:fs");
const path = require("node:path");
const EN = require("./sprache-en.json");

const WAHLEN = ["system", "de", "en"];
const spracheAus = (s) => (s === "de" || s === "en" ? s : null);
const systemSprache = (locale) => (/^de([-_]|$)/i.test(String(locale ?? "").trim()) ? "de" : "en");

let aktiv = null;
let datei = null; // userData/sprache.json, sobald bekannt
let startWahl = null; // die Wahl beim Start – weicht die gespeicherte davon ab, braucht es einen Neustart

function systemLocale() {
  // Vor „ready“ kennt Electron app.getLocale() noch nicht: ICU der Laufzeit (LANG unter Linux, Benutzersprache unter
  // Windows), dazu die üblichen Umgebungsvariablen
  const env = process.env;
  const roh = env.LC_ALL || env.LC_MESSAGES || env.LANGUAGE?.split(":")[0] || env.LANG;
  if (roh && roh !== "C" && roh !== "POSIX") return roh;
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return "";
  }
}

function wahlLesen() {
  if (!datei) return "system";
  try {
    const w = JSON.parse(fs.readFileSync(datei, "utf8"))?.wahl;
    return WAHLEN.includes(w) ? w : "system";
  } catch {
    return "system";
  }
}

// Einmal beim Start (main.cjs, nach setPath für userData)
function spracheBestimmen({ userData, test = false, electron = Boolean(process.versions.electron), locale } = {}) {
  if (userData) datei = path.join(userData, "sprache.json");
  const env = spracheAus(process.env.FORMWERK_SPRACHE);
  const wahl = wahlLesen();
  startWahl = wahl;
  // Ohne Electron (Tests der Hauptprozess-Module mit node) und im Testmodus gilt ohne Angabe Deutsch
  aktiv = env ?? (wahl !== "system" ? wahl : test || !electron ? "de" : systemSprache(locale ?? systemLocale()));
  return aktiv;
}

// Vor spracheBestimmen (Module, die main.cjs früh lädt): vorläufig, ohne sich festzulegen – die Wahl in sprache.json
// kennt erst spracheBestimmen({ userData }). Texte darum erst bei Gebrauch bilden, nicht beim Laden eines Moduls.
const vorlaeufig = () => spracheAus(process.env.FORMWERK_SPRACHE) ?? (process.versions.electron ? systemSprache(systemLocale()) : "de");
const sprache = () => aktiv ?? vorlaeufig();

// Wahl speichern (gilt ab dem nächsten Start); liefert den Stand für die Einstellungen
function wahlSetzen(wahl) {
  if (!WAHLEN.includes(wahl)) throw new Error(`Unbekannte Sprachwahl: ${wahl}`);
  if (!datei) throw new Error("Sprache: Nutzerordner unbekannt");
  fs.writeFileSync(datei, JSON.stringify({ wahl }) + "\n");
  return stand();
}
// geaendert: die gespeicherte Wahl ist eine andere als beim Start (dann gilt sie erst nach einem Neustart)
const stand = () => {
  const wahl = wahlLesen();
  return { wahl, aktiv: sprache(), system: systemSprache(systemLocale()), geaendert: startWahl !== null && wahl !== startWahl };
};

const schluessel = (teile) => teile.reduce((s, t, i) => (i ? `${s}{${i - 1}}${t}` : t), "");
function tr(a, ...werte) {
  const de = sprache() === "de";
  if (typeof a === "string") return de || !Object.hasOwn(EN, a) ? a : EN[a];
  if (!de) {
    const k = schluessel(a);
    if (Object.hasOwn(EN, k)) return EN[k].replace(/\{(\d+)\}/g, (ganz, i) => (Number(i) < werte.length ? String(werte[Number(i)]) : ganz));
  }
  return a.reduce((s, t, i) => (i ? s + String(werte[i - 1]) + t : t), "");
}

module.exports = { tr, sprache, spracheBestimmen, wahlSetzen, stand, systemSprache, WAHLEN };
