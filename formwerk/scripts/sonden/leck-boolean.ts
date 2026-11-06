import { getOC, setOC, makeBox, makeCylinder } from "replicad";
import ocInit from "replicad-opencascadejs";
setOC(await ocInit({ print: () => {} }));
const oc = getOC();
const heap = () => (oc.wasmMemory as WebAssembly.Memory).buffer.byteLength;
const gc = async () => { (globalThis as any).gc?.(); await new Promise((r) => setTimeout(r, 0)); };
const A = makeBox([0, 0, 0], [40, 30, 20]); const a = A.wrapped;
const B = makeCylinder(5, 30, [20, 15, -5]); const b = B.wrapped; (globalThis as any).halten = [A, B];
const liste = (s: any) => { const l = new oc.NCollection_List_TopoDS_Shape(); l.Append(s); return l; };
function lauf(o: { history?: boolean; fuzzy?: boolean; simplify?: boolean; nondestr?: boolean; modified?: boolean; build2?: boolean }) {
  const op = new oc.BRepAlgoAPI_Cut();
  const la = liste(a), lb = liste(b);
  op.SetArguments(la); op.SetTools(lb);
  if (o.history !== undefined) op.SetToFillHistory(o.history);
  if (o.nondestr) op.SetNonDestructive(true);
  if (o.fuzzy) op.SetFuzzyValue(1e-5);
  const pr = new oc.Message_ProgressRange();
  op.Build(pr);
  if (o.simplify) op.SimplifyResult(true, true, 1e-3);
  const res = op.Shape();
  if (o.modified) { const m = op.Modified(a); m.delete(); }
  if ((o as any).generated) { const ex = new oc.TopExp_Explorer(a, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE); for (; ex.More(); ex.Next()) { const e = ex.Value(); const g = op.Generated(e); g.delete(); const m = op.Modified(e); m.delete(); op.IsDeleted(e); e.delete(); } ex.delete(); }
  if ((o as any).check) { const c = new oc.BRepCheck_Analyzer(res, true); c.IsValid(); c.delete(); }
  res.delete(); pr.delete(); la.delete(); lb.delete(); op.delete();
}
const varianten: Record<string, object> = {
  generated: { history: true, generated: true }, check: { check: true }, nackt: {}, nurFuzzyAus: { history: false, fuzzy: true }, nurNondestrAus: { history: false, nondestr: true }, historieAus: { history: false }, historie: { history: true }, fuzzy: { fuzzy: true }, nondestr: { nondestr: true }, simplify: { history: true, simplify: true }, modified: { history: true, modified: true },
};
const nur = process.argv[2];
for (const [n, o] of Object.entries(varianten).filter(([n]) => !nur || n === nur)) {
  for (let i = 0; i < 20; i++) lauf(o);
  await gc(); const v = heap();
  const f: string[] = [];
  for (let w = 0; w < (Number(process.argv[3]) || 4); w++) { const v2 = heap(); for (let i = 0; i < 200; i++) lauf(o); await gc(); f.push(((heap() - v2) / 2 ** 20).toFixed(0)); }
  void v;
  console.log(n.padEnd(12), f.join(" "));
}
