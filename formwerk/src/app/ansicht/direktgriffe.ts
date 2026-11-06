// Direkt anfassen (F13 A4/A6): Wandpfeil und Kantengriff – eigene Griffe neben dem Gizmo, immer obenauf (ohne
// Tiefentest), konstante Bildschirmgröße, greifbar vor dem Körper (Vorrang im Bildschirmraum wie das Gizmo).
// - Wandpfeil: Fuß in der Mitte einer ebenen Fläche (Zylinder: radial an der Zeigerstelle, F11 B6), zeigt entlang ihrer
//   Außennormale (Akzentfarbe). Wo er steht, entscheidet die Bindung (bindung2.ts): über der überfahrenen Fläche des
//   gewählten Körpers bzw. fest an der ersten gewählten Fläche. Ein Zug startet bearbeiten.versatz (pushpull.ts).
// - Kantengriff: Raute an der Mitte der ersten gewählten Kante, Richtung = Winkelhalbierende nach innen. Ein Zug startet
//   bearbeiten.rundung mit dem Wert aus der Mausfolge (C = Fase, B = Rundung).
// Reines three.js – was ein Zug tut, steuern ansicht2.ts und bindung2.ts.

import * as THREE from "three";
import type { Vec3 } from "../../kern2/protokoll.ts";
import { type AnsichtFarben, STANDARD_FARBEN } from "./farben.ts";
import { achseGreifbar } from "./zugmathe.ts";

export type DirektArt = "wand" | "kante";
export const istDirekt = (g: unknown): g is DirektArt => g === "wand" || g === "kante";
export interface DirektZiel {
  punkt: Vec3; // Fuß des Pfeils auf der Fläche bzw. Kantenmitte (Welt)
  richtung: Vec3; // Außennormale bzw. Winkelhalbierende nach innen (Welt, Einheitsvektor)
}

const PFEIL = 0.75; // Pfeillänge relativ zur Gizmo-Größe
const ABSATZ = 0.22; // Abstand des Pfeils von der Fläche (Gizmo-Größe)
function material(farbe: number, deckkraft = 1) {
  return new THREE.MeshBasicMaterial({ color: farbe, depthTest: false, depthWrite: false, transparent: true, opacity: deckkraft, side: THREE.DoubleSide });
}

export class DirektGriffe {
  readonly gruppe = new THREE.Group();
  private halter: Record<DirektArt, THREE.Group> = { wand: new THREE.Group(), kante: new THREE.Group() };
  private meshes: Record<DirektArt, THREE.Mesh[]> = { wand: [], kante: [] };
  private ziel: Record<DirektArt, DirektZiel | null> = { wand: null, kante: null };
  private farbe = { normal: STANDARD_FARBEN.auswahl, hell: STANDARD_FARBEN.griffAktiv };
  private hover: DirektArt | null = null;
  private aktiv: DirektArt | null = null;

  constructor() {
    this.gruppe.renderOrder = 21;
    // Wandpfeil entlang lokal +Y, mit Abstand zur Fläche (ABSATZ): die Flächenmitte selbst bleibt zum Ziehen des
    // Körpers frei – Schaft, Spitze, unsichtbarer Greifbereich
    const schaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, PFEIL * 0.6, 10), material(this.farbe.normal));
    const spitze = new THREE.Mesh(new THREE.ConeGeometry(0.075, PFEIL * 0.3, 16), material(this.farbe.normal));
    const greif = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, PFEIL * 0.95, 8), material(0xffffff, 0));
    schaft.position.y = ABSATZ + (PFEIL * 0.6) / 2;
    spitze.position.y = ABSATZ + PFEIL * 0.75;
    greif.position.y = ABSATZ + (PFEIL * 0.95) / 2;
    // Kantengriff: Raute (Oktaeder) mit größerem Greifbereich
    const raute = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), material(this.farbe.normal));
    const rauteGreif = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), material(0xffffff, 0));
    const teile: [DirektArt, THREE.Mesh[]][] = [["wand", [schaft, spitze, greif]], ["kante", [raute, rauteGreif]]];
    for (const [art, ms] of teile) {
      for (const m of ms) {
        m.userData.direkt = art;
        m.renderOrder = 21;
        this.halter[art].add(m);
      }
      this.meshes[art] = ms;
      this.halter[art].visible = false;
      this.gruppe.add(this.halter[art]);
    }
  }

  setzen(art: DirektArt, z: DirektZiel | null) {
    this.ziel[art] = z;
    const h = this.halter[art];
    h.visible = !!z;
    if (!z) return;
    h.position.set(...z.punkt);
    h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...z.richtung).normalize());
  }

  zielVon(art: DirektArt): DirektZiel | null {
    return this.ziel[art];
  }

  get sichtbar(): boolean {
    return this.halter.wand.visible || this.halter.kante.visible;
  }

  // Konstante Bildschirmgröße wie das Gizmo (Ortho: halbe sichtbare Höhe in mm). Ein Wandpfeil, der fast auf die
  // Kamera zeigt (Fläche von vorn gesehen), ist wie ein Gizmo-Pfeil ausgeblendet und nicht greifbar – dort griffe man
  // sonst statt des Körpers die Wand.
  groesseAnpassen(kamera: THREE.PerspectiveCamera | THREE.OrthographicCamera, halbeHoehe?: number, schnittZ: number | null = null) {
    for (const [art, h] of Object.entries(this.halter) as [DirektArt, THREE.Group][]) {
      const z = this.ziel[art];
      if (!z) continue;
      if (schnittZ !== null && z.punkt[2] > schnittZ + 1e-6) {
        h.visible = false; // über dem Schnitt (F14): Griffe sind mit dem Modell weg
        continue;
      }
      const blick = halbeHoehe !== undefined ? kamera.getWorldDirection(new THREE.Vector3()) : h.position.clone().sub(kamera.position).normalize();
      h.visible = art !== "wand" || achseGreifbar(blick, new THREE.Vector3(...z.richtung));
      if (!h.visible) continue;
      const s = (halbeHoehe ?? h.position.distanceTo(kamera.position) * Math.tan(THREE.MathUtils.degToRad((kamera as THREE.PerspectiveCamera).fov / 2))) * 0.32;
      h.scale.setScalar(s);
    }
  }

  // Weltpunkt zum Greifen (Tests): Wand = oberer Teil des Pfeils, Kante = die Raute
  griffPunkt(art: DirektArt): Vec3 | null {
    const h = this.halter[art];
    if (!h.visible) return null;
    h.updateMatrixWorld(true);
    // Wand: oberes Drittel des Pfeils – frei vom Z-Pfeil des Gizmos, wenn beide übereinander stehen
    const p = h.localToWorld(new THREE.Vector3(0, art === "wand" ? ABSATZ + PFEIL * 0.75 : 0, 0));
    return [p.x + 0, p.y + 0, p.z + 0];
  }

  treffer(strahl: THREE.Raycaster): DirektArt | null {
    if (!this.sichtbar) return null;
    this.gruppe.updateMatrixWorld(true);
    const ms = (["kante", "wand"] as const).flatMap((a) => (this.halter[a].visible ? this.meshes[a] : []));
    const h = strahl.intersectObjects(ms, false)[0];
    return (h?.object.userData.direkt as DirektArt | undefined) ?? null;
  }

  hervorheben(hover: DirektArt | null, aktiv: DirektArt | null = this.aktiv) {
    if (hover === this.hover && aktiv === this.aktiv) return;
    this.hover = hover;
    this.aktiv = aktiv;
    this.faerben();
  }

  farbenSetzen(f: Pick<AnsichtFarben, "auswahl" | "griffAktiv">) {
    this.farbe = { normal: f.auswahl, hell: f.griffAktiv };
    this.faerben();
  }

  private faerben() {
    for (const art of ["wand", "kante"] as const) {
      const an = art === this.aktiv || (this.aktiv === null && art === this.hover);
      for (const m of this.meshes[art]) {
        const mat = m.material as THREE.MeshBasicMaterial;
        if (mat.opacity === 0) continue;
        mat.color.set(an ? this.farbe.hell : this.farbe.normal);
      }
    }
  }

  entsorgen() {
    for (const m of [...this.meshes.wand, ...this.meshes.kante]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
