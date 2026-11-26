// 0.95 Stempel-Maker: echte App, echte Tasten. Suche „Stempel“ → Text-Stempel mit der Testschrift (Schriftordner wie
// text.spec), Bild-Stempel aus einer echten PNG-Datei (Chromium dekodiert), Parameter ändern (Umschalt+E) mit Undo,
// dazu die Skript-Hilfe über den echten Fernsocket. Sollwerte analytisch (src/stempel/stempel.ts Kopf).
// FORMWERK_DIST=<eigener Build> npx playwright test -c e2e/playwright.config.ts e2e/stempel.spec.ts
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { FernClient } from "../src/fern/client.ts";
import { STEMPEL_SKRIPT } from "../src/stempel/skript.ts";
import { testTtf } from "../src/text/testschrift.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung, c: FernClient, ordner = "";
type Objekt = { id: string; art: string; name: string; erzeuger?: { art: string; parameter: Record<string, unknown> } };
type Szene = { objekte: Objekt[]; befehl: string | null; ansicht?: { vorschau: { anzahl: number } } };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig(60_000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const panel = () => s.seite.getByTestId("befehl-panel");
const objekt = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.objekt(id), id) as Promise<Objekt>;
const volumen = (id: string) => s.seite.evaluate((id) => window.__fwBearbeiten!.volumen(id), id);
const ECKE = (4 - Math.PI) * 4; // Rundecken R 2 der Platte

// Graustufen-PNG (8 Bit, Farbtyp 0) ohne Bibliothek
function png(breite: number, hoehe: number, ton: (i: number, j: number) => number): Buffer {
  const stueck = (typ: string, d: Buffer) => {
    const t = Buffer.concat([Buffer.from(typ, "ascii"), d]);
    const l = Buffer.alloc(4), k = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    k.writeUInt32BE(crc32(t));
    return Buffer.concat([l, t, k]);
  };
  const kopf = Buffer.alloc(13);
  kopf.writeUInt32BE(breite, 0);
  kopf.writeUInt32BE(hoehe, 4);
  kopf[8] = 8;
  kopf[9] = 0;
  const roh = Buffer.alloc((breite + 1) * hoehe);
  for (let j = 0; j < hoehe; j++) for (let i = 0; i < breite; i++) roh[j * (breite + 1) + 1 + i] = ton(i, j);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), stueck("IHDR", kopf), stueck("IDAT", deflateSync(roh)), stueck("IEND", Buffer.alloc(0))]);
}

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "formwerk-e2e-stempel-"));
  writeFileSync(join(ordner, "FormwerkTest.ttf"), testTtf({ familie: "Formwerk Test", stil: "Regular" }));
  // 100 × 50 px, schwarzer Block 40 × 20 px bei (10, 10): auf 50 mm Breite 0,5 mm je Pixel → Motiv 20 × 10 mm
  writeFileSync(join(ordner, "block.png"), png(100, 50, (i, j) => (i >= 10 && i < 50 && j >= 10 && j < 30 ? 0 : 255)));
  const socket = join(ordner, "fern.sock");
  const alt = { schrift: process.env.FORMWERK_SCHRIFTORDNER, fern: process.env.FORMWERK_FERN_SOCKET };
  process.env.FORMWERK_SCHRIFTORDNER = ordner;
  process.env.FORMWERK_FERN_SOCKET = socket;
  try {
    s = await appStarten();
  } finally {
    for (const [k, v] of [["FORMWERK_SCHRIFTORDNER", alt.schrift], ["FORMWERK_FERN_SOCKET", alt.fern]] as const) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await ruhig();
  c = await FernClient.verbinden({ socket, client: "stempel-e2e", cwd: ordner });
});
test.afterAll(async () => {
  c?.schliessen();
  await s?.beenden();
  if (ordner) rmSync(ordner, { recursive: true, force: true });
});

async function oeffnen() {
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("Stempel");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.stempel");
  await ruhig();
}
async function fertig() {
  await canvas().hover();
  for (let i = 0; i < 3 && (await szene()).befehl; i++) {
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
}

let textId = "";
test("Suche „Stempel“: Text „HI“ mit der Testschrift, Griff aus, Vorschau, ein Schritt – Volumen analytisch", async () => {
  await oeffnen();
  await expect(panel()).toBeVisible();
  await expect(panel()).toContainText("Formwerk Test Regular");
  const feld = s.seite.getByTestId("feld-text");
  await feld.click();
  await feld.press("Control+a");
  await feld.pressSequentially("HI", { delay: 5 });
  await feld.press("Enter");
  await ruhig();
  await s.seite.getByTestId("wahl-griff-ohne").click();
  await ruhig();
  // Leiste: Schrifthöhe ⇥ Relief ⏎
  await canvas().hover();
  await s.seite.keyboard.type("7");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("2");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect(s.seite.getByTestId("abgelehnt")).toHaveCount(0);
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl, { timeout: 30_000 }).toBe(1);
  expect((await szene()).objekte).toHaveLength(0);
  await expect(s.seite.getByTestId("befehl-info")).toContainText("gespiegelt");
  await s.seite.screenshot({ path: test.info().outputPath("stempel-text-vorschau.png") });
  await fertig();
  const [o] = (await szene()).objekte;
  textId = o.id;
  expect((await objekt(o.id)).erzeuger?.art).toBe("stempel");
  expect(o.name.startsWith("Stempel „HI“")).toBe(true);
  // H + I: 240 000 Einheiten² · (7/700)² = 24 mm²; Text 7,5 × 7 → Platte 13,5 × 13 × 3; Relief 2
  expect(await volumen(o.id)).toBeCloseTo((13.5 * 13 - ECKE) * 3 + 24 * 2, 4);
});

test("Umschalt+E: Relief 3 ändert dieselbe ID, Strg+Z nimmt es zurück", async () => {
  await s.seite.getByTestId(`outliner-${textId}`).click();
  await canvas().hover();
  await s.seite.keyboard.press("Shift+E");
  await expect.poll(async () => (await szene()).befehl).toBe("erzeuger.bearbeiten");
  await ruhig();
  await canvas().hover();
  await s.seite.keyboard.type("7");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("3");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await fertig();
  const os = (await szene()).objekte;
  expect(os.map((o) => o.id)).toEqual([textId]);
  expect((await objekt(textId)).erzeuger?.parameter.relief).toBe(3);
  expect(await volumen(textId)).toBeCloseTo((13.5 * 13 - ECKE) * 3 + 24 * 3, 4);
  await canvas().hover();
  await s.seite.keyboard.press("Control+z");
  await ruhig();
  // Regler-Redo: direkt nach dem Anlegen ersetzt das Nachjustieren den Schritt – dann nimmt Strg+Z beides zurück
  const nach = (await szene()).objekte;
  if (nach.length) expect(await volumen(textId)).toBeCloseTo((13.5 * 13 - ECKE) * 3 + 24 * 2, 4);
  await s.seite.keyboard.press("Control+Shift+z");
  await ruhig();
  expect((await objekt(textId)).erzeuger?.parameter.relief).toBe(3);
});

test("Bild-Stempel aus einer PNG-Datei: Motiv Bild, Pfad im Panel, „Wählen …“ da – Fläche mit Eckschnitten analytisch", async () => {
  await c.aufruf("projekt.neu", { verwerfen: true });
  await ruhig();
  await oeffnen();
  await s.seite.getByTestId("wahl-quelle-bild").click();
  await ruhig();
  await expect(s.seite.getByTestId("waehlen-bild")).toBeVisible();
  const bild = s.seite.getByTestId("feld-bild");
  await bild.fill(join(ordner, "block.png"));
  await bild.press("Enter");
  await ruhig();
  await s.seite.getByTestId("wahl-griff-ohne").click();
  await ruhig();
  await canvas().hover();
  await s.seite.keyboard.type("50");
  await s.seite.keyboard.press("Tab");
  await s.seite.keyboard.type("2");
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect(s.seite.getByTestId("abgelehnt")).toHaveCount(0);
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl, { timeout: 30_000 }).toBe(1);
  await s.seite.screenshot({ path: test.info().outputPath("stempel-bild-vorschau.png") });
  await fertig();
  const [o] = (await szene()).objekte;
  expect(o.name.startsWith("Stempel „block.png“")).toBe(true);
  // Block 40 × 20 px à 0,5 mm, vier Ecken je ⅛ px² abgeschnitten (Marching Squares): (800 − ½) · 0,25 mm²
  expect(await volumen(o.id)).toBeCloseTo((26 * 16 - ECKE) * 3 + (800 - 0.5) * 0.25 * 2, 3);
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});

test("Die selbst gewählte Datei bleibt gemerkt: nach einem Neuladen der Oberfläche liest der Stempel block.png auch per Fern – eine nie gewählte Datei lehnt er mit vollem Pfad und dem Weg zur Freigabe ab", async () => {
  test.setTimeout(90_000);
  // Neuladen: Zwischenspeicher und alles, was die Oberfläche in dieser Sitzung weiß, sind weg – der Speicher der App
  // (dort liegen auch die Einstellungen) bleibt
  await s.seite.reload();
  await s.seite.waitForFunction(() => window.__fw !== undefined, null, { timeout: 30_000 });
  await expect.poll(async () => ((await c.aufruf("hallo")) as { bereit?: boolean }).bereit, { timeout: 45_000 }).toBe(true);
  await ruhig();
  await c.aufruf("projekt.neu", { verwerfen: true });
  const antworten = (pfad: string) => ["quelle=bild", `bild=${pfad}`, "griff=ohne", "50 2", "fertig"];
  const r = await c.aufruf("befehl.ausfuehren", { id: "erzeuger.stempel", antworten: antworten(join(ordner, "block.png")) });
  expect(r.neu).toHaveLength(1);
  const fremd = join(ordner, "fremd.png");
  writeFileSync(fremd, png(100, 50, (i) => (i < 50 ? 0 : 255)));
  const grund = await c.aufruf("befehl.ausfuehren", { id: "erzeuger.stempel", antworten: antworten(fremd) }).then(() => "angenommen", (e: unknown) => String((e as Error)?.message ?? e));
  expect(grund).toContain(`„${fremd}“ nicht gelesen`);
  expect(grund).toContain("Motiv „Bild“, bei „Bild“ auf „Wählen …“");
  expect((await szene()).objekte).toHaveLength(1);
});

for (const [nr, b] of STEMPEL_SKRIPT.beispiele.entries())
  test(`Skript-Beispiel ${nr + 1} über den echten Fernsocket: ${b.ergebnis}`, async () => {
    await c.aufruf("projekt.neu", { verwerfen: true });
    const r = await c.aufruf("befehl.ausfuehren", { id: "erzeuger.stempel", antworten: b.antworten });
    expect(r.neu).toHaveLength(1);
    expect(await volumen(r.neu[0])).toBeCloseTo(b.erwartet!.volumen!, 2);
  });
