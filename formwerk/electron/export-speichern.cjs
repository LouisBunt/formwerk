// Weitere Dateien eines Exports: exklusives Anlegen schützt auch bei parallelen Exporten und Symlinks. Vorhandene
// Namen bekommen eine Nummer („teil (2).stl“). Geschrieben wird atomar (atomar.cjs, exklusiv): unter dem Namen liegt
// nie eine halbe Datei, und ein inzwischen entstandenes Ziel wird nie ersetzt (ohne harte Links – FAT, exFAT – bleibt
// ein winziges Rennen zwischen Nachsehen und Umbenennen, atomar.cjs).
const fs = require("node:fs/promises");
const path = require("node:path");
const { atomarSchreiben } = require("./atomar.cjs");

// o.vorEinsetzen: wie bei atomarSchreiben – unmittelbar vor dem Einsetzen (main.cjs prüft dort den Ordner noch einmal)
async function speichernNeu(pfad, daten, o = {}) {
  const endung = path.extname(pfad), stamm = pfad.slice(0, pfad.length - endung.length);
  for (let n = 1; ; n++) {
    const ziel = n === 1 ? pfad : `${stamm} (${n})${endung}`;
    // Belegte Namen gleich überspringen, statt die Datei erst zu schreiben; die Entscheidung fällt beim Einsetzen
    if (await fs.lstat(ziel).then(() => true, () => false)) continue;
    try {
      await atomarSchreiben(ziel, daten, { exklusiv: true, ...(o.vorEinsetzen && { vorEinsetzen: o.vorEinsetzen }) });
    } catch (e) {
      if (e.code === "EEXIST") continue;
      throw e;
    }
    return ziel;
  }
}

module.exports = { speichernNeu };
