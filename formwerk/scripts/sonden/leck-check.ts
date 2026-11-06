import { getOC, setOC, makeBox, measureArea, measureVolume } from "replicad";
import ocInit from "replicad-opencascadejs";
setOC(await ocInit({ print: () => {} }));
const oc = getOC();
const heap = () => (oc.wasmMemory as WebAssembly.Memory).buffer.byteLength;
const gc = async () => { (globalThis as any).gc?.(); await new Promise((r) => setTimeout(r, 0)); };
const box = makeBox([0, 0, 0], [40, 30, 20]).fillet(3);
(globalThis as any).halten = box;
const proben: Record<string, () => void> = {
  check: () => { const c = new oc.BRepCheck_Analyzer(box.wrapped, true); c.IsValid(); c.delete(); },
  checkOhneGeom: () => { const c = new oc.BRepCheck_Analyzer(box.wrapped, false); c.IsValid(); c.delete(); },
  volumen: () => { measureVolume(box as never); },
  flaeche: () => { measureArea(box as never); },
  flaechenTyp: () => { for (const f of box.faces) { f.geomType; f.center; f.normalAt(); } },
  kanten: () => { for (const k of box.edges) { k.geomType; k.length; k.pointAt(0.5); k.startPoint; } },
};
const nur = process.argv[2];
for (const [n, f] of Object.entries(proben).filter(([n]) => !nur || n === nur)) {
  for (let i = 0; i < 50; i++) f();
  await gc();
  const w: string[] = [];
  for (let j = 0; j < 6; j++) { const v = heap(); for (let i = 0; i < 300; i++) f(); await gc(); w.push(((heap() - v) / 2 ** 20).toFixed(0)); }
  console.log(n.padEnd(14), w.join(" "));
}
