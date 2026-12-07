// Gemeinsame Bausteine des Imports (aus werkzeuge/datei.ts herausgezogen, erweitert für den Import aller Formate): Namen,
// Kopfprüfungen der Kern-Formate, Szenen-Hülle (Körper UND Netzkörper), Ablage, Einpassen nach dem Zeichnen, Abbruch.

import { aktiveAnsicht2, zeichnet } from "../app/ansicht/bindung2.ts";
import { zustand } from "../app/zustand.ts";
import { Abbruch, meldung } from "../befehle/rahmen.ts";
import { ablageRechts, type Box, huelle } from "../daten/ablage.ts";
import type { Handle, Info, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import type { NetzDaten, SzObjekt } from "../szene/szene.ts";
import { anwenden } from "../werkzeuge/mathe.ts";
import { IMPORT_ENDUNGEN } from "./formate.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const NAME_MAX = 180; // Objektnamen dürfen 200 Zeichen haben – Platz für „ 123“

export const fehler = (text: string, code = "ungueltige_eingabe") => Object.assign(new Error(text), { code });
export const zahl = (v: number, stellen = 1) => v.toLocaleString(gebiet(), { maximumFractionDigits: stellen });
export const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
export const groesse = (bytes: number) => (bytes < 1024 * 1024 ? `${zahl(Math.max(1, bytes / 1024), 0)} kB` : `${zahl(bytes / 1024 / 1024)} MB`);

// „…/Halter v2.STEP“ → „Halter v2“; leer → „Import“. Abgeschnitten werden nur bekannte Import-Endungen.
export function importName(datei: string): string {
  const name = datei.split(/[\\/]/).pop() ?? "";
  const i = name.lastIndexOf(".");
  const ohne = i >= 0 && IMPORT_ENDUNGEN.includes(name.slice(i).toLowerCase()) ? name.slice(0, i) : name;
  return ohne.trim().slice(0, NAME_MAX) || tr("Import");
}

// Ein Teil: der Dateiname (belegt → „Name 2“, „Name 3“ …); mehrere: „Name 1“, „Name 2“ … an belegten vorbei
export function importNamen(belegt: Iterable<string>, basis: string, anzahl: number): string[] {
  const vergeben = new Set(belegt);
  const namen: string[] = [];
  if (anzahl === 1 && !vergeben.has(basis)) return [basis];
  let n = anzahl === 1 ? 2 : 1;
  while (namen.length < anzahl) {
    const name = `${basis} ${n++}`;
    if (vergeben.has(name)) continue;
    namen.push(name);
    vergeben.add(name);
  }
  return namen;
}

// STEP (ISO 10303-21) beginnt mit „ISO-10303-21;“ (davor allenfalls BOM, Leerraum, Kommentar) – gesucht wird in den
// ersten 4 KB. Gezippte STEP-Dateien (.stpZ, AP242-Container) liest der Kern nicht: gleich verständlich ablehnen.
export function stepKopfPruefen(name: string, daten: Uint8Array): void {
  if (daten.byteLength === 0) throw fehler(tr`„${name}“ ist leer`);
  if ((daten[0] === 0x50 && daten[1] === 0x4b) || (daten[0] === 0x1f && daten[1] === 0x8b)) throw fehler(tr`„${name}“ ist gepackt (ZIP/GZIP) – erst entpacken, dann importieren`);
  const kopf = new TextDecoder("utf-8").decode(daten.subarray(0, 4096));
  if (!kopf.includes("ISO-10303-21")) throw fehler(tr`„${name}“ ist keine STEP-Datei – der Kopf „ISO-10303-21“ fehlt`);
}
// IGES: 80-spaltige Sätze, Spalte 73 = Abschnitt (S Start, G Global …)
export function igesKopfPruefen(name: string, daten: Uint8Array): void {
  if (daten.byteLength === 0) throw fehler(tr`„${name}“ ist leer`);
  const zeile = new TextDecoder("latin1").decode(daten.subarray(0, 200)).split(/\r?\n/, 1)[0];
  if (zeile.length < 73 || !"SGF".includes(zeile[72]) || zeile[72] === "") throw fehler(tr`„${name}“ ist keine IGES-Datei – Spalte 73 der ersten Zeile muss „S“ sein`);
}
// BREP: „CASCADE Topology“ im Kopf (Text: BRepTools, binär: BinTools „Open CASCADE Topology“)
export function brepKopfPruefen(name: string, daten: Uint8Array): void {
  if (daten.byteLength === 0) throw fehler(tr`„${name}“ ist leer`);
  if (!new TextDecoder("latin1").decode(daten.subarray(0, 4096)).includes("CASCADE Topology")) throw fehler(tr`„${name}“ ist keine BREP-Datei – die Kennung „CASCADE Topology“ fehlt`);
}

// Hüllquader einer lokalen Box nach der Platzierung (alle 8 Ecken – auch gedreht korrekt)
export function weltBox(b: Box, platzierung: Matrix4): Box {
  return huelle(Array.from({ length: 8 }, (_, i) => {
    const p = anwenden(platzierung, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
    return { min: p, max: p };
  }));
}

// Lokale Box eines Netzes (Netzdaten sind unveränderlich – einmal rechnen)
const netzBoxen = new WeakMap<NetzDaten, Box | null>();
export function netzBox(n: NetzDaten): Box | null {
  if (netzBoxen.has(n)) return netzBoxen.get(n)!;
  const p = n.positionen;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const j of n.indizes)
    for (let a = 0; a < 3; a++) {
      const w = p[3 * j + a];
      if (w < min[a]) min[a] = w;
      if (w > max[a]) max[a] = w;
    }
  const b = Number.isFinite(min[0]) ? { min, max } : null;
  netzBoxen.set(n, b);
  return b;
}

// Hülle aller Objekte mit Shape (Körper, Flächen, Kurven) und aller Netzkörper in Weltkoordinaten. `info` liest aus dem
// Cache je Handle (infoVon): die volle Info neu für jedes Szenenobjekt kostete in einer Szene mit 56 Körpern je Import
// ~2 s und auf WASM +36 MB Heap – Shapes sind unveränderlich, einmal rechnen reicht. 1.1: eine gemerkte Hülle
// (app/infos.ts, auch aus dem gezeichneten Netz) reicht ebenso – ohne Kern-Anfrage.
export async function szenenBox(objekte: Iterable<SzObjekt>, info: (h: Handle) => Promise<Pick<Info, "min" | "max">>): Promise<Box | null> {
  const boxen: Box[] = [];
  for (const o of objekte) {
    if (o.art === "netz") {
      const b = netzBox(o.netz);
      if (b) boxen.push(weltBox(b, o.platzierung));
      continue;
    }
    if (!("handle" in o)) continue;
    const i = await info(o.handle);
    if (Number.isFinite(i.min[0]) && Number.isFinite(i.max[0])) boxen.push(weltBox(i, o.platzierung));
  }
  return boxen.length ? huelle(boxen) : null;
}

export type Ablage = "rechts" | "mittig" | "datei";
// Verschiebung für eine Gruppe (Box in Weltlage vor dem Ablegen): rechts neben die Szene (vorn bündig; ohne Szene
// mittig), mittig um den Ursprung oder Lage aus der Datei. aufsBett (Fern-Name bleibt): Unterseite auf Z = 0 (Boden).
export function ablageVersatz(gruppe: Box, szene: Box | null, o: { ablage: Ablage; aufsBett: boolean; abstand: number }): Vec3 {
  let d: Vec3;
  if (o.ablage === "datei") d = [0, 0, -gruppe.min[2]];
  else if (o.ablage === "rechts" && szene) {
    const m = ablageRechts(szene, [{ id: "import", ...gruppe }], { abstand: o.abstand })[0].matrix;
    d = [m[12], m[13], m[14]];
  } else d = [-(gruppe.min[0] + gruppe.max[0]) / 2, -(gruppe.min[1] + gruppe.max[1]) / 2, -gruppe.min[2] + 0];
  if (!o.aufsBett) d[2] = 0;
  return [d[0] + 0, d[1] + 0, d[2] + 0]; // −0 → 0
}

type Ansicht = NonNullable<ReturnType<typeof aktiveAnsicht2>>;

// Neue Objekte werden erst tesselliert, dann gezeichnet: einpassen, sobald alle zu sehen sind. Dauert das länger als
// `frueh` (große Datei, WASM-Worker auf Windows), schon einmal auf das Gezeichnete einpassen und weiter warten – am
// Ende noch einmal, außer der Nutzer hat die Kamera inzwischen bewegt (Endstand der Kamera ≠ nach dem frühen Einpassen).
// Zeiten nur für Tests veränderbar (import-test.ts).
export const einpassenZeiten = { takt: 50, frueh: 10_000, hoechstens: 10 * 60_000 };
export function nachZeichnen(name: string, neu: readonly { id: string; handle: Handle }[]) {
  const start = Date.now();
  let frueh: string | null = null;
  const kamera = (a: Ansicht) => JSON.stringify(a.kameraLesen());
  const pruefen = () => {
    const a = aktiveAnsicht2();
    if (!a) return;
    const dauer = Date.now() - start;
    if (zeichnet.peek() > 0 && dauer < einpassenZeiten.hoechstens) {
      if (frueh === null && dauer >= einpassenZeiten.frueh && a.koerperAnzahl() > 0) {
        a.alles();
        frueh = kamera(a);
      }
      setTimeout(pruefen, einpassenZeiten.takt);
      return;
    }
    if (frueh === null || frueh === kamera(a)) a.alles();
    if (zeichnet.peek() === 0 && neu.length) fehlendeMelden(name, neu, a);
  };
  setTimeout(pruefen, einpassenZeiten.takt);
}

// Alles vernetzt, aber importierte Körper fehlen in der Ansicht: der Kern konnte sie nicht vernetzen (fwkern lehnte früher
// einen Körper ab, sobald eine Fläche kein Dreiecksnetz bekam – etwa bei USB-Buchsen aus STEP). Ohne Meldung blieben sie unsichtbar.
// Gezählt wird nur, was noch unverändert und sichtbar in der Szene liegt.
function fehlendeMelden(name: string, neu: readonly { id: string; handle: Handle }[], a: Ansicht) {
  const objekte = zustand.peek().szene.objekte;
  const da = new Set(a.ids());
  const pruefbar = neu.filter((x) => {
    const o = objekte.get(x.id);
    return o?.art === "koerper" && o.handle === x.handle && o.sichtbar;
  });
  const fehlen = pruefbar.filter((x) => !da.has(x.id)).length;
  if (fehlen) meldung.value = { text: tr`„${name}“: ${fehlen} von ${pruefbar.length} Körpern nicht darstellbar – der Kern konnte sie nicht vernetzen`, art: "fehler" };
}

// Abbruch über ein zweites Signal (Fern-Client weg, Zeitlimit): wie Esc, nur mit dessen Grund
export function abbruchVon(s: AbortSignal): Abbruch {
  return s.reason instanceof Abbruch ? s.reason : new Abbruch(typeof s.reason === "string" ? s.reason : "client");
}

// Wartet auf den Dialog (oder eine Kern-Antwort), bricht aber mit dem Befehl ab (der Browser-Dateiwähler meldet ein
// Abbrechen nie). Schon abgebrochen: eine spätere Ablehnung von p gehört niemandem mehr – nicht unbehandelt lassen.
export function mitAbbruch<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((erfuellen, verwerfen) => {
    if (signal.aborted) {
      p.catch(() => {});
      return verwerfen(signal.reason);
    }
    const ab = () => verwerfen(signal.reason);
    signal.addEventListener("abort", ab, { once: true });
    p.then(erfuellen, verwerfen).finally(() => signal.removeEventListener("abort", ab));
  });
}
