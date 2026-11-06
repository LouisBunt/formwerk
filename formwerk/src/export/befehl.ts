// Export-Dialog (F0-3, F13 D4): Datei → Exportieren bzw. Strg+E. Eine Frage mit Gruppen wie in Blenders
// Export-Seitenleiste: Format (f, Ausklappliste aller Formate) · Was (w: Auswahl / alles Sichtbare / alles) · Einheit
// (e, nur wo die Datei keine feste Einheit hat) · Flach legen (l, an/aus, nur 3MF/STL/OBJ/PLY/AMF) · Feinheit (n:
// normal / fein / sehr fein, nur Netzformate) · Dateien (j: eine gemeinsame / je Objekt eine).
// Enter exportiert und öffnet den Speichern-Dialog; bei „je Objekt“ landen die weiteren Dateien neben der ersten.
// Die letzte Wahl merkt sich der Dialog je Format (Einheit, Flach legen, Feinheit, Dateien) und das zuletzt benutzte
// Format –
// im localStorage der App (eine Bequemlichkeit: fehlt er, gelten die Vorgaben). Der Umfang richtet sich jedes Mal nach
// der Auswahl (gewählt → Auswahl, sonst alles Sichtbare), damit kein alter „alles“-Export überrascht.

import { zustand } from "../app/zustand.ts";
import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { type EinheitObjekt, exportEinheiten } from "../daten/exporteinheiten.ts";
import { exportErstellen, type ExportErgebnis, exportMeldung } from "../werkzeuge/export.ts";
import { eindeutigeNamen, EINHEIT_NAMEN, EINHEITEN, EXPORT_FORMATE, type ExportEinheit, type ExportFormat, type Feinheit, FEINHEIT_HINWEIS, FEINHEIT_NAMEN, FEINHEITEN, formatInfo, istEinheit, istExportFormat, istFeinheit } from "./formate.ts";
import type { ExportUmfang } from "./skizze-export.ts";

export interface FormatWahl {
  einheit: ExportEinheit;
  flach: boolean; // Flach legen (Vorgabe aus)
  feinheit: Feinheit; // Vorgabe fein
  jeObjekt: boolean;
}
interface Gemerkt {
  format: ExportFormat;
  je: Partial<Record<ExportFormat, FormatWahl>>;
}

const SCHLUESSEL = "formwerk.export.wahl";
const speicher = (): Storage | undefined => (typeof window === "undefined" ? undefined : window.localStorage); // Node-Tests: keiner
export const VORGABE_WAHL: Readonly<FormatWahl> = Object.freeze({ einheit: "mm", flach: false, feinheit: "fein", jeObjekt: false });
let gemerkt: Gemerkt | null = null;

function lesen(): Gemerkt {
  if (gemerkt) return gemerkt;
  gemerkt = { format: "3mf", je: {} };
  try {
    const roh = JSON.parse(speicher()?.getItem(SCHLUESSEL) ?? "null") as unknown;
    if (roh && typeof roh === "object") {
      const r = roh as { format?: unknown; je?: Record<string, unknown> };
      if (istExportFormat(r.format)) gemerkt.format = r.format;
      for (const [f, w] of Object.entries(r.je ?? {})) {
        if (!istExportFormat(f) || !w || typeof w !== "object") continue;
        const x = w as Record<string, unknown>;
        gemerkt.je[f] = { einheit: istEinheit(x.einheit) ? x.einheit : "mm", flach: x.flach === true, feinheit: istFeinheit(x.feinheit) ? x.feinheit : VORGABE_WAHL.feinheit, jeObjekt: x.jeObjekt === true };
      }
    }
  } catch {
    /* kein oder kaputter Speicher – Vorgaben */
  }
  return gemerkt;
}

/** Zuletzt benutztes Format und dessen Wahl (bzw. die Wahl eines bestimmten Formats). */
export function wahlLesen(format?: ExportFormat): { format: ExportFormat; wahl: FormatWahl } {
  const g = lesen();
  const f = format ?? g.format;
  return { format: f, wahl: { ...VORGABE_WAHL, ...g.je[f] } };
}
export function wahlMerken(format: ExportFormat, wahl: FormatWahl) {
  const g = lesen();
  g.format = format;
  g.je[format] = { ...wahl };
  try {
    speicher()?.setItem(SCHLUESSEL, JSON.stringify(g));
  } catch {
    /* Speicher voll oder gesperrt */
  }
}
// Tests: Gedächtnis vergessen (und neu aus dem Speicher lesen)
export function wahlVergessen() {
  gemerkt = null;
}

const teilArt = (art: string | undefined) => art === "koerper" || art === "netz";

// Wie viele Exporteinheiten der Export träfe (für die Hinweiszeile); 0 = nichts
function anzahlEinheiten(umfang: ExportUmfang): number {
  const z = zustand.peek();
  const alle = [...z.szene.objekte.values()];
  const ids = umfang === "auswahl" ? z.auswahl.objekte.filter((id) => teilArt(z.szene.objekte.get(id)?.art)) : umfang === "alle" ? alle.filter((o) => teilArt(o.art)).map((o) => o.id) : null;
  if (ids && !ids.length) return 0;
  try {
    return exportEinheiten(z.szene.objekte as ReadonlyMap<string, EinheitObjekt>, { ids }).einheiten.length;
  } catch {
    return 0;
  }
}

export function exportGruppen(format: ExportFormat, w: FormatWahl, umfang: ExportUmfang, hatAuswahl: boolean): WahlGruppe[] {
  const info = formatInfo(format);
  const g: WahlGruppe[] = [
    { id: "format", name: "Format", taste: "f", kompakt: true, optionen: EXPORT_FORMATE.map((f) => ({ wert: f.id, name: f.name, an: f.id === format, hinweis: f.beschreibung })) },
    {
      id: "umfang",
      name: "Was",
      taste: "w",
      optionen: [
        { wert: "auswahl", name: "Auswahl", an: umfang === "auswahl", gesperrt: !hatAuswahl, hinweis: hatAuswahl ? "nur das Gewählte (bei SVG/DXF: Kurven, eine ebene Fläche oder eine Ebene)" : "nichts ausgewählt" },
        { wert: "sichtbar", name: "alles Sichtbare", an: umfang === "sichtbar", hinweis: info.art === "skizze" ? "alle sichtbaren Kurven" : "alle sichtbaren Teile mit „Im Export“ (Inlays nur gewählt)" },
        { wert: "alle", name: "alles", an: umfang === "alle", hinweis: info.art === "skizze" ? "alle Kurven, auch versteckte" : "alle Körper und Netzkörper, auch versteckte" },
      ],
    },
  ];
  if (info.einheit) g.push({ id: "einheit", name: "Einheit", taste: "e", optionen: EINHEITEN.map((e) => ({ wert: e, name: EINHEIT_NAMEN[e], an: e === w.einheit })) });
  if (info.flach)
    g.push({
      id: "flach",
      name: "Flach legen",
      taste: "l",
      optionen: [
        { wert: "aus", name: "aus", an: !w.flach, hinweis: "Lage wie in der Szene" },
        { wert: "an", name: "an", an: w.flach, hinweis: "je Einheit „oben“ nach oben drehen, auf z = 0 legen und in Reihen bis 300 mm mit 10 mm Abstand um den Ursprung anordnen" },
      ],
    });
  if (info.art === "netz") g.push({ id: "feinheit", name: "Feinheit", taste: "n", optionen: FEINHEITEN.map((f) => ({ wert: f, name: FEINHEIT_NAMEN[f], an: f === w.feinheit, hinweis: FEINHEIT_HINWEIS[f] })) });
  if (info.art !== "skizze")
    g.push({
      id: "dateien",
      name: "Dateien",
      taste: "j",
      optionen: [
        { wert: "eine", name: "eine Datei", an: !w.jeObjekt, hinweis: "alle Teile in einer Datei" },
        { wert: "je", name: "je Objekt eine", an: w.jeObjekt, hinweis: "je Exporteinheit (bzw. Körper) eine Datei, alle in denselben Ordner" },
      ],
    });
  return g;
}

export function exportHinweis(format: ExportFormat, w: FormatWahl, umfang: ExportUmfang): string {
  const info = formatInfo(format);
  if (info.art === "skizze") return `Umriss exportieren als ${info.name} (${EINHEIT_NAMEN[w.einheit]}) – Enter speichert`;
  const n = anzahlEinheiten(umfang);
  const was = n === 0 ? "Nichts" : n === 1 ? "1 Teil" : `${n} Teile`;
  const lage = info.flach && w.flach ? " flach gelegt" : "";
  const fein = info.art === "netz" ? ` (${FEINHEIT_NAMEN[w.feinheit]})` : "";
  const dateien = w.jeObjekt && n > 1 ? `, ${n} Dateien` : "";
  return `${was} exportieren als ${info.name}${fein}${lage}${dateien} – Enter speichert`;
}

// Dateien schreiben: die erste über den Speichern-Dialog, weitere ohne Dialog daneben (Desktop) bzw. als weitere
// Downloads (Browser). Rückgabe: Text für die Meldung, null = abgebrochen.
export async function dateienSpeichern(e: Pick<ExportErgebnis, "dateien">): Promise<string | null> {
  const { plattform } = await import("../plattform.ts");
  const [erste, ...rest] = e.dateien;
  const pfad = await plattform.speichern(erste.name, erste.daten, null);
  if (plattform.istDesktop && !pfad) return null;
  if (!rest.length) return pfad ? `Gespeichert: ${pfad}` : `${erste.name} exportiert`;
  const ordner = pfad ? pfad.slice(0, Math.max(pfad.lastIndexOf("/"), pfad.lastIndexOf("\\")) + 1) : "";
  // Hat Louis die erste Datei im Dialog umbenannt (z. B. auf den Namen eines anderen Teils), darf keine weitere sie
  // überschreiben: ihr gewählter Name gilt als vergeben
  const namen = eindeutigeNamen(rest.map((d) => d.name), [pfad ? pfad.slice(ordner.length) : erste.name]);
  for (const [i, d] of rest.entries()) {
    if (plattform.istDesktop && ordner) await plattform.speichernNeu!(ordner + namen[i], d.daten);
    else await plattform.speichern(namen[i], d.daten, null);
  }
  return ordner ? `${e.dateien.length} Dateien gespeichert in ${ordner}` : `${e.dateien.length} Dateien exportiert`;
}

export async function exportBefehl(kx: Kontext) {
  const z = zustand.peek();
  const hatAuswahl = z.auswahl.objekte.length > 0 || z.auswahl.teile.length > 0;
  let { format, wahl } = wahlLesen();
  let umfang: ExportUmfang = hatAuswahl ? "auswahl" : "sichtbar";
  for (;;) {
    const plan = exportEinheiten(z.szene.objekte as ReadonlyMap<string, EinheitObjekt>, { ids: null });
    const r = await kx.frage({
      hinweis: exportHinweis(format, wahl, umfang),
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      gruppen: exportGruppen(format, wahl, umfang, hatAuswahl),
      info: [{ name: formatInfo(format).name, wert: formatInfo(format).beschreibung }, ...(formatInfo(format).art !== "skizze" && umfang === "sichtbar" ? plan.hinweise.map((wert) => ({ wert })) : [])],
    });
    if (r.art === "wahl") {
      const gruppe = r.gruppe ?? (istExportFormat(r.wert) ? "format" : "");
      if (gruppe === "format" && istExportFormat(r.wert)) ({ format, wahl } = wahlLesen(r.wert));
      else if (gruppe === "umfang" && (r.wert === "auswahl" || r.wert === "sichtbar" || r.wert === "alle")) {
        if (r.wert === "auswahl" && !hatAuswahl) kx.ablehnen("Nichts ausgewählt – erst Teile, Kurven oder eine Fläche wählen");
        else umfang = r.wert;
      } else if (gruppe === "einheit" && istEinheit(r.wert)) wahl = { ...wahl, einheit: r.wert };
      else if (gruppe === "flach") wahl = { ...wahl, flach: r.wert === "an" };
      else if (gruppe === "feinheit" && istFeinheit(r.wert)) wahl = { ...wahl, feinheit: r.wert };
      else if (gruppe === "dateien") wahl = { ...wahl, jeObjekt: r.wert === "je" };
      continue;
    }
    if (r.art !== "fertig") continue;
    let e: ExportErgebnis;
    try {
      e = await exportErstellen(format, null, { flach: wahl.flach, feinheit: wahl.feinheit, umfang, einheit: wahl.einheit, jeObjekt: wahl.jeObjekt, signal: kx.signal, belegen: (h) => kx.belegen(h) });
    } catch (f) {
      // Nichts Passendes (z. B. SVG ohne Kurven, Auswahl ohne Körper): Grund zeigen, Dialog bleibt offen
      if ((f as { code?: string }).code === "ungueltige_eingabe" && !kx.signal.aborted) {
        kx.ablehnen((f as Error).message);
        continue;
      }
      throw f;
    }
    wahlMerken(format, wahl);
    const ort = await dateienSpeichern(e);
    meldung.value = ort ? { text: exportMeldung(e, ort), art: "info" } : { text: "Export abgebrochen", art: "info" };
    return;
  }
}
