// Frei anordnbare Panels (1.0): reines Layout-Modell ohne DOM. Ein Panel ist ein Bündel von Elementen der Anordnung
// (leisten.ts), z. B. „Eigenschaften“ = rechte Spalte + Exportieren. Panels stehen in Gruppen (mehrere = Reiter); Gruppen
// liegen in einem Dock am Rand (links, rechts, unten – übereinander bzw. nebeneinander) oder schweben frei. Die
// Oberfläche (Panels.tsx) rendert das Layout, misst das Fenster und ruft die Funktionen hier; alles ist unveränderlich.
//
//   Gespeichert je Anordnung im Fach `layout` (leisten.ts panelsRoh): genau das PanelLayout als JSON. Gelesen wird robust
//   (layoutLesen): Unbekanntes fällt weg, doppelte Panels zählen einmal, neue Panels (aus einer späteren Version) kommen an
//   ihren Standardplatz, Größen ohne Zahl gelten als Standard. Größen werden nie gespeichert beschnitten – erst beim
//   Anzeigen auf das Fenster begrenzt (wirksam), damit nach dem Vergrößern des Fensters wieder die eigene Größe gilt.
//   Die Werkbank hat keine Panels (alles schwebt dort als Insel).

import { type Anordnung, ANORDNUNGEN, type Element, type Raster } from "./leisten.ts";
import { tr } from "../../sprache/sprache.ts";

export type PanelAnordnung = Exclude<Anordnung, "werkbank">;
export type PanelId = "werkzeuge" | "szene" | "rezepte" | "eigenschaften" | "teil" | "befehl" | "verlauf" | "messen";
export type Rand = "links" | "rechts" | "unten";
export const RAENDER: readonly Rand[] = ["links", "rechts", "unten"];
// Rahmen-Ort (Rasterfläche) je Rand – „verlauf“ heißt die untere Fläche seit 1.0
export const RAND_ORT = { links: "links", rechts: "rechts", unten: "verlauf" } as const satisfies Record<Rand, string>;

export interface PanelDef {
  id: PanelId;
  name: string;
  elemente: readonly Element[];
  rand: Rand; // Standardplatz
  offen: boolean; // im Standard sichtbar
  fuellt?: true; // nimmt im Dock den freien Platz (sonst so hoch wie sein Inhalt)
}

const def = (id: PanelId, name: string, elemente: readonly Element[], rand: Rand, mehr: { offen?: boolean; fuellt?: true } = {}): PanelDef => ({ id, name, elemente, rand, offen: mehr.offen ?? true, ...(mehr.fuellt ? { fuellt: true as const } : {}) });

// Reihenfolge = Standard-Reihenfolge im Dock
export const PANELS: Readonly<Record<PanelAnordnung, readonly PanelDef[]>> = Object.freeze({
  werkstatt: [
    def("szene", tr("Szene"), ["szene"], "links", { fuellt: true }),
    def("rezepte", tr("Rezepte"), ["rezepte"], "links"),
    def("eigenschaften", tr("Eigenschaften"), ["rechte-spalte", "export"], "rechts", { fuellt: true }),
    def("messen", tr("Messen"), ["messen"], "rechts"), // 1.1: Messwert und Maße; ohne Inhalt kein Platz (Panels.tsx)
    def("verlauf", tr("Verlauf"), ["verlauf"], "unten"),
  ],
  klassisch: [
    def("werkzeuge", tr("Werkzeuge"), ["werkzeuge"], "links"),
    def("szene", tr("Szene"), ["outliner"], "links", { fuellt: true }),
    def("rezepte", tr("Rezepte"), ["rezepte"], "links"),
    def("eigenschaften", tr("Eigenschaften"), ["rechte-spalte"], "rechts", { fuellt: true }),
    def("messen", tr("Messen"), ["messen"], "rechts"),
    def("verlauf", tr("Verlauf"), ["verlauf"], "unten", { offen: false }),
  ],
  gefuehrt: [
    def("werkzeuge", tr("Werkzeuge"), ["naechster-schritt", "tun", "fertige-teile"], "links"),
    def("rezepte", tr("Rezepte"), ["rezepte"], "links"),
    def("szene", tr("Deine Teile"), ["szene"], "links", { fuellt: true }),
    def("teil", tr("Dein Teil"), ["dein-teil", "hinweise"], "rechts"),
    def("befehl", tr("Einstellungen"), ["befehl-panel", "export"], "rechts"), // Seitenfelder laufender Befehle und der Speichern-Knopf; ohne fuellt, sonst steht eine leere Fläche über dem Knopf
    def("messen", tr("Messen"), ["messen"], "rechts"),
    def("verlauf", tr("Verlauf"), ["verlauf"], "unten", { offen: false }),
  ],
});

export const hatPanels = (a: Anordnung): a is PanelAnordnung => a !== "werkbank";
export const panelDefs = (a: Anordnung): readonly PanelDef[] => (hatPanels(a) ? PANELS[a] : []);
export const panelDef = (a: Anordnung, id: PanelId): PanelDef | undefined => panelDefs(a).find((d) => d.id === id);

// ── Modell ──────────────────────────────────────────────────────────────────────────────────────────────────
export interface Gruppe {
  panels: PanelId[]; // mehrere = Reiter
  aktiv: PanelId;
  eingeklappt: boolean; // nur der Kopf ist zu sehen
  anteil: number | null; // Anteil am Dock (flex-grow, aus Pixeln beim Ziehen des Trenners); null = Standard des Panels
}
export interface Dock {
  groesse: number | null; // Breite (links/rechts) bzw. Höhe (unten) in px; null = Standard der Anordnung
  gruppen: Gruppe[];
}
export interface Rechteck {
  x: number;
  y: number;
  b: number;
  h: number;
}
export interface Schwebe extends Rechteck {
  gruppe: Gruppe; // Lage im Fenster (px, links oben)
}
export interface PanelLayout {
  links: Dock;
  rechts: Dock;
  unten: Dock;
  schwebend: Schwebe[];
  geschlossen: PanelId[];
}

// Grenzen (px). Die 3D-Ansicht behält immer mindestens ANSICHT_MIN.
export const SEITE_MIN = 180;
export const UNTEN_MIN = 44;
export const SCHWEBE_MIN = { b: 220, h: 140 } as const;
export const ANSICHT_MIN = { b: 360, h: 180 } as const;
export const GRUPPE_MIN = 60; // Höhe bzw. Breite einer Gruppe beim Ziehen des Trenners
const UNTEN_STANDARD = 220; // Höhe des unteren Docks mit anderen Panels als dem Verlauf (der hat seine Zeile aus dem Raster)
const VERLAUF_HOEHE = 62; // Verlauf unten, wenn das Raster keine eigene Zeile dafür hat (Klassisch, Geführt)

const gruppe = (panels: PanelId[], aktiv: PanelId = panels[0]): Gruppe => ({ panels, aktiv, eingeklappt: false, anteil: null });
const leer = (): Dock => ({ groesse: null, gruppen: [] });

export function standardLayout(a: Anordnung): PanelLayout {
  const l: PanelLayout = { links: leer(), rechts: leer(), unten: leer(), schwebend: [], geschlossen: [] };
  for (const d of panelDefs(a)) {
    if (d.offen) l[d.rand].gruppen.push(gruppe([d.id]));
    else l.geschlossen.push(d.id);
  }
  return l;
}

// ── Robust lesen (Migration) ────────────────────────────────────────────────────────────────────────────────
const schlicht = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const zahl = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const positiv = (x: unknown): number | null => {
  const z = zahl(x);
  return z !== null && z > 0 ? Math.round(z) : null;
};

// Liest ein gespeichertes Layout; alles Unbrauchbare wird Standard. Jedes Panel der Anordnung steht danach genau einmal
// im Layout (in einer Gruppe oder unter `geschlossen`).
export function layoutLesen(roh: unknown, a: Anordnung): PanelLayout {
  const std = standardLayout(a);
  if (!hatPanels(a) || !schlicht(roh)) return std;
  const bekannt = new Set(panelDefs(a).map((d) => d.id));
  const gesehen = new Set<PanelId>();
  const nimm = (x: unknown): PanelId | null => {
    if (typeof x !== "string" || !bekannt.has(x as PanelId) || gesehen.has(x as PanelId)) return null;
    gesehen.add(x as PanelId);
    return x as PanelId;
  };
  const gruppeLesen = (g: unknown): Gruppe | null => {
    if (!schlicht(g) || !Array.isArray(g.panels)) return null;
    const panels = g.panels.map(nimm).filter((x): x is PanelId => x !== null);
    if (!panels.length) return null;
    const aktiv = panels.includes(g.aktiv as PanelId) ? (g.aktiv as PanelId) : panels[0];
    return { panels, aktiv, eingeklappt: g.eingeklappt === true, anteil: positiv(g.anteil) };
  };
  const dockLesen = (d: unknown): Dock => {
    if (!schlicht(d)) return leer();
    const gruppen = Array.isArray(d.gruppen) ? d.gruppen.map(gruppeLesen).filter((x): x is Gruppe => x !== null) : [];
    return { groesse: positiv(d.groesse), gruppen };
  };
  const l: PanelLayout = { links: dockLesen(roh.links), rechts: dockLesen(roh.rechts), unten: dockLesen(roh.unten), schwebend: [], geschlossen: [] };
  if (Array.isArray(roh.schwebend)) {
    for (const s of roh.schwebend) {
      if (!schlicht(s)) continue;
      const g = gruppeLesen(s.gruppe);
      if (!g) continue;
      l.schwebend.push({ gruppe: g, x: Math.round(zahl(s.x) ?? 80), y: Math.round(zahl(s.y) ?? 80), b: positiv(s.b) ?? 280, h: positiv(s.h) ?? 320 });
    }
  }
  if (Array.isArray(roh.geschlossen)) for (const x of roh.geschlossen) {
    const id = nimm(x);
    if (id) l.geschlossen.push(id);
  }
  // Panels, die das gespeicherte Layout nicht kennt (neu in dieser Version): an ihren Standardplatz
  for (const d of panelDefs(a)) {
    if (gesehen.has(d.id)) continue;
    if (d.offen) l[d.rand].gruppen.push(gruppe([d.id]));
    else l.geschlossen.push(d.id);
  }
  return l;
}

// ── Abfragen ────────────────────────────────────────────────────────────────────────────────────────────────
export type Platz = { ort: Rand; gruppe: number } | { ort: "schwebend"; gruppe: number } | { ort: "geschlossen" };
export function platzVon(l: PanelLayout, id: PanelId): Platz {
  for (const r of RAENDER) {
    const i = l[r].gruppen.findIndex((g) => g.panels.includes(id));
    if (i >= 0) return { ort: r, gruppe: i };
  }
  const s = l.schwebend.findIndex((x) => x.gruppe.panels.includes(id));
  if (s >= 0) return { ort: "schwebend", gruppe: s };
  return { ort: "geschlossen" };
}
export const istOffen = (l: PanelLayout, id: PanelId) => platzVon(l, id).ort !== "geschlossen";
export function gruppeVon(l: PanelLayout, id: PanelId): Gruppe | null {
  const p = platzVon(l, id);
  if (p.ort === "geschlossen") return null;
  return p.ort === "schwebend" ? l.schwebend[p.gruppe].gruppe : l[p.ort].gruppen[p.gruppe];
}
export const alleGruppen = (l: PanelLayout): Gruppe[] => [...RAENDER.flatMap((r) => l[r].gruppen), ...l.schwebend.map((s) => s.gruppe)];

// ── Ändern (jede Funktion liefert ein neues Layout) ─────────────────────────────────────────────────────────
const kopie = (l: PanelLayout): PanelLayout => structuredClone(l);

// Panels herausnehmen (leere Gruppen fallen weg); `geschlossen` bleibt, wie es ist
export function entfernen(l: PanelLayout, ids: readonly PanelId[]): PanelLayout {
  const n = kopie(l);
  const raus = (g: Gruppe): Gruppe | null => {
    const panels = g.panels.filter((p) => !ids.includes(p));
    if (!panels.length) return null;
    return { ...g, panels, aktiv: panels.includes(g.aktiv) ? g.aktiv : panels[Math.max(0, Math.min(g.panels.indexOf(g.aktiv), panels.length - 1))] };
  };
  for (const r of RAENDER) n[r].gruppen = n[r].gruppen.map(raus).filter((g): g is Gruppe => g !== null);
  n.schwebend = n.schwebend.flatMap((s) => {
    const g = raus(s.gruppe);
    return g ? [{ ...s, gruppe: g }] : [];
  });
  return n;
}

export type Ziel =
  | { art: "dock"; rand: Rand; vor: PanelId | null } // neue Gruppe im Dock, vor der Gruppe mit `vor` (null = ans Ende)
  | { art: "reiter"; zu: PanelId } // als Reiter in die Gruppe, in der `zu` steht
  | ({ art: "schwebend" } & Rechteck);

// Panels (eines oder eine ganze Gruppe) an ein Ziel bringen. Das zuerst genannte (bzw. das bisher aktive) wird aktiv.
export function verschieben(l: PanelLayout, ids: readonly PanelId[], ziel: Ziel): PanelLayout {
  if (!ids.length) return l;
  const alt = gruppeVon(l, ids[0]);
  const aktiv = alt && ids.includes(alt.aktiv) ? alt.aktiv : ids[0];
  // Ziel in der eigenen Gruppe (sie wird gleich leer): nichts zu tun
  if (ziel.art === "reiter" && ids.includes(ziel.zu)) return l;
  const n = entfernen(l, ids);
  n.geschlossen = n.geschlossen.filter((p) => !ids.includes(p));
  const neu: Gruppe = { panels: [...ids], aktiv, eingeklappt: false, anteil: null };
  if (ziel.art === "reiter") {
    const g = gruppeVon(n, ziel.zu);
    if (!g) return verschieben(l, ids, { art: "dock", rand: "rechts", vor: null }); // Ziel gibt es nicht (mehr)
    g.panels.push(...ids);
    g.aktiv = aktiv;
    g.eingeklappt = false;
    return n;
  }
  if (ziel.art === "schwebend") {
    n.schwebend.push({ gruppe: neu, x: Math.round(ziel.x), y: Math.round(ziel.y), b: Math.round(ziel.b), h: Math.round(ziel.h) });
    return n;
  }
  const liste = n[ziel.rand].gruppen;
  const i = ziel.vor === null ? -1 : liste.findIndex((g) => g.panels.includes(ziel.vor!));
  // Eine neue Gruppe teilt sich den Platz gleich mit den anderen: feste Anteile der Nachbarn gelten dann nicht mehr
  for (const g of liste) g.anteil = null;
  liste.splice(i < 0 ? liste.length : i, 0, neu);
  return n;
}

export function schliessen(l: PanelLayout, id: PanelId): PanelLayout {
  if (!istOffen(l, id)) return l;
  const n = entfernen(l, [id]);
  n.geschlossen.push(id);
  return n;
}
// Wo ein Panel gerade steht, als Ziel für `verschieben` – damit es nach dem Schließen dorthin zurückkommt
export function zielVon(l: PanelLayout, id: PanelId): Ziel | null {
  const p = platzVon(l, id);
  if (p.ort === "geschlossen") return null;
  if (p.ort === "schwebend") {
    const s = l.schwebend[p.gruppe];
    const andere = s.gruppe.panels.find((x) => x !== id);
    return andere ? { art: "reiter", zu: andere } : { art: "schwebend", x: s.x, y: s.y, b: s.b, h: s.h };
  }
  const gruppen = l[p.ort].gruppen;
  const andere = gruppen[p.gruppe].panels.find((x) => x !== id);
  if (andere) return { art: "reiter", zu: andere };
  return { art: "dock", rand: p.ort, vor: gruppen[p.gruppe + 1]?.panels[0] ?? null };
}
// Wieder öffnen: an den letzten Platz (`zuletzt`, solange sein Bezug noch offen ist), sonst an den Standardplatz (ans Ende seines Docks)
export function oeffnen(l: PanelLayout, id: PanelId, a: Anordnung, zuletzt?: Ziel | null): PanelLayout {
  if (istOffen(l, id)) return l;
  const d = panelDef(a, id);
  if (!d) return l;
  if (zuletzt?.art === "reiter" && istOffen(l, zuletzt.zu)) return verschieben(l, [id], zuletzt);
  if (zuletzt?.art === "dock") return verschieben(l, [id], { ...zuletzt, vor: zuletzt.vor && istOffen(l, zuletzt.vor) ? zuletzt.vor : null });
  if (zuletzt?.art === "schwebend") return verschieben(l, [id], zuletzt);
  return verschieben(l, [id], { art: "dock", rand: d.rand, vor: null });
}
export const umschalten = (l: PanelLayout, id: PanelId, a: Anordnung, zuletzt?: Ziel | null) => (istOffen(l, id) ? schliessen(l, id) : oeffnen(l, id, a, zuletzt));

function gruppeAendern(l: PanelLayout, id: PanelId, f: (g: Gruppe) => void): PanelLayout {
  const n = kopie(l);
  const g = gruppeVon(n, id);
  if (g) f(g);
  return n;
}
export const reiterWaehlen = (l: PanelLayout, id: PanelId) => gruppeAendern(l, id, (g) => ((g.aktiv = id), (g.eingeklappt = false)));
export const einklappen = (l: PanelLayout, id: PanelId, zu?: boolean) => gruppeAendern(l, id, (g) => (g.eingeklappt = zu ?? !g.eingeklappt));

export function dockGroesseSetzen(l: PanelLayout, rand: Rand, px: number): PanelLayout {
  const n = kopie(l);
  n[rand].groesse = Math.max(1, Math.round(px));
  return n;
}
// Anteile von Gruppen eines Docks, je Gruppe über ihren Schlüssel (gruppenSchluessel); nicht genannte bleiben
export const gruppenSchluessel = (g: Pick<Gruppe, "panels">) => g.panels.join(" ");
export function anteileSetzen(l: PanelLayout, rand: Rand, anteile: Readonly<Record<string, number>>): PanelLayout {
  const n = kopie(l);
  for (const g of n[rand].gruppen) {
    const a = anteile[gruppenSchluessel(g)];
    if (a !== undefined && Number.isFinite(a) && a > 0) g.anteil = Math.round(a);
  }
  return n;
}
// Nur das, was zu sehen ist: Gruppen in Docks, deren Panels alle nichts zeigen (`da` = false, z. B. Rezepte ohne Rezept),
// belegen keinen Platz. Schwebende bleiben (der Nutzer hat sie selbst hingestellt; ihre Nummern gelten weiter).
export function sichtbar(l: PanelLayout, da: (id: PanelId) => boolean): PanelLayout {
  if (alleGruppen(l).every((g) => g.panels.every(da))) return l;
  const n = kopie(l);
  for (const r of RAENDER) n[r].gruppen = n[r].gruppen.filter((g) => g.panels.some(da));
  return n;
}
// Trenner zwischen Gruppe i und i+1 um `d` px verschieben; `px` sind die gemessenen Größen aller Gruppen im Dock
export function trennerZiehen(px: readonly number[], i: number, d: number, min = GRUPPE_MIN): number[] {
  const n = [...px];
  if (i < 0 || i + 1 >= n.length) return n;
  const summe = n[i] + n[i + 1];
  const a = Math.min(Math.max(n[i] + d, min), Math.max(min, summe - min));
  n[i] = a;
  n[i + 1] = summe - a;
  return n;
}
export function schwebeSetzen(l: PanelLayout, i: number, r: Partial<Rechteck>): PanelLayout {
  const n = kopie(l);
  const s = n.schwebend[i];
  if (!s) return l;
  for (const k of ["x", "y", "b", "h"] as const) if (r[k] !== undefined && Number.isFinite(r[k])) s[k] = Math.round(r[k]!);
  return n;
}
// Schwebende Gruppe nach vorn (zuletzt angefasst = oben)
export function nachVorn(l: PanelLayout, i: number): PanelLayout {
  if (i < 0 || i >= l.schwebend.length - 1) return l;
  const n = kopie(l);
  const [s] = n.schwebend.splice(i, 1);
  n.schwebend.push(s);
  return n;
}

// ── Wirksame Größen (aufs Fenster begrenzt) und Raster ──────────────────────────────────────────────────────
// Rasterwerte trennen: Leerzeichen außerhalb von Klammern („minmax(0, 1fr)“ ist ein Wert)
export function rasterWerte(s: string): string[] {
  const aus: string[] = [];
  let tiefe = 0;
  let w = "";
  for (const c of s) {
    if (c === "(") tiefe++;
    if (c === ")") tiefe--;
    if (c === " " && tiefe === 0) {
      if (w) aus.push(w);
      w = "";
    } else w += c;
  }
  if (w) aus.push(w);
  return aus;
}
const px = (w: string | undefined): number => {
  const m = /(\d+(?:\.\d+)?)px/.exec(w ?? "");
  return m ? Number(m[1]) : 0;
};
export const SCHMAL_UNTER = 1360; // Fensterbreite, unter der die Seitenspalten schmaler starten (Raster.schmal)

export interface Wirksam {
  links: number; // 0 = Dock leer
  rechts: number;
  unten: number;
  schwebend: Rechteck[]; // je Eintrag von layout.schwebend, ins Fenster geschoben
}
export interface Fenster {
  b: number;
  h: number;
}

// Standardgrößen der Docks aus dem Raster der Anordnung
export function standardGroessen(a: Anordnung, fensterBreite: number): { links: number; rechts: number; unten: number } {
  const r = ANORDNUNGEN[a].raster;
  if (!r) return { links: 0, rechts: 0, unten: 0 };
  const spalten = rasterWerte(fensterBreite < SCHMAL_UNTER && r.schmal ? r.schmal.spalten : r.spalten);
  const zeilen = rasterWerte(r.zeilen);
  const ui = r.flaechen.findIndex((z) => z.split(" ").includes("verlauf"));
  return { links: px(spalten[0]), rechts: px(spalten[2]), unten: ui >= 0 ? px(zeilen[ui]) : VERLAUF_HOEHE };
}
// Feste Höhe des Rasters ohne Hauptzeile und unteres Dock (Kopf, Reiter, Band, Status)
function festeHoehe(r: Raster): number {
  const zeilen = rasterWerte(r.zeilen);
  return r.flaechen.reduce((s, z, i) => (z.split(" ").includes("ansicht") || z.split(" ").includes("verlauf") ? s : s + px(zeilen[i])), 0);
}
const begrenzt = (x: number, min: number, max: number) => Math.min(Math.max(x, min), Math.max(min, max));

export function wirksam(l: PanelLayout, a: Anordnung, f: Fenster): Wirksam {
  const r = ANORDNUNGEN[a].raster;
  const std = standardGroessen(a, f.b);
  const da = (rand: Rand) => l[rand].gruppen.length > 0;
  let links = da("links") ? (l.links.groesse ?? std.links) : 0;
  let rechts = da("rechts") ? (l.rechts.groesse ?? std.rechts) : 0;
  links = links && Math.max(SEITE_MIN, links);
  rechts = rechts && Math.max(SEITE_MIN, rechts);
  // Zu breit fürs Fenster: beide Seiten anteilig schmaler, bis die Ansicht ihre Mindestbreite hat (nie unter SEITE_MIN)
  const platz = f.b - ANSICHT_MIN.b;
  if (links + rechts > platz && links + rechts > 0) {
    const k = Math.max(0, platz) / (links + rechts);
    links = links && Math.max(SEITE_MIN, Math.floor(links * k));
    rechts = rechts && Math.max(SEITE_MIN, Math.floor(rechts * k));
    // Eine Seite steht schon an der Mindestbreite: die andere gibt den Rest ab
    if (links + rechts > platz) {
      if (links >= rechts) links = Math.max(SEITE_MIN, platz - rechts);
      else rechts = Math.max(SEITE_MIN, platz - links);
    }
  }
  let unten = 0;
  if (da("unten")) {
    const max = f.h - (r ? festeHoehe(r) : 0) - ANSICHT_MIN.h;
    const nurVerlauf = l.unten.gruppen.every((g) => g.panels.every((p) => p === "verlauf"));
    unten = begrenzt(l.unten.groesse ?? (nurVerlauf ? std.unten : UNTEN_STANDARD), UNTEN_MIN, max);
  }
  const schwebend = l.schwebend.map((s) => {
    const b = begrenzt(s.b, SCHWEBE_MIN.b, f.b);
    const h = begrenzt(s.h, SCHWEBE_MIN.h, f.h);
    return { x: begrenzt(s.x, 0, f.b - b), y: begrenzt(s.y, 0, f.h - h), b, h };
  });
  return { links, rechts, unten, schwebend };
}

// Raster der Anordnung mit den Docks: Spaltenbreiten aus den Docks (0 = leer), die untere Zeile „verlauf“ nur, wenn
// unten etwas angedockt ist (bei Klassisch/Geführt wird sie unter der Hauptzeile eingefügt)
export function rasterMitPanels(r: Raster, w: Wirksam): { spalten: string; zeilen: string; flaechen: string[] } {
  const zeilen = rasterWerte(r.zeilen);
  const flaechen = [...r.flaechen];
  const ui = flaechen.findIndex((z) => z.split(" ").includes("verlauf"));
  if (ui >= 0) {
    if (w.unten > 0) zeilen[ui] = `${w.unten}px`;
    else (zeilen.splice(ui, 1), flaechen.splice(ui, 1));
  } else if (w.unten > 0) {
    const hi = flaechen.findIndex((z) => z.split(" ").includes("ansicht"));
    zeilen.splice(hi + 1, 0, `${w.unten}px`);
    flaechen.splice(hi + 1, 0, tr("verlauf verlauf verlauf"));
  }
  return { spalten: `${w.links}px minmax(0, 1fr) ${w.rechts}px`, zeilen: zeilen.join(" "), flaechen }; // sprache: fest
}

// ── Andock-Ziel beim Ziehen ─────────────────────────────────────────────────────────────────────────────────
export interface GruppenGeo {
  ort: Rand | "schwebend";
  panels: PanelId[];
  rect: Rechteck;
  kopf: Rechteck;
}
export interface Geo {
  ansicht: Rechteck; // die 3D-Fläche
  docks: Partial<Record<Rand, Rechteck>>; // nur belegte Docks
  gruppen: GruppenGeo[]; // in Dock-Reihenfolge
  standard: { links: number; rechts: number; unten: number };
}
export const RAND_ZONE = 56; // so nah am Rand der 3D-Fläche dockt ein gezogenes Panel an
const drin = (p: { x: number; y: number }, r: Rechteck) => p.x >= r.x && p.x < r.x + r.b && p.y >= r.y && p.y < r.y + r.h;

// Wohin ein gezogenes Panel fiele und welche Fläche die Vorschau zeigt (null bei „schwebend“: das Panel selbst folgt)
export function zielBestimmen(p: { x: number; y: number }, geo: Geo, quelle: readonly PanelId[]): { ziel: Ziel | { art: "schwebend" }; vorschau: Rechteck | null } {
  const fremd = (g: GruppenGeo) => g.panels.find((x) => !quelle.includes(x));
  for (const [i, g] of geo.gruppen.entries()) {
    const anker = fremd(g);
    if (!anker || !drin(p, g.rect)) continue;
    if (drin(p, g.kopf) || g.ort === "schwebend") return { ziel: { art: "reiter", zu: anker }, vorschau: g.rect };
    const quer = g.ort === "unten";
    const t = quer ? (p.x - g.rect.x) / g.rect.b : (p.y - g.rect.y) / g.rect.h;
    const halb = (zweite: boolean): Rechteck =>
      quer ? { x: g.rect.x + (zweite ? g.rect.b / 2 : 0), y: g.rect.y, b: g.rect.b / 2, h: g.rect.h } : { x: g.rect.x, y: g.rect.y + (zweite ? g.rect.h / 2 : 0), b: g.rect.b, h: g.rect.h / 2 };
    if (t < 0.3) return { ziel: { art: "dock", rand: g.ort, vor: anker }, vorschau: halb(false) };
    if (t > 0.7) {
      const naechste = geo.gruppen.slice(i + 1).find((x) => x.ort === g.ort && fremd(x));
      return { ziel: { art: "dock", rand: g.ort, vor: naechste ? fremd(naechste)! : null }, vorschau: halb(true) };
    }
    return { ziel: { art: "reiter", zu: anker }, vorschau: g.rect };
  }
  for (const rand of RAENDER) {
    const d = geo.docks[rand];
    if (d && drin(p, d)) return { ziel: { art: "dock", rand, vor: null }, vorschau: d };
  }
  const a = geo.ansicht;
  if (drin(p, a)) {
    const z = Math.min(RAND_ZONE, a.b / 4, a.h / 4);
    if (p.x < a.x + z) return { ziel: { art: "dock", rand: "links", vor: null }, vorschau: geo.docks.links ?? { x: a.x, y: a.y, b: geo.standard.links, h: a.h } };
    if (p.x >= a.x + a.b - z) return { ziel: { art: "dock", rand: "rechts", vor: null }, vorschau: geo.docks.rechts ?? { x: a.x + a.b - geo.standard.rechts, y: a.y, b: geo.standard.rechts, h: a.h } };
    if (p.y >= a.y + a.h - z) return { ziel: { art: "dock", rand: "unten", vor: null }, vorschau: geo.docks.unten ?? { x: a.x, y: a.y + a.h - geo.standard.unten, b: a.b, h: geo.standard.unten } };
  }
  return { ziel: { art: "schwebend" }, vorschau: null };
}
