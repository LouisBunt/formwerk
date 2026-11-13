// Frei anordnbare Panels (1.0): Layout-Modell (src/app/ui/panels.ts) und Migration des Fachs `layout` (leisten.ts v1 → v2 → v3).
//   node scripts/panels-test.ts
import assert from "node:assert/strict";
import { einstellungenLesen } from "../src/daten/schema.ts";
import { anordnung, ANORDNUNGEN, LAYOUT_VERSION, layoutFach, panelsRoh, reiterGemerkt, vorschlaegePassend } from "../src/app/ui/leisten.ts";
import {
  ANSICHT_MIN,
  anteileSetzen,
  einklappen,
  entfernen,
  type Geo,
  GRUPPE_MIN,
  istOffen,
  layoutLesen,
  nachVorn,
  oeffnen,
  PANELS,
  type PanelLayout,
  platzVon,
  rasterMitPanels,
  rasterWerte,
  reiterWaehlen,
  schliessen,
  zielVon,
  SCHWEBE_MIN,
  schwebeSetzen,
  SEITE_MIN,
  sichtbar,
  standardGroessen,
  standardLayout,
  trennerZiehen,
  umschalten,
  verschieben,
  wirksam,
  zielBestimmen,
} from "../src/app/ui/panels.ts";

let n = 0;
const test = (name: string, f: () => void) => {
  try {
    f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};
const schluessel = (l: PanelLayout, r: "links" | "rechts" | "unten") => l[r].gruppen.map((g) => g.panels.join(" "));
const jedesPanelEinmal = (l: PanelLayout, a: keyof typeof PANELS) => {
  const ids = [...["links", "rechts", "unten"].flatMap((r) => l[r as "links"].gruppen.flatMap((g) => g.panels)), ...l.schwebend.flatMap((s) => s.gruppe.panels), ...l.geschlossen];
  assert.deepEqual([...ids].sort(), PANELS[a].map((d) => d.id).sort(), "jedes Panel genau einmal");
};

test("Standard je Anordnung: Werkstatt wie das Design, Klassisch/Geführt mit geschlossenem Verlauf, Werkbank ohne Panels", () => {
  const w = standardLayout("werkstatt");
  assert.deepEqual(schluessel(w, "links"), ["szene", "rezepte"]);
  assert.deepEqual(schluessel(w, "rechts"), ["eigenschaften", "messen"]); // 1.1: Messen unter den Eigenschaften
  assert.deepEqual(schluessel(w, "unten"), ["verlauf"]);
  assert.deepEqual(w.geschlossen, []);
  const k = standardLayout("klassisch");
  assert.deepEqual(schluessel(k, "links"), ["werkzeuge", "szene", "rezepte"]);
  assert.deepEqual(k.geschlossen, ["verlauf"]);
  const g = standardLayout("gefuehrt");
  assert.deepEqual(schluessel(g, "rechts"), ["teil", "befehl", "messen"]);
  assert.deepEqual(g.geschlossen, ["verlauf"]);
  const b = standardLayout("werkbank");
  assert.equal(b.links.gruppen.length + b.rechts.gruppen.length + b.unten.gruppen.length + b.geschlossen.length, 0);
  // Jedes Element einer Seite der Anordnung steht in genau einem Panel (nichts geht verloren)
  for (const a of ["werkstatt", "klassisch", "gefuehrt"] as const) {
    const orte = ANORDNUNGEN[a].orte;
    const seiten = [...(orte.links ?? []), ...(orte.rechts ?? []), ...(orte.verlauf ?? [])];
    const inPanels = PANELS[a].flatMap((d) => d.elemente).filter((e) => e !== "verlauf" || orte.verlauf);
    assert.deepEqual([...inPanels].sort(), [...seiten].sort(), `${a}: Elemente der Seiten = Elemente der Panels`);
    jedesPanelEinmal(standardLayout(a), a);
  }
});

test("Lesen ist robust: Müll, doppelte und unbekannte Panels, fehlende Panels, ungültige Größen", () => {
  for (const roh of [undefined, null, 3, "x", [], { links: 5 }, { links: { gruppen: "x" } }]) assert.deepEqual(layoutLesen(roh, "werkstatt"), standardLayout("werkstatt"), JSON.stringify(roh));
  const l = layoutLesen(
    {
      links: { groesse: -4, gruppen: [{ panels: ["szene", "druck", "szene"], aktiv: "nix", eingeklappt: "ja", anteil: Infinity }, { panels: [] }, 7] },
      rechts: { groesse: 333.6, gruppen: [{ panels: ["eigenschaften", "verlauf"], aktiv: "verlauf", eingeklappt: true, anteil: 120 }] },
      schwebend: [{ gruppe: { panels: ["verlauf"] }, x: 10 }, { gruppe: { panels: ["szene"] }, x: "a", y: null, b: -1, h: 50 }, null],
      geschlossen: ["szene", "werkzeuge"],
      fremd: 1,
    },
    "werkstatt",
  );
  assert.deepEqual(l.links, { groesse: null, gruppen: [{ panels: ["szene"], aktiv: "szene", eingeklappt: false, anteil: null }, { panels: ["rezepte"], aktiv: "rezepte", eingeklappt: false, anteil: null }] }, "Rezepte fehlte: an den Standardplatz");
  // Messen (neu in 1.1) kennt das gespeicherte Layout nicht: an seinen Standardplatz, ans Ende des rechten Docks
  assert.deepEqual(l.rechts, { groesse: 334, gruppen: [{ panels: ["eigenschaften", "verlauf"], aktiv: "verlauf", eingeklappt: true, anteil: 120 }, { panels: ["messen"], aktiv: "messen", eingeklappt: false, anteil: null }] });
  assert.deepEqual(l.unten.gruppen, [], "Verlauf steht schon rechts");
  assert.deepEqual(l.schwebend, [], "schwebende Panels, die es schon gibt, zählen nicht doppelt");
  assert.deepEqual(l.geschlossen, [], "Szene ist offen, Werkzeuge gibt es in der Werkstatt nicht");
  jedesPanelEinmal(l, "werkstatt");
  const s = layoutLesen({ schwebend: [{ gruppe: { panels: ["verlauf"] }, x: 10.4, y: "x", b: 0 }], geschlossen: ["rezepte"] }, "werkstatt");
  assert.deepEqual(s.schwebend, [{ gruppe: { panels: ["verlauf"], aktiv: "verlauf", eingeklappt: false, anteil: null }, x: 10, y: 80, b: 280, h: 320 }]);
  assert.deepEqual(s.geschlossen, ["rezepte"]);
  assert.deepEqual(schluessel(s, "links"), ["szene"]);
  jedesPanelEinmal(s, "werkstatt");
  // Klassisch: ein Verlauf, den das gespeicherte Layout nicht kennt, bleibt im Standard zu
  assert.deepEqual(layoutLesen({ links: { gruppen: [{ panels: ["szene"] }] } }, "klassisch").geschlossen, ["verlauf"]);
  // Übersteht JSON
  const v = verschieben(standardLayout("gefuehrt"), ["verlauf"], { art: "schwebend", x: 5, y: 6, b: 300, h: 200 });
  assert.deepEqual(layoutLesen(JSON.parse(JSON.stringify(v)), "gefuehrt"), v);
});

test("Migration des Fachs `layout`: v1/v2 ohne Panels gelten als Standard, v3 trägt sie, fremde Versionen fallen zurück", () => {
  const e = (layout: unknown) => ({ oberflaeche: { layout } }) as Parameters<typeof anordnung>[0];
  assert.equal(LAYOUT_VERSION, 3);
  assert.deepEqual(panelsRoh(e(undefined)), {});
  assert.deepEqual(panelsRoh(e({ v: 1, daten: { variante: "klassisch" } })), {});
  assert.deepEqual(panelsRoh(e({ v: 2, daten: { anordnung: "gefuehrt", reiter: "messen", panels: { gefuehrt: { x: 1 } } } })), {}, "v2 kannte keine Panels");
  assert.equal(anordnung(e({ v: 2, daten: { anordnung: "gefuehrt", reiter: "messen" } })), "gefuehrt");
  assert.equal(reiterGemerkt(e({ v: 2, daten: { anordnung: "gefuehrt", reiter: "messen" } })), "messen");
  const l = verschieben(standardLayout("werkstatt"), ["verlauf"], { art: "dock", rand: "rechts", vor: null });
  const fach = layoutFach("klassisch", "anordnen", { werkstatt: l });
  assert.equal(fach.v, 3);
  assert.equal(anordnung(e(fach)), "klassisch");
  assert.equal(reiterGemerkt(e(fach)), "anordnen");
  assert.deepEqual(layoutLesen(panelsRoh(e(fach)).werkstatt, "werkstatt"), l);
  assert.deepEqual(layoutLesen(panelsRoh(e(fach)).klassisch, "klassisch"), standardLayout("klassisch"));
  assert.deepEqual(layoutFach("werkstatt").daten, { anordnung: "werkstatt", reiter: "modellieren" }, "ohne Panels kein leeres Fach");
  for (const kaputt of [{ v: 3, daten: { anordnung: "werkstatt", panels: [1] } }, { v: 3, daten: { anordnung: "werkstatt", panels: "x" } }, { v: 99, daten: { panels: { werkstatt: l } } }]) assert.deepEqual(panelsRoh(e(kaputt)), {}, JSON.stringify(kaputt));
  // Durch das Schema der Einstellungen (Speichern → Laden): gleiches Fach
  const gelesen = einstellungenLesen(JSON.parse(JSON.stringify({ oberflaeche: { layout: fach } })));
  assert.deepEqual(gelesen.oberflaeche.layout, fach);
  assert.deepEqual(layoutLesen(panelsRoh(gelesen).werkstatt, "werkstatt"), l);
});

// Die Algebra-Tests ab hier rechnen mit dem Werkstatt-Standard von 1.0 (rechts nur Eigenschaften): Messen (1.1) zu
const basis = () => schliessen(standardLayout("werkstatt"), "messen");

test("Verschieben: andocken (ans Ende, vor eine Gruppe), als Reiter, schwebend, ganze Gruppe; leere Gruppen fallen weg", () => {
  const s = basis();
  let l = verschieben(s, ["verlauf"], { art: "dock", rand: "rechts", vor: null });
  assert.deepEqual(schluessel(l, "rechts"), ["eigenschaften", "verlauf"]);
  assert.deepEqual(schluessel(l, "unten"), []);
  l = verschieben(l, ["verlauf"], { art: "dock", rand: "rechts", vor: "eigenschaften" });
  assert.deepEqual(schluessel(l, "rechts"), ["verlauf", "eigenschaften"]);
  l = verschieben(l, ["verlauf"], { art: "reiter", zu: "szene" });
  assert.deepEqual(schluessel(l, "links"), ["szene verlauf", "rezepte"]);
  assert.equal(l.links.gruppen[0].aktiv, "verlauf", "das neue Panel ist gewählt");
  assert.deepEqual(schluessel(l, "rechts"), ["eigenschaften"]);
  assert.equal(verschieben(l, ["verlauf"], { art: "reiter", zu: "verlauf" }), l, "in die eigene Gruppe: nichts");
  // Ganze Gruppe schweben lassen: Reihenfolge und Wahl bleiben
  const g = verschieben(l, ["szene", "verlauf"], { art: "schwebend", x: 100.4, y: 50, b: 320, h: 300 });
  assert.deepEqual(g.schwebend, [{ gruppe: { panels: ["szene", "verlauf"], aktiv: "verlauf", eingeklappt: false, anteil: null }, x: 100, y: 50, b: 320, h: 300 }]);
  assert.deepEqual(schluessel(g, "links"), ["rezepte"]);
  assert.deepEqual(platzVon(g, "szene"), { ort: "schwebend", gruppe: 0 });
  // Nur ein Reiter aus der Gruppe: der Rest bleibt, das Nachbar-Panel wird gewählt
  const r = verschieben(g, ["verlauf"], { art: "dock", rand: "unten", vor: null });
  assert.deepEqual(r.schwebend[0].gruppe.panels, ["szene"]);
  assert.equal(r.schwebend[0].gruppe.aktiv, "szene");
  // Neue Gruppe im Dock: feste Anteile der Nachbarn gelten nicht mehr
  const a = anteileSetzen(basis(), "links", { szene: 300, rezepte: 100 });
  assert.deepEqual(a.links.gruppen.map((x) => x.anteil), [300, 100]);
  assert.deepEqual(verschieben(a, ["verlauf"], { art: "dock", rand: "links", vor: "rezepte" }).links.gruppen.map((x) => x.anteil), [null, null, null]);
  // Ziel-Gruppe gibt es nicht (Panel geschlossen): rechts ans Ende
  const z = verschieben(schliessen(s, "szene"), ["verlauf"], { art: "reiter", zu: "szene" });
  assert.deepEqual(schluessel(z, "rechts"), ["eigenschaften", "verlauf"]);
  jedesPanelEinmal(z, "werkstatt");
});

test("Schließen, Öffnen (Standardplatz), Umschalten, Einklappen, Reiter wählen, schwebend nach vorn", () => {
  const s = basis();
  const zu = schliessen(s, "eigenschaften");
  assert.ok(!istOffen(zu, "eigenschaften"));
  assert.deepEqual(zu.geschlossen, ["messen", "eigenschaften"]);
  assert.deepEqual(schluessel(zu, "rechts"), []);
  assert.equal(schliessen(zu, "eigenschaften"), zu);
  const auf = oeffnen(zu, "eigenschaften", "werkstatt");
  assert.deepEqual(schluessel(auf, "rechts"), ["eigenschaften"]);
  assert.deepEqual(auf.geschlossen, ["messen"]);
  assert.deepEqual(umschalten(umschalten(s, "verlauf", "werkstatt"), "verlauf", "werkstatt"), s);
  assert.deepEqual(umschalten(standardLayout("klassisch"), "verlauf", "klassisch").unten.gruppen.map((g) => g.panels), [["verlauf"]]);
  const e = einklappen(s, "szene");
  assert.equal(e.links.gruppen[0].eingeklappt, true);
  assert.equal(einklappen(e, "szene").links.gruppen[0].eingeklappt, false);
  const t = reiterWaehlen(einklappen(verschieben(s, ["verlauf"], { art: "reiter", zu: "szene" }), "szene"), "szene");
  assert.equal(t.links.gruppen[0].aktiv, "szene");
  assert.equal(t.links.gruppen[0].eingeklappt, false, "Reiter wählen klappt auf");
  let f = verschieben(s, ["verlauf"], { art: "schwebend", x: 0, y: 0, b: 300, h: 300 });
  f = verschieben(f, ["szene"], { art: "schwebend", x: 0, y: 0, b: 300, h: 300 });
  assert.deepEqual(nachVorn(f, 0).schwebend.map((x) => x.gruppe.aktiv), ["szene", "verlauf"]);
  assert.equal(nachVorn(f, 1), f, "schon vorn");
  assert.deepEqual(schwebeSetzen(f, 0, { x: 12.6, h: Number.NaN }).schwebend[0], { ...f.schwebend[0], x: 13 });
  assert.deepEqual(entfernen(s, ["szene", "rezepte"]).links.gruppen, []);
  assert.equal(s.links.gruppen.length, 2, "das Original bleibt unverändert");
});

test("Trenner ziehen: Summe bleibt, keine Gruppe unter die Mindesthöhe; Anteile je Gruppe", () => {
  assert.deepEqual(trennerZiehen([300, 200], 0, 50), [350, 150]);
  assert.deepEqual(trennerZiehen([300, 200], 0, 500), [500 - GRUPPE_MIN, GRUPPE_MIN]);
  assert.deepEqual(trennerZiehen([300, 200], 0, -500), [GRUPPE_MIN, 500 - GRUPPE_MIN]);
  assert.deepEqual(trennerZiehen([100, 200, 300], 1, 40), [100, 240, 260]);
  assert.deepEqual(trennerZiehen([100, 200], 3, 40), [100, 200], "ohne Nachbarn nichts");
  const l = anteileSetzen(basis(), "links", { rezepte: 90.6, szene: -1, fremd: 3 });
  assert.deepEqual(l.links.gruppen.map((g) => g.anteil), [null, 91]);
});

test("Wirksame Größen: Standard aus dem Raster (schmal unter 1360 px), Mindestgrößen, nichts fällt aus dem Fenster", () => {
  const s = basis();
  assert.deepEqual(wirksam(s, "werkstatt", { b: 1480, h: 900 }), { links: 260, rechts: 300, unten: 62, schwebend: [] });
  assert.deepEqual(wirksam(s, "werkstatt", { b: 1300, h: 800 }), { links: 220, rechts: 260, unten: 62, schwebend: [] });
  assert.deepEqual(standardGroessen("gefuehrt", 1480), { links: 320, rechts: 340, unten: 62 });
  // Leeres Dock = 0; andere Panels unten bekommen mehr Höhe als der Verlauf
  const l = verschieben(verschieben(s, ["eigenschaften"], { art: "dock", rand: "unten", vor: null }), ["verlauf"], { art: "dock", rand: "links", vor: null });
  const w = wirksam(l, "werkstatt", { b: 1480, h: 900 });
  assert.equal(w.rechts, 0);
  assert.equal(w.unten, 220);
  // Eigene Größen, begrenzt: Seiten nie unter 180, zusammen nie so breit, dass die Ansicht unter 360 fällt
  let g: PanelLayout = { ...s, links: { ...s.links, groesse: 50 }, rechts: { ...s.rechts, groesse: 2000 }, unten: { ...s.unten, groesse: 5000 } };
  let x = wirksam(g, "werkstatt", { b: 1480, h: 900 });
  assert.equal(x.links, SEITE_MIN);
  assert.ok(x.links + x.rechts <= 1480 - ANSICHT_MIN.b, `${x.links}+${x.rechts}`);
  assert.ok(x.unten <= 900 - (36 + 34 + 84 + 26) - ANSICHT_MIN.h && x.unten > 62, `unten ${x.unten}`);
  g = { ...s, links: { ...s.links, groesse: 600 }, rechts: { ...s.rechts, groesse: 600 } };
  x = wirksam(g, "werkstatt", { b: 1180, h: 700 });
  assert.ok(x.links + x.rechts <= 1180 - ANSICHT_MIN.b && x.links >= SEITE_MIN && x.rechts >= SEITE_MIN, `${x.links}+${x.rechts}`);
  assert.equal(wirksam({ ...s, unten: { ...s.unten, groesse: 3 } }, "werkstatt", { b: 1480, h: 900 }).unten, 44);
  // Schwebend: Größe und Lage ins Fenster
  const f = verschieben(s, ["verlauf"], { art: "schwebend", x: 1400, y: -50, b: 5000, h: 10 });
  assert.deepEqual(wirksam(f, "werkstatt", { b: 1480, h: 900 }).schwebend, [{ x: 0, y: 0, b: 1480, h: SCHWEBE_MIN.h }]);
  const f2 = verschieben(s, ["verlauf"], { art: "schwebend", x: 1400, y: 880, b: 300, h: 200 });
  assert.deepEqual(wirksam(f2, "werkstatt", { b: 1180, h: 700 }).schwebend, [{ x: 880, y: 500, b: 300, h: 200 }]);
});

test("Raster mit Docks: Standard gleich dem Raster der Anordnung, untere Zeile nur mit Panels unten", () => {
  assert.deepEqual(rasterWerte("36px minmax(0, 1fr) 62px"), ["36px", "minmax(0, 1fr)", "62px"]);
  const r = ANORDNUNGEN.werkstatt.raster!;
  const s = basis();
  const std = rasterMitPanels(r, wirksam(s, "werkstatt", { b: 1480, h: 900 }));
  assert.deepEqual(std, { spalten: r.spalten, zeilen: r.zeilen, flaechen: [...r.flaechen] }, "Standard = Design");
  const ohne = rasterMitPanels(r, wirksam(schliessen(s, "verlauf"), "werkstatt", { b: 1480, h: 900 }));
  assert.equal(ohne.flaechen.some((z) => z.includes("verlauf")), false);
  assert.equal(rasterWerte(ohne.zeilen).length, ohne.flaechen.length);
  const k = ANORDNUNGEN.klassisch.raster!;
  const mit = rasterMitPanels(k, wirksam(umschalten(standardLayout("klassisch"), "verlauf", "klassisch"), "klassisch", { b: 1480, h: 900 }));
  assert.deepEqual(mit.flaechen, ["kopf kopf kopf", "band band band", "links ansicht rechts", "verlauf verlauf verlauf", "status status status"]);
  assert.deepEqual(rasterWerte(mit.zeilen), ["36px", "minmax(42px, auto)", "minmax(0, 1fr)", "62px", "24px"]);
  assert.equal(rasterMitPanels(k, wirksam(standardLayout("klassisch"), "klassisch", { b: 1480, h: 900 })).zeilen, k.zeilen);
  const leer = rasterMitPanels(r, wirksam(schliessen(s, "eigenschaften"), "werkstatt", { b: 1480, h: 900 }));
  assert.equal(leer.spalten, "260px minmax(0, 1fr) 0px");
});

test("Andock-Ziel beim Ziehen: Kopf = Reiter, oberes/unteres Drittel = davor/danach, Ränder der Ansicht, sonst schwebend", () => {
  const geo: Geo = {
    ansicht: { x: 260, y: 154, b: 920, h: 658 },
    docks: { links: { x: 0, y: 154, b: 260, h: 658 }, rechts: { x: 1180, y: 154, b: 300, h: 658 }, unten: { x: 0, y: 812, b: 1480, h: 62 } },
    gruppen: [
      { ort: "links", panels: ["szene"], rect: { x: 0, y: 154, b: 260, h: 400 }, kopf: { x: 0, y: 154, b: 260, h: 28 } },
      { ort: "links", panels: ["rezepte"], rect: { x: 0, y: 554, b: 260, h: 200 }, kopf: { x: 0, y: 554, b: 260, h: 28 } },
      { ort: "rechts", panels: ["eigenschaften"], rect: { x: 1180, y: 154, b: 300, h: 658 }, kopf: { x: 1180, y: 154, b: 300, h: 28 } },
      { ort: "unten", panels: ["verlauf"], rect: { x: 0, y: 812, b: 1480, h: 62 }, kopf: { x: 0, y: 812, b: 120, h: 62 } },
    ],
    standard: { links: 260, rechts: 300, unten: 62 },
  };
  const q = ["verlauf"] as const;
  assert.deepEqual(zielBestimmen({ x: 100, y: 160 }, geo, q), { ziel: { art: "reiter", zu: "szene" }, vorschau: geo.gruppen[0].rect });
  assert.deepEqual(zielBestimmen({ x: 100, y: 200 }, geo, q).ziel, { art: "dock", rand: "links", vor: "szene" });
  assert.deepEqual(zielBestimmen({ x: 100, y: 200 }, geo, q).vorschau, { x: 0, y: 154, b: 260, h: 200 });
  assert.deepEqual(zielBestimmen({ x: 100, y: 350 }, geo, q).ziel, { art: "reiter", zu: "szene" });
  assert.deepEqual(zielBestimmen({ x: 100, y: 520 }, geo, q).ziel, { art: "dock", rand: "links", vor: "rezepte" });
  assert.deepEqual(zielBestimmen({ x: 100, y: 740 }, geo, q).ziel, { art: "dock", rand: "links", vor: null });
  assert.deepEqual(zielBestimmen({ x: 100, y: 790 }, geo, q), { ziel: { art: "dock", rand: "links", vor: null }, vorschau: geo.docks.links! }, "freie Fläche im Dock");
  assert.deepEqual(zielBestimmen({ x: 1170, y: 400 }, geo, q).ziel, { art: "dock", rand: "rechts", vor: null }, "rechter Rand der Ansicht");
  assert.deepEqual(zielBestimmen({ x: 270, y: 400 }, geo, q).ziel, { art: "dock", rand: "links", vor: null });
  assert.deepEqual(zielBestimmen({ x: 700, y: 800 }, geo, ["szene"]).ziel, { art: "dock", rand: "unten", vor: null });
  assert.deepEqual(zielBestimmen({ x: 700, y: 400 }, geo, q), { ziel: { art: "schwebend" }, vorschau: null });
  // Die eigene Gruppe ist kein Ziel (sie wird beim Loslassen leer): darüber gilt das Dock dahinter
  assert.deepEqual(zielBestimmen({ x: 60, y: 840 }, geo, q).ziel, { art: "dock", rand: "unten", vor: null });
  // Unten quer: linkes Drittel = davor
  assert.deepEqual(zielBestimmen({ x: 200, y: 840 }, geo, ["szene"]).ziel, { art: "dock", rand: "unten", vor: "verlauf" });
  // Ohne rechtes Dock: Vorschau in Standardbreite am Rand der Ansicht
  const ohne = { ...geo, docks: { ...geo.docks, rechts: undefined } };
  assert.deepEqual(zielBestimmen({ x: 1170, y: 400 }, ohne, q).vorschau, { x: 1180 - 300, y: 154, b: 300, h: 658 });
});

test("Sichtbar: Gruppen ohne Inhalt (Rezepte ohne Rezept) belegen im Dock keinen Platz, schwebende bleiben", () => {
  const s = basis();
  const da = (id: string) => id !== "rezepte";
  assert.deepEqual(schluessel(sichtbar(s, da), "links"), ["szene"]);
  assert.equal(sichtbar(s, () => true), s);
  const nurRezepte = verschieben(s, ["szene"], { art: "dock", rand: "rechts", vor: null });
  assert.equal(wirksam(sichtbar(nurRezepte, da), "werkstatt", { b: 1480, h: 900 }).links, 0, "leeres Dock fällt weg");
  const reiter = verschieben(s, ["rezepte"], { art: "reiter", zu: "szene" });
  assert.deepEqual(schluessel(sichtbar(reiter, da), "links"), ["szene rezepte"], "als Reiter bleibt die Gruppe");
  const f = verschieben(s, ["rezepte"], { art: "schwebend", x: 0, y: 0, b: 300, h: 300 });
  assert.equal(sichtbar(f, da).schwebend.length, 1);
});

test("Wieder öffnen am letzten Platz: als Reiter, im Dock vor dem Nachbarn, schwebend; fehlt der Bezug, an den Standardplatz", () => {
  const s = basis();
  // Szene als Reiter bei Eigenschaften, dann schließen und wieder öffnen → wieder Reiter dort
  const r = verschieben(s, ["szene"], { art: "reiter", zu: "eigenschaften" });
  const zr = zielVon(r, "szene");
  assert.deepEqual(zr, { art: "reiter", zu: "eigenschaften" });
  assert.deepEqual(schluessel(oeffnen(schliessen(r, "szene"), "szene", "werkstatt", zr), "rechts"), ["eigenschaften szene"]);
  // Szene links vor Rezepte → kommt wieder vor Rezepte (nicht ans Ende)
  const zd = zielVon(s, "szene");
  assert.deepEqual(zd, { art: "dock", rand: "links", vor: "rezepte" });
  assert.deepEqual(schluessel(oeffnen(schliessen(s, "szene"), "szene", "werkstatt", zd), "links"), ["szene", "rezepte"]);
  // Schwebend → gleiche Lage
  const f = verschieben(s, ["verlauf"], { art: "schwebend", x: 40, y: 50, b: 300, h: 200 });
  const zf = zielVon(f, "verlauf");
  const wieder = oeffnen(schliessen(f, "verlauf"), "verlauf", "werkstatt", zf);
  assert.deepEqual({ ...wieder.schwebend[0], gruppe: undefined }, { x: 40, y: 50, b: 300, h: 200, gruppe: undefined });
  // Bezug inzwischen zu: Reiter-Ziel fällt auf den Standardplatz, Dock-Ziel ans Ende
  const ohne = schliessen(schliessen(r, "szene"), "eigenschaften");
  assert.deepEqual(platzVon(oeffnen(ohne, "szene", "werkstatt", zr), "szene").ort, "links");
  const ohneRezepte = schliessen(schliessen(s, "szene"), "rezepte");
  assert.deepEqual(schluessel(oeffnen(ohneRezepte, "szene", "werkstatt", zd), "links"), ["szene"]);
  assert.equal(zielVon(schliessen(s, "szene"), "szene"), null);
});

test("1.1 Messen: in Werkstatt, Klassisch und Geführt rechts, frei anordnbar; ohne Inhalt belegt es keinen Platz", () => {
  for (const a of ["werkstatt", "klassisch", "gefuehrt"] as const) {
    const l = standardLayout(a);
    assert.equal(platzVon(l, "messen")?.ort, "rechts", a);
    assert.equal(PANELS[a].find((d) => d.id === "messen")?.name, "Messen");
    const leer = sichtbar(l, (id) => id !== "messen");
    assert.ok(!leer.rechts.gruppen.some((g) => g.panels.includes("messen")), `${a}: leer ohne Platz`);
    // schweben lassen und zurück: wie jedes Panel
    const f = verschieben(l, ["messen"], { art: "schwebend", x: 40, y: 60, b: 260, h: 200 });
    assert.equal(platzVon(f, "messen")?.ort, "schwebend");
    jedesPanelEinmal(f, a);
  }
});

test("1.1 Vorschläge in einer Zeile: alle, wenn sie passen; sonst so viele, dass „+N“ daneben passt", () => {
  // Breiten 80, 60, 70 mit Lücke 10: zusammen 230
  assert.equal(vorschlaegePassend([80, 60, 70], 230, 10, 40), 3);
  assert.equal(vorschlaegePassend([80, 60, 70], 229, 10, 40), 2, "80 + 10 + 60 + 10 + Mehr 40 = 200");
  assert.equal(vorschlaegePassend([80, 60, 70], 139, 10, 40), 1, "80 + 10 + 40 = 130");
  assert.equal(vorschlaegePassend([80, 60, 70], 100, 10, 40), 0, "nur noch „+3“");
  assert.equal(vorschlaegePassend([], 0, 10, 40), 0);
});

console.log(`\nAlle ${n} Panel-Tests bestanden.`);
