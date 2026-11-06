// F04 §§2,5–7. Inoffizielle Referenz, keine Maßnorm. Seit F13 (0.8.6) ohne Druckerprofil: „druckfreundlich“ ist eine
// feste Tabelle (die frühere Druckanpassung des 0,4er-Profils), „fest“ trägt die Maße eines 0.8-Behälters weiter.
import { STARTWERTE } from './startwerte.ts';

export const GRIDFINITY_QUELLEN = Object.freeze({
  referenz: 'https://gridfinity.xyz/specification/',
  spezifikation: 'https://github.com/gridfinity-unofficial/specification',
  rebuilt: 'https://github.com/kennetek/gridfinity-rebuilt-openscad',
  anpassung: 'entwurf/funktionen/F04-gridfinity-werkstatt-endfassung.md §§5–7',
});
export const GRIDFINITY_STANDARD = Object.freeze({
  id: 'gridfinity-standard', name: 'Gridfinity Standard · Design Reference v5',
  raster: 42, toleranz: 0.5, hoehenEinheit: 7, aussenRadius: 3.75, boden: 7,
  fuss: Object.freeze([{ z: 0, breite: 35.6, radius: 0.8 }, { z: 0.8, breite: 37.2, radius: 1.6 },
    { z: 2.6, breite: 37.2, radius: 1.6 }, { z: 4.75, breite: 41.5, radius: 3.75 }].map(s => Object.freeze(s))),
  // Referenz v5: Hals, untere Lippenfase, obere Lippenfase (Z relativ zu H).
  lippenProfil: Object.freeze([{ z: 0, breite: 36.3, radius: 1.15 }, { z: 0.7, breite: 37.7, radius: 1.85 }, { z: 2.5, breite: 37.7, radius: 1.85 }, { z: 4.4, breite: 41.5, radius: 3.75 }].map(s => Object.freeze(s))),
  plattenProfil: Object.freeze([{ z: 0.35, breite: 36.3, radius: 1.15 }, { z: 1.05, breite: 37.7, radius: 1.85 }, { z: 2.85, breite: 37.7, radius: 1.85 }, { z: 5, breite: 42, radius: 4 }].map(s => Object.freeze(s))),
  lippe: Object.freeze({ hoehe: 4.4, tiefe: 2.6, stuetze: 1.2, unten: 0.7, mitte: 1.8, oben: 1.9 }),
  platte: Object.freeze({ hoehe: 5, unten: 0.7, mitte: 1.8, oben: 2.15, freiraum: 0.35, radius: 4 }),
  magnetAbstand: 13, fachMinimum: 5, quelle: GRIDFINITY_QUELLEN,
});
export type Anpassung = 'druckfreundlich' | 'spec';
export type Magnete = 'aus' | 'alle' | 'ecken';
export interface GridfinityMasse {
  wand: number; trennwand: number; magnetDurchmesser: number; magnetTiefe: number;
  magnetFase: number; krone: number; sockelversatz: number; kachelFase: number;
  taschenboden: number; plattenboden: number; leistenTiefe: number; leistenWinkel: number;
}
// Magnetloch: 6 × 2-Magnet + Lochzugabe 0,2 + 0,3 (F04 §2) – Vorgabe des Felds „Magnetloch“
export const MAGNETLOCH_VORGABE = 6.3 + STARTWERTE.zugabe.loch;
export const MAGNETLOCH_BEREICH: readonly [number, number] = [5, 8];
// Maße je Anpassung. druckfreundlich (F13 D2, feste Tabelle = frühere Druckanpassung mit 0,4er-Werten): Wand 0,95 ·
// Trennwand 1 · Magnetloch 6,5 × 2,4 · Fase 0,4 · Krone 0,45 · Sockelversatz 0,05 · Kachelfase 0,4 · Taschenboden 0,8
// · Plattenboden 3,2 · Leiste 12/45°. Das Magnetloch ist einstellbar; die Einführfase lässt zum Fuß-Rand (17,8 − 13
// − d/2) mindestens 0,45 Steg, in 0,05-Schritten, höchstens 0,4.
export function anpassungMasse(art: Anpassung = 'druckfreundlich', magnetLoch = MAGNETLOCH_VORGABE): GridfinityMasse {
  if (art === 'spec') return { wand: 0.95, trennwand: 1.2, magnetDurchmesser: 6.5, magnetTiefe: 2.4,
    magnetFase: 0, krone: 0.6, sockelversatz: 0, kachelFase: 0, taschenboden: 0.8, plattenboden: 3.2,
    leistenTiefe: 15.85, leistenWinkel: 36 };
  if (art !== 'druckfreundlich') throw new Error('Unbekannte Gridfinity-Anpassung');
  if (!endlich(magnetLoch, MAGNETLOCH_BEREICH[0], MAGNETLOCH_BEREICH[1])) throw new Error(`Magnetloch: ${MAGNETLOCH_BEREICH[0]}–${MAGNETLOCH_BEREICH[1]} mm`);
  return { wand: 0.95, trennwand: 1, magnetDurchmesser: magnetLoch, magnetTiefe: 2.4,
    magnetFase: Math.max(0, Math.floor((Math.min(0.4, 17.8 - 13 - magnetLoch / 2 - 0.45) + 1e-9) * 20) / 20),
    krone: 0.45, sockelversatz: 0.05, kachelFase: 0.4, taschenboden: 0.8, plattenboden: 3.2, leistenTiefe: 12, leistenWinkel: 45 };
}
export interface BehaelterParameter {
  nx: number; ny: number; hoehe: number; lippe?: boolean; faecherX?: number; faecherY?: number;
  leiste?: boolean; mulde?: boolean; magnete?: Magnete;
}
export interface BehaelterPlan extends Required<BehaelterParameter> {
  masse: GridfinityMasse; breite: number; tiefe: number; zL: number; zS: number;
  fachBreite: number; fachTiefe: number; fachRadius: number; bodenRadius: number;
  muldenRadius: number; leistenTiefe: number; hinweise: string[];
}
const endlich = (x: number, min: number, max: number) => Number.isFinite(x) && x >= min && x <= max;
export function rasterPruefen(nx: number, ny: number): void {
  if (![nx, ny].every(x => Number.isInteger(x) && x >= 1 && x <= 100)) throw new Error('Raster: 1–100 ganze Zellen je Achse');
}
export function behaelterPlan(a: BehaelterParameter, masse: GridfinityMasse): BehaelterPlan {
  rasterPruefen(a.nx, a.ny);
  const p = { lippe: true, faecherX: 1, faecherY: 1, leiste: false, mulde: true, magnete: 'aus' as Magnete, ...a };
  if (!endlich(p.hoehe, 7, 2000)) throw new Error('Höhe: 7–2000 mm');
  if (!['aus', 'alle', 'ecken'].includes(p.magnete)) throw new Error('Unbekannte Magnetart');
  if (!endlich(masse.wand, 0.2, 5) || (p.lippe && masse.wand >= 2.6) || !endlich(masse.trennwand, 0.2, 4) || !endlich(masse.krone, 0, 1.5)) throw new Error('Wand, Trennwand oder Krone außerhalb des Bereichs');
  const breite = 42 * p.nx - 0.5, tiefe = 42 * p.ny - 0.5, w = masse.wand, t = masse.trennwand;
  for (const [n, mass] of [[p.faecherX, breite], [p.faecherY, tiefe]]) {
    if (!Number.isInteger(n) || n < 0 || n > Math.floor((mass - 2 * w + t) / (5 + t))) throw new Error('Fachzahl außerhalb des Bereichs (Mindestbreite 5 mm)');
  }
  if ((p.faecherX === 0) !== (p.faecherY === 0)) throw new Error('Vollblock: beide Fachzahlen müssen 0 sein');
  if (p.hoehe < 14 && p.faecherX > 0) throw new Error('Unter 2u nur Vollblock');
  const zL = p.hoehe - (p.lippe ? 1.2 : 0), zS = zL - (p.lippe ? 2.6 - w : 0);
  const fw = p.faecherX ? (breite - 2 * w - (p.faecherX - 1) * t) / p.faecherX : 0;
  const fd = p.faecherY ? (tiefe - 2 * w - (p.faecherY - 1) * t) / p.faecherY : 0;
  const rf = p.faecherX ? Math.min(3.75 - w, Math.min(fw, fd) / 2 - 0.3) : 0;
  if (p.faecherX && rf < 0) throw new Error('Wand lässt keinen Fachradius zu');
  const hinweise: string[] = [];
  let R = p.mulde && p.faecherX ? Math.min(20, (zL - 7) / 2, fd / 3) : 0;
  if (R < 3) { if (p.mulde && p.faecherX) hinweise.push('Mulde aus: Fach zu flach'); R = 0; }
  let L = p.leiste && p.faecherX ? Math.min(masse.leistenTiefe, zL - 7 - 2.2, fd - R - 3) : 0;
  if (L < 6) { if (p.leiste && p.faecherX) hinweise.push('Leiste aus: Fach zu flach oder zu kurz'); L = 0; }
  return { ...p, mulde: R > 0, leiste: L > 0, masse: { ...masse }, breite, tiefe, zL, zS,
    fachBreite: fw, fachTiefe: fd, fachRadius: rf, bodenRadius: Math.max(0, Math.min(2.8, rf - 0.25)), muldenRadius: R, leistenTiefe: L, hinweise };
}
export interface Rand { links: number; rechts: number; vorn: number; hinten: number }
export interface Kachel extends Rand { nx: number; ny: number; x: number; y: number; breite: number; tiefe: number }
export const KEIN_RAND: Readonly<Rand> = Object.freeze({ links: 0, rechts: 0, vorn: 0, hinten: 0 });
// Passt eine Kachel aus nx × ny Zellen in die Kachelgröße kx × ky (Zellen, gedreht erlaubt)? Die Randstreifen der
// Schublade gehören zur Kachel und zählen nicht als Zelle.
export const kachelPasst = (nx: number, ny: number, kx: number, ky: number): boolean => (nx <= kx && ny <= ky) || (nx <= ky && ny <= kx);
// Möglichst gleiche Stücke; erneute Teilung, bis jede Kachel höchstens kx × ky Zellen hat (F13 D2: statt „passt aufs
// Bett“ – Louis wählt die Kachelgröße).
export function kachelung(nx: number, ny: number, rand: Rand, kx: number, ky: number): Kachel[] {
  rasterPruefen(nx, ny);
  if (!Object.values(rand).every(v => endlich(v, 0, 2000))) throw new Error('Ungültiger Rand');
  if (![kx, ky].every(k => Number.isInteger(k) && k >= 1 && k <= 100)) throw new Error('Kachelgröße: 1–100 ganze Zellen je Richtung');
  let beste: Kachel[] | undefined;
  const teile = (n: number, anzahl: number) => Array.from({ length: anzahl }, (_, i) => Math.floor(n / anzahl) + (i < n % anzahl ? 1 : 0));
  for (let ax = 1; ax <= nx; ax++) for (let ay = 1; ay <= ny; ay++) {
    if (beste && ax * ay > beste.length) continue;
    const xs = teile(nx, ax), ys = teile(ny, ay), ks: Kachel[] = [];
    let y = 0;
    for (let j = 0; j < ay; j++) { let x = 0;
      for (let i = 0; i < ax; i++) {
        const r = { links: i === 0 ? rand.links : 0, rechts: i === ax - 1 ? rand.rechts : 0, vorn: j === 0 ? rand.vorn : 0, hinten: j === ay - 1 ? rand.hinten : 0 };
        ks.push({ ...r, nx: xs[i], ny: ys[j], x: 42 * x, y: 42 * y, breite: 42 * xs[i] + r.links + r.rechts, tiefe: 42 * ys[j] + r.vorn + r.hinten }); x += xs[i];
      } y += ys[j];
    }
    if (ks.every(k => kachelPasst(k.nx, k.ny, kx, ky)) && (!beste || ks.length < beste.length || ks[0].nx > beste[0].nx)) beste = ks;
  }
  if (!beste) throw new Error('Keine Kachelung passt');
  return beste;
}
// Randstreifen unter der Mindestwand (zwei Linien) entfallen und gehen ins Spiel
export const RAND_MIN = STARTWERTE.grenze.wand;
export function schublade(breite: number, tiefe: number, kx: number, ky: number, spiel = 0.5, x: 'links' | 'mitte' | 'rechts' = 'mitte', y: 'vorn' | 'mitte' | 'hinten' = 'mitte') {
  if (![breite, tiefe].every(v => endlich(v, 42, 2000)) || !endlich(spiel, 0, 3)) throw new Error('Ungültige Schubladenmaße');
  const nx = Math.floor((breite - 2 * spiel) / 42), ny = Math.floor((tiefe - 2 * spiel) / 42);
  const rest = (mass: number, n: number, lage: string) => {
    const r = mass - 2 * spiel - 42 * n;
    const a = lage === 'mitte' ? r / 2 : ['links', 'vorn'].includes(lage) ? 0 : r;
    return [a, r - a].map(v => v < RAND_MIN - 1e-9 ? 0 : v);
  };
  const [links, rechts] = rest(breite, nx, x), [vorn, hinten] = rest(tiefe, ny, y);
  const rand = { links, rechts, vorn, hinten };
  return { nx, ny, rand, spielX: (breite - 42 * nx - links - rechts) / 2, spielY: (tiefe - 42 * ny - vorn - hinten) / 2, kacheln: kachelung(nx, ny, rand, kx, ky) };
}
