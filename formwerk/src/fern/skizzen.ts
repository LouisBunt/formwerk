// F11 B7: Skizzen fernfähig – Elemente als Teile ({objekt: skizze, art: "element", tag: n}), teile.suchen über
// Skizzenelemente, objekt.info einer Skizze (Modell, Status, Konflikte) und Punkte auf Elementen in der Kurzschrift
// („@mitte|Skizze 1|5“). Gerechnet wird aus dem Skizzenmodell in der Weltlage der Skizzenebene – ohne Kern.
// Nummern: Punkte und Elemente teilen einen Nummernkreis je Skizze (F11 §B1), deshalb trägt ein Teil art „element“
// beide; typ „punkt“ heißt Skizzenpunkt.
import type { Vec3 } from "../kern2/protokoll.ts";
import * as G from "../skizze/geom2d.ts";
import { loeserLaden, type SkizzenModell, skizzenStatus, statusText } from "../skizze/modell.ts";
import { elementVon, formVon, punktLage, type SkizzenObjekt, uvVon, weltVon } from "../skizze/skizze.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { aufEbeneProjizieren } from "../werkzeuge/mathe.ts";
import { grad, mm, vecMm } from "./ergebnisse.ts";
import { type ElementTyp, NAECHSTE_MM, type TeilFilter, type TeilTreffer, VORGABEN } from "./protokoll.ts";
import { FernFehler } from "./verteiler.ts";

export interface ElementKandidat {
  objekt: string;
  tag: number;
  typ: ElementTyp;
  mitte: Vec3; // Welt: Mitte der Linie bzw. des Bogens, Kreismitte, der Punkt
  a?: Vec3; // Linie, Bogen: Endpunkte
  b?: Vec3;
  zentrum?: Vec3; // Kreis, Bogen
  laenge?: number;
  radius?: number;
  hilfs?: true;
  regel?: string; // Bedingung/Maß: die Art
  treffer: TeilTreffer;
}

const istSkizze = (o: SzObjekt | undefined): o is SkizzenObjekt => o?.art === "skizze";
const welt = (o: SkizzenObjekt, p: G.P2): Vec3 => weltVon(o.ebene, p);

// Alle Punkte und Elemente einer Skizze, nach Nummer
export function elementKandidaten(o: SkizzenObjekt, mitObjekt: boolean): ElementKandidat[] {
  const m = o.modell;
  const aus: ElementKandidat[] = [];
  for (const p of m.punkte) {
    const w = welt(o, [p.u, p.v]);
    aus.push({ objekt: o.id, tag: p.n, typ: "punkt", mitte: w, ...(p.hilfs && { hilfs: true as const }), treffer: { ...(mitObjekt && { objekt: o.id }), tag: p.n, typ: "punkt", mitte: w } });
  }
  for (const e of m.elemente) {
    const f = formVon(m, e);
    const laenge = G.laenge(f);
    const k: ElementKandidat =
      f.art === "kreis"
        ? { objekt: o.id, tag: e.n, typ: "kreis", mitte: welt(o, f.m), zentrum: welt(o, f.m), radius: f.r, laenge, treffer: undefined as never }
        : { objekt: o.id, tag: e.n, typ: f.art, mitte: welt(o, G.punktBei(f, 0.5)), a: welt(o, f.a), b: welt(o, f.b), laenge, ...(f.art === "bogen" && { zentrum: welt(o, f.m), radius: f.r }), treffer: undefined as never };
    if (e.hilfs) k.hilfs = true;
    k.treffer = { ...(mitObjekt && { objekt: o.id }), tag: e.n, typ: k.typ, mitte: k.mitte, laenge, ...(k.a && { a: k.a, b: k.b }), ...(k.radius !== undefined && { radius: k.radius }) };
    aus.push(k);
  }
  return aus.sort((x, y) => x.tag - y.tag);
}

// K2: Bedingungen und Maße einer Skizze als Kandidaten (nur mit typ „bedingung“/„mass“ gesucht). Mitte: beim Maß seine
// Beschriftung, bei einer Bedingung die Mitte ihrer Bezüge.
export function regelKandidaten(o: SkizzenObjekt, mitObjekt: boolean, geo: readonly ElementKandidat[] = elementKandidaten(o, false)): ElementKandidat[] {
  const m = o.modell;
  const lage = new Map(geo.map((k) => [k.tag, k.mitte]));
  const mitteVon = (refs: readonly number[]): Vec3 => {
    const ps = refs.flatMap((r) => (lage.has(r) ? [lage.get(r)!] : []));
    if (!ps.length) return welt(o, [0, 0]);
    return [0, 1, 2].map((i) => ps.reduce((s, p) => s + p[i]!, 0) / ps.length) as Vec3;
  };
  const aus: ElementKandidat[] = [];
  for (const b of m.bedingungen) {
    const mitte = mitteVon(b.refs);
    aus.push({ objekt: o.id, tag: b.n, typ: "bedingung", mitte, regel: b.art, treffer: { ...(mitObjekt && { objekt: o.id }), tag: b.n, typ: "bedingung", mitte, art: b.art, refs: [...b.refs], ...(b.vorschlag && { vorschlag: true as const }) } });
  }
  for (const x of m.masse) {
    const mitte = welt(o, [x.lage[0], x.lage[1]]);
    const wert = x.art === "winkel" ? grad(x.wert) : mm(x.wert);
    aus.push({ objekt: o.id, tag: x.n, typ: "mass", mitte, regel: x.art, treffer: { ...(mitObjekt && { objekt: o.id }), tag: x.n, typ: "mass", mitte, art: x.art, refs: [...x.refs], wert, ...(x.getrieben && { getrieben: true as const }) } });
  }
  return aus;
}
// nur ein ausdrückliches typ (auch in oder) holt Bedingungen/Maße dazu – „nicht: {typ: "mass"}“ nicht
const mitRegeln = (f: TeilFilter | undefined): boolean => !!f && (f.typ === "bedingung" || f.typ === "mass" || (f.oder ?? []).some(mitRegeln));

const EXTREM: Record<NonNullable<TeilFilter["extrem"]>, [number, number]> = { oben: [2, 1], unten: [2, -1], vorne: [1, -1], hinten: [1, 1], links: [0, -1], rechts: [0, 1] };
const bereich = (wert: number | undefined, soll: number | [number, number] | undefined, tol: number) =>
  soll === undefined || (wert !== undefined && (typeof soll === "number" ? Math.abs(wert - soll) <= tol : wert >= soll[0] - tol && wert <= soll[1] + tol));
const winkel = (a: readonly number[], b: readonly number[]) => {
  const la = Math.hypot(...a), lb = Math.hypot(...b);
  const c = (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!) / (la * lb);
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
};

function passt(f: TeilFilter, k: ElementKandidat): boolean {
  const tol = f.toleranz ?? VORGABEN.toleranz;
  if (f.typ !== undefined && k.typ !== f.typ) return false;
  if (f.regel !== undefined && k.regel !== f.regel) return false;
  const zs = k.a && k.b ? [k.a[2], k.b[2]] : [k.mitte[2]];
  if (f.z !== undefined && !zs.every((z) => (typeof f.z === "number" ? Math.abs(z - f.z) <= tol : z >= f.z![0] - tol && z <= f.z![1] + tol))) return false;
  if (f.in && ![0, 1, 2].every((i) => k.mitte[i]! >= f.in!.min[i]! - tol && k.mitte[i]! <= f.in!.max[i]! + tol)) return false;
  if (!bereich(k.radius, f.radius, tol) || !bereich(k.laenge, f.laenge, tol)) return false;
  if (f.richtung) {
    if (k.typ !== "linie" || !k.a || !k.b) return false;
    const d = [k.b[0] - k.a[0], k.b[1] - k.a[1], k.b[2] - k.a[2]];
    const w = winkel(d, f.richtung);
    if (Math.min(w, 180 - w) > (f.winkelToleranz ?? VORGABEN.winkelToleranz)) return false;
  }
  return true;
}

// Abstand eines Weltpunkts zu einem Element (in der Ebene und senkrecht dazu)
function abstandZu(o: SkizzenObjekt, k: ElementKandidat, p: Vec3): number {
  const auf = aufEbeneProjizieren(o.ebene, p);
  const senkrecht = Math.hypot(p[0] - auf[0], p[1] - auf[1], p[2] - auf[2]);
  if (k.typ === "bedingung" || k.typ === "mass") return Math.hypot(p[0] - k.mitte[0], p[1] - k.mitte[1], p[2] - k.mitte[2]);
  const q = uvVon(o.ebene, auf);
  const e = elementVon(o.modell, k.tag);
  const inEbene = e ? G.naechster(formVon(o.modell, e), q).abstand : G.abstand(punktLage(o.modell, k.tag), q);
  return Math.hypot(inEbene, senkrecht);
}

// `regeln`: ein übergeordneter Filter hat typ bedingung/mass. Bedingungen und Maße kommen nur durch Zweige, die ihn
// selbst oder von oben haben – „oder: [{typ: "mass"}, {z: 0}]“ holt über {z: 0} keine Bedingungen dazu
const istRegel = (k: ElementKandidat) => k.typ === "bedingung" || k.typ === "mass";
function filtern(f: TeilFilter, menge: readonly ElementKandidat[], skizzen: ReadonlyMap<string, SkizzenObjekt>, regeln = false): ElementKandidat[] {
  const eigen = regeln || f.typ === "bedingung" || f.typ === "mass";
  const zulassen = eigen || !!f.oder?.length; // die oder-Zweige entscheiden selbst
  let aus = menge.filter((k) => (zulassen || !istRegel(k)) && passt(f, k));
  if (f.oder) {
    const vereint = new Set<ElementKandidat>();
    for (const g of f.oder) for (const k of filtern(g, menge, skizzen, eigen)) vereint.add(k);
    aus = aus.filter((k) => vereint.has(k));
  }
  if (f.nicht) {
    const weg = new Set(filtern(f.nicht, menge, skizzen, zulassen));
    aus = aus.filter((k) => !weg.has(k));
  }
  if (f.extrem && aus.length) {
    const tol = f.toleranz ?? VORGABEN.toleranz;
    const [achse, vz] = EXTREM[f.extrem];
    const best = Math.max(...aus.map((k) => k.mitte[achse]! * vz));
    aus = aus.filter((k) => k.mitte[achse]! * vz >= best - tol);
  }
  if (f.naechsteZu) {
    // Punkte vor Elementen: liegt ein Punkt in Reichweite, ist er gemeint (die Ecke, nicht die Linie daneben)
    const naechster = (liste: readonly ElementKandidat[]) => {
      let b: { k: ElementKandidat; d: number } | null = null;
      for (const k of liste) {
        const d = abstandZu(skizzen.get(k.objekt)!, k, f.naechsteZu!);
        if (!b || d < b.d) b = { k, d };
      }
      return b;
    };
    const punkt = naechster(aus.filter((k) => k.typ === "punkt"));
    const best = punkt && punkt.d <= NAECHSTE_MM ? punkt : naechster(aus);
    if (!best || best.d > NAECHSTE_MM) {
      const p = f.naechsteZu.map((x) => String(Math.round(x * 1000) / 1000).replace(".", ",")).join("; ");
      throw new FernFehler("nicht_gefunden", `Kein Skizzenelement liegt höchstens ${NAECHSTE_MM} mm neben (${p})${best ? ` – das nächste ist ${String(Math.round(best.d * 1000) / 1000).replace(".", ",")} mm entfernt` : ""}`, { was: "tag", treffer: 0 });
    }
    aus = [best.k];
  }
  if (f.sortieren && f.sortieren !== "tag") {
    const wert = (k: ElementKandidat) => (f.sortieren === "z" ? k.mitte[2] : f.sortieren === "laenge" ? -(k.laenge ?? 0) : f.sortieren === "abstand" ? Math.hypot(...k.mitte) : 0);
    aus = [...aus].sort((a, b) => wert(a) - wert(b));
  }
  return aus;
}

// Skizzen, die eine Abfrage absucht: eine bestimmte oder alle sichtbaren (Szenenreihenfolge)
export function elementeAbfragen(o: SzObjekt | undefined, alle: Iterable<SzObjekt>, filter: TeilFilter = {}): ElementKandidat[] {
  if (o && !istSkizze(o)) throw new FernFehler("nicht_gefunden", `„${o.name}“ (${o.id}) ist keine Skizze – Skizzenelemente (art „element“) gibt es nur an Skizzen`, { was: "objekt", id: o.id });
  const skizzen = o ? [o] : [...alle].filter((x): x is SkizzenObjekt => istSkizze(x) && x.sichtbar);
  const je = new Map(skizzen.map((s) => [s.id, s]));
  const regeln = mitRegeln(filter);
  return filtern(filter, skizzen.flatMap((s) => {
    const geo = elementKandidaten(s, !o);
    return regeln ? [...geo, ...regelKandidaten(s, !o, geo)] : geo;
  }), je);
}

// Gibt es Punkt, Element, Bedingung oder Maß n in dieser Skizze? (wie ein Klick im Skizzenmodus; regeln: false nur
// Punkte und Elemente, z. B. für Klicks auf Geometrie)
export function elementPruefen(o: SzObjekt, tag: number, regeln = true): void {
  if (!istSkizze(o)) throw new FernFehler("nicht_gefunden", `„${o.name}“ (${o.id}) ist keine Skizze – art „element“ geht nur an Skizzen`, { was: "objekt", id: o.id });
  if (o.modell.punkte.some((p) => p.n === tag) || elementVon(o.modell, tag)) return;
  if (regeln && (o.modell.bedingungen.some((b) => b.n === tag) || o.modell.masse.some((m) => m.n === tag))) return;
  throw new FernFehler("nicht_gefunden", `Element ${tag} gibt es in „${o.name}“ (${o.id}) nicht – objekt.info bzw. teile.suchen {art: "element"} zeigen die Nummern`, { was: "tag", id: o.id, tag });
}

// Kurzschrift: Weltpunkt auf Element n – „mitte“ (Linien-/Bogenmitte, Kreismitte, der Punkt) oder „zentrum“ (Kreis-
// bzw. Bogenmitte); null: kein solches Ort-Wort
export function elementOrt(o: SkizzenObjekt, tag: number, ort: string): Vec3 | null {
  if (ort !== "mitte" && ort !== "zentrum") return null;
  elementPruefen(o, tag, false);
  const k = elementKandidaten(o, false).find((x) => x.tag === tag)!;
  if (ort === "zentrum") {
    if (!k.zentrum) throw new FernFehler("antwort_passt_nicht", `Element ${tag} ist ${k.typ === "punkt" ? "ein Punkt" : "eine Linie"} – „zentrum“ gibt es nur an Kreisen und Bögen, sonst „mitte“`, { was: "tag", tag });
    return k.zentrum;
  }
  return k.mitte;
}

// ── objekt.info einer Skizze ─────────────────────────────────────────────────────────────────────────────

const STATUS_KURZ = { unterbestimmt: "unterbestimmt", vollbestimmt: "voll bestimmt", ueberbestimmt: "überbestimmt", fehler: "fehler", leer: "leer" } as const;

export type SkizzenInfo = {
  status: string; // „voll bestimmt“, „unterbestimmt“, „überbestimmt“, „leer“, „Löser fehlt“
  text: string; // wie die Statusleiste: „voll bestimmt · 0 Freiheitsgrade“
  freiheitsgrade: number;
  anzahl: { punkte: number; elemente: number; bedingungen: number; masse: number };
  frei?: number[]; // Elemente, die noch beweglich sind
  konflikte?: { n: number; art: string; refs: number[]; text: string }[]; // widersprüchliche Bedingungen/Maße
  ueberzaehlig?: number[];
  elemente: { n: number; typ: ElementTyp; a?: Vec3; b?: Vec3; mitte?: Vec3; radius?: number; laenge?: number; hilfs?: true; status?: "frei" | "fest" | "konflikt" }[];
  bedingungen?: { n: number; art: string; refs: number[]; auto?: true; vorschlag?: true }[];
  masse?: { n: number; art: string; refs: number[]; wert: number; getrieben?: true }[];
  mehr?: true; // Elemente gekürzt (max)
  modell?: SkizzenModell; // nur detail voll
};

// kurz: Zähler, Status, Elemente in Welt (höchstens max), Konflikte; voll: dazu Bedingungen, Maße und das Modell
export async function skizzenInfo(o: SkizzenObjekt, voll: boolean, max: number = VORGABEN.seiteMax): Promise<SkizzenInfo> {
  await loeserLaden();
  const m = o.modell;
  const s = skizzenStatus(m);
  const ks = elementKandidaten(o, false).filter((k) => k.typ !== "punkt");
  const regel = (n: number) => m.bedingungen.find((b) => b.n === n) ?? m.masse.find((x) => x.n === n);
  const konflikte = s.widerspruechlich.map((n) => {
    const r = regel(n);
    return { n, art: r?.art ?? "?", refs: [...(r?.refs ?? [])], text: `‚${r?.art ?? "?"}‘ (${n}) widerspricht` };
  });
  const frei = [...s.elemente].filter(([, z]) => z === "frei").map(([n]) => n);
  const aus: SkizzenInfo = {
    status: s.geladen ? (s.widerspruechlich.length ? STATUS_KURZ.ueberbestimmt : STATUS_KURZ[s.status]) : "Löser fehlt",
    text: statusText(s),
    freiheitsgrade: s.freiheitsgrade,
    anzahl: { punkte: m.punkte.length, elemente: m.elemente.length, bedingungen: m.bedingungen.length, masse: m.masse.length },
    ...(frei.length && { frei }),
    ...(konflikte.length && { konflikte }),
    ...(s.ueberzaehlig.length && { ueberzaehlig: [...s.ueberzaehlig] }),
    elemente: ks.slice(0, max).map((k) => {
      const z = s.elemente.get(k.tag);
      return {
        n: k.tag,
        typ: k.typ,
        ...(k.a ? { a: vecMm(k.a), b: vecMm(k.b!) } : { mitte: vecMm(k.mitte) }),
        ...(k.radius !== undefined && { radius: mm(k.radius) }),
        ...(k.typ !== "kreis" && k.laenge !== undefined && { laenge: mm(k.laenge) }),
        ...(k.hilfs && { hilfs: true as const }),
        ...(z && z !== "fest" && { status: z }),
      };
    }),
    ...(ks.length > max && { mehr: true as const }),
  };
  if (voll) {
    aus.bedingungen = m.bedingungen.map((b) => ({ n: b.n, art: b.art, refs: [...b.refs], ...(b.auto && { auto: true as const }), ...(b.vorschlag && { vorschlag: true as const }) }));
    aus.masse = m.masse.map((x) => ({ n: x.n, art: x.art, refs: [...x.refs], wert: x.art === "winkel" ? grad(x.wert) : mm(x.wert), ...(x.getrieben && { getrieben: true as const }) }));
    aus.modell = m;
  }
  return aus;
}
