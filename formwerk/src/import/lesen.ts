// Eine Datei lesen: Format erkennen, dann je Art – Kern (STEP/IGES/BREP → Körper-Handles), Netz-Leser
// (STL/OBJ/3MF/PLY/glTF/AMF/FBX → Teile in Datei-Einheiten), Kurven-Leser (SVG/DXF), Bildkopf, OpenSCAD (rendern, dann
// STL bzw. SVG lesen). Noch ohne Szene: Einfügen kommt nach dem Dialog (einfuegen.ts).

import type { Kontext } from "../befehle/rahmen.ts";
import type { Handle, ImportStruktur, Info, Matrix4 } from "../kern2/protokoll.ts";
import { baugruppeZuordnen } from "./baugruppe.ts";
import { nameBereinigt, type StepStruktur, stepStrukturLesen } from "./step-struktur.ts";
import { importPlattform } from "../plattform.ts";
import { type BildKopf, bildKopfLesen } from "./bildkopf.ts";
import { fbxLesen, gltfLesen, plyLesen } from "./drei.ts";
import { amfLesen, dreimfLesen } from "./dreimf.ts";
import { dxfLesen } from "./dxf.ts";
import { type Format, formatErkennen, formatVon } from "./formate.ts";
import { brepKopfPruefen, fehler, groesse, igesKopfPruefen, stepKopfPruefen } from "./hilfen.ts";
import type { Kurve2D } from "./kurven.ts";
import type { NetzTeil } from "./netzteile.ts";
import { objLesen } from "./obj.ts";
import { stlLesen } from "./stl.ts";
import { svgDokumentLesen } from "./svgdatei.ts";
import { tr } from "../sprache/sprache.ts";

export interface ImportDatei {
  name: string; // Dateiname mit Endung, z. B. „halter.step“ – daraus entsteht der Objektname
  pfad?: string | null;
  daten: Uint8Array;
}

// Körper aus dem Kern; aus einer STEP-Baugruppe mit Name, Pfad und Lage je Instanz – gleiche Definitionen teilen dann
// ein Handle. Die Struktur kommt aus dem Kern (1.2, fwkern/XCAF: weg "kern") oder, wo der sie nicht liefert (WASM),
// aus dem STEP-Klartext (1.1, baugruppe.ts)
export interface GelesenerKoerper {
  handle: Handle;
  info: Info;
  name?: string;
  pfad?: string[];
  knoten?: string[];
  lage?: Matrix4;
}
// `bezug`: Teile einer echten STEP-Baugruppe (benannte Produkte mit Baugruppen-Verweisen) – Kaufteile, Platinen, die
// Umgebung, für die man konstruiert. Sie kommen ohne „Im Export“ (einfuegen.ts), auch wenn sich die Struktur nicht
// zuordnen ließ und der flache Weg gilt.
export type Gelesen =
  | { art: "koerper"; format: Format; teile: GelesenerKoerper[]; warnungen: string[]; baugruppe?: { definitionen: number; weg: "reihenfolge" | "eckpunkte" | "kern" }; bezug?: true }
  | { art: "netz"; format: Format; teile: NetzTeil[]; mmJeEinheit: number | null; dateiEinheit?: string; warnungen: string[] }
  | { art: "kurven"; format: Format; kurven: Kurve2D[]; mmJeEinheit: number | null; dateiEinheit?: string; warnungen: string[] }
  | { art: "bild"; format: Format; kopf: BildKopf; daten: Uint8Array; warnungen: string[] };

// Test-Haken: OpenSCAD ohne Electron (scripts/import2-test.ts ruft electron/openscad.cjs direkt)
export const openscadHaken: { rendern?: (auftrag: { pfad?: string; text?: string }, o: { signal?: AbortSignal; fortschritt?: (z: string) => void }) => Promise<{ daten: Uint8Array; format: "stl" | "svg"; meldungen: string[] }> } = {};

const text = (d: Uint8Array) => new TextDecoder("utf-8").decode(d);

export async function dateiLesen(
  k: Pick<Kontext, "kern" | "signal" | "belegen">,
  datei: ImportDatei,
  o: { fortschritt: (text: string, sofort?: boolean) => void; info: (h: Handle) => Promise<Info>; weiter: () => void; signal: AbortSignal },
): Promise<Gelesen> {
  const name = datei.name.split(/[\\/]/).pop() || tr("Import");
  const erkannt = formatErkennen(name, datei.daten);
  const f = erkannt.format;
  const warnungen = erkannt.warnung ? [erkannt.warnung] : [];
  o.fortschritt(tr`„${name}“ wird gelesen (${groesse(datei.daten.byteLength)}) …`, true);

  switch (f.art) {
    case "koerper": {
      if (f.id === "step") stepKopfPruefen(name, datei.daten);
      else if (f.id === "iges") igesKopfPruefen(name, datei.daten);
      else brepKopfPruefen(name, datei.daten);
      let handles: Handle[];
      let struktur: ImportStruktur | undefined;
      try {
        const r = await k.kern.anfrage("importieren", { format: f.id as "step" | "iges" | "brep", daten: datei.daten, ...(f.id === "step" && { struktur: true }) }, { signal: o.signal, onFortschritt: (a) => o.fortschritt(tr`„${name}“ wird gelesen … ${Math.round(a * 100)} %`) });
        handles = r.koerper;
        struktur = r.struktur;
      } catch (e) {
        o.weiter(); // Abbruch bleibt Abbruch
        const code = (e as { code?: unknown } | null)?.code;
        if (code === "abgebrochen") throw e;
        const grund = e instanceof Error ? e.message : String(e);
        if (code === "nicht_unterstuetzt") throw fehler(`„${name}“: ${grund}`, code);
        throw fehler(tr`„${name}“ ließ sich nicht lesen – beschädigt oder ohne Geometrie (${grund})`, typeof code === "string" ? code : "geometrie_fehlgeschlagen");
      }
      for (const h of handles) k.belegen(h); // bis zum Übernehmen gehören sie dem Befehl (Aufräumen, Esc)
      o.weiter();
      // 1.2: der Kern hat die Baugruppe selbst gelesen – handles sind dann die Definitionen, nicht die Körper
      if (struktur) {
        const g = await kernBaugruppe(name, handles, struktur, o);
        return { ...g, format: f, warnungen: [...warnungen, ...g.warnungen] };
      }
      // 1.1: Baugruppe aus dem STEP-Klartext (Namen, Pfade, gemeinsame Geometrie) – scheitert sie, gilt der flache Weg
      const b = f.id === "step" && handles.length > 1 ? await baugruppeLesen(datei.daten, handles, o) : null;
      if (b?.gelesen) return { ...b.gelesen, format: f, warnungen: [...warnungen, ...b.gelesen.warnungen] };
      // Vermessen über den Cache: der nächste Import (szenenBox) kostet für diese Körper nichts mehr
      const teile: { handle: Handle; info: Info }[] = [];
      for (const [i, handle] of handles.entries()) {
        o.fortschritt(tr`„${name}“: Körper ${i + 1} von ${handles.length} vermessen …`);
        teile.push({ handle, info: await o.info(handle) });
      }
      o.weiter();
      // Solid zählen, nicht nur die Art: ohne Solid gibt der WASM-Kern die ganze Datei als ein Handle zurück, und sein
      // op_info nennt jeden COMPOUND „koerper“ – auch zwei lose Flächen (fwkern sagt dort „flaeche“)
      const solids = teile.filter((t) => t.info.art === "koerper" && t.info.koerper > 0);
      if (!solids.length) throw fehler(tr`„${name}“ enthält keine Volumenkörper (nur Flächen oder Kanten) – importiert werden nur geschlossene Solids`);
      return { art: "koerper", format: f, teile: solids, warnungen, ...(b?.baugruppe && { bezug: true as const }) };
    }
    case "netz": {
      const r = await netzLesen(f, name, datei.daten);
      return { ...r, warnungen: [...warnungen, ...r.warnungen] };
    }
    case "kurven": {
      if (f.id === "svg") {
        const r = svgDokumentLesen(text(datei.daten), name);
        return { art: "kurven", format: f, kurven: r.kurven, mmJeEinheit: 1, dateiEinheit: r.physisch ? tr("mm (aus der Datei)") : tr("96 dpi angenommen"), warnungen: [...warnungen, ...r.warnungen] };
      }
      const r = dxfLesen(text(datei.daten), name);
      return { art: "kurven", format: f, kurven: r.kurven, mmJeEinheit: r.mmJeEinheit, dateiEinheit: r.mmJeEinheit === null ? tr("ohne Angabe (mm angenommen)") : tr`${r.mmJeEinheit} mm je Einheit`, warnungen: [...warnungen, ...r.warnungen] };
    }
    case "bild":
      return { art: "bild", format: f, kopf: bildKopfLesen(datei.daten, name), daten: datei.daten, warnungen };
    case "scad": {
      o.fortschritt(tr`„${name}“ wird mit OpenSCAD gerendert …`, true);
      const auftrag = datei.pfad && /\.scad$/i.test(datei.pfad) && /^(\/|[A-Za-z]:[\\/])/.test(datei.pfad) ? { pfad: datei.pfad } : { text: text(datei.daten) };
      const lauf = { signal: o.signal, fortschritt: (z: string) => o.fortschritt(`OpenSCAD: ${z}`) };
      let r;
      try {
        r = openscadHaken.rendern ? await openscadHaken.rendern(auftrag, lauf) : await importPlattform.openscadRendern(auftrag, lauf);
      } catch (e) {
        o.weiter();
        throw e;
      }
      o.weiter();
      const scadWarn = [...warnungen, ...r.meldungen.slice(0, 5).map((m) => `OpenSCAD: ${m}`)];
      if (r.format === "svg") {
        const s = svgDokumentLesen(text(r.daten), name);
        return { art: "kurven", format: formatVon("scad"), kurven: s.kurven, mmJeEinheit: 1, warnungen: [...scadWarn, tr("nur 2D-Geometrie – als Kurven übernommen")] };
      }
      const s = stlLesen(r.daten, name);
      return { art: "netz", format: f, teile: [{ name: "", positionen: s.positionen }], mmJeEinheit: null, warnungen: [...scadWarn, ...s.warnungen] };
    }
  }
}

async function netzLesen(f: Format, name: string, d: Uint8Array): Promise<Extract<Gelesen, { art: "netz" }>> {
  switch (f.id) {
    case "stl": {
      const r = stlLesen(d, name);
      return { art: "netz", format: f, teile: [{ name: "", positionen: r.positionen }], mmJeEinheit: null, warnungen: r.warnungen };
    }
    case "obj": {
      const r = objLesen(text(d), name);
      return { art: "netz", format: f, teile: r.teile, mmJeEinheit: null, warnungen: r.warnungen };
    }
    case "3mf": {
      const r = dreimfLesen(d, name);
      return { art: "netz", format: f, teile: r.teile, mmJeEinheit: r.mmJeEinheit, dateiEinheit: r.einheit, warnungen: r.warnungen };
    }
    case "amf": {
      const r = amfLesen(d, name);
      return { art: "netz", format: f, teile: r.teile, mmJeEinheit: r.mmJeEinheit, dateiEinheit: r.einheit, warnungen: r.warnungen };
    }
    case "ply":
      return { art: "netz", format: f, teile: await plyLesen(d, name), mmJeEinheit: null, warnungen: [] };
    case "gltf": {
      const r = await gltfLesen(d, name);
      return { art: "netz", format: f, teile: r.teile, mmJeEinheit: null, warnungen: r.warnungen };
    }
    case "fbx": {
      const r = await fbxLesen(d, name);
      return { art: "netz", format: f, teile: r.teile, mmJeEinheit: r.mmJeEinheit, dateiEinheit: tr`${r.mmJeEinheit / 10} cm je Einheit (UnitScaleFactor)`, warnungen: r.warnungen };
    }
    default:
      throw fehler(tr`„${name}“: ${f.name} ist kein Netzformat`);
  }
}

// Baugruppe aus der Struktur des Kerns: je Definition einmal vermessen, je Vorkommen ein Teil. Namen, Pfade und der
// Bezug gelten wie im Klartext-Weg nur für echte Baugruppen (mindestens zwei Körper, ein brauchbarer Name) – sonst
// heißen die Körper nach der Datei, gleiche teilen trotzdem ihr Handle.
async function kernBaugruppe(name: string, handles: Handle[], s: ImportStruktur, o: { fortschritt: (text: string, sofort?: boolean) => void; info: (h: Handle) => Promise<Info>; weiter: () => void }): Promise<Omit<Extract<Gelesen, { art: "koerper" }>, "format">> {
  const infos: Info[] = [];
  for (const [i, h] of handles.entries()) {
    o.fortschritt(tr`„${name}“: Teil ${i + 1} von ${handles.length} vermessen …`);
    infos.push(await o.info(h));
  }
  o.weiter();
  const instanzen = s.instanzen.filter((x) => infos[x.koerper]?.art === "koerper" && infos[x.koerper].koerper > 0);
  if (!instanzen.length) throw fehler(tr`„${name}“ enthält keine Volumenkörper (nur Flächen oder Kanten) – importiert werden nur geschlossene Solids`);
  const warnungen = s.beschaedigt ? [tr`${s.beschaedigt} beschädigte${s.beschaedigt === 1 ? "r" : ""} Körper ausgelassen (ungültige Geometrie in der Datei)`] : [];
  const lage = (x: ImportStruktur["instanzen"][number]) => x.lage && { lage: x.lage };
  if (instanzen.length < 2 || instanzen.every((x) => !nameBereinigt(x.name)))
    return { art: "koerper", teile: instanzen.map((x) => ({ handle: handles[x.koerper], info: infos[x.koerper], ...lage(x) })), warnungen };
  const teile = instanzen.map((x) => {
    const n = nameBereinigt(x.name);
    return { handle: handles[x.koerper], info: infos[x.koerper], ...(n && { name: n }), pfad: x.pfad.map((p) => nameBereinigt(p.name) || nameBereinigt(p.instanz)), knoten: x.knoten, ...lage(x) };
  });
  return { art: "koerper", teile, warnungen, baugruppe: { definitionen: new Set(instanzen.map((x) => x.koerper)).size, weg: "kern" }, bezug: true };
}

// Struktur lesen und zuordnen. gelesen null = flach weiter (keine Baugruppe, unbrauchbar oder nicht zuzuordnen);
// baugruppe: die Datei ist eine echte Baugruppe (dann auch flach als Bezug)
async function baugruppeLesen(daten: Uint8Array, handles: Handle[], o: { fortschritt: (text: string, sofort?: boolean) => void; info: (h: Handle) => Promise<Info>; weiter: () => void }): Promise<{ gelesen: Omit<Extract<Gelesen, { art: "koerper" }>, "format"> | null; baugruppe: boolean }> {
  let s: StepStruktur | null;
  try {
    s = stepStrukturLesen(daten);
  } catch {
    s = null; // kaputter Klartext: der Kern hat ihn gelesen, die Struktur nicht – flach
  }
  o.weiter();
  // Nur echte Baugruppen: flache Mehrkörper-Dateien heißen wie bisher nach der Datei (ihre Produktnamen sind meist
  // generisch – „Teil 1“, „Body“, „Open CASCADE STEP translator …“; der native Kern schreibt mehrere Körper als
  // Baugruppe ohne Namen)
  if (!s || s.instanzen.length < 2 || !s.baugruppe || s.instanzen.every((x) => !x.name)) return { gelesen: null, baugruppe: false };
  const z = await baugruppeZuordnen(s, handles, o.info, (t) => o.fortschritt(t));
  o.weiter();
  if (!z) return { gelesen: null, baugruppe: true };
  const teile = z.teile.filter((t) => t.info.art === "koerper" && t.info.koerper > 0);
  if (!teile.length) return { gelesen: null, baugruppe: true };
  const warnungen = z.ohneStruktur ? [tr`${z.ohneStruktur} Körper ohne Platz in der Baugruppe (ohne Namen übernommen)`] : [];
  return { gelesen: { art: "koerper", teile: teile.map((t) => ({ handle: t.handle, info: t.info, ...(t.name && { name: t.name }), pfad: t.pfad, knoten: t.knoten, lage: t.lage })), warnungen, baugruppe: { definitionen: z.definitionen, weg: z.weg }, bezug: true }, baugruppe: true };
}
