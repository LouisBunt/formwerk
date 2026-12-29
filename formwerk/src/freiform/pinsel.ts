// Echtzeit-Sculpting-Pinsel auf three-mesh-bvh (interaktiv im Viewport & deterministisch über Pinselbahnen):
// 6 Kernpinsel: ziehen (Grab), haken (Snake Hook), auftragen (Clay Strips/Draw), falte (Crease/Pinch),
// abflachen (Flatten/Scrape), aufblasen (Inflate) + glaetten (Smooth, auch per Umschalt).

import type { Vec3 } from "../kern2/protokoll.ts";
import type { NetzDaten } from "../szene/szene.ts";
import { SculptNetz, sculptNetzBearbeitbar } from "./bvh-sculpt.ts";
import {
  falloffGewicht,
  type FalloffKurve,
  type PinselArt,
  STANDARD_SYMMETRIE,
  type SymmetrieAchsen,
} from "./typen.ts";

export interface PinselOptionen {
  pinsel: PinselArt;
  radius: number; // mm (> 0)
  staerke: number; // -1..+1 (negativ = Invertieren / Strg)
  kurve?: FalloffKurve;
  normalenGewicht?: number; // 0..1 (Schutz vor Durchdrücken dünner Rückseiten, Standard 0.35)
  symmetrie?: SymmetrieAchsen;
  spline?: boolean; // Catmull-Rom-Glättung der Bahn-Stützpunkte
  abstandFaktor?: number; // Tupfer-Abstand als Anteil des Radius (Standard 0.25)
  aufOberflaecheProjizieren?: boolean; // Standard true (außer ziehen/haken ab Punkt 1)
  maske?: Float32Array; // 0 = frei, 1 = geschützt/eingefroren je Eckpunkt
  klemmen?: (positionen: Float32Array, geaendert?: ArrayLike<number>, anzahl?: number) => void; // Live-Körper-Schutzschild
}

export interface ZiehenAnker {
  readonly punkte: Int32Array;
  readonly gewichte: Float32Array;
  readonly basisPositionen: Float32Array; // 3 * punkte.length
  readonly spiegelFaktor: Int8Array; // 3 * punkte.length ([sx, sy, sz] je Punkt)
  readonly beruehrteKnoten: Set<number>;
}

// Berechnet die mittlere Position und mittlere gewichtete Normale im Pinselradius.
function berechnePinselEbene(
  sculpt: SculptNetz,
  punkte: Int32Array,
  anzahl: number,
  mitte: Vec3,
  radius: number,
  kurve: FalloffKurve,
): { ebenenPunkt: Vec3; ebenenNormale: Vec3 } {
  const pos = sculpt.positionen;
  const norm = sculpt.normalen;
  let px = 0;
  let py = 0;
  let pz = 0;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let wSum = 0;

  for (let i = 0; i < anzahl; i++) {
    const v = punkte[i]!;
    const o = v * 3;
    const d = Math.hypot(pos[o]! - mitte[0], pos[o + 1]! - mitte[1], pos[o + 2]! - mitte[2]);
    const w = falloffGewicht(d, radius, kurve);
    if (w <= 0) continue;
    px += pos[o]! * w;
    py += pos[o + 1]! * w;
    pz += pos[o + 2]! * w;
    nx += norm[o]! * w;
    ny += norm[o + 1]! * w;
    nz += norm[o + 2]! * w;
    wSum += w;
  }

  if (wSum <= 1e-12) {
    return { ebenenPunkt: mitte, ebenenNormale: [0, 0, 1] };
  }
  const nLen = Math.hypot(nx, ny, nz) || 1;
  return {
    ebenenPunkt: [px / wSum, py / wSum, pz / wSum],
    ebenenNormale: [nx / nLen, ny / nLen, nz / nLen],
  };
}

// Berechnet Verschiebungen (dx, dy, dz) für einen einzelnen Pinsel-Tupfer ohne `sculpt.positionen` sofort zu verändern,
// damit Original- und Spiegel-Tupfer aus exakt demselben Ausgangszustand akkumuliert werden (< 1e-6 mm Symmetrie!).
function tupferDeltasBerechnen(
  sculpt: SculptNetz,
  mitte: Vec3,
  bewegung: Vec3,
  opt: PinselOptionen,
  deltas: Map<number, [number, number, number]>,
  alleKnoten: Set<number>,
  alleGeaendert: number[],
  geaendertSet: Set<number>,
): void {
  const radius = Math.max(0.1, opt.radius);
  const kurve = opt.kurve ?? "glatt";
  const s = Math.max(-1, Math.min(1, opt.staerke));
  const absS = Math.abs(s);
  if (absS < 1e-6 && opt.pinsel !== "haken" && opt.pinsel !== "ziehen") return;

  const treffer = sculpt.kugelAbfrage(mitte, radius);
  if (treffer.anzahl === 0) return;
  for (const kn of treffer.beruehrteKnoten) alleKnoten.add(kn);

  const pos = sculpt.positionen;
  const norm = sculpt.normalen;
  const { ebenenPunkt, ebenenNormale } = berechnePinselEbene(
    sculpt,
    treffer.punkte,
    treffer.anzahl,
    mitte,
    radius,
    kurve,
  );
  const normGewicht = opt.normalenGewicht ?? 0.35;
  const [enx, eny, enz] = ebenenNormale;
  const [epx, epy, epz] = ebenenPunkt;

  const addDelta = (v: number, dx: number, dy: number, dz: number) => {
    if (dx === 0 && dy === 0 && dz === 0) return;
    let cur = deltas.get(v);
    if (!cur) {
      cur = [0, 0, 0];
      deltas.set(v, cur);
    }
    cur[0] += dx;
    cur[1] += dy;
    cur[2] += dz;
    if (!geaendertSet.has(v)) {
      geaendertSet.add(v);
      alleGeaendert.push(v);
    }
  };

  for (let i = 0; i < treffer.anzahl; i++) {
    const v = treffer.punkte[i]!;
    const o = v * 3;
    const vx = pos[o]!;
    const vy = pos[o + 1]!;
    const vz = pos[o + 2]!;
    const rx = vx - mitte[0];
    const ry = vy - mitte[1];
    const rz = vz - mitte[2];
    const d = Math.hypot(rx, ry, rz);
    let w = falloffGewicht(d, radius, kurve);
    if (opt.maske && opt.pinsel !== "maskieren") {
      w *= 1 - Math.max(0, Math.min(1, opt.maske[v] ?? 0));
    }
    if (w <= 1e-6) continue;

    // Flächennormalen-Gewichtung (verhindert Durchdrücken dünner Schalen-Rückseiten)
    if (normGewicht > 0 && opt.pinsel !== "glaetten" && opt.pinsel !== "haken") {
      const dot = norm[o]! * enx + norm[o + 1]! * eny + norm[o + 2]! * enz;
      if (dot < -0.15) continue;
      const nw = Math.max(0, dot);
      w *= 1 - normGewicht + normGewicht * nw;
    }

    switch (opt.pinsel) {
      case "auftragen": {
        // Clay Strips & Draw: hebt Punkte Richtung Ziel-Schichtebene (ep + s * R * 0.18 * en)
        const zielAbstand = s * radius * 0.18;
        const istAbstand = (vx - epx) * enx + (vy - epy) * eny + (vz - epz) * enz;
        const diff = zielAbstand - istAbstand;
        // Sanfter Aufbau + leichter Direkt-Normalen-Anteil für zuverlässiges Volumenwachstum
        const hub = (0.65 * diff + 0.35 * zielAbstand) * w * Math.min(1, absS + 0.25);
        addDelta(v, enx * hub, eny * hub, enz * hub);
        break;
      }
      case "aufblasen": {
        // Inflate: jeder Punkt wandert entlang seiner eigenen lokalen Normale
        const hub = w * s * radius * 0.18;
        addDelta(v, norm[o]! * hub, norm[o + 1]! * hub, norm[o + 2]! * hub);
        break;
      }
      case "abflachen": {
        // Flatten & Scrape: projiziert Punkte im Radius auf die lokale Ausgleichsebene (ep, en)
        const distEbene = (vx - epx) * enx + (vy - epy) * eny + (vz - epz) * enz;
        if (s < 0 && distEbene <= 0) break; // Negativ (Scrape): nur Überstände abtragen
        const k = Math.min(1, w * absS * 0.85);
        const shift = -distEbene * k;
        addDelta(v, enx * shift, eny * shift, enz * shift);
        break;
      }
      case "kante": {
        // Kanten-Schliff (Trim-Pinch): schmiedet scharfe Rüstungsgrate mit zwei sauberen Flanken
        // (bei s < 0 / Strg: scharfe V-Fuge für Plattenstöße und Runenrinnen)
        const bDotN = bewegung[0] * enx + bewegung[1] * eny + bewegung[2] * enz;
        let tx = bewegung[0] - bDotN * enx;
        let ty = bewegung[1] - bDotN * eny;
        let tz = bewegung[2] - bDotN * enz;
        const tLen = Math.hypot(tx, ty, tz);
        const istHoehe = (vx - epx) * enx + (vy - epy) * eny + (vz - epz) * enz;
        if (tLen < 1e-5) {
          // Ohne Bewegungsrichtung: definierter ebener Planschliff
          const zielHoehe = s * radius * 0.08;
          const shift = (zielHoehe - istHoehe) * Math.min(1, w * absS * 0.9);
          addDelta(v, enx * shift, eny * shift, enz * shift);
          break;
        }
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
        // Seitliche Achse q = en × t senkrecht zur Gratlinie
        const qx = eny * tz - enz * ty;
        const qy = enz * tx - enx * tz;
        const qz = enx * ty - eny * tx;
        const seitlich = rx * qx + ry * qy + rz * qz;
        const zielHoehe = s * (radius * 0.14 - Math.abs(seitlich) * 0.38);
        const shiftN = (zielHoehe - istHoehe) * Math.min(1, w * absS * 0.85);
        const pinchQ = -seitlich * 0.2 * absS * w;
        addDelta(v, enx * shiftN + qx * pinchQ, eny * shiftN + qy * pinchQ, enz * shiftN + qz * pinchQ);
        break;
      }
      case "falte": {
        // Crease & Pinch: scharfe Kerbe (-en bei s > 0, scharfer Grat +en bei s < 0) + seitliches Zusammenziehen (Pinch)
        const t = d / radius;
        const wScharf = (1 - t) * (1 - t);
        const tiefe = -s * radius * 0.16 * wScharf;
        // Pinch-Komponente senkrecht zur Normale Richtung Pinselmitte
        const rDotN = rx * enx + ry * eny + rz * enz;
        const tx = rx - rDotN * enx;
        const ty = ry - rDotN * eny;
        const tz = rz - rDotN * enz;
        const pinch = -0.22 * absS * w;
        addDelta(v, enx * tiefe + tx * pinch, eny * tiefe + ty * pinch, enz * tiefe + tz * pinch);
        break;
      }
      case "glaetten": {
        // Volumenfreundliche 1-Ring-Laplace-Glättung über CSR-Nachbarn
        const ns = sculpt.punktNachbarnStart[v]!;
        const ne = sculpt.punktNachbarnStart[v + 1]!;
        const grad = ne - ns;
        if (grad === 0) break;
        let ax = 0;
        let ay = 0;
        let az = 0;
        for (let j = ns; j < ne; j++) {
          const nb = sculpt.punktNachbarn[j]! * 3;
          ax += pos[nb]!;
          ay += pos[nb + 1]!;
          az += pos[nb + 2]!;
        }
        ax = ax / grad - vx;
        ay = ay / grad - vy;
        az = az / grad - vz;
        const f = Math.min(0.65, w * absS * 0.55);
        addDelta(v, ax * f, ay * f, az * f);
        break;
      }
      case "haken": {
        // Snake Hook: zieht Punkte entlang der Bahnbewegung + leichter Volumen-Normalen-Anteil
        const f = w * Math.max(0.2, absS);
        addDelta(v, bewegung[0] * f, bewegung[1] * f, bewegung[2] * f);
        break;
      }
      case "ziehen": {
        // Fallback wenn einzeln als Tupfer aufgerufen (interaktiv nutzt ziehenStart/ziehenBewegen)
        const f = w * Math.max(0.2, absS);
        addDelta(v, bewegung[0] * f, bewegung[1] * f, bewegung[2] * f);
        break;
      }
    }
  }
}

// Erzeugt alle aktiven Symmetrie-Spiegelungen (einschließlich Original [1, 1, 1]) für X/Y/Z.
function symmetrieVorzeichen(sym: SymmetrieAchsen, mitte: Vec3): [number, number, number][] {
  const xs = sym.x && Math.abs(mitte[0]) > 1e-4 ? [1, -1] : [1];
  const ys = sym.y && Math.abs(mitte[1]) > 1e-4 ? [1, -1] : [1];
  const zs = sym.z && Math.abs(mitte[2]) > 1e-4 ? [1, -1] : [1];
  const aus: [number, number, number][] = [];
  for (const sx of xs) {
    for (const sy of ys) {
      for (const sz of zs) {
        aus.push([sx, sy, sz]);
      }
    }
  }
  return aus;
}

// Wendet EINEN Echtzeit-Pinsel-Tupfer (inkl. Live-X/Y/Z-Symmetrie + lokalem Normalen-/BVH-Refit) an.
// Gibt die Anzahl der geänderten Punkte zurück.
export function pinselTupfer(
  sculpt: SculptNetz,
  mitte: Vec3,
  bewegung: Vec3,
  opt: PinselOptionen,
): number {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const vorzeichen = symmetrieVorzeichen(sym, mitte);

  // Schutzmaske malen/löschen (friert Details ein, ohne Geometrie zu verschieben)
  if (opt.pinsel === "maskieren") {
    const maske = opt.maske;
    if (!maske) return 0;
    const radius = Math.max(0.1, opt.radius);
    const kurve = opt.kurve ?? "glatt";
    const s = Math.max(-1, Math.min(1, opt.staerke));
    if (Math.abs(s) < 1e-6) return 0;
    const pos = sculpt.positionen;
    const gesehen = new Set<number>();
    for (const [sx, sy, sz] of vorzeichen) {
      const m: Vec3 = [mitte[0] * sx, mitte[1] * sy, mitte[2] * sz];
      const treffer = sculpt.kugelAbfrage(m, radius);
      for (let i = 0; i < treffer.anzahl; i++) {
        const v = treffer.punkte[i]!;
        if (gesehen.has(v)) continue;
        const o = v * 3;
        const d = Math.hypot(pos[o]! - m[0], pos[o + 1]! - m[1], pos[o + 2]! - m[2]);
        const w = falloffGewicht(d, radius, kurve);
        if (w <= 0) continue;
        gesehen.add(v);
        maske[v] = Math.max(0, Math.min(1, (maske[v] ?? 0) + s * w * 0.6));
      }
    }
    return gesehen.size;
  }

  const deltas = new Map<number, [number, number, number]>();
  const alleKnoten = new Set<number>();
  const alleGeaendert: number[] = [];
  const geaendertSet = new Set<number>();

  for (const [sx, sy, sz] of vorzeichen) {
    const m: Vec3 = [mitte[0] * sx, mitte[1] * sy, mitte[2] * sz];
    const b: Vec3 = [bewegung[0] * sx, bewegung[1] * sy, bewegung[2] * sz];
    tupferDeltasBerechnen(sculpt, m, b, opt, deltas, alleKnoten, alleGeaendert, geaendertSet);
  }

  if (alleGeaendert.length === 0) return 0;

  const pos = sculpt.positionen;
  const clip = sym.mittenClipping !== false;
  for (const [v, [dx, dy, dz]] of deltas) {
    const o = v * 3;
    const ox = pos[o]!;
    const oy = pos[o + 1]!;
    const oz = pos[o + 2]!;
    pos[o] = sym.x && clip && Math.abs(ox) < 1e-4 ? 0 : ox + dx;
    pos[o + 1] = sym.y && clip && Math.abs(oy) < 1e-4 ? 0 : oy + dy;
    pos[o + 2] = sym.z && clip && Math.abs(oz) < 1e-4 ? 0 : oz + dz;
  }

  opt.klemmen?.(pos, alleGeaendert, alleGeaendert.length);
  sculpt.lokalAktualisieren(alleGeaendert, alleGeaendert.length, alleKnoten);
  return alleGeaendert.length;
}

// Startet einen interaktiven oder deterministischen `ziehen` (Grab)-Pinselstrich.
export function pinselZiehenStart(
  sculpt: SculptNetz,
  start: Vec3,
  opt: PinselOptionen,
): ZiehenAnker {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const radius = Math.max(0.1, opt.radius);
  const kurve = opt.kurve ?? "glatt";
  const vorzeichen = symmetrieVorzeichen(sym, start);
  const punkteListe: number[] = [];
  const gewichteListe: number[] = [];
  const spiegelListe: number[] = [];
  const gesehen = new Set<number>();
  const beruehrteKnoten = new Set<number>();
  const pos = sculpt.positionen;

  for (const [sx, sy, sz] of vorzeichen) {
    const m: Vec3 = [start[0] * sx, start[1] * sy, start[2] * sz];
    const t = sculpt.kugelAbfrage(m, radius);
    for (const kn of t.beruehrteKnoten) beruehrteKnoten.add(kn);
    for (let i = 0; i < t.anzahl; i++) {
      const v = t.punkte[i]!;
      if (gesehen.has(v)) continue;
      const o = v * 3;
      const d = Math.hypot(pos[o]! - m[0], pos[o + 1]! - m[1], pos[o + 2]! - m[2]);
      let w = falloffGewicht(d, radius, kurve);
      if (opt.maske) {
        w *= 1 - Math.max(0, Math.min(1, opt.maske[v] ?? 0));
      }
      if (w <= 1e-6) continue;
      gesehen.add(v);
      punkteListe.push(v);
      gewichteListe.push(w);
      spiegelListe.push(sx, sy, sz);
    }
  }

  const punkte = new Int32Array(punkteListe);
  const gewichte = new Float32Array(gewichteListe);
  const spiegelFaktor = new Int8Array(spiegelListe);
  const basisPositionen = new Float32Array(punkte.length * 3);
  for (let i = 0; i < punkte.length; i++) {
    const o = punkte[i]! * 3;
    basisPositionen[i * 3] = pos[o]!;
    basisPositionen[i * 3 + 1] = pos[o + 1]!;
    basisPositionen[i * 3 + 2] = pos[o + 2]!;
  }
  return { punkte, gewichte, basisPositionen, spiegelFaktor, beruehrteKnoten };
}

export function pinselZiehenBewegen(
  sculpt: SculptNetz,
  anker: ZiehenAnker,
  gesamtVersatz: Vec3,
  opt: PinselOptionen,
): void {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const clip = sym.mittenClipping !== false;
  const staerke = Math.max(0.05, Math.min(1, Math.abs(opt.staerke)));
  const pos = sculpt.positionen;
  const n = anker.punkte.length;
  for (let i = 0; i < n; i++) {
    const v = anker.punkte[i]!;
    const o = v * 3;
    const w = anker.gewichte[i]! * staerke;
    const so = i * 3;
    const sx = anker.spiegelFaktor[so]!;
    const sy = anker.spiegelFaktor[so + 1]!;
    const sz = anker.spiegelFaktor[so + 2]!;
    const bx = anker.basisPositionen[so]!;
    const by = anker.basisPositionen[so + 1]!;
    const bz = anker.basisPositionen[so + 2]!;
    pos[o] = sym.x && clip && Math.abs(bx) < 1e-4 ? 0 : bx + gesamtVersatz[0] * sx * w;
    pos[o + 1] = sym.y && clip && Math.abs(by) < 1e-4 ? 0 : by + gesamtVersatz[1] * sy * w;
    pos[o + 2] = sym.z && clip && Math.abs(bz) < 1e-4 ? 0 : bz + gesamtVersatz[2] * sz * w;
  }
  opt.klemmen?.(pos, anker.punkte, n);
  sculpt.lokalAktualisieren(anker.punkte, n, anker.beruehrteKnoten);
}

// Catmull-Rom-Spline-Interpolation durch Stützpunkte für geschwungene organische Pinselbahnen
function bahnAlsSpline(punkte: readonly Vec3[], unterteilungen = 6): Vec3[] {
  if (punkte.length < 3) return [...punkte];
  const aus: Vec3[] = [];
  for (let i = 0; i < punkte.length - 1; i++) {
    const p0 = punkte[Math.max(0, i - 1)]!;
    const p1 = punkte[i]!;
    const p2 = punkte[i + 1]!;
    const p3 = punkte[Math.min(punkte.length - 1, i + 2)]!;
    for (let s = 0; s < unterteilungen; s++) {
      const t = s / unterteilungen;
      const t2 = t * t;
      const t3 = t2 * t;
      const interp = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      aus.push([
        interp(p0[0], p1[0], p2[0], p3[0]),
        interp(p0[1], p1[1], p2[1], p3[1]),
        interp(p0[2], p1[2], p2[2], p3[2]),
      ]);
    }
  }
  aus.push(punkte[punkte.length - 1]!);
  return aus;
}

// Tastet eine Polylinie in gleichmäßigen `schritt`-Abständen (mm) ab.
export function bahnAbtasten(punkte: readonly Vec3[], schrittMm: number, spline = false): Vec3[] {
  if (punkte.length === 0) return [];
  if (punkte.length === 1) return [punkte[0]!];
  const kurve = spline ? bahnAlsSpline(punkte) : punkte;
  const aus: Vec3[] = [kurve[0]!];
  const step = Math.max(0.2, schrittMm);
  let rest = 0;

  for (let i = 1; i < kurve.length; i++) {
    const a = kurve[i - 1]!;
    const b = kurve[i]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) continue;
    let d = step - rest;
    while (d <= len) {
      const t = d / len;
      aus.push([a[0] + dx * t, a[1] + dy * t, a[2] + dz * t]);
      d += step;
    }
    rest = len - (d - step);
  }
  const letzter = kurve[kurve.length - 1]!;
  const davor = aus[aus.length - 1]!;
  if (Math.hypot(letzter[0] - davor[0], letzter[1] - davor[1], letzter[2] - davor[2]) > 1e-4) {
    aus.push(letzter);
  }
  return aus;
}

// Deterministische Ausführung einer kompletten Pinselbahn auf einem unveränderlichen Szenen-Netz.
// Gibt ein neues NetzDaten (Zero-Copy für indizes!) und die Anzahl ausgeführter Tupfer zurück.
export function pinselBahnAnwenden(
  netz: NetzDaten,
  bahn: readonly Vec3[],
  opt: PinselOptionen,
): { netz: NetzDaten; tupfer: number; geaendertePunkte: number } {
  if (bahn.length === 0) return { netz, tupfer: 0, geaendertePunkte: 0 };
  const sculpt = sculptNetzBearbeitbar(netz);

  if (opt.pinsel === "ziehen") {
    const startRoh = bahn[0]!;
    const endeRoh = bahn[bahn.length - 1]!;
    const proj = opt.aufOberflaecheProjizieren !== false ? sculpt.naechsterPunkt(startRoh)?.punkt ?? startRoh : startRoh;
    const anker = pinselZiehenStart(sculpt, proj, opt);
    const versatz: Vec3 = [endeRoh[0] - startRoh[0], endeRoh[1] - startRoh[1], endeRoh[2] - startRoh[2]];
    pinselZiehenBewegen(sculpt, anker, versatz, opt);
    return { netz: sculpt.alsNetzDaten(), tupfer: 1, geaendertePunkte: anker.punkte.length };
  }

  const schritt = Math.max(0.5, opt.radius * (opt.abstandFaktor ?? 0.25));
  const punkte = bahnAbtasten(bahn, schritt, opt.spline ?? false);
  const projizieren = opt.aufOberflaecheProjizieren !== false && opt.pinsel !== "haken";
  let gesamtGeaendert = 0;

  let vorher = projizieren ? (sculpt.naechsterPunkt(punkte[0]!)?.punkt ?? punkte[0]!) : punkte[0]!;
  let tupfer = 0;
  if (opt.pinsel !== "haken") {
    const initBew: Vec3 =
      punkte.length > 1
        ? [punkte[1]![0] - punkte[0]![0], punkte[1]![1] - punkte[0]![1], punkte[1]![2] - punkte[0]![2]]
        : [0, 0, 0];
    gesamtGeaendert += pinselTupfer(sculpt, vorher, initBew, opt);
    tupfer++;
    if (punkte.length === 1) {
      return { netz: sculpt.alsNetzDaten(), tupfer, geaendertePunkte: gesamtGeaendert };
    }
  } else if (punkte.length === 1) {
    gesamtGeaendert += pinselTupfer(sculpt, vorher, [0, 0, 0], opt);
    return { netz: sculpt.alsNetzDaten(), tupfer: 1, geaendertePunkte: gesamtGeaendert };
  }

  for (let i = 1; i < punkte.length; i++) {
    const roh = punkte[i]!;
    const ort = projizieren ? (sculpt.naechsterPunkt(roh)?.punkt ?? roh) : roh;
    const bew: Vec3 = [ort[0] - vorher[0], ort[1] - vorher[1], ort[2] - vorher[2]];
    gesamtGeaendert += pinselTupfer(sculpt, opt.pinsel === "haken" ? vorher : ort, bew, opt);
    tupfer++;
    vorher = ort;
  }

  return { netz: sculpt.alsNetzDaten(), tupfer: Math.max(1, tupfer), geaendertePunkte: gesamtGeaendert };
}
