// Härtetest für Dateien aus dem Netz: Zip-Bomben und Fächer aus mehrfach eingesetzten Teilen. Jede Datei entsteht im
// Speicher, nichts liegt im Repo, Electron und Rechenkern braucht es nicht.
//   Zip (import/zip.ts, projektLesen, 3MF/AMF-Import): eine 3MF, deren Einträge alle denselben gepackten Block nennen
//     (65 KB → 512 MB), wird abgelehnt, ohne etwas zu entpacken; ebenso Größenangaben über der Grenze, ein Packverhältnis
//     über 100 bei großen Einträgen und mehr als das 50-Fache der Datei insgesamt. Einträge, die niemand braucht,
//     bleiben gepackt; ein Eintrag, der mehr liefert als angegeben, bricht nach dem ersten Stück ab (fflate entpackte
//     sonst den ganzen Strom ins Leere: 1 GB ≈ 6 s Rechenzeit); Füllbytes hinter dem Strom liest niemand. Jeder
//     Fehlerpfad des Lesers hat seine Meldung. Echte Dateien lesen sich gleich.
//   Fächer (3MF-Komponenten, AMF-Instanzen, glTF-Instanzen, DXF-Blöcke): eine Grenze für die ganze Datei, vor dem
//     Kopieren geschätzt – die Meldung nennt die volle Zahl, die nur eine Schätzung vorab kennen kann. Gezählt werden
//     Einzelteile, Dreiecke und Punkte, bei DXF auch die Einträge, die nichts zeichnen. glTF schon vor dem Lader (er
//     legt Instanz-Listen und Accessoren ohne Daten nach den Zahlen im JSON an).
//   FBX: gepackte Zahlenfelder entpackt der Lader ohne Grenze – geprüft wird vorher, dass jedes höchstens seine Angabe
//     ergibt; wo die Prüfung nicht weiterkommt, ist die Datei beschädigt. Namen, Zahlen und Textzeilen liest die Prüfung
//     wie der Lader (Nullbyte, BOM, jede Zahlenart, „-0“, Fortsetzungszeilen); Modelle und Listen sind begrenzt.
//   glTF: der Lader bekommt nur, was Formwerk nutzt – Erweiterungen aus einer festen Liste, gekürzte Namen, nur die
//     Standardszene (auch wenn sie nicht Szene 0 ist).
// Zeitgrenzen: wirksame Dauer (min aus Wand- und Rechenzeit, scripts/zeitbudget.ts) – die Ablehnung dauert
// Millisekunden, der alte Weg Sekunden. Die großen Fächer (2^32 Teile, 20^7 Kurven …) laufen in einem eigenen Prozess
// mit gedeckeltem Speicher und nur, wenn die kleinen schon abgelehnt werden: kehrt der Fehler zurück, stirbt höchstens
// dieser Prozess, nicht der Rechner.
//   node scripts/dateien-haerte-test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { strToU8, unzipSync } from "fflate";
import { dauerGrenze, uhrStarten, wirksam, zeitGrenze } from "./zeitbudget.ts";

// Die Einstellungen lesen localStorage beim Laden – ein Speicher statt der Node-Warnung; die Module danach laden
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });
// Eingebettete Daten (data:) lädt three.js mit Fortschrittsmeldungen (ProgressEvent) – im Fenster da, in Node nicht
(globalThis as Record<string, unknown>).ProgressEvent ??= class extends Event {
  constructor(art: string, o: Record<string, unknown> = {}) {
    super(art);
    Object.assign(this, o);
  }
};
const { projektLesen, sitzungInfoAusDatei, vorschaubildZuletzt } = await import("../src/app/projekt.ts");
const { amfLesen, dreimfLesen } = await import("../src/import/dreimf.ts");
const { DXF_EINTRAEGE_MAX, DXF_KURVEN_MAX, DXF_PUNKTE_MAX, dxfLesen } = await import("../src/import/dxf.ts");
const drei = await import("../src/import/drei.ts");
const { fbxLesen, gltfLesen } = drei;
const { NETZ_DREIECKE_MAX, NETZ_PUNKTE_MAX, NETZ_TEILE_MAX, netzUmfangPruefen } = await import("../src/import/netzteile.ts");
const zipModul = await import("../src/import/zip.ts");
const { ZIP_EINTRAG_MAX, zipOeffnen } = zipModul;
const THREE = await import("three");

const MB = 1024 * 1024;
const ABLEHNEN_MS = 250; // wirksame Dauer einer Ablehnung (gemessen: unter 5 ms; der alte Weg braucht Sekunden)

// ── Dateien bauen ─────────────────────────────────────────────────────────────────────────────────────────────────
interface Lokal {
  name: string;
  gepackt: Uint8Array;
  methode: number;
  roh: number; // angegebene Größe
  crc: number;
  flags?: number; // zusätzlich zum UTF-8-Kennzeichen
}
const gepackt = (name: string, roh: Uint8Array, methode: 0 | 8 = 8): Lokal => ({ name, gepackt: methode === 8 ? new Uint8Array(zlib.deflateRawSync(roh)) : roh, methode, roh: roh.length, crc: zlib.crc32(roh) });
const verketten = (teile: readonly Uint8Array[]) => {
  const aus = new Uint8Array(teile.reduce((n, t) => n + t.length, 0));
  let p = 0;
  for (const t of teile) {
    aus.set(t, p);
    p += t.length;
  }
  return aus;
};
// Füllbytes hinter einem gepackten Strom (gehören zum Eintrag, liest aber niemand)
const mitNachlauf = (strom: Uint8Array, bytes: number) => verketten([strom, new Uint8Array(bytes)]);

// Bits schreiben wie Deflate: Werte ab dem niedrigsten Bit (höchstens 24 auf einmal), Huffman-Codes ab dem höchsten
function bitSchreiber(groesse: number) {
  const aus = new Uint8Array(groesse);
  let pos = 0, acc = 0, n = 0;
  const bits = (wert: number, laenge: number) => {
    acc |= (wert & ((1 << laenge) - 1)) << n;
    n += laenge;
    for (; n >= 8; n -= 8, acc >>>= 8) aus[pos++] = acc & 0xff;
  };
  const code = (c: number, laenge: number) => {
    let r = 0;
    for (let i = 0; i < laenge; i++) r = (r << 1) | ((c >> i) & 1);
    bits(r, laenge);
  };
  const byteGrenze = () => {
    if (n) (aus[pos++] = acc & 0xff), (acc = 0), (n = 0);
  };
  const roh = (b: Uint8Array) => {
    byteGrenze();
    aus.set(b, pos);
    pos += b.length;
  };
  return { bits, code, roh, ende: () => (byteGrenze(), aus.subarray(0, pos)) };
}
// Gespeicherter (ungepackter) Deflate-Block, nicht der letzte – für einen echten Dateianfang vor dem Füllstrom
function gespeichert(w: ReturnType<typeof bitSchreiber>, kopf: Uint8Array) {
  if (!kopf.length) return;
  w.bits(0, 1);
  w.bits(0, 2);
  w.roh(Uint8Array.from([kopf.length & 0xff, kopf.length >> 8, ~kopf.length & 0xff, (~kopf.length >> 8) & 0xff]));
  w.roh(kopf);
}
// Deflate-Strom nur aus festen Huffman-Codes: `kopf` (gespeichert), dann `wert`, dann n-mal „258 Bytes ab Abstand 1“
// – entpackt kopf + 1 + 258·n Bytes, 13 Bit je 258 Bytes (158:1). Ohne gespeicherte Blöcke dahinter (an denen bräche
// fflate von selbst ab).
function nullStrom(bytes: number, wert = 0, kopf: Uint8Array = new Uint8Array(0)): Uint8Array {
  const paare = Math.ceil(Math.max(0, bytes - kopf.length - 1) / 258);
  const w = bitSchreiber(kopf.length + 16 + ((13 * paare + 7) >> 3));
  gespeichert(w, kopf);
  w.bits(1, 1); // letzter Block
  w.bits(1, 2); // feste Codes
  w.code(0x30 + wert, 8); // Literal (unter 144)
  let paar = 0; // Länge 258 (Symbol 285: 11000101), danach Abstand 1 (5 Nullbits) – als 13 Bit auf einmal
  for (let i = 0; i < 8; i++) paar = (paar << 1) | ((0xc5 >> i) & 1);
  for (let i = 0; i < paare; i++) w.bits(paar, 13);
  w.code(0, 7); // Blockende
  return w.ende();
}
// Dichtester Deflate-Strom: dynamische Codes, „258 ab Abstand 1“ in 2 Bit – 1 032:1, wie es Deflate höchstens schafft.
// Literal `wert` (≥ 11, oder 0) und Blockende 2 Bit, Länge 258 und Abstand 1 je 1 Bit.
function dichterStrom(bytes: number, wert = 0, kopf: Uint8Array = new Uint8Array(0)): Uint8Array {
  const laeufe = Math.ceil(Math.max(0, bytes - kopf.length - 1) / 258);
  const w = bitSchreiber(kopf.length + 80 + ((2 * laeufe + 7) >> 3));
  gespeichert(w, kopf);
  w.bits(1, 1);
  w.bits(2, 2); // dynamische Codes
  w.bits(286 - 257, 5);
  w.bits(0, 5); // ein Abstands-Code
  w.bits(18 - 4, 4);
  // Längen-Codes für die Code-Längen (Reihenfolge der Norm): 18 → 1 Bit, 1 und 2 → 2 Bit
  const cl = new Map([[18, 1], [1, 2], [2, 2]]);
  for (const s of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1]) w.bits(cl.get(s) ?? 0, 3);
  const laenge = (s: number) => (s === 18 ? w.code(0, 1) : s === 1 ? w.code(2, 2) : w.code(3, 2));
  const nullen = (n: number) => {
    for (; n > 0; n -= Math.min(138, n)) laenge(18), w.bits(Math.min(138, n) - 11, 7);
  };
  // Literal/Länge: wert → 2, 256 → 2, 285 → 1, sonst 0; Abstand 0 → 1
  nullen(wert);
  laenge(2);
  nullen(255 - wert);
  laenge(2);
  nullen(28);
  laenge(1);
  laenge(1);
  // kanonisch: 285 → 0, wert → 10, 256 → 11
  w.code(2, 2);
  for (let i = 0; i < laeufe; i++) w.bits(0, 2);
  w.code(3, 2);
  return w.ende();
}
// Eintrag mit falscher Größenangabe: angegeben `angabe` Bytes, der Strom liefert `bytes` Nullen
const gelogen = (name: string, angabe: number, bytes: number): Lokal => ({ name, gepackt: nullStrom(bytes), methode: 8, roh: angabe, crc: 0 });

// Zip von Hand: lokale Einträge hintereinander, dann das Verzeichnis. `verzeichnis`: je Eintrag Name und Index des
// lokalen Eintrags (zeigen mehrere auf denselben, teilen sie sich die Daten – Zip-Bombe), dazu was abweichen soll.
// zip64: Größen und Versatz im Zip64-Zusatz (wie manche 3MF-Schreiber); deskriptor: Größen erst hinter den Daten
// (Bit 3); zip64Ende: Zahl und Ort des Verzeichnisses im Zip64-Endsatz (der klassische trägt 0xFFFF…).
interface VzEintrag {
  name: string;
  von: number;
  flags?: number;
  methode?: number;
  roh?: number;
  gepackt?: number;
  lokal?: number | ((vzStart: number) => number);
  zip64?: boolean;
  zusatz?: Uint8Array;
  kommentar?: Uint8Array;
}
function zipBauen(lokal: Lokal[], o: { verzeichnis?: VzEintrag[]; zip64?: boolean; deskriptor?: boolean; kommentar?: Uint8Array; zip64Ende?: { anzahl?: number } } = {}): Uint8Array {
  const teile: Uint8Array[] = [];
  const versatz: number[] = [];
  let ort = 0;
  const dazu = (u: Uint8Array) => {
    teile.push(u);
    ort += u.length;
  };
  for (const e of lokal) {
    const name = strToU8(e.name);
    const k = new Uint8Array(30);
    const dv = new DataView(k.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0x800 | (o.deskriptor ? 8 : 0) | (e.flags ?? 0), true);
    dv.setUint16(8, e.methode, true);
    if (!o.deskriptor) {
      dv.setUint32(14, e.crc, true);
      dv.setUint32(18, e.gepackt.length, true);
      dv.setUint32(22, e.roh, true);
    }
    dv.setUint16(26, name.length, true);
    versatz.push(ort);
    dazu(k);
    dazu(name);
    dazu(e.gepackt);
    if (o.deskriptor) {
      const d = new Uint8Array(16);
      const dd = new DataView(d.buffer);
      dd.setUint32(0, 0x08074b50, true);
      dd.setUint32(4, e.crc, true);
      dd.setUint32(8, e.gepackt.length, true);
      dd.setUint32(12, e.roh, true);
      dazu(d);
    }
  }
  const vzStart = ort;
  const verzeichnis = o.verzeichnis ?? lokal.map((e, von) => ({ name: e.name, von }));
  for (const v of verzeichnis as VzEintrag[]) {
    const e = lokal[v.von];
    const name = strToU8(v.name);
    const z64 = v.zip64 ?? o.zip64 ?? false;
    const roh = v.roh ?? e.roh, gp = v.gepackt ?? e.gepackt.length;
    const lok = typeof v.lokal === "function" ? v.lokal(vzStart) : (v.lokal ?? versatz[v.von]);
    let zusatz = v.zusatz;
    if (!zusatz && z64) {
      zusatz = new Uint8Array(28);
      const zv = new DataView(zusatz.buffer);
      zv.setUint16(0, 1, true);
      zv.setUint16(2, 24, true);
      zv.setBigUint64(4, BigInt(roh), true);
      zv.setBigUint64(12, BigInt(gp), true);
      zv.setBigUint64(20, BigInt(lok), true);
    }
    zusatz ??= new Uint8Array(0);
    const kommentar = v.kommentar ?? new Uint8Array(0);
    const z = new Uint8Array(46);
    const dv = new DataView(z.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 45, true);
    dv.setUint16(6, 45, true);
    dv.setUint16(8, v.flags ?? 0x800 | (o.deskriptor ? 8 : 0) | (e.flags ?? 0), true);
    dv.setUint16(10, v.methode ?? e.methode, true);
    dv.setUint32(16, e.crc, true);
    dv.setUint32(20, z64 ? 0xffffffff : gp, true);
    dv.setUint32(24, z64 ? 0xffffffff : roh, true);
    dv.setUint16(28, name.length, true);
    dv.setUint16(30, zusatz.length, true);
    dv.setUint16(32, kommentar.length, true);
    dv.setUint32(42, z64 ? 0xffffffff : lok, true);
    dazu(z);
    dazu(name);
    dazu(zusatz);
    dazu(kommentar);
  }
  const vzLaenge = ort - vzStart;
  if (o.zip64Ende) {
    const z = new Uint8Array(56 + 20);
    const dv = new DataView(z.buffer);
    dv.setUint32(0, 0x06064b50, true);
    dv.setBigUint64(4, 44n, true);
    dv.setUint16(12, 45, true);
    dv.setUint16(14, 45, true);
    dv.setBigUint64(24, BigInt(o.zip64Ende.anzahl ?? verzeichnis.length), true);
    dv.setBigUint64(32, BigInt(o.zip64Ende.anzahl ?? verzeichnis.length), true);
    dv.setBigUint64(40, BigInt(vzLaenge), true);
    dv.setBigUint64(48, BigInt(vzStart), true);
    dv.setUint32(56, 0x07064b50, true);
    dv.setBigUint64(56 + 8, BigInt(ort), true);
    dv.setUint32(56 + 16, 1, true);
    dazu(z);
  }
  const kommentar = o.kommentar ?? new Uint8Array(0);
  const ende = new Uint8Array(22);
  const dv = new DataView(ende.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(8, o.zip64Ende ? 0xffff : verzeichnis.length, true);
  dv.setUint16(10, o.zip64Ende ? 0xffff : verzeichnis.length, true);
  dv.setUint32(12, o.zip64Ende ? 0xffffffff : vzLaenge, true);
  dv.setUint32(16, o.zip64Ende ? 0xffffffff : vzStart, true);
  dv.setUint16(20, kommentar.length, true);
  dazu(ende);
  dazu(kommentar);
  return verketten(teile);
}
// Verzeichnis und Ende-Satz hinter beliebige Bytes setzen (Einträge mit ausdrücklichem Versatz)
function zipAusRoh(roh: Uint8Array, eintraege: { name: string; methode: number; gepackt: number; roh: number; lokal: number }[]): Uint8Array {
  const teile: Uint8Array[] = [roh];
  for (const e of eintraege) {
    const name = strToU8(e.name);
    const z = new Uint8Array(46);
    const dv = new DataView(z.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0x800, true);
    dv.setUint16(10, e.methode, true);
    dv.setUint32(20, e.gepackt, true);
    dv.setUint32(24, e.roh, true);
    dv.setUint16(28, name.length, true);
    dv.setUint32(42, e.lokal, true);
    teile.push(z, name);
  }
  const vzLaenge = teile.slice(1).reduce((n, t) => n + t.length, 0);
  const ende = new Uint8Array(22);
  const dv = new DataView(ende.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(8, eintraege.length, true);
  dv.setUint16(10, eintraege.length, true);
  dv.setUint32(12, vzLaenge, true);
  dv.setUint32(16, roh.length, true);
  return verketten([...teile, ende]);
}
// Lokaler Kopf samt Name und Daten, wie er im Zip steht (für einen Eintrag in den Daten eines anderen)
function lokalerKopf(e: Lokal): Uint8Array {
  const name = strToU8(e.name);
  const k = new Uint8Array(30);
  const dv = new DataView(k.buffer);
  dv.setUint32(0, 0x04034b50, true);
  dv.setUint16(4, 20, true);
  dv.setUint16(6, 0x800, true);
  dv.setUint16(8, e.methode, true);
  dv.setUint32(14, e.crc, true);
  dv.setUint32(18, e.gepackt.length, true);
  dv.setUint32(22, e.roh, true);
  dv.setUint16(26, name.length, true);
  return verketten([k, name, e.gepackt]);
}

// Nicht-rekursive Zip-Bombe: ein gepackter Block aus `bytes` Nullen, alle Einträge zeigen darauf
const bombe = (namen: string[], bytes = 16 * MB) => zipBauen([{ ...gepackt(namen[0], new Uint8Array(bytes)) }], { verzeichnis: namen.map((name) => ({ name, von: 0 })) });

const modellXml = (objekte: string, build: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objekte}</resources><build>${build}</build></model>`;
// Objekt mit einem Fächer aus `n` Dreiecken um (0, 0, 0)
function netzObjekt(id: number, n: number): string {
  const punkte = ['<vertex x="0" y="0" z="0"/>'];
  for (let i = 0; i <= n; i++) punkte.push(`<vertex x="${Math.cos(i / n).toFixed(4)}" y="${Math.sin(i / n).toFixed(4)}" z="0"/>`);
  const dreiecke: string[] = [];
  for (let i = 1; i <= n; i++) dreiecke.push(`<triangle v1="0" v2="${i}" v3="${i + 1}"/>`);
  return `<object id="${id}" type="model"><mesh><vertices>${punkte.join("")}</vertices><triangles>${dreiecke.join("")}</triangles></mesh></object>`;
}
const leeresObjekt = (id: number) => `<object id="${id}" type="model"><mesh><vertices></vertices><triangles></triangles></mesh></object>`;
// Objekt aus Komponenten: Zahl – Verweis auf ein Objekt (ab der zweiten um i verschoben), Text – die Komponente selbst
const komponenten = (id: number, ziele: readonly (number | string)[]) =>
  `<object id="${id}" type="model"><components>${ziele.map((z, i) => (typeof z === "string" ? z : i ? `<component objectid="${z}" transform="1 0 0 0 1 0 0 0 1 ${i} 0 0"/>` : `<component objectid="${z}"/>`)).join("")}</components></object>`;
const dreimfAus = (objekte: string, build: string, zusatz: Lokal[] = []) => zipBauen([gepackt("3D/3dmodel.model", strToU8(modellXml(objekte, build))), ...zusatz]);
const einfach3mf = (zusatz: Lokal[] = []) => dreimfAus(netzObjekt(1, 1), '<item objectid="1"/>', zusatz);
// Fächer: Objekt k besteht aus zwei Komponenten, die beide auf Objekt k−1 zeigen
function faecherObjekte(tiefe: number, blatt: string, start = 1): string {
  let objekte = blatt;
  for (let k = start + 1; k <= start + tiefe; k++) objekte += komponenten(k, [k - 1, k - 1]);
  return objekte;
}
const faecher3mf = (tiefe: number, dreiecke = 1) => dreimfAus(faecherObjekte(tiefe, netzObjekt(1, dreiecke)), `<item objectid="${tiefe + 1}"/>`);
const PROJEKT_JSON = JSON.stringify({ manifest: { format: "formwerk-projekt", version: 3, app: "Formwerk 1.1.1", kern: "wasm OCCT", erstellt: "2026-01-01T00:00:00.000Z", geaendert: "2026-01-01T00:00:00.000Z" }, einheit: "mm", objekte: [], gruppen: [], komponenten: [], variablen: [] });
const leeresProjekt = (zusatz: Lokal[] = []) => zipBauen([gepackt("Metadata/formwerk.json", strToU8(PROJEKT_JSON)), ...zusatz]);

// AMF: ein Objekt (Fächer aus `dreiecke`, `extra` lose Punkte dazu), `n` Instanzen davon
function amfInstanzen(n: number, dreiecke = 1, extra = 0): Uint8Array {
  const punkte = ["<vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates></vertex>"];
  for (let i = 0; i <= dreiecke; i++) punkte.push(`<vertex><coordinates><x>${Math.cos(i / dreiecke).toFixed(4)}</x><y>${Math.sin(i / dreiecke).toFixed(4)}</y><z>0</z></coordinates></vertex>`);
  punkte.push("<vertex><coordinates><x>0</x><y>0</y><z>1</z></coordinates></vertex>".repeat(extra));
  const tri: string[] = [];
  for (let i = 1; i <= dreiecke; i++) tri.push(`<triangle><v1>0</v1><v2>${i}</v2><v3>${i + 1}</v3></triangle>`);
  const inst = '<instance objectid="0"><deltax>1</deltax></instance>'.repeat(n);
  return strToU8(`<?xml version="1.0"?><amf unit="millimeter"><object id="0"><mesh><vertices>${punkte.join("")}</vertices><volume>${tri.join("")}</volume></mesh></object><constellation id="1">${inst}</constellation></amf>`);
}

// DXF aus Blöcken (Name → Einträge als Paare) und Einträgen der Zeichnung (aneinandergehängt, nicht als Argumente –
// sonst sprengten große Einträge den Aufrufstapel)
function dxfAus(bloecke: Record<string, string[]>, eintraege: string[]): string {
  const z: string[][] = [["0", "SECTION", "2", "BLOCKS"]];
  for (const [name, e] of Object.entries(bloecke)) z.push(["0", "BLOCK", "2", name, "10", "0", "20", "0"], e, ["0", "ENDBLK"]);
  z.push(["0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"], eintraege, ["0", "ENDSEC", "0", "EOF"]);
  return z.flat().join("\n");
}
const einfuegen = (name: string, n: number, extra: readonly string[] = []) => Array.from({ length: n }, (_, i) => ["0", "INSERT", "2", name, "10", String(i * 2), "20", "0", ...extra]).flat();
const LINIE = ["0", "LINE", "10", "0", "20", "0", "11", "1", "21", "0"];
// Fächer-Blöcke: B0 enthält `blatt`, Bk enthält faktoren[k−1] Einfügungen von Bk−1; Ergebnis: Blöcke und oberster Name
function faecherBloecke(blatt: string[], faktoren: readonly number[], vorsilbe = "B"): { bloecke: Record<string, string[]>; oben: string } {
  const bloecke: Record<string, string[]> = { [`${vorsilbe}0`]: blatt };
  faktoren.forEach((f, k) => (bloecke[`${vorsilbe}${k + 1}`] = einfuegen(`${vorsilbe}${k}`, f)));
  return { bloecke, oben: `${vorsilbe}${faktoren.length}` };
}
// DXF-Fächer: Block Bk enthält F Einfügungen von Bk−1, B0 eine Linie (oder eine Polylinie aus `punkte` Punkten); die
// Zeichnung fügt B_T einmal ein
function faecherDxf(f: number, tiefe: number, punkte = 0): string {
  const blatt = punkte ? ["0", "LWPOLYLINE", "90", String(punkte), "70", "0", ...Array.from({ length: punkte }, (_, i) => ["10", String(i), "20", String(i % 2)]).flat()] : LINIE;
  const { bloecke, oben } = faecherBloecke(blatt, Array<number>(tiefe).fill(f));
  return dxfAus(bloecke, einfuegen(oben, 1));
}
// Spline vom Grad `grad` aus `ctrl` Kontrollpunkten, Knoten geklemmt und gleichmäßig – ohne Fit-Punkte, also als NURBS
// ausgewertet (min(2000, max(16, 8 · ctrl)) + 1 Punkte)
function splineDxf(grad: number, ctrl: number): string[] {
  const knoten = Array.from({ length: ctrl + grad + 1 }, (_, i) => ["40", String(Math.min(Math.max(i - grad, 0), ctrl - grad))]).flat();
  const punkte = Array.from({ length: ctrl }, (_, i) => ["10", String(i), "20", String(i % 3)]).flat();
  return ["0", "SPLINE", "70", "0", "71", String(grad), ...knoten, ...punkte];
}

// GLB aus Blöcken (Art, Inhalt)
function glbBloecke(bloecke: [string, Uint8Array][]): Uint8Array {
  const teile: Uint8Array[] = [];
  for (const [art, roh] of bloecke) {
    let inhalt = roh;
    if (inhalt.length % 4) inhalt = verketten([inhalt, new Uint8Array(4 - (inhalt.length % 4)).fill(art === "JSON" ? 0x20 : 0)]);
    const kopf = new Uint8Array(8);
    new DataView(kopf.buffer).setUint32(0, inhalt.length, true);
    kopf.set(strToU8(art), 4);
    teile.push(kopf, inhalt);
  }
  const rumpf = verketten(teile);
  const kopf = new Uint8Array(12);
  kopf.set(strToU8("glTF"), 0);
  new DataView(kopf.buffer).setUint32(4, 2, true);
  new DataView(kopf.buffer).setUint32(8, 12 + rumpf.length, true);
  return verketten([kopf, rumpf]);
}
const glbAus = (json: unknown, bin: Uint8Array) => glbBloecke([["JSON", strToU8(JSON.stringify(json))], ["BIN\0", bin]]);
const DREIECK_BIN = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
// GLB: ein Dreieck, `n` Instanzen (EXT_mesh_gpu_instancing; Verschiebungen ohne Daten = alle bei 0)
const instanzJson = (n: unknown) => ({
  asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  buffers: [{ byteLength: DREIECK_BIN.length }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: DREIECK_BIN.length }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }, { componentType: 5126, count: n, type: "VEC3" }],
  extensionsUsed: ["EXT_mesh_gpu_instancing"],
});
const glbInstanzen = (n: number) => glbAus(instanzJson(n), DREIECK_BIN);
// GLB: ein Dreieck über drei Indizes, die Punkte aber ein Accessor ohne Daten mit `punkte` Einträgen (Nullen)
const INDEX_BIN = new Uint8Array(new Uint32Array([0, 1, 2]).buffer);
const nullPunkteJson = (punkte: unknown) => ({
  asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  buffers: [{ byteLength: INDEX_BIN.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: INDEX_BIN.length }],
  accessors: [{ componentType: 5126, count: punkte, type: "VEC3", min: [0, 0, 0], max: [0, 0, 0] }, { bufferView: 0, componentType: 5125, count: 3, type: "SCALAR" }],
});
const glbNullPunkte = (punkte: number) => glbAus(nullPunkteJson(punkte), INDEX_BIN);

// Binär-FBX: ein Knoten „X“ mit Zahlenfeldern als Eigenschaften (Art d, gepackt, wenn nicht anders angegeben), dahinter
// der Fuß (176 Nullbytes) – so liest es der FBX-Lader von three.js; ab Version 7500 mit 64-Bit-Knotenkopf
interface FbxFeld {
  typ?: string;
  laenge: number;
  daten: Uint8Array;
  kodierung?: number;
  angabe?: number; // gepackte Länge, wie sie im Feld steht
}
function fbxBinaer(felder: FbxFeld[], version = 7400): Uint8Array {
  const u32 = (n: number) => new Uint8Array(new Uint32Array([n]).buffer);
  const u64 = (n: number) => {
    const a = new Uint8Array(8);
    new DataView(a.buffer).setBigUint64(0, BigInt(n), true);
    return a;
  };
  const zahl = version >= 7500 ? u64 : u32;
  const props = felder.flatMap((f) => [strToU8(f.typ ?? "d"), u32(f.laenge), u32(f.kodierung ?? 1), u32(f.angabe ?? f.daten.length), f.daten]);
  const propLaenge = props.reduce((n, x) => n + x.length, 0);
  const kopf = 3 * (version >= 7500 ? 8 : 4) + 2;
  return verketten([strToU8("Kaydara FBX Binary  \0"), Uint8Array.from([0x1a, 0]), u32(version), zahl(27 + kopf + propLaenge), zahl(felder.length), zahl(propLaenge), Uint8Array.from([1]), strToU8("X"), ...props, new Uint8Array(176)]);
}
// Binär-FBX aus Knoten (Name, Eigenschaften, Kinder), 7400 mit Null-Satz hinter Kindern und Fuß aus Nullen; dazu ein
// Netz (Geometrie 100 aus `dreiecke` Dreiecken, Modell 200) mit weiteren Objekten, Kindern der Geometrie und Verbindungen
interface FbxKnoten {
  name: string;
  props: Uint8Array[];
  kinder?: FbxKnoten[];
}
const fbxU32 = (n: number) => new Uint8Array(new Uint32Array([n]).buffer);
const fbxZahl = (art: "L" | "I" | "D", n: number) => {
  const b = new Uint8Array(art === "I" ? 5 : 9);
  b[0] = art.charCodeAt(0);
  const dv = new DataView(b.buffer);
  if (art === "L") dv.setBigInt64(1, BigInt(n), true);
  else if (art === "I") dv.setInt32(1, n, true);
  else dv.setFloat64(1, n, true);
  return b;
};
const fbxText = (s: string) => verketten([strToU8("S"), fbxU32(strToU8(s, true).length), strToU8(s, true)]);
const fbxTextBytes = (b: Uint8Array) => verketten([strToU8("S"), fbxU32(b.length), b]);
const fbxFeld = (typ: "d" | "f" | "i" | "l", werte: ArrayLike<number>, packen = false) => {
  const roh = new Uint8Array(typ === "d" ? Float64Array.from(werte).buffer : typ === "f" ? Float32Array.from(werte).buffer : typ === "l" ? BigInt64Array.from(Array.from(werte, (x) => BigInt(x))).buffer : Int32Array.from(werte).buffer);
  const daten = packen ? zlibAus(roh) : roh;
  return verketten([strToU8(typ), fbxU32(werte.length), fbxU32(packen ? 1 : 0), fbxU32(daten.length), daten]);
};
const fbxEins = (name: string, prop: Uint8Array): FbxKnoten => ({ name, props: [prop] });
const fbxC = (von: number, nach: number, art = "OO"): FbxKnoten => ({ name: "C", props: [fbxText(art), fbxZahl("L", von), fbxZahl("L", nach)] });
function fbxDatei(liste: FbxKnoten[], fuss: Uint8Array = new Uint8Array(13 + 176)): Uint8Array {
  const knoten = (k: FbxKnoten, ab: number): Uint8Array => {
    const name = strToU8(k.name);
    const props = verketten(k.props);
    let p = ab + 13 + name.length + props.length;
    const kinder: Uint8Array[] = [];
    for (const c of k.kinder ?? []) {
      kinder.push(knoten(c, p));
      p += kinder[kinder.length - 1].length;
    }
    if (k.kinder?.length) (kinder.push(new Uint8Array(13)), (p += 13));
    return verketten([fbxU32(p), fbxU32(k.props.length), fbxU32(props.length), Uint8Array.from([name.length]), name, props, ...kinder]);
  };
  const teile: Uint8Array[] = [strToU8("Kaydara FBX Binary  \0"), Uint8Array.from([0x1a, 0]), fbxU32(7400)];
  let p = 27;
  for (const k of liste) {
    teile.push(knoten(k, p));
    p += teile[teile.length - 1].length;
  }
  return verketten([...teile, fuss]);
}
function fbxNetz(dreiecke: number, o: { objekte?: FbxKnoten[]; geometrie?: FbxKnoten[]; verbindungen?: FbxKnoten[] } = {}): Uint8Array {
  const indizes = new Int32Array(3 * dreiecke);
  for (let i = 0; i < dreiecke; i++) indizes.set([0, 1, -3], 3 * i);
  return fbxDatei([
    {
      name: "Objects",
      props: [],
      kinder: [
        { name: "Geometry", props: [fbxZahl("L", 100), fbxText("Netz\0\x01Geometry"), fbxText("Mesh")], kinder: [fbxEins("Vertices", fbxFeld("d", [0, 0, 0, 10, 0, 0, 0, 10, 0])), fbxEins("PolygonVertexIndex", fbxFeld("i", indizes, true)), ...(o.geometrie ?? [])] },
        { name: "Model", props: [fbxZahl("L", 200), fbxText("Teil\0\x01Model"), fbxText("Mesh")], kinder: [fbxEins("Version", fbxZahl("I", 232))] },
        ...(o.objekte ?? []),
      ],
    },
    { name: "Connections", props: [], kinder: [fbxC(200, 0), fbxC(100, 200), ...(o.verbindungen ?? [])] },
  ]);
}
// zlib-Strom (Kopf 78 9C, Deflate, 4 Byte Prüfsumme): echt gepackt oder nur Nullen
const zlibAus = (roh: Uint8Array) => new Uint8Array(zlib.deflateSync(roh));
const zlibNullen = (bytes: number) => verketten([Uint8Array.from([0x78, 0x9c]), nullStrom(bytes), new Uint8Array(4)]);
const zahlenBytes = (n: number, art: "d" | "f" | "i" | "l") => new Uint8Array(art === "d" ? new Float64Array(n).fill(1.5).buffer : art === "f" ? new Float32Array(n).fill(1.5).buffer : art === "i" ? new Int32Array(n).fill(7).buffer : new BigInt64Array(n).fill(7n).buffer);

// ── Prüfen ────────────────────────────────────────────────────────────────────────────────────────────────────────
const rot: string[] = [];
let gruen = 0;
// FW_NUR=<Ausdruck>: nur die Tests, deren Name passt (Fehlersuche, Gegenproben)
const NUR = process.env.FW_NUR ? new RegExp(process.env.FW_NUR) : null;
async function test(name: string, f: () => void | Promise<void>) {
  if (NUR && !NUR.test(name)) return;
  const t0 = performance.now();
  try {
    await f();
    gruen++;
    console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
  } catch (e) {
    rot.push(name);
    console.error(`✗ ${name}\n    ${(e instanceof Error ? e.message : String(e)).split("\n").slice(0, 8).join("\n    ")}`);
  }
}
// Ablehnung mit passender Meldung, schnell (wirksame Dauer) und ohne großen Speicher (ArrayBuffer-Zuwachs)
async function lehntAb(was: string, f: () => unknown, muster: RegExp, o: { ms?: number; mb?: number } = {}) {
  const vorher = process.memoryUsage().arrayBuffers;
  const uhr = uhrStarten();
  let fehler: unknown = null;
  try {
    await f();
  } catch (e) {
    fehler = e;
  }
  const ms = wirksam(uhr());
  const zuwachs = process.memoryUsage().arrayBuffers - vorher;
  const text = fehler instanceof Error ? fehler.message : fehler === null ? "(keine Ablehnung)" : String(fehler);
  assert.match(text, muster, `${was}: erwartet ${muster}, bekommen: ${text.slice(0, 300)}`);
  const grenze = dauerGrenze(o.ms ?? ABLEHNEN_MS);
  assert.ok(ms <= grenze, `${was}: Ablehnung brauchte ${ms.toFixed(0)} ms (Grenze ${grenze.toFixed(0)} ms)`);
  assert.ok(zuwachs < (o.mb ?? 64) * MB, `${was}: ${Math.round(zuwachs / MB)} MB Puffer angelegt`);
}
// Gelingt, schnell, ohne großen Speicher
async function gelingt<T>(was: string, f: () => T | Promise<T>, o: { ms?: number; mb?: number } = {}): Promise<T> {
  const vorher = process.memoryUsage().arrayBuffers;
  const uhr = uhrStarten();
  const wert = await f();
  const ms = wirksam(uhr());
  const zuwachs = process.memoryUsage().arrayBuffers - vorher;
  const grenze = dauerGrenze(o.ms ?? ABLEHNEN_MS);
  assert.ok(ms <= grenze, `${was}: brauchte ${ms.toFixed(0)} ms (Grenze ${grenze.toFixed(0)} ms)`);
  assert.ok(zuwachs < (o.mb ?? 64) * MB, `${was}: ${Math.round(zuwachs / MB)} MB Puffer angelegt`);
  return wert;
}
const GETEILT = /teilen sich dieselben Daten/;

// ── Große Fächer: eigener Prozess mit gedeckeltem Speicher ───────────────────────────────────────────────────────────
if (process.argv.includes("--gross")) {
  await test("3MF: Fächer der Tiefe 32 (4 294 967 296 Einzelteile aus 34 Objekten) – abgelehnt, bevor kopiert wird", () => {
    const d = faecher3mf(32);
    return lehntAb("3MF Tiefe 32", () => dreimfLesen(d, "faecher.3mf"), /zu groß.*4\.294\.967\.296 Einzelteile/);
  });
  await test("3MF: 32 768 Kopien eines Teils mit 800 Dreiecken (26 Mio. Dreiecke) – abgelehnt wegen der Dreiecke", () => {
    const d = faecher3mf(15, 800);
    return lehntAb("3MF Dreiecke", () => dreimfLesen(d, "dreiecke.3mf"), /zu groß.*32\.768 Einzelteile mit 26\.214\.400 Dreiecken/);
  });
  await test("AMF: 30 000 Instanzen eines Teils mit 1 000 Dreiecken (30 Mio. Dreiecke) – abgelehnt wegen der Dreiecke", () => {
    const d = amfInstanzen(30_000, 1000);
    return lehntAb("AMF Dreiecke", () => amfLesen(d, "viele.amf"), /zu groß.*30\.000 Einzelteile mit 30\.000\.000 Dreiecken/);
  });
  await test("glTF: Punkte aus einem Accessor ohne Daten mit 30 Mio. Einträgen (90 Mio. Zahlen) – abgelehnt, bevor der Lader 360 MB anlegt", () => {
    const d = glbNullPunkte(30_000_000);
    return lehntAb("glTF Nullwerte", () => gltfLesen(d, "nullen.glb"), /„nullen\.glb“ ist zu groß: Sie verlangt Platz für 90\.000\.000 Zahlen/, { mb: 16 });
  });
  await test("DXF: 20 Einfügungen je Stufe, Tiefe 7 (1 280 000 000 Kurven aus 4 KB) – abgelehnt, bevor gezeichnet wird", () => {
    const d = faecherDxf(20, 7);
    return lehntAb("DXF 20^7", () => dxfLesen(d, "faecher.dxf"), /zu groß.*1\.280\.000\.000 Kurven/);
  });
  await test("DXF: Polylinie aus 2 000 Punkten 10 000-mal eingefügt (20 Mio. Punkte) – abgelehnt wegen der Punkte", () => {
    const d = faecherDxf(10, 4, 2000);
    return lehntAb("DXF Punkte", () => dxfLesen(d, "punkte.dxf"), /zu groß.*10\.000 Kurven mit 20\.000\.000 Punkten/);
  });
  if (rot.length) {
    console.error(`\n${rot.length} von ${rot.length + gruen} großen Fächern nicht abgelehnt`);
    process.exit(1);
  }
  process.exit(0);
}

// ── Zip ───────────────────────────────────────────────────────────────────────────────────────────────────────────
await test("Zip-Bombe (8 Einträge auf einem gepackten Block): Projekt, 3MF und gezippte AMF abgelehnt, nichts entpackt", async () => {
  const projekt = bombe(["Metadata/formwerk.json", ...Array.from({ length: 7 }, (_, i) => `Formwerk/shapes/${String(i).repeat(64)}.brep`)]);
  const dreimf = bombe(["3D/3dmodel.model", ...Array.from({ length: 7 }, (_, i) => `3D/teil${i}.model`)]);
  const amf = bombe(Array.from({ length: 8 }, (_, i) => `teil${i}.amf`));
  assert.ok(dreimf.length < 32 * 1024, `die Bombe ist ${dreimf.length} Byte groß`);
  await lehntAb("projektLesen", () => projektLesen(projekt), GETEILT);
  await lehntAb("dreimfLesen", () => dreimfLesen(dreimf, "bombe.3mf"), GETEILT);
  await lehntAb("amfLesen", () => amfLesen(amf, "bombe.amf"), GETEILT);
  // Zwei Einträge auf demselben Versatz genügen
  const zwei = zipBauen([gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>')))], { verzeichnis: [{ name: "3D/3dmodel.model", von: 0 }, { name: "3D/kopie.model", von: 0 }] });
  await lehntAb("zwei Einträge", () => dreimfLesen(zwei, "zwei.3mf"), GETEILT);
});

await test("Teilüberlappung: ein Eintrag zeigt mitten in die Daten eines anderen (ein ganzer Eintrag in einem gespeicherten) oder 1 Byte hinein – abgelehnt; direkt dahinter geht", async () => {
  // A ist gespeichert und trägt in seinen Daten einen vollständigen lokalen Eintrag B (Kopf, Name, Deflate) – die
  // Bauart der Bomben mit überlappenden Einträgen: B beginnt hinter dem Kopf von A, nicht am selben Versatz
  const b = gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>')));
  const innen = lokalerKopf(b);
  const a = gepackt("Metadata/huelle.bin", innen, 0);
  const innenVersatz = 30 + strToU8(a.name).length;
  const fifield = zipBauen([a], { verzeichnis: [{ name: a.name, von: 0 }, { name: b.name, von: 0, methode: 8, roh: b.roh, gepackt: b.gepackt.length, lokal: innenVersatz }] });
  await lehntAb("mitten hinein", () => dreimfLesen(fifield, "fifield.3mf"), GETEILT);
  // B beginnt im letzten Byte von A: die Daten von A enden mit 0x50 („P“), dem ersten Byte der Kennung von B
  const kopfA = lokalerKopf({ name: "Metadata/a.bin", gepackt: Uint8Array.from([1, 2, 3, 0x50]), methode: 0, roh: 4, crc: 0 });
  const kopfB = lokalerKopf(b);
  const einByte = zipAusRoh(verketten([kopfA, kopfB.subarray(1)]), [
    { name: "Metadata/a.bin", methode: 0, gepackt: 4, roh: 4, lokal: 0 },
    { name: b.name, methode: 8, gepackt: b.gepackt.length, roh: b.roh, lokal: kopfA.length - 1 },
  ]);
  await lehntAb("1 Byte hinein", () => dreimfLesen(einByte, "ueberlapp.3mf"), GETEILT);
  // Gegenstück: B direkt hinter A (kein gemeinsames Byte) liest sich
  const dicht = zipAusRoh(verketten([kopfA, kopfB]), [
    { name: "Metadata/a.bin", methode: 0, gepackt: 4, roh: 4, lokal: 0 },
    { name: b.name, methode: 8, gepackt: b.gepackt.length, roh: b.roh, lokal: kopfA.length },
  ]);
  assert.equal(dreimfLesen(dicht, "dicht.3mf").teile.length, 1);
});

await test(`Größenangabe über ${ZIP_EINTRAG_MAX / MB} MB je Eintrag: abgelehnt, bevor Speicher dafür angelegt wird`, async () => {
  const modell = zipBauen([{ ...gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>'))), roh: ZIP_EINTRAG_MAX + MB }]);
  const projekt = zipBauen([{ ...gepackt("Metadata/formwerk.json", strToU8(PROJEKT_JSON)), roh: ZIP_EINTRAG_MAX + MB }]);
  await lehntAb("dreimfLesen", () => dreimfLesen(modell, "gross.3mf"), /„3D\/3dmodel\.model“ darin wäre entpackt 513 MB groß – höchstens 512 MB/);
  await lehntAb("projektLesen", () => projektLesen(projekt), /„Metadata\/formwerk\.json“ darin wäre entpackt 513 MB groß/);
});

await test("Gesamtgrenze und Eintragsgrenze des Lesers (kleine Grenzen): die Angabe zählt vor dem Entpacken", () => {
  const KB = 1024;
  const d = zipBauen([gepackt("a", new Uint8Array(800 * KB)), gepackt("b", new Uint8Array(800 * KB)), gepackt("c", new Uint8Array(800 * KB)), gepackt("d", new Uint8Array(1536 * KB))]);
  const zip = zipOeffnen(d, "„t.zip“", { eintrag: MB, gesamt: 2 * MB });
  assert.equal(zip.lesen("a")?.length, 800 * KB);
  assert.equal(zip.lesen("a")?.length, 800 * KB, "zweimal gelesen zählt einmal");
  assert.equal(zip.lesen("b")?.length, 800 * KB);
  assert.throws(() => zip.lesen("c"), /Entpackt wären es mehr als 2 MB/);
  assert.throws(() => zip.lesen("d"), /„d“ darin wäre entpackt 2 MB groß – höchstens 1 MB/);
  assert.equal(zip.lesen("fehlt"), undefined);
});

await test("Grenzen von beiden Seiten (kleine Grenzen): ein Eintrag genau an der Grenze geht, ein Byte mehr nicht; ebenso die Summe", () => {
  const d = zipBauen([gepackt("genau", new Uint8Array(MB)), gepackt("mehr", new Uint8Array(MB + 1)), gepackt("noch", new Uint8Array(MB)), gepackt("eins", new Uint8Array(1))]);
  const zip = zipOeffnen(d, "„t.zip“", { eintrag: MB, gesamt: 2 * MB });
  assert.equal(zip.lesen("genau")?.length, MB);
  assert.throws(() => zip.lesen("mehr"), /„mehr“ darin wäre entpackt 1 MB groß – höchstens 1 MB/);
  assert.equal(zip.lesen("noch")?.length, MB, "die Summe genau an der Grenze geht");
  assert.throws(() => zip.lesen("eins"), /Entpackt wären es mehr als 2 MB/);
});

await test("Fehlerpfade des Lesers: verschlüsselt, gespeichert mit falscher Größe, unbekanntes Verfahren, kleiner als angegeben, Verzeichnis hinter dem Ende, Eintrag über das Verzeichnis, lokaler Kopf im Verzeichnis", async () => {
  const roh = strToU8("Formwerk ".repeat(50));
  const lies = (d: Uint8Array, name: string) => zipOeffnen(d, "„t.zip“").lesen(name);
  assert.throws(() => lies(zipBauen([{ ...gepackt("a", roh), flags: 1 }]), "a"), /„a“ ist verschlüsselt/);
  assert.throws(() => lies(zipBauen([gepackt("a", roh, 0)], { verzeichnis: [{ name: "a", von: 0, roh: roh.length + 1 }] }), "a"), /„a“ hat eine falsche Größenangabe/);
  assert.throws(() => lies(zipBauen([{ ...gepackt("a", roh), methode: 12 }]), "a"), /„a“ ist mit einem unbekannten Verfahren gepackt \(12\)/);
  // Strom endet zu früh (abgeschnitten): nicht still mit Nullen aufgefüllt – auch mit 8 MB Füllbytes dahinter schnell
  const kurz = gepackt("a", roh);
  assert.throws(() => lies(zipBauen([{ ...kurz, roh: roh.length + 100 }]), "a"), /„a“ ist entpackt kleiner als angegeben/);
  // Strom ohne sein Ende (letztes Byte fehlt): ein kaputter Strom, nicht nur ein kurzer
  const ohneEnde = new Uint8Array(zlib.deflateRawSync(roh, { level: 0 })).subarray(0, -1);
  assert.throws(() => lies(zipBauen([{ ...kurz, gepackt: ohneEnde }]), "a"), /„a“ lässt sich nicht entpacken/);
  const kurzMitFuellung = zipBauen([{ ...kurz, gepackt: mitNachlauf(kurz.gepackt, 8 * MB), roh: roh.length + 100 }]);
  await lehntAb("zu kurz, Füllbytes", () => lies(kurzMitFuellung, "a"), /„a“ ist entpackt kleiner als angegeben/);
  // Verzeichnis hinter dem Ende-Satz
  const hinten = einfach3mf();
  new DataView(hinten.buffer).setUint32(hinten.length - 22 + 16, hinten.length, true);
  assert.throws(() => zipOeffnen(hinten, "„t.zip“"), /kein lesbares ZIP.*liegt außerhalb der Datei/);
  // Eintrag reicht über den Anfang des Verzeichnisses
  assert.throws(() => zipOeffnen(zipBauen([gepackt("a", roh)], { verzeichnis: [{ name: "a", von: 0, gepackt: 100_000 }] }), "„t.zip“"), /„a“: Eintrag abgeschnitten/);
  // Lokaler Kopf im Verzeichnis: der Kommentar des Eintrags trägt einen lokalen Kopf, auf den der Versatz zeigt
  const falsch = lokalerKopf({ name: "a", gepackt: new Uint8Array(0), methode: 0, roh: 0, crc: 0 });
  const imVz = zipBauen([gepackt("a", roh)], { verzeichnis: [{ name: "a", von: 0, kommentar: falsch, lokal: (vz) => vz + 46 + 1 }] });
  assert.throws(() => zipOeffnen(imVz, "„t.zip“"), /„a“: Eintrag kaputt/);
});

await test("Lesbar trotz: Ansicht mitten in einem größeren Puffer, Kommentar am Ende, Umlaute im Namen, Zip64-Endsatz", () => {
  const d = einfach3mf();
  const gross = new Uint8Array(d.length + 300);
  gross.set(d, 100);
  assert.equal(dreimfLesen(gross.subarray(100, 100 + d.length), "ansicht.3mf").teile.length, 1, "Ansicht ab Byte 100");
  assert.equal(dreimfLesen(zipBauen([gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>')))], { kommentar: strToU8("Kommentar ".repeat(20)) }), "kommentar.3mf").teile.length, 1, "Kommentar");
  const umlaut = zipOeffnen(zipBauen([gepackt("Metadata/Übersicht äöü.txt", strToU8("ok"))]), "„t.zip“");
  assert.ok(umlaut.hat("Metadata/Übersicht äöü.txt"), `Namen: ${umlaut.namen.join(", ")}`);
  assert.equal(new TextDecoder().decode(umlaut.lesen("Metadata/Übersicht äöü.txt")), "ok");
  assert.equal(dreimfLesen(zipBauen([gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 2), '<item objectid="1"/>')))], { zip64Ende: {} }), "zip64ende.3mf").teile[0].indizes?.length, 6, "Zip64-Endsatz");
});

await test("Einträge: 65 535 gehen, 65 536 (nur über den Zip64-Endsatz angebbar) abgelehnt, bevor das Verzeichnis gelesen wird", async () => {
  const leer = Array.from({ length: 65_535 }, (_, i): Lokal => ({ name: `e/${i}`, gepackt: new Uint8Array(0), methode: 0, roh: 0, crc: 0 }));
  const viele = zipBauen(leer);
  assert.equal((await gelingt("65 535 Einträge", () => zipOeffnen(viele, "„viele.zip“"))).namen.length, 65_535);
  const zuViele = zipBauen([gepackt("a", strToU8("a"))], { zip64Ende: { anzahl: 65_536 } });
  await lehntAb("65 536 Einträge", () => zipOeffnen(zuViele, "„viele.zip“"), /Sie enthält 65\.536 Dateien – höchstens 65\.535 gehen/);
});

await test("Zip64-Zusatz kürzer als angegeben: „kein lesbares ZIP“ statt eines Lesefehlers – am Ende des Verzeichnisses und mit Kommentar dahinter", () => {
  const kurz = Uint8Array.from([1, 0, 24, 0]); // Kennung 1, Länge 24, aber keine Werte
  for (const kommentar of [undefined, strToU8("x".repeat(40))]) {
    const d = zipBauen([gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>')))], { verzeichnis: [{ name: "3D/3dmodel.model", von: 0, zip64: true, zusatz: kurz }], kommentar });
    assert.throws(() => zipOeffnen(d, "„z.3mf“"), /„z\.3mf“ ist kein lesbares ZIP.*Zip64-Angaben fehlen/);
    assert.throws(() => dreimfLesen(d, "z.3mf"), /kein lesbares ZIP/);
  }
  // Das Zip64-Feld ist kürzer als nötig (nur die rohe Größe), dahinter stehen im Zusatz Bytes, die als gepackte Größe und
  // Versatz passen würden: gelesen wird nur im Feld selbst
  const e = gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>')));
  const u64 = (n: number) => new Uint8Array(new BigUint64Array([BigInt(n)]).buffer);
  const knapp = verketten([Uint8Array.from([1, 0, 8, 0]), u64(e.roh), Uint8Array.from([e.gepackt.length & 0xff, e.gepackt.length >> 8, 0, 0]), new Uint8Array(4), u64(0)]);
  const d = zipBauen([e], { verzeichnis: [{ name: e.name, von: 0, zip64: true, zusatz: knapp }] });
  assert.throws(() => zipOeffnen(d, "„z.3mf“"), /kein lesbares ZIP.*Zip64-Angaben fehlen/, "Feld kürzer als nötig");
  // Ohne Zip64-Feld im Zusatz gilt 0xFFFFFFFF – ein Feld im Kommentar des Eintrags dahinter zählt nicht
  const imKommentar = verketten([Uint8Array.from([1, 0, 24, 0]), u64(e.roh), u64(e.gepackt.length), u64(0)]);
  const k = zipBauen([e], { verzeichnis: [{ name: e.name, von: 0, zip64: true, zusatz: new Uint8Array(0), kommentar: imKommentar }] });
  assert.throws(() => zipOeffnen(k, "„k.3mf“"), /kein lesbares ZIP.*„3D\/3dmodel\.model“: Eintrag kaputt/, "Feld im Kommentar");
});

await test("Einträge, die niemand braucht, bleiben gepackt – auch wenn sie 256 MB liefern oder 4 GB angeben", async () => {
  const falsch = gelogen("Metadata/riesig.bin", 1000, 256 * MB);
  const riesig = { ...gepackt("Metadata/riesig.bin", new Uint8Array(16)), roh: 0xfffffff0 };
  const [a, b, c, d] = [einfach3mf([falsch]), einfach3mf([riesig]), leeresProjekt([falsch]), leeresProjekt([riesig])];
  assert.equal((await gelingt("3MF, falsche Angabe", () => dreimfLesen(a, "zusatz.3mf"))).teile.length, 1);
  assert.equal((await gelingt("3MF, 4 GB angegeben", () => dreimfLesen(b, "zusatz.3mf"))).teile.length, 1);
  assert.equal((await gelingt("Projekt, falsche Angabe", () => projektLesen(c))).objekte.size, 0);
  assert.equal((await gelingt("Projekt, 4 GB angegeben", () => projektLesen(d))).objekte.size, 0);
});

await test("Eintrag liefert mehr als angegeben (1 000 Byte angegeben, 256 MB im Strom): Abbruch nach dem ersten Stück", async () => {
  const modell = zipBauen([gelogen("3D/3dmodel.model", 1000, 256 * MB)]);
  const projekt = zipBauen([gelogen("Metadata/formwerk.json", 1000, 256 * MB)]);
  await lehntAb("dreimfLesen", () => dreimfLesen(modell, "falsch.3mf"), /„3D\/3dmodel\.model“ ist entpackt größer als angegeben/);
  await lehntAb("projektLesen", () => projektLesen(projekt), /„Metadata\/formwerk\.json“ ist entpackt größer als angegeben/);
  // Die Sicherung ohne info.json zählt nur Objekte: die Meldung bleibt drinnen, gezählt wird 0
  assert.equal((await gelingt("sitzungInfoAusDatei", () => sitzungInfoAusDatei({ daten: projekt, datei: "x.3mf" }))).objekte, 0);
});

await test("Stückgröße: ein Strom mit 1 032:1 (dynamische Codes) bricht nach einem Stück von 1 KB ab, nicht nach 64 KB (66 MB)", async () => {
  const strom = dichterStrom(256 * MB);
  assert.ok(strom.length < 300 * 1024, `der Strom ist ${strom.length} Byte groß`);
  for (const angabe of [1000, MB]) {
    const d = zipBauen([{ name: "3D/3dmodel.model", gepackt: strom, methode: 8, roh: angabe, crc: 0 }]);
    await lehntAb(`${angabe} Byte angegeben`, () => zipOeffnen(d, "„dicht.3mf“").lesen("3D/3dmodel.model"), /ist entpackt größer als angegeben/, { mb: 16 });
  }
});

await test("Füllbytes hinter dem gepackten Strom (8 MB, Zip und FBX): in Millisekunden wie bei fflate, nicht quadratisch (vorher 9 s)", async () => {
  const xml = strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>'));
  const e = gepackt("3D/3dmodel.model", xml);
  const d = zipBauen([{ ...e, gepackt: mitNachlauf(e.gepackt, 8 * MB) }]);
  assert.equal((await gelingt("3MF mit Füllbytes", () => dreimfLesen(d, "nachlauf.3mf"))).teile.length, 1);
  assert.deepEqual(unzipSync(d)["3D/3dmodel.model"], zipOeffnen(d, "x").lesen("3D/3dmodel.model"), "gleich wie fflate");
  const feld = zlibAus(zahlenBytes(10, "d"));
  const fbx = fbxBinaer([{ laenge: 10, daten: mitNachlauf(feld, 8 * MB) }]);
  assert.deepEqual(await gelingt("FBX mit Füllbytes", () => drei.fbxVorpruefen(fbx, "nachlauf.fbx")), { felder: 1, durch: true });
});

await test("Leere Deflate-Blöcke statt Füllbytes (8 MB, Zip und FBX): abgebrochen nach 64 KB, nicht erst am Ende (vorher 0,3 s je 8 MB)", async () => {
  // 400 Nullen in einem festen Block, dahinter 6,7 Mio. leere feste Blöcke (je 10 Bit, liefern nichts), am Ende ein leerer
  // letzter Block – ein Strom, der weit mehr Bytes braucht, als er liefert
  const k = Math.floor((8 * MB * 8) / 10);
  const w = bitSchreiber(400 + Math.ceil(((k + 2) * 10) / 8) + 16);
  const leerBlock = (letzter: number) => (w.bits(letzter, 1), w.bits(1, 2), w.code(0, 7));
  w.bits(0, 1);
  w.bits(1, 2);
  for (let i = 0; i < 400; i++) w.code(0x30, 8);
  w.code(0, 7);
  for (let i = 0; i < k; i++) leerBlock(0);
  leerBlock(1);
  const strom = w.ende();
  assert.equal(zlib.inflateRawSync(strom).length, 400, "ein gültiger Strom");
  const d = zipBauen([{ name: "3D/3dmodel.model", gepackt: strom, methode: 8, roh: 400, crc: 0 }]);
  await lehntAb("Zip", () => zipOeffnen(d, "„leer.3mf“").lesen("3D/3dmodel.model"), /„3D\/3dmodel\.model“ lässt sich nicht entpacken/, { ms: 50 });
  const fbx = fbxBinaer([{ laenge: 50, daten: verketten([Uint8Array.from([0x78, 0x9c]), strom, new Uint8Array(4)]) }]);
  await lehntAb("FBX", () => drei.fbxVorpruefen(fbx, "leer.fbx"), /„leer\.fbx“ ist beschädigt: Ein gepacktes Feld lässt sich nicht entpacken/, { ms: 50 });
  // Ein echter Strom aus gespeicherten Blöcken (Daten, die sich nicht packen lassen) geht weiter durch
  const zufall = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 2654435761) >>> 24);
  const z = zipBauen([gepackt("a", zufall)]);
  assert.equal(zipOeffnen(z, "„z.zip“").lesen("a")?.length, zufall.length);
});

await test("Packverhältnis (Vorgaben): ein Eintrag über 1 MB höchstens 100-mal so groß wie gepackt (genau 100 geht), kleine Einträge frei", async () => {
  // 2 100 000 Bytes aus genau 21 000: echter Strom, mit Füllbytes auf die Länge gebracht
  const echt = new Uint8Array(zlib.deflateRawSync(new Uint8Array(2_100_000)));
  const strom = mitNachlauf(echt, 21_000 - echt.length);
  const ok = zipBauen([{ name: "a", gepackt: strom, methode: 8, roh: 2_100_000, crc: 0 }]);
  assert.equal((await gelingt("100-fach", () => zipOeffnen(ok, "„v.zip“").lesen("a")))?.length, 2_100_000);
  const zuViel = zipBauen([{ name: "a", gepackt: strom, methode: 8, roh: 2_100_001, crc: 0 }]);
  await lehntAb("ein Byte mehr", () => zipOeffnen(zuViel, "„v.zip“").lesen("a"), /„a“ darin wäre entpackt 100-mal so groß wie gepackt – höchstens 100-mal gehen/);
  // Unter 1 MB zählt das Verhältnis nicht: 1 MB Nullen aus 1 KB
  const klein = zipBauen([gepackt("a", new Uint8Array(MB))]);
  assert.equal(zipOeffnen(klein, "„v.zip“").lesen("a")?.length, MB);
  // Riesen-Modell aus Leerzeichen hinter einem gültigen Kopf (ehrlich gepackt, 1 032:1): 400 MB aus 400 KB
  const kopf = strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>'));
  const leerzeichen = { name: "3D/3dmodel.model", gepackt: dichterStrom(400 * MB, 0x20, kopf), methode: 8, roh: 400 * MB, crc: 0 };
  const d = zipBauen([leerzeichen]);
  assert.ok(d.length < 450 * 1024, `die Datei ist ${d.length} Byte groß`);
  await lehntAb("400 MB Leerzeichen", () => dreimfLesen(d, "leer.3mf"), /„3D\/3dmodel\.model“ darin wäre entpackt 1\.0\d\d-mal so groß wie gepackt/);
});

await test("Packverhältnis (Vorgaben): alles zusammen höchstens das 50-Fache der Datei, mindestens 64 MB – auch über mehrere Modelldateien (p:path) und gescheiterte Versuche", async () => {
  // 4 Modelldateien, je 80-mal gepackt (unter der Grenze je Eintrag): zusammen über das 50-Fache der Datei
  const teile = ["a", "b", "c", "d"].map((n): Lokal => ({ name: `3D/Objects/${n}.model`, gepackt: new Uint8Array(400_000).fill(0xff), methode: 8, roh: 32_000_000, crc: 0 }));
  const haupt = modellXml(komponenten(1, ["a", "b", "c", "d"].map((n) => `<component p:path="/3D/Objects/${n}.model" objectid="1"/>`)), '<item objectid="1"/>');
  const d = zipBauen([gepackt("3D/3dmodel.model", strToU8(haupt)), ...teile]);
  const grenze = Math.round((50 * d.length) / MB);
  assert.ok(50 * d.length > 64 * MB && 50 * d.length < 96_000_000, `Datei ${d.length} Byte`);
  // Datei 1,6 MB → höchstens das 50-Fache: die ersten beiden (scheitern, zählen aber) gehen, die dritte nicht
  const zip = zipOeffnen(d, "„p.3mf“");
  assert.throws(() => zip.lesen("3D/Objects/a.model"), /lässt sich nicht entpacken/);
  assert.throws(() => zip.lesen("3D/Objects/b.model"), /lässt sich nicht entpacken/);
  assert.throws(() => zip.lesen("3D/Objects/c.model"), new RegExp(`Entpackt wären es mehr als ${grenze} MB – so viel liest Formwerk aus einer Datei dieser Größe nicht`));
  await lehntAb("dreimfLesen", () => dreimfLesen(d, "p.3mf"), /lässt sich nicht entpacken|Entpackt wären es mehr als/);
  // Der Sockel: eine kleine Datei darf 64 MB entpacken, nicht mehr
  const sockel = zipBauen([{ name: "a", gepackt: new Uint8Array(700_000).fill(0xff), methode: 8, roh: 64 * MB + 1, crc: 0 }]);
  assert.throws(() => zipOeffnen(sockel, "„s.zip“").lesen("a"), /Entpackt wären es mehr als 64 MB/);
  const amSockel = zipBauen([{ name: "a", gepackt: new Uint8Array(700_000).fill(0xff), methode: 8, roh: 64 * MB, crc: 0 }]);
  assert.throws(() => zipOeffnen(amSockel, "„s.zip“").lesen("a"), /lässt sich nicht entpacken/, "genau 64 MB passen (dann scheitert erst der Strom)");
  // Mit kleinen Grenzen beide Seiten: Faktor 2, Sockel 1 MB
  const g = { eintrag: 4 * MB, gesamt: 8 * MB, gesamtFaktor: 2, gesamtSockel: MB };
  const zwei = zipBauen([gepackt("a", new Uint8Array(MB / 2)), gepackt("b", new Uint8Array(MB / 2)), gepackt("c", new Uint8Array(1))]);
  const z2 = zipOeffnen(zwei, "„k.zip“", g);
  assert.equal(z2.lesen("a")?.length, MB / 2);
  assert.equal(z2.lesen("b")?.length, MB / 2, "genau 1 MB (Sockel) geht");
  assert.throws(() => z2.lesen("c"), /Entpackt wären es mehr als 1 MB/);
});

await test("Eigenes Projekt mit 2 000 Duplikaten eines Erzeuger-Teils – wie Duplizieren sie anlegt (an gleicher Stelle, ein Shape, dieselben Tags), in 20 Schritten mit Verlauf: formwerk.json packt sich stärker als 100-fach, und doch lesen projektLesen und die Sicherung (sitzungInfoAusDatei) das Projekt ganz", async () => {
  // Was Formwerk selbst schreibt, schreibt hier projektSchreiben; nur der Kern ist ein Ersatz: ein Shape mit den Tags eines
  // Scharnier-Teils (28 Flächen, 55 Kanten), als Netz ein Tetraeder. Für formwerk.json und verlauf.json zählt nur Formwerk.
  const Z = await import("../src/app/zustand.ts");
  const { alsZustand, projektSchreiben } = await import("../src/app/projekt.ts");
  const Sz = await import("../src/szene/szene.ts");
  const { SCHARNIER } = await import("../src/erzeuger/scharnier/befehl.ts");
  const flaechenTags = Array.from({ length: 28 }, (_, i) => 1_048_601 + i);
  const kantenTags = Array.from({ length: 55 }, (_, i) => 1_048_629 + i);
  const tetraeder = { positionen: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), normalen: new Float32Array(12), indizes: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]), flaechen: [], kanten: [], fangpunkte: [], toleranz: 0.01 };
  let naechstes = 100;
  const antworten: Record<string, (d: { handles?: number[] }) => unknown> = {
    status: () => ({ kern: "wasm", version: "Ersatz", protokoll: 2, handles: 1 }),
    schreiben: () => ({ daten: strToU8("DBRep_DrawableShape\n\nCASCADE Topology V3, (c) Ersatz\n"), format: "brep-text", flaechenTags, kantenTags }),
    tessellieren: () => tetraeder,
    lesen: () => ({ handle: ++naechstes }),
    sichern: (d) => ({ gesichert: d.handles?.length ?? 0 }),
    aufraeumen: () => ({ freigegeben: 0, verbleibend: 1 }),
    freigeben: () => ({ freigegeben: 0, verbleibend: 1 }),
  };
  Z.kernSetzen({ anfrage: (async (art: string, d: { handles?: number[] }) => {
    const f = antworten[art];
    if (!f) throw Object.assign(new Error(`Ersatz-Kern kennt ${art} nicht`), { code: "nicht_unterstuetzt" });
    return f(d);
  }) as unknown as import("../src/kern2/protokoll.ts").KernV2["anfrage"] });
  const teil = { id: Sz.neueId(), name: "Scharnier 1", art: "koerper", handle: 1, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], erzeuger: { art: SCHARNIER.art, version: SCHARNIER.version, parameter: SCHARNIER.vorgaben() } } as unknown as import("../src/szene/szene.ts").SzObjekt;
  Z.laden(alsZustand({ ...Sz.leereSzene(), objekte: new Map([[teil.id, teil]]) }));
  let nr = 2;
  for (let schritt = 0; schritt < 20; schritt++) {
    let s = Z.zustand.peek().szene;
    for (let i = 0; i < 100; i++) s = Sz.mitObjekt(s, { ...teil, id: Sz.neueId(), name: `Scharnier ${nr++}` } as typeof teil);
    Z.uebernehmen("Duplizieren", { szene: s, auswahl: { objekte: [], teile: [] } });
  }
  const daten = await projektSchreiben(Z.zustand.peek());
  const groessen = new Map<string, { gepackt: number; roh: number }>();
  unzipSync(daten, { filter: (f) => (groessen.set(f.name, { gepackt: f.size, roh: f.originalSize }), false) });
  const json = groessen.get("Metadata/formwerk.json")!;
  const verlauf = groessen.get("Formwerk/verlauf.json");
  const verhaeltnis = json.roh / json.gepackt;
  console.log(`    formwerk.json ${(json.roh / MB).toFixed(1)} MB, ${verhaeltnis.toFixed(1)}-fach gepackt; verlauf.json ${verlauf ? `${(verlauf.roh / MB).toFixed(1)} MB, ${(verlauf.roh / verlauf.gepackt).toFixed(1)}-fach` : "fehlt"}; Datei ${(daten.length / MB).toFixed(1)} MB`);
  assert.ok(json.roh > zipModul.ZIP_VERHAELTNIS_AB && verhaeltnis > zipModul.ZIP_VERHAELTNIS_MAX, `der Fall prüft nichts mehr: formwerk.json packt sich nur ${verhaeltnis.toFixed(1)}-fach`);
  assert.ok(verlauf, "kein Verlauf im Projekt");
  const szene = await gelingt("projektLesen", () => projektLesen(daten), { ms: 20_000, mb: 512 });
  assert.equal(szene.objekte.size, 2001);
  // Die Sicherung ist dieselbe Datei (Autosave und Sicherungskopien schreibt projektSchreiben ebenso); das Startfenster
  // zählt ihre Objekte, bevor es sie anbietet
  assert.equal(sitzungInfoAusDatei({ daten, datei: "projekt.3mf" }).objekte, 2001);
});

await test("Packverhältnis für Formwerks eigene JSON-Einträge (Metadata/formwerk.json, Formwerk/verlauf.json): höchstens 400-fach (genau 400 geht, ein Byte mehr nicht); Leerzeichen (1 032-fach) bleiben abgelehnt, jeder andere Eintrag bleibt bei 100", async () => {
  // 8 400 000 Bytes aus genau 21 000: echter Strom, mit Füllbytes auf die Länge gebracht
  const echt = new Uint8Array(zlib.deflateRawSync(new Uint8Array(8_400_000)));
  const strom = mitNachlauf(echt, 21_000 - echt.length);
  for (const name of ["Metadata/formwerk.json", "Formwerk/verlauf.json"]) {
    const ok = zipBauen([{ name, gepackt: strom, methode: 8, roh: 8_400_000, crc: 0 }]);
    assert.equal((await gelingt(`${name} 400-fach`, () => zipOeffnen(ok, "„p.3mf“").lesen(name)))?.length, 8_400_000);
    const zuViel = zipBauen([{ name, gepackt: strom, methode: 8, roh: 8_400_001, crc: 0 }]);
    await lehntAb(`${name} ein Byte mehr`, () => zipOeffnen(zuViel, "„p.3mf“").lesen(name), /darin wäre entpackt 400-mal so groß wie gepackt – höchstens 400-mal gehen/);
    const leer = zipBauen([{ name, gepackt: dichterStrom(400 * MB, 0x20), methode: 8, roh: 400 * MB, crc: 0 }]);
    await lehntAb(`${name} aus Leerzeichen`, () => zipOeffnen(leer, "„p.3mf“").lesen(name), /darin wäre entpackt 1\.0\d\d-mal so groß wie gepackt – höchstens 400-mal gehen/);
  }
  // Derselbe Strom unter einem anderen Namen: die allgemeine Grenze
  const anders = zipBauen([{ name: "Metadata/zusatz.json", gepackt: strom, methode: 8, roh: 8_400_000, crc: 0 }]);
  await lehntAb("anderer Eintrag", () => zipOeffnen(anders, "„p.3mf“").lesen("Metadata/zusatz.json"), /höchstens 100-mal gehen/);
});

await test("Grenzen wie dokumentiert (Zip, Netze, DXF)", () => {
  assert.deepEqual(
    [zipModul.ZIP_EINTRAG_MAX, zipModul.ZIP_GESAMT_MAX, zipModul.ZIP_GESAMT_FAKTOR, zipModul.ZIP_GESAMT_SOCKEL, zipModul.ZIP_VERHAELTNIS_MAX, zipModul.ZIP_VERHAELTNIS_AB, zipModul.ZIP_EINTRAEGE_MAX],
    [512 * MB, 2048 * MB, 50, 64 * MB, 100, MB, 65_535],
  );
  assert.equal(zipModul.ZIP_VERHAELTNIS_JSON_MAX, 400);
  assert.deepEqual([...zipModul.ZIP_JSON_EINTRAEGE].sort(), ["Formwerk/verlauf.json", "Metadata/formwerk.json"]);
  assert.deepEqual([NETZ_TEILE_MAX, NETZ_DREIECKE_MAX, NETZ_PUNKTE_MAX], [100_000, 25_000_000, 75_000_000]);
  assert.deepEqual([DXF_KURVEN_MAX, DXF_PUNKTE_MAX, DXF_EINTRAEGE_MAX], [200_000, 10_000_000, 2_000_000]);
  // netzUmfangPruefen von beiden Seiten
  netzUmfangPruefen("x", NETZ_TEILE_MAX, NETZ_DREIECKE_MAX, NETZ_PUNKTE_MAX);
  assert.throws(() => netzUmfangPruefen("x", NETZ_TEILE_MAX + 1, 0, 0), /100\.001 Einzelteile/);
  assert.throws(() => netzUmfangPruefen("x", 1, NETZ_DREIECKE_MAX + 1, 0), /25\.000\.001 Dreiecken/);
  assert.throws(() => netzUmfangPruefen("x", 1, 1, NETZ_PUNKTE_MAX + 1), /75\.000\.001 Punkten/);
});

await test("Echte Dateien: jeder Eintrag der Projekt- und 3MF-Vorlagen liest sich wie mit fflate; Zip64-Angaben und Größen hinter den Daten", async () => {
  const ordner = ["./daten/", "./daten/0.8/", "./daten/praxis/", "./daten/import/"].map((o) => new URL(o, import.meta.url));
  let dateien = 0, eintraege = 0;
  for (const o of ordner) {
    for (const f of readdirSync(o).filter((x) => x.endsWith(".3mf"))) {
      const d = new Uint8Array(readFileSync(new URL(f, o)));
      const alt = unzipSync(d);
      const zip = zipOeffnen(d, `„${f}“`);
      assert.deepEqual([...new Set(zip.namen)].sort(), Object.keys(alt).sort(), f);
      for (const [n, inhalt] of Object.entries(alt)) {
        assert.ok(Buffer.from(zip.lesen(n)!).equals(Buffer.from(inhalt)), `${f}: ${n}`);
        eintraege++;
      }
      dateien++;
    }
  }
  assert.ok(dateien >= 8 && eintraege >= 30, `${dateien} Dateien, ${eintraege} Einträge`);
  // Die Vorlage mit zwei Teilen (Komponente mit Maßstab) importiert wie bisher
  const zwei = dreimfLesen(new Uint8Array(readFileSync(new URL("./daten/import/zwei-teile.3mf", import.meta.url))), "zwei-teile.3mf");
  assert.deepEqual(zwei.teile.map((t) => t.name), ["Klein", "Gross"]);
  // Zip64-Zusatz (Größen und Versatz 0xFFFFFFFF im Verzeichnis), Größen im Datendeskriptor, gespeichert ohne Packen
  const modell = strToU8(modellXml(netzObjekt(1, 3), '<item objectid="1"/>'));
  for (const [art, d] of [
    ["zip64", zipBauen([gepackt("3D/3dmodel.model", modell)], { zip64: true })],
    ["deskriptor", zipBauen([gepackt("3D/3dmodel.model", modell)], { deskriptor: true })],
    ["gespeichert", zipBauen([gepackt("3D/3dmodel.model", modell, 0)])],
  ] as const) {
    const r = dreimfLesen(d, `${art}.3mf`);
    assert.equal(r.teile.length, 1, art);
    assert.equal(r.teile[0].indizes?.length, 9, art);
  }
  // Ein Name doppelt im Verzeichnis (zwei getrennte Einträge): lesbar ist er nicht – welcher gälte?
  const doppelt = zipBauen([gepackt("3D/3dmodel.model", modell), gepackt("3D/3dmodel.model", modell)]);
  assert.throws(() => dreimfLesen(doppelt, "doppelt.3mf"), /„3D\/3dmodel\.model“ steht mehrmals darin/);
  // Abgeschnitten: wie bisher „kein lesbares ZIP“
  assert.throws(() => dreimfLesen(einfach3mf().subarray(0, 60), "halb.3mf"), /„halb\.3mf“ ist kein lesbares ZIP/);
  await assert.rejects(projektLesen(leeresProjekt().subarray(0, 60)), /Die Datei ist kein 3MF\/Zip-Archiv/);
});

// ── Projekt ───────────────────────────────────────────────────────────────────────────────────────────────────────
await test("Vorschaubild: erst nach der Prüfung auf formwerk.json entpackt, nach gescheitertem Öffnen nicht behalten, nach gelungenem gemerkt", async () => {
  const png = (n: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, n, n, n, n]);
  await projektLesen(leeresProjekt([gepackt("Metadata/thumbnail.png", png(1))]));
  assert.deepEqual(vorschaubildZuletzt(), png(1), "nach dem Öffnen gemerkt");
  // Ohne formwerk.json: das Vorschaubild (hier eines, das beim Entpacken scheitert) wird gar nicht erst gelesen
  const ohne = zipBauen([gepackt("3D/3dmodel.model", strToU8("x")), gelogen("Metadata/thumbnail.png", 1000, 256 * MB)]);
  await lehntAb("ohne Projekt", () => projektLesen(ohne), /enthält kein Formwerk-Projekt/);
  // Scheitert das Öffnen nach dem Vorschaubild (Verlauf kaputt), bleibt das alte
  const spaeter = leeresProjekt([gepackt("Metadata/thumbnail.png", png(2)), gelogen("Formwerk/verlauf.json", 1000, 256 * MB)]);
  await lehntAb("Verlauf kaputt", () => projektLesen(spaeter), /„Formwerk\/verlauf\.json“ ist entpackt größer als angegeben/);
  assert.deepEqual(vorschaubildZuletzt(), png(1), "nach dem gescheiterten Öffnen das alte Bild");
});

await test("Sicherung: sitzungInfoAusDatei zählt die Objekte eines Projekts und liest mit den Grenzen – 513 MB angegeben (im Verhältnis gepackt, Datei 11 MB): nichts entpackt", async () => {
  const objekte = [{ id: "a".repeat(200) }, { id: "b".repeat(200) }];
  const zwei = zipBauen([gepackt("Metadata/formwerk.json", strToU8(JSON.stringify({ ...JSON.parse(PROJEKT_JSON), objekte })))]);
  assert.equal(sitzungInfoAusDatei({ daten: zwei, datei: "zwei.3mf" }).objekte, 2);
  const strom = dichterStrom(513 * MB, 0x20);
  const json: Lokal = { name: "Metadata/formwerk.json", gepackt: verketten([strom, new Uint8Array(5_500_000 - strom.length)]), methode: 8, roh: 513 * MB, crc: 0 };
  const d = zipBauen([json, gepackt("Metadata/fuell.bin", new Uint8Array(5_500_000).fill(7), 0)]);
  assert.equal((await gelingt("sitzungInfoAusDatei", () => sitzungInfoAusDatei({ daten: d, datei: "s.3mf" }))).objekte, 0);
});

// ── 3MF ───────────────────────────────────────────────────────────────────────────────────────────────────────────
await test("3MF-Fächer mit leeren Blättern (Tiefe 32: 0 Einzelteile, 2^32 Wege) und ein Objekt mit 100 000 leeren Komponenten, 1 000-mal eingesetzt – in Millisekunden", async () => {
  const d = dreimfAus(faecherObjekte(32, leeresObjekt(1)) + netzObjekt(999, 1), '<item objectid="33"/><item objectid="999"/>');
  assert.equal((await gelingt("Tiefe 32 leer", () => dreimfLesen(d, "leer.3mf"))).teile.length, 1);
  const voll = komponenten(3, [1, ...Array<number>(100_000).fill(2)]);
  const e = dreimfAus(netzObjekt(1, 1) + leeresObjekt(2) + voll + komponenten(4, Array<number>(1000).fill(3)), '<item objectid="4"/>');
  const r = await gelingt("100 000 leere Komponenten", () => dreimfLesen(e, "breit.3mf"), { ms: 1000 });
  assert.equal(r.teile[0].indizes?.length, 3 * 1000);
});

await test("3MF: Fächer der Tiefe 24 (16 Mio. Wege) – gemerkt, also in Millisekunden abgelehnt", () => {
  const d = faecher3mf(24);
  return lehntAb("Tiefe 24", () => dreimfLesen(d, "tief.3mf"), /zu groß.*16\.777\.216 Einzelteile/);
});

await test("3MF: Summe über alle Build-Items (200 Items auf ein Objekt mit 1 024 Teilen) – abgelehnt", () => {
  const d = dreimfAus(faecherObjekte(10, netzObjekt(1, 1)), '<item objectid="11"/>'.repeat(200));
  return lehntAb("200 Items", () => dreimfLesen(d, "items.3mf"), /zu groß.*204\.800 Einzelteile/);
});

await test("3MF mit mehreren Modelldateien (p:path, wie Bambu und Prusa): Komponenten aus der anderen Datei", () => {
  const haupt = modellXml(komponenten(1, ['<component p:path="/3D/Objects/teil.model" objectid="7"/>', '<component p:path="/3D/Objects/teil.model" objectid="7" transform="1 0 0 0 1 0 0 0 1 5 0 0"/>']), '<item objectid="1"/>');
  const teil = modellXml(netzObjekt(7, 2), "");
  const d = zipBauen([gepackt("3D/3dmodel.model", strToU8(haupt)), gepackt("3D/Objects/teil.model", strToU8(teil))]);
  const r = dreimfLesen(d, "mehrteilig.3mf");
  assert.equal(r.teile.length, 1);
  assert.equal(r.teile[0].indizes?.length, 2 * 6);
  assert.equal(Math.max(...r.teile[0].positionen.filter((_, i) => i % 3 === 0)), 6, "zweite Komponente um 5 verschoben");
});

await test("3MF: eine Zusatz-Modelldatei (p:path) wird einmal gelesen, nicht je Verweis – 300 Items auf ein Objekt darin (Datei 0,5 MB); eine fehlende Id dort wird gemeldet", async () => {
  // Ohne Zwischenspeicher läse aufloesen die Modelldatei je Item neu (200 Items, 0,6 MB: 3,5 s statt 67 ms)
  const ns = (xml: string) => xml.replace("<model ", '<model xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" ');
  const haupt = (id: number) => ns(modellXml(`<object id="10" type="model"><components><component objectid="${id}" p:path="/3D/Objects/o.model"/></components></object>`, '<item objectid="10"/>'.repeat(300)));
  const teil = modellXml(netzObjekt(1, 1) + netzObjekt(2, 6000), "");
  assert.ok(teil.length > 400_000, `die Modelldatei hat ${teil.length} Zeichen`);
  const datei = (id: number) => zipBauen([gepackt("3D/3dmodel.model", strToU8(haupt(id))), gepackt("3D/Objects/o.model", strToU8(teil))]);
  const r = await gelingt("300 Items", () => dreimfLesen(datei(1), "zusatz.3mf"), { ms: 1000, mb: 32 });
  assert.equal(r.teile.length, 300);
  assert.ok(r.teile.every((t) => t.indizes?.length === 3), "je ein Dreieck");
  // Eine Komponente auf eine Id, die es in der Zusatzdatei nicht gibt: gemeldet, nicht still ein anderes Objekt
  assert.throws(() => dreimfLesen(datei(99), "fehlt.3mf"), /3MF: Objekt 99 fehlt in 3D\/Objects\/o\.model/);
});

await test("3MF: Verweis auf eine Nicht-Modelldatei wird nicht entpackt; ein .rels-Ziel ohne .model führt zu 3D/3dmodel.model", async () => {
  const bombe = gelogen("Metadata/gross.bin", 1000, 256 * MB);
  const haupt = modellXml(komponenten(1, ['<component p:path="/Metadata/gross.bin" objectid="1"/>']), '<item objectid="1"/>');
  const d = zipBauen([gepackt("3D/3dmodel.model", strToU8(haupt)), bombe]);
  await lehntAb("Verweis auf .bin", () => dreimfLesen(d, "verweis.3mf"), /Modelldatei Metadata\/gross\.bin fehlt/);
  const rels = strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/Metadata/gross.bin" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  const e = zipBauen([gepackt("_rels/.rels", rels), gepackt("3D/3dmodel.model", strToU8(modellXml(netzObjekt(1, 1), '<item objectid="1"/>'))), bombe]);
  assert.equal((await gelingt(".rels auf .bin", () => dreimfLesen(e, "rels.3mf"))).teile.length, 1);
});

await test("3MF: Kreise und zu tiefe Ketten – Selbstkreis, Kette über die Build-Items, gemerktes Objekt mit langer erster Kette", () => {
  const selbst = dreimfAus(netzObjekt(1, 1) + komponenten(2, [2]), '<item objectid="2"/>');
  assert.throws(() => dreimfLesen(selbst, "selbst.3mf"), /zu tief verschachtelt/);
  // Objekt k zeigt auf k−1, die Items nennen 1, 2, 3 … 40 der Reihe nach: jedes ist schon gemerkt, wenn das nächste es
  // braucht – die Höhe des gemerkten zählt
  let kette = netzObjekt(1, 1);
  for (let k = 2; k <= 40; k++) kette += komponenten(k, [k - 1]);
  assert.throws(() => dreimfLesen(dreimfAus(kette, Array.from({ length: 40 }, (_, i) => `<item objectid="${i + 1}"/>`).join("")), "kette.3mf"), /zu tief verschachtelt/);
  // L: erst eine Kette der Höhe 31, dann ein Netz – gemerkt mit Höhe 32 (die längste, nicht die letzte); über 2 Stufen
  // erreicht zu tief
  let tief = netzObjekt(100, 1);
  for (let k = 101; k <= 131; k++) tief += komponenten(k, [k - 1]);
  const l = komponenten(200, [131, 100]);
  const ueber = komponenten(201, [200]) + komponenten(202, [201]);
  assert.throws(() => dreimfLesen(dreimfAus(tief + l + ueber, '<item objectid="200"/><item objectid="202"/>'), "lang.3mf"), /zu tief verschachtelt/);
  assert.equal(dreimfLesen(dreimfAus(tief + l, '<item objectid="200"/>'), "genau.3mf").teile.length, 1, "Höhe 32 an der Wurzel geht");
  // Genau eine Stufe zu tief: eine Kette der Höhe 33 an der Wurzel; ein gemerktes Objekt der Höhe 31, das ein zweites Item
  // zwei Stufen tiefer erreicht (2 + 31 = 33)
  assert.throws(() => dreimfLesen(dreimfAus(tief + komponenten(132, [131]) + komponenten(133, [132]), '<item objectid="133"/>'), "h33.3mf"), /zu tief verschachtelt/);
  const zweiTiefer = komponenten(301, [131]) + komponenten(302, [301]);
  assert.throws(() => dreimfLesen(dreimfAus(tief + zweiTiefer, '<item objectid="131"/><item objectid="302"/>'), "g33.3mf"), /zu tief verschachtelt/);
  assert.equal(dreimfLesen(dreimfAus(tief + komponenten(301, [131]), '<item objectid="131"/><item objectid="301"/>'), "g32.3mf").teile.length, 2, "gemerkt, eine Stufe tiefer: 1 + 31 = 32 geht");
});

await test("3MF und AMF: Tags ohne Ende (je 20 000 offene <mesh, <object, <component, <build>, AMF <object>, <vertex>, <triangle>, <instance>) und ein Tag aus 40 000 Zeichen ohne „=“ – in Millisekunden, nicht quadratisch", async () => {
  // Jeder Ausdruck suchte von jedem offenen Tag bis ans Ende des Textes (20 000 offene Tags: Sekunden, 500 000 aus einer
  // Datei von 3 KB: Stunden). Das Netz davor liest sich, die offenen Tags zählen nicht.
  const n = 20_000;
  const xml = (resources: string, nachher = "") => `<?xml version="1.0"?><model unit="millimeter"><resources>${netzObjekt(1, 1)}${resources}</resources><build><item objectid="1"/></build></model>${nachher}`;
  const faelle: [string, string][] = [
    ["<mesh", xml(`<object id="2" type="model">${"<mesh ".repeat(n)}</object>`)],
    ["<object", xml("", '<object id="2" '.repeat(n))],
    ["<component", xml("", `<object id="2" type="model">${'<component objectid="1" '.repeat(n)}`)],
    ["<build>", `<?xml version="1.0"?><model unit="millimeter"><resources>${netzObjekt(1, 1)}</resources>${"<build>".repeat(n)}`],
    ["langes Attribut", xml(`<object id="2" ${"a".repeat(40_000)} type="model"/>`)],
  ];
  for (const [was, text] of faelle) {
    const d = zipBauen([gepackt("3D/3dmodel.model", strToU8(text))]);
    assert.equal((await gelingt(was, () => dreimfLesen(d, "offen.3mf"), { mb: 32 })).teile.length, 1, was);
  }
  const punkt = (x: number) => `<vertex><coordinates><x>${x}</x><y>${x ? 0 : 1}</y><z>0</z></coordinates></vertex>`;
  const objekt0 = `<object id="0"><mesh><vertices>${punkt(0)}${punkt(1)}${punkt(0)}</vertices><volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume></mesh></object>`;
  const amf: [string, string][] = [
    ["<object>", objekt0 + "<object>".repeat(n)],
    ["<vertex>", `${objekt0}<object id="1"><mesh><vertices>${"<vertex>".repeat(n)}</vertices></mesh></object>`],
    ["<triangle>", `${objekt0}<object id="1"><mesh><volume>${"<triangle>".repeat(n)}</volume></mesh></object>`],
    ["<instance>", objekt0 + '<constellation id="9">' + "<instance>".repeat(n)],
  ];
  for (const [was, innen] of amf) {
    const d = strToU8(`<?xml version="1.0"?><amf unit="millimeter">${innen}</amf>`);
    assert.equal((await gelingt(`AMF ${was}`, () => amfLesen(d, "offen.amf"), { mb: 32 })).teile.length, 1, was);
  }
});

await test("3MF: Attribute linear gelesen – dieselben Werte wie xml.ts für 3 000 zufällige Tags (Anführungszeichen, „=“, „/“, Leerraum, Entitäten)", async () => {
  const { attribute } = await import("../src/import/xml.ts");
  const { attributeLesen } = await import("../src/import/dreimf.ts");
  const teile = ["a", "x", "id", "p:path", "=", " ", "\t", "\n", '"', "'", "/", "&#10;", "&amp;", " ", "ä", "<", "=\"1\"", "='2'", " = ", '"x y"'];
  let zufall = 12345;
  const z = (n: number) => ((zufall = (zufall * 1103515245 + 12345) & 0x7fffffff) % n);
  for (let i = 0; i < 3000; i++) {
    const s = Array.from({ length: 1 + z(30) }, () => teile[z(teile.length)]).join("");
    assert.deepEqual(attributeLesen(s), attribute(s), JSON.stringify(s));
  }
});

await test("3MF: Pfad und Id mit Zeilenumbruch (&#10;) – ein Objekt wird nicht unter dem Eintrag eines anderen gemerkt: Zählung und Auflösen bleiben richtig", async () => {
  // Zwei verschiedene Objekte, deren Pfad und Id zusammengesetzt denselben Text ergäben: (3D/3dmodel.model, „x.model⏎5“)
  // und (3D/3dmodel.model⏎x.model, „5“) – Zip-Namen dürfen jedes Zeichen enthalten, Ids und p:path über &#10; ebenso
  const p2 = "3D/3dmodel.model\nx.model";
  const ns = (xml: string) => xml.replace("<model ", '<model xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" ');
  const netz = netzObjekt(1, 1).replace('id="1"', 'id="x.model&#10;5"');
  // Erst ein Item auf das leere Objekt im zweiten Pfad (0 Teile), dann 100 001 Items auf das Netz: jedes zählt
  const items = `<item objectid="5" p:path="/3D/3dmodel.model&#10;x.model"/>` + '<item objectid="x.model&#10;5"/>'.repeat(100_001);
  const zaehlung = zipBauen([gepackt("3D/3dmodel.model", strToU8(ns(modellXml(netz, items))), 0), gepackt(p2, strToU8(modellXml(leeresObjekt(5), "")), 0)]);
  await lehntAb("Zählung", () => dreimfLesen(zaehlung, "zaehlung.3mf"), /100\.001 Einzelteile/, { ms: 2000, mb: 128 });
  // Das Objekt mit dem Umbruch in der Id besteht aus dem Netz im zweiten Pfad: genau eine Kopie, kein Kreis
  const huelle = `<object id="x.model&#10;5" type="model"><components><component objectid="5" p:path="/3D/3dmodel.model&#10;x.model"/></components></object>`;
  const kreis = zipBauen([gepackt("3D/3dmodel.model", strToU8(ns(modellXml(huelle, '<item objectid="x.model&#10;5"/>')))), gepackt(p2, strToU8(modellXml(netzObjekt(5, 2), "")))]);
  const r = await gelingt("Kreis über den Merkeintrag", () => dreimfLesen(kreis, "kreis.3mf"));
  assert.equal(r.teile.length, 1);
  assert.equal(r.teile[0].indizes?.length, 6, "das Netz einmal");
});

await test("Netze mit vielen Punkten, aber einem Dreieck, oft eingesetzt (3MF, AMF, glTF): abgelehnt wegen der Punkte, bevor kopiert wird", async () => {
  // 3MF: 100 002 Punkte, 750 Kopien → 75 Mio. Punkte
  const lose = Array.from({ length: 100_000 }, (_, i) => `<vertex x="${i}" y="${(i * 7) % 1000}" z="${i % 13}"/>`).join("");
  const punkte = `<object id="1" type="model"><mesh><vertices>${lose}<vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="100000" v2="100001" v3="0"/></triangles></mesh></object>`;
  const d = dreimfAus(punkte + komponenten(2, Array<number>(750).fill(1)), '<item objectid="2"/>');
  await lehntAb("3MF", () => dreimfLesen(d, "punkte.3mf"), /750 Einzelteile mit 750 Dreiecken und 75\.001\.500 Punkten/, { ms: 2000 });
  const a = amfInstanzen(2501, 1, 30_000);
  await lehntAb("AMF", () => amfLesen(a, "punkte.amf"), /2\.501 Einzelteile mit 2\.501 Dreiecken und 75\.037\.503 Punkten/, { ms: 2000 });
  const gltf = JSON.stringify({ ...nullPunkteJson(1_000_000), nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 2 } } } }], accessors: [{ bufferView: 0, componentType: 5126, count: 1_000_000, type: "VEC3" }, { bufferView: 0, componentType: 5125, count: 3, type: "SCALAR" }, { bufferView: 0, componentType: 5126, count: 76, type: "VEC3" }] });
  assert.throws(() => drei.gltfVorpruefen(gltf, "punkte.glb"), /76 Einzelteile mit 76 Dreiecken und 76\.000\.000 Punkten/);
});

// ── DXF ───────────────────────────────────────────────────────────────────────────────────────────────────────────
await test("DXF-Fächer aus leeren Blöcken, TEXT, fehlenden Blöcken und Einfügungen ab Tiefe 8 – abgelehnt in Millisekunden", async () => {
  // Einträge, die das Zeichnen durchginge: der Block unten hat `blatt`, jede Stufe darüber f Einfügungen; oben 2 (eine
  // Linie, eine Einfügung)
  const eintraege = (blatt: number, faktoren: readonly number[]) => 2 + faktoren.reduce((u, f) => f + f * u, blatt);
  const meldung = (n: number) => new RegExp(`Die Zeichnung hätte ${n.toLocaleString("de-DE").replace(/\./g, "\\.")} Einträge`);
  const leer = faecherBloecke([], Array<number>(7).fill(10));
  await lehntAb("leer", () => dxfLesen(dxfAus(leer.bloecke, [...LINIE, ...einfuegen(leer.oben, 1)]), "leer.dxf"), meldung(eintraege(0, Array<number>(7).fill(10))));
  const text = faecherBloecke(["0", "TEXT", "10", "0", "20", "0", "40", "1", "1", "x"], Array<number>(6).fill(20));
  await lehntAb("TEXT", () => dxfLesen(dxfAus(text.bloecke, [...LINIE, ...einfuegen(text.oben, 1)]), "text.dxf"), meldung(eintraege(1, Array<number>(6).fill(20))));
  // G0 fügt F1 ein, F1 zehnmal einen Block, den es nicht gibt
  const fehlt = { F1: einfuegen("GIBTESNICHT", 10), ...faecherBloecke(einfuegen("F1", 1), Array<number>(6).fill(10), "G").bloecke };
  await lehntAb("fehlende Blöcke", () => dxfLesen(dxfAus(fehlt, [...LINIE, ...einfuegen("G6", 1)]), "fehlt.dxf"), meldung(eintraege(1 + 10, Array<number>(6).fill(10))));
  // Kette C1 … C8 mit je 7 Einfügungen: die Einfügungen in C8 (Tiefe 8) zeichnen nichts, kosten aber
  const c: Record<string, string[]> = { C9: LINIE };
  for (let k = 8; k >= 1; k--) c[`C${k}`] = einfuegen(`C${k + 1}`, 7);
  await lehntAb("Tiefe 8", () => dxfLesen(dxfAus(c, [...LINIE, ...einfuegen("C1", 1)]), "tief.dxf"), meldung(eintraege(7, Array<number>(7).fill(7))));
  // Unter der Grenze: TEXT-Fächer mit 10^5 Blättern wie bisher (Warnung)
  const wenig = faecherBloecke(["0", "TEXT", "10", "0", "20", "0", "40", "1", "1", "x"], [10, 10, 10, 10, 10]);
  const r = await gelingt("10^5 TEXT", () => dxfLesen(dxfAus(wenig.bloecke, [...LINIE, ...einfuegen(wenig.oben, 1)]), "wenig.dxf"), { ms: 1000 });
  assert.match(r.warnungen.join(" "), /100000× TEXT/);
});

await test("DXF: Kreise, Bögen und Bulges unter ungleichem Maßstab zählen vorab als Polylinien (40 000 Kreise → 10,24 Mio. Punkte) – gleichmäßig nicht", async () => {
  const kreis = ["0", "CIRCLE", "10", "0", "20", "0", "40", "1"];
  const ungleich = { B0: kreis, B1: einfuegen("B0", 40, ["41", "2", "42", "1"]) };
  await lehntAb("Kreise 2 × 1", () => dxfLesen(dxfAus(ungleich, einfuegen("B1", 1000)), "kreise.dxf"), /40\.000 Kurven mit 10\.240\.000 Punkten/);
  // Derselbe Block erst gleichmäßig, dann ungleich eingefügt: gemerkt je Art der Abbildung, nicht nur je Tiefe
  const beide = { B0: kreis, B1: einfuegen("B0", 40) };
  await lehntAb("erst gleich, dann ungleich", () => dxfLesen(dxfAus(beide, [...einfuegen("B1", 1), ...einfuegen("B1", 1000, ["41", "2", "42", "1"])]), "beide.dxf"), /40\.040 Kurven mit 10\.240\.040 Punkten/);
  // Sieben Einfügungen, jede fast gleichmäßig (1 : 1 + 5·10⁻¹⁰, das Zeichnen duldet 10⁻⁹): zusammen ungleich genug, dass
  // die Kreise Polylinien werden – vorab gezählt, nicht erst nach 10 Mio. gezeichneten Punkten
  const fast: Record<string, string[]> = { F0: kreis, F1: einfuegen("F0", 40, ["42", "1.0000000005"]) };
  for (let k = 2; k <= 7; k++) fast[`F${k}`] = einfuegen(`F${k - 1}`, 1, ["42", "1.0000000005"]);
  await lehntAb("fast gleichmäßig", () => dxfLesen(dxfAus(fast, einfuegen("F7", 1000)), "fast.dxf"), /40\.000 Kurven mit 10\.240\.000 Punkten/);
  const bogen = ["0", "ARC", "10", "0", "20", "0", "40", "1", "50", "0", "51", "90"];
  await lehntAb("Bögen 1 × 3", () => dxfLesen(dxfAus({ B0: bogen, B1: einfuegen("B0", 39, ["41", "1", "42", "3"]) }, einfuegen("B1", 1000)), "boegen.dxf"), /39\.000 Kurven mit 10\.023\.000 Punkten/);
  const schraeg = ["0", "CIRCLE", "10", "0", "20", "0", "40", "1", "210", "0", "220", "0.6", "230", "0.8"];
  await lehntAb("schräge Kreise", () => dxfLesen(dxfAus({ B0: schraeg, B1: einfuegen("B0", 40) }, einfuegen("B1", 1000)), "schraeg.dxf"), /40\.000 Kurven mit 10\.240\.000 Punkten/);
  // Die Einfügung selbst schräg (Normale der INSERT): vorab gezählt, nicht erst nach 10 Mio. gezeichneten Punkten
  await lehntAb("schräge Einfügung", () => dxfLesen(dxfAus({ B0: kreis, B1: einfuegen("B0", 40, ["210", "0", "220", "0.6", "230", "0.8"]) }, einfuegen("B1", 1000)), "schraeg.dxf"), /40\.000 Kurven mit 10\.240\.000 Punkten/);
  const bulge = ["0", "LWPOLYLINE", "90", "101", "70", "0", ...Array.from({ length: 101 }, (_, i) => ["10", String(i), "20", "0", "42", "0.5"]).flat()];
  await lehntAb("Bulges 2 × 1", () => dxfLesen(dxfAus({ B0: bulge, B1: einfuegen("B0", 40, ["41", "2", "42", "1"]) }, einfuegen("B1", 10)), "bulge.dxf"), /40\.000 Kurven mit 10\.280\.000 Punkten/);
  // Gleichmäßiger Maßstab: Kreise bleiben Kreise – vorab 40 000 Punkte, gezeichnet ebenso
  const r = await gelingt("Kreise 2 × 2", () => dxfLesen(dxfAus({ B0: kreis, B1: einfuegen("B0", 40, ["41", "2", "42", "2"]) }, einfuegen("B1", 1000)), "gleich.dxf"), { ms: 1000 });
  assert.equal(r.kurven.length, 40_000);
  assert.ok(r.kurven.every((k) => k.art === "kreis"));
});

await test("DXF: Maßstäbe, die zusammen über den Zahlenbereich gehen (1e200 · 1e200, 1e100 · 1e200) – die Einfügung zeichnet nichts, in Millisekunden statt 256 verworfener Punkte je Kreis", async () => {
  const kreise = Array.from({ length: 1000 }, (_, i) => ["0", "CIRCLE", "10", String(i + 1), "20", "1", "40", "0.5"]).flat();
  const m = (s: string) => ["41", s, "42", s];
  for (const [oben, unten] of [["1e200", "1e200"], ["1e100", "1e200"], ["1", "1e-200"]]) {
    const d = dxfAus({ K: kreise, F: einfuegen("K", 50, m(unten)) }, [...LINIE, ...einfuegen("F", 1, m(oben))]);
    const r = await gelingt(`${oben} · ${unten}`, () => dxfLesen(d, "ueberlauf.dxf"));
    assert.equal(r.kurven.length, 1, "nur die Linie");
  }
  // Im Zahlenbereich bleibt alles wie bisher: 1e10 · 1e10 sind 50 000 Kreise
  const gross = dxfAus({ K: kreise, F: einfuegen("K", 50, m("1e10")) }, [...LINIE, ...einfuegen("F", 1, m("1e10"))]);
  assert.equal((await gelingt("1e10 · 1e10", () => dxfLesen(gross, "gross.dxf"), { ms: 1000 })).kurven.length, 50_001);
});

await test("DXF: Punkte je Art – Ellipse 257, Spline (Kontrollpunkte und Fit-Punkte), Polygon-Netz zählt nicht, Kreis zählt als Kurve", async () => {
  const ellipse = ["0", "ELLIPSE", "10", "0", "20", "0", "11", "2", "21", "0", "40", "0.5"];
  const e = faecherBloecke(ellipse, [152, 256]);
  await lehntAb("38 912 Ellipsen", () => dxfLesen(dxfAus(e.bloecke, einfuegen(e.oben, 1)), "ellipsen.dxf"), /38\.912 Kurven mit 10\.000\.384 Punkten/);
  const ctrl = 250;
  const spline = ["0", "SPLINE", "70", "0", "71", "3", ...Array.from({ length: ctrl + 4 }, (_, i) => ["40", String(Math.min(Math.max(i - 3, 0), ctrl - 3))]).flat(), ...Array.from({ length: ctrl }, (_, i) => ["10", String(i), "20", String(i % 3)]).flat()];
  const s = faecherBloecke(spline, [50, 100]);
  await lehntAb("Splines (Kontrollpunkte)", () => dxfLesen(dxfAus(s.bloecke, einfuegen(s.oben, 1)), "splines.dxf"), /5\.000 Kurven mit 10\.005\.000 Punkten/);
  const fit = ["0", "SPLINE", "70", "0", ...Array.from({ length: 2000 }, (_, i) => ["11", String(i), "21", String(i % 2)]).flat()];
  const ft = faecherBloecke(fit, [50, 100]);
  await lehntAb("Splines (Fit-Punkte)", () => dxfLesen(dxfAus(ft.bloecke, einfuegen(ft.oben, 1)), "fit.dxf"), /5\.000 Kurven mit 10\.005\.000 Punkten/);
  // Polygon-Netz (POLYLINE mit Bit 16): zeichnet nichts und zählt vorab nichts – 10 Mio. Netzpunkte gehen durch
  const netz = ["0", "POLYLINE", "70", "16", ...Array.from({ length: 2000 }, (_, i) => ["0", "VERTEX", "10", String(i), "20", "0"]).flat(), "0", "SEQEND"];
  const n = faecherBloecke(netz, [5001]);
  const r = await gelingt("Polygon-Netze", () => dxfLesen(dxfAus(n.bloecke, [...LINIE, ...einfuegen(n.oben, 1)]), "netz.dxf"), { ms: 1000 });
  assert.equal(r.kurven.length, 1);
  assert.match(r.warnungen.join(" "), /5001× POLYLINE \(Polygon-Netz\)/);
  // Kreise zählen als Kurven: 200 099 sind zu viele
  const k = faecherBloecke(["0", "CIRCLE", "10", "0", "20", "0", "40", "1"], [401, 499]);
  await lehntAb("200 099 Kreise", () => dxfLesen(dxfAus(k.bloecke, einfuegen(k.oben, 1)), "kreise.dxf"), /200\.099 Kurven mit 200\.099 Punkten/);
  // Bulges: je Segment eine Kurve (101 Polylinien mit 1 999 Bögen)
  const bulge = ["0", "LWPOLYLINE", "90", "2000", "70", "0", ...Array.from({ length: 2000 }, (_, i) => ["10", String(i), "20", "0", "42", "0.5"]).flat()];
  const b = faecherBloecke(bulge, [101]);
  await lehntAb("Bulges", () => dxfLesen(dxfAus(b.bloecke, einfuegen(b.oben, 1)), "bulges.dxf"), /201\.899 Kurven mit 605\.697 Punkten/);
});

await test("DXF: eine Ellipse über 1 000 Umläufe ist eine geschlossene Ellipse mit 256 Punkten (wie vorab gezählt); ein Spline über Grad 25 wird übersprungen und gemeldet", async () => {
  const ellipse = ["0", "ELLIPSE", "10", "0", "20", "0", "11", "2", "21", "0", "40", "0.5", "41", "0", "42", String(2 * Math.PI * 1000)];
  const r = await gelingt("1 000 Umläufe", () => dxfLesen(dxfAus({}, ellipse), "ellipse.dxf"));
  const k = r.kurven[0];
  assert.ok(k.art === "polylinie" && k.geschlossen, `Art ${k.art}`);
  assert.equal(k.punkte.length, 256);
  // Grad 25 (so viel kann auch der Rechenkern) wird ausgewertet, Grad 26 nicht
  const [s25, ...mehr] = dxfLesen(dxfAus({}, splineDxf(25, 26)), "grad25.dxf").kurven;
  assert.ok(!mehr.length && s25.art === "spline" && s25.punkte.length === 209, "Grad 25");
  const g26 = dxfLesen(dxfAus({}, [...LINIE, ...splineDxf(26, 27)]), "grad26.dxf");
  assert.equal(g26.kurven.length, 1, "nur die Linie");
  assert.match(g26.warnungen.join(" "), /1× SPLINE \(Grad über 25\)/);
  // Vorab zählt er nicht: 200 000 Linien und 1 000 solcher Splines gehen
  const g = faecherBloecke(LINIE, [10, 10, 10, 10, 20]);
  const viele = await gelingt("200 000 Linien, 1 000 Splines Grad 26", () => dxfLesen(dxfAus({ ...g.bloecke, S: splineDxf(26, 27) }, [...einfuegen(g.oben, 1), ...einfuegen("S", 1000)]), "grad26.dxf"), { ms: 2000, mb: 128 });
  assert.equal(viele.kurven.length, 200_000);
});

await test("DXF: ein Block einmal tief (bei Tiefe 8 abgeschnitten), einmal flach erreicht – gemerkt je Tiefe; Einfügungen ab Tiefe 8 zählen vorab nicht", async () => {
  const f = faecherBloecke(["0", "LINE", "10", "0", "20", "0", "11", "1", "21", "0", "0", "LINE", "10", "0", "20", "1", "11", "1", "21", "1", "0", "LINE", "10", "0", "20", "2", "11", "1", "21", "2"], [10, 10, 10, 10], "F");
  const gross = { ...f.bloecke, BIG: einfuegen(f.oben, 10) }; // 300 000 Linien
  const kette: Record<string, string[]> = {};
  for (let k = 1; k <= 7; k++) kette[`C${k}`] = einfuegen(k < 7 ? `C${k + 1}` : "BIG", 1);
  await lehntAb("tief, dann flach", () => dxfLesen(dxfAus({ ...gross, ...kette }, [...einfuegen("C1", 1), ...einfuegen("BIG", 1)]), "tiefflach.dxf"), /300\.000 Kurven mit 600\.000 Punkten/);
  // Dieselbe Kette ohne die flache Einfügung: BIG liegt bei Tiefe 8, zeichnet nichts und zählt nichts
  const r = await gelingt("nur tief", () => dxfLesen(dxfAus({ ...gross, ...kette }, [...LINIE, ...einfuegen("C1", 1)]), "tief.dxf"));
  assert.equal(r.kurven.length, 1);
  assert.match(r.warnungen.join(" "), /INSERT \(zu tief verschachtelt\)/);
});

await test("DXF: Grenzen von beiden Seiten – 200 000 Kurven gehen, 200 001 nicht; 10 001 000 Punkte nicht", async () => {
  const genau = faecherBloecke(LINIE, [10, 10, 10, 10, 20]);
  assert.equal((await gelingt("200 000 Linien", () => dxfLesen(dxfAus(genau.bloecke, einfuegen(genau.oben, 1)), "genau.dxf"), { ms: 2000, mb: 128 })).kurven.length, 200_000);
  await lehntAb("200 001 Linien", () => dxfLesen(dxfAus(genau.bloecke, [...LINIE, ...einfuegen(genau.oben, 1)]), "mehr.dxf"), /200\.001 Kurven/);
  const p = faecherBloecke(["0", "LWPOLYLINE", "90", "1000", "70", "0", ...Array.from({ length: 1000 }, (_, i) => ["10", String(i), "20", String(i % 2)]).flat()], [73]);
  await lehntAb("10 001 000 Punkte", () => dxfLesen(dxfAus(p.bloecke, einfuegen(p.oben, 137)), "punkte.dxf"), /10\.001 Kurven mit 10\.001\.000 Punkten/);
  // Splines vom Grad 1 zählen ihre Kontrollpunkte (gezeichnet als Polylinie durch sie)
  const s = faecherBloecke(splineDxf(1, 1000), [73]);
  await lehntAb("Grad-1-Splines", () => dxfLesen(dxfAus(s.bloecke, einfuegen(s.oben, 137)), "grad1.dxf"), /10\.001 Kurven mit 10\.001\.000 Punkten/);
  // Einträge: genau 2 000 000 gehen (2 000 Einfügungen eines Blocks aus 999 Einträgen), einer mehr nicht
  const text = ["0", "TEXT", "10", "0", "20", "0", "40", "1", "1", "x"];
  const block = { T: [...LINIE, ...Array.from({ length: 998 }, () => text).flat()] };
  const zweiMio = await gelingt("2 000 000 Einträge", () => dxfLesen(dxfAus(block, einfuegen("T", 2000)), "genau.dxf"), { ms: 2000, mb: 128 });
  assert.equal(zweiMio.kurven.length, 2000);
  await lehntAb("2 000 001 Einträge", () => dxfLesen(dxfAus(block, [...text, ...einfuegen("T", 2000)]), "mehr.dxf"), /Die Zeichnung hätte 2\.000\.001 Einträge/);
});

await test("DXF: Fächer 20^5 (3,2 Mio. Kurven) – gemerkt, also in Millisekunden abgelehnt", () => {
  const d = faecherDxf(20, 5);
  return lehntAb("DXF 20^5", () => dxfLesen(d, "faecher.dxf"), /3\.200\.000 Kurven/);
});

await test("DXF: jeder Eintrag wird einmal gelesen, nicht je Einfügung – eine Linie mit 20 000 Gruppencodes 50 000-mal, ein Spline vom Grad 25 8 000-mal eingefügt", async () => {
  // Eine Einfügung kostet sonst so viel, wie ihr Eintrag lang ist (jeder Wert gesucht, jeder Spline neu ausgewertet) –
  // gezählt werden vorab aber nur Kurven, Punkte und Einträge
  const ballast = Array.from({ length: 20_000 }, (_, i) => ["999", `Kommentar ${i}`]).flat();
  const linie = faecherBloecke(["0", "LINE", ...ballast, "10", "0", "20", "0", "11", "1", "21", "0"], [50, 1000]);
  const r = await gelingt("Linie mit Ballast", () => dxfLesen(dxfAus(linie.bloecke, einfuegen(linie.oben, 1)), "ballast.dxf"), { ms: 1000 });
  assert.equal(r.kurven.length, 50_000);
  const spline = faecherBloecke(splineDxf(25, 26), [80, 100]);
  const s = await gelingt("Spline Grad 25", () => dxfLesen(dxfAus(spline.bloecke, einfuegen(spline.oben, 1)), "splines.dxf"), { ms: 1000 });
  assert.equal(s.kurven.length, 8000);
  assert.ok(s.kurven.every((k) => k.art === "spline" && k.punkte.length === 209));
  assert.match(s.warnungen.join(" "), /8000 Splines ohne Fit-Punkte/);
});

await test("DXF: große Einträge linear gelesen – Polylinie mit 50 000 Punkten, Splines mit 20 000 Kontroll- bzw. Fit-Punkten", async () => {
  const poly = ["0", "LWPOLYLINE", "90", "50000", "70", "0", ...Array.from({ length: 50_000 }, (_, i) => ["10", String(i), "20", String(i % 7)]).flat()];
  const [p] = (await gelingt("Polylinie", () => dxfLesen(dxfAus({}, poly), "poly.dxf"))).kurven;
  assert.ok(p.art === "polylinie" && p.punkte.length === 50_000 && p.punkte[49_999][0] === 49_999 && p.punkte[49_999][1] === 49_999 % 7, "Polylinie");
  const [s] = (await gelingt("Spline, Kontrollpunkte", () => dxfLesen(dxfAus({}, splineDxf(3, 20_000)), "spline.dxf"))).kurven;
  assert.ok(s.art === "spline" && s.punkte.length === 2001 && s.punkte[2000][0] === 19_999, "Spline");
  const fit = ["0", "SPLINE", "70", "0", ...Array.from({ length: 20_000 }, (_, i) => ["11", String(i), "21", String(i % 5)]).flat()];
  const [f] = (await gelingt("Spline, Fit-Punkte", () => dxfLesen(dxfAus({}, fit), "fit.dxf"))).kurven;
  assert.ok(f.art === "spline" && f.punkte.length === 20_000 && f.punkte[19_999][1] === 19_999 % 5, "Fit-Punkte");
});

// ── FBX ───────────────────────────────────────────────────────────────────────────────────────────────────────────
await test("FBX: ein gepacktes Feld gibt 10 Zahlen an und liefert 128 MB – abgelehnt, bevor der Lader es entpackt", async () => {
  const bombe = fbxBinaer([{ laenge: 10, daten: zlibNullen(128 * MB) }]);
  await lehntAb("FBX-Bombe", () => fbxLesen(bombe, "bombe.fbx"), /„bombe\.fbx“ ist beschädigt oder absichtlich so gebaut.*größer als angegeben/);
  // Angaben über das, was eine Datei dieser Größe ergeben darf (200 Mio. Zahlen à 8 Byte): abgelehnt, ohne zu entpacken
  const gross = fbxBinaer([{ laenge: 200_000_000, daten: zlibAus(new Uint8Array(80)) }]);
  await lehntAb("FBX-Angabe", () => fbxLesen(gross, "gross.fbx"), /„gross\.fbx“ ist zu groß: Ihre gepackten Felder ergäben mehr als 64 MB – so viel liest Formwerk aus einer Datei dieser Größe nicht/);
  // Ein echtes gepacktes Feld (10 Zahlen) geht durch: die Prüfung findet es und kommt bis zum Fuß
  assert.deepEqual(drei.fbxVorpruefen(fbxBinaer([{ laenge: 10, daten: zlibAus(zahlenBytes(10, "d")) }]), "echt.fbx"), { felder: 1, durch: true });
});

await test("FBX ab Version 7500 (64-Bit-Knotenköpfe), in 6400 und 6500: Bomben abgelehnt, echte Felder gehen", async () => {
  for (const version of [6400, 6500, 7500, 7700]) {
    const bombe = fbxBinaer([{ laenge: 10, daten: zlibNullen(128 * MB) }], version);
    await lehntAb(`FBX ${version}`, () => drei.fbxVorpruefen(bombe, "neu.fbx"), /größer als angegeben/);
    assert.deepEqual(drei.fbxVorpruefen(fbxBinaer([{ laenge: 10, daten: zlibAus(zahlenBytes(10, "d")) }], version), "neu.fbx"), { felder: 1, durch: true }, String(version));
  }
});

await test("FBX: Summe über Felder, Feldarten f, i, l und b, Kodierung 2, Grenzen von beiden Seiten (das 50-Fache der Datei, mindestens 64 MB, höchstens 1 GB)", async () => {
  // Zwei Felder je 40 MB angegeben (eine kleine Datei darf 64 MB ergeben): erst zusammen zu viel
  const feld40 = { laenge: 5_000_000, daten: zlibAus(new Uint8Array(8)) };
  assert.deepEqual(drei.fbxVorpruefen(fbxBinaer([feld40]), "eins.fbx"), { felder: 1, durch: true });
  await lehntAb("zwei Felder", () => drei.fbxVorpruefen(fbxBinaer([feld40, feld40]), "zwei.fbx"), /mehr als 64 MB – so viel liest Formwerk aus einer Datei dieser Größe nicht/);
  // Echte Felder jeder Art gehen (Bytes je Zahl: f, i 4, l 8, b 1); je eine Bombe wird abgelehnt
  for (const typ of ["f", "i", "l"] as const) {
    assert.deepEqual(drei.fbxVorpruefen(fbxBinaer([{ typ, laenge: 10, daten: zlibAus(zahlenBytes(10, typ)) }]), "art.fbx"), { felder: 1, durch: true }, typ);
    await lehntAb(`Bombe ${typ}`, () => drei.fbxVorpruefen(fbxBinaer([{ typ, laenge: 10, daten: zlibNullen(16 * MB) }]), "art.fbx"), /größer als angegeben/);
  }
  assert.deepEqual(drei.fbxVorpruefen(fbxBinaer([{ typ: "b", laenge: 10, daten: zlibAus(new Uint8Array(10).fill(1)) }]), "b.fbx"), { felder: 1, durch: true });
  // Kodierung 2 ist für den Lader ebenso gepackt (alles außer 0)
  await lehntAb("Kodierung 2", () => drei.fbxVorpruefen(fbxBinaer([{ laenge: 10, kodierung: 2, daten: zlibNullen(16 * MB) }]), "k2.fbx"), /größer als angegeben/);
  // Art b (1 Byte je Wert), Feld aus 10 gepackten Nullen; die Angabe ändert die Dateigröße nicht. Mindestens 64 MB:
  // genau geht, ein Byte mehr nicht
  const b = (laenge: number, polster = 0) => fbxBinaer([...(polster ? [{ typ: "b", laenge: polster, kodierung: 0, daten: new Uint8Array(polster) }] : []), { typ: "b", laenge, daten: zlibAus(new Uint8Array(10)) }]);
  assert.deepEqual(drei.fbxVorpruefen(b(64 * MB), "s.fbx"), { felder: 1, durch: true });
  await lehntAb("64 MB + 1", () => drei.fbxVorpruefen(b(64 * MB + 1), "s.fbx"), /mehr als 64 MB – so viel liest Formwerk aus einer Datei dieser Größe nicht/);
  // Das 50-Fache einer Datei von gut 2 MB (ungepacktes Feld als Polster)
  const zweiMb = b(0, 2 * MB).length;
  assert.deepEqual(drei.fbxVorpruefen(b(50 * zweiMb, 2 * MB), "f.fbx"), { felder: 1, durch: true });
  await lehntAb("50-fach + 1", () => drei.fbxVorpruefen(b(50 * zweiMb + 1, 2 * MB), "f.fbx"), new RegExp(`mehr als ${Math.round((50 * zweiMb) / MB)} MB – so viel liest Formwerk aus einer Datei dieser Größe nicht`));
  // Höchstens 1 GB, auch in einer Datei über 21,5 MB (dort erlaubte das 50-Fache mehr): genau geht, ein Byte mehr nicht
  assert.deepEqual(drei.fbxVorpruefen(b(1024 * MB, 22 * MB), "gb.fbx"), { felder: 1, durch: true });
  const gbMehr = b(1024 * MB + 1, 22 * MB);
  await lehntAb("1 GB + 1", () => drei.fbxVorpruefen(gbMehr, "gb.fbx"), /mehr als 1 GB – so viel liest Formwerk aus einer Datei nicht/);
});

await test("FBX: jeder Abbruch der Prüfung ist eine Meldung – Feld über das Dateiende, kaputter Strom, unbekannte Art, abgeschnittener Knoten; ein kaputter zlib-Kopf wird nicht geprüft", async () => {
  // Gepacktes Feld über das Dateiende (der Lader kürzte still und entpackte 256 MB)
  const ueber = fbxBinaer([{ laenge: 10, daten: zlibNullen(256 * MB), angabe: 0xffffff00 }]);
  await lehntAb("über das Ende", () => fbxLesen(ueber, "ueber.fbx"), /„ueber\.fbx“ ist beschädigt: Ein gepacktes Feld reicht über das Dateiende hinaus/);
  const kaputt = fbxBinaer([{ laenge: 10, daten: verketten([Uint8Array.from([0x78, 0x9c, 0xff, 0xff, 0xff, 0xff]), new Uint8Array(8)]) }]);
  assert.throws(() => drei.fbxVorpruefen(kaputt, "kaputt.fbx"), /„kaputt\.fbx“ ist beschädigt: Ein gepacktes Feld lässt sich nicht entpacken/);
  assert.throws(() => drei.fbxVorpruefen(fbxBinaer([{ typ: "Z", laenge: 10, daten: new Uint8Array(400) }]), "art.fbx"), /unbekannte Art/);
  // Abgeschnitten mitten in einer Eigenschaft (lang genug, dass der Fuß nicht schon erreicht ist)
  const voll = fbxBinaer([{ laenge: 100, kodierung: 0, daten: zahlenBytes(100, "d") }, { typ: "S", laenge: 0, daten: new Uint8Array(0) }]);
  assert.throws(() => drei.fbxVorpruefen(voll.subarray(0, 27 + 14 + 13 + 800 + 3), "halb.fbx"), /endet mitten in einem Knoten/);
  // … und im Kopf eines Zahlenfelds, 11 der 12 Bytes da
  const zwei = fbxBinaer([{ laenge: 100, kodierung: 0, daten: zahlenBytes(100, "d") }, { laenge: 1, kodierung: 0, daten: zahlenBytes(1, "d") }]);
  assert.throws(() => drei.fbxVorpruefen(zwei.subarray(0, 27 + 14 + 13 + 800 + 1 + 11), "kopf.fbx"), /endet mitten in einem Knoten/);
  // Ein gepacktes Feld, das genau ein Byte über das Dateiende reicht
  const echt = zlibAus(zahlenBytes(10, "d"));
  const laenge = fbxBinaer([{ laenge: 10, daten: echt }]).length;
  await lehntAb("ein Byte über das Ende", () => drei.fbxVorpruefen(fbxBinaer([{ laenge: 10, daten: echt, angabe: laenge - (27 + 14 + 13) + 1 }]), "ende.fbx"), /reicht über das Dateiende hinaus/);
  // zlib-Kopf, den fflate ablehnt: der Lader entpackt nichts – die Prüfung lässt das Feld aus und geht weiter
  const schlecht = fbxBinaer([{ laenge: 10, daten: verketten([Uint8Array.from([0x00, 0x00]), new Uint8Array(400).fill(0xff)]) }]);
  assert.deepEqual(drei.fbxVorpruefen(schlecht, "kopf.fbx"), { felder: 1, durch: true });
  // … auch dann, wenn dahinter eine Bombe stünde: Fenster über 32 KB, falsche Prüfzahl, Wörterbuch verlangt
  for (const kopf of [[0x88, 0x1c], [0x78, 0x9d], [0x78, 0xbb]]) {
    const d = fbxBinaer([{ laenge: 10, daten: verketten([Uint8Array.from(kopf), dichterStrom(MB), new Uint8Array(4)]) }]);
    assert.deepEqual(drei.fbxVorpruefen(d, "kopf.fbx"), { felder: 1, durch: true }, kopf.join(" "));
  }
});

await test("FBX: das Ende wie der Lader – genau am Fuß (Länge mit und ohne 16er-Rest) ist Schluss, in einem offenen Knoten nie", async () => {
  // Wie BinaryParser.endOfContent: dahinter stehen mindestens 160 + 16 Byte Fuß; hier aus 0xFF, damit ein Weiterlesen auffiele
  const amEnde = (o: number, ende: number) => (ende % 16 === 0 ? ((o + 176) & ~0xf) >= ende : o + 176 >= ende);
  const ff = (n: number) => new Uint8Array(n).fill(0xff);
  const ohneRest = fbxDatei([{ name: "X", props: [] }], ff(176)); // 217 Byte
  const mitRest = fbxDatei([{ name: "X", props: [fbxText("ab")] }], ff(176)); // 224 Byte = 14 · 16
  assert.deepEqual([ohneRest.length % 16 !== 0, mitRest.length % 16], [true, 0]);
  assert.deepEqual(drei.fbxVorpruefen(ohneRest, "fuss.fbx"), { felder: 0, durch: true });
  assert.deepEqual(drei.fbxVorpruefen(mitRest, "fuss.fbx"), { felder: 0, durch: true });
  // Ein Kind, das schon in den letzten 176 Byte beginnt, liest der Lader trotzdem (er prüft das Ende nur zwischen Knoten
  // der obersten Ebene) – seine Bombe (100 000 Byte aus 8 angegebenen) auch die Prüfung
  const kind: FbxKnoten = { name: "Y", props: [verketten([strToU8("d"), fbxU32(1), fbxU32(1), fbxU32(6 + dichterStrom(100_000).length), Uint8Array.from([0x78, 0x9c]), dichterStrom(100_000), new Uint8Array(4)])] };
  const ohneFuss = fbxDatei([{ name: "X", props: [], kinder: [kind] }], new Uint8Array(0)).length;
  const fuss = Array.from({ length: 176 }, (_, f) => f).find((f) => !amEnde(27, ohneFuss + f) && amEnde(41, ohneFuss + f));
  assert.ok(fuss !== undefined, `kein passender Fuß bei ${ohneFuss} Byte`);
  await lehntAb("Bombe im letzten Kind", () => drei.fbxVorpruefen(fbxDatei([{ name: "X", props: [], kinder: [kind] }], new Uint8Array(fuss)), "kind.fbx"), /größer als angegeben/);
});

await test("FBX: was der Lader je Verbindung oder Schicht neu aufbaut, bekommt er nicht – 40 doppelte Formänderer, 40 UV-Schichten, Bild aus dem Netz, NURBS vom Grad 400", async () => {
  // Formänderer (BlendShape) mit einem Kanal und einer Form, die Verbindung zur Geometrie (100 000 Dreiecke) 40-mal: der
  // Lader baute je Verbindung die ganze Geometrie noch einmal auf (1,1 s, +288 MB aus 8 KB)
  const formaenderer = [
    { name: "Deformer", props: [fbxZahl("L", 300), fbxText("BS\0\x01Deformer"), fbxText("BlendShape")], kinder: [fbxEins("Version", fbxZahl("I", 100))] },
    { name: "Deformer", props: [fbxZahl("L", 400), fbxText("Kanal\0\x01SubDeformer"), fbxText("BlendShapeChannel")], kinder: [fbxEins("DeformPercent", fbxZahl("D", 0)), fbxEins("FullWeights", fbxFeld("d", [100]))] },
    { name: "Geometry", props: [fbxZahl("L", 500), fbxText("Form\0\x01Geometry"), fbxText("Shape")], kinder: [fbxEins("Vertices", fbxFeld("d", [0, 0, 1])), fbxEins("Indexes", fbxFeld("i", [0]))] },
  ];
  const doppelt = fbxNetz(100_000, { objekte: formaenderer, verbindungen: [...Array.from({ length: 40 }, () => fbxC(300, 100)), fbxC(400, 300), fbxC(500, 400)] });
  assert.ok(doppelt.length < 16 * 1024, `die Datei ist ${doppelt.length} Byte groß`);
  const r = await gelingt("40 doppelte Formänderer", () => fbxLesen(doppelt, "form.fbx"), { ms: 1500, mb: 32 });
  assert.equal(r.teile.length, 1);
  assert.equal(r.teile[0].positionen.length, 9 * 100_000);
  // 40 UV-Schichten (je eine Zahl für alle Ecken): der Lader ginge je Schicht alle Ecken durch und legte je Schicht ein Feld an
  const uv = (i: number): FbxKnoten => ({ name: "LayerElementUV", props: [fbxZahl("I", i)], kinder: [fbxEins("MappingInformationType", fbxText("AllSame")), fbxEins("ReferenceInformationType", fbxText("Direct")), fbxEins("UV", fbxFeld("d", [0, 0]))] });
  const schichten = fbxNetz(100_000, { geometrie: Array.from({ length: 40 }, (_, i) => uv(i)) });
  assert.equal((await gelingt("40 UV-Schichten", () => fbxLesen(schichten, "uv.fbx"), { ms: 1500, mb: 32 })).teile.length, 1);
  // Material mit Textur, das Bild aus dem Netz (der Lader lüde es nach)
  const bild = fbxNetz(1, {
    objekte: [
      { name: "Material", props: [fbxZahl("L", 600), fbxText("Mat\0\x01Material"), fbxText("")], kinder: [] },
      { name: "Texture", props: [fbxZahl("L", 700), fbxText("Tex\0\x01Texture"), fbxText("")], kinder: [fbxEins("FileName", fbxText("http://example.invalid/x.png"))] },
      { name: "Video", props: [fbxZahl("L", 800), fbxText("Bild\0\x01Video"), fbxText("Clip")], kinder: [fbxEins("RelativeFilename", fbxText("http://example.invalid/x.png"))] },
    ],
    verbindungen: [fbxC(600, 200), fbxC(700, 600, "OP"), fbxC(800, 700)],
  });
  assert.equal((await gelingt("Bild aus dem Netz", () => fbxLesen(bild, "bild.fbx"))).teile.length, 1);
  // NURBS-Kurve vom Grad 400 (401 Kontrollpunkte): der Lader rechnete 12 Punkte je Kontrollpunkt mit je Grad² Schritten;
  // Formwerk liest keine Kurven – sie bleibt eine leere Linie und wird gemeldet wie bisher
  const grad = 400, ctrl = 401;
  const kurve = fbxNetz(1, {
    objekte: [
      { name: "Geometry", props: [fbxZahl("L", 900), fbxText("Kurve\0\x01Geometry"), fbxText("NurbsCurve")], kinder: [fbxEins("Order", fbxZahl("I", grad + 1)), fbxEins("Form", fbxText("Open")), fbxEins("Points", fbxFeld("d", Array.from({ length: 4 * ctrl }, (_, i) => (i % 4 === 3 ? 1 : i)))), fbxEins("KnotVector", fbxFeld("d", Array.from({ length: ctrl + grad + 1 }, (_, i) => Math.min(Math.max(i - grad, 0), ctrl - grad))))] },
      { name: "Model", props: [fbxZahl("L", 910), fbxText("Kurve\0\x01Model"), fbxText("NurbsCurve")], kinder: [fbxEins("Version", fbxZahl("I", 232))] },
    ],
    verbindungen: [fbxC(910, 0), fbxC(900, 910)],
  });
  const k = await gelingt("NURBS Grad 400", () => fbxLesen(kurve, "kurve.fbx"));
  assert.equal(k.teile.length, 1);
  assert.deepEqual(k.warnungen, ["1 Linien/Punkt-Objekte übersprungen"]);
  // Was der Lader bekommt: dieselbe Datei, Byte für Byte, nur die Namen dieser Teile unkenntlich (gleich lang)
  const sauber = drei.fbxBereinigt(bild, "bild.fbx");
  assert.equal(sauber.length, bild.length);
  const text = new TextDecoder("latin1").decode(sauber);
  for (const name of ["Material", "Texture", "Video"]) assert.ok(!text.includes(String.fromCharCode(name.length) + name), name);
  assert.ok(new TextDecoder("latin1").decode(drei.fbxBereinigt(kurve, "kurve.fbx")).includes("NurbsCurve"), "das Modell bleibt eine Kurve");
});

await test("FBX: Vielecke – ein entartetes aus 8 000 Ecken abgelehnt, bevor der Lader es zerlegt (vorher 2 s); 1 000 Deckel aus 64 Ecken gehen", async () => {
  // Ein Vieleck, dessen Ecken reihum auf drei Punkten liegen: der Erdschnitt rechnet quadratisch
  const vieleck = (ecken: number, anzahl: number, ring: number) => {
    const idx = new Int32Array(ecken * anzahl);
    for (let i = 0; i < idx.length; i++) idx[i] = (i % ecken) % ring;
    for (let i = ecken - 1; i < idx.length; i += ecken) idx[i] = -idx[i] - 1;
    const punkte = Array.from({ length: ring }, (_, i) => [10 * Math.cos((2 * Math.PI * i) / ring), 10 * Math.sin((2 * Math.PI * i) / ring), 0]).flat();
    return fbxDatei([
      { name: "Objects", props: [], kinder: [{ name: "Geometry", props: [fbxZahl("L", 100), fbxText("V\0\x01Geometry"), fbxText("Mesh")], kinder: [fbxEins("Vertices", fbxFeld("d", punkte)), fbxEins("PolygonVertexIndex", fbxFeld("i", idx, true))] }, { name: "Model", props: [fbxZahl("L", 200), fbxText("V\0\x01Model"), fbxText("Mesh")], kinder: [] }] },
      { name: "Connections", props: [], kinder: [fbxC(200, 0), fbxC(100, 200)] },
    ]);
  };
  await lehntAb("8 000 Ecken", () => fbxLesen(vieleck(8000, 1, 3), "vieleck.fbx"), /„vieleck\.fbx“ ist zu groß: Ihre Vielecke haben zusammen zu viele Ecken \(das größte bisher 8\.000\)/);
  // Dasselbe Feld ungepackt
  const idx = Int32Array.from({ length: 8000 }, (_, i) => (i === 7999 ? -1 - (i % 3) : i % 3));
  const ungepackt = fbxDatei([
    { name: "Objects", props: [], kinder: [{ name: "Geometry", props: [fbxZahl("L", 100), fbxText("V\0\x01Geometry"), fbxText("Mesh")], kinder: [fbxEins("Vertices", fbxFeld("d", [0, 0, 0, 10, 0, 0, 0, 10, 0])), fbxEins("PolygonVertexIndex", fbxFeld("i", idx))] }, { name: "Model", props: [fbxZahl("L", 200), fbxText("V\0\x01Model"), fbxText("Mesh")], kinder: [] }] },
    { name: "Connections", props: [], kinder: [fbxC(200, 0), fbxC(100, 200)] },
  ]);
  await lehntAb("8 000 Ecken, ungepackt", () => fbxLesen(ungepackt, "vieleck.fbx"), /Ihre Vielecke haben zusammen zu viele Ecken \(das größte bisher 8\.000\)/);
  const deckel = await gelingt("1 000 Deckel", () => fbxLesen(vieleck(64, 1000, 64), "deckel.fbx"), { ms: 2000, mb: 64 });
  assert.equal(deckel.teile[0].positionen.length, 9 * 62 * 1000);
  // Als Text ebenso (der Würfel der Import-Tests mit diesem Vieleck statt seiner Vierecke)
  const wuerfel = readFileSync(new URL("./daten/import/wuerfel.fbx", import.meta.url), "utf8");
  const ecken = Array.from({ length: 8000 }, (_, i) => (i === 7999 ? -1 - (i % 3) : i % 3)).join(",");
  const text = wuerfel.replace(/PolygonVertexIndex: \*24 \{\n\t+a: [^\n]*/, `PolygonVertexIndex: *8000 {\n\t\t\ta: ${ecken}`);
  assert.ok(text.includes(ecken), "Vieleck eingesetzt");
  await lehntAb("8 000 Ecken als Text", () => fbxLesen(strToU8(text), "vieleck.fbx"), /Ihre Vielecke haben zusammen zu viele Ecken \(das größte bisher 8\.000\)/);
});

await test("ASCII-FBX: dieselben Teile unkenntlich – 60 doppelte Formänderer als Text", async () => {
  const dreiecke = 50_000;
  const zeilen = [
    "; FBX 7.3.0 project file", "FBXHeaderExtension:  {", "\tFBXVersion: 7300", "}", "Objects:  {",
    '\tGeometry: 100, "Geometry::Netz", "Mesh" {', "\t\tVertices: *9 {", "\t\t\ta: 0,0,0,10,0,0,0,10,0", "\t\t}",
    `\t\tPolygonVertexIndex: *${3 * dreiecke} {`, `\t\t\ta: ${Array<string>(dreiecke).fill("0,1,-3").join(",")}`, "\t\t}", "\t}",
    '\tModel: 200, "Model::Teil", "Mesh" {', "\t\tVersion: 232", "\t}",
    '\tDeformer: 300, "Deformer::BS", "BlendShape" {', "\t\tVersion: 100", "\t}",
    '\tDeformer: 400, "SubDeformer::Kanal", "BlendShapeChannel" {', "\t\tDeformPercent: 0", "\t\tFullWeights: *1 {", "\t\t\ta: 100", "\t\t}", "\t}",
    '\tGeometry: 500, "Geometry::Form", "Shape" {', "\t\tVertices: *3 {", "\t\t\ta: 0,0,1", "\t\t}", "\t\tIndexes: *1 {", "\t\t\ta: 0", "\t\t}", "\t}",
    "}", "Connections:  {", '\tC: "OO",200,0', '\tC: "OO",100,200', ...Array<string>(60).fill('\tC: "OO",300,100'), '\tC: "OO",400,300', '\tC: "OO",500,400', "}",
  ];
  const d = strToU8(zeilen.join("\n"));
  const r = await gelingt("ASCII, 60 doppelte Formänderer", () => fbxLesen(d, "form.fbx"), { ms: 1500, mb: 32 });
  assert.equal(r.teile[0].positionen.length, 9 * dreiecke);
  const sauber = new TextDecoder().decode(drei.fbxBereinigt(d, "form.fbx"));
  assert.equal(sauber.length, zeilen.join("\n").length);
  assert.ok(!/^\tDeformer:/m.test(sauber) && /^\tGeometry: 500/m.test(sauber), "Formänderer unkenntlich, Geometrie bleibt");
});

// Binär-FBX: ein Netz aus dem Feld `feld` unter dem Namen `feldName` (statt PolygonVertexIndex), drei Punkte; dazu ein
// Vieleck aus 8 000 Ecken reihum auf diesen Punkten (das letzte −1 − i, wie FBX ein Vieleck beendet)
const vieleckFbx = (feldName: string, feld: Uint8Array) =>
  fbxDatei([
    { name: "Objects", props: [], kinder: [{ name: "Geometry", props: [fbxZahl("L", 100), fbxText("V\0\x01Geometry"), fbxText("Mesh")], kinder: [fbxEins("Vertices", fbxFeld("d", [0, 0, 0, 10, 0, 0, 0, 10, 0])), fbxEins(feldName, feld)] }, { name: "Model", props: [fbxZahl("L", 200), fbxText("V\0\x01Model"), fbxText("Mesh")], kinder: [] }] },
    { name: "Connections", props: [], kinder: [fbxC(200, 0), fbxC(100, 200)] },
  ]);
const ECKEN_8000 = Array.from({ length: 8000 }, (_, i) => (i === 7999 ? -1 - (i % 3) : i % 3));
const ZU_VIELE_ECKEN = /Ihre Vielecke haben zusammen zu viele Ecken \(das größte bisher 8\.000\)/;
// NURBS-Kurve vom Grad `grad` (grad + 1 Kontrollpunkte) als Geometrie `geoName` mit der Art `art` (Bytes), dazu ein Dreieck
const nurbsFbx = (geoName: string, art: Uint8Array, grad: number) => {
  const ctrl = grad + 1;
  return fbxNetz(1, {
    objekte: [
      { name: geoName, props: [fbxZahl("L", 900), fbxText("Kurve\0\x01Geometry"), fbxTextBytes(art)], kinder: [fbxEins("Order", fbxZahl("I", grad + 1)), fbxEins("Form", fbxText("Open")), fbxEins("Points", fbxFeld("d", Array.from({ length: 4 * ctrl }, (_, i) => (i % 4 === 3 ? 1 : i)))), fbxEins("KnotVector", fbxFeld("d", Array.from({ length: ctrl + grad + 1 }, (_, i) => Math.min(Math.max(i - grad, 0), ctrl - grad))))] },
      { name: "Model", props: [fbxZahl("L", 910), fbxText("Kurve\0\x01Model"), fbxText("NurbsCurve")], kinder: [fbxEins("Version", fbxZahl("I", 232))] },
    ],
    verbindungen: [fbxC(910, 0), fbxC(900, 910)],
  });
};
const WUERFEL_FBX = readFileSync(new URL("./daten/import/wuerfel.fbx", import.meta.url), "utf8");

await test("FBX: Namen wie der Lader – mit Nullbyte („Deformer\\0x“) oder BOM davor sind Formänderer, UV-Schichten, Bild, Vielecke und NURBS dieselben wie ohne", async () => {
  // Der Lader liest einen Namen bis zum ersten Nullbyte und als UTF-8 (ein BOM am Anfang fällt weg): beide Schreibweisen
  // sind für ihn „Deformer“ usw. Die Prüfung erkannte sie nicht: 40 doppelte Formänderer kosteten wieder 1,1 s und
  // +297 MB, das Bild wurde angefordert, 8 000 Ecken 2,4 s, NURBS vom Grad 800 3,7 s
  const varianten: [string, (s: string) => string, (s: string) => Uint8Array][] = [
    ["Nullbyte", (s) => `${s}\0x`, (s) => verketten([strToU8(s), Uint8Array.from([0]), strToU8("x")])],
    ["BOM", (s) => `﻿${s}`, (s) => verketten([Uint8Array.from([0xef, 0xbb, 0xbf]), strToU8(s)])],
  ];
  for (const [art, n, bytes] of varianten) {
    const formaenderer = [
      { name: n("Deformer"), props: [fbxZahl("L", 300), fbxText("BS\0\x01Deformer"), fbxText("BlendShape")], kinder: [fbxEins("Version", fbxZahl("I", 100))] },
      { name: n("Deformer"), props: [fbxZahl("L", 400), fbxText("Kanal\0\x01SubDeformer"), fbxText("BlendShapeChannel")], kinder: [fbxEins("DeformPercent", fbxZahl("D", 0)), fbxEins("FullWeights", fbxFeld("d", [100]))] },
      { name: "Geometry", props: [fbxZahl("L", 500), fbxText("Form\0\x01Geometry"), fbxText("Shape")], kinder: [fbxEins("Vertices", fbxFeld("d", [0, 0, 1])), fbxEins("Indexes", fbxFeld("i", [0]))] },
    ];
    const doppelt = fbxNetz(100_000, { objekte: formaenderer, verbindungen: [...Array.from({ length: 40 }, () => fbxC(300, 100)), fbxC(400, 300), fbxC(500, 400)] });
    const r = await gelingt(`${art}: 40 doppelte Formänderer`, () => fbxLesen(doppelt, "form.fbx"), { ms: 1500, mb: 32 });
    assert.equal(r.teile[0].positionen.length, 9 * 100_000, art);
    const uv = (i: number): FbxKnoten => ({ name: n("LayerElementUV"), props: [fbxZahl("I", i)], kinder: [fbxEins("MappingInformationType", fbxText("AllSame")), fbxEins("ReferenceInformationType", fbxText("Direct")), fbxEins("UV", fbxFeld("d", [0, 0]))] });
    const schichten = fbxNetz(100_000, { geometrie: Array.from({ length: 40 }, (_, i) => uv(i)) });
    assert.equal((await gelingt(`${art}: 40 UV-Schichten`, () => fbxLesen(schichten, "uv.fbx"), { ms: 1500, mb: 32 })).teile.length, 1);
    // Bild aus dem Netz: Material, Textur und Video unkenntlich – alle Bytes des Namens
    const bild = fbxNetz(1, {
      objekte: [
        { name: n("Material"), props: [fbxZahl("L", 600), fbxText("Mat\0\x01Material"), fbxText("")], kinder: [] },
        { name: n("Texture"), props: [fbxZahl("L", 700), fbxText("Tex\0\x01Texture"), fbxText("")], kinder: [fbxEins("FileName", fbxText("http://example.invalid/x.png"))] },
        { name: n("Video"), props: [fbxZahl("L", 800), fbxText("Bild\0\x01Video"), fbxText("Clip")], kinder: [fbxEins("RelativeFilename", fbxText("http://example.invalid/x.png"))] },
      ],
      verbindungen: [fbxC(600, 200), fbxC(700, 600, "OP"), fbxC(800, 700)],
    });
    const sauber = Buffer.from(drei.fbxBereinigt(bild, "bild.fbx"));
    assert.equal(sauber.length, bild.length);
    for (const name of ["Material", "Texture", "Video"]) assert.ok(!sauber.includes(Buffer.from(bytes(name))), `${art}: ${name} unkenntlich`);
    assert.equal((await gelingt(`${art}: Bild`, () => fbxLesen(bild, "bild.fbx"))).teile.length, 1);
    // Ein Vieleck aus 8 000 Ecken im Feld „PolygonVertexIndex“ mit Nullbyte bzw. BOM
    await lehntAb(`${art}: 8 000 Ecken`, () => fbxLesen(vieleckFbx(n("PolygonVertexIndex"), fbxFeld("i", ECKEN_8000, true)), "vieleck.fbx"), ZU_VIELE_ECKEN);
    // NURBS vom Grad 600: die Art mit Nullbyte bzw. BOM, ebenso der Knoten „Geometry“ – sie bleibt eine leere Linie
    for (const [was, d] of [["Art", nurbsFbx("Geometry", bytes("NurbsCurve"), 600)], ["Knoten", nurbsFbx(n("Geometry"), strToU8("NurbsCurve"), 600)]] as const) {
      const k = await gelingt(`${art}: NURBS-${was}`, () => fbxLesen(d, "kurve.fbx"));
      assert.equal(k.teile.length, 1);
      assert.deepEqual(k.warnungen, ["1 Linien/Punkt-Objekte übersprungen"], `${art}: NURBS-${was}`);
    }
  }
});

await test("FBX: Vielecke in jeder Zahlenart (Int64, Double, Float – gepackt und ungepackt) und als Text mit „-0“, „-“, „--1“, „-x“, „-1e-400“ – 8 000 Ecken abgelehnt, bevor der Lader sie zerlegt", async () => {
  // Der Lader nimmt PolygonVertexIndex in jeder Zahlenart und beendet ein Vieleck genau bei einem Wert < 0. Gezählt wurde
  // nur Int32: 8 000 Ecken als Int64 brauchten 2 s, 16 000 schon 7,7 s – aus 1 KB
  for (const typ of ["l", "d", "f"] as const) {
    for (const packen of [true, false]) await lehntAb(`${typ}, ${packen ? "gepackt" : "ungepackt"}`, () => fbxLesen(vieleckFbx("PolygonVertexIndex", fbxFeld(typ, ECKEN_8000, packen)), "vieleck.fbx"), ZU_VIELE_ECKEN);
  }
  // Als Text: jede vierte Ecke ein Wert, der mit „-“ beginnt, aber nicht < 0 ist (parseFloat: −0 oder NaN) – für den Lader
  // kein Ende, also ein Vieleck aus 8 000 Ecken. Die Zählung nahm jedes „-“ als Ende und sah Vierecke
  for (const fueller of ["-0", "-", "--1", "-x", "-1e-400"]) {
    const ecken = ECKEN_8000.map((e, i) => (i % 4 === 3 && i < 7999 ? fueller : String(e))).join(",");
    const text = WUERFEL_FBX.replace(/PolygonVertexIndex: \*24 \{\n\t+a: [^\n]*/, `PolygonVertexIndex: *8000 {\n\t\t\ta: ${ecken}`);
    assert.ok(text.includes(ecken), "Vieleck eingesetzt");
    await lehntAb(`Text „${fueller}“`, () => fbxLesen(strToU8(text), "vieleck.fbx"), ZU_VIELE_ECKEN);
  }
  // Gegenstück: Werte < 0 in Double (−0,5 statt −1) schließen Vielecke wie ganze Zahlen – 2 000 Dreiecke gehen
  const dreiecke = Array.from({ length: 6000 }, (_, i) => (i % 3 === 2 ? -0.5 - 2 : i % 3));
  const r = await gelingt("Double-Dreiecke", () => fbxLesen(vieleckFbx("PolygonVertexIndex", fbxFeld("d", dreiecke, true)), "dreiecke.fbx"));
  assert.equal((r.teile[0].indizes?.length ?? r.teile[0].positionen.length / 3) / 3, 2000);
});

await test("ASCII-FBX: Fortsetzungszeilen – hinter einem abgeschlossenen Zahlenfeld (10 000 Zahlen, 4 000 Zeilen) abgelehnt; umbrochen wie vom FBX-SDK (hinter „,“) liest es sich wie in einer Zeile", async () => {
  // Der Lader hängt jede Fortsetzungszeile an das Feld „a“. Ist es schon eine Liste, macht er erst wieder Text aus allen
  // Zahlen, dann wieder eine Liste – je Zeile das ganze Feld: 4 000 Zeilen 1 s, eine Datei von 400 KB Minuten
  const punkte = WUERFEL_FBX.match(/Vertices: \*24 \{\n\t+a: ([^\n]*)/)![1].split(",");
  const zahlen = Array.from({ length: 10_000 }, (_, i) => punkte[i] ?? "0");
  const lang = WUERFEL_FBX.replace(/Vertices: \*24 \{\n\t+a: [^\n]*/, `Vertices: *10000 {\n\t\t\ta: ${zahlen.join(",")}${"\nx".repeat(4000)}`);
  await lehntAb("4 000 Zeilen hinter dem Feld", () => fbxLesen(strToU8(lang), "fortsetzung.fbx"), /„fortsetzung\.fbx“ ist beschädigt: Eine Zeile setzt ein schon abgeschlossenes Zahlenfeld fort/);
  // Wie das SDK: lange Felder hinter „,“ umbrochen, die Fortsetzung ohne Einrückung – derselbe Würfel
  const umbrechen = (feld: string) => feld.split(",").map((z, i, alle) => (i < alle.length - 1 ? `${z},` : z)).reduce((zeilen, z, i) => (i % 5 ? `${zeilen}${z}` : `${zeilen}\n${z}`), "").slice(1);
  const umbrochen = WUERFEL_FBX.replace(/(Vertices|PolygonVertexIndex): \*24 \{\n(\t+)a: ([^\n]*)/g, (_, name: string, tabs: string, feld: string) => `${name}: *24 {\n${tabs}a: ${umbrechen(feld)}`);
  assert.ok(umbrochen.split("\n").filter((z) => /^[0-9-]/.test(z)).length >= 8, "umbrochen");
  const einzeilig = await fbxLesen(strToU8(WUERFEL_FBX), "wuerfel.fbx");
  const mehrzeilig = await fbxLesen(strToU8(umbrochen), "wuerfel.fbx");
  assert.deepEqual([...mehrzeilig.teile[0].positionen], [...einzeilig.teile[0].positionen]);
  assert.deepEqual([...(mehrzeilig.teile[0].indizes ?? [])], [...(einzeilig.teile[0].indizes ?? [])]);
  // Über umbrochene Zeilen hinweg zählen die Vielecke: 8 000 Ecken in Zeilen zu 50
  const ecken = ECKEN_8000.map(String).reduce((zeilen, z, i) => (i % 50 ? `${zeilen},${z}` : i ? `${zeilen},\n${z}` : z), "");
  const vieleck = WUERFEL_FBX.replace(/PolygonVertexIndex: \*24 \{\n\t+a: [^\n]*/, `PolygonVertexIndex: *8000 {\n\t\t\ta: ${ecken}`);
  await lehntAb("8 000 Ecken, umbrochen", () => fbxLesen(strToU8(vieleck), "vieleck.fbx"), ZU_VIELE_ECKEN);
});

await test("FBX: Vierecke zählen nicht als Vielecke – 3,2 Mio. Vierecke gehen durch die Prüfung (gezählt wären es 51 Mio. Ecken²)", () => {
  // Echte Netze bestehen oft ganz aus Vierecken; der Lader zerlegt sie ohne Erdschnitt. An der Dreiecksgrenze (25 Mio.)
  // liegen 12,5 Mio. Vierecke – zählten sie mit 16, schlüge die Prüfung schon bei 3,1 Mio. an
  const idx = new Int32Array(4 * 3_200_000);
  for (let i = 0; i < idx.length; i += 4) idx.set([0, 1, 2, -4], i);
  assert.deepEqual(drei.fbxVorpruefen(vieleckFbx("PolygonVertexIndex", fbxFeld("i", idx, true)), "vierecke.fbx"), { felder: 1, durch: true });
});

await test("FBX: höchstens 100 000 Modelle (wie Knoten im glTF), binär und als Text – eines mehr abgelehnt, bevor der Lader je Modell ein Objekt anlegt", () => {
  const binaer = (n: number) => fbxDatei([{ name: "Objects", props: [], kinder: Array.from({ length: n }, (_, i) => ({ name: "Model", props: [fbxZahl("L", i + 1), fbxText("M\0\x01Model"), fbxText("Null")] })) }]);
  assert.deepEqual(drei.fbxVorpruefen(binaer(NETZ_TEILE_MAX), "modelle.fbx"), { felder: 0, durch: true });
  assert.throws(() => drei.fbxVorpruefen(binaer(NETZ_TEILE_MAX + 1), "modelle.fbx"), /„modelle\.fbx“ ist zu groß: Sie enthält mehr als 100\.000 Modelle/);
  const text = (n: number) => strToU8(WUERFEL_FBX.replace("Objects:  {\n", `Objects:  {\n${'\tModel: 1, "Model::M", "Null" {\n\t}\n'.repeat(n)}`));
  drei.fbxBereinigt(text(NETZ_TEILE_MAX - 1), "modelle.fbx"); // dazu das Modell des Würfels
  assert.throws(() => drei.fbxBereinigt(text(NETZ_TEILE_MAX), "modelle.fbx"), /„modelle\.fbx“ ist zu groß: Sie enthält mehr als 100\.000 Modelle/);
  assert.equal(drei.FBX_MODELLE_MAX, NETZ_TEILE_MAX);
});

await test("FBX: ein Knoten „a“, „connections“ oder „PoseNode“ mit einer Zahl als Id (Text) und „connections“ (binär) – abgelehnt in Millisekunden; eine echte Bindepose geht", async () => {
  // Der Lader setzte den Knoten unter seiner Id in die Liste gleichen Namens: Id 50 Mio. – die Liste wird 50 Mio. lang,
  // forEach geht jede Stelle durch (1 s); Id 4 Mrd. aus einer Datei von 400 Byte: 85 s
  const id = 50_000_000;
  const LISTE = /„liste\.fbx“ ist beschädigt: Ein Knoten „(a|connections|PoseNode)“ steht, wo der Lader eine Liste führt/;
  const bindepose = (zweite: string) =>
    WUERFEL_FBX.replace(
      "\tModel: 200,",
      `\tPose: 300, "Pose::BIND_POSES", "BindPose" {\n\t\tType: "BindPose"\n\t\tNbPoseNodes: 1\n\t\tPoseNode:  {\n\t\t\tNode: 200\n\t\t\tMatrix: *16 {\n\t\t\t\ta: 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1\n\t\t\t}\n\t\t}\n${zweite}\t}\n\tModel: 200,`,
    );
  const faelle: [string, string][] = [
    ["a", WUERFEL_FBX.replace(/(PolygonVertexIndex: \*24 \{\n\t+a: [^\n]*\n)/, `$1\t\t\ta: ${id}, "x", "y" {\n\t\t\t}\n`)],
    ["connections", WUERFEL_FBX.replace('\tC: "OO",200,0\n', `\tC: "OO",200,0\n\tconnections: ${id}, "x", "y" {\n\t}\n`)],
    ["PoseNode", bindepose(`\t\tPoseNode: ${id} {\n\t\t\tNode: 200\n\t\t\tMatrix: *16 {\n\t\t\t\ta: 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1\n\t\t\t}\n\t\t}\n`)],
  ];
  for (const [was, text] of faelle) {
    assert.ok(text.includes(String(id)), `${was} eingesetzt`);
    await lehntAb(was, () => fbxLesen(strToU8(text), "liste.fbx"), LISTE);
  }
  const binaer = fbxNetz(1, { verbindungen: [{ name: "connections", props: [fbxZahl("L", id), fbxText("x")] }] });
  await lehntAb("binär", () => fbxLesen(binaer, "liste.fbx"), LISTE);
  // Eine Bindepose wie in echten Dateien (PoseNode ohne Id) liest sich wie bisher
  const echt = await gelingt("Bindepose", () => fbxLesen(strToU8(bindepose("")), "pose.fbx"));
  assert.deepEqual([...echt.teile[0].positionen], [...(await fbxLesen(strToU8(WUERFEL_FBX), "wuerfel.fbx")).teile[0].positionen]);
});

// ── glTF ──────────────────────────────────────────────────────────────────────────────────────────────────────────
await test("glTF: zweiter JSON-Block, Anzahl oder Verweis als Text, Objekt statt Liste, externe Verweise im GLB, Typ „constructor“ – abgelehnt, bevor der Lader anlegt", async () => {
  const zweiJson = glbBloecke([["JSON", strToU8(JSON.stringify({ asset: { version: "2.0" } }))], ["JSON", strToU8(JSON.stringify(instanzJson(5_000_000)))], ["BIN\0", DREIECK_BIN]]);
  await lehntAb("zwei JSON-Blöcke", () => gltfLesen(zweiJson, "zwei.glb"), /„zwei\.glb“ ist beschädigt: Sie enthält mehr als eine Beschreibung/, { mb: 16 });
  const FORM = /hat nicht die Form, die glTF verlangt/;
  await lehntAb("Anzahl als Text", () => gltfLesen(glbAus(instanzJson("5000000"), DREIECK_BIN), "text.glb"), FORM, { mb: 16 });
  await lehntAb("Punkte als Text", () => gltfLesen(glbAus(nullPunkteJson("30000000"), INDEX_BIN), "punkte.glb"), FORM, { mb: 16 });
  const mesh = { ...nullPunkteJson(3), nodes: [{ mesh: "0" }] };
  await lehntAb("Verweis als Text", () => gltfLesen(glbAus(mesh, INDEX_BIN), "verweis.glb"), FORM, { mb: 16 });
  const objekt = { ...nullPunkteJson(30_000_000), accessors: { 0: { componentType: 5126, count: 30_000_000, type: "VEC3" }, 1: { bufferView: 0, componentType: 5125, count: 3, type: "SCALAR" } } };
  await lehntAb("Objekt statt Liste", () => gltfLesen(glbAus(objekt, INDEX_BIN), "objekt.glb"), FORM, { mb: 16 });
  const prims = { ...nullPunkteJson(3), meshes: [{ primitives: { length: 1, 0: { attributes: { POSITION: 0 }, indices: 1 } } }] };
  await lehntAb("Primitive als Objekt", () => gltfLesen(glbAus(prims, INDEX_BIN), "prims.glb"), FORM, { mb: 16 });
  const extern = { ...nullPunkteJson(3), buffers: [{ byteLength: 12, uri: "/dev/zero" }] };
  await lehntAb("externer Verweis im GLB", () => gltfLesen(glbAus(extern, INDEX_BIN), "extern.glb"), /verweist auf externe Dateien/, { mb: 16 });
  // Bilder dagegen nicht: Die Bereinigung gibt sie nie an den Lader weiter, also lädt er nichts nach – und ein GLB mit
  // Texturen als Dateien daneben (so exportiert z. B. assimp) liefert seine Geometrie wie früher
  for (const uri of ["file:///etc/passwd", "http://example.invalid/x.png", "x.png"]) {
    const j = { ...instanzJson(1), images: [{ uri: "data:image/png;base64,AAAA" }, { uri }] };
    assert.equal(drei.gltfVorpruefen(JSON.stringify(j), "bild.glb", 1000)?.images, undefined, `Bild ${uri} erreicht den Lader`);
    assert.equal((await gltfLesen(glbAus(j, DREIECK_BIN), "bild.glb")).teile.length, 1, `Bild ${uri}`);
  }
  // Typ „constructor“ träfe in einem Objekt eine geerbte Funktion – die Summe würde NaN und ließe alles durch
  const nan = { ...nullPunkteJson(30_000_000), accessors: [{ componentType: 5126, count: 1, type: "constructor" }, { componentType: 5126, count: 30_000_000, type: "VEC3" }, { bufferView: 0, componentType: 5125, count: 3, type: "SCALAR" }], meshes: [{ primitives: [{ attributes: { POSITION: 1 }, indices: 2 }] }] };
  await lehntAb("constructor", () => gltfLesen(glbAus(nan, INDEX_BIN), "nan.glb"), /Platz für 90\.000\.016 Zahlen/, { mb: 16 });
  // Jede Zahl und jeder Verweis einzeln: negativ, gebrochen, als Text – Accessor, Primitiv, Knoten, Instanzen, Datenbereich, Szene
  const kaputt: [string, (j: Record<string, any>) => void][] = [
    ["Anzahl −1", (j) => (j.accessors[1].count = -1)],
    ["Anzahl 2,5", (j) => (j.accessors[1].count = 2.5)],
    ["bufferView als Text", (j) => (j.accessors[0].bufferView = "0")],
    ["mode als Text", (j) => (j.meshes[0].primitives[0].mode = "4")],
    ["indices als Text", (j) => (j.meshes[0].primitives[0].indices = "1")],
    ["POSITION als Text", (j) => (j.meshes[0].primitives[0].attributes.POSITION = "0")],
    ["Instanz-Verweis als Text", (j) => (j.nodes[0].extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION = "1")],
    ["byteLength als Text", (j) => (j.bufferViews[0].byteLength = "36")],
    ["Szene als Text", (j) => (j.scene = "0")],
    ["Wurzel als Text", (j) => (j.scenes[0].nodes = ["0"])],
    ["Kind als Text", (j) => (j.nodes[0].children = ["0"])],
  ];
  for (const [was, aendern] of kaputt) {
    const j = structuredClone(instanzJson(3)) as Record<string, any>;
    aendern(j);
    assert.throws(() => drei.gltfVorpruefen(JSON.stringify(j), "form.glb", 1000), FORM, was);
  }
  // data: in jeder Schreibweise ist eingebettet (Groß- und Kleinschreibung zählt im Schema nicht)
  for (const uri of ["data:image/png;base64,AAAA", "DATA:image/png;base64,AAAA"]) {
    assert.equal((await gltfLesen(glbAus({ ...instanzJson(1), images: [{ uri }] }, DREIECK_BIN), "bild.glb")).teile.length, 1, uri);
  }
  // Der Lader nimmt nur, was innerhalb der Länge aus dem Kopf liegt: ein zweiter JSON-Block dahinter zählt nicht
  const mitAnhang = verketten([glbAus(instanzJson(1), DREIECK_BIN), new Uint8Array([8, 0, 0, 0, 0x4a, 0x53, 0x4f, 0x4e]), strToU8("{}      ")]);
  assert.equal((await gltfLesen(mitAnhang, "anhang.glb")).teile.length, 1, "Anhang hinter der Länge");
  // Zwei Datenblöcke: der Lader nimmt den letzten (der erste hier verschoben)
  const versetzt = new Uint8Array(new Float32Array([5, 5, 5, 6, 5, 5, 5, 6, 5]).buffer);
  const zweiBin = glbBloecke([["JSON", strToU8(JSON.stringify(instanzJson(1)))], ["BIN\0", versetzt], ["BIN\0", DREIECK_BIN]]);
  assert.deepEqual([...(await gltfLesen(zweiBin, "zwei.glb")).teile[0].positionen], [0, 0, 0, 1, 0, 0, 0, 1, 0], "der letzte Datenblock");
});

await test("glTF: was der Lader je Verweis kopiert – Datenbereiche je Primitiv (100 × 1 MB) zählen, Animationen, Bilder, Skins und Formziele bekommt er nicht", async () => {
  // N Primitive, jedes mit eigenem Accessor auf einer eigenen bufferView über den ganzen BIN-Block: der Lader kopierte
  // jede bufferView (buffer.slice) – zusammen N MB aus einer Datei von 1 MB
  const bin = new Uint8Array(MB);
  bin.set(DREIECK_BIN);
  const sichten = (n: number) => ({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: Array.from({ length: n }, (_, k) => ({ attributes: { POSITION: k } })) }],
    buffers: [{ byteLength: MB }], bufferViews: Array.from({ length: n }, () => ({ buffer: 0, byteLength: MB })),
    accessors: Array.from({ length: n }, (_, k) => ({ bufferView: k, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] })),
  });
  await lehntAb("100 Datenbereiche", () => gltfLesen(glbAus(sichten(100), bin), "sichten.glb"), /„sichten\.glb“ ist zu groß: Ihre Datenbereiche ergäben zusammen 100 MB – aus einer Datei dieser Größe liest Formwerk höchstens 64 MB/, { mb: 16 });
  assert.equal((await gelingt("60 Datenbereiche (unter dem Sockel)", () => gltfLesen(glbAus(sichten(60), bin), "sichten.glb"), { mb: 128 })).teile.length, 60);
  // 20 Animationskanäle auf einem Accessor über den ganzen BIN-Block (UNSIGNED_BYTE): der Lader legte je Kanal Zeiten und
  // Werte als neue Float32Array an (4 Byte je Byte, zusammen 170 MB) – die Animation erreicht ihn nicht mehr
  const anim = {
    ...sichten(1),
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 0, componentType: 5121, count: MB, type: "SCALAR", min: [0], max: [255] }, { bufferView: 0, componentType: 5121, count: MB / 4, type: "VEC4" }],
    animations: [{ samplers: [{ input: 1, output: 2 }], channels: Array.from({ length: 20 }, () => ({ sampler: 0, target: { node: 0, path: "rotation" } })) }],
    skins: [{ joints: [0], inverseBindMatrices: 1 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ bufferView: 0, mimeType: "image/png" }],
    cameras: [{ type: "perspective", perspective: { yfov: 1, znear: 0.1 } }],
  };
  anim.meshes = [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 0, TEXCOORD_0: 0 }, material: 0, targets: Array.from({ length: 20 }, () => ({ POSITION: 0 })) } as never] }];
  anim.nodes = [{ mesh: 0, skin: 0, camera: 0, weights: Array<number>(20).fill(0.5) } as never];
  const r = await gelingt("Animation, Skin, Bild, Formziele", () => gltfLesen(glbAus(anim, bin), "anim.glb"), { mb: 32 });
  assert.equal(r.teile.length, 1);
  assert.deepEqual([...r.teile[0].positionen], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  // Was der Lader bekommt: nur Szene, Knoten, Netze (Punkte, Indizes, Art), Accessoren und Daten
  const b = drei.gltfBereinigen(anim as never) as Record<string, unknown>;
  for (const weg of ["animations", "skins", "materials", "textures", "images", "samplers", "cameras"]) assert.equal(b[weg], undefined, weg);
  assert.deepEqual(b.meshes, [{ primitives: [{ attributes: { POSITION: 0 } }] }]);
  assert.deepEqual(b.nodes, [{ mesh: 0 }]);
});

await test("glTF: ein Knoten, der zugleich Wurzel und Kind ist, erscheint einmal (der Lader klonte ihn je weiteren Verweis) – Knoten über 100 000 abgelehnt", async () => {
  // Kette 0 → 1 → … → 599, jeder Knoten zugleich Wurzel der Szene: loadScene klonte jeden, der schon einen Eltern hat –
  // 180 000 Knoten und 600 Netze aus 14 KB
  const kette = (n: number) => ({
    ...instanzJson(1),
    nodes: Array.from({ length: n }, (_, i) => (i < n - 1 ? { children: [i + 1] } : { mesh: 0 })),
    scenes: [{ nodes: [...Array.from({ length: n }, (_, i) => i), 0, 0] }],
  });
  const r = await gelingt("Kette aus 600 Wurzeln", () => gltfLesen(glbAus(kette(600), DREIECK_BIN), "kette.glb"));
  assert.equal(r.teile.length, 1, "die Kette einmal");
  // Mehr Knoten, als Formwerk Einzelteile liest: abgelehnt, bevor der Lader je Knoten ein Objekt anlegt
  const leer = (n: number) => ({ ...instanzJson(1), nodes: [{ mesh: 0, children: Array.from({ length: n - 1 }, (_, i) => i + 1) }, ...Array.from({ length: n - 1 }, () => ({}))] });
  await lehntAb("100 001 Knoten", () => gltfLesen(glbAus(leer(100_001), DREIECK_BIN), "knoten.glb"), /„knoten\.glb“ ist zu groß: Ihre Szene hat 100\.001 Knoten – Formwerk liest höchstens 100\.000/, { mb: 16 });
  assert.equal(drei.gltfVorpruefen(JSON.stringify(leer(100_000)), "knoten.glb")?.nodes?.length, 100_000, "100 000 gehen");
});

await test("glTF-Vorprüfung: sparse-Accessor, Dreiecke (auch aus Streifen und Fächern), Punkte, Instanzen und Nullwerte an der Grenze", () => {
  const json = (accessors: unknown[], primitive: unknown, knoten: unknown = { mesh: 0 }) => JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [knoten], meshes: [{ primitives: [primitive] }], accessors });
  // Streifen (5) und Fächer (6): n − 2 Dreiecke – der Lader macht daraus 3 · (n − 2) Indizes
  for (const mode of [5, 6]) {
    assert.throws(() => drei.gltfVorpruefen(json([{ bufferView: 0, count: 3, type: "VEC3" }, { bufferView: 0, count: 25_000_003, type: "SCALAR" }], { attributes: { POSITION: 0 }, indices: 1, mode }), "streifen.glb"), /25\.000\.001 Dreiecken/, `mode ${mode}`);
    drei.gltfVorpruefen(json([{ bufferView: 0, count: 3, type: "VEC3" }, { bufferView: 0, count: 25_000_002, type: "SCALAR" }], { attributes: { POSITION: 0 }, indices: 1, mode }), "streifen.glb");
  }
  // Instanzen mit der Anzahl 0: der Lader zeigt das Netz einmal (ohne Instanzen) – es zählt einmal
  const instanzen = { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } };
  assert.throws(() => drei.gltfVorpruefen(json([{ bufferView: 0, count: 75_000_001, type: "VEC3" }, { bufferView: 0, count: 0, type: "VEC3" }], { attributes: { POSITION: 0 } }, instanzen), "null.glb"), /75\.000\.001 Punkten/);
  // MAT4 ohne Daten: 16 Zahlen je Eintrag
  assert.throws(() => drei.gltfVorpruefen(json([{ count: 4_700_000, type: "MAT4" }], { attributes: {} }), "mat4.glb"), /Platz für 75\.200\.000 Zahlen/);
  // Ohne Szene lädt der Lader keinen Knoten: nichts zu zählen (und nichts zu lesen)
  drei.gltfVorpruefen(JSON.stringify({ asset: { version: "2.0" }, nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, count: 75_000_001, type: "VEC3" }] }), "ohne.glb");
  // sparse: der Lader legt das ganze Feld an, auch mit bufferView
  assert.throws(() => drei.gltfVorpruefen(json([{ bufferView: 0, count: 30_000_000, type: "VEC3", sparse: { count: 1 } }], { attributes: { POSITION: 0 } }), "sparse.glb"), /Platz für 90\.000\.000 Zahlen/);
  // Dreiecke über Indizes (mit Daten): 25 000 001 sind zu viele
  assert.throws(() => drei.gltfVorpruefen(json([{ bufferView: 0, count: 3, type: "VEC3" }, { bufferView: 0, count: 75_000_003, type: "SCALAR" }], { attributes: { POSITION: 0 }, indices: 1 }), "dreiecke.glb"), /25\.000\.001 Dreiecken/);
  // Punkte (mit Daten): 75 000 001 sind zu viele
  assert.throws(() => drei.gltfVorpruefen(json([{ bufferView: 0, count: 75_000_001, type: "VEC3" }, { bufferView: 0, count: 3, type: "SCALAR" }], { attributes: { POSITION: 0 }, indices: 1 }), "punkte.glb"), /75\.000\.001 Punkten/);
  // Nullwerte: 75 Mio. genau gehen, eine mehr nicht
  drei.gltfVorpruefen(json([{ count: 75_000_000, type: "SCALAR" }], { attributes: {} }), "genau.glb");
  assert.throws(() => drei.gltfVorpruefen(json([{ count: 75_000_001, type: "SCALAR" }], { attributes: {} }), "mehr.glb"), /Platz für 75\.000\.001 Zahlen/);
});

await test("glTF: Erweiterungen nur aus der festen Liste, an jeder Stelle; Namen gekürzt; extensionsUsed/-Required bereinigt – 1 MB Erweiterung × 20 Knoten, 1 MB Name × 1 000 Primitive, 80 000 × 80 000 Namen in Millisekunden", async () => {
  // Unbekannte Erweiterungen legte der Lader in userData ab und kopierte sie je Klon tief (+361 MB aus 1 MB); den
  // Netznamen bereinigte er je Primitiv (1 MB × 200: 1,8 s); die Listen suchte er gegeneinander ab (80 000²: 4,9 s)
  const X = { gross: [1, 2, 3] };
  const voll = {
    asset: { version: "2.0", generator: "x", extensions: { X_asset: X }, extras: X },
    extensionsUsed: ["X_a", "EXT_mesh_gpu_instancing", "X_b", "EXT_mesh_gpu_instancing", "KHR_mesh_quantization", "EXT_meshopt_compression", "KHR_texture_transform"],
    extensionsRequired: ["X_a", "KHR_mesh_quantization", "KHR_mesh_quantization"],
    extensions: { X_wurzel: X }, extras: X,
    scene: 0, scenes: [{ nodes: [0, 1], extensions: { X_szene: X }, extras: X, name: "S" }],
    nodes: [
      { mesh: 0, name: "N".repeat(1000), extras: X, extensions: { X_knoten: X, KHR_lights_punctual: { light: 0 } } },
      { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 }, extensions: { X_inst: X }, extras: X } } },
    ],
    meshes: [{ name: "M".repeat(1000), extras: X, extensions: { X_netz: X }, primitives: [{ attributes: { POSITION: 0, NORMAL: 0 }, extensions: { X_primitiv: X, FB_ngon_encoding: {} }, extras: X }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0], name: "a", extras: X, extensions: { X_acc: X } }, { componentType: 5126, count: 1, type: "VEC3", sparse: { count: 0, indices: { bufferView: 0, componentType: 5125, extensions: { X_si: X } }, values: { bufferView: 0, extras: X }, extensions: { X_sparse: X }, extras: X } }],
    bufferViews: [{ buffer: 0, byteLength: 36, name: "b", extras: X, extensions: { X_sicht: X, EXT_meshopt_compression: { buffer: 0, byteLength: 36, count: 3, byteStride: 12, mode: "ATTRIBUTES", extras: X } } }],
    buffers: [{ byteLength: 36, extras: X, extensions: { EXT_meshopt_compression: { fallback: true } } }],
  };
  const b = drei.gltfBereinigen(structuredClone(voll) as never) as Record<string, unknown>;
  const erlaubt = new Set(["EXT_mesh_gpu_instancing", "EXT_meshopt_compression", "KHR_meshopt_compression"]);
  const gehen = (x: unknown, wo: string): void => {
    if (Array.isArray(x)) return x.forEach((y, i) => gehen(y, `${wo}[${i}]`));
    if (x === null || typeof x !== "object") return;
    for (const [k, v] of Object.entries(x)) {
      assert.notEqual(k, "extras", `${wo}.extras`);
      if (k === "extensions") for (const n of Object.keys(v as object)) assert.ok(erlaubt.has(n), `${wo}.extensions.${n}`);
      gehen(v, `${wo}.${k}`);
    }
  };
  gehen(b, "glTF");
  assert.deepEqual(b.extensionsUsed, ["EXT_mesh_gpu_instancing", "KHR_mesh_quantization", "EXT_meshopt_compression"]);
  assert.deepEqual(b.extensionsRequired, ["KHR_mesh_quantization"]);
  assert.deepEqual(b.asset, { version: "2.0" });
  assert.deepEqual(b.meshes, [{ name: "M".repeat(180), primitives: [{ attributes: { POSITION: 0 } }] }]);
  assert.deepEqual(b.nodes, [{ mesh: 0, name: "N".repeat(180) }, { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }]);
  assert.deepEqual(b.bufferViews, [{ buffer: 0, byteLength: 36, extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 36, count: 3, byteStride: 12, mode: "ATTRIBUTES" } } }]);
  assert.deepEqual(b.buffers, [{ byteLength: 36 }]);
  assert.deepEqual((b.accessors as unknown[])[1], { componentType: 5126, count: 1, type: "VEC3", sparse: { count: 0, indices: { bufferView: 0, componentType: 5125 }, values: { bufferView: 0 } } });
  // Was der Lader daraus macht: dasselbe Dreieck, zweimal (der zweite Knoten mit einer Instanz bei 0)
  const r = await gltfLesen(glbAus(voll, DREIECK_BIN), "voll.glb");
  assert.deepEqual(r.teile.map((t) => [...t.positionen]), [[0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0]]);
  // Große Erweiterung am Primitiv: 1 MB × 20 Knoten auf dasselbe Netz
  const erw = { ...instanzJson(1), nodes: Array.from({ length: 20 }, () => ({ mesh: 0 })), scenes: [{ nodes: Array.from({ length: 20 }, (_, i) => i) }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { X_gross: Array.from({ length: 350_000 }, () => []) } }] }] };
  const d = glbAus(erw, DREIECK_BIN);
  assert.ok(d.length > MB, `die Datei ist ${d.length} Byte groß`);
  assert.equal((await gelingt("1 MB × 20 Knoten", () => gltfLesen(d, "erw.glb"), { mb: 16 })).teile.length, 20);
  // 1 MB Name aus Leerzeichen und „b“ × 1 000 Primitive
  const name = { ...instanzJson(1), nodes: [{ mesh: 0 }], meshes: [{ name: " b".repeat(512 * 1024), primitives: Array.from({ length: 1000 }, () => ({ attributes: { POSITION: 0 } })) }] };
  const n = await gelingt("1 MB Name × 1 000 Primitive", () => gltfLesen(glbAus(name, DREIECK_BIN), "name.glb"), { mb: 16 });
  assert.equal(n.teile.length, 1000);
  assert.ok(n.teile.every((t) => /^(_b){90}(_\d+)?$/.test(t.name)), "Namen gekürzt (180 Zeichen, bereinigt, dahinter die Nummer des Laders)");
  // 80 000 verschiedene Namen in extensionsUsed und ebenso viele andere in extensionsRequired
  const liste = (p: string) => Array.from({ length: 80_000 }, (_, i) => `${p}${i.toString(36).padStart(5, "0")}`);
  const listen = { ...instanzJson(1), extensionsUsed: liste("U"), extensionsRequired: liste("R") };
  assert.equal((await gelingt("80 000 × 80 000 Namen", () => gltfLesen(glbAus(listen, DREIECK_BIN), "listen.glb"), { ms: 100, mb: 16 })).teile.length, 1);
});

await test("glTF: Draco abgelehnt, wo der Lader ohne Decoder scheiterte (extensionsUsed, Primitiv der Szene); Meshopt mit Rückfalldaten lädt sie, verlangt meldet der Lader wie bisher", async () => {
  const draco = { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } };
  const DRACO = /„draco\.glb“ ist mit Draco komprimiert – das liest Formwerk nicht/;
  await lehntAb("extensionsUsed", () => gltfLesen(glbAus({ ...instanzJson(1), extensionsUsed: ["KHR_draco_mesh_compression"] }, DREIECK_BIN), "draco.glb"), DRACO);
  await lehntAb("Primitiv", () => gltfLesen(glbAus({ ...instanzJson(1), meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: draco }] }] }, DREIECK_BIN), "draco.glb"), DRACO);
  // Ein Netz außerhalb der Szene und eine Angabe nur in extensionsRequired: der Lader kam dort nie hin – es lädt
  const aussen = { ...instanzJson(1), meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: [{ attributes: { POSITION: 0 }, extensions: draco }] }], extensionsRequired: ["KHR_draco_mesh_compression"] };
  assert.equal((await gltfLesen(glbAus(aussen, DREIECK_BIN), "aussen.glb")).teile.length, 1);
  // Meshopt: die Rückfalldaten (hier das Dreieck) – verschoben, damit es nicht die komprimierten wären
  const versetzt = new Uint8Array(new Float32Array([5, 5, 5, 6, 5, 5, 5, 6, 5]).buffer);
  const meshopt = (verlangt: boolean) => ({
    ...instanzJson(1),
    extensionsUsed: ["EXT_meshopt_compression"], ...(verlangt && { extensionsRequired: ["EXT_meshopt_compression"] }),
    buffers: [{ byteLength: 72 }],
    bufferViews: [{ buffer: 0, byteOffset: 36, byteLength: 36, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: 36, byteStride: 12, count: 3, mode: "ATTRIBUTES" } } }],
  });
  const rueckfall = await gltfLesen(glbAus(meshopt(false), verketten([DREIECK_BIN, versetzt])), "meshopt.glb");
  assert.deepEqual([...rueckfall.teile[0].positionen], [5, 5, 5, 6, 5, 5, 5, 6, 5]);
  await assert.rejects(gltfLesen(glbAus(meshopt(true), verketten([DREIECK_BIN, versetzt])), "meshopt.glb"), /setMeshoptDecoder must be called/);
});

await test("glTF: Standardszene ungleich 0 – „scene“: 1 lädt Szene 1 (ihren Knoten, verschoben, auch geteilt mit Szene 0), ohne „scene“ Szene 0, eine fehlende Szene nichts", async () => {
  // Der Lader bekommt nur die Standardszene, als Szene 0: die Zahl in „scene“ muss mitwandern
  const zwei = (scene: number | undefined, szene1 = [1]) => ({
    asset: { version: "2.0" }, ...(scene !== undefined && { scene }),
    scenes: [{ nodes: [0] }, { nodes: szene1 }],
    nodes: [{ mesh: 0, name: "Erste" }, { mesh: 0, name: "Zweite", translation: [10, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
  });
  const lesen = async (j: unknown, wo: string) => (await gltfLesen(glbAus(j, DREIECK_BIN), wo)).teile.map((t) => [t.name, ...t.positionen]);
  assert.deepEqual(await lesen(zwei(1), "szene1.glb"), [["Zweite", 10, 0, 0, 11, 0, 0, 10, 1, 0]]);
  assert.deepEqual(await lesen(zwei(undefined), "ohne.glb"), [["Erste", 0, 0, 0, 1, 0, 0, 0, 1, 0]]);
  assert.deepEqual(await lesen(zwei(0), "szene0.glb"), [["Erste", 0, 0, 0, 1, 0, 0, 0, 1, 0]]);
  assert.deepEqual(await lesen(zwei(1, [0, 1]), "geteilt.glb"), [["Erste", 0, 0, 0, 1, 0, 0, 0, 1, 0], ["Zweite", 10, 0, 0, 11, 0, 0, 10, 1, 0]]);
  await assert.rejects(gltfLesen(glbAus(zwei(5), DREIECK_BIN), "szene5.glb"), /„szene5\.glb“ enthält keine Dreiecksnetze/);
  // Als .gltf (Text, Daten als data:) ebenso
  const text = { ...zwei(1), buffers: [{ byteLength: 36, uri: `data:application/octet-stream;base64,${Buffer.from(DREIECK_BIN).toString("base64")}` }] };
  const g = await gltfLesen(strToU8(JSON.stringify(text)), "szene1.gltf");
  assert.deepEqual(g.teile.map((t) => [t.name, ...t.positionen]), [["Zweite", 10, 0, 0, 11, 0, 0, 10, 1, 0]]);
});

await test("glTF-Grenzen von beiden Seiten: Datenbereiche genau an max(64 MB, 2 × Datei) gehen, ein Byte mehr nicht; ein GLB-Blockkopf über dem Dateiende wird gemeldet", async () => {
  const sichten = (bytes: number[]) => JSON.stringify({ ...instanzJson(1), bufferViews: bytes.map((byteLength) => ({ buffer: 0, byteLength })) });
  drei.gltfVorpruefen(sichten([32 * MB, 32 * MB]), "genau.glb", 1000);
  assert.throws(() => drei.gltfVorpruefen(sichten([32 * MB, 32 * MB + 1]), "mehr.glb", 1000), /Ihre Datenbereiche ergäben zusammen 64 MB – aus einer Datei dieser Größe liest Formwerk höchstens 64 MB/);
  drei.gltfVorpruefen(sichten([100 * MB]), "gross.glb", 50 * MB);
  assert.throws(() => drei.gltfVorpruefen(sichten([100 * MB + 1]), "gross.glb", 50 * MB), /zusammen 100 MB – aus einer Datei dieser Größe liest Formwerk höchstens 100 MB/);
  // Länge im Kopf größer als die Datei, dahinter nur noch 4 Byte eines Blockkopfs
  const glb = glbAus(instanzJson(1), DREIECK_BIN);
  const ab = verketten([glb, new Uint8Array(4)]);
  new DataView(ab.buffer).setUint32(8, ab.length + 100, true);
  await assert.rejects(gltfLesen(ab, "kopf.glb"), /„kopf\.glb“ ließ sich nicht lesen \(ein GLB-Block reicht über das Dateiende hinaus\)/);
});

await test("szeneTeile (die einzige Zählung für FBX): Instanzen, Dreiecke und Punkte – abgelehnt, bevor kopiert wird", () => {
  const geometrie = (punkte: number, dreiecke: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * punkte), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(3 * dreiecke).map((_, i) => i % 3), 1));
    return g;
  };
  const instanzen = (punkte: number, dreiecke: number, n: number) => {
    const w = new THREE.Group();
    w.add(new THREE.InstancedMesh(geometrie(punkte, dreiecke), undefined, n));
    return w;
  };
  assert.throws(() => drei.szeneTeile(instanzen(3, 1, 100_001), "instanzen.fbx"), /100\.001 Einzelteile/);
  assert.throws(() => drei.szeneTeile(instanzen(3, 251, 100_000), "dreiecke.fbx"), /25\.100\.000 Dreiecken/);
  assert.throws(() => drei.szeneTeile(instanzen(1_000_000, 1, 76), "punkte.fbx"), /76\.000\.000 Punkten/);
  const ok = drei.szeneTeile(instanzen(3, 1, 10), "ok.fbx");
  assert.equal(ok.teile.length, 10);
});

// ── Fächer (klein genug, dass auch der alte Weg sie übersteht) ──────────────────────────────────────────────────────
const zipRot = rot.length;
await test("3MF: Fächer der Tiefe 17 (131 072 Einzelteile aus 600 Byte, Grenze 100 000) – abgelehnt mit der geschätzten Zahl", () => {
  const d = faecher3mf(17);
  assert.ok(d.length < 700, `die Datei ist ${d.length} Byte groß`);
  return lehntAb("3MF Tiefe 17", () => dreimfLesen(d, "faecher.3mf"), /„faecher\.3mf“ ist zu groß: .*131\.072 Einzelteile mit 131\.072 Dreiecken/);
});
await test("AMF: 100 001 Instanzen eines Dreiecks – abgelehnt", () => {
  const d = amfInstanzen(100_001);
  return lehntAb("AMF", () => amfLesen(d, "instanzen.amf"), /„instanzen\.amf“ ist zu groß: .*100\.001 Einzelteile/);
});
await test("glTF: 100 001 Instanzen eines Dreiecks (EXT_mesh_gpu_instancing) – abgelehnt", () => {
  const d = glbInstanzen(100_001);
  return lehntAb("glTF", () => gltfLesen(d, "instanzen.glb"), /„instanzen\.glb“ ist zu groß: .*100\.001 Einzelteile/);
});
await test("glTF: 500 000 Instanzen angegeben (ohne Daten) – abgelehnt, bevor der Lader 32 MB für sie anlegt", () => {
  const d = glbInstanzen(500_000);
  assert.ok(d.length < 1024, `die Datei ist ${d.length} Byte groß`);
  return lehntAb("glTF vorab", () => gltfLesen(d, "instanzen.glb"), /„instanzen\.glb“ ist zu groß: .*500\.000 Einzelteile/, { mb: 16 });
});
await test("DXF: 8 Einfügungen je Stufe, Tiefe 6 (262 144 Kurven, Grenze 200 000) – abgelehnt mit der geschätzten Zahl", () => {
  const d = faecherDxf(8, 6);
  return lehntAb("DXF 8^6", () => dxfLesen(d, "faecher.dxf"), /„faecher\.dxf“ ist zu groß: .*262\.144 Kurven mit 524\.288 Punkten/);
});
await test("Unter den Grenzen bleibt alles wie bisher: Fächer der Tiefe 10, DXF 10^3, 1 000 AMF- und glTF-Instanzen", async () => {
  const f = dreimfLesen(faecher3mf(10), "faecher.3mf");
  assert.equal(f.teile.length, 1);
  assert.equal(f.teile[0].indizes?.length, 3 * 1024);
  assert.equal(dxfLesen(faecherDxf(10, 3), "faecher.dxf").kurven.length, 1000);
  assert.equal(amfLesen(amfInstanzen(1000), "instanzen.amf").teile.length, 1000);
  assert.equal((await gltfLesen(glbInstanzen(1000), "instanzen.glb")).teile.length, 1000);
  // Kreis der Tiefe nach wie vor: zu tief verschachtelt
  const kreis = dreimfAus(`${netzObjekt(1, 1)}<object id="2" type="model"><components><component objectid="1"/><component objectid="2"/></components></object>`, '<item objectid="2"/>');
  assert.throws(() => dreimfLesen(kreis, "kreis.3mf"), /zu tief verschachtelt/);
});

// ── Große Fächer im eigenen Prozess ───────────────────────────────────────────────────────────────────────────────
if (rot.length > zipRot) {
  console.error("  Große Fächer übersprungen: schon die kleinen werden nicht abgelehnt (der alte Weg liefe in den Speichertod)");
} else {
  await test("Große Fächer (eigener Prozess, höchstens 384 MB Speicher für Objekte)", () => {
    const r = spawnSync(process.execPath, ["--max-old-space-size=384", fileURLToPath(import.meta.url), "--gross"], { encoding: "utf8", timeout: zeitGrenze(120_000) });
    for (const z of `${r.stdout}${r.stderr}`.trim().split("\n")) if (z) console.log(`    ${z}`);
    assert.equal(r.status, 0, r.error ? String(r.error) : r.signal ? `beendet durch ${r.signal}` : `Exit ${r.status}`);
  });
}

if (rot.length) {
  console.error(`\n${rot.length} von ${rot.length + gruen} Prüfungen rot:\n  ${rot.join("\n  ")}`);
  process.exit(1);
}
console.log(`\n${gruen} Prüfungen grün – Zip-Bomben und Fächer werden abgelehnt, echte Dateien lesen sich wie bisher`);
process.exit(0);
