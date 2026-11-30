// Wächter „druckerfrei“: Seit 0.8.6 kennt Formwerk keinen Drucker. Dieser Test sucht in src/, electron/,
// formwerk/LIESMICH.md, formwerk/MANUAL.md und README.md der Repo-Wurzel (soweit vorhanden) nach Drucker-Wörtern (Druckerprofile, Presets,
// Einmessen, Lochlehre, Brim-Ohren, Druck-Check, G-Code-Befehle). Erlaubt sind sie nur in der Migration (liest alte
// Projekte), in den Startwerten (Quellkommentare „war: …“) und bei den Maus-Presets; die früheren Farbwelt-Ids
// „zaribo“ und „voron“ sind ein Aussehen, kein Drucker.
// NOCH_OFFEN listet, was die folgenden Abschnitte noch aufräumen – jede Zeile muss dort wirklich noch Treffer haben
// (sonst gehört sie gestrichen); seit dem Umstieg ist die Liste leer. BEI_FERN (Fern-Dateien) ist seit Protokoll 2
// (0.8.7) leer.
//   node scripts/druckerfrei-test.ts            · --liste: alle Treffer ausgeben
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const WURZEL = new URL("..", import.meta.url).pathname; // formwerk/
const VERBOTEN = /[Zz]aribo|[Bb]ear-|PrusaSlicer|Klipper|M600|M117|Preset|Druckprofil|[Ee]inmess|Lochlehre|Brim|Druck-Check/;
const ERLAUBT: Readonly<Record<string, string>> = {
  "src/daten/migration.ts": "liest 0.8-Projekte (Profil-Schnappschuss, Brim-Ohren, Probestücke)",
  "src/daten/startwerte.ts": "Quellkommentare „war: …“",
  "src/app/ansicht/navigation.ts": "Maus-Presets",
  "src/fern/aliase.ts": "Alias-Tabelle: die entfallenen Druck-Ids antworten „entfällt – Formwerk ist druckerfrei“",
  "src/stil/farbwelten.ts": "frühere Farbwelt-Ids zaribo/voron (ein Aussehen, kein Drucker)",
  "src/daten/slicer.ts": "Namen der Slicer für „Im Slicer öffnen“ (nur die Datei geht hin)",
  "electron/slicer.cjs": "Slicer-Programme zum Öffnen der Exportdatei (PATH, Flatpak, AppImage)",
};
// Wörter, die nichts mit Druckern zu tun haben (werden vor der Suche aus der Zeile genommen)
const NEUTRAL = [
  /MausPreset|Maus-Preset|mausPreset/g,
  /„orange“ hieß „zaribo“/g, // frühere Farbwelt-Ids (daten/schema.ts ALT_FARBWELTEN)
  /zaribo: "orange", voron: "rot"/g,
  /"\{0\} Brim-Ohren entfernt": "\{0\} brim ears removed"/g, // Übersetzung der Meldung aus daten/migration.ts (0.8-Projekte)
];

// Übergang: Dateien, die ein späterer Abschnitt aufräumt (Abschnitt → wird dort druckerfrei)
const NOCH_OFFEN: Readonly<Record<string, string>> = {};
const BEI_FERN: Readonly<Record<string, string>> = {}; // Fern-Protokoll 2 (0.8.7) hat die Fern-Dateien aufgeräumt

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
const wurzelMd = ["README.md"].map((d) => join(WURZEL, "..", d)).filter((p) => existsSync(p));
// Englische Kataloge (1.3): die Übersetzungen sind Produkttext wie der deutsche
const kataloge = ["src/sprache/en.json", "src/sprache/plugins-en.json", "electron/sprache-en.json"].map((d) => join(WURZEL, d));
const pfade = [...dateien(join(WURZEL, "src")), ...dateien(join(WURZEL, "electron")), join(WURZEL, "LIESMICH.md"), join(WURZEL, "MANUAL.md"), ...wurzelMd, ...kataloge];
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
  const fremd = [...treffer].filter(([d]) => !Object.hasOwn(NOCH_OFFEN, d) && !Object.hasOwn(BEI_FERN, d)).map(([d, z]) => `${d}\n    ${z.slice(0, 3).join("\n    ")}`);
  assert.deepEqual(fremd, [], `Drucker-Wörter gefunden:\n  ${fremd.join("\n  ")}`);
});

test("Übergangsliste ehrlich: jede Datei dort hat noch Treffer; der Umstieg ist durch (NOCH_OFFEN leer)", () => {
  const sauber = [...Object.keys(NOCH_OFFEN), ...Object.keys(BEI_FERN)].filter((d) => !treffer.has(d));
  assert.deepEqual(sauber, [], `schon druckerfrei – aus der Liste streichen: ${sauber.join(", ")}`);
  assert.deepEqual(Object.keys(NOCH_OFFEN), [], "nach dem Umstieg bleibt nichts offen");
  assert.ok(Object.keys(BEI_FERN).every((d) => d.startsWith("src/fern/")), "BEI_FERN nur für Fern-Dateien");
});

test("Erlaubte Dateien gibt es noch", () => {
  for (const d of Object.keys(ERLAUBT)) assert.ok(statSync(join(WURZEL, d)).isFile(), d);
});

console.log(`\n${n} Tests grün (${Object.keys(BEI_FERN).length} Fern-Dateien offen)`);
