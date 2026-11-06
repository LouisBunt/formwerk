// Bündel für Terminal und MCP: scripts/formwerk-cli.ts samt Fern-Client, MCP-SDK und zod in EINE ESM-Datei für
// Node (dist-fern/formwerk-cli.mjs), ohne node_modules. Läuft mit System-Node oder mit dem Node im
// Formwerk-Programm (ELECTRON_RUN_AS_NODE=1) – nötig fürs Paket, das src/ und node_modules nicht ausliefert.
// Daneben die Startdatei dist-fern/formwerk-cli (sh), die electron-builder nach resources/fern/ legt.
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

const paket = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

const STARTDATEI = `#!/bin/sh
# Formwerk-Fernsteuerung (CLI + MCP-Server). Im installierten Paket mit dem Node, das im Formwerk-Programm steckt
# (ELECTRON_RUN_AS_NODE) – ohne System-Node; sonst (Repo: dist-fern/) mit node aus dem PATH.
hier="$(dirname "$(readlink -f "$0")")"
app="$hier/../../formwerk"
if [ -f "$app" ] && [ -x "$app" ]; then
  ELECTRON_RUN_AS_NODE=1 exec "$app" "$hier/formwerk-cli.mjs" "$@"
fi
exec node "$hier/formwerk-cli.mjs" "$@"
`;

// Startdatei schreiben und beides ausführbar machen (der Bundler kennt keine Dateirechte)
function startdatei(): Plugin {
  let ausgabe = "";
  return {
    name: "formwerk-startdatei",
    apply: "build",
    configResolved(c) {
      ausgabe = path.resolve(c.root, c.build.outDir);
    },
    writeBundle() {
      const sh = path.join(ausgabe, "formwerk-cli");
      fs.writeFileSync(sh, STARTDATEI, { mode: 0o755 });
      fs.chmodSync(sh, 0o755);
      const mjs = path.join(ausgabe, "formwerk-cli.mjs");
      if (fs.existsSync(mjs)) fs.chmodSync(mjs, 0o755);
    },
  };
}

export default defineConfig({
  // nur das Bündel: kein public/, keine HTML-Seiten
  publicDir: false,
  define: { __FORMWERK_VERSION__: JSON.stringify(paket.version) },
  // alles einbauen (SDK, zod …); Node-Bausteine (node:*) bleiben außen vor
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "scripts/formwerk-cli.ts",
    outDir: "dist-fern",
    emptyOutDir: true,
    target: "node20",
    minify: false,
    sourcemap: false,
    copyPublicDir: false,
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        format: "es",
        entryFileNames: "formwerk-cli.mjs",
        codeSplitting: false, // eine Datei, auch für das dynamisch geladene mcp.ts
        // Die Shebang-Zeile übernimmt der Bundler aus scripts/formwerk-cli.ts; require() von Node-Bausteinen in
        // CommonJS-Teilen (ajv …) macht er selbst zu Importen
      },
    },
  },
  plugins: [startdatei()],
});
