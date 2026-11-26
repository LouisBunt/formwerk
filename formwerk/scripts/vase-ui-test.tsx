// Vase: echtes Panel als SSR, kein Browser nötig – die Vase kommt als Zell-Plugin (plugins/vase) über die Brücke.
// vite build --configLoader runner --ssr scripts/vase-ui-test.tsx --outDir .ui-test/vase --emptyOutDir && node .ui-test/vase/vase-ui-test.js
import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
import type { Anforderung } from "../src/befehle/rahmen.ts";

Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
const R = await import("../src/befehle/rahmen.ts");
const { ReglerPanel } = await import("../src/app/ui/ReglerPanel.tsx");
const { befehl } = await import("../src/befehle/register.ts");
const { erzeugerDef } = await import("../src/erzeuger/registry.ts");
await (await import("./zellen-plugin.ts")).zellenPluginLaden("vase");
const VASE = erzeugerDef("vase")!;
const VASE_BEFEHL = "erzeuger.vase";
assert.ok(VASE && befehl(VASE_BEFEHL), "das Plugin meldet Erzeuger und Befehl an");
const vaseFragen = VASE.fragen!;
const p = VASE.vorgaben() as Record<string, number>, fragen = vaseFragen(p);
const f: Anforderung = { ...fragen, hinweis: fragen.hinweis!, punkt: false, fertigErlaubt: true, beantworten() {} };
R.aktiv.value = { id: VASE_BEFEHL, name: "Vase", quelle: "nutzer" };
R.anforderung.value = f;
let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log(`✓ ${name}`); };
test("Vase: sechs eindeutige Regler, Enter übernimmt", () => {
  assert.equal(f.felder.length, 6); assert.equal(new Set(f.felder.map(x => x.id)).size, 6);
  for (const x of f.felder) { assert.equal(x.art, "regler"); assert.equal(x.ort, "seite"); assert.equal(x.wert, p[x.id!]); }
  const html = render(<ReglerPanel f={f} />);
  assert.equal((html.match(/type="range"/g) ?? []).length, 6);
  for (const id of ["fuss", "bauch", "hals", "lippe", "hoehe", "durchmesser"]) {
    assert.ok(html.includes(`data-testid="feld-${id}"`));
    assert.ok(html.includes(`data-testid="feldzahl-${id}"`));
  }
});
test("Profil/Abmessungen und Slicer-Anleitung sichtbar", () => {
  const html = render(<ReglerPanel f={f} />);
  for (const text of ["Fuß", "Bauch", "Hals", "Lippe", "Höhe", "Ø", "Profil", "Maße", "Spiralvase", "offene Oberseite"]) assert.ok(html.includes(text), text);
});
test("Geänderte Höhe und Bauch werden mit Werten gerendert", () => {
  const neu = vaseFragen({ ...p, hoehe: 90, bauch: .65 });
  const f2 = { ...f, ...neu }; R.anforderung.value = f2;
  const html = render(<ReglerPanel f={f2} />);
  assert.match(html, /data-testid="feld-hoehe"[^>]*value="90"/);
  assert.match(html, /data-testid="feld-bauch"[^>]*value="0\.65"/);
});
test("Fernbetrieb sperrt die Regler und Ablehnung bleibt sichtbar", () => {
  R.aktiv.value = { id: VASE_BEFEHL, name: "Vase", quelle: "fern" };
  const f3 = { ...f, abgelehnt: { grund: "Fuß muss mindestens 0,15 sein" } }; R.anforderung.value = f3;
  const html = render(<ReglerPanel f={f3} />);
  assert.match(html, /ferngesteuert/); assert.match(html, /role="alert"/); assert.ok(html.includes("Fuß muss mindestens"));
  assert.equal((html.match(/type="range"[^>]*disabled/g) ?? []).length, 6);
});
R.aktiv.value = null; R.anforderung.value = null;
console.log(`${n} Vasen-SSR-Tests bestanden.`);
