// Unabhängige Volumenorakel aus Zylinderringen und Sektoren; beide Kerne.
import assert from "node:assert/strict";
import { netzPruefen } from "./netzpruefung.ts";
import { BajonettSchema,bajonettPlan,bajonettVorgaben,type BajonettParameter } from "../src/werkzeuge/bajonettgeometrie.ts";
import { bajonettTeileBauen } from "../src/erzeuger/bajonett/bauen.ts";
import { Werkzeugbau } from "../src/werkzeuge/werkzeugbau.ts";
import type { Handle,KernV2 } from "../src/kern2/protokoll.ts";
import { drehung,verschiebung,matMal } from "../src/werkzeuge/mathe.ts";
let n=0;
async function test(name:string,f:()=>unknown|Promise<unknown>){await f();console.log(`✓ ${++n} ${name}`);}
const nah=(a:number,b:number,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} ≠ ${b} ±${t}`);
// F13 (druckerfrei): Spiel radial und axial sind Parameter – Passung normal setzt beide auf 0,2 (eng 0,15 · lose 0,3)
function plan(extra:Partial<BajonettParameter>={}) {const r=bajonettPlan({...bajonettVorgaben(),...extra});assert.ok(r.ok,r.ok?"":r.fehler);return r.plan;}
const grad=(r:number)=>r*180/Math.PI;
await test("B1 θmax und Axialspiel mit den Startwerten (Spiel 0,2), Klemmen auf das 5°-Raster",()=>{
  // θmax = 360/n − (β + 2s/r + Steg/r): β = 7,5/25 = 0,3 · 2·0,2/25 = 0,016 · Steg 3/25 = 0,12 → 120 − 24,981° = 95,019°
  const z=plan();nah(z.winkelMax,120-grad(.3+.016+.12),1e-9);nah(z.winkelMax,95.019,.001);
  nah(z.axialspiel,.2+.2*Math.SQRT2,1e-12);nah(plan({flanke:"flach"}).axialspiel,.4,1e-12);
  // Ø 30: β = 6/15 = 0,4 · 0,4/15 · Steg 3/15 = 0,2 → θmax 84,09° → 90° klemmt auf 80°
  const k=plan({durchmesser:30});nah(k.winkelMax,120-grad(.4+.4/15+.2),1e-9);assert.equal(k.winkel,80);
  // lose: Spiel 0,3 → θmax 120 − (0,3 + 0,024 + 0,12) rad
  nah(plan({passung:"lose",spiel:.3,spielAxial:.3}).winkelMax,120-grad(.3+.024+.12),1e-9);
  assert.equal(bajonettPlan({...bajonettVorgaben(),durchmesser:30}).ok,true);
});
await test("B1 ungültige Werte, kleine Nasenteilung und zu dünne Wand",()=>{
  assert.equal(bajonettPlan({...bajonettVorgaben(),durchmesser:NaN}).ok,false);
  assert.equal(bajonettPlan({...bajonettVorgaben(),durchmesser:20}).ok,false);
  nah(plan({wand:.5}).aussenRadius,28.2); // rd 25,2 + Wand max(0,5; 1,5 + 1,5) = 3
  for(const nasen of [2,3,4])assert.equal(plan({nasen}).nasen.length,nasen);
});
const art=process.argv.includes("--kern=nativ")?"nativ":"wasm";
let kern:KernV2;
if(art==="nativ")kern=await(await import(new URL("../../native/kern2/index.mjs",import.meta.url).href)).erzeugeNativKern();
else{const {setOC}=await import("replicad");setOC(await(await import("replicad-opencascadejs")).default({print:()=>{}}));kern=new(await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();}
console.log(`Kern: ${art}`);
const handles=new Set<Handle>();
let booleans=0;
const echt=kern;
kern={anfrage:async(typ:string,daten:unknown,o:unknown)=>{if(typ==="boolean")booleans++;return echt.anfrage(typ as never,daten as never,o as never);}} as KernV2;
const cache=new Werkzeugbau(kern,{belegen:h=>handles.add(h)}),signal=new AbortController().signal;
const optionen={cache,signal,belegen:(h:Handle)=>handles.add(h)};
const info=(handle:Handle)=>kern.anfrage("info",{handle});
// Orakel ohne Drehprofil/Pappus oder den vom Plan berechneten Körper.
const halsSoll=(schraeg:boolean,nasen=3,d=50,h=12)=>{
 const r=d/2,t=1.5,b=Math.min(20,Math.max(6,.15*d)),beta=b/r;
 return Math.PI*(r*r-(r-2)**2)*h+nasen*beta*(3*(r*t+t*t/2)-(schraeg?r*t*t/2+t*t*t/3:0));
};
// Deckel mit Spiel s radial = axial (Startwert 0,2): rd = 25 + s, ra = rd + 3, rg = 25 + 1,5 + s
const deckelSoll=(s=.2)=>{
 const rd=25+s,ra=rd+3,rg=26.5+s,beta=7.5/25,theta=Math.PI/2;
 const ring=.5*(rg*rg-rd*rd),nut=(3+2*s)*(theta+beta+2*s/25),schlitz=(3-s-2*s)*(beta+2*s/25);
 return Math.PI*((ra*ra-rd*rd)*12+ra*ra*2)-3*ring*(nut+schlitz);
};
await test("B2 flacher Hals 3723,40 mm³, genau ein Hals-Boolean und ein Deckel-Boolean",async()=>{
 const vorher=booleans,r=await bajonettTeileBauen(kern,plan({flanke:"flach",rast:"aus",einfuehrung:0}),optionen);
 nah((await info(r.hals)).volumen,halsSoll(false),.001);nah((await info(r.hals)).volumen,3723.40,.01);assert.equal(booleans-vorher,2);
 nah((await info(r.deckel)).volumen,deckelSoll(),.001);nah((await info(r.deckel)).volumen,10198.35,.01);
});
await test("B3 45°-Hals 3697,08 mm³",async()=>{
 const r=await bajonettTeileBauen(kern,plan({rast:"aus",einfuehrung:0}),optionen);nah((await info(r.hals)).volumen,halsSoll(true),.001);nah((await info(r.hals)).volumen,3697.08,.01);
});
await test("B5 geschlossenes Paar ohne Rast überschneidet sich nicht, Mindestabstand 0,2 (= Spiel)",async()=>{
 const r=await bajonettTeileBauen(kern,plan({rast:"aus"}),optionen);
 const schnitt=(await kern.anfrage("boolean",{art:"schneiden",ziel:r.hals,werkzeuge:[r.deckel]})).koerper;handles.add(schnitt);
 nah((await info(schnitt)).volumen,0,1e-6);
 nah((await kern.anfrage("messen",{a:{handle:r.hals},b:{handle:r.deckel}})).abstand,.2,.01);
});
await test("B6 offene Schlitze erlauben Abheben, beide Drehrichtungen",async()=>{
 for(const richtung of ["rechts","links"] as const){
  const p=plan({rast:"aus",richtung}),r=await bajonettTeileBauen(kern,p,optionen);
  for(const hub of [0,2,5,10,15]){
   const matrix=matMal(verschiebung([0,0,hub]),drehung([0,0,1],richtung==="rechts"?p.winkel:-p.winkel));
   const h=(await kern.anfrage("einbacken",{handle:r.deckel,matrix})).handle;handles.add(h);
   const schnitt=(await kern.anfrage("boolean",{art:"schneiden",ziel:r.hals,werkzeuge:[h]})).koerper;handles.add(schnitt);nah((await info(schnitt)).volumen,0,1e-6);
  }
 }
});
await test("B7 Rast sanft/fest ergibt gültige Einzelkörper mit zusätzlichem Rast-Boolean",async()=>{
 for(const rast of ["sanft","fest"] as const){const p=plan({rast}),vor=booleans,r=await bajonettTeileBauen(kern,p,optionen);assert.equal((await info(r.deckel)).koerper,1);assert.ok((await info(r.deckel)).gueltig);assert.ok(booleans-vor<=3);}
});
await test("B2–B4: Nasenzahlen2/4, Rohr/voll, linker Drehsinn, Passung lose",async()=>{
 for(const nasen of [2,4])for(const hals of ["rohr","voll"] as const){const p=plan({nasen,hals,rast:"aus",einfuehrung:0,flanke:"flach",richtung:"links"});const r=await bajonettTeileBauen(kern,p,optionen);nah((await info(r.hals)).volumen,halsSoll(false,nasen)+(hals==="voll"?Math.PI*23**2*12:0),.001);}
 const r=await bajonettTeileBauen(kern,plan({rast:"fest",passung:"lose",spiel:.3,spielAxial:.3}),optionen);assert.ok((await info(r.deckel)).gueltig);
 const l=await bajonettTeileBauen(kern,plan({rast:"aus",flanke:"flach",einfuehrung:0,passung:"lose",spiel:.3,spielAxial:.3}),optionen);nah((await info(l.deckel)).volumen,deckelSoll(.3),.001);
});
await test("B10 identischer Wiederholbau bleibt im Werkzeugcache",async()=>{
 const p=plan({rast:"sanft"}),a=await bajonettTeileBauen(kern,p,optionen),vor=booleans,anz=(await kern.anfrage("status",{})).handles;
 for(let i=0;i<20;i++){const b=await bajonettTeileBauen(kern,p,optionen);assert.deepEqual(b,a);}
 assert.equal(booleans,vor);assert.equal((await kern.anfrage("status",{})).handles,anz);
});
await test("B6 kompletter90°-Drehweg in5°-Schritten, axiale Freigrenzen +0,2·√2 = 0,283 / −0,2",async()=>{
 const p=plan({rast:"aus"}),r=await bajonettTeileBauen(kern,p,optionen);
 async function schnitt(matrix:number[]){const h=(await kern.anfrage("einbacken",{handle:r.deckel,matrix})).handle;handles.add(h);const sh=(await kern.anfrage("boolean",{art:"schneiden",ziel:r.hals,werkzeuge:[h]})).koerper;handles.add(sh);return(await info(sh)).volumen;}
 for(let w=0;w<=90;w+=5)nah(await schnitt(drehung([0,0,1],w)),0,1e-6);
 for(const [hub,kollision] of [[.2*Math.SQRT2-1e-4,false],[-.2+1e-4,false],[.2*Math.SQRT2+.02,true],[-.22,true]] as const){const v=await schnitt(verschiebung([0,0,hub]));if(kollision)assert.ok(v>1e-4);else nah(v,0,1e-6);}
});
// Vollständiger Befehlsrahmen einschließlich Punktphase und G1-Persistenz.
const R=await import("../src/befehle/rahmen.ts");
const Z=await import("../src/app/zustand.ts");
const E=await import("../src/zustand/einstellungen.ts");
const P=await import("../src/app/projekt.ts");
const {leereSzene}=await import("../src/szene/szene.ts");
const {katalogAnmelden}=await import("../src/befehle/katalog.ts");
const {bajonettAnmelden,BAJONETT_SKRIPT}=await import("../src/erzeuger/bajonett/befehl.ts");
const {erzeugerBearbeitenAnmelden}=await import("../src/erzeuger/ablauf.ts");
const {antwortAuslegen}=await import("../src/fern/antwort.ts");
katalogAnmelden();bajonettAnmelden();erzeugerBearbeitenAnmelden();Z.kernSetzen(echt);
const warten=async<T>(f:()=>T|null|false|undefined):Promise<T>=>{const ende=Date.now()+30000;for(;;){const r=f();if(r)return r;if(Date.now()>ende)throw new Error(`Befehlszeitlimit ${JSON.stringify(R.anforderung.value)} ${R.meldung.value?.text}`);await new Promise(r=>setTimeout(r,2));}};
const leer=async()=>{Z.laden(P.alsZustand(leereSzene()));E.einstellen("befehlsVorgaben",{});await new Promise(r=>setTimeout(r,150));await warten(()=>Z.offeneAnfragen()===0);};
const laufen=async(id:string,antworten:readonly string[])=>{
 const lauf=R.starten(id,{quelle:"fern"});
 for(const text of antworten){const f=await warten(()=>R.anforderung.value);const a=antwortAuslegen(text,f);assert.ok(a.ok,a.ok?"":a.grund);R.antworten(a.antwort);await warten(()=>R.anforderung.value!==f||!R.aktiv.value);}
 const ergebnis=await lauf;assert.equal(ergebnis.status,"fertig",JSON.stringify(ergebnis));
};
await test("B8 beide Skriptbeispiele durch den vollständigen Rahmen, analytisches Volumen und Welthülle",async()=>{
 for(const b of BAJONETT_SKRIPT.beispiele){
  await leer();await laufen("druck.bajonett",b.antworten as string[]);
  const os=[...Z.zustand.value.szene.objekte.values()].filter(o=>o.art==="koerper");assert.equal(os.length,2);
  let v=0;const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const o of os){v+=(await echt.anfrage("info",{handle:o.handle})).volumen;const h=(await echt.anfrage("einbacken",{handle:o.handle,matrix:o.platzierung})).handle;handles.add(h);const i=await echt.anfrage("info",{handle:h});for(let k=0;k<3;k++){min[k]=Math.min(min[k],i.min[k]);max[k]=Math.max(max[k],i.max[k]);}}
  nah(v,b.erwartet!.volumen!,.001);for(let k=0;k<3;k++){nah(min[k],b.erwartet!.min![k],.001);nah(max[k],b.erwartet!.max![k],.001);}
  assert.equal(E.einstellungen.value.befehlsVorgaben["druck.bajonett"],undefined,"Fern verändert keine gespeicherten Vorgaben");
 }
});
await test("B8 Paar und Parameter überleben 3MF, G1 ändert beide Partner und Undo stellt beide wieder her",async()=>{
 const vorher=Z.zustand.value;
 const os=[...vorher.szene.objekte.values()].filter(o=>o.art==="koerper");assert.equal(os.length,2);
 const [a,b]=os;assert.equal(a.erzeuger?.satz?.id,b.erzeuger?.satz?.id);assert.notEqual(a.erzeuger?.satz?.rolle,b.erzeuger?.satz?.rolle);
 const daten=await P.projektSchreiben(vorher),sz=await P.projektLesen(daten);
 const geladen=[...sz.objekte.values()].filter(o=>o.art==="koerper");assert.deepEqual(geladen.map(o=>o.erzeuger),os.map(o=>o.erzeuger));
 Z.uebernehmen("Auswahl",{szene:vorher.szene,auswahl:{objekte:[b.id],teile:[]}},true);
 await laufen("erzeuger.bearbeiten",["durchmesser=60","fertig"]);
 for(const o of Z.zustand.value.szene.objekte.values())if(o.art==="koerper")assert.equal(o.erzeuger?.parameter.durchmesser,60);
 assert.deepEqual([...Z.zustand.value.szene.objekte.keys()],[...vorher.szene.objekte.keys()]);
 Z.rueckgaengig();for(const o of Z.zustand.value.szene.objekte.values())if(o.art==="koerper")assert.equal(o.erzeuger?.parameter.durchmesser,50);
 await leer();
});
await test("Fern erzeuger.setzen aktualisiert beide Partner ohne Frage und bleibt atomar rückgängig",async()=>{
 await leer();await laufen("druck.bajonett",BAJONETT_SKRIPT.beispiele[0].antworten as string[]);
 const {erzeugerMethodenAnmelden}=await import("../src/erzeuger/ablauf.ts"),{ausfuehren}=await import("../src/fern/verteiler.ts");erzeugerMethodenAnmelden();
 const os=[...Z.zustand.value.szene.objekte.values()].filter(o=>o.art==="koerper"),id=os[1].id;
 const r=await ausfuehren("erzeuger.setzen",{id,parameter:{durchmesser:55}},{methode:"erzeuger.setzen",signal:new AbortController().signal,client:{id:7,name:"test",cwd:null},zeitlimitMs:10000}) as {geaendert:string[]};
 assert.equal(r.geaendert.length,2);assert.equal(R.anforderung.value,null);
 for(const o of Z.zustand.value.szene.objekte.values())if(o.art==="koerper")assert.equal(o.erzeuger?.parameter.durchmesser,55);
 Z.rueckgaengig();for(const o of Z.zustand.value.szene.objekte.values())if(o.art==="koerper")assert.equal(o.erzeuger?.parameter.durchmesser,50);
 await leer();
});
await test("Ansetzen und Durchbruch durch Vollplatte80×80×4: unabhängige Volumenbilanz",async()=>{
 const {bajonettAnsetzen}=await import("../src/erzeuger/bajonett/befehl.ts");
 const basis=(await echt.anfrage("primitiv",{def:{art:"quader",ecke:[-40,-40,0],groesse:[80,80,4]}})).koerper;handles.add(basis);
 const ziel={id:"platte",art:"koerper" as const,name:"Platte",handle:basis,platzierung:verschiebung([10,20,2]),sichtbar:true,gesperrt:false,druckbar:true,flaechenFarben:[]};
 for(const oeffnung of ["geschlossen","durchbrechen"] as const){
  const p=plan({mitte:[10,20,6],ziel:"vereinen",oeffnung,rast:"aus",flanke:"flach",einfuehrung:0});
  const r=await bajonettAnsetzen(kern,p,{...optionen,cache:new Werkzeugbau(kern,{belegen:h=>handles.add(h)})},ziel,{p:[10,20,6]});
  const ist=await info(r.teile[0].handle),soll=25600+halsSoll(false)-(oeffnung==="durchbrechen"?4*Math.PI*23**2:0);
  nah(ist.volumen,soll,.002);assert.ok(ist.gueltig);assert.equal(ist.koerper,1);nah(ist.min[2],2);nah(ist.max[2],18);
 }
});
await test("B8 Ziel bleibt als flacher Körper unter seiner Id, Deckel bekommt Passmaßsperre, ein Undo",async()=>{
 await leer();
 const basis=(await echt.anfrage("primitiv",{def:{art:"quader",ecke:[-40,-40,0],groesse:[80,80,4]}})).koerper;handles.add(basis);
 const {mitObjekt}=await import("../src/szene/szene.ts");
 const ziel={id:"platte",art:"koerper" as const,name:"Platte",handle:basis,platzierung:verschiebung([0,0,0]),sichtbar:true,gesperrt:false,druckbar:true,flaechenFarben:[]};
 Z.laden(P.alsZustand(mitObjekt(leereSzene(),ziel)));
 const lauf=R.starten("druck.bajonett",{quelle:"fern"});
 const f=await warten(()=>R.anforderung.value);R.antworten({art:"punkt",punkt:{p:[0,0,4],objekt:"platte",normale:[0,0,1]}});await warten(()=>R.anforderung.value!==f);
 for(const text of ["rast=aus","flanke=flach","einfuehrung=0","ziel=vereinen","oeffnung=durchbrechen","fertig"]){const q=await warten(()=>R.anforderung.value);const a=antwortAuslegen(text,q);assert.ok(a.ok,a.ok?"":a.grund);R.antworten(a.antwort);await warten(()=>R.anforderung.value!==q||!R.aktiv.value);}
 assert.equal((await lauf).status,"fertig");
 const os=[...Z.zustand.value.szene.objekte.values()].filter(o=>o.art==="koerper");assert.equal(os.length,2);
 assert.equal(Z.zustand.value.szene.objekte.get("platte")?.art,"koerper");
 const pl=os.find(o=>o.id==="platte")!,de=os.find(o=>o.id!=="platte")!;assert.equal(pl.erzeuger,undefined);assert.ok(de.erzeuger?.parameter["fest.passung"]);assert.deepEqual(de.erzeuger?.satz?.partner,["platte"]);
 const pa=BajonettSchema.parse(de.erzeuger!.parameter);
 assert.equal(bajonettPlan({...pa,durchmesser:60}).ok,false);assert.equal(bajonettPlan({...pa,deckplatte:3}).ok,true);
 Z.rueckgaengig();assert.equal(Z.zustand.value.szene.objekte.size,1);assert.equal((Z.zustand.value.szene.objekte.get("platte") as typeof pl).handle,basis);
 await leer();
});
await test("B8 nach direktem Boolean am Hals sperrt erzeuger.setzen Passmaße, Deckplatte bleibt frei",async()=>{
 await leer();await laufen("druck.bajonett",BAJONETT_SKRIPT.beispiele[0].antworten as string[]);
 const {flach}=await import("../src/werkzeuge/merkmale.ts"),{mitObjekt}=await import("../src/szene/szene.ts"),{ausfuehren}=await import("../src/fern/verteiler.ts");
 const os=[...Z.zustand.value.szene.objekte.values()].filter(o=>o.art==="koerper"),hals=os.find(o=>o.erzeuger?.satz?.rolle==="hals")!,deckel=os.find(o=>o.erzeuger?.satz?.rolle==="deckel")!;
 const werkzeug=(await echt.anfrage("primitiv",{def:{art:"zylinder",basis:[24.5,0,8],achse:[0,0,1],radius:1,hoehe:2}})).koerper;handles.add(werkzeug);
 const h=(await echt.anfrage("boolean",{art:"abziehen",ziel:hals.handle,werkzeuge:[werkzeug]})).koerper;handles.add(h);
 Z.uebernehmen("DirektesBoolean",{szene:mitObjekt(Z.zustand.value.szene,flach(hals,{handle:h})),auswahl:{objekte:[deckel.id],teile:[]}});
 const setzen=(parameter:Record<string,number>)=>ausfuehren("erzeuger.setzen",{id:deckel.id,parameter,trotzdem:true},{methode:"erzeuger.setzen",signal:new AbortController().signal,client:{id:7,name:"test",cwd:null},zeitlimitMs:10000});
 await assert.rejects(()=>setzen({durchmesser:60}),/Passmaße|gesperrt/);
 await setzen({deckplatte:3});
 const de=Z.zustand.value.szene.objekte.get(deckel.id);assert.ok(de?.art==="koerper");assert.equal(de.erzeuger?.parameter.deckplatte,3);assert.equal((Z.zustand.value.szene.objekte.get(hals.id) as typeof hals).handle,h);
 await leer();
});
// F13: ohne Druck-Check – dieselben Netzprüfungen je Teil in Druckstellung (dicht, keine Überhänge, auf dem Boden)
await test("B7 Netzprüfung mit fester Rast in Druckstellung: dicht, Überhänge, auf dem Boden",async()=>{
 await leer();await laufen("druck.bajonett",["@0,0,0","rast=fest","fertig"]);
 const teile=[...Z.zustand.value.szene.objekte.values()].filter(o=>o.art==="koerper"&&o.druckbar);assert.equal(teile.length,2);
 for(const o of teile){if(o.art!=="koerper")continue;const r=await netzPruefen(echt,o.handle,o.platzierung);assert.deepEqual([r.offeneKanten,r.falschOrientiert],[0,0],`${o.name}: dicht`);assert.equal(r.ueberhangFlaechen,0,`${o.name}: Überhang ${r.ueberhangMm2} mm²`);nah(r.min[2],0,1e-6);}
 await leer();
});
// Restpunkt 0.8: WASM-Heap bei 50 wechselnden Vorschauen (echter Befehlsrahmen, Esc). Allokator-genau in zwei frischen
// Kindprozessen (5 und 55 Bauten), wie die Speicher-Sonden der Vertrags-Suite. Stand 27.10.: ~0,75 MB je Bau – früher
// ~5,3 MB (BRepAlgoAPI ohne Clear() und BRepCheck_Analyzer gaben im WASM-Build bei delete() ihre Daten nicht frei).
// Grenze ~60 % über dem Stand; Handles: nach Esc 0, unterwegs höchstens die Cache-Grenze (G5) plus Zwischenstände.
if(art==="wasm")await test("B11 WASM-Heap bei 50 wechselnden Vorschauen: ≤ 1,2 MB je Bau, keine Handles übrig, unterwegs ≤ Cache-Grenze",async()=>{
 const {execFile}=await import("node:child_process"),{fileURLToPath}=await import("node:url"),{CACHE_GRENZE}=await import("../src/werkzeuge/werkzeugbau.ts");
 const sonde=(n:number)=>new Promise<{n:number;handles:number;hoechstens:number;belegt:number}>((ok,nein)=>execFile(process.execPath,["--expose-gc",fileURLToPath(new URL("./bajonett-heap-sonde.ts",import.meta.url)),String(n)],{maxBuffer:1<<20,timeout:300_000},(e,aus)=>e?nein(e):ok(JSON.parse(aus.trim().split("\n").pop()!))));
 const [ohne,mit]=await Promise.all([sonde(5),sonde(55)]);
 const jeBau=(mit.belegt-ohne.belegt)/50/2**20;
 console.log(`  WASM-Heap: ${jeBau.toFixed(2)} MB je Vorschau (50 Bauten +${(jeBau*50).toFixed(0)} MB), Handles höchstens ${mit.hoechstens}, nach Esc ${mit.handles}`);
 for(const r of [ohne,mit]){assert.equal(r.handles,0,"Handles nach Esc übrig");assert.ok(r.hoechstens<=CACHE_GRENZE+8,`${r.hoechstens} Handles unterwegs`);}
 assert.ok(jeBau<=1.2,`${jeBau.toFixed(2)} MB je Bajonett-Vorschau bleiben im WASM-Heap (Stand 0,75 MB) – Leck`);
});
await kern.anfrage("freigeben",{handles:[...handles]});
await echt.anfrage("aufraeumen", {lebend: []});console.log(`${n}/${n} Bajonett-Tests grün (${art})`);
