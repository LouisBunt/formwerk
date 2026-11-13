// Fern-Methode messen (F12 D3, Feldnamen und Semantik nach SolidCraft „measure items“, docs/mcp.md – MIT/Apache, siehe
// NOTICE): ein Ziel allein (Fläche, Kante, Körper, Netzkörper), zwei Ziele (kürzester Abstand exakt aus dem Kern,
// Mitte–Mitte, Winkel, Kollision), die gemeinsame Masse zweier Körper (Kern-Boolean „schneiden“ ohne Szenen-Schritt)
// und die Wandstärke (Strahl entgegen der Normalen durchs feine Netz, an ebenen Gegenflächen exakt nachgerechnet).
// Lesend und frei: gerechnet wird mit Kopien (eingebacken bzw. geschnitten), die danach wieder frei werden – die Szene,
// der Verlauf und Louis' Auswahl bleiben, wie sie sind. DOM-frei (Test: scripts/fern-messen-test.ts).
//
// Welt-mm: Körper mit Platzierung werden für den Kern eingebacken (Kopie), Punkte und Strahlen im Netz lokal gerechnet
// und zurückgerechnet. Der Schwerpunkt kommt aus dem feinen Netz (Tetraeder; bei gekrümmten Flächen auf die
// Sehnentoleranz genau) – die Kern-Info liefert ihn (noch) nicht.

import { infoVon } from "../app/infos.ts";
import { k, stand } from "../app/zustand.ts";
import type { FlaechenInfo, Handle, Info, Matrix4, Netz } from "../kern2/protokoll.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { anwenden, einheit, invers, istEins, kreuz, laenge, mal, minus, plus, punkt } from "../werkzeuge/mathe.ts";
import { letzterMesswert } from "../werkzeuge/messen.ts";
import { sicherFreigeben } from "../werkzeuge/werkzeugbau.ts";
import { messenWorte } from "./ausgabe.ts";
import { grad, mm, mm2, mm3, richtungKurz, vecMm } from "./ergebnisse.ts";
import { abbildung, flaecheBild, kanteBild, netzHuelle, r6, v6 } from "./kurzform.ts";
import { weltHuelle } from "./methoden-objekt.ts";
import { kernNoetig, objektRef, teileAufloesen } from "./methoden-szene.ts";
import type { FlaechenBild, KantenBild, MessAuftrag, MessenBild, MessTeilBild, MessZiel, Params, Vec3 } from "./protokoll.ts";
import { dreieckFlaeche, dreieckNormale, feinesNetz, naechstesDreieck, netzPruefungVon, schwerpunkt, strahlAustritt } from "./topologie.ts";
import { abstandMitInnen, type KoerperKenntnis } from "../werkzeuge/innenabstand.ts";
import { clientAnzeige, FernFehler, type FernKontext, methodeAnmelden } from "./verteiler.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;
type MitHandle = SzObjekt & { handle: Handle };

const PARALLEL_GRAD = 0.01; // so nah an 0° (bzw. 180°) gilt als parallel
const AUF_FLAECHE_MM = 0.5; // so weit darf ein Punkt {objekt, punkt} neben dem Körper liegen
const KOLLISION_MM = 1e-6;

// Ein aufgelöstes Ziel
type Ziel =
  | { was: "koerper"; o: Koerper }
  | { was: "netz"; o: NetzObjekt }
  | { was: "form"; o: MitHandle } // Kurve, Fläche (Sheet) als Ganzes
  | { was: "flaeche"; o: MitHandle; tag: number; f: FlaechenBild; roh: FlaechenInfo }
  | { was: "kante"; o: MitHandle; tag: number; e: KantenBild }
  | { was: "punkt"; p: Vec3; o?: SzObjekt };

const hatHandle = (o: SzObjekt): o is MitHandle => "handle" in o;

async function zielAufloesen(z: MessZiel, kx: FernKontext, wo: "a" | "b"): Promise<Ziel> {
  if ("punkt" in z && !("objekt" in z)) return { was: "punkt", p: [...z.punkt] as Vec3 };
  if ("punkt" in z) return { was: "punkt", p: [...z.punkt] as Vec3, o: objektRef(z.objekt) };
  if (!("art" in z) && !("rolle" in z)) {
    const o = objektRef(z.objekt);
    if (o.art === "koerper") return { was: "koerper", o };
    if (o.art === "netz") return { was: "netz", o };
    if (hatHandle(o)) return { was: "form", o };
    throw new FernFehler("verboten", `„${o.name}“ ist ${o.art === "ebene" ? "eine Konstruktionsebene" : o.art === "mass" ? "ein Maß" : "eine Instanz"} – messen nimmt Körper, Flächen, Kanten und Punkte`, { stattdessen: "objekt_info zeigt Lage und Wert" });
  }
  const teile = await teileAufloesen([z], kx);
  if (teile.length !== 1) throw new FernFehler("nicht_gefunden", `${wo} trifft ${teile.length} Teile – messen braucht genau eins (anzahl: 1, naechsteZu oder ein Tag)`, { was: "tag", treffer: teile.length, erwartet: 1 });
  const t = teile[0]!;
  if (t.art === "element") throw new FernFehler("verboten", `${wo}: messen nimmt Körper, Flächen, Kanten und Punkte – Skizzenelemente nicht`, { stattdessen: "objekt_info der Skizze nennt Länge, Radius und Lage je Element" });
  const o = objektRef(t.objekt) as MitHandle;
  const info = await infoVon(o.handle);
  const welt = abbildung(o.platzierung);
  if (t.art === "flaeche") {
    const roh = info.flaechen.find((f) => f.tag === t.tag)!;
    return { was: "flaeche", o, tag: t.tag, f: flaecheBild(roh, welt), roh };
  }
  return { was: "kante", o, tag: t.tag, e: kanteBild(info.kanten.find((e) => e.tag === t.tag)!, welt) };
}

// ── Kopien in Weltlage (für den Kern) ────────────────────────────────────────────────────────────────────

class Kopien {
  private frei: Handle[] = [];
  // Handle in Weltlage und die Abbildung der Tags (eingebacken: Historie; sonst gleich)
  async welt(o: MitHandle): Promise<{ handle: Handle; tag: (t: number) => number }> {
    if (istEins(o.platzierung as Matrix4)) return { handle: o.handle, tag: (t) => t };
    const r = await k().anfrage("einbacken", { handle: o.handle, matrix: o.platzierung as Matrix4 });
    this.frei.push(r.handle);
    const abbildung = new Map(r.historie.abbildung.map(([alt, neu]) => [alt, neu[0] ?? alt]));
    return { handle: r.handle, tag: (t) => abbildung.get(t) ?? t };
  }
  merken(h: Handle) {
    this.frei.push(h);
  }
  async freigeben() {
    if (this.frei.length) await sicherFreigeben(k(), this.frei).catch(() => {});
    this.frei = [];
  }
}

async function kernZiel(z: Ziel, kopien: Kopien): Promise<{ handle: Handle; tag?: number } | { punkt: Vec3 }> {
  if (z.was === "punkt") return { punkt: z.p };
  if (z.was === "netz") throw new FernFehler("verboten", `„${z.o.name}“ ist ein Netzkörper – Abstände misst der Kern nur an Körpern`, { stattdessen: "formwerk_kollisionen {a, b, mindestabstand} (Abstand am Netz) oder das Netz mit netz.umwandeln in einen Körper umwandeln, dann messen" });
  const w = await kopien.welt(z.o);
  return z.was === "flaeche" || z.was === "kante" ? { handle: w.handle, tag: w.tag(z.tag) } : { handle: w.handle };
}

// ── Ein Ziel allein ──────────────────────────────────────────────────────────────────────────────────────

async function schwerpunktVon(o: SzObjekt): Promise<Vec3 | undefined> {
  const netz = o.art === "netz" ? o.netz : hatHandle(o) ? await feinesNetz(o.handle) : null;
  const s = netz && schwerpunkt(netz.positionen, netz.indizes);
  return s ? v6(anwenden(o.platzierung as Matrix4, s.punkt)) : undefined;
}

async function teilBild(z: Ziel): Promise<MessTeilBild> {
  switch (z.was) {
    case "punkt":
      return { was: "punkt", punkt: v6(z.p), ...(z.o && { objekt: z.o.id }) };
    case "flaeche": {
      const f = z.f;
      const b: MessTeilBild = { was: "flaeche", objekt: z.o.id, tag: z.tag, typ: f.typ, flaeche: f.flaeche, mitte: f.mitte };
      if (f.ebene) b.normale = f.ebene.normale;
      if (f.achse) Object.assign(b, { radius: f.achse.radius, durchmesser: r6(2 * f.achse.radius), achse: { punkt: f.achse.punkt, richtung: f.achse.richtung } });
      if (f.kugel) Object.assign(b, { radius: f.kugel.radius, durchmesser: r6(2 * f.kugel.radius), mitte: f.kugel.mitte });
      return b;
    }
    case "kante": {
      const e = z.e;
      const b: MessTeilBild = { was: "kante", objekt: z.o.id, tag: z.tag, typ: e.typ, laenge: e.laenge, mitte: e.mitte };
      if (e.kreis) Object.assign(b, { radius: e.kreis.radius, durchmesser: r6(2 * e.kreis.radius), achse: { punkt: e.kreis.mitte, richtung: e.kreis.normale } });
      return b;
    }
    case "koerper":
    case "form": {
      const info = await infoVon(z.o.handle);
      const a = abbildung(z.o.platzierung);
      const h = await weltHuelle(z.o);
      if (z.was === "form" && z.o.art === "kurve") return { was: "kante", objekt: z.o.id, laenge: r6(info.kanten.reduce((x, e) => x + e.laenge, 0) * a.s), ...(h && { min: h.min, max: h.max }) };
      if (z.was === "form") return { was: "flaeche", objekt: z.o.id, flaeche: r6(info.flaeche * a.s * a.s), ...(h && { min: h.min, max: h.max }) };
      const sp = await schwerpunktVon(z.o);
      return { was: "koerper", objekt: z.o.id, volumen: r6(info.volumen * a.detBetrag), flaeche: r6(info.flaeche * a.s * a.s), ...(h && { min: v6(h.min), max: v6(h.max) }), ...(sp && { schwerpunkt: sp }) };
    }
    case "netz": {
      const p = await netzPruefungVon(z.o.netz);
      const a = abbildung(z.o.platzierung);
      const h = netzHuelle(z.o.netz, z.o.platzierung);
      const sp = p.geschlossen ? await schwerpunktVon(z.o) : undefined;
      return { was: "netz", objekt: z.o.id, flaeche: r6(p.flaeche * a.s * a.s), ...(p.geschlossen && { volumen: r6(Math.abs(p.volumen) * a.detBetrag) }), ...(h && { min: h.min, max: h.max }), ...(sp && { schwerpunkt: sp }) };
    }
  }
}

// Punkt {objekt, punkt} allein: die Fläche dort (nächstes Dreieck des feinen Netzes)
async function flaecheAmPunkt(z: Extract<Ziel, { was: "punkt" }>): Promise<Ziel> {
  const o = z.o!;
  if (!hatHandle(o)) return z;
  const netz = await feinesNetz(o.handle);
  const lokal = anwenden(invers(o.platzierung as Matrix4), z.p);
  const n = naechstesDreieck(netz.positionen, netz.indizes, lokal);
  const tag = n && dreieckFlaeche(netz, n.dreieck);
  if (!n || tag === null || n.abstand * abbildung(o.platzierung).s > AUF_FLAECHE_MM) return z;
  const info = await infoVon(o.handle);
  const roh = info.flaechen.find((f) => f.tag === tag);
  return roh ? { was: "flaeche", o, tag, f: flaecheBild(roh, abbildung(o.platzierung)), roh } : z;
}

// ── Mitte–Mitte und Winkel ───────────────────────────────────────────────────────────────────────────────

type Geo = { art: "punkt"; p: Vec3 } | { art: "achse"; p: Vec3; d: Vec3 } | { art: "ebene"; p: Vec3; n: Vec3 } | { art: "gerade"; p: Vec3; d: Vec3 };

// Was ein Ziel für Mitte–Mitte bzw. Winkel hergibt (rund: Achse, Kreis- oder Kugelmitte)
function geo(z: Ziel): { mitte?: Geo; rund: boolean; richtung?: Geo } {
  if (z.was === "punkt") return { mitte: { art: "punkt", p: z.p }, rund: false };
  if (z.was === "flaeche") {
    const f = z.f;
    if (f.achse && (f.typ === "zylinder" || f.typ === "kegel")) {
      const g: Geo = { art: "achse", p: f.achse.punkt, d: einheit(f.achse.richtung) };
      return { mitte: g, rund: true, richtung: { art: "gerade", p: f.achse.punkt, d: einheit(f.achse.richtung) } };
    }
    if (f.kugel) return { mitte: { art: "punkt", p: f.kugel.mitte }, rund: true };
    if (f.ebene) {
      const g: Geo = { art: "ebene", p: f.ebene.ursprung, n: einheit(f.ebene.normale) };
      return { mitte: g, rund: false, richtung: g };
    }
    return { rund: false };
  }
  if (z.was === "kante") {
    const e = z.e;
    if (e.kreis) return { mitte: { art: "punkt", p: e.kreis.mitte }, rund: true, richtung: { art: "gerade", p: e.kreis.mitte, d: einheit(e.kreis.normale) } };
    if (e.typ === "linie" && laenge(minus(e.b, e.a)) > 1e-9) return { rund: false, richtung: { art: "gerade", p: e.a, d: einheit(minus(e.b, e.a)) } };
  }
  return { rund: false };
}

const fussAufGerade = (q: Vec3, p: Vec3, d: Vec3): Vec3 => plus(p, mal(d, punkt(minus(q, p), d)));
const fussAufEbene = (q: Vec3, p: Vec3, n: Vec3): Vec3 => minus(q, mal(n, punkt(minus(q, p), n)));

// Mitte–Mitte: von Achse/Mitte zu Achse, Ebene oder Punkt (SolidCraft center_distance)
function mitteMitte(a: Geo, b: Geo): { abstand: number; von: Vec3; nach: Vec3 } | null {
  const ergebnis = (von: Vec3, nach: Vec3) => ({ abstand: laenge(minus(nach, von)), von, nach });
  if (a.art === "gerade" || b.art === "gerade") return null;
  if (a.art === "punkt" && b.art === "punkt") return ergebnis(a.p, b.p);
  if (a.art === "punkt" && b.art === "achse") return ergebnis(a.p, fussAufGerade(a.p, b.p, b.d));
  if (a.art === "achse" && b.art === "punkt") return ergebnis(fussAufGerade(b.p, a.p, a.d), b.p);
  if (a.art === "punkt" && b.art === "ebene") return ergebnis(a.p, fussAufEbene(a.p, b.p, b.n));
  if (a.art === "ebene" && b.art === "punkt") return ergebnis(fussAufEbene(b.p, a.p, a.n), b.p);
  if (a.art === "achse" && b.art === "achse") {
    const w = kreuz(a.d, b.d);
    if (laenge(w) < 1e-9) return ergebnis(a.p, fussAufGerade(a.p, b.p, b.d)); // parallel: Achse zu Achse
    // windschief: die nächsten Punkte beider Achsen
    const r = minus(a.p, b.p);
    const aa = punkt(a.d, a.d), bb = punkt(b.d, b.d), ab = punkt(a.d, b.d), ar = punkt(a.d, r), br = punkt(b.d, r);
    const nenner = aa * bb - ab * ab;
    const s = (ab * br - bb * ar) / nenner;
    const t = (aa * br - ab * ar) / nenner;
    return ergebnis(plus(a.p, mal(a.d, s)), plus(b.p, mal(b.d, t)));
  }
  const [achse, ebene, tausch] = a.art === "achse" ? [a, b as Extract<Geo, { art: "ebene" }>, false] : [b as Extract<Geo, { art: "achse" }>, a as Extract<Geo, { art: "ebene" }>, true];
  if (achse.art !== "achse" || ebene.art !== "ebene") return null;
  const dn = punkt(achse.d, ebene.n);
  let von: Vec3, nach: Vec3;
  if (Math.abs(dn) < 1e-9) {
    von = achse.p;
    nach = fussAufEbene(achse.p, ebene.p, ebene.n);
  } else {
    // die Achse durchstößt die Ebene: Abstand 0 am Durchstoßpunkt
    von = nach = plus(achse.p, mal(achse.d, punkt(minus(ebene.p, achse.p), ebene.n) / dn));
  }
  return tausch ? ergebnis(nach, von) : ergebnis(von, nach);
}

function winkelZwischen(a: Geo, b: Geo): number | null {
  const w = (x: Vec3, y: Vec3) => (Math.acos(Math.max(-1, Math.min(1, punkt(einheit(x), einheit(y))))) * 180) / Math.PI;
  if (a.art === "ebene" && b.art === "ebene") return w(a.n, b.n);
  if (a.art === "gerade" && b.art === "gerade") {
    const x = w(a.d, b.d);
    return Math.min(x, 180 - x);
  }
  const [g, e] = a.art === "gerade" ? [a, b] : [b, a];
  if (g.art !== "gerade" || e.art !== "ebene") return null;
  const x = w(g.d, e.n);
  return Math.abs(90 - Math.min(x, 180 - x));
}

// ── Wand ─────────────────────────────────────────────────────────────────────────────────────────────────

// Startpunkt und Außennormale (lokal) auf einer Fläche bzw. an einem Punkt eines Körpers oder Netzes
async function wandStart(z: Ziel): Promise<{ o: SzObjekt; netz: { positionen: ArrayLike<number>; indizes: ArrayLike<number> }; koerperNetz?: Netz; info?: Info; start: Vec3; normale: Vec3; tag?: number }> {
  if (z.was === "flaeche") {
    const netz = await feinesNetz(z.o.handle);
    const info = await infoVon(z.o.handle);
    const f = z.roh;
    const bereich = netz.flaechen.find((x) => x.tag === z.tag);
    if (!bereich) throw new FernFehler("nicht_gefunden", `Fläche ${z.tag} fehlt im Netz`, { was: "tag", tag: z.tag });
    // ein Punkt auf der Fläche: der Schwerpunkt des Dreiecks, das der Flächenmitte am nächsten liegt
    let best: { p: Vec3; d: number; dreieck: number } | null = null;
    for (let i = bereich.start; i + 2 < bereich.start + bereich.anzahl; i += 3) {
      const ecken = [0, 1, 2].map((j) => netz.indizes[i + j]!).map((v) => [netz.positionen[3 * v]!, netz.positionen[3 * v + 1]!, netz.positionen[3 * v + 2]!] as Vec3);
      const p = mal(plus(plus(ecken[0]!, ecken[1]!), ecken[2]!), 1 / 3);
      const d = laenge(minus(p, f.mitte));
      if (!best || d < best.d) best = { p, d, dreieck: i / 3 };
    }
    const n0 = dreieckNormale(netz.positionen, netz.indizes, best!.dreieck);
    return { o: z.o, netz, koerperNetz: netz, info, ...exakterStart(f, best!.p, n0), tag: z.tag };
  }
  if (z.was !== "punkt" || !z.o) throw new FernFehler("params", "wand braucht {objekt, punkt} oder eine Fläche", { probleme: [{ pfad: "a", text: "{objekt, punkt} oder eine Fläche" }] });
  const o = z.o;
  const lokal = anwenden(invers(o.platzierung as Matrix4), z.p);
  const s = abbildung(o.platzierung).s;
  if (o.art === "netz") {
    const n = naechstesDreieck(o.netz.positionen, o.netz.indizes, lokal);
    if (!n || n.abstand * s > AUF_FLAECHE_MM) throw ausserhalb(o, n ? n.abstand * s : Infinity);
    return { o, netz: o.netz, start: n.punkt, normale: dreieckNormale(o.netz.positionen, o.netz.indizes, n.dreieck) };
  }
  if (!hatHandle(o)) throw new FernFehler("verboten", `„${o.name}“ hat keine Wand`, {});
  const netz = await feinesNetz(o.handle);
  const info = await infoVon(o.handle);
  const n = naechstesDreieck(netz.positionen, netz.indizes, lokal);
  if (!n || n.abstand * s > AUF_FLAECHE_MM) throw ausserhalb(o, n ? n.abstand * s : Infinity);
  const tag = dreieckFlaeche(netz, n.dreieck) ?? undefined;
  const f = tag !== undefined ? info.flaechen.find((x) => x.tag === tag) : undefined;
  const n0 = dreieckNormale(netz.positionen, netz.indizes, n.dreieck);
  return { o, netz, koerperNetz: netz, info, ...(f ? exakterStart(f, n.punkt, n0) : { start: n.punkt, normale: n0 }), ...(tag !== undefined && { tag }) };
}

const ausserhalb = (o: SzObjekt, d: number) =>
  new FernFehler("params", `Der Punkt liegt ${Number.isFinite(d) ? `${String(Math.round(d * 1000) / 1000).replace(".", ",")} mm` : "weit"} neben „${o.name}“ – ein Punkt auf der Oberfläche (höchstens ${String(AUF_FLAECHE_MM).replace(".", ",")} mm daneben)`, { probleme: [{ pfad: "a.punkt", text: "auf die Oberfläche legen" }] });

// Auf der exakten Fläche: Ebene (Punkt in die Ebene, ihre Normale), Zylinder (radial auf den Radius); sonst das Netz
function exakterStart(f: FlaechenInfo, p: Vec3, netzNormale: Vec3): { start: Vec3; normale: Vec3 } {
  if (f.ebene) return { start: fussAufEbene(p, f.ebene.ursprung, einheit(f.ebene.normale)), normale: einheit(f.ebene.normale) };
  if (f.typ === "zylinder" && f.achse) {
    const d = einheit(f.achse.richtung);
    const fuss = fussAufGerade(p, f.achse.punkt, d);
    const r = minus(p, fuss);
    if (laenge(r) > 1e-9) {
      const radial = einheit(r);
      return { start: plus(fuss, mal(radial, f.achse.radius)), normale: punkt(radial, netzNormale) >= 0 ? radial : mal(radial, -1) };
    }
  }
  return { start: p, normale: netzNormale };
}

async function wandMessen(z: Ziel): Promise<NonNullable<MessenBild["wand"]>> {
  const w = await wandStart(z);
  const richtung = mal(w.normale, -1);
  const austritt = strahlAustritt(w.netz.positionen, w.netz.indizes, w.start, richtung);
  if (!austritt) throw new FernFehler("nicht_gefunden", `Von dort tritt kein Strahl aus „${w.o.name}“ aus – offener Körper oder ein Punkt am Rand`, { was: "tag" });
  let nach = plus(w.start, mal(richtung, austritt.t));
  let exakt = false;
  const gegen = w.koerperNetz ? (dreieckFlaeche(w.koerperNetz, austritt.dreieck) ?? undefined) : undefined;
  // an einer ebenen Gegenfläche exakt: Schnitt des Strahls mit ihrer Ebene
  const g = gegen !== undefined ? w.info?.flaechen.find((f) => f.tag === gegen) : undefined;
  if (g?.ebene) {
    const n = einheit(g.ebene.normale);
    const dn = punkt(richtung, n);
    if (Math.abs(dn) > 1e-9) {
      const t = punkt(minus(g.ebene.ursprung, w.start), n) / dn;
      if (t > 0) {
        nach = plus(w.start, mal(richtung, t));
        exakt = w.tag !== undefined && !!w.info?.flaechen.find((f) => f.tag === w.tag && (f.ebene || f.typ === "zylinder"));
      }
    }
  }
  const m = w.o.platzierung as Matrix4;
  const von = anwenden(m, w.start);
  const nachW = anwenden(m, nach);
  return { wand: r6(laenge(minus(nachW, von))), von: v6(von), nach: v6(nachW), ...(gegen !== undefined && { gegen }), ...(exakt && { exakt: true as const }) };
}

// ── messen ───────────────────────────────────────────────────────────────────────────────────────────────

export async function messenRechnen(p: MessAuftrag, kx: FernKontext): Promise<MessenBild> {
  await kernNoetig(kx);
  const standJetzt = stand.peek();
  let a = await zielAufloesen(p.a, kx, "a");
  const b = p.b ? await zielAufloesen(p.b, kx, "b") : undefined;
  const art = p.art ?? "auto";
  if (art === "wand") {
    const wand = await wandMessen(a);
    return { a: await teilBild(a), wand, stand: standJetzt };
  }
  if (!b) {
    if (a.was === "punkt" && a.o) a = await flaecheAmPunkt(a);
    return { a: await teilBild(a), stand: standJetzt };
  }
  const ergebnis: MessenBild = { a: await teilBild(a), b: await teilBild(b), stand: standJetzt };
  const kopien = new Kopien();
  try {
    // kürzester Abstand (Kern, exakt) – zwei Punkte rechnet man selbst
    if (a.was === "punkt" && b.was === "punkt") {
      ergebnis.abstand = { min: r6(laenge(minus(b.p, a.p))), von: v6(a.p), nach: v6(b.p), delta: v6(minus(b.p, a.p)) };
    } else {
      const za = await kernZiel(a, kopien);
      const zb = await kernZiel(b, kopien);
      // innen = 0 auch für Körper als Compound (nach Push/Pull, Boolean …) – siehe werkzeuge/innenabstand.ts. Volumen und
      // Welt-Hülle eines Körpers stehen schon im Teilbild: die Kopien in Weltlage brauchen dafür keine Kern-Info
      const kenntnis = (bild: MessTeilBild): KoerperKenntnis | undefined => (bild.was === "koerper" && bild.min && bild.max && bild.volumen !== undefined ? { art: "koerper", volumen: bild.volumen, min: bild.min, max: bild.max } : undefined);
      const m = await abstandMitInnen(k(), za, zb, { signal: kx.signal, koerper: { a: kenntnis(ergebnis.a), b: kenntnis(ergebnis.b!) } });
      ergebnis.abstand = { min: r6(m.abstand), von: v6(m.pa), nach: v6(m.pb), delta: v6(minus(m.pb, m.pa)) };
    }
    const ga = geo(a);
    const gb = geo(b);
    if ((ga.rund || gb.rund) && ga.mitte && gb.mitte) {
      const mm0 = mitteMitte(ga.mitte, gb.mitte);
      if (mm0) ergebnis.mitte = { abstand: r6(mm0.abstand), von: v6(mm0.von), nach: v6(mm0.nach) };
    }
    if (ga.richtung && gb.richtung) {
      const w = winkelZwischen(ga.richtung, gb.richtung);
      if (w !== null) {
        ergebnis.winkel = r6(w);
        if (w <= PARALLEL_GRAD || (ga.richtung.art === "ebene" && gb.richtung.art === "ebene" && w >= 180 - PARALLEL_GRAD)) ergebnis.parallel = true;
      }
    }
    if (art === "winkel" && ergebnis.winkel === undefined) throw new FernFehler("params", "Einen Winkel gibt es nur zwischen ebenen Flächen, geraden Kanten und Achsen", { probleme: [{ pfad: "art", text: "ebene Fläche, gerade Kante oder Zylinder messen" }] });
    if (a.was === "koerper" && b.was === "koerper") {
      ergebnis.kollision = ergebnis.abstand.min <= KOLLISION_MM;
      if (art === "ueberlappung") ergebnis.ueberlappung = ergebnis.kollision ? await ueberlappung(a.o, b.o, kopien, kx) : { volumen: 0 };
    }
    return ergebnis;
  } finally {
    await kopien.freigeben();
  }
}

// Gemeinsames Volumen zweier Körper: Kern-Boolean „schneiden“ an Kopien in Weltlage, ohne Szenen-Schritt
async function ueberlappung(a: Koerper, b: Koerper, kopien: Kopien, kx: FernKontext): Promise<NonNullable<MessenBild["ueberlappung"]>> {
  const wa = await kopien.welt(a);
  const wb = await kopien.welt(b);
  // Berühren sich die Körper nur, liefern beide Kerne ein leeres Ergebnis (Volumen 0); ein Kernfehler oder Abbruch ist
  // keine Messung und geht an den Client (Review D)
  const h = (await k().anfrage("boolean", { art: "schneiden", ziel: wa.handle, werkzeuge: [wb.handle] }, { signal: kx.signal })).koerper;
  kopien.merken(h);
  const i = await k().anfrage("info", { handle: h });
  if (!(i.volumen > 1e-9)) return { volumen: 0 };
  return { volumen: r6(i.volumen), min: v6(i.min), max: v6(i.max) };
}

// ── Kurzform (gerundet wie alle Kurzformen, F12 §2.5) ────────────────────────────────────────────────────

const RICHTUNGEN = new Set(["normale", "richtung", "delta_richtung"]);
const FLAECHEN = new Set(["flaeche"]);
const VOLUMEN = new Set(["volumen"]);
const WINKEL = new Set(["winkel"]);
export function messenKurz(x: unknown, schluessel = ""): unknown {
  if (typeof x === "number") return WINKEL.has(schluessel) ? grad(x) : FLAECHEN.has(schluessel) ? mm2(x) : VOLUMEN.has(schluessel) ? mm3(x) : mm(x);
  if (Array.isArray(x)) return x.length === 3 && x.every((v) => typeof v === "number") ? (RICHTUNGEN.has(schluessel) ? richtungKurz(x) : vecMm(x)) : x.map((v) => messenKurz(v, schluessel));
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(Object.entries(x).map(([k0, v]) => [k0, k0 === "tag" || k0 === "gegen" || k0 === "stand" ? v : messenKurz(v, k0)]));
}

// ── Anmelden ─────────────────────────────────────────────────────────────────────────────────────────────

let angemeldet = false;
export function methodenMessenAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  methodeAnmelden("messen", async (p: Params<"messen">, kx) => {
    const { detail, ...auftrag } = p;
    const r = await messenRechnen(auftrag, kx);
    const kurz = messenKurz(r) as MessenBild;
    // Panel „Messen“ (Schluss-Review 1.1): auch formwerk_messen zeigt seinen Wert dort, mit dem Namen des Clients wie
    // der Befehl Messen per Fern (werkzeuge/messen.ts). Die Prüfschritte eines Stapels messen über messenRechnen ohne das.
    letzterMesswert.value = { text: messenWorte(kurz as unknown as Record<string, unknown>), quelle: "fern", client: clientAnzeige(kx.client.name) };
    return detail === "kurz" ? kurz : r;
  });
}

// Für die Prüf-Schritte des Stapels (B4 pruefe, D3): Ist gegen Soll
export function messWert(r: MessenBild, was: "abstand" | "mitte" | "winkel" | "wand" | "durchmesser"): number | undefined {
  switch (was) {
    case "abstand":
      return r.abstand?.min;
    case "mitte":
      return r.mitte?.abstand;
    case "winkel":
      return r.winkel;
    case "wand":
      return r.wand?.wand;
    case "durchmesser":
      return r.a.durchmesser;
  }
}

