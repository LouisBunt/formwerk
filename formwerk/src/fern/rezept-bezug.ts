// Tags werden Abfragen (F12 F2): ein Rezept darf keine Tags speichern – sie gelten nur bis zur nächsten Änderung. Wer ein
// Rezept aufnimmt oder einen Befehl an ein Rezept-Teil hängt, hat aber Tags in der Hand. Dieses Modul macht daraus, der
// Reihe nach: (1) eine Rolle, die genau diese Tags hat → {objekt, rolle}; (2) eine Abfrage (filter) aus Typ, Normale,
// extrem entlang der Normalen bzw. Typ, Richtung, angrenzend an Rollen; (3) naechsteZu mit der Warnung „Bezug nur über
// den Ort – kippt, wenn sich Maße ändern“. Jede Umwandlung wird mit der echten Abfrage geprüft und muss genau diese Tags
// treffen. Gelesen wird der Zustand VOR dem Schritt (die Tags sind die von damals).

import { rollenLesen } from "../szene/rollen.ts";
import type { SzObjekt } from "../szene/szene.ts";
import type { FlaechenBild, KantenBild, TeilBezug, TeilFilter, Vec3 } from "./protokoll.ts";
import { abfragen, objektGeometrie } from "./methoden-szene.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
export interface Umgewandelt {
  bezug: TeilBezug;
  warnung?: string;
}

const gleichMenge = (a: readonly number[], b: readonly number[]) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
const NAEHERUNG = "Bezug nur über den Ort – kippt, wenn sich Maße ändern";

// Achsrichtung → extrem (nur wenn die Normale/Richtung genau eine Achse ist)
function achsenWort(v: readonly number[]): "oben" | "unten" | "vorne" | "hinten" | "links" | "rechts" | undefined {
  const [x, y, z] = v as Vec3;
  const dom = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  if (dom < 0.9999) return undefined;
  if (Math.abs(z) === dom) return z > 0 ? "oben" : "unten";
  if (Math.abs(y) === dom) return y > 0 ? "hinten" : "vorne";
  return x > 0 ? "rechts" : "links";
}
const richtungVon = (e: KantenBild): Vec3 => {
  const d: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]];
  const l = Math.hypot(...d) || 1;
  return [d[0] / l, d[1] / l, d[2] / l];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

// Trifft der Filter genau diese Tags?
async function trifft(o: Koerper, art: "flaeche" | "kante", filter: TeilFilter, tags: readonly number[]): Promise<boolean> {
  try {
    const { treffer } = await abfragen(o.id, art, filter);
    return gleichMenge(
      treffer.map((k) => k.tag),
      tags,
    );
  } catch {
    return false;
  }
}

async function ersterTreffer(o: Koerper, art: "flaeche" | "kante", kandidaten: TeilFilter[], tags: readonly number[]): Promise<TeilFilter | undefined> {
  for (const f of kandidaten) if (await trifft(o, art, f, tags)) return f;
  return undefined;
}

// Flächen: eine Rolle mit genau diesen Tags, sonst Abfragen
async function flaechenBezug(o: Koerper, tags: readonly number[], alias: string, bilder: FlaechenBild[]): Promise<Umgewandelt> {
  const rollen = rollenLesen(o);
  const rolle = rollen.find((r) => gleichMenge(r.tags, tags));
  if (rolle) return { bezug: { objekt: alias, rolle: rolle.name } };
  const mehrere = tags.map((t) => bilder.find((f) => f.tag === t)).filter((f): f is FlaechenBild => !!f);
  if (mehrere.length !== tags.length) return { bezug: { objekt: alias, art: "flaeche", filter: { naechsteZu: [0, 0, 0] } }, warnung: NAEHERUNG };
  const einzel = (f: FlaechenBild): TeilFilter[] => {
    const aus: TeilFilter[] = [];
    if (f.typ === "eben" && f.ebene) {
      const n = f.ebene.normale as Vec3;
      const wort = achsenWort(n);
      aus.push({ typ: "eben", normale: n.map(r3) as Vec3, ...(wort && { extrem: wort }) });
      aus.push({ typ: "eben", normale: n.map(r3) as Vec3 });
      aus.push({ typ: "eben", normale: n.map(r3) as Vec3, flaeche: [r3(f.flaeche * 0.99), r3(f.flaeche * 1.01)] });
    }
    if ((f.typ === "zylinder" || f.typ === "kegel") && f.achse) {
      aus.push({ typ: f.typ, radius: r3(f.achse.radius), achse: f.achse.richtung.map(r3) as Vec3, ...(f.loch !== undefined && { loch: true }) });
      aus.push({ typ: f.typ, radius: r3(f.achse.radius), achse: f.achse.richtung.map(r3) as Vec3 });
    }
    aus.push({ typ: f.typ, flaeche: [r3(f.flaeche * 0.99), r3(f.flaeche * 1.01)] });
    return aus;
  };
  if (mehrere.length === 1) {
    const f = await ersterTreffer(o, "flaeche", einzel(mehrere[0]!), tags);
    if (f) return { bezug: { objekt: alias, art: "flaeche", filter: f } };
  } else {
    // dieselbe Abfrage für alle (z. B. alle ebenen Flächen mit Normale +Z) oder eine Vereinigung der einzelnen
    const gemeinsam = mehrere.every((f) => f.typ === mehrere[0]!.typ) ? [{ typ: mehrere[0]!.typ } as TeilFilter] : [];
    const g = await ersterTreffer(o, "flaeche", gemeinsam, tags);
    if (g) return { bezug: { objekt: alias, art: "flaeche", filter: g } };
    const teile: TeilFilter[] = [];
    for (const f of mehrere) {
      const e = await ersterTreffer(o, "flaeche", einzel(f), [f.tag]);
      if (!e) break;
      teile.push(e);
    }
    if (teile.length === mehrere.length) {
      const oder: TeilFilter = { oder: teile };
      if (await trifft(o, "flaeche", oder, tags)) return { bezug: { objekt: alias, art: "flaeche", filter: oder } };
    }
  }
  const mitten = mehrere.map((f) => ({ naechsteZu: f.mitte.map(r3) as Vec3 }));
  return { bezug: { objekt: alias, art: "flaeche", filter: mitten.length === 1 ? mitten[0]! : { oder: mitten } }, warnung: NAEHERUNG };
}

// Kanten: Typ, Richtung, Knick und „angrenzend an Rollen“. Die Kandidaten kommen aus den Rollen des Körpers; geprüft wird
// jeder mit der echten Abfrage (Rollen, die gar nicht an die Kanten grenzen, scheiden vorher aus).
async function kantenBezug(o: Koerper, tags: readonly number[], alias: string, kanten: KantenBild[]): Promise<Umgewandelt> {
  const ziel = tags.map((t) => kanten.find((k) => k.tag === t)).filter((k): k is KantenBild => !!k);
  const gemeinsamTyp = ziel.length && ziel.every((k) => k.typ === ziel[0]!.typ) ? ziel[0]!.typ : undefined;
  const rollen = rollenLesen(o).map((r) => r.name).slice(0, 80);
  // Rollen, an die (mindestens) alle Ziel-Kanten grenzen
  const passend: string[] = [];
  for (const r of rollen) {
    try {
      const { treffer } = await abfragen(o.id, "kante", { angrenzend: { rolle: r } });
      const da = new Set(treffer.map((k) => k.tag));
      if (tags.every((t) => da.has(t))) passend.push(r);
    } catch {
      /* Rolle ohne Flächen */
    }
  }
  const typen: (Partial<TeilFilter>)[] = gemeinsamTyp ? [{ typ: gemeinsamTyp }, {}] : [{}];
  const knicke: (Partial<TeilFilter>)[] = [{ kante: "konvex" }, { kante: "konkav" }, { kante: "glatt" }, {}];
  const kandidaten: TeilFilter[] = [];
  const dir = ziel.length === 1 && ziel[0]!.typ === "linie" ? (richtungVon(ziel[0]!).map(r3) as Vec3) : undefined;
  for (const r of passend) for (const t of typen) for (const k of knicke) kandidaten.push({ ...t, ...k, angrenzend: { rolle: r } });
  if (dir) for (const r of passend) kandidaten.push({ typ: "linie", richtung: dir, angrenzend: { rolle: r } });
  for (const t of typen) for (const k of knicke) if (Object.keys(t).length || Object.keys(k).length) kandidaten.push({ ...t, ...k });
  if (gemeinsamTyp !== "kreis") kandidaten.push({ kante: "konvex", nicht: { typ: "kreis" } });
  if (ziel.length === 1) {
    const k = ziel[0]!;
    if (k.typ === "kreis" && k.kreis) kandidaten.push({ typ: "kreis", radius: r3(k.kreis.radius), achse: k.kreis.normale.map(r3) as Vec3 });
    if (dir) kandidaten.push({ typ: "linie", richtung: dir, laenge: [r3(k.laenge * 0.99), r3(k.laenge * 1.01)] });
  }
  const f = await ersterTreffer(o, "kante", kandidaten, tags);
  if (f) return { bezug: { objekt: alias, art: "kante", filter: f } };
  if (ziel.length > 1) {
    // jede Kante einzeln, dann vereinigt
    const teile: TeilFilter[] = [];
    for (const k of ziel) {
      const e = (await kantenBezug(o, [k.tag], alias, kanten)).bezug;
      if (!("filter" in e) || "naechsteZu" in e.filter) break;
      teile.push(e.filter);
    }
    if (teile.length === ziel.length) {
      const oder: TeilFilter = { oder: teile };
      if (await trifft(o, "kante", oder, tags)) return { bezug: { objekt: alias, art: "kante", filter: oder } };
    }
  }
  const mitten = ziel.map((k) => ({ naechsteZu: k.mitte.map(r3) as Vec3 }));
  return { bezug: { objekt: alias, art: "kante", filter: mitten.length === 1 ? mitten[0]! : { oder: mitten } }, warnung: NAEHERUNG };
}

// Tags eines Körpers → Abfrage (oder Rolle). `alias` ersetzt das Objekt im Ergebnis.
export async function tagsZuBezug(o: Koerper, art: "flaeche" | "kante", tags: readonly number[], alias: string): Promise<Umgewandelt> {
  const g = await objektGeometrie(o, "welt", true, true);
  if (!g?.flaechen || !g.kanten) return { bezug: { objekt: alias, art, filter: { naechsteZu: [0, 0, 0] } }, warnung: NAEHERUNG };
  return art === "flaeche" ? flaechenBezug(o, tags, alias, g.flaechen) : kantenBezug(o, tags, alias, g.kanten);
}
