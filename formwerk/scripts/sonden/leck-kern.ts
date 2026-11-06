import { getOC, setOC } from "replicad";
import ocInit from "replicad-opencascadejs";
import { WasmKern } from "../../src/kern2/wasm/wasmkern.ts";
setOC(await ocInit({ print: () => {} }));
const k = new WasmKern();
const heap = () => (getOC().wasmMemory as WebAssembly.Memory).buffer.byteLength;
const gc = async () => { (globalThis as any).gc?.(); await new Promise((r) => setTimeout(r, 0)); };
const BETT = { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } as any;
const q0 = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 30, 20] } })).koerper;
const kante = (await k.anfrage("info", { handle: q0 })).kanten.find((e) => Math.abs(e.mitte[0] - 40) < 1e-6 && Math.abs(e.mitte[1] - 30) < 1e-6)!.tag;
const rund = (await k.anfrage("rundung", { koerper: q0, kanten: [kante], radius: 3 })).koerper;
const proben: Record<string, () => Promise<unknown>> = {
  quader: () => k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 30, 20] } }),
  info: () => k.anfrage("info", { handle: rund }),
  rundung: () => k.anfrage("rundung", { koerper: q0, kanten: [kante], radius: 3 }),
  rundungFehler: () => k.anfrage("rundung", { koerper: q0, kanten: [kante], radius: 50 }).catch(() => 0),
  tessellieren: () => k.anfrage("tessellieren", { handle: rund, qualitaet: "vorschau" }),
  kurve: () => k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[5, 5, 0], [15, 5, 0], [15, 15, 0], [5, 15, 0]] } }),
  einbacken: () => k.anfrage("einbacken", { handle: q0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] }),
  boolean: async () => k.anfrage("boolean", { art: "abziehen", ziel: rund, werkzeuge: [q0] }).catch(() => 0),
};
const kurve = (await proben.kurve()) as any;
proben.regionen = () => k.anfrage("regionen", { ebene: BETT, kurven: [kurve.kurve] });
const region = ((await proben.regionen()) as any).regionen[0];
proben.hochziehen = () => k.anfrage("hochziehen", { profil: region, hoehe: -5 });
proben.hochziehenBool = () => k.anfrage("hochziehen", { profil: region, hoehe: -5, boolean: { art: "abziehen", ziel: rund } });
const geschrieben = await k.anfrage("schreiben", { handle: rund });
proben.messen = () => k.anfrage("messen", { a: { handle: q0 }, b: { punkt: [0, 0, 50] } });
proben.schreiben = () => k.anfrage("schreiben", { handle: rund });
proben.lesen = () => k.anfrage("lesen", geschrieben);
proben.hochziehenKurve = () => k.anfrage("hochziehen", { profil: kurve.kurve, hoehe: 5 });
proben.nichtGefunden = () => k.anfrage("rundung", { koerper: q0, kanten: [987654321], radius: 2 }).catch(() => 0);
proben.zyklus = async () => {
  const q = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 30, 20] } })).koerper;
  const e = await k.anfrage("einbacken", { handle: q, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] });
  await k.anfrage("tessellieren", { handle: rund, qualitaet: "vorschau" });
  await k.anfrage("info", { handle: rund });
  await k.anfrage("messen", { a: { handle: e.handle }, b: { punkt: [0, 0, 50] } });
  const c = (await proben.kurve()) as any;
  const w = await k.anfrage("hochziehen", { profil: c.kurve, hoehe: 5 });
  await k.anfrage("lesen", await k.anfrage("schreiben", { handle: w.koerper }));
};
proben.zyklusOhneInfo = async () => {
  const q = (await k.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [40, 30, 20] } })).koerper;
  await k.anfrage("einbacken", { handle: q, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] });
  const c = (await proben.kurve()) as any;
  const w = await k.anfrage("hochziehen", { profil: c.kurve, hoehe: 5 });
  await k.anfrage("lesen", await k.anfrage("schreiben", { handle: w.koerper }));
};
const lebend = [q0, rund, kurve.kurve, region];
const nur = process.argv[2];
for (const [name, f] of Object.entries(proben).filter(([n]) => !nur || n === nur)) {
  for (let i = 0; i < 20; i++) await f();
  await k.anfrage("aufraeumen", { lebend }); await gc();
  const fenster: string[] = [];
  for (let w = 0; w < (Number(process.argv[3]) || 5); w++) {
    const v = heap();
    for (let i = 0; i < 200; i++) { await f(); if (i % 20 === 19) { await k.anfrage("aufraeumen", { lebend }); if (process.env.OFT_GC) await gc(); } }
    await k.anfrage("aufraeumen", { lebend }); await gc();
    fenster.push(((heap() - v) / 2 ** 20).toFixed(0));
  }
  console.log(name.padEnd(16), "MB je 200 Aufrufe:", fenster.join(" "), " Handles:", (await k.anfrage("status", {})).handles);
}
