// Rahmen-Kern G2a über die Fernsteuerung (entwurf/plan-ideen-1-10.md §2.1 G2a, Paket W1-1): befehl.ausfuehren und
// befehl.antworten mit der Feld-Kurzschrift („breite=40“, „text="Hallo"“, „kursiv=an“, {feld, wert}, {text}) gegen
// einen Test-Befehl mit allen Feldarten – durch den Verteiler wie vom Kleber. Ein Schein-Kern reicht: der Befehl
// rechnet nichts. Dazu: Skripte bekommen keine Gleichheitsregel (sie sagen „fertig“ selbst), eine unpassende
// Feld-Antwort bricht mit antwort_passt_nicht samt Feldern und Beispielen ab, interne Befehle gehen nicht per Fern
// und fehlen in befehle.liste.
//   node scripts/fern-felder-test.ts
import assert from "node:assert/strict";
import { kernSetzen, zustand } from "../src/app/zustand.ts";
import { aktiv, anforderung, type Antwort } from "../src/befehle/rahmen.ts";
import { befehlAnmelden } from "../src/befehle/register.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { AnforderungBild, Ergebnis, Methode } from "../src/fern/protokoll.ts";
import { ausfuehren, type FernKontext, fehlerBild, fernOffen, fernSteuert } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";

kernSetzen({ anfrage: async () => ({}) } as unknown as KernV2); // Schein-Kern (Sichern/Aufräumen laufen ins Leere)
methodenSzeneAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  await f();
  assert.equal(aktiv.peek(), null, `${name}: Befehl läuft noch`);
  assert.equal(anforderung.peek(), null, `${name}: Anforderung steht noch`);
  assert.equal(fernSteuert.peek(), null, `${name}: fernSteuert steht noch`);
  assert.equal(fernOffen.peek(), null, `${name}: fernOffen steht noch`);
  n++;
  console.log(`✓ ${name}`);
};

const kontext = (): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "claude-code", cwd: null }, zeitlimitMs: 0 });
const rufen = async <M extends Methode>(m: M, p: Record<string, unknown>): Promise<Ergebnis<M>> => (await ausfuehren(m, p, kontext())) as Ergebnis<M>;
async function fehler(m: Methode, p: Record<string, unknown>, kuerzel: string) {
  try {
    const r = await rufen(m, p);
    assert.fail(`${m}: Fehler ${kuerzel} erwartet, kam ${JSON.stringify(r).slice(0, 300)}`);
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `${m}: erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return { text: f.text, daten: (f.daten ?? {}) as Record<string, any> };
  }
}

// Test-Befehl: Zahlen und Text in der Leiste, Regler und Schalter auf der Seite; fertig legt einen Schritt an
const log: Antwort[] = [];
befehlAnmelden({
  id: "test.felder",
  name: "Test Felder",
  suchbegriffe: ["feldtest"],
  gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen",
  symbol: "·",
  beschreibung: "Test des Rahmen-Kerns G2a",
  ausfuehren: async (k) => {
    let s = { breite: 30, tiefe: 20, text: "", hoehe: 5, kursiv: false };
    for (;;) {
      const a = await k.frage({
        hinweis: "Schild einstellen – Enter übernimmt",
        punkt: false,
        fertigErlaubt: true,
        felder: [
          { name: "Breite", id: "breite", einheit: "mm", wert: s.breite, min: 10, max: 200 },
          { name: "Tiefe", id: "tiefe", einheit: "mm", wert: s.tiefe },
          { name: "Text", id: "text", art: "text", text: s.text },
          { name: "Höhe", id: "hoehe", art: "regler", einheit: "mm", wert: s.hoehe, min: 1, max: 50, schritt: 0.5, ort: "seite", abschnitt: "Maße" },
          { name: "Kursiv", id: "kursiv", art: "schalter", an: s.kursiv, ort: "seite" },
        ],
      });
      log.push(a);
      if (a.art === "fertig") return k.uebernehmen(`Schild ${s.breite}×${s.tiefe} „${s.text}“${s.kursiv ? " kursiv" : ""} H${s.hoehe}`, k.zustand());
      if (a.art === "werte") s = { ...s, breite: a.werte[0], tiefe: a.werte[1] ?? s.tiefe };
      else if (a.art === "text") s = { ...s, text: a.text };
      else if (a.art === "feld" && a.feld === "hoehe") s = { ...s, hoehe: a.wert as number };
      else if (a.art === "feld" && a.feld === "kursiv") s = { ...s, kursiv: a.wert as boolean };
      else k.ablehnen(`unerwartet: ${JSON.stringify(a)}`);
    }
  },
});
befehlAnmelden({ id: "test.intern", name: "Test intern", suchbegriffe: ["internzug"], gruppe: "transform", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Ziehen (intern)", intern: true, ausfuehren: async () => {} });

await test("befehl.ausfuehren mit „breite=40“, „text=\"Hallo\"“, „kursiv=an“, {feld, wert}, „fertig“ – ein Schritt", async () => {
  log.length = 0;
  const r = await rufen("befehl.ausfuehren", { id: "test.felder", antworten: ["breite=40", 'text="Hallo"', "kursiv=an", { feld: "hoehe", wert: 12 }, "fertig"] });
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.lauf?.schritte, ["Schild 40×20 „Hallo“ kursiv H12"]);
  assert.equal(r.verbraucht, 5);
  assert.deepEqual(log, [
    { art: "werte", werte: [40, 20] }, // Zahlenfeld der Leiste: die übrigen wie angezeigt
    { art: "text", text: "Hallo" },
    { art: "feld", feld: "kursiv", wert: true },
    { art: "feld", feld: "hoehe", wert: 12 },
    { art: "fertig" },
  ]);
});

await test("Skripte bekommen keine Gleichheitsregel: „breite=30“ beim schon gezeigten Wert bleibt eine Zahl, „fertig“ schließt", async () => {
  log.length = 0;
  const r = await rufen("befehl.ausfuehren", { id: "test.felder", antworten: ["breite=30", "fertig"] });
  assert.deepEqual(r.lauf?.schritte, ["Schild 30×20 „“ H5"]);
  assert.deepEqual(log, [{ art: "werte", werte: [30, 20] }, { art: "fertig" }]);
});

await test("offenLassen: die Frage zeigt Feldarten, Orte, Grenzen und Beispiele; befehl.antworten mit {text} und {feld, wert}", async () => {
  log.length = 0;
  const r = await rufen("befehl.ausfuehren", { id: "test.felder", antworten: ["40 25"], offenLassen: true });
  assert.equal(r.status, "wartet");
  const f = r.anforderung as AnforderungBild;
  assert.deepEqual(f.felder[0], { name: "Breite", id: "breite", einheit: "mm", wert: 40, min: 10, max: 200 });
  assert.deepEqual(f.felder[3], { name: "Höhe", id: "hoehe", art: "regler", einheit: "mm", wert: 5, min: 1, max: 50, schritt: 0.5, ort: "seite", abschnitt: "Maße" });
  assert.deepEqual(f.beispiel, ["<Breite> <Tiefe>", '"<Text>"', "hoehe=<Höhe>", "kursiv=an", "fertig"]);
  const r2 = await rufen("befehl.antworten", { antworten: [{ text: "Welt" }, { feld: "Höhe", wert: "7,5" }, "fertig"] });
  assert.equal(r2.status, "fertig");
  assert.deepEqual(r2.lauf?.schritte, ["Schild 40×25 „Welt“ H7.5"]);
  assert.deepEqual(log.slice(1), [{ art: "text", text: "Welt" }, { art: "feld", feld: "hoehe", wert: 7.5 }, { art: "fertig" }]);
});

await test("Unpassende Feld-Antwort: antwort_passt_nicht (form) mit Grund, Feldern und Beispielen – nichts übernommen", async () => {
  const vorher = zustand.peek();
  for (const [antwort, muster] of [
    ["breite=5", /Feld „Breite“: 5 liegt unter dem kleinsten Wert 10/],
    ["hoehe=99", /Feld „Höhe“: 99 liegt über dem größten Wert 50/],
    ["kursiv=vielleicht", /Feld „Kursiv“ ist ein Schalter/],
    ["farbe=rot", /kein Feld „farbe“ \(Felder: breite, tiefe, text, hoehe, kursiv\)/],
    ['"offen', /kein gültiger Text in Anführungszeichen/],
  ] as const) {
    const { daten } = await fehler("befehl.ausfuehren", { id: "test.felder", antworten: [antwort] }, "antwort_passt_nicht");
    assert.equal(daten.art, "form", antwort);
    assert.match(daten.grund, muster);
    assert.match(daten.grund, /passend wäre: <Breite> <Tiefe> \| "<Text>" \| hoehe=<Höhe>/, antwort);
    assert.equal(daten.anforderung.felder[4].art, "schalter");
  }
  assert.equal(zustand.peek(), vorher, "nichts übernommen");
});

await test("Interne Befehle: befehl.ausfuehren → verboten, befehle.liste kennt sie nicht; die Gruppe „erzeuger“ gibt es", async () => {
  const { text } = await fehler("befehl.ausfuehren", { id: "test.intern" }, "verboten");
  assert.match(text, /interner Befehl der Oberfläche/);
  const alle = await rufen("befehle.liste", { skript: false });
  assert.equal(alle.befehle.some((b) => b.id === "test.intern"), false);
  assert.equal((await rufen("befehle.liste", { ids: ["test.intern"], skript: false })).befehle.length, 0);
  assert.equal((await rufen("befehle.liste", { suche: "internzug", skript: false })).befehle.length, 0);
  assert.deepEqual((await rufen("befehle.liste", { gruppe: "erzeuger", skript: false })).befehle.map((b) => b.id), ["test.felder"]);
});

console.log(`\nAlle ${n} Fern-Feld-Tests bestanden.`);
