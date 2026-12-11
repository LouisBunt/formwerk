// Cosplay: unabhängige Sollwerte, Haltung, Teilung und Kernbau über die echte Zelle.
// Die reinen Tests (bis --rein) prüfen die Rechenfunktionen analytisch gegen anthropometrie.md (Recherche §1–§6).
// node scripts/cosplay-test.ts [--rein] [--kern=nativ]
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';
import { kernSetzen, laden, offeneAnfragen, rueckgaengig, uebernehmen, zustand } from '../src/app/zustand.ts';
import { katalogAnmelden } from '../src/befehle/katalog.ts';
import { abbrechen, aktiv, anforderung, antworten, meldung, starten } from '../src/befehle/rahmen.ts';
import { befehl } from '../src/befehle/register.ts';
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from '../src/erzeuger/ablauf.ts';
import { vorschauKernSetzen } from '../src/erzeuger/stufen.ts';
import { antwortAuslegen } from '../src/fern/antwort.ts';
import type { SkriptAntwort } from '../src/fern/protokoll.ts';
import { handlesVon, leererZustand, type SzObjekt } from '../src/szene/szene.ts';
import { grundwerkzeugeAnmelden } from '../src/werkzeuge/grundwerkzeuge.ts';
import { eigentumEinrichten } from '../src/werkzeuge/werkzeugbau.ts';
import { einstellen } from '../src/zustand/einstellungen.ts';
import { zeitGrenze } from './zeitbudget.ts';
import { erzeugerDef } from '../src/erzeuger/registry.ts';
import { zellenArt, zellenBefehlFuer, type ZellPlan } from '../src/plugins/bruecke.ts';
import type { KernV2, Vec3 } from '../src/kern2/protokoll.ts';
import { Werkzeugbau } from '../src/werkzeuge/werkzeugbau.ts';
import { zellenPluginLaden } from './zellen-plugin.ts';

type Werte = Record<string, number | string | boolean>;
interface Schnitt { hoehe: number; radius: number; umfang: number; breite: number; tiefe: number; profil?: number[][]; versatzY?: number; versatzX?: number }
interface Lager { mitte: Vec3; achse: Vec3; steil?: boolean }
interface Plan {
  teile: { rolle: string; name: string; form?: string; radius?: number; z0: number; z1: number; winkel: number; groesse: number[]; lager: Lager[] }[];
  gelenke: Record<string, Vec3>; querschnitte: Record<string, Schnitt[]>;
  laengen: Record<string, number>; masse: Record<string, number>; abstand?: number;
  gelenk: { schulterX: number; schulterZ: number; huefteX: number; huefteZ: number }; huefte: number;
  zone: { schnitte: Schnitt[]; z0: number; z1: number; winkel: number; start: number; decke?: boolean };
}
type Rechnung = { ok: true; plan: Plan; hinweise?: string[] } | { ok: false; fehler: string; feld: string };
const C = await import('../plugins/cosplay/plugin.js' as string) as {
  default(fw: unknown): void;
  MASS_VORGABEN: Werte; FIGUR_VORGABEN: Werte; SCHALE_VORGABEN: Werte; RUESTUNG_VORGABEN: Werte;
  ovalBei(s: Schnitt[], z: number): { breite: number; tiefe: number };
  mal(a: number[], b: number[]): number[]; verschiebung(v: number[]): number[];
  loftSchnitte(s: Schnitt[], o?: Record<string, unknown>): Sek[];
  loftVerfuegbar(k: unknown, o?: Record<string, unknown>): boolean;
  segmentBauen(k: unknown, s: Schnitt[], o?: Record<string, unknown>): Promise<number>;
  segmentWelt(k: unknown, s: Schnitt[], lage: number[], o?: Record<string, unknown>): Promise<number>;
  MASS_FELDER: Record<string, [number, number, number, string]>;
  POSEN: string[]; POSE_VORGABEN: Record<string, Werte>;
  poseNormalisieren(p: Werte): Werte | undefined;
  POSE_FELDER: Record<string, [number, number, number, string]>;
  ZUSATZ_RELATIV: Record<string, [number, number]>; LAENGE_RELATIV: Record<string, [number, number]>;
  GELENK_ROM: Record<string, [number, number]>;
  SCHALEN_ABSTAND: Record<string, [number, number]>;
  KOERPERBAU: string[];
  ZONEN: [string, string][];
  umfangRadius(u: number): number; umfangOval(u: number, v: number): { breite: number; tiefe: number };
  umfangEllipse(breite: number, tiefe: number): number;
  segmentAnteile(bau?: string): Record<string, number>;
  querschnittVerhaeltnis(bau?: string): Record<string, number>;
  umfaengeSchaetzen(p: Werte): Record<string, number>;
  zonenAbstand(zone: string): number; romHinweise(p: Werte): string[];
  figurPlanen(p: Werte): Rechnung; schalePlanen(p: Werte): Rechnung;
  punktDrehen(m: number[], p: number[]): Vec3; drehX(w: number): number[]; drehY(w: number): number[];
  radiusBei(schnitte: { hoehe: number; radius: number }[], z: number): number;
  sektorBox(start: number, winkel: number, rAussen: number, rInnen?: number): [number, number];
  bauraumPruefen(teile: { groesse: number[] }[], bauraum: number): void;
  teilenPlanen(zone: unknown, p: Werte): { z0: number; z1: number; groesse: number[]; lager: Lager[] }[];
};
let n = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) {
  try { await f(); console.log(`✓ ${name}`); n++; } catch (e) { console.error(`✗ ${name}`); throw e; }
}
const nahe = (a: number, b: number, tol = 1e-7) => assert.ok(Math.abs(a - b) <= tol, `${a} statt ${b}`);
function plan(art: 'figur' | 'schale', p: Werte = {}) {
  const r = art === 'figur' ? C.figurPlanen(p) : C.schalePlanen(p);
  if (!r.ok) assert.fail(`${r.fehler} @${r.feld}`);
  return r.plan;
}
function absage(art: 'figur' | 'schale', p: Werte, feld: string) {
  const r = art === 'figur' ? C.figurPlanen(p) : C.schalePlanen(p);
  assert.ok(!r.ok, `Absage erwartet für ${JSON.stringify(p)}`); assert.equal(r.feld, feld);
  return r.fehler;
}
// UNTERARM: Unterarmlänge der Vorgabe-Armlänge 580 mm: Anteil Unterarm/(Oberarm+Unterarm), neutral = Mittel M/W (0,153|0,148 und 0,191).
const UNTERARM = 580 * ((0.153 + 0.148) / 2) / (0.191 + (0.153 + 0.148) / 2);
// Gliedlängen zur Körpergröße: Armlänge (Schulter–Handgelenk) ≈ 0,33 H (Fund 3: die Prüfung verlangt 0,25–0,50 H).
const arm = (H: number) => Math.round(H * 0.33);
await test('Umfang → Radius; elliptischer Umfang unabhängig integriert', () => {
  nahe(C.umfangRadius(200 * Math.PI), 100);
  const kreis = C.umfangOval(200 * Math.PI, 1);
  nahe(kreis.breite, 200); nahe(kreis.tiefe, 200);
  for (const v of [0.8, 1, 1.1, 1.15, 1.4]) {
    const e = C.umfangOval(1000, v); nahe(e.breite / e.tiefe, v);
    let u = 0; const schritte = 10000;
    for (let i = 0; i < schritte; i++) {
      const t = (i + 0.5) * Math.PI * 2 / schritte;
      u += Math.hypot(e.breite / 2 * Math.sin(t), e.tiefe / 2 * Math.cos(t)) * Math.PI * 2 / schritte;
    }
    nahe(u, 1000, 0.0001);
  }
});
await test('Ramanujan: Hin- und Rückrechnung, Beispiel der Recherche (U=1000, k=1,4 → a=184,4, b=131,7)', () => {
  for (const U of [150, 570, 1000, 1800]) for (const k of [0.77, 1, 1.1, 1.15, 1.148, 1.415, 1.527, 2]) {
    const e = C.umfangOval(U, k);
    nahe(C.umfangEllipse(e.breite, e.tiefe), U, U * 1e-12); nahe(e.breite / e.tiefe, k, 1e-12);
  }
  const e = C.umfangOval(1000, 1.4);
  nahe(e.breite / 2, 184.4, 0.05); nahe(e.tiefe / 2, 131.7, 0.05);
  // Skalierung: doppelter Umfang → doppelte Achsen (Homogenität)
  nahe(C.umfangOval(2000, 1.4).breite, 2 * e.breite, 1e-9);
  // Kreis-Grenzfall und Ellipse gegen den Kreis gleichen Umfangs: Ellipse ist schmaler in der Tiefe.
  assert.ok(C.umfangOval(1000, 1.4).tiefe < 1000 / Math.PI);
});
await test('Längen ergeben Größe und Armlänge; beide Arten teilen Maße und Querschnitte', () => {
  for (const H of [1000, 1750, 2200]) {
    const p = plan('figur', { koerpergroesse: H, beinlaenge: H * 0.45, armlaenge: arm(H) });
    nahe(p.laengen.kopf, H * 0.130); // Drillis: Scheitel–Kinn 0,130 H (Recherche §1)
    nahe(p.laengen.kopf + p.laengen.hals + p.laengen.rumpf + H * 0.45, H);
    nahe(p.laengen.oberarm + p.laengen.unterarm, arm(H));
    assert.deepEqual(p.querschnitte, plan('schale', { koerpergroesse: H, beinlaenge: H * 0.45, armlaenge: arm(H) }).querschnitte);
    for (const qs of Object.values(p.querschnitte)) for (const q of qs) {
      nahe(q.radius, q.umfang / (2 * Math.PI)); assert.ok(q.breite >= 0 && q.tiefe >= 0);
    }
  }
  const p = plan('figur', { handlaenge: 190, fusslaenge: 280, unterarmumfang: 300 });
  assert.equal(p.masse.handlaenge, 190); assert.equal(p.masse.fusslaenge, 280);
  nahe(p.querschnitte.unterarm[0].radius, 300 * 0.85 / (2 * Math.PI)); // Unterarm beginnt mit 0,85 × Umfang (Fund 6)
  nahe(Math.max(...p.querschnitte.unterarm.map(q => q.radius)), 300 / (2 * Math.PI));
  assert.equal(p.teile.length, 29); assert.equal(new Set(p.teile.map(t => t.rolle)).size, 29);
});
await test('Pose: Achsen und A-Pose; Ellbogen und Knie drehen im lokalen System', () => {
  const x = C.punktDrehen(C.drehX(90), [0, 0, 100]);
  nahe(x[0], 0); nahe(x[1], -100); nahe(x[2], 0);
  const y = C.punktDrehen(C.drehY(90), [0, 0, 100]);
  nahe(y[0], 100); nahe(y[1], 0); nahe(y[2], 0);
  const a = plan('figur'), l = a.laengen, s = a.gelenke['schulter-links'], e = a.gelenke['ellbogen-links'];
  nahe(e[0] - s[0], l.oberarm * Math.sin(20 * Math.PI / 180));
  nahe(e[2] - s[2], -l.oberarm * Math.cos(20 * Math.PI / 180));
  nahe(a.gelenke['handgelenk-links'][0], -a.gelenke['handgelenk-rechts'][0]);
  const p = plan('figur', { schulterLinks: 0, ellbogenLinks: 90, knieLinks: 90 });
  nahe(p.gelenke['handgelenk-links'][1], -l.unterarm);
  nahe(p.gelenke['handgelenk-links'][2], p.gelenke['ellbogen-links'][2]);
  nahe(p.gelenke['knoechel-links'][1], l.unterschenkel);
  nahe(p.gelenke['knoechel-links'][2], p.gelenke['knie-links'][2]);
});
// Unabhängige Sollwinkel in Reihenfolge der bisherigen Gelenkfelder.
const POSE_SOLL: Record<string, number[]> = {
  'a-pose': [20, 20, 0, 0, 0, 0, 0, 0, 0, 0],
  't-pose': [90, 90, 0, 0, 0, 0, 0, 0, 0, 0],
  'arme-hoch': [180, 180, 0, 0, 0, 0, 0, 0, 0, 0],
  hocke: [20, 20, 0, 0, 0, 0, 90, 90, 120, 120],
  gehen: [20, 20, 20, 20, 0, 0, 30, -20, 15, 30],
};
await test('Posen: alle Winkel, Grenzen, Wahlwechsel und zweimaliges Angleichen', () => {
  assert.deepEqual(C.POSEN, ['a-pose', 't-pose', 'arme-hoch', 'hocke', 'gehen', 'eigene']);
  for (const [pose, soll] of Object.entries(POSE_SOLL)) {
    const roh = { ...C.FIGUR_VORGABEN, pose, poseAngewandt: 'eigene' };
    const p: Werte = { ...roh, ...C.poseNormalisieren(roh) };
    assert.deepEqual(Object.keys(C.POSE_FELDER).map(k => p[k]), soll);
    assert.equal(p.poseAngewandt, pose);
    assert.equal(C.poseNormalisieren(p), undefined);
    const vonHand = { ...p, schulterLinks: 35 };
    assert.deepEqual(C.poseNormalisieren(vonHand), { pose: 'eigene', poseAngewandt: 'eigene' });
    for (const [k, [, min, max]] of Object.entries(C.POSE_FELDER)) assert.ok((p[k] as number) >= min && (p[k] as number) <= max, `${pose}: ${k}`);
    const eigene = { ...p, pose: 'eigene' };
    const frei: Werte = { ...eigene, ...C.poseNormalisieren(eigene) };
    assert.deepEqual(Object.keys(C.POSE_FELDER).map(k => frei[k]), soll);
    assert.equal(C.poseNormalisieren(frei), undefined);
    const winkel = Object.fromEntries(Object.keys(C.POSE_FELDER).map((k, i) => [k, soll[i]]));
    assert.deepEqual(plan('figur', { pose, poseAngewandt: 'eigene' }), plan('figur', { pose: 'eigene', ...winkel }));
    assert.deepEqual(plan('schale', { pose, poseAngewandt: 'eigene', teilen: false }), plan('schale', { pose: 'eigene', ...winkel, teilen: false }));
  }
});
await test('Posen: alte Werte ohne Pose und vom Rahmen ergänzte Vorgaben erhalten die Haltung', () => {
  const alt = { schulterLinks: 35, ellbogenRechts: 80, knieLinks: 45, huefteVorRechts: 20 };
  const vorher = plan('figur', { ...alt, pose: 'eigene' });
  assert.deepEqual(plan('figur', alt), vorher);
  const ergaenzt = { ...C.FIGUR_VORGABEN, ...alt };
  assert.deepEqual(C.poseNormalisieren(ergaenzt), { pose: 'eigene', poseAngewandt: 'eigene' });
  assert.deepEqual(plan('figur', ergaenzt), vorher);
  for (const art of ['figur', 'schale'] as const) {
    absage(art, { pose: 'falsch' }, 'pose');
    absage(art, { pose: 4 }, 'pose');
    absage(art, { pose: null } as unknown as Werte, 'pose');
  }
});
await test('Absagen: Eingabegrenzen, Zahlen, abhängige Maße und Enden mit Feld', () => {
  for (const [k, [, min, max]] of Object.entries(C.MASS_FELDER)) for (const wert of [min - 1, max + 1, NaN, Infinity, 'falsch']) absage('figur', { [k]: wert }, k);
  for (const [k, [, min, max]] of Object.entries(C.POSE_FELDER)) for (const wert of [min - 1, max + 1]) absage('figur', { [k]: wert }, k);
  absage('figur', { koerpergroesse: 1000, beinlaenge: 900 }, 'beinlaenge');
  absage('figur', { koerperbau: 'divers' }, 'koerperbau'); absage('schale', { koerperbau: 5 }, 'koerperbau');
  absage('schale', { untergrenze: 90, obergrenze: 10 }, 'obergrenze');
  absage('schale', { untergrenze: 50, obergrenze: 51 }, 'obergrenze');
  absage('schale', { zone: 'finger' }, 'zone'); absage('schale', { teilen: 1 }, 'teilen');
});
await test('Zonen: vorne −Y, hinten +Y, Öffnung und Prozent-Enden', () => {
  for (const [zone] of C.ZONEN) {
    const p = plan('schale', { zone, teilen: false });
    assert.ok(p.zone.z1 > p.zone.z0);
    const soll = zone === 'brust' || zone === 'bauch' ? [180, 180] : zone === 'ruecken' ? [0, 180] : [120, 300];
    assert.deepEqual([p.zone.start, p.zone.winkel], soll);
  }
  const p = plan('schale', { untergrenze: 20, obergrenze: 80, offenHinten: false, teilen: false });
  nahe(p.zone.z0, UNTERARM * 0.2); nahe(p.zone.z1, UNTERARM * 0.8); assert.equal(p.zone.winkel, 360);
});
// ── Prüfungen der Forschungsfunktionen (analytisch, ohne Kern) ──
await test('Segmente: Anteile an H, Summe = Körperhöhe ±1 %, Plausibilität gegen Drillis/Contini', () => {
  for (const bau of C.KOERPERBAU) {
    const A = C.segmentAnteile(bau);
    // Beinkette (Knöchelhöhe + Unterschenkel + Oberschenkel) schließt auf die Trochanterhöhe, Rest bis Scheitel: Summe = 1 ± 0,01
    const summe = A.knoechel + A.unterschenkel + A.oberschenkel + (A.halsbasis - A.troch) + (A.kinn - A.halsbasis) + A.kopfhoehe;
    assert.ok(Math.abs(summe - 1) <= 0.01, bau + ': Summe ' + summe);
    nahe(A.kopfhoehe, 0.130, 1e-12);
    // Drillis (Winter Abb. 4.1) als Plausibilitätsgrenze: Schulter 0,818, Ellbogen 0,630, Knie 0,285, Knöchel 0,039, Hand 0,108, Fuß 0,152
    nahe(A.schulter, 0.818, 0.01); nahe(A.schulter - A.oberarm, 0.630, 0.01); nahe(A.knie, 0.285, 0.01);
    nahe(A.knoechel, 0.039, 0.005); nahe(A.hand, 0.108, 0.005); nahe(A.fuss, 0.152, 0.005);
    assert.ok(A.c7 > A.halsbasis && A.halsbasis > A.schulter && A.kinn > A.c7);
    for (const H of [1000, 1750, 2200]) {
      const p = plan('figur', { koerperbau: bau, koerpergroesse: H, beinlaenge: H * A.schritt, armlaenge: arm(H) });
      const l = p.laengen;
      nahe(l.kopf + l.hals + l.rumpf + H * A.schritt, H, 1e-9);
      // Beinkette geschlossen: Oberschenkel + Unterschenkel + Fußhöhe = Hüftgelenkhöhe = Trochanter + 20/1750 H
      nahe(l.oberschenkel + l.unterschenkel + l.fuss, p.huefte, 1e-9);
      nahe(p.huefte / H, A.troch + 20 / 1750, 0.002);
      // Gesamtkette Boden → Hüfte → Rumpf → Hals → Kopf = Körperhöhe ± 1 %
      nahe(p.huefte + (l.rumpf + H * A.schritt - p.huefte) + l.hals + l.kopf, H, 0.01 * H);
      // Kniehöhe der Puppe liegt nahe Drillis/ANSUR (±0,01 H)
      nahe(p.gelenke['knie-links'][2] / H, 0.285, 0.01);
      nahe(p.gelenke['knoechel-links'][2], l.fuss, 1e-9);
      nahe(l.oberarm / (l.oberarm + l.unterarm), A.oberarm / (A.oberarm + A.unterarm), 1e-9);
    }
  }
  // neutral = Mittel von männlich und weiblich
  const M = C.segmentAnteile('maennlich'), W = C.segmentAnteile('weiblich'), N = C.segmentAnteile('neutral');
  for (const k of ['oberschenkel', 'unterschenkel', 'troch', 'hand', 'fuss', 'bicristal']) nahe(N[k], (M[k] + W[k]) / 2, 1e-12);
  assert.deepEqual(C.segmentAnteile(), N);
});
await test('Geschätzte Umfänge: Regressionen der Recherche §2 und Streuung', () => {
  // Typische Eingaben = ANSUR-Mittel (Recherche §2, Quotienten) je Geschlecht; Sollwert = Quotient · x, Toleranz = Rest-SD der Regression (mm).
  const zeilen = {
    maennlich: { brust: 1059, hueft: 1020, q: { hals: 0.377, ober: 0.338, unter: 0.869, hand: 0.569, schenkel: 0.613, wade: 0.629, knoechel: 0.586 }, sd: { hals: 15.7, ober: 21.4, unter: 10.5, hand: 6.2, schenkel: 19.4, wade: 17.7, knoechel: 8.5 } },
    weiblich: { brust: 947, hueft: 1021, q: { hals: 0.350, ober: 0.323, unter: 0.868, hand: 0.587, schenkel: 0.603, wade: 0.608, knoechel: 0.579 }, sd: { hals: 13.2, ober: 20.5, unter: 9.7, hand: 5.3, schenkel: 19.1, wade: 18.3, knoechel: 9.6 } },
  };
  const basis = { koerpergroesse: 1750, beinlaenge: 840, kopfumfang: 570, halsumfang: 0, oberarmumfang: 0, unterarmumfang: 0, handgelenkumfang: 0, oberschenkelumfang: 0, wadenumfang: 0, knoechelumfang: 0 };
  for (const [bau, z] of Object.entries(zeilen)) {
    const ein = (extra: Werte) => C.umfaengeSchaetzen({ ...basis, koerperbau: bau, brustumfang: z.brust, hueftumfang: z.hueft, ...extra });
    const ober = z.q.ober * z.brust, unter = z.q.unter * ober, hand = z.q.hand * unter, sch = z.q.schenkel * z.hueft, wade = z.q.wade * sch;
    // Einzelstufen: eine gegebene Größe → die nächste geschätzt, jeweils innerhalb einer Rest-SD des Quotienten
    nahe(ein({}).halsumfang, z.q.hals * z.brust, z.sd.hals);
    nahe(ein({}).oberarmumfang, ober, z.sd.ober);
    nahe(ein({ oberarmumfang: ober }).unterarmumfang, unter, z.sd.unter);
    nahe(ein({ unterarmumfang: unter }).handgelenkumfang, hand, z.sd.hand);
    nahe(ein({}).oberschenkelumfang, sch, z.sd.schenkel);
    nahe(ein({ oberschenkelumfang: sch }).wadenumfang, wade, z.sd.wade);
    nahe(ein({ wadenumfang: wade }).knoechelumfang, z.q.knoechel * wade, z.sd.knoechel);
  }
  // exakte Koeffizienten
  const m = C.umfaengeSchaetzen({ ...basis, koerperbau: 'maennlich', brustumfang: 1000, hueftumfang: 1000 });
  nahe(m.halsumfang, 150.2 + 0.234 * 1000, 1e-9); nahe(m.oberarmumfang, 28.5 + 0.311 * 1000, 1e-9);
  nahe(m.oberschenkelumfang, -107.7 + 0.719 * 1000, 1e-9);
  const w = C.umfaengeSchaetzen({ ...basis, koerperbau: 'weiblich', brustumfang: 1000, hueftumfang: 1000 });
  nahe(w.halsumfang, 169.4 + 0.169 * 1000, 1e-9); nahe(w.oberarmumfang, 42.8 + 0.278 * 1000, 1e-9);
  const nz = C.umfaengeSchaetzen({ ...basis, koerperbau: 'neutral', brustumfang: 1000, hueftumfang: 1000 });
  for (const k of ['halsumfang', 'oberarmumfang', 'unterarmumfang', 'handgelenkumfang', 'oberschenkelumfang', 'wadenumfang', 'knoechelumfang']) nahe(nz[k], (m[k] + w[k]) / 2, 1); // Kettenstufen: Mittel der Koeffizienten ≠ Mittel der Ergebnisse (Produktterm < 1 mm)
  for (const k of ['halsumfang', 'oberarmumfang', 'oberschenkelumfang']) nahe(nz[k], (m[k] + w[k]) / 2, 1e-9);
  // Gemessenes hat Vorrang, auch im Plan; Längen: Hand 0,1105 H, Fuß 0,1525 H, Fußbreite ≈ 0,377 · Fußlänge
  const g = C.umfaengeSchaetzen({ ...basis, koerperbau: 'neutral', brustumfang: 1000, hueftumfang: 1000, halsumfang: 333, handlaenge: 200 });
  assert.equal(g.halsumfang, 333); assert.equal(g.handlaenge, 200);
  nahe(nz.handlaenge, 1750 * 0.1105, 1e-9); nahe(nz.fusslaenge, 1750 * 0.1525, 1e-9); nahe(nz.fussbreite / nz.fusslaenge, 0.377, 0.002);
  // Plan: Vorgabe ohne Zusatzmaße ergibt positive, ansteigend plausible Werte (Handgelenk < Unterarm < Oberarm < Brust)
  const p = plan('figur');
  assert.ok(p.masse.handgelenkumfang < p.masse.unterarmumfang && p.masse.unterarmumfang < p.masse.oberarmumfang && p.masse.oberarmumfang < 1000);
  assert.ok(p.masse.knoechelumfang < p.masse.wadenumfang && p.masse.wadenumfang < p.masse.oberschenkelumfang);
  // Kleinster zulässiger Körper (Körpergröße 900, Brust/Hüfte 0,35 H … : Fund 3 verlangt zusammenpassende Maße) bleibt planbar
  const klein = plan('figur', { brustumfang: 400, taillenumfang: 350, hueftumfang: 400, koerpergroesse: 900, beinlaenge: 350, armlaenge: 310, schulterbreite: 200 });
  for (const v of Object.values(klein.masse)) assert.ok(v > 0 && Number.isFinite(v));
});
await test('Querschnitte: Messumfänge, Referenzverhältnisse und aufsteigende Messhöhen', () => {
  for (const bau of C.KOERPERBAU) {
    const p = plan('figur', { koerperbau: bau }), q = p.querschnitte, r = q.rumpf;
    const A = C.segmentAnteile(bau), K = C.querschnittVerhaeltnis(bau);
    const anHoehe = (anteil: number) => r.find(s => Math.abs(s.hoehe - p.laengen.rumpf * (anteil - A.schritt) / (A.halsbasis - A.schritt)) < 1e-7)!;
    for (const [anteil, umfang, verhaeltnis] of [[A.troch, 1000, K.huefte], [A.taille, 850, K.taille], [A.brust, 1000, K.brust]]) {
      const messung = anHoehe(anteil); assert.ok(messung, 'Messhöhe vorhanden');
      nahe(messung.umfang, umfang); nahe(messung.breite / messung.tiefe, verhaeltnis);
    }
    for (const schnitte of Object.values(q)) for (let i = 1; i < schnitte.length; i++) assert.ok(schnitte[i].hoehe > schnitte[i - 1].hoehe);
    for (const k of ['oberarm', 'unterarm']) nahe(q[k].find(s => s.umfang === Math.max(...q[k].map(x => x.umfang)))!.breite / q[k].find(s => s.umfang === Math.max(...q[k].map(x => x.umfang)))!.tiefe, 1.1);
  }
});
await test('Gelenkzentren: Schulter 40 mm unter Acromion, Hüfte 0,36 · ASIS-Abstand und Trochanter + 20 mm', () => {
  for (const H of [1500, 1750, 2000]) {
    const p = plan('figur', { koerpergroesse: H, beinlaenge: H * 0.481, schulterbreite: 420 }), A = C.segmentAnteile('neutral');
    const s = p.gelenke['schulter-links'], sr = p.gelenke['schulter-rechts'];
    nahe(s[0], 210, 1e-9); nahe(sr[0], -210, 1e-9); nahe(s[2], H * (A.schulter - 40 / 1750), 1e-9);
    // Hüftbreite aus Umfang 1000 und k = 1,471; ASIS ≈ Beckenkammbreite = Hüftbreite · (0,1625/0,207)
    const breite = C.umfangOval(1000, (1.415 + 1.527) / 2).breite;
    const h = p.gelenke['huefte-links'];
    nahe(h[0], 0.36 * breite * ((0.157 + 0.168) / 2) / ((0.197 + 0.217) / 2), 1e-9);
    nahe(p.gelenke['huefte-rechts'][0], -h[0], 1e-9);
    nahe(h[2], p.huefte, 1e-9); nahe(h[2] - (H * 0.481 + H * (A.troch - A.schritt)), 20 / 1750 * H, 1e-9);
    assert.ok(h[0] > 80 && h[0] < 130, 'Hüftzentrum seitlich ' + h[0]); // Bandbreite Literatur ≈ 90–110 mm
  }
});
await test('Gelenkgrenzen: Eingabegrenzen decken die AAOS-Werte, Überschreitung gibt Hinweis', () => {
  for (const [k, [, min, max]] of Object.entries(C.POSE_FELDER)) {
    const [von, bis] = C.GELENK_ROM[k];
    assert.ok(max >= bis, k); // Eingabegrenze mindestens so weit wie der anatomische Normbereich (Knie 145 > 135 bleibt für alte Projekte)
    assert.ok(min >= von, k);
  }
  assert.deepEqual(C.GELENK_ROM.schulterLinks, [-40, 180]); assert.deepEqual(C.GELENK_ROM.ellbogenLinks, [0, 150]);
  assert.deepEqual(C.GELENK_ROM.huefteVorLinks, [-30, 120]); assert.deepEqual(C.GELENK_ROM.knieLinks, [0, 135]);
  assert.deepEqual(C.GELENK_ROM.huefteLinks, [-30, 45]);
  assert.deepEqual(C.romHinweise(C.FIGUR_VORGABEN), []);
  assert.equal(C.romHinweise({ ...C.FIGUR_VORGABEN, knieLinks: 140 }).length, 1);
  const r = C.figurPlanen({ knieRechts: 140, huefteLinks: 50 });
  assert.ok(r.ok && r.hinweise!.filter(h => h.includes('Bewegungsumfangs')).length === 2);
  assert.ok(C.figurPlanen({ schulterLinks: 180, ellbogenLinks: 150, huefteVorLinks: 120 }).ok);
  // Rückwärtskompatibel: alte Maximalwerte (120, 145, 100) bleiben gültig
  assert.ok(C.figurPlanen({ schulterLinks: 120, ellbogenLinks: 145, huefteVorLinks: 100, knieLinks: 145, huefteLinks: 60 }).ok);
});
await test('Schalenabstand je Zone: Vorgabe aus Recherche §5, eingegebener Wert bleibt', () => {
  for (const [zone] of C.ZONEN) {
    const [von, bis] = C.SCHALEN_ABSTAND[zone];
    assert.ok(von >= 8 && bis <= 25 && von < bis, zone);
    nahe(C.zonenAbstand(zone), (von + bis) / 2);
    nahe(plan('schale', { zone, teilen: false }).abstand!, C.zonenAbstand(zone));
    assert.equal(plan('schale', { zone, abstand: 3, teilen: false }).abstand, 3);
  }
  assert.equal(C.SCHALE_VORGABEN.abstand, 0);
  nahe(C.zonenAbstand('brust'), 20); nahe(C.zonenAbstand('unterarm-links'), 10); nahe(C.zonenAbstand('helm'), 15);
  // Der Radius der Schale folgt Vorgabe + Wand: Außenradius am ersten Schnitt des Unterarms
  const p = plan('schale', { zone: 'unterarm-links', wandstaerke: 2, teilen: false });
  nahe(p.zone.schnitte[0].radius + p.abstand! + 2, p.zone.schnitte[0].radius + 12);
  // Körperbau wirkt auch auf die Schale (gleiche Querschnitte wie die Figur)
  assert.deepEqual(plan('schale', { koerperbau: 'weiblich' }).querschnitte, plan('figur', { koerperbau: 'weiblich' }).querschnitte);
});
await test('Körperbau: Vorgabe neutral, ältere Projekte ohne Schlüssel, Geschlechter unterscheiden sich', () => {
  assert.equal(C.MASS_VORGABEN.koerperbau, 'neutral');
  const ohne = { ...C.FIGUR_VORGABEN } as Werte; delete ohne.koerperbau;
  assert.deepEqual(plan('figur', ohne).querschnitte, plan('figur', { koerperbau: 'neutral' }).querschnitte);
  const m = plan('figur', { koerperbau: 'maennlich' }), w = plan('figur', { koerperbau: 'weiblich' });
  assert.notEqual(m.laengen.unterarm, w.laengen.unterarm);
  assert.ok(m.masse.halsumfang > w.masse.halsumfang); // Hals/Brust 0,377 gegen 0,350
});
await test('Teilung: Hüllen ≤ Bauraum, lückenlose Ebenen und passende Gegenlöcher', () => {
  for (const [zone] of C.ZONEN) for (const bauraum of [80, 120, 220]) {
    const p = plan('schale', { zone, bauraum });
    for (const t of p.teile) assert.ok(t.groesse.every(x => x <= bauraum + 1e-7), zone + '/' + bauraum + ': ' + t.groesse);
    const baender = [...new Set(p.teile.map(t => t.z0))].sort((a, b) => a - b);
    let ende = p.zone.z0;
    for (const z of baender) {
      const ts = p.teile.filter(t => t.z0 === z); nahe(z, ende); ende = ts[0].z1;
      nahe(ts.reduce((s, t) => s + t.winkel, 0), p.zone.winkel);
    }
    nahe(ende, p.zone.z1);
    const loecher = new Map<string, number>();
    for (const t of p.teile) for (const l of t.lager) {
      const k = l.mitte.map(x => Math.round(x * 1e6)).join(','); loecher.set(k, (loecher.get(k) ?? 0) + 1);
    }
    for (const n of loecher.values()) assert.equal(n, 2, 'jedes Loch hat ein Gegenstück');
  }
});
await test('Teilung: so wenige Druckstücke wie möglich (Sehne und Wölbung je Stück, so wenige Bänder wie möglich)', () => {
  // Früher zerfiel der Brustpanzer bei 220 mm Bauraum in 20 schmale Streifen (Bogenlänge ≤ 45 % des Bauraums, Halbieren der Höhe).
  const brust = plan('schale', { zone: 'brust', bauraum: 220 });
  assert.ok(brust.teile.length <= 9, `Brust: ${brust.teile.length} Stücke`);
  for (const t of brust.teile) assert.ok(Math.max(...t.groesse) >= 150, 'Stücke nutzen den Bauraum: ' + t.groesse);
  // So wenige Bänder wie der Bauraum zulässt (die Grenzen dürfen zur flachsten Stelle wandern, Fund 5)
  const zone = brust.zone.z1 - brust.zone.z0;
  assert.equal(new Set(brust.teile.map(t => t.z0)).size, Math.ceil(zone / 220));
  assert.equal(plan('schale', { zone: 'unterarm-links', bauraum: 220 }).teile.length <= 2, true);
});
// ══ Neue Prüfungen zu den Funden aus review-api.md (siehe FIXES.md) ══
await test('Fund 1: Beine an den Hüftgelenkzentren, keine Überlappung, kein Überstand über den Rumpf', () => {
  for (const bau of C.KOERPERBAU) for (const U of [650, 800, 1000, 1400, 1900, 2000]) {
    const T = Math.round(U * 0.85), schulterbreite = Math.round(Math.max(200, Math.min(800, U / Math.PI * 0.9 + 100)));
    const p = plan('figur', { koerperbau: bau, brustumfang: U, taillenumfang: T, hueftumfang: U, schulterbreite });
    const r = p.querschnitte.oberschenkel[0].radius, x = p.gelenke['huefte-links'][0];
    const hb = C.umfangOval(U, C.querschnittVerhaeltnis(bau).huefte).breite;
    nahe(x, p.gelenk.huefteX, 1e-9); nahe(p.gelenke['huefte-rechts'][0], -x, 1e-9);
    assert.ok(r <= x - 1 + 1e-9, bau + '/' + U + ': Schenkel überlappen, r=' + r + ' x=' + x);
    assert.ok(x + r <= 1.15 * hb / 2 + 1e-9, bau + '/' + U + ': Schenkel ragen aus dem Rumpf, außen ' + (x + r) + ' > ' + 1.15 * hb / 2);
    assert.equal(p.teile.find(t => t.rolle === 'huefte-links')!.radius, r);
  }
  // Vorgabewerte: Abstand zwischen den Schenkeln mindestens 2 mm (Review: vorher ca. −4 mm Durchdringung)
  const v = plan('figur'); assert.ok(2 * v.gelenk.huefteX - 2 * v.querschnitte.oberschenkel[0].radius >= 2);
  // Gemessener, zu großer Oberschenkel wird abgelehnt (Feld, Anzeigename, Höchstwert); Schale ebenso
  const t = absage('figur', { oberschenkelumfang: 1000 }, 'oberschenkelumfang');
  assert.ok(t.includes('Oberschenkelumfang') && t.includes('höchstens'), t);
  absage('schale', { oberschenkelumfang: 1300, hueftumfang: 700, brustumfang: 700, taillenumfang: 600, schulterbreite: 300 }, 'oberschenkelumfang');
  assert.ok(C.figurPlanen({ oberschenkelumfang: 600 }).ok);
});
await test('Fund 2: zu kleine Zusatzmaße werden abgelehnt (Mindestwert relativ zur Körpergröße), 0 = schätzen bleibt', () => {
  for (const [k, [von, bis]] of Object.entries(C.ZUSATZ_RELATIV)) {
    const name = C.MASS_FELDER[k][3];
    for (const H of [1750, 1200]) {
      const basis = { koerpergroesse: H, beinlaenge: Math.round(H * 0.46), armlaenge: arm(H), brustumfang: Math.round(H * 0.57), taillenumfang: Math.round(H * 0.49), hueftumfang: Math.round(H * 0.57), schulterbreite: Math.round(H * 0.25) };
      assert.ok(C.figurPlanen({ ...basis, [k]: 0 }).ok, k + ' = 0 bleibt gültig');
      for (const klein of [1, von * H - 1]) {
        const t = absage('figur', { ...basis, [k]: klein }, k);
        assert.ok(t.includes(name) && t.includes('schätzen'), t); // German, nennt Feld und 0 = schätzen
        absage('schale', { ...basis, [k]: klein }, k);
      }
      if (Number.isFinite(bis)) absage('figur', { ...basis, [k]: bis * H + 1 }, k);
      // typischer Wert (= Schätzung der Vorgabe) wird angenommen
      const typ = Math.round(plan('figur', basis).masse[k]);
      assert.ok(C.figurPlanen({ ...basis, [k]: typ }).ok, k + ' typisch ' + typ);
    }
  }
  // Review-Szenarien
  absage('figur', { halsumfang: 1 }, 'halsumfang'); absage('figur', { handgelenkumfang: 2 }, 'handgelenkumfang');
  // Mindestwerte sind Anteile an H: 0,10 H Hals
  assert.ok(C.figurPlanen({ halsumfang: 175 }).ok); absage('figur', { halsumfang: 174 }, 'halsumfang');
});
await test('Fund 3: Querprüfungen der Maße mit Feld und deutscher Meldung', () => {
  // Taille < 1,3 × Brust (Grenze exakt), Taille ≥ 0,5 × Brust
  assert.ok(C.figurPlanen({ taillenumfang: 1299 }).ok);
  let t = absage('figur', { taillenumfang: 1300 }, 'taillenumfang'); assert.ok(t.includes('Taillenumfang') && t.includes('1,3'), t);
  absage('figur', { taillenumfang: 499 }, 'taillenumfang');
  // Hüfte zu Taille und zu Brust
  absage('figur', { brustumfang: 1000, taillenumfang: 700, hueftumfang: 1400 }, 'hueftumfang'); // > 1,8 × Taille
  absage('figur', { brustumfang: 1000, taillenumfang: 1000, hueftumfang: 700 }, 'hueftumfang'); // < 0,75 × Taille
  absage('figur', { brustumfang: 700, taillenumfang: 700, hueftumfang: 1200 }, 'hueftumfang'); // > 1,6 × Brust
  // Brust und Hüfte zur Körpergröße
  absage('figur', { koerpergroesse: 2300, brustumfang: 700, taillenumfang: 600, hueftumfang: 1000, beinlaenge: 1000, armlaenge: 760 }, 'brustumfang');
  // Review-Szenario 1: Körpergröße 900, Armlänge 1000, Schritthöhe 350
  t = absage('figur', { koerpergroesse: 900, armlaenge: 1000, beinlaenge: 350 }, 'armlaenge'); assert.ok(t.includes('Armlänge') && t.includes('900'), t);
  absage('figur', { koerpergroesse: 900, armlaenge: 300, beinlaenge: 800 }, 'beinlaenge');
  // Review-Szenario 2: Schulterbreite gegen Brust
  t = absage('figur', { brustumfang: 1400, taillenumfang: 1000, hueftumfang: 1400, schulterbreite: 200 }, 'schulterbreite'); assert.ok(t.includes('zu schmal'), t);
  t = absage('figur', { koerpergroesse: 1500, beinlaenge: 700, armlaenge: 500, brustumfang: 600, taillenumfang: 500, hueftumfang: 600, schulterbreite: 800 }, 'schulterbreite'); assert.ok(t.includes('zu breit'), t);
  // Gliedmaße nicht dicker als lang
  absage('figur', { koerpergroesse: 900, beinlaenge: 400, armlaenge: 250, brustumfang: 500, taillenumfang: 450, hueftumfang: 500, schulterbreite: 250, oberarmumfang: 600 }, 'oberarmumfang');
  // Vorgabe und typische Körper bleiben gültig
  for (const bau of C.KOERPERBAU) for (const H of [1500, 1750, 1950]) assert.ok(C.figurPlanen({ koerperbau: bau, koerpergroesse: H, beinlaenge: Math.round(H * 0.46), armlaenge: arm(H) }).ok, bau + H);
  // Die Prüfung läuft auch beim Schalen-Plan (gleiche Körperrechnung)
  absage('schale', { taillenumfang: 1300 }, 'taillenumfang');
});
await test('Fund 5: steile Profile – flache Schnitthöhe und Pad-Mitte, Hinweis an Steilstellen', () => {
  const schnitte = [{ hoehe: 0, radius: 60 }, { hoehe: 70, radius: 60 }, { hoehe: 90, radius: 20 }, { hoehe: 160, radius: 20 }];
  const zone = { schnitte, z0: 0, z1: 160, start: 0, winkel: 360, decke: false };
  const p = { abstand: 10, wandstaerke: 2.4, bauraum: 100, teilen: true };
  const rBei = (z: number) => C.radiusBei(schnitte, z) + 12.4;
  const spanne = (z: number) => { const r = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(j => rBei(z + 2 * j)); return Math.max(...r) - Math.min(...r); };
  const teile = C.teilenPlanen(zone, p);
  const schnittHoehen = [...new Set(teile.map(t => t.z1))].filter(z => z < 160);
  assert.equal(schnittHoehen.length, 1);
  assert.ok(Math.abs(schnittHoehen[0] - 80) > 1, 'nicht mitten im steilen Abschnitt: ' + schnittHoehen[0]);
  assert.ok(spanne(schnittHoehen[0]) < spanne(80) - 1, spanne(schnittHoehen[0]) + ' gegen ' + spanne(80));
  for (const t of teile) assert.ok(t.groesse.every(x => x <= 100 + 1e-7));
  // Pad-Mitte (waagrechte Schnitte): zwischen Grundwert und Grundwert + Wandmitte/2; Loch außerhalb der Hautfläche
  const wandMitte = 1.2;
  for (const t of teile) for (const l of t.lager) if (l.achse[2] === 1) {
    const r = Math.hypot(l.mitte[0], l.mitte[1]), z = l.mitte[2], grund = rBei(z) + 3.6 - wandMitte;
    assert.ok(r >= grund - 1e-9 && r <= grund + wandMitte / 2 + 1e-9, 'Pad r=' + r + ' Grund ' + grund);
    assert.ok(r - 1.6 >= rBei(z) - wandMitte, 'Loch beginnt in der Wand');
  }
  // Anatomisches Profil: Padmitte folgt der tatsächlichen Kontur, nicht der Referenzellipse.
  const flach = plan('schale', { zone: 'unterarm-links', bauraum: 80 });
  for (const t of flach.teile) for (const l of t.lager) if (l.achse[2] === 1) {
    const z = l.mitte[2], winkel = Math.atan2(l.mitte[1], l.mitte[0]), nx = -Math.sin(winkel), ny = Math.cos(winkel);
    const punkte = C.loftSchnitte(flach.zone.schnitte, { von: z, bis: z, versatz: flach.abstand! + 2.4 })[0].punkte!;
    // Schnitt des Strahls mit dem 32-Punkte-Konturpolygon, unabhängig von konturRadius.
    const treffer: number[] = [];
    for (let i = 0; i < punkte.length; i++) {
      const a = punkte[i], b = punkte[(i + 1) % punkte.length], da = a[0] * nx + a[1] * ny, db = b[0] * nx + b[1] * ny;
      if ((da >= 0) === (db >= 0)) continue;
      const t = da / (da - db), x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]), radius = x * Math.cos(winkel) + y * Math.sin(winkel);
      if (radius > 0) treffer.push(radius);
    }
    assert.ok(treffer.length > 0);
    const grund = Math.max(...treffer) + 3.6 - 1.2, r = Math.hypot(l.mitte[0], l.mitte[1]);
    assert.ok(r >= grund - 1e-7 && r <= grund + 0.6 + 1e-7, 'Padmitte liegt innerhalb Wandmitte/2 zur Kontur');
  }
  // Helm (Kalotte): alle Teile geplant, Löcher paarweise, Pads innerhalb Wandmitte/2 der alten Formel
  const helm = plan('schale', { zone: 'helm', bauraum: 100 });
  assert.ok(helm.teile.length > 1);
  const r = C.schalePlanen({ zone: 'helm', bauraum: 100 }); assert.ok(r.ok);
});
await test('Teilung: Lager sitzen auf der ovalen Außenwand, Gegenlöcher fluchten', () => {
  // Konstante Ellipse: unabhängiger Radius aus x²/a² + y²/b² = 1, mit radialen Zugaben auf beide Halbachsen.
  const a = 100, b = 60, abstand = 10, wandstaerke = 2.4;
  const schnitte = [0, 200].map(hoehe => ({ hoehe, radius: 80, breite: 2 * a, tiefe: 2 * b }));
  const teile = C.teilenPlanen({ schnitte, z0: 0, z1: 200, start: 0, winkel: 360 }, { abstand, wandstaerke, bauraum: 80, teilen: true });
  assert.ok(teile.some(t => t.lager.length > 0));
  for (const t of teile) for (const l of t.lager) {
    const w = Math.atan2(l.mitte[1], l.mitte[0]);
    const r = 1 / Math.hypot(Math.cos(w) / (a + abstand + wandstaerke), Math.sin(w) / (b + abstand + wandstaerke));
    nahe(Math.hypot(l.mitte[0], l.mitte[1]), r + 3.6 - 1.2);
    assert.ok(teile.some(u => u !== t && u.lager.some(g => g.mitte.every((x, k) => Math.abs(x - l.mitte[k]) < 1e-7))));
  }
});
await test('Fund 6: Ellbogen- und Kniekugel mindestens so groß wie beide angrenzenden Segmentenden', () => {
  for (const bau of C.KOERPERBAU) for (const extra of ([{}, { unterarmumfang: 300, oberarmumfang: 280 }, { unterarmumfang: 220, oberarmumfang: 360, wadenumfang: 330, oberschenkelumfang: 520 }] as Werte[])) {
    const p = plan('figur', { koerperbau: bau, ...extra }), q = p.querschnitte;
    const ell = p.teile.find(t => t.rolle === 'ellbogen-links')!.radius!, knie = p.teile.find(t => t.rolle === 'knie-rechts')!.radius!;
    assert.ok(ell >= q.oberarm.at(-1)!.radius - 1e-9 && ell >= q.unterarm[0].radius - 1e-9, 'Ellbogen ' + ell);
    assert.ok(knie >= q.oberschenkel.at(-1)!.radius - 1e-9 && knie >= q.unterschenkel[0].radius - 1e-9, 'Knie ' + knie);
    nahe(q.unterarm[0].radius, q.oberarm.at(-1)!.radius, 1e-9); // kein Absatz am Ellbogen
    assert.equal(p.teile.find(t => t.rolle === 'ellbogen-rechts')!.radius, ell);
  }
});
await test('Fund 7: einheitliche deutsche UI-Texte (Schritthöhe, Körperbereich, Helm nur bei Ende 100 %)', () => {
  const erz: any[] = [];
  const fw = { mm: (start: number, o: object) => ({ typ: 'mm', start, ...o }), grad: (start: number, o: object) => ({ typ: 'grad', start, ...o }), zahl: (start: number, o: object) => ({ typ: 'zahl', start, ...o }),
    text: (start: string, o: object) => ({ typ: 'text', start, ...o }), schalter: (start: boolean, o: object) => ({ typ: 'schalter', start, ...o }), wahl: (start: string, werte: unknown, o: object) => ({ typ: 'wahl', start, werte, ...o }),
    fehler: (text: string, feld?: string) => Object.assign(new Error(text), { feld }), erzeuger: (d: unknown) => { erz.push(d); return () => {}; } };
  C.default(fw);
  assert.equal(erz.length, 3);
  const [f, s, r] = erz, alles = (d: any) => JSON.stringify([d.hinweis, d.hilfe, d.katalog, d.beispiele]);
  assert.equal(r.art, 'schattenruestung'); assert.equal(r.version, 1);
  assert.equal(C.MASS_FELDER.beinlaenge[3], 'Schritthöhe');
  assert.ok(!alles(f).includes('Beinlänge') && !alles(s).includes('Beinlänge'));
  assert.ok(alles(f).includes('Schritthöhe'));
  assert.ok(absage('figur', { koerpergroesse: 1000, beinlaenge: 900 }, 'beinlaenge').includes('Schritthöhe'));
  assert.ok(alles(s).includes('nur bei Ende 100 %') && !alles(s).includes('Der Helm ist oben geschlossen'));
  assert.ok(!alles(s).includes('Vorgabe des Bereichs') && alles(s).includes('Vorgabe des Körperbereichs'));
  assert.equal(s.parameter.oeffnungswinkel.name, 'Öffnungswinkel hinten');
  // Parameterschlüssel (gespeicherte Projekte) unverändert
  assert.deepEqual(Object.keys(f.parameter), [...Object.keys(C.MASS_FELDER), 'koerperbau', 'pose', 'poseAngewandt', ...Object.keys(C.POSE_FELDER)]);
  assert.deepEqual(Object.keys(s.parameter), [...Object.keys(C.MASS_FELDER), 'koerperbau', 'pose', 'poseAngewandt', ...Object.keys(C.POSE_FELDER), 'zone', ...Object.keys(C.SCHALE_VORGABEN).filter(k => ['abstand', 'wandstaerke', 'untergrenze', 'obergrenze', 'oeffnungswinkel', 'bauraum'].includes(k)), 'offenHinten', 'teilen', 'ausschnitte']);
  assert.equal(f.art, 'figur'); assert.equal(s.art, 'schale'); assert.equal(f.version, 1); assert.equal(s.version, 1);
  // Alle Meldungen der Absagen sind deutsch und nennen den Anzeigenamen des Felds
  for (const [k, [, min, , name]] of Object.entries(C.MASS_FELDER)) assert.ok(absage('figur', { [k]: min - 1 }, k).startsWith(name), k);
  // plan() der Zelle wirft fw.fehler mit Feld
  assert.throws(() => f.plan({ ...C.FIGUR_VORGABEN, halsumfang: 1 }), (e: any) => e.feld === 'halsumfang' && e.message.includes('Halsumfang'));
});
await test('Fund 8: Bauraum wird im Plan geprüft (Feld bauraum), nicht erst beim Bauen', () => {
  assert.doesNotThrow(() => C.bauraumPruefen([{ groesse: [100, 80, 220] }], 220));
  try { C.bauraumPruefen([{ groesse: [100, 80, 220.5] }], 220); assert.fail('erwartet'); } catch (e: any) {
    assert.equal(e.feld, 'bauraum'); assert.ok(e.message.includes('Bauraum') && e.message.includes('221'), e.message);
  }
  // Jede geplante Schale erfüllt den Bauraum (auch die Y-Ausdehnung, die zuvor nur durch die Winkelwahl gesichert war)
  for (const [zone] of C.ZONEN) for (const bauraum of [80, 100, 150, 220, 400]) {
    const p = plan('schale', { zone, bauraum });
    for (const t of p.teile) assert.ok(Math.max(...t.groesse) <= bauraum + 1e-6, zone + '/' + bauraum);
  }
  // Ohne Teilen gibt es keinen Bauraum
  assert.equal((plan('schale', { zone: 'brust', teilen: false, bauraum: 80 }) as unknown as { bauraum: null }).bauraum, null);
});
await test('Fund 9: Halbschalen und Sektoren melden die echte Ausdehnung statt eines Quadrats', () => {
  const R = 100;
  const [bx, by] = C.sektorBox(0, 360, R); nahe(bx, 2 * R, 1e-9); nahe(by, 2 * R, 1e-9);
  for (const start of [180, 0]) { const [x, y] = C.sektorBox(start, 180, R); nahe(x, 2 * R, 1e-9); nahe(y, R, 1e-9); }
  const [ox, oy] = C.sektorBox(120, 300, R); nahe(ox, 2 * R, 1e-9); nahe(oy, R * (1 + Math.sin(Math.PI * 120 / 180)), 1e-9);
  const [qx, qy] = C.sektorBox(0, 90, R, 40); nahe(qx, R, 1e-9); nahe(qy, R, 1e-9);
  for (const zone of ['brust', 'ruecken', 'bauch', 'unterarm-links', 'helm']) for (const offenHinten of [true, false]) {
    const p = plan('schale', { zone, teilen: false, offenHinten }), s = p.zone.schnitte;
    const rr = Math.max(...s.flatMap(q => q.profil ? q.profil.map(([x, y]) => Math.hypot(x + (q.versatzX ?? 0), y + (q.versatzY ?? 0))) : [q.breite / 2, q.tiefe / 2])) + p.abstand! + 2.4, ru = rr + 2 + rr * 0.02;
    const soll = C.sektorBox(p.zone.start, p.zone.winkel, ru), g = p.teile[0].groesse;
    nahe(g[0], soll[0], 1e-9); nahe(g[1], soll[1], 1e-9);
    if (['brust', 'ruecken', 'bauch'].includes(zone)) nahe(g[1], g[0] / 2, 1e-9);
  }
});
// ══ Loft-Querschnitte und Kernauswahl (kern.loft) ══
// Einzufügen vor der Zeile "if (process.argv.includes('--rein'))". Der Block braucht nur C, test, nahe, plan, assert (siehe LOFT-PLUGIN.md).
type Sek = { art: 'ellipse' | 'spline'; punkte?: Vec3[]; mitte: Vec3; normale: Vec3; xAchse: Vec3; a: number; b: number };
const lang = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const skalar = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
function orthonormal(s: Sek, was: string) {
  nahe(lang(s.normale), 1, 1e-9); nahe(lang(s.xAchse), 1, 1e-9); nahe(skalar(s.normale, s.xAchse), 0, 1e-9);
  assert.ok(s.a > 0 && s.b > 0, was);
}
function fwAttrappe() {
  const erz: any[] = [];
  const fw = { mm: (start: number, o: object) => ({ typ: 'mm', start, ...o }), grad: (start: number, o: object) => ({ typ: 'grad', start, ...o }), zahl: (start: number, o: object) => ({ typ: 'zahl', start, ...o }),
    text: (start: string, o: object) => ({ typ: 'text', start, ...o }), schalter: (start: boolean, o: object) => ({ typ: 'schalter', start, ...o }), wahl: (start: string, werte: unknown, o: object) => ({ typ: 'wahl', start, werte, ...o }),
    fehler: (text: string, feld?: string) => Object.assign(new Error(text), { feld }), erzeuger: (d: unknown) => { erz.push(d); return () => {}; } };
  C.default(fw);
  return erz;
}
function mockKern(mitLoft: boolean) {
  const aufrufe: { m: string; a: any[] }[] = []; let id = 0;
  const k: any = {};
  for (const m of ['quader', 'zylinder', 'kugel', 'kurve', 'hochziehen', 'drehen', 'vereinen', 'abziehen', 'schneiden', 'einbacken', 'loft']) {
    if (m === 'loft' && !mitLoft) continue;
    k[m] = (...a: any[]) => { aufrufe.push({ m, a }); return Promise.resolve(++id); };
  }
  k.regionen = (...a: any[]) => { aufrufe.push({ m: 'regionen', a }); return Promise.resolve([++id]); };
  k.freigeben = (...a: any[]) => { aufrufe.push({ m: 'freigeben', a }); return Promise.resolve(); };
  k.info = (...a: any[]) => { aufrufe.push({ m: 'info', a }); return Promise.resolve({ min: [0, 0, 0], max: [1, 1, 1] }); };
  const zahl = (m: string) => aufrufe.filter(x => x.m === m).length;
  return { kern: k, aufrufe, zahl, von: (m: string) => aufrufe.filter(x => x.m === m) };
}
function umfangPolygon(punkte: number[][]) {
  return punkte.reduce((u, p, i) => u + Math.hypot(...p.map((x, j) => x - punkte[(i + 1) % punkte.length][j])), 0);
}
await test('Loft: geschlossene anatomische Profile halten jeden Messumfang auf ±1 %', () => {
  for (const bau of C.KOERPERBAU) {
    const q = plan('figur', { koerperbau: bau }).querschnitte;
    for (const [name, schnitte] of Object.entries(q)) {
      const liste = C.loftSchnitte(schnitte);
      assert.ok(liste.length >= schnitte.length, name);
      liste.forEach((s, i) => { orthonormal(s, name); if (i) assert.ok(s.mitte[2] > liste[i - 1].mitte[2], name + ' aufsteigend'); });
      for (const sch of schnitte) {
        const s = liste.find(x => Math.abs(x.mitte[2] - sch.hoehe) < 1e-9)!;
        assert.ok(s, name + ' Höhe ' + sch.hoehe);
        assert.equal(s.art, 'spline', name); assert.ok(s.punkte && s.punkte.length >= 16, name);
        const u = umfangPolygon(s.punkte!);
        nahe(u, sch.umfang, sch.umfang * 0.01);
      }
    }
  }
  const arm = plan('figur').querschnitte.unterarm;
  const ohne = C.loftSchnitte(arm), mit = C.loftSchnitte(arm, { versatz: 12 });
  mit.forEach((s, i) => {
    nahe(s.a, ohne[i].a + 12); nahe(s.b, ohne[i].b + 12);
    s.punkte!.forEach((p, j) => nahe(Math.hypot(...p.map((v, k) => v - ohne[i].punkte![j][k])), 12));
    assert.ok(umfangPolygon(s.punkte!) > umfangPolygon(ohne[i].punkte!));
  });
  const teil = C.loftSchnitte(arm, { von: 20, bis: 150 });
  nahe(teil[0].mitte[2], 20); nahe(teil.at(-1)!.mitte[2], 150);
  for (const q of arm.filter(q => q.hoehe > 20 && q.hoehe < 150)) assert.ok(teil.some(s => s.mitte[2] === q.hoehe));
  const ver = C.loftSchnitte(arm, { unten: 1, oben: 1 });
  nahe(ver[0].mitte[2], -1); nahe(ver.at(-1)!.mitte[2], arm.at(-1)!.hoehe + 1);
});
await test('Anatomie: Brust vor, Gesäß zurück, Wade oben hinten und Kopf mit Kinn', () => {
  const p = plan('figur'), q = p.querschnitte;
  const A = C.segmentAnteile();
  const hoehe = (anteil: number) => p.laengen.rumpf * (anteil - A.schritt) / (A.halsbasis - A.schritt);
  const brust = q.rumpf.find(s => Math.abs(s.hoehe - hoehe(A.brust)) < 1e-7)!;
  const gesaess = q.rumpf.find(s => Math.abs(s.hoehe - hoehe(A.troch)) < 1e-7)!;
  const vorne = (s: Schnitt) => -Math.min(...s.profil!.map(p => p[1]));
  const hinten = (s: Schnitt) => Math.max(...s.profil!.map(p => p[1]));
  assert.ok(vorne(brust) > hinten(brust), 'Brust rundet stärker nach vorn');
  assert.ok(hinten(gesaess) > vorne(gesaess), 'Gesäß rundet stärker nach hinten');
  assert.ok(brust.versatzY! < gesaess.versatzY!, 'Brust- und Beckenachse bilden eine S-Kurve');
  const bauch = q.unterschenkel.reduce((a, b) => a.umfang > b.umfang ? a : b);
  assert.ok(bauch.hoehe < p.laengen.unterschenkel * 0.5, 'Wadenmaximum im oberen halben Unterschenkel');
  assert.ok(hinten(bauch) > vorne(bauch), 'Wadenbauch nach hinten');
  const armBauch = q.unterarm.reduce((a, b) => a.umfang > b.umfang ? a : b);
  assert.ok(armBauch.hoehe < p.laengen.unterarm * 0.5, 'Unterarmbauch nahe Ellbogen');
  const breite = (s: Schnitt) => Math.max(...s.profil!.map(p => p[0])) - Math.min(...s.profil!.map(p => p[0]));
  assert.ok(breite(q.kopf[0]) < Math.max(...q.kopf.map(breite)) * 0.8, 'Kinn schmaler als Schädel');
  assert.ok(breite(q.kopf.at(-1)!) < breite(q.kopf.at(-2)!), 'Scheitel schließt sich');
  for (const seite of ['links', 'rechts']) for (const rolle of ['schulter', 'hand', 'fuss']) assert.equal(p.teile.find(t => t.rolle === `${rolle}-${seite}`)!.form, 'profil');
});
await test('Anatomie: Schulter- und Handansätze reichen über das Gelenk, Körperseiten sind gespiegelt', () => {
  const p = plan('figur');
  for (const seite of ['links', 'rechts']) for (const rolle of ['schulter', 'hand', 'fuss']) {
    const t = p.teile.find(t => t.rolle === `${rolle}-${seite}`) as any;
    assert.ok(t.schnitte[0].hoehe < 0, `${rolle}-${seite} überlappt das Gelenk`);
    nahe(C.loftSchnitte(t.schnitte)[0].mitte[2], t.schnitte[0].hoehe);
  }
  const l = p.teile.find(t => t.rolle === 'oberschenkel-links') as any, r = p.teile.find(t => t.rolle === 'oberschenkel-rechts') as any;
  const links = C.loftSchnitte(l.schnitte, { lage: l.lage }), rechts = C.loftSchnitte(r.schnitte, { lage: r.lage });
  for (let i = 0; i < links.length; i++) for (const punkt of links[i].punkte!) {
    assert.ok(rechts[i].punkte!.some(q => Math.hypot(q[0] + punkt[0], q[1] - punkt[1], q[2] - punkt[2]) < 1e-7), 'Schenkelkonturen links/rechts spiegelbildlich');
  }
});
await test('Loft: Querschnitte stehen senkrecht zur gebeugten Segmentachse, Form bleibt beim Beugen', () => {
  const ruhe = plan('figur');
  const pose = plan('figur', { schulterLinks: 60, ellbogenLinks: 100, huefteLinks: 20, huefteVorLinks: 35, knieLinks: 70, huefteVorRechts: -20, knieRechts: 40 });
  for (const t of pose.teile) {
    if (!(t as any).schnitte) continue;
    const lage = (t as any).lage as number[], liste = C.loftSchnitte((t as any).schnitte, { lage }) as Sek[];
    const achse = [lage[8], lage[9], lage[10]];
    const ruheListe = C.loftSchnitte((ruhe.teile.find(x => x.rolle === t.rolle) as any).schnitte) as Sek[];
    liste.forEach((s, i) => {
      orthonormal(s, t.rolle);
      for (let k = 0; k < 3; k++) { nahe(s.normale[k], achse[k], 1e-9); nahe(s.mitte[k], C.punktDrehen(lage, ruheListe[i].mitte)[k], 1e-9); }
      s.punkte?.forEach((punkt, j) => { const soll = C.punktDrehen(lage, ruheListe[i].punkte![j]); for (let k = 0; k < 3; k++) nahe(punkt[k], soll[k], 1e-9); });
      nahe(s.a, ruheListe[i].a); nahe(s.b, ruheListe[i].b); // Maße unabhängig von der Pose
      // xAchse ist die um die Pose gedrehte lokale Breitenrichtung (Spalte 0 der Lage)
      for (let k = 0; k < 3; k++) nahe(s.xAchse[k], lage[k], 1e-9);
    });
  }
  // Unterarm links: Achse = Ellbogen → Handgelenk
  const g = pose.gelenke, ua = pose.teile.find(t => t.rolle === 'unterarm-links') as any;
  const s = C.loftSchnitte(ua.schnitte, { lage: ua.lage }) as Sek[];
  const richtung = [0, 1, 2].map(k => g['handgelenk-links'][k] - g['ellbogen-links'][k]); const l = lang(richtung);
  const anfang = s.find(s => lang(s.mitte.map((x, k) => x - g['ellbogen-links'][k])) < 1e-7)!; assert.ok(anfang);
  for (let k = 0; k < 3; k++) { nahe(anfang.mitte[k], g['ellbogen-links'][k], 1e-9); nahe(s[0].normale[k], richtung[k] / l, 1e-9); nahe(s.at(-1)!.mitte[k], g['handgelenk-links'][k], 1e-9); }
  // Unterschenkel rechts endet am Knöchel
  const us = pose.teile.find(t => t.rolle === 'unterschenkel-rechts') as any;
  const e = (C.loftSchnitte(us.schnitte, { lage: us.lage }) as Sek[]).at(-1)!;
  for (let k = 0; k < 3; k++) nahe(e.mitte[k], g['knoechel-rechts'][k], 1e-9);
  // Ruhepose: Rumpf zeigt nach +Z, Beine nach −Z
  const rumpf = C.loftSchnitte((ruhe.teile.find(t => t.rolle === 'rumpf') as any).schnitte, { lage: (ruhe.teile.find(t => t.rolle === 'rumpf') as any).lage }) as Sek[];
  nahe(rumpf[0].normale[2], 1); const bein = ruhe.teile.find(t => t.rolle === 'oberschenkel-links') as any;
  nahe((C.loftSchnitte(bein.schnitte, { lage: bein.lage }) as Sek[])[0].normale[2], -1, 1e-9);
});
await test('Loft: Kernauswahl per Merkmalserkennung – Loft mit, Drehkörper ohne kern.loft', async () => {
  const mitSchnitte = plan('figur').querschnitte.oberarm;
  assert.equal(C.loftVerfuegbar(mockKern(true).kern), true); assert.equal(C.loftVerfuegbar(mockKern(false).kern), false);
  assert.equal(C.loftVerfuegbar(mockKern(true).kern, { loft: false }), false);
  // Vollkörper lokal
  let m = mockKern(true); await C.segmentBauen(m.kern, mitSchnitte);
  assert.equal(m.zahl('loft'), 1); assert.equal(m.zahl('drehen'), 0); assert.equal(m.zahl('regionen'), 0);
  assert.deepEqual(m.von('loft')[0].a[1], { solid: true, ruled: true }); assert.ok(m.von('loft')[0].a[0].length >= mitSchnitte.length);
  m = mockKern(false); await C.segmentBauen(m.kern, mitSchnitte);
  assert.equal(m.zahl('loft'), 0); assert.equal(m.zahl('drehen'), 1); assert.equal(m.zahl('regionen'), 1);
  m = mockKern(true); await C.segmentBauen(m.kern, mitSchnitte, { loft: false }); assert.equal(m.zahl('loft'), 0); assert.equal(m.zahl('drehen'), 1);
  // Weltlage: Loft ohne einbacken, Rückfall mit einbacken der Lage
  const lage = C.mal(C.verschiebung([10, 20, 30]), C.drehY(35));
  m = mockKern(true); await C.segmentWelt(m.kern, mitSchnitte, lage);
  assert.equal(m.zahl('loft'), 1); assert.equal(m.zahl('einbacken'), 0);
  nahe(m.von('loft')[0].a[0][0].mitte[0], 10); nahe(m.von('loft')[0].a[0][0].mitte[2], 30);
  m = mockKern(false); await C.segmentWelt(m.kern, mitSchnitte, lage);
  assert.equal(m.zahl('loft'), 0); assert.equal(m.zahl('drehen'), 1); assert.deepEqual(m.von('einbacken')[0].a[1], lage);
  // Körperteile glatt durch die Messquerschnitte (eine Fläche, keine Querstreifen); der Kern interpoliert ohne Glättung.
  const kopfProfil = plan('figur').querschnitte.kopf;
  m = mockKern(true); await C.segmentWelt(m.kern, kopfProfil, lage);
  assert.deepEqual(m.von('loft')[0].a[1], { solid: true, ruled: false });
  assert.equal((m.von('loft')[0].a[0] as Sek[]).length, kopfProfil.length);
  // Schale 360°: zwei glatte Lofts mit gleichen Stützhöhen (außen, innen), abziehen, kein Sektorschnitt
  const o = { von: 10, bis: 200, aussen: 14.4, innen: 12, decke: false, start: 0, winkel: 360 };
  m = mockKern(true); await C.segmentBauen(m.kern, mitSchnitte, o);
  assert.equal(m.zahl('loft'), 2); assert.equal(m.zahl('abziehen'), 1); assert.equal(m.zahl('schneiden'), 0); assert.equal(m.zahl('drehen'), 0);
  assert.deepEqual(m.von('loft')[0].a[1], { solid: true, ruled: false });
  const [aussen, innen] = [m.von('loft')[0].a[0] as Sek[], m.von('loft')[1].a[0] as Sek[]];
  assert.equal(aussen.length, innen.length);
  aussen.forEach((s, i) => { nahe(s.mitte[2], innen[i].mitte[2]); if (i) assert.ok(s.mitte[2] > aussen[i - 1].mitte[2]); });
  const ref = C.loftSchnitte(mitSchnitte, { von: 10, bis: 200, gleichmaessig: true }) as Sek[];
  aussen.forEach((s, i) => { nahe(s.a, ref[i].a + 14.4); nahe(s.b, ref[i].b + 14.4); });
  nahe(innen[0].a, ref[0].a + 12); nahe(innen[0].mitte[2], 10); nahe(innen.at(-1)!.mitte[2], 200);
  // Offene Schale (300°): Keil schneiden; Rückfall: ein Drehkörper mit Winkel
  m = mockKern(true); await C.segmentBauen(m.kern, mitSchnitte, { ...o, start: 120, winkel: 300 });
  assert.equal(m.zahl('loft'), 2); assert.equal(m.zahl('schneiden'), 1); assert.equal(m.von('kurve')[0].a[0].art, 'polylinie');
  // Splineprofile behalten die Orientierung beim Sektorschnitt.
  for (const liste of m.von('loft').map(x => x.a[0] as Sek[])) for (const s of liste) assert.equal(s.art, 'spline');
  m = mockKern(false); await C.segmentBauen(m.kern, mitSchnitte, { ...o, start: 120, winkel: 300 });
  assert.equal(m.zahl('loft'), 0); assert.equal(m.zahl('drehen'), 1); assert.deepEqual(m.von('drehen')[0].a[2], { start: 120, winkel: 300 });
  // Rückenschale: Naht nach vorne in den entfernten Bereich, damit auch spätere Teilungen keine Naht treffen.
  m = mockKern(true); await C.segmentBauen(m.kern, mitSchnitte, { ...o, start: 0, winkel: 180 });
  for (const liste of m.von('loft').map(x => x.a[0] as Sek[])) for (const s of liste) assert.equal(s.art, 'spline');
  // Helm mit Decke: Außen- und Innen-Loft laufen über den Scheitel hinaus
  const kopf = plan('schale', { zone: 'helm', teilen: false }).zone;
  m = mockKern(true); await C.segmentBauen(m.kern, kopf.schnitte, { von: kopf.z0, bis: kopf.z1, aussen: 12.4, innen: 10, decke: true, start: 0, winkel: 360 });
  nahe((m.von('loft')[0].a[0] as Sek[]).at(-1)!.mitte[2], kopf.z1 + 12.4, 1e-9); nahe((m.von('loft')[1].a[0] as Sek[]).at(-1)!.mitte[2], kopf.z1 + 10, 1e-9);
});
await test('Loft: ganze Figur und Schale über die Erzeuger – Auswahl, Pose und Abdeckung der Teile', async () => {
  const [figur, schale] = fwAttrappe();
  const werte = { ...C.FIGUR_VORGABEN, ellbogenLinks: 90, knieLinks: 60 };
  const p = figur.plan(werte).plan, o = { signal: new AbortController().signal, fortschritt: () => {} };
  const profile = p.teile.filter((t: any) => t.form === 'profil').length; assert.ok(profile >= 19);
  let m = mockKern(true); const r = await figur.bauen(p, m.kern, o);
  assert.equal(r.teile.length, 29); assert.ok(m.zahl('loft') >= profile); assert.equal(m.zahl('drehen'), 0);
  const ell = p.gelenke['ellbogen-links'], hand = p.gelenke['handgelenk-links'];
  const ua = m.von('loft').map(x => x.a[0] as Sek[]).find(l => l.some(s => [0, 1, 2].every(k => Math.abs(s.mitte[k] - ell[k]) < 1e-6)) && l.at(-1)!.mitte.every((x, k) => Math.abs(x - hand[k]) < 1e-6) && l.length >= p.querschnitte.unterarm.length)!;
  assert.ok(ua, 'Unterarm links als Loft in Weltlage');
  const d = [0, 1, 2].map(k => hand[k] - ell[k]), l = lang(d); for (let k = 0; k < 3; k++) nahe(ua[0].normale[k], d[k] / l, 1e-9);
  m = mockKern(false); await figur.bauen(p, m.kern, o);
  assert.equal(m.zahl('loft'), 0); assert.equal(m.zahl('drehen'), profile);
  const sp = schale.plan({ ...C.SCHALE_VORGABEN, teilen: false }).plan;
  m = mockKern(true); await schale.bauen(sp, m.kern, { ...o, cache: {}, belegen: () => {} } as any).catch(() => null); // Zwischenschritte mit Attrappe: nur die ersten Aufrufe zählen
  assert.equal(m.zahl('loft'), 2); assert.equal(m.zahl('drehen'), 0);
  m = mockKern(false); await schale.bauen(sp, m.kern, o as any).catch(() => null);
  assert.equal(m.zahl('loft'), 0); assert.equal(m.zahl('drehen'), 1);
});

if (process.argv.includes('--rein')) { console.log(n + ' reine Cosplay-Tests grün'); process.exit(0); }
let kern: KernV2;
const nativ = process.argv.includes('--kern=nativ');
if (nativ) kern = await (await import(new URL('../../native/kern2/index.mjs', import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import('replicad'); setOC(await (await import('replicad-opencascadejs')).default({ print: () => {} }));
  kern = new (await import('../src/kern2/wasm/wasmkern.ts')).WasmKern();
}
const entladen = await zellenPluginLaden('cosplay');
const figur = erzeugerDef(zellenArt({ id: 'cosplay', mitgeliefert: true }, 'figur'))!;
const schale = erzeugerDef(zellenArt({ id: 'cosplay', mitgeliefert: true }, 'schale'))!;
assert.ok(figur && schale);
const sitzung = new Werkzeugbau(kern, { lebend: () => [] }).sitzung();
async function bauen(art: 'figur' | 'schale', werte: Werte = {}, signal = new AbortController().signal) {
  const def = art === 'figur' ? figur : schale;
  const r = await def.plan({ ...(art === 'figur' ? C.FIGUR_VORGABEN : C.SCHALE_VORGABEN), ...werte });
  if (!r.ok) assert.fail(`${r.fehler} @${r.feld}`);
  const bau = await def.bauen(kern, r.plan, { signal, cache: sitzung, belegen: () => {} });
  const p = (r.plan as ZellPlan).roh as Plan;
  assert.equal(bau.teile.length, p.teile.length);
  const infos = [];
  for (const t of bau.teile) {
    const i = await kern.anfrage('info', { handle: t.handle });
    assert.ok(i.gueltig, t.name); assert.equal(i.koerper, 1, t.name); assert.ok(i.volumen > 0, t.name);
    assert.deepEqual(t.druckOben, [0, 0, 1]); infos.push(i);
  }
  return { bau, p, infos };
}
try {
  await test('Zelle: beide Arten haben dieselben Maßvorgaben', () => {
    for (const [k, v] of Object.entries(C.MASS_VORGABEN)) { assert.equal(figur.vorgaben()[k], v); assert.equal(schale.vorgaben()[k], v); }
    assert.equal(figur.plugin?.id, 'cosplay'); assert.equal(schale.plugin?.id, 'cosplay');
  });
  await test('Zelle: Schema und Angleichen erhalten Gelenkwinkel alter Projekte', async () => {
    const alt = { schulterLinks: 35, ellbogenRechts: 80, knieLinks: 45, huefteVorRechts: 20 };
    for (const def of [figur, schale]) {
      const gelesen = def.schema.parse(alt);
      assert.equal(gelesen.pose, 'a-pose'); assert.equal(gelesen.poseAngewandt, 'a-pose');
      const p = await def.normalisieren!(gelesen);
      assert.equal(p.pose, 'eigene'); assert.equal(p.poseAngewandt, 'eigene');
      for (const [k, v] of Object.entries(alt)) assert.equal(p[k], v);
      const r = await def.plan(p), vorher = await def.plan({ ...p, pose: 'eigene' });
      assert.ok(r.ok && vorher.ok);
      assert.deepEqual((r.plan as ZellPlan).roh, (vorher.plan as ZellPlan).roh);
    }
  });
  await test('Kern: tatsächliche Spline-Umfänge aller Grundquerschnitte bleiben innerhalb ±1 %', async () => {
    // Zwei gleiche geschlossene Schnitte bilden ein Prisma. Die waagerechten unteren Kanten
    // messen die interpolierte OCCT-Spline, unabhängig vom konstruktiven Polygonumfang.
    for (const [name, schnitte] of Object.entries(plan('figur').querschnitte)) for (const schnitt of schnitte) {
      const querschnitte = C.loftSchnitte([{ ...schnitt, hoehe: 0 }, { ...schnitt, hoehe: 10 }]).map(s => ({ art: 'spline' as const, punkte: s.punkte! }));
      const { koerper } = await kern.anfrage('loft', { querschnitte, solid: true, ruled: true });
      try {
        const info = await kern.anfrage('info', { handle: koerper });
        assert.ok(info.gueltig, name); assert.equal(info.koerper, 1, name);
        const kanten = info.kanten.filter(k => [k.a[2], k.b[2], k.mitte[2]].every(z => Math.abs(z) < 1e-7));
        assert.ok(kanten.length > 0, `${name}: unterer Rand vorhanden`);
        const umfang = kanten.reduce((summe, k) => summe + k.laenge, 0);
        nahe(umfang, schnitt.umfang, schnitt.umfang * 0.01);
      } finally { await kern.anfrage('freigeben', { handles: [koerper] }); }
    }
  });
  await test('Kern: Figur 29 gültige Einzelkörper, Boden Z=0 und Körperhöhe', async () => {
    const { bau, infos } = await bauen('figur');
    assert.equal(bau.teile.length, 29); nahe(Math.min(...infos.map(i => i.min[2])), 0, 0.001);
    // Der glatte Loft (Kern mit kern.loft) schwingt am Scheitel bis ~0,7 mm über den letzten Querschnitt: 1 mm Spiel
    nahe(Math.max(...infos.map(i => i.max[2])), 1750, 1);
    assert.ok(bau.teile.some(t => t.name === 'Unterarm links'));
    const pose = await bauen('figur', { ellbogenLinks: 90, knieLinks: 90, huefteVorRechts: 30 });
    nahe(Math.min(...pose.infos.map(i => i.min[2])), 0, 0.001);
    for (const koerperbau of ['maennlich', 'weiblich']) {
      const k = await bauen('figur', { koerperbau });
      nahe(Math.min(...k.infos.map(i => i.min[2])), 0, 0.001); nahe(Math.max(...k.infos.map(i => i.max[2])), 1750, 1);
    }
  });
  for (const pose of C.POSEN) {
    await test(`Kern: Pose ${pose} in Figur und Schale gültig, Boden Z=0`, async () => {
      for (const art of ['figur', 'schale'] as const) {
        const def = art === 'figur' ? figur : schale;
        const roh = { ...def.vorgaben(), pose, poseAngewandt: 'eigene', teilen: false, offenHinten: false };
        const normalisiert = await def.normalisieren!(roh);
        const werte: Werte = { ...roh, ...normalisiert };
        if (pose !== 'eigene') assert.deepEqual(Object.keys(C.POSE_FELDER).map(k => werte[k]), POSE_SOLL[pose]);
        const r = await bauen(art, werte);
        nahe(Math.min(...r.infos.map(i => i.min[2])), 0, 0.001);
      }
    });
  }
  await test('Kern: Ringvolumen analytisch, Öffnung entfernt richtigen Winkel, Höhen offen', async () => {
    const u = 2 * Math.PI * 40;
    // Unabhängige Integration der radial erweiterten Profilpolygone. Die Sehnen von 32 Punkten
    // unterschätzen die glatte Splinefläche um höchstens etwa 0,7 % (Kreis: 1 − sin(π/16)/(π/16)).
    const werte = { unterarmumfang: u, handgelenkumfang: u, teilen: false, offenHinten: false, wandstaerke: 2, abstand: 3 };
    const flaeche = (punkte: number[][]) => Math.abs(punkte.reduce((s, p, i) => { const q = punkte[(i + 1) % punkte.length]; return s + p[0] * q[1] - p[1] * q[0]; }, 0)) / 2;
    const abschneiden = (punkte: number[][], nx: number, ny: number) => {
      const ergebnis: number[][] = [];
      for (let i = 0; i < punkte.length; i++) {
        const p = punkte[i], q = punkte[(i + 1) % punkte.length], a = p[0] * nx + p[1] * ny, b = q[0] * nx + q[1] * ny;
        if (a >= 0) ergebnis.push(p);
        if ((a >= 0) !== (b >= 0)) { const t = a / (a - b); ergebnis.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
      }
      return ergebnis;
    };
    const ring = (w: Werte, anteil: number) => {
      const z = plan('schale', w).zone, abstand = (w.abstand as number) || C.zonenAbstand('unterarm-links'), wand = w.wandstaerke as number;
      let volumen = 0; const N = 4000, dz = (z.z1 - z.z0) / N;
      for (let i = 0; i < N; i++) {
        const h = z.z0 + (i + 0.5) * dz;
        let j = 1; while (j < z.schnitte.length - 1 && z.schnitte[j].hoehe < h) j++;
        const a = z.schnitte[j - 1], b = z.schnitte[j], t = (h - a.hoehe) / (b.hoehe - a.hoehe), g = t * t * (3 - 2 * t);
        const kontur = (zugabe: number) => a.profil!.map((p, k) => {
          const x = p[0] + g * (b.profil![k][0] - p[0]), y = p[1] + g * (b.profil![k][1] - p[1]), r = Math.hypot(x, y);
          return [x * (1 + zugabe / r), y * (1 + zugabe / r) + (a.versatzY ?? 0) + g * ((b.versatzY ?? 0) - (a.versatzY ?? 0))];
        });
        const behalten = (punkte: number[][]) => {
          const gesamt = flaeche(punkte);
          if (anteil === 1) return gesamt;
          // Entfernte 60°-Öffnung um +Y, begrenzt durch y ≥ √3·|x|.
          return gesamt - flaeche(abschneiden(abschneiden(punkte, -Math.sqrt(3), 1), Math.sqrt(3), 1));
        };
        volumen += (behalten(kontur(abstand + wand)) - behalten(kontur(abstand))) * dz;
      }
      return volumen;
    };
    const zu = await bauen('schale', werte);
    const offen = await bauen('schale', { ...werte, offenHinten: true, oeffnungswinkel: 60 });
    const h = UNTERARM;
    nahe(zu.infos[0].volumen / ring(werte, 1), 1, 0.01);
    nahe(offen.infos[0].volumen / ring(werte, 5 / 6), 1, 0.01);
    nahe(zu.infos[0].max[2] - zu.infos[0].min[2], h, 0.01);
    // Zonenvorgabe: Unterarm 10 mm statt 3 mm
    const auto = await bauen('schale', { ...werte, abstand: 0 });
    nahe(auto.infos[0].volumen / ring({ ...werte, abstand: 0 }, 1), 1, 0.01);
  });
  await test('Kern: gespiegelte rechte Oberschenkelschale bleibt mit Rückenöffnung gültig', async () => {
    // Die gespiegelte Punktreihenfolge muss ihre Loftnaht weiterhin in der Öffnung haben.
    const r = await bauen('schale', { zone: 'oberschenkel-rechts', teilen: false, offenHinten: true, oeffnungswinkel: 60 });
    assert.equal(r.infos.length, 1); assert.ok(r.infos[0].gueltig); assert.equal(r.infos[0].koerper, 1);
  });
  await test('Kern: glatte Rüstungsschalen ohne Querring-Streifen und geschlossener Helm mit glatter Kalotte & Rüstungsausschnitten', async () => {
    assert.equal(plan('figur').querschnitte.kopf[0].hoehe, 0, 'Kopf beginnt direkt auf Kinnhöhe (z = 0)');
    for (const [zone, offen] of [['unterarm-links', true], ['brust', false], ['helm', false]] as const) {
      const rOhne = await bauen('schale', { zone, teilen: false, offenHinten: offen, obergrenze: 100, ausschnitte: false });
      assert.equal(rOhne.infos.length, 1);
      assert.ok(rOhne.infos[0].gueltig && rOhne.infos[0].koerper === 1, zone);
      assert.ok(rOhne.infos[0].flaechen.length <= (zone === 'helm' ? 10 : 20), `${zone}: ${rOhne.infos[0].flaechen.length} Flächen (zu viele Querringe)`);
      if (zone === 'helm') {
        const sollHoehe = (rOhne.p.zone.z1 - rOhne.p.zone.z0) + rOhne.p.abstand! + (C.SCHALE_VORGABEN.wandstaerke as number);
        nahe(rOhne.infos[0].max[2] - rOhne.infos[0].min[2], sollHoehe, 0.5);
      }
      if (zone === 'brust' || zone === 'helm') {
        const rMit = await bauen('schale', { zone, teilen: false, offenHinten: offen, obergrenze: 100, ausschnitte: true });
        assert.equal(rMit.infos.length, 1);
        assert.ok(rMit.infos[0].gueltig && rMit.infos[0].koerper === 1, `${zone} mit Ausschnitten`);
        assert.ok(rMit.infos[0].volumen < rOhne.infos[0].volumen * 0.92, `${zone}: Rüstungsausschnitte tragen Material ab`);
      }
    }
  });
  await test('Kern: jede Schalen-Zone gültig; Druckstücke mit Lagern ≤ Bauraum (deckt auch den Sektorschnitt über regionen ab, Fund 4)', async () => {
    for (const [zone] of C.ZONEN) {
      console.log(`  Bau ${zone}`);
      const bauraum = ['brust', 'ruecken', 'bauch', 'helm'].includes(zone) ? 220 : 120;
      const r = await bauen('schale', { zone, bauraum });
      for (const i of r.infos) {
        nahe(i.min[2], 0, 0.001);
        for (let k = 0; k < 3; k++) assert.ok(i.max[k] - i.min[k] <= bauraum + 0.01, zone);
      }
    }
  });
  await test('Zelle: Absage mit Feld und Abbruch vor dem Bau', async () => {
    const r = await schale.plan({ ...C.SCHALE_VORGABEN, untergrenze: 90, obergrenze: 10 });
    assert.ok(!r.ok); assert.equal(r.feld, 'obergrenze');
    const z = await figur.plan({ ...C.FIGUR_VORGABEN, halsumfang: 1 });
    assert.ok(!z.ok); assert.equal(z.feld, 'halsumfang');
    const abbruch = new AbortController(); abbruch.abort(); await assert.rejects(() => bauen('figur', {}, abbruch.signal));
  });
  // Echte Befehle ohne Electron: derselbe Erzeuger-Rahmen und dieselbe Zelle wie in der App.
  sitzung.abgeben();
  kernSetzen(kern);
  const gesehen = new Set<number>();
  const beobachtungBeenden = effect(() => { for (const h of handlesVon(zustand.value.szene)) gesehen.add(h); });
  eigentumEinrichten(() => gesehen);
  katalogAnmelden();
  grundwerkzeugeAnmelden();
  erzeugerBearbeitenAnmelden();
  erzeugerMethodenAnmelden();
  vorschauKernSetzen('wasm');
  const schlaf = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  async function warteAuf<T>(f: () => T | null | undefined | false, was: string): Promise<T> {
    const ende = Date.now() + zeitGrenze(120000);
    for (;;) {
      const wert = f();
      if (wert) return wert;
      if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (${meldung.value?.text ?? '–'})`);
      await schlaf(2);
    }
  }
  async function ruhe() {
    await schlaf(20);
    await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value && entladen.leitung.offen === 0, 'Befehl fertig');
  }
  type Koerper = Extract<SzObjekt, { art: 'koerper' }>;
  const koerperListe = () => [...zustand.value.szene.objekte.values()].filter((o): o is Koerper => o.art === 'koerper');
  async function neueSzene() {
    laden(leererZustand()); await ruhe(); gesehen.clear(); einstellen('befehlsVorgaben', {});
  }
  async function bedienen(id: string, texte: readonly SkriptAntwort[], o: Parameters<typeof starten>[1] = { quelle: 'fern' }) {
    const lauf = starten(id, o);
    try {
      for (const a of texte) {
        const f = await warteAuf(() => anforderung.value, `Frage für ${String(a)}`);
        const x = antwortAuslegen(a, f);
        assert.ok(x.ok, `${String(a)}: ${!x.ok && x.grund}`);
        assert.ok(antworten(x.antwort));
        await warteAuf(() => anforderung.value !== f || !aktiv.value, 'nächste Frage');
      }
      assert.equal((await lauf).status, 'fertig');
      await ruhe();
    } catch (e) { abbrechen(); await lauf; throw e; }
  }
  const befehlFuer = (art: string) => zellenBefehlFuer({ id: 'cosplay', mitgeliefert: true }, art);
  for (const art of ['figur', 'schale', 'schattenruestung']) {
    await test(`Befehl: ${art}-Beispiele bauen gültige Teile und sind ein Rückgängig-Schritt`, async () => {
      const id = befehlFuer(art), beispiele = befehl(id)?.skript?.beispiele;
      assert.ok(beispiele?.length);
      for (const beispiel of beispiele) {
        await neueSzene();
        await bedienen(id, beispiel.antworten);
        assert.equal(koerperListe().length, beispiel.erwartet?.neu, beispiel.ergebnis);
        for (const o of koerperListe()) {
          assert.equal(o.erzeuger?.art, `cosplay--${art}`);
          assert.equal(o.erzeuger?.plugin?.id, 'cosplay');
          const i = await kern.anfrage('info', { handle: o.handle });
          assert.ok(i.gueltig); assert.equal(i.koerper, 1); assert.ok(i.volumen > 0);
        }
        rueckgaengig(); await ruhe(); assert.equal(koerperListe().length, 0);
      }
    });
  }
  await test('Befehl: Schale bearbeiten, Projekt speichern/laden, weiterbearbeiten und rückgängig', async () => {
    await neueSzene();
    await bedienen(befehlFuer('schale'), ['teilen=aus', 'offenHinten=aus', 'fertig']);
    const alt = koerperListe()[0];
    uebernehmen('Auswahl', { szene: zustand.value.szene, auswahl: { objekte: [alt.id], teile: [] } }, true);
    await bedienen('erzeuger.bearbeiten', ['abstand=5', 'fertig'], { parameter: { id: alt.id } });
    const neu = koerperListe()[0];
    assert.equal(neu.id, alt.id); assert.deepEqual(neu.platzierung, alt.platzierung);
    assert.equal(neu.erzeuger?.parameter.abstand, 5);
    const volumen = (await kern.anfrage('info', { handle: neu.handle })).volumen;
    const { projektSchreiben, projektLesen, alsZustand } = await import('../src/app/projekt.ts');
    const datei = await projektSchreiben(zustand.peek());
    laden(alsZustand(await projektLesen(datei))); await ruhe();
    const geladen = koerperListe()[0];
    assert.equal(geladen.id, alt.id); assert.deepEqual(geladen.erzeuger, neu.erzeuger);
    nahe((await kern.anfrage('info', { handle: geladen.handle })).volumen, volumen, 0.001);
    await bedienen('erzeuger.bearbeiten', ['abstand=7', 'fertig'], { parameter: { id: geladen.id } });
    assert.equal(koerperListe()[0].erzeuger?.parameter.abstand, 7);
    assert.ok((await kern.anfrage('info', { handle: koerperListe()[0].handle })).volumen > volumen);
    rueckgaengig(); await ruhe();
    assert.equal(koerperListe()[0].erzeuger?.parameter.abstand, 5);
    nahe((await kern.anfrage('info', { handle: koerperListe()[0].handle })).volumen, volumen, 0.001);
  });
  await test('Kern: Plangelenke für „An Gliederpuppe anpassen“ sitzen auf der gebauten Figur (auf Z = 0 geschoben) – auch gebeugt (± 1 mm)', async () => {
    const { figurSkelett } = await import('../src/cosplay/anpassen.ts');
    const EINS = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const werte of [C.POSE_VORGABEN['a-pose'], C.POSE_VORGABEN.gehen, C.POSE_VORGABEN.hocke, { ellbogenLinks: 90, knieLinks: 90, huefteVorRechts: 30 }]) {
      const { bau, p, infos } = await bauen('figur', werte);
      const g = figurSkelett(p as never, EINS).punkte;
      for (const [name, gelenk] of [['Knöchel links', 'knoechel-links'], ['Knöchel rechts', 'knoechel-rechts'], ['Knie rechts', 'knie-rechts'], ['Handgelenk links', 'handgelenk-links']]) {
        const i = bau.teile.findIndex(t => t.name === name); assert.ok(i >= 0, name);
        for (let a = 0; a < 3; a++) nahe((infos[i].min[a] + infos[i].max[a]) / 2, g[gelenk][a], 1);
      }
    }
  });
  await test('Kern: Cosplay-Schattenrüstung baut alle 14 Teile gültig an der Figur und auf dem Druckbett (Z = 0)', async () => {
    const ruestung = erzeugerDef(zellenArt({ id: 'cosplay', mitgeliefert: true }, 'schattenruestung'))!;
    assert.ok(ruestung);
    for (const auslage of ['puppe', 'druckbett'] as const) {
      const r = await ruestung.plan({ ...C.RUESTUNG_VORGABEN, auswahl: 'komplett', auslage });
      if (!r.ok) assert.fail(`${r.fehler} @${r.feld}`);
      const bau = await ruestung.bauen(kern, r.plan, { signal: new AbortController().signal, cache: sitzung, belegen: () => {} });
      assert.equal(bau.teile.length, 14, auslage);
      try {
        for (const t of bau.teile) {
          const i = await kern.anfrage('info', { handle: t.handle });
          assert.ok(i.gueltig, `${auslage} ${t.name} ungültig`);
          assert.equal(i.koerper, 1, `${auslage} ${t.name} Körper=${i.koerper}`);
          assert.ok(i.volumen > 0, `${auslage} ${t.name} Volumen=${i.volumen}`);
          if (auslage === 'druckbett') nahe(i.min[2], 0, 0.5);
        }
      } finally {
        await kern.anfrage('freigeben', { handles: bau.teile.map((t: any) => t.handle) });
      }
    }
  });
  vorschauKernSetzen(null);
  beobachtungBeenden();
} finally { entladen(); await kern.anfrage('aufraeumen', { lebend: [] }); }
console.log(`${n} Cosplay-Tests grün (${nativ ? 'nativ' : 'WASM'})`);
