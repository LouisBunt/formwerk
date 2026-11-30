// Netz-Grundlagen ohne WASM: exakt verschweißen und aufräumen, Kanten-Tabelle, Manifold-Prüfung, Volumen,
// Hülle, Teile, Transformieren. Läuft im Netz-Worker und in Node (Tests), ohne DOM und ohne three.js.
//
// Verschweißen bitgenau wie Blenders STL-Import: gleiche Float32-Bits = gleicher Punkt,
// +0 = −0, NaN nie. Exporter wiederholen dieselben Zahlen, darum reicht das fast immer – und manifold-3d erwartet
// genau das. Degenerierte und gleichsinnig doppelte Dreiecke fallen weg, gegensinnige Duplikate (innere Doppelwand
// zweier sich berührender Körper) werden nur gezählt, nicht still gelöscht. Alles in Typed Arrays und offenen
// Hash-Tabellen: 1 Mio. Dreiecke als Suppe (3 Mio. Punkte) in deutlich unter einer Sekunde.

import { inGefuehrt } from "../befehle/fassung.ts";
import { type Aufbereitung, GRENZE_DREIECKE, GRENZE_PUNKTE, NetzFehler, type NetzDaten, type NetzPruefung } from "./typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

// Werkstatt, Werkbank und Klassisch behalten ihre Wörter, „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  koordinaten: (n: number) => tr`Netz ungültig: ${n} Koordinaten sind keine ganze Zahl Punkte`,
  indizes: (n: number) => tr`Netz ungültig: ${n} Indizes sind keine ganze Zahl Dreiecke`,
  suppe: tr("Netz ungültig: Dreieckssuppe braucht drei Punkte je Dreieck"),
  zuGross: (dreiecke: string, grenze: string) => tr`Netz zu groß: ${dreiecke} Dreiecke (höchstens ${grenze}) – vorher im Slicer oder in Blender ausdünnen`,
  keineDreiecke: tr("Das Netz enthält keine Dreiecke"),
  nachInnen: tr("Windung nach innen (negatives Volumen)"),
  verdreht: [tr("Kante mit verdrehter Windung"), tr("Kanten mit verdrehter Windung")],
} as const;

const zweierPotenz = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(16, n)));

// Bits eines Float32 mit −0 → +0 (sonst wären 0 und −0 zwei Punkte)
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function bits(x: number): number {
  f32[0] = x;
  const b = u32[0];
  return b === 0x80000000 ? 0 : b;
}
const mischen = (a: number, b: number, c: number) => (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0;

export function laengenPruefen(positionen: ArrayLike<number>, indizes?: ArrayLike<number>) {
  if (positionen.length % 3 !== 0) throw new NetzFehler("ungueltig", inGefuehrt() ? tr`Das STL-Teil ist ungültig: ${positionen.length} Koordinaten gehen nicht in ganze Punkte auf` : WERKSTATT_TEXTE.koordinaten(positionen.length));
  const punkte = positionen.length / 3;
  if (indizes && indizes.length % 3 !== 0) throw new NetzFehler("ungueltig", inGefuehrt() ? tr`Das STL-Teil ist ungültig: ${indizes.length} Indizes gehen nicht in ganze Dreiecke auf` : WERKSTATT_TEXTE.indizes(indizes.length));
  const dreiecke = indizes ? indizes.length / 3 : punkte / 3;
  if (!indizes && punkte % 3 !== 0) throw new NetzFehler("ungueltig", inGefuehrt() ? tr("Das STL-Teil ist ungültig: Jedes Dreieck braucht drei Punkte") : WERKSTATT_TEXTE.suppe);
  if (dreiecke > GRENZE_DREIECKE || punkte > GRENZE_PUNKTE)
    throw new NetzFehler(
      "zu-gross",
      inGefuehrt() ? tr`STL-Teil zu groß: ${dreiecke.toLocaleString(gebiet())} Dreiecke (höchstens ${GRENZE_DREIECKE.toLocaleString(gebiet())}) – vorher im Slicer oder in Blender ausdünnen` : WERKSTATT_TEXTE.zuGross(dreiecke.toLocaleString(gebiet()), GRENZE_DREIECKE.toLocaleString(gebiet())),
      { reparierbar: false },
    );
}

// Exakt verschweißen und aufräumen. Ohne `indizes` ist die Eingabe eine Dreieckssuppe (Punkte 3i, 3i+1, 3i+2).
// Ergebnis: neue Arrays (die Eingabe bleibt unverändert), Punkte in Reihenfolge des ersten Auftretens.
export function aufbereiten(positionen: ArrayLike<number>, indizes?: ArrayLike<number>): { netz: NetzDaten; aufbereitung: Aufbereitung } {
  laengenPruefen(positionen, indizes);
  const n = positionen.length / 3;
  // 1. Punkte: bitgleiche zusammenlegen, nicht endliche markieren (−1)
  const karte = new Int32Array(n);
  const posBits = new Uint32Array(positionen.length); // neue Punkte als Bits (dicht, Länge 3 · neu)
  const tabelle = new Int32Array(zweierPotenz(2 * n)).fill(-1);
  const maske = tabelle.length - 1;
  let neu = 0, verschweisst = 0;
  for (let i = 0; i < n; i++) {
    const x = positionen[3 * i], y = positionen[3 * i + 1], z = positionen[3 * i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      karte[i] = -1;
      continue;
    }
    const bx = bits(x), by = bits(y), bz = bits(z);
    let h = mischen(bx, by, bz) & maske;
    for (;;) {
      const j = tabelle[h];
      if (j < 0) {
        tabelle[h] = neu;
        posBits[3 * neu] = bx;
        posBits[3 * neu + 1] = by;
        posBits[3 * neu + 2] = bz;
        karte[i] = neu++;
        break;
      }
      if (posBits[3 * j] === bx && posBits[3 * j + 1] === by && posBits[3 * j + 2] === bz) {
        karte[i] = j;
        verschweisst++;
        break;
      }
      h = (h + 1) & maske;
    }
  }
  // 2. Dreiecke: Index außerhalb, NaN-Punkt, degeneriert, doppelt; gegensinnige Paare zählen
  const t = indizes ? indizes.length / 3 : n / 3;
  const ix = new Uint32Array(3 * t);
  let behalten = 0, nichtEndlich = 0, indexFehler = 0, degeneriert = 0, doppelt = 0, gegensinnig = 0;
  const dTab = new Int32Array(zweierPotenz(2 * t)).fill(-1);
  const dMaske = dTab.length - 1;
  for (let d = 0; d < t; d++) {
    let a: number, b: number, c: number;
    if (indizes) {
      const ia = indizes[3 * d], ib = indizes[3 * d + 1], ic = indizes[3 * d + 2];
      if (!(ia < n && ib < n && ic < n && ia >= 0 && ib >= 0 && ic >= 0 && Number.isInteger(ia) && Number.isInteger(ib) && Number.isInteger(ic))) {
        indexFehler++;
        continue;
      }
      a = karte[ia];
      b = karte[ib];
      c = karte[ic];
    } else {
      a = karte[3 * d];
      b = karte[3 * d + 1];
      c = karte[3 * d + 2];
    }
    if (a < 0 || b < 0 || c < 0) {
      nichtEndlich++;
      continue;
    }
    if (a === b || b === c || a === c) {
      degeneriert++;
      continue;
    }
    // Schlüssel: sortiertes Tripel (die Windung vergleicht der Treffer unten)
    let s0 = a, s1 = b, s2 = c;
    if (s0 > s1) [s0, s1] = [s1, s0];
    if (s1 > s2) [s1, s2] = [s2, s1];
    if (s0 > s1) [s0, s1] = [s1, s0];
    // Je sortiertem Tripel höchstens zwei Einträge (eine je Windung): gleichsinnig → doppelt, sonst gegensinnig
    let h = mischen(s0, s1, s2) & dMaske;
    let gleich = false, gegen = false;
    for (;;) {
      const j = dTab[h];
      if (j < 0) break;
      const p = ix[3 * j], q = ix[3 * j + 1], r = ix[3 * j + 2];
      if (Math.min(p, q, r) === s0 && Math.max(p, q, r) === s2 && p + q + r - s0 - s2 === s1) {
        // gleiche Windung, wenn (a b c) eine zyklische Verschiebung von (p q r) ist
        if ((a === p && b === q && c === r) || (a === q && b === r && c === p) || (a === r && b === p && c === q)) {
          gleich = true;
          break;
        }
        gegen = true;
      }
      h = (h + 1) & dMaske;
    }
    if (gleich) {
      doppelt++;
      continue;
    }
    if (gegen) gegensinnig++; // bleibt drin (innere Doppelfläche) – die Reparatur entfernt das Paar
    dTab[h] = behalten;
    ix[3 * behalten] = a;
    ix[3 * behalten + 1] = b;
    ix[3 * behalten + 2] = c;
    behalten++;
  }
  if (behalten === 0) throw new NetzFehler("leer", t === 0 ? (inGefuehrt() ? tr("Das STL-Teil enthält keine Dreiecke") : WERKSTATT_TEXTE.keineDreiecke) : tr`Kein gültiges Dreieck übrig (${t} gelesen: ${degeneriert} entartet, ${nichtEndlich} mit ungültigen Zahlen, ${indexFehler} mit falschem Index)`, { reparierbar: false });
  // 3. Lose Punkte entfernen (Reihenfolge des ersten Auftretens in den Dreiecken)
  const neuNr = new Int32Array(neu).fill(-1);
  let m = 0;
  const indizesAus = new Uint32Array(3 * behalten);
  for (let i = 0; i < 3 * behalten; i++) {
    const v = ix[i];
    if (neuNr[v] < 0) neuNr[v] = m++;
    indizesAus[i] = neuNr[v];
  }
  const posAus = new Float32Array(3 * m);
  const posAusBits = new Uint32Array(posAus.buffer);
  for (let v = 0; v < neu; v++) {
    const w = neuNr[v];
    if (w < 0) continue;
    posAusBits[3 * w] = posBits[3 * v];
    posAusBits[3 * w + 1] = posBits[3 * v + 1];
    posAusBits[3 * w + 2] = posBits[3 * v + 2];
  }
  return {
    netz: { positionen: posAus, indizes: indizesAus },
    aufbereitung: { verschweisst, nichtEndlich, indexFehler, degeneriert, doppelt, gegensinnig, losePunkte: neu - m },
  };
}

// ── Kanten-Tabelle ────────────────────────────────────────────────────────────────────────────────────────
// Ungerichtete Kanten (a < b) mit Anzahl der Dreiecke, den ersten beiden Dreiecken und ob die beiden die Kante in
// derselben Richtung durchlaufen (= Windung uneinheitlich). Offene Adressierung, Belegung ≤ 50 %.
export interface KantenTabelle {
  a: Uint32Array;
  b: Uint32Array;
  t1: Int32Array; // erstes Dreieck
  t2: Int32Array; // zweites Dreieck (−1: keins)
  anzahl: Uint32Array;
  gleichsinnig: Uint8Array; // 1: t1 und t2 durchlaufen die Kante gleichsinnig
  vorwaerts: Uint8Array; // 1: t1 durchläuft die Kante a → b
  belegt: Uint32Array; // benutzte Plätze, in Reihenfolge des ersten Auftretens
  zahl: number; // Anzahl Kanten = belegt.length
  platz(a: number, b: number): number; // Platz der Kante {a, b} oder −1
}

export function kantenTabelle(indizes: Uint32Array): KantenTabelle {
  const t = indizes.length / 3;
  const groesse = zweierPotenz(3 * t + 16);
  const maske = groesse - 1;
  const A = new Uint32Array(groesse), B = new Uint32Array(groesse);
  const t1 = new Int32Array(groesse).fill(-1), t2 = new Int32Array(groesse).fill(-1);
  const anzahl = new Uint32Array(groesse);
  const gleich = new Uint8Array(groesse);
  const vorw = new Uint8Array(groesse); // Richtung von t1: 1 = a→b
  const belegt = new Uint32Array(3 * t);
  let zahl = 0;
  const suchen = (a: number, b: number) => {
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) & maske;
    while (anzahl[h] !== 0 && (A[h] !== a || B[h] !== b)) h = (h + 1) & maske;
    return h;
  };
  for (let d = 0; d < t; d++) {
    for (let e = 0; e < 3; e++) {
      const p = indizes[3 * d + e], q = indizes[3 * d + ((e + 1) % 3)];
      const a = p < q ? p : q, b = p < q ? q : p, vor = p < q ? 1 : 0;
      const h = suchen(a, b);
      if (anzahl[h] === 0) {
        A[h] = a;
        B[h] = b;
        t1[h] = d;
        vorw[h] = vor;
        belegt[zahl++] = h;
      } else if (anzahl[h] === 1) {
        t2[h] = d;
        if (vorw[h] === vor) gleich[h] = 1;
      }
      anzahl[h]++;
    }
  }
  return {
    a: A, b: B, t1, t2, anzahl, gleichsinnig: gleich, vorwaerts: vorw, belegt: belegt.subarray(0, zahl), zahl,
    platz: (a, b) => {
      const [x, y] = a < b ? [a, b] : [b, a];
      const h = suchen(x, y);
      return anzahl[h] ? h : -1;
    },
  };
}

// ── Maße ───────────────────────────────────────────────────────────────────────────────────────────────────
export function volumen(n: NetzDaten): number {
  const p = n.positionen, ix = n.indizes;
  let v = 0;
  for (let i = 0; i < ix.length; i += 3) {
    const a = 3 * ix[i], b = 3 * ix[i + 1], c = 3 * ix[i + 2];
    const ax = p[a], ay = p[a + 1], az = p[a + 2], bx = p[b], by = p[b + 1], bz = p[b + 2], cx = p[c], cy = p[c + 1], cz = p[c + 2];
    v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

export function huelle(p: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const x = p[i + a];
      if (x < min[a]) min[a] = x;
      if (x > max[a]) max[a] = x;
    }
  return { min, max };
}
export const diagonale = (h: { min: number[]; max: number[] }) => (Number.isFinite(h.min[0]) ? Math.hypot(h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]) : 0);

// Zusammenhangskomponenten über gemeinsame Punkte (Union-Find): Teil je Dreieck und Anzahl
export function teile(n: NetzDaten): { teil: Uint32Array; anzahl: number } {
  const punkte = n.positionen.length / 3;
  const eltern = new Int32Array(punkte);
  for (let i = 0; i < punkte; i++) eltern[i] = i;
  const wurzel = (x: number) => {
    while (eltern[x] !== x) x = eltern[x] = eltern[eltern[x]];
    return x;
  };
  const ix = n.indizes;
  for (let i = 0; i < ix.length; i += 3) {
    const a = wurzel(ix[i]), b = wurzel(ix[i + 1]), c = wurzel(ix[i + 2]);
    if (a !== b) eltern[b] = a;
    const a2 = wurzel(a);
    if (a2 !== c) eltern[c] = a2;
  }
  const nummer = new Int32Array(punkte).fill(-1);
  let anzahl = 0;
  const teil = new Uint32Array(ix.length / 3);
  for (let d = 0; d < teil.length; d++) {
    const w = wurzel(ix[3 * d]);
    if (nummer[w] < 0) nummer[w] = anzahl++;
    teil[d] = nummer[w];
  }
  return { teil, anzahl };
}

// Manifold-Prüfung und Maße. `geschlossen` heißt: jede Kante hat genau zwei Dreiecke, die sie gegenläufig
// durchlaufen – die Bedingung, unter der manifold-3d ein Netz annimmt.
export function pruefen(n: NetzDaten, kt: KantenTabelle = kantenTabelle(n.indizes)): NetzPruefung {
  let offen = 0, mehrfach = 0, falsch = 0;
  for (const h of kt.belegt) {
    const z = kt.anzahl[h];
    if (z === 1) offen++;
    else if (z > 2) mehrfach++;
    else if (kt.gleichsinnig[h]) falsch++;
  }
  const p = n.positionen, ix = n.indizes;
  let flaeche = 0, flach = 0;
  const hl = huelle(p);
  const eps = (1e-7 * diagonale(hl)) ** 2;
  for (let i = 0; i < ix.length; i += 3) {
    const a = 3 * ix[i], b = 3 * ix[i + 1], c = 3 * ix[i + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l2 = nx * nx + ny * ny + nz * nz;
    if (l2 <= eps) flach++;
    flaeche += Math.sqrt(l2) / 2;
  }
  return {
    punkte: p.length / 3,
    dreiecke: ix.length / 3,
    offeneKanten: offen,
    mehrfachKanten: mehrfach,
    falscheKanten: falsch,
    flach,
    teile: teile(n).anzahl,
    geschlossen: offen === 0 && mehrfach === 0 && falsch === 0,
    volumen: volumen(n),
    flaeche,
    min: hl.min,
    max: hl.max,
  };
}

// Kurztext für Meldungen: was an einem Netz nicht stimmt (leer, wenn geschlossen)
export function maengelText(p: Pick<NetzPruefung, "offeneKanten" | "mehrfachKanten" | "falscheKanten" | "geschlossen" | "volumen">): string {
  if (p.geschlossen) return p.volumen < 0 ? (inGefuehrt() ? tr("Flächen zeigen nach innen") : WERKSTATT_TEXTE.nachInnen) : "";
  const z = (n: number, eins: string, viele: string) => (n ? `${n.toLocaleString(gebiet())} ${n === 1 ? eins : viele}` : null);
  return [z(p.offeneKanten, tr("offene Kante"), tr("offene Kanten")), z(p.mehrfachKanten, tr("Kante mit mehr als zwei Flächen"), tr("Kanten mit mehr als zwei Flächen")), inGefuehrt() ? z(p.falscheKanten, tr("Kante mit gegeneinander zeigenden Flächen"), tr("Kanten mit gegeneinander zeigenden Flächen")) : z(p.falscheKanten, ...WERKSTATT_TEXTE.verdreht)]
    .filter(Boolean)
    .join(", ");
}

// ── Transformieren ────────────────────────────────────────────────────────────────────────────────────────
// Matrix spaltenweise (three.js). Gespiegelt (det < 0): Windung drehen, sonst zeigte das Netz nach innen
// (wie Blender). Rechnet in double, speichert Float32.
export function transformieren(n: NetzDaten, m: readonly number[]): NetzDaten {
  const p = n.positionen;
  const q = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    q[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    q[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    q[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  const det = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  let ix = n.indizes;
  if (det < 0) {
    ix = new Uint32Array(ix);
    for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  }
  return { positionen: q, indizes: ix };
}

export const istEinheit = (m: readonly number[] | undefined) => !m || m.every((x, i) => x === (i % 5 === 0 ? 1 : 0));
