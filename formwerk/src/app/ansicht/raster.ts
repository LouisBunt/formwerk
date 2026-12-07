// Unendliches Raster am Boden: ersetzt das Druckbett. Ein Quad bei Z = 0 (Radius RASTER_WEITE × Kameraabstand,
// folgt dem Ziel auf ganze 10 cm gerundet) mit einem Shader: Linien in Pixelbreite über fwidth, keine Geometrie je Zoom.
// 1 Kästchen = 1 cm; misst ein Kästchen unter 8 px, steigt das Raster um Faktor 10 (10 cm, 1 m …). Jede Linienschar
// (Abstand a) hat die Stärke g(a · px/mm) = clamp(log10(px/8)/2, 0, 1): 0 bei 8 px, ½ bei 80 px, 1 ab 800 px. Beim
// Stufenwechsel (das 1-cm-Kästchen unterschreitet 8 px) hat die wegfallende Schar genau Stärke 0 und die übrigen
// behalten ihre – das Raster blendet stetig über. Je Bildpunkt rechnet der Shader seinen eigenen Maßstab (fwidth):
// in der Perspektive steigt das Raster nach hinten von selbst, weit weg verblasst es. Die Achsen X (rot) und Y (grün)
// durch den Ursprung zeichnet derselbe Shader, auch wenn das Raster aus ist. Blick von unten: 30 %.
// Zum Horizont hin blendet es über den Blickwinkel aus (streifender Blick → 0), nicht über eine feste Kante; die
// Kamera reicht dafür mit (sichtTiefe) – sonst endete das Raster in der Schrägsicht als schwarzer Vorhang.
//
// Rein (ohne three.js) sind rasterStufe, linienStaerke und rasterText – Statusleiste und raster-test.ts nutzen sie.

import * as THREE from "three";
import { gebiet } from "../../sprache/sprache.ts";

export const RASTER_FEIN = 10; // mm – 1 Kästchen = 1 cm
export const RASTER_MIN_PX = 8; // darunter steigt das Raster um Faktor 10
export const VON_UNTEN = 0.3; // Dämpfung beim Blick von unten (Z < 0)
export const RASTER_WEITE = 200; // Rasterradius in Kameraabständen – reicht in der Schrägsicht bis zum Horizont

// Nah- und Fernebene der Kamera bei `abstand` (mm) zum Ziel: fern deckt das ganze Raster, nah wächst mit, damit die
// Tiefe auf Abstand des Ziels genau bleibt (nah/fern ≈ 1 : 300 000, nah nie unter 0,1 mm)
export function sichtTiefe(abstand: number): { nah: number; fern: number } {
  const a = Number.isFinite(abstand) && abstand > 0 ? abstand : 1;
  return { nah: Math.min(Math.max(a / 1000, 0.1), 100), fern: Math.max(20000, 1.5 * RASTER_WEITE * a) };
}

// Stärke einer Linienschar mit Kästchen von `px` Pixeln (0 … 1)
export const staerke = (px: number) => Math.min(1, Math.max(0, Math.log10(Math.max(px, 1e-12) / RASTER_MIN_PX) / 2));

// Feinste sichtbare Stufe bei `pxJeMm` (am Ziel): Schritt in mm und die Stärke ihrer Linien (Überblendung)
export function rasterStufe(pxJeMm: number): { schritt: number; mischung: number } {
  let schritt = RASTER_FEIN;
  if (!(pxJeMm > 0) || !Number.isFinite(pxJeMm)) return { schritt, mischung: 0 };
  while (schritt * pxJeMm < RASTER_MIN_PX - 1e-9 && schritt < 1e9) schritt *= 10;
  return { schritt, mischung: staerke(schritt * pxJeMm) };
}

// Stärke der Linien im Abstand `abstand` (mm, Vielfaches von 1 cm) – 0, wenn die Schar unter der feinsten Stufe liegt
export function linienStaerke(pxJeMm: number, abstand: number): number {
  const { schritt } = rasterStufe(pxJeMm);
  return abstand < schritt - 1e-9 ? 0 : staerke(abstand * pxJeMm);
}

// „Raster 1 cm“, „10 cm“, „1 m“, „10 m“ – für die Statusleiste
export function rasterText(schritt: number): string {
  return schritt >= 1000 ? `${(schritt / 1000).toLocaleString(gebiet())} m` : `${(schritt / 10).toLocaleString(gebiet())} cm`;
}

const VERTEX = /* glsl */ `
varying vec3 vWelt;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWelt = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// Abstand zur nächsten Linie einer Schar in Pixeln (je Richtung über fwidth), daraus die Deckung einer 1-px-Linie
const FRAGMENT = /* glsl */ `
uniform vec3 farbeFein;
uniform vec3 farbeGrob;
uniform vec3 farbeX;
uniform vec3 farbeY;
uniform float rasterAn;
uniform float daempfung;
uniform vec3 mitte;
uniform float reichweite;
varying vec3 vWelt;
float deckung(vec2 p, vec2 d, float a) {
  vec2 g = abs(fract(p / a - 0.5) - 0.5) * a / max(d, vec2(1e-6));
  return 1.0 - min(min(g.x, g.y), 1.0);
}
float staerke(float px) { return clamp(log(max(px, 1e-6) / ${RASTER_MIN_PX.toFixed(1)}) / log(10.0) / 2.0, 0.0, 1.0); }
void main() {
  vec2 p = vWelt.xy;
  vec2 d = fwidth(p);
  float mmJePx = max(max(d.x, d.y), 1e-6);
  // feinste Stufe: kleinster Schritt 10^k cm mit ≥ 8 px
  float k = max(0.0, ceil(log(${RASTER_MIN_PX.toFixed(1)} * mmJePx / ${RASTER_FEIN.toFixed(1)}) / log(10.0) - 1e-4));
  float a0 = ${RASTER_FEIN.toFixed(1)} * pow(10.0, k);
  float s0 = staerke(a0 / mmJePx), s1 = staerke(10.0 * a0 / mmJePx), s2 = staerke(100.0 * a0 / mmJePx);
  float l0 = deckung(p, d, a0) * s0, l1 = deckung(p, d, 10.0 * a0) * s1, l2 = deckung(p, d, 100.0 * a0) * s2;
  float l = max(l0, max(l1, l2));
  float ton = l2 >= max(l0, l1) ? s2 : l1 >= l0 ? s1 : s0;
  vec3 farbe = mix(farbeFein, farbeGrob, ton);
  float alpha = l * (0.45 + 0.55 * ton) * rasterAn;
  // Achsen: 1,5 px, immer
  float ax = 1.0 - min(abs(p.y) / (1.5 * max(d.y, 1e-6)), 1.0);
  float ay = 1.0 - min(abs(p.x) / (1.5 * max(d.x, 1e-6)), 1.0);
  if (ax > 0.0 || ay > 0.0) {
    farbe = ax >= ay ? farbeX : farbeY;
    alpha = max(alpha, max(ax, ay));
  }
  float weg = 1.0 - smoothstep(0.45 * reichweite, reichweite, length(vWelt.xy - mitte.xy));
  // streifender Blick (Horizont): weich aus statt Moiré
  float steil = abs(normalize(cameraPosition - vWelt).z);
  alpha *= weg * daempfung * smoothstep(0.0, 0.08, steil);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(farbe, alpha);
}`;

export interface RasterFarben {
  fein: number;
  grob: number;
  achseX: number;
  achseY: number;
}

// Das Raster-Quad (1 × 1, wird je Bild skaliert). Durchsichtig, ohne Tiefenschreiben; ein Polygon-Versatz lässt
// Körperflächen auf Z = 0 vorn liegen.
export function rasterNetz(f: RasterFarben): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      farbeFein: { value: new THREE.Color(f.fein) },
      farbeGrob: { value: new THREE.Color(f.grob) },
      farbeX: { value: new THREE.Color(f.achseX) },
      farbeY: { value: new THREE.Color(f.achseY) },
      rasterAn: { value: 1 },
      daempfung: { value: 1 },
      mitte: { value: new THREE.Vector3() },
      reichweite: { value: 10000 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const netz = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
  netz.renderOrder = -1;
  netz.userData.raster = true;
  netz.frustumCulled = false;
  return netz;
}

// Je Bild: Lage (Ziel auf ganze 10 cm gerundet, Z = 0), Größe 2 · RASTER_WEITE × Kameraabstand, Schalter und Dämpfung
export function rasterNachfuehren(netz: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>, o: { ziel: THREE.Vector3; abstand: number; vonUnten: boolean; rasterAn: boolean }) {
  const groesse = Math.max(2000, 2 * RASTER_WEITE * o.abstand);
  netz.position.set(Math.round(o.ziel.x / 100) * 100, Math.round(o.ziel.y / 100) * 100, 0);
  netz.scale.set(groesse, groesse, 1);
  const u = netz.material.uniforms;
  u.rasterAn.value = o.rasterAn ? 1 : 0;
  u.daempfung.value = o.vonUnten ? VON_UNTEN : 1;
  (u.mitte.value as THREE.Vector3).set(o.ziel.x, o.ziel.y, 0);
  u.reichweite.value = groesse / 2;
}

export function rasterFarbenSetzen(netz: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>, f: RasterFarben) {
  const u = netz.material.uniforms;
  (u.farbeFein.value as THREE.Color).setHex(f.fein);
  (u.farbeGrob.value as THREE.Color).setHex(f.grob);
  (u.farbeX.value as THREE.Color).setHex(f.achseX);
  (u.farbeY.value as THREE.Color).setHex(f.achseY);
}
