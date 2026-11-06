// Achsen-Gizmo zum Verschieben (Louis' Anforderung, entwurf/greifen-anforderungen.md): Pfeile X rot, Y grün,
// Z blau und Ebenen-Griffe XY/XZ/YZ; immer sichtbar (ohne Tiefentest), konstante Bildschirmgröße.
// Pfeile, die fast auf die Kamera zeigen, und Ebenen, die man von der Kante sieht, sind ausgeblendet und nicht
// greifbar (zugmathe.ts). Reines three.js – das Ziehen selbst steuert ansicht2.ts.
// F11 A3: Drehringe X/Y/Z (Torus r 0,62, Rohr 0,012, Greifbereich 0,07) in den Achsfarben – die vom Blick abgewandte
// Hälfte blass (25 %) und nicht greifbar, von vorn gesehen (Blick entlang der Achse) der ganze Ring; nie ganz
// ausgeblendet. Dazu ein Würfel (Kante 0,1) auf der Raumdiagonale (0,62; 0,62; 0,62) zum gleichmäßigen Skalieren.
// Pfeile und Ebenen-Griffe gehen beim Greifen vor (ein von der Kante gesehener Ring läge sonst über dem Pfeil).

import * as THREE from "three";
import { type AnsichtFarben, STANDARD_FARBEN } from "./farben.ts";
import { achseGreifbar, ebeneGreifbar } from "./zugmathe.ts";

export type GriffArt = "x" | "y" | "z" | "xy" | "xz" | "yz" | "rx" | "ry" | "rz" | "skal";
export const RING_RADIUS = 0.62;
export const istRing = (g: GriffArt | null | undefined): g is "rx" | "ry" | "rz" => g === "rx" || g === "ry" || g === "rz";
export const ringAchse = (g: "rx" | "ry" | "rz"): "x" | "y" | "z" => g[1] as "x" | "y" | "z";

export const ACHSEN: Record<"x" | "y" | "z", THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

// Normale der Ebenen-Griffe
const NORMALEN: Record<"xy" | "xz" | "yz", THREE.Vector3> = { xy: ACHSEN.z, xz: ACHSEN.y, yz: ACHSEN.x };

// Ist der Griff bei diesem Blick (Richtung Kamera → Gizmo bzw. Mausstrahl) greifbar? Ringe und Würfel immer (die
// abgewandte Ringhälfte filtert treffer)
export function griffGreifbar(art: GriffArt, blick: THREE.Vector3): boolean {
  if (istRing(art) || art === "skal") return true;
  return art === "x" || art === "y" || art === "z" ? achseGreifbar(blick, ACHSEN[art]) : ebeneGreifbar(blick, NORMALEN[art]);
}

// Standardfarben; farbenSetzen (Tokens aus farben.ts) färbt um. Ebenen-Griffe tragen die Farbe ihrer Normalen.
type Farben = Record<GriffArt | "hell", number>;
type GizmoFarben = Pick<AnsichtFarben, "achseX" | "achseY" | "achseZ" | "griffAktiv"> & Partial<Pick<AnsichtFarben, "hover">>;
const farbenAus = (f: GizmoFarben): Farben => ({ x: f.achseX, y: f.achseY, z: f.achseZ, xy: f.achseZ, xz: f.achseY, yz: f.achseX, rx: f.achseX, ry: f.achseY, rz: f.achseZ, skal: f.hover ?? STANDARD_FARBEN.hover, hell: f.griffAktiv });

function material(farbe: number, deckkraft = 1) {
  return new THREE.MeshBasicMaterial({ color: farbe, depthTest: false, depthWrite: false, transparent: true, opacity: deckkraft, side: THREE.DoubleSide });
}

export class Gizmo {
  readonly gruppe = new THREE.Group();
  private griffe = new Map<GriffArt, THREE.Mesh[]>();
  private halter = new Map<GriffArt, THREE.Object3D>(); // je Griff die Gruppe, die bei ungünstigem Blick verschwindet
  private aktivGriff: GriffArt | null = null;
  private hoverGriff: GriffArt | null = null;
  private farbe: Farben = farbenAus(STANDARD_FARBEN);
  // Drehringe: je Ring die Gruppe, die um die Ringachse dreht (Vorderhälfte zur Kamera), und ob er von vorn gesehen
  // wird (dann ist die ganze Ring greifbar und nichts blass)
  private ringDreh = new Map<"rx" | "ry" | "rz", THREE.Group>();
  private ringVoll = new Map<"rx" | "ry" | "rz", boolean>();

  constructor() {
    this.gruppe.renderOrder = 20;
    this.gruppe.visible = false;
    // Pfeile: Schaft + Spitze, Länge 1 (skaliert auf Bildschirmgröße)
    for (const a of ["x", "y", "z"] as const) {
      const schaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.8, 10), material(this.farbe[a]));
      const spitze = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.22, 16), material(this.farbe[a]));
      // breiter, unsichtbarer Greifbereich – sonst trifft man die dünnen Pfeile kaum
      const greif = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.1, 8), material(0xffffff, 0));
      schaft.position.y = 0.4;
      spitze.position.y = 0.9;
      greif.position.y = 0.55;
      const pfeil = new THREE.Group();
      pfeil.add(schaft, spitze, greif);
      if (a === "x") pfeil.rotation.z = -Math.PI / 2;
      if (a === "z") pfeil.rotation.x = Math.PI / 2;
      for (const m of [schaft, spitze, greif]) m.userData.griff = a;
      this.griffe.set(a, [schaft, spitze, greif]);
      this.halter.set(a, pfeil);
      this.gruppe.add(pfeil);
    }
    // Ebenen-Griffe: kleine Quadrate zwischen zwei Achsen
    const ebenen: [GriffArt, THREE.Euler, THREE.Vector3][] = [
      ["xy", new THREE.Euler(0, 0, 0), new THREE.Vector3(0.26, 0.26, 0)],
      ["xz", new THREE.Euler(Math.PI / 2, 0, 0), new THREE.Vector3(0.26, 0, 0.26)],
      ["yz", new THREE.Euler(0, Math.PI / 2, 0), new THREE.Vector3(0, 0.26, 0.26)],
    ];
    for (const [art, dreh, pos] of ebenen) {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), material(this.farbe[art], 0.55));
      q.rotation.copy(dreh);
      q.position.copy(pos);
      q.userData.griff = art;
      this.griffe.set(art, [q]);
      // eigene Gruppe: die Sichtbarkeit je Blick darf sich nicht mit der aus hervorheben() (am Mesh) beißen
      const halter = new THREE.Group();
      halter.add(q);
      this.halter.set(art, halter);
      this.gruppe.add(halter);
    }
    // Drehringe (F11 A3): Halter mit lokaler Z = Ringachse, darin die drehende Gruppe mit Vorder- und Hinterhälfte
    for (const art of ["rx", "ry", "rz"] as const) {
      const halter = new THREE.Group();
      if (art === "rx") halter.rotation.y = Math.PI / 2; // lokales Z → Welt-X
      if (art === "ry") halter.rotation.x = -Math.PI / 2; // lokales Z → Welt-Y
      const dreh = new THREE.Group();
      const haelfte = (hinten: boolean) => {
        const sichtbar = new THREE.Mesh(new THREE.TorusGeometry(RING_RADIUS, 0.012, 8, 48, Math.PI), material(this.farbe[art], hinten ? 0.25 : 1));
        const greif = new THREE.Mesh(new THREE.TorusGeometry(RING_RADIUS, 0.07, 6, 24, Math.PI), material(0xffffff, 0));
        for (const m of [sichtbar, greif]) {
          m.userData.griff = art;
          if (hinten) {
            m.userData.hinten = true;
            m.rotation.z = Math.PI;
          }
        }
        return [sichtbar, greif];
      };
      const ms = [...haelfte(false), ...haelfte(true)];
      dreh.add(...ms);
      halter.add(dreh);
      this.griffe.set(art, ms);
      this.halter.set(art, halter);
      this.ringDreh.set(art, dreh);
      this.ringVoll.set(art, false);
      this.gruppe.add(halter);
    }
    // Würfel zum gleichmäßigen Skalieren, mit etwas größerem unsichtbarem Greifbereich
    const wuerfel = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), material(this.farbe.skal));
    const wuerfelGreif = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), material(0xffffff, 0));
    const wh = new THREE.Group();
    for (const m of [wuerfel, wuerfelGreif]) {
      m.userData.griff = "skal";
      m.position.set(RING_RADIUS, RING_RADIUS, RING_RADIUS);
      wh.add(m);
    }
    this.griffe.set("skal", [wuerfel, wuerfelGreif]);
    this.halter.set("skal", wh);
    this.gruppe.add(wh);
    for (const m of this.alleMeshes()) m.renderOrder = 20;
  }

  private alleMeshes() {
    return [...this.griffe.values()].flat();
  }

  zeigen(p: THREE.Vector3 | null) {
    this.gruppe.visible = !!p;
    if (p) this.gruppe.position.copy(p);
  }

  // Konstante Bildschirmgröße: ~ 1/7 der Höhe der Ansicht; Griffe, die bei diesem Blick nicht greifbar sind, aus.
  // Ortho (F13 A1): `halbeHoehe` = halbe sichtbare Höhe in mm, der Blick ist die Kamerarichtung (paralleler Strahl).
  groesseAnpassen(kamera: THREE.PerspectiveCamera | THREE.OrthographicCamera, halbeHoehe?: number) {
    if (!this.gruppe.visible) return;
    const ortho = halbeHoehe !== undefined;
    const s = (ortho ? halbeHoehe : this.gruppe.position.distanceTo(kamera.position) * Math.tan(THREE.MathUtils.degToRad((kamera as THREE.PerspectiveCamera).fov / 2))) * 0.32;
    this.gruppe.scale.setScalar(s);
    const blick = ortho ? kamera.getWorldDirection(new THREE.Vector3()) : this.gruppe.position.clone().sub(kamera.position).normalize();
    for (const [art, h] of this.halter) h.visible = griffGreifbar(art, blick);
    // Ringe: die Vorderhälfte zeigt zur Kamera (Mitte der Hälfte = lokales +Y der drehenden Gruppe)
    const zurKamera = blick.clone().negate();
    for (const [art, dreh] of this.ringDreh) {
      const halter = this.halter.get(art)!;
      const lokal = zurKamera.clone().applyQuaternion(halter.quaternion.clone().invert());
      const voll = Math.hypot(lokal.x, lokal.y) < 1e-3;
      if (!voll) dreh.rotation.z = Math.atan2(lokal.y, lokal.x) - Math.PI / 2;
      if (voll !== this.ringVoll.get(art)) {
        this.ringVoll.set(art, voll);
        this.faerben();
      }
    }
  }

  // Weltpunkt eines Griffs (Tests, Fernsteuerung): Pfeilspitze, Ebenen-Quadrat, Mitte der vorderen Ringhälfte, Würfel
  griffPunkt(art: GriffArt): THREE.Vector3 {
    this.gruppe.updateMatrixWorld(true);
    if (istRing(art)) return this.ringDreh.get(art)!.localToWorld(new THREE.Vector3(0, RING_RADIUS, 0));
    if (art === "skal") return this.gruppe.localToWorld(new THREE.Vector3(RING_RADIUS, RING_RADIUS, RING_RADIUS));
    const lokal: Record<"x" | "y" | "z" | "xy" | "xz" | "yz", [number, number, number]> = { x: [0.75, 0, 0], y: [0, 0.75, 0], z: [0, 0, 0.75], xy: [0.26, 0.26, 0], xz: [0.26, 0, 0.26], yz: [0, 0.26, 0.26] };
    return this.gruppe.localToWorld(new THREE.Vector3(...lokal[art]));
  }

  // Der Raycaster trifft auch unsichtbare Meshes – deshalb hier derselbe Filter wie beim Ausblenden, mit demselben
  // Blick (Kamera → Gizmo-Mitte; der Strahl beginnt an der Kamera). Die Richtung des Mausstrahls selbst weicht an der
  // Pfeilspitze um einige Grad ab: ein ausgeblendeter, fast auf die Kamera zeigender Pfeil wäre dort sonst greifbar.
  treffer(strahl: THREE.Raycaster): GriffArt | null {
    if (!this.gruppe.visible) return null;
    this.gruppe.updateMatrixWorld(true);
    const blick = this.gruppe.position.clone().sub(strahl.ray.origin).normalize();
    const greifbar = strahl.intersectObjects(this.alleMeshes(), false).filter((h) => {
      const art = h.object.userData.griff as GriffArt;
      if (h.object.userData.hinten && !this.ringVoll.get(art as "rx")) return false; // abgewandte Ringhälfte
      return griffGreifbar(art, blick);
    });
    // Pfeile, Ebenen und Würfel vor den Ringen – ein von der Kante gesehener Ring liegt sonst über dem Pfeil
    const t = greifbar.find((h) => !istRing(h.object.userData.griff as GriffArt)) ?? greifbar[0];
    return (t?.object.userData.griff as GriffArt) ?? null;
  }

  hervorheben(hover: GriffArt | null, aktiv: GriffArt | null = this.aktivGriff) {
    if (hover === this.hoverGriff && aktiv === this.aktivGriff) return;
    this.hoverGriff = hover;
    this.aktivGriff = aktiv;
    this.faerben();
  }

  farbenSetzen(f: GizmoFarben) {
    this.farbe = farbenAus(f);
    this.faerben();
  }

  get farben(): Readonly<Farben> {
    return this.farbe;
  }

  private faerben() {
    for (const [art, ms] of this.griffe) {
      const an = art === this.aktivGriff || (this.aktivGriff === null && art === this.hoverGriff);
      for (const m of ms) {
        const mat = m.material as THREE.MeshBasicMaterial;
        if (mat.opacity === 0) continue; // Greifbereich bleibt unsichtbar
        mat.color.set(an ? this.farbe.hell : this.farbe[art]);
        if (m.userData.hinten) mat.opacity = this.ringVoll.get(art as "rx") ? 1 : 0.25; // abgewandte Ringhälfte blass
      }
      // Während eines Zugs nur den aktiven Griff zeigen
      for (const m of ms) m.visible = this.aktivGriff === null || art === this.aktivGriff;
    }
  }

  entsorgen() {
    for (const m of this.alleMeshes()) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
