// Magnettaschen: echte Oberfläche, Bearbeiten, 3MF mit Pausen-Hinweis (keine Pause in der Datei) und die ausführbaren
// Hilfe-Beispiele. Startwerte 8×3 eingeschlossen: Tasche Ø 8,3 × 3,4, Decke 0,4 → Pause bei Z 9,6 (Platte 10).
import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { FernClient } from "../src/fern/client.ts";
import { appStarten, fw, type Sitzung } from "./app.ts";
import { MAGNET_SKRIPT } from "../src/erzeuger/magnet/skript.ts";
test.describe.configure({ mode: "serial" });
let s: Sitzung, c: FernClient, ordner: string;
type Obj = { id: string; name: string; art: string; handle: number; erzeuger?: { art: string; parameter: Record<string, unknown> }; einlagen?: { eingeschlossen: boolean }[] };
type Szene = { objekte: Obj[]; befehl: string | null; ansicht?: { vorschau: { anzahl: number; ausgeblendet: string[] } } };
const szene = () => fw(s.seite, f => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, f => f.untaetig(60000));
const canvas = () => s.seite.locator(".ansicht2-canvas");
const objekt = (id: string) => s.seite.evaluate(id => window.__fwBearbeiten!.objekt(id), id) as Promise<Obj>;
const volumen = (id: string) => s.seite.evaluate(id => window.__fwBearbeiten!.volumen(id), id);
async function fertig() { await canvas().hover(); await s.seite.keyboard.press("Enter"); await expect.poll(async () => (await szene()).befehl).toBeNull(); await ruhig(); }
test.beforeAll(async () => {
  ordner = mkdtempSync(join(tmpdir(), "fw-magnet-e2e-")); const socket=join(ordner,"fern.sock"),alt=process.env.FORMWERK_FERN_SOCKET; process.env.FORMWERK_FERN_SOCKET=socket;
  try { s=await appStarten(); } finally { if(alt===undefined)delete process.env.FORMWERK_FERN_SOCKET;else process.env.FORMWERK_FERN_SOCKET=alt; }
  await ruhig(); c=await FernClient.verbinden({socket,client:"magnet-e2e",cwd:ordner});
});
test.afterAll(async () => { c?.schliessen(); await s?.beenden(); if(ordner)rmSync(ordner,{recursive:true,force:true}); });
let id="";
test("Suche, Ecken, echte Taschenvorschau, Seitenregler und ein Undo-Schritt", async () => {
  const r=await c.aufruf("befehl.ausfuehren",{id:"koerper.quader",antworten:["@0,0,0","40 40","10"]}); id=r.neu[0];
  await canvas().hover();await s.seite.keyboard.press("Home");await s.seite.keyboard.press("Space");await s.seite.keyboard.type("Magnettaschen");await s.seite.keyboard.press("Enter");
  await expect.poll(async()=>(await szene()).befehl).toBe("druck.magnet");
  await expect(s.seite.getByTestId("befehl-panel")).not.toContainText("Slicer-Profil");
  await expect(s.seite.getByTestId("abschnitt-klappe-Passung")).toHaveAttribute("aria-expanded", "false"); // Spiel, Luft, Decke eingeklappt
  await s.seite.getByRole("button",{name:"Ecken",exact:true}).click();
  // Ansicht Oben per Tastenkürzel: die Leiste des Fern-Clients verdeckt den Knopf, bis sie nach etwa 20 s Ruhe schmal wird – darauf zu warten kostete die halbe Laufzeit und riss bei einem Rechner unter Last die Frist des Klicks
  await canvas().hover(); await s.seite.keyboard.press("Control+7"); await ruhig();
  const p=await s.seite.evaluate(()=>window.__fw!.welt2bild([20,20,10]));expect(p).not.toBeNull();await s.seite.keyboard.down("Control");await s.seite.mouse.click(p!.x,p!.y);await s.seite.keyboard.up("Control");
  await expect.poll(async()=>(await szene()).ansicht?.vorschau.anzahl,{timeout:30000}).toBe(1);
  expect((await szene()).ansicht!.vorschau.ausgeblendet).toContain(id);expect(await volumen(id)).toBeCloseTo(16000,4);
  await expect(s.seite.getByTestId("befehl-info")).toContainText(/Ø8,3 \(Magnet 8 \+ Spiel 0,3\) × 3,4/);
  await expect(s.seite.getByTestId("befehl-info")).toContainText(/bei Z 9,6 = Oberkante Tasche .* im Slicer setzen/);
  await expect(s.seite.getByTestId("befehl-info")).not.toContainText(/Klipper|Schicht \d/);
  await s.seite.screenshot({path:test.info().outputPath("magnet-vorschau.png")});await fertig();
  expect(await volumen(id)).toBeCloseTo(16000-4*Math.PI*4.15**2*3.4,2);expect((await objekt(id)).einlagen).toHaveLength(4);
  await canvas().hover();await s.seite.keyboard.press("Control+z");await ruhig();expect(await volumen(id)).toBeCloseTo(16000,4);expect((await objekt(id)).einlagen).toBeUndefined();
  await s.seite.keyboard.press("Control+Shift+z");await ruhig();expect((await objekt(id)).einlagen).toHaveLength(4);
});
test("Umschalt+E: Decke ändern (Abschnitt Passung) rechnet aus derselben Basis; Esc lässt keine späte Vorschau",async()=>{
  await s.seite.getByTestId(`outliner-${id}`).click();await canvas().hover();await s.seite.keyboard.press("Shift+E");
  const klappe=s.seite.getByTestId("abschnitt-klappe-Passung");await expect(klappe).toBeVisible();
  if((await klappe.getAttribute("aria-expanded"))!=="true")await klappe.click();
  const feld=s.seite.getByRole("textbox",{name:"Decke über der Tasche",exact:true});await expect(feld).toBeVisible();
  await expect(s.seite.getByTestId("startwert-decke")).toContainText("Startwert 0,4");
  await feld.fill("1");await feld.press("Enter");
  await expect.poll(async()=>(await szene()).ansicht?.vorschau.anzahl,{timeout:30000}).toBe(1);await fertig();
  // Decke 1: die Tasche rückt 0,6 tiefer, ihr Volumen bleibt
  expect((await objekt(id)).erzeuger?.parameter.decke).toBe(1);expect(await volumen(id)).toBeCloseTo(16000-4*Math.PI*4.15**2*3.4,2);
  await canvas().hover();await s.seite.keyboard.press("Shift+E");await expect(feld).toBeVisible();await feld.fill("1,5");await feld.press("Tab");await canvas().hover();await s.seite.keyboard.press("Escape");await ruhig();await s.seite.waitForTimeout(500);await ruhig(); // Zweck: „nach Esc kommt keine späte Vorschau mehr“ – das Fenster ist länger als die Entprellung der Vorschau (300 ms)
  expect((await objekt(id)).erzeuger?.parameter.decke).toBe(1);expect((await szene()).ansicht?.vorschau.anzahl).toBe(0);expect((await szene()).ansicht?.vorschau.ausgeblendet).toEqual([]);
});
test("3MF ohne Pause in der Datei, Hinweis „Pause bei Z 9 mm“ (Decke 1), Drucklage",async()=>{
  const e=await c.aufruf("export.datei",{pfad:"magnet.3mf",ids:[id]});
  expect((e.hinweise??[]).join(" ")).toMatch(/Pause bei Z 9 mm/);const zip=unzipSync(readFileSync(join(ordner,"magnet.3mf")));
  expect(Object.keys(zip).some(n=>/custom_gcode/i.test(n))).toBe(false);
  const model=strFromU8(zip["3D/3dmodel.model"]);const zs=[...model.matchAll(/<vertex[^>]*z="([^"]+)"/g)].map(m=>Number(m[1]));expect(Math.min(...zs)).toBeCloseTo(0,5);
});
for(const [nr,e] of MAGNET_SKRIPT.beispiele.entries())test(`Hilfe-Beispiel${nr+1} läuft über echten Fernsocket`,async()=>{
  await c.aufruf("projekt.neu",{verwerfen:true});for(const a of e.aufbau??[])await c.aufruf("befehl.ausfuehren",a);
  const r=await c.aufruf("befehl.ausfuehren",{id:"druck.magnet",antworten:e.antworten});expect(r.geaendert).toHaveLength(1);expect(await volumen(r.geaendert[0])).toBeCloseTo(e.erwartet!.volumen!,2);
});
