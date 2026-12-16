// Dichtes Sculpt-Netz mit dynamischem three-mesh-bvh-Baum und CSR-Nachbarschaft.
// Ziel: Kugel-Abfragen + lokales Nachbarschafts-Update der Normalen & BVH-Knoten in < 16 ms bei 50.000+ Dreiecken.

import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { Vec3 } from "../kern2/protokoll.ts";
import type { NetzDaten } from "../szene/szene.ts";

export interface KugelTreffer {
  readonly punkte: Int32Array;
  readonly anzahl: number;
  readonly beruehrteKnoten: Set<number>;
}

export interface OberflaechenTreffer {
  readonly punkt: Vec3;
  readonly normale: Vec3;
  readonly dreieckIndex: number;
  readonly abstand: number;
}

export class SculptNetz {
  readonly positionen: Float32Array;
  readonly indizes: Uint32Array;
  readonly normalen: Float32Array;
  readonly geometrie: THREE.BufferGeometry;
  readonly bvh: MeshBVH;
  // CSR: Punkt -> angrenzende Dreiecke
  readonly punktDreieckeStart: Uint32Array;
  readonly punktDreiecke: Uint32Array;
  // CSR: Punkt -> angrenzende 1-Ring-Nachbarpunkte (dedupliziert)
  readonly punktNachbarnStart: Uint32Array;
  readonly punktNachbarn: Uint32Array;
  // Wiederverwendbare Stempel-Arrays (vermeiden GC-Allokationen pro Pinsel-Tupfer!)
  private readonly besuchtStempel: Uint32Array;
  private stempelZaehler = 1;
  private trefferPuffer: Int32Array;
  private readonly boxTmp = new THREE.Box3();
  private readonly vecTmp = new THREE.Vector3();
  private readonly zielTmp = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

  constructor(positionen: Float32Array, indizes: Uint32Array, kopieren = false) {
    this.positionen = kopieren ? new Float32Array(positionen) : positionen;
    this.indizes = kopieren ? new Uint32Array(indizes) : indizes;
    const punktAnzahl = Math.floor(this.positionen.length / 3);
    const dreieckAnzahl = Math.floor(this.indizes.length / 3);

    this.normalen = new Float32Array(punktAnzahl * 3);
    this.besuchtStempel = new Uint32Array(punktAnzahl);
    this.trefferPuffer = new Int32Array(Math.min(Math.max(256, punktAnzahl), 8192));

    // CSR Punkt -> Dreiecke aufbauen (O(F))
    const grad = new Uint32Array(punktAnzahl);
    for (let i = 0; i < dreieckAnzahl * 3; i++) {
      const v = this.indizes[i]!;
      if (v < punktAnzahl) grad[v]++;
    }
    this.punktDreieckeStart = new Uint32Array(punktAnzahl + 1);
    for (let i = 0; i < punktAnzahl; i++) {
      this.punktDreieckeStart[i + 1] = this.punktDreieckeStart[i]! + grad[i]!;
    }
    this.punktDreiecke = new Uint32Array(this.punktDreieckeStart[punktAnzahl]!);
    const fuell = new Uint32Array(this.punktDreieckeStart);
    for (let t = 0; t < dreieckAnzahl; t++) {
      const b = t * 3;
      const a = this.indizes[b]!;
      const c = this.indizes[b + 1]!;
      const d = this.indizes[b + 2]!;
      if (a < punktAnzahl) {
        const idxA = fuell[a]!;
        fuell[a] = idxA + 1;
        this.punktDreiecke[idxA] = t;
      }
      if (c < punktAnzahl) {
        const idxC = fuell[c]!;
        fuell[c] = idxC + 1;
        this.punktDreiecke[idxC] = t;
      }
      if (d < punktAnzahl) {
        const idxD = fuell[d]!;
        fuell[d] = idxD + 1;
        this.punktDreiecke[idxD] = t;
      }
    }

    // CSR Punkt -> eindeutige 1-Ring-Nachbarn aufbauen
    const nachbarListen: number[][] = Array.from({ length: punktAnzahl }, () => []);
    for (let v = 0; v < punktAnzahl; v++) {
      const s = this.punktDreieckeStart[v]!;
      const e = this.punktDreieckeStart[v + 1]!;
      const liste = nachbarListen[v]!;
      for (let i = s; i < e; i++) {
        const t = this.punktDreiecke[i]! * 3;
        for (let k = 0; k < 3; k++) {
          const nb = this.indizes[t + k]!;
          if (nb !== v && !liste.includes(nb)) liste.push(nb);
        }
      }
    }
    this.punktNachbarnStart = new Uint32Array(punktAnzahl + 1);
    for (let v = 0; v < punktAnzahl; v++) {
      this.punktNachbarnStart[v + 1] = this.punktNachbarnStart[v]! + nachbarListen[v]!.length;
    }
    this.punktNachbarn = new Uint32Array(this.punktNachbarnStart[punktAnzahl]!);
    let p = 0;
    for (let v = 0; v < punktAnzahl; v++) {
      for (const nb of nachbarListen[v]!) this.punktNachbarn[p++] = nb;
    }

    this.alleNormalenBerechnen();

    // BufferGeometry & dynamischer MeshBVH (indirect: true verändert das original `indizes`-Array NICHT!)
    this.geometrie = new THREE.BufferGeometry();
    this.geometrie.setAttribute("position", new THREE.BufferAttribute(this.positionen, 3));
    this.geometrie.setAttribute("normal", new THREE.BufferAttribute(this.normalen, 3));
    this.geometrie.setIndex(new THREE.BufferAttribute(this.indizes, 1));
    this.bvh = new MeshBVH(this.geometrie, { indirect: true });
  }

  get punktAnzahl(): number {
    return Math.floor(this.positionen.length / 3);
  }

  get dreieckAnzahl(): number {
    return Math.floor(this.indizes.length / 3);
  }

  private naechsterStempel(): number {
    if (this.stempelZaehler >= 0xfffffffe) {
      this.besuchtStempel.fill(0);
      this.stempelZaehler = 1;
    }
    return this.stempelZaehler++;
  }

  // Berechnet alle Vertex-Normalen flächengewichtet (Initialisierung)
  alleNormalenBerechnen(): void {
    const pos = this.positionen;
    const idx = this.indizes;
    const norm = this.normalen;
    norm.fill(0);
    const f = this.dreieckAnzahl;
    for (let t = 0; t < f; t++) {
      const b = t * 3;
      const ia = idx[b]! * 3;
      const ib = idx[b + 1]! * 3;
      const ic = idx[b + 2]! * 3;
      const abx = pos[ib]! - pos[ia]!;
      const aby = pos[ib + 1]! - pos[ia + 1]!;
      const abz = pos[ib + 2]! - pos[ia + 2]!;
      const acx = pos[ic]! - pos[ia]!;
      const acy = pos[ic + 1]! - pos[ia + 1]!;
      const acz = pos[ic + 2]! - pos[ia + 2]!;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      norm[ia]! += nx;
      norm[ia + 1]! += ny;
      norm[ia + 2]! += nz;
      norm[ib]! += nx;
      norm[ib + 1]! += ny;
      norm[ib + 2]! += nz;
      norm[ic]! += nx;
      norm[ic + 1]! += ny;
      norm[ic + 2]! += nz;
    }
    const vCount = this.punktAnzahl;
    for (let v = 0; v < vCount; v++) {
      const o = v * 3;
      const len = Math.hypot(norm[o]!, norm[o + 1]!, norm[o + 2]!);
      if (len > 1e-12) {
        const inv = 1 / len;
        norm[o]! *= inv;
        norm[o + 1]! *= inv;
        norm[o + 2]! *= inv;
      } else {
        norm[o] = 0;
        norm[o + 1] = 0;
        norm[o + 2] = 1;
      }
    }
  }

  // Schnelle Kugel-Abfrage über den BVH-Baum: liefert alle Vertex-Indizes im Abstand <= radius sowie berührte BVH-Knoten.
  kugelAbfrage(mitte: Vec3, radius: number): KugelTreffer {
    const cx = mitte[0];
    const cy = mitte[1];
    const cz = mitte[2];
    const r2 = radius * radius;
    const pos = this.positionen;
    const idx = this.indizes;
    const stempel = this.naechsterStempel();
    const besucht = this.besuchtStempel;
    const beruehrteKnoten = new Set<number>();
    let anzahl = 0;

    this.boxTmp.min.set(cx - radius, cy - radius, cz - radius);
    this.boxTmp.max.set(cx + radius, cy + radius, cz + radius);

    this.bvh.shapecast({
      intersectsBounds: (box, isLeaf, _score, _depth, nodeIndex) => {
        if (!box.intersectsBox(this.boxTmp)) return 0; // NOT_INTERSECTED
        if (isLeaf) beruehrteKnoten.add(nodeIndex);
        return 1; // INTERSECTED
      },
      intersectsTriangle: (_tri, triIndex) => {
        const b = triIndex * 3;
        for (let k = 0; k < 3; k++) {
          const v = idx[b + k]!;
          if (besucht[v] === stempel) continue;
          const o = v * 3;
          const dx = pos[o]! - cx;
          const dy = pos[o + 1]! - cy;
          const dz = pos[o + 2]! - cz;
          if (dx * dx + dy * dy + dz * dz <= r2) {
            besucht[v] = stempel;
            if (anzahl >= this.trefferPuffer.length) {
              const neu = new Int32Array(this.trefferPuffer.length * 2);
              neu.set(this.trefferPuffer);
              this.trefferPuffer = neu;
            }
            this.trefferPuffer[anzahl++] = v;
          }
        }
        return false;
      },
    });

    return { punkte: this.trefferPuffer, anzahl, beruehrteKnoten };
  }

  // Findet den nächstgelegenen Oberflächenpunkt + Flächennormale per BVH (für Pinsel-Projektion & 3D-Pinselring).
  naechsterPunkt(p: Vec3, maxAbstand = Infinity): OberflaechenTreffer | null {
    this.vecTmp.set(p[0], p[1], p[2]);
    const hit = this.bvh.closestPointToPoint(this.vecTmp, this.zielTmp, 0, maxAbstand);
    if (!hit) return null;
    const fi = hit.faceIndex;
    const b = fi * 3;
    const ia = this.indizes[b]! * 3;
    const ib = this.indizes[b + 1]! * 3;
    const ic = this.indizes[b + 2]! * 3;
    const pos = this.positionen;
    const abx = pos[ib]! - pos[ia]!;
    const aby = pos[ib + 1]! - pos[ia + 1]!;
    const abz = pos[ib + 2]! - pos[ia + 2]!;
    const acx = pos[ic]! - pos[ia]!;
    const acy = pos[ic + 1]! - pos[ia + 1]!;
    const acz = pos[ic + 2]! - pos[ia + 2]!;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    const normale: Vec3 = len > 1e-12 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
    return {
      punkt: [hit.point.x, hit.point.y, hit.point.z],
      normale,
      dreieckIndex: fi,
      abstand: hit.distance,
    };
  }

  // Aktualisiert NUR die Normalen der geänderten Punkte + deren 1-Ring-Nachbarn sowie die betroffenen BVH-Knoten.
  lokalAktualisieren(geaendertePunkte: ArrayLike<number>, anzahl: number, beruehrteKnoten?: Set<number>): void {
    const pos = this.positionen;
    const idx = this.indizes;
    const norm = this.normalen;
    const stempel = this.naechsterStempel();
    const besucht = this.besuchtStempel;

    // Sammle geänderte Punkte + 1-Ring-Nachbarn (deren anliegende Dreiecke haben neue Normalen!)
    const zuAktualisieren: number[] = [];
    for (let i = 0; i < anzahl; i++) {
      const v = geaendertePunkte[i]!;
      if (besucht[v] !== stempel) {
        besucht[v] = stempel;
        zuAktualisieren.push(v);
      }
      const ns = this.punktNachbarnStart[v]!;
      const ne = this.punktNachbarnStart[v + 1]!;
      for (let j = ns; j < ne; j++) {
        const nb = this.punktNachbarn[j]!;
        if (besucht[nb] !== stempel) {
          besucht[nb] = stempel;
          zuAktualisieren.push(nb);
        }
      }
    }

    for (let i = 0; i < zuAktualisieren.length; i++) {
      const v = zuAktualisieren[i]!;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      const ts = this.punktDreieckeStart[v]!;
      const te = this.punktDreieckeStart[v + 1]!;
      for (let j = ts; j < te; j++) {
        const b = this.punktDreiecke[j]! * 3;
        const ia = idx[b]! * 3;
        const ib = idx[b + 1]! * 3;
        const ic = idx[b + 2]! * 3;
        const abx = pos[ib]! - pos[ia]!;
        const aby = pos[ib + 1]! - pos[ia + 1]!;
        const abz = pos[ib + 2]! - pos[ia + 2]!;
        const acx = pos[ic]! - pos[ia]!;
        const acy = pos[ic + 1]! - pos[ia + 1]!;
        const acz = pos[ic + 2]! - pos[ia + 2]!;
        nx += aby * acz - abz * acy;
        ny += abz * acx - abx * acz;
        nz += abx * acy - aby * acx;
      }
      const o = v * 3;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        const inv = 1 / len;
        norm[o] = nx * inv;
        norm[o + 1] = ny * inv;
        norm[o + 2] = nz * inv;
      } else {
        norm[o] = 0;
        norm[o + 1] = 0;
        norm[o + 2] = 1;
      }
    }

    if (beruehrteKnoten && beruehrteKnoten.size > 0) {
      this.bvh.refit(beruehrteKnoten);
    } else {
      this.bvh.refit();
    }
  }

  // Erzeugt ein unveränderliches Szenen-NetzDaten (teilt das unveränderte indizes-Array Zero-Copy!).
  alsNetzDaten(): NetzDaten {
    return {
      positionen: new Float32Array(this.positionen),
      indizes: this.indizes,
    };
  }
}

// WeakMap-Cache für unveränderliche Szenen-Netze (z. B. Hover-Raycasts für 3D-Pinselring)
const sculptCache = new WeakMap<NetzDaten, SculptNetz>();

export function sculptNetzLesend(netz: NetzDaten): SculptNetz {
  let s = sculptCache.get(netz);
  if (!s) {
    s = new SculptNetz(netz.positionen, netz.indizes, false);
    sculptCache.set(netz, s);
  }
  return s;
}

// Erzeugt eine bearbeitbare Arbeitskopie (positionen geklont, indizes geteilt).
export function sculptNetzBearbeitbar(netz: NetzDaten): SculptNetz {
  return new SculptNetz(new Float32Array(netz.positionen), netz.indizes, false);
}
