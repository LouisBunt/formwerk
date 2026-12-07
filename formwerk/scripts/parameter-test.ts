// Tests für Voll-CAD Etappe 2a – Globale Parameter, Formeln & Automatisches 1-Undo-Nachrechnen (WASM + nativ):
//   node scripts/parameter-test.ts [--kern=nativ]

import assert from "node:assert/strict";
import { kernSetzen, laden, rueckgaengig, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { anforderung, antworten, type Antwort, starten, zahlLesen } from "../src/befehle/rahmen.ts";
import { projektLesen, projektSchreiben } from "../src/app/projekt.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import {
  formelAuswerten,
  formelNamen,
  formelTextFuerBindung,
  formelUmbenennen,
  variableNamePruefen,
  variablenAufloesen,
  verwendungenZaehlen,
} from "../src/parameter/parameter.ts";
import { PARAMETER_LOESCHEN, PARAMETER_SETZEN, PARAMETER_UMBENENNEN, parameterBefehleAnmelden } from "../src/parameter/nachrechnen.ts";
import { massAendern, massAnlegen } from "../src/skizze/bedingungen.ts";
import { leeresModell } from "../src/skizze/modell.ts";
import { rechteckZeichnen } from "../src/skizze/skizze.ts";
import { leereSzene, LEERE_AUSWAHL, mitObjekt, neueId, type SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { koerpermassAnmelden } from "../src/werkzeuge/koerpermass.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}

const kern = await kernLaden();
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
koerpermassAnmelden();
bohrungAnmelden();
parameterBefehleAnmelden();

let n = 0;
async function test(name: string, f: () => void | Promise<void>) {
  const t0 = Date.now();
  await f();
  n++;
  console.log(`✓ [${kernArt}] ${name} (${Date.now() - t0} ms)`);
}

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 15000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was}`);
    await schlaf(2);
  }
}

async function bedienen(id: string, ...antwortenListe: Antwort[]) {
  const lauf = starten(id);
  for (const a of antwortenListe) {
    await warteAuf(() => anforderung.value, `${id} Anforderung`);
    assert.equal(antworten(a), true, `${id}: Antwort abgewiesen`);
  }
  const erg = await lauf;
  assert.equal(erg.status, "fertig", `${id}: ${erg.meldung ?? erg.status}`);
  return erg;
}

const klick = (p: Vec3, extra: { objekt?: string; tag?: number } = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");
const nahe = (a: number, b: number, tol = 1e-4) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const frisch = () => laden({ szene: leereSzene(), auswahl: LEERE_AUSWAHL });

// ── 1–4: Reine Formel- und Variablen-Engine ────────────────────────────────────────────────────────────────────

await test("Formel-Parser: Dezimalkomma, Einheiten, Funktionen, Variablen und Fehler", () => {
  assert.deepEqual(formelAuswerten("2,4"), { ok: true, wert: 2.4, namen: [] });
  assert.deepEqual(formelAuswerten("2 cm + 5 mm"), { ok: true, wert: 25, namen: [] });
  assert.deepEqual(formelAuswerten("1 in"), { ok: true, wert: 25.4, namen: [] });
  assert.deepEqual(formelAuswerten("150%"), { ok: true, wert: 1.5, namen: [] });
  assert.deepEqual(formelAuswerten("45°"), { ok: true, wert: 45, namen: [] });
  assert.deepEqual(formelAuswerten("max(wand; 1,6) + innen", { wand: 2.4, innen: 40 }), { ok: true, wert: 42.4, namen: ["wand", "innen"] });
  assert.deepEqual(formelAuswerten("round(breite / 3; 2)", { breite: 10 }), { ok: true, wert: 3.33, namen: ["breite"] });
  assert.deepEqual(formelNamen("innen + 2 * wand + pi"), ["innen", "wand"]);
  assert.equal(formelTextFuerBindung("40 + 20"), undefined);
  assert.equal(formelTextFuerBindung(" innen + 2 * wand "), "innen + 2 * wand");
  const tippfehler = formelAuswerten("wnd + 1", { wand: 2.4 });
  assert.equal(tippfehler.ok, false);
  if (!tippfehler.ok) assert.match(tippfehler.fehler, /meintest du „wand“/);
  assert.equal(formelAuswerten("10 / 0").ok, false);
});

await test("Variablen auflösen: Vorwärtsbezüge, Zyklusprüfung und unabhängige Werte", () => {
  const st = variablenAufloesen([
    { name: "aussen", ausdruck: "innen + 2 * wand" },
    { name: "innen", ausdruck: "40" },
    { name: "wand", ausdruck: "2,4" },
  ]);
  assert.deepEqual({ ...st.fehler }, {});
  assert.ok(nahe(st.werte.aussen, 44.8));
  assert.ok(nahe(st.werte.innen, 40));
  assert.ok(nahe(st.werte.wand, 2.4));

  const kreis = variablenAufloesen([
    { name: "ok_wert", ausdruck: "10" },
    { name: "a", ausdruck: "b + 1" },
    { name: "b", ausdruck: "a + 1" },
  ]);
  assert.equal(kreis.werte.ok_wert, 10, "unabhängige Variable bleibt gültig");
  assert.match(kreis.fehler.a ?? "", /Kreisbezug/);
  assert.match(kreis.fehler.b ?? "", /Kreisbezug/);

  assert.ok(variableNamePruefen("pi", []) !== null);
  assert.ok(variableNamePruefen("mm", []) !== null);
  assert.ok(variableNamePruefen("2x", []) !== null);
  assert.equal(variableNamePruefen("wand_1", ["innen"]), null);
  // Prototyp-Namen wie „constructor“ oder „toString“ kollidieren nicht mit Object.prototype
  const proto = variablenAufloesen([{ name: "constructor", ausdruck: "2" }, { name: "toString", ausdruck: "constructor * 3" }]);
  assert.deepEqual({ ...proto.fehler }, {});
  assert.equal(proto.werte.constructor, 2);
  assert.equal(proto.werte.toString, 6);
});

await test("formelUmbenennen: ersetzt nur ganze Bezeichner, nie Teilstrings oder Funktionen", () => {
  assert.equal(formelUmbenennen("a + abstand + max(a; 2) + a_2", "a", "breite"), "breite + abstand + max(breite; 2) + a_2");
  assert.equal(formelUmbenennen("min(wand; 2)", "min", "x"), "min(wand; 2)");
});

await test("zahlLesen nutzt aktuelle Projekt-Variablen aus zustand.ts automatisch", async () => {
  frisch();
  const erg = await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "wand", ausdruck: "2,4" }, { name: "innen", ausdruck: "40" }] } });
  assert.equal(erg.status, "fertig");
  assert.ok(nahe(zahlLesen("innen + 2 * wand")!, 44.8));
  assert.equal(zahlLesen("unbekannt"), null);
});

// ── 5–10: Kern-E2E-Tests (WASM + nativ) ────────────────────────────────────────────────────────────────────────

await test("Quader mit Formel-Bindung: Parameter ändern rechnet atomar nach, 1× Undo & Redo stellt beides her", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, {
    parameter: { variablen: [{ name: "breite", ausdruck: "40" }, { name: "wand", ausdruck: "2,4" }] },
  });
  await bedienen(
    "koerper.quader",
    klick([0, 0, 0]),
    { art: "werte", werte: [44.8, 20], formeln: ["breite + 2 * wand", undefined] },
    { art: "werte", werte: [10] },
  );
  const q0 = koerper()[0];
  assert.equal(q0.erzeuger?.formeln?.breite, "breite + 2 * wand");
  const info0 = await kern.anfrage("info", { handle: q0.handle });
  assert.ok(nahe(info0.volumen, 44.8 * 20 * 10));

  // Parameter ändern → Quader wächst atomar auf 64,8 × 20 × 10
  const erg = await starten(PARAMETER_SETZEN, {
    parameter: { variablen: [{ name: "breite", ausdruck: "60" }, { name: "wand", ausdruck: "2,4" }] },
  });
  assert.equal(erg.status, "fertig", erg.meldung);
  const q1 = koerper()[0];
  assert.equal(q1.id, q0.id, "Objekt-Id bleibt erhalten");
  assert.equal(q1.erzeuger?.parameter.breite, 64.8);
  assert.equal(q1.erzeuger?.formeln?.breite, "breite + 2 * wand");
  const info1 = await kern.anfrage("info", { handle: q1.handle });
  assert.ok(nahe(info1.volumen, 64.8 * 20 * 10));

  // 1× Undo stellt Variable UND Quader gemeinsam wieder her
  rueckgaengig();
  assert.equal(zustand.value.szene.variablen.find((v) => v.name === "breite")?.ausdruck, "40");
  assert.equal(koerper()[0].erzeuger?.parameter.breite, 44.8);
  const infoUndo = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(infoUndo.volumen, 44.8 * 20 * 10));

  // 1× Redo stellt wieder 60 und 64,8 her
  wiederholen();
  assert.equal(zustand.value.szene.variablen.find((v) => v.name === "breite")?.ausdruck, "60");
  assert.equal(koerper()[0].erzeuger?.parameter.breite, 64.8);
});

await test("Mehrere Körper (Zylinder + Kugel) an demselben Parameter: beide rechnen atomar in 1 Schritt nach", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "r_aussen", ausdruck: "15" }, { name: "h_teil", ausdruck: "20" }] } });
  await bedienen(
    "koerper.zylinder",
    klick([0, 0, 0]),
    { art: "werte", werte: [15], formeln: ["r_aussen"] },
    { art: "werte", werte: [20], formeln: ["h_teil"] },
  );
  await bedienen(
    "koerper.kugel",
    klick([60, 0, 0]),
    { art: "werte", werte: [7.5], formeln: ["r_aussen / 2"] },
  );
  assert.equal(koerper().length, 2);
  assert.equal(verwendungenZaehlen(zustand.value.szene).get("r_aussen")?.gesamt, 2);

  // Parameter ändern → beide Körper rechnen in EINEM Schritt nach
  const erg = await starten(PARAMETER_SETZEN, {
    parameter: { variablen: [{ name: "r_aussen", ausdruck: "24" }, { name: "h_teil", ausdruck: "30" }] },
  });
  assert.equal(erg.status, "fertig", erg.meldung);
  const z1 = koerper().find((o) => o.erzeuger?.art === "zylinder")!;
  const k1 = koerper().find((o) => o.erzeuger?.art === "kugel")!;
  assert.equal(z1.erzeuger?.parameter.radius, 24);
  assert.equal(z1.erzeuger?.parameter.hoehe, 30);
  assert.equal(k1.erzeuger?.parameter.radius, 12);
  assert.ok(nahe((await kern.anfrage("info", { handle: z1.handle })).volumen, Math.PI * 24 * 24 * 30, 1e-3));
  assert.ok(nahe((await kern.anfrage("info", { handle: k1.handle })).volumen, (4 / 3) * Math.PI * 12 ** 3, 1e-3));

  // 1× Undo stellt beide Körper und beide Parameter zurück
  rueckgaengig();
  assert.equal(koerper().find((o) => o.erzeuger?.art === "zylinder")!.erzeuger?.parameter.radius, 15);
  assert.equal(koerper().find((o) => o.erzeuger?.art === "kugel")!.erzeuger?.parameter.radius, 7.5);
});

await test("Skizzenmaß mit Formel: Parameter ändern aktualisiert Skizze atomar (1-Undo)", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "breite", ausdruck: "40" }] } });
  const m0 = rechteckZeichnen(leeresModell(), [0, 0], [20, 10]).modell;
  const linieUnten = m0.elemente[0]!;
  const mitMass = massAnlegen(m0, "laenge", [linieUnten.n], 20, [10, -4]);
  assert.equal(mitMass.ok, true);
  if (!mitMass.ok) return;
  const mitFormel = massAendern(mitMass.modell, mitMass.n, 20, "breite / 2");
  assert.equal(mitFormel.ok, true);
  if (!mitFormel.ok) return;
  const skId = neueId("sk");
  const skizze: Extract<SzObjekt, { art: "skizze" }> = {
    id: skId,
    name: "Skizze 1",
    art: "skizze",
    ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] },
    platzierung: EINS,
    sichtbar: true,
    gesperrt: false,
    modell: mitFormel.modell,
  };
  laden({ szene: mitObjekt(zustand.value.szene, skizze), auswahl: LEERE_AUSWAHL });
  assert.equal(verwendungenZaehlen(zustand.value.szene).get("breite")?.gesamt, 1);

  const erg = await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "breite", ausdruck: "80" }] } });
  assert.equal(erg.status, "fertig", erg.meldung);
  const skNeu = zustand.value.szene.objekte.get(skId) as Extract<SzObjekt, { art: "skizze" }>;
  const massNeu = skNeu.modell.masse.find((x) => x.n === mitMass.n)!;
  assert.equal(massNeu.wert, 40);
  assert.equal(massNeu.formel, "breite / 2");

  rueckgaengig();
  const skUndo = zustand.value.szene.objekte.get(skId) as Extract<SzObjekt, { art: "skizze" }>;
  assert.equal(skUndo.modell.masse.find((x) => x.n === mitMass.n)!.wert, 20);
  assert.equal(zustand.value.szene.variablen[0]?.ausdruck, "40");
});

await test("Atomarer Rollback bei Fehler: Szene, Variablen und Kern-Handles bleiben sauber", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "breite", ausdruck: "30" }] } });
  await bedienen("koerper.quader", klick([0, 0, 0]), { art: "werte", werte: [30, 20], formeln: ["breite", undefined] }, { art: "werte", werte: [10] });
  const zVorher = zustand.value;
  const hVorher = (await kern.anfrage("status", {})).handles;

  // Negativer Wert für Quader-Breite → muss scheitern und alles unverändert lassen
  const erg = await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "breite", ausdruck: "-10" }] } });
  assert.equal(erg.status, "fehler");
  assert.equal(zustand.value, zVorher, "Zustand komplett unverändert nach Rollback");
  const hNachher = (await kern.anfrage("status", {})).handles;
  assert.equal(hNachher, hVorher, "keine geleakten Handles im Kern");
});

await test("Umbenennen & Löschen: Referenzen umschreiben, Abhängigkeit blocken, Körper-Bindung sauber lösen", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, {
    parameter: { variablen: [{ name: "wand", ausdruck: "2,4" }, { name: "doppelt", ausdruck: "wand * 2" }] },
  });
  await bedienen("koerper.quader", klick([0, 0, 0]), { art: "werte", werte: [24, 20], formeln: ["wand * 10", undefined] }, { art: "werte", werte: [10] });

  // Umbenennen: wand → wandstaerke
  const um = await starten(PARAMETER_UMBENENNEN, { parameter: { alt: "wand", neu: "wandstaerke" } });
  assert.equal(um.status, "fertig", um.meldung);
  assert.equal(zustand.value.szene.variablen.find((v) => v.name === "doppelt")?.ausdruck, "wandstaerke * 2");
  assert.equal(koerper()[0].erzeuger?.formeln?.breite, "wandstaerke * 10");

  // Löschen von wandstaerke geblockt, solange „doppelt“ davon abhängt
  const block = await starten(PARAMETER_LOESCHEN, { parameter: { name: "wandstaerke" } });
  assert.equal(block.status, "fehler");
  assert.match(block.meldung ?? "", /wird noch von „doppelt“ verwendet/);

  // Erst „doppelt“ löschen, dann „wandstaerke“ → Bindung am Quader wird gelöst, Breite 24 bleibt!
  assert.equal((await starten(PARAMETER_LOESCHEN, { parameter: { name: "doppelt" } })).status, "fertig");
  assert.equal((await starten(PARAMETER_LOESCHEN, { parameter: { name: "wandstaerke" } })).status, "fertig");
  assert.equal(zustand.value.szene.variablen.length, 0);
  assert.equal(koerper()[0].erzeuger?.formeln, undefined);
  assert.equal(koerper()[0].erzeuger?.parameter.breite, 24);
});

await test("Projekt-Rundlauf (.3mf): variablen und erzeuger.formeln überleben Speichern & Öffnen", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "wand", ausdruck: "3,2" }] } });
  await bedienen("koerper.quader", klick([0, 0, 0]), { art: "werte", werte: [32, 20], formeln: ["wand * 10", undefined] }, { art: "werte", werte: [10] });
  const datei = await projektSchreiben();
  frisch();
  assert.equal(zustand.value.szene.variablen.length, 0);
  assert.equal(koerper().length, 0);
  const geladen = await projektLesen(datei);
  laden({ szene: geladen, auswahl: LEERE_AUSWAHL });
  assert.deepEqual(zustand.value.szene.variablen, [{ name: "wand", ausdruck: "3,2" }]);
  assert.deepEqual(koerper()[0].erzeuger?.formeln, { breite: "wand * 10" });
});

await test("3D-Körpermaß mit Formel: globale Variable ändern verschiebt Quaderwand automatisch + 1-Undo", async () => {
  frisch();
  await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "abstand_x", ausdruck: "25" }] } });
  await bedienen("koerper.quader", klick([0, 0, 0]), { art: "werte", werte: [20, 10] }, { art: "werte", werte: [15] });
  const q = koerper()[0];
  const info0 = await kern.anfrage("info", { handle: q.handle });
  const links = info0.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[0] < -0.9)!;
  const rechts = info0.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[0] > 0.9)!;
  assert.ok(links && rechts);
  // Körpermaß mit Formelbindung „abstand_x“ anlegen
  const rMass = await starten("messen.mass", {
    parameter: {
      teile: [
        { objekt: q.id, art: "flaeche", tag: links.tag },
        { objekt: q.id, art: "flaeche", tag: rechts.tag },
      ],
      wert: 25,
      formel: "abstand_x",
    },
  });
  assert.equal(rMass.status, "fertig", rMass.meldung);
  const info1 = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(info1.max[0] - info1.min[0], 25, 1e-3), `Breite nach Maß: ${info1.max[0] - info1.min[0]}`);
  // Variable auf 40 ändern → Quaderwand folgt automatisch in 1 Undo-Schritt!
  const rVar = await starten(PARAMETER_SETZEN, { parameter: { variablen: [{ name: "abstand_x", ausdruck: "40" }] } });
  assert.equal(rVar.status, "fertig", rVar.meldung);
  const info2 = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(info2.max[0] - info2.min[0], 40, 1e-3), `Breite nach Parameter-Update: ${info2.max[0] - info2.min[0]}`);
  // 1× Rückgängig stellt Variable & Quaderbreite 25 atomar wieder her
  assert.equal(rueckgaengig(), true);
  const info3 = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(nahe(info3.max[0] - info3.min[0], 25, 1e-3), `Breite nach 1-Undo: ${info3.max[0] - info3.min[0]}`);
});

console.log(`\nAlle ${n} Parameter-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
