// Gleichmäßiges Neuvernetzen (Isotropes Remeshing nach Botsch & Kobbelt) und
// Form-erhaltende Vereinfachung (Quadric Error Metrics nach Garland & Heckbert).
// Beide Algorithmen wahren strikt die 2-Manifold-Link-Bedingung → 0 offene Kanten / 100 % wasserdicht.

import { aufbereiten } from "../netz/netz.ts";
import type { NetzDaten } from "../szene/szene.ts";
import { SculptNetz } from "./bvh-sculpt.ts";
import { symmetriePositionenErzwingen } from "./kaefig.ts";
import { STANDARD_SYMMETRIE, type SymmetrieAchsen } from "./typen.ts";

export interface RemeshOptionen {
  zielKantenLaengeMm: number;
  iterationen?: number; // Standard 4
  projizieren?: boolean; // Rückprojektion auf Ausgangsoberfläche per BVH (Standard true)
  symmetrie?: SymmetrieAchsen;
  maxDreiecke?: number; // Sicherheitsgrenze gegen zu feine Kantenlänge (Standard 120_000)
}

export interface VereinfachenOptionen {
  zielDreiecke?: number;
  faktor?: number; // 0.05..0.95 (Anteil verbleibender Dreiecke, Standard 0.5)
  symmetrie?: SymmetrieAchsen;
}

// Dynamisches Dreiecksnetz für topologische Split/Collapse/Flip-Operationen mit strenger Link-Prüfung.
class DynamischesNetz {
  pos: number[]; // [x0, y0, z0, ...]
  tris: [number, number, number][]; // aktive Dreiecke
  aktivTri: boolean[];
  aktivVert: boolean[];
  vTris: Set<number>[]; // Punkt -> aktive Dreiecks-Indizes

  constructor(netz: NetzDaten) {
    const vCount = Math.floor(netz.positionen.length / 3);
    const fCount = Math.floor(netz.indizes.length / 3);
    this.pos = Array.from(netz.positionen);
    this.tris = new Array(fCount);
    this.aktivTri = new Array(fCount).fill(true);
    this.aktivVert = new Array(vCount).fill(true);
    this.vTris = Array.from({ length: vCount }, () => new Set<number>());

    for (let t = 0; t < fCount; t++) {
      const a = netz.indizes[t * 3]!;
      const b = netz.indizes[t * 3 + 1]!;
      const c = netz.indizes[t * 3 + 2]!;
      this.tris[t] = [a, b, c];
      this.vTris[a]!.add(t);
      this.vTris[b]!.add(t);
      this.vTris[c]!.add(t);
    }
  }

  aktivesDreieckAnzahl(): number {
    let c = 0;
    for (let i = 0; i < this.aktivTri.length; i++) if (this.aktivTri[i]) c++;
    return c;
  }

  punktHinzufuegen(x: number, y: number, z: number): number {
    const id = this.aktivVert.length;
    this.pos.push(x, y, z);
    this.aktivVert.push(true);
    this.vTris.push(new Set<number>());
    return id;
  }

  dreieckHinzufuegen(a: number, b: number, c: number): number {
    const id = this.tris.length;
    this.tris.push([a, b, c]);
    this.aktivTri.push(true);
    this.vTris[a]!.add(id);
    this.vTris[b]!.add(id);
    this.vTris[c]!.add(id);
    return id;
  }

  dreieckEntfernen(t: number): void {
    if (!this.aktivTri[t]) return;
    this.aktivTri[t] = false;
    const [a, b, c] = this.tris[t]!;
    this.vTris[a]!.delete(t);
    this.vTris[b]!.delete(t);
    this.vTris[c]!.delete(t);
  }

  abstand2(u: number, v: number): number {
    const dx = this.pos[u * 3]! - this.pos[v * 3]!;
    const dy = this.pos[u * 3 + 1]! - this.pos[v * 3 + 1]!;
    const dz = this.pos[u * 3 + 2]! - this.pos[v * 3 + 2]!;
    return dx * dx + dy * dy + dz * dz;
  }

  kanteDreiecke(u: number, v: number): number[] {
    const res: number[] = [];
    for (const t of this.vTris[u]!) {
      if (!this.aktivTri[t]) continue;
      const [a, b, c] = this.tris[t]!;
      if (a === v || b === v || c === v) res.push(t);
    }
    return res;
  }

  nachbarn(v: number): Set<number> {
    const s = new Set<number>();
    for (const t of this.vTris[v]!) {
      if (!this.aktivTri[t]) continue;
      const [a, b, c] = this.tris[t]!;
      if (a !== v) s.add(a);
      if (b !== v) s.add(b);
      if (c !== v) s.add(c);
    }
    return s;
  }

  istRandPunkt(v: number): boolean {
    for (const nb of this.nachbarn(v)) {
      if (this.kanteDreiecke(v, nb).length !== 2) return true;
    }
    return false;
  }

  dreieckNormale(a: number, b: number, c: number): [number, number, number] {
    const abx = this.pos[b * 3]! - this.pos[a * 3]!;
    const aby = this.pos[b * 3 + 1]! - this.pos[a * 3 + 1]!;
    const abz = this.pos[b * 3 + 2]! - this.pos[a * 3 + 2]!;
    const acx = this.pos[c * 3]! - this.pos[a * 3]!;
    const acy = this.pos[c * 3 + 1]! - this.pos[a * 3 + 1]!;
    const acz = this.pos[c * 3 + 2]! - this.pos[a * 3 + 2]!;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const l = Math.hypot(nx, ny, nz);
    return l > 1e-12 ? [nx / l, ny / l, nz / l] : [0, 0, 0];
  }

  // Kante (u, v) in der Mitte teilen (2 Dreiecke -> 4 Dreiecke, exakt 2-manifold-erhaltend!)
  kanteTeilen(u: number, v: number): number {
    const adj = this.kanteDreiecke(u, v);
    if (adj.length !== 2) return -1;
    const m = this.punktHinzufuegen(
      0.5 * (this.pos[u * 3]! + this.pos[v * 3]!),
      0.5 * (this.pos[u * 3 + 1]! + this.pos[v * 3 + 1]!),
      0.5 * (this.pos[u * 3 + 2]! + this.pos[v * 3 + 2]!),
    );
    for (const t of adj) {
      const [a, b, c] = this.tris[t]!;
      this.dreieckEntfernen(t);
      // Ersetze gerichtete Kante (u->v oder v->u) durch zwei Dreiecke über m
      if (a === u && b === v) {
        this.dreieckHinzufuegen(u, m, c);
        this.dreieckHinzufuegen(m, v, c);
      } else if (b === u && c === v) {
        this.dreieckHinzufuegen(u, m, a);
        this.dreieckHinzufuegen(m, v, a);
      } else if (c === u && a === v) {
        this.dreieckHinzufuegen(u, m, b);
        this.dreieckHinzufuegen(m, v, b);
      } else if (a === v && b === u) {
        this.dreieckHinzufuegen(v, m, c);
        this.dreieckHinzufuegen(m, u, c);
      } else if (b === v && c === u) {
        this.dreieckHinzufuegen(v, m, a);
        this.dreieckHinzufuegen(m, u, a);
      } else if (c === v && a === u) {
        this.dreieckHinzufuegen(v, m, b);
        this.dreieckHinzufuegen(m, u, b);
      }
    }
    return m;
  }

  // Prüft die strenge Link-Bedingung und Normalen-Erhaltung vor einem Kanten-Collapse (v -> u an Zielpunkt [tx, ty, tz]).
  kannKollabieren(u: number, v: number, tx: number, ty: number, tz: number): boolean {
    if (!this.aktivVert[u] || !this.aktivVert[v] || u === v) return false;
    const adj = this.kanteDreiecke(u, v);
    if (adj.length !== 2) return false;
    // Randpunkte nicht kollabieren, damit geschlossene/offene Ränder sauber bleiben
    if (this.istRandPunkt(u) || this.istRandPunkt(v)) return false;

    // Link-Bedingung für geschlossenes 2-Manifold: |N(u) ∩ N(v)| === 2
    // UND Schutz gegen Tetraeder-Kollaps (w1-w2-u und w1-w2-v wären doppelte gegensinnige Flächen!)
    const nu = this.nachbarn(u);
    const nv = this.nachbarn(v);
    const gemeinsam: number[] = [];
    for (const x of nu) {
      if (nv.has(x)) gemeinsam.push(x);
    }
    if (gemeinsam.length !== 2) return false;
    // Wenn die 2 gemeinsamen Nachbarn w1, w2 direkt verbunden sind und u oder v nur Valenz 3 hat,
    // würde ein Tetraeder auf 2 identische gegensinnige Dreiecke kollabieren!
    const w1 = gemeinsam[0]!;
    const w2 = gemeinsam[1]!;
    if ((nu.size <= 3 || nv.size <= 3) && this.kanteDreiecke(w1, w2).length > 0) return false;
    // Prüfe zusätzlich, dass nach v -> u kein Dreieck mit denselben 3 Eckpunkten wie ein bestehendes an u entsteht
    const adjSet = new Set(adj);
    const uDreieckSchluessel = new Set<string>();
    for (const t of this.vTris[u]!) {
      if (!this.aktivTri[t] || adjSet.has(t)) continue;
      const [a, b, c] = this.tris[t]!;
      const s = [a, b, c].sort((p, q) => p - q);
      uDreieckSchluessel.add(`${s[0]}:${s[1]}:${s[2]}`);
    }
    for (const t of this.vTris[v]!) {
      if (!this.aktivTri[t] || adjSet.has(t)) continue;
      const [a, b, c] = this.tris[t]!;
      const na = a === v ? u : a;
      const nb = b === v ? u : b;
      const nc = c === v ? u : c;
      const s = [na, nb, nc].sort((p, q) => p - q);
      if (uDreieckSchluessel.has(`${s[0]}:${s[1]}:${s[2]}`)) return false;
    }

    // Normalen-Umklapp-Prüfung aller angrenzenden Dreiecke nach Verschiebung auf (tx, ty, tz)
    const pruefeTris = new Set<number>([...this.vTris[u]!, ...this.vTris[v]!]);
    const uxAlt = this.pos[u * 3]!;
    const uyAlt = this.pos[u * 3 + 1]!;
    const uzAlt = this.pos[u * 3 + 2]!;
    const vxAlt = this.pos[v * 3]!;
    const vyAlt = this.pos[v * 3 + 1]!;
    const vzAlt = this.pos[v * 3 + 2]!;

    // Alte Normalen merken
    const alteNorm = new Map<number, [number, number, number]>();
    for (const t of pruefeTris) {
      if (!this.aktivTri[t] || adjSet.has(t)) continue;
      const [a, b, c] = this.tris[t]!;
      alteNorm.set(t, this.dreieckNormale(a, b, c));
    }

    // Temporär neue Position setzen
    this.pos[u * 3] = tx;
    this.pos[u * 3 + 1] = ty;
    this.pos[u * 3 + 2] = tz;
    this.pos[v * 3] = tx;
    this.pos[v * 3 + 1] = ty;
    this.pos[v * 3 + 2] = tz;

    let ok = true;
    for (const [t, an] of alteNorm) {
      const [a, b, c] = this.tris[t]!;
      const nn = this.dreieckNormale(a, b, c);
      if (nn[0] === 0 && nn[1] === 0 && nn[2] === 0) {
        ok = false;
        break;
      }
      if (an[0] * nn[0] + an[1] * nn[1] + an[2] * nn[2] < 0.2) {
        ok = false;
        break;
      }
    }

    // Zurücksetzen
    this.pos[u * 3] = uxAlt;
    this.pos[u * 3 + 1] = uyAlt;
    this.pos[u * 3 + 2] = uzAlt;
    this.pos[v * 3] = vxAlt;
    this.pos[v * 3 + 1] = vyAlt;
    this.pos[v * 3 + 2] = vzAlt;
    return ok;
  }

  // Verschmilzt v in u an Zielposition (tx, ty, tz)
  kanteKollabieren(u: number, v: number, tx: number, ty: number, tz: number): boolean {
    if (!this.kannKollabieren(u, v, tx, ty, tz)) return false;
    const adj = this.kanteDreiecke(u, v);
    for (const t of adj) this.dreieckEntfernen(t);

    this.pos[u * 3] = tx;
    this.pos[u * 3 + 1] = ty;
    this.pos[u * 3 + 2] = tz;

    for (const t of [...this.vTris[v]!]) {
      if (!this.aktivTri[t]) continue;
      const tri = this.tris[t]!;
      if (tri[0] === v) tri[0] = u;
      if (tri[1] === v) tri[1] = u;
      if (tri[2] === v) tri[2] = u;
      this.vTris[v]!.delete(t);
      this.vTris[u]!.add(t);
    }
    this.aktivVert[v] = false;
    return true;
  }

  // Dreht eine innere Kante (u, v) zwischen Dreiecken (u, v, a) und (v, u, b) auf (a, b),
  // wenn Valenz näher an 6 rückt und keine Kante (a, b) existiert oder ein scharfer Grat gebrochen würde.
  kanteDrehen(u: number, v: number): boolean {
    const adj = this.kanteDreiecke(u, v);
    if (adj.length !== 2) return false;
    const t0 = adj[0]!;
    const t1 = adj[1]!;
    const tri0 = this.tris[t0]!;
    const tri1 = this.tris[t1]!;

    const findeGegenueber = (tri: [number, number, number]): [number, boolean] => {
      if ((tri[0] === u && tri[1] === v) || (tri[1] === u && tri[2] === v) || (tri[2] === u && tri[0] === v)) {
        const opp = tri[0] !== u && tri[0] !== v ? tri[0] : tri[1] !== u && tri[1] !== v ? tri[1] : tri[2];
        return [opp, true]; // u -> v
      }
      const opp = tri[0] !== u && tri[0] !== v ? tri[0] : tri[1] !== u && tri[1] !== v ? tri[1] : tri[2];
      return [opp, false]; // v -> u
    };

    const [a, uv0] = findeGegenueber(tri0);
    const [b, uv1] = findeGegenueber(tri1);
    if (a === b || uv0 === uv1) return false;
    if (this.kanteDreiecke(a, b).length > 0) return false;

    // Scharfe Grate schützen (Diedralwinkel > 45° nicht drehen!)
    const n0 = this.dreieckNormale(tri0[0], tri0[1], tri0[2]);
    const n1 = this.dreieckNormale(tri1[0], tri1[1], tri1[2]);
    if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0.7) return false;

    // Valenz-Verbesserung prüfen (Zielvalenz = 6)
    const val = (x: number) => this.nachbarn(x).size;
    const vorher = Math.abs(val(u) - 6) + Math.abs(val(v) - 6) + Math.abs(val(a) - 6) + Math.abs(val(b) - 6);
    const nachher = Math.abs(val(u) - 1 - 6) + Math.abs(val(v) - 1 - 6) + Math.abs(val(a) + 1 - 6) + Math.abs(val(b) + 1 - 6);
    if (nachher >= vorher) return false;

    // Prüfe ob die zwei neuen Dreiecke konsistente Normalen behalten
    const nt0: [number, number, number] = uv0 ? [u, b, a] : [v, b, a];
    const nt1: [number, number, number] = uv0 ? [v, a, b] : [u, a, b];
    const nn0 = this.dreieckNormale(nt0[0], nt0[1], nt0[2]);
    const nn1 = this.dreieckNormale(nt1[0], nt1[1], nt1[2]);
    const avgNx = n0[0] + n1[0];
    const avgNy = n0[1] + n1[1];
    const avgNz = n0[2] + n1[2];
    if (nn0[0] * avgNx + nn0[1] * avgNy + nn0[2] * avgNz <= 0.1) return false;
    if (nn1[0] * avgNx + nn1[1] * avgNy + nn1[2] * avgNz <= 0.1) return false;

    this.dreieckEntfernen(t0);
    this.dreieckEntfernen(t1);
    this.dreieckHinzufuegen(nt0[0], nt0[1], nt0[2]);
    this.dreieckHinzufuegen(nt1[0], nt1[1], nt1[2]);
    return true;
  }

  alleKanten(): [number, number][] {
    const gesehen = new Set<string>();
    const kanten: [number, number][] = [];
    for (let t = 0; t < this.tris.length; t++) {
      if (!this.aktivTri[t]) continue;
      const [a, b, c] = this.tris[t]!;
      const paare: [number, number][] = [
        a < b ? [a, b] : [b, a],
        b < c ? [b, c] : [c, b],
        c < a ? [c, a] : [a, c],
      ];
      for (const [u, v] of paare) {
        const key = `${u}:${v}`;
        if (!gesehen.has(key)) {
          gesehen.add(key);
          kanten.push([u, v]);
        }
      }
    }
    return kanten;
  }

  alsNetzDaten(): NetzDaten {
    const altZuNeu = new Int32Array(this.aktivVert.length).fill(-1);
    const outPos: number[] = [];
    for (let v = 0; v < this.aktivVert.length; v++) {
      if (!this.aktivVert[v] || this.vTris[v]!.size === 0) continue;
      altZuNeu[v] = outPos.length / 3;
      outPos.push(this.pos[v * 3]!, this.pos[v * 3 + 1]!, this.pos[v * 3 + 2]!);
    }
    const outIdx: number[] = [];
    for (let t = 0; t < this.tris.length; t++) {
      if (!this.aktivTri[t]) continue;
      const [a, b, c] = this.tris[t]!;
      const na = altZuNeu[a]!;
      const nb = altZuNeu[b]!;
      const nc = altZuNeu[c]!;
      if (na >= 0 && nb >= 0 && nc >= 0 && na !== nb && nb !== nc && nc !== na) {
        outIdx.push(na, nb, nc);
      }
    }
    return aufbereiten(new Float32Array(outPos), new Uint32Array(outIdx)).netz;
  }
}

// 1. Gleichmäßiges Neuvernetzen (Isotropes Remeshing mit BVH-Rückprojektion)
export function neuVernetzen(eingang: NetzDaten, opt: RemeshOptionen): NetzDaten {
  const L = Math.max(0.4, opt.zielKantenLaengeMm);
  const maxL2 = ((4 / 3) * L) ** 2;
  const minL2 = ((4 / 5) * L) ** 2;
  const iterationen = Math.max(1, Math.min(8, Math.round(opt.iterationen ?? 4)));
  const maxDreiecke = opt.maxDreiecke ?? 120_000;
  const projizieren = opt.projizieren !== false;
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;

  const referenz = projizieren ? new SculptNetz(eingang.positionen, eingang.indizes, false) : null;
  const dyn = new DynamischesNetz(eingang);

  for (let it = 0; it < iterationen; it++) {
    // Schritt A: Lange Kanten (> 4/3 L) teilen
    const kantenSplit = dyn.alleKanten();
    let fCount = dyn.aktivesDreieckAnzahl();
    for (const [u, v] of kantenSplit) {
      if (fCount >= maxDreiecke) break;
      if (!dyn.aktivVert[u] || !dyn.aktivVert[v]) continue;
      if (dyn.abstand2(u, v) > maxL2) {
        if (dyn.kanteTeilen(u, v) >= 0) fCount += 2;
      }
    }

    // Schritt B: Kurze Kanten (< 4/5 L) kollabieren (Link-Bedingung bewahrt 2-Manifoldness)
    const kantenKoll = dyn.alleKanten();
    for (const [u, v] of kantenKoll) {
      if (!dyn.aktivVert[u] || !dyn.aktivVert[v]) continue;
      if (dyn.abstand2(u, v) < minL2) {
        const mx = 0.5 * (dyn.pos[u * 3]! + dyn.pos[v * 3]!);
        const my = 0.5 * (dyn.pos[u * 3 + 1]! + dyn.pos[v * 3 + 1]!);
        const mz = 0.5 * (dyn.pos[u * 3 + 2]! + dyn.pos[v * 3 + 2]!);
        dyn.kanteKollabieren(u, v, mx, my, mz);
      }
    }

    // Schritt C: Kanten drehen für gleichmäßige Valenz ≈ 6
    const kantenFlip = dyn.alleKanten();
    for (const [u, v] of kantenFlip) {
      if (!dyn.aktivVert[u] || !dyn.aktivVert[v]) continue;
      dyn.kanteDrehen(u, v);
    }

    // Schritt D: Tangentiale Laplace-Relaxation + BVH-Rückprojektion auf Originaloberfläche
    const altPos = dyn.pos.slice();
    for (let v = 0; v < dyn.aktivVert.length; v++) {
      if (!dyn.aktivVert[v] || dyn.vTris[v]!.size === 0 || dyn.istRandPunkt(v)) continue;
      const nbs = dyn.nachbarn(v);
      if (nbs.size === 0) continue;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const nb of nbs) {
        cx += altPos[nb * 3]!;
        cy += altPos[nb * 3 + 1]!;
        cz += altPos[nb * 3 + 2]!;
      }
      cx /= nbs.size;
      cy /= nbs.size;
      cz /= nbs.size;

      // Lokale Vertex-Normale
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (const t of dyn.vTris[v]!) {
        const [a, b, c] = dyn.tris[t]!;
        const tn = dyn.dreieckNormale(a, b, c);
        nx += tn[0];
        ny += tn[1];
        nz += tn[2];
      }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const ox = altPos[v * 3]!;
      const oy = altPos[v * 3 + 1]!;
      const oz = altPos[v * 3 + 2]!;
      const dx = cx - ox;
      const dy = cy - oy;
      const dz = cz - oz;
      // Normalen-Anteil abziehen → rein tangentiale Entspannung
      const dot = dx * nx + dy * ny + dz * nz;
      let px = ox + (dx - dot * nx) * 0.5;
      let py = oy + (dy - dot * ny) * 0.5;
      let pz = oz + (dz - dot * nz) * 0.5;

      if (referenz) {
        const hit = referenz.naechsterPunkt([px, py, pz]);
        if (hit) {
          px = hit.punkt[0];
          py = hit.punkt[1];
          pz = hit.punkt[2];
        }
      }
      dyn.pos[v * 3] = px;
      dyn.pos[v * 3 + 1] = py;
      dyn.pos[v * 3 + 2] = pz;
    }
  }

  const aus = dyn.alsNetzDaten();
  if (sym.x || sym.y || sym.z) {
    symmetriePositionenErzwingen(aus.positionen, sym, Math.max(0.05, L * 0.2));
  }
  return aus;
}

// ── 2. Vereinfachen (Quadric Error Metrics nach Garland & Heckbert) ──────────────────────────────────

// Symmetrische 4×4-Matrix gespeichert als 10 Zahlen: [a00, a01, a02, a03, a11, a12, a13, a22, a23, a33]
type Quadrik = Float64Array;

function quadrikNeu(): Quadrik {
  return new Float64Array(10);
}

function quadrikAddEbene(q: Quadrik, a: number, b: number, c: number, d: number): void {
  q[0]! += a * a;
  q[1]! += a * b;
  q[2]! += a * c;
  q[3]! += a * d;
  q[4]! += b * b;
  q[5]! += b * c;
  q[6]! += b * d;
  q[7]! += c * c;
  q[8]! += c * d;
  q[9]! += d * d;
}

function quadrikSumme(a: Quadrik, b: Quadrik): Quadrik {
  const s = new Float64Array(10);
  for (let i = 0; i < 10; i++) s[i] = a[i]! + b[i]!;
  return s;
}

function quadrikFehler(q: Quadrik, x: number, y: number, z: number): number {
  const e =
    q[0]! * x * x +
    2 * q[1]! * x * y +
    2 * q[2]! * x * z +
    2 * q[3]! * x +
    q[4]! * y * y +
    2 * q[5]! * y * z +
    2 * q[6]! * y +
    q[7]! * z * z +
    2 * q[8]! * z +
    q[9]!;
  return Math.max(0, e);
}

// Findet optimalen Kontraktionspunkt für (u, v) (entweder Lösung von Q_3x3 * p = -b oder bestes aus u, v, Mitte)
function besterKontraktionsPunkt(
  q: Quadrik,
  ux: number,
  uy: number,
  uz: number,
  vx: number,
  vy: number,
  vz: number,
): { x: number; y: number; z: number; fehler: number } {
  // 3×3 Determinante von Q_3x3
  const a00 = q[0]!;
  const a01 = q[1]!;
  const a02 = q[2]!;
  const a11 = q[4]!;
  const a12 = q[5]!;
  const a22 = q[7]!;
  const det =
    a00 * (a11 * a22 - a12 * a12) -
    a01 * (a01 * a22 - a12 * a02) +
    a02 * (a01 * a12 - a11 * a02);

  if (Math.abs(det) > 1e-10) {
    const b0 = -q[3]!;
    const b1 = -q[6]!;
    const b2 = -q[8]!;
    const x = (b0 * (a11 * a22 - a12 * a12) - a01 * (b1 * a22 - a12 * b2) + a02 * (b1 * a12 - a11 * b2)) / det;
    const y = (a00 * (b1 * a22 - a12 * b2) - b0 * (a01 * a22 - a12 * a02) + a02 * (a01 * b2 - b1 * a02)) / det;
    const z = (a00 * (a11 * b2 - b1 * a12) - a01 * (a01 * b2 - b1 * a02) + b0 * (a01 * a12 - a11 * a02)) / det;
    const mx = 0.5 * (ux + vx);
    const my = 0.5 * (uy + vy);
    const mz = 0.5 * (uz + vz);
    const edgeLen = Math.hypot(vx - ux, vy - uy, vz - uz);
    // Nur akzeptieren, wenn der optimale Punkt nicht unnatürlich weit abdriftet
    if (Number.isFinite(x + y + z) && Math.hypot(x - mx, y - my, z - mz) <= edgeLen * 1.5) {
      return { x, y, z, fehler: quadrikFehler(q, x, y, z) };
    }
  }

  // Rückfall: bestes aus u, v, Mittelpunkt
  const mx = 0.5 * (ux + vx);
  const my = 0.5 * (uy + vy);
  const mz = 0.5 * (uz + vz);
  const cands = [
    { x: mx, y: my, z: mz, fehler: quadrikFehler(q, mx, my, mz) },
    { x: ux, y: uy, z: uz, fehler: quadrikFehler(q, ux, uy, uz) },
    { x: vx, y: vy, z: vz, fehler: quadrikFehler(q, vx, vy, vz) },
  ];
  cands.sort((p, r) => p.fehler - r.fehler);
  return cands[0]!;
}

interface HeapEintrag {
  u: number;
  v: number;
  verU: number;
  verV: number;
  x: number;
  y: number;
  z: number;
  fehler: number;
}

class MinHeap {
  private readonly daten: HeapEintrag[] = [];

  get groesse(): number {
    return this.daten.length;
  }

  push(e: HeapEintrag): void {
    this.daten.push(e);
    let i = this.daten.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.daten[p]!.fehler <= this.daten[i]!.fehler) break;
      const tmp = this.daten[p]!;
      this.daten[p] = this.daten[i]!;
      this.daten[i] = tmp;
      i = p;
    }
  }

  pop(): HeapEintrag | undefined {
    if (this.daten.length === 0) return undefined;
    const top = this.daten[0]!;
    const last = this.daten.pop()!;
    if (this.daten.length > 0) {
      this.daten[0] = last;
      let i = 0;
      const n = this.daten.length;
      while (true) {
        let k = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && this.daten[l]!.fehler < this.daten[k]!.fehler) k = l;
        if (r < n && this.daten[r]!.fehler < this.daten[k]!.fehler) k = r;
        if (k === i) break;
        const tmp = this.daten[i]!;
        this.daten[i] = this.daten[k]!;
        this.daten[k] = tmp;
        i = k;
      }
    }
    return top;
  }
}

export function vereinfachen(eingang: NetzDaten, opt: VereinfachenOptionen = {}): NetzDaten {
  const startTris = Math.floor(eingang.indizes.length / 3);
  const ziel = Math.max(
    4,
    opt.zielDreiecke !== undefined
      ? Math.round(opt.zielDreiecke)
      : Math.round(startTris * Math.max(0.05, Math.min(0.95, opt.faktor ?? 0.5))),
  );
  if (ziel >= startTris) {
    return { positionen: new Float32Array(eingang.positionen), indizes: new Uint32Array(eingang.indizes) };
  }

  const dyn = new DynamischesNetz(eingang);
  const vCount = dyn.aktivVert.length;
  const quadriks: Quadrik[] = Array.from({ length: vCount }, () => quadrikNeu());

  // Pro Dreieck Ebenen-Quadrik auf alle 3 Eckpunkte addieren
  for (let t = 0; t < dyn.tris.length; t++) {
    const [a, b, c] = dyn.tris[t]!;
    const [nx, ny, nz] = dyn.dreieckNormale(a, b, c);
    if (nx === 0 && ny === 0 && nz === 0) continue;
    const d = -(nx * dyn.pos[a * 3]! + ny * dyn.pos[a * 3 + 1]! + nz * dyn.pos[a * 3 + 2]!);
    quadrikAddEbene(quadriks[a]!, nx, ny, nz, d);
    quadrikAddEbene(quadriks[b]!, nx, ny, nz, d);
    quadrikAddEbene(quadriks[c]!, nx, ny, nz, d);
  }

  const heap = new MinHeap();
  const vVersion = new Uint32Array(vCount);
  const kanteInHeap = (u: number, v: number) => {
    const q = quadrikSumme(quadriks[u]!, quadriks[v]!);
    const p = besterKontraktionsPunkt(
      q,
      dyn.pos[u * 3]!,
      dyn.pos[u * 3 + 1]!,
      dyn.pos[u * 3 + 2]!,
      dyn.pos[v * 3]!,
      dyn.pos[v * 3 + 1]!,
      dyn.pos[v * 3 + 2]!,
    );
    heap.push({ u, v, verU: vVersion[u]!, verV: vVersion[v]!, x: p.x, y: p.y, z: p.z, fehler: p.fehler });
  };

  for (const [u, v] of dyn.alleKanten()) kanteInHeap(u, v);

  let aktuellTris = startTris;
  while (aktuellTris > ziel && heap.groesse > 0) {
    const e = heap.pop()!;
    if (!dyn.aktivVert[e.u] || !dyn.aktivVert[e.v]) continue;
    if (e.verU !== vVersion[e.u]! || e.verV !== vVersion[e.v]!) continue;
    if (dyn.kanteKollabieren(e.u, e.v, e.x, e.y, e.z)) {
      aktuellTris -= 2;
      vVersion[e.u]!++;
      quadriks[e.u] = quadrikSumme(quadriks[e.u]!, quadriks[e.v]!);
      for (const nb of dyn.nachbarn(e.u)) {
        if (dyn.aktivVert[nb]) kanteInHeap(e.u, nb);
      }
    }
  }

  const aus = dyn.alsNetzDaten();
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  if (sym.x || sym.y || sym.z) {
    symmetriePositionenErzwingen(aus.positionen, sym, 0.05);
  }
  return aus;
}

// ── 3. Lokale Boolesch-Nahtglättung (entfernt Splitterdreiecke an Schnittnähten, 100 % wasserdicht) ──

export interface NahtOptionen {
  breiteMm?: number; // Breite des Nahtbands um Splitterdreiecke (Standard 3.5 mm)
  iterationen?: number; // Entspannungs-Durchläufe (Standard 3)
  symmetrie?: SymmetrieAchsen;
}

export function nahtAufbereiten(eingang: NetzDaten, opt: NahtOptionen = {}): NetzDaten {
  const breiteMm = Math.max(0.5, opt.breiteMm ?? 3.5);
  const iterationen = Math.max(1, Math.min(8, Math.round(opt.iterationen ?? 3)));
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;

  const dyn = new DynamischesNetz(eingang);
  const nahtPunkte = new Set<number>();
  let kantenSumme = 0;
  let kantenZaehler = 0;

  // 1. Splitterdreiecke (typisch an manifold-3d-Boolesch-Schnittkanten) erkennen
  for (let t = 0; t < dyn.tris.length; t++) {
    if (!dyn.aktivTri[t]) continue;
    const [a, b, c] = dyn.tris[t]!;
    const lab = Math.sqrt(dyn.abstand2(a, b));
    const lbc = Math.sqrt(dyn.abstand2(b, c));
    const lca = Math.sqrt(dyn.abstand2(c, a));
    const maxL = Math.max(lab, lbc, lca);
    const minL = Math.min(lab, lbc, lca);
    kantenSumme += lab + lbc + lca;
    kantenZaehler += 3;
    if (maxL < 1e-6) continue;

    // 2 * Dreiecksfläche = |AB × AC|
    const abx = dyn.pos[b * 3]! - dyn.pos[a * 3]!;
    const aby = dyn.pos[b * 3 + 1]! - dyn.pos[a * 3 + 1]!;
    const abz = dyn.pos[b * 3 + 2]! - dyn.pos[a * 3 + 2]!;
    const acx = dyn.pos[c * 3]! - dyn.pos[a * 3]!;
    const acy = dyn.pos[c * 3 + 1]! - dyn.pos[a * 3 + 1]!;
    const acz = dyn.pos[c * 3 + 2]! - dyn.pos[a * 3 + 2]!;
    const doppeltFlaeche = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
    const qualitaet = doppeltFlaeche / (maxL * maxL);

    if (minL / maxL < 0.22 || qualitaet < 0.08) {
      nahtPunkte.add(a);
      nahtPunkte.add(b);
      nahtPunkte.add(c);
    }
  }

  if (nahtPunkte.size === 0) {
    return { positionen: new Float32Array(eingang.positionen), indizes: new Uint32Array(eingang.indizes) };
  }

  // Band um 2 Nachbarringe im Bereich `breiteMm` erweitern, damit Übergänge geschmeidig sind
  const mittlereKante = kantenZaehler > 0 ? kantenSumme / kantenZaehler : breiteMm;
  const band = new Set<number>(nahtPunkte);
  const b2 = breiteMm * breiteMm;
  const ring1: number[] = [];
  for (const v of nahtPunkte) {
    for (const nb of dyn.nachbarn(v)) {
      if (!band.has(nb) && dyn.abstand2(v, nb) <= b2) {
        band.add(nb);
        ring1.push(nb);
      }
    }
  }
  for (const v of ring1) {
    for (const nb of dyn.nachbarn(v)) {
      if (!band.has(nb) && dyn.abstand2(v, nb) <= b2) band.add(nb);
    }
  }

  const referenz = new SculptNetz(eingang.positionen, eingang.indizes, false);
  const kurz2 = Math.pow(Math.min(breiteMm * 0.36, mittlereKante * 0.36), 2);
  const lang2 = Math.pow(Math.max(breiteMm * 1.4, mittlereKante * 1.8), 2);

  const gratNachbarnBauen = (): Map<number, Set<number>> => {
    const gMap = new Map<number, Set<number>>();
    for (const [u, v] of dyn.alleKanten()) {
      if (!band.has(u) && !band.has(v)) continue;
      const adj = dyn.kanteDreiecke(u, v);
      if (adj.length !== 2) continue;
      const [a0, b0, c0] = dyn.tris[adj[0]!]!;
      const [a1, b1, c1] = dyn.tris[adj[1]!]!;
      const n0 = dyn.dreieckNormale(a0, b0, c0);
      const n1 = dyn.dreieckNormale(a1, b1, c1);
      if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0.72) {
        let su = gMap.get(u);
        if (!su) { su = new Set<number>(); gMap.set(u, su); }
        su.add(v);
        let sv = gMap.get(v);
        if (!sv) { sv = new Set<number>(); gMap.set(v, sv); }
        sv.add(u);
      }
    }
    return gMap;
  };

  for (let it = 0; it < iterationen; it++) {
    // a) Zu lange Kanten an Splitterdreiecken teilen
    for (const [u, v] of dyn.alleKanten()) {
      if (!band.has(u) || !band.has(v)) continue;
      if (dyn.abstand2(u, v) > lang2) {
        const m = dyn.kanteTeilen(u, v);
        if (m >= 0) band.add(m);
      }
    }
    // b) Winzige Splitter-Kanten kollabieren (Gratkanten bleiben exakt auf der Schnittkurve!)
    let gratNachbarn = gratNachbarnBauen();
    for (const [u, v] of dyn.alleKanten()) {
      if (!band.has(u) || !band.has(v)) continue;
      if (!dyn.aktivVert[u] || !dyn.aktivVert[v]) continue;
      if (dyn.abstand2(u, v) < kurz2) {
        const uGrat = (gratNachbarn.get(u)?.size ?? 0) >= 1;
        const vGrat = (gratNachbarn.get(v)?.size ?? 0) >= 1;
        if (uGrat && !vGrat) {
          dyn.kanteKollabieren(u, v, dyn.pos[u * 3]!, dyn.pos[u * 3 + 1]!, dyn.pos[u * 3 + 2]!);
        } else if (vGrat && !uGrat) {
          dyn.kanteKollabieren(v, u, dyn.pos[v * 3]!, dyn.pos[v * 3 + 1]!, dyn.pos[v * 3 + 2]!);
        } else {
          const mx = 0.5 * (dyn.pos[u * 3]! + dyn.pos[v * 3]!);
          const my = 0.5 * (dyn.pos[u * 3 + 1]! + dyn.pos[v * 3 + 1]!);
          const mz = 0.5 * (dyn.pos[u * 3 + 2]! + dyn.pos[v * 3 + 2]!);
          dyn.kanteKollabieren(u, v, mx, my, mz);
        }
      }
    }
    // c) Kanten-Flips zur Valenz-Verbesserung im Nahtband (Gratkanten selbst nie flippen!)
    gratNachbarn = gratNachbarnBauen();
    for (const [u, v] of dyn.alleKanten()) {
      if (!band.has(u) || !band.has(v)) continue;
      if (!dyn.aktivVert[u] || !dyn.aktivVert[v]) continue;
      if (gratNachbarn.get(u)?.has(v)) continue;
      dyn.kanteDrehen(u, v);
    }
    // d) Entspannung im Nahtband: 1D-Kurvenglättung auf Schnittgraten + 2D-tangential daneben
    gratNachbarn = gratNachbarnBauen();
    const altPos = dyn.pos.slice();
    for (const v of band) {
      if (!dyn.aktivVert[v] || dyn.istRandPunkt(v)) continue;
      const nbs = dyn.nachbarn(v);
      if (nbs.size === 0) continue;

      const tris = [...dyn.vTris[v]!].filter((t) => dyn.aktivTri[t]);
      const gNbs = gratNachbarn.get(v);
      const gAnzahl = gNbs?.size ?? 0;
      if (gAnzahl >= 3) continue; // Echte Ecke/Spitze mit >= 3 Graten fest verankern

      const ox = altPos[v * 3]!;
      const oy = altPos[v * 3 + 1]!;
      const oz = altPos[v * 3 + 2]!;
      let px = ox;
      let py = oy;
      let pz = oz;

      if (gAnzahl === 2) {
        // Regulärer Punkt auf der Boolesch-Schnittkurve: 1D-Entspannung entlang der beiden Gratnachbarn
        const [g1, g2] = [...gNbs!];
        const mx = 0.5 * (altPos[g1! * 3]! + altPos[g2! * 3]!);
        const my = 0.5 * (altPos[g1! * 3 + 1]! + altPos[g2! * 3 + 1]!);
        const mz = 0.5 * (altPos[g1! * 3 + 2]! + altPos[g2! * 3 + 2]!);
        px = ox + (mx - ox) * 0.38;
        py = oy + (my - oy) * 0.38;
        pz = oz + (mz - oz) * 0.38;
        if (sym.x && sym.mittenClipping !== false && Math.abs(ox) < 1e-4) px = 0;

        // Normalen-Umklapp-Schutz für alle angrenzenden Dreiecke
        const alteNormen = tris.map((t) => {
          const [a, b, c] = dyn.tris[t]!;
          return dyn.dreieckNormale(a, b, c);
        });
        dyn.pos[v * 3] = px;
        dyn.pos[v * 3 + 1] = py;
        dyn.pos[v * 3 + 2] = pz;
        let ok = true;
        for (let k = 0; k < tris.length; k++) {
          const [a, b, c] = dyn.tris[tris[k]!]!;
          const neuN = dyn.dreieckNormale(a, b, c);
          const altN = alteNormen[k]!;
          if (altN[0] * neuN[0] + altN[1] * neuN[1] + altN[2] * neuN[2] <= 0.2) {
            ok = false;
            break;
          }
        }
        if (!ok) {
          dyn.pos[v * 3] = ox;
          dyn.pos[v * 3 + 1] = oy;
          dyn.pos[v * 3 + 2] = oz;
        }
        continue;
      }

      if (gAnzahl === 1) continue; // Offenes Grat-Ende stabil halten

      let cx = 0, cy = 0, cz = 0;
      for (const nb of nbs) {
        cx += altPos[nb * 3]!;
        cy += altPos[nb * 3 + 1]!;
        cz += altPos[nb * 3 + 2]!;
      }
      cx /= nbs.size;
      cy /= nbs.size;
      cz /= nbs.size;

      let nx = 0, ny = 0, nz = 0;
      for (const t of tris) {
        const [a, b, c] = dyn.tris[t]!;
        const tn = dyn.dreieckNormale(a, b, c);
        nx += tn[0];
        ny += tn[1];
        nz += tn[2];
      }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const dx = cx - ox;
      const dy = cy - oy;
      const dz = cz - oz;
      const dot = dx * nx + dy * ny + dz * nz;
      px = ox + (dx - dot * nx) * 0.45;
      py = oy + (dy - dot * ny) * 0.45;
      pz = oz + (dz - dot * nz) * 0.45;

      const hit = referenz.naechsterPunkt([px, py, pz]);
      if (hit) {
        px = hit.punkt[0];
        py = hit.punkt[1];
        pz = hit.punkt[2];
      }
      dyn.pos[v * 3] = px;
      dyn.pos[v * 3 + 1] = py;
      dyn.pos[v * 3 + 2] = pz;
    }
  }

  const aus = dyn.alsNetzDaten();
  if (sym.x || sym.y || sym.z) {
    symmetriePositionenErzwingen(aus.positionen, sym, 0.05);
  }
  return aus;
}
