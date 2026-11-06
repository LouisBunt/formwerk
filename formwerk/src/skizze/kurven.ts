// Kern-Kurven einer Skizze (F11 B1 „Laufzeit“): je Nicht-Hilfs-Element eine Kern-Kurve in Weltlage. Sie hängen nur
// vom Modell und der Ebene ab und werden darum nicht in der Szene gespeichert, sondern je (Modell, Ebene) zwischen-
// gespeichert – gebaut beim ersten Bedarf nach einer Modelländerung, beim Laden oder wenn die Skizze ihrem Bezug folgt.
// Unveränderte Skizzen (Undo, andere Schritte) behalten ihre Handles, weil die Szenen das Modell-Objekt teilen.
// Abnehmer: app/regionen.ts (gemeinsame Regionen mit den freien Kurven derselben Ebene). Die Handles hält der
// Regionen-Cache am Leben (regionenBelegen), solange sie gebraucht werden.

import type { Handle, KantenInfo, KernV2, KurvenDef, Netz, Vec3 } from "../kern2/protokoll.ts";
import { abgeleiteteHandlesSetzen } from "../szene/szene.ts";
import * as G from "./geom2d.ts";
import type { SkElement, SkizzenModell } from "./modell.ts";
import { formVon, type SkizzenObjekt, weltVon } from "./skizze.ts";

// Schlüssel je Modell: Kern-Generation (nach einem Neustart sind alle Handles weg) und Ebene
let generation = 0;
const ebenenText = (o: Pick<SkizzenObjekt, "ebene">) => `${generation}|${[...o.ebene.ursprung, ...o.ebene.normale, ...o.ebene.xRichtung].join(",")}`;
const cache = new WeakMap<SkizzenModell, Map<string, Promise<Map<number, Handle>>>>();
const fertig = new WeakMap<SkizzenModell, Map<string, Map<number, Handle>>>();

// Kern-Definition eines Elements in Welt (Bogen über drei Punkte: a, Mitte des Bogens, b)
export function kurvenDef(o: Pick<SkizzenObjekt, "ebene" | "modell">, e: SkElement): KurvenDef {
  const f = formVon(o.modell, e);
  const w = (p: G.P2): Vec3 => weltVon(o.ebene, p);
  if (f.art === "linie") return { art: "linie", a: w(f.a), b: w(f.b) };
  if (f.art === "kreis") return { art: "kreis", mitte: w(f.m), normale: o.ebene.normale, radius: f.r };
  return { art: "bogen3", a: w(f.a), m: w(G.punktBei(f, G.sweep(f) / 2)), b: w(f.b) };
}

// Kurven der Skizze (Element-Nummer → Handle); Hilfselemente haben keine. Ein Element, das der Kern ablehnt
// (entartet), fehlt einfach – die übrigen bilden trotzdem Regionen.
export function skizzenKurven(kern: KernV2, o: Pick<SkizzenObjekt, "ebene" | "modell">): Promise<Map<number, Handle>> {
  let je = cache.get(o.modell);
  if (!je) cache.set(o.modell, (je = new Map()));
  const schluessel = ebenenText(o);
  let p = je.get(schluessel);
  if (!p) {
    p = (async () => {
      // Die Karte steht von Anfang an in `fertig` und wächst je Kurve: handlesVon (Verlauf, Aufräumen) hält jede Kurve,
      // sobald es sie gibt – auch für Modelle, die nur noch im Verlauf stehen (Undo bringt sie mit ihren Kurven zurück)
      const aus = new Map<number, Handle>();
      let f = fertig.get(o.modell);
      if (!f) fertig.set(o.modell, (f = new Map()));
      f.set(schluessel, aus);
      for (const e of o.modell.elemente) {
        if (e.hilfs) continue;
        try {
          aus.set(e.n, (await kern.anfrage("kurve", { def: kurvenDef(o, e) })).kurve);
        } catch (fehler) {
          // entartetes Element: keine Kurve; Abbruch oder Kernabsturz: nichts zwischenspeichern, später neu bauen
          const code = (fehler as { code?: string } | null)?.code;
          if (code !== "ungueltige_eingabe" && code !== "geometrie_fehlgeschlagen") {
            f.delete(schluessel);
            throw fehler;
          }
        }
      }
      return aus;
    })();
    p.catch(() => je!.delete(schluessel));
    je.set(schluessel, p);
  }
  return p;
}

// Schon gebaute Kurven (ohne zu warten), sonst undefined
export const skizzenKurvenFertig = (o: Pick<SkizzenObjekt, "ebene" | "modell">) => fertig.get(o.modell)?.get(ebenenText(o));
// Alle Kurven eines Modells (jede Ebene, aktuelle Kern-Generation) – für handlesVon (szene.ts)
abgeleiteteHandlesSetzen((o) => {
  if (o.art !== "skizze") return [];
  const je = fertig.get(o.modell);
  if (!je) return [];
  const aus: Handle[] = [];
  for (const [k, m] of je) if (k.startsWith(`${generation}|`)) aus.push(...m.values());
  return aus;
});

// Nach einem Kern-Neustart sind alle Handles weg: alles neu bauen
export function alleSkizzenKurvenVergessen() {
  generation++;
}

// Fangpunkte und -kanten aus dem Modell (Welt): Endpunkte = Ecke, Linienmitten = Mitte, Kreis-/Bogenmitten = Zentrum;
// Tags sind die Element-Nummern (Punkte: Nummer des Punkts)
export function fangDaten(o: Pick<SkizzenObjekt, "ebene" | "modell">): Pick<Netz, "fangpunkte" | "kanten"> {
  const fangpunkte: Netz["fangpunkte"] = [];
  const kanten: Netz["kanten"] = [];
  const genutzt = new Set<number>();
  for (const e of o.modell.elemente) {
    const f = formVon(o.modell, e);
    if (e.art === "linie") {
      for (const p of e.p) genutzt.add(p);
      fangpunkte.push({ art: "kantenmitte", p: weltVon(o.ebene, G.punktBei(f, 0.5)), tag: e.n });
    } else {
      fangpunkte.push({ art: "zentrum", p: weltVon(o.ebene, (f as { m: G.P2 }).m), tag: e.p[0] });
      if (e.art === "bogen") {
        genutzt.add(e.p[1]);
        genutzt.add(e.p[2]);
        fangpunkte.push({ art: "kantenmitte", p: weltVon(o.ebene, G.punktBei(f, G.sweep(f as G.Form2 & { art: "bogen" }) / 2)), tag: e.n });
      }
    }
    const pts = G.polylinie(f);
    const w = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => w.set(weltVon(o.ebene, p), i * 3));
    kanten.push({ tag: e.n, punkte: w });
  }
  for (const p of o.modell.punkte) if (genutzt.has(p.n)) fangpunkte.push({ art: "ecke", p: weltVon(o.ebene, [p.u, p.v]), tag: p.n });
  return { fangpunkte, kanten };
}

// Exakte Kanten für den Schnitt-Fang (fang.ts fangExaktSetzen): Linien und ganze Kreise in Welt (Bögen fangen über
// ihre Polylinie)
export function exakteKanten(o: Pick<SkizzenObjekt, "ebene" | "modell">): Pick<KantenInfo, "tag" | "typ" | "a" | "b" | "kreis">[] {
  const aus: Pick<KantenInfo, "tag" | "typ" | "a" | "b" | "kreis">[] = [];
  for (const e of o.modell.elemente) {
    const f = formVon(o.modell, e);
    if (f.art === "linie") aus.push({ tag: e.n, typ: "linie", a: weltVon(o.ebene, f.a), b: weltVon(o.ebene, f.b) });
    else if (f.art === "kreis") {
      const p = weltVon(o.ebene, [f.m[0] + f.r, f.m[1]]);
      aus.push({ tag: e.n, typ: "kreis", a: p, b: p, kreis: { mitte: weltVon(o.ebene, f.m), normale: o.ebene.normale, radius: f.r } });
    }
  }
  return aus;
}
