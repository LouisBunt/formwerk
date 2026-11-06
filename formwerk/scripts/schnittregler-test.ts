// Schnittregler (F14 B5), rein ohne Kern: Bereich aus Hüllen, Klemmen, Rasten, Regler-Lage und -Stand (ganz oben = aus),
// Tastenschritte, Eingabe, Treffer-Filter und Griffe über dem Schnitt, Strahl auf die Schnittfläche, Dichtheit von
// Netzen für den Deckel, Ein/Aus.
//   node scripts/schnittregler-test.ts
import assert from "node:assert/strict";
import {
  bereichAusHuellen, ersterUnterhalb, griffSichtbar, netzGeschlossen, oberhalb, reglerEnde, reglerLage, reglerSchritt, reglerStand, schnittAus, schnittEingabe, schnittEinAus, schnittKlemmen,
  schnittMitBereich, schnittRasten, schnittText, strahlAufSchnitt, type SchnittBereich, type SchnittStand,
} from "../src/app/ansicht/schnitt.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  f();
  n++;
  console.log(`✓ ${name}`);
};
const nah = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const B: SchnittBereich = { zMin: 0, zMax: 32 };

test("Bereich aus den Hüllen aller sichtbaren Körper; leer oder unendlich → null", () => {
  assert.equal(bereichAusHuellen([]), null);
  assert.deepEqual(bereichAusHuellen([{ min: [0, 0, 2], max: [1, 1, 10] }, { min: [0, 0, -3], max: [1, 1, 7] }]), { zMin: -3, zMax: 10 });
  assert.equal(bereichAusHuellen([{ min: [0, 0, Infinity], max: [0, 0, -Infinity] }]), null);
  assert.deepEqual(bereichAusHuellen([{ min: [0, 0, -9.5367431640625e-7], max: [0, 0, 20.000001907348633] }]), { zMin: 0, zMax: 20 }, "Float32-Ecken der Anzeige werden glatt");
});

test("Klemmen und Rasten (Fangschritt, ⇧ = 0,1 mm)", () => {
  assert.equal(schnittKlemmen(-5, B), 0);
  assert.equal(schnittKlemmen(99, B), 32);
  assert.equal(schnittKlemmen(7, B), 7);
  assert.equal(schnittRasten(7.4, 1), 7);
  assert.equal(schnittRasten(7.5, 1), 8);
  assert.equal(schnittRasten(7.46, 1, true), 7.5);
  assert.equal(schnittRasten(7.46, 10), 10);
  assert.equal(schnittRasten(7.46, 0), 7.46, "ohne Schritt bleibt der Wert");
  assert.ok(!Object.is(schnittRasten(-0.2, 1), -0));
});

test("Regler: Lage 1 = oben = aus; Stand zur Lage rastet; ganz oben und auf zMax gerastet = aus", () => {
  assert.equal(reglerLage({ an: false, z: 5 }, B), 1);
  nah(reglerLage({ an: true, z: 16 }, B), 0.5);
  nah(reglerLage({ an: true, z: 0 }, B), 0);
  assert.deepEqual(reglerStand(1, B, 1), { an: false, z: 32 });
  assert.deepEqual(reglerStand(0.5, B, 1), { an: true, z: 16 });
  assert.deepEqual(reglerStand(0, B, 1), { an: true, z: 0 });
  assert.deepEqual(reglerStand(0.5, B, 10), { an: true, z: 20 }, "Fangschritt 10 mm: 16 → 20");
  assert.deepEqual(reglerStand(0.9996, B, 1), { an: false, z: 32 }, "auf zMax gerastet ist aus");
  assert.deepEqual(reglerStand(0.505, B, 1, true), { an: true, z: 16.2 }, "⇧ rastet auf 0,1");
  // keine Spanne (alles auf einer Höhe): nur aus
  assert.deepEqual(reglerStand(0.3, { zMin: 5, zMax: 5 }, 1), { an: false, z: 5 });
});

test("Tastenschritte: runter aus „aus“ beginnt unter zMax, hoch über zMax = aus", () => {
  assert.deepEqual(reglerSchritt({ an: false, z: 32 }, B, -1, 1), { an: true, z: 31 });
  assert.deepEqual(reglerSchritt({ an: false, z: 32 }, B, 1, 1), { an: false, z: 32 }, "aus bleibt aus");
  assert.deepEqual(reglerSchritt({ an: true, z: 31 }, B, 1, 1), { an: false, z: 32 }, "oben hinaus = aus");
  assert.deepEqual(reglerSchritt({ an: true, z: 10 }, B, -1, 1), { an: true, z: 9 });
  assert.deepEqual(reglerSchritt({ an: true, z: 10 }, B, 1, 1), { an: true, z: 11 });
  assert.deepEqual(reglerSchritt({ an: true, z: 10 }, B, 1, 5), { an: true, z: 15 }, "auf das Raster, nicht +5");
  assert.deepEqual(reglerSchritt({ an: true, z: 10 }, B, 1, 1, true), { an: true, z: 10.1 }, "⇧ = 0,1");
  assert.deepEqual(reglerSchritt({ an: true, z: 0 }, B, -1, 1), { an: true, z: 0 }, "unten bleibt");
  assert.deepEqual(reglerSchritt({ an: false, z: 30 }, { zMin: 0, zMax: 30 }, -1, 10), { an: true, z: 20 });
});

test("Szene ändert sich: Stand wird in den neuen Bereich geklemmt, leere Szene → aus, derselbe Stand bleibt identisch", () => {
  const s: SchnittStand = { an: true, z: 20 };
  assert.equal(schnittMitBereich(s, B), s, "nichts zu tun: dasselbe Objekt");
  assert.deepEqual(schnittMitBereich(s, { zMin: 0, zMax: 12 }), { an: false, z: 12 }, "Modell wurde niedriger als der Schnitt: aus");
  assert.deepEqual(schnittMitBereich({ an: true, z: 2 }, { zMin: 5, zMax: 12 }), { an: true, z: 5 });
  assert.deepEqual(schnittMitBereich(s, null), { an: false, z: 20 });
  const aus: SchnittStand = { an: false, z: 3 };
  assert.equal(schnittMitBereich(aus, null), aus);
  assert.deepEqual(schnittAus(B), { an: false, z: 32 });
});

test("Ein/Aus (Menü, Suche): neuer Schnitt bei der letzten Höhe oder auf halber Höhe, leere Szene bleibt aus", () => {
  assert.deepEqual(schnittEinAus({ an: false, z: 0 }, B, 1), { an: true, z: 16 });
  assert.deepEqual(schnittEinAus({ an: false, z: 7 }, B, 1), { an: true, z: 7 });
  assert.deepEqual(schnittEinAus({ an: true, z: 7 }, B, 1), { an: false, z: 7 });
  const leer: SchnittStand = { an: false, z: 0 };
  assert.equal(schnittEinAus(leer, null, 1), leer);
});

test("Eingabe im Etikett: Komma, Punkt, „mm“; Unsinn → null", () => {
  assert.equal(schnittEingabe("18"), 18);
  assert.equal(schnittEingabe(" 18,5 "), 18.5);
  assert.equal(schnittEingabe("18.5 mm"), 18.5);
  assert.equal(schnittEingabe("-2"), -2);
  for (const t of ["", "abc", "1,2,3", "5 cm"]) assert.equal(schnittEingabe(t), null, t);
});

test("Texte: „Schnitt bei Z = 18,0 mm“, Reglerenden ohne Nachkommastellen bei Ganzzahlen", () => {
  assert.equal(schnittText(18), "Schnitt bei Z = 18,0 mm");
  assert.equal(schnittText(18.5), "Schnitt bei Z = 18,5 mm");
  assert.equal(reglerEnde(32), "32");
  assert.equal(reglerEnde(0), "0");
  assert.equal(reglerEnde(12.5), "12,5");
});

test("Treffer über dem Schnitt werden übergangen, der nächste gilt; ohne Schnitt nie", () => {
  assert.equal(oberhalb(null, 100), false);
  assert.equal(oberhalb(10, 10), false, "genau auf der Ebene gilt noch");
  assert.equal(oberhalb(10, 10.001), true);
  const t = [{ p: [0, 0, 20] as [number, number, number], id: "oben" }, { p: [0, 0, 12] as [number, number, number], id: "auch oben" }, { p: [0, 0, 5] as [number, number, number], id: "unten" }];
  assert.equal(ersterUnterhalb(t, 10)?.id, "unten");
  assert.equal(ersterUnterhalb(t, null)?.id, "oben");
  assert.equal(ersterUnterhalb(t, 2), null);
});

test("Griffe und Maß-Etiketten über dem Schnitt sind aus", () => {
  assert.equal(griffSichtbar(null, 50), true);
  assert.equal(griffSichtbar(10, 10), true);
  assert.equal(griffSichtbar(10, 11), false);
});

test("Strahl auf die Schnittfläche: nur von oben, nur vorwärts", () => {
  const k = strahlAufSchnitt([0, 0, 100], [0, 0, -1], 10)!;
  nah(k.t, 90);
  assert.deepEqual(k.p, [0, 0, 10]);
  const schraeg = strahlAufSchnitt([0, 0, 50], [1, 0, -1], 10)!;
  nah(schraeg.p[0], 40);
  assert.equal(strahlAufSchnitt([0, 0, 100], [0, 0, 1], 10), null, "von unten nach oben: nein");
  assert.equal(strahlAufSchnitt([0, 0, 5], [0, 0, -1], 10), null, "Ursprung schon unter dem Schnitt");
  assert.equal(strahlAufSchnitt([0, 0, 100], [1, 0, 0], 10), null, "waagrecht");
});

// Würfel 0..10 mit je Fläche eigenen Ecken (wie der Kern), Dreiecke nach außen
function wuerfel(offen = false, doppelt = false) {
  const pos: number[] = [];
  const idx: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    const o = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  quad([0, 0, 0], [0, 10, 0], [10, 10, 0], [10, 0, 0]); // unten
  if (!offen) quad([0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]); // oben
  quad([0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]); // vorn
  quad([10, 0, 0], [10, 10, 0], [10, 10, 10], [10, 0, 10]); // rechts
  quad([10, 10, 0], [0, 10, 0], [0, 10, 10], [10, 10, 10]); // hinten
  quad([0, 10, 0], [0, 0, 0], [0, 0, 10], [0, 10, 10]); // links
  if (doppelt) quad([0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]); // zweite Oberseite: Kante dreifach
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

test("Netz geschlossen? Würfel mit eigenen Ecken ja; ohne Deckel, mit doppelter Fläche, leer, zu groß: nein", () => {
  const w = wuerfel();
  assert.equal(netzGeschlossen(w.pos, w.idx), true);
  const o = wuerfel(true);
  assert.equal(netzGeschlossen(o.pos, o.idx), false, "offene Oberseite");
  const d = wuerfel(false, true);
  assert.equal(netzGeschlossen(d.pos, d.idx), false, "Kante mit vier Dreiecken");
  assert.equal(netzGeschlossen(new Float32Array(), new Uint32Array()), false);
  assert.equal(netzGeschlossen(w.pos, w.idx, 5), false, "über der Grenze");
  // falsch herum gewickelt (ein Dreieck gedreht): Kanten nicht gegenläufig
  const k = Uint32Array.from(w.idx);
  [k[1], k[2]] = [k[2], k[1]];
  assert.equal(netzGeschlossen(w.pos, k), false);
});

// Neu/Öffnen (zustand.laden) schaltet den Schnitt aus – er gehört zur Sitzung, nicht zum Projekt
const app = await import("../src/app/zustand.ts");
const { schnitt } = await import("../src/app/ansicht/schnitt.ts");
test("Neu/Öffnen setzt den Schnitt zurück (Sitzung, nicht im Projekt)", () => {
  schnitt.value = { an: true, z: 12 };
  app.neu();
  assert.equal(schnitt.value.an, false);
  assert.equal(schnitt.value.z, 12, "die letzte Höhe bleibt als Vorschlag");
});

console.log(`\nAlle ${n} Schnittregler-Tests bestanden.`);
process.exit(0);
