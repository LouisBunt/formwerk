// electron-builder-Haken „afterAllArtifactBuild“ (package.json build.afterAllArtifactBuild): schreibt den Nachweis
// release/kern-kennung.json – Version, Kennung des eingepackten nativen Kerns und die Prüfsumme jedes Pakets. Damit
// prüft `npm run release -- --ohne-bau`, dass die fertigen Pakete in release/ aus dem heutigen Kern stammen (sonst
// wanderten alte Pakete ins Archiv, obwohl native/build inzwischen neu gebaut ist).
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { kernFuersPaket } = require("./paket-vorher.cjs");

const NACHWEIS = "kern-kennung.json";
const summe = (datei) => crypto.createHash("sha256").update(fs.readFileSync(datei)).digest("hex");

module.exports = async function afterAllArtifactBuild(ergebnis) {
  const linux = [...(ergebnis.platformToTargets?.keys?.() ?? [])].some((p) => p?.nodeName === "linux" || p?.name === "linux");
  const kennung = linux ? (await kernFuersPaket()).kennung : null;
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version;
  const artefakte = Object.fromEntries(ergebnis.artifactPaths.filter((p) => fs.statSync(p).isFile()).map((p) => [path.basename(p), summe(p)]));
  fs.writeFileSync(path.join(ergebnis.outDir, NACHWEIS), `${JSON.stringify({ version, kennung, artefakte }, null, 2)}\n`);
  return [];
};
module.exports.NACHWEIS = NACHWEIS;
