// Analytische Abnahme der JSON-/WASM-Grenze, ohne UI und ohne Rust zur Laufzeit.
// Node 26: node --expose-gc scripts/loeser-test.ts
import assert from "node:assert/strict";
import { readdir, stat } from "node:fs/promises";
import { laden, loesen, ziehen, profile, versatz, ecke, erkennen } from "../src/loeser/loeser.ts";
import type { Modell, Ergebnis, Punkt, Bedingung } from "../src/loeser/typen.ts";
import { zeitBudget } from "./zeitbudget.ts";

await laden();
let anzahl = 0;
function test(name: string, pruefen: () => void) {
  const start = performance.now();
  pruefen();
  anzahl++;
  console.log(`✓ ${name} (${(performance.now() - start).toFixed(1)} ms)`);
}
const nahe = (ist: number, soll: number, toleranz = 1e-7) => assert.ok(Number.isFinite(ist) && Math.abs(ist - soll) < toleranz, `${ist} statt ${soll}`);
function punkt(id: string, x: number, y: number, fest = false): Punkt { return { id, x, y, fest }; }
function leer(): Modell { return { punkte: [], elemente: [], bedingungen: [] }; }
function gut(e: Ergebnis) { assert.equal(e.ok, true, JSON.stringify(e)); return e; }
function position(e: Ergebnis, id: string): Punkt {
  const p = e.modell.punkte.find((p) => p.id === id);
  assert.ok(p, `Punkt ${id} fehlt`);
  return p;
}
function ort(e: Ergebnis, id: string, x: number, y: number) { const p = position(e, id); nahe(p.x, x); nahe(p.y, y); }
function rechteck(breite = 40, hoehe = 20): Modell {
  return {
    punkte: [punkt("a", 0, 0, true), punkt("b", 38, 1), punkt("c", 41, 19), punkt("d", -1, 21)],
    elemente: [
      { id: "ab", typ: "linie", a: "a", b: "b" }, { id: "bc", typ: "linie", a: "b", b: "c" },
      { id: "cd", typ: "linie", a: "c", b: "d" }, { id: "da", typ: "linie", a: "d", b: "a" },
    ],
    bedingungen: [
      { id: "h1", typ: "waagrecht", l: "ab" }, { id: "h2", typ: "waagrecht", l: "cd" },
      { id: "v1", typ: "senkrecht", l: "bc" }, { id: "v2", typ: "senkrecht", l: "da" },
      { id: "breite", typ: "laenge", l: "ab", wert: breite }, { id: "hoehe", typ: "laenge", l: "bc", wert: hoehe },
    ],
  };
}
function linie(): Modell {
  return { punkte: [punkt("a", 0, 0, true), punkt("b", 10, 1)], elemente: [{ id: "l", typ: "linie", a: "a", b: "b" }], bedingungen: [] };
}

test("Rechteck 40 × 20: analytische Ecken, Freiheitsgrade und Maßänderung", () => {
  const modell = rechteck();
  const vorher = structuredClone(modell);
  const e = gut(loesen(modell));
  assert.deepEqual(modell, vorher, "Eingabemodell wird verändert");
  ort(e, "a", 0, 0); ort(e, "b", 40, 0); ort(e, "c", 40, 20); ort(e, "d", 0, 20);
  assert.equal(e.freiheitsgrade, 0);
  assert.equal(e.status, "vollbestimmt");
  assert.ok(e.elemente.every((s) => s.status === "vollbestimmt" && s.freiheitsgrade === 0));
  const geaendert = structuredClone(e.modell);
  const mass = geaendert.bedingungen.find((b) => b.id === "breite")!;
  assert.ok("wert" in mass); mass.wert = 55;
  const danach = gut(loesen(geaendert));
  ort(danach, "b", 55, 0); ort(danach, "c", 55, 20); ort(danach, "d", 0, 20);
});

test("Kreis tangential an zwei Achsen: Mittelpunkt (5,5), Radius 5", () => {
  const e = gut(loesen({
    punkte: [punkt("o", 0, 0, true), punkt("x", 30, 0, true), punkt("y", 0, 30, true), punkt("m", 7, 6)],
    elemente: [{ id: "lx", typ: "linie", a: "o", b: "x" }, { id: "ly", typ: "linie", a: "o", b: "y" }, { id: "k", typ: "kreis", mittelpunkt: "m", radius: 4 }],
    bedingungen: [{ id: "r", typ: "radius", c: "k", wert: 5 }, { id: "tx", typ: "tangential", a: "lx", b: "k" }, { id: "ty", typ: "tangential", a: "ly", b: "k" }],
  }));
  ort(e, "m", 5, 5);
  assert.equal(e.freiheitsgrade, 0);
});

test("Gleichseitiges Dreieck über gleich: Spitze (5,5√3)", () => {
  const e = gut(loesen({
    punkte: [punkt("a", 0, 0, true), punkt("b", 10, 0, true), punkt("c", 4, 8)],
    elemente: [{ id: "ab", typ: "linie", a: "a", b: "b" }, { id: "bc", typ: "linie", a: "b", b: "c" }, { id: "ca", typ: "linie", a: "c", b: "a" }],
    bedingungen: [{ id: "e1", typ: "gleich", a: "ab", b: "bc" }, { id: "e2", typ: "gleich", a: "ab", b: "ca" }],
  }));
  ort(e, "c", 5, 5 * Math.sqrt(3));
  assert.equal(e.freiheitsgrade, 0);
});

test("Bogen tangential an waagrechter Linie: analytischer Tangentialpunkt", () => {
  const e = gut(loesen({
    punkte: [punkt("m", 0, 5, true), punkt("a", 0, 0, true), punkt("b", 5, 5, true), punkt("p", -10, 1), punkt("q", 10, 1)],
    elemente: [{ id: "bogen", typ: "bogen", mittelpunkt: "m", a: "a", b: "b" }, { id: "l", typ: "linie", a: "p", b: "q" }],
    bedingungen: [{ id: "t", typ: "tangential", a: "l", b: "bogen" }, { id: "h", typ: "waagrecht", l: "l" }],
  }));
  nahe(position(e, "p").y, 0); nahe(position(e, "q").y, 0);
  ort(e, "m", 0, 5); ort(e, "a", 0, 0);
});

test("Status: offene Dreieckskette hat sechs Freiheitsgrade, drei Längen lassen drei", () => {
  const m: Modell = {
    punkte: [punkt("a", 0, 0), punkt("b", 10, 0), punkt("c", 4, 8)],
    elemente: [{ id: "ab", typ: "linie", a: "a", b: "b" }, { id: "bc", typ: "linie", a: "b", b: "c" }], bedingungen: [],
  };
  const offen = gut(loesen(m));
  assert.equal(offen.freiheitsgrade, 6); assert.equal(offen.status, "unterbestimmt");
  m.elemente.push({ id: "ca", typ: "linie", a: "c", b: "a" });
  m.bedingungen.push({ id: "d1", typ: "laenge", l: "ab", wert: 10 }, { id: "d2", typ: "laenge", l: "bc", wert: 10 }, { id: "d3", typ: "laenge", l: "ca", wert: 10 });
  assert.equal(gut(loesen(m)).freiheitsgrade, 3);
});

test("Doppelte Bedingung meldet ihre Id als überzählig", () => {
  const m = linie();
  m.bedingungen.push({ id: "h1", typ: "waagrecht", l: "l" }, { id: "h2", typ: "waagrecht", l: "l" });
  const e = gut(loesen(m));
  assert.equal(e.ueberzaehlig.length, 1);
  assert.ok(["h1", "h2"].includes(e.ueberzaehlig[0]));
});

test("Widersprüchliche Maße liefern beteiligte String-Ids und behalten Geometrie", () => {
  const m = linie();
  m.bedingungen.push({ id: "zehn", typ: "laenge", l: "l", wert: 10 }, { id: "zwanzig", typ: "laenge", l: "l", wert: 20 });
  const e = loesen(m);
  assert.equal(e.ok, false);
  assert.ok(e.fehler, "Fehlerdaten fehlen");
  assert.ok(e.widerspruechlich.some((id) => id === "zehn" || id === "zwanzig"));
  assert.ok(e.widerspruechlich.every((id) => ["zehn", "zwanzig"].includes(id)));
  assert.deepEqual(e.modell.punkte.filter((p) => p.id !== "origin"), m.punkte);
});

test("Ziehen folgt Ziel, feste Teile bleiben, Ergebnisse sind bitgleich wiederholbar", () => {
  const quelle = linie(); quelle.bedingungen.push({ id: "h", typ: "waagrecht", l: "l" });
  const m = gut(loesen(quelle)).modell;
  const e = gut(ziehen(m, "b", { x: 23.25, y: 0 }));
  const direkt = gut(ziehen(quelle, "b", { x: 23.25, y: 0 })); ort(direkt, "b", 23.25, 0);
  ort(e, "a", 0, 0); ort(e, "b", 23.25, 0);
  for (let i = 0; i < 10; i++) assert.deepEqual(ziehen(m, "b", { x: 23.25, y: 0 }), e);
});

// Paritätsfälle aus SolidCraft crates/sketch/src/tests.rs und line_circle_tests.rs.
// Nur die dort behaupteten mathematischen Invarianten werden übernommen; keine Erwartung
// wird aus der aktuellen Solver-Ausgabe gewonnen.
test("Parität 1: zero_distance_matches_coincident (freier gemeinsamer Punkt: 2 DOF)", () => {
  const m: Modell = { punkte: [punkt("p", 2, 3), punkt("q", 2, 3)], elemente: [], bedingungen: [{ id: "d", typ: "abstand", p: "p", q: "q", wert: 0 }] };
  const e = gut(loesen(m)); assert.equal(e.freiheitsgrade, 2); ort(e, "q", 2, 3);
});
test("Parität 2: zero_distance_to_line_matches_point_on_line (1 DOF)", () => {
  const m = linie(); m.punkte[1] = punkt("b", 4, 4, true); m.punkte[0] = punkt("a", 1, 1, true); m.punkte.push(punkt("p", 2, 2));
  m.bedingungen.push({ id: "d", typ: "punkt_linie_abstand", p: "p", l: "l", wert: 0 });
  const e = gut(loesen(m)); assert.equal(e.freiheitsgrade, 1); nahe(position(e, "p").x, position(e, "p").y);
});
test("Parität 3: circles_tangent_equal_concentric (gleiche Radien 10, Mittenabstand 20)", () => {
  const e = gut(loesen({
    punkte: [punkt("o", 0, 0, true), punkt("m", 12, 1), punkt("n", 3, 3)],
    elemente: [{ id: "k1", typ: "kreis", mittelpunkt: "o", radius: 5 }, { id: "k2", typ: "kreis", mittelpunkt: "m", radius: 3 }, { id: "k3", typ: "kreis", mittelpunkt: "n", radius: 2 }],
    bedingungen: [{ id: "r", typ: "radius", c: "k1", wert: 10 }, { id: "eq", typ: "gleich", a: "k1", b: "k2" }, { id: "t", typ: "tangential", a: "k1", b: "k2" }, { id: "co", typ: "konzentrisch", a: "k3", b: "k2" }],
  }));
  const m = position(e, "m"); nahe(Math.hypot(m.x, m.y), 20); const n = position(e, "n"); nahe(m.x, n.x); nahe(m.y, n.y);
  const k = e.modell.elemente.find((k) => k.id === "k2"); assert.equal(k?.typ, "kreis"); if (k?.typ === "kreis") nahe(k.radius, 10);
});
test("Parität 4: midpoint_symmetry_point_on_curve_arc (Mittelpunkt und Spiegelung)", () => {
  const m: Modell = { punkte: [punkt("a", -5, 0, true), punkt("b", 5, 0, true), punkt("p", 1, 1), punkt("u", 0, -10, true), punkt("v", 0, 10, true), punkt("s", -2, 1, true), punkt("t", 3, -1.5)], elemente: [{ id: "l", typ: "linie", a: "a", b: "b" }, { id: "axis", typ: "linie", a: "u", b: "v" }], bedingungen: [{ id: "mid", typ: "mittelpunkt", p: "p", l: "l" }, { id: "sym", typ: "symmetrisch", p: "s", q: "t", l: "axis" }] };
  const e = gut(loesen(m)); ort(e, "p", 0, 0); ort(e, "t", 2, 1);
});
test("Parität 5: a_line_to_circle_distance_places_the_circle_its_gap_from_the_line", () => {
  const m: Modell = { punkte: [punkt("a", 0, 0, true), punkt("b", 40, 0, true), punkt("m", 20, 15)], elemente: [{ id: "l", typ: "linie", a: "a", b: "b" }, { id: "k", typ: "kreis", mittelpunkt: "m", radius: 5 }], bedingungen: [{ id: "r", typ: "radius", c: "k", wert: 5 }, { id: "dx", typ: "abstand_x", p: "a", q: "m", wert: 20 }, { id: "gap", typ: "linie_kreis_abstand", l: "l", c: "k", wert: 7 }] };
  ort(gut(loesen(m)), "m", 20, 12);
  const gap = m.bedingungen[2]; assert.ok("wert" in gap); gap.wert = 0; ort(gut(loesen(m)), "m", 20, 5);
});
test("Parität 6: a_circle_below_the_line_stays_below_it", () => {
  const m: Modell = { punkte: [punkt("a", 0, 0, true), punkt("b", 40, 0, true), punkt("m", 20, -15)], elemente: [{ id: "l", typ: "linie", a: "a", b: "b" }, { id: "k", typ: "kreis", mittelpunkt: "m", radius: 5 }], bedingungen: [{ id: "r", typ: "radius", c: "k", wert: 5 }, { id: "gap", typ: "linie_kreis_abstand", l: "l", c: "k", wert: 3 }] };
  nahe(position(gut(loesen(m)), "m").y, -8);
});
test("Parität 7: line_tangent_to_circle_and_angles (30° und Länge 8)", () => {
  const m = linie(); m.punkte[1] = punkt("b", 10, 0, true); m.punkte.push(punkt("q", 10, 3)); m.elemente.push({ id: "m", typ: "linie", a: "a", b: "q" });
  m.bedingungen.push({ id: "w", typ: "winkel", a: "l", b: "m", wert: Math.PI / 6 }, { id: "len", typ: "laenge", l: "m", wert: 8 });
  ort(gut(loesen(m)), "q", 4 * Math.sqrt(3), 4);
});

test("Ungültige Referenzen, Zahlen und doppelte Ids liefern Fehlerdaten", () => {
  for (const m of [
    { ...linie(), bedingungen: [{ id: "falsch", typ: "waagrecht", l: "fehlt" } as Bedingung] },
    { ...linie(), punkte: [punkt("a", 0, 0), punkt("a", 1, 1)] },
    { ...linie(), punkte: [punkt("a", Number.NaN, 0), punkt("b", 1, 1)] },
  ]) { const e = loesen(m); assert.equal(e.ok, false); assert.ok(e.fehler); }
});

test("Profile und Versatz sind analytisch korrekt; fehlende Rundung liefert Fehlerdaten", () => {
  const m = gut(loesen(rechteck())).modell;
  const p = profile(m); assert.equal(p.ok, true, JSON.stringify(p)); assert.equal(p.profile.length, 1); nahe(p.profile[0].area, 800);
  const v = versatz(m, ["ab", "bc", "cd", "da"], 2); assert.equal(v.ok, true, JSON.stringify(v));
  const vp = profile(v.modell); assert.equal(vp.ok, true);
  assert.ok(vp.profile.some((p) => Math.abs(p.area - 576) < 1e-7), "Versatz: 36 × 16 = 576 mm² fehlt");
  // Die öffentliche SolidCraft-API bietet keine Rundung/Fase; die Hülle meldet das als Daten.
  const r = ecke(m, "b", { radius: 2 }); assert.equal(r.ok, false); assert.ok(r.fehler);
});

// ── Annahmen W1–W5 über den Löser gegen die echte Hülle. Abweichungen gleicht skizze/modell.ts aus;
// ändert sich die Hülle, schlagen diese Tests an und der Adapter kann vereinfacht werden.
function rechteckOhneMasse(): Modell {
  const m = rechteck(); m.bedingungen = m.bedingungen.filter((b) => b.typ !== "laenge"); m.punkte[0] = punkt("a", 0, 0); return m;
}
test("W1: Freiheitsgrade gesamt (Rechteck 4, Bogen 5), je Element frei/fest", () => {
  assert.equal(gut(loesen(rechteckOhneMasse())).freiheitsgrade, 4);
  const b: Modell = { punkte: [punkt("m", 0, 0), punkt("p", 10, 0), punkt("q", 0, 10)], elemente: [{ id: "k", typ: "bogen", mittelpunkt: "m", a: "p", b: "q" }], bedingungen: [] };
  assert.equal(gut(loesen(b)).freiheitsgrade, 5, "Bogen: Mitte + 2 Enden − gleicher Radius");
  const e = gut(loesen(rechteck()));
  assert.ok(e.elemente.every((x) => x.status === "vollbestimmt"));
});
test("W2: überzählig (zweites waagrecht) → ok mit ueberzaehlig; überbestimmt (Diagonale) → nicht ok; getrieben misst", () => {
  const m = rechteckOhneMasse(); m.bedingungen.push({ id: "h3", typ: "waagrecht", l: "ab" });
  const e = gut(loesen(m)); assert.deepEqual(e.ueberzaehlig, ["h3"]);
  const d = rechteck(); d.bedingungen.push({ id: "dg", typ: "abstand", p: "a", q: "c", wert: 44 });
  const x = loesen(d); assert.equal(x.ok, false); assert.ok(x.ueberzaehlig.includes("dg")); assert.ok(x.widerspruechlich.includes("dg"));
  (d.bedingungen.at(-1) as { driven?: boolean }).driven = true;
  const g = gut(loesen(d)); nahe((g.modell.bedingungen.find((b) => b.id === "dg") as { wert: number }).wert, Math.sqrt(2000));
});
test("W2-Abweichung: waagrecht + senkrecht an derselben Linie meldet die Hülle nicht – die Linie fällt zusammen", () => {
  const m = rechteckOhneMasse(); m.bedingungen.push({ id: "v3", typ: "senkrecht", l: "ab" });
  const e = loesen(m);
  if (e.ok && !e.widerspruechlich.length) {
    const a = position(e, "a"), b = position(e, "b");
    nahe(Math.hypot(b.x - a.x, b.y - a.y), 0, 1e-6); // Formwerk erkennt das als Entartung (skizze/modell.ts entartet)
  } else assert.ok(e.widerspruechlich.includes("v3"), "meldet sie es, dann mit der Id");
});
test("W3: Ziehen ist bitgleich wiederholbar", () => {
  const m = gut(loesen(rechteckOhneMasse())).modell;
  const a = ziehen(m, "c", { x: 50, y: 30 }), b = ziehen(m, "c", { x: 50, y: 30 });
  assert.deepEqual(JSON.stringify(a.modell.punkte), JSON.stringify(b.modell.punkte));
  ort(gut(a), "c", 50, 30);
});
test("W5-Abweichung: loesen rechnet den Versatz nicht nach – die Ziele sind feste Punkte", () => {
  const m = gut(loesen(rechteckOhneMasse())).modell;
  const v = gut(versatz(m, ["ab", "bc", "cd", "da"], -2));
  const ziele = v.modell.punkte.filter((p) => p.id.startsWith("l"));
  assert.equal(ziele.length, 8); assert.ok(ziele.every((p) => p.fest), "Ausgabepunkte fest");
  const w = structuredClone(v.modell); w.bedingungen.push({ id: "fa", typ: "fest", p: "a" }, { id: "br", typ: "laenge", l: "ab", wert: 50 });
  const e = gut(loesen(w));
  // assoziativ läge l1.end bei (52, −2); die Hülle lässt ihn (fast) stehen – Formwerk rechnet selbst nach (versatzNachfuehren)
  assert.ok(Math.abs(position(e, "l1.end").x - 52) > 1, `l1.end bei ${position(e, "l1.end").x}`);
});

test("Erkennung: Winkel- und Abstandstoleranzen haben überprüfbare Grenzen", () => {
  const m: Modell = {
    punkte: [punkt("a", 0, 0), punkt("b", 10, 0.01), punkt("nah", 0.02, 0.01)],
    elemente: [{ id: "l", typ: "linie", a: "a", b: "b" }], bedingungen: [],
  };
  const vorschlaege = erkennen(m, { winkel: 0.002, abstand: 0.03 });
  assert.ok(vorschlaege.some((v) => v.bedingung.typ === "waagrecht"));
  assert.ok(vorschlaege.some((v) => v.bedingung.typ === "deckungsgleich"));
  assert.equal(erkennen(m, { winkel: 0.0001, abstand: 0.001 }).length, 0);
  assert.deepEqual(erkennen(m, { winkel: 0.002, abstand: 0.03 }), vorschlaege);
});

function gross(): Modell {
  const m = leer();
  for (let i = 0; i < 100; i++) {
    const x = i * 20;
    m.punkte.push(punkt(`a${i}`, x, 0, i !== 0), punkt(`b${i}`, x + 9.9, 0.1), punkt(`m${i}`, x, 30, true));
    m.elemente.push({ id: `l${i}`, typ: "linie", a: `a${i}`, b: `b${i}` }, { id: `k${i}`, typ: "kreis", mittelpunkt: `m${i}`, radius: 4.9 });
    m.bedingungen.push({ id: `h${i}`, typ: "waagrecht", l: `l${i}` }, { id: `d${i}`, typ: "laenge", l: `l${i}`, wert: 10 }, { id: `r${i}`, typ: "radius", c: `k${i}`, wert: 5 });
  }
  return m;
}
const messwerte: Record<string, number> = {};
test("Zeit: 200 Elemente / 300 Bedingungen, Median aus 31 Durchläufen", () => {
  const m = gross(); assert.equal(m.elemente.length, 200); assert.equal(m.bedingungen.length, 300);
  for (let i = 0; i < 5; i++) gut(loesen(m));
  const geloest = gut(loesen(m)).modell;
  ort(gut(ziehen(geloest, "b0", { x: 11, y: 0 })), "b0", 11, 0);
  // robust gegen Last (scripts/zeitbudget.ts): Median aus 31, über dem Budget bis zu zweimal neu, Load > 15 → übersprungen.
  // Budget „ziehen“ 5 ms: ohne nennenswerte Last (Load 4–6, 16 Kerne) liegt der Median bei 3,4–4,5 ms – 4 ms waren zu knapp
  // gewählt; bei Load 9–14 sind es 6,0–7,5 ms, dafür sorgt der Lastfaktor (×1,8 ab der halben Kernzahl).
  messwerte.loesenMedianMs = zeitBudget("lösen (200/300)", 10, () => gut(loesen(m)), { laeufe: 31, kennzahl: "median" }).median;
  messwerte.ziehenMedianMs = zeitBudget("ziehen (200/300)", 5, () => gut(ziehen(geloest, "b0", { x: 11, y: 0 })), { laeufe: 31, kennzahl: "median" }).median;
});

// Speicherprüfung mit zwei gleich großen Batches nach einer Aufwärmphase. Die WASM-Memory
// darf nach Erreichen der Hochwassermarke nicht weiter wachsen; JS-Heap wird mit GC gemessen.
let seed = 0x5eed09;
function zufall() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; }
function zufallsmodell(): Modell {
  const m = leer(); const n = 2 + Math.floor(zufall() * 5);
  for (let i = 0; i < n; i++) {
    const x = zufall() * 200 - 100; const y = zufall() * 200 - 100; const laenge = 1 + zufall() * 20;
    m.punkte.push(punkt(`a${i}`, x, y, true), punkt(`b${i}`, x + laenge, y + zufall() - 0.5));
    m.elemente.push({ id: `l${i}`, typ: "linie", a: `a${i}`, b: `b${i}` });
    m.bedingungen.push({ id: `h${i}`, typ: "waagrecht", l: `l${i}` });
  }
  return m;
}
// Das generierte wasm-bindgen-init gibt bei erneutem Aufruf dieselben WASM-Exports zurück.
const wasmOrdner = new URL("../src/loeser/wasm/", import.meta.url);
const dateien = await readdir(wasmOrdner);
const bindung = dateien.find((f) => f.endsWith(".js") && !f.endsWith("_bg.js"));
assert.ok(bindung, "Generierte WASM-JS-Bindung fehlt");
const wasm = await (await import(new URL(bindung, wasmOrdner).href)).default();
const speicher = () => (wasm.memory as WebAssembly.Memory).buffer.byteLength;
test("Robustheit: 1000 Skizzen (Seed 0x5eed09), Lösen und Ziehen ohne Speicherwachstum", () => {
  function batch(n: number) {
    for (let i = 0; i < n; i++) {
      const m = zufallsmodell(); const e = gut(loesen(m)); const a = position(e, "a0"); const b = position(e, "b0");
      nahe(a.y, b.y); const ziel = { x: b.x + zufall() * 2, y: a.y };
      const gezogen = gut(ziehen(e.modell, "b0", ziel)); ort(gezogen, "b0", ziel.x, ziel.y); ort(gezogen, "a0", a.x, a.y);
    }
  }
  batch(100); const vorWasm = speicher(); globalThis.gc?.(); const vorHeap = process.memoryUsage().heapUsed;
  batch(500); const mitteWasm = speicher(); globalThis.gc?.(); const mitteHeap = process.memoryUsage().heapUsed;
  batch(500); const nachWasm = speicher(); globalThis.gc?.(); const nachHeap = process.memoryUsage().heapUsed;
  messwerte.wasmSpeicherVorher = vorWasm; messwerte.wasmSpeicherMitte = mitteWasm; messwerte.wasmSpeicherNachher = nachWasm;
  console.log(`  WASM ${vorWasm} → ${mitteWasm} → ${nachWasm} Bytes; JS-Heap ${vorHeap} → ${mitteHeap} → ${nachHeap} Bytes${globalThis.gc ? " (nach GC)" : " (ohne GC)"}`);
  assert.equal(nachWasm, mitteWasm, "WASM wächst im zweiten gleichartigen Batch weiter");
  if (globalThis.gc) assert.ok(nachHeap - mitteHeap < 2 * 1024 * 1024, "JS-Heap wächst nach GC um ≥ 2 MiB");
});
for (const f of dateien.filter((f) => f.endsWith(".wasm"))) {
  messwerte.wasmBytes = (await stat(new URL(f, wasmOrdner))).size;
  console.log(`WASM: ${f}, ${messwerte.wasmBytes} Bytes`);
}
console.log(`\n${anzahl} Löser-Tests bestanden. Messwerte: ${JSON.stringify(messwerte)}`);
