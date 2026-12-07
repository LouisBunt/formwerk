// Grundkörper als Erzeuger: Quader, Zylinder und Kugel entstehen wie bisher über ihre Befehle (Punkte ziehen,
// Maße tippen – werkzeuge/grundwerkzeuge.ts), sind danach aber parametrisch: Umschalt+E, das Panel und die Maße am
// Objekt ändern sie, bis eine Direktbearbeitung sie flach macht.
//
// Lokale Geometrie: Grundflächen-Mitte bzw. Kugelmitte im Ursprung, +Z hoch. Die Platzierung ist der Rahmen der
// Zeichenebene am Ankerpunkt (x = Ebenen-x, y = n × x, z = n); eine negative Höhe dreht den Rahmen um x (die Höhe wird
// positiv gespeichert). Die Pseudo-Erzeuger zylinder/kugel v1 aus 0.8 entfernt die Migration – darum hier v2.

import { z } from "zod";
import type { Ebene, Handle, KernV2, Matrix4, Primitiv, Vec3 } from "../kern2/protokoll.ts";
import { einheit, kreuz, laenge, mal, minus, punkt } from "../werkzeuge/mathe.ts";
import { erzeugerAnmelden, erzeugerDef } from "./registry.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, Bezug, ErzeugerDef, Fragen } from "./typen.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const MASS_MAX = 10000; // mm – nur gegen Unsinn
const mass = (name: string) => z.number({ error: tr`${name}: Zahl erwartet` }).positive(tr`${name} muss größer als 0 sein`).max(MASS_MAX, tr`${name} höchstens ${MASS_MAX} mm`);

export const QuaderSchema = z.object({ breite: mass(tr("Breite")), tiefe: mass(tr("Tiefe")), hoehe: mass(tr("Höhe")) });
export const ZylinderSchema = z.object({ radius: mass(tr("Radius")), hoehe: mass(tr("Höhe")) });
export const KugelSchema = z.object({ radius: mass(tr("Radius")) });
export type QuaderParameter = z.infer<typeof QuaderSchema>;
export type ZylinderParameter = z.infer<typeof ZylinderSchema>;
export type KugelParameter = z.infer<typeof KugelSchema>;

export const QUADER_BEFEHL = "koerper.quader";
export const ZYLINDER_BEFEHL = "koerper.zylinder";
export const KUGEL_BEFEHL = "koerper.kugel";

// Platzierung eines Grundkörpers: Rahmen der Zeichenebene am Anker; negative Höhe → Rahmen um x gedreht (y, z umgekehrt)
export function grundRahmen(e: Ebene, anker: Vec3, hoehe = 1): Matrix4 {
  const n = einheit(e.normale);
  const x = einheit(e.xRichtung);
  const s = hoehe < 0 ? -1 : 1;
  const y = mal(kreuz(n, x), s);
  const zz = mal(n, s);
  const r = (v: number) => (Math.abs(v) < 1e-15 ? 0 : v); // −0 und Rundungsrauschen weg
  return [r(x[0]), r(x[1]), r(x[2]), 0, r(y[0]), r(y[1]), r(y[2]), 0, r(zz[0]), r(zz[1]), r(zz[2]), 0, anker[0], anker[1], anker[2], 1];
}

const feld = (id: string, name: string) => ({ id, name, einheit: "mm" as const, min: 1e-3, max: MASS_MAX });
const plan = <P>(schema: z.ZodType<P>) => (p: P) => {
  const r = schema.safeParse(p);
  if (!r.success) return { ok: false as const, fehler: r.error.issues[0].message, feld: String(r.error.issues[0].path[0]) };
  return { ok: true as const, plan: r.data };
};
// Ebene Flächen als Bezugsrollen: Konstruktionsebenen und Merkmale an „oben“, „wand-rechts“ … folgen
// ihnen, wenn sich die Maße ändern (sonst verwaisten sie beim Neurechnen – die Tags sind dann neu)
type Rahmen = Omit<Bezug, "tag">;
const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];
const quaderRahmen = (p: QuaderParameter): Rahmen[] => [
  { rolle: "unten", rahmen: { ursprung: [0, 0, 0], u: X, v: [0, -1, 0] } },
  { rolle: "oben", rahmen: { ursprung: [0, 0, p.hoehe], u: X, v: Y } },
  { rolle: "wand-links", rahmen: { ursprung: [-p.breite / 2, 0, p.hoehe / 2], u: [0, -1, 0], v: Z } },
  { rolle: "wand-rechts", rahmen: { ursprung: [p.breite / 2, 0, p.hoehe / 2], u: Y, v: Z } },
  { rolle: "wand-vorne", rahmen: { ursprung: [0, -p.tiefe / 2, p.hoehe / 2], u: X, v: Z } },
  { rolle: "wand-hinten", rahmen: { ursprung: [0, p.tiefe / 2, p.hoehe / 2], u: [-1, 0, 0], v: Z } },
];
const zylinderRahmen = (p: ZylinderParameter): Rahmen[] => [
  { rolle: "unten", rahmen: { ursprung: [0, 0, 0], u: X, v: [0, -1, 0] } },
  { rolle: "oben", rahmen: { ursprung: [0, 0, p.hoehe], u: X, v: Y } },
];
async function bezuegeFinden(kern: KernV2, handle: Handle, rahmen: readonly Rahmen[], signal?: AbortSignal): Promise<Bezug[]> {
  const flaechen = (await kern.anfrage("info", { handle }, { signal })).flaechen;
  const aus: Bezug[] = [];
  for (const r of rahmen) {
    const n = einheit(kreuz(r.rahmen.u, r.rahmen.v));
    const f = flaechen.find((x) => x.typ === "eben" && x.ebene && laenge(minus(einheit(x.ebene.normale), n)) <= 1e-6 && Math.abs(punkt(minus(x.ebene.ursprung, r.rahmen.ursprung), n)) <= 1e-6);
    if (f) aus.push({ ...r, tag: f.tag });
  }
  return aus;
}
const teil = (name: string, handle: number, bezuege: Bezug[] = []): BauErgebnis => ({
  teile: [{ rolle: "koerper", name, handle, anordnung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], druckbar: true, ...(bezuege.length && { bezuege }) }],
  info: [],
  hinweise: [],
});
const zahl = (v: number) => v.toLocaleString(gebiet(), { maximumFractionDigits: 3 });
// Ein Grundkörper als Teil im Teil-Cache des Laufs (gleiche Maße: kein Kernaufruf)
const grundTeil = (kern: KernV2, o: BauOptionen, def: Primitiv) =>
  o.cache.teil(`grundkoerper:${JSON.stringify(def)}`, async (h) => {
    const r = (await kern.anfrage("primitiv", { def }, { signal: h.signal ?? o.signal })).koerper;
    h.belegen?.(r);
    return r;
  });

export const QUADER: ErzeugerDef<QuaderParameter, QuaderParameter> = {
  art: "quader",
  version: 1,
  befehl: QUADER_BEFEHL,
  name: tr("Quader"),
  schema: QuaderSchema,
  vorgaben: () => ({ breite: 20, tiefe: 20, hoehe: 10 }),
  plan: plan(QuaderSchema),
  bauen: async (kern, p, o) => {
    const h = await grundTeil(kern, o, { art: "quader", ecke: [-p.breite / 2, -p.tiefe / 2, 0], groesse: [p.breite, p.tiefe, p.hoehe] });
    return teil(tr("Quader"), h, await bezuegeFinden(kern, h, quaderRahmen(p), o.signal));
  },
  fragen: (p): Fragen => ({
    hinweis: tr("Quader – Maße ändern, Enter übernimmt (die Mitte der Grundfläche bleibt)"),
    felder: [feld("breite", tr("Breite")), feld("tiefe", tr("Tiefe")), feld("hoehe", tr("Höhe"))],
    info: [{ name: tr("Volumen"), wert: `${zahl((p.breite * p.tiefe * p.hoehe) / 1000)} cm³` }],
  }),
  masse: { x: { param: "breite", faktor: 1 }, y: { param: "tiefe", faktor: 1 }, z: { param: "hoehe", faktor: 1 } },
  rollen: ["unten", "oben", "vorne", "hinten", "links", "rechts"],
};

export const ZYLINDER: ErzeugerDef<ZylinderParameter, ZylinderParameter> = {
  art: "zylinder",
  version: 2,
  befehl: ZYLINDER_BEFEHL,
  name: tr("Zylinder"),
  schema: ZylinderSchema,
  vorgaben: () => ({ radius: 5, hoehe: 10 }),
  plan: plan(ZylinderSchema),
  bauen: async (kern, p, o) => {
    const h = await grundTeil(kern, o, { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: p.radius, hoehe: p.hoehe });
    const bezuege = await bezuegeFinden(kern,h,zylinderRahmen(p),o.signal);
    for (const f of (await kern.anfrage("info",{handle:h},{signal:o.signal})).flaechen) if (f.typ === "zylinder") bezuege.push({rolle:"mantel",tag:f.tag,rahmen:{ursprung:f.mitte,u:[1,0,0],v:[0,0,1]}});
    return teil(tr("Zylinder"), h, bezuege);
  },
  fragen: (p): Fragen => ({
    hinweis: tr("Zylinder – Maße ändern, Enter übernimmt (die Mitte der Grundfläche bleibt)"),
    felder: [feld("radius", tr("Radius")), feld("hoehe", tr("Höhe"))],
    info: [{ name: "Ø", wert: `${zahl(2 * p.radius)} mm` }],
  }),
  // Breite und Tiefe sind der Durchmesser: Radius ändert sich um die Hälfte (x und y gekoppelt)
  masse: { x: { param: "radius", faktor: 0.5 }, y: { param: "radius", faktor: 0.5 }, z: { param: "hoehe", faktor: 1 } },
  rollen: ["boden", "deckel", "mantel"],
};

export const KUGEL: ErzeugerDef<KugelParameter, KugelParameter> = {
  art: "kugel",
  version: 2,
  befehl: KUGEL_BEFEHL,
  name: tr("Kugel"),
  schema: KugelSchema,
  vorgaben: () => ({ radius: 10 }),
  plan: plan(KugelSchema),
  bauen: async (kern,p,o) => {
    const h = await grundTeil(kern,o,{art:"kugel",mitte:[0,0,0],radius:p.radius});
    const info = await kern.anfrage("info",{handle:h},{signal:o.signal});
    return teil(tr("Kugel"),h,info.flaechen.map((f) => ({rolle:"kugel",tag:f.tag,rahmen:{ursprung:f.mitte,u:[1,0,0],v:[0,1,0]}})));
  },
  fragen: (p): Fragen => ({
    hinweis: tr("Kugel – Radius ändern, Enter übernimmt (die Mitte bleibt)"),
    felder: [feld("radius", tr("Radius"))],
    info: [{ name: "Ø", wert: `${zahl(2 * p.radius)} mm` }],
  }),
  masse: { x: { param: "radius", faktor: 0.5 }, y: { param: "radius", faktor: 0.5 }, z: { param: "radius", faktor: 0.5 } },
  rollen: ["kugel"],
};

export const GRUNDKOERPER: readonly BeliebigerErzeuger[] = [QUADER, ZYLINDER, KUGEL] as unknown as BeliebigerErzeuger[];

// Einmal (start.tsx bzw. grundwerkzeugeAnmelden): die drei Erzeuger ins Register
export function grundkoerperAnmelden(): void {
  for (const d of GRUNDKOERPER) if (!erzeugerDef(d.art)) erzeugerAnmelden(d);
}
