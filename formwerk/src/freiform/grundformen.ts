// Freiform-Grundkörper (Quad-Kontrollkäfige ohne Pol-Artefakte, 100 % geschlossen & nach außen orientiert):
// quadkugel, quader, zylinder, torus, schale (gewölbte Rüstungs-Rohschale), schaedel (organischer Kopf-/Schädel-Rohkäfig).

import type { Vec3 } from "../kern2/protokoll.ts";
import { topologieBauen } from "./kaefig.ts";
import type { GrundformArt, KontrollKaefig } from "./typen.ts";

export interface GrundformOptionen {
  art: GrundformArt;
  mitte?: Vec3;
  radius?: number;
  groesse?: [number, number, number]; // [breiteX, tiefeY, hoeheZ]
  hoehe?: number;
  rohrRadius?: number;
  wand?: number;
  segmente?: number;
  schaerfe?: number; // 0..1 optionale Kanten-Schärfe an charakteristischen Kanten
}

// Hilfsfunktion: verschweißt identische Punkte (auf 1e-5 mm gerundet) beim Zusammenbau eines Quad-Käfigs
class KaefigBauer {
  readonly positionen: number[] = [];
  readonly flaechen: number[][] = [];
  private readonly map = new Map<string, number>();

  punkt(x: number, y: number, z: number): number {
    // Exakt 0 gegen -0 bereinigen
    const cx = Math.abs(x) < 1e-9 ? 0 : x;
    const cy = Math.abs(y) < 1e-9 ? 0 : y;
    const cz = Math.abs(z) < 1e-9 ? 0 : z;
    const key = `${Math.round(cx * 1e4)},${Math.round(cy * 1e4)},${Math.round(cz * 1e4)}`;
    const da = this.map.get(key);
    if (da !== undefined) return da;
    const idx = this.positionen.length / 3;
    this.positionen.push(cx, cy, cz);
    this.map.set(key, idx);
    return idx;
  }

  quad(a: number, b: number, c: number, d: number): void {
    if (a === b || b === c || c === d || d === a) return;
    this.flaechen.push([a, b, c, d]);
  }

  verschieben(mitte: Vec3): void {
    if (mitte[0] === 0 && mitte[1] === 0 && mitte[2] === 0) return;
    for (let i = 0; i < this.positionen.length; i += 3) {
      this.positionen[i]! += mitte[0];
      this.positionen[i + 1]! += mitte[1];
      this.positionen[i + 2]! += mitte[2];
    }
  }

  bauen(kantenSchaerfe: [number, number, number][] = []): KontrollKaefig {
    return {
      positionen: this.positionen,
      flaechen: this.flaechen,
      kantenSchaerfe,
      punktSchaerfe: [],
    };
  }
}

// Unterteilter Quader (nx × ny × nz Quads je Seite), alle 6 Seiten exakt CCW nach außen orientiert.
function quaderKaefig(
  bx: number,
  by: number,
  bz: number,
  nx: number,
  ny: number,
  nz: number,
  projektion?: (u: number, v: number, w: number) => [number, number, number],
  schaerfe = 0,
): KontrollKaefig {
  const b = new KaefigBauer();
  const hx = bx * 0.5;
  const hy = by * 0.5;
  const hz = bz * 0.5;

  const punktAt = (u: number, v: number, w: number): number => {
    if (projektion) {
      const [px, py, pz] = projektion(u, v, w);
      return b.punkt(px, py, pz);
    }
    return b.punkt(u * hx, v * hy, w * hz);
  };

  const seite = (
    su: number,
    sv: number,
    zuPunkt: (iu: number, iv: number) => [number, number, number],
    umkehren = false,
  ) => {
    const gitter: number[][] = [];
    for (let i = 0; i <= su; i++) {
      const zeile: number[] = [];
      for (let j = 0; j <= sv; j++) {
        const [u, v, w] = zuPunkt(i / su, j / sv);
        zeile.push(punktAt(u, v, w));
      }
      gitter.push(zeile);
    }
    for (let i = 0; i < su; i++) {
      for (let j = 0; j < sv; j++) {
        const p00 = gitter[i]![j]!;
        const p10 = gitter[i + 1]![j]!;
        const p11 = gitter[i + 1]![j + 1]!;
        const p01 = gitter[i]![j + 1]!;
        if (umkehren) b.quad(p00, p01, p11, p10);
        else b.quad(p00, p10, p11, p01);
      }
    }
  };

  // +Z (oben): u=x, v=y → (p10-p00)x(p01-p00) = +Z
  seite(nx, ny, (s, t) => [2 * s - 1, 2 * t - 1, 1], false);
  // -Z (unten): umgekehrt → -Z
  seite(nx, ny, (s, t) => [2 * s - 1, 2 * t - 1, -1], true);
  // +Y (hinten): u=x, v=z → +X x +Z = -Y → umkehren → +Y
  seite(nx, nz, (s, t) => [2 * s - 1, 1, 2 * t - 1], true);
  // -Y (vorne): +X x +Z = -Y
  seite(nx, nz, (s, t) => [2 * s - 1, -1, 2 * t - 1], false);
  // +X (rechts): u=y, v=z → +Y x +Z = +X
  seite(ny, nz, (s, t) => [1, 2 * s - 1, 2 * t - 1], false);
  // -X (links): umkehren → -X
  seite(ny, nz, (s, t) => [-1, 2 * s - 1, 2 * t - 1], true);

  const kaefig = b.bauen();
  if (schaerfe > 0 && !projektion) {
    const topo = topologieBauen(kaefig);
    const kantenSchaerfe: [number, number, number][] = [];
    for (const [u, v] of topo.kanten) {
      const ux = kaefig.positionen[u * 3]!;
      const uy = kaefig.positionen[u * 3 + 1]!;
      const uz = kaefig.positionen[u * 3 + 2]!;
      const vx = kaefig.positionen[v * 3]!;
      const vy = kaefig.positionen[v * 3 + 1]!;
      const vz = kaefig.positionen[v * 3 + 2]!;
      // Liegt die Kante auf einer der 12 Außenkanten des Quaders (mindestens 2 Koordinaten auf ±h)?
      const ax = Math.abs(Math.abs(ux) - hx) < 1e-3 && Math.abs(Math.abs(vx) - hx) < 1e-3;
      const ay = Math.abs(Math.abs(uy) - hy) < 1e-3 && Math.abs(Math.abs(vy) - hy) < 1e-3;
      const az = Math.abs(Math.abs(uz) - hz) < 1e-3 && Math.abs(Math.abs(vz) - hz) < 1e-3;
      if ((ax ? 1 : 0) + (ay ? 1 : 0) + (az ? 1 : 0) >= 2) {
        kantenSchaerfe.push([u, v, Math.min(1, schaerfe)]);
      }
    }
    kaefig.kantenSchaerfe = kantenSchaerfe;
  }
  return kaefig;
}

// Cube-to-Sphere Projektion: gleichmäßige Quad-Kugel ohne jegliche Pol-Dreiecke!
function quadKugelProjektion(rx: number, ry: number, rz: number) {
  return (x: number, y: number, z: number): [number, number, number] => {
    const x2 = x * x;
    const y2 = y * y;
    const z2 = z * z;
    const sx = x * Math.sqrt(Math.max(0, 1 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3));
    const sy = y * Math.sqrt(Math.max(0, 1 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3));
    const sz = z * Math.sqrt(Math.max(0, 1 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3));
    return [sx * rx, sy * ry, sz * rz];
  };
}

// Geschlossener Quad-Zylinder mit Quad-Gitter-Deckeln (keine Pol-Dreiecke!).
function zylinderKaefig(radius: number, hoehe: number, segU: number, segZ: number, schaerfe = 0): KontrollKaefig {
  // Vielfaches von 4 für saubere Quad-Deckel-Verbindung (mindestens 8)
  const n = Math.max(8, Math.round(segU / 4) * 4);
  const k = n / 4; // Gitter-Zellen je Seite des inneren Deckel-Quadrats
  const b = new KaefigBauer();
  const hz = hoehe * 0.5;
  const innenR = radius * 0.62;

  // Mantel-Ringe z = -hz .. +hz
  const ringe: number[][] = [];
  for (let iz = 0; iz <= segZ; iz++) {
    const z = -hz + (hoehe * iz) / segZ;
    const ring: number[] = [];
    for (let i = 0; i < n; i++) {
      // Winkel startet bei -135° damit X/Y exakt symmetrisch liegen
      const phi = -Math.PI * 0.75 + (2 * Math.PI * i) / n;
      ring.push(b.punkt(radius * Math.cos(phi), radius * Math.sin(phi), z));
    }
    ringe.push(ring);
  }
  for (let iz = 0; iz < segZ; iz++) {
    const r0 = ringe[iz]!;
    const r1 = ringe[iz + 1]!;
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      b.quad(r0[i]!, r0[ni]!, r1[ni]!, r1[i]!);
    }
  }

  // Deckel (+hz) und Boden (-hz) als k×k Quad-Gitter verbunden mit dem Außenring
  const deckelBauen = (z: number, aussenRing: number[], oben: boolean) => {
    const gitter: number[][] = [];
    for (let ix = 0; ix <= k; ix++) {
      const zeile: number[] = [];
      for (let iy = 0; iy <= k; iy++) {
        const u = (2 * ix) / k - 1;
        const v = (2 * iy) / k - 1;
        // Leichte Rundung des inneren Gitters für gleichmäßige Quads
        const x = u * innenR * Math.sqrt(Math.max(0.5, 1 - 0.35 * v * v));
        const y = v * innenR * Math.sqrt(Math.max(0.5, 1 - 0.35 * u * u));
        zeile.push(b.punkt(x, y, z));
      }
      gitter.push(zeile);
    }
    // Innere Quads
    for (let ix = 0; ix < k; ix++) {
      for (let iy = 0; iy < k; iy++) {
        const p00 = gitter[ix]![iy]!;
        const p10 = gitter[ix + 1]![iy]!;
        const p11 = gitter[ix + 1]![iy + 1]!;
        const p01 = gitter[ix]![iy + 1]!;
        if (oben) b.quad(p00, p10, p11, p01);
        else b.quad(p00, p01, p11, p10);
      }
    }
    // Äußerer Rand des k×k Gitters in gleicher CCW-Reihenfolge wie aussenRing (startend bei (-1,-1) = -135°)
    const innenRand: number[] = [];
    for (let ix = 0; ix < k; ix++) innenRand.push(gitter[ix]![0]!); // unten: (-1,-1) -> (+1,-1)
    for (let iy = 0; iy < k; iy++) innenRand.push(gitter[k]![iy]!); // rechts: (+1,-1) -> (+1,+1)
    for (let ix = k; ix > 0; ix--) innenRand.push(gitter[ix]![k]!); // oben: (+1,+1) -> (-1,+1)
    for (let iy = k; iy > 0; iy--) innenRand.push(gitter[0]![iy]!); // links: (-1,+1) -> (-1,-1)

    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      const a0 = aussenRing[i]!;
      const a1 = aussenRing[ni]!;
      const i0 = innenRand[i]!;
      const i1 = innenRand[ni]!;
      if (oben) b.quad(a0, a1, i1, i0);
      else b.quad(a0, i0, i1, a1);
    }
  };

  deckelBauen(hz, ringe[segZ]!, true);
  deckelBauen(-hz, ringe[0]!, false);

  const kantenSchaerfe: [number, number, number][] = [];
  if (schaerfe > 0) {
    for (const ring of [ringe[0]!, ringe[segZ]!]) {
      for (let i = 0; i < n; i++) {
        const u = ring[i]!;
        const v = ring[(i + 1) % n]!;
        kantenSchaerfe.push([Math.min(u, v), Math.max(u, v), Math.min(1, schaerfe)]);
      }
    }
  }
  return b.bauen(kantenSchaerfe);
}

// Geschlossener Quad-Torus (Euler χ = 0, Geschlecht g = 1)
function torusKaefig(hauptRadius: number, rohrRadius: number, segU: number, segV: number): KontrollKaefig {
  const su = Math.max(8, segU);
  const sv = Math.max(6, segV);
  const b = new KaefigBauer();
  const gitter: number[][] = [];
  for (let i = 0; i < su; i++) {
    const phi = (2 * Math.PI * i) / su;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const ring: number[] = [];
    for (let j = 0; j < sv; j++) {
      const theta = (2 * Math.PI * j) / sv;
      const r = hauptRadius + rohrRadius * Math.cos(theta);
      const z = rohrRadius * Math.sin(theta);
      ring.push(b.punkt(r * cp, r * sp, z));
    }
    gitter.push(ring);
  }
  for (let i = 0; i < su; i++) {
    const ni = (i + 1) % su;
    for (let j = 0; j < sv; j++) {
      const nj = (j + 1) % sv;
      b.quad(gitter[i]![j]!, gitter[ni]![j]!, gitter[ni]![nj]!, gitter[i]![nj]!);
    }
  }
  return b.bauen();
}

// Gewölbte, wandstarke, 100 % geschlossene Rüstungs-Rohschale aus Quads (Vorder- + Rückseite + Randring).
function schaleKaefig(
  breite: number,
  tiefe: number,
  hoehe: number,
  wand: number,
  seg: number,
  schaerfe: number,
): KontrollKaefig {
  const su = Math.max(4, Math.round(seg / 2) * 2); // gerade für exakte X-Symmetrie
  const sv = Math.max(4, Math.round(seg / 2) * 2);
  const b = new KaefigBauer();

  // Außenschale gewölbt in Richtung -Y (Cosplay-Vorderseite)
  const punktAufSchale = (u: number, v: number, versatz: number): [number, number, number] => {
    // u in [-1, 1] (X), v in [-1, 1] (Z)
    const winkel = u * Math.PI * 0.42; // ~150° Gesamtwölbung
    const rx = breite * 0.5 + versatz;
    const ry = Math.max(tiefe * 0.5, breite * 0.32) + versatz;
    // Sanfte Doppelkrümmung (Kuppel-Effekt oben/unten für organische Schulter/Brust-Form)
    const kuppel = 1 - 0.14 * v * v;
    const x = rx * Math.sin(winkel) * kuppel;
    const y = -ry * Math.cos(winkel) * kuppel + ry * 0.55;
    const z = v * (hoehe * 0.5);
    return [x, y, z];
  };

  const aussen: number[][] = [];
  const innen: number[][] = [];
  for (let i = 0; i <= su; i++) {
    const u = (2 * i) / su - 1;
    const za: number[] = [];
    const zi: number[] = [];
    for (let j = 0; j <= sv; j++) {
      const v = (2 * j) / sv - 1;
      const pa = punktAufSchale(u, v, 0);
      const pi = punktAufSchale(u, v, -wand);
      za.push(b.punkt(pa[0], pa[1], pa[2]));
      zi.push(b.punkt(pi[0], pi[1], pi[2]));
    }
    aussen.push(za);
    innen.push(zi);
  }

  // Außenfläche (Normale zeigt nach außen, -Y)
  for (let i = 0; i < su; i++) {
    for (let j = 0; j < sv; j++) {
      b.quad(aussen[i]![j]!, aussen[i + 1]![j]!, aussen[i + 1]![j + 1]!, aussen[i]![j + 1]!);
    }
  }
  // Innenfläche (Normale zeigt nach innen, +Y → umgekehrte Wicklung)
  for (let i = 0; i < su; i++) {
    for (let j = 0; j < sv; j++) {
      b.quad(innen[i]![j]!, innen[i]![j + 1]!, innen[i + 1]![j + 1]!, innen[i + 1]![j]!);
    }
  }

  // 4 umlaufende Randstreifen schließen die Schale wasserdicht
  const randKanten: [number, number][] = [];
  // Unten (j = 0)
  for (let i = 0; i < su; i++) {
    b.quad(aussen[i]![0]!, innen[i]![0]!, innen[i + 1]![0]!, aussen[i + 1]![0]!);
    randKanten.push([aussen[i]![0]!, aussen[i + 1]![0]!]);
  }
  // Oben (j = sv)
  for (let i = 0; i < su; i++) {
    b.quad(aussen[i + 1]![sv]!, innen[i + 1]![sv]!, innen[i]![sv]!, aussen[i]![sv]!);
    randKanten.push([aussen[i]![sv]!, aussen[i + 1]![sv]!]);
  }
  // Links (i = 0)
  for (let j = 0; j < sv; j++) {
    b.quad(aussen[0]![j + 1]!, innen[0]![j + 1]!, innen[0]![j]!, aussen[0]![j]!);
    randKanten.push([aussen[0]![j]!, aussen[0]![j + 1]!]);
  }
  // Rechts (i = su)
  for (let j = 0; j < sv; j++) {
    b.quad(aussen[su]![j]!, innen[su]![j]!, innen[su]![j + 1]!, aussen[su]![j + 1]!);
    randKanten.push([aussen[su]![j]!, aussen[su]![j + 1]!]);
  }

  const randCrease = schaerfe > 0 ? schaerfe : 0.6;
  const kantenSchaerfe: [number, number, number][] = randKanten.map(([u, v]) => [
    Math.min(u, v),
    Math.max(u, v),
    Math.min(1, randCrease),
  ]);
  return b.bauen(kantenSchaerfe);
}

// Organischer, X-symmetrischer Kopf-/Schädel-Rohkäfig (reine Quads, geschlossen):
// Basiert auf einer 6×6×6 Quad-Kugel, anatomisch moduliert zu Schädelkalotte, Überaugenwulst,
// Wangenknochen, Nasenrücken und Kiefer-/Kinnpartie (Blickrichtung -Y, oben +Z).
function schaedelKaefig(breite: number, tiefe: number, hoehe: number, seg: number): KontrollKaefig {
  const n = Math.max(4, Math.round(seg / 2) * 2); // gerade → exakte X=0 Symmetrielinie!
  const rx = breite * 0.5;
  const ry = tiefe * 0.5;
  const rz = hoehe * 0.5;
  const proj = quadKugelProjektion(1, 1, 1);

  const kaefig = quaderKaefig(2, 2, 2, n, n, n, (u, v, w) => {
    const [sx, sy, sz] = proj(u, v, w);
    let x = sx * rx;
    let y = sy * ry;
    let z = sz * rz;

    // 1. Schädelkalotte (oben/hinten breiter & rund) vs. schmalerer Kiefer unten (-Z)
    if (sz < 0) {
      const k = Math.abs(sz);
      const kieferFaktor = 1 - 0.34 * k * k;
      x *= kieferFaktor;
      // Gesicht/Kinn etwas nach vorne (-Y) und spitzer
      if (sy < 0) {
        y *= 0.92 + 0.14 * (1 - k);
        z -= 0.08 * rz * k * Math.max(0, -sy);
      } else {
        // Hinterkopf unten zum Nacken einziehen
        y *= 1 - 0.28 * k;
      }
    } else {
      // Leichte Auswölbung des Schädeldachs
      y *= 1 + 0.06 * sz * (1 - sz);
    }

    // 2. Überaugenwulst (Brow Ridge) vorne (-Y) bei z ≈ +0.18..+0.34
    const stirnMaske = Math.exp(-((sz - 0.22) ** 2) / 0.025) * Math.max(0, -sy);
    y -= 0.11 * ry * stirnMaske * Math.exp(-(sx * sx) / 0.45);

    // 3. Augenhöhlen-Ansatz (sanfte Vertiefung knapp unter der Braue bei |x| ≈ 0.34, z ≈ 0.06)
    const augeL = Math.exp(-((Math.abs(sx) - 0.34) ** 2) / 0.025 - ((sz - 0.05) ** 2) / 0.02) * Math.max(0, -sy);
    y += 0.14 * ry * augeL;

    // 4. Jochbeine / Wangenknochen (Cheekbones) bei |x| ≈ 0.58, z ≈ -0.10, vorne (-Y)
    const wange = Math.exp(-((Math.abs(sx) - 0.58) ** 2) / 0.05 - ((sz + 0.1) ** 2) / 0.035) * Math.max(0, -sy + 0.2);
    x += Math.sign(sx) * 0.11 * rx * wange;
    y -= 0.07 * ry * wange;

    // 5. Markanter Nasenrücken in der Mitte vorne
    const nase = Math.exp(-(sx * sx) / 0.015 - ((sz + 0.05) ** 2) / 0.04) * Math.max(0, -sy);
    y -= 0.12 * ry * nase;

    return [x, y, z];
  });

  return kaefig;
}

export function grundformErzeugen(opt: GrundformOptionen): KontrollKaefig {
  const mitte: Vec3 = opt.mitte ?? [0, 0, 0];
  const r = opt.radius ?? 40;
  const g = opt.groesse;
  const seg = Math.max(2, Math.min(24, Math.round(opt.segmente ?? 4)));
  const schaerfe = Math.max(0, Math.min(1, opt.schaerfe ?? 0));

  let k: KontrollKaefig;
  switch (opt.art) {
    case "quadkugel": {
      const rx = g ? g[0] * 0.5 : r;
      const ry = g ? g[1] * 0.5 : r;
      const rz = g ? g[2] * 0.5 : r;
      const s = Math.max(2, Math.round(seg / 2) * 2);
      k = quaderKaefig(2, 2, 2, s, s, s, quadKugelProjektion(rx, ry, rz));
      break;
    }
    case "quader": {
      const bx = g ? g[0] : r * 2;
      const by = g ? g[1] : r * 2;
      const bz = g ? g[2] : (opt.hoehe ?? r * 2);
      const s = Math.max(1, seg);
      k = quaderKaefig(bx, by, bz, s, s, s, undefined, schaerfe);
      break;
    }
    case "zylinder": {
      const rad = g ? g[0] * 0.5 : r;
      const h = g ? g[2] : (opt.hoehe ?? r * 2);
      k = zylinderKaefig(rad, h, Math.max(8, seg * 2), Math.max(2, seg), schaerfe);
      break;
    }
    case "torus": {
      const hR = g ? g[0] * 0.5 : r;
      const rR = opt.rohrRadius ?? hR * 0.32;
      k = torusKaefig(hR, rR, Math.max(12, seg * 3), Math.max(8, seg * 2));
      break;
    }
    case "schale": {
      const bx = g ? g[0] : 140;
      const by = g ? g[1] : 90;
      const bz = g ? g[2] : (opt.hoehe ?? 150);
      const wand = opt.wand ?? 4;
      k = schaleKaefig(bx, by, bz, wand, Math.max(4, seg), schaerfe);
      break;
    }
    case "schaedel": {
      const bx = g ? g[0] : 155;
      const by = g ? g[1] : 195;
      const bz = g ? g[2] : (opt.hoehe ?? 220);
      k = schaedelKaefig(bx, by, bz, Math.max(6, seg));
      break;
    }
  }

  if (mitte[0] !== 0 || mitte[1] !== 0 || mitte[2] !== 0) {
    for (let i = 0; i < k.positionen.length; i += 3) {
      k.positionen[i]! += mitte[0];
      k.positionen[i + 1]! += mitte[1];
      k.positionen[i + 2]! += mitte[2];
    }
  }
  return k;
}
