// Vorschau des Bild-Reliefs (v1): eigener kleiner three.js-Canvas als Überlagerung unten links in der Ansicht,
// solange „relief.bild“ ein Bild hat (reliefVorschau aus stand.ts). Rechnet nach Regler-Ruhe (RUHE_MS) mit höchstens
// VORSCHAU_BUDGET Dreiecken neu – Farbsimulation aus simulation.ts: unten die Basisfarbe bis zur Wechselhöhe, darüber
// das obere Filament, von oben der Grauton über dessen Dicke (bzw. Lithophan im Gegenlicht). Keine Kern-Aufrufe.
// Ziehen dreht, Rad zoomt, Doppelklick setzt zurück; „Draufsicht“ zeigt das Druckbild ohne Schattierung.
// Eingehängt in App2.tsx (Ansichtsbereich2) – Farben nur über Tokens bzw. die Druckfarben der Simulation.

import { useEffect, useRef, useState } from "preact/hooks";
import * as THREE from "three";
import { planen, type ReliefPlan } from "./plan.ts";
import { FARBE_DUNKEL, FARBE_HELL, FARBE_LICHT, type Rgb, vorschauGeometrie } from "./simulation.ts";
import { reliefVorschau, VORSCHAU_BUDGET, type VorschauStand } from "./stand.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const RUHE_MS = 300; // Regler-Ruhe vor dem Neuberechnen (Zielbereich 250–350 ms)
type Ansicht = "3d" | "oben";

const css = (c: Rgb) => `rgb(${c.map((x) => Math.round(x * 255)).join(",")})`;
const zahl = (v: number, s = 2) => v.toLocaleString(gebiet(), { maximumFractionDigits: s });

// three.js-Teil ohne Preact: Renderer, zwei Kameras, ein Netz, Drehen/Zoomen, Zeichnen nur bei Bedarf
class Welt {
  readonly renderer: THREE.WebGLRenderer;
  readonly szene = new THREE.Scene();
  readonly perspektive = new THREE.PerspectiveCamera(35, 4 / 3, 0.1, 20000);
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
  readonly material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  netz: THREE.Mesh | null = null;
  ansicht: Ansicht = "3d";
  azimut = -0.45;
  erhebung = 0.95; // rad über der Bettebene
  zoom = 1;
  groesse: [number, number, number] = [100, 100, 3];
  private ziehen: { x: number; y: number; az: number; el: number } | null = null;
  private readonly aufraeumen: (() => void)[] = [];

  constructor(leinwand: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas: leinwand, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const grund = getComputedStyle(document.documentElement).getPropertyValue("--void").trim() || "#080a0d";
    this.renderer.setClearColor(new THREE.Color(grund));
    this.perspektive.up.set(0, 0, 1);
    this.ortho.up.set(0, 1, 0);
    const an = <K extends keyof HTMLElementEventMap>(art: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      leinwand.addEventListener(art, f, o);
      this.aufraeumen.push(() => leinwand.removeEventListener(art, f, o));
    };
    an("pointerdown", (e) => {
      if (this.ansicht !== "3d") return;
      leinwand.setPointerCapture(e.pointerId);
      this.ziehen = { x: e.clientX, y: e.clientY, az: this.azimut, el: this.erhebung };
    });
    an("pointermove", (e) => {
      if (!this.ziehen) return;
      this.azimut = this.ziehen.az - (e.clientX - this.ziehen.x) * 0.01;
      this.erhebung = Math.min(1.5, Math.max(0.12, this.ziehen.el + (e.clientY - this.ziehen.y) * 0.01));
      this.zeichnen();
    });
    const los = () => (this.ziehen = null);
    an("pointerup", los);
    an("pointercancel", los);
    an(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoom = Math.min(8, Math.max(0.3, this.zoom * Math.exp(-e.deltaY * 0.0015)));
        this.zeichnen();
      },
      { passive: false },
    );
    an("dblclick", () => {
      this.azimut = -0.45;
      this.erhebung = 0.95;
      this.zoom = 1;
      this.zeichnen();
    });
    const beobachter = new ResizeObserver(() => this.zeichnen());
    beobachter.observe(leinwand);
    this.aufraeumen.push(() => beobachter.disconnect());
  }

  setzen(g: { positionen: Float32Array; farben: Float32Array; indizes: Uint32Array }, groesse: [number, number, number]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(g.positionen, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(g.farben, 3));
    geo.setIndex(new THREE.BufferAttribute(g.indizes, 1));
    if (this.netz) {
      this.netz.geometry.dispose();
      this.netz.geometry = geo;
    } else {
      this.netz = new THREE.Mesh(geo, this.material);
      this.szene.add(this.netz);
    }
    this.groesse = groesse;
    this.zeichnen();
  }

  zeichnen() {
    const el = this.renderer.domElement;
    const b = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    const aufloesung = this.renderer.getSize(new THREE.Vector2());
    if (aufloesung.x !== b || aufloesung.y !== h) this.renderer.setSize(b, h, false);
    const [gx, gy, gz] = this.groesse;
    const aspekt = b / h;
    if (this.ansicht === "oben") {
      // Draufsicht: das ganze Relief mit 6 % Rand, +Y oben
      const halb = (Math.max(gx / aspekt, gy) / 2) * 1.06;
      const o = this.ortho;
      o.left = (-halb * aspekt) / this.zoom;
      o.right = (halb * aspekt) / this.zoom;
      o.top = halb / this.zoom;
      o.bottom = -halb / this.zoom;
      o.position.set(0, 0, gz + 100);
      o.lookAt(0, 0, 0);
      o.updateProjectionMatrix();
      this.renderer.render(this.szene, o);
      return;
    }
    const k = this.perspektive;
    k.aspect = aspekt;
    // Abstand so, dass Breite (über das Seitenverhältnis) und Tiefe ins Bild passen
    const r = ((Math.max(gx / aspekt, gy) / (2 * Math.tan((k.fov * Math.PI) / 360))) * 1.15) / this.zoom;
    const c = Math.cos(this.erhebung);
    k.position.set(r * c * Math.sin(this.azimut), -r * c * Math.cos(this.azimut), gz / 2 + r * Math.sin(this.erhebung));
    k.lookAt(0, 0, gz / 2);
    k.near = Math.max(0.05, r / 200);
    k.far = r * 20;
    k.updateProjectionMatrix();
    this.renderer.render(this.szene, k);
  }

  beenden() {
    for (const f of this.aufraeumen) f();
    this.netz?.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
  }
}

export function ReliefVorschau() {
  return reliefVorschau.value ? <Fenster /> : null;
}

function Fenster() {
  const leinwand = useRef<HTMLCanvasElement>(null);
  const welt = useRef<Welt | null>(null);
  const zuletzt = useRef<{ s: VorschauStand; plan: ReliefPlan } | null>(null);
  const [ansicht, ansichtSetzen] = useState<Ansicht>("3d");
  const [stand, standSetzen] = useState<{ rechnet: boolean; dreiecke: number; fehler?: string }>({ rechnet: true, dreiecke: 0 });
  const s = reliefVorschau.value;

  useEffect(() => {
    if (!leinwand.current) return;
    try {
      welt.current = new Welt(leinwand.current);
    } catch (e) {
      standSetzen({ rechnet: false, dreiecke: 0, fehler: tr`Keine 3D-Vorschau (${e instanceof Error ? e.message : e})` });
    }
    return () => {
      welt.current?.beenden();
      welt.current = null;
    };
  }, []);

  // Geometrie aus dem letzten Plan (Schattierung nur in 3D)
  const zeigen = () => {
    const w = welt.current, z = zuletzt.current;
    if (!w || !z) return;
    const g = vorschauGeometrie(z.plan, z.s.parameter, { schattieren: w.ansicht === "3d" });
    w.setzen(g, [z.plan.aussenBreite, z.plan.aussenHoehe, z.plan.hMax]);
    if (leinwand.current) leinwand.current.dataset.dreiecke = String(g.dreiecke);
    standSetzen({ rechnet: false, dreiecke: g.dreiecke });
  };

  // Neu rechnen nach Regler-Ruhe
  useEffect(() => {
    if (!s) return;
    standSetzen((x) => ({ ...x, rechnet: true }));
    const uhr = setTimeout(() => {
      try {
        const plan = planen(s.bild, { ...s.parameter, budget: Math.min(s.parameter.budget, VORSCHAU_BUDGET) });
        zuletzt.current = { s, plan };
        zeigen();
      } catch (e) {
        standSetzen({ rechnet: false, dreiecke: 0, fehler: e instanceof Error ? e.message : String(e) });
      }
    }, RUHE_MS);
    return () => clearTimeout(uhr);
  }, [s?.nr]);

  useEffect(() => {
    if (!welt.current) return;
    welt.current.ansicht = ansicht;
    zeigen();
  }, [ansicht]);

  if (!s) return null;
  const sw = s.parameter.modus === "sw";
  const hellOben = s.parameter.reihenfolge === "dunkel-unten";
  const w = zuletzt.current?.plan.wechsel ?? null;
  const knopf = (a: Ansicht, name: string) => (
    <button class={`chip${ansicht === a ? " an" : ""}`} data-testid={`relief-ansicht-${a}`} aria-pressed={ansicht === a} onMouseDown={(e) => e.preventDefault()} onClick={() => ansichtSetzen(a)}>
      {name}
    </button>
  );
  const feld = (c: Rgb) => <span style={{ display: "inline-block", width: "10px", height: "10px", borderRadius: "2px", background: css(c), border: "1px solid var(--border)", marginRight: "4px", verticalAlign: "-1px" }} />;
  return (
    <section
      class="relief-vorschau"
      data-testid="relief-vorschau"
      aria-label={tr("Vorschau Bild-Relief")}
      style={{
        position: "absolute", left: "12px", bottom: "12px", width: "min(400px, 46%)", zIndex: 6, padding: "6px",
        background: "var(--surface-overlay)", border: "1px solid var(--border)", borderRadius: "9px", color: "var(--text-soft)",
        fontSize: "var(--text-8)", display: "flex", flexDirection: "column", gap: "5px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <span style={{ color: "var(--text-quiet)", letterSpacing: "0.06em", fontWeight: 600 }}>{tr("VORSCHAU")}</span>
        <span style={{ color: "var(--meta)", flex: 1 }} data-testid="relief-vorschau-stand">
          {stand.fehler ?? (stand.rechnet ? "rechnet …" : tr`${stand.dreiecke.toLocaleString(gebiet())} Dreiecke`)}
        </span>
        {knopf("3d", "3D")}
        {knopf("oben", tr("Draufsicht"))}
      </div>
      <canvas ref={leinwand} style={{ width: "100%", height: "250px", display: "block", borderRadius: "6px", cursor: ansicht === "3d" ? "grab" : "default", touchAction: "none" }} />
      <div style={{ color: "var(--meta)" }}>
        {sw ? (
          <>
            {feld(hellOben ? FARBE_DUNKEL : FARBE_HELL)}
            {hellOben ? "dunkel" : "hell"}
            {w !== null ? tr` bis Z ${zahl(w)}` : ""}
            <span style={{ marginLeft: "10px" }}>{feld(hellOben ? FARBE_HELL : FARBE_DUNKEL)}</span>
            {hellOben ? tr("hell") : tr("dunkel")} {tr("darüber · TD")} {zahl(hellOben ? s.parameter.tdHell : s.parameter.tdDunkel, 1)} mm
          </>
        ) : (
          <>
            {feld(FARBE_LICHT)}{tr("Gegenlicht (qualitativ) – dunkel = dick")}
          </>
        )}
      </div>
    </section>
  );
}
