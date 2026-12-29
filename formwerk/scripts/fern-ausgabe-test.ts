// MCP-Werkzeuge (docs/fernsteuerung.md#mcp-werkzeuge, Form der Antworten: #antworten): Werkzeugliste mit Annotationen
// nach Wirkungsklasse und strikten Schemas, Budgets und Seiten, Zahlen ohne Tausendertrenner, die 24-KB-Grenze, Fehler
// in drei Teilen mit genau einem nächsten Schritt (Tippfehler, Alias, Namen, Abfragen), Versionsabgleich mit einer
// Attrappen-App (Sidecar, list_changed, Protokoll 1, Fähigkeiten, lesende starten nie), outputSchema gegen echte
// Ergebnisse (alle Skript-Beispiele über formwerk_befehl), STRUKTUR_SICHTBAR, Hilfe/Ressourcen/Prompts nennen nur
// Echtes und ihre Beispiele laufen, Elicitation und Messprotokoll.
// Node mit WASM-Kern und echtem Verteiler (wie fern-befehl-test), MCP über InMemoryTransport + SDK-Client.
//   node scripts/fern-ausgabe-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema, ResourceUpdatedNotificationSchema, ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, stand, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { befehl } from "../src/befehle/register.ts";
import { alleBeispiele } from "../src/befehle/skript.ts";
import { AUSSTEHEND, abgleichen, sichtbar, WERKZEUG_METHODEN } from "../src/fern/abgleich.ts";
import { idAufloesen } from "../src/fern/aliase.ts";
import { fehlerText, kappen, kopfzeile, zahlText } from "../src/fern/ausgabe.ts";
import { FernFehler as ClientFehler, type FernClient } from "../src/fern/client.ts";
import * as E from "../src/fern/ergebnisse.ts";
import { hilfeText, THEMEN } from "../src/fern/hilfe.ts";
import { ANLEITUNG, KLASSEN_HINWEISE, mcpServerBauen, type McpOptionen, WERKZEUG_NAMEN } from "../src/fern/mcp.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { befehlLaufBild, methodenSzeneAnmelden, projektBild } from "../src/fern/methoden-szene.ts";
import { FAEHIGKEITEN, FEHLER, FERN_PROTOKOLL, METHODEN, METHODEN_NAMEN, type SkriptBeispiel } from "../src/fern/protokoll.ts";
import { ausfuehren, clientAnzeige, fehlerBild, type FernKontext } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { Verbunden } from "../src/fern/starten.ts";
import { mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";
import { bohrungMerken } from "../src/zustand/einstellungen.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
(await import("../src/netz/befehle.ts")).netzBefehleAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/formen.ts")).formenAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
bohrungAnmelden();
(await import("../src/werkzeuge/loch.ts")).lochAnmelden();
(await import("../src/erzeuger/magnet/befehl.ts")).magnetAnmelden();
(await import("../src/erzeuger/bajonett/befehl.ts")).bajonettAnmelden();
(await import("../src/erzeuger/scharnier/befehl.ts")).scharnierAnmelden();
await (await import("./zellen-plugin.ts")).zellenPluginLaden("vase"); // die Vase ist ein Zell-Plugin (plugins/vase)
(await import("../src/stempel/befehl.ts")).stempelAnmelden();
(await import("../src/erzeuger/inlay/befehl.ts")).inlayAnmelden();
(await import("../src/werkzeuge/ausschnitt.ts")).ausschnittAnmelden();
(await import("../src/werkzeuge/armierung.ts")).armierungAnmelden(); // Armierung
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
(await import("../src/relief/befehl.ts")).reliefAnmelden();
await (await import("./zellen-plugin.ts")).zellenPluginLaden("gridfinity"); // Zell-Plugin (plugins/gridfinity)
(await import("../src/werkzeuge/ebenen.ts")).ebenenBefehleAnmelden();
(await import("../src/zerleger/befehl.ts")).zerlegerAnmelden(); // 0.95 STL-Zerleger
(await import("../src/werkzeuge/kollision.ts")).kollisionAnmelden(); // 1.1 Kollisionen prüfen
(await import("../src/werkzeuge/baugruppe.ts")).baugruppeAnmelden(); // 1.4 Baugruppen & Gelenke
(await import("../src/werkzeuge/normteile-bau.ts")).normteileBauAnmelden(); // 1.4 Normteile
(await import("../src/skizze/befehle.ts")).skizzenBefehleAnmelden(); // Skizzenbefehle fernfähig
if (!(await (await import("../src/skizze/modell.ts")).loeserLaden())) throw new Error("Löser lädt nicht");
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
(await import("../src/fern/methoden-stapel.ts")).methodenStapelAnmelden();
(await import("../src/fern/methoden-messen.ts")).methodenMessenAnmelden();
(await import("../src/fern/methoden-kollision.ts")).methodenKollisionAnmelden(); // 1.1
(await import("../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();
(await import("../src/erzeuger/rezept/befehl.ts")).rezeptErzeugerAnmelden();
(await import("../src/fern/methoden-rezept.ts")).methodenRezeptAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));
const KB = 1024;

// ── Direkte Verbindung: der MCP spricht ohne Socket mit dem echten Verteiler ─────────────────────────────

const kontext = (fortschritt?: FernKontext["fortschritt"]): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name: "formwerk-mcp/test", cwd: null }, zeitlimitMs: 0, ...(fortschritt && { fortschritt }) });
const HALLO = { app: "formwerk" as const, version: "0.0.0-test", protokoll: FERN_PROTOKOLL, pid: process.pid, methoden: [...METHODEN_NAMEN], faehigkeiten: [...FAEHIGKEITEN], oberflaeche: 2 as const, bereit: true, testmodus: true, unsichtbar: false, kennung: null };
const gesehen: { methode: string; params: Record<string, unknown>; zeitlimitMs?: number }[] = [];
function direkt(hallo: Record<string, unknown> = HALLO): Verbunden {
  const client = {
    verbunden: true,
    socket: "/direkt",
    hallo,
    get veraltet() {
      return typeof hallo.protokoll === "number" && hallo.protokoll < FERN_PROTOKOLL;
    },
    versionsFehler: (installiert?: string) => new ClientFehler("version", `Formwerk ${String(hallo.version)} spricht Protokoll ${String(hallo.protokoll)} – bitte neu starten${installiert ? ` (installiert ist ${installiert})` : ""}`, { hinweis: "Formwerk neu starten" }),
    async aufruf(m: string, p: Record<string, unknown> = {}, o: { onFortschritt?: FernKontext["fortschritt"]; zeitlimitMs?: number } = {}) {
      gesehen.push({ methode: m, params: p, ...(o.zeitlimitMs !== undefined && { zeitlimitMs: o.zeitlimitMs }) });
      if (m === "status") return { ...hallo, clients: [{ id: 1, name: "formwerk-mcp/test" }], schlange: { wartend: 0, laeuft: null }, fenster: null, kern: null, projekt: projektBild(), befehl: befehlLaufBild(), stand: stand.peek(), fernOffen: null };
      // Logdatei liest der Hauptprozess (fernsteuerung.cjs) – hier eine Attrappe mit 60 Zeilen
      if (m === "protokoll.lesen") {
        const alle = Array.from({ length: 60 }, (_, i) => `2026-10-27T10:00:${String(i).padStart(2, "0")}Z [${i % 3 ? "fern" : "error"}] Zeile ${i} ${"x".repeat(60)}`).filter((z) => !p.filter || (p.filter === "fehler" ? z.includes("[error]") : z.includes(`[${String(p.filter)}]`)));
        const zeilen = alle.slice(-((p.zeilen as number | undefined) ?? 50));
        return { datei: "~/.config/Formwerk/formwerk.log", zeilen, ...(alle.length > zeilen.length && { mehr: true }) };
      }
      if (m === "export.datei") {
        const res = (await ausfuehren("_intern.exportDaten", { params: p }, kontext(o.onFortschritt))) as { daten: Uint8Array; format: string; koerper: string[]; flach: boolean; hinweise: string[]; objekte?: { id: string; name: string }[] };
        const fsMod = await import("node:fs");
        fsMod.writeFileSync(String(p.pfad), res.daten);
        return { pfad: String(p.pfad), format: res.format, bytes: res.daten.byteLength, koerper: res.koerper, ...(res.flach && { flach: true }), ...(res.hinweise.length && { hinweise: res.hinweise }), ...(res.objekte && { objekte: res.objekte }) };
      }
      try {
        return await ausfuehren(m, p, kontext(o.onFortschritt));
      } catch (e) {
        const f = fehlerBild(e);
        throw new ClientFehler(f.kuerzel, f.text, f.daten ?? {});
      }
    },
    schliessen() {},
    beiTrennung() {},
  };
  return { client: client as unknown as FernClient, modus: "andocken", gestartet: false, pid: null, nutzerdaten: null, beenden: async () => {} };
}

type Antwort = { content: { type: string; text?: string; data?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
async function mcp(o: Partial<McpOptionen> = {}, clientOptionen: ConstructorParameters<typeof Client>[1] = {}) {
  const m = mcpServerBauen({ version: "9.9.9", log: () => {}, start: { umgebung: {} }, verbinden: async () => direkt(), ...o });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" }, clientOptionen);
  await Promise.all([m.server.connect(b), client.connect(a)]);
  const rufen = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Antwort;
  return { client, rufen, schliessen: async () => (await client.close(), await m.trennen()) };
}
const textVon = (r: Antwort) => r.content.find((x) => x.type === "text")?.text ?? "";
const ok = (r: Antwort, was = "") => assert.ok(!r.isError, `${was}: ${textVon(r)}`);

// Frische Szene und Objekte direkt im Kern (schneller als Befehle)
async function neueSzene() {
  await ausfuehren("projekt.neu", { verwerfen: true }, kontext());
}
async function koerperEinfuegen(name: string, handle: number): Promise<SzObjekt> {
  const z = zustand.peek();
  const o = { id: `t${Math.random().toString(36).slice(2, 9)}`, name, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as unknown as SzObjekt;
  uebernehmen(`${name} anlegen`, { szene: mitObjekt(z.szene, o), auswahl: z.auswahl });
  return o;
}
const quaderEinfuegen = async (name: string, ecke: [number, number, number], groesse: [number, number, number]) => koerperEinfuegen(name, (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper);

// Die Klassen der Werkzeuge (Spalte „Art“ in docs/fernsteuerung.md#mcp-werkzeuge, hier festgehalten)
const KLASSE: Record<string, keyof typeof KLASSEN_HINWEISE> = {
  formwerk_status: "lesen", formwerk_hilfe: "lesen", formwerk_befehle: "lesen", formwerk_szene: "lesen", formwerk_objekt_info: "lesen", formwerk_teile_suchen: "lesen", formwerk_messen: "lesen", formwerk_kollisionen: "lesen", formwerk_bild: "lesen", formwerk_meldungen: "lesen", formwerk_warten: "lesen",
  formwerk_ansicht: "ansicht", formwerk_live: "ansicht", formwerk_auswahl: "auswahl",
  formwerk_befehl: "aendern", formwerk_befehl_antworten: "aendern", formwerk_stapel: "aendern", formwerk_objekt: "aendern", formwerk_erzeuger: "aendern", formwerk_rezept: "aendern", formwerk_verlauf: "aendern", formwerk_import: "aendern", formwerk_parameter: "aendern", formwerk_baugruppe: "aendern",
  formwerk_app: "datei", formwerk_projekt: "datei", formwerk_export: "datei",
  formwerk_einstellungen: "einstellung",
};

// ══ Werkzeuge, Annotationen, Größe, druckerfrei ══════════════════════════════════════════════════════════

await test("Werkzeuge: 28 geplant, die gebauten registriert (Methoden da), die ausstehenden ohne Methoden", async () => {
  assert.equal(Object.keys(WERKZEUG_METHODEN).length, 28); // 25 + kollisionen (1.1) + parameter & baugruppe (1.4)
  assert.deepEqual(Object.keys(KLASSE).sort(), Object.keys(WERKZEUG_METHODEN).sort());
  for (const [w, m] of Object.entries(WERKZEUG_METHODEN)) {
    if (AUSSTEHEND.has(w)) assert.ok(m.some((x) => !Object.hasOwn(METHODEN, x)), `${w}: Methoden sind da – Werkzeug bauen und aus AUSSTEHEND nehmen`);
    else for (const x of m) assert.ok(Object.hasOwn(METHODEN, x), `${w}: ${x} fehlt im Protokoll`);
  }
  assert.deepEqual([...WERKZEUG_NAMEN].sort(), Object.keys(WERKZEUG_METHODEN).filter((w) => !AUSSTEHEND.has(w)).sort());
  const m = await mcp();
  const { tools } = await m.client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [...WERKZEUG_NAMEN].sort());
  for (const t of tools) {
    assert.ok(t.title && t.title.length > 3, `${t.name}: Titel`);
    assert.deepEqual(t.annotations, KLASSEN_HINWEISE[KLASSE[t.name]!], `${t.name}: Annotationen nach Klasse`);
    assert.equal(t.annotations?.openWorldHint, false, t.name);
    assert.equal((t.inputSchema as { additionalProperties?: unknown }).additionalProperties, false, `${t.name}: strikt`);
    assert.ok((t.description ?? "").length <= 700, `${t.name}: Beschreibung ${t.description?.length} > 700`);
    assert.equal(t.outputSchema?.type, "object", `${t.name}: outputSchema`);
  }
  // beim Kürzen darf keine Beschreibung die eines anderen Werkzeugs werden (formwerk_meldungen trug die von formwerk_bild)
  const beschreibung = (n: string) => tools.find((t) => t.name === n)?.description ?? "";
  assert.match(beschreibung("formwerk_meldungen"), /Meldungen/);
  assert.match(beschreibung("formwerk_bild"), /Prüfbild/);
  const anfaenge = tools.map((t) => (t.description ?? "").slice(0, 40));
  assert.equal(new Set(anfaenge).size, anfaenge.length, "zwei Werkzeuge mit gleicher Beschreibung");
  const groesse = JSON.stringify({ tools }).length;
  // Testgrenze für tools/list: ≤ 22 KB (25 Werkzeuge), ≤ 23 KB (+ kollisionen), ≤ 27 KB (+ parameter & baugruppe 1.4)
  assert.ok(groesse <= 27 * KB, `tools/list ${groesse} Zeichen > 27 KB`);
  assert.ok(ANLEITUNG.length <= 1536, `Anleitung ${ANLEITUNG.length} > 1,5 KB`);
  assert.equal(m.client.getInstructions(), ANLEITUNG);
  // druckerfrei: kein Text nennt Einmessen, Druck-Check, Düse oder Preset
  const prompts = await Promise.all((await m.client.listPrompts()).prompts.map((p) => m.client.getPrompt({ name: p.name, arguments: { beschreibung: "x", objekt: "x", wunsch: "x", thema: "x", pfad: "x.stl" } })));
  const texte = [JSON.stringify({ tools }), ANLEITUNG, ...THEMEN.map((t) => hilfeText(t) ?? ""), JSON.stringify(prompts)].join("\n");
  for (const verboten of [/einmessen/i, /druck_check/i, /Druck-Check/, /Düse/, /Preset/]) assert.doesNotMatch(texte, verboten);
  await m.schliessen();
  console.log(`  tools/list ${groesse} Zeichen, Anleitung ${ANLEITUNG.length}`);
});

// ══ Budgets, Seiten, Zahlen, harte Grenze ════════════════════════════════════════════════════════════════

await test("Budgets: 30 Objekte → szene ≤ 2 KB mit weiter; Seiten lückenlos; 400 Flächen → objekt_info seitenweise ≤ 8 KB", async () => {
  await neueSzene();
  for (let i = 0; i < 30; i++) await quaderEinfuegen(`Quader ${i + 1}`, [i * 25, (i % 3) * 7.5, 0], [20, 15.25, 10 + i]);
  const m = await mcp();
  const s1 = await m.rufen("formwerk_szene");
  ok(s1, "szene");
  const sc1 = s1.structuredContent as E.SzeneKurz;
  assert.ok(JSON.stringify(sc1).length <= 2 * KB, `szene ${JSON.stringify(sc1).length} Zeichen > 2 KB`);
  assert.equal(sc1.anzahl, 30);
  assert.equal(sc1.mehr, true);
  assert.equal(sc1.weiter?.ab, sc1.objekte.length);
  assert.ok(sc1.objekte.length >= 10, `nur ${sc1.objekte.length} Objekte je Seite`);
  assert.match(textVon(s1).split("\n")[0]!, /^Szene „Neues Projekt“ \(ungespeichert\) · 30 Objekte \(\d+ gezeigt, weiter mit ab: \d+\) · Stand \d+$/);
  const ids = new Set(sc1.objekte.map((o) => o.id));
  let ab: number | undefined = sc1.weiter?.ab;
  while (ab !== undefined) {
    const s = (await m.rufen("formwerk_szene", { ab })).structuredContent as E.SzeneKurz;
    for (const o of s.objekte) ids.add(o.id);
    ab = s.weiter?.ab;
  }
  assert.equal(ids.size, 30, "alle Seiten zusammen = alle Objekte");
  const q = sc1.objekte[0]!;
  assert.deepEqual([q.min, q.max, q.volumen], [[0, 0, 0], [20, 15.25, 10], 3050]);
  // 400 Flächen: Prisma über ein 398-Eck
  const punkte = Array.from({ length: 398 }, (_, i) => [50 * Math.cos((i * 2 * Math.PI) / 398), 50 * Math.sin((i * 2 * Math.PI) / 398), 0] as [number, number, number]);
  const { kurve } = await k().anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: true } });
  const { regionen } = await k().anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kurve] });
  const { koerper } = await k().anfrage("hochziehen", { profil: regionen[0]!, hoehe: 5 });
  const prisma = await koerperEinfuegen("Prisma", koerper);
  const i1 = await m.rufen("formwerk_objekt_info", { id: "Prisma", flaechen: true });
  ok(i1, "objekt_info");
  const info = i1.structuredContent as E.ObjektInfoKurz;
  assert.equal(info.anzahl?.flaechen, 400);
  assert.equal(info.flaechen?.length, 50);
  assert.deepEqual(info.weiter, { flaechen: 50 });
  assert.ok(JSON.stringify(info).length <= 8 * KB, `objekt_info ${JSON.stringify(info).length} > 8 KB`);
  const i2 = (await m.rufen("formwerk_objekt_info", { id: prisma.id, flaechen: { ab: 50, max: 10 } })).structuredContent as E.ObjektInfoKurz;
  assert.equal(i2.flaechen?.length, 10);
  assert.deepEqual(i2.weiter, { flaechen: 60 });
  assert.ok(!info.flaechen!.some((f) => i2.flaechen!.some((g) => g.tag === f.tag)), "zweite Seite: andere Flächen");
  await m.schliessen();
});

// Wie nach dem Import einer großen Baugruppe: viele Gruppen (eine je Unterbaugruppe), alle Teile gewählt. Der Kopf
// (Auswahl, Gruppen) stand unbegrenzt auf jeder Seite: 1 Objekt je Aufruf, und über 8 KB machte kappen die Gruppen zu
// Id-Texten – das Ausgabeschema lehnte die ganze Antwort ab („expected object, received string at gruppen[…]“).
await test("Große Baugruppe (300 Gruppen, 600 gewählte Teile): formwerk_szene bleibt lesbar – Kopf gedeckelt, brauchbare Seiten, kappen hält das Schema", async () => {
  await neueSzene();
  const { koerper: h } = await k().anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [4, 4, 4] } });
  const objekte = new Map<string, SzObjekt>();
  const gruppen = [{ id: "gKopf", name: "Kopf", offen: false }];
  for (let g = 0; g < 299; g++) gruppen.push({ id: `gM${g}`, name: "Modul", offen: false, eltern: "gKopf" } as (typeof gruppen)[number]);
  for (let i = 0; i < 600; i++) {
    const id = `bt${i}`;
    objekte.set(id, { id, name: `Teil ${i + 1}`, art: "koerper", handle: h, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (i % 30) * 5, Math.floor(i / 30) * 5, 0, 1], sichtbar: true, gesperrt: false, druckbar: false, flaechenFarben: [], gruppe: i < 2 ? "gKopf" : `gM${Math.floor(i / 2) - 1}` } as unknown as SzObjekt);
  }
  uebernehmen("Baugruppe", { szene: { ...zustand.peek().szene, objekte, gruppen }, auswahl: { objekte: [...objekte.keys()], teile: [] } });
  const m = await mcp();
  for (const args of [{}, { ab: 300 }, { arten: ["koerper"], max: 5 }]) {
    const r = await m.rufen("formwerk_szene", args);
    ok(r, `szene ${JSON.stringify(args)}`);
    const sc = E.SzeneOderDelta.parse(r.structuredContent) as E.SzeneKurz;
    assert.equal(sc.anzahl, 600);
    assert.deepEqual([sc.auswahl?.objekte?.length, sc.auswahl?.anzahl], [20, 600], "Auswahl: die ersten 20 Ids + Anzahl");
    assert.equal(sc.gruppenAnzahl, 300);
    // nur die Gruppen der gezeigten Objekte samt Eltern – jede als Objekt mit eltern
    const noetig = new Set(["gKopf", ...sc.objekte.map((o) => o.gruppe!)]);
    assert.deepEqual(new Set(sc.gruppen!.map((g) => g.id)), noetig);
    assert.ok(sc.gruppen!.every((g) => (g.id === "gKopf" ? g.eltern === undefined && g.anzahl === 2 : g.eltern === "gKopf" && g.anzahl === 2 && g.name === "Modul")));
    if ("max" in args) assert.equal(sc.objekte.length, 5);
    else {
      assert.ok(sc.objekte.length >= 5, `nur ${sc.objekte.length} Objekte je Seite`);
      assert.ok(JSON.stringify(sc).length <= 3 * KB, `szene ${JSON.stringify(sc).length} Zeichen`);
      assert.equal(sc.weiter?.ab, ((args as { ab?: number }).ab ?? 0) + sc.objekte.length);
    }
  }
  // große Seite: die Objektliste wird gekappt (weiter.ab), die Gruppen bleiben Objekte
  const gross = await m.rufen("formwerk_szene", { max: 400 });
  ok(gross, "szene max 400");
  const g = E.SzeneOderDelta.parse(gross.structuredContent) as E.SzeneKurz & { gekuerzt?: string };
  assert.ok(JSON.stringify(g).length <= 8 * KB);
  assert.ok(g.objekte.length >= 15 && g.weiter?.ab === g.objekte.length, `${g.objekte.length} Objekte, weiter ${JSON.stringify(g.weiter)}`);
  assert.ok(g.gruppen!.every((x) => typeof x === "object"));
  await m.schliessen();
  // kappen selbst: eine nicht blätterbare Liste mit Ids, die das Schema nicht als Id erlaubt, wird abgeschnitten
  const roh = { stand: 1, objekte: [], anzahl: 0, gruppen: Array.from({ length: 300 }, (_, i) => ({ id: `g${i}`, name: "Modul", anzahl: 2 })) };
  const c = kappen(roh, 4 * KB, 0, new Set(["objekte", "neu", "geaendert"])).wert as unknown as { gruppen: unknown[]; gekuerzt: string; weiter?: unknown };
  assert.ok(JSON.stringify(c).length <= 4 * KB);
  assert.ok(c.gruppen.length < 300 && c.gruppen.every((x) => typeof x === "object"));
  assert.match(c.gekuerzt, /^gruppen: \d+ von 300$/);
  assert.equal(c.weiter, undefined);
});

await test("Schnappschuss: ändert der Nutzer die Szene, während die Kern-Infos laufen, nennt szene den Stand der gelieferten Objekte; lokal = lokales Volumen", async () => {
  await neueSzene();
  const m = await mcp();
  const neu = await quaderEinfuegen("Frisch", [0, 0, 0], [10, 10, 10]); // Info noch nicht im Zwischenspeicher
  const standVorher = stand.peek();
  const kern = k();
  const anfrage = kern.anfrage;
  let einmal = false;
  kern.anfrage = function (this: KernV2, art, daten, optionen) {
    const p = anfrage.call(this, art, daten, optionen);
    if (art === "info" && !einmal) {
      einmal = true;
      const z = zustand.peek();
      uebernehmen("Nutzer wählt", { ...z, auswahl: { objekte: [neu.id], teile: [] } }, true); // neuer Stand mitten im Lesen
    }
    return p;
  } as KernV2["anfrage"];
  try {
    const r = (await m.rufen("formwerk_szene")).structuredContent as E.SzeneKurz;
    assert.ok(einmal, "Kern-Info lief während des Lesens");
    assert.equal(r.stand, standVorher, "Stand des Schnappschusses");
    assert.equal(r.auswahl, undefined, "Auswahl des Schnappschusses (leer)");
    assert.notEqual(stand.peek(), standVorher);
  } finally {
    kern.anfrage = anfrage;
  }
  // skaliert (Faktor 2): welt 8000, lokal 1000
  const z = zustand.peek();
  const o = z.szene.objekte.get(neu.id)!;
  uebernehmen("Skalieren", { ...z, szene: mitObjekt(z.szene, { ...o, platzierung: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] } as SzObjekt) });
  const welt = (await m.rufen("formwerk_objekt_info", { id: "Frisch" })).structuredContent as E.ObjektInfoKurz;
  const lokal = (await m.rufen("formwerk_objekt_info", { id: "Frisch", koordinaten: "lokal" })).structuredContent as E.ObjektInfoKurz;
  assert.deepEqual([welt.volumen, welt.max], [8000, [20, 20, 20]]);
  assert.deepEqual([lokal.volumen, lokal.max, lokal.flaeche], [1000, [10, 10, 10], 600]);
  await m.schliessen();
});

await test("Zahlen: 1092 mm² als Zahl, im Text ohne Punkt; Rundung 0,001 mm · 0,1 mm² · 0,1 mm³", async () => {
  await neueSzene();
  await quaderEinfuegen("Platte", [0, 0, 0], [39, 28, 10]);
  const m = await mcp();
  const r = await m.rufen("formwerk_objekt_info", { id: "Platte", flaechen: { filter: { extrem: "oben" } } });
  ok(r);
  const info = r.structuredContent as E.ObjektInfoKurz;
  assert.equal(info.flaechen?.[0]?.flaeche, 1092);
  assert.equal(info.volumen, 10920);
  const kopf = textVon(r).split("\n")[0]!;
  assert.match(kopf, /„Platte“ 39 × 28 × 10 mm 10920 mm³/);
  assert.doesNotMatch(textVon(r), /1\.092|10\.920/);
  assert.equal(zahlText(1092.4, 1), "1092,4");
  assert.equal(zahlText(-0.0001), "0");
  assert.equal(zahlText(1234567.891, 2), "1234567,89");
  assert.deepEqual([E.mm(1.23456), E.mm2(1092.04), E.mm3(10920.06), E.grad(44.999)], [1.235, 1092, 10920.1, 45]);
  await m.schliessen();
});

await test("Harte Grenze: kappen kürzt die längste Liste, gültiges JSON, mehr/weiter, gekuerzt; objekt_info-Seiten eigene Schlüssel", () => {
  const gross = { stand: 1, objekte: Array.from({ length: 2000 }, (_, i) => ({ id: `o${i}`, name: `Teil ${i}`, art: "koerper", min: [0, 0, 0], max: [i, i, i] })), anzahl: 2000 };
  const g = kappen(gross, 24 * KB, 100);
  const text = JSON.stringify(g.wert);
  assert.ok(text.length <= 24 * KB, `${text.length}`);
  const w = JSON.parse(text) as { objekte: unknown[]; mehr: boolean; weiter: { ab: number }; gekuerzt: string };
  assert.equal(w.mehr, true);
  assert.equal(w.weiter.ab, 100 + w.objekte.length);
  assert.match(w.gekuerzt, /^objekte: \d+ von 2000$/);
  assert.ok(w.objekte.length > 100);
  const f = kappen({ flaechen: Array.from({ length: 900 }, (_, i) => ({ tag: i, typ: "eben", flaeche: 1, mitte: [i, i, i] })) }, 8 * KB, { flaechen: 50 });
  const fw = f.wert as unknown as { weiter: { flaechen: number }; flaechen: unknown[] };
  assert.equal(fw.weiter.flaechen, 50 + fw.flaechen.length);
  assert.equal(kappen({ a: [1, 2, 3] }, 1000).gekuerzt, undefined, "klein bleibt, wie es ist");
  // nicht blätterbar (Ergebnis eines Befehls): kein weiter – die übrigen Objekte bleiben als Id erhalten
  const befehl = { ok: true, befehl: "x", stand: 1, neu: Array.from({ length: 100 }, (_, i) => ({ id: `o${i}`, name: `Teil ${i}`, art: "koerper", min: [0, 0, 0], max: [i, i, i], volumen: i })), geaendert: [], entfernt: [] };
  const b = kappen(befehl, 2 * KB, 0, new Set()).wert as unknown as { neu: (string | { id: string })[]; weiter?: unknown; mehr?: unknown; gekuerzt: string };
  assert.ok(JSON.stringify(b).length <= 2 * KB);
  assert.equal(b.weiter, undefined);
  assert.equal(b.mehr, undefined);
  assert.equal(b.neu.length, 100, "alle Objekte bleiben – der Rest als Id");
  assert.equal(b.neu.at(-1), "o99");
  assert.match(b.gekuerzt, /^neu: \d+ von 100 ganz, der Rest als Id$/);
  // ohne kürzbare Liste (ein langer Text-Parameter, bis 64 KB) hält die Grenze trotzdem – gültiges JSON mit
  // Vermerk
  const lang = kappen({ id: "a", parameter: { text: "x".repeat(40_000), name: "kurz" } }, 24 * KB);
  assert.ok(JSON.stringify(lang.wert).length <= 24 * KB, `Text ${JSON.stringify(lang.wert).length} > 24 KB`);
  assert.match(String((lang.wert as Record<string, unknown>).gekuerzt), /^parameter\.text: Text auf \d+ von 40000 Zeichen gekürzt$/);
  assert.equal((lang.wert as { parameter: { name: string } }).parameter.name, "kurz");
});

// ══ Fehler mit Lösungshinweis ═══════════════════════════════════════════════════════════════════════════

await test("Fehler: jede Meldung drei Teile mit genau einer „→“-Zeile (alle Kürzel); Anforderung nur kurz", () => {
  const kuerzel = [...Object.keys(FEHLER), "keine_instanz", "verbindung_weg", "start_fehlgeschlagen", "version"];
  for (const k of kuerzel) {
    const t = fehlerText({ kuerzel: k, message: "Kopf", daten: { anforderung: { hinweis: "Höhe tippen", beispiel: ["<Höhe>"], felder: [{ name: "Höhe" }], punkt: false } } });
    const z = t.split("\n");
    assert.equal(z.length, 3, `${k}: drei Teile`);
    assert.equal(z.filter((x) => x.startsWith("→")).length, 1, `${k}: genau ein nächster Schritt`);
    assert.ok(z[1]!.length > 3, k);
    const j = JSON.parse(z[2]!);
    assert.equal(j.fehler, k);
    assert.deepEqual(j.anforderung, { hinweis: "Höhe tippen", beispiel: ["<Höhe>"], felder: ["Höhe"] }, `${k}: Anforderung kurz`);
  }
});

await test("Fehler: fillter → filter (mit Liste), koerper.quadr → koerper.quader, Antworten in der Id, Alias „heißt jetzt“, entfallen", async () => {
  await neueSzene();
  await quaderEinfuegen("Quader 1", [0, 0, 0], [20, 20, 10]);
  const m = await mcp();
  const f1 = await m.rufen("formwerk_teile_suchen", { objekt: "Quader 1", art: "kante", fillter: { z: 10 } });
  assert.equal(f1.isError, true);
  assert.match(textVon(f1), /\n→ fillter: unbekannter Schlüssel „fillter“ – meintest du „filter“\? Erlaubt: objekt, art, filter, max, ab, detail\n/);
  const f2 = await m.rufen("formwerk_befehl", { id: "koerper.quadr", antworten: ["@0,0,0", "10 10", "10"] });
  assert.equal(f2.isError, true);
  assert.match(textVon(f2), /^Fehler befehl_unbekannt: .*meintest du koerper\.quader/);
  assert.match(textVon(f2), /\n→ meintest du koerper\.quader[,?]/);
  const f3 = await m.rufen("formwerk_befehl", { id: "koerper.quader 60 40" });
  assert.match(textVon(f3), /Antworten gehören in antworten: id „koerper\.quader“, antworten \["60 40"\]/);
  assert.match(textVon(f3), /\n→ nur die Id in id, Zahlen und Punkte in antworten\n/);
  // Alias-Tabelle: die alte Id läuft weiter, solange es die neue gibt – sonst „heißt jetzt“; entfallene sagen warum
  const da = new Set(["bearbeiten.ausschnitt", "koerper.quader"]);
  assert.deepEqual(idAufloesen("druck.passprobe", (id) => da.has(id)), { ok: true, id: "bearbeiten.ausschnitt", warnung: "„druck.passprobe“ heißt jetzt „bearbeiten.ausschnitt“" });
  const ohneZiel = idAufloesen("druck.passprobe", () => false);
  assert.deepEqual(ohneZiel, { ok: false, heisstJetzt: "bearbeiten.ausschnitt" });
  assert.match(fehlerText({ kuerzel: "befehl_unbekannt", message: "x", daten: { heisstJetzt: "bearbeiten.ausschnitt" } }), /\n→ id "bearbeiten\.ausschnitt" nehmen\n/);
  const weg = idAufloesen("druck.brimOhren", () => false);
  assert.ok(!weg.ok && weg.entfaellt?.includes("druckerfrei"));
  assert.deepEqual(idAufloesen("koerper.quader", (id) => da.has(id)), { ok: true, id: "koerper.quader" });
  await m.schliessen();
});

await test("Namen statt Ids: eindeutig → geht, mehrdeutig → Kandidaten, unbekannt → ähnliche; Tags veralten, Abfrage mit anzahl", async () => {
  await neueSzene();
  await quaderEinfuegen("Quader 1", [0, 0, 0], [20, 20, 10]);
  await quaderEinfuegen("Doppelt", [30, 0, 0], [5, 5, 5]);
  await quaderEinfuegen("Doppelt", [40, 0, 0], [5, 5, 5]);
  const m = await mcp();
  ok(await m.rufen("formwerk_objekt_info", { id: "Quader 1" }), "Name");
  const d = await m.rufen("formwerk_objekt_info", { id: "Doppelt" });
  assert.match(textVon(d), /^Fehler mehrdeutig: „Doppelt“ heißen 2 Objekte/);
  assert.equal(JSON.parse(textVon(d).split("\n")[2]!).kandidaten.length, 2);
  const u = await m.rufen("formwerk_objekt_info", { id: "Quadr 1" });
  assert.match(textVon(u), /^Fehler nicht_gefunden: .*ähnlich: Quader 1/);
  assert.match(textVon(u), /\n→ meintest du Quader 1 \(/);
  // Auswahl im Befehl über eine Abfrage – anzahl stimmt nicht → nichts geändert
  const vorher = stand.peek();
  const a = await m.rufen("formwerk_befehl", { id: "bearbeiten.fase", auswahl: { teile: [{ objekt: "Quader 1", art: "kante", filter: { typ: "linie", z: 10 }, anzahl: 5 }] }, antworten: ["1"] });
  assert.match(textVon(a), /^Fehler nicht_gefunden: Abfrage traf 4 Kanten, erwartet 5/);
  assert.equal(stand.peek(), vorher, "nichts geändert");
  // passt sie, fast die Fase genau die vier oberen Kanten – in einem Aufruf
  const b = await m.rufen("formwerk_befehl", { id: "bearbeiten.fase", auswahl: { teile: [{ objekt: "Quader 1", art: "kante", filter: { typ: "linie", z: 10 }, anzahl: 4 }] }, antworten: ["1"] });
  ok(b, "Fase per Abfrage");
  const sc = b.structuredContent as E.BefehlKurz;
  assert.equal(sc.geaendert.length, 1);
  const v = (sc.geaendert[0] as E.ObjektKurz).volumen!;
  // vier Fasen à ½·1²·20, an den vier Ecken doppelt gezählt je 1³/3 (Gehrung)
  assert.ok(Math.abs(v - (4000 - 4 * 0.5 * 1 * 1 * 20 + 4 / 3)) < 0.1, `Volumen ${v}`);
  // alte Tags sind jetzt veraltet → Hinweis auf Abfragen
  const t = await m.rufen("formwerk_auswahl", { teile: [{ objekt: "Quader 1", art: "kante", tag: 999_999 }] });
  assert.match(textVon(t), /Tags ändern sich mit jeder Bearbeitung/);
  await m.schliessen();
});

// ══ Versionsabgleich und Start ═══════════════════════════════════════════════════════════════════════════

await test("Versionsabgleich: Sidecar ohne Verbindung, fehlende Methode → Werkzeug aus + list_changed + Hinweis einmal/Status immer", async () => {
  const ohneKamera = METHODEN_NAMEN.filter((x) => x !== "ansicht.kamera");
  // Sidecar beim Start: das Werkzeug erscheint gar nicht erst
  const s = await mcp({ sidecar: () => ({ protokoll: 2, methoden: METHODEN_NAMEN.filter((x) => x !== "befehle.liste") }) });
  assert.ok(!(await s.client.listTools()).tools.some((t) => t.name === "formwerk_befehle"));
  await s.schliessen();
  const s1 = await mcp({ sidecar: () => ({ protokoll: 1, methoden: undefined }) });
  assert.equal((await s1.client.listTools()).tools.length, WERKZEUG_NAMEN.length, "altes Sidecar: alle zeigen");
  await s1.schliessen();
  // nach dem Verbinden: hallo ohne ansicht.kamera
  let geaendert = 0;
  const m = await mcp({ verbinden: async () => direkt({ ...HALLO, methoden: ohneKamera }) });
  m.client.setNotificationHandler(ToolListChangedNotificationSchema, () => void geaendert++);
  assert.ok((await m.client.listTools()).tools.some((t) => t.name === "formwerk_ansicht"), "vor dem Verbinden: alle");
  const r = await m.rufen("formwerk_szene");
  ok(r);
  await schlaf(20);
  assert.ok(geaendert >= 1, "tools/list_changed");
  assert.ok(!(await m.client.listTools()).tools.some((t) => t.name === "formwerk_ansicht"));
  assert.match(textVon(r), /\nHinweis: Formwerk 0\.0\.0-test, MCP 9\.9\.9 – 1 Werkzeug fehlt \(formwerk_ansicht\): Formwerk neu starten\n/);
  assert.equal((r.structuredContent as { hinweis?: string }).hinweis, "Formwerk 0.0.0-test, MCP 9.9.9 – 1 Werkzeug fehlt (formwerk_ansicht): Formwerk neu starten");
  const r2 = await m.rufen("formwerk_szene");
  assert.doesNotMatch(textVon(r2), /Hinweis:/, "nur einmal");
  const st = await m.rufen("formwerk_status");
  assert.deepEqual((st.structuredContent as E.StatusKurz).hinweise, ["Formwerk 0.0.0-test, MCP 9.9.9 – 1 Werkzeug fehlt (formwerk_ansicht): Formwerk neu starten"], "Status immer");
  await m.schliessen();
  // App neuer als der MCP
  const neu = await mcp({ verbinden: async () => direkt({ ...HALLO, version: "99.0.0" }) });
  assert.match(textVon(await neu.rufen("formwerk_szene")), /Hinweis: MCP 9\.9\.9 älter als Formwerk 99\.0\.0 – Sitzung neu verbinden \(\/mcp\)/);
  await neu.schliessen();
  assert.equal(abgleichen({ version: "1.0.0", protokoll: FERN_PROTOKOLL, methoden: [...METHODEN_NAMEN] }, "1.0.0", WERKZEUG_NAMEN).hinweis, null);
  assert.deepEqual([...sichtbar(["formwerk_app", "formwerk_szene"], [])], ["formwerk_app"]);
});

await test("Protokoll 1 (0.8.x läuft noch): nur status/app/hilfe, alles andere „version“ mit „neu starten“; lesende starten nichts", async () => {
  const modi: string[] = [];
  const m = await mcp({
    version: "0.8.7",
    verbinden: async (modus) => {
      modi.push(modus);
      return direkt({ ...HALLO, version: "0.8.0", protokoll: 1 });
    },
  });
  const st = await m.rufen("formwerk_status");
  ok(st, "status");
  assert.equal((st.structuredContent as E.StatusKurz).protokoll, 1);
  assert.deepEqual((st.structuredContent as E.StatusKurz).hinweise, [`Formwerk 0.8.0 spricht Fern-Protokoll 1, diese Brücke ${FERN_PROTOKOLL} – App und Brücke auf denselben Stand bringen (Formwerk neu starten; installiert ist 0.8.7)`]);
  ok(await m.rufen("formwerk_hilfe"), "hilfe");
  const sz = await m.rufen("formwerk_szene");
  assert.match(textVon(sz), /^Fehler version: Formwerk 0\.8\.0 spricht Protokoll 1 – bitte neu starten \(installiert ist 0\.8\.7\)/);
  assert.match(textVon(sz), /\n→ Formwerk neu starten/);
  const b = await m.rufen("formwerk_befehl", { id: "koerper.quader" });
  assert.match(textVon(b), /^Fehler version: /);
  assert.deepEqual(modi, ["nie"], "lesend verbunden, nichts gestartet");
  assert.ok((await m.client.listTools()).tools.length === WERKZEUG_NAMEN.length, "die Liste bleibt – die Werkzeuge erklären sich");
  await m.schliessen();
});

await test("Fähigkeiten: reine Ausgabe-Option fehlt → weggelassen mit Vermerk; anderer neuer Param → version vor jeder Änderung", async () => {
  const tabelle = [
    { methode: "szene.lesen", param: "max", faehigkeit: "szene.lesen.max", nurAusgabe: true },
    { methode: "szene.lesen", param: "ab", faehigkeit: "szene.lesen.ab", nurAusgabe: false },
  ];
  const m = await mcp({ faehigkeitParams: tabelle });
  gesehen.length = 0;
  const r = await m.rufen("formwerk_szene", { max: 3 });
  ok(r);
  assert.equal(gesehen.at(-1)?.params.max, undefined, "weggelassen");
  assert.deepEqual((r.structuredContent as { vermerke?: string[] }).vermerke, ["max weggelassen – diese Formwerk-Version kennt es noch nicht"]);
  const vorher = gesehen.length;
  const f = await m.rufen("formwerk_szene", { ab: 2 });
  assert.match(textVon(f), /^Fehler version: .*kennt „szene\.lesen\.ab“ noch nicht – nichts geändert/);
  assert.equal(gesehen.slice(vorher).filter((x) => x.methode === "szene.lesen").length, 0, "nicht an die App geschickt");
  await m.schliessen();
  // mit der Fähigkeit geht der Param durch
  const m2 = await mcp({ faehigkeitParams: tabelle, verbinden: async () => direkt({ ...HALLO, faehigkeiten: ["szene.lesen.max", "szene.lesen.ab"] }) });
  ok(await m2.rufen("formwerk_szene", { max: 3, ab: 1 }));
  assert.deepEqual([gesehen.at(-1)?.params.max, gesehen.at(-1)?.params.ab], [3, 1]);
  await m2.schliessen();
});

// ══ outputSchema gegen echte Ergebnisse, STRUKTUR_SICHTBAR ═══════════════════════════════════════════════

// Ein Skript-Beispiel über den MCP: frische Szene, Aufbau (neue Objekte wählen), Kanten als Abfrage in der Auswahl
async function beispielUeberMcp(rufen: (n: string, a: Record<string, unknown>) => Promise<Antwort>, id: string, b: SkriptBeispiel): Promise<Antwort> {
  await neueSzene();
  const gewaehlt: string[] = [];
  let erstes: string | undefined;
  for (const s of b.aufbau ?? []) {
    const r = await rufen("formwerk_befehl", { id: s.id, antworten: s.antworten, ...(s.auswahl && {auswahl:s.auswahl}), ausgabe: "ids" });
    ok(r, `Aufbau ${s.id}`);
    const neu = (r.structuredContent as E.BefehlKurz).neu as string[];
    erstes ??= neu[0];
    const sc = r.structuredContent as E.BefehlKurz;
    for (const id of sc.entfernt) { const i = gewaehlt.indexOf(id); if (i >= 0) gewaehlt.splice(i,1); }
    if (s.auswaehlen) gewaehlt.push(...new Set([...neu,...sc.geaendert as string[]].filter((id) => !gewaehlt.includes(id))));
  }
  const auswahl = b.teile ? { teile: [{ objekt: erstes!, art: b.teile.art, filter: b.teile.filter }] } : b.aufbau?.length ? { objekte: gewaehlt } : undefined;
  return rufen("formwerk_befehl", { id, ...(b.parameter ? {parameter:b.parameter} : {antworten:b.antworten}), ...(auswahl && { auswahl }) });
}

bohrungMerken({ groesse: "M8", typ: "zylinderkopf", passung: "lose", seite: "gegenueber", mutter: true, tropfen: "an", ende: "alles" });
await test("outputSchema passt zu echten Ergebnissen: alle Skript-Beispiele über formwerk_befehl, kurz und gültig, Volumen stimmt", async () => {
  const m = await mcp();
  let anzahl = 0;
  for (const { id, nr, beispiel } of alleBeispiele()) {
    const r = await beispielUeberMcp(m.rufen, id, beispiel);
    ok(r, `${id} #${nr + 1}`);
    const sc = r.structuredContent as E.BefehlKurz;
    assert.ok(E.BefehlKurz.safeParse(sc).success, `${id} #${nr + 1}: Schema`);
    assert.ok(JSON.stringify(sc).length <= 6 * KB, `${id} #${nr + 1}: ${JSON.stringify(sc).length} > 6 KB`);
    const e = beispiel.erwartet ?? {};
    if (e.neu !== undefined) assert.equal(sc.neu.length, e.neu, `${id} #${nr + 1}: neu`);
    if (e.geaendert !== undefined) assert.equal(sc.geaendert.length, e.geaendert, `${id} #${nr + 1}: geändert`);
    if (e.volumen !== undefined) {
      const v = [...sc.neu, ...sc.geaendert].reduce((s, o) => s + ((o as E.ObjektKurz).volumen ?? 0), 0);
      assert.ok(Math.abs(v - e.volumen) <= Math.max(0.2, Math.abs(e.volumen) * 1e-4), `${id} #${nr + 1}: Volumen ${v}, erwartet ${e.volumen}`);
    }
    if (e.min && e.max && sc.neu.length + sc.geaendert.length === 1) {
      const o = [...sc.neu, ...sc.geaendert][0] as E.ObjektKurz;
      if (o.min) assert.ok(o.min.every((x, i) => Math.abs(x - e.min![i]!) <= 2e-3) && o.max!.every((x, i) => Math.abs(x - e.max![i]!) <= 2e-3), `${id} #${nr + 1}: Hülle ${JSON.stringify([o.min, o.max])}`);
    }
    assert.ok(textVon(r).split("\n")[0]!.length <= 160, `${id}: Kopfzeile`);
    anzahl++;
  }
  console.log(`  ${anzahl} Beispiele über den MCP`);
  await m.schliessen();
});

await test("outputSchema der lesenden Werkzeuge an echten Szenen; STRUKTUR_SICHTBAR → Text nur Zeile 1", async () => {
  await neueSzene();
  const m = await mcp();
  ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] }));
  ok(await m.rufen("formwerk_befehl", { id: "kurven.kreis", antworten: ["@40,0,0", "5"] }));
  const pruefen = async (name: string, args: Record<string, unknown>, schema: { safeParse(x: unknown): { success: boolean } }, grenze: number) => {
    const r = await m.rufen(name, args);
    ok(r, name);
    assert.ok(schema.safeParse(r.structuredContent).success, `${name}: Schema`);
    assert.ok(JSON.stringify(r.structuredContent).length <= grenze, `${name}: ${JSON.stringify(r.structuredContent).length} > ${grenze}`);
    return r;
  };
  const sz = await pruefen("formwerk_szene", {}, E.SzeneKurz, 2 * KB);
  assert.equal((sz.structuredContent as E.SzeneKurz).regionen?.length, 1, "Region des Kreises");
  await pruefen("formwerk_objekt_info", { id: "Quader 1", flaechen: true, kanten: { filter: { z: 10 } }, fangpunkte: true }, E.ObjektInfoKurz, 8 * KB);
  const t = await pruefen("formwerk_teile_suchen", { art: "kante", filter: { z: 10, typ: "linie" } }, E.TeileKurz, 1.5 * KB);
  const tk = t.structuredContent as E.TeileKurz;
  assert.equal(tk.anzahl, 4);
  assert.equal(tk.teile.length, 1);
  assert.equal(tk.treffer?.[0]?.objekt, tk.teile[0]!.objekt, "ohne objekt: Treffer nennen ihr Objekt");
  const tags = await pruefen("formwerk_teile_suchen", { objekt: "Quader 1", art: "kante", filter: { z: 10 }, detail: "tags" }, E.TeileKurz, 300);
  assert.equal((tags.structuredContent as E.TeileKurz).treffer, undefined);
  // teile ist fertig für die Auswahl
  const aw = await pruefen("formwerk_auswahl", { teile: tk.teile }, E.AuswahlKurz, 4 * KB);
  assert.deepEqual((aw.structuredContent as { teile: E.TeileKurzform[] }).teile, tk.teile);
  const ids = await pruefen("formwerk_befehle", {}, E.BefehleKurz, 3 * KB); // 1.4: Platz für Voll-CAD-Befehls-Ids
  assert.ok((ids.structuredContent as E.BefehleKurz).gruppen?.koerper?.includes("koerper.quader"));
  const liste = await pruefen("formwerk_befehle", { suche: "fillet" }, E.BefehleKurz, 1.5 * KB);
  assert.equal((liste.structuredContent as E.BefehleKurz).befehle?.[0]?.id, "bearbeiten.rundung");
  const hilfe = await pruefen("formwerk_befehle", { ids: ["bearbeiten.fase", "datei.speichern"], detail: "hilfe" }, E.BefehleKurz, 3 * KB);
  const fase = (hilfe.structuredContent as E.BefehleKurz).befehle!.find((b) => b.id === "bearbeiten.fase")!;
  assert.ok(fase.ablauf?.length && fase.beispiele?.length && fase.vorher, "hilfe: Ablauf, Beispiel, Voraussetzung");
  assert.doesNotMatch(JSON.stringify(fase), /Taste/, "ohne Tastenwissen");
  assert.equal((hilfe.structuredContent as E.BefehleKurz).befehle!.find((b) => b.id === "datei.speichern")?.stattdessen, "formwerk_projekt", "stattdessen als Werkzeugname");
  // detail „felder“: die Parameter-Felder als Kurztext (Name, Typ, Pflicht/Vorgabe, Grenzen) statt des JSON-Schemas;
  // detail „schema“ bleibt wie es war
  const felder = await pruefen("formwerk_befehle", { ids: ["koerper.zylinder", "koerper.boolean"], detail: "felder" }, E.BefehleKurz, 3 * KB);
  const fz = felder.structuredContent as E.BefehleKurz & { ohneSchema?: string[] };
  assert.deepEqual(fz.befehle!.map((b) => b.id), ["koerper.zylinder"]);
  assert.deepEqual(fz.ohneSchema, ["koerper.boolean"]);
  assert.ok((fz.befehle![0] as { felder?: string[] }).felder?.some((z) => /^ *hoehe +Zahl +Pflicht/.test(z)), "felder je Befehl");
  const text = (felder.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
  assert.match(text, /^ +radius +Zahl >0 ≤10000 +optional/m);
  assert.match(text, /koerper\.boolean: kein parameter-Schema/);
  assert.doesNotMatch(text, /"\$schema"|"properties"/, "kein JSON-Schema im Text");
  const json = await m.rufen("formwerk_befehle", { ids: ["koerper.zylinder"], detail: "schema" });
  ok(json, "detail schema");
  assert.ok((json.structuredContent as { befehle: { parameter?: unknown }[] }).befehle[0]!.parameter, "schema: weiter das JSON-Schema");
  assert.ok(JSON.stringify(felder.structuredContent).length < JSON.stringify(json.structuredContent).length, "felder kürzer als schema");
  await pruefen("formwerk_meldungen", {}, E.MeldungenKurz, 2 * KB);
  await pruefen("formwerk_status", {}, E.StatusKurz, 1 * KB);
  await pruefen("formwerk_hilfe", {}, E.HilfeKurz, 1 * KB);
  await pruefen("formwerk_verlauf", { aktion: "rueckgaengig" }, E.VerlaufKurz, 1 * KB);
  await pruefen("formwerk_verlauf", { aktion: "lesen" }, E.VerlaufKurz, 1 * KB);
  await pruefen("formwerk_projekt", { aktion: "neu", verwerfen: true }, E.ProjektKurz, 2 * KB);
  // Text: Zeile 1 + JSON – sieht der Client structuredContent (Probe), nur Zeile 1
  assert.equal(textVon(sz).split("\n").length, 2);
  await m.schliessen();
  const s = await mcp({ strukturSichtbar: { test: true } });
  const r = await s.rufen("formwerk_szene");
  assert.equal(textVon(r).split("\n").length, 1, "nur die Kopfzeile");
  assert.ok(r.structuredContent && (r.structuredContent as E.SzeneKurz).stand > 0);
  await s.schliessen();
});

// ══ Hilfe, Ressourcen, Prompts ═══════════════════════════════════════════════════════════════════════════

// Werkzeug-, Befehls- und Methodennamen in einem Text
const werkzeugeIn = (t: string) => [...new Set(t.match(/\bformwerk_[a-z_]+/g) ?? [])];
const idsIn = (t: string) => [...new Set(t.match(/\b(?:koerper|kurven|bearbeiten|transform|ansicht|datei|erzeuger|ebene|messen|druck|gridfinity|bauteile)\.[a-zA-Z]+\b/g) ?? [])];

await test("Anleitung, Hilfe, Beschreibungen und Prompts nennen nur echte Werkzeuge und Befehle; Hilfe-Beispiele laufen", async () => {
  const m = await mcp();
  const { tools } = await m.client.listTools();
  const prompts = await Promise.all((await m.client.listPrompts()).prompts.map((p) => m.client.getPrompt({ name: p.name, arguments: { beschreibung: "Halter 60 mm", objekt: "Halter", wunsch: "breiter", thema: "Bohrungen", pfad: "~/teil.stl" } })));
  assert.deepEqual((await m.client.listPrompts()).prompts.map((p) => p.name).sort(), ["aendern", "bauen", "pruefen", "vorfuehren"]);
  const quellen: [string, string][] = [["Anleitung", ANLEITUNG], ...THEMEN.map((t) => [`Hilfe ${t}`, hilfeText(t) ?? ""] as [string, string]), ...tools.map((t) => [`Beschreibung ${t.name}`, t.description ?? ""] as [string, string]), ["Prompts", JSON.stringify(prompts)]];
  for (const [wo, text] of quellen) {
    assert.ok(text.length > 0, `${wo}: leer`);
    for (const w of werkzeugeIn(text)) assert.ok(WERKZEUG_NAMEN.includes(w), `${wo}: ${w} gibt es nicht`);
    for (const id of idsIn(text)) assert.ok(befehl(id) || Object.hasOwn(METHODEN, id), `${wo}: ${id} ist weder Befehl noch Methode`);
  }
  for (const t of THEMEN) assert.ok((hilfeText(t) ?? "").length <= 3 * KB, `Hilfe ${t} > 3 KB`);
  const ueb = await m.rufen("formwerk_hilfe");
  assert.deepEqual((ueb.structuredContent as { themen: string[] }).themen, [...THEMEN]);
  const thema = await m.rufen("formwerk_hilfe", { thema: "bezuege" });
  assert.match((thema.structuredContent as { text: string }).text, /^# Bezüge/);
  // Beispiele in der Hilfe: jedes {"id": …, "antworten": …} läuft auf einem Quader 20 × 20 × 10 („Quader 1“)
  const beispiele = THEMEN.flatMap((t) => [...(hilfeText(t) ?? "").matchAll(/`(\{"id": "[^`]*\})`/g)].map((x) => ({ t, json: x[1]! })));
  assert.ok(beispiele.length >= 4, `nur ${beispiele.length} Beispiele`);
  for (const { t, json } of beispiele) {
    await neueSzene();
    ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] }), "Quader 1");
    const r = await m.rufen("formwerk_befehl", JSON.parse(json) as Record<string, unknown>);
    ok(r, `Hilfe ${t}: ${json}`);
  }
  await m.schliessen();
});

await test("Ressourcen lesbar (Anleitung, Hilfe, Befehle, Befehl, Szene, Objekt); formwerk://szene abonnierbar – meldet einen neuen Stand", async () => {
  await neueSzene();
  const m = await mcp();
  const { resources } = await m.client.listResources();
  for (const u of ["formwerk://anleitung", "formwerk://befehle", "formwerk://szene", ...THEMEN.map((t) => `formwerk://hilfe/${t}`)]) assert.ok(resources.some((r) => r.uri === u), u);
  const { resourceTemplates } = await m.client.listResourceTemplates();
  for (const u of ["formwerk://hilfe/{thema}", "formwerk://befehl/{id}", "formwerk://objekt/{id}"]) assert.ok(resourceTemplates.some((r) => r.uriTemplate === u), u);
  const lies = async (uri: string) => {
    const r = await m.client.readResource({ uri });
    return (r.contents[0] as { text: string }).text;
  };
  assert.equal(await lies("formwerk://anleitung"), ANLEITUNG);
  assert.match(await lies("formwerk://hilfe/kurzschrift"), /^# Kurzschrift/);
  assert.ok(JSON.parse(await lies("formwerk://befehle")).gruppen.koerper.includes("koerper.quader"));
  const quader = JSON.parse(await lies("formwerk://befehl/koerper.quader"));
  assert.equal(quader.befehle[0].id, "koerper.quader");
  ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] }));
  const szene = JSON.parse(await lies("formwerk://szene"));
  assert.equal(szene.objekte[0].name, "Quader 1");
  assert.equal(JSON.parse(await lies(`formwerk://objekt/${encodeURIComponent("Quader 1")}`)).volumen, 1000);
  // Abo: nach einer Änderung kommt resources/updated (höchstens 1/s)
  const meldungen: string[] = [];
  m.client.setNotificationHandler(ResourceUpdatedNotificationSchema, (x) => void meldungen.push(x.params.uri));
  await m.client.subscribeResource({ uri: "formwerk://szene" });
  await schlaf(1200); // erster Takt merkt sich den Stand
  ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@20,0,0", "10 10", "10"] }));
  for (let i = 0; i < 40 && !meldungen.length; i++) await schlaf(100);
  assert.deepEqual(meldungen.slice(0, 1), ["formwerk://szene"]);
  await m.client.unsubscribeResource({ uri: "formwerk://szene" });
  await assert.rejects(m.client.subscribeResource({ uri: "formwerk://anleitung" }));
  await m.schliessen();
});

// ══ Elicitation, Messprotokoll ═══════════════════════════════════════════════════════════════════════════

await test("Elicitation: kann der Client fragen, fragt der MCP den Nutzer vor verwerfen – Nein = nichts, Ja = weiter; ohne Fähigkeit wie bisher", async () => {
  let antwort: "accept" | "decline" = "decline";
  const fragen: string[] = [];
  const m = await mcp({}, { capabilities: { elicitation: {} } });
  m.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    fragen.push(String((req.params as { message: string }).message));
    return antwort === "accept" ? { action: "accept", content: { bestaetigt: true } } : { action: "decline" };
  });
  await neueSzene();
  ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] }));
  const nein = await m.rufen("formwerk_projekt", { aktion: "neu", verwerfen: true });
  assert.match(textVon(nein), /^Fehler verboten: Der Nutzer möchte nichts verwerfen/);
  assert.equal(zustand.peek().szene.objekte.size, 1, "nichts verworfen");
  assert.match(fragen[0]!, /ungespeicherte Änderungen verwerfen/);
  antwort = "accept";
  ok(await m.rufen("formwerk_projekt", { aktion: "neu", verwerfen: true }), "Ja");
  assert.equal(zustand.peek().szene.objekte.size, 0);
  assert.equal(fragen.length, 2);
  await m.schliessen();
  // ohne Elicitation: der Schalter gilt wie bisher (nur auf ausdrücklichen Wunsch – Anleitung)
  const o = await mcp();
  ok(await o.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] }));
  ok(await o.rufen("formwerk_projekt", { aktion: "neu", verwerfen: true }));
  await o.schliessen();
});

await test("Messprotokoll: FORMWERK_MCP_PROTOKOLL schreibt je Aufruf eine JSONL-Zeile (zeit, werkzeug, ms, Bytes, fehler)", async () => {
  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fw-mcp-")), "messung.jsonl");
  const m = await mcp({ start: { umgebung: { FORMWERK_MCP_PROTOKOLL: datei } } });
  ok(await m.rufen("formwerk_szene"));
  await m.rufen("formwerk_objekt_info", { id: "gibt-es-nicht" });
  await m.schliessen();
  const zeilen = fs.readFileSync(datei, "utf8").trim().split("\n").map((z) => JSON.parse(z) as Record<string, unknown>);
  assert.equal(zeilen.length, 2);
  assert.deepEqual(Object.keys(zeilen[0]!).sort(), ["ausgabeBytes", "bildPixel", "eingabeBytes", "fehler", "ms", "werkzeug", "zeit"]);
  assert.deepEqual([zeilen[0]!.werkzeug, zeilen[0]!.fehler, zeilen[1]!.werkzeug, zeilen[1]!.fehler], ["formwerk_szene", null, "formwerk_objekt_info", "nicht_gefunden"]);
  assert.ok((zeilen[0]!.ausgabeBytes as number) > 50 && (zeilen[0]!.ms as number) >= 0);
  fs.rmSync(path.dirname(datei), { recursive: true, force: true });
});

await test("Kurzschrift mit Namen: „@x,y,z|Quader 1|tag“ und Auswahl über Namen", async () => {
  await neueSzene();
  const m = await mcp();
  ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] }));
  const oben = (await m.rufen("formwerk_teile_suchen", { objekt: "Quader 1", art: "flaeche", filter: { extrem: "oben" } })).structuredContent as E.TeileKurz;
  const tag = oben.teile[0]!.tags[0]!;
  const r = await m.rufen("formwerk_befehl", { id: "kurven.rechteck", antworten: [`@5,5,10|Quader 1|${tag}`, "4 4"] });
  ok(r, "Punkt mit Namen");
  const kurve = (r.structuredContent as E.BefehlKurz).neu[0] as E.ObjektKurz;
  assert.deepEqual(kurve.ebene?.ursprung?.[2], 10, "Kurve liegt auf der Oberseite");
  const v = await m.rufen("formwerk_befehl", { id: "transform.verschieben", auswahl: { objekte: ["Quader 1"] }, antworten: ["_ _ 5"] });
  ok(v, "Auswahl über den Namen");
  // die Skizze auf der Oberseite folgt dem Quader (z 10 → 15) und steht mit unter „geändert“
  assert.deepEqual((v.structuredContent as E.BefehlKurz).geaendert.map((o) => (o as E.ObjektKurz).min), [[0, 0, 5], [5, 5, 15]]);
  assert.equal(kopfzeile("befehl.ausfuehren", v.structuredContent), textVon(v).split("\n")[0]);
  await m.schliessen();
});

await test("Clientname: hallo.client = formwerk-mcp/<clientInfo.name>, die Leiste zeigt Claude, Codex oder Terminal", () => {
  assert.deepEqual(["formwerk-mcp/claude-code", "formwerk-mcp/codex-mcp-client", "formwerk-mcp/inspector", "formwerk-cli", "e2e"].map(clientAnzeige), ["Claude", "Codex", "inspector", "Terminal", "e2e"]);
});

// ══ Stapel über den MCP: Aliase, Objekt, Verlauf, Szene seit, Warten, Fortschritt, Projekt, Fähigkeiten ══════

await test("formwerk_stapel: das Beispiel der Hilfe läuft (ein Schritt, Kopfzeile, ≤ 2 KB), $basis gilt danach sitzungsweit", async () => {
  await neueSzene();
  const m = await mcp();
  const stapel = hilfeText("stapel")!;
  const beispiele = [...stapel.matchAll(/```json\n([\s\S]*?)```/g)].map((x) => JSON.parse(x[1]!) as Record<string, unknown>);
  assert.equal(beispiele.length, 1, "ein Stapel-Beispiel in der Hilfe");
  const r = await m.rufen("formwerk_stapel", beispiele[0]!);
  ok(r, "Hilfe-Beispiel");
  const sc = r.structuredContent as E.StapelKurz;
  assert.ok(E.StapelKurz.safeParse(sc).success, "Schema");
  assert.ok(JSON.stringify(sc).length <= 2 * KB, `${JSON.stringify(sc).length} > 2 KB`);
  assert.match(textVon(r).split("\n")[0]!, /^ok · Stapel „Halter“ · 5 Schritte · neu „Halter“ 30 × 20 × 10 mm 5750 mm³ · Stand \d+$/);
  assert.deepEqual(sc.pruefungen, [{ index: 4, ok: true }]);
  const halter = (sc.neu[0] as E.ObjektKurz).id;
  assert.equal(sc.aliase?.$basis, halter);
  // Sitzungsweit: formwerk_objekt nimmt $basis, ein Punkt „@…|$basis|…“ ebenso
  ok(await m.rufen("formwerk_objekt", { ids: ["$basis"], farbe: "#336699" }), "Alias im nächsten Aufruf");
  assert.equal(zustand.peek().szene.objekte.get(halter)?.farbe, "#336699");
  const oben = ((await m.rufen("formwerk_teile_suchen", { objekt: "$basis", art: "flaeche", filter: { extrem: "oben" } })).structuredContent as E.TeileKurz).teile[0]!.tags[0]!;
  ok(await m.rufen("formwerk_befehl", { id: "kurven.rechteck", antworten: [`@0,0,10|$basis|${oben}`, "4 4"] }), "Alias im Punkt");
  const fehlt = await m.rufen("formwerk_objekt", { ids: ["$gibtsnicht"], name: "x" });
  assert.match(textVon(fehlt), /^Fehler nicht_gefunden: Alias „\$gibtsnicht“ gibt es in dieser Sitzung nicht – vergeben: \$basis, \$loch/);
  // stapel_fehler: drei Teile, genau ein „→“, alles zurück
  const vorher = zustand.peek();
  const f = await m.rufen("formwerk_stapel", { schritte: [{ befehl: "koerper.quader", antworten: ["@50,0,0", "10 10", "10"], als: "$w" }, { pruefe: { objekt: "$w", volumen: 999 } }] });
  assert.equal(f.isError, true);
  const zeilen = textVon(f).split("\n");
  assert.match(zeilen[0]!, /^Fehler stapel_fehler: Schritt 2 \(Prüfen\): Prüfung: Volumen ist 1000 mm³, soll 999 .* – alles zurückgesetzt$/);
  assert.equal(zeilen.filter((z) => z.startsWith("→")).length, 1);
  assert.match(zeilen[1]!, /^→ Maße prüfen: schritte\[1\]/);
  const daten = JSON.parse(zeilen[2]!);
  assert.deepEqual([daten.fehler, daten.index, daten.zurueckgesetzt, daten.kuerzel, daten.ist.volumen, daten.soll.volumen], ["stapel_fehler", 1, true, "pruefe", 1000, 999]);
  assert.equal(zustand.peek(), vorher, "zurückgesetzt: Zustand per Identität wie vorher");
  await m.schliessen();
});

await test("formwerk_verlauf liste/marke/zuruecksetzen, auchNutzer fragt den Nutzer; formwerk_szene seit (Delta-Schema); formwerk_projekt zuletzt", async () => {
  await neueSzene();
  const fragen: string[] = [];
  const m = await mcp({}, { capabilities: { elicitation: {} } });
  m.client.setRequestHandler(ElicitRequestSchema, async (req) => (fragen.push(String((req.params as { message: string }).message)), { action: "decline" }));
  const q = await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"] });
  const id = ((q.structuredContent as E.BefehlKurz).neu[0] as E.ObjektKurz).id;
  const marke = (await m.rufen("formwerk_verlauf", { aktion: "marke", name: "vorher" })).structuredContent as { marke: string; stand: number };
  assert.ok(marke.marke && marke.stand);
  const s0 = marke.stand;
  uebernehmen("Nutzer dreht", { ...zustand.peek(), szene: mitObjekt(zustand.peek().szene, { ...zustand.peek().szene.objekte.get(id)!, name: "Vom Nutzer" }) });
  const l = await m.rufen("formwerk_verlauf", { aktion: "liste", max: 2 });
  ok(l);
  const lk = l.structuredContent as { schritte: { name: string; quelle: string }[] };
  assert.ok(E.VerlaufKurz.safeParse(lk).success);
  assert.deepEqual(lk.schritte.map((x) => [x.name, x.quelle]), [["Nutzer dreht", "nutzer"], ["Quader", "fern"]]);
  const d = await m.rufen("formwerk_szene", { seit: s0 });
  ok(d);
  assert.ok(E.SzeneDeltaKurz.safeParse(d.structuredContent).success, "Delta-Schema");
  assert.match(textVon(d).split("\n")[0]!, /^Seit Stand \d+: 0 neu, 1 geändert, 0 entfernt \(Nutzer\) · Stand \d+$/);
  const v = await m.rufen("formwerk_verlauf", { aktion: "zuruecksetzen", marke: marke.marke });
  assert.match(textVon(v), /^Fehler verboten: Nicht zurückgesetzt: Der Nutzer hat übernommen \(Nutzer dreht\)/);
  const nein = await m.rufen("formwerk_verlauf", { aktion: "zuruecksetzen", marke: marke.marke, auchNutzer: true });
  assert.match(textVon(nein), /^Fehler verboten: Der Nutzer möchte seine Schritte behalten/);
  assert.match(fragen[0]!, /über deine eigenen Schritte/);
  assert.equal(zustand.peek().szene.objekte.get(id)?.name, "Vom Nutzer", "nichts zurückgesetzt");
  const z = await m.rufen("formwerk_projekt", { aktion: "zuletzt" });
  ok(z);
  assert.ok(E.ProjektKurz.safeParse(z.structuredContent).success && Array.isArray((z.structuredContent as { projekte: unknown[] }).projekte));
  const falsch = await m.rufen("formwerk_verlauf", { aktion: "liste", marke: "x" });
  assert.match(textVon(falsch), /marke gilt nicht für liste/);
  await m.schliessen();
});

await test("formwerk_warten: aenderung wacht bei einem Schritt des Nutzers auf, frei sofort (frei: true), weiter ohne Live-Pause", async () => {
  await neueSzene();
  const m = await mcp();
  const t0 = Date.now();
  const w = m.rufen("formwerk_warten", { bis: "aenderung", maxS: 10 });
  setTimeout(() => void uebernehmen("Nutzer legt an", { ...zustand.peek(), szene: mitObjekt(zustand.peek().szene, { id: "lw1", name: "L", art: "ebene", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, platzierung: EINS, sichtbar: true, gesperrt: false } as unknown as SzObjekt) }), 50);
  const r = await w;
  ok(r);
  assert.ok(Date.now() - t0 < 5000);
  const wk = r.structuredContent as { ereignisse: { art: string; wer: string; text: string }[] };
  assert.ok(E.WartenKurz.safeParse(wk).success);
  assert.deepEqual(wk.ereignisse.map((e) => [e.art, e.wer, e.text]), [["stand", "nutzer", "Nutzer legt an"]]);
  const frei = await m.rufen("formwerk_warten", { bis: "frei", maxS: 1 });
  ok(frei);
  assert.equal((frei.structuredContent as { frei: boolean }).frei, true);
  const weiter = await m.rufen("formwerk_warten", { bis: "weiter" });
  assert.equal((weiter.structuredContent as { pausiert: boolean }).pausiert, false);
  await m.schliessen();
});

await test("Fortschritt: notifications/progress beim Stapel (progressToken), streng steigend bis 100; ohne Fähigkeit feinheit → version, nichts exportiert; zeitlimitS = Frist in Formwerk", async () => {
  await neueSzene();
  const m = await mcp();
  const fortschritte: number[] = [];
  const r = (await m.client.callTool({ name: "formwerk_stapel", arguments: { schritte: [{ befehl: "koerper.quader", antworten: ["@0,0,0", "5 5", "5"] }, { befehl: "koerper.quader", antworten: ["@10,0,0", "5 5", "5"] }, { befehl: "koerper.quader", antworten: ["@20,0,0", "5 5", "5"] }] } }, undefined, { onprogress: (p) => void fortschritte.push(p.progress), resetTimeoutOnProgress: true, maxTotalTimeout: 960_000 })) as Antwort;
  ok(r);
  assert.ok(fortschritte.length >= 3, JSON.stringify(fortschritte));
  for (let i = 1; i < fortschritte.length; i++) assert.ok(fortschritte[i]! > fortschritte[i - 1]!, `nicht streng steigend: ${fortschritte.join(" ")}`);
  assert.equal(fortschritte.at(-1), 100);
  const pfad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fw-fein-")), "x.stl");
  const f = await m.rufen("formwerk_export", { pfad, feinheit: "fein" });
  assert.match(textVon(f), /^Fehler version: Formwerk 0\.0\.0-test kennt „export\.datei\.feinheit“ noch nicht – nichts geändert/);
  assert.equal(fs.existsSync(pfad), false);
  // zeitlimitS an Export/Import: die Frist in Formwerk (_meta.zeitlimitMs), kein Param der Methode
  gesehen.length = 0;
  await m.rufen("formwerk_export", { pfad, zeitlimitS: 600 });
  const ex = gesehen.find((g) => g.methode === "export.datei");
  assert.deepEqual([ex?.zeitlimitMs, "zeitlimitS" in (ex?.params ?? {})], [600_000, false]);
  await m.rufen("formwerk_import", { pfad: path.join(path.dirname(pfad), "fehlt.stl"), zeitlimitS: 900 });
  assert.equal(gesehen.find((g) => g.methode === "datei.importieren")?.zeitlimitMs, 900_000);
  fs.rmSync(path.dirname(pfad), { recursive: true, force: true });
  await m.schliessen();
});

// ══ Messen, Abfragen, Objekt-Info mehrerer, Log ═══════════════════════════════════════════════════════════

await test("formwerk_messen: Ø und Wand an einer Platte mit Bohrung (≤ 800 Zeichen, Kopfzeile), Abstand zweier Körper; Schema gegen MessenKurz", async () => {
  await neueSzene();
  const m = await mcp();
  ok(await m.rufen("formwerk_stapel", { schritte: [{ befehl: "koerper.quader", antworten: ["@-40,-30,0", "80 60", "10"], als: "$platte" }, { befehl: "koerper.zylinder", antworten: ["@0,0,0", "10", "12"], als: "$z" }, { befehl: "koerper.abziehen", auswahl: { objekte: ["$platte", "$z"] } }] }));
  const d = await m.rufen("formwerk_messen", { a: { objekt: "$platte", art: "flaeche", filter: { loch: true }, anzahl: 1 } });
  ok(d, "Ø");
  assert.ok(E.MessenKurz.safeParse(d.structuredContent).success, "Schema");
  assert.equal((d.structuredContent as { a: { durchmesser: number } }).a.durchmesser, 20);
  // Mantel der Bohrung: 2π · 10 · 10 = 628,3 mm²
  assert.match(textVon(d).split("\n")[0]!, /^Ø 20 mm · 628,3 mm² · Stand \d+$/);
  assert.ok(JSON.stringify(d.structuredContent).length <= 800, `messen ${JSON.stringify(d.structuredContent).length} > 800`);
  const w = await m.rufen("formwerk_messen", { a: { objekt: "$platte", punkt: [10, 0, 5] }, art: "wand" });
  ok(w, "Wand");
  assert.match(textVon(w).split("\n")[0]!, /^Wand 30 mm \(exakt\)/);
  await neueSzene();
  ok(await m.rufen("formwerk_stapel", { schritte: [{ befehl: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"], als: "$a" }, { befehl: "koerper.quader", antworten: ["@14,0,0", "10 10", "10"], als: "$b" }] }));
  const ab = await m.rufen("formwerk_messen", { a: { objekt: "$a" }, b: { objekt: "$b" } });
  ok(ab, "Abstand");
  assert.ok(E.MessenKurz.safeParse(ab.structuredContent).success);
  assert.match(textVon(ab).split("\n")[0]!, /^Abstand 4 mm · keine Kollision/);
  // falsche Art des Filters: params mit genau einem nächsten Schritt
  const f = await m.rufen("formwerk_messen", { a: { objekt: "$a", art: "kante", filter: { rolle: "oben" } } });
  assert.match(textVon(f), /^Fehler params: /);
  assert.equal(textVon(f).split("\n").filter((z) => z.startsWith("→")).length, 1);
  await m.schliessen();
});

await test("formwerk_kollisionen (1.1): Kollision und zu nah, schwerste zuerst, Kopfzeile, Schema gegen KollisionenKurz, Params-Fehler", async () => {
  await neueSzene();
  const m = await mcp();
  // a, b 2 mm ineinander (Volumen 2·10·10 = 200), c 0,3 neben b
  ok(await m.rufen("formwerk_stapel", { schritte: [{ befehl: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"], als: "$a" }, { befehl: "koerper.quader", antworten: ["@8,0,0", "10 10", "10"], als: "$b" }, { befehl: "koerper.quader", antworten: ["@18.3,0,0", "10 10", "10"], als: "$c" }] }));
  const d = await m.rufen("formwerk_kollisionen", { mindestabstand: 0.5 });
  ok(d, "Kollisionen");
  assert.ok(E.KollisionenKurz.safeParse(d.structuredContent).success, "Schema");
  const sc = d.structuredContent as { kollisionen: number; nah: number; befunde: { art: string; volumen?: number; abstand: number; exakt?: true }[] };
  assert.deepEqual([sc.kollisionen, sc.nah], [1, 1]);
  assert.deepEqual(sc.befunde.map((b) => b.art), ["kollision", "nah"]);
  assert.equal(sc.befunde[0]!.volumen, 200);
  assert.equal(sc.befunde[1]!.abstand, 0.3);
  assert.match(textVon(d).split("\n")[0]!, /^1 Kollision, 1 zu nah · 3 Teile, 2 nahe Paare · zuerst „Quader \d“ – „Quader \d“: 200 mm³ · Stand \d+$/);
  assert.ok(JSON.stringify(d.structuredContent).length <= 2 * KB, `kollisionen ${JSON.stringify(d.structuredContent).length} > 2 KB`);
  const f = await m.rufen("formwerk_kollisionen", { b: "rest" });
  assert.match(textVon(f), /^Fehler params: [\s\S]*→ b: b gilt nur mit a/);
  await m.schliessen();
});

await test("formwerk_stapel {ausgabe: \"ids\"}: Kurzform mit Ids, passt zum outputSchema", async () => {
  await neueSzene();
  const m = await mcp();
  const r = await m.rufen("formwerk_stapel", { ausgabe: "ids", schritte: [{ befehl: "koerper.quader", antworten: ["@0,0,0", "5 5", "5"], als: "$k" }, { befehl: "koerper.quader", antworten: ["@10,0,0", "5 5", "5"] }] });
  ok(r);
  const sc = r.structuredContent as E.StapelKurz;
  assert.ok(E.StapelKurz.safeParse(sc).success, JSON.stringify(sc));
  assert.equal(sc.neu.length, 2);
  assert.ok(sc.neu.every((x) => typeof x === "string"), "nur Ids");
  assert.equal(sc.befehl, "stapel");
  assert.equal("zusammengefasst" in sc, false, "ein Schritt: kein Vermerk");
  await m.schliessen();
});

await test("Abfragen nach Topologie über den MCP; ohne Fähigkeit teile.suchen.topologie → version vor jeder Änderung (auch in der Auswahl eines Befehls)", async () => {
  await neueSzene();
  const m = await mcp();
  ok(await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] }));
  const t = await m.rufen("formwerk_teile_suchen", { objekt: "Quader 1", art: "kante", filter: { kante: "konvex", nicht: { z: 0 } }, detail: "tags" });
  ok(t);
  assert.equal((t.structuredContent as E.TeileKurz).anzahl, 8);
  await m.schliessen();
  const ohne = await mcp({ verbinden: async () => direkt({ ...HALLO, faehigkeiten: FAEHIGKEITEN.filter((x) => x !== "teile.suchen.topologie") }) });
  gesehen.length = 0;
  const v = await ohne.rufen("formwerk_teile_suchen", { objekt: "Quader 1", art: "kante", filter: { kante: "konvex" } });
  assert.match(textVon(v), /^Fehler version: .*„teile\.suchen\.topologie“/);
  const vb = await ohne.rufen("formwerk_befehl", { id: "bearbeiten.fase", auswahl: { teile: [{ objekt: "Quader 1", art: "kante", filter: { kante: "konvex" } }] }, antworten: ["1"] });
  assert.match(textVon(vb), /^Fehler version: /);
  assert.equal(gesehen.filter((g) => g.methode !== "status").length, 0, "nichts an die App geschickt");
  // die alten Filter gehen weiter
  ok(await ohne.rufen("formwerk_teile_suchen", { objekt: "Quader 1", art: "kante", filter: { z: 10 } }));
  await ohne.schliessen();
});

await test("Skizzen über den MCP: Skizzenelemente suchen, objekt_info mit Status (Zeile 1), ohne Fähigkeit teile.suchen.elemente → version", async () => {
  await neueSzene();
  const m = await mcp();
  ok(await m.rufen("formwerk_befehl", { id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] }));
  const t = await m.rufen("formwerk_teile_suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "linie" } });
  ok(t);
  assert.match(textVon(t).split("\n")[0]!, /^4 Skizzenelemente an /);
  assert.ok(E.TeileKurz.safeParse(t.structuredContent).success, "Schema");
  const i = await m.rufen("formwerk_objekt_info", { id: "Skizze 1" });
  ok(i);
  assert.ok(E.ObjektInfoKurz.safeParse(i.structuredContent).success, "Schema");
  assert.match(textVon(i).split("\n")[0]!, /4 Elemente, 4 Freiheitsgrade/);
  const b = await m.rufen("formwerk_befehl", { id: "messen.mass", auswahl: { teile: [{ objekt: "Skizze 1", art: "element", tag: 5 }] }, antworten: ["50"] });
  ok(b);
  assert.ok(textVon(b).length <= 2 * KB, "Antwort kurz");
  await m.schliessen();
  const ohne = await mcp({ verbinden: async () => direkt({ ...HALLO, faehigkeiten: FAEHIGKEITEN.filter((x) => x !== "teile.suchen.elemente") }) });
  gesehen.length = 0;
  assert.match(textVon(await ohne.rufen("formwerk_teile_suchen", { objekt: "Skizze 1", art: "element" })), /^Fehler version: .*„teile\.suchen\.elemente“/);
  assert.match(textVon(await ohne.rufen("formwerk_befehl", { id: "bearbeiten.loeschen", auswahl: { teile: [{ objekt: "Skizze 1", art: "element", tag: 5 }] } })), /^Fehler version: /);
  assert.equal(gesehen.filter((g) => g.methode !== "status").length, 0, "nichts an die App geschickt");
  await ohne.schliessen();
  // Skizzenmaße/Bedingungen suchen und parameter für messen.mass – ohne Fähigkeit teile.suchen.regeln → version
  const ohneRegeln = await mcp({ verbinden: async () => direkt({ ...HALLO, faehigkeiten: FAEHIGKEITEN.filter((x) => x !== "teile.suchen.regeln") }) });
  gesehen.length = 0;
  assert.match(textVon(await ohneRegeln.rufen("formwerk_teile_suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "mass" } })), /^Fehler version: .*„teile\.suchen\.regeln“/);
  assert.match(textVon(await ohneRegeln.rufen("formwerk_befehl", { id: "messen.mass", parameter: { teile: { objekt: "Skizze 1", art: "element", tag: 5 }, wert: 50 } })), /^Fehler version: /);
  assert.match(textVon(await ohneRegeln.rufen("formwerk_befehl", { id: "messen.abstand", auswahl: { teile: [{ objekt: "Skizze 1", art: "element", tag: 5 }] } })), /^Fehler version: /);
  assert.equal(gesehen.filter((g) => g.methode !== "status").length, 0, "nichts an die App geschickt");
  await ohneRegeln.schliessen();
  const m2 = await mcp();
  const mt = await m2.rufen("formwerk_teile_suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "mass" } });
  ok(mt);
  assert.ok(E.TeileKurz.safeParse(mt.structuredContent).success, "Schema mit Maßen");
  assert.equal((mt.structuredContent as { treffer: { art: string; wert: number }[] }).treffer[0]!.wert, 50);
  await m2.schliessen();
});

await test("formwerk_objekt_info mit ids (Liste, ein Stand) und Rollen/Knick; formwerk_meldungen quelle log (protokoll.lesen, ≤ 2 KB, filter)", async () => {
  await neueSzene();
  const m = await mcp();
  ok(await m.rufen("formwerk_stapel", { schritte: [{ befehl: "koerper.quader", antworten: ["@0,0,0", "10 10", "10"], als: "$a" }, { befehl: "koerper.quader", antworten: ["@20,0,0", "10 10", "10"], als: "$b" }] }));
  const l = await m.rufen("formwerk_objekt_info", { ids: ["$a", "$b"], kanten: { max: 3 } });
  ok(l);
  assert.ok(E.ObjektInfoListe.safeParse(l.structuredContent).success, "Liste");
  const liste = l.structuredContent as { objekte: { kanten: { knick: number; flaechen: number[] }[] }[] };
  assert.equal(liste.objekte.length, 2);
  assert.equal(liste.objekte[0]!.kanten[0]!.knick, 90);
  assert.match(textVon(l).split("\n")[0]!, /^2 Objekte: /);
  const eins = await m.rufen("formwerk_objekt_info", { id: "$a" });
  assert.ok(E.ObjektInfoKurz.safeParse(eins.structuredContent).success);
  const log = await m.rufen("formwerk_meldungen", { quelle: "log", zeilen: 200 });
  ok(log);
  const lk = log.structuredContent as { zeilen: string[]; datei: string; mehr?: true };
  assert.ok(E.MeldungenKurz.safeParse(lk).success);
  assert.ok(JSON.stringify(lk).length <= 2 * KB, `log ${JSON.stringify(lk).length} > 2 KB`);
  assert.equal(lk.mehr, true, "gekürzt auf 2 KB");
  assert.match(lk.zeilen.at(-1)!, /Zeile 59/, "die neuesten bleiben");
  const fehler = await m.rufen("formwerk_meldungen", { quelle: "log", filter: "fehler" });
  assert.ok((fehler.structuredContent as { zeilen: string[] }).zeilen.every((z) => z.includes("[error]")));
  const falsch = await m.rufen("formwerk_meldungen", { quelle: "log", seit: 3 });
  assert.match(textVon(falsch), /^Fehler params: /);
  await m.schliessen();
});

// ══ Rezepte über den MCP: formwerk_rezept ═════════════════════════════════════════════════════════════════

await test("formwerk_rezept: das Beispiel der Hilfe läuft (Kopfzeile, ≤ 2 KB), setzen/lesen/ändern, Aliase des Rezepts bleiben draußen, ablegen ohne Regal und Schemafehler", async () => {
  await neueSzene();
  const m = await mcp();
  const text = hilfeText("rezepte")!;
  assert.ok(text.length <= 3 * KB);
  const beispiele = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((x) => JSON.parse(x[1]!) as Record<string, unknown>);
  assert.equal(beispiele.length, 1, "ein Rezept-Beispiel in der Hilfe");
  const r = await m.rufen("formwerk_rezept", beispiele[0]!);
  ok(r, "Hilfe-Beispiel");
  const sc = r.structuredContent as E.RezeptKurz;
  assert.ok(E.RezeptKurz.safeParse(sc).success, "Schema");
  assert.ok(JSON.stringify(sc).length <= 2 * KB, `${JSON.stringify(sc).length} > 2 KB`);
  const kopf = textVon(r).split("\n")[0]!;
  assert.match(kopf, /^ok · Rezept „Dose“ angelegt · „Dose“ \d+ × 20 × 10 mm .* mm³ · Stand \d+$/);
  assert.ok(kopf.length <= 160, kopf);
  assert.equal(sc.aliase, undefined, "Rezept-Aliase gehören nicht in die Sitzung");
  // der Alias $aussen gilt nicht außerhalb des Rezepts
  const fremd = await m.rufen("formwerk_objekt", { ids: ["$aussen"], name: "x" });
  assert.match(textVon(fremd), /^Fehler nicht_gefunden: Alias „\$aussen“ gibt es in dieser Sitzung nicht/);
  const s = await m.rufen("formwerk_rezept", { aktion: "setzen", id: "Dose", parameter: { breite: 50 } });
  ok(s, "setzen");
  assert.match(textVon(s).split("\n")[0]!, /^ok · Rezept „Dose“: breite 30 → 50 · „Dose“ 50 × 20 × 10 mm .* mm³ · Stand \d+$/);
  const l = await m.rufen("formwerk_rezept", { aktion: "lesen" });
  assert.match(textVon(l).split("\n")[0]!, /^1 Rezept\(e\): „Dose“ · Stand \d+$/);
  const e = await m.rufen("formwerk_rezept", { aktion: "lesen", id: "Dose", detail: "voll" });
  assert.equal(((e.structuredContent as any).rezept.schritte as unknown[]).length, 4);
  // Eingabeprüfung: je Aktion das Schema der Methode
  const schlecht = await m.rufen("formwerk_rezept", { aktion: "anlegen", name: "X" });
  assert.match(textVon(schlecht), /schritte/);
  const schlecht2 = await m.rufen("formwerk_rezept", { aktion: "setzen", id: "Dose" });
  assert.match(textVon(schlecht2), /parameter|mindestens/);
  // Regal gibt es hier nicht (kein Preload): klare Antwort
  const regal = await m.rufen("formwerk_rezept", { aktion: "regal" });
  assert.ok(regal.isError || /Regal/.test(textVon(regal)), textVon(regal));
  // Fähigkeit: die App meldet rezept.anlegen.ausdruck und befehl.ausfuehren.rezept
  assert.ok(FAEHIGKEITEN.includes("rezept.anlegen.ausdruck") && FAEHIGKEITEN.includes("befehl.ausfuehren.rezept"));
  assert.ok(Object.hasOwn(METHODEN, "rezept.anlegen"));
});

await test("Kurzschema: Varianten eines Befehls (anyOf) behalten alle erlaubten Werte und gemeinsame Pflichtfelder", async () => {
  const { felder } = await import("../src/fern/schema-kurz.ts");
  const schema = { anyOf: [
    { type: "object", properties: { art: { const: "linear" }, anzahl: { type: "integer" }, abstand: { type: "number" } }, required: ["art", "anzahl", "abstand"] },
    { type: "object", properties: { art: { const: "kreis" }, anzahl: { type: "integer" }, winkel: { type: "number" } }, required: ["art", "anzahl"] },
  ] };
  const f = Object.fromEntries(felder(schema).map((z) => [z.name, z]));
  assert.ok(f.art.typ.includes("linear") && f.art.typ.includes("kreis"), `art: ${f.art.typ}`);
  assert.deepEqual([f.art.pflicht, f.anzahl.pflicht, f.abstand.pflicht, f.winkel.pflicht], [true, true, false, false]);
});

// ══ Voll-CAD 1.4 über den MCP: Parameter, Werkstoff, Baugruppe, Normteil, Gelenk, 2D-PDF & BOM ═══════════

await test("Voll-CAD MCP: formwerk_parameter, Werkstoff/Masse, formwerk_baugruppe, Ressourcen, PDF/CSV/MD-Export & Hilfe vollcad", async () => {
  await neueSzene();
  const m = await mcp();
  const fsMod = await import("node:fs");
  const osMod = await import("node:os");
  const pathMod = await import("node:path");
  const tmpDir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), "fw-mcp-vollcad-"));
  try {
    // 1. Hilfe vollcad
    const h = await m.rufen("formwerk_hilfe", { thema: "vollcad" });
    ok(h, "hilfe vollcad");
    assert.match(textVon(h), /formwerk_parameter/);
    assert.match(textVon(h), /formwerk_baugruppe/);

    // 2. Projekt-Parameter (setzen, lesen, Ressource, entfernen)
    const ps = await m.rufen("formwerk_parameter", { aktion: "setzen", werte: { breite: 60, wand: "breite/15" } });
    ok(ps, "parameter setzen");
    assert.ok(E.ParameterKurz.safeParse(ps.structuredContent).success, "ParameterKurz");
    const pl = await m.rufen("formwerk_parameter", { aktion: "lesen" });
    ok(pl, "parameter lesen");
    const vars = (pl.structuredContent as { variablen: { name: string; wert?: number }[] }).variablen;
    assert.equal(vars.find((v) => v.name === "wand")?.wert, 4);
    const resParam = await m.client.readResource({ uri: "formwerk://parameter" });
    assert.match((resParam.contents[0] as { text: string }).text, /"wand"/);

    // 3. Zwei Quader + Werkstoff + Objekt-Info (werkstoff & masseG)
    const q1 = await quaderEinfuegen("Basis", [0, 0, 0], [40, 20, 10]);
    const q2 = await quaderEinfuegen("Arm", [40, 0, 0], [30, 10, 10]);
    const ws = await m.rufen("formwerk_objekt", { ids: [q1.id], werkstoff: "alu" });
    ok(ws, "werkstoff setzen");
    const info1 = await m.rufen("formwerk_objekt_info", { id: q1.id });
    ok(info1, "objekt_info werkstoff");
    assert.ok(E.ObjektInfoKurz.safeParse(info1.structuredContent).success, "ObjektInfoKurz");
    const scInfo = info1.structuredContent as { werkstoff?: { id: string; dichte: number }; masseG?: number };
    assert.equal(scInfo.werkstoff?.id, "alu");
    assert.ok((scInfo.masseG ?? 0) > 20 && (scInfo.masseG ?? 0) < 25, `Alu 8 cm³ ≈ 21,6 g, war ${scInfo.masseG}`);

    // 4. Baugruppe: Komponente, Instanz, Normteil, Gelenk, Bewegen, Lesen, Ressource, Gelenk lösen, Auflösen
    const komp = await m.rufen("formwerk_baugruppe", { aktion: "komponente", ids: [q1.id], name: "BasisKomp" });
    ok(komp, "baugruppe komponente");
    const inst = await m.rufen("formwerk_baugruppe", { aktion: "instanz", komponente: "BasisKomp", versatz: [0, 40, 0] });
    ok(inst, "baugruppe instanz");
    const norm = await m.rufen("formwerk_baugruppe", { aktion: "normteil", art: "schraube_zylinder", groesse: "M4", laenge: 12, mitGewinde: false, position: [10, 10, 10] });
    ok(norm, "baugruppe normteil");
    const gel = await m.rufen("formwerk_baugruppe", { aktion: "gelenk", art: "dreh", a: q1.id, b: q2.id, achseA: [0, 0, 1], wert: 0, name: "Scharnier" });
    ok(gel, "baugruppe gelenk");
    const bew = await m.rufen("formwerk_baugruppe", { aktion: "bewegen", gelenk: "Scharnier", wert: 45 });
    ok(bew, "baugruppe bewegen");

    const bg = await m.rufen("formwerk_baugruppe", { aktion: "lesen" });
    ok(bg, "baugruppe lesen");
    assert.ok(E.BaugruppeKurz.safeParse(bg.structuredContent).success, "BaugruppeKurz");
    const scBg = bg.structuredContent as { komponenten: { name: string; instanzen: number }[]; gelenke: { name: string; wert: number }[]; stueckliste?: { teileGesamt: number } };
    assert.ok(scBg.komponenten.some((k0) => k0.name === "BasisKomp" && k0.instanzen === 1));
    assert.ok(scBg.gelenke.some((g0) => g0.name === "Scharnier" && g0.wert === 45));
    assert.ok((scBg.stueckliste?.teileGesamt ?? 0) >= 3);

    const resBg = await m.client.readResource({ uri: "formwerk://baugruppe" });
    assert.match((resBg.contents[0] as { text: string }).text, /BasisKomp/);

    // Szene enthält variablen, komponenten, gelenke
    const sz = await m.rufen("formwerk_szene");
    ok(sz, "szene vollcad");
    const scSz = sz.structuredContent as E.SzeneKurz;
    assert.ok(E.SzeneKurz.safeParse(scSz).success, "SzeneKurz");
    assert.ok((scSz.variablen?.length ?? 0) === 2);
    assert.ok((scSz.komponenten?.length ?? 0) >= 1);
    assert.ok((scSz.gelenke?.length ?? 0) === 1);

    // 5. Export: 2D-PDF (mit Schnitt A–A), CSV- und MD-Stückliste
    const pdfPfad = pathMod.join(tmpDir, "zeichnung.pdf");
    const exPdf = await m.rufen("formwerk_export", { pfad: pdfPfad, ids: [q1.id], zeichnung: { blatt: "a4", ansicht: "alle4", schnitt: "x", titel: "Basis" } });
    ok(exPdf, "export pdf");
    const pdfBytes = fsMod.readFileSync(pdfPfad);
    assert.equal(pdfBytes.subarray(0, 8).toString("ascii"), "%PDF-1.4");

    const csvPfad = pathMod.join(tmpDir, "bom.csv");
    const exCsv = await m.rufen("formwerk_export", { pfad: csvPfad });
    ok(exCsv, "export csv (aktuelle Auswahl)");
    const csvText = fsMod.readFileSync(csvPfad, "utf8");
    assert.match(csvText, /Arm/);
    assert.doesNotMatch(csvText, /Basis/);

    const jsonBefehl = await m.rufen("formwerk_befehl", {
      id: "messen.stueckliste", parameter: { format: "json", umfang: "sichtbar" },
    });
    ok(jsonBefehl, "Stückliste mit JSON-Parameter");

    const mdPfad = pathMod.join(tmpDir, "bom.md");
    const exMd = await m.rufen("formwerk_export", { pfad: mdPfad, umfang: "sichtbar" });
    ok(exMd, "export md (alle sichtbaren)");
    assert.match(fsMod.readFileSync(mdPfad, "utf8"), /\|.*Basis.*\|/);

    // Aufräumen: Gelenk löschen, Parameter entfernen
    ok(await m.rufen("formwerk_baugruppe", { aktion: "gelenk_loeschen", gelenk: "Scharnier" }), "gelenk_loeschen");
    ok(await m.rufen("formwerk_parameter", { aktion: "entfernen", name: "wand" }), "parameter entfernen");

    // 6. 10/10-Checks: formwerk_status {methoden: true} ungekürzt & Quader via parameter ohne ungewollten Flächenfang
    const stFull = await m.rufen("formwerk_status", { methoden: true });
    ok(stFull, "status methoden");
    const methodenListe = (stFull.structuredContent as { methoden?: string[] }).methoden ?? [];
    assert.ok(methodenListe.includes("parameter.setzen") && methodenListe.includes("baugruppe.lesen"), "status methoden ungekürzt");

    // Zylinder entlang Y (Fläche bei Y=-7), dann Quader via parameter {ecke} genau auf Y=-7 → muss in Welt-XY bleiben!
    const zyl = await m.rufen("formwerk_befehl", { id: "koerper.zylinder", parameter: { mitte: [0, -7, 30], radius: 10, hoehe: 14, achse: [0, 1, 0] } });
    ok(zyl, "zylinder fuer flaechenfang-test");
    const qWelt = await m.rufen("formwerk_befehl", { id: "koerper.quader", parameter: { ecke: [0, -7, 25], groesse: [40, 14, 10] } });
    ok(qWelt, "quader ohne flaechenfang");
    const qObj = (qWelt.structuredContent as { neu: E.ObjektKurz[] }).neu[0]!;
    assert.deepEqual(qObj.min, [0, -7, 25], "Quader bleibt exakt auf Welt-Ebene ohne Flächenfang");
    assert.deepEqual(qObj.max, [40, 7, 35], "Quader-Ausdehnung exakt in +X/+Y/+Z");
  } finally {
    fsMod.rmSync(tmpDir, { recursive: true, force: true });
    await m.schliessen();
  }
});

console.log(`\nAlle ${n} Ausgabe-Tests (MCP-Werkzeuge, Stapel und Verlauf, Lesen und Messen) bestanden (Kern: ${kernArt}).`);
process.exit(0);
