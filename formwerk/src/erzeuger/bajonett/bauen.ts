// F6b: G5-Cache; Hals und Deckel je ein Boolean, Rast ein weiteres.
import type { Handle, KernV2, Matrix4 } from "../../kern2/protokoll.ts";
import { B, type BajonettPlan, type BajonettProfil } from "../../werkzeuge/bajonettgeometrie.ts";
import { verschiebung } from "../../werkzeuge/mathe.ts";
import type { BauErgebnis, BauOptionen } from "../typen.ts";
export async function bajonettTeileBauen(kern: KernV2, p: BajonettPlan, o: BauOptionen): Promise<{ hals: Handle; deckel: Handle }> {
  const drehen = (w: BajonettProfil) => o.cache.werkzeug({ art:"drehprofil", ...w });
  const boolean = (art: "vereinen" | "abziehen", ziel: Handle, werkzeuge: Handle[]) => o.cache.teil(`bajonett:${art}:${ziel}:${werkzeuge.join(",")}`, async h => (await kern.anfrage("boolean", { art, ziel, werkzeuge }, { signal:h.signal ?? o.signal })).koerper);
  const rohr = await drehen(p.hals), nasen: Handle[] = [];
  for (const n of p.nasen) nasen.push(await drehen(n));
  const hals = await boolean("vereinen", rohr, nasen), topf = await drehen(p.deckel), nut: Handle[] = [];
  for (const n of p.ausschnitte) nut.push(await drehen(n));
  let deckel = await boolean("abziehen", topf, nut);
  if (p.rast.length) {
    const rasten: Handle[] = [];
    for (const r of p.rast) rasten.push(await o.cache.werkzeug({ art:"zylinder", rolle:"schaft", basis:r.mitte, achse:[0,0,1], radius:r.radius, hoehe:r.hoehe }));
    deckel = await boolean("vereinen", deckel, rasten);
  }
  for (const [name,handle] of [["Hals",hals],["Deckel",deckel]] as const) {
    const i = await kern.anfrage("info", {handle}, {signal:o.signal});
    if (!i.gueltig || i.koerper !== 1 || !(i.volumen>0)) throw new Error(`Bajonett ${name}: ungültig oder ${i.koerper} Körper`);
  }
  return {hals,deckel};
}
export async function bajonettBauen(kern: KernV2, p: BajonettPlan, o: BauOptionen): Promise<BauErgebnis> {
  const r = await bajonettTeileBauen(kern,p,o), ra=p.aussenRadius, ab=B.ablageAbstand;
  const m=p.parameter.mitte;
  const halsM = verschiebung(m);
  const umgedreht = (x:number, oben:number): Matrix4 => [1,0,0,0, 0,-1,0,0, 0,0,-1,0, x+m[0],m[1],oben+m[2],1];
  const teile: BauErgebnis["teile"] = [
    {rolle:"hals",name:`Bajonett Ø${p.parameter.durchmesser} Hals`,handle:r.hals,anordnung:halsM,druckOben:[0,0,1],druckbar:true},
    {rolle:"deckel",name:`Bajonett Ø${p.parameter.durchmesser} Deckel`,handle:r.deckel,anordnung:p.parameter.druckstellung==="daneben"?umgedreht(2*ra+ab,p.oben):halsM,druckOben:[0,0,-1],druckbar:true},
  ];
  return {teile,info:[{name:"Axialspiel",wert:`${p.axialspiel.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mm · θmax ${p.winkelMax.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`}],hinweise:[]};
}
