// Eurorack-Panel – Bau, Befehl „Eurorack-Panel“ (druck.eurorack) und Erzeuger „eurorack-panel“ v1 über den
// Erzeuger-Rahmen.
//
// Bau (kein neuer Kernbedarf): Platte als Quader in Drucklage, Kantenfase an den 4 Frontkanten am nackten Quader,
// Rippen in EINEM `vereinen`, dann EIN `abziehen` mit allen Werkzeugen (Befestigung als Langloch über den Rundquader
// aus dem Werkzeugbau bzw. Zylinder, Bauteil-Löcher samt Lochfase als bohrgeometrie-Segmente). Jeder Zwischenstand ist ein Eintrag
// im Teil-Cache – gleiche Teile ohne Kernaufruf, Handle-Eigentum wie überall. Der Endkörper muss gültig sein und
// genau einen Körper haben.
//
// Der Befehl hat drei Schritte: 1 Panel (TE ⇥ Dicke ⇥ Rippe ⇥ Abzug, Vorlage/Rippen/Löcher), 2 Bauteile setzen
// (Schleife: Klick oder X ⇥ Y, Tasten k/p/⇧p/d/l/⇧l/s/o, r Drehung, n Raster, Rücktaste, Aufnehmen), 3 Zusammenfassung.
// Der gemeinsame Ablauf (erzeuger/ablauf.ts) fragt nur Felder und Gruppen ohne Punkte – darum führt dieser Befehl
// seinen Dialog selbst und nutzt vom Rahmen die Bausteine: Start-Parameter („zuletzt benutzt“), Satz-Auflösung, Teile-Zuordnung, Übernehmen als EIN Schritt (uebernahmeBauen + Merkmale) und den Teil-Cache. Die
// Vorschau rechnet im Hintergrund („neueste gewinnt“, befehle/vorschau.ts), die nächste Frage kommt sofort.
// Fern erzeuger.setzen und Umschalt+E laufen über den Rahmen (EURORACK.fragen: die Panel-Maße); mit dem kleinen Haken
// ErzeugerDef.lauf öffnen Umschalt+E und „Parameter ändern“ diesen Dialog.
//
// Lage: Der Körper entsteht in Drucklage (Front bei z = 0 auf den Boden), die Platzierung ist eine reine
// Verschiebung. Gesetzt wird in der Arbeitslage (Front oben) – nur als Vorschau-Matrix P·A; ein Klick p gilt, wenn
// starrInvers(P·A)·p auf der Front liegt (|z'| < 1e-3), sonst „neben dem Panel“.

import { infoVon, lokaleHuelleFertig } from "../app/infos.ts";
import { hilfslinien, konstruktionsEbene, vorschauErsetzt, vorschauKoerper, vorschauMatrix } from "../app/hilfen.ts";
import { Abbruch, type Anforderung, type Antwort, type Feld, type InfoZeile, type Kontext, meldung, type Punkt, type WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, type Befehl, befehl, skriptSetzen } from "../befehle/register.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import { type Box, huelle } from "../daten/ablage.ts";
import { zahl as mm } from "../daten/normteile.ts";
import { erzeugerAusfuehrung, satzPruefen, startParameter, teileZuordnen, type Uebernahme, uebernahmeBauen } from "../erzeuger/ablauf.ts";
import { bearbeitbar, erzeugerAnmelden, erzeugerDef } from "../erzeuger/registry.ts";
import { type SatzAufloesung, satzAufloesen } from "../erzeuger/satz.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef, Fragen, PlanErgebnis } from "../erzeuger/typen.ts";
import { zugabeFeld } from "../befehle/zugaben.ts";
import { type Ebene, type Handle, KernFehler, type KernV2, type Matrix4, type Tag, type Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type Szene, type SzObjekt } from "../szene/szene.ts";
import { vorgabenMerken } from "../zustand/einstellungen.ts";
import { starrInvers } from "./bohrgeometrie.ts";
import {
  arbeitslage,
  type Bauteil,
  bauteileLesen,
  bauteileText,
  bauteilMasse,
  BAUTEILE_MAX,
  DREHUNGEN,
  type Drehung,
  EURORACK_ART,
  EURORACK_BEFEHL,
  EURORACK_NAME,
  EURORACK_SKRIPT,
  EURORACK_TYPEN,
  eurorackKurz,
  eurorackPlan,
  type EurorackParameter,
  type EurorackPlan,
  EURORACK_VERSION,
  eurorackMigrieren,
  EurorackSchema,
  eurorackVorgaben,
  geistLinien,
  hilfslinienPanel,
  KEINE_BAUTEILE,
  type Linie2,
  LOCH_VORGABE,
  type PanelMasse,
  pruefen,
  RASTER_WAHL,
  type RasterWahl,
  rasterFang,
  TYP_INFO,
  type BauteilTyp,
  type Vorlage,
  vorlageAnwenden,
  VORLAGEN,
} from "./eurorack-layout.ts";
import { anwenden, einheit, matMal, richtungAnwenden, verschiebung } from "./mathe.ts";
import { merkmaleUebernehmen } from "./merkmale.ts";
import { kantenInEbene } from "./rundrechteck.ts";
import { type BauHilfe, type Sitzung, type TeilCache, type Werkzeugbau, werkzeugbauFuer } from "./werkzeugbau.ts";
import { tr } from "../sprache/sprache.ts";

const DRUCK_OBEN: Vec3 = [0, 0, 1]; // lokal = Drucklage (der Export legt ein von Hand gedrehtes Panel wieder so)
const VOR_FRONT = 0.05; // Hilfslinien 0,05 vor der Front
const AUF_FRONT = 1e-3; // Klick gilt auf der Front, wenn |z'| darunter liegt
const RUHE_MS = 300; // getippte Werte: Kern erst nach dieser Ruhezeit
const SZENE_LUECKE = 5; // neues Panel rechts neben der Szene
const AUTO_NAME = (te: number) => `${EURORACK_NAME} ${te} TE`;

// ── Bau ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface EurorackHandles {
  platte: Handle; // mit Kantenfase
  basis: Handle; // Platte ∪ Rippen
  panel: Handle;
}

const schluessel = (art: string, daten: unknown) => `eurorack:${art}|${JSON.stringify(daten)}`;
const kernFehler = (text: string) => new KernFehler({ code: "geometrie_fehlgeschlagen", text });

// Alle Stände (Tests messen daran); jeder Wert ist ein Cache-Eintrag
export async function eurorackTeileBauen(kern: KernV2, pl: EurorackPlan, o: { cache: TeilCache; signal?: AbortSignal }): Promise<EurorackHandles> {
  const { cache } = o;
  const m = pl.masse;
  const opt = (h: BauHilfe) => ({ signal: h.signal ?? o.signal });
  const roh = await cache.werkzeug(pl.platte);
  // Kantenfase am nackten Quader, vor jedem Boolean: genau die 4 Linienkanten der Front (z = 0)
  const platte =
    m.kantenFase > 0
      ? await cache.teil(schluessel("platte", [pl.platte, m.kantenFase]), async (h) => {
          const kanten = kantenInEbene(await kern.anfrage("info", { handle: roh }, opt(h)), { ursprung: [0, 0, 0], normale: [0, 0, 1] });
          if (kanten.length !== 4) throw kernFehler(tr`Kantenfase: ${kanten.length} Frontkanten statt 4`);
          const r = await kern.anfrage("fase", { koerper: roh, kanten, breite: m.kantenFase }, opt(h));
          h.belegen?.(r.koerper);
          return r.koerper;
        })
      : roh;
  const balken = await Promise.all(pl.balken.map((w) => cache.werkzeug(w)));
  const basis = balken.length
    ? await cache.teil(schluessel("basis", [pl.platte, m.kantenFase, pl.balken]), async (h) => {
        const r = await kern.anfrage("boolean", { art: "vereinen", ziel: platte, werkzeuge: balken }, opt(h));
        h.belegen?.(r.koerper);
        return r.koerper;
      })
    : platte;
  const werkzeuge = await Promise.all(pl.werkzeuge.map((w) => cache.werkzeug(w)));
  const panel = await cache.teil(schluessel("panel", [pl.platte, m.kantenFase, pl.balken, pl.werkzeuge]), async (h) => {
    const r = await kern.anfrage("boolean", { art: "abziehen", ziel: basis, werkzeuge }, opt(h));
    h.belegen?.(r.koerper);
    const i = await kern.anfrage("info", { handle: r.koerper }, opt(h));
    if (!i.gueltig || i.koerper !== 1 || !(i.volumen > 0)) throw kernFehler(tr`Eurorack-Panel: ${!i.gueltig ? tr("ungültiger Körper") : tr`${i.koerper} Körper statt einem`}`);
    return r.koerper;
  });
  return { platte, basis, panel };
}

// Volumen statt Gewicht
export const volumenText = (pl: EurorackPlan): string => `${mm(pl.soll.volumen / 1000)} cm³`;

// ErzeugerDef.bauen: ein Teil „panel“ in Drucklage
export async function eurorackBauen(kern: KernV2, pl: EurorackPlan, o: BauOptionen): Promise<BauErgebnis> {
  const h = await eurorackTeileBauen(kern, pl, { cache: o.cache, signal: o.signal });
  return {
    teile: [{ rolle: "panel", name: AUTO_NAME(pl.masse.te), handle: h.panel, anordnung: pl.anordnung, druckOben: [...DRUCK_OBEN], druckbar: true }],
    info: [{ name: tr("Volumen"), wert: volumenText(pl) }],
    hinweise: [],
  };
}

// ── Fragen für den gemeinsamen Ablauf (Umschalt+E, „Parameter ändern“ ohne den Haken): nur die Panel-Maße ──────

const RIPPEN_OPTIONEN = [
  { wert: "rahmen", name: tr("Rahmen"), hinweis: tr("Längs- und Querrippen wie eine Blindplatte, ohne Bauteile mit Mittelrippe") },
  { wert: "seiten", name: tr("Seiten"), hinweis: tr("nur die beiden Längsrippen") },
  { wert: "aus", name: tr("aus"), hinweis: tr("glatte Platte") },
];
const LOCH_OPTIONEN = [
  { wert: "langloch", name: tr("Langloch"), hinweis: tr("2,4 waagrecht – gleicht die Teilung aus") },
  { wert: "rund", name: tr("rund"), hinweis: tr("rundes Loch Ø 3,2 + Zugabe") },
];

// TE höchstens: ein ganzes 104-TE-Rack (Schema)
const TE_MAX = 104;
function panelFelder(p: EurorackParameter, leer: boolean): Feld[] {
  const zl = (f: Feld & { id: keyof EurorackParameter }): Feld => ({ ...f, ...(leer && { wert: p[f.id] as number, leer: p[f.id] as number }) });
  const seite = (abschnitt: string, f: Feld): Feld => ({ ort: "seite", abschnitt, ...f });
  return [
    zl({ id: "te", name: "TE", min: 2, max: TE_MAX }),
    zl({ id: "dicke", name: tr("Dicke"), einheit: "mm", min: 1.6, max: 4 }),
    zl({ id: "rippenHoehe", name: tr("Rippe"), einheit: "mm", min: 0, max: 8 }),
    zl({ id: "abzug", name: tr("Abzug"), einheit: "mm", min: 0, max: 1 }),
    { ...zugabeFeld("loch", leer ? p.zugabe : undefined), id: "zugabe", name: "Loch (Ø)" },
    seite(tr("Fasen"), { id: "kantenFase", name: tr("Kantenfase"), einheit: "mm", min: 0, max: 1, schritt: 0.1, ...(leer && { wert: p.kantenFase }) }),
    seite(tr("Fasen"), { id: "lochFase", name: tr("Lochfase"), einheit: "mm", min: 0, max: 0.6, schritt: 0.1, ...(leer && { wert: p.lochFase }) }),
  ];
}
function panelGruppen(p: EurorackParameter, vorlage: Vorlage | null, mitVorlage: boolean): WahlGruppe[] {
  const g: WahlGruppe[] = [
    { id: "rippen", name: tr("Rippen"), ort: "seite", abschnitt: tr("Platte"), optionen: RIPPEN_OPTIONEN.map((o) => ({ ...o, an: p.rippen === o.wert })) },
    { id: "loecher", name: tr("Löcher"), ort: "seite", abschnitt: tr("Platte"), optionen: LOCH_OPTIONEN.map((o) => ({ ...o, an: p.loecher === o.wert })) },
  ];
  if (!mitVorlage) return g;
  const namen: Record<Vorlage, [string, string]> = {
    leer: ["leer", tr("ohne Bauteile, dann setzen")],
    blindplatte: [tr("Blindplatte"), tr("Rahmen mit Mittelrippe – Enter übernimmt sofort")],
    probeleiste: [tr("Probeleiste"), tr("6 TE mit LED 3, LED 5, Klinke, M7 und Kippschalter – Lochmaße prüfen")],
  };
  return [{ id: "vorlage", name: tr("Vorlage"), ort: "seite", abschnitt: tr("Panel"), optionen: VORLAGEN.map((v) => ({ wert: v, name: namen[v][0], hinweis: namen[v][1], an: vorlage === v })) }, ...g];
}

export function eurorackFragen(p: EurorackParameter): Fragen {
  return {
    felder: panelFelder(p, false), // der Rahmen setzt wert/an aus den Parametern (fragenMitWerten)
    gruppen: panelGruppen(p, null, false),
    info: [{ name: tr("Bauteile"), wert: tr("setzen und verschieben: Panel wählen, dann „Eurorack-Panel“ (Leertaste „euro“)") }],
  };
}

// ── Erzeuger ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type EurorackDef = ErzeugerDef<EurorackParameter, EurorackPlan> & {
  kurz(p: EurorackParameter): string; // Eigenschaften-Zeile (erzeugerKurz)
  lauf(k: Kontext, o: { bearbeite?: string }): Promise<void>; // eigener Dialog (Haken des Rahmens)
};

export const EURORACK: EurorackDef = {
  art: EURORACK_ART,
  version: EURORACK_VERSION,
  befehl: EURORACK_BEFEHL,
  name: EURORACK_NAME,
  schema: EurorackSchema,
  vorgaben: eurorackVorgaben,
  migrieren: eurorackMigrieren,
  plan: eurorackPlan,
  bauen: eurorackBauen,
  fragen: eurorackFragen,
  kurz: eurorackKurz,
  lauf: (k, o) => eurorackLauf(k, o),
};
const DEF = EURORACK as unknown as BeliebigerErzeuger;

// ── Bau im Befehl (wie der Rahmen: Sitzung im Teil-Cache, eigene Handles nach der Eigentumsregel) ────────────────────────

interface Bau {
  ergebnis: BauErgebnis;
  sitzung: Sitzung;
  eigene: Set<Handle>; // außerhalb des Caches (Ergebnis ohne Cache, Zwischenstände)
  plan: EurorackPlan;
}

async function bauen(k: Kontext, wb: Werkzeugbau, plan: EurorackPlan): Promise<Bau> {
  const sitzung = wb.sitzung();
  const eigene = new Set<Handle>();
  const belegen = (h: Handle) => {
    k.belegen(h);
    eigene.add(h);
  };
  try {
    const ergebnis = await eurorackBauen(k.kern, plan, { signal: k.signal, cache: sitzung, belegen });
    const aus = new Set(ergebnis.teile.map((t) => t.handle));
    for (const h of aus) if (!wb.hat(h)) belegen(h);
    const zwischen = [...eigene].filter((h) => !aus.has(h) && !wb.hat(h));
    for (const h of zwischen) eigene.delete(h);
    void wb.freigeben(zwischen).catch(() => {});
    return { ergebnis, sitzung, eigene, plan };
  } catch (e) {
    sitzung.abgeben();
    void wb.freigeben([...eigene].filter((h) => !wb.hat(h))).catch(() => {});
    throw e;
  }
}
function bauVerwerfen(wb: Werkzeugbau, b: Bau) {
  b.sitzung.abgeben();
  void wb.freigeben([...b.eigene].filter((h) => !wb.hat(h))).catch(() => {});
}
function bauUebernommen(wb: Werkzeugbau, b: Bau, inSzene: ReadonlySet<Handle>) {
  b.sitzung.uebernehmen(inSzene);
  void wb.freigeben([...b.eigene].filter((h) => !inSzene.has(h) && !wb.hat(h))).catch(() => {});
}

function tagsAbfrage(k: Kontext): (h: Handle) => Promise<Set<Tag>> {
  const gemerkt = new Map<Handle, Promise<Set<Tag>>>();
  return (h) => {
    let t = gemerkt.get(h);
    if (!t) {
      t = k.kern.anfrage("info", { handle: h }, { signal: k.signal }).then((i) => new Set<Tag>([...i.flaechen.map((f) => f.tag), ...i.kanten.map((x) => x.tag)]));
      gemerkt.set(h, t);
    }
    return t;
  };
}

// Freier Name „Eurorack-Panel 8 TE“, sonst „… 2“, „… 3“
function freierName(s: Szene, name: string, ohne: string): string {
  const namen = new Set([...s.objekte.values()].filter((o) => o.id !== ohne).map((o) => o.name));
  if (!namen.has(name)) return name;
  let n = 2;
  while (namen.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

// ── Lage ──────────────────────────────────────────────────────────────────────────────────────────────────────

// Hülle der sichtbaren Körper in der Welt (Ecken der lokalen Hülle durch die Platzierung)
async function szenenHuelle(k: Kontext): Promise<Box | null> {
  const boxen: Box[] = [];
  for (const o of k.zustand().szene.objekte.values()) {
    if (o.art !== "koerper" || !o.sichtbar) continue;
    // 1.1: gemerkte Hülle bzw. Info je Handle (app/infos.ts) – nicht je Lauf alle Infos neu
    const i = lokaleHuelleFertig(o.handle) ?? (await infoVon(o.handle));
    k.signal.throwIfAborted();
    if (![...i.min, ...i.max].every(Number.isFinite)) continue;
    const ecken: Vec3[] = [];
    for (const x of [i.min[0], i.max[0]]) for (const y of [i.min[1], i.max[1]]) for (const z of [i.min[2], i.max[2]]) ecken.push(anwenden(o.platzierung, [x, y, z]));
    boxen.push({ min: [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a]))) as Vec3, max: [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a]))) as Vec3 });
  }
  return boxen.length ? huelle(boxen) : null;
}

// Frontebene in der Welt (Konstruktionsebene in Schritt 2): Ursprung = Panel (0 | 0), Normale aus der Front heraus
export function frontEbene(m: Pick<PanelMasse, "B" | "t" | "h">, platz: Matrix4): Ebene {
  const M = matMal(platz, arbeitslage(m));
  return { ursprung: anwenden(M, [m.B, 0, 0]), normale: einheit(richtungAnwenden(M, [0, 0, -1])), xRichtung: einheit(richtungAnwenden(M, [-1, 0, 0])) };
}
// Klickpunkt (Welt) → Panel-Koordinaten, wenn er auf der Front liegt; sonst null
export function panelPunkt(m: Pick<PanelMasse, "B" | "t" | "h">, platz: Matrix4, p: Vec3): [number, number] | null {
  const inv = starrInvers(matMal(platz, arbeitslage(m)));
  if (!inv) return null;
  const q = anwenden(inv, p);
  return Math.abs(q[2]) < AUF_FRONT ? [m.B - q[0], q[1]] : null;
}
// Panel-Polylinien (2D) → Welt, 0,05 vor der Front
const linienWelt = (m: Pick<PanelMasse, "B" | "t" | "h">, platz: Matrix4, linien: readonly Linie2[]): Vec3[][] => {
  const M = matMal(platz, arbeitslage(m));
  return linien.map((l) => l.map(([x, y]) => anwenden(M, [m.B - x, y, -VOR_FRONT])));
};

// ── Der Befehl ────────────────────────────────────────────────────────────────────────────────────────────────

interface Stand {
  p: EurorackParameter;
  plan: EurorackPlan;
  info: InfoZeile[];
  hinweise: string[];
}

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const istAbbruch = (e: unknown, k: Kontext) => k.signal.aborted || e instanceof Abbruch || (e as { code?: unknown } | null)?.code === "abgebrochen";

type Start = { ziel: SatzAufloesung | null; objekt: Extract<SzObjekt, { art: "koerper" }> | null; p: EurorackParameter; migriert: boolean };
function laufStart(k: Kontext, bearbeite?: string): Start | { grund: string } {
  if (bearbeite === undefined) {
    // „zuletzt benutzt“ gilt für die Panel-Werte; ein neues Panel beginnt immer ohne Bauteile (der gemeinsame Lauf
    // merkt sich beim Bearbeiten über Umschalt+E alle Parameter samt Liste)
    return { ziel: null, objekt: null, p: { ...(startParameter(DEF) as EurorackParameter), bauteile: KEINE_BAUTEILE }, migriert: false };
  }
  const szene = k.zustand().szene;
  const o = szene.objekte.get(bearbeite);
  const b = bearbeitbar(o, EURORACK_ART);
  if (!b.ok) return { grund: b.grund };
  const ziel = satzPruefen(satzAufloesen(szene, bearbeite), DEF);
  return { ziel, objekt: ziel.objekt, p: b.p as EurorackParameter, migriert: b.migriert };
}

const OHNE_LISTE = (p: EurorackParameter) => {
  const { bauteile: _b, ...rest } = p;
  void _b;
  return rest;
};

// Neu oder bearbeiten mit dem Dialog in drei Schritten. Ein Schritt bei Enter in der Zusammenfassung, nichts bei Esc.
export async function eurorackLauf(k: Kontext, o: { bearbeite?: string } = {}): Promise<void> {
  const start = laufStart(k, o.bearbeite);
  if ("grund" in start) {
    meldung.value = { text: start.grund, art: "info" };
    return;
  }
  const { ziel, objekt } = start;
  const wb = werkzeugbauFuer(k);
  const planen = (q: EurorackParameter): PlanErgebnis<EurorackPlan> => {
    try {
      return eurorackPlan(q);
    } catch (e) {
      return { ok: false, fehler: fehlerText(e) };
    }
  };
  const standAus = (q: EurorackParameter, r: Extract<PlanErgebnis<EurorackPlan>, { ok: true }>): Stand => ({ p: q, plan: r.plan, info: r.info ?? [], hinweise: r.hinweise ?? [] });

  let p = start.p;
  let st: Stand | null = null;
  let grund: string | null = null;
  {
    const r = planen(p);
    if (r.ok) st = standAus(p, r);
    else grund = r.feld ? `${r.feld}: ${r.fehler}` : r.fehler;
  }
  const startText = JSON.stringify(start.p);
  const wieVorher = (q: EurorackParameter) => ziel !== null && !start.migriert && JSON.stringify(q) === startText;

  // Platz: bearbeiten = Platzierung des Objekts; neu = rechts neben der Szene (Hülle im Hintergrund gemessen) bzw. ohne
  // ohne Szene mittig um den Ursprung
  let box: Box | null | undefined = objekt ? null : undefined;
  const platz = (m: PanelMasse): Matrix4 => (objekt ? objekt.platzierung : box ? verschiebung([box.max[0] + SZENE_LUECKE, box.min[1], 0]) : verschiebung([-m.B / 2, -m.H / 2, 0]));
  const boxFertig: Promise<void> = objekt
    ? Promise.resolve()
    : szenenHuelle(k).then(
        (b) => {
          box = b;
          neuZeigen();
        },
        () => {
          box = null;
        },
      );

  // Vorschau: Arbeitslage P·A; beim Bearbeiten ohne Änderung das Objekt selbst (kein Bau)
  let gezeigt: { handle: Handle; m: PanelMasse } | null = null;
  const zeigenHandle = (handle: Handle | null, m: PanelMasse | null) => {
    if (handle === null || !m) {
      gezeigt = null;
      vorschauKoerper.value = null;
      vorschauMatrix.value = null;
      vorschauErsetzt.value = null;
      return;
    }
    gezeigt = { handle, m };
    vorschauErsetzt.value = objekt?.id ?? null;
    vorschauMatrix.value = matMal(platz(m), arbeitslage(m));
    vorschauKoerper.value = handle;
  };
  let bauFehler: string | null = null;
  const v = new Vorschau<Stand, Bau>(
    (s) => bauen(k, wb, s.plan),
    (b) => bauVerwerfen(wb, b),
  );
  v.onAenderung = (s) => {
    if (s.ergebnis) zeigenHandle(s.ergebnis.ergebnis.teile[0].handle, s.ergebnis.plan.masse);
    bauFehler = s.fehler && !s.veraltet && !k.signal.aborted ? s.fehler.message : null;
  };
  const vorschauAnstossen = () => {
    if (!st) return;
    if (wieVorher(st.p) && objekt) {
      v.verwerfen();
      zeigenHandle(objekt.handle, st.plan.masse);
    } else v.setze(st);
  };

  // Hilfslinien: fest (Panel, Zonen, Schraubköpfe, Bauteile) + Geist an der Maus
  let feste: Vec3[][] = [];
  const linienSetzen = (geist: Linie2[] = []) => {
    if (!st) return;
    const m = st.plan.masse;
    hilfslinien.value = geist.length ? [...feste, ...linienWelt(m, platz(m), geist)] : feste;
  };
  let schritt: 1 | 2 | 3 = 1;
  const ebeneVorher = konstruktionsEbene.peek();
  function neuZeigen() {
    if (gezeigt) zeigenHandle(gezeigt.handle, gezeigt.m);
    if (st && schritt > 1) {
      const m = st.plan.masse;
      feste = linienWelt(m, platz(m), hilfslinienPanel(m, st.plan.bauteile));
      konstruktionsEbene.value = frontEbene(m, platz(m));
      linienSetzen();
    }
  }

  let ruhe: ReturnType<typeof setTimeout> | null = null;
  const ruheAus = () => {
    if (ruhe !== null) clearTimeout(ruhe);
    ruhe = null;
  };
  k.amEnde(() => {
    ruheAus();
    v.verwerfen();
    zeigenHandle(null, null);
    hilfslinien.value = [];
    konstruktionsEbene.value = ebeneVorher;
  });

  // Neue Parameter prüfen (Schema + Plan); bei Erfolg übernehmen und die Vorschau anstoßen
  const setzen = (q: unknown): string | null => {
    const r = EurorackSchema.safeParse(q);
    if (!r.success) {
      const i = r.error.issues[0];
      return `${i?.path.length ? `${String(i.path[0])}: ` : ""}${i?.message ?? tr("ungültig")}`;
    }
    const pl = planen(r.data);
    if (!pl.ok) return pl.feld ? `${pl.feld}: ${pl.fehler}` : pl.fehler;
    p = r.data;
    st = standAus(p, pl);
    bauFehler = null;
    vorschauAnstossen();
    if (schritt > 1) neuZeigen();
    return null;
  };

  if (objekt && st) zeigenHandle(objekt.handle, st.plan.masse);
  else vorschauAnstossen();

  // Zustand von Schritt 2
  let vorlage: Vorlage | null = objekt ? null : "leer";
  let typ: BauteilTyp = "klinke";
  let drehung: Drehung = 0;
  let raster: RasterWahl = "2.54";
  let lochD = LOCH_VORGABE;
  let aufgenommen: { bauteil: Bauteil; index: number } | null = null;
  let letzte: string[] = []; // Warnungen des zuletzt gesetzten Bauteils
  const liste = (): Bauteil[] => (st ? st.plan.bauteile.map((b) => b.bauteil) : bauteileLesen(p.bauteile));

  const typText = () => (typ === "loch" ? tr`Freies Loch Ø ${mm(lochD)}` : TYP_INFO[typ].name);
  const infoBasis = (): InfoZeile[] => [...(st?.info ?? []), ...(ziel?.hinweise ?? []).map((wert) => ({ wert })), ...(bauFehler ? [{ name: tr("Vorschau"), wert: bauFehler }] : [])];

  // Bauteil an (x, y) setzen (geprüft); das aufgenommene kommt an seinen alten Platz in der Liste
  const bauteilSetzen = (x: number, y: number): string | null => {
    if (!st) return tr("Erst gültige Panel-Maße");
    const kandidat: Bauteil = typ === "loch" ? { typ, x, y, drehung, d: lochD } : { typ, x, y, drehung };
    const l = liste();
    if (!aufgenommen && l.length >= BAUTEILE_MAX) return tr`Höchstens ${BAUTEILE_MAX} Bauteile`;
    const pr = pruefen(st.plan.masse, st.plan.bauteile, kandidat);
    if (!pr.ok) return pr.grund;
    const neu = [...l];
    neu.splice(aufgenommen ? Math.min(aufgenommen.index, neu.length) : neu.length, 0, kandidat);
    const g = setzen({ ...p, bauteile: bauteileText(neu) });
    if (g) return g;
    letzte = pr.warnungen;
    aufgenommen = null;
    return null;
  };

  const abschluss = async (): Promise<boolean> => {
    if (wieVorher(p)) return true; // bearbeitet ohne Änderung – kein Schritt
    if (!st) {
      k.ablehnen(grund ?? tr("Mit diesen Werten geht es nicht – erst ein Feld ändern"));
      return false;
    }
    const s = st;
    let bau: Bau;
    try {
      await v.untaetig();
      await boxFertig;
      bau = v.passtZu(s) ? v.uebernehmen()! : await bauen(k, wb, s.plan);
    } catch (e) {
      if (istAbbruch(e, k)) throw e;
      k.ablehnen(tr`${EURORACK_NAME} ging nicht: ${fehlerText(e)}`);
      return false;
    }
    const P = platz(s.plan.masse);
    const ergebnis: BauErgebnis = { ...bau.ergebnis, teile: bau.ergebnis.teile.map((t) => ({ ...t, anordnung: P })) };
    const u = await uebernehmenPanel(s, { ...bau, ergebnis });
    const hinweise = [...s.hinweise, ...u.hinweise];
    if (hinweise.length) meldung.value = { text: hinweise.join(" · "), art: "info" };
    if (k.quelle === "nutzer") {
      try {
        vorgabenMerken(EURORACK_BEFEHL, OHNE_LISTE(s.p)); // „zuletzt benutzt“ ohne die Bauteile
      } catch {
        /* nicht gemerkt */
      }
    }
    return true;
  };

  // Übernehmen wie der Rahmen: Zustand bauen (Merkmale nachrechnen), EIN Schritt, Bau-Handles nach Eigentum
  async function uebernehmenPanel(s: Stand, bau: Bau): Promise<Uebernahme> {
    const z = ziel;
    let u: Uebernahme;
    try {
      u = await merkmaleUebernehmen(k, teileZuordnen(z, bau.ergebnis.teile).liste, bau.ergebnis, (erg) => uebernahmeBauen(k.zustand(), DEF, s.p, erg, z, tagsAbfrage(k)));
      // Neue Panels heißen „Eurorack-Panel 8 TE“ (der Rahmen nummeriert „… 1“); bearbeitete behalten ihren Namen
      if (!z)
        for (const id of u.neu) {
          const x = u.zustand.szene.objekte.get(id);
          if (x) u = { ...u, zustand: { ...u.zustand, szene: mitObjekt(u.zustand.szene, { ...x, name: freierName(u.zustand.szene, AUTO_NAME(s.p.te), id) }) } };
        }
    } catch (e) {
      bauVerwerfen(wb, bau);
      throw e;
    }
    try {
      k.uebernehmen(`${AUTO_NAME(s.p.te)}${z ? " bearbeiten" : ""}`, u.zustand);
    } catch (e) {
      bauVerwerfen(wb, bau);
      throw e;
    }
    const inSzene = new Set<Handle>();
    for (const id of u.geaendert) {
      const x = u.zustand.szene.objekte.get(id);
      if (x?.art === "koerper") {
        inSzene.add(x.handle);
        if (x.basisHandle !== undefined) inSzene.add(x.basisHandle);
      }
    }
    bauUebernommen(wb, bau, inSzene);
    return u;
  }

  for (;;) {
    ruheAus();
    // ── Schritt 1: Panel ──
    if (schritt === 1) {
      const blind = vorlage === "blindplatte";
      const felder = panelFelder(p, true);
      const a = await k.frage({
        hinweis: tr`${EURORACK_NAME}${ziel ? " bearbeiten" : ""} – TE ⇥ Dicke ⇥ Rippe ⇥ Abzug · Enter: ${blind ? tr("Blindplatte übernehmen") : tr("Bauteile setzen")}`,
        punkt: false,
        felder,
        gruppen: panelGruppen(p, vorlage, true),
        fertigErlaubt: true,
        info: infoBasis(),
        ...(grund && { abgelehnt: { grund } }),
        beiEingabe: (w) => {
          ruheAus();
          const q: Record<string, unknown> = { ...p };
          ["te", "dicke", "rippenHoehe", "abzug"].forEach((id, i) => {
            if (typeof w[i] === "number") q[id] = w[i];
          });
          const r = EurorackSchema.safeParse(q);
          if (!r.success) return;
          const pl = planen(r.data);
          if (!pl.ok) return;
          const s = standAus(r.data, pl);
          ruhe = setTimeout(() => {
            ruhe = null;
            v.setze(s);
          }, RUHE_MS);
        },
      });
      grund = null;
      ruheAus();
      // Eine Live-Eingabe, deren Ruhezeit ruheAus() gerade verworfen hat, hat die Vorschau evtl. auf einem Zwischenstand
      // gelassen („fertig“ ruft setzen() nicht auf) – die Vorschau zeigt darum den übernommenen Stand
      if (a.art === "fertig" && st) vorschauAnstossen();
      if (a.art === "werte" || a.art === "fertig") {
        if (a.art === "werte") {
          const q: Record<string, unknown> = { ...p };
          ["te", "dicke", "rippenHoehe", "abzug"].forEach((id, i) => {
            if (i < a.werte.length) q[id] = a.werte[i];
          });
          const g = setzen(q);
          if (g) {
            k.ablehnen(g);
            continue;
          }
        }
        if (!st) {
          k.ablehnen(tr("Mit diesen Werten geht es nicht – erst ein Feld ändern"));
          continue;
        }
        if (vorlage === "blindplatte") {
          if (await abschluss()) return;
          continue;
        }
        schritt = 2;
        neuZeigen();
        continue;
      }
      if (a.art === "feld") {
        const g = setzen({ ...p, [a.feld]: a.wert });
        if (g) k.ablehnen(g);
        continue;
      }
      if (a.art === "wahl" && a.gruppe === "vorlage" && (VORLAGEN as readonly string[]).includes(a.wert)) {
        const g = setzen(vorlageAnwenden(a.wert as Vorlage, p));
        if (g) k.ablehnen(g);
        else vorlage = a.wert as Vorlage;
        continue;
      }
      if (a.art === "wahl" && (a.gruppe === "rippen" || a.gruppe === "loecher")) {
        const g = setzen({ ...p, [a.gruppe]: a.wert });
        if (g) k.ablehnen(g);
        continue;
      }
      k.ablehnen(a.art === "punkt" ? tr("Erst die Panel-Maße – Enter geht zu den Bauteilen") : tr`Option „${"wert" in a ? a.wert : a.art}“ gibt es hier nicht`);
      continue;
    }

    // ── Schritt 2: Bauteile setzen ──
    if (schritt === 2 && st) {
      const s = st;
      const m = s.plan.masse;
      neuZeigen();
      const anzahl = s.plan.bauteile.length;
      const kannZurueck = anzahl > 0 || aufgenommen !== null;
      const felder: Feld[] = [{ name: "X", einheit: "mm" }, { name: "Y", einheit: "mm" }, ...(typ === "loch" ? [{ id: "d", name: "Ø", einheit: "mm" as const, wert: lochD, leer: lochD, min: 1, max: 30 }] : [])];
      const gruppen: WahlGruppe[] = [
        { id: "bauteil", name: tr("Bauteil"), optionen: EURORACK_TYPEN.map((t) => ({ wert: t, name: TYP_INFO[t].name, taste: TYP_INFO[t].taste, an: t === typ })) },
        { id: "drehung", name: tr("Drehung"), taste: "r", optionen: DREHUNGEN.map((d) => ({ wert: String(d), name: `${d}°`, an: d === drehung })) },
        { id: "raster", name: tr("Raster"), taste: "n", optionen: RASTER_WAHL.map((r) => ({ wert: r, name: r === "aus" ? "aus" : `${mm(Number(r))} mm`, an: r === raster, hinweis: tr("nur Klicks rasten ein, Ursprung Panelmitte") })) },
      ];
      const hinweis = aufgenommen
        ? tr`${typText()} aufgenommen – Klick oder X ⇥ Y setzt es · Rücktaste verwirft · Enter legt es zurück`
        : tr`${typText()} setzen – Klick oder X ⇥ Y (mm von links/unten) · Klick auf Bauteil: aufnehmen · Rücktaste: letztes weg · Enter: fertig`;
      const info: InfoZeile[] = [
        { name: tr("Bauteile"), wert: s.plan.bauteile.length ? `${anzahl}${aufgenommen ? tr(" (eins aufgenommen)") : ""}` : tr("noch keine") },
        ...letzte.map((wert) => ({ name: tr("Warnung"), wert })),
        { name: tr("Ansicht"), wert: tr("Draufsicht: Strg+7") },
        ...infoBasis(),
      ];
      const frage: Omit<Anforderung, "beantworten"> = {
        hinweis,
        punkt: true,
        felder,
        fertigErlaubt: true,
        gruppen,
        ...(kannZurueck && { wahl: [{ wert: "zurueck", name: aufgenommen ? tr("Aufgenommenes verwerfen") : tr("Letztes weg"), taste: "Rücktaste" }], rueckgaengig: "zurueck" }),
        info,
        fang: [], // Ansichtsfang und globales Raster aus – der Befehl rastet selbst im Panel-System
        ...(grund && { abgelehnt: { grund } }),
        beiBewegung: (q: Punkt) => {
          const pp = panelPunkt(m, platz(m), q.p);
          if (!pp) return void linienSetzen();
          const [x, y] = rasterFang(pp[0], pp[1], raster, m);
          const b: Bauteil = typ === "loch" ? { typ, x, y, drehung, d: lochD } : { typ, x, y, drehung };
          linienSetzen(geistLinien(bauteilMasse(b, m)));
        },
      };
      const a: Antwort = await k.frage(frage);
      grund = null;
      if (a.art === "punkt") {
        const pp = panelPunkt(m, platz(m), a.punkt.p);
        if (!pp) {
          k.ablehnen(tr("neben dem Panel – auf die Front klicken"));
          continue;
        }
        if (!aufgenommen) {
          const i = s.plan.bauteile.findIndex((b) => Math.hypot(b.bauteil.x - pp[0], b.bauteil.y - pp[1]) < b.r);
          if (i >= 0) {
            if (k.quelle === "fern") {
              k.ablehnen(tr`Dort sitzt schon Bauteil ${i + 1} (${s.plan.bauteile[i].name}) – „zurueck“ nimmt das letzte weg`);
              continue;
            }
            const b = s.plan.bauteile[i].bauteil;
            const rest = liste().filter((_, j) => j !== i);
            const g = setzen({ ...p, bauteile: bauteileText(rest) });
            if (g) {
              k.ablehnen(g);
              continue;
            }
            aufgenommen = { bauteil: b, index: i };
            typ = b.typ;
            drehung = b.drehung;
            if (b.typ === "loch" && b.d !== undefined) lochD = b.d;
            letzte = [];
            continue;
          }
        }
        const [x, y] = rasterFang(pp[0], pp[1], raster, m);
        const g = bauteilSetzen(x, y);
        if (g) k.ablehnen(g);
        continue;
      }
      if (a.art === "werte") {
        if (a.werte.length < 2) {
          k.ablehnen(tr("X und Y tippen (mm von links bzw. unten)"));
          continue;
        }
        if (typ === "loch" && a.werte.length > 2) {
          const d = a.werte[2];
          if (!(d >= 1 && d <= 30)) {
            k.ablehnen(tr("Ø zwischen 1 und 30 mm"));
            continue;
          }
          lochD = d;
        }
        const g = bauteilSetzen(a.werte[0], a.werte[1]); // getippt: exakt, ohne Raster
        if (g) k.ablehnen(g);
        continue;
      }
      if (a.art === "wahl") {
        if (a.gruppe === "bauteil" && (EURORACK_TYPEN as readonly string[]).includes(a.wert)) typ = a.wert as BauteilTyp;
        else if (a.gruppe === "drehung" && DREHUNGEN.some((d) => String(d) === a.wert)) drehung = Number(a.wert) as Drehung;
        else if (a.gruppe === "raster" && (RASTER_WAHL as readonly string[]).includes(a.wert)) raster = a.wert as RasterWahl;
        else if (a.gruppe === undefined && a.wert === "zurueck") {
          if (aufgenommen) aufgenommen = null; // verwerfen: es ist schon aus der Liste
          else if (anzahl > 0) {
            const g = setzen({ ...p, bauteile: bauteileText(liste().slice(0, -1)) });
            if (g) k.ablehnen(g);
          } else k.ablehnen(tr("Noch kein Bauteil gesetzt"));
          letzte = [];
        } else k.ablehnen(tr`Option „${a.wert}“ gibt es hier nicht`);
        continue;
      }
      if (a.art === "fertig") {
        if (aufgenommen) {
          const l = liste();
          l.splice(Math.min(aufgenommen.index, l.length), 0, aufgenommen.bauteil);
          const g = setzen({ ...p, bauteile: bauteileText(l) });
          if (g) {
            k.ablehnen(g);
            continue;
          }
          aufgenommen = null;
        }
        schritt = 3;
        continue;
      }
      k.ablehnen(tr("Klick auf die Front, X ⇥ Y tippen oder Enter"));
      continue;
    }

    // ── Schritt 3: Zusammenfassung ──
    const s = st;
    const info: InfoZeile[] = s
      ? [
          { name: tr("Gedruckt"), wert: tr`${mm(s.plan.masse.B)} × ${mm(s.plan.masse.H)} × ${mm(s.plan.masse.t + s.plan.masse.h)} mm – Front auf den Boden, ohne Stützen` },
          { name: tr("Volumen"), wert: volumenText(s.plan) },
          ...infoBasis(),
        ]
      : infoBasis();
    const a = await k.frage({
      hinweis: tr`${EURORACK_NAME} ${p.te} TE – Enter übernimmt (Drucklage: Front auf den Boden) · Rücktaste: zurück zu den Bauteilen`,
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      wahl: [{ wert: "zurueck", name: tr("Zurück zu den Bauteilen"), taste: "Rücktaste" }],
      rueckgaengig: "zurueck",
      info,
      ...(grund && { abgelehnt: { grund } }),
    });
    grund = null;
    if (a.art === "fertig") {
      if (await abschluss()) return;
      continue;
    }
    if (a.art === "wahl" && a.wert === "zurueck") {
      schritt = 2;
      continue;
    }
    k.ablehnen(tr("Enter übernimmt, Rücktaste geht zurück"));
  }
}

// ── Befehl ─────────────────────────────────────────────────────────────────────────────────────────────────────

// Was ein Starter mitgeben kann: {bearbeite: id} bzw. {setzen} (Fern erzeuger.setzen über den Rahmen)
export async function eurorackAusfuehrung(k: Kontext): Promise<void> {
  const par = typeof k.parameter === "object" && k.parameter !== null ? (k.parameter as { setzen?: unknown; bearbeite?: unknown }) : undefined;
  if (par?.setzen) return erzeugerAusfuehrung(DEF)(k);
  let bearbeite = typeof par?.bearbeite === "string" ? par.bearbeite : undefined;
  if (bearbeite === undefined && !par) {
    // Einstieg (a): genau ein Panel ausgewählt → bearbeiten
    const z = k.zustand();
    const ids = z.auswahl.objekte;
    const o = ids.length === 1 ? z.szene.objekte.get(ids[0]) : undefined;
    if (o?.art === "koerper" && o.erzeuger?.art === EURORACK_ART) bearbeite = o.id;
  }
  return eurorackLauf(k, { bearbeite });
}

// Der Eintrag für befehle/katalog.ts – hier zum Nachschlagen und für Tests
export const EURORACK_KATALOG: Befehl = {
  typ: "baustein",
  kategorie: "vorlagen",
  id: EURORACK_BEFEHL,
  name: EURORACK_NAME,
  suchbegriffe: ["eurorack", "euro", "frontplatte", "panel", "faceplate", "modular", "modul", "synth", "blindplatte", "blank panel", "te", "hp", "klinke", "poti", "jack"],
  gruppe: "erzeuger",
  symbol: "⫼",
  beschreibung: tr("3U-Frontplatte fürs Eurorack-Gehäuse: Breite in TE, Klinken, Potis, LEDs und Schalter per Klick, Rippen, gleich in Drucklage"),
};

let angemeldet = false;
// Einmal nach katalogAnmelden (der Katalog-Eintrag EURORACK_KATALOG muss stehen): Erzeuger ins Register,
// Ausführung und Skript-Hilfe an den Befehl
export function eurorackAnmelden(): void {
  if (angemeldet) return;
  if (!befehl(EURORACK_BEFEHL)) throw new Error(tr`Befehl ${EURORACK_BEFEHL} fehlt im Katalog (befehle/katalog.ts)`);
  angemeldet = true;
  if (!erzeugerDef(EURORACK_ART)) erzeugerAnmelden(EURORACK);
  ausfuehrungSetzen(EURORACK_BEFEHL, eurorackAusfuehrung);
  skriptSetzen(EURORACK_BEFEHL, EURORACK_SKRIPT);
}
