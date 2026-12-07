// „Druckfertig“ (Etappe 5 der Rüstung): ein Netz in einem Zug prüfen, Innenteile entfernen, zur Schale mit fester
// Wandstärke verdicken und die Wand nachmessen. Rein und ohne Oberfläche – läuft im Netz-Worker (logik.ts) oder direkt
// in Node. Die Rechnung selbst steht in verdicken.ts (Abstandsfeld, kein Kern nötig).
//
// Ablauf: netzPruefen (Zustand des Eingangs) → Innengeometrie entfernen (nur auf Wunsch) → verdicken → mindestwand.
// Offene Netze werden zur Schale der Gesamtdicke `dicke` um die Fläche, geschlossene wachsen nach innen oder außen.
// Geschlossene Teile ohne Volumen (gegensinnige Doppelflächen, doppelflaechenTrennen) gelten dabei als offene Fläche.
// Auflösung 0 = automatisch: so fein wie möglich (höchstens ein Drittel der Wand), aber nicht über AUTO_PUNKTE
// Gitterpunkte – darüber würde die Rechnung zu lange dauern; das Ergebnis nennt die gewählte Auflösung.

import { aufbereiten, pruefen } from "./netz.ts";
import { kantenAuftrennen, reparieren } from "./reparatur.ts";
import { netzPruefen, mindestwand, innengeometrieEntfernen, verdicken, type Dreiecksnetz, type WandMessung } from "./verdicken.ts";
import { NetzFehler, type NetzDaten } from "./typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export interface DruckfertigOptionen {
  innenEntfernen: boolean;
  dicke: number; // Wandstärke in mm
  richtung: "innen" | "aussen"; // nur bei geschlossenen Teilen
  aufloesung: number; // Gitterweite in mm; 0 = automatisch
  mindest: number; // Mindestwand in mm: dünnere Stellen werden gezählt
}
export interface DruckfertigBericht {
  offeneKanten: number; // vor dem Verdicken (Eingang)
  teile: number; // Zusammenhangsteile des Eingangs
  ueberschneidungen: number | null; // Paare sich schneidender Dreiecke im Eingang; null = nicht geprüft (zu groß)
  innenteile: number; // entfernte, ganz eingeschlossene Teile
  geschlossen: boolean; // Eingang war geschlossen (sonst: Fläche verdickt)
  aufloesung: number; // gerechnete Gitterweite in mm
  dicke: number;
  duennste: number | null; // gemessene dünnste Wand in mm (null: nirgends eine Gegenwand gefunden)
  stellenUnterMindest: number; // Messstellen unter der Mindestwand
  gemessen: number; // Messstellen insgesamt
  mindest: number;
  dreiecke: number; // des Ergebnisses
  volumen: number; // des Ergebnisses
  bereinigt: number; // vor dem Rechnen verworfene Dreiecke des Eingangs (doppelte Punkte, Duplikate, ohne Fläche)
  aufgetrennt?: number; // Kanten mit mehr als zwei Flächen, vor dem Rechnen aufgetrennt (reparatur.ts kantenAuftrennen)
  // Geschlossene Teile ohne Volumen (gegensinnige Doppelflächen), beidseitig wie eine offene Fläche verdickt
  // (doppelflaechenTrennen). Gab es nur solche, gilt der Eingang als Fläche (geschlossen = false)
  doppelflaechen?: number;
  // Gibt es daneben echte Körper, sind Körper- und Kartenschale zwei eigene Hüllen im selben Netz (der Slicer vereinigt
  // sie). Wo eine Karte in oder an der Körperwand liegt, überdecken sie sich: Das ist dieser Raum in mm³ (Stichprobe auf
  // dem halben Rechengitter), im Volumen nur einmal gezählt. Die Wand wird je Hülle für sich gemessen. Fehlt: keine Überdeckung
  ueberlappung?: number;
  // Robustere Wandzahlen (das Minimum allein hängt an einzelnen Stellen: Messerkanten, Platten unter der Wandstärke):
  wandPerzentil1: number | null; // 1 % der gemessenen Fläche ist dünner als dieser Wert (mm; flächengewichtet; null: keine Gegenwand)
  anteilUnterMindest: number; // Flächenanteil (0…1) unter der Mindestwand
  duennsteStelle: [number, number, number] | null; // Lage der dünnsten Messstelle in mm (Netzkoordinaten des Teils)
  ungueltigeStellen: number; // Messstellen ohne gültige Gegenwand (Windung passt dort nicht), nicht mitgezählt
  // Diese „verdeckten“ Stellen eigens gemessen (bis zum ersten Austritt aus dem eigenen Teil): bei sich durchdringenden
  // Teilen die Wand des Teils für sich – in der Vereinigung kann sie dort dicker sein, also eine Warnung, keine Messung
  // der fertigen Wand. Dünnster Wert in mm (null: keine verdeckte Stelle) und Zahl unter der Mindestwand
  verdeckteDuennste?: number | null;
  verdeckteUnterMindest?: number;
  // Flächenanteil (0…1) der Vorlage, der schon dünner als die Mindestwand ist – nur bei geschlossenen Teilen nach innen,
  // sonst null (auch, wenn die Messung der Vorlage scheitert: sie bricht den Lauf nie ab). Nach innen verdicken höhlt nur
  // aus und macht solche Platten nicht dicker: Sie bleiben dünne Stellen. Gemessen wird eine Stichprobe von höchstens
  // VORLAGE_DREIECKE Dreiecken.
  // Vorbehalt: Durchdringt sich die Vorlage (ueberschneidungen > 0), misst der Strahl dort die Wand des einzelnen Teils,
  // nicht die der Vereinigung – der Anteil ist dann eher zu hoch (Stellen innerhalb eines anderen Teils zählen als dünn).
  vorlageUnterMindest: number | null;
}

export const DICKE_MIN = 0.2, DICKE_MAX = 50;
export const MINDEST_MIN = 0.05, MINDEST_MAX = 10;
export const AUTO_PUNKTE = 6_000_000; // Obergrenze der Gitterpunkte bei automatischer Auflösung (≈ eine Minute)
const WUNSCH_PUNKTE = 2_000_000; // über so vielen Gitterpunkten wird die Wunschweite (Wand/3) schrittweise gröber
const MESS_DREIECKE = 200_000; // darüber misst die Wand nur noch jedes n-te Dreieck
const PRUEF_DREIECKE = 150_000; // darüber wird die Selbstüberschneidung nicht geprüft
const VORLAGE_DREIECKE = 50_000; // Stichprobe für die Vorlagenmessung (nur ein Anteil, kein Minimum gefragt)

/** Wie viel der Vorlage ist schon dünner als die Mindestwand? Stichprobe von höchstens VORLAGE_DREIECKE Dreiecken.
 *  Ein Fehler der Messung ergibt null – die Vorlage ist nur ein Hinweis und darf den Lauf nie abbrechen. */
export function vorlageMessen(vorlage: Dreiecksnetz, mindest: number): number | null {
  try {
    return mindestwand(vorlage, mindest, Math.max(1, Math.ceil(vorlage.indices.length / 3 / VORLAGE_DREIECKE))).anteilUnter;
  } catch {
    return null;
  }
}

/** Gitterpunkte, die verdicken() bei Weite h für ein Netz mit dieser Ausdehnung anlegt. */
export function gitterPunkte(ausdehnung: readonly number[], dicke: number, h: number): number {
  const rand = dicke + 2 * h;
  return ausdehnung.reduce((p, e) => p * (Math.ceil((e + 2 * rand) / h) + 1), 1);
}

/** Automatische Auflösung: Wand/3 (mindestens so fein wie nötig), gröber bis höchstens Wand/2, solange das Gitter über
 *  dem Wunschumfang liegt oder eine Achse mehr als 256 Punkte bräuchte (lange, flache Stücke: wenige Punkte insgesamt,
 *  aber eine lange Achse). null: auch bei Wand/2 zu groß (Grenze 256 je Achse oder AUTO_PUNKTE). */
export function aufloesungWaehlen(ausdehnung: readonly number[], dicke: number): number | null {
  let h = dicke / 3;
  const gut = (x: number) => ausdehnung.every((e) => Math.ceil((e + 2 * (dicke + 2 * x)) / x) + 1 <= 256);
  while (h < dicke / 2 && (gitterPunkte(ausdehnung, dicke, h) > WUNSCH_PUNKTE || !gut(h))) h = Math.min(dicke / 2, h * 1.1);
  return gut(h) && gitterPunkte(ausdehnung, dicke, h) <= AUTO_PUNKTE ? h : null;
}

/** Größte Kante in mm, die bei dieser Wandstärke noch in einem Zug gerechnet wird, für die Meldung „zu groß“:
 *  `[x, y, z]` gibt die Form vor (Würfel [1, 1, 1], Streifen [1, 0, 0]). Jedes Teil, dessen Maße alle darunter liegen,
 *  bekommt eine Rechenweite (aufloesungWaehlen wächst mit jeder Kante nur). */
function groessteBei(dicke: number, form: readonly number[]): number {
  let lo = 0, hi = 4000;
  while (hi - lo > 1) {
    const mitte = (lo + hi) / 2;
    if (aufloesungWaehlen(form.map((f) => f * mitte), dicke) !== null) lo = mitte;
    else hi = mitte;
  }
  return Math.floor(lo);
}

/** Längste Würfelkante in mm, die bei dieser Wandstärke noch in einem Zug gerechnet wird (für die Meldung „zu groß“). */
export const groessteKante = (dicke: number): number => groessteBei(dicke, [1, 1, 1]);
/** Größte Länge eines schmalen, flachen Stücks in mm (Grenze 256 Punkte je Achse bei Wand/2; für die Meldung „zu groß“). */
export const groessteLaenge = (dicke: number): number => groessteBei(dicke, [1, 0, 0]);

/** Dreiecke ohne Fläche (drei Punkte auf einer Geraden) durch Zusammenziehen der kurzen Kante entfernen: der mittlere Punkt
 *  rutscht auf den näheren Endpunkt, die Dreiecke, die dabei zwei gleiche Punkte bekommen, fallen weg. So bleibt ein dichtes
 *  Teil dicht (eine bloße Löschung risse ein Loch). Ketten solcher Dreiecke (Schnittkanten mit mehreren Zwischenpunkten)
 *  löst die Wiederholung. Gezogen wird nur, wenn dabei keine Nachbarfläche aus ihrer Ebene kippt (Abweichung ≤ `toleranz`,
 *  so beim T-Stoß an einer Schnittkante); sonst bleibt das Dreieck stehen – das erledigt danach die Reparatur (teilt den
 *  Nachbarn, statt einen Punkt zu verschieben). */
function flaechenloseZusammenziehen(netz: NetzDaten, toleranz: number): NetzDaten {
  const p = netz.positionen;
  const eltern = new Uint32Array(p.length / 3).map((_, i) => i);
  const wurzel = (i: number) => { while (eltern[i] !== i) i = eltern[i] = eltern[eltern[i]]; return i; };
  const abst = (a: number, b: number) => Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2]);
  // Normale (nicht normiert) eines Dreiecks aus Punktnummern
  const normale = (a: number, b: number, c: number) => {
    const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
    const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  let ix = netz.indizes;
  for (let lauf = 0; lauf < 8; lauf++) {
    // Kandidaten: je Flächenlosem der mittlere Punkt und der nähere Endpunkt
    const kandidaten = new Map<number, number>();
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, c] = [wurzel(ix[t]), wurzel(ix[t + 1]), wurzel(ix[t + 2])];
      if (a === b || b === c || a === c || Math.hypot(...normale(a, b, c)) !== 0) continue;
      // Gegenüber der längsten Kante liegt der mittlere Punkt; er geht auf den näheren der beiden anderen
      const [ab, bc, ca] = [abst(a, b), abst(b, c), abst(c, a)];
      const lang = Math.max(ab, bc, ca);
      const [mitte, nah] = lang === ab ? [c, ca < bc ? a : b] : lang === bc ? [a, ab < ca ? b : c] : [b, ab < bc ? a : c];
      if (!kandidaten.has(mitte)) kandidaten.set(mitte, nah);
    }
    if (!kandidaten.size) break;
    // Prüfen: jede Fläche am mittleren Punkt, die bleibt, muss die Verschiebung in ihrer Ebene haben
    const kippt = new Set<number>();
    for (let t = 0; t < ix.length; t += 3) {
      const d = [wurzel(ix[t]), wurzel(ix[t + 1]), wurzel(ix[t + 2])];
      if (d[0] === d[1] || d[1] === d[2] || d[0] === d[2]) continue;
      for (const m of d) {
        const nah = kandidaten.get(m);
        if (nah === undefined || kippt.has(m) || d.includes(nah)) continue; // fällt beim Ziehen ohnehin weg
        const n = normale(d[0], d[1], d[2]), l = Math.hypot(n[0], n[1], n[2]);
        if (l === 0) continue;
        const weg = (n[0] * (p[3 * nah] - p[3 * m]) + n[1] * (p[3 * nah + 1] - p[3 * m + 1]) + n[2] * (p[3 * nah + 2] - p[3 * m + 2])) / l;
        if (Math.abs(weg) > toleranz) kippt.add(m);
      }
    }
    // Ziehen; ein Punkt, der in diesem Lauf schon Ziel oder Quelle war, wartet auf den nächsten Lauf (Prüfung gilt dann neu)
    const beruehrt = new Set<number>();
    let geaendert = false;
    for (const [mitte, nah] of kandidaten) {
      if (kippt.has(mitte) || beruehrt.has(mitte) || beruehrt.has(nah)) continue;
      eltern[mitte] = nah;
      beruehrt.add(mitte).add(nah);
      geaendert = true;
    }
    if (!geaendert) break;
    const rest: number[] = [];
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, c] = [wurzel(ix[t]), wurzel(ix[t + 1]), wurzel(ix[t + 2])];
      if (a !== b && b !== c && a !== c) rest.push(a, b, c);
    }
    ix = Uint32Array.from(rest);
  }
  const rest: number[] = [];
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [wurzel(ix[t]), wurzel(ix[t + 1]), wurzel(ix[t + 2])];
    if (a !== b && b !== c && a !== c) rest.push(a, b, c);
  }
  return aufbereiten(p, Uint32Array.from(rest)).netz;
}

function ohneFlaechenlose(n: NetzDaten): NetzDaten {
  const p = n.positionen, ix = n.indizes, rest: number[] = [];
  for (let t = 0; t < ix.length; t += 3) {
    const o = [3 * ix[t], 3 * ix[t + 1], 3 * ix[t + 2]];
    const ux = p[o[1]] - p[o[0]], uy = p[o[1] + 1] - p[o[0] + 1], uz = p[o[1] + 2] - p[o[0] + 2];
    const vx = p[o[2]] - p[o[0]], vy = p[o[2] + 1] - p[o[0] + 1], vz = p[o[2] + 2] - p[o[0] + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) !== 0) rest.push(ix[t], ix[t + 1], ix[t + 2]);
  }
  return aufbereiten(p, Uint32Array.from(rest)).netz;
}

const hatFlaechenlose = (n: NetzDaten): boolean => {
  const p = n.positionen, ix = n.indizes;
  for (let t = 0; t < ix.length; t += 3) {
    const o = [3 * ix[t], 3 * ix[t + 1], 3 * ix[t + 2]];
    const ux = p[o[1]] - p[o[0]], uy = p[o[1] + 1] - p[o[0] + 1], uz = p[o[1] + 2] - p[o[0] + 2];
    const vx = p[o[2]] - p[o[0]], vy = p[o[2] + 1] - p[o[0] + 1], vz = p[o[2] + 2] - p[o[0] + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) === 0) return true;
  }
  return false;
};

/**
 * Eingang säubern: Punkte exakt verschweißen, Dreiecke mit doppeltem Punkt und Duplikate verwerfen, Dreiecke ohne Fläche
 * zusammenziehen – das Verdicken lehnt Dreiecke ohne Fläche ab, und Stücke aus dem Zerleger oder einem Boolean enthalten
 * sie gelegentlich (Schnittkanten mit Zwischenpunkten). Wäre ein dichtes Teil danach offen, übernimmt die Reparaturkette.
 * Ohne Fund bleibt der Eingang unverändert.
 */
function bereinigen(netz: NetzDaten): { netz: NetzDaten; verworfen: number; aufgetrennt: number } {
  const a = aufbereiten(netz.positionen, netz.indizes);
  const p = a.netz.positionen, ix = a.netz.indizes;
  const vorher = netz.indizes.length / 3;
  if (!hatFlaechenlose(a.netz)) return { netz: vorher !== ix.length / 3 || a.aufbereitung.verschweisst ? a.netz : netz, verworfen: vorher - ix.length / 3, aufgetrennt: 0 };
  // Dicht heißt hier: keine offene Kante. Verdrehte Kanten (gemischte Windung) zählen nicht dagegen – verdicken() misst
  // innen/außen über Strahlen, nicht über die Windung, und die Reparatur gleicht sie ohnehin an; zählten sie, risse
  // ohneFlaechenlose() einen geschlossenen Körper auf und er würde als offene Fläche verdickt. Kanten mit mehr als zwei
  // Flächen zählen ebenfalls nicht – die trennt die Reparatur (bzw. danach druckfertigRechnen) auf
  const dicht = ohneOffeneKante(a.netz);
  // Toleranz relativ zur Größe: Rechenrauschen an Schnittkanten ja, echte Formänderung nein
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], p[i + k])), (hi[k] = Math.max(hi[k], p[i + k]));
  const toleranz = 1e-5 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  let ergebnis = flaechenloseZusammenziehen(a.netz, toleranz);
  // Übrig gebliebene Flächenlose (Ziehen hätte die Form verbogen) oder ein aufgerissenes Teil: bei einem dichten Teil
  // teilt die Reparatur die Nachbarn. Eine offene Schale nie reparieren (das schlösse ihre Ränder) – dort fallen die
  // Flächenlosen einfach weg: ohne Fläche ändern sie die Form nicht, das Verdicken sieht nur die Flächen.
  // Die Reparatur trennt Kanten mit mehr als zwei Flächen schon selbst auf (bitgleiche Kopien, siehe hatKopien)
  let aufgetrennt = 0;
  const reparatur = () => {
    const r = reparieren(a.netz);
    aufgetrennt = r.bericht.schritte.aufgetrennt;
    return r.netz;
  };
  if (hatFlaechenlose(ergebnis)) ergebnis = dicht ? reparatur() : ohneFlaechenlose(ergebnis);
  else if (dicht && !ohneOffeneKante(ergebnis)) ergebnis = reparatur();
  return { netz: ergebnis, verworfen: Math.max(0, vorher - ergebnis.indizes.length / 3), aufgetrennt };
}

/** Nur exakt verschweißen (gleiche Lage = ein Punkt) und Dreiecke mit doppeltem Punkt verwerfen – Duplikate bleiben. */
function nurVerschweissen(n: NetzDaten): { netz: NetzDaten; verworfen: number } {
  const p = n.positionen, ix = n.indizes, nr = new Map<string, number>(), zu = new Uint32Array(p.length / 3), pos: number[] = [];
  for (let i = 0; i < zu.length; i++) {
    const s = `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`;
    let j = nr.get(s);
    if (j === undefined) nr.set(s, (j = pos.length / 3)), pos.push(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
    zu[i] = j;
  }
  const d: number[] = [];
  for (let t = 0; t < ix.length; t += 3) {
    if (!(ix[t] < zu.length && ix[t + 1] < zu.length && ix[t + 2] < zu.length)) continue;
    const a = zu[ix[t]], b = zu[ix[t + 1]], c = zu[ix[t + 2]];
    if (a !== b && b !== c && a !== c) d.push(a, b, c);
  }
  return { netz: { positionen: Float32Array.from(pos), indizes: Uint32Array.from(d) }, verworfen: ix.length / 3 - d.length / 3 };
}

const ohneOffeneKante = (n: NetzDaten): boolean => pruefen(n).offeneKanten === 0;

/** Enthält das Netz verschiedene Punkte an bitgleicher Lage? Das sind aufgetrennte Kanten (reparatur.ts kantenAuftrennen,
 *  auch innerhalb von reparieren) – ein späteres Verschweißen fügte sie wieder zusammen. */
// Direkt über die Bits der Punkte (nicht über aufbereiten(): das lässt getrennte Kopien seit netz.ts getrenntHalten
// bewusst getrennt und zählte sie dann nicht) – ein Durchlauf, Hash mit Kollisionsliste.
export const hatKopien = (n: NetzDaten): boolean => {
  const p = n.positionen, b = new Uint32Array(p.buffer, p.byteOffset, p.length);
  const erst = new Map<number, number>(), weitere = new Map<number, number[]>();
  for (let i = 0; i < p.length / 3; i++) {
    const x = b[3 * i], y = b[3 * i + 1], z = b[3 * i + 2];
    const gleich = (k: number) => b[3 * k] === x && b[3 * k + 1] === y && b[3 * k + 2] === z;
    const h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    const j = erst.get(h);
    if (j === undefined) {
      erst.set(h, i);
      continue;
    }
    if (gleich(j)) return true;
    const l = weitere.get(h);
    if (!l) weitere.set(h, [i]);
    else if (l.some(gleich)) return true;
    else l.push(i);
  }
  return false;
};

/** Mittlere Dicke (2·|Volumen| / Fläche) in mm, unter der ein geschlossenes Teil als Doppelfläche gilt. */
export const DOPPEL_DICKE = 0.01;

/**
 * Geschlossene Teile ohne Volumen finden: Karten aus zwei gegensinnigen, deckungsgleichen Flächen (Haarsträhnen, Zähne,
 * Umhang-Kanten in Spielmodellen; der Zerleger legt sie als ganze kleine Stücke ab). Nach innen oder außen verdickt
 * bekämen sie keine Wand (Innen und Außen fallen zusammen) – sie werden darum wie eine offene Fläche beidseitig verdickt.
 * Dazu wird jede Karte auf eine offene Fläche zurückgeführt: von gegensinnigen Duplikat-Paaren bleibt eine Kopie (nie
 * beide – sonst fehlte die Karte). Ist die Karte danach noch dicht (die Seiten sind verschieden trianguliert), kommt ein
 * kleines Hilfsdreieck in ihre Fläche dazu: es liegt in der Karte und ändert den Abstand zur Fläche nicht, macht sie aber
 * für verdicken() zur offenen Fläche. Zusammenhang über gemeinsame Kanten (Punktnummern), Fläche und Volumen je Teil.
 * null: kein solches Teil. `rest`: die übrigen (echten) Teile, null wenn es nur Karten gibt.
 */
export function doppelflaechenTrennen(n: Dreiecksnetz): { karten: Dreiecksnetz; rest: Dreiecksnetz | null; anzahl: number } | null {
  const p = n.positions, d = n.indices, anzahlD = d.length / 3;
  if (!anzahlD) return null;
  const eltern = new Uint32Array(anzahlD).map((_, i) => i);
  const wurzel = (i: number) => { while (eltern[i] !== i) i = eltern[i] = eltern[eltern[i]]; return i; };
  const kante = new Map<string, number>();
  for (let t = 0; t < anzahlD; t++)
    for (let k = 0; k < 3; k++) {
      const a = d[3 * t + k], b = d[3 * t + ((k + 1) % 3)], s = a < b ? `${a},${b}` : `${b},${a}`;
      const u = kante.get(s);
      if (u === undefined) kante.set(s, t);
      else eltern[wurzel(t)] = wurzel(u);
    }
  // Fläche und Volumen je Teil (Volumen bezogen auf einen Punkt des Teils: weit vom Ursprung kein Auslöschungsrauschen)
  const flaeche = new Map<number, number>(), volumen = new Map<number, number>(), bezug = new Map<number, number>();
  for (let t = 0; t < anzahlD; t++) {
    const w = wurzel(t);
    if (!bezug.has(w)) bezug.set(w, d[3 * t]);
    const o = 3 * bezug.get(w)!;
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => p[3 * d[3 * t + k] + j] - p[o + j]));
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    flaeche.set(w, (flaeche.get(w) ?? 0) + Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2);
    volumen.set(w, (volumen.get(w) ?? 0) + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6);
  }
  const karte = new Set<number>();
  for (const [w, f] of flaeche) if (f > 0 && (2 * Math.abs(volumen.get(w)!)) / f < DOPPEL_DICKE) karte.add(w);
  if (!karte.size) return null;
  // Gegensinnige Duplikate (gleiche Lage der drei Punkte, umgekehrter Umlauf): je Paar fällt eine Kopie weg
  const lage = (i: number) => `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`;
  const offenePaare = new Map<string, number[]>(); // Schlüssel des Gegenstücks → wartende Dreiecke
  const kartenD: number[] = [], restD: number[] = [];
  for (let t = 0; t < anzahlD; t++) {
    const tri = [d[3 * t], d[3 * t + 1], d[3 * t + 2]];
    if (!karte.has(wurzel(t))) { restD.push(...tri); continue; }
    const l = tri.map(lage), m = l.indexOf([...l].sort()[0]);
    const vor = [l[m], l[(m + 1) % 3], l[(m + 2) % 3]].join("|"), zurueck = [l[m], l[(m + 2) % 3], l[(m + 1) % 3]].join("|");
    const wartend = offenePaare.get(vor);
    if (wartend?.length) { wartend.pop(); continue; } // Gegenstück schon da: diese Kopie fällt weg
    const liste = offenePaare.get(zurueck);
    if (liste) liste.push(t); else offenePaare.set(zurueck, [t]);
    kartenD.push(...tri);
  }
  const pos = Array.from(p);
  // Noch keine offene Kante? Dann das Hilfsdreieck (größtes Dreieck, um seinen Schwerpunkt auf die Hälfte verkleinert)
  const zaehler = new Map<string, number>();
  for (let i = 0; i < kartenD.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = kartenD[i + k], b = kartenD[i + ((k + 1) % 3)], s = a < b ? `${a},${b}` : `${b},${a}`;
      zaehler.set(s, (zaehler.get(s) ?? 0) + 1);
    }
  if (![...zaehler.values()].some((z) => z === 1)) {
    let groesst = 0, best = -1;
    for (let i = 0; i < kartenD.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => 3 * kartenD[i + k]);
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const f = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      if (f > groesst) (groesst = f), (best = i);
    }
    const ecken = [0, 1, 2].map((k) => 3 * kartenD[best + k]);
    const mitte = [0, 1, 2].map((j) => (p[ecken[0] + j] + p[ecken[1] + j] + p[ecken[2] + j]) / 3);
    const erster = pos.length / 3;
    for (const e of ecken) pos.push(...[0, 1, 2].map((j) => (p[e + j] + mitte[j]) / 2));
    kartenD.push(erster, erster + 1, erster + 2);
  }
  const positions = Float32Array.from(pos);
  return {
    karten: { positions, indices: Uint32Array.from(kartenD) },
    rest: restD.length ? { positions: p, indices: Uint32Array.from(restD) } : null,
    anzahl: karte.size,
  };
}

const ausNetz = (n: NetzDaten): Dreiecksnetz => ({ positions: n.positionen, indices: n.indizes });
const zuNetz = (n: Dreiecksnetz): NetzDaten => ({ positionen: n.positions, indizes: n.indices });

/** Zwei Netze zu einem (Punkte hintereinander, Nummern des zweiten verschoben). */
function zusammenlegen(a: Dreiecksnetz, b: Dreiecksnetz): Dreiecksnetz {
  const positions = new Float32Array(a.positions.length + b.positions.length);
  positions.set(a.positions);
  positions.set(b.positions, a.positions.length);
  const indices = new Uint32Array(a.indices.length + b.indices.length), versatz = a.positions.length / 3;
  indices.set(a.indices);
  for (let i = 0; i < b.indices.length; i++) indices[a.indices.length + i] = b.indices[i] + versatz;
  return { positions, indices };
}

/** Oberfläche in mm² (für die Gewichtung zweier Wandmessungen). */
function flaecheVon(n: Dreiecksnetz): number {
  let summe = 0;
  const p = n.positions, d = n.indices;
  for (let i = 0; i < d.length; i += 3) {
    const a = d[i] * 3, b = d[i + 1] * 3, c = d[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    summe += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return summe;
}

/**
 * Zwei Wandmessungen (Körper- und Kartenschale, je für sich gemessen) zu einer. Gemeinsam gemessen träfe der Strahl dort,
 * wo sich die Hüllen überdecken, die andere Hülle und meldete Bruchteile eines Millimeters als Wand. Minimum, Stellen und
 * verdeckte Stellen addieren sich; der Anteil unter der Mindestwand ist nach Fläche gewichtet; das 1-%-Perzentil der
 * Vereinigung ist nicht genau bestimmbar – genommen wird das kleinere (vorsichtig).
 */
function wandZusammen(a: WandMessung, b: WandMessung, fa: number, fb: number): WandMessung {
  const ga = a.gemessen - a.ungueltig, gb = b.gemessen - b.ungueltig;
  const wa = ga > 0 ? fa : 0, wb = gb > 0 ? fb : 0;
  return {
    minimum: Math.min(a.minimum, b.minimum),
    stellen: [...a.stellen, ...b.stellen],
    duennsteStelle: a.minimum <= b.minimum ? a.duennsteStelle : b.duennsteStelle,
    perzentil1: Math.min(a.perzentil1, b.perzentil1),
    anteilUnter: wa + wb > 0 ? (a.anteilUnter * wa + b.anteilUnter * wb) / (wa + wb) : 0,
    gemessen: a.gemessen + b.gemessen,
    ungueltig: a.ungueltig + b.ungueltig,
    verdecktMinimum: Math.min(a.verdecktMinimum, b.verdecktMinimum),
    verdeckteStelle: a.verdecktMinimum <= b.verdecktMinimum ? a.verdeckteStelle : b.verdeckteStelle,
    verdecktUnter: a.verdecktUnter + b.verdecktUnter,
  };
}

/** Höchstens so viele Säulen zählt ueberlappungsVolumen (darüber wird das Raster gröber). */
const UEBERLAPP_SAEULEN = 1_000_000;

/**
 * Raum in mm³, den zwei geschlossene Hüllen gemeinsam einschließen: senkrechte Säulen im Abstand `s` (halbe
 * Rechenweite) durch den gemeinsamen Hüllquader, je Säule die Durchstoßpunkte beider Netze, paarweise zu Strecken im
 * Material (gerade Zahl, sonst bleibt die Säule weg), und die gemeinsame Länge. Die Säulen sind um einen krummen
 * Bruchteil versetzt, damit sie nicht genau durch Gitterkanten der Schalen laufen. 0: die Hüllen berühren sich nicht.
 */
export function ueberlappungsVolumen(a: Dreiecksnetz, b: Dreiecksnetz, s: number): number {
  const kasten = (n: Dreiecksnetz) => {
    const u = [Infinity, Infinity, Infinity], o = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n.indices.length; i++)
      for (let k = 0; k < 3; k++) { const v = n.positions[3 * n.indices[i] + k]; if (v < u[k]) u[k] = v; if (v > o[k]) o[k] = v; }
    return { u, o };
  };
  const ka = kasten(a), kb = kasten(b);
  const u = [0, 1, 2].map((k) => Math.max(ka.u[k], kb.u[k])), o = [0, 1, 2].map((k) => Math.min(ka.o[k], kb.o[k]));
  if (!(o[0] > u[0] && o[1] > u[1] && o[2] > u[2])) return 0;
  let nx = Math.ceil((o[0] - u[0]) / s), ny = Math.ceil((o[1] - u[1]) / s);
  if (nx * ny > UEBERLAPP_SAEULEN) {
    s *= Math.sqrt((nx * ny) / UEBERLAPP_SAEULEN);
    nx = Math.ceil((o[0] - u[0]) / s);
    ny = Math.ceil((o[1] - u[1]) / s);
  }
  const vx = s * (0.5 + 0.0137), vy = s * (0.5 + 0.0291); // Lage der Säule in ihrer Zelle
  const durchstoesse = (n: Dreiecksnetz, nur: Map<number, number[]> | null) => {
    const saeulen = new Map<number, number[]>(), p = n.positions, d = n.indices;
    for (let t = 0; t < d.length; t += 3) {
      const A = 3 * d[t], B = 3 * d[t + 1], C = 3 * d[t + 2];
      const ax = p[A], ay = p[A + 1], bx = p[B], by = p[B + 1], cx = p[C], cy = p[C + 1];
      const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (det === 0) continue; // senkrecht stehendes Dreieck: keine Säule stößt hindurch
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - u[0] - vx) / s)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - u[0] - vx) / s));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - u[1] - vy) / s)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - u[1] - vy) / s));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const nr = i + nx * j;
          if (nur && !nur.has(nr)) continue;
          const px = u[0] + vx + i * s, py = u[1] + vy + j * s;
          const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / det, w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / det, w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * p[A + 2] + w1 * p[B + 2] + w2 * p[C + 2];
          const l = saeulen.get(nr);
          if (l) l.push(z); else saeulen.set(nr, [z]);
        }
    }
    return saeulen;
  };
  const sa = durchstoesse(a, null), sb = durchstoesse(b, sa);
  let laenge = 0;
  for (const [nr, zb] of sb) {
    const za = sa.get(nr)!;
    if (za.length % 2 || zb.length % 2) continue;
    za.sort((x, y) => x - y);
    zb.sort((x, y) => x - y);
    for (let i = 0, j = 0; i < za.length && j < zb.length; ) {
      laenge += Math.max(0, Math.min(za[i + 1], zb[j + 1]) - Math.max(za[i], zb[j]));
      if (za[i + 1] < zb[j + 1]) i += 2; else j += 2;
    }
  }
  return laenge * s * s;
}

function volumenVon(n: Dreiecksnetz): number {
  let summe = 0;
  const p = n.positions, d = n.indices;
  for (let i = 0; i < d.length; i += 3) {
    const a = d[i] * 3, b = d[i + 1] * 3, c = d[i + 2] * 3;
    summe += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return summe / 6;
}

/** Fehler der Rechnung als verständliche NetzFehler (Abbruch bleibt Abbruch). */
function umhuellen(e: unknown, gerechnet?: { h: number; dicke: number }): never {
  if (e instanceof NetzFehler) throw e;
  // „Auflösung vergrößern“ hilft nicht, wenn schon die gröbste erlaubte Weite (halbe Wand) gerechnet wurde
  if (e instanceof Error && (e.message === tr("Das Ergebnis ist zu groß. Auflösung vergrößern.") || /Ergebnis ist zu groß/.test(e.message)) && gerechnet && gerechnet.h >= gerechnet.dicke / 2 - 1e-9) // sprache: fest
    throw new NetzFehler("zu-gross", tr`Die Schale bekäme mehr als eine Million Dreiecke, und gröber als ${gerechnet.h.toLocaleString(gebiet(), { maximumFractionDigits: 2 })} mm (die halbe Wand) wird nicht gerechnet – das Teil vorher in kleinere Stücke zerlegen oder eine dickere Wand wählen`, { reparierbar: false });
  throw new NetzFehler("unbekannt", e instanceof Error ? e.message : String(e), { reparierbar: false });
}

export function druckfertigRechnen(netz: NetzDaten, o: DruckfertigOptionen, fortschritt?: (anteil: number, text: string) => void): { netz: NetzDaten; bericht: DruckfertigBericht } {
  if (!(o.dicke >= DICKE_MIN && o.dicke <= DICKE_MAX)) throw new NetzFehler("ungueltig", tr`Die Wandstärke muss zwischen ${DICKE_MIN} und ${DICKE_MAX} mm liegen`, { reparierbar: false });
  if (!(o.mindest >= MINDEST_MIN && o.mindest <= MINDEST_MAX)) throw new NetzFehler("ungueltig", tr`Die Mindestwand muss zwischen ${MINDEST_MIN} und ${MINDEST_MAX} mm liegen`, { reparierbar: false });
  if (o.aufloesung !== 0 && !(o.aufloesung > 0 && o.aufloesung <= o.dicke / 2)) throw new NetzFehler("ungueltig", tr("Die Rechenweite darf höchstens die halbe Wandstärke sein (0 = automatisch)"), { reparierbar: false });
  const melden = fortschritt ?? (() => {});
  let gerechnet: { h: number; dicke: number } | undefined;
  try {
    melden(0, tr("Teil prüfen"));
    let sauber = bereinigen(netz);
    // Kanten mit mehr als zwei Flächen (Teile berühren sich an einer Kante, Doppelflächen): vorher auftrennen – nur
    // Punkte werden verdoppelt. Ab hier nicht mehr verschweißen, sonst fielen die Kopien wieder zusammen. Das gilt auch,
    // wenn schon die Reparatur in bereinigen() aufgetrennt hat (dann findet kantenAuftrennen nichts mehr): maßgeblich ist,
    // ob das Netz getrennte, bitgleiche Kopien enthält.
    let trennung = kantenAuftrennen(sauber.netz);
    // Ein geschlossener Eingang darf durchs Auftrennen nicht offen werden: Schon eine geöffnete Kante schaltete das ganze
    // Teil auf „offene Fläche“ (Schale beidseitig, innen/außen wirkungslos). Dann übernimmt die Reparatur (trennt auf,
    // entfernt Doppelwände, schließt das Restloch) – am Eingang, sonst am aufgetrennten Netz; nur wenn sie dicht und ohne
    // Mehrfachkante herauskommt.
    if (trennung && pruefen(trennung.netz).offeneKanten > 0 && pruefen(sauber.netz).offeneKanten === 0) {
      const kanten = trennung.kanten;
      for (const [quelle, schon] of [[sauber.netz, 0], [trennung.netz, kanten]] as const) {
        const r = reparieren(quelle);
        const q = pruefen(r.netz);
        if (q.offeneKanten !== 0 || q.mehrfachKanten !== 0) continue;
        sauber = { netz: r.netz, verworfen: sauber.verworfen, aufgetrennt: sauber.aufgetrennt + schon + r.bericht.schritte.aufgetrennt };
        trennung = null;
        break;
      }
      // Scheitert beides, lag es oft am Verwerfen gleichsinniger Duplikate: Zwei Körper mit einer gemeinsamen Fläche auf
      // derselben Seite haben sie doppelt; fällt eine Kopie weg, geht die Paarung der Kanten nicht mehr auf. Dann den nur
      // verschweißten Eingang (Duplikate bleiben, Kopien getrennt) auftrennen – geht er dicht auf, gilt er.
      if (trennung) {
        const roh = nurVerschweissen(netz);
        const t = !hatFlaechenlose(roh.netz) ? kantenAuftrennen(roh.netz) : null;
        if (t && pruefen(t.netz).offeneKanten === 0) {
          sauber = { netz: roh.netz, verworfen: roh.verworfen, aufgetrennt: 0 };
          trennung = t;
        }
      }
    }
    const verschweissen = !trennung && !hatKopien(sauber.netz);
    const aufgetrennt = (trennung?.kanten ?? 0) + sauber.aufgetrennt;
    const eingang = ausNetz(trennung?.netz ?? sauber.netz);
    // Überschneidungen nur bis PRUEF_DREIECKE (darüber zu teuer – im Bericht dann „nicht geprüft“)
    const pruefeUeberschneidungen = sauber.netz.indizes.length / 3 <= PRUEF_DREIECKE;
    const diagnose = netzPruefen(eingang, { ueberschneidungen: pruefeUeberschneidungen, verschweissen });
    // Nur noch Sicherung: kantenAuftrennen geht immer auf (Paare über die Fläche, wenn die Winkel nicht passen – siehe
    // reparatur.ts); eine Kante, die hier noch hängt, wäre ein Fehler im Auftrennen
    if (diagnose.nichtMannigfaltigeKanten.length)
      throw new NetzFehler("nicht-manifold", tr`An ${diagnose.nichtMannigfaltigeKanten.length.toLocaleString(gebiet())} Kanten stoßen mehr als zwei Flächen zusammen, und sie lassen sich nicht sauber auftrennen – die Teile an diesen Kanten vorher von Hand trennen oder etwas auseinanderschieben`, { reparierbar: false });
    const ueberschneidungen: number | null = pruefeUeberschneidungen ? diagnose.selbstueberschneidungen.length : null;
    let offen = diagnose.offeneKanten.length > 0;

    let arbeit = eingang, innenteile = 0;
    if (o.innenEntfernen) {
      melden(0.05, tr("Innenteile suchen"));
      arbeit = innengeometrieEntfernen(eingang, { verschweissen });
      innenteile = diagnose.komponenten.length - netzPruefen(arbeit, { ueberschneidungen: false, verschweissen }).komponenten.length;
    }

    const unten = [Infinity, Infinity, Infinity], oben = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < arbeit.positions.length; i += 3)
      for (let a = 0; a < 3; a++) { unten[a] = Math.min(unten[a], arbeit.positions[i + a]); oben[a] = Math.max(oben[a], arbeit.positions[i + a]); }
    const ausdehnung = oben.map((v, a) => v - unten[a]);
    let h = o.aufloesung;
    if (h === 0) {
      const w = aufloesungWaehlen(ausdehnung, o.dicke);
      if (w === null) throw new NetzFehler("zu-gross", tr`Das Teil (${ausdehnung.map((e) => e.toLocaleString(gebiet(), { maximumFractionDigits: 0 })).join(" × ")} mm) ist für ${o.dicke.toLocaleString(gebiet())} mm Wandstärke zu groß für eine Rechnung in einem Zug (ein Würfel bis etwa ${groessteKante(o.dicke).toLocaleString(gebiet())} mm Kantenlänge geht, ein schmales Stück bis etwa ${groessteLaenge(o.dicke).toLocaleString(gebiet())} mm Länge) – dickere Wand wählen oder das Teil vorher zerlegen`, { reparierbar: false });
      h = w;
    }
    gerechnet = { h, dicke: o.dicke };

    // Geschlossene Teile ohne Volumen (gegensinnige Doppelflächen) beidseitig wie eine offene Fläche verdicken, die
    // übrigen Teile wie gewählt; beide Schalen zusammen sind das Ergebnis (bei einem offenen Eingang ist ohnehin alles Fläche)
    const doppel = offen ? null : doppelflaechenTrennen(arbeit);
    const wandAuf = (n: Dreiecksnetz, von: number, bis: number) => verdicken(n, { dicke: o.dicke, richtung: o.richtung, aufloesung: h, verschweissen }, (a) => melden(0.1 + 0.75 * (von + (bis - von) * a), tr("Wand aufbauen")));
    let ergebnis: Dreiecksnetz, getrennt: { koerper: Dreiecksnetz; karten: Dreiecksnetz } | null = null;
    if (!doppel) ergebnis = wandAuf(arbeit, 0, 1);
    else if (!doppel.rest) {
      ergebnis = wandAuf(doppel.karten, 0, 1);
      offen = true;
    } else {
      // Zwei Hüllen in einem Netz, nicht vereinigt: Liegt eine Karte in oder an der Körperwand (Zahn, Strähne in der
      // Außenhaut), durchdringen sie sich. Der Slicer vereinigt sie beim Schneiden; Wand und Volumen rechnen unten damit.
      getrennt = { koerper: wandAuf(doppel.rest, 0, 0.8), karten: wandAuf(doppel.karten, 0.8, 1) };
      ergebnis = zusammenlegen(getrennt.koerper, getrennt.karten);
      arbeit = doppel.rest; // Vorlage nachmessen nur am echten Körper (die Karten wären sonst „dünn“)
    }
    melden(0.85, tr("Wand messen"));
    const schritt = Math.max(1, Math.ceil(ergebnis.indices.length / 3 / MESS_DREIECKE));
    // Getrennte Hüllen je für sich messen (gemeinsam träfe der Strahl in der Überdeckung die andere Hülle)
    const wand = getrennt
      ? wandZusammen(mindestwand(getrennt.koerper, o.mindest, schritt), mindestwand(getrennt.karten, o.mindest, schritt), flaecheVon(getrennt.koerper), flaecheVon(getrennt.karten))
      : mindestwand(ergebnis, o.mindest, schritt);
    // Volumen der Vereinigung: die Überdeckung beider Hüllen nur einmal
    const ueberlappung = getrennt ? ueberlappungsVolumen(getrennt.koerper, getrennt.karten, h / 2) : 0;
    const gemessen = wand.gemessen - wand.ungueltig;
    // Vorlage nachmessen: wie viel davon war schon dünner als die Mindestwand (nur geschlossen, nach innen)
    const vorlage = !offen && o.richtung === "innen" ? vorlageMessen(arbeit, o.mindest) : null;
    melden(1, tr("Wand messen"));
    return {
      netz: zuNetz(ergebnis),
      bericht: {
        offeneKanten: diagnose.offeneKanten.length, teile: diagnose.komponenten.length, ueberschneidungen, innenteile,
        geschlossen: !offen, aufloesung: h, dicke: o.dicke,
        duennste: Number.isFinite(wand.minimum) ? wand.minimum : null, stellenUnterMindest: wand.stellen.length, gemessen, mindest: o.mindest,
        dreiecke: ergebnis.indices.length / 3, volumen: volumenVon(ergebnis) - ueberlappung, bereinigt: sauber.verworfen,
        ...(aufgetrennt > 0 && { aufgetrennt }),
        ...(doppel && { doppelflaechen: doppel.anzahl }),
        ...(ueberlappung > 0 && { ueberlappung }),
        wandPerzentil1: Number.isFinite(wand.perzentil1) ? wand.perzentil1 : null, anteilUnterMindest: wand.anteilUnter,
        duennsteStelle: wand.duennsteStelle, ungueltigeStellen: wand.ungueltig, vorlageUnterMindest: vorlage,
        verdeckteDuennste: Number.isFinite(wand.verdecktMinimum) ? wand.verdecktMinimum : null, verdeckteUnterMindest: wand.verdecktUnter,
      },
    };
  } catch (e) {
    return umhuellen(e, gerechnet);
  }
}
