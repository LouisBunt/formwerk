// Prüfbilder über den Socket (F12 D4) gegen das echte Electron: Ortho mit mm/px (Kantenlänge im Bild = Maß / mm/px),
// Hervorhebung in der Agentenfarbe ohne die Auswahl anzufassen, Schnitt mit gefüllter Schnittfläche, Kacheln mit
// eigener Kamera, Isolieren, Lineal/Gitter/Maße, das Gelenk eines Scharniers nur fürs Bild, dazu ansicht.anzeige
// (Hervorhebung in Louis' Ansicht, Ortho/Raster als Einstellung) und protokoll.lesen. Spricht rohes NDJSON wie
// fern.spec.ts. Mit privatem Build:
//   npx vite build --outDir dist-x && FORMWERK_DIST=dist-x npx playwright test -c e2e/playwright.config.ts e2e/fern-bild.spec.ts
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Ergebnis, FERN_PROTOKOLL, type Methode } from "../src/fern/protokoll.ts";

const cwd = new URL("..", import.meta.url).pathname;
// wie AGENT_FARBE und SCHNITT_FARBE in src/app/ansicht/pruefbild.ts (dort mit three.js – hier nur die Zahlen)
const AGENT_FARBE = 0x8b5cf6;
const SCHNITT_FARBE = 0xe8a33d;
const ARGS = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];

class Draht {
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: { result?: unknown; error?: { data: { code: string } & Record<string, unknown>; message: string } }) => void>();
  private s: Socket;
  constructor(s: Socket) {
    this.s = s;
    s.setEncoding("utf8");
    s.on("data", (t: string) => {
      this.rest += t;
      for (let i = this.rest.indexOf("\n"); i >= 0; i = this.rest.indexOf("\n")) {
        const zeile = this.rest.slice(0, i);
        this.rest = this.rest.slice(i + 1);
        if (!zeile.trim()) continue;
        const n = JSON.parse(zeile) as { id?: unknown };
        if (typeof n.id === "number") {
          this.wartend.get(n.id)?.(n as never);
          this.wartend.delete(n.id);
        }
      }
    });
  }
  static verbinden(pfad: string): Promise<Draht> {
    return new Promise((ok, nein) => {
      const s = createConnection(pfad);
      s.once("connect", () => ok(new Draht(s)));
      s.once("error", nein);
    });
  }
  roh(method: string, params: unknown = {}) {
    const id = ++this.nr;
    return new Promise<{ result?: unknown; error?: { data: { code: string } & Record<string, unknown>; message: string } }>((ok) => {
      this.wartend.set(id, ok);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  async rufen<M extends Methode>(m: M, params: Record<string, unknown> = {}): Promise<Ergebnis<M>> {
    const r = await this.roh(m, params);
    if (r.error) throw new Error(`${m}: ${r.error.data?.code} – ${r.error.message}`);
    return r.result as Ergebnis<M>;
  }
  async fehler(m: string, params: Record<string, unknown> = {}) {
    const r = await this.roh(m, params);
    if (!r.error) throw new Error(`${m}: Fehler erwartet`);
    return r.error;
  }
  schliessen() {
    this.s.end();
  }
}

// PNG im Renderer lesen: Bildpunkte als Funktion (x, y) → [r, g, b] und Zählhilfen
async function pixel(seite: Page, b64: string): Promise<{ breite: number; hoehe: number; daten: number[] }> {
  return seite.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bild = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const c = new OffscreenCanvas(bild.width, bild.height);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bild, 0, 0);
    return { breite: bild.width, hoehe: bild.height, daten: [...ctx.getImageData(0, 0, bild.width, bild.height).data] };
  }, b64);
}
const farbeZaehlen = (p: { daten: number[] }, farbe: number, tol = 3) => {
  const [r, g, b] = [(farbe >> 16) & 255, (farbe >> 8) & 255, farbe & 255];
  let n = 0;
  for (let i = 0; i < p.daten.length; i += 4) if (Math.abs(p.daten[i]! - r) <= tol && Math.abs(p.daten[i + 1]! - g) <= tol && Math.abs(p.daten[i + 2]! - b) <= tol) n++;
  return n;
};
// Spalten bzw. Zeilen, in denen ein heller Bildpunkt liegt (der Körper vor dem dunklen Hintergrund)
function hellerBereich(p: { breite: number; hoehe: number; daten: number[] }, achse: "x" | "y"): number {
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < p.hoehe; y++)
    for (let x = 0; x < p.breite; x++) {
      const i = (y * p.breite + x) * 4;
      if (p.daten[i]! + p.daten[i + 1]! + p.daten[i + 2]! > 150) {
        const v = achse === "x" ? x : y;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
  return max - min + 1;
}

test.describe("Prüfbilder über den Socket (F12 D4)", () => {
  test.describe.configure({ mode: "serial" });
  let app: ElectronApplication;
  let seite: Page;
  let d: Draht;
  let ordner = "";
  let quader = "";

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-bild-"));
    const socket = join(ordner, "fern.sock");
    const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_NUTZERDATEN: ordner, FORMWERK_FERN_SOCKET: socket, FORMWERK_TEST: "1" };
    for (const k of ["VITE_DEV_SERVER_URL", "FORMWERK_UI", "FORMWERK_FERN", "FORMWERK_UNSICHTBAR", "ELECTRON_RUN_AS_NODE"]) delete env[k];
    app = await electron.launch({ args: ARGS, cwd, env });
    seite = await app.firstWindow();
    await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
    await expect.poll(() => existsSync(socket), { timeout: 20_000 }).toBe(true);
    d = await Draht.verbinden(socket);
    await expect.poll(async () => (await d.rufen("hallo", { client: "formwerk-mcp/claude-e2e", protokoll: FERN_PROTOKOLL, cwd: ordner })).bereit, { timeout: 45_000 }).toBe(true);
    // Quader 40 × 20 × 10 an der Ecke 0,0,0
    const r = await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "40 20", "10"] });
    quader = r.neu[0]!;
  });
  test.afterAll(async () => {
    d?.schliessen();
    await app?.close();
    rmSync(ordner, { recursive: true, force: true });
  });

  test("Ortho vorne: 640×480, mm/px im Ergebnis, die Kante 40 mm ist 40/mmProPixel Pixel lang (± 2 Rasterpixel); die Kamera bleibt", async () => {
    test.setTimeout(60_000);
    const kameraVorher = await d.rufen("ansicht.kamera");
    const b = await d.rufen("ansicht.bild", { ansicht: "vorne", bett: false });
    expect([b.breite, b.hoehe]).toEqual([640, 480]);
    expect(b.kacheln).toHaveLength(1);
    const k = b.kacheln![0]!;
    expect(k).toMatchObject({ ansicht: "vorne", projektion: "ortho" });
    // Analytisch: 40 mm Breite + 8 % Einpassrand auf 640 px; vorne schaut exakt entlang −Y → +Y.
    expect(k.mmProPixel).toBeCloseTo(40 * 1.08 / 640, 6);
    expect(k.kamera.ziel).toEqual([20, 10, 5]);
    expect(k.kamera.position[0]).toBe(20);
    expect(k.kamera.position[2]).toBe(5);
    expect(k.kamera.position[1]).toBeLessThan(0);
    expect(typeof b.stand).toBe("number");
    const p = await pixel(seite, b.png!);
    const breite = hellerBereich(p, "x");
    // Die Schwelle zählt auch teilweise bedeckte Randpixel: Soll 592,5926 px, helles Intervall 594 px.
    // Rasterung/Kantenglättung kann an beiden Rändern je einen Pixel beisteuern. Das ist kein Kameraversatz;
    // Maßstab und Blickachse sind oben unabhängig von der PNG-Messung geprüft (mm/px hier exakt darstellbar).
    expect(Math.abs(breite - 40 / k.mmProPixel)).toBeLessThanOrEqual(2);
    expect(Math.abs(hellerBereich(p, "y") - 10 / k.mmProPixel)).toBeLessThanOrEqual(2);
    expect(await d.rufen("ansicht.kamera")).toEqual(kameraVorher);
    // aktuell bleibt perspektivisch (wie Louis' Ansicht)
    expect((await d.rufen("ansicht.bild", { breite: 64, hoehe: 48 })).kacheln![0]!.projektion).toBe("perspektive");
  });

  test("Hervorheben: Bildpunkte in der Agentenfarbe, die Auswahl bleibt; ohne Hervorhebung keine", async () => {
    test.setTimeout(60_000);
    await d.rufen("auswahl.setzen", { objekte: [quader] });
    const vorher = await d.rufen("szene.lesen");
    const ohne = await pixel(seite, (await d.rufen("ansicht.bild", { ansicht: "oben", bett: false })).png!);
    expect(farbeZaehlen(ohne, AGENT_FARBE)).toBe(0);
    const mit = await pixel(seite, (await d.rufen("ansicht.bild", { ansicht: "oben", bett: false, hervorheben: [{ objekt: quader, art: "flaeche", filter: { extrem: "oben" } }] })).png!);
    expect(farbeZaehlen(mit, AGENT_FARBE)).toBeGreaterThan(1000);
    const kanten = await pixel(seite, (await d.rufen("ansicht.bild", { ansicht: "iso", bett: false, hervorheben: [{ objekt: quader, art: "kante", filter: { kante: "konvex", z: 10 } }] })).png!);
    expect(farbeZaehlen(kanten, AGENT_FARBE)).toBeGreaterThan(50);
    const nachher = await d.rufen("szene.lesen");
    expect(nachher.auswahl).toEqual(vorher.auswahl);
    expect(nachher.stand).toBe(vorher.stand);
    await d.rufen("auswahl.setzen", { modus: "leeren" });
  });

  test("Schnitt z = 5: von oben Schnittfarbe (gefüllt); ohne Schnitt keine; die Szene bleibt", async () => {
    test.setTimeout(60_000);
    const stand = (await d.rufen("szene.lesen")).stand;
    const ohne = await pixel(seite, (await d.rufen("ansicht.bild", { ansicht: "oben", bett: false })).png!);
    expect(farbeZaehlen(ohne, SCHNITT_FARBE, 6)).toBe(0);
    const mit = await pixel(seite, (await d.rufen("ansicht.bild", { ansicht: "oben", bett: false, schnitt: { achse: "z", wert: 5 } })).png!);
    expect(farbeZaehlen(mit, SCHNITT_FARBE, 6)).toBeGreaterThan(5000);
    expect((await d.rufen("szene.lesen")).stand).toBe(stand);
  });

  test("Kacheln mit eigener Kamera: 1024×768, je Kachel Ansicht bzw. Kamera und mm/px; Lineal, Gitter, Maße, Namen zeichnen", async () => {
    test.setTimeout(60_000);
    const b = await d.rufen("ansicht.bild", { kacheln: [{ ansicht: "vorne" }, { kamera: { position: [100, -100, 80], ziel: [20, 10, 5] } }], lineal: true, gitter: true, masse: true, beschriftung: true });
    expect([b.breite, b.hoehe]).toEqual([1024, 768]);
    expect(b.kacheln).toHaveLength(2);
    expect(b.kacheln![0]).toMatchObject({ ansicht: "vorne", x: 0, breite: 512 });
    expect(b.kacheln![1]).toMatchObject({ x: 512, breite: 512 });
    expect(b.kacheln![1]!.mmProPixel).toBeGreaterThan(0);
    const p = await pixel(seite, b.png!);
    expect(farbeZaehlen(p, AGENT_FARBE, 40)).toBeGreaterThan(20); // Maßrahmen
    // raster: vier Kacheln
    const r = await d.rufen("ansicht.bild", { ansicht: "raster" });
    expect(r.kacheln!.map((k) => k.ansicht)).toEqual(["iso", "vorne", "oben", "rechts"]);
    // nur: ein zweiter Körper weit weg verschwindet, die Einpassung bleibt beim ersten
    const zweit = (await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@200,0,0", "10 10", "10"] })).neu[0]!;
    const nur = await d.rufen("ansicht.bild", { ansicht: "vorne", nur: [quader], bett: false });
    const alle = await d.rufen("ansicht.bild", { ansicht: "vorne", bett: false });
    expect(nur.kacheln![0]!.mmProPixel).toBeLessThan(alle.kacheln![0]!.mmProPixel);
    await d.rufen("verlauf.rueckgaengig");
    expect((await d.rufen("szene.lesen")).objekte.some((o) => o.id === zweit)).toBe(false);
    // Fehler: kacheln und ansicht zugleich, Lineal in perspektive mit Hinweis
    expect((await d.fehler("ansicht.bild", { kacheln: [{ ansicht: "iso" }], ansicht: "iso" })).data.code).toBe("params");
    expect((await d.rufen("ansicht.bild", { breite: 64, hoehe: 48, projektion: "perspektive", lineal: true })).warnungen?.[0]).toMatch(/nur in ortho/);
  });

  test("ansicht.anzeige: Hervorhebung in Louis' Ansicht (kein Schritt), Ortho/Raster als Einstellung; protokoll.lesen", async () => {
    test.setTimeout(60_000);
    const stand = (await d.rufen("szene.lesen")).stand;
    const a = await d.rufen("ansicht.anzeige", { hervorheben: [{ objekt: quader }], dauerS: 1 });
    expect(a).toMatchObject({ hervorgehoben: 1, bisMs: 1000 });
    expect((await d.rufen("szene.lesen")).stand).toBe(stand);
    const o = await d.rufen("ansicht.anzeige", { projektion: "ortho", raster: false });
    expect(o).toMatchObject({ projektion: "ortho", raster: false });
    expect(o.warnungen?.length).toBeGreaterThan(0);
    await d.rufen("ansicht.anzeige", { projektion: "perspektive", raster: true });
    expect((await d.fehler("ansicht.anzeige", {})).data.code).toBe("params");
    // Logdatei: Heimordner als ~ (hier der Testordner), Filter, Grenzen
    writeFileSync(join(ordner, "formwerk.log"), Array.from({ length: 30 }, (_, i) => `2026-10-27T10:00:00Z [${i % 2 ? "fern" : "error"}] Zeile ${i}`).join("\n") + "\n", { flag: "a" });
    const l = await d.rufen("protokoll.lesen", { zeilen: 5, filter: "fern" });
    expect(l.zeilen).toHaveLength(5);
    expect(l.zeilen.every((z) => z.includes("[fern]"))).toBe(true);
    expect(l.mehr).toBe(true);
    expect((await d.fehler("protokoll.lesen", { zeilen: 500 })).data.code).toBe("params");
  });

  test("Gelenk: ein Scharnier (S2) im Bild um 90° geöffnet – das Bild ändert sich, die Szene nicht", async () => {
    test.setTimeout(120_000);
    await d.rufen("projekt.neu", { verwerfen: true });
    const kiste = (await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "30"] })).neu[0]!;
    const deckel = (await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "4"] })).neu[0]!;
    await d.rufen("befehl.ausfuehren", { id: "transform.verschieben", auswahl: { objekte: [deckel] }, antworten: ["_ _ 30"] });
    const s = await d.rufen("befehl.ausfuehren", { id: "druck.scharnier", auswahl: { teile: [{ objekt: kiste, art: "kante", filter: { typ: "linie", z: 30, extrem: "vorne" } }] }, antworten: ["8 5 50 0.35", "bauart=kegel", "passung=normal", "lage=mittig", "fertig"], zeitlimitMs: 100_000 });
    expect(s.lauf?.status).toBe("fertig");
    const stand = (await d.rufen("szene.lesen")).stand;
    const zu = await d.rufen("ansicht.bild", { ansicht: "rechts", bett: false });
    const auf = await d.rufen("ansicht.bild", { ansicht: "rechts", bett: false, gelenk: { satz: deckel, winkel: 90 } });
    expect(auf.png).not.toEqual(zu.png);
    // geöffnet steht der Deckel senkrecht: das Bild ist höher (mehr helle Zeilen)
    const hz = hellerBereich(await pixel(seite, zu.png!), "y") * zu.kacheln![0]!.mmProPixel;
    const ha = hellerBereich(await pixel(seite, auf.png!), "y") * auf.kacheln![0]!.mmProPixel;
    expect(ha).toBeGreaterThan(hz + 20);
    // Maße beim Gelenk: der Rahmen gehört zur gedrehten Klappe – er reicht bis zur Oberkante des geöffneten Deckels
    // (Review D: vorher kam er aus der Lage vor dem Drehen)
    const mitMassen = await pixel(seite, (await d.rufen("ansicht.bild", { ansicht: "rechts", bett: false, gelenk: { satz: deckel, winkel: 90 }, masse: true })).png!);
    const oben = (p: { breite: number; hoehe: number; daten: number[] }, passt: (r: number, g: number, b: number) => boolean) => {
      for (let y = 0; y < p.hoehe; y++) for (let x = 0; x < p.breite; x++) {
        const i = (y * p.breite + x) * 4;
        if (passt(p.daten[i]!, p.daten[i + 1]!, p.daten[i + 2]!)) return y;
      }
      return Infinity;
    };
    const koerperOben = oben(await pixel(seite, auf.png!), (r, g, b) => r + g + b > 150);
    // der gestrichelte Rahmen (AGENT_FARBE, 0,9 deckend, kantengeglättet) ist der einzige deutlich blaustichige Bildpunkt –
    // Körper, Hintergrund und Text sind grau (Blau höchstens ~10 über Rot/Grün)
    const rahmenOben = oben(mitMassen, (r, g, b) => b - Math.max(r, g) > 40);
    expect(Math.abs(rahmenOben - koerperOben)).toBeLessThanOrEqual(2);
    expect((await d.rufen("szene.lesen")).stand).toBe(stand);
    expect((await d.fehler("ansicht.bild", { gelenk: { satz: "gibtsnicht", winkel: 90 } })).data.code).toBe("nicht_gefunden");
  });
});
