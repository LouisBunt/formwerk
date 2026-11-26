// Playwright-E2E gegen die echte Electron-App (npm run e2e). Läuft ohne sichtbares Fenster.
import { defineConfig } from "@playwright/test";

// Ein eigener Plugin-Ordner gilt nur, wenn ein Test ihn ausdrücklich vorgibt (appStarten({ env }), Fern-Instanzen) –
// nie einer aus der Shell, die den Testlauf startet
delete process.env.FORMWERK_PLUGINS;

export default defineConfig({
  testDir: ".",
  globalSetup: "./global-setup.ts", // nativer Kern nur, wenn er zu den Quellen passt
  outputDir: "../.e2e-ergebnisse",
  timeout: 60_000,
  workers: 1, // ein WebGL-Fenster nach dem anderen – Software-Rendering teilt sich die CPU
  // CI (geteilte Runner, WASM-Kern): ein zweiter Versuch für Zeit-Wackler; ein Test, der erst im zweiten grün wird,
  // steht im Bericht als „flaky“. Lokal bleibt es bei einem Versuch.
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
});
