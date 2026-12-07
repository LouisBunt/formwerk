// Robuster Box-Schnitt: ein Körper in WELTLAGE wird mit einem
// achsparallelen Quader geschnitten – ohne Restwände unter der Mindestwand (Ebenen-Fang mit Seitenbedingung), ohne
// Fast-Koplanarität (ε-Band) und mit genau einem Wiederholversuch, wenn der Kern scheitert. Nutzer: Ausschnitt (früher
// Passprobe), Gehäuse-Rand-Probe, Gridfinity-Plattenprobe, später STL-Zerleger und „Teilen an Ebene“.
//
// Ebenen einer Box: Index 2·achse + (0 = min-Seite, 1 = max-Seite) – 0 x-min, 1 x-max, 2 y-min, 3 y-max, 4 z-min
// (Unterseite), 5 z-max. Reine Teile (achsFlaechen, ebenenFang, versetzt) ohne Kern; boxSchneiden und inWelt rufen ihn.
//
// Reihenfolge beim Aufrufer: erst Fang, dann ε-Band (seit 0.8.6 ohne Schichtraster – Maße gelten wie eingegeben).
// Gefangene Ebenen liegen EXAKT auf dem Flächenwert.
//
// Eigentum: Jedes Handle, das hier entsteht, geht sofort an `belegen` (im Befehl k.belegen) – auch wenn
// danach etwas scheitert. Freigegeben wird nie direkt (kein K0): der Rahmen bzw. `aufraeumen {lebend}` räumt ab.

import type { Box } from "../daten/ablage.ts";
import type { AnfrageOptionen, Handle, Info, KernV2, Matrix4, Netz, Vec3 } from "../kern2/protokoll.ts";
import { istEins } from "./mathe.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

// Die Werkstatt behält ihr Wort („BRepCheck“), „Geführt“ sagt es ohne (befehle/fassung.ts) – der Wächter für die
// Alltagssprache liest diese Konstante nicht
const WERKSTATT_TEXTE = { ungueltig: tr("Schnitt ungültig (BRepCheck)") } as const;

export type { Box };
export type Achse = 0 | 1 | 2;

export const EPS_BAND = 0.01; // mm: so nah an einer parallelen Fläche wird eine Box-Ebene exakt auf sie gelegt
export const WIEDERHOL_VERSATZ = 0.05; // mm: freie Ebenen beim Wiederholversuch nach außen
export const LEER_VOLUMEN = 1e-6; // mm³: darunter gilt ein Schnitt als leer
const PARALLEL = 1 - 1e-9; // |n · e| ab hier ist eine ebene Fläche achsparallel
const NULL = 1e-9; // mm: Abstände darunter zählen als 0 (bereits deckungsgleich)

export const achseVon = (ebene: number): Achse => (ebene >> 1) as Achse;
export const istMaxSeite = (ebene: number) => (ebene & 1) === 1;
export const ebeneWert = (b: Box, ebene: number) => (istMaxSeite(ebene) ? b.max : b.min)[achseVon(ebene)];
export const boxKopie = (b: Box): Box => ({ min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]] });
export const boxGroesse = (b: Box): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
export const EBENEN_NAMEN = ["links", "rechts", "vorne", "hinten", "unten", "oben"] as const;

export function mitEbene(b: Box, ebene: number, wert: number): Box {
  const n = boxKopie(b);
  (istMaxSeite(ebene) ? n.max : n.min)[achseVon(ebene)] = wert;
  return n;
}

// Überlappen sich zwei Boxen echt (mehr als Berührung)? Ohne `achse` in allen drei Achsen, mit `achse` in den beiden
// anderen (Projektion entlang dieser Achse).
export function ueberlappt(a: Box, b: Box, ohneAchse?: Achse, tol = NULL): boolean {
  for (let i = 0; i < 3; i++) {
    if (i === ohneAchse) continue;
    if (Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]) <= tol) return false;
  }
  return true;
}

// ── Achsparallele ebene Flächen einer Quelle (Weltlage) ─────────────────────────────────────────────────────

export interface AchsFlaeche {
  tag: number;
  achse: Achse;
  wert: number; // Koordinate der Ebene (aus ebene.ursprung)
  aussen: 1 | -1; // Richtung der Außennormale entlang der Achse
  flaeche: number; // mm²
  huelle?: Box; // Welt-Hülle der Fläche (Netz); fehlt = unbekannt, zählt als überlappend (vorsichtig: lieber fangen)
}

export function achsFlaechen(info: Pick<Info, "flaechen">, huellen?: ReadonlyMap<number, Box>): AchsFlaeche[] {
  const aus: AchsFlaeche[] = [];
  for (const f of info.flaechen) {
    if (f.typ !== "eben" || !f.ebene) continue;
    const n = f.ebene.normale;
    for (const a of [0, 1, 2] as const) {
      if (Math.abs(n[a]) < PARALLEL) continue;
      const huelle = huellen?.get(f.tag);
      aus.push({ tag: f.tag, achse: a, wert: f.ebene.ursprung[a], aussen: n[a] > 0 ? 1 : -1, flaeche: f.flaeche, ...(huelle && { huelle }) });
      break;
    }
  }
  return aus;
}

// Welt-Hülle je Flächen-Tag aus einem Netz (tessellieren „vorschau“), wahlweise mit Platzierung
export function flaechenHuellen(netz: Pick<Netz, "positionen" | "indizes" | "flaechen">, matrix?: Matrix4): Map<number, Box> {
  const aus = new Map<number, Box>();
  const p = netz.positionen;
  const m = matrix && !istEins(matrix) ? matrix : null;
  for (const f of netz.flaechen) {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = f.start; i < f.start + f.anzahl; i++) {
      const j = netz.indizes[i] * 3;
      let x = p[j], y = p[j + 1], z = p[j + 2];
      if (m) [x, y, z] = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
    if (min[0] <= max[0]) aus.set(f.tag, { min, max });
  }
  return aus;
}

// ── Ebenen-Fang und ε-Band ───────────────────────────────────────────────────────────────────────────────

export interface FangWahl {
  fangXY: number; // seitlich: Mindestwand (dünnere Restwände druckt der Slicer löchrig oder gar nicht)
  fangZ: number; // waagrecht (Ausschnitt: 1 mm)
  eps?: number; // ε-Band, Vorgabe EPS_BAND
  aus?: readonly boolean[]; // Ebenen ohne Fang und ε (z. B. bis zum Bett verlängert)
  // Welt-Hülle der Quelle: gefangen wird nur eine Ebene, die durch den Körper schneidet. Liegt sie außerhalb (die Box
  // reicht über den Körper hinaus), ist eine dünne Wand dahinter die echte Außenhaut des Teils – sie gehört in die
  // Probe, wie sie ist. Das ε-Band gilt trotzdem (es verschiebt höchstens um ε).
  koerper?: Box;
}
export interface Gefangen {
  ebene: number;
  art: "fang" | "eps";
  vorher: number;
  wert: number;
  tag: number;
}
export interface FangErgebnis {
  box: Box;
  fest: boolean[]; // Ebene liegt exakt auf einer Fläche (bleibt beim Wiederholversuch stehen)
  gefangen: Gefangen[];
}

// Ebenen-Fang mit Seitenbedingung, dann ε-Band. Gefangen wird eine Box-Ebene von einer ebenen
// Fläche, wenn (a) die Normale parallel zur Ebene ist, (b) die Fläche im Box-Inneren im Abstand 0 < d < Fang liegt,
// (c) ihre Außennormale ins Box-Innere zeigt – zwischen Ebene und Fläche liegt also Material, eine dünne Restwand –
// und (d) sie die Box-Fläche in der Projektion überlappt. Von mehreren Kandidaten gewinnt der fernste: dann bleibt
// zwischen der neuen Ebene und keiner der Flächen Material stehen. Ein Fang, der die Box unter einen Fang-Abstand
// schrumpfen ließe, unterbleibt. Danach legt das ε-Band jede noch freie Ebene, die näher als ε an einer parallelen,
// überlappenden Fläche liegt (egal auf welcher Seite), exakt auf die nächste: fast koplanar rechnen die Kerne
// verschieden (nativ ohne Fuzzy-Wert: Splitter schon bei 1e-6), exakt koplanar gleich.
export function ebenenFang(box: Box, flaechen: readonly AchsFlaeche[], o: FangWahl): FangErgebnis {
  let b = boxKopie(box);
  const fest = [false, false, false, false, false, false];
  const gefangen: Gefangen[] = [];
  const eps = o.eps ?? EPS_BAND;
  const deckt = (f: AchsFlaeche, a: Achse) => !f.huelle || ueberlappt(f.huelle, b, a);
  for (let i = 0; i < 6; i++) {
    if (o.aus?.[i]) continue;
    const a = achseVon(i);
    const innen = istMaxSeite(i) ? -1 : 1; // Richtung ins Box-Innere
    const ebene = ebeneWert(b, i);
    if (o.koerper && !(ebene > o.koerper.min[a] + NULL && ebene < o.koerper.max[a] - NULL)) continue;
    const fang = a === 2 ? o.fangZ : o.fangXY;
    let beste: AchsFlaeche | null = null;
    let bestD = 0;
    for (const f of flaechen) {
      if (f.achse !== a || f.aussen !== innen) continue; // (a) parallel, (c) Material zwischen Ebene und Fläche
      const d = (f.wert - ebene) * innen; // (b) im Inneren
      if (!(d > NULL && d < fang - NULL) || !deckt(f, a)) continue; // (d)
      if (d > bestD) [beste, bestD] = [f, d];
    }
    if (!beste) continue;
    const rest = (ebeneWert(b, i ^ 1) - beste.wert) * innen;
    if (rest < fang) continue;
    b = mitEbene(b, i, beste.wert);
    fest[i] = true;
    gefangen.push({ ebene: i, art: "fang", vorher: ebene, wert: beste.wert, tag: beste.tag });
  }
  for (let i = 0; i < 6; i++) {
    if (o.aus?.[i] || fest[i]) continue;
    const a = achseVon(i);
    const ebene = ebeneWert(b, i);
    let beste: AchsFlaeche | null = null;
    for (const f of flaechen) {
      if (f.achse !== a || !(Math.abs(f.wert - ebene) < eps) || !deckt(f, a)) continue;
      if (!beste || Math.abs(f.wert - ebene) < Math.abs(beste.wert - ebene)) beste = f;
    }
    if (!beste) continue;
    b = mitEbene(b, i, beste.wert);
    fest[i] = true;
    if (beste.wert !== ebene) gefangen.push({ ebene: i, art: "eps", vorher: ebene, wert: beste.wert, tag: beste.tag });
  }
  return { box: b, fest, gefangen };
}

// Box für den Wiederholversuch: alle nicht festen Ebenen um `versatz` nach außen
export function versetzt(box: Box, fest: readonly boolean[] = [], versatz = WIEDERHOL_VERSATZ): Box {
  let b = boxKopie(box);
  for (let i = 0; i < 6; i++) if (!fest[i]) b = mitEbene(b, i, ebeneWert(b, i) + (istMaxSeite(i) ? versatz : -versatz));
  return b;
}

// ── Kern ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface KernWahl {
  signal?: AbortSignal;
  belegen?: (h: Handle) => void; // jedes neue Handle sofort (Eigentumsregel)
}

const geometrieFehler = (e: unknown) => (e as { code?: unknown } | null)?.code === "geometrie_fehlgeschlagen";

// Körper in Weltkoordinaten: ohne Platzierung das Original selbst, sonst eingebacken (neues Handle, belegt).
// Ungleichmäßige Skalierung lehnt der Kern ab (ungueltige_eingabe) – der Aufrufer überspringt die Quelle dann.
export async function inWelt(kern: KernV2, handle: Handle, platzierung: Matrix4, o: KernWahl = {}): Promise<Handle> {
  if (istEins(platzierung)) return handle;
  const r = await kern.anfrage("einbacken", { handle, matrix: platzierung }, { signal: o.signal });
  o.belegen?.(r.handle);
  return r.handle;
}

export interface SchnittWahl extends KernWahl {
  fest?: readonly boolean[]; // Ebenen, die beim Wiederholversuch stehen bleiben (gefangen, ε, Bett)
  versatz?: number;
  vorVersuch?: (versuch: 0 | 1) => void; // Test-Haken: darf werfen (z. B. geometrie_fehlgeschlagen simulieren)
}
export interface SchnittErgebnis {
  handle: Handle | null; // null = leer (koerper 0 oder V < LEER_VOLUMEN)
  info: Info;
  box: Box; // tatsächlich geschnitten (nach einem Wiederholversuch versetzt)
  wiederholt: boolean;
}

// Schnitt eines Welt-Körpers mit der Box: primitiv quader → boolean schneiden → info. Scheitert der Kern
// (geometrie_fehlgeschlagen) oder ist das Ergebnis ungültig, genau EIN Wiederholversuch mit allen nicht festen Ebenen
// WIEDERHOL_VERSATZ nach außen; scheitert auch der, wirft es. Ein leerer Schnitt ist kein Fehler (handle null).
export async function boxSchneiden(kern: KernV2, ziel: Handle, box: Box, o: SchnittWahl = {}): Promise<SchnittErgebnis> {
  const opt: AnfrageOptionen = { signal: o.signal };
  const mein = (h: Handle) => (o.belegen?.(h), h);
  const versuch = async (b: Box, n: 0 | 1): Promise<SchnittErgebnis> => {
    const g = boxGroesse(b);
    if (!(g[0] > 0 && g[1] > 0 && g[2] > 0)) throw Object.assign(new Error(tr("Box ohne Ausdehnung")), { code: "ungueltige_eingabe" });
    o.vorVersuch?.(n);
    const q = mein((await kern.anfrage("primitiv", { def: { art: "quader", ecke: [...b.min], groesse: g } }, opt)).koerper);
    const r = mein((await kern.anfrage("boolean", { art: "schneiden", ziel, werkzeuge: [q] }, opt)).koerper);
    const info = await kern.anfrage("info", { handle: r }, opt);
    const leer = info.koerper === 0 || info.volumen < LEER_VOLUMEN;
    if (!leer && !info.gueltig) throw Object.assign(new Error(inGefuehrt() ? tr("Der Schnitt ist ungültig") : WERKSTATT_TEXTE.ungueltig), { code: "geometrie_fehlgeschlagen" });
    return { handle: leer ? null : r, info, box: b, wiederholt: n === 1 };
  };
  try {
    return await versuch(box, 0);
  } catch (e) {
    if (!geometrieFehler(e)) throw e;
  }
  return versuch(versetzt(box, o.fest, o.versatz), 1);
}
