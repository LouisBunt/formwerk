// Plugin-Regal (docs/plugins.md#verteilen): woher die Zell-Plugins kommen.
//   mitgeliefert – <resources>/plugins/<id>/ im Paket (extraResources), im Entwicklungsstart <repo>/formwerk/plugins/
//   nutzer       – ~/Formwerk/Plugins/<id>/ (sichtbar, wie ein VST-Ordner: hineinlegen genügt)
// Ein Plugin ist ein Ordner mit plugin.json und plugin.js; ein `.fwplugin` ist derselbe Ordner als Zip. Dieses Modul
// liest Ordner, prüft Manifeste, packt Pakete aus und merkt sich, welche Plugins aus sind – nach dem Muster des
// Rezept-Regals (Id-Regex, Größen, O_NOFOLLOW, nur normale Dateien). Aus einem Paket werden nur Dateien mit fest
// bekannten Namen geschrieben, nie ein Pfad aus dem Zip – Zip-Slip gibt es so nicht. Ein ersetzter Plugin-Ordner geht
// nie verloren (Papierkorb, sonst umbenannt daneben). Plugin-Code führt hier niemand aus: er geht als Text an die
// Zelle (src/plugins/wirt.ts). Kein Electron-Import: Hauptprozess und Tests rufen dieselben Funktionen
// (scripts/plugin-regal-test.ts); regalAnmelden bekommt Electron hineingereicht.
"use strict";
const { tr } = require("./sprache.cjs");

const fs = require("node:fs/promises");
const { constants: K } = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const zlib = require("node:zlib");
const { PLUGIN_ID } = require("./zelle.cjs");

const MAX_MANIFEST = 64 * 1024;
const MAX_CODE = 8 * 1024 * 1024;
const MAX_BEILAGE = 256 * 1024;
const MAX_PAKET = 16 * 1024 * 1024;
const MAX_EINTRAEGE = 64;
const MAX_PLUGINS = 200;
const PAKET_ENDUNG = ".fwplugin";
// Was ein Paket außer Manifest und Code mitbringen darf (Text, wird nur abgelegt): Lizenz und Beschreibung
const BEILAGEN = Object.freeze(["LIESMICH.md", "README.md", "LICENSE", "LICENSE.md", "LICENSE.txt", "LIZENZ.md", "LIZENZ.txt"]);
const KERN_DATEIEN = Object.freeze(["plugin.json", "plugin.js"]);
const LESEN = K.O_RDONLY | (K.O_NOFOLLOW ?? 0) | (K.O_NONBLOCK ?? 0);
// Plugin-Id: Zellen-Host (zelle.cjs) und registriere (src/plugins/anmeldung.ts) zugleich – beginnt also mit einem
// Buchstaben, endet nicht mit „-“; nie ein Windows-Gerätename (ein Ordner „nul“ wäre dort ein Gerät)
const ID_REGEL = /^[a-z](?:[a-z0-9-]{0,55}[a-z0-9])?$/;
const GERAET = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
// Kein „--“ (Trenner im Namensraum <id>--<art>, bruecke.ts zellenArt) und keine Ziffer direkt nach „-“ (die Befehls-
// Kennung schreibt „-x“ als „X“ – „kiste-2“ und „kiste2“ fielen sonst zusammen)
const idGut = (id) => typeof id === "string" && ID_REGEL.test(id) && PLUGIN_ID.test(id) && !GERAET.test(id) && !id.includes("--") && !/-\d/.test(id);
// Die Plugins, die noch fest eingebaut sind (src/plugins/mitgeliefert.ts, noch nicht in Zellen): ihre
// Ids sind reserviert wie die der mitgelieferten Zell-Plugins – ein Zell-Plugin gleichen Namens bekäme sonst still das
// Abmelden des eingebauten (scripts/plugin-anmeldung-test.ts hält die Liste mit dem Register gleich)
const EINGEBAUT = Object.freeze(["bajonett", "gehaeuse", "inlay", "magnet", "scharnier"]);
// Im Zustimmungsdialog ließen sich sonst falsche Zeilen vortäuschen: Steuer-, Format- und Richtungszeichen
// (Zeilenumbruch, U+202E …), andere Leerzeichen als U+0020, Läufe aus Leerzeichen und unsichtbar gezeichnete Zeichen
// (Hangul-Füller, Braille-Leerzeichen …), die mit dem Zeilenumbruch des Dialogs eine eigene Zeile erzwingen; dazu
// Stapel aus mehr als zwei Kombinationszeichen. Gilt für Name, Autor und Beschreibung (nach NFC).
const STEUERZEICHEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const FUELLZEICHEN = /[\u115F\u1160\u17B4\u17B5\u2800\u3164\uFFA0]|[^\S ]|\p{Zs}(?<! )| {2}|\p{M}{3}/u;
// Zwischenstände beim Installieren: .<id>.<12 hex>.tmp (neuer Stand im Bau) und .<id>.<12 hex>.alt (bisheriger Stand)
const ZWISCHENSTAND = /^\.([a-z0-9-]{1,57})\.[0-9a-f]{12}\.(tmp|alt)$/;

class RegalFehler extends Error {
  constructor(code, text) {
    super(text);
    this.code = code; // params | nicht_gefunden | zu_gross | datei_existiert | vergeben | paket
  }
}

const kurz = (s, n = 60) => String(s).slice(0, n);
const lesbar = (s, n = 60) => kurz(s, n).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");

// Eine Datei lesen: Verweise, Geräte, FIFOs → params; über max → zu_gross (gelesen werden höchstens max+1 Bytes)
async function dateiLesen(datei, max, was) {
  let h;
  try {
    h = await fs.open(datei, LESEN);
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") throw new RegalFehler("nicht_gefunden", tr`${was} fehlt`);
    if (e.code === "ELOOP" || e.code === "EMLINK") throw new RegalFehler("params", tr`${was} ist ein Verweis – nur normale Dateien`);
    throw e;
  }
  try {
    const st = await h.stat();
    if (!st.isFile()) throw new RegalFehler("params", tr`${was} ist keine normale Datei`);
    if (st.size > max) throw new RegalFehler("zu_gross", tr`${was} ist größer als ${Math.round(max / 1024)} KB`);
    const puffer = Buffer.alloc(max + 1);
    let n = 0;
    for (;;) {
      const { bytesRead } = await h.read(puffer, n, puffer.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
      if (n > max) throw new RegalFehler("zu_gross", tr`${was} ist größer als ${Math.round(max / 1024)} KB`);
    }
    return puffer.subarray(0, n);
  } finally {
    await h.close();
  }
}

const text = (roh, feld, max, pflicht) => {
  if (roh === undefined && !pflicht) return undefined;
  if (typeof roh !== "string" || !roh.trim()) throw new RegalFehler("params", tr`plugin.json: „${feld}“ muss ein Text sein`);
  const wert = roh.normalize("NFC").trim();
  if (wert.length > max) throw new RegalFehler("params", tr`plugin.json: „${feld}“ hat mehr als ${max} Zeichen`);
  if (STEUERZEICHEN.test(wert)) throw new RegalFehler("params", tr`plugin.json: „${feld}“ enthält Zeilenumbrüche, Steuer- oder Richtungszeichen`);
  if (FUELLZEICHEN.test(wert)) throw new RegalFehler("params", tr`plugin.json: „${feld}“ enthält Leerraum-Läufe, besondere Leerzeichen oder unsichtbare Zeichen`);
  return wert;
};

/**
 * Prüft ein Manifest (Bytes oder Text). `ordnerId` (optional): der Ordnername, der zur Id passen muss.
 * Liefert { id, name, version, api, beschreibung?, autor? } – unbekannte Felder fallen weg.
 */
function manifestPruefen(roh, ordnerId) {
  let m;
  try {
    m = JSON.parse(Buffer.isBuffer(roh) ? roh.toString("utf8") : String(roh));
  } catch {
    throw new RegalFehler("params", tr("plugin.json ist kein gültiges JSON"));
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new RegalFehler("params", tr("plugin.json ist kein Objekt"));
  if (!idGut(m.id)) throw new RegalFehler("params", tr`plugin.json: Id „${lesbar(m.id)}“ ist ungültig (a–z, 0–9 und -, beginnt mit einem Buchstaben, höchstens 57 Zeichen, kein - am Ende, kein „--“, keine Ziffer direkt nach -, kein Gerätename wie nul/con)`);
  if (ordnerId !== undefined && m.id !== ordnerId) throw new RegalFehler("params", tr`plugin.json nennt die Id „${m.id}“, der Ordner heißt „${lesbar(ordnerId)}“`);
  if (m.api !== 1) throw new RegalFehler("params", tr`plugin.json: api ${lesbar(JSON.stringify(m.api) ?? "fehlt", 20)} – diese Formwerk-Version kennt api 1`);
  const version = text(m.version ?? "0.0.0", "version", 40, true);
  if (!/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(version)) throw new RegalFehler("params", tr`plugin.json: Version „${lesbar(version, 40)}“ ist keine Versionsnummer wie 1.2.0`);
  const beschreibung = text(m.beschreibung, "beschreibung", 300, false);
  const autor = text(m.autor, "autor", 80, false);
  return { id: m.id, name: text(m.name, "name", 80, true), version, api: 1, ...(beschreibung && { beschreibung }), ...(autor && { autor }) };
}

// Prüfsumme über Manifest und Code (die Teile, die laufen): ein künftiges „Immer erlauben“ hängt an Id und dieser Summe
function pruefsumme(manifest, code) {
  const h = crypto.createHash("sha256");
  for (const [name, bytes] of [["plugin.json", manifest], ["plugin.js", code]]) h.update(`${name}\0${bytes.length}\0`).update(bytes);
  return h.digest("hex");
}

// Ein Plugin-Ordner: { manifest, code (Text), hash }
async function ordnerLesen(ordner, ordnerId) {
  const m = await dateiLesen(path.join(ordner, "plugin.json"), MAX_MANIFEST, "plugin.json");
  const manifest = manifestPruefen(m, ordnerId);
  const c = await dateiLesen(path.join(ordner, "plugin.js"), MAX_CODE, "plugin.js");
  return { manifest, code: c.toString("utf8"), hash: pruefsumme(m, c) };
}

// Unterordner, die ein Plugin sein wollen: echte Ordner (kein Verweis) mit einem Namen nach der Host-Regel. Versteckte,
// Zwischenstände und umbenannte alte Stände („kiste.alt-…“) zählen nie; eine Id, die nur an der strengeren Regel
// scheitert („3d-box“), steht als ungültig in der Liste – mit Grund statt stillem Fehlen.
async function unterordner(ordner) {
  let eintraege;
  try {
    eintraege = await fs.readdir(ordner, { withFileTypes: true });
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return [];
    throw e;
  }
  return eintraege.filter((e) => e.isDirectory() && PLUGIN_ID.test(e.name)).map((e) => e.name).sort();
}

/**
 * Alle Plugins aller Quellen, in Quellen-Reihenfolge (mitgeliefert zuerst). Ein kaputtes Plugin steht mit `ungueltig`
 * da, eine schon vergebene Id auch (die erste Quelle gewinnt). `aus`: Ids, die der Nutzer abgeschaltet hat. Eine
 * Quelle, die sich nicht lesen lässt, fehlt (o.beiFehler erfährt es) – die anderen kommen trotzdem.
 * quellen: [{ quelle: "mitgeliefert" | "nutzer", ordner }]
 */
async function liste(quellen, aus = [], o = {}) {
  const ausSet = new Set(aus);
  const vergeben = new Map();
  const ergebnis = [];
  for (const { quelle, ordner } of quellen) {
    let ids;
    try {
      ids = await unterordner(ordner);
    } catch (e) {
      o.beiFehler?.(quelle, ordner, e);
      continue;
    }
    for (const id of ids) {
      if (ergebnis.length >= MAX_PLUGINS) break;
      const eintrag = { id, name: id, version: "", quelle, aktiv: !ausSet.has(id) };
      try {
        const { manifest, hash } = await ordnerLesen(path.join(ordner, id), id);
        Object.assign(eintrag, manifest, { hash });
        delete eintrag.api;
        if (vergeben.has(id)) eintrag.ungueltig = tr`Id „${id}“ ist schon vergeben (${vergeben.get(id)})`;
        else if (EINGEBAUT.includes(id)) eintrag.ungueltig = tr`Id „${id}“ gehört einem eingebauten Plugin`;
      } catch (e) {
        eintrag.ungueltig = kurz(e?.message ?? e, 200);
      }
      if (!vergeben.has(id)) vergeben.set(id, quelle);
      ergebnis.push(eintrag);
    }
  }
  return ergebnis;
}

/** Ein Plugin zum Starten: { plugin: { id, name, version, code }, hash, quelle } – aus der ersten Quelle, die es hat. */
async function lesen(quellen, id) {
  if (!idGut(id)) throw new RegalFehler("params", tr`Plugin-Id „${lesbar(id)}“ ist ungültig`);
  for (const { quelle, ordner } of quellen) {
    let ids;
    try {
      ids = await unterordner(ordner);
    } catch {
      continue; // unlesbare Quelle: wie in liste()
    }
    if (!ids.includes(id)) continue;
    const { manifest, code, hash } = await ordnerLesen(path.join(ordner, id), id);
    return { plugin: { id, name: manifest.name, version: manifest.version, code }, hash, quelle };
  }
  throw new RegalFehler("nicht_gefunden", tr`Plugin „${id}“ gibt es nicht`);
}

// ── .fwplugin: ein schlichtes Zip (ohne Zip64, ohne Verschlüsselung), gespeichert oder mit Deflate ──

function zipEintraege(zip) {
  const min = 22;
  if (zip.length < min) throw new RegalFehler("paket", tr("Das Paket ist kein Zip"));
  // Ende des Inhaltsverzeichnisses: von hinten suchen (Kommentar bis 64 KB)
  let ende = -1;
  for (let i = zip.length - min; i >= Math.max(0, zip.length - min - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      ende = i;
      break;
    }
  }
  if (ende < 0) throw new RegalFehler("paket", tr("Das Paket ist kein Zip"));
  const anzahl = zip.readUInt16LE(ende + 10);
  const groesse = zip.readUInt32LE(ende + 12);
  const start = zip.readUInt32LE(ende + 16);
  if (anzahl === 0xffff || start === 0xffffffff) throw new RegalFehler("paket", tr("Zip64-Pakete werden nicht gelesen"));
  if (anzahl > MAX_EINTRAEGE) throw new RegalFehler("paket", tr`Das Paket hat mehr als ${MAX_EINTRAEGE} Einträge`);
  if (start + groesse > ende) throw new RegalFehler("paket", tr("Das Inhaltsverzeichnis des Pakets ist kaputt"));
  const eintraege = [];
  let p = start;
  for (let i = 0; i < anzahl; i++) {
    if (p + 46 > ende || zip.readUInt32LE(p) !== 0x02014b50) throw new RegalFehler("paket", tr("Das Inhaltsverzeichnis des Pakets ist kaputt"));
    const flags = zip.readUInt16LE(p + 8);
    const methode = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const gepackt = zip.readUInt32LE(p + 20);
    const roh = zip.readUInt32LE(p + 24);
    const nameLaenge = zip.readUInt16LE(p + 28);
    const zusatz = zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    const lokal = zip.readUInt32LE(p + 42);
    if (p + 46 + nameLaenge + zusatz > ende) throw new RegalFehler("paket", tr("Das Inhaltsverzeichnis des Pakets ist kaputt"));
    const name = zip.subarray(p + 46, p + 46 + nameLaenge).toString(flags & 0x800 ? "utf8" : "latin1");
    eintraege.push({ name, flags, methode, crc, gepackt, roh, lokal });
    p += 46 + nameLaenge + zusatz;
  }
  return eintraege;
}

// Größen, Prüfsumme und Packverfahren kommen aus dem Inhaltsverzeichnis – Datendeskriptoren (Bit 3) schaden so nicht
function eintragLesen(zip, e, max) {
  if (e.flags & 0x1) throw new RegalFehler("paket", tr`„${lesbar(e.name)}“ ist verschlüsselt`);
  if (e.roh > max) throw new RegalFehler("zu_gross", tr`„${lesbar(e.name)}“ ist größer als ${Math.round(max / 1024)} KB`);
  const p = e.lokal;
  if (p + 30 > zip.length || zip.readUInt32LE(p) !== 0x04034b50) throw new RegalFehler("paket", tr`„${lesbar(e.name)}“: Eintrag kaputt`);
  const daten = p + 30 + zip.readUInt16LE(p + 26) + zip.readUInt16LE(p + 28);
  if (daten + e.gepackt > zip.length) throw new RegalFehler("paket", tr`„${lesbar(e.name)}“: Eintrag abgeschnitten`);
  const gepackt = zip.subarray(daten, daten + e.gepackt);
  let bytes;
  if (e.methode === 0) bytes = Buffer.from(gepackt);
  else if (e.methode === 8) {
    try {
      bytes = zlib.inflateRawSync(gepackt, { maxOutputLength: max + 1 });
    } catch (f) {
      throw new RegalFehler(f?.code === "ERR_BUFFER_TOO_LARGE" ? "zu_gross" : "paket", tr`„${lesbar(e.name)}“ lässt sich nicht entpacken`);
    }
  } else throw new RegalFehler("paket", tr`„${lesbar(e.name)}“: Packverfahren ${e.methode} wird nicht gelesen`);
  if (bytes.length !== e.roh || zlib.crc32(bytes) !== e.crc) throw new RegalFehler("paket", tr`„${lesbar(e.name)}“: Prüfsumme stimmt nicht`);
  return bytes;
}

/**
 * Liest ein `.fwplugin` (Pfad). Die Dateien dürfen in der Wurzel oder in genau einem Ordner liegen (gezippter
 * Plugin-Ordner). Liefert { manifest, hash, dateien: Map<name, Buffer> } – nur plugin.json, plugin.js und BEILAGEN.
 */
async function paketLesen(datei) {
  if (typeof datei !== "string" || path.extname(datei).toLowerCase() !== PAKET_ENDUNG) throw new RegalFehler("params", tr`Plugin-Pakete enden auf ${PAKET_ENDUNG}`);
  return paketAusPuffer(await dateiLesen(datei, MAX_PAKET, path.basename(datei)));
}

/** Wie paketLesen, aber aus Bytes (Rundlauf beim Teilen: was geschrieben wird, muss sich so wieder lesen lassen). */
function paketAusPuffer(zip) {
  if (zip.length > MAX_PAKET) throw new RegalFehler("zu_gross", tr`Das Paket ist größer als ${MAX_PAKET / 1024 / 1024} MB`);
  const eintraege = zipEintraege(zip).filter((e) => !e.name.endsWith("/"));
  for (const e of eintraege) {
    if (e.name.includes("\0") || e.name.includes("\\") || e.name.startsWith("/") || e.name.split("/").includes("..")) throw new RegalFehler("paket", tr`Ungültiger Name im Paket: „${lesbar(e.name)}“`);
  }
  // Gemeinsamer Ordner: liegt plugin.json nicht in der Wurzel, dann in genau einem Ordner darüber
  const praefix = eintraege.some((e) => e.name === "plugin.json") ? "" : (/^[^/]+\//.exec(eintraege.find((e) => /^[^/]+\/plugin\.json$/.test(e.name))?.name ?? "")?.[0] ?? "");
  const dateien = new Map();
  for (const e of eintraege) {
    if (!e.name.startsWith(praefix)) continue;
    const name = e.name.slice(praefix.length);
    if (!KERN_DATEIEN.includes(name) && !BEILAGEN.includes(name)) continue; // Rest bleibt im Paket
    if (dateien.has(name)) throw new RegalFehler("paket", tr`„${name}“ steht doppelt im Paket`);
    dateien.set(name, eintragLesen(zip, e, name === "plugin.js" ? MAX_CODE : name === "plugin.json" ? MAX_MANIFEST : MAX_BEILAGE));
  }
  for (const n of KERN_DATEIEN) if (!dateien.has(n)) throw new RegalFehler("paket", tr`Im Paket fehlt ${n}`);
  const manifest = manifestPruefen(dateien.get("plugin.json"));
  return { manifest, hash: pruefsumme(dateien.get("plugin.json"), dateien.get("plugin.js")), dateien };
}

/**
 * Schreibt ein `.fwplugin`: die Dateien unter „<id>/“ (so liest es paketAusPuffer), Deflate, UTF-8-Namen, CRC, feste
 * Zeit (1.1.1980 – gleiche Dateien, gleiches Paket). Kein Zip64 (das Paket bleibt weit unter 4 GB).
 */
function paketSchreiben(id, dateien) {
  const lokal = [];
  const zentral = [];
  let versatz = 0;
  const DATUM = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const [name, daten] of dateien) {
    const pfad = Buffer.from(`${id}/${name}`, "utf8");
    const gepackt = zlib.deflateRawSync(daten);
    const crc = zlib.crc32(daten);
    const kopf = Buffer.alloc(30);
    kopf.writeUInt32LE(0x04034b50, 0);
    kopf.writeUInt16LE(20, 4); // nötige Version 2.0
    kopf.writeUInt16LE(0x800, 6); // Namen in UTF-8
    kopf.writeUInt16LE(8, 8); // Deflate
    kopf.writeUInt16LE(0, 10);
    kopf.writeUInt16LE(DATUM, 12);
    kopf.writeUInt32LE(crc, 14);
    kopf.writeUInt32LE(gepackt.length, 18);
    kopf.writeUInt32LE(daten.length, 22);
    kopf.writeUInt16LE(pfad.length, 26);
    kopf.writeUInt16LE(0, 28);
    lokal.push(kopf, pfad, gepackt);
    const z = Buffer.alloc(46);
    z.writeUInt32LE(0x02014b50, 0);
    z.writeUInt16LE(20, 4);
    z.writeUInt16LE(20, 6);
    z.writeUInt16LE(0x800, 8);
    z.writeUInt16LE(8, 10);
    z.writeUInt16LE(0, 12);
    z.writeUInt16LE(DATUM, 14);
    z.writeUInt32LE(crc, 16);
    z.writeUInt32LE(gepackt.length, 20);
    z.writeUInt32LE(daten.length, 24);
    z.writeUInt16LE(pfad.length, 28);
    z.writeUInt32LE(versatz, 42);
    zentral.push(z, pfad);
    versatz += 30 + pfad.length + gepackt.length;
  }
  const verzeichnis = Buffer.concat(zentral);
  const ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0);
  ende.writeUInt16LE(dateien.size, 8);
  ende.writeUInt16LE(dateien.size, 10);
  ende.writeUInt32LE(verzeichnis.length, 12);
  ende.writeUInt32LE(versatz, 16);
  return Buffer.concat([...lokal, verzeichnis, ende]);
}

// Die Dateien eines Plugin-Ordners fürs Teilen und Kopieren: Manifest, Code und vorhandene Beilagen (nur normale Dateien)
async function ordnerDateien(ordner) {
  const dateien = new Map();
  for (const name of [...KERN_DATEIEN, ...BEILAGEN]) {
    try {
      dateien.set(name, await dateiLesen(path.join(ordner, name), name === "plugin.js" ? MAX_CODE : name === "plugin.json" ? MAX_MANIFEST : MAX_BEILAGE, name));
    } catch (e) {
      if (!(e instanceof RegalFehler && e.code === "nicht_gefunden") || KERN_DATEIEN.includes(name)) throw e;
    }
  }
  return dateien;
}

// Eine Plugin-Id aus einem Namen („Meine Kiste 2“ → „meine-kiste2“): klein, Umlaute ausgeschrieben, sonst nur a–z/0–9
// und einzelne „-“ (nie vor einer Ziffer); beginnt mit einem Buchstaben. Vergeben → „-b“, „-c“ … angehängt.
function idAusName(name, vergeben) {
  let id = String(name)
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-(?=\d)/g, "")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, 32) // Platz für die Befehls-Kennung „erzeuger.<id>.<art>“ (höchstens 64 Zeichen, bruecke.ts BEFEHL_MAX)
    .replace(/-+$/, "");
  if (!id) id = "plugin";
  for (const zusatz of ["", ..."bcdefghijklmnopqrstuvwxyz"]) {
    const kandidat = zusatz ? `${id}-${zusatz}` : id;
    if (idGut(kandidat) && !vergeben.has(kandidat)) return kandidat;
  }
  throw new RegalFehler("datei_existiert", tr`Für „${lesbar(name)}“ ist keine Id mehr frei`);
}

const zwei = (n) => String(n).padStart(2, "0");
const zeitstempel = (d) => `${d.getFullYear()}${zwei(d.getMonth() + 1)}${zwei(d.getDate())}-${zwei(d.getHours())}${zwei(d.getMinutes())}${zwei(d.getSeconds())}`;

// Ein Name im Ordner, den es noch nicht gibt: name, name-2, name-3 …
async function freierName(ordner, name) {
  for (let i = 1; i <= 100; i++) {
    const p = path.join(ordner, i === 1 ? name : `${name}-${i}`);
    try {
      await fs.lstat(p);
    } catch (e) {
      if (e.code === "ENOENT") return p;
      throw e;
    }
  }
  throw new RegalFehler("datei_existiert", tr`Kein freier Name für ${name}`);
}

/**
 * Der bisherige Stand eines ersetzten Plugins geht nie verloren: erst sichtbar umbenennen („<id>.alt-JJJJMMTT-hhmmss“
 * – die Liste übergeht solche Namen), dann – wenn der Hauptprozess einen hat – in den Papierkorb. Scheitert der
 * Papierkorb, bleibt der umbenannte Ordner neben den Plugins liegen; scheitert schon das Umbenennen, bleibt der
 * versteckte Zwischenstand und aufraeumen() holt es beim nächsten Start nach. Wirft nie. → { ort, papierkorb }
 */
async function altenStandWegraeumen(nutzerOrdner, id, alt, wegraeumen, jetzt = new Date()) {
  let ort = alt;
  try {
    const sichtbar = await freierName(nutzerOrdner, `${id}.alt-${zeitstempel(jetzt)}`);
    await fs.rename(alt, sichtbar);
    ort = sichtbar;
  } catch {
    return { ort, papierkorb: false };
  }
  if (wegraeumen) {
    try {
      await wegraeumen(ort);
      return { ort, papierkorb: true };
    } catch {
      /* bleibt sichtbar liegen */
    }
  }
  return { ort, papierkorb: false };
}

/** Eigene Dateien im installierten Ordner, die das Paket nicht mitbringt (.git, Notizen …) – für die Rückfrage. */
async function fremdeDateien(nutzerOrdner, id, paket) {
  try {
    return (await fs.readdir(path.join(nutzerOrdner, id))).filter((n) => !paket.dateien.has(n)).sort();
  } catch {
    return [];
  }
}

/**
 * Legt ein gelesenes Paket als <nutzerOrdner>/<id>/ ab. Vorhanden → datei_existiert (ersetzen nur mit
 * ueberschreiben); eine Id aus `reserviert` (die mitgelieferten) → vergeben. Atomar: erst ein versteckter
 * Zwischenordner, dann umbenennen. Der bisherige Ordner wandert danach ganz (mit allem, was darin lag) zu
 * o.wegraeumen (Papierkorb) bzw. bleibt umbenannt liegen. Liefert { id, ersetzt, alterStand?: { ort, papierkorb } }.
 */
async function installieren(nutzerOrdner, paket, o = {}) {
  const { id } = paket.manifest;
  if ((o.reserviert ?? []).includes(id)) throw new RegalFehler("vergeben", tr`Die Id „${id}“ gehört einem mitgelieferten Plugin – eine Kopie braucht eine eigene Id`);
  await fs.mkdir(nutzerOrdner, { recursive: true });
  const ziel = path.join(nutzerOrdner, id);
  let vorhanden = false;
  try {
    const st = await fs.lstat(ziel);
    if (!st.isDirectory()) throw new RegalFehler("params", tr`Im Plugin-Ordner liegt unter „${id}“ etwas anderes als ein Ordner`);
    vorhanden = true;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (vorhanden && !o.ueberschreiben) throw new RegalFehler("datei_existiert", tr`Plugin „${id}“ ist schon installiert – ersetzen nur mit ueberschreiben`);
  if (!vorhanden && (await unterordner(nutzerOrdner)).length >= MAX_PLUGINS) throw new RegalFehler("zu_gross", tr`Der Plugin-Ordner fasst höchstens ${MAX_PLUGINS} Plugins`);
  const zufall = crypto.randomBytes(6).toString("hex");
  const neu = path.join(nutzerOrdner, `.${id}.${zufall}.tmp`);
  const alt = path.join(nutzerOrdner, `.${id}.${zufall}.alt`);
  await fs.mkdir(neu);
  try {
    for (const [name, bytes] of paket.dateien) await fs.writeFile(path.join(neu, name), bytes, { flag: "wx" });
    if (vorhanden) await fs.rename(ziel, alt);
    try {
      await fs.rename(neu, ziel);
    } catch (e) {
      if (vorhanden) await fs.rename(alt, ziel);
      throw e;
    }
  } catch (e) {
    await fs.rm(neu, { recursive: true, force: true });
    throw e;
  }
  // Ab hier ist der neue Stand da – was jetzt noch scheitert, ist nur Aufräumen und meldet keinen Fehler
  const alterStand = vorhanden ? await altenStandWegraeumen(nutzerOrdner, id, alt, o.wegraeumen, o.jetzt) : undefined;
  return { id, ersetzt: vorhanden, ...(alterStand && { alterStand }) };
}

/**
 * Reste eines abgebrochenen Installierens (Absturz mittendrin): fehlt der Plugin-Ordner selbst (Abbruch zwischen den
 * beiden Umbenennungen), kommt der bisherige Stand (.<id>.<hex>.alt) zurück an seinen Platz; sonst wandert er wie beim
 * Ersetzen sichtbar umbenannt in den Papierkorb. Halbe neue Stände (.<id>.<hex>.tmp) gehen weg. Nur was seit
 * o.mindestAlterMs (Vorgabe 10 min) unverändert ist – gemessen an der ctime, die auch ein Umbenennen setzt: nie ein
 * Installieren, das gerade läuft. Wirft nie; liefert, was geschah.
 */
async function aufraeumen(nutzerOrdner, wegraeumen, o = {}) {
  const mindestAlter = o.mindestAlterMs ?? 10 * 60 * 1000;
  const jetzt = o.jetzt ?? new Date();
  let namen;
  try {
    namen = await fs.readdir(nutzerOrdner);
  } catch {
    return [];
  }
  const aus = [];
  for (const n of namen.sort()) {
    const m = ZWISCHENSTAND.exec(n);
    if (!m) continue;
    const pfad = path.join(nutzerOrdner, n);
    try {
      const st = await fs.lstat(pfad);
      if (!st.isDirectory() || (mindestAlter > 0 && jetzt.getTime() - Math.max(st.mtimeMs, st.ctimeMs) < mindestAlter)) continue;
      if (m[2] === "alt" && idGut(m[1]) && !(await fs.lstat(path.join(nutzerOrdner, m[1])).then(() => true, () => false))) {
        await fs.rename(pfad, path.join(nutzerOrdner, m[1]));
        aus.push(tr`${n}: bisheriger Stand zurückgeholt (Installieren war abgebrochen)`);
      } else if (m[2] === "tmp") {
        await fs.rm(pfad, { recursive: true, force: true });
        aus.push(tr`${n}: halber neuer Stand entfernt`);
      } else {
        const r = await altenStandWegraeumen(nutzerOrdner, m[1], pfad, wegraeumen, jetzt);
        aus.push(tr`${n}: bisheriger Stand ${r.papierkorb ? tr("im Papierkorb") : tr`liegt in ${r.ort}`}`);
      }
    } catch (e) {
      aus.push(`${n}: ${kurz(e?.message ?? e, 120)}`);
    }
  }
  return aus;
}

// ── An/aus je Plugin: <userData>/plugins.json { aus: [ids] } – fehlt die Datei, sind alle an ──

async function zustandLesen(datei) {
  try {
    const z = JSON.parse((await dateiLesen(datei, MAX_MANIFEST, "plugins.json")).toString("utf8"));
    return { aus: Array.isArray(z?.aus) ? [...new Set(z.aus.filter((id) => idGut(id)))].slice(0, MAX_PLUGINS) : [] };
  } catch (e) {
    if (e instanceof RegalFehler && e.code === "nicht_gefunden") return { aus: [] };
    if (e instanceof SyntaxError) return { aus: [] }; // kaputt → alle an (das Regal schreibt sie beim nächsten Schalten neu)
    throw e;
  }
}

// Die übrigen Felder der Datei (künftige wie „gesehen“ der Erstwahl) bleiben beim Schreiben erhalten
async function zustandRoh(datei) {
  try {
    const z = JSON.parse((await dateiLesen(datei, MAX_MANIFEST, "plugins.json")).toString("utf8"));
    return z && typeof z === "object" && !Array.isArray(z) ? z : {};
  } catch {
    return {};
  }
}

// Schreibt Felder in plugins.json (tmp + rename) – die übrigen bleiben
async function zustandSchreiben(datei, felder) {
  await fs.mkdir(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, `${JSON.stringify({ ...(await zustandRoh(datei)), ...felder }, null, 2)}\n`, { flag: "wx" });
    await fs.rename(tmp, datei);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

async function schalten(datei, id, an) {
  if (!idGut(id)) throw new RegalFehler("params", tr`Plugin-Id „${lesbar(id)}“ ist ungültig`);
  const { aus } = await zustandLesen(datei);
  const neu = an ? aus.filter((x) => x !== id) : [...new Set([...aus, id])];
  await zustandSchreiben(datei, { aus: neu });
  return { aus: neu };
}

// ── Erstwahl (docs/plugins.md#erstwahl): beim ersten Start – und wenn ein Update ein neues mitgeliefertes Plugin bringt – die
// Häkchenliste der mitgelieferten Plugins. „gesehen“ in plugins.json merkt, welche schon angeboten wurden.
async function gesehenLesen(datei) {
  const z = await zustandRoh(datei);
  return Array.isArray(z.gesehen) ? [...new Set(z.gesehen.filter((id) => idGut(id)))].slice(0, MAX_PLUGINS) : [];
}

// Die Antwort auf die Erstwahl in einem Schreiben: angebotene, nicht gewählte Plugins aus, gewählte an; alle angebotenen gesehen
async function erstwahlSetzen(datei, angeboten, an) {
  const ids = (x, wozu) => {
    if (!Array.isArray(x) || x.length > MAX_PLUGINS || !x.every((id) => idGut(id))) throw new RegalFehler("params", tr`${wozu}: eine Liste gültiger Plugin-Ids erwartet`);
    return [...new Set(x)];
  };
  const a = ids(angeboten, "angeboten");
  const gewaehlt = new Set(ids(an, "an"));
  const { aus } = await zustandLesen(datei);
  const neuAus = [...new Set([...aus.filter((id) => !a.includes(id)), ...a.filter((id) => !gewaehlt.has(id))])];
  const gesehen = [...new Set([...(await gesehenLesen(datei)), ...a])];
  await zustandSchreiben(datei, { aus: neuAus, gesehen });
  return { aus: neuAus, gesehen };
}

// Bis die Oberfläche geladen ist (sie meldet das Ergebnis eines Doppelklicks). Es zählt nur der Hauptrahmen: Zellen
// sind Unterrahmen und laden laufend (beim Start, nach jedem Installieren) – isLoading() wäre dann wahr, ohne dass je
// ein did-finish-load käme. true = geladen; false = Laden des Hauptrahmens gescheitert, Fenster weg oder nach fristMs
// noch nicht fertig – dann ohne Meldung weiter (das Plugin lädt beim nächsten Start). Hängt nie dauerhaft.
function oberflaecheBereit(f, fristMs = 30_000) {
  if (f.isDestroyed()) return Promise.resolve(false);
  const wc = f.webContents;
  const hauptLaedt = () => (typeof wc.isLoadingMainFrame === "function" ? wc.isLoadingMainFrame() : wc.isLoading());
  if (!hauptLaedt()) return Promise.resolve(true);
  return new Promise((ja) => {
    const ende = (ok) => {
      clearTimeout(uhr);
      wc.removeListener("did-finish-load", fertig);
      wc.removeListener("did-stop-loading", gestoppt);
      wc.removeListener("did-fail-load", fehlgeschlagen);
      wc.removeListener("destroyed", weg);
      ja(ok);
    };
    const fertig = () => ende(true);
    // auch ein abgebrochenes Laden (ERR_ABORTED meldet kein did-fail-load) endet hier
    const gestoppt = () => !f.isDestroyed() && !hauptLaedt() && ende(true);
    const fehlgeschlagen = (_e, _code, _text, _url, hauptrahmen) => hauptrahmen !== false && ende(false);
    const weg = () => ende(false);
    wc.on("did-finish-load", fertig);
    wc.on("did-stop-loading", gestoppt);
    wc.on("did-fail-load", fehlgeschlagen);
    wc.on("destroyed", weg);
    const uhr = setTimeout(() => ende(false), fristMs);
  });
}

// ── Beobachten (Autorenschleife): ~/Formwerk/Plugins und je Plugin-Ordner eine Ebene tief ──

/**
 * Meldet geänderte Plugins: speichert ein Autor plugin.js oder plugin.json, kommt (entprellt, nur bei neuer Prüfsumme)
 * melden({ id }); lässt es sich nicht lesen (halb gespeichert, kaputtes JSON), melden({ id, fehler }) – je Fehlertext
 * einmal; ein neuer Plugin-Ordner (hineingelegt) melden({ id, neu: true }). Der erste Stand gilt als bekannt.
 * Verweise und versteckte Ordner zählen nie (unterordner). merken(id, hash) trägt einen Stand ein, den das Regal selbst
 * geschrieben hat (Installieren, Entfernen) – der löst kein Neuladen aus. Wächter halten den Prozess nicht am Leben.
 */
function beobachterStarten({ nutzerOrdner, melden, protokoll, entprellenMs = 250, fs: fsWatch = require("node:fs") }) {
  const waechter = new Map(); // id → FSWatcher
  const staende = new Map(); // id → Prüfsumme bzw. "fehler:<text>"
  const uhren = new Map(); // id bzw. "" (Wurzel) → Zeitgeber
  let wurzel = null;
  let grundstand = true;
  let aus = false;
  const spaeter = (schluessel, f) => {
    clearTimeout(uhren.get(schluessel));
    const t = setTimeout(() => (uhren.delete(schluessel), void f()), entprellenMs);
    t.unref?.();
    uhren.set(schluessel, t);
  };
  const beobachten = (pfad, beiEreignis) => {
    if (aus) return null;
    try {
      const w = fsWatch.watch(pfad, { persistent: false }, beiEreignis);
      w.on("error", () => w.close());
      return w;
    } catch (e) {
      if (e?.code === "ENOSPC" || e?.code === "EMFILE") {
        aus = true;
        protokoll("[plugins]", `Beobachten aus (${e.code}) – geänderte Plugins lädt erst „Neu laden“ bzw. der nächste Start`);
      }
      return null;
    }
  };
  const pruefen = async (id) => {
    let stand;
    try {
      stand = (await lesen([{ quelle: "nutzer", ordner: nutzerOrdner }], id)).hash;
    } catch (e) {
      if (e?.code === "nicht_gefunden") return void staende.delete(id);
      stand = `fehler:${kurz(e?.message ?? e, 300)}`;
    }
    const vorher = staende.get(id);
    if (vorher === stand) return;
    staende.set(id, stand);
    if (vorher === undefined) {
      if (!grundstand && !stand.startsWith("fehler:")) melden({ id, neu: true });
      return;
    }
    melden(stand.startsWith("fehler:") ? { id, fehler: stand.slice(7) } : { id });
  };
  const abgleichen = async () => {
    let ids = [];
    try {
      ids = await unterordner(nutzerOrdner);
    } catch {
      ids = [];
    }
    for (const [id, w] of waechter) if (!ids.includes(id)) (w.close(), waechter.delete(id), staende.delete(id));
    for (const id of ids) {
      // Installieren tauscht den Ordner per rename – der alte Wächter sieht den neuen nie: immer frisch anhängen
      waechter.get(id)?.close();
      const w = beobachten(path.join(nutzerOrdner, id), (_art, name) => {
        if (!name || name === "plugin.js" || name === "plugin.json") spaeter(id, () => pruefen(id));
      });
      if (w) waechter.set(id, w);
      else waechter.delete(id);
      await pruefen(id);
    }
    grundstand = false;
  };
  const starten = async () => {
    await fs.mkdir(nutzerOrdner, { recursive: true }).catch(() => {});
    wurzel = beobachten(nutzerOrdner, () => spaeter("", abgleichen));
    await abgleichen();
  };
  const bereit = starten();
  return {
    bereit,
    merken(id, hash) {
      if (hash === null) staende.delete(id);
      else staende.set(id, hash);
    },
    beenden() {
      aus = true;
      wurzel?.close();
      for (const w of waechter.values()) w.close();
      waechter.clear();
      for (const t of uhren.values()) clearTimeout(t);
      uhren.clear();
    },
  };
}

// ── Hauptprozess: IPC und Doppelklick (main.cjs reicht Electron hinein, wie bei schriften.cjs und updater.cjs) ──

/**
 * Meldet plugins-liste, plugin-lesen, plugin-installieren und plugin-schalten an. Liefert paketOeffnen(roh, cwd) für
 * `formwerk x.fwplugin` und den zweiten Start: Rückfrage, Ablegen, dann „plugin-paket“ an die Oberfläche (sie lädt es).
 * Installieren und Schalten laufen nacheinander (nie zwei Rückfragen, nie zwei Schreiber). Im Testmodus (TEST)
 * beantwortet app.formwerkPlugins.bestaetigung die Rückfrage (gefragt wird in .dialoge), und es gibt keinen Papierkorb.
 */
// ohneSandbox: Formwerk läuft ohne Chromium-Sandbox (--no-sandbox, AppImage ohne Nutzer-Namensräume). Dann sind auch die
// Plugin-Zellen nur durch Electron abgeschottet, nicht durch das Betriebssystem: die Rückfrage sagt das ehrlich, und ein
// selbst geholtes Plugin braucht eine zweite, ausdrückliche Bestätigung. Mitgelieferte Plugins laufen wie bisher.
function regalAnmelden({ ipcMain, dialog, app, shell, fenster, pruefen, dialogErlauben, protokoll, TEST, UNSICHTBAR, nutzerDatei, umgebung, mitgeliefertOrdner, beobachten = !UNSICHTBAR, ohneSandbox = false }) {
  // FORMWERK_PLUGINS (eigener Ordner) gilt nur für Tests und die unsichtbare Fern-Instanz – E2E starten sie ohne
  // Testmodus und sollen nie die Plugins des Nutzers sehen
  const eigenerOrdner = (TEST || UNSICHTBAR) && umgebung.FORMWERK_PLUGINS ? path.resolve(umgebung.FORMWERK_PLUGINS) : null;
  const nutzerOrdner = eigenerOrdner ?? (TEST ? nutzerDatei(tr("Plugins")) : path.join(app.getPath("home"), "Formwerk", "Plugins"));
  const quellen = () => [{ quelle: "mitgeliefert", ordner: mitgeliefertOrdner }, { quelle: "nutzer", ordner: nutzerOrdner }];
  // Die unsichtbare Fern-Instanz hat einen eigenen Nutzerordner, teilt aber den Plugin-Ordner des Nutzers – dann auch
  // dessen An/Aus (aus dem normalen Nutzerordner, wie ihn das Fenster benutzt)
  let beobachter = null; // Autorenschleife (unten gestartet)
  const ZUSTAND = UNSICHTBAR && !eigenerOrdner && typeof app.getName === "function" ? path.join(app.getPath("appData"), app.getName(), "plugins.json") : nutzerDatei("plugins.json");
  // Nie der Papierkorb des Nutzers aus einem Test heraus – dort bleibt der alte Stand umbenannt im Plugin-Ordner liegen
  const wegraeumen = !TEST && typeof shell?.trashItem === "function" ? (p) => shell.trashItem(p) : null;
  // Testhaken: Rückfragen (dialoge, bestaetigung), gezeigte Ordner, der Pfad, den „Installieren …“ wählt; ohne Sandbox die
  // zweite Rückfrage (sandboxDialoge, sandboxBestaetigung)
  const haken = { dialoge: [], bestaetigung: true, gezeigt: [], waehlen: null, speichern: null, sandboxDialoge: [], sandboxBestaetigung: true };
  if (TEST) app.formwerkPlugins = Object.assign(haken, { ordner: nutzerOrdner });

  // Eins nach dem anderen; ein Fehler reißt die Kette nicht ab
  let kette = Promise.resolve();
  const nacheinander = (f) => {
    const p = kette.then(f);
    kette = p.catch((e) => protokoll("[plugins]", `Fehler: ${e?.message ?? e}`));
    return p;
  };

  // Sichtbar wie ein VST-Ordner: gleich beim Start da. Reste abgebrochener Installationen räumt nur das Fenster auf –
  // die unsichtbare Fern-Instanz teilt sich den Ordner und fasst ihn nie an.
  if (!UNSICHTBAR) {
    void nacheinander(async () => {
      if (!TEST) await fs.mkdir(nutzerOrdner, { recursive: true }).catch((e) => protokoll("[plugins]", `Ordner ${nutzerOrdner} nicht angelegt: ${e?.message ?? e}`));
      for (const z of await aufraeumen(nutzerOrdner, wegraeumen, TEST ? { mindestAlterMs: 0 } : {})) protokoll("[plugins]", `aufgeräumt: ${z}`);
      await fs.stat(mitgeliefertOrdner).catch(() => protokoll("[plugins]", `Ordner der mitgelieferten Plugins fehlt: ${mitgeliefertOrdner} – die Oberfläche nimmt die aus dem Bündel`));
    });
  }

  const antwort = async (f) => {
    try {
      return { ok: true, wert: await f() };
    } catch (e) {
      return { ok: false, code: e instanceof RegalFehler ? e.code : "intern", text: kurz(e?.message ?? e, 300) };
    }
  };
  // Kaputter An/Aus-Zustand (Verweis, Ordner, zu groß) → alle an, mit Protokoll – nie ein leeres Regal deswegen
  const ausLesen = async () => {
    try {
      return (await zustandLesen(ZUSTAND)).aus;
    } catch (e) {
      protokoll("[plugins]", `plugins.json nicht lesbar (${e?.message ?? e}) – alle Plugins an`);
      return [];
    }
  };
  const beiFehler = (quelle, ordner, e) => protokoll("[plugins]", `${quelle}: Ordner ${ordner} nicht lesbar (${e?.message ?? e})`);

  const bestaetigen = async (paket, alt, fremd) => {
    const m = paket.manifest;
    const text = {
      message: alt ? tr`Plugin „${m.name}“ ${m.version} ersetzen?` : tr`Plugin „${m.name}“ ${m.version} installieren?`,
      detail: [
        m.autor && tr`Von ${m.autor}`,
        m.beschreibung,
        alt && tr`Installiert ist ${alt.version || tr("ein älterer Stand")}.`,
        alt && (wegraeumen ? tr("Der bisherige Ordner wandert in den Papierkorb.") : tr("Der bisherige Ordner bleibt umbenannt im Plugin-Ordner liegen.")),
        alt && fremd.length > 0 && tr`Darin liegen auch eigene Dateien (${fremd.slice(0, 5).map((n) => lesbar(n, 40)).join(", ")}${fremd.length > 5 ? " …" : ""}) – sie wandern mit.`,
        tr`Ordner: ${path.join(nutzerOrdner, m.id)}`,
        `SHA-256 ${paket.hash.slice(0, 16)}…`,
        "",
        ohneSandbox
          ? tr("Achtung: Formwerk läuft hier ohne Sandbox des Betriebssystems. Das Plugin ist nur durch Formwerk selbst abgeschottet – installiere nur Plugins aus einer Quelle, der du vertraust.")
          : tr("Das Plugin läuft abgeschottet: in Formwerk darf es alles, an deinem PC nichts."),
      ].filter((z) => typeof z === "string").join("\n"),
    };
    // Ohne Sandbox: zweite Rückfrage, die das Risiko beim Namen nennt (Abbrechen ist vorgewählt)
    const warnung = {
      message: tr("Plugin ohne Abschottung durch das Betriebssystem installieren?"),
      detail: [
        tr("Formwerk läuft ohne Chromium-Sandbox – so startet das AppImage auf Systemen ohne Nutzer-Namensräume (etwa Ubuntu 24.04). Ein Plugin ist dann nur durch Formwerk selbst abgeschottet; über eine Lücke in Electron könnte es an deine Dateien kommen."),
        tr("Besser: das Systempaket (pacman) installieren oder Nutzer-Namensräume erlauben (unter Ubuntu ein AppArmor-Profil für Formwerk)."),
        tr("Die mitgelieferten Plugins kommen von Formwerk selbst und laufen weiter."),
      ].join("\n\n"),
    };
    if (TEST) {
      haken.dialoge.push(text);
      if (haken.bestaetigung !== true) return false;
      if (!ohneSandbox) return true;
      haken.sandboxDialoge.push(warnung);
      return haken.sandboxBestaetigung === true;
    }
    dialogErlauben();
    const f = fenster();
    const zeigen = (o) => (f && !f.isDestroyed() ? dialog.showMessageBox(f, o) : dialog.showMessageBox(o));
    const o = { type: "question", buttons: [tr("Abbrechen"), alt ? tr("Ersetzen") : tr("Installieren")], defaultId: 0, cancelId: 0, noLink: true, title: tr("Plugin installieren"), ...text };
    if ((await zeigen(o)).response !== 1) return false;
    if (!ohneSandbox) return true;
    dialogErlauben();
    const w = { type: "warning", buttons: [tr("Abbrechen"), tr("Trotzdem installieren")], defaultId: 0, cancelId: 0, noLink: true, title: tr("Plugin installieren"), ...warnung };
    return (await zeigen(w)).response === 1;
  };

  // Paket lesen, nachfragen, ablegen → { id, name, version, ersetzt, alterStand? } bzw. { abgebrochen: true }.
  // Nur über nacheinander() rufen: der bisherige Stand wird erst hier (nach allen früheren Installationen) bestimmt.
  const paketInstallieren = async (roh, cwd) => {
    if (typeof roh !== "string" || !roh) throw new RegalFehler("params", tr("Kein Paketpfad"));
    const datei = path.resolve(cwd ?? process.cwd(), roh);
    const paket = await paketLesen(datei);
    const reserviert = [...EINGEBAUT, ...(await unterordner(mitgeliefertOrdner).catch(() => []))];
    if (reserviert.includes(paket.manifest.id)) throw new RegalFehler("vergeben", tr`Die Id „${paket.manifest.id}“ gehört einem mitgelieferten Plugin – eine Kopie braucht eine eigene Id`);
    const alt = (await liste([{ quelle: "nutzer", ordner: nutzerOrdner }])).find((e) => e.id === paket.manifest.id);
    const fremd = alt ? await fremdeDateien(nutzerOrdner, paket.manifest.id, paket) : [];
    if (!(await bestaetigen(paket, alt, fremd))) return { abgebrochen: true };
    const r = await installieren(nutzerOrdner, paket, { ueberschreiben: !!alt, reserviert, wegraeumen });
    beobachter?.merken(r.id, paket.hash); // selbst geschrieben – kein „geändert“ hinterher
    // Ein neu geholtes Plugin ist an, auch wenn ein früheres mit dieser Id abgeschaltet war
    try {
      if ((await zustandLesen(ZUSTAND)).aus.includes(r.id)) await schalten(ZUSTAND, r.id, true);
    } catch (e) {
      protokoll("[plugins]", `${r.id}: An-Zustand nicht geschrieben (${e?.message ?? e})`);
    }
    protokoll("[plugins]", `${r.ersetzt ? "ersetzt" : "installiert"}: ${r.id} ${paket.manifest.version} (${paket.hash}) aus ${datei}${r.alterStand ? ` – alter Stand ${r.alterStand.papierkorb ? "im Papierkorb" : `in ${r.alterStand.ort}`}` : ""}`);
    return { ...r, name: paket.manifest.name, version: paket.manifest.version };
  };

  // Entfernen (Einstellungen → Plugins; nur selbst geholte, mitgelieferte lassen sich nur ausschalten): der Ordner
  // wandert wie beim Ersetzen umbenannt in den Papierkorb bzw. bleibt umbenannt liegen – nie gelöscht. Die Rückfrage
  // stellt die Oberfläche (eigener Klick im Einstellungsfenster).
  // Ein Ordnername im Plugin-Ordner: wie eine Id gebaut (also ein sicherer Pfadteil) – auch einer, der nur an den Regeln
  // für Ids scheitert („kiste--alt“): er steht als „kaputt“ im Regal und soll sich entfernen und zeigen lassen
  const ordnerName = (id) => {
    if (typeof id !== "string" || !PLUGIN_ID.test(id)) throw new RegalFehler("params", tr`Plugin-Id „${lesbar(id)}“ ist ungültig`);
    return id;
  };
  const pluginEntfernen = async (id) => {
    ordnerName(id);
    const ordner = path.join(nutzerOrdner, id);
    const st = await fs.lstat(ordner).catch(() => null);
    if (!st) throw new RegalFehler("nicht_gefunden", tr`Im Plugin-Ordner gibt es „${id}“ nicht – mitgelieferte Plugins lassen sich nur ausschalten`);
    if (!st.isDirectory()) throw new RegalFehler("params", tr`Im Plugin-Ordner liegt unter „${id}“ etwas anderes als ein Ordner`);
    const alterStand = await altenStandWegraeumen(nutzerOrdner, id, ordner, wegraeumen);
    if (alterStand.ort === ordner) throw new RegalFehler("intern", tr`Der Ordner von „${id}“ ließ sich nicht umbenennen`);
    beobachter?.merken(id, null);
    try {
      if ((await zustandLesen(ZUSTAND)).aus.includes(id)) await schalten(ZUSTAND, id, true);
    } catch (e) {
      protokoll("[plugins]", `${id}: Aus-Liste nicht aufgeräumt (${e?.message ?? e})`);
    }
    protokoll("[plugins]", `entfernt: ${id} – ${alterStand.papierkorb ? "im Papierkorb" : `liegt in ${alterStand.ort}`}`);
    return { id, alterStand };
  };

  // Den Plugin-Ordner bzw. ein Plugin darin im Dateimanager zeigen (den Pfad kennt nur der Hauptprozess)
  const ordnerZeigen = async (id) => {
    let ziel = nutzerOrdner;
    if (id !== undefined && id !== null) {
      ziel = path.join(nutzerOrdner, ordnerName(id));
      const st = await fs.lstat(ziel).catch(() => null);
      if (!st?.isDirectory()) throw new RegalFehler("nicht_gefunden", tr`Im Plugin-Ordner gibt es „${id}“ nicht`);
    } else if (!TEST) await fs.mkdir(nutzerOrdner, { recursive: true });
    if (TEST) {
      haken.gezeigt.push(ziel);
      return { ordner: ziel };
    }
    const fehler = await shell.openPath(ziel);
    if (fehler) throw new RegalFehler("intern", tr`Ordner lässt sich nicht öffnen: ${kurz(fehler, 200)}`);
    return { ordner: ziel };
  };

  // „Installieren …“: Dateidialog nur für .fwplugin, dann wie ein abgelegtes Paket (Rückfrage, Ablegen)
  const paketWaehlen = async () => {
    let pfad = null;
    if (TEST) pfad = typeof haken.waehlen === "string" ? haken.waehlen : null;
    else {
      dialogErlauben();
      const f = fenster();
      const o = { title: tr("Plugin installieren"), properties: ["openFile"], filters: [{ name: tr("Formwerk-Plugin"), extensions: [PAKET_ENDUNG.slice(1)] }], defaultPath: app.getPath("downloads") };
      const r = f && !f.isDestroyed() ? await dialog.showOpenDialog(f, o) : await dialog.showOpenDialog(o);
      pfad = r.canceled ? null : (r.filePaths[0] ?? null);
    }
    if (!pfad) return { abgebrochen: true };
    return paketInstallieren(pfad);
  };

  // ── Autorenschleife: Neues Plugin, Kopie zum Ändern, Teilen …, Code zeigen ──
  const vergebeneIds = async () => new Set([...EINGEBAUT, ...(await unterordner(mitgeliefertOrdner).catch(() => [])), ...(await unterordner(nutzerOrdner).catch(() => []))]);
  // Die Autoren-Typen liegen neben den Plugins (die Vorlage verweist mit import("../formwerk") darauf) – immer der Stand
  // dieser Formwerk-Version, über tmp + rename, nie durch einen Verweis hindurch
  const typenAblegen = async () => {
    const quelle = path.join(mitgeliefertOrdner, "formwerk.d.ts");
    const ziel = path.join(nutzerOrdner, "formwerk.d.ts");
    try {
      const daten = await dateiLesen(quelle, 1024 * 1024, "formwerk.d.ts");
      const st = await fs.lstat(ziel).catch(() => null);
      if (st && !st.isFile()) return; // etwas anderes liegt dort (Verweis, Ordner): nicht anfassen
      const tmp = `${ziel}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      await fs.writeFile(tmp, daten, { flag: "wx" });
      await fs.rename(tmp, ziel).catch(async (e) => (await fs.rm(tmp, { force: true }), Promise.reject(e)));
    } catch (e) {
      protokoll("[plugins]", `formwerk.d.ts nicht abgelegt: ${e?.message ?? e}`);
    }
  };
  const ablegen = async (id, dateien) => {
    const m = dateien.get("plugin.json");
    const paket = { manifest: manifestPruefen(m, id), hash: pruefsumme(m, dateien.get("plugin.js")), dateien };
    const r = await installieren(nutzerOrdner, paket, { reserviert: [...EINGEBAUT, ...(await unterordner(mitgeliefertOrdner).catch(() => []))] });
    beobachter?.merken(id, paket.hash);
    await typenAblegen();
    return { id: r.id, name: paket.manifest.name, version: paket.manifest.version, ordner: path.join(nutzerOrdner, r.id) };
  };
  const pluginNeu = async (name) => {
    const n = typeof name === "string" ? name.normalize("NFC").trim() : "";
    if (!n || n.length > 80 || STEUERZEICHEN.test(n) || FUELLZEICHEN.test(n)) throw new RegalFehler("params", tr("Der Name: 1 bis 80 Zeichen, ohne Steuerzeichen und doppelte Leerzeichen"));
    const id = idAusName(n, await vergebeneIds());
    // Ein Durchgang mit Ersatzfunktion: „$&“ im Namen bleibt Text, und ein Name, der selbst „__BESCHREIBUNG__“ enthält,
    // wird nicht ein zweites Mal ersetzt
    const werte = { __NAME__: JSON.stringify(n), __BESCHREIBUNG__: JSON.stringify(`${n} – mein Plugin`) };
    const vorlage = (await fs.readFile(path.join(__dirname, "vorlage", "plugin.js"), "utf8")).replace(/__NAME__|__BESCHREIBUNG__/g, (m) => werte[m]);
    const manifest = { id, name: n, version: "0.1.0", api: 1, beschreibung: tr("Mein Plugin") };
    return ablegen(id, new Map([["plugin.json", Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)], ["plugin.js", Buffer.from(vorlage)]]));
  };
  // Kopie zum Ändern: eigene Id und eigener Name, der Code bleibt – die Arten bekommen den Namensraum der neuen Id, die
  // Kopie läuft also neben dem Original; dessen Objekte bleiben beim Original
  const pluginKopieren = async (id) => {
    const quelle = await lesen(quellen(), id); // prüft die Id, findet mitgelieferte und eigene
    const ordner = path.join(quelle.quelle === "mitgeliefert" ? mitgeliefertOrdner : nutzerOrdner, id);
    const dateien = await ordnerDateien(ordner);
    const alt = manifestPruefen(dateien.get("plugin.json"), id);
    const neueId = idAusName(`${id}-kopie`, await vergebeneIds());
    const name = tr`${alt.name} (Kopie)`.slice(0, 80);
    const manifest = { id: neueId, name, version: alt.version, api: 1, ...(alt.beschreibung && { beschreibung: alt.beschreibung }), ...(alt.autor && { autor: alt.autor }) };
    dateien.set("plugin.json", Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
    return ablegen(neueId, dateien);
  };
  // Teilen …: ein selbst geholtes Plugin als .fwplugin – nur Manifest, Code und Beilagen; vor dem Speichern einmal
  // zurückgelesen. Im Test speichert es nach haken.speichern (ohne Dialog).
  const pluginTeilen = async (id) => {
    if (!idGut(id)) throw new RegalFehler("params", tr`Plugin-Id „${lesbar(id)}“ ist ungültig`);
    const ordner = path.join(nutzerOrdner, id);
    if (!(await unterordner(nutzerOrdner)).includes(id)) throw new RegalFehler("nicht_gefunden", tr`Im Plugin-Ordner gibt es „${id}“ nicht`);
    const zip = paketSchreiben(id, await ordnerDateien(ordner));
    const p = paketAusPuffer(zip);
    if (p.manifest.id !== id) throw new RegalFehler("params", tr`plugin.json nennt die Id „${p.manifest.id}“`);
    let ziel = null;
    if (TEST) ziel = typeof haken.speichern === "string" ? haken.speichern : null;
    else {
      dialogErlauben();
      const f = fenster();
      const o = { title: tr("Plugin teilen"), defaultPath: path.join(app.getPath("downloads"), `${id}-${p.manifest.version}${PAKET_ENDUNG}`), filters: [{ name: tr("Formwerk-Plugin"), extensions: [PAKET_ENDUNG.slice(1)] }] };
      const r = f && !f.isDestroyed() ? await dialog.showSaveDialog(f, o) : await dialog.showSaveDialog(o);
      ziel = r.canceled || !r.filePath ? null : r.filePath;
    }
    if (!ziel) return { abgebrochen: true };
    if (path.extname(ziel).toLowerCase() !== PAKET_ENDUNG) {
      ziel += PAKET_ENDUNG;
      // Die Rückfrage des Dialogs galt dem Namen ohne Endung – eine vorhandene Datei mit Endung nie still ersetzen
      if (await fs.lstat(ziel).catch(() => null)) throw new RegalFehler("datei_existiert", tr`${path.basename(ziel)} gibt es schon – mit der Endung ${PAKET_ENDUNG} speichern, dann fragt der Dialog vor dem Ersetzen`);
    }
    const tmp = `${ziel}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try {
      await fs.writeFile(tmp, zip, { flag: "wx" });
      await fs.rename(tmp, ziel);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
    protokoll("[plugins]", `geteilt: ${id} ${p.manifest.version} (${p.hash}) → ${ziel}`);
    return { datei: ziel, bytes: zip.length };
  };
  // Code zeigen: plugin.js im Dateimanager markieren (nie ausführen oder „öffnen“ – unter Windows liefe eine .js im
  // Windows Script Host, außerhalb jeder Zelle)
  const codeZeigen = async (id) => {
    const datei = path.join(nutzerOrdner, ordnerName(id), "plugin.js");
    const st = await fs.lstat(datei).catch(() => null);
    if (!st?.isFile()) throw new RegalFehler("nicht_gefunden", tr`„${id}“ hat kein plugin.js im Plugin-Ordner`);
    if (TEST) haken.gezeigt.push(datei);
    else shell.showItemInFolder(datei);
    return { datei };
  };

  ipcMain.handle("plugin-neu", async (e, name) => (pruefen(e), nacheinander(() => antwort(() => pluginNeu(name)))));
  ipcMain.handle("plugin-kopieren", async (e, id) => (pruefen(e), nacheinander(() => antwort(() => pluginKopieren(id)))));
  ipcMain.handle("plugin-teilen", async (e, id) => (pruefen(e), nacheinander(() => antwort(() => pluginTeilen(id)))));
  ipcMain.handle("plugin-code-zeigen", async (e, id) => (pruefen(e), antwort(() => codeZeigen(id))));
  ipcMain.handle("plugins-ordner", async (e) => (pruefen(e), antwort(async () => nutzerOrdner)));
  ipcMain.handle("plugin-entfernen", async (e, id) => (pruefen(e), nacheinander(() => antwort(() => pluginEntfernen(id)))));
  ipcMain.handle("plugin-ordner-zeigen", async (e, id) => (pruefen(e), antwort(() => ordnerZeigen(id))));
  ipcMain.handle("plugin-paket-waehlen", async (e) => (pruefen(e), nacheinander(() => antwort(() => paketWaehlen()))));
  ipcMain.handle("plugins-liste", async (e) => (pruefen(e), antwort(async () => liste(quellen(), await ausLesen(), { beiFehler }))));
  ipcMain.handle("plugin-lesen", async (e, id) => (pruefen(e), antwort(() => lesen(quellen(), id))));
  // Abgeschaltete Ids für den Rückfall auf das Bündel (die Liste kennt sie nur, wenn es den Ordner gibt)
  ipcMain.handle("plugins-aus", async (e) => (pruefen(e), antwort(() => ausLesen())));
  ipcMain.handle("plugin-installieren", async (e, pfad) => (pruefen(e), nacheinander(() => antwort(() => paketInstallieren(pfad)))));
  ipcMain.handle("plugin-schalten", async (e, id, an) => (pruefen(e), nacheinander(() => antwort(() => schalten(ZUSTAND, id, an === true)))));
  // Erstwahl: nie in der Fern-Instanz; im Testmodus nur mit FORMWERK_ERSTWAHL=1 (sonst sähe jeder E2E-Start die Liste).
  // Angeboten werden mitgelieferte Plugins, die noch nicht angeboten wurden; gesetzt nur Ids aus dieser Liste.
  const erstwahlAn = !UNSICHTBAR && (!TEST || umgebung.FORMWERK_ERSTWAHL === "1");
  const erstwahlListe = async () => {
    if (!erstwahlAn) return [];
    const gesehen = new Set(await gesehenLesen(ZUSTAND));
    return (await liste([{ quelle: "mitgeliefert", ordner: mitgeliefertOrdner }], await ausLesen(), { beiFehler })).filter((x) => !x.ungueltig && !gesehen.has(x.id));
  };
  ipcMain.handle("plugins-erstwahl", async (e) => (pruefen(e), antwort(erstwahlListe)));
  ipcMain.handle("plugins-erstwahl-setzen", async (e, angeboten, an) =>
    (pruefen(e),
    nacheinander(() =>
      antwort(async () => {
        const mit = new Set(await unterordner(mitgeliefertOrdner));
        if (!Array.isArray(angeboten) || !angeboten.every((id) => mit.has(id))) throw new RegalFehler("params", tr("Angeboten werden nur mitgelieferte Plugins"));
        if (!Array.isArray(an) || !an.every((id) => angeboten.includes(id))) throw new RegalFehler("params", tr("Gewählt werden nur angebotene Plugins"));
        return erstwahlSetzen(ZUSTAND, angeboten, an);
      }),
    )));

  // Doppelklick bzw. `formwerk x.fwplugin`: wartet, bis die Oberfläche geladen ist (sie meldet das Ergebnis und lädt)
  const paketOeffnen = (roh, cwd) =>
    nacheinander(async () => {
      const f = fenster();
      if (!f || f.isDestroyed()) return;
      const bereit = await oberflaecheBereit(f);
      if (f.isDestroyed()) return; // Fenster zu, die App endet – kein Dialog mehr
      const r = await antwort(() => paketInstallieren(roh, cwd));
      if (!r.ok) protokoll("[plugins]", `Paket abgelehnt: ${roh} – ${r.text}`);
      if (bereit && !f.isDestroyed()) f.webContents.send("plugin-paket", r);
    }).catch(() => {}); // schon protokolliert
  if (TEST) haken.paketOeffnen = paketOeffnen; // e2e/plugin-regal.spec.ts: Doppelklick nachstellen

  // Autorenschleife: geänderte Plugins an die Oberfläche (sie lädt neu bzw. tauscht den Code in der laufenden Zelle)
  if (beobachten) {
    beobachter = beobachterStarten({
      nutzerOrdner,
      protokoll,
      melden: (n) => {
        const f = fenster();
        if (f && !f.isDestroyed()) f.webContents.send("plugin-geaendert", n);
      },
    });
  }
  return { nutzerOrdner, paketOeffnen, beobachter };
}

module.exports = { erstwahlSetzen, gesehenLesen, regalAnmelden, beobachterStarten, paketSchreiben, paketAusPuffer, idAusName, EINGEBAUT, PAKET_ENDUNG, MAX_PAKET, MAX_CODE, BEILAGEN, RegalFehler, idGut, manifestPruefen, pruefsumme, liste, lesen, paketLesen, installieren, aufraeumen, zustandLesen, schalten, oberflaecheBereit };
