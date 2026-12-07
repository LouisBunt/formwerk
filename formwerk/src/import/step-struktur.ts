// STEP-Baugruppen ohne XCAF (1.1): beide Kerne lesen STEP flach (STEPControl_Reader, je Solid ein
// Handle, ohne Namen und ohne Instanzen – native/src/fwkern/io.cpp, kern2/wasm/wasmkern.ts). Diese Datei liest die
// Struktur selbst aus dem Klartext (ISO 10303-21): Produkte (Namen), Baugruppen-Verweise
// (NEXT_ASSEMBLY_USAGE_OCCURRENCE) mit ihrer Lage (CONTEXT_DEPENDENT_SHAPE_REPRESENTATION → ITEM_DEFINED_TRANSFORMATION),
// MAPPED_ITEM, Längeneinheit und je Solid-Definition die Eckpunkte (VERTEX_POINT) als Fingerabdruck.
//
// Ergebnis: die Instanzen in der Reihenfolge, in der der Kern sie vermutlich liefert (Wurzeln, je Produkt erst die
// eigenen Solids, dann die Unterbaugruppen in Dateireihenfolge). Vertraut wird ihr nie blind – import/baugruppe.ts
// prüft jede Zuordnung an den Eckpunkten der Kern-Info und ordnet sonst über die Eckpunkte neu zu.
// Gelesen wird nur, was die Struktur braucht: ein Durchlauf merkt sich je Entität Anfang und Ende, geparst wird erst
// beim Zugriff (46 MB Druckkopf: ≈ 2 Mio. Entitäten, davon wenige Tausend gebraucht).

import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

export interface StepInstanz {
  definition: number; // Entitätsnummer des Solids (MANIFOLD_SOLID_BREP …) – gleiche Nummer = gleiche Geometrie
  name: string; // Name des Produkts, zu dem das Solid gehört ("" = ohne brauchbaren Namen)
  pfad: string[]; // Baugruppen über dem Produkt, oberste zuerst (Produktnamen, sonst Instanznamen; "" = ohne)
  knoten: string[]; // eindeutige Schlüssel der Baugruppen-Instanzen in pfad (für Gruppen)
  matrix: Matrix4; // Lage in der Datei (mm, spaltenweise)
}
export interface StepStruktur {
  instanzen: StepInstanz[];
  definitionen: Map<number, { punkte: Float64Array; name: string }>; // Eckpunkte lokal in mm (xyz…)
  mmJeEinheit: number;
  baugruppe: boolean; // mindestens ein Baugruppen-Verweis oder MAPPED_ITEM
  // Größte Längen-Unsicherheit der Datei in mm (UNCERTAINTY_MEASURE_WITH_UNIT, „distance_accuracy_value“): so weit
  // dürfen Ecken neben ihren Kurven liegen (Fusion 0,01 mm, OpenCascade 1e-7); 0 = ohne Angabe
  unsicherheit: number;
}

// ── Grenzen (seit 1.1): die Datei ist fremd – kaputt oder böswillig darf sie weder hängen noch den Speicher
// sprengen. Wird eine Grenze überschritten, gibt es keine Struktur (null) und der Import läuft flach wie vor 1.1.
class ZuViel extends Error {}
const DATEI_MAX = 480 * 1024 * 1024; // Bytes: darüber passt der Text nicht mehr in eine Zeichenkette (V8 ≈ 512 MB)
const TIEFE_MAX = 64; // Klammern in einem Wert
const NAME_MAX = 4096; // Zeichen je Zeichenkette (Namen sind kurz)
// Entitätsnummern: die Tabellen wachsen mit der größten Nummer – höchstens ein Viertel der Textlänge (die dichteste
// Datei hat 8 Zeichen je Entität), mindestens 4 Mio. (kleine Dateien mit großen Nummern)
const idGrenze = (textLaenge: number) => Math.max(1 << 22, Math.floor(textLaenge / 4));

// ── Lesen auf Abruf ────────────────────────────────────────────────────────────────────────────────────────────
type Wert = number | string | { ref: number } | { en: string } | { typ: string; werte: Wert[] } | Wert[] | null;

const KLEIN_A = 97, GROSS_A = 65, GROSS_Z = 90, NULL0 = 48, NEUN = 57;
const istName = (c: number) => (c >= GROSS_A && c <= GROSS_Z) || (c >= NULL0 && c <= NEUN) || c === 95 || (c >= KLEIN_A && c <= 122) || c === 45;

class Datei {
  readonly text: string;
  anfang = new Int32Array(1024);
  ende = new Int32Array(1024);
  typen = new Map<string, number[]>(); // einfache Entitäten je Typ; komplexe unter „(“
  constructor(text: string) {
    this.text = text;
  }
  private platz(id: number) {
    if (id < this.anfang.length) return;
    let n = this.anfang.length;
    while (n <= id) n *= 2;
    const a = new Int32Array(n), e = new Int32Array(n);
    a.set(this.anfang);
    e.set(this.ende);
    this.anfang = a;
    this.ende = e;
  }
  // Ein Durchlauf über DATA: je „#n = …;“ Anfang (nach „=“) und Ende (vor „;“), Typname merken
  indizieren(): boolean {
    const t = this.text;
    let i = t.indexOf("DATA;");
    if (i < 0) return false;
    i += 5;
    const n = t.length;
    const idMax = idGrenze(n);
    while (i < n) {
      const c = t.charCodeAt(i);
      if (c === 35 /* # */) {
        let j = i + 1, id = 0;
        while (j < n) {
          const d = t.charCodeAt(j);
          if (d < NULL0 || d > NEUN) break;
          id = id * 10 + d - NULL0;
          if (id > idMax) throw new ZuViel(tr("Entitätsnummer"));
          j++;
        }
        while (j < n && t.charCodeAt(j) !== 61 /* = */) j++;
        j++;
        while (j < n && t.charCodeAt(j) <= 32) j++;
        const start = j;
        let typ: string;
        if (t.charCodeAt(j) === 40) typ = "(";
        else {
          let k = j;
          while (k < n && istName(t.charCodeAt(k))) k++;
          typ = t.slice(j, k);
        }
        // Ende: „;“ außerhalb von Zeichenketten und Kommentaren
        while (j < n) {
          const d = t.charCodeAt(j);
          if (d === 39 /* ' */) {
            j++;
            while (j < n) {
              if (t.charCodeAt(j) === 39) {
                if (t.charCodeAt(j + 1) === 39) j += 2;
                else break;
              } else j++;
            }
            j++;
          } else if (d === 47 && t.charCodeAt(j + 1) === 42) {
            const e = t.indexOf("*/", j + 2);
            j = e < 0 ? n : e + 2;
          } else if (d === 59 /* ; */) break;
          else j++;
        }
        this.platz(id);
        this.anfang[id] = start;
        this.ende[id] = j;
        let l = this.typen.get(typ);
        if (!l) this.typen.set(typ, (l = []));
        l.push(id);
        i = j + 1;
      } else if (c === 69 /* E */ && t.startsWith("ENDSEC", i)) break;
      else if (c === 47 && t.charCodeAt(i + 1) === 42) {
        const e = t.indexOf("*/", i + 2);
        i = e < 0 ? n : e + 2;
      } else i++;
    }
    return true;
  }
  da(id: number) {
    return id > 0 && id < this.anfang.length && this.ende[id] > this.anfang[id];
  }
  typ(id: number): string {
    if (!this.da(id)) return "";
    const t = this.text;
    let k = this.anfang[id];
    if (t.charCodeAt(k) === 40) return "(";
    const s = k;
    while (istName(t.charCodeAt(k))) k++;
    return t.slice(s, k);
  }
  // Einfache Entität: die Parameter; komplexe: { TYP: Parameter } je Teil
  werte(id: number): Wert[] {
    if (!this.da(id)) return [];
    const p = new Leser(this.text, this.anfang[id], this.ende[id]);
    p.name();
    const w = p.wert();
    return Array.isArray(w) ? w : [];
  }
  teile(id: number): Map<string, Wert[]> {
    const m = new Map<string, Wert[]>();
    if (!this.da(id)) return m;
    const p = new Leser(this.text, this.anfang[id], this.ende[id]);
    if (p.zeichen() !== 40) {
      const typ = p.name();
      const w = p.wert();
      m.set(typ, Array.isArray(w) ? w : []);
      return m;
    }
    p.i++;
    for (;;) {
      p.leer();
      const c = p.zeichen();
      if (c === 41 || c < 0) break;
      const typ = p.name();
      const w = p.wert();
      m.set(typ, Array.isArray(w) ? w : []);
    }
    return m;
  }
}

class Leser {
  t: string;
  i: number;
  end: number;
  tiefe = 0;
  constructor(t: string, i: number, end: number) {
    this.t = t;
    this.i = i;
    this.end = end;
  }
  zeichen() {
    return this.i < this.end ? this.t.charCodeAt(this.i) : -1;
  }
  leer() {
    while (this.i < this.end) {
      const c = this.t.charCodeAt(this.i);
      if (c <= 32) this.i++;
      else if (c === 47 && this.t.charCodeAt(this.i + 1) === 42) {
        const e = this.t.indexOf("*/", this.i + 2);
        this.i = e < 0 ? this.end : e + 2;
      } else break;
    }
  }
  name(): string {
    this.leer();
    const s = this.i;
    while (this.i < this.end && istName(this.t.charCodeAt(this.i))) this.i++;
    return this.t.slice(s, this.i);
  }
  wert(): Wert {
    this.leer();
    const c = this.zeichen();
    if (c === 40) {
      this.i++;
      if (++this.tiefe > TIEFE_MAX) throw new ZuViel(tr("Klammertiefe"));
      const liste: Wert[] = [];
      for (;;) {
        this.leer();
        const d = this.zeichen();
        if (d === 41) {
          this.i++;
          break;
        }
        if (d < 0) break;
        if (d === 44) {
          this.i++;
          continue;
        }
        liste.push(this.wert());
      }
      this.tiefe--;
      return liste;
    }
    if (c === 39) return this.zeichenkette();
    if (c === 35) {
      this.i++;
      let id = 0;
      while (this.i < this.end) {
        const d = this.t.charCodeAt(this.i);
        if (d < NULL0 || d > NEUN) break;
        if (id < 1e15) id = id * 10 + d - NULL0; // längere Nummern gibt es nicht (da() lehnt sie ab)
        this.i++;
      }
      return { ref: id };
    }
    if (c === 46) {
      // .NAME. – der schließende Punkt muss in dieser Entität liegen (sonst: Rest überspringen statt von vorn zu lesen)
      const e = this.t.indexOf(".", this.i + 1);
      if (e < 0 || e >= this.end) {
        this.i = this.end;
        return null;
      }
      const en = this.t.slice(this.i + 1, e);
      this.i = e + 1;
      return { en };
    }
    if (c === 36 || c === 42) {
      this.i++;
      return null;
    }
    if ((c >= NULL0 && c <= NEUN) || c === 45 || c === 43) {
      const s = this.i;
      this.i++;
      while (this.i < this.end) {
        const d = this.t.charCodeAt(this.i);
        if ((d >= NULL0 && d <= NEUN) || d === 46 || d === 69 || d === 101 || d === 45 || d === 43) this.i++;
        else break;
      }
      return Number(this.t.slice(s, this.i));
    }
    if (istName(c)) {
      const typ = this.name();
      if (++this.tiefe > TIEFE_MAX) throw new ZuViel(tr("Klammertiefe"));
      const w = this.wert();
      this.tiefe--;
      return { typ, werte: Array.isArray(w) ? w : [w] };
    }
    this.i++;
    return null;
  }
  // '…' mit '' und den Steuerfolgen \X2\…\X0\ (UTF-16), \X4\…\X0\ (UTF-32), \X\HH (ISO 8859-1), \S\c
  zeichenkette(): string {
    this.i++;
    let roh = "";
    while (this.i < this.end) {
      const c = this.t.charCodeAt(this.i);
      if (c === 39) {
        if (this.t.charCodeAt(this.i + 1) === 39) {
          roh += "'";
          this.i += 2;
          continue;
        }
        this.i++;
        break;
      }
      if (roh.length < NAME_MAX) roh += this.t[this.i];
      this.i++;
    }
    return entschluesseln(roh);
  }
}

// TextDecoder("latin1") ist in Chromium/Electron windows-1252: die Bytes 0x80–0x9F kommen als andere Zeichen an
// (0x9F → „Ÿ“ U+0178). Für die Rückwandlung nach UTF-8 braucht es die Bytes – „ß“ (C3 9F) ginge sonst verloren.
const CP1252 = new Map<number, number>(
  [0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178].map((z, i) => [z, 0x80 + i]),
);
const byteVon = (z: number): number => (z < 256 ? z : (CP1252.get(z) ?? -1));
// Hex-Folge in Zeichen: je `breite` Ziffern ein Codepunkt; ungültige (über U+10FFFF, halbe Ersatzpaare bleiben) → „?“
function hexZeichen(h: string, breite: number): string {
  let aus = "";
  for (let i = 0; i + breite <= h.length; i += breite) {
    const z = Number.parseInt(h.slice(i, i + breite), 16);
    aus += breite === 4 ? String.fromCharCode(z) : z <= 0x10ffff ? String.fromCodePoint(z) : "?";
  }
  return aus;
}

export function entschluesseln(s: string): string {
  if (s.length > NAME_MAX) s = s.slice(0, NAME_MAX);
  // Viele Programme schreiben UTF-8 direkt (nicht normgerecht): gelesen ist latin1 bzw. windows-1252, also Byte für
  // Byte – zurück nach UTF-8, wenn das ohne Ersatzzeichen geht
  if (/[^\u0000-\u007f]/.test(s)) {
    const bytes = new Uint8Array(s.length);
    let ok = true;
    for (let i = 0; i < s.length && ok; i++) {
      const b = byteVon(s.charCodeAt(i));
      if (b < 0) ok = false;
      else bytes[i] = b;
    }
    if (ok) {
      const u = new TextDecoder("utf-8").decode(bytes);
      if (!u.includes("\ufffd")) s = u;
    }
  }
  if (!s.includes("\\")) return s;
  return s
    .replace(/\\X2\\([0-9A-Fa-f]*)\\X0\\/g, (_, h: string) => hexZeichen(h, 4))
    .replace(/\\X4\\([0-9A-Fa-f]*)\\X0\\/g, (_, h: string) => hexZeichen(h, 8))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\\\/g, "\\");
}

// ── Mathe (spaltenweise 4×4 wie three.js) ─────────────────────────────────────────────────────────────────────
const EINS: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mal(a: Matrix4, b: Matrix4): Matrix4 {
  const r = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let z = 0; z < 4; z++) r[c * 4 + z] = a[z] * b[c * 4] + a[4 + z] * b[c * 4 + 1] + a[8 + z] * b[c * 4 + 2] + a[12 + z] * b[c * 4 + 3];
  return r;
}
// Inverse einer starren Matrix (Drehung + Verschiebung; gespiegelt geht auch – Rᵀ bleibt die Inverse)
export function starrInvers(m: Matrix4): Matrix4 {
  const r: Matrix4 = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
  r[12] = -(r[0] * m[12] + r[4] * m[13] + r[8] * m[14]);
  r[13] = -(r[1] * m[12] + r[5] * m[13] + r[9] * m[14]);
  r[14] = -(r[2] * m[12] + r[6] * m[13] + r[10] * m[14]);
  return r;
}
const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : v;
};

// ── Struktur ───────────────────────────────────────────────────────────────────────────────────────────────────
const SOLIDS = new Set(["MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "FACETED_BREP"]);
// Namen, die nichts sagen (OpenCascade benennt ungenannte Produkte so) – wie ohne Namen behandelt
const GENERISCH = /^(open cascade step translator\b.*|unknown|unbenannt|none|)$/i;
// Derselbe Filter für Namen, die der Kern liefert (importieren mit struktur)
export const nameBereinigt = (n: string): string => {
  const t = n.trim();
  return GENERISCH.test(t) ? "" : t;
};
const ref = (w: Wert | undefined): number => (w && typeof w === "object" && "ref" in w ? w.ref : 0);
const refs = (w: Wert | undefined): number[] => (Array.isArray(w) ? w.map(ref).filter((x) => x > 0) : []);
const text = (w: Wert | undefined): string => (typeof w === "string" ? w : "");
const zahl = (w: Wert | undefined): number => (typeof w === "number" ? w : w && typeof w === "object" && "typ" in w ? zahl(w.werte[0]) : NaN);

const PRAEFIX: Readonly<Record<string, number>> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12, FEMTO: 1e-15, ATTO: 1e-18 };

/**
 * Struktur einer STEP-Datei – null, wenn es kein lesbarer Klartext mit Produkten ist (dann gilt der flache Weg).
 * `grenze`: höchstens so viele Instanzen (Schutz gegen Dateien mit Millionen Verweisen).
 */
export function stepStrukturLesen(daten: Uint8Array, o: { grenze?: number } = {}): StepStruktur | null {
  if (daten.length > DATEI_MAX) return null;
  try {
    return strukturLesen(daten, o.grenze ?? 200_000);
  } catch (e) {
    // Grenze überschritten (ZuViel) oder zu tief verschachtelt (RangeError): keine Struktur, der Import läuft flach
    if (e instanceof ZuViel || e instanceof RangeError) return null;
    throw e;
  }
}

function strukturLesen(daten: Uint8Array, grenze: number): StepStruktur | null {
  const d = new Datei(new TextDecoder("latin1").decode(daten));
  if (!d.indizieren()) return null;
  const liste = (typ: string) => d.typen.get(typ) ?? [];

  // Einheiten je Darstellungs-Kontext: mm je Längeneinheit
  const einheitCache = new Map<number, number>();
  const laengeneinheit = (u: number, tiefe = 0): number => {
    if (tiefe > 8) return NaN; // eine Einheit, die über sich selbst erklärt ist
    const t = d.teile(u);
    if (!t.has("LENGTH_UNIT") && !t.has("SI_UNIT") && !t.has("CONVERSION_BASED_UNIT")) return NaN;
    const si = t.get("SI_UNIT");
    if (si) {
      if (si[1] && typeof si[1] === "object" && "en" in si[1] && si[1].en !== "METRE") return NaN;
      const p = si[0] && typeof si[0] === "object" && "en" in si[0] ? PRAEFIX[si[0].en] ?? 1 : 1;
      return p * 1000;
    }
    const cb = t.get("CONVERSION_BASED_UNIT");
    if (cb) {
      const mwu = d.werte(ref(cb[1])); // LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4), #mm)
      const wert = zahl(mwu[0]);
      const basis = laengeneinheit(ref(mwu[1]), tiefe + 1);
      if (Number.isFinite(wert) && Number.isFinite(basis)) return wert * basis;
    }
    return NaN;
  };
  const mmVonKontext = (ctx: number): number => {
    let f = einheitCache.get(ctx);
    if (f !== undefined) return f;
    f = 1;
    const g = d.teile(ctx).get("GLOBAL_UNIT_ASSIGNED_CONTEXT");
    for (const u of refs(g?.[0] as Wert)) {
      const x = laengeneinheit(u);
      if (Number.isFinite(x) && x > 0) {
        f = x;
        break;
      }
    }
    einheitCache.set(ctx, f);
    return f;
  };
  // Darstellung: Items und Kontext (einfach oder komplex, z. B. „( ADVANCED_BREP_SHAPE_REPRESENTATION(…) … )“)
  const darstellung = (r: number): { items: number[]; kontext: number } => {
    const t = d.teile(r);
    for (const [typ, w] of t) if (typ.endsWith("REPRESENTATION") && Array.isArray(w[1])) return { items: refs(w[1]), kontext: ref(w[2]) };
    return { items: [], kontext: 0 };
  };
  const mmVon = (r: number) => mmVonKontext(darstellung(r).kontext);

  // Lage einer AXIS2_PLACEMENT_3D (Verschiebung mit dem Faktor in mm). Eine CARTESIAN_TRANSFORMATION_OPERATOR_3D
  // (so schreiben manche Programme gespiegelte oder skalierte Instanzen, mit anderer Feldfolge) liest diese Funktion
  // nicht: dann gibt es keine Struktur – der Kern liest solche Dateien flach richtig.
  const lage = (a: number, f: number): Matrix4 => {
    if (d.typ(a).startsWith("CARTESIAN_TRANSFORMATION_OPERATOR") || d.teile(a).has("CARTESIAN_TRANSFORMATION_OPERATOR_3D")) throw new ZuViel(tr("Transformation statt Lage"));
    const w = d.werte(a);
    const p = d.werte(ref(w[1]));
    const xyz = Array.isArray(p[1]) ? (p[1] as Wert[]).map((x) => zahl(x)) : [0, 0, 0];
    const richtung = (r: number, vorgabe: Vec3): Vec3 => {
      if (!r) return vorgabe;
      const v = d.werte(r)[1];
      if (!Array.isArray(v) || v.length !== 3) return vorgabe;
      const q = v.map((x) => zahl(x)) as Vec3;
      const l = Math.hypot(...q);
      return l > 1e-12 && Number.isFinite(l) ? [q[0] / l, q[1] / l, q[2] / l] : vorgabe; // Nullrichtung: Vorgabe
    };
    const ersatz = (z: Vec3): Vec3 => (Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    const z = richtung(ref(w[2]), [0, 0, 1]);
    let x = richtung(ref(w[3]), ersatz(z));
    if (Math.abs(x[0] * z[0] + x[1] * z[1] + x[2] * z[2]) > 1 - 1e-9) x = ersatz(z); // x ∥ z: sonst bliebe nichts übrig
    const s = x[0] * z[0] + x[1] * z[1] + x[2] * z[2];
    x = norm([x[0] - s * z[0], x[1] - s * z[1], x[2] - s * z[2]]);
    const y: Vec3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const t = [0, 1, 2].map((i) => (Number.isFinite(xyz[i]) ? xyz[i] * f : 0));
    return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, t[0], t[1], t[2], 1];
  };

  // Produkte: PRODUCT_DEFINITION → Name (PRODUCT.name, sonst .id)
  const pdName = new Map<number, string>();
  const pds = [...liste("PRODUCT_DEFINITION"), ...liste("PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS")].sort((a, b) => a - b);
  for (const pd of pds) {
    const form = d.werte(ref(d.werte(pd)[2]));
    const prod = d.werte(ref(form[2]));
    const n = (text(prod[1]) || text(prod[0])).trim();
    pdName.set(pd, GENERISCH.test(n) ? "" : n);
  }
  if (!pds.length) return null;
  // PRODUCT_DEFINITION_SHAPE → Definition (PD oder NAUO)
  const pdsVon = new Map<number, number>(); // PDS → definition
  for (const s of liste("PRODUCT_DEFINITION_SHAPE")) pdsVon.set(s, ref(d.werte(s)[2]));
  // SHAPE_DEFINITION_REPRESENTATION: PD → Darstellungen
  const repsVonPd = new Map<number, number[]>();
  const pdVonRep = new Map<number, number>();
  for (const s of liste("SHAPE_DEFINITION_REPRESENTATION")) {
    const w = d.werte(s);
    const pd = pdsVon.get(ref(w[0]));
    const rep = ref(w[1]);
    if (!pd || !rep || !pdName.has(pd)) continue;
    let l = repsVonPd.get(pd);
    if (!l) repsVonPd.set(pd, (l = []));
    l.push(rep);
    pdVonRep.set(rep, pd);
  }
  // Einfache Verknüpfungen zwischen Darstellungen (ohne Lage): SR ↔ ABSR
  const nachbarn = new Map<number, number[]>();
  const verbinden = (a: number, b: number) => {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      let l = nachbarn.get(x);
      if (!l) nachbarn.set(x, (l = []));
      l.push(y);
    }
  };
  for (const typ of ["SHAPE_REPRESENTATION_RELATIONSHIP", "REPRESENTATION_RELATIONSHIP"]) for (const s of liste(typ)) {
    const w = d.werte(s);
    verbinden(ref(w[2]), ref(w[3]));
  }
  // Komplexe Verknüpfungen ohne Lage (selten) ebenso; mit Lage gehören sie zu den Baugruppen-Verweisen
  const komplex = liste("(");
  const mitLage = new Map<number, { rep1: number; rep2: number; trafo: number }>();
  for (const s of komplex) {
    const t = d.teile(s);
    const rr = t.get("REPRESENTATION_RELATIONSHIP");
    if (!rr) continue;
    const rw = t.get("REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION");
    if (rw) mitLage.set(s, { rep1: ref(rr[2]), rep2: ref(rr[3]), trafo: ref(rw[0]) });
    else verbinden(ref(rr[2]), ref(rr[3]));
  }
  // Darstellungen eines Produkts samt einfach verknüpften (ohne die anderer Produkte)
  const alleReps = (pd: number): number[] => {
    const start = repsVonPd.get(pd) ?? [];
    const gesehen = new Set(start);
    const offen = [...start];
    while (offen.length) {
      const r = offen.pop()!;
      for (const n of nachbarn.get(r) ?? []) {
        if (gesehen.has(n)) continue;
        const anderes = pdVonRep.get(n);
        if (anderes !== undefined && anderes !== pd) continue;
        gesehen.add(n);
        offen.push(n);
      }
    }
    return [...gesehen].sort((a, b) => a - b);
  };

  // Baugruppen-Verweise: Eltern-PD → [{ Kind-PD, Lage }]
  const lageVon = new Map<number, { trafo: number; rep1: number; rep2: number }>(); // NAUO → Lage
  for (const s of liste("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION")) {
    const w = d.werte(s);
    const rr = mitLage.get(ref(w[0]));
    const nauo = pdsVon.get(ref(w[1]));
    if (rr && nauo) lageVon.set(nauo, rr);
  }
  const kinder = new Map<number, { nauo: number; kind: number }[]>();
  const istKind = new Set<number>();
  for (const s of liste("NEXT_ASSEMBLY_USAGE_OCCURRENCE").sort((a, b) => a - b)) {
    const w = d.werte(s);
    const eltern = ref(w[3]), kind = ref(w[4]);
    if (!pdName.has(eltern) || !pdName.has(kind)) continue;
    let l = kinder.get(eltern);
    if (!l) kinder.set(eltern, (l = []));
    l.push({ nauo: s, kind });
    istKind.add(kind);
  }
  const nauoName = (n: number) => {
    const w = d.werte(n);
    return (text(w[1]) || text(w[0])).trim();
  };
  // Lage Kind → Eltern aus ITEM_DEFINED_TRANSFORMATION: das Kind-Item (in der Darstellung des Kinds) auf das
  // Eltern-Item legen. Welche Seite das Kind ist, steht nicht fest (rep_1 ist meist das Kind, nicht immer).
  const kindLage = (nauo: number, kind: number): Matrix4 => {
    const l = lageVon.get(nauo);
    if (!l) return EINS;
    const w = d.werte(l.trafo);
    const i1 = ref(w[2]), i2 = ref(w[3]);
    const kindReps = new Set(alleReps(kind));
    const umgekehrt = !kindReps.has(l.rep1) && kindReps.has(l.rep2);
    const [vonItem, vonRep, nachItem, nachRep] = umgekehrt ? [i2, l.rep2, i1, l.rep1] : [i1, l.rep1, i2, l.rep2];
    return mal(lage(nachItem, mmVon(nachRep)), starrInvers(lage(vonItem, mmVon(vonRep))));
  };

  const definitionen = new Map<number, { punkte: Float64Array; name: string }>();
  const instanzen: StepInstanz[] = [];
  let baugruppe = false;
  const definitionMerken = (solid: number, f: number, name: string) => {
    if (!definitionen.has(solid)) definitionen.set(solid, { punkte: eckpunkte(d, solid, f), name });
  };
  // Besuche zählen: eine Raute-Kette (jede Stufe verweist doppelt auf die nächste) ohne Solids brächte sonst 2^Tiefe
  // Besuche, ohne dass die Instanz-Grenze je greift; dazu kein Produkt und keine Darstellung zweimal auf einem Weg (Zyklus)
  let besuche = 0;
  const besuchMax = 4 * grenze + 100_000;
  const besuch = () => {
    if (++besuche > besuchMax) throw new ZuViel(tr("Baugruppen-Verweise"));
  };
  const wegProdukte = new Set<number>(), wegReps = new Set<number>();
  // Items einer Darstellung: Solids und MAPPED_ITEM (Unterdarstellung mit Lage)
  const itemsBesuchen = (rep: number, m: Matrix4, name: string, pfad: string[], knoten: string[], tiefe: number) => {
    if (wegReps.has(rep)) return;
    besuch();
    wegReps.add(rep);
    try {
      itemsLesen(rep, m, name, pfad, knoten, tiefe);
    } finally {
      wegReps.delete(rep);
    }
  };
  const itemsLesen = (rep: number, m: Matrix4, name: string, pfad: string[], knoten: string[], tiefe: number) => {
    const { items } = darstellung(rep);
    const f = mmVon(rep);
    for (const it of items) {
      if (instanzen.length >= grenze) return;
      const typ = d.typ(it);
      if (SOLIDS.has(typ)) {
        definitionMerken(it, f, name);
        instanzen.push({ definition: it, name, pfad, knoten, matrix: m });
      } else if (typ === "MAPPED_ITEM" && tiefe < 32) {
        const w = d.werte(it);
        const rm = d.werte(ref(w[1])); // REPRESENTATION_MAP(origin, mapped_representation)
        const unter = ref(rm[1]);
        if (!unter) continue;
        baugruppe = true;
        const t = mal(lage(ref(w[2]), f), starrInvers(lage(ref(rm[0]), mmVon(unter))));
        itemsBesuchen(unter, mal(m, t), name, pfad, knoten, tiefe + 1);
      }
    }
  };
  const produktBesuchen = (pd: number, m: Matrix4, pfad: string[], knoten: string[], schluessel: string, tiefe: number) => {
    if (tiefe > 64 || instanzen.length >= grenze || wegProdukte.has(pd)) return;
    besuch();
    wegProdukte.add(pd);
    try {
      produktLesen(pd, m, pfad, knoten, schluessel, tiefe);
    } finally {
      wegProdukte.delete(pd);
    }
  };
  const produktLesen = (pd: number, m: Matrix4, pfad: string[], knoten: string[], schluessel: string, tiefe: number) => {
    const name = pdName.get(pd) ?? "";
    for (const r of alleReps(pd)) itemsBesuchen(r, m, name, pfad, knoten, 0);
    const k = kinder.get(pd) ?? [];
    if (k.length) baugruppe = true;
    for (const { nauo, kind } of k) {
      const unterName = pdName.get(kind) || (GENERISCH.test(nauoName(nauo)) ? "" : nauoName(nauo));
      const hatKinder = (kinder.get(kind)?.length ?? 0) > 0;
      const s = `${schluessel}/${nauo}`;
      const neuerPfad = hatKinder ? [...pfad, unterName] : pfad;
      const neueKnoten = hatKinder ? [...knoten, s] : knoten;
      produktBesuchen(kind, mal(m, kindLage(nauo, kind)), neuerPfad, neueKnoten, s, tiefe + 1);
    }
  };
  // Wurzeln: Produkte, die in keiner Baugruppe stecken und eine Form haben
  const wurzeln = pds.filter((pd) => !istKind.has(pd) && (repsVonPd.has(pd) || kinder.has(pd)));
  for (const w of wurzeln) {
    const hatKinder = (kinder.get(w)?.length ?? 0) > 0;
    const n = pdName.get(w) ?? "";
    produktBesuchen(w, EINS, hatKinder ? [n] : [], hatKinder ? [`${w}`] : [], `${w}`, 0);
  }
  // mmJeEinheit: die Einheit der ersten Darstellung mit Solid (für Meldungen)
  const ersteRep = [...repsVonPd.values()][0]?.[0];
  // Unsicherheit: LENGTH_MEASURE(x) in ihrer Längeneinheit; Winkel-Unsicherheiten (andere Einheit) zählen nicht
  let unsicherheit = 0;
  for (const u of liste("UNCERTAINTY_MEASURE_WITH_UNIT")) {
    const w = d.werte(u);
    const x = zahl(w[0]) * laengeneinheit(ref(w[1]));
    if (Number.isFinite(x) && x > 0) unsicherheit = Math.max(unsicherheit, x);
  }
  return { instanzen, definitionen, mmJeEinheit: ersteRep ? mmVon(ersteRep) : 1, baugruppe, unsicherheit };
}

// Eckpunkte eines Solids (lokal, mm): Schale → Flächen → Ränder → Kanten → Ecken → Punkt (Polygon-Schleifen direkt)
function eckpunkte(d: Datei, solid: number, f: number): Float64Array {
  const punkte = new Set<number>();
  const gesehen = new Set<number>();
  const offen = [solid];
  while (offen.length) {
    const id = offen.pop()!;
    if (gesehen.has(id)) continue;
    gesehen.add(id);
    const typ = d.typ(id);
    const w = d.werte(id);
    switch (typ) {
      case "MANIFOLD_SOLID_BREP":
      case "FACETED_BREP":
        offen.push(ref(w[1]));
        break;
      case "BREP_WITH_VOIDS":
        offen.push(ref(w[1]), ...refs(w[2]));
        break;
      case "CLOSED_SHELL":
      case "OPEN_SHELL":
        offen.push(...refs(w[1]));
        break;
      case "ORIENTED_CLOSED_SHELL": // (name, *, Schale, Richtung): die Hohlraum-Schalen von BREP_WITH_VOIDS
        offen.push(ref(w[2]));
        break;
      case "ADVANCED_FACE":
      case "FACE_SURFACE":
      case "FACE":
        offen.push(...refs(w[1]));
        break;
      case "FACE_BOUND":
      case "FACE_OUTER_BOUND":
        offen.push(ref(w[1]));
        break;
      case "EDGE_LOOP":
        offen.push(...refs(w[1]));
        break;
      case "ORIENTED_EDGE":
        offen.push(ref(w[3]));
        break;
      case "EDGE_CURVE":
        offen.push(ref(w[1]), ref(w[2]));
        break;
      case "VERTEX_LOOP":
        offen.push(ref(w[1]));
        break;
      case "VERTEX_POINT":
        punkte.add(ref(w[1]));
        break;
      case "POLY_LOOP":
        for (const p of refs(w[1])) punkte.add(p);
        break;
    }
  }
  const aus: number[] = [];
  for (const p of punkte) {
    const c = d.werte(p)[1];
    if (!Array.isArray(c) || c.length !== 3) continue;
    const xyz = c.map((x) => zahl(x));
    if (xyz.every(Number.isFinite)) aus.push(xyz[0] * f, xyz[1] * f, xyz[2] * f);
  }
  return Float64Array.from(aus);
}
