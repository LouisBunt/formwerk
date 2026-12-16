// WASM-Kern für Protokoll v2: replicad/OpenCascade im selben Thread (Node-Tests) oder im Worker (App).
// Übergangslösung, bis fwkern (nativ) den Vertrag gleich gut erfüllt.

import {
  cast,
  exportSTEP,
  getOC,
  importSTEP,
  makeBSplineApproximation,
  makeCircle,
  makeFace,
  makeLine,
  makePolygon,
  makeThreePointArc,
  measureVolume,
  assembleWire,
  type AnyShape,
  type Edge,
  type Face,
} from "replicad";
import type {
  AnfrageOptionen,
  Anfragen,
  Art,
  BooleanArt,
  Ebene,
  Ergebnisse,
  FlaechenInfo,
  FlaechenTyp,
  Handle,
  Info,
  KantenInfo,
  KantenTyp,
  KernV2,
  Matrix4,
  MessZiel,
  Netz,
  Primitiv,
  Qualitaet,
  Tag,
  TagHistorie,
  Vec3,
} from "../protokoll.ts";
import { LoftFehler, loft as loftOC } from "./loft-oc.js";
import { DREHEN_ACHSE, DREHEN_MIN_WINKEL, DREHEN_TOLERANZ, KEGEL_MIN_STEIGUNG, KEGEL_NULL, KernFehler, PROTOKOLL_VERSION, VERSATZ_SENKRECHT } from "../protokoll.ts";
import { gebiet, tr } from "../../sprache/sprache.ts";

// biome-ignore lint: OpenCascade-Objekte sind untypisiert genug, dass `any` hier ehrlicher ist
type OC = any;
type TopoShape = any;

const HASH_MAX = 2147483647;
const unterArt = { flaeche: "TopAbs_FACE", kante: "TopAbs_EDGE" } as const;
type UnterArt = keyof typeof unterArt;

// Index-Karte der Flächen bzw. Kanten eines Shapes → Tag je Index (1-basiert wie in OpenCascade)
interface TagKarte {
  karte: IndexKarte;
  unter: TopoShape[]; // Index-1 → Teilform
  tags: Tag[]; // Index-1 → Tag
}

interface Eintrag {
  form: AnyShape;
  flaeche: TagKarte;
  kante: TagKarte;
  gueltig?: boolean; // BRepCheck-Ergebnis, einmal je Shape (der Analyzer leckt im WASM-Build ~275 KB je Aufruf)
  profilGueltig?: boolean; // drehen: BRepCheck der aus dieser Kurve gebauten Profilfläche, einmal je Kurve
  // Lesende Anfragen, einmal je Shape gerechnet (Shapes sind unveränderlich): jede Rechnung legt Objekte im WASM-Heap an,
  // deren Speicher dieser Build nie zurückgibt (siehe loesen) – info auf Körper B kostete so 20 KB je Aufruf
  gemerkt?: {
    info?: Info;
    huelle?: Map<string, { min: Vec3; max: Vec3 }>; // Schlüssel: „m:“ + Matrix bzw. „ohne“
    diagonale?: number; // Hüllquader-Diagonale für toleranz
    fangpunkte?: Netz["fangpunkte"];
    ohneTeilung?: boolean; // keine Zylinder- oder ebene Fläche mit so vielen Innenrändern, dass geteiltVernetzen teilt
    schnitte?: Schnitt[]; // die Schnittebenen von geteiltVernetzen (hängen nur vom Shape ab)
    gerade?: boolean[]; // je Kante: liegt auf einer Geraden (hochziehen)
    arten?: FlaechenArt[]; // je Fläche: Art und Lage für die Frage, ob ein Boolean Flächen vereint (boolesch)
    schreiben?: Map<string, Uint8Array>;
  };
}
// Höchstens so viele Hüllen mit Matrix je Shape gemerkt (Ziehen erzeugt laufend neue Matrizen)
const HUELLEN_GEMERKT = 16;
// Höchstens so viele Messungen gemerkt (je Kern)
const MESSUNGEN_GEMERKT = 64;
const gemerkt = (e: Eintrag) => (e.gemerkt ??= {});

// Ergebnisprüfung der Booleans (siehe spurPruefen): ein Volumenkörper eines Operanden
interface Teil {
  x: number; // Operand: 0 Ziel, sonst Werkzeug x
  k: number; // Körper k von `von` des Operanden
  von: number;
  flaechen: number[]; // Indizes in flaeche.unter
}
// Eine Messung der genauen Ergebnisprüfung lieferte nichts – dann wird abgelehnt, nicht angenommen
class NichtMessbar extends Error {}

const fehler = (code: KernFehler["code"], text: string, details?: Record<string, unknown>) => new KernFehler({ code, text, details });
// Ein WASM-Trap (unreachable, Speicherzugriff außerhalb, Emscripten-abort) oder ein Stapelüberlauf
// mitten in OpenCascade lässt dessen Speicher in unbekanntem Zustand zurück – kein Geometriefehler, sondern ein Absturz.
// anfrage meldet ihn als kern_abgestuerzt mit details.beschaedigt; der Worker rechnet danach nicht mehr (wasm.worker.ts),
// PortKern ersetzt ihn (client.ts).
export function istAbsturz(e: unknown): boolean {
  if (e instanceof WebAssembly.RuntimeError) return true;
  const name = (e as Error | null)?.name;
  return (name === "RangeError" || name === "InternalError") && /call stack|recursion/i.test((e as Error).message);
}
// Anzeige-Netz: ab so vielen Innenrändern wird eine Zylinderfläche zum Vernetzen geteilt (geteiltVernetzen), je Sektor
// etwa RAENDER_JE_SEKTOR Ränder, höchstens SEKTOREN_MAX Sektoren. Darunter ist der gewöhnliche Weg schneller als die Teilung.
const TEILUNG_AB_RAENDER = 80;
const RAENDER_JE_SEKTOR = 20;
const SEKTOREN_MAX = 16;
// Ebene Flächen: ab so vielen Innenrändern zum Vernetzen in Kacheln geteilt (Ebenen senkrecht zur Fläche), je Kachel
// etwa RAENDER_JE_KACHEL Ränder, höchstens KACHELN_JE_RICHTUNG_MAX Streifen je Richtung. Darunter lohnt es nicht.
const TEILUNG_EBEN_AB = 120;
const RAENDER_JE_KACHEL = 25;
const KACHELN_JE_RICHTUNG_MAX = 16;
// Schnittebene zum Vernetzen: durch `punkt` (nahe der Mitte des Körpers) mit Einheitsnormale `normale`
interface Schnitt {
  punkt: Vec3;
  normale: Vec3;
}

// Lagen der Schnitte längs einer Richtung durch eine ebene Fläche mit vielen Rändern, für `streifen` Streifen mit etwa
// gleich vielen Rändern. `raender` und [lo, hi] sind Abschnitte auf der Richtung (Hülle jedes Innenrands bzw. der
// Fläche). Ein Schnitt liegt bevorzugt in einer Lücke zwischen den Rändern (nahe der Mitte der Lücke), sonst an der
// Stelle des Anteils; nie näher als 5 % der Randgröße an Anfang, Mitte oder Ende eines Rands (dort berührte die Ebene
// den Rand bzw. enthielte die Naht einer Lochwand) und nie auf dem Rand der Fläche.
function schnittLagen(raender: [number, number][], lo: number, hi: number, streifen: number): number[] {
  if (streifen < 2 || raender.length < 2 || !(hi > lo)) return [];
  const breite = hi - lo, eps = 1e-9 * Math.max(1, Math.abs(lo), Math.abs(hi));
  const mitten = raender.map(([a, b]) => (a + b) / 2).sort((p, q) => p - q);
  const groessen = raender.map(([a, b]) => b - a).sort((p, q) => p - q);
  const typisch = groessen[groessen.length >> 1];
  const vereinigen = (iv: [number, number][]) => {
    const s = [...iv].sort((p, q) => p[0] - q[0]);
    const aus: [number, number][] = [];
    for (const [a, b] of s) {
      const letzte = aus.at(-1);
      if (letzte && a <= letzte[1] + eps) letzte[1] = Math.max(letzte[1], b);
      else aus.push([a, b]);
    }
    return aus;
  };
  // Lücken zwischen den belegten Abschnitten (nicht zwischen Rand der Fläche und erstem bzw. letztem Rand)
  const belegt = vereinigen(raender);
  const luecken: [number, number][] = [];
  for (let i = 1; i < belegt.length; i++) luecken.push([belegt[i - 1][1], belegt[i][0]]);
  // Sperrzonen: Anfang, Mitte und Ende jedes Rands, Anfang und Ende der Fläche
  const zonen: [number, number][] = [[-Infinity, lo + 0.01 * breite], [hi - 0.01 * breite, Infinity]];
  for (const [a, b] of raender) {
    const d = Math.max(0.05 * (b - a), 1e-6 * breite);
    zonen.push([a - d, a + d], [(a + b) / 2 - d, (a + b) / 2 + d], [b - d, b + d]);
  }
  const gesperrt = vereinigen(zonen);
  const frei = (x: number): number | undefined => {
    // binäre Suche nach der Zone, in der x liegen könnte
    let l = 0, h = gesperrt.length - 1;
    while (l < h) {
      const m = (l + h + 1) >> 1;
      if (gesperrt[m][0] <= x) l = m;
      else h = m - 1;
    }
    const [z0, z1] = gesperrt[l];
    if (x < z0 || x > z1) return x;
    const kandidaten = [z0, z1].filter((y) => Number.isFinite(y)).sort((p, q) => Math.abs(p - x) - Math.abs(q - x));
    return kandidaten[0];
  };
  const lagen: number[] = [];
  const kachel = breite / streifen;
  for (let i = 1; i < streifen; i++) {
    const j = Math.min(mitten.length - 1, Math.max(1, Math.round((i * mitten.length) / streifen)));
    const ziel = (mitten[j - 1] + mitten[j]) / 2;
    let beste: [number, number] | undefined, abstand = Infinity;
    for (const g of luecken) {
      const d = ziel < g[0] ? g[0] - ziel : ziel > g[1] ? ziel - g[1] : 0;
      if (d < abstand) [beste, abstand] = [g, d];
    }
    let x = ziel;
    if (beste && abstand <= kachel / 2) {
      const rand = Math.min((beste[1] - beste[0]) / 2, typisch);
      x = Math.min(beste[1] - rand, Math.max(beste[0] + rand, ziel));
    }
    const y = frei(x);
    if (y === undefined || y <= lo || y >= hi) continue;
    if (lagen.some((z) => Math.abs(z - y) < kachel / 4)) continue;
    lagen.push(y);
  }
  return lagen.sort((p, q) => p - q);
}

// Segmentpaare einer Kante (meshEdges) → Polylinie, doppelte Zwischenpunkte entfernt
function polylinie(linien: ArrayLike<number>, start: number, anzahl: number): number[] {
  const p: number[] = [];
  for (let i = start; i < start + anzahl; i++) {
    const x = linien[i * 3], y = linien[i * 3 + 1], z = linien[i * 3 + 2];
    const n = p.length;
    if (n >= 3 && p[n - 3] === x && p[n - 2] === y && p[n - 1] === z) continue;
    p.push(x, y, z);
  }
  return p;
}

// Teilstücke einer geteilten Kante wieder zu einer Polylinie: aneinanderhängen, wo Endpunkte zusammenfallen (die
// Teilungspunkte sind gemeinsame Ecken, also bis auf Rundung gleich), dann so drehen bzw. umkehren, dass sie wie die
// ungeteilte Kante an `anfang` (Anfangspunkt der Kante) beginnt. undefined, wenn die Stücke keine Kette bilden.
function kanteVerketten(stuecke: number[][], anfang: Vec3): number[] | undefined {
  const gleich = (a: number[], i: number, b: number[], j: number) => Math.abs(a[i] - b[j]) <= 1e-5 && Math.abs(a[i + 1] - b[j + 1]) <= 1e-5 && Math.abs(a[i + 2] - b[j + 2]) <= 1e-5;
  const umkehren = (p: number[]) => {
    const q: number[] = [];
    for (let i = p.length - 3; i >= 0; i -= 3) q.push(p[i], p[i + 1], p[i + 2]);
    return q;
  };
  let kette = stuecke[0];
  const rest = stuecke.slice(1);
  while (rest.length > 0) {
    const ende = kette.length - 3;
    let gefunden = false;
    for (let i = 0; i < rest.length && !gefunden; i++) {
      const q = rest[i], qe = q.length - 3;
      if (gleich(kette, ende, q, 0)) kette = kette.concat(q.slice(3));
      else if (gleich(kette, ende, q, qe)) kette = kette.concat(umkehren(q).slice(3));
      else if (gleich(kette, 0, q, qe)) kette = q.concat(kette.slice(3));
      else if (gleich(kette, 0, q, 0)) kette = umkehren(q).concat(kette.slice(3));
      else continue;
      rest.splice(i, 1);
      gefunden = true;
    }
    if (!gefunden) return undefined;
  }
  const a = [anfang[0], anfang[1], anfang[2]], ende = kette.length - 3;
  if (gleich(kette, 0, kette, ende)) {
    // geschlossen: am Anfangspunkt aufschneiden (Fließkomma-Abstand, die Punkte sind float32 gerundet)
    let beste = 0, d = Infinity;
    for (let i = 0; i < ende; i += 3) {
      const di = Math.hypot(kette[i] - a[0], kette[i + 1] - a[1], kette[i + 2] - a[2]);
      if (di < d) [beste, d] = [i, di];
    }
    if (beste > 0) kette = kette.slice(beste, ende).concat(kette.slice(0, beste + 3));
  } else if (Math.hypot(kette[ende] - a[0], kette[ende + 1] - a[1], kette[ende + 2] - a[2]) < Math.hypot(kette[0] - a[0], kette[1] - a[1], kette[2] - a[2])) kette = umkehren(kette);
  return kette;
}

// Text einer nicht abgefangenen Ausnahme. Eine C++-Ausnahme aus OpenCascade kommt im WASM-Build als
// WebAssembly.Exception an (String() ergäbe nur „[object WebAssembly.Exception]“); Typ und what() liefert
// getExceptionMessage. Die Ausnahme gehört danach niemandem mehr – decrementExceptionRefcount gibt sie im WASM-Speicher
// frei (sonst bliebe je Fehlschlag das Ausnahmeobjekt liegen). getExceptionMessage selbst lässt in diesem Build je Aufruf
// einige Dutzend Byte liegen (gemessen: nach rund 600 000 Aufrufen ist der Speicher erschöpft) – für Fehlschläge vertretbar.
export function ausnahmeText(oc: OC, e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "number") return `OpenCascade-Ausnahme ${e}`;
  const WasmAusnahme = (WebAssembly as { Exception?: new (...a: never[]) => object }).Exception;
  if (WasmAusnahme && e instanceof WasmAusnahme) {
    const o = oc as { getExceptionMessage?: (x: unknown) => [string, string?]; decrementExceptionRefcount?: (x: unknown) => void };
    try {
      const [typ, meldung] = o.getExceptionMessage?.(e) ?? [];
      o.decrementExceptionRefcount?.(e);
      const text = [typ, meldung].filter((t) => t && t.trim()).join(": ");
      if (text) return text;
    } catch {
      // keine Auskunft – fester Satz unten
    }
    return tr("interner Fehler in OpenCascade ohne nähere Angabe");
  }
  return String(e);
}
const tupel = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z];
const pnt = (p: { X(): number; Y(): number; Z(): number }): Vec3 => [p.X(), p.Y(), p.Z()];
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const kreuz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const skalar = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function ebenenX(n: Vec3): Vec3 {
  const b: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const d = skalar(b, n);
  return norm([b[0] - n[0] * d, b[1] - n[1] * d, b[2] - n[2] * d]);
}

const istVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

// ── drehen: Achs- und Profilprüfung (wie fwkern, native/src/fwkern/geometry.cpp) ────────────────────────────────
// Strecke in der Profilebene: [s0, h0, s1, h1] mit s = Abstand von der Achse (mit Vorzeichen), h = Höhe längs der Achse
type Strecke = [number, number, number, number];
interface AchsBereich {
  min: number; // kleinstes und größtes s längs der Kante
  max: number;
  unsicher: boolean; // Lage zur Achse nicht sicher entschieden → Ergebnis prüfen (siehe achsAbstand)
  strecke?: Strecke; // nur bei Strecken
  kegelschnitt?: boolean; // Kreis oder Ellipse
}
// Näher an der Achse gilt eine nur abgetastete Kurve (weder Strecke, Kegelschnitt noch B-Spline/Bézier) als unsicher
const DREH_NAEHE = 1e-3;

// Liegt alles der Form in Solids (keine Fläche außerhalb eines Solids, keine Kante außerhalb einer Fläche, kein Punkt
// außerhalb einer Kante)?
function allesInSolids(oc: OC, form: TopoShape): boolean {
  const T = oc.TopAbs_ShapeEnum;
  for (const [art, ausser] of [[T.TopAbs_FACE, T.TopAbs_SOLID], [T.TopAbs_EDGE, T.TopAbs_FACE], [T.TopAbs_VERTEX, T.TopAbs_EDGE]]) {
    const ex = new oc.TopExp_Explorer(form, art, ausser);
    const frei = ex.More() as boolean;
    loesen(ex);
    if (frei) return false;
  }
  return true;
}

function drahtZahl(oc: OC, flaeche: TopoShape): number {
  const ex = explorerHolen(oc, flaeche, oc.TopAbs_ShapeEnum.TopAbs_WIRE);
  try {
    let n = 0;
    for (; ex.More(); ex.Next()) n++;
    return n;
  } finally {
    explorerZurueck(oc, ex);
  }
}

// Überschneidet sich ein geschlossener Streckenzug selbst? Jede Ecke darf genau zwei Strecken gehören (sonst berührt
// sich der Zug dort), Strecken treffen sich nur in gemeinsamen Ecken; jede andere Berührung bis DREHEN_ACHSE zählt,
// auch ein Zurücklaufen auf derselben Geraden. Exakt bis auf diese Toleranz, ohne OCCT.
function streckenUeberschneiden(st: Strecke[]): boolean {
  const T = DREHEN_ACHSE;
  const ecken = st.flatMap(([s0, h0, s1, h1]) => [[s0, h0], [s1, h1]]);
  for (const [s, h] of ecken) if (ecken.filter(([s2, h2]) => Math.hypot(s - s2, h - h2) <= T).length > 2) return true;
  const aufStrecke = (s: number, h: number, [a0, b0, a1, b1]: Strecke) => {
    const vs = a1 - a0, vh = b1 - b0, l2 = vs * vs + vh * vh;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((s - a0) * vs + (h - b0) * vh) / l2)) : 0;
    return Math.hypot(s - a0 - t * vs, h - b0 - t * vh) <= T;
  };
  const eckeVon = (s: number, h: number, [a0, b0, a1, b1]: Strecke) => Math.hypot(s - a0, h - b0) <= T || Math.hypot(s - a1, h - b1) <= T;
  const kreuz2 = (x0: number, y0: number, x1: number, y1: number) => x0 * y1 - y0 * x1;
  const seiten = (o1: number, o2: number) => (o1 < 0 && o2 > 0) || (o1 > 0 && o2 < 0);
  for (let i = 0; i < st.length; i++)
    for (let j = i + 1; j < st.length; j++) {
      const p = st[i], q = st[j];
      for (const [x, y, z] of [[p[0], p[1], q], [p[2], p[3], q], [q[0], q[1], p], [q[2], q[3], p]] as [number, number, Strecke][])
        if (aufStrecke(x, y, z) && !eckeVon(x, y, z)) return true;
      // Nachbarn (gemeinsame Ecke) treffen sich als Strecken nur dort – ein Zurücklaufen fängt schon aufStrecke. Der
      // Vorzeichentest würde an der Ecke Rundungsrauschen werten (8,399999999999999 gegen 8,4 → Scheinschnitt).
      if (eckeVon(p[0], p[1], q) || eckeVon(p[2], p[3], q)) continue;
      const o1 = kreuz2(p[2] - p[0], p[3] - p[1], q[0] - p[0], q[1] - p[1]), o2 = kreuz2(p[2] - p[0], p[3] - p[1], q[2] - p[0], q[3] - p[1]);
      const o3 = kreuz2(q[2] - q[0], q[3] - q[1], p[0] - q[0], p[1] - q[1]), o4 = kreuz2(q[2] - q[0], q[3] - q[1], p[2] - q[0], p[3] - q[1]);
      if (seiten(o1, o2) && seiten(o3, o4)) return true;
    }
  return false;
}

// Prüfregeln für „kegel“ wie im Vertrag (protokoll.ts) und in fwkern – Reihenfolge gleich, damit beide Kerne
// dieselbe Meldung geben. Liefert die bereinigten Radien und die normierte Achse.
function kegelPruefen(def: Extract<Primitiv, { art: "kegel" }>): { r1: number; r2: number; h: number; a: Vec3 } {
  const { radius1, radius2, hoehe } = def;
  if (![radius1, radius2, hoehe].every(Number.isFinite) || !istVec3(def.basis) || !istVec3(def.achse))
    throw fehler("ungueltige_eingabe", tr("Kegel: Basis, Achse, Radien und Höhe müssen endliche Zahlen sein"));
  if (radius1 < 0 || radius2 < 0) throw fehler("ungueltige_eingabe", tr("Kegel: Radien dürfen nicht negativ sein"));
  const r1 = radius1 < KEGEL_NULL ? 0 : radius1, r2 = radius2 < KEGEL_NULL ? 0 : radius2;
  if (r1 === 0 && r2 === 0) throw fehler("ungueltige_eingabe", tr("Kegel: Mindestens ein Radius muss größer als 0 sein"));
  if (!(hoehe > 0) || hoehe < KEGEL_MIN_STEIGUNG * Math.max(Math.abs(r1 - r2), 1))
    throw fehler("ungueltige_eingabe", tr("Kegel: Die Höhe muss größer als 0 sein und mindestens 0,1 % des Radiusunterschieds betragen"));
  if (Math.hypot(...def.achse) < 1e-10) throw fehler("ungueltige_eingabe", tr("Die Achse darf nicht 0 sein")); // wie fwkern
  const a = norm(def.achse);
  if (Math.abs(r1 - r2) < KEGEL_MIN_STEIGUNG * Math.max(hoehe, 1))
    throw fehler("ungueltige_eingabe", tr("Kegel: Die Radien sind (fast) gleich – dafür gibt es den Zylinder"));
  return { r1, r2, h: hoehe, a };
}

// Liste → Array; gibt die Liste frei (Modified/Generated liefern im WASM-Build Kopien).
// Die Elemente gehören danach dem Aufrufer und müssen von ihm freigegeben werden.
// Die Liste ist schon eine eigene Kopie – sie wird hier geleert, eine zweite Kopie braucht es nicht (zwei Aufrufe weniger
// je Liste; mitHistorie fragt je Teilform der Eingaben zwei Listen ab).
function listeZuArray(_oc: OC, liste: TopoShape): TopoShape[] {
  const aus: TopoShape[] = [];
  while (!liste.IsEmpty()) {
    aus.push(liste.First());
    liste.RemoveFirst();
  }
  loesen(liste);
  return aus;
}

// Append gibt das eingefügte Element zurück, im WASM-Build als eigenes TopoDS_Shape. Ohne Destruktor hielte es die Form
// für immer: jeder Körper, der je in einer solchen Liste stand (Argument eines Booleans, des Splitters beim Vernetzen,
// Werkzeug), blieb nach dem Freigeben samt Geometrie liegen – ein neu gelesener gelochter Mantel kostete so beim
// Vernetzen rund 800 KB je Zyklus. Darum die Rückgabe gleich lösen.
function arrayZuListe(oc: OC, formen: TopoShape[]): TopoShape {
  const l = new oc.NCollection_List_TopoDS_Shape();
  for (const f of formen) loesen(l.Append(f));
  return l;
}

// Speicher im WASM-Build (replicad-opencascadejs): delete() ruft für Klassen, die nicht von Standard_Transient erben –
// TopoDS_Shape und Unterklassen, Listen, Explorer, Builder, gp_* –, keinen Destruktor auf. Gemessen allokator-genau
// (vertrag-test „Speicher je …“): ein gelöschtes TopoDS_Shape hält seine TShape samt Geometrie und Teilformen für immer
// (ein gelesener Körper B: 14,2 KB je lesen + freigeben, mit Nullify davor 0,02 KB), eine gelöschte Liste ihre Shapes;
// der Speicher des Objekts selbst (gp_Pnt 32 Byte, gp_Trsf 112 Byte, TopoDS_Shape 32 Byte) bleibt ohnehin belegt.
// Transiente Objekte (Adaptoren, Handles) räumen richtig auf. Darum hier vor delete() selbst leeren: Shapes mit
// Nullify() (auch in einer replicad-Hülle), Listen mit Clear(), Locations mit Identity() (eine gelöschte hielte ihre
// Ortskette samt Datum, gemessen rund 290 Byte je verschobener Form), Explorer mit Init auf ein leeres Shape (Clear() allein
// ließe das durchsuchte Shape stehen: ein gelesener Körper B blieb so mit 16,2 KB je Zyklus liegen, mit Init 2,1 KB).
// Was ein Builder intern hält, lässt sich so nicht freigeben – nur über eigene Methoden wie Clear() (BRepAlgoAPI) oder
// Init (BRepCheck, siehe analyseLeeren).
let leeresShape: TopoShape | undefined;
function loesen(v: unknown): void {
  const x = v as { delete?: () => void; isDeleted?: () => boolean; _wrapped?: unknown } | null | undefined;
  if (!x || typeof x.delete !== "function") return;
  const oc = getOC() as OC;
  const roh = x instanceof oc.TopoDS_Shape ? x : x._wrapped instanceof oc.TopoDS_Shape ? x._wrapped : null;
  if (roh && !(roh as { isDeleted(): boolean }).isDeleted()) (roh as { Nullify(): void }).Nullify();
  else if (x instanceof oc.NCollection_List_TopoDS_Shape) (x as { Clear(): void }).Clear();
  else if (x instanceof oc.TopLoc_Location) (x as { Identity(): void }).Identity(); // gäbe sonst ihre Ortskette nie frei
  else if (x instanceof oc.TopExp_Explorer) {
    leeresShape ??= new oc.TopoDS_Shape();
    (x as { Init(s: TopoShape, a: unknown, b: unknown): void }).Init(leeresShape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  } else if (x instanceof oc.BRepExtrema_DistShapeShape) {
    // hält sonst beide gemessenen Formen (mit einem ganzen Körper dessen Geometrie)
    if (!leererVerbund) {
      const bau = new oc.TopoDS_Builder();
      leererVerbund = new oc.TopoDS_Compound();
      bau.MakeCompound(leererVerbund);
      bau.delete();
    }
    const d = x as { LoadS1(s: TopoShape): void; LoadS2(s: TopoShape): void };
    d.LoadS1(leererVerbund);
    d.LoadS2(leererVerbund);
  }
  x.delete();
}
let leererVerbund: TopoShape | undefined;
// Ein neuer TopExp_Explorer legt seinen Stapel an (gemessen 639 Byte), den ohne Destruktor nie jemand freigibt; über Init
// wiederverwendet kostet er nichts. Wege, die je Fläche einen Explorer brauchen (Ränder zählen, Schnittebenen suchen),
// nehmen ihn darum aus diesem Vorrat und legen ihn danach zurück – an einem neu gelesenen Körper mit 150 Flächen blieben
// sonst rund 100 KB liegen.
let explorerVorrat: { oc: OC; frei: TopoShape[] } | undefined;
function explorerHolen(oc: OC, form: TopoShape, art: unknown): TopoShape {
  const vorrat = explorerVorrat && explorerVorrat.oc === oc ? explorerVorrat : (explorerVorrat = { oc, frei: [] });
  const ex = vorrat.frei.pop() ?? new oc.TopExp_Explorer();
  ex.Init(form, art, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  return ex;
}
// Init auf ein leeres Shape wie in loesen: der Explorer hielte sonst das durchsuchte Shape fest
function explorerZurueck(oc: OC, ex: TopoShape): void {
  leeresShape ??= new oc.TopoDS_Shape();
  ex.Init(leeresShape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const vorrat = explorerVorrat;
  if (vorrat && vorrat.oc === oc) vorrat.frei.push(ex);
  else ex.delete();
}
// Flache Kopie: jede Teilform neu (EmptyCopied), Flächen und Kurven geteilt. Wer auf ihr rechnet, hängt an ihre Kanten,
// was er will – die Kurvenliste jeder Kante ist eine eigene –, und die Vorlage bleibt, wie sie war. Im WASM-Build gibt es
// dafür nichts Fertiges, das seine Kopie wieder hergibt: BRepBuilderAPI_Copy ist nicht gebunden, und
// BRepBuilderAPI_Transform hält Kopie und Karte ohne Destruktor für immer (auch über Perform wiederverwendet: die Karte
// wird nie geleert, eine schon einmal kopierte Teilform käme als ihre alte Kopie zurück). Darum hier von Hand, Ebene für
// Ebene über Explorer aus dem Vorrat; nach `ende` hält nur noch das Ergebnis, was es von der Kopie braucht. Im Heap
// bleiben die Hüllen (16 Byte je Teilform und je Vorkommen in ihrer Elternform).
// Nicht kopiert werden Netz und Polygone (EmptyCopy lässt sie weg). Was sich so nicht treu kopieren lässt – Verbund im
// Verbund, Teilformen außerhalb der üblichen Ordnung (Ecke direkt in einer Fläche), innere Ecken einer Kante (ihre
// Lage auf der Kurve steht an der Ecke und ginge verloren) –, meldet KeineFlacheKopie; kopieVon weicht dann aus.
// Teilweise (`teilen`): Teilformen, für die `teilen` ja sagt, und alle Ecken übernimmt die Kopie, wie sie sind, samt
// allem darunter – für Operationen, die nur an bestimmten Kanten bauen (hochziehen: an den gekrümmten; das Vereinen
// nach einem Boolean: am Rand der vereinten Flächen). Ihr Bild sind sie selbst. Wer eine Kante neu anlegen lässt, muss
// auch alles neu anlegen lassen, was sie trägt.
class KeineFlacheKopie extends Error {}
type Teilen = (teilform: TopoShape, art: unknown) => boolean; // art: TopAbs_ShapeEnum der Teilform
let kopieHelfer: { oc: OC; ort: TopoShape; bau: { Add(s: TopoShape, c: TopoShape): void } } | undefined;
// Ein Stück der Kopie: Vorlage `s` und Kopie `k` (beide am Einheitsort, vorwärts), dazu die Teilformen der Kopie, wie sie
// gebaut wurde (Stück, Richtung, Ort) – null, wenn eine davon geteilt übernommen ist.
type KopieStueck = { s: TopoShape; k: TopoShape; kinder: { t: KopieStueck; richtung: unknown; ort?: TopoShape }[] | null };
// Exportiert nur für vertrag-test (Rückbau an einer Kopie, die ein Rechner ohne Kennzeichen geändert hat)
export class FlachKopie {
  private eimer = new Map<number, KopieStueck[]>();
  private weitere: TopoShape[] = [];
  private oc: OC;
  private ort: TopoShape;
  private bau: { Add(s: TopoShape, c: TopoShape): void };
  private teilen?: Teilen;
  constructor(oc: OC, teilen?: Teilen) {
    this.oc = oc;
    this.teilen = teilen;
    if (!kopieHelfer || kopieHelfer.oc !== oc) kopieHelfer = { oc, ort: new oc.TopLoc_Location(), bau: new oc.TopoDS_Builder() };
    this.ort = kopieHelfer.ort;
    this.bau = kopieHelfer.bau;
  }
  // Kopie einer Teilform am Einheitsort (Richtung egal), falls schon gebaut
  private finde(s: TopoShape): KopieStueck | undefined {
    for (const e of this.eimer.get(this.oc.ReplicadShapeHasher.HashCode(s, HASH_MAX)) ?? []) if (e.s.IsSame(s)) return e;
    return undefined;
  }
  // Arten der direkten Teilformen: [gesucht, nicht innerhalb von]
  private kinder(typ: unknown): [unknown, unknown][] {
    const T = this.oc.TopAbs_ShapeEnum;
    if (typ === T.TopAbs_EDGE) return [[T.TopAbs_VERTEX, T.TopAbs_SHAPE]];
    if (typ === T.TopAbs_WIRE) return [[T.TopAbs_EDGE, T.TopAbs_SHAPE]];
    if (typ === T.TopAbs_FACE) return [[T.TopAbs_WIRE, T.TopAbs_SHAPE]];
    if (typ === T.TopAbs_SHELL) return [[T.TopAbs_FACE, T.TopAbs_SHAPE]];
    if (typ === T.TopAbs_SOLID) return [[T.TopAbs_SHELL, T.TopAbs_SHAPE]];
    if (typ === T.TopAbs_COMPSOLID) return [[T.TopAbs_SOLID, T.TopAbs_SHAPE]];
    if (typ === T.TopAbs_COMPOUND)
      return [
        [T.TopAbs_COMPSOLID, T.TopAbs_SHAPE], [T.TopAbs_SOLID, T.TopAbs_COMPSOLID], [T.TopAbs_SHELL, T.TopAbs_SOLID], [T.TopAbs_FACE, T.TopAbs_SHELL],
        [T.TopAbs_WIRE, T.TopAbs_FACE], [T.TopAbs_EDGE, T.TopAbs_WIRE], [T.TopAbs_VERTEX, T.TopAbs_EDGE],
      ];
    return [];
  }
  // `s`: eigene Hülle am Einheitsort; sie wird Schlüssel der Karte und gehört danach der Kopie
  private bauen(s: TopoShape): KopieStueck {
    const oc = this.oc, T = oc.TopAbs_ShapeEnum, R = oc.TopAbs_Orientation;
    s.Orientation(R.TopAbs_FORWARD);
    const k = s.EmptyCopied();
    const h = oc.ReplicadShapeHasher.HashCode(s, HASH_MAX);
    const liste = this.eimer.get(h) ?? [];
    const stueck: KopieStueck = { s, k, kinder: [] };
    liste.push(stueck);
    this.eimer.set(h, liste);
    let n = 0;
    for (const [gesucht, ohne] of this.kinder(s.ShapeType())) {
      const ex = explorerHolen(oc, s, gesucht);
      let c: TopoShape | undefined;
      try {
        if (ohne !== T.TopAbs_SHAPE) ex.Init(s, gesucht, ohne);
        for (; ex.More(); ex.Next()) {
          n++;
          c = ex.Current();
          const richtung = c.Orientation();
          if (gesucht === T.TopAbs_VERTEX && richtung !== R.TopAbs_FORWARD && richtung !== R.TopAbs_REVERSED) throw new KeineFlacheKopie();
          if (this.teilen && (gesucht === T.TopAbs_VERTEX || this.teilen(c, gesucht))) {
            this.bau.Add(k, c); // unverändert übernommen, samt Richtung und Ort
            loesen(c);
            c = undefined;
            stueck.kinder = null;
            continue;
          }
          let t = this.finde(c), ort: TopoShape | undefined;
          if (!t) {
            const l = c.Location();
            if (l.IsIdentity()) l.delete();
            else {
              ort = l;
              c.Location(this.ort, false);
              t = this.finde(c);
            }
          }
          const eigen = c;
          c = undefined; // ab hier gehört die Hülle der Karte (bauen) oder ist gelöst
          if (t) loesen(eigen);
          else {
            try {
              t = this.bauen(eigen);
            } catch (e) {
              loesen(ort);
              throw e;
            }
          }
          stueck.kinder?.push({ t, richtung, ort }); // der Ort gehört ab hier dem Stück
          if (!stueck.kinder) loesen(ort);
          const kc = t.k;
          kc.Orientation(richtung);
          if (ort) kc.Location(ort, false);
          this.bau.Add(k, kc);
          kc.Orientation(R.TopAbs_FORWARD);
          if (ort) kc.Location(this.ort, false);
        }
      } finally {
        loesen(c);
        explorerZurueck(oc, ex);
      }
    }
    if (n !== s.NbChildren()) throw new KeineFlacheKopie();
    if (s.Closed() !== k.Closed()) k.Closed(s.Closed());
    if (s.Infinite() !== k.Infinite()) k.Infinite(s.Infinite());
    if (s.Convex() !== k.Convex()) k.Convex(s.Convex());
    if (s.Orientable() !== k.Orientable()) k.Orientable(s.Orientable());
    return stueck;
  }
  // Eine Form samt allem darunter kopieren; mehrere Formen teilen sich in der Kopie, was sie in der Vorlage teilen
  aufnehmen(form: TopoShape): void {
    const s = form.Located(this.ort, false);
    if (this.finde(s)) loesen(s);
    else {
      try {
        this.bauen(s);
      } catch (e) {
        if (!this.finde(s)) loesen(s);
        throw e;
      }
    }
  }
  // Bild einer aufgenommenen Form oder einer ihrer Teilformen. Gilt bis `ende` und gehört der Kopie (nicht selbst
  // freigeben). `gerichtet`: mit der Richtung von `s` – sonst unbestimmt (für Karten und Historie zählt sie nicht).
  private bild(s: TopoShape, gerichtet: boolean): TopoShape {
    let k = this.finde(s)?.k, ort: TopoShape | undefined;
    if (!k) {
      ort = s.Location();
      if (ort.IsIdentity()) {
        ort.delete(); // schon am Einheitsort gesucht
        ort = undefined;
      } else {
        const t = s.Located(this.ort, false);
        k = this.finde(t)?.k;
        loesen(t);
      }
    }
    try {
      if (!k && this.teilen) return s; // unverändert übernommen
      if (!k) throw fehler("geometrie_fehlgeschlagen", tr("Interner Fehler: Teilform fehlt in der Kopie"));
      if (!ort && !gerichtet) return k;
      const b = ort ? k.Located(ort, false) : k.Oriented(s.Orientation());
      if (ort && gerichtet) b.Orientation(s.Orientation());
      this.weitere.push(b);
      return b;
    } finally {
      loesen(ort);
    }
  }
  form(s: TopoShape): TopoShape { return this.bild(s, true); }
  teil(s: TopoShape): TopoShape { return this.bild(s, false); }

  // Rückbau nach einer Operation, die auf einer vollen Kopie gerechnet hat (lokalVereinen): Was die Operation an der Kopie
  // nicht angefasst hat, wird wieder die Vorlage – das Ergebnis teilt es dann mit ihr, statt eine zweite Kopie zu halten.
  // Die Operation selbst sieht die Vorlage nie; sie kann also nichts an ihr verändern, auch nicht, was die Vorlage mit
  // anderen Formen teilt.
  // Unangefasst heißt: dieselben Teilformen, jede selbst wieder ihre Vorlage, und derselbe Inhalt. Ein Stück, dessen
  // Kennzeichen „geändert“ nicht steht, hat denselben Inhalt – BRep_Builder und TopoDS_Builder setzen es bei jeder
  // Änderung an Kurven, Toleranz oder Teilformen, `kennzeichenLoeschen` hat es vorher an der ganzen Kopie gelöscht.
  // Ausnahme Ecken: ShapeFix_Edge::FixSameParameter (im Vereinen) hebt ihre Toleranz über
  // ShapeFix_ShapeTolerance::SetTolerance, ohne das Kennzeichen zu setzen – an Ecken vergleicht der Rückbau darum immer
  // Punkt und Toleranz (eckeGleich).
  // Steht es, vergleicht der Rückbau an Kanten und Flächen den Inhalt (inhaltGleich) – der Rechner setzt das Kennzeichen
  // auch an Kanten, deren Inhalt er gleich lässt (an einer Lochplatte an allen Lochrändern); andere Stücke mit gesetztem
  // Kennzeichen gelten als verändert.
  // Was neu ist oder verändert, bleibt, wie die Operation es gebaut hat; eine Form, in der beides vorkommt, wird neu
  // zusammengesetzt (EmptyCopied mit den abgebildeten Teilformen in derselben Reihenfolge, Richtung und Lage). Damit hat
  // das Ergebnis denselben Aufbau wie das der Operation: Karten über beide zählen gleich (siehe lokalVereinen). Ob der
  // Rückbau ein gültiges Ergebnis liefert, prüft der Aufrufer (BRepCheck) – im Zweifel gilt „verändert“, das kostet nur
  // Speicher.
  private rueck?: Map<number, KopieStueck[]>;
  kennzeichenLoeschen(): void {
    this.rueck = new Map();
    for (const liste of this.eimer.values())
      for (const e of liste) {
        e.k.Modified(false);
        const h = this.oc.ReplicadShapeHasher.HashCode(e.k, HASH_MAX);
        const r = this.rueck.get(h) ?? [];
        r.push(e);
        this.rueck.set(h, r);
      }
  }
  private stueckVon(x: TopoShape): KopieStueck | undefined {
    for (const e of this.rueck?.get(this.oc.ReplicadShapeHasher.HashCode(x, HASH_MAX)) ?? []) if (e.k.IsSame(x)) return e;
    return undefined;
  }
  // `u`: Ergebnis der Operation. Rückgabe: eine eigene Hülle (Richtung und Ort wie `u`), die der Aufrufer freigibt.
  zurueckbauen(u: TopoShape): TopoShape {
    const oc = this.oc, T = oc.TopAbs_ShapeEnum, R = oc.TopAbs_Orientation;
    // y: Bild (am Einheitsort, vorwärts); selbst: y ist die Form der Operation selbst; zurueck: y ist die Vorlage
    type Bild = { y: TopoShape; selbst: boolean; zurueck: boolean };
    type Kind = { b: Bild; richtung: unknown; ort?: TopoShape };
    const ausKopie = new Map<KopieStueck, Bild>();
    this.rueckBilder = ausKopie;
    const fremd = new Map<number, { x: TopoShape; b: Bild }[]>();
    const eigene = this.weitere; // Hüllen, die der Rückbau selbst hält – bis `ende`
    // Teilformen einer Form der Operation, so wie sie jetzt dasteht
    const durchsuchen = (x: TopoShape): Kind[] => {
      const kinder: Kind[] = [];
      let n = 0;
      for (const [gesucht, ohne] of this.kinder(x.ShapeType())) {
        const ex = explorerHolen(oc, x, gesucht);
        try {
          if (ohne !== T.TopAbs_SHAPE) ex.Init(x, gesucht, ohne);
          for (; ex.More(); ex.Next()) {
            n++;
            const c = ex.Current();
            const richtung = c.Orientation();
            const l = c.Location();
            let ort: TopoShape | undefined;
            if (l.IsIdentity()) l.delete();
            else {
              ort = l;
              eigene.push(l);
              c.Location(this.ort, false);
            }
            c.Orientation(R.TopAbs_FORWARD);
            const t = this.stueckVon(c);
            if (t) loesen(c);
            kinder.push({ b: t ? ausStueck(t) : ausFremd(c), richtung, ort });
          }
        } finally {
          explorerZurueck(oc, ex);
        }
      }
      if (n !== x.NbChildren()) throw new KeineFlacheKopie();
      return kinder;
    };
    // Bild aus Teilformen: alle selbst → die Form selbst; sonst neu zusammengesetzt
    const zusammensetzen = (x: TopoShape, kinder: Kind[]): Bild => {
      if (kinder.every((c) => c.b.selbst)) return { y: x, selbst: true, zurueck: false };
      const y = x.EmptyCopied();
      eigene.push(y);
      for (const { b, richtung, ort } of kinder) {
        b.y.Orientation(richtung);
        if (ort) b.y.Location(ort, false);
        this.bau.Add(y, b.y);
        b.y.Orientation(R.TopAbs_FORWARD);
        if (ort) b.y.Location(this.ort, false);
      }
      if (x.Closed() !== y.Closed()) y.Closed(x.Closed());
      if (x.Infinite() !== y.Infinite()) y.Infinite(x.Infinite());
      if (x.Convex() !== y.Convex()) y.Convex(x.Convex());
      if (x.Orientable() !== y.Orientable()) y.Orientable(x.Orientable());
      return { y, selbst: false, zurueck: false };
    };
    const ausStueck = (t: KopieStueck): Bild => {
      const fertig = ausKopie.get(t);
      if (fertig) return fertig;
      let b: Bild;
      // Die Teilformen eines Stücks sind die, mit denen es gebaut wurde: Teilformen tauscht OpenCascade nicht in einer
      // fertigen Form aus (TopoDS_Builder lehnt das ab), es baut eine neue. Nur wenn ihre Zahl nicht mehr stimmt, wird
      // die Kopie neu durchsucht.
      const gebaut = !!t.kinder && t.k.NbChildren() === t.kinder.length;
      const kinder = gebaut ? t.kinder!.map((c) => ({ b: ausStueck(c.t), richtung: c.richtung, ort: c.ort })) : durchsuchen(t.k);
      const typ = t.k.ShapeType();
      const zurueck = gebaut && kinder.every((c) => c.b.zurueck) && (typ === T.TopAbs_VERTEX ? eckeGleich(oc, t.k, t.s) : !t.k.Modified() || ((typ === T.TopAbs_EDGE || typ === T.TopAbs_FACE) && inhaltGleich(oc, t.k, t.s)));
      b = zurueck ? { y: t.s, selbst: false, zurueck: true } : zusammensetzen(t.k, kinder);
      ausKopie.set(t, b);
      return b;
    };
    // `x`: eigene Hülle am Einheitsort, vorwärts, keine Kopie; gehört danach dem Rückbau
    const ausFremd = (x: TopoShape): Bild => {
      const h = oc.ReplicadShapeHasher.HashCode(x, HASH_MAX);
      for (const e of fremd.get(h) ?? [])
        if (e.x.IsSame(x)) {
          loesen(x);
          return e.b;
        }
      eigene.push(x);
      const b = zusammensetzen(x, durchsuchen(x));
      const liste = fremd.get(h) ?? [];
      liste.push({ x, b });
      fremd.set(h, liste);
      return b;
    };
    try {
      const wurzel = u.Located(this.ort, false);
      wurzel.Orientation(R.TopAbs_FORWARD);
      const t = this.stueckVon(wurzel);
      if (t) loesen(wurzel);
      const b = t ? ausStueck(t) : ausFremd(wurzel);
      const l = u.Location();
      try {
        const aus = b.y.Located(l, false);
        aus.Orientation(u.Orientation());
        return aus;
      } finally {
        loesen(l);
      }
    } finally {
      fremd.clear();
    }
  }
  private rueckBilder?: Map<KopieStueck, { y: TopoShape }>;
  // Bild einer Teilform der Vorlage im Ergebnis von zurueckbauen (Richtung unbestimmt) – oder undefined, wenn es sie
  // dort nicht mehr gibt. Gilt bis `ende` und gehört der Kopie.
  zurueckgebaut(s: TopoShape): TopoShape | undefined {
    const t = this.finde(s);
    if (t) return this.rueckBilder?.get(t)?.y;
    const ort = s.Location();
    try {
      if (ort.IsIdentity()) return undefined;
      const s0 = s.Located(this.ort, false);
      const y = this.rueckBilder?.get(this.finde(s0)!)?.y;
      loesen(s0);
      if (!y) return undefined;
      const b = y.Located(ort, false);
      this.weitere.push(b);
      return b;
    } finally {
      loesen(ort);
    }
  }
  ende(): void {
    for (const liste of this.eimer.values())
      for (const { s, k, kinder } of liste) {
        loesen(s);
        loesen(k);
        for (const c of kinder ?? []) loesen(c.ort);
      }
    this.eimer.clear();
    this.rueck?.clear();
    this.rueckBilder?.clear();
    for (const b of this.weitere) loesen(b);
    this.weitere = [];
  }
}
// Hat die Ecke `x` (Kopie) noch Punkt und Toleranz ihrer Vorlage `s` (beide am Einheitsort)? Für FlachKopie.zurueckbauen,
// unabhängig vom Kennzeichen „geändert“: ShapeFix_ShapeTolerance::SetTolerance hebt die Toleranz, ohne es zu setzen.
// Steht es, gilt die Ecke als verändert (ihre Lage auf Kanten ist sonst nicht zu lesen; BRep_Builder setzt es bei jeder
// Änderung). Gelesen ohne neue Objekte (Punkt und Toleranz über BRep_Tool legten je Ecke Hüllen und einen gp_Pnt an, die
// dieser Build nie freigibt): ein Hüllquader aus der Ecke allein ist ihr Punkt, mit Lücke um ihre Toleranz größer.
let eckenPuffer: { oc: OC; box: TopoShape } | undefined;
function eckeGleich(oc: OC, x: TopoShape, s: TopoShape): boolean {
  if (x.Modified()) return false;
  if (x.Closed() !== s.Closed() || x.Infinite() !== s.Infinite() || x.Convex() !== s.Convex() || x.Orientable() !== s.Orientable()) return false;
  if (!eckenPuffer || eckenPuffer.oc !== oc) eckenPuffer = { oc, box: new oc.Bnd_Box() };
  const box = eckenPuffer.box;
  const lage = (v: TopoShape): number[] => {
    box.SetVoid();
    box.SetGap(0);
    oc.BRepBndLib.Add(v, box, false);
    const mitLuecke = [box.GetXMin(), box.GetYMin(), box.GetZMin(), box.GetXMax(), box.GetYMax(), box.GetZMax()];
    box.SetGap(0);
    return [...mitLuecke, box.GetXMin(), box.GetYMin(), box.GetZMin()];
  };
  const a = lage(x), b = lage(s);
  return a.every((w, i) => w === b[i]);
}
// Hat die Kopie `x` noch denselben Inhalt wie ihre Vorlage `s` (beide am Einheitsort)? Für FlachKopie.zurueckbauen –
// ohne die Teilformen, die vergleicht gleichGebaut. Ecken vergleicht eckeGleich. Kante: Toleranz, Kennzeichen
// entartet / gleicher Parameter / gleicher Bereich, die 3D-Kurve und jede Kurve auf einer Fläche – dieselbe Geometrie
// (dasselbe Objekt), Ort und Bereich, in derselben Reihenfolge. Fläche: Toleranz, natürliche Begrenzung, dieselbe
// Fläche am selben Ort. Dazu bei allen die Kennzeichen geschlossen, unendlich, konvex, orientierbar. Was hier nicht
// verglichen wird (Netze, Polygone, die Lage der Kurvenenden in der Fläche), lässt die Kopie weg oder rechnet OpenCascade
// neu – im Zweifel gilt „verändert“: dann bleibt die Kopie, und das kostet nur Speicher.
let inhaltPuffer: { oc: OC; l1: TopoShape; l2: TopoShape } | undefined;
function inhaltGleich(oc: OC, x: TopoShape, s: TopoShape): boolean {
  const T = oc.TopAbs_ShapeEnum;
  if (x.Closed() !== s.Closed() || x.Infinite() !== s.Infinite() || x.Convex() !== s.Convex() || x.Orientable() !== s.Orientable()) return false;
  const typ = x.ShapeType();
  if (typ === T.TopAbs_VERTEX) return eckeGleich(oc, x, s);
  if (typ !== T.TopAbs_EDGE && typ !== T.TopAbs_FACE) return true;
  if (!inhaltPuffer || inhaltPuffer.oc !== oc) inhaltPuffer = { oc, l1: new oc.TopLoc_Location(), l2: new oc.TopLoc_Location() };
  const { l1, l2 } = inhaltPuffer;
  const B = oc.BRep_Tool;
  const halter: { delete(): void }[] = [];
  const weg = <V>(v: V): V => {
    if (v && typeof (v as { delete?: unknown }).delete === "function") halter.push(v as unknown as { delete(): void });
    return v;
  };
  const dasselbe = (a: { isAliasOf(b: unknown): boolean } | null, b: unknown) => (a === null ? b === null : b !== null && a.isAliasOf(b));
  let gx: TopoShape | undefined, gs: TopoShape | undefined;
  try {
    if (typ === T.TopAbs_FACE) {
      gx = oc.TopoDS.Face(x);
      gs = oc.TopoDS.Face(s);
      if (B.Tolerance(gx) !== B.Tolerance(gs) || B.NaturalRestriction(gx) !== B.NaturalRestriction(gs)) return false;
      const a = weg(B.Surface(gx, l1)), b = weg(B.Surface(gs, l2));
      return dasselbe(a, b) && l1.IsEqual(l2);
    }
    gx = oc.TopoDS.Edge(x);
    gs = oc.TopoDS.Edge(s);
    if (B.Tolerance(gx) !== B.Tolerance(gs) || B.Degenerated(gx) !== B.Degenerated(gs) || B.SameParameter(gx) !== B.SameParameter(gs) || B.SameRange(gx) !== B.SameRange(gs)) return false;
    const a = B.Curve(gx, l1, 0, 0), b = B.Curve(gs, l2, 0, 0);
    weg(a.returnValue);
    weg(b.returnValue);
    if (!dasselbe(a.returnValue, b.returnValue)) return false;
    if (a.returnValue && (!l1.IsEqual(l2) || a.First !== b.First || a.Last !== b.Last)) return false;
    for (let i = 1; ; i++) {
      const p = B.CurveOnSurface(gx, l1, 0, 0, i), q = B.CurveOnSurface(gs, l2, 0, 0, i);
      for (const v of [p.C, p.S, q.C, q.S]) weg(v);
      if (!p.C && !q.C) return true;
      if (!dasselbe(p.C, q.C) || !dasselbe(p.S, q.S) || !l1.IsEqual(l2) || p.First !== q.First || p.Last !== q.Last) return false;
      if (i > 64) return false;
    }
  } finally {
    for (const h of halter) h.delete();
    loesen(gx);
    loesen(gs);
    // die Puffer hielten sonst den Ort der zuletzt gelesenen Kurve oder Fläche fest
    l1.Identity();
    l2.Identity();
  }
}
// Kopie von Formen, auf der eine Operation rechnen darf (siehe FlachKopie): `form` und `teil` nennen die Bilder, `ende`
// gibt sie frei. Ausweichweg für Formen, die sich nicht flach kopieren lassen: BRepBuilderAPI_Transform wie Fase und
// Rundung, alle Formen in einem Verbund – diese Kopie bleibt im Heap liegen.
interface Kopie {
  form(s: TopoShape): TopoShape;
  teil(s: TopoShape): TopoShape;
  ende(): void;
}
function kopieVon(oc: OC, formen: TopoShape[], teilen?: Teilen): Kopie {
  const flach = new FlachKopie(oc, teilen);
  try {
    for (const f of formen) flach.aufnehmen(f);
    return flach;
  } catch (e) {
    if (istAbsturz(e)) throw e;
    // KeineFlacheKopie – oder OpenCascade hat beim Zusammensetzen abgelehnt: in beiden Fällen der Ausweichweg
    flach.ende();
  }
  const [r, gc] = lokalGC();
  const verbund = r(new oc.TopoDS_Compound()), bau = r(new oc.TopoDS_Builder());
  bau.MakeCompound(verbund);
  for (const f of formen) bau.Add(verbund, f);
  const tief = r(new oc.BRepBuilderAPI_Transform(verbund, r(new oc.gp_Trsf()), true, false));
  const bild = (s: TopoShape) => r(tief.ModifiedShape(s));
  return { form: bild, teil: bild, ende: gc };
}
// Schatten eines Eintrags: dieselben Tags an den Bildern seiner Teilformen in einer Kopie – für mitHistorie nach einer
// Operation, die auf der Kopie gerechnet hat. Steht ein Bild unverändert im Ergebnis, behält es so seinen Tag.
function schattenVon(e: Eintrag, kopie: Kopie): Eintrag {
  const bilder = (k: TagKarte): TagKarte => ({ ...k, unter: k.unter.map((s) => kopie.teil(s)) });
  return { form: e.form, flaeche: bilder(e.flaeche), kante: bilder(e.kante) };
}
// Punkt einer Kurve (BRepAdaptor_Curve) über D0 in einen Puffer, wie Value, aber ohne je Abfrage ein neues gp_Pnt
// (32 Byte, die ohne Destruktor liegen blieben)
let punktPuffer: { oc: OC; p: TopoShape } | undefined;
function kurvenPunkt(oc: OC, a: { D0(u: number, p: TopoShape): void }, u: number): Vec3 {
  const puffer = punktPuffer && punktPuffer.oc === oc ? punktPuffer : (punktPuffer = { oc, p: new oc.gp_Pnt() });
  a.D0(u, puffer.p);
  return pnt(puffer.p);
}
// Puffer von info (infoRechnen): Inhalte, Längen und Volumen über ein GProp_GProps, der Hüllquader in einem Bnd_Box, Punkt
// und Ableitungen einer Fläche in gp_Pnt und gp_Vec. Neu angelegt blieben sie je Fläche, Kante bzw. Anfrage liegen
// (GProp_GProps 128 Byte, Bnd_Box samt Ecken 128, gp_Pnt und gp_Vec je 32). BRepGProp setzt die Eigenschaften zu Beginn
// selbst zurück, SetVoid macht den Quader so leer wie einen neuen.
interface InfoPuffer {
  oc: OC;
  eigenschaften: TopoShape;
  huelle: TopoShape;
  p: TopoShape;
  du: TopoShape;
  dv: TopoShape;
}
let infoPuffer: InfoPuffer | undefined;
function infoPufferHolen(oc: OC): InfoPuffer {
  if (infoPuffer && infoPuffer.oc === oc) return infoPuffer;
  return (infoPuffer = { oc, eigenschaften: new oc.GProp_GProps(), huelle: new oc.Bnd_Box(), p: new oc.gp_Pnt(), du: new oc.gp_Vec(), dv: new oc.gp_Vec() });
}
// Ein BRepAlgoAPI-Builder hält nach Clear() noch sein Ergebnis und die Listen der Operanden – ohne Destruktor für immer.
// Ein zweiter Lauf auf zwei Punkten ersetzt beides durch winzige Shapes, danach Clear() wie üblich.
// Die beiden Punkte und ihre Listen entstehen einmal je Kern-Bau: je Aufruf neu gebaut blieben Punkt, Punkt-Builder, Hülle
// und Liste zweimal im Heap liegen.
let ablage: { oc: OC; punkte: TopoShape[]; listen: TopoShape[] } | undefined;
function ablagePunkte(oc: OC): NonNullable<typeof ablage> {
  if (ablage && ablage.oc === oc) return ablage;
  const punkte = [0, 1].map((x) => {
    const p = new oc.gp_Pnt(x, 0, 0), bau = new oc.BRepBuilderAPI_MakeVertex(p), punkt = bau.Vertex();
    loesen(bau);
    loesen(p);
    return punkt;
  });
  return (ablage = { oc, punkte, listen: punkte.map((punkt) => arrayZuListe(oc, [punkt])) });
}
function builderAblegen(oc: OC, op: { SetArguments(l: TopoShape): void; SetTools(l: TopoShape): void; Build(p: TopoShape): void; Clear(): void }): void {
  const { listen } = ablagePunkte(oc);
  const fortschritt = new oc.Message_ProgressRange();
  try {
    op.SetArguments(listen[0]);
    op.SetTools(listen[1]);
    op.Build(fortschritt);
    op.Clear();
  } finally {
    loesen(fortschritt);
  }
}
// MakeThickSolid hält nach dem Lauf Körper, Ergebnis und alle Zwischenstände des Versetzens – ohne Destruktor für immer,
// also auch die Kopie, auf der op_schale rechnet. Ein zweiter Lauf auf einem Punkt beginnt mit dem Leeren all dessen und
// endet sofort (kein Körper).
function schaleAblegen(oc: OC, op: { MakeThickSolidByJoin(...a: unknown[]): void }): void {
  const leer = new oc.NCollection_List_TopoDS_Shape();
  try {
    op.MakeThickSolidByJoin(ablagePunkte(oc).punkte[0], leer, 1, 1e-6, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false);
  } catch (e) {
    if (istAbsturz(e)) throw e;
    // OpenCascade lehnt den Punkt ab – geleert ist dann schon
  } finally {
    loesen(leer);
  }
}
// Wie localGC von replicad, gibt aber über loesen frei
type Aufraeumer = <T>(v: T) => T;
function lokalGC(): [Aufraeumer, () => void] {
  const liste = new Set<unknown>();
  return [
    (v) => (liste.add(v), v),
    () => {
      for (const v of liste) loesen(v);
      liste.clear();
    },
  ];
}
// cast legt eine eigene Hülle um eine Kopie an; das übergebene Shape (Rückgabe eines Builders) wird hier gelöst
function alsForm(roh: TopoShape): AnyShape {
  const form = cast(roh) as AnyShape;
  loesen(roh);
  return form;
}

// BRepCheck_Analyzer gibt im WASM-Build bei delete() seine Ergebniskarte nicht frei – je geprüftem Körper blieben bis
// zu ~350 KB im Heap (Bajonett in 0.8, allokator-genau gemessen; wie BRepAlgoAPI ohne Clear(), siehe boolesch).
// Init auf einen einzelnen Punkt leert die Karte vorher; IsValid muss schon gelesen sein. Löschen bleibt beim Aufrufer.
function analyseLeeren(oc: OC, a: { Init(s: TopoShape, geometrie: boolean): void }): void {
  a.Init(ablagePunkte(oc).punkte[0], false);
}

// Ersatz für TopTools_IndexedMapOfShape (im WASM-Build nicht konstruierbar): Hash + IsSame,
// also dieselbe Gleichheit wie OpenCascades ShapeMapHasher (TShape + Lage, Orientierung egal)
class IndexKarte {
  private eimer = new Map<number, { s: TopoShape; i: number }[]>();
  private anzahl = 0;
  private oc: OC;
  constructor(oc: OC) {
    this.oc = oc;
  }
  private hash(s: TopoShape): number {
    return this.oc.ReplicadShapeHasher.HashCode(s, HASH_MAX);
  }
  Add(s: TopoShape): number {
    const i = this.FindIndex(s);
    if (i > 0) return i;
    const h = this.hash(s);
    const liste = this.eimer.get(h) ?? [];
    liste.push({ s, i: ++this.anzahl });
    this.eimer.set(h, liste);
    return this.anzahl;
  }
  FindIndex(s: TopoShape): number {
    for (const e of this.eimer.get(this.hash(s)) ?? []) if (e.s.IsSame(s)) return e.i;
    return 0;
  }
  delete() {
    this.eimer.clear();
  }
}

// Explorer aus dem Vorrat: ein neuer ließe bei jedem neuen Shape zweimal 639 Byte liegen (Flächen, Kanten)
function karteBauen(oc: OC, form: TopoShape, art: UnterArt): { karte: IndexKarte; unter: TopoShape[] } {
  const karte = new IndexKarte(oc);
  const unter: TopoShape[] = [];
  const ex = explorerHolen(oc, form, oc.TopAbs_ShapeEnum[unterArt[art]]);
  try {
    for (; ex.More(); ex.Next()) {
      const s = ex.Value();
      const i = karte.Add(s);
      if (i > unter.length) unter.push(s);
      else loesen(s); // dieselbe Teilform noch einmal (geteilte Kante) – Hülle gleich wieder frei
    }
  } finally {
    explorerZurueck(oc, ex);
  }
  return { karte, unter };
}

// Flächen- und Kantenkarte in einem Durchgang, dazu je Kante die Flächen, in denen sie steht (Indizes ab 1). Dieselbe
// Reihenfolge und dieselbe Zahl an Hüllen wie zweimal karteBauen: der Kanten-Explorer über die ganze Form geht ebenfalls
// Fläche für Fläche. Kanten außerhalb jeder Fläche (Drähte in einem Verbund) kämen so nicht vor – dann undefined.
interface KartenMitNachbarn {
  flaeche: { karte: IndexKarte; unter: TopoShape[] };
  kante: { karte: IndexKarte; unter: TopoShape[] };
  nachbarn: number[][];
}
function kartenMitNachbarn(oc: OC, form: TopoShape): KartenMitNachbarn | undefined {
  const T = oc.TopAbs_ShapeEnum;
  const aus: KartenMitNachbarn = { flaeche: { karte: new IndexKarte(oc), unter: [] }, kante: { karte: new IndexKarte(oc), unter: [] }, nachbarn: [] };
  const fx = explorerHolen(oc, form, T.TopAbs_FACE), kx = explorerHolen(oc, form, T.TopAbs_EDGE);
  let ganz = false;
  try {
    kx.Init(form, T.TopAbs_EDGE, T.TopAbs_FACE);
    if (kx.More()) return undefined;
    for (; fx.More(); fx.Next()) {
      const f = fx.Value();
      const i = aus.flaeche.karte.Add(f);
      if (i <= aus.flaeche.unter.length) {
        loesen(f); // dieselbe Fläche noch einmal (zwei Körper teilen sie)
        continue;
      }
      aus.flaeche.unter.push(f);
      for (kx.Init(f, T.TopAbs_EDGE, T.TopAbs_SHAPE); kx.More(); kx.Next()) {
        const k = kx.Value();
        const j = aus.kante.karte.Add(k);
        if (j > aus.kante.unter.length) {
          aus.kante.unter.push(k);
          aus.nachbarn.push([i]);
        } else {
          loesen(k);
          if (!aus.nachbarn[j - 1].includes(i)) aus.nachbarn[j - 1].push(i);
        }
      }
    }
    ganz = true;
    return aus;
  } finally {
    explorerZurueck(oc, fx);
    explorerZurueck(oc, kx);
    if (!ganz) for (const s of [...aus.flaeche.unter, ...aus.kante.unter]) loesen(s);
  }
}
// Art und Lage einer Fläche, so weit es die Frage braucht, ob OpenCascade sie mit einer Nachbarin vereinen könnte:
// eben (n: Außennormale, d: Abstand der Ebene vom Ursprung längs n), Zylinder (n: Achsrichtung, p: Punkt der Achse,
// r: Radius), Kegel, Kugel, Torus – oder sonst etwas (krumm: an zwei Stellen verschiedene Normalen, also sicher keine Ebene).
interface FlaechenArt {
  typ: "eben" | "zylinder" | "kegel" | "kugel" | "torus" | "sonst";
  n: Vec3;
  p: Vec3;
  d: number;
  r: number;
  krumm: boolean;
  um: boolean; // Richtung der Fläche in ihrer Form umgekehrt (für n und d einer Ebene)
}
let artPuffer: { oc: OC; p: TopoShape; du: TopoShape; dv: TopoShape; d2u: TopoShape; d2v: TopoShape; d2uv: TopoShape } | undefined;
// Punkt und Ableitungen über Puffer wie infoPufferHolen (die gp-Objekte einer Ebene oder eines Zylinders blieben sonst
// liegen). Je gerechneter Fläche bleibt die Hülle der Umwandlung in TopoDS_Face (16 Byte) – darum `bekannt`: was der
// Aufrufer schon weiß (dieselbe Fläche in einem Operanden), wird nicht neu gerechnet.
function flaechenArten(oc: OC, flaechen: TopoShape[], bekannt?: (f: TopoShape) => FlaechenArt | undefined): FlaechenArt[] {
  if (!artPuffer || artPuffer.oc !== oc) artPuffer = { oc, p: new oc.gp_Pnt(), du: new oc.gp_Vec(), dv: new oc.gp_Vec(), d2u: new oc.gp_Vec(), d2v: new oc.gp_Vec(), d2uv: new oc.gp_Vec() };
  const { p, du, dv, d2u, d2v, d2uv } = artPuffer;
  const S = oc.GeomAbs_SurfaceType;
  const vec = (v: TopoShape): Vec3 => [v.X(), v.Y(), v.Z()];
  return flaechen.map((s): FlaechenArt => {
    const um = s.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    const alt = bekannt?.(s);
    if (alt) return alt.um === um || alt.typ !== "eben" ? alt : { ...alt, n: [-alt.n[0], -alt.n[1], -alt.n[2]], d: -alt.d, um };
    const sonst: FlaechenArt = { typ: "sonst", n: [0, 0, 0], p: [0, 0, 0], d: 0, r: 0, krumm: false, um };
    const flaeche = oc.TopoDS.Face(s);
    let a: TopoShape | undefined;
    try {
      a = new oc.BRepAdaptor_Surface(flaeche, false);
      const typ = a.GetType();
      if (typ === S.GeomAbs_Plane) {
        a.D1(0, 0, p, du, dv);
        let n = norm(kreuz(vec(du), vec(dv)));
        if (um) n = [-n[0], -n[1], -n[2]];
        const q = vec(p);
        return { ...sonst, typ: "eben", n, p: q, d: skalar(n, q) };
      }
      if (typ === S.GeomAbs_Cylinder) {
        // P(u, v) = Ort + r·(cos u·X + sin u·Y) + v·Achse: ∂v ist die Achse, |∂u| der Radius, P + ∂²u ein Punkt der Achse
        a.D2(0, 0, p, du, dv, d2u, d2v, d2uv);
        const q = vec(p), k = vec(d2u);
        return { ...sonst, typ: "zylinder", n: norm(vec(dv)), p: [q[0] + k[0], q[1] + k[1], q[2] + k[2]], r: Math.hypot(...vec(du)) };
      }
      if (typ === S.GeomAbs_Cone) return { ...sonst, typ: "kegel" };
      if (typ === S.GeomAbs_Sphere) return { ...sonst, typ: "kugel" };
      if (typ === S.GeomAbs_Torus) return { ...sonst, typ: "torus" };
      // Sonst: drei Normalen im Inneren des Parameterbereichs – verschieden heißt sicher nicht eben
      a.Initialize(flaeche, true); // Parameterbereich der Fläche statt der ganzen (oft unendlichen) Geometrie
      const u0 = a.FirstUParameter(), u1 = a.LastUParameter(), v0 = a.FirstVParameter(), v1 = a.LastVParameter();
      if (![u0, u1, v0, v1].every(Number.isFinite)) return sonst;
      const normale = (x: number, y: number): Vec3 => {
        a!.D1(u0 + x * (u1 - u0), v0 + y * (v1 - v0), p, du, dv);
        return norm(kreuz(vec(du), vec(dv)));
      };
      const n1 = normale(0.31, 0.37), n2 = normale(0.71, 0.59), n3 = normale(0.23, 0.83);
      const laenge = (v: Vec3) => Math.hypot(...v);
      const krumm = [n1, n2, n3].every((v) => laenge(v) > 0.5) && (laenge(kreuz(n1, n2)) > 0.05 || laenge(kreuz(n1, n3)) > 0.05);
      return { ...sonst, krumm };
    } catch (e) {
      if (istAbsturz(e)) throw e;
      return sonst;
    } finally {
      a?.delete();
      loesen(flaeche);
    }
  });
}
// Bild einer Kante, die im vereinten Ergebnis nicht mehr dasteht (lokalVereinen): `flaechen` – wie viele Flächen des
// Ergebnisses die Bilder ihrer Flächen sind, `passend` – wie viele neue Kanten genau zwischen diesen liegen, `treffer` –
// die von ihnen, auf denen ihre Mitte liegt (null: die Mitte war nicht zu rechnen). Rückgabe: Index ab 1, 0 für
// weggefallen, oder unsicher.
// Weggefallen nur mit topologischem Nachweis: alle ihre Flächen sind in einer aufgegangen – dann war sie innere Kante
// (das Vereinen lässt keine inneren Kanten stehen, AllowInternalEdges(false)), und eine neue Kante dort ist nur eine Naht.
// Liegen die Bilder auf zwei oder mehr Flächen, trennt sie diese weiter, steckt also in einer neuen Kante zwischen ihnen:
// findet die Suche ihre Mitte dort nicht (zusammengefügte Splinekanten weichen mehr als NAH ab, die Suche ist numerisch),
// ist das unsicher – als „weggefallen“ verlöre sie still ihren Tag, und BRepCheck sähe das nicht.
export function kanteZuordnen(flaechen: number, passend: number, treffer: number[] | null): number | "unsicher" {
  if (flaechen < 2 && !passend) return 0;
  if (treffer === null || treffer.length > 1) return "unsicher";
  if (treffer.length === 1) return treffer[0];
  return flaechen < 2 ? 0 : "unsicher";
}
// Könnte OpenCascade zwei benachbarte Flächen vereinen? 0: sicher nicht, 2: so gut wie sicher, 1: möglich. Die Schwellen
// sind weiter als die von SimplifyResult (Winkel 1e-3, Abstand 1e-5), damit 0 nie zu Unrecht fällt.
function flaechenVereinbar(a: FlaechenArt, b: FlaechenArt): 0 | 1 | 2 {
  const parallel = (x: Vec3, y: Vec3) => Math.hypot(...kreuz(x, y)) < 5e-3;
  if (a.typ === "sonst" || b.typ === "sonst") {
    const [x, y] = a.typ === "sonst" ? [a, b] : [b, a];
    // Eine sicher gekrümmte Fläche wird mit keiner Ebene, Kugel und keinem Torus eins; mit ihresgleichen (dieselbe
    // Fläche in zwei Stücken) und mit Zylinder oder Kegel (Zieh- und Drehflächen) schon
    return x.krumm && (y.typ === "eben" || y.typ === "kugel" || y.typ === "torus") ? 0 : 1;
  }
  if (a.typ !== b.typ) return 0;
  if (a.typ === "eben") return parallel(a.n, b.n) ? 2 : 0; // gemeinsame Kante und gleiche Richtung: dieselbe Ebene
  if (a.typ === "zylinder") {
    if (!parallel(a.n, b.n) || Math.abs(a.r - b.r) > 1e-3 * Math.max(1, a.r)) return 0;
    const w: Vec3 = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]];
    return Math.hypot(...kreuz(w, a.n)) <= 1e-3 * Math.max(1, a.r) ? 2 : 0; // sonst zwei Zylinder, die sich berühren
  }
  return 1;
}

// Historie-Quelle: alles, was Modified/Generated kennt (BRepAlgoAPI_*, BRepFilletAPI_*, Prism, Transform); IsDeleted
// fragt mitHistorie nicht (siehe dort)
interface Historie {
  Modified(s: TopoShape): TopoShape;
  Generated(s: TopoShape): TopoShape;
}

// Ende des Tag-Zahlenbereichs: wie im nativen Kern (fwkern Kernel::add) braucht ein neues Shape höchstens einen neuen Tag je
// Fläche und Kante – reicht der Bereich dafür nicht, wird abgesagt statt übergelaufen (ein übergelaufener Zähler vergäbe
// Tags, die es schon gibt oder die kein Kern wieder einliest). Die Grenze ist, was der native Kern beim Lesen annimmt: der
// Tag nach dem höchsten muss unter 2^32 − 1 bleiben. Der Zähler steht also höchstens auf TAG_GRENZE, der höchste Tag ist
// 2^32 − 3 – so öffnet auch die Desktop-App jedes Projekt dieses Kerns.
const TAG_GRENZE = 0xfffffffe;
const TAGS_AUFGEBRAUCHT = tr("Die Nummern für Flächen und Kanten sind aufgebraucht – dieses Teil lässt sich nicht weiter bearbeiten.");

export class WasmKern implements KernV2 {
  private naechsterHandle = 1;
  private naechsterTag = 1;
  private eintraege = new Map<Handle, Eintrag>();

  private get oc(): OC {
    return getOC();
  }

  async anfrage<A extends Art>(art: A, daten: Anfragen[A], optionen?: AnfrageOptionen): Promise<Ergebnisse[A]> {
    const abgebrochen = () => fehler("abgebrochen", tr("Die Anfrage wurde abgebrochen"));
    if (optionen?.signal?.aborted) throw abgebrochen();
    const ersterNeuer = this.naechsterHandle;
    try {
      const f = (this as unknown as Record<string, (d: unknown) => unknown>)[`op_${art}`];
      if (!f) throw fehler("nicht_unterstuetzt", tr`Unbekannte Anfrage „${art}“`);
      const r = (await f.call(this, daten)) as Ergebnisse[A];
      // Im selben Thread lässt sich OpenCascade nicht unterbrechen: das Ergebnis wird verworfen
      if (optionen?.signal?.aborted) {
        this.verwerfenAb(ersterNeuer);
        throw abgebrochen();
      }
      optionen?.onFortschritt?.(1);
      return r;
    } catch (e) {
      if (e instanceof KernFehler) throw e;
      const text = ausnahmeText(this.oc, e);
      if (istAbsturz(e)) throw fehler("kern_abgestuerzt", tr`Der Rechenkern ist abgestürzt (${text}) – sein Zustand ist nicht mehr verlässlich.`, { beschaedigt: true });
      throw fehler("geometrie_fehlgeschlagen", tr`OpenCascade konnte das nicht berechnen (${text})`);
    }
  }

  // Der Worker verwirft spät abgebrochene Ergebnisse vor der nächsten Anfrage. Neue Handles liegen immer ab dem Zähler
  // (auch `lesen {handle}` darf nur dort ablegen), [erster, ende) umfasst also genau, was dazwischen entstand. Der
  // Bereich kann nach einem Speicher-Neustart (K6) groß sein – dann über die vorhandenen Einträge statt über alle Nummern.
  checkpoint(): number { return this.naechsterHandle; }
  verwerfenAb(erster: number, ende = this.naechsterHandle): void {
    if (ende - erster <= this.eintraege.size) for (let h = erster; h < ende; h++) this.freigeben(h);
    else for (const h of [...this.eintraege.keys()]) if (h >= erster && h < ende) this.freigeben(h);
  }
  // Größe des WASM-Speichers in Bytes (wächst nur; der Worker legt sie jeder Antwort bei)
  heap(): number | undefined {
    return (this.oc as { wasmMemory?: WebAssembly.Memory }).wasmMemory?.buffer.byteLength;
  }
  op_sichern({ handles }: Anfragen["sichern"]): Ergebnisse["sichern"] {
    for (const h of handles) this.eintrag(h);
    return { gesichert: new Set(handles).size };
  }

  // erst alles prüfen, dann löschen – eine halb ausgeführte Freigabe gäbe es sonst bei falscher Eingabe.
  // Unbekannte Handles sind kein Fehler (idempotent): Verdrängen und Esc dürfen sich überholen.
  op_freigeben({ handles }: Anfragen["freigeben"]): Ergebnisse["freigeben"] {
    if (!Array.isArray(handles) || !handles.every((h) => Number.isInteger(h) && h >= 1 && h <= 0xffffffff))
      throw fehler("ungueltige_eingabe", tr("freigeben erwartet eine Liste von Handles (positive ganze Zahlen)."));
    let freigegeben = 0;
    for (const h of new Set(handles)) if (this.freigeben(h)) freigegeben++;
    return { freigegeben, verbleibend: this.eintraege.size };
  }

  // ── Handle- und Tag-Verwaltung ───────────────────────────────────────────
  private eintrag(h: Handle): Eintrag {
    const e = this.eintraege.get(h);
    if (!e) throw fehler("nicht_gefunden", tr`Handle ${h} ist unbekannt oder freigegeben`, { handle: h });
    return e;
  }

  private neuerTag(): Tag {
    // Sicherung hinter den Prüfungen vor dem Vergeben (tagsReichen, op_lesen): nie ein Tag jenseits der Grenze
    if (this.naechsterTag >= TAG_GRENZE) throw fehler("geometrie_fehlgeschlagen", TAGS_AUFGEBRAUCHT);
    return this.naechsterTag++;
  }

  // Vor dem Vergeben, wie fwkern: reicht der Bereich für einen neuen Tag je Fläche und Kante? Sonst die gebauten Karten wieder
  // frei und absagen – es entsteht kein Eintrag, und kein Tag ist verbraucht. Mehrere neue Shapes einer Anfrage prüft neuAlle
  // zusammen.
  private tagsReichen(karten: { karte: IndexKarte; unter: TopoShape[] }[]): void {
    if (this.naechsterTag + karten.reduce((n, k) => n + k.unter.length, 0) <= TAG_GRENZE) return;
    for (const k of karten) {
      loesen(k.karte);
      for (const s of k.unter) loesen(s);
    }
    throw fehler("geometrie_fehlgeschlagen", TAGS_AUFGEBRAUCHT);
  }

  // Mehrere neue Shapes in einer Anfrage (Regionen, Teile eines Imports), ganz oder gar nicht: erst alle ohne Tags anlegen, dann
  // prüfen, ob der Bereich für alle zusammen reicht (ein neuer Tag je Fläche und Kante, wie in tagsReichen), erst dann vergeben –
  // je Shape Flächen, dann Kanten, in derselben Folge wie neu(). Reicht er nicht, bleibt nichts: kein Handle, auch nicht von
  // einem ersten Teil, das allein noch gepasst hätte, der Handle-Zähler steht, wo er stand (diese Nummern hat niemand gesehen),
  // und kein Tag ist verbraucht. fwkern legt die Teile nacheinander an (bei Regionen zuerst alle Stücke des Teilers), verwirft
  // bei einem Fehler aber ebenso alles, was in der Anfrage entstand, und setzt den Tag-Zähler auf den Stand davor zurück
  // (Kernel::request): auch dort verbraucht ein abgesagter Import oder eine abgesagte Teilung in Regionen keinen Tag.
  private neuAlle(formen: AnyShape[]): Handle[] {
    const zaehler = this.naechsterHandle;
    const neue: Handle[] = [];
    try {
      for (const form of formen) neue.push(this.neu(form, { ohneTags: true }));
      let bedarf = 0;
      for (const h of neue) bedarf += this.eintrag(h).flaeche.tags.length + this.eintrag(h).kante.tags.length;
      if (this.naechsterTag + bedarf > TAG_GRENZE) throw fehler("geometrie_fehlgeschlagen", TAGS_AUFGEBRAUCHT);
    } catch (e) {
      for (const h of neue) this.freigeben(h);
      this.naechsterHandle = zaehler;
      throw e;
    }
    for (const h of neue) {
      const e = this.eintrag(h);
      for (const art of ["flaeche", "kante"] as const) e[art].tags = e[art].tags.map(() => this.neuerTag());
    }
    return neue;
  }

  // `nummer` (lesen {handle}): nur ab dem Zähler, geprüft in op_lesen
  private ablegen(form: AnyShape, flaeche: TagKarte, kante: TagKarte, nummer?: Handle): Handle {
    const h = nummer ?? this.naechsterHandle;
    this.naechsterHandle = Math.max(this.naechsterHandle, h + 1);
    this.eintraege.set(h, { form, flaeche, kante });
    return h;
  }

  // Handle samt OpenCascade-Objekten freigeben (Aufräumen, verworfene Zwischenstände, ungültige Ergebnisse)
  private freigeben(h: Handle): boolean {
    const e = this.eintraege.get(h);
    if (!e) return false;
    for (const art of ["flaeche", "kante"] as const) {
      loesen(e[art].karte);
      for (const s of e[art].unter) loesen(s);
    }
    loesen(e.form);
    this.eintraege.delete(h);
    return true;
  }

  // Neues Shape ohne Vorgeschichte: frische Tags
  // `ohneTags` (lesen, neuAlle): Platzhalter 0 statt frischer Tags – der Aufrufer vergibt sie selbst, und der Tag-Zähler
  // läuft nicht für Tags hoch, die gleich wieder ersetzt werden.
  private neu(form: AnyShape, o: { nummer?: Handle; ohneTags?: boolean } = {}): Handle {
    const gebaut = (["flaeche", "kante"] as const).map((art) => karteBauen(this.oc, form.wrapped, art));
    if (!o.ohneTags) this.tagsReichen(gebaut);
    const [flaeche, kante] = gebaut.map(({ karte, unter }) => ({ karte, unter, tags: unter.map(() => (o.ohneTags ? 0 : this.neuerTag())) }));
    return this.ablegen(form, flaeche, kante, o.nummer);
  }

  // Historie einer Operation, die auf einer Kopie von Einträgen gerechnet hat (wie kantenOperation): `bild` nennt zu einer
  // Fläche oder Kante der Einträge ihr Gegenstück in der Kopie. Ohne Änderung gilt „geändert in ihr Bild“ – steht das
  // Bild im Ergebnis, behält es den Tag, sonst ist die Teilform gelöscht (mitHistorie fragt das Ergebnis).
  private ueberKopie(op: Historie, bild: (s: TopoShape) => TopoShape): Historie {
    const oc = this.oc;
    return {
      Modified: (s) => {
        const b = bild(s);
        try {
          const geaendert = op.Modified(b);
          if (!geaendert.IsEmpty()) return geaendert;
          loesen(geaendert);
          return arrayZuListe(oc, [b]);
        } finally {
          loesen(b);
        }
      },
      Generated: (s) => {
        const b = bild(s);
        try {
          return op.Generated(b);
        } finally {
          loesen(b);
        }
      },
    };
  }

  // Ergebnis einer Operation: Tags über die Historie von den Eingaben übernehmen.
  // - unverändert/geändert: das erste Stück behält den Tag, weitere Stücke (Teilung) bekommen neue
  // - unverändert heißt: die Teilform steht selbst im Ergebnis – gefragt wird das Ergebnis, nicht IsDeleted. Im WASM-Build
  //   melden BRepFilletAPI_MakeFillet/MakeChamfer jede nicht berührte Teilform als gelöscht, obwohl sie im Ergebnis steht
  //   (1.1, gefunden an Punktmaßen: nach jeder Rundung verlor jede ferne Kante ihren Tag); fwkern fragt ebenso das Ergebnis
  // - ein Tag wird im Ergebnis nie zweimal vergeben (zwei Eingaben mit gleichen Tags → die zweite neu)
  // - `neueLinien`: jede Teilform bekommt einen neuen Tag, die Abbildung alt → neu steht in der Historie (einbacken)
  // - `karten`: die schon gebauten Karten der Form (boolesch hat sie für seine Vorprüfung gebraucht)
  private mitHistorie(form: AnyShape, h: Historie, eingaben: Eintrag[], neueLinien = false, karten0?: Pick<KartenMitNachbarn, "flaeche" | "kante">, vergeben0?: Set<Tag>): { handle: Handle; historie: TagHistorie } {
    const oc = this.oc;
    const abbildung = new Map<Tag, Tag[]>();
    const erzeugtAus = new Map<Tag, Tag[]>();
    const vergeben = vergeben0 ?? new Set<Tag>(); // Flächen und Kanten teilen sich den Zahlenraum
    const karten = {} as Record<UnterArt, TagKarte>;
    // Was aus einer Teilform erzeugt wurde, fragen beide Durchgänge (Flächen, Kanten) – die Antwort wird gemerkt
    const erzeugtAusForm = new Map<TopoShape, TopoShape[]>();
    const gebaut = karten0 ?? { flaeche: karteBauen(oc, form.wrapped, "flaeche"), kante: karteBauen(oc, form.wrapped, "kante") };
    this.tagsReichen([gebaut.flaeche, gebaut.kante]);
    for (const art of ["flaeche", "kante"] as const) {
      const { karte, unter } = gebaut[art];
      const tags: Tag[] = unter.map(() => 0);
      const setze = (s: TopoShape, quelle: Tag, ziel: Tag[]) => {
        const i = karte.FindIndex(s);
        if (i <= 0) return;
        if (!tags[i - 1]) {
          tags[i - 1] = ziel.length === 0 && !neueLinien && !vergeben.has(quelle) ? quelle : this.neuerTag();
          vergeben.add(tags[i - 1]);
        }
        ziel.push(tags[i - 1]);
      };
      for (const e of eingaben) {
        e[art].unter.forEach((s, j) => {
          const t = e[art].tags[j];
          const ziel: Tag[] = [];
          const geaendert = listeZuArray(oc, h.Modified(s));
          if (geaendert.length > 0) for (const m of geaendert) setze(m, t, ziel);
          else setze(s, t, ziel); // steht s nicht im Ergebnis, setzt setze nichts: gelöscht
          for (const m of geaendert) loesen(m);
          abbildung.set(t, [...new Set([...(abbildung.get(t) ?? []), ...ziel])]);
        });
      }
      // Aus Kanten oder Flächen erzeugte Teilformen (Rundungsflächen, Mantelflächen) bekommen neue Tags
      for (const e of eingaben)
        for (const quelleArt of ["kante", "flaeche"] as const)
          e[quelleArt].unter.forEach((s, j) => {
            let erzeugt = erzeugtAusForm.get(s);
            if (!erzeugt) erzeugtAusForm.set(s, (erzeugt = listeZuArray(oc, h.Generated(s))));
            for (const g of erzeugt) {
              const i = karte.FindIndex(g);
              if (i <= 0) continue;
              if (!tags[i - 1]) {
                tags[i - 1] = this.neuerTag();
                vergeben.add(tags[i - 1]);
              }
              const liste = erzeugtAus.get(tags[i - 1]) ?? [];
              if (!liste.includes(e[quelleArt].tags[j])) liste.push(e[quelleArt].tags[j]);
              erzeugtAus.set(tags[i - 1], liste);
            }
          });
      for (let i = 0; i < tags.length; i++) if (!tags[i]) tags[i] = this.neuerTag();
      karten[art] = { karte, unter, tags };
    }
    for (const erzeugt of erzeugtAusForm.values()) for (const g of erzeugt) loesen(g);
    const handle = this.ablegen(form, karten.flaeche, karten.kante);
    return { handle, historie: { abbildung: [...abbildung], erzeugtAus: [...erzeugtAus] } };
  }

  private teilform(e: Eintrag, tag: Tag): { art: UnterArt; s: TopoShape } {
    for (const art of ["flaeche", "kante"] as const) {
      const i = e[art].tags.indexOf(tag);
      if (i >= 0) return { art, s: e[art].unter[i] };
    }
    throw fehler("nicht_gefunden", tr`Tag ${tag} gibt es an diesem Shape nicht`, { tag });
  }

  // ── Anfragen ───────────────────────────────────────────────────────────
  op_status(): Ergebnisse["status"] {
    return {
      kern: "wasm", version: "replicad-opencascadejs", protokoll: PROTOKOLL_VERSION, handles: this.eintraege.size,
      heap: this.heap(), zaehler: { handle: this.naechsterHandle, tag: this.naechsterTag },
    };
  }

  // der neue Worker setzt die Nummern des alten fort – nur heben, nie senken (Nummern kämen sonst zweimal vor)
  op_zaehler({ handle, tag }: Anfragen["zaehler"]): Ergebnisse["zaehler"] {
    const gueltig = (x: unknown) => x === undefined || (Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 0xffffffff);
    if (!gueltig(handle) || !gueltig(tag))
      throw fehler("ungueltige_eingabe", tr("zaehler: handle und tag müssen positive ganze Zahlen sein"), { handle, tag });
    if (handle !== undefined) this.naechsterHandle = Math.max(this.naechsterHandle, handle);
    if (tag !== undefined) this.naechsterTag = Math.max(this.naechsterTag, tag);
    return { handle: this.naechsterHandle, tag: this.naechsterTag };
  }

  op_primitiv({ def }: Anfragen["primitiv"]): Ergebnisse["primitiv"] {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      let form: AnyShape;
      if (def.art === "quader") {
        if (def.groesse.some((g) => !(g > 0))) throw fehler("ungueltige_eingabe", tr("Alle Kantenlängen müssen größer als 0 sein"));
        const [x, y, z] = def.ecke, [a, b, c] = def.groesse;
        form = alsForm(r(new oc.BRepPrimAPI_MakeBox(r(new oc.gp_Pnt(x, y, z)), r(new oc.gp_Pnt(x + a, y + b, z + c)))).Solid());
      } else if (def.art === "zylinder") {
        if (!(def.radius > 0 && def.hoehe > 0)) throw fehler("ungueltige_eingabe", tr("Radius und Höhe müssen größer als 0 sein"));
        if (norm(def.achse)[0] === 0 && norm(def.achse)[1] === 0 && norm(def.achse)[2] === 0) throw fehler("ungueltige_eingabe", tr("Die Achse darf nicht 0 sein"));
        const ax = r(new oc.gp_Ax2(r(new oc.gp_Pnt(...def.basis)), r(new oc.gp_Dir(...norm(def.achse)))));
        form = alsForm(r(new oc.BRepPrimAPI_MakeCylinder(ax, def.radius, def.hoehe)).Solid());
      } else if (def.art === "kugel") {
        if (!(def.radius > 0)) throw fehler("ungueltige_eingabe", tr("Der Radius muss größer als 0 sein"));
        form = alsForm(r(new oc.BRepPrimAPI_MakeSphere(r(new oc.gp_Pnt(...def.mitte)), def.radius)).Solid());
      } else if (def.art === "kegel") {
        // BRepPrimAPI_MakeCone ist im WASM-Build nicht gebunden (wie gp_Cone): Profil in der Achsebene um die
        // Achse drehen. MakeRevol macht aus der schrägen Profilkante eine echte Geom_ConicalSurface (kein B-Spline
        // wie beim Loft), aus den Querkanten ebene Kreisflächen. Ein Radius 0 lässt seine Ecke weg (Spitze).
        const { r1, r2, h, a } = kegelPruefen(def);
        const x = ebenenX(a), b = def.basis;
        const o: Vec3 = [b[0] + a[0] * h, b[1] + a[1] * h, b[2] + a[2] * h];
        const aussen = (p: Vec3, radius: number): Vec3 => [p[0] + x[0] * radius, p[1] + x[1] * radius, p[2] + x[2] * radius];
        const punkte: Vec3[] = [b, ...(r1 > 0 ? [aussen(b, r1)] : []), ...(r2 > 0 ? [aussen(o, r2)] : []), o];
        // Gemeinsame Ecken statt Punktpaaren: der Draht ist so ohne Toleranz-Verschmelzen geschlossen.
        // makePolygon von replicad ginge auch, ließe aber seine Zwischenkanten bis zum JS-GC im WASM-Speicher.
        const ecken = punkte.map((p) => r(r(new oc.BRepBuilderAPI_MakeVertex(r(new oc.gp_Pnt(...p)))).Vertex()));
        const draht = r(new oc.BRepBuilderAPI_MakeWire());
        ecken.forEach((e, i) => draht.Add(r(r(new oc.BRepBuilderAPI_MakeEdge(e, ecken[(i + 1) % ecken.length])).Edge())));
        const profil = r(new oc.BRepBuilderAPI_MakeFace(r(draht.Wire()), true));
        if (!profil.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Das Kegelprofil ließ sich nicht bauen"));
        // Speicher: ein Kegel lässt im WASM-Heap ~10 KB zurück, ein Zylinder ~5 KB (Allokator-genau gemessen,
        // vertrag-test „Speicher je Kegel“). Die Differenz bleibt in OCCT (Profil-Builder + MakeRevol), mit und
        // ohne delete() gleich – hier ist nichts freizugeben. Darum Kegel-Werkzeuge nicht je Vorschaubild neu
        // bauen, sondern im Werkzeug-Cache halten. MakeRevolution wäre kein Ersatz: es baut eine
        // REVOLUTION_SURFACE, der Flächentyp „kegel“ ginge verloren.
        const achse = r(new oc.gp_Ax1(r(new oc.gp_Pnt(...b)), r(new oc.gp_Dir(...a))));
        const dreh = r(new oc.BRepPrimAPI_MakeRevol(r(profil.Face()), achse, 2 * Math.PI, false));
        if (!dreh.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Der Kegel ließ sich nicht drehen"));
        form = cast(r(dreh.Shape())); // cast legt eine eigene Hülle an – das Original gehört in den GC
      } else throw fehler("ungueltige_eingabe", tr`Unbekannter Grundkörper „${(def as { art: string }).art}“`);
      return { koerper: this.neu(form) };
    } finally {
      gc();
    }
  }

  op_kurve({ def }: Anfragen["kurve"]): Ergebnisse["kurve"] {
    let form: AnyShape;
    switch (def.art) {
      case "linie":
        form = makeLine(def.a, def.b);
        break;
      case "polylinie": {
        const p = def.geschlossen ? [...def.punkte, def.punkte[0]] : def.punkte;
        if (p.length < 2) throw fehler("ungueltige_eingabe", tr("Eine Polylinie braucht mindestens zwei Punkte"));
        const kanten: Edge[] = [];
        for (let i = 0; i + 1 < p.length; i++) kanten.push(makeLine(p[i], p[i + 1]));
        form = assembleWire(kanten);
        break;
      }
      case "kreis":
        if (!(def.radius > 0)) throw fehler("ungueltige_eingabe", tr("Der Radius muss größer als 0 sein"));
        form = makeCircle(def.radius, def.mitte, norm(def.normale));
        break;
      case "bogen3":
        form = makeThreePointArc(def.a, def.m, def.b);
        break;
      case "spline": {
        if (def.punkte.length < (def.geschlossen ? 3 : 2))
          throw fehler("ungueltige_eingabe", def.geschlossen ? tr("Ein geschlossener Spline braucht mindestens drei Punkte") : tr("Ein Spline braucht mindestens zwei Punkte"));
        if (def.geschlossen) {
          const oc = this.oc;
          const [r, gc] = lokalGC();
          try {
            const basisArr = r(new oc.NCollection_Array1_gp_Pnt(1, def.punkte.length));
            for (let i = 0; i < def.punkte.length; i++) {
              const p = def.punkte[i];
              basisArr.SetValue(i + 1, r(new oc.gp_Pnt(p[0], p[1], p[2])));
            }
            const arr = r(new oc.NCollection_HArray1_gp_Pnt(basisArr));
            const interp = r(new oc.GeomAPI_Interpolate(arr, true, 1e-7));
            interp.Perform();
            if (!interp.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Der geschlossene Spline konnte nicht interpoliert werden."));
            const ed = r(new oc.BRepBuilderAPI_MakeEdge(r(interp.Curve()))).Edge();
            form = alsForm(ed);
          } finally {
            gc();
          }
        } else {
          form = makeBSplineApproximation(def.punkte, { tolerance: 1e-4, smoothing: null, degMax: 5, degMin: 3 } as never);
        }
        break;
      }
      case "ellipse": {
        if (!(def.a > 0) || !(def.b > 0)) throw fehler("ungueltige_eingabe", tr("Beide Halbachsen der Ellipse müssen größer als 0 sein."));
        const oc = this.oc;
        const n = norm(def.normale);
        const xRoh = norm(def.xAchse);
        // xAchse orthogonal zu n projizieren
        const dnx = skalar(xRoh, n);
        const xOrt = norm([xRoh[0] - dnx * n[0], xRoh[1] - dnx * n[1], xRoh[2] - dnx * n[2]]);
        const yOrt = kreuz(n, xOrt);
        const major = def.a >= def.b ? def.a : def.b;
        const minor = def.a >= def.b ? def.b : def.a;
        const majDir = def.a >= def.b ? xOrt : yOrt;
        const [r, gc] = lokalGC();
        try {
          const ax2 = r(new oc.gp_Ax2(r(new oc.gp_Pnt(def.mitte[0], def.mitte[1], def.mitte[2])), r(new oc.gp_Dir(n[0], n[1], n[2])), r(new oc.gp_Dir(majDir[0], majDir[1], majDir[2]))));
          const el = r(new oc.gp_Elips(ax2, major, minor));
          const ed = r(new oc.BRepBuilderAPI_MakeEdge(el)).Edge();
          form = alsForm(ed);
        } finally {
          gc();
        }
        break;
      }
      case "helix": {
        if (!(def.radius > 0) || !(def.steigung > 0) || !(def.windungen > 0))
          throw fehler("ungueltige_eingabe", tr("Radius, Steigung und Windungen der Helix müssen positiv sein."));
        const oc = this.oc;
        const ez = norm(def.achse);
        const ref: Vec3 = Math.abs(ez[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        const e1 = norm(kreuz(ref, ez));
        const gesamtL = def.steigung * def.windungen;
        const [r, gc] = lokalGC();
        try {
          const ax3 = r(new oc.gp_Ax3(r(new oc.gp_Pnt(def.basis[0], def.basis[1], def.basis[2])), r(new oc.gp_Dir(ez[0], ez[1], ez[2])), r(new oc.gp_Dir(e1[0], e1[1], e1[2]))));
          const cyl = r(new oc.Geom_CylindricalSurface(ax3, def.radius));
          const line2d = r(new oc.Geom2d_Line(r(new oc.gp_Pnt2d(0, 0)), r(new oc.gp_Dir2d(def.links ? -2 * Math.PI : 2 * Math.PI, def.steigung))));
          const segLen = Math.hypot(2 * Math.PI * def.windungen, gesamtL);
          const ed = r(new oc.BRepBuilderAPI_MakeEdge(line2d, cyl, 0, segLen)).Edge();
          oc.BRepLib.BuildCurve3d(ed);
          form = alsForm(ed);
        } finally {
          gc();
        }
        break;
      }
    }
    return { kurve: this.neu(form) };
  }

  // Plasticity-Prinzip: alle Kurven einer Ebene zerlegen eine große Fläche; die Innenstücke sind die Regionen
  op_regionen({ ebene, kurven }: Anfragen["regionen"]): Ergebnisse["regionen"] {
    const oc = this.oc;
    if (kurven.length === 0) return { regionen: [] };
    const n = norm(ebene.normale), x = norm(ebene.xRichtung), y = kreuz(n, x), o = ebene.ursprung;
    const lokal = (p: Vec3): [number, number] => [skalar([p[0] - o[0], p[1] - o[1], p[2] - o[2]], x), skalar([p[0] - o[0], p[1] - o[1], p[2] - o[2]], y)];
    const welt = (u: number, v: number): Vec3 => [o[0] + x[0] * u + y[0] * v, o[1] + x[1] * u + y[1] * v, o[2] + x[2] * u + y[2] * v];

    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    const werkzeuge: TopoShape[] = [];
    for (const h of kurven) {
      const e = this.eintrag(h);
      werkzeuge.push(e.form.wrapped);
      const [a, b] = e.form.boundingBox.bounds;
      for (const ecke of [[a[0], a[1], a[2]], [b[0], b[1], b[2]], [a[0], b[1], a[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]], [b[0], b[1], a[2]], [a[0], b[1], b[2]], [b[0], a[1], a[2]]] as Vec3[]) {
        const [u, v] = lokal(ecke);
        minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
      }
    }
    const rand = Math.max(maxU - minU, maxV - minV, 1) * 0.5 + 1;
    const [u0, v0, u1, v1] = [minU - rand, minV - rand, maxU + rand, maxV + rand];
    const gross = makePolygon([welt(u0, v0), welt(u1, v0), welt(u1, v1), welt(u0, v1)]);

    const [r, gc] = lokalGC();
    // Clear() vor dem Löschen: im WASM-Build gibt delete() die Daten des Algorithmus (PaveFiller, DS, Historie) nicht
    // frei – je Aufruf blieben ~220 KB im Heap (Splitter) bzw. ~256 KB je Boolean (gemessen allokator-genau,
    // Bajonett in 0.8: ~5 MB je Vorschau). Clear() räumt sie; Ergebnis-Shapes sind eigene Kopien und bleiben gültig.
    const teiler = r(new oc.BRepAlgoAPI_Splitter());
    try {
    teiler.SetArguments(r(arrayZuListe(oc, [gross.wrapped])));
    teiler.SetTools(r(arrayZuListe(oc, werkzeuge)));
    // Die Kurven sind veröffentlichte Shapes: ohne diesen Schalter hängt der Teiler an jede ihrer Kanten eine Kurve auf
    // der großen Fläche – mit jedem Aufruf eine mehr, und die Fläche dazu (gemessen: ein Rechteck wächst in 200 Aufrufen
    // von 582 auf 32 246 Zeichen BREP-Text, mit ihm jedes Projekt, das es speichert). So bekommt der Teiler eigene
    // Kopien der Kanten, die er ergänzen muss (wie fwkern).
    teiler.SetNonDestructive(true);
    teiler.SetFuzzyValue(1e-6);
    teiler.Build(r(new oc.Message_ProgressRange()));
    if (teiler.HasErrors()) throw fehler("geometrie_fehlgeschlagen", tr("Die Kurven ließen sich nicht in Bereiche zerlegen"));
    // Ergebnis, Flächen und Kanten sind eigene Hüllen (r): sonst hielte das Ergebnis alle Regionen auch nach ihrem
    // Freigeben fest
    const ergebnis = r(alsForm(teiler.Shape()));
    const aufRand = (p: Vec3) => {
      const [u, v] = lokal(p);
      const eps = 1e-6 * rand;
      return Math.abs(u - u0) < eps || Math.abs(u - u1) < eps || Math.abs(v - v0) < eps || Math.abs(v - v1) < eps;
    };
    const bereiche: AnyShape[] = [];
    for (const f of (ergebnis as unknown as { faces: Face[] }).faces.map(r)) {
      const aussen = f.edges.map(r).some((k) => aufRand(tupel(k.startPoint)) && aufRand(tupel(k.endPoint)) && aufRand(tupel(k.pointAt(0.5))));
      if (!aussen) bereiche.push(alsForm(oc.TopoDS.Face(f.wrapped)) as AnyShape);
    }
    // Alle Bereiche zusammen: reicht der Tag-Bereich nur für die ersten, bleibt keiner (neuAlle)
    const regionen = this.neuAlle(bereiche);
    loesen(gross);
    return { regionen };
    } finally {
      builderAblegen(oc, teiler);
      gc();
    }
  }

  // SetNonDestructive hält den Lauf selbst von den Operanden fern, SimplifyResult aber nicht: vereint es zwei Flächen,
  // hängt es an jede Randkante, die das Ergebnis unverändert vom Operanden übernommen hat, eine Kurve auf der vereinten
  // Fläche – an die Kante des veröffentlichten Shapes (gemessen: Ring auf gelochter Platte, Werkzeug 1 846 → 1 920 Zeichen
  // BREP-Text; eine Platte mit 25 Bohrungen, Deckfläche 40-mal versetzt, 21 571 → 124 913 Byte). Darum in Stufen:
  // 1. Auf den Operanden selbst, ohne SimplifyResult. Das verändert nichts, und das Ergebnis teilt jede unberührte
  //    Teilform mit seinen Operanden (ein Stand im Verlauf kostet so nur, was der Schritt geändert hat). Gibt es im
  //    Ergebnis nichts zu vereinen (vereinbar), ist es fertig – SimplifyResult hätte es gelassen, wie es ist.
  // 2. Sonst vereint derselbe Rechner wie in SimplifyResult (ShapeUpgrade_UnifySameDomain) eine volle flache Kopie des
  //    Ergebnisses (lokalVereinen) – er sieht keine Teilform, die das Ergebnis mit einem Operanden teilt. Danach wird,
  //    was er nicht angefasst hat, wieder die Teilform des Ergebnisses: das vereinte Ergebnis teilt sie weiter mit den
  //    Operanden.
  // 3. Wo das nicht geht oder die Herkunft einer vereinten Teilform nicht eindeutig ist: noch einmal auf einer flachen
  //    Kopie aller Operanden (eine Kopie, damit geteilte Teilformen geteilt bleiben), dort mit SimplifyResult. Dieses
  //    Ergebnis teilt seine Teilformen mit der Kopie statt mit den Operanden, die Geometrie weiter mit ihnen; Historie
  //    und Tags laufen über die Schatten der Operanden.
  private boolesch(art: BooleanArt, ziel: Eintrag, werkzeuge: Eintrag[]) {
    return this.booleschLauf(art, ziel, werkzeuge, false) ?? this.booleschLauf(art, ziel, werkzeuge, true)!;
  }

  // Ein Lauf: auf einer Kopie mit SimplifyResult (Stufe 3) – oder auf den Operanden (Stufen 1 und 2); dann undefined,
  // wenn Stufe 3 rechnen muss.
  private booleschLauf(art: BooleanArt, ziel: Eintrag, werkzeuge: Eintrag[], aufKopie: boolean) {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    const op = r(art === "vereinen" ? new oc.BRepAlgoAPI_Fuse() : art === "abziehen" ? new oc.BRepAlgoAPI_Cut() : new oc.BRepAlgoAPI_Common());
    const alle = [ziel, ...werkzeuge];
    const kopie = aufKopie ? kopieVon(oc, alle.map((e) => e.form.wrapped)) : undefined;
    let form: AnyShape | undefined, karten: KartenMitNachbarn | undefined;
    let lokal: Exclude<ReturnType<WasmKern["lokalVereinen"]>, "unsicher" | undefined> | undefined;
    try {
      const quellen = kopie ? alle.map((e) => schattenVon(e, kopie)) : alle;
      const formen = alle.map((e) => (kopie ? kopie.form(e.form.wrapped) : e.form.wrapped));
      op.SetArguments(r(arrayZuListe(oc, [formen[0]])));
      op.SetTools(r(arrayZuListe(oc, formen.slice(1))));
      op.SetToFillHistory(true);
      op.SetNonDestructive(true);
      op.SetFuzzyValue(1e-5);
      op.Build(r(new oc.Message_ProgressRange()));
      if (op.HasErrors()) throw fehler("geometrie_fehlgeschlagen", tr("Die Boolesche Operation ist fehlgeschlagen"));
      if (kopie) op.SimplifyResult(true, true, 1e-3); // koplanare Flächen vereinen, Historie bleibt gültig
      form = alsForm(op.Shape());
      let arten: FlaechenArt[] | undefined;
      if (!kopie) {
        karten = kartenMitNachbarn(oc, form.wrapped);
        if (!karten) return undefined;
        // Was unverändert aus einem Operanden kommt, ist dort schon bestimmt
        arten = flaechenArten(oc, karten.flaeche.unter, (f) => {
          for (const e of alle) {
            const i = e.flaeche.karte.FindIndex(f);
            if (i > 0) return (gemerkt(e).arten ??= flaechenArten(oc, e.flaeche.unter))[i - 1];
          }
          return undefined;
        });
        const beteiligt = this.vereinbar(karten, arten);
        if (beteiligt.size) {
          const vereint = this.lokalVereinen(form.wrapped, karten, arten, op);
          if (vereint === "unsicher") return undefined;
          lokal = vereint;
        }
      }
      let erg: { handle: Handle; historie: TagHistorie };
      let steht: (x: number, j: number) => boolean;
      if (lokal) {
        const v = lokal;
        erg = this.mitHistorie(v.uebergeben(), v.historie, alle, false, v.karten);
        this.eintrag(erg.handle).gueltig = true; // lokalVereinen hat geprüft
        steht = (x, j) => v.steht(alle[x].flaeche.unter[j]);
      } else {
        const f = form, k = karten;
        form = karten = undefined; // gehören ab hier dem Eintrag
        erg = this.mitHistorie(f, op, quellen, false, k);
        if (arten) gemerkt(this.eintrag(erg.handle)).arten = arten;
        const im = this.eintrag(erg.handle).flaeche.karte;
        steht = (x, j) => im.FindIndex(quellen[x].flaeche.unter[j]) > 0;
      }
      let verloren: KernFehler | null;
      try {
        this.pruefen(erg.handle);
        verloren = this.spurPruefen(art, ziel, werkzeuge, erg.historie, this.eintrag(erg.handle), steht);
      } catch (e) {
        this.freigeben(erg.handle); // auch wenn eine Prüfung selbst wirft – sonst bliebe das Ergebnis unerreichbar liegen
        throw e;
      }
      if (verloren) {
        this.freigeben(erg.handle);
        throw verloren;
      }
      return erg;
    } finally {
      lokal?.ende();
      if (karten) for (const s of [...karten.flaeche.unter, ...karten.kante.unter]) loesen(s);
      loesen(form);
      op.Clear(); // siehe op_regionen: sonst bleiben ~256 KB je Boolean im WASM-Heap
      builderAblegen(oc, op);
      kopie?.ende();
      gc();
    }
  }

  // Welche Flächen im Ergebnis von Stufe 1 könnte SimplifyResult vereinen oder neu fassen (Indizes ab 1)? Leer: keine.
  // Es vereint Flächen mit gemeinsamer Kante und gleicher Geometrie (flaechenVereinbar) und Kanten, die dieselben
  // Flächen trennen und an einer Ecke ineinander übergehen (kantenVereinbar) – deren Flächen fasst es neu.
  private vereinbar(karten: KartenMitNachbarn, arten: FlaechenArt[]): Set<number> {
    const beteiligt = new Set<number>();
    const gruppen = new Map<string, number[]>();
    for (const [j, fs] of karten.nachbarn.entries()) {
      for (let x = 0; x < fs.length; x++)
        for (let y = x + 1; y < fs.length; y++)
          if (flaechenVereinbar(arten[fs[x] - 1], arten[fs[y] - 1])) {
            beteiligt.add(fs[x]);
            beteiligt.add(fs[y]);
          }
      const key = fs.length === 1 ? String(fs[0]) : [...fs].sort((p, q) => p - q).join(",");
      const g = gruppen.get(key);
      if (g) g.push(j);
      else gruppen.set(key, [j]);
    }
    for (const g of gruppen.values()) {
      if (g.length < 2) continue;
      // Kanten, die nur in einer der Flächen dieser Gruppe stehen (ihr Saum): wo eine von ihnen ankommt, vereint
      // OpenCascade nicht
      const fs = karten.nachbarn[g[0]];
      const saeume = fs.length > 1 ? fs.flatMap((f) => gruppen.get(String(f)) ?? []) : [];
      if (this.kantenVereinbar(g.map((j) => karten.kante.unter[j]), saeume.map((j) => karten.kante.unter[j]))) for (const i of fs) beteiligt.add(i);
    }
    return beteiligt;
  }

  // Kanten, die dieselben Flächen trennen: könnten zwei an einer gemeinsamen Ecke zu einer werden? Zwei Geraden nur mit
  // gleicher Richtung, alles andere gilt als möglich; entartete Kanten (Pol einer Kugel) zählen nicht. An einer Ecke, an
  // der noch eine andere Kante ankommt, vereint OpenCascade nicht – in einem geschlossenen Körper kann das nur der Saum
  // einer der beiden Flächen sein (`saeume`). Selten gefragt – je Kante und Ecke bleibt eine Hülle liegen (16 Byte).
  private kantenVereinbar(kanten: TopoShape[], saeume: TopoShape[]): boolean {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const ecken = new IndexKarte(oc), halter: TopoShape[] = [], an = new Map<number, number[]>();
    const pu = infoPufferHolen(oc);
    // Je Kante: Richtung einer Geraden, null für jede andere Kurve, undefined für eine entartete Kante
    const richtungVon = (k: TopoShape): Vec3 | null | undefined => {
      const kante = oc.TopoDS.Edge(k);
      let a: TopoShape | undefined;
      try {
        if (oc.BRep_Tool.Degenerated(kante)) return undefined;
        a = new oc.BRepAdaptor_Curve(kante);
        if (a.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) return null;
        a.D1(a.FirstParameter(), pu.p, pu.du);
        return norm([pu.du.X(), pu.du.Y(), pu.du.Z()]);
      } catch (e) {
        if (istAbsturz(e)) throw e;
        return null;
      } finally {
        a?.delete();
        loesen(kante);
      }
    };
    const richtung = kanten.map(richtungVon);
    if (richtung.filter((x) => x !== undefined).length < 2) return false;
    const gerade = (i: number) => richtung[i] as Vec3 | null;
    const gesperrt = new Set<number>(); // Ecken, an denen ein Saum ankommt
    try {
      for (const [i, k] of [...kanten, ...saeume].entries()) {
        const saum = i >= kanten.length;
        if (saum ? richtungVon(k) === undefined : richtung[i] === undefined) continue;
        const ex = explorerHolen(oc, k, T.TopAbs_VERTEX);
        try {
          for (; ex.More(); ex.Next()) {
            const v = ex.Current();
            const n = ecken.Add(v);
            if (n > halter.length) halter.push(v);
            else loesen(v);
            if (saum) {
              gesperrt.add(n);
              continue;
            }
            const liste = an.get(n) ?? [];
            if (!liste.includes(i)) liste.push(i);
            an.set(n, liste);
          }
        } finally {
          explorerZurueck(oc, ex);
        }
      }
      for (const [n, liste] of an)
        for (let x = 0; !gesperrt.has(n) && x < liste.length; x++)
          for (let y = x + 1; y < liste.length; y++) {
            const a = gerade(liste[x]), b = gerade(liste[y]);
            if (!a || !b || Math.hypot(...kreuz(a, b)) < 1e-2) return true;
          }
      return false;
    } finally {
      for (const v of halter) loesen(v);
      ecken.delete();
    }
  }

  // Stufe 2 von boolesch: das Ergebnis `r1` von Stufe 1 vereinen, ohne eine Teilform zu berühren, die es mit einem
  // Operanden teilt (Aufruf nur, wenn vereinbar etwas gefunden hat). Der Rechner rechnet auf einer vollen flachen Kopie
  // von `r1`; was er dort nicht angefasst hat, wird danach wieder die Teilform von `r1` (FlachKopie.zurueckbauen).
  // Ergebnis: undefined – es wurde nichts vereint, `r1` gilt; "unsicher" – Stufe 3 muss rechnen; sonst die vereinte Form
  // mit Karten und Historie. Die Historie von ShapeUpgrade_UnifySameDomain ist im WASM-Build nicht gebunden; sie
  // entsteht hier aus der des Booleans und dem Vergleich vorher – nachher: Eine Teilform von `r1`, deren Bild noch
  // dasteht, ist es selbst. Eine Fläche, die fehlt, ist in einer neuen aufgegangen – in der einzigen mit passender
  // Geometrie, sonst in der, auf der ein Punkt von ihr liegt. Eine Kante, die fehlt, ist in der neuen aufgegangen, auf
  // der ihre Mitte liegt, oder weggefallen (sie lag zwischen zwei vereinten Flächen). Bleibt eine Zuordnung offen oder
  // mehrdeutig, gilt das Ganze als unsicher.
  private lokalVereinen(r1: TopoShape, karten: KartenMitNachbarn, arten: FlaechenArt[], op: Historie) {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    // Der Rechner bekommt eine volle flache Kopie von r1 (jede Teilform neu, auch jede Ecke): er baut auch an Teilformen,
    // die keine vereinbare Fläche berührt – an Ecken der Nachbarn (Toleranz), an der entarteten Polkante einer Kugel
    // neben einer neu gefassten Fläche (er nimmt ihr die Kurve auf der Kugelfläche, die sie mit der Vorlage teilt). Was
    // er nicht angefasst hat, wird danach wieder die Teilform von r1 (FlachKopie.zurueckbauen). Lässt r1 sich nicht flach
    // kopieren, rechnet Stufe 3 (die tiefe Kopie des Ausweichwegs bliebe im Heap liegen).
    const kopie = new FlachKopie(oc);
    try {
      kopie.aufnehmen(r1);
    } catch (e) {
      kopie.ende();
      if (istAbsturz(e)) throw e;
      return "unsicher" as const;
    }
    kopie.kennzeichenLoeschen();
    let u: TopoShape | undefined, form: AnyShape | undefined;
    let uk: KartenMitNachbarn | undefined;
    const adapter: TopoShape[] = [];
    const ende = () => {
      for (const a of adapter) a.delete();
      adapter.length = 0;
      if (uk) for (const x of [...uk.flaeche.unter, ...uk.kante.unter]) loesen(x);
      uk = undefined;
      loesen(form);
      form = undefined;
      u?.delete();
      u = undefined;
      kopie.ende();
    };
    try {
      u = new oc.ShapeUpgrade_UnifySameDomain(kopie.form(r1), true, true, true);
      u.SetLinearTolerance(1e-5); // wie SimplifyResult: der unscharfe Wert des Booleans
      u.SetAngularTolerance(1e-3);
      u.AllowInternalEdges(false);
      u.Build();
      // Zurückbauen: was der Rechner an der Kopie nicht angefasst hat, wird wieder die Teilform von r1 (das Ergebnis des
      // Rechners selbst braucht es danach nicht mehr)
      const vereint = alsForm(u.Shape());
      try {
        form = alsForm(kopie.zurueckbauen(vereint.wrapped));
      } finally {
        loesen(vereint);
      }
      const k = (uk = kartenMitNachbarn(oc, form.wrapped));
      if (!k) {
        ende();
        return "unsicher" as const;
      }
      if (k.flaeche.unter.length === karten.flaeche.unter.length && k.kante.unter.length === karten.kante.unter.length) {
        ende();
        return undefined;
      }
      // Bild jeder Teilform von r1 im vereinten Ergebnis (Index ab 1, 0: steht nicht mehr da) – und was dort neu ist
      const neu = { flaeche: new Set(k.flaeche.unter.map((_, i) => i + 1)), kante: new Set(k.kante.unter.map((_, i) => i + 1)) };
      const bild = { flaeche: [] as number[], kante: [] as number[] };
      const selbst = { flaeche: [] as boolean[], kante: [] as boolean[] }; // das Bild ist die Teilform selbst
      for (const art of ["flaeche", "kante"] as const)
        bild[art] = karten[art].unter.map((x, j) => {
          const b = kopie.zurueckgebaut(x);
          const i = b ? k[art].karte.FindIndex(b) : 0;
          selbst[art][j] = i > 0 && b!.IsSame(x);
          neu[art].delete(i);
          return i;
        });
      let unsicher = false;
      const neueArten = new Map<number, FlaechenArt>();
      const artNeu = (i: number) => neueArten.get(i) ?? (neueArten.set(i, flaechenArten(oc, [k.flaeche.unter[i - 1]])[0]), neueArten.get(i)!);
      const pu = infoPufferHolen(oc);
      const vec = (v: TopoShape): Vec3 => [v.X(), v.Y(), v.Z()];
      const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      // Lage einer neuen Kante, gerechnet ohne Abstandsrechner (BRepExtrema ließe je Messung mehrere KB liegen): Gerade
      // und Kreis aus Punkt und Ableitungen am Anfang, alles andere über Stützstellen
      type Lage = { a: TopoShape; t0: number; t1: number; typ: "linie" | "kreis" | "sonst"; q: Vec3; d: Vec3; c: Vec3; r: number; x: Vec3; y: Vec3 };
      const lagen = new Map<number, Lage | null>();
      const lage = (i: number): Lage | null => {
        if (lagen.has(i)) return lagen.get(i)!;
        let aus: Lage | null = null;
        const kante = oc.TopoDS.Edge(k.kante.unter[i - 1]);
        try {
          const a = new oc.BRepAdaptor_Curve(kante);
          adapter.push(a);
          const t0 = a.FirstParameter() as number, t1 = a.LastParameter() as number, typ = a.GetType();
          const C = oc.GeomAbs_CurveType;
          const null3: Vec3 = [0, 0, 0];
          if (!Number.isFinite(t0) || !Number.isFinite(t1)) aus = null;
          else if (typ === C.GeomAbs_Line) {
            a.D1(t0, pu.p, pu.du);
            aus = { a, t0, t1, typ: "linie", q: vec(pu.p), d: vec(pu.du), c: null3, r: 0, x: null3, y: null3 };
          } else if (typ === C.GeomAbs_Circle) {
            // C(t) = c + r·(cos t·X + sin t·Y): C″ = c − C, |C′| = r
            a.D2(t0, pu.p, pu.du, pu.dv);
            const q = vec(pu.p), d1 = vec(pu.du), d2 = vec(pu.dv), radius = Math.hypot(...d1);
            const c: Vec3 = [q[0] + d2[0], q[1] + d2[1], q[2] + d2[2]];
            aus = { a, t0, t1, typ: "kreis", q, d: d1, c, r: radius, x: norm(minus(q, c)), y: norm(d1) };
          } else aus = { a, t0, t1, typ: "sonst", q: null3, d: null3, c: null3, r: 0, x: null3, y: null3 };
        } catch (e) {
          if (istAbsturz(e)) throw e;
          aus = null;
        } finally {
          loesen(kante);
        }
        lagen.set(i, aus);
        return aus;
      };
      const NAH = 1e-5;
      const liegtAuf = (i: number, p: Vec3): boolean => {
        const l = lage(i);
        if (!l) {
          unsicher = true;
          return false;
        }
        if (l.typ === "linie") {
          const w = minus(p, l.q), dd = skalar(l.d, l.d);
          if (!(dd > 0)) return false;
          const s = skalar(w, l.d) / dd;
          return s >= -1e-9 && s <= l.t1 - l.t0 + 1e-9 && Math.hypot(w[0] - s * l.d[0], w[1] - s * l.d[1], w[2] - s * l.d[2]) <= NAH;
        }
        if (l.typ === "kreis") {
          const w = minus(p, l.c);
          if (Math.abs(skalar(w, kreuz(l.x, l.y))) > NAH || Math.abs(Math.hypot(...w) - l.r) > NAH) return false;
          let phi = Math.atan2(skalar(w, l.y), skalar(w, l.x));
          if (phi < -1e-9) phi += 2 * Math.PI;
          return phi <= l.t1 - l.t0 + 1e-9;
        }
        const abstand = (t: number) => {
          l.a.D0(t, pu.p);
          return Math.hypot(pu.p.X() - p[0], pu.p.Y() - p[1], pu.p.Z() - p[2]);
        };
        const N = 24, schritt = (l.t1 - l.t0) / N;
        let beste = 0, min = Infinity;
        for (let j = 0; j <= N; j++) {
          const d = abstand(l.t0 + j * schritt);
          if (d < min) [min, beste] = [d, j];
        }
        let lo = l.t0 + Math.max(0, beste - 1) * schritt, hi = l.t0 + Math.min(N, beste + 1) * schritt;
        for (let j = 0; j < 40 && min > NAH; j++) {
          const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3, d1 = abstand(m1), d2 = abstand(m2);
          if (d1 < d2) hi = m2;
          else lo = m1;
          min = Math.min(min, d1, d2);
        }
        return min <= NAH;
      };
      // Mitte einer Kante von r1 (Index ab 0)
      const kantenMitte = (x: number): Vec3 | null => {
        const kante = oc.TopoDS.Edge(karten.kante.unter[x]);
        let a: TopoShape | undefined;
        try {
          a = new oc.BRepAdaptor_Curve(kante);
          a.D0((a.FirstParameter() + a.LastParameter()) / 2, pu.p);
          return vec(pu.p);
        } catch (e) {
          if (istAbsturz(e)) throw e;
          return null;
        } finally {
          a?.delete();
          loesen(kante);
        }
      };
      const aufgegangen = { flaeche: new Map<number, number>(), kante: new Map<number, number>() };
      let kantenVon: Map<number, number[]> | undefined; // Fläche von r1 (Index ab 1) → ihre Kanten (Index ab 0)
      const nachIndex = (art: UnterArt, i1: number): number => {
        const i = bild[art][i1 - 1];
        if (i) return i;
        if (!aufgegangen[art].has(i1)) aufgegangen[art].set(i1, suchen(art, i1 - 1));
        return aufgegangen[art].get(i1)!;
      };
      const suchen = (art: UnterArt, x: number): number => {
        if (art === "flaeche") {
          // Die einzige neue Fläche mit derselben Geometrie – Ebenen dazu am Abstand unterschieden (flaechenVereinbar fragt
          // für Nachbarn nur die Richtung). Bei mehreren (getrennte Flächen in einer Ebene) die eine, die alle Kanten der
          // Fläche trägt, die sich wiederfinden: die noch dastehen oder deren Mitte auf genau einer neuen Kante liegt.
          // Sonst: unsicher.
          const a = arten[x];
          let passend = [...neu.flaeche].filter((i) => {
            const b = artNeu(i);
            return flaechenVereinbar(a, b) > 0 && (a.typ !== "eben" || Math.abs(skalar(a.n, b.p) - a.d) <= 1e-3 * Math.max(1, Math.abs(a.d)));
          });
          if (passend.length > 1) {
            kantenVon ??= karten.nachbarn.reduce((m, fs, j) => {
              for (const f of fs) m.set(f, [...(m.get(f) ?? []), j]);
              return m;
            }, new Map<number, number[]>());
            const wieder: number[] = [];
            for (const j of kantenVon.get(x + 1) ?? []) {
              if (bild.kante[j]) {
                wieder.push(bild.kante[j]);
                continue;
              }
              const p = kantenMitte(j);
              const treffer = p ? [...neu.kante].filter((i) => liegtAuf(i, p)) : [];
              if (treffer.length === 1) wieder.push(treffer[0]);
            }
            passend = wieder.length ? passend.filter((i) => wieder.every((e) => k.nachbarn[e - 1].includes(i))) : [];
          }
          if (passend.length !== 1) unsicher = true;
          return passend.length === 1 ? passend[0] : 0;
        }
        // Kante: in Frage kommen die neuen Kanten zwischen den Bildern ihrer Flächen; von ihnen die, auf der ihre Mitte liegt
        const flaechen = new Set<number>();
        for (const f of karten.nachbarn[x]) {
          const i = nachIndex("flaeche", f);
          if (!i) return 0; // eine ihrer Flächen ist nicht zuzuordnen – das ist schon als unsicher vermerkt
          flaechen.add(i);
        }
        const passend = [...neu.kante].filter((i) => {
          const fs = k.nachbarn[i - 1];
          return fs.length === flaechen.size && fs.every((f) => flaechen.has(f));
        });
        const p = passend.length ? kantenMitte(x) : undefined;
        const z = kanteZuordnen(flaechen.size, passend.length, p === null ? null : p ? passend.filter((i) => liegtAuf(i, p)) : []);
        if (z === "unsicher") unsicher = true;
        return z === "unsicher" ? 0 : z;
      };
      // Alles, was nicht mehr dasteht, gleich zuordnen: ist etwas unsicher, entsteht kein Eintrag (der sonst Handle und
      // Tags verbrauchte, bevor Stufe 3 neu rechnet)
      for (const art of ["flaeche", "kante"] as const) bild[art].forEach((i, j) => void (i || nachIndex(art, j + 1)));
      if (unsicher) {
        ende();
        return "unsicher" as const;
      }
      // Gültig? Sonst soll Stufe 3 es versuchen, bevor der Boolean absagt (die Prüfung zählt für den Eintrag, siehe boolesch).
      // Geprüft wird der Rückbau, also genau das, was der Eintrag bekommt.
      const pruefer = new oc.BRepCheck_Analyzer(form.wrapped, true);
      const gueltig = pruefer.IsValid() as boolean;
      analyseLeeren(oc, pruefer);
      loesen(pruefer);
      if (!gueltig) {
        ende();
        return "unsicher" as const;
      }
      // Teilform von r1 → ihr Bild im vereinten Ergebnis (aus dessen Karte; gehört dem Ergebnis). true: sie steht selbst da.
      const nach = (x: TopoShape, aus: TopoShape[]): boolean => {
        const typ = x.ShapeType();
        const art = typ === T.TopAbs_FACE ? "flaeche" : typ === T.TopAbs_EDGE ? "kante" : undefined;
        if (!art) return false;
        const i1 = karten[art].karte.FindIndex(x);
        if (i1 <= 0) return false;
        if (selbst[art][i1 - 1]) {
          aus.push(k[art].unter[bild[art][i1 - 1] - 1]);
          return true;
        }
        const i = nachIndex(art, i1);
        if (i > 0 && !aus.includes(k[art].unter[i - 1])) aus.push(k[art].unter[i - 1]);
        return false;
      };
      const historie: Historie = {
        Modified: (s) => {
          const stuecke = listeZuArray(oc, op.Modified(s)), aus: TopoShape[] = [];
          // Steht die Teilform selbst noch da, genügt die leere Liste (mitHistorie fragt dann das Ergebnis nach ihr)
          if (!stuecke.length) return arrayZuListe(oc, nach(s, aus) ? [] : aus);
          for (const x of stuecke) nach(x, aus);
          for (const x of stuecke) loesen(x);
          return arrayZuListe(oc, aus);
        },
        Generated: (s) => {
          const erzeugt = listeZuArray(oc, op.Generated(s)), aus: TopoShape[] = [];
          for (const x of erzeugt) nach(x, aus);
          for (const x of erzeugt) loesen(x);
          return arrayZuListe(oc, aus);
        },
      };
      return {
        karten: k,
        historie,
        // Form und Karten gehören danach dem Eintrag, den mitHistorie anlegt
        uebergeben: (): AnyShape => {
          const f = form!;
          form = undefined;
          uk = undefined;
          return f;
        },
        // Steht diese Fläche eines Operanden unverändert im Ergebnis?
        steht: (s: TopoShape): boolean => {
          const i = karten.flaeche.karte.FindIndex(s);
          return i > 0 && bild.flaeche[i - 1] > 0;
        },
        ende,
      };
    } catch (e) {
      ende();
      if (istAbsturz(e)) throw e;
      return "unsicher" as const;
    }
  }

  // Ergebnisprüfung (Regeln für beide Kerne; nativ folgt geometry.cpp booleanOperation): ein
  // Boolean liefert nie still falsche Geometrie. Findet OpenCascade die Schnittkurve zweier Flächen nicht oder nur halb
  // (eine fast, aber nicht ganz achsparallele Ebene schneidet einen Zylinder in einer Ellipse mit kilometerlanger
  // Halbachse), entsteht ein gültiger, aber falscher Körper: abziehen ändert nichts, schneiden ist leer, vereinen verliert
  // einen Körper oder legt beide überlappend hin, oder ein Stück Wand bleibt (Volumenbilanz Fälle 322, 513, 539, 586,
  // 1647; vertrag-test „Prisma 0,002°“ und „Ergebnisprüfung …“). Dann lehnt der Boolean ab: geometrie_fehlgeschlagen
  // mit details { operand: "ziel" | "werkzeug", werkzeug: i, werkzeuge: n, bei mehreren Körpern teil: k, teile: m }
  // (Messfehler: { pruefung: "nicht_messbar" }). Text: „Der Körper“ bzw. „Werkzeug i von n“, bei mehreren Körpern
  // „(Teil k von m)“, dann (a)/(c1) ohne Spur – abziehen: Körper „ist beim Abziehen verloren gegangen“, Werkzeug „hat
  // nichts abgezogen, obwohl es den Körper schneidet“; vereinen: „ist beim Vereinen verloren gegangen“ / „fehlt im
  // vereinigten Körper“; schneiden: „fehlt im Schnitt, obwohl sich beide überlappen“ – sonst „ist nicht richtig
  // abgezogen | vereinigt | geschnitten“ ((d) immer „Der Körper …“), dazu „ – Formwerk hat die Schnittkante nicht (ganz)
  // gefunden, meist an einer Fläche, die um einen winzigen Winkel schräg steht. Das Werkzeug ein wenig verschieben oder
  // drehen.“ Reihenfolge: (a) für jeden Teil ohne Spur, (b), (e), (d), (c1), (c2) – der erste Befund gilt.
  // Teile: jeder Volumenkörper eines Operanden ist ein Teil; Z = Teile des Ziels, W = Teile aller Werkzeuge, jede Gruppe
  //   gilt als Vereinigung ihrer Teile; Ergebnis R = Z ∪ W, Z − W bzw. Z ∩ W. Ohne Volumenkörper keine Teile, keine Prüfung.
  // Lage eines Punkts p zu einem Teil T: innen = mindestens SPUR_ABSTAND tief, außen = mindestens SPUR_ABSTAND entfernt
  //   (auch: außerhalb der Hülle von T plus SPUR_ABSTAND), sonst Rand. SPUR_ABSTAND = 1e-3 mm: so tief muss ein Punkt
  //   liegen, bevor BRepExtrema (innere Lösung über den Körper-Klassierer, feste Toleranz) „innen“ meldet – was dünner
  //   als 1 µm ist, bleibt ungeprüft. Zu einer Menge G: innen(G) = in einem Teil innen, außen(G) = bei allen außen
  //   (leere Menge: außen).
  // Für p auf dem Rand des Teils K, mit Z' = Z ohne K und W' = W ohne K:
  //   mussRand (p muss Rand von R sein):   vereinen  außen(Z') ∧ außen(W')
  //                                        abziehen  K ∈ Z: außen(Z') ∧ außen(W)   K ∈ W: innen(Z) ∧ außen(W')
  //                                        schneiden K ∈ Z: außen(Z') ∧ innen(W)   K ∈ W: innen(Z) ∧ außen(W')
  //   nieRand (p darf nicht Rand sein):    vereinen  innen(Z') ∨ innen(W')
  //                                        abziehen  K ∈ Z: innen(Z') ∨ innen(W)   K ∈ W: außen(Z) ∨ innen(W')
  //                                        schneiden K ∈ Z: innen(Z') ∨ außen(W)   K ∈ W: außen(Z) ∨ innen(W')
  // Schnellprüfung, immer und ohne Messung: ein Teil ist ohne Spur, wenn keine seiner Flächen im Ergebnis steht, weder
  //   selbst noch über Modified (in der Historie ohne Bild), unverändert, wenn jede seiner Flächen genau so (IsSame) im
  //   Ergebnis steht. Nur wenn ein Teil ohne Spur oder unverändert ist, eine Gefahrenzone besteht (c) oder R mehrere
  //   Volumenkörper hat (d), folgt die genaue Prüfung:
  // (a) Teil K ohne Spur: ein Randpunkt mit mussRand → „fehlt“ (auch ohne Hüllenüberlappung: vereinen ohne einen
  //     getrennten Körper ist falsch, abziehen eines getrennten Werkzeugs und ein leerer Schnitt sind richtig);
  // (b) Teil K unverändert: ein Randpunkt mit nieRand → „nicht richtig …“.
  //     Randpunkte für (a)/(b): berührt die Hülle von K die Hülle keines anderen Teils, liegt jede Randhülle (Shell)
  //     von K ganz außen – ein Punkt je Randhülle genügt (Anfang ihrer ersten Kante; ein hohler Teil hat mehrere).
  //     Der Abstand zweier Ränder wird dafür nie gemessen (nativ gemessen bis 1,7 s je Boolean).
  //     Sonst Kantenpunkte (Enden, Mitten, alle SPUR_SCHRITT = 1/100 der Hüllendiagonale, 0,05 … 1 mm, je Kante
  //     höchstens 32) und Flächenschwerpunkte, die auf der Fläche liegen, zusammen höchstens 300 (Ecken, Kantenmitten
  //     und Schwerpunkte bleiben vollständig, nur der Rest wird gleichmäßig ausgedünnt), danach das Flächeninnere: je Fläche, deren Hülle die eines
  //     anderen Teils berührt, ein n × n-Raster im Parameterbereich (n = √(300 / Zahl dieser Flächen), 2 … 12, zusammen
  //     höchstens 300 gleichmäßig gewählt), nur Punkte auf der Fläche (Abstand ≤ 1e-7 mm).
  // (e) Mengenprobe (deckungsgleiche Operanden: jeder Randpunkt eines Teils ist Rand des anderen, (a)/(b) entscheiden
  //     dort nichts): für jeden Teil K ohne Spur oder unverändert Proben knapp innerhalb von K – aus den Rasterpunkten
  //     seiner Flächen (flaechenRaster wie in (a)/(b), nur Punkte auf der Fläche) je Punkt q mit der äußeren
  //     Flächennormale n (Orientierung der Fläche beachtet) die Probe p = q − 4·SPUR_ABSTAND·n; nur Proben mit
  //     klasse(K, p) = innen, höchstens 32 je Teil (gleichmäßig ausgedünnt). Ist die Lage einer Probe zu einem der
  //     übrigen Teile „rand“, entfällt sie. Erwartet in R: vereinen ja; abziehen K ∈ Z ja genau dann, wenn außen(W),
  //     K ∈ W nein; schneiden K ∈ Z ja genau dann, wenn innen(W), K ∈ W ja genau dann, wenn innen(Z). Tatsächlich: Lage
  //     von p zu den Volumenkörpern von R (in einem innen: ja, bei allen außen: nein, sonst Rand – die Probe entfällt;
  //     ohne Volumenkörper in R: nein). Widerspruch → wie (a) „fehlt“, wenn K ohne Spur ist, sonst „nicht richtig …“.
  // (c) Gefahrenzone: eine Ebene eines Operanden liegt zur Achse eines Zylinders oder Kegels eines anderen fast, aber
  //     nicht genau parallel (1e-10 < |n·a| ≤ sin 1e-3 – dort scheitert OpenCascade); Zone = Schnitt der Hüllen beider
  //     Flächen, geprüft mit 1 mm Rand. (c1) Randpunkte jedes Teils in der Zone (Kanten alle 0,1 mm, je Kante höchstens
  //     2000, Schwerpunkte; zusammen höchstens 100) mit mussRand müssen auf dem Rand von R liegen (Abstand ≤ SPUR_ABSTAND);
  //     (c2) Punkte im Innern jeder Ergebnisfläche in der Zone (4 × 4-Raster, nur auf der Fläche), deren Herkunft laut
  //     Historie genau ein Teil K ist, dürfen nicht nieRand sein.
  // (d) Mehrere Volumenkörper in R dürfen einander nicht durchdringen: je Paar mit sich berührenden Hüllen liegt kein
  //     Randpunkt des einen im anderen innen – Punkte wie (a)/(b), dicht abgetastet
  //     (Fall 1647: vereinen stellte einen Quader, der 1,6e-5 mm aus dem anderen ragte, als zweiten Körper daneben).
  // Grenze: verliert OpenCascade einen Schnitt innerhalb eines zusammenhängenden Teils, der Spur hat und verändert ist
  //   (U-Werkzeug mit zwei Beinen durch eine Platte, im Ergebnis nur ein Durchbruch), bleibt das außerhalb der
  //   Gefahrenzonen ungeprüft – nach allen Messungen verliert OpenCascade Schnitte nur dort, wo (c) prüft; eine Prüfung
  //   jeder Fläche kostete jeden Boolean.
  // Messfehler: liefert eine Messung der genauen Prüfung kein Ergebnis, lehnt der Boolean ab, statt anzunehmen („Das
  // Ergebnis ließ sich nicht prüfen – eine Messung daran schlug fehl, darum liefert Formwerk es nicht. Das Werkzeug ein
  // wenig verschieben oder drehen.“). Wirft die Prüfung selbst, gibt boolesch das Ergebnis frei und reicht den Fehler
  // weiter.
  // Speicher: je neu gebautem BRepExtrema_DistShapeShape bleiben im WASM-Build trotz delete() ~1,5–3 KB im Heap
  // (gemessen 27–63 MB nach 20 000) – darum höchstens vier wiederverwendete Rechner je Kern (abstandZu).
  // Einstieg für Tests (vertrag-test „Ergebnisprüfung“): prüft ein beliebiges – auch künstlich falsches – Ergebnis samt
  // Historie so, wie boolesch es nach dem Rechnen tut; null: kein Befund. Kein Teil des Protokolls.
  // Ein von außen gereichtes Ergebnis muss keine Teilform mit den Operanden teilen (wo der Boolean vereint, legt er
  // Teilformen neu an). Als „steht selbst im Ergebnis“ gilt hier darum eine Fläche, die dort mit ihrem Tag, ihrer Art,
  // ihrem Inhalt und ihrem Schwerpunkt wieder vorkommt.
  ergebnisPruefen(art: BooleanArt, ziel: Handle, werkzeuge: Handle[], ergebnis: Handle, historie: TagHistorie): KernFehler | null {
    const masse = (h: Handle) => new Map(this.op_info({ handle: h }).flaechen.map((f) => [f.tag, f]));
    const alle = [ziel, ...werkzeuge].map((h) => ({ e: this.eintrag(h), masse: masse(h) }));
    const im = masse(ergebnis);
    const steht = (x: number, j: number): boolean => {
      const t = alle[x].e.flaeche.tags[j], a = alle[x].masse.get(t), b = im.get(t);
      return !!a && !!b && a.typ === b.typ && Math.abs(a.flaeche - b.flaeche) <= 1e-9 * Math.max(1, a.flaeche) && Math.hypot(a.mitte[0] - b.mitte[0], a.mitte[1] - b.mitte[1], a.mitte[2] - b.mitte[2]) <= 1e-9;
    };
    return this.spurPruefen(art, this.eintrag(ziel), werkzeuge.map((w) => this.eintrag(w)), historie, this.eintrag(ergebnis), steht);
  }

  // Teile eines Operanden: je Volumenkörper die Indizes seiner Flächen in flaeche.unter (Zahlen, einmal je Eintrag)
  private koerperFlaechen = new WeakMap<Eintrag, number[][]>();
  private teileVon(e: Eintrag): number[][] {
    let aus = this.koerperFlaechen.get(e);
    if (aus) return aus;
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    aus = [];
    const ek = new oc.TopExp_Explorer(e.form.wrapped, T.TopAbs_SOLID, T.TopAbs_SHAPE);
    for (; ek.More(); ek.Next()) {
      const k = ek.Current();
      const flaechen = new Set<number>();
      const ef = new oc.TopExp_Explorer(k, T.TopAbs_FACE, T.TopAbs_SHAPE);
      for (; ef.More(); ef.Next()) {
        const f = ef.Current();
        const i = e.flaeche.karte.FindIndex(f);
        loesen(f);
        if (i > 0) flaechen.add(i - 1);
      }
      loesen(ef);
      loesen(k);
      aus.push([...flaechen]);
    }
    loesen(ek);
    this.koerperFlaechen.set(e, aus);
    return aus;
  }

  // `steht(x, j)`: steht Fläche j des Operanden x (0 = Ziel) selbst im Ergebnis? boolesch rechnet auf einer Kopie und
  // fragt darum nach dem Bild der Fläche; gemessen und gemerkt wird an den Operanden.
  private spurPruefen(art: BooleanArt, ziel: Eintrag, werkzeuge: Eintrag[], historie: TagHistorie, ergebnis: Eintrag, steht: (x: number, j: number) => boolean): KernFehler | null {
    const abb = new Map(historie.abbildung);
    const alle = [ziel, ...werkzeuge];
    // Schnellprüfung: Teile ohne Spur bzw. unverändert – nur Tags und Index-Karten, keine Messung
    const teile: Teil[] = alle.flatMap((e, x) => this.teileVon(e).map((flaechen, k, liste) => ({ x, k, von: liste.length, flaechen })));
    const ohneSpur: number[] = [], unveraendert: number[] = [];
    teile.forEach((t, i) => {
      const e = alle[t.x];
      if (!t.flaechen.length) return;
      if (!t.flaechen.some((j) => (abb.get(e.flaeche.tags[j])?.length ?? 0) > 0)) ohneSpur.push(i);
      if (t.flaechen.every((j) => steht(t.x, j))) unveraendert.push(i);
    });
    const zonen = this.gefahrZonen(alle);
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const ergebnisKoerper: TopoShape[] = [];
    const ek = explorerHolen(oc, ergebnis.form.wrapped, T.TopAbs_SOLID);
    for (; ek.More(); ek.Next()) ergebnisKoerper.push(ek.Current());
    explorerZurueck(oc, ek);
    try {
      if (!ohneSpur.length && !unveraendert.length && !zonen.length && ergebnisKoerper.length < 2) return null;
      return this.spurPruefenGenau(art, alle, teile, abb, ohneSpur, unveraendert, zonen, ergebnis, ergebnisKoerper);
    } finally {
      for (const k of ergebnisKoerper) loesen(k);
    }
  }

  private spurPruefenGenau(art: BooleanArt, alle: Eintrag[], teile: Teil[], abb: Map<Tag, Tag[]>, ohneSpur: number[], unveraendert: number[], zonen: { min: Vec3; max: Vec3 }[], ergebnis: Eintrag, ergebnisKoerper: TopoShape[]): KernFehler | null {
    const SPUR_ABSTAND = 1e-3; // mm = Toleranz des Körper-Klassierers von OpenCascade
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = lokalGC();
    const messen = (s1: TopoShape, ziel: Vec3 | TopoShape) => this.abstandStreng(s1, ziel);
    try {
      type Huelle = { min: Vec3; max: Vec3 };
      type Lage = Huelle & { koerper: TopoShape; flaechen: TopoShape[]; diagonale: number; kanten?: TopoShape[] };
      const koerperVon = new Map<number, TopoShape[]>();
      const lagen = new Map<number, Lage>();
      const lage = (i: number): Lage => {
        let l = lagen.get(i);
        if (l) return l;
        const t = teile[i], e = alle[t.x];
        let ks = koerperVon.get(t.x);
        if (!ks) koerperVon.set(t.x, (ks = this.unterformen(e.form.wrapped, T.TopAbs_SOLID, r)));
        const h = this.huelleVon(ks[t.k]);
        l = { ...h, koerper: ks[t.k], flaechen: t.flaechen.map((j) => e.flaeche.unter[j]), diagonale: Math.hypot(h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]) };
        lagen.set(i, l);
        return l;
      };
      // Kanten eines Teils (je einmal, aus der Karte des Operanden) und sein Rand als Verbund seiner Flächen
      const kantenVon = (i: number): TopoShape[] => {
        const l = lage(i);
        if (!l.kanten) {
          const e = alle[teile[i].x], j = new Set<number>();
          for (const k of this.unterformen(l.koerper, T.TopAbs_EDGE, r)) {
            const x = e.kante.karte.FindIndex(k);
            if (x > 0) j.add(x - 1);
          }
          l.kanten = [...j].map((x) => e.kante.unter[x]);
        }
        return l.kanten;
      };
      const ueberlappen = (a: Huelle, b: Huelle) => [0, 1, 2].every((j) => a.min[j] <= b.max[j] + SPUR_ABSTAND && b.min[j] <= a.max[j] + SPUR_ABSTAND);
      // Lage von p zu Teil i (siehe oben); je Teil und Punkt einmal gemessen
      const klassen = new Map<string, "innen" | "aussen" | "rand">();
      const klasse = (i: number, p: Vec3): "innen" | "aussen" | "rand" => {
        const l = lage(i);
        if ([0, 1, 2].some((j) => p[j] < l.min[j] - SPUR_ABSTAND || p[j] > l.max[j] + SPUR_ABSTAND)) return "aussen";
        const schluessel = `${i}|${p.join(",")}`;
        let aus = klassen.get(schluessel);
        if (!aus) {
          const m = messen(l.koerper, p);
          aus = m.innen ? "innen" : m.abstand >= SPUR_ABSTAND ? "aussen" : "rand";
          klassen.set(schluessel, aus);
        }
        return aus;
      };
      const imZiel = (i: number) => teile[i].x === 0;
      const gruppe = (ziel: boolean, ohne: number) => teile.flatMap((_, j) => (j !== ohne && imZiel(j) === ziel ? [j] : []));
      const innen = (g: number[], p: Vec3) => g.some((j) => klasse(j, p) === "innen");
      const aussen = (g: number[], p: Vec3) => g.every((j) => klasse(j, p) === "aussen");
      // p liegt auf dem Rand von Teil K: muss es Rand des Ergebnisses sein?
      const mussRand = (K: number, p: Vec3): boolean => {
        const Z = gruppe(true, K), W = gruppe(false, K);
        if (art === "vereinen") return aussen(Z, p) && aussen(W, p);
        if (imZiel(K)) return aussen(Z, p) && (art === "abziehen" ? aussen(W, p) : innen(W, p));
        return innen(Z, p) && aussen(W, p);
      };
      // p liegt auf dem Rand des Ergebnisses und stammt von Teil K: darf es dort nicht Rand sein?
      const nieRand = (K: number, p: Vec3): boolean => {
        const Z = gruppe(true, K), W = gruppe(false, K);
        if (art === "vereinen") return innen(Z, p) || innen(W, p);
        if (imZiel(K)) return innen(Z, p) || (art === "abziehen" ? innen(W, p) : aussen(W, p));
        return aussen(Z, p) || innen(W, p);
      };
      const n = alle.length - 1;
      const meldung = (x: number, teil: Teil | undefined, wie: string) => {
        const welcher = teil && teil.von > 1 ? tr` (Teil ${teil.k + 1} von ${teil.von})` : "";
        const wer = x === 0 ? tr`Der Körper${welcher}` : tr`Werkzeug ${x} von ${n}${welcher}`;
        return fehler("geometrie_fehlgeschlagen", tr`${wer} ${wie} – Formwerk hat die Schnittkante nicht (ganz) gefunden, meist an einer Fläche, die um einen winzigen Winkel schräg steht. Das Werkzeug ein wenig verschieben oder drehen.`, { operand: x === 0 ? "ziel" : "werkzeug", ...(x > 0 && { werkzeug: x, werkzeuge: n }), ...(teil && teil.von > 1 && { teil: teil.k + 1, teile: teil.von }) });
      };
      const fehlt =
        art === "abziehen" ? (x: number) => (x === 0 ? tr("ist beim Abziehen verloren gegangen") : tr("hat nichts abgezogen, obwohl es den Körper schneidet"))
        : art === "vereinen" ? (x: number) => (x === 0 ? tr("ist beim Vereinen verloren gegangen") : tr("fehlt im vereinigten Körper"))
        : () => tr("fehlt im Schnitt, obwohl sich beide überlappen");
      const falsch = art === "abziehen" ? tr("ist nicht richtig abgezogen") : art === "vereinen" ? tr("ist nicht richtig vereinigt") : tr("ist nicht richtig geschnitten");
      // Getrennte Ränder: ein Punkt je Randhülle (Shell) eines Körpers – Anfang ihrer ersten Kante (ohne Kante: Schwerpunkt
      // ihrer ersten Fläche, die ihn trägt); jede Hülle liegt dann ganz innen oder außen, Hüllen eines Körpers verschieden
      const huellenPunkte = (koerper: TopoShape): Vec3[] =>
        this.unterformen(koerper, T.TopAbs_SHELL, r).flatMap((h) => this.randPunkteAus(this.unterformen(h, T.TopAbs_EDGE, r), this.unterformen(h, T.TopAbs_FACE, r), 0, undefined, 0, 1));
      // (a)/(b): Randpunkte von K – einer je Randhülle, wenn seine Hülle keine andere berührt, sonst
      // dicht und mit dem Innern der Flächen, die einem anderen Teil nahe kommen (die übrigen liegen wie ihre Kanten
      // außerhalb)
      const andere = (K: number) => teile.flatMap((_, j) => (j !== K ? [j] : []));
      const punkteVon = (K: number, pruefe: (K: number, p: Vec3) => boolean): boolean => {
        const l = lage(K);
        // getrennt = die Hülle von K berührt keine andere; der Abstand zweier Flächenverbünde wird nie gemessen (nativ
        // gemessen bis 1,7 s je Boolean) – bei überlappenden Hüllen wird dicht abgetastet
        if (andere(K).every((j) => !ueberlappen(l, lage(j)))) return huellenPunkte(l.koerper).some((p) => pruefe(K, p));
        if (this.randPunkteAus(kantenVon(K), l.flaechen, l.diagonale).some((p) => pruefe(K, p))) return true;
        const nahe = l.flaechen.filter((f) => andere(K).some((j) => ueberlappen(this.huelleVon(f), lage(j))));
        return this.flaechenRaster(nahe).some((p) => pruefe(K, p));
      };
      for (const K of ohneSpur) if (punkteVon(K, mussRand)) return meldung(teile[K].x, teile[K], fehlt(teile[K].x));
      for (const K of unveraendert) if (punkteVon(K, nieRand)) return meldung(teile[K].x, teile[K], falsch);
      const huellen = ergebnisKoerper.map((k) => this.huelleVon(k));
      // (e) Mengenprobe: Proben knapp innerhalb jedes Teils ohne Spur oder unverändert – gehören sie zu R, wie sie sollen?
      // (deckungsgleiche Operanden: jeder Randpunkt ist dort Rand des anderen, (a)/(b) entscheiden nichts)
      const PROBE_TIEFE = 4 * SPUR_ABSTAND, PROBEN_JE_TEIL = 32;
      const inR = (p: Vec3): boolean | undefined => {
        let rand = false;
        for (let i = 0; i < ergebnisKoerper.length; i++) {
          if ([0, 1, 2].some((j) => p[j] < huellen[i].min[j] - SPUR_ABSTAND || p[j] > huellen[i].max[j] + SPUR_ABSTAND)) continue;
          const m = messen(ergebnisKoerper[i], p);
          if (m.innen) return true;
          if (m.abstand < SPUR_ABSTAND) rand = true;
        }
        return rand ? undefined : false;
      };
      for (let K = 0; K < teile.length; K++) {
        if (!ohneSpur.includes(K) && !unveraendert.includes(K)) continue;
        const normalen: Vec3[] = [];
        const proben = this.flaechenRaster(lage(K).flaechen, normalen)
          .map((q, i) => [0, 1, 2].map((j) => q[j] - PROBE_TIEFE * normalen[i][j]) as Vec3)
          .filter((p) => klasse(K, p) === "innen");
        const schritt = proben.length / PROBEN_JE_TEIL;
        for (const p of proben.length <= PROBEN_JE_TEIL ? proben : Array.from({ length: PROBEN_JE_TEIL }, (_, i) => proben[Math.floor(i * schritt)])) {
          if (andere(K).some((j) => klasse(j, p) === "rand")) continue;
          const Z = gruppe(true, K), W = gruppe(false, K);
          const soll = art === "vereinen" || (art === "abziehen" ? imZiel(K) && aussen(W, p) : innen(imZiel(K) ? W : Z, p));
          const ist = inR(p);
          if (ist !== undefined && ist !== soll) return meldung(teile[K].x, teile[K], ohneSpur.includes(K) ? fehlt(teile[K].x) : falsch);
        }
      }
      // (d) mehrere Volumenkörper im Ergebnis durchdringen einander nicht
      if (ergebnisKoerper.length >= 2) {
        for (let i = 0; i < ergebnisKoerper.length; i++)
          for (let j = 0; j < ergebnisKoerper.length; j++) {
            if (i === j || !ueberlappen(huellen[i], huellen[j])) continue;
            const kanten = this.unterformen(ergebnisKoerper[j], T.TopAbs_EDGE, r), flaechen = this.unterformen(ergebnisKoerper[j], T.TopAbs_FACE, r);
            const h = huellen[j], diagonale = Math.hypot(h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]);
            // die Hüllen berühren sich (oben geprüft): dicht abtasten, ohne den Abstand der Ränder zu messen
            const drin = (p: Vec3) => messen(ergebnisKoerper[i], p).innen;
            if (this.randPunkteAus(kanten, flaechen, diagonale).some(drin)) return meldung(0, undefined, falsch);
            if (this.flaechenRaster(flaechen.filter((f) => ueberlappen(this.huelleVon(f), huellen[i]))).some(drin)) return meldung(0, undefined, falsch);
          }
      }
      if (zonen.length && ergebnis.flaeche.unter.length) {
        // (c) nur in den Gefahrenzonen (1 mm Rand): dort kann OpenCascade irren, und die Prüfung bleibt billig, auch wenn
        // das Ergebnis viele Flächen hat
        const RAND = 1;
        const inZone = (p: Vec3) => zonen.some((z) => [0, 1, 2].every((j) => p[j] >= z.min[j] - RAND && p[j] <= z.max[j] + RAND));
        const zoneTrifft = (h: Huelle) => zonen.some((z) => [0, 1, 2].every((j) => h.min[j] <= z.max[j] + RAND && z.min[j] <= h.max[j] + RAND));
        const randR = this.verbund(ergebnis.flaeche.unter, r);
        const aufR = (p: Vec3) => messen(randR, p).abstand <= SPUR_ABSTAND;
        // (c1) Randpunkte jedes Teils in der Zone, die Rand des Ergebnisses sein müssen, liegen auch darauf
        for (let K = 0; K < teile.length; K++) {
          if (!teile[K].flaechen.length || !zoneTrifft(lage(K))) continue;
          if (this.randPunkteAus(kantenVon(K), lage(K).flaechen, 0, zonen, RAND).some((p) => mussRand(K, p) && !aufR(p))) return meldung(teile[K].x, teile[K], ohneSpur.includes(K) ? fehlt(teile[K].x) : falsch);
        }
        // (c2) Ergebnisflächen in der Zone: Herkunft (eindeutig, von genau einem Teil), Punkte in ihrem Innern
        const herkunft = new Map<Tag, number>();
        teile.forEach((t, K) => {
          for (const j of t.flaechen) for (const g of abb.get(alle[t.x].flaeche.tags[j]) ?? []) herkunft.set(g, herkunft.has(g) && herkunft.get(g) !== K ? -1 : K);
        });
        for (let j = 0; j < ergebnis.flaeche.unter.length; j++) {
          const K = herkunft.get(ergebnis.flaeche.tags[j]);
          const f = ergebnis.flaeche.unter[j];
          if (K === undefined || K < 0 || !zoneTrifft(this.huelleVon(f))) continue;
          if (this.flaechenPunkte(f).filter(inZone).some((p) => nieRand(K, p))) return meldung(teile[K].x, teile[K], falsch);
        }
      }
      return null;
    } catch (e) {
      if (e instanceof NichtMessbar) return fehler("geometrie_fehlgeschlagen", tr("Das Ergebnis ließ sich nicht prüfen – eine Messung daran schlug fehl, darum liefert Formwerk es nicht. Das Werkzeug ein wenig verschieben oder drehen."), { pruefung: "nicht_messbar" });
      throw e;
    } finally {
      this.abstandLoesen();
      gc();
    }
  }

  // Abstand zwischen einer Form s1 (Körper, Fläche, Verbund) und einem Punkt bzw. einer zweiten Form. Höchstens vier
  // BRepExtrema_DistShapeShape je Kern, zuletzt benutzte zuerst; s1 wird nur neu geladen, wenn sie wechselt (siehe
  // Speicher oben: gemessen wächst der Heap so über 20 000 Abfragen nicht; vier, weil Ziel, Werkzeug, Ergebnis-Rand und
  // die gerade geprüfte Fläche einander abwechseln – jedes Neuladen zerlegt s1 wieder). Ergebnis: Abstand und ob der
  // Punkt innen liegt (nur wenn s1 ein Körper ist), null ohne Lösung. abstandLoesen lädt danach leere Verbünde, damit
  // nichts an den geprüften Formen hängen bleibt.
  private abstandsRechner: { d: OC; s1: TopoShape | null }[] = [];
  private abstandsHilfe?: { fortschritt: OC; leer: TopoShape };
  private hilfe(): { fortschritt: OC; leer: TopoShape } {
    if (!this.abstandsHilfe) {
      const oc = this.oc;
      const leer = new oc.TopoDS_Compound(), bau = new oc.TopoDS_Builder();
      bau.MakeCompound(leer);
      loesen(bau);
      this.abstandsHilfe = { fortschritt: new oc.Message_ProgressRange(), leer };
    }
    return this.abstandsHilfe;
  }
  private fortschritt(): OC { return this.hilfe().fortschritt; }
  private leer(): TopoShape { return this.hilfe().leer; }
  private abstandZu(s1: TopoShape, ziel: Vec3 | TopoShape): { abstand: number; innen: boolean } | null {
    const oc = this.oc;
    this.hilfe();
    const i = this.abstandsRechner.findIndex((r) => r.s1 === s1);
    const x = i >= 0 ? this.abstandsRechner.splice(i, 1)[0] : this.abstandsRechner.length < 4 ? { d: new oc.BRepExtrema_DistShapeShape(), s1: null } : this.abstandsRechner.pop()!;
    this.abstandsRechner.unshift(x);
    if (x.s1 !== s1) {
      x.d.LoadS1(s1);
      x.s1 = s1;
    }
    const punkt = Array.isArray(ziel);
    const q = punkt ? new oc.gp_Pnt(ziel[0], ziel[1], ziel[2]) : null, mk = q ? new oc.BRepBuilderAPI_MakeVertex(q) : null, v = mk ? mk.Vertex() : null;
    try {
      x.d.LoadS2(v ?? ziel);
      if (!x.d.Perform(this.fortschritt()) || !x.d.IsDone()) return null;
      const innen = x.d.InnerSolution() as boolean;
      return { abstand: innen ? 0 : (x.d.Value() as number), innen };
    } finally {
      loesen(v);
      loesen(mk);
      loesen(q);
    }
  }
  private abstandLoesen() {
    const leer = this.abstandsHilfe?.leer;
    if (!leer) return;
    for (const x of this.abstandsRechner) {
      x.d.LoadS1(leer);
      x.d.LoadS2(leer);
      x.s1 = null;
    }
  }
  // Messung der genauen Prüfung: ohne Ergebnis gibt es kein „unentschieden“ – spurPruefenGenau lehnt dann ab
  private abstandStreng(s1: TopoShape, ziel: Vec3 | TopoShape): { abstand: number; innen: boolean } {
    const m = this.abstandZu(s1, ziel);
    if (!m) throw new NichtMessbar();
    return m;
  }

  // Verbund aus Teilformen (Flächen), für Abstände zum Rand; gehört dem Aufrufer (r)
  private verbund(teile: TopoShape[], r: Aufraeumer): TopoShape {
    const bau = r(new this.oc.TopoDS_Builder()), c = r(new this.oc.TopoDS_Compound());
    bau.MakeCompound(c);
    for (const t of teile) bau.Add(c, t);
    return c;
  }

  // (c): Gefahrenzonen – je Ebene eines Operanden, die zur Achse eines Zylinders oder Kegels eines anderen fast, aber
  // nicht genau parallel liegt (1e-10 < |n·a| ≤ sin 1e-3), und deren Hülle die der runden Fläche berührt, der Schnitt
  // beider Hüllen. Normalen, Achsen und Hüllen je Eintrag einmal gelesen.
  private flaechenAchsen = new WeakMap<Eintrag, ReturnType<WasmKern["achsenLesen"]>>();
  private achsenLesen(e: Eintrag) {
    const oc = this.oc;
    const S = oc.GeomAbs_SurfaceType;
    const aus = { ebenen: [] as { n: Vec3; min: Vec3; max: Vec3 }[], achsen: [] as { a: Vec3; min: Vec3; max: Vec3 }[] };
    const [r, gc] = lokalGC();
    try {
      for (const f of e.flaeche.unter) {
        const a = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(f)), true));
        const typ = a.GetType();
        // Kegel: gp_Cone ist im WASM-Build nicht gebunden (a.Cone() wirft) – Achse aus Flächenpunkten wie in op_info
        const d =
          typ === S.GeomAbs_Plane ? pnt(r(r(r(r(a.Plane()).Axis()).Direction())))
          : typ === S.GeomAbs_Cylinder ? pnt(r(r(r(r(a.Cylinder()).Axis()).Direction())))
          : typ === S.GeomAbs_Cone ? kegelAchse((u, v) => pnt(r(a.EvalD0(u, v))), a.FirstVParameter(), a.LastVParameter())?.richtung
          : undefined;
        if (!d) continue;
        const h = this.huelleVon(f);
        if (typ === S.GeomAbs_Plane) aus.ebenen.push({ n: d, ...h });
        else aus.achsen.push({ a: d, ...h });
      }
    } finally {
      gc();
    }
    return aus;
  }
  private gefahrZonen(alle: Eintrag[]): { min: Vec3; max: Vec3 }[] {
    const richtungen = alle.map((e) => {
      let da = this.flaechenAchsen.get(e);
      if (!da) this.flaechenAchsen.set(e, (da = this.achsenLesen(e)));
      return da;
    });
    const grenze = Math.sin(1e-3);
    const zonen: { min: Vec3; max: Vec3 }[] = [];
    for (let i = 0; i < alle.length; i++)
      for (let j = 0; j < alle.length; j++) {
        if (i === j) continue;
        for (const z of richtungen[j].achsen)
          for (const e of richtungen[i].ebenen) {
            const c = Math.abs(skalar(e.n, z.a));
            if (!(c > 1e-10 && c <= grenze)) continue;
            const min = [0, 1, 2].map((k) => Math.max(e.min[k], z.min[k])) as Vec3, max = [0, 1, 2].map((k) => Math.min(e.max[k], z.max[k])) as Vec3;
            if ([0, 1, 2].every((k) => min[k] <= max[k] + 1e-3)) zonen.push({ min, max });
          }
      }
    return zonen;
  }

  // Achsen-Hülle einer Form (leer: min > max)
  private huelleVon(s: TopoShape): { min: Vec3; max: Vec3 } {
    const box = new this.oc.Bnd_Box();
    try {
      this.oc.BRepBndLib.Add(s, box, false);
      return box.IsVoid() ? { min: [0, 0, 0], max: [-1, -1, -1] } : { min: [box.GetXMin(), box.GetYMin(), box.GetZMin()], max: [box.GetXMax(), box.GetYMax(), box.GetZMax()] };
    } finally {
      loesen(box);
    }
  }

  // Punkte im Innern einer Fläche: n × n im Parameterbereich (`nur`: nur diese Rasterindizes i·n + j), nur solche, die
  // auf ihr liegen (Abstand zur Fläche über ihren eigenen Rechner; ohne Messergebnis: NichtMessbar). `normalen`: dazu je
  // Punkt die äußere Flächennormale (wie in mitteUndNormale, bei umgekehrter Fläche umgekehrt; im Pol [0, 0, 0])
  private flaechenPunkte(f: TopoShape, n = 4, nur?: number[], normalen?: Vec3[]): Vec3[] {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const flaeche = r(oc.TopoDS.Face(f));
      const b = oc.BRepTools.UVBounds(flaeche, 0, 0, 0, 0) as { UMin: number; UMax: number; VMin: number; VMax: number };
      const s = r(new oc.BRepAdaptor_Surface(flaeche, false));
      const q = r(new oc.gp_Pnt());
      const umgekehrt = flaeche.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      const seite = normalen ? { liste: normalen, p: r(new oc.gp_Pnt()), du: r(new oc.gp_Vec()), dv: r(new oc.gp_Vec()) } : undefined;
      const aus: Vec3[] = [];
      for (const g of nur ?? Array.from({ length: n * n }, (_, x) => x)) {
        const i = Math.floor(g / n), j = g % n;
        const u = b.UMin + ((i + 0.5) / n) * (b.UMax - b.UMin), v = b.VMin + ((j + 0.5) / n) * (b.VMax - b.VMin);
        s.D0(u, v, q);
        const p = pnt(q);
        if (this.abstandStreng(f, p).abstand > 1e-7) continue;
        aus.push(p);
        if (seite) {
          s.D1(u, v, seite.p, seite.du, seite.dv);
          const nn = kreuz([seite.du.X(), seite.du.Y(), seite.du.Z()], [seite.dv.X(), seite.dv.Y(), seite.dv.Z()]);
          seite.liste.push(norm(umgekehrt ? [-nn[0], -nn[1], -nn[2]] : nn));
        }
      }
      return aus;
    } finally {
      gc();
    }
  }
  // Flächeninneres für (a), (b), (d) und (e): je Fläche ein n × n-Raster, n = √(SPUR_INNEN / Zahl der Flächen), 2 … 12;
  // zusammen höchstens SPUR_INNEN Rasterpunkte, gleichmäßig über alle Flächen gewählt (vor dem Messen); `normalen` wie
  // bei flaechenPunkte
  private flaechenRaster(flaechen: TopoShape[], normalen?: Vec3[]): Vec3[] {
    const SPUR_INNEN = 300;
    if (!flaechen.length) return [];
    const n = Math.max(2, Math.min(12, Math.floor(Math.sqrt(SPUR_INNEN / flaechen.length))));
    const gesamt = flaechen.length * n * n, schritt = Math.max(1, gesamt / SPUR_INNEN);
    const wahl = new Map<number, number[]>();
    for (let i = 0; i * schritt < gesamt; i++) {
      const g = Math.floor(i * schritt), f = Math.floor(g / (n * n));
      const liste = wahl.get(f) ?? [];
      liste.push(g % (n * n));
      wahl.set(f, liste);
    }
    return [...wahl].flatMap(([f, nur]) => this.flaechenPunkte(flaechen[f], n, nur, normalen));
  }

  // Teilformen einer Form (gehören dem Aufrufer, r)
  private unterformen(s: TopoShape, typ: unknown, r: Aufraeumer): TopoShape[] {
    const aus: TopoShape[] = [];
    const ex = r(new this.oc.TopExp_Explorer(s, typ, this.oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
    for (; ex.More(); ex.Next()) aus.push(r(ex.Current()));
    return aus;
  }
  // Randpunkte für die Prüfung: Kantenpunkte (Enden und mindestens alle SPUR_SCHRITT = 1/100 der Hüllen-Diagonale,
  // 0,05 … 1 mm, je Kante höchstens SPUR_JE_KANTE) und die Mitte jeder Fläche, wenn sie auf ihr liegt; zusammen höchstens
  // SPUR_PUNKTE (gleichmäßig ausgedünnt), Ecken, Kantenmitten und Flächenmitten zuerst – Widersprüche fallen so früh auf.
  // Mit `zonen`: nur Punkte darin (Rand `rand`), dafür dicht – alle 0,1 mm, nur Kanten und Flächen, deren Hülle eine Zone
  // berührt, zusammen höchstens 100. `hoechstens` 1 ohne Zonen: nur der Anfang der ersten Kante.
  private randPunkteAus(kantenListe: TopoShape[], flaechenListe: TopoShape[], diagonale: number, zonen?: { min: Vec3; max: Vec3 }[], rand = 0, hoechstens?: number): Vec3[] {
    const SPUR_SCHRITT = zonen ? 0.1 : Math.min(1, Math.max(0.05, diagonale / 100)), SPUR_JE_KANTE = zonen ? 2000 : 32, SPUR_PUNKTE = hoechstens ?? (zonen ? 100 : 300);
    const imBereich = (h: { min: Vec3; max: Vec3 }) => !zonen || zonen.some((z) => [0, 1, 2].every((j) => h.min[j] <= z.max[j] + rand && z.min[j] <= h.max[j] + rand));
    const inZone = (p: Vec3) => imBereich({ min: p, max: p });
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const vorn: Vec3[] = [], rest: Vec3[] = [];
      for (const k of kantenListe) {
        const kante = r(oc.TopoDS.Edge(k));
        if (oc.BRep_Tool.Degenerated(kante) || (zonen && !imBereich(this.huelleVon(kante)))) continue;
        const c = r(new oc.BRepAdaptor_Curve(kante));
        const t0 = c.FirstParameter() as number, t1 = c.LastParameter() as number;
        const wert = (t: number): Vec3 => {
          const q = c.Value(t);
          const p = pnt(q);
          loesen(q);
          return p;
        };
        let laenge = 0, vor = wert(t0);
        for (let j = 1; j <= 8; j++) {
          const p = wert(t0 + ((t1 - t0) * j) / 8);
          laenge += Math.hypot(p[0] - vor[0], p[1] - vor[1], p[2] - vor[2]);
          vor = p;
        }
        if (hoechstens === 1 && !zonen) return [wert(t0)]; // ein einziger Randpunkt genügt
        const n = Math.min(SPUR_JE_KANTE, Math.max(2, Math.ceil(laenge / SPUR_SCHRITT)));
        vorn.push(wert(t0), wert((t0 + t1) / 2));
        for (let j = 1; j < n; j++) if (2 * j !== n) rest.push(wert(t0 + ((t1 - t0) * j) / n));
        rest.push(wert(t1));
      }
      for (const f of flaechenListe) {
        if (zonen && !imBereich(this.huelleVon(f))) continue;
        const gp = r(new oc.GProp_GProps());
        oc.BRepGProp.SurfaceProperties(f, gp, false, false);
        const sp = r(gp.CentreOfMass());
        const p: Vec3 = [sp.X(), sp.Y(), sp.Z()];
        if (inZone(p) && this.abstandStreng(f, p).abstand <= 1e-7) vorn.push(p);
      }
      // Ecken, Kantenmitten und Flächenmitten bleiben vollständig (bis zur Grenze), ausgedünnt wird nur der Rest – ein
      // Loch mitten in einer Wand zeigt nur ihre Flächenmitte (Volumenbilanz Fall 1412)
      const duenn = (liste: Vec3[], zahl: number) => (liste.length <= zahl ? liste : Array.from({ length: zahl }, (_, i) => liste[Math.floor((i * liste.length) / zahl)]));
      const zuerst = duenn(vorn.filter(inZone), SPUR_PUNKTE);
      return [...zuerst, ...duenn(rest.filter(inZone), SPUR_PUNKTE - zuerst.length)];
    } finally {
      gc();
    }
  }

  // `frisch`: neu prüfen, ohne das Gemerkte zu lesen oder zu setzen (info { frisch })
  private gueltig(e: Eintrag, frisch = false): boolean {
    if (!frisch && e.gueltig !== undefined) return e.gueltig;
    const a = new this.oc.BRepCheck_Analyzer(e.form.wrapped, true);
    const ok = a.IsValid() as boolean;
    analyseLeeren(this.oc, a);
    loesen(a);
    if (!frisch) e.gueltig = ok;
    return ok;
  }

  private pruefen(h: Handle) {
    if (!this.gueltig(this.eintrag(h))) {
      this.freigeben(h);
      throw fehler("geometrie_fehlgeschlagen", tr("Das Ergebnis ist kein gültiger Körper"));
    }
  }

  op_boolean({ art, ziel, werkzeuge }: Anfragen["boolean"]): Ergebnisse["boolean"] {
    if (werkzeuge.length === 0) throw fehler("ungueltige_eingabe", tr("Es fehlt mindestens ein Werkzeug-Körper"));
    const r = this.boolesch(art, this.eintrag(ziel), werkzeuge.map((w) => this.eintrag(w)));
    return { koerper: r.handle, historie: r.historie };
  }

  // Je Kante eines Eintrags: liegt sie auf einer Geraden? Einmal je Shape gerechnet. Was sich nicht bestimmen lässt
  // (entartete Kante), gilt als gekrümmt.
  private geradeKanten(e: Eintrag): boolean[] {
    const g = gemerkt(e);
    if (g.gerade) return g.gerade;
    const oc = this.oc;
    return (g.gerade = e.kante.unter.map((s) => {
      const kante = oc.TopoDS.Edge(s);
      let a: { GetType(): unknown; delete(): void } | undefined;
      try {
        a = new oc.BRepAdaptor_Curve(kante);
        return a!.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line;
      } catch (e) {
        if (istAbsturz(e)) throw e;
        return false;
      } finally {
        a?.delete();
        loesen(kante);
      }
    }));
  }

  op_hochziehen({ profil, hoehe, richtung, boolean }: Anfragen["hochziehen"]): Ergebnisse["hochziehen"] {
    const oc = this.oc;
    if (!Number.isFinite(hoehe) || Math.abs(hoehe) < 1e-6) throw fehler("ungueltige_eingabe", tr("Die Höhe darf nicht 0 sein"));
    const e = this.eintrag(profil);
    if (boolean) this.eintrag(boolean.ziel); // unbekanntes Ziel früh melden, bevor etwas entsteht
    const T = oc.TopAbs_ShapeEnum;
    const typ = e.form.wrapped.ShapeType();
    if (typ !== T.TopAbs_WIRE && typ !== T.TopAbs_FACE) throw fehler("ungueltige_eingabe", tr("Hochziehen braucht eine Fläche, Region oder geschlossene Kurve"));
    const [r, gc] = lokalGC();
    const zwischen: Handle[] = [];
    let gezogen: AnyShape | undefined;
    // MakePrism baut den Körper auf den Teilformen seines Profils auf (der Boden ist die Profilfläche selbst, der Deckel
    // dieselbe Fläche an anderem Ort) und hängt an jede gekrümmte Profilkante Kurven auf der neuen Mantelfläche. Das
    // Profil – ein veröffentlichtes, also unveränderliches Shape – wüchse mit jedem Aufruf, und mit ihm alles, was seine
    // Kanten teilt: gemessen an einer Kreis-Region nach 200 Aufrufen 407 → 68 967 Zeichen BREP-Text, ein danach aus ihr
    // gezogener Zylinder 69 541 statt 973. An geraden Kanten baut MakePrism nicht (die Wand ist eine Ebene).
    // Gezogen wird darum eine Kopie, die nur neu anlegt, was sich ändert: die gekrümmten Kanten und was sie trägt (Drähte,
    // Fläche); gerade Kanten und Ecken bleiben die des Profils. Ein Profil aus lauter geraden Kanten wird selbst gezogen.
    // Den Körper hält MakePrism für immer (kein Destruktor, kein neuer Lauf) – was die Kopie neu anlegt, bleibt also je
    // Aufruf mit ihm liegen, und nur das.
    const gerade = this.geradeKanten(e);
    const kopie = gerade.every(Boolean) ? undefined : kopieVon(oc, [e.form.wrapped], (s, art) => art === T.TopAbs_EDGE && gerade[e.kante.karte.FindIndex(s) - 1] === true);
    try {
      // Aus einer Kurve: die Fläche teilt sich die Kanten mit der Kurve bzw. ihrer Kopie, Quelle der Historie bleibt die
      // Kurve selbst (wie fwkern und op_drehen) – so behalten die Kanten ihre Tags, und die Fläche ist nur Zwischenstand
      // ohne eigenen Tag. Als eigenes Handle verbrauchte sie einen, den außen niemand kennt: am Ende des Tag-Bereichs
      // fehlte er dem Körper.
      const vorlage = kopie ? (cast(kopie.form(e.form.wrapped)) as AnyShape) : undefined;
      try {
        if (typ === T.TopAbs_WIRE) gezogen = makeFace((vorlage ?? e.form) as never) as AnyShape;
        else if (vorlage) gezogen = vorlage;
      } finally {
        if (vorlage !== gezogen) loesen(vorlage);
      }
      const f = (gezogen ?? e.form) as Face;
      const n = richtung ? norm(richtung) : norm(this.normale(f.wrapped));
      if (n.every((v) => v === 0)) throw fehler("ungueltige_eingabe", tr("Die Richtung darf nicht 0 sein"));
      const prisma = r(new oc.BRepPrimAPI_MakePrism(f.wrapped, r(new oc.gp_Vec(n[0] * hoehe, n[1] * hoehe, n[2] * hoehe)), false, true));
      if (!prisma.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Hochziehen ist fehlgeschlagen"));
      // Die Historie läuft über den Schatten des Profils: der Boden behält den Tag der Profilfläche, die Bodenkanten die
      // der Profilkanten, und die Mantelflächen stammen aus den Kanten des Profils.
      const koerper = this.mitHistorie(alsForm(prisma.Shape()), prisma, [kopie ? schattenVon(e, kopie) : e]);
      if (!boolean) return { koerper: koerper.handle, historie: koerper.historie };
      zwischen.push(koerper.handle);
      const b = this.boolesch(boolean.art, this.eintrag(boolean.ziel), [this.eintrag(koerper.handle)]);
      // Mantelflächen behalten ihre Herkunft (Profilkanten) über beide Schritte
      return { koerper: b.handle, historie: verketten(koerper.historie, b.historie) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      loesen(gezogen);
      kopie?.ende();
      gc();
    }
  }

  // Prüfreihenfolge, Grenzen und Meldungen wie fwkern (native/src/fwkern/geometry.cpp), damit beide Kerne
  // dieselben Profile ablehnen. BRepCheck auf dem Ergebnis nur, wenn die Achsprüfung unsicher blieb (selten, siehe
  // achsAbstand): jeder Analyzer auf einem Körper lässt im WASM-Heap ~275 KB zurück (Drehknopf-Vorschauen).
  // Loft durch Querschnitte (Zwilling: native/src/fwkern/loft.cpp, gleiche Prüfungen und Meldungen)
  async op_loft({ querschnitte, solid = true, ruled = false, glaetten = false }: Anfragen["loft"]): Promise<Ergebnisse["loft"]> {
    if (typeof solid !== "boolean" || typeof ruled !== "boolean" || typeof glaetten !== "boolean") throw fehler("ungueltige_eingabe", tr("solid, ruled und glaetten müssen true oder false sein."));
    let e;
    try {
      e = await loftOC(this.oc, querschnitte, { solid, ruled, glatt: glaetten });
    } catch (x) {
      throw fehler(x instanceof LoftFehler ? "ungueltige_eingabe" : "geometrie_fehlgeschlagen", x instanceof Error ? x.message : String(x));
    }
    if (!e.gueltig) {
      (e.shape as { delete(): void }).delete();
      throw fehler("geometrie_fehlgeschlagen", e.hinweise.join(" ") || tr("Der Loft ist ungültig."));
    }
    return { koerper: this.neu(alsForm(e.shape as never)), volumen: e.volumen, hinweise: e.hinweise };
  }

  op_drehen({ profil, achse, winkel = 360, start = 0 }: Anfragen["drehen"]): Ergebnisse["drehen"] {
    const oc = this.oc;
    if (!Number.isFinite(winkel) || !Number.isFinite(start) || winkel < DREHEN_MIN_WINKEL || winkel > 360 + 1e-9)
      throw fehler("ungueltige_eingabe", tr("Der Drehwinkel muss zwischen 0,001° und 360° liegen."));
    const voll = Math.abs(winkel - 360) <= 1e-9;
    if (!achse || !istVec3(achse.punkt) || !istVec3(achse.richtung)) throw fehler("ungueltige_eingabe", tr("Die Drehachse braucht Punkt und Richtung aus je drei endlichen Zahlen."));
    if (Math.hypot(...achse.richtung) < 1e-10) throw fehler("ungueltige_eingabe", tr("Die Richtung darf kein Nullvektor sein."));
    const a = achse.punkt, d = norm(achse.richtung);
    const e = this.eintrag(profil);
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = lokalGC();
    try {
      // Fläche bauen, die die Original-Kanten teilt: so findet die Historie die Kanten-Tags der Kurve. Quelle der
      // Historie bleibt der Eintrag selbst – ein Zwischen-Handle für die Fläche brächte nur einen Tag, den außen
      // niemand kennt (fwkern macht es ebenso).
      const typ = e.form.wrapped.ShapeType();
      let flaeche: TopoShape;
      if (typ === T.TopAbs_FACE) flaeche = r(oc.TopoDS.Face(e.form.wrapped));
      else if ((typ === T.TopAbs_WIRE || typ === T.TopAbs_EDGE) && oc.BRep_Tool.IsClosed(e.form.wrapped)) {
        const draht = typ === T.TopAbs_WIRE ? r(oc.TopoDS.Wire(e.form.wrapped)) : r(r(new oc.BRepBuilderAPI_MakeWire(r(oc.TopoDS.Edge(e.form.wrapped)))).Wire());
        const bau = r(new oc.BRepBuilderAPI_MakeFace(draht, true));
        if (!bau.IsDone()) throw fehler("ungueltige_eingabe", tr("Die Kurve liegt nicht in einer Ebene."));
        flaeche = r(bau.Face());
      } else throw fehler("ungueltige_eingabe", tr("Drehen braucht eine Fläche, Region oder geschlossene ebene Kurve."));

      const ad = r(new oc.BRepAdaptor_Surface(flaeche, true));
      if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) throw fehler("ungueltige_eingabe", tr("Das Profil muss eben sein."));
      const ebene = r(ad.Plane());
      const n = pnt(r(r(ebene.Axis()).Direction())), o = pnt(r(ebene.Location()));
      if (Math.abs(skalar(n, d)) > 1e-7 || Math.abs(skalar(n, [a[0] - o[0], a[1] - o[1], a[2] - o[2]])) > DREHEN_TOLERANZ)
        throw fehler("ungueltige_eingabe", tr("Die Drehachse muss in der Ebene des Profils liegen."));
      // s = Abstand von der Achse innerhalb der Ebene (mit Vorzeichen). Bis DREHEN_ACHSE gilt ein Punkt als auf der
      // Achse – ab da baut MakeRevol einen echten Abstand (Haarbohrung) bzw. einen sich selbst schneidenden Körper.
      const u = norm(kreuz(d, n));
      const bereiche = e.kante.unter.map((k) => this.achsAbstand(k, a, u, d));
      const smin = bereiche.reduce((m, b) => Math.min(m, b.min), Infinity), smax = bereiche.reduce((m, b) => Math.max(m, b.max), -Infinity);
      const achsSchnitt = () => fehler("ungueltige_eingabe", tr("Das Profil schneidet die Drehachse."), { min: smin, max: smax });
      if (smin < -DREHEN_ACHSE && smax > DREHEN_ACHSE) throw achsSchnitt();
      if (!this.profilGueltig(e, flaeche, bereiche)) throw fehler("ungueltige_eingabe", tr("Das Profil überschneidet sich selbst oder ist keine gültige Fläche."));
      const unsicher = bereiche.some((b) => b.unsicher);

      // Gedreht wird eine Kopie des Profils, schon in Startlage. MakeRevol hängt sonst an jede gemeinsame Profilkante
      // neue PCurves: das Profil – ein veröffentlichtes, also unveränderliches Shape – wüchse mit jedem Aufruf, und
      // Vorschauen würden immer langsamer (gemessen: 90°-Drehung 6 → 370 ms nach 150 Aufrufen). Die Historie läuft
      // über die Kopie zurück auf die Teilformen des Eintrags.
      const ax = r(new oc.gp_Ax1(r(new oc.gp_Pnt(...a)), r(new oc.gp_Dir(...d))));
      const lage = r(new oc.gp_Trsf());
      const rest = start % 360; // wie fmod in fwkern
      if (rest !== 0) lage.SetRotation(ax, (rest * Math.PI) / 180);
      const kopie = r(new oc.BRepBuilderAPI_Transform(flaeche, lage, true, false));
      // Unsichere Achsprüfung: ein Fehlschlag, eine OpenCascade-Ausnahme oder ein ungültiger Körper heißt dann, dass
      // das Profil die Achse doch schneidet (fwkern ebenso)
      let dreh: TopoShape, roh: TopoShape;
      try {
        dreh = r(new oc.BRepPrimAPI_MakeRevol(r(kopie.Shape()), ax, voll ? 2 * Math.PI : (winkel * Math.PI) / 180, false));
        if (!dreh.IsDone()) throw unsicher ? achsSchnitt() : fehler("geometrie_fehlgeschlagen", tr("Das Drehen ist fehlgeschlagen."));
        roh = r(dreh.Shape());
        if (unsicher) {
          const pruef = r(new oc.BRepCheck_Analyzer(roh, true)), ok = pruef.IsValid() as boolean;
          analyseLeeren(oc, pruef);
          if (!ok) throw achsSchnitt();
        }
      } catch (x) {
        if (unsicher && !(x instanceof KernFehler)) throw achsSchnitt();
        throw x;
      }
      const form = cast(roh);
      // Bild jeder Teilform des Eintrags in der Kopie (mitHistorie fragt mit genau diesen Objekten)
      const bilder = new Map<TopoShape, TopoShape>();
      for (const s of [...e.flaeche.unter, ...e.kante.unter]) {
        const [b, ...weitere] = listeZuArray(oc, kopie.Modified(s));
        for (const w of weitere) loesen(w);
        if (b) bilder.set(s, b);
      }
      const nachtrag = new Map<TopoShape, TopoShape>();
      try {
        if (voll) this.drehNachtrag(dreh, form.wrapped, e, bilder, bereiche, a, d, nachtrag);
        const leer = () => new oc.NCollection_List_TopoDS_Shape();
        const historie: Historie = {
          // Unverändert übernommene Teilformen (Profilkanten an der Startfläche) meldet MakeRevol nicht: hier als
          // „geändert in ihr Bild“, damit der Tag mitkommt
          Modified: (s) => {
            const b = bilder.get(s);
            if (!b) return leer();
            const liste = dreh.Modified(b);
            if (liste.Size() > 0 || dreh.IsDeleted(b)) return liste;
            loesen(liste);
            return arrayZuListe(oc, [b]);
          },
          Generated: (s) => {
            const b = bilder.get(s);
            if (!b) return leer();
            const liste = dreh.Generated(b);
            const extra = liste.Size() === 0 ? nachtrag.get(s) : undefined;
            if (!extra) return liste;
            loesen(liste);
            return arrayZuListe(oc, [extra]);
          },
        };
        const erg = this.mitHistorie(form, historie, [e]);
        if (unsicher) this.eintrag(erg.handle).gueltig = true; // eben geprüft – info spart den zweiten Analyzer
        return { koerper: erg.handle, historie: erg.historie };
      } finally {
        for (const f of nachtrag.values()) loesen(f);
        for (const b of bilder.values()) loesen(b);
      }
    } finally {
      gc();
    }
  }

  // Selbstüberschneidung vor MakeRevol prüfen – sonst baut WASM aus einer Schleife einen ungültigen Körper, fwkern
  // meldet geometrie_fehlgeschlagen, und bei 360° entsteht in beiden ein „gültiger“ Körper mit Volumen 0.
  // Ein einzelner Draht nur aus Strecken wird direkt in der Ebene geprüft (ohne OCCT, kein Heap), eine einzelne
  // Kreis- oder Ellipsenkante kann sich nicht schneiden; alles andere prüft BRepCheck auf der einen Profilfläche
  // (~14 KB WASM-Heap je Aufruf), gemerkt am Eintrag – Profile sind unveränderlich. (wie fwkern)
  private profilGueltig(e: Eintrag, flaeche: TopoShape, bereiche: AchsBereich[]): boolean {
    const strecken = bereiche.map((b) => b.strecke);
    if (strecken.every((s) => s !== undefined) && drahtZahl(this.oc, flaeche) === 1) return !streckenUeberschneiden(strecken as Strecke[]);
    if (bereiche.length === 1 && bereiche[0].kegelschnitt) return true;
    if (e.form.wrapped.ShapeType() === this.oc.TopAbs_ShapeEnum.TopAbs_FACE) return this.gueltig(e);
    if (e.profilGueltig === undefined) {
      const pruef = new this.oc.BRepCheck_Analyzer(flaeche, true);
      e.profilGueltig = pruef.IsValid() as boolean;
      analyseLeeren(this.oc, pruef);
      loesen(pruef);
    }
    return e.profilGueltig;
  }

  // s = (P − a)·u längs einer Kante (Abstand von der Achse in der Profilebene): kleinster und größter Wert.
  // Exakt: Strecken über ihre Enden, Kreise und Ellipsen zusätzlich über ihre Extremstellen. B-Spline und Bézier:
  // Stützstellen je Knotenintervall (2·Grad + 2, zusammen mindestens 64); reichen die Pole (die Kurve liegt in ihrer
  // konvexen Hülle) über die Achse, ohne dass eine Stützstelle es tut, werden die Extremstellen nachgeschärft – bleibt
  // die Kurve dann diesseits, ist die Kante „unsicher“. Andere Kurven: 64 Stützstellen, nachgeschärft und unsicher,
  // sobald sie der Achse näher als DREH_NAEHE kommen. Gleiche Stützstellen und Schritte wie fwkern.
  private achsAbstand(kante: TopoShape, a: Vec3, u: Vec3, d: Vec3): AchsBereich {
    const oc = this.oc;
    const C = oc.GeomAbs_CurveType;
    const [r, gc] = lokalGC();
    try {
      const c = r(new oc.BRepAdaptor_Curve(r(oc.TopoDS.Edge(kante))));
      const t0 = c.FirstParameter() as number, t1 = c.LastParameter() as number;
      const rel = (p: Vec3): Vec3 => [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const punkt = (t: number): Vec3 => {
        const q = c.Value(t);
        const p = pnt(q);
        loesen(q); // bis zu ~1700 Auswertungen je Kante: nicht erst am Ende freigeben
        return p;
      };
      const wert = (t: number) => skalar(rel(punkt(t)), u);
      const typ = c.GetType();
      if (typ === C.GeomAbs_Line) {
        const p0 = rel(punkt(t0)), p1 = rel(punkt(t1));
        const s0 = skalar(p0, u), s1 = skalar(p1, u);
        return { min: Math.min(s0, s1), max: Math.max(s0, s1), unsicher: false, strecke: [s0, skalar(p0, d), s1, skalar(p1, d)] };
      }
      if (typ === C.GeomAbs_Circle || typ === C.GeomAbs_Ellipse) {
        // P(t) = O + A·cos t·X + B·sin t·Y → Extremstellen von s bei atan2(B·(Y·u), A·(X·u)) und + π
        const kreis = typ === C.GeomAbs_Circle;
        const k = r(kreis ? c.Circle() : c.Ellipse());
        const [A, B] = kreis ? [1, 1] : [k.MajorRadius() as number, k.MinorRadius() as number];
        const x = pnt(r(r(k.XAxis()).Direction())), y = pnt(r(r(k.YAxis()).Direction()));
        const stern = Math.atan2(B * skalar(y, u), A * skalar(x, u));
        const ts = [t0, t1];
        for (const t of [stern, stern + Math.PI]) {
          const tn = t0 + ((((t - t0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
          if (tn <= t1) ts.push(tn);
        }
        const werte = ts.map(wert);
        return { min: Math.min(...werte), max: Math.max(...werte), unsicher: false, kegelschnitt: true };
      }
      // Pole begrenzen B-Spline und Bézier (konvexe Hülle; rational mit positiven Gewichten ebenso)
      let huelle: [number, number] | undefined;
      let grenzen = [t0, t1];
      let jeIntervall = 64;
      if (typ === C.GeomAbs_BSplineCurve || typ === C.GeomAbs_BezierCurve) {
        const kurve = r(typ === C.GeomAbs_BSplineCurve ? c.BSpline() : c.Bezier()); // mit der Lage der Kante
        let lo = Infinity, hi = -Infinity;
        for (let i = 1; i <= kurve.NbPoles(); i++) {
          const q = kurve.Pole(i);
          const s = skalar(rel(pnt(q)), u);
          loesen(q);
          lo = Math.min(lo, s);
          hi = Math.max(hi, s);
        }
        huelle = [lo, hi];
        if (typ === C.GeomAbs_BSplineCurve) {
          const innen: number[] = [];
          for (let i = 1; i <= kurve.NbKnots(); i++) {
            const k = kurve.Knot(i) as number;
            if (k > t0 && k < t1) innen.push(k);
          }
          grenzen = [t0, ...innen, t1];
        }
        jeIntervall = Math.max(2 * kurve.Degree() + 2, Math.ceil(64 / (grenzen.length - 1)));
      }
      const ts: number[] = [];
      for (let i = 0; i + 1 < grenzen.length; i++) {
        const lo = grenzen[i], hi = grenzen[i + 1];
        ts.push(lo);
        for (let k = 1; k <= jeIntervall; k++) ts.push(lo + ((hi - lo) * k) / (jeIntervall + 1));
      }
      ts.push(t1);
      const ss = ts.map(wert);
      let min = Infinity, max = -Infinity;
      for (const s of ss) {
        min = Math.min(min, s); // nicht Math.min(...ss): bei ~10⁵ Stützstellen (große Splines) läuft der Stapel über
        max = Math.max(max, s);
      }
      // Nachschärfen: Goldener Schnitt (feste 48 Schritte) zwischen den Nachbarn der 16 kleinsten lokalen Extremstellen
      // von vz·s. Lokal heißt: kein Nachbar ist kleiner (Plateaus zählen mit).
      const schaerfen = (vz: number): number => {
        const kandidaten: number[] = [];
        for (let i = 0; i < ts.length; i++)
          if (!(i > 0 && vz * ss[i - 1] < vz * ss[i]) && !(i + 1 < ts.length && vz * ss[i + 1] < vz * ss[i])) kandidaten.push(i);
        kandidaten.sort((x, y) => vz * ss[x] - vz * ss[y] || x - y);
        const g = (Math.sqrt(5) - 1) / 2;
        let beste = Infinity;
        for (const i of kandidaten.slice(0, 16)) {
          let lo = ts[Math.max(0, i - 1)], hi = ts[Math.min(ts.length - 1, i + 1)];
          let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
          let f1 = vz * wert(x1), f2 = vz * wert(x2);
          for (let schritt = 0; schritt < 48; schritt++) {
            if (f1 <= f2) {
              hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = vz * wert(x1);
            } else {
              lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = vz * wert(x2);
            }
          }
          beste = Math.min(beste, f1, f2);
        }
        return vz * beste;
      };
      const offenUnten = () => (huelle ? huelle[0] < -DREHEN_ACHSE : min < DREH_NAEHE) && min >= -DREHEN_ACHSE;
      const offenOben = () => (huelle ? huelle[1] > DREHEN_ACHSE : max > -DREH_NAEHE) && max <= DREHEN_ACHSE;
      if (offenUnten()) min = Math.min(min, schaerfen(1));
      if (offenOben()) max = Math.max(max, schaerfen(-1));
      return { min, max, unsicher: offenUnten() || offenOben() };
    } finally {
      gc();
    }
  }

  // Voller Umlauf: OpenCascade entfernt die Naht aus ebenen Ringflächen und meldet für deren Profilkante weder
  // Generated noch Modified (IsDeleted = true; so auch fwkern/OCCT 7.9.3). Zugeordnet wird geometrisch ohne
  // Abstandsrechnung (BRepExtrema kostete ~15 KB WASM-Heap je Umlauf): gesucht ist die freie ebene Fläche senkrecht
  // zur Achse, in der der Kantenmittelpunkt M liegt und deren Ecken M radial einschließen (kleinster bis größter
  // Achsabstand; nur ein Achsabstand = Scheibe ab 0). Füllt `aus` mit Original-Kante → Fläche (eigene Hüllen, der
  // Aufrufer gibt sie frei); Kanten auf der Achse überstreichen nichts. (wie fwkern)
  private drehNachtrag(dreh: TopoShape, form: TopoShape, e: Eintrag, bilder: Map<TopoShape, TopoShape>, bereiche: AchsBereich[], a: Vec3, d: Vec3, aus: Map<TopoShape, TopoShape>) {
    const oc = this.oc;
    const { karte, unter } = karteBauen(oc, form, "flaeche");
    const [r, gc] = lokalGC();
    // Höhe längs der Achse und Achsabstand eines Punkts
    const lage = (p: Vec3): [number, number] => {
      const v: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const h = skalar(v, d);
      return [h, Math.hypot(v[0] - h * d[0], v[1] - h * d[1], v[2] - h * d[2])];
    };
    try {
      const belegt = new Set<number>();
      const offen: number[] = [];
      e.kante.unter.forEach((k, j) => {
        const b = bilder.get(k);
        const erzeugt = b ? listeZuArray(oc, dreh.Generated(b)) : [];
        for (const g of erzeugt) belegt.add(karte.FindIndex(g));
        for (const g of erzeugt) loesen(g);
        if (b && erzeugt.length === 0 && Math.max(Math.abs(bereiche[j].min), Math.abs(bereiche[j].max)) > DREHEN_ACHSE) offen.push(j);
      });
      if (offen.length === 0) return;
      // Kandidaten einmal vermessen: freie ebene Flächen senkrecht zur Achse → Höhe und radialer Bereich
      const ringe: { i: number; m: Vec3; n: Vec3; rmin: number; rmax: number }[] = [];
      unter.forEach((f, i) => {
        if (belegt.has(i + 1)) return;
        const ad = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(f)), true));
        if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return;
        const ebene = r(ad.Plane());
        const n = pnt(r(r(ebene.Axis()).Direction()));
        if (Math.abs(Math.abs(skalar(n, d)) - 1) > 1e-9) return;
        let rmin = Infinity, rmax = -Infinity;
        const ex = r(new oc.TopExp_Explorer(f, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        for (; ex.More(); ex.Next()) {
          const radius = lage(pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(r(ex.Value())))))))[1];
          rmin = Math.min(rmin, radius);
          rmax = Math.max(rmax, radius);
        }
        if (!(rmax >= rmin)) return;
        if (rmax - rmin <= DREHEN_TOLERANZ) rmin = 0;
        ringe.push({ i, m: pnt(r(ebene.Location())), n, rmin, rmax });
      });
      for (const j of offen) {
        const c = r(new oc.BRepAdaptor_Curve(r(oc.TopoDS.Edge(bilder.get(e.kante.unter[j])))));
        const m = pnt(r(c.Value((c.FirstParameter() + c.LastParameter()) / 2)));
        const radius = lage(m)[1];
        const ring = ringe.find((g) =>
          !belegt.has(g.i + 1) &&
          Math.abs(skalar(g.n, [m[0] - g.m[0], m[1] - g.m[1], m[2] - g.m[2]])) <= DREHEN_TOLERANZ &&
          radius >= g.rmin - DREHEN_TOLERANZ && radius <= g.rmax + DREHEN_TOLERANZ);
        if (!ring) continue;
        belegt.add(ring.i + 1);
        aus.set(e.kante.unter[j], unter[ring.i]);
      }
    } finally {
      gc();
      const behalten = new Set(aus.values());
      for (const f of unter) if (!behalten.has(f)) loesen(f);
      loesen(karte);
    }
  }

  private kantenOperation(
    art: "rundung" | "fase",
    koerper: Handle,
    kanten: Tag[],
    mass: number,
    opt: { radius2?: number; breite2?: number; winkel?: number; flaeche?: Tag } = {},
  ) {
    const oc = this.oc;
    if (!Number.isFinite(mass) || !(mass > 0)) throw fehler("ungueltige_eingabe", art === "rundung" ? tr("Der Radius muss größer als 0 sein") : tr("Die Breite muss größer als 0 sein"));
    if (kanten.length === 0) throw fehler("ungueltige_eingabe", tr("Es ist keine Kante gewählt"));
    const hatR2 = art === "rundung" && opt.radius2 !== undefined;
    if (hatR2 && (!Number.isFinite(opt.radius2!) || !(opt.radius2! > 0)))
      throw fehler("ungueltige_eingabe", tr("Der Endradius muss größer als 0 sein"));
    const variabel = hatR2 && Math.abs(opt.radius2! - mass) > 1e-12;
    const hatB2 = art === "fase" && opt.breite2 !== undefined;
    const hatWinkel = art === "fase" && opt.winkel !== undefined;
    if (hatB2 && hatWinkel) throw fehler("ungueltige_eingabe", tr("Entweder zweite Breite oder Winkel angeben, nicht beides"));
    if (hatB2 && (!Number.isFinite(opt.breite2!) || !(opt.breite2! > 0)))
      throw fehler("ungueltige_eingabe", tr("Die zweite Breite muss größer als 0 sein"));
    if (hatWinkel && (!Number.isFinite(opt.winkel!) || !(opt.winkel! > 0 && opt.winkel! < 90)))
      throw fehler("ungueltige_eingabe", tr("Der Fasenwinkel muss zwischen 0° und 90° liegen"));
    const e = this.eintrag(koerper);
    const kantenFormen: TopoShape[] = [];
    const gesehen = new Set<Tag>();
    for (const t of kanten) {
      if (gesehen.has(t)) continue;
      gesehen.add(t);
      const { art: a, s } = this.teilform(e, t);
      if (a !== "kante") throw fehler("ungueltige_eingabe", tr`Tag ${t} ist keine Kante`, { tag: t });
      kantenFormen.push(s);
    }
    const hatFlaeche = art === "fase" && opt.flaeche !== undefined;
    if (hatFlaeche) {
      const { art: a } = this.teilform(e, opt.flaeche!);
      if (a !== "flaeche") throw fehler("ungueltige_eingabe", tr("Der Bezugs-Tag ist keine Fläche"), { tag: opt.flaeche });
    }
    const asymFase = art === "fase" && (hatWinkel || (hatB2 && (Math.abs(opt.breite2! - mass) > 1e-12 || hatFlaeche)));
    const [r, gc] = lokalGC();
    const rest: unknown[] = [];
    try {
      const kantenFlaechen: TopoShape[] = [];
      if (asymFase) {
        const T = oc.TopAbs_ShapeEnum;
        for (const ks of kantenFormen) {
          let bestTag = -1;
          let bestFace: TopoShape | null = null;
          for (let i = 0; i < e.flaeche.unter.length; i++) {
            const fs = e.flaeche.unter[i];
            const ex = r(new oc.TopExp_Explorer(fs, T.TopAbs_EDGE, T.TopAbs_SHAPE));
            let grenzt = false;
            for (; ex.More(); ex.Next()) {
              const cur = r(ex.Current());
              if (cur.IsSame(ks)) {
                grenzt = true;
                break;
              }
            }
            if (!grenzt) continue;
            const fTag = e.flaeche.tags[i];
            if (hatFlaeche) {
              if (fTag === opt.flaeche) {
                bestFace = fs;
                bestTag = fTag;
                break;
              }
            } else if (bestFace === null || fTag < bestTag) {
              bestTag = fTag;
              bestFace = fs;
            }
          }
          if (!bestFace)
            throw fehler("ungueltige_eingabe", hatFlaeche ? tr("Die Bezugsfläche grenzt nicht an jede gewählte Kante") : tr("Zu einer gewählten Kante wurde keine angrenzende Fläche gefunden"));
          kantenFlaechen.push(bestFace);
        }
      }
      // Gerechnet wird auf einer Kopie (Einheitsmatrix, mit Geometrie): OpenCascade schreibt beim Runden und Fasen in
      // Teilformen der Eingabe (Kurven auf der Fläche an einer Naht) – auch wenn das Ergebnis danach verworfen wird. Der
      // Ausgangskörper wäre sonst still verändert (gemessen: Volumen 465,8 → 331,7 nach einer abgelehnten Fase). Ohne
      // Geometriekopie (drittes Argument false) wäre es keine Kopie, nur eine Lage auf denselben Teilformen: OpenCascade
      // schriebe dann unter dieser Lage in den Ausgangskörper – für info unsichtbar, im BREP sichtbar (vertrag-test).
      const kopie = r(new oc.BRepBuilderAPI_Transform(e.form.wrapped, r(new oc.gp_Trsf()), true, false));
      const op = r(art === "rundung" ? new oc.BRepFilletAPI_MakeFillet(r(kopie.Shape())) : new oc.BRepFilletAPI_MakeChamfer(r(kopie.Shape())));
      rest.push(op);
      for (let i = 0; i < kantenFormen.length; i++) {
        const workEdge = r(oc.TopoDS.Edge(r(kopie.ModifiedShape(kantenFormen[i]))));
        if (art === "rundung") {
          if (variabel) op.Add(mass, opt.radius2!, workEdge);
          else op.Add(mass, workEdge);
        } else if (asymFase) {
          const workFace = r(oc.TopoDS.Face(r(kopie.ModifiedShape(kantenFlaechen[i]))));
          if (hatWinkel) op.AddDA(mass, opt.winkel! * (Math.PI / 180), workEdge, workFace);
          else op.Add(mass, opt.breite2!, workEdge, workFace);
        } else {
          op.Add(mass, workEdge);
        }
      }
      op.Build(r(new oc.Message_ProgressRange()));
      if (!op.IsDone()) throw fehler("geometrie_fehlgeschlagen", art === "rundung" ? tr("Die Rundung passt nicht – Radius kleiner wählen") : tr("Die Fase passt nicht – Breite kleiner wählen"), { mass });
      // Die Historie führt jede Teilform der Eingabe über ihr Bild in der Kopie zum Ergebnis. Ohne Änderung gilt „geändert
      // in ihr Bild“: steht das Bild im Ergebnis, behält es den Tag, sonst ist die Teilform gelöscht (IsDeleted fragt
      // mitHistorie bewusst nicht – der WASM-Bau meldet auch Unberührtes als gelöscht)
      const erg = this.mitHistorie(alsForm(op.Shape()), this.ueberKopie(op, (s) => kopie.ModifiedShape(s)), [e]);
      this.pruefen(erg.handle);
      return { koerper: erg.handle, historie: erg.historie };
    } finally {
      for (const x of [...rest]) (x as { Reset?(): void }).Reset?.();
      gc();
    }
  }

  op_rundung({ koerper, kanten, radius, radius2 }: Anfragen["rundung"]): Ergebnisse["rundung"] {
    return this.kantenOperation("rundung", koerper, kanten, radius, { radius2 });
  }

  op_fase({ koerper, kanten, breite, breite2, winkel, flaeche }: Anfragen["fase"]): Ergebnisse["fase"] {
    return this.kantenOperation("fase", koerper, kanten, breite, { breite2, winkel, flaeche });
  }

  // ── Flächen versetzen (eben) ──────────────────────────────────────────────────────────────────────────
  // Prüfreihenfolge, Grenzen und Meldungen wie fwkern (native/src/fwkern/geometry.cpp). Je Fläche ein Schritt: Prisma
  // der Fläche entlang ±n, vereinen bzw. abziehen (SimplifyResult vereint die koplanaren Stücke der Nachbarn). Die
  // Deckfläche des Prismas trägt den Tag der Fläche, ihre Kanten die Tags der Flächenkanten – so behalten Fläche und
  // Kanten ihre Tags; die übrigen Prisma-Tags sind Zwischenstand und fallen aus der Historie.
  op_flaechenVersetzen({ koerper, flaechen, abstand }: Anfragen["flaechenVersetzen"]): Ergebnisse["flaechenVersetzen"] {
    if (typeof abstand !== "number" || !Number.isFinite(abstand)) throw fehler("ungueltige_eingabe", tr("Der Abstand muss eine endliche Zahl sein"));
    if (Math.abs(abstand) < 1e-9) throw fehler("ungueltige_eingabe", tr("Der Abstand darf nicht 0 sein"));
    if (!Array.isArray(flaechen) || flaechen.length === 0) throw fehler("ungueltige_eingabe", tr("Es ist keine Fläche gewählt"));
    let aktuell = koerper;
    let historie: TagHistorie | null = null;
    const zwischen: Handle[] = [];
    try {
      for (const tag of [...new Set(flaechen)]) {
        const schritt = this.flaecheVersetzen(this.eintrag(aktuell), tag, abstand);
        if (aktuell !== koerper) zwischen.push(aktuell);
        aktuell = schritt.handle;
        historie = historie ? verketten(historie, schritt.historie) : schritt.historie;
      }
    } catch (e) {
      if (aktuell !== koerper) zwischen.push(aktuell);
      throw e;
    } finally {
      for (const h of zwischen) this.freigeben(h);
    }
    return { koerper: aktuell, historie: historie! };
  }

  private flaecheVersetzen(e: Eintrag, tag: Tag, abstand: number): { handle: Handle; historie: TagHistorie } {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const { art, s } = this.teilform(e, tag);
    if (art !== "flaeche") throw fehler("ungueltige_eingabe", tr`Tag ${tag} ist keine Fläche`, { tag });
    // eigene Hüllen (alsForm) hier und unten gleich bzw. am Ende wieder lösen (siehe infoRechnen)
    const f = alsForm(oc.TopoDS.Face(s)) as Face;
    let n: Vec3, o: Vec3;
    try {
      const typ = f.geomType;
      if (typ === "CYLINDRE") return this.zylinderVersetzen(e, s, f, tag, abstand);
      if (typ !== "PLANE") throw fehler("nicht_unterstuetzt", tr("Kegel, Kugel und Freiformflächen versetzen geht nur im Desktop-Kern"), { tag });
      n = norm(this.normale(s));
      o = tupel(f.center);
    } finally {
      loesen(f);
    }
    const [r, gc] = lokalGC();
    const zwischen: Handle[] = [];
    try {
      // Nachbarn: Flächen mit einer gemeinsamen Kante. Senkrecht = eben mit |n·n'| ≤ VERSATZ_SENKRECHT oder Zylinder
      // mit Achse ∥ n. Ihre Ausdehnung längs n (Ecken) begrenzt den Versatz: liegt ein Nachbar hinter der Fläche
      // (Wand eines Quaders), darf sie höchstens bis zu seinem Ende nach innen; liegt er davor (Wand einer Tasche über
      // ihrem Boden), höchstens bis zu seinem Ende nach außen.
      const eigeneKanten = new Set<number>();
      const kx = r(new oc.TopExp_Explorer(s, T.TopAbs_EDGE, T.TopAbs_SHAPE));
      for (; kx.More(); kx.Next()) eigeneKanten.add(e.kante.karte.FindIndex(kx.Current()));
      let grenzeInnen = Infinity, grenzeAussen = Infinity;
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const g = e.flaeche.unter[i];
        if (e.flaeche.tags[i] === tag) continue;
        let nachbar = false;
        const gx = r(new oc.TopExp_Explorer(g, T.TopAbs_EDGE, T.TopAbs_SHAPE));
        for (; gx.More() && !nachbar; gx.Next()) nachbar = eigeneKanten.has(e.kante.karte.FindIndex(gx.Current()));
        if (!nachbar) continue;
        const gf = r(alsForm(oc.TopoDS.Face(g))) as Face;
        let senkrecht = false;
        if (gf.geomType === "PLANE") senkrecht = Math.abs(skalar(norm(this.normale(g)), n)) <= VERSATZ_SENKRECHT;
        else if (gf.geomType === "CYLINDRE") {
          const a = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(g)), true));
          const achse = pnt(r(r(r(a.Cylinder()).Axis()).Direction()));
          senkrecht = Math.hypot(...kreuz(norm(achse), n)) <= VERSATZ_SENKRECHT;
        }
        if (!senkrecht) throw fehler("nicht_unterstuetzt", tr("Schräge oder runde Nachbarflächen gehen nur im Desktop-Kern"), { tag });
        let lo = Infinity, hi = -Infinity;
        const vx = r(new oc.TopExp_Explorer(g, T.TopAbs_VERTEX, T.TopAbs_SHAPE));
        for (; vx.More(); vx.Next()) {
          const d = skalar(pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(vx.Current()))))), n) - skalar(o, n);
          lo = Math.min(lo, d);
          hi = Math.max(hi, d);
        }
        if (hi <= VERSATZ_LAGE) grenzeInnen = Math.min(grenzeInnen, -lo);
        else if (lo >= -VERSATZ_LAGE) grenzeAussen = Math.min(grenzeAussen, hi);
      }
      const grenze = abstand < 0 ? grenzeInnen : grenzeAussen;
      if (Math.abs(abstand) >= grenze - VERSATZ_LAGE) throw versatzGrenze(abstand, grenze, tag);
      // Prisma zwischen Fläche und verschobener Fläche (Deckfläche). Gebaut von der Deckfläche zurück: so zeigen die
      // Mantelflächen wie die Nachbarn (eine Bohrung bleibt nach dem Vereinen ein Zylinder – vorwärts gebaut läge die
      // Achse umgekehrt, und SimplifyResult vereinte die beiden Stücke nicht)
      const verschiebung = r(new oc.gp_Trsf());
      verschiebung.SetTranslation(r(new oc.gp_Vec(n[0] * abstand, n[1] * abstand, n[2] * abstand)));
      const deckflaeche = r(new oc.BRepBuilderAPI_Transform(s, verschiebung, true, false)).Shape();
      const prisma = r(new oc.BRepPrimAPI_MakePrism(deckflaeche, r(new oc.gp_Vec(-n[0] * abstand, -n[1] * abstand, -n[2] * abstand)), false, true));
      if (!prisma.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Das Versatz-Prisma ist fehlgeschlagen"), { tag });
      const werkzeug = this.neu(alsForm(prisma.Shape()));
      zwischen.push(werkzeug);
      const w = this.eintrag(werkzeug);
      const zwischenTags = new Set<Tag>([...w.flaeche.tags, ...w.kante.tags]);
      const deck = w.flaeche.unter.findIndex((x) => {
        const xf = r(alsForm(oc.TopoDS.Face(x))) as Face;
        return xf.geomType === "PLANE" && Math.abs(Math.abs(skalar(norm(this.normale(x)), n)) - 1) <= 1e-9 && Math.abs(skalar(tupel(xf.center), n) - skalar(o, n) - abstand) <= 1e-6;
      });
      if (deck < 0) throw fehler("geometrie_fehlgeschlagen", tr("Das Versatz-Prisma hat keine Deckfläche"), { tag });
      w.flaeche.tags[deck] = tag;
      // Kanten der Deckfläche ↔ Kanten der Fläche über die Mitte (um n·abstand verschoben)
      const kantenMitte = (k: TopoShape): Vec3 => tupel(r(alsForm(oc.TopoDS.Edge(k)) as Edge).pointAt(0.5));
      const dx = r(new oc.TopExp_Explorer(w.flaeche.unter[deck], T.TopAbs_EDGE, T.TopAbs_SHAPE));
      const original = [...eigeneKanten].filter((i) => i > 0).map((i) => ({ tag: e.kante.tags[i - 1], m: kantenMitte(e.kante.unter[i - 1]) }));
      for (; dx.More(); dx.Next()) {
        const j = w.kante.karte.FindIndex(dx.Current());
        if (j <= 0) continue;
        const m = kantenMitte(dx.Current());
        const treffer = original.find((x) => Math.hypot(x.m[0] + n[0] * abstand - m[0], x.m[1] + n[1] * abstand - m[1], x.m[2] + n[2] * abstand - m[2]) <= 1e-6);
        if (treffer) w.kante.tags[j - 1] = treffer.tag;
      }
      for (const t of [tag, ...original.map((x) => x.tag)]) zwischenTags.delete(t);
      const erg = this.boolesch(abstand > 0 ? "vereinen" : "abziehen", e, [w]);
      // Die Fläche muss danach noch da sein (sonst wäre sie verschwunden, z. B. ein Taschenboden durch die Platte)
      if (!this.eintrag(erg.handle).flaeche.tags.includes(tag)) {
        this.freigeben(erg.handle);
        throw versatzGrenze(abstand, NaN, tag);
      }
      return { handle: erg.handle, historie: ohneZwischenTags(erg.historie, zwischenTags) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  // Runde Flächen: voller Zylinder (Bohrung, Bolzen), dessen Nachbarn lauter Planflächen ⟂ Achse an seinen
  // beiden Enden sind – Rohr zwischen altem und neuem Radius über [t_min, t_max], vereinen (+) bzw. abziehen (−). Die
  // Rohrwand auf dem neuen Radius trägt den Tag der Fläche, ihre Kreiskanten die Tags der alten Kreiskanten (wie
  // fwkern; dort gehen andere runde Flächen über BRepOffset_MakeOffset).
  private zylinderVersetzen(e: Eintrag, s: TopoShape, f: Face, tag: Tag, abstand: number): { handle: Handle; historie: TagHistorie } {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = lokalGC();
    const zwischen: Handle[] = [];
    try {
      const ad = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(s)), true));
      const zyl = r(ad.Cylinder());
      const ax = r(zyl.Axis());
      const a = norm(pnt(r(ax.Direction())));
      const c0 = pnt(r(ax.Location()));
      const R = zyl.Radius();
      const { uMin, uMax } = f.UVBounds;
      if (uMax - uMin < 2 * Math.PI - 1e-9) throw fehler("nicht_unterstuetzt", tr("Teilzylinder versetzen geht nur im Desktop-Kern"), { tag });
      const lageT = (p: Vec3) => skalar([p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]], a);
      const bohrung = this.zylinderBohrung(s, c0, a);
      const rNeu = bohrung ? R - abstand : R + abstand;
      let tMin = Infinity, tMax = -Infinity;
      const vx = r(new oc.TopExp_Explorer(s, T.TopAbs_VERTEX, T.TopAbs_SHAPE));
      for (; vx.More(); vx.Next()) {
        const t = lageT(pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(vx.Current()))))));
        tMin = Math.min(tMin, t);
        tMax = Math.max(tMax, t);
      }
      // Nachbarn: lauter Planflächen ⟂ Achse an einem der beiden Enden
      const eigeneKanten = new Set<number>();
      const kx = r(new oc.TopExp_Explorer(s, T.TopAbs_EDGE, T.TopAbs_SHAPE));
      for (; kx.More(); kx.Next()) eigeneKanten.add(e.kante.karte.FindIndex(kx.Current()));
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const g = e.flaeche.unter[i];
        if (e.flaeche.tags[i] === tag) continue;
        let nachbar = false;
        const gx = r(new oc.TopExp_Explorer(g, T.TopAbs_EDGE, T.TopAbs_SHAPE));
        for (; gx.More() && !nachbar; gx.Next()) nachbar = eigeneKanten.has(e.kante.karte.FindIndex(gx.Current()));
        if (!nachbar) continue;
        const gf = r(alsForm(oc.TopoDS.Face(g))) as Face;
        const t = gf.geomType === "PLANE" ? lageT(tupel(gf.center)) : NaN;
        const ok = gf.geomType === "PLANE" && Math.hypot(...kreuz(norm(this.normale(g)), a)) <= VERSATZ_SENKRECHT && (Math.abs(t - tMin) <= VERSATZ_LAGE || Math.abs(t - tMax) <= VERSATZ_LAGE);
        if (!ok) throw fehler("nicht_unterstuetzt", tr("Schräge oder runde Nachbarflächen gehen nur im Desktop-Kern"), { tag });
      }
      if (!(rNeu > VERSATZ_LAGE)) throw versatzGrenze(abstand, R, tag);
      // Rohr zwischen den Radien
      const basis: Vec3 = [c0[0] + a[0] * tMin, c0[1] + a[1] * tMin, c0[2] + a[2] * tMin];
      const ax2 = r(new oc.gp_Ax2(r(new oc.gp_Pnt(...basis)), r(new oc.gp_Dir(...a))));
      const aussen = this.neu(alsForm(r(new oc.BRepPrimAPI_MakeCylinder(ax2, Math.max(R, rNeu), tMax - tMin)).Solid()));
      zwischen.push(aussen);
      const innen = this.neu(alsForm(r(new oc.BRepPrimAPI_MakeCylinder(ax2, Math.min(R, rNeu), tMax - tMin)).Solid()));
      zwischen.push(innen);
      const rohr = this.boolesch("abziehen", this.eintrag(aussen), [this.eintrag(innen)]).handle;
      zwischen.push(rohr);
      const w = this.eintrag(rohr);
      const zwischenTags = new Set<Tag>([...w.flaeche.tags, ...w.kante.tags]);
      const wand = w.flaeche.unter.findIndex((x) => {
        const xf = r(alsForm(oc.TopoDS.Face(x))) as Face;
        if (xf.geomType !== "CYLINDRE") return false;
        const xa = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(x)), true));
        return Math.abs(r(xa.Cylinder()).Radius() - rNeu) <= 1e-7;
      });
      if (wand < 0) throw fehler("geometrie_fehlgeschlagen", tr("Das Versatz-Rohr hat keine Wand"), { tag });
      w.flaeche.tags[wand] = tag;
      zwischenTags.delete(tag);
      // Kanten der neuen Wand ↔ Kanten der alten: je Ende (t_min, t_max, sonst Naht) eins zu eins, sonst über die
      // radial auf den neuen Radius geschobene Mitte
      const kantenMitte = (k: TopoShape): Vec3 => tupel(r(alsForm(oc.TopoDS.Edge(k)) as Edge).pointAt(0.5));
      const stufe = (m: Vec3) => {
        const t = lageT(m);
        return Math.abs(t - tMin) <= 1e-6 ? "u" : Math.abs(t - tMax) <= 1e-6 ? "o" : "n";
      };
      const alt = [...eigeneKanten].filter((i) => i > 0).map((i) => {
        const m = kantenMitte(e.kante.unter[i - 1]);
        const t = lageT(m);
        const q: Vec3 = [c0[0] + a[0] * t, c0[1] + a[1] * t, c0[2] + a[2] * t];
        return { tag: e.kante.tags[i - 1], stufe: stufe(m), m: [q[0] + (m[0] - q[0]) * (rNeu / R), q[1] + (m[1] - q[1]) * (rNeu / R), q[2] + (m[2] - q[2]) * (rNeu / R)] as Vec3 };
      });
      const neuK: { j: number; stufe: string; m: Vec3 }[] = [];
      const dx = r(new oc.TopExp_Explorer(w.flaeche.unter[wand], T.TopAbs_EDGE, T.TopAbs_SHAPE));
      for (; dx.More(); dx.Next()) {
        const j = w.kante.karte.FindIndex(dx.Current());
        if (j > 0 && !neuK.some((x) => x.j === j)) neuK.push({ j, stufe: stufe(kantenMitte(dx.Current())), m: kantenMitte(dx.Current()) });
      }
      for (const k of neuK) {
        const gleich = alt.filter((x) => x.stufe === k.stufe);
        const treffer = gleich.length === 1 && neuK.filter((x) => x.stufe === k.stufe).length === 1 ? gleich[0] : gleich.find((x) => Math.hypot(x.m[0] - k.m[0], x.m[1] - k.m[1], x.m[2] - k.m[2]) <= 1e-6);
        if (!treffer) continue;
        w.kante.tags[k.j - 1] = treffer.tag;
        zwischenTags.delete(treffer.tag);
      }
      const erg = this.boolesch(abstand > 0 ? "vereinen" : "abziehen", e, [w]);
      if (!this.eintrag(erg.handle).flaeche.tags.includes(tag)) {
        this.freigeben(erg.handle);
        throw versatzGrenze(abstand, NaN, tag);
      }
      return { handle: erg.handle, historie: ohneZwischenTags(erg.historie, zwischenTags) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  // ── Schale ───────────────────────────────────────────────────────────────────────────────────────────
  op_schale({ koerper, offen, dicke, richtung }: Anfragen["schale"]): Ergebnisse["schale"] {
    const oc = this.oc;
    if (typeof dicke !== "number" || !Number.isFinite(dicke) || !(dicke > 0)) throw fehler("ungueltige_eingabe", tr("Die Wandstärke muss größer als 0 sein"));
    if (richtung !== "innen" && richtung !== "aussen") throw fehler("ungueltige_eingabe", tr("Richtung „innen“ oder „aussen“"));
    if (!Array.isArray(offen) || offen.length === 0) throw fehler("ungueltige_eingabe", tr("Für eine Schale mindestens eine Fläche öffnen"));
    const e = this.eintrag(koerper);
    if (richtung === "innen") {
      const box = e.form.boundingBox;
      const [min, max] = box.bounds as [Vec3, Vec3];
      loesen(box);
      schaleGrenze(min, max, dicke);
    }
    const [r, gc] = lokalGC();
    // Gerechnet wird auf einer Kopie: OpenCascade hängt beim Versetzen Kurven an Kanten des Körpers, ob die Schale
    // gelingt oder scheitert (gemessen: Quader mit einer Rundung r 1, Wand 0,5 angenommen und Wand 3 abgelehnt – beide
    // Male danach vier Kanten mit je einer Kurve auf einer Fläche mehr).
    const kopie = kopieVon(oc, [e.form.wrapped]);
    const op = r(new oc.BRepOffsetAPI_MakeThickSolid());
    try {
      const weg: TopoShape[] = [];
      for (const t of offen) {
        const { art, s } = this.teilform(e, t);
        if (art !== "flaeche") throw fehler("ungueltige_eingabe", tr`Tag ${t} ist keine Fläche`, { tag: t });
        weg.push(kopie.teil(s));
      }
      op.MakeThickSolidByJoin(
        kopie.form(e.form.wrapped),
        r(arrayZuListe(oc, weg)),
        richtung === "innen" ? -dicke : dicke,
        1e-6,
        oc.BRepOffset_Mode.BRepOffset_Skin,
        false,
        false,
        oc.GeomAbs_JoinType.GeomAbs_Intersection,
        false,
      );
      if (!op.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Die Schale ist fehlgeschlagen – Wand dünner wählen oder Rundungen größer als die Wand"), { dicke });
      const erg = this.mitHistorie(alsForm(op.Shape()), op, [schattenVon(e, kopie)]);
      const v = measureVolume(this.eintrag(erg.handle).form as never);
      if (!this.gueltig(this.eintrag(erg.handle)) || !(v > 1e-9)) {
        this.freigeben(erg.handle);
        throw fehler("ungueltige_eingabe", tr("Wand zu dick – das Ergebnis ist kein gültiger Körper"), { dicke });
      }
      return { koerper: erg.handle, historie: erg.historie };
    } finally {
      schaleAblegen(oc, op);
      kopie.ende();
      gc();
    }
  }

  // ── Teilen (Körper an Ebene in getrennte Volumenkörper schneiden) ────────────────────────────────────
  op_teilen({ koerper, ebene }: Anfragen["teilen"]): Ergebnisse["teilen"] {
    const oc = this.oc;
    if (!ebene || !istVec3(ebene.punkt) || !istVec3(ebene.normale))
      throw fehler("ungueltige_eingabe", tr("Die Schnittebene braucht Punkt und Normale aus je drei endlichen Zahlen."));
    if (Math.hypot(...ebene.normale) < 1e-10)
      throw fehler("ungueltige_eingabe", tr("Die Normale der Schnittebene darf kein Nullvektor sein."));
    const p0 = ebene.punkt;
    const n = norm(ebene.normale);
    const e = this.eintrag(koerper);
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    let teiler: TopoShape | undefined;
    try {
      const quelle = kopie.form(e.form.wrapped);
      // Prüfen, dass mindestens ein Volumenkörper vorhanden ist
      const exPruef = explorerHolen(oc, quelle, T.TopAbs_SOLID);
      const hatSolid = exPruef.More() as boolean;
      explorerZurueck(oc, exPruef);
      if (!hatSolid) throw fehler("ungueltige_eingabe", tr("Teilen braucht einen Volumenkörper."));

      const h = this.huelleVon(quelle);
      if (h.max[0] < h.min[0]) throw fehler("ungueltige_eingabe", tr("Teilen braucht einen Volumenkörper."));
      // Vorab-Schnelltest: schneidet die Ebene überhaupt den Hüllquader?
      let eckeMin = Infinity, eckeMax = -Infinity;
      for (let i = 0; i < 8; i++) {
        const vx = (i & 1 ? h.max[0] : h.min[0]) - p0[0];
        const vy = (i & 2 ? h.max[1] : h.min[1]) - p0[1];
        const vz = (i & 4 ? h.max[2] : h.min[2]) - p0[2];
        const d = vx * n[0] + vy * n[1] + vz * n[2];
        if (d < eckeMin) eckeMin = d;
        if (d > eckeMax) eckeMax = d;
      }
      if (eckeMax <= 1e-5 || eckeMin >= -1e-5)
        throw fehler("ungueltige_eingabe", tr("Die Schnittebene schneidet den Körper nicht in zwei Seiten."));

      const mitte: Vec3 = [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2];
      const diag = Math.hypot(h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]);
      const halb = Math.hypot(mitte[0] - p0[0], mitte[1] - p0[1], mitte[2] - p0[2]) + diag * 2 + 10;
      const pln = r(new oc.gp_Pln(r(new oc.gp_Pnt(...p0)), r(new oc.gp_Dir(...n))));
      const werkzeug = r(r(new oc.BRepBuilderAPI_MakeFace(pln, -halb, halb, -halb, halb)).Face());

      teiler = new oc.BRepAlgoAPI_Splitter();
      teiler.SetArguments(r(arrayZuListe(oc, [quelle])));
      teiler.SetTools(r(arrayZuListe(oc, [werkzeug])));
      teiler.SetNonDestructive(true);
      teiler.SetToFillHistory(true);
      teiler.SetFuzzyValue(1e-6);
      teiler.Build(r(new oc.Message_ProgressRange()));
      if (teiler.HasErrors()) throw fehler("geometrie_fehlgeschlagen", tr("Der Körper ließ sich an dieser Ebene nicht teilen."));
      const gesamt = r(teiler.Shape());

      interface TeilSolid {
        roh: TopoShape;
        seite: "unten" | "oben";
        schwerpunkt: Vec3;
      }
      const stuecke: TeilSolid[] = [];
      const props = r(new oc.GProp_GProps());
      const exS = explorerHolen(oc, gesamt, T.TopAbs_SOLID);
      try {
        for (; exS.More(); exS.Next()) {
          const s = r(oc.TopoDS.Solid(r(exS.Current())));
          oc.BRepGProp.VolumeProperties(s, props, false, false, false);
          if (!(props.Mass() > 1e-9)) continue;
          const sp = pnt(r(props.CentreOfMass()));
          let dMin = Infinity, dMax = -Infinity;
          const exV = explorerHolen(oc, s, T.TopAbs_VERTEX);
          try {
            for (; exV.More(); exV.Next()) {
              const v = r(oc.TopoDS.Vertex(r(exV.Current())));
              const p = pnt(r(oc.BRep_Tool.Pnt(v)));
              const d = (p[0] - p0[0]) * n[0] + (p[1] - p0[1]) * n[1] + (p[2] - p0[2]) * n[2];
              if (d < dMin) dMin = d;
              if (d > dMax) dMax = d;
            }
          } finally {
            explorerZurueck(oc, exV);
          }
          const spD = (sp[0] - p0[0]) * n[0] + (sp[1] - p0[1]) * n[1] + (sp[2] - p0[2]) * n[2];
          const seite: "unten" | "oben" = dMax > 1e-5 && dMin >= -1e-4 ? "oben" : dMin < -1e-5 && dMax <= 1e-4 ? "unten" : spD >= 0 ? "oben" : "unten";
          stuecke.push({ roh: s, seite, schwerpunkt: sp });
        }
      } finally {
        explorerZurueck(oc, exS);
      }
      if (!stuecke.some((x) => x.seite === "unten") || !stuecke.some((x) => x.seite === "oben"))
        throw fehler("ungueltige_eingabe", tr("Die Schnittebene schneidet den Körper nicht in zwei Seiten."));

      // Deterministische Sortierung: „unten“ vor „oben“, dann Schwerpunkt X, Y, Z aufsteigend
      stuecke.sort((a, b) => {
        if (a.seite !== b.seite) return a.seite === "unten" ? -1 : 1;
        for (let i = 0; i < 3; i++) {
          const d = a.schwerpunkt[i] - b.schwerpunkt[i];
          if (Math.abs(d) > 1e-5) return d;
        }
        return 0;
      });

      // Alle Teilstücke vorab mit BRepCheck prüfen und Karten für die Tag-Budgetprüfung bauen
      const kartenListe: { flaeche: { karte: IndexKarte; unter: TopoShape[] }; kante: { karte: IndexKarte; unter: TopoShape[] } }[] = [];
      let bedarf = 0;
      try {
        for (const st of stuecke) {
          const pruef = new oc.BRepCheck_Analyzer(st.roh, true);
          const ok = pruef.IsValid() as boolean;
          analyseLeeren(oc, pruef);
          loesen(pruef);
          if (!ok) throw fehler("geometrie_fehlgeschlagen", tr("Das Ergebnis ist kein gültiger Körper"));
          const kf = karteBauen(oc, st.roh, "flaeche");
          const kk = karteBauen(oc, st.roh, "kante");
          kartenListe.push({ flaeche: kf, kante: kk });
          bedarf += kf.unter.length + kk.unter.length;
        }
        if (this.naechsterTag + bedarf > TAG_GRENZE) throw fehler("geometrie_fehlgeschlagen", TAGS_AUFGEBRAUCHT);
      } catch (err) {
        for (const k of kartenListe) {
          loesen(k.flaeche.karte);
          loesen(k.kante.karte);
          for (const s of [...k.flaeche.unter, ...k.kante.unter]) loesen(s);
        }
        throw err;
      }

      // Disjunkte Tags über alle Teilstücke hinweg (ein gemeinsames `vergeben`-Set)
      const schatten = schattenVon(e, kopie);
      const vergeben = new Set<Tag>();
      const zaehlerH = this.naechsterHandle;
      const zaehlerT = this.naechsterTag;
      const neueHandles: Handle[] = [];
      const seiten: ("unten" | "oben")[] = [];
      const historien: TagHistorie[] = [];
      try {
        for (let i = 0; i < stuecke.length; i++) {
          const form = cast(stuecke[i].roh) as AnyShape;
          const erg = this.mitHistorie(form, teiler, [schatten], false, kartenListe[i], vergeben);
          this.eintrag(erg.handle).gueltig = true;
          neueHandles.push(erg.handle);
          seiten.push(stuecke[i].seite);
          historien.push(erg.historie);
        }
        return { koerper: neueHandles, seiten, historien };
      } catch (err) {
        for (const h of neueHandles) this.freigeben(h);
        this.naechsterHandle = zaehlerH;
        this.naechsterTag = zaehlerT;
        throw err;
      }
    } finally {
      if (teiler) {
        builderAblegen(oc, teiler);
        loesen(teiler);
      }
      kopie.ende();
      gc();
    }
  }

  // ── Sweep (Profil entlang eines Pfads austragen, BRepOffsetAPI_MakePipeShell) ────────────────────────
  // Rotationsminimierender Transport eines Vektors v von Tangente tVon nach tNach (Rodrigues, wie loft-oc.js)
  private transportiere(v: Vec3, tVon: Vec3, tNach: Vec3): Vec3 {
    const ax = kreuz(tVon, tNach), s = Math.hypot(...ax), c = skalar(tVon, tNach);
    if (s < 1e-12) return v;
    const k: Vec3 = [ax[0] / s, ax[1] / s, ax[2] / s];
    const kv = kreuz(k, v), d = skalar(k, v) * (1 - c);
    return [v[0] * c + kv[0] * s + k[0] * d, v[1] * c + kv[1] * s + k[1] * d, v[2] * c + kv[2] * s + k[2] * d];
  }

  // Krümmungs-Faltungsprüfung: lehnt Pfade ab, deren Krümmungsradius kleiner/gleich der Profilausdehnung nach innen ist
  // (κ·ΔP ≥ 1 − 1e-4 → Selbstüberschneidung, die BRepCheck_Analyzer bei BRepOffsetAPI_MakePipeShell nicht immer meldet).
  private sweepKruemmungPruefen(pfadDraht: TopoShape, profilDraht: TopoShape): void {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const C = oc.GeomAbs_CurveType;
    const [r, gc] = lokalGC();
    try {
      const profilPunkte: Vec3[] = [];
      const p = r(new oc.gp_Pnt()), d1 = r(new oc.gp_Vec()), d2 = r(new oc.gp_Vec());
      const exP = explorerHolen(oc, profilDraht, T.TopAbs_EDGE);
      try {
        for (; exP.More(); exP.Next()) {
          const kante = r(oc.TopoDS.Edge(r(exP.Current())));
          if (oc.BRep_Tool.Degenerated(kante)) continue;
          const ad = r(new oc.BRepAdaptor_Curve(kante));
          const u0 = ad.FirstParameter() as number, u1 = ad.LastParameter() as number;
          const schritte = ad.GetType() === C.GeomAbs_Line ? 4 : 32;
          for (let j = 0; j < schritte; j++) {
            ad.D0(u0 + ((u1 - u0) * j) / schritte, p);
            profilPunkte.push(pnt(p));
          }
        }
      } finally {
        explorerZurueck(oc, exP);
      }
      if (!profilPunkte.length) return;
      const cProf: Vec3 = [0, 0, 0];
      for (const q of profilPunkte) (cProf[0] += q[0]), (cProf[1] += q[1]), (cProf[2] += q[2]);
      cProf[0] /= profilPunkte.length;
      cProf[1] /= profilPunkte.length;
      cProf[2] /= profilPunkte.length;

      const proben: { pos: Vec3; tan: Vec3; kVec: Vec3; krumm: boolean }[] = [];
      let hatKrumm = false;
      const exW = explorerHolen(oc, pfadDraht, T.TopAbs_EDGE);
      try {
        for (; exW.More(); exW.Next()) {
          const roh = r(exW.Current());
          const kante = r(oc.TopoDS.Edge(roh));
          if (oc.BRep_Tool.Degenerated(kante)) continue;
          const um = roh.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
          const ad = r(new oc.BRepAdaptor_Curve(kante));
          const u0 = ad.FirstParameter() as number, u1 = ad.LastParameter() as number;
          const gerade = ad.GetType() === C.GeomAbs_Line;
          const n = gerade ? 1 : 16;
          for (let j = 0; j <= n; j++) {
            const frac = um > 0 ? j / n : 1 - j / n;
            ad.D2(u0 + (u1 - u0) * frac, p, d1, d2);
            const v1: Vec3 = [d1.X(), d1.Y(), d1.Z()];
            const l1 = Math.hypot(...v1);
            if (l1 < 1e-12) continue;
            const tan: Vec3 = [(um * v1[0]) / l1, (um * v1[1]) / l1, (um * v1[2]) / l1];
            const v2: Vec3 = [d2.X(), d2.Y(), d2.Z()];
            const dot2 = skalar(v2, tan);
            const invL2 = 1 / (l1 * l1);
            const kVec: Vec3 = [(v2[0] - dot2 * tan[0]) * invL2, (v2[1] - dot2 * tan[1]) * invL2, (v2[2] - dot2 * tan[2]) * invL2];
            const krumm = !gerade && Math.hypot(...kVec) > 1e-9;
            if (krumm) hatKrumm = true;
            proben.push({ pos: pnt(p), tan, kVec, krumm });
          }
        }
      } finally {
        explorerZurueck(oc, exW);
      }
      if (!hatKrumm || !proben.length) return;

      let ref = 0, bestD = Infinity;
      for (let i = 0; i < proben.length; i++) {
        const q = proben[i].pos;
        const d = Math.hypot(q[0] - cProf[0], q[1] - cProf[1], q[2] - cProf[2]);
        if (d < bestD) (bestD = d), (ref = i);
      }
      const cRef = proben[ref].pos;
      const basisOffsets = profilPunkte.map((q): Vec3 => [q[0] - cRef[0], q[1] - cRef[1], q[2] - cRef[2]]);
      const pruefeRichtung = (schritt: 1 | -1) => {
        let offsets = basisOffsets;
        let prevTan = proben[ref].tan;
        for (let i = ref; i >= 0 && i < proben.length; i += schritt) {
          const s = proben[i];
          if (i !== ref) {
            offsets = offsets.map((v) => this.transportiere(v, prevTan, s.tan));
            prevTan = s.tan;
          }
          if (!s.krumm) continue;
          for (const dP of offsets) {
            if (skalar(s.kVec, dP) >= 1 - 1e-4)
              throw fehler("geometrie_fehlgeschlagen", tr("Der Pfad ist für dieses Profil zu eng gekrümmt (Selbstüberschneidung)."));
          }
        }
      };
      pruefeRichtung(1);
      pruefeRichtung(-1);
    } finally {
      gc();
    }
  }

  op_sweep({ profil, pfad, pfadKurven, ecken = "eckig" }: Anfragen["sweep"]): Ergebnisse["sweep"] {
    const oc = this.oc;
    if (ecken !== "eckig" && ecken !== "rund")
      throw fehler("ungueltige_eingabe", tr("ecken muss „eckig“ oder „rund“ sein."));
    if (pfadKurven !== undefined && !Array.isArray(pfadKurven))
      throw fehler("ungueltige_eingabe", tr("pfadKurven muss eine Liste von Handles sein."));
    const eProfil = this.eintrag(profil);
    const ePfade = [this.eintrag(pfad), ...(pfadKurven ?? []).map((h) => this.eintrag(h))];
    const T = oc.TopAbs_ShapeEnum;
    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [eProfil.form.wrapped, ...ePfade.map((x) => x.form.wrapped)]);
    const zwischen: Handle[] = [];
    try {
      // 1. Pfad-Draht aus allen Pfad-Kanten zusammensetzen
      const kantenListe: TopoShape[] = [];
      for (const ep of ePfade) {
        const sf = kopie.form(ep.form.wrapped);
        const st = sf.ShapeType();
        if (st !== T.TopAbs_WIRE && st !== T.TopAbs_EDGE)
          throw fehler("ungueltige_eingabe", tr("Sweep braucht eine Kurve oder einen Linienzug als Pfad."));
        const ex = explorerHolen(oc, sf, T.TopAbs_EDGE);
        try {
          for (; ex.More(); ex.Next()) kantenListe.push(r(ex.Current()));
        } finally {
          explorerZurueck(oc, ex);
        }
      }
      if (!kantenListe.length) throw fehler("ungueltige_eingabe", tr("Der Pfad enthält keine Kurve."));
      const drahtBau = r(new oc.BRepBuilderAPI_MakeWire());
      drahtBau.Add(r(arrayZuListe(oc, kantenListe)));
      if (!drahtBau.IsDone())
        throw fehler("ungueltige_eingabe", tr("Der Pfad ist nicht zusammenhängend oder ungültig."));
      const pfadDraht = r(drahtBau.Wire());
      const pfadProps = r(new oc.GProp_GProps());
      oc.BRepGProp.LinearProperties(pfadDraht, pfadProps, true, false);
      const pfadPruef = new oc.BRepCheck_Analyzer(pfadDraht, true);
      const pfadOk = (pfadPruef.IsValid() as boolean) && pfadProps.Mass() > 1e-6;
      analyseLeeren(oc, pfadPruef);
      loesen(pfadPruef);
      if (!pfadOk) throw fehler("ungueltige_eingabe", tr("Der Pfad ist nicht zusammenhängend oder ungültig."));

      // 2. Profil-Fläche prüfen und Außen-/Innenringe extrahieren
      const pRoh = kopie.form(eProfil.form.wrapped);
      const pTyp = pRoh.ShapeType();
      let flaeche: TopoShape;
      if (pTyp === T.TopAbs_FACE) flaeche = r(oc.TopoDS.Face(pRoh));
      else if ((pTyp === T.TopAbs_WIRE || pTyp === T.TopAbs_EDGE) && oc.BRep_Tool.IsClosed(pRoh)) {
        const w = pTyp === T.TopAbs_WIRE ? r(oc.TopoDS.Wire(pRoh)) : r(r(new oc.BRepBuilderAPI_MakeWire(r(oc.TopoDS.Edge(pRoh)))).Wire());
        const fb = r(new oc.BRepBuilderAPI_MakeFace(w, true));
        if (!fb.IsDone()) throw fehler("ungueltige_eingabe", tr("Das Profil liegt nicht in einer Ebene."));
        flaeche = r(fb.Face());
      } else throw fehler("ungueltige_eingabe", tr("Sweep braucht eine geschlossene ebene Fläche oder Kurve als Profil."));

      const ad = r(new oc.BRepAdaptor_Surface(flaeche, true));
      if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane)
        throw fehler("ungueltige_eingabe", tr("Das Profil muss eben sein."));
      const profPruef = new oc.BRepCheck_Analyzer(flaeche, true);
      const profOk = profPruef.IsValid() as boolean;
      analyseLeeren(oc, profPruef);
      loesen(profPruef);
      if (!profOk) throw fehler("ungueltige_eingabe", tr("Das Profil überschneidet sich selbst oder ist keine gültige ebene Fläche."));

      const aussen = r(oc.BRepTools.OuterWire(flaeche));
      const innen: TopoShape[] = [];
      const exW = explorerHolen(oc, flaeche, T.TopAbs_WIRE);
      try {
        for (; exW.More(); exW.Next()) {
          const w = r(oc.TopoDS.Wire(r(exW.Current())));
          if (!w.IsSame(aussen)) innen.push(w);
        }
      } finally {
        explorerZurueck(oc, exW);
      }

      // 3. Krümmungs-Faltungsprüfung am Außenring
      this.sweepKruemmungPruefen(pfadDraht, aussen);

      const pfadGeschlossen = oc.BRep_Tool.IsClosed(pfadDraht) as boolean;
      const uebergang = ecken === "rund" ? oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RoundCorner : oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner;
      const schatten = schattenVon(eProfil, kopie);

      const einzelSweep = (draht: TopoShape, mitProfilHistorie: boolean): { handle: Handle; historie: TagHistorie } => {
        const ps = new oc.BRepOffsetAPI_MakePipeShell(pfadDraht);
        let firstFace: TopoShape | undefined;
        try {
          ps.SetMode(true);
          ps.SetTransitionMode(uebergang);
          ps.SetIsBuildHistory(true);
          ps.Add(draht, false, false);
          ps.Build(r(new oc.Message_ProgressRange()));
          if (!ps.IsDone() || !ps.MakeSolid())
            throw fehler("geometrie_fehlgeschlagen", tr("Sweep konnte keinen geschlossenen Körper bilden."));
          const roh = r(ps.Shape());
          const exS = explorerHolen(oc, roh, T.TopAbs_SOLID);
          const hatSolid = exS.More() as boolean;
          explorerZurueck(oc, exS);
          const gProps = r(new oc.GProp_GProps());
          oc.BRepGProp.VolumeProperties(roh, gProps, false, false, false);
          const vol = gProps.Mass() as number;
          const pruef = new oc.BRepCheck_Analyzer(roh, true);
          const gueltig = (pruef.IsValid() as boolean) && hatSolid && allesInSolids(oc, roh) && vol > 1e-9;
          analyseLeeren(oc, pruef);
          loesen(pruef);
          if (!gueltig) throw fehler("geometrie_fehlgeschlagen", tr("Sweep hat keinen gültigen Körper erzeugt."));

          const form = cast(roh) as AnyShape;
          if (!mitProfilHistorie) {
            const h = this.neu(form);
            this.eintrag(h).gueltig = true;
            return { handle: h, historie: { abbildung: [], erzeugtAus: [] } };
          }
          if (pTyp === T.TopAbs_FACE && !pfadGeschlossen) {
            const fs = ps.FirstShape();
            if (!fs.IsNull() && fs.ShapeType() === T.TopAbs_FACE) firstFace = fs;
            else loesen(fs);
          }
          const historie: Historie = {
            Modified: (s) => {
              if (firstFace && s.IsSame(flaeche)) return arrayZuListe(oc, [firstFace]);
              return new oc.NCollection_List_TopoDS_Shape();
            },
            Generated: (s) => ps.Generated(s),
          };
          const erg = this.mitHistorie(form, historie, [schatten]);
          this.eintrag(erg.handle).gueltig = true;
          return erg;
        } finally {
          loesen(firstFace);
          try { ps.Delete(draht); } catch { /* ignorieren */ }
          loesen(ps);
        }
      };

      const aussenErg = einzelSweep(aussen, true);
      if (innen.length === 0) return { koerper: aussenErg.handle, historie: aussenErg.historie };

      zwischen.push(aussenErg.handle);
      const innenHandles: Handle[] = [];
      const innenTags = new Set<Tag>();
      for (const w of innen) {
        const h = einzelSweep(w, false).handle;
        zwischen.push(h);
        innenHandles.push(h);
        const ei = this.eintrag(h);
        for (const t of [...ei.flaeche.tags, ...ei.kante.tags]) innenTags.add(t);
      }
      const b = this.boolesch("abziehen", this.eintrag(aussenErg.handle), innenHandles.map((h) => this.eintrag(h)));
      return { koerper: b.handle, historie: ohneZwischenTags(verketten(aussenErg.historie, b.historie), innenTags) };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      kopie.ende();
      gc();
    }
  }

  // Prüfung siehe matrixPruefen
  private trsf(m: Matrix4): TopoShape {
    const oc = this.oc;
    matrixPruefen(m);
    const t = new oc.gp_Trsf();
    t.SetValues(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]);
    return t;
  }

  // Neue Abstammungslinien: frische Tags, Abbildung alt → neu in der Historie (Vertrag, Tags)
  op_entformen({ koerper, flaechen, richtung, ebene, winkel }: Anfragen["entformen"]): Ergebnisse["entformen"] {
    const oc = this.oc;
    if (!Array.isArray(flaechen) || flaechen.length === 0) throw fehler("ungueltige_eingabe", tr("Mindestens eine Fläche zum Neigen wählen"));
    if (typeof winkel !== "number" || !Number.isFinite(winkel) || Math.abs(winkel) < 1e-3 || Math.abs(winkel) > 85)
      throw fehler("ungueltige_eingabe", tr("Der Winkel muss zwischen −85° und 85° liegen (nicht 0°)"));
    const norm3 = (v: Vec3, name: string): Vec3 => {
      if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== "number" || !Number.isFinite(x)))
        throw fehler("ungueltige_eingabe", tr`${name} muss aus drei endlichen Zahlen bestehen`);
      const l = Math.hypot(v[0], v[1], v[2]);
      if (!(l > 1e-9)) throw fehler("ungueltige_eingabe", tr`${name} darf nicht 0 sein`);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    const rDir = norm3(richtung, tr("Zugrichtung"));
    const nDir = norm3(ebene?.normale, tr("Ebenennormale"));
    if (!Array.isArray(ebene?.punkt) || ebene.punkt.length !== 3 || ebene.punkt.some((x) => typeof x !== "number" || !Number.isFinite(x)))
      throw fehler("ungueltige_eingabe", tr("Ebenenpunkt muss aus drei endlichen Zahlen bestehen"));
    const e = this.eintrag(koerper);
    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    const op = r(new oc.BRepOffsetAPI_DraftAngle(kopie.form(e.form.wrapped)));
    try {
      const pull = r(new oc.gp_Dir(rDir[0], rDir[1], rDir[2]));
      const pln = r(new oc.gp_Pln(r(new oc.gp_Pnt(ebene.punkt[0], ebene.punkt[1], ebene.punkt[2])), r(new oc.gp_Dir(nDir[0], nDir[1], nDir[2]))));
      const rad = (winkel * Math.PI) / 180;
      const gesehen = new Set<Tag>();
      for (const t of flaechen) {
        if (gesehen.has(t)) continue;
        gesehen.add(t);
        const { art, s } = this.teilform(e, t);
        if (art !== "flaeche") throw fehler("ungueltige_eingabe", tr`Tag ${t} ist keine Fläche`, { tag: t });
        const f = r(oc.TopoDS.Face(kopie.teil(s)));
        op.Add(f, pull, rad, pln, true);
        if (!op.AddDone()) throw fehler("geometrie_fehlgeschlagen", tr("Diese Fläche lässt sich nicht in dieser Richtung neigen"), { tag: t });
      }
      op.Build(r(new oc.Message_ProgressRange()));
      if (!op.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Entformungsschräge ist fehlgeschlagen – Winkel kleiner wählen"));
      const erg = this.mitHistorie(alsForm(op.Shape()), op, [schattenVon(e, kopie)]);
      const v = measureVolume(this.eintrag(erg.handle).form as never);
      if (!this.gueltig(this.eintrag(erg.handle)) || !(v > 1e-9)) {
        this.freigeben(erg.handle);
        throw fehler("geometrie_fehlgeschlagen", tr("Entformungsschräge ergibt keinen gültigen Körper – Winkel kleiner wählen"));
      }
      return { koerper: erg.handle, historie: erg.historie };
    } finally {
      try { op.Clear(); } catch { /* */ }
      kopie.ende();
      gc();
    }
  }

  op_projektion2d({ handles, matrizen, richtung, oben, verdeckt = true }: Anfragen["projektion2d"]): Ergebnisse["projektion2d"] {
    const oc = this.oc;
    if (!Array.isArray(handles) || handles.length === 0) throw fehler("ungueltige_eingabe", tr("Mindestens ein Körper für die 2D-Projektion erforderlich"));
    if (matrizen && matrizen.length !== handles.length) throw fehler("ungueltige_eingabe", tr("Anzahl der Matrizen muss der Anzahl der Körper entsprechen"));
    const norm3 = (v: Vec3): Vec3 => {
      const l = Math.hypot(v[0], v[1], v[2]);
      if (!(l > 1e-9)) throw fehler("ungueltige_eingabe", tr("Blickrichtung darf nicht 0 sein"));
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    const N = norm3(richtung);
    const oDot = oben[0] * N[0] + oben[1] * N[1] + oben[2] * N[2];
    const hoch = norm3([oben[0] - oDot * N[0], oben[1] - oDot * N[1], oben[2] - oDot * N[2]]);
    // rechts = hoch × N ⇒ N × rechts = +hoch (Rechtssystem für gp_Ax2)
    const rechts: Vec3 = [
      hoch[1] * N[2] - hoch[2] * N[1],
      hoch[2] * N[0] - hoch[0] * N[2],
      hoch[0] * N[1] - hoch[1] * N[0],
    ];
    const [r, gc] = lokalGC();
    const kopien: ReturnType<typeof kopieVon>[] = [];
    try {
      const hlr = r(new oc.HLRBRep_Algo());
      for (let i = 0; i < handles.length; i++) {
        const e = this.eintrag(handles[i]);
        const kopie = kopieVon(oc, [e.form.wrapped]);
        kopien.push(kopie);
        let shape = kopie.form(e.form.wrapped);
        if (matrizen?.[i]) {
          const op = r(new oc.BRepBuilderAPI_Transform(shape, r(this.trsf(matrizen[i])), true, false));
          shape = r(op.Shape());
        }
        hlr.Add(shape, 0);
      }
      const ax2 = r(new oc.gp_Ax2(r(new oc.gp_Pnt(0, 0, 0)), r(new oc.gp_Dir(N[0], N[1], N[2])), r(new oc.gp_Dir(rechts[0], rechts[1], rechts[2]))));
      const proj = r(new oc.HLRAlgo_Projector(ax2));
      hlr.Projector(proj);
      hlr.Update();
      hlr.Hide();
      const zuForm = r(new oc.HLRBRep_HLRToShape(hlr));
      const lesen = (comp: TopoShape, ziel: [number, number][][]) => {
        if (!comp || comp.IsNull()) return;
        const exp = r(new oc.TopExp_Explorer(comp, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE));
        while (exp.More()) {
          const edge = r(oc.TopoDS.Edge(exp.Current()));
          try {
            oc.BRepLib.BuildCurve3d(edge, 1e-5, oc.GeomAbs_Shape.GeomAbs_C1, 14, 10000);
            const curve = r(new oc.BRepAdaptor_Curve(edge));
            const u0 = curve.FirstParameter(), u1 = curve.LastParameter();
            if (Number.isFinite(u0) && Number.isFinite(u1) && Math.abs(u1 - u0) > 1e-9) {
              const typ = curve.GetType();
              const schritte =
                typ === oc.GeomAbs_CurveType.GeomAbs_Line
                  ? 1
                  : typ === oc.GeomAbs_CurveType.GeomAbs_Circle
                    ? Math.max(16, Math.min(96, Math.ceil(Math.abs(u1 - u0) / (Math.PI / 24))))
                    : 32;
              const pts: [number, number][] = [];
              for (let k = 0; k <= schritte; k++) {
                const p = r(curve.Value(u0 + ((u1 - u0) * k) / schritte));
                pts.push([p.X(), p.Y()]);
              }
              if (pts.length >= 2) {
                const dx = pts[pts.length - 1][0] - pts[0][0], dy = pts[pts.length - 1][1] - pts[0][1];
                if (pts.length > 2 || Math.hypot(dx, dy) > 1e-5) ziel.push(pts);
              }
            }
          } catch {
            /* entartete Projektionskante überspringen */
          }
          exp.Next();
        }
      };
      const sichtbar: [number, number][][] = [];
      const verdecktListe: [number, number][][] = [];
      lesen(r(zuForm.VCompound()), sichtbar);
      lesen(r(zuForm.OutLineVCompound()), sichtbar);
      lesen(r(zuForm.Rg1LineVCompound()), sichtbar);
      if (verdeckt) {
        lesen(r(zuForm.HCompound()), verdecktListe);
        lesen(r(zuForm.OutLineHCompound()), verdecktListe);
      }
      return { sichtbar, verdeckt: verdecktListe };
    } finally {
      for (const k of kopien) k.ende();
      gc();
    }
  }

  op_gewinde({ art, basis, achse, durchmesser, steigung, laenge, spiel = 0, links = false, koerper }: Anfragen["gewinde"]): Ergebnisse["gewinde"] {
    const oc = this.oc;
    if (art !== "aussen" && art !== "innen") throw fehler("ungueltige_eingabe", tr("Gewindeart muss „aussen“ oder „innen“ sein"));
    if (!Number.isFinite(durchmesser) || durchmesser < 1 || durchmesser > 100) throw fehler("ungueltige_eingabe", tr("Durchmesser muss zwischen 1 und 100 mm liegen"));
    if (!Number.isFinite(steigung) || steigung < 0.2 || steigung > 10 || steigung >= durchmesser * 0.45) throw fehler("ungueltige_eingabe", tr("Steigung passt nicht zum Durchmesser"));
    if (!Number.isFinite(laenge) || laenge < steigung || laenge > 500) throw fehler("ungueltige_eingabe", tr("Gewindelänge muss mindestens eine Steigung und höchstens 500 mm betragen"));
    if (!Number.isFinite(spiel) || spiel < -0.5 || spiel > 1.5) throw fehler("ungueltige_eingabe", tr("Gewindespiel muss zwischen −0,5 und 1,5 mm liegen"));
    const alen = Math.hypot(achse[0], achse[1], achse[2]);
    if (!(alen > 1e-6)) throw fehler("ungueltige_eingabe", tr("Gewindeachse darf nicht 0 sein"));
    const ez: Vec3 = [achse[0] / alen, achse[1] / alen, achse[2] / alen];
    const ref: Vec3 = Math.abs(ez[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const rx = ref[1] * ez[2] - ref[2] * ez[1], ry = ref[2] * ez[0] - ref[0] * ez[2], rz = ref[0] * ez[1] - ref[1] * ez[0];
    const rlen = Math.hypot(rx, ry, rz);
    const e1: Vec3 = [rx / rlen, ry / rlen, rz / rlen];

    const H = (steigung * Math.sqrt(3)) / 2;
    const rMajor = durchmesser / 2;
    const rMinor = rMajor - (5 / 8) * H;
    const sgn = art === "aussen" ? -1 : 1;
    const rMax = rMajor + sgn * spiel;
    const rKern = Math.max(0.2, rMinor + sgn * spiel);
    const rIn = Math.max(0.1, rKern - 0.12);
    if (!(rMax > rKern + 0.05)) throw fehler("ungueltige_eingabe", tr("Gewindetiefe zu klein für das gewählte Spiel"));

    const zielEintrag = koerper !== undefined ? this.eintrag(koerper) : null;
    const [r, gc] = lokalGC();
    const zwischen: Handle[] = [];
    try {
      const z0 = -steigung;
      const gesamtL = laenge + 2 * steigung;
      const turns = gesamtL / steigung;
      const p0: Vec3 = [basis[0] + z0 * ez[0], basis[1] + z0 * ez[1], basis[2] + z0 * ez[2]];
      const ax3 = r(new oc.gp_Ax3(r(new oc.gp_Pnt(p0[0], p0[1], p0[2])), r(new oc.gp_Dir(ez[0], ez[1], ez[2])), r(new oc.gp_Dir(e1[0], e1[1], e1[2]))));
      const cyl = r(new oc.Geom_CylindricalSurface(ax3, rKern));
      const line2d = r(new oc.Geom2d_Line(r(new oc.gp_Pnt2d(0, 0)), r(new oc.gp_Dir2d(links ? -2 * Math.PI : 2 * Math.PI, steigung))));
      const segLen = Math.hypot(2 * Math.PI * turns, gesamtL);
      const helixEdge = r(r(new oc.BRepBuilderAPI_MakeEdge(line2d, cyl, 0, segLen)).Edge());
      oc.BRepLib.BuildCurve3d(helixEdge);
      const spine = r(r(new oc.BRepBuilderAPI_MakeWire(helixEdge)).Wire());

      const halfBase = steigung * 0.44;
      const halfCrest = steigung * 0.1;
      const pt = (rad: number, dz: number) =>
        r(new oc.gp_Pnt(p0[0] + rad * e1[0] + dz * ez[0], p0[1] + rad * e1[1] + dz * ez[1], p0[2] + rad * e1[2] + dz * ez[2]));
      const pts = [pt(rIn, -halfBase), pt(rMax, -halfCrest), pt(rMax, halfCrest), pt(rIn, halfBase)];
      const mw = r(new oc.BRepBuilderAPI_MakeWire());
      for (let i = 0; i < 4; i++) mw.Add(r(r(new oc.BRepBuilderAPI_MakeEdge(pts[i], pts[(i + 1) % 4])).Edge()));
      const pipe = r(new oc.BRepOffsetAPI_MakePipeShell(spine));
      pipe.SetMode(r(new oc.gp_Dir(ez[0], ez[1], ez[2])));
      pipe.Add(r(mw.Wire()), false, false);
      pipe.Build(r(new oc.Message_ProgressRange()));
      if (!pipe.IsDone() || !pipe.MakeSolid()) throw fehler("geometrie_fehlgeschlagen", tr("3D-Gewindegang konnte nicht erzeugt werden"));

      const ax2Start = r(new oc.gp_Ax2(r(new oc.gp_Pnt(p0[0], p0[1], p0[2])), r(new oc.gp_Dir(ez[0], ez[1], ez[2])), r(new oc.gp_Dir(e1[0], e1[1], e1[2]))));
      const kernCyl = r(r(new oc.BRepPrimAPI_MakeCylinder(ax2Start, rKern, gesamtL)).Shape());
      const fuseKern = r(new oc.BRepAlgoAPI_Fuse(kernCyl, r(pipe.Shape())));
      fuseKern.Build(r(new oc.Message_ProgressRange()));
      if (!fuseKern.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Gewindekern konnte nicht verschmolzen werden"));

      const ax2Clip = r(new oc.gp_Ax2(r(new oc.gp_Pnt(basis[0], basis[1], basis[2])), r(new oc.gp_Dir(ez[0], ez[1], ez[2])), r(new oc.gp_Dir(e1[0], e1[1], e1[2]))));
      const clipCyl = r(r(new oc.BRepPrimAPI_MakeCylinder(ax2Clip, rMax + 1.0, laenge)).Shape());
      const trim = r(new oc.BRepAlgoAPI_Common(r(fuseKern.Shape()), clipCyl));
      trim.Build(r(new oc.Message_ProgressRange()));
      if (!trim.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Gewinde konnte nicht auf Länge beschnitten werden"));

      const gewHandle = this.neu(alsForm(trim.Shape()));
      if (!zielEintrag) {
        const v = measureVolume(this.eintrag(gewHandle).form as never);
        if (!(v > 1e-6)) {
          this.freigeben(gewHandle);
          throw fehler("geometrie_fehlgeschlagen", tr("3D-Gewinde hat kein gültiges Volumen"));
        }
        return { koerper: gewHandle, historie: { abbildung: [], erzeugtAus: [] } };
      }
      zwischen.push(gewHandle);
      const b = this.boolesch(art === "aussen" ? "vereinen" : "abziehen", zielEintrag, [this.eintrag(gewHandle)]);
      return { koerper: b.handle, historie: b.historie };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  op_flaecheEntfernen({ koerper, flaechen }: Anfragen["flaecheEntfernen"]): Ergebnisse["flaecheEntfernen"] {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    if (!flaechen?.length) throw fehler("ungueltige_eingabe", tr("Mindestens eine Fläche zum Entfernen angeben."));
    const e = this.eintrag(koerper);
    const tagZuIdx = new Map<Tag, number>();
    for (let i = 0; i < e.flaeche.tags.length; i++) tagZuIdx.set(e.flaeche.tags[i], i);
    const zielTags = new Set<Tag>();
    for (const tag of flaechen) {
      if (!tagZuIdx.has(tag)) throw fehler("nicht_gefunden", tr`Fläche ${tag} existiert im Körper nicht.`);
      zielTags.add(tag);
    }
    if (e.flaeche.unter.length - zielTags.size < 1)
      throw fehler("ungueltige_eingabe", tr("Es muss mindestens eine Fläche am Körper verbleiben."));

    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    try {
      const formKopie = kopie.form(e.form.wrapped);
      const alleFlaechen: { tag: Tag; face: TopoShape; rev: boolean }[] = [];
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const orig = e.flaeche.unter[i];
        const mapped = kopie.teil(orig);
        const rev = orig.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
        const face = rev ? r(oc.TopoDS.Face(r(mapped.Reversed()))) : r(oc.TopoDS.Face(mapped));
        alleFlaechen.push({ tag: e.flaeche.tags[i], face, rev });
      }
      const entfFlaechen = alleFlaechen.filter((f) => zielTags.has(f.tag));
      const bleibFlaechen = alleFlaechen.filter((f) => !zielTags.has(f.tag));

      // Kanten-Hashes aller zu entfernenden Flächen sammeln
      const hash = (s: TopoShape) => oc.ReplicadShapeHasher.HashCode(s, HASH_MAX) as number;
      const entfKanten = new Set<number>();
      for (const ef of entfFlaechen) {
        const ex = explorerHolen(oc, ef.face, T.TopAbs_EDGE);
        try {
          for (; ex.More(); ex.Next()) entfKanten.add(hash(r(ex.Current())));
        } finally {
          explorerZurueck(oc, ex);
        }
      }

      // Prüfen ob alle geteilten Kanten ausschließlich in inneren Wires der verbleibenden Flächen liegen (Weg A: Bohrung/Tasche)
      let beruehrtAussen = false;
      for (const bf of bleibFlaechen) {
        const outer = r(oc.BRepTools.OuterWire(bf.face));
        const ex = explorerHolen(oc, outer, T.TopAbs_EDGE);
        try {
          for (; ex.More(); ex.Next()) {
            if (entfKanten.has(hash(r(ex.Current())))) {
              beruehrtAussen = true;
              break;
            }
          }
        } finally {
          explorerZurueck(oc, ex);
        }
        if (beruehrtAussen) break;
      }

      const pruefeUndSpeichere = (roh: TopoShape): Ergebnisse["flaecheEntfernen"] => {
        const unify = r(new oc.ShapeUpgrade_UnifySameDomain(roh, true, true, false));
        unify.Build();
        const vereint = unify.Shape();
        const gProps = r(new oc.GProp_GProps());
        oc.BRepGProp.VolumeProperties(vereint, gProps, false, false, false);
        const vol = gProps.Mass() as number;
        const pruef = new oc.BRepCheck_Analyzer(vereint, true);
        const ok = (pruef.IsValid() as boolean) && vol > 1e-6;
        analyseLeeren(oc, pruef);
        loesen(pruef);
        if (!ok) {
          loesen(vereint);
          throw fehler("geometrie_fehlgeschlagen", tr("Geheilter Körper ist ungültig."));
        }
        const h = this.neu(alsForm(vereint));
        this.eintrag(h).gueltig = true;
        return { koerper: h, historie: { abbildung: [], erzeugtAus: [] } };
      };

      // Weg A: Bohrungen, Sacklöcher & Taschen durch Entfernen innerer Wires heilen
      if (!beruehrtAussen) {
        const sew = r(new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false));
        for (const bf of bleibFlaechen) {
          const outer = r(oc.BRepTools.OuterWire(bf.face));
          const behaltenWires: TopoShape[] = [];
          let hatLochEntfernt = false;
          const exW = explorerHolen(oc, bf.face, T.TopAbs_WIRE);
          try {
            for (; exW.More(); exW.Next()) {
              const w = r(oc.TopoDS.Wire(r(exW.Current())));
              if (w.IsSame(outer)) continue;
              let trifft = false;
              const exE = explorerHolen(oc, w, T.TopAbs_EDGE);
              try {
                for (; exE.More(); exE.Next()) {
                  if (entfKanten.has(hash(r(exE.Current())))) {
                    trifft = true;
                    break;
                  }
                }
              } finally {
                explorerZurueck(oc, exE);
              }
              if (trifft) hatLochEntfernt = true;
              else behaltenWires.push(w);
            }
          } finally {
            explorerZurueck(oc, exW);
          }

          if (!hatLochEntfernt) {
            sew.Add(bf.face);
          } else {
            const surf = r(oc.BRep_Tool.Surface(bf.face));
            const mf = r(new oc.BRepBuilderAPI_MakeFace(surf, outer, true));
            for (const iw of behaltenWires) mf.Add(iw);
            if (!mf.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Nachbarfläche konnte nicht geheilt werden."));
            let neueFace = r(mf.Face());
            if (bf.face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED) {
              neueFace = r(oc.TopoDS.Face(r(neueFace.Reversed())));
            }
            sew.Add(neueFace);
          }
        }
        sew.Perform(r(new oc.Message_ProgressRange()));
        const genaeht = r(sew.SewedShape());
        if (genaeht.ShapeType() !== T.TopAbs_SHELL)
          throw fehler("geometrie_fehlgeschlagen", tr("Flächen ließen sich nicht zu einer geschlossenen Hülle vernähen."));
        const ms = r(new oc.BRepBuilderAPI_MakeSolid(r(oc.TopoDS.Shell(genaeht))));
        if (!ms.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Geheilte Hülle bildet keinen gültigen Volumenkörper."));
        const fix = r(new oc.ShapeFix_Solid(r(ms.Solid())));
        fix.Perform(r(new oc.Message_ProgressRange()));
        return pruefeUndSpeichere(r(fix.Solid()));
      }

      // Weg B: Kanten-Rundung oder Kanten-Fase zwischen zwei ebenen Nachbarflächen heilen
      const flaechenEbene = (face: TopoShape): { p: Vec3; n: Vec3 } | null => {
        const ad = r(new oc.BRepAdaptor_Surface(face, true));
        if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return null;
        const pln = r(ad.Plane());
        const loc = r(pln.Location());
        const dir = r(pln.Axis().Direction());
        const rev = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
        return { p: [loc.X(), loc.Y(), loc.Z()], n: [dir.X() * rev, dir.Y() * rev, dir.Z() * rev] };
      };
      const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

      let aktuell = formKopie;
      for (const ef of entfFlaechen) {
        const efKanten = new Set<number>();
        const exEF = explorerHolen(oc, ef.face, T.TopAbs_EDGE);
        try {
          for (; exEF.More(); exEF.Next()) efKanten.add(hash(r(exEF.Current())));
        } finally {
          explorerZurueck(oc, exEF);
        }

        // Schwerpunkt & Eckpunkte der entfernten Fläche bestimmen
        const fProps = r(new oc.GProp_GProps());
        oc.BRepGProp.SurfaceProperties(ef.face, fProps, false, false);
        const cm = r(fProps.CentreOfMass());
        const mitte: Vec3 = [cm.X(), cm.Y(), cm.Z()];
        const eckpunkte: Vec3[] = [];
        const exV = explorerHolen(oc, ef.face, T.TopAbs_VERTEX);
        try {
          for (; exV.More(); exV.Next()) {
            const p = r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(r(exV.Current())))));
            eckpunkte.push([p.X(), p.Y(), p.Z()]);
          }
        } finally {
          explorerZurueck(oc, exV);
        }

        // Ebene Nachbarflächen und ihre gemeinsame Kante (Mitte + Endpunkte) sammeln
        const nachbarn: { p: Vec3; n: Vec3; kantenMitte: Vec3; kantenDir: Vec3 }[] = [];
        for (const bf of bleibFlaechen) {
          const eb = flaechenEbene(bf.face);
          if (!eb) continue;
          let gemKante: TopoShape | null = null;
          const exB = explorerHolen(oc, bf.face, T.TopAbs_EDGE);
          try {
            for (; exB.More(); exB.Next()) {
              const ed = r(exB.Current());
              if (efKanten.has(hash(ed))) {
                gemKante = ed;
                break;
              }
            }
          } finally {
            explorerZurueck(oc, exB);
          }
          if (!gemKante) continue;
          const eProps = r(new oc.GProp_GProps());
          oc.BRepGProp.LinearProperties(gemKante, eProps, false, false);
          const ecm = r(eProps.CentreOfMass());
          const evs: Vec3[] = [];
          const exEV = explorerHolen(oc, gemKante, T.TopAbs_VERTEX);
          try {
            for (; exEV.More(); exEV.Next()) {
              const vp = r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(r(exEV.Current())))));
              evs.push([vp.X(), vp.Y(), vp.Z()]);
            }
          } finally {
            explorerZurueck(oc, exEV);
          }
          let kDir: Vec3 = [0, 0, 0];
          if (evs.length >= 2) {
            const dx = evs[evs.length - 1][0] - evs[0][0], dy = evs[evs.length - 1][1] - evs[0][1], dz = evs[evs.length - 1][2] - evs[0][2];
            const dl = Math.hypot(dx, dy, dz);
            if (dl > 1e-6) kDir = [dx / dl, dy / dl, dz / dl];
          }
          nachbarn.push({ ...eb, kantenMitte: [ecm.X(), ecm.Y(), ecm.Z()], kantenDir: kDir });
        }

        // Passendes Flankenpaar (P1, P2) suchen: nicht parallel, beide gemeinsamen Kanten verlaufen entlang der Schnittlinie d
        let geheilt = false;
        for (let i = 0; i < nachbarn.length && !geheilt; i++) {
          for (let j = i + 1; j < nachbarn.length && !geheilt; j++) {
            const a = nachbarn[i], b = nachbarn[j];
            const dRoh = cross(a.n, b.n);
            const dLen = Math.hypot(dRoh[0], dRoh[1], dRoh[2]);
            if (dLen < 1e-4) continue;
            const d: Vec3 = [dRoh[0] / dLen, dRoh[1] / dLen, dRoh[2] / dLen];
            if (Math.abs(dot(a.kantenDir, d)) < 0.99 || Math.abs(dot(b.kantenDir, d)) < 0.99) continue;

            // Schnittlinie L = P1 ∩ P2: Punkt p0 auf beiden Ebenen senkrecht zu d
            const d1 = dot(a.n, a.p), d2 = dot(b.n, b.p);
            const n12 = dot(a.n, b.n);
            const det = 1 - n12 * n12;
            if (Math.abs(det) < 1e-7) continue;
            const c1 = (d1 - d2 * n12) / det;
            const c2 = (d2 - d1 * n12) / det;
            const p0: Vec3 = [c1 * a.n[0] + c2 * b.n[0], c1 * a.n[1] + c2 * b.n[1], c1 * a.n[2] + c2 * b.n[2]];

            // Prüfen, ob Mitte der entfernten Fläche auf derselben Vorzeichenseite beider Ebenen liegt
            const s1 = dot([mitte[0] - p0[0], mitte[1] - p0[1], mitte[2] - p0[2]], a.n);
            const s2 = dot([mitte[0] - p0[0], mitte[1] - p0[1], mitte[2] - p0[2]], b.n);
            const konvex = s1 < -1e-4 && s2 < -1e-4;
            const konkav = s1 > 1e-4 && s2 > 1e-4;
            if (!konvex && !konkav) continue;

            // Ausdehnung entlang d aus den Eckpunkten der entfernten Fläche
            let tMin = Infinity, tMax = -Infinity;
            for (const v of eckpunkte) {
              const t = dot([v[0] - p0[0], v[1] - p0[1], v[2] - p0[2]], d);
              if (t < tMin) tMin = t;
              if (t > tMax) tMax = t;
            }
            const laenge = tMax - tMin;
            if (!(laenge > 1e-4)) continue;

            // Querschnittspunkte bei tMin in der Ebene senkrecht zu d
            const projAufTMin = (pt: Vec3): Vec3 => {
              const t = dot([pt[0] - p0[0], pt[1] - p0[1], pt[2] - p0[2]], d);
              return [pt[0] + (tMin - t) * d[0], pt[1] + (tMin - t) * d[1], pt[2] + (tMin - t) * d[2]];
            };
            const q0: Vec3 = [p0[0] + tMin * d[0], p0[1] + tMin * d[1], p0[2] + tMin * d[2]];
            const q1 = projAufTMin(a.kantenMitte);
            const q2 = projAufTMin(b.kantenMitte);
            const sehnenLen = Math.hypot(q2[0] - q1[0], q2[1] - q1[1], q2[2] - q1[2]);
            if (!(sehnenLen > 1e-4)) continue;
            const bisRoh: Vec3 = [a.n[0] + b.n[0], a.n[1] + b.n[1], a.n[2] + b.n[2]];
            const bisLen = Math.hypot(bisRoh[0], bisRoh[1], bisRoh[2]);
            if (bisLen < 1e-6) continue;
            const sgn = konvex ? -1 : 1;
            const ueberlapp = 0.25 * sehnenLen;
            const qInnen: Vec3 = [
              (q1[0] + q2[0]) * 0.5 + (sgn * ueberlapp * bisRoh[0]) / bisLen,
              (q1[1] + q2[1]) * 0.5 + (sgn * ueberlapp * bisRoh[1]) / bisLen,
              (q1[2] + q2[2]) * 0.5 + (sgn * ueberlapp * bisRoh[2]) / bisLen,
            ];

            const mw = r(new oc.BRepBuilderAPI_MakeWire());
            const qPts = [q0, q1, qInnen, q2].map((q) => r(new oc.gp_Pnt(q[0], q[1], q[2])));
            for (let k = 0; k < 4; k++) mw.Add(r(r(new oc.BRepBuilderAPI_MakeEdge(qPts[k], qPts[(k + 1) % 4])).Edge()));
            if (!mw.IsDone()) continue;
            const faceKeil = r(new oc.BRepBuilderAPI_MakeFace(r(mw.Wire()), true));
            if (!faceKeil.IsDone()) continue;
            const keil = r(r(new oc.BRepPrimAPI_MakePrism(r(faceKeil.Face()), r(new oc.gp_Vec(d[0] * laenge, d[1] * laenge, d[2] * laenge)), false, true)).Shape());

            const op = konvex ? r(new oc.BRepAlgoAPI_Fuse(aktuell, keil)) : r(new oc.BRepAlgoAPI_Cut(aktuell, keil));
            op.Build(r(new oc.Message_ProgressRange()));
            if (op.IsDone()) {
              aktuell = r(op.Shape());
              geheilt = true;
            }
          }
        }
        if (!geheilt)
          throw fehler("geometrie_fehlgeschlagen", tr("Diese Fläche konnte nicht automatisch geheilt werden (unterstützt werden Bohrungen, Taschen sowie Rundungen/Fasen zwischen ebenen Flächen)."));
      }
      return pruefeUndSpeichere(aktuell);
    } finally {
      kopie.ende();
      gc();
    }
  }

  op_flaecheTeilen({ koerper, flaechen, ebene }: Anfragen["flaecheTeilen"]): Ergebnisse["flaecheTeilen"] {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    const e = this.eintrag(koerper);
    const nLen = Math.hypot(ebene.normale[0], ebene.normale[1], ebene.normale[2]);
    if (!(nLen > 1e-6)) throw fehler("ungueltige_eingabe", tr("Normale der Schnittebene darf nicht 0 sein."));
    const n: Vec3 = [ebene.normale[0] / nLen, ebene.normale[1] / nLen, ebene.normale[2] / nLen];

    const tagZuIdx = new Map<Tag, number>();
    for (let i = 0; i < e.flaeche.tags.length; i++) tagZuIdx.set(e.flaeche.tags[i], i);
    let zielTags: Set<Tag> | null = null;
    if (flaechen && flaechen.length > 0) {
      zielTags = new Set<Tag>();
      for (const tag of flaechen) {
        if (!tagZuIdx.has(tag)) throw fehler("nicht_gefunden", tr`Fläche ${tag} existiert im Körper nicht.`);
        zielTags.add(tag);
      }
    }

    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    try {
      const box = e.form.boundingBox;
      const [bmin, bmax] = box.bounds as [Vec3, Vec3];
      loesen(box);
      const diag = Math.hypot(bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]);
      const span = Math.max(diag * 2.5, 100);
      // Werkzeugfläche auf die Projektion des Körper-Mittelpunkts auf die Schnittebene zentrieren
      const c: Vec3 = [(bmin[0] + bmax[0]) * 0.5, (bmin[1] + bmax[1]) * 0.5, (bmin[2] + bmax[2]) * 0.5];
      const distC = (c[0] - ebene.punkt[0]) * n[0] + (c[1] - ebene.punkt[1]) * n[1] + (c[2] - ebene.punkt[2]) * n[2];
      const cProj: Vec3 = [c[0] - distC * n[0], c[1] - distC * n[1], c[2] - distC * n[2]];
      const pln = r(new oc.gp_Pln(r(new oc.gp_Pnt(cProj[0], cProj[1], cProj[2])), r(new oc.gp_Dir(n[0], n[1], n[2]))));
      const schnitt = r(r(new oc.BRepBuilderAPI_MakeFace(pln, -span, span, -span, span)).Face());

      const sew = r(new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false));
      let geteilt = 0;
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const tag = e.flaeche.tags[i];
        const orig = e.flaeche.unter[i];
        const mapped = kopie.teil(orig);
        const face = orig.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED
          ? r(oc.TopoDS.Face(r(mapped.Reversed())))
          : r(oc.TopoDS.Face(mapped));
        if (zielTags && !zielTags.has(tag)) {
          sew.Add(face);
          continue;
        }
        const splitter = r(new oc.BRepAlgoAPI_Splitter());
        splitter.SetArguments(r(arrayZuListe(oc, [face])));
        splitter.SetTools(r(arrayZuListe(oc, [schnitt])));
        splitter.Build(r(new oc.Message_ProgressRange()));
        if (!splitter.IsDone()) {
          sew.Add(face);
          continue;
        }
        const teile: TopoShape[] = [];
        const ex = explorerHolen(oc, r(splitter.Shape()), T.TopAbs_FACE);
        try {
          for (; ex.More(); ex.Next()) teile.push(r(ex.Current()));
        } finally {
          explorerZurueck(oc, ex);
        }
        if (teile.length > 1) {
          geteilt++;
          for (const tf of teile) sew.Add(tf);
        } else {
          sew.Add(face);
        }
      }
      if (geteilt === 0) throw fehler("ungueltige_eingabe", tr("Die Schnittebene schneidet keine der gewählten Flächen."));

      sew.Perform(r(new oc.Message_ProgressRange()));
      const genaeht = r(sew.SewedShape());
      if (genaeht.ShapeType() !== T.TopAbs_SHELL)
        throw fehler("geometrie_fehlgeschlagen", tr("Geteilte Flächen ließen sich nicht zu einem geschlossenen Körper vernähen."));
      const ms = r(new oc.BRepBuilderAPI_MakeSolid(r(oc.TopoDS.Shell(genaeht))));
      if (!ms.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Geteilter Körper ist kein gültiger Volumenkörper."));
      const fix = r(new oc.ShapeFix_Solid(r(ms.Solid())));
      fix.Perform(r(new oc.Message_ProgressRange()));
      const roh = fix.Solid();
      const pruef = new oc.BRepCheck_Analyzer(roh, true);
      const ok = pruef.IsValid() as boolean;
      analyseLeeren(oc, pruef);
      loesen(pruef);
      if (!ok) {
        loesen(roh);
        throw fehler("geometrie_fehlgeschlagen", tr("Flächenteilung ergab keinen gültigen Körper."));
      }

      const h = this.neu(alsForm(roh));
      this.eintrag(h).gueltig = true;
      return { koerper: h, historie: { abbildung: [], erzeugtAus: [] } };
    } finally {
      kopie.ende();
      gc();
    }
  }

  op_verdicken({ koerper, flaechen, dicke, richtung = "aussen" }: Anfragen["verdicken"]): Ergebnisse["verdicken"] {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    if (!Number.isFinite(dicke) || dicke <= 1e-4 || dicke > 1000)
      throw fehler("ungueltige_eingabe", tr("Wanddicke zum Verdicken muss zwischen 0,001 und 1000 mm liegen."));
    if (richtung !== "aussen" && richtung !== "innen" && richtung !== "mitte")
      throw fehler("ungueltige_eingabe", tr("Richtung muss „aussen“, „innen“ oder „mitte“ sein."));

    const e = this.eintrag(koerper);
    const tagZuIdx = new Map<Tag, number>();
    for (let i = 0; i < e.flaeche.tags.length; i++) tagZuIdx.set(e.flaeche.tags[i], i);
    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    try {
      const formKopie = kopie.form(e.form.wrapped);
      let basis: TopoShape;
      let einzelEbene: { face: TopoShape; n: Vec3 } | null = null;

      if (flaechen && flaechen.length > 0) {
        const gewaehlt: TopoShape[] = [];
        for (const tag of flaechen) {
          const idx = tagZuIdx.get(tag);
          if (idx === undefined) throw fehler("nicht_gefunden", tr`Fläche ${tag} existiert im Körper nicht.`);
          const orig = e.flaeche.unter[idx];
          const mapped = kopie.teil(orig);
          const face = orig.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED
            ? r(oc.TopoDS.Face(r(mapped.Reversed())))
            : r(oc.TopoDS.Face(mapped));
          gewaehlt.push(face);
        }
        if (gewaehlt.length === 1) {
          basis = gewaehlt[0];
          const ad = r(new oc.BRepAdaptor_Surface(basis, true));
          if (ad.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
            const dir = r(r(ad.Plane()).Axis().Direction());
            const rev = basis.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
            einzelEbene = { face: basis, n: [dir.X() * rev, dir.Y() * rev, dir.Z() * rev] };
          }
        } else {
          const sew = r(new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, false));
          for (const f of gewaehlt) sew.Add(f);
          sew.Perform(r(new oc.Message_ProgressRange()));
          basis = r(sew.SewedShape());
        }
      } else {
        const exS = explorerHolen(oc, formKopie, T.TopAbs_SOLID);
        const hatSolid = exS.More() as boolean;
        explorerZurueck(oc, exS);
        if (hatSolid) throw fehler("ungueltige_eingabe", tr("Wähle mindestens eine Fläche zum Verdicken."));
        basis = formKopie;
        if (basis.ShapeType() === T.TopAbs_FACE) {
          const ad = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(basis)), true));
          if (ad.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
            const dir = r(r(ad.Plane()).Axis().Direction());
            const rev = basis.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
            einzelEbene = { face: basis, n: [dir.X() * rev, dir.Y() * rev, dir.Z() * rev] };
          }
        }
      }

      let roh: TopoShape;
      if (einzelEbene) {
        const { face, n } = einzelEbene;
        if (richtung === "mitte") {
          const trsf = r(new oc.gp_Trsf());
          trsf.SetTranslation(r(new oc.gp_Vec(-0.5 * dicke * n[0], -0.5 * dicke * n[1], -0.5 * dicke * n[2])));
          const verschoben = r(r(new oc.BRepBuilderAPI_Transform(face, trsf, true, false)).Shape());
          roh = r(new oc.BRepPrimAPI_MakePrism(verschoben, r(new oc.gp_Vec(dicke * n[0], dicke * n[1], dicke * n[2])), false, true)).Shape();
        } else {
          const sgn = richtung === "aussen" ? 1 : -1;
          roh = r(new oc.BRepPrimAPI_MakePrism(face, r(new oc.gp_Vec(sgn * dicke * n[0], sgn * dicke * n[1], sgn * dicke * n[2])), false, true)).Shape();
        }
      } else {
        const dickeOp = (offset: number, registrieren: boolean): TopoShape => {
          const mk = r(new oc.BRepOffsetAPI_MakeThickSolid());
          mk.MakeThickSolidBySimple(basis, offset);
          mk.Build(r(new oc.Message_ProgressRange()));
          if (!mk.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Fläche konnte nicht verdickt werden."));
          return registrieren ? r(mk.Shape()) : mk.Shape();
        };
        if (richtung === "aussen") {
          roh = dickeOp(dicke, false);
        } else if (richtung === "innen") {
          roh = dickeOp(-dicke, false);
        } else {
          const s1 = dickeOp(dicke * 0.5, true);
          const s2 = dickeOp(-dicke * 0.5, true);
          const fuse = r(new oc.BRepAlgoAPI_Fuse(s1, s2));
          fuse.Build(r(new oc.Message_ProgressRange()));
          if (!fuse.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Mittiges Verdicken fehlgeschlagen."));
          const unify = r(new oc.ShapeUpgrade_UnifySameDomain(r(fuse.Shape()), true, true, false));
          unify.Build();
          roh = unify.Shape();
        }
      }

      const gProps = r(new oc.GProp_GProps());
      oc.BRepGProp.VolumeProperties(roh, gProps, false, false, false);
      let vol = gProps.Mass() as number;
      if (vol < -1e-6) {
        const rev = roh.Reversed();
        loesen(roh);
        roh = rev;
        vol = -vol;
      }
      const pruef = new oc.BRepCheck_Analyzer(roh, true);
      const ok = (pruef.IsValid() as boolean) && vol > 1e-6;
      analyseLeeren(oc, pruef);
      loesen(pruef);
      if (!ok) {
        loesen(roh);
        throw fehler("geometrie_fehlgeschlagen", tr("Verdicken hat keinen gültigen Volumenkörper erzeugt."));
      }

      const h = this.neu(alsForm(roh));
      this.eintrag(h).gueltig = true;
      return { koerper: h, historie: { abbildung: [], erzeugtAus: [] } };
    } finally {
      kopie.ende();
      gc();
    }
  }

  op_aufwickeln({ koerper, zylinder, konturen, tiefe, modus = "neu" }: Anfragen["aufwickeln"]): Ergebnisse["aufwickeln"] {
    const oc = this.oc;
    if (!Number.isFinite(zylinder.radius) || zylinder.radius <= 0.2)
      throw fehler("ungueltige_eingabe", tr("Zylinderradius muss größer als 0,2 mm sein."));
    if (!Number.isFinite(tiefe) || Math.abs(tiefe) < 0.05 || Math.abs(tiefe) > zylinder.radius * 0.95)
      throw fehler("ungueltige_eingabe", tr("Präge-/Gravurtiefe ungültig oder größer als der Zylinderradius."));
    if (!konturen || konturen.length === 0)
      throw fehler("ungueltige_eingabe", tr("Mindestens eine geschlossene 2D-Kontur erforderlich."));
    if (modus !== "neu" && koerper === undefined)
      throw fehler("ungueltige_eingabe", tr("Für Vereinen/Abziehen muss ein Zielkörper angegeben werden."));

    const ez = norm(zylinder.achse);
    const ref: Vec3 = zylinder.xRichtung
      ? norm(zylinder.xRichtung)
      : Math.abs(ez[2]) < 0.9
        ? [0, 0, 1]
        : [1, 0, 0];
    const dRef = skalar(ref, ez);
    const e1 = norm([ref[0] - dRef * ez[0], ref[1] - dRef * ez[1], ref[2] - dRef * ez[2]]);

    // 2D-Polygone bereinigen, Fläche (Vorzeichen) und Enthaltensein (Löcher) bestimmen
    const flaeche2d = (pts: [number, number][]) => {
      let s = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        s += a[0] * b[1] - b[0] * a[1];
      }
      return s * 0.5;
    };
    const punktInPoly = (p: [number, number], poly: [number, number][]) => {
      let innen = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) innen = !innen;
      }
      return innen;
    };

    const bereinigt: [number, number][][] = [];
    for (const k of konturen) {
      const p: [number, number][] = [];
      for (const pt of k) {
        if (p.length === 0 || Math.hypot(pt[0] - p[p.length - 1][0], pt[1] - p[p.length - 1][1]) > 1e-4) p.push([pt[0], pt[1]]);
      }
      if (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) <= 1e-4) p.pop();
      if (p.length >= 3 && Math.abs(flaeche2d(p)) > 1e-5) bereinigt.push(p);
    }
    if (bereinigt.length === 0) throw fehler("ungueltige_eingabe", tr("Keine gültige geschlossene 2D-Kontur gefunden."));

    // Sortieren nach absteigendem Flächeninhalt; Löcher ihren direkten Eltern zuordnen
    const sortiert = bereinigt.map((pts) => ({ pts, absA: Math.abs(flaeche2d(pts)) })).sort((a, b) => b.absA - a.absA);
    const gruppen: { aussen: [number, number][]; loecher: [number, number][][] }[] = [];
    const eltern = new Array<number>(sortiert.length).fill(-1);
    for (let i = 0; i < sortiert.length; i++) {
      let tiefeEltern = 0;
      let direkterElter = -1;
      for (let j = i - 1; j >= 0; j--) {
        if (punktInPoly(sortiert[i].pts[0], sortiert[j].pts)) {
          tiefeEltern++;
          if (direkterElter === -1) direkterElter = j;
        }
      }
      if (tiefeEltern % 2 === 1 && direkterElter >= 0) eltern[i] = direkterElter;
    }
    const idxZuGruppe = new Map<number, number>();
    for (let i = 0; i < sortiert.length; i++) {
      if (eltern[i] === -1) {
        idxZuGruppe.set(i, gruppen.length);
        gruppen.push({ aussen: sortiert[i].pts, loecher: [] });
      }
    }
    for (let i = 0; i < sortiert.length; i++) {
      if (eltern[i] !== -1) {
        const gIdx = idxZuGruppe.get(eltern[i]);
        if (gIdx !== undefined) gruppen[gIdx].loecher.push(sortiert[i].pts);
      }
    }

    const ueberlapp = modus === "neu" ? 0 : 0.15;
    const rBasis = modus === "vereinen" ? Math.max(0.1, zylinder.radius - ueberlapp) : modus === "abziehen" ? zylinder.radius + ueberlapp : zylinder.radius;
    const dickeEff = modus === "vereinen" ? Math.abs(tiefe) + ueberlapp : modus === "abziehen" ? -(Math.abs(tiefe) + ueberlapp) : tiefe;

    const zielEintrag = koerper !== undefined ? this.eintrag(koerper) : null;
    const [r, gc] = lokalGC();
    const zwischen: Handle[] = [];
    try {
      const ax3 = r(new oc.gp_Ax3(r(new oc.gp_Pnt(zylinder.basis[0], zylinder.basis[1], zylinder.basis[2])), r(new oc.gp_Dir(ez[0], ez[1], ez[2])), r(new oc.gp_Dir(e1[0], e1[1], e1[2]))));
      const cyl = r(new oc.Geom_CylindricalSurface(ax3, rBasis));

      const drahtAufZylinder = (poly: [number, number][], ccw: boolean): TopoShape => {
        const a = flaeche2d(poly);
        const pts = (ccw ? a < 0 : a > 0) ? [...poly].reverse() : poly;
        const mw = r(new oc.BRepBuilderAPI_MakeWire());
        for (let i = 0; i < pts.length; i++) {
          const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
          const u0 = p0[0] / zylinder.radius, v0 = p0[1];
          const u1 = p1[0] / zylinder.radius, v1 = p1[1];
          const du = u1 - u0, dv = v1 - v0;
          const len = Math.hypot(du, dv);
          if (len < 1e-7) continue;
          const l2d = r(new oc.Geom2d_Line(r(new oc.gp_Pnt2d(u0, v0)), r(new oc.gp_Dir2d(du, dv))));
          const ed = r(r(new oc.BRepBuilderAPI_MakeEdge(l2d, cyl, 0, len)).Edge());
          oc.BRepLib.BuildCurve3d(ed);
          mw.Add(ed);
        }
        if (!mw.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Kontur ließ sich nicht auf den Zylinder projizieren."));
        return r(mw.Wire());
      };

      const koerperHandles: Handle[] = [];
      for (const g of gruppen) {
        const wAussen = drahtAufZylinder(g.aussen, true);
        const mf = r(new oc.BRepBuilderAPI_MakeFace(cyl, wAussen, true));
        for (const loch of g.loecher) mf.Add(drahtAufZylinder(loch, false));
        if (!mf.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Aufgewickelte Zylinderfläche konnte nicht gebildet werden."));
        const mk = r(new oc.BRepOffsetAPI_MakeThickSolid());
        mk.MakeThickSolidBySimple(r(mf.Face()), dickeEff);
        mk.Build(r(new oc.Message_ProgressRange()));
        if (!mk.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Aufgewickelte Kontur konnte nicht verdickt werden."));
        let roh = mk.Shape();
        const gProps = r(new oc.GProp_GProps());
        oc.BRepGProp.VolumeProperties(roh, gProps, false, false, false);
        let vol = gProps.Mass() as number;
        if (vol < -1e-6) {
          const rev = roh.Reversed();
          loesen(roh);
          roh = rev;
          vol = -vol;
        }
        if (!(vol > 1e-6)) {
          loesen(roh);
          throw fehler("geometrie_fehlgeschlagen", tr("Aufgewickelter Körper hat kein gültiges Volumen."));
        }
        const h = this.neu(alsForm(roh));
        this.eintrag(h).gueltig = true;
        koerperHandles.push(h);
      }

      if (modus === "neu" || !zielEintrag) {
        if (koerperHandles.length === 1) return { koerper: koerperHandles[0], historie: { abbildung: [], erzeugtAus: [] } };
        zwischen.push(...koerperHandles);
        const b = this.boolesch("vereinen", this.eintrag(koerperHandles[0]), koerperHandles.slice(1).map((h) => this.eintrag(h)));
        return { koerper: b.handle, historie: { abbildung: [], erzeugtAus: [] } };
      }

      zwischen.push(...koerperHandles);
      const b = this.boolesch(modus, zielEintrag, koerperHandles.map((h) => this.eintrag(h)));
      return { koerper: b.handle, historie: b.historie };
    } finally {
      for (const h of zwischen) this.freigeben(h);
      gc();
    }
  }

  op_blechFlansch({ koerper, kante, laenge, winkel = 90, radius, position = "biegungAussen", breite, freistich }: Anfragen["blechFlansch"]): Ergebnisse["blechFlansch"] {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    if (!Number.isFinite(laenge) || laenge <= 1e-3) throw fehler("ungueltige_eingabe", tr("Schenkellänge muss > 0 sein."));
    if (!Number.isFinite(winkel) || Math.abs(winkel) < 1 || Math.abs(winkel) > 180)
      throw fehler("ungueltige_eingabe", tr("Biegewinkel muss zwischen −180° und +180° (ungleich 0°) liegen."));
    if (radius !== undefined && (!Number.isFinite(radius) || radius < 0.05))
      throw fehler("ungueltige_eingabe", tr("Biegeradius muss mindestens 0,05 mm betragen."));
    if (position !== "biegungAussen" && position !== "innen" && position !== "aussen")
      throw fehler("ungueltige_eingabe", tr("Unbekannte Flansch-Position."));

    const e = this.eintrag(koerper);
    const kIdx = e.kante.tags.indexOf(kante);
    if (kIdx < 0) throw fehler("nicht_gefunden", tr`Kante ${kante} existiert im Körper nicht.`);

    const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const mul3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
    const len3 = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
    const norm3 = (a: Vec3): Vec3 => { const l = len3(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
    const kreuz3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    try {
      const formKopie = kopie.form(e.form.wrapped);
      const origEdge = e.kante.unter[kIdx];
      const mappedEdge = r(oc.TopoDS.Edge(kopie.teil(origEdge)));
      const cad = r(new oc.BRepAdaptor_Curve(mappedEdge));
      if (cad.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line)
        throw fehler("ungueltige_eingabe", tr("Kanten-Flansch erfordert eine gerade Blechkante."));
      const pA = r(cad.Value(cad.FirstParameter()));
      const pB = r(cad.Value(cad.LastParameter()));
      const A: Vec3 = [pA.X(), pA.Y(), pA.Z()];
      const B: Vec3 = [pB.X(), pB.Y(), pB.Z()];
      const L = len3(sub3(B, A));
      if (L <= 1e-3) throw fehler("ungueltige_eingabe", tr("Gewählte Kante ist zu kurz."));
      const eDir = norm3(sub3(B, A));
      const M: Vec3 = [(A[0] + B[0]) * 0.5, (A[1] + B[1]) * 0.5, (A[2] + B[2]) * 0.5];

      const hash = (s: TopoShape) => oc.ReplicadShapeHasher.HashCode(s, HASH_MAX) as number;
      const kHash = hash(mappedEdge);

      interface EbenenF {
        idx: number;
        n: Vec3;
        p: Vec3;
        mitte: Vec3;
        flaeche: number;
        hatKante: boolean;
      }
      const ebenen: EbenenF[] = [];
      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const origF = e.flaeche.unter[i];
        const rev = origF.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
        const mappedF = kopie.teil(origF);
        const face = rev ? r(oc.TopoDS.Face(r(mappedF.Reversed()))) : r(oc.TopoDS.Face(mappedF));
        const ad = r(new oc.BRepAdaptor_Surface(face, true));
        if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) continue;
        const pln = r(ad.Plane());
        const d = r(pln.Axis().Direction());
        const loc = r(pln.Location());
        const sgn = rev ? -1 : 1;
        const n: Vec3 = norm3([d.X() * sgn, d.Y() * sgn, d.Z() * sgn]);
        const props = r(new oc.GProp_GProps());
        oc.BRepGProp.SurfaceProperties(face, props, false, false);
        const cm = r(props.CentreOfMass());
        let hatKante = false;
        const exE = explorerHolen(oc, face, T.TopAbs_EDGE);
        try {
          for (; exE.More(); exE.Next()) {
            if (hash(r(exE.Current())) === kHash) { hatKante = true; break; }
          }
        } finally {
          explorerZurueck(oc, exE);
        }
        ebenen.push({ idx: i, n, p: [loc.X(), loc.Y(), loc.Z()], mitte: [cm.X(), cm.Y(), cm.Z()], flaeche: props.Mass() as number, hatKante });
      }

      const nachbarn = ebenen.filter((f) => f.hatKante);
      if (nachbarn.length < 2) throw fehler("ungueltige_eingabe", tr("Kante muss zwischen zwei ebenen Blechflächen liegen."));
      nachbarn.sort((a, b) => b.flaeche - a.flaeche);
      const fMain = nachbarn[0];
      const fSide = nachbarn[1];
      const n1 = fMain.n;

      // Auswärtsrichtung t in der Blechebene senkrecht zu eDir
      let tVec: Vec3 = sub3(fSide.n, mul3(n1, skalar(fSide.n, n1)));
      if (len3(tVec) < 0.1) tVec = kreuz3(n1, eDir);
      tVec = norm3(tVec);
      if (skalar(tVec, sub3(M, fMain.mitte)) < 0) tVec = mul3(tVec, -1);

      // Blechdicke s aus paralleler Gegenfläche zu fMain
      let dicke = Infinity;
      for (const f of ebenen) {
        if (f.idx === fMain.idx) continue;
        if (skalar(f.n, n1) > -0.999) continue;
        const ab = skalar(sub3(M, f.p), n1);
        if (ab > 0.05 && ab < dicke) dicke = ab;
      }
      if (!Number.isFinite(dicke) || dicke > 100) {
        const sCand = fSide.flaeche / Math.max(L, 1e-6);
        if (sCand > 0.05 && sCand <= 100) dicke = sCand;
      }
      if (!Number.isFinite(dicke) || dicke < 0.05 || dicke > 100)
        throw fehler("ungueltige_eingabe", tr("Blechdicke konnte nicht bestimmt werden."));

      const rInnen = radius ?? dicke;
      const W = breite !== undefined ? breite : L;
      if (!Number.isFinite(W) || W <= 1e-3 || W > L + 1e-4)
        throw fehler("ungueltige_eingabe", tr("Flanschbreite muss zwischen 0 und der Kantenlänge liegen."));
      const wEff = Math.min(W, L);

      const sigma = winkel >= 0 ? 1 : -1;
      const alpha = (Math.abs(winkel) * Math.PI) / 180;
      const tanHalf = Math.tan(Math.min(alpha, 2.35619449) * 0.5);
      const setback = position === "innen" ? (rInnen + dicke) * tanHalf : 0;
      const legLen = position === "aussen" ? Math.max(0.1, laenge - (rInnen + dicke) * tanHalf) : laenge;
      const rel = wEff < L - 1e-3 ? (freistich !== undefined ? Math.max(0, freistich) : dicke) : 0;

      const rechteckFace = (p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3): TopoShape => {
        const pts = [p0, p1, p2, p3];
        const mw = r(new oc.BRepBuilderAPI_MakeWire());
        for (let i = 0; i < 4; i++) {
          const a0 = pts[i], a1 = pts[(i + 1) % 4];
          const ed = r(new oc.BRepBuilderAPI_MakeEdge(r(new oc.gp_Pnt(a0[0], a0[1], a0[2])), r(new oc.gp_Pnt(a1[0], a1[1], a1[2]))));
          mw.Add(r(ed.Edge()));
        }
        const mf = r(new oc.BRepBuilderAPI_MakeFace(r(mw.Wire()), true));
        return r(mf.Face());
      };

      const quaderZwischen = (eMin: number, eMax: number, tMin: number, tMax: number, nMin: number, nMax: number): TopoShape => {
        const pt = (ee: number, tt: number, nn: number): Vec3 => add3(add3(add3(M, mul3(eDir, ee)), mul3(tVec, tt)), mul3(n1, nn));
        const base = rechteckFace(pt(eMin, tMin, nMin), pt(eMax, tMin, nMin), pt(eMax, tMax, nMin), pt(eMin, tMax, nMin));
        const v = mul3(n1, nMax - nMin);
        return r(r(new oc.BRepPrimAPI_MakePrism(base, r(new oc.gp_Vec(v[0], v[1], v[2])), false, true)).Shape());
      };

      let basis: TopoShape = formKopie;
      if (setback > 1e-5) {
        const cutBox = quaderZwischen(-wEff * 0.5 - rel, wEff * 0.5 + rel, -setback, 0.5, -dicke - 0.5, 0.5);
        const cut = r(new oc.BRepAlgoAPI_Cut(basis, cutBox));
        cut.Build(r(new oc.Message_ProgressRange()));
        if (!cut.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Blech-Rückschnitt fehlgeschlagen."));
        basis = r(cut.Shape());
      }
      if (rel > 1e-4) {
        const tiefe = Math.max(setback, rInnen + dicke);
        const eLim = L * 0.5 + 0.1;
        const slots: [number, number][] = [
          [Math.max(-eLim, -wEff * 0.5 - rel), -wEff * 0.5],
          [wEff * 0.5, Math.min(eLim, wEff * 0.5 + rel)],
        ];
        for (const [s0, s1] of slots) {
          if (s1 - s0 <= 1e-4) continue;
          const slotBox = quaderZwischen(s0, s1, -tiefe, 0.5, -dicke - 0.5, 0.5);
          const cut = r(new oc.BRepAlgoAPI_Cut(basis, slotBox));
          cut.Build(r(new oc.Message_ProgressRange()));
          if (cut.IsDone()) basis = r(cut.Shape());
        }
      }

      const M0 = sub3(M, mul3(tVec, setback));
      const C = sigma > 0 ? add3(M0, mul3(n1, rInnen)) : sub3(M0, mul3(n1, dicke + rInnen));
      const u0 = sigma > 0 ? mul3(n1, -1) : n1;
      const aDir = norm3(mul3(kreuz3(tVec, n1), sigma));

      const profilBei = (u: Vec3): TopoShape => {
        const pIn0 = add3(add3(C, mul3(u, rInnen)), mul3(eDir, -wEff * 0.5));
        const pIn1 = add3(add3(C, mul3(u, rInnen)), mul3(eDir, wEff * 0.5));
        const pOut1 = add3(add3(C, mul3(u, rInnen + dicke)), mul3(eDir, wEff * 0.5));
        const pOut0 = add3(add3(C, mul3(u, rInnen + dicke)), mul3(eDir, -wEff * 0.5));
        return rechteckFace(pIn0, pIn1, pOut1, pOut0);
      };

      const startFace = profilBei(u0);
      const ax1 = r(new oc.gp_Ax1(r(new oc.gp_Pnt(C[0], C[1], C[2])), r(new oc.gp_Dir(aDir[0], aDir[1], aDir[2]))));
      const bendSolid = r(r(new oc.BRepPrimAPI_MakeRevol(startFace, ax1, alpha, true)).Shape());

      const ca = Math.cos(alpha), sa = Math.sin(alpha);
      const u1 = add3(mul3(u0, ca), mul3(tVec, sa));
      const v1 = add3(mul3(u0, -sa), mul3(tVec, ca));
      const endFace = profilBei(u1);
      const legVec = mul3(v1, legLen);
      const legSolid = r(r(new oc.BRepPrimAPI_MakePrism(endFace, r(new oc.gp_Vec(legVec[0], legVec[1], legVec[2])), false, true)).Shape());

      const fuse1 = r(new oc.BRepAlgoAPI_Fuse(basis, bendSolid));
      fuse1.Build(r(new oc.Message_ProgressRange()));
      if (!fuse1.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Biegung konnte nicht mit dem Blech vereint werden."));
      const fuse2 = r(new oc.BRepAlgoAPI_Fuse(r(fuse1.Shape()), legSolid));
      fuse2.Build(r(new oc.Message_ProgressRange()));
      if (!fuse2.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Flansch-Schenkel konnte nicht vereint werden."));

      const unify = r(new oc.ShapeUpgrade_UnifySameDomain(r(fuse2.Shape()), true, true, false));
      unify.Build();
      const vereint = unify.Shape();
      const gProps = r(new oc.GProp_GProps());
      oc.BRepGProp.VolumeProperties(vereint, gProps, false, false, false);
      const vol = gProps.Mass() as number;
      const pruef = new oc.BRepCheck_Analyzer(vereint, true);
      const ok = (pruef.IsValid() as boolean) && vol > 1e-6;
      analyseLeeren(oc, pruef);
      loesen(pruef);
      if (!ok) {
        loesen(vereint);
        throw fehler("geometrie_fehlgeschlagen", tr("Blech-Flansch ergab keinen gültigen Volumenkörper."));
      }
      const h = this.neu(alsForm(vereint));
      this.eintrag(h).gueltig = true;
      return { koerper: h, historie: { abbildung: [], erzeugtAus: [] } };
    } finally {
      kopie.ende();
      gc();
    }
  }

  op_blechAbwickeln({ koerper, referenzFlaeche, kFaktor = 0.44, alsKoerper = false }: Anfragen["blechAbwickeln"]): Ergebnisse["blechAbwickeln"] {
    const oc = this.oc;
    const T = oc.TopAbs_ShapeEnum;
    if (!Number.isFinite(kFaktor) || kFaktor < 0 || kFaktor > 1)
      throw fehler("ungueltige_eingabe", tr("K-Faktor muss zwischen 0 und 1 liegen."));
    const e = this.eintrag(koerper);

    const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
    const mul3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
    const len3 = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
    const norm3 = (a: Vec3): Vec3 => { const l = len3(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
    const kreuz3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

    const [r, gc] = lokalGC();
    const kopie = kopieVon(oc, [e.form.wrapped]);
    try {
      const hash = (s: TopoShape) => oc.ReplicadShapeHasher.HashCode(s, HASH_MAX) as number;
      interface FInfo {
        idx: number;
        tag: Tag;
        face: TopoShape;
        rev: boolean;
        typ: "eben" | "zylinder" | "sonstige";
        flaeche: number;
        mitte: Vec3;
        n?: Vec3;
        p?: Vec3;
        xDir?: Vec3;
        cylP?: Vec3;
        cylA?: Vec3;
        cylR?: number;
        kantenHashes: Set<number>;
      }
      interface KInfo {
        hash: number;
        edge: TopoShape;
        gerade: boolean;
        a: Vec3;
        b: Vec3;
        dir: Vec3;
        mitte: Vec3;
        flaechen: number[];
      }

      const flaechen: FInfo[] = [];
      const kantenMap = new Map<number, KInfo>();

      for (let i = 0; i < e.flaeche.unter.length; i++) {
        const origF = e.flaeche.unter[i];
        const rev = origF.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
        const mappedF = kopie.teil(origF);
        const face = rev ? r(oc.TopoDS.Face(r(mappedF.Reversed()))) : r(oc.TopoDS.Face(mappedF));
        const ad = r(new oc.BRepAdaptor_Surface(face, true));
        const st = ad.GetType();
        const props = r(new oc.GProp_GProps());
        oc.BRepGProp.SurfaceProperties(face, props, false, false);
        const cm = r(props.CentreOfMass());
        const fi: FInfo = {
          idx: i,
          tag: e.flaeche.tags[i],
          face,
          rev,
          typ: st === oc.GeomAbs_SurfaceType.GeomAbs_Plane ? "eben" : st === oc.GeomAbs_SurfaceType.GeomAbs_Cylinder ? "zylinder" : "sonstige",
          flaeche: props.Mass() as number,
          mitte: [cm.X(), cm.Y(), cm.Z()],
          kantenHashes: new Set<number>(),
        };
        if (fi.typ === "eben") {
          const pln = r(ad.Plane());
          const d = r(pln.Axis().Direction());
          const xd = r(pln.XAxis().Direction());
          const loc = r(pln.Location());
          const sgn = rev ? -1 : 1;
          fi.n = norm3([d.X() * sgn, d.Y() * sgn, d.Z() * sgn]);
          fi.p = [loc.X(), loc.Y(), loc.Z()];
          fi.xDir = norm3([xd.X(), xd.Y(), xd.Z()]);
        } else if (fi.typ === "zylinder") {
          const cyl = r(ad.Cylinder());
          const ax = r(cyl.Axis());
          const loc = r(ax.Location());
          const dir = r(ax.Direction());
          fi.cylP = [loc.X(), loc.Y(), loc.Z()];
          fi.cylA = norm3([dir.X(), dir.Y(), dir.Z()]);
          fi.cylR = cyl.Radius() as number;
        }
        const exE = explorerHolen(oc, face, T.TopAbs_EDGE);
        try {
          for (; exE.More(); exE.Next()) {
            const ed = r(oc.TopoDS.Edge(r(exE.Current())));
            const h = hash(ed);
            fi.kantenHashes.add(h);
            let ki = kantenMap.get(h);
            if (!ki) {
              const cad = r(new oc.BRepAdaptor_Curve(ed));
              const gerade = cad.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line;
              const p0 = r(cad.Value(cad.FirstParameter()));
              const p1 = r(cad.Value(cad.LastParameter()));
              const a: Vec3 = [p0.X(), p0.Y(), p0.Z()];
              const b: Vec3 = [p1.X(), p1.Y(), p1.Z()];
              ki = {
                hash: h,
                edge: ed,
                gerade,
                a,
                b,
                dir: norm3(sub3(b, a)),
                mitte: [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5],
                flaechen: [],
              };
              kantenMap.set(h, ki);
            }
            if (!ki.flaechen.includes(i)) ki.flaechen.push(i);
          }
        } finally {
          explorerZurueck(oc, exE);
        }
        flaechen.push(fi);
      }

      // Gegenflächen-Abstand für jede ebene Fläche bestimmen
      const gegenAbstand = (f: FInfo): number | null => {
        if (f.typ !== "eben" || !f.n || !f.p) return null;
        let best = Infinity;
        for (const g of flaechen) {
          if (g.idx === f.idx || g.typ !== "eben" || !g.n || !g.p) continue;
          if (skalar(f.n, g.n) > -0.999) continue;
          const d = skalar(sub3(f.mitte, g.p), f.n);
          if (d <= 0.05 || d > 100) continue;
          // Grobe Überlappung: Projektionsabstand der Schwerpunkte darf nicht größer als typische Ausdehnung sein
          const diff = sub3(f.mitte, g.mitte);
          const inEbene = len3(sub3(diff, mul3(f.n, skalar(diff, f.n))));
          const maxR = Math.sqrt(Math.max(f.flaeche, g.flaeche)) * 2.5 + 10;
          if (inEbene > maxR) continue;
          if (d < best) best = d;
        }
        return Number.isFinite(best) ? best : null;
      };

      let refF: FInfo | undefined;
      if (referenzFlaeche !== undefined) {
        refF = flaechen.find((f) => f.tag === referenzFlaeche);
        if (!refF) throw fehler("nicht_gefunden", tr`Referenzfläche ${referenzFlaeche} existiert nicht.`);
        if (refF.typ !== "eben") throw fehler("ungueltige_eingabe", tr("Referenzfläche muss eben sein."));
      } else {
        let bestArea = -1;
        let bestNz = -2;
        for (const f of flaechen) {
          if (f.typ !== "eben" || !f.n) continue;
          const d = gegenAbstand(f);
          if (d === null) continue;
          const tol = 1e-3 * Math.max(1, bestArea, f.flaeche);
          if (f.flaeche > bestArea + tol || (Math.abs(f.flaeche - bestArea) <= tol && f.n[2] > bestNz + 1e-6)) {
            bestArea = f.flaeche;
            bestNz = f.n[2];
            refF = f;
          }
        }
      }
      if (!refF || !refF.n || !refF.xDir) throw fehler("ungueltige_eingabe", tr("Keine geeignete ebene Blechfläche gefunden."));
      const dicke = gegenAbstand(refF);
      if (dicke === null) throw fehler("ungueltige_eingabe", tr("Keine parallele Blech-Gegenfläche gefunden."));

      interface Rahmen2D {
        o3: Vec3;
        u3: Vec3;
        v3: Vec3;
        o2: [number, number];
        u2: [number, number];
        v2: [number, number];
      }
      const mapP = (fm: Rahmen2D, p: Vec3): [number, number] => {
        const d = sub3(p, fm.o3);
        const du = skalar(d, fm.u3), dv = skalar(d, fm.v3);
        return [fm.o2[0] + du * fm.u2[0] + dv * fm.v2[0], fm.o2[1] + du * fm.u2[1] + dv * fm.v2[1]];
      };

      const v0_3 = norm3(kreuz3(refF.n, refF.xDir));
      const u0_3 = norm3(kreuz3(v0_3, refF.n));
      const besuchtEbene = new Map<number, Rahmen2D>();
      const besuchtZyl = new Set<number>();
      besuchtEbene.set(refF.idx, { o3: refF.mitte, u3: u0_3, v3: v0_3, o2: [0, 0], u2: [1, 0], v2: [0, 1] });
      const warteschlange: number[] = [refF.idx];
      const biegelinien: Ergebnisse["blechAbwickeln"]["biegelinien"] = [];
      const biegeStreifen: [number, number][][] = [];

      while (warteschlange.length > 0) {
        const pIdx = warteschlange.shift()!;
        const fp = flaechen[pIdx];
        const fm = besuchtEbene.get(pIdx)!;
        if (!fp.n) continue;

        for (const eh of fp.kantenHashes) {
          const e1 = kantenMap.get(eh);
          if (!e1) continue;
          // Koplanare Nachbarflächen (z. B. nach Fläche teilen) im selben 2D-Rahmen mitnehmen
          for (const coIdx of e1.flaechen) {
            if (coIdx === pIdx || besuchtEbene.has(coIdx)) continue;
            const fc = flaechen[coIdx];
            if (fc.typ === "eben" && fc.n && fc.p && fp.p && skalar(fp.n, fc.n) > 0.999 && Math.abs(skalar(sub3(fc.p, fp.p), fp.n)) < 1e-3) {
              besuchtEbene.set(coIdx, fm);
              warteschlange.push(coIdx);
            }
          }
          if (!e1.gerade) continue;
          const zIdx = e1.flaechen.find((fi) => fi !== pIdx && flaechen[fi].typ === "zylinder");
          if (zIdx === undefined || besuchtZyl.has(zIdx)) continue;
          const fb = flaechen[zIdx];
          if (!fb.cylP || !fb.cylA || fb.cylR === undefined) continue;
          if (Math.abs(skalar(fb.cylA, e1.dir)) < 0.995) continue;

          // Prüfe Biegerichtung (konkav = UP / +1, konvex = DOWN / -1)
          const uv = oc.BRepTools.UVBounds(fb.face, 0, 0, 0, 0) as { UMin: number; UMax: number; VMin: number; VMax: number };
          const uMid = (uv.UMin + uv.UMax) * 0.5;
          const vMid = (uv.VMin + uv.VMax) * 0.5;
          const adZ = r(new oc.BRepAdaptor_Surface(fb.face, false));
          const pMid = r(new oc.gp_Pnt());
          const d1u = r(new oc.gp_Vec());
          const d1v = r(new oc.gp_Vec());
          adZ.D1(uMid, vMid, pMid, d1u, d1v);
          const pm: Vec3 = [pMid.X(), pMid.Y(), pMid.Z()];
          const nZRaw = kreuz3([d1u.X(), d1u.Y(), d1u.Z()], [d1v.X(), d1v.Y(), d1v.Z()]);
          const nZ = mul3(norm3(nZRaw), fb.rev ? -1 : 1);
          const toM = sub3(pm, fb.cylP);
          const radVec = sub3(toM, mul3(fb.cylA, skalar(toM, fb.cylA)));
          const konkav = skalar(nZ, radVec) < 0;
          const vorzeichen = konkav ? 1 : -1;
          const rInnen = konkav ? fb.cylR : Math.max(0, fb.cylR - dicke);
          const alpha = Math.abs(uv.UMax - uv.UMin);
          if (alpha < 1e-3 || alpha > Math.PI + 0.05) continue;

          // Zweite gerade Mantelkante E2 von fb suchen
          let e2: KInfo | undefined;
          let nextIdx: number | undefined;
          for (const zh of fb.kantenHashes) {
            if (zh === eh) continue;
            const cand = kantenMap.get(zh);
            if (!cand || !cand.gerade) continue;
            if (Math.abs(skalar(fb.cylA, cand.dir)) < 0.995) continue;
            const nFi = cand.flaechen.find((fi) => fi !== zIdx && flaechen[fi].typ === "eben");
            if (nFi !== undefined) { e2 = cand; nextIdx = nFi; break; }
          }
          if (!e2 || nextIdx === undefined) continue;
          besuchtZyl.add(zIdx);

          const ba = alpha * (rInnen + kFaktor * dicke);
          const inGrad = vorzeichen * (alpha * 180) / Math.PI;

          // Richtung der Achse entlang e1 in 3D & 2D
          const a1_2 = mapP(fm, e1.a);
          const b1_2 = mapP(fm, e1.b);
          const d2Raw: [number, number] = [b1_2[0] - a1_2[0], b1_2[1] - a1_2[1]];
          const d2Len = Math.hypot(d2Raw[0], d2Raw[1]);
          if (d2Len < 1e-6) continue;
          const d2: [number, number] = [d2Raw[0] / d2Len, d2Raw[1] / d2Len];
          const e1AxisDir = norm3(sub3(e1.b, e1.a));

          // Auswärtsrichtung t1 in Ebene fp in Richtung der Biegung fb
          let t1 = norm3(kreuz3(fp.n, e1AxisDir));
          if (skalar(t1, sub3(pm, e1.mitte)) < 0) t1 = mul3(t1, -1);
          const m1_2 = mapP(fm, e1.mitte);
          const m1Plus_2 = mapP(fm, add3(e1.mitte, t1));
          const q2Raw: [number, number] = [m1Plus_2[0] - m1_2[0], m1Plus_2[1] - m1_2[1]];
          const q2Len = Math.hypot(q2Raw[0], q2Raw[1]);
          const q2: [number, number] = q2Len > 1e-6 ? [q2Raw[0] / q2Len, q2Raw[1] / q2Len] : [-d2[1], d2[0]];

          // Biegelinie in der Mitte des Streifens (BA / 2)
          const blA: [number, number] = [a1_2[0] + q2[0] * (ba * 0.5), a1_2[1] + q2[1] * (ba * 0.5)];
          const blB: [number, number] = [b1_2[0] + q2[0] * (ba * 0.5), b1_2[1] + q2[1] * (ba * 0.5)];
          biegelinien.push({ a: blA, b: blB, winkel: inGrad, radius: rInnen, gestreckteLaenge: ba });

          // Streifen-Polygone mit 1e-3 Überlappung an beiden Kanten für sauberes Fuse
          const eps = 1e-3;
          const pS0: [number, number] = [a1_2[0] - q2[0] * eps, a1_2[1] - q2[1] * eps];
          const pS1: [number, number] = [b1_2[0] - q2[0] * eps, b1_2[1] - q2[1] * eps];
          const pS2: [number, number] = [b1_2[0] + q2[0] * (ba + eps), b1_2[1] + q2[1] * (ba + eps)];
          const pS3: [number, number] = [a1_2[0] + q2[0] * (ba + eps), a1_2[1] + q2[1] * (ba + eps)];
          biegeStreifen.push([pS0, pS1, pS2, pS3]);

          if (!besuchtEbene.has(nextIdx)) {
            const fn = flaechen[nextIdx];
            if (!fn.n) continue;
            const axShift = skalar(sub3(e2.mitte, e1.mitte), e1AxisDir);
            const o2Next: [number, number] = [
              m1_2[0] + d2[0] * axShift + q2[0] * ba,
              m1_2[1] + d2[1] * axShift + q2[1] * ba,
            ];
            let t2 = norm3(kreuz3(fn.n, e1AxisDir));
            if (skalar(t2, sub3(fn.mitte, e2.mitte)) < 0) t2 = mul3(t2, -1);
            besuchtEbene.set(nextIdx, { o3: e2.mitte, u3: e1AxisDir, v3: t2, o2: o2Next, u2: d2, v2: q2 });
            warteschlange.push(nextIdx);
          }
        }
      }

      // Hilfsfunktionen: 2D-Wire aus Kanten einer 3D-Fläche extrahieren & verketten
      const flaeche2d = (pts: readonly [number, number][]): number => {
        let s = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          s += p[0] * q[1] - q[0] * p[1];
        }
        return s * 0.5;
      };

      const wireZu2D = (wire: TopoShape, proj: (p: Vec3) => [number, number]): [number, number][] => {
        const segs: [number, number][][] = [];
        const exE = explorerHolen(oc, wire, T.TopAbs_EDGE);
        try {
          for (; exE.More(); exE.Next()) {
            const ed = r(oc.TopoDS.Edge(r(exE.Current())));
            const cad = r(new oc.BRepAdaptor_Curve(ed));
            const t0 = cad.FirstParameter() as number;
            const t1 = cad.LastParameter() as number;
            const nSeg = cad.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line ? 1 : 32;
            const poly: [number, number][] = [];
            for (let k = 0; k <= nSeg; k++) {
              const tt = t0 + ((t1 - t0) * k) / nSeg;
              const p = r(cad.Value(tt));
              poly.push(proj([p.X(), p.Y(), p.Z()]));
            }
            segs.push(poly);
          }
        } finally {
          explorerZurueck(oc, exE);
        }
        if (!segs.length) return [];
        const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        const zug: [number, number][] = [...segs.shift()!];
        while (segs.length) {
          const ende = zug[zug.length - 1];
          let bestI = 0, bestD = Infinity, rev = false;
          for (let i = 0; i < segs.length; i++) {
            const s = segs[i];
            const d0 = dist(ende, s[0]);
            const d1 = dist(ende, s[s.length - 1]);
            if (d0 < bestD) { bestD = d0; bestI = i; rev = false; }
            if (d1 < bestD) { bestD = d1; bestI = i; rev = true; }
          }
          const next = segs.splice(bestI, 1)[0];
          if (rev) next.reverse();
          zug.push(...next.slice(1));
        }
        const erg: [number, number][] = [];
        for (const p of zug) {
          if (!erg.length || dist(erg[erg.length - 1], p) > 1e-5) erg.push(p);
        }
        if (erg.length >= 2 && dist(erg[0], erg[erg.length - 1]) < 1e-4) erg.pop();
        return erg;
      };

      const polyZuWireXY = (poly: readonly [number, number][], ccw: boolean): TopoShape => {
        const pts = [...poly];
        const a = flaeche2d(pts);
        if (ccw ? a < 0 : a > 0) pts.reverse();
        const mw = r(new oc.BRepBuilderAPI_MakeWire());
        for (let i = 0; i < pts.length; i++) {
          const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
          if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-6) continue;
          const ed = r(new oc.BRepBuilderAPI_MakeEdge(r(new oc.gp_Pnt(p0[0], p0[1], 0)), r(new oc.gp_Pnt(p1[0], p1[1], 0))));
          mw.Add(r(ed.Edge()));
        }
        return r(mw.Wire());
      };

      const zVec = r(new oc.gp_Vec(0, 0, dicke));
      const plattenSolids: TopoShape[] = [];

      for (const [fIdx, fm] of besuchtEbene.entries()) {
        const fp = flaechen[fIdx];
        const outer = r(oc.BRepTools.OuterWire(fp.face));
        const aussen2 = wireZu2D(outer, (p) => mapP(fm, p));
        if (aussen2.length < 3) continue;
        const mf = r(new oc.BRepBuilderAPI_MakeFace(polyZuWireXY(aussen2, true), true));
        const exW = explorerHolen(oc, fp.face, T.TopAbs_WIRE);
        try {
          for (; exW.More(); exW.Next()) {
            const w = r(oc.TopoDS.Wire(r(exW.Current())));
            if (w.IsSame(outer)) continue;
            const loch2 = wireZu2D(w, (p) => mapP(fm, p));
            if (loch2.length >= 3) mf.Add(polyZuWireXY(loch2, false));
          }
        } finally {
          explorerZurueck(oc, exW);
        }
        if (mf.IsDone()) {
          plattenSolids.push(r(r(new oc.BRepPrimAPI_MakePrism(r(mf.Face()), zVec, false, true)).Shape()));
        }
      }
      for (const st of biegeStreifen) {
        const mf = r(new oc.BRepBuilderAPI_MakeFace(polyZuWireXY(st, true), true));
        if (mf.IsDone()) {
          plattenSolids.push(r(r(new oc.BRepPrimAPI_MakePrism(r(mf.Face()), zVec, false, true)).Shape()));
        }
      }
      if (!plattenSolids.length) throw fehler("geometrie_fehlgeschlagen", tr("Blech ließ sich nicht abwickeln."));

      let gesamt: TopoShape = plattenSolids[0];
      for (let i = 1; i < plattenSolids.length; i++) {
        const fuse = r(new oc.BRepAlgoAPI_Fuse(gesamt, plattenSolids[i]));
        fuse.Build(r(new oc.Message_ProgressRange()));
        if (!fuse.IsDone()) throw fehler("geometrie_fehlgeschlagen", tr("Abwicklungs-Flächen konnten nicht vereint werden."));
        gesamt = r(fuse.Shape());
      }
      const unify = r(new oc.ShapeUpgrade_UnifySameDomain(gesamt, true, true, false));
      unify.Build();
      const vereint = unify.Shape();

      // Konturen & Löcher von der oberen Deckfläche (Z ≈ dicke, n ≈ +Z) auslesen
      const aussen: [number, number][][] = [];
      const loecher: [number, number][][] = [];
      const exF = explorerHolen(oc, vereint, T.TopAbs_FACE);
      try {
        for (; exF.More(); exF.Next()) {
          const f = r(oc.TopoDS.Face(r(exF.Current())));
          const ad = r(new oc.BRepAdaptor_Surface(f, true));
          if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) continue;
          const pln = r(ad.Plane());
          const d = r(pln.Axis().Direction());
          const rev = f.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
          const nz = d.Z() * (rev ? -1 : 1);
          const loc = r(pln.Location());
          if (nz < 0.99 || Math.abs(loc.Z() - dicke) > 0.05) continue;
          const ow = r(oc.BRepTools.OuterWire(f));
          const op = wireZu2D(ow, (p) => [p[0], p[1]]);
          if (op.length >= 3) aussen.push(op);
          const exW = explorerHolen(oc, f, T.TopAbs_WIRE);
          try {
            for (; exW.More(); exW.Next()) {
              const w = r(oc.TopoDS.Wire(r(exW.Current())));
              if (w.IsSame(ow)) continue;
              const lp = wireZu2D(w, (p) => [p[0], p[1]]);
              if (lp.length >= 3) loecher.push(lp);
            }
          } finally {
            explorerZurueck(oc, exW);
          }
        }
      } finally {
        explorerZurueck(oc, exF);
      }

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const poly of aussen) {
        for (const [x, y] of poly) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const breite = Number.isFinite(minX) ? maxX - minX : 0;
      const hoehe = Number.isFinite(minY) ? maxY - minY : 0;

      let outHandle: Handle | undefined;
      if (alsKoerper) {
        outHandle = this.neu(alsForm(vereint));
        this.eintrag(outHandle).gueltig = true;
      } else {
        loesen(vereint);
      }

      return {
        dicke,
        kFaktor,
        flaechenAnzahl: besuchtEbene.size + besuchtZyl.size,
        breite,
        hoehe,
        aussen,
        loecher,
        biegelinien,
        ...(outHandle !== undefined && { koerper: outHandle }),
      };
    } finally {
      kopie.ende();
      gc();
    }
  }

  op_einbacken({ handle, matrix }: Anfragen["einbacken"]): Ergebnisse["einbacken"] {
    const oc = this.oc;
    const e = this.eintrag(handle);
    const [r, gc] = lokalGC();
    try {
      const op = r(new oc.BRepBuilderAPI_Transform(e.form.wrapped, r(this.trsf(matrix)), true, false));
      const erg = this.mitHistorie(alsForm(op.Shape()), op, [e], true);
      return { handle: erg.handle, historie: erg.historie };
    } finally {
      gc();
    }
  }

  op_tessellieren({ handle, qualitaet }: Anfragen["tessellieren"]): Ergebnisse["tessellieren"] {
    const e = this.eintrag(handle);
    const g = gemerkt(e);
    const opt = toleranzAus((g.diagonale ??= diagonaleVon(e.form)), qualitaet);
    const geteilt = g.ohneTeilung ? undefined : this.geteiltVernetzen(e, opt);
    if (geteilt) return { ...geteilt, fangpunkte: this.fangpunkte(e), toleranz: opt.tolerance };
    const tagVonHash = (art: UnterArt) => {
      const m = new Map<number, Tag>();
      e[art].unter.forEach((s, i) => m.set(this.oc.ReplicadShapeHasher.HashCode(s, HASH_MAX), e[art].tags[i]));
      return m;
    };
    const fTag = tagVonHash("flaeche"), kTag = tagVonHash("kante");
    const form = e.form as AnyShape & { mesh?: Function; meshEdges?: Function };
    const hatFlaechen = e.flaeche.unter.length > 0;
    const m = hatFlaechen ? (form as never as { mesh(o: object): { vertices: number[]; normals: number[]; triangles: number[]; faceGroups: { start: number; count: number; faceId: number }[] } }).mesh(opt) : { vertices: [], normals: [], triangles: [], faceGroups: [] };
    const k = (form as never as { meshEdges(o: object): { lines: number[]; edgeGroups: { start: number; count: number; edgeId: number }[] } }).meshEdges(opt);
    const kanten = k.edgeGroups.map((g) => ({ tag: kTag.get(g.edgeId) ?? 0, punkte: new Float32Array(polylinie(k.lines, g.start, g.count)) }));
    return {
      positionen: new Float32Array(m.vertices),
      normalen: new Float32Array(m.normals),
      indizes: new Uint32Array(m.triangles),
      flaechen: m.faceGroups.map((g) => ({ tag: fTag.get(g.faceId) ?? 0, start: g.start, anzahl: g.count })),
      kanten,
      fangpunkte: this.fangpunkte(e),
      toleranz: opt.tolerance,
    };
  }

  // ── Anzeige-Netz von Flächen mit vielen Löchern ──────────────────────────────────────────────────────────────
  // BRepMesh braucht für eine Fläche mit n Innenrändern viel Zeit: auf einem Zylindermantel grob n³ (Ø 200 mit 302
  // Löchern: 31 s, fast alles in den beiden Mantelflächen), auf einer ebenen Fläche grob n^1,5 (Lochplatte mit 800
  // Löchern: 15 bis 18 s, fast alles in Ober- und Unterseite). Solche Flächen werden darum nur zum Vernetzen auf einer
  // Kopie geteilt: Zylinderflächen durch Ebenen durch ihre Achse in Sektoren, ebene Flächen durch Ebenen senkrecht zur
  // Fläche in Kacheln (BRepAlgoAPI_Splitter mit orientierten Hüllquadern, gemessen 1,3–1,9 s bei 302 Löchern im Mantel,
  // 0,2–0,5 s bei 400 bis 800 Löchern in der Platte). Die Kopie wird als Ganzes vernetzt (je Teilstück nur ein Teil der
  // Ränder) – Nachbarflächen teilen sich dort jede geteilte Kante, das Netz bleibt an den Teilungsnähten dicht. Jedes
  // Dreieck gehört danach der Ausgangsfläche seines Teilstücks, die Bereiche stehen in der Reihenfolge der Flächen wie
  // auf dem gewöhnlichen Weg; Teilungskanten fallen aus dem Kantenbild, geteilte Kanten werden wieder zu einer
  // Polylinie. Shape, Tags und Historie bleiben unberührt. Lässt sich etwas nicht zuordnen oder scheitert die Teilung,
  // gilt der gewöhnliche Weg (undefined).
  private geteiltVernetzen(e: Eintrag, opt: { tolerance: number; angularTolerance: number }): Omit<Netz, "fangpunkte" | "toleranz"> | undefined {
    const oc = this.oc;
    const hash = (s: TopoShape) => oc.ReplicadShapeHasher.HashCode(s, HASH_MAX) as number;
    const [r, gc] = lokalGC();
    let teiler: TopoShape | undefined;
    let kopie: AnyShape | undefined;
    try {
      const g = gemerkt(e);
      g.schnitte ??= this.schnitteRechnen(e); // hängt nur vom Shape ab, nicht von der Qualität
      if (g.schnitte.length === 0) {
        g.ohneTeilung = true;
        return undefined;
      }
      // Jede Schnittebene als Quadrat, das den ganzen Körper überdeckt
      const box = e.form.boundingBox;
      const [bmin, bmax] = box.bounds as [Vec3, Vec3];
      loesen(box);
      const mitte: Vec3 = [(bmin[0] + bmax[0]) / 2, (bmin[1] + bmax[1]) / 2, (bmin[2] + bmax[2]) / 2];
      const diagonale = Math.hypot(bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]);
      const werkzeuge: TopoShape[] = [];
      for (const s of g.schnitte) {
        const halb = Math.hypot(mitte[0] - s.punkt[0], mitte[1] - s.punkt[1], mitte[2] - s.punkt[2]) + diagonale + 1;
        const ebene = r(new oc.gp_Pln(r(new oc.gp_Pnt(...s.punkt)), r(new oc.gp_Dir(...s.normale))));
        werkzeuge.push(r(r(new oc.BRepBuilderAPI_MakeFace(ebene, -halb, halb, -halb, halb)).Face()));
      }
      // Clear() vor dem Löschen wie in regionen (sonst bleiben die Daten des Algorithmus im Heap)
      teiler = new oc.BRepAlgoAPI_Splitter();
      teiler.SetArguments(r(arrayZuListe(oc, [e.form.wrapped])));
      teiler.SetTools(r(arrayZuListe(oc, werkzeuge)));
      teiler.SetNonDestructive(true);
      teiler.SetUseOBB(true);
      teiler.Build(r(new oc.Message_ProgressRange()));
      if (teiler.HasErrors()) return undefined;
      kopie = alsForm(teiler.Shape());

      // Teilstück (Hash in der Kopie) → Index der Ausgangsfläche bzw. -kante; nicht geteilte stehen unverändert in der Kopie
      const herkunft = (art: UnterArt) => {
        const m = new Map<number, number>();
        e[art].unter.forEach((s, i) => {
          const stuecke = listeZuArray(oc, teiler.Modified(s));
          if (stuecke.length === 0) m.set(hash(s), i);
          for (const t of stuecke) {
            m.set(hash(t), i);
            loesen(t);
          }
        });
        return m;
      };
      const flaecheVon = herkunft("flaeche"), kanteVon = herkunft("kante");
      // Schnittflächen im Inneren (Stücke der Ebenen zwischen den Teilstücken) gehören nicht zum Netz
      const schnitt = new Set<number>();
      for (const w of werkzeuge) {
        const stuecke = listeZuArray(oc, teiler.Modified(w));
        for (const t of stuecke) {
          schnitt.add(hash(t));
          loesen(t);
        }
      }

      const m = (kopie as never as { mesh(o: object): { vertices: number[]; normals: number[]; triangles: number[]; faceGroups: { start: number; count: number; faceId: number }[] } }).mesh(opt);
      const gruppen: { start: number; count: number }[][] = e.flaeche.unter.map(() => []);
      for (const g of m.faceGroups) {
        const i = flaecheVon.get(g.faceId);
        if (i === undefined && schnitt.has(g.faceId)) continue;
        if (i === undefined) return undefined;
        gruppen[i].push(g);
      }
      let gesamt = 0;
      for (const gs of gruppen) for (const g of gs) gesamt += g.count;
      const indizes = new Uint32Array(gesamt);
      const flaechen: Netz["flaechen"] = [];
      let pos = 0;
      gruppen.forEach((gs, i) => {
        if (gs.length === 0) return;
        const start = pos;
        for (const g of gs) for (let j = g.start; j < g.start + g.count; j++) indizes[pos++] = m.triangles[j];
        flaechen.push({ tag: e.flaeche.tags[i], start, anzahl: pos - start });
      });

      const k = (kopie as never as { meshEdges(o: object): { lines: number[]; edgeGroups: { start: number; count: number; edgeId: number }[] } }).meshEdges(opt);
      const stuecke: number[][][] = e.kante.unter.map(() => []);
      for (const g of k.edgeGroups) {
        const i = kanteVon.get(g.edgeId);
        if (i === undefined) continue; // Teilungskante
        stuecke[i].push(polylinie(k.lines, g.start, g.count));
      }
      const kanten: Netz["kanten"] = [];
      for (let i = 0; i < stuecke.length; i++) {
        if (stuecke[i].length === 0) continue;
        const kette = stuecke[i].length === 1 ? stuecke[i][0] : kanteVerketten(stuecke[i], this.kantenAnfang(e.kante.unter[i]));
        if (!kette) return undefined;
        kanten.push({ tag: e.kante.tags[i], punkte: new Float32Array(kette) });
      }
      return { positionen: new Float32Array(m.vertices), normalen: new Float32Array(m.normals), indizes, flaechen, kanten };
    } catch (x) {
      if (istAbsturz(x)) throw x;
      ausnahmeText(oc, x); // gibt eine OpenCascade-Ausnahme frei; danach der gewöhnliche Weg
      return undefined;
    } finally {
      // Die Kopie teilt sich ungeteilte Flächen und Kanten mit dem Körper: ohne Clean hielte jede Kante ein Polygon auf
      // das Netz der neuen Teilstücke fest, bei jedem Vernetzen ein weiteres, solange der Körper lebt
      if (kopie) oc.BRepTools.Clean(kopie.wrapped, true);
      loesen(kopie);
      if (teiler) {
        builderAblegen(oc, teiler); // Clear allein ließe Ergebnis und Operanden im Rechner liegen
        loesen(teiler);
      }
      gc();
    }
  }

  // Für Tests (loecher-budget-test): die Ebenen, mit denen tessellieren diesen Körper zum Vernetzen teilt, leer ohne
  // Teilung – so lässt sich die Teilung am Wert prüfen statt an der Zeit. Gemerkt wie in geteiltVernetzen; kein Teil des
  // Protokolls.
  teilungsEbenen(handle: Handle): Schnitt[] {
    const e = this.eintrag(handle);
    const g = gemerkt(e);
    g.schnitte ??= this.schnitteRechnen(e);
    return structuredClone(g.schnitte);
  }

  // Schnittebenen zum Vernetzen (siehe geteiltVernetzen), leer, wenn keine Fläche geteilt werden muss.
  // Zylinderflächen ab TEILUNG_AB_RAENDER Innenrändern: je Achse sektoren/2 Ebenen durch die Achse, um einen halben
  // Sektor gegen die Naht (u = 0) versetzt; dieselbe Achse nur einmal (Außen- und Innenmantel).
  // Ebene Flächen ab TEILUNG_EBEN_AB Innenrändern: parallele Flächen bilden eine Gruppe (Ober- und Unterseite einer
  // Platte teilen sich die Schnitte), Richtungen sind die Achsen der Ebene mit den meisten Rändern (sie folgen der Lage
  // der Fläche, auch schräg im Raum). Kacheln je Richtung aus Randzahl und Seitenverhältnis (gu · gv ≈ Ränder /
  // RAENDER_JE_KACHEL, gu : gv ≈ Breite : Höhe), die Lagen aus den Hüllen der Ränder im Parameterraum (schnittLagen).
  private schnitteRechnen(e: Eintrag): Schnitt[] {
    const oc = this.oc;
    const S = oc.GeomAbs_SurfaceType;
    const [r, gc] = lokalGC();
    try {
      const box = e.form.boundingBox;
      const [bmin, bmax] = box.bounds as [Vec3, Vec3];
      loesen(box);
      const mitte: Vec3 = [(bmin[0] + bmax[0]) / 2, (bmin[1] + bmax[1]) / 2, (bmin[2] + bmax[2]) / 2];
      const achsen: { o: Vec3; d: Vec3; x: Vec3; y: Vec3; sektoren: number }[] = [];
      const ebenen: { f: TopoShape; o: Vec3; d: Vec3; x: Vec3; y: Vec3; raender: number }[] = [];
      for (const f of e.flaeche.unter) {
        const raender = drahtZahl(oc, f) - 1;
        if (raender < Math.min(TEILUNG_AB_RAENDER, TEILUNG_EBEN_AB)) continue;
        const a = r(new oc.BRepAdaptor_Surface(r(oc.TopoDS.Face(f)), true));
        const typ = a.GetType();
        if (typ === S.GeomAbs_Cylinder && raender >= TEILUNG_AB_RAENDER) {
          const lage = r(r(a.Cylinder()).Position());
          const o = pnt(r(lage.Location())), d = pnt(r(lage.Direction())), x = pnt(r(lage.XDirection())), y = pnt(r(lage.YDirection()));
          const sektoren = Math.min(SEKTOREN_MAX, 2 * Math.ceil(raender / (2 * RAENDER_JE_SEKTOR)));
          const abstand = (q: { o: Vec3; d: Vec3 }) => Math.hypot(...kreuz(q.d, [o[0] - q.o[0], o[1] - q.o[1], o[2] - q.o[2]]));
          const gleich = achsen.find((q) => Math.abs(Math.abs(skalar(q.d, d)) - 1) < 1e-9 && abstand(q) < 1e-6);
          if (gleich) gleich.sektoren = Math.max(gleich.sektoren, sektoren);
          else achsen.push({ o, d, x, y, sektoren });
        } else if (typ === S.GeomAbs_Plane && raender >= TEILUNG_EBEN_AB) {
          const lage = r(r(a.Plane()).Position());
          ebenen.push({ f, o: pnt(r(lage.Location())), d: pnt(r(lage.Direction())), x: pnt(r(lage.XDirection())), y: pnt(r(lage.YDirection())), raender });
        }
      }
      const schnitte: Schnitt[] = [];
      for (const q of achsen) {
        const t = skalar([mitte[0] - q.o[0], mitte[1] - q.o[1], mitte[2] - q.o[2]], q.d);
        const fuss: Vec3 = [q.o[0] + t * q.d[0], q.o[1] + t * q.d[1], q.o[2] + t * q.d[2]];
        for (let i = 0; i < q.sektoren / 2; i++) {
          const phi = Math.PI / q.sektoren + (2 * Math.PI * i) / q.sektoren;
          schnitte.push({ punkt: fuss, normale: norm([0, 1, 2].map((j) => -Math.sin(phi) * q.x[j] + Math.cos(phi) * q.y[j]) as Vec3) });
        }
      }
      // Gruppen paralleler ebener Flächen, die Fläche mit den meisten Rändern zuerst
      ebenen.sort((p, q) => q.raender - p.raender);
      const gruppen: (typeof ebenen)[] = [];
      for (const p of ebenen) {
        const gr = gruppen.find((g) => Math.abs(Math.abs(skalar(g[0].d, p.d)) - 1) < 1e-9);
        if (gr) gr.push(p);
        else gruppen.push([p]);
      }
      for (const gr of gruppen) {
        const richtungen = [gr[0].x, gr[0].y];
        // Abschnitte auf beiden Richtungen: Hülle eines Drahts im Parameterraum (u, v) der Ebene, ihre vier Ecken auf die
        // Richtung gelegt (bei Ebenen ist (u, v) ↦ o + u·x + v·y genau)
        const raender: [number, number][][] = [[], []];
        const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
        for (const p of gr) {
          const flaeche = r(oc.TopoDS.Face(p.f));
          const aussen = r(oc.BRepTools.OuterWire(flaeche));
          const ex = explorerHolen(oc, flaeche, oc.TopAbs_ShapeEnum.TopAbs_WIRE);
          try {
            for (; ex.More(); ex.Next()) {
              const draht = r(oc.TopoDS.Wire(r(ex.Current())));
              const b = oc.BRepTools.UVBounds(flaeche, draht, 0, 0, 0, 0) as { UMin: number; UMax: number; VMin: number; VMax: number };
              const istAussen = draht.IsSame(aussen) as boolean;
              richtungen.forEach((a, k) => {
                const o = skalar(p.o, a), ux = skalar(p.x, a), vy = skalar(p.y, a);
                const werte = [b.UMin * ux + b.VMin * vy, b.UMax * ux + b.VMin * vy, b.UMin * ux + b.VMax * vy, b.UMax * ux + b.VMax * vy];
                const von = o + Math.min(...werte), bis = o + Math.max(...werte);
                if (istAussen) {
                  lo[k] = Math.min(lo[k], von);
                  hi[k] = Math.max(hi[k], bis);
                } else raender[k].push([von, bis]);
              });
            }
          } finally {
            explorerZurueck(oc, ex);
          }
        }
        if (!(hi[0] > lo[0] && hi[1] > lo[1])) continue;
        const kacheln = gr[0].raender / RAENDER_JE_KACHEL, seiten = (hi[0] - lo[0]) / (hi[1] - lo[1]);
        const begrenzt = (x: number) => Math.min(KACHELN_JE_RICHTUNG_MAX, Math.max(1, Math.round(x)));
        const gu = begrenzt(Math.sqrt(kacheln * seiten)), gv = begrenzt(kacheln / gu);
        richtungen.forEach((a, k) => {
          for (const lage of schnittLagen(raender[k], lo[k], hi[k], k === 0 ? gu : gv)) {
            const t = lage - skalar(mitte, a);
            schnitte.push({ punkt: [mitte[0] + t * a[0], mitte[1] + t * a[1], mitte[2] + t * a[2]], normale: norm(a) });
          }
        });
      }
      return schnitte;
    } finally {
      gc();
    }
  }

  private fangpunkte(e: Eintrag): Netz["fangpunkte"] {
    const g = gemerkt(e);
    g.fangpunkte ??= this.fangpunkteRechnen(e);
    return structuredClone(g.fangpunkte);
  }
  // Ein Adapter je Kante, die Punkte über D0 in einen Puffer – dieselben Werte wie über replicads Kantenhülle (startPoint,
  // endPoint, pointAt, isClosed) und kreisVon, aber ohne deren Objekte ohne Destruktor (je Kante rund zehn: Kopien der
  // Kante, Punkte, Vektoren, Kreis und Achse). Gerechnet wird einmal je Shape; an einem je Zyklus neu gelesenen Körper
  // blieben so rund 500 Byte je Kante liegen (Lochplatte mit 444 Kanten: 222 KB).
  private fangpunkteRechnen(e: Eintrag): Netz["fangpunkte"] {
    const oc = this.oc;
    const aus: Netz["fangpunkte"] = [];
    const gesehen = new Set<string>();
    // Math.round statt toFixed: −0,0000000001 und 0 sind derselbe Punkt (Kegelspitze auf der Achse)
    const schluessel = (p: Vec3) => p.map((v) => Math.round(v * 1e6)).join(",");
    e.kante.unter.forEach((s, i) => {
      const k = oc.TopoDS.Edge(s);
      try {
        const a = new oc.BRepAdaptor_Curve(k);
        try {
          const tag = e.kante.tags[i];
          const u0 = a.FirstParameter() as number, u1 = a.LastParameter() as number;
          for (const p of [kurvenPunkt(oc, a, u0), kurvenPunkt(oc, a, u1)]) {
            if (gesehen.has(schluessel(p))) continue;
            gesehen.add(schluessel(p));
            aus.push({ art: "ecke", p, tag });
          }
          // Entartete Kante (Kegelspitze, Kugelpol): nur ihre Ecke zählt – wie in fwkern; ebenso kein Zentrum
          const entartet = oc.BRep_Tool.Degenerated(k) as boolean;
          if (!a.IsClosed() && !entartet) aus.push({ art: "kantenmitte", p: kurvenPunkt(oc, a, u0 + (u1 - u0) * 0.5), tag });
          if (!entartet && a.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle) {
            // Mittelpunkt genau wie kreisVon (Kreis des Adapters); Kreis und Punkt kosten zusammen rund 150 Byte
            const kreis = a.Circle(), mitte = kreis.Location();
            aus.push({ art: "zentrum", p: pnt(mitte), tag });
            loesen(mitte);
            loesen(kreis);
          }
        } finally {
          loesen(a);
        }
      } finally {
        loesen(k);
      }
    });
    return aus;
  }

  // Anfangspunkt einer Kante wie replicads startPoint (Wert am ersten Parameter), mit eigenem Adapter und Puffer
  private kantenAnfang(s: TopoShape): Vec3 {
    const oc = this.oc;
    const k = oc.TopoDS.Edge(s);
    try {
      const a = new oc.BRepAdaptor_Curve(k);
      try {
        return kurvenPunkt(oc, a, a.FirstParameter());
      } finally {
        loesen(a);
      }
    } finally {
      loesen(k);
    }
  }

  // Punkt und äußere Normale (mit Orientierung der Fläche, nicht normiert) in der Mitte des Parameterbereichs – wie
  // replicads pointOnSurface(0.5, 0.5) und normalAt(), aber ohne BRepGProp_Face: das ist im WASM-Build kein transientes
  // Objekt, delete() gibt es nicht frei, und sein Adapter hielte die Fläche samt Kanten fest, auch nach dem Freigeben
  // des Körpers. BRepAdaptor_Surface ist transient und räumt auf.
  private mitteUndNormale(f: TopoShape): { p: Vec3; n: Vec3 } {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const flaeche = r(oc.TopoDS.Face(f));
      const b = oc.BRepTools.UVBounds(flaeche, 0, 0, 0, 0) as { UMin: number; UMax: number; VMin: number; VMax: number };
      const a = r(new oc.BRepAdaptor_Surface(flaeche, false));
      const q = r(new oc.gp_Pnt()), du = r(new oc.gp_Vec()), dv = r(new oc.gp_Vec());
      a.D1((b.UMin + b.UMax) / 2, (b.VMin + b.VMax) / 2, q, du, dv);
      const n = kreuz([du.X(), du.Y(), du.Z()], [dv.X(), dv.Y(), dv.Z()]);
      const umgekehrt = flaeche.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      return { p: pnt(q), n: umgekehrt ? [-n[0], -n[1], -n[2]] : n };
    } finally {
      gc();
    }
  }
  private normale(f: TopoShape): Vec3 {
    return this.mitteUndNormale(f).n;
  }
  // Zylinderfläche umschließt Luft (Bohrung): die Außennormale (mit Orientierung) zeigt zur Achse – wie fwkern
  private zylinderBohrung(f: TopoShape, c0: Vec3, a: Vec3): boolean {
    const { p, n } = this.mitteUndNormale(f);
    const t = skalar([p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]], a);
    return skalar(n, [p[0] - c0[0] - a[0] * t, p[1] - c0[1] - a[1] * t, p[2] - c0[2] - a[2] * t]) < 0;
  }

  op_info({ handle, frisch }: Anfragen["info"]): Ergebnisse["info"] {
    // frisch: am Gemerkten vorbei rechnen – nur so fällt auf, wenn eine Anfrage ein Eingabe-Shape doch verändert hat
    if (frisch) return this.infoRechnen(handle, true);
    const g = gemerkt(this.eintrag(handle));
    g.info ??= this.infoRechnen(handle);
    return structuredClone(g.info);
  }
  // Ohne replicads Hüllen: je Fläche und Kante ein Adapter, Inhalte und Längen über einen GProp_GProps-Puffer, Punkte und
  // Ableitungen über D0 und D1 in Puffer (infoPufferHolen) – dieselben Aufrufe in OpenCascade wie über geomType, length,
  // startPoint, endPoint, pointAt, measureVolume, measureArea und boundingBox, also dieselben Werte. Deren Objekte ohne
  // Destruktor (siehe loesen) kosteten je Kante rund 450 Byte und je ebener Fläche rund 300; eigene Teilform-Hüllen
  // (alsForm) hielten zudem ihre Teilform samt Geometrie fest, bis sie gelöst wurden – replicads Finalizer ruft nur
  // delete(). info ist je Shape gemerkt, das zählt also bei jedem neu gelesenen Körper und bei info { frisch } (vertrag-test
  // „Speicher je info an frisch gelesenen Körpern“). Ohne Puffer-Variante bleiben die TopoDS-Kopie je Teilform (16 Byte),
  // der Schwerpunkt je Fläche (32) und die gp-Objekte je Kreis, Zylinder und Kugel (rund 230 bzw. 150).
  private infoRechnen(handle: Handle, frisch = false): Info {
    const oc = this.oc;
    const e = this.eintrag(handle);
    const typ = e.form.wrapped.ShapeType();
    const T = oc.TopAbs_ShapeEnum;
    const art: Info["art"] = typ === T.TopAbs_SOLID || typ === T.TopAbs_COMPSOLID || typ === T.TopAbs_COMPOUND ? "koerper" : typ === T.TopAbs_FACE || typ === T.TopAbs_SHELL ? "flaeche" : typ === T.TopAbs_EDGE || typ === T.TopAbs_WIRE ? "kurve" : "sonstige";
    let koerper = 0;
    const ex = explorerHolen(oc, e.form.wrapped, T.TopAbs_SOLID);
    try {
      for (; ex.More(); ex.Next()) koerper++;
    } finally {
      explorerZurueck(oc, ex);
    }
    const pu = infoPufferHolen(oc);
    // Leere Ergebnisse (z. B. „schneiden“ ohne Überlappung) haben keinen Hüllquader – OCCT wirft dann
    const leer = e.flaeche.unter.length === 0 && e.kante.unter.length === 0;
    let min: Vec3 = [0, 0, 0], max: Vec3 = [0, 0, 0];
    if (!leer) {
      // wie replicads boundingBox und bounds (CornerMin/CornerMax, Lücke eingerechnet), aber ohne neuen Quader und neue
      // Ecken; ein leerer Quader wirft wie bisher in CornerMin
      const box = pu.huelle;
      box.SetVoid();
      oc.BRepBndLib.AddOptimal(e.form.wrapped, box, false, false);
      if (box.IsVoid()) loesen(box.CornerMin());
      min = [box.GetXMin(), box.GetYMin(), box.GetZMin()];
      max = [box.GetXMax(), box.GetYMax(), box.GetZMax()];
    }
    const gueltig = leer || this.gueltig(e, frisch);
    const flaechen = e.flaeche.unter.map((s, i) => this.flaechenInfo(s, e.flaeche.tags[i], pu));
    const kanten = e.kante.unter.map((s, i) => this.kantenInfo(s, e.kante.tags[i], pu));
    // wie replicads measureVolume und measureArea
    const g = pu.eigenschaften;
    let volumen = 0, flaeche = 0;
    if (art === "koerper" && !leer) {
      oc.BRepGProp.VolumeProperties(e.form.wrapped, g, false, false, false);
      volumen = g.Mass();
    }
    if ((art === "koerper" || art === "flaeche") && !leer) {
      oc.BRepGProp.SurfaceProperties(e.form.wrapped, g, false, false);
      flaeche = g.Mass();
    }
    return { art, volumen, flaeche, min, max, gueltig, koerper, flaechen, kanten };
  }

  // Fläche für info: Inhalt und Schwerpunkt aus einem Integral wie fwkern (replicads `center` integriert ein zweites Mal,
  // adaptiv auf 1e-7 – bei 50 000 Flächen der größte Teil von `info`); bei ebenen die Normale, bei Zylinder, Kegel und
  // Kugel Achse bzw. Mittelpunkt und Radius
  private flaechenInfo(s: TopoShape, tag: Tag, pu: InfoPuffer): FlaechenInfo {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const f = r(oc.TopoDS.Face(s));
      // ohne Einschränkung auf den Rand wie replicads geomType und mitteUndNormale
      const a = r(new oc.BRepAdaptor_Surface(f, false));
      const t = flaechenTyp(oc, a.GetType());
      oc.BRepGProp.SurfaceProperties(s, pu.eigenschaften, false, false);
      const sp = r(pu.eigenschaften.CentreOfMass());
      const info: FlaechenInfo = { tag, typ: t, flaeche: pu.eigenschaften.Mass(), mitte: pnt(sp) };
      if (t === "eben") {
        const n = norm(this.mitteUndNormaleIn(f, a, pu).n);
        info.ebene = { ursprung: info.mitte, normale: n, xRichtung: ebenenX(n) };
      } else if (t === "zylinder" || t === "kugel" || t === "kegel") {
        // Achse, Mittelpunkt und Radius wie bisher aus einem Adapter mit Einschränkung auf den Rand (der Kegel braucht
        // dessen v-Bereich)
        const ar = r(new oc.BRepAdaptor_Surface(f, true));
        if (t === "zylinder") {
          const z = r(ar.Cylinder()), ax = r(z.Axis());
          info.achse = { punkt: pnt(r(ax.Location())), richtung: pnt(r(ax.Direction())), radius: z.Radius() };
          info.achse.bohrung = this.bohrungIn(f, a, pu, info.achse.punkt, norm(info.achse.richtung));
        } else if (t === "kegel") {
          const punkt = (u: number, v: number): Vec3 => {
            ar.D0(u, v, pu.p);
            return pnt(pu.p);
          };
          const achse = kegelAchse(punkt, ar.FirstVParameter(), ar.LastVParameter());
          if (achse) info.achse = achse;
        } else {
          const k = r(ar.Sphere());
          info.kugel = { mitte: pnt(r(k.Location())), radius: k.Radius() };
        }
      }
      return info;
    } finally {
      gc();
    }
  }

  // Punkt und äußere Normale in der Mitte des Parameterbereichs wie mitteUndNormale, aber mit dem Adapter der Fläche
  // und den Puffern von info statt je Fläche eines neuen Punkts und zweier Vektoren
  private mitteUndNormaleIn(f: TopoShape, a: TopoShape, pu: InfoPuffer): { p: Vec3; n: Vec3 } {
    const oc = this.oc;
    const b = oc.BRepTools.UVBounds(f, 0, 0, 0, 0) as { UMin: number; UMax: number; VMin: number; VMax: number };
    a.D1((b.UMin + b.UMax) / 2, (b.VMin + b.VMax) / 2, pu.p, pu.du, pu.dv);
    const n = kreuz(pnt(pu.du), pnt(pu.dv));
    const umgekehrt = f.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
    return { p: pnt(pu.p), n: umgekehrt ? [-n[0], -n[1], -n[2]] : n };
  }
  // Bohrung wie zylinderBohrung (die Außennormale zeigt zur Achse), mit mitteUndNormaleIn
  private bohrungIn(f: TopoShape, a: TopoShape, pu: InfoPuffer, c0: Vec3, d: Vec3): boolean {
    const { p, n } = this.mitteUndNormaleIn(f, a, pu);
    const t = skalar([p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]], d);
    return skalar(n, [p[0] - c0[0] - d[0] * t, p[1] - c0[1] - d[1] * t, p[2] - c0[2] - d[2] * t]) < 0;
  }

  // Kante für info: Typ, Länge, Anfang, Ende und Mitte des Parameterbereichs wie replicads geomType, length, startPoint,
  // endPoint und pointAt(0.5), dazu der Kreis
  private kantenInfo(s: TopoShape, tag: Tag, pu: InfoPuffer): KantenInfo {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const k = r(oc.TopoDS.Edge(s));
      const a = r(new oc.BRepAdaptor_Curve(k));
      // Entartete Kanten (Kegelspitze, Kugelpol): „sonstige“, Länge 0, kein Kreis – wie fwkern
      const entartet = oc.BRep_Tool.Degenerated(k) as boolean;
      const kurve = entartet ? undefined : a.GetType();
      let laenge = 0;
      if (!entartet) {
        oc.BRepGProp.LinearProperties(k, pu.eigenschaften, true, false);
        laenge = pu.eigenschaften.Mass();
      }
      const u0 = a.FirstParameter() as number, u1 = a.LastParameter() as number;
      const info: KantenInfo = { tag, typ: entartet ? "sonstige" : kantenTyp(oc, kurve), laenge, a: kurvenPunkt(oc, a, u0), b: kurvenPunkt(oc, a, u1), mitte: kurvenPunkt(oc, a, u0 + (u1 - u0) * 0.5) };
      if (kurve === oc.GeomAbs_CurveType.GeomAbs_Circle) {
        const c = r(a.Circle()), ax = r(c.Axis());
        info.kreis = { mitte: pnt(r(c.Location())), normale: pnt(r(ax.Direction())), radius: c.Radius() };
      }
      return info;
    } finally {
      gc();
    }
  }

  // Ecke an p wie makeVertex von replicad; alle Objekte gehören r
  private ecke(p: Vec3, r: Aufraeumer): TopoShape {
    return r(r(new this.oc.BRepBuilderAPI_MakeVertex(r(new this.oc.gp_Pnt(p[0], p[1], p[2])))).Vertex());
  }
  private messZiel(z: MessZiel, r: Aufraeumer): TopoShape {
    if ("punkt" in z) return this.ecke(z.punkt, r);
    const e = this.eintrag(z.handle);
    return z.tag ? this.teilform(e, z.tag).s : e.form.wrapped;
  }

  op_huelle({ handle, matrix }: Anfragen["huelle"]): Ergebnisse["huelle"] {
    const e = this.eintrag(handle);
    const g = gemerkt(e);
    // erst prüfen, dann nachschlagen: eine ungültige Matrix darf keine gemerkte Hülle treffen; „ohne Matrix“ hat einen
    // eigenen Schlüssel (leere Matrix und keine wären sonst gleich)
    if (matrix) matrixPruefen(matrix);
    const schluessel = matrix ? `m:${matrix.join(",")}` : "ohne";
    const da = g.huelle?.get(schluessel);
    if (da) return { min: [...da.min], max: [...da.max] };
    const h = this.huelleRechnen(e, matrix);
    g.huelle ??= new Map();
    if (g.huelle.size >= HUELLEN_GEMERKT) g.huelle.delete(g.huelle.keys().next().value!);
    g.huelle.set(schluessel, h);
    return { min: [...h.min], max: [...h.max] };
  }
  private huelleRechnen(e: Eintrag, matrix: Anfragen["huelle"]["matrix"]): Ergebnisse["huelle"] {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const form = matrix ? r(r(new oc.BRepBuilderAPI_Transform(e.form.wrapped, r(this.trsf(matrix)), false, false)).Shape()) : e.form.wrapped;
      const box = r(new oc.Bnd_Box());
      oc.BRepBndLib.AddOptimal(form, box, false, false);
      if (box.IsVoid()) return { min: [0, 0, 0], max: [0, 0, 0] };
      return { min: pnt(r(box.CornerMin())), max: pnt(r(box.CornerMax())) };
    } finally {
      gc();
    }
  }

  // Messungen sind reine Funktionen unveränderlicher Shapes (Handle-Nummern kommen nie zweimal vor): gleiche Anfrage,
  // gleiches Ergebnis – gemerkt, weil jede Rechnung Speicher im WASM-Heap liegen lässt (siehe loesen). Unbekannte Handles
  // und Tags melden sich vorher wie sonst.
  private messungen = new Map<string, Ergebnisse["messen"]>();
  op_messen({ a, b }: Anfragen["messen"]): Ergebnisse["messen"] {
    for (const z of [a, b]) if (z && !("punkt" in z)) {
      const e = this.eintrag(z.handle);
      if (z.tag) this.teilform(e, z.tag);
    }
    const merkbar = [a, b].every((z) => z && (!("punkt" in z) || istVec3(z.punkt)));
    const schluessel = merkbar ? JSON.stringify([a, b]) : "";
    const da = merkbar ? this.messungen.get(schluessel) : undefined;
    if (da) return structuredClone(da);
    const m = this.messenRechnen(a, b);
    if (merkbar) {
      if (this.messungen.size >= MESSUNGEN_GEMERKT) this.messungen.delete(this.messungen.keys().next().value!);
      this.messungen.set(schluessel, structuredClone(m));
    }
    return m;
  }
  // Zwei Abstandsrechner für messen (der zweite für die Innen-Prüfung, während der erste sein Ergebnis noch trägt),
  // einmal je Kern angelegt: ein neuer BRepExtrema_DistShapeShape je Messung ließ seinen Speicher im Heap (siehe loesen,
  // ~9 KB je ungemerkter Messung gegen einen Punkt). Laden und Rechnen wie im Konstruktor (LoadS1, LoadS2, Perform).
  private messRechnerListe: OC[] = [];
  private messRechner(i: number, s1: TopoShape, s2: TopoShape): OC {
    const d = (this.messRechnerListe[i] ??= new this.oc.BRepExtrema_DistShapeShape());
    d.LoadS1(s1);
    d.LoadS2(s2);
    d.Perform(this.fortschritt());
    return d;
  }
  private messenRechnen(a: MessZiel, b: MessZiel): Ergebnisse["messen"] {
    const oc = this.oc;
    const [r, gc] = lokalGC();
    try {
      const fa = this.messZiel(a, r), fb = this.messZiel(b, r);
      const d = this.messRechner(0, fa, fb);
      if (!d.IsDone() || d.NbSolution() < 1) throw fehler("geometrie_fehlgeschlagen", tr("Abstand ließ sich nicht bestimmen"));
      const pa = pnt(r(d.PointOnShape1(1))), pb = pnt(r(d.PointOnShape2(1)));
      if (d.InnerSolution()) return { abstand: 0, pa, pb, innen: true };
      // Wie fwkern (inspect.cpp): OCCT prüft „liegt ein Teil im anderen“ nur bei SOLID als oberster Form – Ergebnisse
      // von boolean, rundung, fase und Importe sind COMPOUNDs. Deshalb je Volumenkörper eines ganzen Handles: die
      // Eckpunkte des anderen Ziels, die in seiner Hülle liegen, als Verbund gegen den Körper messen – OCCT meldet
      // dann selbst die innere Lösung.
      const T = oc.TopAbs_ShapeEnum;
      const innen = (z: MessZiel, koerper: TopoShape, anderes: TopoShape): Vec3 | null => {
        if ("punkt" in z || z.tag || koerper.ShapeType() !== T.TopAbs_COMPOUND) return null;
        const punkte: Vec3[] = [];
        const gesehen = new Set<string>();
        const ev = r(new oc.TopExp_Explorer(anderes, T.TopAbs_VERTEX, T.TopAbs_SHAPE));
        for (; ev.More(); ev.Next()) {
          const p = pnt(r(oc.BRep_Tool.Pnt(r(oc.TopoDS.Vertex(r(ev.Current()))))));
          const k = p.join(",");
          if (!gesehen.has(k)) gesehen.add(k), punkte.push(p);
        }
        const ek = r(new oc.TopExp_Explorer(koerper, T.TopAbs_SOLID, T.TopAbs_SHAPE));
        for (; ek.More(); ek.Next()) {
          const k = r(ek.Current());
          const box = r(new oc.Bnd_Box());
          oc.BRepBndLib.Add(k, box, false);
          if (box.IsVoid()) continue;
          const nah = punkte.filter((p) => {
            const g = new oc.gp_Pnt(p[0], p[1], p[2]);
            const aus = box.IsOut(g);
            loesen(g);
            return !aus;
          });
          if (!nah.length) continue;
          // wie makeCompound(makeVertex …) von replicad, nur ohne dessen Hüllen und Zwischenobjekte
          const bau = r(new oc.TopoDS_Builder()), verbund = r(new oc.TopoDS_Compound());
          bau.MakeCompound(verbund);
          for (const p of nah) bau.Add(verbund, this.ecke(p, r));
          const di = this.messRechner(1, k, verbund);
          if (di.IsDone() && di.NbSolution() > 0 && di.InnerSolution()) return pnt(r(di.PointOnShape2(1)));
        }
        return null;
      };
      const treffer = d.Value() > 1e-6 ? (innen(a, fa, fb) ?? innen(b, fb, fa)) : null;
      if (treffer) return { abstand: 0, pa: treffer, pb: treffer, innen: true };
      return { abstand: d.Value(), pa, pb };
    } finally {
      for (const x of this.messRechnerListe) {
        x.LoadS1(this.leer());
        x.LoadS2(this.leer());
      }
      gc();
    }
  }

  op_schreiben({ handle, format }: Anfragen["schreiben"]): Ergebnisse["schreiben"] {
    if (format && format !== "brep-text" && format !== "brep-bin") throw fehler("nicht_unterstuetzt", tr`Der WASM-Kern schreibt brep-text und brep-bin, nicht ${format}`);
    const e = this.eintrag(handle);
    const tags = { flaechenTags: [...e.flaeche.tags], kantenTags: [...e.kante.tags] };
    if (format !== "brep-bin") return { daten: new TextEncoder().encode(e.form.serialize()), format: "brep-text", ...tags };
    // brep-bin baut eine Kopie (siehe brepBinSchreiben), die BRepBuilderAPI_Transform ohne Destruktor für immer hält –
    // darum einmal je Shape; der Text-Weg legt nichts an
    const g = gemerkt(e);
    g.schreiben ??= new Map();
    let daten = g.schreiben.get("brep-bin");
    if (!daten) g.schreiben.set("brep-bin", (daten = this.brepBinSchreiben(e.form)));
    return { daten: daten.slice(), format: "brep-bin", ...tags };
  }

  // brep-bin wie fwkern ohne Dreiecksnetz (Vorrat für den Ersatz-Worker, client.ts). Nach
  // `tessellieren` trägt ein Shape sein Netz, und jede Operation erbt es an unveränderten Flächen – BinTools schriebe es
  // mit (gemessen: Platte mit 100 Löchern 4,4 MB statt 104 KB), die Überladung ohne Netz ist im WASM-Build nicht gebunden.
  // Darum eine Kopie ohne Netz (BRepBuilderAPI_Transform mit Einheitsmatrix, copy, ohne copyMesh – gleicher Aufbau, also
  // dieselbe Reihenfolge der Flächen und Kanten für die Tags), geschrieben über eine Datei im Speicher-FS.
  private brepBinSchreiben(form: AnyShape): Uint8Array {
    const oc = this.oc;
    const pfad = `/fw-brep-${Date.now()}-${Math.random().toString(36).slice(2)}.bbrep`; // sprache: fest
    const [r, gc] = lokalGC();
    try {
      const kopie = r(new oc.BRepBuilderAPI_Transform(form.wrapped, r(new oc.gp_Trsf()), true, false));
      if (!oc.BinTools.Write(r(kopie.Shape()), pfad, r(new oc.Message_ProgressRange()))) throw fehler("geometrie_fehlgeschlagen", tr("Das Shape ließ sich nicht als brep-bin schreiben."));
      return oc.FS.readFile(pfad) as Uint8Array;
    } finally {
      gc();
      try { oc.FS.unlink(pfad); } catch { /* nie angelegt */ }
    }
  }

  op_lesen({ daten, format, flaechenTags, kantenTags, handle }: Anfragen["lesen"]): Ergebnisse["lesen"] {
    if (format !== "brep-text" && format !== "brep-bin") throw fehler("nicht_unterstuetzt", tr`Der WASM-Kern liest brep-text und brep-bin, nicht ${format}`);
    if (handle !== undefined) {
      if (!Number.isInteger(handle) || handle < 1 || handle > 0xffffffff)
        throw fehler("ungueltige_eingabe", tr("lesen: handle muss eine positive ganze Zahl sein"), { handle });
      if (handle < this.naechsterHandle)
        throw fehler("ungueltige_eingabe", tr`lesen: Handle ${handle} war in dieser Sitzung schon vergeben (frei ab ${this.naechsterHandle}) – Handle-Nummern kommen nie zweimal vor`, { handle });
    }
    const zaehler = this.naechsterHandle;
    // brep-bin: so speichert der native Kern (Projekte und Autosaves der Desktop-App). Gelesen mit BinTools wie beim
    // BREP-Import; Flächen und Kanten zählt dieser Kern in derselben Reihenfolge wie fwkern (TopExp::MapShapes), die
    // Tags der Datei passen also (scripts/kern-kreuz-test.ts). Ohne das öffnete der eingebaute Kern kein Projekt der
    // Desktop-App – der Rückfall bei ausgefallenem nativem Kern wäre eine Sackgasse.
    const form = format === "brep-bin" ? this.brepLesen(daten) : alsForm(this.oc.BRepToolsWrapper.Read(new TextDecoder().decode(daten)));
    const h = this.neu(form, { nummer: handle, ohneTags: true });
    const e = this.eintrag(h);
    const alle = [...(flaechenTags ?? []), ...(kantenTags ?? [])];
    // Gescheitert: nichts bleibt, auch der Zähler nicht (sonst sperrte ein abgelehntes lesen {handle} die Nummer)
    const falsch = (text: string) => (this.freigeben(h), (this.naechsterHandle = zaehler), fehler("ungueltige_eingabe", text));
    if (alle.some((t) => !Number.isInteger(t) || t <= 0)) throw falsch(tr("Tags müssen positive ganze Zahlen sein"));
    // Ab 2^32 − 1 vergibt kein Kern einen Tag: eine kaputte Datei, kein ausgeschöpfter Bereich – Meldung wie fwkern
    if (alle.some((t) => t >= 0xffffffff)) throw falsch(tr("Tag außerhalb des unterstützten Zahlenbereichs."));
    if (new Set(alle).size !== alle.length) throw falsch(tr("Ein Tag kommt mehrfach vor – die Projektdatei ist beschädigt"));
    for (const [art, tags] of [["flaeche", flaechenTags], ["kante", kantenTags]] as const) {
      if (!tags) continue;
      if (tags.length !== e[art].tags.length) throw falsch(tr`${tags.length} ${art === "flaeche" ? tr("Flächen") : tr("Kanten")}-Tags passen nicht zu ${e[art].tags.length} Teilformen`);
    }
    // Erst prüfen, dann den Zähler setzen (wie fwkern, bei dem der Zählerstand bis zum Erfolg lokal bleibt): hinter die gelesenen
    // Tags, damit frische Tags fehlender Arten nicht mit ihnen kollidieren – aber weder er noch ein frischer Tag hinter das Ende
    // des Zahlenbereichs. Sonst bleibt nichts, wie bei falschen Tags: kein Handle, und der Zähler steht, wo er stand.
    // Er steigt nur: gelesene Tags unter dem jetzigen Stand senken ihn nicht (sonst kämen Tags doppelt vor).
    let hoch = this.naechsterTag;
    for (const t of alle) if (t >= hoch) hoch = t + 1;
    const frisch = (flaechenTags ? 0 : e.flaeche.tags.length) + (kantenTags ? 0 : e.kante.tags.length);
    if (hoch + frisch > TAG_GRENZE) {
      this.freigeben(h);
      this.naechsterHandle = zaehler;
      throw fehler("geometrie_fehlgeschlagen", TAGS_AUFGEBRAUCHT);
    }
    this.naechsterTag = hoch;
    for (const [art, tags] of [["flaeche", flaechenTags], ["kante", kantenTags]] as const)
      e[art].tags = tags ? [...tags] : e[art].tags.map(() => this.neuerTag());
    return { handle: h };
  }

  async op_importieren({ format, daten }: Anfragen["importieren"]): Promise<Ergebnisse["importieren"]> {
    if (format === "iges") throw fehler("nicht_unterstuetzt", tr("IGES geht nur mit dem nativen Kern (Desktop-App) – diesem WASM-Build fehlt der IGES-Übersetzer"));
    if (format !== "step" && format !== "brep") throw fehler("nicht_unterstuetzt", tr`Import von ${format} geht nicht`);
    const oc = this.oc;
    let form: AnyShape;
    if (format === "step") form = (await importSTEP(new Blob([daten as BlobPart]))) as AnyShape;
    else {
      if (daten.byteLength === 0) throw fehler("ungueltige_eingabe", tr("Die BREP-Daten sind leer."));
      form = this.brepLesen(daten);
    }
    const teile: AnyShape[] = [];
    const ex = new oc.TopExp_Explorer(form.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    for (; ex.More(); ex.Next()) {
      const v = ex.Value();
      teile.push(alsForm(oc.TopoDS.Solid(v)) as AnyShape);
      loesen(v); // wie in karteBauen: die Rückgabe von Value() hielte das Solid sonst fest
    }
    loesen(ex);
    if (teile.length === 0) teile.push(form);
    // BREP wie fwkern: erst alles prüfen, dann Handles vergeben (STEP bleibt wie bisher). 1.1 („In Körper umwandeln“ mit
    // 50 000 Flächen): ein Compound, der nur aus diesen Solids besteht, prüft BRepCheck nicht ein zweites Mal – seine
    // Teilformen sind genau die der Solids –, und das Ergebnis gilt gleich für `info` (sonst der dritte Lauf).
    // Die Tags reichen für alle Teile zusammen oder für keines (neuAlle): sonst bliebe am Ende des Tag-Bereichs ein erstes Teil
    // liegen, das allein noch passte.
    if (format === "brep") {
      const nurSolids = form.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_COMPOUND && teile[0] !== form && allesInSolids(oc, form.wrapped);
      for (const t of nurSolids ? teile : [form, ...teile]) {
        const a = new oc.BRepCheck_Analyzer(t.wrapped, true, false, false);
        const ok = a.IsValid() as boolean;
        analyseLeeren(oc, a);
        loesen(a);
        if (!ok) throw fehler("geometrie_fehlgeschlagen", tr("Die BREP-Datei enthält ungültige Geometrie."));
      }
      const koerper = this.neuAlle(teile);
      for (const h of koerper) this.eintrag(h).gueltig = true;
      return { koerper };
    }
    return { koerper: this.neuAlle(teile) };
  }

  // BREP-Datei: Kennung im Kopf wie fwkern – „Open CASCADE Topology“ = binär (BinTools), „CASCADE Topology“ = Text
  private brepLesen(daten: Uint8Array): AnyShape {
    const oc = this.oc;
    const kaputt = () => fehler("ungueltige_eingabe", tr("Die Datei ist kein lesbares BREP oder beschädigt."));
    const kopf = new TextDecoder("latin1").decode(daten.subarray(0, 4096));
    const bei = kopf.indexOf("CASCADE Topology");
    if (bei < 0) throw kaputt();
    let roh: TopoShape;
    try {
      if (bei >= 5 && kopf.slice(bei - 5, bei) === "Open ") {
        const pfad = `/fw-brep-${Date.now()}-${Math.random().toString(36).slice(2)}.bbrep`; // sprache: fest
        oc.FS.writeFile(pfad, daten);
        try {
          roh = new oc.TopoDS_Shape();
          const bereich = new oc.Message_ProgressRange();
          const ok = oc.BinTools.Read(roh, pfad, bereich) as boolean;
          loesen(bereich);
          if (!ok) throw kaputt();
        } finally {
          oc.FS.unlink(pfad);
        }
      } else {
        const text = new TextDecoder().decode(daten);
        if (!textBrepVollstaendig(text)) throw fehler("ungueltige_eingabe", tr("Die Datei ist kein lesbares BREP oder beschädigt (unvollständig)."));
        roh = oc.BRepToolsWrapper.Read(text);
      }
    } catch (e) {
      if (e instanceof KernFehler) throw e;
      throw kaputt();
    }
    if (!roh || roh.IsNull()) throw kaputt();
    return alsForm(roh) as AnyShape;
  }

  async op_exportieren({ format, handles, matrizen }: Anfragen["exportieren"]): Promise<Ergebnisse["exportieren"]> {
    const oc = this.oc;
    if (format === "iges") throw fehler("nicht_unterstuetzt", tr("IGES geht nur mit dem nativen Kern (Desktop-App) – diesem WASM-Build fehlt der IGES-Übersetzer"));
    if (format !== "step" && format !== "stl" && format !== "brep") throw fehler("nicht_unterstuetzt", tr`Export nach ${format} geht nicht`);
    if (handles.length === 0) throw fehler("ungueltige_eingabe", tr("Nichts zum Exportieren gewählt"));
    if (matrizen && matrizen.length !== handles.length) throw fehler("ungueltige_eingabe", tr("Die Anzahl der Matrizen muss der Anzahl der Handles entsprechen."));
    // Was hier nur für den Export entsteht (bewegte Kopien, der Verbund), geht am Ende zurück – die Formen der Handles nie
    const eigene: AnyShape[] = [];
    const eigen = (f: AnyShape) => (eigene.push(f), f);
    // Verbund ohne makeCompound von replicad: das löscht die übergebenen Formen, also die Körper der exportierten Handles
    // (danach scheiterte jede Anfrage auf sie)
    const verbund = (teile: AnyShape[]): AnyShape => {
      const bau = new oc.TopoDS_Builder();
      const c = new oc.TopoDS_Compound();
      bau.MakeCompound(c);
      for (const f of teile) bau.Add(c, f.wrapped);
      loesen(bau);
      return eigen(alsForm(c));
    };
    try {
      const formen = handles.map((h, i) => {
        const e = this.eintrag(h);
        const m = matrizen?.[i];
        return m ? eigen(alsForm(new oc.BRepBuilderAPI_Transform(e.form.wrapped, this.trsf(m), true, false).Shape()) as AnyShape) : e.form;
      });
      if (format === "step") {
        const blob = exportSTEP(formen.map((shape, i) => ({ shape, name: tr`Teil ${i + 1}` })) as never);
        return { daten: new Uint8Array(await blob.arrayBuffer()) };
      }
      if (format === "brep") {
        // Wie fwkern immer ein Compound (auch bei einem Handle): exportieren → importieren → exportieren bleibt bitgenau
        const alle = verbund(formen);
        return { daten: new TextEncoder().encode(positiveNullen(oc.BRepToolsWrapper.Write(alle.wrapped) as string)) };
      }
      const alle = (formen.length === 1 ? formen[0] : verbund(formen)) as AnyShape & { blobSTL(o: object): Blob };
      const blob = alle.blobSTL({ binary: true, ...toleranz(alle, "export") });
      return { daten: new Uint8Array(await blob.arrayBuffer()) };
    } finally {
      for (const f of eigene) loesen(f);
    }
  }

  op_aufraeumen({ lebend }: Anfragen["aufraeumen"]): Ergebnisse["aufraeumen"] {
    const behalten = new Set(lebend);
    let freigegeben = 0;
    for (const h of [...this.eintraege.keys()]) if (!behalten.has(h) && this.freigeben(h)) freigegeben++;
    return { freigegeben, verbleibend: this.eintraege.size };
  }
}

// Zwei Schritte hintereinander (z. B. Prisma, dann Boolean) zu einer Historie über beide verketten
// flaechenVersetzen, wie fwkern: Ecken bis zu diesem Abstand (mm) liegen „in der Ebene“ der Fläche
const VERSATZ_LAGE = 1e-6;
const mmText = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });
// „Die Fläche verschwindet – höchstens −4 mm“ (grenze unbekannt → ohne Zahl)
function versatzGrenze(abstand: number, grenze: number, tag: Tag): KernFehler {
  const text = Number.isFinite(grenze) ? tr`Die Fläche verschwindet – höchstens ${abstand < 0 ? "−" : "+"}${mmText(grenze)} mm` : tr("Die Fläche verschwindet – kleineren Abstand wählen");
  return fehler("ungueltige_eingabe", text, { tag, ...(Number.isFinite(grenze) && { grenze: Math.sign(abstand) * grenze }) });
}
// Historie ohne die Tags eines Zwischenstands (Prisma): weder als Quelle der Abbildung noch als Herkunft
export function ohneZwischenTags(h: TagHistorie, zwischen: ReadonlySet<Tag>): TagHistorie {
  return {
    abbildung: h.abbildung.filter(([t]) => !zwischen.has(t)),
    erzeugtAus: h.erzeugtAus.map(([g, q]) => [g, q.filter((t) => !zwischen.has(t))] as [Tag, Tag[]]).filter(([, q]) => q.length > 0),
  };
}
// Nur starr, gespiegelt oder gleichmäßig skaliert (Vertrag, Matrix4) – gp_Trsf würde anderes still verfälschen
function matrixPruefen(m: Matrix4): void {
  if (!Array.isArray(m) || m.length !== 16 || m.some((v) => !Number.isFinite(v))) throw fehler("ungueltige_eingabe", tr("Die Matrix braucht 16 endliche Zahlen"));
  if (Math.abs(m[3]) > 1e-12 || Math.abs(m[7]) > 1e-12 || Math.abs(m[11]) > 1e-12 || Math.abs(m[15] - 1) > 1e-12) throw fehler("ungueltige_eingabe", tr("Die Matrix muss affin sein (letzte Zeile 0 0 0 1)"));
  const a: Vec3 = [m[0], m[1], m[2]], b: Vec3 = [m[4], m[5], m[6]], c: Vec3 = [m[8], m[9], m[10]];
  const q = skalar(a, a), eps = 1e-9 * Math.max(1, q);
  if (q < 1e-24 || Math.abs(skalar(b, b) - q) > eps || Math.abs(skalar(c, c) - q) > eps || Math.abs(skalar(a, b)) > eps || Math.abs(skalar(a, c)) > eps || Math.abs(skalar(b, c)) > eps)
    throw fehler("ungueltige_eingabe", tr("Die Matrix muss starr oder gleichmäßig skaliert sein"));
}
// Schale innen: die Wand muss kleiner als die halbe kleinste Hüllmaß-Dicke sein (wie fwkern)
function schaleGrenze(min: Vec3, max: Vec3, dicke: number): void {
  const duenn = Math.min(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  if (dicke >= duenn / 2 - 1e-9) throw fehler("ungueltige_eingabe", tr`Wand zu dick – höchstens ${mmText(duenn / 2)} mm (halbe kleinste Dicke)`, { grenze: duenn / 2 });
}

export function verketten(h1: TagHistorie, h2: TagHistorie): TagHistorie {
  const weiter = new Map(h2.abbildung);
  const nach = (t: Tag) => weiter.get(t) ?? [];
  const zwischen = new Set<Tag>(); // Tags, die nur im Zwischenstand existierten
  for (const [, ts] of h1.abbildung) for (const t of ts) zwischen.add(t);
  for (const [g] of h1.erzeugtAus) zwischen.add(g);
  const abbildung = new Map<Tag, Tag[]>();
  for (const [t, ts] of h1.abbildung) abbildung.set(t, [...new Set(ts.flatMap(nach))]);
  for (const [t, ts] of h2.abbildung) if (!zwischen.has(t) && !abbildung.has(t)) abbildung.set(t, ts);
  const herkunft1 = new Map(h1.erzeugtAus);
  const erzeugt = new Map<Tag, Set<Tag>>();
  const dazu = (g: Tag, q: Tag[]) => {
    const s = erzeugt.get(g) ?? new Set<Tag>();
    for (const x of q) for (const y of herkunft1.get(x) ?? [x]) s.add(y); // Zwischen-Tag → seine Herkunft
    erzeugt.set(g, s);
  };
  for (const [g, q] of h1.erzeugtAus) for (const g2 of nach(g)) dazu(g2, q);
  for (const [g, q] of h2.erzeugtAus) dazu(g, q);
  return { abbildung: [...abbildung], erzeugtAus: [...erzeugt].map(([g, q]) => [g, [...q]]) };
}

// BRepTools schreibt 17 Stellen (exakt), beim Lesen neu berechnete Ebenen-Richtungen tragen aber oft −0 statt 0 – ohne
// Angleichen wäre exportieren → importieren → exportieren nicht bytegleich (wie fwkern, io.cpp positiveZeros)
export function positiveNullen(text: string): string {
  return text.replace(/(^|\s)-0(?=\s|$)/g, (_, vor: string) => `${vor}0`);
}

// Text-BREP vor dem Lesen auf Vollständigkeit prüfen (wie fwkern textBrepComplete): BRepTools::Read hängt bei manchen
// abgeschnittenen Dateien. „TShapes N“ steht zuletzt, jede Teilform endet mit genau einer Zeile auf „*“, danach die
// Wurzel „+k o“ (auch -, i, e).
export function textBrepVollstaendig(text: string): boolean {
  const kopf = text.lastIndexOf("\nTShapes ");
  if (kopf < 0) return false;
  const zeilen = text.slice(kopf + 1).split("\n").map((z) => z.trimEnd()).filter((z) => z.length > 0);
  const n = Number(zeilen[0].slice(8).trim());
  if (!Number.isInteger(n) || n < 1) return false;
  const listen = zeilen.slice(1).filter((z) => z.endsWith("*")).length;
  // Wurzel: Orientierung (+ vorwärts, - rückwärts, i innen, e außen), Index 1…N, Ortsindex – Trennung beliebig
  const wurzel = /^[+\-ie](\d+)\s+(\d+)$/.exec(zeilen[zeilen.length - 1] ?? "");
  return listen === n && !!wurzel && Number(wurzel[1]) >= 1 && Number(wurzel[1]) <= n;
}

// Toleranz wie Plasticity (pk.node): relativ zur Hüllquader-Diagonale, auf eine Zweierpotenz gerundet
export function toleranz(form: AnyShape, q: Qualitaet) {
  return toleranzAus(diagonaleVon(form), q);
}
function diagonaleVon(form: AnyShape): number {
  const box = form.boundingBox;
  const d = Math.hypot(box.width, box.height, box.depth);
  loesen(box);
  return d;
}
function toleranzAus(d: number, q: Qualitaet) {
  const massstab = 2 ** Math.floor(Math.log2(Math.max(d, 1e-6)));
  const rel = q === "vorschau" ? 0.002 : q === "anzeige" ? 0.0005 : 0.0002;
  if (!["vorschau", "anzeige", "export", "fein", "sehrFein"].includes(q)) throw fehler("ungueltige_eingabe", tr("Unbekannte Netzqualität."));
  const t = Math.min(100, Math.max(1e-5, rel * massstab));
  // Export-Feinheit: fein höchstens 0,01 mm und 5°, sehr fein höchstens 0,002 mm und 3°
  const tolerance = q === "fein" ? Math.min(t, 0.01) : q === "sehrFein" ? Math.min(t, 0.002) : t;
  const grad = q === "sehrFein" ? 3 : q === "fein" ? 5 : q === "export" ? 8 : 12;
  return { tolerance, angularTolerance: (grad * Math.PI) / 180 };
}

// gp_Cone ist im WASM-Build nicht gebunden: Achse, Radius und Halbwinkel aus vier Flächenpunkten.
// OpenCascade parametrisiert den Kegel als P(u,v) = O + (R + v·sin α)·(cos u·X + sin u·Y) + v·cos α·Z
// (v = Weg längs der Mantellinie) – die Mitte zweier gegenüberliegender Punkte liegt also auf der Achse.
// Gemessen wird in der Mitte des v-Bereichs der Fläche: dort ist der Radius sicher nicht 0 (die Spitze liegt
// höchstens am Rand), und die Radialrichtung gibt das Vorzeichen des Winkels auch für den Kegelteil hinter
// der Spitze richtig an. `punkt` ist darum der Achsenpunkt dieser Mitte, nicht O wie in fwkern.
export function kegelAchse(p: (u: number, v: number) => Vec3, v0: number, v1: number): FlaechenInfo["achse"] | undefined {
  const mitte = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const v = Number.isFinite(v0 + v1) ? (v0 + v1) / 2 : 0;
  const a0 = p(0, v), a1 = p(0, v + 1);
  const m0 = mitte(a0, p(Math.PI, v)), m1 = mitte(a1, p(Math.PI, v + 1));
  const z = minus(m1, m0), cos = Math.hypot(...z); // = cos α, positiv, weil |α| < 90°
  const radial = minus(a0, m0), radius = Math.hypot(...radial);
  if (!(cos > 1e-9) || !(radius > 1e-9)) return undefined;
  const sin = skalar(minus(a1, a0), radial) / radius; // Mantellinie auf die Radialrichtung projiziert
  return { punkt: m0, richtung: [z[0] / cos, z[1] / cos, z[2] / cos], radius, halbwinkel: (Math.atan2(sin, cos) * 180) / Math.PI };
}

// Flächen- und Kantentyp aus dem Typ des Adapters (GetType) – dieselbe Zuordnung wie früher über replicads geomType
function flaechenTyp(oc: OC, t: unknown): FlaechenTyp {
  const S = oc.GeomAbs_SurfaceType;
  if (t === S.GeomAbs_Plane) return "eben";
  if (t === S.GeomAbs_Cylinder) return "zylinder";
  if (t === S.GeomAbs_Cone) return "kegel";
  if (t === S.GeomAbs_Sphere) return "kugel";
  if (t === S.GeomAbs_Torus) return "torus";
  return t === S.GeomAbs_BSplineSurface || t === S.GeomAbs_BezierSurface ? "bspline" : "sonstige";
}

function kantenTyp(oc: OC, t: unknown): KantenTyp {
  const C = oc.GeomAbs_CurveType;
  if (t === C.GeomAbs_Line) return "linie";
  if (t === C.GeomAbs_Circle) return "kreis";
  if (t === C.GeomAbs_Ellipse) return "ellipse";
  return t === C.GeomAbs_BSplineCurve || t === C.GeomAbs_BezierCurve ? "bspline" : "sonstige";
}

export type { Ebene };
