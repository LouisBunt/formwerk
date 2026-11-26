// Vase: analytische Grenzfälle, glattes schleifenfreies Profil, echte Kerne und Erzeuger-Rahmen – gegen das
// Zell-Plugin plugins/vase: die Mathe direkt aus plugin.js, Kernbau und Befehl über Zelle, Leitung und Brücke.
// node scripts/vase-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import type { Handle, KernV2 } from "../src/kern2/protokoll.ts";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import type { BauOptionen } from "../src/erzeuger/typen.ts";
import type { SkriptAntwort } from "../src/fern/protokoll.ts";
import type { ZellPlan } from "../src/plugins/bruecke.ts";
import { zellenPluginLaden } from "./zellen-plugin.ts";

type VaseParameter = { fuss: number; bauch: number; hals: number; lippe: number; hoehe: number; durchmesser: number };
interface VasePlan { parameter: VaseParameter; stuetzpunkte: [number, number][]; stuecke: { z: number; hoehe: number; koeffizienten: number[] }[]; aussen: [number, number][]; gerade: boolean; volumen: number }
const { VASE_HOEHEN, vaseProfil, vaseRadius, vaseSteigung } = (await import("../plugins/vase/plugin.js" as string)) as {
  VASE_HOEHEN: readonly number[];
  vaseProfil(p?: unknown): VasePlan;
  vaseRadius(plan: VasePlan, z: number): number;
  vaseSteigung(plan: VasePlan, z: number): number;
};

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  const t0 = performance.now(); await f(); n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nah = (ist: number, soll: number, tol = 1e-6) => assert.ok(Math.abs(ist - soll) <= tol, `${ist} ≠ ${soll} ± ${tol}`);
const zylinder: VaseParameter = { fuss: 1, bauch: 1, hals: 1, lippe: 1, hoehe: 60, durchmesser: 40 };
const stumpf: VaseParameter = { ...zylinder, fuss: .5, bauch: .71, hals: .91 };

await test("Zylinder: r=20, H=60, V=24000π unabhängig analytisch", () => {
  const p = vaseProfil(zylinder); assert.equal(p.gerade, true); nah(p.volumen, 24000 * Math.PI);
  for (let z = 0; z <= 60; z++) { nah(vaseRadius(p, z), 20); nah(vaseSteigung(p, z), 0); }
});
await test("Kegelstumpf: r(z)=10+z/6; V=14000π, auch verjüngt", () => {
  const p = vaseProfil(stumpf); assert.equal(p.gerade, true); nah(p.volumen, 14000 * Math.PI);
  for (let z = 0; z <= 60; z++) { nah(vaseRadius(p, z), 10 + z / 6); nah(vaseSteigung(p, z), 1 / 6); }
  const q = vaseProfil({ ...stumpf, fuss: 1, bauch: .79, hals: .59, lippe: .5 });
  assert.equal(q.gerade, true); nah(q.volumen, 14000 * Math.PI);
});
await test("Stützpunkte exakt; C1 an Bauch und Hals und kein Überschwingen", () => {
  const p = vaseProfil();
  for (const [r, z] of p.stuetzpunkte) nah(vaseRadius(p, z), r);
  for (const zRel of VASE_HOEHEN.slice(1, -1)) {
    const z = zRel * p.parameter.hoehe;
    nah(vaseSteigung(p, z - 1e-7), vaseSteigung(p, z + 1e-7), 1e-7);
  }
  for (const s of p.stuecke) {
    const a = vaseRadius(p, s.z), b = vaseRadius(p, s.z + s.hoehe);
    for (let i = 0; i <= 100; i++) {
      const r = vaseRadius(p, s.z + s.hoehe * i / 100);
      assert.ok(r >= Math.min(a, b) - 1e-9 && r <= Math.max(a, b) + 1e-9);
    }
  }
});
await test("Alle 16 Regler-Grenzkombinationen bleiben positiv und selbstschnittfrei", () => {
  // r(z) ist eine Funktion: verschiedene Höhen können niemals denselben Punkt
  // belegen. Positiver Radius trennt Mantel und Drehachse, Deckflächen sind außen.
  for (let maske = 0; maske < 16; maske++) {
    const werte = [0, 1, 2, 3].map(i => maske & (1 << i) ? 1 : .15);
    for (const hoehe of [1, 150, 500]) {
      const p = vaseProfil({ fuss: werte[0], bauch: werte[1], hals: werte[2], lippe: werte[3], hoehe });
      assert.ok(p.volumen > 0);
      for (let i = 0; i <= 1000; i++) {
        const r = vaseRadius(p, hoehe * i / 1000);
        assert.ok(r >= 6 - 1e-8 && r <= 40 + 1e-8);
      }
      for (let i = 1; i < p.aussen.length; i++) assert.ok(p.aussen[i][1] > p.aussen[i - 1][1]);
    }
  }
});
await test("Ungültige Werte abweisen; Eingabe und Vorgaben unverändert", () => {
  for (const p of [{ fuss: 0 }, { hals: 1.01 }, { hoehe: -1 }, { durchmesser: 0 }, { lippe: NaN }, { hoehe: Infinity }]) assert.throws(() => vaseProfil(p));
  assert.throws(() => vaseProfil({ bauch: "0.5" }), /Bauch: Zahl erwartet/);
  assert.throws(() => vaseProfil(null), /Parameter fehlen/);
  assert.throws(() => vaseProfil({ hoehe: 500.001 }), (e: Error & { feld?: string }) => e.feld === "hoehe");
  const eingabe = Object.freeze({ ...stumpf }); vaseProfil(eingabe); assert.deepEqual(eingabe, stumpf);
  assert.throws(() => vaseRadius(vaseProfil(), -1)); assert.throws(() => vaseSteigung(vaseProfil(), Infinity));
});
await test("Reine Regler-Neuberechnung: schlechtester von 1000 Läufen <300 ms", () => {
  for (let i = 0; i < 25; i++) vaseProfil();
  let max = 0;
  for (let i = 0; i < 1000; i++) {
    const t0 = performance.now(); vaseProfil({ bauch: .15 + .85 * (i % 100) / 99 });
    max = Math.max(max, performance.now() - t0);
  }
  console.log(`  Profil-Neuberechnung Maximum ${max.toFixed(2)} ms (ohne Kern, ${process.arch})`);
  assert.ok(max < 300, `${max} ms`);
});

const kernArt = process.argv.includes("--kern=nativ") ? "nativ" : "wasm";
let kern: KernV2;
if (kernArt === "nativ") kern = await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
else {
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  kern = new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
console.log(`Kern: ${kernArt}`);
await zellenPluginLaden("vase");
const VASE = erzeugerDef("vase")!;
assert.ok(VASE, "das Plugin meldet den Erzeuger vase an");
assert.deepEqual(VASE.plugin, { id: "vase", name: "Vase", version: "1.0.0" });
const optionen = (signal: AbortSignal, belegen: (h: Handle) => void): BauOptionen => ({ signal, belegen, cache: undefined as unknown as BauOptionen["cache"] });
async function bauen(p: Partial<VaseParameter>) {
  const belegt: Handle[] = [];
  const geplant = await VASE.plan({ ...p } as Record<string, number>);
  assert.ok(geplant.ok, JSON.stringify(geplant));
  // Der Rahmen sieht den Plan der Zelle im Umschlag der Brücke (Daten + Vorschau-Budget)
  const plan = (geplant.plan as ZellPlan).roh as VasePlan;
  assert.deepEqual(plan, vaseProfil(p), "der Plan aus der Zelle ist das Profil");
  assert.equal((geplant.plan as ZellPlan).vorschau, "voll");
  const bau = await VASE.bauen(kern, geplant.plan, optionen(new AbortController().signal, h => belegt.push(h)));
  assert.equal(bau.teile.length, 1); assert.ok(belegt.includes(bau.teile[0].handle));
  assert.ok(bau.teile[0].druckbar); assert.deepEqual(bau.teile[0].druckOben, [0, 0, 1]);
  const info = await kern.anfrage("info", { handle: bau.teile[0].handle });
  assert.ok(info.gueltig); assert.equal(info.koerper, 1); nah(info.min[2], 0); nah(info.max[2], plan.parameter.hoehe);
  return { info, bau, plan, belegt };
}
await test("Kern-Zylinder: exakte Abmessungen und V=24000π", async () => {
  const { info } = await bauen(zylinder); nah(info.volumen, 24000 * Math.PI, .0001);
  for (const i of [0, 1]) { nah(info.min[i], -20); nah(info.max[i], 20); }
});
await test("Kern-Kegelstumpf: V=14000π, auch verjüngt", async () => {
  for (const p of [stumpf, { ...stumpf, fuss: 1, bauch: .79, hals: .59, lippe: .5 }]) {
    const { info } = await bauen(p); nah(info.volumen, 14000 * Math.PI, .0001);
    for (const i of [0, 1]) { nah(info.min[i], -20); nah(info.max[i], 20); }
  }
});
await test("Splinevase: gültiger Vollkörper mit glattem Mantel; Spline-Konvergenz <0,2 %", async () => {
  const { info, plan, bau } = await bauen({});
  assert.ok(info.flaechen.some(f => f.typ === "bspline" || f.typ === "sonstige"));
  // Der Kernvertrag nennt unterschiedliche Spline-Konstruktionen in WASM/nativ;
  // die Quelle bleibt identisch, Volumina geformter Vasen sind daher toleriert.
  nah(info.volumen, plan.volumen, .002 * plan.volumen);
  const netz = await kern.anfrage("tessellieren", { handle: bau.teile[0].handle, qualitaet: "export" });
  let abweichung = 0;
  for (let i = 0; i < netz.positionen.length; i += 3) {
    const z = netz.positionen[i + 2];
    if (z < 1e-5 || z > plan.parameter.hoehe - 1e-5) continue;
    abweichung = Math.max(abweichung, Math.abs(Math.hypot(netz.positionen[i], netz.positionen[i + 1]) - vaseRadius(plan, z)));
  }
  assert.ok(abweichung < .02, `Kernspline weicht ${abweichung} mm vom PCHIP-Profil ab`);
});
await test("Extreme kurze Splinevase: geschlossen ohne Selbstschnitt", async () => {
  for (const p of [{ fuss: .15, bauch: 1, hals: .15, lippe: 1, hoehe: 1 }, { fuss: 1, bauch: .15, hals: 1, lippe: .15, hoehe: 1 }]) await bauen(p);
});
await test("Regleränderung bis zum Anzeige-Netz (Profil, Kernbau, Tessellierung) im Median <300 ms", async () => {
  const zeiten: number[] = [];
  for (let i = 0; i < 9; i++) {
    const t0 = performance.now();
    const { bau } = await bauen({ bauch: .5 + .05 * i });
    await kern.anfrage("tessellieren", { handle: bau.teile[0].handle, qualitaet: "anzeige" });
    zeiten.push(performance.now() - t0);
  }
  zeiten.sort((a, b) => a - b);
  console.log(`  Neuberechnung mit Kern: Median ${zeiten[4].toFixed(0)} ms, Maximum ${zeiten[8].toFixed(0)} ms (${kernArt})`);
  assert.ok(zeiten[4] < 300, `Median ${zeiten[4]} ms`);
});
await test("Abbruch vor dem Bau: kein Handle belegt", async () => {
  const c = new AbortController(); c.abort(); const hs: Handle[] = [];
  await assert.rejects(() => VASE.bauen(kern, { roh: vaseProfil(), vorschau: "voll" } satisfies ZellPlan, optionen(c.signal, h => hs.push(h))));
  assert.deepEqual(hs, []);
});
await kern.anfrage("aufraeumen", { lebend: [] });

// Erzeuger-Rahmen: dieselben Antworten wie Fern/Panel. Auch Skript-Hilfe wird ausgeführt.
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
const Z = await import("../src/app/zustand.ts");
const R = await import("../src/befehle/rahmen.ts");
const B = await import("../src/befehle/register.ts");
const A = await import("../src/erzeuger/ablauf.ts");
const { antwortAuslegen } = await import("../src/fern/antwort.ts");
Z.kernSetzen(kern);
const VASE_BEFEHL = "erzeuger.vase";
assert.ok(B.befehl(VASE_BEFEHL), "das Plugin meldet den Befehl erzeuger.vase an");
if (!B.befehl("erzeuger.bearbeiten")) B.befehlAnmelden({ id: "erzeuger.bearbeiten", name: "Parameter ändern", gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen", symbol: "✎", beschreibung: "", suchbegriffe: [] });
A.erzeugerBearbeitenAnmelden();
// druckerfrei: kein Bauraum eines Druckers mehr – Ø und Höhe bis 500 (Schema-Grenze), darüber abgewiesen
await test("Größe: Ø500 und Höhe 500 exakt erlaubt (kein Druckbett); Überschreitung abweisen", async () => {
  const grenze = { ...zylinder, durchmesser: 500, hoehe: 500 };
  assert.equal((await VASE.plan(grenze)).ok, true);
  assert.equal((await VASE.plan({ ...zylinder, durchmesser: 300, hoehe: 260 })).ok, true, "größer als jedes frühere Bett");
  for (const [p, feld] of [[{ ...grenze, durchmesser: 500.001 }, "durchmesser"], [{ ...grenze, hoehe: 500.001 }, "hoehe"]] as const) {
    const q = await VASE.plan(p); assert.equal(q.ok, false); if (!q.ok) assert.equal(q.feld, feld);
  }
  // Nenn-Ø ist ein Maßstab; bei halben Reglern misst der Körper nur Ø200.
  assert.equal((await VASE.plan({ ...zylinder, fuss: .5, bauch: .5, hals: .5, lippe: .5, durchmesser: 400 })).ok, true);
});
const objekte = () => [...Z.zustand.peek().szene.objekte.values()].filter(o => o.art === "koerper");
async function warte(f: () => boolean, text: string) {
  const ende = Date.now() + 30000;
  while (!f()) { if (Date.now() > ende) throw new Error(`Zeitüberschreitung ${text}: ${R.meldung.peek()?.text}`); await new Promise(r => setTimeout(r, 2)); }
}
async function bedienen(id: string, texte: SkriptAntwort[]) {
  const lauf = R.starten(id);
  for (const text of texte) {
    await warte(() => R.anforderung.peek() !== null || !R.aktiv.peek(), "Anforderung");
    const frage = R.anforderung.peek(); assert.ok(frage, `${id} vorzeitig beendet: ${R.meldung.peek()?.text}`);
    const a = antwortAuslegen(text, frage); assert.ok(a.ok, JSON.stringify(a));
    R.antworten(a.antwort);
    await warte(() => R.anforderung.peek() !== frage || !R.aktiv.peek(), "Antwort");
  }
  const r = await lauf; assert.equal(r.status, "fertig"); assert.ok(!r.abgelehnt, JSON.stringify(r));
}
await test("Beide Skriptbeispiele über den echten Befehl: analytisches Volumen", async () => {
  for (const beispiel of B.befehl(VASE_BEFEHL)!.skript!.beispiele) {
    Z.uebernehmen("Leeren", { szene: { ...Z.zustand.peek().szene, objekte: new Map() }, auswahl: { objekte: [], teile: [] } });
    await bedienen(VASE_BEFEHL, beispiel.antworten);
    const os = objekte(); assert.equal(os.length, 1);
    const info = await kern.anfrage("info", { handle: os[0].handle });
    nah(info.volumen, beispiel.erwartet!.volumen!, .0001);
    assert.equal(os[0].erzeuger?.art, "vase"); assert.deepEqual(os[0].erzeuger?.plugin, { id: "vase", name: "Vase", version: "1.0.0" });
    assert.ok(!Object.hasOwn(os[0].erzeuger ?? {}, "profil"), "ohne Profil-Schnappschuss (druckerfrei)");
  }
});
await test("Parameter ändern erhält ID und Lage; einmal Undo entfernt den nachjustierten Erzeuger", async () => {
  const alt = objekte()[0], anzahl = Z.zustand.peek().szene.objekte.size;
  await bedienen("erzeuger.bearbeiten", ["hoehe=90", "fertig"]);
  const neu = objekte()[0]; assert.equal(neu.id, alt.id); assert.deepEqual(neu.platzierung, alt.platzierung);
  assert.equal(neu.erzeuger!.parameter.hoehe, 90); assert.equal(Z.zustand.peek().szene.objekte.size, anzahl);
  nah((await kern.anfrage("info", { handle: neu.handle })).volumen, 21000 * Math.PI, .0001);
  Z.rueckgaengig(); assert.equal(objekte().length, 0);
  Z.wiederholen(); assert.equal(objekte()[0].erzeuger!.parameter.hoehe, 90);
});
await test("Esc nach Regleränderung: Szene unverändert", async () => {
  const vorher = Z.zustand.peek().szene;
  const lauf = R.starten(VASE_BEFEHL);
  await warte(() => !!R.anforderung.peek(), "Vase bearbeiten");
  const f = R.anforderung.peek();
  R.antworten({ art: "feld", feld: "bauch", wert: .5 });
  await warte(() => R.anforderung.peek() !== f && !!R.anforderung.peek(), "neue Frage");
  R.abbrechen("Test-Esc"); await lauf;
  assert.equal(Z.zustand.peek().szene, vorher);
});
await test("Speichern/Laden bewahrt Profil und Parameter; Weiterbearbeiten nach Laden", async () => {
  const { projektSchreiben, projektLesen, alsZustand } = await import("../src/app/projekt.ts");
  const alt = objekte()[0];
  const datei = await projektSchreiben(Z.zustand.peek());
  const szene = await projektLesen(datei); Z.laden(alsZustand(szene));
  const geladen = objekte()[0];
  assert.equal(geladen.id, alt.id); assert.deepEqual(geladen.erzeuger, alt.erzeuger); assert.deepEqual(geladen.platzierung, alt.platzierung);
  nah((await kern.anfrage("info", { handle: geladen.handle })).volumen, 21000 * Math.PI, .0001);
  Z.uebernehmen("Wählen", { szene: Z.zustand.peek().szene, auswahl: { objekte: [geladen.id], teile: [] } });
  await bedienen("erzeuger.bearbeiten", ["hoehe=60", "fertig"]);
  assert.equal(objekte()[0].id, alt.id); nah((await kern.anfrage("info", { handle: objekte()[0].handle })).volumen, 14000 * Math.PI, .0001);
  Z.rueckgaengig(); nah((await kern.anfrage("info", { handle: objekte()[0].handle })).volumen, 21000 * Math.PI, .0001);
});
await kern.anfrage("aufraeumen", { lebend: [] });
console.log(`\n${n} Vasen-Tests bestanden (${kernArt}).`);
