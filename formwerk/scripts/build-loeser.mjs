import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const wurzel = fileURLToPath(new URL('../..', import.meta.url))
const manifest = resolve(wurzel, 'drittanbieter/Cargo.toml')
const ausgabe = resolve(wurzel, 'formwerk/src/loeser/wasm')
const rust = process.env.HOME ? resolve(process.env.HOME, '.cargo/bin') : ''
// Keine Pfade des Bau-Rechners im WASM (Panic-Meldungen nennen ihre Quelldatei): Cargo-Ordner und Repo-Wurzel werden
// auf neutrale Namen abgebildet. Gilt ab dem nächsten Bau – das versionierte WASM entstand noch ohne.
const cargoHeim = process.env.CARGO_HOME ?? (process.env.HOME ? resolve(process.env.HOME, '.cargo') : '')
const RUSTFLAGS = [process.env.RUSTFLAGS, cargoHeim && `--remap-path-prefix=${cargoHeim}=/cargo`, `--remap-path-prefix=${wurzel.replace(/\/$/, '')}=/formwerk`]
  .filter(Boolean)
  .join(' ')
const env = { ...process.env, PATH: `${rust}:${process.env.PATH ?? ''}`, RUSTFLAGS }

function ausfuehren(programm, argumente) {
  const ergebnis = spawnSync(programm, argumente, { cwd: wurzel, env, stdio: 'inherit' })
  if (ergebnis.error) throw ergebnis.error
  if (ergebnis.status !== 0) process.exit(ergebnis.status ?? 1)
}

ausfuehren('cargo', ['build', '--manifest-path', manifest, '--locked', '-p', 'formwerk-skizzenloeser',
  '--target', 'wasm32-unknown-unknown', '--release'])
ausfuehren('wasm-bindgen', [resolve(wurzel,
  'drittanbieter/target/wasm32-unknown-unknown/release/formwerk_skizzenloeser.wasm'),
'--target', 'web', '--out-dir', ausgabe, '--out-name', 'skizzenloeser'])
