// SSR-UI-Test für Etappe 5 & 7: FreiformPanel (Einstiegs-Chip, „Käfig formen“ & „Pinsel“, DE & EN) + Stil-Tokens.

import assert from "node:assert/strict";
import { renderToString } from "preact-render-to-string";
import { FreiformPanel } from "../src/app/ui/Freiform.tsx";
import { laden } from "../src/app/zustand.ts";
import { grundformErzeugen } from "../src/freiform/grundformen.ts";
import { freiformAktualisieren, freiformBetreten, freiformVerlassen } from "../src/freiform/modus.ts";
import { kaefigZuSubdNetz } from "../src/freiform/subd.ts";
import { spracheSetzen } from "../src/sprache/sprache.ts";
import { leereSzene, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

let bestanden = 0;
function test(name: string, fn: () => void) {
  fn();
  bestanden++;
  console.log(`✓ ${name}`);
}

const kaefig = grundformErzeugen({ art: "quadkugel", radius: 30, segmente: 4 });
const netz = kaefigZuSubdNetz(kaefig, 2);
const obj: SzObjekt = {
  id: "ff-ui-1",
  name: "Test-Helm",
  art: "netz",
  netz,
  platzierung: EINS,
  sichtbar: true,
  gesperrt: false,
  druckbar: true,
  freiform: {
    modus: "kaefig",
    subdStufe: 2,
    symmetrie: { x: true, y: false, z: false, mittenClipping: true },
    kaefig,
  },
};

laden({ szene: mitObjekt(leereSzene(), obj), auswahl: { objekte: ["ff-ui-1"], teile: [] } });

test("Einstiegs-Chip erscheint bei gewähltem Freiform-Objekt vor dem Betreten", () => {
  spracheSetzen("de");
  freiformVerlassen();
  const html = renderToString(<FreiformPanel />);
  assert.ok(html.includes("Modellieren öffnen"), "Einstiegs-Chip muss sichtbar sein");
});

test("FreiformPanel rendert im Käfig-Modus alle SubD-Werkzeuge auf Deutsch", () => {
  spracheSetzen("de");
  assert.equal(freiformBetreten("ff-ui-1", "kaefig"), true);
  const html = renderToString(<FreiformPanel />);
  for (const text of ["Käfig formen", "Pinsel", "Herausziehen", "Innenrand", "Schleife", "Brücke", "Kantenschärfe", "Glättungsstufe", "Weicher Zug", "Spiegeln X"]) {
    assert.ok(html.includes(text), `Fehlt im Käfig-Panel (DE): ${text}`);
  }
});

test("FreiformPanel rendert im Pinsel-Modus alle 9 Pinsel (inkl. Kanten-Schliff & Schützen) auf Deutsch und Englisch", () => {
  spracheSetzen("de");
  freiformAktualisieren({ untermodus: "pinsel" });
  const htmlDe = renderToString(<FreiformPanel />);
  for (const text of ["Gummi-Gitter", "Ziehen", "Schlangenhaken", "Auftragen", "Falte", "Abflachen", "Kanten-Schliff", "Aufblasen", "Glätten", "Schützen", "Nähte glätten", "Neu vernetzen", "Formkern"]) {
    assert.ok(htmlDe.includes(text), `Fehlt im Pinsel-Panel (DE): ${text}`);
  }

  spracheSetzen("en");
  const htmlEn = renderToString(<FreiformPanel />);
  for (const text of ["Shape cage", "Elastic lattice", "Brush", "Snake hook", "Clay buildup", "Crease", "Flatten", "Bevel edge", "Inflate", "Freeze", "Smooth seams", "Remesh", "Target form"]) {
    assert.ok(htmlEn.includes(text), `Fehlt im Pinsel-Panel (EN): ${text}`);
  }
});

test("FreiformPanel rendert den Gummi-Gitter-Modus auf Deutsch und Englisch", () => {
  spracheSetzen("de");
  freiformAktualisieren({ untermodus: "gitter" });
  const htmlDe = renderToString(<FreiformPanel />);
  for (const text of ["Gitter-Feinheit", "Oben weiten", "Oben verjüngen", "Mitte einziehen", "Wölben", "Einbacken"]) {
    assert.ok(htmlDe.includes(text), `Fehlt im Gummi-Gitter-Panel (DE): ${text}`);
  }

  spracheSetzen("en");
  const htmlEn = renderToString(<FreiformPanel />);
  for (const text of ["Lattice density", "Flare top", "Taper top", "Pinch middle", "Arch", "Bake"]) {
    assert.ok(htmlEn.includes(text), `Fehlt im Gummi-Gitter-Panel (EN): ${text}`);
  }
  spracheSetzen("de");
  freiformVerlassen();
});

console.log(`\nAlle ${bestanden} Freiform-UI-Tests bestanden.`);
