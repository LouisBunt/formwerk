// 2D-Export SVG/DXF (F0-3) – rein. Eingang sind Polylinien in Ebenenkoordinaten (u, v in mm, Sicht von +Normale):
// aus Kurvenkanten, dem Rand einer ebenen Fläche oder einem Ebenenschnitt (export/skizze-export.ts sammelt sie).
// Hier: Kanten zu Zügen verketten, Kreise erkennen (Tessellierung → exakter Kreis, damit Ø maßgenau bleibt),
// SVG (Y nach unten, physische Größe über width/height in mm) und DXF (AC1015: LWPOLYLINE mit Bulge, ARC, CIRCLE) schreiben.

import { strToU8 } from "fflate";
import type { P2 } from "../geometrie/kontur2d.ts";

export type Element2D = { art: "pfad"; punkte: P2[]; geschlossen: boolean; bulges?: number[] } | { art: "kreis"; mitte: P2; radius: number };

export const KETTEN_TOLERANZ = 1e-4; // mm: Enden näher als das gelten als verbunden (Float32 der Tessellierung ≈ 1e-5)
// Kreis: mindestens so viele Punkte, größte Winkellücke höchstens so groß, Abweichung vom Radius höchstens
// KREIS_TOLERANZ.abs + rel · r – ein Achteck (45°) bleibt ein Achteck, eine tessellierte Bohrung wird ein Kreis.
// Aus Kurven zählen nur Züge aus gekrümmten Kanten (jede mit ≥ 3 Punkten): ein Vieleck aus geraden Linien bleibt eins,
// auch wenn alle Ecken auf einem Kreis liegen. Aus Netzen (Flächenrand, Schnitt) lässt sich das nicht unterscheiden –
// dort gilt KREIS_NETZ: so viele Punkte, wie die Export-Tessellierung jedem Kreis gibt (≥ 90), kein Vieleck hat sie.
export interface KreisToleranz {
  punkte: number;
  luecke: number; // Grad
  abs: number; // mm
  rel: number;
}
export const KREIS_TOLERANZ: Readonly<KreisToleranz> = Object.freeze({ punkte: 10, luecke: 36, abs: 1e-4, rel: 1e-5 });
export const KREIS_NETZ: Readonly<KreisToleranz> = Object.freeze({ punkte: 48, luecke: 10, abs: 1e-4, rel: 1e-5 });

const abstand = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ── Verketten ───────────────────────────────────────────────────────────────
/** Polylinien (je Kante eine) an gemeinsamen Enden zu Zügen verbinden; geschlossen, wenn Ende ≈ Anfang. */
export function verketten(linien: readonly P2[][], tol = KETTEN_TOLERANZ): { punkte: P2[]; geschlossen: boolean; gekruemmt: boolean }[] {
  const offen = linien.filter((l) => l.length >= 2).map((l) => [...l]);
  const aus: { punkte: P2[]; geschlossen: boolean; gekruemmt: boolean }[] = [];
  while (offen.length) {
    const zug = offen.shift()!;
    let gekruemmt = zug.length >= 3; // alle Stücke mit Zwischenpunkten (keine geraden Linien)
    for (let weiter = true; weiter && abstand(zug[0], zug[zug.length - 1]) > tol; ) {
      weiter = false;
      for (let i = 0; i < offen.length; i++) {
        const l = offen[i], ende = zug[zug.length - 1], anfang = zug[0];
        if (abstand(ende, l[0]) <= tol) zug.push(...l.slice(1));
        else if (abstand(ende, l[l.length - 1]) <= tol) zug.push(...l.slice(0, -1).reverse());
        else if (abstand(anfang, l[l.length - 1]) <= tol) zug.unshift(...l.slice(0, -1));
        else if (abstand(anfang, l[0]) <= tol) zug.unshift(...l.slice(1).reverse());
        else continue;
        gekruemmt &&= l.length >= 3;
        offen.splice(i, 1);
        weiter = true;
        break;
      }
    }
    // doppelte Folgepunkte weg
    const punkte = zug.filter((p, i) => i === 0 || abstand(p, zug[i - 1]) > tol / 10);
    const geschlossen = punkte.length >= 3 && abstand(punkte[0], punkte[punkte.length - 1]) <= tol;
    if (geschlossen) punkte.pop();
    aus.push({ punkte, geschlossen, gekruemmt });
  }
  return aus;
}

// ── Kreise ──────────────────────────────────────────────────────────────────
/** Geschlossener Zug auf einem Kreis? Kåsa-Ausgleich (algebraisch, um den Schwerpunkt zentriert), dann Prüfung:
 *  genug Punkte, keine große Winkellücke, alle Punkte auf dem Radius. */
export function kreisErkennen(punkte: readonly P2[], t: Readonly<KreisToleranz> = KREIS_TOLERANZ): { mitte: P2; radius: number } | null {
  const n = punkte.length;
  if (n < t.punkte) return null;
  let mx = 0, my = 0;
  for (const p of punkte) (mx += p[0] / n), (my += p[1] / n);
  // Σ (x² + y² + D x + E y + F)² → min  (x, y um den Schwerpunkt verschoben)
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sz = 0, sxz = 0, syz = 0;
  for (const p of punkte) {
    const x = p[0] - mx, y = p[1] - my, z = x * x + y * y;
    (sxx += x * x), (sxy += x * y), (syy += y * y), (sx += x), (sy += y), (sz += z), (sxz += x * z), (syz += y * z);
  }
  // Normalgleichungen [sxx sxy sx; sxy syy sy; sx sy n]·[D E F] = −[sxz syz sz]
  const A = [
    [sxx, sxy, sx, -sxz],
    [sxy, syy, sy, -syz],
    [sx, sy, n, -sz],
  ];
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-18) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 4; k++) A[r][k] -= f * A[c][k];
    }
  }
  const D = A[0][3] / A[0][0], E = A[1][3] / A[1][1], F = A[2][3] / A[2][2];
  const cx = -D / 2, cy = -E / 2, r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  const radius = Math.sqrt(r2), mitte: P2 = [cx + mx, cy + my];
  const tol = t.abs + t.rel * radius;
  const winkel: number[] = [];
  for (const p of punkte) {
    if (Math.abs(abstand(p, mitte) - radius) > tol) return null;
    winkel.push(Math.atan2(p[1] - mitte[1], p[0] - mitte[0]));
  }
  winkel.sort((a, b) => a - b);
  let luecke = winkel[0] + 2 * Math.PI - winkel[n - 1];
  for (let i = 1; i < n; i++) luecke = Math.max(luecke, winkel[i] - winkel[i - 1]);
  return luecke <= (t.luecke * Math.PI) / 180 + 1e-9 ? { mitte, radius } : null;
}

// Ein Bogen braucht mehrere Proben: drei beliebige Punkte definieren immer einen Kreis.
// Mittelpunkt aus Anfang/Mitte/Ende, danach alle Radien und die gerichteten Winkelschritte prüfen.
function bogenErkennen(p: readonly P2[], maxSchritt: number): number | null {
  if (p.length < 5) return null;
  const a = p[0], m = p[Math.floor(p.length / 2)], b = p[p.length - 1];
  const ux = m[0] - a[0], uy = m[1] - a[1], vx = b[0] - a[0], vy = b[1] - a[1];
  const det = 2 * (ux * vy - uy * vx);
  if (Math.abs(det) < 1e-12) return null;
  const u2 = ux * ux + uy * uy, v2 = vx * vx + vy * vy;
  const c: P2 = [a[0] + (u2 * vy - v2 * uy) / det, a[1] + (ux * v2 - vx * u2) / det];
  const r = abstand(a, c), tol = KREIS_TOLERANZ.abs + KREIS_TOLERANZ.rel * r;
  let winkel = 0, vorher = Math.atan2(a[1] - c[1], a[0] - c[0]);
  for (let i = 1; i < p.length; i++) {
    if (Math.abs(abstand(p[i], c) - r) > tol) return null;
    const jetzt = Math.atan2(p[i][1] - c[1], p[i][0] - c[0]);
    const d = Math.atan2(Math.sin(jetzt - vorher), Math.cos(jetzt - vorher));
    if (Math.abs(d) < 1e-10 || Math.abs(d) > maxSchritt || winkel * d < 0) return null;
    winkel += d;
    vorher = jetzt;
  }
  // Nahezu volle Kreise gehören in CIRCLE; unmessbar flache Bögen bleiben Linien.
  if (Math.abs(winkel) >= 2 * Math.PI - 1e-6 || r * (1 - Math.cos(winkel / 2)) < tol * 4) return null;
  return Math.tan(winkel / 4);
}

/** Nur vollständige Originalkanten als Bogen prüfen, niemals Teilfenster einer Rundkurve.
 *  Je Probe konstant viel Arbeit: ein erfolgloser Kreisfit (Gerade, Ellipse, Spline) bleibt eine Polylinie. */
function boegenAus(punkte: P2[], geschlossen: boolean, kante: (a: P2, b: P2) => number | undefined): Element2D {
  const p = geschlossen ? [...punkte, punkte[0]] : punkte;
  const aus: P2[] = [], bulges: number[] = [];
  for (let i = 0; i < p.length - 1;) {
    const id = kante(p[i], p[i + 1]);
    let ende = i + 1;
    if (id !== undefined) {
      while (ende + 1 < p.length && kante(p[ende], p[ende + 1]) === id) ende++;
    }
    const bulge = id === undefined ? null : bogenErkennen(p.slice(i, ende + 1), 36 * Math.PI / 180 + 1e-9);
    if (bulge !== null) {
      aus.push(p[i]); bulges.push(bulge);
    } else {
      for (let j = i; j < ende; j++) { aus.push(p[j]); bulges.push(0); }
    }
    i = ende;
  }
  if (!geschlossen && p.length) { aus.push(p[p.length - 1]); bulges.push(0); }
  return { art: "pfad", punkte: aus, geschlossen, ...(bulges.some(Boolean) ? { bulges } : {}) };
}

/** Polylinien → Elemente: verketten, Kreiszüge und vollständige kreisförmige Kurvenkanten erkennen.
 *  Bei Netzen nur vollständige Kreise nach KREIS_NETZ: abgelehnte Konturen bleiben exakt polygonal.
 *  Netz-Bögen sind aus Tessellierung nicht sicher von Polygonkanten unterscheidbar und bleiben daher Linien. */
export function elementeAus(linien: readonly P2[][], o: { kreise?: "kurven" | "netz" | "aus"; tol?: number } = {}): Element2D[] {
  const art = o.kreise ?? "kurven";
  const schluessel = (a: P2, b: P2) => [a[0], a[1], b[0], b[1]].map((v) => Math.round(v * 1e6)).join(",");
  const proben = new Map<string, number>();
  if (art === "kurven") for (const [id, l] of linien.entries()) if (l.length >= 5) for (let i = 1; i < l.length; i++) {
    proben.set(schluessel(l[i - 1], l[i]), id); proben.set(schluessel(l[i], l[i - 1]), id);
  }
  return verketten(linien, o.tol).map((z): Element2D => {
    const k = !z.geschlossen || art === "aus" ? null : art === "netz" ? kreisErkennen(z.punkte, KREIS_NETZ) : z.gekruemmt ? kreisErkennen(z.punkte) : null;
    if (k) return { art: "kreis", ...k };
    if (art !== "kurven") return { art: "pfad", punkte: z.punkte, geschlossen: z.geschlossen };
    return boegenAus(z.punkte, z.geschlossen, (a, b) => proben.get(schluessel(a, b)));
  });
}

// Bulge = tan(Winkel/4); mit halber Sehne a und Sehnenhöhe s = a·|bulge| gilt R = (s²+a²)/(2s).
function bogenDaten(a: P2, b: P2, bulge: number) {
  const dx = b[0] - a[0], dy = b[1] - a[1], sehne = Math.hypot(dx, dy);
  const radius = sehne * (1 + bulge * bulge) / (4 * Math.abs(bulge));
  const h = (1 - bulge * bulge) / (4 * bulge);
  const mitte: P2 = [(a[0] + b[0]) / 2 - dy * h, (a[1] + b[1]) / 2 + dx * h];
  return { mitte, radius, winkel: 4 * Math.atan(bulge) };
}

// ── Rand einer Fläche (Dreiecke) ────────────────────────────────────────────
/** Randschleifen eines Dreiecksbereichs (Kanten, die nur ein Dreieck des Bereichs hat), in Umlaufrichtung der
 *  Dreiecke: außen gegen den Uhrzeigersinn von +Normale aus gesehen, Löcher im Uhrzeigersinn. Ecken werden auf
 *  `raster` verschweißt (der Kern liefert je Fläche eigene Punkte). Rückgabe: Eckpunkt-Züge (xyz), ohne Wiederholung. */
export function randSchleifen(positionen: ArrayLike<number>, indizes: ArrayLike<number>, start = 0, anzahl = indizes.length, raster = 1e-5): number[][][] {
  const vertreter = new Map<string, number>(), punkt: number[][] = [];
  const id = (i: number) => {
    const x = positionen[3 * i], y = positionen[3 * i + 1], z = positionen[3 * i + 2];
    const s = `${Math.round(x / raster)},${Math.round(y / raster)},${Math.round(z / raster)}`;
    let v = vertreter.get(s);
    if (v === undefined) vertreter.set(s, (v = punkt.push([x, y, z]) - 1));
    return v;
  };
  const kanten = new Map<string, [number, number, number]>(); // ungerichtet → [a, b, Anzahl]
  for (let t = start; t + 2 < start + anzahl; t += 3) {
    const e = [id(indizes[t]), id(indizes[t + 1]), id(indizes[t + 2])];
    if (e[0] === e[1] || e[1] === e[2] || e[0] === e[2]) continue;
    for (let j = 0; j < 3; j++) {
      const a = e[j], b = e[(j + 1) % 3], s = a < b ? `${a}_${b}` : `${b}_${a}`;
      const alt = kanten.get(s);
      if (alt) alt[2]++;
      else kanten.set(s, [a, b, 1]);
    }
  }
  const nach = new Map<number, number[]>();
  for (const [a, b, n] of kanten.values()) if (n === 1) nach.set(a, [...(nach.get(a) ?? []), b]);
  const schleifen: number[][][] = [];
  for (const [a0] of nach) {
    while (nach.get(a0)?.length) {
      const zug = [a0];
      let a = a0;
      for (let schritt = 0; schritt <= kanten.size; schritt++) {
        const liste = nach.get(a);
        if (!liste?.length) break;
        const b = liste.shift()!;
        if (b === a0) break;
        zug.push(b);
        a = b;
      }
      if (zug.length >= 3) schleifen.push(zug.map((v) => punkt[v]));
    }
  }
  return schleifen;
}

// ── Schreiben ───────────────────────────────────────────────────────────────
const zahl = (v: number) => {
  const t = (Math.abs(v) < 5e-9 ? 0 : v).toFixed(6);
  return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
};

export function huelle2D(elemente: readonly Element2D[]): { min: P2; max: P2 } {
  const min: P2 = [Infinity, Infinity], max: P2 = [-Infinity, -Infinity];
  const nimm = (x: number, y: number) => ((min[0] = Math.min(min[0], x)), (min[1] = Math.min(min[1], y)), (max[0] = Math.max(max[0], x)), (max[1] = Math.max(max[1], y)));
  for (const e of elemente)
    if (e.art === "kreis") (nimm(e.mitte[0] - e.radius, e.mitte[1] - e.radius), nimm(e.mitte[0] + e.radius, e.mitte[1] + e.radius));
    else {
      for (const p of e.punkte) nimm(p[0], p[1]);
      for (let i = 0; i < e.punkte.length - (e.geschlossen ? 0 : 1); i++) {
        const bulge = e.bulges?.[i];
        if (!bulge) continue;
        const a = e.punkte[i], b = e.punkte[(i + 1) % e.punkte.length];
        const { mitte: c, radius: r, winkel } = bogenDaten(a, b, bulge);
        const start = Math.atan2(a[1] - c[1], a[0] - c[0]);
        for (let j = 0; j < 4; j++) {
          const w = j * Math.PI / 2;
          const d = ((Math.sign(winkel) * (w - start)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
          if (d <= Math.abs(winkel) + 1e-10) nimm(c[0] + r * Math.cos(w), c[1] + r * Math.sin(w));
        }
      }
    }
  return { min, max };
}

export interface Skizze2DOptionen {
  faktor?: number; // mm → Einheit (formate.ts EINHEIT_FAKTOR)
  einheit?: "mm" | "cm" | "m" | "zoll";
  titel?: string;
}

/** SVG: Benutzereinheit = gewählte Einheit, Y nach unten (v gespiegelt), width/height in mm – so stimmt die physische
 *  Größe beim Import (Inkscape, LightBurn, Fusion) in jeder Einheit. Konturen ohne Füllung, Haarlinie 0,1 mm. */
export function svgText(elemente: readonly Element2D[], o: Skizze2DOptionen = {}): Uint8Array {
  const f = o.faktor ?? 1;
  const h = huelle2D(elemente);
  const leer = !Number.isFinite(h.min[0]);
  // Eine waagrechte/senkrechte Linie hat Höhe bzw. Breite 0 – das wäre kein gültiges Bild: mindestens 1 mm Rahmen,
  // um die Linie zentriert (in jeder Einheit darstellbar, zahl() schreibt 6 Nachkommastellen)
  const b = leer ? 0 : (h.max[0] - h.min[0]) * f, t = leer ? 0 : (h.max[1] - h.min[1]) * f;
  const bb = Math.max(b, 1 * f), tt = Math.max(t, 1 * f);
  const x0 = (leer ? 0 : h.min[0] * f) - (bb - b) / 2, y0 = (leer ? 0 : -h.max[1] * f) - (tt - t) / 2;
  const P = (p: P2) => `${zahl(p[0] * f)} ${zahl(-p[1] * f)}`;
  const zeilen = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${zahl(bb / f)}mm" height="${zahl(tt / f)}mm" viewBox="${zahl(x0)} ${zahl(y0)} ${zahl(bb)} ${zahl(tt)}">`,
    `<title>${(o.titel ?? "Formwerk").replace(/[<>&]/g, "_")}</title>`,
    `<desc>Formwerk-Export, Einheit ${o.einheit ?? "mm"} (1 Benutzereinheit = 1 ${o.einheit ?? "mm"})</desc>`,
    `<g fill="none" stroke="#000" stroke-width="${zahl(0.1 * f)}" stroke-linejoin="round">`,
  ];
  for (const e of elemente) {
    if (e.art === "kreis") zeilen.push(`<circle cx="${zahl(e.mitte[0] * f)}" cy="${zahl(-e.mitte[1] * f)}" r="${zahl(e.radius * f)}"/>`);
    else if (e.punkte.length >= 2) {
      let d = `M ${P(e.punkte[0])}`;
      const n = e.punkte.length;
      for (let i = 0; i < n - (e.geschlossen ? 0 : 1); i++) {
        const b = e.punkte[(i + 1) % n], bulge = e.bulges?.[i] ?? 0;
        if (bulge) {
          const r = zahl(bogenDaten(e.punkte[i], b, bulge).radius * f);
          d += ` A ${r} ${r} 0 ${Math.abs(bulge) > 1 ? 1 : 0} ${bulge > 0 ? 0 : 1} ${P(b)}`;
        } else if (i < n - 1) d += ` L ${P(b)}`;
      }
      zeilen.push(`<path d="${d}${e.geschlossen ? " Z" : ""}"/>`);
    }
  }
  zeilen.push(`</g>`, `</svg>`, "");
  return strToU8(zeilen.join("\n"));
}

const INSUNITS: Record<string, number> = { zoll: 1, mm: 4, cm: 5, m: 6 };

/** DXF 2000 (AC1015, ASCII): CIRCLE, einzelne offene Bögen als ARC und LWPOLYLINE mit Bulge (Code 42), Einheiten und exakter Ausdehnung. */
export function dxfText(elemente: readonly Element2D[], o: Skizze2DOptionen = {}): Uint8Array {
  const f = o.faktor ?? 1;
  const h = huelle2D(elemente);
  const leer = !Number.isFinite(h.min[0]);
  const z: (string | number)[] = [];
  const paar = (code: number, wert: string | number) => z.push(code, typeof wert === "number" ? zahl(wert) : wert);
  paar(0, "SECTION"), paar(2, "HEADER");
  paar(9, "$ACADVER"), paar(1, "AC1015");
  paar(9, "$INSUNITS"), z.push(70, String(INSUNITS[o.einheit ?? "mm"] ?? 4));
  paar(9, "$EXTMIN"), paar(10, leer ? 0 : h.min[0] * f), paar(20, leer ? 0 : h.min[1] * f), paar(30, 0);
  paar(9, "$EXTMAX"), paar(10, leer ? 0 : h.max[0] * f), paar(20, leer ? 0 : h.max[1] * f), paar(30, 0);
  paar(0, "ENDSEC");
  paar(0, "SECTION"), paar(2, "ENTITIES");
  for (const e of elemente) {
    if (e.art === "kreis") {
      paar(0, "CIRCLE"), paar(100, "AcDbEntity"), paar(8, "0"), paar(100, "AcDbCircle"), paar(10, e.mitte[0] * f), paar(20, e.mitte[1] * f), paar(30, 0), paar(40, e.radius * f);
      continue;
    }
    if (e.punkte.length < 2) continue;
    if (!e.geschlossen && e.punkte.length === 2 && e.bulges?.[0]) {
      const bulge = e.bulges[0], [a, b] = e.punkte;
      const { mitte, radius } = bogenDaten(a, b, bulge);
      // DXF ARC läuft immer gegen den Uhrzeigersinn: bei negativer Bulge Enden tauschen.
      const grad = (p: P2) => ((Math.atan2(p[1] - mitte[1], p[0] - mitte[0]) * 180 / Math.PI) % 360 + 360) % 360;
      paar(0, "ARC"), paar(100, "AcDbEntity"), paar(8, "0"), paar(100, "AcDbCircle");
      paar(10, mitte[0] * f), paar(20, mitte[1] * f), paar(30, 0), paar(40, radius * f);
      paar(100, "AcDbArc"), paar(50, grad(bulge > 0 ? a : b)), paar(51, grad(bulge > 0 ? b : a));
      continue;
    }
    paar(0, "LWPOLYLINE"), paar(100, "AcDbEntity"), paar(8, "0"), paar(100, "AcDbPolyline");
    paar(90, e.punkte.length), paar(70, e.geschlossen ? 1 : 0);
    for (const [i, p] of e.punkte.entries()) {
      paar(10, p[0] * f), paar(20, p[1] * f);
      if (e.bulges?.[i]) paar(42, e.bulges[i]);
    }
  }
  paar(0, "ENDSEC"), paar(0, "EOF");
  return strToU8(`${z.join("\n")}\n`);
}
