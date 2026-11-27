// Tests fuer das mitgelieferte Plugin "kabelclip" (rein + echte Zelle + Kern).
// node scripts/kabelclip-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import { zellenArt, type ZellPlan } from "../src/plugins/bruecke.ts";
import { Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

const K = (await import("../plugins/kabelclip/plugin.js" as string)) as {
  kabelclipPlanen(p: unknown): { ok: true; plan: { volumen: number; gesamtBreite: number; gesamtTiefe: number; breite: number } } | { ok: false; fehler: string; feld: string };
};

// 1. Reine Plan-Tests (ohne Kern)
{
  const r = K.kabelclipPlanen({ kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "kleben" });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.plan.gesamtBreite, 11);
    assert.ok(Math.abs(r.plan.gesamtTiefe - (5.5 + Math.sqrt(5.5 * 5.5 - 2.25 * 2.25))) < 1e-9);
    assert.ok(r.plan.volumen > 0);
  }

  const schlechtDurchmesser = K.kabelclipPlanen({ kabelDurchmesser: 1, wand: 2.5, breite: 12, befestigungsart: "kleben" });
  assert.equal(schlechtDurchmesser.ok, false);
  if (!schlechtDurchmesser.ok) assert.equal(schlechtDurchmesser.feld, "kabelDurchmesser");

  const schlechtWand = K.kabelclipPlanen({ kabelDurchmesser: 6, wand: 0.5, breite: 12, befestigungsart: "kleben" });
  assert.equal(schlechtWand.ok, false);
  if (!schlechtWand.ok) assert.equal(schlechtWand.feld, "wand");

  const schlechtBreite = K.kabelclipPlanen({ kabelDurchmesser: 6, wand: 2.5, breite: 5, befestigungsart: "kleben" });
  assert.equal(schlechtBreite.ok, false);
  if (!schlechtBreite.ok) assert.equal(schlechtBreite.feld, "breite");

  console.log("✓ Reine Plan-Tests und Grenzwerte bestanden");
}

// 2. Bau ueber die echte Zelle gegen den Kern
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
  const def = erzeugerDef(zellenArt({ id: "kabelclip", mitgeliefert: true }, "kabelclip"));
  assert.ok(def, "Erzeuger kabelclip--kabelclip nicht angemeldet");

  for (const fall of [
    { kabelDurchmesser: 6, wand: 2.5, breite: 12, befestigungsart: "kleben" },
    { kabelDurchmesser: 8, wand: 2, breite: 14, befestigungsart: "schrauben" },
  ]) {
    const r = await def.plan(fall);
    assert.equal(r.ok, true, `Plan fehlgeschlagen fuer ${fall.befestigungsart}`);
    if (!r.ok) continue;

    const roh = (r.plan as ZellPlan).roh as { volumen: number; gesamtBreite: number; gesamtTiefe: number; breite: number };
    const cache = new Werkzeugbau(kern, { lebend: () => [] }).sitzung();
    const bau = await def.bauen(kern, r.plan, { signal: new AbortController().signal, cache, belegen: () => {} });

    assert.equal(bau.teile.length, 1);
    assert.equal(bau.teile[0].rolle, "kabelclip");
    assert.deepEqual(bau.teile[0].druckOben, [0, 0, 1]);

    const info = await kern.anfrage("info", { handle: bau.teile[0].handle });
    assert.equal(info.gueltig, true, "Koerper ist ungueltig");

    const abw = Math.abs(info.volumen - roh.volumen) / roh.volumen;
    assert.ok(abw < 0.001, `Volumenabweichung zu gross (${fall.befestigungsart}): Ist=${info.volumen}, Soll=${roh.volumen}`);

    const hx = info.max[0] - info.min[0];
    const hy = info.max[1] - info.min[1];
    const hz = info.max[2] - info.min[2];
    assert.ok(Math.abs(hx - roh.gesamtBreite) < 0.01, `X-Huelle falsch: ${hx} vs ${roh.gesamtBreite}`);
    assert.ok(Math.abs(hy - roh.gesamtTiefe) < 0.01, `Y-Huelle falsch: ${hy} vs ${roh.gesamtTiefe}`);
    assert.ok(Math.abs(hz - roh.breite) < 0.01, `Z-Huelle falsch: ${hz} vs ${roh.breite}`);

    console.log(`✓ Kern-Bau (${fall.befestigungsart}): gueltig, Volumen=${info.volumen.toFixed(1)} mm³`);
  }
} finally {
  entladen();
  if ("beenden" in kern && typeof kern.beenden === "function") await kern.beenden();
}