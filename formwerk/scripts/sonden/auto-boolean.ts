import { setOC } from "replicad";
import ocInit from "replicad-opencascadejs";
import { WasmKern } from "../../src/kern2/wasm/wasmkern.ts";
setOC(await ocInit({ print: () => {} }));
const k = new WasmKern();
const platte = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [60, 40, 5] } })).koerper;
const kurve = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[10, 10, 5], [20, 10, 5], [20, 20, 5], [10, 20, 5]] } })).kurve;
const [region] = (await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 5], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [kurve] })).regionen;
for (const [name, f] of [
  ["messen", () => k.anfrage("messen", { a: { handle: region }, b: { handle: platte } })],
  ["info", () => k.anfrage("info", { handle: region })],
  ["probe", () => k.anfrage("hochziehen", { profil: region, hoehe: 0.01, richtung: [0, 0, 1], boolean: { art: "schneiden", ziel: platte } })],
  ["vereinen", () => k.anfrage("hochziehen", { profil: region, hoehe: 5, richtung: [0, 0, 1], boolean: { art: "vereinen", ziel: platte } })],
] as const) {
  try { console.log(name, JSON.stringify(await (f as () => Promise<unknown>)()).slice(0, 120)); } catch (e) { console.log(name, "FEHLER", (e as Error).message); }
}
