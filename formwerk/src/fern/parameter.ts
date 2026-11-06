// F12 C: Weltparameter prüfen und in den vorhandenen Befehlsablauf übersetzen. Kein zweiter Geometriepfad.
import { z } from "zod";
import { matrixAnwenden, weltHuelle, transformIds } from "../werkzeuge/transform.ts";
import { drehung, skalierung, verschiebung, einheit, kreuz, punkt as skalar } from "../werkzeuge/mathe.ts";
import { alleBefehle, befehl } from "../befehle/register.ts";
import { infoVon } from "../app/infos.ts";
import { zustand } from "../app/zustand.ts";
import { anwenden, minus } from "../werkzeuge/mathe.ts";
import { BEDINGUNG_TASTEN } from "../skizze/bedingungen.ts";
import { objektId, teileAufloesen } from "./methoden-szene.ts";
import { TeilBezug, Vec3, type Params, type SkriptAntwort } from "./protokoll.ts";
import { FernFehler, type FernKontext } from "./verteiler.ts";
const positiv = z.number().positive().max(10000);
const vektor = Vec3.refine((v) => Math.hypot(...v) > 1e-9, "Richtung darf nicht null sein");
const radial = { mitte: Vec3, radius: positiv.optional(), durchmesser: positiv.optional() };
const radiusPruefen = (p: {radius?: number; durchmesser?: number}) => (p.radius === undefined) !== (p.durchmesser === undefined);
const ortBezug = z.record(z.string(), z.unknown()).superRefine((p, ctx) => {
  const { punkt: q, ...b } = p;
  if (!TeilBezug.safeParse(b).success) ctx.addIssue({ code: "custom", message: "TeilBezug erwartet" });
  if (q !== undefined && !Vec3.safeParse(q).success) ctx.addIssue({ code: "custom", message: "punkt: [x,y,z] erwartet" });
});
const ecke = { ecke: Vec3.optional(), mitte: Vec3.optional(), auf: TeilBezug.optional() };
const eckePruefen = (p: {ecke?: unknown; mitte?: unknown}) => (p.ecke === undefined) !== (p.mitte === undefined);
export const PARAMETER: Record<string, z.ZodType> = {
  "koerper.quader": z.strictObject({ ...ecke, groesse: z.tuple([positiv, positiv, positiv]) }).refine(eckePruefen, "ecke oder mitte"),
  "koerper.zylinder": z.strictObject({ ...radial, hoehe: z.number().finite().refine((v) => v !== 0), achse: vektor.optional(), auf: TeilBezug.optional() }).refine(radiusPruefen, "radius oder durchmesser"),
  "koerper.kugel": z.strictObject(radial).refine(radiusPruefen, "radius oder durchmesser"),
  "kurven.rechteck": z.strictObject({ ...ecke, groesse: z.tuple([positiv, positiv]) }).refine(eckePruefen, "ecke oder mitte"),
  "kurven.kreis": z.strictObject({ mitte: Vec3, radius: positiv, auf: TeilBezug.optional() }),
  "kurven.polylinie": z.strictObject({ punkte: z.array(Vec3).min(2).max(1000), geschlossen: z.boolean() }).refine((p) => !p.geschlossen || p.punkte.length >= 3, "Geschlossene Polylinie benötigt mindestens drei Punkte"),
  "koerper.bohrung": z.strictObject({ orte: z.array(z.union([Vec3, ortBezug])).min(1).max(100), groesse: z.enum(["M2", "M2.5", "M3", "M4", "M5", "M6", "M8"]), typ: z.enum(["durchgang", "zylinderkopf", "linsenkopf", "senkkopf", "mutter", "einschmelz", "gewinde"]), tiefe: z.union([z.literal("durch"), positiv]).optional(), zugabe: z.number().min(-1).max(2).optional() }),
  "koerper.hochziehen": z.strictObject({ profil: z.string(), hoehe: z.number().finite().refine((v) => v !== 0), boolean: z.enum(["auto", "neu", "vereinen", "abziehen"]).optional() }),
  "bearbeiten.rundung": z.strictObject({ kanten: TeilBezug, radius: positiv }),
  "bearbeiten.fase": z.strictObject({ kanten: TeilBezug, breite: positiv }),
  "bearbeiten.versatz": z.strictObject({ flaechen: TeilBezug, abstand: z.number().finite() }),
  "bearbeiten.mass": z.strictObject({ a: TeilBezug, b: TeilBezug, wert: positiv, bewegt: z.enum(["a", "b", "beide"]).optional() }),
  "transform.verschieben": z.union([z.strictObject({ um: Vec3, kopie: z.boolean().optional() }), z.strictObject({ von: Vec3, nach: Vec3, kopie: z.boolean().optional() })]),
  "transform.drehen": z.strictObject({ achse: z.union([z.enum(["x", "y", "z"]), vektor]), winkel: z.number().finite(), punkt: Vec3.optional(), kopie: z.boolean().optional() }),
  "transform.skalieren": z.union([z.strictObject({ faktor: positiv, bezug: Vec3.optional() }), z.strictObject({ ziel: z.strictObject({ achse: z.enum(["x", "y", "z"]), mm: positiv }), bezug: Vec3.optional() })]),
  "transform.spiegeln": z.strictObject({ ebene: z.union([z.enum(["xy", "yz", "xz"]), z.strictObject({ ursprung: Vec3, normale: vektor }), TeilBezug]), kopie: z.boolean().default(true) }),
  "transform.muster": z.discriminatedUnion("art", [z.strictObject({ art: z.literal("linear"), richtung: vektor, anzahl: z.number().int().min(2).max(200), abstand: z.number().finite() }), z.strictObject({ art: z.literal("kreis"), achse: z.strictObject({ punkt: Vec3, richtung: vektor }), anzahl: z.number().int().min(2).max(200), winkel: z.number().finite().default(360) })]),
  "bearbeiten.schale": z.strictObject({ wand: positiv, offen: TeilBezug.optional() }),
  "bearbeiten.ausschnitt": z.strictObject({ ort: ortBezug, groesse: z.tuple([positiv, positiv, positiv]) }),
  "transform.aufBett": z.strictObject({}),
  // F11 B7: Skizzen – Teile als {objekt: skizze, art: "element", tag | tags | filter}
  "skizze.bedingung": z.strictObject({ art: z.enum(BEDINGUNG_TASTEN.map(([a]) => a) as [string, ...string[]]), elemente: TeilBezug }),
  "kurven.ecke": z.strictObject({ punkte: TeilBezug, radius: positiv.optional(), fase: z.union([positiv, z.tuple([positiv, positiv])]).optional() }).refine((p) => (p.radius === undefined) !== (p.fase === undefined), "radius oder fase"),
  "kurven.versatz": z.strictObject({ element: TeilBezug, abstand: positiv, seite: z.enum(["aussen", "innen"]).optional() }),
  // K2: ein Maß – Skizze (Elemente) oder Körper (Flächen/Kanten); ohne wert legt es das Maß mit dem Istwert an
  "messen.mass": z.strictObject({ teile: z.union([TeilBezug, z.array(TeilBezug).min(1).max(2)]), wert: positiv.optional(), bewegt: z.enum(["a", "b", "beide"]).optional(), art: z.enum(["durchmesser", "radius"]).optional() }),
  "skizze.getrieben": z.strictObject({ mass: TeilBezug }),
};
export function parameterAnmelden() {
  for (const b of alleBefehle()) if (PARAMETER[b.id]) {
    b.parameterSchema = PARAMETER[b.id];
    const vorher = b.ausfuehren;
    if (vorher && b.id === "koerper.zylinder") b.ausfuehren = async (k) => {
      const p = k.parameter as { achse?: [number,number,number]; mitte?: [number,number,number] } | undefined;
      if (!p?.achse || !p.mitte) return vorher(k);
      let z = k.zustand();
      const alt = z;
      await vorher({ ...k, zustand: () => z, uebernehmen: (_n, neu) => { z = neu; } });
      const n = einheit(p.achse), cos = Math.max(-1,Math.min(1,skalar(n,[0,0,1])));
      const axis = Math.abs(cos) > 0.999999999 ? [1,0,0] as [number,number,number] : einheit(kreuz([0,0,1],n));
      const ids = [...z.szene.objekte.keys()].filter((id) => !alt.szene.objekte.has(id));
      const szene = await matrixAnwenden(k,z.szene,ids,drehung(axis,Math.acos(cos)*180/Math.PI,p.mitte));
      k.uebernehmen("Zylinder", { ...z, szene });
    };
    if (vorher && ["transform.verschieben", "transform.drehen", "transform.skalieren"].includes(b.id)) b.ausfuehren = async (k) => {
      const p = k.parameter as Record<string, any> | undefined;
      if (!p || !(p.um || p.von || p.winkel !== undefined || p.faktor || p.ziel)) return vorher(k);
      let z = k.zustand();
      const original = z;
      let ids = transformIds(z.szene, z.auswahl.objekte);
      if (!ids.length) throw new Error("Erst Objekte auswählen");
      if (p.kopie) {
        let kopie = z;
        await befehl("bearbeiten.duplizieren")!.ausfuehren!({ ...k, parameter: undefined, zustand: () => z, uebernehmen: (_n, neu) => { kopie = neu; } });
        z = kopie; ids = [...z.auswahl.objekte];
      }
      const h = await weltHuelle({ ...k, zustand: () => z }, ids);
      const mitte = h.min.map((v, i) => (v + h.max[i]) / 2) as [number, number, number];
      const matrix = b.id === "transform.verschieben" ? verschiebung(p.um ?? minus(p.nach, p.von))
        : b.id === "transform.drehen" ? drehung(typeof p.achse === "string" ? (p.achse === "x" ? [1,0,0] : p.achse === "y" ? [0,1,0] : [0,0,1]) : p.achse, p.winkel, p.punkt ?? mitte)
        : skalierung(p.faktor ?? p.ziel.mm / (h.max[["x","y","z"].indexOf(p.ziel.achse)] - h.min[["x","y","z"].indexOf(p.ziel.achse)]), p.bezug ?? [mitte[0], mitte[1], h.min[2]]);
      if (!matrix.every(Number.isFinite)) throw new Error("Auswahl hat auf dieser Achse keine Ausdehnung");
      const szene = await matrixAnwenden(k, z.szene, ids, matrix);
      k.uebernehmen(b.name, { szene, auswahl: p.kopie ? z.auswahl : original.auswahl });
    };
  }
}
const punkt = (p: number[]) => `@${p.join(",")}`;
// Rückgabe: beantworteter Ablauf und ggf. die körperlokalen F13-Parameter.
export async function parameterAufloesen(p: Params<"befehl.ausfuehren">, kx: FernKontext): Promise<Params<"befehl.ausfuehren">> {
  if (p.parameter === undefined) return p;
  if (p.antworten?.length) throw new FernFehler("params", "parameter oder antworten angeben");
  const schema = PARAMETER[p.id];
  if (!schema) throw new FernFehler("params", "Dieser Befehl nimmt keine parameter – antworten nutzen");
  const r = schema.safeParse(p.parameter);
  if (!r.success) throw new FernFehler("params", "Ungültige Befehlsparameter", { probleme: r.error.issues.map((i) => ({ pfad: `parameter.${i.path.join(".")}`, text: i.message })) });
  const v = r.data as Record<string, any>;
  let antworten: SkriptAntwort[] = [];
  let auswahl = p.auswahl;
  let parameter: unknown = v;
  const teile = async (b: unknown) => teileAufloesen([TeilBezug.parse(b)], kx);
  let anker = v.ecke ?? v.mitte;
  if (anker && v.auf) {
    const t = await teile(v.auf);
    if (t.length !== 1) throw new FernFehler("params", "auf muss genau eine Fläche treffen");
    anker = `${anker.join(",")}|${t[0].objekt}|${t[0].tag}`;
  } else if (anker) anker = anker.join(",");
  switch (p.id) {
    case "koerper.quader": case "kurven.rechteck":
      antworten = [...(v.mitte ? ["bezug=mitte"] : []), `@${anker}`, v.groesse.slice(0, 2).join(" "), ...(p.id === "koerper.quader" ? [String(v.groesse[2])] : [])]; break;
    case "koerper.zylinder": case "koerper.kugel": case "kurven.kreis":
      if (v.achse && v.auf) throw new FernFehler("params", "achse oder auf angeben");
      antworten = [`@${anker}`, String(v.radius ?? v.durchmesser / 2), ...(p.id === "koerper.zylinder" ? [String(v.hoehe)] : [])]; break;
    case "kurven.polylinie": antworten = v.punkte.map(punkt); antworten.push(v.geschlossen ? punkt(v.punkte[0]) : "fertig"); break;
    case "koerper.bohrung": {
      antworten = [`groesse=${v.groesse}`, `typ=${v.typ}`, "passung=normal", "tropfen=auto"];
      if (v.zugabe !== undefined) antworten.push(`zugabeLoch=${v.zugabe}`);
      if (typeof v.tiefe === "number") antworten.push("ende=tiefe", String(v.tiefe));
      else antworten.push("ende=alles");
      for (const ort of v.orte) {
        if (Array.isArray(ort)) antworten.push(punkt(ort));
        else { const { punkt: q, ...b } = ort; const t = await teile(b); if (t.length !== 1 || !q) throw new FernFehler("params", "Bohrort benötigt genau eine Fläche und punkt"); antworten.push({ punkt: q, objekt: t[0].objekt, tag: t[0].tag }); }
      }
      antworten.push("fertig"); break;
    }
    case "koerper.hochziehen": auswahl = { objekte: [objektId(v.profil)] }; antworten = [String(v.hoehe)]; break;
    case "bearbeiten.rundung": case "bearbeiten.fase": auswahl = { teile: [v.kanten] }; antworten = [String(v.radius ?? v.breite)]; break;
    case "bearbeiten.versatz": parameter = { flaechen: await teile(v.flaechen) }; antworten = [String(v.abstand)]; break;
    case "bearbeiten.mass": {
      const a = await teile(v.a), b = await teile(v.b);
      if (a.length !== 1 || b.length !== 1 || a[0].objekt !== b[0].objekt) throw new FernFehler("params", "Maß benötigt zwei Flächen desselben Körpers");
      const o = zustand.peek().szene.objekte.get(a[0].objekt);
      if (o?.art !== "koerper") throw new FernFehler("params", "Maß benötigt einen Körper");
      const info = await infoVon(o.handle);
      const fa = info.flaechen.find((f) => f.tag === a[0].tag), fb = info.flaechen.find((f) => f.tag === b[0].tag);
      if (!fa || !fb) throw new FernFehler("params", "Maßflächen fehlen");
      if (!fa.ebene || !fb.ebene || Math.abs(skalar(einheit(fa.ebene.normale),einheit(fb.ebene.normale))) < 0.999999) throw new FernFehler("params", "Maß benötigt parallele ebene Flächen");
      const d = minus(anwenden(o.platzierung,fb.mitte), anwenden(o.platzierung,fa.mitte)); const achse = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)));
      parameter = { id: o.id, achse: ["x", "y", "z"][achse], wert: v.wert, anker: v.bewegt === "a" ? (d[achse] > 0 ? "max" : "min") : v.bewegt === "b" ? (d[achse] > 0 ? "min" : "max") : achse === 2 ? "min" : "mitte" }; break;
    }
    case "skizze.bedingung": case "kurven.ecke": case "kurven.versatz": {
      const t = await teile(p.id === "skizze.bedingung" ? v.elemente : p.id === "kurven.ecke" ? v.punkte : v.element);
      if (!t.length || t.some((x) => x.art !== "element") || new Set(t.map((x) => x.objekt)).size !== 1) throw new FernFehler("params", "Teile einer Skizze erwartet: {objekt, art: \"element\", tag | tags | filter}");
      auswahl = { teile: t };
      if (p.id === "skizze.bedingung") parameter = { art: v.art };
      else if (p.id === "kurven.ecke") parameter = Array.isArray(v.fase) ? { art: "fase", wert: v.fase[0], wert2: v.fase[1] } : { art: v.fase !== undefined ? "fase" : "rundung", wert: v.fase ?? v.radius };
      else {
        if (t.length !== 1) throw new FernFehler("params", "Versatz: genau ein Element der Kette");
        parameter = undefined;
        antworten = [...(v.seite ? [`seite=${v.seite}`] : []), String(v.abstand)];
      }
      break;
    }
    case "messen.mass": {
      const t = (await Promise.all((Array.isArray(v.teile) ? v.teile : [v.teile]).map((b: unknown) => teile(b)))).flat();
      if (!t.length || t.length > 2) throw new FernFehler("params", `Ein Maß nimmt ein oder zwei Teile (getroffen: ${t.length})`);
      const skizze = t.every((x) => x.art === "element");
      if (!skizze && t.some((x) => x.art === "element")) throw new FernFehler("params", "Skizzenelemente und Körperteile nicht mischen");
      if (skizze && new Set(t.map((x) => x.objekt)).size > 1) throw new FernFehler("params", "Ein Skizzenmaß nimmt Teile einer Skizze – beide Bezüge aus derselben Skizze");
      if (skizze && v.bewegt) throw new FernFehler("params", "bewegt gilt nur für Körpermaße (zwei Flächen)");
      auswahl = { teile: t };
      // Körperteile auch als parameter.teile: die Weiche in skizze/werkzeuge.ts nimmt dann das Körpermaß, selbst wenn
      // in Louis' Fenster eine Skizze offen ist
      parameter = skizze ? undefined : { teile: t };
      antworten = [...(v.bewegt ? [`bewegt=${v.bewegt}`] : []), ...(v.art ? [`${skizze ? "rund" : "art"}=${v.art}`] : []), v.wert !== undefined ? String(v.wert) : "fertig"];
      break;
    }
    case "skizze.getrieben": {
      const t = await teile(v.mass);
      const o = t.length === 1 ? zustand.peek().szene.objekte.get(t[0].objekt) : undefined;
      if (t.length !== 1 || t[0].art !== "element" || o?.art !== "skizze" || !o.modell.masse.some((m) => m.n === t[0].tag)) throw new FernFehler("params", "Genau ein Skizzenmaß: {objekt, art: \"element\", tag | filter: {typ: \"mass\"}}");
      parameter = { skizze: o.id, n: t[0].tag };
      break;
    }
    case "transform.verschieben": break;
    case "transform.drehen": case "transform.skalieren": break;
    case "transform.spiegeln":
      if (typeof v.ebene === "string") parameter = { ...v, ebene: { ursprung: [0, 0, 0], normale: v.ebene === "xy" ? [0, 0, 1] : v.ebene === "yz" ? [1, 0, 0] : [0, 1, 0] } };
      else if (!("ursprung" in v.ebene)) { const t = await teile(v.ebene); if (t.length !== 1) throw new FernFehler("params", "Spiegelebene muss eine Fläche sein"); const o = zustand.peek().szene.objekte.get(t[0].objekt); if (o?.art !== "koerper") throw new FernFehler("params", "Körperfläche erwartet"); const f = (await infoVon(o.handle)).flaechen.find((f) => f.tag === t[0].tag); if (!f?.ebene) throw new FernFehler("params", "Ebene Fläche erwartet"); parameter = { ...v, ebene: { ursprung: anwenden(o.platzierung, f.ebene.ursprung), normale: minus(anwenden(o.platzierung, f.ebene.normale), anwenden(o.platzierung, [0,0,0])) } }; }
      antworten = ["fertig"]; break;
    case "transform.muster": antworten = ["fertig"]; break;
    case "bearbeiten.schale": auswahl = v.offen ? { teile: [v.offen] } : auswahl; antworten = [String(v.wand), "fertig"]; break;
    case "bearbeiten.ausschnitt": { const { punkt: q, ...b } = v.ort; const t = await teile(b); if (t.length !== 1) throw new FernFehler("params", "Ausschnittort muss genau ein Teil treffen"); const o = zustand.peek().szene.objekte.get(t[0].objekt); if (o?.art !== "koerper") throw new FernFehler("params", "Körper erwartet"); const info = await infoVon(o.handle); const f = [...info.flaechen, ...info.kanten].find((f) => f.tag === t[0].tag)!; antworten = [punkt(q ?? anwenden(o.platzierung, f.mitte)), v.groesse.join(" "), "fertig"]; break; }
  }
  return { ...p, parameter: parameter as Record<string, unknown>, antworten, ...(auswahl && { auswahl }) };
}
