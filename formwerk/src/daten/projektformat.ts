// Projektformat-Nummer (0.96): „neue Version liest alte, alte lehnt neue ab – mit klarer Meldung“.
// Gelesen werden Format 2 und 3 (daten/migration.ts hebt 2 auf 3), geschrieben wird nur PROJEKT_VERSION. Trägt eine
// Datei eine höhere Formatnummer, sagt projektPruefen (schema.ts) das ausdrücklich – mit der Formwerk-Version, die
// sie geschrieben hat – statt „beschädigt“. Scheitert eine Datei im gleichen Format an der Prüfung und stammt sie
// aus einer neueren Formwerk-Version, nennt die Meldung das als wahrscheinlichen Grund.
// Versionen wie electron/updater.cjs, dazu Vorabversionen nach semver (1.3.0-rc.1): reine Zahlenversionen zählen beide
// gleich (scripts/updater-test.ts prüft das); Vorabversionen und Build-Angaben kennt nur diese Seite – der Updater
// nimmt nur Zahlenversionen an.

import { tr } from "../sprache/sprache.ts";

const TEIL = /^(0|[1-9]\d{0,5})$/;
// Ein Teil der Vorabversion: Zahl ohne führende Null oder Buchstaben, Ziffern, Bindestrich (semver §9)
const VORAB_TEIL = /^(0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)$/;
const BUILD_TEIL = /^[0-9A-Za-z-]+$/;
export interface Version {
  teile: number[]; // „1.3.0“ → [1, 3, 0]
  vorab: (number | string)[]; // „-rc.1“ → ["rc", 1]; leer: keine Vorabversion
}
// „1.2“, „v0.96“, „1.3.0-rc.1“, „1.2.0+build.5“ (Build-Angaben zählen nicht) – unlesbar → null
export function versionLesen(text: unknown): Version | null {
  if (typeof text !== "string") return null;
  const s = text.trim().replace(/^v/i, "");
  const plus = s.indexOf("+");
  if (plus >= 0 && !s.slice(plus + 1).split(".").every((t) => BUILD_TEIL.test(t))) return null;
  const ohneBuild = plus >= 0 ? s.slice(0, plus) : s;
  const strich = ohneBuild.indexOf("-");
  const zahlen = (strich >= 0 ? ohneBuild.slice(0, strich) : ohneBuild).split(".");
  if (zahlen.length > 4 || !zahlen.every((t) => TEIL.test(t))) return null;
  const vorab = strich >= 0 ? ohneBuild.slice(strich + 1).split(".") : [];
  if (!vorab.every((t) => VORAB_TEIL.test(t) && t !== "")) return null;
  return { teile: zahlen.map(Number), vorab: vorab.map((t) => (/^\d+$/.test(t) ? Number(t) : t)) };
}
// −1, 0, 1; fehlende Teile zählen als 0 (0.95 = 0.95.0). Gleiche Zahlen: eine Vorabversion ist älter als die Version
// selbst (1.2.0-rc.1 < 1.2.0); zwei Vorabversionen Teil für Teil – Zahlen nach Wert, vor Text, Text nach ASCII, die
// kürzere zuerst (semver §11). Unlesbar → null
export function versionVergleichen(a: string, b: string): number | null {
  const x = versionLesen(a), y = versionLesen(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.teile.length, y.teile.length); i++) {
    const d = (x.teile[i] ?? 0) - (y.teile[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (!x.vorab.length || !y.vorab.length) return Math.sign(y.vorab.length - x.vorab.length);
  for (let i = 0; i < Math.max(x.vorab.length, y.vorab.length); i++) {
    const p = x.vorab[i], q = y.vorab[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    if (typeof p === "number" && typeof q === "number") return Math.sign(p - q);
    if (typeof p === "number" || typeof q === "number") return typeof p === "number" ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

const objekt = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
// „Formwerk 0.96“ aus manifest.app → „0.96“ (nur wenn lesbar)
function appVersion(roh: unknown): string | null {
  if (!objekt(roh) || !objekt(roh.manifest) || typeof roh.manifest.app !== "string") return null;
  const m = /^Formwerk (\S{1,24})$/.exec(roh.manifest.app.trim());
  return m && versionLesen(m[1]) ? m[1] : null;
}
const dieseVersion = (v: string) => (versionLesen(v) ? `Formwerk ${v}` : tr("diese Formwerk-Version"));

// Meldung, wenn die Datei ein neueres Projektformat hat als `lesbar`; sonst null
export function formatZuNeuText(roh: unknown, lesbar: number, app: string): string | null {
  if (!objekt(roh) || !objekt(roh.manifest) || roh.manifest.format !== "formwerk-projekt") return null;
  const v = roh.manifest.version;
  if (typeof v !== "number" || !Number.isInteger(v) || v <= lesbar) return null;
  const von = appVersion(roh);
  return (
    tr`Dieses Projekt ist zu neu: Projektformat ${v}${von ? tr` aus Formwerk ${von}` : ""}, ${dieseVersion(app)} liest Projekte bis Format ${lesbar}. ` +
    tr`Bitte Formwerk aktualisieren (Hilfe → Nach Updates suchen) – die Datei bleibt unverändert.\n(manifest.version ${v} > ${lesbar})`
  );
}

// Zusatz zur Meldung „beschädigt oder zu neu“, wenn die Datei aus einer neueren Formwerk-Version stammt; sonst null
export function neuereAppText(roh: unknown, app: string): string | null {
  const von = appVersion(roh);
  if (!von || (versionVergleichen(von, app) ?? 0) <= 0) return null;
  return tr`Die Datei stammt aus Formwerk ${von}, neuer als ${app} – vermutlich nutzt sie etwas, das diese Version noch nicht kennt. Bitte Formwerk aktualisieren.`;
}

// ── Projekt mit Angaben, die diese Version nicht kennt (gleiches Projektformat) ────────────────────────────────────
// Das Format wächst additiv: eine neuere Formwerk-Version schreibt Felder oder Container-Dateien dazu. Diese Version
// liest die Datei trotzdem – nur das Unbekannte nicht, und Speichern schriebe es nicht zurück. neuerHinweis sagt das
// beim Öffnen und vor dem ersten Überschreiben (app/projekt.ts), statt es still zu verwerfen.
//   felder:  vom Schema abgestreifte Felder (schema.ts verworfeneFelder)
//   dateien: Container-Einträge unter Formwerk/, die diese Version nicht schreibt (app/projekt.ts)
// null: nichts Unbekanntes und nicht aus einer neueren Version – ein Projekt dieser Version löst nie etwas aus.
export interface NeuerHinweis {
  von: string | null; // „1.3“: die Datei stammt aus dieser, neueren Formwerk-Version
  unbekannt: string[]; // Felder und Container-Dateien, die beim Speichern verloren gingen
  text: string;
}
export function neuerHinweis(roh: unknown, o: { app: string; felder?: readonly string[]; dateien?: readonly string[]; mehr?: boolean }): NeuerHinweis | null {
  const version = appVersion(roh);
  const von = version && (versionVergleichen(version, o.app) ?? 0) > 0 ? version : null;
  const unbekannt = [...(o.felder ?? []), ...(o.dateien ?? [])];
  if (!von && !unbekannt.length) return null;
  const herkunft = von ? tr`Dieses Projekt stammt aus Formwerk ${von}, neuer als ${dieseVersion(o.app)}` : null;
  const sicher = tr("„Speichern unter …“ lässt das Original unverändert.");
  if (!unbekannt.length) return { von, unbekannt, text: tr`${herkunft}. Beim Speichern über die Datei kann verloren gehen, was diese Version noch nicht kennt. ${sicher}` };
  const kurz = (t: string) => (t.length > 60 ? `${t.slice(0, 59)}…` : t);
  const rest = unbekannt.length - 3;
  const liste = `${unbekannt.slice(0, 3).map(kurz).join(", ")}${rest > 0 ? tr` und ${o.mehr ? "mindestens " : ""}${rest} weitere` : ""}`;
  const eine = unbekannt.length === 1;
  const zahl = eine ? "1 Angabe" : tr`${o.mehr ? "mindestens " : ""}${unbekannt.length} Angaben`;
  const kopf = herkunft ? tr`${herkunft}: ${zahl} darin kennt diese Version nicht (${liste})` : tr`Dieses Projekt enthält ${zahl}, die ${dieseVersion(o.app)} nicht kennt (${liste})`;
  return { von, unbekannt, text: tr`${kopf}. Beim Speichern über die Datei ${eine ? tr("ginge sie") : tr("gingen sie")} verloren. ${sicher}` };
}
