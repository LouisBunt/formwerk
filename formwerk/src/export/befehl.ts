// Export-Dialog: Datei → Exportieren bzw. Strg+E. Eine Frage mit Gruppen wie in Blenders
// Export-Seitenleiste: Format (f, Ausklappliste aller Formate) · Was (w: Auswahl / alles Sichtbare / alles) · Einheit
// (e, nur wo die Datei keine feste Einheit hat) · Flach legen (l, an/aus, nur 3MF/STL/OBJ/PLY/AMF) · Feinheit (n:
// normal / fein / sehr fein, nur Netzformate) · Dateien (j: eine gemeinsame / je Objekt eine).
// Enter exportiert und öffnet den Speichern-Dialog; bei „je Objekt“ landen die weiteren Dateien neben der ersten.
// Die letzte Wahl merkt sich der Dialog je Format (Einheit, Flach legen, Feinheit, Dateien) und das zuletzt benutzte
// Format –
// im localStorage der App (eine Bequemlichkeit: fehlt er, gelten die Vorgaben). Der Umfang richtet sich jedes Mal nach
// der Auswahl (gewählt → Auswahl, sonst alles Sichtbare), damit kein alter „alles“-Export überrascht.

import { signal } from "@preact/signals";
import { zustand } from "../app/zustand.ts";
import { type Kontext, meldung, type WahlGruppe } from "../befehle/rahmen.ts";
import { type EinheitObjekt, exportEinheiten } from "../daten/exporteinheiten.ts";
import { exportErstellen, type ExportErgebnis, exportMeldung } from "../werkzeuge/export.ts";
import { eindeutigeNamen, EINHEIT_NAMEN, EINHEITEN, EXPORT_FORMATE, type ExportEinheit, type ExportFormat, type Feinheit, feinheitHinweis, FEINHEIT_NAMEN, FEINHEITEN, formatBeschreibung, formatInfo, istEinheit, istExportFormat, istFeinheit } from "./formate.ts";
import type { Szene } from "../szene/szene.ts";
import type { ExportUmfang } from "./skizze-export.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

// Die Werkstatt behält ihr Wort („Netzkörper“), „Geführt“ sagt „Teile“ (befehle/fassung.ts) – der Wächter für die
// Alltagssprache liest diese Konstante nicht
const WERKSTATT_TEXTE = { alle: tr("alle Körper und Netzkörper, auch versteckte") } as const;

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

// Erfolgssignal: die Szene, deren Export zuletzt wirklich geschrieben wurde. Ein Abbruch (Esc, Speichern-Dialog zu) und ein
// Fehler lassen es unberührt – wer wissen will, ob exportiert wurde, schließt es nicht aus dem Ende des Befehls.
export const exportGeschrieben = signal<Szene | null>(null);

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

// `erweitert`: alle Gruppen erst unter „Mehr“ zeigen (Geführt, „Für den Slicer speichern“)
export function exportGruppen(format: ExportFormat, w: FormatWahl, umfang: ExportUmfang, hatAuswahl: boolean, o: { erweitert?: boolean } = {}): WahlGruppe[] {
  const info = formatInfo(format);
  const g: WahlGruppe[] = [
    { id: "format", name: tr("Format"), taste: "f", kompakt: true, optionen: EXPORT_FORMATE.map((f) => ({ wert: f.id, name: f.name, an: f.id === format, hinweis: formatBeschreibung(f) })) },
    {
      id: "umfang",
      name: tr("Was"),
      taste: "w",
      optionen: [
        { wert: "auswahl", name: tr("Auswahl"), an: umfang === "auswahl", gesperrt: !hatAuswahl, hinweis: hatAuswahl ? tr("nur das Gewählte (bei SVG/DXF: Kurven, eine ebene Fläche oder eine Ebene)") : tr("nichts ausgewählt") },
        { wert: "sichtbar", name: tr("alles Sichtbare"), an: umfang === "sichtbar", hinweis: info.art === "skizze" ? tr("alle sichtbaren Kurven") : tr("alle sichtbaren Teile mit „Im Export“ (Inlays nur gewählt)") },
        { wert: "alle", name: tr("alles"), an: umfang === "alle", hinweis: info.art === "skizze" ? tr("alle Kurven, auch versteckte") : inGefuehrt() ? tr("alle Teile, auch versteckte") : WERKSTATT_TEXTE.alle },
      ],
    },
  ];
  if (info.einheit) g.push({ id: "einheit", name: tr("Einheit"), taste: "e", optionen: EINHEITEN.map((e) => ({ wert: e, name: EINHEIT_NAMEN[e], an: e === w.einheit })) });
  if (info.flach)
    g.push({
      id: "flach",
      name: tr("Flach legen"),
      taste: "l",
      optionen: [
        { wert: "aus", name: tr("aus"), an: !w.flach, hinweis: tr("Lage wie in der Szene") },
        { wert: "an", name: tr("an"), an: w.flach, hinweis: tr("je Einheit „oben“ nach oben drehen, auf z = 0 legen und in Reihen bis 300 mm mit 10 mm Abstand um den Ursprung anordnen") },
      ],
    });
  if (info.art === "netz") g.push({ id: "feinheit", name: tr("Feinheit"), taste: "n", optionen: FEINHEITEN.map((f) => ({ wert: f, name: FEINHEIT_NAMEN[f], an: f === w.feinheit, hinweis: feinheitHinweis(f) })) });
  if (info.art !== "skizze")
    g.push({
      id: "dateien",
      name: tr("Dateien"),
      taste: "j",
      optionen: [
        { wert: "eine", name: tr("eine Datei"), an: !w.jeObjekt, hinweis: tr("alle Teile in einer Datei") },
        { wert: "je", name: tr("je Objekt eine"), an: w.jeObjekt, hinweis: tr("je Exporteinheit (bzw. Körper) eine Datei, alle in denselben Ordner") },
      ],
    });
  if (o.erweitert) for (const x of g) x.erweitert = true;
  return g;
}

const SLICER_OKTEXT = tr("Für den Slicer speichern");
// Befehlskarte „Für den Slicer speichern“: sagt, wie viele Teile als 3MF gehen
export function slicerHinweis(umfang: ExportUmfang): string {
  const n = anzahlEinheiten(umfang);
  if (n === 0) return tr("Nichts zu speichern – erst ein Teil bauen");
  if (n === 1) return tr("Dein Teil als 3MF-Datei für den Slicer speichern");
  return tr`Deine ${n} Teile als 3MF-Datei für den Slicer speichern`;
}

export function exportHinweis(format: ExportFormat, w: FormatWahl, umfang: ExportUmfang): string {
  const info = formatInfo(format);
  if (info.art === "skizze") return tr`Umriss exportieren als ${info.name} (${EINHEIT_NAMEN[w.einheit]}) – Enter speichert`;
  const n = anzahlEinheiten(umfang);
  const was = n === 0 ? tr("Nichts") : n === 1 ? tr("1 Teil") : tr`${n} Teile`;
  const lage = info.flach && w.flach ? tr(" flach gelegt") : "";
  const fein = info.art === "netz" ? ` (${FEINHEIT_NAMEN[w.feinheit]})` : "";
  const dateien = w.jeObjekt && n > 1 ? tr`, ${n} Dateien` : "";
  return tr`${was} exportieren als ${info.name}${fein}${lage}${dateien} – Enter speichert`;
}

// Dateien schreiben: die erste über den Speichern-Dialog, weitere ohne Dialog daneben (Desktop) bzw. als weitere
// Downloads (Browser). Rückgabe: Text für die Meldung, null = abgebrochen.
export async function dateienSpeichern(e: Pick<ExportErgebnis, "dateien">): Promise<string | null> {
  const { plattform } = await import("../plattform.ts");
  const [erste, ...rest] = e.dateien;
  const pfad = await plattform.speichern(erste.name, erste.daten, null);
  if (plattform.istDesktop && !pfad) return null;
  if (!rest.length) return pfad ? tr`Gespeichert: ${pfad}` : tr`${erste.name} exportiert`;
  const ordner = pfad ? pfad.slice(0, Math.max(pfad.lastIndexOf("/"), pfad.lastIndexOf("\\")) + 1) : "";
  // Hat der Nutzer die erste Datei im Dialog umbenannt (z. B. auf den Namen eines anderen Teils), darf keine weitere sie
  // überschreiben: ihr gewählter Name gilt als vergeben
  const namen = eindeutigeNamen(rest.map((d) => d.name), [pfad ? pfad.slice(ordner.length) : erste.name]);
  for (const [i, d] of rest.entries()) {
    if (plattform.istDesktop && ordner) await plattform.speichernNeu!(ordner + namen[i], d.daten);
    else await plattform.speichern(namen[i], d.daten, null);
  }
  return ordner ? tr`${e.dateien.length} Dateien gespeichert in ${ordner}` : tr`${e.dateien.length} Dateien exportiert`;
}

export async function exportBefehl(kx: Kontext) {
  const z = zustand.peek();
  const hatAuswahl = z.auswahl.objekte.length > 0 || z.auswahl.teile.length > 0;
  // „Für den Slicer speichern“ (Geführt): fest 3MF, je Objekt eine Datei aus, alles Sichtbare – auch bei Auswahl
  const slicer = (kx.parameter as { slicer?: unknown } | undefined)?.slicer === true;
  let { format, wahl } = slicer ? { format: "3mf" as ExportFormat, wahl: { ...wahlLesen("3mf").wahl, jeObjekt: false } } : wahlLesen();
  const startWahl = JSON.stringify(wahl);
  let umfang: ExportUmfang = slicer ? "sichtbar" : hatAuswahl ? "auswahl" : "sichtbar";
  for (;;) {
    const plan = exportEinheiten(z.szene.objekte as ReadonlyMap<string, EinheitObjekt>, { ids: null });
    // Im Slicer-Modus gilt die Karte nur, solange das Format 3MF bleibt; unter „Mehr“ auf ein anderes gewechselt → normaler Hinweis
    const alsSlicer = slicer && format === "3mf";
    const r = await kx.frage({
      hinweis: alsSlicer ? slicerHinweis(umfang) : exportHinweis(format, wahl, umfang),
      ...(alsSlicer && { okText: SLICER_OKTEXT }),
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      gruppen: exportGruppen(format, wahl, umfang, hatAuswahl, slicer ? { erweitert: true } : {}),
      info: [{ name: formatInfo(format).name, wert: formatBeschreibung(formatInfo(format)) }, ...(formatInfo(format).art !== "skizze" && umfang === "sichtbar" ? plan.hinweise.map((wert) => ({ wert })) : [])],
    });
    if (r.art === "wahl") {
      const gruppe = r.gruppe ?? (istExportFormat(r.wert) ? "format" : "");
      if (gruppe === "format" && istExportFormat(r.wert)) ({ format, wahl } = wahlLesen(r.wert));
      else if (gruppe === "umfang" && (r.wert === "auswahl" || r.wert === "sichtbar" || r.wert === "alle")) {
        if (r.wert === "auswahl" && !hatAuswahl) kx.ablehnen(tr("Nichts ausgewählt – erst Teile, Kurven oder eine Fläche wählen"));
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
    // Im Slicer-Modus nur merken, wenn der Nutzer unter „Mehr“ etwas geändert hat – sonst überschreibt 3MF das Format der Werkstatt
    const unveraendert = slicer && format === "3mf" && umfang === "sichtbar" && JSON.stringify(wahl) === startWahl;
    if (!unveraendert) wahlMerken(format, wahl);
    const ort = await dateienSpeichern(e);
    if (ort) exportGeschrieben.value = z.szene;
    meldung.value = ort ? { text: exportMeldung(e, ort), art: "info" } : { text: tr("Nichts gespeichert – dein Teil ist unverändert."), art: "info" };
    return;
  }
}
