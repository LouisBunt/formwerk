// Körpermaße (am Körper sofort, Smart Dimension): ein Maß direkt am Körper anklicken und ändern. Getriebene
// Direktmaße – die Zahl wird immer live gemessen (app/ui/KoerperMasse.tsx), `wert` im Schema-Objekt `mass` ist der
// zuletzt gemessene Stand. Ändern = Direktbearbeitung über Push/Pull (Kern `flaechenVersetzen`), ein Schritt
// aus Geometrie plus Maß („Maß 10 → 15 mm“); der Körper wird flach (Erzeuger: die Info sagt es vorher).
//
// | Klick                              | Maß          | Ändern                                                     |
// |------------------------------------|--------------|------------------------------------------------------------|
// | zwei parallele ebene Flächen       | abstand      | Push/Pull der zweiten Fläche um Δ (bewegt: b / a / beide)  |
// | Zylinderfläche (Bohrung, Bolzen)   | durchmesser  | Push/Pull rund, Δr = (neu − alt)/2 (Radius: Δr = neu − alt) |
// | Kreiskante                         | durchmesser  | wie die Zylinderfläche gleicher Achse und gleichen Radius  |
// | gerade Kante                       | laenge       | nur Anzeige                                                |
// | zwei nicht parallele ebene Flächen | winkel       | nur Anzeige (Flächen kippen kommt nach 1.0)                |
// | zwei gerade Kanten                 | winkel/abst. | nur Anzeige (parallel: Abstand, sonst Winkel)              |
// | zwei Punkte (Fang Ecke/Zentrum)    | abstand      | nur Anzeige; Ziele mit `punkt` in Körperkoordinaten        |
//
// Befehl `messen.mass` (Umschalt+M): Flächen/Kanten vorwählen oder anklicken (eine oder zwei, Enter weiter). Das Feld
// zeigt den Istwert: Enter unverändert legt das Maß an (nur Anzeige, folgt dem Körper), ein neuer Wert ändert den
// Körper; während getippt wird, zeigt ein eigener Vorschau-Körper das Ergebnis (Esc verwirft ihn). Wahl „bewegt“ (zweite/erste/beide) bzw. „Durchmesser/Radius“ – Taste W (Tab springt schon zwischen Feldern). Mit {id} öffnet er ein vorhandenes Maß, mit
// {id, wert} (Etikett in der Ansicht) übernimmt er sofort. Per Fern: Teile wählen, dann „15“ bzw. „fertig“.

import type { InfoZeile, Kontext, Punkt, WahlGruppe } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { batch } from "@preact/signals";
import { vorschauErsetztListe, vorschauListe } from "../app/hilfen.ts";
import { Vorschau } from "../befehle/vorschau.ts";
import type { Handle, Info, KernV2, Matrix4, Tag, TagHistorie, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt, type Teilauswahl } from "../szene/szene.ts";
import { anwenden, einheit, invers, kreuz, laenge, mal, minus, plus, normaleAnwenden, punkt, richtungAnwenden } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { radial, rundLage } from "./pushpull.ts";
import { ankerPunkt, ankerVon } from "./punktanker.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

export const KOERPERMASS_ID = "messen.mass";
// Werkstatt, Werkbank und Klassisch behalten ihre Fachwörter, „Geführt“ sagt es in Alltagssprache. Die Werkstatt-Texte
// stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  kantenAbstand: tr("Abstand zweier Kanten – nur Anzeige (für Push/Pull zwei Flächen wählen)"),
  flach: (name: string) => tr`‚${name}‘ wird flach – stattdessen Parameter ändern (Umschalt+E)`,
  netz: tr("Netzkörper: erst in Körper umwandeln"),
} as const;
// Grund, warum der Abstand zweier Kanten sich nicht ändern lässt
export const kantenAbstandGrund = () => (inGefuehrt() ? tr("Abstand zweier Kanten – nur Anzeige (zum Ändern zwei Flächen wählen)") : WERKSTATT_TEXTE.kantenAbstand);
// Hinweis der Infozeile: ein Teil mit Maßen wird durch das Ändern eines Körpermaßes flach
export const koerperFlachHinweis = (name: string) => (inGefuehrt() ? tr`‚${name}‘ wird flach – ändere stattdessen die Einstellungen des Teils (Umschalt+E)` : WERKSTATT_TEXTE.flach(name));
export type KoerperMassArt = "abstand" | "durchmesser" | "radius" | "laenge" | "winkel";
export type Bewegt = "a" | "b" | "beide";
type MassObjekt = Extract<SzObjekt, { art: "mass" }>;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
export const mm = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });

// ── Reine Helfer (pushpull-test.ts) ────────────────────────────────────────────────────────────────────────

export interface KoerperMass {
  massArt: KoerperMassArt;
  wert: number; // Welt-mm bzw. Grad
  aenderbar: boolean;
  grund?: string; // warum nur Anzeige
  linie: [Vec3, Vec3]; // Maßlinie in Weltlage (Anzeige)
  ebenen?: { a: { tag: Tag; mitte: Vec3; normale: Vec3 }; b: { tag: Tag; mitte: Vec3; normale: Vec3 } };
  zylinder?: { tag: Tag; radius: number; bohrung: boolean }; // Welt-Radius
  verloren?: true; // 1.1: ein Punkt hat seinen Bezug verloren und steht an der letzten bekannten Stelle (punktanker.ts)
}

export interface MassZiel {
  tag: Tag;
}

// Maß aus ein oder zwei Teilen eines Körpers (Tags sind je Körper eindeutig: Fläche oder Kante steht in der Info).
// `rund` wählt bei runden Zielen Durchmesser (Vorgabe) oder Radius; `blick` legt die Durchmesserlinie quer zur Sicht.
export function koerperMass(info: Info, platzierung: readonly number[], ziele: readonly MassZiel[], o: { rund?: "durchmesser" | "radius"; blick?: Vec3 } = {}): KoerperMass {
  const m = platzierung as Parameters<typeof anwenden>[0];
  const skala = laenge([m[0], m[1], m[2]]) || 1;
  const flaeche = (t: Tag) => info.flaechen.find((f) => f.tag === t);
  const kante = (t: Tag) => info.kanten.find((x) => x.tag === t);
  const rundArt = o.rund ?? "durchmesser";
  const rund = (tag: Tag): KoerperMass => {
    const r = rundLage(info, tag, platzierung)!;
    const mitte = anwenden(m, flaeche(tag)!.mitte);
    const fuss = plus(r.punkt, mal(r.achse, punkt(minus(mitte, r.punkt), r.achse)));
    const quer = o.blick && laenge(kreuz(r.achse, o.blick)) > 1e-6 ? einheit(kreuz(r.achse, o.blick)) : radial(r, mitte);
    const wert = rundArt === "durchmesser" ? 2 * r.radius : r.radius;
    const linie: [Vec3, Vec3] = rundArt === "durchmesser" ? [plus(fuss, mal(quer, -r.radius)), plus(fuss, mal(quer, r.radius))] : [fuss, plus(fuss, mal(quer, r.radius))];
    return { massArt: rundArt, wert, aenderbar: true, linie, zylinder: { tag, radius: r.radius, bohrung: r.bohrung } };
  };
  if (ziele.length === 1) {
    const t = ziele[0].tag;
    const f = flaeche(t);
    if (f?.typ === "zylinder" && f.achse) return rund(t);
    if (f) throw fehler(tr("Für eine einzelne Fläche gibt es nur bei Bohrungen und Bolzen ein Maß – zweite Fläche dazunehmen"));
    const k = kante(t);
    if (!k) throw fehler(tr("Die Fläche bzw. Kante gibt es nicht mehr"));
    if (k.typ === "kreis" && k.kreis) {
      // passende Zylinderfläche: gleiche Achse, gleicher Radius – dann wie diese
      const z = info.flaechen.find((x) => {
        if (x.typ !== "zylinder" || !x.achse) return false;
        const a = einheit(x.achse.richtung);
        const d = minus(k.kreis!.mitte, x.achse.punkt);
        return laenge(kreuz(a, einheit(k.kreis!.normale))) <= 1e-6 && laenge(minus(d, mal(a, punkt(d, a)))) <= 1e-6 && Math.abs(x.achse.radius - k.kreis!.radius) <= 1e-6;
      });
      if (z) return rund(z.tag);
      const c = anwenden(m, k.kreis.mitte), n = einheit(richtungAnwenden(m, k.kreis.normale)), r = k.kreis.radius * skala;
      const quer = einheit(kreuz(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      const wert = rundArt === "durchmesser" ? 2 * r : r;
      return { massArt: rundArt, wert, aenderbar: false, grund: tr("Kreiskante ohne passende Zylinderfläche – nur Anzeige"), linie: [plus(c, mal(quer, rundArt === "durchmesser" ? -r : 0)), plus(c, mal(quer, r))] };
    }
    if (k.typ === "linie") {
      const a = anwenden(m, k.a), b = anwenden(m, k.b);
      return { massArt: "laenge", wert: laenge(minus(b, a)), aenderbar: false, grund: tr("Kantenlänge – nur Anzeige (Wände mit zwei Flächen ändern)"), linie: [a, b] };
    }
    throw fehler(tr("Für diese Kante gibt es kein Maß – gerade Kante oder Kreiskante wählen"));
  }
  if (ziele.length !== 2) throw fehler(tr("Ein oder zwei Teile wählen"));
  const ka = kante(ziele[0].tag), kb = kante(ziele[1].tag);
  if (ka && kb) {
    if (ka.typ !== "linie" || kb.typ !== "linie") throw fehler(tr("Zwei gerade Kanten wählen (Winkel oder Abstand)"));
    return kantenMass([anwenden(m, ka.a), anwenden(m, ka.b)], [anwenden(m, kb.a), anwenden(m, kb.b)]);
  }
  const fa = flaeche(ziele[0].tag), fb = flaeche(ziele[1].tag);
  if (fa?.typ !== "eben" || fb?.typ !== "eben" || !fa.ebene || !fb.ebene) throw fehler(tr("Zwei ebene Flächen oder zwei gerade Kanten wählen (Abstand oder Winkel)"));
  const a = { tag: fa.tag, mitte: anwenden(m, fa.mitte), normale: einheit(normaleAnwenden(m, fa.ebene.normale)) };
  const b = { tag: fb.tag, mitte: anwenden(m, fb.mitte), normale: einheit(normaleAnwenden(m, fb.ebene.normale)) };
  const c = punkt(a.normale, b.normale);
  if (Math.abs(c) >= 1 - 1e-9) {
    const d = punkt(minus(b.mitte, a.mitte), a.normale);
    if (Math.abs(d) < 1e-9) throw fehler(tr("Die Flächen liegen in einer Ebene – Abstand 0"));
    return { massArt: "abstand", wert: Math.abs(d), aenderbar: true, linie: [a.mitte, plus(a.mitte, mal(a.normale, d))], ebenen: { a, b } };
  }
  const winkel = 180 - (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
  return { massArt: "winkel", wert: winkel, aenderbar: false, grund: tr("Winkel – nur Anzeige (Flächen kippen kommt nach 1.0)"), linie: [a.mitte, b.mitte] };
}

// Zwei gerade Kanten (Welt): parallel → Abstand der Geraden, sonst der Winkel zwischen ihnen – vom gemeinsamen (bzw.
// nächsten) Endpunkt aus gemessen, ohne gemeinsamen Punkt der spitze. Beides nur Anzeige.
export function kantenMass(a: [Vec3, Vec3], b: [Vec3, Vec3]): KoerperMass {
  const da = minus(a[1], a[0]), db = minus(b[1], b[0]);
  if (laenge(da) < 1e-12 || laenge(db) < 1e-12) throw fehler(tr("Kante ohne Länge"));
  const ua = einheit(da), ub = einheit(db);
  if (laenge(kreuz(ua, ub)) <= 1e-6) { // parallel (Rundung der Kern-Info)
    const d = minus(b[0], a[0]);
    const quer = minus(d, mal(ua, punkt(d, ua)));
    if (laenge(quer) < 1e-9) throw fehler(tr("Die Kanten liegen auf einer Geraden – Abstand 0"));
    const fuss = plus(a[0], mal(ua, punkt(minus(mal(plus(b[0], b[1]), 0.5), a[0]), ua)));
    return { massArt: "abstand", wert: laenge(quer), aenderbar: false, grund: kantenAbstandGrund(), linie: [fuss, plus(fuss, quer)] };
  }
  // Ecke: das Endpunktpaar mit dem kleinsten Abstand; die Schenkel zeigen von ihm weg
  let best = { i: 0, j: 0, d: Infinity };
  for (const i of [0, 1]) for (const j of [0, 1]) {
    const d = laenge(minus(a[i], b[j]));
    if (d < best.d) best = { i, j, d };
  }
  const gemeinsam = best.d <= 1e-6;
  const ra = einheit(minus(a[1 - best.i], a[best.i])), rb = einheit(minus(b[1 - best.j], b[best.j]));
  let w = (Math.acos(Math.max(-1, Math.min(1, punkt(ra, rb)))) * 180) / Math.PI;
  if (!gemeinsam) w = Math.min(w, 180 - w);
  return { massArt: "winkel", wert: w, aenderbar: false, grund: tr("Winkel – nur Anzeige"), linie: [mal(plus(a[0], a[1]), 0.5), mal(plus(b[0], b[1]), 0.5)] };
}

// Zwei Punkte (Fang, Welt): Abstand, nur Anzeige
export function punktMass(a: Vec3, b: Vec3): KoerperMass {
  const w = laenge(minus(b, a));
  if (w < 1e-9) throw fehler(tr("Beide Punkte liegen aufeinander – Abstand 0"));
  return { massArt: "abstand", wert: w, aenderbar: false, grund: tr("Abstand zweier Punkte – nur Anzeige"), linie: [a, b] };
}

// Punkt und Teil (1.1, Welt): Abstand eines Punkts zu einer ebenen Fläche (lotrecht zur Ebene), zu einer Zylinderfläche
// (zur Wand, Lot auf die Achse), zu einer geraden Kante (zur Geraden) bzw. zur Mitte einer Kreiskante. Nur Anzeige.
export function punktTeilMass(info: Info, platzierung: readonly number[], p: Vec3, tag: Tag): KoerperMass {
  const m = platzierung as Parameters<typeof anwenden>[0];
  const grund = tr("Abstand Punkt–Fläche – nur Anzeige (zum Ändern zwei Flächen wählen)");
  const mass = (fuss: Vec3): KoerperMass => {
    const w = laenge(minus(fuss, p));
    if (w < 1e-9) throw fehler(tr("Der Punkt liegt auf dem Teil – Abstand 0"));
    return { massArt: "abstand", wert: w, aenderbar: false, grund, linie: [p, fuss] };
  };
  const f = info.flaechen.find((x) => x.tag === tag);
  if (f?.typ === "eben" && f.ebene) {
    // Normale mit der inversen Transponierten (ungleichmäßig skalierte Platzierung)
    const n = einheit(normaleAnwenden(m, f.ebene.normale)), o = anwenden(m, f.mitte);
    return mass(minus(p, mal(n, punkt(minus(p, o), n))));
  }
  if (f?.typ === "zylinder" && f.achse) {
    const r = rundLage(info, tag, platzierung)!;
    const fuss = plus(r.punkt, mal(r.achse, punkt(minus(p, r.punkt), r.achse)));
    const quer = minus(p, fuss);
    if (laenge(quer) < 1e-9) throw fehler(tr("Der Punkt liegt auf der Achse – zur Wand überall gleich weit (Radius)"));
    return mass(plus(fuss, mal(einheit(quer), r.radius)));
  }
  if (f) throw fehler(tr("Punkt und Fläche: eine ebene Fläche oder eine Zylinderfläche wählen"));
  const k = info.kanten.find((x) => x.tag === tag);
  if (k?.typ === "linie") {
    const a = anwenden(m, k.a), d = einheit(minus(anwenden(m, k.b), a));
    return mass(plus(a, mal(d, punkt(minus(p, a), d))));
  }
  if (k?.typ === "kreis" && k.kreis) return mass(anwenden(m, k.kreis.mitte));
  throw fehler(k ? tr("Punkt und Kante: eine gerade Kante oder eine Kreiskante wählen") : tr("Die Fläche bzw. Kante gibt es nicht mehr"));
}

// Ein gespeichertes Maß-Objekt jetzt messen (Anzeige, Fern): Punkte in Weltlage ihrer Objekte – mit Anker an der Stelle,
// an der die Kanten jetzt liegen (punktanker.ts) –, sonst die Tags am Körper; Punkt + Teil gemischt (1.1). `infoVon`
// liefert die Kern-Info eines Körpers (oder null, solange sie fehlt). null: nicht (mehr) messbar.
export function massMessen(objekte: ReadonlyMap<string, SzObjekt>, m: MassObjekt, infoVon: (o: Extract<SzObjekt, { art: "koerper" }>) => Info | null, o: { blick?: Vec3 } = {}): KoerperMass | "warten" | null {
  const koerper = (id: string) => {
    const x = objekte.get(id);
    return x?.art === "koerper" && x.sichtbar ? x : null;
  };
  try {
    let verloren = false;
    let warten = false;
    // ein Punkt-Ziel in Welt; null = Körper fehlt
    const punktWelt = (t: MassObjekt["ziele"][number]): Vec3 | null => {
      const x = koerper(t.objekt);
      if (!x) return null;
      let lokal = t.punkt!;
      if (t.verloren) verloren = true;
      else if (t.anker) {
        const i = infoVon(x);
        if (!i) warten = true;
        else {
          const jetzt = ankerPunkt(i, t.anker, t.punkt!);
          if (jetzt) lokal = jetzt;
          else verloren = true;
        }
      }
      return anwenden(x.platzierung as Parameters<typeof anwenden>[0], lokal);
    };
    const mitVerloren = (k: KoerperMass): KoerperMass => (verloren ? { ...k, verloren: true, grund: tr("Bezugspunkt verloren – das Maß steht an der letzten Stelle") } : k);
    if (m.ziele.every((t) => t.punkt && t.tag === undefined)) {
      if (m.ziele.length !== 2) return null;
      const w = m.ziele.map(punktWelt);
      if (warten) return "warten";
      return w[0] && w[1] ? mitVerloren(punktMass(w[0], w[1])) : null;
    }
    const pz = m.ziele.find((t) => t.punkt && t.tag === undefined), tz = m.ziele.find((t) => t.tag !== undefined);
    if (pz && tz) {
      const p = punktWelt(pz), x = koerper(tz.objekt);
      if (!p || !x) return null;
      const i = infoVon(x);
      if (!i || warten) return "warten";
      return mitVerloren(punktTeilMass(i, x.platzierung, p, tz.tag!));
    }
    const x = koerper(m.ziele[0].objekt);
    if (!x) return null;
    const i = infoVon(x);
    if (!i) return "warten";
    return koerperMass(i, x.platzierung, m.ziele.flatMap((t) => (t.tag !== undefined ? [{ tag: t.tag }] : [])), { rund: m.massArt === "radius" ? "radius" : "durchmesser", blick: o.blick });
  } catch {
    return null; // Teile passen nicht mehr (z. B. nicht mehr parallel) – das Maß bleibt im Szenenbaum
  }
}

// Neues Maß → Push/Pull-Schritte in Welt-mm (+ = Material dazu), der Reihe nach auf denselben Körper
export function massSchritte(m: KoerperMass, neu: number, bewegt: Bewegt = "b"): { tag: Tag; abstand: number }[] {
  if (!m.aenderbar) throw fehler(m.grund ?? tr("Dieses Maß ist nur Anzeige"));
  if (!Number.isFinite(neu) || !(neu > 0)) throw fehler(tr("Das Maß muss größer als 0 sein"));
  const delta = neu - m.wert;
  if (Math.abs(delta) < 1e-9) return [];
  if (m.zylinder) {
    const dr = m.massArt === "durchmesser" ? delta / 2 : delta;
    return [{ tag: m.zylinder.tag, abstand: m.zylinder.bohrung ? -dr : dr }];
  }
  const { a, b } = m.ebenen!;
  // Eine Fläche entlang ihrer Außennormale um s: der Abstand wächst um s, wenn die Normale von der anderen weg zeigt
  const s = (f: typeof a, g: typeof a) => (punkt(minus(f.mitte, g.mitte), f.normale) > 0 ? 1 : -1);
  if (bewegt === "beide") return [{ tag: b.tag, abstand: (s(b, a) * delta) / 2 }, { tag: a.tag, abstand: (s(a, b) * delta) / 2 }];
  return bewegt === "a" ? [{ tag: a.tag, abstand: s(a, b) * delta }] : [{ tag: b.tag, abstand: s(b, a) * delta }];
}

export const massName = (art: KoerperMassArt) => ({ abstand: tr("Abstand"), durchmesser: tr("Durchmesser"), radius: tr("Radius"), laenge: tr("Länge"), winkel: tr("Winkel") })[art];
export const massText = (art: KoerperMassArt, wert: number) => (art === "winkel" ? `${mm(wert)}°` : `${art === "durchmesser" ? "Ø " : art === "radius" ? "R " : ""}${mm(wert)} mm`);
export const massSchrittName = (art: KoerperMassArt, alt: number, neu?: number) => {
  const e = art === "winkel" ? "°" : " mm";
  return neu === undefined ? tr`Maß ${mm(alt)}${e}` : tr`Maß ${mm(alt)} → ${mm(neu)}${e}`;
};

// ── Befehl ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface MassParameter {
  id?: string; // vorhandenes Maß-Objekt
  wert?: number; // sofort übernehmen (Etikett in der Ansicht)
  teile?: Teilauswahl[]; // fehlt: die gewählten Flächen/Kanten
}

// Ein gefangener Punkt an einem Körper (Welt) – für „zwei Punkte → Abstand“
export interface MassPunkt {
  objekt: string;
  p: Vec3;
}
const PUNKT_FANG = new Set(["Ecke", "Zentrum", "Schnitt"]); // Fang auf einen Punkt; „Mitte“ einer Kante meint die Kante · sprache: fest

// Neues Maß-Objekt in die Szene (Tags bzw. Punkte in Körperkoordinaten, damit sie dem Körper folgen)
export function massObjektNeu(s: Szene, mass: KoerperMass, ziele: MassObjekt["ziele"], bewegt?: Bewegt): Szene {
  const zaehl = [...s.objekte.values()].filter((x) => x.art === "mass").length + 1;
  const position: Vec3 = mal(plus(mass.linie[0], mass.linie[1]), 0.5);
  return mitObjekt(s, { id: neueId("m"), name: tr`Maß ${zaehl}`, art: "mass", massArt: mass.massArt, ziele, wert: mass.wert, position, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, ...(mass.massArt === "abstand" && bewegt && { bewegt }) } as MassObjekt);
}

// Punkte → Maß-Ziele in Körperkoordinaten; null, wenn ein Punkt an keinem Körper hängt. Mit `infos` (je Objekt-Id)
// bekommt jeder Punkt seinen Anker (Ecke, Zentrum, Kantenmitte – punktanker.ts) und folgt damit der Form.
export function punktZiele(s: Szene, punkte: readonly MassPunkt[], infos?: ReadonlyMap<string, Info>): MassObjekt["ziele"] | null {
  const aus: MassObjekt["ziele"] = [];
  for (const q of punkte) {
    const o = s.objekte.get(q.objekt);
    if (o?.art !== "koerper") return null;
    const lokal = anwenden(invers(o.platzierung), q.p);
    const i = infos?.get(o.id);
    const anker = i ? ankerVon(i, lokal) : null;
    aus.push({ objekt: o.id, punkt: lokal, ...(anker && { anker }) });
  }
  return aus;
}
// Wie punktZiele, die Infos holt der Kern
export async function punktZieleHolen(k: Pick<Kontext, "kern" | "signal">, s: Szene, punkte: readonly MassPunkt[]): Promise<MassObjekt["ziele"] | null> {
  const infos = new Map<string, Info>();
  for (const q of punkte) {
    const o = s.objekte.get(q.objekt);
    if (o?.art === "koerper" && !infos.has(o.id)) infos.set(o.id, await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal }));
  }
  return punktZiele(s, punkte, infos);
}

// Zentrum-Fang, während der Treffer (Punkt.tag = Fläche unter dem Zeiger) eine Zylinderfläche desselben Körpers ist
async function zentrumAufWand(k: Kontext, q: Punkt): Promise<boolean> {
  if (q.fang !== "Zentrum" || q.tag === undefined || !q.objekt || q.quelle?.art === "kante") return false;
  const o = k.zustand().szene.objekte.get(q.objekt);
  if (o?.art !== "koerper") return false;
  const info: Info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
  return info.flaechen.some((f) => f.tag === q.tag && f.typ === "zylinder");
}

async function teileAnklicken(k: Kontext): Promise<{ teile: Teilauswahl[] } | { punkte: MassPunkt[] }> {
  const teile: Teilauswahl[] = [];
  const punkte: MassPunkt[] = [];
  for (;;) {
    const r = await k.frage({
      hinweis: punkte.length ? tr("Zweiten Punkt anklicken (Ecke, Zentrum)") : teile.length ? tr("Zweite Fläche oder Kante anklicken (Abstand, Winkel) – Enter: Maß an diesem Teil") : tr("Fläche oder Kante anklicken (zwei parallele Flächen, Bohrung, Bolzen, Kante) – oder zwei Punkte (Ecke, Zentrum)"),
      punkt: true,
      felder: [],
      fertigErlaubt: teile.length > 0,
    });
    if (r.art === "fertig") return { teile };
    if (r.art !== "punkt") continue;
    const q = r.punkt;
    const objekt = q.quelle?.objekt ?? q.objekt;
    // Punktfang (Ecke, Zentrum) an einem Körper: zwei Punkte → Abstand (nur Anzeige). Ausnahme: das Zentrum, während
    // der Zeiger auf einer Zylinderwand steht (Bohrung, Bolzen) – gemeint ist die Wand (Ø), nicht ihr
    // Mittelpunkt in der Luft
    if (!teile.length && q.fang && PUNKT_FANG.has(q.fang) && !(punkte.length === 0 && (await zentrumAufWand(k, q)))) {
      const o = objekt ? k.zustand().szene.objekte.get(objekt) : undefined;
      if (o?.art !== "koerper") {
        k.ablehnen(tr("Der Punkt muss an einem Körper liegen"));
        continue;
      }
      punkte.push({ objekt: o.id, p: q.p });
      if (punkte.length === 2) return { punkte };
      continue;
    }
    if (punkte.length) {
      k.ablehnen(tr("Zweiten Punkt fangen (Ecke oder Zentrum) – Flächen und Punkte nicht mischen"));
      continue;
    }
    const kanteTag = q.quelle?.art === "kante" ? q.quelle.tag : undefined;
    const tag = kanteTag ?? q.tag;
    if (!objekt || tag === undefined) {
      k.ablehnen(tr("Daneben – eine Fläche oder Kante eines Körpers anklicken"));
      continue;
    }
    if (teile.length && teile[0].objekt !== objekt) {
      k.ablehnen(tr("Beide Teile müssen zum selben Körper gehören"));
      continue;
    }
    if (!teile.some((t) => t.tag === tag)) teile.push({ objekt, art: kanteTag !== undefined ? "kante" : "flaeche", tag });
    if (teile.length === 2) return { teile };
  }
}

// Zwei Punkte: Wert zeigen, Enter legt das Maß an (nur Anzeige)
async function punkteMessen(k: Kontext, punkte: MassPunkt[]) {
  const mass = punktMass(punkte[0].p, punkte[1].p);
  const r = await k.frage({ hinweis: tr`Abstand ${massText("abstand", mass.wert)} – Enter legt das Maß an (nur Anzeige)`, punkt: false, felder: [], fertigErlaubt: true, info: [{ name: tr("Nur Anzeige"), wert: mass.grund ?? "" }] });
  if (r.art !== "fertig" && r.art !== "werte") return;
  const ziele = await punktZieleHolen(k, k.zustand().szene, punkte);
  if (!ziele) throw fehler(tr("Der Punkt muss an einem Körper liegen"));
  uebernehmenMitHinweisen(k, massSchrittName("abstand", mass.wert), { szene: massObjektNeu(k.zustand().szene, mass, ziele), auswahl: k.zustand().auswahl }, []);
}

export async function koerperMessen(k: Kontext) {
  const p = (k.parameter ?? {}) as MassParameter;
  const z = k.zustand();
  let vorhanden: MassObjekt | null = null;
  let teile: Teilauswahl[];
  if (p.id) {
    const x = z.szene.objekte.get(p.id);
    if (x?.art !== "mass") throw fehler(tr("Das Maß gibt es nicht mehr"));
    if (x.ziele.some((t) => t.tag === undefined)) throw fehler(x.ziele.some((t) => t.tag !== undefined) ? tr("Abstand Punkt–Fläche – nur Anzeige") : tr("Abstand zweier Punkte – nur Anzeige"));
    vorhanden = x;
    teile = x.ziele.flatMap((t) => (t.tag !== undefined ? [{ objekt: t.objekt, art: "flaeche" as const, tag: t.tag }] : []));
  } else {
    const gewaehlt = (p.teile ?? z.auswahl.teile).filter((t) => (t.art === "flaeche" || t.art === "kante") && z.szene.objekte.has(t.objekt));
    if (gewaehlt.length) teile = gewaehlt;
    else {
      const a = await teileAnklicken(k);
      if ("punkte" in a) return punkteMessen(k, a.punkte);
      teile = a.teile;
    }
  }
  if (!teile.length || teile.length > 2) throw fehler(tr("Ein oder zwei Teile eines Körpers wählen (Flächen oder Kanten)"));
  const id = teile[0].objekt;
  if (teile.some((t) => t.objekt !== id)) throw fehler(tr("Beide Teile müssen zum selben Körper gehören"));
  const o = z.szene.objekte.get(id);
  if (o?.art === "netz") throw fehler(inGefuehrt() ? tr("STL-Teil: erst in einen Körper umwandeln") : WERKSTATT_TEXTE.netz);
  if (o?.art !== "koerper") throw fehler(tr("Maße gibt es nur an Körpern"));
  const info: Info = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
  let rund: "durchmesser" | "radius" = vorhanden?.massArt === "radius" ? "radius" : "durchmesser";
  let bewegt: Bewegt = vorhanden?.bewegt ?? "b";
  const ziele = teile.map((t) => ({ tag: t.tag }));
  let mass = koerperMass(info, o.platzierung, ziele, { rund });
  const erzeugerHinweis: InfoZeile[] = o.erzeuger ? [{ name: tr("Hinweis"), wert: koerperFlachHinweis(o.name) }] : [];

  // Geometrie für einen neuen Wert: die Push/Pull-Schritte nacheinander auf denselben Körper (Vorschau und Enter)
  type Geometrie = { handle: Handle; historien: TagHistorie[] };
  const skala = laenge([o.platzierung[0], o.platzierung[1], o.platzierung[2]]) || 1;
  const rechnen = async (schritte: { tag: Tag; abstand: number }[]): Promise<Geometrie> => {
    let h: Handle = o.handle;
    const historien: TagHistorie[] = [];
    const zwischen: Handle[] = [];
    try {
      for (const x of schritte) {
        const r = await k.kern.anfrage("flaechenVersetzen", { koerper: h, flaechen: [x.tag], abstand: x.abstand / skala }, { signal: k.signal });
        k.belegen(r.koerper);
        if (h !== o.handle) zwischen.push(h);
        h = r.koerper;
        historien.push(r.historie);
      }
    } catch (e) {
      if (h !== o.handle) k.freigeben(h);
      throw e;
    } finally {
      for (const x of zwischen) k.freigeben(x);
    }
    return { handle: h, historien };
  };
  // eigener Vorschau-Körper, solange getippt wird (Esc verwirft ihn, Enter übernimmt ihn ohne Neurechnen).
  // Schlüssel = Wert, bewegt und Ø/R – dieselbe Zahl bedeutet mit anderer Wahl eine andere Geometrie.
  const schluessel = (neu: number) => `${neu}|${bewegt}|${rund}`;
  const schritteVon = (key: string) => massSchritte(mass, Number(key.split("|")[0]), bewegt);
  const v = new Vorschau<string, Geometrie>((key) => rechnen(schritteVon(key)), (g) => k.freigeben(g.handle));
  v.onAenderung = (st) =>
    batch(() => {
      vorschauListe.value = st.ergebnis ? [{ handle: st.ergebnis.handle, matrix: o.platzierung as Matrix4 }] : [];
      vorschauErsetztListe.value = st.ergebnis ? [id] : [];
    });
  const vorschauWeg = () => {
    v.verwerfen();
    batch(() => {
      vorschauListe.value = [];
      vorschauErsetztListe.value = [];
    });
  };
  k.amEnde(vorschauWeg);
  const vorschauSetzen = (neu: number | null | undefined) => {
    if (!mass.aenderbar || o.gesperrt || neu === null || neu === undefined || !(neu > 0) || Math.abs(neu - mass.wert) < 1e-9) return vorschauWeg();
    v.setze(schluessel(neu));
  };

  const uebernehmen = async (neu: number | null) => {
    const formel = (p as { formel?: string | null }).formel;
    const schritte = neu === null ? [] : massSchritte(mass, neu, bewegt);
    if (o.gesperrt && schritte.length) throw fehler(tr`‚${o.name}‘ ist gesperrt`);
    let s = k.zustand().szene;
    const hinweise: string[] = [];
    if (schritte.length) {
      await v.untaetig();
      const g = v.passtZu(schluessel(neu!)) ? v.uebernehmen()! : await rechnen(schritte);
      const r = geometrieErsetzen(s, id, g);
      s = r.szene;
      hinweise.push(...r.hinweise);
    }
    // Maß-Objekt anlegen bzw. nachführen (Tags folgen über geometrieErsetzen)
    const alt = vorhanden ? s.objekte.get(vorhanden.id) : undefined;
    const wert = neu ?? mass.wert;
    const mitFormel = <T extends MassObjekt>(mObj: T): T => {
      if (formel === undefined) return mObj;
      const { formel: _weg, ...rest } = mObj;
      void _weg;
      return (formel ? { ...rest, formel } : rest) as T;
    };
    if (vorhanden && alt?.art !== "mass") hinweise.push(tr("Das Maß fiel bei der Änderung weg"));
    else if (alt?.art === "mass") s = mitObjekt(s, mitFormel({ ...alt, wert, massArt: mass.massArt, ...(mass.massArt === "abstand" && { bewegt }) }));
    // neue Ziele: die Tags nach der Änderung (geometrieErsetzen hat nur vorhandene Maße nachgeführt)
    else {
      s = massObjektNeu(s, { ...mass, wert }, ziele.map((t) => ({ objekt: id, tag: t.tag })), mass.massArt === "abstand" ? bewegt : undefined);
      if (formel) {
        const neuId = [...s.objekte.keys()].at(-1)!;
        const neuMass = s.objekte.get(neuId);
        if (neuMass?.art === "mass") s = mitObjekt(s, { ...neuMass, formel });
      }
    }
    const name = schritte.length ? massSchrittName(mass.massArt, mass.wert, wert) : massSchrittName(mass.massArt, wert);
    if (vorhanden && !schritte.length && alt?.art === "mass" && alt.wert === wert && alt.bewegt === (mass.massArt === "abstand" ? bewegt : alt.bewegt) && (formel === undefined || (alt.formel ?? null) === (formel ?? null))) return; // nichts geändert
    uebernehmenMitHinweisen(k, name, { szene: s, auswahl: k.zustand().auswahl }, hinweise);
  };

  if (p.wert !== undefined) return uebernehmen(p.wert);
  let getippt: number | null = null; // zuletzt getippt (Vorschau), überlebt das Umschalten von bewegt/Ø
  for (;;) {
    const gruppen: WahlGruppe[] = [];
    if (mass.massArt === "abstand")
      gruppen.push({ id: "bewegt", name: tr("Bewegt"), taste: "w", optionen: [{ wert: "b", name: tr("zweite"), an: bewegt === "b" }, { wert: "a", name: tr("erste"), an: bewegt === "a" }, { wert: "beide", name: tr("beide (je Δ/2)"), an: bewegt === "beide" }] });
    if (mass.zylinder) gruppen.push({ id: "art", name: tr("Maß"), taste: "w", optionen: [{ wert: "durchmesser", name: tr("Durchmesser"), an: rund === "durchmesser" }, { wert: "radius", name: tr("Radius"), an: rund === "radius" }] });
    const istWert = Math.round(mass.wert * 1e6) / 1e6;
    const r = await k.frage({
      hinweis: mass.aenderbar ? tr`${massName(mass.massArt)} ${massText(mass.massArt, mass.wert)} – neuen Wert tippen (Vorschau), Enter übernimmt, Enter ohne Änderung legt das Maß an` : tr`${massName(mass.massArt)} ${massText(mass.massArt, mass.wert)} – Enter legt das Maß an (nur Anzeige)`,
      punkt: false,
      felder: [{ name: massName(mass.massArt), id: "wert", einheit: mass.massArt === "winkel" ? "°" : "mm", wert: getippt ?? istWert, min: 0 }],
      gruppen,
      fertigErlaubt: true,
      info: [...erzeugerHinweis, ...(mass.aenderbar ? [] : [{ name: tr("Nur Anzeige"), wert: mass.grund ?? "" }])],
      beiEingabe: (w) => {
        getippt = w[0] ?? null;
        vorschauSetzen(getippt);
      },
    });
    if (r.art === "wahl") {
      if (r.gruppe === "bewegt" && (r.wert === "a" || r.wert === "b" || r.wert === "beide")) bewegt = r.wert;
      if (r.gruppe === "art" && (r.wert === "durchmesser" || r.wert === "radius")) {
        const alt = rund;
        rund = r.wert;
        mass = koerperMass(info, o.platzierung, ziele, { rund });
        if (getippt !== null && alt !== rund) getippt = alt === "durchmesser" ? getippt / 2 : getippt * 2; // dieselbe Geometrie
      }
      vorschauSetzen(getippt);
      continue;
    }
    // Enter mit dem stehengebliebenen getippten Wert (nach W) kommt als „fertig“ an – er gilt trotzdem
    if (r.art === "fertig" && (getippt === null || !mass.aenderbar || !(getippt > 0) || Math.abs(getippt - istWert) < 1e-9)) return uebernehmen(null);
    if (r.art === "fertig" || r.art === "werte") {
      const neu = r.art === "fertig" ? getippt! : r.werte[0];
      if (neu === undefined || Math.abs(neu - istWert) < 1e-9) return uebernehmen(null);
      if (!mass.aenderbar) {
        k.ablehnen(mass.grund ?? tr("Dieses Maß ist nur Anzeige"));
        continue;
      }
      if (!(neu > 0)) {
        k.ablehnen(tr("Das Maß muss größer als 0 sein"));
        continue;
      }
      return uebernehmen(neu);
    }
  }
}

// Parametrisches Nachrechnen eines gebundenen 3D-Körpermaßes (Etappe 2b, atomar über parameter.setzen)
export async function koerperMassNachrechnen(
  kern: KernV2,
  szene: Szene,
  massId: string,
  zielWert: number,
  signal?: AbortSignal,
): Promise<{ szene: Szene; geaendert: boolean; belegt: Handle[]; hinweise: string[] }> {
  const mObj = szene.objekte.get(massId);
  if (mObj?.art !== "mass") return { szene, geaendert: false, belegt: [], hinweise: [] };
  if (!(zielWert > 0)) throw fehler(tr`Körpermaß „${mObj.name}“: Wert muss größer als 0 sein`);
  const zielObjId = mObj.ziele[0]?.objekt;
  if (!zielObjId || !mObj.ziele.every((z) => z.objekt === zielObjId && z.tag !== undefined)) {
    return { szene, geaendert: false, belegt: [], hinweise: [] };
  }
  const o = szene.objekte.get(zielObjId);
  if (o?.art !== "koerper") return { szene, geaendert: false, belegt: [], hinweise: [] };
  if (o.gesperrt) return { szene, geaendert: false, belegt: [], hinweise: [tr`‚${o.name}‘ ist gesperrt – bleibt unverändert`] };
  const info = await kern.anfrage("info", { handle: o.handle }, { signal });
  const ziele: MassZiel[] = mObj.ziele.map((z) => ({ tag: z.tag! }));
  const rund = mObj.massArt === "radius" ? "radius" : "durchmesser";
  const mass = koerperMass(info, o.platzierung, ziele, { rund });
  if (!mass.aenderbar || Math.abs(zielWert - mass.wert) <= 1e-6) {
    return { szene, geaendert: false, belegt: [], hinweise: [] };
  }
  const bewegt: Bewegt = mObj.bewegt ?? "b";
  const schritte = massSchritte(mass, zielWert, bewegt);
  if (!schritte.length) return { szene, geaendert: false, belegt: [], hinweise: [] };
  const skala = laenge([o.platzierung[0], o.platzierung[1], o.platzierung[2]]) || 1;
  let h = o.handle;
  const historien: TagHistorie[] = [];
  const belegt: Handle[] = [];
  for (const x of schritte) {
    const r = await kern.anfrage("flaechenVersetzen", { koerper: h, flaechen: [x.tag], abstand: x.abstand / skala }, { signal });
    belegt.push(r.koerper);
    h = r.koerper;
    historien.push(r.historie);
  }
  const ers = geometrieErsetzen(szene, o.id, { handle: h, historien });
  let neu = ers.szene;
  const aktMass = neu.objekte.get(massId);
  if (aktMass?.art === "mass") neu = mitObjekt(neu, { ...aktMass, wert: zielWert });
  return { szene: neu, geaendert: true, belegt, hinweise: ers.hinweise };
}

let angemeldet = false;
export function koerpermassAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(KOERPERMASS_ID, koerperMessen); // skizze/werkzeuge.ts legt die Skizzen-Weiche darüber
}
