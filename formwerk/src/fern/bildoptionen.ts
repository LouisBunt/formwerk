// Prüfbild-Optionen auflösen (F12 D4), DOM-frei: Namen und Aliase → Ids, Teile (Tag, Abfrage, Rolle) → Tags je Objekt,
// Schnitt → Ebene (Normale, Ursprung), Gelenk → die Platzierung der Klappe nur fürs Bild, raster → vier Kacheln. Das
// Bild selbst rechnet app/ansicht/pruefbild.ts in der Oberfläche; hier steht, was sich ohne three.js prüfen lässt
// (Test: scripts/fern-messen-test.ts).
//
// Gelenk ohne Vertrag mit dem Scharnier-Erzeuger: die Achse ist die gemeinsame Achse koaxialer Zylinderflächen beider
// Partner (die Knöchel). Positiver Winkel öffnet die Klappe – ihr Mittelpunkt hebt sich (z wächst).

import { infoVon } from "../app/infos.ts";
import { zustand } from "../app/zustand.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { anwenden, drehung, einheit, kreuz, laenge, matMal, minus, punkt } from "../werkzeuge/mathe.ts";
import { abbildung, flaecheBild } from "./kurzform.ts";
import { weltHuelle } from "./methoden-objekt.ts";
import { idsPruefen, kernNoetig, objektRef, refsAufloesen, teileAufloesen } from "./methoden-szene.ts";
import { type Params, type TeilBezug, type Voreinstellung, VORGABEN } from "./protokoll.ts";
import { FernFehler, type FernKontext } from "./verteiler.ts";

export interface BildSchnitt {
  normale: Vec3; // behalten: n·p ≤ n·ursprung
  ursprung: Vec3;
}
export interface BildKachel {
  ansicht?: Voreinstellung | "aktuell";
  kamera?: { position: Vec3; ziel: Vec3 };
  name?: string;
  schnitt?: BildSchnitt;
  drehungen?: { id: string; matrix: Matrix4 }[];
}
// = PruefbildOptionen (app/ansicht/pruefbild.ts), ohne three.js
export interface BildOptionen {
  breite: number;
  hoehe: number;
  kacheln: BildKachel[];
  projektion: "ortho" | "perspektive";
  einpassen?: boolean | string[];
  nur?: string[];
  ausblenden?: string[];
  durchsichtig?: string[];
  hervorheben?: { objekte: string[]; flaechen: Map<string, number[]>; kanten: Map<string, number[]> };
  auswahlZeigen?: boolean;
  schnitt?: BildSchnitt;
  drehungen?: { id: string; matrix: Matrix4 }[];
  masse?: boolean;
  lineal?: boolean;
  gitter?: boolean;
  beschriftung?: boolean;
  bett?: boolean;
  wuerfel?: boolean;
  namen: Map<string, string>;
}

const RASTER: readonly [Voreinstellung, string][] = [["iso", "Iso"], ["vorne", "Vorne"], ["oben", "Oben"], ["rechts", "Rechts"]];
const ACHSE: Record<"x" | "y" | "z", Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

type Schnitt = NonNullable<Params<"ansicht.bild">["schnitt"]>;
export function schnittEbene(s: Schnitt): BildSchnitt {
  const unten = (s.behalten ?? "unter") === "unter";
  if ("achse" in s) {
    const n = ACHSE[s.achse];
    const u: Vec3 = [0, 0, 0];
    u["xyz".indexOf(s.achse)] = s.wert;
    return { normale: unten ? n : [-n[0], -n[1], -n[2]], ursprung: u };
  }
  const o = objektRef(s.ebene);
  if (o.art !== "ebene") throw new FernFehler("params", `„${o.name}“ ist keine Konstruktionsebene – schnitt {ebene} braucht eine (oder {achse, wert})`, { probleme: [{ pfad: "schnitt.ebene", text: "Konstruktionsebene nennen" }] });
  const n = einheit(o.ebene.normale as Vec3);
  return { normale: unten ? n : [-n[0], -n[1], -n[2]], ursprung: [...o.ebene.ursprung] as Vec3 };
}

// Gelenk: Partner des Satzes, gemeinsame Achse (koaxiale Zylinder), Drehung der Klappe nur fürs Bild
export async function gelenkDrehung(g: { satz: string; winkel: number }): Promise<{ id: string; matrix: Matrix4 }[]> {
  const o = objektRef(g.satz);
  const satz = "erzeuger" in o ? o.erzeuger?.satz : undefined;
  const szene = zustand.peek().szene.objekte;
  const partner = [o, ...(satz?.partner ?? []).map((id) => szene.get(id)).filter((x): x is SzObjekt => !!x)].filter((x, i, l) => l.findIndex((y) => y.id === x.id) === i);
  if (partner.length < 2) throw new FernFehler("nicht_gefunden", `„${o.name}“ gehört zu keinem Paar (Scharnier: Grundteil und Klappe) – gelenk braucht ein Teil eines Satzes`, { was: "objekt", id: o.id });
  const rolle = (x: SzObjekt) => ("erzeuger" in x ? x.erzeuger?.satz?.rolle : undefined);
  const klappe = partner.find((x) => rolle(x) === "klappe") ?? partner[1]!;
  const grund = partner.find((x) => x.id !== klappe.id)!;
  const achsen = async (x: SzObjekt) => {
    if (!("handle" in x)) return [];
    const info = await infoVon(x.handle);
    const welt = abbildung(x.platzierung);
    return info.flaechen
      .filter((f) => f.typ === "zylinder" && f.achse)
      .map((f) => flaecheBild(f, welt))
      .map((f) => ({ p: f.achse!.punkt, d: einheit(f.achse!.richtung), flaeche: f.flaeche }));
  };
  const a = await achsen(grund);
  const b = await achsen(klappe);
  // koaxial: parallel und die Achsen fallen zusammen (≤ 0,01 mm); die mit der meisten Mantelfläche gewinnt
  let best: { p: Vec3; d: Vec3; gewicht: number } | null = null;
  for (const x of a) {
    for (const y of b) {
      if (laenge(kreuz(x.d, y.d)) > 1e-6) continue;
      const w = minus(y.p, x.p);
      if (laenge(minus(w, [x.d[0] * punkt(w, x.d), x.d[1] * punkt(w, x.d), x.d[2] * punkt(w, x.d)])) > 0.01) continue;
      const gewicht = x.flaeche + y.flaeche;
      if (!best || gewicht > best.gewicht) best = { p: x.p, d: x.d, gewicht };
    }
  }
  if (!best) throw new FernFehler("nicht_gefunden", `Keine gemeinsame Gelenkachse zwischen „${grund.name}“ und „${klappe.name}“ (koaxiale Zylinder)`, { was: "objekt", id: o.id });
  // Drehsinn: positiv hebt die Klappe an
  const h = await weltHuelle(klappe);
  const c: Vec3 = h ? [(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2] : best.p;
  const probe = anwenden(drehung(best.d, 1, best.p), c);
  const sinn = probe[2] >= c[2] ? 1 : -1;
  return [{ id: klappe.id, matrix: matMal(drehung(best.d, sinn * g.winkel, best.p), klappe.platzierung as Matrix4) }];
}

type Hervor = NonNullable<Params<"ansicht.bild">["hervorheben"]>;
export async function hervorhebungAufloesen(liste: Hervor, kx: FernKontext): Promise<NonNullable<BildOptionen["hervorheben"]>> {
  const objekte: string[] = [];
  const flaechen = new Map<string, number[]>();
  const kanten = new Map<string, number[]>();
  const teile: TeilBezug[] = [];
  for (const x of liste) {
    if (Object.keys(x).length === 1 && "objekt" in x && typeof x.objekt === "string") objekte.push(objektRef(x.objekt).id);
    else teile.push(x as TeilBezug);
  }
  for (const t of await teileAufloesen(teile, kx)) {
    if (t.art === "element") {
      objekte.push(t.objekt); // F11 B7: ein Skizzenelement hebt seine Skizze hervor
      continue;
    }
    const je = t.art === "flaeche" ? flaechen : kanten;
    je.set(t.objekt, [...(je.get(t.objekt) ?? []), t.tag]);
  }
  return { objekte: [...new Set(objekte)], flaechen, kanten };
}

// ansicht.bild-Params → aufgelöste Optionen (Fehler wie überall: nicht_gefunden, mehrdeutig, params)
export async function bildOptionenAufloesen(p: Params<"ansicht.bild">, kx: FernKontext): Promise<BildOptionen> {
  const raster = p.ansicht === "raster";
  const gross = raster || p.kacheln !== undefined;
  const breite = p.breite ?? (gross ? VORGABEN.kachelBreite : VORGABEN.bildBreite);
  const hoehe = p.hoehe ?? (gross ? VORGABEN.kachelHoehe : VORGABEN.bildHoehe);
  const aktuell = !gross && (p.ansicht === undefined || p.ansicht === "aktuell");
  const projektion = p.projektion ?? (aktuell ? "perspektive" : "ortho");
  const ids = async (refs: string[] | undefined) => (refs ? await refsAufloesen(refs) : undefined);
  const einpassen = Array.isArray(p.einpassen) ? await ids(p.einpassen) : p.einpassen;
  if (Array.isArray(einpassen)) await idsPruefen(einpassen);
  if (p.gelenk || p.kacheln?.some((k) => k.gelenk) || p.hervorheben) await kernNoetig(kx);
  const kacheln: BildKachel[] = raster
    ? RASTER.map(([ansicht, name]) => ({ ansicht, name }))
    : p.kacheln
      ? await Promise.all(
          p.kacheln.map(async (k) => ({
            ...(k.ansicht && { ansicht: k.ansicht }),
            ...(k.kamera && { kamera: { position: [...k.kamera.position] as Vec3, ziel: [...k.kamera.ziel] as Vec3 } }),
            ...(!k.ansicht && !k.kamera && { ansicht: "iso" as const }),
            ...(k.schnitt && { schnitt: schnittEbene(k.schnitt) }),
            ...(k.gelenk && { drehungen: await gelenkDrehung(k.gelenk) }),
          })),
        )
      : [{ ansicht: (p.ansicht ?? "aktuell") as Voreinstellung | "aktuell" }];
  const namen = new Map([...zustand.peek().szene.objekte.values()].map((o) => [o.id, o.name] as const));
  const o: BildOptionen = { breite, hoehe, kacheln, projektion, namen };
  if (einpassen !== undefined) o.einpassen = einpassen;
  for (const k of ["nur", "ausblenden", "durchsichtig"] as const) {
    const x = await ids(p[k]);
    if (x) o[k] = x;
  }
  if (p.hervorheben) o.hervorheben = await hervorhebungAufloesen(p.hervorheben, kx);
  if (p.schnitt) o.schnitt = schnittEbene(p.schnitt);
  if (p.gelenk) o.drehungen = await gelenkDrehung(p.gelenk);
  for (const k of ["auswahlZeigen", "masse", "lineal", "gitter", "beschriftung", "bett", "wuerfel"] as const) if (p[k] !== undefined) o[k] = p[k];
  return o;
}
