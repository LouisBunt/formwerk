// node scripts/magnetplan-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { MAGNETE, eigenerMagnet } from "../src/daten/magnete.ts";
import { netzPruefen } from "./netzpruefung.ts";
import { DECKE_START, LUFT_START, magnetPlan, type MagnetPlanEingabe, SPIEL_START, WAND_START } from "../src/werkzeuge/magnetplan.ts";
import { magnetBauen } from "../src/erzeuger/magnet/bauen.ts";
import { Einlage } from "../src/daten/schema.ts";
import { matMal } from "../src/werkzeuge/mathe.ts";
import type { Handle, KernV2, Vec3 } from "../src/kern2/protokoll.ts";
let anzahl = 0;
async function test(name: string, f: () => unknown | Promise<unknown>) { try { await f(); anzahl++; console.log(`✓ ${name}`); } catch (e) { console.error(`✗ ${name}`); throw e; } }
const nah = (a: number, b: number, tol = 1e-7) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
// druckerfrei (0.8.6): Spiel auf den Ø, Luft über dem Magneten und Decke sind Parameter mit Startwert – kein Profil
const m = MAGNETE["8x3"];
const START = { spiel: SPIEL_START.eingeschlossen, luft: LUFT_START.eingeschlossen, decke: DECKE_START };
const plan = (h = 10, e: Partial<MagnetPlanEingabe> = {}) => magnetPlan({ magnet: m, art: "eingeschlossen", zFlaeche: h, ...START, ...e });
await test("Hersteller-Schnappschuss: drei Größen, Varianten, Quellen, ungeprüfte Größen – ohne „eingemessen“", () => {
  assert.deepEqual(Object.values(MAGNETE).filter(m => !m.ungeprueft).map(m => [m.d, m.h, m.toleranz, m.maxTemp]), [[6,2,.1,80],[8,3,.1,80],[10,3,.1,65],[10,3,.1,80]]);
  for (const m of Object.values(MAGNETE).filter(m => !m.ungeprueft)) assert.match(m.quelle, /^https:\/\/www.supermagnete.de\/scheibenmagnete-neodym\//);
  assert.equal(Object.values(MAGNETE).filter(m => m.ungeprueft).length, 9);
  for (const m of Object.values(MAGNETE)) assert.ok(!("eingemessen" in m), `${m.id}: eingemessen gibt es seit 0.8.6 nicht mehr`);
  for (const m of Object.values(MAGNETE).filter(m => m.ungeprueft)) { assert.equal(m.haftkraftN, undefined); assert.match(m.quelle, /beim Kauf prüfen/); }
  assert.equal(eigenerMagnet(12, 3).ungeprueft, true); assert.throws(() => eigenerMagnet(0, 3));
});
await test("Startwerte je Art: Spiel pressen 0,2 · eingeschlossen 0,3 · kleben 0,45; Luft 0,1 · 0,3 · 0,2; Decke 0,4; Wand 0,9", () => {
  assert.deepEqual(SPIEL_START, { pressen: .2, eingeschlossen: .3, kleben: .45 });
  assert.deepEqual(LUFT_START, { pressen: .1, eingeschlossen: .3, kleben: .2 });
  assert.equal(DECKE_START, .4); assert.equal(WAND_START, .9);
});
// Startwerte (druckerfrei): 8×3 eingeschlossen → Ø 8 + 0,3 = 8,3, Tiefe 3 + 0,1 + 0,3 = 3,4 (wie 0.8 mit dem 0,4er-Profil),
// Decke 0,4 → Oberkante Tasche bei 10 − 0,4 = 9,6, Boden 9,6 − 3,4 = 6,2; Pause bei Z 9,6
await test("8×3 eingeschlossen mit Startwerten: Ø 8,3 × 3,4, Decke 0,4, Pause bei Z = Oberkante Tasche", () => {
  const q = plan();
  nah(q.d, 8.3); nah(q.tiefe, 3.4); nah(q.abdeckung, .4); nah(q.oben, 9.6); nah(q.unten, 6.2); nah(q.roheLichteHoehe, .3); nah(q.mindestDicke, 4.2);
  nah(q.pause!.z, 9.6); assert.deepEqual(Object.keys(q.pause!), ["z"], "nur Z – keine Schicht, kein Raster");
  // Fügefläche beim Druck unten (Teil B „wie jetzt“): Oberkante der Tasche in Drucklage = 10 − 6,2 = 3,8
  nah(plan(10, { flaecheUnten: true }).pause!.z, 3.8);
  // 6×2: Tiefe 2 + 0,1 + 0,3 = 2,4
  const k = magnetPlan({ magnet: MAGNETE["6x2"], art: "eingeschlossen", zFlaeche: 10, ...START }); nah(k.d, 6.3); nah(k.tiefe, 2.4);
});
await test("Spiel, Luft und Decke frei änderbar; Grenzen klar abgelehnt", () => {
  nah(plan(10, { spiel: .5 }).d, 8.5);
  const l = plan(10, { luft: .5 }); nah(l.tiefe, 3.6); nah(l.roheLichteHoehe, .5);
  const d = plan(10, { decke: 1 }); nah(d.oben, 9); nah(d.unten, 5.6); nah(d.abdeckung, 1); nah(d.pause!.z, 9);
  nah(plan(10, { spiel: -.1 }).d, 7.9, 1e-9);
  assert.throws(() => plan(10, { luft: .05 }), /Luft über dem Magneten mindestens 0,1/);
  assert.throws(() => plan(10, { decke: .1 }), /Decke/);
  assert.throws(() => plan(10, { spiel: 3 }), /Spiel/);
  assert.throws(() => plan(10, { luft: -.1 }), /Luft/);
});
await test("Mindestdicke 4,20 (Boden 0,4 + Tiefe 3,4 + Decke 0,4), waagrechte Achse, ungeprüfte Magnete", () => {
  assert.throws(() => plan(4.1), /Mindestdicke 4,20/);
  nah(plan(4.2).unten, .4);
  assert.throws(() => magnetPlan({ magnet: m, art: "eingeschlossen", zFlaeche: 10, ...START, achseSenkrecht: false }), /waagrechte/);
  assert.deepEqual(plan().warnungen, [], "keine Drucker-Warnungen (Bett-Temperatur, Pausenraster) mehr");
  const u = Object.values(MAGNETE).find(m => m.ungeprueft)!;
  assert.ok(magnetPlan({ magnet: u, art: "kleben", zFlaeche: 10, spiel: .45, luft: .2, decke: .4 }).warnungen.some(w => /ungeprüft/.test(w)));
});
await test("Offene Taschen: Tiefe = Magnethöhe + Luft, keine Pause", () => {
  const p=magnetPlan({magnet:MAGNETE["6x2"],art:"kleben",zFlaeche:10,spiel:SPIEL_START.kleben,luft:LUFT_START.kleben,decke:DECKE_START}); nah(p.d,6.45); nah(p.tiefe,2.2); nah(p.unten,7.8); nah(p.abdeckung,0); assert.equal(p.pause,null);
  const q=magnetPlan({magnet:m,art:"pressen",zFlaeche:10,spiel:SPIEL_START.pressen,luft:LUFT_START.pressen,decke:DECKE_START}); nah(q.d,8.2); nah(q.tiefe,3.1); assert.equal(q.pause,null);
});
const kernArt=process.argv.includes("--kern=nativ")?"nativ":"wasm";
let kern:KernV2;
if(kernArt==="nativ") kern=await(await import(new URL("../../native/kern2/index.mjs",import.meta.url).href)).erzeugeNativKern();
else { const {setOC}=await import("replicad");setOC(await(await import("replicad-opencascadejs")).default({print:()=>{}})); kern=new(await import("../src/kern2/wasm/wasmkern.ts")).WasmKern(); }
console.log(`Kern: ${kernArt}`);
const box=async(size:Vec3=[40,40,10],ecke:Vec3=[0,0,0])=>(await kern.anfrage("primitiv",{def:{art:"quader",ecke,groesse:size}})).koerper;
const baut=async(basis:Handle,p=plan(),orte:Vec3[]=[[10,10,10],[30,10,10],[30,30,10],[10,30,10]],sockel=false,n:Vec3=[0,0,1],innen=false)=>magnetBauen(kern,{basis,plan:p,orte,normale:n,zFlaeche:10,sockel,wand:WAND_START,innen,druckOben:n,paar:"test-paar"},{signal:new AbortController().signal,belegen:()=>{}});
// Startwerte: vier Taschen Ø 8,3 × 3,4 → V = 16000 − 4·π·4,15²·3,4
const V4OHNE = 4*Math.PI*4.15**2*3.4, V4 = 16000-V4OHNE;
await test("Echte vier Taschen (Startwerte): analytisches Volumen, ein Körper, Einlagen mit Spiel/Luft/Decke",async()=>{
  const r=await baut(await box());const i=await kern.anfrage("info",{handle:r.handle}); assert.ok(i.gueltig);assert.equal(i.koerper,1);nah(i.volumen,V4,.002);
  for(const e of r.einlagen){const q=Einlage.parse(JSON.parse(JSON.stringify(e)));assert.equal(q.eingeschlossen,true);assert.equal(q.parameter.text,"Magnete+Kleber 4x8x3");assert.equal(q.markierung,"aussen");nah(q.parameter.dTasche as number,8.3);nah(q.parameter.luft as number,.3);nah(q.parameter.abdeckung as number,.4);nah(q.oben,-.4);nah(q.unten,-3.8);}
  // eine größere Decke rückt die Tasche nach unten, das Volumen bleibt
  const d=await baut(await box(),plan(10,{decke:1}));nah((await kern.anfrage("info",{handle:d.handle})).volumen,V4,.002);nah(d.einlagen[0].oben,-1);
});
await test("Zu nah am Rand / überlappendeTaschen sauber abgelehnt",async()=>{
  const h=await box();await assert.rejects(()=>baut(h,plan(),[[2,10,10]]),/Rand oder Boden/);await assert.rejects(()=>baut(h,plan(),[[10,10,10],[11,10,10]]),/überlappen/);
});
await test("Kästchen80×60×30, Sockel auto greift nur bei fehlendemMaterial",async()=>{
  const a=await box([80,60,30]),innen=await box([75.2,55.2,28.1],[2.4,2.4,2.4]);
  const shell=(await kern.anfrage("boolean",{art:"abziehen",ziel:a,werkzeuge:[innen]})).koerper;
  const rS=4.15+WAND_START,orte:Vec3[]=[[rS,rS,30],[80-rS,rS,30],[80-rS,60-rS,30],[rS,60-rS,30]]; // Taschenradius + Mindestwand 0,9
  await assert.rejects(()=>magnetBauen(kern,{basis:shell,plan:plan(30),orte,normale:[0,0,1],zFlaeche:30,sockel:false,wand:WAND_START,druckOben:[0,0,1]},{signal:new AbortController().signal,belegen:()=>{}}),/Sockel auto/);
  const r=await magnetBauen(kern,{basis:shell,plan:plan(30),orte,normale:[0,0,1],zFlaeche:30,sockel:true,wand:WAND_START,druckOben:[0,0,1]},{signal:new AbortController().signal,belegen:()=>{}});
  const i=await kern.anfrage("info",{handle:r.handle});assert.ok(i.gueltig);assert.equal(i.koerper,1);nah(i.min[2],0);nah(i.max[0],80);nah(i.max[1],60);nah(i.max[2],30);
  // Vollplatte benötigt keine Sockel; auto darf Maße und Volumen nicht verändern.
  const voll=await baut(await box(),plan(),undefined,true);nah((await kern.anfrage("info",{handle:voll.handle})).volumen,V4,.002);
});
await test("Deckel umgedreht; Einlage und Polung bleiben körperlokal",async()=>{
  const p=plan(5),basis=await box([40,40,5],[0,0,20]);
  // Deckel 5 dick: Oberkante Tasche 5 − 0,4 = 4,6, Boden 4,6 − 3,4 = 1,2 – umgedreht gedruckt liegt die Pause bei Z 4,6
  nah(p.pause!.z,4.6);nah(p.unten,1.2);
  const r=await magnetBauen(kern,{basis,plan:p,orte:[[10,10,20]],normale:[0,0,-1],zFlaeche:5,sockel:false,wand:WAND_START,innen:true,druckOben:[0,0,-1],paar:"paar"},{signal:new AbortController().signal,belegen:()=>{}});
  assert.equal(r.einlagen[0].markierung,"innen");assert.deepEqual(r.einlagen[0].druckOben,[0,0,-1]);assert.deepEqual(r.einlagen[0].achse,[0,0,-1]);nah(r.einlagen[0].oben,-.4);
  nah((await kern.anfrage("info",{handle:r.handle})).volumen,8000-Math.PI*4.15**2*3.4,.002);
});
// Die zwei zentralen Hilfe-Beispiele laufen durch den echten Fern-Befehlsrahmen.
const {kernSetzen,zustand,rueckgaengig}=await import("../src/app/zustand.ts");kernSetzen(kern);
(await import("../src/befehle/katalog.ts")).katalogAnmelden();(await import("../src/werkzeuge/grundwerkzeuge.ts")).grundwerkzeugeAnmelden();(await import("../src/erzeuger/magnet/befehl.ts")).magnetAnmelden();
(await import("../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();
(await import("../src/fern/methoden-szene.ts")).methodenSzeneAnmelden();(await import("../src/fern/methoden-befehl.ts")).methodenBefehlAnmelden();
const {ausfuehren}=await import("../src/fern/verteiler.ts"),{MAGNET_SKRIPT}=await import("../src/erzeuger/magnet/skript.ts"),{objektGeometrie}=await import("../src/fern/methoden-szene.ts");
const rufen=(m:string,p:Record<string,unknown>)=>ausfuehren(m as never,p as never,{methode:m,signal:new AbortController().signal,client:{id:1,name:"magnet-test",cwd:null},zeitlimitMs:0});
for(const [nr,e] of MAGNET_SKRIPT.beispiele.entries()) await test(`Skript-Hilfe #${nr+1}: ausführen,analytischprüfen,einUndo,Parameterändern`,async()=>{
  await rufen("projekt.neu",{verwerfen:true});for(const a of e.aufbau??[]) await rufen("befehl.ausfuehren",a);
  const vorher=[...zustand.peek().szene.objekte.values()].find(o=>o.art==="koerper")!;const v0=(await objektGeometrie(vorher))!.volumen;
  const r=await rufen("befehl.ausfuehren",{id:"druck.magnet",antworten:e.antworten}) as {neu:string[];geaendert:string[]};assert.equal(r.neu.length,e.erwartet!.neu);assert.equal(r.geaendert.length,e.erwartet!.geaendert);
  const o=zustand.peek().szene.objekte.get(r.geaendert[0])!;const g=(await objektGeometrie(o))!;nah(g.volumen,e.erwartet!.volumen!,.003);g.min.forEach((x,i)=>nah(x,e.erwartet!.min![i]));g.max.forEach((x,i)=>nah(x,e.erwartet!.max![i]));assert.equal(o.art,"koerper");if(o.art!=="koerper")return;assert.equal(o.einlagen!.length,4);assert.equal(o.erzeuger!.art,"magnet");
  await rufen("erzeuger.setzen",{id:o.id,parameter:{g:"10x3"}});
  const neu=zustand.peek().szene.objekte.get(o.id)!;const gn=(await objektGeometrie(neu))!;
  // 10×3 mit den Werten der Art: eingeschlossen Ø 10,3 × 3,4 (r 5,15) · kleben Ø 10,45 × 3,2 (r 5,225)
  nah(gn.volumen,16000-4*Math.PI*(nr===0?5.15:5.225)**2*(nr===0?3.4:3.2),.004);
  rueckgaengig();nah((await objektGeometrie(zustand.peek().szene.objekte.get(o.id)!))!.volumen,g.volumen,.004);
  rueckgaengig();nah((await objektGeometrie(zustand.peek().szene.objekte.get(vorher.id)!))!.volumen,v0);assert.equal((zustand.peek().szene.objekte.get(vorher.id) as typeof o).einlagen,undefined);
});

await test("Echtes Gegenstück: parallele Projektion, Polung, atomare Parameteränderung und zwei Pausen-Hinweise", async () => {
  await rufen("projekt.neu",{verwerfen:true});
  const a=await rufen("befehl.ausfuehren",{id:"koerper.quader",antworten:["@0,0,0","60 40","20"]}) as {neu:string[]};
  const b=await rufen("befehl.ausfuehren",{id:"koerper.quader",antworten:["@0,0,20","60 40","5"]}) as {neu:string[]};
  // Quader-Erzeuger: „@0,0,20“ liegt auf der Oberseite von A – B entsteht dort (Z 20 … 25), vorher wurde er still auf
  // den Boden gelegt und erst hier aufgesetzt
  const bg=(await objektGeometrie(zustand.peek().szene.objekte.get(b.neu[0])!))!;nah(bg.min[2],20);nah(bg.max[2],25);
  const r=await rufen("befehl.ausfuehren",{id:"druck.magnet",antworten:["a=ecken","g=8x3","t=eingeschlossen","u=magnet",{punkt:[30,20,20],objekt:a.neu[0]},"fertig",{punkt:[30,20,20],objekt:b.neu[0]},"fertig"]}) as {geaendert:string[]};
  assert.equal(r.geaendert.length,2);
  const ao=zustand.peek().szene.objekte.get(a.neu[0])!,bo=zustand.peek().szene.objekte.get(b.neu[0])!;assert.equal(ao.art,"koerper");assert.equal(bo.art,"koerper");if(ao.art!=="koerper"||bo.art!=="koerper")return;
  nah((await objektGeometrie(ao))!.volumen,48000-V4OHNE,.003);nah((await objektGeometrie(bo))!.volumen,12000-V4OHNE,.003);
  assert.ok(ao.einlagen!.every(e=>e.markierung==="aussen"));assert.ok(bo.einlagen!.every(e=>e.markierung==="innen"));assert.deepEqual(bo.druckOben,[0,0,-1]);
  // Info statt Pause im 3MF (druckerfrei): beide Teile nennen „Pause bei Z … = Oberkante Tasche – im Slicer setzen“
  const meld=(await import("../src/befehle/rahmen.ts")).meldung.peek()?.text??"";
  assert.match(meld,/Pause: bei Z 19,6 = Oberkante Tasche \(Teil A\) – im Slicer setzen/,meld);
  assert.match(meld,/Pause: bei Z 4,6 = Oberkante Tasche \(Teil B umgedreht\) – im Slicer setzen/,meld);
  const er=await(await import("../src/werkzeuge/export.ts")).exportErstellen("3mf",[ao,bo],{flach:true}); // Flach legen ist aus der Vorgabe
  for (const e of er.einheiten) nah(e.min[2], 0);
  // druckerfrei: ohne Druck-Check – in Drucklage (Deckel umgedreht) beide Teile dicht; überhängend sind genau die vier
  // Taschendecken der eingeschlossenen Magnete (Brücken, π·r² je Tasche – das Netz-Vieleck liegt knapp darunter)
  for(const o of [ao,bo]){const ein=er.einheiten.find(e=>e.teile.includes(o.id));const m=ein?matMal(ein.matrix,o.platzierung):o.platzierung;const c=await netzPruefen(kern,o.handle,m);assert.deepEqual([c.offeneKanten,c.falschOrientiert],[0,0],o.name);
   const decken=o.einlagen!.filter(e=>e.eingeschlossen),soll=decken.reduce((s,e)=>s+Math.PI*e.radius!**2,0);assert.equal(c.ueberhangFlaechen,decken.length,`${o.name}: Überhang ${c.ueberhangMm2} mm²`);assert.ok(c.ueberhangMm2<=soll+1e-6&&c.ueberhangMm2>=soll*.99,`${o.name}: ${c.ueberhangMm2} ≠ ${soll}`);}
  // Decke 1 statt 0,4: beide Seiten des Paars in einem Schritt (Volumen bleibt, die Tasche rückt 0,6 tiefer)
  await rufen("erzeuger.setzen",{id:ao.id,parameter:{decke:1}});
  for(const id of [ao.id,bo.id]) { const o=zustand.peek().szene.objekte.get(id)!;assert.equal(o.art,"koerper");if(o.art==="koerper"){assert.equal(o.erzeuger!.parameter.decke,1);nah(o.einlagen!.find(e=>e.id==="magnet-1")!.oben,-1);} }
  // u=keins am bestehenden Paar: saubere Absage (befehl_fehler mit Grund) – kein Fehler des Laufs, keine Fehlermeldung,
  // Szene und Verlauf unverändert
  const {meldung,aktiv}=await import("../src/befehle/rahmen.ts"),{stand}=await import("../src/app/zustand.ts");
  const vorPaar=zustand.peek(),standVor=stand.peek();meldung.value=null;
  await assert.rejects(rufen("erzeuger.setzen",{id:bo.id,parameter:{u:"keins"}}),(e:{kuerzel?:string;message:string})=>e.kuerzel==="befehl_fehler"&&/Magnetpaar gemeinsam bearbeiten/.test(e.message));
  assert.equal(meldung.peek(),null,`keine Fehlermeldung: ${JSON.stringify(meldung.peek())}`);assert.equal(aktiv.peek(),null);
  assert.equal(zustand.peek().szene,vorPaar.szene);assert.equal(stand.peek(),standVor);
});
// Befund beim Umstieg auf 0.8.6: 0.8 schrieb die Basis der Magnettaschen nicht ins Projekt – nach dem Öffnen ließen sie
// sich nicht mehr ändern (Neubau aus dem schon gebohrten Körper: „Hohlraum unter Magnetort“). Jetzt geht die Basis mit.
await test("Speichern/Laden: die Basis geht mit, Spiel ändern nach dem Laden rechnet aus ihr (Volumen analytisch)",async()=>{
  await rufen("projekt.neu",{verwerfen:true});
  const q=await rufen("befehl.ausfuehren",{id:"koerper.quader",antworten:["@0,0,0","40 40","10"]}) as {neu:string[]};
  await rufen("befehl.ausfuehren",{id:"druck.magnet",antworten:["a=ecken","g=8x3","t=eingeschlossen","u=keins",{punkt:[20,20,10],objekt:q.neu[0]},"fertig"]});
  const {projektLesen,projektSchreiben,alsZustand}=await import("../src/app/projekt.ts");const {laden}=await import("../src/app/zustand.ts");
  const szene=await projektLesen(await projektSchreiben(zustand.peek()));laden(alsZustand(szene));
  const o=zustand.peek().szene.objekte.get(q.neu[0])!;assert.equal(o.art,"koerper");if(o.art!=="koerper")return;
  assert.ok(o.basisHandle!==undefined,"Basis gespeichert");nah((await kern.anfrage("info",{handle:o.basisHandle!})).volumen,16000);
  await rufen("erzeuger.setzen",{id:o.id,parameter:{spiel:0.4}});
  // Ø 8 + 0,4 = 8,4 (r 4,2), Tiefe 3 + 0,1 + 0,3 = 3,4
  nah((await objektGeometrie(zustand.peek().szene.objekte.get(o.id)!))!.volumen,16000-4*Math.PI*4.2**2*3.4,.004);
});
// Der Verlauf im Projekt schrieb die Basis nur bei Merkmalen: ein Stand des Taschen-Körpers aus Formwerk/verlauf.json
// (hier der vor dem Verschieben) kam ohne Basis zurück – Ändern rechnete dann aus dem schon gebohrten Körper.
await test("Speichern/Laden mit Verlauf: nach Öffnen + Rückgängig hat der Taschen-Körper seine Basis, Spiel ändern rechnet aus ihr",async()=>{
  await rufen("projekt.neu",{verwerfen:true});
  const q=await rufen("befehl.ausfuehren",{id:"koerper.quader",antworten:["@0,0,0","40 40","10"]}) as {neu:string[]};const id=q.neu[0];
  await rufen("befehl.ausfuehren",{id:"druck.magnet",antworten:["a=ecken","g=8x3","t=eingeschlossen","u=keins",{punkt:[20,20,10],objekt:id},"fertig"]});
  const {projektLesen,projektSchreiben,alsZustand}=await import("../src/app/projekt.ts");const {laden,uebernehmen}=await import("../src/app/zustand.ts");const {mitObjekt}=await import("../src/szene/szene.ts");
  const {verschiebung}=await import("../src/werkzeuge/mathe.ts");
  // ein Schritt nach den Taschen, der den Körper ändert (5 mm in X verschieben) – der Stand davor steht nur im Verlauf
  const vor=zustand.peek(),a=vor.szene.objekte.get(id)!;assert.equal(a.art,"koerper");if(a.art!=="koerper")return;
  const x0=a.platzierung[12];
  uebernehmen("Verschieben",{szene:mitObjekt(vor.szene,{...a,platzierung:matMal(verschiebung([5,0,0]),a.platzierung)}),auswahl:vor.auswahl});
  laden(alsZustand(await projektLesen(await projektSchreiben(zustand.peek()))));
  nah((zustand.peek().szene.objekte.get(id) as typeof a).platzierung[12],x0+5);
  assert.ok(rueckgaengig(),"Verlauf aus der Datei");
  const o=zustand.peek().szene.objekte.get(id)!;assert.equal(o.art,"koerper");if(o.art!=="koerper")return;
  nah(o.platzierung[12],x0);
  assert.ok(o.basisHandle!==undefined,"Basis auch im Verlauf gespeichert");nah((await kern.anfrage("info",{handle:o.basisHandle!})).volumen,16000);
  nah((await objektGeometrie(o))!.volumen,16000-4*Math.PI*4.15**2*3.4,.004);
  await rufen("erzeuger.setzen",{id,parameter:{spiel:0.4}});
  nah((await objektGeometrie(zustand.peek().szene.objekte.get(id)!))!.volumen,16000-4*Math.PI*4.2**2*3.4,.004);
});
await kern.anfrage("aufraeumen",{lebend:[]});console.log(`\n${anzahl} Magnetplan-Tests bestanden (${kernArt}).`);
