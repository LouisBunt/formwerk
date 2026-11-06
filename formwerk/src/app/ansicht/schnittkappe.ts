// Schnitt zeichnen (F14 §5): eine Clipping-Ebene z = Schnitthöhe schneidet Körper, Netze, Kurven, Kanten und die Vorschau
// ab (alles „über“ dem Schnitt verschwindet), und die Schnittfläche wird je Körper geschlossen – per Stencil-Puffer
// (Muster three.js webgl_clipping_stencil): Rückseiten zählen den Stencil hoch, Vorderseiten herunter, übrig bleibt
// genau dort ein Rest, wo der Strahl im Körper steckt; dort zeichnet ein Deckel-Quad auf der Schnittebene und nullt den
// Stencil wieder. Je Körper eigene Durchgänge (renderOrder), damit sich überlappende Körper nicht stören. Offene Netze
// bekommen keinen Deckel (das Zählen ginge schief). Raster, Gizmo, Ebenen und Hilfen werden nie geschnitten.
// Reines three.js – was geschnitten wird, steuert ansicht2.ts.

import * as THREE from "three";
import { netzGeschlossen } from "./schnitt.ts";

export interface KappeQuelle {
  id: string;
  gruppe: THREE.Group; // Lage und Sichtbarkeit des Körpers
  mesh: THREE.Mesh;
  netzkoerper: boolean; // Netz: auf Dichtheit prüfen (B-Rep-Körper sind geschlossen)
}

interface Teil {
  mesh: THREE.Mesh; // woher die Geometrie kam – ein neues Mesh = neue Teile
  hinten: THREE.Mesh;
  vorn: THREE.Mesh;
  deckel: THREE.Mesh;
  dicht: boolean;
  lage: string; // Matrix, für die der Deckel zuletzt bemessen wurde
}

export class Schnittkappe {
  // Normale −Z: Punkte mit z > Konstante (über dem Schnitt) werden abgeschnitten
  readonly ebene = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  readonly gruppe = new THREE.Group(); // die Durchgänge und Deckel (Welt, ohne eigene Lage)
  private an = false;
  private teile = new Map<string, Teil>();
  private farbe = 0x5a4cff;
  private readonly matHinten: THREE.MeshBasicMaterial;
  private readonly matVorn: THREE.MeshBasicMaterial;
  private readonly matDeckel: THREE.MeshStandardMaterial;
  private readonly quad = new THREE.PlaneGeometry(1, 1);
  private nr = 0;

  constructor() {
    this.gruppe.visible = false;
    const stencil = (seite: THREE.Side, op: THREE.StencilOp) => {
      const m = new THREE.MeshBasicMaterial({ side: seite, depthWrite: false, depthTest: false, colorWrite: false, clippingPlanes: [this.ebene] });
      m.stencilWrite = true;
      m.stencilFunc = THREE.AlwaysStencilFunc;
      m.stencilFail = op;
      m.stencilZFail = op;
      m.stencilZPass = op;
      return m;
    };
    this.matHinten = stencil(THREE.BackSide, THREE.IncrementWrapStencilOp);
    this.matVorn = stencil(THREE.FrontSide, THREE.DecrementWrapStencilOp);
    this.matDeckel = new THREE.MeshStandardMaterial({ color: this.farbe, roughness: 0.8, metalness: 0.05, side: THREE.DoubleSide });
    this.matDeckel.stencilWrite = true;
    this.matDeckel.stencilRef = 0;
    this.matDeckel.stencilFunc = THREE.NotEqualStencilFunc;
    this.matDeckel.stencilFail = THREE.ReplaceStencilOp;
    this.matDeckel.stencilZFail = THREE.ReplaceStencilOp;
    this.matDeckel.stencilZPass = THREE.ReplaceStencilOp;
  }

  get aktiv(): boolean {
    return this.an;
  }
  // Zahl der gezeichneten Schnittflächen (Körper mit geschlossenem Deckel)
  get deckelAnzahl(): number {
    return this.an ? [...this.teile.values()].filter((t) => t.deckel.visible).length : 0;
  }

  farbeSetzen(hex: number) {
    this.farbe = hex;
    this.matDeckel.color.setHex(hex);
  }

  // Alle Materialien einer Wurzel schneiden (oder nicht mehr). LineMaterial (ShaderMaterial mit clipping) gehört dazu.
  private readonly ebenen = [this.ebene];
  materialienSetzen(wurzel: THREE.Object3D, an: boolean) {
    const ebenen = an ? this.ebenen : null;
    wurzel.traverse((x) => {
      const m = (x as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) if (mm.clippingPlanes !== ebenen) mm.clippingPlanes = ebenen;
    });
  }

  // Je Bild: Ebene setzen, Durchgänge und Deckel nachführen. `z` null = kein Schnitt. Gibt zurück, ob etwas zu schneiden ist.
  aktualisieren(z: number | null, quellen: Iterable<KappeQuelle>): boolean {
    if (z === null) {
      if (this.an) {
        this.an = false;
        this.gruppe.visible = false;
      }
      return false;
    }
    this.an = true;
    this.gruppe.visible = true;
    this.ebene.constant = z;
    const lebend = new Set<string>();
    for (const q of quellen) {
      lebend.add(q.id);
      let t = this.teile.get(q.id);
      if (!t || t.mesh !== q.mesh) {
        if (t) this.entfernen(q.id);
        t = this.anlegen(q);
        this.teile.set(q.id, t);
      }
      const sichtbar = q.gruppe.visible && t.dicht;
      for (const m of [t.hinten, t.vorn, t.deckel]) m.visible = sichtbar;
      if (!sichtbar) continue;
      for (const m of [t.hinten, t.vorn]) {
        m.matrix.copy(q.gruppe.matrix); // die Gruppe setzt ihre Matrix selbst (matrixAutoUpdate aus) – hier nur abschreiben
        m.matrixWorldNeedsUpdate = true;
      }
      this.deckelBemessen(t, q, z);
    }
    for (const id of [...this.teile.keys()]) if (!lebend.has(id)) this.entfernen(id);
    return true;
  }

  private anlegen(q: KappeQuelle): Teil {
    const geo = q.mesh.geometry;
    const dicht = !q.netzkoerper || netzGeschlossen(geo.getAttribute("position").array, geo.index?.array ?? []);
    const i = this.nr++ % 100_000;
    const frei = (m: THREE.Mesh, ordnung: number) => {
      m.matrixAutoUpdate = false;
      m.renderOrder = ordnung;
      m.frustumCulled = false;
      this.gruppe.add(m);
      return m;
    };
    // Reihenfolge je Körper: Rückseiten, Vorderseiten, Deckel – dann der nächste Körper (Deckel nullt den Stencil)
    const hinten = frei(new THREE.Mesh(geo, this.matHinten), 3 * i);
    const vorn = frei(new THREE.Mesh(geo, this.matVorn), 3 * i);
    const deckel = frei(new THREE.Mesh(this.quad, this.matDeckel), 3 * i + 1);
    deckel.onAfterRender = (r) => r.clearStencil();
    deckel.raycast = () => {}; // der Deckel ist nicht treffbar
    hinten.raycast = vorn.raycast = () => {};
    return { mesh: q.mesh, hinten, vorn, deckel, dicht, lage: "" };
  }

  // Der Deckel deckt die Welt-Hülle des Körpers in XY ab (die Stencil-Maske schneidet ihn auf den Querschnitt zu)
  private deckelBemessen(t: Teil, q: KappeQuelle, z: number) {
    const geo = q.mesh.geometry;
    geo.boundingBox ?? geo.computeBoundingBox();
    const b = geo.boundingBox!;
    const m = q.gruppe.matrix;
    const schluessel = m.elements.join(",");
    if (schluessel !== t.lage) {
      t.lage = schluessel;
      const huelle = new THREE.Box3().makeEmpty();
      const v = new THREE.Vector3();
      for (let i = 0; i < 8; i++) huelle.expandByPoint(v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m));
      const w = Math.max(huelle.max.x - huelle.min.x, 1e-3) + 2;
      const h = Math.max(huelle.max.y - huelle.min.y, 1e-3) + 2;
      t.deckel.scale.set(w, h, 1);
      t.deckel.position.set((huelle.max.x + huelle.min.x) / 2, (huelle.max.y + huelle.min.y) / 2, 0);
    }
    t.deckel.position.z = z;
    t.deckel.updateMatrix();
  }

  private entfernen(id: string) {
    const t = this.teile.get(id);
    if (!t) return;
    this.gruppe.remove(t.hinten, t.vorn, t.deckel); // Geometrie, Quad und Materialien gehören der Kappe/dem Körper
    this.teile.delete(id);
  }

  entsorgen() {
    for (const id of [...this.teile.keys()]) this.entfernen(id);
    this.matHinten.dispose();
    this.matVorn.dispose();
    this.matDeckel.dispose();
    this.quad.dispose();
  }
}
