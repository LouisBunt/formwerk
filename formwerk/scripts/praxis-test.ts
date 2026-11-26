// Praxistest-Suite: Aufträge als Drehbücher mit Aufruf- und Zeichenbudget (scripts/daten/praxis/<n>.json)
// über den ganzen Weg – Node mit Kern (WASM, --kern=nativ), echter Verteiler, echter Transport (server.cjs auf einem
// Temp-Socket, Hauptprozess-Methoden wie der Kleber über die _intern-Methoden), echter MCP-Server über
// InMemoryTransport + SDK-Client. Bilder liefert eine Attrappe (PNG der verlangten Größe, die Optionen löst
// bildoptionen.ts echt auf); die Pixel prüft e2e/fern-bild.spec.ts.
//
// Gezählt werden die tools/call eines Drehbuchs und die Summe seiner Textinhalte (Bilder getrennt in Pixeln) – ein
// gerissenes Budget macht den Test rot. Geprüft wird am Modell über eigene Lese-Aufrufe außerhalb des Budgets, nie an
// den Antworttexten (SolidCraft bench_assistant). Sollwerte analytisch bzw. aus der Normtabelle (lochMasse).
// Drehbücher, die auf noch fehlende Befehle warten, laufen als „ausstehend“ mit Grund (Nr. 4 läuft über
// formwerk_rezept).
//   node scripts/praxis-test.ts [--kern=nativ] [--kosten]   (--kosten: Ist-Werte nach src/fern/hilfe/kosten.md)
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { regionenStarten } from "../src/app/regionen.ts";
import { kernSetzen, stand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { startZugabe } from "../src/daten/startwerte.ts";
import { bildOptionenAufloesen } from "../src/fern/bildoptionen.ts";
import { FernClient } from "../src/fern/client.ts";
import { mcpServerBauen } from "../src/fern/mcp.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenMessenAnmelden } from "../src/fern/methoden-messen.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { paramsPruefen } from "../src/fern/protokoll.ts";
import { ausfuehren, type FernKontext, fehlerBild, internAnmelden } from "../src/fern/verteiler.ts";
import { importFern } from "../src/import/ablauf.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { aufbereiten, pruefen as netzPruefen } from "../src/netz/netz.ts";
import type { SchriftListe } from "../src/plattform.ts";
import { schriftQuelleSetzen } from "../src/text/schriften.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { FUSS, FUSS_DATEI, FUSS_VOLUMEN, fussStl } from "./daten/praxis/fuss.ts";

const HIER = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const transport = require("../electron/fern/server.cjs") as { fernServerStarten(o: Record<string, unknown>): Promise<{ socket: string; schliessen(): Promise<void> }> };
const vertrag = require("../electron/fern/methoden.cjs") as { FernFehler: new (k: string, t: string, d?: Record<string, unknown>) => Error };

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
(await import("../src/erzeuger/scharnier/befehl.ts")).scharnierAnmelden();
(await import("../src/text/text.ts")).textAnmelden();
(await import("../src/netz/befehle.ts")).netzBefehleAnmelden();
(await import("../src/skizze/befehle.ts")).skizzenBefehleAnmelden(); // Skizzenbefehle fernfähig
if (!(await (await import("../src/skizze/modell.ts")).loeserLaden())) throw new Error("Löser lädt nicht");
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();
methodenMessenAnmelden();
(await import("../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();
(await import("../src/erzeuger/rezept/befehl.ts")).rezeptErzeugerAnmelden();
(await import("../src/fern/methoden-rezept.ts")).methodenRezeptAnmelden();
internAnmelden("_intern.dateiImport", true, importFern);
// Schriften wie in der App: die installierten (Nr. 2 graviert mit der Standardschrift)
{
  const sc = createRequire(import.meta.url)("../electron/schriften.cjs") as { schriftenEinlesen(): Promise<SchriftListe> };
  schriftQuelleSetzen({ liste: () => sc.schriftenEinlesen(), lesen: async (p: string) => new Uint8Array(await fs.promises.readFile(p)) });
}

// ── Transport: echter Server auf einem Temp-Socket, der Verteiler dahinter wie die Oberfläche ────────────────

const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "formwerk-praxis-"));
fs.copyFileSync(FUSS_DATEI, path.join(ordner, "fuss-yoben.stl")); // Nr. 3 importiert relativ zum Arbeitsordner
const kontextVon = (k: { signal: AbortSignal; methode: string; zeitlimitMs?: number; verbindung?: { id: number; client: string | null; cwd: string | null }; fortschritt?: FernKontext["fortschritt"] }): FernKontext => ({
  methode: k.methode,
  signal: k.signal ?? new AbortController().signal,
  client: { id: k.verbindung?.id ?? 0, name: k.verbindung?.client ?? "unbekannt", cwd: k.verbindung?.cwd ?? null },
  zeitlimitMs: k.zeitlimitMs ?? 0,
  ...(k.fortschritt && { fortschritt: k.fortschritt }),
});
// Fehler der Oberfläche → Fehler des Transports (wie der Kleber: Kürzel, Text, Daten)
async function oberflaeche(m: string, p: unknown, k: Parameters<typeof kontextVon>[0]): Promise<unknown> {
  try {
    return await ausfuehren(m, p, kontextVon(k));
  } catch (e) {
    const f = fehlerBild(e, k.signal);
    throw new vertrag.FernFehler(f.kuerzel, f.text, f.daten);
  }
}

// PNG einer Farbe in der verlangten Größe (Attrappe für _intern.bild)
function png(b: number, h: number): Buffer {
  const zeile = Buffer.concat([Buffer.from([0]), Buffer.alloc(b * 3, 0x60)]);
  const roh = Buffer.concat(Array.from({ length: h }, () => zeile));
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const x of buf) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const block = (typ: string, daten: Buffer) => {
    const t = Buffer.from(typ, "ascii");
    const l = Buffer.alloc(4);
    l.writeUInt32BE(daten.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(Buffer.concat([t, daten])));
    return Buffer.concat([l, t, daten, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(b, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), block("IHDR", ihdr), block("IDAT", zlib.deflateSync(roh)), block("IEND", Buffer.alloc(0))]);
}

type K = Parameters<typeof kontextVon>[0];
const server = await transport.fernServerStarten({
  socket: path.join(ordner, "fern.sock"),
  app: { name: "formwerk", version: "9.9.9-praxis" },
  sidecarDaten: { unsichtbar: true, kennung: null, nutzerdaten: ordner },
  halloDaten: () => ({ oberflaeche: 2, bereit: true, testmodus: true, unsichtbar: true, kennung: null }),
  statusDaten: () => ({ fenster: null, kern: { art: kernArt, version: "praxis", handles: 0 }, projekt: null, befehl: null, stand: stand.peek(), fernOffen: null }),
  weiterleiten: (m: string, p: unknown, _s: AbortSignal, k: K) => oberflaeche(m, p, k),
  mainMethoden: {
    "export.datei": async (p: Record<string, unknown>, k: K) => {
      const d = (await oberflaeche("_intern.exportDaten", { params: p }, k)) as { daten: Uint8Array; format: string; koerper: string[]; flach: boolean; hinweise: string[]; objekte?: unknown[] };
      fs.writeFileSync(String(p.pfad), d.daten);
      return { pfad: p.pfad, format: d.format, bytes: d.daten.byteLength, koerper: d.koerper, ...(d.flach && { flach: true }), ...(d.hinweise.length && { hinweise: d.hinweise }), ...(d.objekte && { objekte: d.objekte }) };
    },
    "projekt.speichern": async (p: Record<string, unknown>, k: K) => {
      const d = (await oberflaeche("_intern.projektDaten", { params: p }, k)) as { daten: Uint8Array; pfad: string | null; objekte: number; marke: number };
      const ziel = String(p.pfad ?? d.pfad);
      fs.writeFileSync(ziel, d.daten);
      await oberflaeche("_intern.projektGespeichert", { pfad: ziel, marke: d.marke }, k);
      return { pfad: ziel, bytes: d.daten.byteLength, objekte: d.objekte };
    },
    "datei.importieren": async (p: Record<string, unknown>, k: K) => oberflaeche("_intern.dateiImport", { params: p, daten: new Uint8Array(fs.readFileSync(String(p.pfad))) }, k),
    // Attrappe: die Optionen löst bildoptionen.ts echt auf (Namen, Aliase, Gelenk, Teile), das Bild ist eine Fläche
    "ansicht.bild": async (p: Record<string, unknown>, k: K) => {
      const r = paramsPruefen("ansicht.bild", p);
      if (!r.ok) throw new vertrag.FernFehler("params", r.probleme.map((x) => `${x.pfad}: ${x.text}`).join("; "), { probleme: r.probleme });
      let o;
      try {
        o = await bildOptionenAufloesen(r.params, kontextVon(k));
      } catch (e) {
        const f = fehlerBild(e);
        throw new vertrag.FernFehler(f.kuerzel, f.text, f.daten);
      }
      const bild = png(o.breite, o.hoehe);
      const kamera = { position: [100, -130, 100], ziel: [0, 0, 0], oben: [0, 0, 1], fov: 0 };
      const kacheln = o.kacheln.map((x) => ({ ...(x.ansicht && { ansicht: x.ansicht }), projektion: o.projektion, kamera, mmProPixel: 0.25, x: 0, y: 0, breite: o.breite, hoehe: o.hoehe }));
      return { mime: "image/png", breite: o.breite, hoehe: o.hoehe, bytes: bild.length, png: bild.toString("base64"), kamera, kacheln, stand: stand.peek() };
    },
  },
  protokoll: () => {},
});

// ── MCP über den echten Client ───────────────────────────────────────────────────────────────────────────

const mcp = mcpServerBauen({
  version: "9.9.9-praxis",
  log: () => {},
  start: { umgebung: {} },
  sidecar: () => null,
  verbinden: async () => {
    const client = await FernClient.verbinden({ socket: server.socket, client: "formwerk-mcp/praxis", version: "praxis", cwd: ordner, log: () => {} });
    return { client, modus: "unsichtbar", gestartet: false, pid: null, nutzerdaten: ordner, beenden: async () => client.schliessen() };
  },
});
const [ta, tb] = InMemoryTransport.createLinkedPair();
const sdk = new Client({ name: "praxis", version: "1" });
await Promise.all([mcp.server.connect(tb), sdk.connect(ta)]);

type Antwort = { content: { type: string; text?: string; data?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
const textVon = (r: Antwort) => r.content.filter((x) => x.type === "text").map((x) => x.text ?? "").join("\n");
async function werkzeug(name: string, args: Record<string, unknown>): Promise<Antwort> {
  return (await sdk.callTool({ name, arguments: args }, undefined, { timeout: 900_000 })) as Antwort;
}
// Prüfaufruf außerhalb des Budgets – Fehler sind hier ein Testfehler
async function lesen(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const r = await werkzeug(name, args);
  assert.ok(!r.isError, `${name} ${JSON.stringify(args).slice(0, 200)}: ${textVon(r)}`);
  return r.structuredContent ?? {};
}

// ── Sollwerte (analytisch bzw. Normtabelle), auf die Drehbücher mit {"soll": "name"} verweisen ─────────────

const ZUGABE = startZugabe();
const M4_SENK = lochMasse("M4", "senkkopf", { passung: "normal" }, ZUGABE);
const stumpf = (r1: number, r2: number, h: number) => (Math.PI * h * (r1 * r1 + r1 * r2 + r2 * r2)) / 3;
const senkVolumen = (wand: number) => {
  const [rs, rk] = [M4_SENK.schaft.d / 2, M4_SENK.kopf!.d / 2];
  const h = rk - rs;
  return Math.PI * rs * rs * wand + stumpf(rk, rs, h) - Math.PI * rs * rs * h;
};
// Handyhalter: Boden 84 × 80 × 5, Wände 3 × 80 × 17 links und rechts (innen 78); konvexe gerade Kanten zusammen
// 328 (unten) + 68 (Außenecken) + 332 (Wandkronen) + 48 (Innenecken der Wände) + 156 (Bodenkanten vorne/hinten) = 932
// mm – jede Fase 1 mm nimmt 0,5 mm² je mm Kante (an den Ecken überlappen die Fasen um < 0,03 %)
const HALTER_ROH = 84 * 80 * 5 + 2 * 3 * 80 * 12;
const SOLL: Record<string, number> = {
  halterRoh: HALTER_ROH,
  halterGebohrt: HALTER_ROH - 2 * senkVolumen(5),
  halterFertig: HALTER_ROH - 2 * senkVolumen(5) - 0.5 * 932,
  m4Senkung: M4_SENK.kopf!.d,
  fussVolumen: FUSS_VOLUMEN,
  fussGebohrt: FUSS_VOLUMEN - Math.PI * 2.5 * 2.5 * FUSS.hoehe,
  fussHoehe: FUSS.hoehe,
  // USB-C links: Rechteck 12 × 6,5 (+ Lochzugabe je Maß), Mitte 8 über dem Innenboden
  usbBreite: 12 + ZUGABE.loch,
  usbUnterkante: 8 - (6.5 + ZUGABE.loch) / 2,
  // Nr. 6: Platte 60 × 40 mit vier Ecken R 5, Bohrung konzentrisch zum Eckbogen – Ø 6,4 bei 5 hoch, Ø 6,6 bei 6
  halterplatte5: 5 * (2400 - 4 * (25 - (25 * Math.PI) / 4)) - 5 * Math.PI * 3.2 * 3.2,
  halterplatte6: 6 * (2400 - 4 * (25 - (25 * Math.PI) / 4)) - 6 * Math.PI * 3.3 * 3.3,
};
const sollVon = (x: unknown): number => (typeof x === "number" ? x : typeof x === "string" && x in SOLL ? SOLL[x]! : assert.fail(`Soll „${String(x)}“ unbekannt`));
// {"soll": "name"} in den Argumenten der Drehbücher durch die Zahl ersetzen
const einsetzen = (x: unknown): unknown => {
  if (Array.isArray(x)) return x.map(einsetzen);
  if (!x || typeof x !== "object") return x;
  const o = x as Record<string, unknown>;
  if (Object.keys(o).length === 1 && typeof o.soll === "string") return sollVon(o.soll);
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, einsetzen(v)]));
};

// ── Drehbücher ──────────────────────────────────────────────────────────────────────────────────────────

interface Pruefung {
  art: "huelle" | "volumen" | "messen" | "anzahl" | "kanten" | "datei" | "objekte" | "hoehe" | "skizze";
  [k: string]: unknown;
}
interface Drehbuch {
  nr: string;
  quelle?: string; // z. B. „Skizzen“: nicht Teil der sechs ursprünglichen Aufträge (ihr Gesamtbudget gilt ohne sie)
  aufgabe: string;
  ausstehend?: string; // Grund – läuft dann nicht
  aufrufe: { werkzeug: string; argumente: Record<string, unknown> }[];
  pruefungen: Pruefung[];
  budget: { aufrufe: number; zeichen: number };
}

async function pruefen(p: Pruefung, wo: string): Promise<void> {
  const toleranz = (p.toleranz as number | undefined) ?? 0.01;
  switch (p.art) {
    case "huelle": {
      const i = await lesen("formwerk_objekt_info", { id: p.objekt });
      for (const [k, soll] of [["min", p.min], ["max", p.max]] as const) {
        const s = (soll as unknown[]).map(sollVon);
        assert.ok((i[k] as number[]).every((x, j) => Math.abs(x - s[j]!) <= toleranz), `${wo}: ${k} ${JSON.stringify(i[k])}, soll ${JSON.stringify(s)}`);
      }
      return;
    }
    case "volumen": {
      const i = await lesen("formwerk_objekt_info", { id: p.objekt });
      const soll = sollVon(p.soll);
      const rel = (p.relativ as number | undefined) ?? 1e-4;
      assert.ok(typeof i.volumen === "number" && Math.abs(i.volumen - soll) <= Math.max(0.2, soll * rel), `${wo}: Volumen ${i.volumen}, soll ${soll.toFixed(3)} ± ${rel * 100} %`);
      return;
    }
    case "messen": {
      const r = await lesen("formwerk_messen", einsetzen(p.auftrag) as Record<string, unknown>);
      const pfad = String(p.wert).split(".");
      let wert: unknown = r;
      for (const k of pfad) wert = (wert as Record<string, unknown>)?.[k];
      if (typeof p.soll === "boolean") return assert.equal(wert, p.soll, `${wo}: messen ${p.wert}`);
      const soll = sollVon(p.soll);
      assert.ok(typeof wert === "number" && Math.abs(wert - soll) <= toleranz, `${wo}: messen ${p.wert} = ${String(wert)}, soll ${soll} ± ${toleranz}`);
      return;
    }
    case "anzahl": {
      const t = await lesen("formwerk_teile_suchen", { ...(p.objekt !== undefined && { objekt: p.objekt }), art: p.teil, filter: p.filter, detail: "tags" });
      const [von, bis] = Array.isArray(p.anzahl) ? (p.anzahl as [number, number]) : [p.anzahl as number, p.anzahl as number];
      assert.ok(t.anzahl >= von && t.anzahl <= bis, `${wo}: ${t.anzahl} ${String(p.teil)} ${JSON.stringify(p.filter)}, soll ${JSON.stringify(p.anzahl)}`);
      return;
    }
    case "hoehe": {
      // b liegt um soll über a (je genau ein Teil, Mitte z)
      const z = async (t: { objekt: string; art: string; filter: unknown }) => {
        const r = await lesen("formwerk_teile_suchen", { objekt: t.objekt, art: t.art, filter: t.filter });
        assert.equal(r.anzahl, 1, `${wo}: genau ein Teil für ${JSON.stringify(t.filter)}`);
        return (r.treffer as { mitte: number[] }[])[0]!.mitte[2]!;
      };
      const d = (await z(p.b as never)) - (await z(p.a as never));
      assert.ok(Math.abs(d - sollVon(p.soll)) <= toleranz, `${wo}: Höhe ${d}, soll ${sollVon(p.soll)}`);
      return;
    }
    case "kanten": {
      // keine Kante der Abfrage knickt stärker als knickMax (z. B. keine ungefaste 90°-Außenkante)
      const i = await lesen("formwerk_objekt_info", { id: p.objekt, kanten: { max: 1000, filter: p.filter } });
      const knicke = ((i.kanten as { knick?: number }[] | undefined) ?? []).map((k) => k.knick ?? 0);
      assert.ok(knicke.length > 0, `${wo}: keine Kanten`);
      assert.ok(Math.max(...knicke) <= (p.knickMax as number), `${wo}: Knick bis ${Math.max(...knicke)}°, erlaubt ${String(p.knickMax)}°`);
      return;
    }
    case "datei": {
      const pfad = path.join(ordner, String(p.pfad));
      assert.ok(fs.existsSync(pfad), `${wo}: ${pfad} fehlt`);
      const daten = fs.readFileSync(pfad);
      if (p.format === "stl") {
        const n = daten.readUInt32LE(80);
        const pos = new Float32Array(n * 9);
        for (let i = 0; i < n; i++) for (let j = 0; j < 9; j++) pos[i * 9 + j] = daten.readFloatLE(84 + 50 * i + 12 + 4 * j);
        const { netz } = aufbereiten(pos);
        const pr = netzPruefen(netz);
        assert.equal(pr.geschlossen, p.dicht ?? true, `${wo}: STL dicht (${pr.offeneKanten} offene Kanten)`);
        if (p.volumen !== undefined) assert.ok(Math.abs(Math.abs(pr.volumen) - sollVon(p.volumen)) <= sollVon(p.volumen) * ((p.relativ as number | undefined) ?? 1e-3), `${wo}: STL-Volumen ${pr.volumen}`);
      } else if (p.format === "3mf") assert.equal(daten.subarray(0, 2).toString("latin1"), "PK", `${wo}: 3MF ist ein ZIP`);
      return;
    }
    case "skizze": {
      // Skizze: Freiheitsgrade (und Konflikte) einer Skizze aus objekt_info
      const i = await lesen("formwerk_objekt_info", { id: p.objekt });
      const s = i.skizze as { freiheitsgrade: number; konflikte?: unknown[] } | undefined;
      assert.ok(s, `${wo}: ${String(p.objekt)} ist keine Skizze`);
      assert.equal(s.freiheitsgrade, p.freiheitsgrade, `${wo}: Freiheitsgrade`);
      assert.equal(s.konflikte?.length ?? 0, 0, `${wo}: Konflikte`);
      return;
    }
    case "objekte": {
      // so viele Objekte dieser Art (und mit diesem Namensmuster) in der Szene
      const s = await lesen("formwerk_szene", { ...(p.name !== undefined && { name: p.name }), ...(p.arten !== undefined && { arten: p.arten }) });
      assert.equal(s.anzahl, p.anzahl, `${wo}: Objekte ${JSON.stringify(p)}`);
      return;
    }
  }
}

const ergebnisse: { nr: string; aufgabe: string; aufrufe?: number; zeichen?: number; pixel?: number; budget: Drehbuch["budget"]; ausstehend?: string }[] = [];
const DREHBUECHER = fs
  .readdirSync(path.join(HIER, "daten", "praxis"))
  .filter((d) => d.endsWith(".json"))
  .sort((a, b) => a.localeCompare(b, "de", { numeric: true }))
  .map((d) => JSON.parse(fs.readFileSync(path.join(HIER, "daten", "praxis", d), "utf8")) as Drehbuch);

let n = 0;
for (const db of DREHBUECHER) {
  if (db.ausstehend) {
    console.log(`○ Nr. ${db.nr} ${db.aufgabe} – ausstehend: ${db.ausstehend}`);
    ergebnisse.push({ nr: db.nr, aufgabe: db.aufgabe, budget: db.budget, ausstehend: db.ausstehend });
    continue;
  }
  const t0 = performance.now();
  // frische Szene (außerhalb des Budgets)
  await lesen("formwerk_projekt", { aktion: "neu", verwerfen: true });
  let zeichen = 0;
  let pixel = 0;
  for (const [i, a] of db.aufrufe.entries()) {
    const r = await werkzeug(a.werkzeug, einsetzen(a.argumente) as Record<string, unknown>);
    zeichen += textVon(r).length;
    for (const c of r.content) if (c.type === "image") pixel += (r.structuredContent?.breite as number) * (r.structuredContent?.hoehe as number);
    assert.ok(!r.isError, `Nr. ${db.nr}, Aufruf ${i + 1} (${a.werkzeug}): ${textVon(r)}`);
  }
  for (const [i, p] of db.pruefungen.entries()) await pruefen(p, `Nr. ${db.nr}, Prüfung ${i + 1} (${p.art})`);
  assert.ok(db.aufrufe.length <= db.budget.aufrufe, `Nr. ${db.nr}: ${db.aufrufe.length} Aufrufe > Budget ${db.budget.aufrufe}`);
  assert.ok(zeichen <= db.budget.zeichen, `Nr. ${db.nr}: ${zeichen} Zeichen > Budget ${db.budget.zeichen}`);
  ergebnisse.push({ nr: db.nr, aufgabe: db.aufgabe, aufrufe: db.aufrufe.length, zeichen, pixel, budget: db.budget });
  n++;
  console.log(`✓ Nr. ${db.nr} ${db.aufgabe}: ${db.aufrufe.length}/${db.budget.aufrufe} Aufrufe, ${zeichen}/${db.budget.zeichen} Zeichen, ${pixel} Bildpunkte (${(performance.now() - t0).toFixed(0)} ms)`);
}

// Summe über die gelaufenen Drehbücher: höchstens ihre Budgets (Vorgabe: alle sechs ≤ 16 Aufrufe, ≤ 27 KB)
const gelaufen = ergebnisse.filter((e) => !e.ausstehend);
const summe = { aufrufe: gelaufen.reduce((s, e) => s + e.aufrufe!, 0), zeichen: gelaufen.reduce((s, e) => s + e.zeichen!, 0) };
const budgetSumme = { aufrufe: gelaufen.reduce((s, e) => s + e.budget.aufrufe, 0), zeichen: gelaufen.reduce((s, e) => s + e.budget.zeichen, 0) };
assert.ok(summe.aufrufe <= budgetSumme.aufrufe && summe.zeichen <= budgetSumme.zeichen);
const sechs = ergebnisse.filter((e) => !DREHBUECHER.find((d) => d.nr === e.nr)?.quelle);
assert.ok(sechs.reduce((s, e) => s + e.budget.aufrufe, 0) <= 16 && sechs.reduce((s, e) => s + e.budget.zeichen, 0) <= 27 * 1024, "Budgets der sechs ursprünglichen Aufträge (≤ 16 Aufrufe, ≤ 27 KB)");
// die Fixture von Nr. 3 passt zu ihrem Erzeuger
assert.ok(Buffer.from(fussStl()).equals(fs.readFileSync(FUSS_DATEI)), "fuss-yoben.stl passt nicht zu fuss.ts – node scripts/daten/praxis/fuss.ts --schreiben");

// Ist-Werte in die Kosten-Hilfe (nur mit --kosten, damit test:alle den Baum nicht verändert)
if (process.argv.includes("--kosten")) {
  const datei = path.join(HIER, "..", "src", "fern", "hilfe", "kosten.md");
  const alt = fs.readFileSync(datei, "utf8");
  const zahl = (x: number) => String(x).replace(".", ",");
  const zeilen = ergebnisse.map((e) => `| ${e.nr} | ${e.aufgabe} | ${e.ausstehend ? `ausstehend (${e.ausstehend})` : `${e.aufrufe} ${e.aufrufe === 1 ? "Aufruf" : "Aufrufe"}, ${zahl(Math.round((e.zeichen! / 1024) * 10) / 10)} KB`} | ${e.budget.aufrufe} · ${zahl(Math.round((e.budget.zeichen / 1024) * 10) / 10)} KB |`);
  const tabelle = ["<!-- praxis -->", "| Nr. | Auftrag | gemessen | Budget |", "|---|---|---|---|", ...zeilen, "<!-- /praxis -->"].join("\n");
  const neu = alt.includes("<!-- praxis -->") ? alt.replace(/<!-- praxis -->[\s\S]*<!-- \/praxis -->/, tabelle) : `${alt.trimEnd()}\n\nPraxistest (scripts/praxis-test.ts, je Auftrag gemessen):\n\n${tabelle}\n`;
  fs.writeFileSync(datei, neu);
  console.log(`  Kosten nach ${datei} geschrieben`);
}

console.log(`\n${n} Praxis-Drehbücher grün, ${ergebnisse.length - n} ausstehend (Kern: ${kernArt}) · zusammen ${summe.aufrufe} Aufrufe, ${(summe.zeichen / 1024).toFixed(1)} KB`);
await sdk.close();
await mcp.trennen();
await server.schliessen();
fs.rmSync(ordner, { recursive: true, force: true });
process.exit(0);
