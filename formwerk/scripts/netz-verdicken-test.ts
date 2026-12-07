// Analytische Prüfungen der kernunabhängigen Netzverdickung (alle Maße in mm).
import assert from "node:assert/strict";
import { innengeometrieEntfernen, mindestwand, netzPruefen, verdicken, type Dreiecksnetz } from "../src/netz/verdicken.ts";

let anzahl = 0;
function test(name: string, pruefung: () => void) {
  const anfang = performance.now();
  pruefung();
  anzahl++;
  console.log(`✓ ${name} (${(performance.now() - anfang).toFixed(0)} ms)`);
}
function volumen(netz: Dreiecksnetz): number {
  let summe = 0;
  const p = netz.positions, d = netz.indices;
  for (let i = 0; i < d.length; i += 3) {
    const a = d[i] * 3, b = d[i + 1] * 3, c = d[i + 2] * 3;
    summe += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
      + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2])
      + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return summe / 6;
}
function naeherung(ist: number, soll: number, relativ = 0.03) {
  assert.ok(Math.abs(ist - soll) <= Math.abs(soll) * relativ, `${ist} statt ${soll} (Toleranz ${relativ * 100} %)`);
}
function geschlossen(netz: Dreiecksnetz) {
  const bericht = netzPruefen(netz);
  assert.equal(bericht.offeneKanten.length, 0, "keine offenen Kanten");
  assert.equal(bericht.nichtMannigfaltigeKanten.length, 0, "jede Kante gehört zu zwei Dreiecken");
  // Zusammen mit der Kantenanzahl prüft die Richtung eine konsistente Orientierung.
  const kanten = new Map<string, number>();
  for (let i = 0; i < netz.indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = netz.indices[i + j], b = netz.indices[i + (j + 1) % 3];
      assert.notEqual(a, b, "keine kollabierten Kanten");
      const schluessel = `${Math.min(a, b)},${Math.max(a, b)}`;
      kanten.set(schluessel, (kanten.get(schluessel) ?? 0) + (a < b ? 1 : -1));
    }
  }
  assert.ok([...kanten.values()].every((wert) => wert === 0), "gemeinsame Kanten gegensinnig orientiert");
  assert.ok(volumen(netz) > 0, "Normalen zeigen vom Material nach außen");
}
function kugel(radius: number, segmente = 48, ringe = 24): Dreiecksnetz {
  const punkte = [0, 0, radius], dreiecke: number[] = [];
  for (let j = 1; j < ringe; j++) {
    const breite = Math.PI * j / ringe;
    for (let i = 0; i < segmente; i++) {
      const laenge = 2 * Math.PI * i / segmente;
      punkte.push(radius * Math.sin(breite) * Math.cos(laenge), radius * Math.sin(breite) * Math.sin(laenge), radius * Math.cos(breite));
    }
  }
  const unten = punkte.length / 3;
  punkte.push(0, 0, -radius);
  const punkt = (j: number, i: number) => 1 + (j - 1) * segmente + (i % segmente);
  for (let i = 0; i < segmente; i++) {
    dreiecke.push(0, punkt(1, i), punkt(1, i + 1));
    for (let j = 1; j < ringe - 1; j++) {
      dreiecke.push(punkt(j, i), punkt(j + 1, i), punkt(j, i + 1));
      dreiecke.push(punkt(j, i + 1), punkt(j + 1, i), punkt(j + 1, i + 1));
    }
    dreiecke.push(punkt(ringe - 1, i + 1), punkt(ringe - 1, i), unten);
  }
  return { positions: new Float32Array(punkte), indices: new Uint32Array(dreiecke) };
}
function verbinden(...netze: Dreiecksnetz[]): Dreiecksnetz {
  const punkte: number[] = [], dreiecke: number[] = [];
  for (const netz of netze) {
    const versatz = punkte.length / 3;
    for (const index of netz.indices) dreiecke.push(index + versatz);
    for (const wert of netz.positions) punkte.push(wert);
  }
  return { positions: new Float32Array(punkte), indices: new Uint32Array(dreiecke) };
}
const flaeche: Dreiecksnetz = {
  positions: new Float32Array([-5, -5, 0, 5, -5, 0, 5, 5, 0, -5, 5, 0]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
};

test("Netzprüfung: offene Fläche, geschlossene Kugel, nicht-mannigfaltige Kante und Komponenten", () => {
  assert.equal(netzPruefen(flaeche).offeneKanten.length, 4);
  const aussen = kugel(6);
  assert.equal(netzPruefen(aussen).offeneKanten.length, 0);
  assert.equal(netzPruefen(verbinden(aussen, kugel(2))).komponenten.length, 2);
  const dreifach = { positions: flaeche.positions, indices: new Uint32Array([0, 1, 2, 0, 2, 3, 0, 2, 1]) };
  assert.ok(netzPruefen(dreifach).nichtMannigfaltigeKanten.length > 0);
});

test("BVH findet sich kreuzende, getrennt indizierte Dreiecke", () => {
  const kreuzung = {
    positions: new Float32Array([-2, -2, 0, 2, -2, 0, 0, 2, 0, 0, 0, -2, 0, 0, 2, 0, 3, 0]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
  };
  assert.ok(netzPruefen(kreuzung).selbstueberschneidungen.length > 0);
});

test("Offene Würfelfläche wird zur wasserdichten Schale mit analytischem Randvolumen", () => {
  const dicke = 1, radius = dicke / 2;
  const soll = 100 * dicke + 40 * Math.PI * radius ** 2 / 2 + 4 * Math.PI * radius ** 3 / 3;
  for (const richtung of ["innen", "aussen"] as const) {
    const ergebnis = verdicken(flaeche, { dicke, richtung, aufloesung: 0.125 });
    geschlossen(ergebnis);
    naeherung(volumen(ergebnis), soll);
  }
});

for (const richtung of ["innen", "aussen"] as const) {
  test(`Kugel nach ${richtung}: Schalenvolumen analytisch ±3 %, wasserdicht und orientiert`, () => {
    const radius = 6, dicke = 1;
    const soll = 4 / 3 * Math.PI * (richtung === "innen" ? radius ** 3 - (radius - dicke) ** 3 : (radius + dicke) ** 3 - radius ** 3);
    const ergebnis = verdicken(kugel(radius), { dicke, richtung, aufloesung: 0.16 });
    geschlossen(ergebnis);
    naeherung(volumen(ergebnis), soll);
  });
}

test("Innengeometrie: vollständig eingeschlossene Kugel entfernt, äußere Kugel unverändert", () => {
  const aussen = kugel(6), innen = kugel(2);
  const ergebnis = innengeometrieEntfernen(verbinden(aussen, innen));
  assert.equal(ergebnis.indices.length, aussen.indices.length);
  assert.equal(netzPruefen(ergebnis).komponenten.length, 1);
  naeherung(volumen(ergebnis), 4 / 3 * Math.PI * 6 ** 3, 0.01);
  geschlossen(ergebnis);
});

test("Mindestwand einer bekannten Kugelschale: radiale Dicke 1 mm", () => {
  const aussen = kugel(6), innen = kugel(5);
  for (let i = 0; i < innen.indices.length; i += 3) {
    const erster = innen.indices[i];
    innen.indices[i] = innen.indices[i + 1];
    innen.indices[i + 1] = erster;
  }
  const schale = verbinden(aussen, innen);
  const bericht = mindestwand(schale, 1.1);
  naeherung(bericht.minimum, 1, 0.03);
  assert.ok(bericht.stellen.length > 0, "Wand unter 1,1 mm markiert");
  assert.equal(mindestwand(schale, 0.9).stellen.length, 0, "keine Wand unter 0,9 mm");
});

test("Zu großes Gitter und ungültige Verdickungsparameter brechen verständlich ab", () => {
  assert.throws(() => verdicken(flaeche, { dicke: 1, richtung: "innen", aufloesung: 0.001 }), /Gitter|256/);
  for (const aufloesung of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => verdicken(flaeche, { dicke: 1, richtung: "innen", aufloesung }));
  }
  assert.throws(() => verdicken(flaeche, { dicke: 0, richtung: "innen", aufloesung: 0.2 }));
});
test("Diagnose einer Dreieckssuppe verwendet Originalpunktnummern für die Randkanten", () => {
  const suppe: Dreiecksnetz = {
    positions: new Float32Array([-5, -5, 0, 5, -5, 0, 5, 5, 0, -5, -5, 0, 5, 5, 0, -5, 5, 0]),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
  };
  const punktname = (index: number) => {
    assert.ok(Number.isInteger(index) && index >= 0 && index < suppe.positions.length / 3);
    return Array.from(suppe.positions.slice(index * 3, index * 3 + 3)).join(",");
  };
  const kantenname = (a: string, b: string) => [a, b].sort().join(";");
  const erwartet = new Set([
    kantenname("-5,-5,0", "5,-5,0"), kantenname("5,-5,0", "5,5,0"),
    kantenname("5,5,0", "-5,5,0"), kantenname("-5,5,0", "-5,-5,0"),
  ]);
  const bericht = netzPruefen(suppe);
  assert.equal(bericht.offeneKanten.length, 4);
  assert.deepEqual(new Set(bericht.offeneKanten.map(([a, b]) => kantenname(punktname(a), punktname(b)))), erwartet);
});

test("Innengeometrie erhält berührende und sich überschneidende Komponenten", () => {
  const aussen = kugel(6);
  for (const versatz of [4, 5]) {
    const innen = kugel(2);
    for (let i = 0; i < innen.positions.length; i += 3) innen.positions[i] += versatz;
    const eingang = verbinden(aussen, innen);
    const ergebnis = innengeometrieEntfernen(eingang);
    assert.equal(ergebnis.indices.length, eingang.indices.length, `Kugelmittelpunkt x=${versatz}: beide Komponenten erhalten`);
  }
});

test("Fehlerhafte Koordinaten, Indizes und unvollständige Dreiecke werden deutsch gemeldet", () => {
  const unendlich = { positions: flaeche.positions.slice(), indices: flaeche.indices.slice() };
  unendlich.positions[0] = Number.POSITIVE_INFINITY;
  const nan = { positions: flaeche.positions.slice(), indices: flaeche.indices.slice() };
  nan.positions[0] = Number.NaN;
  for (const eingang of [unendlich, nan]) {
    assert.throws(() => netzPruefen(eingang), /Koordinaten.*endlich/);
  }
  assert.throws(() => netzPruefen({ positions: flaeche.positions, indices: new Uint32Array([0, 1, 4]) }), /Punktindex.*außerhalb/);
  assert.throws(() => netzPruefen({ positions: flaeche.positions, indices: new Uint32Array([0, 1]) }), /vollständige Dreiecke/);
});

test("Große Koordinaten mit zu feiner Auflösung werden vor Präzisionsverlust abgelehnt", () => {
  const verschoben = { positions: flaeche.positions.slice(), indices: flaeche.indices.slice() };
  for (let i = 0; i < verschoben.positions.length; i += 3) verschoben.positions[i] += 1_000_000;
  assert.throws(() => verdicken(verschoben, { dicke: 1, richtung: "innen", aufloesung: 0.125 }), /Koordinaten.*Auflösung.*groß/);
});

test("Mindestwand ohne Gegenfläche liefert Infinity und keine dünne Stelle", () => {
  const bericht = mindestwand(flaeche, 1);
  assert.equal(bericht.minimum, Infinity);
  assert.deepEqual(bericht.stellen, []);
});

// ── Mindestwand: bekannte Wände, Knicke, echte dünne Stellen (Sollwerte analytisch) ─────────────────────────────
// Quader mit Ecke o und Größe g, Windung nach außen
function quader(o: number[], g: number[], umgedreht = false): Dreiecksnetz {
  const P = (x: number, y: number, z: number) => [o[0] + x * g[0], o[1] + y * g[1], o[2] + z * g[2]];
  const q = (a: number[], b: number[], c: number[], d: number[]) => umgedreht ? [...a, ...c, ...b, ...a, ...d, ...c] : [...a, ...b, ...c, ...a, ...c, ...d];
  const s = [
    ...q(P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)), ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)),
    ...q(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)), ...q(P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)),
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), ...q(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)),
  ];
  return { positions: new Float32Array(s), indices: Uint32Array.from({ length: s.length / 3 }, (_, i) => i) };
}
// Dreieckssuppe: dicht nach dem Verschweißen, Windung nach außen (Volumen positiv)
function dichteSuppe(n: Dreiecksnetz) {
  const d = netzPruefen(n, { ueberschneidungen: false });
  assert.equal(d.offeneKanten.length + d.nichtMannigfaltigeKanten.length, 0, "dicht");
  assert.ok(volumen(n) > 0, "Windung nach außen");
}
function zusammen(...teile: Dreiecksnetz[]): Dreiecksnetz {
  const p: number[] = [], ix: number[] = [];
  for (const t of teile) { const b = p.length / 3; p.push(...t.positions); ix.push(...Array.from(t.indices, (i) => i + b)); }
  return { positions: new Float32Array(p), indices: new Uint32Array(ix) };
}
// Geknickte, geschlossene Platte (Dicke w, Schenkel je L, Tiefe T in Y): Mittellinie zweier Schenkel mit Öffnungswinkel
// `winkel` (Grad) zwischen ihnen, Gehrung am Knick. Jede Zelle (Querschnittsviereck × Tiefe) ist konvex; jede Fläche
// zeigt von der Mitte ihrer Zelle weg. Die Schenkel sind in je `n` Zellen geteilt.
function knickPlatte(winkel: number, w = 2, L = 30, T = 30, n = 6): Dreiecksnetz {
  const a = (winkel * Math.PI) / 180, r1 = [-1, 0], r2 = [-Math.cos(a), Math.sin(a)]; // Schenkel vom Knick (0,0) weg in XZ
  const mitte: number[][] = [];
  for (let i = n; i > 0; i--) mitte.push([(r1[0] * L * i) / n, (r1[1] * L * i) / n]);
  mitte.push([0, 0]);
  for (let i = 1; i <= n; i++) mitte.push([(r2[0] * L * i) / n, (r2[1] * L * i) / n]);
  const nrm = (v: number[]) => { const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l]; };
  const seite = (d: number[]) => [-d[1], d[0]]; // links der Laufrichtung
  const versatz = mitte.map((m, i) => {
    const vor = nrm(i > 0 ? [m[0] - mitte[i - 1][0], m[1] - mitte[i - 1][1]] : [mitte[1][0] - m[0], mitte[1][1] - m[1]]);
    const nach = nrm(i < mitte.length - 1 ? [mitte[i + 1][0] - m[0], mitte[i + 1][1] - m[1]] : vor);
    const s1 = seite(vor), s2 = seite(nach), g = nrm([s1[0] + s2[0], s1[1] + s2[1]]), f = w / 2 / (g[0] * s1[0] + g[1] * s1[1]);
    return [g[0] * f, g[1] * f];
  });
  const o = mitte.map((m, i) => [m[0] + versatz[i][0], m[1] + versatz[i][1]]), u = mitte.map((m, i) => [m[0] - versatz[i][0], m[1] - versatz[i][1]]);
  const P = (q: number[], y: number) => [q[0], y, q[1]];
  const s: number[] = [];
  const flaeche = (pkt: number[][], innen: number[]) => {
    const [A, B, C] = pkt, nn = [(B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]), (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]), (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])];
    const weg = nn[0] * (A[0] - innen[0]) + nn[1] * (A[1] - innen[1]) + nn[2] * (A[2] - innen[2]) > 0;
    const v = weg ? pkt : [pkt[0], pkt[3], pkt[2], pkt[1]];
    s.push(...v[0], ...v[1], ...v[2], ...v[0], ...v[2], ...v[3]);
  };
  for (let i = 0; i < mitte.length - 1; i++) {
    const z = [(o[i][0] + o[i + 1][0] + u[i][0] + u[i + 1][0]) / 4, T / 2, (o[i][1] + o[i + 1][1] + u[i][1] + u[i + 1][1]) / 4];
    const quer = [o[i], o[i + 1], u[i + 1], u[i]];
    flaeche(quer.map((q) => P(q, 0)), z);
    flaeche(quer.map((q) => P(q, T)), z);
    flaeche([P(o[i], 0), P(o[i + 1], 0), P(o[i + 1], T), P(o[i], T)], z);
    flaeche([P(u[i], 0), P(u[i + 1], 0), P(u[i + 1], T), P(u[i], T)], z);
    if (i === 0) flaeche([P(o[0], 0), P(u[0], 0), P(u[0], T), P(o[0], T)], z);
    if (i === mitte.length - 2) flaeche([P(o[i + 1], 0), P(u[i + 1], 0), P(u[i + 1], T), P(o[i + 1], T)], z);
  }
  return { positions: new Float32Array(s), indices: Uint32Array.from({ length: s.length / 3 }, (_, i) => i) };
}

test("Mindestwand: Platte 30 × 30 × 2 → überall 2 mm (Minimum, 1-%-Perzentil), kein Flächenanteil unter 1,2, Lage der dünnsten Stelle auf der Platte", () => {
  const b = mindestwand(quader([0, 0, 0], [30, 30, 2]), 1.2);
  naeherung(b.minimum, 2, 1e-6);
  naeherung(b.perzentil1, 2, 1e-6);
  assert.equal(b.anteilUnter, 0);
  assert.equal(b.ungueltig, 0);
  assert.equal(b.gemessen, 12);
  assert.ok(b.duennsteStelle && b.duennsteStelle.every((v, a) => v >= 0 && v <= [30, 30, 2][a]), JSON.stringify(b.duennsteStelle));
});

test("Mindestwand: Würfelschale 20 mit Hohlraum 16 → Wand 2 mm an Außen- und Innenseite", () => {
  const schale = zusammen(quader([0, 0, 0], [20, 20, 20]), quader([2, 2, 2], [16, 16, 16], true));
  dichteSuppe(schale);
  const b = mindestwand(schale, 1.2);
  naeherung(b.minimum, 2, 1e-6);
  naeherung(b.perzentil1, 2, 1e-6);
  assert.equal(b.anteilUnter, 0);
  assert.equal(b.ungueltig, 0);
});

test("Mindestwand: geknickte Platte 2 mm (Öffnung 30°/60°/90°/150°) – am Knick trifft der Strahl nicht die Nachbarfläche; nur die echte Spitze bei 30° ist dünner", () => {
  // Bei 30° Öffnung laufen die Außenflächen in einer 30°-Spitze zusammen (Gehrung): Ein Punkt der Außenfläche im Abstand x
  // von der Spitze liegt x · tan 30° vor der anderen Außenfläche – echte, dünnere Wand. Die erste Zelle ist 5 + 1/tan 15° lang,
  // ihre Dreiecksschwerpunkte liegen bei x = (5 + 1/tan 15°)/3 → 1,680 mm. Ab 60° ist x · tan w überall > 2.
  for (const w of [30, 60, 90, 150]) {
    const k = knickPlatte(w);
    dichteSuppe(k);
    const b = mindestwand(k, 1.2);
    const soll = w === 30 ? ((5 + 1 / Math.tan(Math.PI / 12)) / 3) * Math.tan(Math.PI / 6) : 2;
    naeherung(b.minimum, soll, 1e-4);
    assert.equal(b.anteilUnter, 0, `Knick ${w}°`);
    assert.equal(b.ungueltig, 0, `Knick ${w}°`);
    if (w === 30) assert.ok(Math.abs(b.duennsteStelle![2]) < 2 && Math.abs(b.duennsteStelle![0]) < 4, `Spitze: ${b.duennsteStelle}`);
  }
});

test("Mindestwand: echte Lamelle 0,5 mm wird gefunden – Minimum, Perzentil, Flächenanteil und Lage stimmen", () => {
  // Block 20 × 20 × 4 (Wand 4) und daneben eine Lamelle 10 × 10 × 0,5 bei z = 10
  const teil = zusammen(quader([0, 0, 0], [20, 20, 4]), quader([30, 0, 10], [10, 10, 0.5]));
  const b = mindestwand(teil, 1.2);
  naeherung(b.minimum, 0.5, 1e-5);
  naeherung(b.perzentil1, 0.5, 1e-5);
  // dünn sind nur die beiden großen Lamellenflächen: 200 von 800 + 320 + 200 + 20 = 1 340 mm²
  naeherung(b.anteilUnter, 200 / 1340, 1e-4);
  assert.equal(b.stellen.length, 4);
  const p = b.duennsteStelle!;
  assert.ok(p[0] >= 30 && p[0] <= 40 && p[1] >= 0 && p[1] <= 10 && Math.abs(p[2] - 10.25) <= 0.26, `Lage ${p}`);
});

test("Mindestwand: falsch herum gewundene Fläche vor einem Spalt zählt als ungültig, nicht als 0,3-mm-Wand", () => {
  // Platte 20 × 20 × 2, die Deckfläche (z = 2) falsch herum; 0,3 mm darüber ein zweiter Block
  const platte = quader([0, 0, 0], [20, 20, 2]);
  const ix = platte.indices; // Dreiecke 2 und 3 = Deckfläche
  for (const t of [2, 3]) { const x = ix[3 * t + 1]; ix[3 * t + 1] = ix[3 * t + 2]; ix[3 * t + 2] = x; }
  const b = mindestwand(zusammen(platte, quader([0, 0, 2.3], [20, 20, 5])), 1.2);
  // ungültig: die beiden Deckdreiecke (Strahl tritt in den Block ein) und die beiden Bodendreiecke (ihr Strahl verlässt
  // die Platte durch die falsch gewundene Deckfläche – nach deren Windung ein Eintritt)
  assert.equal(b.ungueltig, 4);
  assert.ok(b.minimum >= 2 - 1e-6, `dünnste ${b.minimum} (vorher wurde der Spalt 0,3 gemessen)`);
  assert.equal(b.stellen.length, 0);
});

// Lamelle mit Dicke w (Z) und Kante L (X, Y) um den Ursprung, Ober- und Unterseite in n × n Felder geteilt (Messstellen
// dicht an dicht; die Seiten bleiben grob – für die Messung muss das Netz nicht verschweißt dicht sein)
function lamelle(w: number, L: number, n: number): Dreiecksnetz {
  const s: number[] = [], h = L / 2, z0 = -w / 2, z1 = w / 2;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x0 = -h + (L * i) / n, x1 = -h + (L * (i + 1)) / n, y0 = -h + (L * j) / n, y1 = -h + (L * (j + 1)) / n;
    s.push(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y0, z1, x1, y1, z1, x0, y1, z1); // oben, Normale +Z
    s.push(x0, y0, z0, x1, y1, z0, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0); // unten, Normale −Z
  }
  const seiten = quader([-h, -h, z0], [L, L, w]);
  const p = Array.from(seiten.positions).slice(4 * 9); // ohne Boden und Deckel (die ersten vier Dreiecke)
  return zusammen({ positions: new Float32Array(s), indices: Uint32Array.from({ length: s.length / 3 }, (_, i) => i) }, { positions: new Float32Array(p), indices: Uint32Array.from({ length: p.length / 3 }, (_, i) => i) });
}
test("Mindestwand: zwei sich kreuzende Lamellen 0,5 mm (45°) – verdeckte Stellen werden eigens gemessen und finden die 0,5 mm", () => {
  // A waagrecht, B um 45° um Y gedreht; beide 0,5 dick, 20 × 20, durchdringen sich längs der Y-Achse. Ein Strahl von A
  // dicht neben B tritt zuerst in B ein (früher nur „ungültig“), verlässt A aber nach 0,5 mm: das ist A's Wand.
  const a = lamelle(0.5, 20, 40), b0 = lamelle(0.5, 20, 40);
  const c = Math.SQRT1_2, pb = b0.positions.slice();
  for (let i = 0; i < pb.length; i += 3) { const x = pb[i], z = pb[i + 2]; pb[i] = c * x + c * z; pb[i + 2] = -c * x + c * z; }
  const teil = zusammen(a, { positions: pb, indices: b0.indices });
  const allein = mindestwand(a, 1.2);
  assert.equal(allein.ungueltig, 0);
  naeherung(allein.minimum, 0.5, 1e-5);
  const m = mindestwand(teil, 1.2);
  assert.ok(m.ungueltig > 0, "es gibt verdeckte Stellen");
  naeherung(m.verdecktMinimum, 0.5, 1e-4);
  // fast alle verdeckten Stellen liegen unter 1,2 – nur die schmalen Stirnseiten messen quer durch die Lamelle (20 mm)
  assert.ok(m.verdecktUnter > 0.95 * m.ungueltig && m.verdecktUnter < m.ungueltig, `${m.verdecktUnter} von ${m.ungueltig}`);
  const p = m.verdeckteStelle!;
  assert.ok(Math.abs(p[1]) <= 10 && Math.hypot(p[0], p[2]) < 2, `Lage nahe der Kreuzung: ${p}`);
  // Ohne Durchdringung gibt es keine verdeckten Stellen
  assert.deepEqual([allein.verdecktMinimum, allein.verdeckteStelle, allein.verdecktUnter], [Infinity, null, 0]);
});

test("Mindestwand: verdeckte Stelle misst die Wand des eigenen Teils, nicht die Sehne durch ein eindringendes Teil", () => {
  // Block A 20 × 20 × 2 (z 0…2), darin eine dünne Platte B 30 × 12 × 0,2 bei z 1,7…1,9, die seitlich aus A herausragt.
  // Ein Strahl von A's Oberseite nach unten tritt zuerst in B ein (verdeckt), verlässt B nach 0,3 mm, A aber erst nach
  // 2 mm. Gemeldet wird A's Wand (2), nicht die Sehne durch B (0,3) – früher ein Fehlalarm unter der Mindestwand 1.
  const a = quader([-10, -10, 0], [20, 20, 2]), b = quader([-15, -6, 1.7], [30, 12, 0.2]);
  const m = mindestwand(zusammen(a, b), 1);
  assert.ok(m.ungueltig > 0, "es gibt verdeckte Stellen");
  naeherung(m.verdecktMinimum, 2, 1e-5);
  assert.equal(m.verdecktUnter, 0, "keine dünne verdeckte Stelle");
  naeherung(m.minimum, 0.2, 1e-4); // B selbst ist dünn und wird regulär gemessen
});

console.log(`${anzahl} Netzverdickungs-Prüfungen bestanden.`);
