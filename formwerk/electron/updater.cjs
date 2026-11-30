// Auto-Updater (0.96): sucht in einem Quellordner mit Versionsunterordnern („Formwerk 0.96/“ mit
// formwerk-0.96-x86_64.pacman, Formwerk-0.96.AppImage, installieren.sh, SHA256SUMS, optional NEU.txt) nach einer
// neueren Version und installiert sie NUR nach Bestätigung im nativen Dialog des Hauptprozesses:
//   1. Den Quellordner kennt nur der Hauptprozess (<userData>/updater.json, ändern per nativem Ordner-Dialog); er
//      sucht beim Installieren selbst neu ab – die Oberfläche nennt nur Version und Ordnernamen. Eine Vorgabe gibt es
//      nicht: ohne gewählten Ordner wird nicht gesucht.
//   2. Das .pacman wird in einen frischen Ordner unter userData kopiert und beim Kopieren gehasht. Fehlt SHA256SUMS,
//      fehlt der Eintrag oder weicht die Prüfsumme ab: Abbruch, nichts wird installiert.
//   3. `pacman -Qip` (ohne root) liest das Paket selbst: Name formwerk, Version = erwartet, neuer als die laufende.
//   4. Nativer Bestätigungsdialog (Version, Ordner, SHA-256), dann `pkexec /bin/sh -c ROOT_SKRIPT … <kopie> <sha256>
//      /usr/bin/pacman` per spawn mit Argumentliste: root kopiert in einen eigenen Ordner, prüft dort und installiert
//      genau diese Kopie – das Passwort fragt Polkit selbst ab.
// Grenzen (bewusst): SHA256SUMS liegt neben dem Paket und sichert Unversehrtheit, nicht Herkunft – eine Signatur prüft
// der Updater nicht. Die Quelle ist ein Ordner, den der Nutzer selbst gewählt hat, kein Server: wer in ihn schreiben
// kann, kann auch SHA256SUMS neu schreiben.
// Rein und ohne Electron testbar (scripts/updater-test.ts): Versionsvergleich, Ordnerscan, SHA256SUMS lesen,
// Kopieren mit Prüfung, Paketangaben, Installieren mit austauschbarem Ausführer. updaterAnmelden hängt die IPC-Kanäle an.
// Im E2E-Testmodus (FORMWERK_TEST=1) gibt es weder pkexec noch native Dialoge: Haken in app.formwerkUpdate.
//
// Installation „Für mich“ (1.0, Formwerk-Setup-<v>.run): Formwerk läuft als ~/.local/opt/Formwerk/Formwerk.AppImage,
// daneben installation.txt (art=nutzer). Dann ohne pkexec (installierenNutzer):
//   1. Formwerk-<v>.AppImage aus dem Versionsordner neben das laufende AppImage kopieren (gleiches Dateisystem) und
//      dabei gegen SHA256SUMS hashen – Abweichung: Kopie weg, Abbruch. Dateiname = Version > laufende (kein Downgrade).
//   2. Nativer Bestätigungsdialog (Version, Ordner, SHA-256).
//   3. Aus der geprüften Kopie formwerk.desktop (X-AppImage-Version) und das CLI-Bündel lesen (--appimage-extract,
//      braucht kein FUSE): Version muss stimmen.
//   4. CLI-Bündel und AppImage per rename ersetzen (atomar; das laufende Programm behält seine alte Datei),
//      installation.txt auf die neue Version. Neustart über das AppImage selbst (app.relaunch mit execPath).
//
// Ideen nach SolidCraft (crates/ui-egui/src/update.rs, update/install.rs; MIT OR Apache-2.0, siehe NOTICE):
// SHA256SUMS-Zeilen „<hex>  <name>“ bzw. „<hex> *<name>“ (expected_sha256), Prüfung wird nie übersprungen,
// stille Suche beim Start, „Diese Version überspringen“.
"use strict";
const { tr } = require("./sprache.cjs");

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const SUMMEN = "SHA256SUMS";
const NEU_DATEI = "NEU.txt";
const SKRIPT = "installieren.sh";
const NUTZER_MANIFEST = "installation.txt";
const NUTZER_APPIMAGE = "Formwerk.AppImage";
const PKEXEC = "/usr/bin/pkexec";
const PACMAN = "/usr/bin/pacman";
const ROOT_SH = "/bin/sh";
// Läuft als root (pkexec /bin/sh -c ROOT_SKRIPT <name> <paket> <sha256> <pacman>): kopiert das Paket in einen frischen,
// root-eigenen Ordner (mktemp -d, 0700), prüft dort SHA-256 und installiert genau diese Kopie. So kann kein Programm des
// Nutzers das Paket zwischen Prüfung und Passworteingabe tauschen. Fest, ohne Platzhalter – Pfad, Soll-Prüfsumme und
// pacman kommen als Argumente. Rückgabe 3: Prüfsumme der root-Kopie falsch, 4: Kopie gescheitert, sonst der Code von
// pacman. Dieselbe Zeichenfolge steht im Setup (scripts/setup/formwerk-setup.sh).
const ROOT_SKRIPT = [
  "set -u", // sprache: fest (Shell-Skript)
  "d=$(mktemp -d) || exit 4", // sprache: fest (Shell-Skript)
  'cat -- "$1" > "$d/formwerk.pacman" || { rm -rf -- "$d"; exit 4; }', // sprache: fest (Shell-Skript)
  'ist=$(sha256sum "$d/formwerk.pacman" | cut -d " " -f 1)', // sprache: fest (Shell-Skript)
  'if [ "$ist" != "$2" ]; then rm -rf -- "$d"; echo "Formwerk: Prüfsumme der Paketkopie stimmt nicht – nichts installiert" >&2; exit 3; fi', // sprache: fest (Shell-Skript)
  '"$3" -U --noconfirm "$d/formwerk.pacman"', // sprache: fest (Shell-Skript)
  "rc=$?", // sprache: fest (Shell-Skript)
  'rm -rf -- "$d"', // sprache: fest (Shell-Skript)
  'exit "$rc"', // sprache: fest (Shell-Skript)
].join("\n");
// Argumentliste für pkexec: alles als eigene Argumente, keine Shell-Zusammensetzung
const rootArgs = (name, paket, hex, pacman = PACMAN) => [ROOT_SH, "-c", ROOT_SKRIPT, name, paket, hex, pacman];
const GRENZEN = Object.freeze({
  ordner: 500, // Unterordner, die die Suche ansieht
  summen: 64 * 1024,
  neu: 16 * 1024,
  skript: 64 * 1024,
  neuText: 2000, // Zeichen „Neu: …“
  paket: 4 * 1024 * 1024 * 1024,
  ausgabe: 8 * 1024, // letzte Bytes der pacman-Ausgabe fürs Protokoll
  manifest: 256 * 1024, // installation.txt
  desktop: 64 * 1024,
  cli: 64 * 1024 * 1024, // formwerk-cli.mjs
});

class UpdateFehler extends Error {
  constructor(code, text) {
    super(text);
    this.code = code;
  }
}

// ── Versionen ─────────────────────────────────────────────────────────────────────────────────────────────────
// „0.9.2“, „0.95“, „0.95.1“, „1.0“ (höchstens 4 Teile, keine führenden Nullen). Fehlende Teile zählen als 0:
// 0.95 = 0.95.0, also 0.9.2 < 0.95 < 0.95.1 < 0.96 < 1.0.
const TEIL = /^(0|[1-9]\d{0,5})$/;
function versionLesen(text) {
  if (typeof text !== "string") return null;
  const s = text.trim().replace(/^v/i, "");
  const teile = s.split(".");
  if (teile.length > 4 || !teile.every((t) => TEIL.test(t))) return null;
  return teile.map(Number);
}
function versionVergleichen(a, b) {
  const x = Array.isArray(a) ? a : versionLesen(a);
  const y = Array.isArray(b) ? b : versionLesen(b);
  if (!x || !y) throw new TypeError(tr`Keine Version: ${!x ? a : b}`);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// „Formwerk 0.9.2“, „Formwerk 0.8.6 Raster-Fix“ → Version; sonst null
const ORDNER_RE = /^Formwerk (\S+)(?: .{1,80})?$/;
const PAKET_RE = /^formwerk-(\S+)-x86_64\.pacman$/;
const APPIMAGE_RE = /^Formwerk-(\S+)\.AppImage$/;
const ordnerVersion = (name) => (ORDNER_RE.exec(name) ? versionLesen(ORDNER_RE.exec(name)[1]) : null);
const paketVersion = (name) => (PAKET_RE.exec(name) ? versionLesen(PAKET_RE.exec(name)[1]) : null);

// ── SHA256SUMS (wie sha256sum schreibt) ────────────────────────────────────────────────────────────────────────
// Die Prüfsumme für `name` (klein geschrieben) oder null. Widersprechen sich zwei Zeilen, ist die Liste unbrauchbar.
function pruefsummeAusListe(text, name) {
  const gefunden = new Set();
  for (const roh of String(text).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const zeile = roh.trim();
    if (!zeile || zeile.startsWith("#")) continue;
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(zeile);
    if (!m) continue;
    const datei = m[2].trim().replace(/^\.\//, "");
    if (datei === name) gefunden.add(m[1].toLowerCase());
  }
  if (gefunden.size > 1) throw new UpdateFehler("summe_mehrdeutig", tr`${SUMMEN} nennt für ${name} zwei verschiedene Prüfsummen – Abbruch`);
  return gefunden.size ? [...gefunden][0] : null;
}
// Zeilen im Format von sha256sum (für scripts/archiv-paket.mjs und Tests)
const summenText = (eintraege) => eintraege.map(([name, hex]) => `${hex}  ${name}\n`).join("");

// ── „Neu: …“ ───────────────────────────────────────────────────────────────────────────────────────────────────
// Aus NEU.txt, sonst aus dem Kommentarkopf von installieren.sh (alles ab „Neu:“, sonst der ganze Kopf).
const einzeilig = (t) => t.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
function kuerzen(t, n) {
  if (t.length <= n) return t;
  const schnitt = t.slice(0, n - 1);
  const wort = schnitt.lastIndexOf(" ");
  return `${(wort > n * 0.6 ? schnitt.slice(0, wort) : schnitt).replace(/[\s,;:–-]+$/, "")}…`;
}
function neuTextAus({ neu, skript } = {}) {
  if (typeof neu === "string" && einzeilig(neu)) return kuerzen(einzeilig(neu), GRENZEN.neuText);
  if (typeof skript !== "string") return "";
  const kopf = [];
  for (const zeile of skript.split(/\r?\n/)) {
    if (zeile.startsWith("#!")) continue;
    if (!zeile.startsWith("#")) {
      if (zeile.trim() === "" && kopf.length === 0) continue;
      break;
    }
    kopf.push(zeile.replace(/^#+\s?/, ""));
  }
  const text = einzeilig(kopf.join(" "));
  const i = text.indexOf("Neu:");
  return kuerzen(i >= 0 ? text.slice(i + 4).trim() : text, GRENZEN.neuText);
}

// ── Pfade ──────────────────────────────────────────────────────────────────────────────────────────────────────
function ordnerAufloesen(roh, heim = os.homedir()) {
  if (typeof roh !== "string" || roh.trim() === "") throw new UpdateFehler("ordner_ungueltig", tr("Kein Update-Ordner eingestellt"));
  if (roh.length > 4096 || /[\u0000-\u001f\u007f]/.test(roh)) throw new UpdateFehler("ordner_ungueltig", tr("Update-Ordner: ungültiger Pfad"));
  let p = roh.trim();
  if (p === "~" || p.startsWith("~/")) p = path.join(heim, p.slice(1));
  if (!path.isAbsolute(p)) throw new UpdateFehler("ordner_ungueltig", tr`Update-Ordner „${roh}“: bitte einen absoluten Pfad (oder ~/…) angeben`);
  let echt;
  try {
    echt = fs.realpathSync.native(path.resolve(p));
  } catch {
    throw new UpdateFehler("ordner_fehlt", tr`Update-Ordner ${p} gibt es nicht`);
  }
  if (!fs.statSync(echt).isDirectory()) throw new UpdateFehler("ordner_ungueltig", tr`${p} ist kein Ordner`);
  return echt;
}

// Kleine Textdatei lesen: nur normale Dateien, kein Symlink, Größe begrenzt; fehlt sie → null
async function textLesen(datei, grenze, o = {}) {
  let h;
  try {
    h = await fsp.open(datei, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ELOOP") return null;
    throw e;
  }
  try {
    const st = await h.stat();
    if (st.isFile() && st.size > grenze && o.zuGross) throw o.zuGross;
    if (!st.isFile() || st.size > grenze) return null;
    return (await h.readFile()).toString("utf8");
  } finally {
    await h.close();
  }
}

// ── Ordner absuchen ────────────────────────────────────────────────────────────────────────────────────────────
// Ergebnis: { ordner (echter Pfad), eintraege (neueste zuerst), hinweise (übersprungene Ordner mit Grund) }.
// Ein Eintrag: { version, teile, ordnerName, ordner, paket, appimage?, summen (SHA256SUMS da), neu, zeit }
async function quelleScannen(roh, o = {}) {
  const wurzel = ordnerAufloesen(roh, o.heim);
  const eintraege = [];
  const hinweise = [];
  // Erst nach Ordnerversion sortieren (neueste zuerst), dann begrenzen – die neueste Version fällt nie weg
  const alle = (await fsp.readdir(wurzel, { withFileTypes: true })).filter((d) => d.isDirectory() && ordnerVersion(d.name));
  alle.sort((a, b) => versionVergleichen(ordnerVersion(b.name), ordnerVersion(a.name)));
  if (alle.length > GRENZEN.ordner) hinweise.push(tr`${alle.length} Versionsordner – nur die ${GRENZEN.ordner} neuesten angesehen`);
  const kinder = alle.slice(0, GRENZEN.ordner);
  for (const d of kinder) {
    const ordner = path.join(wurzel, d.name);
    const vOrdner = ordnerVersion(d.name);
    let dateien;
    try {
      dateien = (await fsp.readdir(ordner, { withFileTypes: true })).filter((x) => x.isFile()).map((x) => x.name);
    } catch (e) {
      hinweise.push(tr`${d.name}: nicht lesbar (${e.code ?? e.message})`);
      continue;
    }
    const pakete = dateien.filter((n) => paketVersion(n));
    // Mehrere Pakete: das zur Ordnerversion; sonst ist der Ordner unklar
    const paket = pakete.length === 1 ? pakete[0] : pakete.find((n) => versionVergleichen(paketVersion(n), vOrdner) === 0);
    if (!paket) {
      hinweise.push(`${d.name}: ${pakete.length ? tr("mehrere .pacman, keins passt zum Ordnernamen") : tr("kein formwerk-…-x86_64.pacman")}`);
      continue;
    }
    const teile = paketVersion(paket);
    if (versionVergleichen(teile, vOrdner) !== 0) hinweise.push(tr`${d.name}: Paket ${paket} hat eine andere Version als der Ordner – es gilt das Paket`);
    const [neu, skript, st] = await Promise.all([
      dateien.includes(NEU_DATEI) ? textLesen(path.join(ordner, NEU_DATEI), GRENZEN.neu) : null,
      dateien.includes(SKRIPT) ? textLesen(path.join(ordner, SKRIPT), GRENZEN.skript) : null,
      fsp.stat(path.join(ordner, paket)).catch(() => null),
    ]);
    eintraege.push({
      version: teile.join("."),
      teile,
      ordnerName: d.name,
      ordner,
      paket,
      appimage: dateien.find((n) => APPIMAGE_RE.test(n) && versionLesen(APPIMAGE_RE.exec(n)[1]) && versionVergleichen(versionLesen(APPIMAGE_RE.exec(n)[1]), teile) === 0),
      summen: dateien.includes(SUMMEN),
      neu: neuTextAus({ neu, skript }),
      zeit: st?.mtimeMs ?? 0,
    });
  }
  // Neueste zuerst; gleiche Version (z. B. „0.8.6“ und „0.8.6 Raster-Fix“): das jüngere Paket zuerst
  eintraege.sort((a, b) => versionVergleichen(b.teile, a.teile) || b.zeit - a.zeit);
  return { ordner: wurzel, eintraege, hinweise };
}

// Die neueste Version über `jetzige` oder null. Ist die jetzige Version unlesbar (Suffix wie „0.96.0-beta“, „dev“),
// wird nichts angeboten – sonst wäre jedes Paket im Update-Ordner „neuer“, auch ein altes (Downgrade).
function neuesteWaehlen(scan, jetzige) {
  const j = versionLesen(jetzige);
  if (!j) return null;
  return scan.eintraege.find((e) => versionVergleichen(e.teile, j) > 0) ?? null;
}

// ── Paketinhalt (pacman -Qip, ohne root) ───────────────────────────────────────────────────────────────────────
// Aus der Ausgabe von `LC_ALL=C pacman -Qip <datei>`: { name, version (pkgver ohne pkgrel), arch } bzw. null
function paketInfoLesen(ausgabe) {
  const feld = (name) => {
    const m = new RegExp(`^${name}\\s*:\\s*(.+?)\\s*$`, "m").exec(String(ausgabe));
    return m ? m[1] : null;
  };
  const name = feld("Name"), voll = feld("Version"), arch = feld("Architecture"); // sprache: fest
  if (!name || !voll) return null;
  const ohneEpoch = voll.replace(/^\d+:/, "");
  const strich = ohneEpoch.lastIndexOf("-");
  return { name, version: strich > 0 ? ohneEpoch.slice(0, strich) : ohneEpoch, arch };
}
// Prüft das Paket selbst (nicht nur den Dateinamen): Name formwerk, Version wie erwartet und neuer als die laufende
async function paketInhaltPruefen(kopie, eintrag, jetzige, ausfuehren) {
  let r;
  try {
    r = await ausfuehren(PACMAN, ["-Qip", kopie], { LC_ALL: "C", LANG: "C" });
  } catch (e) {
    throw new UpdateFehler("paket_unlesbar", tr`Paketangaben nicht lesbar (${e?.code ?? e?.message ?? e}) – Abbruch`);
  }
  const info = r.code === 0 ? paketInfoLesen(r.ausgabe) : null;
  if (!info) throw new UpdateFehler("paket_unlesbar", tr`${eintrag.paket} ist kein lesbares pacman-Paket – Abbruch`);
  if (info.name !== "formwerk") throw new UpdateFehler("paket_fremd", tr`${eintrag.paket} enthält das Paket „${kuerzen(einzeilig(info.name), 60)}“, nicht formwerk – Abbruch`);
  const v = versionLesen(info.version);
  if (!v || versionVergleichen(v, eintrag.teile) !== 0) throw new UpdateFehler("paket_version", tr`${eintrag.paket} enthält Version „${kuerzen(einzeilig(info.version), 40)}“ statt ${eintrag.version} – Abbruch`);
  const j = versionLesen(jetzige);
  if (!j || versionVergleichen(v, j) <= 0) throw new UpdateFehler("nicht_neuer", tr`Formwerk ${info.version} ist nicht neuer als ${jetzige} – kein Downgrade`);
  if (info.arch && info.arch !== "x86_64" && info.arch !== "any") throw new UpdateFehler("paket_arch", tr`${eintrag.paket} ist für ${info.arch} gebaut – Abbruch`);
  return info;
}

// ── Prüfen und Kopieren ────────────────────────────────────────────────────────────────────────────────────────
async function sha256Datei(datei) {
  const h = crypto.createHash("sha256");
  const strom = fs.createReadStream(datei, { flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
  for await (const stueck of strom) h.update(stueck);
  return h.digest("hex");
}

// Erwartete Prüfsumme aus SHA256SUMS des Versionsordners – wirft mit lesbarem Grund. `datei`: Paket (Vorgabe) oder AppImage
async function erwartetePruefsumme(eintrag, datei = eintrag.paket) {
  const text = await textLesen(path.join(eintrag.ordner, SUMMEN), GRENZEN.summen, { zuGross: new UpdateFehler("summen_zu_gross", tr`${SUMMEN} in „${eintrag.ordnerName}“ ist unplausibel groß – Abbruch.`) });
  if (text === null) throw new UpdateFehler("keine_summen", tr`In „${eintrag.ordnerName}“ fehlt ${SUMMEN} – Formwerk installiert nur geprüfte Pakete. Abbruch.`);
  const hex = pruefsummeAusListe(text, datei);
  if (!hex) throw new UpdateFehler("summe_fehlt", tr`${SUMMEN} in „${eintrag.ordnerName}“ nennt ${datei} nicht – Abbruch.`);
  return hex;
}

// Kopiert das Paket nach `zielOrdner` und hasht dabei genau die geschriebenen Bytes. Stimmt die Prüfsumme nicht,
// ist die Kopie wieder weg und es wird geworfen. Ergebnis: { kopie, hex }.
// o.datei: statt des Pakets diese Datei des Versionsordners (AppImage) · o.kopie: Zielpfad statt <zielOrdner>/<datei>
async function paketKopierenUndPruefen(eintrag, zielOrdner, o = {}) {
  const datei = o.datei ?? eintrag.paket;
  const erwartet = await erwartetePruefsumme(eintrag, datei);
  const quelle = path.join(eintrag.ordner, datei);
  const kopie = o.kopie ?? path.join(zielOrdner, datei);
  let ein;
  try {
    ein = await fsp.open(quelle, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch (e) {
    throw new UpdateFehler("paket_fehlt", tr`${datei} ist nicht lesbar (${e.code ?? e.message})`);
  }
  const h = crypto.createHash("sha256");
  try {
    const st = await ein.stat();
    if (!st.isFile()) throw new UpdateFehler("paket_fehlt", tr`${datei} ist keine normale Datei`);
    if (st.size > GRENZEN.paket) throw new UpdateFehler("paket_fehlt", tr`${datei} ist unplausibel groß`);
    const aus = await fsp.open(kopie, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try {
      const puffer = Buffer.allocUnsafe(1 << 20);
      for (;;) {
        const { bytesRead } = await ein.read(puffer, 0, puffer.length, null);
        if (!bytesRead) break;
        const stueck = puffer.subarray(0, bytesRead);
        h.update(stueck);
        await aus.write(stueck);
      }
      await aus.sync();
    } finally {
      await aus.close();
    }
  } finally {
    await ein.close();
  }
  const hex = h.digest("hex");
  if (hex !== erwartet) {
    await fsp.rm(kopie, { force: true });
    throw new UpdateFehler("summe_falsch", tr`Prüfsumme von ${datei} stimmt nicht mit ${SUMMEN} überein (erwartet ${erwartet.slice(0, 12)}…, ist ${hex.slice(0, 12)}…) – Paket beschädigt oder verändert, nichts installiert.`);
  }
  return { kopie, hex };
}

// ── Installieren ───────────────────────────────────────────────────────────────────────────────────────────────
// Echter Ausführer: spawn mit Argumentliste, ohne Shell; die letzten Bytes der Ausgabe fürs Protokoll
// Kein Zeitlimit: pkexec wartet auf das Passwort, danach läuft pacman als root – ein Abbruch von hier aus träfe nur
// pkexec, nicht pacman (halbe Installation, Sperre). Ende durch ein Signal meldet `signal`.
function echtAusfuehren(befehl, args, umgebung, o = {}) {
  return new Promise((erfuellen, ablehnen) => {
    let ausgabe = "";
    const p = spawn(befehl, args, { shell: false, stdio: ["ignore", "pipe", "pipe"], ...(umgebung && { env: { ...process.env, ...umgebung } }), ...(o.cwd && { cwd: o.cwd }) });
    const merken = (d) => (ausgabe = (ausgabe + d.toString("utf8")).slice(-GRENZEN.ausgabe));
    p.stdout.on("data", merken);
    p.stderr.on("data", merken);
    p.once("error", ablehnen);
    p.once("close", (code, signal) => erfuellen({ code: code ?? 1, signal: signal ?? null, ausgabe }));
  });
}

const letzteZeile = (ausgabe) => einzeilig(String(ausgabe ?? "").trim().split("\n").filter(Boolean).slice(-1)[0] ?? "");
const mitZeile = (text, ausgabe) => (letzteZeile(ausgabe) ? `${text} (${kuerzen(letzteZeile(ausgabe), 200)})` : text);

// Prüft, kopiert und installiert einen Eintrag:
//   1. Kopie + SHA-256 gegen SHA256SUMS  2. `pacman -Qip` (ohne root): Name formwerk, Version = erwartet > jetzige
//   3. o.bestaetigen(eintrag, hex) – nativer Dialog im Hauptprozess (Tests: Haken); false → Abbruch
//   4. pkexec pacman -U --noconfirm <kopie>
// o.arbeitsOrdner: darin entsteht ein frischer Unterordner „paket-…“ für die Kopie · o.jetzige: laufende Version ·
// o.ausfuehren(befehl, args, umgebung?) → { code, signal?, ausgabe } (Tests: Attrappe). Endet pkexec durch ein Signal,
// bleibt die Kopie liegen (pacman könnte noch laufen) – der nächste Start räumt sie weg (alteKopienAufraeumen).
async function installieren(eintrag, o) {
  const ausfuehren = o.ausfuehren ?? echtAusfuehren;
  await fsp.mkdir(o.arbeitsOrdner, { recursive: true, mode: 0o700 });
  const tmp = await fsp.mkdtemp(path.join(o.arbeitsOrdner, "paket-"));
  let liegenLassen = false;
  try {
    const { kopie, hex } = await paketKopierenUndPruefen(eintrag, tmp);
    await paketInhaltPruefen(kopie, eintrag, o.jetzige, ausfuehren);
    if (!o.bestaetigen || !(await o.bestaetigen(eintrag, hex))) throw new UpdateFehler("abgebrochen", tr("Installation abgebrochen – nichts geändert."));
    let r;
    try {
      r = await ausfuehren(PKEXEC, rootArgs("formwerk-update", kopie, hex));
    } catch (e) {
      throw new UpdateFehler(e?.code === "ENOENT" ? "pkexec_fehlt" : "pacman_fehler", e?.code === "ENOENT" ? tr`${PKEXEC} fehlt (polkit) – Installation nicht möglich` : tr`Start von pkexec fehlgeschlagen: ${e?.message ?? e}`);
    }
    if (r.signal) {
      liegenLassen = true;
      throw new UpdateFehler("unterbrochen", tr`pkexec wurde durch ${r.signal} beendet – pacman läuft womöglich noch. Bitte mit „pacman -Q formwerk“ prüfen und Formwerk neu starten.`);
    }
    if (r.code === 126) throw new UpdateFehler("abgelehnt", tr("Installation abgebrochen – die Passwortabfrage wurde abgebrochen oder abgelehnt. Es wurde nichts geändert."));
    if (r.code === 3) throw new UpdateFehler("summe_root", mitZeile(tr("Die Paketkopie hatte beim Installieren eine andere Prüfsumme als geprüft – nichts installiert"), r.ausgabe));
    if (r.code === 4) throw new UpdateFehler("pacman_fehler", mitZeile(tr("Das Paket ließ sich für die Installation nicht kopieren – nichts installiert"), r.ausgabe));
    if (r.code === 127) throw new UpdateFehler("keine_anmeldung", mitZeile(tr("Keine Anmeldung möglich – kein Polkit-Agent aktiv oder pacman nicht gefunden. Es wurde nichts installiert"), r.ausgabe));
    if (r.code !== 0) throw new UpdateFehler("pacman_fehler", mitZeile(tr`pacman meldet einen Fehler (Code ${r.code})`, r.ausgabe));
    return { version: eintrag.version, hex, ausgabe: r.ausgabe ?? "" };
  } finally {
    if (!liegenLassen) await fsp.rm(tmp, { recursive: true, force: true });
  }
}

// Beim Start: liegengebliebene Kopien „paket-*“/„appimage-*“ (Absturz, Signal) unter arbeitsOrdner löschen – nur echte
// Ordner mit diesem Namen, und nicht, solange pacman läuft (Sperrdatei). o.nutzerOrdner: dort zusätzlich halbe
// AppImage-Kopien „.Formwerk.AppImage.neu-*“ (nur normale Dateien). Rückgabe: Anzahl gelöschter Einträge.
async function alteKopienAufraeumen(arbeitsOrdner, o = {}) {
  const sperre = o.sperre ?? "/var/lib/pacman/db.lck";
  let n = 0;
  if (o.nutzerOrdner) {
    try {
      for (const d of await fsp.readdir(o.nutzerOrdner, { withFileTypes: true })) {
        if (!d.isFile() || !/^\.Formwerk\.AppImage\.neu-[A-Za-z0-9]{6}$/.test(d.name)) continue;
        await fsp.rm(path.join(o.nutzerOrdner, d.name), { force: true });
        n++;
      }
    } catch {
      /* Ordner weg – nichts zu tun */
    }
  }
  if (fs.existsSync(sperre)) return n;
  let eintraege;
  try {
    eintraege = await fsp.readdir(arbeitsOrdner, { withFileTypes: true });
  } catch {
    return n;
  }
  for (const d of eintraege) {
    if (!d.isDirectory() || !/^(paket|appimage)-[A-Za-z0-9]{6}$/.test(d.name)) continue;
    await fsp.rm(path.join(arbeitsOrdner, d.name), { recursive: true, force: true });
    n++;
  }
  return n;
}

// ── Installation „Für mich“ (Formwerk-Setup) ──────────────────────────────────────────────────────────────────
// installation.txt: Zeilen „schlüssel=wert“ (# Kommentar); mehrfache Schlüssel (datei=, ordner=) als Liste
function manifestLesen(text) {
  const m = { dateien: [], ordner: [] };
  for (const zeile of String(text).split("\n")) {
    if (!zeile || zeile.startsWith("#")) continue;
    const i = zeile.indexOf("=");
    if (i <= 0) continue;
    const k = zeile.slice(0, i), v = zeile.slice(i + 1);
    if (k === "datei") m.dateien.push(v);
    else if (k === "ordner") m.ordner.push(v);
    else if (!(k in m)) m[k] = v;
  }
  return m;
}
// Läuft diese Formwerk-Kopie als AppImage einer Installation „Für mich“? → { ordner, appimage, manifest } | null.
// Nur wenn APPIMAGE (vom AppImage-Laufzeitprogramm gesetzt) genau <ordner>/Formwerk.AppImage ist, eine normale Datei,
// und daneben installation.txt mit art=nutzer liegt.
function nutzerInstallationFinden(umgebung = process.env) {
  const roh = umgebung.APPIMAGE;
  if (typeof roh !== "string" || !path.isAbsolute(roh)) return null;
  let appimage;
  try {
    appimage = fs.realpathSync.native(roh);
    if (!fs.lstatSync(appimage).isFile()) return null;
  } catch {
    return null;
  }
  if (path.basename(appimage) !== NUTZER_APPIMAGE) return null;
  const ordner = path.dirname(appimage);
  let text;
  try {
    const st = fs.lstatSync(path.join(ordner, NUTZER_MANIFEST));
    if (!st.isFile() || st.size > GRENZEN.manifest) return null;
    text = fs.readFileSync(path.join(ordner, NUTZER_MANIFEST), "utf8");
  } catch {
    return null;
  }
  const manifest = manifestLesen(text);
  if (manifest.art !== "nutzer") return null;
  return { ordner, appimage, manifest };
}

// Wie ist diese Kopie von Formwerk installiert, und kann sie sich ersetzen?
// { art: "pacman" | "nutzer" | "test" | null, grund?, nutzer? (bei „nutzer“: { ordner, appimage, manifest }) }
function installArt({ TEST = false, plattform = process.platform, gepackt = false, execPath = process.execPath, umgebung = process.env, gibt = fs.existsSync, schreibbar = (p) => (fs.accessSync(p, fs.constants.W_OK), true) } = {}) {
  if (TEST) return { art: "test" };
  if (plattform !== "linux") return { art: null, grund: tr("Automatisch installieren geht nur unter Linux (pacman)") };
  if (!gepackt) return { art: null, grund: tr("Entwicklungsstart – installiert wird nur die App unter /opt/Formwerk") };
  if (umgebung.APPIMAGE) {
    const nutzer = nutzerInstallationFinden(umgebung);
    if (!nutzer) return { art: null, grund: tr("Formwerk läuft als AppImage – die neue Version liegt im Ordner") };
    try {
      schreibbar(nutzer.ordner);
    } catch {
      return { art: null, grund: tr`${nutzer.ordner} ist nicht beschreibbar` };
    }
    return { art: "nutzer", nutzer };
  }
  if (!execPath.startsWith("/opt/Formwerk/")) return { art: null, grund: tr("Formwerk ist nicht unter /opt/Formwerk installiert") };
  if (!gibt(PKEXEC)) return { art: null, grund: tr`${PKEXEC} fehlt (polkit)` };
  if (!gibt(PACMAN)) return { art: null, grund: tr`${PACMAN} fehlt` };
  return { art: "pacman" };
}

// ── Update einer Installation „Für mich“ (ohne pkexec) ─────────────────────────────────────────────────────────
// X-AppImage-Version aus formwerk.desktop (electron-builder schreibt sie hinein)
function desktopVersionLesen(text) {
  const m = /^X-AppImage-Version=(.+?)\s*$/m.exec(String(text));
  return m ? m[1] : null;
}
// Kleine Datei aus der geprüften AppImage-Kopie holen: `<kopie> --appimage-extract <muster>` in einem frischen Ordner
// (Laufzeit des AppImage, braucht kein FUSE) → Pfad unter squashfs-root oder null
async function ausAppImageHolen(kopie, muster, datei, arbeit, ausfuehren) {
  let r;
  try {
    r = await ausfuehren(kopie, ["--appimage-extract", muster], { LC_ALL: "C" }, { cwd: arbeit });
  } catch (e) {
    throw new UpdateFehler("appimage_unlesbar", tr`Neues AppImage lässt sich nicht lesen (${e?.code ?? e?.message ?? e}) – nichts geändert`);
  }
  if (r.code !== 0) throw new UpdateFehler("appimage_unlesbar", mitZeile(tr`Neues AppImage lässt sich nicht lesen (Code ${r.code}) – nichts geändert`, r.ausgabe));
  const p = path.join(arbeit, "squashfs-root", datei);
  try {
    const st = await fsp.lstat(p);
    return st.isFile() ? p : null;
  } catch {
    return null;
  }
}
// Datei atomar ersetzen: Inhalt neben das Ziel schreiben, dann rename
async function atomarSchreiben(ziel, inhalt, modus) {
  const tmp = path.join(path.dirname(ziel), `.${path.basename(ziel)}.neu-${process.pid}-${crypto.randomBytes(3).toString("hex")}`);
  try {
    await fsp.writeFile(tmp, inhalt, { mode: modus, flag: "wx" });
    await fsp.chmod(tmp, modus);
    await fsp.rename(tmp, ziel);
  } catch (e) {
    await fsp.rm(tmp, { force: true });
    throw e;
  }
}
// installation.txt: version= (und aktualisiert=) neu, alles andere bleibt (Dateiliste, Ordner)
function manifestMitVersion(text, version, jetzt = new Date()) {
  const zeilen = String(text).split("\n").filter((z) => !z.startsWith("aktualisiert="));
  const i = zeilen.findIndex((z) => z.startsWith("version="));
  if (i >= 0) zeilen[i] = `version=${version}`;
  else zeilen.push(`version=${version}`);
  const j = zeilen.findIndex((z) => z.startsWith("version="));
  zeilen.splice(j + 1, 0, `aktualisiert=${jetzt.toISOString()}`);
  return zeilen.join("\n");
}

// Ersetzt das AppImage einer Installation „Für mich“:
//   1. Formwerk-<v>.AppImage → <ordner>/.Formwerk.AppImage.neu-… kopieren, dabei gegen SHA256SUMS hashen
//   2. o.bestaetigen(eintrag, hex) – false → Abbruch, Kopie weg
//   3. formwerk.desktop aus der Kopie: X-AppImage-Version = erwartet, > jetzige; CLI-Bündel aus der Kopie
//   4. fern/formwerk-cli.mjs, dann Formwerk.AppImage per rename ersetzen, installation.txt auf die neue Version
// o.nutzer: { ordner, appimage } aus installArt · o.arbeitsOrdner · o.jetzige · o.ausfuehren(befehl, args, umgebung?, {cwd})
async function installierenNutzer(eintrag, o) {
  const ausfuehren = o.ausfuehren ?? echtAusfuehren;
  const { ordner } = o.nutzer;
  const ziel = path.join(ordner, NUTZER_APPIMAGE);
  if (!eintrag.appimage) throw new UpdateFehler("kein_appimage", tr`In „${eintrag.ordnerName}“ fehlt Formwerk-${eintrag.version}.AppImage – für die Installation „Für mich“ nötig. Abbruch.`);
  const m = APPIMAGE_RE.exec(eintrag.appimage);
  const v = m && versionLesen(m[1]);
  if (!v || versionVergleichen(v, eintrag.teile) !== 0) throw new UpdateFehler("paket_version", tr`${eintrag.appimage} passt nicht zu Version ${eintrag.version} – Abbruch`);
  const j = versionLesen(o.jetzige);
  if (!j || versionVergleichen(v, j) <= 0) throw new UpdateFehler("nicht_neuer", tr`Formwerk ${eintrag.version} ist nicht neuer als ${o.jetzige} – kein Downgrade`);
  await fsp.mkdir(o.arbeitsOrdner, { recursive: true, mode: 0o700 });
  const arbeit = await fsp.mkdtemp(path.join(o.arbeitsOrdner, "appimage-"));
  const kopie = path.join(ordner, `.${NUTZER_APPIMAGE}.neu-${path.basename(arbeit).slice(-6)}`);
  let ersetzt = false;
  try {
    const { hex } = await paketKopierenUndPruefen(eintrag, ordner, { datei: eintrag.appimage, kopie });
    await fsp.chmod(kopie, 0o700);
    if (!o.bestaetigen || !(await o.bestaetigen(eintrag, hex))) throw new UpdateFehler("abgebrochen", tr("Installation abgebrochen – nichts geändert."));
    // Noch dieselbe Datei? (Dialog kann dauern) – erst dann ausführen bzw. einsetzen
    const nochGleich = async (wann) => {
      if ((await sha256Datei(kopie)) !== hex) throw new UpdateFehler("summe_falsch", tr`Die geprüfte Kopie von ${eintrag.appimage} wurde ${wann} verändert – nichts geändert.`);
    };
    await nochGleich(tr("nach der Bestätigung"));
    // Version aus dem AppImage selbst
    const desktop = await ausAppImageHolen(kopie, "*.desktop", "formwerk.desktop", arbeit, ausfuehren);
    const text = desktop && (await textLesen(desktop, GRENZEN.desktop));
    const innen = text && desktopVersionLesen(text);
    if (!innen) throw new UpdateFehler("appimage_unlesbar", tr`${eintrag.appimage} enthält keine lesbare Versionsangabe – nichts geändert`);
    const vi = versionLesen(innen);
    if (!vi || versionVergleichen(vi, eintrag.teile) !== 0) throw new UpdateFehler("paket_version", tr`${eintrag.appimage} enthält Version „${kuerzen(einzeilig(innen), 40)}“ statt ${eintrag.version} – nichts geändert`);
    // CLI-Bündel (fern/formwerk-cli.mjs) mitziehen, damit formwerk-cli zur App passt
    // fehlt es oder lässt es sich nicht lesen, bleibt das alte – das App-Update scheitert daran nicht
    let cliInhalt = null;
    try {
      const cli = await ausAppImageHolen(kopie, "resources/fern/*", "resources/fern/formwerk-cli.mjs", arbeit, ausfuehren);
      cliInhalt = cli && (await textLesen(cli, GRENZEN.cli));
    } catch {
      cliInhalt = null;
    }
    await fsp.chmod(kopie, 0o755);
    await nochGleich(tr("vor dem Einsetzen"));
    await fsp.rename(kopie, ziel);
    ersetzt = true;
    // CLI-Bündel erst nach dem erfolgreichen Tausch (sonst passte die CLI zur alten App); scheitert es, bleibt das alte
    let cliFehler = null;
    if (cliInhalt) {
      try {
        await fsp.mkdir(path.join(ordner, "fern"), { recursive: true });
        await atomarSchreiben(path.join(ordner, "fern", "formwerk-cli.mjs"), cliInhalt, 0o644);
      } catch (e) {
        cliFehler = String(e?.message ?? e);
        cliInhalt = null;
      }
    }
    // installation.txt nachziehen (Fehler hier: das neue AppImage ist schon da – nur protokollieren)
    let manifestFehler = null;
    try {
      const mt = await textLesen(path.join(ordner, NUTZER_MANIFEST), GRENZEN.manifest);
      if (mt !== null) await atomarSchreiben(path.join(ordner, NUTZER_MANIFEST), manifestMitVersion(mt, eintrag.version), 0o644);
    } catch (e) {
      manifestFehler = String(e?.message ?? e);
    }
    const hinweise = [manifestFehler && tr`installation.txt nicht aktualisiert: ${manifestFehler}`, cliFehler && tr`CLI-Bündel nicht ersetzt: ${cliFehler}`].filter(Boolean);
    return { version: eintrag.version, hex, ausgabe: hinweise.join(" · "), cli: !!cliInhalt };
  } finally {
    if (!ersetzt) await fsp.rm(kopie, { force: true });
    await fsp.rm(arbeit, { recursive: true, force: true });
  }
}

const fehlerAntwort = (e) => ({ ok: false, code: e instanceof UpdateFehler ? e.code : "intern", text: String(e?.message ?? e).slice(0, 600) });
// Was die Oberfläche von einem Eintrag sieht (keine Pfade außer dem Ordnernamen)
// Für „nutzer“ braucht es das AppImage im Versionsordner, sonst das .pacman (das hat jeder Eintrag)
function fundFuerOberflaeche(e, art) {
  const ohneAppImage = art.art === "nutzer" && !e.appimage;
  const grund = ohneAppImage ? tr`In „${e.ordnerName}“ fehlt Formwerk-${e.version}.AppImage` : art.grund;
  return { version: e.version, ordnerName: e.ordnerName, neu: e.neu, summen: e.summen, installierbar: !!art.art && !ohneAppImage, ...(art.art && { art: art.art }), ...(grund && { grund }) };
}

// ── Quellordner (gehört dem Hauptprozess) ────────────────────────────────────────────────────────────────────
// <userData>/updater.json { "ordner": "…" }. Die Oberfläche liefert nie einen Pfad: ändern nur über den nativen
// Ordner-Dialog (update-ordner-waehlen) oder zurücksetzen (update-ordner-standard: kein Ordner). Eine Vorgabe gibt es
// nicht – fehlt die Datei, ist sie kaputt oder ohne Eintrag, ist kein Ordner gewählt (null) und es wird nicht gesucht.
// Ein gespeicherter Ordner gilt weiter, auch in der Form ~/… (wird beim Suchen aufgelöst).
function ordnerLesen(datei) {
  try {
    const j = JSON.parse(fs.readFileSync(datei, "utf8"));
    if (typeof j?.ordner === "string" && j.ordner.trim() && j.ordner.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(j.ordner)) return j.ordner;
  } catch {
    /* fehlt oder kaputt → kein Ordner */
  }
  return null;
}
// ordner = null: zurücksetzen, die Datei hält dann keinen Ordner mehr
async function ordnerSchreiben(datei, ordner) {
  await fsp.mkdir(path.dirname(datei), { recursive: true });
  await require("./atomar.cjs").atomarSchreiben(datei, JSON.stringify(ordner ? { ordner } : {}));
}

// ── IPC (main.cjs) ─────────────────────────────────────────────────────────────────────────────────────────────
// update-stand() → { ok, ordner (null: keiner gewählt) } · update-ordner-waehlen() / update-ordner-standard() (zurück
// auf „kein Ordner“) → wie update-stand · update-suchen() → { ok, jetzige, ordner, fund | null } (ohne Ordner: Fehler
// kein_ordner) · update-installieren(version, ordnerName) → { ok, version } · update-neustart() ·
// update-ordner-zeigen(version, ordnerName). Fehler kommen als { ok: false, code, text }.
// Installiert wird nur nach dem nativen Bestätigungsdialog hier im Hauptprozess – ein Klick in der Oberfläche allein
// reicht nicht. Testmodus (E2E): Haken in app.formwerkUpdate statt Dialogen und pkexec.
function updaterAnmelden({ ipcMain, app, shell, dialog, fenster = () => null, pruefen, dialogErlauben = () => {}, protokoll = () => {}, TEST = false, nutzerDatei, umgebung = process.env, neustarten }) {
  const KONFIG = nutzerDatei("updater.json");
  const ARBEIT = nutzerDatei("update");
  let letzterOrdner = null; // was zuletzt gesucht wurde – installiert wird nur aus diesem Ordner
  let laeuft = false;
  let neustartArt = null; // nach einem Update „Für mich“: Neustart über das AppImage
  const jetzige = () => (TEST && umgebung.FORMWERK_TEST_VERSION) || app.getVersion();
  const art = () => installArt({ TEST, gepackt: app.isPackaged, umgebung });
  // Test-Haken: im E2E-Testmodus nie pkexec, nie ein nativer Dialog. ordnerWahl: was der „Ordner-Dialog“ liefert
  // (null = abgebrochen); bestaetigung: Antwort des Bestätigungsdialogs; aufrufe/dialoge: was passiert wäre.
  const haken = { aufrufe: [], dialoge: [], neustarts: 0, ordnerWahl: null, bestaetigung: true };
  app.formwerkUpdate = haken;
  const testAusfuehren = async (befehl, args) => {
    const datei = befehl === PKEXEC ? args[4] : args[args.length - 1]; // pkexec /bin/sh -c SKRIPT name <paket> …
    if (befehl === PACMAN && args[0] === "-Qip") {
      // Paketangaben: aus einer ersten Zeile „#PKGINFO name version“ der Test-Datei, sonst passend zum Dateinamen
      const kopf = /^#PKGINFO (\S+) (\S+)/.exec((await fsp.readFile(datei, "utf8")).slice(0, 200));
      const v = kopf ? kopf[2] : paketVersion(path.basename(datei))?.join(".");
      return { code: 0, ausgabe: tr`Name            : ${kopf ? kopf[1] : "formwerk"}\nVersion         : ${v}-1\nArchitecture    : x86_64\n` };
    }
    haken.aufrufe.push({ befehl, args, existiert: fs.existsSync(datei), hex: await sha256Datei(datei) });
    const code = Number(umgebung.FORMWERK_TEST_UPDATE_CODE ?? 0);
    return { code, ausgabe: code ? tr("Fehler: Test-Haken") : tr("Test-Haken: nichts installiert") };
  };
  const bestaetigen = async (e, hex, nutzer = false) => {
    // Ehrlich über die Prüfung: SHA256SUMS liegt im selben Ordner wie die Datei – es zeigt, dass sie unversehrt ist, nicht
    // von wem sie kommt
    const pruefung = tr`Geprüft ist nur, dass die Datei unversehrt zur Liste SHA256SUMS im selben Ordner passt – nicht, woher sie stammt. Wer in den Ordner schreiben kann, kann auch die Liste ändern.`;
    const text = nutzer
      ? { message: tr`Formwerk ${e.version} installieren?`, detail: tr`AppImage ${e.appimage}\naus ${e.ordner}\nSHA-256 ${hex}\n\n${pruefung}\n\nDas neue Programm wird dabei ausgeführt (zum Auspacken) und ersetzt dann die Installation „Für mich“ (ohne Passwort). Nur aus einem Ordner installieren, dem man vertraut. Danach Formwerk neu starten.` }
      : { message: tr`Formwerk ${e.version} installieren?`, detail: `Paket ${e.paket}\naus ${e.ordner}\nSHA-256 ${hex}\n\n${pruefung}\n\nInstalliert wird mit den Rechten des Systems; Skripte im Paket laufen dabei als Administrator. Nur aus einem Ordner installieren, dem man vertraut.\n\nDas System fragt gleich nach dem Passwort (Polkit). Danach Formwerk neu starten.` };
    if (TEST) {
      haken.dialoge.push(text);
      return haken.bestaetigung === true;
    }
    dialogErlauben();
    const f = fenster();
    const o = { type: "question", buttons: [tr("Abbrechen"), tr("Installieren")], defaultId: 0, cancelId: 0, noLink: true, title: tr("Formwerk aktualisieren"), ...text };
    const r = f ? await dialog.showMessageBox(f, o) : await dialog.showMessageBox(o);
    return r.response === 1;
  };
  const stand = () => ({ ok: true, ordner: ordnerLesen(KONFIG) });
  const eintragHolen = async (version, ordnerName) => {
    if (!letzterOrdner) throw new UpdateFehler("nicht_gesucht", tr("Erst nach Updates suchen"));
    if (typeof version !== "string" || typeof ordnerName !== "string") throw new UpdateFehler("params", tr("Version fehlt"));
    const scan = await quelleScannen(letzterOrdner);
    const e = scan.eintraege.find((x) => x.version === version && x.ordnerName === ordnerName);
    if (!e) throw new UpdateFehler("nicht_gefunden", tr`Formwerk ${version} liegt nicht mehr im Update-Ordner`);
    return e;
  };
  // Liegengebliebene Kopien eines früheren Laufs (Absturz, Signal) weg – noch läuft hier keine Installation
  const startArt = art();
  void alteKopienAufraeumen(ARBEIT, { nutzerOrdner: startArt.art === "nutzer" ? startArt.nutzer.ordner : undefined }).then((n) => n && protokoll("[update]", `${n} alte Paket-Kopie(n) aufgeräumt`)).catch(() => {});

  ipcMain.handle("update-stand", async (ev) => (pruefen(ev), stand()));
  ipcMain.handle("update-ordner-waehlen", async (ev) => {
    pruefen(ev);
    try {
      let wahl;
      if (TEST) wahl = haken.ordnerWahl;
      else {
        dialogErlauben();
        const o = { title: tr("Update-Ordner wählen"), properties: ["openDirectory"], defaultPath: ordnerAufloesenOderHeim(ordnerLesen(KONFIG)) };
        const f = fenster();
        const r = f ? await dialog.showOpenDialog(f, o) : await dialog.showOpenDialog(o);
        wahl = r.canceled ? null : r.filePaths[0];
      }
      if (typeof wahl !== "string" || !wahl) return { ...stand(), abgebrochen: true };
      const echt = ordnerAufloesen(wahl);
      await ordnerSchreiben(KONFIG, echt);
      letzterOrdner = null;
      return stand();
    } catch (e) {
      return fehlerAntwort(e);
    }
  });
  // Zurücksetzen auf die Vorgabe: kein Ordner – gesucht wird erst wieder, wenn einer gewählt ist
  ipcMain.handle("update-ordner-standard", async (ev) => {
    pruefen(ev);
    try {
      await ordnerSchreiben(KONFIG, null);
      letzterOrdner = null;
      return stand();
    } catch (e) {
      return fehlerAntwort(e);
    }
  });
  ipcMain.handle("update-suchen", async (ev) => {
    pruefen(ev);
    try {
      const ordner = ordnerLesen(KONFIG);
      if (!ordner) throw new UpdateFehler("kein_ordner", tr("Kein Update-Ordner gewählt – unter Einstellungen → Allgemein → Updates einen wählen"));
      const scan = await quelleScannen(ordner);
      letzterOrdner = scan.ordner;
      for (const h of scan.hinweise) protokoll("[update]", "übersprungen:", h);
      if (!versionLesen(jetzige())) throw new UpdateFehler("version_unlesbar", tr`Laufende Version „${jetzige()}“ ist nicht vergleichbar – kein Update angeboten`);
      const fund = neuesteWaehlen(scan, jetzige());
      return { ok: true, jetzige: jetzige(), ordner: scan.ordner, fund: fund && fundFuerOberflaeche(fund, art()) };
    } catch (e) {
      return fehlerAntwort(e);
    }
  });
  ipcMain.handle("update-installieren", async (ev, version, ordnerName) => {
    pruefen(ev);
    if (laeuft) return fehlerAntwort(new UpdateFehler("laeuft", tr("Eine Installation läuft schon")));
    laeuft = true;
    try {
      const a = art();
      if (!a.art) throw new UpdateFehler("nicht_installierbar", a.grund);
      const e = await eintragHolen(version, ordnerName);
      const j = versionLesen(jetzige());
      if (!j) throw new UpdateFehler("version_unlesbar", tr`Laufende Version „${jetzige()}“ ist nicht vergleichbar`);
      if (versionVergleichen(e.teile, j) <= 0) throw new UpdateFehler("nicht_neuer", tr`Formwerk ${e.version} ist nicht neuer als ${jetzige()}`);
      protokoll("[update]", `installiere ${e.version} aus ${e.ordner}`);
      const r =
        a.art === "nutzer"
          ? await installierenNutzer(e, { nutzer: a.nutzer, arbeitsOrdner: ARBEIT, jetzige: jetzige(), bestaetigen: (x, hex) => bestaetigen(x, hex, true), ausfuehren: echtAusfuehren })
          : await installieren(e, { arbeitsOrdner: ARBEIT, jetzige: jetzige(), bestaetigen, ausfuehren: a.art === "test" ? testAusfuehren : echtAusfuehren });
      neustartArt = a.art;
      protokoll("[update]", `${e.version} installiert (sha256 ${r.hex})`, einzeilig(r.ausgabe).slice(-300));
      return { ok: true, version: r.version };
    } catch (e) {
      protokoll("[update]", "abgebrochen:", e?.code ?? "", e?.message ?? e);
      return fehlerAntwort(e);
    } finally {
      laeuft = false;
    }
  });
  ipcMain.handle("update-ordner-zeigen", async (ev, version, ordnerName) => {
    pruefen(ev);
    try {
      const e = await eintragHolen(version, ordnerName);
      if (!TEST) {
        const fehler = await shell.openPath(e.ordner);
        if (fehler) throw new UpdateFehler("intern", fehler);
      }
      return { ok: true };
    } catch (e) {
      return fehlerAntwort(e);
    }
  });
  ipcMain.handle("update-neustart", async (ev) => {
    pruefen(ev);
    haken.neustarts++;
    if (TEST) return { ok: true };
    protokoll("[update]", "Neustart nach dem Update");
    // Im AppImage zeigt execPath in den (gleich verschwindenden) Einhängeordner – neu starten über die AppImage-Datei,
    // die jetzt die neue Version ist
    // Nur Schalter übernehmen – ein Projekt aus der Befehlszeile soll nach dem Update nicht noch einmal aufgehen
    const args = neustartArgs(process.argv);
    if (neustartArt === "nutzer" && umgebung.APPIMAGE) app.relaunch({ execPath: umgebung.APPIMAGE, args });
    else app.relaunch({ args });
    neustarten?.();
    return { ok: true };
  });
}
// Argumente für den Neustart: nur Schalter (--x, --x=y) – keine Projektpfade (electron/startdatei.cjs)
const neustartArgs = (argv) => argv.slice(1).filter((a) => typeof a === "string" && a.startsWith("-"));
// Startordner des Ordner-Dialogs: der eingestellte Ordner, sonst das Heimverzeichnis
function ordnerAufloesenOderHeim(roh) {
  try {
    return ordnerAufloesen(roh);
  } catch {
    return os.homedir();
  }
}

module.exports = {
  SUMMEN, PKEXEC, PACMAN, GRENZEN, UpdateFehler,
  versionLesen, versionVergleichen, ordnerVersion, paketVersion, pruefsummeAusListe, summenText, neuTextAus, kuerzen,
  ordnerAufloesen, quelleScannen, neuesteWaehlen, sha256Datei, erwartetePruefsumme, paketKopierenUndPruefen, installieren,
  installArt, echtAusfuehren, updaterAnmelden, paketInfoLesen, paketInhaltPruefen, alteKopienAufraeumen, ordnerLesen, ordnerSchreiben,
  ROOT_SKRIPT, ROOT_SH, rootArgs, neustartArgs, NUTZER_MANIFEST, NUTZER_APPIMAGE, manifestLesen, nutzerInstallationFinden, installierenNutzer, desktopVersionLesen, manifestMitVersion, fundFuerOberflaeche,
};
