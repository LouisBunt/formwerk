// Lochwand (Bau-Stufe 1): Platten in vier Systemen – Schlitzraster (passt zu IKEA SKÅDIS), Vierkant 38,
// Rund 1 Zoll, Französische Leiste – gegen das Zell-Plugin plugins/lochwand. Die reine Mathe direkt aus plugin.js
// (Raster, Kacheln, Senklöcher, Klemmen, Fehler mit Feld); Sollwerte unabhängig nachgerechnet (Raster nach der Regel
// „Spalten alle 20, in der Spalte alle 40, versetzt“ bzw. Teilung 38 / 25,4; Volumen = Platte − Löcher analytisch).
// Kernbau über Zelle, Leitung und Brücke wie in der App (Lochlagen aus den Zylinder- und Seitenflächen des Körpers),
// Zufallsprobe, die Beispiele über den echten Befehl, Bearbeiten, Speichern/Laden, Abbruch.
// Bau-Stufe 2, Halter (haken, becher, ablage): Aufnahme je System gegen unabhängige Fakten (Schlitz 5 × 15, Loch 10 ×
// 10 bzw. Ø 6,35, Wandleiste der Art platte; Füße/Stifte auf dem Raster einer Platte desselben Systems), Volumen
// unabhängig nachgerechnet (Klemmfuß numerisch integriert, Kreissegment/Streifen), Kernbau aller Systeme und Formen,
// Überhänge (nach unten nur Bett oder 45°), Umriss, Zufallsprobe je Art, Beispiele über den echten Befehl, Bearbeiten.
// Einschwenken der Hakenstifte: Bewegungsplanung in der Seitenansicht (Breitensuche über Drehung um X und Verschiebung,
// Platte mit Löchern und Wand dahinter) aus den Bausteinen des Plans, Gegenprobe der alten Form; im Kern der gefundene
// Weg mit den echten Körpern nachgefahren. Dazu Teil-Cache-Schlüssel (Paare im selben Cache), Freigabe der Zwischenkörper,
// Seite der Senkung, Schraubenzugang, Kopplung im Dialog.
// Druck: Stützbarkeit Schicht für Schicht aus dem Dreiecksnetz des gebauten Körpers (jede Schicht höchstens 45° über
// der darunter; die eine Ausnahme – die Unterkante der Hakenstifte – nennt der Plan mit dem Maß, das die Schichten
// zeigen und eine geschlossene Formel ergibt) und der Halt, für den diese Kante waagrecht bleibt (Bewegungsplanung:
// mit höchstens 15° Schwenk kein Weg heraus; mit einer 45°-Schräge ab der Rückwand schon unter 12°).
// node scripts/lochwand-test.ts [--rein] [--nur=Muster] [--kern=nativ]
//   --rein: nur die reinen Tests (ohne Kern) · --nur=Muster: nur Tests, deren Name auf den regulären Ausdruck passt
//   (für Gegenproben; ein Test, der auf einem früheren aufbaut – der Weg mit den echten Körpern –, braucht ihn mit)
import assert from "node:assert/strict";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import type { BauErgebnis, BauOptionen } from "../src/erzeuger/typen.ts";
import type { SkriptAntwort } from "../src/fern/protokoll.ts";
import type { Art, Handle, Info, KernV2, Netz, Vec3 } from "../src/kern2/protokoll.ts";
import type { ZellPlan } from "../src/plugins/bruecke.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

// Das Plugin (eine Datei ohne Importe) als Modul – die Formen hier geben seinen reinen Funktionen Typen
type P2 = [number, number];
type Werte = { system: string; breite: number; hoehe: number; staerke: number; rand: number; lochspiel: number; schrauben: string; abstand: number; kachelBreite: number; kachelHoehe: number };
interface Gitter { erstX: number; nx: number; px: number; erstY: number; ny: number; py: number; versatz: number | null }
interface Loch { art: "langloch" | "vierkant" | "rund"; breite: number; tiefe: number; radius: number }
interface Schraube { name: string; bohrung: number; kopf: number; senkTiefe: number; buchse: number }
interface Koerper { schluessel: string; rohling: string; breite: number; hoehe: number; radien: number[]; gitter: Gitter | null; schrauben: P2[]; loecher: number; volumen: number; rohlingVolumen: number }
interface Kachel { rolle: string; name: string; koerper: number; gedreht: boolean; anordnung: number[] }
interface Plan { art: "platte"; system: string; staerke: number; abstand: number; fase: number; loch: Loch | null; schraube: Schraube | null; rand: P2; radius: number; koerper: Koerper[]; kacheln: Kachel[]; huelle: { min: Vec3; max: Vec3 }; volumen: number; schnitte: number; vorschau: "voll" | "umriss" }
type Zeile = { name?: string; wert: string };
type Ergebnis = { ok: true; plan: Plan; info: Zeile[]; hinweise: string[] } | { ok: false; fehler: string; feld?: string };
interface Achse { n: number; teilung: number; erste: number; rand: number; laenge: number }
interface Beispiel { antworten: SkriptAntwort[]; ergebnis: string; erwartet: { neu: number; volumen: number; min: Vec3; max: Vec3 } }
type Ueberlagerung = { hinweis?: string; verstecken?: string[]; felder?: Record<string, { name?: string; min?: number; max?: number }> };
const LW = (await import("../plugins/lochwand/plugin.js" as string)) as {
  lochwandPlanen(p: object): Ergebnis;
  lochwandFragen(p: object): Ueberlagerung;
  lochwandVorgaben(): Werte;
  lochPositionen(g: Gitter): P2[];
  lochAnzahl(g: Gitter): number;
  lochAbstand(l: Loch, dx: number, dy: number): number;
  achse(l: number, rand: number, teilung: number): Achse;
  teilen(a: Achse, max: number): { ok: true; stuecke: { von: number; anzahl: number; a: number; b: number }[] } | { ok: false; mindestens: number };
  leisteRuecken(s: string): number;
  LOCHWAND_BEISPIELE: readonly Beispiel[];
  LOCHWAND_HILFE: { ablauf: string[]; hinweise: string[] };
  PLATTE_HINWEIS: string;
  LEISTE_HINWEIS: string;
  LEISTE: { staerkeMin: number; oben: number; ruecken: number; hoehe: number; staerke: number; hoeheMax: number };
  SCHRAUBEN: Record<"m4" | "m5", { name: string; bohrung: number; kopf: number; buchse: number }>;
  SCHRAUBSTEG: number;
  PLATZ_HINTEN: Record<"schlitz" | "vierkant38" | "rund25", number>;
  DUENN_MIN: number;
  ARTEN: { platte: string; haken: string; becher: string; ablage: string };
  // Stufe 2: Halter
  HALTER_ARTEN: readonly HArt[];
  HALTER_SYSTEME: readonly string[];
  HALTER_FELDER: Record<"gemeinsam" | HArt, readonly { id: string; name: string; min: number; max: number }[]>;
  HALTER_FORMEN: Record<"haken" | "becher", readonly string[]>;
  HALTER_BEISPIELE: Record<HArt, readonly Beispiel[]>;
  HALTER_HILFE: Record<HArt, { ablauf: string[]; hinweise: string[] }>;
  HALTER_HINWEISE: Record<HArt, string>;
  HALTER_DRUCK: string;
  KLEMMFUSS: { zinke: number; haken: number; rampe: number; hoehe: number; teilung: number; plattenMax: number; oben: number };
  STIFT: { haken: Record<"vierkant38" | "rund25", number>; steg: number; stegMax: number; ueber: number; ueberMax: number; flach: number; luft: number; plattenMax: Record<"vierkant38" | "rund25", number> };
  HALTER_SCHRAUBE: { bohrung: number; kopf: number; senkTiefe: number; kernloch: number; zone: number };
  HALTER_UEBERLAPP: number;
  HALTER_VORSCHAU: number;
  halterVorgaben(art: HArt): HWerte;
  halterPlanen(art: HArt, p: object): HErgebnis;
  halterFragen(art: HArt, p: object): Ueberlagerung & { felder?: Record<string, { name?: string; min?: number; max?: number }> };
  halterRaster(system: string): { x: number; y: number; breite: number };
  klemmfussVolumen(k: Klemmfuss, gefast: boolean): number;
  stiftBausteine(s: Stifte): { stuetz: Ansicht; raute: Ansicht; steg: Quader; fase: Profil };
  // Bauen über die Kern-API des Plugins (für den protokollierenden Ersatz-Kern)
  lochwandTeile(kern: unknown, plan: Plan, o: object): Promise<{ teile: { handle: number }[] }>;
  lochwandUmriss(kern: unknown, plan: Plan, o: object): Promise<{ teile: { handle: number }[] }>;
  halterTeile(kern: unknown, plan: HPlan, o: object): Promise<{ teile: { handle: number }[] }>;
  halterUmriss(kern: unknown, plan: HPlan, o: object): Promise<{ teile: { handle: number }[] }>;
};
// Bausteine des Halters (Wandkoordinaten): Profil (z, y) längs X, Quader, Zylinder senkrecht, Ansicht (x, y) längs −Z
interface Profil { art: "profil"; x0: number; x1: number; punkte: P2[] }
interface Quader { art: "quader"; min: Vec3; max: Vec3 }
interface Zylinder { art: "zylinder"; x: number; z: number; radius: number; y0: number; y1: number }
interface Ansicht { art: "ansicht"; z0: number; z1: number; punkte: P2[] }
type Baustein = Profil | Quader | Zylinder | Ansicht;
type HArt = "haken" | "becher" | "ablage";
type HWerte = Record<string, number | string | boolean>;
interface Klemmfuss { art: "klemmfuss"; zinke: number; haken: number; rampe: number; hoehe: number; breite: number; spalt: number; a: number; laenge: number; spalten: number; reihen: number; fuesse: P2[] }
interface Stifte { art: "stifte"; loch: "vierkant" | "rund"; lochmass: number; raute: number; rauteH: number; flach: number; luft: number; t: number; spiel: number; hakenY: number; steg: number; stegBreite: number; ueber: number; fase: number; frei: number; teilung: number; abstandY: number; spalten: number; stuetzen: P2[]; haken: P2[] }
interface Schrauben { art: "schrauben"; bohrung: number; kopf: number; senkTiefe: number; stellen: P2[] }
interface HTeil { rolle: string; name: string; koerper: "halter" | "gegenleiste"; anordnung: number[]; volumen: number; rohlingVolumen: number; huelle: { min: Vec3; max: Vec3 } }
interface HPlan {
  art: HArt; system: string; plattenstaerke: number; spiel: number; form: string | null;
  rueckwand: { breite: number; hoehe: number; staerke: number };
  bausteine: { plus: Baustein[]; minus: Baustein[] };
  aufnahme: Klemmfuss | Stifte | Schrauben;
  gegenleiste: null | { breite: number; tiefe: number; zone: number; profil: P2[]; loecher: P2[]; kernloch: number; volumen: number; rohlingVolumen: number; laenge: number };
  teile: HTeil[]; huelle: { min: Vec3; max: Vec3 }; volumen: number; elemente: number; vorschau: "voll" | "umriss";
}
type HErgebnis = { ok: true; plan: HPlan; info: Zeile[]; hinweise: string[] } | { ok: false; fehler: string; feld?: string };
const { lochwandPlanen, lochwandFragen, lochwandVorgaben, lochPositionen, lochAnzahl, lochAbstand, achse, teilen, leisteRuecken, LOCHWAND_BEISPIELE, LOCHWAND_HILFE } = LW;
const { halterPlanen, halterFragen, halterVorgaben, HALTER_ARTEN, HALTER_BEISPIELE } = LW;

let n = 0;
const NUR = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const nurMuster = NUR ? new RegExp(NUR) : null;
const test = async (name: string, f: () => unknown | Promise<unknown>) => {
  if (nurMuster && !nurMuster.test(name)) return;
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, abs = 1e-6, rel = 1e-9, text = "") => assert.ok(Math.abs(ist - soll) <= Math.max(abs, Math.abs(soll) * rel), `${text}${ist} statt ${soll}`);
const w = (x: Partial<Werte> = {}): Werte => ({ ...lochwandVorgaben(), ...x });
function plan(x: Partial<Werte> = {}): Extract<Ergebnis, { ok: true }> {
  const r = lochwandPlanen(w(x));
  assert.ok(r.ok, r.ok ? "" : `${r.fehler} (${r.feld})`);
  return r;
}
function fehlt(x: Partial<Werte> | object, feld: string, muster?: RegExp) {
  const r = lochwandPlanen({ ...lochwandVorgaben(), ...x });
  assert.ok(!r.ok, `${JSON.stringify(x)} sollte abgelehnt werden`);
  if (!r.ok) {
    assert.equal(r.feld, feld, `${JSON.stringify(x)}: ${r.fehler}`);
    if (muster) assert.match(r.fehler, muster);
  }
}
// Zufall seed-fest (mulberry32) – für die reinen Proben und die Zufallsproben im Kern
function zufall(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ganz3 = (v: number) => (Math.round(v * 1000) / 1000 + 0).toFixed(3); // −0 → 0
const schl = (p: P2 | Vec3) => `${ganz3(p[0])}|${ganz3(p[1])}`;
const menge = (ps: readonly (P2 | Vec3)[]) => [...new Set(ps.map(schl))].sort();
// Welt-Lage einer Stelle eines Kachel-Körpers (das Teil kann um 180° gedreht liegen)
const welt = (k: Kachel, p: P2): P2 => {
  const q = anwenden(k.anordnung, [p[0], p[1], 0]);
  return [q[0], q[1]];
};

// ── Unabhängige Sollwerte ─────────────────────────────────────────────────────────────────────────────────────

// Lochmaße mit Spiel s, Teilung und Belegung nach der Beschreibung der Systeme (nicht aus dem Plugin)
const SOLL = {
  schlitz: (s: number) => ({ b: 5 + s, l: 15 + s, p: 20, versetzt: true, flaeche: Math.PI * ((5 + s) / 2) ** 2 + (5 + s) * 10 }),
  vierkant38: (s: number) => ({ b: 10 + s, l: 10 + s, p: 38, versetzt: false, flaeche: (10 + s) ** 2 }),
  rund25: (s: number) => ({ b: 6.35 + s, l: 6.35 + s, p: 25.4, versetzt: false, flaeche: Math.PI * ((6.35 + s) / 2) ** 2 }),
};
type PlattenSystem = keyof typeof SOLL;
// Lochmitten der ganzen Platte: mittig, Rand mindestens max(rand, halbes Loch + 2), Schlitze im Schachbrett
// (Spalten alle 20, in der Spalte alle 40, jede zweite um 20 versetzt – die unterste linke Stelle belegt)
function sollLoecher(x: Werte): { ps: P2[]; nx: number; ny: number; randX: number; randY: number } {
  const d = SOLL[x.system as PlattenSystem](x.lochspiel);
  const mx = Math.max(x.rand, d.b / 2 + 2), my = Math.max(x.rand, d.l / 2 + 2);
  const nx = Math.floor((x.breite - 2 * mx) / d.p + 1e-9) + 1, ny = Math.floor((x.hoehe - 2 * my) / d.p + 1e-9) + 1;
  const x0 = (-(nx - 1) * d.p) / 2, y0 = (-(ny - 1) * d.p) / 2;
  const ps: P2[] = [];
  for (let i = 0; i < nx; i++) {
    const start = d.versetzt ? (i % 2) * d.p : 0;
    for (let y = y0 + start; y <= -y0 + 1e-9; y += d.versetzt ? 2 * d.p : d.p) ps.push([x0 + i * d.p, y]);
  }
  return { ps, nx, ny, randX: (x.breite - (nx - 1) * d.p) / 2, randY: (x.hoehe - (ny - 1) * d.p) / 2 };
}
// Senkloch: Bohrung über die Länge + Kegelstumpf (Senkung 90°) über der Bohrung
const senk = (d: number, D: number, laenge: number) => {
  const r = d / 2, R = D / 2, s = R - r;
  return Math.PI * r * r * laenge + ((Math.PI * s) / 3) * (R * R + R * r + r * r) - Math.PI * r * r * s;
};
const ISO = { m4: { d: 4.5, D: 9.4, buchse: 12 }, m5: { d: 5.5, D: 10.4, buchse: 13 } }; // ISO 273 mittel / ISO 15065
const ecke = (r: number) => (1 - Math.PI / 4) * r * r;

// ── 1. rein ──────────────────────────────────────────────────────────────────────────────────────────────────

await test("Vorgabe: Schlitzplatte 240 × 200 × 5 – 12 Spalten, 60 Schlitze nach der Regel, mittig, 4 Senklöcher mit 5 mm Abstandshaltern, V analytisch", () => {
  const r = plan();
  const p = r.plan;
  assert.deepEqual([p.kacheln.length, p.koerper.length, p.system, p.vorschau], [1, 1, "schlitz", "voll"]);
  const k = p.koerper[0];
  assert.deepEqual(k.gitter, { erstX: -110, nx: 12, px: 20, erstY: -90, ny: 10, py: 20, versatz: 0 });
  const soll = sollLoecher(w());
  assert.deepEqual([soll.nx, soll.ny, soll.ps.length], [12, 10, 60]);
  assert.deepEqual(menge(lochPositionen(k.gitter!)), menge(soll.ps), "Schlitze nach der Regel 20/40 versetzt");
  // jede Spalte 5 Schlitze im Abstand 40, Nachbarspalten um 20 versetzt
  const spalte = (x: number) => soll.ps.filter((q) => Math.abs(q[0] - x) < 1e-9).map((q) => q[1]);
  assert.deepEqual(spalte(-110), [-90, -50, -10, 30, 70]);
  assert.deepEqual(spalte(-90), [-70, -30, 10, 50, 90]);
  // mittig: Schwerpunkt der Schlitze im Ursprung, Lochmitte bis Kante genau 10
  nahe(soll.ps.reduce((s, q) => s + q[0], 0), 0, 1e-9);
  nahe(soll.ps.reduce((s, q) => s + q[1], 0), 0, 1e-9);
  assert.deepEqual(p.rand, [10, 10]);
  assert.deepEqual(p.loch, { art: "langloch", breite: 5.2, tiefe: 15.2, radius: 2.6 });
  // Senklöcher auf den freien Plätzen nächst den Ecken (Lücken des Schachbretts), Senkung voll (Platte 5 > 2,45 + 1),
  // Abstandshalter Ø 13 × 5 hinten (die Vorgabe-Platte nimmt die eigenen Halter auf: Klemmfüße reichen 2,2 dahinter)
  assert.deepEqual(k.schrauben, [[-90, -90], [110, -90], [-110, 90], [90, 90]]);
  assert.deepEqual(p.schraube, { name: "5 mm", bohrung: 5.5, kopf: 10.4, senkTiefe: 2.45, buchse: 13 });
  assert.deepEqual([p.radius, k.radien, p.abstand], [8, [8, 8, 8, 8], 5]);
  // V = (Platte mit Eckradius 8 − 60 Langlöcher) · 5 + 4 Abstandshalter − 4 Senklöcher durch Platte und Halter (10)
  const v = (240 * 200 - 4 * ecke(8)) * 5 + 4 * Math.PI * 6.5 ** 2 * 5 - 60 * (Math.PI * 2.6 ** 2 + 5.2 * 10) * 5 - 4 * senk(5.5, 10.4, 10);
  nahe(p.volumen, v, 1e-6);
  nahe(v, 219189.441, 1e-3);
  assert.deepEqual(p.huelle, { min: [-120, -100, 0], max: [120, 100, 10] });
  assert.ok(r.info.some((i) => i.name === "Raster" && /^60 Schlitze 5,2 × 15,2 in 12 Spalten/.test(i.wert)), JSON.stringify(r.info));
  assert.ok(r.info.some((i) => i.name === "Platte" && i.wert === "240 × 200 × 5 mm + Abstandshalter 5 mm"));
  assert.ok(r.info.some((i) => i.name === "Schrauben" && /^4 × Senkkopf 5 mm: Loch Ø 5,5, Senkung Ø 10,4, Abstandshalter Ø 13$/.test(i.wert)));
  assert.ok(r.info.some((i) => i.name === "Material" && /^219,19 cm³ · ≈ 272 g PLA/.test(i.wert)), "Masse PLA bei 1,24 g/cm³");
  assert.ok(r.info.some((i) => /keine Verbindung zu IKEA/.test(i.wert)));
  assert.deepEqual(r.hinweise, []);
});

await test("Vergleichsplatte 240 × 200 × 5 nach dem Lochbild: mit Rand 20 genau ihr Raster – 11 Spalten, 50 Schlitze bei x 20 … 220", () => {
  const k = plan({ rand: 20 }).plan.koerper[0];
  // aus der SCAD-Datei: Spalten x = 20, 40 … 220; ungerade Spalten (20, 60 …) y = 20, 60 … 180, gerade (40, 80 …) y = 40 … 160
  const scad: P2[] = [];
  for (let x = 20; x <= 220; x += 20) for (let y = x % 40 === 20 ? 20 : 40; y <= 180; y += 40) scad.push([x - 120, y - 100]);
  assert.equal(scad.length, 50);
  assert.deepEqual(menge(lochPositionen(k.gitter!)), menge(scad));
  assert.deepEqual(plan({ rand: 20 }).plan.rand, [20, 20]);
});

await test("Vierkant 38 und Rund 1 Zoll: Lochzahl, Teilung, Rand und V analytisch", () => {
  for (const [system, nx, ny, x0, y0, rx, ry] of [["vierkant38", 6, 5, -95, -76, 25, 24], ["rund25", 9, 8, -101.6, -88.9, 18.4, 11.1]] as const) {
    const x = w({ system });
    const r = plan(x).plan, k = r.koerper[0];
    const soll = sollLoecher(x);
    assert.deepEqual([soll.nx, soll.ny], [nx, ny]);
    assert.deepEqual([k.gitter!.nx, k.gitter!.ny, k.gitter!.versatz], [nx, ny, null]);
    nahe(k.gitter!.erstX, x0, 1e-9);
    nahe(k.gitter!.erstY, y0, 1e-9);
    assert.deepEqual(menge(lochPositionen(k.gitter!)), menge(soll.ps));
    nahe(r.rand[0], rx, 1e-9);
    nahe(r.rand[1], ry, 1e-9);
    const d = SOLL[system](0.2);
    nahe(r.volumen, (240 * 200 - 4 * ecke(8)) * 5 + 4 * Math.PI * 6.5 ** 2 * 5 - nx * ny * d.flaeche * 5 - k.schrauben.length * senk(5.5, 10.4, 10), 1e-6);
    assert.equal(k.schrauben.length, 4);
  }
  // Lochmaße mit Spiel: Vierkant 10,2 × 10,2, Rund Ø 6,55 (¼ Zoll + 0,2)
  assert.deepEqual(plan({ system: "vierkant38" }).plan.loch, { art: "vierkant", breite: 10.2, tiefe: 10.2, radius: 0 });
  assert.deepEqual(plan({ system: "rund25" }).plan.loch, { art: "rund", breite: 6.55, tiefe: 6.55, radius: 3.275 });
});

await test("Lochspiel: Schlitz (5 + s) × (15 + s) als Langloch (zwei Halbkreise im Abstand 10), Vierkant und Rund wachsen um s", () => {
  for (const s of [0, 0.35, 0.6]) {
    const l = plan({ lochspiel: s }).plan.loch!;
    nahe(l.breite, 5 + s, 1e-12);
    nahe(l.tiefe, 15 + s, 1e-12);
    nahe(l.radius, (5 + s) / 2, 1e-12);
    // Langloch: Abstand der Halbkreis-Mitten bleibt 10; Rand des Lochs aus lochAbstand
    nahe(lochAbstand(l, 0, 5 + (5 + s) / 2), 0, 1e-12);
    nahe(lochAbstand(l, (5 + s) / 2, 0), 0, 1e-12);
    nahe(lochAbstand(l, 0, 0), -(5 + s) / 2, 1e-12);
  }
  const v = plan({ system: "vierkant38", lochspiel: 0.6 }).plan.loch!;
  nahe(lochAbstand(v, 5.3 + 3, 5.3 + 4), 5, 1e-12);
});

await test("Rand: unter 2 mm Steg angehoben (Hinweis), Raster bleibt im Rand; zu großer Rand → fw.fehler(rand)", () => {
  const r = plan({ rand: 3 });
  assert.deepEqual(r.plan.rand, [10, 10], "240 × 200 bleibt 12 × 10 – das Raster rückt nicht an die Kante");
  assert.ok(r.hinweise.some((h) => h === "Rand auf 4,6 / 9,6 mm (links-rechts / oben-unten) angehoben – 2 mm Steg zur Kante"), JSON.stringify(r.hinweise));
  // 230 breit: (230 − 9,2)/20 → 12 Spalten, Rand 5 statt 10 – der Steg zur Kante bleibt ≥ 2
  const s = plan({ rand: 3, breite: 230 }).plan;
  nahe(s.rand[0], 5, 1e-9);
  assert.ok(s.rand[0] - 2.6 >= 2 - 1e-9);
  const v = plan({ system: "vierkant38", rand: 3 });
  assert.ok(v.hinweise.some((h) => /^Rand auf 7,1 mm angehoben/.test(h)), JSON.stringify(v.hinweise));
  assert.ok(plan({ system: "rund25", rand: 5 }).hinweise.some((h) => /^Rand auf 5,28 mm angehoben/.test(h)));
  assert.deepEqual(plan({ rand: 12 }).hinweise, []);
  fehlt({ breite: 40, rand: 30 }, "rand", /kein Loch/);
  fehlt({ hoehe: 40, rand: 25 }, "rand", /bei 40 mm Höhe/);
  // jede Lochmitte mindestens `rand` von der Kante, jede Lochkante mindestens 2 mm
  for (const x of [w({ rand: 17 }), w({ system: "vierkant38", rand: 31 }), w({ system: "rund25", rand: 4, lochspiel: 0.6 })]) {
    const p = plan(x).plan, k = p.koerper[0], l = p.loch!;
    for (const [px, py] of lochPositionen(k.gitter!)) {
      assert.ok(x.breite / 2 - Math.abs(px) >= x.rand - 1e-9 && x.hoehe / 2 - Math.abs(py) >= x.rand - 1e-9);
      assert.ok(x.breite / 2 - Math.abs(px) - l.breite / 2 >= 2 - 1e-9 && x.hoehe / 2 - Math.abs(py) - l.tiefe / 2 >= 2 - 1e-9);
    }
  }
});

// Kachelungen zum Prüfen: [Werte, Kacheln, verschiedene Körper]
const KACHELUNGEN: [Partial<Werte>, number, number][] = [
  [{ breite: 480 }, 2, 1],
  [{ breite: 600, hoehe: 400 }, 6, 3],
  [{ breite: 1000, hoehe: 600, kachelBreite: 260, kachelHoehe: 210 }, 12, 0],
  [{ system: "vierkant38", breite: 1000, hoehe: 500, kachelBreite: 300, kachelHoehe: 300 }, 8, 0],
  [{ system: "rund25", breite: 777, hoehe: 333, kachelBreite: 200, kachelHoehe: 150, abstand: 12 }, 0, 0],
  [{ system: "rund25", breite: 520, abstand: 10, schrauben: "m4", kachelBreite: 260 }, 2, 1],
  [{ breite: 2000, hoehe: 2000, kachelBreite: 600, kachelHoehe: 600, rand: 50 }, 16, 0],
];
await test("Kacheln gehen im Raster auf: Schnitte mittig zwischen Lochreihen, kein Loch zerschnitten, Stücke ≤ Kachelmaß, Löcher = ganze Platte", () => {
  for (const [x, anzahl, koerper] of KACHELUNGEN) {
    const werte = w(x);
    const p = plan(werte).plan;
    if (anzahl) assert.equal(p.kacheln.length, anzahl, JSON.stringify(x));
    if (koerper) assert.equal(p.koerper.length, koerper, `${JSON.stringify(x)}: gleiche (auch gedrehte) Kacheln = ein Körper`);
    assert.ok(p.koerper.length <= p.kacheln.length, JSON.stringify(x));
    const alle: P2[] = [];
    let flaeche = 0;
    const l = p.loch!;
    for (const k of p.kacheln) {
      const b = p.koerper[k.koerper];
      assert.ok(b.breite <= werte.kachelBreite + 1e-9 && b.hoehe <= werte.kachelHoehe + 1e-9, `${k.rolle}: ${b.breite} × ${b.hoehe}`);
      flaeche += b.breite * b.hoehe;
      // jedes Loch ganz in seiner Kachel, Steg zur Kachelkante ≥ 2 (auch an den Schnitten)
      for (const [px, py] of lochPositionen(b.gitter!)) {
        assert.ok(b.breite / 2 - Math.abs(px) - l.breite / 2 >= 2 - 1e-9, `${k.rolle}: Loch bei x ${px} zerschnitten`);
        assert.ok(b.hoehe / 2 - Math.abs(py) - l.tiefe / 2 >= 2 - 1e-9, `${k.rolle}: Loch bei y ${py} zerschnitten`);
        alle.push(welt(k, [px, py]));
      }
      // runde Ecken nur an den Außenecken der Platte
      const ecken = b.radien.filter((r) => r > 0).length;
      assert.ok(ecken <= (p.kacheln.length === 1 ? 4 : 2));
    }
    nahe(flaeche, werte.breite * werte.hoehe, 1e-6, 0, "Kacheln decken die Platte: ");
    assert.deepEqual(menge(alle), menge(sollLoecher(werte).ps), `${JSON.stringify(x)}: Löcher aller Kacheln = Raster der ganzen Platte`);
    assert.equal(alle.length, sollLoecher(werte).ps.length, "kein Loch doppelt");
    // Hülle der Kacheln = Platte, mittig
    const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
    for (const k of p.kacheln) {
      const b = p.koerper[k.koerper];
      for (const q of [welt(k, [-b.breite / 2, -b.hoehe / 2]), welt(k, [b.breite / 2, b.hoehe / 2])]) for (const a of [0, 1]) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
    }
    for (const a of [0, 1]) {
      nahe(min[a], -[werte.breite, werte.hoehe][a] / 2, 1e-9);
      nahe(max[a], [werte.breite, werte.hoehe][a] / 2, 1e-9);
    }
  }
  // 480 × 200 in zwei Kacheln 240 × 200: ein Körper, die linke Kachel liegt um 180° gedreht
  const zwei = plan({ breite: 480 }).plan;
  assert.deepEqual(zwei.kacheln.map((k) => [k.rolle, k.koerper, k.gedreht, k.anordnung[0], k.anordnung[12]]), [["kachel-1", 0, true, -1, -120], ["kachel-2", 0, false, 1, 120]]);
  assert.deepEqual(zwei.koerper[0].radien, [0, 8, 8, 0]);
  // teilen: so wenige Stücke wie möglich, gleich groß; zu kleine Kachel → mindestens
  const t = teilen(achse(500, 10, 20), 240);
  assert.ok(t.ok && t.stuecke.map((s) => s.anzahl).join() === "8,9,8" && t.stuecke.map((s) => (s.b - s.a).toFixed(3)).join() === "160.000,180.000,160.000", JSON.stringify(t));
  assert.deepEqual(teilen(achse(300, 50, 38), 60), { ok: false, mindestens: 74 });
});

await test("Kachel zu klein → fw.fehler(kachelBreite/kachelHoehe) mit Mindestmaß", () => {
  fehlt({ system: "vierkant38", breite: 300, rand: 50, kachelBreite: 60 }, "kachelBreite", /mindestens 74 mm/);
  fehlt({ system: "vierkant38", hoehe: 300, rand: 50, kachelHoehe: 60 }, "kachelHoehe", /mindestens 74 mm/);
  // eine einzige Lochspalte lässt sich nicht teilen
  fehlt({ system: "vierkant38", breite: 100, rand: 45, kachelBreite: 60 }, "kachelBreite", /mindestens 100 mm/);
});

await test("Senklöcher: auf freien Plätzen (Steg ≥ 2 zu jedem Loch), Abstand zur Kante, Ecken + etwa alle 200 mm, nie auf Löchern", () => {
  const faelle: Partial<Werte>[] = [{}, { system: "vierkant38" }, { system: "rund25" }, { abstand: 15 }, { schrauben: "m4", system: "rund25", lochspiel: 0.6, abstand: 40 }, ...KACHELUNGEN.map((k) => k[0]), { system: "rund25", breite: 600, hoehe: 600, kachelBreite: 600, kachelHoehe: 600 }, { breite: 40, hoehe: 40 }];
  for (const x of faelle) {
    const werte = w(x);
    const p = plan(werte).plan, l = p.loch!, iso = ISO[werte.schrauben as "m4" | "m5"];
    const ab = p.abstand > 0;
    const kante = Math.max(werte.rand, iso.D / 2 + 2, ab ? iso.buchse / 2 : 0), frei = 2 + Math.max(iso.D / 2, ab ? iso.buchse / 2 : 0);
    for (const k of p.kacheln) {
      const b = p.koerper[k.koerper];
      assert.ok(b.schrauben.length >= (b.breite >= 100 && b.hoehe >= 100 ? 4 : 1), `${JSON.stringify(x)} ${k.rolle}: ${b.schrauben.length} Senklöcher`);
      for (const [sx, sy] of b.schrauben) {
        assert.ok(b.breite / 2 - Math.abs(sx) >= kante - 1e-9 && b.hoehe / 2 - Math.abs(sy) >= kante - 1e-9, `${JSON.stringify(x)}: Senkloch ${sx},${sy} zu nah an der Kante`);
        for (const [px, py] of lochPositionen(b.gitter!)) assert.ok(lochAbstand(l, sx - px, sy - py) >= frei - 1e-9, `${JSON.stringify(x)}: Senkloch ${sx},${sy} zu nah am Loch ${px},${py}`);
      }
    }
  }
  // große Kachel 600 × 600: Senklöcher selbst im Raster 4 × 4 (etwa alle 200 mm, Nachbarn 150 … 250 auseinander)
  for (const system of ["rund25", "vierkant38", "schlitz"] as const) {
    const g = plan({ system, breite: 600, hoehe: 600, kachelBreite: 600, kachelHoehe: 600 }).plan.koerper[0].schrauben;
    assert.equal(g.length, 16, system);
    for (const a of [0, 1]) {
      const vs = [...new Set(g.map((q) => q[a]))].sort((p, q) => p - q);
      // im Schlitzraster liegen die Lücken im Schachbrett – dort darf ein Senkloch eine Rasterstelle (20) daneben sitzen
      if (system !== "schlitz") assert.equal(vs.length, 4, `${system}: Senklöcher im Raster (${a ? "Y" : "X"}) ${JSON.stringify(vs)}`);
      const z = [vs[0], ...vs.slice(1).filter((v, i) => v - vs[i] > 20 + 1e-9)];
      assert.equal(z.length, 4, `${system}: ${JSON.stringify(vs)}`);
      for (let i = 1; i < z.length; i++) assert.ok(z[i] - z[i - 1] <= 250 && z[i] - z[i - 1] >= 140, `${system}: ${JSON.stringify(vs)}`);
    }
  }
  // Platte mit einem einzigen Schlitz: kein freier Platz → Hinweis statt Fehler
  const eng = plan({ breite: 40, hoehe: 40, rand: 15 });
  assert.equal(eng.plan.koerper[0].schrauben.length, 0);
  assert.ok(eng.hinweise.some((h) => /^Kein Platz für Senklöcher/.test(h)), JSON.stringify(eng.hinweise));
  assert.deepEqual(plan({ schrauben: "keine" }).plan.koerper[0].schrauben, []);
});

await test("Senkung und Abstandshalter: dünne Platte ohne Abstand kürzt die Senkung (Hinweis), Abstandshalter tragen sie; V analytisch", () => {
  const d = plan({ staerke: 2, abstand: 0 });
  assert.deepEqual(d.plan.schraube, { name: "5 mm", bohrung: 5.5, kopf: 7.5, senkTiefe: 1, buchse: 0 });
  assert.ok(d.hinweise.includes("Senkung auf 1 mm gekürzt – der Schraubenkopf steht 1,45 mm vor"), JSON.stringify(d.hinweise));
  // mit 5 mm Abstand reicht die Länge: volle Senkung, Bohrung durch Platte und Buchse
  const a = plan({ staerke: 2, abstand: 5 }).plan;
  assert.deepEqual(a.schraube, { name: "5 mm", bohrung: 5.5, kopf: 10.4, senkTiefe: 2.45, buchse: 13 });
  assert.deepEqual(a.huelle.max, [120, 100, 7]);
  const k = a.koerper[0];
  nahe(a.volumen, (240 * 200 - 4 * ecke(8)) * 2 + 4 * Math.PI * 6.5 ** 2 * 5 - 60 * SOLL.schlitz(0.2).flaeche * 2 - 4 * senk(5.5, 10.4, 7), 1e-6);
  nahe(k.rohlingVolumen, (240 * 200 - 4 * ecke(8)) * 2 + 4 * Math.PI * 6.5 ** 2 * 5, 1e-6);
  // M4 mit Abstand 40: Buchse Ø 12, Senkung Ø 9,4
  const m4 = plan({ schrauben: "m4", abstand: 40 }).plan;
  assert.deepEqual([m4.schraube!.kopf, m4.schraube!.buchse, m4.huelle.max[2]], [9.4, 12, 45]);
  // ohne Schrauben gibt es keinen Abstand (der Wert bleibt gespeichert, wirkt aber nicht)
  assert.deepEqual([plan({ schrauben: "keine", abstand: 20 }).plan.abstand, plan({ schrauben: "keine", abstand: 20 }).plan.huelle.max[2]], [0, 5]);
});

await test("Französische Leiste: 45°-Fase oben an der Wandseite, gleiche Stücke ohne Drehung, Senklöcher unter der Fase, V analytisch", () => {
  const r = plan({ system: "leiste", breite: 480, hoehe: 60, staerke: 12, rand: 20, kachelBreite: 240 });
  const p = r.plan;
  assert.deepEqual([p.kacheln.length, p.koerper.length, p.fase, p.loch, p.radius, p.vorschau], [2, 1, 11, null, 0, "voll"]);
  assert.deepEqual(p.kacheln.map((k) => [k.koerper, k.gedreht, k.anordnung[0], k.anordnung[12]]), [[0, false, 1, -120], [0, false, 1, 120]]);
  const k = p.koerper[0];
  assert.deepEqual(k.schrauben, [[-100, -5.5], [100, -5.5]], "Rand 20 vom Stückende, mittig in der Wandseite (−30 … 19)");
  // Profil: H · t − Fase²/2 (Fase 45° über die Tiefe bis auf 1 mm), je Stück 240 lang, 2 Senklöcher durch 12 mm
  nahe(p.volumen, 2 * (240 * (60 * 12 - 11 ** 2 / 2) - 2 * senk(5.5, 10.4, 12)), 1e-6);
  assert.deepEqual(p.huelle, { min: [-240, -30, 0], max: [240, 30, 12] });
  assert.ok(r.info.some((i) => i.name === "Leiste" && i.wert === "480 × 60 × 12 mm, Fase 45° 11 mm oben an der Wandseite"));
  // lange Leiste: 2000 bei Stücken bis 240 → 9 gleiche à 222,2
  const lang = plan({ system: "leiste", breite: 2000, hoehe: 60, staerke: 12, kachelBreite: 240 }).plan;
  assert.equal(lang.kacheln.length, 9);
  nahe(lang.koerper[0].breite, 2000 / 9, 1e-9);
  // Grenzen: Stärke ≥ 6, Wandseite unter der Fase ≥ Senkkopf + 2 · 2 (ohne Schrauben ≥ 10)
  fehlt({ system: "leiste", staerke: 5 }, "staerke", /mindestens 6 mm/);
  fehlt({ system: "leiste", staerke: 30, hoehe: 40 }, "hoehe", /mindestens 43,4 mm hoch/);
  assert.equal(leisteRuecken("m5"), 14.4);
  assert.equal(leisteRuecken("keine"), 10);
  plan({ system: "leiste", staerke: 30, hoehe: 40, schrauben: "keine" });
  plan({ system: "leiste", staerke: 30, hoehe: 43.4 });
  // kurzes Stück (kürzer als zweimal Rand): eine Schraube mittig
  const kurz = plan({ system: "leiste", breite: 60, hoehe: 60, staerke: 12, rand: 40 });
  assert.deepEqual(kurz.plan.koerper[0].schrauben, [[0, -5.5]]);
  assert.ok(kurz.hinweise.some((h) => /eine Schraube in der Mitte/.test(h)));
  // eine Leiste ist höchstens 200 mm hoch (sonst die Lochplatte) – fw.fehler mit Feld, der Dialog deckelt
  fehlt({ system: "leiste", staerke: 12, hoehe: 200.5 }, "hoehe", /höchstens 200 mm hoch/);
  fehlt({ system: "leiste", staerke: 12, hoehe: 2000, schrauben: "keine" }, "hoehe", /höchstens 200 mm hoch/);
  assert.equal(plan({ system: "leiste", staerke: 12, hoehe: 200 }).plan.huelle.max[1], 100);
});

// Abstand zweier Senklöcher eines Leistenstücks (Mitte zu Mitte), kleinster je Stück
const engsteSchrauben = (k: Koerper) => Math.min(Infinity, ...k.schrauben.slice(1).map((q, i) => q[0] - k.schrauben[i][0]));
await test("Französische Leiste, kurze Stücke: zwei Senklöcher nur mit Senkung + 2 mm Steg dazwischen, sonst eins mittig (Hinweis); V = Plan auch dort", () => {
  // Grenze 2 · Rand + Senkung + Steg: m5 Rand 20 → 40 + 10,4 + 2 = 52,4; m4 Rand 20 → 51,4
  for (const [schrauben, kopf] of [["m5", 10.4], ["m4", 9.4]] as const) {
    const grenze = 2 * 20 + kopf + 2;
    const eins = plan({ system: "leiste", breite: grenze - 0.01, hoehe: 60, staerke: 12, rand: 20, schrauben });
    assert.deepEqual(eins.plan.koerper[0].schrauben, [[0, -5.5]], `${schrauben} knapp unter der Grenze`);
    assert.ok(eins.hinweise.some((h) => h.includes(`ab ${String(grenze).replace(".", ",")} mm`) && /eine Schraube in der Mitte/.test(h)), JSON.stringify(eins.hinweise));
    const zwei = plan({ system: "leiste", breite: grenze, hoehe: 60, staerke: 12, rand: 20, schrauben }).plan.koerper[0];
    assert.equal(zwei.schrauben.length, 2);
    nahe(engsteSchrauben(zwei), kopf + 2, 1e-9, 0, "an der Grenze genau Senkung + Steg: ");
  }
  // die Fälle der Prüfung: 50 lang (zwei bei ±5 hätten sich überlappt), 40,002 (zwei bei ±0,001), Rand 18,9 bei 40,
  // 100 in Stücken bis 60 (zwei Stücke à 50) – je eine Schraube, V = Leiste − ein Senkloch
  for (const x of [{ breite: 50 }, { breite: 40.002 }, { breite: 40, rand: 18.9 }, { breite: 100, kachelBreite: 60 }, { breite: 44, schrauben: "m4" }]) {
    const p = plan({ system: "leiste", hoehe: 60, staerke: 12, rand: 20, ...x }).plan;
    const L = p.koerper[0].breite;
    assert.equal(p.koerper[0].schrauben.length, 1, JSON.stringify(x));
    const s = x.schrauben === "m4" ? ISO.m4 : ISO.m5;
    nahe(p.koerper[0].volumen, L * (60 * 12 - 11 ** 2 / 2) - senk(s.d, s.D, 12), 1e-6, 0, `${JSON.stringify(x)}: `);
  }
  // reine Probe über viele Leisten: zwei Senklöcher eines Stücks liegen immer mindestens Senkung + Steg auseinander
  const z = zufall(0x5e7c);
  let mehrere = 0;
  for (let i = 0; i < 4000; i++) {
    const schrauben = z() < 0.5 ? "m4" : "m5";
    const r = lochwandPlanen(w({ system: "leiste", schrauben, breite: 40 + z() * 1960, hoehe: 60, staerke: 12, rand: 3 + z() * 47, kachelBreite: 60 + z() * 540 }));
    if (!r.ok) continue;
    const k = r.plan.koerper[0];
    if (k.schrauben.length > 1) mehrere++;
    assert.ok(engsteSchrauben(k) >= LW.SCHRAUBEN[schrauben].kopf + LW.SCHRAUBSTEG - 1e-9, `${JSON.stringify(k.schrauben)} bei Stück ${k.breite}`);
  }
  assert.ok(mehrere > 1000, `${mehrere} Stücke mit mehreren Senklöchern`);
});

await test("Fehler und Grenzwerte: Typen und Bereiche jedes Felds mit feld; Grenzen selbst gehen; Eingabe bleibt unverändert", () => {
  for (const [x, feld] of [
    [{ system: "multiboard" }, "system"], [{ schrauben: "m6" }, "schrauben"], [{ breite: "240" }, "breite"], [{ hoehe: NaN }, "hoehe"], [{ staerke: Infinity }, "staerke"],
    [{ breite: 39.9 }, "breite"], [{ breite: 2000.1 }, "breite"], [{ hoehe: 39 }, "hoehe"], [{ hoehe: 2001 }, "hoehe"], [{ staerke: 1.9 }, "staerke"], [{ staerke: 30.1 }, "staerke"],
    [{ rand: 2.9 }, "rand"], [{ rand: 50.1 }, "rand"], [{ lochspiel: -0.01 }, "lochspiel"], [{ lochspiel: 0.61 }, "lochspiel"], [{ abstand: -1 }, "abstand"], [{ abstand: 40.5 }, "abstand"],
    [{ kachelBreite: 59 }, "kachelBreite"], [{ kachelBreite: 601 }, "kachelBreite"], [{ kachelHoehe: 59.9 }, "kachelHoehe"], [{ kachelHoehe: 600.1 }, "kachelHoehe"],
  ] as [object, string][])
    fehlt(x, feld);
  assert.deepEqual(lochwandPlanen(null as unknown as object), { ok: false, fehler: "Lochwand: Parameter fehlen" });
  for (const x of [{ breite: 40, hoehe: 40 }, { breite: 2000, hoehe: 40, kachelBreite: 600 }, { staerke: 2 }, { staerke: 30 }, { rand: 3 }, { rand: 50, breite: 400, hoehe: 400, kachelBreite: 400, kachelHoehe: 400 }, { lochspiel: 0 }, { lochspiel: 0.6 }, { abstand: 40 }, { kachelBreite: 600, kachelHoehe: 600 }]) plan(x);
  const eingabe = Object.freeze(w({ breite: 480 }));
  lochwandPlanen(eingabe);
  assert.deepEqual(eingabe, w({ breite: 480 }));
  // fehlende Schlüssel bekommen die Vorgabe
  assert.deepEqual(lochwandPlanen({}), lochwandPlanen(lochwandVorgaben()));
});

await test("fragen: Leiste blendet Lochspiel, Wandabstand und Kachel H aus, benennt Felder um und hebt die Untergrenzen; ohne Schrauben kein Wandabstand", () => {
  const l = lochwandFragen(w({ system: "leiste", staerke: 30 }));
  assert.deepEqual(l.verstecken, ["lochspiel", "abstand", "kachelHoehe"]);
  assert.equal(l.hinweis, LW.LEISTE_HINWEIS);
  assert.deepEqual(l.felder!.hoehe, { name: "Leistenhöhe", min: 43.4, max: 200 });
  assert.deepEqual(l.felder!.staerke, { min: 6 });
  assert.equal(l.felder!.breite.name, "Länge");
  assert.deepEqual(lochwandFragen(w({ system: "leiste", staerke: 12, schrauben: "keine" })).felder!.hoehe, { name: "Leistenhöhe", min: 40, max: 200 });
  assert.deepEqual(lochwandFragen(w()), { hinweis: LW.PLATTE_HINWEIS, verstecken: [] });
  assert.deepEqual(lochwandFragen(w({ schrauben: "keine" })).verstecken, ["abstand"]);
});

await test("Vorschau-Budget: über 150 Schnitte nur Umriss (V rechnet), sonst voll; Plan ohne Kern schnell (auch 2000 × 2000 in 60er-Kacheln)", () => {
  assert.equal(plan().plan.vorschau, "voll");
  assert.equal(plan().plan.schnitte, 60 + 4 * 2);
  assert.equal(plan({ breite: 600, hoehe: 400 }).plan.vorschau, "umriss");
  assert.equal(plan({ system: "leiste", hoehe: 60, staerke: 12, breite: 2000 }).plan.vorschau, "voll");
  for (let i = 0; i < 5; i++) lochwandPlanen(w());
  let max = 0;
  for (const x of [w(), w({ breite: 2000, hoehe: 2000, kachelBreite: 60, kachelHoehe: 60 }), w({ system: "rund25", breite: 2000, hoehe: 2000, kachelBreite: 600, kachelHoehe: 600, rand: 3 })]) {
    const t0 = performance.now();
    const r = plan(x);
    max = Math.max(max, performance.now() - t0);
    assert.ok(r.plan.kacheln.length <= 4096);
  }
  const gross = plan({ breite: 2000, hoehe: 2000, kachelBreite: 60, kachelHoehe: 60 }).plan;
  assert.equal(gross.kacheln.length, 34 * 34);
  assert.ok(gross.koerper.length < 60, `${gross.koerper.length} verschiedene Körper`);
  nahe(gross.kacheln.reduce((s, k) => s + gross.koerper[k.koerper].loecher, 0), lochAnzahl({ erstX: 0, nx: 100, px: 20, erstY: 0, ny: 100, py: 20, versatz: 0 }), 0);
  console.log(`  Plan ohne Kern: höchstens ${max.toFixed(1)} ms (2000 × 2000 in ${gross.kacheln.length} Kacheln, ${gross.koerper.length} Körper)`);
  assert.ok(max < 3000, `${max} ms`);
});

await test("Skript-Hilfe und Beispiele: 4 Beispiele mit „fertig“, Antworten in gültiger Reihenfolge, erwartet = Plan; Hinweis „keine Verbindung zu IKEA“", () => {
  assert.equal(LOCHWAND_BEISPIELE.length, 4);
  for (const b of LOCHWAND_BEISPIELE) {
    assert.equal(b.antworten.at(-1), "fertig");
    assert.match(String(b.antworten[0]), /^system=/);
    assert.ok(b.erwartet.neu >= 1 && b.erwartet.volumen > 0 && b.erwartet.min.length === 3 && b.erwartet.max.length === 3);
  }
  // Beispiel 1 = Vorgabe; 2 = Vierkant 5 × 5 ohne Schrauben; 3 = zwei gedrehte Kacheln; 4 = Leiste in zwei Stücken
  nahe(LOCHWAND_BEISPIELE[0].erwartet.volumen, plan().plan.volumen, 1e-9);
  nahe(LOCHWAND_BEISPIELE[1].erwartet.volumen, (200 * 200 - 4 * ecke(8)) * 4 - 25 * 100 * 4, 1e-6);
  assert.deepEqual([LOCHWAND_BEISPIELE[2].erwartet.neu, LOCHWAND_BEISPIELE[3].erwartet.neu], [2, 2]);
  nahe(LOCHWAND_BEISPIELE[3].erwartet.volumen, 2 * (240 * (60 * 12 - 60.5) - 2 * senk(5.5, 10.4, 12)), 1e-6);
  assert.ok(!LOCHWAND_BEISPIELE[3].antworten.some((a) => /^(lochspiel|abstand|kachelHoehe)=/.test(String(a))), "keine ausgeblendeten Felder");
  assert.ok(LOCHWAND_HILFE.hinweise.some((h) => /passt zu IKEA SKÅDIS \(keine Verbindung zu IKEA\)/.test(h)));
  assert.ok(LOCHWAND_HILFE.ablauf.length >= 1 && LOCHWAND_HILFE.hinweise.length <= 10);
});

// ── 1b. Halter (Bau-Stufe 2), rein ───────────────────────────────────────────────────────────────────────────

const hw = (art: HArt, x: HWerte = {}): HWerte => ({ ...halterVorgaben(art), ...x });
function hplan(art: HArt, x: HWerte = {}): Extract<HErgebnis, { ok: true }> {
  const r = halterPlanen(art, hw(art, x));
  assert.ok(r.ok, r.ok ? "" : `${art} ${JSON.stringify(x)}: ${r.fehler} (${r.feld})`);
  return r;
}
function hfehlt(art: HArt, x: object, feld: string, muster?: RegExp) {
  const r = halterPlanen(art, { ...halterVorgaben(art), ...x });
  assert.ok(!r.ok, `${art} ${JSON.stringify(x)} sollte abgelehnt werden`);
  if (!r.ok) {
    assert.equal(r.feld, feld, `${art} ${JSON.stringify(x)}: ${r.fehler}`);
    if (muster) assert.match(r.fehler, muster);
  }
}
// Klemmfuß unabhängig (Fakten: Zinke 1,5, Widerhaken greift 0,6 über die Kante des Nennschlitzes 5 – bei Außenmaß
// 5 − s also 0,6 + s/2 breit –, 2 mm Rampe zur Spitze, 10 hoch; Widerhaken t + s hinter der Rückwand), numerisch über die
// Tiefe integriert: Breite beider Zinken × Höhe (gefast: 10 − Abstand zur Rückwand)
function klemmSoll(t: number, s: number, gefast: boolean): number {
  const a = t + s, L = a + 2, n = 20000, w = 0.6 + s / 2;
  let v = 0;
  // zwei glatte Stücke: Rampe des Widerhakens (−L … −a) und gerade Zinke (−a … 0); Mittelpunktregel je Stück
  for (const [von, bis] of [[-L, -a], [-a, 0]]) {
    const h = (bis - von) / n;
    for (let i = 0; i < n; i++) {
      const z = von + (i + 0.5) * h; // z < 0 hinter der Rückwand
      const breite = 2 * (1.5 + (z < -a ? (w * (z + L)) / 2 : 0));
      v += breite * (gefast ? 10 + z : 10) * h;
    }
  }
  return v;
}
const senk4 = (laenge: number) => senk(4.5, 9.4, laenge); // ISO 273 mittel / ISO 15065
const kreisSegment = (R: number, a: number) => R * R * Math.acos(a / R) - a * Math.sqrt(R * R - a * a); // hinter der Sehne im Abstand a
const halbStreifen = (R: number, a: number) => a * Math.sqrt(R * R - a * a) + R * R * Math.asin(a / R); // Halbscheibe ∩ |x| ≤ a
// Lochmitten einer großen Platte desselben Systems (Art platte) – die Aufnahme muss sich darauf legen lassen
function aufRaster(system: string, stellen: readonly P2[]): boolean {
  const g = plan({ system, breite: 1000, hoehe: 1000, rand: 10, schrauben: "keine", kachelBreite: 600, kachelHoehe: 600 }).plan;
  const loecher = new Set<string>();
  for (const k of g.kacheln) for (const q of lochPositionen(g.koerper[k.koerper].gitter!)) loecher.add(schl(welt(k, q)));
  // der Fuß bzw. Stift nächst der Mitte auf das Loch nächst der Mitte – so bleibt auch ein breiter Satz auf der Platte
  const nah = [...loecher].map((x) => x.split("|").map(Number) as P2).sort((p, q) => Math.hypot(...p) - Math.hypot(...q))[0];
  const s0 = [...stellen].sort((p, q) => Math.hypot(...p) - Math.hypot(...q))[0];
  const d: P2 = [nah[0] - s0[0], nah[1] - s0[1]];
  return stellen.every((q) => loecher.has(schl([q[0] + d[0], q[1] + d[1]])));
}

await test("Halter-Vorgaben im Schlitzraster: Haken 20 × 53, Becher Ø 60, Ablage 120 × 80 – Füße, Rückwand, Hülle, V unabhängig nachgerechnet", () => {
  const h = hplan("haken").plan;
  assert.deepEqual([h.rueckwand, h.teile.length, h.vorschau], [{ breite: 20, hoehe: 53, staerke: 5 }, 1, "voll"]);
  assert.deepEqual((h.aufnahme as Klemmfuss).fuesse, [[0, 5], [0, 45]], "zwei Füße übereinander, 40 mm Abstand, der untere steht auf dem Bett");
  // Rückwand + Armprofil (Arm 40 × 5, Spitze 5 × 10, Kehle 5²/2) × 12 + Fuß auf dem Bett + gefaster Fuß
  const vH = 20 * 53 * 5 + 12 * (40 * 5 + 5 * 10 + 12.5) + klemmSoll(5, 0.2, false) + klemmSoll(5, 0.2, true);
  nahe(h.volumen, vH, 1e-6, 1e-8);
  nahe(vH, 8824.027, 1e-3);
  // Hülle: vorn 5 + 40, hinten Zinkenlänge 5 + 0,2 + 2 = 7,2 → 52,2 tief, mittig; 53 hoch (Rückwand)
  assert.deepEqual(h.huelle, { min: [-10, -26.1, 0], max: [10, 26.1, 53] });
  // Becher: Rückwand 3, Zylinder Ø 63,2 ragt 0,8 in die Rückwand, Innenraum Ø 60 ab Boden 1,6; 2 × 2 Füße
  const b = hplan("becher").plan;
  assert.deepEqual([b.rueckwand, (b.aufnahme as Klemmfuss).fuesse], [{ breite: 63.2, hoehe: 80, staerke: 3 }, [[-20, 5], [20, 5], [-20, 45], [20, 45]]]);
  const vB = 63.2 * 80 * 3 + (Math.PI * 31.6 ** 2 - kreisSegment(31.6, 30.8)) * 80 - Math.PI * 900 * 78.4 + 2 * (klemmSoll(5, 0.2, false) + klemmSoll(5, 0.2, true));
  nahe(b.volumen, vB, 1e-6, 1e-8);
  // Ablage: Brett 120 × 80 × 4, Kante 4 × 8, zwei Stützdreiecke 4 dick mit Schenkeln 60, Rückwand 65 hoch, 3 × 2 Füße
  const a = hplan("ablage").plan;
  assert.deepEqual([a.rueckwand, (a.aufnahme as Klemmfuss).spalten, (a.aufnahme as Klemmfuss).reihen], [{ breite: 120, hoehe: 65, staerke: 4 }, 3, 2]);
  nahe(a.volumen, 120 * 65 * 4 + 120 * (80 * 4 + 4 * 8) + 2 * 4 * 1800 + 3 * (klemmSoll(5, 0.2, false) + klemmSoll(5, 0.2, true)), 1e-6, 1e-8);
  // die Formel im Plugin = die numerische Integration
  for (const [t, s] of [[2, 0], [5, 0.2], [6.4, 0.6]]) {
    const k = { ...(h.aufnahme as Klemmfuss), a: t + s, laenge: t + s + 2, haken: 0.6 + s / 2 };
    nahe(LW.klemmfussVolumen(k, true), klemmSoll(t, s, true), 1e-6, 1e-8);
    nahe(LW.klemmfussVolumen(k, false), klemmSoll(t, s, false), 1e-6, 1e-8);
  }
  const r = hplan("haken");
  assert.ok(r.info.some((i) => i.name === "Aufnahme" && /^2 Klemmfüße \(1 × 2, Raster 40 mm\).*passt zu IKEA SKÅDIS \(keine Verbindung zu IKEA\)$/.test(i.wert)), JSON.stringify(r.info));
  assert.ok(r.info.some((i) => i.name === "Material" && /^8,82 cm³ · ≈ 11 g PLA/.test(i.wert)));
});

await test("Klemmfuß passt mit Spiel in den Schlitz 5 × 15: Außenmaß 5 − s, Ecken im geraden Teil, Widerhaken greift hinter die Platte – auch in die eigene Schlitzplatte mit Lochspiel bis 0,6 noch ≥ 0,3 –, Zinken federn; zu dicke Platte → fw.fehler", () => {
  const schlitz = { art: "langloch" as const, breite: 5, tiefe: 15, radius: 2.5 };
  for (const s of [0, 0.2, 0.4, 0.6])
    for (const t of [2, 5, 7 - s]) {
      const k = hplan("haken", { plattenstaerke: t, spiel: s }).plan.aufnahme as Klemmfuss;
      nahe(k.breite + s, 5, 1e-9);
      for (const [x, y] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) assert.ok(lochAbstand(schlitz, (x * k.breite) / 2, (y * k.hoehe) / 2) <= -s / 2 + 1e-9, "Ecke im Schlitz");
      nahe(k.a, t + s, 1e-9, 0, "Widerhaken hinter der Platte: ");
      const ueber = k.breite / 2 + k.haken - 2.5; // so weit greift der Widerhaken hinter die Kante des Nennschlitzes
      nahe(ueber, 0.6, 1e-9, 0, `Spiel ${s}: Widerhaken über der Nennkante `);
      assert.ok(ueber <= k.spalt / 2, `Widerhaken ${ueber}, Federweg ${k.spalt / 2}`);
      // eigene Schlitzplatte (Art platte) mit Lochspiel: der Schlitz ist so breit wie dort geplant
      for (const lochspiel of [0, 0.2, 0.4, 0.6]) {
        const breite = plan({ lochspiel }).plan.loch!.breite;
        assert.ok(k.breite / 2 + k.haken - breite / 2 >= 0.3 - 1e-9, `Spiel ${s}, Lochspiel ${lochspiel}: Widerhaken greift nur ${k.breite / 2 + k.haken - breite / 2}`);
      }
      assert.ok(k.zinke >= 0.8 && k.spalt >= 0.8 && 10 - k.laenge >= 0.8 - 1e-9, "Wände ≥ 0,8, gefaste Spitze ≥ 0,8");
    }
  hfehlt("haken", { plattenstaerke: 7, spiel: 0.2 }, "plattenstaerke", /höchstens 6,8 mm/);
  hfehlt("ablage", { plattenstaerke: 10.5 }, "plattenstaerke", /2–10 mm/);
  hplan("becher", { plattenstaerke: 6.8, spiel: 0.2 });
});

await test("Aufnahme liegt auf dem Raster der Art platte desselben Systems (Schlitz, Vierkant 38, Rund 1 Zoll), Rückwand mindestens eine Rasterweite", () => {
  const groessen: [HArt, HWerte][] = [["haken", {}], ["haken", { form: "doppelt", breite: 40 }], ["becher", { innen: 150, hoehe: 200 }], ["becher", { form: "eckig", innen: 15, tiefe: 15, hoehe: 15 }], ["ablage", { breite: 500, tiefe: 300 }], ["ablage", { breite: 30, tiefe: 20 }]];
  for (const system of ["schlitz", "vierkant38", "rund25"])
    for (const [art, x] of groessen) {
      const p = hplan(art, { ...x, system, plattenstaerke: 3 }).plan;
      const A = p.aufnahme;
      const stellen = A.art === "klemmfuss" ? A.fuesse : A.art === "stifte" ? [...A.stuetzen, ...A.haken] : [];
      assert.ok(stellen.length >= 2, `${system} ${art}: ${stellen.length}`);
      assert.ok(aufRaster(system, stellen), `${system} ${art} ${JSON.stringify(x)}: ${JSON.stringify(stellen)} nicht im Raster`);
      // Stücke einer breiten Ablage: alle Füße bzw. Stifte zusammen auf EINEM Raster (Stücke im Abstand der Teilung)
      const alle = p.teile.filter((t) => t.koerper === "halter").flatMap((t) => stellen.map(([sx, sy]) => [sx + t.anordnung[12], sy] as P2));
      assert.ok(aufRaster(system, alle), `${system} ${art} ${JSON.stringify(x)}: Stücke nicht auf einem Raster`);
      assert.ok(p.rueckwand.breite >= LW.halterRaster(system).breite - 1e-9, "Rückwand ≥ Rasterweite");
      // mittig: die Füße bzw. Stifte liegen symmetrisch um die Mitte der Rückwand
      nahe(stellen.reduce((s, q) => s + q[0], 0), 0, 1e-9);
      // jede Aufnahme mit Steg zur Kante der Rückwand
      for (const [sx] of stellen) assert.ok(p.rueckwand.breite / 2 - Math.abs(sx) >= (A.art === "klemmfuss" ? A.breite / 2 + A.haken : (A as Stifte).raute / 2) + 2 - 1e-9);
    }
  // Schlitz: Füße 40 auseinander (eine Schlitzreihe), die Reihen 40 übereinander
  const f = (hplan("ablage", { breite: 200 }).plan.aufnahme as Klemmfuss).fuesse;
  assert.deepEqual(f, [[-80, 5], [-40, 5], [0, 5], [40, 5], [80, 5], [-80, 45], [-40, 45], [0, 45], [40, 45], [80, 45]]);
});

await test("Stifte passen mit Spiel ins Loch (Raute), Stützstift oben 1 mm mehr Luft, Hakenstift greift oben hinter die Platte, Fase nur hinter der Platte; Platte über der Einschwenk-Grenze → fw.fehler", () => {
  for (const system of ["vierkant38", "rund25"] as const)
    for (const s of [0, 0.2, 0.6])
      for (const t of [2, 5]) {
        const A = hplan("haken", { system, spiel: s, plattenstaerke: t }).plan.aufnahme as Stifte;
        const D = system === "vierkant38" ? 10 : 6.35;
        const loch = system === "vierkant38" ? { art: "vierkant" as const, breite: 10, tiefe: 10, radius: 0 } : { art: "rund" as const, breite: 6.35, tiefe: 6.35, radius: 3.175 };
        const r = A.raute / 2, c = A.flach, l = A.luft, rh = A.rauteH / 2, y = A.hakenY;
        for (const [px, py] of [[-c, -r + c], [c, -r + c], [r, 0], [l, r - l], [-l, r - l], [-r, 0], [0, y - rh], [rh, y], [0, y + rh], [-rh, y]]) assert.ok(lochAbstand(loch, px, py) <= -s / 2 + 1e-9, `${system}: Ecke ${px},${py} nicht im Loch`);
        // der Stützstift füllt das Loch seitlich (Raute D − s), oben hat er s/2 + 1 mm Luft (sonst sperrt er das Einschwenken)
        nahe(A.raute, D - s, 1e-9);
        nahe(D / 2 - (r - l), s / 2 + 1, 1e-9, 0, "Luft über dem Stützstift: ");
        nahe(y - rh, -D / 2 + s / 2, 1e-9, 0, "Hakenstift liegt unten im Loch: ");
        assert.ok(A.ueber > 0 && A.lochmass / 2 + A.ueber > D / 2, "Steg ragt über die Lochoberkante");
        const quer = system === "vierkant38" ? Math.max(A.stegBreite, A.steg) : Math.hypot(A.stegBreite, A.steg);
        assert.ok(quer <= D - s + 1e-9, `Steg ${A.stegBreite} × ${A.steg} passt durchs Loch`);
        assert.ok(A.steg >= 0.8 && A.stegBreite >= 0.8 && A.rauteH >= 0.8, "Wände ≥ 0,8");
        // Fase 45° hinten unten: höchstens bis zur Plattenrückseite (die Auflage im Loch bleibt ganz), nicht im Steg
        assert.ok(A.fase > 0.8 && A.fase <= A.spiel + A.steg + 1e-9 && A.fase <= rh + 1e-9, `Fase ${A.fase}`);
        // Stifte untereinander im Lochraster, die Rückwand endet auf der Mitte des Hakenstift-Lochs
        const p = hplan("haken", { system, spiel: s, plattenstaerke: t }).plan;
        nahe(A.haken[0][1] - A.stuetzen[0][1], A.teilung, 1e-9);
        nahe(p.rueckwand.hoehe, A.haken[0][1], 1e-9, 0, "Oberkante = Lochmitte: ");
      }
  // Grenzen: bis 8 mm (Vierkant) bzw. 6,35 mm (Rund, ¼-Zoll-Pegboard) – unabhängig vom Spiel
  hfehlt("haken", { system: "rund25", plattenstaerke: 6.4 }, "plattenstaerke", /Rund 1 Zoll 2–6,35 mm – dicker lässt sich der Hakenstift nicht einschwenken/);
  hfehlt("becher", { system: "vierkant38", plattenstaerke: 8.1 }, "plattenstaerke", /Vierkant 38 2–8 mm – dicker lässt sich/);
  for (const s of [0, 0.6]) {
    hplan("becher", { system: "vierkant38", plattenstaerke: 8, spiel: s });
    hplan("ablage", { system: "rund25", plattenstaerke: 6.35, spiel: s });
  }
  // ein hoher Becher bekommt seinen Hakenstift weiter oben (Rückwand bis zur Lochoberkante über dem Becher)
  const hoch = hplan("becher", { system: "rund25", hoehe: 200 }).plan;
  assert.ok(hoch.rueckwand.hoehe >= 200 && hoch.rueckwand.hoehe < 200 + 25.4 + 1e-9);
});

// Unterkante des Hakenstifts unabhängig vom Plan (Fakten: Raute 0,7 bzw. 0,6 · (Loch − Spiel) hoch, sie liegt unten im
// Loch; Steg 0,3 · Loch, höchstens 3; Fase 45° hinten unten, höchstens die halbe Raute und nie vor der Plattenrückseite):
// die Kante läuft waagrecht von der Rückwand bis zur Fase – im stehenden Druck hängt sie so weit frei
function freiSoll(system: "vierkant38" | "rund25", t: number, s: number): number {
  const D = system === "vierkant38" ? 10 : 6.35, steg = Math.min(3, 0.3 * D), halbeRaute = ((system === "vierkant38" ? 0.7 : 0.6) * (D - s)) / 2;
  return t + s + steg - Math.min(s + steg, halbeRaute);
}
const druckZeilen = (r: { info: Zeile[] }) => r.info.filter((i) => i.name === "Druck").map((i) => i.wert);
const OHNE_STUETZEN = "stehend wie an der Wand, Aufnahme nach hinten – ohne Stützen";
const freiText = (frei: number, stifte: number) => `${OHNE_STUETZEN}; nur die Unterkante ${stifte > 1 ? "der Hakenstifte" : "des Hakenstifts"} hängt ${String(Math.round(frei * 100) / 100).replace(".", ",")} mm frei (sie trägt und sperrt in der Platte) und wird etwas rau – wer sie glatt will, druckt dort mit Stützen`;
await test("Druck-Zeile: ohne Stifte „ohne Stützen“; mit Hakenstiften nennt der Plan die eine Kante, die im stehenden Druck frei hängt – die Unterkante im Loch, so lang wie die Platte dick ist (bei großem Spiel bis zur Fase dahinter, höchstens 0,78 mm mehr), unabhängig nachgerechnet", () => {
  assert.equal(LW.HALTER_DRUCK, OHNE_STUETZEN);
  for (const art of HALTER_ARTEN) {
    for (const system of ["schlitz", "leiste", "flach"]) assert.deepEqual(druckZeilen(hplan(art, { system, plattenstaerke: system === "leiste" ? 12 : 5 })), [OHNE_STUETZEN], `${art} ${system}`);
    for (const system of ["vierkant38", "rund25"] as const)
      for (const s of [0, 0.2, 0.4, 0.6])
        for (const t of [2, 3.2, 5, LW.STIFT.plattenMax[system]]) {
          const r = hplan(art, { system, spiel: s, plattenstaerke: t });
          const A = r.plan.aufnahme as Stifte, soll = freiSoll(system, t, s);
          nahe(A.frei, soll, 1e-9, 0, `${art} ${system} t ${t} s ${s}: frei `);
          // nie kürzer als die Platte dick ist (im Loch trägt und sperrt die Kante)
          assert.ok(soll >= t - 1e-9 && soll <= t + 0.78 + 1e-9, `${system} t ${t} s ${s}: ${soll}`);
          assert.deepEqual(druckZeilen(r), [freiText(soll, A.spalten)], `${art} ${system} t ${t} s ${s}`);
        }
  }
  // Vierkant bis Spiel 0,37 und Rund ohne Spiel: genau die Plattenstärke; der genannte Fall (Vierkant, 5 mm): 5 mm
  nahe(freiSoll("vierkant38", 5, 0.2), 5, 1e-12);
  nahe(freiSoll("vierkant38", 8, 0.6), 8.31, 1e-9);
  nahe(freiSoll("rund25", 6.35, 0), 6.35, 1e-12);
  nahe(freiSoll("rund25", 6.35, 0.6), 7.13, 1e-9);
  assert.equal(druckZeilen(hplan("haken", { system: "vierkant38" }))[0], `${OHNE_STUETZEN}; nur die Unterkante des Hakenstifts hängt 5 mm frei (sie trägt und sperrt in der Platte) und wird etwas rau – wer sie glatt will, druckt dort mit Stützen`);
  assert.match(druckZeilen(hplan("ablage", { system: "rund25", plattenstaerke: 6.35 }))[0], /nur die Unterkante der Hakenstifte hängt 6,61 mm frei/);
  // die Skript-Hilfe sagt es auch
  for (const art of HALTER_ARTEN) assert.ok(LW.HALTER_HILFE[art].hinweise.some((x) => /ohne Stützen – .*nur die Unterkante der Hakenstifte hängt beim Druck frei – mindestens so weit, wie die Platte dick ist .*das genaue Maß nennt die Zeile „Druck“/.test(x)), `${art}: Hilfe`);
  // „mindestens“: mit Spiel und Steg ist die Kante länger als die Platte dick (Rund 6,35 / Spiel 0,6: 7,13 mm, von Hand:
  // 6,35 + 0,6 + 0,3·6,35 − 0,6·(6,35 − 0,6)/2)
  nahe(freiSoll("rund25", 6.35, 0.6), 6.35 + 0.6 + 0.3 * 6.35 - (0.6 * (6.35 - 0.6)) / 2, 1e-12, 0, "freie Kante Rund 6,35/0,6 ");
  assert.ok(freiSoll("rund25", 6.35, 0.6) > 6.35 && freiSoll("vierkant38", 5, 0.2) >= 5 - 1e-9);
});

await test("Haken-Formen (flach): einfach, doppelt mit Armen an den Kanten, Gabel mit Schlitz in Zinkenbreite, ohne Spitze – V unabhängig, 2 Senklöcher oben", () => {
  const soll = (L: number, st: number, lip: number) => {
    const lt = Math.min(st, L / 3), k = Math.min(st, (L - lt) / 2);
    return { flaeche: L * st + (lip > 0 ? lt * lip : 0) + (k * k) / 2, lt, k };
  };
  const { flaeche, lt, k } = soll(40, 5, 10);
  // Senklöcher über der Spitze (5 + 10 = 15): Streifen 14 mm darüber, Schrauben in seiner Mitte
  const e = hplan("haken", { system: "flach" }).plan;
  assert.deepEqual(e.rueckwand, { breite: 30, hoehe: 5 + 10 + 14, staerke: 5 });
  assert.deepEqual((e.aufnahme as Schrauben).stellen, [[-8.3, 22], [8.3, 22]], "Senklöcher in der Mitte des Streifens oben, 6,7 vom Rand");
  nahe(e.volumen, 30 * 29 * 5 + 12 * flaeche - 2 * senk4(5), 1e-6, 1e-8);
  const d = hplan("haken", { system: "flach", form: "doppelt" }).plan;
  assert.equal(d.rueckwand.breite, 36);
  nahe(d.volumen, 36 * 29 * 5 + 2 * 12 * flaeche - 2 * senk4(5), 1e-6, 1e-8);
  const g = hplan("haken", { system: "flach", form: "gabel" }).plan;
  const rg = Math.max(k + 2, 40 / 3);
  nahe(g.volumen, 36 * 29 * 5 + 36 * flaeche - 12 * ((40 - rg) * 5 + lt * 10) - 2 * senk4(5), 1e-6, 1e-8);
  // ohne Spitze: die Kehle (15 + 5) + 1 bestimmt die Höhe
  const o = hplan("haken", { system: "flach", lippe: 0, laenge: 15, staerke: 15, breite: 6 }).plan;
  const z = soll(15, 15, 0);
  assert.equal(o.rueckwand.hoehe, 15 + z.k + 1 + 14);
  nahe(o.volumen, 30 * o.rueckwand.hoehe * 6 + 6 * z.flaeche - 2 * senk4(6), 1e-6, 1e-8);
  // Hülle: vorn d + L, hinten bündig (flach), oben die Rückwand (Spitze 45 + Streifen 14)
  assert.deepEqual(hplan("haken", { system: "flach", lippe: 40 }).plan.huelle, { min: [-15, -22.5, 0], max: [15, 22.5, 59] });
});

// Was vor der Rückwand liegt (Arm, Spitze, Becher, Brett, Kante, Stützen): höchster Punkt und Bausteine je X-Bereich
function vorneOben(p: HPlan, x0 = -Infinity, x1 = Infinity): number {
  let oben = -Infinity;
  for (const b of p.bausteine.plus.slice(1)) {
    const [bx0, bx1] = b.art === "profil" ? [b.x0, b.x1] : b.art === "quader" ? [b.min[0], b.max[0]] : b.art === "zylinder" ? [b.x - b.radius, b.x + b.radius] : [-Infinity, Infinity];
    if (bx1 < x0 || bx0 > x1) continue;
    oben = Math.max(oben, b.art === "profil" ? Math.max(...b.punkte.map((q) => q[1])) : b.art === "quader" ? b.max[1] : b.art === "zylinder" ? b.y1 : -Infinity);
  }
  return oben;
}
await test("Senklöcher (flach/leiste) über allem, was davor liegt: ein Schraubendreher Ø 6 setzt gerade an – auch über hoher Spitze, Kante und ohne Stützen", () => {
  const faelle: [HArt, HWerte][] = [
    ["ablage", { stuetzen: false }], ["ablage", { stuetzen: false, lippe: 40, tiefe: 20 }], ["ablage", {}], ["ablage", { tiefe: 20, staerke: 2, lippe: 40 }],
    ["haken", { breite: 20, lippe: 15 }], ["haken", { breite: 30, laenge: 30, lippe: 20 }], ["haken", { form: "doppelt", lippe: 40 }], ["haken", { lippe: 0, staerke: 15 }],
    ["becher", {}], ["becher", { form: "eckig", hoehe: 15, innen: 15, tiefe: 15 }],
  ];
  for (const system of ["flach", "leiste"])
    for (const [art, x] of faelle) {
      const p = hplan(art, { ...x, system, plattenstaerke: system === "leiste" ? 12 : 5 }).plan;
      for (const [sx, sy] of (p.aufnahme as Schrauben).stellen) {
        // im Streifen der Schraube (± Radius 3 des Schraubendrehers) liegt nichts höher als ihre Unterkante
        const frei = sy - 3 - vorneOben(p, sx - 3, sx + 3);
        assert.ok(frei >= 0, `${system} ${art} ${JSON.stringify(x)}: Schraube bei ${sx},${sy} – ${-frei} mm verdeckt`);
      }
    }
});

await test("Becher rund und eckig, Schlitz vorn: V unabhängig (Kreissegment in der Rückwand, Streifen der Wand), Rückwand so breit wie der Becher", () => {
  const r = hplan("becher", { system: "flach", innen: 40, hoehe: 50, wand: 2, boden: 3, schlitz: true }).plan;
  const Ro = 22, Ri = 20, d = 3.5, zc = d + Ri + 1, ws = 10; // Schlitz innen/4, 6 … 20
  const ring = (Math.PI * Ro * Ro - kreisSegment(Ro, zc - d)) * 50 - Math.PI * Ri * Ri * 47 - (halbStreifen(Ro, ws / 2) - halbStreifen(Ri, ws / 2)) * 47;
  assert.deepEqual(r.rueckwand, { breite: 44, hoehe: 64, staerke: 3.5 });
  nahe(r.volumen, 44 * 64 * d + ring - 2 * senk4(d), 1e-6, 1e-8);
  const e = hplan("becher", { system: "flach", form: "eckig", innen: 40, tiefe: 30, hoehe: 50, wand: 2, boden: 3, schlitz: true }).plan;
  nahe(e.volumen, 44 * 64 * d + 44 * 34 * 50 - 40 * 30 * 47 - ws * 2 * 47 - 2 * senk4(d), 1e-6, 1e-8);
  assert.deepEqual(e.huelle.min[1], -(d + 34) / 2);
  // ohne Schlitz; kleinster Becher: Schlitz 6 breit (höchstens die halbe Innenweite)
  nahe(hplan("becher", { system: "flach", innen: 40, hoehe: 50, wand: 2, boden: 3 }).plan.volumen, r.volumen + (halbStreifen(Ro, 5) - halbStreifen(Ri, 5)) * 47, 1e-6, 1e-8);
  assert.ok(hplan("becher", { innen: 15, schlitz: true }).info.some((i) => /Schlitz vorn 6 breit/.test(i.wert)));
});

await test("Ablage: Kante vorn, Stützdreiecke 45° an den Enden und etwa alle 200 mm, ohne Stützen; V unabhängig", () => {
  const a = hplan("ablage", { system: "flach", breite: 500, tiefe: 100, staerke: 6, lippe: 12, kachelBreite: 500 }).plan;
  // 4 Dreiecke (500/200 → 3 Felder), 6 dick, Schenkel 60; Kante 6 × 12
  nahe(a.volumen, 500 * a.rueckwand.hoehe * 6 + 500 * (100 * 6 + 6 * 12) + 4 * 6 * 1800 - 2 * senk4(6), 1e-6, 1e-8);
  assert.equal(a.rueckwand.hoehe, 6 + 60 + 1 + 14);
  const o = hplan("ablage", { system: "flach", breite: 500, tiefe: 100, staerke: 6, lippe: 0, stuetzen: false, kachelBreite: 500 }).plan;
  nahe(o.volumen, 500 * o.rueckwand.hoehe * 6 + 500 * 100 * 6 - 2 * senk4(6), 1e-6, 1e-8);
  // flache Ablage: kurze Stützen (Tiefe 20 − Kante 5 − 1)
  assert.ok(hplan("ablage", { tiefe: 20, staerke: 10 }).info.some((i) => /2 Stützdreiecke 45° \(14 mm\)/.test(i.wert)));
});

await test("Französische Leiste: Halter + Gegenleiste als zweites Teil, Fase passt mit Spiel auf die Wandleiste der Art platte; flach ohne Plattenstärke", () => {
  const r = hplan("haken", { system: "leiste", plattenstaerke: 12 });
  const p = r.plan, g = p.gegenleiste!;
  assert.deepEqual(p.teile.map((t) => [t.rolle, t.koerper]), [["haken", "halter"], ["gegenleiste", "gegenleiste"]]);
  // Wandleiste 12: Fase 11 (bis auf 1 mm vorn); Gegenleiste 11,8 tief, Zahn 10,8 unter dem Streifen (45°)
  const w = plan({ system: "leiste", staerke: 12, hoehe: 60 }).plan;
  assert.equal(w.fase, 11);
  assert.deepEqual(g.profil, [[0, 0], [0, -14], [-1, -14], [-11.8, -24.8], [-11.8, 0]]);
  nahe(g.rohlingVolumen, 30 * (11.8 * 14 + 10.8 ** 2 / 2), 1e-9);
  nahe(g.volumen, g.rohlingVolumen - 2 * Math.PI * 1.5 ** 2 * 11.8, 1e-9);
  // Zahn: Fase parallel zur Wandleiste (45°), Abstand zur Wand = Spiel, Zahn nicht tiefer als die Kerbe
  const [, , c, dd] = g.profil;
  nahe(c[1] - dd[1], dd[0] * -1 - 1, 1e-9);
  nahe(12 + dd[0], 0.2, 1e-9);
  assert.ok(-dd[0] - 1 <= w.fase);
  // Schrauben in der Gegenleiste an denselben Stellen; Halter und Gegenleiste liegen 10 auseinander, zusammen mittig
  const A = p.aufnahme as Schrauben;
  assert.deepEqual(g.loecher, A.stellen.map(([x, y]) => [x, y - p.rueckwand.hoehe]));
  const welt2 = (t: HTeil) => [t.huelle.min[1] + t.anordnung[13], t.huelle.max[1] + t.anordnung[13]];
  const [h0, h1] = welt2(p.teile[0]), [g0, g1] = welt2(p.teile[1]);
  nahe(g0 - h1, 10, 1e-9);
  nahe(h0 + g1, 0, 1e-9);
  assert.deepEqual([p.huelle.min[1], p.huelle.max[1]], [h0, g1]);
  assert.ok(r.info.some((i) => i.name === "Aufnahme" && /2 Senkschrauben 4 mm × bis 15 mm/.test(i.wert)), JSON.stringify(r.info));
  hfehlt("haken", { system: "leiste", plattenstaerke: 5 }, "plattenstaerke", /Leistenstärke 5 mm: Französische Leiste 6–30 mm/);
  hplan("ablage", { system: "leiste", plattenstaerke: 30 });
  // flach: Plattenstärke gilt nicht (auch 30 geht), eine Teil
  assert.equal(hplan("becher", { system: "flach", plattenstaerke: 30 }).plan.teile.length, 1);
});

await test("Halter: Fehler und Grenzwerte jedes Felds mit feld; Grenzen selbst gehen; Eingabe bleibt unverändert; fehlende Schlüssel = Vorgabe", () => {
  for (const art of HALTER_ARTEN) {
    for (const f of [...LW.HALTER_FELDER.gemeinsam, ...LW.HALTER_FELDER[art]]) {
      hfehlt(art, { [f.id]: f.min - 0.01 }, f.id, /mindestens/);
      hfehlt(art, { [f.id]: f.max + 0.01 }, f.id, /höchstens/);
      hfehlt(art, { [f.id]: String(f.min) }, f.id, /Zahl erwartet/);
      hfehlt(art, { [f.id]: NaN }, f.id);
    }
    hfehlt(art, { system: "multiboard" }, "system");
    assert.deepEqual(halterPlanen(art, null as unknown as object), { ok: false, fehler: "Halter: Parameter fehlen" });
    assert.deepEqual(halterPlanen(art, {}), halterPlanen(art, halterVorgaben(art)));
    const eingabe = Object.freeze(hw(art, { system: "rund25" }));
    halterPlanen(art, eingabe);
    assert.deepEqual(eingabe, hw(art, { system: "rund25" }));
  }
  hfehlt("haken", { form: "dreifach" }, "form");
  hfehlt("becher", { form: "oval" }, "form");
  hfehlt("becher", { schlitz: "ja" }, "schlitz");
  hfehlt("ablage", { stuetzen: 1 }, "stuetzen");
  // Grenzen selbst gehen (flach: keine Plattengrenze)
  for (const art of HALTER_ARTEN)
    for (const f of LW.HALTER_FELDER[art])
      for (const v of [f.min, f.max]) hplan(art, { system: "flach", [f.id]: v });
  for (const t of [2, 6.8]) hplan("haken", { plattenstaerke: t });
});

await test("Halter-fragen: Plattenstärke je System (Schlitz ≤ 7 − Spiel, Vierkant ≤ 8, Rund ≤ 6,35 – Einschwenk-Grenze –, Leistenstärke 6–30), flach ohne; Becher: Tiefe nur eckig, Innen-Ø/Innenbreite", () => {
  assert.deepEqual(halterFragen("haken", hw("haken")), { hinweis: LW.HALTER_HINWEISE.haken, verstecken: [], felder: { plattenstaerke: { min: 2, max: 6.8 } } });
  assert.deepEqual(halterFragen("haken", hw("haken", { system: "vierkant38", spiel: 0.4 })).felder, { plattenstaerke: { min: 2, max: 8 } });
  assert.deepEqual(halterFragen("ablage", hw("ablage", { system: "rund25" })).felder, { plattenstaerke: { min: 2, max: 6.35 } });
  assert.deepEqual(halterFragen("ablage", hw("ablage", { system: "leiste" })).felder, { plattenstaerke: { name: "Leistenstärke", min: 6, max: 30 } });
  assert.deepEqual(halterFragen("haken", hw("haken", { system: "flach" })), { hinweis: LW.HALTER_HINWEISE.haken, verstecken: ["plattenstaerke", "spiel"], felder: {} });
  assert.deepEqual(halterFragen("becher", hw("becher")).verstecken, ["tiefe"]);
  assert.deepEqual(halterFragen("becher", hw("becher", { form: "eckig", system: "flach" })), { hinweis: LW.HALTER_HINWEISE.becher, verstecken: ["plattenstaerke", "spiel"], felder: { innen: { name: "Innenbreite" } } });
  assert.equal(halterFragen("becher", hw("becher")).felder!.innen.name, "Innen-Ø");
  // unbrauchbare Werte (z. B. ein Objekt mit kaputten Parametern): fragen bleibt heil
  assert.deepEqual(halterFragen("haken", { system: 3, spiel: "x" }).felder, { plattenstaerke: { min: 2, max: 6.8 } });
});

await test("Halter-Beispiele (je 3–4) und Skript-Hilfe: „fertig“, System zuerst, keine versteckten Felder, erwartet = Plan; Hilfe ≤ 10 Zeilen", () => {
  for (const art of HALTER_ARTEN) {
    const bs = HALTER_BEISPIELE[art];
    assert.ok(bs.length >= 3 && bs.length <= 4, `${art}: ${bs.length}`);
    for (const b of bs) {
      assert.equal(b.antworten.at(-1), "fertig");
      assert.match(String(b.antworten[0]), /^system=/);
      const werte: HWerte = {};
      for (const a of b.antworten.slice(0, -1)) {
        const [k, v] = String(a).split("=");
        werte[k] = v === "an" ? true : v === "aus" ? false : Number.isNaN(Number(v)) ? v : Number(v);
      }
      const p = hplan(art, werte).plan;
      assert.ok(!(halterFragen(art, hw(art, werte)).verstecken ?? []).some((k) => Object.hasOwn(werte, k) && k !== "system"), `${art}: versteckte Felder in ${b.antworten.join(" ")}`);
      assert.deepEqual([b.erwartet.neu, b.erwartet.min, b.erwartet.max], [p.teile.length, p.huelle.min, p.huelle.max]);
      nahe(b.erwartet.volumen, p.volumen, 1e-9);
    }
    assert.ok(LW.HALTER_HILFE[art].ablauf.length >= 1 && LW.HALTER_HILFE[art].hinweise.length <= 10);
    assert.ok(LW.HALTER_HILFE[art].hinweise.some((h) => /passt zu IKEA SKÅDIS \(keine Verbindung zu IKEA\)/.test(h)));
  }
  // das Leisten-Beispiel ergibt zwei Teile, der Gabelhaken eins; die lange Ablage zwei Stücke
  assert.deepEqual(HALTER_BEISPIELE.haken.map((b) => b.erwartet.neu), [1, 1, 1, 2]);
  assert.deepEqual(HALTER_BEISPIELE.ablage.map((b) => b.erwartet.neu), [1, 1, 2, 2]);
  // der Gabelhaken für US-Pegboard: ¼-Zoll-Platte (6,35 mm, Löcher Ø 6,35) – ⅛-Zoll-Platten haben Ø 4,8, da passen die Stifte nicht
  const gabel = HALTER_BEISPIELE.haken[2];
  assert.ok(gabel.antworten.includes("system=rund25") && gabel.antworten.includes("plattenstaerke=6.35") && /¼-Zoll.*Ø 6,35/.test(gabel.ergebnis), gabel.ergebnis);
  assert.ok(!HALTER_BEISPIELE.haken.some((b) => /1\/8|⅛/.test(b.ergebnis)), "kein Beispiel für ⅛-Zoll-Platten");
  for (const art of HALTER_ARTEN) assert.ok(LW.HALTER_HILFE[art].hinweise.some((h) => /Ø 6,35.*⅛-Zoll-Pegboard hat Löcher Ø 4,8/.test(h)), `${art}: Hilfe nennt die Lochgröße`);
});

await test("Halter-Plan ohne Kern schnell; Vorschau-Budget: über 24 Aufnahme-Teilen nur der Rohling", () => {
  let max = 0;
  for (const art of HALTER_ARTEN)
    for (const system of LW.HALTER_SYSTEME) {
      const t0 = performance.now();
      halterPlanen(art, hw(art, { system, plattenstaerke: system === "leiste" ? 12 : 3 }));
      max = Math.max(max, performance.now() - t0);
    }
  assert.ok(max < 200, `${max} ms`);
  assert.equal(hplan("haken").plan.vorschau, "voll");
  const gross = hplan("ablage", { breite: 500, tiefe: 300 }).plan;
  assert.ok(gross.elemente > LW.HALTER_VORSCHAU && gross.vorschau === "umriss", `${gross.elemente} Teile`);
  console.log(`  Halter-Plan ohne Kern: höchstens ${max.toFixed(1)} ms`);
});

// Kanten eines Profils (z, y), geschlossen
const profilKanten = (punkte: readonly P2[]) => punkte.map((q, i) => Math.hypot(punkte[(i + 1) % punkte.length][0] - q[0], punkte[(i + 1) % punkte.length][1] - q[1]));
await test("Splitter: Spitze, Kante vorn und Wandabstand unter 1 mm (aber nicht 0) hebt der Plan auf 1 mm (Hinweis); in keinem Profil eine Kante unter 0,8 mm (Zufallsprobe)", () => {
  const h = hplan("haken", { lippe: 0.01 });
  assert.ok(h.hinweise.includes("Spitze auf 1 mm angehoben – niedriger wäre sie ein Splitter"), JSON.stringify(h.hinweise));
  assert.ok(h.info.some((i) => /Spitze 1 mm hoch/.test(i.wert)));
  nahe(h.plan.volumen, hplan("haken", { lippe: 1 }).plan.volumen, 1e-9);
  const a = hplan("ablage", { lippe: 0.05, system: "rund25" });
  assert.ok(a.hinweise.some((x) => /^Kante vorn auf 1 mm angehoben/.test(x)), JSON.stringify(a.hinweise));
  nahe(a.plan.volumen, hplan("ablage", { lippe: 1, system: "rund25" }).plan.volumen, 1e-9);
  for (const art of ["haken", "ablage"] as const) assert.deepEqual(hplan(art, { lippe: 0 }).hinweise, [], `${art}: 0 = ohne`);
  // Wandabstand der Platte: 0,01 → 1 (die Abstandshalter wären sonst 0,01 mm hoch); 0 = flach an der Wand
  const p = plan({ abstand: 0.01 });
  assert.ok(p.hinweise.includes("Wandabstand auf 1 mm angehoben – dünnere Abstandshalter wären Splitter"), JSON.stringify(p.hinweise));
  assert.deepEqual([p.plan.abstand, p.plan.huelle.max[2]], [1, 6]);
  nahe(p.plan.volumen, plan({ abstand: 1 }).plan.volumen, 1e-9);
  assert.ok(!plan({ abstand: 0 }).hinweise.some((x) => /Splitter/.test(x)));
  // Zufallsprobe über alle Arten: jede Kante der Profile (Arm mit Spitze, Brett mit Kante, Stützdreiecke) ≥ 0,8 mm
  const z = zufall(0x5b17);
  let profile = 0;
  for (let i = 0; i < 3000; i++) {
    const art = HALTER_ARTEN[i % 3];
    const x: HWerte = { system: LW.HALTER_SYSTEME[Math.floor(z() * 5)] };
    for (const f of LW.HALTER_FELDER[art]) x[f.id] = z() < 0.15 ? f.min : f.min + z() * (f.max - f.min);
    if (z() < 0.3) x.lippe = z() * 1.5; // gerade um die 1-mm-Grenze
    if (art !== "ablage") x.form = LW.HALTER_FORMEN[art][Math.floor(z() * LW.HALTER_FORMEN[art].length)];
    x.plattenstaerke = x.system === "leiste" ? 12 : 3;
    const r = halterPlanen(art, hw(art, x));
    if (!r.ok) continue;
    for (const b of r.plan.bausteine.plus)
      if (b.art === "profil") {
        profile++;
        const k = Math.min(...profilKanten(b.punkte));
        assert.ok(k >= 0.8 - 1e-9, `${art} ${JSON.stringify(x)}: Kante ${k} im Profil ${JSON.stringify(b.punkte)}`);
      }
  }
  assert.ok(profile > 2000, `${profile} Profile`);
});

await test("Wandabstand: Halter dieses Plugins greifen höchstens PLATZ_HINTEN hinter die Platte (Spiel bis 0,6); die Vorgabe-Platte hat 5 mm Abstand, mit Schrauben und weniger Platz ein Hinweis", () => {
  for (const system of ["schlitz", "vierkant38", "rund25"] as const) {
    let tief = 0;
    for (const s of [0, 0.3, 0.6])
      for (const t of [2, 3.2, 5])
        for (const art of HALTER_ARTEN) {
          const p = hplan(art, { system, spiel: s, plattenstaerke: t }).plan;
          tief = Math.max(tief, p.teile[0].huelle.max[1] - t); // hinten = so weit reicht die Aufnahme hinter Z = 0
        }
    const platz = LW.PLATZ_HINTEN[system];
    assert.ok(tief <= platz + 1e-9 && tief > platz - 1, `${system}: Aufnahme ${tief} mm hinter der Platte, Platz ${platz}`);
    assert.ok(lochwandVorgaben().abstand >= platz, `Vorgabe-Platte: Abstand ${lochwandVorgaben().abstand} < ${platz}`);
    const greift = (r: Extract<Ergebnis, { ok: true }>) => r.hinweise.filter((h) => /Lochwand-Halter greifen bis/.test(h));
    const mm = (x: number) => String(x).replace(".", ",");
    assert.deepEqual(greift(plan({ system, abstand: platz - 1 })), [`Wandabstand ${mm(platz - 1)} mm: Lochwand-Halter greifen bis ${mm(platz)} mm hinter die Platte – mindestens ${mm(platz)} mm Abstand oder die Platte unterlegen`]);
    assert.deepEqual(greift(plan({ system, abstand: 0 })).length, 1);
    assert.deepEqual(greift(plan({ system, abstand: platz })), []);
    assert.deepEqual(greift(plan({ system, abstand: 0, schrauben: "keine" })), [], "ohne Schrauben sitzt die Platte, wie der Nutzer sie hält");
  }
  assert.deepEqual(plan().hinweise, []);
});

await test("Breite Ablage in gleichen Stücken bis kachelBreite: je Stück ein ganzer Halter (EIN Körper), Mitten im Raster der Aufnahme, V und Hülle = Summe; Leiste je Stück mit Gegenleiste", () => {
  // 500 bei Stücken bis 240 → 3 à 166,67; Klemmfuß-Raster 40 → Mitten 200 auseinander (alle Füße auf einem Raster)
  const r = hplan("ablage", { breite: 500, tiefe: 120 });
  const p = r.plan;
  assert.deepEqual(p.teile.map((t) => [t.rolle, t.koerper, t.anordnung[12]]), [["ablage", "halter", -200], ["ablage-2", "halter", 0], ["ablage-3", "halter", 200]]);
  nahe(p.rueckwand.breite, 500 / 3, 1e-6);
  const stueck = hplan("ablage", { breite: 500 / 3, tiefe: 120 }).plan;
  nahe(p.volumen, 3 * stueck.volumen, 1e-6, 1e-8); // Stückbreite auf 1e-6 mm gerundet
  assert.deepEqual([p.huelle.min[1], p.huelle.max[1], p.huelle.max[2]], [stueck.huelle.min[1], stueck.huelle.max[1], stueck.huelle.max[2]]);
  nahe(p.huelle.min[0], -200 - 250 / 3, 1e-5);
  nahe(p.huelle.max[0], 200 + 250 / 3, 1e-5);
  assert.ok(r.info.some((i) => i.name === "Stücke" && i.wert === "3 gleiche à 166,67 mm (Stück bis 240 mm), ein Körper – Mitten 200 mm auseinander, im Raster nebeneinander einhängen"), JSON.stringify(r.info));
  assert.equal(p.elemente, 3 * stueck.elemente);
  // Mitten-Abstand = kleinstes Vielfaches der Teilung ≥ Stückbreite: Vierkant 5 · 38, Rund 7 · 25,4; flach bündig
  for (const [system, abstand] of [["vierkant38", 190], ["rund25", 177.8], ["flach", 500 / 3]] as const) {
    const q = hplan("ablage", { system, breite: 500, tiefe: 120 }).plan;
    nahe(q.teile[2].anordnung[12] - q.teile[1].anordnung[12], abstand, 1e-5, 0, `${system}: `);
  }
  // Leiste: je Stück Halter + Gegenleiste, bündig (kein Raster)
  const l = hplan("ablage", { system: "leiste", plattenstaerke: 12, breite: 500, tiefe: 80, kachelBreite: 200 }).plan;
  assert.deepEqual(l.teile.map((t) => t.rolle), ["ablage", "gegenleiste", "ablage-2", "gegenleiste-2", "ablage-3", "gegenleiste-3"]);
  nahe(l.teile[2].anordnung[12] - l.teile[0].anordnung[12], 500 / 3, 1e-5);
  nahe(l.teile[3].anordnung[12], l.teile[2].anordnung[12], 1e-12, 0, "Gegenleiste hinter ihrem Stück: ");
  // bis kachelBreite ein Stück, knapp darüber zwei – das erste behält die Rolle „ablage“ (Bearbeiten behält sein Objekt)
  assert.deepEqual(hplan("ablage", { breite: 240 }).plan.teile.map((t) => t.rolle), ["ablage"]);
  assert.deepEqual(hplan("ablage", { breite: 240.5 }).plan.teile.map((t) => t.rolle), ["ablage", "ablage-2"]);
  hfehlt("ablage", { kachelBreite: 59 }, "kachelBreite", /mindestens 60 mm/);
});

// ── Einschwenken der Hakenstifte (Vierkant 38, Rund 1 Zoll) ──────────────────────────────────────────────────
// Seitenansicht (Ursprung: Mitte des Hakenstift-Lochs an der Plattenvorderseite, z aus der Wand, y nach oben; Platte
// z ∈ [−t, 0]). Bewegung: Drehung θ um X (θ > 0: Halter-Unterkante von der Wand weg) und Verschiebung (y, z) – Breitensuche
// im Raster 0,5° / 0,05 mm vom eingehängten Halter, bis Hakenstift, Steg und Stützstift ganz vor der Platte sind.
// Durchsteck-Teile (aus den Bausteinen des Plans, geschnitten je X-Schnitt – runde Löcher sind am Rand niedriger) gegen
// die Platte mit Löchern und die Wand dahinter; Rückwand und alles davor (breiter als ein Loch) bleiben vor z = 0.
// Berührung erlaubt (Teile um 0,02 geschrumpft).
type Rechteck = { z0: number; z1: number; y0: number; y1: number };
interface SchwenkGeo { teile: { punkte: P2[]; hindernisse: Rechteck[] }[]; wand: P2[] }
const GROSS = 500;
// Konvexes Vieleck (z, y) mit einer Halbebene schneiden: behält, was links der gerichteten Kante a → b liegt
function kappen(poly: P2[], a: P2, b: P2): P2[] {
  const seite = (q: P2) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
  const aus: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], sp = seite(p), sq = seite(q);
    if (sp >= 0) aus.push(p);
    if ((sp >= 0) !== (sq >= 0)) {
      const f = sp / (sp - sq);
      aus.push([p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]);
    }
  }
  return aus;
}
const flaecheVz = (poly: readonly P2[]) => poly.reduce((s, q, i) => s + q[0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * q[1], 0) / 2;
// y-Bereich eines Vielecks (x, y) auf der Senkrechten x
function yBereich(punkte: readonly P2[], x: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < punkte.length; i++) {
    const [ax, ay] = punkte[i], [bx, by] = punkte[(i + 1) % punkte.length];
    if ((ax - x) * (bx - x) > 1e-12) continue;
    const ys = Math.abs(bx - ax) < 1e-12 ? [ay, by] : [ay + ((x - ax) / (bx - ax)) * (by - ay)];
    for (const y of ys) (lo = Math.min(lo, y)), (hi = Math.max(hi, y));
  }
  return hi - lo > 1e-9 ? [lo, hi] : null;
}
const rechteckVz = (z0: number, z1: number, y0: number, y1: number): P2[] => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];
/**
 * Geometrie der Seitenansicht aus dem Plan. alt: die frühere Form (Rückwand bis zur Lochoberkante,
 * Stützstift oben ohne Luft, Hakenstift ohne Fase) – zur Gegenprobe, dass die Suche ein Sperren erkennt. stifte: andere
 * Stiftmaße als im Plan (Gegenprobe zum Halt: eine längere Fase, die dann auch den Steg schneidet).
 */
function schwenkGeometrie(p: HPlan, o: { wandHinten?: number; alt?: boolean; stifte?: Stifte } = {}): SchwenkGeo {
  const A = p.aufnahme as Stifte;
  const S: Stifte = o.stifte ?? (o.alt ? { ...A, luft: 0, fase: 0 } : A);
  const b = LW.stiftBausteine(S);
  const R = A.lochmass / 2, t = A.t, a = A.abstandY, rund = A.loch === "rund";
  const halb = (x: number) => (rund ? Math.sqrt(R * R - x * x) : R);
  const platte = (h: number): Rechteck[] => [
    { z0: -t, z1: 0, y0: -GROSS, y1: -a - h }, { z0: -t, z1: 0, y0: -a + h, y1: -h }, { z0: -t, z1: 0, y0: h, y1: GROSS },
    ...(o.wandHinten !== undefined ? [{ z0: -GROSS, z1: -(t + o.wandHinten), y0: -GROSS, y1: GROSS }] : []),
  ];
  const fase = flaecheVz(b.fase.punkte) < 0 ? [...b.fase.punkte].reverse() : b.fase.punkte; // gegen den Uhrzeigersinn
  const teile: SchwenkGeo["teile"] = [];
  // X-Schnitte: Mitte, Stegkante, Ende der flachen Unterseite und der flachen Oberseite des Stützstifts
  for (const x of [0, A.stegBreite / 2, A.flach, A.luft]) {
    const hindernisse = platte(halb(x));
    const raute = yBereich(b.raute.punkte, x);
    if (raute) {
      let stift = rechteckVz(b.raute.z1, b.raute.z0, raute[0], raute[1]);
      for (let i = 0; i < fase.length; i++) stift = kappen(stift, fase[i], fase[(i + 1) % fase.length]);
      if (flaecheVz(stift) < 0) stift.reverse();
      teile.push({ punkte: stift, hindernisse });
    }
    if (x <= A.stegBreite / 2 + 1e-9) {
      let steg = rechteckVz(b.steg.min[2], b.steg.max[2], b.steg.min[1], b.steg.max[1]);
      // die Fase des Plans endet unter dem Steg; nur eine längere (Gegenprobe) schneidet ihn
      if (o.stifte) for (let i = 0; i < fase.length; i++) steg = kappen(steg, fase[i], fase[(i + 1) % fase.length]);
      teile.push({ punkte: steg, hindernisse });
    }
    const stuetz = yBereich(b.stuetz.punkte, x);
    if (stuetz) teile.push({ punkte: rechteckVz(b.stuetz.z1, b.stuetz.z0, stuetz[0] - a, stuetz[1] - a), hindernisse });
  }
  // Rückwand und Körper davor: ihre Ecken bleiben vor der Platte (z ≥ 0)
  const yH = A.haken[0][1], H = o.alt ? yH + R : p.rueckwand.hoehe;
  const wand: P2[] = [[0, H - yH], [0, -yH]];
  for (const k of p.bausteine.plus.slice(1)) {
    if (k.art === "profil") for (const [z, y] of k.punkte) wand.push([z, y - yH]);
    else if (k.art === "quader") for (const z of [k.min[2], k.max[2]]) for (const y of [k.min[1], k.max[1]]) wand.push([z, y - yH]);
    else if (k.art === "zylinder") for (const z of [k.z - k.radius, k.z + k.radius]) for (const y of [k.y0, k.y1]) wand.push([z, y - yH]);
  }
  return { teile, wand };
}
/** Breitensuche im Konfigurationsraum; Ergebnis: raus (Weg gefunden), größter Winkel auf dem Weg, der Weg selbst. */
function schwenken(geo: SchwenkGeo, o: { dTh?: number; dS?: number; eps?: number; TH?: [number, number]; Y?: [number, number]; Z?: [number, number] } = {}) {
  const EPS = o.eps ?? 0.02, dTh = o.dTh ?? 0.5, dS = o.dS ?? 0.05;
  const TH = o.TH ?? [-4, 60], Y = o.Y ?? [-5, 9], Z = o.Z ?? [-1, 14];
  const nT = Math.round((TH[1] - TH[0]) / dTh) + 1, nY = Math.round((Y[1] - Y[0]) / dS) + 1, nZ = Math.round((Z[1] - Z[0]) / dS) + 1;
  // Teile um EPS schrumpfen (zur Mitte ihres Hüllrechtecks)
  const teile = geo.teile.map((t) => {
    const zs = t.punkte.map((q) => q[0]), ys = t.punkte.map((q) => q[1]);
    const mz = (Math.min(...zs) + Math.max(...zs)) / 2, my = (Math.min(...ys) + Math.max(...ys)) / 2;
    return { punkte: t.punkte.map(([z, y]) => [z + Math.sign(mz - z) * EPS, y + Math.sign(my - y) * EPS] as P2), hindernisse: t.hindernisse };
  });
  // je θ vorgerechnet: gedrehte Teile (Hüllrechteck, schräge Kantennormalen mit Projektionen) und kleinstes z der Wand-Ecken
  type Achse = { n: P2; p0: number; p1: number; r: P2[] };
  const vor: { z0: number; z1: number; y0: number; y1: number; achsen: Achse[]; hindernisse: Rechteck[] }[][] = [];
  const wandMin = new Float64Array(nT), stiftMin = new Float64Array(nT);
  for (let i = 0; i < nT; i++) {
    const th = ((TH[0] + i * dTh) * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th);
    const dreh = ([z, y]: P2): P2 => [z * c - y * s, z * s + y * c];
    wandMin[i] = Math.min(...geo.wand.map((q) => dreh(q)[0]));
    vor.push(
      teile.map((t) => {
        const q = t.punkte.map(dreh);
        const achsen: Achse[] = [];
        for (let k = 0; k < q.length; k++) {
          const [az, ay] = q[k], [bz, by] = q[(k + 1) % q.length];
          const l = Math.hypot(bz - az, by - ay);
          if (l < 1e-12) continue;
          const n: P2 = [-(by - ay) / l, (bz - az) / l];
          if (Math.abs(n[0]) < 1e-9 || Math.abs(n[1]) < 1e-9 || achsen.some((m) => Math.abs(m.n[0] * n[1] - m.n[1] * n[0]) < 1e-9)) continue;
          const proj = (pts: P2[]) => [Math.min(...pts.map(([z, y]) => z * n[0] + y * n[1])), Math.max(...pts.map(([z, y]) => z * n[0] + y * n[1]))] as P2;
          const [p0, p1] = proj(q);
          achsen.push({ n, p0, p1, r: t.hindernisse.map((h) => proj(rechteckVz(h.z0, h.z1, h.y0, h.y1))) });
        }
        const zs = q.map((v) => v[0]), ys = q.map((v) => v[1]);
        return { z0: Math.min(...zs), z1: Math.max(...zs), y0: Math.min(...ys), y1: Math.max(...ys), achsen, hindernisse: t.hindernisse };
      }),
    );
    stiftMin[i] = Math.min(...vor[i].map((t) => t.z0));
  }
  const frei = (i: number, j: number, k: number) => {
    const tz = Z[0] + k * dS, ty = Y[0] + j * dS;
    if (wandMin[i] + tz < -1e-9) return false;
    for (const t of vor[i]) {
      const z0 = t.z0 + tz, z1 = t.z1 + tz, y0 = t.y0 + ty, y1 = t.y1 + ty;
      for (let h = 0; h < t.hindernisse.length; h++) {
        const r = t.hindernisse[h];
        if (z1 <= r.z0 || z0 >= r.z1 || y1 <= r.y0 || y0 >= r.y1) continue;
        if (!t.achsen.some((ax) => ax.p1 + tz * ax.n[0] + ty * ax.n[1] <= ax.r[h][0] || ax.p0 + tz * ax.n[0] + ty * ax.n[1] >= ax.r[h][1])) return false;
      }
    }
    return true;
  };
  const idx = (i: number, j: number, k: number) => (i * nY + j) * nZ + k;
  const i0 = Math.round(-TH[0] / dTh), j0 = Math.round(-Y[0] / dS), k0 = Math.round(-Z[0] / dS);
  if (!frei(i0, j0, k0)) return { raus: false, start: false, thetaMax: 0, weg: [] as [number, number, number][], besucht: 0 };
  const besucht = new Uint8Array(nT * nY * nZ);
  let q = new Int32Array(1 << 20), von = new Int32Array(1 << 20);
  let kopf = 0, fuss = 0;
  const rein = (c: number, v: number) => {
    if (fuss === q.length) {
      const q2 = new Int32Array(q.length * 2), v2 = new Int32Array(q.length * 2);
      q2.set(q), v2.set(von);
      (q = q2), (von = v2);
    }
    (q[fuss] = c), (von[fuss++] = v);
  };
  besucht[idx(i0, j0, k0)] = 1;
  rein(idx(i0, j0, k0), -1);
  let ziel = -1, thetaMax = TH[0];
  while (kopf < fuss && ziel < 0) {
    const c = q[kopf], k = c % nZ, j = ((c - k) / nZ) % nY, i = (c - k - j * nZ) / (nY * nZ);
    thetaMax = Math.max(thetaMax, TH[0] + i * dTh);
    if (stiftMin[i] + Z[0] + k * dS >= EPS) ziel = kopf;
    else
      for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const i2 = i + di, j2 = j + dj, k2 = k + dk;
        if (i2 < 0 || i2 >= nT || j2 < 0 || j2 >= nY || k2 < 0 || k2 >= nZ) continue;
        const c2 = idx(i2, j2, k2);
        if (besucht[c2]) continue;
        besucht[c2] = 1;
        if (frei(i2, j2, k2)) rein(c2, kopf);
      }
    kopf++;
  }
  const weg: [number, number, number][] = [];
  for (let e = ziel; e >= 0; e = von[e]) {
    const c = q[e], k = c % nZ, j = ((c - k) / nZ) % nY, i = (c - k - j * nZ) / (nY * nZ);
    weg.push([TH[0] + i * dTh, +(Y[0] + j * dS).toFixed(4), +(Z[0] + k * dS).toFixed(4)]);
  }
  weg.reverse();
  return { raus: ziel >= 0, start: true, thetaMax: weg.length ? Math.max(...weg.map((w3) => w3[0])) : thetaMax, weg, besucht: fuss };
}
const SCHWENK_FAELLE: [string, number, number][] = [];
for (const system of ["vierkant38", "rund25"] as const)
  for (const t of [2, system === "vierkant38" ? 5 : 3.2, LW.STIFT.plattenMax[system]])
    for (const s of [0, 0.2, 0.6]) SCHWENK_FAELLE.push([system, t, s]);
const wege: Record<string, [number, number, number][]> = {};
await test("Einschwenken (Seitenansicht, Breitensuche): Hakenstift-Halter lassen sich von 2 mm bis zur Grenze (Vierkant 8, Rund 6,35) bei Spiel 0 … 0,6 höchstens 40° schräg einsetzen, mit der Wand PLATZ_HINTEN hinter der Platte; die alte Form sperrt", () => {
  const t0 = performance.now();
  const zeilen: string[] = [];
  for (const [system, t, s] of SCHWENK_FAELLE) {
    const p = hplan("haken", { system, plattenstaerke: t, spiel: s }).plan;
    const e = schwenken(schwenkGeometrie(p, { wandHinten: LW.PLATZ_HINTEN[system as "vierkant38"] }));
    assert.ok(e.start, `${system} t ${t} s ${s}: der eingehängte Halter steckt schon in der Platte`);
    assert.ok(e.raus && e.thetaMax <= 40, `${system} t ${t} s ${s}: ${e.raus ? `erst bei ${e.thetaMax}°` : `fest bis ${e.thetaMax}°`}`);
    wege[`${system}:${t}:${s}`] = e.weg;
    zeilen.push(`${system === "vierkant38" ? "V" : "R"} ${t}/${s}: ${e.thetaMax}°`);
  }
  // Gegenprobe: die frühere Form (Rückwand bis zur Lochoberkante, Stützstift ohne Luft, ohne Fase) sperrt
  for (const [system, t] of [["vierkant38", 5], ["rund25", 3.2]] as const) {
    const e = schwenken(schwenkGeometrie(hplan("haken", { system, plattenstaerke: t }).plan, { alt: true }));
    assert.ok(e.start && !e.raus && e.thetaMax < 10, `${system} t ${t}: alte Form ${e.raus ? "geht raus" : `fest bis ${e.thetaMax}°`}`);
  }
  // … und ohne Platz hinter der Platte steckt schon der eingehängte Halter in der Wand
  assert.equal(schwenken(schwenkGeometrie(hplan("haken", { system: "vierkant38", plattenstaerke: 5 }).plan, { wandHinten: 2 })).start, false);
  console.log(`  Einschwenken bis: ${zeilen.join(", ")} (${(performance.now() - t0).toFixed(0)} ms)`);
});

// Warum die Unterkante des Hakenstifts waagrecht durch die Platte läuft, obwohl sie im stehenden Druck frei hängt: sie
// sperrt. Kippt der Halter unten von der Wand weg, stößt sie hinten auf die Lochunterkante – der Steg kommt erst bei
// großem Schwenk durchs Loch. Mit einer 45°-Schräge ab der Rückwand (jede Schicht gestützt) gleitet der Stift dagegen
// auf der Lochkante nach unten und vorn heraus, sobald der Halter leicht kippt.
await test("Halt: die waagrechte Unterkante des Hakenstifts sperrt – mit höchstens 15° Schwenk kommt kein eingehängter Halter heraus (alle Fälle des Einschwenkens); Gegenprobe: mit einer 45°-Schräge ab der Rückwand statt der frei hängenden Kante rutscht er schon unter 12° heraus", () => {
  const t0 = performance.now();
  for (const [system, t, s] of SCHWENK_FAELLE) {
    const p = hplan("haken", { system, plattenstaerke: t, spiel: s }).plan;
    const e = schwenken(schwenkGeometrie(p, { wandHinten: LW.PLATZ_HINTEN[system as "vierkant38"] }), { TH: [-4, 15] });
    assert.ok(e.start && !e.raus, `${system} t ${t} s ${s}: der Halter löst sich schon bei ${e.thetaMax}° Schwenk`);
  }
  // Gegenprobe: derselbe Stift, die Fase aber von der Rückwand an (so lang wie der ganze Stift) – druckbar ohne freie
  // Kante, doch der Halter hält nicht mehr; ohne die längere Fase sperrt dieselbe Suche (oben)
  const zeilen: string[] = [];
  for (const [system, t] of [["vierkant38", 5], ["rund25", 2]] as const) {
    const p = hplan("haken", { system, plattenstaerke: t }).plan;
    const A = p.aufnahme as Stifte;
    const hals = A.rauteH - (A.t + A.spiel); // so hoch bleibt die Raute an der Plattenrückseite
    assert.ok(hals > 1.2, `${system}: Hals ${hals}`);
    const e = schwenken(schwenkGeometrie(p, { wandHinten: LW.PLATZ_HINTEN[system], stifte: { ...A, fase: A.t + A.spiel + A.steg } }), { TH: [-4, 12] });
    assert.ok(e.start && e.raus && e.thetaMax <= 12, `${system} t ${t}: mit Schräge ab der Rückwand ${e.raus ? `erst bei ${e.thetaMax}°` : "fest"}`);
    zeilen.push(`${system === "vierkant38" ? "V" : "R"} ${t}: ${e.thetaMax}°`);
  }
  console.log(`  mit 45°-Schräge ab der Rückwand heraus bei: ${zeilen.join(", ")} – mit der waagrechten Kante frühestens über 15° (${(performance.now() - t0).toFixed(0)} ms)`);
});

// Ersatz-Kern auf Ebene der Plugin-API: jeder angelegte Körper muss im Ruf wieder freigegeben, dem Teil-Cache übergeben
// oder Ergebnis sein – sonst leben z. B. alle einbacken-Kopien einer großen Platte bis zum Ende des Rufs
function protokollKern() {
  let n = 0;
  const lebend = new Map<number, string>(), cache = new Set<number>();
  let freigegeben = 0;
  const neu = (art: string) => async () => {
    lebend.set(++n, art);
    return n;
  };
  const kern = {
    quader: neu("quader"), zylinder: neu("zylinder"), kugel: neu("kugel"), kegel: neu("kegel"), kurve: neu("kurve"), hochziehen: neu("hochziehen"),
    drehen: neu("drehen"), vereinen: neu("vereinen"), abziehen: neu("abziehen"), schneiden: neu("schneiden"), einbacken: neu("einbacken"),
    fase: neu("fase"), rundung: neu("rundung"), schale: neu("schale"), werkzeug: neu("werkzeug"),
    regionen: async () => [await neu("bereich")()],
    freigeben: async (hs: number | number[]) => {
      for (const h of [hs].flat()) {
        assert.ok(!cache.has(h), `Körper ${h} des Teil-Caches freigegeben`);
        if (lebend.delete(h)) freigegeben++;
      }
    },
    cache: {
      teil: async (_schluessel: string, bauen: () => Promise<number>) => {
        const h = await bauen();
        assert.ok(lebend.delete(h), "der Teil-Cache bekommt einen Körper dieses Baus");
        cache.add(h);
        return h;
      },
      werkzeug: async () => {
        cache.add(++n);
        return n;
      },
    },
  };
  return { kern, lebend, cache, freigegeben: () => freigegeben };
}
await test("Zwischenkörper: jeder Bau gibt einbacken-Kopien, Kurven, Bereiche und Zwischenstände noch im Ruf frei (protokollierender Ersatz-Kern, Platten und Halter, voll und Umriss)", async () => {
  const o = { signal: new AbortController().signal, stufe: "voll", fortschritt: () => {} };
  const pruefen = async (name: string, bauen: (k: unknown) => Promise<{ teile: { handle: number }[] }>, kopienMin = 0) => {
    const m = protokollKern();
    const r = await bauen(m.kern);
    const ergebnis = new Set(r.teile.map((t) => t.handle));
    const rest = [...m.lebend].filter(([h]) => !ergebnis.has(h));
    assert.deepEqual(rest, [], `${name}: nach dem Ruf noch lebendig`);
    assert.ok(m.freigegeben() >= kopienMin, `${name}: nur ${m.freigegeben()} freigegeben, mindestens ${kopienMin} Kopien`);
  };
  for (const x of [w(), w({ system: "leiste", hoehe: 60, staerke: 12 }), w({ breite: 600, hoehe: 400 }), w({ system: "rund25", breite: 520, abstand: 10, schrauben: "m4", kachelBreite: 260 })]) {
    const p = plan(x).plan;
    // je Körper: Löcher + Bohrungen + Senkungen + Abstandshalter als einbacken-Kopien
    const kopien = p.koerper.reduce((s, k) => s + k.loecher + k.schrauben.length * (2 + (p.abstand > 0 ? 1 : 0)), 0);
    await pruefen(`Platte ${x.system} ${x.breite}`, (k) => LW.lochwandTeile(k, p, o), kopien);
    await pruefen(`Platte ${x.system} ${x.breite} Umriss`, (k) => LW.lochwandUmriss(k, p, { ...o, stufe: "umriss" }));
  }
  for (const [art, x] of [["haken", {}], ["haken", { system: "vierkant38" }], ["haken", { system: "flach" }], ["haken", { system: "leiste", plattenstaerke: 12 }], ["becher", { system: "rund25" }], ["ablage", { breite: 500 }], ["ablage", { system: "leiste", plattenstaerke: 12, breite: 300 }]] as [HArt, HWerte][]) {
    const p = hplan(art, x).plan;
    const A = p.aufnahme;
    const kopien = A.art === "klemmfuss" ? 2 * A.fuesse.length : A.art === "stifte" ? 2 * A.spalten : 2 * A.stellen.length;
    await pruefen(`${art} ${JSON.stringify(x)}`, (k) => LW.halterTeile(k, p, o), kopien);
    await pruefen(`${art} ${JSON.stringify(x)} Umriss`, (k) => LW.halterUmriss(k, p, { ...o, stufe: "umriss" }));
  }
});

// ── 2. Kern ──────────────────────────────────────────────────────────────────────────────────────────────────

if (process.argv.includes("--rein")) {
  console.log(`\n${n} Lochwand-Tests bestanden (rein).`);
  process.exit(0);
}
const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
const lochwand = await zellenPluginLaden("lochwand");
// Im Register mit dem Namensraum des Plugins (bruecke.ts zellenArt): „platte“ → „lochwand--platte“
const ART = `lochwand--${LW.ARTEN.platte}`;
assert.deepEqual(LW.ARTEN, { platte: "platte", haken: "haken", becher: "becher", ablage: "ablage" });
const PLATTE = erzeugerDef(ART)!;
assert.ok(PLATTE, `das Plugin meldet den Erzeuger „${ART}“ an`);
assert.deepEqual(PLATTE.plugin, { id: "lochwand", name: "Lochwand", version: "1.0.0" });
for (const allgemein of ["platte", "haken", "becher", "ablage"]) assert.equal(erzeugerDef(allgemein), undefined, `„${allgemein}“ bleibt im Register frei`);
const info = (h: Handle) => kern.anfrage("info", { handle: h }) as Promise<Info>;
const wb = new Werkzeugbau(kern);
type Sitzung = ReturnType<Werkzeugbau["sitzung"]>;
// Ein Bau über die Brücke (Plan aus der Zelle im Umschlag ZellPlan) – alles in einer Sitzung des Teil-Caches, die erst
// nach den Prüfungen abgegeben wird (sonst dürfte der Cache die Körper verdrängen)
async function mitSitzung<T>(f: (s: Sitzung) => Promise<T>, cache: Werkzeugbau = wb): Promise<T> {
  const s = cache.sitzung();
  try {
    return await f(s);
  } finally {
    s.abgeben();
  }
}
async function zellPlan(x: Werte): Promise<ZellPlan> {
  const g = await PLATTE.plan(x);
  assert.ok(g.ok, g.ok ? "" : g.fehler);
  const zp = g.plan as ZellPlan;
  assert.deepEqual(zp.roh, plan(x).plan, "der Plan aus der Zelle ist der reine Plan");
  return zp;
}
const optionen = (s: Sitzung, signal = new AbortController().signal, belegen: (h: Handle) => void = () => {}): BauOptionen => ({ signal, cache: s, belegen });
// Teile prüfen: gültig, je Teil ein Körper, gleiche Körper = gleiches Handle, V = Plan, Welt-Hülle = Plan
async function teilePruefen(p: Plan, bau: Pick<BauErgebnis, "teile">, o: { volumen?: "voll" | "rohling" } = {}) {
  assert.equal(bau.teile.length, p.kacheln.length);
  const handleVon = new Map<number, Handle>();
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let v = 0;
  for (const [i, t] of bau.teile.entries()) {
    const k = p.kacheln[i];
    assert.deepEqual([t.rolle, t.name, t.druckOben, t.druckbar], [k.rolle, k.name, [0, 0, 1], true]);
    assert.deepEqual(t.anordnung, k.anordnung);
    if (handleVon.has(k.koerper)) assert.equal(t.handle, handleVon.get(k.koerper), "gleiche Kacheln = EIN Körper");
    handleVon.set(k.koerper, t.handle);
    const i2 = await info(t.handle);
    assert.ok(i2.gueltig, `${k.rolle} ungültig`);
    assert.equal(i2.koerper, 1, `${k.rolle}: ${i2.koerper} Körper`);
    const soll = o.volumen === "rohling" ? p.koerper[k.koerper].rohlingVolumen : p.koerper[k.koerper].volumen;
    nahe(i2.volumen, soll, 1e-3, 1e-7, `${k.rolle} Volumen: `);
    v += i2.volumen;
    for (const q of [anwenden(t.anordnung, i2.min), anwenden(t.anordnung, i2.max)]) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
  }
  assert.equal(new Set(bau.teile.map((t) => t.handle)).size, p.koerper.length, "so viele Handles wie verschiedene Körper");
  if (o.volumen !== "rohling") nahe(v, p.volumen, 1e-3, 1e-7, "Σ Volumen: ");
  for (let a = 0; a < 3; a++) {
    nahe(min[a], p.huelle.min[a], 1e-6, 0, `Hülle min[${a}]: `);
    nahe(max[a], p.huelle.max[a], 1e-6, 0, `Hülle max[${a}]: `);
  }
}
async function bauenVoll(x: Werte, s: Sitzung): Promise<{ p: Plan; bau: BauErgebnis }> {
  const zp = await zellPlan(x);
  const bau = await PLATTE.bauen(kern, zp, optionen(s));
  return { p: zp.roh as Plan, bau };
}
// Senkrechte Zylinder eines Körpers mit Radius r: ihre Achsen (Welt, über die Anordnung des Teils)
const zylinder = (i: Info, r: number, anordnung: number[]) =>
  i.flaechen.filter((f) => f.typ === "zylinder" && f.achse && Math.abs(f.achse.radius - r) < 1e-6 && Math.abs(Math.abs(f.achse.richtung[2]) - 1) < 1e-9).map((f) => anwenden(anordnung, [f.achse!.punkt[0], f.achse!.punkt[1], 0]));

let vorgabeMs = 0;
await test(`[${kernArt}] Vorgabe 240 × 200 Schlitz: gültig, ein Körper, V = Platte − Löcher, Hülle = Plan, Schlitze und Senklöcher an den Planstellen; Bauzeit`, async () => {
  const frisch = new Werkzeugbau(kern);
  await mitSitzung(async (s) => {
    const zp = await zellPlan(w());
    assert.equal(zp.vorschau, "voll");
    const t0 = performance.now();
    const bau = await PLATTE.bauen(kern, zp, optionen(s));
    vorgabeMs = performance.now() - t0;
    const p = zp.roh as Plan;
    await teilePruefen(p, bau);
    const i = await info(bau.teile[0].handle);
    // jeder Schlitz = zwei Halbzylinder r 2,6 bei y ± 5; Senklöcher = Zylinder r 2,75; Außenecken r 8
    const soll = sollLoecher(w()).ps;
    assert.deepEqual(menge(zylinder(i, 2.6, bau.teile[0].anordnung)), menge(soll.flatMap(([x, y]) => [[x, y - 5], [x, y + 5]] as P2[])));
    assert.deepEqual(menge(zylinder(i, 2.75, bau.teile[0].anordnung)), menge(p.koerper[0].schrauben));
    assert.equal(menge(zylinder(i, 8, bau.teile[0].anordnung)).length, 4);
    const kegel = i.flaechen.filter((f) => f.typ === "kegel");
    assert.deepEqual(menge(kegel.map((f) => f.mitte)), menge(p.koerper[0].schrauben), "Senkungen 90° an den Senklöchern");
    for (const f of kegel) assert.ok(f.mitte[2] < 2.45 && f.mitte[2] > 0, "Senkung an der Vorderseite (Z = 0, Bett)");
    // derselbe Plan noch einmal: aus dem Teil-Cache, kein neuer Kernbau
    const bauten = frisch.bauten;
    assert.equal((await PLATTE.bauen(kern, await zellPlan(w()), optionen(s))).teile[0].handle, bau.teile[0].handle);
    assert.equal(frisch.bauten, bauten);
  }, frisch);
  await frisch.leeren();
  console.log(`  Bauzeit Vorgabe (240 × 200 × 5, 60 Schlitze, 4 Senklöcher): ${vorgabeMs.toFixed(0)} ms (${kernArt})`);
});

await test(`[${kernArt}] Vierkant 38 und Rund 1 Zoll: V analytisch, Lochlagen aus den Seiten- bzw. Zylinderflächen`, async () => {
  await mitSitzung(async (s) => {
    for (const system of ["vierkant38", "rund25"] as const) {
      const x = w({ system });
      const { p, bau } = await bauenVoll(x, s);
      await teilePruefen(p, bau);
      const i = await info(bau.teile[0].handle);
      const soll = menge(sollLoecher(x).ps);
      if (system === "rund25") assert.deepEqual(menge(zylinder(i, 3.275, bau.teile[0].anordnung)), soll);
      else {
        // Seitenflächen der Vierkantlöcher (10,2 × 5; die Außennormale des Körpers zeigt waagrecht ins Loch):
        // Flächenmitte + n · 5,1 = Lochmitte
        const seiten = i.flaechen.filter((f) => f.typ === "eben" && f.ebene && Math.abs(f.ebene.normale[2]) < 1e-9 && Math.abs(f.flaeche - 10.2 * 5) < 1e-6);
        assert.equal(seiten.length, 4 * 30);
        assert.deepEqual(menge(seiten.map((f) => [f.mitte[0] + f.ebene!.normale[0] * 5.1, f.mitte[1] + f.ebene!.normale[1] * 5.1] as P2)), soll);
      }
    }
  });
});

await test(`[${kernArt}] Französische Leiste: Profil-Volumen, Fase 45° oben an der Wandseite, Senklöcher unter der Fase, Stücke = EIN Körper`, async () => {
  await mitSitzung(async (s) => {
    const x = w({ system: "leiste", breite: 480, hoehe: 60, staerke: 12, rand: 20, kachelBreite: 240 });
    const { p, bau } = await bauenVoll(x, s);
    await teilePruefen(p, bau);
    const i = await info(bau.teile[0].handle);
    // die Fase: Ebene mit Normale (0, ½√2, ½√2) – nach oben und zur Wand (Z = Rückseite), 240 × 11·√2
    const fase = i.flaechen.filter((f) => f.typ === "eben" && f.ebene && Math.abs(f.ebene.normale[1] - Math.SQRT1_2) < 1e-9 && Math.abs(f.ebene.normale[2] - Math.SQRT1_2) < 1e-9);
    assert.equal(fase.length, 1);
    nahe(fase[0].flaeche, 240 * 11 * Math.SQRT2, 1e-6);
    nahe(fase[0].mitte[1], 30 - 5.5, 1e-9);
    nahe(fase[0].mitte[2], 12 - 5.5, 1e-9);
    assert.deepEqual(menge(zylinder(i, 2.75, bau.teile[0].anordnung)), menge([[-220, -5.5], [-20, -5.5]]));
    // nach oben (Druck, +Z) zeigt nur die Rückseite und die Fase – keine Überhänge außer den 45°-Senkungen am Bett
    for (const f of i.flaechen.filter((g) => g.typ === "eben" && g.ebene!.normale[2] < -1e-9)) nahe(f.mitte[2], 0, 1e-9, 0, "nach unten nur die Vorderseite auf dem Bett: ");
  });
});

await test(`[${kernArt}] Kacheln: gleiche (auch um 180° gedrehte) Kacheln sind EIN Körper, Löcher aller Teile = Raster der ganzen Platte`, async () => {
  await mitSitzung(async (s) => {
    for (const x of [w({ breite: 480 }), w({ breite: 600, hoehe: 400 })]) {
      const { p, bau } = await bauenVoll(x, s);
      await teilePruefen(p, bau);
      const achsen: Vec3[] = [];
      for (const t of bau.teile) achsen.push(...zylinder(await info(t.handle), 2.6, t.anordnung));
      assert.deepEqual(menge(achsen), menge(sollLoecher(x).ps.flatMap(([a, b]) => [[a, b - 5], [a, b + 5]] as P2[])));
    }
  });
});

await test(`[${kernArt}] Abstandshalter (Rund 1 Zoll, M4, 10 mm): Platte + Buchsen Ø 12, Bohrung durch, Hülle Z = Stärke + Abstand`, async () => {
  await mitSitzung(async (s) => {
    const x = w({ system: "rund25", breite: 520, abstand: 10, schrauben: "m4", kachelBreite: 260 });
    const { p, bau } = await bauenVoll(x, s);
    await teilePruefen(p, bau);
    assert.equal(p.koerper.length, 1);
    nahe(p.huelle.max[2], 15, 1e-12);
    const i = await info(bau.teile[0].handle);
    assert.equal(menge(zylinder(i, 6, bau.teile[0].anordnung)).length, 4, "4 Buchsen Ø 12");
    assert.deepEqual(menge(zylinder(i, 2.25, bau.teile[0].anordnung)), menge(p.koerper[0].schrauben.map((q) => welt(p.kacheln[0], q))));
    nahe(p.volumen, 2 * ((260 * 200 - 2 * ecke(8)) * 5 + 4 * Math.PI * 36 * 10 - 80 * SOLL.rund25(0.2).flaeche * 5 - 4 * senk(4.5, 9.4, 15)), 1e-6);
  });
});

await test(`[${kernArt}] Umriss-Stufe: glatte Platte je Körper (Rohling, mit Buchsen), Volumen = Umriss analytisch; die Leiste ganz`, async () => {
  await mitSitzung(async (s) => {
    for (const x of [w({ breite: 600, hoehe: 400 }), w({ abstand: 8 }), w({ system: "leiste", hoehe: 60, staerke: 12 })]) {
      const p = plan(x).plan;
      const r = await lochwand.leitung.bauen(LW.ARTEN.platte, p, { kern, stufe: "umriss", cache: s, signal: new AbortController().signal }); // die Zelle kennt ihre Art ohne Namensraum
      await teilePruefen(p, { teile: r.teile.map((t) => ({ rolle: t.rolle, name: t.name, handle: t.handle, anordnung: t.anordnung!, druckOben: t.druckOben, druckbar: t.druckbar ?? true })) }, { volumen: "rohling" });
      for (const t of r.teile) assert.equal(t.geliehen, true, "der Umriss kommt aus dem Teil-Cache");
    }
    // innere Kachel ohne runde Ecken: glatte Platte + Abstandshalter Ø 13 × 5 an ihren Senklöchern
    const innen = plan({ breite: 600, hoehe: 400 }).plan.koerper[1];
    assert.deepEqual(innen.radien, [0, 0, 0, 0]);
    nahe(innen.rohlingVolumen, 200 * 200 * 5 + innen.schrauben.length * Math.PI * 6.5 ** 2 * 5, 1e-9);
  });
});

await test(`[${kernArt}] Abbruch vor dem Bau: kein Handle belegt; mitten im Bau: danach keine Kernanfrage außer Freigeben`, async () => {
  const c = new AbortController();
  c.abort();
  const hs: Handle[] = [];
  await mitSitzung(async (s) => {
    await assert.rejects(() => PLATTE.bauen(kern, { roh: plan().plan, vorschau: "voll" } satisfies ZellPlan, optionen(s, c.signal, (h) => hs.push(h))));
  }, new Werkzeugbau(kern));
  assert.deepEqual(hs, []);
  // Abbruch mitten im Bau: bei der ersten Boolean-Anfrage des Plugins (Abstandshalter vereinen) – eine einzelne, nicht
  // die eines Werkzeugbaus des Wirts (der Werkzeug-Cache bekommt das Signal wie in der App)
  const mitten = new AbortController();
  let rufe = 0;
  const danach: Art[] = [];
  const zaehlend: KernV2 = {
    anfrage: ((art: Art, d: unknown, o?: { signal?: AbortSignal }) => {
      if (mitten.signal.aborted) danach.push(art);
      else {
        rufe++;
        if (art === "boolean") mitten.abort();
      }
      return kern.anfrage(art, d as never, o);
    }) as KernV2["anfrage"],
  };
  const eigen = new Werkzeugbau(zaehlend, { signal: mitten.signal });
  await mitSitzung(async (s) => {
    await assert.rejects(PLATTE.bauen(zaehlend, { roh: plan({ breite: 300 }).plan, vorschau: "voll" } satisfies ZellPlan, optionen(s, mitten.signal)), (e: Error) => e.name === "AbortError" || /abgebrochen/i.test(e.message));
  }, eigen);
  assert.ok(mitten.signal.aborted && rufe > 10, `abgebrochen nach ${rufe} Anfragen`);
  assert.deepEqual(danach.filter((a) => a !== "freigeben"), [], "nach dem Abbrechen baut nichts mehr");
  await eigen.leeren();
});

// Zufallsprobe: seed-fest, je System gleich oft; je Zahl 20 % Minimum, 20 % Maximum, sonst gleichverteilt (auf das
// Raster des Felds gerundet). Kostenbremse für den Kernbau: mehr als 400 Schnitte über alle verschiedenen Körper oder
// mehr als 150 Teile werden neu gezogen (die großen Pläne prüft der reine Teil)
const GRENZEN: [keyof Werte, number, number, number][] = [["breite", 40, 2000, 1], ["hoehe", 40, 2000, 1], ["staerke", 2, 30, 0.5], ["rand", 3, 50, 0.5], ["lochspiel", 0, 0.6, 0.05], ["abstand", 0, 40, 1], ["kachelBreite", 60, 600, 1], ["kachelHoehe", 60, 600, 1]];
await test(`[${kernArt}] Zufallsprobe (seed 0x10c4): 40 Wertesätze aller Systeme inkl. Extremen – Plan ok oder fw.fehler mit Feld, gebaut gültig, ein Körper je Teil, V = Plan`, async () => {
  const z = zufall(0x10c4);
  let gebaut = 0, abgelehnt = 0, neu = 0, extreme = 0;
  const felder = new Map<string, number>();
  const systeme = ["schlitz", "vierkant38", "rund25", "leiste"];
  const proben = new Werkzeugbau(kern);
  // Grenzen wie im Dialog (fragen: bei der Leiste Höhe bis 200 und ab Fase + Wandseite) – die Stärke zuerst, sie
  // bestimmt die Untergrenze der Leistenhöhe
  const zahl = (min: number, max: number, schritt: number) => {
    const u = z();
    return u < 0.2 ? min : u < 0.4 ? max : Math.min(max, Math.max(min, Math.round((min + z() * (max - min)) / schritt) * schritt));
  };
  const ziehen = (system: string): { x: Werte; r: Ergebnis; grenzen: Map<string, [number, number]> } => {
    for (;;) {
      const v: Record<string, number | string> = { system, schrauben: ["keine", "m4", "m5"][Math.floor(z() * 3)] };
      const grenzen = new Map<string, [number, number]>();
      for (const k of ["staerke", ...GRENZEN.map((g) => g[0]).filter((k) => k !== "staerke")]) {
        const [, min0, max0, schritt] = GRENZEN.find((g) => g[0] === k)!;
        const f = (lochwandFragen({ ...lochwandVorgaben(), ...v }).felder ?? {})[k] as { min?: number; max?: number } | undefined;
        const min = Math.max(min0, f?.min ?? min0), max = Math.min(max0, f?.max ?? max0);
        grenzen.set(k, [min, max]);
        v[k] = zahl(min, max, schritt);
      }
      const x = v as Werte;
      const r = lochwandPlanen(x);
      if (!r.ok || (r.plan.schnitte <= 400 && r.plan.kacheln.length <= 150)) return { x, r, grenzen };
      neu++;
    }
  };
  for (let i = 0; i < 40; i++) {
    const { x, r, grenzen } = ziehen(systeme[i % 4]);
    extreme += [...grenzen].filter(([k, [min, max]]) => x[k as keyof Werte] === min || x[k as keyof Werte] === max).length;
    const g = await PLATTE.plan(x);
    assert.equal(g.ok, r.ok, JSON.stringify(x));
    if (!r.ok) {
      abgelehnt++;
      felder.set(`${x.system}:${r.feld}`, (felder.get(`${x.system}:${r.feld}`) ?? 0) + 1);
      assert.ok(r.feld && Object.hasOwn(x, r.feld), `${JSON.stringify(x)}: ${r.fehler} ohne Feld`);
      assert.ok(!g.ok && g.feld === r.feld && g.fehler === r.fehler, `Brücke: ${JSON.stringify(g)}`);
      continue;
    }
    const p = r.plan;
    await mitSitzung(async (s) => {
      const bau = await PLATTE.bauen(kern, (g as { plan: ZellPlan }).plan, optionen(s));
      await teilePruefen(p, bau);
    }, proben);
    gebaut++;
    if (gebaut % 8 === 0) await proben.leeren();
  }
  await proben.leeren();
  console.log(`  ${gebaut} gebaut, ${abgelehnt} mit fw.fehler abgelehnt (${[...felder].map(([k, v]) => `${k} ${v}`).join(", ")}), ${neu} zu teure neu gezogen, ${extreme} Grenzwerte`);
  assert.ok(gebaut >= 25, `${gebaut} gebaut`);
  assert.ok(extreme >= 40, "Extreme dabei");
});

// ── 2b. Halter im Kern ───────────────────────────────────────────────────────────────────────────────────────

type Def = NonNullable<ReturnType<typeof erzeugerDef>>;
const HALTER = Object.fromEntries(HALTER_ARTEN.map((a) => [a, erzeugerDef(`lochwand--${LW.ARTEN[a]}`)!])) as Record<HArt, Def>;
for (const a of HALTER_ARTEN) assert.deepEqual(HALTER[a]?.plugin, { id: "lochwand", name: "Lochwand", version: "1.0.0" }, `das Plugin meldet „${LW.ARTEN[a]}“ an`);
async function halterZellPlan(art: HArt, x: HWerte): Promise<ZellPlan> {
  const g = await HALTER[art].plan(hw(art, x));
  assert.ok(g.ok, g.ok ? "" : `${art}: ${g.fehler}`);
  const zp = g.plan as ZellPlan;
  assert.deepEqual(zp.roh, hplan(art, x).plan, "der Plan aus der Zelle ist der reine Plan");
  return zp;
}
// Teile prüfen: gültig, je Teil ein Körper, Drucklage, V = Plan; voll auch die Hülle je Teil und zusammen = Plan
async function halterPruefen(p: HPlan, bau: Pick<BauErgebnis, "teile">, o: { volumen?: "voll" | "rohling" } = {}) {
  assert.equal(bau.teile.length, p.teile.length);
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [n, t] of bau.teile.entries()) {
    const soll = p.teile[n];
    assert.deepEqual([t.rolle, t.name, t.druckOben, t.druckbar ?? true], [soll.rolle, soll.name, [0, 0, 1], true]);
    assert.deepEqual(t.anordnung, soll.anordnung);
    const i = await info(t.handle);
    assert.ok(i.gueltig, `${p.art}/${soll.rolle} ungültig`);
    assert.equal(i.koerper, 1, `${p.art}/${soll.rolle}: ${i.koerper} Körper`);
    nahe(i.volumen, o.volumen === "rohling" ? soll.rohlingVolumen : soll.volumen, 1e-3, 1e-7, `${p.art}/${soll.rolle} Volumen: `);
    if (o.volumen === "rohling") continue;
    for (let a = 0; a < 3; a++) {
      nahe(i.min[a], soll.huelle.min[a], 1e-6, 0, `${p.art}/${soll.rolle} min[${a}]: `);
      nahe(i.max[a], soll.huelle.max[a], 1e-6, 0, `${p.art}/${soll.rolle} max[${a}]: `);
    }
    for (const q of [anwenden(t.anordnung, i.min), anwenden(t.anordnung, i.max)]) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
  }
  if (o.volumen !== "rohling")
    for (let a = 0; a < 3; a++) {
      nahe(min[a], p.huelle.min[a], 1e-6, 0, `Hülle min[${a}]: `);
      nahe(max[a], p.huelle.max[a], 1e-6, 0, `Hülle max[${a}]: `);
    }
}
async function halterBauen(art: HArt, x: HWerte, s: Sitzung): Promise<{ p: HPlan; bau: BauErgebnis }> {
  const zp = await halterZellPlan(art, x);
  const bau = await HALTER[art].bauen(kern, zp, optionen(s));
  const p = zp.roh as HPlan;
  await halterPruefen(p, bau);
  return { p, bau };
}
// Ebene Flächen mit Normale n (Druckkoordinaten des Teils)
const ebeneMit = (i: Info, n: Vec3) => i.flaechen.filter((f) => f.typ === "eben" && f.ebene && n.every((v, a) => Math.abs(f.ebene!.normale[a] - v) < 1e-9));

const bauzeiten: string[] = [];
await test(`[${kernArt}] Halter-Vorgaben (Haken, Becher, Ablage im Schlitzraster): gültig, ein Körper, V und Hülle = Plan, Widerhaken an jedem Fuß; Bauzeit`, async () => {
  for (const art of HALTER_ARTEN) {
    const frisch = new Werkzeugbau(kern);
    await mitSitzung(async (s) => {
      const zp = await halterZellPlan(art, {});
      const t0 = performance.now();
      const bau = await HALTER[art].bauen(kern, zp, optionen(s));
      const ms = performance.now() - t0;
      const p = zp.roh as HPlan;
      await halterPruefen(p, bau);
      // Fangfläche jedes Widerhakens: eben, zur Platte gewandt (Druck −Y), t + s hinter der Rückwand
      const A = p.aufnahme as Klemmfuss;
      const i = await info(bau.teile[0].handle);
      const fang = ebeneMit(i, [0, -1, 0]).filter((f) => Math.abs(f.mitte[1] - A.a) < 1e-6);
      assert.equal(fang.length, 2 * A.fuesse.length, `${art}: ${fang.length} Fangflächen`);
      assert.deepEqual(menge(fang.map((f) => [Math.round(f.mitte[0] / 20) * 20, 0] as P2)), menge(A.fuesse.map(([x]) => [x, 0] as P2)), "je Fuß zwei Fangflächen (±2,7 um die Fußmitte)");
      // derselbe Plan noch einmal: aus dem Teil-Cache
      const bauten = frisch.bauten;
      assert.equal((await HALTER[art].bauen(kern, await halterZellPlan(art, {}), optionen(s))).teile[0].handle, bau.teile[0].handle);
      assert.equal(frisch.bauten, bauten);
      bauzeiten.push(`${art} ${ms.toFixed(0)} ms`);
    }, frisch);
    await frisch.leeren();
  }
  console.log(`  Bauzeit der Vorgaben (${kernArt}): ${bauzeiten.join(", ")}`);
});

await test(`[${kernArt}] Haken in allen Systemen: Stifte (Vierkant 38, Rund 1 Zoll), Senklöcher (flach), Halter + Gegenleiste (Leiste) – gültig, V und Hülle = Plan, Merkmale an den Planstellen`, async () => {
  await mitSitzung(async (s) => {
    for (const system of ["vierkant38", "rund25"] as const) {
      const { p, bau } = await halterBauen("haken", { system, plattenstaerke: 3 }, s);
      const A = p.aufnahme as Stifte;
      const i = await info(bau.teile[0].handle);
      // Steg des Hakenstifts: Rückseite (Druck +Y) bei t + s + Steg, Oberkante über dem Loch
      const rueck = ebeneMit(i, [0, 1, 0]).filter((f) => Math.abs(f.mitte[1] - (A.t + A.spiel + A.steg)) < 1e-6);
      assert.ok(rueck.length >= 1, `${system}: Rückseite des Hakenstifts`);
      nahe(i.max[2], A.haken[0][1] + A.lochmass / 2 + A.ueber, 1e-6, 0, `${system} Stegoberkante: `);
      // Rautenflächen 45° (Normale (±½√2, 0, ±½√2)): je Stift 4, die Stützstifte unten flach dazu
      const schraeg = i.flaechen.filter((f) => f.typ === "eben" && f.ebene && Math.abs(Math.abs(f.ebene.normale[0]) - Math.SQRT1_2) < 1e-9 && Math.abs(Math.abs(f.ebene.normale[2]) - Math.SQRT1_2) < 1e-9);
      assert.ok(schraeg.length >= 4 * 2 * A.spalten - 2 * A.spalten, `${system}: ${schraeg.length} Rautenflächen`);
    }
    // flach: zwei Senklöcher (Bohrung r 2,25 längs Y, Kegel vorn) an den Planstellen
    const { p: f, bau: fb } = await halterBauen("haken", { system: "flach" }, s);
    const fi = await info(fb.teile[0].handle);
    const bohr = fi.flaechen.filter((x) => x.typ === "zylinder" && x.achse && Math.abs(x.achse.radius - 2.25) < 1e-6 && Math.abs(Math.abs(x.achse.richtung[1]) - 1) < 1e-9);
    assert.deepEqual(menge(bohr.map((x) => [x.achse!.punkt[0], x.achse!.punkt[2]] as P2)), menge((f.aufnahme as Schrauben).stellen));
    const kegel = fi.flaechen.filter((x) => x.typ === "kegel" && x.achse);
    assert.deepEqual(menge(kegel.map((x) => [x.achse!.punkt[0], x.achse!.punkt[2]] as P2)), menge((f.aufnahme as Schrauben).stellen), "Senkungen an den Senklöchern");
    // die Senkung liegt vorn (Wand-z = d → Druck y = −d): Kegelfläche zwischen −d und −d + Senktiefe, der große Kreis
    // (Ø 9,4) in der Vorderfläche der Rückwand – hinten säße der Schraubenkopf nicht bündig
    const d = f.rueckwand.staerke, senkTiefe = (f.aufnahme as Schrauben).senkTiefe;
    for (const k of kegel) assert.ok(k.mitte[1] > -d && k.mitte[1] < -d + senkTiefe, `Senkung bei Druck-y ${k.mitte[1]} statt vorn (−${d} … −${d - senkTiefe})`);
    const grosseKreise = fi.kanten.filter((k) => k.typ === "kreis" && k.kreis && Math.abs(k.kreis.radius - 4.7) < 1e-6);
    assert.deepEqual(menge(grosseKreise.map((k) => [k.kreis!.mitte[0], k.kreis!.mitte[2]] as P2)), menge((f.aufnahme as Schrauben).stellen));
    for (const k of grosseKreise) nahe(k.kreis!.mitte[1], -d, 1e-9, 0, "großer Senkungskreis in der Vorderfläche: ");
    // Schraubendreher Ø 6 auf der Schraubachse vor der Rückwand: nichts vom Halter im Weg (auch über hoher Spitze)
    for (const [x, sys] of [[{ system: "flach" }, "flach"], [{ system: "flach", breite: 20, lippe: 15 }, "flach"], [{ system: "leiste", plattenstaerke: 12, breite: 30, laenge: 30, lippe: 20 }, "leiste"]] as const) {
      const { p, bau } = await halterBauen("haken", x, s);
      for (const [sx, sy] of (p.aufnahme as Schrauben).stellen) {
        const zyl = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: [sx, -(p.rueckwand.staerke + 0.05), sy], achse: [0, -1, 0], radius: 3, hoehe: 400 } })).koerper;
        const weg = (await kern.anfrage("boolean", { art: "schneiden", ziel: bau.teile[0].handle, werkzeuge: [zyl] })).koerper;
        nahe((await info(weg)).volumen, 0, 1e-6, 0, `${sys} ${JSON.stringify(x)}: Halter vor der Schraube ${sx},${sy}: `);
        await kern.anfrage("freigeben", { handles: [zyl, weg] });
      }
    }
    // Leiste: zwei Teile, Gegenleiste mit 45°-Fase (Druck: Normale (0, ½√2, −½√2)) und zwei Kernlöchern r 1,5
    const { p: l, bau: lb } = await halterBauen("haken", { system: "leiste", plattenstaerke: 12 }, s);
    assert.equal(lb.teile.length, 2);
    const gi = await info(lb.teile[1].handle);
    const fase = ebeneMit(gi, [0, Math.SQRT1_2, -Math.SQRT1_2]);
    assert.equal(fase.length, 1, "eine Fase");
    nahe(fase[0].flaeche, l.gegenleiste!.breite * (l.gegenleiste!.tiefe - 1) * Math.SQRT2, 1e-6);
    const kern3 = gi.flaechen.filter((x) => x.typ === "zylinder" && x.achse && Math.abs(x.achse.radius - 1.5) < 1e-6);
    assert.deepEqual(menge(kern3.map((x) => [x.achse!.punkt[0], x.achse!.punkt[1]] as P2)), menge(l.gegenleiste!.loecher.map(([x, y]) => [x, -y] as P2)), "Kernlöcher an den Schraubstellen");
    // nach unten (Druck −Z) nur Flächen auf dem Bett – die Fase der Gegenleiste ist 45° (z-Anteil −½√2)
    for (const x of gi.flaechen.filter((g) => g.typ === "eben" && g.ebene!.normale[2] < -0.7072)) nahe(x.mitte[2], 0, 1e-9, 0, "Gegenleiste: nach unten nur das Bett: ");
  });
});

await test(`[${kernArt}] Formen: Doppelhaken, Gabelhaken, eckiger Becher mit Schlitz, runder Becher mit Schlitz, Ablage ohne Stützen, breite Ablage – gültig, V und Hülle = Plan; nach unten nur das Bett und 45°`, async () => {
  await mitSitzung(async (s) => {
    const faelle: [HArt, HWerte][] = [
      ["haken", { form: "doppelt", system: "vierkant38", lippe: 0 }],
      ["haken", { form: "gabel", system: "rund25", plattenstaerke: 3.2 }],
      ["becher", { form: "eckig", innen: 40, tiefe: 30, hoehe: 50, schlitz: true }],
      ["becher", { system: "flach", innen: 20, hoehe: 30, wand: 0.8, boden: 0.8, schlitz: true }],
      ["ablage", { system: "rund25", stuetzen: false, lippe: 0 }],
      ["ablage", { breite: 300, tiefe: 120, staerke: 6, lippe: 15 }],
      ["ablage", { breite: 500, tiefe: 120, system: "vierkant38", plattenstaerke: 8 }],
      ["haken", { system: "rund25", plattenstaerke: 6.35, spiel: 0, lippe: 0.3 }],
    ];
    for (const [art, x] of faelle) {
      const { bau } = await halterBauen(art, x, s);
      // Überhänge: eine ebene Fläche, die nach unten zeigt, liegt auf dem Bett oder ist höchstens 45° geneigt
      const i = await info(bau.teile[0].handle);
      for (const f of i.flaechen.filter((g) => g.typ === "eben" && g.ebene!.normale[2] < -0.7072)) nahe(f.mitte[2], 0, 1e-9, 0, `${art} ${JSON.stringify(x)}: Überhang bei z ${f.mitte[2]}: `);
    }
  });
});

// ── Stützbarkeit Schicht für Schicht ─────────────────────────────────────────────────────────────────────────
// Unabhängig vom Plan: das Dreiecksnetz des gebauten Körpers (Drucklage, Bett z = 0), geschnitten in Druckschichten der
// Höhe h, je in Schichtmitte (wie ein Slicer). Je Schicht und Spalte x (Breite dx) die Material-Abschnitte in y
// (gerade-ungerade über die Schnittpunkte mit dem Umriss). Neues Material ist gestützt, wenn in der Schicht darunter
// im Umkreis r Material liegt: r = h (45°-Regel: je Schicht höchstens eine Schichthöhe weiter) + dx (die Spaltenbreite
// als Messunschärfe). An der Kante zweier 45°-Flächen wächst die Schicht diagonal um √2 · h = 0,283 – das liegt bei
// h 0,2 und dx 0,1 noch darunter. (Vorher r = √2 · h + dx = 0,383: ließ gerade Flächen bis 62° durch.) Was weiter weg liegt, hängt frei; seine Kragweite ist der Abstand zum Material der Schicht darunter. Die
// Normalen der Flächen (Test „Formen“) sehen so etwas nicht: eine frei beginnende Kante hat keine Fläche nach unten.
type Abschnitt = [number, number];
interface Schicht { z: number; spalten: Map<number, Abschnitt[]> }
const SPALTE0 = 0.3183; // Spalten und Schnitthöhen knapp neben „runden“ Maßen – kein Schnitt genau durch Ecken des Netzes
function druckSchichten(netz: Netz, h: number, dx: number): Schicht[] {
  const P = netz.positionen, I = netz.indizes;
  let zMax = -Infinity;
  for (let i = 2; i < P.length; i += 3) zMax = Math.max(zMax, P[i]);
  const z0 = h / 2 + 1.37e-4, x0 = SPALTE0 * dx;
  const anzahl = Math.max(0, Math.floor((zMax - z0) / h) + 1);
  const roh: Map<number, number[]>[] = Array.from({ length: anzahl }, () => new Map());
  const ecke = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let t = 0; t < I.length; t += 3) {
    const d = [ecke(I[t]), ecke(I[t + 1]), ecke(I[t + 2])];
    const lo = Math.min(d[0][2], d[1][2], d[2][2]), hi = Math.max(d[0][2], d[1][2], d[2][2]);
    for (let k = Math.max(0, Math.ceil((lo - z0) / h)); k <= Math.min(anzahl - 1, Math.floor((hi - z0) / h)); k++) {
      const z = z0 + k * h;
      // Schnitt des Dreiecks mit der Ebene z: eine Strecke des Umrisses
      const q: P2[] = [];
      for (let e = 0; e < 3; e++) {
        const a = d[e], b = d[(e + 1) % 3];
        if ((a[2] - z) * (b[2] - z) < 0) q.push([a[0] + ((z - a[2]) / (b[2] - a[2])) * (b[0] - a[0]), a[1] + ((z - a[2]) / (b[2] - a[2])) * (b[1] - a[1])]);
      }
      if (q.length !== 2) continue;
      const [[xa, ya], [xb, yb]] = q;
      // Spalten mit min ≤ x < max: ein Eckpunkt des Umrisses zählt genau einmal
      for (let i = Math.ceil((Math.min(xa, xb) - x0) / dx); x0 + i * dx < Math.max(xa, xb); i++) {
        const ys = roh[k].get(i) ?? roh[k].set(i, []).get(i)!;
        ys.push(ya + ((x0 + i * dx - xa) / (xb - xa)) * (yb - ya));
      }
    }
  }
  return roh.map((m, k) => {
    const spalten = new Map<number, Abschnitt[]>();
    for (const [i, ys] of m) {
      assert.equal(ys.length % 2, 0, `Schicht ${k}, Spalte ${i}: ${ys.length} Schnittpunkte – das Netz ist nicht geschlossen`);
      ys.sort((a, b) => a - b);
      const ab: Abschnitt[] = [];
      for (let j = 0; j < ys.length; j += 2) {
        if (ab.length && ys[j] - ab[ab.length - 1][1] < 1e-7) ab[ab.length - 1][1] = ys[j + 1];
        else if (ys[j + 1] - ys[j] > 1e-9) ab.push([ys[j], ys[j + 1]]);
      }
      if (ab.length) spalten.set(i, ab);
    }
    return { z: z0 + k * h, spalten };
  });
}
interface KragStelle { z: number; x: number; a: number; b: number; weite: number }
/** Frei hängendes Material je Schicht, Spalte und Abschnitt [a, b] in y; weite = größter Abstand zum Material der Schicht darunter. */
function kragStellen(schichten: Schicht[], dx: number, r: number, fenster = 12): KragStelle[] {
  const stellen: KragStelle[] = [];
  const n = Math.ceil(r / dx), nf = Math.ceil(fenster / dx);
  for (let k = 1; k < schichten.length; k++) {
    const unten = schichten[k - 1].spalten;
    const abstand = (i: number, y: number) => {
      let best = Infinity;
      for (let j = i - nf; j <= i + nf; j++) {
        const ax = Math.abs(j - i) * dx;
        if (ax < best) for (const [c, d] of unten.get(j) ?? []) best = Math.min(best, Math.hypot(ax, y < c ? c - y : y > d ? y - d : 0));
      }
      return best;
    };
    for (const [i, abschnitte] of schichten[k].spalten) {
      // was die Schicht darunter im Umkreis r stützt
      const stuetze: Abschnitt[] = [];
      for (let j = i - n; j <= i + n; j++) {
        const rho2 = r * r - ((j - i) * dx) ** 2;
        if (rho2 >= 0) for (const [c, d] of unten.get(j) ?? []) stuetze.push([c - Math.sqrt(rho2), d + Math.sqrt(rho2)]);
      }
      stuetze.sort((p, q) => p[0] - q[0]);
      for (const [a, b] of abschnitte) {
        const frei: Abschnitt[] = [];
        let y = a;
        for (const [c, d] of stuetze) {
          if (d <= y) continue;
          if (c >= b) break;
          if (c > y) frei.push([y, c]);
          y = Math.max(y, d);
        }
        if (y < b) frei.push([y, b]);
        for (const [fa, fb] of frei) if (fb - fa > 1e-6) stellen.push({ z: schichten[k].z, x: SPALTE0 * dx + i * dx, a: fa, b: fb, weite: Math.max(abstand(i, fa), abstand(i, (fa + fb) / 2), abstand(i, fb)) });
      }
    }
  }
  return stellen;
}

await test(`[${kernArt}] Stützbarkeit Schicht für Schicht (Netz des gebauten Körpers, 0,2-mm-Schichten): alle Halter-Arten × Stift-Systeme – jede Schicht liegt höchstens 45° über der darunter, frei hängt allein die Unterkante der Hakenstifte: hinter der Rückwand, so weit wie nachgerechnet und wie der Plan es nennt; Schlitz, Leiste, flach: nur die Kante des Widerhakens bzw. der Scheitel der Senklöcher`, async () => {
  const h = 0.2, dx = 0.1, r = h + dx;
  assert.ok(Math.SQRT2 * h < r, "die Diagonale zweier 45°-Flächen ist gestützt");
  // Selbstprobe der Messung an Kunst-Schichten (jede Spalte gleich, Material in y): 45° ist gestützt, 60° und ein
  // Absatz von 0,35 mm hängen frei – mit der Kragweite, um die die Schicht übersteht
  {
    const spalten = (bis: number) => new Map<number, Abschnitt[]>(Array.from({ length: 41 }, (_, i) => [i, [[0, bis] as Abschnitt]]));
    const stapel = (zuwachs: number, n = 6): Schicht[] => Array.from({ length: n }, (_, k) => ({ z: (k + 0.5) * h, spalten: spalten(1 + k * zuwachs) }));
    assert.deepEqual(kragStellen(stapel(h), dx, r), [], "45°-Fläche: je Schicht 0,2 weiter");
    const sechzig = kragStellen(stapel(Math.tan(Math.PI / 3) * h), dx, r);
    assert.ok(sechzig.length > 0 && sechzig.every((q) => Math.abs(q.weite - Math.tan(Math.PI / 3) * h) < 1e-9), "60°-Fläche: je Schicht 0,346 weiter – hängt frei");
    const absatz = kragStellen([{ z: 0.1, spalten: spalten(1) }, { z: 0.3, spalten: spalten(1.35) }], dx, r);
    assert.ok(absatz.length > 0 && absatz.every((q) => Math.abs(q.weite - 0.35) < 1e-9 && Math.abs(q.a - (1 + r)) < 1e-9 && q.b === 1.35), "Absatz 0,35 mm hängt frei");
    assert.deepEqual(kragStellen([{ z: 0.1, spalten: spalten(1) }, { z: 0.3, spalten: spalten(1.29) }], dx, r), [], "bis h + dx gestützt");
  }
  const zeilen: string[] = [];
  await mitSitzung(async (s) => {
    const messen = async (art: HArt, x: HWerte, teil = 0) => {
      const { p, bau } = await halterBauen(art, x, s);
      const netz = await kern.anfrage("tessellieren", { handle: bau.teile[teil].handle, qualitaet: "export" });
      const schichten = druckSchichten(netz, h, dx);
      return { p, stellen: kragStellen(schichten, dx, r), schichten: schichten.length };
    };
    const stifte: [HArt, HWerte][] = [
      ["haken", { system: "vierkant38" }], // der Fall der Prüfung: Vierkant, 5 mm Platte
      ["haken", { system: "rund25" }],
      ["haken", { system: "vierkant38", plattenstaerke: 2, spiel: 0 }],
      ["haken", { system: "vierkant38", plattenstaerke: 8, spiel: 0.6, form: "doppelt" }],
      ["haken", { system: "rund25", plattenstaerke: 2, spiel: 0 }],
      ["haken", { system: "rund25", plattenstaerke: 6.35, spiel: 0.6, form: "gabel" }],
      ["becher", { system: "vierkant38", innen: 40, hoehe: 40 }],
      ["becher", { system: "rund25", form: "eckig", innen: 30, tiefe: 20, hoehe: 30, schlitz: true }],
      ["ablage", { system: "vierkant38", breite: 60, tiefe: 40 }],
      ["ablage", { system: "rund25", breite: 60, tiefe: 30, stuetzen: false, lippe: 0 }],
    ];
    for (const [nr, [art, x]] of stifte.entries()) {
      const system = x.system as "vierkant38" | "rund25", t = (x.plattenstaerke ?? 5) as number, spiel = (x.spiel ?? 0.2) as number;
      const { p, stellen, schichten } = await messen(art, x);
      const A = p.aufnahme as Stifte, soll = freiSoll(system, t, spiel), text = `${art} ${JSON.stringify(x)}`;
      assert.ok(stellen.length > 0, `${text}: die Unterkante des Hakenstifts hängt frei`);
      // frei hängt nur etwas hinter der Rückwand (Druck-y > 0), dort höchstens so weit wie die Kante lang ist (die
      // erste Schicht des Stifts liegt bis zu zwei Schichthöhen über der Kante – dort beginnt schon die Fase) …
      const teilung = system === "vierkant38" ? 38 : 25.4, stiftAchsen = new Set<number>();
      for (const q of stellen) {
        assert.ok(q.a > 0 && q.b <= soll + 2 * h + 1e-6, `${text}: frei bei z ${q.z.toFixed(2)}, x ${q.x.toFixed(2)}, y ${q.a.toFixed(2)} … ${q.b.toFixed(2)} (Kante ${soll})`);
        // … und nur an den Hakenstiften: schmal (die Spitze der Raute) um eine Achse im Lochraster (mittig: Vielfache der halben Teilung)
        const achse = Math.round(q.x / (teilung / 2));
        assert.ok(Math.abs(q.x - (achse * teilung) / 2) <= 2 * h + dx, `${text}: frei bei x ${q.x.toFixed(2)} – neben dem Lochraster`);
        stiftAchsen.add(achse);
      }
      assert.equal(stiftAchsen.size, A.spalten, `${text}: an jedem Hakenstift`);
      // in einer Schicht (der ersten des Stifts): die Schichten darüber liegen auf ihr, die Rautenflanken wachsen 45°
      assert.equal(new Set(stellen.map((q) => q.z.toFixed(4))).size, 1, `${text}: frei in ${[...new Set(stellen.map((q) => q.z.toFixed(2)))].join(", ")}`);
      // Kragweite = Länge der Kante (Abstand ihres Endes zur Rückwand), unabhängig nachgerechnet und wie der Plan sie nennt
      const weite = Math.max(...stellen.map((q) => q.weite));
      assert.ok(weite >= soll - 1e-6 && weite <= soll + 2 * h + 1e-6, `${text}: Kragweite ${weite} statt ${soll} … ${soll + 2 * h}`);
      nahe(A.frei, soll, 1e-9, 0, `${text}: frei im Plan `);
      assert.deepEqual(druckZeilen(hplan(art, x)), [freiText(soll, A.spalten)], text);
      // der Fall der Prüfung: unterste Rautenkante auf Druckhöhe 37,5 mm, 5 mm hinter die Rückwand
      if (nr === 0) assert.ok(stellen[0].z > 37.5 && stellen[0].z <= 37.5 + 2 * h && Math.abs(soll - 5) < 1e-12, `Vierkant 5 mm: frei bei z ${stellen[0].z}, Kante ${soll}`);
      zeilen.push(`${art} ${system === "vierkant38" ? "V" : "R"} ${t}/${spiel}: ${weite.toFixed(2)} (Kante ${soll.toFixed(2)}, ${schichten} Schichten)`);
    }
    // Schlitz: frei beginnt nur die Fangkante der Widerhaken an den oberen, unten 45° gefasten Füßen – 0,6 + Spiel/2 breit
    // (über eine Schichthöhe diagonal gemessen); die unterste Reihe steht auf dem Bett
    for (const art of HALTER_ARTEN) {
      const { stellen } = await messen(art, art === "haken" ? {} : art === "becher" ? { innen: 40, hoehe: 60 } : { breite: 60, tiefe: 40 });
      const weite = Math.max(0, ...stellen.map((q) => q.weite));
      assert.ok(stellen.every((q) => q.a > 0) && weite <= Math.hypot(0.6 + 0.2 / 2, h) + dx, `${art} im Schlitzraster: Kragweite ${weite}`);
      zeilen.push(`${art} Schlitz: ${weite.toFixed(2)}`);
    }
    // flach und Leiste: nur der Scheitel der waagrechten Bohrungen Ø 4,5 schließt frei – höchstens die halbe Sehne der
    // Schicht darunter (√(2 · r · h)), von beiden Seiten gestützt; die 90°-Senkung wächst 45°. Die Gegenleiste liegt: nichts
    for (const system of ["flach", "leiste"]) {
      const { stellen } = await messen("haken", { system, plattenstaerke: system === "leiste" ? 12 : 5 });
      const weite = Math.max(0, ...stellen.map((q) => q.weite));
      assert.ok(stellen.length > 0 && stellen.every((q) => q.b <= 1e-6) && weite <= Math.sqrt(2 * 2.25 * h) + dx, `Haken ${system}: Kragweite ${weite}`);
      zeilen.push(`Haken ${system}: ${weite.toFixed(2)}`);
    }
    assert.deepEqual((await messen("haken", { system: "leiste", plattenstaerke: 12 }, 1)).stellen, [], "Gegenleiste");
  });
  console.log(`  Kragweite in mm: ${zeilen.join("; ")}`);
});

await test(`[${kernArt}] Halter-Umriss: Rohling ohne Aufnahme (V = Rohling), Gegenleiste ohne Kernlöcher – aus dem Teil-Cache`, async () => {
  await mitSitzung(async (s) => {
    for (const [art, x] of [["ablage", { breite: 500, tiefe: 300 }], ["haken", { system: "leiste", plattenstaerke: 12 }], ["becher", { system: "rund25" }]] as [HArt, HWerte][]) {
      const p = hplan(art, x).plan;
      const r = await lochwand.leitung.bauen(LW.ARTEN[art], p, { kern, stufe: "umriss", cache: s, signal: new AbortController().signal });
      await halterPruefen(p, { teile: r.teile.map((t) => ({ rolle: t.rolle, name: t.name, handle: t.handle, anordnung: t.anordnung!, druckOben: t.druckOben, druckbar: t.druckbar ?? true })) }, { volumen: "rohling" });
      for (const t of r.teile) assert.equal(t.geliehen, true, "der Umriss kommt aus dem Teil-Cache");
    }
    assert.equal(hplan("ablage", { breite: 500, tiefe: 300 }).plan.vorschau, "umriss");
  });
});

await test(`[${kernArt}] Halter: Abbruch vor dem Bau – kein Handle belegt`, async () => {
  const c = new AbortController();
  c.abort();
  const hs: Handle[] = [];
  await mitSitzung(async (s) => {
    for (const art of HALTER_ARTEN) await assert.rejects(() => HALTER[art].bauen(kern, { roh: hplan(art).plan, vorschau: "voll" } satisfies ZellPlan, optionen(s, c.signal, (h) => hs.push(h))));
  }, new Werkzeugbau(kern));
  assert.deepEqual(hs, []);
});

// Zufallsprobe je Art: seed-fest, alle Systeme reihum; je Zahl 20 % Minimum, 20 % Maximum, sonst gleichverteilt (auf das
// Raster des Felds gerundet), Wahlen und Schalter zufällig; die Plattenstärke in den Grenzen des Dialogs (fragen) für
// dieses System, jede zehnte knapp darüber (→ fw.fehler). Kostenbremse: über 40 Aufnahme-Teilen neu gezogen
await test(`[${kernArt}] Halter-Zufallsprobe (seed 0x4a7e): je Art 25 Wertesätze inkl. Extremen – Plan ok oder fw.fehler mit Feld, gebaut gültig, ein Körper je Teil, V und Hülle = Plan`, async () => {
  const z = zufall(0x4a7e);
  const proben = new Werkzeugbau(kern);
  const bericht: string[] = [];
  const ziehen = (min: number, max: number, schritt: number) => {
    const u = z();
    return u < 0.2 ? min : u < 0.4 ? max : Math.min(max, Math.max(min, Math.round((min + z() * (max - min)) / schritt) * schritt));
  };
  for (const art of HALTER_ARTEN) {
    let gebaut = 0, abgelehnt = 0, neu = 0, extreme = 0;
    const felder = [...LW.HALTER_FELDER.gemeinsam, ...LW.HALTER_FELDER[art]];
    for (let i = 0; i < 25; i++) {
      let x: HWerte, r: HErgebnis;
      for (;;) {
        x = { system: LW.HALTER_SYSTEME[i % 5] };
        if (art !== "ablage") x.form = LW.HALTER_FORMEN[art][Math.floor(z() * LW.HALTER_FORMEN[art].length)];
        if (art === "becher") x.schlitz = z() < 0.5;
        if (art === "ablage") x.stuetzen = z() < 0.6;
        for (const f of felder) if (f.id !== "plattenstaerke") x[f.id] = ziehen(f.min, f.max, f.max - f.min > 50 ? 1 : 0.05);
        const g = halterFragen(art, hw(art, x)).felder?.plattenstaerke ?? { min: 2, max: 30 };
        x.plattenstaerke = z() < 0.1 ? Math.round((g.max! + 0.3) * 100) / 100 : ziehen(g.min!, g.max!, 0.05);
        r = halterPlanen(art, x);
        if (!r.ok || r.plan.elemente <= 40) break;
        neu++;
      }
      extreme += felder.filter((f) => x[f.id] === f.min || x[f.id] === f.max).length;
      const g = await HALTER[art].plan(x);
      assert.equal(g.ok, r.ok, JSON.stringify(x));
      if (!r.ok) {
        abgelehnt++;
        assert.ok(r.feld && Object.hasOwn(x, r.feld), `${JSON.stringify(x)}: ${r.fehler} ohne Feld`);
        assert.ok(!g.ok && g.feld === r.feld && g.fehler === r.fehler, `Brücke: ${JSON.stringify(g)}`);
        continue;
      }
      await mitSitzung(async (s) => halterPruefen(r.plan, await HALTER[art].bauen(kern, (g as { plan: ZellPlan }).plan, optionen(s))), proben);
      gebaut++;
      if (gebaut % 8 === 0) await proben.leeren();
    }
    bericht.push(`${art}: ${gebaut} gebaut, ${abgelehnt} abgelehnt, ${neu} neu gezogen, ${extreme} Grenzwerte`);
    assert.ok(gebaut + abgelehnt === 25 && gebaut >= 18, bericht.at(-1));
    assert.ok(extreme >= 25, "Extreme dabei");
  }
  await proben.leeren();
  console.log(`  ${bericht.join("; ")}`);
});

await test(`[${kernArt}] Teil-Cache-Schlüssel: Paare, die sich in EINEM Maß unterscheiden, im selben Cache – der zweite Bau baut neu, V und Hülle = sein Plan`, async () => {
  const frisch = new Werkzeugbau(kern);
  await mitSitzung(async (s) => {
    const platten: Partial<Werte>[][] = [[{ lochspiel: 0.2 }, { lochspiel: 0.4 }], [{ schrauben: "m5" }, { schrauben: "m4" }], [{ abstand: 5 }, { abstand: 8 }], [{ staerke: 5 }, { staerke: 4 }]];
    // das erste eines Paares darf einem früheren Bau gleichen (Cache-Treffer), das zweite unterscheidet sich in einem Maß
    for (const paar of platten)
      for (const [i, x] of paar.entries()) {
        const vorher = frisch.bauten;
        const { p, bau } = await bauenVoll(w({ breite: 120, hoehe: 120, ...x }), s);
        await teilePruefen(p, bau);
        if (i === 1) assert.ok(frisch.bauten > vorher, `Platte ${JSON.stringify(x)}: aus dem Cache statt neu gebaut`);
      }
    // Halter: Spiel (Klemmfuß, Hakenstift), Plattenstärke (Schlitz, Rund 1 Zoll, Leiste samt Gegenleiste), Spiel der Gegenleiste
    const halter: [HArt, HWerte][][] = [
      [["haken", { spiel: 0.2 }], ["haken", { spiel: 0.4 }]],
      [["haken", { plattenstaerke: 5 }], ["haken", { plattenstaerke: 4 }]],
      [["haken", { system: "rund25", plattenstaerke: 3.2 }], ["haken", { system: "rund25", plattenstaerke: 5 }]],
      [["haken", { system: "rund25", spiel: 0.2 }], ["haken", { system: "rund25", spiel: 0.4 }]],
      [["haken", { system: "leiste", plattenstaerke: 12 }], ["haken", { system: "leiste", plattenstaerke: 14 }]],
      [["ablage", { system: "leiste", plattenstaerke: 12, spiel: 0.2 }], ["ablage", { system: "leiste", plattenstaerke: 12, spiel: 0.5 }]],
    ];
    for (const paar of halter)
      for (const [i, [art, x]] of paar.entries()) {
        const vorher = frisch.bauten;
        await halterBauen(art, x, s); // prüft V und Hülle je Teil gegen den Plan
        if (i === 1) assert.ok(frisch.bauten > vorher, `${art} ${JSON.stringify(x)}: aus dem Cache statt neu gebaut`);
      }
  }, frisch);
  await frisch.leeren();
});

// Der Weg aus der Seitenansicht mit den echten Körpern: Halter (Wand: x, Druck-z, −Druck-y; Hakenstift-Loch im Ursprung)
// gegen die Platte der Art platte (Lochspiel 0; Vorderseite z = 0) und eine Wand PLATZ_HINTEN dahinter
await test(`[${kernArt}] Einschwenken mit den echten Körpern: der gefundene Weg – ganzer Halter samt Stützstift gegen Platte und Wand – stößt nirgends an (Vierkant 5 mm, Rund 6,35 mm)`, async () => {
  const frisch = new Werkzeugbau(kern);
  const anfrage = kern.anfrage.bind(kern);
  let max = 0;
  await mitSitzung(async (s) => {
    for (const [system, t, sp] of [["vierkant38", 5, 0.2], ["rund25", 6.35, 0.2]] as const) {
      const weg = wege[`${system}:${t}:${sp}`];
      assert.ok(weg?.length > 10, `${system}: Weg aus dem reinen Test`);
      const { p: pp, bau: pb } = await bauenVoll(w({ system, breite: 240, hoehe: 240, staerke: t, lochspiel: 0, schrauben: "keine", kachelBreite: 240, kachelHoehe: 240 }), s);
      const { p: hp, bau: hb } = await halterBauen("haken", { system, plattenstaerke: t, spiel: sp }, s);
      // Platte: Druck (x, y, z) → Wand (−x, y, −z), ein Loch nahe der Mitte in den Ursprung
      const loch = lochPositionen(pp.koerper[0].gitter!).map(([x, y]) => [-x, y] as P2).sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
      const platte = (await anfrage("einbacken", { handle: pb.teile[0].handle, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, -loch[0], -loch[1], 0, 1] })).handle;
      const wand = (await anfrage("primitiv", { def: { art: "quader", ecke: [-300, -300, -t - 40], groesse: [600, 600, 40 - LW.PLATZ_HINTEN[system]] } })).koerper;
      const hindernis = (await anfrage("boolean", { art: "vereinen", ziel: platte, werkzeuge: [wand] })).koerper;
      const [hx, hy] = (hp.aufnahme as Stifte).haken[0];
      const halter = (await anfrage("einbacken", { handle: hb.teile[0].handle, matrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -hx, -hy, 0, 1] })).handle;
      const schritt = Math.max(1, Math.floor(weg.length / 24));
      const punkte = [...new Set([...Array.from({ length: Math.ceil(weg.length / schritt) }, (_, k) => k * schritt), weg.length - 1])];
      for (const i of punkte) {
        const [th, ty, tz] = weg[i], r = (th * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
        const lage = (await anfrage("einbacken", { handle: halter, matrix: [1, 0, 0, 0, 0, c, -sn, 0, 0, sn, c, 0, 0, ty, tz, 1] })).handle;
        const schnitt = (await anfrage("boolean", { art: "schneiden", ziel: lage, werkzeuge: [hindernis] })).koerper;
        const v = (await info(schnitt)).volumen;
        max = Math.max(max, v);
        assert.ok(v <= 0.1, `${system} t ${t}: bei θ ${th}°, y ${ty}, z ${tz} stößt der Halter an (${v.toFixed(4)} mm³)`);
        await anfrage("freigeben", { handles: [lage, schnitt] });
      }
      await anfrage("freigeben", { handles: [platte, wand, hindernis, halter] });
    }
  }, frisch);
  await frisch.leeren();
  console.log(`  größter Schnitt entlang der Wege: ${max.toFixed(4)} mm³ (Berührung im Modell: 0,02 mm)`);
});
await wb.leeren();
await kern.anfrage("aufraeumen", { lebend: [] });

// ── 3. Erzeuger-Rahmen: der echte Befehl ─────────────────────────────────────────────────────────────────────

Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
const Z = await import("../src/app/zustand.ts");
const R = await import("../src/befehle/rahmen.ts");
const B = await import("../src/befehle/register.ts");
const A = await import("../src/erzeuger/ablauf.ts");
const { vorschauKernSetzen } = await import("../src/erzeuger/stufen.ts");
const { antwortAuslegen } = await import("../src/fern/antwort.ts");
const { einstellen } = await import("../src/zustand/einstellungen.ts");
Z.kernSetzen(kern);
const BEFEHL = PLATTE.befehl;
// Befehls-Kennung (bruecke.ts zellenBefehl): „lochwand--platte“ → „erzeuger.lochwand.platte“
assert.equal(BEFEHL, "erzeuger.lochwand.platte");
for (const a of HALTER_ARTEN) assert.equal(HALTER[a].befehl, `erzeuger.lochwand.${a}`);
assert.ok(B.befehl(BEFEHL), "das Plugin meldet den Befehl an");
assert.deepEqual([B.befehl(BEFEHL)!.name, B.befehl(BEFEHL)!.symbol], ["Lochwand-Platte", "▥"]);
if (!B.befehl("erzeuger.bearbeiten")) B.befehlAnmelden({ id: "erzeuger.bearbeiten", name: "Parameter ändern", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "✎", beschreibung: "", suchbegriffe: [] });
A.erzeugerBearbeitenAnmelden();
type K = { id: string; art: string; handle: Handle; platzierung: number[]; erzeuger?: { art: string; parameter: Record<string, unknown>; plugin?: unknown; satz?: { rolle: string } } };
const koerperListe = () => [...Z.zustand.peek().szene.objekte.values()].filter((o) => o.art === "koerper") as unknown as K[];
const leeren = () => Z.uebernehmen("Leeren", { szene: { ...Z.zustand.peek().szene, objekte: new Map() }, auswahl: { objekte: [], teile: [] } });
async function warte(f: () => boolean, text: string) {
  const ende = Date.now() + 120_000;
  while (!f()) {
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung ${text}: ${R.meldung.peek()?.text}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
// Antworten wie die Oberfläche (R.antworten, mit Gleichheitsregel) oder – quelle „fern“ – wie die Fernsteuerung
// (befehl.ausfuehren gibt die ausgelegte Antwort direkt an die Frage: „breite=240“ bei schon 240 ist kein „fertig“)
async function bedienen(id: string, texte: readonly SkriptAntwort[], o: Parameters<typeof R.starten>[1] = {}) {
  const lauf = R.starten(id, o);
  for (const text of texte) {
    await warte(() => R.anforderung.peek() !== null || !R.aktiv.peek(), "Anforderung");
    const frage = R.anforderung.peek();
    assert.ok(frage, `${id} vorzeitig beendet vor „${String(text)}“: ${R.meldung.peek()?.text}`);
    const a = antwortAuslegen(text, frage);
    assert.ok(a.ok, `${String(text)}: ${JSON.stringify(a)}`);
    if (o.quelle === "fern") frage.beantworten(a.antwort);
    else R.antworten(a.antwort);
    await warte(() => R.anforderung.peek() !== frage || !R.aktiv.peek(), "Antwort");
  }
  const r = await lauf;
  assert.equal(r.status, "fertig", JSON.stringify(r));
  assert.ok(!r.abgelehnt, JSON.stringify(r));
  return r;
}
// Welt-Volumen und -Hülle aller Lochwand-Körper der Szene
async function szene() {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  for (const o of koerperListe()) {
    const i = await info(o.handle);
    assert.ok(i.gueltig);
    assert.equal(i.koerper, 1);
    volumen += i.volumen;
    for (const q of [anwenden(o.platzierung, i.min), anwenden(o.platzierung, i.max)]) for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], q[a])), (max[a] = Math.max(max[a], q[a]));
  }
  return { volumen, min, max };
}
vorschauKernSetzen("wasm"); // Vorschau = Umriss, Enter baut voll (in beiden Kernen gleich schnell)
einstellen("befehlsVorgaben", {});

await test(`[${kernArt}] Alle 4 Beispiele über den echten Befehl (wie per Fern): neu, Volumen und Hülle wie erwartet`, async () => {
  const beispiele = B.befehl(BEFEHL)!.skript!.beispiele;
  assert.deepEqual(beispiele, LOCHWAND_BEISPIELE.map((b) => ({ ...b })));
  for (const b of beispiele) {
    leeren();
    await bedienen(BEFEHL, b.antworten, { quelle: "fern" });
    const os = koerperListe();
    assert.equal(os.length, b.erwartet!.neu, b.ergebnis);
    const s = await szene();
    nahe(s.volumen, b.erwartet!.volumen!, 1e-3, 1e-7, `${b.ergebnis}: `);
    for (let a = 0; a < 3; a++) {
      nahe(s.min[a], b.erwartet!.min![a], 1e-6, 0, `${b.ergebnis} min[${a}]: `);
      nahe(s.max[a], b.erwartet!.max![a], 1e-6, 0, `${b.ergebnis} max[${a}]: `);
    }
    for (const o of os) assert.deepEqual([o.erzeuger?.art, o.erzeuger?.plugin], [PLATTE.art, { id: "lochwand", name: "Lochwand", version: "1.0.0" }]);
    if (os.length > 1) assert.deepEqual(os.map((o) => o.erzeuger?.satz?.rolle).sort(), ["kachel-1", "kachel-2"]);
  }
});

const vonParametern = (p: Record<string, unknown>) => plan(p as Partial<Werte>).plan;
await test(`[${kernArt}] Bearbeiten an Kachel 2 (Rund 1 Zoll, 2 Kacheln): beide rechnen mit, Ids und Lage bleiben, EIN Schritt, Undo/Redo`, async () => {
  // Stand nach Beispiel 3 neu anlegen (Beispiel 4 hat die Szene ersetzt)
  leeren();
  await bedienen(BEFEHL, LOCHWAND_BEISPIELE[2].antworten, { quelle: "fern" });
  const vorher = koerperListe();
  assert.equal(vorher.length, 2);
  const zwei = vorher.find((o) => o.erzeuger?.satz?.rolle === "kachel-2")!;
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [zwei.id], teile: [] } }, true);
  const r = await bedienen("erzeuger.bearbeiten", ["staerke=6", "fertig"], { parameter: { id: zwei.id } });
  assert.deepEqual(r.schritte, ["Lochwand-Platte geändert"]);
  const nachher = koerperListe();
  assert.deepEqual(nachher.map((o) => o.id).sort(), vorher.map((o) => o.id).sort());
  for (const o of nachher) assert.deepEqual(o.platzierung, vorher.find((x) => x.id === o.id)!.platzierung);
  for (const o of nachher) assert.equal(o.erzeuger!.parameter.staerke, 6);
  const soll = vonParametern(nachher[0].erzeuger!.parameter);
  nahe((await szene()).volumen, soll.volumen, 1e-3, 1e-7);
  Z.rueckgaengig();
  nahe((await szene()).volumen, LOCHWAND_BEISPIELE[2].erwartet.volumen, 1e-3, 1e-7);
  Z.wiederholen();
  nahe((await szene()).volumen, soll.volumen, 1e-3, 1e-7);
});

await test(`[${kernArt}] Speichern/Laden bewahrt Parameter, Satz und Lage; Weiterbearbeiten nach dem Laden (System → Leiste per Kopplung)`, async () => {
  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const nachId = (a: K, b: K) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const alt = koerperListe().sort(nachId);
  const datei = await projektSchreiben(Z.zustand.peek());
  Z.laden(alsZustand(await projektLesen(datei)));
  const geladen = koerperListe().sort(nachId);
  assert.deepEqual(geladen.map((o) => [o.id, o.erzeuger, o.platzierung]), alt.map((o) => [o.id, o.erzeuger, o.platzierung]));
  nahe((await szene()).volumen, vonParametern(alt[0].erzeuger!.parameter).volumen, 1e-3, 1e-7);
  // nach dem Laden weiter: Rund → Französische Leiste (Kopplung setzt 60 × 12) – ein Stück à 260 je Teil, 2 Teile
  const eins = geladen.find((o) => o.erzeuger?.satz?.rolle === "kachel-1")!;
  Z.uebernehmen("Wählen", { szene: Z.zustand.peek().szene, auswahl: { objekte: [eins.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["system=leiste", "fertig"], { parameter: { id: eins.id } });
  const leiste = koerperListe();
  assert.equal(leiste.length, 2);
  for (const o of leiste) assert.deepEqual([o.erzeuger!.parameter.system, o.erzeuger!.parameter.hoehe, o.erzeuger!.parameter.staerke], ["leiste", 60, 12]);
  nahe((await szene()).volumen, vonParametern(leiste[0].erzeuger!.parameter).volumen, 1e-3, 1e-7);
  Z.rueckgaengig();
  for (const o of koerperListe()) assert.equal(o.erzeuger!.parameter.system, "rund25");
});

await test(`[${kernArt}] Esc nach einer Änderung: Szene unverändert`, async () => {
  const vor = Z.zustand.peek().szene;
  const lauf = R.starten(BEFEHL, { vorgaben: "standard" });
  await warte(() => !!R.anforderung.peek(), "Frage");
  const f = R.anforderung.peek();
  R.antworten({ art: "feld", feld: "staerke", wert: 6 });
  await warte(() => R.anforderung.peek() !== f && !!R.anforderung.peek(), "neue Frage");
  R.abbrechen("Test-Esc");
  assert.equal((await lauf).status, "abgebrochen");
  assert.equal(Z.zustand.peek().szene, vor);
});

// Werte aus den Antworten eines Beispiels („feld=wert“, an/aus, Zahlen)
const werteAus = (antworten: readonly SkriptAntwort[]): HWerte => {
  const werte: HWerte = {};
  for (const a of antworten.slice(0, -1)) {
    const [k, v] = String(a).split("=");
    werte[k] = v === "an" ? true : v === "aus" ? false : Number.isNaN(Number(v)) ? v : Number(v);
  }
  return werte;
};
await test(`[${kernArt}] Alle Halter-Beispiele (Haken 4, Becher 3, Ablage 4) über den echten Befehl (wie per Fern): neu, Volumen und Hülle wie erwartet`, async () => {
  for (const art of HALTER_ARTEN) {
    const befehl = HALTER[art].befehl;
    assert.ok(B.befehl(befehl), `das Plugin meldet den Befehl ${befehl} an`);
    assert.equal(B.befehl(befehl)!.name, ({ haken: "Lochwand-Haken", becher: "Lochwand-Becher", ablage: "Lochwand-Ablage" } as const)[art]);
    const beispiele = B.befehl(befehl)!.skript!.beispiele;
    assert.deepEqual(beispiele, HALTER_BEISPIELE[art].map((b) => ({ ...b })));
    for (const b of beispiele) {
      leeren();
      await bedienen(befehl, b.antworten, { quelle: "fern" });
      const os = koerperListe();
      assert.equal(os.length, b.erwartet!.neu, b.ergebnis);
      const s = await szene();
      nahe(s.volumen, b.erwartet!.volumen!, 1e-3, 1e-7, `${b.ergebnis}: `);
      for (let a = 0; a < 3; a++) {
        nahe(s.min[a], b.erwartet!.min![a], 1e-6, 0, `${b.ergebnis} min[${a}]: `);
        nahe(s.max[a], b.erwartet!.max![a], 1e-6, 0, `${b.ergebnis} max[${a}]: `);
      }
      for (const o of os) assert.deepEqual([o.erzeuger?.art, o.erzeuger?.plugin], [HALTER[art].art, { id: "lochwand", name: "Lochwand", version: "1.0.0" }]);
      if (os.length > 1) assert.deepEqual(os.map((o) => o.erzeuger?.satz?.rolle).sort(), hplan(art, werteAus(b.antworten)).plan.teile.map((t) => t.rolle).sort());
    }
  }
});

await test(`[${kernArt}] Kopplung im Dialog: Haken System → Leiste setzt die Leistenstärke 12 (Halter + Gegenleiste, die Id bleibt), zurück → Schlitz 5 (die Gegenleiste entfällt)`, async () => {
  const H = HALTER.haken;
  leeren();
  await bedienen(H.befehl, HALTER_BEISPIELE.haken[0].antworten, { quelle: "fern" });
  const [alt] = koerperListe();
  assert.equal(alt.erzeuger!.parameter.plattenstaerke, 5);
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["system=leiste", "fertig"], { parameter: { id: alt.id } });
  const leiste = koerperListe();
  assert.equal(leiste.length, 2, "Halter + Gegenleiste");
  for (const o of leiste) assert.deepEqual([o.erzeuger!.parameter.system, o.erzeuger!.parameter.plattenstaerke], ["leiste", 12]);
  assert.deepEqual(leiste.map((o) => o.erzeuger?.satz?.rolle).sort(), ["gegenleiste", "haken"]);
  assert.equal(leiste.find((o) => o.erzeuger?.satz?.rolle === "haken")!.id, alt.id, "der Haken behält seine Id");
  nahe((await szene()).volumen, hplan("haken", leiste[0].erzeuger!.parameter as HWerte).plan.volumen, 1e-3, 1e-7);
  // zurück zum Schlitzraster: Plattenstärke wieder 5, die Gegenleiste entfällt
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["system=schlitz", "fertig"], { parameter: { id: alt.id } });
  const schlitz = koerperListe();
  assert.deepEqual(schlitz.map((o) => [o.id, o.erzeuger!.parameter.system, o.erzeuger!.parameter.plattenstaerke]), [[alt.id, "schlitz", 5]]);
  nahe((await szene()).volumen, HALTER_BEISPIELE.haken[0].erwartet.volumen, 1e-3, 1e-7);
  // auch die Ablage: ein Stück → drei (breite 500), das erste behält seine Id
  leeren();
  await bedienen(HALTER.ablage.befehl, HALTER_BEISPIELE.ablage[0].antworten, { quelle: "fern" });
  const [brett] = koerperListe();
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [brett.id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["breite=500", "fertig"], { parameter: { id: brett.id } });
  const stuecke = koerperListe();
  assert.equal(stuecke.length, 3);
  assert.equal(stuecke.find((o) => o.erzeuger?.satz?.rolle === "ablage")!.id, brett.id);
  nahe((await szene()).volumen, hplan("ablage", stuecke[0].erzeuger!.parameter as HWerte).plan.volumen, 1e-3, 1e-7);
});

await test(`[${kernArt}] Haken bearbeiten (Länge 50 → 70: Id bleibt, EIN Schritt, Undo/Redo), Speichern/Laden, danach Form → Gabel`, async () => {
  const H = HALTER.haken;
  const vonWerten = (p: Record<string, unknown>) => hplan("haken", p as HWerte).plan.volumen;
  leeren();
  await bedienen(H.befehl, HALTER_BEISPIELE.haken[0].antworten, { quelle: "fern" });
  const [alt] = koerperListe();
  Z.uebernehmen("Auswahl", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
  const r = await bedienen("erzeuger.bearbeiten", ["laenge=70", "fertig"], { parameter: { id: alt.id } });
  assert.deepEqual(r.schritte, ["Lochwand-Haken geändert"]);
  const [neu] = koerperListe();
  assert.equal(neu.id, alt.id);
  assert.equal(neu.erzeuger!.parameter.laenge, 70);
  nahe((await szene()).volumen, vonWerten(neu.erzeuger!.parameter), 1e-3, 1e-7);
  Z.rueckgaengig();
  nahe((await szene()).volumen, HALTER_BEISPIELE.haken[0].erwartet.volumen, 1e-3, 1e-7);
  Z.wiederholen();
  nahe((await szene()).volumen, vonWerten(neu.erzeuger!.parameter), 1e-3, 1e-7);
  // Speichern/Laden bewahrt Parameter, Plugin und Lage; danach weiter: Form → Gabel
  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const vorher = koerperListe();
  Z.laden(alsZustand(await projektLesen(await projektSchreiben(Z.zustand.peek()))));
  const geladen = koerperListe();
  assert.deepEqual(geladen.map((o) => [o.id, o.erzeuger, o.platzierung]), vorher.map((o) => [o.id, o.erzeuger, o.platzierung]));
  nahe((await szene()).volumen, vonWerten(geladen[0].erzeuger!.parameter), 1e-3, 1e-7);
  Z.uebernehmen("Wählen", { szene: Z.zustand.peek().szene, auswahl: { objekte: [geladen[0].id], teile: [] } }, true);
  await bedienen("erzeuger.bearbeiten", ["form=gabel", "fertig"], { parameter: { id: geladen[0].id } });
  const gabel = koerperListe();
  assert.deepEqual([gabel.length, gabel[0].id, gabel[0].erzeuger!.parameter.form, gabel[0].erzeuger!.parameter.laenge], [1, geladen[0].id, "gabel", 70]);
  nahe((await szene()).volumen, vonWerten(gabel[0].erzeuger!.parameter), 1e-3, 1e-7);
  Z.rueckgaengig();
  assert.equal(koerperListe()[0].erzeuger!.parameter.form, "einfach");
});
vorschauKernSetzen(null);
await kern.anfrage("aufraeumen", { lebend: [] });
console.log(`\n${n} Lochwand-Tests bestanden (${kernArt}).`);
process.exit(0);
