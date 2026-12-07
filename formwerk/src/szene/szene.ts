// Szene-DB: unveränderliche Momentaufnahmen aus Objekten mit Platzierungsmatrix.
// Jede Aktion erzeugt eine neue Szene; geänderte Objekte sind neue Objekt-Werte, unveränderte werden geteilt.
// Darum ist Undo billig (Momentaufnahmen teilen fast alles) und die Ansicht findet Änderungen per Identität.
//
// Shapes leben im Kern: hier steht nur ihr Handle. Beim Speichern wird daraus ein ShapeRef (schema.ts).

import type { z } from "zod";
import type { Handle, Matrix4, Tag } from "../kern2/protokoll.ts";
import type { Explosion, Gelenk, Gruppe, Komponente, NetzRef, Objekt, ShapeRef, Variable } from "../daten/schema.ts";
import type { Rezept } from "../daten/rezept.ts";
import { tr } from "../sprache/sprache.ts";

// Netz eines Netzkörpers (Objektart „netz“) im Speicher: Punkte (x, y, z je Punkt, körperlokal) und Dreiecke
// (3 Indizes je Dreieck). Unveränderlich wie alles in der Szene – neue Daten heißen neues Objekt; die Arrays
// werden nie verändert, Momentaufnahmen teilen sie. Beim Speichern entsteht daraus ein NetzRef (projekt.ts).
export interface NetzDaten {
  readonly positionen: Float32Array;
  readonly indizes: Uint32Array;
}

// In der Szene steht statt ShapeRef das Handle des Kerns (Körper: dazu basisHandle für `basis`) und statt
// NetzRef das Netz selbst
type MitHandle<T> = T extends { art: "koerper" }
  ? Omit<T, "shape" | "basis"> & { handle: Handle; basisHandle?: Handle }
  : T extends { shape: ShapeRef }
    ? Omit<T, "shape"> & { handle: Handle }
    : T extends { netz: NetzRef }
      ? Omit<T, "netz"> & { netz: NetzDaten }
      : T;
export type SzObjekt = MitHandle<Objekt>;
export type SzArt = SzObjekt["art"];

export interface Szene {
  readonly objekte: ReadonlyMap<string, SzObjekt>; // Einfügereihenfolge = Reihenfolge im Outliner
  readonly gruppen: readonly z.infer<typeof Gruppe>[];
  readonly komponenten: readonly z.infer<typeof Komponente>[];
  readonly variablen: readonly z.infer<typeof Variable>[];
  // Rezepte des Projekts (additiv; fehlt bei Szenen ohne Rezept – ein Rezept ändern ersetzt die ganze Liste)
  readonly rezepte?: readonly Rezept[];
  // Baugruppen-Gelenke (additiv; fehlt bei Szenen ohne Gelenke)
  readonly gelenke?: readonly Gelenk[];
  // Aktive Explosionsansicht (additiv; fehlt im zusammengebauten Zustand)
  readonly explosion?: Explosion;
}

// Auswahl gehört zum Zustand (Plasticity: Auswahl ist rückgängig machbar)
export interface Teilauswahl {
  objekt: string;
  art: "flaeche" | "kante" | "element"; // element: Skizzen-Element/-Punkt, tag = Nummer
  tag: Tag;
}
export interface Auswahl {
  readonly objekte: readonly string[];
  readonly teile: readonly Teilauswahl[];
}
export interface Zustand {
  readonly szene: Szene;
  readonly auswahl: Auswahl;
}

export const LEERE_AUSWAHL: Auswahl = Object.freeze({ objekte: Object.freeze([]), teile: Object.freeze([]) });
export const leereSzene = (): Szene => ({ objekte: new Map(), gruppen: [], komponenten: [], variablen: [] });
export const leererZustand = (): Zustand => ({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });

let zaehler = 0;
export const neueId = (praefix = "o") => `${praefix}${Date.now().toString(36)}${(zaehler++).toString(36)}`;

// Braucht der Körper seine Basis (Shape vor Merkmalen bzw. Magnettaschen) in der Datei? Merkmale und die
// Magnettaschen rechnen aus ihr neu; sonst ist sie bedeutungslos (flach() hat sie vergessen). Eine Stelle für die Szene
// (app/projekt.ts) und den Verlauf im Projekt (verlauf-datei.ts) – der Verlauf schrieb sie für Magnettaschen nicht.
export const brauchtBasis = (o: Extract<SzObjekt, { art: "koerper" }>): boolean => o.basisHandle !== undefined && (!!o.merkmale?.length || o.erzeuger?.art === "magnet");

// ── Änderungen (geben immer eine neue Szene zurück) ─────────────────────────
export function mitObjekt(s: Szene, o: SzObjekt): Szene {
  const objekte = new Map(s.objekte);
  objekte.set(o.id, Object.freeze(o));
  return { ...s, objekte };
}

export function ohneObjekte(s: Szene, ids: Iterable<string>): Szene {
  const weg = new Set(ids);
  const objekte = new Map([...s.objekte].filter(([id]) => !weg.has(id)));
  // Maße, die auf gelöschte Objekte zeigen, fallen mit weg; Komponenten verlieren die Verweise
  for (const [id, o] of objekte) if (o.art === "mass" && o.ziele.some((z) => weg.has(z.objekt))) objekte.delete(id);
  const komponenten = s.komponenten.map((k) => (k.objekte.some((x) => weg.has(x)) ? { ...k, objekte: k.objekte.filter((x) => !weg.has(x)) } : k));
  const gelenke = s.gelenke?.filter((g) => !weg.has(g.a) && !weg.has(g.b));
  const expEintraege = s.explosion?.eintraege.filter((e) => !weg.has(e.id));
  const explosion = s.explosion && expEintraege?.length ? { ...s.explosion, eintraege: expEintraege } : undefined;
  return {
    ...s,
    objekte,
    komponenten,
    gruppen: leerGewordeneOhne(s.gruppen, s.objekte.values(), objekte.values()),
    ...(gelenke?.length ? { gelenke } : { gelenke: undefined }),
    ...(explosion ? { explosion } : { explosion: undefined }),
  };
}

// ── Gruppen (minimal für Sätze; Gruppen als Einheit kommen später) ──────────
type SzGruppe = z.infer<typeof Gruppe>;

// Gruppen, in deren Teilbaum (Gruppe + Untergruppen) mindestens ein Objekt liegt
function belegteGruppen(gruppen: readonly SzGruppe[], objekte: Iterable<SzObjekt>): Set<string> {
  const eltern = new Map(gruppen.map((g) => [g.id, g.eltern]));
  const belegt = new Set<string>();
  // Aufwärts bis zur Wurzel; eine schon belegte Gruppe hat ihre Ahnen schon (und ein Kreis endet so auch)
  for (const o of objekte) for (let g = o.gruppe; g !== undefined && !belegt.has(g); g = eltern.get(g)) belegt.add(g);
  return belegt;
}

// Gruppen, die durch das Löschen leer geworden sind, fallen weg – mit ihren (dann ebenfalls leeren)
// Untergruppen; sonst blieben verwaiste Satz-Gruppen stehen. Schon vorher leere Gruppen bleiben, ebenso die
// Identität der Liste, wenn sich nichts ändert.
function leerGewordeneOhne(gruppen: readonly SzGruppe[], vorher: Iterable<SzObjekt>, nachher: Iterable<SzObjekt>): readonly SzGruppe[] {
  if (!gruppen.length) return gruppen;
  const war = belegteGruppen(gruppen, vorher);
  const ist = belegteGruppen(gruppen, nachher);
  const leer = new Set(gruppen.filter((g) => war.has(g.id) && !ist.has(g.id)).map((g) => g.id));
  if (!leer.size) return gruppen;
  const eltern = new Map(gruppen.map((g) => [g.id, g.eltern]));
  const darunter = (g: SzGruppe) => {
    const gesehen = new Set<string>();
    for (let x: string | undefined = g.id; x !== undefined && !gesehen.has(x); x = eltern.get(x)) {
      if (leer.has(x)) return true;
      gesehen.add(x);
    }
    return false;
  };
  return gruppen.filter((g) => !darunter(g));
}

// Objekte einer Gruppe samt Untergruppen, in Szenen-Reihenfolge
export function gruppenMitglieder(s: Szene, gruppe: string): string[] {
  const eltern = new Map(s.gruppen.map((g) => [g.id, g.eltern]));
  const drin = (g: string | undefined) => {
    const gesehen = new Set<string>();
    for (; g !== undefined && !gesehen.has(g); g = eltern.get(g)) {
      if (g === gruppe) return true;
      gesehen.add(g);
    }
    return false;
  };
  return [...s.objekte.values()].filter((o) => drin(o.gruppe)).map((o) => o.id);
}

// Greifen-Stubs: Gruppen als Einheit kommen später. Bis dahin erweitert
// auswahlErweitern nichts, und verbundKarte kennt keine Verbünde (jedes Objekt steht für sich).
export const auswahlErweitern = (_s: Szene, ids: readonly string[]): string[] => [...ids];
export const verbundKarte = (_s: Szene): Map<string, string[]> => new Map();

export function aendern<T extends SzObjekt>(s: Szene, id: string, f: (o: T) => T): Szene {
  const o = s.objekte.get(id) as T | undefined;
  if (!o) throw new Error(tr`Objekt ${id} gibt es nicht`);
  return mitObjekt(s, f(o));
}

export const platzieren = (s: Szene, id: string, platzierung: Matrix4) => aendern(s, id, (o) => ({ ...o, platzierung }));

// ── Abfragen ───────────────────────────────────────────────────────────────
// Alle Handles der Szene, auch die Basis-Shapes der Merkmale – so halten Verlauf, Kern-Aufräumen und das
// Absturz-Journal (sichern) sie, ohne davon zu wissen. Geteilte Handles können doppelt vorkommen.
// Abgeleitete Handles ohne Platz im Objekt (Kern-Kurven der Skizzen, je Modell zwischengespeichert in
// skizze/kurven.ts) – das Modul meldet sie hier an, damit Verlauf und Aufräumen sie wie Objekt-Handles halten
let abgeleitet: ((o: SzObjekt) => readonly Handle[]) | null = null;
export const abgeleiteteHandlesSetzen = (f: ((o: SzObjekt) => readonly Handle[]) | null) => void (abgeleitet = f);
export function handlesVon(s: Szene): Handle[] {
  const aus: Handle[] = [];
  for (const o of s.objekte.values()) {
    if (abgeleitet && o.art === "skizze") aus.push(...abgeleitet(o));
    if ("handle" in o) aus.push(o.handle);
    if (o.art === "koerper" && o.basisHandle !== undefined) aus.push(o.basisHandle);
  }
  return aus;
}

// Netze der Netzkörper (für die Speichergrenze des Verlaufs); geteilte Netze können doppelt vorkommen. Je Szene
// gemerkt – Szenen sind unveränderlich, und der Verlauf fragt bei jedem Schritt alle Momentaufnahmen.
const netzeJeSzene = new WeakMap<Szene, readonly NetzDaten[]>();
export function netzeVon(s: Szene): readonly NetzDaten[] {
  let aus = netzeJeSzene.get(s);
  if (!aus) {
    const liste: NetzDaten[] = [];
    for (const o of s.objekte.values()) if (o.art === "netz") liste.push(o.netz);
    netzeJeSzene.set(s, (aus = liste));
  }
  return aus;
}
export const netzBytes = (n: NetzDaten) => n.positionen.byteLength + n.indizes.byteLength;

// Was hat sich zwischen zwei Szenen geändert? Per Identität – Objekte werden nie verändert, nur ersetzt.
export function unterschied(alt: Szene, neu: Szene) {
  const neuIds: string[] = [];
  const geaendert: string[] = [];
  const entfernt: string[] = [];
  for (const [id, o] of neu.objekte) {
    const a = alt.objekte.get(id);
    if (!a) neuIds.push(id);
    else if (a !== o) geaendert.push(id);
  }
  for (const id of alt.objekte.keys()) if (!neu.objekte.has(id)) entfernt.push(id);
  return { neu: neuIds, geaendert, entfernt };
}

// Auswahl auf noch Vorhandenes beschränken (nach Löschen, Undo …)
export function auswahlBereinigen(s: Szene, a: Auswahl): Auswahl {
  const objekte = a.objekte.filter((id) => s.objekte.has(id));
  const teile = a.teile.filter((t) => s.objekte.has(t.objekt));
  return objekte.length === a.objekte.length && teile.length === a.teile.length ? a : { objekte, teile };
}
