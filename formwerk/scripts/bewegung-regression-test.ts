// Unabhängige Gegenbeispiele zur F7-Bewegungsfreigabe, ohne CAD-Kern: Einschluss, Zwischenwinkel, Pfosten (F7 §8
// Test 20, analytisch), die drehinvariante Vorauswahl gegen eine Brute-Force-Gegenprobe aller Dreieckspaare und die
// sichere Vorausdrehung (konservatives Vorrücken) gegen dichte Abtastung.
// node scripts/bewegung-regression-test.ts
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { ExtendedTriangle } from "three-mesh-bvh";
import { bewegungPruefen, drehSchnitt, drehVorschub } from "../src/analyse/bewegung.ts";
import type { NetzQuelle } from "../src/analyse/bvh.ts";
import type { Vec3 } from "../src/kern2/protokoll.ts";
import { anwenden, drehung, einheit, kreuz, matMal, minus, mal, plus, verschiebung } from "../src/werkzeuge/mathe.ts";

// Acht Ecken und zwölf nach außen orientierte Dreiecke, selbst beschrieben.
function quader(mitte: Vec3, kante: number): NetzQuelle {
  const [x, y, z] = mitte, h = kante / 2;
  return {
    positionen: new Float32Array([
      x-h,y-h,z-h, x+h,y-h,z-h, x+h,y+h,z-h, x-h,y+h,z-h,
      x-h,y-h,z+h, x+h,y-h,z+h, x+h,y+h,z+h, x-h,y+h,z+h,
    ]),
    indizes: new Uint32Array([
      0,2,1, 0,3,2, 4,5,6, 4,6,7,
      0,1,5, 0,5,4, 3,7,6, 3,6,2,
      0,4,7, 0,7,3, 1,2,6, 1,6,5,
    ]),
    toleranz: 0,
  };
}
function zusammen(...netze: NetzQuelle[]): NetzQuelle {
  const positionen: number[] = [], indizes: number[] = [];
  for (const n of netze) {
    const versatz = positionen.length / 3;
    positionen.push(...Array.from(n.positionen));
    indizes.push(...Array.from(n.indizes, i => i + versatz));
  }
  return { positionen: Float32Array.from(positionen), indizes: Uint32Array.from(indizes), toleranz: 0 };
}
let bestanden = 0;
const fehler: string[] = [];
function test(name: string, f: () => void) {
  try { f(); bestanden++; console.log(`✓ ${name}`); }
  catch (e) { fehler.push(name); console.error(`✗ ${name}\n  ${e instanceof Error ? e.message : String(e)}`); }
}

test("Mehrteilnetz: vollständig eingeschlossene zweite Komponente verhindert Freigabe", () => {
  const grund = quader([0, 0, 0], 10);
  const klappe = zusammen(quader([20, 0, 0], 1), quader([0, 0, 0], 1));
  // Die erste Komponente liegt vollständig draußen; die zweite vollständig drin.
  // Keine Oberflächen kreuzen sich. Ein einzelner Vertex je Operand genügt nicht.
  const r = bewegungPruefen({ grund, klappe, achse: [0, 0, 0], richtung: [1, 0, 0], spalt: .35, ziel: 1 });
  assert.equal(r.frei, false, `Einschluss darf nicht frei sein: ${JSON.stringify(r)}`);
  assert.equal(r.kleinsterSpalt, 0, "Vollständig eingeschlossene Komponente hat Materialkollision");
});

test("Zwischenwinkel: echte Durchdringung darf im Gesamtintervall nicht übersprungen werden", () => {
  // F07: ≥0,95g gilt für die Druckstellung. In der Bewegung zählt tatsächliche
  // Materialkollision; Plattenkontakt bei180° ist erlaubt. Dieser Fall verlangt
  // deshalb keine durchgängige g-Fuge, sondern erfasst eine echte Durchdringung.
  // 0,01125rad liegt zwischen den nominellen Abtastwinkeln0,01 und0,0125rad.
  // Der spätere Zwischenwinkel hält den Initialabstand über0,95g, sodass die
  // Druckstellungsprüfung die Bewegung nicht schon zu Beginn ablehnen darf.
  const winkel = .01125, winkelGrad = winkel * 180 / Math.PI;
  const radius = 100, kante = .0001;
  const grund = quader([radius * Math.cos(winkel), radius * Math.sin(winkel), 0], kante);
  const klappe = quader([radius, 0, 0], kante);
  const eingabe = { grund, klappe, achse: [0, 0, 0] as Vec3, richtung: [0, 0, 1] as Vec3, spalt: 1 };
  // Analytischer Beleg: im Zwischenwinkel decken sich die Würfelmittelpunkte.
  // Beide Würfel enthalten dann dieselbe Kugel mit Radiuskante/2; ihr Schnitt
  // hat positives Volumen, unabhängig von der relativen Würfeldrehung.
  const mitte = bewegungPruefen({ ...eingabe, klappenMatrix: drehung([0, 0, 1], winkelGrad), ziel: .01 });
  assert.equal(mitte.frei, false, "Die direkt in den Zwischenwinkel versetzte Klappe durchdringt den Grund");
  assert.ok(mitte.kleinsterSpalt < 1e-6, JSON.stringify(mitte));
  const ganz = bewegungPruefen({ ...eingabe, ziel: .8 });
  assert.ok(ganz.kleinsterSpalt >= .95, `Initialabstand muss die Druckstellungsprüfung bestehen: ${JSON.stringify(ganz)}`);
  assert.equal(ganz.frei, false, `Ganzes Intervall enthält denselben Zwischenwinkel: ${JSON.stringify(ganz)}`);
});

// Quader aus Min/Max (zwölf auswärts orientierte Dreiecke)
function kiste(min: Vec3, max: Vec3): NetzQuelle {
  const m = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] as Vec3, n = quader(m, 2);
  const p = Float32Array.from(n.positionen);
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) p[i + k] = m[k] + (p[i + k] - m[k]) / 2 * (max[k] - min[k]);
  return { ...n, positionen: p };
}
test("Pfosten (F7 §8 Test 20): Platte trifft die Pfostenkante bei 180° − atan2(h, c), rückwärts frei bis −90°", () => {
  // Achse = y; die Platte liegt mit ihrer Oberseite in der Ebene durch die Achse (x 1…30, z −2…0) und klappt über +z
  // nach −x. Der Pfosten (x −c−4…−c, z 0…h) wird zuerst an seiner Ecke (−c, h) getroffen.
  for (const [h, c] of [[8, 15], [10, 10], [20, 6]]) {
    const r = bewegungPruefen({ grund: kiste([-c - 4, -3, 0], [-c, 3, h]), klappe: kiste([1, -5, -2], [30, 5, 0]), achse: [0, 0, 0], richtung: [0, -1, 0], spalt: .35, rueckwaerts: -90 });
    const soll = 180 - Math.atan2(h, c) * 180 / Math.PI;
    assert.ok(Math.abs(r.bis - soll) <= .1, `h ${h}, c ${c}: ${r.bis}° statt ${soll}°`);
    assert.equal(r.frei, false); assert.equal(r.von, -90);
  }
});

// Gegenprobe der Vorauswahl: zufällige Szenen um eine schräge Achse (koaxiale Zylinder, Kegel wie Zapfen und
// Aufnahme, Platten durch die Achse, freie Kisten), je Winkel jedes Dreieckspaar einzeln exakt geprüft.
function zufall(saat: number) { let x = saat >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32; }; }
// Mantel eines koaxialen Kegelstumpfs (offen, n Seiten) – Schnittproben betreffen nur Oberflächen
function kegel(n: number, r0: number, r1: number, a0: number, a1: number): NetzQuelle {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) { const w = 2 * Math.PI * i / n; pos.push(a0, r0 * Math.cos(w), r0 * Math.sin(w), a1, r1 * Math.cos(w), r1 * Math.sin(w)); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(2 * i, 2 * j, 2 * i + 1, 2 * j, 2 * j + 1, 2 * i + 1); }
  return { positionen: Float32Array.from(pos), indizes: Uint32Array.from(idx), toleranz: 0 };
}
function bewegt(n: NetzQuelle, m: number[]): NetzQuelle {
  const p = Float32Array.from(n.positionen);
  for (let i = 0; i < p.length; i += 3) p.set(anwenden(m as never, [p[i], p[i + 1], p[i + 2]]), i);
  return { ...n, positionen: p };
}
function bruteSchnitt(a: NetzQuelle, b: NetzQuelle, m: number[]): boolean {
  const tri = (n: NetzQuelle, t: number, mm?: number[]) => new ExtendedTriangle(...[0, 1, 2].map(k => { const j = 3 * n.indizes[3 * t + k]; const q = [n.positionen[j], n.positionen[j + 1], n.positionen[j + 2]] as Vec3; const w = mm ? anwenden(mm as never, q) : q; return new Vector3(...w); }) as [Vector3, Vector3, Vector3]);
  const ta = Array.from({ length: a.indizes.length / 3 }, (_, t) => tri(a, t)), tb = Array.from({ length: b.indizes.length / 3 }, (_, t) => tri(b, t, m));
  return ta.some(x => tb.some(y => x.intersectsTriangle(y)));
}
function szenen(saat: number, anzahl: number) {
  const z = zufall(saat), raus: { A: NetzQuelle; B: NetzQuelle; achse: Vec3; richtung: Vec3; drehsinn: number; z: () => number }[] = [];
  for (let szene = 0; szene < anzahl; szene++) {
    const ax = einheit([z() - .5, z() - .5, z() - .5] as Vec3), hilf: Vec3 = Math.abs(ax[0]) < .9 ? [1, 0, 0] : [0, 1, 0];
    const ey = einheit(kreuz(ax, hilf)), ez = kreuz(ax, ey), p0: Vec3 = [20 * z() - 10, 20 * z() - 10, 20 * z() - 10];
    const welt = matMal(verschiebung(p0), [ax[0], ax[1], ax[2], 0, ey[0], ey[1], ey[2], 0, ez[0], ez[1], ez[2], 0, 0, 0, 0, 1] as never) as number[];
    const s = .3 + .4 * z(), rk = 2 + 2 * z(), n = 12 + Math.floor(12 * z());
    const grund = zusammen(kegel(n, rk, .2 * rk, 0, .8 * rk), kegel(n + 3, rk + 2 + s, rk + 2 + s, -6, 0), kiste([-6, -1, rk + 3], [12, 1, rk + 10]), kiste([4 * z(), 6 + 4 * z(), -3], [6 + 4 * z(), 10 + 4 * z(), 3]), kiste([20, 1.5 + z(), -.5], [22, 2.5 + z(), .5]));
    const klappe = zusammen(kegel(n + 1, rk + s * Math.SQRT2, 0, s, s + rk + s * Math.SQRT2), kegel(n - 1, rk + 2, rk + 2, s, 8), kiste([s, -rk - 9, -.5], [9, -rk - 3, .5]), kiste([-5 + 4 * z(), -12 + 3 * z(), 5 * z()], [-1 + 4 * z(), -8 + 3 * z(), 3 + 5 * z()]), kiste([21, -4, -.2], [21.2, 4, .2]));
    const A = bewegt(grund, welt), B = bewegt(klappe, welt), achse = anwenden(welt as never, [0, 0, 0]), richtung = minus(anwenden(welt as never, [1, 0, 0]), achse);
    raus.push({ A, B, achse, richtung, drehsinn: z() < .5 ? 1 : -1, z });
  }
  return raus;
}
test("Sichere Vorausdrehung überspringt keinen Schnitt: dichte Abtastung bis zur Schranke (zufällige Szenen, beide Richtungen)", () => {
  let faelle = 0, weit = 0, grenzeErreicht = 0;
  for (const { A, B, achse, richtung, drehsinn, z } of szenen(20261027, 6)) {
    const schnitt = drehSchnitt({ grund: A, klappe: B, achse, richtung, drehsinn }), vorschub = drehVorschub({ grund: A, klappe: B, achse, richtung, drehsinn });
    for (let k = 0; k < 10; k++) {
      const grad = -180 + 360 * z(), ziel = grad + (z() < .5 ? 1 : -1) * (30 + 150 * z());
      if (schnitt(grad)) continue;
      const frei = vorschub(grad, ziel); faelle++;
      assert.ok(frei >= 0 && frei <= Math.abs(ziel - grad) + 1e-9, `Schranke ${frei}° außerhalb [0, ${Math.abs(ziel - grad)}]`);
      if (frei > 1) weit++;
      if (frei >= Math.abs(ziel - grad) - 1e-9) grenzeErreicht++;
      // 600 Proben im halboffenen Intervall [grad, grad ± frei): keine darf schneiden
      for (let i = 0; i < 600; i++) { const w = grad + Math.sign(ziel - grad) * frei * i / 600; assert.equal(schnitt(w), false, `Schnitt bei ${w.toFixed(4)}° innerhalb der sicheren Vorausdrehung ${frei.toFixed(4)}° ab ${grad.toFixed(4)}°`); }
    }
  }
  // Die Schranke ist nicht trivial (sonst prüfte der Test nichts) und nicht immer der Restwinkel
  assert.ok(faelle >= 30 && weit >= 10 && grenzeErreicht < faelle, `${faelle} Fälle, ${weit} über 1°, ${grenzeErreicht} bis zum Ziel`);
  console.log(`  ${faelle} Fälle, ${weit} mit Vorausdrehung über 1°, ${grenzeErreicht} bis zum Ziel frei`);
});
test("Drehinvariante Vorauswahl = Brute-Force-Gegenprobe aller Dreieckspaare (zufällige Szenen, schräge Achse)", () => {
  const z = zufall(20261026);
  let schnitte = 0, frei = 0;
  for (let szene = 0; szene < 6; szene++) {
    // Lokales System: Achse = x durch den Ursprung; danach starr in eine zufällige Weltlage.
    const ax = einheit([z() - .5, z() - .5, z() - .5] as Vec3), hilf: Vec3 = Math.abs(ax[0]) < .9 ? [1, 0, 0] : [0, 1, 0];
    const ey = einheit(kreuz(ax, hilf)), ez = kreuz(ax, ey), p0: Vec3 = [20 * z() - 10, 20 * z() - 10, 20 * z() - 10];
    const welt = matMal(verschiebung(p0), [ax[0], ax[1], ax[2], 0, ey[0], ey[1], ey[2], 0, ez[0], ez[1], ez[2], 0, 0, 0, 0, 1] as never) as number[];
    const s = .3 + .4 * z(), rk = 2 + 2 * z(), n = 12 + Math.floor(12 * z());
    // Zapfen (A) und Aufnahme (B) mit Abstand in r + a, B-Knöchel und A-Kerbe axial getrennt, Lasche gegen Platte,
    // freie Kisten, dazu eine Platte durch die Achse (voller Winkelbereich) gegen einen Stab neben der Achse.
    const grund = zusammen(kegel(n, rk, .2 * rk, 0, .8 * rk), kegel(n + 3, rk + 2 + s, rk + 2 + s, -6, 0), kiste([-6, -1, rk + 3], [12, 1, rk + 10]), kiste([4 * z(), 6 + 4 * z(), -3], [6 + 4 * z(), 10 + 4 * z(), 3]), kiste([20, 1.5 + z(), -.5], [22, 2.5 + z(), .5]));
    const klappe = zusammen(kegel(n + 1, rk + s * Math.SQRT2, 0, s, s + rk + s * Math.SQRT2), kegel(n - 1, rk + 2, rk + 2, s, 8), kiste([s, -rk - 9, -.5], [9, -rk - 3, .5]), kiste([-5 + 4 * z(), -12 + 3 * z(), 5 * z()], [-1 + 4 * z(), -8 + 3 * z(), 3 + 5 * z()]), kiste([21, -4, -.2], [21.2, 4, .2]));
    const A = bewegt(grund, welt), B = bewegt(klappe, welt), achse = anwenden(welt as never, [0, 0, 0]), richtung = minus(anwenden(welt as never, [1, 0, 0]), achse);
    const drehsinn = z() < .5 ? 1 : -1, schnitt = drehSchnitt({ grund: A, klappe: B, achse, richtung, drehsinn });
    for (let k = 0; k < 24; k++) {
      const grad = -180 + 540 * z(), m = drehung(richtung, grad * drehsinn, achse) as number[];
      const soll = bruteSchnitt(A, B, m), ist = schnitt(grad);
      assert.equal(ist, soll, `Szene ${szene}, ${grad.toFixed(3)}°: Vorauswahl ${ist}, Brute-Force ${soll}`);
      if (soll) schnitte++; else frei++;
    }
  }
  // Beide Ausgänge kommen vor – sonst prüfte der Test nichts
  assert.ok(schnitte > 10 && frei > 10, `${schnitte} Schnitte, ${frei} frei`);
  console.log(`  ${schnitte} Schnitte, ${frei} frei`);
  void mal; void plus;
});

console.log(`${bestanden}/5 Bewegungsregressionen grün.`);
if (fehler.length) process.exitCode = 1;
