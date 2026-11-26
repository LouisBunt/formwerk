// Scharnier: tatsächliches ReglerPanel für S1/S2 und Stift ohne Electron. Seit 0.8.6 ohne Spielprobe und Einmessen;
// Passung, axialer Spalt und Stiftloch-Zugabe sind Felder mit Startwert (Abschnitte „Passung“/„Zugaben“, eingeklappt).
import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
import type { Anforderung } from "../src/befehle/rahmen.ts";
import type { Fragen } from "../src/erzeuger/typen.ts";
Object.defineProperty(globalThis,"document",{configurable:true,value:{querySelectorAll:()=>[],querySelector:()=>null,activeElement:null}});
const {Befehlsleiste}=await import("../src/app/ui/Kopf.tsx");
const {ReglerPanel,letzteFrage}=await import("../src/app/ui/ReglerPanel.tsx");
const {anforderung,aktiv,feldAntwort,feldId}=await import("../src/befehle/rahmen.ts");
const {scharnierFragen,scharnierParameterPlan,SCHARNIER,scharnierAnmelden}=await import("../src/erzeuger/scharnier/befehl.ts");
const {fragenMitWerten}=await import("../src/erzeuger/ablauf.ts");
const {einstellen}=await import("../src/zustand/einstellungen.ts");
const {katalogAnmelden}=await import("../src/befehle/katalog.ts");
const {befehl}=await import("../src/befehle/register.ts");
const {standardBelegung,nachschlagen}=await import("../src/befehle/tasten.ts");
const quellen=[{id:"a",min:[-21,0,0],max:[-1,50,8],kante:{typ:"linie",a:[-1,0,8],b:[-1,50,8]}},{id:"b",min:[1,0,0],max:[21,50,8],kante:{typ:"linie",a:[1,0,8],b:[1,50,8]}}];
const p={...SCHARNIER.vorgaben(),durchmesser:8,anzahl:5,laenge:40,quelle:JSON.stringify({version:1,situation:"S1",quellen,brep:["SSR-Grundteil","SSR-Klappe"]})};
function html(f:Fragen|Omit<Anforderung,"beantworten">){const a:Anforderung={...f,hinweis:f.hinweis??"Scharnier",punkt:false,fertigErlaubt:true,beantworten:()=>{}};aktiv.value={id:"druck.scharnier",name:"Scharnier",quelle:"nutzer"};anforderung.value=a;letzteFrage.value=a;return render(<><Befehlsleiste/><ReglerPanel f={a}/></>);}
let n=0;
async function test(name:string,f:()=>unknown|Promise<unknown>){await f();console.log(`✓ ${++n} ${name}`);}
await test("S1: Maßfelder der Leiste, Normalspalt, Rollenwechsel und Bewegungsprüfung (Startwert Spalt 0,3)",()=>{
 assert.equal(p.spalt,.3);
 const f=fragenMitWerten(scharnierFragen(p),p),r=scharnierParameterPlan(p);assert.ok(r.ok);
 const text=html({...f,info:r.info});
 // ℓ = (40 − 4 · 0,45)/5 = 7,64 · a 0,45 · Kerbe ρ + g = 4√2 + 0,3
 for(const wort of ["Knöchel-Ø","Anzahl","Länge","Normalspalt","Print-in-Place","Passung","Bewegung prüfen","Rollen tauschen","Grundteil","Klappe","Normalspalt 0,3","ℓ 7,64","a 0,45",`Kerbe ${(4*Math.SQRT2+.3).toFixed(3).replace(".",",")}`])assert.ok(text.includes(wort),wort);
 for(const name of ["Knöchel-Ø","Anzahl","Länge","Spalt"])assert.ok(text.includes(`data-testid="feld-${name}"`),name);
 assert.ok(!text.includes("Versatz (0 = auto)"));
});
await test("Jede Feld-Id genau einmal: „durchmesser=10“, „spalt=…“ und „versatz=…“ finden ihr Feld (S1 und S2)",()=>{
 const s2={...p,quelle:JSON.stringify({version:1,situation:"S2",quellen,brep:["SSR-Grundteil","SSR-Klappe"]})};
 for(const q of [p,s2]){
  const f=fragenMitWerten(scharnierFragen(q),q),ids=f.felder.map(feldId);assert.equal(new Set(ids).size,ids.length,ids.join(","));
  for(const id of ids){const a=feldAntwort(f,id,1);assert.ok(a.ok,`${id}: ${a.ok?"":a.grund}`);}
 }
 const a=feldAntwort(fragenMitWerten(scharnierFragen(p),p),"durchmesser",10);assert.ok(a.ok);if(a.ok)assert.deepEqual(a.antwort,{art:"werte",werte:[10,5,40,.3]});
});
await test("Stiftmodus: Filament 1,75 und Metall 3 als tatsächliche Optionen",()=>{
 const stift={...p,bauart:"stift" as const};const text=html(fragenMitWerten(scharnierFragen(stift),stift));
 assert.ok(text.includes("Filament 1,75"));assert.ok(text.includes("Metall 3"));
 const kegel=html(fragenMitWerten(scharnierFragen(p),p));assert.ok(!kegel.includes("Filament 1,75"));
});
await test("S2: Versatzfeld ersetzt den Rollenwechsel",()=>{
 const geschlossen={...p,quelle:JSON.stringify({version:1,situation:"S2",quellen,brep:["SSR-Grundteil","SSR-Klappe"]})};
 const text=html(fragenMitWerten(scharnierFragen(geschlossen),geschlossen));
 assert.ok(text.includes("Versatz (0 = auto)"));assert.ok(!text.includes("Rollen tauschen"));
});
await test("Passung und Zugaben eingeklappt; aufgeklappt mit Startwerten (axial 0,4 · Stiftloch 0,2)",()=>{
 einstellen("abschnitteOffen",[]);
 const zu=html(fragenMitWerten(scharnierFragen(p),p));
 for(const id of ["axialMin","zugabe"])assert.ok(!zu.includes(`data-testid="feld-${id}"`),`${id} eingeklappt`);
 assert.ok(zu.includes('data-testid="abschnitt-klappe-Passung"')&&zu.includes('data-testid="abschnitt-klappe-Zugaben"'));
 einstellen("abschnitteOffen",["Passung","Zugaben"]);
 const f=fragenMitWerten(scharnierFragen(p),p),offen=html(f);
 for(const id of ["axialMin","zugabe"])assert.ok(offen.includes(`data-testid="feld-${id}"`),id);
 for(const wort of ["kleinster Spalt axial","Stiftloch (Ø)","straff","leicht"])assert.ok(offen.includes(wort),wort);
 assert.deepEqual(["axialMin","zugabe","wand","spalt"].map(id=>f.felder.find(x=>x.id===id)?.startwert),[.4,.2,.9,.3]);
 einstellen("abschnitteOffen",[]);
});
await test("Scharnier ausführbar, Spielprobe und Einmessen gibt es seit 0.8.6 nicht mehr; J startet das Scharnier",()=>{
 katalogAnmelden();scharnierAnmelden();
 assert.equal(typeof befehl("druck.scharnier")?.ausfuehren,"function");
 for(const id of ["druck.scharnierProbe","druck.scharnierEinmessen"])assert.equal(befehl(id),undefined,id);
 assert.equal(nachschlagen(standardBelegung(),"j",false),"druck.scharnier");
});
aktiv.value=null;anforderung.value=null;letzteFrage.value=null;
console.log(`${n}/${n} Scharnier-SSR-Tests grün`);
