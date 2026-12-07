// Speicherformat der Haut („haut-fwh1“, HautRef in daten/schema.ts): eine Datei je Inhalt neben dem Netz
// (Formwerk/haut/<hash>.bin). Alles little-endian, gleiche Haut ⇒ gleiche Bytes ⇒ gleicher Hash.
//
//   Kopf      „FWH1“ · Knochenzahl (uint32) · Punktzahl (uint32)                                   12 Byte
//   Knochen   je Knochen: Namenslänge (uint16, UTF-8-Bytes) · Name · Eltern (int32, −1 = Wurzel) ·
//             Bindepose (16 × float64, spaltenweise)
//   Indizes   je Punkt HAUT_JE_PUNKT Knochennummern (uint16)
//   Gewichte  je Punkt HAUT_JE_PUNKT Gewichte (float32)
//   Ursprung  optional (HautUrsprung, cosplay/anpassen.ts): „URS1“ · je Punkt x y z (float32) · je Knochen die
//             Bindepose vor dem Umrechnen (16 × float64). Fehlt er, endet die Datei nach den Gewichten.
//
// Geteiltes Skelett („haut-fwh2“, additiv – „haut-fwh1“ wird weiter geschrieben und gelesen): tragen mehrere Netze eines
// Projekts dasselbe Skelett (Teile einer FBX), steht es nur einmal im Projekt, als eigene Datei daneben
// (Formwerk/haut/<hash>.bin, Format „FWS1“), und jede Haut nennt nur seinen Hash – sonst wüchse jede gespeicherte
// Datei mit Teile × Knochen:
//   Skelett   „FWS1“ · Knochenzahl (uint32) · Knochen wie oben
//   Haut      „FWH2“ · Knochenzahl (uint32) · Punktzahl (uint32) · SHA-256 des Skeletts (32 Byte) · Indizes · Gewichte ·
//             optional „URS2“ · SHA-256 des Ursprung-Skeletts (32 Byte) · je Punkt x y z (float32)
//
// Die Datei ist fremder Inhalt: hautDekodieren wirft nie, sondern nennt den Grund; es prüft Längen, Zahlen und Nummern
// (haut.ts hautPruefen), bevor etwas angelegt wird, das von der Datei abhängt.

import { HAUT_JE_PUNKT, HAUT_KNOCHEN_MAX, HAUT_NAME_MAX, type Haut, type Knochen, hautPruefen, skelettPruefen } from "./haut.ts";
import { tr } from "../sprache/sprache.ts";

export const HAUT_FORMAT = "haut-fwh1";
const KENNUNG = 0x31485746; // „FWH1“ little-endian gelesen
const KOPF = 12;
const KNOCHEN_FEST = 2 + 4 + 16 * 8; // ohne Namen
const URSPRUNG = 0x31535255; // „URS1“ little-endian gelesen
export const HAUT_FORMAT_GETEILT = "haut-fwh2";
const KENNUNG_GETEILT = 0x32485746; // „FWH2“
const KENNUNG_SKELETT = 0x31535746; // „FWS1“
const URSPRUNG_GETEILT = 0x32535255; // „URS2“
const KOPF_GETEILT = KOPF + 32;
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const UTF8 = new TextEncoder();

function knochenBytes(ks: readonly Knochen[]): { namen: Uint8Array[]; bytes: number } {
  const namen = ks.map((k) => UTF8.encode(k.name));
  return { namen, bytes: namen.reduce((s, n) => s + KNOCHEN_FEST + n.length, 0) };
}
function knochenSchreiben(dv: DataView, aus: Uint8Array, o: number, ks: readonly Knochen[], namen: Uint8Array[]): number {
  ks.forEach((k, i) => {
    dv.setUint16(o, namen[i].length, true);
    aus.set(namen[i], o + 2);
    o += 2 + namen[i].length;
    dv.setInt32(o, k.eltern, true);
    o += 4;
    for (const x of k.bindung) (dv.setFloat64(o, x, true), (o += 8));
  });
  return o;
}
// Knochen ab `o`; Rückgabe die Liste und das Ende, oder der Grund
function knochenLesen(d: Uint8Array, dv: DataView, o: number, nk: number): { knochen: Knochen[]; o: number } | string {
  const knochen: Knochen[] = [];
  const text = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < nk; i++) {
    if (o + 2 > d.byteLength) return tr("zu kurz");
    const n = dv.getUint16(o, true);
    if (n > HAUT_NAME_MAX || o + 2 + n + 4 + 128 > d.byteLength) return tr`Knochen ${i}`;
    const name = text.decode(d.subarray(o + 2, o + 2 + n));
    o += 2 + n;
    const eltern = dv.getInt32(o, true);
    o += 4;
    const bindung: number[] = [];
    for (let j = 0; j < 16; j++, o += 8) bindung.push(dv.getFloat64(o, true));
    knochen.push({ name, eltern, bindung });
  }
  return { knochen, o };
}
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
function hexSchreiben(aus: Uint8Array, o: number, h: string): void {
  if (!/^[0-9a-f]{64}$/.test(h)) throw new Error(tr`Skelett-Verweis ungültig: ${h.slice(0, 70)}`);
  for (let i = 0; i < 32; i++) aus[o + i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
}
function gewichteSchreiben(dv: DataView, aus: Uint8Array, o: number, h: Haut): number {
  if (LITTLE_ENDIAN) {
    aus.set(new Uint8Array(h.indizes.buffer, h.indizes.byteOffset, h.indizes.byteLength), o);
    aus.set(new Uint8Array(h.gewichte.buffer, h.gewichte.byteOffset, h.gewichte.byteLength), o + h.indizes.byteLength);
    return o + h.indizes.byteLength + h.gewichte.byteLength;
  }
  for (const x of h.indizes) (dv.setUint16(o, x, true), (o += 2));
  for (const x of h.gewichte) (dv.setFloat32(o, x, true), (o += 4));
  return o;
}
function gewichteLesen(d: Uint8Array, dv: DataView, o: number, je: number): { indizes: Uint16Array; gewichte: Float32Array } {
  const indizes = new Uint16Array(je);
  const gewichte = new Float32Array(je);
  if (LITTLE_ENDIAN) {
    new Uint8Array(indizes.buffer).set(d.subarray(o, o + 2 * je)); // kopiert: Ausrichtung egal
    new Uint8Array(gewichte.buffer).set(d.subarray(o + 2 * je, o + 6 * je));
  } else {
    for (let i = 0; i < je; i++) indizes[i] = dv.getUint16(o + 2 * i, true);
    for (let i = 0; i < je; i++) gewichte[i] = dv.getFloat32(o + 2 * je + 4 * i, true);
  }
  return { indizes, gewichte };
}

/** Skelett als eigene Datei („FWS1“) – gleiche Knochen ⇒ gleiche Bytes ⇒ gleicher Hash. */
export function skelettKodieren(ks: readonly Knochen[]): Uint8Array {
  const fehler = skelettPruefen(ks);
  if (fehler) throw new Error(tr`Skelett ungültig: ${fehler}`);
  const { namen, bytes } = knochenBytes(ks);
  const aus = new Uint8Array(8 + bytes);
  const dv = new DataView(aus.buffer);
  dv.setUint32(0, KENNUNG_SKELETT, true);
  dv.setUint32(4, ks.length, true);
  knochenSchreiben(dv, aus, 8, ks, namen);
  return aus;
}

/** Skelett aus einer „FWS1“-Datei. Wirft nie: `{ fehler }` nennt den Grund. */
export function skelettDekodieren(d: Uint8Array): { knochen: Knochen[] } | { fehler: string } {
  try {
    if (d.byteLength < 8) return { fehler: tr("zu kurz") };
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    if (dv.getUint32(0, true) !== KENNUNG_SKELETT) return { fehler: tr("Kennung") };
    const nk = dv.getUint32(4, true);
    if (nk < 1 || nk > HAUT_KNOCHEN_MAX) return { fehler: tr`Knochenzahl ${nk}` };
    if (d.byteLength < 8 + nk * KNOCHEN_FEST) return { fehler: tr("zu kurz") };
    const r = knochenLesen(d, dv, 8, nk);
    if (typeof r === "string") return { fehler: r };
    if (r.o !== d.byteLength) return { fehler: tr("Länge") };
    const fehler = skelettPruefen(r.knochen);
    return fehler ? { fehler } : { knochen: r.knochen };
  } catch (e) {
    return { fehler: e instanceof Error ? e.message : tr("nicht lesbar") };
  }
}

/**
 * Haut mit geteiltem Skelett („FWH2“): `skelett` (und beim Ursprung `ursprungSkelett`) ist der SHA-256 (hex) der
 * Skelett-Datei aus skelettKodieren, die der Aufrufer selbst ablegt.
 */
export function hautKodierenGeteilt(h: Haut, skelett: string, ursprungSkelett?: string): Uint8Array {
  const punkte = h.gewichte.length / HAUT_JE_PUNKT;
  const fehler = hautPruefen(h, punkte);
  if (fehler) throw new Error(tr`Haut ungültig: ${fehler}`);
  const u = h.ursprung;
  if (u && !ursprungSkelett) throw new Error(tr("Haut ungültig: Skelett des Ursprungs fehlt"));
  const aus = new Uint8Array(KOPF_GETEILT + h.indizes.byteLength + h.gewichte.byteLength + (u ? 4 + 32 + u.positionen.byteLength : 0));
  const dv = new DataView(aus.buffer);
  dv.setUint32(0, KENNUNG_GETEILT, true);
  dv.setUint32(4, h.knochen.length, true);
  dv.setUint32(8, punkte, true);
  hexSchreiben(aus, KOPF, skelett);
  let o = gewichteSchreiben(dv, aus, KOPF_GETEILT, h);
  if (u) {
    dv.setUint32(o, URSPRUNG_GETEILT, true);
    hexSchreiben(aus, o + 4, ursprungSkelett!);
    o += 36;
    for (const x of u.positionen) (dv.setFloat32(o, x, true), (o += 4));
  }
  return aus;
}

/** Welche Skelett-Dateien (SHA-256, hex) eine Haut-Datei braucht: leer bei „FWH1“ (das Skelett steht darin). */
export function hautSkelettVerweise(d: Uint8Array): string[] {
  if (d.byteLength < KOPF_GETEILT) return [];
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (dv.getUint32(0, true) !== KENNUNG_GETEILT) return [];
  const aus = [hex(d.subarray(KOPF, KOPF_GETEILT))];
  const ohneUrsprung = KOPF_GETEILT + dv.getUint32(8, true) * HAUT_JE_PUNKT * 6;
  if (d.byteLength >= ohneUrsprung + 36 && dv.getUint32(ohneUrsprung, true) === URSPRUNG_GETEILT) aus.push(hex(d.subarray(ohneUrsprung + 4, ohneUrsprung + 36)));
  return aus;
}

export function hautKodieren(h: Haut): Uint8Array {
  const punkte = h.gewichte.length / HAUT_JE_PUNKT;
  const fehler = hautPruefen(h, punkte);
  if (fehler) throw new Error(tr`Haut ungültig: ${fehler}`);
  const { namen, bytes } = knochenBytes(h.knochen);
  const u = h.ursprung;
  const ursprungBytes = u ? 4 + u.positionen.byteLength + u.knochen.length * 16 * 8 : 0;
  const aus = new Uint8Array(KOPF + bytes + h.indizes.byteLength + h.gewichte.byteLength + ursprungBytes);
  const dv = new DataView(aus.buffer);
  dv.setUint32(0, KENNUNG, true);
  dv.setUint32(4, h.knochen.length, true);
  dv.setUint32(8, punkte, true);
  let o = gewichteSchreiben(dv, aus, knochenSchreiben(dv, aus, KOPF, h.knochen, namen), h);
  if (u) {
    dv.setUint32(o, URSPRUNG, true);
    o += 4;
    for (const x of u.positionen) (dv.setFloat32(o, x, true), (o += 4));
    for (const k of u.knochen) for (const x of k.bindung) (dv.setFloat64(o, x, true), (o += 8));
  }
  return aus;
}

/**
 * Haut aus den Bytes; `punkte` = Punktzahl des Netzes, zu dem sie gehört. „FWH2“ braucht die Skelette, die
 * hautSkelettVerweise nennt (`skelette`: Hash → Knochen, schon geprüft). Wirft nie: `{ fehler }` nennt den Grund.
 */
export function hautDekodieren(d: Uint8Array, punkte: number, skelette?: (hash: string) => readonly Knochen[] | undefined): { haut: Haut } | { fehler: string } {
  try {
    const kaputt = (was: string) => ({ fehler: was });
    if (d.byteLength < KOPF) return kaputt(tr("zu kurz"));
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const kennung = dv.getUint32(0, true);
    if (kennung !== KENNUNG && kennung !== KENNUNG_GETEILT) return kaputt(tr("Kennung"));
    const nk = dv.getUint32(4, true);
    const np = dv.getUint32(8, true);
    if (nk < 1 || nk > HAUT_KNOCHEN_MAX) return kaputt(tr`Knochenzahl ${nk}`);
    if (np !== punkte) return kaputt(tr`Punktzahl ${np} statt ${punkte}`);
    const je = np * HAUT_JE_PUNKT;
    if (kennung === KENNUNG_GETEILT) {
      const ohneUrsprung = KOPF_GETEILT + 6 * je;
      const mitUrsprung = ohneUrsprung + 36 + 12 * np;
      if (d.byteLength !== ohneUrsprung && d.byteLength !== mitUrsprung) return kaputt(d.byteLength < ohneUrsprung ? tr("zu kurz") : tr("Länge"));
      const skelett = (an: number) => skelette?.(hex(d.subarray(an, an + 32)));
      const knochen = skelett(KOPF);
      if (!knochen) return kaputt(tr("Skelett fehlt"));
      if (knochen.length !== nk) return kaputt(tr("Knochenzahl passt nicht zum Skelett"));
      let haut: Haut = { knochen, ...gewichteLesen(d, dv, KOPF_GETEILT, je) };
      if (d.byteLength === mitUrsprung) {
        if (dv.getUint32(ohneUrsprung, true) !== URSPRUNG_GETEILT) return kaputt(tr("Kennung des Ursprungs"));
        const alt = skelett(ohneUrsprung + 4);
        if (!alt) return kaputt(tr("Skelett des Ursprungs fehlt"));
        const positionen = new Float32Array(3 * np);
        for (let i = 0, u = ohneUrsprung + 36; i < positionen.length; i++, u += 4) positionen[i] = dv.getFloat32(u, true);
        haut = { ...haut, ursprung: { positionen, knochen: alt } };
      }
      const fehler = hautPruefen(haut, punkte);
      return fehler ? kaputt(fehler) : { haut };
    }
    // Mindestgröße zuerst: ein erfundener Kopf soll nichts Großes anlegen lassen
    if (d.byteLength < KOPF + nk * KNOCHEN_FEST + np * HAUT_JE_PUNKT * 6) return kaputt(tr("zu kurz"));
    const r = knochenLesen(d, dv, KOPF, nk);
    if (typeof r === "string") return kaputt(r);
    const { knochen, o } = r;
    const ohneUrsprung = o + 2 * je + 4 * je;
    const mitUrsprung = ohneUrsprung + 4 + 12 * np + 128 * nk;
    if (d.byteLength !== ohneUrsprung && d.byteLength !== mitUrsprung) return kaputt(tr("Länge"));
    let haut: Haut = { knochen, ...gewichteLesen(d, dv, o, je) };
    if (d.byteLength === mitUrsprung) {
      let u = ohneUrsprung;
      if (dv.getUint32(u, true) !== URSPRUNG) return kaputt(tr("Kennung des Ursprungs"));
      u += 4;
      const positionen = new Float32Array(3 * np);
      for (let i = 0; i < positionen.length; i++, u += 4) positionen[i] = dv.getFloat32(u, true);
      const alt: Knochen[] = knochen.map((k) => {
        const bindung: number[] = [];
        for (let j = 0; j < 16; j++, u += 8) bindung.push(dv.getFloat64(u, true));
        return { ...k, bindung };
      });
      haut = { ...haut, ursprung: { positionen, knochen: alt } };
    }
    const fehler = hautPruefen(haut, punkte);
    return fehler ? kaputt(fehler) : { haut };
  } catch (e) {
    return { fehler: e instanceof Error ? e.message : tr("nicht lesbar") }; // etwa ungültiges UTF-8 im Namen
  }
}
