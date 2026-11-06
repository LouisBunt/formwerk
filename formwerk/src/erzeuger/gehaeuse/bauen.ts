// F5 Gehäuse – Bau (Kern-Anfragen über den Teil-Cache G5; entwurf/funktionen/F05 Endfassung §4.0–4.4, §6; Plan
// „Ideen 1–10“ W2-4). Kein neuer Kernbedarf: Rundquader und Profile (kurve/regionen/hochziehen), fase, primitiv,
// boolean, einbacken, info.
//
// Je Teil ein `vereinen` mit allen Anbauten und ein `abziehen` mit allen Werkzeugen (Regel 2); die Bodenfase sitzt nur
// am nackten Grundkörper (Regel 1). Der Deckel braucht vorher ein `abziehen` am Rand allein (Ausklinkungen an Domen und
// Kerben und die Innenkontur treten oben 0,5 aus – an der fertigen Platte schnitten sie hinein).
// Jeder Zwischenstand ist ein Eintrag im Teil-Cache (Schlüssel = seine Plandaten): gleiche Teile ohne Kernaufruf,
// Eigentum nach §1.3 Nr. 15 (der Rahmen übernimmt, was in die Szene geht; der Rest geht am Laufende).
// Die Endkörper prüft `info` (gültig, genau 1 Körper, §4.1 Nr. 6); leere Ergebnisse nur über volumen/koerper (Regel 5).

import { type Handle, type Info, KernFehler, type KernV2, type KurvenDef, type Primitiv, type Vec3 } from "../../kern2/protokoll.ts";
import { anwenden, ausEbene, einheit, kreuz, laenge, mal, minus, punkt, richtungAnwenden } from "../../werkzeuge/mathe.ts";
import { ebenenFase } from "../../werkzeuge/rundrechteck.ts";
import type { BauHilfe, Gebaut, TeilCache } from "../../werkzeuge/werkzeugbau.ts";
import type { BauErgebnis, BauOptionen, Bezug, TeilErgebnis } from "../typen.ts";
import { type GehaeusePlan, type GehWerkzeug, type P2, type ProfilWerkzeug, wandRahmen } from "./plan.ts";

export const DRUCK_OBEN: Vec3 = [0, 0, 1]; // lokal = Drucklage (Anordnung steckt im Körper, siehe plan.ts)

export interface GehaeuseHandles {
  schale: Handle; // Boden ohne Anbauten und Löcher (mit Bodenfase)
  bodenRoh: Handle; // Schale ∪ Anbauten
  boden: Handle;
  platte: Handle; // mit Bodenfase
  rand: Handle; // Zentrierrand, ausgeklinkt
  deckelRoh: Handle; // Platte ∪ Rand
  deckelEinbau: Handle; // fertig, Einbaulage (zusammengebaut = Platzierung des Bodens)
  deckel: Handle; // fertig, Drucklage im Rahmen des Bodens
  werkzeugeBoden: Handle[]; // alle abgezogenen Werkzeuge des Bodens (Bilanz in den Tests)
  werkzeugeDeckel: Handle[];
  anbauten: Handle[]; // alle Anbauten des Bodens
}

const schluessel = (art: string, daten: unknown) => `gehaeuse:${art}|${JSON.stringify(daten)}`;

async function pruefen(kern: KernV2, h: Handle, name: string, signal?: AbortSignal): Promise<Info> {
  const i = await kern.anfrage("info", { handle: h }, { signal });
  if (!i.gueltig || i.koerper !== 1 || !(i.volumen > 0)) throw new Error(`${name}: ${!i.gueltig ? "ungültiger Körper" : `${i.koerper} Körper statt einem`}`);
  return i;
}

// Ebenes Profil (Strecken + Bögen) hochziehen: nur Strecken → geschlossene Polylinie, sonst kurve → regionen
export async function profilBauen(kern: KernV2, w: ProfilWerkzeug, h: BauHilfe = {}): Promise<Gebaut> {
  const opt = { signal: h.signal };
  const zwischen: Handle[] = [];
  const neu = (x: Handle) => {
    h.belegen?.(x);
    return x;
  };
  const n = einheit(w.ebene.normale);
  const x = einheit(minus(w.ebene.xRichtung, mal(n, punkt(w.ebene.xRichtung, n))));
  const eb = { ursprung: w.ebene.ursprung, normale: n, xRichtung: x };
  const p = (q: P2): Vec3 => ausEbene(eb, q[0], q[1]);
  const kurve = async (def: KurvenDef) => {
    const k = neu((await kern.anfrage("kurve", { def }, opt)).kurve);
    zwischen.push(k);
    return k;
  };
  let profil: Handle;
  if (w.stuecke.every((s) => s.art === "linie")) profil = await kurve({ art: "polylinie", punkte: w.stuecke.map((s) => p(s.a)), geschlossen: true });
  else {
    const kurven: Handle[] = [];
    for (const s of w.stuecke) kurven.push(await kurve(s.art === "linie" ? { art: "linie", a: p(s.a), b: p(s.b) } : { art: "bogen3", a: p(s.a), m: p(s.m), b: p(s.b) }));
    const r = (await kern.anfrage("regionen", { ebene: eb, kurven }, opt)).regionen;
    for (const x of r) zwischen.push(neu(x));
    if (r.length !== 1) throw new KernFehler({ code: "geometrie_fehlgeschlagen", text: `Profil ergab ${r.length} Bereiche statt einem` });
    profil = r[0];
  }
  return { handle: neu((await kern.anfrage("hochziehen", { profil, hoehe: w.hoehe, richtung: n }, opt)).koerper), zwischen };
}

// Werkzeug aus dem Cache: G5-Arten über cache.werkzeug, Profile als eigener Eintrag
export function werkzeugHandle(kern: KernV2, cache: TeilCache, w: GehWerkzeug): Promise<Handle> {
  return w.art === "profil" ? cache.teil(schluessel("profil", w), (h) => profilBauen(kern, w, h)) : cache.werkzeug(w);
}

// Alle Teile samt Zwischenständen (Tests messen daran Bilanz und Sollmaße); jeder Wert ist ein Cache-Eintrag
export async function gehaeuseTeileBauen(kern: KernV2, pl: GehaeusePlan, o: { cache: TeilCache; signal?: AbortSignal }): Promise<GehaeuseHandles> {
  const { cache } = o;
  const opt = (h: BauHilfe) => ({ signal: h.signal ?? o.signal });
  const prim = (def: Primitiv) => cache.teil(schluessel("primitiv", def), async (h) => (await kern.anfrage("primitiv", { def }, opt(h))).koerper);
  const wz = (w: GehWerkzeug) => werkzeugHandle(kern, cache, w);
  // Ergebnis eines Booleans; ein Werkzeug-Satz ist immer eine Liste von Cache-Handles
  const boolean = async (h: BauHilfe, art: "vereinen" | "abziehen", ziel: Handle, werkzeuge: Handle[]) => {
    const r = await kern.anfrage("boolean", { art, ziel, werkzeuge }, opt(h));
    h.belegen?.(r.koerper);
    return r.koerper;
  };

  // ── Boden ──
  const sb = pl.boden;
  const schale = await cache.teil(schluessel("schale", [sb.aussen, sb.fase, sb.innen]), async (h) => {
    const zwischen: Handle[] = [];
    let koerper = await cache.werkzeug(sb.aussen);
    if (sb.fase > 0) {
      const r = await ebenenFase(kern, koerper, sb.fase, { ebene: sb.aussen.ebene, hoehe: 0, seitenHoehe: sb.aussen.hoehe, signal: h.signal ?? o.signal, belegen: h.belegen });
      koerper = r.koerper;
      zwischen.push(koerper);
    }
    return { handle: await boolean(h, "abziehen", koerper, [await cache.werkzeug(sb.innen)]), zwischen };
  });
  const anbauten = [...(await Promise.all(sb.anbauten.map(prim))), ...(await Promise.all(sb.wuelste.map(wz)))];
  const rohSchluessel = [sb.aussen, sb.fase, sb.innen, sb.anbauten, sb.wuelste];
  const bodenRoh = await cache.teil(schluessel("bodenRoh", rohSchluessel), (h) => boolean(h, "vereinen", schale, anbauten));
  const werkzeugeBoden = await Promise.all([...sb.loecher.flatMap((l) => l.werkzeuge), ...sb.werkzeuge].map(wz));
  const boden = await cache.teil(schluessel("boden", [rohSchluessel, sb.loecher.map((l) => l.werkzeuge), sb.werkzeuge]), async (h) => {
    const k = await boolean(h, "abziehen", bodenRoh, werkzeugeBoden);
    await pruefen(kern, k, "Boden", h.signal ?? o.signal);
    return k;
  });

  // ── Deckel ──
  const sd = pl.deckel;
  // Ohne Fase ist die Platte das Werkzeug selbst (kein zweiter Cache-Eintrag auf demselben Handle)
  const platte =
    sd.fase > 0
      ? await cache.teil(schluessel("platte", [sd.platte, sd.fase]), async (h) => {
          const r = await ebenenFase(kern, await cache.werkzeug(sd.platte), sd.fase, { ebene: sd.platte.ebene, hoehe: sd.platte.hoehe, seitenHoehe: sd.platte.hoehe, signal: h.signal ?? o.signal, belegen: h.belegen });
          return r.koerper;
        })
      : await cache.werkzeug(sd.platte);
  const randWerkzeuge = [await cache.werkzeug(sd.randInnen), ...(await Promise.all(sd.ausklinkungen.map(prim)))];
  const randSchluessel = [sd.randAussen, sd.randInnen, sd.ausklinkungen];
  const rand = await cache.teil(schluessel("rand", randSchluessel), async (h) => boolean(h, "abziehen", await cache.werkzeug(sd.randAussen), randWerkzeuge));
  const deckelRoh = await cache.teil(schluessel("deckelRoh", [sd.platte, sd.fase, randSchluessel]), (h) => boolean(h, "vereinen", platte, [rand]));
  const werkzeugeDeckel = await Promise.all([...sd.loecher.flatMap((l) => l.werkzeuge), ...sd.werkzeuge].map(wz));
  const einbauSchluessel = [sd.platte, sd.fase, randSchluessel, sd.loecher.map((l) => l.werkzeuge), sd.werkzeuge];
  const deckelEinbau = await cache.teil(schluessel("deckelEinbau", einbauSchluessel), async (h) => {
    const k = await boolean(h, "abziehen", deckelRoh, werkzeugeDeckel);
    await pruefen(kern, k, "Deckel", h.signal ?? o.signal);
    return k;
  });
  const deckel = await cache.teil(schluessel("deckel", [einbauSchluessel, sd.druck]), async (h) => (await kern.anfrage("einbacken", { handle: deckelEinbau, matrix: sd.druck }, opt(h))).handle);
  return { schale, bodenRoh, boden, platte, rand, deckelRoh, deckelEinbau, deckel, werkzeugeBoden, werkzeugeDeckel, anbauten };
}

// G12: Bezugsflächen der waagrechten Seiten (dort sitzen Inlay-Taschen): Rahmen mittig im Teil, u längs der Breite,
// n = u × v nach außen. Rahmen in Einbaulage, beim Deckel mit pl.deckel.druck in die Drucklage gebracht – so folgt ein
// Merkmal seiner Fläche, wenn der Deckel beim Bearbeiten woanders hin rückt. Jede ebene Fläche dieser Ebene mit
// dieser Normale trägt die Rolle (der Deckel hat innen zwei: in und vor dem Zentrierrand).
// F11 A2: dazu die vier Außenwände des Bodens („wand-links“ …, Rahmen wie wandRahmen: u von außen gesehen nach rechts,
// v = Z, mittig in der Wand) – Konstruktionsebenen an einer Wand folgen ihr, wenn sich Breite oder Tiefe ändern.
const X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1], MINUS_Y: Vec3 = [0, -1, 0];
const WAENDE = ["links", "rechts", "vorne", "hinten"] as const;
export function bezugsRahmen(pl: GehaeusePlan): { boden: Omit<Bezug, "tag">[]; deckel: Omit<Bezug, "tag">[] } {
  const { b, hb, d } = pl.masse;
  const m = pl.deckel.druck;
  const drucklage = (r: Bezug["rahmen"]): Bezug["rahmen"] => ({ ursprung: anwenden(m, r.ursprung), u: richtungAnwenden(m, r.u), v: richtungAnwenden(m, r.v) });
  return {
    boden: [
      { rolle: "boden-aussen", rahmen: { ursprung: [0, 0, 0], u: X, v: MINUS_Y } },
      { rolle: "boden-innen", rahmen: { ursprung: [0, 0, b], u: X, v: Y } },
      ...WAENDE.map((w) => {
        const r = wandRahmen(pl.masse, w);
        return { rolle: `wand-${w}`, rahmen: { ursprung: [r.n[0] * r.aussen, r.n[1] * r.aussen, hb / 2] as Vec3, u: r.e, v: Z } };
      }),
    ],
    deckel: [
      { rolle: "deckel-aussen", rahmen: drucklage({ ursprung: [0, 0, hb + d], u: X, v: Y }) },
      { rolle: "deckel-innen", rahmen: drucklage({ ursprung: [0, 0, hb], u: X, v: MINUS_Y }) },
    ],
  };
}
async function bezuegeFinden(kern: KernV2, handle: Handle, rahmen: readonly Omit<Bezug, "tag">[], signal?: AbortSignal): Promise<Bezug[]> {
  const flaechen = (await kern.anfrage("info", { handle }, { signal })).flaechen;
  const aus: Bezug[] = [];
  for (const r of rahmen) {
    const n = einheit(kreuz(r.rahmen.u, r.rahmen.v));
    for (const f of flaechen)
      if (f.typ === "eben" && f.ebene && laenge(minus(einheit(f.ebene.normale), n)) <= 1e-6 && Math.abs(punkt(minus(f.ebene.ursprung, r.rahmen.ursprung), n)) <= 1e-6) aus.push({ ...r, tag: f.tag });
  }
  return aus;
}

// ErzeugerDef.bauen: Boden + Deckel als Satz, beide an der Platzierung O (neue Teile), in Drucklage
export async function gehaeuseBauen(kern: KernV2, pl: GehaeusePlan, o: BauOptionen): Promise<BauErgebnis> {
  const h = await gehaeuseTeileBauen(kern, pl, { cache: o.cache, signal: o.signal });
  const r = bezugsRahmen(pl);
  const teil = async (rolle: string, name: string, handle: Handle, rahmen: readonly Omit<Bezug, "tag">[]): Promise<TeilErgebnis> => ({ rolle, name, handle, anordnung: pl.anordnung, druckOben: [...DRUCK_OBEN], druckbar: true, bezuege: await bezuegeFinden(kern, handle, rahmen, o.signal) });
  return { daten:{aussen:[pl.masse.ba,pl.masse.ta,pl.masse.hb+pl.masse.d],wand:pl.masse.w,schraube:pl.masse.schraube}, teile: [await teil("boden", "Boden", h.boden, r.boden), await teil("deckel", "Deckel", h.deckel, r.deckel)], info: [], hinweise: [] };
}

