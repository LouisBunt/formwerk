// Eine Datei lesen (F0-2): Format erkennen, dann je Art – Kern (STEP/IGES/BREP → Körper-Handles), Netz-Leser
// (STL/OBJ/3MF/PLY/glTF/AMF/FBX → Teile in Datei-Einheiten), Kurven-Leser (SVG/DXF), Bildkopf, OpenSCAD (rendern, dann
// STL bzw. SVG lesen). Noch ohne Szene: Einfügen kommt nach dem Dialog (einfuegen.ts).

import type { Kontext } from "../befehle/rahmen.ts";
import type { Handle, Info } from "../kern2/protokoll.ts";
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

export interface ImportDatei {
  name: string; // Dateiname mit Endung, z. B. „halter.step“ – daraus entsteht der Objektname
  pfad?: string | null;
  daten: Uint8Array;
}

export type Gelesen =
  | { art: "koerper"; format: Format; teile: { handle: Handle; info: Info }[]; warnungen: string[] }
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
  const name = datei.name.split(/[\\/]/).pop() || "Import";
  const erkannt = formatErkennen(name, datei.daten);
  const f = erkannt.format;
  const warnungen = erkannt.warnung ? [erkannt.warnung] : [];
  o.fortschritt(`„${name}“ wird gelesen (${groesse(datei.daten.byteLength)}) …`, true);

  switch (f.art) {
    case "koerper": {
      if (f.id === "step") stepKopfPruefen(name, datei.daten);
      else if (f.id === "iges") igesKopfPruefen(name, datei.daten);
      else brepKopfPruefen(name, datei.daten);
      let handles: Handle[];
      try {
        const r = await k.kern.anfrage("importieren", { format: f.id as "step" | "iges" | "brep", daten: datei.daten }, { signal: o.signal, onFortschritt: (a) => o.fortschritt(`„${name}“ wird gelesen … ${Math.round(a * 100)} %`) });
        handles = r.koerper;
      } catch (e) {
        o.weiter(); // Abbruch bleibt Abbruch
        const code = (e as { code?: unknown } | null)?.code;
        if (code === "abgebrochen") throw e;
        const grund = e instanceof Error ? e.message : String(e);
        if (code === "nicht_unterstuetzt") throw fehler(`„${name}“: ${grund}`, code);
        throw fehler(`„${name}“ ließ sich nicht lesen – beschädigt oder ohne Geometrie (${grund})`, typeof code === "string" ? code : "geometrie_fehlgeschlagen");
      }
      for (const h of handles) k.belegen(h); // bis zum Übernehmen gehören sie dem Befehl (Aufräumen, Esc)
      o.weiter();
      // Vermessen über den Cache: der nächste Import (szenenBox) kostet für diese Körper nichts mehr
      const teile: { handle: Handle; info: Info }[] = [];
      for (const [i, handle] of handles.entries()) {
        o.fortschritt(`„${name}“: Körper ${i + 1} von ${handles.length} vermessen …`);
        teile.push({ handle, info: await o.info(handle) });
      }
      o.weiter();
      // Solid zählen, nicht nur die Art: ohne Solid gibt der WASM-Kern die ganze Datei als ein Handle zurück, und sein
      // op_info nennt jeden COMPOUND „koerper“ – auch zwei lose Flächen (fwkern sagt dort „flaeche“)
      const solids = teile.filter((t) => t.info.art === "koerper" && t.info.koerper > 0);
      if (!solids.length) throw fehler(`„${name}“ enthält keine Volumenkörper (nur Flächen oder Kanten) – importiert werden nur geschlossene Solids`);
      return { art: "koerper", format: f, teile: solids, warnungen };
    }
    case "netz": {
      const r = await netzLesen(f, name, datei.daten);
      return { ...r, warnungen: [...warnungen, ...r.warnungen] };
    }
    case "kurven": {
      if (f.id === "svg") {
        const r = svgDokumentLesen(text(datei.daten), name);
        return { art: "kurven", format: f, kurven: r.kurven, mmJeEinheit: 1, dateiEinheit: r.physisch ? "mm (aus der Datei)" : "96 dpi angenommen", warnungen: [...warnungen, ...r.warnungen] };
      }
      const r = dxfLesen(text(datei.daten), name);
      return { art: "kurven", format: f, kurven: r.kurven, mmJeEinheit: r.mmJeEinheit, dateiEinheit: r.mmJeEinheit === null ? "ohne Angabe (mm angenommen)" : `${r.mmJeEinheit} mm je Einheit`, warnungen: [...warnungen, ...r.warnungen] };
    }
    case "bild":
      return { art: "bild", format: f, kopf: bildKopfLesen(datei.daten, name), daten: datei.daten, warnungen };
    case "scad": {
      o.fortschritt(`„${name}“ wird mit OpenSCAD gerendert …`, true);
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
        return { art: "kurven", format: formatVon("scad"), kurven: s.kurven, mmJeEinheit: 1, warnungen: [...scadWarn, "nur 2D-Geometrie – als Kurven übernommen"] };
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
      return { art: "netz", format: f, teile: r.teile, mmJeEinheit: r.mmJeEinheit, dateiEinheit: `${r.mmJeEinheit / 10} cm je Einheit (UnitScaleFactor)`, warnungen: r.warnungen };
    }
    default:
      throw fehler(`„${name}“: ${f.name} ist kein Netzformat`);
  }
}
