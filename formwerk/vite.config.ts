import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version as string;

export default defineConfig({
  define: { __FORMWERK_VERSION__: JSON.stringify(version) }, // sichtbare Version in der Titelleiste
  // Relative Pfade, damit der Build auch über das app://-Protokoll von Electron lädt
  base: "./",
  worker: { format: "es" },
  // Das OpenCascade-WASM nicht vorbündeln, sonst findet der Loader seine .wasm nicht
  optimizeDeps: { exclude: ["replicad-opencascadejs", "manifold-3d"] },
  // JSX für Preact (wie Plasticity: Preact statt React)
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  // Oberfläche 2.0 und der Kernstart (die alte Seite 0.1 ist seit F13 D5 gelöscht)
  build: { target: "es2022", chunkSizeWarningLimit: 4000, rollupOptions: { input: { formwerk2: "formwerk2.html", kernstart: "src/kern2/start.ts" } } },
});
