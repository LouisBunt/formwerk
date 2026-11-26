// Setup-Installer (scripts/setup/formwerk-setup.sh, gebaut von scripts/setup-bauen.mjs) und Release-Kette:
// Formwerk-Setup-<v>.run aus einem nachgebauten release/ (AppImage-Attrappe = Shell-Skript) bauen und in ein
// temporäres HOME installieren – still, mit kdialog-/zenity-Attrappen und im Terminal; Upgrade, Downgrade-Schutz,
// Deinstallieren (nichts bleibt außer Einstellungen und Fremdem), manipulierte Nutzlast, systemweit nur mit
// pkexec-Attrappe (FORMWERK_SETUP_TEST=1 – ohne Attrappe gibt es im Test gar kein pkexec). Nie das echte HOME, nie
// echtes pkexec/pacman, nie ein echter Dialog (DISPLAY zeigt ins Leere). Läuft mit `npm run test:installer`.
//   --echt: zusätzlich mit dem echten release/Formwerk-<v>.AppImage (nach npm run paket): installieren,
//           formwerk-cli über das Node im AppImage (APPIMAGE_EXTRACT_AND_RUN, ohne FUSE), deinstallieren
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HIER = dirname(fileURLToPath(import.meta.url));
const FORMWERK = join(HIER, "..");
const SETUP_SKRIPT = "./setup-bauen.mjs";
const ARCHIV_SKRIPT = "./archiv-paket.mjs";
const RELEASE_SKRIPT = "./release.mjs";
const { setupBauen, kopfBauen, setupName, desktopText, PLUGIN_MIME, MIME_XML } = await import(SETUP_SKRIPT);
const { archivAnlegen } = await import(ARCHIV_SKRIPT);
const { kernBauen } = await import(RELEASE_SKRIPT);
const ECHT = process.argv.includes("--echt");
const pkg = JSON.parse(readFileSync(join(FORMWERK, "package.json"), "utf8"));

let n = 0;
const test = async (name: string, f: () => unknown) => (await f(), n++, console.log(`✓ ${name}`));
const sha = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");
const WURZEL = mkdtempSync(join(tmpdir(), "formwerk-installer-"));
// Sicherheitsnetz: alles, was installiert wird, liegt unter WURZEL – nie im echten HOME
assert.ok(!WURZEL.startsWith(`${homedir()}/`) || WURZEL.startsWith("/tmp/"), `Testordner ${WURZEL} liegt im echten HOME`);
let zaehler = 0;
const ordner = (name: string) => {
  const d = join(WURZEL, `${name}-${++zaehler}`);
  mkdirSync(d, { recursive: true });
  return d;
};

// ── Attrappen ─────────────────────────────────────────────────────────────────────────────────────────────────
const ATTRAPPEN = ordner("attrappen");
// pkexec-Attrappe: schreibt ihre Argumente ins Protokoll; STUB_RC → endet sofort mit diesem Code (126 = Passwort
// abgebrochen); STUB_TAUSCH=1 → tauscht das Paket ($5) „während der Passwortabfrage“; sonst führt sie den Befehl als
// aufrufenden Nutzer aus (/bin/sh -c ROOT_SKRIPT … bzw. pacman -R) – pacman ist dabei immer die Attrappe darunter.
writeFileSync(join(ATTRAPPEN, "pkexec"), `#!/bin/sh
{ printf 'pkexec'; for a in "$@"; do printf '\\037%s' "$a"; done; printf '\\036'; } >> "$STUB_LOG"
[ -n "\${STUB_RC:-}" ] && exit "$STUB_RC"
[ "$1" = /bin/sh ] && [ -n "\${STUB_TAUSCH:-}" ] && printf 'ersetzt' > "$5"
exec "$@"
`, { mode: 0o755 });
// pacman-Attrappe: hält Argumente, SHA-256 und Rechte/Ort der Paketdatei fest
writeFileSync(join(ATTRAPPEN, "pacman"), `#!/bin/sh
{ printf 'pacman'; for a in "$@"; do printf '\\037%s' "$a"; done
  [ -f "\${3:-}" ] && printf '\\037sha:%s\\037rechte:%s' "$(sha256sum < "$3" | cut -d ' ' -f 1)" "$(stat -c %a "$(dirname "$3")")"
  printf '\\036'; } >> "$STUB_LOG"
exit \${PACMAN_RC:-0}
`, { mode: 0o755 });
writeFileSync(join(ATTRAPPEN, "starter"), '#!/bin/sh\nprintf "start %s\\036" "$1" >> "$STUB_LOG"\n', { mode: 0o755 });
// Dialog-Attrappe (kdialog bzw. zenity): protokolliert jeden Aufruf, Antworten zeilenweise aus <dir>/antworten
// („<code>[ <ausgabe>]“), keine Antwort mehr → 1 (Abbrechen); Aufrufe getrennt durch \x1e, Argumente durch \x1f
const dialogAttrappe = (name: "kdialog" | "zenity", antworten: string[]) => {
  const d = ordner(`dialog-${name}`);
  writeFileSync(join(d, name), `#!/bin/sh
d=$(dirname "$0")
{ printf '%s' "$(basename "$0")"; for a in "$@"; do printf '\\037%s' "$a"; done; printf '\\036'; } >> "$d/aufrufe"
n=$(( $(cat "$d/zaehler" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$d/zaehler"
zeile=$(sed -n "\${n}p" "$d/antworten")
[ -z "$zeile" ] && exit 1
rc=\${zeile%% *}; aus=\${zeile#* }; [ "$aus" = "$zeile" ] && aus=""
[ -n "$aus" ] && printf '%s\\n' "$aus"
exit "$rc"
`, { mode: 0o755 });
  writeFileSync(join(d, "antworten"), antworten.map((a) => `${a}\n`).join(""));
  writeFileSync(join(d, "aufrufe"), "");
  return { pfad: d, aufrufe: () => readFileSync(join(d, "aufrufe"), "utf8").split("\x1e").filter(Boolean).map((z) => z.split("\x1f")) };
};

// AppImage-Attrappe: gibt aus, womit es gestartet wurde
const appimageAttrappe = (v: string) => `#!/bin/sh\n# Formwerk-AppImage-Attrappe ${v}\necho "appimage ${v} ELECTRON_RUN_AS_NODE=\${ELECTRON_RUN_AS_NODE:-} $*"\n${"#".repeat(4000)}\n`;

// Nachgebautes release/ für Version v; lizenzen: welche Lizenzdateien (für „alte Datei entfällt“)
function release(v: string, o: { ohneSolidcraftNotice?: boolean } = {}) {
  const r = ordner(`release-${v}`);
  writeFileSync(join(r, `Formwerk-${v}.AppImage`), appimageAttrappe(v), { mode: 0o755 });
  writeFileSync(join(r, `formwerk-${v}-x86_64.pacman`), `pacman-paket ${v} ${"p".repeat(5000)}`);
  const fern = join(r, "formwerk-cli.mjs");
  writeFileSync(fern, `// cli ${v}\nconsole.log("cli ${v}", process.argv.slice(2).join(" "));\n`);
  const lz = join(r, "lizenzen");
  mkdirSync(lz);
  const lizenzen: [string, string][] = [["NOTICE", "Formwerk NOTICE"], ["solidcraft/LICENSE-MIT", "MIT"], ["solidcraft/LICENSE-APACHE", "Apache"], ["LICENSE.electron.txt", "Electron"]];
  if (!o.ohneSolidcraftNotice) lizenzen.push(["solidcraft/NOTICE", "SolidCraft NOTICE"]);
  const paare: [string, string][] = lizenzen.map(([ziel, inhalt]) => {
    const q = join(lz, ziel.replace("/", "_"));
    writeFileSync(q, `${inhalt}\n`);
    return [ziel, q];
  });
  return { release: r, fern, lizenzen: paare };
}
async function bauen(v: string, o: { ohneSolidcraftNotice?: boolean } = {}) {
  const r = release(v, o);
  const s = await setupBauen({ version: v, release: r.release, fern: r.fern, lizenzen: r.lizenzen, icons: join(FORMWERK, "build", "icons"), pkg, arbeit: ordner("bau"), testhaken: true });
  return { ...r, ...s };
}

// Setup in einem frischen (oder gegebenen) HOME laufen lassen – Umgebung ganz neu, nur was der Test vorgibt
function ausfuehren(datei: string, args: string[], o: { heim?: string; env?: Record<string, string>; stdin?: string; pfadVorn?: string } = {}) {
  const heim = o.heim ?? ordner("heim");
  const log = join(heim, "..", `${relative(WURZEL, heim).replace(/\W/g, "_")}.stub.log`);
  const env: Record<string, string> = {
    HOME: heim,
    PATH: `${o.pfadVorn ? `${o.pfadVorn}:` : ""}/usr/bin:/bin`,
    TMPDIR: ordner("tmp"),
    LANG: "C.UTF-8",
    FORMWERK_SETUP_TEST: "1",
    FORMWERK_SETUP_PKEXEC: join(ATTRAPPEN, "pkexec"),
    FORMWERK_SETUP_PACMAN: join(ATTRAPPEN, "pacman"),
    FORMWERK_SETUP_PACMAN_DB: o.env?.FORMWERK_SETUP_PACMAN_DB ?? ordner("pacdb"),
    FORMWERK_SETUP_START: join(ATTRAPPEN, "starter"),
    STUB_LOG: log,
    ...o.env,
  };
  for (const k of Object.keys(env)) if (env[k] === "") delete env[k];
  const r = spawnSync("sh", [datei, ...args], { env, input: o.stdin ?? "", encoding: "utf8", timeout: 60000 });
  const stub = existsSync(log) ? readFileSync(log, "utf8").split("\x1e").filter(Boolean) : []; // Einträge getrennt durch \x1e
  return { code: r.status, aus: r.stdout, fehler: r.stderr, heim, stub, tmp: env.TMPDIR };
}
// Alles unter heim (relativ, sortiert)
const baum = (heim: string): string[] => {
  const raus: string[] = [];
  const lauf = (d: string) => {
    for (const x of readdirSync(d).sort()) {
      const p = join(d, x);
      raus.push(relative(heim, p));
      if (lstatSync(p).isDirectory()) lauf(p);
    }
  };
  lauf(heim);
  return raus;
};
const pfade = (heim: string) => ({
  ziel: join(heim, ".local/opt/Formwerk"),
  appimage: join(heim, ".local/opt/Formwerk/Formwerk.AppImage"),
  manifest: join(heim, ".local/opt/Formwerk/installation.txt"),
  bin: join(heim, ".local/bin"),
  desktop: join(heim, ".local/share/applications/formwerk.desktop"),
  mime: join(heim, ".local/share/mime"),
});
const hat = (befehl: string) => spawnSync("sh", ["-c", `command -v ${befehl}`], { encoding: "utf8" }).status === 0;
const einstellungen = (heim: string) => {
  mkdirSync(join(heim, ".config/Formwerk"), { recursive: true });
  writeFileSync(join(heim, ".config/Formwerk/einstellungen.json"), '{"farbwelt":"frost"}');
};

try {
  const b95 = await bauen("0.95.0");
  const b951 = await bauen("0.95.1", { ohneSolidcraftNotice: true });

  // ── Bau ──────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("Bau: eine .run-Datei = Kopf (kennt seine Länge, Nutzlast-Größe und SHA-256) + tar mit allem Nötigen", () => {
    const d = readFileSync(b95.datei);
    assert.equal(b95.datei.endsWith(setupName("0.95.0")), true);
    assert.ok(statSync(b95.datei).mode & 0o100, "ausführbar");
    const kopf = d.subarray(0, b95.kopfBytes).toString("utf8");
    assert.match(kopf, /^#!\/bin\/sh\n/);
    assert.match(kopf, new RegExp(`^KOPF_BYTES=${b95.kopfBytes} *$`, "m"));
    assert.match(kopf, new RegExp(`^NUTZLAST_SHA256="${b95.nutzlast.sha256}"$`, "m"));
    assert.match(kopf, new RegExp(`^NUTZLAST_BYTES=${b95.nutzlast.bytes}$`, "m"));
    assert.match(kopf, /^VERSION="0\.95\.0"$/m);
    assert.match(kopf, new RegExp(`^PAKET_SHA256="${sha(`pacman-paket 0.95.0 ${"p".repeat(5000)}`)}"$`, "m"));
    assert.ok(!kopf.includes("@@"), "alle Platzhalter ersetzt");
    assert.equal(d.length, b95.kopfBytes + b95.nutzlast.bytes);
    assert.equal(sha(d.subarray(b95.kopfBytes)), b95.nutzlast.sha256);
    const liste = spawnSync("tar", ["-t", "-f", "-"], { input: d.subarray(b95.kopfBytes), encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort();
    for (const x of ["nutzlast/Formwerk-0.95.0.AppImage", "nutzlast/formwerk-0.95.0-x86_64.pacman", "nutzlast/fern/formwerk-cli.mjs", "nutzlast/formwerk.desktop", "nutzlast/formwerk-deinstallieren.desktop", "nutzlast/formwerk-mime.xml", "nutzlast/icons/256x256.png", "nutzlast/lizenzen/HINWEISE.txt", "nutzlast/lizenzen/solidcraft/LICENSE-MIT", "nutzlast/VERSION"])
      assert.ok(liste.includes(x), `${x} fehlt in der Nutzlast`);
    // Kopf-Vorlage: Platzhalter genau einmal, Länge bleibt beim Einsetzen gleich
    assert.throws(() => kopfBauen("#!/bin/sh\n", { version: "1.0", sha256: "a".repeat(64), bytes: 1, testhaken: true }), /genau einmal/);
    assert.throws(() => kopfBauen("#!/bin/sh\n", { version: "1.0", sha256: "a".repeat(64), bytes: 1 }), /Testhaken-Markierungen/);
    const k = kopfBauen("@@VERSION@@ @@NUTZLAST_SHA256@@ @@NUTZLAST_BYTES@@ @@PAKET_SHA256@@\nK=@@KOPF_BYTES@@\n", { version: "1.0", sha256: "b".repeat(64), bytes: 7, testhaken: true });
    assert.equal(Number(/K=(\d+)/.exec(k)![1]), Buffer.byteLength(k));
    assert.match(desktopText(pkg), /^MimeType=model\/3mf;application\/x-formwerk-plugin;$/m);
    assert.match(desktopText(pkg), /^Exec=@EXEC@ %F$/m);
    assert.match(desktopText(pkg), /^InitialPreference=0$/m); // KDE: Slicer bleibt Standard für .3mf
    assert.match(desktopText(pkg), /^StartupWMClass=formwerk$/m);
    if (hat("sh")) assert.equal(spawnSync("sh", ["-n", join(HIER, "setup", "formwerk-setup.sh")]).status, 0, "sh -n");
  });
  await test("Bau: --version, --hilfe, --pruefen; unbekanntes Argument → Fehler", () => {
    assert.equal(ausfuehren(b95.datei, ["--version"]).aus.trim(), "0.95.0");
    const h = ausfuehren(b95.datei, ["--hilfe"]);
    assert.equal(h.code, 0);
    assert.match(h.aus, /--deinstallieren/);
    assert.ok(!/set -u/.test(h.aus));
    const p = ausfuehren(b95.datei, ["--pruefen"]);
    assert.equal(p.code, 0, p.fehler);
    assert.match(p.aus, /Nutzlast in Ordnung/);
    assert.equal(ausfuehren(b95.datei, ["--gibts-nicht"]).code, 1);
    assert.equal(ausfuehren(b95.datei, ["--art", "irgendwo", "--still"]).code, 1);
  });
  await test("pacman-Paket: build.linux.fileAssociations nennt application/x-formwerk-plugin für .fwplugin (electron-builder legt daraus die MIME-XML an) – nur unter linux", () => {
    assert.equal(PLUGIN_MIME, "application/x-formwerk-plugin");
    const fa = [pkg.build?.linux?.fileAssociations ?? []].flat();
    const f = fa.find((x: { mimeType?: string }) => x.mimeType === PLUGIN_MIME);
    assert.ok(f, "build.linux.fileAssociations ohne application/x-formwerk-plugin");
    assert.deepEqual([f.ext].flat(), ["fwplugin"]);
    assert.ok(f.name && f.description, "name und description (description wird der Kommentar der MIME-XML)");
    assert.equal(pkg.build.fileAssociations, undefined, "nicht global – Windows bleibt außen vor");
    assert.equal(pkg.build.win?.fileAssociations, undefined, "nicht unter build.win");
  });

  // ── Manipulierte Nutzlast ────────────────────────────────────────────────────────────────────────────────────
  await test("Nutzlast verändert, abgeschnitten oder verlängert → Rückgabe 3, nichts installiert, nichts entpackt liegen gelassen", () => {
    const original = readFileSync(b95.datei);
    const faelle: [string, (d: string) => void][] = [
      ["Byte in der Mitte", (d) => {
        const x = Buffer.from(original);
        x[b95.kopfBytes + Math.floor(b95.nutzlast.bytes / 2)] ^= 0x01;
        writeFileSync(d, x);
      }],
      ["Byte im AppImage", (d) => {
        const x = Buffer.from(original);
        const i = x.indexOf("Formwerk-AppImage-Attrappe", b95.kopfBytes);
        assert.ok(i > 0);
        x[i] = "f".charCodeAt(0);
        writeFileSync(d, x);
      }],
      ["abgeschnitten", (d) => (copyFileSync(b95.datei, d), truncateSync(d, original.length - 512))],
      ["verlängert", (d) => writeFileSync(d, Buffer.concat([original, Buffer.from("angehängt")]))],
    ];
    for (const [name, machen] of faelle) {
      const d = join(ordner("kaputt"), setupName("0.95.0"));
      machen(d);
      const p = ausfuehren(d, ["--pruefen"]);
      assert.equal(p.code, 3, `${name}: --pruefen`);
      const r = ausfuehren(d, ["--still"]);
      assert.equal(r.code, 3, `${name}: ${r.aus} ${r.fehler}`);
      assert.match(r.fehler, /beschädigt \(Prüfsumme/);
      assert.deepEqual(baum(r.heim), [], `${name}: HOME bleibt leer`);
      assert.deepEqual(readdirSync(r.tmp), [], `${name}: nichts Entpacktes bleibt liegen`);
      const e = ausfuehren(d, ["--entpacken", join(ordner("entp"), "x")]);
      assert.equal(e.code, 3, `${name}: --entpacken`);
    }
  });

  // ── Still: installieren, Upgrade, Downgrade, Deinstallieren ─────────────────────────────────────────────────
  const heim = ordner("heim-still");
  einstellungen(heim);
  // Fremdes, das bleiben muss
  mkdirSync(join(heim, ".local/share/applications"), { recursive: true });
  writeFileSync(join(heim, ".local/share/applications/anderes.desktop"), "[Desktop Entry]\nType=Application\nName=Anderes\nExec=anderes\n");
  mkdirSync(join(heim, ".local/bin"), { recursive: true });
  writeFileSync(join(heim, ".local/bin/anderes"), "#!/bin/sh\n", { mode: 0o755 });
  const vorher = baum(heim);
  const p = pfade(heim);

  await test("Still „Für mich“: AppImage, Starter, CLI, Deinstallierer, Startmenü (öffnet .3mf und .fwplugin), Dateityp .fwplugin, Icons, installation.txt – ohne pkexec", () => {
    const r = ausfuehren(b95.datei, ["--still"], { heim });
    assert.equal(r.code, 0, r.fehler);
    assert.match(r.aus, /Formwerk 0\.95\.0 ist installiert/);
    assert.deepEqual(r.stub, [], "weder pkexec noch Start");
    assert.equal(readFileSync(p.appimage, "utf8"), appimageAttrappe("0.95.0"));
    assert.equal(statSync(p.appimage).mode & 0o777, 0o755);
    assert.equal(readFileSync(join(p.ziel, "fern/formwerk-cli.mjs"), "utf8"), readFileSync(b95.fern, "utf8"));
    for (const x of ["formwerk", "formwerk-cli", "formwerk-deinstallieren"]) assert.equal(statSync(join(p.bin, x)).mode & 0o777, 0o755, x);
    for (const g of ["16x16", "48x48", "256x256", "512x512"]) {
      assert.ok(existsSync(join(heim, `.local/share/icons/hicolor/${g}/apps/formwerk.png`)), g);
    }
    const desk = readFileSync(p.desktop, "utf8");
    assert.match(desk, new RegExp(`^Exec="${join(p.bin, "formwerk").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}" %F$`, "m"));
    assert.match(desk, /^MimeType=model\/3mf;application\/x-formwerk-plugin;$/m);
    assert.match(desk, /^InitialPreference=0$/m);
    assert.ok(!existsSync(join(heim, ".config/mimeapps.list")) && !existsSync(join(heim, ".local/share/applications/mimeapps.list")), "kein Standard gesetzt");
    assert.match(readFileSync(join(heim, ".local/share/applications/formwerk-deinstallieren.desktop"), "utf8"), /^Exec=".*formwerk-deinstallieren"$/m);
    if (hat("desktop-file-validate")) {
      const v = spawnSync("desktop-file-validate", [p.desktop, join(heim, ".local/share/applications/formwerk-deinstallieren.desktop")], { encoding: "utf8" });
      assert.equal(v.status, 0, v.stdout + v.stderr);
    }
    // model/3mf kommt aus shared-mime-info; eigener Typ nur für Plugin-Pakete: ~/.local/share/mime/packages/formwerk.xml
    const xml = join(p.mime, "packages/formwerk.xml");
    const xmlText = readFileSync(xml, "utf8");
    assert.match(xmlText, /<mime-type type="application\/x-formwerk-plugin">/);
    assert.match(xmlText, /<glob pattern="\*\.fwplugin"\/>/);
    assert.match(xmlText, /<sub-class-of type="application\/zip"\/>/);
    assert.match(xmlText, /<comment>Formwerk-Plugin<\/comment>/);
    assert.equal(xmlText, MIME_XML);
    assert.equal(statSync(xml).mode & 0o777, 0o644);
    assert.deepEqual(readdirSync(join(p.mime, "packages")), ["formwerk.xml"]);
    // die Datenbank daraus (update-mime-database) ordnet *.fwplugin dem Typ zu
    if (hat("update-mime-database")) assert.match(readFileSync(join(p.mime, "globs2"), "utf8"), /^\d+:application\/x-formwerk-plugin:\*\.fwplugin$/m);
    if (hat("update-desktop-database")) {
      const cache = readFileSync(join(heim, ".local/share/applications/mimeinfo.cache"), "utf8");
      assert.match(cache, /^model\/3mf=.*formwerk\.desktop;/m);
      assert.match(cache, /^application\/x-formwerk-plugin=formwerk\.desktop;$/m);
    }
    const m = readFileSync(p.manifest, "utf8");
    assert.match(m, /^art=nutzer$/m);
    assert.match(m, /^version=0\.95\.0$/m);
    const dateien = m.split("\n").filter((z) => z.startsWith("datei=")).map((z) => z.slice(6));
    for (const d of dateien) assert.ok(existsSync(d) && d.startsWith(`${heim}/`), d);
    assert.ok(dateien.includes(p.manifest) && dateien.includes(p.appimage) && dateien.includes(p.desktop) && dateien.includes(xml));
    // Bin- und applications-Ordner gab es schon → nicht als „angelegt“ gemerkt; den MIME-Ordner legt das Setup an
    const angelegt = m.split("\n").filter((z) => z.startsWith("ordner=")).map((z) => z.slice(7));
    assert.ok(!angelegt.includes(p.bin) && !angelegt.includes(join(heim, ".local/share/applications")));
    assert.ok(angelegt.includes(p.ziel) && angelegt.includes(p.mime) && angelegt.includes(join(p.mime, "packages")));
    // Der installierte Setup-Kopf ist genau der Kopf (ohne Nutzlast)
    assert.equal(readFileSync(join(p.ziel, "formwerk-setup.sh")).length, b95.kopfBytes);
    assert.equal(readFileSync(join(heim, ".config/Formwerk/einstellungen.json"), "utf8"), '{"farbwelt":"frost"}');
    assert.deepEqual(readdirSync(r.tmp), [], "temporärer Ordner aufgeräumt");
  });
  await test("Starter: formwerk startet das AppImage mit allen Argumenten; formwerk-cli als Node im AppImage mit dem CLI-Bündel", () => {
    const env = { HOME: heim, PATH: "/usr/bin:/bin" };
    const s = spawnSync(join(p.bin, "formwerk"), ["--eins", "zwei drei"], { env, encoding: "utf8" });
    assert.equal(s.status, 0, s.stderr);
    assert.equal(s.stdout.trim(), "appimage 0.95.0 ELECTRON_RUN_AS_NODE= --eins zwei drei");
    const c = spawnSync(join(p.bin, "formwerk-cli"), ["status"], { env, encoding: "utf8" });
    if (spawnSync("unshare", ["-Ur", "true"]).status === 0) {
      assert.equal(c.status, 0, c.stderr);
      assert.equal(c.stdout.trim(), `appimage 0.95.0 ELECTRON_RUN_AS_NODE=1 ${join(p.ziel, "fern/formwerk-cli.mjs")} status`);
    } else assert.match(c.stdout + c.stderr, /cli 0\.95\.0 status|Node im PATH/); // ohne Namensräume: System-Node
    // ohne Nutzlast (installierter Kopf) geht nur --deinstallieren
    const k = spawnSync("sh", [join(p.ziel, "formwerk-setup.sh"), "--still"], { env: { ...env, FORMWERK_SETUP_TEST: "1" }, encoding: "utf8" });
    assert.equal(k.status, 1);
    assert.match(k.stderr, /keine Nutzlast/);
  });
  await test("Upgrade 0.95.0 → 0.95.1: erkennt die alte Version, ersetzt, entfernt Weggefallenes, behält Einstellungen und angelegte Ordner", () => {
    const alt = readFileSync(p.manifest, "utf8");
    const r = ausfuehren(b951.datei, ["--still"], { heim });
    assert.equal(r.code, 0, r.fehler);
    assert.equal(readFileSync(p.appimage, "utf8"), appimageAttrappe("0.95.1"));
    const m = readFileSync(p.manifest, "utf8");
    assert.match(m, /^version=0\.95\.1$/m);
    assert.ok(!existsSync(join(p.ziel, "lizenzen/solidcraft/NOTICE")), "in 0.95.1 entfallene Datei ist weg");
    assert.ok(!m.includes("lizenzen/solidcraft/NOTICE"));
    const ordnerAlt = alt.split("\n").filter((z) => z.startsWith("ordner=")).sort();
    const ordnerNeu = m.split("\n").filter((z) => z.startsWith("ordner=")).sort();
    assert.deepEqual([...new Set(ordnerNeu)], ordnerAlt, "angelegte Ordner bleiben „ihre“");
    assert.equal(readFileSync(join(heim, ".config/Formwerk/einstellungen.json"), "utf8"), '{"farbwelt":"frost"}');
    assert.deepEqual(baum(heim).filter((x) => x.includes(".neu-")), [], "keine halben Dateien");
  });
  await test("Downgrade: still nur mit --erzwingen; dieselbe Version noch einmal (Reparieren) geht", () => {
    const r = ausfuehren(b95.datei, ["--still"], { heim });
    assert.equal(r.code, 1);
    assert.match(r.fehler, /neuer als 0\.95\.0 – mit --erzwingen/);
    assert.match(readFileSync(p.manifest, "utf8"), /^version=0\.95\.1$/m);
    const g = ausfuehren(b95.datei, ["--still", "--erzwingen"], { heim });
    assert.equal(g.code, 0, g.fehler);
    assert.match(readFileSync(p.manifest, "utf8"), /^version=0\.95\.0$/m);
    assert.ok(existsSync(join(p.ziel, "lizenzen/solidcraft/NOTICE")));
    const w = ausfuehren(b95.datei, ["--still"], { heim });
    assert.equal(w.code, 0, w.fehler);
  });
  await test("Deinstallieren (formwerk-deinstallieren --still): alles weg außer Einstellungen und Fremdem; auch die selbst angelegten Ordner", () => {
    const env = { HOME: heim, PATH: "/usr/bin:/bin", TMPDIR: ordner("tmp"), FORMWERK_SETUP_TEST: "1", FORMWERK_SETUP_PACMAN_DB: ordner("pacdb") };
    const r = spawnSync(join(p.bin, "formwerk-deinstallieren"), ["--still"], { env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Formwerk ist entfernt/);
    const jetzt = baum(heim);
    // Nur noch, was vorher da war (Einstellungen, anderes.desktop, anderes) – plus höchstens die von
    // update-desktop-database erneuerten Caches neben dem fremden Eintrag (mimeinfo.cache, ab 0.29 auch intent.cache)
    const caches = ["mimeinfo.cache", "intent.cache"].map((c) => `.local/share/applications/${c}`);
    assert.deepEqual(jetzt.filter((x) => !vorher.includes(x) && !caches.includes(x)), []);
    assert.deepEqual(vorher.filter((x) => !jetzt.includes(x)), []);
    assert.ok(!existsSync(p.ziel) && !existsSync(p.mime) && !existsSync(join(heim, ".local/share/icons")) && !existsSync(join(heim, ".local/opt")));
    for (const c of caches) if (existsSync(join(heim, c))) assert.ok(!readFileSync(join(heim, c), "utf8").includes("formwerk"), `${c} nennt Formwerk nicht mehr`);
    // Noch einmal: nichts installiert → Fehler, nichts kaputt
    const z = ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim });
    assert.equal(z.code, 1);
    assert.match(z.fehler, /nicht installiert/);
  });
  await test("Frisches HOME: installieren und deinstallieren hinterlässt genau die Einstellungen", () => {
    const h = ordner("heim-frisch");
    einstellungen(h);
    assert.equal(ausfuehren(b95.datei, ["--still", "--starten"], { heim: h }).code, 0);
    const r = ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: h });
    assert.equal(r.code, 0, r.fehler);
    assert.deepEqual(baum(h), [".config", ".config/Formwerk", ".config/Formwerk/einstellungen.json"]);
  });
  const FREMD = '<?xml version="1.0" encoding="UTF-8"?>\n<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">\n  <mime-type type="application/x-fremd">\n    <comment>Fremd</comment>\n    <glob pattern="*.fremd"/>\n  </mime-type>\n</mime-info>\n';
  await test("Dateityp neben fremden MIME-Typen: Deinstallieren lässt die fremde XML samt (aufgefrischter) Datenbank – vorher da oder später dazugekommen; Unbekanntes bleibt auch", () => {
    const umd = hat("update-mime-database");
    const globs = (h: string) => readFileSync(join(pfade(h).mime, "globs2"), "utf8");
    const fremdBleibt = (h: string) => {
      const m = pfade(h).mime;
      assert.equal(readFileSync(join(m, "packages/fremd.xml"), "utf8"), FREMD, "fremde XML bleibt");
      assert.ok(!existsSync(join(m, "packages/formwerk.xml")));
      if (!umd) return;
      assert.match(globs(h), /^\d+:application\/x-fremd:\*\.fremd$/m, "Datenbank bleibt");
      assert.ok(!globs(h).includes("fwplugin"), "… und ist aufgefrischt");
      assert.ok(existsSync(join(m, "mime.cache")) && existsSync(join(m, "application/x-fremd.xml")) && !existsSync(join(m, "application/x-formwerk-plugin.xml")));
    };
    // a) fremde XML samt Datenbank schon vor dem Setup: den MIME-Ordner legt das Setup nicht an, danach alles wie vorher
    const a = ordner("heim-mime-vorher");
    mkdirSync(join(pfade(a).mime, "packages"), { recursive: true });
    writeFileSync(join(pfade(a).mime, "packages/fremd.xml"), FREMD);
    if (umd) assert.equal(spawnSync("update-mime-database", [pfade(a).mime]).status, 0);
    const vorherA = baum(a);
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: a }).code, 0);
    assert.ok(!readFileSync(pfade(a).manifest, "utf8").includes(`ordner=${pfade(a).mime}`), "MIME-Ordner gab es schon");
    if (umd) assert.match(globs(a), /^\d+:application\/x-formwerk-plugin:\*\.fwplugin$/m);
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: a }).code, 0);
    fremdBleibt(a);
    assert.deepEqual(baum(a), vorherA);
    // b) MIME-Ordner vom Setup angelegt, danach legt ein anderes Programm seine XML dazu: bleibt, Rest des Setups weg
    const b = ordner("heim-mime-danach");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: b }).code, 0);
    assert.ok(readFileSync(pfade(b).manifest, "utf8").split("\n").includes(`ordner=${pfade(b).mime}`), "MIME-Ordner vom Setup angelegt");
    writeFileSync(join(pfade(b).mime, "packages/fremd.xml"), FREMD);
    if (umd) assert.equal(spawnSync("update-mime-database", [pfade(b).mime]).status, 0);
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: b }).code, 0);
    fremdBleibt(b);
    assert.deepEqual(baum(b).filter((x) => !x.startsWith(".local/share/mime")), [".local", ".local/share"]);
    // c) Unbekanntes im vom Setup angelegten MIME-Ordner: bleibt, und mit ihm die (aufgefrischte) Datenbank
    const c = ordner("heim-mime-notiz");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: c }).code, 0);
    writeFileSync(join(pfade(c).mime, "notiz.txt"), "bleibt");
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: c }).code, 0);
    assert.equal(readFileSync(join(pfade(c).mime, "notiz.txt"), "utf8"), "bleibt");
    assert.ok(!existsSync(join(pfade(c).mime, "packages")), "leeres packages/ des Setups weg");
    if (umd) assert.ok(!globs(c).includes("fwplugin"));
    // d) update-mime-database beim Deinstallieren weg (Attrappe tut nichts): die alte Datenbank ist trotzdem nur Erzeugtes
    if (umd) {
      const d = ordner("heim-mime-ohne");
      assert.equal(ausfuehren(b95.datei, ["--still"], { heim: d }).code, 0);
      assert.ok(existsSync(join(pfade(d).mime, "application/x-formwerk-plugin.xml")));
      const ohne = ordner("ohne-umd");
      writeFileSync(join(ohne, "update-mime-database"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: d, pfadVorn: ohne }).code, 0);
      assert.deepEqual(baum(d), []);
    }
  });
  await test("MIME-Ordner als Symlink nach draußen (vor oder nach der Installation): das Setup legt dort nichts ab, liest nichts neu ein, löscht nichts", () => {
    // Datenbank draußen mit Marker in globs2 – ein neues Einlesen würde ihn überschreiben
    const draussen = () => {
      const e = join(ordner("mime-draussen"), "mime");
      mkdirSync(join(e, "packages"), { recursive: true });
      writeFileSync(join(e, "packages/fremd.xml"), FREMD);
      if (hat("update-mime-database")) assert.equal(spawnSync("update-mime-database", [e]).status, 0);
      writeFileSync(join(e, "globs2"), `${existsSync(join(e, "globs2")) ? readFileSync(join(e, "globs2"), "utf8") : ""}# Marker\n`);
      return e;
    };
    const stand = (d: string) => baum(d).map((x) => (lstatSync(join(d, x)).isFile() ? `${x}=${readFileSync(join(d, x), "utf8")}` : x));
    // a) schon vor der Installation: kein Dateityp, Installation trotzdem fertig
    const a = ordner("heim-mime-link");
    const ea = draussen();
    const vorherA = stand(ea);
    mkdirSync(join(a, ".local/share"), { recursive: true });
    symlinkSync(ea, pfade(a).mime);
    const r = ausfuehren(b95.datei, ["--still"], { heim: a });
    assert.equal(r.code, 0, r.fehler);
    assert.ok(existsSync(pfade(a).desktop));
    assert.ok(!readFileSync(pfade(a).manifest, "utf8").includes(pfade(a).mime), "nichts unter dem Symlink gemerkt");
    assert.deepEqual(stand(ea), vorherA, "Datenbank draußen unberührt (Installieren)");
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: a }).code, 0);
    assert.deepEqual(stand(ea), vorherA, "Datenbank draußen unberührt (Deinstallieren)");
    assert.deepEqual(baum(a), [".local", ".local/share", ".local/share/mime"]);
    // b) nach der Installation ersetzt: das Manifest nennt Ordner und XML unter dem Symlink
    const b = ordner("heim-mime-link2");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: b }).code, 0);
    rmSync(pfade(b).mime, { recursive: true });
    const eb = draussen();
    const vorherB = stand(eb);
    symlinkSync(eb, pfade(b).mime);
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: b }).code, 0);
    assert.deepEqual(stand(eb), vorherB, "Datenbank draußen unberührt");
    assert.deepEqual(baum(b), [".local", ".local/share", ".local/share/mime"]);
  });
  await test("Sonderzeichen im HOME (Leerzeichen, & | % ' $): Desktop-Eintrag gültig, Starter läuft, Deinstallieren sauber", () => {
    const h = join(ordner("sonder"), "Lou is & | 100% 'x' $y");
    mkdirSync(h);
    const r = ausfuehren(b95.datei, ["--still"], { heim: h });
    assert.equal(r.code, 0, r.fehler);
    const desk = readFileSync(pfade(h).desktop, "utf8");
    assert.ok(desk.includes("100%%") && desk.includes("\\\\$y"), desk);
    if (hat("desktop-file-validate")) assert.equal(spawnSync("desktop-file-validate", [pfade(h).desktop]).status, 0);
    const s = spawnSync(join(pfade(h).bin, "formwerk"), ["a"], { env: { HOME: h, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
    assert.equal(s.stdout.trim(), "appimage 0.95.0 ELECTRON_RUN_AS_NODE= a", s.stderr);
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: h }).code, 0);
    assert.deepEqual(baum(h), []);
  });
  await test("Versionen mit führender Null in installation.txt gelten als unlesbar (kein Absturz im Vergleich)", () => {
    const h = ordner("heim-null");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: h }).code, 0);
    const m = pfade(h).manifest;
    writeFileSync(m, readFileSync(m, "utf8").replace("version=0.95.0", "version=0.08"));
    const r = ausfuehren(b95.datei, ["--still"], { heim: h });
    assert.equal(r.code, 0, r.fehler);
    assert.ok(!/arithmetic|Syntax|value too great/i.test(r.fehler), r.fehler);
    assert.match(readFileSync(m, "utf8"), /^version=0\.95\.0$/m);
  });
  await test("--starten startet nach stiller Installation den Starter; --entpacken legt die geprüfte Nutzlast ab", () => {
    const r = ausfuehren(b95.datei, ["--still", "--starten"]);
    assert.equal(r.code, 0, r.fehler);
    assert.deepEqual(r.stub, [`start ${join(pfade(r.heim).bin, "formwerk")}`]);
    const ziel = join(ordner("entpackt"), "x");
    const e = ausfuehren(b95.datei, ["--entpacken", ziel]);
    assert.equal(e.code, 0, e.fehler);
    assert.equal(readFileSync(join(ziel, "nutzlast/VERSION"), "utf8"), "0.95.0\n");
    assert.equal(ausfuehren(b95.datei, ["--entpacken", ziel]).code, 1, "nicht in einen vollen Ordner");
  });

  // ── Systemweit (nur Attrappe) ────────────────────────────────────────────────────────────────────────────────
  const PAKET_HEX = sha(`pacman-paket 0.95.0 ${"p".repeat(5000)}`);
  await test("Systemweit still: pkexec /bin/sh -c ROOT_SKRIPT – root kopiert in einen eigenen 0700-Ordner, prüft dort, pacman -U bekommt die Kopie; „Für mich“ wird danach entfernt", async () => {
    const h = ordner("heim-sys");
    einstellungen(h);
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: h }).code, 0);
    const r = ausfuehren(b95.datei, ["--still", "--art", "system"], { heim: h });
    assert.equal(r.code, 0, r.fehler);
    assert.equal(r.stub.length, 2, r.stub.join("\n"));
    const pk = r.stub[0].split("\x1f");
    // dasselbe Root-Skript wie im Updater
    const { createRequire } = await import("node:module");
    const u = createRequire(import.meta.url)("../electron/updater.cjs");
    assert.deepEqual(pk.slice(0, 5), ["pkexec", "/bin/sh", "-c", u.ROOT_SKRIPT, "formwerk-setup"]);
    assert.match(pk[5], /\/nutzlast\/formwerk-0\.95\.0-x86_64\.pacman$/);
    assert.equal(pk[6], PAKET_HEX, "Soll-Prüfsumme aus dem Kopf");
    assert.equal(pk[7], join(ATTRAPPEN, "pacman"));
    const pm = r.stub[1].split("\x1f");
    assert.deepEqual(pm.slice(0, 3), ["pacman", "-U", "--noconfirm"]);
    assert.ok(!pm[3].includes("/nutzlast/") && pm[3].endsWith("/formwerk.pacman"), "pacman bekommt die root-Kopie, nicht die Datei im Nutzerordner");
    assert.equal(pm[4], `sha:${PAKET_HEX}`);
    assert.equal(pm[5], "rechte:700");
    assert.ok(!existsSync(dirname(pm[3])), "root-Ordner aufgeräumt");
    assert.ok(!existsSync(pfade(h).ziel), "Für-mich-Installation entfernt");
    assert.deepEqual(baum(h), [".config", ".config/Formwerk", ".config/Formwerk/einstellungen.json"]);
  });
  await test("Systemweit: Paket während der Passwortabfrage getauscht (TOCTOU) → root-Prüfung schlägt an, pacman nie gerufen, „Für mich“ bleibt", () => {
    const h = ordner("heim-tausch");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: h }).code, 0);
    const r = ausfuehren(b95.datei, ["--still", "--art", "system"], { heim: h, env: { STUB_TAUSCH: "1" } });
    assert.equal(r.code, 1);
    assert.match(r.fehler, /andere Prüfsumme als geprüft – nichts installiert/);
    assert.deepEqual(r.stub.filter((z) => z.startsWith("pacman")), [], "pacman nie gerufen");
    assert.ok(existsSync(pfade(h).appimage));
    // pacman-Fehler kommt durch, root-Ordner trotzdem weg
    const f = ausfuehren(b95.datei, ["--still", "--art", "system"], { heim: h, env: { PACMAN_RC: "1" } });
    assert.equal(f.code, 1);
    assert.match(f.fehler, /pacman meldet einen Fehler \(Code 1\)/);
    const pm = f.stub.filter((z) => z.startsWith("pacman")).at(-1)!.split("\x1f");
    assert.ok(!existsSync(dirname(pm[3])));
  });
  await test("Systemweit: Passwortabfrage abgebrochen (126) → Fehler, nichts entfernt; im Test ohne Attrappe gibt es kein pkexec", () => {
    const h = ordner("heim-sys2");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: h }).code, 0);
    const r = ausfuehren(b95.datei, ["--still", "--art", "system"], { heim: h, env: { STUB_RC: "126" } });
    assert.equal(r.code, 1);
    assert.match(r.fehler, /Passwortabfrage wurde abgebrochen/);
    assert.ok(existsSync(pfade(h).appimage), "Für-mich-Installation bleibt");
    const o = ausfuehren(b95.datei, ["--still", "--art", "system"], { heim: h, env: { FORMWERK_SETUP_PKEXEC: "" } });
    assert.equal(o.code, 1);
    assert.match(o.fehler, /Systemweit geht nur mit pacman und Polkit/);
    assert.equal(o.stub.length, r.stub.length, "kein weiterer pkexec-Aufruf"); // Protokoll gehört zu diesem HOME
  });
  await test("Systemweit erkannt (pacman-Datenbank, ohne pacman-Aufruf); still ohne --art bleibt „Für mich“; Deinstallieren systemweit per Attrappe", () => {
    const db = ordner("pacdb-voll");
    mkdirSync(join(db, "formwerk-0.95.0-1"));
    mkdirSync(join(db, "formwerk-cli-test-2.0-1")); // anderer Name zählt nicht
    const h = ordner("heim-sys3");
    const r = ausfuehren(b95.datei, ["--still"], { heim: h, env: { FORMWERK_SETUP_PACMAN_DB: db } });
    assert.equal(r.code, 0, r.fehler);
    assert.deepEqual(r.stub, [], "still ohne --art: nie pkexec");
    assert.match(r.aus, /systemweite Installation \(0\.95\.0\) bleibt/);
    const d = ausfuehren(b95.datei, ["--deinstallieren", "--still", "--art", "system"], { heim: h, env: { FORMWERK_SETUP_PACMAN_DB: db } });
    assert.equal(d.code, 0, d.fehler);
    assert.deepEqual(d.stub.map((z) => z.split("\x1f")), [["pkexec", join(ATTRAPPEN, "pacman"), "-R", "--noconfirm", "formwerk"], ["pacman", "-R", "--noconfirm", "formwerk"]]);
    assert.ok(existsSync(pfade(h).appimage), "„Für mich“ bleibt, wenn nur systemweit entfernt wird");
  });

  // ── Dialoge ──────────────────────────────────────────────────────────────────────────────────────────────────
  const gui = (name: "kdialog" | "zenity", antworten: string[], args: string[] = [], o: { heim?: string; env?: Record<string, string> } = {}) => {
    const d = dialogAttrappe(name, antworten);
    const r = ausfuehren(b95.datei, args, { heim: o.heim, pfadVorn: d.pfad, env: { DISPLAY: ":4711", XDG_CURRENT_DESKTOP: name === "kdialog" ? "KDE" : "GNOME", ...o.env } });
    return { ...r, aufrufe: d.aufrufe() };
  };
  await test("kdialog (KDE): Willkommen → Lizenzhinweise → Installationsart → Fertig mit „Formwerk jetzt starten“", () => {
    const r = gui("kdialog", ["0", "0", "0 nutzer", "0"]);
    assert.equal(r.code, 0, r.fehler);
    const a = r.aufrufe;
    assert.equal(a.length, 4);
    assert.ok(a.every((x) => x[0] === "kdialog" && x[1] === "--title"));
    assert.ok(a[0].includes("--yesno") && a[0].some((x) => /Willkommen! Dieses Setup installiert Formwerk 0\.95\.0/.test(x)));
    assert.ok(a[1].includes("--textbox") && a[1].some((x) => x.endsWith("lizenzen/HINWEISE.txt")));
    assert.ok(a[2].includes("--radiolist"));
    const i = a[2].indexOf("nutzer");
    assert.deepEqual(a[2].slice(i, i + 6), ["nutzer", "Für mich (empfohlen) – ohne Passwort, nach ~/.local/opt/Formwerk", "on", "system", "Systemweit – pacman-Paket nach /opt/Formwerk, fragt nach dem Passwort", "off"]);
    assert.ok(a[3].includes("Formwerk jetzt starten") && a[3].some((x) => /ist installiert/.test(x)));
    assert.deepEqual(r.stub, [`start ${join(pfade(r.heim).bin, "formwerk")}`]);
    assert.ok(existsSync(pfade(r.heim).appimage));
  });
  await test("kdialog: Abbrechen am Anfang → 2, nichts installiert; „Schließen“ am Ende startet nichts; Upgrade nennt die alte Version", () => {
    const a = gui("kdialog", ["1"]);
    assert.equal(a.code, 2);
    assert.deepEqual(baum(a.heim), []);
    const h = ordner("heim-gui");
    const b = gui("kdialog", ["0", "0", "0 nutzer", "1"], [], { heim: h });
    assert.equal(b.code, 0);
    assert.deepEqual(b.stub, []);
    const c = gui("kdialog", ["0", "0", "0 nutzer", "1"], [], { heim: h });
    assert.equal(c.code, 0);
    assert.ok(c.aufrufe[0].some((x) => /Schon installiert „Für mich“: Formwerk 0\.95\.0/.test(x) && /Einstellungen und Projekte bleiben/.test(x)));
    // Auswahl abgebrochen → 2, die bestehende Installation bleibt
    const d = gui("kdialog", ["0", "0", "1"], [], { heim: h });
    assert.equal(d.code, 2);
    assert.ok(existsSync(pfade(h).appimage));
  });
  await test("kdialog systemweit: erst nach ausdrücklicher Bestätigung pkexec (Text nennt den Befehl); Nein → 2, kein pkexec", () => {
    const nein = gui("kdialog", ["0", "0", "0 system", "1"]);
    assert.equal(nein.code, 2);
    assert.deepEqual(nein.stub, []);
    const frage = nein.aufrufe[3];
    assert.ok(frage.includes("Systemweit installieren") && frage.some((x) => x.includes("pkexec pacman -U --noconfirm formwerk-0.95.0-x86_64.pacman") && x.includes("Polkit")));
    const ja = gui("kdialog", ["0", "0", "0 system", "0", "1"]);
    assert.equal(ja.code, 0, ja.fehler);
    assert.equal(ja.stub.length, 2);
    assert.ok(ja.stub[0].startsWith("pkexec\x1f/bin/sh\x1f-c\x1f"));
    assert.ok(ja.stub[1].startsWith("pacman\x1f-U\x1f--noconfirm\x1f"));
    assert.ok(ja.aufrufe[4].some((x) => /systemweit installiert/.test(x)));
  });
  await test("zenity (sonst): Frage → Lizenztext (Weiter/Abbrechen) → Liste mit verborgener Kennung → Fertig; Deinstallieren mit Rückfrage", () => {
    const r = gui("zenity", ["0", "0", "0 nutzer", "1"]);
    assert.equal(r.code, 0, r.fehler);
    const a = r.aufrufe;
    assert.equal(a.length, 4);
    assert.ok(a[0].includes("--question"));
    assert.ok(a[1].includes("--text-info") && a[1].some((x) => x.startsWith("--filename=") && x.endsWith("HINWEISE.txt")));
    assert.ok(a[2].includes("--radiolist") && a[2].includes("--hide-column=2") && a[2].includes("--print-column=2"));
    const i = a[2].indexOf("TRUE");
    assert.deepEqual(a[2].slice(i, i + 6), ["TRUE", "nutzer", "Für mich (empfohlen) – ohne Passwort, nach ~/.local/opt/Formwerk", "FALSE", "system", "Systemweit – pacman-Paket nach /opt/Formwerk, fragt nach dem Passwort"]);
    // Deinstallieren: Nein → bleibt; Ja → weg, Abschlussmeldung
    const nein = gui("zenity", ["1"], ["--deinstallieren"], { heim: r.heim });
    assert.equal(nein.code, 2);
    assert.ok(existsSync(pfade(r.heim).appimage));
    const ja = gui("zenity", ["0", "0"], ["--deinstallieren"], { heim: r.heim });
    assert.equal(ja.code, 0, ja.fehler);
    assert.ok(ja.aufrufe[0].some((x) => /Einstellungen .* und alle Projekte/.test(x)));
    assert.ok(ja.aufrufe[1].includes("--info"));
    assert.deepEqual(baum(r.heim), []);
  });
  await test("Terminal: Fragen über stdin (j/Enter/n); Ende der Eingabe = Abbrechen; ohne Display Terminal statt Dialog", () => {
    const r = ausfuehren(b95.datei, [], { stdin: "j\nj\n\nn\n" });
    assert.equal(r.code, 0, r.fehler);
    assert.match(r.aus, /Willkommen!/);
    assert.match(r.aus, /Lizenzhinweise/);
    assert.match(r.fehler, /\* 1\) Für mich/); // Menü auf stderr
    assert.ok(existsSync(pfade(r.heim).appimage));
    assert.deepEqual(r.stub, []);
    const sys = ausfuehren(b95.datei, [], { stdin: "j\nj\n2\nj\nn\n" });
    assert.equal(sys.code, 0, sys.fehler);
    assert.equal(sys.stub.filter((z) => z.startsWith("pkexec")).length, 1, "Nummer 2 = systemweit, bestätigt");
    const eof = ausfuehren(b95.datei, [], { stdin: "" });
    assert.equal(eof.code, 2);
    assert.deepEqual(baum(eof.heim), []);
    const unsinn = ausfuehren(b95.datei, ["--oberflaeche", "terminal"], { stdin: "vielleicht\nj\nj\n9\na\n" });
    assert.equal(unsinn.code, 2, "a = abbrechen");
    assert.deepEqual(baum(unsinn.heim), []);
  });

  // ── Nutzlast-Liste, Abbruch mittendrin, XDG_DATA_HOME, Testhaken ──────────────────────────────
  // .run aus einem selbst gebauten tar (mit passendem Hash – geprüft wird dann die Liste)
  const runAusTar = (tarDatei: string) => {
    const tar = readFileSync(tarDatei);
    const kopf = kopfBauen(readFileSync(join(HIER, "setup", "formwerk-setup.sh"), "utf8"), { version: "0.95.0", sha256: sha(tar), bytes: tar.length, testhaken: true });
    const d = join(ordner("boese"), "Formwerk-Setup-0.95.0.run");
    writeFileSync(d, Buffer.concat([Buffer.from(kopf), tar]));
    return d;
  };
  await test("Nutzlast mit Symlink, Hardlink, FIFO, absolutem Pfad oder .. → abgelehnt (3), vor dem Entpacken; nichts landet außerhalb", () => {
    const faelle: [string, (w: string, aussen: string) => string[]][] = [
      ["Symlink", (w, aussen) => (symlinkSync(aussen, join(w, "nutzlast", "link")), ["-C", w, "nutzlast"])],
      ["Hardlink", (w) => (spawnSync("ln", [join(w, "nutzlast", "VERSION"), join(w, "nutzlast", "hart")]), ["-C", w, "nutzlast"])],
      ["FIFO", (w) => (spawnSync("mkfifo", [join(w, "nutzlast", "rohr")]), ["-C", w, "nutzlast"])],
      ["absolut", (w, aussen) => (writeFileSync(aussen, "x"), ["-P", "-C", w, "nutzlast", aussen])],
      ["..", (w) => (writeFileSync(join(w, "daneben.txt"), "x"), ["-P", "-C", w, "nutzlast", "nutzlast/../daneben.txt"])],
    ];
    for (const [name, machen] of faelle) {
      const w = ordner("tar");
      mkdirSync(join(w, "nutzlast"));
      for (const x of ["Formwerk-0.95.0.AppImage", "formwerk-0.95.0-x86_64.pacman", "VERSION"]) writeFileSync(join(w, "nutzlast", x), x);
      const aussen = join(ordner("aussen"), "ziel.txt");
      const args = machen(w, aussen);
      const tar = join(w, "n.tar");
      const t = spawnSync("tar", ["-c", "-f", tar, ...args], { encoding: "utf8" });
      assert.equal(t.status, 0, `${name}: ${t.stderr}`);
      const run = runAusTar(tar);
      const r = ausfuehren(run, ["--still"]);
      assert.equal(r.code, 3, `${name}: ${r.fehler}`);
      assert.match(r.fehler, /beschädigt/);
      assert.deepEqual(baum(r.heim), [], name);
      assert.deepEqual(readdirSync(r.tmp), [], `${name}: nichts entpackt liegen geblieben`);
      if (name === "Symlink") assert.ok(!existsSync(aussen), "durch den Symlink nichts geschrieben");
    }
    // Gegenprobe: dieselbe Bauart ohne Unzulässiges geht durch die Prüfung
    const w = ordner("tar-gut");
    mkdirSync(join(w, "nutzlast"));
    for (const x of ["Formwerk-0.95.0.AppImage", "formwerk-0.95.0-x86_64.pacman", "VERSION"]) writeFileSync(join(w, "nutzlast", x), x);
    spawnSync("tar", ["-c", "-f", join(w, "n.tar"), "-C", w, "nutzlast"]);
    assert.equal(ausfuehren(runAusTar(join(w, "n.tar")), ["--pruefen"]).code, 0);
  });
  await test("Abbruch mitten in der Installation (Startmenü-Ordner schreibgeschützt): installation.txt kennt alles Abgelegte, Deinstallieren räumt es weg", () => {
    const h = ordner("heim-abbruch");
    const apps = join(h, ".local/share/applications");
    mkdirSync(apps, { recursive: true });
    chmodSync(apps, 0o555);
    try {
      const r = ausfuehren(b95.datei, ["--still"], { heim: h });
      assert.equal(r.code, 1, r.aus);
      const m = readFileSync(pfade(h).manifest, "utf8");
      assert.match(m, /^unvollstaendig=ja$/m);
      for (const f of [pfade(h).appimage, join(h, ".local/bin/formwerk")]) {
        assert.ok(existsSync(f), f);
        assert.ok(m.includes(`datei=${f}\n`), `${f} steht im Manifest`);
      }
      const d = ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: h });
      assert.equal(d.code, 0, d.fehler);
      assert.deepEqual(baum(h), [".local", ".local/share", ".local/share/applications"], "nur was vorher da war");
    } finally {
      chmodSync(apps, 0o755);
    }
  });
  await test("XDG_DATA_HOME außerhalb von HOME wird ignoriert; Manifest mit fremdem ziel= oder Symlink-Umweg löscht nichts", () => {
    const aussen = ordner("xdg-aussen");
    const h = ordner("heim-xdg");
    const r = ausfuehren(b95.datei, ["--still"], { heim: h, env: { XDG_DATA_HOME: aussen } });
    assert.equal(r.code, 0, r.fehler);
    assert.deepEqual(readdirSync(aussen), []);
    assert.ok(existsSync(pfade(h).desktop));
    // innerhalb von HOME gilt es
    const h2 = ordner("heim-xdg2");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: h2, env: { XDG_DATA_HOME: join(h2, "daten") } }).code, 0);
    assert.ok(existsSync(join(h2, "daten/applications/formwerk.desktop")));
    // Symlink-Umweg im Manifest: ~/.local/bin/umweg → fremder Ordner; die Datei dort bleibt
    const fremd = ordner("fremd");
    writeFileSync(join(fremd, "opfer"), "bleibt");
    symlinkSync(fremd, join(h, ".local/bin/umweg"));
    writeFileSync(pfade(h).manifest, readFileSync(pfade(h).manifest, "utf8") + `datei=${join(h, ".local/bin/umweg/opfer")}\n`);
    assert.equal(ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: h }).code, 0);
    assert.equal(readFileSync(join(fremd, "opfer"), "utf8"), "bleibt");
    // fremdes ziel=: Abbruch, nichts entfernt
    const h3 = ordner("heim-ziel");
    assert.equal(ausfuehren(b95.datei, ["--still"], { heim: h3 }).code, 0);
    writeFileSync(pfade(h3).manifest, readFileSync(pfade(h3).manifest, "utf8").replace(/^ziel=.*$/m, "ziel=/irgendwo"));
    const d = ausfuehren(b95.datei, ["--deinstallieren", "--still"], { heim: h3 });
    assert.equal(d.code, 1);
    assert.match(d.fehler, /anderen Programmordner/);
    assert.ok(existsSync(pfade(h3).appimage));
    // Die Setup-Vorlage löscht nie rekursiv außer im eigenen Temp-Ordner
    const vorlage = readFileSync(join(HIER, "setup", "formwerk-setup.sh"), "utf8");
    assert.deepEqual(vorlage.split("\n").filter((z) => /rm -rf/.test(z) && !/TMPD|"\$1"|ROOT|"\$d"|--/.test(z)), []);
  });
  await test("Release-Kopf ohne Testhaken: kein FORMWERK_SETUP_*-Pfad, pkexec/pacman fest", () => {
    const vorlage = readFileSync(join(HIER, "setup", "formwerk-setup.sh"), "utf8");
    const rel = kopfBauen(vorlage, { version: "1.0.0", sha256: "a".repeat(64), bytes: 1, paketSha256: "b".repeat(64) });
    const code = rel.split("\n").filter((z: string) => !z.startsWith("#")).join("\n");
    assert.ok(!/FORMWERK_SETUP_(PKEXEC|PACMAN|PACMAN_DB|TEST)/.test(code), "keine Testhaken im Code");
    assert.match(rel, /^PKEXEC=\/usr\/bin\/pkexec$/m);
    assert.match(rel, /^PACMAN=\/usr\/bin\/pacman$/m);
    assert.match(rel, /^TEST=""$/m);
    assert.equal(spawnSync("sh", ["-n"], { input: rel }).status, 0);
    const test = kopfBauen(vorlage, { version: "1.0.0", sha256: "a".repeat(64), bytes: 1, testhaken: true });
    assert.match(test, /FORMWERK_SETUP_PKEXEC/);
  });

  // ── Release-Kette ────────────────────────────────────────────────────────────────────────────────────────────
  await test("Archiv: Setup-.run kommt mit in den Versionsordner und in SHA256SUMS; installieren.sh nennt es", async () => {
    const archiv = ordner("archiv");
    copyFileSync(b95.datei, join(b95.release, setupName("0.95.0")));
    const a = await archivAnlegen({ version: "0.95.0", release: b95.release, archiv, neu: "Setup-Installer" });
    assert.deepEqual(readdirSync(a.ziel).sort(), ["Formwerk-0.95.0.AppImage", "Formwerk-Setup-0.95.0.run", "NEU.txt", "SHA256SUMS", "formwerk-0.95.0-x86_64.pacman", "installieren.sh"]);
    assert.ok(statSync(join(a.ziel, "Formwerk-Setup-0.95.0.run")).mode & 0o100);
    const c = spawnSync("sha256sum", ["-c", "--quiet", "SHA256SUMS"], { cwd: a.ziel, encoding: "utf8" });
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(readFileSync(join(a.ziel, "installieren.sh"), "utf8"), /Formwerk-Setup-0\.95\.0\.run starten/);
    // Das Setup aus dem Archiv funktioniert noch
    assert.equal(ausfuehren(join(a.ziel, "Formwerk-Setup-0.95.0.run"), ["--pruefen"]).code, 0);
    // Bau ohne AppImage/Paket: klarer Fehler
    await assert.rejects(() => setupBauen({ version: "9.9", release: ordner("leer"), pkg }), /AppImage fehlt/);
    await assert.rejects(() => setupBauen({ version: "9.9; rm", release: ordner("leer"), pkg }), /Ungültige Version/);
    // build:kern nur ohne Symlink
    const w = ordner("wt");
    mkdirSync(join(w, "echt"));
    symlinkSync(join(w, "echt"), join(w, "link"));
    assert.equal(kernBauen(join(w, "link")), false);
    assert.equal(kernBauen(join(w, "echt")), true);
  });

  // ── Optional: echtes AppImage ────────────────────────────────────────────────────────────────────────────────
  if (ECHT) {
    await test("Echt: Setup mit dem gebauten AppImage – installieren, formwerk-cli über das Node im AppImage, deinstallieren", async () => {
      const v = pkg.version;
      const rel = join(FORMWERK, "release");
      const s = await setupBauen({ version: v, release: rel, ausgabe: ordner("echt-run"), arbeit: ordner("bau") });
      const h = ordner("heim-echt");
      einstellungen(h);
      const r = ausfuehren(s.datei, ["--still"], { heim: h });
      assert.equal(r.code, 0, r.fehler);
      const lz = join(pfade(h).ziel, "lizenzen");
      for (const x of ["opencascade/LICENSE_LGPL_21.txt", "opencascade/OCCT_LGPL_EXCEPTION.txt", "opencascade/NOTICE", "DRITTANBIETER.txt", "DRITTANBIETER-RUST-NATIV.txt", "LICENSES.chromium.html.gz", "LICENSE.electron.txt"]) assert.ok(existsSync(join(lz, x)), x);
      assert.ok(statSync(join(lz, "LICENSES.chromium.html.gz")).size < 5 * 1024 * 1024, "Chromium-Lizenzen gepackt");
      assert.match(readFileSync(join(lz, "HINWEISE.txt"), "utf8"), /opencascade\/[\s\S]*DRITTANBIETER\.txt/);
      const tmp = ordner("tmp");
      const c = spawnSync(join(pfade(h).bin, "formwerk-cli"), ["hilfe"], { env: { HOME: h, PATH: "/usr/bin:/bin", TMPDIR: tmp, APPIMAGE_EXTRACT_AND_RUN: "1", NO_CLEANUP: "" }, encoding: "utf8", timeout: 120000 });
      assert.match(c.stdout, /Aufruf: formwerk-cli/, c.stderr.slice(-500));
      // Updater „Für mich“ mit dem echten AppImage als Quelle: --appimage-extract liest Version und CLI-Bündel
      const { createRequire } = await import("node:module");
      const u = createRequire(import.meta.url)("../electron/updater.cjs");
      const quelle = ordner("echt-quelle");
      const vo = join(quelle, `Formwerk ${v}`);
      mkdirSync(vo);
      copyFileSync(join(rel, `Formwerk-${v}.AppImage`), join(vo, `Formwerk-${v}.AppImage`));
      writeFileSync(join(vo, `formwerk-${v}-x86_64.pacman`), "nur für den Scan");
      writeFileSync(join(vo, "SHA256SUMS"), u.summenText([[`Formwerk-${v}.AppImage`, sha(readFileSync(join(vo, `Formwerk-${v}.AppImage`)))]]));
      const e = (await u.quelleScannen(quelle)).eintraege[0];
      writeFileSync(join(pfade(h).ziel, "fern/formwerk-cli.mjs"), "alt");
      const nu = u.nutzerInstallationFinden({ APPIMAGE: pfade(h).appimage });
      const ru = await u.installierenNutzer(e, { nutzer: nu, arbeitsOrdner: ordner("echt-arbeit"), jetzige: "0.9.2", bestaetigen: async () => true });
      assert.equal(ru.cli, true);
      assert.match(readFileSync(join(pfade(h).ziel, "fern/formwerk-cli.mjs"), "utf8"), /formwerk-cli|Fern/);
      const d = ausfuehren(s.datei, ["--deinstallieren", "--still"], { heim: h });
      assert.equal(d.code, 0, d.fehler);
      // Release-Setup (ohne Testhaken) lässt KDE das Startmenü neu einlesen: dessen Cache (~/.cache/ksycoca6_*) ist kein Rest
      assert.deepEqual(baum(h).filter((x) => !x.startsWith(".cache")), [".config", ".config/Formwerk", ".config/Formwerk/einstellungen.json"]);
      const relKopf = readFileSync(s.datei).subarray(0, s.kopfBytes).toString("utf8").split("\n").filter((z) => !z.startsWith("#")).join("\n");
      assert.ok(!/FORMWERK_SETUP_(PKEXEC|PACMAN|TEST)/.test(relKopf), "Release-Setup ohne Testhaken");
      console.log(`  (${s.datei}: ${(s.bytes / 1024 / 1024).toFixed(1)} MB)`);
    });
  }
} finally {
  rmSync(WURZEL, { recursive: true, force: true });
}
console.log(`\nAlle ${n} Installer-Tests bestanden.`);
