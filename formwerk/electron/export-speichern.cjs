// Weitere Dateien eines Exports: exklusives Anlegen schützt auch bei parallelen Exporten und Symlinks.
const fs = require("node:fs/promises");
const path = require("node:path");

async function speichernNeu(pfad, daten) {
  const endung = path.extname(pfad), stamm = pfad.slice(0, pfad.length - endung.length);
  for (let n = 1; ; n++) {
    const ziel = n === 1 ? pfad : `${stamm} (${n})${endung}`;
    let datei;
    try {
      datei = await fs.open(ziel, "wx");
    } catch (e) {
      if (e.code === "EEXIST") continue;
      throw e;
    }
    try {
      await datei.writeFile(daten);
    } finally {
      await datei.close();
    }
    return ziel;
  }
}

module.exports = { speichernNeu };
