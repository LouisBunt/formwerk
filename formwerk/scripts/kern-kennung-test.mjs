// Kern-Kennung (native/kern2/kennung.mjs): Niemand testet oder paketiert mit einem nativen Kern,
// der nicht zu den Quellen passt. Geprüft wird hier ohne echten Kern – mit Quellbäumen, Bau-Ordnern und Addon-Dateien in
// einem Temp-Ordner: die Kennung selbst (stabil, empfindlich, nur die Quellen des Baus), die Prüfung (fehlt, ohne
// Kennung, anderes Addon, andere Bibliotheken, andere Quellen, passt, Paket ohne Quellen, Symlink auf einen fremden Bau
// wie in Worktrees), das Schreiben der Begleitdatei (nur für einen Bau aus genau diesen Quellen) und die Stellen, die
// abbrechen müssen: erzeugeNativKern (alle Skript-Tests), test:ci, E2E-Start, Paketieren (electron-builder-Haken),
// Release (auch --ohne-bau mit fertigen Paketen).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { begleitdatei, gebautKennung, NATIV, occtBestand, pruefen, quellDateien, quellKennung, schreiben } from '../../native/kern2/kennung.mjs';
import { kernFuersPaket, paketeAusDiesemKern } from './release.mjs';

const require = createRequire(import.meta.url);
const vorher = require('./paket-vorher.cjs');
const nachher = require('./paket-nachher.cjs');

let n = 0;
const test = async (name, f) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const FORMWERK = fileURLToPath(new URL('..', import.meta.url));
const wurzel = mkdtempSync(join(tmpdir(), 'fw-kennung-'));
let lfd = 0;
const alt = (datei, sekunden) => utimesSync(datei, new Date(Date.now() - sekunden * 1000), new Date(Date.now() - sekunden * 1000));
// Ein Quellbaum wie native/: src/, tests/, CMakeLists.txt und Dinge, die nicht in den Bau eingehen – alles „von gestern“
function baum(inhalt = {}) {
  const d = join(wurzel, `nativ${++lfd}`);
  for (const o of ['src/fwkern', 'tests', 'kern2']) mkdirSync(join(d, o), { recursive: true });
  const dateien = { 'src/addon.cpp': 'int a;\n', 'src/fwkern/kernel.cpp': 'int k;\n', 'tests/kernel.cpp': 'int t;\n', 'CMakeLists.txt': 'project(x)\n', 'kern2/index.mjs': 'export {}\n', 'README.md': 'lies mich\n', ...inhalt };
  for (const [name, text] of Object.entries(dateien)) {
    writeFileSync(join(d, name), text);
    alt(join(d, name), 3600);
  }
  return d;
}
// Ein Bau-Ordner mit Addon: eingerichtet aus `quelle` (CMakeCache.txt), wahlweise mit gebündelten Bibliotheken
function bau(ordner, quelle, { occt = {}, inhalt = 'kein echtes Addon' } = {}) {
  mkdirSync(join(ordner, 'Release'), { recursive: true });
  if (quelle) writeFileSync(join(ordner, 'CMakeCache.txt'), `# Attrappe\nCMAKE_HOME_DIRECTORY:INTERNAL=${quelle}\n`);
  const a = join(ordner, 'Release', 'formwerk_native.node');
  writeFileSync(a, inhalt);
  if (Object.keys(occt).length) mkdirSync(join(ordner, 'Release', 'occt'), { recursive: true });
  for (const [name, text] of Object.entries(occt)) writeFileSync(join(ordner, 'Release', 'occt', name), text);
  return a;
}
const lauf = (args, env = {}, cwd = FORMWERK) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, FORMWERK_OHNE_NATIV: '', FW_KERN_UNGEPRUEFT: '', ...env } });
const summe = (datei) => createHash('sha256').update(readFileSync(datei)).digest('hex');

try {
  await test('Kennung: nur die Quellen des Baus, stabil, empfindlich für Inhalt und Namen, gleich bei anderen Zeilenenden', () => {
    const a = baum();
    assert.deepEqual(quellDateien(a), ['CMakeLists.txt', 'src/addon.cpp', 'src/fwkern/kernel.cpp', 'tests/kernel.cpp']);
    const k = quellKennung(a);
    assert.match(k, /^[0-9a-f]{64}$/);
    assert.equal(quellKennung(a), k);
    assert.equal(quellKennung(baum()), k, 'gleiche Quellen in einem anderen Ordner: dieselbe Kennung');
    assert.equal(quellKennung(baum({ 'README.md': 'anders', 'kern2/index.mjs': 'export const x = 1\n' })), k, 'was nicht in den Bau eingeht, zählt nicht');
    assert.equal(quellKennung(baum({ 'src/addon.cpp': 'int a;\r\n' })), k, 'CRLF wie LF');
    assert.notEqual(quellKennung(baum({ 'src/addon.cpp': 'int b;\n' })), k, 'anderer Inhalt');
    assert.notEqual(quellKennung(baum({ 'tests/kernel.cpp': 'int u;\n' })), k, 'andere C++-Tests');
    assert.notEqual(quellKennung(baum({ 'CMakeLists.txt': 'project(y)\n' })), k, 'andere Bauvorschrift');
    assert.notEqual(quellKennung(baum({ 'src/neu.cpp': '' })), k, 'eine Quelle mehr');
    // Inhalt in die Nachbardatei verschoben: die Grenzen zwischen Name und Inhalt zählen mit
    assert.notEqual(quellKennung(baum({ 'src/addon.cpp': 'int a;\nsrc/fwkern/kernel.cpp', 'src/fwkern/kernel.cpp': '' })), quellKennung(baum({ 'src/addon.cpp': 'int a;\n', 'src/fwkern/kernel.cpp': 'src/fwkern/kernel.cpp' })));
  });

  await test('Prüfung: fehlt, ohne Kennung, anderes Addon, andere Bibliotheken, andere Quellen, passt – der Text sagt, was zu tun ist', () => {
    const d = baum();
    const ordner = join(d, 'build');
    const fehlt = pruefen(join(ordner, 'Release', 'formwerk_native.node'), d);
    assert.deepEqual([fehlt.ok, fehlt.grund], [false, 'fehlt']);
    const a = bau(ordner, d, { occt: { 'libTKernel.so.7.9': 'eins', 'libTKMath.so.7.9': 'zweizwei' } });
    let p = pruefen(a, d);
    assert.deepEqual([p.ok, p.grund], [false, 'ohne-kennung']);
    assert.match(p.text, /build:kern/);
    assert.match(p.text, /--schreiben/);
    const geschrieben = schreiben(a, d);
    assert.deepEqual([geschrieben.kennung, geschrieben.quellen, geschrieben.addon, geschrieben.occt], [quellKennung(d), 4, summe(a), ['libTKMath.so.7.9:8', 'libTKernel.so.7.9:4']]);
    assert.deepEqual(occtBestand(a), geschrieben.occt);
    assert.equal(gebautKennung(a).kennung, quellKennung(d));
    p = pruefen(a, d);
    assert.deepEqual([p.ok, p.kennung, p.addon], [true, quellKennung(d), a]);
    // Das Addon wird von Hand neu gebaut, die Begleitdatei bleibt liegen: sie gehört nicht mehr zu dieser Datei
    writeFileSync(a, 'neu gebaut, ohne Kennung');
    p = pruefen(a, d);
    assert.deepEqual([p.ok, p.grund], [false, 'anderes-addon']);
    assert.match(p.text, /--schreiben/);
    schreiben(a, d);
    assert.equal(pruefen(a, d).ok, true);
    // Die gebündelten Bibliotheken werden ausgetauscht (anderer OpenCascade-Stand: andere Größen), ergänzt oder fehlen
    writeFileSync(join(ordner, 'Release', 'occt', 'libTKMath.so.7.9'), 'anders gross');
    p = pruefen(a, d);
    assert.deepEqual([p.ok, p.grund], [false, 'andere-bibliotheken']);
    writeFileSync(join(ordner, 'Release', 'occt', 'libTKMath.so.7.9'), 'zweizwei');
    assert.equal(pruefen(a, d).ok, true);
    writeFileSync(join(ordner, 'Release', 'occt', 'libTKNeu.so.7.9'), '');
    assert.equal(pruefen(a, d).grund, 'andere-bibliotheken');
    rmSync(join(ordner, 'Release', 'occt', 'libTKNeu.so.7.9'));
    // Die Quellen ändern sich nach dem Bau
    const alteKennung = quellKennung(d);
    writeFileSync(join(d, 'src', 'addon.cpp'), 'int neu;\n');
    p = pruefen(a, d);
    assert.deepEqual([p.ok, p.grund], [false, 'anders']);
    assert.ok(p.text.includes(alteKennung.slice(0, 12)) && p.text.includes(quellKennung(d).slice(0, 12)), 'beide Kennungen stehen im Text');
    // Unlesbare oder falsche Begleitdatei zählt wie keine
    for (const murks of ['{', '{"kennung":5}', '{"kennung":"abc"}', '[]']) {
      writeFileSync(begleitdatei(a), murks);
      assert.equal(gebautKennung(a), null);
      assert.equal(pruefen(a, d).grund, 'ohne-kennung');
    }
  });

  await test('Begleitdatei schreiben: nur für einen Bau, der aus genau diesen Quellen eingerichtet wurde und jünger ist als sie', () => {
    const d = baum();
    // nach dem Bau geändert
    const a = bau(join(d, 'build'), d);
    writeFileSync(join(d, 'src', 'fwkern', 'kernel.cpp'), 'int spaeter;\n');
    utimesSync(join(d, 'src', 'fwkern', 'kernel.cpp'), new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    assert.throws(() => schreiben(a, d), /1 Quelle\(n\) sind jünger als das Addon \(src\/fwkern\/kernel\.cpp\)/);
    assert.equal(gebautKennung(a), null, 'nichts geschrieben');
    // ein hineinkopiertes Addon ohne Bau-Ordner
    const lose = join(wurzel, 'lose', 'Release', 'formwerk_native.node');
    mkdirSync(join(wurzel, 'lose', 'Release'), { recursive: true });
    writeFileSync(lose, 'kopiert');
    assert.throws(() => schreiben(lose, d), /kein CMake-Bau-Ordner/);
    // der Bau eines anderen Baums – auch über einen Symlink wie in Worktrees (native/build → Haupt-Repo)
    const haupt = baum({ 'src/addon.cpp': 'int alt;\n' });
    const alterBau = bau(join(haupt, 'build'), haupt);
    const worktree = baum({ 'src/addon.cpp': 'int neu;\n' });
    symlinkSync(join(haupt, 'build'), join(worktree, 'build'));
    assert.throws(() => schreiben(join(worktree, 'build', 'Release', 'formwerk_native.node'), worktree), /stammt aus .*nativ\d+, nicht aus/);
    assert.equal(gebautKennung(alterBau), null);
    assert.throws(() => schreiben(join(d, 'gibt-es-nicht.node'), d), /Addon fehlt/);
  });

  await test('Prüfung: ein Symlink auf den Bau anderer Quellen (Worktree) fällt auf; ohne Quellen (Paket) gilt die Begleitdatei', () => {
    const haupt = baum({ 'src/addon.cpp': 'int alt;\n' });
    const alterBau = bau(join(haupt, 'build'), haupt);
    schreiben(alterBau, haupt);
    const worktree = baum({ 'src/addon.cpp': 'int neu;\n' });
    symlinkSync(join(haupt, 'build'), join(worktree, 'build'));
    const p = pruefen(join(worktree, 'build', 'Release', 'formwerk_native.node'), worktree);
    assert.deepEqual([p.ok, p.grund], [false, 'anders']);
    assert.equal(pruefen(alterBau, haupt).ok, true, 'im Haupt-Baum passt derselbe Bau');
    // Paket: kein src/ neben kern2 – nichts zu vergleichen
    const paket = join(wurzel, 'paket');
    mkdirSync(paket, { recursive: true });
    const p2 = pruefen(alterBau, paket);
    assert.deepEqual([p2.ok, p2.kennung], [true, quellKennung(haupt)]);
  });

  await test('Abschalten nur ausdrücklich: FW_KERN_UNGEPRUEFT=1 meldet sich als ungeprüft', () => {
    const d = baum();
    const a = bau(join(d, 'build'), d);
    const alterWert = process.env.FW_KERN_UNGEPRUEFT;
    process.env.FW_KERN_UNGEPRUEFT = '1';
    try {
      const p = pruefen(a, d);
      assert.deepEqual([p.ok, p.ungeprueft, p.kennung], [true, true, null]);
    } finally {
      if (alterWert === undefined) delete process.env.FW_KERN_UNGEPRUEFT;
      else process.env.FW_KERN_UNGEPRUEFT = alterWert;
    }
  });

  // ── Die Stellen, die abbrechen müssen: die echten Quellen dieses Baums und unechte Addons ──
  const fremd = bau(join(wurzel, 'fremd'), NATIV); // ohne Kennung
  const passend = bau(join(wurzel, 'passend'), NATIV);
  utimesSync(passend, new Date(Date.now() + 5000), new Date(Date.now() + 5000)); // „eben gebaut“: jünger als jede Quelle
  schreiben(passend);

  await test('erzeugeNativKern lädt kein Addon ohne passende Kennung – und genau das geprüfte (relativer FW_ADDON_PATH)', () => {
    const skript = (modul) => `import(${JSON.stringify(modul)}).then((m) => m.erzeugeNativKern()).then(() => console.log('GELADEN'), (e) => console.log('CODE=' + e.code + ' ' + e.message))`;
    assert.match(lauf(['-e', skript('../native/kern2/index.mjs')], { FW_ADDON_PATH: fremd }).stdout, /CODE=kern_passt_nicht .*trägt keine Kennung/);
    // Relativ zum Arbeitsverzeichnis geprüft – der Worker lädt dieselbe Datei (nicht „relativ zu kern2/“): das unechte
    // Addon besteht die Prüfung und scheitert erst beim Laden, mit seinem absoluten Pfad in der Meldung
    const r = lauf(['-e', skript(join(NATIV, 'kern2', 'index.mjs'))], { FW_ADDON_PATH: './passend/Release/formwerk_native.node' }, wurzel);
    assert.match(r.stdout, /CODE=kern_abgestuerzt/);
    assert.ok(!/kern_passt_nicht/.test(r.stdout));
    assert.ok(r.stdout.includes(passend) || r.stderr.includes(passend), 'geladen wird der geprüfte absolute Pfad');
  });

  await test('test:ci bricht mit unpassendem Kern ab – und läuft mit passendem oder ohne nativen Kern', () => {
    const eine = ['scripts/test-ci.mjs', '--nur=lizenzen-rust']; // eine schnelle Stufe ohne Kern
    const rot = lauf(eine, { FW_ADDON_PATH: fremd });
    assert.equal(rot.status, 1);
    assert.match(rot.stderr, /trägt keine Kennung/);
    assert.match(rot.stderr, /FORMWERK_OHNE_NATIV=1/);
    assert.ok(!/lizenzen-rust: ok/.test(rot.stdout), 'keine Stufe lief');
    const gruen = lauf(eine, { FW_ADDON_PATH: passend });
    assert.equal(gruen.status, 0, gruen.stderr);
    assert.match(gruen.stdout, /passt zu den Quellen/);
    assert.match(gruen.stdout, /1\/1 Stufen grün/);
    assert.equal(lauf(eine, { FW_ADDON_PATH: fremd, FORMWERK_OHNE_NATIV: '1' }).status, 0);
    assert.equal(lauf([...eine, '--liste'], { FW_ADDON_PATH: fremd }).status, 0, '--liste zeigt nur');
    // Ein Filter, der nichts trifft, ist ein Fehler – kein „0/0 Stufen grün“
    const daneben = lauf(['scripts/test-ci.mjs', '--nur=gibt-es-nicht-xyz'], { FORMWERK_OHNE_NATIV: '1' });
    assert.equal(daneben.status, 1);
    assert.match(daneben.stderr, /trifft keine Stufe/);
    // … und sagt es, wenn die passenden Stufen nur am fehlenden nativen Kern scheitern
    // (kernhost-test und kernhost-abschottung-test brauchen beide den nativen Kern)
    assert.match(lauf(['scripts/test-ci.mjs', '--nur=kernhost'], { FORMWERK_OHNE_NATIV: '1' }).stderr, /trifft keine Stufe ohne nativen Kern \(2 passende brauchen ihn\)/);
  });

  await test('test:alle beginnt mit der Kern-Prüfung – unpassend bricht sie ab, bevor ein Test läuft', () => {
    const skripte = JSON.parse(readFileSync(join(FORMWERK, 'package.json'), 'utf8')).scripts;
    assert.ok(skripte['test:alle'].startsWith('npm run test:kern-passt && '), 'erste Stufe von test:alle');
    assert.equal(skripte['test:kern-passt'], 'node ../native/kern2/kennung.mjs --pruefen');
    const pruefung = skripte['test:kern-passt'].split(' ').slice(1);
    const rot = lauf(pruefung, { FW_ADDON_PATH: fremd });
    assert.equal(rot.status, 1);
    assert.match(rot.stdout + rot.stderr, /trägt keine Kennung/);
    assert.equal(lauf(pruefung, { FW_ADDON_PATH: passend }).status, 0);
  });

  await test('E2E startet nicht mit unpassendem Kern (global-setup)', () => {
    const skript = "import('./e2e/global-setup.ts').then((m) => m.default()).then(() => console.log('OK'), (e) => console.log(`FEHLER ${e.message}`))";
    assert.match(lauf(['-e', skript], { FW_ADDON_PATH: fremd }).stdout, /FEHLER E2E: .*trägt keine Kennung/);
    assert.match(lauf(['-e', skript], { FW_ADDON_PATH: passend }).stdout, /E2E mit nativem Kern [0-9a-f]{12}[\s\S]*OK/);
    assert.match(lauf(['-e', skript], { FW_ADDON_PATH: fremd, FORMWERK_OHNE_NATIV: '1' }).stdout, /^OK/);
    assert.match(lauf(['-e', skript], { FW_ADDON_PATH: join(wurzel, 'gibt-es-nicht.node') }).stdout, /^OK/, 'ohne Addon rechnet der WASM-Kern');
  });

  await test('Paketieren: der electron-builder-Haken lässt kein Linux-Paket mit unpassendem oder ungeprüftem Kern zu', async () => {
    const paket = JSON.parse(readFileSync(join(FORMWERK, 'package.json'), 'utf8')).build;
    assert.deepEqual([paket.beforePack, paket.afterAllArtifactBuild], ['./scripts/paket-vorher.cjs', './scripts/paket-nachher.cjs'], 'die Haken hängen am Paket');
    const nativAnteil = paket.linux.extraResources.map((x) => x.from).filter((x) => String(x).includes('native/'));
    assert.ok(nativAnteil.every((x) => x.startsWith('../native/build/Release/')) && nativAnteil.some((x) => x.endsWith('.kennung.json')), 'eingepackt wird der geprüfte Bau samt Begleitdatei');
    assert.equal(vorher.ADDON, join(NATIV, 'build', 'Release', 'formwerk_native.node'));
    await assert.rejects(vorher.kernFuersPaket(fremd), /Kein Paket mit diesem Kern: .*trägt keine Kennung/);
    assert.equal((await vorher.kernFuersPaket(passend)).kennung, quellKennung());
    process.env.FW_KERN_UNGEPRUEFT = '1';
    try {
      await assert.rejects(vorher.kernFuersPaket(passend), /FW_KERN_UNGEPRUEFT/);
    } finally {
      delete process.env.FW_KERN_UNGEPRUEFT;
    }
    // Windows-Paket: kein nativer Kern, der Haken prüft nichts
    await vorher({ electronPlatformName: 'win32' });
  });

  await test('Release: kein Paket mit unpassendem Kern; --ohne-bau nur mit Paketen, die laut Nachweis aus diesem Kern stammen', async () => {
    assert.throws(() => kernFuersPaket(fremd), /Kein Release mit diesem Kern: .*trägt keine Kennung/);
    assert.throws(() => kernFuersPaket(join(wurzel, 'gibt-es-nicht.node')), /nicht gebaut/);
    assert.throws(() => kernFuersPaket(passend, () => ({ ok: true, kennung: 'x', ungeprueft: true })), /FW_KERN_UNGEPRUEFT/);
    assert.equal(kernFuersPaket(passend).kennung, quellKennung());
    // Nachweis, wie ihn der Haken nach dem Paketieren schreibt
    const release = join(wurzel, 'release');
    mkdirSync(release, { recursive: true });
    const version = JSON.parse(readFileSync(join(FORMWERK, 'package.json'), 'utf8')).version;
    const namen = [`Formwerk-${version}.AppImage`, `formwerk-${version}-x86_64.pacman`];
    for (const name of namen) writeFileSync(join(release, name), `Paket ${name}`);
    const kennung = quellKennung();
    const pruefe = () => paketeAusDiesemKern({ release, version, kennung, namen });
    assert.throws(pruefe, /kern-kennung\.json fehlt oder ist unlesbar/);
    // Windows allein: kein Kern im Nachweis
    await nachher({ outDir: release, artifactPaths: namen.map((x) => join(release, x)), platformToTargets: new Map([[{ name: 'windows', nodeName: 'win32' }, new Map()]]) });
    assert.equal(JSON.parse(readFileSync(join(release, nachher.NACHWEIS), 'utf8')).kennung, null);
    assert.throws(pruefe, /enthalten einen anderen Kern/);
    const nachweis = { version, kennung, artefakte: Object.fromEntries(namen.map((x) => [x, summe(join(release, x))])) };
    const schreibe = (d) => writeFileSync(join(release, nachher.NACHWEIS), JSON.stringify(d));
    schreibe(nachweis);
    pruefe();
    schreibe({ ...nachweis, version: '0.0.1' });
    assert.throws(pruefe, /sind Version 0\.0\.1/);
    schreibe({ ...nachweis, kennung: 'f'.repeat(64) });
    assert.throws(pruefe, /enthalten einen anderen Kern \(ffffffffffff\)/);
    schreibe(nachweis);
    writeFileSync(join(release, namen[0]), 'ein altes Paket');
    assert.throws(pruefe, /AppImage in release\/ ist nicht das Paket aus dem Nachweis/);
    rmSync(join(release, namen[0]));
    assert.throws(pruefe, /AppImage in release\/ fehlt/);
  });
} finally {
  rmSync(wurzel, { recursive: true, force: true });
}
console.log(`kern-kennung-test: ${n}/${n} grün`);
