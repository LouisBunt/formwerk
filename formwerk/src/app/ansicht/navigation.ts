// Maus-Navigation nach Preset (Einstellungen → Aussehen & Bedienung): welche Maustaste mit welchen Zusatztasten die
// Kamera dreht, schiebt oder zoomt. Reine Tabelle ohne three.js – Ansicht2 fragt sie in mausBelegen() ab und setzt
// camera-controls danach (kameraTasten mit CameraControls.ACTION). Die linke Taste gehört immer der Auswahl.
//
//   formwerk   Mitte dreht · ⇧Mitte schiebt · Strg+Mitte zoomt (die Belegung seit 0.1)
//   blender    wie Blender: Mitte dreht · ⇧Mitte schiebt · Strg+Mitte zoomt
//   fusion     wie Fusion 360: Mitte schiebt · ⇧Mitte dreht
//   plasticity wie Plasticity: Rechts dreht · Mitte schiebt · ⇧Rechts schiebt · Alt+Rechts zoomt
//   einfach    für Einsteiger: Ziehen im Leeren dreht (linksImLeeren) · Mitte schiebt · ⇧Mitte dreht; Touchpad und
//              Zange über radDeuten
// Das Rad zoomt in allen Presets (zum Cursor); nur „einfach“ liest Touchpad-Wischen als Drehen bzw. Schieben. Belegt ein Preset die rechte Taste (rechtsFuerKamera), darf die
// Ansicht Rechts-Ziehen nicht für sich nehmen (Rechteck-Auswahl, Abbruch eines Zugs) – Rechtsklick ohne Ziehen
// bleibt frei.

import { computed } from "@preact/signals";
import type { MausPreset } from "../../daten/schema.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";
import { tr } from "../../sprache/sprache.ts";

export type KameraAktion = "drehen" | "schieben" | "zoomen" | "keine";
export interface MausBelegung {
  mitte: KameraAktion;
  rechts: KameraAktion;
  rad: "zoomen";
}
export interface Zusatztasten {
  umschalt: boolean;
  strg: boolean;
  alt: boolean;
}

export const PRESET_NAMEN: Readonly<Record<MausPreset, { name: string; text: string }>> = {
  formwerk: { name: "Formwerk", text: tr("Mitte dreht · ⇧+Mitte schiebt · Strg+Mitte zoomt · Rad zoomt") },
  blender: { name: tr("Blender"), text: tr("Mitte dreht · ⇧+Mitte schiebt · Strg+Mitte zoomt · Rad zoomt") },
  fusion: { name: "Fusion 360", text: tr("Mitte schiebt · ⇧+Mitte dreht · Rad zoomt") },
  plasticity: { name: tr("Plasticity"), text: tr("Rechts dreht · Mitte schiebt · ⇧+Rechts schiebt · Alt+Rechts zoomt · Rad zoomt") },
  einfach: { name: tr("Einfach"), text: tr("Ziehen im Leeren dreht · Mitte schiebt · Rad zoomt · Touchpad: zwei Finger drehen, Zange zoomt") },
};

export function mausBelegung(preset: MausPreset, m: Zusatztasten): MausBelegung {
  switch (preset) {
    case "fusion":
    case "einfach":
      return { mitte: m.umschalt ? "drehen" : "schieben", rechts: "keine", rad: "zoomen" };
    case "plasticity":
      return { mitte: "schieben", rechts: m.alt ? "zoomen" : m.umschalt ? "schieben" : "drehen", rad: "zoomen" };
    default: // formwerk, blender
      return { mitte: m.strg ? "zoomen" : m.umschalt ? "schieben" : "drehen", rechts: "keine", rad: "zoomen" };
  }
}

// Belegt das Preset die rechte Taste (mit irgendeiner Zusatztaste)?
export const rechtsFuerKamera = (preset: MausPreset): boolean =>
  [false, true].some((umschalt) => [false, true].some((alt) => mausBelegung(preset, { umschalt, strg: false, alt }).rechts !== "keine"));

// Linke Taste im Leeren (oder auf dem Boden) gezogen: in „einfach“ dreht sie die Ansicht, mit Umschalt oder Strg
// bleibt es das Auswahl-Rechteck. Die übrigen Presets drehen nie mit links.
export function linksImLeeren(preset: MausPreset, m: { umschalt?: boolean; strg?: boolean; alt?: boolean }): "drehen" | "keine" {
  return preset === "einfach" && !m.umschalt && !m.strg ? "drehen" : "keine";
}

// Ein Rad-Ereignis (WheelEvent) deuten. Die Zange auf dem Touchpad kommt in Chromium als Rad mit Strg, Wischen mit
// zwei Fingern als Rad in Pixeln mit kleinen, oft gebrochenen oder waagrechten Schritten; ein Mausrad springt um
// ganze Rasten (≥ 40 px) oder zählt Zeilen. Nur „einfach“ unterscheidet – die übrigen Presets zoomen immer.
export interface RadEreignis {
  deltaX: number;
  deltaY: number;
  deltaMode: number; // 0 Pixel, 1 Zeilen, 2 Seiten
  ctrlKey: boolean;
  shiftKey: boolean;
}
export function radDeuten(preset: MausPreset, e: RadEreignis): "zoomen" | "drehen" | "schieben" {
  if (preset !== "einfach" || e.ctrlKey) return "zoomen";
  const touchpad = e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 40);
  return touchpad ? (e.shiftKey ? "schieben" : "drehen") : "zoomen";
}

// Greift das Rad in die Kamera ein, bevor camera-controls es sieht? Nur über der Leinwand selbst und nur, wenn das
// Preset das Ereignis nicht als Zoomen deutet (Touchpad-Wischen in „einfach“): null = unberührt weitergeben. Über Listen,
// Karten und Panels im Container (ueberLeinwand false) greift sie nie ein – sie scrollen ihren Inhalt.
export function radEingriff(preset: MausPreset, e: RadEreignis, ueberLeinwand: boolean): "drehen" | "schieben" | null {
  if (!ueberLeinwand) return null;
  const art = radDeuten(preset, e);
  return art === "zoomen" ? null : art;
}

// ── Schieben und Zoomen mit der Tiefe unter dem Zeiger ──────────────────────
// camera-controls rechnet Schieben und Zoomen in der Tiefe des Ziels (Drehpunkt): Schieben bewegt die Ebene durch das
// Ziel 1:1 mit der Maus, das Rad fährt die Kamera auf das Ziel zu (Abstand × 0,95 je Schritt, nie näher als 1 mm).
// Liegt das, was man ansieht, tiefer als das Ziel, kriecht beides: nah herangezoomt steht die Kamera 1 mm vor dem
// Ziel, die Fläche ist noch 50 mm weg – Schieben bewegt sie 1/50 so schnell wie die Maus, das Rad rückt kaum noch.
// Darum legt die Ansicht vor jedem Schieben und Zoomen das Ziel auf die Tiefe des Punkts unter dem Zeiger (die
// Kamera bleibt stehen, das Bild ändert sich nicht) und zoomt selbst auf diesen Punkt zu – wie Plasticity, Fusion
// und Blender („Tiefe automatisch“, „Zoom zur Mausposition“).
type Punkt = readonly [number, number, number];
const minus = (a: Punkt, b: Punkt): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const punkt = (a: Punkt, b: Punkt, f: number): [number, number, number] => [a[0] + b[0] * f, a[1] + b[1] * f, a[2] + b[2] * f];
const skalar = (a: Punkt, b: Punkt) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const einheit = (a: Punkt): [number, number, number] => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// Neues Ziel auf der Blickachse in der Tiefe von p (die Kamera bleibt). null: p liegt nicht vor der Kamera.
export function zielAufTiefe(k: { position: Punkt; ziel: Punkt }, p: Punkt): [number, number, number] | null {
  const blick = einheit(minus(k.ziel, k.position));
  const tiefe = skalar(minus(p, k.position), blick);
  return tiefe > 1e-6 ? punkt(k.position, blick, tiefe) : null;
}

// Zoom auf den Punkt p (unter dem Zeiger): Kamera und Ziel rücken um den Faktor auf p zu (Streckung um p) – p bleibt
// an seiner Stelle im Bild, die Blickrichtung bleibt, das Ziel liegt danach in der Tiefe von p. Der Abstand zu p
// bleibt zwischen min und max (war er schon außerhalb, geht es von dort nicht weiter hinaus).
export function zoomZumPunkt(k: { position: Punkt; ziel: Punkt }, p: Punkt, faktor: number, grenzen: { min: number; max: number }): { position: [number, number, number]; ziel: [number, number, number] } {
  const zu = minus(k.position, p);
  const d = Math.hypot(zu[0], zu[1], zu[2]) || 1e-9;
  const dNeu = Math.min(Math.max(d * faktor, Math.min(grenzen.min, d)), Math.max(grenzen.max, d));
  const s = dNeu / d;
  const position = punkt(p, zu, s);
  const blick = einheit(minus(k.ziel, k.position));
  const tiefe = Math.max(skalar(minus(p, k.position), blick) * s, 1e-6);
  return { position, ziel: punkt(position, blick, tiefe) };
}

// Zoomfaktor eines Rad-Ereignisses (> 1: weiter weg) – so stark wie bisher in camera-controls (0,95 je Schritt: eine
// Mausraste ≈ 120 px ≈ Faktor 1,23, eine Zeile = 10 px); ein einzelnes Ereignis höchstens 10 Schritte
export function radFaktor(e: Pick<RadEreignis, "deltaY" | "deltaMode" | "ctrlKey">): number {
  const schritte = e.deltaMode === 0 || e.ctrlKey ? e.deltaY / 30 : e.deltaY / 3;
  return Math.pow(0.95, -Math.max(-10, Math.min(10, schritte)));
}

// Beschrifteter Würfel (Anordnung „Geführt“): Seiten, ihr Text und der Hinweis beim Überfahren
export type WuerfelSeite = "oben" | "unten" | "vorne" | "hinten" | "links" | "rechts";
export const WUERFEL_SEITEN: Readonly<Record<WuerfelSeite, { text: string; tipp: string }>> = {
  oben: { text: tr("Oben"), tipp: tr("Von oben ansehen") },
  unten: { text: tr("Unten"), tipp: tr("Von unten ansehen") },
  vorne: { text: tr("Vorne"), tipp: tr("Von vorne ansehen") },
  hinten: { text: tr("Hinten"), tipp: tr("Von hinten ansehen") },
  links: { text: tr("Links"), tipp: tr("Von links ansehen") },
  rechts: { text: tr("Rechts"), tipp: tr("Von rechts ansehen") },
};

// Drehung des Würfels als CSS matrix3d. Die Seiten liegen im Würfel so, wie man sie von vorne sieht (CSS: x rechts,
// y unten, z zum Betrachter; Welt: −Y vorne, Z oben): Würfel = (x, −z, −y) der Welt. Die Matrix ist die Blickdrehung
// der Kamera (Zeilen rechts, oben, zurück) in diesen Achsen – von vorne also die Einheitsmatrix. Spaltenweise wie CSS.
type V3 = readonly [number, number, number];
export function wuerfelMatrix(k: { position: V3; ziel: V3; oben: V3 }): string {
  const norm = (v: number[]) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return v.map((x) => x / l);
  };
  const kreuz = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vor = norm([k.ziel[0] - k.position[0], k.ziel[1] - k.position[1], k.ziel[2] - k.position[2]]);
  const rechts = norm(kreuz(vor, [...k.oben]));
  const oben = kreuz(rechts, vor);
  // Zeilen der Blickdrehung, je Weltachse (x, y, z) → in Würfelachsen (x, −z, −y) umgestellt
  const zeile = (v: number[]) => [v[0], -v[2], -v[1]];
  const r = zeile(rechts), u = zeile(oben), z = zeile(vor.map((x) => -x));
  // CSS-y zeigt nach unten: die Zeile „oben“ wechselt das Vorzeichen
  const m = [r, u.map((x) => -x), z];
  const zahl = (x: number) => {
    const g = Math.round(x * 1e6) / 1e6;
    return String(g === 0 ? 0 : g);
  };
  const spalten: number[] = [];
  for (let j = 0; j < 3; j++) spalten.push(m[0][j], m[1][j], m[2][j], 0);
  spalten.push(0, 0, 0, 1);
  return `matrix3d(${spalten.map(zahl).join(",")})`;
}

// camera-controls-Aktionen (CameraControls.ACTION, als Parameter: diese Datei bleibt ohne three.js testbar)
export interface KameraAktionen {
  NONE: number;
  ROTATE: number;
  TRUCK: number;
  DOLLY: number;
  ZOOM?: number;
}
// Ortho: zoomen heißt camera.zoom statt Kamerafahrt – sonst änderte das Rad den Maßstab nicht.
// Perspektive: Zoomen per Ziehen (Strg+Mitte, Alt+Rechts) fährt die Ansicht selbst auf den gegriffenen Punkt zu
// (zoomZumPunkt) – camera-controls rechnet den Punkt beim Fahren mit dem Endabstand und verfehlt ihn dabei um viele
// Pixel; die Taste bleibt hier darum ohne Aktion. Das Rad fängt die Ansicht vorher ab (das wheel hier gilt nur ihr nicht).
export function kameraTasten(b: MausBelegung, A: KameraAktionen, ortho = false): { left: number; middle: number; right: number; wheel: number } {
  const zoom = ortho && A.ZOOM !== undefined ? A.ZOOM : A.DOLLY;
  const zugZoom = ortho && A.ZOOM !== undefined ? A.ZOOM : A.NONE;
  const a = (x: KameraAktion) => (x === "drehen" ? A.ROTATE : x === "schieben" ? A.TRUCK : x === "zoomen" ? zugZoom : A.NONE);
  return { left: A.NONE, middle: a(b.mitte), right: a(b.rechts), wheel: zoom };
}

// Das gewählte Preset (Einstellungen → Aussehen & Bedienung); peek() in Ereignissen, value in effect()
export const mausPreset = computed<MausPreset>(() => einstellungen.value.maus);

// Ansicht-Schalter aus dem Menü Ansicht (Einstellungen, damit sie den Neustart überleben): Ansicht2 liest sie
export const orthoAn = computed(() => einstellungen.value.ortho);
export const rasterAn = computed(() => einstellungen.value.rasterZeigen);
export const linealAn = computed(() => einstellungen.value.linealZeigen); // Ansicht → Lineal
