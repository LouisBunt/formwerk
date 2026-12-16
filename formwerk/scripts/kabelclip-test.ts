// Tests für das mitgelieferte Plugin "kabelclip" (rein + echte Zelle + Kern + Befehl/Speichern/Undo).
// node scripts/kabelclip-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import type { BauOptionen } from "../src/erzeuger/typen.ts";
import type { SkriptAntwort } from "../src/fern/protokoll.ts";
import type { Handle, KernV2 } from "../src/kern2/protokoll.ts";
import { zellenArt, zellenBefehlFuer, type ZellPlan } from "../src/plugins/bruecke.ts";
import { Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

type Befestigungsart = "kleben" | "schrauben";

const K = (await import("../plugins/kabelclip/plugin.js" as string)) as {
  kabelclipPlanen(p: unknown): { ok: true; plan: { volumen: number; gesamtBreite: number; gesamtTiefe: number; breite: number } } | { ok: false; fehler: string; feld: string };
};

// Unabhängige analytische Erwartungswerte direkt aus den Parametern (nicht aus plan kopiert)
function erwartetAusParametern(d: number, w: number, b: number, art: Befestigungsart) {
  const r = d / 2;
  const R = r + w;
  const a = (0.75 * d) / 2;
  const streifen = (rad: number) => a * Math.sqrt(rad * rad - a * a) + rad * rad * Math.asin(a / rad);
  const schlitz = streifen(R) - streifen(r);
  const querschnitt = 2 * R * R + 0.5 * Math.PI * R * R - Math.PI * r * r - schlitz;
  const dSchraube = 3.5;
  const lasche = art === "schrauben" ? dSchraube + 2 * w : 0;
  const volumen = querschnitt * b + (art === "schrauben" ? 2 * lasche * w * b - 2 * Math.PI * (dSchraube / 2) ** 2 * w : 0);
  const halbX = R + lasche;
  const tiefe = R + Math.sqrt(R * R - a * a);
  return {
    gesamtBreite: 2 * halbX,
    gesamtTiefe: tiefe,
    volumen,
    min: [-halbX, 0, 0] as [number, number, number],
    max: [halbX, tiefe, b] as [number, number, number],
  };
}

const nah = (a: number, b: number, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b} (±${tol})`);

// 1. Reine Plan-Tests (ohne Kern)
{
  for (const fall of [
    { kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "kleben" as const },
    { kabelDurchmesser: 8, wand: 2, breite: 14, befestigungsart: "schrauben" as const },
  ]) {
    const r = K.kabelclipPlanen(fall);
    assert.equal(r.ok, true);
    if (r.ok) {
      const soll = erwartetAusParametern(fall.kabelDurchmesser, fall.wand, fall.breite, fall.befestigungsart);
      nah(r.plan.gesamtBreite, soll.gesamtBreite, 1e-9);
      nah(r.plan.gesamtTiefe, soll.gesamtTiefe, 1e-9);
      nah(r.plan.volumen, soll.volumen, 1e-9);
    }
  }

  for (const [eingabe, feld] of [
    [{ kabelDurchmesser: 1, wand: 2.5, breite: 12, befestigungsart: "kleben" }, "kabelDurchmesser"],
    [{ kabelDurchmesser: 16, wand: 2.5, breite: 12, befestigungsart: "kleben" }, "kabelDurchmesser"],
    [{ kabelDurchmesser: 6, wand: 0.5, breite: 12, befestigungsart: "kleben" }, "wand"],
    [{ kabelDurchmesser: 6, wand: 6, breite: 12, befestigungsart: "kleben" }, "wand"],
    [{ kabelDurchmesser: 6, wand: 2.5, breite: 5, befestigungsart: "kleben" }, "breite"],
    [{ kabelDurchmesser: 6, wand: 2.5, breite: 35, befestigungsart: "kleben" }, "breite"],
    [{ kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "magnet" }, "befestigungsart"],
  ] as const) {
    const r = K.kabelclipPlanen(eingabe);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.feld, feld);
  }

  console.log("✓ Reine Plan-Tests und Grenzwerte bestanden");
}

// 2. Bau über die echte Zelle gegen den Kern
const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") {
  kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
} else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);

const entladen = await zellenPluginLaden("kabelclip");

try {
  const art = zellenArt({ id: "kabelclip", mitgeliefert: true }, "kabelclip");
  const befehlId = zellenBefehlFuer({ id: "kabelclip", mitgeliefert: true }, "kabelclip");
  const def = erzeugerDef(art);
  assert.ok(def, `Erzeuger ${art} nicht angemeldet`);
  assert.deepEqual(def.plugin, { id: "kabelclip", name: "Kabelclip", version: "1.0.0" });

  for (const fall of [
    { kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "kleben" as const },
    { kabelDurchmesser: 8, wand: 2, breite: 14, befestigungsart: "schrauben" as const },
  ]) {
    const soll = erwartetAusParametern(fall.kabelDurchmesser, fall.wand, fall.breite, fall.befestigungsart);
    const r = await def.plan(fall);
    assert.equal(r.ok, true, `Plan fehlgeschlagen für ${fall.befestigungsart}`);
    if (!r.ok) continue;

    const cache = new Werkzeugbau(kern, { lebend: () => [] }).sitzung();
    const bau = await def.bauen(kern, r.plan, { signal: new AbortController().signal, cache, belegen: () => {} });

    assert.equal(bau.teile.length, 1);
    assert.equal(bau.teile[0].rolle, "kabelclip");
    assert.deepEqual(bau.teile[0].druckOben, [0, 0, 1]);

    const info = await kern.anfrage("info", { handle: bau.teile[0].handle });
    assert.equal(info.gueltig, true, "Körper ist ungültig");
    assert.equal(info.koerper, 1, "Genau ein Körper erwartet");

    const abw = Math.abs(info.volumen - soll.volumen) / soll.volumen;
    assert.ok(abw < 0.001, `Volumenabweichung zu groß (${fall.befestigungsart}): Ist=${info.volumen}, Soll=${soll.volumen}`);
    for (const i of [0, 1, 2]) {
      nah(info.min[i], soll.min[i], 0.01);
      nah(info.max[i], soll.max[i], 0.01);
    }

    console.log(`✓ Kern-Bau (${fall.befestigungsart}): gültig, Volumen=${info.volumen.toFixed(1)} mm³`);
  }

  // Abbruch vor dem Bau belegt keine Handles
  {
    const c = new AbortController();
    c.abort();
    const hs: Handle[] = [];
    const r = await def.plan({ kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "kleben" });
    assert.equal(r.ok, true);
    if (r.ok) {
      const opt: BauOptionen = { signal: c.signal, belegen: (h) => hs.push(h), cache: new Werkzeugbau(kern, { lebend: () => [] }).sitzung() };
      await assert.rejects(() => def.bauen(kern, r.plan as ZellPlan, opt));
      assert.deepEqual(hs, []);
    }
    console.log("✓ Abbruch vor dem Bau belegt kein Handle");
  }

  await kern.anfrage("aufraeumen", { lebend: [] });

  // 3. Echter Befehl: Beispiele abspielen, Bearbeiten, Speichern/Laden, 1-Schritt-Undo
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
  const Z = await import("../src/app/zustand.ts");
  const R = await import("../src/befehle/rahmen.ts");
  const B = await import("../src/befehle/register.ts");
  const A = await import("../src/erzeuger/ablauf.ts");
  const { antwortAuslegen } = await import("../src/fern/antwort.ts");
  Z.kernSetzen(kern);
  assert.ok(B.befehl(befehlId), `Befehl ${befehlId} nicht angemeldet`);
  if (!B.befehl("erzeuger.bearbeiten")) {
    B.befehlAnmelden({ id: "erzeuger.bearbeiten", name: "Parameter ändern", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "✎", beschreibung: "", suchbegriffe: [] });
  }
  A.erzeugerBearbeitenAnmelden();

  const objekte = () => [...Z.zustand.peek().szene.objekte.values()].filter((o) => o.art === "koerper");
  async function warte(f: () => boolean, text: string) {
    const ende = Date.now() + 30000;
    while (!f()) {
      if (Date.now() > ende) throw new Error(`Zeitüberschreitung ${text}: ${R.meldung.peek()?.text}`);
      await new Promise((r) => setTimeout(r, 2));
    }
  }
  async function bedienen(id: string, texte: SkriptAntwort[]) {
    const lauf = R.starten(id);
    for (const text of texte) {
      await warte(() => R.anforderung.peek() !== null || !R.aktiv.peek(), "Anforderung");
      const frage = R.anforderung.peek();
      assert.ok(frage, `${id} vorzeitig beendet: ${R.meldung.peek()?.text}`);
      const a = antwortAuslegen(text, frage);
      assert.ok(a.ok, JSON.stringify(a));
      R.antworten(a.antwort);
      await warte(() => R.anforderung.peek() !== frage || !R.aktiv.peek(), "Antwort");
    }
    const res = await lauf;
    assert.equal(res.status, "fertig");
    assert.ok(!res.abgelehnt, JSON.stringify(res));
  }

  for (const beispiel of B.befehl(befehlId)!.skript!.beispiele) {
    Z.uebernehmen("Leeren", { szene: { ...Z.zustand.peek().szene, objekte: new Map() }, auswahl: { objekte: [], teile: [] } });
    await bedienen(befehlId, beispiel.antworten);
    const os = objekte();
    assert.equal(os.length, beispiel.erwartet!.neu);
    const info = await kern.anfrage("info", { handle: os[0].handle });
    assert.ok(Math.abs(info.volumen - beispiel.erwartet!.volumen!) / beispiel.erwartet!.volumen! < 0.001);
    for (const i of [0, 1, 2]) {
      nah(info.min[i], beispiel.erwartet!.min![i], 0.01);
      nah(info.max[i], beispiel.erwartet!.max![i], 0.01);
    }
    assert.equal(os[0].erzeuger?.art, art);
    assert.deepEqual(os[0].erzeuger?.plugin, { id: "kabelclip", name: "Kabelclip", version: "1.0.0" });
  }
  console.log("✓ Alle Skriptbeispiele über den echten Befehl bestanden");

  // Bearbeiten + 1-Schritt-Undo + Redo + Speichern/Laden
  const alt = objekte()[0];
  Z.uebernehmen("Wählen", { szene: Z.zustand.peek().szene, auswahl: { objekte: [alt.id], teile: [] } });
  await bedienen("erzeuger.bearbeiten", ["breite=20", "fertig"]);
  const neu = objekte()[0];
  const soll20 = erwartetAusParametern(8, 2, 20, "schrauben");
  assert.equal(neu.id, alt.id);
  assert.equal(neu.erzeuger!.parameter.breite, 20);
  const info20 = await kern.anfrage("info", { handle: neu.handle });
  assert.ok(Math.abs(info20.volumen - soll20.volumen) / soll20.volumen < 0.001);

  Z.rueckgaengig();
  assert.equal(objekte()[0].erzeuger!.parameter.breite, 14);
  Z.wiederholen();
  assert.equal(objekte()[0].erzeuger!.parameter.breite, 20);

  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const datei = await projektSchreiben(Z.zustand.peek());
  const szene = await projektLesen(datei);
  Z.laden(alsZustand(szene));
  const geladen = objekte()[0];
  assert.equal(geladen.id, alt.id);
  assert.deepEqual(geladen.erzeuger, neu.erzeuger);
  const infoGeladen = await kern.anfrage("info", { handle: geladen.handle });
  assert.ok(Math.abs(infoGeladen.volumen - soll20.volumen) / soll20.volumen < 0.001);
  console.log("✓ Bearbeiten, Undo/Redo und 3MF-Speichern/Laden bestanden");

  await kern.anfrage("aufraeumen", { lebend: [] });
} finally {
  entladen();
  if ("beenden" in kern && typeof kern.beenden === "function") await kern.beenden();
}
