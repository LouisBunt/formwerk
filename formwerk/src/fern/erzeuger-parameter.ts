// Öffentliche Parameter, einschließlich versionierter Listen als JSON-Werte (F12 C4).
import { z } from "zod";
import { erzeugerArten, erzeugerDef } from "../erzeuger/registry.ts";
import type { Parameter } from "../erzeuger/typen.ts";
import { FernFehler } from "./verteiler.ts";
export function schemaObjekt(schema: z.ZodType): z.ZodObject {
  let s = schema as any;
  for (let n = 0; n < 10 && !s.shape; n++) s = s._def?.out ?? s._def?.innerType ?? s;
  return s;
}
export function erzeugerParameter(art: string, roh: Record<string, unknown>): Parameter {
  const def = erzeugerDef(art);
  if (!def) throw new FernFehler("nicht_gefunden", `Erzeuger „${art}“ unbekannt`, { was: "erzeuger", id: art });
  const standard = def.vorgaben();
  const shape = schemaObjekt(def.schema).shape ?? {};
  const aus: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(roh)) {
    if (!Object.hasOwn(standard, k) || shape[k]?.meta()?.intern) throw new FernFehler("params", `Parameter „${k}“ ist unbekannt oder intern`, { probleme: [{ pfad: `parameter.${k}`, text: "kein öffentlicher Parameter" }] });
    if (Array.isArray(v) && typeof standard[k] === "string") {
      let basis: Record<string, unknown> = {};
      try { basis = JSON.parse(standard[k] as string); } catch { /* Schema meldet den unpassenden Text */ }
      const liste = Object.keys(basis).find((n) => Array.isArray(basis[n]));
      aus[k] = JSON.stringify(liste ? { ...basis, [liste]: v } : v);
    } else if (v && typeof v === "object" && !Array.isArray(v) && typeof standard[k] === "string") aus[k] = JSON.stringify(v);
    else aus[k] = v;
  }
  const r = def.schema.safeParse({ ...standard, ...aus });
  if (!r.success) throw new FernFehler("params", `Parameter für ${def.name} ungültig: ${r.error.issues.slice(0, 3).map((i) => i.message).join("; ")}`, { probleme: r.error.issues.map((i) => ({ pfad: `parameter.${i.path.join(".")}`, text: i.message })) });
  return Object.fromEntries(Object.keys(roh).map((k) => [k, r.data[k]]));
}
export function erzeugerSchemaBild(art?: string) {
  return (art ? [art] : erzeugerArten()).map((a) => {
    const def = erzeugerDef(a);
    if (!def) throw new FernFehler("nicht_gefunden", `Erzeuger „${a}“ unbekannt`, { was: "erzeuger", id: a });
    const shape = schemaObjekt(def.schema).shape ?? {};
    const standard = Object.fromEntries(Object.entries(def.schema.parse(def.vorgaben())).filter(([k]) => !shape[k]?.meta()?.intern));
    const parameter = z.toJSONSchema(z.object(Object.fromEntries(Object.entries(shape).filter(([, s]) => !(s as z.ZodType).meta()?.intern)) as z.ZodRawShape), { io: "input", unrepresentable: "any" });
    return { art: a, version: def.version, parameter, standard, rollen: ({quader:["unten","oben","vorne","hinten","links","rechts"],zylinder:["boden","deckel","mantel"],kugel:["kugel"]} as Record<string,string[]>)[a] ?? [] };
  });
}
