// Prüfbilder für die Fernsteuerung: Kacheln mit eigener Kamera (ortho, eingepasst, mit mm/px), Isolieren,
// Ausblenden, Durchsichtig, Hervorheben in der Agentenfarbe ohne die Auswahl des Nutzers anzufassen, Schnitt mit gefüllten
// Schnittflächen, ein Gelenk nur fürs Bild gedreht – dazu zeichnet ein 2D-Zusammensetzer nach readPixels Gitter,
// Lineal, Hüllmaße und Namen. Kamera, Auswahl und Szene des Nutzers bleiben, wie sie sind: alles Vorübergehende wird nach
// der Aufnahme zurückgenommen, im selben Task (preserveDrawingBuffer ist aus).
// Die Ansicht (ansicht2.ts) gibt dafür nur einen Zugang her (pruefbildZugang); die Bezüge (Ids, Teile, Achsen) löst
// die Fernsteuerung vorher auf (app/fernsteuerung.ts). Die Teilung des Lineals teilt sich das Prüfbild mit der Ansicht (lineal.ts).

import * as THREE from "three";
import { ViewHelper } from "three/addons/helpers/ViewHelper.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { Matrix4, Netz, Tag, Vec3 } from "../../kern2/protokoll.ts";
import type { Einpassen, Hervorhebung, KameraStand, Voreinstellung } from "./ansicht2.ts";
import { cmTextStellen, linealTeilung } from "./lineal.ts";
import { komma, tr } from "../../sprache/sprache.ts";

export const AGENT_FARBE = 0x8b5cf6; // Claude-Violett (Live-Zeiger; die Schrittleiste nimmt dasselbe als --agent)
export const SCHNITT_FARBE = 0xe8a33d; // Schnittflächen (gefüllt)
const RAND = 1.08; // Ortho: so viel Rand um die Hülle
const HINTERGRUND_TEXT = "rgba(8, 10, 13, 0.72)";
const TEXT = "rgba(225, 230, 238, 0.95)";

// ── Zugang zur Ansicht ───────────────────────────────────────────────────────────────────────────────────

export interface PruefbildDarstellung {
  art: string;
  gruppe: THREE.Group;
  mesh?: THREE.Mesh;
  kanten?: LineSegments2;
  netz?: Netz;
  kantenPolylinien?: Map<Tag, Float32Array>;
}
export interface PruefbildZugang {
  renderer: THREE.WebGLRenderer;
  szene: THREE.Scene;
  objekte: ReadonlyMap<string, PruefbildDarstellung>;
  bett: THREE.Object3D;
  gizmo: THREE.Object3D;
  fangLinien: THREE.Object3D;
  kamera: THREE.PerspectiveCamera; // die sichtbare (fov, near, far)
  linienMaterialien: LineMaterial[];
  container: HTMLElement;
  beendet(): boolean;
  hervorhebung(): Hervorhebung;
  hervorhebungSetzen(h: Hervorhebung): void;
  hoverLeeren(): () => void; // Hover aus, Rückgabe stellt ihn wieder her
  blick(richtung: Vec3, aspect: number, fov: number, einpassen?: Einpassen): { position: Vec3; ziel: Vec3 };
  kameraStand(position: Vec3, ziel: Vec3, fov: number): KameraStand;
  kameraJetzt(): { position: Vec3; ziel: Vec3 };
  richtung(v: Voreinstellung): Vec3;
  zeichnen(): void; // die normale Ansicht (nach dem Bild, damit das Fenster nicht flackert)
  alleZeigen?(): void; // 1.1: Größen-Culling der Ansicht aus (das Bild hat eigene Kameras; das nächste Bild rechnet neu)
}

// ── Optionen (aufgelöst) ─────────────────────────────────────────────────────────────────────────────────

export interface PruefSchnitt {
  normale: Vec3; // behalten wird, was hinter der Ebene liegt: n·p ≤ n·ursprung
  ursprung: Vec3;
}
export interface PruefKachel {
  ansicht?: Voreinstellung | "aktuell";
  kamera?: { position: Vec3; ziel: Vec3 };
  name?: string; // Beschriftung der Kachel (raster)
  schnitt?: PruefSchnitt;
  drehungen?: { id: string; matrix: Matrix4 }[]; // Gelenk: Platzierungen nur fürs Bild
}
export interface PruefbildOptionen {
  breite: number;
  hoehe: number;
  kacheln: PruefKachel[];
  projektion: "ortho" | "perspektive";
  einpassen?: Einpassen; // Standard: auf das Sichtbare (bzw. nur)
  nur?: string[];
  ausblenden?: string[];
  durchsichtig?: string[];
  hervorheben?: { objekte: string[]; flaechen: Map<string, Tag[]>; kanten: Map<string, Tag[]> };
  auswahlZeigen?: boolean;
  schnitt?: PruefSchnitt;
  drehungen?: { id: string; matrix: Matrix4 }[];
  masse?: boolean;
  lineal?: boolean;
  gitter?: boolean;
  beschriftung?: boolean;
  bett?: boolean;
  wuerfel?: boolean;
  namen?: ReadonlyMap<string, string>; // Objektnamen für die Beschriftung
}
export interface PruefKachelBild {
  ansicht?: Voreinstellung | "aktuell";
  projektion: "ortho" | "perspektive";
  kamera: KameraStand;
  mmProPixel: number;
  x: number;
  y: number;
  breite: number;
  hoehe: number;
}

// ── Hilfen ───────────────────────────────────────────────────────────────────────────────────────────────

const v3 = (v: THREE.Vector3): Vec3 => [v.x + 0, v.y + 0, v.z + 0];

// Lage der Kacheln: 1 ganz, 2 nebeneinander, 3–4 als 2 × 2
export function kachelLage(n: number, b: number, h: number): { x: number; y: number; w: number; h: number }[] {
  if (n <= 1) return [{ x: 0, y: 0, w: b, h }];
  const hb = Math.floor(b / 2);
  if (n === 2) return [{ x: 0, y: 0, w: hb, h }, { x: hb, y: 0, w: b - hb, h }];
  const hh = Math.floor(h / 2);
  return [0, 1, 2, 3].slice(0, n).map((i) => ({ x: i % 2 ? hb : 0, y: i < 2 ? 0 : hh, w: i % 2 ? b - hb : hb, h: i < 2 ? hh : h - hh }));
}

// Weltlage einer Darstellung (ohne Gelenk), Hülle aller sichtbaren Meshes und Linien
function huelleVon(z: PruefbildZugang, ids: Iterable<string>): THREE.Box3 {
  const box = new THREE.Box3();
  for (const id of ids) {
    const d = z.objekte.get(id);
    if (!d?.gruppe.visible || d.art === "ebene") continue;
    d.gruppe.updateMatrixWorld(true);
    box.union(new THREE.Box3().setFromObject(d.gruppe));
  }
  return box;
}

interface KameraWahl {
  kamera: THREE.Camera;
  stand: KameraStand;
  mmProPixel: number;
  // Welt → Pixel in der Kachel (x nach rechts, y nach unten)
  bild(p: THREE.Vector3): { x: number; y: number };
  rechts: THREE.Vector3; // Bildachsen in Welt (ortho)
  oben: THREE.Vector3;
  mitte: THREE.Vector3; // Bildmitte (Welt, ortho)
  halbB: number;
  halbH: number;
}

function kameraWaehlen(z: PruefbildZugang, k: PruefKachel, o: PruefbildOptionen, w: number, h: number, sichtbar: readonly string[]): KameraWahl {
  const aspect = w / h;
  const fov = z.kamera.fov;
  let position: Vec3, ziel: Vec3;
  const einpassen: Einpassen | undefined = o.einpassen ?? (o.nur ? o.nur : k.ansicht === "aktuell" && !k.kamera ? undefined : true);
  if (k.kamera) ({ position, ziel } = k.kamera);
  else if (!k.ansicht || k.ansicht === "aktuell") {
    ({ position, ziel } = z.kameraJetzt());
    if (einpassen) ({ position, ziel } = z.blick([position[0] - ziel[0], position[1] - ziel[1], position[2] - ziel[2]], aspect, fov, einpassen === true ? sichtbar : einpassen));
  } else ({ position, ziel } = z.blick(z.richtung(k.ansicht), aspect, fov, einpassen === true ? sichtbar : einpassen));
  const p = new THREE.Vector3(...position);
  const zi = new THREE.Vector3(...ziel);
  if (o.projektion === "perspektive") {
    const kam = new THREE.PerspectiveCamera(fov, aspect, z.kamera.near, z.kamera.far);
    kam.up.set(0, 0, 1);
    kam.position.copy(p);
    kam.lookAt(zi);
    kam.updateProjectionMatrix();
    kam.updateMatrixWorld();
    const d = p.distanceTo(zi);
    const mmProPixel = (2 * d * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) / h;
    const bild = (q: THREE.Vector3) => {
      const v = q.clone().project(kam);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
    };
    const rechts = new THREE.Vector3().setFromMatrixColumn(kam.matrixWorld, 0);
    const oben = new THREE.Vector3().setFromMatrixColumn(kam.matrixWorld, 1);
    return { kamera: kam, stand: z.kameraStand(position, ziel, fov), mmProPixel, bild, rechts, oben, mitte: zi, halbB: (mmProPixel * w) / 2, halbH: (mmProPixel * h) / 2 };
  }
  // Ortho: Blickrichtung wie gewählt, eingepasst auf die Hülle (in Bildachsen), Maßstab überall gleich
  const richtung = p.clone().sub(zi).normalize();
  const kamHilf = new THREE.PerspectiveCamera();
  kamHilf.up.set(0, 0, 1);
  kamHilf.position.copy(p);
  kamHilf.lookAt(zi);
  kamHilf.updateMatrixWorld();
  const rechts = new THREE.Vector3().setFromMatrixColumn(kamHilf.matrixWorld, 0).normalize();
  const oben = new THREE.Vector3().setFromMatrixColumn(kamHilf.matrixWorld, 1).normalize();
  const ids = Array.isArray(einpassen) ? (einpassen as readonly string[]) : sichtbar;
  let box = huelleVon(z, ids);
  if (box.isEmpty()) box = new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 10));
  const ecken: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) ecken.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
  let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
  for (const e of ecken) {
    const u = e.dot(rechts), v = e.dot(oben);
    umin = Math.min(umin, u), umax = Math.max(umax, u), vmin = Math.min(vmin, v), vmax = Math.max(vmax, v);
  }
  // ohne einpassen (ansicht „aktuell“): um das Ziel, so groß wie die perspektivische Sicht dort
  const passend = einpassen !== undefined;
  let halbB: number, halbH: number, mitte: THREE.Vector3;
  if (passend) {
    halbB = Math.max(((umax - umin) / 2) * RAND, 1);
    halbH = Math.max(((vmax - vmin) / 2) * RAND, 1);
    if (halbB / halbH < aspect) halbB = halbH * aspect;
    else halbH = halbB / aspect;
    const c = box.getCenter(new THREE.Vector3());
    const tiefe = c.dot(richtung);
    mitte = rechts.clone().multiplyScalar((umin + umax) / 2).add(oben.clone().multiplyScalar((vmin + vmax) / 2)).add(richtung.clone().multiplyScalar(tiefe));
  } else {
    halbH = p.distanceTo(zi) * Math.tan(THREE.MathUtils.degToRad(fov) / 2);
    halbB = halbH * aspect;
    mitte = zi.clone();
  }
  const diag = Math.max(box.getSize(new THREE.Vector3()).length(), 1);
  const abstand = diag * 2 + 100;
  const kam = new THREE.OrthographicCamera(-halbB, halbB, halbH, -halbH, 0.1, abstand * 2 + diag);
  kam.up.set(0, 0, 1);
  kam.position.copy(mitte.clone().add(richtung.clone().multiplyScalar(abstand)));
  kam.lookAt(mitte);
  kam.updateProjectionMatrix();
  kam.updateMatrixWorld();
  const mmProPixel = (2 * halbH) / h;
  const bild = (q: THREE.Vector3) => ({ x: ((q.clone().sub(mitte).dot(rechts) + halbB) / (2 * halbB)) * w, y: ((halbH - q.clone().sub(mitte).dot(oben)) / (2 * halbH)) * h });
  const stand = z.kameraStand(v3(kam.position), v3(mitte), 0);
  return { kamera: kam, stand, mmProPixel, bild, rechts, oben, mitte, halbB, halbH };
}

// ── Vorübergehende Änderungen an der Szene ───────────────────────────────────────────────────────────────

class Aufraeumen {
  private schritte: (() => void)[] = [];
  dazu(f: () => void) {
    this.schritte.push(f);
  }
  alles() {
    for (const f of this.schritte.reverse()) {
      try {
        f();
      } catch {
        // Aufräumen läuft immer zu Ende
      }
    }
    this.schritte = [];
  }
}

function linie(seg: number[], farbe: number, breite: number, w: number, h: number): LineSegments2 {
  const g = new LineSegmentsGeometry();
  g.setPositions(seg);
  const m = new LineMaterial({ color: farbe, linewidth: breite, worldUnits: false, depthTest: false, transparent: true });
  m.toneMapped = false;
  m.resolution.set(w, h);
  const l = new LineSegments2(g, m);
  l.renderOrder = 8;
  return l;
}

// Hervorhebung in der Agentenfarbe: ganze Objekte bzw. Flächen als Überzug, Kanten als Linien obenauf. Gibt die
// Linien zurück (ihre Auflösung hängt an der Kachel) und räumt über `weg` ab.
export function hervorhebungAnbringen(z: PruefbildZugang, hv: NonNullable<PruefbildOptionen["hervorheben"]>, weg: Aufraeumen | { dazu(f: () => void): void }): LineMaterial[] {
  const linien: LineMaterial[] = [];
  const ueberzug = (d: PruefbildDarstellung, index: ArrayLike<number> | null) => {
    if (!d.mesh) return;
    // eigene Attribute über denselben Zahlen: dispose() des Überzugs gibt so nur seine GL-Puffer frei, nie die des
    // Körpers (three.js entfernt beim dispose die Puffer aller Attribute der Geometrie)
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute((d.mesh.geometry.getAttribute("position") as THREE.BufferAttribute).array, 3));
    if (index) g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
    else if (d.mesh.geometry.index) g.setIndex(new THREE.BufferAttribute(d.mesh.geometry.index.array, 1));
    const m = new THREE.MeshBasicMaterial({ color: AGENT_FARBE, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    m.toneMapped = false;
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 3;
    d.gruppe.add(mesh);
    weg.dazu(() => {
      d.gruppe.remove(mesh);
      g.dispose();
      m.dispose();
    });
  };
  for (const id of hv.objekte) {
    const d = z.objekte.get(id);
    if (d) ueberzug(d, null);
  }
  for (const [id, tags] of hv.flaechen) {
    const d = z.objekte.get(id);
    if (!d?.netz) continue;
    const ix: number[] = [];
    for (const f of d.netz.flaechen) if (tags.includes(f.tag)) for (let i = f.start; i < f.start + f.anzahl; i++) ix.push(d.netz.indizes[i]!);
    if (ix.length) ueberzug(d, ix);
  }
  for (const [id, tags] of hv.kanten) {
    const d = z.objekte.get(id);
    if (!d?.kantenPolylinien) continue;
    const seg: number[] = [];
    for (const t of tags) {
      const p = d.kantenPolylinien.get(t);
      if (p) for (let i = 0; i + 5 < p.length; i += 3) seg.push(p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!, p[i + 4]!, p[i + 5]!);
    }
    if (!seg.length) continue;
    const l = linie(seg, AGENT_FARBE, 4, 1, 1);
    d.gruppe.add(l);
    linien.push(l.material);
    weg.dazu(() => {
      d.gruppe.remove(l);
      l.geometry.dispose();
      l.material.dispose();
    });
  }
  return linien;
}

// Schnitt: Clipping an allen Körper-Materialien, Rückseiten in Schnittfarbe (bei geschlossenen Körpern eine Füllung)
function schnittAnbringen(z: PruefbildZugang, s: PruefSchnitt, ids: readonly string[], weg: Aufraeumen): THREE.Plane {
  const n = new THREE.Vector3(...s.normale).normalize();
  // three.js behält, was n'·p + c ≥ 0 erfüllt: n' = −n, c = n·ursprung
  const ebene = new THREE.Plane(n.clone().negate(), n.dot(new THREE.Vector3(...s.ursprung)));
  const alt = z.renderer.localClippingEnabled;
  z.renderer.localClippingEnabled = true;
  weg.dazu(() => void (z.renderer.localClippingEnabled = alt));
  for (const id of ids) {
    const d = z.objekte.get(id);
    if (!d?.mesh || !d.gruppe.visible) continue;
    // alles in der Gruppe: Körper, Kanten und eine Hervorhebung (Überzug, Linien)
    const materialien = new Set<THREE.Material>();
    d.gruppe.traverse((x) => {
      const m = (x as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const y of Array.isArray(m) ? m : m ? [m] : []) materialien.add(y);
    });
    for (const mat of materialien) {
      const vorher = mat.clippingPlanes;
      mat.clippingPlanes = [ebene];
      mat.needsUpdate = true;
      weg.dazu(() => {
        mat.clippingPlanes = vorher;
        mat.needsUpdate = true;
      });
    }
    const fuell = new THREE.MeshBasicMaterial({ color: SCHNITT_FARBE, side: THREE.BackSide, clippingPlanes: [ebene] });
    fuell.toneMapped = false;
    const innen = new THREE.Mesh(d.mesh.geometry, fuell);
    innen.renderOrder = 2;
    d.gruppe.add(innen);
    weg.dazu(() => {
      d.gruppe.remove(innen);
      fuell.dispose();
    });
  }
  return ebene;
}

// ── 2D-Zusammensetzer ────────────────────────────────────────────────────────────────────────────────────

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function gitterZeichnen(ctx: Ctx, kw: KameraWahl, t: { x: number; y: number; w: number; h: number }) {
  const schritt = 10; // 1 cm
  const px = 1 / kw.mmProPixel;
  if (schritt * px < 4) return; // zu dicht
  const u0 = kw.mitte.dot(kw.rechts) - kw.halbB;
  const v0 = kw.mitte.dot(kw.oben) + kw.halbH;
  ctx.save();
  ctx.beginPath();
  ctx.rect(t.x, t.y, t.w, t.h);
  ctx.clip();
  ctx.lineWidth = 1;
  for (let u = Math.ceil(u0 / schritt) * schritt; u <= u0 + 2 * kw.halbB; u += schritt) {
    const x = t.x + Math.round((u - u0) * px) + 0.5;
    ctx.strokeStyle = Math.abs(u % 100) < 1e-6 ? "rgba(140, 150, 165, 0.55)" : "rgba(140, 150, 165, 0.25)";
    ctx.beginPath();
    ctx.moveTo(x, t.y);
    ctx.lineTo(x, t.y + t.h);
    ctx.stroke();
  }
  for (let v = Math.floor(v0 / schritt) * schritt; v >= v0 - 2 * kw.halbH; v -= schritt) {
    const y = t.y + Math.round((v0 - v) * px) + 0.5;
    ctx.strokeStyle = Math.abs(v % 100) < 1e-6 ? "rgba(140, 150, 165, 0.55)" : "rgba(140, 150, 165, 0.25)";
    ctx.beginPath();
    ctx.moveTo(t.x, y);
    ctx.lineTo(t.x + t.w, y);
    ctx.stroke();
  }
  ctx.restore();
}

// cm-Lineal oben (Achse rechts) und links (Achse oben), Zahlen in cm nach der gemeinsamen Teilung
function linealZeichnen(ctx: Ctx, kw: KameraWahl, t: { x: number; y: number; w: number; h: number }) {
  const OBEN = 18;
  const LINKS = 22;
  const teilung = linealTeilung(kw.mmProPixel);
  const px = 1 / kw.mmProPixel;
  const u0 = kw.mitte.dot(kw.rechts) - kw.halbB;
  const v0 = kw.mitte.dot(kw.oben) + kw.halbH;
  ctx.save();
  ctx.fillStyle = HINTERGRUND_TEXT;
  ctx.fillRect(t.x, t.y, t.w, OBEN);
  ctx.fillRect(t.x, t.y + OBEN, LINKS, t.h - OBEN);
  ctx.strokeStyle = TEXT;
  ctx.fillStyle = TEXT;
  ctx.font = "10px 'IBM Plex Mono', monospace";
  ctx.lineWidth = 1;
  const strich = (x: number, y: number, x2: number, y2: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const fein = teilung.teilMm ?? teilung.schrittMm;
  for (let u = Math.ceil(u0 / fein) * fein; u <= u0 + 2 * kw.halbB; u += fein) {
    const x = t.x + Math.round((u - u0) * px) + 0.5;
    if (x < t.x + LINKS) continue;
    const gross = Math.abs(u / teilung.schrittMm - Math.round(u / teilung.schrittMm)) < 1e-6;
    strich(x, t.y + OBEN, x, t.y + OBEN - (gross ? 8 : 4));
    if (gross) ctx.fillText(cmTextStellen(u, teilung.stellen), x + 2, t.y + 10);
  }
  for (let v = Math.floor(v0 / fein) * fein; v >= v0 - 2 * kw.halbH; v -= fein) {
    const y = t.y + Math.round((v0 - v) * px) + 0.5;
    if (y < t.y + OBEN) continue;
    const gross = Math.abs(v / teilung.schrittMm - Math.round(v / teilung.schrittMm)) < 1e-6;
    strich(t.x + LINKS, y, t.x + LINKS - (gross ? 8 : 4), y);
    if (gross) {
      ctx.save();
      ctx.translate(t.x + 10, y - 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(cmTextStellen(v, teilung.stellen), 0, 0);
      ctx.restore();
    }
  }
  ctx.fillText("cm", t.x + 2, t.y + 10);
  ctx.restore();
}

const zahl = (v: number) => komma(String(Math.round(v * 100) / 100));

// Hüllmaße je Objekt: Rahmen um die projizierte Hülle und „B × T × H mm“ darüber; Namen in die Mitte
// Rahmen je Objekt in Kachel-Pixeln und seine Weltmaße – gemessen in der Lage der Aufnahme (Gelenk gedreht), bevor
// teil.alles() sie zurückstellt
interface Beschriftung {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  groesse: [number, number, number];
}
function beschriftungenMessen(z: PruefbildZugang, kw: KameraWahl, ids: readonly string[]): Beschriftung[] {
  const aus: Beschriftung[] = [];
  for (const id of ids) {
    const d = z.objekte.get(id);
    if (!d?.gruppe.visible || d.art === "ebene") continue;
    const box = new THREE.Box3().setFromObject(d.gruppe);
    if (box.isEmpty()) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const q = kw.bild(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
      x0 = Math.min(x0, q.x), y0 = Math.min(y0, q.y), x1 = Math.max(x1, q.x), y1 = Math.max(y1, q.y);
    }
    const s = box.getSize(new THREE.Vector3());
    aus.push({ id, x0, y0, x1, y1, groesse: [s.x, s.y, s.z] });
  }
  return aus;
}

// Hüllmaße je Objekt: Rahmen um die projizierte Hülle und „B × T × H mm“ darüber; Namen in die Mitte
function objekteBeschriften(ctx: Ctx, t: { x: number; y: number; w: number; h: number }, liste: readonly Beschriftung[], o: PruefbildOptionen) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(t.x, t.y, t.w, t.h);
  ctx.clip();
  ctx.font = "600 11px 'IBM Plex Sans', sans-serif";
  for (const { id, x0, y0, x1, y1, groesse: s } of liste) {
    if (o.masse) {
      ctx.strokeStyle = "rgba(139, 92, 246, 0.9)";
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(t.x + x0 + 0.5, t.y + y0 + 0.5, x1 - x0, y1 - y0);
      ctx.setLineDash([]);
      const text = `${zahl(s[0])} × ${zahl(s[1])} × ${zahl(s[2])} mm`;
      const b = ctx.measureText(text).width + 8;
      ctx.fillStyle = HINTERGRUND_TEXT;
      ctx.fillRect(t.x + x0, t.y + Math.max(0, y0 - 16), b, 15);
      ctx.fillStyle = TEXT;
      ctx.fillText(text, t.x + x0 + 4, t.y + Math.max(11, y0 - 5));
    }
    if (o.beschriftung) {
      const name = o.namen?.get(id) ?? id;
      const b = ctx.measureText(name).width + 8;
      const cx = t.x + (x0 + x1) / 2 - b / 2;
      const cy = t.y + (y0 + y1) / 2;
      ctx.fillStyle = HINTERGRUND_TEXT;
      ctx.fillRect(cx, cy - 10, b, 15);
      ctx.fillStyle = TEXT;
      ctx.fillText(name, cx + 4, cy + 1);
    }
  }
  ctx.restore();
}

async function pngAus(leinwand: OffscreenCanvas | HTMLCanvasElement): Promise<Uint8Array> {
  const blob =
    leinwand instanceof HTMLCanvasElement
      ? await new Promise<Blob>((ok, nein) => leinwand.toBlob((x) => (x ? ok(x) : nein(new Error(tr("PNG ließ sich nicht erzeugen")))), "image/png"))
      : await leinwand.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}

// ── Aufnahme ─────────────────────────────────────────────────────────────────────────────────────────────

export async function pruefbildAufnehmen(z: PruefbildZugang, o: PruefbildOptionen): Promise<{ png: Uint8Array; breite: number; hoehe: number; kacheln: PruefKachelBild[]; warnungen: string[] }> {
  const b = Math.max(1, Math.round(o.breite));
  const h = Math.max(1, Math.round(o.hoehe));
  const lagen = kachelLage(o.kacheln.length, b, h);
  const rgba = new Uint8ClampedArray(b * h * 4);
  const r = z.renderer;
  const gl = r.getContext();
  const warnungen: string[] = [];
  const weg = new Aufraeumen();
  const alt = { verhaeltnis: r.getPixelRatio(), groesse: r.getSize(new THREE.Vector2()), bett: z.bett.visible, gizmo: z.gizmo.visible, fang: z.fangLinien.visible };
  const kacheln: PruefKachelBild[] = [];
  const wahlen: KameraWahl[] = [];
  const beschriftungen: Beschriftung[][] = [];
  let sichtbar: string[] = [];
  try {
    // Hover, Fang-Hilfslinien und Gizmo aus; die Auswahl des Nutzers nur auf Wunsch (Standard aus)
    weg.dazu(z.hoverLeeren());
    z.fangLinien.visible = false;
    z.gizmo.visible = false;
    z.bett.visible = o.bett !== false;
    if (o.auswahlZeigen !== true) {
      const h0 = z.hervorhebung();
      z.hervorhebungSetzen({ objekte: new Set(), flaechen: new Map(), kanten: new Map() });
      weg.dazu(() => z.hervorhebungSetzen(h0));
    }
    // Sichtbarkeit: nur, ausblenden, durchsichtig
    const sichtbarVorher = new Map([...z.objekte].map(([id, d]) => [id, d.gruppe.visible] as const));
    weg.dazu(() => {
      for (const [id, v] of sichtbarVorher) {
        const d = z.objekte.get(id);
        if (d) d.gruppe.visible = v;
      }
    });
    const nur = o.nur && new Set(o.nur);
    for (const [id, d] of z.objekte) if ((nur && !nur.has(id)) || o.ausblenden?.includes(id)) d.gruppe.visible = false;
    for (const id of o.durchsichtig ?? []) {
      const d = z.objekte.get(id);
      const m = d?.mesh?.material as THREE.MeshStandardMaterial | undefined;
      if (!m) continue;
      const vorher = { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite };
      Object.assign(m, { transparent: true, opacity: 0.28, depthWrite: false });
      m.needsUpdate = true;
      weg.dazu(() => {
        Object.assign(m, vorher);
        m.needsUpdate = true;
      });
    }
    sichtbar = [...z.objekte].filter(([, d]) => d.gruppe.visible && d.art !== "ebene").map(([id]) => id);
    const linienHv = o.hervorheben ? hervorhebungAnbringen(z, o.hervorheben, weg) : [];
    if ((o.lineal || o.gitter) && o.projektion !== "ortho") warnungen.push(tr("Lineal und Gitter gibt es nur in ortho – weggelassen"));
    r.setPixelRatio(1);
    z.alleZeigen?.();
    for (let i = 0; i < o.kacheln.length; i++) {
      const k = o.kacheln[i]!;
      const t = lagen[i]!;
      if (t.w < 1 || t.h < 1) continue;
      const teil = new Aufraeumen();
      try {
        // Gelenk (je Kachel oder fürs ganze Bild): Platzierungen nur für diese Aufnahme
        for (const d0 of k.drehungen ?? o.drehungen ?? []) {
          const d = z.objekte.get(d0.id);
          if (!d) continue;
          const vorher = d.gruppe.matrix.clone();
          d.gruppe.matrix.fromArray(d0.matrix);
          d.gruppe.matrixWorldNeedsUpdate = true;
          teil.dazu(() => {
            d.gruppe.matrix.copy(vorher);
            d.gruppe.matrixWorldNeedsUpdate = true;
          });
        }
        const s = k.schnitt ?? o.schnitt;
        if (s) schnittAnbringen(z, s, sichtbar, teil);
        r.setSize(t.w, t.h, false);
        for (const m of [...z.linienMaterialien, ...linienHv]) m.resolution.set(t.w, t.h);
        const kw = kameraWaehlen(z, k, o, t.w, t.h, sichtbar);
        wahlen.push(kw);
        r.setRenderTarget(null);
        r.clear();
        r.render(z.szene, kw.kamera);
        if (o.wuerfel) {
          const w = new ViewHelper(kw.kamera, r.domElement);
          w.location = { left: Math.max(0, t.w - 128), top: null, right: 0, bottom: 0 };
          w.render(r);
          w.dispose();
        }
        const zeilen = new Uint8Array(t.w * t.h * 4);
        gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, zeilen);
        for (let y = 0; y < t.h; y++) rgba.set(zeilen.subarray((t.h - 1 - y) * t.w * 4, (t.h - y) * t.w * 4), ((t.y + y) * b + t.x) * 4); // GL zählt von unten
        kacheln.push({ ...(k.ansicht && { ansicht: k.ansicht }), projektion: o.projektion, kamera: kw.stand, mmProPixel: Math.round(kw.mmProPixel * 1e6) / 1e6, x: t.x, y: t.y, breite: t.w, hoehe: t.h });
        beschriftungen.push(o.masse || o.beschriftung ? beschriftungenMessen(z, kw, sichtbar) : []);
      } finally {
        teil.alles();
      }
    }
  } finally {
    weg.alles();
    r.setPixelRatio(alt.verhaeltnis);
    r.setSize(alt.groesse.x, alt.groesse.y, false);
    for (const m of z.linienMaterialien) m.resolution.set(z.container.clientWidth || 1, z.container.clientHeight || 1);
    z.bett.visible = alt.bett;
    z.gizmo.visible = alt.gizmo;
    z.fangLinien.visible = alt.fang;
    if (!z.beendet()) z.zeichnen();
  }
  // 2D: Trennlinien und Namen der Kacheln, Gitter, Lineal, Maße, Beschriftung
  const leinwand = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(b, h) : Object.assign(document.createElement("canvas"), { width: b, height: h });
  const ctx = leinwand.getContext("2d") as Ctx | null;
  if (!ctx) throw new Error(tr("Kein 2D-Kontext für das PNG"));
  ctx.putImageData(new ImageData(rgba, b, h), 0, 0);
  for (let i = 0; i < kacheln.length; i++) {
    const t = lagen[i]!;
    const kw = wahlen[i]!;
    const ortho = o.projektion === "ortho";
    if (o.gitter && ortho) gitterZeichnen(ctx, kw, { x: t.x, y: t.y, w: t.w, h: t.h });
    if (o.masse || o.beschriftung) objekteBeschriften(ctx, { x: t.x, y: t.y, w: t.w, h: t.h }, beschriftungen[i] ?? [], o);
    if (o.lineal && ortho) linealZeichnen(ctx, kw, { x: t.x, y: t.y, w: t.w, h: t.h });
  }
  if (kacheln.length > 1) {
    ctx.fillStyle = "#3a434f";
    for (const t of lagen) {
      if (t.x > 0) ctx.fillRect(t.x, t.y, 1, t.h);
      if (t.y > 0) ctx.fillRect(t.x, t.y, t.w, 1);
    }
  }
  ctx.font = "600 13px 'IBM Plex Sans', sans-serif";
  ctx.fillStyle = "rgba(205, 211, 220, 0.9)";
  o.kacheln.forEach((k, i) => {
    if (k.name && lagen[i]) ctx.fillText(k.name, lagen[i]!.x + 10 + (o.lineal && o.projektion === "ortho" ? 22 : 0), lagen[i]!.y + 20 + (o.lineal && o.projektion === "ortho" ? 18 : 0));
  });
  return { png: await pngAus(leinwand), breite: b, hoehe: h, kacheln, warnungen };
}
