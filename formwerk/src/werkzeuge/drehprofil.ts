// Drehprofil (Baustein): eine Kontur aus Strecken und
// Kreisbögen in (r, z) → Kern-Kurven in der Ebene der Drehachse → regionen (genau eine) → drehen. Für Bajonett,
// Rohradapter und später das Bohrprofil als ein Drehkörper (Bohrung v2); Drehknopf und Vase bauen als Zell-Plugins
// dasselbe über kern.kurve/regionen/drehen (plugins/drehknopf/plugin.js drehprofilBauen – dieselben Anfragen).
// pappusVolumen ist das Testorakel (und die Gramm-Info): exakt für Strecken und Kreisbögen, über den Satz von Green
//   V = π · |∮ r² dz| · winkel/360        (Strecke: Δz·(r0² + r0·r1 + r1²)/3; Bogen: geschlossene Stammfunktion)
// Regeln aus dem Vertrag der Kern-Methode drehen (K1, kern2/protokoll.ts): r ≥ 0 überall; Punkte auf der Achse liegen auf genau r = 0 (DREHEN_ACHSE – eine Kante
// 5e-7 neben der Achse wäre eine Haarbohrung, darum setzt drehprofilNormalisieren solche Radien auf 0); das Profil
// schneidet die Achse nicht und überschneidet sich nicht selbst (das prüft der Kern: ungueltige_eingabe).
// Lage: (r, z) ↦ ursprung + r·x + z·achse (DrehSystem); gedreht wird um die Gerade durch `ursprung` längs `achse`.

import { DREHEN_ACHSE, type Ebene, type Handle, KernFehler, type KernV2, type KurvenDef, type TagHistorie, type Vec3 } from "../kern2/protokoll.ts";
import { einheit, kreuz, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import { tr } from "../sprache/sprache.ts";

export type P2 = [number, number]; // (r, z)
export type DrehSegment = { art: "linie"; nach: P2 } | { art: "bogen"; ueber: P2; nach: P2 }; // Bogen durch drei Punkte
// Geschlossen: endet das letzte Segment nicht am Start, schließt eine Strecke
export interface DrehProfil {
  start: P2;
  segmente: DrehSegment[];
}
export interface DrehSystem {
  ursprung: Vec3; // Punkt auf der Achse (r = 0, z = 0)
  achse: Vec3; // Richtung von z (Einheitsvektor)
  x: Vec3; // Richtung von r, senkrecht zur Achse
}
export const DREH_STANDARD: DrehSystem = Object.freeze({ ursprung: [0, 0, 0] as Vec3, achse: [0, 0, 1] as Vec3, x: [1, 0, 0] as Vec3 });

const PUNKT_GLEICH = 1e-9; // mm: Endpunkt = Startpunkt
const fehler = (text: string) => new KernFehler({ code: "ungueltige_eingabe", text });

// ── Kreis durch drei Punkte ────────────────────────────────────────────────────────────────────────────────
export interface Bogen2 {
  mitte: P2;
  radius: number;
  von: number; // Winkel bei a (Bogenmaß)
  bis: number; // Winkel bei b – größer als `von` gegen den Uhrzeigersinn, kleiner im Uhrzeigersinn (über m)
}
export function bogenDurch(a: P2, m: P2, b: P2): Bogen2 | null {
  const [ax, ay] = a, [bx, by] = m, [cx, cy] = b;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const massstab = Math.max(1, Math.abs(ax), Math.abs(ay), Math.abs(bx), Math.abs(by), Math.abs(cx), Math.abs(cy));
  if (!(Math.abs(d) > 1e-12 * massstab * massstab)) return null; // auf einer Geraden oder doppelt
  const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const radius = Math.hypot(ax - ux, ay - uy);
  const von = Math.atan2(ay - uy, ax - ux);
  const gegen = (p: P2) => (((Math.atan2(p[1] - uy, p[0] - ux) - von) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const wm = gegen(m), wb = gegen(b);
  return { mitte: [ux, uy], radius, von, bis: wm < wb ? von + wb : von - (2 * Math.PI - wb) };
}

// Kleinstes r auf dem Bogen (der Bogen kann über die Ecke bei Winkel π hinausreichen)
function bogenMinR(g: Bogen2): number {
  const lo = Math.min(g.von, g.bis), hi = Math.max(g.von, g.bis);
  const k = Math.ceil((lo - Math.PI) / (2 * Math.PI));
  const ueberPi = Math.PI + 2 * Math.PI * k <= hi;
  const ende = Math.min(g.mitte[0] + g.radius * Math.cos(g.von), g.mitte[0] + g.radius * Math.cos(g.bis));
  return ueberPi ? g.mitte[0] - g.radius : ende;
}

// ── Prüfen und Normalisieren ───────────────────────────────────────────────────────────────────────────────

// Segmente mit ausdrücklichem Schluss (Strecke zurück zum Start, falls nötig)
export function geschlossen(p: DrehProfil): DrehSegment[] {
  const letzter = p.segmente.at(-1)?.nach ?? p.start;
  const zu = Math.hypot(letzter[0] - p.start[0], letzter[1] - p.start[1]) <= PUNKT_GLEICH;
  return zu ? [...p.segmente] : [...p.segmente, { art: "linie", nach: p.start }];
}

// Grund, warum das Profil nicht geht – oder null. Prüft r ≥ 0 (auch im Inneren der Bögen), endliche Zahlen, keine
// Strecke der Länge 0, Bögen nicht entartet und mindestens drei Kanten.
export function drehprofilPruefen(p: DrehProfil): string | null {
  const segs = geschlossen(p);
  if (segs.length < 2 || (segs.length < 3 && segs.every((s) => s.art === "linie"))) return tr("Drehprofil: mindestens drei Kanten (oder ein Bogen und eine Strecke)");
  let a = p.start;
  const pruefen = (q: P2, was: string): string | null => {
    if (!q.every(Number.isFinite)) return tr`Drehprofil: ${was} ist keine endliche Zahl`;
    if (q[0] < -DREHEN_ACHSE) return tr`Drehprofil: ${was} liegt mit r = ${q[0]} jenseits der Achse (r ≥ 0)`;
    return null;
  };
  const s0 = pruefen(a, tr("Start"));
  if (s0) return s0;
  for (const [i, s] of segs.entries()) {
    const f = pruefen(s.nach, tr`Punkt ${i + 1}`) ?? (s.art === "bogen" ? pruefen(s.ueber, tr`Bogenpunkt ${i + 1}`) : null);
    if (f) return f;
    if (Math.hypot(s.nach[0] - a[0], s.nach[1] - a[1]) <= PUNKT_GLEICH) return tr`Drehprofil: Segment ${i + 1} hat die Länge 0`;
    if (s.art === "bogen") {
      const g = bogenDurch(a, s.ueber, s.nach);
      if (!g) return tr`Drehprofil: Bogen ${i + 1} ist entartet (drei Punkte auf einer Geraden)`;
      if (bogenMinR(g) < -DREHEN_ACHSE) return tr`Drehprofil: Bogen ${i + 1} reicht über die Achse (r < 0)`;
    }
    a = s.nach;
  }
  return null;
}

// Radien nahe der Achse genau auf 0 („Erzeuger setzen Radien nahe 0 selbst auf genau 0“), Schluss ausdrücklich
export function drehprofilNormalisieren(p: DrehProfil): DrehProfil {
  const n = (q: P2): P2 => [Math.abs(q[0]) <= DREHEN_ACHSE ? 0 : q[0], q[1]];
  return { start: n(p.start), segmente: geschlossen(p).map((s) => (s.art === "linie" ? { art: "linie", nach: n(s.nach) } : { art: "bogen", ueber: n(s.ueber), nach: n(s.nach) })) };
}

// ── Volumen (Pappus über Green) ────────────────────────────────────────────────────────────────────────────

// ∮ r² dz über das geschlossene Profil (Vorzeichen: gegen den Uhrzeigersinn in (r, z) positiv)
export function ringIntegral(p: DrehProfil): number {
  let summe = 0;
  let a = p.start;
  for (const s of geschlossen(p)) {
    if (s.art === "linie") {
      const [r0, z0] = a, [r1, z1] = s.nach;
      summe += ((z1 - z0) * (r0 * r0 + r0 * r1 + r1 * r1)) / 3;
    } else {
      const g = bogenDurch(a, s.ueber, s.nach);
      if (!g) throw fehler(tr("Drehprofil: entarteter Bogen"));
      const [cr] = g.mitte, R = g.radius;
      // Stammfunktion von (cr + R cos t)² · R cos t
      const F = (t: number) => {
        const sn = Math.sin(t), cs = Math.cos(t);
        return R * (cr * cr * sn + cr * R * (t + sn * cs) + R * R * (sn - (sn * sn * sn) / 3));
      };
      summe += F(g.bis) - F(g.von);
    }
    a = s.nach;
  }
  return summe;
}

// Volumen des Drehkörpers (mm³) über `winkel` Grad (Standard voller Umlauf)
export const pappusVolumen = (p: DrehProfil, winkel = 360): number => Math.PI * Math.abs(ringIntegral(p)) * (winkel / 360);

// ── Bausteine für Konturen ─────────────────────────────────────────────────────────────────────────────────

// Ecke `ecke` zwischen den Strecken vor→ecke und ecke→nach mit Radius r runden: Tangentenpunkte und Bogenmitte –
// im Profil: … linie(von), bogen(ueber, bis), linie(nach) …
export function eckeRunden(vor: P2, ecke: P2, nach: P2, r: number): { von: P2; ueber: P2; bis: P2 } {
  const d1 = einheit2([vor[0] - ecke[0], vor[1] - ecke[1]]), d2 = einheit2([nach[0] - ecke[0], nach[1] - ecke[1]]);
  const cosW = Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1]));
  const halb = Math.acos(cosW) / 2;
  if (!(r > 0) || !(halb > 1e-9) || !(halb < Math.PI / 2 - 1e-9)) throw fehler(tr("Ecke lässt sich nicht runden (gestreckt, gefaltet oder Radius ≤ 0)"));
  const t = r / Math.tan(halb);
  const winkelhalbierende = einheit2([d1[0] + d2[0], d1[1] + d2[1]]);
  const mitte: P2 = [ecke[0] + (winkelhalbierende[0] * r) / Math.sin(halb), ecke[1] + (winkelhalbierende[1] * r) / Math.sin(halb)];
  const zurEcke = einheit2([ecke[0] - mitte[0], ecke[1] - mitte[1]]);
  return { von: [ecke[0] + d1[0] * t, ecke[1] + d1[1] * t], ueber: [mitte[0] + zurEcke[0] * r, mitte[1] + zurEcke[1] * r], bis: [ecke[0] + d2[0] * t, ecke[1] + d2[1] * t] };
}
function einheit2(v: P2): P2 {
  const l = Math.hypot(v[0], v[1]);
  if (!(l > 0)) throw fehler(tr("Richtung der Länge 0"));
  return [v[0] / l, v[1] / l];
}

// Vieleck aus Ecken (r, z) mit optionalen Eckradien (0 = spitz) – geschlossen, Radien an Start/Ende erlaubt
export function drehprofilAusEcken(ecken: readonly (P2 | [number, number, number])[]): DrehProfil {
  const n = ecken.length;
  if (n < 3) throw fehler(tr("Drehprofil: mindestens drei Ecken"));
  const p = (i: number): P2 => [ecken[(i + n) % n][0], ecken[(i + n) % n][1]];
  // Je Ecke: Ankunft (Tangentenpunkt der eingehenden Kante) und – gerundet – Bogen bis zum Abgang
  const ecke = (i: number): { von: P2; bis: P2; bogen?: { ueber: P2; nach: P2 } } => {
    const r = (ecken[i] as readonly number[])[2] ?? 0;
    if (!(r > 0)) return { von: p(i), bis: p(i) };
    const g = eckeRunden(p(i - 1), p(i), p(i + 1), r);
    return { von: g.von, bogen: { ueber: g.ueber, nach: g.bis }, bis: g.bis };
  };
  const alle = Array.from({ length: n }, (_, i) => ecke(i));
  const start = alle[0].bis;
  const segmente: DrehSegment[] = [];
  let jetzt = start;
  for (let k = 1; k <= n; k++) {
    const e = alle[k % n];
    if (Math.hypot(e.von[0] - jetzt[0], e.von[1] - jetzt[1]) > PUNKT_GLEICH) segmente.push({ art: "linie", nach: e.von });
    if (e.bogen) segmente.push({ art: "bogen", ...e.bogen });
    jetzt = e.bis;
  }
  return drehprofilNormalisieren({ start, segmente });
}

// ── Kern ───────────────────────────────────────────────────────────────────────────────────────────────────

const imSystem = (s: DrehSystem, q: P2): Vec3 => plus(s.ursprung, plus(mal(s.x, q[0]), mal(s.achse, q[1])));

function systemPruefen(s: DrehSystem): DrehSystem {
  const achse = einheit(s.achse);
  const x = einheit(minus(s.x, mal(achse, punkt(s.x, achse))));
  if (!(laenge(s.achse) > 0.5) || !(laenge(x) > 0.5) || !s.ursprung.every(Number.isFinite)) throw fehler(tr("Drehprofil: Achse und r-Richtung müssen verschieden und endlich sein"));
  return { ursprung: s.ursprung, achse, x };
}

// Ebene der Kontur: enthält Achse und r-Richtung; (u, v) = (r, z)
export function drehprofilEbene(s: DrehSystem = DREH_STANDARD): Ebene {
  const g = systemPruefen(s);
  return { ursprung: g.ursprung, normale: kreuz(g.x, g.achse), xRichtung: g.x };
}

// Die Kern-Kurven der Kontur (Strecken und Bögen durch drei Punkte), in Lage gebracht
export function drehprofilKurven(p: DrehProfil, s: DrehSystem = DREH_STANDARD): KurvenDef[] {
  const g = systemPruefen(s);
  const q = drehprofilNormalisieren(p);
  const aus: KurvenDef[] = [];
  let a = q.start;
  for (const seg of q.segmente) {
    aus.push(seg.art === "linie" ? { art: "linie", a: imSystem(g, a), b: imSystem(g, seg.nach) } : { art: "bogen3", a: imSystem(g, a), m: imSystem(g, seg.ueber), b: imSystem(g, seg.nach) });
    a = seg.nach;
  }
  return aus;
}

export interface DrehBau {
  system?: DrehSystem;
  winkel?: number; // Grad, Standard 360
  start?: number; // Grad, Standard 0
  signal?: AbortSignal;
  belegen?: (h: Handle) => void;
}

// Profil → Kurven → genau eine Region → drehen. `zwischen` = Kurven und Region (für sicherFreigeben).
export async function drehprofilBauen(kern: KernV2, p: DrehProfil, o: DrehBau = {}): Promise<{ handle: Handle; historie: TagHistorie; zwischen: Handle[] }> {
  const grund = drehprofilPruefen(p);
  if (grund) throw fehler(grund);
  const s = systemPruefen(o.system ?? DREH_STANDARD);
  const opt = { signal: o.signal };
  const zwischen: Handle[] = [];
  const neu = (h: Handle) => {
    o.belegen?.(h);
    zwischen.push(h);
    return h;
  };
  const kurven: Handle[] = [];
  for (const def of drehprofilKurven(p, s)) kurven.push(neu((await kern.anfrage("kurve", { def }, opt)).kurve));
  const regionen = (await kern.anfrage("regionen", { ebene: drehprofilEbene(s), kurven }, opt)).regionen.map(neu);
  if (regionen.length !== 1) throw new KernFehler({ code: "geometrie_fehlgeschlagen", text: tr`Drehprofil ergab ${regionen.length} Bereiche statt einem (überschneidet es sich?)` });
  const r = await kern.anfrage("drehen", { profil: regionen[0], achse: { punkt: s.ursprung, richtung: s.achse }, ...(o.winkel !== undefined && { winkel: o.winkel }), ...(o.start !== undefined && { start: o.start }) }, opt);
  o.belegen?.(r.koerper);
  return { handle: r.koerper, historie: r.historie, zwischen };
}
