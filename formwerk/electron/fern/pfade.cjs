// Pfadprüfung für Fern-Methoden, die Dateien lesen oder schreiben (Projekt, Export, Bild), dazu atomares Schreiben
// und begrenztes Lesen. Nur im Hauptprozess: Pfade kommen von außen (CLI, MCP, also auch von einem LLM) und
// dürfen weder Gerätedateien noch Symlink-Ziele treffen oder still etwas überschreiben.
"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const atomar = require("../atomar.cjs");
const { FernFehler, GRENZEN } = require("./methoden.cjs");

const ENDUNGEN = Object.freeze({
  projekt: Object.freeze([".3mf"]),
  export: Object.freeze([".3mf", ".stl", ".obj", ".ply", ".amf", ".glb", ".gltf", ".step", ".stp", ".igs", ".iges", ".brep", ".brp", ".svg", ".dxf", ".pdf", ".csv", ".md"]),
  bild: Object.freeze([".png"]),
  import: Object.freeze([".step", ".stp", ".iges", ".igs", ".brep", ".brp", ".bbrep", ".stl", ".obj", ".3mf", ".ply", ".gltf", ".glb", ".amf", ".fbx", ".svg", ".dxf", ".png", ".jpg", ".jpeg", ".webp", ".scad"]),
});
// Pseudo-Dateisysteme: schreiben wäre Systemeingriff, lesen kann blockieren oder endlos sein
const IMMER_GESPERRT = Object.freeze(["/proc", "/sys", "/dev"]);
const PFAD_MAX = 4096;
const NAME_MAX = 255;

const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
// Dateisysteme ohne harte Links (FAT, manche FUSE): dort bleibt nur Nachsehen + Umbenennen (atomar.cjs)
const { OHNE_LINKS } = atomar;

const unzulaessig = (text, daten) => new FernFehler("pfad_unzulaessig", text, daten);

function innerhalb(pfad, ordner) {
  const r = path.relative(ordner, pfad);
  return r === "" || (r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
}

function echterPfad(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * Prüft einen Pfad von außen und liefert den echten, absoluten Zielpfad.
 * o.zweck "projekt" | "export" | "bild" (oder o.endungen) · o.art "schreiben" (Standard) | "lesen"
 * o.cwd absoluter Arbeitsordner des Clients – nur damit sind relative Pfade erlaubt
 * o.heim für „~/“ (Standard os.homedir()) · o.ueberschreiben · o.gesperrt zusätzliche Sperrorte · o.maxBytes (lesen)
 * Wirft FernFehler pfad_unzulaessig | datei_existiert | nicht_gefunden | zu_gross.
 * @returns {{ pfad: string, endung: string, existiert: boolean, groesse?: number }}
 */
function pfadPruefen(roh, o = {}) {
  const art = o.art ?? "schreiben";
  if (art !== "schreiben" && art !== "lesen") throw new Error(`pfadPruefen: unbekannte Art ${art}`);
  const endungen = o.endungen ?? ENDUNGEN[o.zweck];
  if (!endungen) throw new Error(`pfadPruefen: unbekannter Zweck ${o.zweck}`);

  if (typeof roh !== "string" || roh.trim() === "") throw unzulaessig("Pfad fehlt");
  if (roh.length > PFAD_MAX) throw unzulaessig(`Pfad länger als ${PFAD_MAX} Zeichen`);
  // NUL schneidet in C-Aufrufen ab, Zeilenumbrüche würden Protokollzeilen fälschen
  if (/[\u0000-\u001f\u007f]/.test(roh)) throw unzulaessig("Pfad enthält Steuerzeichen");

  let p = roh;
  if (p === "~" || p.startsWith("~/")) p = path.join(o.heim ?? os.homedir(), p.slice(1));
  else if (p.startsWith("~")) throw unzulaessig(`„${roh}“: ~nutzer wird nicht aufgelöst – absoluten Pfad angeben`);
  if (!path.isAbsolute(p)) {
    if (typeof o.cwd !== "string" || !path.isAbsolute(o.cwd)) {
      throw unzulaessig(`Relativer Pfad „${roh}“ ohne Arbeitsordner – absolut angeben (oder cwd bei „hallo“ mitschicken)`);
    }
    p = path.resolve(o.cwd, p);
  }
  p = path.resolve(p); // normalisiert ., .. und doppelte Trenner

  const name = path.basename(p);
  if (!name || Buffer.byteLength(name) > NAME_MAX) throw unzulaessig(`Dateiname fehlt oder ist länger als ${NAME_MAX} Byte`);
  const endung = path.extname(name).toLowerCase();
  if (!endungen.includes(endung)) {
    throw unzulaessig(`Endung „${endung || "(keine)"}“ passt nicht – erlaubt: ${endungen.join(", ")}`, { erlaubt: [...endungen] });
  }

  // Elternordner als echter Pfad: ein Symlink-Ordner darf keine Sperre umgehen
  let eltern;
  try {
    eltern = fs.realpathSync.native(path.dirname(p));
  } catch {
    throw unzulaessig(`Ordner ${path.dirname(p)} existiert nicht`);
  }
  if (!fs.statSync(eltern).isDirectory()) throw unzulaessig(`${path.dirname(p)} ist kein Ordner`);
  const ziel = path.join(eltern, name);

  for (const g of [...IMMER_GESPERRT, ...(o.gesperrt ?? [])]) {
    if (typeof g !== "string" || !path.isAbsolute(g)) continue;
    if (innerhalb(ziel, echterPfad(g)) || innerhalb(p, path.resolve(g))) throw unzulaessig(`${ziel} liegt in einem gesperrten Ort (${g})`);
  }

  let st = null;
  try {
    st = fs.lstatSync(ziel);
  } catch (e) {
    if (e.code !== "ENOENT") throw unzulaessig(`${ziel} ist nicht zugänglich (${e.code})`);
  }
  if (st?.isSymbolicLink()) throw unzulaessig(`${ziel} ist ein symbolischer Link – wird weder gelesen noch ersetzt`);
  if (st && !st.isFile()) throw unzulaessig(`${ziel} ist keine normale Datei (Ordner, Gerät, FIFO oder Socket)`);

  if (art === "lesen") {
    if (!st) throw new FernFehler("nicht_gefunden", `Datei ${ziel} existiert nicht`, { pfad: ziel });
    const grenze = o.maxBytes ?? GRENZEN.dateiLesenBytes;
    if (st.size > grenze) throw new FernFehler("zu_gross", `${ziel} ist größer als ${grenze} Byte`, { grenze, groesse: st.size });
    return { pfad: ziel, endung, existiert: true, groesse: st.size };
  }
  if (st && o.ueberschreiben !== true) {
    throw new FernFehler("datei_existiert", `${ziel} existiert schon – Überschreiben nur mit ueberschreiben:true`, { pfad: ziel });
  }
  return { pfad: ziel, endung, existiert: !!st };
}

const existiertFehler = (ziel) => new FernFehler("datei_existiert", `${ziel} existiert schon – Überschreiben nur mit ueberschreiben:true`, { pfad: ziel });

// Node kennt kein openat(): ein Elternordner, der zwischen Prüfen und Schreiben gegen einen Symlink getauscht
// wird, ließe sich sonst als Umweg nutzen. Daher muss der Ordner echt sein (wie von pfadPruefen geliefert) und
// es vor dem Umbenennen noch sein – das Fenster schrumpft auf wenige Systemaufrufe.
async function ordnerUnveraendert(eltern) {
  const echt = await fsp.realpath(eltern).catch(() => null);
  if (echt !== eltern) throw unzulaessig(`Ordner ${eltern} ist kein echter Pfad (mehr) – Symlink im Pfad oder während des Schreibens getauscht`);
}

/**
 * Atomar und durchgeschrieben schreiben (atomar.cjs): Temp-Datei exklusiv und ohne Symlink-Folgen im Zielordner, fsync,
 * dann umbenennen (ersetzt auch einen Symlink selbst, statt ihm zu folgen), fsync des Ordners. Ohne `ueberschreiben`
 * per hartem Link – der schlägt fehl, wenn das Ziel inzwischen entstanden ist (kein TOCTOU; ohne harte Links bleibt
 * ein winziges Rennen zwischen Nachsehen und Umbenennen, atomar.cjs).
 * `ziel` muss einen echten Elternordner haben (Ergebnis von pfadPruefen). o.ueberschreiben · o.modus (0o644, für eine
 * neue Datei; eine ersetzte behält ihre Rechte) · o.vorEinsetzen: läuft, wenn die neue Datei vollständig bereitliegt
 */
async function atomarSchreiben(ziel, daten, o = {}) {
  const ueberschreiben = o.ueberschreiben === true;
  const eltern = path.dirname(ziel);
  await ordnerUnveraendert(eltern);
  try {
    await atomar.atomarSchreiben(ziel, daten, {
      modus: o.modus ?? 0o644,
      exklusiv: !ueberschreiben,
      vorEinsetzen: async () => {
        await ordnerUnveraendert(eltern);
        await o.vorEinsetzen?.();
      },
    });
  } catch (e) {
    if (!ueberschreiben && e?.code === "EEXIST") throw existiertFehler(ziel);
    throw e;
  }
}

/**
 * Wie atomarSchreiben, für die Fern-Methoden: scheitert das Schreiben am Datenträger (voll, keine Rechte, Ordner weg),
 * wird daraus ein FernFehler befehl_fehler mit Klartext (data.text, data.pfad, data.fsCode) statt „intern“ – das Ziel
 * ist dann unverändert. FernFehler (Pfad unzulässig, Datei existiert) gehen unverändert durch.
 */
async function dateiSchreiben(ziel, daten, o = {}) {
  try {
    await atomarSchreiben(ziel, daten, o);
  } catch (e) {
    if (e instanceof FernFehler) throw e;
    const text = await atomar.schreibMeldung(ziel, e);
    throw new FernFehler("befehl_fehler", text, { text, pfad: ziel, ...(typeof e?.code === "string" && { fsCode: e.code }) });
  }
}

/**
 * Begrenzt lesen: O_NOFOLLOW gegen Symlinks, O_NONBLOCK damit eine FIFO nicht hängt; geprüft wird am offenen
 * Deskriptor. Höchstens grenze + 1 Byte werden gelesen – auch wenn die Datei nach dem stat() noch wächst.
 * `pfad` muss echt sein (Ergebnis von pfadPruefen); nach dem Öffnen muss er noch auf genau diese Datei zeigen.
 */
async function dateiLesen(pfad, o = {}) {
  const grenze = o.maxBytes ?? GRENZEN.dateiLesenBytes;
  let datei;
  try {
    datei = await fsp.open(pfad, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (e) {
    if (e.code === "ENOENT") throw new FernFehler("nicht_gefunden", `Datei ${pfad} existiert nicht`, { pfad });
    if (e.code === "ELOOP") throw unzulaessig(`${pfad} ist ein symbolischer Link`);
    throw unzulaessig(`${pfad} lässt sich nicht öffnen (${e.code})`);
  }
  try {
    const st = await datei.stat();
    if (!st.isFile()) throw unzulaessig(`${pfad} ist keine normale Datei`);
    const zuGross = () => new FernFehler("zu_gross", `${pfad} ist größer als ${grenze} Byte`, { grenze, groesse: st.size });
    if (st.size > grenze) throw zuGross();
    const jetzt = await fsp.stat(pfad).catch(() => null);
    if ((await fsp.realpath(pfad).catch(() => null)) !== pfad || !jetzt || jetzt.dev !== st.dev || jetzt.ino !== st.ino) {
      throw unzulaessig(`${pfad} wurde während des Öffnens umgelenkt`);
    }
    let puffer = Buffer.allocUnsafe(Math.min(st.size, grenze) + 1);
    let gelesen = 0;
    for (;;) {
      if (gelesen === puffer.length) {
        // seit stat() gewachsen: Puffer verdoppeln, höchstens bis grenze + 1
        if (gelesen > grenze) throw zuGross();
        const groesser = Buffer.allocUnsafe(Math.min(puffer.length * 2, grenze + 1));
        puffer.copy(groesser, 0, 0, gelesen);
        puffer = groesser;
      }
      const { bytesRead } = await datei.read(puffer, gelesen, puffer.length - gelesen, gelesen);
      if (bytesRead === 0) break;
      gelesen += bytesRead;
    }
    if (gelesen > grenze) throw zuGross();
    return puffer.subarray(0, gelesen);
  } finally {
    await datei.close();
  }
}

module.exports = { ENDUNGEN, IMMER_GESPERRT, OHNE_LINKS, atomarSchreiben, dateiLesen, dateiSchreiben, pfadPruefen };
