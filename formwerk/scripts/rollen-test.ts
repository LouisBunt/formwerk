import { flachDrehung, netzAuflage } from "../src/import/flach.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { mitObjekt } from "../src/szene/szene.ts";
import { erzeugerDef } from "../src/erzeuger/registry.ts";
import { BohrungVorgabenSchema } from "../src/daten/schema.ts";
import { bohrungMerken } from "../src/zustand/einstellungen.ts";
// Rollen und Parameter per Fern: reale Befehle und Kerngeometrie, beide Kerne; analytische Hüllen und Volumen.
import assert from "node:assert/strict";
import { kernSetzen, zustand, verlaufStand, stand, uebernehmen } from "../src/app/zustand.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { transformAnmelden } from "../src/werkzeuge/transform.ts";
import { ausfuehren, type FernKontext } from "../src/fern/verteiler.ts";
import { rollenNachfuehren } from "../src/szene/rollen.ts";
import { projektSchreiben, projektLesen, alsZustand } from "../src/app/projekt.ts";
import type { Methode, Params, Ergebnis } from "../src/fern/protokoll.ts";
import { erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
const nativ = process.argv.includes("--kern=nativ");
const kern = nativ ? await (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern() : await (async () => {
  (await import("replicad")).setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
})();
kernSetzen(kern); katalogAnmelden(); grundwerkzeugeAnmelden(); transformAnmelden();
(await import("../src/werkzeuge/bohrung.ts")).bohrungAnmelden();
(await import("../src/werkzeuge/anordnen.ts")).anordnenAnmelden();
(await import("../src/werkzeuge/masse.ts")).masseAnmelden();
(await import("../src/werkzeuge/pushpull.ts")).pushpullAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
regionenStarten(); methodenSzeneAnmelden(); methodenBefehlAnmelden(); methodenStapelAnmelden(); erzeugerMethodenAnmelden();
const kx: FernKontext = { methode: "status", signal: new AbortController().signal, client: { id: 1, name: "C-Test", cwd: null }, zeitlimitMs: 600000 };
const ruf = <M extends Methode>(m: M, p: Params<M>) => ausfuehren(m, p, { ...kx, methode: m }) as Promise<Ergebnis<M>>;
let n = 0;
const test = async (name: string, f: () => Promise<void>) => { await ruf("projekt.neu", { verwerfen: true }); await f(); console.log(`✓ ${++n} ${name}`); };
const quader = (parameter = { ecke: [0,0,0], groesse: [20,20,10] }, name = "Platte") => ruf("befehl.ausfuehren", { id: "koerper.quader", parameter, name });
const info = (id: string) => ruf("objekt.info", { id, detail: "voll" });
await test("Parameter und Alias; Breite symmetrisch, Höhe bleibt am Boden", async () => {
  const q = await ruf("befehl.ausfuehren", { id: "koerper.quader", parameter: { ecke:[0,0,0], groesse:[20,20,10] }, name:"Platte", als:"$platte" });
  assert.equal(zustand.peek().szene.objekte.get(q.neu[0]!)!.name, "Platte"); assert.equal(q.aliase?.$platte, q.neu[0]);
  await ruf("befehl.ausfuehren", { id:"bearbeiten.mass", parameter:{ a:{objekt:"Platte",rolle:"links"}, b:{objekt:"Platte",rolle:"rechts"}, wert:25 } });
  const i = await info(q.neu[0]!); assert.equal(i.geometrie?.volumen, 5000);
  await ruf("befehl.ausfuehren", { id:"bearbeiten.mass", parameter:{ a:{objekt:"Platte",rolle:"unten"}, b:{objekt:"Platte",rolle:"oben"}, wert:15 } });
  assert.equal((await info(q.neu[0]!)).geometrie?.volumen, 7500);
});
await test("Rollen bleiben nach Boolean und Versatz erhalten, einschließlich Werkzeugpräfix", async () => {
  const q = await quader(); await quader({ecke:[5,5,2],groesse:[10,10,10]}, "hohlraum");
  await ruf("befehl.ausfuehren", { id:"koerper.abziehen", auswahl:{objekte:["Platte","hohlraum"]} });
  const i = await info(q.neu[0]!); assert.ok(i.rollen?.some((r) => r.name === "hohlraum.links"));
  const z = zustand.peek(); const bytes = await projektSchreiben(z); const geladen = alsZustand(await projektLesen(bytes));
  assert.deepEqual((geladen.szene.objekte.get(q.neu[0]!) as any).rollen, (z.szene.objekte.get(q.neu[0]!) as any).rollen);
  await ruf("befehl.ausfuehren", { id:"bearbeiten.versatz", parameter:{flaechen:{objekt:"Platte",rolle:"oben"},abstand:2} });
  assert.ok((await info(q.neu[0]!)).rollen?.some((r) => r.name === "hohlraum.links"));
});
await test("Kopie und Verschieben sind ein Geometrieschritt", async () => {
  await quader(); const vorher = verlaufStand.peek().liste.filter((s) => !s.nurAuswahl).length;
  const r = await ruf("befehl.ausfuehren", { id:"transform.verschieben", parameter:{um:[100,0,0],kopie:true} });
  assert.equal(r.neu.length,1); assert.equal(zustand.peek().szene.objekte.size,2);
  assert.equal(verlaufStand.peek().liste.filter((s) => !s.nurAuswahl).length, vorher+1);
});
await test("Freie Spiegelebene und lineares Muster", async () => {
  await quader(); const q = await ruf("befehl.ausfuehren", {id:"transform.spiegeln",parameter:{ebene:"yz"}}); assert.equal(q.neu.length,1);
  await ruf("befehl.ausfuehren", {id:"transform.muster",parameter:{art:"linear",richtung:[1,0,0],abstand:100,anzahl:4}});
  assert.equal(zustand.peek().szene.objekte.size,5);
});
await test("Verlauf lesen/springen: Epoche schützt Indizes; offener Fernbefehl sperrt Sprung", async () => {
  await quader(); const v = await ruf("verlauf.lesen", {}); assert.ok(v.liste.length > 1);
  await ruf("verlauf.springen", {index:0,epoche:v.epoche,erwarteterStand:stand.peek()}); assert.equal(zustand.peek().szene.objekte.size,0);
  await assert.rejects(ruf("verlauf.springen", {index:1,epoche:v.epoche}), /Verlauf geändert/);
  await ruf("befehl.ausfuehren", {id:"koerper.quader",offenLassen:true});
  const vv = await ruf("verlauf.lesen", {}); await assert.rejects(ruf("verlauf.springen", {index:0,epoche:vv.epoche}), /läuft|offen|Befehl/);
  await ruf("befehl.abbrechen", {});
});
await test("Schema aller angemeldeten Erzeuger: kein internes Feld, Standards gültig; ohne Parameter anlegen", async () => {
  const schema = await ruf("befehle.liste", {ids:["koerper.quader"],detail:"schema"});
  assert.deepEqual(schema.befehle.map((b) => b.id),["koerper.quader"]);
  const s = await ruf("erzeuger.schema", {}); assert.ok(s.erzeuger.length >= 4);
  for (const e of s.erzeuger) assert.ok(!Object.keys(e.standard).includes("oref"));
  // Rollen sind eine Angabe an der Definition (ErzeugerDef.rollen), keine Tabelle im Fern-Code
  const rollenVon = (art: string) => s.erzeuger.find((e) => e.art === art)?.rollen;
  assert.deepEqual(rollenVon("quader"), ["unten", "oben", "vorne", "hinten", "links", "rechts"]);
  assert.deepEqual(rollenVon("zylinder"), ["boden", "deckel", "mantel"]);
  assert.deepEqual(rollenVon("kugel"), ["kugel"]);
  assert.deepEqual(rollenVon("gehaeuse"), []);
  const g = await ruf("erzeuger.anlegen", {art:"gehaeuse"}); assert.ok(g.neu.length >= 2);
  const b = [...zustand.peek().szene.objekte.values()].find((o) => o.art === "koerper" && o.erzeuger?.satz?.rolle === "boden")!;
  assert.ok(b);
});
await test("Erzeuger-Schema als Kurztext: Felder mit Typ, Vorgabe und Grenzen, Rollen – viel kürzer als das JSON-Schema", async () => {
  const { kurzfassung } = await import("../src/fern/client.ts");
  const r = await ruf("erzeuger.schema", {art:"quader"});
  const t = kurzfassung("erzeuger.schema", r).join("\n");
  assert.match(t, /^quader \(Version \d+\)/m);
  assert.match(t, /Rollen: unten, oben, vorne, hinten, links, rechts/);
  assert.ok(t.length < JSON.stringify(r).length / 2, `${t.length} vs ${JSON.stringify(r).length}`);
  const alle = kurzfassung("erzeuger.schema", await ruf("erzeuger.schema", {})).join("\n");
  assert.ok(alle.length < 12000, `alle Erzeuger: ${alle.length} Zeichen`);
});
await test("Erzeuger-Listen als JSON und flacher Satzpartner nur nach trotzdem", async () => {
  const g = await ruf("erzeuger.anlegen",{art:"gehaeuse",parameter:{oeffnungen:[]},ablage:"mitte"});
  const ids = g.neu.map((o) => typeof o === "string" ? o : o.id);
  const boden = zustand.peek().szene.objekte.get(ids[0]!)!;
  const partner = zustand.peek().szene.objekte.get(ids[1]!)!;
  assert.equal(partner.art,"koerper");
  if (partner.art !== "koerper") return;
  uebernehmen("Deckel flach",{...zustand.peek(),szene:mitObjekt(zustand.peek().szene,{...partner,erzeuger:undefined})});
  await assert.rejects(ruf("erzeuger.setzen",{id:boden.id,parameter:{hoehe:35}}),/flach/);
  await ruf("erzeuger.setzen",{id:boden.id,parameter:{hoehe:35},trotzdem:true});
});
await test("Erzeuger-Schemas: alle öffentlichen Standards bestehen das Originalschema", async () => {
  for (const e of (await ruf("erzeuger.schema",{})).erzeuger) {
    const def = erzeugerDef(e.art)!;
    assert.ok(def.schema.safeParse({...def.vorgaben(),...e.standard}).success,e.art);
  }
});
await test("Zylinder- und Kugelrollen bleiben beim parametrischen Neurechnen gültig", async () => {
  for (const art of ["zylinder","kugel"]) {
    const g = await ruf("erzeuger.anlegen",{art}); const id = (g.neu[0] as {id:string}).id;
    await ruf("erzeuger.setzen",{id,parameter:{radius:8}});
    const rollen = (await info(id)).rollen!;
    const name = art === "zylinder" ? "mantel" : "kugel";
    const rolle = rollen.find((r) => r.name === name); assert.ok(rolle?.tags.length,name);
    await ruf("auswahl.setzen",{teile:[{objekt:id,rolle:name}]});
  }
});
await test("Bohrungsparameter nutzen feste Standards trotz zuletzt M8", async () => {
  const q = await quader(); bohrungMerken({...BohrungVorgabenSchema.parse({}),groesse:"M8",typ:"zylinderkopf",passung:"lose"});
  const r = await ruf("befehl.ausfuehren",{id:"koerper.bohrung",parameter:{orte:[[10,10,10]],groesse:"M3",typ:"durchgang"}});
  assert.ok(Math.abs((await info(q.neu[0]!)).geometrie!.volumen-(4000-Math.PI*1.8**2*10))<0.01);
  assert.ok(r.daten?.bohrungen);
  assert.ok((await info(q.neu[0]!)).rollen?.some((r) => r.name === "bohrung-1.wand"));
});
await test("Flacher Import: größte coplanare Netzfläche nach unten drehen", async () => {
  const normale = netzAuflage([{name:"Seitenfläche",positionen:new Float32Array([0,0,0,0,20,0,0,20,30,0,0,30]),indizes:new Uint32Array([0,1,2,0,2,3])}]);
  assert.ok(normale);
  const n = anwenden(flachDrehung(normale),normale);
  assert.ok(Math.hypot(n[0],n[1],n[2]+1)<1e-6);
});
await test("Geteilte und gelöschte Rollen", async () => {
  const r = rollenNachfuehren([{name:"oben",tags:[1]},{name:"weg",tags:[2]}], [{erzeugtAus: [], abbildung:[[1,[3,4]],[2,[]]]}]);
  assert.deepEqual(r.rollen,[{name:"oben",tags:[3,4]}]); assert.deepEqual(r.verloren,["weg"]);
});
console.log(`${n} Geometrie-Tests bestanden (${nativ ? "nativ" : "wasm"})`);
