import {expect,test} from "@playwright/test";
import {appStarten,fw,type Sitzung} from "./app.ts";
let s:Sitzung;
type Bild={befehl:string|null;objekte:{id:string;art:string}[];ansicht?:{vorschau:{anzahl:number}}};
const szene=()=>fw(s.seite,f=>f.szene()) as Promise<Bild>;
test.beforeAll(async()=>{s=await appStarten();await fw(s.seite,f=>f.untaetig(60_000));});
test.afterAll(async()=>{await s?.beenden();});
test("Bajonett: Mittelpunkt, Parameterpanel, Mehrteilvorschau, Paar, Bearbeitung, Undo",async()=>{
 const canvas=s.seite.locator(".ansicht2-canvas");await canvas.hover();await s.seite.keyboard.press("Space");await s.seite.keyboard.type("Bajonett");await s.seite.keyboard.press("Enter");
 await expect.poll(async()=>(await szene()).befehl).toBe("druck.bajonett");
 await canvas.click();
 await expect(s.seite.getByTestId("befehl-panel")).toBeVisible();
 await expect(s.seite.getByTestId("feld-deckplatte")).toBeVisible();
 await expect.poll(async()=>(await szene()).ansicht?.vorschau.anzahl,{timeout:60000}).toBe(2);
 await canvas.hover();await s.seite.keyboard.press("Enter");await fw(s.seite,f=>f.untaetig(60_000));
 const sz=await szene();expect(sz.befehl).toBeNull();expect(sz.objekte.filter(o=>o.art==="koerper")).toHaveLength(2);
 // Ein Verlaufsschritt: Strg+Z entfernt das ganze Paar, Strg+Umschalt+Z stellt es wieder her
 await canvas.hover();await s.seite.keyboard.press("Control+z");await fw(s.seite,f=>f.untaetig(60_000));expect((await szene()).objekte).toHaveLength(0);
 await s.seite.keyboard.press("Control+Shift+z");await fw(s.seite,f=>f.untaetig(60_000));expect((await szene()).objekte).toEqual(sz.objekte);
 // Nach dem Erzeugen ist das Paar gewählt: Umschalt+E bearbeitet den ganz gewählten Satz direkt, Esc ändert nichts
 await canvas.hover();await s.seite.keyboard.press("Shift+E");await expect(s.seite.getByTestId("feld-deckplatte")).toBeVisible();
 await s.seite.keyboard.press("Escape");await fw(s.seite,f=>f.untaetig(60_000));expect((await szene()).objekte).toEqual(sz.objekte);
 // Ein einzeln gewähltes Teil (§1.3 Nr. 2b) ebenso
 const hals=sz.objekte.find(o=>o.art==="koerper")!;await s.seite.getByTestId(`outliner-${hals.id}`).click();await canvas.hover();
 await s.seite.keyboard.press("Shift+E");await expect(s.seite.getByTestId("befehl-panel")).toBeVisible();await expect(s.seite.getByTestId("feld-deckplatte")).toBeVisible();
 await s.seite.keyboard.press("Escape");await fw(s.seite,f=>f.untaetig(60_000));
 const nach=await szene();expect(nach.befehl).toBeNull();expect(nach.objekte).toEqual(sz.objekte);expect(nach.ansicht?.vorschau.anzahl).toBe(0);
 expect(await fw(s.seite,f=>f.fehler)).toEqual([]);
});
