// Bildgröße und Auflösung aus dem Dateikopf: PNG (IHDR, pHYs), JPEG (SOFn, JFIF-Dichte), WebP (VP8, VP8L, VP8X).
// Rein, ohne Dekodieren – für die Vorgabe der Breite in mm beim Referenzbild (mit DPI aus der Datei maßstäblich).

import { tr } from "../sprache/sprache.ts";

export interface BildKopf {
  art: "png" | "jpg" | "webp";
  breite: number; // Pixel
  hoehe: number;
  pxJeMm: number | null; // aus der Datei (null: nicht angegeben)
}

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export function bildKopfLesen(d: Uint8Array, wo = tr("Bild")): BildKopf {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const latin = (a: number, n: number) => String.fromCharCode(...d.subarray(a, a + n));
  if (d.byteLength >= 24 && d[0] === 0x89 && latin(1, 3) === "PNG") {
    const breite = dv.getUint32(16), hoehe = dv.getUint32(20);
    let pxJeMm: number | null = null;
    for (let o = 8; o + 12 <= d.byteLength; ) {
      const n = dv.getUint32(o), typ = latin(o + 4, 4);
      if (typ === "pHYs" && n >= 9 && d[o + 16] === 1) pxJeMm = dv.getUint32(o + 8) / 1000; // Einheit Meter
      if (typ === "IDAT" || typ === "IEND") break;
      o += 12 + n;
    }
    return { art: "png", breite, hoehe, pxJeMm: pxJeMm && pxJeMm > 0 ? pxJeMm : null };
  }
  if (d.byteLength >= 4 && d[0] === 0xff && d[1] === 0xd8) {
    let pxJeMm: number | null = null;
    for (let o = 2; o + 4 <= d.byteLength; ) {
      if (d[o] !== 0xff) {
        o++;
        continue;
      }
      const m = d[o + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
        o += m === 0xff ? 1 : 2;
        continue;
      }
      const n = dv.getUint16(o + 2);
      if (m === 0xe0 && latin(o + 4, 5) === "JFIF\0") {
        const einheit = d[o + 11], x = dv.getUint16(o + 12);
        if (einheit === 1 && x > 0) pxJeMm = x / 25.4;
        if (einheit === 2 && x > 0) pxJeMm = x / 10;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { art: "jpg", hoehe: dv.getUint16(o + 5), breite: dv.getUint16(o + 7), pxJeMm };
      }
      o += 2 + n;
    }
    throw fehler(tr`„${wo}“: JPEG ohne Bildgröße (abgeschnitten?)`);
  }
  if (d.byteLength >= 30 && latin(0, 4) === "RIFF" && latin(8, 4) === "WEBP") {
    const art = latin(12, 4);
    if (art === "VP8 ") return { art: "webp", breite: dv.getUint16(26, true) & 0x3fff, hoehe: dv.getUint16(28, true) & 0x3fff, pxJeMm: null };
    if (art === "VP8L") {
      const b = dv.getUint32(21, true);
      return { art: "webp", breite: (b & 0x3fff) + 1, hoehe: ((b >> 14) & 0x3fff) + 1, pxJeMm: null };
    }
    if (art === "VP8X") return { art: "webp", breite: 1 + (d[24] | (d[25] << 8) | (d[26] << 16)), hoehe: 1 + (d[27] | (d[28] << 8) | (d[29] << 16)), pxJeMm: null };
  }
  throw fehler(tr`„${wo}“ ist kein PNG, JPEG oder WebP`);
}
