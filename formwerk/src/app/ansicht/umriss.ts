// Umriss (Silhouette) für Hover und Auswahl (greifen-synthese.md §3.2, Gr7) – zwei Durchgänge, ohne EffectComposer
// und OutlinePass:
// 1. Maske: die überfahrenen bzw. gewählten Körper in ein eigenes Ziel (4× MSAA, Größe des Zeichenpuffers) – Hover
//    rot, Auswahl grün, beides gelb. Die Körper bekommen dafür kurz ein Maskenmaterial und die Ebene EBENE_UMRISS;
//    die Kamera sieht nur diese Ebene (die Lichter der Szene liegen auch darauf, siehe ansicht2.ts). Die übrige
//    Szene verdeckt nichts: der Umriss zeigt den ganzen Körper.
// 2. Kanten: ein Vollbild-Dreieck (per Schere auf die Bildschirmhülle der Körper begrenzt) sucht im Umkreis von
//    `breite` Pixeln Maskenpixel; außerhalb des Körpers entsteht der Umriss, alpha-gemischt auf das fertige
//    Hauptbild – vor Gizmo und Ansichtswürfel.
// Läuft nur, wenn Hover oder Auswahl nicht leer sind; bildAufnehmen zeichnet ihn nie. Die GPU-Zeit misst
// EXT_disjoint_timer_query_webgl2, wo es das gibt (sonst null).

import * as THREE from "three";

export const EBENE_UMRISS = 1; // three.js-Ebene nur für die Maske (Ebene 0 bleibt an: Strahl und Hauptbild wie immer)
export const UMRISS_BREITE = 2; // CSS-Pixel

const ECKEN_VS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// 8 Richtungen auf zwei Ringen (breite, breite/2): genug für 2–4 px, 17 Abtastungen je Pixel
const ECKEN_FS = /* glsl */ `
uniform sampler2D tMaske;
uniform vec2 texel;
uniform float breite;
uniform vec3 farbeHover;
uniform vec3 farbeAuswahl;
varying vec2 vUv;
const vec2 R[8] = vec2[8](vec2(1.0, 0.0), vec2(0.7071, 0.7071), vec2(0.0, 1.0), vec2(-0.7071, 0.7071), vec2(-1.0, 0.0), vec2(-0.7071, -0.7071), vec2(0.0, -1.0), vec2(0.7071, -0.7071));
void main() {
  vec2 innen = texture2D(tMaske, vUv).rg;
  vec2 umkreis = innen;
  for (int i = 0; i < 8; i++) {
    umkreis = max(umkreis, texture2D(tMaske, vUv + R[i] * breite * texel).rg);
    umkreis = max(umkreis, texture2D(tMaske, vUv + R[i] * (0.5 * breite) * texel).rg);
  }
  vec2 rand = clamp(umkreis - innen, 0.0, 1.0);
  float a = max(rand.r, rand.g);
  if (a < 0.004) discard;
  gl_FragColor = vec4(rand.g >= rand.r ? farbeAuswahl : farbeHover, a);
  #include <colorspace_fragment>
}`;

// GPU-Zeit eines Abschnitts, ohne zu warten: eine Abfrage zur Zeit, das Ergebnis kommt einige Bilder später
class GpuUhr {
  private gl: WebGL2RenderingContext | null;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private abfrage: WebGLQuery | null = null;
  private laeuft = false;
  private werte: number[] = [];

  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.gl = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? gl : null;
    this.ext = (this.gl?.getExtension("EXT_disjoint_timer_query_webgl2") as GpuUhr["ext"]) ?? null;
  }

  get verfuegbar() {
    return this.ext !== null;
  }

  // Median der letzten Messungen in ms (null ohne Messung)
  get ms(): number | null {
    if (!this.werte.length) return null;
    const s = [...this.werte].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  abholen() {
    const { gl, ext, abfrage } = this;
    if (!gl || !ext || !abfrage || this.laeuft) return;
    if (!gl.getQueryParameter(abfrage, gl.QUERY_RESULT_AVAILABLE)) return;
    if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      this.werte.push((gl.getQueryParameter(abfrage, gl.QUERY_RESULT) as number) / 1e6);
      if (this.werte.length > 31) this.werte.shift();
    }
    gl.deleteQuery(abfrage);
    this.abfrage = null;
  }

  start() {
    const { gl, ext } = this;
    if (!gl || !ext || this.abfrage) return;
    this.abfrage = gl.createQuery();
    if (!this.abfrage) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, this.abfrage);
    this.laeuft = true;
  }

  stop() {
    if (!this.laeuft || !this.gl || !this.ext) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.laeuft = false;
  }

  entsorgen() {
    if (this.laeuft) this.stop();
    if (this.abfrage) this.gl?.deleteQuery(this.abfrage);
    this.abfrage = null;
  }
}

export interface UmrissZiele {
  hover: readonly THREE.Mesh[];
  auswahl: readonly THREE.Mesh[];
}

export interface UmrissStand {
  aktiv: boolean; // im letzten Bild gezeichnet
  hover: number; // Körper in der Maske
  auswahl: number;
  bilder: number; // gezeichnete Bilder seit dem Start (Tests)
  gpuMs: number | null; // Median der GPU-Zeit (Maske + Kanten), null ohne Zeitmesser
}

const sichtbar = (o: THREE.Object3D): boolean => {
  for (let x: THREE.Object3D | null = o; x; x = x.parent) if (!x.visible) return false;
  return true;
};

export class Umriss {
  private ziel: THREE.WebGLRenderTarget;
  private masken: { hover: THREE.MeshBasicMaterial; auswahl: THREE.MeshBasicMaterial; beide: THREE.MeshBasicMaterial };
  private ecken: THREE.ShaderMaterial;
  private dreieck: THREE.Mesh;
  private kamera2d = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private uhr: GpuUhr | null = null;
  private stand: UmrissStand = { aktiv: false, hover: 0, auswahl: 0, bilder: 0, gpuMs: null };
  private v4 = new THREE.Vector4();
  private box = new THREE.Box3();
  private vp = new THREE.Matrix4();

  constructor() {
    this.ziel = new THREE.WebGLRenderTarget(1, 1, { samples: 4, depthBuffer: true, stencilBuffer: false });
    this.ziel.texture.name = "umriss-maske";
    // Die Tiefe braucht nur das Zeichnen der Maske (Überdeckung Hover/Auswahl); sie mit aufzulösen kostete bei
    // 1920 × 1080 rund 0,3 ms GPU – ohne: 0,32 ms (Körper mittelgroß) bis 0,65 ms (Körper füllt das Bild), gemessen
    // 21.10.2026 auf Louis' RX 6700 XT (Electron, ANGLE/Vulkan) mit EXT_disjoint_timer_query
    this.ziel.resolveDepthBuffer = false;
    const maske = (farbe: number) => new THREE.MeshBasicMaterial({ color: farbe, side: THREE.DoubleSide, toneMapped: false });
    this.masken = { hover: maske(0xff0000), auswahl: maske(0x00ff00), beide: maske(0xffff00) };
    this.ecken = new THREE.ShaderMaterial({
      uniforms: {
        tMaske: { value: this.ziel.texture },
        texel: { value: new THREE.Vector2(1, 1) },
        breite: { value: UMRISS_BREITE },
        farbeHover: { value: new THREE.Color() },
        farbeAuswahl: { value: new THREE.Color() },
      },
      vertexShader: ECKEN_VS,
      fragmentShader: ECKEN_FS,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.dreieck = new THREE.Mesh(g, this.ecken);
    this.dreieck.frustumCulled = false;
  }

  farbenSetzen(hover: number, auswahl: number) {
    (this.ecken.uniforms.farbeHover.value as THREE.Color).setHex(hover);
    (this.ecken.uniforms.farbeAuswahl.value as THREE.Color).setHex(auswahl);
  }

  zustand(): UmrissStand {
    return { ...this.stand, gpuMs: this.uhr?.ms ?? null };
  }

  // Bildschirmhülle der Körper in CSS-Pixeln (Ursprung unten links, wie setScissor), null = ganzes Bild
  private huelle(meshes: readonly THREE.Mesh[], kamera: THREE.Camera, b: number, h: number, rand: number): { x: number; y: number; w: number; h: number } | null {
    this.vp.multiplyMatrices(kamera.projectionMatrix, kamera.matrixWorldInverse);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const m of meshes) {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      this.box.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld);
      for (let i = 0; i < 8; i++) {
        const v = this.v4.set(i & 1 ? this.box.max.x : this.box.min.x, i & 2 ? this.box.max.y : this.box.min.y, i & 4 ? this.box.max.z : this.box.min.z, 1).applyMatrix4(this.vp);
        if (v.w <= 1e-6) return null; // Ecke hinter der Kamera: Projektion unbrauchbar
        const x = ((v.x / v.w + 1) / 2) * b, y = ((v.y / v.w + 1) / 2) * h;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
    x0 = Math.max(0, Math.floor(x0 - rand));
    y0 = Math.max(0, Math.floor(y0 - rand));
    x1 = Math.min(b, Math.ceil(x1 + rand));
    y1 = Math.min(h, Math.ceil(y1 + rand));
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  // Zeichnet den Umriss über das gerade gezeichnete Hauptbild (Zielpuffer null; Matrizen sind damit aktuell).
  // false: nichts zu zeichnen.
  zeichnen(r: THREE.WebGLRenderer, szene: THREE.Scene, kamera: THREE.Camera, z: UmrissZiele): boolean {
    const hover = z.hover.filter(sichtbar), auswahl = z.auswahl.filter(sichtbar);
    this.stand.hover = hover.length;
    this.stand.auswahl = auswahl.length;
    this.stand.aktiv = false;
    if (hover.length === 0 && auswahl.length === 0) return false;
    const groesse = r.getSize(new THREE.Vector2());
    const alle = [...new Set([...hover, ...auswahl])];
    const schere = this.huelle(alle, kamera, groesse.x, groesse.y, UMRISS_BREITE + 2);
    if (schere && (schere.w === 0 || schere.h === 0)) return false; // ganz außerhalb des Bildes
    this.uhr ??= new GpuUhr(r.getContext());
    this.uhr.abholen();
    this.uhr.start();
    try {
      this.maskeUndKanten(r, szene, kamera, hover, auswahl, alle, schere, groesse);
    } finally {
      this.uhr.stop(); // auch nach einem Fehler: eine offene Zeitmessung blockierte jede weitere
    }
    this.stand.aktiv = true;
    this.stand.bilder++;
    return true;
  }

  private maskeUndKanten(r: THREE.WebGLRenderer, szene: THREE.Scene, kamera: THREE.Camera, hover: THREE.Mesh[], auswahl: THREE.Mesh[], alle: THREE.Mesh[], schere: { x: number; y: number; w: number; h: number } | null, groesse: THREE.Vector2) {
    const puffer = r.getDrawingBufferSize(new THREE.Vector2());
    if (this.ziel.width !== puffer.x || this.ziel.height !== puffer.y) this.ziel.setSize(puffer.x, puffer.y);
    const verhaeltnis = r.getPixelRatio();
    (this.ecken.uniforms.texel.value as THREE.Vector2).set(1 / puffer.x, 1 / puffer.y);
    this.ecken.uniforms.breite.value = UMRISS_BREITE * verhaeltnis;

    // 1. Maske
    const imHover = new Set(hover), inAuswahl = new Set(auswahl);
    const gemerkt = alle.map((m) => [m, m.material] as const);
    const altEbenen = kamera.layers.mask;
    const altFarbe = r.getClearColor(new THREE.Color()), altAlpha = r.getClearAlpha();
    const altZiel = r.getRenderTarget();
    try {
      for (const m of alle) {
        m.material = imHover.has(m) && inAuswahl.has(m) ? this.masken.beide : imHover.has(m) ? this.masken.hover : this.masken.auswahl;
        m.layers.enable(EBENE_UMRISS);
      }
      kamera.layers.set(EBENE_UMRISS);
      r.setRenderTarget(this.ziel);
      r.setClearColor(0x000000, 0);
      r.clear(true, true, false);
      r.render(szene, kamera);
    } finally {
      for (const [m, mat] of gemerkt) {
        m.material = mat;
        m.layers.disable(EBENE_UMRISS);
      }
      kamera.layers.mask = altEbenen;
      r.setRenderTarget(altZiel);
      r.setClearColor(altFarbe, altAlpha);
    }

    // 2. Kanten aufs Hauptbild
    const scherAlt = r.getScissorTest();
    try {
      if (schere) {
        r.setScissorTest(true);
        r.setScissor(schere.x, schere.y, schere.w, schere.h);
      }
      r.render(this.dreieck, this.kamera2d);
    } finally {
      r.setScissorTest(scherAlt);
      if (schere) r.setScissor(0, 0, groesse.x, groesse.y);
    }
  }

  // Schnitt (F14): die Maske schneidet wie das Modell, sonst stünde der Umriss um den weggeschnittenen Teil
  ebeneSetzen(ebene: THREE.Plane | null) {
    const liste = ebene ? [ebene] : null;
    for (const m of Object.values(this.masken)) if (m.clippingPlanes !== liste) m.clippingPlanes = liste;
  }

  entsorgen() {
    this.uhr?.entsorgen();
    this.ziel.dispose();
    for (const m of Object.values(this.masken)) m.dispose();
    this.ecken.dispose();
    this.dreieck.geometry.dispose();
  }
}
