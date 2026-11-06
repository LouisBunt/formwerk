// F04 §6: reine Kern-Bausteine, kein Befehl/keine Szene. Ursprung = Mitte der ersten Zelle.
// Jeder Bau besitzt seinen Vorlagen-Cache; alle Zwischenstände werden an den Aufrufer zurückgegeben.
import { type BehaelterPlan, type GridfinityMasse, type Rand, KEIN_RAND, rasterPruefen } from '../daten/gridfinity.ts';
import { BETT } from '../geometrie/profilbau.ts';
import type { BooleanArt, Handle, KernV2, Vec3 } from '../kern2/protokoll.ts';
import { verschiebung } from './mathe.ts';
import { ebenenFase, ebenenRundung } from './rundrechteck.ts';
import { werkzeugBauen, type BauHilfe, type Gebaut, type Werkzeug } from './werkzeugbau.ts';

class Bau {
  kern: KernV2; o: BauHilfe; handles = new Set<Handle>();
  constructor(kern: KernV2, o: BauHilfe) { this.kern = kern; this.o = o; }
  pruefen() { this.o.signal?.throwIfAborted(); }
  neu(h: Handle) { this.handles.add(h); this.o.belegen?.(h); return h; }
  async werkzeug(w: Werkzeug) {
    this.pruefen();
    return (await werkzeugBauen(this.kern, w, { signal: this.o.signal, belegen: h => this.neu(h) })).handle;
  }
  rq(b: number, d: number, r: number, z0: number, z1: number, x = 0, y = 0) {
    return this.werkzeug({ art: 'rundquader', ebene: { ...BETT, ursprung: [0, 0, z0] }, mitte: [x, y], breite: b, tiefe: d, radius: r, hoehe: z1 - z0 });
  }
  async boolean(art: BooleanArt, ziel: Handle, werkzeuge: Handle[]) {
    this.pruefen();
    return werkzeuge.length ? this.neu((await this.kern.anfrage('boolean', { art, ziel, werkzeuge }, this.o)).koerper) : ziel;
  }
  async fase(h: Handle, z: number, breite: number) {
    this.pruefen();
    return breite > 0 ? (await ebenenFase(this.kern, h, breite, { ebene: BETT, hoehe: z, signal: this.o.signal, belegen: h => this.neu(h) })).koerper : h;
  }
  async rundung(h: Handle, z: number, radius: number) {
    this.pruefen();
    return radius > 0 ? (await ebenenRundung(this.kern, h, radius, { ebene: BETT, hoehe: z, signal: this.o.signal, belegen: h => this.neu(h) })).koerper : h;
  }
  async kopie(h: Handle, x: number, y: number, z = 0) {
    this.pruefen();
    return this.neu((await this.kern.anfrage('einbacken', { handle: h, matrix: verschiebung([x, y, z]) }, this.o)).handle);
  }
  quader(ecke: Vec3, groesse: Vec3) { return this.werkzeug({ art: 'quader', ecke, groesse }); }
  ergebnis(handle: Handle): Gebaut { return { handle, zwischen: [...this.handles].filter(h => h !== handle) }; }
}
function massePruefen(m: GridfinityMasse) {
  if (!Object.values(m).every(Number.isFinite) || m.magnetDurchmesser < 5.8 || m.magnetDurchmesser > 7.2 || m.magnetTiefe < 2 || m.magnetTiefe > 3.5 || m.magnetFase < 0 || m.magnetFase > 0.5 || m.sockelversatz < 0 || m.sockelversatz > 0.4 || m.kachelFase < 0 || m.kachelFase > 1) throw new Error('Ungültige Gridfinity-Druckmaße');
}
async function taschen(b: Bau, m: GridfinityMasse, positionen: readonly [number, number][]) {
  const hs: Handle[] = [];
  for (const [x, y] of positionen) {
    hs.push(await b.werkzeug({ art: 'zylinder', rolle: 'schaft', basis: [x, y, -0.5], achse: [0, 0, 1], radius: m.magnetDurchmesser / 2, hoehe: m.magnetTiefe + 0.5 }));
    if (m.magnetFase > 0) hs.push(await b.werkzeug({ art: 'kegel', rolle: 'fase', basis: [x, y, -0.5], achse: [0, 0, 1], radius1: m.magnetDurchmesser / 2 + m.magnetFase + 0.5, radius2: m.magnetDurchmesser / 2, hoehe: m.magnetFase + 0.5 }));
  }
  return hs;
}
export const MAGNET_POSITIONEN: readonly [number, number][] = [[-13, -13], [13, -13], [-13, 13], [13, 13]];
async function fuss(b: Bau, m: GridfinityMasse, positionen: readonly [number, number][], ueberstand = 1) {
  const a = await b.fase(await b.rq(37.2, 37.2, 1.6, 0, 3.6), 0, 0.8);
  // Fasen zuerst mit ausreichender Seitenhöhe; Überstand ggf. anschließend für die reine Probe abschneiden.
  const c = await b.fase(await b.rq(41.5, 41.5, 3.75, 2.6, 5.75), 2.6, 2.15);
  let f = await b.boolean('vereinen', a, [c]);
  if (ueberstand !== 1) f = await b.boolean('schneiden', f, [await b.quader([-30, -30, -1], [60, 60, 5.75 + ueberstand])]);
  return b.boolean('abziehen', f, await taschen(b, m, positionen));
}
export async function fussBauen(kern: KernV2, masse: GridfinityMasse, positionen: readonly [number, number][] = [], o: BauHilfe = {}, ueberstand = 1): Promise<Gebaut> {
  massePruefen(masse);
  if (ueberstand < 0 || ueberstand > 1) throw new Error('Fußüberstand: 0–1 mm');
  const b = new Bau(kern, o);
  return b.ergebnis(await fuss(b, masse, positionen, ueberstand));
}
// Querschnitt eines konzentrischen Rundrechteck-Profils; Radius und Halbmaße wachsen linear um denselben Versatz.
export function profilVolumen(breite: number, tiefe: number, radius: number, hoehe: number, versatz = 0): number {
  const a = breite * tiefe - (4 - Math.PI) * radius ** 2;
  const umfang = 2 * (breite + tiefe) - 2 * (4 - Math.PI) * radius;
  return hoehe * (a + umfang * versatz / 2 + Math.PI * versatz ** 2 / 3);
}
// Exakt stückweise Integration von F04-Fuß (kein aus dem Kern gelesener Sollwert).
export function fussVolumen(ueberstand = 1): number {
  return profilVolumen(35.6, 35.6, 0.8, 0.8, 0.8) + profilVolumen(37.2, 37.2, 1.6, 1.8)
    + profilVolumen(37.2, 37.2, 1.6, 2.15, 2.15) + profilVolumen(41.5, 41.5, 3.75, ueberstand);
}
// Dünne Platte ohne Druckversatz, Rand und Fase: Zellöffnungen überlappen nur auf Maßgrenzen.
export function plattenVolumen(nx: number, ny: number): number {
  rasterPruefen(nx, ny);
  const a = (b: number, r: number) => b * b - (4 - Math.PI) * r * r;
  const loch = a(36.3, 1.15) * 0.35 + profilVolumen(36.3, 36.3, 1.15, 0.7, 0.7)
    + a(37.7, 1.85) * 1.8 + profilVolumen(37.7, 37.7, 1.85, 2.15, 2.15);
  return (42 * nx * 42 * ny - (4 - Math.PI) * 16) * 5 - nx * ny * loch;
}
// Etikett-Leiste im Fach (YZ-Profil bei x = −fw/2 − 0,5, hochgezogen längs X): Oberkante zL (+0,5 Überstand), vorn
// 1,2 dick, Unterseite unter dem Leistenwinkel bis zur Rückwand yH – und darüber hinaus 0,5 in die Wand, auf DERSELBEN
// Schräge (vorher „− tan·L − 0,5“: am 36°-Profil (spec-treu) lag die Unterseite an der Wand 0,13 mm zu tief).
export function leistenProfil(fw: number, yH: number, zL: number, L: number, winkel: number): Vec3[] {
  const x = -fw / 2 - 0.5, t = Math.tan(winkel * Math.PI / 180);
  return [[x, yH + 0.5, zL + 0.5], [x, yH - L, zL + 0.5], [x, yH - L, zL - 1.2], [x, yH + 0.5, zL - 1.2 - t * (L + 0.5)]];
}
export async function behaelterBauen(kern: KernV2, p: BehaelterPlan, o: BauHilfe = {}): Promise<Gebaut> {
  massePruefen(p.masse);
  const b = new Bau(kern, o), m = p.masse, w = m.wand, t = m.trennwand;
  const cx = (p.nx - 1) * 21, cy = (p.ny - 1) * 21;
  const cache = new Map<string, Handle>(), fuesse: Handle[] = [];
  for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) {
    const ps = p.magnete === 'aus' ? [] : MAGNET_POSITIONEN.filter(([x, y]) => p.magnete === 'alle' ||
      ((x < 0 ? i === 0 : i === p.nx - 1) && (y < 0 ? j === 0 : j === p.ny - 1)));
    const key = JSON.stringify(ps);
    if (!cache.has(key)) cache.set(key, await fuss(b, m, ps));
    fuesse.push(await b.kopie(cache.get(key)!, i * 42, j * 42));
  }
  const huelle = await b.rq(p.breite, p.tiefe, 3.75, 4.75, p.hoehe + (p.lippe ? 4.4 - m.krone : 0), cx, cy);
  const k = await b.boolean('vereinen', huelle, fuesse);
  const schneider: Handle[] = [];
  if (p.faecherX > 0) {
    const fw = p.fachBreite, fd = p.fachTiefe, y0 = -fd / 2, yH = fd / 2, R = p.muldenRadius, L = p.leistenTiefe;
    let c = await b.rundung(await b.rq(fw, fd, p.fachRadius, 7, p.lippe ? p.zS + 0.01 : p.hoehe + 0.5), 7, p.bodenRadius);
    const ausstattung: Handle[] = [];
    if (L > 0) {
      const punkte = leistenProfil(fw, yH, p.zL, L, m.leistenWinkel);
      // Polylinie → hochziehen im gemeinsamen Werkzeugbau.
      ausstattung.push(await b.werkzeug({ art: 'prisma', rolle: 'schaft', ebene: { ursprung: punkte[0], normale: [1, 0, 0], xRichtung: [0, 1, 0] }, punkte, richtung: [1, 0, 0], hoehe: fw + 1 }));
    }
    if (R > 0) {
      const q = await b.quader([-fw / 2 - 0.5, y0 - 0.5, 6.5], [fw + 1, R + 0.5, R + 0.5]);
      const z = await b.werkzeug({ art: 'zylinder', rolle: 'schaft', basis: [-fw / 2 - 1, y0 + R, 7 + R], achse: [1, 0, 0], radius: R, hoehe: fw + 2 });
      ausstattung.push(await b.boolean('abziehen', q, [z]));
    }
    c = await b.boolean('abziehen', c, ausstattung);
    for (let j = 0; j < p.faecherY; j++) for (let i = 0; i < p.faecherX; i++) {
      schneider.push(await b.kopie(c, -20.75 + w + fw / 2 + i * (fw + t), -20.75 + w + fd / 2 + j * (fd + t)));
    }
  }
  if (p.lippe) {
    // Auch der Vollblock erhält nur die Stapelaussparung, keine Fächer oder Übergangsöffnung.
    if (p.faecherX > 0) {
      let u = await b.fase(await b.rq(p.breite - 2 * w, p.tiefe - 2 * w, 3.75 - w, p.zS - 0.5, p.zL, cx, cy), p.zL, 2.6 - w);
      const streifen: Handle[] = [];
      for (let i = 1; i < p.faecherX; i++) streifen.push(await b.quader([-20.75 + w + i * p.fachBreite + (i - 1) * t, -21, p.zS - 0.6], [t, p.tiefe + 1, p.zL - p.zS + 0.7]));
      for (let j = 1; j < p.faecherY; j++) streifen.push(await b.quader([-21, -20.75 + w + j * p.fachTiefe + (j - 1) * t, p.zS - 0.6], [p.breite + 1, t, p.zL - p.zS + 0.7]));
      if (p.leistenTiefe > 0) for (let j = 0; j < p.faecherY; j++) {
        const yh = -20.75 + w + p.fachTiefe + j * (p.fachTiefe + t);
        streifen.push(await b.quader([-21, yh - p.leistenTiefe, p.zS - 0.6], [p.breite + 1, p.leistenTiefe + 0.5, p.zL - p.zS + 0.7]));
      }
      u = await b.boolean('abziehen', u, streifen); schneider.push(u);
    }
    schneider.push(await b.rq(p.breite - 5.2, p.tiefe - 5.2, 1.15, p.zL - 0.01, p.hoehe + 0.71, cx, cy));
    schneider.push(await b.fase(await b.rq(p.breite - 3.8, p.tiefe - 3.8, 1.85, p.hoehe, p.hoehe + 2.51, cx, cy), p.hoehe, 0.7));
    schneider.push(await b.fase(await b.rq(p.breite, p.tiefe, 3.75, p.hoehe + 2.5, p.hoehe + 5.4, cx, cy), p.hoehe + 2.5, 1.9));
  }
  return b.ergebnis(await b.boolean('abziehen', k, schneider));
}
export interface PlattenParameter { nx: number; ny: number; rand?: Rand; art?: 'duenn' | 'boden'; magnete?: boolean }
export async function grundplatteBauen(kern: KernV2, p: PlattenParameter, m: GridfinityMasse, o: BauHilfe = {}): Promise<Gebaut> {
  rasterPruefen(p.nx, p.ny); massePruefen(m);
  const rand = p.rand ?? KEIN_RAND;
  if (!Object.values(rand).every(x => Number.isFinite(x) && x >= 0)) throw new Error('Ungültiger Plattenrand');
  if (p.art && !['duenn', 'boden'].includes(p.art)) throw new Error('Unbekannte Plattenart');
  if (p.magnete && p.art !== 'boden') throw new Error('Magnete benötigen einen Plattenboden');
  const b = new Bau(kern, o), h = p.art === 'boden' ? m.plattenboden : 0, s = m.sockelversatz;
  const s1 = await b.rq(36.3 + 2 * s, 36.3 + 2 * s, 1.15 + s, h || -0.5, h + 0.55);
  const s2 = await b.fase(await b.rq(37.7 + 2 * s, 37.7 + 2 * s, 1.85 + s, h + 0.35, h + 3.05), h + 0.35, 0.7);
  const s3 = await b.fase(await b.rq(42 + 2 * s, 42 + 2 * s, 4 + s, h + 2.85, h + 5.5), h + 2.85, 2.15);
  const z = await b.boolean('vereinen', s1, [s2, s3]), schneider: Handle[] = [];
  for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) {
    schneider.push(await b.kopie(z, i * 42, j * 42));
    if (p.magnete) for (const [x, y] of MAGNET_POSITIONEN) schneider.push(await b.werkzeug({ art: 'zylinder', rolle: 'schaft', basis: [i * 42 + x, j * 42 + y, m.taschenboden], achse: [0, 0, 1], radius: m.magnetDurchmesser / 2, hoehe: h + 0.5 - m.taschenboden }));
  }
  const cx = (p.nx - 1) * 21 + (rand.rechts - rand.links) / 2, cy = (p.ny - 1) * 21 + (rand.hinten - rand.vorn) / 2;
  const platte = await b.fase(await b.rq(42 * p.nx + rand.links + rand.rechts, 42 * p.ny + rand.vorn + rand.hinten, 4, 0, h + 5, cx, cy), 0, m.kachelFase);
  return b.ergebnis(await b.boolean('abziehen', platte, schneider));
}
