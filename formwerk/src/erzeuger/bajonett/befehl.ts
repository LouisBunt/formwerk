// Der Erzeuger-Rahmen übernimmt Satz/Paar und Parameter ändern in einem Schritt. Spiel radial/axial unter „Passung“ (die Wahl
// eng/normal/lose setzt beide), kein Probering, kein Schichtraster.
import { ABSCHNITT_PASSUNG, type Befehl, type Feld, type Kontext, type Punkt } from "../../api/befehl.ts";
import { type BauErgebnis, type BauOptionen, erzeugerAusfuehrung, type ErzeugerDef, erzeugerLauf, type Fragen, type Parameter, type SkriptHilfe } from "../../api/erzeuger.ts";
import { type Abmelden, registriere } from "../../api/plugin.ts";
import { STARTWERTE, vorgabenMerken } from "../../api/daten.ts";
import { B, BAJONETT_KOPPLUNG, BAJONETT_VERSION, bajonettFest, bajonettMigrieren, BajonettSchema, bajonettPlan, bajonettVorgaben, PASSUNG_SPIEL, type BajonettParameter, type BajonettPlan } from "../../werkzeuge/bajonettgeometrie.ts";
import { EINS } from "../../api/mathe.ts";
import { durchgangsTiefeRing } from "../../api/geometrie.ts";
import { flach, mitObjekt, ohneObjekte, type SzObjekt } from "../../api/szene.ts";
import type { KernV2 } from "../../api/kern.ts";
import { bajonettBauen } from "./bauen.ts";
import { komma, tr } from "../../api/sprache.ts";
export const BAJONETT_KATALOG: Befehl = {id:"druck.bajonett",name:tr("Bajonett"),gruppe:"erzeuger",typ:"baustein",kategorie:"vorlagen",symbol:"↻",suchbegriffe:["baj","bayonet","drehverschluss","bajonett"],beschreibung:tr("Hals und Deckel mit 2–4 Nasen, Halteflanke und Rast")};
export function bajonettFragen(p: BajonettParameter): Fragen {
  const seite=(id:string,name:string,min:number,max:number,schritt:number):Feld=>({id,name,art:"regler",ort:"seite",abschnitt:tr("Maße"),einheit:"mm",min,max,schritt});
  const spiel=(id:"spiel"|"spielAxial",name:string):Feld=>({id,name,ort:"seite",abschnitt:ABSCHNITT_PASSUNG,einheit:"mm",min:.05,max:1.5,schritt:.05,startwert:PASSUNG_SPIEL[p.passung][id]});
  return {hinweis:tr("Bajonett – Maße einstellen, Enter erzeugt Hals und Deckel als verstellbares Paar"),felder:[
    seite("durchmesser","Ø Hals",15,180,1),seite("hoehe",tr("Halshöhe"),4,150,.1), {...seite("winkel",tr("Drehwinkel"),20,160,1),einheit:"°"},
    {...seite("wand",tr("Deckelwand (0 = auto 3)"),0,10,.1),startwert:0},{...seite("deckplatte",tr("Deckplatte"),STARTWERTE.hoehe.deckplatteMin,10,.1),startwert:B.deckplatte},{...seite("einfuehrung",tr("Einführschräge"),0,2,.1),startwert:B.einfuehrung},
    spiel("spiel",tr("Spiel radial (je Seite)")),spiel("spielAxial",tr("Spiel axial"))],gruppen:[
      {id:"nasen",name:tr("Nasen"),taste:"n",optionen:[2,3,4].map(n=>({wert:String(n),name:String(n)}))},
      {id:"passung",name:tr("Passung"),taste:"p",optionen:(["eng","normal","lose"] as const).map(w=>({wert:w,name:w,hinweis:tr`Spiel ${komma(String(PASSUNG_SPIEL[w].spiel))} radial und axial`}))},
      {id:"rast",name:tr("Rast"),taste:"r",optionen:["aus","sanft","fest"].map(w=>({wert:w,name:w}))},
      {id:"richtung",name:tr("Richtung zu"),taste:"d",ort:"seite",abschnitt:tr("Verschluss"),optionen:["rechts","links"].map(w=>({wert:w,name:w}))},
      {id:"flanke",name:tr("Flanke"),ort:"seite",abschnitt:tr("Verschluss"),optionen:[{wert:"45",name:"45°"},{wert:"flach",name:tr("flach")}]},
      {id:"hals",name:tr("Hals"),ort:"seite",abschnitt:tr("Verschluss"),optionen:[{wert:"rohr",name:tr("Rohr")},{wert:"voll",name:tr("voll")}]},
      {id:"druckstellung",name:tr("Lage"),ort:"seite",abschnitt:tr("Lage"),optionen:[{wert:"daneben",name:tr("daneben umgedreht")},{wert:"aufgesteckt",name:tr("aufgesteckt")}]},
    ]};
}
export const BAJONETT: ErzeugerDef<BajonettParameter,BajonettPlan> = {art:"bajonett",version:BAJONETT_VERSION,befehl:"druck.bajonett",name:tr("Bajonett"),mehrteilVorschau:true,schema:BajonettSchema,vorgaben:bajonettVorgaben,migrieren:bajonettMigrieren,kopplung:BAJONETT_KOPPLUNG,plan:bajonettPlan,bauen:bajonettBauen,fragen:bajonettFragen,ausfuehren:bajonettAusfuehren};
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
    const a=await k.frage({hinweis:tr("Mitte des Bajonett-Halses anklicken (Fang Zentrum)"),punkt:true,felder:[],fertigErlaubt:false});
    if(a.art!=="punkt"){k.ablehnen(tr("Mittelpunkt auf dem Boden oder einer ebenen Fläche anklicken"));continue;}
    if(a.punkt.normale && Math.abs(a.punkt.normale[2])<.9999){k.ablehnen(tr("Bajonett benötigt in dieser Version eine waagrechte Ebene"));continue;}
    const objekt=a.punkt.objekt?k.zustand().szene.objekte.get(a.punkt.objekt):undefined;
    const ziel=objekt?.art==="koerper"?objekt:undefined;
    if(ziel && a.punkt.tag!==undefined){const i=await k.kern.anfrage("info",{handle:ziel.handle});if(i.flaechen.find(f=>f.tag===a.punkt.tag)?.typ!=="eben"){k.ablehnen(tr("Bajonett auf einer ebenen Fläche ansetzen"));continue;}}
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
      fragen:(p:BajonettParameter)=>{const f=bajonettFragen(p);return {...f,gruppen:[...(f.gruppen??[]),{id:"ziel",name:tr("Ziel"),ort:"seite",abschnitt:tr("Ansetzen"),optionen:[{wert:"eigen",name:tr("eigener Körper")},{wert:"vereinen",name:tr("mit Körper vereinen")}]},{id:"oeffnung",name:tr("Öffnung"),ort:"seite",abschnitt:tr("Ansetzen"),optionen:[{wert:"geschlossen",name:tr("geschlossen")},{wert:"durchbrechen",name:tr("durchbrechen")}]}],info:[{wert:tr("Mit Körper vereinen: Ziel wird flach; Deckel bleibt mit gesperrten Passmaßen verstellbar.")}]};},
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
    if(!tiefe)throw new Error(tr("Wand unter dem Hals nicht messbar – geschlossen wählen"));
    const zugabe=B.einfuehrung;
    const w=await o.cache.werkzeug({art:"zylinder",rolle:"schaft",radius,basis:[punkt.p[0],punkt.p[1],punkt.p[2]-tiefe.tiefe-zugabe],achse:[0,0,1],hoehe:tiefe.tiefe+zugabe+p.hoehe+eps});
    vereinigt=await o.cache.teil(`bajonett:auf:${vereinigt}:${w}`,async h=>(await kern.anfrage("boolean",{art:"abziehen",ziel:vereinigt,werkzeuge:[w]},{signal:h.signal??o.signal})).koerper);
  }
  const i=await kern.anfrage("info",{handle:vereinigt},{signal:o.signal});if(!i.gueltig||i.koerper!==1)throw new Error(tr("Hals und Ziel müssen sich auf einer zusammenhängenden Fläche berühren"));
  hals.handle=vereinigt;hals.anordnung=[...EINS];
  return {...r,hinweise:[...r.hinweise,tr("Zielkörper wird flach; Deckel-Passmaße sind gesperrt.")]};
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
export const BAJONETT_SKRIPT:SkriptHilfe={ablauf:[tr("Mitte anklicken oder @x,y,z eingeben"), tr("Ø Hals, Halshöhe, Drehwinkel oder benannte Parameter eingeben"), tr("fertig übernimmt das Paar in einem Schritt")],hinweise:[tr("Keine globale Taste; Leertaste baj/bayonet/drehverschluss"), tr("passung=eng|normal|lose setzt spiel und spielAxial (0,15 / 0,2 / 0,3); danach frei änderbar (spiel=…, spielAxial=…)."), tr("Druckstellung daneben legt den Deckel umgedreht neben den Hals (Abstand 10).")],beispiele:[2,3].map(n=>({antworten:["@0,0,0","durchmesser=50",`nasen=${n}`,"flanke=flach","rast=aus","einfuehrung=0","fertig"],ergebnis:tr`Bajonett Ø50, ${n} Nasen, flache Halteflanke, ohne Rast und Fasen; Hals und umgedrehter Deckel`,erwartet:beispielSoll(n)}))};
export const bajonettAnmelden=():Abmelden=>registriere({id:"bajonett",name:tr("Bajonett"),erzeuger:[BAJONETT],befehle:[{katalog:BAJONETT_KATALOG,ausfuehrung:erzeugerAusfuehrung(BAJONETT),skript:BAJONETT_SKRIPT}]});
