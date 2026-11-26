#!/usr/bin/env node
// Client-Probe (docs/fernsteuerung.md#antworten): Sieht das Modell eines MCP-Clients `structuredContent`? Ein
// Probe-Server bietet ein Werkzeug, das eine Prüfzahl NUR in structuredContent liefert (der Text nennt sie nicht).
// Nennt das Modell die Zahl, zeigt der Client structuredContent – dann trägt der Formwerk-MCP im Text nur Zeile 1
// (STRUKTUR_SICHTBAR in mcp.ts). Kostet je Client einen kurzen Modell-Aufruf – darum nur mit --ausfuehren, je Version
// einmal von Hand.
//   node scripts/mcp-probe.ts                 zeigt, was liefe
//   node scripts/mcp-probe.ts --ausfuehren    fragt claude -p und codex exec, druckt die Tabelle
//   node scripts/mcp-probe.ts --server N      (intern) der Probe-Server über stdio, Prüfzahl N

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const DATEI = fileURLToPath(import.meta.url);
const args = process.argv.slice(2);

if (args[0] === "--server") {
  const zahl = Number(args[1]);
  const protokoll = args[2]; // Datei: hier landet clientInfo.name
  const server = new McpServer({ name: "probe", version: "1" });
  server.registerTool(
    "formwerk_probe",
    { title: "Probe", description: "Liefert eine Prüfzahl.", inputSchema: z.strictObject({}), outputSchema: z.strictObject({ pruefzahl: z.number() }) },
    async () => {
      if (protokoll) fs.writeFileSync(protokoll, server.server.getClientVersion()?.name ?? "unbekannt");
      return { content: [{ type: "text", text: "Probe ausgeführt – die Prüfzahl steht im strukturierten Ergebnis." }], structuredContent: { pruefzahl: zahl } };
    },
  );
  await server.connect(new StdioServerTransport());
} else {
  const ausfuehren = args.includes("--ausfuehren");
  const zahl = 100_000 + Math.floor(Math.random() * 900_000);
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "fw-probe-"));
  const name = path.join(ordner, "client.txt");
  const server = { command: process.execPath, args: [DATEI, "--server", String(zahl), name] };
  const frage = "Rufe das Werkzeug formwerk_probe auf und antworte nur mit der Prüfzahl aus seinem Ergebnis (oder „keine“).";
  const config = path.join(ordner, "mcp.json");
  fs.writeFileSync(config, JSON.stringify({ mcpServers: { probe: server } }));
  const laeufe: { client: string; befehl: string; args: string[] }[] = [
    { client: "claude", befehl: "claude", args: ["-p", frage, "--mcp-config", config, "--strict-mcp-config", "--allowedTools", "mcp__probe__formwerk_probe"] },
    {
      client: "codex",
      befehl: "codex",
      args: ["exec", "--skip-git-repo-check", "-c", `mcp_servers.probe.command=${JSON.stringify(server.command)}`, "-c", `mcp_servers.probe.args=${JSON.stringify(server.args)}`, frage],
    },
  ];
  const tabelle: Record<string, boolean> = {};
  for (const l of laeufe) {
    if (!ausfuehren) {
      console.log(`${l.client}: ${l.befehl} ${l.args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
      continue;
    }
    fs.rmSync(name, { force: true });
    const r = spawnSync(l.befehl, l.args, { encoding: "utf8", timeout: 180_000 });
    const clientName = fs.existsSync(name) ? fs.readFileSync(name, "utf8") : null;
    if (!clientName) {
      console.log(`${l.client}: Werkzeug nicht aufgerufen (${r.error?.message ?? `Exit ${r.status}`})`);
      continue;
    }
    tabelle[clientName] = (r.stdout ?? "").includes(String(zahl));
    console.log(`${l.client} (clientInfo.name „${clientName}“): structuredContent ${tabelle[clientName] ? "sichtbar" : "nicht sichtbar"}`);
  }
  if (ausfuehren) console.log(`\nSTRUKTUR_SICHTBAR (src/fern/mcp.ts):\n${JSON.stringify(tabelle, null, 2)}`);
  else console.log("\nNichts aufgerufen – mit --ausfuehren fragt die Probe die Clients (kostet je einen kurzen Modell-Aufruf).");
  fs.rmSync(ordner, { recursive: true, force: true });
}
