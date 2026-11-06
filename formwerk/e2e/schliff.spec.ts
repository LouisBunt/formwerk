// 1.0 Feinschliff in der echten App: Kontextmenü (Szenenbaum, Rezept-Regal), Objekt-Sperre (Entf, Fern), Lösch-Hinweis beim
// Rezept-Teil, „Aufnahme beenden“, live.freigeben mit Rückfrage in der Leiste, „Im Slicer öffnen“ (Testmodus startet nichts),
// Komma-Hinweis im Feld, eigene Farbwelt, hell/dunkel folgt dem System, UI-Skalierung und Schriftgröße, Esc schließt Dialoge
// und Menüs, Fokus-Ring, keine abgeschnittenen Texte bei 1280 × 720. Fern-Aufrufe per Socket wie rezepte.spec.ts.
//   npx vite build --outDir <scratch>/dist && FORMWERK_DIST=<scratch>/dist npx playwright test -c e2e/playwright.config.ts e2e/schliff.spec.ts
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fw } from "./app.ts";

const cwd = new URL("..", import.meta.url).pathname;
const ARGS = [".", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ozone-platform=headless"];

class Draht {
  private rest = "";
  private nr = 0;
  private wartend = new Map<number, (r: { result?: unknown; error?: { message: string; data: { code: string } } }) => void>();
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
        const n = JSON.parse(zeile);
        if (typeof n.id === "number") (this.wartend.get(n.id)?.(n), this.wartend.delete(n.id));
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
    return new Promise<{ result?: any; error?: { message: string; data: { code: string } } }>((ok) => {
      this.wartend.set(id, ok as never);
      this.s.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }
  async rufen(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const r = await this.roh(method, params);
    if (r.error) throw new Error(`${method}: ${r.error.data?.code} – ${r.error.message}`);
    return r.result;
  }
}

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);
let app: ElectronApplication;
let seite: Page;
let d: Draht;
let ordner: string;
const id = (t: string) => seite.getByTestId(t);
const szene = () => fw(seite, (f) => f.szene()) as Promise<{ objekte: { id: string; name: string; art: string }[]; befehl: string | null }>;
const ruhig = () => fw(seite, (f) => f.untaetig(60_000));
const meldung = () => seite.locator(".meldung2");
const objektId = async (name: string) => (await szene()).objekte.find((o) => o.name === name)!.id;
async function quader(name: string, x = 0) {
  const r = await d.rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [x, 0, 0], groesse: [20, 20, 10] }, name, ausgabe: "ids" });
  await ruhig();
  return (r.neu?.[0]?.id ?? r.neu?.[0] ?? (await objektId(name))) as string;
}
async function einstellungen(bereich: "allgemein" | "aussehen") {
  if (!(await id("einstellungen").count())) {
    await seite.mouse.click(700, 400);
    await seite.keyboard.press("Control+,");
  }
  await expect(id("einstellungen")).toBeVisible();
  await id(`einst-bereich-${bereich}`).click();
}

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-schliff-"));
  const socket = join(ordner, "fern.sock");
  const env: Record<string, string> = { ...(process.env as Record<string, string>), FORMWERK_TEST: "1", FORMWERK_NUTZERDATEN: ordner, FORMWERK_FERN_SOCKET: socket, FORMWERK_FERN_KENNUNG: `e2e-schliff-${process.pid}` };
  for (const k of ["VITE_DEV_SERVER_URL", "FORMWERK_UI", "FORMWERK_FERN", "FORMWERK_UNSICHTBAR", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  app = await electron.launch({ args: ARGS, cwd, env });
  seite = await app.firstWindow();
  await seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
  await seite.waitForFunction(() => window.innerWidth === 1480);
  for (let i = 0; i < 100 && !existsSync(socket); i++) await new Promise((r) => setTimeout(r, 100));
  d = await Draht.verbinden(socket);
  await d.rufen("hallo", { client: "formwerk-mcp/claude-code" });
  for (let i = 0; i < 100; i++) {
    if ((await d.rufen("status")).bereit) break;
    await new Promise((r) => setTimeout(r, 200));
  }
});
test.afterAll(async () => {
  await app?.close();
  rmSync(ordner, { recursive: true, force: true });
});

test("Kontextmenü im Szenenbaum: Rechtsklick öffnet es (Esc schließt), „Sperren“ setzt das Schloss; Entf und Fern-Löschen melden die Sperre; Schloss entsperrt, dann löscht Entf", async () => {
  const a = await quader("Platte");
  const zeile = id(`outliner-${a}`);
  await zeile.click({ button: "right" });
  await expect(id("kontextmenue")).toBeVisible();
  await expect(id("kontextmenue")).toContainText("Sperren");
  await seite.keyboard.press("Escape");
  await expect(id("kontextmenue")).toHaveCount(0);
  await zeile.click({ button: "right" });
  await id("kontext-sperren").click();
  await expect(id("kontextmenue")).toHaveCount(0);
  await expect(id(`schloss-${a}`)).toHaveAttribute("aria-pressed", "true");
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Delete");
  await expect(meldung()).toContainText("„Platte“ ist gesperrt – Löschen erst nach dem Entsperren");
  expect((await szene()).objekte.map((o) => o.id)).toContain(a);
  const r = await d.roh("befehl.ausfuehren", { id: "bearbeiten.loeschen", auswahl: { objekte: [a] } });
  expect(r.error?.data.code).toBe("verboten");
  expect(r.error?.message).toMatch(/gesperrt/);
  expect((await d.roh("objekt.aendern", { ids: [a], gesperrt: false })).error?.data.code).toBe("verboten");
  // das Menü zeigt jetzt „Entsperren“, Löschen ist aus; Klick daneben schließt es
  await zeile.click({ button: "right" });
  await expect(id("kontext-sperren")).toHaveText(/Entsperren/);
  await expect(id("kontext-loeschen")).toHaveAttribute("aria-disabled", "true");
  await seite.mouse.click(5, 450);
  await expect(id("kontextmenue")).toHaveCount(0);
  await expect(id(`schloss-${a}`)).toHaveAttribute("aria-pressed", "true");
  await zeile.hover();
  await id(`schloss-${a}`).click();
  await expect(id(`schloss-${a}`)).toHaveAttribute("aria-pressed", "false");
  await zeile.click();
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Delete");
  await expect.poll(async () => (await szene()).objekte.some((o) => o.id === a)).toBe(false);
});

const DOSE = {
  name: "Dose",
  parameter: { breite: { wert: 30, min: 10, max: 80, einheit: "mm" } },
  schritte: [{ befehl: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${breite}", 20, 10] }, als: "$aussen" }],
  ergebnis: ["$aussen"],
  ausgabe: "kurz",
};

test("Rezept: Rechtsklick im Regal → „Ins Regal legen“ legt die Datei an; Rechtsklick aufs Teil bietet es auch; Löschen nennt, was verloren geht – Strg+Z holt es zurück", async () => {
  await d.rufen("rezept.anlegen", DOSE);
  await ruhig();
  const rid = (await d.rufen("rezept.lesen")).rezepte[0].id as string;
  await id(`rezept-${rid}`).click({ button: "right" });
  await expect(id("kontextmenue")).toContainText("Werte ändern");
  await id("kontext-regal").click();
  await expect.poll(() => existsSync(join(ordner, "rezepte", `${rid}.json`))).toBe(true);
  const teil = await objektId("Dose");
  await id(`outliner-${teil}`).click({ button: "right" });
  await expect(id("kontext-regal")).toBeVisible();
  await expect(id("kontext-parameter")).toBeVisible();
  await seite.keyboard.press("Escape");
  await id(`outliner-${teil}`).click();
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Delete");
  await expect(meldung()).toContainText("Rezept-Teil „Dose“ gelöscht – seine Werte (breite 30 mm) sind weg");
  await expect(meldung()).toContainText("das Rezept ‚Dose‘ bleibt im Projekt");
  await seite.keyboard.press("Control+z");
  await expect.poll(async () => (await szene()).objekte.some((o) => o.id === teil)).toBe(true);
});

test("Aufnahme beenden: der Knopf steht in der Statusleiste, solange aufgenommen wird; „Als Rezept speichern“ macht das Rezept, danach kennt der Client keine Aufnahme mehr", async () => {
  await d.rufen("rezept.aufnehmen", { name: "Klotz", parameter: { b: { wert: 20 } } });
  await expect(id("aufnahme-beenden-leiste")).toBeVisible();
  await d.rufen("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [100, 0, 0], groesse: ["${b}", 10, 10] }, als: "$k" });
  await ruhig();
  await id("aufnahme-beenden-leiste").click();
  await expect(id("aufnahme-speichern-leiste")).toBeFocused();
  await seite.keyboard.press("Escape"); // Weiter aufnehmen
  await expect(id("aufnahme-beenden-leiste")).toBeVisible();
  await id("aufnahme-beenden-leiste").click();
  await id("aufnahme-speichern-leiste").click();
  await expect(meldung()).toContainText("Rezept ‚Klotz‘ gespeichert");
  await expect(id("aufnahme-beenden-leiste")).toHaveCount(0);
  expect(((await d.rufen("rezept.lesen")).rezepte as { name: string }[]).map((r) => r.name).sort()).toEqual(["Dose", "Klotz"]);
  expect((await d.roh("rezept.beenden", {})).error?.data.code).toBe("nicht_gefunden");
});

test("live.freigeben fragt in der Leiste: Nein → bleibt gestoppt, Ja → frei", async () => {
  await d.rufen("live.auftrag", { titel: "Probe" });
  await expect(id("agent-leiste")).toBeVisible();
  await id("agent-stopp").click();
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "gestoppt");
  const nein = d.roh("live.freigeben", {});
  await expect(id("agent-freigabe-frage")).toBeVisible();
  await expect(id("agent-freigabe-frage")).toContainText("möchte nach deinem Stopp weitermachen");
  await id("agent-freigabe-nein").click();
  expect((await nein).error?.data.code).toBe("gestoppt");
  await expect(id("agent-leiste")).toHaveAttribute("data-zustand", "gestoppt");
  const ja = d.roh("live.freigeben", {});
  await id("agent-freigabe-ja").click();
  expect((await ja).result?.gestoppt).toBe(false);
  await d.rufen("live.auftrag", { fertig: true });
});

test("Im Slicer öffnen: Datei-Menü → 3MF im Nutzerordner, im Testmodus startet kein Programm; Einstellung „OrcaSlicer (Standard)“", async () => {
  await id("menue-datei").click();
  await id("menue-eintrag-datei.imSlicer").click();
  await expect(meldung()).toContainText("Im Slicer geöffnet: Testmodus, nicht gestartet");
  await expect.poll(() => (existsSync(join(ordner, "an-slicer")) ? readdirSync(join(ordner, "an-slicer")).length : 0)).toBe(1);
  await einstellungen("allgemein");
  await expect(id("einst-slicer")).toHaveValue("orca");
  await expect(id("einst-slicer").locator("option:checked")).toHaveText("OrcaSlicer (Standard)");
  await id("einst-slicer").selectOption("eigen");
  await expect(id("einst-slicer-pfad")).toHaveText("noch keins gewählt");
  await expect(id("einst-slicer-waehlen")).toBeVisible();
  await id("einst-slicer").selectOption("orca");
  await id("einstellungen-zu").click();
});

test("Komma in Funktionen: das Feld sagt, dass max(1,5) zwei Argumente sind", async () => {
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Escape");
  await seite.keyboard.press("Space");
  await seite.keyboard.type("quader");
  await seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await ruhig();
  const feld = seite.locator(".befehlsleiste .feld input").first();
  await feld.click();
  await feld.fill("max(1,5)");
  await expect(seite.locator('[data-testid^="komma-"]').first()).toHaveText("max(1,5) = max(1; 5) – für 1,5 schreibe 1.5");
  await feld.fill("max(1,5; 2)");
  await expect(seite.locator('[data-testid^="komma-"]')).toHaveCount(0);
  await seite.keyboard.press("Escape");
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

test("Themen: eigene Farbwelt (anlegen, Grundton live, löschen), hell/dunkel folgt dem System, UI-Skalierung und Schriftgröße", async () => {
  await einstellungen("aussehen");
  await id("einst-eigen-neu").click();
  await expect.poll(() => seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("eigen");
  await expect(id("einst-eigen-editor")).toBeVisible();
  await id("einst-eigen-grundton").fill("#203040");
  await expect.poll(() => seite.evaluate(() => document.documentElement.style.getPropertyValue("--app"))).toBe("#203040");
  await id("einst-eigen-loeschen").click();
  await id("einst-eigen-loeschen-ja").click();
  await expect.poll(() => seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("lavendel");
  // System: an → im hellen System gilt „Hell“, im dunklen die gewählte
  await seite.emulateMedia({ colorScheme: "dark" });
  await id("einst-system").check({ force: true });
  await expect(id("einst-system-hell")).toHaveValue("hell");
  // 1.0-Review: auch die 3D-Fläche folgt dem Systemwechsel (Hintergrund Hell #dfe3e8, Lavendel #000000)
  const ecke = () => fw(seite, (f) => f.bildPunkt(2, 2)) as Promise<[number, number, number] | null>;
  const nah = (p: [number, number, number] | null, soll: [number, number, number]) => !!p && p.every((v, i) => Math.abs(v - soll[i]!) <= 6);
  await seite.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("hell");
  await expect.poll(async () => nah(await ecke(), [223, 227, 232]), { timeout: 10_000 }).toBe(true);
  await seite.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => seite.evaluate(() => document.documentElement.dataset.farbwelt)).toBe("lavendel");
  await expect.poll(async () => nah(await ecke(), [0, 0, 0]), { timeout: 10_000 }).toBe(true);
  await id("einst-system").uncheck({ force: true });
  // Größe
  await id("einst-skalierung-1.25").click();
  await expect.poll(() => seite.evaluate(() => window.innerWidth)).toBe(Math.round(1480 / 1.25));
  await id("einst-skalierung-1").click();
  await expect.poll(() => seite.evaluate(() => window.innerWidth)).toBe(1480);
  await id("einst-schrift-1.15").click();
  await expect.poll(() => seite.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--text-8").trim())).toBe("12.27px");
  await id("einst-schrift-1").click();
  await expect.poll(() => seite.evaluate(() => document.documentElement.style.getPropertyValue("--text-8"))).toBe("");
  await id("einstellungen-zu").click();
});

test("Esc schließt Menü, Kontextmenü, Befehlssuche, Einstellungen und „Über“; Tab zeigt einen Fokus-Ring", async () => {
  await seite.mouse.click(700, 400);
  // Menü
  await seite.keyboard.press("Alt");
  await expect(seite.locator(".m-liste")).toBeVisible();
  await seite.keyboard.press("Escape");
  await expect(seite.locator(".m-liste")).toHaveCount(0);
  // Befehlssuche
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("Space");
  await expect(seite.locator(".suche-eingabe")).toBeVisible();
  await seite.keyboard.press("Escape");
  await expect(seite.locator(".suche-eingabe")).toHaveCount(0);
  // Einstellungen + Fokus-Ring
  await einstellungen("allgemein");
  await seite.keyboard.press("Tab");
  await seite.keyboard.press("Tab");
  const ring = await seite.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body) return "kein Fokus";
    const s = getComputedStyle(e);
    const kasten = e.closest(".e-zahl, .feld");
    return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0 ? "ring" : kasten && getComputedStyle(kasten).borderColor !== "" ? "kasten" : `${e.tagName}: ${s.outlineStyle}`;
  });
  expect(["ring", "kasten"]).toContain(ring);
  await seite.keyboard.press("Escape");
  await expect(id("einstellungen")).toHaveCount(0);
  // Über
  await seite.mouse.click(700, 400);
  await seite.keyboard.press("Alt");
  await seite.keyboard.press("ArrowLeft"); // Hilfe (das letzte Menü)
  await id("menue-eintrag-ueber").click();
  await expect(id("ueber-fenster")).toBeVisible();
  await seite.keyboard.press("Escape");
  await expect(id("ueber-fenster")).toHaveCount(0);
});

test("1.0-Review: während der Einführung öffnet Alt kein Hauptmenü darunter; Enter schaltet nur die Tour weiter", async () => {
  await id("menue-hilfe").click();
  await id("menue-eintrag-hilfe.einfuehrung").click();
  const tour = id("tour");
  await expect(tour).toBeVisible();
  const erster = await tour.getAttribute("data-schritt");
  await seite.keyboard.press("Alt");
  await expect(seite.locator(".m-liste")).toHaveCount(0);
  await seite.keyboard.press("Enter");
  await expect(tour).not.toHaveAttribute("data-schritt", erster!);
  await expect(id("startfenster")).toHaveCount(0); // kein „Datei → Neu“ nebenbei
  await expect(seite.locator(".m-liste")).toHaveCount(0);
  await id("tour-ueberspringen").click();
  await expect(tour).toHaveCount(0);
});

test("1.0-Review: Rechtsklick auf ein anderes Objekt bei laufendem Werkzeug – Löschen und Duplizieren sind gesperrt (sie gälten der Auswahl)", async () => {
  await d.rufen("projekt.neu", { verwerfen: true });
  const a = await quader("A");
  const b = await quader("B", 40);
  await id(`outliner-${a}`).click();
  await seite.locator(".ansicht2-canvas").hover();
  await seite.keyboard.press("g"); // Verschieben läuft, A gewählt
  await expect.poll(async () => (await szene()).befehl).toBe("transform.verschieben");
  await id(`outliner-${b}`).click({ button: "right" });
  await expect(id("kontext-loeschen")).toHaveAttribute("aria-disabled", "true");
  await expect(id("kontext-duplizieren")).toHaveAttribute("aria-disabled", "true");
  await id("kontext-loeschen").click({ force: true });
  await seite.keyboard.press("Escape");
  await seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  expect((await szene()).objekte.map((o) => o.id).sort()).toEqual([a, b].sort());
});

test("1280 × 720: in allen vier Anordnungen (mit offenem Einstellungsfenster) keine abgeschnittenen Texte und nichts außerhalb des Fensters", async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 720));
  await seite.waitForFunction(() => window.innerWidth === 1280 && window.innerHeight === 720);
  const befund: Record<string, string[]> = {};
  const pruefen = () =>
    seite.evaluate(() => {
      const aus: string[] = [];
      for (const e of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
        const r = e.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || (e.children.length > 0 && !e.matches("button,a,span,label,h4,dt,dd"))) continue;
        const t = (e.textContent ?? "").trim();
        if (!t || getComputedStyle(e).visibility === "hidden") continue;
        const s = getComputedStyle(e);
        const absicht = s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none" && s.webkitLineClamp !== "";
        if (!absicht && e.scrollWidth > e.clientWidth + 1 && s.overflowX !== "visible") aus.push(`${e.className || e.tagName}: „${t.slice(0, 40)}“ (${e.scrollWidth} > ${e.clientWidth})`);
        // in einer rollbaren Leiste (overflow-x auto/scroll) ist es erreichbar – kein Abschneiden
        const rollbar = (() => {
          for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true;
          return false;
        })();
        if (r.right > window.innerWidth + 1 && !rollbar && !e.closest(".ansicht2, .speed-lines, [aria-hidden='true']")) aus.push(`${e.className || e.tagName}: „${t.slice(0, 40)}“ ragt rechts hinaus (${Math.round(r.right)})`);
      }
      return aus.slice(0, 20);
    });
  for (const a of ["werkstatt", "werkbank", "gefuehrt", "klassisch"]) {
    await seite.evaluate((a) => window.__fw!.anordnungSetzen(a), a);
    await seite.locator(`.app2[data-anordnung="${a}"]`).waitFor();
    await ruhig();
    const k = await pruefen();
    if (k.length) befund[a] = k;
  }
  await seite.evaluate(() => window.__fw!.anordnungSetzen("werkstatt"));
  for (const b of ["allgemein", "aussehen"] as const) {
    await einstellungen(b);
    const k = await pruefen();
    if (k.length) befund[`einstellungen-${b}`] = k;
  }
  await id("einstellungen-zu").click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1480, 900));
  expect(befund).toEqual({});
});
