// Bild-Relief (BR v1, Paket W2-8) in der echten App: Befehlssuche „hueforge“ → Dialog (im Testmodus: keiner) → Pfad eines
// echten PNGs ins Feld „Bild“ (Hauptprozess liest über datei-lesen, createImageBitmap dekodiert) → Panel mit Abschnitten,
// eigene Vorschau zeichnet (Dreiecke > 0, Draufsicht umschaltbar), Wechselhöhe wie eingegeben (F13: kein Schichtraster,
// 0,83 bleibt 0,83) → Enter schreibt 3MF + STL (Testmodus: in den Test-Nutzerordner); das 3MF trägt kein Ereignis, die
// Meldung nennt „Farbwechsel bei Z 0,83 mm – im Slicer setzen“. Das PNG baut ein kleiner Encoder hier (Verlauf 64 × 16).
// Privater Build (mit den Patch-Zeilen für Katalog/start.tsx/App2.tsx):
//   npx vite build --outDir /tmp/…/dist-x && FORMWERK_DIST=/tmp/…/dist-x npx playwright test -c e2e/playwright.config.ts e2e/relief.spec.ts
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
let ordner: string;

// PNG (Graustufen, 8 Bit) aus einer Tonfunktion 0 … 255
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function png(breite: number, hoehe: number, ton: (x: number, y: number) => number): Buffer {
  const stueck = (typ: string, daten: Uint8Array) => {
    const kopf = Buffer.alloc(8);
    kopf.writeUInt32BE(daten.length, 0);
    kopf.write(typ, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([kopf.subarray(4), daten])), 0);
    return Buffer.concat([kopf, daten, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(breite, 0);
  ihdr.writeUInt32BE(hoehe, 4);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8 Bit, Graustufen
  const roh = Buffer.alloc((breite + 1) * hoehe);
  for (let y = 0; y < hoehe; y++) for (let x = 0; x < breite; x++) roh[y * (breite + 1) + 1 + x] = ton(x, y);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), stueck("IHDR", ihdr), stueck("IDAT", deflateSync(roh)), stueck("IEND", new Uint8Array(0))]);
}

test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "relief-e2e-"));
  writeFileSync(join(ordner, "verlauf.png"), png(64, 16, (x) => Math.round((x / 63) * 255)));
  s = await appStarten();
  await fw(s.seite, (f) => f.untaetig(60_000));
});
test.afterAll(async () => {
  await s?.beenden();
  rmSync(ordner, { recursive: true, force: true });
});

const panel = () => s.seite.getByTestId("befehl-panel");
const info = () => s.seite.getByTestId("befehl-info");
async function feldSetzen(id: string, wert: string) {
  const f = s.seite.getByTestId(`feld-${id}`);
  await f.click();
  await f.fill(wert);
  await f.press("Enter");
}

test("Befehlssuche „hueforge“ startet das Bild-Relief, Panel mit Abschnitten, Bild per Pfad, Vorschau zeichnet", async () => {
  await s.seite.keyboard.press(" ");
  await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
  await s.seite.keyboard.type("hueforge");
  await s.seite.keyboard.press("Enter");
  await expect(s.seite.getByTestId("hinweis")).toContainText("Bild-Relief");
  for (const a of ["Bild", "Maße", "Filament", "Auflösung"]) await expect(panel().getByTestId(`abschnitt-${a}`)).toBeVisible();
  await expect(panel().getByTestId("wahl-modus-sw")).toHaveAttribute("aria-pressed", "true");
  await expect(s.seite.getByTestId("relief-vorschau")).toHaveCount(0); // noch kein Bild
  // falscher Pfad: Grund aus dem Hauptprozess, der Befehl läuft weiter
  await feldSetzen("bild", join(ordner, "fehlt.png"));
  await expect(s.seite.getByTestId("abgelehnt")).toContainText("existiert nicht");
  await feldSetzen("bild", join(ordner, "verlauf.png"));
  await expect(info()).toContainText("verlauf.png · 64 × 16 px");
  const vorschau = s.seite.getByTestId("relief-vorschau");
  await expect(vorschau).toBeVisible();
  await expect.poll(async () => Number((await vorschau.locator("canvas").getAttribute("data-dreiecke")) ?? 0), { timeout: 15_000 }).toBeGreaterThan(1000);
  await expect(s.seite.getByTestId("relief-vorschau-stand")).toContainText("Dreiecke");
});

test("Maße: Breite 64 → Höhe 16; Wechselhöhe folgt der Basis (0,6), 0,83 bleibt 0,83 (kein Schichtraster); Draufsicht; Info nennt den Farbwechsel", async () => {
  await feldSetzen("breite", "64");
  await expect(s.seite.getByTestId("feld-hoehe")).toHaveValue("16");
  await expect(s.seite.getByTestId("feld-wechsel")).toHaveValue("0,6"); // leer = Basis 0,6
  await feldSetzen("wechsel", "0,83");
  await expect(s.seite.getByTestId("feld-wechsel")).toHaveValue("0,83");
  await expect(info()).not.toContainText("gerastert");
  await expect(info()).not.toContainText("M600");
  await expect(info()).toContainText("bis Z 0,83");
  await s.seite.getByTestId("relief-ansicht-oben").click();
  await expect(s.seite.getByTestId("relief-ansicht-oben")).toHaveAttribute("aria-pressed", "true");
  await expect(s.seite.getByTestId("relief-vorschau-stand")).toContainText("Dreiecke");
  await s.seite.getByTestId("relief-vorschau").screenshot({ path: test.info().outputPath("relief-draufsicht.png") });
  await s.seite.getByTestId("relief-ansicht-3d").click();
  await expect(s.seite.getByTestId("relief-vorschau-stand")).toContainText("Dreiecke");
  await s.seite.screenshot({ path: test.info().outputPath("relief-fenster.png") });
});

test("Enter schreibt 3MF (ohne Ereignis, F13) und STL in den Nutzerordner, Meldung „Farbwechsel bei Z 0,83 mm – im Slicer setzen“; keine Seitenfehler", async () => {
  await s.seite.keyboard.press("Enter");
  await expect(s.seite.getByTestId("relief-vorschau")).toHaveCount(0);
  await expect(s.seite.locator(".meldung2")).toContainText("Relief gespeichert");
  await expect(s.seite.locator(".meldung2")).toContainText("Farbwechsel bei Z 0,83 mm – im Slicer setzen (dann Weiß)");
  const daten = await s.app.evaluate(({ app }) => app.getPath("userData"));
  const datei = join(daten, "verlauf-relief.3mf");
  await expect.poll(() => existsSync(datei)).toBe(true);
  const zip = unzipSync(readFileSync(datei));
  expect(Object.keys(zip).some((n) => /custom_gcode|^Metadata\//.test(n))).toBe(false);
  const stl = readFileSync(join(daten, "verlauf-relief.stl"));
  const dreiecke = stl.readUInt32LE(80);
  expect(stl.length).toBe(84 + 50 * dreiecke);
  expect(strFromU8(zip["3D/3dmodel.model"]).match(/<triangle /g)?.length).toBe(dreiecke);
  expect(await fw(s.seite, (f) => f.fehler)).toEqual([]);
});
