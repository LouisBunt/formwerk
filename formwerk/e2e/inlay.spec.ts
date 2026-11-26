// Steck-Inlays: echter Befehl, echte Mehrteilvorschau, Seitenfelder, Übernahme/Undo und Bearbeiten. Seit 0.8.6 (druckerfrei):
// Fuge je Seite 0,15 (Sitz kleb), Tiefe 1 und Überstand wie eingegeben, ohne Drucker/Profile/Material, ohne Spielreihe.
// Sollwerte analytisch: Kontur 20 × 10, Tasche außen um 0,075 versetzt (runde Ecken: A + U·r + πr²), Einleger innen um
// 0,075 (eckig: (20 − 0,15)·(10 − 0,15)), Grundkörper 40 × 40 × 9,95 = 15 920.
// FORMWERK_DIST=<eigener Build> npx playwright test -c e2e/playwright.config.ts e2e/inlay.spec.ts
import { expect, test } from "@playwright/test";
import type { Ebene } from "../src/kern2/protokoll.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Objekt = { id: string; art: string; name: string; handle?: number; platzierung: number[] };
type Szene = { objekte: Objekt[]; befehl: string | null; hinweis: string | null; ansicht?: { vorschau: { anzahl: number; ausgeblendet: string[] } } };
type Koerper = Objekt & { basisHandle?: number; merkmale?: { id: string; art: string; parameter: Record<string, unknown> }[]; erzeuger?: { art: string; parameter: Record<string, unknown> }; farbe?: unknown };
const TASCHE = 200 + 60 * 0.075 + Math.PI * 0.075 ** 2; // 204,5177 mm²
const EINLEGER = 19.85 * 9.85; // 195,5225 mm²
const GRUND = 15920 - TASCHE * 1; // Tiefe 1
const szene = () => fw(s.seite, f => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, f => f.untaetig(60_000));
const objekt = (id: string) => s.seite.evaluate(id => window.__fwBearbeiten!.objekt(id), id) as Promise<Koerper | null>;
const volumen = (id: string) => s.seite.evaluate(id => window.__fwBearbeiten!.volumen(id), id);
// hover({ force: true }): ein Maß-Etikett kann mitten über der Leinwand liegen – es geht nur um den Tastaturfokus
const canvas = () => s.seite.locator(".ansicht2-canvas");
const einleger = async () => {
  const os = await szene();
  for (const o of os.objekte) if ((await objekt(o.id))?.erzeuger?.art === "inlay") return o;
  return null;
};

async function aufbau() {
  const r = await s.seite.evaluate(() => window.__fwBearbeiten!.aufbau(async (k, h) => {
    const basis = (await k.kern.anfrage("primitiv", { def: { art: "quader", ecke: [-20, -20, 0], groesse: [40, 40, 9.95] } })).koerper;
    k.belegen(basis);
    const ebene: Ebene = { ursprung: [0, 0, 9.95], normale: [0, 0, 1], xRichtung: [1, 0, 0] };
    const kurve = (await k.kern.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[-10, -5, 9.95], [10, -5, 9.95], [10, 5, 9.95], [-10, 5, 9.95]] } })).kurve;
    k.belegen(kurve);
    let sz = h.mitObjekt(k.zustand().szene, { id: "inlay-grund", art: "koerper", name: "Inlay-Grund", handle: basis, platzierung: [...h.EINS], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] });
    sz = h.mitObjekt(sz, { id: "inlay-region", art: "kurve", name: "Inlay-Kontur", handle: kurve, ebene, platzierung: [...h.EINS], sichtbar: true, gesperrt: false });
    k.uebernehmen("Inlay-Testaufbau", { szene: sz, auswahl: { objekte: ["inlay-region"], teile: [] } });
  }));
  expect(r.status).toBe("fertig");
  await ruhig();
  await canvas().hover({ force: true });
  await s.seite.keyboard.press("Home");
}
async function starten() {
  await canvas().hover({ force: true });
  await s.seite.keyboard.press("i");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.inlay");
  await expect(s.seite.getByTestId("befehl-panel")).toBeVisible();
}
async function fertig() {
  await canvas().hover({ force: true });
  // Die Hauptfrage nimmt Werte zunächst als Vorschau an; unverändertes Enter übernimmt.
  for (let i = 0; i < 3 && (await szene()).befehl; i++) {
    await s.seite.keyboard.press("Enter");
    await ruhig();
  }
  await expect.poll(async () => (await szene()).befehl).toBeNull();
}

test.beforeAll(async () => { s = await appStarten(); await ruhig(); await aufbau(); });
test.afterAll(async () => { await s?.beenden(); });

test("I: ausgewählte Region öffnet Inlay mit Seitenfeldern und echter Körpervorschau", async () => {
  await starten();
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  expect((await szene()).ansicht!.vorschau.ausgeblendet).toContain("inlay-grund");
  // Vorschau hat die persistente Szene noch nicht verändert.
  expect((await szene()).objekte).toHaveLength(2);
  expect(await volumen("inlay-grund")).toBeCloseTo(15920, 4);
  expect((await objekt("inlay-grund"))!.basisHandle).toBeUndefined();
  await expect(s.seite.getByTestId("befehl-info")).toContainText(/0,15 mm · kleb · Startwert/);
  await expect(s.seite.getByTestId("befehl-info")).toContainText("Tasche 1 · Inlay 1 · Überstand 0 mm");
  await expect(s.seite.getByTestId("feld-Tiefe")).toBeVisible();
  // Sitz, Farbe und Spalt (Abschnitt „Passung“) – keine Drucker, Profile oder Materialien mehr
  const panel = s.seite.getByTestId("befehl-panel");
  const klappe = s.seite.getByTestId("abschnitt-klappe-Passung"); // eingeklappt – aufklappen zeigt Sitz und Spalt
  await expect(klappe).toHaveAttribute("aria-expanded", "false");
  await klappe.click();
  for (const text of [/Sitz/i, /Spalt je Seite/i, /Farbe/i, /Passung/i]) await expect(panel).toContainText(text);
  for (const text of [/Drucker/i, /Profil/i, /Material/i]) await expect(panel).not.toContainText(text);
  await s.seite.screenshot({ path: test.info().outputPath("inlay-vorschau.png") });
});

let inlayId = "";
test("Übernehmen erzeugt Merkmal mit Basis und farbigen Einleger; Strg+Z nimmt alles in einem Schritt zurück", async () => {
  await fertig();
  const neu = await einleger(); expect(neu).not.toBeNull(); inlayId = neu!.id;
  expect((await szene()).objekte).toHaveLength(3);
  const grund = (await objekt("inlay-grund"))!;
  expect(grund.basisHandle).toBeGreaterThan(0);
  expect(grund.merkmale).toHaveLength(1); expect(grund.merkmale![0].art).toBe("inlay-tasche");
  const insert = (await objekt(inlayId))!;
  expect(insert.platzierung).toEqual(grund.platzierung);
  expect(Object.hasOwn(insert, "drucker") || Object.hasOwn(insert, "material")).toBe(false);
  expect(await volumen("inlay-grund")).toBeCloseTo(GRUND, 2);
  expect(await volumen(inlayId)).toBeCloseTo(EINLEGER * 1, 2);
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Control+z"); await ruhig();
  expect(await einleger()).toBeNull();
  expect((await szene()).objekte).toHaveLength(2);
  expect(await volumen("inlay-grund")).toBeCloseTo(15920, 4);
  expect((await objekt("inlay-grund"))!.merkmale).toBeUndefined();
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl).toBe(0);
  await s.seite.keyboard.press("Control+Shift+z"); await ruhig();
  expect(await einleger()).not.toBeNull();
});

test("Umschalt+E öffnet gespeicherte Inlay-Parameter; Überstand +0,5 ändert Basis-Abzug und Einleger gemeinsam", async () => {
  const i = (await einleger())!; inlayId = i.id;
  await s.seite.getByTestId(`outliner-${i.id}`).click();
  await expect(s.seite.getByTestId("parameter-aendern")).toBeEnabled();
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Shift+E");
  await expect.poll(async () => (await szene()).befehl).not.toBeNull();
  const feld = s.seite.getByTestId("feld-Überstand");
  await expect(feld).toBeVisible(); await feld.fill("0,5"); await feld.press("Enter"); await ruhig();
  await expect.poll(async () => (await szene()).ansicht?.vorschau.anzahl, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await fertig();
  const neu = (await einleger())!;
  expect(await volumen(neu.id)).toBeCloseTo(EINLEGER * 1.5, 2);
  expect(await volumen("inlay-grund")).toBeCloseTo(GRUND, 2);
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Control+z"); await ruhig();
  expect(await volumen((await einleger())!.id)).toBeCloseTo(EINLEGER * 1, 2);
});

test("Schnelle Parameteränderungen, dann Esc: keine späte Vorschau, keine Änderung und keine Handle-Lecks", async () => {
  const i = (await einleger())!;
  await s.seite.getByTestId(`outliner-${i.id}`).click();
  const vorher = (await szene()).objekte;
  await ruhig();
  const handles = () => s.seite.evaluate(async () => (await window.__fw!.kern!.anfrage("status", {})).handles);
  const h0 = await handles();
  await canvas().hover({ force: true }); await s.seite.keyboard.press("i");
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.inlay");
  const feld = s.seite.getByTestId("feld-Überstand");
  for (const wert of ["0,1", "0,3", "0,7"]) { await feld.fill(wert); await feld.press("Tab"); }
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  // Zweck: „nach Esc kommt keine späte Vorschau mehr“. Die Vorschau ist um 300 ms entprellt, das Beobachtungsfenster muss länger sein, sonst käme eine verspätete erst nach der Prüfung
  await ruhig(); await s.seite.waitForTimeout(500); await ruhig();
  expect((await szene()).objekte).toEqual(vorher);
  expect((await szene()).ansicht?.vorschau.anzahl).toBe(0);
  expect((await szene()).ansicht?.vorschau.ausgeblendet).toEqual([]);
  await expect.poll(handles, { timeout: 10_000 }).toBeLessThanOrEqual(h0);
  expect(await fw(s.seite, f => f.fehler)).toEqual([]);
});

test("Unmittelbar nach dem Erzeugen: Umschalt+E ersetzt den letzten Schritt, einmal Undo entfernt Tasche und Inlay", async () => {
  await s.beenden();
  s = await appStarten();
  await ruhig(); await aufbau(); await starten(); await fertig();
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Shift+E");
  const feld = s.seite.getByTestId("feld-Überstand");
  await expect(feld).toBeVisible(); await feld.fill("0,5"); await feld.press("Enter");
  await fertig();
  expect(await volumen((await einleger())!.id)).toBeCloseTo(EINLEGER * 1.5, 2);
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Control+z"); await ruhig();
  expect(await einleger()).toBeNull();
  expect((await objekt("inlay-grund"))!.merkmale).toBeUndefined();
  expect(await volumen("inlay-grund")).toBeCloseTo(15920, 4);
  expect(await fw(s.seite, f => f.fehler)).toEqual([]);
});

test("Keine Inlay-Spielreihe; Sitz klemm setzt die Fuge auf 0,1 (danach frei änderbar)", async () => {
  // eigener Aufbau mit Inlay: der Test davor nimmt seines mit Strg+Z zurück
  await s.beenden();
  s = await appStarten();
  await ruhig(); await aufbau(); await starten(); await fertig();
  expect(await einleger()).not.toBeNull();
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("Inlay-Spielreihe");
  await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
  await expect(s.seite.getByTestId("befehlssuche").locator(".suche-zeile", { hasText: "Inlay-Spielreihe" })).toHaveCount(0);
  await s.seite.keyboard.press("Escape");
  const i = (await einleger())!;
  await s.seite.getByTestId(`outliner-${i.id}`).click();
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Shift+E");
  await expect.poll(async () => (await szene()).befehl).not.toBeNull();
  const klappe = s.seite.getByTestId("abschnitt-klappe-Passung"); // Sitz und Spalt stehen im eingeklappten Abschnitt
  if ((await klappe.getAttribute("aria-expanded")) !== "true") await klappe.click();
  const liste = s.seite.getByTestId("liste-sitz"); // kompakte Gruppe: erst die Liste öffnen
  if (await liste.count()) await liste.click();
  await s.seite.getByTestId("wahl-sitz-klemm").click(); await ruhig();
  await expect(s.seite.getByTestId("befehl-info")).toContainText(/0,1 mm · klemm · Startwert/);
  await canvas().hover({ force: true }); await s.seite.keyboard.press("Escape"); await ruhig();
  expect(await fw(s.seite, f => f.fehler)).toEqual([]);
});
