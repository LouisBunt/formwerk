// Planung des Bild-Reliefs (v1): Gitter (Auflösung im Dreiecks-Budget), Höhen je Pixel, Volumen und die
// Wechselhöhe. Rein, ohne Kern – Befehl, Vorschau und Tests rechnen hiermit.
//
// Höhe je Bildpixel (t = Tonwert 0 … 1 nach Glätten, Kontrast, Helligkeit, Gamma, Invertieren):
//   Schwarz-Weiß, dunkel unten (Standard): h = Basis + Relief · t        (hell = dicker = mehr helles Filament)
//   Schwarz-Weiß, hell unten:              h = Basis + Relief · (1 − t)  (dunkel = mehr dunkles Filament oben)
//   Lithophan (Gegenlicht):                h = Basis + Relief · (1 − t)  (dunkel = dick)
// Rahmenpixel haben die Rahmenhöhe (ohne Angabe Basis + Relief). Volumen = pX · pY · Σ h (exakt das Netz, netz.ts).
// Die Wechselhöhe gilt wie eingegeben (druckerfrei – ohne Vorgabe die Basis); den Filamentwechsel setzt der Nutzer im
// Slicer auf die erste Schicht über dieser Höhe.

import { glaetten, tonwert, umrechnen } from "./bild.ts";
import { dreieckeZahl } from "./netz.ts";
import type { Graubild, ReliefParameter } from "./stand.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export interface Gitter {
  px: number; // Bildpixel waagrecht (ohne Rahmen)
  py: number; // Bildpixel senkrecht
  randX: number; // Rahmen in Pixeln je Seite links/rechts (0 = ohne)
  randY: number; // … vorne/hinten
  pX: number; // Pixelgröße in mm: Breite / px – Breite und Höhe stimmen genau (Seitenverhältnis exakt)
  pY: number; // Höhe / py (weicht von pX nur um die Rundung auf ganze Pixel ab)
  pxProMm: number; // tatsächliche Auflösung (waagrecht)
  dreiecke: number; // des geschlossenen Netzes
  gedrosselt: boolean; // Auflösung wegen des Budgets gesenkt
}

// Auflösung wählen: so fein wie gewünscht, aber höchstens `budget` Dreiecke (mindestens 2 × 2 Pixel). Breite und
// Höhe bleiben exakt (Höhe = Breite · Bildhöhe / Bildbreite), die Pixel sind dafür in X und Y getrennt gerundet –
// so verzerrt auch ein Streifen von 2048 × 1 Pixel nicht, und die Senkung trifft die längere Achse zuerst.
export function gitterWaehlen(
  bild: Pick<Graubild, "breite" | "hoehe">,
  p: Pick<ReliefParameter, "breite" | "pxProMm" | "budget" | "rahmen" | "rahmenBreite">,
): Gitter {
  const hoehe = (p.breite * bild.hoehe) / bild.breite;
  let ppm = p.pxProMm;
  let letzte: Gitter | null = null;
  for (let versuch = 0; versuch < 1000; versuch++) {
    const px = Math.max(2, Math.round(p.breite * ppm)), py = Math.max(2, Math.round(hoehe * ppm));
    const pX = p.breite / px, pY = hoehe / py;
    const randX = p.rahmen ? Math.max(1, Math.round(p.rahmenBreite / pX)) : 0;
    const randY = p.rahmen ? Math.max(1, Math.round(p.rahmenBreite / pY)) : 0;
    const dreiecke = dreieckeZahl(px + 2 * randX, py + 2 * randY);
    letzte = { px, py, randX, randY, pX, pY, pxProMm: px / p.breite, dreiecke, gedrosselt: versuch > 0 };
    if (dreiecke <= p.budget || (px === 2 && py === 2)) return letzte;
    // Dreiecke wachsen etwa quadratisch mit der Auflösung; die längere Achse verliert je Schritt mindestens ein Pixel
    const lang = Math.max(px, py), laenge = px >= py ? p.breite : hoehe;
    ppm = Math.min(ppm * Math.sqrt(p.budget / dreiecke) * 0.999, (lang - 1) / laenge);
  }
  return letzte!;
}

export interface ReliefPlan extends Gitter {
  nx: number; // px + 2·randX
  ny: number; // py + 2·randY
  breite: number; // Bild in mm
  hoehe: number;
  aussenBreite: number; // mit Rahmen
  aussenHoehe: number;
  hoehen: Float64Array; // nx·ny, Zeile 0 = oberer Bildrand (hinten)
  hMin: number;
  hMax: number;
  reliefMax: number; // Basis + Relief (höchste Bildstelle bei vollem Ton)
  rahmenHoehe: number; // 0 = ohne Rahmen
  volumen: number; // mm³
  wechselWunsch: number; // gewünschte Wechselhöhe (Feld oder Basis)
  wechsel: number | null; // null = Lithophan oder kein Wechsel nötig (liegt auf/über dem Relief)
}

// Glätten und Umrechnen hängen nur am Bild und am Gitter – je Bild das letzte Ergebnis merken (Regler wie Kontrast
// rechnen dann nur die Tonwerte neu)
const merker = new WeakMap<Graubild, { schluessel: string; grau: Float64Array }>();
function gitterGrau(bild: Graubild, px: number, py: number, sx: number, sy: number): Float64Array {
  const schluessel = `${px}×${py}:${sx}:${sy}`;
  const m = merker.get(bild);
  if (m?.schluessel === schluessel) return m.grau;
  const grau = glaetten(umrechnen(bild, px, py), px, py, sx, sy);
  merker.set(bild, { schluessel, grau });
  return grau;
}

export function planen(bild: Graubild, p: ReliefParameter): ReliefPlan {
  const g = gitterWaehlen(bild, p);
  const { px, py, randX, randY } = g;
  const nx = px + 2 * randX, ny = py + 2 * randY;
  const grau = gitterGrau(bild, px, py, p.glaetten / g.pX, p.glaetten / g.pY);
  const hellOben = p.modus === "sw" && p.reihenfolge === "dunkel-unten";
  const reliefMax = p.basis + p.relief;
  const rahmenHoehe = randX > 0 ? (p.rahmenHoehe && p.rahmenHoehe > 0 ? p.rahmenHoehe : reliefMax) : 0;
  const hoehen = new Float64Array(nx * ny);
  if (randX > 0) hoehen.fill(rahmenHoehe);
  let summe = 0, hMin = Infinity, hMax = -Infinity;
  for (let j = 0; j < py; j++)
    for (let i = 0; i < px; i++) {
      const t = tonwert(grau[j * px + i], p);
      const h = p.basis + p.relief * (hellOben ? t : 1 - t);
      hoehen[(j + randY) * nx + i + randX] = h;
    }
  for (const h of hoehen) {
    summe += h;
    if (h < hMin) hMin = h;
    if (h > hMax) hMax = h;
  }
  const wechselWunsch = p.wechsel !== null && p.wechsel > 0 ? p.wechsel : p.basis;
  // Kein Wechsel, wenn darüber nichts mehr liegt
  const wechsel = p.modus === "sw" && hMax > wechselWunsch + 1e-9 ? wechselWunsch : null;
  return {
    ...g,
    nx,
    ny,
    breite: px * g.pX,
    hoehe: py * g.pY,
    aussenBreite: nx * g.pX,
    aussenHoehe: ny * g.pY,
    hoehen,
    hMin,
    hMax,
    reliefMax,
    rahmenHoehe,
    volumen: summe * g.pX * g.pY,
    wechselWunsch,
    wechsel,
  };
}

const zahl = (v: number, s = 2) => v.toLocaleString(gebiet(), { maximumFractionDigits: s });
// Der eine Farbwechsel (Schwarz-Weiß) als Hinweis: „Farbwechsel bei Z 0,6 mm – im Slicer setzen (dann Weiß)“
export function wechselHinweis(plan: Pick<ReliefPlan, "wechsel">, p: Pick<ReliefParameter, "reihenfolge">): string | null {
  if (plan.wechsel === null) return null;
  return tr`Farbwechsel bei Z ${zahl(plan.wechsel)} mm – im Slicer setzen (dann ${p.reihenfolge === "dunkel-unten" ? tr("Weiß") : tr("Schwarz")})`;
}
