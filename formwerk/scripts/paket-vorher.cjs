// electron-builder-Haken „beforePack“ (package.json build.beforePack): Kein Linux-Paket mit einem nativen Kern, der nicht
// aus den Quellen dieses Baums gebaut ist (native/kern2/kennung.mjs). Der Haken greift bei jedem Weg zum Paket –
// npm run paket, npm run pakete, npm run release, electron-builder von Hand – und lässt FW_KERN_UNGEPRUEFT=1 nicht gelten.
// Das Windows-Paket hat keinen nativen Kern (dort rechnet der WASM-Kern).
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ADDON = path.join(__dirname, "..", "..", "native", "build", "Release", "formwerk_native.node"); // wie build.linux.extraResources

async function kernFuersPaket(addon = ADDON) {
  const { pruefen } = await import(pathToFileURL(path.join(__dirname, "..", "..", "native", "kern2", "kennung.mjs")).href);
  const p = pruefen(addon);
  if (!p.ok) throw new Error(`Kein Paket mit diesem Kern: ${p.text}`);
  if (p.ungeprueft) throw new Error("Kein Paket mit FW_KERN_UNGEPRUEFT=1: der Kern muss zu den Quellen passen.");
  return p;
}

module.exports = async function beforePack(kontext) {
  if (kontext?.electronPlatformName !== "linux") return;
  const p = await kernFuersPaket();
  console.log(`  • nativer Kern ${p.kennung.slice(0, 12)} passt zu den Quellen`);
};
module.exports.kernFuersPaket = kernFuersPaket;
module.exports.ADDON = ADDON;
