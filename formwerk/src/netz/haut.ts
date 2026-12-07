// Skelett und Hautgewichte eines Netzes („Haut“): je Knochen Name, Elternknochen und Bindepose, je Punkt bis zu vier
// Knochen mit Gewicht. Kommt aus einer geskinnten FBX (import/fbx-skelett.ts) und dient der Umrechnung einer Rüstung auf
// die Gliederpuppe (cosplay/umrechnung.ts).
//
// Bindepose: 4×4 spaltenweise wie überall in Formwerk – die Lage des Knochens (Ursprung = Gelenk, Spalten = Achsen) in
// den Koordinaten der Punkte. Umrechnen, Drehen und Zusammenfassen der Netzteile führen die Haut mit (hautTransformieren,
// hautZusammenfassen); das Verschweißen beim Anlegen legt bitgleiche Punkte zusammen, hautVerschweissen ordnet die
// Gewichte danach den neuen Punkten zu.
//
// Ursprung: eine umgerechnete Haut (cosplay/anpassen.ts) merkt sich, wo Punkte und Knochen vor dem Umrechnen lagen
// (je jetzigem Punkt, in denselben Koordinaten). Ein erneutes Anpassen rechnet von dort aus – dieselbe Figur ergibt so
// wieder dasselbe Netz, eine andere Figur sammelt keine Verzerrung an. Transformieren und Verschweißen führen ihn mit,
// Zusammenfassen lässt ihn weg (die Knochen allein reichen dann).
//
// Ablage: zur Laufzeit an den (unveränderlichen) Netzdaten – Rückgängig behält sie, weil Momentaufnahmen die Netzdaten
// teilen. Ins Projekt kommt sie als eigene Datei neben dem Netz (netz/haut-format.ts, app/projekt.ts, NetzRef.haut).
//
// Was mit der Haut geschieht (Entscheidung je Operation – die Haut hängt an der IDENTITÄT der Netzdaten):
//   - Verschieben, Drehen, Skalieren, Spiegeln: ändern nur die Platzierung des Objekts, die Netzpunkte bleiben, wie sie
//     sind. Die Haut bleibt gültig (Bindepose gilt in Netzkoordinaten, die Platzierung führt sie mit).
//   - Duplizieren, Rückgängig/Wiederholen, Gruppieren, Einfügen aus einer Datei: teilen dieselben Netzdaten, also auch
//     dieselbe (unveränderliche) Haut – die Kopie hat sie ebenfalls, ändert man die Kopie, entstehen neue Netzdaten.
//   - Import (import/einfuegen.ts): Punkte werden 1:1 umgerechnet bzw. verschweißt → hautTransformieren,
//     hautZusammenfassen, hautVerschweissen.
//   - Speichern, Autosave, Sicherung, Verlauf in der Datei: eigene Haut-Datei je Inhalt (haut-format.ts).
//   - Netz reparieren, Netz schneiden, Netz-Boolean, Ausschnitt, Druckfertig machen/Verdicken, Zerleger, in Körper
//     umwandeln, An Gliederpuppe anpassen: die Topologie wechselt (Punkte entfallen, kommen dazu oder wandern), das
//     Ergebnis sind neue Netzdaten OHNE Haut. Eine Zuordnung „bester Punkt“ gäbe falsch zugeordnete Gewichte; ohne
//     Haut fehlt nur das Skelett, mit falscher wäre die Rüstung stillschweigend verzerrt.

import type { Matrix4 } from "../kern2/protokoll.ts";
import type { NetzDaten } from "../szene/szene.ts";
import { tr } from "../sprache/sprache.ts";

export const HAUT_JE_PUNKT = 4;
// Knochennummern stehen als Uint16 in der Haut
export const HAUT_KNOCHEN_MAX = 65_535;

export interface Knochen {
  readonly name: string;
  readonly eltern: number; // Index in `knochen`, −1 = Wurzel
  readonly bindung: Matrix4; // Bindepose in Punktkoordinaten (spaltenweise)
}

export interface HautUrsprung {
  readonly positionen: Float32Array; // x y z je jetzigem Punkt
  readonly knochen: readonly Knochen[]; // gleiche Reihenfolge wie `knochen` der Haut
}

export interface Haut {
  readonly knochen: readonly Knochen[];
  readonly indizes: Uint16Array; // je Punkt HAUT_JE_PUNKT Knochennummern
  readonly gewichte: Float32Array; // je Punkt HAUT_JE_PUNKT Gewichte (Summe 1 oder 0 = ohne Knochen)
  readonly ursprung?: HautUrsprung;
}

const ablage = new WeakMap<NetzDaten, Haut>();
export const hautVon = (n: NetzDaten): Haut | null => ablage.get(n) ?? null;
export function hautSetzen(n: NetzDaten, h: Haut): void {
  const fehler = hautPruefen(h, n.positionen.length / 3);
  if (fehler) throw new Error(tr`Haut passt nicht zum Netz (${fehler})`);
  ablage.set(n, h);
}

const UTF8 = new TextEncoder();
// Längste Knochenbezeichnung im Speicherformat (UTF-8-Bytes)
export const HAUT_NAME_MAX = 1024;

/**
 * Ist die Haut in sich stimmig und passt sie zu einem Netz mit `punkte` Punkten? Null = ja, sonst der Grund. Prüft
 * auch, was eine fremde Datei falsch haben kann: Knochenzahl, Längen, Knochennummern, Elternkette (keine Schleife),
 * endliche Zahlen, Gewichte ≥ 0.
 */
export function hautPruefen(h: Haut, punkte: number): string | null {
  const nk = h.knochen.length;
  if (nk < 1) return tr("kein Knochen");
  if (nk > HAUT_KNOCHEN_MAX) return tr`mehr als ${HAUT_KNOCHEN_MAX} Knochen`;
  if (h.indizes.length !== punkte * HAUT_JE_PUNKT || h.gewichte.length !== punkte * HAUT_JE_PUNKT) return tr("Punktzahl");
  const skelett = skelettPruefen(h.knochen);
  if (skelett) return skelett;
  for (let i = 0; i < h.indizes.length; i++) if (h.indizes[i] >= nk) return tr("Knochennummer außerhalb");
  for (let i = 0; i < h.gewichte.length; i++) if (!(h.gewichte[i] >= 0) || !Number.isFinite(h.gewichte[i])) return tr("Gewicht ungültig");
  const u = h.ursprung;
  if (u) {
    if (u.positionen.length !== 3 * punkte || u.knochen.length !== nk) return tr("Ursprung passt nicht");
    for (let i = 0; i < u.positionen.length; i++) if (!Number.isFinite(u.positionen[i])) return tr("Ursprung ungültig");
    if (!u.knochen.every((k) => k.bindung.length === 16 && k.bindung.every(Number.isFinite))) return tr("Ursprung ungültig");
  }
  return null;
}

// Geprüfte Skelette (je Knochenliste, nach Identität): viele Netzteile teilen eines (import/fbx-skelett.ts,
// hautTransformieren) – geprüft wird es dann einmal, nicht je Teil. Eine Knochenliste ändert sich nach dem Anlegen nie.
const skelettGeprueft = new WeakMap<readonly Knochen[], string | null>();
/** Ist das Skelett in sich stimmig (Knochenzahl, Eltern ohne Schleife, Bindepose endlich, Namenslänge)? Null = ja. */
export function skelettPruefen(knochen: readonly Knochen[]): string | null {
  const bekannt = skelettGeprueft.get(knochen);
  if (bekannt !== undefined) return bekannt;
  const fehler = skelettPruefenOhneMerken(knochen);
  skelettGeprueft.set(knochen, fehler);
  return fehler;
}
function skelettPruefenOhneMerken(knochen: readonly Knochen[]): string | null {
  const nk = knochen.length;
  if (nk < 1) return tr("kein Knochen");
  if (nk > HAUT_KNOCHEN_MAX) return tr`mehr als ${HAUT_KNOCHEN_MAX} Knochen`;
  const zustand = new Uint8Array(nk); // 0 offen, 1 auf dem Weg, 2 geprüft
  for (let i = 0; i < nk; i++) {
    const k = knochen[i];
    if (!Number.isInteger(k.eltern) || k.eltern < -1 || k.eltern >= nk || k.eltern === i) return tr`Elternknochen von ${i}`;
    if (k.bindung.length !== 16 || !k.bindung.every(Number.isFinite)) return tr`Bindepose von ${i}`;
    if (typeof k.name !== "string" || UTF8.encode(k.name).length > HAUT_NAME_MAX) return tr`Name von ${i}`;
  }
  for (let i = 0; i < nk; i++) {
    const weg: number[] = [];
    let j = i;
    while (j >= 0 && zustand[j] === 0) (zustand[j] = 1, weg.push(j), (j = knochen[j].eltern));
    if (j >= 0 && zustand[j] === 1) return tr("Elternkette ist eine Schleife");
    for (const x of weg) zustand[x] = 2;
  }
  return null;
}

// a · b, spaltenweise (erst b, dann a)
function mal(a: Matrix4, b: Matrix4): Matrix4 {
  const r = new Array<number>(16).fill(0);
  for (let s = 0; s < 4; s++) for (let z = 0; z < 4; z++) for (let i = 0; i < 4; i++) r[s * 4 + z] += a[i * 4 + z] * b[s * 4 + i];
  return r;
}

// Umgerechnete Skelette je Ausgangsliste und Matrix: alle Teile einer Datei werden mit derselben Matrix umgerechnet
// (Weltlage, Einheit, Achsen) – sie teilen danach weiter EIN Skelett statt je Teil einer Kopie (Teile × Knochen).
// Je Ausgangsliste höchstens UMGERECHNET_MAX Matrizen (die ältesten fallen heraus).
const umgerechnet = new WeakMap<readonly Knochen[], Map<string, readonly Knochen[]>>();
const UMGERECHNET_MAX = 8;
function knochenTransformieren(ks: readonly Knochen[], m: Matrix4): readonly Knochen[] {
  const schluessel = m.join(",");
  let je = umgerechnet.get(ks);
  const da = je?.get(schluessel);
  if (da) return da;
  const neu = ks.map((k) => ({ ...k, bindung: mal(m, k.bindung) }));
  if (!je) umgerechnet.set(ks, (je = new Map()));
  if (je.size >= UMGERECHNET_MAX) je.delete(je.keys().next().value!);
  je.set(schluessel, neu);
  return neu;
}

/**
 * Haut nach einer Transformation `m` der Punkte (Einheit, Achsen, Drehung): die Knochen gehen mit, die Gewichte bleiben.
 * Dasselbe Skelett mit derselben Matrix ergibt dieselbe (geteilte) Knochenliste.
 */
export function hautTransformieren(h: Haut, m: Matrix4): Haut {
  const aus: Haut = { ...h, knochen: knochenTransformieren(h.knochen, m) };
  if (!h.ursprung) return aus;
  const p = h.ursprung.positionen, q = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) q[i + a] = m[a] * p[i] + m[4 + a] * p[i + 1] + m[8 + a] * p[i + 2] + m[12 + a];
  return { ...aus, ursprung: { positionen: q, knochen: knochenTransformieren(h.ursprung.knochen, m) } };
}

/**
 * Haut mehrerer Teile in der Reihenfolge ihrer Punkte (wie zusammenfassen in import/netzteile.ts). Teile ohne Haut
 * oder mit anderem Skelett (anderes Knochen-Objekt) bekommen keine Gewichte. Ohne jede Haut: null.
 */
export function hautZusammenfassen(teile: readonly { positionen: Float32Array; haut?: Haut }[]): Haut | null {
  if (!teile.some((t) => t.haut)) return null;
  // Gemeinsames Skelett nach Inhalt (Name + Bindepose), nicht nach Identität: der Import rechnet jedes Teil für sich um
  // (hautTransformieren), die Knochenlisten sind dann gleich, aber nicht dieselben. Verschiedene Skelette werden vereint.
  const knochen: { name: string; eltern: number; bindung: Matrix4 }[] = [];
  const nachInhalt = new Map<string, number>();
  const inhalt = (k: Knochen) => `${k.name}\u0000${k.bindung.join(",")}`;
  const punkte = teile.reduce((s, t) => s + t.positionen.length / 3, 0);
  const indizes = new Uint16Array(punkte * HAUT_JE_PUNKT);
  const gewichte = new Float32Array(punkte * HAUT_JE_PUNKT);
  // Teile mit derselben Knochenliste (geteilt, siehe hautTransformieren) brauchen den Vergleich nach Inhalt nur einmal
  const karten = new Map<readonly Knochen[], number[]>();
  let p = 0;
  for (const t of teile) {
    const h = t.haut;
    let karte = h && karten.get(h.knochen);
    const neu = h && !karte ? h.knochen.filter((k) => !nachInhalt.has(inhalt(k))).length : 0;
    // zu viele Knochen zusammen: dieses Teil bleibt ohne Gewichte (wie vorher jedes Teil mit fremdem Skelett)
    if (h && (karte || knochen.length + neu <= HAUT_KNOCHEN_MAX)) {
      if (!karte) {
        const vorher = knochen.length;
        karte = h.knochen.map((k) => {
          const s = inhalt(k);
          let i = nachInhalt.get(s);
          if (i === undefined) (i = knochen.length), nachInhalt.set(s, i), knochen.push({ name: k.name, eltern: k.eltern, bindung: k.bindung });
          return i;
        });
        for (let i = vorher; i < knochen.length; i++) if (knochen[i].eltern >= 0) knochen[i].eltern = karte[knochen[i].eltern];
        karten.set(h.knochen, karte);
      }
      const o = p * HAUT_JE_PUNKT;
      for (let i = 0; i < h.indizes.length; i++) indizes[o + i] = karte[h.indizes[i]];
      gewichte.set(h.gewichte, o);
    }
    p += t.positionen.length / 3;
  }
  return { knochen, indizes, gewichte };
}

/**
 * Haut für die verschweißten Punkte: das Anlegen (netz/netz.ts, aufbereiten) legt bitgleiche Punkte zusammen und
 * behält ihre Werte – jeder neue Punkt nimmt die Gewichte des ersten alten Punkts an derselben Stelle. Ein neuer
 * Punkt ohne Gegenstück (gibt es nach dem Anlegen nicht) bleibt ohne Knochen.
 */
export function hautVerschweissen(alt: Float32Array, h: Haut, neu: Float32Array): Haut {
  const b = new Uint32Array(neu.buffer, neu.byteOffset, neu.length);
  const suche = new PunktSuche(alt);
  const n = neu.length / 3;
  const indizes = new Uint16Array(n * HAUT_JE_PUNKT);
  const gewichte = new Float32Array(n * HAUT_JE_PUNKT);
  const ursprung = h.ursprung && new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = suche.finden(b[3 * i], b[3 * i + 1], b[3 * i + 2]);
    if (j < 0) {
      // ohne Gegenstück: der Punkt bleibt auch im Ursprung, wo er ist
      if (ursprung) ursprung.set(neu.subarray(3 * i, 3 * i + 3), 3 * i);
      continue;
    }
    indizes.set(h.indizes.subarray(j * HAUT_JE_PUNKT, (j + 1) * HAUT_JE_PUNKT), i * HAUT_JE_PUNKT);
    gewichte.set(h.gewichte.subarray(j * HAUT_JE_PUNKT, (j + 1) * HAUT_JE_PUNKT), i * HAUT_JE_PUNKT);
    if (ursprung) ursprung.set(h.ursprung!.positionen.subarray(3 * j, 3 * j + 3), 3 * i);
  }
  return { knochen: h.knochen, indizes, gewichte, ...(ursprung && { ursprung: { positionen: ursprung, knochen: h.ursprung!.knochen } }) };
}

/**
 * Bitgleiche Punkte finden (x y z als Float32-Bits; der erste von mehreren gleichen gewinnt) – ohne Zeichenketten:
 * offene Adressierung über eine Streuung mit Zufallssalz. Eine Datei, die trotzdem lange Ketten erzwingt, kostet
 * höchstens ein Vielfaches der Punktzahl an Schritten; danach sucht die Tabelle über eine Map (wie früher) weiter.
 */
export class PunktSuche {
  private readonly bits: Uint32Array;
  private readonly platz: Int32Array;
  private readonly maske: number;
  private readonly salz = (Math.random() * 2 ** 32) >>> 0;
  private schritte = 0;
  private readonly schritteMax: number;
  private ersatz: Map<string, number> | null = null;
  readonly anzahl: number;
  constructor(punkte: Float32Array) {
    this.anzahl = Math.floor(punkte.length / 3);
    this.bits = new Uint32Array(punkte.buffer, punkte.byteOffset, this.anzahl * 3);
    let g = 16;
    while (g < 2 * this.anzahl) g *= 2;
    this.platz = new Int32Array(g).fill(-1);
    this.maske = g - 1;
    this.schritteMax = 64 * this.anzahl + 1_000_000;
    const u = this.bits;
    for (let i = 0; i < this.anzahl && !this.ersatz; i++) {
      const a = u[3 * i], b = u[3 * i + 1], c = u[3 * i + 2];
      let s = this.streu(a, b, c);
      for (;;) {
        const j = this.platz[s];
        if (j < 0) {
          this.platz[s] = i;
          break;
        }
        if (u[3 * j] === a && u[3 * j + 1] === b && u[3 * j + 2] === c) break;
        if (++this.schritte > this.schritteMax) {
          this.ersatzBauen();
          break;
        }
        s = (s + 1) & this.maske;
      }
    }
  }
  private streu(a: number, b: number, c: number): number {
    let h = this.salz ^ Math.imul(a, 0xcc9e2d51);
    h = Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64;
    h ^= Math.imul(b ^ this.salz, 0x1b873593);
    h = Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64;
    h ^= Math.imul(c, 0x85ebca6b) ^ (c >>> 7);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h & this.maske;
  }
  private ersatzBauen(): void {
    const k = new Map<string, number>(), u = this.bits;
    for (let i = 0; i < this.anzahl; i++) {
      const s = `${u[3 * i]},${u[3 * i + 1]},${u[3 * i + 2]}`;
      if (!k.has(s)) k.set(s, i);
    }
    this.ersatz = k;
  }
  /** Nummer des ersten Punkts mit genau diesen Bits, sonst −1. */
  finden(a: number, b: number, c: number): number {
    if (this.ersatz) return this.ersatz.get(`${a},${b},${c}`) ?? -1;
    const u = this.bits;
    for (let s = this.streu(a, b, c); ; s = (s + 1) & this.maske) {
      const j = this.platz[s];
      if (j < 0) return -1;
      if (u[3 * j] === a && u[3 * j + 1] === b && u[3 * j + 2] === c) return j;
      if (++this.schritte > this.schritteMax) {
        this.ersatzBauen();
        return this.finden(a, b, c);
      }
    }
  }
}

/** Wie viele Punkte an mindestens einem Knochen hängen. */
export function hautPunkteMitKnochen(h: Haut): number {
  let n = 0;
  for (let i = 0; i < h.gewichte.length; i += HAUT_JE_PUNKT) if (h.gewichte[i] + h.gewichte[i + 1] + h.gewichte[i + 2] + h.gewichte[i + 3] > 0) n++;
  return n;
}
