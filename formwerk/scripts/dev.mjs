// Entwicklung: Vite-Server starten (Hot Reload), dann Electron darauf zeigen lassen.

import { spawn } from "node:child_process";
import electron from "electron";
import { createServer } from "vite";

const server = await createServer();
await server.listen();
const url = server.resolvedUrls.local[0];
console.log(`Vite läuft auf ${url}`);

const prozess = spawn(electron, ["."], { stdio: "inherit", env: { ...process.env, VITE_DEV_SERVER_URL: url } });
prozess.on("close", async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
