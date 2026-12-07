/** Eigenständige Netzdiagnose und Verdickung in mm; keine Abhängigkeit vom CAD-Kern.
 * Gitterwerte werden trilinear durch eine flächenkonsistente Marching-Cubes-Variante
 * polygonisiert. Die kleinen Flächentabellen unten sind selbst hergeleitet.
 * Offene Netze: symmetrische Schale mit Gesamtdicke `dicke`; Richtung ohne Wirkung.
 * Geschlossene Netze: Ray-Parity bestimmt Material (auch bei Hohlräumen), unabhängig
 * von der Eingangswindung. Ausgabe: positive Windung zum leeren Raum, auch innen.
 * Diagnose-Kanten beziehen sich auf repräsentative Originalpunkte;
 * Dreiecknummern bleiben unverändert.
 * Auflösung ist eine Näherung: Details und Wände unter zwei Gitterzellen können
 * verschwinden. Grenzen: 256³ Gitterpunkte, eine Million Ein-/Ausgabedreiecke,
 * zwei Minuten für Gitter und Polygonisierung. Kein fremder Quellcode.
 */
import { tr } from "../sprache/sprache.ts";

export interface Dreiecksnetz { positions: Float32Array; indices: Uint32Array }
type Punkt = [number, number, number];
type Kante = [number, number];
interface Dreieck { punkte: [Punkt, Punkt, Punkt]; unten: Punkt; oben: Punkt; nummer: number }
interface Knoten { unten: Punkt; oben: Punkt; links?: Knoten; rechts?: Knoten; dreiecke?: Dreieck[] }
export interface NetzDiagnose {
  offeneKanten: Kante[];
  nichtMannigfaltigeKanten: Kante[];
  komponenten: number[][];
  selbstueberschneidungen: Kante[];
}
export interface WandMessung {
  minimum: number;
  stellen: { dreieck: number; dicke: number; position: Punkt }[];
  /** Schwerpunkt der Messstelle mit der dünnsten Wand (mm, Netzkoordinaten), damit man sie im Modell findet; null: keine Gegenwand. */
  duennsteStelle: Punkt | null;
  /** Flächengewichtetes 1-%-Perzentil: so dünn ist die Wand an der dünnsten 1 % der gemessenen Fläche (Infinity: keine Gegenwand). */
  perzentil1: number;
  /** Anteil der gemessenen Fläche (0…1), deren Wand dünner als die Mindestwand ist. */
  anteilUnter: number;
  /** Messstellen insgesamt und solche ohne gültige Gegenwand (Strahl tritt zuerst in Material ein: Windung passt dort nicht,
   *  oder ein anderes Teil durchdringt das eigene – „verdeckte Stellen“). */
  gemessen: number;
  ungueltig: number;
  /** Verdeckte Stellen (die `ungueltig` gezählten) eigens gemessen: Abstand bis zum ersten Austritt aus dem eigenen Teil
   *  (Dreiecke anderer Teile zählen nicht – bei sich durchdringenden Teilen die Wand des Teils für sich; in der
   *  Vereinigung kann sie dort dicker sein). Dünnster Wert (Infinity: keine), Lage und Anzahl unter der Mindestwand.
   *  Stehen nicht im Minimum oben – dort zählt nur, was der Strahl zuerst trifft. */
  verdecktMinimum: number;
  verdeckteStelle: Punkt | null;
  verdecktUnter: number;
}
const plus = (a: Punkt, b: Punkt): Punkt => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const minus = (a: Punkt, b: Punkt): Punkt => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const mal = (a: Punkt, s: number): Punkt => [a[0]*s, a[1]*s, a[2]*s];
const skalar = (a: Punkt, b: Punkt) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const kreuz = (a: Punkt, b: Punkt): Punkt => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const laenge = (a: Punkt) => Math.hypot(...a);
const punkt = (netz: Dreiecksnetz, i: number): Punkt => [netz.positions[3*i], netz.positions[3*i+1], netz.positions[3*i+2]];
const schluessel = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;

/** Exakt gleiche Positionen verschweißen, damit auch Dreieckssuppen funktionieren. `schweissen: false` behält die
 *  Punktnummern (aufgetrennte Kanten, reparatur.ts kantenAuftrennen) und prüft nur. */
function vorbereiten(netz: Dreiecksnetz, schweissen = true): Dreiecksnetz {
  if (!(netz.positions instanceof Float32Array) || !(netz.indices instanceof Uint32Array)
      || !netz.positions.length || !netz.indices.length || netz.positions.length%3 || netz.indices.length%3)
    throw new Error(tr('Ungültiges Dreiecksnetz: Positionen und Indizes müssen vollständige Dreiecke bilden.'));
  if (netz.indices.length/3 > 1_000_000 || netz.positions.length/3 > 3_000_000)
    throw new Error(tr('Das Netz ist zu groß (höchstens eine Million Dreiecke).'));
  const werte: number[] = [], zuordnung: number[] = [], bekannt = new Map<string, number>();
  for (let i=0; i<netz.positions.length/3; i++) {
    const p = punkt(netz,i);
    if (!p.every(Number.isFinite)) throw new Error(tr('Ungültiges Netz: Koordinaten müssen endlich sein.'));
    const s = schweissen ? p.join(',') : String(i);
    let j = bekannt.get(s);
    if (j === undefined) { j=werte.length/3; bekannt.set(s,j); werte.push(...p); }
    zuordnung.push(j);
  }
  const indizes = new Uint32Array(netz.indices.length);
  for (let i=0; i<indizes.length; i++) {
    const j = zuordnung[netz.indices[i]];
    if (j === undefined) throw new Error(tr('Ungültiges Netz: Punktindex außerhalb der Positionen.'));
    indizes[i]=j;
  }
  const ergebnis = { positions: new Float32Array(werte), indices: indizes };
  for (let i=0; i<indizes.length; i+=3) {
    const a=punkt(ergebnis,indizes[i]), b=punkt(ergebnis,indizes[i+1]), c=punkt(ergebnis,indizes[i+2]);
    if (laenge(kreuz(minus(b,a),minus(c,a)))===0) throw new Error(tr('Ungültiges Netz: Dreieck ohne Fläche.'));
  }
  return ergebnis;
}
function dreieckeBauen(netz: Dreiecksnetz): Dreieck[] {
  const ergebnis: Dreieck[]=[];
  for (let i=0;i<netz.indices.length;i+=3) {
    const punkte: [Punkt,Punkt,Punkt]=[punkt(netz,netz.indices[i]),punkt(netz,netz.indices[i+1]),punkt(netz,netz.indices[i+2])];
    ergebnis.push({punkte,nummer:i/3,unten:[0,1,2].map(a=>Math.min(...punkte.map(p=>p[a]))) as Punkt,
      oben:[0,1,2].map(a=>Math.max(...punkte.map(p=>p[a]))) as Punkt});
  }
  return ergebnis;
}
function baumBauen(dreiecke: Dreieck[]): Knoten {
  const unten: Punkt=[Infinity,Infinity,Infinity], oben: Punkt=[-Infinity,-Infinity,-Infinity];
  for (const d of dreiecke) for (let a=0;a<3;a++) { unten[a]=Math.min(unten[a],d.unten[a]); oben[a]=Math.max(oben[a],d.oben[a]); }
  if (dreiecke.length<=8) return {unten,oben,dreiecke};
  const spannen=minus(oben,unten), achse=spannen.indexOf(Math.max(...spannen));
  const sortiert=dreiecke.slice().sort((a,b)=>a.unten[achse]+a.oben[achse]-b.unten[achse]-b.oben[achse]);
  const mitte=Math.floor(sortiert.length/2);
  return {unten,oben,links:baumBauen(sortiert.slice(0,mitte)),rechts:baumBauen(sortiert.slice(mitte))};
}
function topologie(netz: Dreiecksnetz) {
  const kanten=new Map<string,{punkte:Kante;dreiecke:number[]}>();
  const nachbarn: number[][]=Array.from({length:netz.indices.length/3},()=>[]);
  for(let i=0;i<netz.indices.length;i+=3) for(let j=0;j<3;j++) {
    const a=netz.indices[i+j],b=netz.indices[i+(j+1)%3],s=schluessel(a,b);
    let k=kanten.get(s); if(!k) {k={punkte:[a,b],dreiecke:[]};kanten.set(s,k);} k.dreiecke.push(i/3);
  }
  const offeneKanten:Kante[]=[],nichtMannigfaltigeKanten:Kante[]=[];
  for(const k of kanten.values()) {
    if(k.dreiecke.length===1) offeneKanten.push(k.punkte);
    if(k.dreiecke.length>2) nichtMannigfaltigeKanten.push(k.punkte);
    for(let i=1;i<k.dreiecke.length;i++) {const a=k.dreiecke[0],b=k.dreiecke[i];nachbarn[a].push(b);nachbarn[b].push(a);}
  }
  const besucht=new Uint8Array(nachbarn.length),komponenten:number[][]=[];
  for(let i=0;i<nachbarn.length;i++) if(!besucht[i]) {
    const teil=[i];besucht[i]=1;
    for(let j=0;j<teil.length;j++) for(const n of nachbarn[teil[j]]) if(!besucht[n]) {besucht[n]=1;teil.push(n);}
    komponenten.push(teil);
  }
  return {offeneKanten,nichtMannigfaltigeKanten,komponenten,kanten};
}
const ueberlappt=(a:{unten:Punkt;oben:Punkt},b:{unten:Punkt;oben:Punkt})=>[0,1,2].every(i=>a.unten[i]<=b.oben[i]&&b.unten[i]<=a.oben[i]);
/** Trennachsen einschließlich Achsen in der Ebene für koplanare Dreiecke. */
function schneidet(a:Dreieck,b:Dreieck):boolean {
  const ea=a.punkte.map((p,i)=>minus(a.punkte[(i+1)%3],p));
  const eb=b.punkte.map((p,i)=>minus(b.punkte[(i+1)%3],p));
  const na=kreuz(ea[0],ea[1]),nb=kreuz(eb[0],eb[1]);
  const achsen=[na,nb,...ea.flatMap(e=>eb.map(f=>kreuz(e,f))),...ea.map(e=>kreuz(na,e)),...eb.map(e=>kreuz(nb,e))];
  return achsen.every(n=>{
    if(laenge(n)<1e-20)return true;
    const pa=a.punkte.map(p=>skalar(p,n)),pb=b.punkte.map(p=>skalar(p,n));
    return Math.max(...pa)>=Math.min(...pb)&&Math.max(...pb)>=Math.min(...pa);
  });
}
function ueberschneidungen(netz:Dreiecksnetz,baum:Knoten,dreiecke:Dreieck[]):Kante[] {
  const ergebnis:Kante[]=[];let versuche=0;
  for(const d of dreiecke) {
    const stapel=[baum];
    while(stapel.length) {
      const k=stapel.pop()!; if(!ueberlappt(d,k))continue;
      if(k.dreiecke) for(const e of k.dreiecke) {
        if(e.nummer<=d.nummer||!ueberlappt(d,e))continue;
        if(++versuche>10_000_000)throw new Error(tr('Die Überschneidungsprüfung ist zu aufwendig. Netz vereinfachen.'));
        // Nachbardreiecke sind hier bewusst ausgenommen (grobe Diagnose).
        if([0,1,2].some(i=>[0,1,2].some(j=>netz.indices[3*d.nummer+i]===netz.indices[3*e.nummer+j])))continue;
        if(schneidet(d,e))ergebnis.push([d.nummer,e.nummer]);
        if(ergebnis.length>100_000)throw new Error(tr('Zu viele Selbstüberschneidungen. Netz vereinfachen.'));
      } else stapel.push(k.links!,k.rechts!);
    }
  }
  return ergebnis;
}
// ueberschneidungen: false spart die teure Paarprüfung (große Netze, nur Topologie gebraucht) – dann leer
// verschweissen: false – Topologie nach Punktnummern (aufgetrennte Kanten bleiben getrennt); Überschneidungen immer verschweißt
export function netzPruefen(eingang:Dreiecksnetz,o:{ueberschneidungen?:boolean;verschweissen?:boolean}={}):NetzDiagnose {
  const netz=vorbereiten(eingang,o.verschweissen!==false),{offeneKanten,nichtMannigfaltigeKanten,komponenten}=topologie(netz);
  const original=new Map<string,number>();
  for(let i=0;i<eingang.positions.length/3;i++) {const s=punkt(eingang,i).join(',');if(!original.has(s))original.set(s,i);}
  const zuordnung=Array.from({length:netz.positions.length/3},(_,i)=>original.get(punkt(netz,i).join(','))!);
  const rueckweg=(k:Kante):Kante=>[zuordnung[k[0]],zuordnung[k[1]]];
  return {offeneKanten:offeneKanten.map(rueckweg),nichtMannigfaltigeKanten:nichtMannigfaltigeKanten.map(rueckweg),
    komponenten,selbstueberschneidungen:o.ueberschneidungen===false?[]:(()=>{const v=o.verschweissen===false?vorbereiten(eingang):netz,d=dreieckeBauen(v);return ueberschneidungen(v,baumBauen(d),d);})()};
}
function strahlKasten(p:Punkt,r:Punkt,k:Knoten,grenze=Infinity):boolean {
  let nah=0,fern=grenze;
  for(let a=0;a<3;a++) {
    if(r[a]===0) {if(p[a]<k.unten[a]||p[a]>k.oben[a])return false;}
    else {const t=(k.unten[a]-p[a])/r[a],u=(k.oben[a]-p[a])/r[a];nah=Math.max(nah,Math.min(t,u));fern=Math.min(fern,Math.max(t,u));}
  }
  return fern>=nah;
}
function strahlDreieck(p:Punkt,r:Punkt,d:Dreieck):number|undefined {
  const [a,b,c]=d.punkte,e=minus(b,a),f=minus(c,a),h=kreuz(r,f),det=skalar(e,h);
  if(Math.abs(det)<1e-14*laenge(e)*laenge(f))return;
  const s=minus(p,a),u=skalar(s,h)/det;if(u< -1e-10||u>1+1e-10)return;
  const q=kreuz(s,e),v=skalar(r,q)/det;if(v< -1e-10||u+v>1+1e-10)return;
  const t=skalar(f,q)/det;return t>0?t:undefined;
}
function treffer(p:Punkt,r:Punkt,baum:Knoten,auslassen=-1):number[] {
  const stapel=[baum],werte:number[]=[];
  while(stapel.length) {
    const k=stapel.pop()!;if(!strahlKasten(p,r,k))continue;
    if(k.dreiecke)for(const d of k.dreiecke) {if(d.nummer===auslassen)continue;const t=strahlDreieck(p,r,d);if(t!==undefined)werte.push(t);}
    else stapel.push(k.links!,k.rechts!);
  }
  werte.sort((a,b)=>a-b);
  return werte.filter((v,i)=>!i||v-werte[i-1]>1e-7*Math.max(1,Math.abs(v)));
}
const STRAHL:Punkt=[1,0.3713906763541037,0.529113287163];
const innen=(p:Punkt,b:Knoten)=>treffer(p,STRAHL,b).length%2===1;

/** Nur vollständig eingeschlossene Komponenten entfernen; berührende/schneidende bleiben. */
export function innengeometrieEntfernen(eingang:Dreiecksnetz,o:{verschweissen?:boolean}={}):Dreiecksnetz {
  const netz=vorbereiten(eingang,o.verschweissen!==false),t=topologie(netz),d=dreieckeBauen(netz);
  const zuordnung=new Uint32Array(d.length),geschlossen=t.komponenten.map(()=>true);
  t.komponenten.forEach((teil,j)=>{for(const i of teil)zuordnung[i]=j;});
  for(const k of t.kanten.values())if(k.dreiecke.length!==2)geschlossen[zuordnung[k.dreiecke[0]]]=false;
  const teile=t.komponenten.map((teil,j)=>({teil,baum:baumBauen(teil.map(i=>d[i])),geschlossen:geschlossen[j]}));
  const huellen=teile.filter(a=>a.geschlossen),beginn=Date.now();let paare=0;
  const behalten:number[]=[];
  for(const a of teile) {
    const entfernt=huellen.some(b=>{
      if(++paare>1_000_000||Date.now()-beginn>120_000)throw new Error(tr('Zu viele Komponenten für die Innenprüfung. Netz vereinfachen.'));
      if(a===b||![0,1,2].every(i=>a.baum.unten[i]>=b.baum.unten[i]&&a.baum.oben[i]<=b.baum.oben[i]))return false;
      const punkte=new Set(a.teil.flatMap(i=>Array.from(netz.indices.slice(3*i,3*i+3))));
      const toleranz=1e-8*Math.max(1,laenge(minus(b.baum.oben,b.baum.unten)));
      if(![...punkte].every(i=>{const p=punkt(netz,i);if(Date.now()-beginn>120_000)throw new Error(tr('Die Innenprüfung dauert zu lange. Netz vereinfachen.'));return abstand(p,b.baum)>toleranz&&innen(p,b.baum);}))return false;
      // Alle Eckpunkte innen genügt bei konkaven Hüllen nicht: auch Dreiecksquerungen ausschließen.
      for(const i of a.teil) {
        const stapel=[b.baum];while(stapel.length) {const k=stapel.pop()!;if(Date.now()-beginn>120_000)throw new Error(tr('Die Innenprüfung dauert zu lange. Netz vereinfachen.'));if(!ueberlappt(d[i],k))continue;
          if(k.dreiecke) {if(k.dreiecke.some(e=>schneidet(d[i],e)))return false;}else stapel.push(k.links!,k.rechts!);
        }
      }
      return true;
    });
    if(!entfernt)for(const i of a.teil)behalten.push(...netz.indices.slice(3*i,3*i+3));
  }
  // Lose Punkte ebenfalls entfernen, Eingabe bleibt unverändert.
  const benutzt=new Map<number,number>(),positionen:number[]=[],indizes=behalten.map(i=>{
    let j=benutzt.get(i);if(j===undefined){j=positionen.length/3;benutzt.set(i,j);positionen.push(...punkt(netz,i));}return j;
  });
  return {positions:new Float32Array(positionen),indices:new Uint32Array(indizes)};
}
function abstandQuadrat(p:Punkt,d:Dreieck):number {
  const [a,b,c]=d.punkte,ab=minus(b,a),ac=minus(c,a),ap=minus(p,a),n=kreuz(ab,ac),nn=skalar(n,n);
  const proj=minus(ap,mal(n,skalar(ap,n)/nn));
  const aa=skalar(ab,ab),bb=skalar(ab,ac),cc=skalar(ac,ac),u=skalar(proj,ab),v=skalar(proj,ac),det=aa*cc-bb*bb;
  const s=(u*cc-v*bb)/det,t=(v*aa-u*bb)/det;
  if(s>=0&&t>=0&&s+t<=1)return skalar(ap,n)**2/nn;
  let klein=Infinity;
  for(let i=0;i<3;i++) {const e=minus(d.punkte[(i+1)%3],d.punkte[i]),q=minus(p,d.punkte[i]);
    const rest=minus(q,mal(e,Math.max(0,Math.min(1,skalar(q,e)/skalar(e,e)))));klein=Math.min(klein,skalar(rest,rest));}
  return klein;
}
function kastenAbstand(p:Punkt,k:Knoten):number {
  let summe=0;for(let a=0;a<3;a++)summe+=Math.max(k.unten[a]-p[a],0,p[a]-k.oben[a])**2;return summe;
}
/** Abstand zum Netz, nach oben auf `grenze` gedeckelt (weiter entfernte Teilbäume werden gar nicht erst besucht). */
function abstand(p:Punkt,baum:Knoten,grenze=Infinity):number {
  let klein=grenze*grenze;const stapel=[baum];
  while(stapel.length) {
    const k=stapel.pop()!;if(kastenAbstand(p,k)>klein)continue;
    if(k.dreiecke)for(const d of k.dreiecke)klein=Math.min(klein,abstandQuadrat(p,d));
    else {const l=k.links!,r=k.rechts!;if(kastenAbstand(p,l)<kastenAbstand(p,r))stapel.push(r,l);else stapel.push(l,r);}
  }
  return Math.sqrt(klein);
}

// Eigenständig hergeleitete Würfelecken, Kanten und umlaufende Flächen (Marching Cubes).
// Keine übernommenen Tabellen oder fremder Quellcode. Mehrdeutige Schachbrettflächen
// verbindet der Mittelpunktwert; benachbarte Zellen treffen damit dieselbe Entscheidung.
const ECKEN:Punkt[]=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const KANTEN:Kante[]=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
const FLAECHEN=[{e:[0,1,2,3],k:[0,1,2,3]},{e:[4,5,6,7],k:[4,5,6,7]},
  {e:[0,1,5,4],k:[0,9,4,8]},{e:[1,2,6,5],k:[1,10,5,9]},
  {e:[2,3,7,6],k:[2,11,6,10]},{e:[3,0,4,7],k:[3,8,7,11]}];

/** `fortschritt(anteil)` wird je Gitterschicht gerufen (0…1); wirft er, endet die Rechnung (Abbruch). */
export function verdicken(eingang:Dreiecksnetz,o:{dicke:number;richtung:'innen'|'aussen';aufloesung:number;verschweissen?:boolean},fortschritt?:(anteil:number)=>void):Dreiecksnetz {
  if(!Number.isFinite(o.dicke)||o.dicke<=0||!Number.isFinite(o.aufloesung)||o.aufloesung<=0||!['innen','aussen'].includes(o.richtung))
    throw new Error(tr('Dicke und Auflösung müssen positiv und endlich sein; Richtung muss innen oder aussen sein.'));
  if(o.dicke<2*o.aufloesung)throw new Error(tr('Die Auflösung muss höchstens die halbe Dicke betragen.'));
  const netz=vorbereiten(eingang,o.verschweissen!==false),t=topologie(netz),baum=baumBauen(dreieckeBauen(netz));
  if(t.nichtMannigfaltigeKanten.length)throw new Error(tr('Das Eingangsnetz besitzt nicht-mannigfaltige Kanten.'));
  const offen=t.offeneKanten.length>0,h=o.aufloesung,rand=o.dicke+2*h;
  if([...baum.unten,...baum.oben].some(v=>Math.abs(v)*2**-23>h/16))
    throw new Error(tr('Die Koordinaten sind für diese Auflösung zu groß. Netz zum Ursprung verschieben.'));
  const ursprung=baum.unten.map(v=>v-rand) as Punkt;
  const groesse=baum.oben.map((v,a)=>Math.ceil((v-ursprung[a]+rand)/h)+1);
  const [nx,ny,nz]=groesse,anzahl=nx*ny*nz;
  if(groesse.some(v=>!Number.isSafeInteger(v)||v>256)||!Number.isSafeInteger(anzahl)||anzahl>256**3)
    throw new Error(tr('Das Gitter ist zu groß: höchstens 256 Gitterpunkte je Achse und 256³ insgesamt. Auflösung in mm vergrößern.'));
  const feld=new Float32Array(anzahl),beginn=Date.now();
  const ort=(x:number,y:number,z:number):Punkt=>[ursprung[0]+x*h,ursprung[1]+y*h,ursprung[2]+z*h];
  const nummer=(x:number,y:number,z:number)=>x+nx*(y+ny*z);
  // Nur Punkte nahe am Netz brauchen den genauen Wert: ein Nachbar eines Punkts in der Schale liegt höchstens
  // dicke + h·√3 vom Netz entfernt. Alle weiter entfernten sind sicher „leer“ (positiv) – ohne Suche und ohne Strahl.
  const nah=o.dicke+2*h;
  for(let z=0;z<nz;z++) {
    fortschritt?.(z/nz);
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++) {
    const i=nummer(x,y,z);if((i&4095)===0&&Date.now()-beginn>120_000)throw new Error(tr('Das Verdicken dauert zu lange. Netz vereinfachen oder Auflösung vergrößern.'));
    const p=ort(x,y,z),entfernung=abstand(p,baum,nah);
    let wert:number;
    if(offen)wert=entfernung-o.dicke/2;
    else {
      const s=entfernung>=nah?entfernung:innen(p,baum)?-entfernung:entfernung;
      wert=o.richtung==='aussen'?Math.max(-s,s-o.dicke):Math.max(s,-s-o.dicke);
    }
    // Symbolische Störung: Nullstellen liegen niemals genau auf Gitterecken.
    feld[i]=Math.abs(wert)<h*1e-3?h*1e-3:wert;
    }
  }
  fortschritt?.(1);
  const positionen:number[]=[],indizes:number[]=[],schnittpunkte=new Map<string,number>();
  for(let z=0;z<nz-1;z++)for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++) {
    const ids=ECKEN.map(e=>nummer(x+e[0],y+e[1],z+e[2])),werte=ids.map(i=>feld[i]);
    if(werte.every(v=>v>0)||werte.every(v=>v<0))continue;
    const nachbarn:number[][]=Array.from({length:12},()=>[]);
    const verbinden=(a:number,b:number)=>{nachbarn[a].push(b);nachbarn[b].push(a);};
    for(const f of FLAECHEN) {
      const schnitte=f.k.filter((_,j)=>(werte[f.e[j]]<0)!==(werte[f.e[(j+1)%4]]<0));
      if(schnitte.length===2)verbinden(schnitte[0],schnitte[1]);
      if(schnitte.length===4) {
        const mitte=f.e.reduce((s,e)=>s+werte[e],0)/4;
        for(let j=0;j<4;j++)if((werte[f.e[j]]<0)!==(mitte<0))verbinden(f.k[(j+3)%4],f.k[j]);
      }
    }
    const schnitt=(k:number)=>{
      const [a,b]=KANTEN[k],s=schluessel(ids[a],ids[b]);let i=schnittpunkte.get(s);
      if(i===undefined) {
        const anteil=werte[a]/(werte[a]-werte[b]),ea=ECKEN[a],eb=ECKEN[b];
        i=positionen.length/3;schnittpunkte.set(s,i);
        positionen.push(...ort(x+ea[0]+anteil*(eb[0]-ea[0]),y+ea[1]+anteil*(eb[1]-ea[1]),z+ea[2]+anteil*(eb[2]-ea[2])));
      }
      return i;
    };
    const besucht=new Set<number>();
    for(let k=0;k<12;k++)if(nachbarn[k].length&&!besucht.has(k)) {
      const ring:number[]=[];let jetzt=k,vorher=-1;
      do {besucht.add(jetzt);ring.push(schnitt(jetzt));const weiter=nachbarn[jetzt].find(v=>v!==vorher)!;vorher=jetzt;jetzt=weiter;}while(jetzt!==k&&ring.length<13);
      if(jetzt!==k||ring.length<3)throw new Error(tr('Die Gitterfläche konnte nicht geschlossen werden. Andere Auflösung wählen.'));
      const mitte:Punkt=[0,0,0];for(const i of ring)for(let a=0;a<3;a++)mitte[a]+=positionen[3*i+a]/ring.length;
      const m=positionen.length/3;positionen.push(...mitte);
      let orientierung=0;
      for(let j=0;j<ring.length;j++) {
        const a=ring[j],b=ring[(j+1)%ring.length];
        const pa=positionen.slice(3*a,3*a+3) as Punkt,pb=positionen.slice(3*b,3*b+3) as Punkt;
        const schwer=mal(plus(plus(pa,pb),mitte),1/3),lokal=schwer.map((v,i)=>(v-ursprung[i])/h-[x,y,z][i]);
        const ableitung:Punkt=[0,0,0];
        for(let e=0;e<8;e++)for(let achse=0;achse<3;achse++) {
          let faktor=ECKEN[e][achse]?1:-1;
          for(let b=0;b<3;b++)if(b!==achse)faktor*=ECKEN[e][b]?lokal[b]:1-lokal[b];
          ableitung[achse]+=werte[e]*faktor;
        }
        orientierung+=skalar(kreuz(minus(pa,mitte),minus(pb,mitte)),ableitung);
      }
      // Die gesamte Kontur erhält dieselbe Windung, auch an Sattelpunkten.
      for(let j=0;j<ring.length;j++) {
        const a=ring[j],b=ring[(j+1)%ring.length];
        if(orientierung>0)indizes.push(m,a,b);else indizes.push(m,b,a);
      }
    }
    if(indizes.length>3_000_000||positionen.length>4_500_000)throw new Error(tr('Das Ergebnis ist zu groß. Auflösung vergrößern.'));
    if(Date.now()-beginn>120_000)throw new Error(tr('Das Verdicken dauert zu lange. Auflösung vergrößern.'));
  }
  if(!indizes.length)throw new Error(tr('Die Schale ist bei dieser Auflösung leer. Auflösung verfeinern.'));
  let ergebnis:Dreiecksnetz;
  try { ergebnis=vorbereiten({positions:new Float32Array(positionen),indices:new Uint32Array(indizes)}); }
  catch { throw new Error(tr('Die Schale verliert durch Koordinatenrundung ihre Fläche. Netz zum Ursprung verschieben oder Auflösung ändern.')); }
  const pruefung=topologie(ergebnis);
  if(pruefung.offeneKanten.length||pruefung.nichtMannigfaltigeKanten.length)throw new Error(tr('Die Schale ist bei dieser Auflösung nicht mannigfaltig. Auflösung ändern.'));
  // Windung entlang gemeinsamer Kanten fortpflanzen; die Mehrheit der lokalen
  // Feldgradienten bestimmt pro zusammenhängender Hülle die Außenseite.
  const nachbarn: {nummer:number;gleich:boolean;kante:Kante}[][]=Array.from({length:indizes.length/3},()=>[]);
  for(const k of pruefung.kanten.values()) {
    const [a,b]=k.dreiecke;
    const vorwaerts=(i:number)=>[0,1,2].some(j=>ergebnis.indices[3*i+j]===k.punkte[0]&&ergebnis.indices[3*i+(j+1)%3]===k.punkte[1]);
    const gleich=vorwaerts(a)===vorwaerts(b);
    nachbarn[a].push({nummer:b,gleich,kante:k.punkte});nachbarn[b].push({nummer:a,gleich,kante:k.punkte});
  }
  // Zwei Flächen je Kante schließen punktförmige Verzweigungen nicht aus:
  // Der Flächenfächer um jeden Punkt muss genau einen geschlossenen Ring bilden.
  const haeufigkeit=new Uint32Array(ergebnis.positions.length/3),start=new Uint32Array(haeufigkeit.length);
  ergebnis.indices.forEach((v,i)=>{haeufigkeit[v]++;start[v]=Math.floor(i/3);});
  for(let v=0;v<haeufigkeit.length;v++) {
    let jetzt=start[v],vorher=-1,anzahl=0;
    do {
      const weiter=nachbarn[jetzt].find(n=>n.nummer!==vorher&&(n.kante[0]===v||n.kante[1]===v));
      if(!weiter||++anzahl>haeufigkeit[v])throw new Error(tr('Die Schale verzweigt sich an einem Punkt. Auflösung ändern.'));
      vorher=jetzt;jetzt=weiter.nummer;
    }while(jetzt!==start[v]);
    if(anzahl!==haeufigkeit[v])throw new Error(tr('Die Schale berührt sich an einem Punkt. Auflösung ändern.'));
  }
  const windung=new Int8Array(nachbarn.length);
  for(const teil of pruefung.komponenten) {
    const stapel=[teil[0]];windung[teil[0]]=1;let bilanz=0;
    while(stapel.length) {
      const a=stapel.pop()!;
      const pa=punkt(ergebnis,ergebnis.indices[3*a]),pb=punkt(ergebnis,ergebnis.indices[3*a+1]),pc=punkt(ergebnis,ergebnis.indices[3*a+2]);
      bilanz+=windung[a]*laenge(kreuz(minus(pb,pa),minus(pc,pa)));
      for(const b of nachbarn[a]) {
        const soll=windung[a]*(b.gleich?-1:1);
        if(windung[b.nummer]&&windung[b.nummer]!==soll)throw new Error(tr('Die Schale ist nicht orientierbar. Auflösung ändern.'));
        if(!windung[b.nummer]){windung[b.nummer]=soll;stapel.push(b.nummer);}
      }
    }
    for(const a of teil)if(windung[a]*(bilanz<0?-1:1)<0) {
      const i=3*a,b=ergebnis.indices[i+1];ergebnis.indices[i+1]=ergebnis.indices[i+2];ergebnis.indices[i+2]=b;
    }
  }
  return ergebnis;
}

/** Nächster Treffer entlang des Strahls (ohne das Dreieck `auslassen`); Teilbäume hinter dem bisher nächsten bleiben zu.
 * `austritt`: der Strahl verlässt dort das Material (Trefferfläche zeigt in Strahlrichtung). Liegen mehrere Treffer
 * gleich nah (Strahl durch eine gemeinsame Kante), genügt ein Austritt. */
function naechsterTreffer(p:Punkt,r:Punkt,baum:Knoten,auslassen:number):{t:number;austritt:boolean} {
  let best=Infinity,austritt=false;const stapel=[baum];
  while(stapel.length) {
    const k=stapel.pop()!;if(!strahlKasten(p,r,k,best*(1+1e-7)+1e-12))continue;
    if(k.dreiecke)for(const d of k.dreiecke) {
      if(d.nummer===auslassen)continue;const t=strahlDreieck(p,r,d);if(t===undefined)continue;
      const [a,b,c]=d.punkte,raus=skalar(kreuz(minus(b,a),minus(c,a)),r)>0,gleich=best<Infinity&&Math.abs(t-best)<=1e-7*Math.max(1,best);
      if(gleich)austritt||=raus;else if(t<best){best=t;austritt=raus;}
    }
    else stapel.push(k.links!,k.rechts!);
  }
  return {t:best,austritt};
}

/** Nächster Austritt aus dem eigenen Teil entlang des Strahls: Eintritte und Dreiecke anderer Teile (`teil` je
 * Dreieck) werden übergangen, ebenso das Dreieck `auslassen`. */
function naechsterAustritt(p:Punkt,r:Punkt,baum:Knoten,auslassen:number,teil:Int32Array):number {
  let best=Infinity;const stapel=[baum],eigenes=teil[auslassen];
  while(stapel.length) {
    const k=stapel.pop()!;if(!strahlKasten(p,r,k,best))continue;
    if(k.dreiecke)for(const d of k.dreiecke) {
      if(d.nummer===auslassen||teil[d.nummer]!==eigenes)continue;const [a,b,c]=d.punkte;
      if(skalar(kreuz(minus(b,a),minus(c,a)),r)<=0)continue;
      const t=strahlDreieck(p,r,d);if(t!==undefined&&t<best)best=t;
    }
    else stapel.push(k.links!,k.rechts!);
  }
  return best;
}

/** Teil je Dreieck: Dreiecke mit gemeinsamem Punkt gehören zusammen (Union-Find über die verschweißten Punkte). */
function teileJeDreieck(netz:Dreiecksnetz):Int32Array {
  const eltern=new Int32Array(netz.positions.length/3).map((_,i)=>i);
  const wurzel=(x:number)=>{while(eltern[x]!==x)x=eltern[x]=eltern[eltern[x]];return x;};
  const ix=netz.indices;
  for(let i=0;i<ix.length;i+=3)for(let e=1;e<3;e++){const a=wurzel(ix[i]),b=wurzel(ix[i+e]);if(a!==b)eltern[b]=a;}
  const teil=new Int32Array(ix.length/3);
  for(let d=0;d<teil.length;d++)teil[d]=wurzel(ix[3*d]);
  return teil;
}

/** Messung je Dreiecksschwerpunkt entlang −Normale bis zum nächsten Austritt aus dem Material. Eingangswindung muss
 * nach außen zeigen (Hohlraumflächen nach innen). Infinity bedeutet: kein Gegentreffer. Trifft der Strahl zuerst auf
 * eine Fläche, durch die er ins Material eintritt, stimmt die Windung dort nicht – die Stelle zählt als `ungueltig`
 * statt als Wand (sonst würde ein Spalt vor dem Teil als Wand gemessen). Dasselbe geschieht, wo ein anderes Teil das
 * eigene durchdringt – dort kann sich eine echte dünne Stelle verbergen. Deshalb werden diese verdeckten Stellen eigens
 * bis zum ersten Austritt aus dem eigenen Teil gemessen (verdecktMinimum, verdeckteStelle, verdecktUnter): die Wand des
 * Teils für sich, ohne das durchdringende Teil. In der Vereinigung kann die Wand dort dicker sein – der Wert ist eine
 * Warnung, keine Messung der fertigen Wand.
 * Stichprobe, kein Beweis einer globalen Mindestdicke zwischen den Messstellen;
 * `jedes` > 1 misst nur jedes n-te Dreieck (große Netze).
 * Echte Messerkanten und Platten unter der Wandstärke melden zu Recht sehr kleine Werte; deshalb neben dem Minimum
 * das flächengewichtete 1-%-Perzentil und der Flächenanteil unter `min`.
 */
export function mindestwand(eingang:Dreiecksnetz,min:number,jedes=1):WandMessung {
  if(!Number.isFinite(min)||min<=0)throw new Error(tr('Die Mindestwandstärke muss positiv und endlich sein.'));
  const netz=vorbereiten(eingang),d=dreieckeBauen(netz),baum=baumBauen(d),stellen:WandMessung['stellen']=[];
  const anzahl=Math.ceil(d.length/Math.max(1,jedes)),dicken=new Float64Array(anzahl),flaechen=new Float64Array(anzahl);
  let minimum=Infinity,duennsteStelle:Punkt|null=null,gemessen=0,ungueltig=0,flaecheGesamt=0,flaecheUnter=0;
  let verdecktMinimum=Infinity,verdeckteStelle:Punkt|null=null,verdecktUnter=0,teil:Int32Array|null=null;
  for(const dreieck of d) {
    if(jedes>1&&dreieck.nummer%jedes)continue; // Stichprobe: nur jedes `jedes`-te Dreieck messen
    const [a,b,c]=dreieck.punkte,n=kreuz(minus(b,a),minus(c,a)),l=laenge(n),richtung=mal(n,-1/l);
    const position=mal(plus(plus(a,b),c),1/3);
    const treffer=naechsterTreffer(position,richtung,baum,dreieck.nummer);
    const flaeche=l/2;
    if(Number.isFinite(treffer.t)&&!treffer.austritt) {
      ungueltig++;
      teil??=teileJeDreieck(netz); // nur wenn es verdeckte Stellen gibt
      const aus=naechsterAustritt(position,richtung,baum,dreieck.nummer,teil);
      if(aus<verdecktMinimum){verdecktMinimum=aus;verdeckteStelle=position;}
      if(aus<min)verdecktUnter++;
      continue;
    }
    const dicke=treffer.t;
    dicken[gemessen]=dicke;flaechen[gemessen]=flaeche;gemessen++;flaecheGesamt+=flaeche;
    if(dicke<minimum){minimum=dicke;duennsteStelle=position;}
    if(dicke<min){stellen.push({dreieck:dreieck.nummer,dicke,position});flaecheUnter+=flaeche;}
  }
  // Flächengewichtetes Perzentil: sortieren nach Dicke, bis 1 % der Fläche erreicht ist
  const reihe=Array.from({length:gemessen},(_,i)=>i).sort((x,y)=>dicken[x]<dicken[y]?-1:dicken[x]>dicken[y]?1:0); // Infinity-sicher
  let perzentil1=Infinity,summe=0;
  for(const i of reihe){summe+=flaechen[i];if(summe>=0.01*flaecheGesamt){perzentil1=dicken[i];break;}}
  return {minimum,stellen,duennsteStelle,perzentil1,anteilUnter:flaecheGesamt>0?flaecheUnter/flaecheGesamt:0,gemessen:gemessen+ungueltig,ungueltig,verdecktMinimum,verdeckteStelle,verdecktUnter};
}
