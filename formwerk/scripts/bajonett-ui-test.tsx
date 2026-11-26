// Echter ReglerPanel-SSR: Vite bündelt TSX, ohne Electron/Browser.
import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
Object.defineProperty(globalThis,"document",{configurable:true,value:{querySelectorAll:()=>[],querySelector:()=>null,activeElement:null}});
const {ReglerPanel}=await import("../src/app/ui/ReglerPanel.tsx");
const {bajonettFragen,BAJONETT_SKRIPT}=await import("../src/erzeuger/bajonett/befehl.ts");
const {bajonettPlan,bajonettVorgaben}=await import("../src/werkzeuge/bajonettgeometrie.ts");
const {anforderung}=await import("../src/befehle/rahmen.ts");
const {einstellen}=await import("../src/zustand/einstellungen.ts");
einstellen("abschnitteOffen",["Passung"]); // Passung aufgeklappt (sonst nur der Titel)
const p=bajonettVorgaben(), plan=bajonettPlan(p);assert.ok(plan.ok);
const fragen=bajonettFragen(p);
const f={...fragen,hinweis:fragen.hinweis!,punkt:false,fertigErlaubt:true,beantworten:()=>{},info:plan.info};
anforderung.value=f;
const html=render(<ReglerPanel f={f}/>);
// Startwerte: Spiel 0,2 radial und axial → Axialspiel 0,2 + 0,2·√2 = 0,48, θmax 95,0°
for(const text of ["Ø Hals","Halshöhe","Drehwinkel","Einführschräge","Deckplatte","Richtung zu","Flanke","Lage","Passung","Spiel radial (je Seite)","Spiel axial","0,48","95,0"])assert.ok(html.includes(text),text);
for(const text of ["Probering","Schichtraster","Drucker","Profil"])assert.ok(!html.includes(text),`${text} gibt es seit 0.8.6 nicht mehr`);
assert.ok(html.includes('type="range"'));
einstellen("abschnitteOffen",[]);
assert.equal(BAJONETT_SKRIPT.beispiele?.length,2);
console.log("3/3 Bajonett-SSR-Tests grün: Regler/Felder, Passungsinfo, Skriptbeispiele");
