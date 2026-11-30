// Verlaufsleiste der Werkstatt, rein: aus den Schritten des Verlaufs (szene/verlauf.ts schritte()) werden die
// Chips und die Lage des Markers. Chips gibt es nur für Geometrie-Schritte (nurAuswahl === false, ohne „Start“) – reine
// Auswahl-Einträge sind im Verlauf, aber kein Chip. Der Marker steht in einer Lücke: Lücke n = hinter n Chips (0 = am
// Anfang). Zurückspulen heißt: den Eintrag springen, der zur Lücke gehört.

import type { VerlaufSchritte } from "../../szene/verlauf.ts";
import { tr } from "../../sprache/sprache.ts";

export interface Chip {
  index: number; // Index in schritte().liste – Ziel von springen()
  nr: number; // Nummer auf dem Chip (1, 2 …; bleibt beim Kürzen)
  name: string;
  zukunft: boolean; // liegt hinter dem Marker: wird verworfen, wenn der Nutzer weiterarbeitet
}

export interface Zeitleiste {
  chips: Chip[];
  luecke: number; // Lage des Markers: Anzahl der Chips davor
  aeltere: number; // vom Kürzen verworfene Schritte davor („… N ältere“)
  epoche: number;
}

export function zeitleiste(s: VerlaufSchritte): Zeitleiste {
  const chips: Chip[] = [];
  s.liste.forEach((e, index) => {
    if (index === 0 && s.gekuerzt === 0) return; // „Start“
    if (e.nurAuswahl) return;
    chips.push({ index, nr: e.nr, name: e.name, zukunft: index > s.jetzt });
  });
  // Nach dem Kürzen steht vorn der älteste verbliebene Schritt: er ist ein Chip wie jeder andere (sein Zustand ist der
  // Anfang, zu dem „◁ Anfang“ springt). Nur ein Auswahl-Eintrag fiele weg.
  return { chips, luecke: chips.filter((c) => !c.zukunft).length, aeltere: s.gekuerzt, epoche: s.epoche };
}

// Index (in schritte().liste), zu dem die Lücke n gehört: 0 → der Anfang, sonst der Geometrie-Schritt vor der Lücke.
// Nach dem Kürzen ist der Anfang der älteste verbliebene Eintrag (Index 0 = Chip 1 → Lücke 1 und Lücke 0 sind dasselbe).
export function zielIndex(z: Zeitleiste, luecke: number): number {
  const n = Math.max(0, Math.min(z.chips.length, Math.floor(luecke)));
  return n === 0 ? 0 : z.chips[n - 1].index;
}

// In welche Lücke gehört die Zeigerlage? `mitten` sind die Mitten der Chips (links nach rechts, gleiche Einheit wie x):
// die Lücke ist die Zahl der Chips, deren Mitte links vom Zeiger liegt.
export function luecke(mitten: readonly number[], x: number): number {
  let n = 0;
  for (const m of mitten) if (m < x) n++;
  return n;
}

// Die Lücke nach einer Taste (← → Pos1 Ende); null = nichts zu tun
export function lueckeNachTaste(z: Zeitleiste, taste: string): number | null {
  const n = z.chips.length;
  const neu = taste === "ArrowLeft" ? z.luecke - 1 : taste === "ArrowRight" ? z.luecke + 1 : taste === "Home" ? 0 : taste === "End" ? n : null;
  if (neu === null) return null;
  const k = Math.max(0, Math.min(n, neu));
  return k === z.luecke ? null : k;
}

// Beim Ziehen nahe am Rand: wie viele Pixel je Bild die Leiste scrollt (negativ = nach links), 0 = nichts
export function randScroll(x: number, links: number, rechts: number, rand = 40, schritt = 8): number {
  if (x < links + rand) return -schritt;
  if (x > rechts - rand) return schritt;
  return 0;
}

// Name des Chips für Tooltip und Hinweis
export function chipTitel(c: Chip): string {
  return c.zukunft ? tr`${c.name} – wird verworfen, wenn du weiterarbeitest` : tr`${c.name} – hierhin zurückspulen`;
}
