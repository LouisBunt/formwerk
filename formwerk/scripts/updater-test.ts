// Auto-Updater (0.96, electron/updater.cjs) und Projektformat-Prüfung (src/daten/projektformat.ts) ohne Electron:
// (1.0: auch Updates einer Installation „Für mich“ – AppImage-Attrappe als Shell-Skript statt echtem AppImage)
// Versionsvergleich, Ordnerscan, SHA256SUMS, Kopieren mit Prüfung, Installieren mit Attrappe statt pkexec (es wird
// nie pkexec/pacman gestartet), IPC-Anmeldung mit nachgebautem ipcMain, Archiv-Skript (scripts/archiv-paket.mjs).
// Alles in Temp-Ordnern. Läuft mit `npm run test:updater`.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatZuNeuText, neuereAppText, versionVergleichen as tsVergleichen } from "../src/daten/projektformat.ts";
import { PROJEKT_VERSION, ProjektFehler, projektPruefen, einstellungenLesen } from "../src/daten/schema.ts";

const require = createRequire(import.meta.url);
const u = require("../electron/updater.cjs");
// Archiv-Skript (ESM ohne Typen): über einen Pfad in einer Variablen, damit tsc es als any nimmt
const ARCHIV_SKRIPT = "./archiv-paket.mjs";
const { archivAnlegen, archivZiel, installierenText } = await import(ARCHIV_SKRIPT);

let n = 0;
const test = async (name: string, f: () => unknown) => (await f(), n++, console.log(`✓ ${name}`));
const wirft = async (f: () => unknown, code: string, text?: RegExp) => {
  await assert.rejects(async () => f(), (e: { code?: string; message: string }) => {
    assert.equal(e.code, code, `Code ${e.code} statt ${code}: ${e.message}`);
    if (text) assert.match(e.message, text);
    return true;
  });
};
const sha = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");
const temps: string[] = [];
const temp = (name: string) => {
  const d = mkdtempSync(join(tmpdir(), `formwerk-updater-${name}-`));
  temps.push(d);
  return d;
};

// Versionsordner wie in einem Update-Ordner anlegen; summen: true = passend, string = Inhalt, false = keine Datei
function version(wurzel: string, ordner: string, o: { paket?: string | null; inhalt?: string; summen?: boolean | string; neu?: string; skript?: string; appimage?: boolean } = {}) {
  const d = join(wurzel, ordner);
  mkdirSync(d, { recursive: true });
  const v = ordner.split(" ")[1];
  const paket = o.paket === undefined ? `formwerk-${v}-x86_64.pacman` : o.paket;
  const inhalt = o.inhalt ?? `Paket ${v} ${"x".repeat(3000)}`;
  if (paket) writeFileSync(join(d, paket), inhalt);
  if (o.appimage) writeFileSync(join(d, `Formwerk-${v}.AppImage`), "appimage");
  if (o.skript !== undefined) writeFileSync(join(d, "installieren.sh"), o.skript);
  if (o.neu !== undefined) writeFileSync(join(d, "NEU.txt"), o.neu);
  if (o.summen === true && paket) writeFileSync(join(d, "SHA256SUMS"), u.summenText([[paket, sha(inhalt)]]));
  else if (typeof o.summen === "string") writeFileSync(join(d, "SHA256SUMS"), o.summen);
  return { ordner: d, paket, inhalt };
}

const SKRIPT_092 = `#!/bin/sh
# Installiert Formwerk 0.9.2 (ersetzt 0.9.0 bzw. 0.9.1). Ungespeichertes in Formwerk vorher sichern!
# Neu: Skizzen-Rest – Trimmen per Ziehen, Ecken an Bögen, Fase mit zwei Schenkeln, Maße mit Pfeilen, Messen (M) für
# Ø/Radius/Länge/Winkel mit „A = als Maß behalten“, Körpermaß zwischen zwei Punkten mit Vorschau, Vorschläge beim Übernehmen.
# Enthält 0.9.1 (Feinschliff an Live-Modus und Rezepten). Projekte aus 0.9.x öffnen unverändert. OpenCascade liegt im Paket.
cd "$(dirname "$0")" || exit 1
pkill -f /opt/Formwerk/formwerk 2>/dev/null
sudo pacman -U --noconfirm formwerk-0.9.2-x86_64.pacman && echo "Fertig"
`;

try {
  // ── Versionen ──────────────────────────────────────────────────────────────────────────────────────────────
  await test("Versionen: 0.9.2 < 0.95 < 0.95.1 < 0.96 < 1.0 < 1.0.1 < 1.2 < 10.0, 0.95 = 0.95.0", () => {
    const reihe = ["0.3.1", "0.8.6", "0.9.2", "0.95", "0.95.1", "0.96", "1.0", "1.0.1", "1.2", "10.0"];
    for (let i = 0; i < reihe.length; i++)
      for (let j = 0; j < reihe.length; j++) {
        const soll = Math.sign(i - j);
        assert.equal(u.versionVergleichen(reihe[i], reihe[j]), soll, `${reihe[i]} vs ${reihe[j]}`);
        assert.equal(tsVergleichen(reihe[i], reihe[j]), soll, `TS: ${reihe[i]} vs ${reihe[j]}`); // beide Seiten zählen gleich
      }
    assert.equal(u.versionVergleichen("0.95", "0.95.0"), 0);
    assert.equal(u.versionVergleichen("1", "1.0.0.0"), 0);
    assert.equal(u.versionVergleichen("v0.96", "0.96"), 0);
    assert.deepEqual(u.versionLesen(" 0.9.2 "), [0, 9, 2]);
  });
  await test("Versionen: Unlesbares wird abgelehnt (führende Null, Buchstaben, zu viele Teile, leer)", () => {
    for (const x of ["", "0.05", "abc", "1.2.3.4.5", "1..2", "1.2-rc", "dev", " ", "01.2", "1.2.x", null, 3])
      assert.equal(u.versionLesen(x), null, String(x));
    assert.throws(() => u.versionVergleichen("dev", "1.0"), TypeError);
    assert.equal(tsVergleichen("dev", "1.0"), null);
  });
  await test("Ordner- und Paketnamen: Version aus „Formwerk X[ Zusatz]“ und formwerk-X-x86_64.pacman", () => {
    assert.deepEqual(u.ordnerVersion("Formwerk 0.9.2"), [0, 9, 2]);
    assert.deepEqual(u.ordnerVersion("Formwerk 0.8.6 Raster-Fix"), [0, 8, 6]);
    assert.deepEqual(u.ordnerVersion("Formwerk 0.96"), [0, 96]);
    for (const x of ["Formwerk-0.9", "formwerk 0.9", "Formwerk", "Formwerk x.y", "Lochlehre", "Formwerk 0.9 " + "z".repeat(90)]) assert.equal(u.ordnerVersion(x), null, x);
    assert.deepEqual(u.paketVersion("formwerk-0.95.0-x86_64.pacman"), [0, 95, 0]);
    assert.equal(u.paketVersion("formwerk-0.95-aarch64.pacman"), null);
    assert.equal(u.paketVersion("Formwerk-0.95.AppImage"), null);
  });

  // ── SHA256SUMS ──────────────────────────────────────────────────────────────────────────────────────────────
  await test("SHA256SUMS: Formate von sha256sum (Text/*Binär/./), Großbuchstaben, CRLF, Kommentare; fehlt → null", () => {
    const a = "a".repeat(64), b = "B".repeat(64);
    const liste = `# Kommentar\r\n${a}  formwerk-0.96-x86_64.pacman\r\n${b} *Formwerk-0.96.AppImage\n${"c".repeat(64)}  ./installieren.sh\nkaputt zeile\n${"d".repeat(63)}  kurz.txt\n`;
    assert.equal(u.pruefsummeAusListe(liste, "formwerk-0.96-x86_64.pacman"), a);
    assert.equal(u.pruefsummeAusListe(liste, "Formwerk-0.96.AppImage"), "b".repeat(64));
    assert.equal(u.pruefsummeAusListe(liste, "installieren.sh"), "c".repeat(64));
    assert.equal(u.pruefsummeAusListe(liste, "kurz.txt"), null); // 63 Zeichen sind keine SHA-256
    assert.equal(u.pruefsummeAusListe(liste, "formwerk-0.96"), null); // nur ganzer Name
    assert.equal(u.pruefsummeAusListe("", "x"), null);
    // dieselbe Datei doppelt mit gleicher Summe ist in Ordnung, mit zwei verschiedenen nicht
    assert.equal(u.pruefsummeAusListe(`${a}  x\n${a.toUpperCase()}  x\n`, "x"), a);
    assert.throws(() => u.pruefsummeAusListe(`${a}  x\n${"e".repeat(64)}  x\n`, "x"), (e: { code: string }) => e.code === "summe_mehrdeutig");
    assert.equal(u.summenText([["x", a]]), `${a}  x\n`);
    assert.equal(u.pruefsummeAusListe(`\uFEFF${a}  x\n`, "x"), a); // BOM am Anfang (Windows-Editoren)
  });

  // ── „Neu: …“ ────────────────────────────────────────────────────────────────────────────────────────────────
  await test("Neu-Text: NEU.txt vor installieren.sh; aus dem Skript ab „Neu:“, sonst der ganze Kopf; gekürzt", () => {
    const t = u.neuTextAus({ skript: SKRIPT_092 });
    assert.match(t, /^Skizzen-Rest – Trimmen per Ziehen/);
    assert.match(t, /Ø\/Radius\/Länge\/Winkel/); // Folgezeile angehängt
    assert.doesNotMatch(t, /pacman|cd "|Installiert Formwerk/);
    assert.equal(u.neuTextAus({ neu: "  Auto-Updater\n und Projektformat  ", skript: SKRIPT_092 }), "Auto-Updater und Projektformat");
    assert.equal(u.neuTextAus({ neu: "   ", skript: "#!/bin/sh\n# Installiert Formwerk 0.8.6 mit Raster-Fix.\n# Nur ein Fix.\ncd x\n" }), "Installiert Formwerk 0.8.6 mit Raster-Fix. Nur ein Fix.");
    assert.equal(u.neuTextAus({}), "");
    assert.equal(u.neuTextAus({ skript: "#!/bin/sh\ncd x\n" }), "");
    const lang = u.neuTextAus({ neu: "Wort ".repeat(1000) });
    assert.ok(lang.length <= u.GRENZEN.neuText && lang.endsWith("…"), String(lang.length));
    assert.equal(u.neuTextAus({ neu: "a\u0000b\u001bc" }), "abc"); // Steuerzeichen raus
  });

  // ── Ordner absuchen ────────────────────────────────────────────────────────────────────────────────────────
  const quelle = temp("quelle");
  version(quelle, "Formwerk 0.9.2", { summen: true, skript: SKRIPT_092, appimage: true });
  version(quelle, "Formwerk 0.95", { paket: "formwerk-0.95.0-x86_64.pacman", summen: true });
  version(quelle, "Formwerk 0.95.1", { paket: null }); // kein Paket → übersprungen
  const v096 = version(quelle, "Formwerk 0.96", { summen: true, neu: "Auto-Updater mit SHA-256\n", skript: SKRIPT_092.replaceAll("0.9.2", "0.96") });
  version(quelle, "Formwerk 0.8.6", { summen: true });
  version(quelle, "Formwerk 0.8.6 Raster-Fix", { summen: true });
  version(quelle, "Formwerk 0.97", { paket: "formwerk-0.97-x86_64.pacman", summen: true }); // wird unten zum Symlink-Opfer
  mkdirSync(join(quelle, "Sonstiges"));
  writeFileSync(join(quelle, "Formwerk 2.0"), "eine Datei, kein Ordner");
  const fremd = temp("fremd");
  version(fremd, "Formwerk 5.0", { summen: true });
  symlinkSync(join(fremd, "Formwerk 5.0"), join(quelle, "Formwerk 5.0")); // Symlink-Ordner zählen nicht
  // 0.97: das Paket ist ein Symlink → kein „normales“ Paket, Ordner übersprungen
  rmSync(join(quelle, "Formwerk 0.97", "formwerk-0.97-x86_64.pacman"));
  symlinkSync(join(fremd, "Formwerk 5.0", "formwerk-5.0-x86_64.pacman"), join(quelle, "Formwerk 0.97", "formwerk-0.97-x86_64.pacman"));

  await test("Ordnerscan: Versionsordner erkannt, neueste zuerst; ohne Paket, Symlinks, Dateien und Fremdes übersprungen", async () => {
    const s = await u.quelleScannen(quelle);
    assert.deepEqual(s.eintraege.map((e: { version: string }) => e.version), ["0.96", "0.95.0", "0.9.2", "0.8.6", "0.8.6"]);
    const e96 = s.eintraege[0];
    assert.equal(e96.ordnerName, "Formwerk 0.96");
    assert.equal(e96.neu, "Auto-Updater mit SHA-256");
    assert.equal(e96.summen, true);
    assert.equal(e96.paket, "formwerk-0.96-x86_64.pacman");
    const e092 = s.eintraege.find((e: { version: string }) => e.version === "0.9.2");
    assert.equal(e092.appimage, "Formwerk-0.9.2.AppImage");
    assert.match(e092.neu, /^Skizzen-Rest/);
    assert.ok(s.hinweise.some((h: string) => h.startsWith("Formwerk 0.95.1: kein")), s.hinweise.join(" | "));
    assert.ok(s.hinweise.some((h: string) => h.startsWith("Formwerk 0.97: kein")), s.hinweise.join(" | "));
    assert.ok(!s.eintraege.some((e: { ordnerName: string }) => e.ordnerName === "Formwerk 5.0"));
  });
  await test("Neueste über der jetzigen Version: 0.9.2 → 0.96, 0.96 → keine; unlesbare jetzige Version („dev“, Suffix) → nichts", async () => {
    const s = await u.quelleScannen(quelle);
    assert.equal(u.neuesteWaehlen(s, "0.9.2").version, "0.96");
    assert.equal(u.neuesteWaehlen(s, "0.95.0").version, "0.96");
    assert.equal(u.neuesteWaehlen(s, "0.96"), null);
    assert.equal(u.neuesteWaehlen(s, "1.0"), null);
    assert.equal(u.neuesteWaehlen(s, "dev"), null);
    assert.equal(u.neuesteWaehlen(s, "0.96.0-beta"), null); // sonst wäre jedes Paket „neuer“ – auch ein altes
  });
  await test("Ordnerscan: ~/ wird aufgelöst; fehlender, relativer, leerer oder Datei-Pfad → klare Fehler", async () => {
    const heim = temp("heim");
    version(join(heim, "Updates"), "Formwerk 1.0", { summen: true });
    assert.equal((await u.quelleScannen("~/Updates", { heim })).eintraege[0].version, "1.0");
    await wirft(() => u.quelleScannen(join(quelle, "gibt-es-nicht")), "ordner_fehlt", /gibt es nicht/);
    await wirft(() => u.quelleScannen("Updates/Formwerk"), "ordner_ungueltig", /absoluten Pfad/);
    await wirft(() => u.quelleScannen(""), "ordner_ungueltig");
    await wirft(() => u.quelleScannen(join(quelle, "Formwerk 2.0")), "ordner_ungueltig", /kein Ordner/);
    await wirft(() => u.quelleScannen("/tmp/a\nb"), "ordner_ungueltig");
    await wirft(() => u.quelleScannen("~nutzer/x"), "ordner_ungueltig");
  });

  // ── Prüfen, Kopieren, Installieren ─────────────────────────────────────────────────────────────────────────
  const eintrag = async (wurzel: string, v: string) => (await u.quelleScannen(wurzel)).eintraege.find((e: { version: string }) => e.version === v);
  type Aufruf = { befehl: string; args: string[]; inhalt: string };
  // Attrappe für pkexec und `pacman -Qip` (nie echt gestartet). info: Paketangaben (Standard: passend zum Dateinamen)
  const attrappe = (code = 0, ausgabe = "ok", o: { info?: string; infoCode?: number; signal?: string } = {}) => {
    const aufrufe: Aufruf[] = [];
    const abfragen: { args: string[]; umgebung?: Record<string, string> }[] = [];
    const ausfuehren = async (befehl: string, args: string[], umgebung?: Record<string, string>) => {
      if (befehl === "/usr/bin/pacman" && args[0] === "-Qip") {
        abfragen.push({ args, umgebung });
        const v = /^formwerk-(\S+)-x86_64\.pacman$/.exec(basename(args[1]))![1];
        return { code: o.infoCode ?? 0, ausgabe: o.info ?? `Name            : formwerk\nVersion         : ${v}-1\nArchitecture    : x86_64\n` };
      }
      aufrufe.push({ befehl, args, inhalt: readFileSync(args[4], "utf8") }); // pkexec /bin/sh -c SKRIPT name <paket> hex pacman
      return { code, ausgabe, signal: o.signal ?? null };
    };
    return { aufrufe, abfragen, ausfuehren };
  };
  // Optionen für installieren: laufende Version 0.9.2, Bestätigung ja
  const opts = (arbeitsOrdner: string, ausfuehren: unknown, extra: Record<string, unknown> = {}) => ({ arbeitsOrdner, ausfuehren, jetzige: "0.9.2", bestaetigen: async () => true, ...extra });

  await test("Installieren: Paket wird kopiert, gegen SHA256SUMS geprüft und per pkexec /bin/sh -c ROOT_SKRIPT (Kopie + Prüfung als root, dann pacman -U) installiert", async () => {
    const arbeit = temp("arbeit");
    const a = attrappe();
    const r = await u.installieren(await eintrag(quelle, "0.96"), opts(arbeit, a.ausfuehren));
    assert.equal(r.version, "0.96");
    assert.equal(r.hex, sha(v096.inhalt));
    assert.equal(a.aufrufe.length, 1);
    const { befehl, args, inhalt } = a.aufrufe[0];
    assert.equal(befehl, "/usr/bin/pkexec");
    assert.deepEqual(args, ["/bin/sh", "-c", u.ROOT_SKRIPT, "formwerk-update", args[4], sha(v096.inhalt), "/usr/bin/pacman"]);
    assert.ok(args[4].startsWith(arbeit + "/paket-") && args[4].endsWith("/formwerk-0.96-x86_64.pacman"), args[4]); // die Kopie, nicht die Datei im Update-Ordner
    assert.equal(inhalt, v096.inhalt);
    assert.deepEqual(readdirSync(arbeit), []); // Kopie danach weg
    assert.equal(a.abfragen.length, 1); // vorher die Paketangaben gelesen – an der Kopie, ohne root, mit LC_ALL=C
    assert.equal(a.abfragen[0].args[1], args[4]);
    assert.equal(a.abfragen[0].umgebung?.LC_ALL, "C");
  });
  await test("Installieren: ohne SHA256SUMS, ohne Eintrag, mit falscher oder mehrdeutiger Summe → Abbruch, pkexec nie gerufen", async () => {
    const q = temp("fehler");
    version(q, "Formwerk 1.0", { summen: false });
    version(q, "Formwerk 1.1", { summen: `${"a".repeat(64)}  Formwerk-1.1.AppImage\n` });
    version(q, "Formwerk 1.2", { summen: `${"0".repeat(64)}  formwerk-1.2-x86_64.pacman\n` });
    version(q, "Formwerk 1.3", { summen: `${"0".repeat(64)}  formwerk-1.3-x86_64.pacman\n${"1".repeat(64)}  formwerk-1.3-x86_64.pacman\n` });
    const arbeit = temp("arbeit2");
    const a = attrappe();
    const o = opts(arbeit, a.ausfuehren);
    await wirft(async () => u.installieren(await eintrag(q, "1.0"), o), "keine_summen", /fehlt SHA256SUMS/);
    await wirft(async () => u.installieren(await eintrag(q, "1.1"), o), "summe_fehlt", /nennt formwerk-1\.1-x86_64\.pacman nicht/);
    await wirft(async () => u.installieren(await eintrag(q, "1.2"), o), "summe_falsch", /stimmt nicht mit SHA256SUMS überein.*nichts installiert/);
    await wirft(async () => u.installieren(await eintrag(q, "1.3"), o), "summe_mehrdeutig");
    assert.equal(a.aufrufe.length, 0);
    assert.deepEqual(readdirSync(arbeit), []);
  });
  await test("Installieren: Paket nach dem Scan durch Symlink ersetzt bzw. verändert → Abbruch", async () => {
    const q = temp("tausch");
    const v = version(q, "Formwerk 2.1", { summen: true });
    const e = await eintrag(q, "2.1");
    const a = attrappe();
    // verändert (gleiche Größe, anderer Inhalt): Prüfsumme fällt durch
    writeFileSync(join(v.ordner, v.paket!), v.inhalt.replace("Paket", "Pakeu"));
    await wirft(() => u.installieren(e, opts(temp("a3"), a.ausfuehren)), "summe_falsch");
    // gegen einen Symlink getauscht: O_NOFOLLOW
    rmSync(join(v.ordner, v.paket!));
    writeFileSync(join(q, "echt.pacman"), v.inhalt);
    symlinkSync(join(q, "echt.pacman"), join(v.ordner, v.paket!));
    await wirft(() => u.installieren(e, opts(temp("a4"), a.ausfuehren)), "paket_fehlt");
    assert.equal(a.aufrufe.length, 0);
  });
  await test("Installieren: 126 (Passwortabfrage abgebrochen) und 127 (kein Polkit-Agent) getrennt, pacman-Fehler, pkexec fehlt; Kopie weg", async () => {
    const e = await eintrag(quelle, "0.96");
    const a126 = temp("pk126");
    await wirft(() => u.installieren(e, opts(a126, attrappe(126, "").ausfuehren)), "abgelehnt", /Passwortabfrage wurde abgebrochen oder abgelehnt.*nichts geändert/);
    assert.deepEqual(readdirSync(a126), []);
    const a127 = temp("pk127");
    await wirft(() => u.installieren(e, opts(a127, attrappe(127, "Error executing command as another user: No authentication agent found.").ausfuehren)), "keine_anmeldung", /kein Polkit-Agent.*\(Error executing command as another user: No authentication agent found\.\)$/);
    assert.deepEqual(readdirSync(a127), []);
    await wirft(() => u.installieren(e, opts(temp("pm"), attrappe(1, "lädt …\nFehler: Konflikt mit formwerk-bin\n\n").ausfuehren)), "pacman_fehler", /Code 1\) \(Fehler: Konflikt mit formwerk-bin\)$/);
    const fehlt = async (befehl: string, args: string[], umgebung?: Record<string, string>) => {
      if (args[0] === "-Qip") return attrappe().ausfuehren(befehl, args, umgebung);
      throw Object.assign(new Error("spawn /usr/bin/pkexec ENOENT"), { code: "ENOENT" });
    };
    await wirft(() => u.installieren(e, opts(temp("fehlt"), fehlt)), "pkexec_fehlt", /polkit/);
  });
  // Das Root-Skript wirklich laufen lassen – als eigener Nutzer statt root (pkexec-Attrappe führt /bin/sh aus),
  // pacman ist eine Attrappe, die nur festhält, welche Datei sie bekam. Nie echtes pkexec/pacman.
  const rootLauf = (o: { tauschen?: string; pacmanCode?: number } = {}) => {
    const d = temp("root");
    const log = join(d, "pacman.log");
    const pacman = join(d, "pacman-attrappe");
    writeFileSync(pacman, `#!/bin/sh\nprintf '%s|%s|%s\\n' "$1 $2" "$3" "$(sha256sum < "$3" | cut -d ' ' -f 1)" >> '${log}'\n[ -O "$(dirname "$3")" ] && stat -c %a "$(dirname "$3")" >> '${log}'\nexit ${o.pacmanCode ?? 0}\n`, { mode: 0o755 });
    const ausfuehren = async (befehl: string, args: string[], umgebung?: Record<string, string>) => {
      if (befehl === "/usr/bin/pacman" && args[0] === "-Qip") return attrappe().ausfuehren(befehl, args, umgebung);
      assert.equal(befehl, "/usr/bin/pkexec");
      assert.equal(args[6], "/usr/bin/pacman"); // fest – wird hier nur für den Test gegen die Attrappe getauscht
      if (o.tauschen !== undefined) writeFileSync(args[4], o.tauschen); // „während der Passwortabfrage“
      return u.echtAusfuehren(args[0], [...args.slice(1, 6), pacman], { TMPDIR: d });
    };
    return { d, log, ausfuehren, eintraege: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []) };
  };
  await test("Root-Skript: installiert die root-Kopie aus einem frischen 0700-Ordner (nicht die Datei im Nutzerordner) und räumt sie weg", async () => {
    const r = rootLauf();
    const e = await eintrag(quelle, "0.96");
    const erg = await u.installieren(e, opts(temp("rk"), r.ausfuehren));
    assert.equal(erg.version, "0.96");
    const [aufruf, rechte] = r.eintraege();
    const [befehl, datei, hex] = aufruf.split("|");
    assert.equal(befehl, "-U --noconfirm");
    assert.match(datei, new RegExp(`^${r.d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/tmp\\.[^/]+/formwerk\\.pacman$`)); // mktemp -d, nicht der Nutzerordner
    assert.equal(hex, sha(v096.inhalt));
    assert.equal(rechte, "700");
    assert.ok(!existsSync(dirname(datei)), "Root-Ordner danach weg");
    // Fehler von pacman wird durchgereicht, Ordner trotzdem weg
    const r2 = rootLauf({ pacmanCode: 1 });
    await wirft(async () => u.installieren(await eintrag(quelle, "0.96"), opts(temp("rk2"), r2.ausfuehren)), "pacman_fehler", /Code 1/);
    assert.ok(!existsSync(dirname(r2.eintraege()[0].split("|")[1])));
  });
  await test("Root-Skript: Paket nach der Prüfung getauscht (TOCTOU) → Code 3, pacman nie gerufen, nichts installiert", async () => {
    const r = rootLauf({ tauschen: "#PKGINFO boese 9.9\nrm -rf /" });
    await wirft(async () => u.installieren(await eintrag(quelle, "0.96"), opts(temp("toctou"), r.ausfuehren)), "summe_root", /andere Prüfsumme/);
    assert.deepEqual(r.eintraege(), []);
    assert.deepEqual(readdirSync(r.d).filter((x) => x.startsWith("tmp.")), [], "Root-Ordner aufgeräumt");
    // Symlink statt Datei (z. B. auf eine Systemdatei): als root kopiert, Prüfsumme falsch → nichts
    const r2 = rootLauf();
    const aus2 = async (befehl: string, args: string[], umgebung?: Record<string, string>) => {
      if (befehl === "/usr/bin/pkexec") {
        rmSync(args[4]);
        symlinkSync("/etc/os-release", args[4]);
      }
      return r2.ausfuehren(befehl, args, umgebung);
    };
    await wirft(async () => u.installieren(await eintrag(quelle, "0.96"), opts(temp("toctou2"), aus2)), "summe_root");
    assert.deepEqual(r2.eintraege(), []);
  });
  await test("Installieren: pkexec durch Signal beendet → eigener Code, Kopie bleibt liegen (pacman könnte laufen); Aufräumen beim Start", async () => {
    const e = await eintrag(quelle, "0.96");
    const arbeit = temp("signal");
    await wirft(() => u.installieren(e, opts(arbeit, attrappe(1, "", { signal: "SIGTERM" }).ausfuehren)), "unterbrochen", /SIGTERM.*pacman läuft womöglich noch/);
    const rest = readdirSync(arbeit);
    assert.equal(rest.length, 1);
    assert.match(rest[0], /^paket-[A-Za-z0-9]{6}$/);
    // Aufräumen: nicht solange die pacman-Sperre liegt; danach nur eigene paket-*-Ordner
    mkdirSync(join(arbeit, "fremd"));
    writeFileSync(join(arbeit, "paket-datei"), "keine Ordner");
    const sperre = join(temp("sperre"), "db.lck");
    writeFileSync(sperre, "");
    assert.equal(await u.alteKopienAufraeumen(arbeit, { sperre }), 0);
    assert.equal(readdirSync(arbeit).length, 3);
    rmSync(sperre);
    assert.equal(await u.alteKopienAufraeumen(arbeit, { sperre }), 1);
    assert.deepEqual(readdirSync(arbeit).sort(), ["fremd", "paket-datei"]);
    assert.equal(await u.alteKopienAufraeumen(join(arbeit, "gibt-es-nicht"), { sperre }), 0);
  });
  await test("Paketangaben (pacman -Qip): fremder Name, andere Version, Downgrade, falsche Architektur, unlesbar → Abbruch vor pkexec", async () => {
    const info = (name: string, version: string, arch = "x86_64") => `Name            : ${name}\nVersion         : ${version}\nDescription     : x\nArchitecture    : ${arch}\n`;
    assert.deepEqual(u.paketInfoLesen(info("formwerk", "0.96-1")), { name: "formwerk", version: "0.96", arch: "x86_64" });
    assert.deepEqual(u.paketInfoLesen(info("formwerk", "2:1.0.1-3")), { name: "formwerk", version: "1.0.1", arch: "x86_64" }); // Epoche und pkgrel weg
    assert.equal(u.paketInfoLesen("error: missing package metadata"), null);
    const e = await eintrag(quelle, "0.96");
    const faelle: [ReturnType<typeof attrappe>, string, RegExp, Record<string, unknown>?][] = [
      [attrappe(0, "", { info: info("boese", "0.96-1") }), "paket_fremd", /„boese“, nicht formwerk/],
      [attrappe(0, "", { info: info("formwerk", "0.5-1") }), "paket_version", /Version „0\.5“ statt 0\.96/],
      [attrappe(0, "", { info: info("formwerk", "0.96-1", "aarch64") }), "paket_arch", /aarch64/],
      [attrappe(0, "", { info: "kaputt", infoCode: 1 }), "paket_unlesbar", /kein lesbares pacman-Paket/],
      [attrappe(), "nicht_neuer", /kein Downgrade/, { jetzige: "0.96" }],
      [attrappe(), "nicht_neuer", /kein Downgrade/, { jetzige: "1.0" }],
    ];
    for (const [a, code, text, extra] of faelle) {
      const arbeit = temp("qip");
      await wirft(() => u.installieren(e, opts(arbeit, a.ausfuehren, extra)), code, text);
      assert.equal(a.aufrufe.length, 0, code);
      assert.deepEqual(readdirSync(arbeit), []);
    }
  });
  await test("Bestätigung: ohne bzw. mit abgelehntem Bestätigungsdialog kein pkexec; der Dialog bekommt Version und Prüfsumme", async () => {
    const e = await eintrag(quelle, "0.96");
    const a = attrappe();
    const gesehen: [string, string][] = [];
    await wirft(() => u.installieren(e, opts(temp("nein"), a.ausfuehren, { bestaetigen: async (x: { version: string }, hex: string) => (gesehen.push([x.version, hex]), false) })), "abgebrochen", /nichts geändert/);
    await wirft(() => u.installieren(e, opts(temp("ohne"), a.ausfuehren, { bestaetigen: undefined })), "abgebrochen");
    assert.deepEqual(gesehen, [["0.96", sha(v096.inhalt)]]);
    assert.equal(a.aufrufe.length, 0);
  });
  await test("Echter Ausführer: spawn ohne Shell (Argumente mit Leerzeichen und $() bleiben ein Argument), Code und Ausgabe", async () => {
    const r = await u.echtAusfuehren(process.execPath, ["-e", "process.stdout.write(JSON.stringify(process.argv.slice(1))); process.exit(3)", "a b", "$(echo böse)"]);
    assert.equal(r.code, 3);
    assert.deepEqual(JSON.parse(r.ausgabe), ["a b", "$(echo böse)"]);
    await assert.rejects(() => u.echtAusfuehren("/gibt/es/nicht", []), (e: { code: string }) => e.code === "ENOENT");
    const env = await u.echtAusfuehren(process.execPath, ["-e", "process.stdout.write(process.env.LC_ALL)"], { LC_ALL: "C" });
    assert.equal(env.ausgabe, "C");
    const sig = await u.echtAusfuehren(process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')"]);
    assert.equal(sig.signal, "SIGTERM");
  });
  await test("Installierbar nur als gepackte App unter /opt/Formwerk mit pkexec und pacman (Test-Haken im E2E)", () => {
    const gibt = () => true;
    assert.equal(u.installArt({ TEST: true }).art, "test");
    assert.equal(u.installArt({ plattform: "linux", gepackt: true, execPath: "/opt/Formwerk/formwerk", umgebung: {}, gibt }).art, "pacman");
    assert.match(u.installArt({ plattform: "win32", gepackt: true, execPath: "/opt/Formwerk/formwerk", umgebung: {}, gibt }).grund, /Linux/);
    assert.match(u.installArt({ plattform: "linux", gepackt: false, execPath: "/opt/Formwerk/formwerk", umgebung: {}, gibt }).grund, /Entwicklung/);
    assert.match(u.installArt({ plattform: "linux", gepackt: true, execPath: "/tmp/.mount_x/formwerk", umgebung: { APPIMAGE: "/x/F.AppImage" }, gibt }).grund, /AppImage/);
    assert.match(u.installArt({ plattform: "linux", gepackt: true, execPath: "/usr/lib/formwerk/formwerk", umgebung: {}, gibt }).grund, /nicht unter \/opt\/Formwerk/);
    assert.match(u.installArt({ plattform: "linux", gepackt: true, execPath: "/opt/Formwerk/formwerk", umgebung: {}, gibt: (p: string) => p !== u.PKEXEC }).grund, /pkexec fehlt/);
  });


  // ── Installation „Für mich“ (Formwerk-Setup): AppImage ersetzen ohne pkexec ─────────────────────────────────
  // AppImage-Attrappe: ein Shell-Skript, das nur --appimage-extract <muster> versteht und formwerk.desktop bzw. das
  // CLI-Bündel nach ./squashfs-root legt; jeder Aufruf landet in <log>
  const attrappeAppImage = (v: string, o: { innen?: string; extraktCode?: number; cliCode?: number; log: string }) => `#!/bin/sh
echo "$*" >> '${o.log}'
[ "$1" = --appimage-extract ] || exit 9
${o.extraktCode ? `exit ${o.extraktCode}` : ""}
mkdir -p squashfs-root/resources/fern
case "$2" in
  "*.desktop") printf '[Desktop Entry]\\nName=Formwerk\\nX-AppImage-Version=%s\\n' '${o.innen ?? v}' > squashfs-root/formwerk.desktop ;;
  "resources/fern/*") ${o.cliCode ? `exit ${o.cliCode};` : ""} printf 'cli %s\\n' '${v}' > squashfs-root/resources/fern/formwerk-cli.mjs ;;
esac
exit 0
`;
  // Installation „Für mich“ wie das Setup sie anlegt (Formwerk.AppImage + installation.txt + fern/)
  const MANIFEST_ALT = (ordner: string) => `# Formwerk-Setup\nart=nutzer\nversion=0.9.2\ninstalliert=2026-11-01T10:00:00+01:00\nziel=${ordner}\nordner=${ordner}\ndatei=${join(ordner, "Formwerk.AppImage")}\ndatei=${join(ordner, "installation.txt")}\n`;
  const nutzerInstall = (o: { art?: string; manifest?: string | null } = {}) => {
    const ordner = join(temp("heim"), ".local", "opt", "Formwerk");
    mkdirSync(join(ordner, "fern"), { recursive: true });
    writeFileSync(join(ordner, "Formwerk.AppImage"), "altes appimage", { mode: 0o755 });
    writeFileSync(join(ordner, "fern", "formwerk-cli.mjs"), "cli alt\n");
    if (o.manifest !== null) writeFileSync(join(ordner, "installation.txt"), o.manifest ?? MANIFEST_ALT(ordner).replace("art=nutzer", `art=${o.art ?? "nutzer"}`));
    return { ordner, appimage: join(ordner, "Formwerk.AppImage") };
  };
  // Versionsordner mit pacman-Paket und AppImage-Attrappe; summen: beide (Standard), "paket" = nur das Paket, "falsch"
  const nutzerQuelle = (v: string, o: { innen?: string; extraktCode?: number; cliCode?: number; summen?: "beide" | "paket" | "falsch"; ohneAppImage?: boolean } = {}) => {
    const q = temp(`nq-${v}`);
    const log = join(q, "aufrufe.log");
    writeFileSync(log, "");
    const d = join(q, `Formwerk ${v}`);
    mkdirSync(d);
    const paket = `formwerk-${v}-x86_64.pacman`;
    writeFileSync(join(d, paket), `paket ${v}`);
    const ai = attrappeAppImage(v, { ...o, log });
    if (!o.ohneAppImage) writeFileSync(join(d, `Formwerk-${v}.AppImage`), ai, { mode: 0o644 });
    const summen: [string, string][] = [[paket, sha(`paket ${v}`)]];
    if ((o.summen ?? "beide") === "beide") summen.push([`Formwerk-${v}.AppImage`, sha(ai)]);
    if (o.summen === "falsch") summen.push([`Formwerk-${v}.AppImage`, sha("etwas anderes")]);
    writeFileSync(join(d, "SHA256SUMS"), u.summenText(summen));
    return { quelle: q, log, ai, ordner: d };
  };
  const reste = (ordner: string) => readdirSync(ordner).filter((n) => n.includes(".neu-"));

  await test("Für mich: installation.txt lesen; erkannt nur als <ordner>/Formwerk.AppImage mit art=nutzer daneben", () => {
    const m = u.manifestLesen("# x\nart=nutzer\nversion=0.95.0\ndatei=/a b/c\ndatei=/d\nordner=/e\nkaputt\n=leer\nversion=9\n");
    assert.equal(m.art, "nutzer");
    assert.equal(m.version, "0.95.0"); // erster Wert gilt
    assert.deepEqual(m.dateien, ["/a b/c", "/d"]);
    assert.deepEqual(m.ordner, ["/e"]);
    const n = nutzerInstall();
    const f = u.nutzerInstallationFinden({ APPIMAGE: n.appimage });
    assert.equal(f.ordner, n.ordner);
    assert.equal(f.manifest.version, "0.9.2");
    // Symlink auf das AppImage: zählt der echte Ort
    const link = join(temp("link"), "Formwerk.AppImage");
    symlinkSync(n.appimage, link);
    assert.equal(u.nutzerInstallationFinden({ APPIMAGE: link }).ordner, n.ordner);
    assert.equal(u.nutzerInstallationFinden({}), null);
    assert.equal(u.nutzerInstallationFinden({ APPIMAGE: "relativ/Formwerk.AppImage" }), null);
    assert.equal(u.nutzerInstallationFinden({ APPIMAGE: nutzerInstall({ manifest: null }).appimage }), null);
    assert.equal(u.nutzerInstallationFinden({ APPIMAGE: nutzerInstall({ art: "system" }).appimage }), null);
    const anders = nutzerInstall();
    writeFileSync(join(anders.ordner, "Formwerk-0.9.2.AppImage"), "x");
    assert.equal(u.nutzerInstallationFinden({ APPIMAGE: join(anders.ordner, "Formwerk-0.9.2.AppImage") }), null); // falscher Name
    const gross = nutzerInstall({ manifest: `art=nutzer\n${"#".repeat(u.GRENZEN.manifest)}\n` });
    assert.equal(u.nutzerInstallationFinden({ APPIMAGE: gross.appimage }), null);
  });
  await test("Für mich: installArt → „nutzer“ (ohne pkexec/pacman); nicht beschreibbar oder fremdes AppImage → nicht installierbar", () => {
    const n = nutzerInstall();
    const gibt = () => false; // kein pkexec, kein pacman – egal für „nutzer“
    const a = u.installArt({ plattform: "linux", gepackt: true, execPath: "/tmp/.mount_x/formwerk", umgebung: { APPIMAGE: n.appimage }, gibt });
    assert.equal(a.art, "nutzer");
    assert.equal(a.nutzer.ordner, n.ordner);
    assert.match(u.installArt({ plattform: "linux", gepackt: true, umgebung: { APPIMAGE: n.appimage }, schreibbar: () => { throw new Error("EACCES"); } }).grund, /nicht beschreibbar/);
    assert.match(u.installArt({ plattform: "linux", gepackt: true, umgebung: { APPIMAGE: "/x/Formwerk.AppImage" }, gibt }).grund, /AppImage/);
    assert.match(u.installArt({ plattform: "linux", gepackt: false, umgebung: { APPIMAGE: n.appimage } }).grund, /Entwicklung/);
    // Oberfläche: Art wird genannt; fehlt das AppImage im Versionsordner, ist „nutzer“ nicht installierbar
    const e = { version: "0.97", ordnerName: "Formwerk 0.97", neu: "", summen: true, appimage: "Formwerk-0.97.AppImage" };
    assert.deepEqual(u.fundFuerOberflaeche(e, a), { version: "0.97", ordnerName: "Formwerk 0.97", neu: "", summen: true, installierbar: true, art: "nutzer" });
    const ohne = u.fundFuerOberflaeche({ ...e, appimage: undefined }, a);
    assert.equal(ohne.installierbar, false);
    assert.match(ohne.grund, /fehlt Formwerk-0\.97\.AppImage/);
    assert.equal(u.fundFuerOberflaeche({ ...e, appimage: undefined }, { art: "pacman" }).installierbar, true);
  });
  await test("Für mich: neues AppImage geprüft kopiert, nach Bestätigung Version aus dem AppImage gelesen, CLI + AppImage atomar ersetzt", async () => {
    const n = nutzerInstall();
    const q = nutzerQuelle("0.97");
    const e = await eintrag(q.quelle, "0.97");
    assert.equal(e.appimage, "Formwerk-0.97.AppImage");
    let bestaetigt: { hex: string; aufrufeVorher: string; kopien: string[] } | null = null;
    const r = await u.installierenNutzer(e, {
      nutzer: n,
      arbeitsOrdner: temp("arbeit-n"),
      jetzige: "0.9.2",
      bestaetigen: async (_x: unknown, hex: string) => ((bestaetigt = { hex, aufrufeVorher: readFileSync(q.log, "utf8"), kopien: reste(n.ordner) }), true),
    });
    assert.equal(r.version, "0.97");
    assert.equal(r.hex, sha(q.ai));
    assert.equal(r.cli, true);
    // Bestätigt wird VOR dem ersten Start der neuen Datei; die geprüfte Kopie liegt dann schon neben dem Ziel
    assert.equal(bestaetigt!.hex, sha(q.ai));
    assert.equal(bestaetigt!.aufrufeVorher, "");
    assert.equal(bestaetigt!.kopien.length, 1);
    assert.deepEqual(readFileSync(q.log, "utf8").trim().split("\n"), ["--appimage-extract *.desktop", "--appimage-extract resources/fern/*"]);
    assert.equal(readFileSync(n.appimage, "utf8"), q.ai);
    assert.equal(statSync(n.appimage).mode & 0o777, 0o755);
    assert.equal(readFileSync(join(n.ordner, "fern", "formwerk-cli.mjs"), "utf8"), "cli 0.97\n");
    const m = readFileSync(join(n.ordner, "installation.txt"), "utf8");
    assert.match(m, /^version=0\.97$/m);
    assert.match(m, /^aktualisiert=\d{4}-/m);
    assert.match(m, /^installiert=2026-11-01T10:00:00\+01:00$/m); // Rest bleibt
    assert.equal(u.manifestLesen(m).dateien.length, 2);
    assert.deepEqual(reste(n.ordner), []);
    assert.deepEqual(reste(join(n.ordner, "fern")), []);
    // Danach ist 0.97 die laufende: dieselbe Version noch einmal → kein Downgrade/keine Wiederholung
    await wirft(() => u.installierenNutzer(e, { nutzer: n, arbeitsOrdner: temp("arbeit-n2"), jetzige: "0.97", bestaetigen: async () => true }), "nicht_neuer");
  });
  await test("Für mich: falsche/fehlende Prüfsumme, Ablehnung, falsche Version im AppImage, unlesbares AppImage → altes AppImage unverändert, keine Reste", async () => {
    const faelle: [string, Parameters<typeof nutzerQuelle>[1], string, boolean?][] = [
      ["falsch", { summen: "falsch" }, "summe_falsch"],
      ["fehlt", { summen: "paket" }, "summe_fehlt"],
      ["abgelehnt", {}, "abgebrochen", false],
      ["innen", { innen: "0.98" }, "paket_version"],
      ["innen-kaputt", { innen: "0.97-beta" }, "paket_version"],
      ["extrakt", { extraktCode: 3 }, "appimage_unlesbar"],
      ["ohne", { ohneAppImage: true }, "kein_appimage"],
    ];
    for (const [name, qo, code, ja] of faelle) {
      const n = nutzerInstall();
      const q = nutzerQuelle("0.97", qo);
      const arbeit = temp(`arbeit-${name}`);
      await wirft(async () => u.installierenNutzer(await eintrag(q.quelle, "0.97"), { nutzer: n, arbeitsOrdner: arbeit, jetzige: "0.9.2", bestaetigen: async () => ja ?? true }), code);
      assert.equal(readFileSync(n.appimage, "utf8"), "altes appimage", name);
      assert.equal(readFileSync(join(n.ordner, "fern", "formwerk-cli.mjs"), "utf8"), "cli alt\n", name);
      assert.match(readFileSync(join(n.ordner, "installation.txt"), "utf8"), /^version=0\.9\.2$/m, name);
      assert.deepEqual(reste(n.ordner), [], name);
      assert.deepEqual(readdirSync(arbeit), [], name);
      // Nie gestartet, solange nicht bestätigt bzw. die Prüfsumme nicht stimmt
      if (["falsch", "fehlt", "abgelehnt", "ohne"].includes(name)) assert.equal(existsSync(q.log) ? readFileSync(q.log, "utf8") : "", "", name);
    }
    // Downgrade und unlesbare laufende Version: abgelehnt, bevor kopiert wird
    const n = nutzerInstall();
    const q = nutzerQuelle("0.97");
    await wirft(async () => u.installierenNutzer(await eintrag(q.quelle, "0.97"), { nutzer: n, arbeitsOrdner: temp("ad"), jetzige: "1.0", bestaetigen: async () => assert.fail("keine Frage") }), "nicht_neuer");
    await wirft(async () => u.installierenNutzer(await eintrag(q.quelle, "0.97"), { nutzer: n, arbeitsOrdner: temp("ad2"), jetzige: "dev", bestaetigen: async () => assert.fail("keine Frage") }), "nicht_neuer");
    assert.deepEqual(reste(n.ordner), []);
  });
  await test("Für mich: CLI-Bündel nicht lesbar → App-Update trotzdem, altes CLI bleibt", async () => {
    const n = nutzerInstall();
    const q = nutzerQuelle("0.97", { cliCode: 4 });
    const r = await u.installierenNutzer(await eintrag(q.quelle, "0.97"), { nutzer: n, arbeitsOrdner: temp("arbeit-cli"), jetzige: "0.9.2", bestaetigen: async () => true });
    assert.equal(r.cli, false);
    assert.equal(readFileSync(n.appimage, "utf8"), q.ai);
    assert.equal(readFileSync(join(n.ordner, "fern", "formwerk-cli.mjs"), "utf8"), "cli alt\n");
  });
  await test("Für mich: Kopie nach der Bestätigung verändert → kein Start, kein Tausch; CLI erst nach dem Tausch, Fehler dort lässt das Update stehen", async () => {
    const n = nutzerInstall();
    const q = nutzerQuelle("0.97");
    const e = await eintrag(q.quelle, "0.97");
    await wirft(() => u.installierenNutzer(e, { nutzer: n, arbeitsOrdner: temp("t4"), jetzige: "0.9.2", bestaetigen: async () => {
      const k = readdirSync(n.ordner).find((x) => x.includes(".neu-"))!;
      writeFileSync(join(n.ordner, k), "#!/bin/sh\necho boese\n");
      return true;
    } }), "summe_falsch", /nach der Bestätigung verändert/);
    assert.equal(readFileSync(q.log, "utf8"), "", "die veränderte Datei lief nie");
    assert.equal(readFileSync(n.appimage, "utf8"), "altes appimage");
    assert.deepEqual(reste(n.ordner), []);
    // fern/ nicht beschreibbar: AppImage wird trotzdem getauscht, CLI bleibt alt, Hinweis in der Ausgabe
    chmodSync(join(n.ordner, "fern"), 0o555);
    try {
      const r = await u.installierenNutzer(e, { nutzer: n, arbeitsOrdner: temp("t4b"), jetzige: "0.9.2", bestaetigen: async () => true });
      assert.equal(r.cli, false);
      assert.match(r.ausgabe, /CLI-Bündel nicht ersetzt/);
      assert.equal(readFileSync(n.appimage, "utf8"), q.ai);
      assert.equal(readFileSync(join(n.ordner, "fern", "formwerk-cli.mjs"), "utf8"), "cli alt\n");
    } finally {
      chmodSync(join(n.ordner, "fern"), 0o755);
    }
  });
  await test("Für mich: Aufräumen beim Start entfernt halbe AppImage-Kopien und Arbeitsordner, sonst nichts", async () => {
    const n = nutzerInstall();
    writeFileSync(join(n.ordner, ".Formwerk.AppImage.neu-abc123"), "halb");
    writeFileSync(join(n.ordner, ".Formwerk.AppImage.neu-zu-lang-xyz"), "fremd");
    const arbeit = temp("auf");
    mkdirSync(join(arbeit, "appimage-Q1w2E3"));
    mkdirSync(join(arbeit, "paket-Q1w2E3"));
    mkdirSync(join(arbeit, "anderes"));
    assert.equal(await u.alteKopienAufraeumen(arbeit, { nutzerOrdner: n.ordner, sperre: join(arbeit, "keine.lck") }), 3);
    assert.deepEqual(readdirSync(n.ordner).sort(), [".Formwerk.AppImage.neu-zu-lang-xyz", "Formwerk.AppImage", "fern", "installation.txt"]);
    assert.deepEqual(readdirSync(arbeit), ["anderes"]);
    assert.equal(u.manifestMitVersion("art=nutzer\nversion=0.9\naktualisiert=alt\n", "1.0", new Date("2026-11-04T00:00:00Z")), "art=nutzer\nversion=1.0\naktualisiert=2026-11-04T00:00:00.000Z\n");
    assert.equal(u.desktopVersionLesen("[Desktop Entry]\nX-AppImage-Version=0.95.0  \n"), "0.95.0");
    assert.equal(u.desktopVersionLesen("Name=x"), null);
  });

  // ── IPC mit nachgebautem ipcMain ───────────────────────────────────────────────────────────────────────────
  // Hauptprozess-Anmeldung mit nachgebautem ipcMain/dialog; TEST: Haken statt Dialoge und pkexec
  const anmelden = (o: { version?: string; TEST?: boolean; dialogAntwort?: number; ordnerDialog?: string | null; gepackt?: boolean; umgebung?: Record<string, string>; neustarts?: unknown[] } = {}) => {
    const handler = new Map<string, (...a: unknown[]) => Promise<Record<string, unknown>>>();
    const app = { getVersion: () => o.version ?? "0.9.2", isPackaged: o.gepackt ?? false, relaunch: (x?: unknown) => (o.neustarts ? o.neustarts.push(x ?? null) : assert.fail("kein Neustart im Test")) } as Record<string, unknown>;
    const nutzer = temp("nutzer");
    const protokoll: string[] = [];
    const dialoge: unknown[] = [];
    u.updaterAnmelden({
      ipcMain: { handle: (k: string, f: (...a: unknown[]) => Promise<Record<string, unknown>>) => handler.set(k, f) },
      app,
      shell: { openPath: async () => assert.fail("im Testmodus kein openPath") },
      dialog: {
        showMessageBox: async (x: unknown) => (dialoge.push(x), { response: o.dialogAntwort ?? 0 }),
        showOpenDialog: async () => ({ canceled: o.ordnerDialog == null, filePaths: o.ordnerDialog ? [o.ordnerDialog] : [] }),
      },
      pruefen: (e: { senderFrame: { url: string } }) => {
        if (!e.senderFrame.url.startsWith("app://bundle/")) throw new Error("Anfrage von fremder Seite");
      },
      protokoll: (...t: string[]) => protokoll.push(t.join(" ")),
      TEST: o.TEST ?? true,
      nutzerDatei: (x: string) => join(nutzer, x),
      umgebung: o.umgebung ?? {},
    });
    const h = (k: string, ...a: unknown[]) => handler.get(k)!({ senderFrame: { url: "app://bundle/formwerk2.html" } }, ...a);
    return { handler, app, nutzer, protokoll, dialoge, h, haken: () => app.formwerkUpdate as { aufrufe: { befehl: string; args: string[]; hex: string; existiert: boolean }[]; dialoge: { message: string; detail: string }[]; neustarts: number; ordnerWahl: string | null; bestaetigung: boolean } };
  };

  await test("IPC: Ordner kennt nur der Hauptprozess (keine Vorgabe, Ordner-Dialog, zurücksetzen); ohne Ordner keine Suche; Suche ohne Pfad vom Renderer; fremde Seite abgewiesen", async () => {
    const m = anmelden();
    assert.deepEqual([...m.handler.keys()].sort(), ["update-installieren", "update-neustart", "update-ordner-standard", "update-ordner-waehlen", "update-ordner-zeigen", "update-stand", "update-suchen"]);
    await assert.rejects(() => m.handler.get("update-suchen")!({ senderFrame: { url: "https://boese.example" } }), /fremder Seite/);
    // Keine Vorgabe: ohne updater.json ist kein Ordner gewählt, und es wird nicht gesucht – auch nicht in einem Pfad,
    // den der Renderer mitschickt
    assert.deepEqual(await m.h("update-stand"), { ok: true, ordner: null });
    const r0 = await m.h("update-suchen", quelle);
    assert.equal(r0.ok, false);
    assert.equal(r0.code, "kein_ordner");
    assert.match(String(r0.text), /^Kein Update-Ordner gewählt – unter Einstellungen → Allgemein → Updates/);
    assert.equal(existsSync(join(m.nutzer, "updater.json")), false);
    // „Ordner-Dialog“ im Testmodus: Haken; abgebrochen ändert nichts
    assert.deepEqual(await m.h("update-ordner-waehlen"), { ok: true, ordner: null, abgebrochen: true });
    m.haken().ordnerWahl = join(quelle, "gibt-es-nicht");
    assert.equal((await m.h("update-ordner-waehlen")).code, "ordner_fehlt");
    m.haken().ordnerWahl = quelle;
    assert.deepEqual(await m.h("update-ordner-waehlen"), { ok: true, ordner: quelle });
    assert.deepEqual(JSON.parse(readFileSync(join(m.nutzer, "updater.json"), "utf8")), { ordner: quelle });
    assert.equal((await m.h("update-suchen")).ordner, quelle);
    // Ein Pfad als Argument wird ignoriert: gesucht wird im eingestellten Ordner
    assert.equal((await m.h("update-suchen", temp("anderer"))).ordner, quelle);
    // Zurücksetzen: kein Ordner mehr, keine Suche, und aus der letzten Suche wird nicht mehr installiert
    assert.deepEqual(await m.h("update-ordner-standard"), { ok: true, ordner: null });
    assert.deepEqual(JSON.parse(readFileSync(join(m.nutzer, "updater.json"), "utf8")), {});
    assert.equal((await m.h("update-suchen")).code, "kein_ordner");
    assert.equal((await m.h("update-installieren", "0.96", "Formwerk 0.96")).code, "nicht_gesucht");
    // Ein gespeicherter Ordner gilt weiter, auch in der Form ~/…
    writeFileSync(join(m.nutzer, "updater.json"), JSON.stringify({ ordner: "~/Formwerk-Updates" }));
    assert.deepEqual(await m.h("update-stand"), { ok: true, ordner: "~/Formwerk-Updates" });
    // Kaputte oder fehlende Konfiguration, leerer Eintrag → kein Ordner
    writeFileSync(join(m.nutzer, "updater.json"), "{kaputt");
    assert.equal(u.ordnerLesen(join(m.nutzer, "updater.json")), null);
    writeFileSync(join(m.nutzer, "updater.json"), JSON.stringify({ ordner: "  " }));
    assert.equal(u.ordnerLesen(join(m.nutzer, "updater.json")), null);
    assert.equal(u.ordnerLesen(join(m.nutzer, "gibt-es-nicht.json")), null);
    // Echter Ordner-Dialog (ohne Testmodus)
    const echt = anmelden({ TEST: false, ordnerDialog: quelle });
    assert.deepEqual(await echt.h("update-ordner-waehlen"), { ok: true, ordner: quelle });
  });
  // Der Bestätigungsdialog behauptet nicht, die Prüfsumme beweise etwas über die Herkunft
  const ehrlich = (detail: string) => {
    assert.ok(!/stimmt mit SHA256SUMS überein/.test(detail), `der Dialog nennt die Prüfsumme eine Bestätigung: ${detail}`);
    assert.match(detail, /unversehrt/);
    assert.match(detail, /SHA256SUMS im selben Ordner/);
    assert.match(detail, /nicht, woher sie stammt/);
    assert.match(detail, /nur aus einem Ordner installieren, dem man vertraut/i);
  };
  await test("IPC: Installieren nur nach Suche, nur Neueres, nur nach Bestätigung (Testmodus: Haken mit Version, Ordner, SHA-256)", async () => {
    const m = anmelden();
    m.haken().ordnerWahl = quelle;
    await m.h("update-ordner-waehlen");
    assert.equal((await m.h("update-installieren", "0.96", "Formwerk 0.96")).code, "nicht_gesucht");
    const r = await m.h("update-suchen");
    assert.equal(r.ok, true);
    assert.equal(r.jetzige, "0.9.2");
    assert.deepEqual(r.fund, { version: "0.96", ordnerName: "Formwerk 0.96", neu: "Auto-Updater mit SHA-256", summen: true, installierbar: true, art: "test" });
    assert.ok(m.protokoll.some((p) => p.includes("Formwerk 0.95.1")));
    assert.equal((await m.h("update-installieren", "0.9.2", "Formwerk 0.9.2")).code, "nicht_neuer");
    assert.equal((await m.h("update-installieren", "0.99", "Formwerk 0.99")).code, "nicht_gefunden");
    assert.equal((await m.h("update-installieren", 5, null)).code, "params");
    // Bestätigung abgelehnt → nichts
    m.haken().bestaetigung = false;
    assert.equal((await m.h("update-installieren", "0.96", "Formwerk 0.96")).code, "abgebrochen");
    assert.equal(m.haken().aufrufe.length, 0);
    m.haken().bestaetigung = true;
    assert.deepEqual(await m.h("update-installieren", "0.96", "Formwerk 0.96"), { ok: true, version: "0.96" });
    const k = m.haken();
    assert.equal(k.dialoge.length, 2);
    assert.equal(k.dialoge[1].message, "Formwerk 0.96 installieren?");
    assert.ok(k.dialoge[1].detail.includes(join(quelle, "Formwerk 0.96")) && k.dialoge[1].detail.includes(sha(v096.inhalt)));
    // Ehrlich über die Prüfung: die Liste im selben Ordner zeigt Unversehrtheit, keine Herkunft
    ehrlich(k.dialoge[1].detail);
    assert.match(k.dialoge[1].detail, /Rechten des Systems/);
    assert.match(k.dialoge[1].detail, /Polkit/);
    assert.equal(k.aufrufe.length, 1);
    assert.equal(k.aufrufe[0].befehl, "/usr/bin/pkexec");
    assert.equal(k.aufrufe[0].hex, sha(v096.inhalt));
    assert.ok(k.aufrufe[0].existiert);
    assert.deepEqual(readdirSync(join(m.nutzer, "update")), []); // Kopie aufgeräumt
    assert.deepEqual(await m.h("update-ordner-zeigen", "0.96", "Formwerk 0.96"), { ok: true });
    assert.deepEqual(await m.h("update-neustart"), { ok: true });
    assert.equal(k.neustarts, 1);
  });
  await test("IPC: Test-Paket mit fremden Angaben (#PKGINFO) wird abgewiesen; ohne Testmodus fragt ein nativer Dialog (Abbrechen = Vorgabe)", async () => {
    const q = temp("pkginfo");
    version(q, "Formwerk 0.97", { inhalt: "#PKGINFO boese 0.97\nrest", summen: true });
    const m = anmelden();
    m.haken().ordnerWahl = q;
    await m.h("update-ordner-waehlen");
    await m.h("update-suchen");
    const r = await m.h("update-installieren", "0.97", "Formwerk 0.97");
    assert.equal(r.code, "paket_fremd");
    assert.equal(m.haken().aufrufe.length, 0);
    // Ohne Testmodus ist die App hier nicht installierbar (Entwicklungsstart) – der Dialog-Weg selbst: installieren()
    // mit dem echten bestaetigen ist im Testmodus durch den Haken ersetzt; hier nur: kein pkexec, klarer Grund
    const echt = anmelden({ TEST: false, ordnerDialog: quelle });
    await echt.h("update-ordner-waehlen");
    await echt.h("update-suchen");
    const n = await echt.h("update-installieren", "0.96", "Formwerk 0.96");
    assert.equal(n.code, "nicht_installierbar");
    assert.match(String(n.text), /Entwicklungsstart/);
    assert.equal(echt.dialoge.length, 0);
  });
  await test("IPC: Installation „Für mich“ (gepackt, als AppImage) – Fund mit art, Dialog ohne Polkit, Neustart über die AppImage-Datei", async () => {
    const n = nutzerInstall();
    const q = nutzerQuelle("0.97");
    const neustarts: unknown[] = [];
    const m = anmelden({ TEST: false, gepackt: true, umgebung: { APPIMAGE: n.appimage }, ordnerDialog: q.quelle, dialogAntwort: 1, neustarts });
    await m.h("update-ordner-waehlen");
    const r = await m.h("update-suchen");
    assert.deepEqual(r.fund, { version: "0.97", ordnerName: "Formwerk 0.97", neu: "", summen: true, installierbar: true, art: "nutzer" });
    assert.deepEqual(await m.h("update-installieren", "0.97", "Formwerk 0.97"), { ok: true, version: "0.97" });
    const d = m.dialoge[0] as { message: string; detail: string; buttons: string[]; cancelId: number };
    assert.equal(d.message, "Formwerk 0.97 installieren?");
    assert.match(d.detail, /AppImage Formwerk-0\.97\.AppImage/);
    assert.match(d.detail, /ohne Passwort/);
    assert.ok(!/Polkit/.test(d.detail));
    ehrlich(d.detail);
    assert.match(d.detail, /ausgeführt/, "das neue Programm läuft schon vor dem Ersetzen (Auspacken)");
    assert.equal(d.cancelId, 0);
    assert.equal(readFileSync(n.appimage, "utf8"), q.ai);
    assert.deepEqual(await m.h("update-neustart"), { ok: true });
    assert.equal(neustarts.length, 1);
    assert.equal((neustarts[0] as { execPath: string }).execPath, n.appimage);
    assert.ok(((neustarts[0] as { args: string[] }).args).every((x) => x.startsWith("-")), "keine Projektpfade beim Neustart");
    assert.deepEqual(u.neustartArgs(["/x/formwerk", "--no-sandbox", "/home/nutzer/teil.3mf", "--ozone-platform=wayland", "rel.3mf"]), ["--no-sandbox", "--ozone-platform=wayland"]);
    // Dialog „Abbrechen“ → nichts ersetzt
    const n2 = nutzerInstall();
    const m2 = anmelden({ TEST: false, gepackt: true, umgebung: { APPIMAGE: n2.appimage }, ordnerDialog: q.quelle, dialogAntwort: 0 });
    await m2.h("update-ordner-waehlen");
    await m2.h("update-suchen");
    assert.equal((await m2.h("update-installieren", "0.97", "Formwerk 0.97")).code, "abgebrochen");
    assert.equal(readFileSync(n2.appimage, "utf8"), "altes appimage");
    assert.deepEqual(reste(n2.ordner), []);
  });
  await test("IPC: laufende Version mit Suffix oder unlesbar → kein Update angeboten", async () => {
    for (const v of ["0.96.0-beta", "dev"]) {
      const m = anmelden({ version: v });
      m.haken().ordnerWahl = quelle;
      await m.h("update-ordner-waehlen");
      const r = await m.h("update-suchen");
      assert.equal(r.code, "version_unlesbar", v);
      assert.equal((await m.h("update-installieren", "0.96", "Formwerk 0.96")).code, "version_unlesbar");
    }
  });
  await test("Ordnerscan: erst sortieren, dann begrenzen – bei sehr vielen Ordnern bleibt die neueste Version; große SHA256SUMS → eigener Code", async () => {
    const q = temp("viele");
    for (let i = 0; i < u.GRENZEN.ordner + 20; i++) mkdirSync(join(q, `Formwerk 0.${i + 1}`));
    version(q, "Formwerk 9.0", { summen: true });
    const s = await u.quelleScannen(q);
    assert.equal(s.eintraege[0].version, "9.0");
    assert.ok(s.hinweise.some((h: string) => /nur die 500 neuesten/.test(h)));
    const g = version(q, "Formwerk 9.1", { summen: "a".repeat(u.GRENZEN.summen + 1) });
    assert.ok(g);
    await wirft(async () => u.installieren(await eintrag(q, "9.1"), opts(temp("gross"), attrappe().ausfuehren)), "summen_zu_gross");
  });

  // ── Archiv-Skript ──────────────────────────────────────────────────────────────────────────────────────────
  await test("Archiv-Skript: Versionsordner mit SHA256SUMS; der Updater findet und prüft ihn; sha256sum -c ist einverstanden; Archivordner nur per --archiv/FORMWERK_ARCHIV", async () => {
    const release = temp("release");
    writeFileSync(join(release, "formwerk-0.96-x86_64.pacman"), "pacman-inhalt ".repeat(1000));
    writeFileSync(join(release, "Formwerk-0.96.AppImage"), "appimage-inhalt");
    const archiv = temp("archiv");
    const r = await archivAnlegen({ version: "0.96", release, archiv, neu: "Auto-Updater mit SHA-256-Prüfung,\nProjektformat-Meldung", ersetzt: "0.95" });
    assert.equal(r.ziel, join(archiv, "Formwerk 0.96"));
    assert.deepEqual(readdirSync(r.ziel).sort(), ["Formwerk-0.96.AppImage", "NEU.txt", "SHA256SUMS", "formwerk-0.96-x86_64.pacman", "installieren.sh"]);
    const summen = readFileSync(join(r.ziel, "SHA256SUMS"), "utf8");
    assert.equal(u.pruefsummeAusListe(summen, "formwerk-0.96-x86_64.pacman"), sha("pacman-inhalt ".repeat(1000)));
    assert.equal(summen.trim().split("\n").length, 4);
    const skript = readFileSync(join(r.ziel, "installieren.sh"), "utf8");
    assert.match(skript, /^#!\/bin\/sh\n# Installiert Formwerk 0\.96 \(ersetzt 0\.95\)\./);
    assert.match(skript, /sha256sum -c --quiet SHA256SUMS/);
    assert.match(skript, /sudo pacman -U --noconfirm formwerk-0\.96-x86_64\.pacman/);
    try {
      execFileSync("sha256sum", ["-c", "--quiet", "SHA256SUMS"], { cwd: r.ziel, stdio: "pipe" });
    } catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw e; // ohne sha256sum nur die eigene Prüfung
    }
    const e = await eintrag(archiv, "0.96");
    assert.equal(e.neu, "Auto-Updater mit SHA-256-Prüfung, Projektformat-Meldung");
    const a = attrappe();
    await u.installieren(e, opts(temp("a5"), a.ausfuehren));
    assert.equal(a.aufrufe.length, 1);
    // Ohne --ueberschreiben kein zweites Mal; fehlt das Paket → Fehler; kaputte Version/Ordnernamen
    await assert.rejects(() => archivAnlegen({ version: "0.96", release, archiv }), /gibt es schon/);
    await archivAnlegen({ version: "0.96", release, archiv, ueberschreiben: true });
    await assert.rejects(() => archivAnlegen({ version: "0.97", release, archiv }), /fehlt – erst npm run paket/);
    await assert.rejects(() => archivAnlegen({ version: "0.96; rm -rf", release, archiv }), /Ungültige Version/);
    await assert.rejects(() => archivAnlegen({ version: "0.96", release, archiv, ordner: "../weg" }), /Ordnername/);
    assert.ok(!existsSync(join(archiv, "Formwerk 0.97")));
    // Archivordner nur ausdrücklich: --archiv vor FORMWERK_ARCHIV; ohne beides (oder leer) keiner – keine Vorgabe
    assert.equal(archivZiel({ archiv: "/a" }, { FORMWERK_ARCHIV: "/b" }), "/a");
    assert.equal(archivZiel({}, { FORMWERK_ARCHIV: "/b" }), "/b");
    assert.equal(archivZiel({ archiv: " " }, { FORMWERK_ARCHIV: "/b" }), "/b");
    assert.equal(archivZiel({}, {}), null);
    assert.equal(archivZiel({}, { FORMWERK_ARCHIV: "" }), null);
    await assert.rejects(() => archivAnlegen({ version: "0.96", release }), /Kein Archivordner/);
    // Aufruf ohne beides: nichts angelegt, klare Meldung, Rückgabe 1; mit FORMWERK_ARCHIV legt er den Ordner an
    const archivSkript = fileURLToPath(new URL(ARCHIV_SKRIPT, import.meta.url));
    const umgebung = { ...process.env };
    delete umgebung.FORMWERK_ARCHIV;
    const ohne = spawnSync(process.execPath, [archivSkript, "--release", release, "--version", "0.96"], { encoding: "utf8", env: umgebung });
    assert.equal(ohne.status, 1, ohne.stderr);
    assert.match(ohne.stderr, /kein Archivordner – --archiv <ordner> angeben oder FORMWERK_ARCHIV setzen\. Nichts angelegt\./);
    const archiv2 = temp("archiv2");
    const mit = spawnSync(process.execPath, [archivSkript, "--release", release, "--version", "0.96"], { encoding: "utf8", env: { ...umgebung, FORMWERK_ARCHIV: archiv2 } });
    assert.equal(mit.status, 0, mit.stderr);
    assert.ok(existsSync(join(archiv2, "Formwerk 0.96", "SHA256SUMS")));
    // Text ohne „Neu“: kein Neu-Kopf, aber der Updater liest den Kopf
    assert.equal(u.neuTextAus({ skript: installierenText({ version: "1.0" }) }).startsWith("Installiert Formwerk 1.0."), true);
  });

  // ── Projektformat ──────────────────────────────────────────────────────────────────────────────────────────
  const zeit = "2026-11-04T08:00:00Z";
  const projekt = (version: number, app = "Formwerk 0.96", extra: Record<string, unknown> = {}) => ({ manifest: { format: "formwerk-projekt", version, app, kern: "nativ", erstellt: zeit, geaendert: zeit }, objekte: [], ...extra });
  await test("Projektformat: neueres Format → „zu neu“ mit Format, schreibender Version und Hinweis aufs Update (nicht „beschädigt“)", () => {
    assert.equal(PROJEKT_VERSION, 3);
    assert.equal(formatZuNeuText(projekt(3), 3, "0.96"), null);
    assert.equal(formatZuNeuText(projekt(2), 3, "0.96"), null);
    assert.equal(formatZuNeuText({ manifest: { format: "anderes", version: 9 } }, 3, "0.96"), null);
    assert.equal(formatZuNeuText({ manifest: { format: "formwerk-projekt", version: 4.5 } }, 3, "0.96"), null); // keine Formatnummer → Schemafehler
    const t = formatZuNeuText(projekt(4, "Formwerk 1.2"), 3, "0.96")!;
    assert.match(t, /^Dieses Projekt ist zu neu: Projektformat 4 aus Formwerk 1\.2, Formwerk 0\.96 liest Projekte bis Format 3\./);
    assert.match(t, /Nach Updates suchen/);
    assert.match(t, /manifest\.version 4 > 3/);
    assert.match(formatZuNeuText(projekt(7, "kaputt"), 3, "dev")!, /^Dieses Projekt ist zu neu: Projektformat 7, diese Formwerk-Version liest/);
    assert.throws(() => projektPruefen(projekt(4, "Formwerk 1.2")), (e: Error) => e instanceof ProjektFehler && /zu neu: Projektformat 4 aus Formwerk 1\.2/.test(e.message) && !/beschädigt/.test(e.message));
    assert.equal(projektPruefen(projekt(3)).manifest.version, 3); // alte bzw. gleiche lesen weiter
  });
  await test("Projektformat: gleiches Format, aber unbekanntes Feld aus neuerer Version → Meldung nennt die neuere Version", () => {
    const neuer = projekt(3, "Formwerk 1.0", { objekte: [{ id: "x", name: "X", art: "zukunft-art" }] });
    assert.match(neuereAppText(neuer, "0.96")!, /aus Formwerk 1\.0, neuer als 0\.96/);
    assert.equal(neuereAppText(projekt(3, "Formwerk 0.9.2"), "0.96"), null);
    assert.equal(neuereAppText(projekt(3, "Formwerk 1.0"), "dev"), null); // Entwicklung: keine Vermutung
    assert.throws(() => projektPruefen(neuer), (e: Error) => /beschädigt oder zu neu/.test(e.message)); // Node-Tests: VERSION = „dev“
  });
  await test("Einstellungen: Updates (beim Start an, nichts übersprungen); kaputte Werte fallen feldweise zurück; kein Ordner im Renderer", () => {
    const std = einstellungenLesen({});
    assert.deepEqual(std.update, { beimStart: true, uebersprungen: "" });
    assert.deepEqual(einstellungenLesen({ update: { ordner: "/tmp/x", beimStart: false, uebersprungen: "0.96" } }).update, { beimStart: false, uebersprungen: "0.96" });
    assert.deepEqual(einstellungenLesen({ update: { beimStart: "ja", uebersprungen: 3 } }).update, std.update);
  });
} finally {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
}
console.log(`\nAlle ${n} Updater-Tests bestanden.`);
