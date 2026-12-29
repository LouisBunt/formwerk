// 3D-Viewport-Feedback für den Freiform-Modus (reines three.js, Farben ausschließlich aus AnsichtFarben-Tokens):
// - Käfig-Modus: Kontrollkäfig-Linien über der glatten SubD-Oberfläche, scharfe Crease-Kanten in Akzentfarbe,
//   hervorgehobene Auswahl/Hover-Griffe und 3D-Einflusskreis beim Weichen Zug.
// - Gummi-Gitter-Modus: 3D-FFD-Gitterlinien + klar greifbare Kontrollpunkte (Auswahl, Hover & X-Spiegelung).
// - Pinsel-Modus: 3D-Pinselring an der Oberflächennormale inkl. gespiegeltem Geister-Ring bei X-Symmetrie.

import * as THREE from "three";
import type { Matrix4, Vec3 } from "../../kern2/protokoll.ts";
import { gitterKanten, gitterKoordinaten, gitterIndex } from "../../freiform/gitter.ts";
import { kantenSchaerfeMap, topologieBauen } from "../../freiform/kaefig.ts";
import { kantenSchluessel, type KontrollKaefig, type VerformungsGitter } from "../../freiform/typen.ts";
import type { AnsichtFarben } from "./farben.ts";

export interface FreiformOverlayDaten {
  matrix: Matrix4;
  kaefig?: KontrollKaefig;
  kaefigAuswahl?: { art: "punkt" | "kante" | "flaeche"; elemente: readonly number[] };
  gitter?: VerformungsGitter;
  hoverPunkt?: number | null;
  symmetrieX?: boolean;
  weicherZug?: { zentrum: Vec3; radius: number };
  pinselRing?: { punkt: Vec3; normale: Vec3; radius: number; symmetrieX: boolean };
}

function kreisPunkte(mitte: Vec3, normale: Vec3, radius: number, segmente = 48): Float32Array {
  const nLen = Math.hypot(normale[0], normale[1], normale[2]) || 1;
  const nx = normale[0] / nLen;
  const ny = normale[1] / nLen;
  const nz = normale[2] / nLen;

  const ref: Vec3 = Math.abs(nz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let ux = ny * ref[2] - nz * ref[1];
  let uy = nz * ref[0] - nx * ref[2];
  let uz = nx * ref[1] - ny * ref[0];
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  const lift = Math.max(0.08, radius * 0.01);
  const cx = mitte[0] + nx * lift;
  const cy = mitte[1] + ny * lift;
  const cz = mitte[2] + nz * lift;

  const out = new Float32Array(segmente * 3);
  for (let i = 0; i < segmente; i++) {
    const a = (2 * Math.PI * i) / segmente;
    const ca = Math.cos(a) * radius;
    const sa = Math.sin(a) * radius;
    out[i * 3] = cx + ux * ca + vx * sa;
    out[i * 3 + 1] = cy + uy * ca + vy * sa;
    out[i * 3 + 2] = cz + uz * ca + vz * sa;
  }
  return out;
}

export class FreiformOverlay {
  readonly gruppe = new THREE.Group();

  constructor() {
    this.gruppe.name = "freiform-overlay";
    this.gruppe.renderOrder = 20;
  }

  leeren(): void {
    while (this.gruppe.children.length > 0) {
      const child = this.gruppe.children.pop()!;
      if (
        child instanceof THREE.Line ||
        child instanceof THREE.LineSegments ||
        child instanceof THREE.LineLoop ||
        child instanceof THREE.Points
      ) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  }

  private punkteHinzufuegen(coords: number[], farbe: number, groesse: number, oben = true, deckkraft = 0.95): void {
    if (coords.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(coords, 3));
    const mat = new THREE.PointsMaterial({
      color: farbe,
      size: groesse,
      sizeAttenuation: false,
      transparent: deckkraft < 1,
      opacity: deckkraft,
      depthTest: !oben,
    });
    const pts = new THREE.Points(g, mat);
    pts.renderOrder = oben ? 25 : 21;
    this.gruppe.add(pts);
  }

  aktualisieren(daten: FreiformOverlayDaten | null, farben: AnsichtFarben): void {
    this.leeren();
    if (!daten) {
      this.gruppe.visible = false;
      return;
    }
    this.gruppe.visible = true;
    const m = new THREE.Matrix4().fromArray(daten.matrix);
    this.gruppe.matrixAutoUpdate = false;
    this.gruppe.matrix.copy(m);

    // 1. Kontrollkäfig-Linien & Griffe
    if (daten.kaefig) {
      const k = daten.kaefig;
      const topo = topologieBauen(k);
      const schaerfe = kantenSchaerfeMap(k);
      const normalPos: number[] = [];
      const scharfPos: number[] = [];

      for (const [u, v] of topo.kanten) {
        const ziel = (schaerfe.get(kantenSchluessel(u, v)) ?? 0) > 0 ? scharfPos : normalPos;
        ziel.push(
          k.positionen[u * 3]!, k.positionen[u * 3 + 1]!, k.positionen[u * 3 + 2]!,
          k.positionen[v * 3]!, k.positionen[v * 3 + 1]!, k.positionen[v * 3 + 2]!,
        );
      }

      if (normalPos.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(normalPos, 3));
        const mat = new THREE.LineBasicMaterial({ color: farben.kante, transparent: true, opacity: 0.45, depthTest: true });
        this.gruppe.add(new THREE.LineSegments(g, mat));
      }

      if (scharfPos.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(scharfPos, 3));
        const mat = new THREE.LineBasicMaterial({ color: farben.auswahl, transparent: true, opacity: 0.95, depthTest: false });
        this.gruppe.add(new THREE.LineSegments(g, mat));
      }

      // Käfig-Kontrollpunkte + hervorgehobene Auswahl/Hover
      const wahlPunkte = new Set<number>();
      if (daten.kaefigAuswahl) {
        if (daten.kaefigAuswahl.art === "punkt") {
          for (const vi of daten.kaefigAuswahl.elemente) wahlPunkte.add(vi);
        } else if (daten.kaefigAuswahl.art === "kante") {
          for (const ei of daten.kaefigAuswahl.elemente) {
            const kante = topo.kanten[ei];
            if (kante) {
              wahlPunkte.add(kante[0]);
              wahlPunkte.add(kante[1]);
            }
          }
        } else if (daten.kaefigAuswahl.art === "flaeche") {
          for (const fi of daten.kaefigAuswahl.elemente) {
            for (const vi of k.flaechen[fi] ?? []) wahlPunkte.add(vi);
          }
        }
      }
      const normP: number[] = [];
      const aktivP: number[] = [];
      const hoverP: number[] = [];
      const vAnzahl = Math.floor(k.positionen.length / 3);
      for (let i = 0; i < vAnzahl; i++) {
        const o = i * 3;
        const ziel = daten.hoverPunkt === i ? hoverP : wahlPunkte.has(i) ? aktivP : normP;
        ziel.push(k.positionen[o]!, k.positionen[o + 1]!, k.positionen[o + 2]!);
      }
      this.punkteHinzufuegen(normP, farben.kante, 5, false, 0.7);
      this.punkteHinzufuegen(aktivP, farben.auswahl, 9, true, 1);
      this.punkteHinzufuegen(hoverP, farben.hover, 11, true, 1);
    }

    // 2. Elastisches 3D-Verformungsgitter (Gummi-Gitter)
    if (daten.gitter) {
      const g = daten.gitter;
      const kanten = gitterKanten(g.aufloesung);
      const linienPos: number[] = [];
      for (const [u, v] of kanten) {
        linienPos.push(
          g.punkte[u * 3]!, g.punkte[u * 3 + 1]!, g.punkte[u * 3 + 2]!,
          g.punkte[v * 3]!, g.punkte[v * 3 + 1]!, g.punkte[v * 3 + 2]!,
        );
      }
      if (linienPos.length > 0) {
        const lg = new THREE.BufferGeometry();
        lg.setAttribute("position", new THREE.Float32BufferAttribute(linienPos, 3));
        const lmat = new THREE.LineBasicMaterial({ color: farben.kante, transparent: true, opacity: 0.6, depthTest: false });
        this.gruppe.add(new THREE.LineSegments(lg, lmat));
      }

      const wahlSet = new Set<number>(g.auswahl ?? []);
      const spiegelSet = new Set<number>();
      if (daten.symmetrieX) {
        const [nx] = g.aufloesung;
        const quelle = [...wahlSet, ...(daten.hoverPunkt !== null && daten.hoverPunkt !== undefined ? [daten.hoverPunkt] : [])];
        for (const idx of quelle) {
          const [ix, iy, iz] = gitterKoordinaten(g.aufloesung, idx);
          const sIx = nx - 1 - ix;
          if (sIx !== ix) {
            const sp = gitterIndex(g.aufloesung, sIx, iy, iz);
            if (!wahlSet.has(sp) && sp !== daten.hoverPunkt) spiegelSet.add(sp);
          }
        }
      }

      const normP: number[] = [];
      const aktivP: number[] = [];
      const hoverP: number[] = [];
      const nP = Math.floor(g.punkte.length / 3);
      for (let i = 0; i < nP; i++) {
        const o = i * 3;
        const ziel =
          daten.hoverPunkt === i || spiegelSet.has(i)
            ? hoverP
            : wahlSet.has(i)
              ? aktivP
              : normP;
        ziel.push(g.punkte[o]!, g.punkte[o + 1]!, g.punkte[o + 2]!);
      }
      this.punkteHinzufuegen(normP, farben.kante, 7, true, 0.85);
      this.punkteHinzufuegen(aktivP, farben.auswahl, 10, true, 1);
      this.punkteHinzufuegen(hoverP, farben.hover, 11, true, 0.95);
    }

    // 3. Einflusskreis beim Weichen Zug (O)
    if (daten.weicherZug && daten.weicherZug.radius > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(kreisPunkte(daten.weicherZug.zentrum, [0, 0, 1], daten.weicherZug.radius, 48), 3));
      const mat = new THREE.LineBasicMaterial({ color: farben.hover, transparent: true, opacity: 0.85, depthTest: false });
      this.gruppe.add(new THREE.LineLoop(g, mat));
    }

    // 4. 3D-Pinselring an der Oberflächennormale + Geister-Ring bei X-Symmetrie
    if (daten.pinselRing && daten.pinselRing.radius > 0) {
      const { punkt, normale, radius, symmetrieX } = daten.pinselRing;
      const gHaupt = new THREE.BufferGeometry();
      gHaupt.setAttribute("position", new THREE.BufferAttribute(kreisPunkte(punkt, normale, radius, 48), 3));
      const matHaupt = new THREE.LineBasicMaterial({ color: farben.auswahl, transparent: true, opacity: 0.95, depthTest: false });
      this.gruppe.add(new THREE.LineLoop(gHaupt, matHaupt));

      if (symmetrieX && Math.abs(punkt[0]) > 1e-3) {
        const gSpiegel = new THREE.BufferGeometry();
        gSpiegel.setAttribute(
          "position",
          new THREE.BufferAttribute(kreisPunkte([-punkt[0], punkt[1], punkt[2]], [-normale[0], normale[1], normale[2]], radius, 48), 3),
        );
        const matSpiegel = new THREE.LineBasicMaterial({ color: farben.hover, transparent: true, opacity: 0.55, depthTest: false });
        this.gruppe.add(new THREE.LineLoop(gSpiegel, matSpiegel));
      }
    }
  }

  entsorgen(): void {
    this.leeren();
  }
}
