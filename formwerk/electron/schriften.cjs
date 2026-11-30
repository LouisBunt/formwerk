// Schriften des Systems (Text zu Objekt) – im Hauptprozess, rein Node, damit
// scripts/text-test.ts es ohne Electron prüfen kann.
//
// Einlesen: alle Schriftordner des Systems rekursiv (Linux: /usr/share/fonts, /usr/local/share/fonts,
// ~/.local/share/fonts bzw. $XDG_DATA_HOME/fonts, ~/.fonts, $XDG_DATA_DIRS/*/fonts; Windows: %WINDIR%\Fonts und
// %LOCALAPPDATA%\Microsoft\Windows\Fonts; macOS der Vollständigkeit halber). Formate TTF, OTF (CFF/CFF2), TTC/OTC,
// WOFF und WOFF2. Je Schnitt werden nur Namen, Umriss-Art und Variationsachsen gelesen – aus dem Tabellenverzeichnis,
// bei TTF/OTF/TTC nur die nötigen Bytes (Noto CJK sind 20–30 MB groß). Die Umrisse selbst liest der Renderer mit
// fontkit (src/text/schriften.ts).
// Neu installierte Schriften: jedes Öffnen des Text-Befehls liest neu ein (kein Neustart). Ein Zwischenspeicher je
// Datei (Pfad, Größe, Änderungszeit) hält das billig – nur geänderte Dateien werden wieder gelesen.
// Schnitte ohne Umrisse (reine Bitmap- oder Farbbild-Schriften wie Noto Color Emoji) lassen sich nicht hochziehen:
// sie stehen nicht in der Liste, sondern gezählt in `ohneUmrisse`. Dateien, die sich nicht lesen lassen, in `fehler`.
"use strict";
const { tr } = require("./sprache.cjs");

const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const util = require("node:util");
const zlib = require("node:zlib");

// Asynchron und mit Obergrenze: die Entpacker blockieren den Hauptprozess nicht, und `maxOutputLength` bricht ab,
// bevor eine Dekompressionsbombe den Speicher füllt (RangeError ERR_BUFFER_TOO_LARGE).
const inflateAsync = util.promisify(zlib.inflate);
const brotliAsync = util.promisify(zlib.brotliDecompress);

const ENDUNGEN = Object.freeze([".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"]);
const MAX_DATEI = 256 * 1024 * 1024; // größte Schriftdatei, die gelesen wird
const MAX_DATEIEN = 50_000; // Schutz gegen riesige Ordnerbäume
const MAX_TIEFE = 16;
const MAX_TABELLEN = 512;
const MAX_SCHNITTE = 256; // Schnitte je Sammlung (TTC)
// Grenzen gegen präparierte Schriften (WOFF/WOFF2 entpacken, Namen, Achsen). Eine installierte Schrift ist fremde Eingabe.
const MB = 1024 * 1024;
const MAX_ENTPACKT = 128 * MB; // Summe der angegebenen Tabellenlängen einer WOFF/WOFF2 (große CJK-Schriften: unter 50 MB)
const MAX_WOFF_DATEI = 64 * MB; // WOFF/WOFF2 werden ganz gelesen; echte Dateien sind komprimiert und deutlich kleiner
const MAX_TABELLE_GELESEN = 16 * MB; // eine einzelne aus WOFF entpackte Tabelle (gelesen werden nur name und fvar)
const MAX_NAME_BYTES = 1024; // ein Eintrag der name-Tabelle; längere werden übergangen (echte Namen: wenige Dutzend Bytes)
const MAX_NAMEN_BYTES = 2 * MB; // alle gelesenen Namen einer Tabelle zusammen (Einträge dürfen sich überlappen)
const MAX_ACHSEN = 64; // Variationsachsen je Schnitt (OpenType-Grenze)

const fehler = (text) => Object.assign(new Error(text), { code: "schrift_fehler" });

// ── Ordner ──────────────────────────────────────────────────────────────────────────────────────────────

function schriftOrdner(o = {}) {
  const plattform = o.plattform ?? process.platform;
  const umgebung = o.umgebung ?? process.env;
  const heim = o.heim ?? os.homedir();
  const liste = [];
  if (plattform === "win32") {
    const win = umgebung.WINDIR || umgebung.SystemRoot || "C:\\Windows";
    liste.push(path.win32.join(win, "Fonts"));
    if (umgebung.LOCALAPPDATA) liste.push(path.win32.join(umgebung.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"));
  } else if (plattform === "darwin") {
    liste.push("/System/Library/Fonts", "/Library/Fonts", path.join(heim, "Library", "Fonts"));
  } else {
    liste.push("/usr/share/fonts", "/usr/local/share/fonts");
    if (umgebung.XDG_DATA_HOME && path.isAbsolute(umgebung.XDG_DATA_HOME)) liste.push(path.join(umgebung.XDG_DATA_HOME, "fonts"));
    liste.push(path.join(heim, ".local", "share", "fonts"), path.join(heim, ".fonts"));
    for (const d of (umgebung.XDG_DATA_DIRS || "").split(":")) if (d && path.isAbsolute(d)) liste.push(path.join(d, "fonts"));
  }
  return [...new Set(liste)];
}

// ── Lesen der Tabellen ────────────────────────────────────────────────────────────────────────────────────

const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const u32 = (b, o) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const fixed = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) / 65536;
const genug = (b, n, was) => {
  if (!b || b.length < n) throw fehler(tr`${was}: Datei zu kurz`);
  return b;
};

// Zugriff auf Bytes: aus einem Puffer oder (große Dateien) aus einer offenen Datei
function pufferLeser(daten) {
  const b = Buffer.isBuffer(daten) ? daten : Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength);
  return { groesse: b.length, lesen: async (ofs, n) => b.subarray(ofs, Math.min(b.length, ofs + n)) };
}
function dateiLeser(datei, groesse) {
  return {
    groesse,
    lesen: async (ofs, n) => {
      const laenge = Math.max(0, Math.min(n, groesse - ofs));
      const b = Buffer.alloc(laenge);
      if (laenge > 0) await datei.read(b, 0, laenge, ofs);
      return b;
    },
  };
}

// name-Tabelle → Map nameID → bester Text (Windows Englisch vor Windows sonst vor Unicode vor Mac Roman)
function namenLesen(b) {
  const namen = new Map();
  if (!b || b.length < 6) return namen;
  const anzahl = u16(b, 2), speicher = u16(b, 4);
  const rang = new Map();
  let gelesen = 0;
  for (let i = 0; i < anzahl; i++) {
    const r = 6 + 12 * i;
    if (r + 12 > b.length) break;
    const plattform = u16(b, r), kodierung = u16(b, r + 2), sprache = u16(b, r + 4), id = u16(b, r + 6), laenge = u16(b, r + 8), ofs = u16(b, r + 10);
    let gute;
    if (plattform === 3 && (kodierung === 1 || kodierung === 10 || kodierung === 0)) gute = sprache === 0x409 ? 0 : (sprache & 0xff) === 0x09 ? 1 : 2;
    else if (plattform === 0) gute = 3;
    else if (plattform === 1 && kodierung === 0) gute = 4;
    else continue;
    if (rang.has(id) && rang.get(id) <= gute) continue;
    const a = speicher + ofs;
    if (a + laenge > b.length || laenge > MAX_NAME_BYTES) continue;
    gelesen += laenge;
    if (gelesen > MAX_NAMEN_BYTES) break;
    const roh = b.subarray(a, a + laenge);
    let text = "";
    if (plattform === 1) text = roh.toString("latin1");
    else for (let j = 0; j + 1 < roh.length; j += 2) text += String.fromCharCode(u16(roh, j));
    text = text.replace(/\u0000/g, "").trim();
    if (!text) continue;
    rang.set(id, gute);
    namen.set(id, text);
  }
  return namen;
}

// fvar → Achsen {tag, name, min, standard, max, versteckt}
function achsenLesen(b, namen) {
  if (!b || b.length < 16) return [];
  const ofs = u16(b, 4), anzahl = u16(b, 8), groesse = u16(b, 10);
  if (anzahl > MAX_ACHSEN) throw fehler(tr`unplausible Achsenzahl (${anzahl} Achsen)`);
  if (anzahl > 0 && groesse < 20) throw fehler(tr`unplausible Achsengröße (${groesse} Bytes)`);
  const achsen = [];
  for (let i = 0; i < anzahl; i++) {
    const a = ofs + i * groesse;
    if (a + 20 > b.length) break;
    const t = tag(b, a).trim();
    achsen.push({ tag: t, name: namen.get(u16(b, a + 18)) ?? t, min: fixed(b, a + 4), standard: fixed(b, a + 8), max: fixed(b, a + 12), versteckt: (u16(b, a + 16) & 1) === 1 });
  }
  return achsen;
}

// Ein Schnitt aus seinen Tabellen (tabelle(tag) → Bytes oder null)
async function schnittAus(tabellen, tabelle, index) {
  const umrisse = tabellen.has("glyf") && tabellen.has("loca") ? "glyf" : tabellen.has("CFF2") ? "CFF2" : tabellen.has("CFF ") ? "CFF" : null;
  const namen = namenLesen(await tabelle("name"));
  const familie = namen.get(16) ?? namen.get(1) ?? "";
  const stil = namen.get(17) ?? namen.get(2) ?? "";
  const voll = namen.get(4) ?? [familie, stil].filter(Boolean).join(" ");
  const achsen = tabellen.has("fvar") && umrisse ? achsenLesen(await tabelle("fvar"), namen) : [];
  return { index, familie, stil, name: voll || namen.get(6) || "", postscript: namen.get(6) ?? "", umrisse, cmap: tabellen.has("cmap"), achsen };
}

// sfnt (TTF/OTF bzw. ein Schnitt einer Sammlung) ab Offset `start`
async function sfntSchnitt(l, start, index) {
  const kopf = genug(await l.lesen(start, 12), 12, tr("Tabellenverzeichnis"));
  const anzahl = u16(kopf, 4);
  if (anzahl === 0 || anzahl > MAX_TABELLEN) throw fehler(tr`unplausibles Tabellenverzeichnis (${anzahl} Tabellen)`);
  const vz = genug(await l.lesen(start + 12, 16 * anzahl), 16 * anzahl, tr("Tabellenverzeichnis"));
  const tabellen = new Map();
  for (let i = 0; i < anzahl; i++) tabellen.set(tag(vz, 16 * i), { ofs: u32(vz, 16 * i + 8), laenge: u32(vz, 16 * i + 12) });
  const tabelle = async (t) => {
    const e = tabellen.get(t);
    if (!e || e.ofs + e.laenge > l.groesse) return null;
    return l.lesen(e.ofs, Math.min(e.laenge, 4 * 1024 * 1024));
  };
  return schnittAus(tabellen, tabelle, index);
}

async function woffSchnitt(l) {
  if (l.groesse > MAX_WOFF_DATEI) throw fehler(tr`WOFF größer als ${MAX_WOFF_DATEI / MB} MB`);
  const alles = await l.lesen(0, l.groesse);
  genug(alles, 44, tr("WOFF-Kopf"));
  const anzahl = u16(alles, 12);
  if (anzahl === 0 || anzahl > MAX_TABELLEN) throw fehler(tr`unplausibles WOFF-Verzeichnis (${anzahl} Tabellen)`);
  genug(alles, 44 + 20 * anzahl, tr("WOFF-Verzeichnis"));
  const tabellen = new Map();
  let summe = 0;
  for (let i = 0; i < anzahl; i++) {
    const e = 44 + 20 * i;
    const eintrag = { ofs: u32(alles, e + 4), komp: u32(alles, e + 8), laenge: u32(alles, e + 12) };
    if (eintrag.komp > eintrag.laenge) throw fehler(tr`WOFF: Tabelle ${tag(alles, e)} ist gespeichert größer als angegeben`);
    summe += eintrag.laenge;
    if (summe > MAX_ENTPACKT) throw fehler(tr`WOFF: Tabellen entpackt über ${MAX_ENTPACKT / MB} MB`);
    tabellen.set(tag(alles, e), eintrag);
  }
  const tabelle = async (t) => {
    const e = tabellen.get(t);
    if (!e || e.ofs + e.komp > alles.length) return null;
    const roh = alles.subarray(e.ofs, e.ofs + e.komp);
    if (e.komp >= e.laenge) return roh;
    if (e.laenge > MAX_TABELLE_GELESEN) throw fehler(tr`WOFF: Tabelle ${t} entpackt über ${MAX_TABELLE_GELESEN / MB} MB`);
    // Mehr als angegeben ist ein Fehler (maxOutputLength), weniger ebenfalls
    let aus;
    try {
      aus = await inflateAsync(roh, { maxOutputLength: e.laenge });
    } catch (f) {
      throw fehler(tr`WOFF: Tabelle ${t} lässt sich nicht innerhalb der angegebenen Länge entpacken (${f?.code ?? f?.message})`);
    }
    if (aus.length !== e.laenge) throw fehler(tr`WOFF: Tabelle ${t} entpackt ${aus.length} statt ${e.laenge} Bytes`);
    return aus;
  };
  return [await schnittAus(tabellen, tabelle, 0)];
}

// WOFF2: Tabellen liegen hintereinander im Brotli-Strom (ohne Füllbytes); glyf/loca/hmtx können umgeformt sein,
// name und fvar nie. Sammlungen (Flavor ttcf) kennt fontkit nicht – sie gelten als nicht lesbar.
const WOFF2_TAGS = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep", "CFF ", "VORG", "EBDT", "EBLC", "gasp", "hdmx", "kern", "LTSH", "PCLT", "VDMX", "vhea", "vmtx", "BASE", "GDEF", "GPOS", "GSUB", "EBSC", "JSTF", "MATH", "CBDT", "CBLC", "COLR", "CPAL", "SVG ", "sbix", "acnt", "avar", "bdat", "bloc", "bsln", "cvar", "fdsc", "feat", "fmtx", "fvar", "gvar", "hsty", "just", "lcar", "mort", "morx", "opbd", "prop", "trak", "Zapf", "Silf", "Glat", "Gloc", "Feat", "Sill"]; // sprache: fest (Tabellenkennungen)
function base128(b, p) {
  let wert = 0;
  for (let i = 0; i < 5; i++) {
    if (p.i >= b.length) throw fehler(tr("WOFF2-Verzeichnis abgeschnitten"));
    const x = b[p.i++];
    if (i === 0 && x === 0x80) throw fehler(tr("WOFF2: führende Null"));
    wert = wert * 128 + (x & 0x7f);
    if (!(x & 0x80)) return wert;
  }
  throw fehler(tr("WOFF2: Zahl zu lang"));
}
async function woff2Schnitt(l) {
  if (l.groesse > MAX_WOFF_DATEI) throw fehler(tr`WOFF2 größer als ${MAX_WOFF_DATEI / MB} MB`);
  const alles = await l.lesen(0, l.groesse);
  genug(alles, 48, tr("WOFF2-Kopf"));
  if (tag(alles, 4) === "ttcf") throw fehler(tr("WOFF2-Sammlung – wird nicht unterstützt"));
  const anzahl = u16(alles, 12), komprimiert = u32(alles, 20);
  if (anzahl === 0 || anzahl > MAX_TABELLEN) throw fehler(tr`unplausibles WOFF2-Verzeichnis (${anzahl} Tabellen)`);
  const p = { i: 48 };
  const liste = [];
  for (let i = 0; i < anzahl; i++) {
    if (p.i >= alles.length) throw fehler(tr("WOFF2-Verzeichnis abgeschnitten"));
    const flags = alles[p.i++];
    let t = WOFF2_TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      genug(alles, p.i + 4, tr("WOFF2-Verzeichnis"));
      t = tag(alles, p.i);
      p.i += 4;
    }
    const laenge = base128(alles, p);
    const version = (flags >> 6) & 3;
    const umgeformt = t === "glyf" || t === "loca" ? version === 0 : version !== 0;
    if (t === undefined) throw fehler(tr("WOFF2: unbekannte Tabellenkennung"));
    liste.push({ tag: t, laenge: umgeformt ? base128(alles, p) : laenge });
  }
  if (p.i + komprimiert > alles.length) throw fehler(tr("WOFF2: Daten abgeschnitten"));
  // Der Strom ist genau so lang wie die Summe der angegebenen Längen: mehr oder weniger ist ein Fehler.
  const summe = liste.reduce((s, e) => s + e.laenge, 0);
  if (summe === 0 || summe > MAX_ENTPACKT) throw fehler(tr`WOFF2: Tabellen entpackt ${summe === 0 ? "leer" : tr`über ${MAX_ENTPACKT / MB} MB`}`);
  let strom;
  try {
    strom = await brotliAsync(alles.subarray(p.i, p.i + komprimiert), { maxOutputLength: summe });
  } catch (f) {
    throw fehler(tr`WOFF2: Daten lassen sich nicht innerhalb der angegebenen Länge entpacken (${f?.code ?? f?.message})`);
  }
  if (strom.length !== summe) throw fehler(tr`WOFF2: entpackt ${strom.length} statt ${summe} Bytes`);
  const tabellen = new Map();
  let ofs = 0;
  for (const e of liste) {
    tabellen.set(e.tag, { ofs, laenge: e.laenge });
    ofs += e.laenge;
  }
  const tabelle = async (t) => {
    const e = tabellen.get(t);
    return e && e.ofs + e.laenge <= strom.length ? strom.subarray(e.ofs, e.ofs + e.laenge) : null;
  };
  return [await schnittAus(tabellen, tabelle, 0)];
}

// Alle Schnitte einer Schriftdatei (Puffer oder Leser). format: ttf | otf | ttc | woff | woff2
async function schnitteLesen(quelle) {
  const l = typeof quelle?.lesen === "function" ? quelle : pufferLeser(quelle);
  const kopf = genug(await l.lesen(0, 12), 12, tr("Schriftkopf"));
  const sig = tag(kopf, 0);
  if (sig === "ttcf") {
    const anzahl = u32(kopf, 8);
    if (anzahl === 0 || anzahl > MAX_SCHNITTE) throw fehler(tr`unplausible Sammlung (${anzahl} Schnitte)`);
    const ofs = genug(await l.lesen(12, 4 * anzahl), 4 * anzahl, tr("Sammlung"));
    const schnitte = [];
    for (let i = 0; i < anzahl; i++) schnitte.push(await sfntSchnitt(l, u32(ofs, 4 * i), i));
    return { format: "ttc", schnitte };
  }
  if (sig === "wOFF") return { format: "woff", schnitte: await woffSchnitt(l) };
  if (sig === "wOF2") return { format: "woff2", schnitte: await woff2Schnitt(l) };
  if (sig === "OTTO") return { format: "otf", schnitte: [await sfntSchnitt(l, 0, 0)] };
  if (sig === "\u0000\u0001\u0000\u0000" || sig === "true") return { format: "ttf", schnitte: [await sfntSchnitt(l, 0, 0)] };
  throw fehler(tr("keine OpenType/TrueType-Schrift"));
}

async function dateiSchnitte(pfad, groesse) {
  const datei = await fsp.open(pfad, "r");
  try {
    return await schnitteLesen(dateiLeser(datei, groesse));
  } finally {
    await datei.close();
  }
}

// ── Einlesen ──────────────────────────────────────────────────────────────────────────────────────────────

const zwischen = new Map(); // echter Pfad → { groesse, zeit, ergebnis | fehler }
const bekannt = new Set(); // echte Pfade der letzten Liste (schrift-lesen ohne weitere Prüfung)

async function dateienSammeln(ordner) {
  const dateien = [];
  const gesehen = new Set();
  const gehe = async (ort, tiefe) => {
    if (tiefe > MAX_TIEFE || dateien.length >= MAX_DATEIEN) return;
    let echt;
    try {
      echt = await fsp.realpath(ort);
    } catch {
      return;
    }
    if (gesehen.has(echt)) return; // Symlink-Schleifen und doppelt genannte Ordner
    gesehen.add(echt);
    let eintraege;
    try {
      eintraege = await fsp.readdir(echt, { withFileTypes: true });
    } catch {
      return;
    }
    eintraege.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of eintraege) {
      if (dateien.length >= MAX_DATEIEN) return;
      const p = path.join(echt, e.name);
      let istOrdner = e.isDirectory(), istDatei = e.isFile();
      if (e.isSymbolicLink()) {
        try {
          const st = await fsp.stat(p);
          istOrdner = st.isDirectory();
          istDatei = st.isFile();
        } catch {
          continue;
        }
      }
      if (istOrdner) await gehe(p, tiefe + 1);
      else if (istDatei && ENDUNGEN.includes(path.extname(e.name).toLowerCase())) dateien.push(p);
    }
  };
  for (const o of ordner) await gehe(o, 0);
  return dateien;
}

// Vorrang bei gleichem Namen: eigene Schriften (unter dem Heimordner) vor denen des Systems, dann TTF/OTF vor
// Sammlungen vor WOFF
const FORMAT_RANG = { ttf: 0, otf: 0, ttc: 1, woff2: 2, woff: 3 };

async function schriftenEinlesen(o = {}) {
  const t0 = Date.now();
  const ordner = o.ordner ?? schriftOrdner(o);
  const heim = o.heim ?? os.homedir();
  const dateien = await dateienSammeln(ordner);
  const schriften = [];
  const fehlerListe = [];
  const ohne = [];
  const neuBekannt = new Set();
  const protokoll = o.protokoll ?? ((...teile) => console.warn(...teile));
  for (const roh of dateien) {
    let pfad, st;
    try {
      pfad = await fsp.realpath(roh);
      st = await fsp.stat(pfad);
    } catch (e) {
      fehlerListe.push({ pfad: roh, grund: e.code ?? String(e.message) });
      continue;
    }
    if (st.size > MAX_DATEI) {
      fehlerListe.push({ pfad, grund: tr`größer als ${MAX_DATEI / 1024 / 1024} MB` });
      continue;
    }
    let z = zwischen.get(pfad);
    if (!z || z.groesse !== st.size || z.zeit !== st.mtimeMs) {
      try {
        z = { groesse: st.size, zeit: st.mtimeMs, ergebnis: await dateiSchnitte(pfad, st.size) };
      } catch (e) {
        z = { groesse: st.size, zeit: st.mtimeMs, fehler: e?.message ?? String(e) };
        // Nur beim Lesen, nicht bei jedem Treffer im Zwischenspeicher
        try {
          protokoll("[schriften]", `${pfad} übersprungen:`, z.fehler);
        } catch {}
      }
      zwischen.set(pfad, z);
    }
    if (z.fehler) {
      fehlerListe.push({ pfad, grund: z.fehler });
      continue;
    }
    neuBekannt.add(pfad);
    const eigen = pfad.startsWith(heim + path.sep);
    for (const s of z.ergebnis.schnitte) {
      if (!s.umrisse || !s.cmap) {
        ohne.push({ pfad, index: s.index, name: s.name, grund: !s.umrisse ? tr("keine Umrisse (Bitmap- oder Farbbild-Schrift)") : tr("keine Zeichentabelle (cmap)") });
        continue;
      }
      if (!s.name) {
        fehlerListe.push({ pfad, grund: tr`Schnitt ${s.index} ohne Namen` });
        continue;
      }
      schriften.push({ ...s, pfad, format: z.ergebnis.format === "ttf" && path.extname(pfad).toLowerCase() === ".otf" ? "otf" : z.ergebnis.format, groesse: st.size, zeit: st.mtimeMs, eigen });
    }
  }
  bekannt.clear();
  for (const p of neuBekannt) bekannt.add(p);
  // Gleicher Name mehrfach: eigener vor System, dann Format
  const beste = new Map();
  for (const s of schriften) {
    const k = s.name.toLowerCase();
    const alt = beste.get(k);
    if (!alt || (s.eigen && !alt.eigen) || (s.eigen === alt.eigen && FORMAT_RANG[s.format] < FORMAT_RANG[alt.format])) beste.set(k, s);
  }
  const liste = [...beste.values()].sort((a, b) => a.name.localeCompare(b.name, "de"));
  return { schriften: liste, doppelt: schriften.length - liste.length, ohneUmrisse: ohne, fehler: fehlerListe, ordner, dateien: dateien.length, dauerMs: Date.now() - t0 };
}

const istBekannt = (pfad) => bekannt.has(pfad);

// Bytes einer Schrift aus der letzten Liste (Renderer: fontkit)
async function schriftLesen(pfad) {
  if (typeof pfad !== "string" || !bekannt.has(pfad)) throw fehler(tr("Diese Schrift steht nicht in der Schriftliste – Liste neu einlesen"));
  const st = await fsp.stat(pfad);
  if (st.size > MAX_DATEI) throw fehler(tr`Schrift größer als ${MAX_DATEI / 1024 / 1024} MB`);
  return fsp.readFile(pfad);
}

// ── IPC (main.cjs: require("./schriften.cjs").schriftenAnmelden({...})) ────────────────────────────────────────
function schriftenAnmelden({ ipcMain, dialog, app, fenster, pruefen, dialogErlauben, TEST, gesperrt = [], protokoll }) {
  // E2E: FORMWERK_SCHRIFTORDNER (durch path.delimiter getrennt) ersetzt die Systemordner – eine feste Testliste
  const testOrdner = TEST && process.env.FORMWERK_SCHRIFTORDNER ? process.env.FORMWERK_SCHRIFTORDNER.split(path.delimiter).filter((x) => path.isAbsolute(x)) : null;
  ipcMain.handle("schriften-liste", async (e) => {
    pruefen(e);
    return schriftenEinlesen({ ...(testOrdner ? { ordner: testOrdner } : {}), ...(protokoll ? { protokoll } : {}) });
  });
  ipcMain.handle("schrift-lesen", async (e, pfad) => {
    pruefen(e);
    if (typeof pfad === "string" && bekannt.has(pfad)) return new Uint8Array(await schriftLesen(pfad));
    // Eigene Datei (Pfad aus dem Projekt bzw. getippt): dieselbe Prüfung wie bei der Fernsteuerung
    const { dateiLesen, pfadPruefen } = require("./fern/pfade.cjs");
    const g = pfadPruefen(pfad, { endungen: [...ENDUNGEN], art: "lesen", maxBytes: MAX_DATEI, gesperrt });
    return new Uint8Array(await dateiLesen(g.pfad, { maxBytes: MAX_DATEI }));
  });
  ipcMain.handle("schrift-waehlen", async (e) => {
    pruefen(e);
    if (TEST) return null; // E2E gibt Schriften als Pfad vor
    dialogErlauben();
    const r = await dialog.showOpenDialog(fenster(), {
      title: tr("Schriftdatei laden"),
      properties: ["openFile"],
      filters: [{ name: tr("Schriften"), extensions: ENDUNGEN.map((x) => x.slice(1)) }],
      defaultPath: app.getPath("downloads"),
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const pfad = r.filePaths[0];
    if (!ENDUNGEN.includes(path.extname(pfad).toLowerCase())) throw fehler(tr`${path.basename(pfad)}: erlaubt sind ${ENDUNGEN.join(", ")}`);
    const st = await fsp.stat(pfad);
    if (st.size > MAX_DATEI) throw fehler(tr`${path.basename(pfad)} ist größer als ${MAX_DATEI / 1024 / 1024} MB`);
    return { name: path.basename(pfad), pfad, daten: new Uint8Array(await fsp.readFile(pfad)) };
  });
}

module.exports = { ENDUNGEN, MAX_DATEI, MAX_ENTPACKT, schriftOrdner, schnitteLesen, schriftenEinlesen, schriftLesen, istBekannt, schriftenAnmelden };
