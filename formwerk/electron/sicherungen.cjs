// Sicherungskopien wie Blenders .blend1: vor dem Überschreiben wandert die bisherige Datei nach „name (Sicherung 1).3mf“,
// ältere rücken eins weiter (höchstens 10). Gemeinsam für Speichern aus der Oberfläche (main.cjs) und per Fern
// (fernsteuerung.cjs projekt.speichern) – sonst legte das Speichern per CLI/MCP still keine Kopien an.
const fs = require("node:fs/promises");
const path = require("node:path");

async function sicherungenAnlegen(ziel, roh, protokoll = () => {}) {
  const n = Math.min(10, Math.max(0, Math.floor(Number(roh) || 0)));
  if (n === 0) return;
  try {
    await fs.access(ziel);
  } catch {
    return; // neue Datei: nichts zu sichern
  }
  const endung = path.extname(ziel);
  const name = (i) => `${ziel.slice(0, ziel.length - endung.length)} (Sicherung ${i})${endung}`;
  for (let i = n - 1; i >= 1; i--) await fs.rename(name(i), name(i + 1)).catch(() => {});
  await fs.copyFile(ziel, name(1)).catch((f) => protokoll("[sicherung]", ziel, String(f)));
}

module.exports = { sicherungenAnlegen };
