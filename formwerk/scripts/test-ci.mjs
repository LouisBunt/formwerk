// npm run test:ci – die Testkette von `test:alle` ohne die Teile, die den nativen Kern (fwkern) brauchen.
// Für die CI (GitHub, ubuntu-latest) und für alle, die native/ nicht bauen können oder wollen.
//
// Ablauf: Die Skripte hinter `test:alle` werden aus package.json aufgelöst (`npm run x` → die Befehle von x, an
// ` && ` getrennt), jede Stufe läuft für sich. Ohne nativen Kern – FORMWERK_OHNE_NATIV=1 oder kein Addon unter
// native/build/Release/formwerk_native.node (bzw. FW_ADDON_PATH) – fallen alle Stufen mit `--kern=nativ` weg, mit
// Hinweis; Tests, die ihren nativen Durchlauf selbst starten, überspringen ihn bei FORMWERK_OHNE_NATIV=1 ebenfalls.
// Anders als `test:alle` läuft es nach einem Fehler weiter und nennt am Ende alle roten Stufen (Exit 1).
//
//   npm run test:ci                         alles WASM-Taugliche (Typprüfung eingeschlossen)
//   npm run test:ci -- --ohne-typecheck     ohne `tsc --noEmit` (die CI prüft Typen in einem eigenen Schritt)
//   npm run test:ci -- --sofort             beim ersten Fehler aufhören
//   npm run test:ci -- --nur=gehaeuse,vase  nur Stufen, deren Befehl eines der Wörter enthält
//   npm run test:ci -- --liste              nur zeigen, was liefe
//
// Jede Stufe läuft genau einmal: Zeitgrenzen gleichen die Last selbst aus (scripts/zeitbudget.ts), FORMWERK_ZEITFAKTOR
// macht sie auf geteilten Runnern zusätzlich großzügiger.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { pruefen as kernPruefen } from '../../native/kern2/kennung.mjs'

const ordner = fileURLToPath(new URL('..', import.meta.url))
const paket = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const nur = (args.find((a) => a.startsWith('--nur=')) ?? '').slice(6).split(',').filter(Boolean)

const ADDON = process.env.FW_ADDON_PATH ?? fileURLToPath(new URL('../../native/build/Release/formwerk_native.node', import.meta.url))
const ohneNativ = process.env.FORMWERK_OHNE_NATIV === '1' || !existsSync(ADDON)
const imCi = Boolean(process.env.CI)

// Zusätze nur in der CI: text-test prüft sonst jede installierte Systemschrift (Korpus) – auf dem Runner sind das
// andere Schriften als auf einem Arbeitsrechner; der Rest des Tests läuft gleich.
const CI_ZUSATZ = { 'scripts/text-test.ts': ['--ohne-korpus'] }
// Zusätze in jedem test:ci-Lauf: die Referenzteile-Prüfung (Oracle) ohne OpenSCAD – die CI hat es nicht, und lokal hinge
// das Ergebnis sonst davon ab, ob es installiert ist. Den nativen Kern lässt sie bei FORMWERK_OHNE_NATIV=1 selbst aus.
const ZUSATZ = { 'scripts/oracle.ts': ['--ohne-openscad'] }

function aufloesen(name, kette = []) {
  if (kette.includes(name)) throw new Error(`Zyklus in package.json: ${[...kette, name].join(' → ')}`)
  const text = paket.scripts[name]
  if (text === undefined) throw new Error(`Skript fehlt in package.json: ${name}`)
  const stufen = []
  for (const teil of text.split(' && ').map((t) => t.trim())) {
    const m = /^npm run ([\w:.-]+)$/.exec(teil)
    if (m) stufen.push(...aufloesen(m[1], [...kette, name]))
    // Ein SSR-UI-Test ist Bau + Lauf: beides bleibt eine Stufe (sonst liefe ein altes Bündel nach einem Baufehler).
    else if (/^node \.ui-test\//.test(teil) && stufen.length) stufen.push(`${stufen.pop()} && ${teil}`)
    else stufen.push(teil)
  }
  return stufen
}

const alle = aufloesen('test:alle')
const laufen = []
const weg = []
for (const stufe of alle) {
  if (ohneNativ && /--kern=nativ\b/.test(stufe)) weg.push([stufe, 'nativer Kern'])
  else if (/kennung\.mjs --pruefen\b/.test(stufe)) weg.push([stufe, 'Kern-Prüfung steht am Anfang dieses Laufs'])
  else if (flag('--ohne-typecheck') && /^tsc --noEmit\b/.test(stufe)) weg.push([stufe, 'Typprüfung eigener Schritt'])
  else if (nur.length && !nur.some((w) => stufe.includes(w))) continue
  else laufen.push(stufe)
}

function mitZusatz(stufe) {
  for (const tabelle of imCi ? [ZUSATZ, CI_ZUSATZ] : [ZUSATZ]) {
    for (const [datei, zusatz] of Object.entries(tabelle)) {
      if (new RegExp(`^node (?:--[\\w-]+ )*${datei.replace(/[.]/g, '\\.')}(?: |$)`).test(stufe)) return `${stufe} ${zusatz.join(' ')}`
    }
  }
  return stufe
}

// --nur ohne Treffer ist ein Tippfehler, kein grüner Lauf („0/0 Stufen grün“ sähe aus wie bestanden)
if (nur.length && laufen.length === 0) {
  const nativ = weg.filter(([stufe, grund]) => grund === 'nativer Kern' && nur.some((w) => stufe.includes(w)))
  console.error(`test:ci: --nur=${nur.join(',')} trifft keine Stufe${nativ.length ? ` ohne nativen Kern (${nativ.length} passende brauchen ihn)` : ''}. Gesucht wird im Befehl der Stufe, also im Dateinamen (z. B. vase, rahmen-ui) – alle Stufen zeigt: npm run test:ci -- --liste`)
  process.exit(1)
}

console.log(`test:ci – ${laufen.length} Stufen${ohneNativ ? ` (ohne nativen Kern: ${process.env.FORMWERK_OHNE_NATIV === '1' ? 'FORMWERK_OHNE_NATIV=1' : 'kein Addon gebaut'})` : ''}`)
for (const [stufe, grund] of weg) console.log(`  ⏭ übersprungen (${grund}): ${stufe}`)
if (flag('--liste')) {
  for (const stufe of laufen) console.log(`  • ${mitZusatz(stufe)}`)
  process.exit(0)
}

// Mit nativem Kern: nur einer, der aus den Quellen dieses Baums gebaut ist (native/kern2/kennung.mjs) – sonst liefen
// alle nativen Stufen gegen alte Kern-Semantik (in Worktrees zeigt native/build oft auf einen älteren Bau)
if (!ohneNativ) {
  const kern = kernPruefen(ADDON)
  if (!kern.ok) {
    console.error(`\ntest:ci: ${kern.text}\n(Ohne nativen Kern prüfen: FORMWERK_OHNE_NATIV=1 npm run test:ci)`)
    process.exit(1)
  }
  console.log(`  nativer Kern ${kern.kennung?.slice(0, 12) ?? '(ohne Kennung)'}${kern.ungeprueft ? ' – UNGEPRÜFT (FW_KERN_UNGEPRUEFT=1)' : ' passt zu den Quellen'}: ${kern.addon}`)
}

const bin = fileURLToPath(new URL('../node_modules/.bin', import.meta.url))
const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, ...(ohneNativ ? { FORMWERK_OHNE_NATIV: '1' } : {}) }
const rot = []
const t0 = Date.now()
for (const stufe of laufen) {
  const befehl = mitZusatz(stufe)
  console.log(`\n▶ ${befehl}`)
  const t = Date.now()
  const r = spawnSync('sh', ['-c', befehl], { cwd: ordner, env, stdio: 'inherit' })
  const ok = r.status === 0
  console.log(`${ok ? '✔' : '✖'} ${befehl} (${((Date.now() - t) / 1000).toFixed(1)} s)`)
  if (!ok) {
    rot.push(befehl)
    if (flag('--sofort')) break
  }
}

const dauer = ((Date.now() - t0) / 60000).toFixed(1)
console.log(`\ntest:ci: ${laufen.length - rot.length}/${laufen.length} Stufen grün in ${dauer} min, ${weg.length} übersprungen.`)
if (rot.length) {
  console.log('Rot:')
  for (const s of rot) console.log(`  ✖ ${s}`)
  process.exit(1)
}
