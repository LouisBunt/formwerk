// Skizzen-Modell ↔ Löser: die einzige Stelle, die das Formwerk-Schema (daten/schema.ts SkizzenModell) und die
// Hülle des SolidCraft-Lösers (loeser/typen.ts) kennt. Nummern werden zu Löser-Ids – Punkte „p7“, Elemente „e3“,
// Bedingungen „b2“, Maße „m1“ –, Koordinaten bleiben Ebenenkoordinaten (u, v in mm → x, y); Winkel speichert Formwerk in
// Grad, der Löser rechnet in Radiant. Weicht die Hülle ab, ändert sich nur dieser Adapter.
//
// Abweichungen der Hülle, hier ausgeglichen:
// - „waagrecht“ + „senkrecht“ an derselben Linie meldet `loesen` nicht als Widerspruch – die Linie fällt auf Länge 0
//   zusammen. `entartet` erkennt das (Linie/Radius ≈ 0, vorher nicht).
// - `ecke` meldet „nicht unterstützt“ → `ecke` liefert null, skizze/ecken.ts baut die Ecke selbst (mit Bedingungen).
// - Grenzen: Der Löser rechnet synchron im Hauptfaden. Vor jedem Aufruf prüft `sperre` die Größe (Elemente +
//   Bedingungen + Maße ≤ LOESER_GRENZEN.groesse) und ob ein Aufruf dieser Größe schon zu lange gedauert hat (> zeitMs) –
//   dann kommt eine klare Meldung („Skizze zu groß für den Löser …“) statt eines hängenden Fensters.
// - `erkennen` liefert Vorschläge mit eigenen Ids; `vorschlaegeErkennen` übersetzt sie in Formwerk-Arten/-Nummern.
//   Gespeichert als Bedingung mit `vorschlag: true` – zuLoeser lässt sie weg, bis sie bestätigt sind.
// - `versatz` rechnet einmal; `loesen` führt den Versatz nicht nach (refresh_offsets fehlt) und kennt
//   `versatzabstand` nur mit dem Löser-eigenen `_zustand`. Formwerk speichert die Kette am Maß „versatz“ (quellen, ziele,
//   seite) und rechnet den Versatz nach jedem Lösen neu (versatzNachfuehren); die Ziele gelten im Löser als fest.

import type { SkizzenModell } from "../daten/schema.ts";
import type * as L from "../loeser/typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export type { SkizzenModell };
export type SkPunkt = SkizzenModell["punkte"][number];
export type SkElement = SkizzenModell["elemente"][number];
export type SkBedingung = SkizzenModell["bedingungen"][number];
export type SkMass = SkizzenModell["masse"][number];
export type BedingungsArt = SkBedingung["art"];
export type MassArt = SkMass["art"];

export const leeresModell = (): SkizzenModell => ({ version: 1, naechste: 1, punkte: [], elemente: [], bedingungen: [], masse: [] });

// ── Ids ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const punktId = (n: number) => `p${n}`;
export const elementId = (n: number) => `e${n}`;
export const bedingungId = (n: number) => `b${n}`;
export const massId = (n: number) => `m${n}`;
// Löser-Id → Nummer (null bei fremden Ids, etwa Vorschlägen)
export function nummerAus(id: string): number | null {
  const m = /^[pebm]([1-9]\d*)$/.exec(id);
  return m ? Number(m[1]) : null;
}

const GRAD = Math.PI / 180;
// Gelöste Lagen: Abweichungen bis 1e-10 mm gelten als unverändert (das Modell bleibt bitgleich), Werte bis 1e-9 neben dem
// µm-Raster rasten ein (der Löser trifft 50 mm auf 1e-12 genau)
const RUHE = 1e-10;
const rasten = (x: number): number => {
  const r = Math.round(x * 1e6) / 1e6;
  return Math.abs(x - r) < 1e-9 ? r + 0 : x + 0;
};

// Formwerk-Bedingung → Löser-Bedingung. refs je Art: deckungsgleich/…Punkte [p, q], punktAufKurve [p, c],
// waagrecht/senkrecht [l], parallel … konzentrisch [a, b], mittelpunkt [p, l], symmetrisch [p, q, l], fest [p].
function bedingungZuLoeser(b: SkBedingung, id: (n: number) => string): L.Bedingung | null {
  const r = b.refs.map(id);
  const basis = { id: bedingungId(b.n) };
  switch (b.art) {
    case "deckungsgleich":
      return { ...basis, typ: "deckungsgleich", p: r[0], q: r[1] };
    case "waagrechtPunkte":
      return { ...basis, typ: "punkte_waagrecht", p: r[0], q: r[1] };
    case "senkrechtPunkte":
      return { ...basis, typ: "punkte_senkrecht", p: r[0], q: r[1] };
    case "punktAufKurve":
      return { ...basis, typ: "punkt_auf_kurve", p: r[0], c: r[1] };
    case "waagrecht":
    case "senkrecht":
      return { ...basis, typ: b.art, l: r[0] };
    case "parallel":
    case "rechtwinklig":
    case "kollinear":
    case "tangential":
    case "gleich":
    case "konzentrisch":
      return { ...basis, typ: b.art, a: r[0], b: r[1] };
    case "mittelpunkt":
      return { ...basis, typ: "mittelpunkt", p: r[0], l: r[1] };
    case "symmetrisch":
      return { ...basis, typ: "symmetrisch", p: r[0], q: r[1], l: r[2] };
    case "fest":
      return { ...basis, typ: "fest", p: r[0] };
  }
  return null;
}

// Maß → Löser-Maß; Winkel in Grad gespeichert, im Löser Radiant. getrieben = nur Anzeige (driven)
// abstand mit einer Linie unter den refs = Abstand Punkt–Linie (auch zwei parallele Linien: erster Endpunkt der ersten)
function massZuLoeser(m: SkMass, id: (n: number) => string): L.Mass | null {
  const r = m.refs.map(id);
  const basis = { id: massId(m.n), ...(m.getrieben && { driven: true }), text: { x: m.lage[0], y: m.lage[1] } };
  switch (m.art) {
    case "abstand":
      if (r[1]?.startsWith("e")) return { ...basis, typ: "punkt_linie_abstand", p: r[0], l: r[1], wert: m.wert };
      if (r[0]?.startsWith("e")) return { ...basis, typ: "punkt_linie_abstand", p: r[1], l: r[0], wert: m.wert };
      return { ...basis, typ: "abstand", p: r[0], q: r[1], wert: m.wert };
    case "abstandX":
      return { ...basis, typ: "abstand_x", p: r[0], q: r[1], wert: m.wert };
    case "abstandY":
      return { ...basis, typ: "abstand_y", p: r[0], q: r[1], wert: m.wert };
    case "laenge":
      return { ...basis, typ: "laenge", l: r[0], wert: m.wert };
    case "radius":
    case "durchmesser":
      return { ...basis, typ: m.art, c: r[0], wert: m.wert };
    case "winkel":
      return { ...basis, typ: "winkel", a: r[0], b: r[1], wert: m.wert * GRAD, ...(m.gegenrichtung && { flip: true }) };
    case "versatz":
      return { ...basis, typ: "versatzabstand", output: r[0], wert: m.wert };
  }
  return null;
}

// Formwerk-Modell → Löser-Modell. `mitBedingungen: false` gibt nur die Geometrie. Versatz-Maße gehen nicht an den Löser
// (siehe oben): ihre Ziele sind feste Punkte, versatzNachfuehren rechnet sie aus den Quellen.
export function zuLoeser(m: SkizzenModell, o: { mitBedingungen?: boolean; fest?: ReadonlySet<number> } = {}): L.Modell {
  const istPunkt = new Set(m.punkte.map((p) => p.n));
  const id = (n: number) => (istPunkt.has(n) ? punktId(n) : elementId(n));
  const getrieben = versatzPunkte(m);
  const punkte: L.Punkt[] = m.punkte.map((p) => ({ id: punktId(p.n), x: p.u, y: p.v, ...((o.fest?.has(p.n) || getrieben.has(p.n)) && { fest: true }) }));
  const elemente: L.Element[] = m.elemente.map((e) => {
    const basis = { id: elementId(e.n), ...(e.hilfs && { konstruktion: true }) };
    if (e.art === "linie") return { ...basis, typ: "linie", a: punktId(e.p[0]), b: punktId(e.p[1]) };
    if (e.art === "kreis") return { ...basis, typ: "kreis", mittelpunkt: punktId(e.p[0]), radius: e.r ?? 0, ...(getrieben.has(-e.n) && { fest: true }) };
    return { ...basis, typ: "bogen", mittelpunkt: punktId(e.p[0]), a: punktId(e.p[1]), b: punktId(e.p[2]) };
  });
  const bedingungen: L.Bedingung[] = [];
  if (o.mitBedingungen !== false) {
    for (const b of m.bedingungen) {
      if (b.vorschlag) continue; // unbestätigte Vorschläge wirken nicht
      const x = bedingungZuLoeser(b, id);
      if (x) bedingungen.push(x);
    }
    for (const x of m.masse) {
      if (x.art === "versatz") continue;
      const y = massZuLoeser(x, id);
      if (y) bedingungen.push(y);
    }
  }
  return { punkte, elemente, bedingungen };
}

// Punkte (und als −n Kreise) der Versatz-Ziele: vom Versatz berechnet, im Löser fest
function versatzPunkte(m: SkizzenModell): Set<number> {
  const aus = new Set<number>();
  for (const x of m.masse) {
    if (x.art !== "versatz" || !x.ziele) continue;
    for (const n of x.ziele) {
      const e = m.elemente.find((y) => y.n === n);
      if (!e) continue;
      for (const p of e.p) aus.add(p);
      if (e.art === "kreis") aus.add(-e.n);
    }
  }
  return aus;
}

// Lösung → Formwerk-Modell: neue Punktlagen, Kreisradien und die Werte getriebener Maße, sonst bitgleich (unveränderte
// Punkte bleiben dieselben Objekte, ein unverändertes Modell bleibt dasselbe Objekt – Szenen teilen es dann im Verlauf)
export function ausLoeser(m: SkizzenModell, l: L.Modell): SkizzenModell {
  const lagen = new Map(l.punkte.map((p) => [p.id, p]));
  const radien = new Map(l.elemente.flatMap((e) => (e.typ === "kreis" ? [[e.id, e.radius] as const] : [])));
  const werte = new Map(l.bedingungen.flatMap((b) => ("wert" in b && b.driven ? [[b.id, b.wert] as const] : [])));
  let geaendert = false;
  const punkte = m.punkte.map((p) => {
    const q = lagen.get(punktId(p.n));
    if (!q || (Math.abs(q.x - p.u) <= RUHE && Math.abs(q.y - p.v) <= RUHE)) return p;
    geaendert = true;
    return { ...p, u: rasten(q.x), v: rasten(q.y) };
  });
  const elemente = m.elemente.map((e) => {
    const r = e.art === "kreis" ? radien.get(elementId(e.n)) : undefined;
    if (r === undefined || !(r > 0) || Math.abs(r - (e.r ?? 0)) <= RUHE) return e;
    geaendert = true;
    return { ...e, r: rasten(r) };
  });
  const masse = m.masse.map((x) => {
    const w = x.getrieben ? werte.get(massId(x.n)) : undefined;
    if (w === undefined) return x;
    const neu = rasten(x.art === "winkel" ? w / GRAD : w);
    if (Math.abs(neu - x.wert) <= RUHE) return x;
    geaendert = true;
    return { ...x, wert: neu };
  });
  return geaendert ? { ...m, punkte, elemente, masse } : m;
}

// ── Status (je Modell zwischengespeichert, nie gespeichert) ───────────────────────────────────────────────────────
export interface SkizzenStatus {
  geladen: boolean; // false: Löser (noch) nicht geladen – Statusleiste „Löser fehlt“
  freiheitsgrade: number;
  status: L.Status | "leer";
  // je Element: frei (unterbestimmt), fest (voll bestimmt) oder Konflikt
  elemente: ReadonlyMap<number, "frei" | "fest" | "konflikt">;
  widerspruechlich: number[]; // Bedingungen/Maße (Nummern)
  ueberzaehlig: number[];
  fehler?: string;
  grenze?: string; // der Löser lief nicht (Größe/Zeit, siehe sperre)
}

type LoeserModul = typeof import("../loeser/loeser.ts");
let loeser: LoeserModul | null = null;
let laedt: Promise<boolean> | null = null;

// Löser einmal laden (WASM, ~1,2 MB). Scheitert es, bleibt Formwerk benutzbar: Status „Löser fehlt“.
export function loeserLaden(): Promise<boolean> {
  laedt ??= (async () => {
    try {
      const l = await import("../loeser/loeser.ts");
      await l.laden();
      loeser = l;
      return true;
    } catch {
      laedt = null;
      return false;
    }
  })();
  return laedt;
}
export const loeserBereit = () => loeser !== null;

// ── Grenzen vor dem synchronen Löser ──────────────────────────────────────────────────────────────────────────────
// groesse: höchstens so viele Elemente + Bedingungen + Maße (2 000 verkettete Linien mit 4 000 Bedingungen lösen in
// ~0,1–0,2 s; der Löser selbst gibt ab ~1 000 gekoppelten Elementen mit „Rechenbudget überschritten“ auf). zeitMs: dauert
// ein Aufruf länger, gilt seine Größe (ab `abGroesse`, damit Lastspitzen kleine Skizzen nie sperren) für diese Sitzung
// als zu langsam – größere und gleich große Skizzen lehnt der Adapter dann 30 s lang gleich ab.
export const LOESER_GRENZEN = { groesse: 6000, zeitMs: 1500, abGroesse: 500 };
// Sperre nach einem zu langsamen Aufruf; sie läuft nach SPERRE_MS ab (eine Lastspitze sperrt nicht für immer)
const SPERRE_MS = 30000;
let langsam: { ab: number; ms: number; bis: number } | null = null;
// nur für Tests: Grenzen setzen bzw. (ohne Argument) zurück auf die Vorgaben, Zeitgedächtnis leeren
export function loeserGrenzenSetzen(g?: Partial<typeof LOESER_GRENZEN>) {
  Object.assign(LOESER_GRENZEN, { groesse: 6000, zeitMs: 1500, abGroesse: 500 }, g);
  langsam = null;
}
const groesseVon = (l: L.Modell) => l.elemente.length + l.bedingungen.length;
const tausend = (n: number) => n.toLocaleString(gebiet());
// Meldung, wenn der Löser dieses Modell nicht rechnen soll; sonst null
export function sperre(l: L.Modell): string | null {
  const g = groesseVon(l);
  if (g > LOESER_GRENZEN.groesse) return tr`Skizze zu groß für den Löser (${tausend(g)} Elemente und Bedingungen, höchstens ${tausend(LOESER_GRENZEN.groesse)})`;
  if (langsam && performance.now() > langsam.bis) langsam = null;
  if (langsam && g >= langsam.ab) return tr`Skizze zu groß für den Löser (${tausend(g)} Elemente und Bedingungen brauchten ${tausend(Math.round(langsam.ms))} ms)`;
  return null;
}
// dasselbe für ein Formwerk-Modell (Befehle melden es vor dem Ziehen)
export const loeserGesperrt = (m: SkizzenModell): string | null => (loeser ? sperre(zuLoeser(m)) : null);
// Aufruf mit Zeitmessung
function gemessen<T>(l: L.Modell, f: () => T): T {
  const t0 = performance.now();
  const r = f();
  const ms = performance.now() - t0;
  const g = groesseVon(l);
  if (ms > LOESER_GRENZEN.zeitMs && g >= LOESER_GRENZEN.abGroesse && (!langsam || g < langsam.ab)) langsam = { ab: g, ms, bis: performance.now() + SPERRE_MS };
  return r;
}

const OHNE_LOESER: SkizzenStatus = { geladen: false, freiheitsgrade: 0, status: "leer", elemente: new Map(), widerspruechlich: [], ueberzaehlig: [] };
const statusCache = new WeakMap<SkizzenModell, SkizzenStatus>();

// Freiheitsgrade und Zustand je Element. Der Löser bekommt das Modell mit allen Bedingungen; bewegt wird nichts.
export function skizzenStatus(m: SkizzenModell): SkizzenStatus {
  if (!loeser) return OHNE_LOESER;
  const alt = statusCache.get(m);
  if (alt) return alt;
  let s: SkizzenStatus;
  if (!m.elemente.length && !m.punkte.length) s = { ...OHNE_LOESER, geladen: true };
  else {
    const l = zuLoeser(m);
    const halt = sperre(l);
    if (halt) {
      s = { geladen: true, freiheitsgrade: 0, status: "fehler", elemente: new Map(), widerspruechlich: [], ueberzaehlig: [], fehler: halt, grenze: halt };
      // die Zeitsperre läuft nach SPERRE_MS ab – dann wird dasselbe Modell wieder gelöst (nur die Größengrenze bleibt)
      if (groesseVon(l) > LOESER_GRENZEN.groesse) statusCache.set(m, s);
      return s;
    }
    const lm = loeser;
    const e = gemessen(l, () => lm.loesen(l));
    const nummern = (ids: readonly string[]) => ids.map(nummerAus).filter((n): n is number => n !== null);
    const elemente = new Map<number, "frei" | "fest" | "konflikt">();
    for (const x of e.elemente) {
      const n = nummerAus(x.id);
      if (n !== null) elemente.set(n, x.status === "vollbestimmt" ? "fest" : x.status === "unterbestimmt" ? "frei" : "konflikt");
    }
    // Beteiligte widersprüchlicher Bedingungen und Maße leuchten rot (Elemente direkt oder über ihre Punkte)
    const konflikt = new Set([...nummern(e.widerspruechlich), ...(e.ok ? [] : nummern(e.ueberzaehlig))]);
    for (const b of [...m.bedingungen, ...m.masse]) {
      if (!konflikt.has(b.n)) continue;
      for (const r of b.refs) for (const x of m.elemente) if (x.n === r || x.p.includes(r)) elemente.set(x.n, "konflikt");
    }
    s = {
      geladen: true,
      freiheitsgrade: e.freiheitsgrade,
      status: e.status,
      elemente,
      widerspruechlich: nummern(e.widerspruechlich),
      ueberzaehlig: nummern(e.ueberzaehlig),
      ...(e.fehler && !e.ok && { fehler: e.fehler.meldung }),
    };
  }
  statusCache.set(m, s);
  return s;
}

// Statuszeile: „3 Freiheitsgrade“, „voll bestimmt“, „überbestimmt“ bzw. „Löser fehlt“
export function statusText(s: SkizzenStatus): string {
  if (!s.geladen) return tr("Löser fehlt");
  if (s.status === "leer") return "leer";
  if (s.grenze) return s.grenze;
  if (s.status === "ueberbestimmt" || s.widerspruechlich.length) return tr("überbestimmt");
  if (s.status === "fehler") return s.fehler ? tr`Fehler: ${s.fehler}` : tr("Fehler");
  if (s.freiheitsgrade === 0) return tr("voll bestimmt · 0 Freiheitsgrade");
  return tr`${s.freiheitsgrade} Freiheitsgrad${s.freiheitsgrade === 1 ? "" : "e"}`;
}

// Dieselbe Zeile in Alltagssprache („Geführt“): Fehlerfälle als Satz, sonst „noch beweglich“ oder „alles festgelegt“.
// `statusText` bleibt für Werkstatt, Fern-Protokoll und Tests.
export function statusTextAlltag(s: SkizzenStatus): string {
  if (!s.geladen) return tr("Die Skizze lässt sich gerade nicht berechnen");
  if (s.status === "leer") return "leer";
  if (s.grenze) return tr("Die Skizze ist zu groß zum Berechnen");
  if (s.status === "ueberbestimmt" || s.widerspruechlich.length) return tr("Maße widersprechen sich");
  if (s.status === "fehler") return s.fehler ? tr`Fehler: ${s.fehler}` : tr("Fehler");
  return s.freiheitsgrade === 0 ? tr("alles festgelegt") : tr("noch beweglich");
}

// Ziehen: Punkt `n` (oder Element) zum Ziel (u, v) mit geringster Bewegung, alle Bedingungen wirken; Versätze
// folgen. null: Löser fehlt oder findet keine Lösung – dann bleibt das Modell.
export function ziehen(m: SkizzenModell, n: number, ziel: readonly [number, number], o: { mitBedingungen?: boolean } = {}): SkizzenModell | null {
  if (!loeser) return null;
  const istPunkt = m.punkte.some((p) => p.n === n);
  const l = zuLoeser(m, o);
  if (sperre(l)) return null;
  const lm = loeser;
  const e = gemessen(l, () => lm.ziehen(l, istPunkt ? punktId(n) : elementId(n), { x: ziel[0], y: ziel[1] }));
  return e.ok ? versatzNachfuehren(ausLoeser(m, e.modell)).modell : null;
}

// ── Lösen mit Befund ───────────────────────────────────────────────────────────────────────────────────────
export interface Loesung {
  ok: boolean;
  modell: SkizzenModell; // gelöst (bei !ok das Eingangsmodell)
  freiheitsgrade: number;
  widerspruechlich: number[]; // Bedingungen/Maße (Nummern)
  ueberzaehlig: number[];
  fehler?: string;
}
const nummernVon = (ids: readonly string[]) => ids.map(nummerAus).filter((n): n is number => n !== null);

export function loesenMitBefund(m: SkizzenModell): Loesung | null {
  if (!loeser) return null;
  const l = zuLoeser(m);
  const halt = sperre(l);
  if (halt) return { ok: false, modell: m, freiheitsgrade: 0, widerspruechlich: [], ueberzaehlig: [], fehler: halt };
  const lm = loeser;
  const e = gemessen(l, () => lm.loesen(l));
  const basis = { freiheitsgrade: e.freiheitsgrade, widerspruechlich: nummernVon(e.widerspruechlich), ueberzaehlig: nummernVon(e.ueberzaehlig) };
  if (!e.ok) return { ok: false, modell: m, ...basis, fehler: e.fehler?.meldung ?? tr("keine Lösung") };
  const v = versatzNachfuehren(ausLoeser(m, e.modell));
  if (v.fehler) return { ok: false, modell: m, ...basis, fehler: v.fehler };
  return { ok: true, modell: v.modell, ...basis };
}

// Lösen und die Lage übernehmen (Bedingungen und Maße treiben). null: keine Lösung
export function loesenUebernehmen(m: SkizzenModell): SkizzenModell | null {
  const e = loesenMitBefund(m);
  return e?.ok ? e.modell : null;
}

// Entartung (Ausgleich, siehe oben): eine Linie oder ein Radius fällt in `nach` auf ≈ 0, war in `vor` aber nicht – der Löser
// meldet so einen Widerspruch nicht. Liefert die betroffenen Elemente.
export function entartet(vor: SkizzenModell, nach: SkizzenModell): number[] {
  const lage = (m: SkizzenModell) => new Map(m.punkte.map((p) => [p.n, p] as const));
  const lv = lage(vor), ln = lage(nach);
  const groesse = (l: Map<number, SkPunkt>, e: SkElement): number => {
    const p = (n: number) => l.get(n);
    if (e.art === "kreis") return e.r ?? 0;
    const a = p(e.p[0]), b = p(e.p[1]);
    if (!a || !b) return Infinity;
    return Math.hypot(b.u - a.u, b.v - a.v);
  };
  const aus: number[] = [];
  for (const e of nach.elemente) {
    const alt = vor.elemente.find((x) => x.n === e.n);
    if (!alt) continue;
    const g = groesse(ln, e);
    if (g < 1e-6 && groesse(lv, alt) >= 1e-6) aus.push(e.n);
  }
  return aus;
}

// ── Versatz ──────────────────────────────────────────────────────────────────────────────────────────────────
// Löser-Versatz einer Kette (Elementnummern in Reihenfolge) um den vorzeichenbehafteten Abstand. Die Ziele kommen als
// neue Elemente; ihre Punkte werden geteilt, wo sie zusammenfallen. null: Löser fehlt
export function versatzRechnen(m: SkizzenModell, kette: readonly number[], abstand: number): { formen: VersatzForm[] } | { fehler: string } | null {
  if (!loeser) return null;
  const quellen = new Set(kette);
  const els = m.elemente.filter((e) => quellen.has(e.n));
  const pn = new Set(els.flatMap((e) => e.p));
  const nur: SkizzenModell = { ...m, punkte: m.punkte.filter((p) => pn.has(p.n)), elemente: els, bedingungen: [], masse: [] };
  const l = zuLoeser(nur);
  const halt = sperre(l);
  if (halt) return { fehler: halt };
  const lm = loeser;
  const e = gemessen(l, () => lm.versatz(l, kette.map(elementId), abstand));
  if (!e.ok) return { fehler: e.fehler?.meldung ?? tr("Versatz geht nicht") };
  const alt = new Set(nur.elemente.map((x) => elementId(x.n)));
  const lage = new Map(e.modell.punkte.map((p) => [p.id, [p.x, p.y] as const]));
  const pt = (id: string): readonly [number, number] => lage.get(id) ?? [NaN, NaN];
  const formen: VersatzForm[] = [];
  for (const x of e.modell.elemente) {
    if (alt.has(x.id)) continue;
    if (x.typ === "linie") formen.push({ art: "linie", p: [pt(x.a), pt(x.b)] });
    else if (x.typ === "bogen") formen.push({ art: "bogen", p: [pt(x.mittelpunkt), pt(x.a), pt(x.b)] });
    else if (x.typ === "kreis") formen.push({ art: "kreis", p: [pt(x.mittelpunkt)], r: x.radius });
    else return { fehler: tr`Versatz ergibt ${x.typ} – nicht unterstützt` };
  }
  if (!formen.length || formen.some((f) => f.p.some((q) => !Number.isFinite(q[0]) || !Number.isFinite(q[1])))) return { fehler: tr("Versatz ergibt nichts") };
  return { formen };
}
export type VersatzForm = { art: "linie" | "bogen" | "kreis"; p: (readonly [number, number])[]; r?: number };

// Alle Versatz-Maße neu rechnen: die Ziele folgen ihren Quellen und dem Wert (gleiche Zahl und Art der Elemente).
// Ein Versatz eines Versatzes rechnet mit den schon nachgeführten Zielen: Durchgänge, bis sich nichts mehr ändert.
// Ohne Löser oder ohne Versatz: unverändert. fehler: ein Versatz geht nicht mehr (zu groß, Kette zerfallen)
// Reihenfolge der Versätze: einer nach denen, deren Ziele er versetzt (Versatz vom Versatz) – dann genügt ein
// Durchgang (plus einer zur Bestätigung), auch wenn die Datei sie umgekehrt aufzählt (sonst Durchgänge × Versätze
// Löser-Aufrufe: 300 umgekehrt verkettete brauchten ~4 s). Kreise lehnt das Schema ab; was übrig bleibt, hinten an.
function versatzReihenfolge(vs: SkMass[]): SkMass[] {
  if (vs.length < 2) return vs;
  const zielVon = new Map<number, number>();
  vs.forEach((x, i) => x.ziele!.forEach((e) => zielVon.set(e, i)));
  const vor = vs.map((x, i) => [...new Set(x.quellen!.map((e) => zielVon.get(e)).filter((j): j is number => j !== undefined && j !== i))]);
  const grad = vor.map((v) => v.length);
  const nach: number[][] = vs.map(() => []);
  vor.forEach((v, i) => v.forEach((j) => nach[j].push(i)));
  const aus: number[] = [];
  const offen = grad.flatMap((g, i) => (g === 0 ? [i] : [])).reverse();
  while (offen.length) {
    const i = offen.pop()!;
    aus.push(i);
    for (const k of nach[i]) if (--grad[k] === 0) offen.push(k);
  }
  const drin = new Set(aus);
  return [...aus, ...vs.map((_, i) => i).filter((i) => !drin.has(i))].map((i) => vs[i]);
}

export function versatzNachfuehren(m: SkizzenModell): { modell: SkizzenModell; fehler?: string } {
  const vs = versatzReihenfolge(m.masse.filter((x) => x.art === "versatz" && x.quellen && x.ziele));
  if (!vs.length || !loeser) return { modell: m };
  let akt = m;
  for (let durchgang = 0; durchgang <= vs.length; durchgang++) {
    let geaendert = false;
    for (const x of vs) {
      const r = versatzRechnen(akt, x.quellen!, (x.seite ?? 1) * x.wert);
      if (!r) return { modell: m };
      if ("fehler" in r) return { modell: m, fehler: tr`Versatz ${x.n}: ${r.fehler}` };
      const ziele = x.ziele!.map((n) => akt.elemente.find((e) => e.n === n));
      if (ziele.length !== r.formen.length || ziele.some((e, i) => !e || e.art !== r.formen[i].art)) return { modell: m, fehler: tr`Versatz ${x.n}: die Kette hat sich verändert` };
      let punkte: SkPunkt[] | null = null;
      let elemente: SkElement[] | null = null;
      ziele.forEach((e, i) => {
        const f = r.formen[i];
        e!.p.forEach((n, j) => {
          const q = f.p[j];
          const liste = punkte ?? akt.punkte;
          const k = liste.findIndex((p) => p.n === n);
          const p = liste[k];
          if (Math.abs(p.u - q[0]) <= RUHE && Math.abs(p.v - q[1]) <= RUHE) return;
          punkte ??= [...akt.punkte];
          punkte[k] = { ...p, u: rasten(q[0]), v: rasten(q[1]) };
        });
        if (e!.art === "kreis" && f.r !== undefined && Math.abs((e!.r ?? 0) - f.r) > RUHE) {
          elemente ??= [...akt.elemente];
          const k = elemente.findIndex((y) => y.n === e!.n);
          elemente[k] = { ...e!, r: rasten(f.r) };
        }
      });
      const pu = punkte as SkPunkt[] | null, el = elemente as SkElement[] | null; // in der Schleife gesetzt
      if (pu || el) {
        geaendert = true;
        akt = { ...akt, ...(pu && { punkte: pu }), ...(el && { elemente: el }) };
      }
    }
    if (!geaendert) break;
  }
  return { modell: akt };
}

// ── Ecke ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Rundung/Fase über den Löser. null: der Löser kann es (noch) nicht – skizze/ecken.ts baut die Ecke dann selbst.
export function eckeLoeser(m: SkizzenModell, punkt: number, o: { radius: number } | { fase: number }): SkizzenModell | { fehler: string } | null {
  if (!loeser) return null;
  const l = zuLoeser(m);
  const halt = sperre(l);
  if (halt) return { fehler: halt };
  const lm = loeser;
  const e = gemessen(l, () => lm.ecke(l, punktId(punkt), o));
  if (!e.ok) return /nicht unterstützt/.test(e.fehler?.meldung ?? "") ? null : { fehler: e.fehler?.meldung ?? tr("Ecke geht nicht") };
  // Die Hülle liefert neue Elemente mit eigenen Ids; übernommen wird das erst, wenn sie es kann
  return null;
}

// ── Vorschläge ───────────────────────────────────────────────────────────────────────────────────────────────
// Löser-`erkennen` (Standard 0,1 mm / 2°) → Formwerk-Bedingungen (Art, Nummern), nach Abweichung. null: Löser fehlt
// oder die Skizze ist zu groß (erkennen vergleicht alle Punkt- und Linienpaare).
// Punkte bzw. Elemente höchstens: erkennen vergleicht paarweise im Hauptfaden (2 000 Punkte ~1 s, 1 000 ~0,3 s)
export const VORSCHLAG_GRENZE = 1000;
export function vorschlaegeErkennen(m: SkizzenModell): { art: BedingungsArt; refs: number[]; abweichung: number }[] | null {
  if (!loeser || m.punkte.length > VORSCHLAG_GRENZE || m.elemente.length > VORSCHLAG_GRENZE) return null;
  const aus: { art: BedingungsArt; refs: number[]; abweichung: number }[] = [];
  const nr = (id: string | undefined) => (id === undefined ? null : nummerAus(id));
  for (const v of loeser.erkennen(zuLoeser(m))) {
    const b = v.bedingung as unknown as Record<string, string | undefined> & { typ: string };
    const paar = (x: string | undefined, y: string | undefined) => {
      const a = nr(x), c = nr(y);
      return a !== null && c !== null ? [a, c] : null;
    };
    let art: BedingungsArt | null = null;
    let refs: number[] | null = null;
    if (b.typ === "waagrecht" || b.typ === "senkrecht") (art = b.typ), (refs = nr(b.l) === null ? null : [nr(b.l)!]);
    else if (b.typ === "deckungsgleich") (art = "deckungsgleich"), (refs = paar(b.p, b.q));
    else if (b.typ === "parallel" || b.typ === "rechtwinklig" || b.typ === "tangential") (art = b.typ), (refs = paar(b.a, b.b));
    if (art && refs) aus.push({ art, refs, abweichung: v.abweichung });
  }
  return aus.sort((a, b) => a.abweichung - b.abweichung);
}
