// Echte Electron-App: Kantenpaar → J → Vorschau → Paar → Parameter ändern/Undo. Seit F13 ohne Spielprobe: Spalt 0,3
// (Passung normal) ist ein Feld mit Startwert.
import {expect,test} from "@playwright/test";
import {appStarten,fw,type Sitzung} from "./app.ts";
test.describe.configure({mode:"serial"});
let s:Sitzung;
type Koerper={id:string;art:string;handle:number;erzeuger?:{art:string;parameter:Record<string,unknown>;satz?:{id:string;rolle:string;partner:string[]}};einheit?:string};
type Bild={befehl:string|null;objekte:{id:string;art:string;handle?:number;name:string}[];ansicht?:{vorschau:{anzahl:number;ausgeblendet:string[]}}};
const szene=()=>fw(s.seite,f=>f.szene()) as Promise<Bild>;
const ruhig=()=>fw(s.seite,f=>f.untaetig(90_000));
const objekt=(id:string)=>s.seite.evaluate(id=>window.__fwBearbeiten!.objekt(id),id) as Promise<Koerper>;
const canvas=()=>s.seite.locator(".ansicht2-canvas");
async function aufbau(){
 const r=await s.seite.evaluate(()=>window.__fwBearbeiten!.aufbau(async(k,h)=>{
  let sz=k.zustand().szene;const teile:{objekt:string;art:"kante";tag:number}[]=[];
  for(const [id,x] of [["scharnier-a",-21],["scharnier-b",1]] as const){
   const handle=(await k.kern.anfrage("primitiv",{def:{art:"quader",ecke:[x,0,0],groesse:[20,50,8]}})).koerper;k.belegen(handle);
   const info=await k.kern.anfrage("info",{handle}),innen=id==="scharnier-a"?-1:1;
   const edge=info.kanten.find(e=>e.typ==="linie"&&Math.abs(e.a[0]-innen)<1e-6&&Math.abs(e.b[0]-innen)<1e-6&&Math.abs(e.a[2]-8)<1e-6&&Math.abs(e.b[2]-8)<1e-6&&Math.abs(e.a[1]-e.b[1])>49);
   if(!edge)throw new Error(`Oberkante fehlt: ${id}`);
   teile.push({objekt:id,art:"kante",tag:edge.tag});
   sz=h.mitObjekt(sz,{id,art:"koerper",name:id,handle,platzierung:[...h.EINS],sichtbar:true,gesperrt:false,druckbar:true,flaechenFarben:[]});
  }
  k.uebernehmen("Scharnier-Testaufbau",{szene:sz,auswahl:{objekte:["scharnier-a","scharnier-b"],teile}});
 }));expect(r.status).toBe("fertig");await ruhig();await canvas().hover();await s.seite.keyboard.press("Home");
}
async function starten(){await canvas().hover();await s.seite.keyboard.press("j");await expect.poll(async()=>(await szene()).befehl).toBe("druck.scharnier");await expect(s.seite.getByTestId("befehl-panel")).toBeVisible();}
async function fertig(){await canvas().hover();await s.seite.keyboard.press("Enter");await ruhig();await expect.poll(async()=>(await szene()).befehl,{timeout:90_000}).toBeNull();}
test.beforeAll(async()=>{s=await appStarten();await ruhig();await aufbau();});
test.afterAll(async()=>{await s?.beenden();});
test("J öffnet den Kantenpaar-Befehl mit zwei Vorschaukörpern, Esc verwirft atomar",async()=>{
 test.setTimeout(120_000);
 const vor=await szene();await starten();
 await expect.poll(async()=>(await szene()).ansicht?.vorschau.anzahl,{timeout:60_000}).toBe(2);
 await expect(s.seite.getByTestId("befehl-panel")).toContainText("Normalspalt");await expect(s.seite.getByTestId("befehl-panel")).toContainText("Bewegung prüfen");
 expect((await szene()).objekte).toEqual(vor.objekte);
 // F7 §8 Test 24: B prüft die Bewegung im Worker – „nicht geprüft“ wechselt auf den Winkelbereich bis 180°
 await expect(s.seite.getByTestId("befehl-info")).toContainText("nicht geprüft");
 await canvas().hover();await s.seite.keyboard.press("b");
 await expect(s.seite.getByTestId("befehl-info")).toContainText("179,99",{timeout:30_000});await expect(s.seite.getByTestId("befehl-info")).toContainText("kleinster Spalt");
 expect((await szene()).objekte).toEqual(vor.objekte);
 await canvas().hover();await s.seite.keyboard.press("Escape");await ruhig();
 expect((await szene()).objekte).toEqual(vor.objekte);expect((await szene()).ansicht?.vorschau.anzahl).toBe(0);
});
test("Übernehmen ersetzt beide Körper als zusammengehöriges Paar, ein Undo stellt beide Rohteile her",async()=>{
 test.setTimeout(120_000);
 const vorher=await Promise.all(["scharnier-a","scharnier-b"].map(objekt));
 await starten();await fertig();
 const [a,b]=await Promise.all(["scharnier-a","scharnier-b"].map(objekt));
 expect(a.erzeuger?.art).toBe("scharnier");expect(b.erzeuger?.art).toBe("scharnier");expect(a.erzeuger?.satz?.id).toBe(b.erzeuger?.satz?.id);expect(a.erzeuger?.satz?.rolle).not.toBe(b.erzeuger?.satz?.rolle);expect(a.einheit).toBe(b.einheit);
 expect(a.erzeuger?.satz?.partner).toEqual([b.id]);expect(b.erzeuger?.satz?.partner).toEqual([a.id]);
 await canvas().hover();await s.seite.keyboard.press("Control+z");await ruhig();
 const rueck=await Promise.all(["scharnier-a","scharnier-b"].map(objekt));expect(rueck.map(o=>o.handle)).toEqual(vorher.map(o=>o.handle));expect(rueck.every(o=>!o.erzeuger)).toBe(true);
 await s.seite.keyboard.press("Control+Shift+z");await ruhig();
});
test("Umschalt+E öffnet gespeicherte Paarparameter; Esc ändert keinen Partner",async()=>{
 const vorher=await Promise.all(["scharnier-a","scharnier-b"].map(objekt));
 await s.seite.getByTestId("outliner-scharnier-b").click();await canvas().hover();await s.seite.keyboard.press("Shift+E");
 await expect(s.seite.getByTestId("befehl-panel")).toBeVisible();await expect(s.seite.getByTestId("feld-Spalt")).toBeVisible();
 await canvas().hover();await s.seite.keyboard.press("Escape");await ruhig();
 const nachher=await Promise.all(["scharnier-a","scharnier-b"].map(objekt));expect(nachher.map(o=>o.handle)).toEqual(vorher.map(o=>o.handle));
});
test("F13: keine Spielprobe in der Suche; Spalt 0,3 mit Startwert, Passung leicht setzt 0,4",async()=>{
 await canvas().hover();await s.seite.keyboard.press("Space");await s.seite.keyboard.type("Scharnier-Spielprobe");
 await expect(s.seite.getByTestId("befehlssuche")).toBeVisible();
 await expect(s.seite.getByTestId("befehlssuche").locator(".suche-zeile",{hasText:"Spielprobe"})).toHaveCount(0);
 await s.seite.keyboard.press("Escape");
 await s.seite.getByTestId("outliner-scharnier-b").click();await canvas().hover();await s.seite.keyboard.press("Shift+E");
 await expect(s.seite.getByTestId("feld-Spalt")).toBeVisible();await expect(s.seite.getByTestId("feld-Spalt")).toHaveValue("0,3");
 const klappe=s.seite.getByTestId("abschnitt-klappe-Passung");if((await klappe.getAttribute("aria-expanded"))!=="true")await klappe.click();
 await s.seite.getByTestId("wahl-passung-leicht").click();await ruhig();
 await expect(s.seite.getByTestId("feld-Spalt")).toHaveValue("0,4");
 await canvas().hover();await s.seite.keyboard.press("Escape");await ruhig();
 expect(await fw(s.seite,f=>f.fehler)).toEqual([]);
});
