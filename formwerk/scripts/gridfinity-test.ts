// Gridfinity, unabhängige Sollwerte (eine Referenztabelle aus eigener Rechnung, hier festgehalten, bzw. analytisch).
// Gegen das Zell-Plugin plugins/gridfinity: die reine Mathe direkt aus plugin.js, Kernbau über eine
// Probe-Zelle (derselbe Code samt einem Probe-Erzeuger), Befehle über Zelle, Leitung und Brücke wie in der App.
// node scripts/gridfinity-test.ts [--rein] [--kern=nativ]
//   1. rein: Anpassung (druckfreundlich, spec, fest aus 0.8), Migration v1 → v2, Klemmregeln, Kachelung nach Zellen,
//      Pläne der Befehle (Höhe u/mm, Klemmen, Lage), Fragen/Tasten, Skript-Hilfen (≥ 2 Beispiele, Sollwerte stimmig)
//   Druckerfrei (0.8.6): Die Referenzwerte der 0.8-Profile zaribo-cht0.5 und bear-cht1.0 bleiben – ihre Maße kommen
//   jetzt aus der Migration (altDruckanpassung mit dem Profil-Schnappschuss), neue Teile rechnen „druckfreundlich“
//   (= frühere Druckanpassung „generisch 0,4“).
//   2. Kern: Referenzwerte (Fuß, Behälter, Grenzfächer, Platten, Passung), Bau über die Erzeuger (Teile, Drucklage,
//      Umriss), Laufzeit 3×2×6u (≤ 1,2 s nativ / 2 s WASM)
//   3. Erzeuger-Ablauf: neu → ein Schritt; Vorschau nativ automatisch / WASM nur Umriss bis V, Enter baut immer;
//      Bearbeiten über Umschalt+E (Zelle (0,0) bleibt, Undo); Fern erzeuger.setzen; Platten-Satz; Esc ohne Reste;
//      Skript-Beispiele
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { effect } from '@preact/signals';
import { gridfinityAltDruckanpassung, gridfinityBehaelterMigrieren as behaelterMigrieren, gridfinityPlattenMigrieren as plattenMigrieren } from '../src/daten/migration.ts';
import { vorschauKoerper, vorschauListe } from '../src/app/hilfen.ts';
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, schrittName, uebernehmen, zustand } from '../src/app/zustand.ts';
import { katalogAnmelden } from '../src/befehle/katalog.ts';
import { abbrechen, aktiv, type Anforderung, anforderung, anforderungsTasten, type Antwort, antworten, infoZeilen, meldung, starten } from '../src/befehle/rahmen.ts';
import { befehl } from '../src/befehle/register.ts';
import { nachschlagen, standardBelegung } from '../src/befehle/tasten.ts';
import { dauerGrenze, wirksameStoppuhr } from './zeitbudget.ts';
import type { MigrationsKontext } from '../src/daten/migration.ts'; // Alt-Migration v1 → v2 bleibt im Kern
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from '../src/erzeuger/ablauf.ts';
import { erzeugerDef } from '../src/erzeuger/registry.ts';
import { vorschauGruppe, vorschauKernSetzen } from '../src/erzeuger/stufen.ts';
import type { BauErgebnis, BauOptionen, Fragen, Parameter } from '../src/erzeuger/typen.ts';
import { antwortAuslegen } from '../src/fern/antwort.ts';
import { ausfuehren, type FernKontext } from '../src/fern/verteiler.ts';
import type { Art, Handle, KernV2, Vec3 } from '../src/kern2/protokoll.ts';
import type { ZellPlan } from '../src/plugins/bruecke.ts';
import { handlesVon, leererZustand, type SzObjekt } from '../src/szene/szene.ts';
import { grundwerkzeugeAnmelden } from '../src/werkzeuge/grundwerkzeuge.ts';
import { anwenden, verschiebung } from '../src/werkzeuge/mathe.ts';
import { eigentumEinrichten, Werkzeugbau } from '../src/werkzeuge/werkzeugbau.ts';
import { einstellen, einstellungen } from '../src/zustand/einstellungen.ts';
import { pluginOrdner, zellenPluginAusCode, zellenPluginLaden } from './zellen-plugin.ts';

// Das Plugin (eine Datei ohne Importe) als Modul: seine reinen Funktionen und Tabellen – die Formen hier geben ihnen Typen
type BehaelterWerte = { anpassung: string; nx: number; ny: number; hoehe: number; einheit: string; lippe: boolean; faecherX: number; faecherY: number; leiste: string; mulde: boolean; magnete: string; magnetLoch: number; masse: string };
type PlattenWerte = { anpassung: string; modus: string; nx: number; ny: number; breite: number; tiefe: number; spiel: number; lageX: string; lageY: string; art: string; magnete: boolean; teilen: string; kachelX: number; kachelY: number; magnetLoch: number; masse: string };
type GridfinityMasse = Record<'wand' | 'trennwand' | 'magnetDurchmesser' | 'magnetTiefe' | 'magnetFase' | 'krone' | 'sockelversatz' | 'kachelFase' | 'taschenboden' | 'plattenboden' | 'leistenTiefe' | 'leistenWinkel', number>;
interface Rand { links: number; rechts: number; vorn: number; hinten: number }
interface Kachel extends Rand { nx: number; ny: number; x: number; y: number; breite: number; tiefe: number }
interface Umriss { breite: number; tiefe: number; hoehe: number; radius: number; mitte: [number, number] }
interface BehaelterParameter { nx: number; ny: number; hoehe: number; lippe?: boolean; faecherX?: number; faecherY?: number; leiste?: boolean; mulde?: boolean; magnete?: string }
interface BehaelterPlan extends Required<BehaelterParameter> { masse: GridfinityMasse; breite: number; tiefe: number; zL: number; zS: number; fachBreite: number; fachTiefe: number; fachRadius: number; bodenRadius: number; muldenRadius: number; leistenTiefe: number; hinweise: string[] }
interface BehaelterBauplan { art: 'behaelter'; gf: BehaelterPlan; name: string; anordnung: number[]; umriss: Umriss; auto: boolean }
interface PlattenKachel extends Rand { rolle: string; name: string; nx: number; ny: number; anordnung: number[]; umriss: Umriss }
interface PlattenBauplan { art: 'platte'; masse: GridfinityMasse; boden: boolean; magnete: boolean; nx: number; ny: number; rand: Rand; hoehe: number; kacheln: PlattenKachel[]; auto: boolean }
type PlanErgebnis<P> = { ok: true; plan: P; info?: { name?: string; wert: string }[]; hinweise?: string[] } | { ok: false; fehler: string; feld?: string };
interface Beispiel { antworten: (string | number)[]; ergebnis: string; erwartet?: { neu?: number; volumen?: number; min?: Vec3; max?: Vec3 } }
interface Skript { ablauf: string[]; hinweise: string[]; beispiele: Beispiel[] }
const GF = (await import('../plugins/gridfinity/plugin.js' as string)) as {
  anpassungMasse(art?: string, magnetLoch?: number): GridfinityMasse;
  behaelterPlan(a: BehaelterParameter, m: GridfinityMasse): BehaelterPlan;
  kachelung(nx: number, ny: number, rand: Rand, kx: number, ky: number): Kachel[];
  KEIN_RAND: Rand;
  schublade(breite: number, tiefe: number, kx: number, ky: number, spiel?: number, x?: string, y?: string): { nx: number; ny: number; rand: Rand; spielX: number; spielY: number; kacheln: Kachel[] };
  behaelterPlanen(p: BehaelterWerte): PlanErgebnis<BehaelterBauplan>;
  plattePlanen(p: PlattenWerte): PlanErgebnis<PlattenBauplan>;
  behaelterVorgaben(): BehaelterWerte;
  platteVorgaben(): PlattenWerte;
  BEHAELTER_SKRIPT: Skript;
  PLATTE_SKRIPT: Skript;
  duennPlatteSoll(k: readonly { nx: number; ny: number; breite: number; tiefe: number }[]): number;
  fussVolumen(ueberstand?: number): number;
  leistenProfil(fw: number, yH: number, zL: number, L: number, winkel: number): Vec3[];
  MAGNET_POSITIONEN: readonly [number, number][];
  plattenVolumen(nx: number, ny: number): number;
  profilVolumen(breite: number, tiefe: number, radius: number, hoehe: number, versatz?: number): number;
};
const { anpassungMasse, behaelterPlan, kachelung, KEIN_RAND, schublade, behaelterPlanen, plattePlanen, behaelterVorgaben, platteVorgaben, BEHAELTER_SKRIPT, PLATTE_SKRIPT, duennPlatteSoll, fussVolumen, leistenProfil, MAGNET_POSITIONEN, plattenVolumen, profilVolumen } = GF;
const altDruckanpassung = (k: MigrationsKontext | undefined) => gridfinityAltDruckanpassung(k) as GridfinityMasse | null;
const BEHAELTER_ART = 'gridfinity-behaelter';
const BEHAELTER_BEFEHL = 'gridfinity.behaelter';
const PLATTE_BEFEHL = 'gridfinity.grundplatte';
// Das mitgelieferte Plugin wie in der App: Zelle, Leitung, Brücke; seine Erzeuger und Befehle sind danach angemeldet
const gridfinity = await zellenPluginLaden('gridfinity');
const BEH = erzeugerDef(BEHAELTER_ART)!;
const PLA = erzeugerDef('gridfinity-grundplatte')!;
assert.ok(BEH && PLA, 'das Plugin meldet beide Erzeuger an');
// Das Schema baut die Brücke aus der Beschreibung des Plugins
const BehaelterSchema = { parse: (x: unknown) => BEH.schema.parse(x) as unknown as BehaelterWerte, safeParse: (x: unknown) => BEH.schema.safeParse(x) };
const PlatteSchema = { parse: (x: unknown) => PLA.schema.parse(x) as unknown as PlattenWerte, safeParse: (x: unknown) => PLA.schema.safeParse(x) };
// Der Dialog zu Werten: wie im Rahmen erst der Plan (er bringt fragen(p) mit), dann die Fragen
async function fragenZu(def: typeof BEH, p: object): Promise<Fragen> {
  const r = await def.plan(p as Parameter);
  assert.ok(r.ok, r.ok ? '' : r.fehler);
  return def.fragen!(p as Parameter);
}
const behaelterFragen = (p: BehaelterWerte) => fragenZu(BEH, p);
const platteFragen = (p: PlattenWerte) => fragenZu(PLA, p);
let n = 0;
const test = async (name: string, f: () => unknown | Promise<unknown>) => {
  const t0 = performance.now();
  try { await f(); } catch (e) { console.error(`✗ ${name}`); throw e; }
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`); n++;
};
const nahe = (ist: number, soll: number, abs = 0.001, rel = 1e-6) => assert.ok(Math.abs(ist - soll) <= Math.max(abs, Math.abs(soll) * rel), `${ist} statt ${soll}`);
// Profil-Schnappschüsse „wie gebaut“ aus 0.8 (nur die Werte, die die Druckanpassung brauchte; Zahlen wie damals
// Druckprofile: zaribo-cht0.5 Standard, bear-cht1.0 Standard, PLA)
const alt = (drucker: string, werte: Record<string, number>, material = 'PLA'): MigrationsKontext => ({ profil: { drucker, material, preset: 'standard', zugabenAus: false, werte: { 'bett.0': 250, 'bett.1': 210, ...werte }, herkunft: {} } });
const ZARIBO_ALT = alt('zaribo-cht0.5', { linienbreite: 0.5, minWand: 1, schicht: 0.25, ersteSchicht: 0.2, 'zugabe.bohrung': 0.25 });
const BEAR_ALT = alt('bear-cht1.0', { linienbreite: 1.05, minWand: 2.1, schicht: 0.5, ersteSchicht: 0.3, 'zugabe.bohrung': 0.45 });
const z = altDruckanpassung(ZARIBO_ALT)!, b = altDruckanpassung(BEAR_ALT)!, g = anpassungMasse('druckfreundlich');
const spec = anpassungMasse('spec');
const plan = (nx = 1, ny = 1, m = z, extras = {}) => behaelterPlan({ nx, ny, hoehe: 21, mulde: false, ...extras }, m);
// „fest“ mit den Maßen aus zaribo-cht0.5: so rechnet ein migrierter 0.8-Behälter (die Referenzwerte bleiben prüfbar)
const ZARIBO_FEST = { anpassung: 'fest' as const, magnetLoch: z.magnetDurchmesser, masse: JSON.stringify(z) };
const bw = (x: Partial<BehaelterWerte> = {}): BehaelterWerte => ({ ...behaelterVorgaben(), ...x });
const pw = (x: Partial<PlattenWerte> = {}): PlattenWerte => ({ ...platteVorgaben(), ...x });
function bPlan(x: Partial<BehaelterWerte> = {}) {
  const r = behaelterPlanen(bw(x)); assert.ok(r.ok, r.ok ? '' : r.fehler); return r;
}
function pPlan(x: Partial<PlattenWerte> = {}) {
  const r = plattePlanen(pw(x)); assert.ok(r.ok, r.ok ? '' : r.fehler); return r;
}
const umrissVolumen = (u: { breite: number; tiefe: number; radius: number; hoehe: number }) => profilVolumen(u.breite, u.tiefe, u.radius, u.hoehe);

// ── 1. rein ─────────────────────────────────────────────────────────────────────────────────────────────────

await test('Analytischer Fuß und dünne Grundplatte', () => {
  nahe(plattenVolumen(1, 1), 1379.401); nahe(plattenVolumen(3, 2), 8619.772);
  nahe(fussVolumen(), 8574.752); nahe(fussVolumen(0), 6864.574);
  nahe(profilVolumen(20, 10, 2, 3), (200 - (4 - Math.PI) * 4) * 3, 1e-10);
});
await test('Anpassung: druckfreundlich (Tabelle), Magnetloch, spec; „fest“ aus dem 0.8-Schnappschuss (zaribo-cht0.5, bear-cht1.0, PETG)', () => {
  // druckfreundlich = feste Tabelle (druckerfrei); die 0.8-Profile wie damals aus Schicht, Linie, Mindestwand und
  // Lochzugabe
  for (const [m, soll] of [[g, [0.95, 1, 6.5, 2.4, 0.4, 0.45, 0.05, 0.4, 0.8, 3.2]], [z, [1, 1, 6.55, 2.45, 0.4, 0.5, 0.05, 0.4, 0.95, 3.45]], [b, [2.1, 2.1, 6.75, 2.3, 0.35, 1.05, 0.15, 0.5, 1.3, 3.8]]] as const) {
    [m.wand, m.trennwand, m.magnetDurchmesser, m.magnetTiefe, m.magnetFase, m.krone, m.sockelversatz, m.kachelFase, m.taschenboden, m.plattenboden].forEach((v, i) => nahe(v, soll[i], 1e-9));
  }
  assert.deepEqual([g.leistenTiefe, g.leistenWinkel], [12, 45]);
  // Magnetloch 6,6: nur der Ø ändert sich, die Fase bleibt 0,4 (Steg zum Fußrand 17,8 − 13 − 3,3 − 0,4 = 1,1 ≥ 0,45)
  assert.deepEqual(anpassungMasse('druckfreundlich', 6.6), { ...g, magnetDurchmesser: 6.6 });
  assert.throws(() => anpassungMasse('druckfreundlich', 9), /Magnetloch/);
  // Aus einer Prüfung: das Feld erlaubt nur, was die Geometrie bauen kann (vorher 5–8 mm: Plan ok, jeder Bau
  // scheiterte)
  for (const d of [5.5, 7.5]) assert.throws(() => anpassungMasse('druckfreundlich', d), /Magnetloch: 5,8–7,2 mm/, String(d));
  for (const d of [5.8, 7.2]) assert.equal(anpassungMasse('druckfreundlich', d).magnetDurchmesser, d);
  // PETG: Lochzugabe +0,05 → Magnetloch +0,05
  const zPetg = altDruckanpassung(alt('zaribo-cht0.5', { linienbreite: 0.5, minWand: 1, schicht: 0.25, ersteSchicht: 0.2, 'zugabe.bohrung': 0.3 }, 'PETG'))!;
  nahe(zPetg.magnetDurchmesser - z.magnetDurchmesser, 0.05, 1e-9);
  assert.equal(altDruckanpassung({}), null, 'ohne Schnappschuss keine festen Maße');
  assert.deepEqual(spec, { wand: 0.95, trennwand: 1.2, magnetDurchmesser: 6.5, magnetTiefe: 2.4, magnetFase: 0, krone: 0.6, sockelversatz: 0, kachelFase: 0, taschenboden: 0.8, plattenboden: 3.2, leistenTiefe: 15.85, leistenWinkel: 36 });
});

await test('Migration v1 → v2: druck → fest (Maße wie gebaut), spec bleibt, aufs Bett → Kacheln 5 × 4 (zaribo-cht0.5)', () => {
  const b1 = { anpassung: 'druck', nx: 2, ny: 1, hoehe: 3, einheit: 'u', lippe: true, faecherX: 2, faecherY: 1, leiste: 'aus', mulde: false, magnete: 'alle' };
  const b2 = behaelterMigrieren(b1, 1, ZARIBO_ALT);
  assert.deepEqual(BehaelterSchema.parse(b2), { ...b1, ...ZARIBO_FEST });
  assert.deepEqual(behaelterPlanen(BehaelterSchema.parse(b2)).ok && (behaelterPlanen(BehaelterSchema.parse(b2)) as { plan: { gf: { masse: unknown } } }).plan.gf.masse, z);
  assert.deepEqual(BehaelterSchema.parse(behaelterMigrieren({ ...b1, anpassung: 'spec' }, 1, ZARIBO_ALT)).anpassung, 'spec');
  assert.equal(BehaelterSchema.parse(behaelterMigrieren(b1, 1, {})).anpassung, 'druckfreundlich', 'ohne Schnappschuss: Tabelle');
  // Zugaben aus: Magnetloch ohne Lochzugabe
  const aus = altDruckanpassung({ profil: { ...ZARIBO_ALT.profil!, zugabenAus: true } })!;
  nahe(aus.magnetDurchmesser, 6.3, 1e-9);
  const p1 = { anpassung: 'druck', modus: 'zellen', nx: 6, ny: 5, breite: 400, tiefe: 300, spiel: 0.5, lageX: 'mitte', lageY: 'mitte', art: 'duenn', magnete: false, teilen: 'bett' };
  const p2 = PlatteSchema.parse(plattenMigrieren(p1, 1, ZARIBO_ALT));
  assert.deepEqual([p2.teilen, p2.kachelX, p2.kachelY, p2.anpassung], ['kacheln', 5, 4, 'fest']);
  // dieselbe Kachelung wie 0.8 auf dem Bett des Profils (250 × 210): 6 × 5 → zwei Kacheln 3 × 5 (gedreht 5 × 3)
  const k = pPlan(p2).plan.kacheln;
  assert.deepEqual(k.map((x) => [x.nx, x.ny]), [[3, 5], [3, 5]]);
  const p3 = PlatteSchema.parse(plattenMigrieren({ ...p1, teilen: 'ganz' }, 1, BEAR_ALT));
  assert.deepEqual([p3.teilen, p3.kachelX, p3.kachelY], ['ganz', 5, 4]);
});
await test('Klemmregeln, Grenzfächer, Mulde und Leiste', () => {
  for (const [nx, fx, m] of [[2, 13, z], [3, 20, g], [2, 11, b]] as const) {
    assert.ok(plan(nx, 1, m, { faecherX: fx }).fachBreite >= 5);
    assert.throws(() => plan(nx, 1, m, { faecherX: fx + 1 }));
  }
  const p = plan(2, 1, z, { faecherX: 13 }); nahe(p.fachBreite, 5.346153846, 1e-8); nahe(p.fachRadius, 2.373076923, 1e-8);
  [g, z, b].forEach((m, i) => nahe(plan(1, 1, m).bodenRadius, [2.55, 2.5, 1.4][i], 1e-9));
  const niedrig = plan(1, 1, z, { hoehe: 14, mulde: true, leiste: true });
  assert.equal(niedrig.mulde, false); assert.equal(niedrig.leiste, false);
  assert.ok(plan(1, 1, z, { leiste: true }).leistenTiefe <= 10.6 + 1e-9);
  assert.throws(() => plan(1, 1, { ...z, wand: 2.6 })); assert.throws(() => plan(1, 1, z, { hoehe: 7 }));
  assert.equal(plan(1, 1, z, { hoehe: 7, faecherX: 0, faecherY: 0 }).fachBreite, 0);
});
await test('Leistenprofil: Unterseite unter dem Leistenwinkel bis in die Wand (Regression 36° spec-treu)', () => {
  for (const winkel of [45, 36]) {
    const [, , vorn, wand] = leistenProfil(30, 10, 20, 12, winkel);
    nahe(vorn[1], -2, 1e-12); nahe(vorn[2], 18.8, 1e-12); nahe(wand[1], 10.5, 1e-12);
    nahe((vorn[2] - wand[2]) / (wand[1] - vorn[1]), Math.tan(winkel * Math.PI / 180), 1e-12);
    nahe(vorn[2] - (vorn[2] - wand[2]) * 12 / 12.5, 18.8 - Math.tan(winkel * Math.PI / 180) * 12, 1e-12); // an der Wand y = 10
  }
});
await test('Ohne Bauraum: große Behälter planen, nur über 2000 mm abgelehnt', () => {
  behaelterPlan({ nx: 10, ny: 8, hoehe: 7 * 100 }, g);
  assert.throws(() => behaelterPlan({ nx: 1, ny: 1, hoehe: 2001 }, g));
});
await test('Kachelung nach Zellen je Kachel (gedreht erlaubt): Grundplatte 7 × 5 bei 5 × 4, Schublade, Stoßkanten im Raster', () => {
  // 7 × 5 Zellen, Kacheln bis 5 × 4. Gedreht erlaubt: [4, 3] × [5] → 4 × 5 (= 5 × 4 gedreht) und 3 × 5 –
  // zwei Kacheln (ohne Drehung wären es vier: [4, 3] × [3, 2])
  const k = kachelung(7, 5, KEIN_RAND, 5, 4);
  assert.deepEqual(k.map((x) => [x.nx, x.ny]), [[4, 5], [3, 5]]);
  for (const x of k) assert.ok((x.nx <= 5 && x.ny <= 4) || (x.nx <= 4 && x.ny <= 5));
  assert.equal(k.reduce((s, x) => s + x.nx * x.ny, 0), 35);
  for (const x of k) { assert.equal(x.x % 42, 0); assert.equal(x.y % 42, 0); }
  assert.equal(kachelung(5, 4, KEIN_RAND, 5, 4).length, 1);
  assert.equal(kachelung(4, 5, KEIN_RAND, 5, 4).length, 1, 'gedreht');
  assert.equal(kachelung(6, 6, KEIN_RAND, 5, 4).length, 4, '6 × 6: [3, 3] × [3, 3]');
  assert.throws(() => kachelung(2, 2, KEIN_RAND, 0, 4));
  // Schublade 400 × 300: 9 × 7 Zellen, Rand 10,5 / 2,5 → vier Kacheln wie zuvor auf dem Bett 250 × 210
  assert.deepEqual(schublade(400, 300, 5, 4, 0).kacheln.map(k => [k.breite, k.tiefe]), [[221, 171], [179, 171], [221, 129], [179, 129]]);
  assert.deepEqual(schublade(400, 300, 5, 4).kacheln.map(k => [k.breite, k.tiefe]), [[220.5, 170.5], [178.5, 170.5], [220.5, 128.5], [178.5, 128.5]]);
  const eng = schublade(380, 300, 5, 4); assert.equal(eng.rand.links, 0); assert.equal(eng.spielX, 1);
  // 250 × 100: 5 × 2 Zellen passen in eine Kachel – die Randstreifen (je 20 bzw. 8) gehören zu ihr
  assert.deepEqual(schublade(250, 100, 5, 4, 0).kacheln.map(k => [k.nx, k.ny, k.breite, k.tiefe]), [[5, 2, 250, 100]]);
  for (const k of schublade(400, 300, 5, 4).kacheln) { assert.equal(k.x % 42, 0); assert.equal(k.y % 42, 0); }
});

await test('Behälter-Plan: Höhe u/mm, „meintest du mm?“, Klemmen statt Ablehnen, Lage', () => {
  // Schema und Vorgaben (2 × 1 × 3 u, Magnete aus, druckfreundlich, Magnetloch 6,5)
  assert.deepEqual(BehaelterSchema.parse(behaelterVorgaben()), behaelterVorgaben());
  assert.deepEqual([behaelterVorgaben().anpassung, behaelterVorgaben().magnetLoch], ['druckfreundlich', 6.5]);
  for (const x of [{ nx: 0 }, { nx: 1.5 }, { hoehe: NaN }, { hoehe: -1 }, { magnete: 'zwei' }, { faecherX: 0 }]) assert.equal(BehaelterSchema.safeParse(bw(x as Partial<BehaelterWerte>)).success, false, JSON.stringify(x));
  // u und mm: 6 u = 42 mm = 42 mm
  assert.deepEqual(bPlan({ hoehe: 6 }).plan.gf, bPlan({ hoehe: 42, einheit: 'mm' }).plan.gf);
  // Höhe ohne Bauraum: bis 2000 mm (285 u); 300 u → Hinweis auf mm, 3000 u nicht (3000 mm gingen auch nicht)
  bPlan({ hoehe: 285 });
  const hoch = behaelterPlanen(bw({ hoehe: 300 }));
  assert.ok(!hoch.ok && hoch.feld === 'hoehe' && /max 285 u/.test(hoch.fehler) && /meintest du 300 mm/.test(hoch.fehler), JSON.stringify(hoch));
  const sehrHoch = behaelterPlanen(bw({ hoehe: 3000 }));
  assert.ok(!sehrHoch.ok && !/meintest/.test(sehrHoch.fehler));
  const flach = behaelterPlanen(bw({ hoehe: 5, einheit: 'mm' }));
  assert.ok(!flach.ok && flach.feld === 'hoehe');
  // kein Bett: 6 × 1 und 10 × 8 gehen
  bPlan({ nx: 6, ny: 1 }); bPlan({ nx: 10, ny: 8 });
  // feste Maße ungültig → Fehler an „anpassung“; Magnetloch außerhalb → Schema
  const kaputt = behaelterPlanen(bw({ anpassung: 'fest', masse: '{}' }));
  assert.ok(!kaputt.ok && kaputt.feld === 'anpassung');
  assert.equal(BehaelterSchema.safeParse(bw({ magnetLoch: 9 })).success, false);
  assert.equal(BehaelterSchema.safeParse(bw({ magnetLoch: 7.5 })).success, false, 'über 7,2 mm (Geometrie)');
  // Klemmen: unter 2 u Vollblock (Fächer bleiben gespeichert), Fächer über der Grenze nach kleinerem Raster
  const voll = bPlan({ hoehe: 1, faecherX: 2 });
  assert.equal(voll.plan.gf.faecherX, 0); assert.ok(voll.info!.some(i => /Vollblock/.test(i.wert)));
  const geklemmt = bPlan({ nx: 1, faecherX: 13 });
  assert.equal(geklemmt.plan.gf.faecherX, 6, '1 × 1 druckfreundlich: ⌊(41,5 − 1,9 + 1)/6⌋ = 6');
  assert.ok(geklemmt.hinweise!.some(h => /Fächer X auf 6/.test(h)));
  // Lage: Ursprung erste Zelle, Grundfläche mittig um den Ursprung
  const p32 = bPlan({ nx: 3, ny: 2, hoehe: 6 }).plan;
  assert.deepEqual(p32.anordnung, verschiebung([-42, -21, 0]));
  assert.deepEqual(p32.umriss, { breite: 125.5, tiefe: 83.5, hoehe: 42 + (4.4 - 0.45), radius: 3.75, mitte: [42, 21] });
  assert.equal(p32.name, 'Gridfinity 3×2×6');
  // Vorschau-Budget: ≤ 12 Zellen und ≤ 24 Fächer
  assert.equal(bPlan({ nx: 4, ny: 3, faecherX: 4, faecherY: 6 }).plan.auto, true);
  assert.equal(bPlan({ nx: 4, ny: 4 }).plan.auto, false);
  assert.equal(bPlan({ nx: 4, ny: 3, faecherX: 5, faecherY: 5 }).plan.auto, false);
  // Info: Außenmaß, Magnete (Magnetloch 6,5 bzw. eingestellt, „fest“ mit den Maßen aus 0.8), kein Bett
  const info = bPlan({ magnete: 'alle', nx: 3, ny: 2, hoehe: 6 }).info!;
  assert.ok(info.some(i => i.name === 'Außenmaß' && i.wert === '125,5 × 83,5 × 45,95 mm'));
  assert.ok(info.some(i => i.name === 'Magnete' && /^24 × Ø 6,5 × 2,4/.test(i.wert)));
  assert.ok(bPlan({ magnete: 'alle', magnetLoch: 6.7 }).info!.some(i => i.name === 'Magnete' && /Ø 6,7 /.test(i.wert)));
  assert.ok(bPlan({ magnete: 'alle', ...ZARIBO_FEST }).info!.some(i => i.name === 'Magnete' && /^8 × Ø 6,55 × 2,45/.test(i.wert)));
  assert.ok(bPlan({ ...ZARIBO_FEST }).info!.some(i => i.name === 'aus 0.8 übernommen'));
  assert.ok(!info.some(i => /Bett/.test(i.name ?? '') || /Bett|Zaribo|Bear/.test(i.wert)));
  // spec-treu: Maße der Referenz
  assert.deepEqual(bPlan({ anpassung: 'spec' }).plan.gf.masse, spec);
});

await test('Platten-Plan: Zellen, Schublade (Rand, Spiel, Kacheln), ein Stück, Magnete nur mit Boden', () => {
  assert.deepEqual(PlatteSchema.parse(platteVorgaben()), platteVorgaben());
  assert.deepEqual([platteVorgaben().teilen, platteVorgaben().kachelX, platteVorgaben().kachelY], ['kacheln', 5, 4]);
  const z32 = pPlan({ nx: 3, ny: 2 }).plan;
  assert.equal(z32.kacheln.length, 1); assert.deepEqual(z32.kacheln[0].anordnung, verschiebung([-42, -21, 0]));
  assert.equal(z32.hoehe, 5);
  // Schublade 400 × 300, Spiel 0,5: 9 × 7 Zellen, Rand 10,5/10,5 · 2,5/2,5; vier Kacheln wie die Kachelung
  const s = pPlan({ modus: 'schublade', breite: 400, tiefe: 300 }).plan;
  assert.deepEqual([s.nx, s.ny, s.rand], [9, 7, { links: 10.5, rechts: 10.5, vorn: 2.5, hinten: 2.5 }]);
  assert.deepEqual(s.kacheln.map(k => [k.rolle, k.nx, k.ny, k.umriss.breite, k.umriss.tiefe]), [['kachel-1', 5, 4, 220.5, 170.5], ['kachel-2', 4, 4, 178.5, 170.5], ['kachel-3', 5, 3, 220.5, 128.5], ['kachel-4', 4, 3, 178.5, 128.5]]);
  // Welt-Hülle aller Kacheln = Schublade − 2 · Spiel, mittig; Stoßkanten im 42er-Raster
  const min: Vec3 = [Infinity, Infinity, 0], max: Vec3 = [-Infinity, -Infinity, 0];
  for (const k of s.kacheln) {
    const lo = anwenden(k.anordnung, [k.umriss.mitte[0] - k.umriss.breite / 2, k.umriss.mitte[1] - k.umriss.tiefe / 2, 0]);
    const hi = anwenden(k.anordnung, [k.umriss.mitte[0] + k.umriss.breite / 2, k.umriss.mitte[1] + k.umriss.tiefe / 2, 0]);
    for (let a = 0; a < 2; a++) { min[a] = Math.min(min[a], lo[a]); max[a] = Math.max(max[a], hi[a]); }
    assert.ok((k.nx <= 5 && k.ny <= 4) || (k.nx <= 4 && k.ny <= 5));
  }
  for (let a = 0; a < 2; a++) { nahe(min[a], -[399, 299][a] / 2, 1e-9); nahe(max[a], [399, 299][a] / 2, 1e-9); }
  nahe(s.kacheln[1].anordnung[12] - s.kacheln[0].anordnung[12], 5 * 42, 1e-9);
  nahe(s.kacheln[2].anordnung[13] - s.kacheln[0].anordnung[13], 4 * 42, 1e-9);
  // Rand unter 0,9 mm fällt weg (380: Rest 1 → 0,5/0,5 → 0)
  const eng = pPlan({ modus: 'schublade', breite: 380, tiefe: 300 });
  assert.deepEqual([eng.plan.rand.links, eng.plan.rand.rechts], [0, 0]);
  // zu klein; ein Stück ohne Bett-Grenze
  const klein = plattePlanen(pw({ modus: 'schublade', breite: 42.5, tiefe: 100 }));
  assert.ok(!klein.ok && klein.feld === 'breite');
  const ganz = pPlan({ modus: 'schublade', breite: 400, tiefe: 300, teilen: 'ganz' }).plan;
  assert.deepEqual(ganz.kacheln.map(k => [k.nx, k.ny, k.umriss.breite, k.umriss.tiefe]), [[9, 7, 399, 299]]);
  assert.equal(pPlan({ nx: 5, ny: 4, teilen: 'ganz' }).plan.kacheln.length, 1);
  // kleinere Kacheln: 3 × 2 bei 2 × 2 → [2, 1] × [2]
  assert.deepEqual(pPlan({ nx: 3, ny: 2, kachelX: 2, kachelY: 2 }).plan.kacheln.map(k => [k.nx, k.ny]), [[2, 2], [1, 2]]);
  assert.ok(pPlan({ nx: 7, ny: 5 }).info!.some(i => i.name === 'Kacheln' && /^2 Stück, je höchstens 5 × 4 Zellen/.test(i.wert)));
  // Prüfung: viele Kacheln – die Info nennt die ersten 8 und den Rest, statt mitten im Eintrag abzubrechen
  const vieleInfo = pPlan({ nx: 40, ny: 40, kachelX: 2, kachelY: 2 }).info!.find(i => i.name === 'Kacheln')!.wert;
  assert.ok(vieleInfo.length < 500 && /· … \(392 weitere\)$/.test(vieleInfo), vieleInfo);
  // mehr Kacheln, als ein Bau Teile liefern darf (4096): der Plan lehnt ab, statt dass der Bau am Ende scheitert
  const zuViele = plattePlanen(pw({ nx: 100, ny: 100, kachelX: 1, kachelY: 1 }));
  assert.ok(!zuViele.ok && zuViele.feld === 'kachelX' && /10000 Kacheln – höchstens 4096/.test(zuViele.fehler), JSON.stringify(zuViele));
  // Magnete: nur mit Boden (sonst geklemmt mit Hinweis), Boden-Höhe 3,2 + 5 (druckfreundlich)
  const d = pPlan({ magnete: true });
  assert.equal(d.plan.magnete, false); assert.ok(d.hinweise!.some(h => /nur mit Plattenboden/.test(h)));
  const bo = pPlan({ magnete: true, art: 'boden' }).plan;
  assert.equal(bo.magnete, true); nahe(bo.hoehe, 8.2, 1e-9);
  nahe(pPlan({ magnete: true, art: 'boden', ...ZARIBO_FEST }).plan.hoehe, 8.45, 1e-9);
  // Budget ≤ 12 Zellen
  assert.equal(pPlan({ nx: 4, ny: 3 }).plan.auto, true); assert.equal(pPlan({ nx: 5, ny: 3 }).plan.auto, false);
});

await test('Fragen: Leistenfelder, Regler im Panel, Tasten im Befehl ohne Konflikt (mit V)', async () => {
  const f = await behaelterFragen(bw());
  assert.deepEqual(f.felder.filter(x => (x.ort ?? 'leiste') === 'leiste').map(x => x.id), ['nx', 'ny', 'hoehe']);
  const fx = f.felder.find(x => x.id === 'faecherX')!;
  assert.deepEqual([fx.art, fx.ort, fx.max], ['regler', 'seite', 13], '2 × 1 druckfreundlich: ⌊(83,5 − 1,9 + 1)/6⌋ = 13 Fächer');
  // Magnetloch nur mit Magneten und der Tabelle; Anpassung „aus 0.8“ nur, solange ein Teil sie trägt
  assert.ok(!f.felder.some(x => x.id === 'magnetLoch'));
  const ml = (await behaelterFragen(bw({ magnete: 'alle' }))).felder.find(x => x.id === 'magnetLoch')!;
  assert.deepEqual([ml.ort, ml.abschnitt, ml.startwert], ['seite', 'Passung', 6.5]);
  assert.deepEqual(f.gruppen!.find(x => x.id === 'anpassung')!.optionen.map(o => o.wert), ['druckfreundlich', 'spec']);
  assert.deepEqual((await behaelterFragen(bw(ZARIBO_FEST))).gruppen!.find(x => x.id === 'anpassung')!.optionen.map(o => o.wert), ['druckfreundlich', 'spec', 'fest']);
  const tasten = anforderungsTasten({ felder: f.felder, gruppen: [...f.gruppen!, vorschauGruppe()] });
  for (const t of ['u', 'l', 'm', 'b', 'g', 'v']) assert.ok(tasten.has(t), t);
  // mm: Name, Einheit, Grenze und Raster der Höhe folgen der Einheit (3 mm gingen nicht – der Rahmen ließe die Wahl gar nicht zu)
  assert.deepEqual((({ name, einheit, min, schritt }) => ({ name, einheit, min, schritt }))((await behaelterFragen(bw({ einheit: 'mm', hoehe: 21 }))).felder[2]), { name: 'Höhe', einheit: 'mm', min: 7, schritt: 0.5 });
  for (const p of [pw(), pw({ modus: 'schublade' }), pw({ art: 'boden' })]) {
    const q = await platteFragen(p);
    const t = anforderungsTasten({ felder: q.felder, gruppen: [...q.gruppen!, vorschauGruppe()] });
    for (const x of ['s', 'a', 'm', 't', 'v']) assert.ok(t.has(x), x);
  }
  assert.deepEqual((await platteFragen(pw({ modus: 'schublade' }))).felder.map(x => x.id), ['breite', 'tiefe', 'spiel', 'kachelX', 'kachelY']);
  assert.deepEqual((await platteFragen(pw({ teilen: 'ganz' }))).felder.map(x => x.id), ['nx', 'ny']);
  assert.equal((await platteFragen(pw())).gruppen!.find(x => x.id === 'magnete')!.optionen[0].gesperrt, true);
  assert.deepEqual((await platteFragen(pw())).gruppen!.find(x => x.id === 'teilen')!.optionen.map(o => o.wert), ['kacheln', 'ganz']);
});

await test('Skript-Hilfen: ≥ 2 Beispiele mit „fertig“; Sollwerte passen zu den Plänen (Hülle, Kacheln)', () => {
  for (const s of [BEHAELTER_SKRIPT, PLATTE_SKRIPT]) {
    assert.ok(s.beispiele.length >= 2 && s.ablauf.length >= 1);
    for (const x of s.beispiele) { assert.equal(x.antworten.at(-1), 'fertig'); assert.ok(x.erwartet?.neu && x.erwartet.volumen && x.erwartet.min && x.erwartet.max); }
  }
  // Hülle der Beispiele = Plan: 41,5 × 41,5 × (21 + 4,4 − Krone) mittig – druckfreundlich k 0,45, spec k 0,6
  BEHAELTER_SKRIPT.beispiele[0].erwartet!.max!.forEach((v, i) => nahe(v, [20.75, 20.75, 24.95][i], 1e-9));
  BEHAELTER_SKRIPT.beispiele[1].erwartet!.max!.forEach((v, i) => nahe(v, [20.75, 20.75, 24.8][i], 1e-9));
  for (const [i, x] of BEHAELTER_SKRIPT.beispiele.entries()) nahe(x.erwartet!.max![2], bPlan({ nx: 1, ny: 1, hoehe: 3, anpassung: i ? 'spec' : 'druckfreundlich' }).plan.umriss.hoehe, 1e-9);
  // Schublade 300 × 120 (Kacheln bis 5 × 4): zwei Kacheln 4×2 + 3×2, Formel der dünnen Platte = plattenVolumen für eine Kachel
  const s = pPlan({ modus: 'schublade', breite: 300, tiefe: 120, anpassung: 'spec' }).plan;
  assert.deepEqual(s.kacheln.map(k => [k.nx, k.ny, k.umriss.breite, k.umriss.tiefe]), [[4, 2, 170.5, 119], [3, 2, 128.5, 119]]);
  nahe(duennPlatteSoll([{ nx: 1, ny: 1, breite: 42, tiefe: 42 }]), plattenVolumen(1, 1), 1e-9);
  nahe(duennPlatteSoll([{ nx: 3, ny: 2, breite: 126, tiefe: 84 }]), plattenVolumen(3, 2), 1e-9);
  nahe(PLATTE_SKRIPT.beispiele[2].erwartet!.volumen!, duennPlatteSoll(s.kacheln.map(k => ({ nx: k.nx, ny: k.ny, breite: k.umriss.breite, tiefe: k.umriss.tiefe }))), 1e-9);
});

if (!process.argv.includes('--rein')) {
  // ── 2. Kern ───────────────────────────────────────────────────────────────────────────────────────────────
  const kernArt = process.argv.includes('--kern=nativ') ? 'nativ' : 'wasm';
  let kern: KernV2;
  if (kernArt === 'nativ') kern = await (await import(new URL('../../native/kern2/index.mjs', import.meta.url).href)).erzeugeNativKern();
  else {
    const { setOC } = await import('replicad'); setOC(await (await import('replicad-opencascadejs')).default({ print: () => {} }));
    kern = new (await import('../src/kern2/wasm/wasmkern.ts')).WasmKern();
  }
  console.log(`Kern: ${kernArt}`);
  const info = (h: Handle) => kern.anfrage('info', { handle: h });
  // Kernbau über eine Probe-Zelle: derselbe Plugin-Code, dazu ein Erzeuger „gf-probe“, der die Bausteine aufruft – so
  // rechnet jeder Bau über die echte Laufzeit der Zelle, die Leitung und den Vermittler (das Plugin sieht keinen Kern)
  const quelle = readFileSync(join(pluginOrdner('gridfinity'), 'plugin.js'), 'utf8');
  assert.ok(quelle.includes('export default function (fw) {'));
  await zellenPluginAusCode({ id: 'gfprobe', name: 'Gridfinity-Probe', mitgeliefert: true, code: `${quelle.replace('export default function (fw) {', 'function gridfinityAnmelden(fw) {')}
const eins = (handle) => ({ teile: [{ rolle: "probe", name: "Probe", handle }] });
export default function (fw) {
  fw.erzeuger({ art: "gf-probe", version: 1, name: "GF-Probe", parameter: {}, async bauen(a, kern, o) {
    switch (a.was) {
      case "fuss": return eins(await fussBauen(kern, a.masse, a.positionen, a.ueberstand));
      case "behaelter": return eins(await behaelterBauen(kern, a.p, o.signal));
      case "platte": return eins(await grundplatteBauen(kern, a.p, a.masse, o.signal));
      case "behaelterTeile": return behaelterTeile(kern, a.plan, o);
      case "behaelterUmriss": return behaelterUmriss(kern, a.plan, o);
      case "platteTeile": return platteTeile(kern, a.plan, o);
      case "platteUmriss": return platteUmriss(kern, a.plan, o);
    }
    throw new Error("unbekannte Probe " + a.was);
  } });
}` });
  const PROBE = erzeugerDef('gfprobe--gf-probe')!; // Probe-Zelle: neue Art mit Namensraum (nur ausgezogene Arten bleiben)
  const probeWb = new Werkzeugbau(kern);
  type ProbeOptionen = { signal?: AbortSignal; cache?: ReturnType<Werkzeugbau['sitzung']>; belegen?: (h: Handle) => void };
  async function probe(roh: object, o: ProbeOptionen = {}): Promise<BauErgebnis> {
    const sitzung = o.cache ?? probeWb.sitzung();
    try {
      return await PROBE.bauen(kern, { roh, vorschau: 'voll' } satisfies ZellPlan, { signal: o.signal ?? new AbortController().signal, cache: sitzung, belegen: o.belegen ?? (() => {}) } satisfies BauOptionen);
    } finally {
      if (!o.cache) sitzung.abgeben();
    }
  }
  const einKoerper = async (roh: object, o?: ProbeOptionen) => ({ handle: (await probe(roh, o)).teile[0].handle });
  const fussBauen = (_k: KernV2, masse: GridfinityMasse, positionen: readonly (readonly [number, number])[] = [], o: ProbeOptionen = {}, ueberstand = 1) => einKoerper({ was: 'fuss', masse, positionen, ueberstand }, o);
  const behaelterBauen = (_k: KernV2, p: BehaelterPlan, o: ProbeOptionen = {}) => einKoerper({ was: 'behaelter', p }, o);
  const grundplatteBauen = (_k: KernV2, p: object, masse: GridfinityMasse, o: ProbeOptionen = {}) => einKoerper({ was: 'platte', p, masse }, o);
  const behaelterTeile = (_k: KernV2, plan: BehaelterBauplan, o: ProbeOptionen) => probe({ was: 'behaelterTeile', plan }, o);
  const behaelterUmriss = (_k: KernV2, plan: BehaelterBauplan, o: ProbeOptionen) => probe({ was: 'behaelterUmriss', plan }, o);
  const platteTeile = (_k: KernV2, plan: PlattenBauplan, o: ProbeOptionen) => probe({ was: 'platteTeile', plan }, o);
  const platteUmriss = (_k: KernV2, plan: PlattenBauplan, o: ProbeOptionen) => probe({ was: 'platteUmriss', plan }, o);
  async function volumen(h: Handle, soll: number) {
    const i = await info(h); assert.ok(i.gueltig); assert.equal(i.koerper, 1); nahe(i.volumen, soll); return i;
  }
  await test('Fuß: Referenzwerte, analytische Gegenprobe und Flächenzahl', async () => {
    for (const [m, ps, soll, flaechen] of [[z, [], 8574.752, 34], [z, MAGNET_POSITIONEN, 8237.683, 46], [b, MAGNET_POSITIONEN, 8240.158, 46]] as const) {
      const i = await volumen((await fussBauen(kern, m, ps)).handle, soll); assert.equal(i.flaechen.length, flaechen);
      if (!ps.length) nahe(i.volumen, fussVolumen(), 1e-6);
      else {
        const r = m.magnetDurchmesser / 2, c = m.magnetFase;
        nahe(i.volumen, fussVolumen() - 4 * Math.PI * (r * r * m.magnetTiefe + r * c * c + c ** 3 / 3), 1e-5);
      }
    }
    await volumen((await fussBauen(kern, z, [], {}, 0)).handle, 6864.574);
  });
  let behaelter: Handle;
  await test('Behälter (Referenzwerte): alle Profile, Krone 0/Standard und Ursprung', async () => {
    for (const [nx, m, soll] of [[1, { ...z, krone: 0 }, 14625.987], [1, z, 14606.173], [1, b, 16334.864], [1, g, 14532.651], [1, spec, 14520.216], [2, z, 27510.658], [3, z, 40415.143]] as const) {
      const h = (await behaelterBauen(kern, plan(nx, 1, m))).handle; const i = await volumen(h, soll); nahe(i.min[0], -20.75, 1e-6);
      if (nx === 1 && m === z) behaelter = h;
    }
  });
  // Die Grenzfach-Proben der Referenztabelle verwenden einheitlich k=0,5 (auch generisch und bear-cht1.0).
  await test('Grenzfächer (Referenzwerte): gültig, ein Körper', async () => {
    for (const [nx, fx, m, soll] of [[2, 13, z, 34870.541], [3, 20, g, 51803.752], [2, 11, b, 40879.724]] as const)
      await volumen((await behaelterBauen(kern, plan(nx, 1, { ...m, krone: 0.5 }, { faecherX: fx }))).handle, soll);
  });
  await test('Grundplatten (Referenzwerte): Raster, Sockelversatz, Fase, Rand', async () => {
    for (const [nx, ny, s, f, rand, soll, hoehe] of [[1, 1, 0, 0, 0, 1379.401, 5], [3, 2, 0, 0, 0, 8619.772, 5], [1, 1, 0.05, 0, 0, 1342.086, 4.95], [1, 1, 0.15, 0, 0, 1268.430, 4.85], [2, 2, 0.05, 0.4, 3, 10765.717, 5]]) {
      const h = (await grundplatteBauen(kern, { nx, ny, rand: { links: rand, rechts: rand, vorn: rand, hinten: rand } }, { ...z, sockelversatz: s, kachelFase: f })).handle;
      const i = await volumen(h, soll); nahe(i.max[2], hoehe, 1e-6);
    }
  });
  await test('Passung: Einsetzen/Stapeln, Abstand und Schnittvolumen', async () => {
    async function passung(a: Handle, b: Handle, soll: number) {
      nahe((await kern.anfrage('messen', { a: { handle: a }, b: { handle: b } })).abstand, soll, 1e-4);
      const schnitt = await kern.anfrage('boolean', { art: 'schneiden', ziel: a, werkzeuge: [b] });
      nahe((await kern.anfrage('info', { handle: schnitt.koerper })).volumen, 0, 1e-5);
    }
    for (const [s, dz, d] of [[0, 0, 0], [0, 0.25, 0.1768], [0.05, 0, 0.0354], [0.15, 0, 0.1061]]) {
      const pl = (await grundplatteBauen(kern, { nx: 1, ny: 1 }, { ...z, sockelversatz: s, kachelFase: 0 })).handle;
      const h = (await kern.anfrage('einbacken', { handle: behaelter!, matrix: verschiebung([0, 0, dz]) })).handle; await passung(h, pl, d);
    }
    for (const [dz, d] of [[20.65, 0], [20.9, 0.1768]]) {
      const h = (await kern.anfrage('einbacken', { handle: behaelter!, matrix: verschiebung([0, 0, dz]) })).handle; await passung(behaelter!, h, d);
    }
  });
  await test('Große Referenzkörper ohne Leiste/Mulde, mit allen Magneten', async () => {
    for (const [nx, ny, fx, fy, m, soll] of [[3, 2, 3, 2, z, 92870.4], [5, 4, 10, 4, b, 417973.1]] as const)
      await volumen((await behaelterBauen(kern, plan(nx, ny, m, { hoehe: 42, faecherX: fx, faecherY: fy, magnete: 'alle' }))).handle, soll);
  });
  await test('Ausstattung, Eckmagnete, Vollblock, ohne Lippe und Plattenboden', async () => {
    const koerper = [
      await behaelterBauen(kern, plan(2, 1, z, { hoehe: 42, faecherX: 2, mulde: true, leiste: true, magnete: 'ecken' })),
      await behaelterBauen(kern, plan(1, 1, b, { lippe: false, mulde: true, leiste: true })),
      await behaelterBauen(kern, plan(1, 1, z, { hoehe: 7, faecherX: 0, faecherY: 0, lippe: false })),
      await grundplatteBauen(kern, { nx: 2, ny: 1, art: 'boden', magnete: true }, z),
    ];
    for (const h of koerper) {
      const i = await kern.anfrage('info', { handle: h.handle }); assert.ok(i.gueltig); assert.equal(i.koerper, 1); assert.ok(i.volumen > 0);
    }
    await assert.rejects(grundplatteBauen(kern, { nx: 1, ny: 1, magnete: true }, z));
  });
  await test('Abbruch vor erstem Kernaufruf', async () => {
    const c = new AbortController(); c.abort(); await assert.rejects(behaelterBauen(kern, plan(), { signal: c.signal }));
  });
  // Prüfung: abbrechen, während das Plugin baut – danach baut nichts mehr (nur das Freigeben der Zwischenstände),
  // die Zelle bleibt heil
  await test('Abbruch mitten im Bau', async () => {
    const c = new AbortController();
    let rufe = 0;
    const danach: Art[] = [];
    const zaehlend: KernV2 = { anfrage: ((art: Art, d: unknown, o?: { signal?: AbortSignal }) => {
      if (c.signal.aborted) danach.push(art);
      else if (++rufe === 3) c.abort();
      return kern.anfrage(art, d as never, o);
    }) as KernV2['anfrage'] };
    const sitzung = probeWb.sitzung();
    try {
      const roh = { was: 'behaelter', p: plan(3, 2, z, { hoehe: 42, faecherX: 3, faecherY: 2, magnete: 'alle', leiste: true, mulde: true }) };
      await assert.rejects(PROBE.bauen(zaehlend, { roh, vorschau: 'voll' } satisfies ZellPlan, { signal: c.signal, cache: sitzung, belegen: () => {} } satisfies BauOptionen), (e: Error) => e.name === 'AbortError' || /abgebrochen/i.test(e.message));
    } finally { sitzung.abgeben(); }
    assert.equal(rufe, 3);
    assert.deepEqual(danach.filter((a) => a !== 'freigeben'), [], 'nach dem Abbrechen baut nichts mehr');
    assert.ok(danach.includes('freigeben'), 'die Zwischenstände werden freigegeben');
    await volumen((await behaelterBauen(kern, plan(1, 1, z))).handle, 14606.173);
  });

  const wb = new Werkzeugbau(kern, { lebend: () => [] });
  const signal = new AbortController().signal;
  async function mitSitzung<T>(f: (o: { signal: AbortSignal; cache: ReturnType<Werkzeugbau['sitzung']>; belegen: (h: Handle) => void }) => Promise<T>) {
    const sitzung = wb.sitzung();
    try { return await f({ signal, cache: sitzung, belegen: () => {} }); } finally { sitzung.abgeben(); }
  }
  await test('Bau über die Erzeuger: ein Teil in Drucklage, Kacheln je Körper, Umriss = analytische Hülle, Cache', async () => {
    await mitSitzung(async (o) => {
      // druckfreundlich = Referenz „generisch k 0,45“: 14 532,651, Höhe 21 + 4,4 − 0,45
      const p = bPlan({ nx: 1, ny: 1, hoehe: 3, mulde: false }).plan;
      const r = await behaelterTeile(kern, p, o);
      assert.equal(r.teile.length, 1);
      const t = r.teile[0];
      assert.deepEqual([t.rolle, t.druckOben, t.druckbar], ['behaelter', [0, 0, 1], true]);
      const i = await volumen(t.handle, 14532.651);
      nahe(anwenden(t.anordnung, i.min)[2], 0, 1e-9); nahe(anwenden(t.anordnung, i.max)[2], 24.95, 1e-6);
      // „fest“ mit den Maßen aus zaribo-cht0.5 (migriertes 0.8-Teil): Referenz 14 606,173
      await volumen((await behaelterTeile(kern, bPlan({ nx: 1, ny: 1, hoehe: 3, mulde: false, ...ZARIBO_FEST }).plan, o)).teile[0].handle, 14606.173);
      // gleicher Plan → gleiches Handle aus dem Cache (kein Kernaufruf)
      assert.equal((await behaelterTeile(kern, bPlan({ nx: 1, ny: 1, hoehe: 3, mulde: false }).plan, o)).teile[0].handle, t.handle);
      const u = (await behaelterUmriss(kern, p, o)).teile[0];
      await volumen(u.handle, umrissVolumen(p.umriss));
      // Platte 6 × 1, Kacheln bis 5 × 4: zwei gleiche Kacheln 3 × 1 → ein Körper aus dem Cache, Hülle −126 … 126
      const pl = pPlan({ nx: 6, ny: 1, anpassung: 'spec' }).plan;
      const k = await platteTeile(kern, pl, o);
      assert.deepEqual(k.teile.map(x => x.rolle), ['kachel-1', 'kachel-2']);
      assert.equal(k.teile[0].handle, k.teile[1].handle);
      await volumen(k.teile[0].handle, plattenVolumen(3, 1));
      const ki = await info(k.teile[1].handle);
      nahe(anwenden(k.teile[0].anordnung, ki.min)[0], -126, 1e-6); nahe(anwenden(k.teile[1].anordnung, ki.max)[0], 126, 1e-6);
      const ku = await platteUmriss(kern, pl, o);
      for (const [j, x] of ku.teile.entries()) await volumen(x.handle, umrissVolumen(pl.kacheln[j].umriss));
      // Boden (spec 3,2): Platte + Bodenplatte unter den Zellen (analytisch)
      const bo = pPlan({ nx: 1, ny: 1, art: 'boden', anpassung: 'spec' }).plan;
      await volumen((await platteTeile(kern, bo, o)).teile[0].handle, plattenVolumen(1, 1) + (42 * 42 - (4 - Math.PI) * 16) * 3.2);
    });
  });
  await test(`Laufzeit 3×2×6u, 3 × 2 Fächer, 24 Magnete: ≤ ${kernArt === 'nativ' ? '1,2' : '2'} s`, async () => {
    const m = z;
    await behaelterBauen(kern, behaelterPlan({ nx: 1, ny: 1, hoehe: 21, mulde: false }, m)); // warm
    const zeiten: number[] = [];
    for (const extras of [{ mulde: false, leiste: false }, { mulde: true, leiste: true }]) {
      const p = behaelterPlan({ nx: 3, ny: 2, hoehe: 42, faecherX: 3, faecherY: 2, magnete: 'alle', ...extras }, m);
      // wirksame Dauer (Rechenzeit, Warten zählt nicht) gegen eine Grenze, die mit der Last des Rechners wächst
      const stopp = wirksameStoppuhr(); const r = await behaelterBauen(kern, p); zeiten.push(stopp());
      assert.ok((await info(r.handle)).gueltig);
    }
    const grenze = dauerGrenze(kernArt === 'nativ' ? 1200 : 2000);
    console.log(`  ohne Leiste/Mulde ${zeiten[0].toFixed(0)} ms, mit Leiste + Mulde ${zeiten[1].toFixed(0)} ms (Grenze ${grenze.toFixed(0)} ms)`);
    assert.ok(zeiten[0] <= grenze, `${zeiten[0].toFixed(0)} ms > ${grenze.toFixed(0)} ms`);
  });

  await wb.leeren(); // vor dem Aufräumen der Szene (aufraeumen {lebend: []} gäbe sonst Cache-Handles frei)

  // ── 3. Erzeuger-Ablauf ────────────────────────────────────────────────────────────────────────────────────
  kernSetzen(kern);
  const gesehen = new Set<Handle>(); // Szene ∪ bisherige Stände (Undo/Redo)
  effect(() => { for (const h of handlesVon(zustand.value.szene)) gesehen.add(h); });
  eigentumEinrichten(() => gesehen);
  katalogAnmelden();
  grundwerkzeugeAnmelden();
  erzeugerBearbeitenAnmelden();
  erzeugerMethodenAnmelden();
  // Das Plugin bringt Katalog, Taste und Skript-Hilfe mit; die Befehle heißen wie die eingebauten (ALT_ARTEN.befehl)
  assert.deepEqual([befehl(BEHAELTER_BEFEHL)?.name, befehl(BEHAELTER_BEFEHL)?.symbol, befehl(BEHAELTER_BEFEHL)?.gruppe], ['Gridfinity-Behälter', '▦', 'erzeuger']);
  assert.deepEqual([befehl(PLATTE_BEFEHL)?.name, befehl(PLATTE_BEFEHL)?.symbol], ['Gridfinity-Grundplatte', '▩']);
  assert.equal(nachschlagen(standardBelegung(), 'Umschalt+g', false), BEHAELTER_BEFEHL);
  assert.deepEqual(befehl(BEHAELTER_BEFEHL)?.skript?.beispiele, BEHAELTER_SKRIPT.beispiele);
  assert.deepEqual(befehl(PLATTE_BEFEHL)?.skript?.beispiele, PLATTE_SKRIPT.beispiele);
  const grundeinstellung = () => {
    einstellen('befehlsVorgaben', {});
  };
  // Behälter mit den Maßen eines migrierten 0.8-Teils (zaribo-cht0.5, „fest“ als zuletzt benutzt) – die Referenzwerte
  // gelten
  const alt08 = () => einstellen('befehlsVorgaben', { [BEHAELTER_BEFEHL]: { ...ZARIBO_FEST } });
  grundeinstellung();
  const schlaf = (ms = 0) => new Promise(r => setTimeout(r, ms));
  async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 60000): Promise<T> {
    const ende = Date.now() + ms;
    for (;;) {
      const v = f(); if (v) return v;
      if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? '–'})`);
      await schlaf(2);
    }
  }
  async function ruhe() { await schlaf(50); await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, 'Ruhe'); await schlaf(10); }
  type K = Extract<SzObjekt, { art: 'koerper' }>;
  const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is K => o.art === 'koerper');
  const objekt = (id: string) => zustand.value.szene.objekte.get(id) as K;
  const neueSzene = async () => { laden(leererZustand()); await ruhe(); gesehen.clear(); await kern.anfrage('aufraeumen', { lebend: [] }); grundeinstellung(); };
  const tippen = (...werte: number[]): Antwort => ({ art: 'werte', werte });
  const wahl = (gruppe: string, wert: string): Antwort => ({ art: 'wahl', gruppe, wert });
  const fertig: Antwort = { art: 'fertig' };
  // Umriss-Frage: Gruppe „Vorschau“ (V) und Info „nur Umriss“ stehen immer gemeinsam in der Frage
  const hatV = (f: Anforderung | null) => {
    const v = !!f?.gruppen?.some(x => x.id === 'vorschau');
    assert.equal(infoZeilen(f?.info).some(i => /nur Umriss/.test(i.wert)), v, 'Info „nur Umriss“ ⇔ V-Gruppe');
    return v;
  };
  // Eine Antwort geben und auf die nächste Frage (oder das Ende) warten
  async function geben(a: Antwort): Promise<Anforderung | null> {
    const f = await warteAuf(() => anforderung.value, 'Anforderung');
    assert.ok(antworten(a), `Antwort ${JSON.stringify(a)} abgelehnt`);
    return warteAuf(() => (anforderung.value !== f && anforderung.value) || (!aktiv.value && 'ende'), 'nächster Schritt').then(x => (x === 'ende' ? null : x as Anforderung));
  }
  // Vorschau abwarten: kein Ruf in der Zelle und keine Kern-Anfrage offen, fünf Prüfungen lang (der Bau startet schon
  // mit der Frage; zwischen den Nachrichten an die Zelle ist auch kurz nichts im Kern offen)
  async function vorschauVolumen(): Promise<number> {
    let ruhig = 0;
    await warteAuf(() => ((ruhig = gridfinity.leitung.offen === 0 && offeneAnfragen() === 0 ? ruhig + 1 : 0) >= 5), 'Vorschau');
    const h = await warteAuf(() => vorschauKoerper.value ?? vorschauListe.value[0]?.handle, 'Vorschau-Handle');
    return (await info(h)).volumen;
  }
  const welt = async (o: K) => {
    const i = await info(o.handle);
    return { min: anwenden(o.platzierung, i.min), max: anwenden(o.platzierung, i.max), volumen: i.volumen };
  };
  // Vergleichskörper direkt gebaut: alle Handles als „gesehen“ schützen (das Aufräumen nach einem Schritt gäbe sie sonst
  // mitten im Bau frei)
  const referenzVolumen = async (p: Parameters<typeof behaelterBauen>[1]) => (await info((await behaelterBauen(kern, p, { belegen: h => gesehen.add(h) })).handle)).volumen;
  const kx = (): FernKontext => ({ methode: 'erzeuger.setzen', signal: new AbortController().signal, client: { id: 7, name: 'test', cwd: null }, zeitlimitMs: 0 });
  const setzen = (id: string, parameter: Record<string, unknown>) => ausfuehren('erzeuger.setzen', { id, parameter }, kx()) as Promise<{ geaendert: string[]; info: { name?: string; wert: string }[] }>;

  let behaelterId = '';
  await test(`[${kernArt}] neu (nativ-Budget): Körper als Vorschau ohne V, Enter = EIN Schritt, Erzeuger v2, Drucklage mittig`, async () => {
    await neueSzene(); alt08(); vorschauKernSetzen('nativ');
    const lauf = starten(BEHAELTER_BEFEHL);
    await geben(tippen(1, 1, 3));
    const f = await geben(wahl('mulde', 'false'));
    nahe(await vorschauVolumen(), 14606.173);
    assert.ok(!hatV(f), 'im Budget keine V-Gruppe');
    await geben(fertig);
    const r = await lauf;
    assert.equal(r.status, 'fertig'); assert.deepEqual(r.schritte, ['Gridfinity-Behälter']);
    const [o] = koerperListe();
    behaelterId = o.id;
    assert.equal(koerperListe().length, 1);
    assert.equal(o.name, 'Gridfinity 1×1×3 1');
    assert.equal(o.erzeuger?.art, BEHAELTER_ART); assert.equal(o.erzeuger?.version, 2);
    assert.deepEqual(o.erzeuger?.parameter, bw({ nx: 1, ny: 1, hoehe: 3, mulde: false, ...ZARIBO_FEST }));
    assert.ok(!Object.hasOwn(o.erzeuger ?? {}, 'profil'), 'ohne Profil-Schnappschuss (druckerfrei)');
    assert.deepEqual(o.druckOben, [0, 0, 1]); assert.equal(o.druckbar, true);
    const w = await welt(o);
    nahe(w.volumen, 14606.173);
    for (let a = 0; a < 3; a++) { nahe(w.min[a], [-20.75, -20.75, 0][a], 1e-6); nahe(w.max[a], [20.75, 20.75, 24.9][a], 1e-6); }
    assert.equal(einstellungen.value.befehlsVorgaben[BEHAELTER_BEFEHL]?.nx, 1, 'zuletzt benutzt');
    // über dem Budget (4 × 4 = 16 Zellen) auch nativ nur Umriss + V
    const l2 = starten(BEHAELTER_BEFEHL);
    const g2 = await geben(tippen(4, 4, 3));
    assert.ok(hatV(g2), 'über dem Budget: V');
    nahe(await vorschauVolumen(), profilVolumen(42 * 4 - 0.5, 42 * 4 - 0.5, 3.75, 24.9));
    abbrechen(); assert.equal((await l2).status, 'abgebrochen');
    await ruhe();
  });

  await test(`[${kernArt}] WASM-Vorschau: nur Umriss, V baut den Körper, Enter auf einem Umriss baut voll (nie Umriss in der Szene)`, async () => {
    await neueSzene(); alt08(); vorschauKernSetzen('wasm');
    const lauf = starten(BEHAELTER_BEFEHL);
    // Vorgabe 2 × 1 × 3 u; „2 1 3“ wäre unverändert = Enter (Gleichheitsregel) – darum zuerst die Mulde
    let f = await geben(wahl('mulde', 'false'));
    assert.ok(hatV(f));
    const umriss = profilVolumen(83.5, 41.5, 3.75, 24.9);
    nahe(await vorschauVolumen(), umriss);
    f = await geben(wahl('vorschau', 'rechnen'));
    assert.ok(!hatV(f), 'nach V: Körper, keine V-Gruppe');
    nahe(await vorschauVolumen(), 27510.658);
    f = await geben(tippen(3, 1, 3));
    assert.ok(hatV(f));
    nahe(await vorschauVolumen(), profilVolumen(125.5, 41.5, 3.75, 24.9));
    assert.equal(await geben(fertig), null);
    const r = await lauf;
    assert.deepEqual(r.schritte, ['Gridfinity-Behälter']);
    const [o] = koerperListe();
    assert.equal(koerperListe().length, 1);
    nahe((await welt(o)).volumen, 40415.143);
    nahe((await welt(o)).min[0], -62.75, 1e-6);
    behaelterId = o.id;
    await ruhe();
  });

  await test(`[${kernArt}] Bearbeiten über Umschalt+E (WASM): Hülle mit V, EIN Schritt „geändert“, Id/Platzierung bleiben, Höhe 3 → 6 = Neubau, Undo`, async () => {
    // ein Auswahl-Klick beendet das Nachjustieren (Regler-Redo) – sonst ersetzte das Bearbeiten den Erzeugen-Schritt
    uebernehmen('Auswahl', { szene: zustand.value.szene, auswahl: { objekte: [behaelterId], teile: [] } }, true);
    const vorher = objekt(behaelterId);
    const lauf = starten('erzeuger.bearbeiten', { parameter: { id: behaelterId } });
    let f = await warteAuf(() => anforderung.value, 'Bearbeiten-Frage');
    assert.ok(hatV(f), 'auch Umschalt+E läuft durch die Vorschau-Hülle');
    f = (await geben(tippen(3, 1, 6)))!;
    assert.ok(hatV(f));
    assert.equal(await geben(fertig), null);
    const r = await lauf;
    assert.deepEqual(r.schritte, ['Gridfinity-Behälter geändert']);
    const o = objekt(behaelterId);
    assert.deepEqual(o.platzierung, vorher.platzierung);
    assert.equal(o.erzeuger?.parameter.hoehe, 6);
    nahe((await info(o.handle)).volumen, await referenzVolumen(behaelterPlan({ nx: 3, ny: 1, hoehe: 42, mulde: false }, z)), 1e-6);
    nahe((await welt(o)).min[0], -62.75, 1e-6);
    assert.equal(schrittName.value.zurueck, 'Gridfinity-Behälter geändert');
    rueckgaengig();
    assert.equal(objekt(behaelterId).handle, vorher.handle);
    nahe((await info(objekt(behaelterId).handle)).volumen, 40415.143);
    await ruhe();
  });

  await test(`[${kernArt}] Fern erzeuger.setzen: ohne Dialog, ein Bau, Info zurück`, async () => {
    vorschauKernSetzen('wasm');
    const r = await setzen(behaelterId, { faecherX: 2 });
    assert.deepEqual(r.geaendert, [behaelterId]);
    assert.ok(r.info.some(i => i.name === 'Fächer' && /^2 × 1/.test(i.wert)), JSON.stringify(r.info));
    nahe((await info(objekt(behaelterId).handle)).volumen, await referenzVolumen(behaelterPlan({ nx: 3, ny: 1, hoehe: 21, mulde: false, faecherX: 2 }, z)), 1e-6);
    await ruhe();
  });

  await test(`[${kernArt}] Grundplatte 6 × 1 (spec): zwei Kacheln als Satz in einer Gruppe; Umschalt+E an Kachel 2 → beide mit Boden`, async () => {
    await neueSzene(); vorschauKernSetzen('nativ');
    const lauf = starten(PLATTE_BEFEHL);
    await geben(wahl('anpassung', 'spec'));
    await geben(tippen(6, 1));
    await geben(fertig);
    assert.deepEqual((await lauf).schritte, ['Gridfinity-Grundplatte']);
    const ks = koerperListe();
    assert.equal(ks.length, 2);
    assert.deepEqual(ks.map(o => o.erzeuger?.satz?.rolle).sort(), ['kachel-1', 'kachel-2']);
    assert.ok(ks[0].gruppe && ks[0].gruppe === ks[1].gruppe);
    for (const o of ks) nahe((await welt(o)).volumen, plattenVolumen(3, 1));
    const zwei = ks.find(o => o.erzeuger?.satz?.rolle === 'kachel-2')!;
    uebernehmen('Auswahl', { szene: zustand.value.szene, auswahl: { objekte: [zwei.id], teile: [] } }, true);
    const l2 = starten('erzeuger.bearbeiten', { parameter: { id: zwei.id } });
    await geben(wahl('art', 'boden'));
    await geben(fertig);
    assert.deepEqual((await l2).schritte, ['Gridfinity-Grundplatte geändert']);
    assert.equal(koerperListe().length, 2);
    for (const o of koerperListe()) {
      const w = await welt(o);
      nahe(w.volumen, plattenVolumen(3, 1) + (126 * 42 - (4 - Math.PI) * 16) * 3.2);
      nahe(w.max[2], 8.2, 1e-6);
    }
    await ruhe();
  });

  await test(`[${kernArt}] Esc ohne Reste: Vorschauen (Umriss und Körper), dann Esc – Handle-Zahl vorher = nachher`, async () => {
    await neueSzene();
    const vorher = (await kern.anfrage('status', {})).handles;
    for (const modus of ['wasm', 'nativ'] as const) {
      vorschauKernSetzen(modus);
      const lauf = starten(BEHAELTER_BEFEHL);
      await geben(tippen(1, 1, 2));
      await geben(tippen(1, 1, 4));
      if (modus === 'wasm') await geben(wahl('vorschau', 'rechnen'));
      await schlaf(200);
      abbrechen();
      assert.equal((await lauf).status, 'abgebrochen');
      await ruhe();
    }
    assert.equal((await kern.anfrage('status', {})).handles, vorher, 'nach Esc wie vorher');
    assert.equal(koerperListe().length, 0);
  });

  for (const [id, skript] of [[BEHAELTER_BEFEHL, BEHAELTER_SKRIPT], [PLATTE_BEFEHL, PLATTE_SKRIPT]] as const) {
    await test(`[${kernArt}] Skript-Beispiele ${id} wie per Fern (WASM-Vorschau): Volumen und Hülle wie erwartet`, async () => {
      vorschauKernSetzen('wasm');
      for (const bsp of skript.beispiele) {
        await neueSzene();
        const lauf = starten(id, { quelle: 'fern' });
        for (const a of bsp.antworten) {
          const f = await warteAuf(() => anforderung.value, `Anforderung für ${String(a)}`);
          const x = antwortAuslegen(a, f);
          assert.ok(x.ok, `${String(a)}: ${!x.ok && x.grund}`);
          antworten(x.antwort);
          await warteAuf(() => anforderung.value !== f || !aktiv.value, 'nächster Schritt');
        }
        assert.equal((await lauf).status, 'fertig', bsp.ergebnis);
        const neu = koerperListe();
        assert.equal(neu.length, bsp.erwartet!.neu);
        let v = 0;
        const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
        for (const o of neu) {
          const w = await welt(o); v += w.volumen;
          for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], w.min[k]); max[k] = Math.max(max[k], w.max[k]); }
        }
        nahe(v, bsp.erwartet!.volumen!, 0.001, 1e-6);
        for (let k = 0; k < 3; k++) { nahe(min[k], bsp.erwartet!.min![k], 1e-3, 0); nahe(max[k], bsp.erwartet!.max![k], 1e-3, 0); }
        assert.equal(einstellungen.value.befehlsVorgaben[id], undefined, 'per Fern nicht gemerkt');
      }
      await ruhe();
    });
  }
  vorschauKernSetzen(null);
  assert.equal(BEH.art, BEHAELTER_ART); assert.equal(PLA.mehrteilVorschau, true);
  assert.deepEqual(BEH.plugin, { id: 'gridfinity', name: 'Gridfinity', version: '2.0.0' });
}
console.log(`${n} Gridfinity-Tests bestanden`);
process.exit(0);
