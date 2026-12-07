// Export aller Formate (schlicht): Netze 3MF (je Exporteinheit ein Objekt), STL, OBJ, PLY, AMF, glTF/GLB; exakte Körper STEP, IGES, BREP
// (über den Kern); 2D-Umrisse SVG/DXF (export/skizze-export.ts). Formattabelle in export/formate.ts, Schreiber in
// export/netzformate.ts und export/skizze.ts, Dialog (Strg+E) in export/befehl.ts. Eine Pipeline für Oberfläche und
// Fern (export.datei):
//   Auswahl → exportEinheiten (starre Einheiten, Inlay-Regel; daten/exporteinheiten.ts)
//          → optional flach legen (je Einheit druckOben → +Z, z_min = 0, Reihen ≤ 300 mm mit 10 mm Abstand um den
//            Ursprung) → tessellieren (Feinheit) → verschweißen → Geschlossenheit je Teil prüfen
//          → Ausgabe (eine Datei oder je Einheit eine) + Hinweise (Pause/Farbwechsel aus den Einlagen, Skalierung).
// Exportiert werden die gewählten Teile, sonst alle sichtbaren mit „Im Export“ (Körper und Netzkörper). Gespiegelte
// Platzierungen drehen die Dreieckswindung um, damit die Normalen nach außen zeigen; Normalen rechnen die Schreiber
// immer neu (wie Blender). STEP/IGES/BREP bleiben exakt (ohne Feinheit, ohne flach legen), glTF in Szenenlage.

import { geschlossenheit } from "../analyse/netz.ts";
import { k, zustand } from "../app/zustand.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { anordnen } from "../daten/ablage.ts";
import { dreiMf, dreiMfInstanziert, type DreiMfItem, type NetzTeil, stlBinaer } from "../daten/dreimf.ts";
import { type EinheitObjekt, exportEinheiten, type ExportEinheitPlan, stellungsMatrix } from "../daten/exporteinheiten.ts";
import { exportBefehl } from "../export/befehl.ts";
import { dateiName, eindeutigeNamen, EINHEIT_FAKTOR, EINHEIT_NAMEN, type ExportEinheit, type ExportFormat, type Feinheit, FEINHEIT_NAMEN, FEINHEIT_QUALITAET, formatInfo } from "../export/formate.ts";
import { einlagenHinweise } from "../export/hinweise.ts";
import { amfText, glbBinaer, gltfText, objText, plyBinaer, skaliert } from "../export/netzformate.ts";
import { dxfText, svgText } from "../export/skizze.ts";
import { type ExportUmfang, skizzeErstellen } from "../export/skizze-export.ts";
import { zeichnungAnmelden } from "../export/zeichnung.ts";
import type { Handle, Matrix4, Qualitaet, Vec3 } from "../kern2/protokoll.ts";
import { instanzBlaetter } from "../szene/komponenten.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { EINS, matMal } from "./mathe.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { gebiet, tr, trMuster } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter (Netzkörper, B-Rep, Kern, Vernetzung), „Geführt“ sagt es in
// Alltagssprache (befehle/fassung.ts). Die Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache
// liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  netzkoerper: (name: string, format: string) => tr`„${name}“ ist ein Netzkörper – im ${format} nicht möglich (3MF, STL, OBJ, PLY, AMF oder glTF nehmen)`,
  keinKoerper: (format: string) => tr`Kein Körper zum Exportieren (${format} kann nur B-Rep-Körper)`,
  feinheit: (feinheit: string) => tr`Dieser Kern kennt die Feinheit „${feinheit}“ noch nicht (älterer Build) – mit „normal“ vernetzt`,
  netzOffen: (name: string, kanten: string) => tr`„${name}“: ${kanten} – Netz reparieren`,
  vernetzungOffen: (name: string) => tr`„${name}“: Vernetzung offen – Feinheit ändern`,
} as const;

export type { ExportFormat, Feinheit } from "../export/formate.ts";
export type { ExportUmfang } from "../export/skizze-export.ts";
type Teil = Extract<SzObjekt, { art: "koerper" | "netz" }>;

export const EXPORT_ABSTAND = 10; // mm zwischen den Einheiten beim Flachlegen („Export-Abstand“)
export const FEINHEIT_VORGABE: Feinheit = "fein";

const istTeilArt = (o: SzObjekt | undefined): o is Teil => o?.art === "koerper" || o?.art === "netz";

// Was ein Export ohne ids nimmt: die gewählten Körper und Netzkörper, sonst alle sichtbaren mit „Im Export“
export function exportKoerper(): Teil[] {
  const z = zustand.peek();
  const alle = [...z.szene.objekte.values()].filter(istTeilArt);
  const gewaehlt = alle.filter((o) => z.auswahl.objekte.includes(o.id));
  return gewaehlt.length ? gewaehlt : alle.filter((o) => o.sichtbar && o.druckbar !== false);
}

// ── Mathe ──────────────────────────────────────────────────────────────────────────────────────────────────

const det3 = (m: Matrix4) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
export const gespiegelt = (m: Matrix4): boolean => det3(m) < 0;
// Längenmaßstab einer Platzierung (starr = 1)
export const massstabVon = (m: Matrix4): number => Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]));
export const istSkaliert = (m: Matrix4, tol = 1e-6): boolean => {
  const s = [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
  return s.some((x) => Math.abs(x - 1) > tol);
};

// Netz (lokal) mit Matrix in Weltpunkte (Float64), Windung bei Spiegelung umgedreht
export function netzInLage(positionen: ArrayLike<number>, indizes: ArrayLike<number>, m: Matrix4): { positionen: Float64Array; indizes: Uint32Array } {
  const p = new Float64Array(positionen.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = positionen[i], y = positionen[i + 1], z = positionen[i + 2];
    p[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    p[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    p[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  const ix = Uint32Array.from(indizes);
  if (gespiegelt(m)) for (let i = 0; i + 2 < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  return { positionen: p, indizes: ix };
}
function box(p: ArrayLike<number>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], p[i + a])), (max[a] = Math.max(max[a], p[i + a]));
  return { min, max };
}
function verketten(stuecke: readonly { positionen: ArrayLike<number>; indizes: ArrayLike<number> }[]): { positionen: Float64Array; indizes: Uint32Array } {
  let np = 0, ni = 0;
  for (const s of stuecke) (np += s.positionen.length), (ni += s.indizes.length);
  const positionen = new Float64Array(np), indizes = new Uint32Array(ni);
  let op = 0, oi = 0;
  for (const s of stuecke) {
    positionen.set(s.positionen as ArrayLike<number>, op);
    for (let i = 0; i < s.indizes.length; i++) indizes[oi + i] = s.indizes[i] + op / 3;
    op += s.positionen.length;
    oi += s.indizes.length;
  }
  return { positionen, indizes };
}

// ── Pipeline ───────────────────────────────────────────────────────────────────────────────────────────────

export interface ExportOptionen {
  // Flach legen (nur 3MF/STL/OBJ/PLY/AMF): je Einheit druckOben nach oben drehen, z_min = 0, in Reihen ≤ 300 mm mit
  // 10 mm Abstand um den Ursprung anordnen. Vorgabe aus: Szenenlage.
  flach?: boolean;
  feinheit?: Feinheit; // Vernetzung der B-Rep-Körper (nur Netzformate), Vorgabe „fein“
  signal?: AbortSignal;
  belegen?: (h: Handle) => void; // Befehl: Zwischen-Handles belegen
  szene?: Szene; // Vorgabe: aktueller Zustand (ohne szene zählt die Auswahl)
  // was (ohne Vorgabe-Teile): "auswahl" (nur die Auswahl, leer → Fehler), "sichtbar" (alle sichtbaren mit
  // „Im Export“, Inlays nur gewählt), "alle" (alle Körper und Netzkörper, auch versteckte); Vorgabe: Auswahl, sonst sichtbar
  umfang?: ExportUmfang;
  einheit?: ExportEinheit; // Zahlen in der Datei (STL/OBJ/PLY/SVG/DXF); 3MF/STEP mm, glTF m – Vorgabe mm
  jeObjekt?: boolean; // je Exporteinheit (bzw. Körper) eine Datei statt einer gemeinsamen
}
export interface ExportDatei {
  name: string; // Vorschlag (Teilname + Endung)
  daten: Uint8Array;
}
export interface ExportEinheitBild {
  id: string;
  name: string;
  teile: string[];
  matrix: Matrix4; // Welt → Export (flach gelegt: anordnen · z-Verschiebung · Drehung)
  gedreht: boolean; // beim Flachlegen gedreht
  min: Vec3; // Hülle in Exportlage
  max: Vec3;
}
export interface ExportErgebnis {
  daten: Uint8Array; // die gemeinsame Datei bzw. bei jeObjekt die erste
  dateien: ExportDatei[]; // alle zu schreibenden Dateien (ohne jeObjekt genau eine)
  einheit: ExportEinheit; // in der Datei (glTF immer m, 3MF/STEP/IGES/BREP immer mm)
  format: ExportFormat;
  koerper: string[]; // exportierte Teile
  einheiten: ExportEinheitBild[];
  flach: boolean; // flach gelegt
  feinheit: Feinheit | null; // Vernetzung (nur Netzformate)
  hinweise: string[]; // Pause/Farbwechsel, Lage, Einheit, dann die Warnungen
  warnungen: string[]; // die Warnungen daraus (weggelassene Inlays, offene Netze, Skalierung …)
}

const objekteVon = (szene: Szene, teile: readonly SzObjekt[] | null): ReadonlyMap<string, SzObjekt> => {
  const m = new Map(szene.objekte);
  if (teile) for (const t of teile) m.set(t.id, t);
  // Verknüpfte Komponenten-Instanzen für den Export als virtuelle Körper/Netze in Weltlage auflösen
  for (const o of [...m.values()]) {
    if (o.art !== "instanz") continue;
    const blaetter = instanzBlaetter(szene, o);
    blaetter.forEach((b, idx) => {
      const vid = `${o.id}::${idx}`;
      m.set(vid, {
        ...b.objekt,
        id: vid,
        name: blaetter.length === 1 ? o.name : `${o.name} · ${b.objekt.name}`,
        platzierung: b.platzierung,
        sichtbar: o.sichtbar,
        ...(b.farbe && { farbe: b.farbe }),
      } as SzObjekt);
    });
  }
  return m;
};

const zahl = (v: number, s = 2) => v.toLocaleString(gebiet(), { maximumFractionDigits: s });

// Hat ein Teil Passungen oder Einlagen, die eine Skalierung ungültig macht?
export const hatPassungen = (o: SzObjekt): boolean => ("erzeuger" in o && !!o.erzeuger) || ("merkmale" in o && !!o.merkmale?.length) || ("einlagen" in o && !!o.einlagen?.length);

export const NICHTS_ZU_EXPORTIEREN = tr("Nichts zu exportieren");
const fehlerEingabe = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
// Name der gemeinsamen Datei: ein Teil → sein Name, sonst „Formwerk-Teile“
const eindeutig = (d: ExportDatei[]) => eindeutigeNamen(d.map((x) => x.name)).forEach((n, i) => (d[i].name = n));
const gemeinsamerName = (namen: readonly string[], f: ExportFormat) => dateiName(namen.length === 1 ? namen[0] : tr("Formwerk-Teile"), f);

export async function exportErstellen(format: ExportFormat, teileVorgabe: readonly SzObjekt[] | null = null, o: ExportOptionen = {}): Promise<ExportErgebnis> {
  const info = formatInfo(format);
  if (!info) throw fehlerEingabe(tr`Unbekanntes Exportformat „${String(format)}“`);
  const z = zustand.peek();
  const szene = o.szene ?? z.szene;
  const einheit: ExportEinheit = format === "glb" || format === "gltf" ? "m" : info.einheit ? (o.einheit ?? "mm") : "mm";
  const faktor = info.einheit ? EINHEIT_FAKTOR[einheit] : 1;

  // 2D: Kurven, ebene Fläche oder Ebenenschnitt (export/skizze-export.ts)
  if (info.art === "skizze") {
    // Vorgabe-Teile (Fern ids) gelten als Auswahl: Kurven, eine Ebene (+ Körper für den Schnitt)
    const auswahl = teileVorgabe ? { objekte: teileVorgabe.map((t) => t.id), teile: [] } : !o.szene || o.szene === z.szene ? z.auswahl : { objekte: [], teile: [] };
    const sk = await skizzeErstellen({ szene: teileVorgabe ? { ...szene, objekte: objekteVon(szene, teileVorgabe) } : szene, auswahl }, { umfang: teileVorgabe ? "auswahl" : o.umfang, signal: o.signal });
    const namen = sk.objekte.map((id) => szene.objekte.get(id)?.name ?? id);
    const daten = (format === "svg" ? svgText : dxfText)(sk.elemente, { faktor, einheit, titel: namen.join(", ") });
    const kreise = sk.elemente.filter((e) => e.art === "kreis").length;
    const hinweise = [tr`${sk.elemente.length} ${sk.elemente.length === 1 ? tr("Kontur") : tr("Konturen")}${kreise ? tr`, davon ${kreise} ${kreise === 1 ? tr("Kreis") : tr("Kreise")}` : ""} · Einheit ${EINHEIT_NAMEN[einheit]}`, ...sk.hinweise];
    return { daten, dateien: [{ name: gemeinsamerName(namen, format), daten }], einheit, format, koerper: sk.objekte, einheiten: [], flach: false, feinheit: null, hinweise, warnungen: [...sk.hinweise] };
  }

  const objekte = objekteVon(szene, teileVorgabe);
  const instanzZuBlaetter = (rawIds: readonly string[]): string[] => {
    const out: string[] = [];
    for (const id of rawIds) {
      if (objekte.get(id)?.art === "instanz") {
        for (let idx = 0; ; idx++) {
          const vid = `${id}::${idx}`;
          if (!objekte.has(vid)) break;
          out.push(vid);
        }
      } else {
        out.push(id);
      }
    }
    return out;
  };

  let ids: string[] | null = teileVorgabe ? instanzZuBlaetter(teileVorgabe.map((t) => t.id)) : null;
  const umfang = o.umfang;
  if (!ids) {
    if (umfang === "alle") ids = [...objekte.values()].filter(istTeilArt).map((t) => t.id);
    else if (umfang !== "sichtbar" && (!o.szene || umfang === "auswahl")) {
      const gewaehlt = instanzZuBlaetter(o.szene && o.szene !== z.szene ? [] : z.auswahl.objekte).filter((id) => istTeilArt(objekte.get(id)));
      if (gewaehlt.length) ids = gewaehlt;
      else if (umfang === "auswahl") throw fehlerEingabe(tr("Kein Körper ausgewählt – „alles Sichtbare“ oder „alles“ nehmen"));
    }
  }
  const plan = exportEinheiten(objekte as ReadonlyMap<string, EinheitObjekt>, { ids });
  if (plan.einheiten.length === 0) throw fehlerEingabe(plan.hinweise.length ? `${NICHTS_ZU_EXPORTIEREN} – ${plan.hinweise.join("; ")}` : NICHTS_ZU_EXPORTIEREN); // z. B. nur Platzhalter gewählt
  const hinweise: string[] = [];
  const warnungen: string[] = [];
  const warnen = (...t: string[]) => warnungen.push(...t);
  warnen(...plan.hinweise);
  const teil = (id: string) => objekte.get(id) as Teil;

  const flach = info.flach && o.flach === true;
  if (!info.flach && o.flach === true) hinweise.push(tr`${info.name} bleibt in Szenenlage (Flach legen nur für 3MF, STL, OBJ, PLY und AMF)`);
  if (info.einheit && einheit !== "mm") hinweise.push(tr`Einheit ${EINHEIT_NAMEN[einheit]}: Zahlen in der Datei umgerechnet (1 mm = ${faktor === 1 / 25.4 ? "1/25,4" : zahl(faktor, 4)} ${EINHEIT_NAMEN[einheit]})`);
  if (o.einheit && o.einheit !== einheit) hinweise.push(tr`${info.name} schreibt immer in ${einheit === "m" ? tr("Metern (glTF-Norm, Y oben)") : tr("Millimetern")} – Einheit ${EINHEIT_NAMEN[o.einheit]} gilt hier nicht`);

  // STEP/IGES/BREP: exakte Geometrie über den Kern (Netzkörper nicht möglich), Szenenlage
  if (info.art === "koerper") {
    const handles: Handle[] = [], matrizen: Matrix4[] = [], koerper: string[] = [];
    for (const e of plan.einheiten) {
      for (const id of e.teile) {
        const t = teil(id);
        if (t.art !== "koerper") {
          warnen(inGefuehrt() ? tr`„${t.name}“ ist ein STL-Teil – im ${info.name} nicht möglich (3MF, STL, OBJ, PLY, AMF oder glTF nehmen)` : WERKSTATT_TEXTE.netzkoerper(t.name, info.name));
          continue;
        }
        handles.push(t.handle);
        matrizen.push(t.platzierung);
        koerper.push(id);
      }
    }
    if (!handles.length) throw fehlerEingabe(inGefuehrt() ? tr`Kein Körper zum Exportieren (${info.name} kann nur exakte Körper, keine STL-Teile)` : WERKSTATT_TEXTE.keinKoerper(info.name));
    const kernFormat = format as "step" | "iges" | "brep";
    const dateien: ExportDatei[] = [];
    if (o.jeObjekt && handles.length > 1)
      for (let i = 0; i < handles.length; i++) dateien.push({ name: dateiName(teil(koerper[i]).name, format), daten: (await k().anfrage("exportieren", { format: kernFormat, handles: [handles[i]], matrizen: [matrizen[i]] }, { signal: o.signal })).daten });
    else dateien.push({ name: gemeinsamerName(koerper.map((id) => teil(id).name), format), daten: (await k().anfrage("exportieren", { format: kernFormat, handles, matrizen }, { signal: o.signal })).daten });
    const einheiten = plan.einheiten.map((e) => ({ id: e.id, name: e.name, teile: e.teile, matrix: [...EINS], gedreht: false, min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 }));
    warnen(...skalierHinweise(plan.einheiten, objekte));
    eindeutig(dateien);
    return { daten: dateien[0].daten, dateien, einheit, format, koerper, einheiten, flach: false, feinheit: null, hinweise: [...hinweise, ...warnungen], warnungen };
  }

  // Netze je Teil in Welt (B-Rep mit der Feinheit vernetzt), Geschlossenheit je Teil – gecacht je Handle für Instanzen
  const feinheit = o.feinheit ?? FEINHEIT_VORGABE;
  let ohneFeinheit = false; // älterer nativer Kern (vor 0.8.6): kennt „fein“/„sehrFein“ nicht
  const netzCache = new Map<Handle, Promise<{ positionen: Float32Array; indizes: Uint32Array }>>();
  const offenCache = new Map<Handle, number>();
  const vernetzen = (handle: Handle) => {
    let p = netzCache.get(handle);
    if (p) return p;
    const anfrage = (qualitaet: Qualitaet) => k().anfrage("tessellieren", { handle, qualitaet }, { signal: o.signal });
    p = (async () => {
      if (feinheit === "normal" || ohneFeinheit) return anfrage("export");
      try {
        return await anfrage(FEINHEIT_QUALITAET[feinheit]);
      } catch (f) {
        if ((f as { code?: string }).code !== "ungueltige_eingabe" || !(trMuster("Unbekannte Netzqualität.").test((f as Error).message) || /Netzqualität/.test((f as Error).message))) throw f;
        ohneFeinheit = true;
        warnen(inGefuehrt() ? tr`Diese Formwerk-Version kennt die Feinheit „${FEINHEIT_NAMEN[feinheit]}“ noch nicht – „normal“ genommen` : WERKSTATT_TEXTE.feinheit(FEINHEIT_NAMEN[feinheit]));
        return anfrage("export");
      }
    })();
    netzCache.set(handle, p);
    return p;
  };
  const welt: { positionen: Float64Array; indizes: Uint32Array }[] = [];
  for (const e of plan.einheiten) {
    const stuecke: { positionen: Float64Array; indizes: Uint32Array }[] = [];
    for (const id of e.teile) {
      const t = teil(id);
      const lokal = t.art === "netz" ? t.netz : await vernetzen(t.handle);
      const n = netzInLage(lokal.positionen, lokal.indizes, t.platzierung);
      let offen: number;
      if (t.art === "koerper" && Math.abs(det3(t.platzierung)) > 1e-9) {
        const gemerkt = offenCache.get(t.handle);
        if (gemerkt !== undefined) offen = gemerkt;
        else {
          offen = geschlossenheit(lokal.positionen, lokal.indizes).offeneKanten;
          offenCache.set(t.handle, offen);
        }
      } else {
        offen = geschlossenheit(n.positionen, n.indizes).offeneKanten;
      }
      const kanten = offen === 1 ? tr`${offen} offene Kante` : tr`${offen} offene Kanten`;
      if (offen > 0)
        warnen(
          inGefuehrt()
            ? t.art === "netz" ? tr`„${t.name}“: ${kanten} – „STL-Teil reparieren“ schließt sie` : tr`„${t.name}“: beim Zerlegen in Dreiecke blieben Lücken – Feinheit ändern`
            : t.art === "netz" ? WERKSTATT_TEXTE.netzOffen(t.name, kanten) : WERKSTATT_TEXTE.vernetzungOffen(t.name),
        );
      stuecke.push(n);
    }
    welt.push(verketten(stuecke));
  }

  // Flach legen: drehen, auf z = 0, anordnen (Einheiten bleiben starr)
  const lagen: Matrix4[] = plan.einheiten.map(() => [...EINS]);
  if (flach) {
    const boxen: { id: string; min: Vec3; max: Vec3 }[] = [];
    plan.einheiten.forEach((e, i) => {
      const r = stellungsMatrix(e) ?? [...EINS];
      const b = box(netzInLage(welt[i].positionen, [], r).positionen);
      lagen[i] = r;
      boxen.push({ id: e.id, min: b.min, max: b.max });
    });
    const platz = new Map(anordnen(boxen, { abstand: EXPORT_ABSTAND }).plaetze.map((p) => [p.id, p.matrix]));
    plan.einheiten.forEach((e, i) => (lagen[i] = matMal(platz.get(e.id)!, lagen[i])));
    const gedreht = plan.einheiten.filter((e) => stellungsMatrix(e)).map((e) => `„${e.name}“`);
    hinweise.push(tr`Flach gelegt${gedreht.length ? tr` – gedreht: ${gedreht.join(", ")}` : ""}`);
  }

  // Ausgabe-Netze und Hinweise aus den Einlagen (Höhe ab der Unterkante der Einheit in Exportlage)
  const teile: NetzTeil[] = [];
  const einheiten: ExportEinheitBild[] = [];
  plan.einheiten.forEach((e, i) => {
    const n = netzInLage(welt[i].positionen, welt[i].indizes, lagen[i]);
    const b = box(n.positionen);
    teile.push({ name: e.name, positionen: n.positionen, indizes: n.indizes });
    einheiten.push({ id: e.id, name: e.name, teile: e.teile, matrix: lagen[i], gedreht: flach && !!stellungsMatrix(e), min: b.min, max: b.max });
    for (const id of e.teile) {
      const t = teil(id);
      if (t.einlagen?.length) hinweise.push(...einlagenHinweise(t.name, t.einlagen, matMal(lagen[i], t.platzierung), b.min[2]));
    }
    if (!flach && stellungsMatrix(e) && e.teile.some((id) => teil(id).einlagen?.length)) hinweise.push(tr`„${e.name}“: Höhen gelten für die Lage in der Szene – „Flach legen“ dreht das Teil`);
  });
  warnen(...skalierHinweise(plan.einheiten, objekte));

  const ausgabe = (ts: NetzTeil[]): Uint8Array => {
    if (format === "3mf") return dreiMf(ts);
    if (format === "stl") return stlBinaer(skaliert(ts, faktor));
    if (format === "obj") return objText(ts, { faktor, einheit: EINHEIT_NAMEN[einheit] });
    if (format === "ply") return plyBinaer(ts, { faktor, einheit: EINHEIT_NAMEN[einheit] });
    if (format === "amf") return amfText(ts);
    return format === "glb" ? glbBinaer(ts) : gltfText(ts);
  };
  const dateien: ExportDatei[] = o.jeObjekt && teile.length > 1 ? teile.map((t) => ({ name: dateiName(t.name, format), daten: ausgabe([t]) })) : [{ name: gemeinsamerName(teile.map((t) => t.name), format), daten: ausgabe(teile) }];
  eindeutig(dateien);
  return { daten: dateien[0].daten, dateien, einheit, format, koerper: plan.einheiten.flatMap((e) => e.teile), einheiten, flach, feinheit, hinweise: [...hinweise, ...warnungen], warnungen };
}

// Skalier-Warnung je exportiertem Teil
function skalierHinweise(einheiten: readonly ExportEinheitPlan[], objekte: ReadonlyMap<string, SzObjekt>): string[] {
  const aus: string[] = [];
  for (const e of einheiten)
    for (const id of e.teile) {
      const t = objekte.get(id)!;
      if ("platzierung" in t && istSkaliert(t.platzierung) && hatPassungen(t)) aus.push(tr`„${t.name}“ ist skaliert – Passmaße ungültig (Skalierung zurücksetzen)`);
    }
  return aus;
}

// Slicer-Netz im Projekt (app/projekt.ts): alle sichtbaren Einheiten mit „Im Export“ in Szenenlage, ohne
// Inlays, Feinheit normal. Leere Szene → leeres Modell. 1.1: Teile einer importierten Baugruppe kommen ohne „Im Export“
// (import/einfuegen.ts) – eine Baugruppe (Druckkopf: 2 500 Körper) einzeln zu vernetzen sprengte beim Speichern den
// Speicher, und sie ist Bezug, kein Druckteil. Ein eingeschaltetes Teil gehört dazu wie jedes andere.
// 1.4: Nicht-gespiegelte Einzelteile, die dasselbe Handle (oder Netz) mehrfach nutzen (Komponenten-Instanzen!),
// werden nur 1× vernetzt und 1× als <object> im 3MF abgelegt, jede Platzierung als <item transform="..."/>.
export async function slicerNetz(szene: Szene): Promise<Uint8Array> {
  const objekte = objekteVon(szene, null);
  const plan = exportEinheiten(objekte as ReadonlyMap<string, EinheitObjekt>, { ids: null });
  if (plan.einheiten.length === 0) return dreiMf([]);

  const teil = (id: string) => objekte.get(id) as Teil;
  const handleAnzahl = new Map<Handle, number>();
  const netzAnzahl = new Map<object, number>();
  for (const e of plan.einheiten) {
    if (e.teile.length !== 1) continue;
    const t = teil(e.teile[0]);
    if (det3(t.platzierung) <= 1e-9) continue;
    if (t.art === "koerper") handleAnzahl.set(t.handle, (handleAnzahl.get(t.handle) ?? 0) + 1);
    else netzAnzahl.set(t.netz, (netzAnzahl.get(t.netz) ?? 0) + 1);
  }

  const netzCache = new Map<Handle, Promise<{ positionen: Float32Array; indizes: Uint32Array }>>();
  const vernetzen = (handle: Handle) => {
    let p = netzCache.get(handle);
    if (!p) {
      p = k().anfrage("tessellieren", { handle, qualitaet: "export" });
      netzCache.set(handle, p);
    }
    return p;
  };

  const dreiMfObjekte: NetzTeil[] = [];
  const items: DreiMfItem[] = [];
  const handleObjIdx = new Map<Handle, number>();
  const netzObjIdx = new Map<object, number>();

  for (const e of plan.einheiten) {
    if (e.teile.length === 1) {
      const t = teil(e.teile[0]);
      if (det3(t.platzierung) > 1e-9) {
        if (t.art === "koerper" && (handleAnzahl.get(t.handle) ?? 0) >= 2) {
          let idx = handleObjIdx.get(t.handle);
          if (idx === undefined) {
            const lokal = await vernetzen(t.handle);
            idx = dreiMfObjekte.length;
            dreiMfObjekte.push({ name: e.name, positionen: lokal.positionen, indizes: lokal.indizes });
            handleObjIdx.set(t.handle, idx);
          }
          items.push({ objektIndex: idx, matrix: t.platzierung });
          continue;
        }
        if (t.art === "netz" && (netzAnzahl.get(t.netz) ?? 0) >= 2) {
          let idx = netzObjIdx.get(t.netz);
          if (idx === undefined) {
            idx = dreiMfObjekte.length;
            dreiMfObjekte.push({ name: e.name, positionen: t.netz.positionen, indizes: t.netz.indizes });
            netzObjIdx.set(t.netz, idx);
          }
          items.push({ objektIndex: idx, matrix: t.platzierung });
          continue;
        }
      }
    }
    // Einmalige Einheit, Verbundeinheit oder gespiegelt → in Weltlage backen, <item> ohne transform
    const stuecke: { positionen: Float64Array; indizes: Uint32Array }[] = [];
    for (const id of e.teile) {
      const t = teil(id);
      const lokal = t.art === "netz" ? t.netz : await vernetzen(t.handle);
      stuecke.push(netzInLage(lokal.positionen, lokal.indizes, t.platzierung));
    }
    const v = stuecke.length === 1 ? stuecke[0] : verketten(stuecke);
    const idx = dreiMfObjekte.length;
    dreiMfObjekte.push({ name: e.name, positionen: v.positionen, indizes: v.indizes });
    items.push({ objektIndex: idx });
  }
  return dreiMfInstanziert(dreiMfObjekte, items);
}

// Kurzschnittstelle (Tests): nur die Bytes, Szenenlage wie übergeben
export async function exportDaten(format: ExportFormat, teile: readonly SzObjekt[] = exportKoerper(), signal?: AbortSignal): Promise<Uint8Array> {
  if (teile.length === 0) throw fehlerEingabe(NICHTS_ZU_EXPORTIEREN);
  return (await exportErstellen(format, teile, { signal })).daten;
}

// Größe für die Meldung: „812 B“, „37,4 kB“, „1,2 MB“
export function groesseText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${zahl(bytes / 1000, 1)} kB`;
  return `${zahl(bytes / 1e6, 1)} MB`;
}

// Meldungszeile nach dem Export: Ort und Größe, dann die Hinweise (Pause/Farbwechsel, Lage …) und die Warnungen
export function exportMeldung(e: Pick<ExportErgebnis, "dateien" | "hinweise" | "warnungen">, ort: string): string {
  const bytes = e.dateien.reduce((s, d) => s + d.daten.byteLength, 0);
  const teile = [`${ort} (${groesseText(bytes)})`];
  const nurHinweise = e.hinweise.filter((h) => !e.warnungen.includes(h));
  teile.push(...nurHinweise);
  if (e.warnungen.length) teile.push(`⚠ ${e.warnungen.join(" · ⚠ ")}`);
  return teile.join(" · ");
}

// Datei → Exportieren (Strg+E): Dialog mit Format, Umfang, Einheit, Flach legen, Feinheit, Dateien (export/befehl.ts)
export function exportAnmelden() {
  ausfuehrungSetzen("datei.exportieren", exportBefehl);
  zeichnungAnmelden();
}
