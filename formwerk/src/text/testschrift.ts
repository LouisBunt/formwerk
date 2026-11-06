// Testschrift für Text zu Objekt (scripts/text-test.ts, e2e/text.spec.ts): eine kleine TrueType-Schrift mit bekannten
// Umrissen, Vorschüben und einem Kerning-Paar – Sollwerte der Tests stehen damit fest, statt aus der Schrift gelesen
// zu werden. Dazu Hüllen als Sammlung (TTC), WOFF (unkomprimiert, erlaubt) und WOFF2 (glyf/loca ohne Umformung,
// Brotli von außen, z. B. node:zlib). Rein, ohne DOM und ohne Node-Module.
//
// Einheiten: 1000 je em, Versalhöhe (OS/2 sCapHeight) 700, ascender 800, descender −200, lineGap 0.
//   „I“  Rechteck x 100…100+stamm, y 0…700                         Vorschub 300
//   „H“  ein Umriss: zwei Stämme 100 breit + Querbalken 300…400       Vorschub 600, Fläche 170 000
//   „O“  Quadrat 50…550 × 0…700 mit Loch 150…450 × 100…600           Vorschub 600, Fläche 200 000
//   „D“  Rand aus Strecken und zwei quadratischen Bögen (siehe D_PUNKTE) Vorschub 600
//   „ “  leer                                                         Vorschub 250
//   Kerning (kern-Tabelle, Format 0): I→H −50

export interface TestGlyph {
  zeichen: number | null; // Unicode, null = .notdef
  vorschub: number;
  umrisse: [number, number, boolean][][]; // je Kontur Punkte (x, y, auf der Kurve)
}

export interface TestSchriftDef {
  familie: string;
  stil: string;
  stamm?: number; // Breite des „I“ (Standard 100)
  kern?: number; // Kerning I→H (Standard −50)
}

// TrueType: Außenkontur im Uhrzeigersinn, Loch gegen den Uhrzeigersinn (y nach oben)
export const H_PUNKTE: [number, number][] = [[50, 0], [50, 700], [150, 700], [150, 400], [450, 400], [450, 700], [550, 700], [550, 0], [450, 0], [450, 300], [150, 300], [150, 0]];
export const D_PUNKTE: [number, number, boolean][] = [[100, 0, true], [100, 700, true], [300, 700, true], [550, 700, false], [550, 350, true], [550, 0, false], [300, 0, true]];
export const VERSAL = 700, EM = 1000, ASCENDER = 800, DESCENDER = -200;
export const VORSCHUB = { I: 300, H: 600, O: 600, D: 600, " ": 250 } as const;

export function testGlyphen(stamm = 100): TestGlyph[] {
  const auf = (p: [number, number][]): [number, number, boolean][] => p.map(([x, y]) => [x, y, true]);
  return [
    { zeichen: null, vorschub: 500, umrisse: [] },
    { zeichen: 0x20, vorschub: VORSCHUB[" "], umrisse: [] },
    { zeichen: 0x49, vorschub: VORSCHUB.I, umrisse: [auf([[100, 0], [100, 700], [100 + stamm, 700], [100 + stamm, 0]])] },
    { zeichen: 0x48, vorschub: VORSCHUB.H, umrisse: [auf(H_PUNKTE)] },
    { zeichen: 0x4f, vorschub: VORSCHUB.O, umrisse: [auf([[50, 0], [50, 700], [550, 700], [550, 0]]), auf([[150, 100], [450, 100], [450, 600], [150, 600]])] },
    { zeichen: 0x44, vorschub: VORSCHUB.D, umrisse: [D_PUNKTE] },
  ];
}
const GLYPH = { I: 2, H: 3 } as const;

// ── Bytes ───────────────────────────────────────────────────────────────────────────────────────────────

class Puffer {
  b: number[] = [];
  u8(v: number) { this.b.push(v & 0xff); return this; }
  u16(v: number) { return this.u8(v >> 8).u8(v); }
  i16(v: number) { return this.u16(v < 0 ? v + 0x10000 : v); }
  u32(v: number) { return this.u16(Math.floor(v / 0x10000) & 0xffff).u16(v & 0xffff); }
  tag(t: string) { for (let i = 0; i < 4; i++) this.u8(t.charCodeAt(i)); return this; }
  bytes(x: ArrayLike<number>) { for (let i = 0; i < x.length; i++) this.b.push(x[i]); return this; }
  fuellen(n = 4) { while (this.b.length % n) this.b.push(0); return this; }
  get laenge() { return this.b.length; }
  fertig() { return Uint8Array.from(this.b); }
}

function glyphBytes(g: TestGlyph): Uint8Array {
  if (!g.umrisse.length) return new Uint8Array(0);
  const alle = g.umrisse.flat();
  const xs = alle.map((p) => p[0]), ys = alle.map((p) => p[1]);
  const p = new Puffer().i16(g.umrisse.length).i16(Math.min(...xs)).i16(Math.min(...ys)).i16(Math.max(...xs)).i16(Math.max(...ys));
  let ende = -1;
  for (const u of g.umrisse) p.u16((ende += u.length));
  p.u16(0); // keine Instruktionen
  for (const [, , auf] of alle) p.u8(auf ? 1 : 0); // ohne Kurzformen: x/y als int16-Differenzen
  let x = 0;
  for (const q of alle) { p.i16(q[0] - x); x = q[0]; }
  let y = 0;
  for (const q of alle) { p.i16(q[1] - y); y = q[1]; }
  return p.fuellen().fertig();
}

function nameTabelle(namen: Record<number, string>): Uint8Array {
  const ids = Object.keys(namen).map(Number).sort((a, b) => a - b);
  const texte = ids.map((id) => {
    const p = new Puffer();
    for (const c of namen[id]) p.u16(c.charCodeAt(0));
    return p.fertig();
  });
  const p = new Puffer().u16(0).u16(ids.length).u16(6 + 12 * ids.length);
  let ofs = 0;
  ids.forEach((id, i) => {
    p.u16(3).u16(1).u16(0x409).u16(id).u16(texte[i].length).u16(ofs);
    ofs += texte[i].length;
  });
  for (const t of texte) p.bytes(t);
  return p.fertig();
}

function cmapTabelle(paare: [number, number][]): Uint8Array {
  // Format 4: je Zeichen ein Segment (idDelta), dazu das Abschluss-Segment 0xFFFF
  const seg = [...paare.sort((a, b) => a[0] - b[0]), [0xffff, 0] as [number, number]];
  const n = seg.length;
  const sub = new Puffer().u16(4).u16(16 + 8 * n).u16(0).u16(2 * n);
  const potenz = 2 ** Math.floor(Math.log2(n));
  sub.u16(2 * potenz).u16(Math.log2(potenz)).u16(2 * n - 2 * potenz);
  for (const [c] of seg) sub.u16(c);
  sub.u16(0);
  for (const [c] of seg) sub.u16(c);
  for (const [c, g] of seg) sub.u16(c === 0xffff ? 1 : (g - c + 0x10000) & 0xffff);
  for (let i = 0; i < n; i++) sub.u16(0);
  return new Puffer().u16(0).u16(1).u16(3).u16(1).u32(12).bytes(sub.fertig()).fertig();
}

/** Tabellen einer Testschrift (Tag → Bytes), sortiert nach Tag. */
export function testTabellen(def: TestSchriftDef): [string, Uint8Array][] {
  const glyphen = testGlyphen(def.stamm ?? 100);
  const n = glyphen.length;
  const daten = glyphen.map(glyphBytes);
  const loca = new Puffer();
  let ofs = 0;
  for (const d of daten) { loca.u32(ofs); ofs += d.length; }
  loca.u32(ofs);
  const glyf = new Puffer();
  for (const d of daten) glyf.bytes(d);
  const head = new Puffer().u32(0x10000).u32(0x10000).u32(0).u32(0x5f0f3cf5).u16(0x000b).u16(EM).u32(0).u32(0).u32(0).u32(0).i16(0).i16(0).i16(600).i16(VERSAL).u16(0).u16(8).i16(2).i16(1).i16(0);
  const hhea = new Puffer().u32(0x10000).i16(ASCENDER).i16(DESCENDER).i16(0).u16(600).i16(0).i16(0).i16(600).i16(1).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).u16(n);
  const maxPunkte = Math.max(...glyphen.map((g) => g.umrisse.flat().length)), maxUmrisse = Math.max(...glyphen.map((g) => g.umrisse.length));
  const maxp = new Puffer().u32(0x10000).u16(n).u16(maxPunkte).u16(maxUmrisse).u16(0).u16(0).u16(2).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0).u16(0);
  const os2 = new Puffer().u16(4).i16(500).u16(400).u16(5).u16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(0).i16(50).i16(300).i16(0);
  for (let i = 0; i < 10; i++) os2.u8(0); // PANOSE
  os2.u32(1).u32(0).u32(0).u32(0).tag("FWRK").u16(0x40).u16(0x20).u16(0x4f).i16(ASCENDER).i16(DESCENDER).i16(0).u16(ASCENDER).u16(-DESCENDER).u32(1).u32(0).i16(500).i16(VERSAL).u16(0).u16(0x20).u16(1);
  const hmtx = new Puffer();
  for (const g of glyphen) hmtx.u16(g.vorschub).i16(g.umrisse.length ? Math.min(...g.umrisse.flat().map((p) => p[0])) : 0);
  const post = new Puffer().u32(0x30000).u32(0).i16(-100).i16(50).u32(0).u32(0).u32(0).u32(0).u32(0);
  const cmap = cmapTabelle(glyphen.flatMap((g, i): [number, number][] => (g.zeichen === null ? [] : [[g.zeichen, i]])));
  const kern = new Puffer().u16(0).u16(1).u16(0).u16(14 + 6).u16(0x0001).u16(1).u16(6).u16(0).u16(0).u16(GLYPH.I).u16(GLYPH.H).i16(def.kern ?? -50);
  const ps = `${def.familie}-${def.stil}`.replace(/\s+/g, "");
  const name = nameTabelle({ 1: def.familie, 2: def.stil, 4: `${def.familie} ${def.stil}`, 6: ps });
  const t: [string, Uint8Array][] = [
    ["OS/2", os2.fertig()], ["cmap", cmap], ["glyf", glyf.fertig()], ["head", head.fertig()], ["hhea", hhea.fertig()], ["hmtx", hmtx.fertig()],
    ["kern", kern.fertig()], ["loca", loca.fertig()], ["maxp", maxp.fertig()], ["name", name], ["post", post.fertig()],
  ];
  return t.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

// sfnt ab Datei-Offset `basis` (Tabellen-Offsets sind absolut)
function sfnt(tabellen: [string, Uint8Array][], basis: number): Uint8Array {
  const n = tabellen.length;
  const potenz = 2 ** Math.floor(Math.log2(n));
  const p = new Puffer().u32(0x10000).u16(n).u16(16 * potenz).u16(Math.log2(potenz)).u16(16 * n - 16 * potenz);
  let ofs = basis + 12 + 16 * n;
  for (const [tag, d] of tabellen) {
    p.tag(tag).u32(0).u32(ofs).u32(d.length);
    ofs += Math.ceil(d.length / 4) * 4;
  }
  for (const [, d] of tabellen) p.bytes(d).fuellen();
  return p.fertig();
}

export const testTtf = (def: TestSchriftDef): Uint8Array => sfnt(testTabellen(def), 0);

/** Sammlung (TTC) aus mehreren Testschriften. */
export function testTtc(defs: TestSchriftDef[]): Uint8Array {
  const kopf = 12 + 4 * defs.length;
  const teile: Uint8Array[] = [];
  let ofs = kopf;
  const offsets: number[] = [];
  for (const d of defs) {
    offsets.push(ofs);
    const t = sfnt(testTabellen(d), ofs);
    teile.push(t);
    ofs += t.length;
  }
  const p = new Puffer().tag("ttcf").u32(0x10000).u32(defs.length);
  for (const o of offsets) p.u32(o);
  for (const t of teile) p.bytes(t);
  return p.fertig();
}

/** WOFF 1.0 mit unkomprimierten Tabellen (compLength = origLength ist erlaubt). */
export function testWoff(def: TestSchriftDef): Uint8Array {
  const tabellen = testTabellen(def);
  const n = tabellen.length;
  const sfntGroesse = 12 + 16 * n + tabellen.reduce((s, [, d]) => s + Math.ceil(d.length / 4) * 4, 0);
  let ofs = 44 + 20 * n;
  const verzeichnis = new Puffer();
  for (const [tag, d] of tabellen) {
    verzeichnis.tag(tag).u32(ofs).u32(d.length).u32(d.length).u32(0);
    ofs += Math.ceil(d.length / 4) * 4;
  }
  const p = new Puffer().tag("wOFF").u32(0x10000).u32(ofs).u16(n).u16(0).u32(sfntGroesse).u16(1).u16(0).u32(0).u32(0).u32(0).u32(0).u32(0);
  p.bytes(verzeichnis.fertig());
  for (const [, d] of tabellen) p.bytes(d).fuellen();
  return p.fertig();
}

const WOFF2_BEKANNT = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern"];

/** WOFF2 ohne Umformung (glyf/loca mit Version 3 = null-Transformation); brotli komprimiert den Tabellenstrom. */
export function testWoff2(def: TestSchriftDef, brotli: (b: Uint8Array) => Uint8Array): Uint8Array {
  const tabellen = testTabellen(def);
  const n = tabellen.length;
  const sfntGroesse = 12 + 16 * n + tabellen.reduce((s, [, d]) => s + Math.ceil(d.length / 4) * 4, 0);
  const vz = new Puffer();
  const base128 = (v: number) => {
    const teile: number[] = [];
    do { teile.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
    teile.forEach((x, i) => vz.u8(i < teile.length - 1 ? x | 0x80 : x));
  };
  for (const [tag, d] of tabellen) {
    const i = WOFF2_BEKANNT.indexOf(tag);
    const version = tag === "glyf" || tag === "loca" ? 3 : 0;
    vz.u8((version << 6) | (i >= 0 ? i : 63));
    if (i < 0) vz.tag(tag);
    base128(d.length);
  }
  const strom = new Puffer();
  for (const [, d] of tabellen) strom.bytes(d);
  const komprimiert = brotli(strom.fertig());
  const verzeichnis = vz.fertig();
  const laenge = Math.ceil((48 + verzeichnis.length + komprimiert.length) / 4) * 4;
  const p = new Puffer().tag("wOF2").u32(0x10000).u32(laenge).u16(n).u16(0).u32(sfntGroesse).u32(komprimiert.length).u16(1).u16(0).u32(0).u32(0).u32(0).u32(0).u32(0);
  p.bytes(verzeichnis).bytes(komprimiert).fuellen();
  return p.fertig();
}

// ── Sollwerte ───────────────────────────────────────────────────────────────────────────────────────────

const polyFlaeche = (p: [number, number][]) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0)) / 2;

/** Fläche in Einheiten² (analytisch; quadratischer Bogen: Sehnenpolygon + 2/3 des Kontrolldreiecks). */
export const FLAECHE = {
  I: (stamm = 100) => stamm * 700,
  H: polyFlaeche(H_PUNKTE),
  O: 500 * 700 - 300 * 500,
  D: (() => {
    const auf = D_PUNKTE.filter((p) => p[2]).map(([x, y]): [number, number] => [x, y]);
    const dreieck = (a: number[], b: number[], c: number[]) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    return polyFlaeche(auf) + (2 / 3) * dreieck([300, 700], [550, 700], [550, 350]) + (2 / 3) * dreieck([550, 350], [550, 0], [300, 0]);
  })(),
} as const;
