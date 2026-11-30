// Sicherungskopien wie Blenders .blend1: vor dem Überschreiben bleibt die bisherige Datei als „name (Sicherung 1).3mf“
// erhalten, ältere rücken eins weiter (höchstens 10). Gemeinsam für Speichern aus der Oberfläche (main.cjs) und per Fern
// (fernsteuerung.cjs projekt.speichern) – sonst legte das Speichern per CLI/MCP still keine Kopien an.
// Aufgerufen wird es aus atomarSchreiben (atomar.cjs, vorEinsetzen): die neue Datei liegt dann schon vollständig und
// durchgeschrieben bereit – scheitert das Schreiben (voller Datenträger), rückt keine Sicherung weiter.
// Die Kopie ist ein harter Link auf die bisherige Datei: kostet weder Zeit noch Platz und ist nach dem Speichern der
// einzige Name des alten Inhalts (das Speichern setzt eine neue Datei ein, es schreibt nie in die alte). Wo es keine
// harten Links gibt (FAT, exFAT, manche Netzlaufwerke) oder das Ziel ein Verweis ist, wird kopiert.
// Wirft nie: das Speichern hängt nicht an der Sicherungskopie – das Ergebnis sagt, ob sie gelungen ist.
const { tr } = require("./sprache.cjs");
const fs = require("node:fs/promises");
const { constants: K } = require("node:fs");
const path = require("node:path");
const atomar = require("./atomar.cjs");

// Kopie mit Durchschreiben (erst danach ersetzt sie eine ältere Sicherung). Durchgeschrieben über einen Lese-Handle:
// copyFile übernimmt die Rechte der Quelle, eine schreibgeschützte (0444) ließe sich also nicht zum Schreiben öffnen –
// fsync braucht unter Linux kein Schreibrecht
async function kopieren(von, nach) {
  await fs.copyFile(von, nach, K.COPYFILE_EXCL | (K.COPYFILE_FICLONE ?? 0));
  const h = await fs.open(nach, "r");
  try {
    await h.sync();
  } finally {
    await h.close();
  }
}

/**
 * @returns {Promise<{ art: "keine" | "link" | "kopie" } | { art: "fehler", text: string }>}
 * keine: nichts zu sichern (Anzahl 0 oder die Datei gibt es noch nicht) · fehler: text nennt Datei und Grund
 */
async function sicherungenAnlegen(ziel, roh, protokoll = () => {}) {
  const n = Math.min(10, Math.max(0, Math.floor(Number(roh) || 0)));
  if (n === 0) return { art: "keine" };
  let st;
  try {
    st = await fs.lstat(ziel);
  } catch {
    return { art: "keine" }; // neue Datei: nichts zu sichern
  }
  const endung = path.extname(ziel);
  const name = (i) => `${ziel.slice(0, ziel.length - endung.length)} (Sicherung ${i})${endung}`; // sprache: fest – Dateinamen der Sicherungen gleich in jeder Sprache (Weiterrücken)
  const fehler = (text, f) => {
    protokoll("[sicherung]", ziel, String(f?.message ?? f));
    return { art: "fehler", text: `${text}: ${atomar.fehlerGrund(f)}` };
  };
  // Ältere rücken eins weiter, die älteste fällt weg; eine fehlende Nummer ist kein Fehler. Scheitert das Rücken sonst
  // (Rechte), wird die bisherige Datei trotzdem gesichert – sie ist die, die gleich ersetzt wird.
  let ruecken = null;
  for (let i = n - 1; i >= 1; i--) {
    await fs.rename(name(i), name(i + 1)).catch((f) => {
      if (f?.code !== "ENOENT") ruecken ??= f;
    });
  }
  let art;
  try {
    // Erst unter einem Temp-Namen, dann über „Sicherung 1“: es gibt keinen Augenblick ohne sie
    art = await atomar.mitTemp(path.dirname(ziel), async (tmp) => {
      let art = "link";
      try {
        // nur eine normale Datei: ein harter Link auf einen Verweis sicherte den Verweis, nicht den Inhalt
        if (!st.isFile()) throw new Error(tr("kein harter Link auf einen Verweis"));
        await fs.link(ziel, tmp);
      } catch {
        await fs.unlink(tmp).catch(() => {});
        await kopieren(ziel, tmp);
        art = "kopie";
      }
      await fs.rename(tmp, name(1));
      return art;
    });
  } catch (f) {
    return fehler(tr`Sicherungskopie „${path.basename(name(1))}“ ließ sich nicht anlegen`, f);
  }
  if (ruecken) return fehler(tr`Ältere Sicherungskopien von „${path.basename(ziel)}“ ließen sich nicht weiterrücken`, ruecken);
  return { art };
}

module.exports = { sicherungenAnlegen };
