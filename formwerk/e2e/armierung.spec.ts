// F9 Armierung in der echten App (Stufe 2, F09 §tests „E2E Stufe 2“): drei Quader per Skript, Strg+A, Leertaste
// „armierung“ → Hinweis „Kanal Ø 8,6 · 3 Teile · 2 Fugen“ (offen, Startwerte), Vorschau (Kanalrohr), p → liegend 8,5,
// d → nächster Stab ohne Neustart, Enter = ein Schritt mit Platzhalter, Strg+Z zurück, Esc ohne Schritt; Netzkörper per
// Oberfläche; die Hilfe-Beispiele über den echten Fernsocket.
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/armierung.spec.ts
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FernClient } from "../src/fern/client.ts";
import { ARMIERUNG_SKRIPT } from "../src/werkzeuge/armierung-skript.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung, c: FernClient, ordner: string;
type Obj = { id: string; name: string; art: string; handle: number | null };
type Szene = { objekte: Obj[]; befehl: string | null; hinweis: string | null; auswahl: { objekte: string[] }; ansicht?: { vorschau: { anzahl: number }; netzkoerper?: { id: string; dreiecke: number }[] } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
async function suchen(text: string) {
  await canvas().hover();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(text);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("druck.armierung");
}
const hinweis = async () => (await szene()).hinweis ?? "";

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "fw-armierung-e2e-"));
  const socket = join(ordner, "fern.sock"), alt = process.env.FORMWERK_FERN_SOCKET;
  process.env.FORMWERK_FERN_SOCKET = socket;
  try {
    s = await appStarten();
  } finally {
    if (alt === undefined) delete process.env.FORMWERK_FERN_SOCKET;
    else process.env.FORMWERK_FERN_SOCKET = alt;
  }
  await ruhig();
  c = await FernClient.verbinden({ socket, client: "armierung-e2e", cwd: ordner });
});
test.afterAll(async () => {
  c?.schliessen();
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

test("Drei Quader: Strg+A, Suche „armierung“, Hinweis, Vorschau, p/d ohne Neustart, Enter = ein Schritt, Strg+Z, Esc", async () => {
  const ids: string[] = [];
  for (const x of [0, 100, 200]) ids.push((await c.aufruf("befehl.ausfuehren", { id: "koerper.quader", antworten: [`@${x},0,0`, "100 40", "40"] })).neu[0]);
  await ruhig();
  await canvas().hover();
  await s.seite.keyboard.press("Home");
  await s.seite.keyboard.press("Control+a");
  await expect.poll(async () => (await szene()).auswahl.objekte.length).toBe(3);
  await suchen("armierung");
  await expect.poll(hinweis, { timeout: 30_000 }).toContain("Kanal Ø 8,6 · 3 Teile · 2 Fugen");
  await ruhig();
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl ?? 0, { timeout: 30_000 }).toBe(1);
  await expect(s.seite.getByTestId("befehl-info")).toContainText("8 + 0,2 + 2·0,2 = 8,6");
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Startwerte");
  await s.seite.screenshot({ path: test.info().outputPath("armierung-vorschau.png") });
  // p → liegend: Tropfen, Ø 8,5
  await canvas().hover();
  await s.seite.keyboard.press("p");
  await expect.poll(hinweis, { timeout: 30_000 }).toContain("Kanal Ø 8,5 ·");
  // d → nächster Stab (CFK Ø10): 10 + 0,1 + 0,4 – die Info folgt ohne Neustart
  await s.seite.keyboard.press("d");
  await expect.poll(hinweis, { timeout: 30_000 }).toContain("Kanal Ø 10,5 ·");
  await s.seite.keyboard.press("Shift+d"); // zurück zu CFK Ø8
  await expect.poll(hinweis, { timeout: 30_000 }).toContain("Kanal Ø 8,5 ·");
  const vorher = (await szene()).objekte.length;
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl, { timeout: 60_000 }).toBeNull();
  await ruhig();
  const nach = await szene();
  expect(nach.objekte.length).toBe(vorher + 1);
  expect(nach.objekte.some((o) => /^Stab CFK Ø8 × \d+ mm$/.test(o.name))).toBe(true);
  for (const id of ids) expect(await volumen(id)).toBeLessThan(160_000 - 1000);
  // Strg+Z: alles zurück
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte.length).toBe(vorher);
  for (const id of ids) expect(await volumen(id)).toBeCloseTo(160_000, 3);
  // Esc bricht ohne Schritt ab
  await canvas().hover();
  await s.seite.keyboard.press("Control+a");
  await suchen("armierung");
  await expect.poll(hinweis, { timeout: 30_000 }).toContain("Kanal Ø");
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  expect((await szene()).objekte.length).toBe(vorher);
  expect((await szene()).ansicht?.vorschau.anzahl ?? 0).toBe(0);
  for (const id of ids) expect(await volumen(id)).toBeCloseTo(160_000, 3);
});

test("Netzkörper per Oberfläche: Kanal durch zwei Netze, ein Schritt, Strg+Z", async () => {
  await c.aufruf("projekt.neu", { verwerfen: true });
  const box = (x0: number) => {
    const e = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => [b & 1 ? x0 + 100 : x0, b & 2 ? 40 : 0, b & 4 ? 40 : 0]);
    const t = [[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]];
    return t.flatMap((d) => d.flatMap((i) => e[i]));
  };
  const a = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Netz A", new Float32Array(p)), box(0));
  const b = await s.seite.evaluate((p) => window.__fwNetz!.anlegen("Netz B", new Float32Array(p)), box(100));
  await ruhig();
  await s.seite.evaluate((ids) => window.__fwNetz!.waehlen(ids), [a, b]);
  await suchen("stabkanal");
  await expect.poll(hinweis, { timeout: 30_000 }).toContain("2 Teile · 1 Fuge");
  await canvas().hover();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl, { timeout: 60_000 }).toBeNull();
  await ruhig();
  const netz = (await szene()).ansicht?.netzkoerper ?? [];
  for (const id of [a, b]) expect(netz.find((x) => x.id === id)?.dreiecke ?? 0).toBeGreaterThan(12);
  expect((await szene()).objekte.filter((o) => o.art === "koerper").length).toBe(1); // der Platzhalter
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  expect((await szene()).objekte.length).toBe(2);
  await expect.poll(async () => ((await szene()).ansicht?.netzkoerper ?? []).map((x) => x.dreiecke)).toEqual([12, 12]);
});

for (const [nr, e] of ARMIERUNG_SKRIPT.beispiele.entries())
  test(`Hilfe-Beispiel ${nr + 1} über den echten Fernsocket`, async () => {
    await c.aufruf("projekt.neu", { verwerfen: true });
    let gewaehlt: string[] = [];
    for (const a of e.aufbau ?? []) {
      const r = await c.aufruf("befehl.ausfuehren", { id: a.id, antworten: a.antworten, ...(a.auswahl && { auswahl: a.auswahl }) });
      gewaehlt = [...gewaehlt.filter((x) => !r.entfernt.includes(x)), ...[...r.neu, ...r.geaendert].filter((x: string) => !gewaehlt.includes(x))];
    }
    const r = await c.aufruf("befehl.ausfuehren", { id: "druck.armierung", antworten: e.antworten, auswahl: { objekte: gewaehlt } });
    expect(r.status).toBe("fertig");
    expect(r.neu).toHaveLength(e.erwartet!.neu!);
    expect(r.geaendert).toHaveLength(e.erwartet!.geaendert!);
  });
