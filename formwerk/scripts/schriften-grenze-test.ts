// Schriftleser im Hauptprozess (electron/schriften.cjs) gegen präparierte Schriften: Eine installierte Schrift ist
// fremde Eingabe. Geprüft wird, dass WOFF (zlib) und WOFF2 (Brotli) nie mehr Bytes liefern als angegeben (Dekompressions-
// bombe), dass die Summe der angegebenen Längen begrenzt ist, dass Namens- und Achsentabellen mit überzogenen
// Zählern nicht ausufern und dass eine kaputte Schrift nur sich selbst kostet – die übrigen Schriften im Ordner werden
// weiter gelesen, und die Echtschriften (WOFF/WOFF2 aus @fontsource) kommen unverändert heraus.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib, { brotliCompressSync, constants, deflateSync } from "node:zlib";
import { testTabellen, testTtf, testWoff, testWoff2 } from "../src/text/testschrift.ts";

// Beobachter an den Entpackern, die der Leser nutzt: größte je gelieferte Ausgabe. Eine Bombe, die vor dem Fehler
// erst entpackt wird, fiele hier auf (Speicher lässt sich dafür nicht zuverlässig messen: er ist gleich wieder frei).
let groessteAusgabe = 0, aufrufe = 0;
for (const n of ["inflate", "brotliDecompress"] as const) {
  const echt = zlib[n] as (...a: unknown[]) => unknown;
  (zlib as unknown as Record<string, unknown>)[n] = (...a: unknown[]) => {
    const rueck = a[a.length - 1] as (e: Error | null, r?: Buffer) => void;
    aufrufe++;
    a[a.length - 1] = (e: Error | null, r?: Buffer) => { groessteAusgabe = Math.max(groessteAusgabe, r?.length ?? 0); rueck(e, r); };
    return echt(...a);
  };
}

const require = createRequire(import.meta.url);
const sc = require("../electron/schriften.cjs") as {
  MAX_ENTPACKT: number;
  schnitteLesen(daten: Uint8Array): Promise<{ format: string; schnitte: { index: number; name: string; achsen: unknown[] }[] }>;
  schriftenEinlesen(o?: { ordner?: string[]; protokoll?: (...t: string[]) => void }): Promise<{ schriften: { name: string; format: string }[]; fehler: { pfad: string; grund: string }[] }>;
};

let anzahl = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  anzahl++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
}

const DEF = { familie: "Formwerk Grenze", stil: "Regular" };
const MB = 1024 * 1024;
const BOMBE = 64 * MB; // wirklich entpackt, falls die Grenze fehlt – klein genug für den Testrechner
const nullen = new Uint8Array(BOMBE);

class P {
  b: number[] = [];
  u16(v: number) { this.b.push((v >> 8) & 255, v & 255); return this; }
  u32(v: number) { return this.u16(Math.floor(v / 65536) & 0xffff).u16(v & 0xffff); }
  tag(t: string) { for (let i = 0; i < 4; i++) this.b.push(t.charCodeAt(i)); return this; }
  bytes(x: ArrayLike<number>) { for (let i = 0; i < x.length; i++) this.b.push(x[i]); return this; }
  fuellen() { while (this.b.length % 4) this.b.push(0); return this; }
}

/** WOFF mit frei wählbarem Eintrag je Tabelle: [tag, gespeicherte Bytes, angegebene entpackte Länge]. */
function woffRoh(eintraege: [string, Uint8Array, number][]): Uint8Array {
  const n = eintraege.length;
  let ofs = 44 + 20 * n;
  const vz = new P();
  for (const [tag, roh, laenge] of eintraege) {
    vz.tag(tag).u32(ofs).u32(roh.length).u32(laenge).u32(0);
    ofs += Math.ceil(roh.length / 4) * 4;
  }
  const p = new P().tag("wOFF").u32(0x10000).u32(ofs).u16(n).u16(0).u32(0).u16(1).u16(0).u32(0).u32(0).u32(0).u32(0).u32(0);
  p.bytes(vz.b);
  for (const [, roh] of eintraege) p.bytes(roh).fuellen();
  return Uint8Array.from(p.b);
}
const echteTabellen = () => testTabellen(DEF);
/** name-Tabelle mit Füllbytes dahinter, damit zlib sie wirklich verkleinert (gepackt gespeichert wird nur, was kleiner wird). */
const namePolster = () => verbinden([echteTabellen().find(([t]) => t === "name")![1], new Uint8Array(4000)]);

/** WOFF, dessen „name“-Tabelle zlib-gepackt weit mehr liefert, als das Verzeichnis angibt. */
function woffBombe(): Uint8Array {
  const bombe = deflateSync(nullen);
  const angegeben = bombe.length + 1; // knapp mehr als gespeichert, damit zlib-Entpacken überhaupt versucht wird
  return woffRoh(echteTabellen().map(([t, d]) => (t === "name" ? [t, bombe, angegeben] : [t, d, d.length])) as [string, Uint8Array, number][]);
}

function base128(v: number): number[] {
  const t: number[] = [];
  do { t.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
  return t.map((x, i) => (i < t.length - 1 ? x | 0x80 : x));
}
const WOFF2_BEKANNT = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern"];
/** WOFF2 (glyf/loca ohne Umformung) mit angegebenen Längen und frei wählbarem Strom. */
function woff2Roh(def: [string, number][], strom: Uint8Array): Uint8Array {
  const vz: number[] = [];
  for (const [tag, laenge] of def) {
    const i = WOFF2_BEKANNT.indexOf(tag);
    vz.push(((tag === "glyf" || tag === "loca" ? 3 : 0) << 6) | (i >= 0 ? i : 63));
    if (i < 0) for (let k = 0; k < 4; k++) vz.push(tag.charCodeAt(k));
    vz.push(...base128(laenge));
  }
  const komp = new Uint8Array(brotliCompressSync(strom, { params: { [constants.BROTLI_PARAM_QUALITY]: 1, [constants.BROTLI_PARAM_SIZE_HINT]: strom.length } }));
  const p = new P().tag("wOF2").u32(0x10000).u32(0).u16(def.length).u16(0).u32(0).u32(komp.length).u16(1).u16(0).u32(0).u32(0).u32(0).u32(0).u32(0);
  p.bytes(vz).bytes(komp).fuellen();
  return Uint8Array.from(p.b);
}
const verbinden = (teile: Uint8Array[]) => {
  const r = new Uint8Array(teile.reduce((s, t) => s + t.length, 0));
  let o = 0;
  for (const t of teile) { r.set(t, o); o += t.length; }
  return r;
};
const echteDef = (): [string, number][] => echteTabellen().map(([t, d]) => [t, d.length]);
const echterStrom = () => verbinden(echteTabellen().map(([, d]) => d));

// ── Gegenprobe der Gutfälle: die Hilfsbauer selbst erzeugen lesbare Schriften ───────────────────────────────────

await test("Hilfsbauer: ehrliches WOFF und WOFF2 mit angegebenen Längen werden gelesen", async () => {
  const w = await sc.schnitteLesen(woffRoh(echteTabellen().map(([t, d]) => [t, d, d.length])));
  assert.equal(w.schnitte[0].name, "Formwerk Grenze Regular");
  const z = await sc.schnitteLesen(woffRoh(echteTabellen().map(([t, d]) => (t === "name" ? [t, new Uint8Array(deflateSync(namePolster())), namePolster().length] : [t, d, d.length])) as [string, Uint8Array, number][]));
  assert.equal(z.schnitte[0].name, "Formwerk Grenze Regular");
  const w2 = await sc.schnitteLesen(woff2Roh(echteDef(), echterStrom()));
  assert.equal(w2.schnitte[0].name, "Formwerk Grenze Regular");
});

// ── WOFF ─────────────────────────────────────────────────────────────────────────────────────────────────

await test("WOFF: zlib liefert mehr, als das Verzeichnis angibt → Fehler, nichts wird aufgebläht", async () => {
  groessteAusgabe = 0;
  await assert.rejects(sc.schnitteLesen(woffBombe()), /WOFF/);
  assert.ok(groessteAusgabe < MB, `die Bombe wurde auf ${groessteAusgabe} Bytes entpackt`);
});

await test("WOFF: zlib liefert weniger als angegeben → Fehler", async () => {
  const d = namePolster();
  await assert.rejects(sc.schnitteLesen(woffRoh(echteTabellen().map(([t, x]) => (t === "name" ? [t, new Uint8Array(deflateSync(d)), d.length + 50] : [t, x, x.length])) as [string, Uint8Array, number][])), /WOFF/);
});

await test("WOFF: angegebene Länge über der Obergrenze der ganzen Schrift → Fehler vor dem Entpacken", async () => {
  const klein = new Uint8Array(deflateSync(new Uint8Array(100)));
  const vorher = aufrufe;
  await assert.rejects(sc.schnitteLesen(woffRoh([["name", klein, sc.MAX_ENTPACKT + 1]])), /WOFF/);
  // Summe mehrerer Tabellen, jede für sich unter der Grenze
  const je = Math.floor(sc.MAX_ENTPACKT / 2) + 1;
  await assert.rejects(sc.schnitteLesen(woffRoh([["name", klein, je], ["fvar", klein, je]])), /WOFF/);
  await assert.rejects(sc.schnitteLesen(woffRoh([["name", klein, 0xffffffff]])), /WOFF/);
  assert.equal(aufrufe, vorher, "es wurde nichts entpackt");
});

await test("WOFF: gespeichert größer als angegeben (komp > laenge) → Fehler", async () => {
  await assert.rejects(sc.schnitteLesen(woffRoh([["name", new Uint8Array(200), 100]])), /WOFF/);
});

// ── WOFF2 ────────────────────────────────────────────────────────────────────────────────────────────────

await test("WOFF2: Brotli liefert mehr als die Summe der Tabellenlängen → Fehler, nichts wird aufgebläht", async () => {
  groessteAusgabe = 0;
  await assert.rejects(sc.schnitteLesen(woff2Roh(echteDef(), verbinden([echterStrom(), nullen]))), /WOFF2/);
  assert.ok(groessteAusgabe < MB, `die Bombe wurde auf ${groessteAusgabe} Bytes entpackt`);
});

await test("WOFF2: Brotli liefert weniger als angegeben → Fehler", async () => {
  const s = echterStrom();
  await assert.rejects(sc.schnitteLesen(woff2Roh(echteDef(), s.subarray(0, s.length - 8))), /WOFF2/);
});

await test("WOFF2: angegebene Längen über der Obergrenze (Summe, auch bei 35-Bit-Zahlen) → Fehler vor dem Entpacken", async () => {
  const je = Math.floor(sc.MAX_ENTPACKT / 2) + 1;
  const vorher = aufrufe;
  await assert.rejects(sc.schnitteLesen(woff2Roh([["name", je], ["fvar", je]], new Uint8Array(16))), /WOFF2/);
  await assert.rejects(sc.schnitteLesen(woff2Roh([["name", 2 ** 34]], new Uint8Array(16))), /WOFF2/);
  assert.equal(aufrufe, vorher, "es wurde nichts entpackt");
});

// ── Weitere Lesewege ─────────────────────────────────────────────────────────────────────────────────────

/** TTF, bei dem eine Tabelle durch eigene Bytes ersetzt ist (Verzeichnis neu gebaut). */
function ttfMit(ersatz: Record<string, Uint8Array>): Uint8Array {
  const t = echteTabellen().map(([tag, d]) => [tag, ersatz[tag] ?? d] as [string, Uint8Array]);
  if (!t.some(([x]) => x === "fvar") && ersatz.fvar) t.push(["fvar", ersatz.fvar]);
  const n = t.length;
  const p = new P().u32(0x10000).u16(n).u16(0).u16(0).u16(0);
  let ofs = 12 + 16 * n;
  for (const [tag, d] of t) { p.tag(tag).u32(0).u32(ofs).u32(d.length); ofs += Math.ceil(d.length / 4) * 4; }
  for (const [, d] of t) p.bytes(d).fuellen();
  return Uint8Array.from(p.b);
}

await test("name-Tabelle mit 65535 überlappenden Riesen-Einträgen: schnell fertig, Namen bleiben beschränkt", async () => {
  const n = 65535, kopf = 6 + 12 * n;
  const b = new Uint8Array(kopf + 65535);
  const v = new DataView(b.buffer);
  v.setUint16(2, n); v.setUint16(4, kopf);
  for (let i = 0; i < n; i++) {
    const r = 6 + 12 * i;
    v.setUint16(r, 3); v.setUint16(r + 2, 1); v.setUint16(r + 4, 0x409); v.setUint16(r + 6, i); v.setUint16(r + 8, 65534); v.setUint16(r + 10, 0);
    b[kopf + (i % 65000)] = 0x41;
  }
  const t0 = performance.now();
  const r = await sc.schnitteLesen(ttfMit({ name: b }));
  assert.ok(performance.now() - t0 < 3000, `dauert ${(performance.now() - t0).toFixed(0)} ms`);
  assert.ok(r.schnitte[0].name.length <= 1024, `Name hat ${r.schnitte[0].name.length} Zeichen`);
});

await test("fvar mit 65535 Achsen (Größe 0): höchstens die zulässige Achsenzahl kommt heraus, sonst Fehler", async () => {
  const b = new Uint8Array(64);
  const v = new DataView(b.buffer);
  v.setUint16(4, 16); v.setUint16(8, 65535); v.setUint16(10, 0);
  const r = await sc.schnitteLesen(ttfMit({ fvar: b })).catch(() => null);
  assert.ok(r === null || r.schnitte[0].achsen.length <= 64, `${r?.schnitte[0].achsen.length} Achsen`);
});

await test("Tabellenverzeichnis: unplausible Anzahl und Versätze hinter dem Dateiende → Fehler bzw. Tabelle fehlt, kein Absturz", async () => {
  const b = new Uint8Array(testTtf(DEF));
  const v = new DataView(b.buffer);
  v.setUint16(4, 60000);
  await assert.rejects(sc.schnitteLesen(b), /Tabellenverzeichnis/);
  const c = new Uint8Array(testTtf(DEF));
  const w = new DataView(c.buffer);
  for (let i = 0; i < w.getUint16(4); i++) w.setUint32(12 + 16 * i + 8, 0xfffffff0);
  const r = await sc.schnitteLesen(c);
  assert.equal(r.schnitte[0].name, "");
});

// ── Ordner: eine kaputte Schrift kostet nur sich selbst ──────────────────────────────────────────────────

const ordner = await mkdtemp(join(tmpdir(), "formwerk-schriftfest-"));
try {
  await test("Ordner mit Bomben: gute Schriften bleiben, Bomben stehen in fehler und im Protokoll", async () => {
    await writeFile(join(ordner, "gut.ttf"), testTtf({ familie: "Gut Ttf", stil: "Regular" }));
    await writeFile(join(ordner, "gut.woff"), testWoff({ familie: "Gut Woff", stil: "Regular" }));
    await writeFile(join(ordner, "gut.woff2"), testWoff2({ familie: "Gut Woff2", stil: "Regular" }, (x) => new Uint8Array(brotliCompressSync(x))));
    await writeFile(join(ordner, "bombe.woff"), woffBombe());
    await writeFile(join(ordner, "bombe.woff2"), woff2Roh(echteDef(), verbinden([echterStrom(), nullen])));
    await writeFile(join(ordner, "riesig.woff"), woffRoh([["name", new Uint8Array(deflateSync(new Uint8Array(10))), 0xffffffff]]));
    const zeilen: string[] = [];
    groessteAusgabe = 0;
    const l = await sc.schriftenEinlesen({ ordner: [ordner], protokoll: (...t) => zeilen.push(t.join(" ")) });
    assert.deepEqual(l.schriften.map((s) => s.name), ["Gut Ttf Regular", "Gut Woff Regular", "Gut Woff2 Regular"]);
    assert.deepEqual(l.fehler.map((e) => e.pfad.split(/[\\/]/).pop()).sort(), ["bombe.woff", "bombe.woff2", "riesig.woff"]);
    for (const n of ["bombe.woff", "bombe.woff2", "riesig.woff"]) assert.ok(zeilen.some((z) => z.includes(n)), `${n} nicht protokolliert: ${zeilen.join(" | ")}`);
    assert.ok(groessteAusgabe < MB, `Bomben wurden auf ${groessteAusgabe} Bytes entpackt`);
    // zweites Einlesen: aus dem Zwischenspeicher, kein neuer Entpackversuch, kein neues Protokoll
    zeilen.length = 0;
    const l2 = await sc.schriftenEinlesen({ ordner: [ordner], protokoll: (...t) => zeilen.push(t.join(" ")) });
    assert.equal(l2.fehler.length, 3);
    assert.equal(zeilen.length, 0);
  });

  await test("echte WOFF/WOFF2 (IBM Plex Sans, @fontsource): dieselben Namen, weiter lesbar", async () => {
    const quelle = join(import.meta.dirname, "../node_modules/@fontsource/ibm-plex-sans/files");
    if (!existsSync(quelle)) return console.log("  (übersprungen: @fontsource fehlt)");
    const n = "ibm-plex-sans-latin-400-normal";
    const w2 = await sc.schnitteLesen(new Uint8Array(await readFile(join(quelle, `${n}.woff2`))));
    const w1 = await sc.schnitteLesen(new Uint8Array(await readFile(join(quelle, `${n}.woff`))));
    assert.equal(w2.format, "woff2");
    assert.equal(w1.format, "woff");
    assert.equal(w2.schnitte[0].name, "IBM Plex Sans Regular");
    assert.equal(w1.schnitte[0].name, w2.schnitte[0].name);
  });
} finally {
  await rm(ordner, { recursive: true, force: true });
}

console.log(`${anzahl} Tests grün`);
