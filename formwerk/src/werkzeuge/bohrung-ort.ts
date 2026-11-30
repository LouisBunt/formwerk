// Lochorte für den Bohrungs-Befehl: Aus einem Klick (oder einer Skript-Antwort „@x,y,z“, einem vorausgewählten
// Kreis) werden Zielkörper, ebene Fläche und Lochsystem – gerechnet im LOKALEN System des Körpers, damit
// Platzierung und Flächen-Tags erhalten bleiben (wie Rundung und Fase). Ungleichmäßig skalierte
// oder gescherte Platzierungen lassen sich so nicht abbilden und werden abgelehnt.
// v1 bohrt nur in ebene Flächen: Achse = −Flächennormale, „oben“ = Szenen-Z (Druckrichtung).
// Fehlt die Fläche (Klick neben den Körper, Skript ohne Objekt), kommt ein Grund statt eines Ortes zurück –
// der Befehl lehnt die Antwort damit ab (k.ablehnen), statt still ein Loch zu wenig zu bohren.

import type { Kontext, Punkt } from "../befehle/rahmen.ts";
import type { FlaechenInfo, Info, Matrix4, Netz, Vec3 } from "../kern2/protokoll.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { aehnlichkeit, type LochSystem, lochPunkt, lochSystem, richtungAnwenden, starrInvers, systemAbbilden } from "./bohrgeometrie.ts";
import { anwenden, einheit, laenge, mal, minus, punkt as skalar } from "./mathe.ts";
import { strahlTreffer } from "./strahl.ts";
import { huelleMelden, infoFertig, lokaleHuelleFertig } from "../app/infos.ts";
import { tr } from "../sprache/sprache.ts";

export type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Kurve = Extract<SzObjekt, { art: "kurve" }>;

// Wie genau ein Punkt (mm) auf der Fläche liegen muss: Skript-Punkte ±1e-3; ein Klick der Ansicht trifft das
// Anzeige-Netz (Float32, eben exakt) – mit Tag reicht dafür eine gröbere Ebenen-Toleranz, projiziert wird ohnehin
export const AUF_FLAECHE = 1e-3;
const AUF_EBENE_MIT_TAG = 0.05;
// Klick auf eine runde oder gewölbte Fläche (Seite eines Zylinders …): Loch und Bohrung gehen nur in flache Stellen
export const NICHT_FLACH = tr("Diese Fläche ist nicht flach – ein Loch geht nur in flache Stellen. Klick oben, unten oder auf eine gerade Seite");

export interface BohrOrt {
  welt: LochSystem; // Lochmitte auf der Fläche, Achse ins Material – Welt (Hilfslinien, Abstände)
  sys: LochSystem; // dasselbe Loch Körper-lokal (Werkzeuge, Strahl gegen das Netz); massstab = Einheiten je mm
  flaeche: number; // Tag der Fläche, in die gebohrt wird
  kreise?: readonly string[]; // vorausgewählte Kreis-Kurven bzw. Skizzenkreise („<Skizze>#<Nr>“) mit dieser Mitte (konzentrisch = ein Ort; beim Übernehmen weg)
}

export interface KoerperDaten {
  info: Info; // lokal
  netz: Netz; // Anzeige-Netz, lokal (Strahltest für „durch“)
}

// Je Befehlslauf: Info und Netz eines Shapes nur einmal holen (Shapes sind unveränderlich, Schlüssel = Handle).
// Das Netz nur für den Zielkörper – die Ortssuche über alle Körper braucht nur die Info. 1.1: eine schon bekannte
// Info (app/infos.ts) gilt mit, und `ausserhalb` sortiert ferne Körper über die gemerkte Hülle aus, ohne den Kern zu
// fragen – sonst kostet eine Ortssuche in einer Baugruppe je Körper eine volle Info (2 500 Körper: 110 s).
export class KoerperCache {
  private k: Kontext;
  private infos = new Map<number, Promise<Info>>();
  private netze = new Map<number, Promise<Netz>>();
  constructor(k: Kontext) {
    this.k = k;
  }
  private merken<T>(m: Map<number, Promise<T>>, handle: number, f: () => Promise<T>): Promise<T> {
    let d = m.get(handle);
    if (!d) {
      d = f();
      d.catch(() => m.delete(handle)); // nächster Versuch fragt neu
      m.set(handle, d);
    }
    return d;
  }
  info(handle: number): Promise<Info> {
    const da = infoFertig(handle);
    if (da) return Promise.resolve(da);
    return this.merken(this.infos, handle, async () => {
      const i = await this.k.kern.anfrage("info", { handle }, { signal: this.k.signal });
      huelleMelden(handle, i);
      return i;
    });
  }
  // Liegt pL (lokal) sicher außerhalb der Hülle (+ rand)? Ohne bekannte Hülle entscheidet die Info.
  async ausserhalb(handle: number, pL: Vec3, rand: number): Promise<boolean> {
    const b = lokaleHuelleFertig(handle) ?? (await this.info(handle));
    const r = rand + ("toleranz" in b ? b.toleranz : 0);
    return pL.some((x, i) => x < b.min[i] - r || x > b.max[i] + r);
  }
  async holen(handle: number): Promise<KoerperDaten> {
    const netz = this.merken(this.netze, handle, () => this.k.kern.anfrage("tessellieren", { handle, qualitaet: "anzeige" }, { signal: this.k.signal }));
    const [info, n] = await Promise.all([this.info(handle), netz]);
    return { info, netz: n };
  }
}

export const ungleichmaessig = (o: { name: string }) =>
  tr`„${o.name}“ ist ungleichmäßig skaliert oder geschert – dort kann nicht gebohrt werden (Platzierung erst zurücksetzen)`;

const abstandEbene = (p: Vec3, e: { ursprung: Vec3; normale: Vec3 }) => skalar(minus(p, e.ursprung), e.normale);

// Lochsysteme aus einer ebenen Fläche (lokal) und dem Punkt darauf (lokal, wird auf die Ebene projiziert).
// Welt zuerst (oben = Szenen-Z), dann mit der Inversen ins Lokale: so gilt „oben“ auch für gedrehte Körper.
export function ortAusFlaeche(platzierung: Matrix4, f: FlaechenInfo, pLokal: Vec3): Omit<BohrOrt, "kreise"> | null {
  const inv = starrInvers(platzierung);
  if (!inv || !f.ebene) return null;
  const e = f.ebene;
  const auf = minus(pLokal, mal(e.normale, abstandEbene(pLokal, e)));
  const welt = lochSystem(anwenden(platzierung, auf), einheit(richtungAnwenden(platzierung, e.normale)), {
    x: einheit(richtungAnwenden(platzierung, e.xRichtung)),
  });
  return { welt, sys: systemAbbilden(welt, inv), flaeche: f.tag };
}

export type OrtErgebnis = { ziel: Koerper; ort: Omit<BohrOrt, "kreise"> } | { grund: string };

// Klick → Ort. `zielId`: Körper der schon gesetzten Löcher (ein Durchgang bohrt in einen Körper).
// Fang „Zentrum“ zuerst über den Kreis (ortAmZentrum). Getroffener Körper mit Flächen-Tag: diese Fläche (liegt
// der Punkt nicht auf ihr, wird gesucht). Sonst – Kurve, Bett, Skript ohne Objekt – unter den sichtbaren Körpern
// die ebene Fläche suchen, auf der der Punkt liegt (Ebene, dann exakt per `messen`).
export async function ortAusPunkt(k: Kontext, cache: KoerperCache, p: Punkt, zielId?: string): Promise<OrtErgebnis> {
  const z = k.zustand();
  const getroffen = p.objekt !== undefined ? z.szene.objekte.get(p.objekt) : undefined;
  const alle = [...z.szene.objekte.values()].filter((o): o is Koerper => o.art === "koerper" && o.sichtbar);
  const nachZiel = [...alle.filter((o) => o.id === zielId), ...alle.filter((o) => o.id !== zielId)];
  const gesperrt = (o: Koerper) => ({ grund: tr`„${o.name}“ ist gesperrt – erst entsperren, dann bohren` });
  // Gefunden: Sperre, „ein Körper je Durchgang“, dann das Lochsystem
  const ortAus = (o: Koerper, f: FlaechenInfo, pL: Vec3): OrtErgebnis => {
    if (o.gesperrt) return gesperrt(o);
    if (zielId !== undefined && o.id !== zielId) {
      const ziel = z.szene.objekte.get(zielId);
      return { grund: tr`Eine Bohrung geht in einen Körper (${ziel ? `„${ziel.name}“` : tr("den ersten")}) – erst mit Enter übernehmen, dann „${o.name}“ bohren` };
    }
    const ort = ortAusFlaeche(o.platzierung, f, pL);
    return ort ? { ziel: o, ort } : { grund: ungleichmaessig(o) };
  };
  if (p.fang === "Zentrum") {
    const zuerst = getroffen?.art === "koerper" ? [getroffen] : [];
    for (const o of [...zuerst, ...nachZiel.filter((x) => x !== getroffen)]) {
      const r = await ortAmZentrum(k, cache, o, p);
      if (r) return ortAus(o, r.f, r.pL);
    }
  }
  const kandidaten = getroffen?.art === "koerper" ? [getroffen] : nachZiel;
  const gruende: string[] = [];
  for (const o of kandidaten) {
    if (o.gesperrt && o === getroffen) return gesperrt(o);
    const inv = starrInvers(o.platzierung);
    if (!inv) {
      if (o === getroffen) return { grund: ungleichmaessig(o) };
      gruende.push(ungleichmaessig(o));
      continue;
    }
    const s = aehnlichkeit(inv)!.s; // lokale Einheiten je mm
    const pL = anwenden(inv, p.p);
    const rand = AUF_EBENE_MIT_TAG * s;
    if (o !== getroffen && (await cache.ausserhalb(o.handle, pL, rand))) continue; // weit weg
    const info = await cache.info(o.handle);
    let f: FlaechenInfo | undefined;
    const mitTag = o === getroffen && p.tag !== undefined ? info.flaechen.find((x) => x.tag === p.tag) : undefined;
    if (mitTag && (mitTag.typ !== "eben" || !mitTag.ebene)) return { grund: NICHT_FLACH };
    if (mitTag?.ebene && Math.abs(abstandEbene(pL, mitTag.ebene)) <= rand) {
      // Auch mit Tag muss der Punkt IN der Fläche liegen (ein Skript kann einen falschen Tag schicken); die Mitte
      // eines vorhandenen Lochs hat ortAmZentrum schon genommen
      const e = mitTag.ebene;
      const auf = minus(pL, mal(e.normale, abstandEbene(pL, e)));
      const m = await k.kern.anfrage("messen", { a: { punkt: auf }, b: { handle: o.handle, tag: mitTag.tag } }, { signal: k.signal });
      if (m.abstand <= rand) f = mitTag;
    }
    if (!f) {
      // Kandidaten: ebene Flächen, deren Ebene den Punkt enthält; genau prüfen, ob er IN der Fläche liegt
      const ebenen = info.flaechen.filter((x) => x.typ === "eben" && x.ebene && Math.abs(abstandEbene(pL, x.ebene)) <= AUF_FLAECHE * s);
      for (const x of ebenen) {
        const m = await k.kern.anfrage("messen", { a: { punkt: pL }, b: { handle: o.handle, tag: x.tag } }, { signal: k.signal });
        if (m.abstand <= AUF_FLAECHE * s) {
          f = x;
          break;
        }
      }
    }
    if (!f) {
      if (o === getroffen) return { grund: tr`Daneben – der Punkt liegt auf keiner ebenen Fläche von „${o.name}“` };
      continue;
    }
    return ortAus(o, f, pL);
  }
  return { grund: gruende[0] ?? tr("Daneben – dort liegt keine ebene Körperfläche (Fläche eines Körpers anklicken)") };
}

// Fang „Zentrum“ auf die Mitte eines vorhandenen Lochs (Senkung nachträglich): Der Zeiger liegt
// dann IM Loch – getroffen ist das Bett, die Lochwand (Zylinder-Tag) oder die Kreiskante (Kanten-Tag), per Fern
// oft gar nichts. Maßgeblich ist deshalb der Kreis, nicht der Treffer: eine Kreiskante dieses Körpers mit Mitte ≈ p
// und die ebene Fläche, an der sie liegt (Ebene enthält p, Normale ∥ Kreisnormale, Kantenpunkt per `messen` auf
// ihr; die getroffene zuerst). Ist die Fläche an der Mitte von außen verdeckt – der Kreis am Fuß eines Zapfens –,
// gilt sie nicht: sonst bohrte das unter den Zapfen. Ohne passenden Kreis null (dann der gewöhnliche Weg).
async function ortAmZentrum(k: Kontext, cache: KoerperCache, o: Koerper, p: Punkt): Promise<{ f: FlaechenInfo; pL: Vec3 } | null> {
  const inv = starrInvers(o.platzierung);
  if (!inv) return null;
  const s = aehnlichkeit(inv)!.s;
  const pL = anwenden(inv, p.p);
  const rand = AUF_EBENE_MIT_TAG * s;
  if (await cache.ausserhalb(o.handle, pL, rand)) return null;
  const info = await cache.info(o.handle);
  for (const kante of info.kanten) {
    const kreis = kante.kreis;
    if (!kreis || laenge(minus(kreis.mitte, pL)) > rand) continue;
    const n = einheit(kreis.normale);
    const flaechen = info.flaechen
      .filter((x) => x.typ === "eben" && x.ebene && Math.abs(abstandEbene(pL, x.ebene)) <= rand && Math.abs(skalar(x.ebene.normale, n)) >= 0.999)
      .sort((a, b) => Number(b.tag === p.tag) - Number(a.tag === p.tag));
    for (const f of flaechen) {
      const m = await k.kern.anfrage("messen", { a: { punkt: kante.mitte }, b: { handle: o.handle, tag: f.tag } }, { signal: k.signal });
      if (m.abstand > AUF_FLAECHE * s) continue; // Kante liegt nicht an dieser Fläche
      const auf = minus(pL, mal(f.ebene!.normale, abstandEbene(pL, f.ebene!)));
      const { netz } = await cache.holen(o.handle);
      if (strahlTreffer(netz, auf, f.ebene!.normale)[0]?.austritt) continue; // von außen verdeckt (Zapfen)
      return { f, pL };
    }
  }
  return null;
}

// Vorausgewählte Kurve → Mittelpunkt (Welt), wenn sie ein geschlossener Kreis ist; sonst null (wird übergangen)
export async function kreisMitte(k: Kontext, kurve: Kurve): Promise<Vec3 | null> {
  const i = await k.kern.anfrage("info", { handle: kurve.handle }, { signal: k.signal });
  const kante = i.kanten.length === 1 ? i.kanten[0] : undefined;
  if (kante?.typ !== "kreis" || !kante.kreis) return null;
  const geschlossen = Math.abs(kante.laenge - 2 * Math.PI * kante.kreis.radius) <= 1e-6 * Math.max(1, kante.laenge);
  return geschlossen ? anwenden(kurve.platzierung, kante.kreis.mitte) : null;
}

// Kreis um die Lochachse (Welt) für Hilfslinien: Radius in mm, t = Tiefe entlang der Achse
export function ring(sys: LochSystem, r: number, t = 0, n = 48): Vec3[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const w = (i / n) * 2 * Math.PI;
    return lochPunkt(sys, r * Math.cos(w), r * Math.sin(w), t);
  });
}
