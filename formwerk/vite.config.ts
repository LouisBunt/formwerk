import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version as string;

// ws: in der CSP braucht nur der Entwicklungsserver (HMR) – im Paket darf die Oberfläche keinen Socket öffnen.
// Fehlt die Stelle, bricht der Build ab, statt ws: stillschweigend mitzuliefern.
const cspOhneWs: Plugin = {
  name: "formwerk-csp-ohne-ws",
  apply: "build",
  transformIndexHtml(html) {
    const mit = "connect-src 'self' ws: blob: data:";
    if (!html.includes(mit)) throw new Error("formwerk2.html: connect-src mit ws: nicht gefunden – CSP und vite.config.ts abgleichen");
    return html.replace(mit, "connect-src 'self' blob: data:");
  },
};

export default defineConfig({
  plugins: [cspOhneWs],
  define: { __FORMWERK_VERSION__: JSON.stringify(version) }, // sichtbare Version in der Titelleiste
  // Relative Pfade, damit der Build auch über das app://-Protokoll von Electron lädt
  base: "./",
  worker: { format: "es" },
  // Das OpenCascade-WASM nicht vorbündeln, sonst findet der Loader seine .wasm nicht
  optimizeDeps: { exclude: ["replicad-opencascadejs", "manifold-3d"] },
  // JSX für Preact
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  // Oberfläche 2.0 und der Kernstart (die alte Seite 0.1 ist seit 0.8.6 gelöscht)
  build: { target: "es2022", chunkSizeWarningLimit: 4000, rollupOptions: { input: { formwerk2: "formwerk2.html", kernstart: "src/kern2/start.ts" } } },
});
