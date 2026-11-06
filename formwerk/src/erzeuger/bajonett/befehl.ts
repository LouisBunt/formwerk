// G1 übernimmt Satz/Paar und Parameter ändern in einem Schritt. F13 D2: Spiel radial/axial unter „Passung“ (die Wahl
// eng/normal/lose setzt beide), kein Probering, kein Schichtraster.
import type { Feld, Kontext, Punkt } from "../../befehle/rahmen.ts";
import { ausfuehrungSetzen, skriptSetzen, type Befehl } from "../../befehle/register.ts";
import { ABSCHNITT_PASSUNG } from "../../befehle/zugaben.ts";
import type { SkriptHilfe } from "../../fern/protokoll.ts";
import { STARTWERTE } from "../../daten/startwerte.ts";
import { B, BAJONETT_KOPPLUNG, BAJONETT_VERSION, bajonettFest, bajonettMigrieren, BajonettSchema, bajonettPlan, bajonettVorgaben, PASSUNG_SPIEL, type BajonettParameter, type BajonettPlan } from "../../werkzeuge/bajonettgeometrie.ts";
import { erzeugerAusfuehrung, erzeugerLauf } from "../ablauf.ts";
import { erzeugerAnmelden, erzeugerDef } from "../registry.ts";
import type { ErzeugerDef, Fragen, Parameter } from "../typen.ts";
import { vorgabenMerken } from "../../zustand/einstellungen.ts";
import { EINS } from "../../werkzeuge/mathe.ts";
import { durchgangsTiefeRing } from "../../werkzeuge/strahl.ts";
import { flach } from "../../werkzeuge/merkmale.ts";
import { mitObjekt, ohneObjekte, type SzObjekt } from "../../szene/szene.ts";
import type { KernV2 } from "../../kern2/protokoll.ts";
import type { BauOptionen, BauErgebnis } from "../typen.ts";
import { bajonettBauen } from "./bauen.ts";
export const BAJONETT_KATALOG: Befehl = {id:"druck.bajonett",name:"Bajonett",gruppe:"erzeuger",typ:"baustein",kategorie:"vorlagen",symbol:"↻",suchbegriffe:["baj","bayonet","drehverschluss","bajonett"],beschreibung:"Hals und Deckel mit 2–4 Nasen, Halteflanke und Rast"};
export function bajonettFragen(p: BajonettParameter): Fragen {
  const seite=(id:string,name:string,min:number,max:number,schritt:number):Feld=>({id,name,art:"regler",ort:"seite",abschnitt:"Maße",einheit:"mm",min,max,schritt});
  const spiel=(id:"spiel"|"spielAxial",name:string):Feld=>({id,name,ort:"seite",abschnitt:ABSCHNITT_PASSUNG,einheit:"mm",min:.05,max:1.5,schritt:.05,startwert:PASSUNG_SPIEL[p.passung][id]});
  return {hinweis:"Bajonett – Maße einstellen, Enter erzeugt Hals und Deckel als verstellbares Paar",felder:[
    seite("durchmesser","Ø Hals",15,180,1),seite("hoehe","Halshöhe",4,150,.1), {...seite("winkel","Drehwinkel",20,160,1),einheit:"°"},
    {...seite("wand","Deckelwand (0 = auto 3)",0,10,.1),startwert:0},{...seite("deckplatte","Deckplatte",STARTWERTE.hoehe.deckplatteMin,10,.1),startwert:B.deckplatte},{...seite("einfuehrung","Einführschräge",0,2,.1),startwert:B.einfuehrung},
    spiel("spiel","Spiel radial (je Seite)"),spiel("spielAxial","Spiel axial")],gruppen:[
      {id:"nasen",name:"Nasen",taste:"n",optionen:[2,3,4].map(n=>({wert:String(n),name:String(n)}))},
      {id:"passung",name:"Passung",taste:"p",optionen:(["eng","normal","lose"] as const).map(w=>({wert:w,name:w,hinweis:`Spiel ${String(PASSUNG_SPIEL[w].spiel).replace(".",",")} radial und axial`}))},
      {id:"rast",name:"Rast",taste:"r",optionen:["aus","sanft","fest"].map(w=>({wert:w,name:w}))},
      {id:"richtung",name:"Richtung zu",taste:"d",ort:"seite",abschnitt:"Verschluss",optionen:["rechts","links"].map(w=>({wert:w,name:w}))},
      {id:"flanke",name:"Flanke",ort:"seite",abschnitt:"Verschluss",optionen:[{wert:"45",name:"45°"},{wert:"flach",name:"flach"}]},
      {id:"hals",name:"Hals",ort:"seite",abschnitt:"Verschluss",optionen:[{wert:"rohr",name:"Rohr"},{wert:"voll",name:"voll"}]},
      {id:"druckstellung",name:"Lage",ort:"seite",abschnitt:"Lage",optionen:[{wert:"daneben",name:"daneben umgedreht"},{wert:"aufgesteckt",name:"aufgesteckt"}]},
    ]};
}
export const BAJONETT: ErzeugerDef<BajonettParameter,BajonettPlan> = {art:"bajonett",version:BAJONETT_VERSION,befehl:"druck.bajonett",name:"Bajonett",mehrteilVorschau:true,schema:BajonettSchema,vorgaben:bajonettVorgaben,migrieren:bajonettMigrieren,kopplung:BAJONETT_KOPPLUNG,plan:bajonettPlan,bauen:bajonettBauen,fragen:bajonettFragen,ausfuehren:bajonettAusfuehren};
async function bajonettAusfuehren(k:Kontext,o:{bearbeite?:string;setzen?:Parameter}):Promise<void> {
  const {ausfuehren:_, ...grund}=BAJONETT;
  if(o.setzen){
    let antwort=0;
    const p=BajonettSchema.parse(o.setzen);
    const alt=o.bearbeite?k.zustand().szene.objekte.get(o.bearbeite):undefined;
    const e=alt?.art==="koerper"?alt.erzeuger:undefined;
    if(e?.satz?.partner.some(id=>{const x=k.zustand().szene.objekte.get(id);return x?.art==="koerper"&&!x.erzeuger;}))p["fest.passung"]=String(e.parameter["fest.passung"]||bajonettFest(BajonettSchema.parse(e.parameter)));
    const proxy:Kontext={...k,ablehnen(grund){throw new Error(grund);},frage:async()=>antwort++?{art:"fertig"}:{art:"feld",feld:"durchmesser",wert:p.durchmesser}};
    return erzeugerLauf(proxy,{...grund,schema:BajonettSchema.transform(()=>p)},{bearbeite:o.bearbeite});
  }
  if(o.bearbeite){
    const objekt=k.zustand().szene.objekte.get(o.bearbeite),e=objekt?.art==="koerper"?objekt.erzeuger:undefined;
    const flacherPartner=e?.satz?.partner.some(id=>{const p=k.zustand().szene.objekte.get(id);return p?.art==="koerper"&&!p.erzeuger;});
    if(flacherPartner && !e?.parameter["fest.passung"]){
      const fest=bajonettFest(BajonettSchema.parse(e!.parameter));
      return erzeugerLauf(k,{...grund,schema:BajonettSchema.transform(p=>({...p,"fest.passung":fest}))},{bearbeite:o.bearbeite});
    }
    return erzeugerLauf(k,grund,{bearbeite:o.bearbeite});
  }
  for(;;){
    const a=await k.frage({hinweis:"Mitte des Bajonett-Halses anklicken (Fang Zentrum)",punkt:true,felder:[],fertigErlaubt:false});
    if(a.art!=="punkt"){k.ablehnen("Mittelpunkt auf dem Boden oder einer ebenen Fläche anklicken");continue;}
    if(a.punkt.normale && Math.abs(a.punkt.normale[2])<.9999){k.ablehnen("Bajonett benötigt in dieser Version eine waagrechte Ebene");continue;}
    const objekt=a.punkt.objekt?k.zustand().szene.objekte.get(a.punkt.objekt):undefined;
    const ziel=objekt?.art==="koerper"?objekt:undefined;
    if(ziel && a.punkt.tag!==undefined){const i=await k.kern.anfrage("info",{handle:ziel.handle});if(i.flaechen.find(f=>f.tag===a.punkt.tag)?.typ!=="eben"){k.ablehnen("Bajonett auf einer ebenen Fläche ansetzen");continue;}}
    const def={...grund,schema:BajonettSchema.transform(p=>({...p,mitte:a.punkt.p}))};
    if(!ziel)return erzeugerLauf(k,def);
    let vereinigt=false;
    const proxy:Kontext={...k,get quelle(){return vereinigt?"fern":k.quelle;},uebernehmen(name,neu,optionen){
      const neuHals=[...neu.szene.objekte.values()].find(o=>o.art==="koerper"&&o.erzeuger?.art==="bajonett"&&o.erzeuger.satz?.rolle==="hals"&&!k.zustand().szene.objekte.has(o.id));
      if(neuHals?.art!=="koerper" || neuHals.erzeuger?.parameter.ziel!=="vereinen")return k.uebernehmen(name,neu,optionen);
      let szene=ohneObjekte(neu.szene,[neuHals.id]);
      szene=mitObjekt(szene,{...flach(ziel,{handle:neuHals.handle,platzierung:[...EINS]}),gruppe:neuHals.gruppe});
      for(const o of szene.objekte.values())if(o.art==="koerper"&&o.erzeuger?.art==="bajonett"&&o.erzeuger.satz?.partner.includes(neuHals.id)){
        const parameter={...o.erzeuger.parameter};parameter["fest.passung"]=bajonettFest(parameter as BajonettParameter);
        szene=mitObjekt(szene,{...o,erzeuger:{...o.erzeuger,parameter,satz:{...o.erzeuger.satz,partner:o.erzeuger.satz.partner.map(id=>id===neuHals.id?ziel.id:id)}}});
      }
      if(k.quelle==="nutzer")vorgabenMerken(BAJONETT.befehl,{...neuHals.erzeuger!.parameter,ziel:"eigen"});
      k.uebernehmen(name,{szene,auswahl:{objekte:neu.auswahl.objekte.map(id=>id===neuHals.id?ziel.id:id),teile:[]}},optionen);
    }};
    return erzeugerLauf(proxy,{...def,
      fragen:(p:BajonettParameter)=>{const f=bajonettFragen(p);return {...f,gruppen:[...(f.gruppen??[]),{id:"ziel",name:"Ziel",ort:"seite",abschnitt:"Ansetzen",optionen:[{wert:"eigen",name:"eigener Körper"},{wert:"vereinen",name:"mit Körper vereinen"}]},{id:"oeffnung",name:"Öffnung",ort:"seite",abschnitt:"Ansetzen",optionen:[{wert:"geschlossen",name:"geschlossen"},{wert:"durchbrechen",name:"durchbrechen"}]}],info:[{wert:"Mit Körper vereinen: Ziel wird flach; Deckel bleibt mit gesperrten Passmaßen verstellbar."}]};},
      bauen:async(kern:KernV2,p:BajonettPlan,o:BauOptionen)=>{vereinigt=p.parameter.ziel==="vereinen";return vereinigt?bajonettAnsetzen(kern,p,o,ziel,a.punkt):bajonettBauen(kern,p,o);},
    });
  }
}
export { bajonettFest };
export async function bajonettAnsetzen(kern:KernV2,p:BajonettPlan,o:BauOptionen,ziel:Extract<SzObjekt,{art:"koerper"}>,punkt:Punkt):Promise<BauErgebnis>{
  const eps=B.kernUeberstand;
  const lok={...p,hals:{...p.hals,profil:{start:[p.hals.profil.start[0],-eps] as [number,number],segmente:p.hals.profil.segmente.map(s=>s.art==="linie"?{...s,nach:[s.nach[0],s.nach[1]===0?-eps:s.nach[1]] as [number,number]}:s)}}};
  const r=await bajonettBauen(kern,lok,o),hals=r.teile[0];
  const einbacken=(handle:number,matrix:number[])=>o.cache.teil(`bajonett:lage:${handle}:${matrix}`,async h=>(await kern.anfrage("einbacken",{handle,matrix},{signal:h.signal??o.signal})).handle);
  const koerper=await einbacken(ziel.handle,ziel.platzierung),neck=await einbacken(hals.handle,hals.anordnung);
  let vereinigt=await o.cache.teil(`bajonett:ziel:${koerper}:${neck}`,async h=>(await kern.anfrage("boolean",{art:"vereinen",ziel:koerper,werkzeuge:[neck]},{signal:h.signal??o.signal})).koerper);
  if(p.parameter.oeffnung==="durchbrechen"){
    const netz=await kern.anfrage("tessellieren",{handle:koerper,qualitaet:"anzeige"},{signal:o.signal});
    const radius=p.radius-Math.max(p.form.halsWand,p.form.minWand+p.form.verankerung);
    const tiefe=durchgangsTiefeRing(netz,{ursprung:punkt.p,achse:[0,0,-1],u:[1,0,0],v:[0,1,0]},radius,"wand");
    if(!tiefe)throw new Error("Wand unter dem Hals nicht messbar – geschlossen wählen");
    const zugabe=B.einfuehrung;
    const w=await o.cache.werkzeug({art:"zylinder",rolle:"schaft",radius,basis:[punkt.p[0],punkt.p[1],punkt.p[2]-tiefe.tiefe-zugabe],achse:[0,0,1],hoehe:tiefe.tiefe+zugabe+p.hoehe+eps});
    vereinigt=await o.cache.teil(`bajonett:auf:${vereinigt}:${w}`,async h=>(await kern.anfrage("boolean",{art:"abziehen",ziel:vereinigt,werkzeuge:[w]},{signal:h.signal??o.signal})).koerper);
  }
  const i=await kern.anfrage("info",{handle:vereinigt},{signal:o.signal});if(!i.gueltig||i.koerper!==1)throw new Error("Hals und Ziel müssen sich auf einer zusammenhängenden Fläche berühren");
  hals.handle=vereinigt;hals.anordnung=[...EINS];
  return {...r,hinweise:[...r.hinweise,"Zielkörper wird flach; Deckel-Passmaße sind gesperrt."]};
}
// Zylinderringe + Sektorvolumina, unabhängig vom Drehprofil und vom Kern (Startwerte: Spiel radial/axial 0,2).
// r 25, rd = r + s = 25,2, ra = rd + Wand 3 = 28,2, rg = r + Nase 1,5 + s = 26,7, β = 7,5/25 = 0,3; Hals 12 hoch (Wand 2),
// Deckel: Rand 2s, Platte 2, Nut je Nase über (3 + 2s) bzw. (3 − 3s) Höhe.
function beispielSoll(n:number) {
  const r=25, rd=25.2, ra=28.2, rg=26.7, beta=.3, s=.2;
  const hals=Math.PI*(r*r-23**2)*12+n*beta*3*(r*1.5+1.5**2/2);
  const deckel=Math.PI*((ra*ra-rd*rd)*12+ra*ra*2)-n*.5*(rg*rg-rd*rd)*((3+2*s)*(Math.PI/2+beta+2*s/r)+(3-3*s)*(beta+2*s/r));
  return {neu:2,volumen:hals+deckel,min:[n===2?-26.5:-25,-28.2,0] as [number,number,number],max:[94.6,28.2,14] as [number,number,number]};
}
export const BAJONETT_SKRIPT:SkriptHilfe={ablauf:["Mitte anklicken oder @x,y,z eingeben", "Ø Hals, Halshöhe, Drehwinkel oder benannte Parameter eingeben", "fertig übernimmt das Paar in einem Schritt"],hinweise:["Keine globale Taste; Leertaste baj/bayonet/drehverschluss", "passung=eng|normal|lose setzt spiel und spielAxial (0,15 / 0,2 / 0,3); danach frei änderbar (spiel=…, spielAxial=…).", "Druckstellung daneben legt den Deckel umgedreht neben den Hals (Abstand 10)."],beispiele:[2,3].map(n=>({antworten:["@0,0,0","durchmesser=50",`nasen=${n}`,"flanke=flach","rast=aus","einfuehrung=0","fertig"],ergebnis:`Bajonett Ø50, ${n} Nasen, flache Halteflanke, ohne Rast und Fasen; Hals und umgedrehter Deckel`,erwartet:beispielSoll(n)}))};
export function bajonettAnmelden():void {
  if (!erzeugerDef(BAJONETT.art)) erzeugerAnmelden(BAJONETT);
  ausfuehrungSetzen(BAJONETT.befehl,erzeugerAusfuehrung(BAJONETT));
  skriptSetzen(BAJONETT.befehl,BAJONETT_SKRIPT);
}
