// Graubilder fürs Bild-Relief (v1): Testbilder (rein), Dekodieren (nur Oberfläche: createImageBitmap + Canvas),
// Umrechnen aufs Gitter des Reliefs, Glätten und Tonwerte. Ohne Kern.
//
// Umrechnen: Verkleinern mittelt über die Fläche (jedes Quellpixel geht mit seinem überdeckten Anteil ein – die Summe
// Ton·Fläche bleibt exakt erhalten, also auch das Volumen eines linearen Reliefs); Vergrößern interpoliert linear
// zwischen Pixelmitten. Gleiche Größe ist eine Kopie.

import type { Graubild, ReliefParameter, TestbildId } from "./stand.ts";
import { tr } from "../sprache/sprache.ts";

// Größte Bildseite nach dem Laden: mehr braucht kein Relief (20 px/mm × 100 mm), ein 24-MP-Foto bliebe sonst 96 MB groß
export const MAX_SEITE = 2048;

const NAMEN: Readonly<Record<TestbildId, string>> = { graukeil: tr("Testbild Graukeil"), verlauf: tr("Testbild Verlauf"), schachbrett: tr("Testbild Schachbrett") };

// Eingebaute Bilder – Graukeil als Kalibrierstreifen (10 Stufen 0 … 1), Verlauf und Schachbrett für Proben und Tests
export function testbild(id: TestbildId): Graubild {
  let breite: number, hoehe: number, ton: (i: number, j: number) => number;
  if (id === "graukeil") {
    // 10 Stufen je 24 px, 48 px hoch: Stufe k hat den Ton k/9
    breite = 240;
    hoehe = 48;
    ton = (i) => Math.floor(i / 24) / 9;
  } else if (id === "verlauf") {
    // linear von schwarz (links) nach weiß (rechts): Spalte i hat i/255
    breite = 256;
    hoehe = 64;
    ton = (i) => i / 255;
  } else {
    // 8 × 8 Felder je 32 px, oben links schwarz
    breite = 256;
    hoehe = 256;
    ton = (i, j) => (Math.floor(i / 32) + Math.floor(j / 32)) % 2;
  }
  const grau = new Float32Array(breite * hoehe);
  for (let j = 0; j < hoehe; j++) for (let i = 0; i < breite; i++) grau[j * breite + i] = ton(i, j);
  return { breite, hoehe, grau, name: NAMEN[id], quelle: { breite, hoehe } };
}

// ── Dekodieren (Oberfläche) ────────────────────────────────────────────────────────────────────────────────

const MIME: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const endungVon = (name: string) => /\.[^./\\]+$/.exec(name.toLowerCase())?.[0] ?? "";

// PNG/JPG/WebP → Graubild. Helligkeit als Luma (Rec. 601) der sRGB-Werte, Transparentes über Weiß, EXIF-Drehung wie im
// Bild; größer als maxSeite wird beim Dekodieren verkleinert (resizeQuality „high“).
export async function bildDekodieren(daten: Uint8Array, name: string, pfad?: string, maxSeite = MAX_SEITE): Promise<Graubild> {
  if (typeof createImageBitmap !== "function") throw new Error(tr("Bilder lassen sich nur in der Oberfläche dekodieren"));
  const blob = new Blob([daten as BlobPart], { type: MIME[endungVon(name)] ?? "" });
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    throw new Error(tr`„${name}“ ist kein lesbares Bild (PNG, JPG oder WebP)`);
  }
  const quelle = { breite: bmp.width, hoehe: bmp.height };
  const f = Math.min(1, maxSeite / Math.max(bmp.width, bmp.height));
  const breite = Math.max(1, Math.round(bmp.width * f)), hoehe = Math.max(1, Math.round(bmp.height * f));
  if (f < 1) {
    const klein = await createImageBitmap(bmp, { resizeWidth: breite, resizeHeight: hoehe, resizeQuality: "high" });
    bmp.close();
    bmp = klein;
  }
  const leinwand = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(breite, hoehe) : Object.assign(document.createElement("canvas"), { width: breite, height: hoehe });
  const g = leinwand.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) {
    bmp.close();
    throw new Error(tr("Kein 2D-Canvas zum Dekodieren"));
  }
  g.drawImage(bmp, 0, 0, breite, hoehe);
  bmp.close();
  const d = g.getImageData(0, 0, breite, hoehe).data;
  const grau = new Float32Array(breite * hoehe);
  for (let i = 0; i < grau.length; i++) {
    const a = d[4 * i + 3] / 255;
    const y = (0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]) / 255;
    grau[i] = a * y + (1 - a); // über Weiß
  }
  return { breite, hoehe, grau, name, ...(pfad && { pfad }), quelle };
}

// ── Umrechnen aufs Gitter ──────────────────────────────────────────────────────────────────────────────────

// Gewichte einer Achse: für jedes Zielpixel die Quellpixel und ihre Anteile (Summe 1)
interface Achse {
  start: Int32Array; // erster Eintrag in quelle/w je Zielpixel
  quelle: Int32Array;
  w: Float64Array;
}
function achse(n: number, m: number): Achse {
  const start = new Int32Array(m + 1);
  const quelle: number[] = [], w: number[] = [];
  if (m <= n) {
    // Flächenmittel: Ziel j deckt [j·s, (j+1)·s) der Quelle
    const s = n / m;
    for (let j = 0; j < m; j++) {
      start[j] = quelle.length;
      const a = j * s, b = j === m - 1 ? n : (j + 1) * s;
      for (let i = Math.floor(a); i < Math.min(n, Math.ceil(b)); i++) {
        const anteil = Math.min(b, i + 1) - Math.max(a, i);
        if (anteil > 0) {
          quelle.push(i);
          w.push(anteil / s);
        }
      }
    }
  } else {
    // linear zwischen Pixelmitten, am Rand gehalten
    for (let j = 0; j < m; j++) {
      start[j] = quelle.length;
      const x = ((j + 0.5) * n) / m - 0.5;
      const i0 = Math.floor(x), f = x - i0;
      const a = Math.min(n - 1, Math.max(0, i0)), b = Math.min(n - 1, Math.max(0, i0 + 1));
      quelle.push(a, b);
      w.push(1 - f, f);
    }
  }
  start[m] = quelle.length;
  return { start, quelle: Int32Array.from(quelle), w: Float64Array.from(w) };
}

// Graubild auf px × py Pixel (zeilenweise, Zeile 0 oben), getrennt nach Achsen
export function umrechnen(bild: Pick<Graubild, "breite" | "hoehe" | "grau">, px: number, py: number): Float64Array {
  const { breite: n, hoehe: h, grau } = bild;
  if (px === n && py === h) return Float64Array.from(grau);
  const ax = achse(n, px), ay = achse(h, py);
  const zwischen = new Float64Array(px * h); // erst waagrecht
  for (let j = 0; j < h; j++) {
    const zeile = j * n;
    for (let i = 0; i < px; i++) {
      let s = 0;
      for (let e = ax.start[i]; e < ax.start[i + 1]; e++) s += grau[zeile + ax.quelle[e]] * ax.w[e];
      zwischen[j * px + i] = s;
    }
  }
  const aus = new Float64Array(px * py); // dann senkrecht
  for (let j = 0; j < py; j++) {
    for (let e = ay.start[j]; e < ay.start[j + 1]; e++) {
      const q = ay.quelle[e] * px, w = ay.w[e];
      for (let i = 0; i < px; i++) aus[j * px + i] += zwischen[q + i] * w;
    }
  }
  return aus;
}

// Gauß-Kern (normiert) für σ in Pixeln; σ < 0,25 px ändert nichts sichtbar → null
function gaussKern(sigma: number): Float64Array | null {
  if (!(sigma >= 0.25)) return null;
  const r = Math.ceil(3 * sigma);
  const kern = new Float64Array(2 * r + 1);
  let summe = 0;
  for (let k = -r; k <= r; k++) summe += kern[k + r] = Math.exp(-(k * k) / (2 * sigma * sigma));
  for (let k = 0; k < kern.length; k++) kern[k] /= summe;
  return kern;
}

// Gauß-Filter mit σ in Pixeln je Achse (getrennt, Rand gehalten) – die Pixel sind in X und Y fast, aber nicht genau
// gleich groß, darum zwei σ für denselben Radius in mm
export function glaetten(werte: Float64Array, px: number, py: number, sx: number, sy = sx): Float64Array {
  const kx = gaussKern(sx), ky = gaussKern(sy);
  if (!kx && !ky) return werte;
  const klemme = (i: number, n: number) => (i < 0 ? 0 : i >= n ? n - 1 : i);
  let aus = werte;
  if (kx) {
    const r = (kx.length - 1) / 2, quelle = aus;
    aus = new Float64Array(px * py);
    for (let j = 0; j < py; j++)
      for (let i = 0; i < px; i++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += quelle[j * px + klemme(i + k, px)] * kx[k + r];
        aus[j * px + i] = s;
      }
  }
  if (ky) {
    const r = (ky.length - 1) / 2, quelle = aus;
    aus = new Float64Array(px * py);
    for (let j = 0; j < py; j++)
      for (let i = 0; i < px; i++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += quelle[klemme(j + k, py) * px + i] * ky[k + r];
        aus[j * px + i] = s;
      }
  }
  return aus;
}

// Tonwert 0 … 1 aus dem Grau: Kontrast um die Mitte, Helligkeit addiert, begrenzt, Gamma (t^(1/γ)), Invertieren
export function tonwert(g: number, p: Pick<ReliefParameter, "helligkeit" | "kontrast" | "gamma" | "invertieren">): number {
  let t = (g - 0.5) * p.kontrast + 0.5 + p.helligkeit;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  if (p.gamma !== 1) t = t ** (1 / p.gamma);
  return p.invertieren ? 1 - t : t;
}
