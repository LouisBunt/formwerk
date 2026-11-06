// Rezept-Regal (F12 F5, Louis' Antwort Aw5): projektübergreifende Vorlagen im Nutzerordner, <userData>/rezepte/<id>.json,
// je Datei ein Rezept (≤ 256 KB), höchstens 500 Dateien. Das Regal ist eine Vorlage, nie eine Bindung: ein Rezept „aus
// dem Regal“ ist eine Kopie im Projekt. Dieses Modul liest und schreibt nur Dateien und prüft Namen, Größen und die
// Form grob – die Oberfläche prüft den Inhalt streng mit dem Rezept-Schema, bevor irgendetwas davon läuft (Regal-Dateien
// sind Daten wie fremde Projekte). Kein Electron-Import: der Hauptprozess und die Tests rufen dieselben Funktionen.
const fs = require("node:fs/promises");
const { constants: K } = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

const MAX_BYTES = 256 * 1024;
const MAX_DATEIEN = 500;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
// Gerätenamen unter Windows („nul.json“ wäre ein Gerät, keine Datei) – als Regal-Id nie erlaubt
const GERAET = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const idGut = (id) => ID.test(id) && !GERAET.test(id);
// Lesen ohne Verweisen zu folgen und ohne an einer FIFO zu hängen (O_NONBLOCK); nur normale Dateien
const LESEN = K.O_RDONLY | (K.O_NOFOLLOW ?? 0) | (K.O_NONBLOCK ?? 0);

class RegalFehler extends Error {
  constructor(code, text) {
    super(text);
    this.code = code; // datei_existiert | nicht_gefunden | params | zu_gross
  }
}

const pfadVon = (ordner, id) => {
  if (!idGut(String(id))) throw new RegalFehler("params", `Regal-Id „${String(id).slice(0, 40)}“ ist ungültig (A–Z, a–z, 0–9, _ und - , höchstens 64 Zeichen, kein Gerätename wie nul/con)`);
  return path.join(ordner, `${id}.json`);
};

async function dateien(ordner) {
  let namen;
  try {
    namen = await fs.readdir(ordner);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return namen.filter((n) => n.endsWith(".json") && idGut(n.slice(0, -5))).sort();
}

// Eine Regal-Datei lesen: Verweise, Geräte, FIFOs → params; über MAX_BYTES → zu_gross (gelesen werden höchstens MAX_BYTES+1)
async function dateiLesen(datei, id) {
  let h;
  try {
    h = await fs.open(datei, LESEN);
  } catch (e) {
    if (e.code === "ENOENT") throw new RegalFehler("nicht_gefunden", `Im Rezept-Regal gibt es „${id}“ nicht`);
    if (e.code === "ELOOP" || e.code === "EMLINK") throw new RegalFehler("params", `Regal-Datei „${id}“ ist ein Verweis – nur normale Dateien`);
    throw e;
  }
  try {
    const st = await h.stat();
    if (!st.isFile()) throw new RegalFehler("params", `Regal-Datei „${id}“ ist keine normale Datei`);
    if (st.size > MAX_BYTES) throw new RegalFehler("zu_gross", `Regal-Datei „${id}“ ist über ${MAX_BYTES / 1024} KB`);
    const puffer = Buffer.alloc(MAX_BYTES + 1);
    let n = 0;
    for (;;) {
      const { bytesRead } = await h.read(puffer, n, puffer.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
      if (n > MAX_BYTES) throw new RegalFehler("zu_gross", `Regal-Datei „${id}“ ist über ${MAX_BYTES / 1024} KB`);
    }
    return puffer.subarray(0, n).toString("utf8");
  } finally {
    await h.close();
  }
}

// Kurzbild je Datei: id, name, parameter-Namen, quelle; eine kaputte Datei steht mit ungueltig
async function liste(ordner) {
  const aus = [];
  for (const n of (await dateien(ordner)).slice(0, MAX_DATEIEN)) {
    const id = n.slice(0, -5);
    try {
      let text;
      try {
        text = await dateiLesen(path.join(ordner, n), id);
      } catch (e) {
        if (e instanceof RegalFehler && e.code === "zu_gross") {
          aus.push({ id, name: id, parameter: [], ungueltig: `über ${MAX_BYTES / 1024} KB` });
          continue;
        }
        throw e;
      }
      const r = JSON.parse(text);
      if (!r || typeof r !== "object" || typeof r.name !== "string") throw new Error("kein Rezept");
      aus.push({
        id,
        name: r.name.slice(0, 80),
        parameter: Array.isArray(r.parameter) ? r.parameter.map((p) => String(p?.name ?? "")).slice(0, 30) : [],
        ...(r.quelle && typeof r.quelle === "object" && { quelle: { client: String(r.quelle.client ?? "").slice(0, 100), datum: String(r.quelle.datum ?? "").slice(0, 40) } }),
      });
    } catch (e) {
      aus.push({ id, name: id, parameter: [], ungueltig: String(e.message ?? e).slice(0, 120) });
    }
  }
  return aus;
}

async function lesen(ordner, id) {
  return dateiLesen(pfadVon(ordner, id), id);
}

// Schreiben: gleicher Name (in irgendeiner Datei) → datei_existiert, ersetzen nur mit ueberschreiben (dann wandert die
// alte Datei mit dem Namen weg); atomar über eine neue .tmp-Datei mit Zufallsnamen (wx: nie eine vorhandene oder einen
// Verweis beschreiben), im Fehlerfall aufgeräumt
async function schreiben(ordner, id, text, ueberschreiben) {
  const ziel = pfadVon(ordner, id);
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_BYTES) throw new RegalFehler("zu_gross", `Rezept über ${MAX_BYTES / 1024} KB`);
  let neu;
  try {
    neu = JSON.parse(text);
  } catch {
    throw new RegalFehler("params", "Rezept ist kein gültiges JSON");
  }
  if (!neu || typeof neu !== "object" || typeof neu.name !== "string") throw new RegalFehler("params", "Rezept ohne Namen");
  const vorhanden = await liste(ordner);
  const gleich = vorhanden.filter((v) => v.name === neu.name && v.id !== id);
  const selbst = vorhanden.some((v) => v.id === id);
  if ((gleich.length || selbst) && !ueberschreiben) throw new RegalFehler("datei_existiert", `Im Rezept-Regal gibt es „${neu.name}“ schon – ersetzen nur mit ueberschreiben: true`);
  if (!selbst && !gleich.length && vorhanden.length >= MAX_DATEIEN) throw new RegalFehler("zu_gross", `Das Rezept-Regal fasst höchstens ${MAX_DATEIEN} Rezepte`);
  await fs.mkdir(ordner, { recursive: true });
  const tmp = `${ziel}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, text, { flag: "wx" });
    await fs.rename(tmp, ziel);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
  for (const g of gleich) await fs.rm(path.join(ordner, `${g.id}.json`), { force: true });
}

module.exports = { MAX_BYTES, MAX_DATEIEN, RegalFehler, liste, lesen, schreiben };
