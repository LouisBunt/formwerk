// Wächter „druckerfrei“ (F13 D1): Seit 0.8.6 kennt Formwerk keinen Drucker. Dieser Test sucht in src/, electron/ und
// den LIESMICH.md nach Drucker-Wörtern (Druckerprofile, Presets, Einmessen, Lochlehre, Brim-Ohren, Druck-Check,
// G-Code-Befehle). Erlaubt sind sie nur in der Migration (liest alte Projekte), in den Startwerten (Quellkommentare
// „war: …“) und bei den Maus-Presets; das Farbthema „Zaribo“ ist ein Aussehen, kein Drucker.
// NOCH_OFFEN listet, was die folgenden Abschnitte noch aufräumen – jede Zeile muss dort wirklich noch Treffer haben
// (sonst gehört sie gestrichen); seit D5 ist die Liste leer. BEI_F12 (Fern-Dateien) ist seit Protokoll 2 (0.8.7) leer.
//   node scripts/druckerfrei-test.ts            · --liste: alle Treffer ausgeben
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const WURZEL = new URL("..", import.meta.url).pathname; // formwerk/
const VERBOTEN = /[Zz]aribo|[Bb]ear-|PrusaSlicer|Klipper|M600|M117|Preset|Druckprofil|[Ee]inmess|Lochlehre|Brim|Druck-Check/;
const ERLAUBT: Readonly<Record<string, string>> = {
  "src/daten/migration.ts": "liest 0.8-Projekte (Profil-Schnappschuss, Brim-Ohren, Probestücke)",
  "src/daten/startwerte.ts": "Quellkommentare „war: …“",
  "src/app/ansicht/navigation.ts": "Maus-Presets",
  "src/fern/aliase.ts": "Alias-Tabelle: die entfallenen Druck-Ids antworten „entfällt – Formwerk ist druckerfrei“ (F12 §A3)",
  "src/stil/farbwelten.ts": "Farbwelt „Zaribo“ (ein Aussehen, kein Drucker)",
  "src/daten/slicer.ts": "Namen der Slicer für „Im Slicer öffnen“ (nur die Datei geht hin)",
  "electron/slicer.cjs": "Slicer-Programme zum Öffnen der Exportdatei (PATH, Flatpak, AppImage)",
};
// Wörter, die nichts mit Druckern zu tun haben (werden vor der Suche aus der Zeile genommen)
const NEUTRAL = [
  /MausPreset|Maus-Preset|mausPreset/g,
  /"midnight", "hell", "zaribo", "voron"/g,
  /zaribo: \{ name: "Zaribo"/g,
  /(Midnight, )?Hell, Zaribo, Voron/g,
  /Midnight\/Hell\/Zaribo\/Voron/g, // Farbthemen (LIESMICH)
  /\["PrusaSlicer", \["prusa-slicer", "PrusaSlicer"\], "com\.prusa3d\.PrusaSlicer"\]/g, // Slicer-Programme zum Öffnen der Exportdatei (electron/main.cjs)
];

// Übergang: Dateien, die ein späterer Abschnitt aufräumt (Abschnitt → wird dort druckerfrei)
const NOCH_OFFEN: Readonly<Record<string, string>> = {};
const BEI_F12: Readonly<Record<string, string>> = {}; // Protokoll 2 (F12, 0.8.7) hat die Fern-Dateien aufgeräumt

function dateien(ordner: string): string[] {
  const aus: string[] = [];
  for (const n of readdirSync(ordner)) {
    const p = join(ordner, n);
    if (statSync(p).isDirectory()) aus.push(...dateien(p));
    else if (/\.(ts|tsx|cjs|mjs|js|css|html|md)$/.test(n)) aus.push(p);
  }
  return aus;
}

const treffer = new Map<string, string[]>();
const pfade = [...dateien(join(WURZEL, "src")), ...dateien(join(WURZEL, "electron")), join(WURZEL, "LIESMICH.md"), join(WURZEL, "..", "LIESMICH.md")];
for (const p of pfade) {
  const rel = relative(WURZEL, p);
  if (Object.hasOwn(ERLAUBT, rel)) continue;
  readFileSync(p, "utf8")
    .split("\n")
    .forEach((zeile, i) => {
      const rein = NEUTRAL.reduce((z, r) => z.replace(r, ""), zeile);
      const m = VERBOTEN.exec(rein);
      if (m) treffer.set(rel, [...(treffer.get(rel) ?? []), `${i + 1}: ${m[0]} – ${zeile.trim().slice(0, 140)}`]);
    });
}

if (process.argv.includes("--liste")) {
  for (const [d, z] of [...treffer].sort()) console.log(`${d} (${z.length})\n  ${z.slice(0, 5).join("\n  ")}`);
  process.exit(0);
}

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

test("Keine Drucker-Wörter außerhalb der erlaubten Stellen (und der Übergangsliste)", () => {
  const fremd = [...treffer].filter(([d]) => !Object.hasOwn(NOCH_OFFEN, d) && !Object.hasOwn(BEI_F12, d)).map(([d, z]) => `${d}\n    ${z.slice(0, 3).join("\n    ")}`);
  assert.deepEqual(fremd, [], `Drucker-Wörter gefunden:\n  ${fremd.join("\n  ")}`);
});

test("Übergangsliste ehrlich: jede Datei dort hat noch Treffer; F13 selbst ist durch (NOCH_OFFEN leer)", () => {
  const sauber = [...Object.keys(NOCH_OFFEN), ...Object.keys(BEI_F12)].filter((d) => !treffer.has(d));
  assert.deepEqual(sauber, [], `schon druckerfrei – aus der Liste streichen: ${sauber.join(", ")}`);
  assert.deepEqual(Object.keys(NOCH_OFFEN), [], "nach D5 bleibt in F13 nichts offen");
  assert.ok(Object.keys(BEI_F12).every((d) => d.startsWith("src/fern/")), "BEI_F12 nur für Fern-Dateien (§1.5)");
});

test("Erlaubte Dateien gibt es noch", () => {
  for (const d of Object.keys(ERLAUBT)) assert.ok(statSync(join(WURZEL, d)).isFile(), d);
});

console.log(`\n${n} Tests grün (${Object.keys(BEI_F12).length} Fern-Dateien bei F12)`);
