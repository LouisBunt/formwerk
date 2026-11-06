// Maus-Navigation nach Preset (F0-4, Plan §11 „Aussehen & Bedienung“): welche Maustaste mit welchen Zusatztasten die
// Kamera dreht, schiebt oder zoomt. Reine Tabelle ohne three.js – Ansicht2 fragt sie in mausBelegen() ab und setzt
// camera-controls danach (kameraTasten mit CameraControls.ACTION). Die linke Taste gehört immer der Auswahl.
//
//   formwerk   Mitte dreht · ⇧Mitte schiebt · Strg+Mitte zoomt (so bedient Louis Formwerk seit 0.1)
//   blender    wie Blender: Mitte dreht · ⇧Mitte schiebt · Strg+Mitte zoomt
//   fusion     wie Fusion 360: Mitte schiebt · ⇧Mitte dreht
//   plasticity wie Louis' Plasticity: Rechts dreht · Mitte schiebt · ⇧Rechts schiebt · Alt+Rechts zoomt
// Das Rad zoomt in allen Presets (zum Cursor). Belegt ein Preset die rechte Taste (rechtsFuerKamera), darf die
// Ansicht Rechts-Ziehen nicht für sich nehmen (Rechteck-Auswahl, Abbruch eines Zugs) – Rechtsklick ohne Ziehen
// bleibt frei.

import { computed } from "@preact/signals";
import type { MausPreset } from "../../daten/schema.ts";
import { einstellungen } from "../../zustand/einstellungen.ts";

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
  formwerk: { name: "Formwerk", text: "Mitte dreht · ⇧+Mitte schiebt · Strg+Mitte zoomt · Rad zoomt" },
  blender: { name: "Blender", text: "Mitte dreht · ⇧+Mitte schiebt · Strg+Mitte zoomt · Rad zoomt" },
  fusion: { name: "Fusion 360", text: "Mitte schiebt · ⇧+Mitte dreht · Rad zoomt" },
  plasticity: { name: "Plasticity", text: "Rechts dreht · Mitte schiebt · ⇧+Rechts schiebt · Alt+Rechts zoomt · Rad zoomt" },
};

export function mausBelegung(preset: MausPreset, m: Zusatztasten): MausBelegung {
  switch (preset) {
    case "fusion":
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

// camera-controls-Aktionen (CameraControls.ACTION, als Parameter: diese Datei bleibt ohne three.js testbar)
export interface KameraAktionen {
  NONE: number;
  ROTATE: number;
  TRUCK: number;
  DOLLY: number;
  ZOOM?: number;
}
// Ortho (F13 A1): zoomen heißt camera.zoom statt Kamerafahrt – sonst änderte das Rad den Maßstab nicht
export function kameraTasten(b: MausBelegung, A: KameraAktionen, ortho = false): { left: number; middle: number; right: number; wheel: number } {
  const zoom = ortho && A.ZOOM !== undefined ? A.ZOOM : A.DOLLY;
  const a = (x: KameraAktion) => (x === "drehen" ? A.ROTATE : x === "schieben" ? A.TRUCK : x === "zoomen" ? zoom : A.NONE);
  return { left: A.NONE, middle: a(b.mitte), right: a(b.rechts), wheel: zoom };
}

// Das gewählte Preset (Einstellungen → Aussehen & Bedienung); peek() in Ereignissen, value in effect()
export const mausPreset = computed<MausPreset>(() => einstellungen.value.maus);

// Ansicht-Schalter aus dem Menü Ansicht (Einstellungen, damit sie den Neustart überleben): Ansicht2 liest sie
export const orthoAn = computed(() => einstellungen.value.ortho);
export const rasterAn = computed(() => einstellungen.value.rasterZeigen);
export const linealAn = computed(() => einstellungen.value.linealZeigen); // F13 A1: Ansicht → Lineal
