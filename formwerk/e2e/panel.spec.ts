// Regler-Panel (G2b, Paket W1-7) in der echten App mit echten Tasten: ein Prüfbefehl mit Feldern aller Arten in Leiste
// und Seite (Abschnitte, Herkunft, Gruppen mit den Tasten g/r/s), angemeldet über window.__fwBefehlAnmelden (nur im
// Testmodus). Geprüft (Plan §4.2 W1-7, §5.1 „Tastatur“): „gross“ im Textfeld löst weder Befehl noch Gruppe aus;
// Ziffern im Panel landen nicht im Zahlenfeld der Leiste; Enter/Tab/Esc im Panel; Regler, Schalter und Pfeiltasten;
// eine Fern-Antwort bei offenem Panel wird sauber übernommen (Socket wie e2e/fern.spec.ts); Tasten-Konflikttest mit
// allen Tasten der Belegung im Textfeld. Privater Build:
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/panel.spec.ts
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Antwort, Kontext } from "../src/befehle/rahmen.ts";
import { STANDARD } from "../src/befehle/tasten.ts";
import { FERN_PROTOKOLL } from "../src/fern/protokoll.ts";
import { fw } from "./app.ts";

test.describe.configure({ mode: "serial" });

// ── Fern-Draht: NDJSON/JSON-RPC 2.0 (wie e2e/fern.spec.ts, nur das Nötige) ─────────────────────────────────
type Rpc = { id: number; result?: unknown; error?: { message: string; data?: { code?: string } } };
class Draht {
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: Rpc) => void>();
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
        const n = JSON.parse(zeile) as Rpc;
        if (typeof n.id === "number") {
          this.wartend.get(n.id)?.(n);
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
  async rufen(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = ++this.nr;
    const r = await new Promise<Rpc>((ok) => {
      this.wartend.set(id, ok);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
    if (r.error) throw new Error(`${method}: ${r.error.data?.code} – ${r.error.message}`);
    return r.result as Record<string, unknown>;
  }
  schliessen() {
    this.s.end();
  }
}

// ── App mit Fern-Socket im Testordner ────────────────────────────────────────────────────────────────────
let app: ElectronApplication;
let seite: Page;
let ordner: string;
let d: Draht;
type Szene = { objekte: { id: string; art: string }[]; auswahl: { objekte: string[] }; befehl: string | null; hinweis: string | null };
const szene = () => fw(seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(seite, (f) => f.untaetig(60_000));
const log = () => seite.evaluate(() => (window as unknown as { __panelLog: Antwort[] }).__panelLog.slice());
const fokus = () => seite.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);
const tid = (id: string) => seite.getByTestId(id);
const leiste = (id: string) => seite.locator(`.befehlsleiste [data-testid="${id}"]`);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-panel-"));
  const socket = join(ordner, "fern.sock");
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: ordner, FORMWERK_FERN_SOCKET: socket, FORMWERK_FERN_KENNUNG: `e2e-panel-${process.pid}-${Date.now()}` };
  for (const k of ["VITE_DEV_SERVER_URL", "FORMWERK_UI", "FORMWERK_FERN", "FORMWERK_UNSICHTBAR", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  const args = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  if (process.env.FORMWERK_E2E_SICHTBAR !== "1") args.push("--ozone-platform=headless");
  app = await electron.launch({ args, cwd: new URL("..", import.meta.url).pathname, env }); // FORMWERK_DIST kommt aus der Umgebung
  seite = await app.firstWindow();
  await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await expect.poll(() => existsSync(socket), { timeout: 20_000 }).toBe(true);
  d = await Draht.verbinden(socket);
  await expect.poll(async () => (await d.rufen("hallo", { client: "e2e-panel", version: "e2e", protokoll: FERN_PROTOKOLL, cwd: ordner })).bereit, { timeout: 45_000 }).toBe(true);

  // Prüfbefehl: übernimmt jede Antwort in seinen Stand und fragt neu; Enter ohne Änderung = fertig
  await seite.evaluate(() => {
    const w = window as unknown as { __panelLog: Antwort[] };
    w.__panelLog = [];
    window.__fwBefehlAnmelden!({
      id: "test.panel",
      name: "Panel-Probe",
      symbol: "▤",
      gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen",
      nichtInLeiste: true,
      suchbegriffe: ["panelprobe"],
      beschreibung: "Prüfbefehl der Panel-E2E (nur Testmodus)",
      ausfuehren: async (k: Kontext) => {
        const s: Record<string, string | number | boolean | undefined> = { tiefe: 5, beschriftung: "Deckel", breite: 40, hoehe: undefined, name: "Formwerk", schrift: "", wand: 2, fase: true, groesse: "M3", rand: "3", schicht: "0.25" };
        for (;;) {
          const a = await k.frage({
            hinweis: "Panel-Probe – Felder ändern, Enter übernimmt",
            punkt: false,
            fertigErlaubt: true,
            felder: [
              { name: "Tiefe", einheit: "mm", wert: s.tiefe as number },
              { name: "Beschriftung", id: "beschriftung", art: "text", text: s.beschriftung as string },
              { name: "Breite", id: "breite", einheit: "mm", wert: s.breite as number, ort: "seite", abschnitt: "Maße", min: 10, max: 200, schritt: 0.5 },
              { name: "Höhe", id: "hoehe", einheit: "mm", platzhalter: "auto", ort: "seite", abschnitt: "Maße", ...(s.hoehe !== undefined && { wert: s.hoehe as number }) },
              { name: "Name", id: "name", art: "text", text: s.name as string, ort: "seite", abschnitt: "Text" },
              { name: "Schrift", id: "schrift", art: "datei", text: s.schrift as string, endungen: [".ttf", ".otf"], ort: "seite", abschnitt: "Text" },
              { name: "Wand", id: "wand", art: "regler", einheit: "mm", wert: s.wand as number, min: 0.8, max: 5, schritt: 0.1, ort: "seite", abschnitt: "Wand", startwert: 2 },
              { name: "Fase", id: "fase", art: "schalter", an: s.fase as boolean, ort: "seite", abschnitt: "Wand" },
            ],
            gruppen: [
              { id: "groesse", name: "Größe", taste: "g", optionen: ["M3", "M4"].map((x) => ({ wert: x, name: x, an: x === s.groesse })) },
              { id: "rand", name: "Rand", taste: "r", ort: "seite", optionen: ["2", "3"].map((x) => ({ wert: x, name: `${x} mm`, an: x === s.rand })) },
              { id: "schicht", name: "Schicht", taste: "s", ort: "seite", kompakt: true, optionen: ["0.2", "0.25"].map((x) => ({ wert: x, name: x, an: x === s.schicht })) },
            ],
            info: [{ name: "Antworten", wert: String(w.__panelLog.length) }],
          });
          w.__panelLog.push(a);
          if (a.art === "fertig") return;
          if (a.art === "feld") s[a.feld] = a.wert;
          else if (a.art === "werte") s.tiefe = a.werte[0];
          else if (a.art === "text") s.beschriftung = a.text;
          else if (a.art === "wahl" && a.gruppe) s[a.gruppe] = a.wert;
        }
      },
    });
  });

  // Ein Körper in der Szene, gewählt: Entf, Strg+A, Esc, h … würden ihn sichtbar treffen
  await d.rufen("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] });
  await ruhig();
  const k = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await d.rufen("auswahl.setzen", { objekte: [k.id] });
});

test.afterAll(async () => {
  d?.schliessen();
  await app?.close();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

// Probe wie Louis starten: Leertaste, Suche, Enter
async function probeStarten() {
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await seite.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await seite.keyboard.press("Space");
  await expect(tid("befehlssuche")).toBeVisible();
  await seite.keyboard.type("Panel-Probe");
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("test.panel");
  await expect(tid("befehl-panel")).toBeVisible();
  return (await log()).length;
}

// Feld anklicken und alles darin markieren (Strg+A im Feld gehört dem Feld, nicht „Alles auswählen“)
async function insFeld(id: string) {
  await tid(id).click();
  await seite.keyboard.press("Control+a");
}

test("Panel: Abschnitte, Seitenfelder aller Arten, Herkunft – die Leiste zeigt nur ihre Felder", async () => {
  await probeStarten();
  for (const id of ["abschnitt-Maße", "abschnitt-Text", "abschnitt-Wand"]) await expect(tid(id)).toBeVisible();
  await expect(tid("feld-breite")).toHaveValue("40");
  await expect(tid("feld-hoehe")).toHaveAttribute("placeholder", "auto");
  await expect(tid("feld-name")).toHaveValue("Formwerk");
  await expect(tid("feldzahl-wand")).toHaveValue("2");
  await expect(tid("feld-fase")).toBeChecked();
  await expect(tid("startwert-wand")).toContainText("Startwert 2 mm");
  await expect(leiste("feld-Tiefe")).toHaveValue("5");
  await expect(leiste("feld-beschriftung")).toHaveValue("Deckel");
  for (const id of ["feld-breite", "feld-name", "feld-wand", "feld-fase", "gruppe-rand"]) await expect(leiste(id)).toHaveCount(0);
  await expect(seite.locator('[data-testid="befehl-panel"] [data-testid="gruppe-groesse"]')).toHaveCount(0);
});

test("Textfeld: „gross“ tippen löst weder Befehl noch Gruppe aus; Enter schickt den Text", async () => {
  const n0 = (await log()).length;
  const vorher = await szene();
  for (const [feld, soll] of [
    ["feld-name", { art: "feld", feld: "name", wert: "gross" }],
    ["feld-beschriftung", { art: "text", text: "gross" }],
  ] as const) {
    await insFeld(feld);
    await seite.keyboard.type("gross");
    await expect(tid(feld)).toHaveValue("gross");
    // g = Größe weiter bzw. Verschieben, r = Rand bzw. Drehen, s = Schicht bzw. Skalieren: nichts davon
    const s = await szene();
    expect(s.befehl).toBe("test.panel");
    expect(s.objekte).toEqual(vorher.objekte);
    expect(s.auswahl).toEqual(vorher.auswahl);
    expect((await log()).length).toBe(n0 + (feld === "feld-name" ? 0 : 1));
    await expect(tid("wahl-groesse-M3")).toHaveAttribute("aria-pressed", "true");
    await expect(tid("wahl-rand-3")).toHaveAttribute("aria-pressed", "true");
    await expect(tid("liste-schicht")).toContainText("0.25");
    await seite.keyboard.press("Enter");
    await expect.poll(async () => (await log()).at(-1)).toEqual(soll);
    await expect(tid(feld)).toHaveValue("gross");
    expect(await fokus()).toBe(feld);
  }
  // Ziffern im Textfeld der Leiste bleiben dort (springen nicht ins Zahlenfeld); Esc verwirft nur das Getippte
  await seite.keyboard.type("12");
  await expect(tid("feld-beschriftung")).toHaveValue("gross12");
  await expect(leiste("feld-Tiefe")).toHaveValue("5");
  await seite.keyboard.press("Escape");
  await expect(tid("feld-beschriftung")).toHaveValue("gross");
  expect((await szene()).befehl).toBe("test.panel");
});

test("Ziffern im Panel landen nicht in der Leiste; Tab übernimmt und springt weiter, ⇧Tab zurück", async () => {
  await insFeld("feld-breite");
  await seite.keyboard.type("55");
  await expect(tid("feld-breite")).toHaveValue("55");
  await expect(leiste("feld-Tiefe")).toHaveValue("5");
  const n = (await log()).length;
  await seite.keyboard.press("Tab");
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "feld", feld: "breite", wert: 55 });
  expect((await log()).length).toBe(n + 1);
  expect(await fokus()).toBe("feld-hoehe");
  await seite.keyboard.press("Shift+Tab");
  expect(await fokus()).toBe("feld-breite");
  await expect(tid("feld-breite")).toHaveValue("55");
  // Tab ohne Änderung schickt nichts
  await seite.keyboard.press("Tab");
  await seite.keyboard.press("Shift+Tab");
  await ruhig();
  expect((await log()).length).toBe(n + 1);
  // Komma und Ausdrücke wie in der Leiste
  await insFeld("feld-hoehe");
  await seite.keyboard.type("25/2");
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "feld", feld: "hoehe", wert: 12.5 });
  await expect(tid("feld-hoehe")).toHaveValue("12,5");
});

test("Esc verwirft erst das Getippte, dann bricht es ab; Enter ohne Änderung ist OK; Ablehnung bleibt rot", async () => {
  const n = (await log()).length;
  await insFeld("feld-hoehe");
  await seite.keyboard.type("33");
  await seite.keyboard.press("Escape");
  await expect(tid("feld-hoehe")).toHaveValue("12,5");
  expect((await szene()).befehl).toBe("test.panel");
  expect((await log()).length).toBe(n);
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // Neu: Enter in einem unveränderten Feld des Panels = OK (Enter mit unveränderten Werten übernimmt)
  await probeStarten();
  await tid("feld-breite").click();
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await log()).at(-1)).toEqual({ art: "fertig" });
  // Außerhalb min/max: der Rahmen weist ab, der Grund steht im Panel, das Feld bleibt rot; Esc stellt den Wert her
  await probeStarten();
  const m = (await log()).length;
  await insFeld("feld-breite");
  await seite.keyboard.type("500");
  await seite.keyboard.press("Enter");
  await expect(tid("befehl-panel")).toContainText("500 liegt über dem größten Wert 200");
  await expect(tid("feld-breite")).toHaveClass(/falsch/);
  await expect(tid("feld-breite")).toHaveValue("500");
  expect((await log()).length).toBe(m);
  await seite.keyboard.press("Escape");
  await expect(tid("feld-breite")).toHaveValue("40");
  await expect(tid("feld-breite")).not.toHaveClass(/falsch/);
  expect((await szene()).befehl).toBe("test.panel");
});

test("OK mit rotem Feld beendet nichts (Fokus springt hin); geänderter Leistentext geht mit OK hinaus", async () => {
  // GPT-Fund 1: 500 > max 200, dann OK – vorher endete der Befehl still mit dem alten Wert
  const n = (await log()).length;
  await insFeld("feld-breite");
  await seite.keyboard.type("500");
  await seite.locator(".befehlsleiste .ok").click();
  await expect(tid("feld-breite")).toHaveClass(/falsch/);
  await ruhig();
  expect((await szene()).befehl).toBe("test.panel");
  expect((await log()).length).toBe(n);
  expect(await fokus()).toBe("feld-breite");
  await seite.keyboard.press("Escape");
  await expect(tid("feld-breite")).toHaveValue("40");
  // Beim Regler springt der Fokus in die Zahl neben dem Schieber (dort steht der Fehler), nicht auf den Schieber
  await insFeld("feldzahl-wand");
  await seite.keyboard.type("9");
  await seite.keyboard.press("Enter");
  await expect(tid("feldzahl-wand")).toHaveClass(/falsch/);
  await seite.locator(".befehlsleiste .ok").click();
  await ruhig();
  expect(await fokus()).toBe("feldzahl-wand");
  expect((await szene()).befehl).toBe("test.panel");
  await seite.keyboard.press("Escape");
  await expect(tid("feldzahl-wand")).toHaveValue("2");
  // GPT-Fund 2: Leistentext ändern und gleich OK klicken – der Text kommt an, danach fertig
  await insFeld("feld-beschriftung");
  await seite.keyboard.type("Klick");
  await seite.locator(".befehlsleiste .ok").click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await log()).slice(-2)).toEqual([{ art: "text", text: "Klick" }, { art: "fertig" }]);
  await probeStarten();
});

test("Regler, Schalter und Optionen antworten ohne Enter; ↑/↓ mit Schritt", async () => {
  const n = (await log()).length;
  await tid("feld-wand").focus();
  for (let i = 0; i < 3; i++) await seite.keyboard.press("ArrowRight");
  await expect(tid("feldzahl-wand")).toHaveValue("2,3");
  await ruhig();
  await expect.poll(async () => (await log()).filter((a) => a.art === "feld" && a.feld === "wand").at(-1)).toEqual({ art: "feld", feld: "wand", wert: 2.3 });
  expect((await log()).length).toBeGreaterThan(n);
  // Zahl neben dem Schieber: ↑ = +0,1, ⇧↑ = +1, sofort übernommen
  await tid("feldzahl-wand").click();
  await seite.keyboard.press("ArrowUp");
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "feld", feld: "wand", wert: 2.4 });
  await seite.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "feld", feld: "wand", wert: 3.4 });
  await expect(tid("feld-wand")).toHaveValue("3.4");
  // Schalter mit der Leertaste
  await tid("feld-fase").focus();
  await seite.keyboard.press("Space");
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "feld", feld: "fase", wert: false });
  await expect(tid("feld-fase")).not.toBeChecked();
  await expect(tid("pzeile-fase")).toContainText("aus");
  // Option im Panel und Ausklappliste
  await tid("wahl-rand-2").click();
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "wahl", gruppe: "rand", wert: "2" });
  await tid("liste-schicht").click();
  await tid("wahl-schicht-0.2").click();
  await expect.poll(async () => (await log()).at(-1)).toEqual({ art: "wahl", gruppe: "schicht", wert: "0.2" });
  await expect(tid("wahl-rand-2")).toHaveAttribute("aria-pressed", "true");
  await expect(tid("liste-schicht")).toContainText("0.2");
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Fern-Antwort bei offenem Panel wird sauber übernommen; danach startet die Probe frisch", async () => {
  const w = await d.rufen("befehl.ausfuehren", { id: "test.panel", offenLassen: true });
  expect(w.status).toBe("wartet");
  await expect(tid("befehl-panel")).toContainText("ferngesteuert");
  await expect(tid("feld-breite")).toHaveAttribute("readonly", "");
  await expect(tid("feld-wand")).toBeDisabled();
  await expect(tid("feld-fase")).toBeDisabled();
  await expect(tid("wahl-rand-2")).toBeDisabled();
  // Tippen ins schreibgeschützte Feld: kein Wert, keine Antwort
  const n = (await log()).length;
  await tid("feld-breite").click();
  await seite.keyboard.type("99");
  await seite.keyboard.press("Tab");
  await expect(tid("feld-breite")).toHaveValue("40");
  const r = await d.rufen("befehl.antworten", { antworten: ["breite=60", 'name="Hallo"', "wand=3.5", "fase=aus", "tiefe=7", "rand=2", 'beschriftung="Fern"'], offenLassen: true });
  expect(r.status).toBe("wartet");
  expect((await log()).slice(n)).toEqual([
    { art: "feld", feld: "breite", wert: 60 },
    { art: "feld", feld: "name", wert: "Hallo" },
    { art: "feld", feld: "wand", wert: 3.5 },
    { art: "feld", feld: "fase", wert: false },
    { art: "werte", werte: [7] },
    { art: "wahl", gruppe: "rand", wert: "2" },
    { art: "text", text: "Fern" },
  ]);
  await expect(tid("feld-breite")).toHaveValue("60");
  await expect(tid("feld-name")).toHaveValue("Hallo");
  await expect(tid("feldzahl-wand")).toHaveValue("3,5");
  await expect(tid("feld-wand")).toHaveValue("3.5");
  await expect(tid("feld-fase")).not.toBeChecked();
  await expect(tid("wahl-rand-2")).toHaveAttribute("aria-pressed", "true");
  await expect(leiste("feld-Tiefe")).toHaveValue("7");
  await expect(leiste("feld-beschriftung")).toHaveValue("Fern");
  // Esc: der Nutzer hat Vorrang
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // Als Nutzer neu: frische Werte, nichts Vorgemerktes von vorher
  await probeStarten();
  await expect(tid("feld-breite")).toHaveValue("40");
  await expect(tid("feld-name")).toHaveValue("Formwerk");
  await expect(leiste("feld-Tiefe")).toHaveValue("5");
  await expect(leiste("feld-beschriftung")).toHaveValue("Deckel");
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

// Belegung → Playwright-Tasten. Tasten, die Dialoge öffnen oder die App beenden, bleiben draußen (ginge eine durch,
// hinge der Test statt rot zu werden); Enter, Tab und Esc prüfen die Tests oben.
const PW: Record<string, string> = { Strg: "Control", Umschalt: "Shift", Leertaste: "Space", Entf: "Delete", Pos1: "Home", Rücktaste: "Backspace" };
const OHNE = new Set(["Strg+q", "Strg+o", "Strg+i", "Strg+s", "Strg+Umschalt+s", "Strg+e", "F1", "Escape", "Enter", "Tab"]);

test("Tasten-Konflikttest: alle Tasten der Belegung im Textfeld des Panels lösen nichts aus", async () => {
  test.setTimeout(120_000);
  const k = (await szene()).objekte.find((o) => o.art === "koerper")!;
  await d.rufen("auswahl.setzen", { objekte: [k.id] });
  await probeStarten();
  const n = (await log()).length;
  const vorher = await szene();
  const tasten = [...new Set([...STANDARD.filter((b) => b.ebene !== "befehl").map((b) => b.taste), "x", "y", "z", "Umschalt+g", "Umschalt+r", "Umschalt+s"])].filter((t) => !OHNE.has(t));
  expect(tasten.length).toBeGreaterThan(30);
  await insFeld("feld-name");
  for (const t of tasten) {
    await seite.keyboard.press(t.split("+").map((x) => PW[x] ?? x).join("+"));
    expect(await fokus(), `Fokus nach ${t}`).toBe("feld-name");
  }
  await ruhig();
  const s = await szene();
  expect(s.befehl).toBe("test.panel");
  expect(s.objekte).toEqual(vorher.objekte);
  expect(s.auswahl).toEqual(vorher.auswahl);
  expect((await log()).length).toBe(n);
  await expect(tid("befehlssuche")).toHaveCount(0);
  await expect(seite.locator(".leistungs-hud")).toHaveCount(0);
  await expect(seite.locator(".status2")).toContainText("Modus Körper");
  await expect(tid("wahl-groesse-M3")).toHaveAttribute("aria-pressed", "true");
  await expect(tid("wahl-rand-3")).toHaveAttribute("aria-pressed", "true");
  await expect(tid("liste-schicht")).toContainText("0.25");
  // Das Feld hat die Zeichen bekommen (genaue Folge hängt an Strg+Z/Rücktaste – nur: nicht leer)
  expect(((await tid("feld-name").inputValue()) || "").length).toBeGreaterThan(0);
  await seite.keyboard.press("Escape"); // Getipptes weg
  await expect(tid("feld-name")).toHaveValue("Formwerk");
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("keine unbehandelten Fehler", async () => {
  expect(await fw(seite, (f) => f.fehler)).toEqual([]);
});
