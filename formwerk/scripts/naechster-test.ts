// „Nächster Schritt“ in „Geführt“ (app/naechster.ts): je Zeile der Tabelle ein Fall, Gegenprobe bei laufendem Befehl
// und laufender Übung, der Loch-Vorschlag mit und ohne den Befehl koerper.loch, offene und geschlossene Zeichnungen (auch
// während die gezeichneten Flächen neu bestimmt werden), der Schlüssel fürs Wegklicken, das Merken des Exports und
// Alltagssprache in Titeln, Sätzen und Knöpfen.
import assert from "node:assert/strict";
import { signal } from "@preact/signals";
import { exportBeobachten, exportiertBei, geschlossenFuer, geschlossenMerken, karteFuer, naechsterVorschlag, sichtbareTeile, szenenStand, type Lage, type Vorschlag, vorschlagSchluessel } from "../src/app/naechster.ts";
import { rueckgaengig, uebernehmen, wiederholen, zustand, laden } from "../src/app/zustand.ts";
import { fachwoerterIn } from "../src/befehle/woerter.ts";
import { leereSzene, LEERE_AUSWAHL, leererZustand, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

const LOCH = "koerper.loch";
// Körper als Platzhalter (kein Kern nötig: die Regeln lesen nur Sichtbarkeit, Art und Export-Angaben)
const koerperObjekt = (id: string): SzObjekt => ({ id, name: id, art: "koerper", handle: 1, platzierung: [...EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as SzObjekt;
const mitLoch = (): boolean => true; // der Befehl „Loch“ (koerper.loch) ist vorhanden
const ohneLoch = (id: string): boolean => id !== LOCH; // der Befehl „Loch“ fehlt noch
// Vorgabe: Stand 1, alle Teile sichtbar und exportierbar, die Fläche des gewählten Teils unbekannt, keine Übung
const lage = (extra: Partial<Lage> = {}): Lage => ({ teile: 0, zeichnungen: 0, vorhanden: extra.teile ?? 0, druckbar: extra.teile ?? 0, stand: 1, gewaehlt: "leer", zuletzt: [], laeuft: false, uebung: false, gebaut: mitLoch, ...extra });
// Vergleich in Klartext: Id, Titel, Text, Knopf (mit Parameter, falls vorhanden)
const kurz = (v: Vorschlag | null) =>
  v && { id: v.id, titel: v.titel, text: v.text, knopf: v.knopf && { name: v.knopf.name, befehl: v.knopf.befehl, parameter: v.knopf.parameter } };

const ERSTES = { id: "erstes", titel: "Dein erstes Teil", text: "Fang mit einem Quader an – Maße kannst du gleich tippen.", knopf: { name: "Quader", befehl: "koerper.quader", parameter: undefined } };
const LOCH_VORSCHLAG = { id: "loch", titel: "Ein Loch hinein?", text: "Klick auf „Rundes Loch bohren“ und dann auf die Fläche.", knopf: { name: "Rundes Loch bohren", befehl: LOCH, parameter: undefined } };
const EXPORT_VORSCHLAG = { id: "export", titel: "Fertig zum Drucken?", text: "Speichere dein Teil als Datei für den Slicer.", knopf: { name: "Für den Slicer speichern", befehl: "datei.exportieren", parameter: { slicer: true } } };
const HOCHZIEHEN = { id: "hochziehen", titel: "Zeichnung hochziehen", text: "Zieh die gezeichnete Fläche in die Höhe – so wird aus ihr ein Teil.", knopf: { name: "Fläche hochziehen", befehl: "koerper.hochziehen", parameter: undefined } };
const OFFEN = { id: "offen", titel: "Zeichnung noch offen", text: "Hochziehen lässt sich nur eine geschlossene Form: Verbinde das Ende mit dem Anfang oder zeichne ein Rechteck.", knopf: { name: "Rechteck zeichnen", befehl: "kurven.rechteck", parameter: undefined } };
const ANKLICKEN = { id: "teil-anklicken", titel: "Teil anklicken", text: "Klick ein Teil an – dann siehst du, was du damit machen kannst.", knopf: undefined };

const alle: Vorschlag[] = [];
const merken = (v: Vorschlag | null) => (v && alle.push(v), v);

test("Jeder Vorschlag liefert Id, Titel, Text und Knopf mit Befehl", () => {
  exportiertBei.value = null;
  assert.deepEqual(kurz(merken(naechsterVorschlag(lage({ teile: 0 })))), ERSTES);
  assert.deepEqual(kurz(merken(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.quader"] })))), LOCH_VORSCHLAG);
  assert.deepEqual(kurz(merken(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH] })))), EXPORT_VORSCHLAG);
  assert.deepEqual(kurz(merken(naechsterVorschlag(lage({ teile: 1, gewaehlt: "leer", zuletzt: [] })))), ANKLICKEN);
});

test("Der Loch-Vorschlag gilt auch nach Zylinder und Hochziehen; Körper muss gewählt sein", () => {
  for (const z of ["koerper.zylinder", "koerper.hochziehen"]) assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: [z] }))?.id, "loch");
  // gewählt ist nicht „koerper“: kein Loch-Vorschlag, sondern die nächste Regel („Teil anklicken“ nur bei nichts gewählt)
  assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "eben", zuletzt: ["koerper.quader"] })), null);
});

test("Export-Vorschlag gilt nach Loch, Bohrung, Rundung und Fase", () => {
  for (const z of [LOCH, "koerper.bohrung", "bearbeiten.rundung", "bearbeiten.fase"]) {
    exportiertBei.value = null;
    assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: [z] }))?.id, "export", z);
  }
});

test("Gegenprobe: laeuft ein Befehl, gibt es keinen Vorschlag – in keiner Zeile", () => {
  exportiertBei.value = null;
  for (const l of [lage({ teile: 0, laeuft: true }), lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.quader"], laeuft: true }), lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH], laeuft: true }), lage({ teile: 1, laeuft: true })]) {
    assert.equal(naechsterVorschlag(l), null);
  }
});

test("Läuft die Übung, führt sie allein: kein Vorschlag in keiner Zeile und kein Hinweis auf der Karte – sonst widerspräche die Karte ihr (Zylinder statt Quader → „Ein Loch hinein?“)", () => {
  exportiertBei.value = null;
  // der Fall: die Übung wartet noch auf den Quader, der Anfänger hat einen Zylinder gebaut
  const zylinder = lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.zylinder"] });
  assert.equal(naechsterVorschlag(zylinder)?.id, "loch", "ohne Übung: der gewohnte Vorschlag");
  assert.equal(naechsterVorschlag({ ...zylinder, uebung: true }), null);
  // jede Zeile der Tabelle, auch die, die zur Übung passen würden (Quader, Loch, Speichern): die Übung sagt es schon
  const zeilen = [lage({ teile: 0 }), lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.quader"] }), lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH] }), lage({ teile: 1, gewaehlt: "leer" }), lage({ teile: 0, zeichnungen: 1, geschlossen: true }), lage({ teile: 0, zeichnungen: 1, geschlossen: false })];
  for (const l of zeilen) {
    assert.notEqual(naechsterVorschlag(l), null, `Gegenprobe ohne Übung: ${JSON.stringify(l)}`);
    assert.equal(naechsterVorschlag({ ...l, uebung: true }), null, JSON.stringify(l));
  }
  // Die Karte: ein Hinweis mit Knopf geht sonst vor – während der Übung bekommt auch er keine Karte (er steht weiter unter
  // „Hinweise“ und als Fähnchen am Modell)
  const hinweis = { id: "getrennt:a" };
  assert.deepEqual(karteFuer(hinweis, zylinder), { hinweis, vorschlag: null });
  assert.deepEqual(karteFuer(null, zylinder), { hinweis: null, vorschlag: naechsterVorschlag(zylinder) });
  assert.deepEqual(karteFuer(hinweis, { ...zylinder, uebung: true }), { hinweis: null, vorschlag: null });
  assert.deepEqual(karteFuer(null, { ...zylinder, uebung: true }), { hinweis: null, vorschlag: null });
});

test("Ohne den Befehl koerper.loch: kein Loch-Vorschlag, sondern die nächste passende Regel oder keiner", () => {
  exportiertBei.value = null;
  assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.quader"], gebaut: ohneLoch })), null);
  assert.deepEqual(kurz(merken(naechsterVorschlag(lage({ teile: 1, gewaehlt: "leer", zuletzt: ["koerper.quader"], gebaut: ohneLoch })))), ANKLICKEN);
  assert.equal(naechsterVorschlag(lage({ teile: 0, gebaut: ohneLoch }))?.id, "erstes");
});

test("Seitdem exportiert: der Export-Vorschlag verschwindet, bis sich der Stand der Szene ändert", () => {
  exportiertBei.value = 1; // der Export lief auf Stand 1
  assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH], stand: 1 })), null);
  assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "leer", zuletzt: [LOCH], stand: 1 }))?.id, "teil-anklicken");
  // eine neue Änderung (Fase) setzt den Vorschlag wieder
  assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["bearbeiten.fase", LOCH], stand: 2 }))?.id, "export");
  exportiertBei.value = null;
});

test("Zweimal derselbe Befehl nacheinander: Loch, Export, noch ein Loch – das Teil gilt wieder als nicht gespeichert", () => {
  exportiertBei.value = 1;
  // zuletzt[0] heißt weiter „koerper.loch“, aber die Szene ist eine andere
  assert.equal(naechsterVorschlag(lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH, LOCH, "koerper.quader"], stand: 2 }))?.id, "export");
  exportiertBei.value = null;
});

test("Schlüssel fürs Wegklicken: gleich bei gleicher Lage, anders bei neuem Stand der Szene (auch bei gleichem Befehl und gleicher Teilezahl)", () => {
  const l1 = lage({ teile: 1, gewaehlt: "leer", zuletzt: [] });
  const v = naechsterVorschlag(l1)!;
  assert.equal(vorschlagSchluessel(v, l1), vorschlagSchluessel(naechsterVorschlag(lage({ teile: 1, gewaehlt: "leer", zuletzt: [] }))!, l1));
  // Auswahl und Befehlsliste allein ändern den Schlüssel nicht, ein neuer Stand schon
  assert.equal(vorschlagSchluessel(v, l1), vorschlagSchluessel(v, lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.quader"] })));
  assert.notEqual(vorschlagSchluessel(v, l1), vorschlagSchluessel(v, lage({ teile: 1, gewaehlt: "leer", zuletzt: [LOCH], stand: 2 })));
  const mitLochZuletzt = (stand: number) => lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH], stand });
  const e = naechsterVorschlag(mitLochZuletzt(5))!;
  assert.notEqual(vorschlagSchluessel(e, mitLochZuletzt(5)), vorschlagSchluessel(e, mitLochZuletzt(6)), "noch ein Loch = neuer Schlüssel");
  // andere Vorschläge haben andere Schlüssel
  assert.notEqual(vorschlagSchluessel(v, l1), vorschlagSchluessel(e, l1));
});

test("Stand der Szene: gleiche Szene, gleicher Stand; jede neue Szene ein neuer; zurück zu einer alten Szene ihr alter Stand", () => {
  const a = leereSzene(), b = { ...leereSzene() }, c = { ...leereSzene() };
  const sa = szenenStand(a);
  assert.equal(szenenStand(a), sa);
  assert.notEqual(szenenStand(b), sa);
  assert.notEqual(szenenStand(c), szenenStand(b));
  assert.equal(szenenStand(a), sa);
});

test("Rückgängig und Wiederholen: nach Rückgängig auf die gespeicherte Szene ist der Stand wieder der gespeicherte", () => {
  laden(leererZustand());
  const s0 = zustand.peek().szene;
  const mit = (n: number): Szene => ({ ...s0, objekte: new Map(Array.from({ length: n }, (_, i) => [`k${i}`, koerperObjekt(`k${i}`)] as const)) });
  uebernehmen("Quader", { szene: mit(1), auswahl: LEERE_AUSWAHL });
  const s1 = szenenStand(zustand.peek().szene);
  uebernehmen("Loch", { szene: mit(1), auswahl: LEERE_AUSWAHL }); // noch ein Loch: neue Szene, gleicher Befehlsname
  const s2 = szenenStand(zustand.peek().szene);
  assert.notEqual(s2, s1);
  exportiertBei.value = s2; // gespeichert auf der Szene nach dem Loch
  const mitEx = (st: number) => lage({ teile: 1, gewaehlt: "koerper", zuletzt: [LOCH], stand: st });
  assert.equal(naechsterVorschlag(mitEx(szenenStand(zustand.peek().szene))), null);
  // weiteres Loch: nicht gespeichert
  uebernehmen("Loch", { szene: mit(1), auswahl: LEERE_AUSWAHL });
  const s3 = szenenStand(zustand.peek().szene);
  assert.equal(naechsterVorschlag(mitEx(s3))?.id, "export");
  // Rückgängig auf die gespeicherte Szene: nicht fälschlich „noch nicht gespeichert“
  assert.ok(rueckgaengig());
  assert.equal(szenenStand(zustand.peek().szene), s2);
  assert.equal(naechsterVorschlag(mitEx(szenenStand(zustand.peek().szene))), null);
  // Wiederholen: wieder die Szene mit dem zweiten Loch – nicht fälschlich „gespeichert“
  assert.ok(wiederholen());
  assert.equal(szenenStand(zustand.peek().szene), s3);
  assert.equal(naechsterVorschlag(mitEx(szenenStand(zustand.peek().szene)))?.id, "export");
  // zwei Schritte zurück vor den Export: ein anderer Stand, der Vorschlag kommt (mit neuer Auswahl ändert sich nichts)
  assert.ok(rueckgaengig() && rueckgaengig());
  assert.equal(szenenStand(zustand.peek().szene), s1);
  assert.equal(naechsterVorschlag(mitEx(s1))?.id, "export");
  exportiertBei.value = null;
  laden(leererZustand());
});

test("Nur Sichtbares zählt: sichtbareTeile nimmt versteckte Teile nicht mit und trennt Exportierbares ab", () => {
  const o = (id: string, extra: Record<string, unknown> = {}) => ({ ...koerperObjekt(id), ...extra }) as SzObjekt;
  const alle = new Map([
    ["a", o("a")],
    ["b", o("b", { sichtbar: false })],
    ["c", o("c", { druckbar: false })],
    ["d", o("d", { erzeuger: { art: "inlay" } })],
    ["e", o("e", { art: "skizze" })],
  ]);
  // a–d sind Teile (e ist eine Zeichnung); sichtbare Teile: a, c, d; sichtbare Zeichnung: e; nur a exportierbar
  assert.deepEqual(sichtbareTeile(alle.values()), { vorhanden: 4, sichtbar: 3, zeichnungen: 1, exportierbar: 1 });
  assert.deepEqual(sichtbareTeile([]), { vorhanden: 0, sichtbar: 0, zeichnungen: 0, exportierbar: 0 });
});

test("„Vorhanden“ zählt nur Teile (Körper und STL-Teile): Zeichnungen und Hilfsebenen zählen nicht, ein ausgeblendetes Teil schon", () => {
  const o = (id: string, extra: Record<string, unknown> = {}) => ({ ...koerperObjekt(id), ...extra }) as SzObjekt;
  // nur ausgeblendete Zeichnung und Hilfsebene: nichts Vorhandenes
  assert.equal(sichtbareTeile([o("s", { art: "skizze", sichtbar: false }), o("e", { art: "ebene", sichtbar: false })]).vorhanden, 0);
  // dazu ein ausgeblendetes Körper-Teil und ein STL-Teil: beide zählen
  assert.equal(sichtbareTeile([o("s", { art: "skizze", sichtbar: false }), o("k", { sichtbar: false }), o("n", { art: "netz", sichtbar: false })]).vorhanden, 2);
  // Folge für den Vorschlag: mit nur ausgeblendeten Zeichnungen ist die Szene leer – „Dein erstes Teil“ kommt
  exportiertBei.value = null;
  const zeichnung = sichtbareTeile([o("s", { art: "skizze", sichtbar: false })]);
  assert.equal(naechsterVorschlag(lage({ teile: zeichnung.sichtbar, vorhanden: zeichnung.vorhanden }))?.id, "erstes");
  // mit einem ausgeblendeten Teil bleibt es still
  const teilWeg = sichtbareTeile([o("s", { art: "skizze", sichtbar: false }), o("k", { sichtbar: false })]);
  assert.equal(naechsterVorschlag(lage({ teile: teilWeg.sichtbar, vorhanden: teilWeg.vorhanden })), null);
});

test("Eine sichtbare Zeichnung allein ist noch kein Teil: sie zählt nicht als sichtbares Teil, Hilfsebenen zählen gar nicht", () => {
  const o = (id: string, extra: Record<string, unknown> = {}) => ({ ...koerperObjekt(id), ...extra }) as SzObjekt;
  assert.deepEqual(sichtbareTeile([o("s", { art: "skizze" })]), { vorhanden: 0, sichtbar: 0, zeichnungen: 1, exportierbar: 0 });
  assert.deepEqual(sichtbareTeile([o("e", { art: "ebene" })]), { vorhanden: 0, sichtbar: 0, zeichnungen: 0, exportierbar: 0 });
  // eine ausgeblendete Zeichnung zählt nicht mit
  assert.equal(sichtbareTeile([o("s", { art: "skizze", sichtbar: false })]).zeichnungen, 0);
  // mit einem sichtbaren Teil daneben zählen beide, jedes für sich
  assert.deepEqual(sichtbareTeile([o("s", { art: "skizze" }), o("k")]), { vorhanden: 1, sichtbar: 1, zeichnungen: 1, exportierbar: 1 });
});

test("Rechteck gezeichnet, noch nicht hochgezogen: der Vorschlag ist „Zeichnung hochziehen“ – nicht „Dein erstes Teil“ und nicht „Teil anklicken“", () => {
  exportiertBei.value = null;
  const z = lage({ teile: 0, zeichnungen: 1, vorhanden: 0, geschlossen: true });
  assert.deepEqual(kurz(merken(naechsterVorschlag(z))), HOCHZIEHEN);
  // auch mit gewählter Zeichnung und nach dem Zeichnen
  assert.equal(naechsterVorschlag({ ...z, gewaehlt: "eben", zuletzt: ["kurven.rechteck"] })?.id, "hochziehen");
  // Gegenproben: ohne den Befehl zum Hochziehen bleibt „Dein erstes Teil“; läuft ein Befehl, kommt nichts
  assert.equal(naechsterVorschlag({ ...z, gebaut: (id) => id !== "koerper.hochziehen" })?.id, "erstes");
  assert.equal(naechsterVorschlag({ ...z, laeuft: true }), null);
  // ein ausgeblendetes Teil dahinter: es gibt Teile, keines ist zu sehen – still, auch mit sichtbarer Zeichnung
  assert.equal(naechsterVorschlag({ ...z, vorhanden: 1 }), null);
  // sobald ein Teil zu sehen ist, entscheiden wieder die gewohnten Regeln
  assert.equal(naechsterVorschlag(lage({ teile: 1, zeichnungen: 1, gewaehlt: "leer" }))?.id, "teil-anklicken");
  // ohne jede Zeichnung bleibt die leere Szene bei „Dein erstes Teil“
  assert.equal(naechsterVorschlag(lage({ teile: 0, zeichnungen: 0 }))?.id, "erstes");
});

test("Offene Zeichnung (nur eine Linie, ein offener Linienzug): „Zeichnung noch offen“ sagt, was fehlt – „Zeichnung hochziehen“ erst mit einer geschlossenen Form", () => {
  exportiertBei.value = null;
  const offen = lage({ teile: 0, zeichnungen: 1, vorhanden: 0, geschlossen: false });
  assert.deepEqual(kurz(merken(naechsterVorschlag(offen))), OFFEN);
  // auch mit gewählter Linie und gleich nach dem Zeichnen
  assert.equal(naechsterVorschlag({ ...offen, gewaehlt: "kurve", zuletzt: ["kurven.polylinie"] })?.id, "offen");
  // geschlossene und offene Zeichnung zugleich: die geschlossene lässt sich hochziehen
  assert.deepEqual(kurz(naechsterVorschlag({ ...offen, zeichnungen: 2, geschlossen: true })), HOCHZIEHEN);
  // noch nicht bekannt (die gezeichneten Flächen werden gerade bestimmt): keine Karte statt kurz der falschen
  assert.equal(naechsterVorschlag({ ...offen, geschlossen: undefined }), null);
  // ohne den Befehl „Rechteck“ bleibt der Satz, nur ohne Knopf; ohne den Befehl zum Hochziehen gilt „Dein erstes Teil“ wie bisher
  const ohneRechteck = merken(naechsterVorschlag({ ...offen, gebaut: (id) => id !== "kurven.rechteck" }));
  assert.deepEqual(kurz(ohneRechteck), { ...OFFEN, knopf: undefined });
  assert.equal(naechsterVorschlag({ ...offen, gebaut: (id) => id !== "koerper.hochziehen" })?.id, "erstes");
  // Gegenproben: läuft ein Befehl (der Linienzug wird noch gezeichnet) – nichts; ein sichtbares Teil daneben – die gewohnten Regeln
  assert.equal(naechsterVorschlag({ ...offen, laeuft: true }), null);
  assert.equal(naechsterVorschlag(lage({ teile: 1, zeichnungen: 1, geschlossen: false, gewaehlt: "leer" }))?.id, "teil-anklicken");
});

test("Geschlossen aus den gezeichneten Flächen: fertig bestimmt gilt die Zahl; beim Neubestimmen das letzte Ergebnis nur bei denselben Zeichnungen", () => {
  const o = (id: string, extra: Record<string, unknown> = {}) => ({ ...koerperObjekt(id), ...extra }) as SzObjekt;
  const linie = o("s", { art: "skizze" }), teil = o("k"), versteckt = o("v", { art: "skizze", sichtbar: false });
  const merker = geschlossenMerken();
  assert.equal(merker([linie], null), undefined, "noch nie bestimmt: unbekannt");
  assert.equal(merker([linie, teil], 0), false, "eine offene Linie: keine Fläche");
  // Wählen, ein Teil ändern, Verstecktes dazu: die App bestimmt neu, die sichtbaren Zeichnungen sind dieselben – das letzte Ergebnis bleibt
  assert.equal(merker([linie, teil], null), false);
  assert.equal(merker([linie, o("k2"), versteckt], null), false);
  // ein Rechteck dazugezeichnet (die Zeichnung ist ein neues Objekt): unbekannt, bis die Flächen bestimmt sind
  const mitRechteck = o("s", { art: "skizze", name: "mit Rechteck" });
  assert.equal(merker([mitRechteck, teil], null), undefined);
  assert.equal(merker([mitRechteck, teil], 1), true);
  assert.equal(merker([mitRechteck], null), true);
  // Gegenprobe: gleich aussehend, aber ein anderes Objekt – unbekannt; eine Zeichnung weniger – unbekannt
  assert.equal(merker([o("s", { art: "skizze", name: "mit Rechteck" })], null), undefined);
  assert.equal(merker([], null), undefined);
  // Folge für die Karte: solange unbekannt, keine; dann die richtige
  assert.equal(naechsterVorschlag(lage({ zeichnungen: 1, geschlossen: merker([mitRechteck], null) }))?.id, "hochziehen");
});

test("Werden die gezeichneten Flächen gerade bestimmt, gilt ihre alte Zahl nicht: nach dem Löschen des Rechtecks und nach dem Schließen der Linie keine Karte, bis sie bestimmt sind – nie kurz die falsche", () => {
  exportiertBei.value = null;
  const o = (id: string, extra: Record<string, unknown> = {}) => ({ ...koerperObjekt(id), ...extra }) as SzObjekt;
  // Die gezeichneten Flächen, wie die App sie hält (app/regionen.ts): ob sie gerade neu bestimmt werden, und das letzte Ergebnis
  const flaechen = (rechnet: boolean, anzahl: number) => ({ rechnet: { value: rechnet }, flaechen: { value: Array.from({ length: anzahl }, () => ({})) } });
  const merker = geschlossenMerken();
  // Die Karte aus der Szene wie in „Geführt“
  const karte = (objekte: SzObjekt[], f: ReturnType<typeof flaechen>) => {
    const { vorhanden, sichtbar, zeichnungen, exportierbar } = sichtbareTeile(objekte);
    const geschlossen = geschlossenFuer(merker, objekte, { teile: sichtbar, zeichnungen }, f);
    return naechsterVorschlag(lage({ teile: sichtbar, zeichnungen, vorhanden, druckbar: exportierbar, geschlossen }))?.id ?? null;
  };
  const rechteck = o("r", { art: "skizze" });
  assert.equal(karte([rechteck], flaechen(true, 0)), null, "wird zum ersten Mal bestimmt: keine Karte");
  assert.equal(karte([rechteck], flaechen(false, 1)), "hochziehen");
  assert.equal(karte([rechteck], flaechen(true, 1)), "hochziehen", "Wählen: neu bestimmt, dieselbe Zeichnung – die Karte bleibt");
  // Rechteck gelöscht, eine Linie gezeichnet: noch steht die alte Zahl (1) da – keine Karte statt „Zeichnung hochziehen“ samt Knopf
  const linie = o("l", { art: "skizze" });
  assert.equal(karte([linie], flaechen(true, 1)), null);
  assert.equal(karte([linie], flaechen(false, 0)), "offen");
  // Die Linie geschlossen (ein neues Objekt): noch steht die alte Zahl (0) da – keine Karte statt „Zeichnung noch offen“
  const geschlosseneLinie = o("l", { art: "skizze", name: "geschlossen" });
  assert.equal(karte([geschlosseneLinie], flaechen(true, 0)), null);
  assert.equal(karte([geschlosseneLinie], flaechen(false, 1)), "hochziehen");
  // Gegenprobe: ist ein Teil zu sehen oder keine Zeichnung da, wird nicht gefragt – die Flächen werden gar nicht gelesen
  const nichtLesen = {
    rechnet: {
      get value(): boolean {
        throw new Error("gelesen");
      },
    },
    flaechen: {
      get value(): never[] {
        throw new Error("gelesen");
      },
    },
  };
  assert.equal(geschlossenFuer(merker, [geschlosseneLinie, o("k")], { teile: 1, zeichnungen: 1 }, nichtLesen), undefined);
  assert.equal(geschlossenFuer(merker, [], { teile: 0, zeichnungen: 0 }, nichtLesen), undefined);
});

test("Nichts Sichtbares zum Speichern: der Export-Vorschlag kommt nicht, wenn das einzige Teil ausgeblendet ist", () => {
  exportiertBei.value = null;
  // das Teil wurde gebohrt und ausgeblendet: es gibt ein Teil, aber keines ist zu sehen – weder Speichern noch „Dein erstes Teil“
  const versteckt = lage({ teile: 0, vorhanden: 1, druckbar: 0, gewaehlt: "leer", zuletzt: [LOCH] });
  assert.equal(naechsterVorschlag(versteckt), null);
  // sichtbar, aber nichts exportierbar (alles „Im Export“ aus): auch kein Speichern
  assert.notEqual(naechsterVorschlag(lage({ teile: 1, druckbar: 0, gewaehlt: "koerper", zuletzt: [LOCH] }))?.id, "export");
  // Gegenprobe: mit einem sichtbaren, exportierbaren Teil kommt er
  assert.equal(naechsterVorschlag(lage({ teile: 1, druckbar: 1, gewaehlt: "koerper", zuletzt: [LOCH] }))?.id, "export");
});

test("Teile da, aber keines sichtbar: kein Vorschlag, auch nicht „Dein erstes Teil“; erst eine wirklich leere Szene schlägt es vor", () => {
  exportiertBei.value = null;
  for (const zuletzt of [[], ["koerper.quader"], [LOCH]]) assert.equal(naechsterVorschlag(lage({ teile: 0, vorhanden: 2, gewaehlt: "leer", zuletzt })), null, zuletzt.join());
  assert.equal(naechsterVorschlag(lage({ teile: 0, vorhanden: 0 }))?.id, "erstes");
  // Gegenprobe: ist eines davon wieder zu sehen, geht es wie gewohnt weiter
  assert.equal(naechsterVorschlag(lage({ teile: 1, vorhanden: 2, gewaehlt: "leer" }))?.id, "teil-anklicken");
});

test("Loch nur, wenn das gewählte Teil eine ebene Fläche hat: Kugel gewählt (Quader ausgeblendet) → kein Loch-Vorschlag", () => {
  const kugel = lage({ teile: 1, gewaehlt: "koerper", zuletzt: ["koerper.quader"], ebeneFlaeche: false });
  assert.equal(naechsterVorschlag(kugel), null);
  // Gegenproben: mit ebener Fläche und bei unbekannter Info (noch nicht berechnet) bleibt der Vorschlag
  assert.equal(naechsterVorschlag({ ...kugel, ebeneFlaeche: true })?.id, "loch");
  assert.equal(naechsterVorschlag({ ...kugel, ebeneFlaeche: undefined })?.id, "loch");
});

test("exportBeobachten: ein geschriebener Export merkt den Stand der exportierten Szene; ohne Schreiben bleibt alles beim Alten", () => {
  exportiertBei.value = null;
  const geschrieben = signal<Szene | null>(null);
  const weg = exportBeobachten(geschrieben);
  assert.equal(exportiertBei.value, null, "Abbruch (Esc, Speichern-Dialog zu): es wird nichts gesetzt");
  const szene = leereSzene();
  geschrieben.value = szene;
  assert.equal(exportiertBei.value, szenenStand(szene));
  // ein weiterer Export einer neuen Szene setzt den neuen Stand
  const spaeter = { ...leereSzene() };
  geschrieben.value = spaeter;
  assert.equal(exportiertBei.value, szenenStand(spaeter));
  assert.notEqual(szenenStand(spaeter), szenenStand(szene));
  weg();
  exportiertBei.value = null;
});

test("Alltagssprache: Titel, Sätze und Knöpfe aller Vorschläge sind frei von Fachwörtern", () => {
  assert.ok(alle.length >= 4);
  for (const v of alle) {
    const texte = [v.titel, v.text, ...(v.knopf ? [v.knopf.name] : [])];
    for (const t of texte) assert.deepEqual(fachwoerterIn(t), [], t);
  }
});

console.log(`naechster-test: ${n} Fälle grün`);
