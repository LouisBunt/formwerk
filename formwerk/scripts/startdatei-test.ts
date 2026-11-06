// Projekt aus der Befehlszeile (electron/startdatei.cjs) ohne Electron: Pfad aus argv finden (gepackt, Entwicklung,
// Schalter, file://-URIs) und prüfen wie projekt-lesen-pfad (existiert, normale Datei, .3mf, kein Symlink, gesperrt).
// Dazu die Lizenzsammlung (scripts/lizenzen-sammeln.mjs). Läuft mit `npm run test:startdatei`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const s = require("../electron/startdatei.cjs");
const LIZENZ_SKRIPT = "./lizenzen-sammeln.mjs";
const { lizenzenSammeln, lizenzenText } = await import(LIZENZ_SKRIPT);
let n = 0;
const test = async (name: string, f: () => unknown) => (await f(), n++, console.log(`✓ ${name}`));
const d = mkdtempSync(join(tmpdir(), "formwerk-startdatei-"));
try {
  const teil = join(d, "Mein Teil (1).3mf");
  writeFileSync(teil, "PK…");
  await test("argv: gepackt (argv[0] = Programm), Entwicklung (erstes Argument = App-Ordner), Schalter zählen nie", () => {
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", teil], { gepackt: true }), teil);
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", "--no-sandbox", teil], { gepackt: true }), teil);
    assert.equal(s.projektAusArgv(["/x/electron", ".", "--use-angle=swiftshader", teil], { gepackt: false }), teil);
    assert.equal(s.projektAusArgv(["/x/electron", "/repo/formwerk.3mf"], { gepackt: false }), null, "App-Ordner ist kein Projekt");
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk"], { gepackt: true }), null);
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", "--datei=x.3mf", "-x.3mf"], { gepackt: true }), null);
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", "bild.png", "x.stl"], { gepackt: true }), null);
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", "a.3mf", "B.3MF"], { gepackt: true }), "B.3MF", "das letzte gilt, Endung ohne Groß/klein");
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", pathToFileURL(teil).href], { gepackt: true }), teil);
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", "file://fremd/host.3mf"], { gepackt: true }), null);
    assert.equal(s.projektAusArgv(null), null);
    assert.equal(s.projektAusArgv(["/p", 5, "", teil], { gepackt: true }), teil);
  });
  await test("Prüfen: vorhandene .3mf (auch relativ zum Arbeitsordner) → ok; fehlt, Ordner, Symlink, falsche Endung, gesperrt → mit Grund", () => {
    assert.deepEqual(s.projektPruefen(teil), { ok: true, pfad: teil, name: "Mein Teil (1).3mf" });
    assert.equal(s.projektPruefen("Mein Teil (1).3mf", { cwd: d }).pfad, teil);
    const fehlt = s.projektPruefen(join(d, "weg.3mf"));
    assert.equal(fehlt.ok, false);
    assert.match(fehlt.text, /existiert nicht/);
    mkdirSync(join(d, "ordner.3mf"));
    assert.match(s.projektPruefen(join(d, "ordner.3mf")).text, /keine normale Datei/);
    symlinkSync(teil, join(d, "link.3mf"));
    assert.match(s.projektPruefen(join(d, "link.3mf")).text, /symbolischer Link/);
    writeFileSync(join(d, "x.stl"), "solid");
    assert.match(s.projektPruefen(join(d, "x.stl")).text, /Endung/);
    assert.match(s.projektPruefen("relativ.3mf").text, /Relativer Pfad/);
    mkdirSync(join(d, "sitzung"));
    writeFileSync(join(d, "sitzung", "a.3mf"), "x");
    assert.match(s.projektPruefen(join(d, "sitzung", "a.3mf"), { gesperrt: [join(d, "sitzung")] }).text, /gesperrt/);
    assert.match(s.projektPruefen("a\u0000b.3mf").text, /Steuerzeichen/);
    assert.ok(s.projektPruefen("x".repeat(5000) + ".3mf").roh.length <= 300);
  });
  await test("Lizenzen: three, three-mesh-bvh, manifold-3d, clipper2-ts, Preact, replicad-opencascadejs mit vollem Text; keine Doppelten", () => {
    const r = lizenzenSammeln();
    assert.deepEqual(r.fehlend, []);
    const finde = (name: string) => r.pakete.find((p: { name: string }) => p.name === name);
    for (const name of ["three", "three-mesh-bvh", "manifold-3d", "clipper2-ts", "preact", "@preact/signals", "replicad", "replicad-opencascadejs", "zod", "@modelcontextprotocol/sdk"]) {
      const p = finde(name);
      assert.ok(p, `${name} fehlt`);
      assert.ok(p.dateien.length && p.dateien.every(([, t]: [string, string]) => t.length > 200), `${name}: kein voller Lizenztext`);
    }
    assert.match(finde("replicad-opencascadejs").lizenz, /LGPL/);
    const schluessel = r.pakete.map((p: { name: string; version: string }) => `${p.name}@${p.version}`);
    assert.equal(new Set(schluessel).size, schluessel.length);
    const t = lizenzenText(r, "1.0");
    assert.match(t, /^Formwerk 1\.0 – Lizenzen/);
    assert.match(t, /three@\d+\.\d+\.\d+ – MIT/);
    assert.match(t, /Boost Software License/); // clipper2-ts BSL-1.0
  });
} finally {
  rmSync(d, { recursive: true, force: true });
}
console.log(`\nAlle ${n} Startdatei-Tests bestanden.`);
