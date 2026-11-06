// F5 Gehäuse – Plan (rein, ohne Kern): Bausteine je Teil in Einbaulage, Ablage auf dem Boden, Soll-Volumen
// (entwurf/funktionen/F05 Endfassung §4.0–4.6; Plan „Ideen 1–10“ W2-4: D1 + v1).
//
// Boden (§4.1): Außenkörper = Rundquader Ba × Ta × Hb mit Bodenfase fb unten, minus Innenraum (Rundquader Bi × Ti ab b,
// 0,5 über Hb hinaus) = Schale. Dazu in EINEM `vereinen` die Anbauten (4 Dome Ø D von b − 0,01 bis Hb, 4 Zwickel,
// Platinen-Säulen samt Bund, Ringwulste der Verschraubungen), dann in EINEM `abziehen` alle Werkzeuge (Domlöcher,
// Öffnungen samt Freistich, Seitenschlitze, Säulenlöcher).
// Deckel (§4.2): Platte Ba × Ta × d ab Hb mit Bodenfase an der Oberkante (beim Druck die Unterseite), Zentrierrand
// = Rundquader(Bi − 2s, Ti − 2s) − Rundquader(… − 2tl), ausgeklinkt an den Domen (Ø D + 2s und Zwickel + s) und an
// Kerben, 0,01 in die Platte; Rand und Platte vereinen, dann Senkungen, Deckel-Öffnungen und -Schlitze abziehen.
//
// Öffnungen (§4.3): Lage u längs der Wand (von außen gesehen nach rechts, 0 = Wandmitte), v = Höhe der Mitte über dem
// Innenboden; im Deckel x/y. Seitenwände bekommen Tropfen mit Spitze +Z (lochSystem mit oben = Druckrichtung), die
// Verschraubung einen gekappten Tropfen (Kappe bei r + 0,5) und innen den Ringwulst (Tropfen, Spitze unten), das
// Einbauteil bei Wand > tMax einen Freistich von innen bis zur Restwand tMax, die Kerbe ein U von der Oberkante (der
// Zentrierrand wird dort ausgeklinkt), das Rechteck bis 10 mm Breite eine flache Decke (Eckradius 0,5), darüber ein
// 45°-Spitzdach. Jede Öffnung hat einen Sperrbereich (Loch, Wulst, Freistich, Mutter/Bauteil, Ring-Ø); geprüft werden
// Randzone, Boden, Dome/Ecken und Abstände untereinander (≥ 2·Linie) – Fehler mit Nummer und Namen sperren Enter.
//
// Drucklage (§2.4, §4.5, Plan §9 Frage 9): Teile entstehen in Drucklage, der Deckel umgedreht neben dem Boden. Der
// Rahmen G1 lässt beim Bearbeiten die Platzierung der Objekte stehen – darum steckt die Anordnung des Deckels relativ
// zum Boden (A_rel = T(Δ) · Rx 180°, Δ aus G8 anordnen) IM Deckel-Körper (einbacken), und beide Teile bekommen dieselbe
// Platzierung O (Paar mittig um den Ursprung). So bleibt ein Deckel nach „Höhe 40 → 50“ auf dem Boden und rückt bei
// „Breite 100 → 120“ mit, und Louis' eigenes Verschieben bleibt erhalten – genau F5 §2.6 P_neu = P_alt · A_alt⁻¹ · A_neu.
//
// Soll-Volumen (Tests): analytisch, ohne Kern – Schale über A = W·T − (4 − π)·r², Bodenfase über Pappus, Dom + Zwickel
// als Kreis-/Segment-Flächen, Löcher als Integral über das Radiusprofil, Öffnungen als Profilfläche × Wand (die Prüfungen
// sorgen dafür, dass sich keine zwei Werkzeuge berühren und jedes ganz in der ebenen Wand liegt).

import type { InfoZeile } from "../../befehle/rahmen.ts";
import { durchfuehrung, ringwulst, verschraubungLoch } from "../../daten/durchfuehrungen.ts";
import { einbauteil, gewindeBereich, lochImModell, randFrei, wertText } from "../../daten/einbauteile.ts";
import { groesseText, zahl as mm } from "../../daten/normteile.ts";
import { lochMitten, SPERR_ECKE, SPERR_ZUGABE } from "../../daten/platinen.ts";
import { STARTWERTE } from "../../daten/startwerte.ts";
import type { SkriptHilfe } from "../../fern/protokoll.ts";
import type { Ebene, Matrix4, Primitiv, Vec3 } from "../../kern2/protokoll.ts";
import { lochAufbau, lochSystem, SCHAFT_IN_TASCHE, type Segment, werkzeug as lochWerkzeug, werkzeuge as lochWerkzeuge, type Werkzeug as LochWerkzeug } from "../../werkzeuge/bohrgeometrie.ts";
import { verschiebung } from "../../werkzeuge/mathe.ts";
import { rundrechteckFlaeche, rundrechteckUmfang, type Stueck } from "../../werkzeuge/rundrechteck.ts";
import type { Werkzeug } from "../../werkzeuge/werkzeugbau.ts";
import type { PlanErgebnis } from "../typen.ts";
import {
  DECKEL_SCHLITZ_ABSTAND, DOM_IN_WAND, type GehaeuseMasse, type GehaeuseParameter, gehaeuseVorgaben, KANTE_SICHER, masseAbleiten, type OeffnungEintrag, oeffnungenText, oeffnungenVon,
  RANDZONE_ZUSCHLAG, SEITEN_NAMEN, schlitzRand, type Seite, UEBERSTAND, VERSENKT, type Wand, WAENDE, ZWICKEL_IN_WAND,
} from "./parameter.ts";

export type Rundquader = { art: "rundquader"; ebene: Ebene; mitte: [number, number]; breite: number; tiefe: number; radius: number; hoehe: number };
export type Lage = "nebeneinander" | "hintereinander" | "einzeln";
export type P2 = [number, number];

// Ebenes Profil aus Strecken und Bögen (Ebenen-Koordinaten u längs xRichtung, v längs normale × xRichtung), längs der
// Normale um `hoehe` hochgezogen – für Formen, die G5 nicht hat (gekappter Tropfen, U der Kerbe, Schlitz mit Dach).
// Gebaut wird exakt: kurve linie/bogen3 → regionen → hochziehen (nur Strecken: geschlossene Polylinie).
export interface ProfilWerkzeug {
  art: "profil";
  ebene: Ebene;
  stuecke: Stueck[];
  hoehe: number;
}
export type GehWerkzeug = Werkzeug | ProfilWerkzeug;

export interface Loch {
  mitte: [number, number];
  segmente: Segment[]; // längs der Lochachse, t ab der Fläche ins Material
  werkzeuge: LochWerkzeug[];
}

// Sperrbereich in Wand-Koordinaten (u, z) bzw. im Deckel (x, y)
export interface Bereich {
  u0: number; u1: number;
  z0: number; z1: number;
}

export interface OeffnungPlan {
  nr: number; // 1-basiert, wie in der Liste
  eintrag: OeffnungEintrag;
  name: string; // „ST-M16 hinten“
  werkzeuge: GehWerkzeug[]; // abziehen (Boden bzw. Deckel)
  anbauten: GehWerkzeug[]; // Ringwulst (Boden)
  randWerkzeuge: Primitiv[]; // Kerbe: Ausklinkung im Zentrierrand
  sperr: Bereich;
  bodenKante?: number; // für die Boden-Prüfung, wenn sie nicht der Sperrbereich ist (Verschraubung: Ring-Ø)
  innen: number; // so weit reicht die Öffnung über die Innenfläche der Wand in den Innenraum (Werkzeug, Wulst)
  soll: { ab: number; an: number; rand: number }; // ΔV weg, dazu (Wulst), am Rand weg
  info: string;
  hinweise: string[];
}

export interface Schlitze {
  werkzeuge: GehWerkzeug[];
  anzahl: Record<Seite, number>;
  entfallen: Record<Seite, number>;
  flaeche: number; // Profilfläche eines Seitenschlitzes (mit Dach) bzw. Deckelschlitzes
  deckelFlaeche: number;
}

export interface SaeulenPlan {
  mitten: [number, number][];
  anbauten: Primitiv[]; // Säulen, ggf. Bund
  loecher: Loch[];
  sperr: { kern: Bereich; radius: number }; // Sperrumriss = Kern-Rechteck ⊕ Kreis (Ecken R 3,5)
}

export interface GehaeusePlan {
  masse: GehaeuseMasse;
  boden: {
    aussen: Rundquader; // Ba × Ta, z 0 … Hb
    fase: number; // Bodenfase an den Kanten bei z = 0
    innen: Rundquader; // Bi × Ti, z b … Hb + 0,5
    anbauten: Primitiv[]; // 4 Dome, 4 Zwickel, Säulen, Bund
    wuelste: GehWerkzeug[]; // Ringwulste der Verschraubungen (Anbau)
    loecher: Loch[]; // Domlöcher von Hb aus
    werkzeuge: GehWerkzeug[]; // Öffnungen, Freistiche, Schlitze, Säulenlöcher
  };
  deckel: {
    platte: Rundquader; // Ba × Ta, z Hb … Hb + d (Einbaulage)
    fase: number; // an den Kanten bei z = Hb + d
    randAussen: Rundquader; // Zentrierrand außen, z Hb − f … Hb + 0,01
    randInnen: Rundquader; // Zentrierrand innen, tritt 0,5 oben und unten aus
    ausklinkungen: Primitiv[]; // 4 Zylinder Ø D + 2s, 4 Zwickel + s, Kerben – nur am Rand (vor dem Vereinen)
    loecher: Loch[]; // Senkungen bzw. Durchgänge von der Oberseite aus
    werkzeuge: GehWerkzeug[]; // Deckel-Öffnungen, Freistiche, Deckelschlitze
    druck: Matrix4; // Einbaulage → Drucklage im Rahmen des Bodens: T(Δ) · T(0, 0, Hb + d) · Rx 180°
  };
  oeffnungen: OeffnungPlan[];
  schlitze: Schlitze | null;
  saeulen: SaeulenPlan | null;
  anordnung: Matrix4; // Platzierung O beider neuen Teile (Paar mittig um den Ursprung)
  lage: Lage;
  soll: GehaeuseSoll;
}

export interface GehaeuseSoll {
  schale: number; // ohne Bodenfase
  bodenfase: number; // ΔV der Fase je Teil (Boden und Deckel gleich)
  anbauten: number; // Zuwachs durch Dome + Zwickel im Innenraum
  domLoch: number; // je Loch, im Material
  oeffnungen: number; // Σ ΔV der Öffnungen im Boden (ohne Wulst)
  wuelste: number; // Σ Zuwachs der Ringwulste
  schlitze: number; // Σ ΔV der Seitenschlitze
  saeulen: number; // Zuwachs Säulen + Bund
  saeulenLoch: number; // je Säulenloch
  boden: number;
  platte: number; // mit Fase
  rand: number; // nach dem Ausklinken (Dome und Kerben)
  ausklinkung: number; // je Dom-Ecke, vom Ring weggenommen
  deckelLoch: number; // je Loch
  deckelOeffnungen: number;
  deckelSchlitze: number;
  deckel: number;
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const Z: Vec3 = [0, 0, 1];
const ebeneZ = (z: number): Ebene => ({ ursprung: [0, 0, z], normale: Z, xRichtung: [1, 0, 0] });
// Kleinere Radien als 0,01 werden scharfe Ecken (wie ri in F5 §4.1) – sonst entstünden Mikroflächen
const radius = (r: number) => (r > 0.01 ? r6(r) : 0);
const rq = (z0: number, breite: number, tiefe: number, r: number, hoehe: number): Rundquader => ({ art: "rundquader", ebene: ebeneZ(z0), mitte: [0, 0], breite: r6(breite), tiefe: r6(tiefe), radius: radius(r), hoehe: r6(hoehe) });
// Vorzeichen der Ecken in der Reihenfolge von masse.dom.mitten
const ECKEN: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
export const ECKEN_NAMEN = ["vorne links", "vorne rechts", "hinten rechts", "hinten links"] as const;
const U = UEBERSTAND;

// Achsparalleler Quader zwischen zwei Ecken (in beliebiger Reihenfolge)
function quader(a: Vec3, b: Vec3): Primitiv & { art: "quader" } {
  const ecke: Vec3 = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])].map(r6) as Vec3;
  const groesse: Vec3 = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])].map(r6) as Vec3;
  return { art: "quader", ecke, groesse };
}

// Zwickel-Quader einer Ecke: von der Dom-Mitte bis ZWICKEL_IN_WAND in beide Wände, um `plus` nach allen Seiten größer
function zwickel(m: GehaeuseMasse, i: number, z0: number, z1: number, plus = 0): Primitiv {
  const [sx, sy] = ECKEN[i];
  const [x, y] = m.dom.mitten[i];
  return quader([x - sx * plus, y - sy * plus, z0], [sx * (m.bi / 2 + ZWICKEL_IN_WAND + plus), sy * (m.ti / 2 + ZWICKEL_IN_WAND + plus), z1]);
}

// Exakte 4×4-Matrizen (spaltenweise): Rx 180° mit Verschiebung – ohne cos(π)-Rauschen
const umgedreht = (dx: number, dy: number, dz: number): Matrix4 => [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, dx, dy, dz, 1];

// ── Wände ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface WandRahmen {
  wand: Wand;
  n: Vec3; // Außennormale
  e: Vec3; // u-Richtung: von außen gesehen nach rechts, e = (−n) × Z
  aussen: number; // Abstand der Außenfläche von der Mitte
  laenge: number; // Innenlänge längs u
}
export function wandRahmen(m: Pick<GehaeuseMasse, "bi" | "ti" | "ba" | "ta">, wand: Wand): WandRahmen {
  switch (wand) {
    case "vorne":
      return { wand, n: [0, -1, 0], e: [1, 0, 0], aussen: m.ta / 2, laenge: m.bi };
    case "hinten":
      return { wand, n: [0, 1, 0], e: [-1, 0, 0], aussen: m.ta / 2, laenge: m.bi };
    case "links":
      return { wand, n: [-1, 0, 0], e: [0, -1, 0], aussen: m.ba / 2, laenge: m.ti };
    case "rechts":
      return { wand, n: [1, 0, 0], e: [0, 1, 0], aussen: m.ba / 2, laenge: m.ti };
  }
}
// Punkt der Wand: u längs, z absolut, t ab der Außenfläche nach innen
export const wandPunkt = (r: WandRahmen, u: number, z: number, t: number): Vec3 =>
  [0, 1, 2].map((i) => r6(r.n[i] * (r.aussen - t) + r.e[i] * u + Z[i] * z)) as Vec3;
// Ebene parallel zur Wand in Tiefe t, Normale nach innen; Ebenen-Koordinaten (u, −z): normale × e = −Z
const wandEbene = (r: WandRahmen, t: number): Ebene => ({ ursprung: wandPunkt(r, 0, 0, t), normale: r.n.map((x) => -x) as Vec3, xRichtung: r.e });
const inWand = (p: P2): P2 => [r6(p[0]), r6(-p[1])];

const linie = (a: P2, b: P2): Stueck => ({ art: "linie", a, b });
const bogen = (a: P2, m: P2, b: P2): Stueck => ({ art: "bogen", a, m, b });
// Profil in Wand-Koordinaten (u, z) → Werkzeug durch die Wand von t0 bis t1
function wandProfil(r: WandRahmen, stuecke: Stueck[], t0: number, t1: number): ProfilWerkzeug {
  const um = (s: Stueck): Stueck => (s.art === "linie" ? linie(inWand(s.a), inWand(s.b)) : bogen(inWand(s.a), inWand(s.m), inWand(s.b)));
  return { art: "profil", ebene: wandEbene(r, t0), stuecke: stuecke.map(um), hoehe: r6(t1 - t0) };
}
const vieleck = (p: P2[]): Stueck[] => p.map((a, i) => linie(a, p[(i + 1) % p.length]));

// Tropfen mit Spitze unten (Ringwulst) um (u, zc), Radius R; liegt die Spitze unter zMin, endet er dort waagrecht
// (Schnitt durch die 45°-Flanken – der Bogen liegt immer darüber, weil zc − R ≥ b + 1 geprüft ist)
export function wulstProfil(u: number, zc: number, R: number, zMin: number): Stueck[] {
  const c = R * Math.SQRT1_2;
  const spitze = zc - R * Math.SQRT2;
  const kopf = bogen([u - c, zc - c], [u, zc + R], [u + c, zc - c]);
  if (spitze >= zMin - 1e-9) return [kopf, linie([u + c, zc - c], [u, spitze]), linie([u, spitze], [u - c, zc - c])];
  const x = zMin - spitze; // 45°: halbe Breite auf Höhe zMin
  return [kopf, linie([u + c, zc - c], [u + x, zMin]), linie([u + x, zMin], [u - x, zMin]), linie([u - x, zMin], [u - c, zc - c])];
}

// ── Profilflächen (exakt) ─────────────────────────────────────────────────────────────────────────────────

const kreuz2 = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
function kreisDurch(a: P2, m: P2, b: P2): { c: P2; r: number } {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  const q = (p: P2) => p[0] * p[0] + p[1] * p[1];
  const cx = (q(a) * (m[1] - b[1]) + q(m) * (b[1] - a[1]) + q(b) * (a[1] - m[1])) / d;
  const cy = (q(a) * (b[0] - m[0]) + q(m) * (a[0] - b[0]) + q(b) * (m[0] - a[0])) / d;
  return { c: [cx, cy], r: Math.hypot(a[0] - cx, a[1] - cy) };
}
// Fläche eines geschlossenen Profils aus Strecken und Bögen: ∮ (x dy − y dx)/2, beim Bogen (c × (b − a) + r²·Δθ)/2
export function profilFlaeche(stuecke: readonly Stueck[]): number {
  let s = 0;
  for (const x of stuecke) {
    if (x.art === "linie") {
      s += kreuz2(x.a, x.b) / 2;
      continue;
    }
    const { c, r } = kreisDurch(x.a, x.m, x.b);
    const w = (p: P2) => Math.atan2(p[1] - c[1], p[0] - c[0]);
    const zweiPi = 2 * Math.PI;
    const ccw = (von: number, bis: number) => (((bis - von) % zweiPi) + zweiPi) % zweiPi;
    const [wa, wm, wb] = [w(x.a), w(x.m), w(x.b)];
    const dTheta = ccw(wa, wm) < ccw(wa, wb) ? ccw(wa, wb) : -(zweiPi - ccw(wa, wb));
    s += (kreuz2(c, [x.b[0] - x.a[0], x.b[1] - x.a[1]]) + r * r * dTheta) / 2;
  }
  return Math.abs(s);
}

// Flächen der Grundformen
export const tropfenFlaeche = (r: number) => ((3 * Math.PI) / 4 + 1) * r * r;
export const KAPPE_UEBER_R = 0.5; // §4.3: Kappe bei r + 0,5
export const gekappterTropfenFlaeche = (r: number, kappe: number) => tropfenFlaeche(r) - (r * Math.SQRT2 - kappe) ** 2;
export const RECHTECK_FLACH = 10; // §4.3: bis 10 mm Breite flache Decke, darüber 45°-Spitzdach
export const RECHTECK_RADIUS = 0.5;
export const FREISTICH_ZUSCHLAG = 1; // §4.3: Freistich Ø Körper-Hüllkreis + 1
const EINS_PLUS = 0.1; // Werkzeug-Enden im Innenraum leicht versetzt (zwei Werkzeuge einer Öffnung nie deckungsgleich)

// ── Öffnungen ─────────────────────────────────────────────────────────────────────────────────────────────

type OeffnungsFehler = { fehler: string };
const oeffnungsName = (e: OeffnungEintrag): string => {
  const wo = SEITEN_NAMEN[e.seite];
  switch (e.typ) {
    case "rund":
      return `Rund Ø${mm(e.d!)} ${wo}`;
    case "kerbe":
      return `Kerbe Ø${mm(e.d!)} ${wo}`;
    case "rechteck":
      return `Rechteck ${mm(e.b!)} × ${mm(e.h!)} ${wo}`;
    case "verschraubung":
      return `${durchfuehrung(e.teil!).name} ${wo}`;
    case "einbauteil":
      return `${einbauteil(e.teil!).name} ${wo}`;
  }
};

interface Kontext {
  m: GehaeuseMasse; // trägt die wirksamen Zugaben (m.zugabe)
}
// Liegend gedruckte Wandlöcher: fester Aufschlag auf den Ø (daten/einbauteile.ts lochImModell)
const LIEGEND = STARTWERTE.spiel.bohrungLiegend;

// Rechteck (bzw. quadratisches Einbauteil-Loch) in einer Seitenwand: bis 10 flach (Rundquader), darüber Spitzdach
function wandRechteck(r: WandRahmen, u: number, zc: number, b: number, h: number, rad: number, t0: number, t1: number, flach: boolean): { werkzeug: GehWerkzeug; flaeche: number; dach: boolean } {
  if (flach) {
    const w: Werkzeug = { art: "rundquader", ebene: wandEbene(r, t0), mitte: inWand([u, zc]), breite: r6(b), tiefe: r6(h), radius: rad, hoehe: r6(t1 - t0) };
    return { werkzeug: w, flaeche: rundrechteckFlaeche({ breite: b, tiefe: h, radius: rad }), dach: false };
  }
  const p: P2[] = [[u - b / 2, zc - h / 2], [u + b / 2, zc - h / 2], [u + b / 2, zc + h / 2], [u, zc + h / 2 + b / 2], [u - b / 2, zc + h / 2]];
  return { werkzeug: wandProfil(r, vieleck(p), t0, t1), flaeche: b * h + (b * b) / 4, dach: true };
}

function seitenOeffnung(k: Kontext, e: OeffnungEintrag, nr: number): OeffnungPlan | OeffnungsFehler {
  const { m } = k;
  const wand = e.seite as Wand;
  const r = wandRahmen(m, wand);
  const w = m.w;
  const name = oeffnungsName(e);
  const plan = (x: Omit<OeffnungPlan, "nr" | "eintrag" | "name">): OeffnungPlan => ({ nr, eintrag: e, name, ...x });
  const u = e.u;
  const zc = r6(m.b + (e.v ?? 0));
  const tropfenSys = (oben: Vec3) => lochSystem(wandPunkt(r, u, zc, 0), r.n, { oben });
  switch (e.typ) {
    case "rund": {
      const dm = r6(e.d! + m.zugabe.loch + LIEGEND);
      const rr = dm / 2;
      const w0 = lochWerkzeug({ form: "tropfen", r: rr, von: -U, bis: w + U, rolle: "schaft" }, tropfenSys(Z));
      return plan({
        werkzeuge: [w0], anbauten: [], randWerkzeuge: [],
        sperr: { u0: u - rr, u1: u + rr, z0: zc - rr, z1: zc + rr * Math.SQRT2 },
        innen: U,
        soll: { ab: tropfenFlaeche(rr) * w, an: 0, rand: 0 },
        info: `Ø${mm(e.d!)} (Modell Ø${mm(dm)}, Tropfen)`, hinweise: [],
      });
    }
    case "verschraubung": {
      const z = durchfuehrung(e.teil!);
      const dm = verschraubungLoch(z, m.zugabe.loch);
      const rr = dm / 2;
      const kappe = rr + KAPPE_UEBER_R;
      const { wandV, ringD } = ringwulst(z);
      const R = ringD / 2;
      if (wandV !== null && wandV < w - 1e-9) return { fehler: `Öffnung ${nr} (${name}): Wand ${mm(w)} > ${mm(wandV)} – die Gegenmutter (${mm(z.mutter!.hoehe)}) greift auf ${mm(z.gewinde.laenge)} Gewinde nicht voll` };
      const wulst = wandV !== null && wandV > w + 1e-9;
      const wEff = wulst ? wandV! : w;
      const c = rr * Math.SQRT1_2;
      const x = rr * Math.SQRT2 - kappe;
      const st: Stueck[] = [
        bogen([u + c, zc + c], [u, zc - rr], [u - c, zc + c]),
        linie([u - c, zc + c], [u - x, zc + kappe]),
        linie([u - x, zc + kappe], [u + x, zc + kappe]),
        linie([u + x, zc + kappe], [u + c, zc + c]),
      ];
      // Ringwulst innen: Tropfen mit Spitze unten (45°, stützfrei); reicht die Spitze in den Boden, endet er 0,01 darin
      const anbauten: GehWerkzeug[] = wulst ? [wandProfil(r, wulstProfil(u, zc, R, m.b - VERSENKT), w - VERSENKT, wandV!)] : [];
      const wulstFlaeche = wulst ? profilFlaeche(wulstProfil(u, zc, R, m.b)) : 0;
      const hinweise = [`${z.name}: nur handfest anziehen`];
      if (!z.mutter) hinweise.push(`${z.name}: Gegenmutter-Maße fehlen – ohne Ringwulst, nachmessen`);
      return plan({
        werkzeuge: [wandProfil(r, st, -U, wEff + U)], anbauten, randWerkzeuge: [],
        sperr: { u0: u - R, u1: u + R, z0: Math.max(m.b, zc - (wulst ? R * Math.SQRT2 : R)), z1: zc + R },
        bodenKante: zc - R,
        innen: Math.max(wEff - w + U, U),
        soll: { ab: gekappterTropfenFlaeche(rr, kappe) * wEff, an: wulstFlaeche * (wEff - w), rand: 0 },
        info: `${z.name} · Loch Ø${mm(dm)} gekappt · Wand ${mm(wEff)}${wulst ? ` · Ringwulst Ø${mm(ringD)}` : ""} · handfest`, hinweise,
      });
    }
    case "einbauteil": {
      const t = einbauteil(e.teil!);
      const dm = lochImModell(t, m.zugabe, true);
      const g = gewindeBereich(t);
      if (g && w < g.tMin - 1e-9) return { fehler: `Öffnung ${nr} (${name}): Wand ${mm(w)} < ${mm(g.tMin)} – das Gewinde beginnt erst dahinter` };
      const freistich = g !== null && w > g.tMax + 1e-9;
      const rest = freistich ? g!.tMax : w;
      const huelle = Math.hypot(t.koerper.b / 2, Math.max(t.koerper.oben, t.koerper.unten));
      const Rf = r6(huelle + FREISTICH_ZUSCHLAG / 2);
      const werkzeuge: GehWerkzeug[] = [];
      let lochFlaeche: number;
      let lochOben: number;
      if (t.loch.form === "quadrat") {
        const q = wandRechteck(r, u, zc, dm, dm, 0, -U, w + U, t.loch.d <= RECHTECK_FLACH + 1e-9);
        werkzeuge.push(q.werkzeug);
        lochFlaeche = q.flaeche;
        lochOben = dm / 2 + (q.dach ? dm / 2 : 0);
      } else {
        werkzeuge.push(lochWerkzeug({ form: "tropfen", r: dm / 2, von: -U, bis: w + U, rolle: "schaft" }, tropfenSys(Z)));
        lochFlaeche = tropfenFlaeche(dm / 2);
        lochOben = (dm / 2) * Math.SQRT2;
      }
      if (freistich) werkzeuge.push(lochWerkzeug({ form: "tropfen", r: Rf, von: g!.tMax, bis: w + U + EINS_PLUS, rolle: "kopf" }, tropfenSys(Z)));
      const rFrei = Math.max(randFrei(t), dm / 2, freistich ? Rf : 0);
      const oben = Math.max(rFrei, lochOben, freistich ? Rf * Math.SQRT2 : 0);
      const hinweise: string[] = [];
      if (freistich && g!.tMax < m.minWand - 1e-9) hinweise.push(`${name}: Restwand ${mm(g!.tMax)} am Freistich dünner als 2 Linien (${mm(m.minWand)})`);
      if (g && !g.sicher) hinweise.push(`${t.name}: Gewinde-/Muttermaße ≈ – nachmessen`);
      if (t.nase) hinweise.push(`${t.name}: Nase steht ${wertText(t, "nase.hoehe")} vor – abbrechen (keine Tasche in v1)`);
      return plan({
        werkzeuge, anbauten: [], randWerkzeuge: [],
        sperr: { u0: u - rFrei, u1: u + rFrei, z0: zc - rFrei, z1: zc + oben },
        innen: U + (freistich ? EINS_PLUS : 0),
        soll: { ab: lochFlaeche * rest + (freistich ? tropfenFlaeche(Rf) * (w - rest) : 0), an: 0, rand: 0 },
        info: `${t.name} · Loch ${t.loch.form === "quadrat" ? "□" : "Ø"}${mm(dm)}${freistich ? ` · Freistich auf ${mm(rest)}` : g ? ` · Wand ${mm(w)} ≤ ${mm(g.tMax)}` : ""}`,
        hinweise,
      });
    }
    case "kerbe": {
      const W = r6(e.d! + 2 * m.s);
      const rho = W / 2;
      const zk = r6(m.hb - e.d! / 2 - m.s);
      const oben = r6(m.hb + U);
      const st: Stueck[] = [
        bogen([u - rho, zk], [u, zk - rho], [u + rho, zk]),
        linie([u + rho, zk], [u + rho, oben]),
        linie([u + rho, oben], [u - rho, oben]),
        linie([u - rho, oben], [u - rho, zk]),
      ];
      const aus = r6(W / 2 + m.s);
      const rand = quader(wandPunkt(r, u - aus, m.hb - m.f - U, w + m.s - U), wandPunkt(r, u + aus, m.hb + VERSENKT + U, w + m.s + m.tl + U));
      return plan({
        werkzeuge: [wandProfil(r, st, -U, w + U)], anbauten: [], randWerkzeuge: [rand],
        sperr: { u0: u - aus, u1: u + aus, z0: zk - rho, z1: m.hb },
        innen: U,
        soll: { ab: (W * (m.hb - zk) + (Math.PI * rho * rho) / 2) * w, an: 0, rand: 2 * aus * m.tl * m.f },
        info: `Kerbe Ø${mm(e.d!)} · Breite ${mm(W)} · Zentrierrand ausgeklinkt`, hinweise: [],
      });
    }
    case "rechteck": {
      const bm = r6(e.b! + m.zugabe.loch), hm = r6(e.h! + m.zugabe.loch);
      const q = wandRechteck(r, u, zc, bm, hm, RECHTECK_RADIUS, -U, w + U, e.b! <= RECHTECK_FLACH + 1e-9);
      const hinweise = !q.dach && bm > 5 ? [`${name}: flache Decke ${mm(bm)} mm (Brücke über 5 mm – bewusst)`] : [];
      return plan({
        werkzeuge: [q.werkzeug], anbauten: [], randWerkzeuge: [],
        sperr: { u0: u - bm / 2, u1: u + bm / 2, z0: zc - hm / 2, z1: zc + hm / 2 + (q.dach ? bm / 2 : 0) },
        innen: U,
        soll: { ab: q.flaeche * w, an: 0, rand: 0 },
        info: `${mm(e.b!)} × ${mm(e.h!)} (Modell ${mm(bm)} × ${mm(hm)}) · ${q.dach ? "45°-Dach" : "flache Decke"}`, hinweise,
      });
    }
  }
}

function deckelOeffnung(k: Kontext, e: OeffnungEintrag, nr: number): OeffnungPlan | OeffnungsFehler {
  const { m } = k;
  const name = oeffnungsName(e);
  const plan = (x: Omit<OeffnungPlan, "nr" | "eintrag" | "name">): OeffnungPlan => ({ nr, eintrag: e, name, ...x });
  const [x, y] = [e.u, e.v ?? 0];
  const d = m.d;
  // Von der Oberseite (Einbaulage z = Hb + d) ins Material; Druckrichtung des Deckels −Z: aZ = +1 → Zylinder
  const sys = lochSystem([x, y, r6(m.hb + d)], Z, { oben: [0, 0, -1] });
  const ebeneUnten: Ebene = { ursprung: [0, 0, r6(m.hb - U)], normale: Z, xRichtung: [1, 0, 0] };
  switch (e.typ) {
    case "rund": {
      const dm = r6(e.d! + m.zugabe.loch);
      return plan({
        werkzeuge: [lochWerkzeug({ form: "zylinder", r: dm / 2, von: -U, bis: d + U, rolle: "schaft" }, sys)], anbauten: [], randWerkzeuge: [],
        sperr: { u0: x - dm / 2, u1: x + dm / 2, z0: y - dm / 2, z1: y + dm / 2 },
        innen: 0,
        soll: { ab: Math.PI * (dm / 2) ** 2 * d, an: 0, rand: 0 },
        info: `Ø${mm(e.d!)} (Modell Ø${mm(dm)})`, hinweise: [],
      });
    }
    case "einbauteil": {
      const t = einbauteil(e.teil!);
      const dm = lochImModell(t, m.zugabe);
      const g = gewindeBereich(t);
      if (g && d < g.tMin - 1e-9) return { fehler: `Öffnung ${nr} (${name}): Deckel ${mm(d)} < ${mm(g.tMin)} – das Gewinde beginnt erst dahinter` };
      const freistich = g !== null && d > g.tMax + 1e-9;
      const rest = freistich ? g!.tMax : d;
      const huelle = Math.hypot(t.koerper.b / 2, Math.max(t.koerper.oben, t.koerper.unten));
      const Rf = r6(huelle + FREISTICH_ZUSCHLAG / 2);
      const werkzeuge: GehWerkzeug[] = [];
      let lochFlaeche: number;
      if (t.loch.form === "quadrat") {
        werkzeuge.push({ art: "rundquader", ebene: ebeneUnten, mitte: [x, y], breite: dm, tiefe: dm, radius: 0, hoehe: r6(d + 2 * U) });
        lochFlaeche = dm * dm;
      } else {
        werkzeuge.push(lochWerkzeug({ form: "zylinder", r: dm / 2, von: -U, bis: d + U, rolle: "schaft" }, sys));
        lochFlaeche = Math.PI * (dm / 2) ** 2;
      }
      // Freistich von innen (beim Druck oben, offen) bis zur Restwand tMax
      if (freistich) werkzeuge.push(lochWerkzeug({ form: "zylinder", r: Rf, von: g!.tMax, bis: d + U + EINS_PLUS, rolle: "kopf" }, sys));
      const rFrei = Math.max(randFrei(t), dm / 2, freistich ? Rf : 0);
      const hinweise: string[] = [];
      if (g && !g.sicher) hinweise.push(`${t.name}: Gewinde-/Muttermaße ≈ – nachmessen`);
      if (t.nase) hinweise.push(`${t.name}: Nase steht ${wertText(t, "nase.hoehe")} vor – abbrechen (keine Tasche in v1)`);
      return plan({
        werkzeuge, anbauten: [], randWerkzeuge: [],
        sperr: { u0: x - rFrei, u1: x + rFrei, z0: y - rFrei, z1: y + rFrei },
        innen: 0,
        soll: { ab: lochFlaeche * rest + (freistich ? Math.PI * Rf * Rf * (d - rest) : 0), an: 0, rand: 0 },
        info: `${t.name} · Loch ${t.loch.form === "quadrat" ? "□" : "Ø"}${mm(dm)}${freistich ? ` · Freistich auf ${mm(rest)}` : ""}`,
        hinweise,
      });
    }
    case "rechteck": {
      const bm = r6(e.b! + m.zugabe.loch), hm = r6(e.h! + m.zugabe.loch);
      return plan({
        werkzeuge: [{ art: "rundquader", ebene: ebeneUnten, mitte: [x, y], breite: bm, tiefe: hm, radius: RECHTECK_RADIUS, hoehe: r6(d + 2 * U) }], anbauten: [], randWerkzeuge: [],
        sperr: { u0: x - bm / 2, u1: x + bm / 2, z0: y - hm / 2, z1: y + hm / 2 },
        innen: 0,
        soll: { ab: rundrechteckFlaeche({ breite: bm, tiefe: hm, radius: RECHTECK_RADIUS }) * d, an: 0, rand: 0 },
        info: `${mm(e.b!)} × ${mm(e.h!)} (Modell ${mm(bm)} × ${mm(hm)})`, hinweise: [],
      });
    }
    default:
      return { fehler: `Öffnung ${nr} (${name}): nur in einer Seitenwand` };
  }
}

// Abstand zweier Bereiche (0, wenn sie sich berühren oder überlappen)
export function bereichAbstand(a: Bereich, b: Bereich): number {
  const du = Math.max(0, a.u0 - b.u1, b.u0 - a.u1);
  const dz = Math.max(0, a.z0 - b.z1, b.z0 - a.z1);
  return Math.hypot(du, dz);
}
// Abstand eines Punkts von einem Bereich
const punktAbstand = (b: Bereich, p: P2) => Math.hypot(Math.max(0, b.u0 - p[0], p[0] - b.u1), Math.max(0, b.z0 - p[1], p[1] - b.z1));

// Freier Rand der Seitenöffnungen zu den Ecken: Dom (reicht D − 0,5 in den Innenraum) + Mindestwand (2 Linien, §4.3)
export const eckZone = (m: Pick<GehaeuseMasse, "dom" | "minWand">) => r6(m.dom.d - DOM_IN_WAND + m.minWand);
// Freier Rand der Deckel-Öffnungen zu den Wänden: Zentrierrand (s + tl) + Mindestwand
export const deckelRand = (m: Pick<GehaeuseMasse, "s" | "tl" | "minWand">) => r6(m.s + m.tl + Math.max(DECKEL_SCHLITZ_ABSTAND, m.minWand));

// Alle Öffnungen planen und prüfen (§4.3 Abstände, §4.6)
export function oeffnungenPlanen(k: Kontext, liste: readonly OeffnungEintrag[]): { ok: true; oeffnungen: OeffnungPlan[] } | { ok: false; fehler: string } {
  const { m } = k;
  const aus: OeffnungPlan[] = [];
  for (const [i, e] of liste.entries()) {
    const nr = i + 1;
    let o: OeffnungPlan | OeffnungsFehler;
    try {
      o = e.seite === "deckel" ? deckelOeffnung(k, e, nr) : seitenOeffnung(k, e, nr);
    } catch (f) {
      return { ok: false, fehler: `Öffnung ${nr}: ${f instanceof Error ? f.message : String(f)}` };
    }
    if ("fehler" in o) return { ok: false, fehler: o.fehler };
    const s = o.sperr;
    const wer = `Öffnung ${nr} (${o.name})`;
    if (e.seite === "deckel") {
      const xMax = m.bi / 2 - deckelRand(m), yMax = m.ti / 2 - deckelRand(m);
      if (s.u0 < -xMax - 1e-9 || s.u1 > xMax + 1e-9 || s.z0 < -yMax - 1e-9 || s.z1 > yMax + 1e-9)
        return { ok: false, fehler: `${wer}: zu nah am Zentrierrand – im Deckel |x| ≤ ${mm(xMax)}, |y| ≤ ${mm(yMax)} für den ganzen Sperrbereich` };
      const frei = m.dom.r + m.s + m.minWand;
      for (const [j, c] of m.dom.mitten.entries()) if (punktAbstand(s, c) < frei - 1e-9) return { ok: false, fehler: `${wer}: zu nah am Dom ${ECKEN_NAMEN[j]}` };
    } else {
      const r = wandRahmen(m, e.seite as Wand);
      const frei = r.laenge / 2 - eckZone(m);
      if (s.u0 < -frei - 1e-9 || s.u1 > frei + 1e-9) return { ok: false, fehler: `${wer}: zu nah an der Ecke (Dom) – |u| ± ${mm((s.u1 - s.u0) / 2)} ≤ ${mm(frei)}` };
      const unten = o.bodenKante ?? s.z0;
      if (unten < m.b + RANDZONE_ZUSCHLAG - 1e-9) return { ok: false, fehler: `${wer}: zu nah am Boden – Unterkante ${mm(unten - m.b)} über dem Innenboden, mindestens ${RANDZONE_ZUSCHLAG}` };
      if (e.typ !== "kerbe" && s.z1 > m.randzone + 1e-9)
        return { ok: false, fehler: `${wer}: reicht in die Randzone (oberste ${mm(m.f + RANDZONE_ZUSCHLAG)} mm) – Oberkante ${mm(s.z1 - m.b)} über dem Innenboden, höchstens ${mm(m.randzone - m.b)}` };
    }
    for (const a of aus) {
      if (a.eintrag.seite !== e.seite) continue;
      if (bereichAbstand(a.sperr, s) < m.minWand - 1e-9) return { ok: false, fehler: `${wer} überlappt Öffnung ${a.nr} (${a.name}) – Abstand mindestens ${mm(m.minWand)}` };
    }
    aus.push(o);
  }
  return { ok: true, oeffnungen: aus };
}

// ── Lüftung ───────────────────────────────────────────────────────────────────────────────────────────────

const leer = (): Record<Seite, number> => ({ vorne: 0, hinten: 0, links: 0, rechts: 0, deckel: 0 });

// Mitten von n Schlitzen der Breite b mit Steg s, mittig auf L_frei
export function schlitzMitten(lFrei: number, b: number, steg: number): number[] {
  const n = Math.max(0, Math.floor((lFrei + steg) / (b + steg) + 1e-9));
  const spanne = n * b + (n - 1) * steg;
  return Array.from({ length: n }, (_, i) => r6(-spanne / 2 + b / 2 + i * (b + steg)));
}

function schlitzePlanen(m: GehaeuseMasse, oeffnungen: readonly OeffnungPlan[], hinweise: string[]): Schlitze | null {
  const l = m.lueftung;
  if (!l) return null;
  const werkzeuge: GehWerkzeug[] = [];
  const anzahl = leer(), entfallen = leer();
  const b = l.breite;
  const frei = (seite: Seite, s: Bereich) => !oeffnungen.some((o) => o.eintrag.seite === seite && bereichAbstand(o.sperr, s) < m.minWand - 1e-9);
  if (l.seiten) {
    const z0 = l.z0, z1 = r6(l.z0 + l.laenge);
    const rand = schlitzRand(m.dom);
    for (const wand of WAENDE) {
      const r = wandRahmen(m, wand);
      for (const u of schlitzMitten(r.laenge - 2 * rand, b, l.steg)) {
        const s: Bereich = { u0: u - b / 2, u1: u + b / 2, z0, z1: z1 + b / 2 };
        if (!frei(wand, s)) {
          entfallen[wand]++;
          continue;
        }
        anzahl[wand]++;
        werkzeuge.push(wandProfil(r, vieleck([[u - b / 2, z0], [u + b / 2, z0], [u + b / 2, z1], [u, z1 + b / 2], [u - b / 2, z1]]), -U, m.w + U));
      }
    }
  }
  if (l.deckel) {
    const L = l.deckelLaenge;
    for (const x of schlitzMitten(m.bi - 2 * deckelRand(m), b, l.steg)) {
      const s: Bereich = { u0: x - b / 2, u1: x + b / 2, z0: -L / 2, z1: L / 2 };
      if (!frei("deckel", s)) {
        entfallen.deckel++;
        continue;
      }
      anzahl.deckel++;
      werkzeuge.push({ art: "quader", ecke: [r6(x - b / 2), r6(-L / 2), r6(m.hb - U)], groesse: [b, L, r6(m.d + 2 * U)] });
    }
  }
  const weg = SEITEN_ORDNUNG.filter((s) => entfallen[s] > 0).map((s) => `${entfallen[s]} ${SEITEN_NAMEN[s]}`);
  if (weg.length) hinweise.push(`Lüftungsschlitze in Sperrzonen von Öffnungen entfallen: ${weg.join(", ")}`);
  return { werkzeuge, anzahl, entfallen, flaeche: b * l.laenge + (b * b) / 4, deckelFlaeche: b * l.deckelLaenge };
}
const SEITEN_ORDNUNG: readonly Seite[] = ["vorne", "hinten", "links", "rechts", "deckel"];

// ── Platine ───────────────────────────────────────────────────────────────────────────────────────────────

const dreh = (p: P2, grad: 0 | 90): P2 => (grad === 90 ? [-p[1], p[0]] : p);

// innenMax: so weit ragen Werkzeuge und Wulste der Seitenwände in den Innenraum – Säulen bleiben davon frei
function saeulenPlanen(m: GehaeuseMasse, innenMax: number): { ok: true; saeulen: SaeulenPlan | null } | { ok: false; fehler: string; feld: string } {
  const pl = m.platine;
  if (!pl) return { ok: true, saeulen: null };
  const [mx, my] = pl.mitte;
  const mitten = lochMitten(pl.lochbild, pl.lochMitte).map((p) => dreh(p, pl.drehung)).map(([x, y]) => [r6(mx + x), r6(my + y)] as P2);
  const [ux, uy] = dreh(pl.umriss, pl.drehung).map(Math.abs);
  // Sperrumriss (§4.6): Platine + 0,5, Ecken R 3,5 = Kern-Rechteck ⊕ Kreis R 3,5
  const R = SPERR_ECKE;
  const hx = ux / 2 + SPERR_ZUGABE - R, hy = uy / 2 + SPERR_ZUGABE - R;
  const kern: Bereich = { u0: mx - hx, u1: mx + hx, z0: my - hy, z1: my + hy };
  const name = pl.daten ? pl.daten.name : "Platine";
  // Wände: der ganze Sperrumriss im Innenraum
  if (kern.u0 - R < -m.bi / 2 - 1e-9 || kern.u1 + R > m.bi / 2 + 1e-9 || kern.z0 - R < -m.ti / 2 - 1e-9 || kern.z1 + R > m.ti / 2 + 1e-9) {
    const wo = kern.u0 - R < -m.bi / 2 ? "links" : kern.u1 + R > m.bi / 2 ? "rechts" : kern.z0 - R < -m.ti / 2 ? "vorne" : "hinten";
    return { ok: false, fehler: `${name} stößt an die Wand ${wo} (Umriss ${mm(ux)} × ${mm(uy)} + ${mm(SPERR_ZUGABE)} je Seite)`, feld: "platineX" };
  }
  for (const [j, c] of m.dom.mitten.entries()) {
    if (punktAbstand(kern, c) < R + m.dom.r - 1e-9) return { ok: false, fehler: `${name} kollidiert mit Dom ${ECKEN_NAMEN[j]}`, feld: "lochbild" };
    const zw = zwickel(m, j, 0, 1) as Primitiv & { art: "quader" };
    const zb: Bereich = { u0: zw.ecke[0], u1: zw.ecke[0] + zw.groesse[0], z0: zw.ecke[1], z1: zw.ecke[1] + zw.groesse[1] };
    if (bereichAbstand(kern, zb) < R - 1e-9) return { ok: false, fehler: `${name} kollidiert mit Dom ${ECKEN_NAMEN[j]} (Zwickel)`, feld: "lochbild" };
  }
  // Säulen: kein Berühren von Dom, Zwickel und Wand (Boolean ohne Tangenten, §1.3 Nr. 10)
  const rs = pl.saeuleD / 2;
  for (const [i, p] of mitten.entries()) {
    const wer = `Säule ${i + 1}`;
    const frei = rs + innenMax + KANTE_SICHER;
    if (Math.abs(p[0]) + frei > m.bi / 2 + 1e-9 || Math.abs(p[1]) + frei > m.ti / 2 + 1e-9) return { ok: false, fehler: `${wer} zu nah an der Wand (Mitte mindestens ${mm(frei)} von der Innenwand)`, feld: "platineX" };
    for (const [j, c] of m.dom.mitten.entries()) {
      if (Math.hypot(p[0] - c[0], p[1] - c[1]) < rs + m.dom.r + KANTE_SICHER - 1e-9) return { ok: false, fehler: `${wer} kollidiert mit Dom ${ECKEN_NAMEN[j]}`, feld: "lochbild" };
    }
  }
  // Säulen untereinander: ohne Überlappung und mit Mindestwand zwischen den Säulen (Einsatzlöcher, ruthex ≥ 1,6)
  for (let i = 0; i < mitten.length; i++)
    for (let j = i + 1; j < mitten.length; j++) {
      const d = Math.hypot(mitten[i][0] - mitten[j][0], mitten[i][1] - mitten[j][1]);
      const min = 2 * rs + m.minWand;
      if (d < min - 1e-9) return { ok: false, fehler: `Säulen ${i + 1} und ${j + 1} zu eng (Abstand ${mm(d)} < ${mm(min)} = 2 Säulen + Mindestwand)`, feld: "lochB" };
    }
  const z0 = r6(m.b - VERSENKT);
  const oben = r6(m.b + pl.saeuleH);
  const anbauten: Primitiv[] = [];
  for (const [x, y] of mitten) {
    anbauten.push({ art: "zylinder", basis: [x, y, z0], achse: Z, radius: r6(rs), hoehe: r6(oben - pl.bund - z0) });
    if (pl.bund) anbauten.push({ art: "zylinder", basis: [x, y, r6(oben - pl.bund - VERSENKT)], achse: Z, radius: r6(pl.auflage! / 2), hoehe: r6(pl.bund + VERSENKT) });
  }
  const loecher: Loch[] = mitten.map((mitte) => {
    const sys = lochSystem([mitte[0], mitte[1], oben], Z, { oben: Z }); // von oben: aZ = −1
    let segmente: Segment[];
    if (pl.bund) {
      // Durchgang im Bund, Einsatz 1,0 tiefer, darunter der Schaft bis zur Lochtiefe (§3 „Auflage-Ø“)
      const e = pl.loch.einsatz!;
      const rd = pl.loch.schaft.d / 2;
      segmente = [
        { form: "zylinder", r: rd, von: -U, bis: r6(pl.bund + SCHAFT_IN_TASCHE), rolle: "schaft" },
        { form: "zylinder", r: e.d / 2, von: pl.bund, bis: r6(pl.bund + e.tiefe), rolle: "einsatz" },
        ...(pl.lochTiefe > pl.bund + e.tiefe + 1e-6 ? [{ form: "zylinder" as const, r: rd, von: r6(pl.bund + e.tiefe - SCHAFT_IN_TASCHE), bis: pl.lochTiefe, rolle: "schaft" as const }] : []),
      ];
    } else segmente = lochAufbau(pl.loch, { T: pl.lochTiefe, durch: false, aZ: sys.aZ }).segmente;
    return { mitte, segmente, werkzeuge: lochWerkzeuge(segmente, sys) };
  });
  return { ok: true, saeulen: { mitten, anbauten, loecher, sperr: { kern, radius: R } } };
}

// ── Plan ──────────────────────────────────────────────────────────────────────────────────────────────────

// Regel 4 (§4.0): aufeinanderfolgende Punkte mit Abstand < 1e-4 fallen weg, ein Baustein ohne Fläche (< 1e-6 mm²)
// entfällt mit Hinweis. Beide Kerne bauen danach gleich (eine Polylinie mit doppeltem Punkt wirft auf WASM).
export const PUNKT_ABSTAND = 1e-4;
export const FLAECHE_MIN = 1e-6;
export const HINWEIS_OHNE_FLAECHE = "Baustein ohne Fläche entfällt – z. B. Dach trifft Fensterboden oder Tropfenkappe ≥ Spitze";
export function profilBereinigen(w: ProfilWerkzeug): ProfilWerkzeug | null {
  const behalten = w.stuecke.filter((s) => s.art !== "linie" || Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) >= PUNKT_ABSTAND);
  if (!behalten.length || !(w.hoehe >= FLAECHE_MIN)) return null;
  let stuecke = behalten;
  if (behalten.length !== w.stuecke.length) {
    // Der Kern verlangt gemeinsame Endpunkte (regionen): geschlossen beginnt jedes Stück dort, wo das vorige endet
    stuecke = behalten.map((s, i): Stueck => {
      const vorher = behalten[(i + behalten.length - 1) % behalten.length];
      return s.art === "linie" ? linie(vorher.b, s.b) : bogen(vorher.b, s.m, s.b);
    });
  }
  if (!(Math.abs(profilFlaeche(stuecke)) >= FLAECHE_MIN)) return null;
  return { ...w, stuecke };
}
function bereinigeListe(liste: readonly GehWerkzeug[], hinweise: string[]): GehWerkzeug[] {
  return liste.flatMap((w): GehWerkzeug[] => {
    if (w.art !== "profil") return [w];
    const b = profilBereinigen(w);
    if (b) return [b];
    if (!hinweise.includes(HINWEIS_OHNE_FLAECHE)) hinweise.push(HINWEIS_OHNE_FLAECHE);
    return [];
  });
}
function bereinigePlan(pl: GehaeusePlan, hinweise: string[]): void {
  pl.boden.werkzeuge = bereinigeListe(pl.boden.werkzeuge, hinweise);
  pl.boden.wuelste = bereinigeListe(pl.boden.wuelste, hinweise);
  pl.deckel.werkzeuge = bereinigeListe(pl.deckel.werkzeuge, hinweise);
}

export function gehaeusePlan(p: GehaeuseParameter): PlanErgebnis<GehaeusePlan> {
  const a = masseAbleiten(p);
  if (!a.ok) return a;
  const m = a.masse;
  const hinweise = [...a.hinweise];
  const { bi, ti, ba, ta, hb, b, d, f, s, tl, ra, ri, fb } = m;

  // Öffnungen
  let liste: OeffnungEintrag[];
  try {
    liste = oeffnungenVon(p);
  } catch (e) {
    return { ok: false, fehler: e instanceof Error ? e.message : String(e), feld: "oeffnungen" };
  }
  const op = oeffnungenPlanen({ m }, liste);
  if (!op.ok) return { ok: false, fehler: op.fehler, feld: "oeffnungen" };
  const oeffnungen = op.oeffnungen;
  for (const x of oeffnungen) for (const h of x.hinweise) if (!hinweise.includes(h)) hinweise.push(h);
  const schlitze = schlitzePlanen(m, oeffnungen, hinweise);
  const innenMax = Math.max(U + EINS_PLUS, ...oeffnungen.filter((x) => x.eintrag.seite !== "deckel").map((x) => x.innen));
  const sp = saeulenPlanen(m, innenMax);
  if (!sp.ok) return { ok: false, fehler: sp.fehler, feld: sp.feld };
  const saeulen = sp.saeulen;

  // Boden
  const aussen = rq(0, ba, ta, ra, hb);
  const innen = rq(b, bi, ti, ri, hb - b + UEBERSTAND);
  const anbauten: Primitiv[] = [];
  for (const [x, y] of m.dom.mitten) anbauten.push({ art: "zylinder", basis: [x, y, r6(b - VERSENKT)], achse: Z, radius: m.dom.r, hoehe: r6(hb - b + VERSENKT) });
  for (let i = 0; i < 4; i++) anbauten.push(zwickel(m, i, r6(b - VERSENKT), hb));
  if (saeulen) anbauten.push(...saeulen.anbauten);
  const domLoch = (mitte: [number, number]): Loch => {
    const sys = lochSystem([mitte[0], mitte[1], hb], Z, { oben: Z }); // von oben gebohrt: aZ = −1
    const aufbau = lochAufbau(m.domLoch.masse, { T: m.domLoch.tiefe, durch: false, aZ: sys.aZ });
    return { mitte, segmente: aufbau.segmente, werkzeuge: lochWerkzeuge(aufbau.segmente, sys) };
  };
  const seite = (x: OeffnungPlan) => x.eintrag.seite !== "deckel";
  const bodenWerkzeuge: GehWerkzeug[] = [
    ...oeffnungen.filter(seite).flatMap((x) => x.werkzeuge),
    ...(schlitze?.werkzeuge.filter((w) => w.art === "profil") ?? []),
    ...(saeulen?.loecher.flatMap((l) => l.werkzeuge) ?? []),
  ];

  // Deckel (Einbaulage); Oberseite z = Hb + d, beim Druck unten
  const platte = rq(hb, ba, ta, ra, d);
  const ro = radius(ri - s);
  const randAussen = rq(r6(hb - f), bi - 2 * s, ti - 2 * s, ro, f + VERSENKT);
  const randInnen = rq(r6(hb - f - UEBERSTAND), bi - 2 * s - 2 * tl, ti - 2 * s - 2 * tl, radius(ro - tl), f + VERSENKT + 2 * UEBERSTAND);
  const zu0 = r6(hb - f - UEBERSTAND), zu1 = r6(hb + VERSENKT + UEBERSTAND);
  const ausklinkungen: Primitiv[] = [];
  for (const [x, y] of m.dom.mitten) ausklinkungen.push({ art: "zylinder", basis: [x, y, zu0], achse: Z, radius: r6(m.dom.r + s), hoehe: r6(zu1 - zu0) });
  for (let i = 0; i < 4; i++) ausklinkungen.push(zwickel(m, i, zu0, zu1, s));
  for (const x of oeffnungen) ausklinkungen.push(...x.randWerkzeuge);
  const deckelLoch = (mitte: [number, number]): Loch => {
    // Von der Oberseite ins Material, Druckrichtung des Deckels −Z: aZ = +1 (Senkung zeigt beim Druck nach unten)
    const sys = lochSystem([mitte[0], mitte[1], r6(hb + d)], Z, { oben: [0, 0, -1] });
    const aufbau = lochAufbau(m.deckelLoch.masse, { T: d, durch: true, aZ: sys.aZ });
    return { mitte, segmente: aufbau.segmente, werkzeuge: lochWerkzeuge(aufbau.segmente, sys) };
  };
  const deckelWerkzeuge: GehWerkzeug[] = [...oeffnungen.filter((x) => !seite(x)).flatMap((x) => x.werkzeuge), ...(schlitze?.werkzeuge.filter((w) => w.art === "quader") ?? [])];

  // Ablage (§4.5, F13 ohne Bett): Boden links, Deckel umgedreht rechts daneben, das Paar mittig um den Ursprung
  const an = paarAnordnen(ba);
  const druck = umgedreht(an.delta[0], an.delta[1], r6(hb + d));

  const plan: GehaeusePlan = {
    masse: m,
    boden: { aussen, fase: fb, innen, anbauten, wuelste: oeffnungen.flatMap((x) => x.anbauten), loecher: m.dom.mitten.map(domLoch), werkzeuge: bodenWerkzeuge },
    deckel: { platte, fase: fb, randAussen, randInnen, ausklinkungen, loecher: m.dom.mitten.map(deckelLoch), werkzeuge: deckelWerkzeuge, druck },
    oeffnungen,
    schlitze,
    saeulen,
    anordnung: an.anordnung,
    lage: an.lage,
    soll: sollLeer(),
  };
  bereinigePlan(plan, hinweise);
  plan.soll = sollVolumen(plan);
  // Volumen statt Gewicht (F13 §D2): analytisches Soll der beiden Teile in cm³
  const cm3 = (v: number) => mm(Math.round(v / 100) / 10);
  const info: InfoZeile[] = [
    ...a.info,
    ...planInfo(plan),
    { name: "Volumen", wert: `Boden ${cm3(plan.soll.boden)} cm³ · Deckel ${cm3(plan.soll.deckel)} cm³` },
    { name: "Lage", wert: lageText(an.lage, ABLAGE_ABSTAND) },
  ];
  return { ok: true, plan, info, hinweise };
}

// Abstand zwischen Boden und Deckel (Startwert ablage.abstand)
export const ABLAGE_ABSTAND = STARTWERTE.ablage.abstand;
// Paar (Boden, Deckel): Δ des Deckels relativ zum Boden und Platzierung O des Paars – nebeneinander, mittig um den
// Ursprung (wie früher auf einem großen Bett)
function paarAnordnen(ba: number): { anordnung: Matrix4; delta: [number, number]; lage: Lage } {
  const delta: [number, number] = [r6(ba + ABLAGE_ABSTAND), 0];
  return { anordnung: verschiebung([r6(-delta[0] / 2), 0, 0]), delta, lage: "nebeneinander" };
}

function planInfo(pl: GehaeusePlan): InfoZeile[] {
  const z: InfoZeile[] = [];
  const o = pl.oeffnungen;
  z.push({ name: "Öffnungen", wert: o.length ? `${o.length} von 24` : "keine (Abschnitt Öffnungen: Typ und Seite wählen, „Neu“)" });
  for (const x of o) {
    const e = x.eintrag;
    z.push({ name: `  ${x.nr}`, wert: `${x.name} · u ${mm(e.u)}${e.v !== undefined ? ` v ${mm(e.v)}` : ""} · ${x.info}` });
  }
  const s = pl.schlitze;
  if (s) {
    const l = pl.masse.lueftung!;
    const teile = SEITEN_ORDNUNG.filter((x) => s.anzahl[x] > 0).map((x) => `${s.anzahl[x]} ${SEITEN_NAMEN[x]}`);
    const mass = l.seiten ? `${mm(l.breite)} × ${mm(l.laenge)} + Dach` : `${mm(l.breite)} × ${mm(l.deckelLaenge)}`;
    z.push({ name: "Lüftung", wert: `${teile.join(" · ") || "keine Schlitze"} · Schlitz ${mass} · Steg ${mm(l.steg)}` });
  }
  return z;
}

function lageText(lage: Lage, abstand: number): string {
  if (lage === "nebeneinander") return `Boden + Deckel umgedreht rechts daneben (Abstand ${mm(abstand)})`;
  if (lage === "hintereinander") return `Boden + Deckel umgedreht dahinter (Abstand ${mm(abstand)})`;
  return "Deckel einzeln";
}

// ── Soll-Volumen (analytisch) ─────────────────────────────────────────────────────────────────────────────

const A = (w: number, t: number, r: number) => rundrechteckFlaeche({ breite: w, tiefe: t, radius: r });

// 45°-Fase fb an der unteren (oberen) Kantenschleife eines Rundquaders: mit Radius ≥ fb läuft das Dreieck (fb²/2) glatt
// um (Pappus, Schwerpunkt fb/3 innen: ΔV = fb²/2 · (U − 2π·fb/3)); ohne Radius treffen sich die Fasen auf Gehrung
// (je Ecke fb³/3 doppelt gezählt)
export function faseVolumen(w: number, t: number, r: number, fb: number): number {
  if (!(fb > 0)) return 0;
  if (r > 0) return ((fb * fb) / 2) * (rundrechteckUmfang({ breite: w, tiefe: t, radius: r }) - (2 * Math.PI * fb) / 3);
  return ((fb * fb) / 2) * 2 * (w + t) - (4 * fb * fb * fb) / 3;
}

// Kreissegment der Höhe h in einem Kreis mit Radius r
const segment = (r: number, h: number) => r * r * Math.acos((r - h) / r) - (r - h) * Math.sqrt(2 * r * h - h * h);

// Fläche {0 ≤ u ≤ c, 0 ≤ v ≤ c, u² + v² ≤ R²} für c < R ≤ √2·c
function viertelQuadrat(c: number, R: number): number {
  const u1 = Math.sqrt(R * R - c * c);
  return c * u1 + ((R * R) / 2) * (Math.asin(c / R) - Math.asin(u1 / R));
}

// Zuwachs je Ecke (Grundfläche im Innenraum) durch Dom (Kreis um (c, c), R = c + 0,5, reicht 0,5 in beide Wände) und
// Zwickel ([−z, c]²): Kreis im Viertel = πR² − 2 Segmente; Quader im Viertel = c²; Überlappung = viertelQuadrat;
// die Eckrundung (ri² − πri²/4) ist Wand, nicht Innenraum.
export function eckFlaeche(m: Pick<GehaeuseMasse, "dom" | "ri">): number {
  const R = m.dom.r, c = m.dom.c;
  return Math.PI * R * R - 2 * segment(R, R - c) + c * c - viertelQuadrat(c, R) - (1 - Math.PI / 4) * m.ri * m.ri;
}

// Vom Zentrierrand weggenommene Ringfläche je Ecke: der Ring im Ecken-Quadrat bis c + s (Ausklink-Quader) plus die zwei
// Streifen dahinter, die der Kreis Ø D + 2s noch abschneidet: ∫ (√(ρ² − u²) − s) über u = c − X, X ∈ [s, s + tl]
export function ausklinkFlaeche(m: Pick<GehaeuseMasse, "dom" | "ri" | "s" | "tl">): number {
  const { s, tl } = m, c = m.dom.c, rho = m.dom.r + s;
  const L = c + s;
  const ro = radius(m.ri - s), rn = radius(ro - tl);
  const ecke = 1 - Math.PI / 4;
  const imQuadrat = (L - s) ** 2 - ecke * ro * ro - ((L - s - tl) ** 2 - ecke * rn * rn);
  const F = (u: number) => (u / 2) * Math.sqrt(rho * rho - u * u) + ((rho * rho) / 2) * Math.asin(u / rho);
  const streifen = F(c - s) - F(c - s - tl) - s * tl;
  return imQuadrat + 2 * streifen;
}

// Volumen der Vereinigung koaxialer Segmente (Zylinder, Kegel) zwischen t = 0 und t = T: ∫ π·r_max(t)² dt, stückweise
// exakt (Schnittpunkte der Radiusgeraden sind Stützstellen)
export function lochVolumen(segmente: readonly Segment[], T: number): number {
  const lin = segmente.map((s) => {
    if (s.form === "zylinder") return { von: s.von, bis: s.bis, a: s.r, k: 0 };
    if (s.form === "kegel") return { von: s.von, bis: s.bis, a: s.r1 - ((s.r2 - s.r1) / (s.bis - s.von)) * s.von, k: (s.r2 - s.r1) / (s.bis - s.von) };
    throw new Error(`Lochform ${s.form} hat kein Radiusprofil`);
  });
  const stellen = new Set<number>([0, T]);
  for (const x of lin) for (const t of [x.von, x.bis]) if (t > 0 && t < T) stellen.add(t);
  for (let i = 0; i < lin.length; i++)
    for (let j = i + 1; j < lin.length; j++) {
      if (lin[i].k === lin[j].k) continue;
      const t = (lin[j].a - lin[i].a) / (lin[i].k - lin[j].k);
      if (t > 0 && t < T) stellen.add(t);
    }
  const ts = [...stellen].sort((x, y) => x - y);
  let v = 0;
  for (let i = 0; i + 1 < ts.length; i++) {
    const [t0, t1] = [ts[i], ts[i + 1]];
    const mitte = (t0 + t1) / 2;
    let beste: (typeof lin)[number] | null = null;
    for (const x of lin) if (x.von <= mitte && mitte <= x.bis && (!beste || x.a + x.k * mitte > beste.a + beste.k * mitte)) beste = x;
    if (!beste) continue;
    const { a, k } = beste;
    v += k === 0 ? Math.PI * a * a * (t1 - t0) : (Math.PI * ((a + k * t1) ** 3 - (a + k * t0) ** 3)) / (3 * k);
  }
  return v;
}

const sollLeer = (): GehaeuseSoll => ({
  schale: 0, bodenfase: 0, anbauten: 0, domLoch: 0, oeffnungen: 0, wuelste: 0, schlitze: 0, saeulen: 0, saeulenLoch: 0, boden: 0,
  platte: 0, rand: 0, ausklinkung: 0, deckelLoch: 0, deckelOeffnungen: 0, deckelSchlitze: 0, deckel: 0,
});

export function sollVolumen(pl: Omit<GehaeusePlan, "soll">): GehaeuseSoll {
  const m = pl.masse;
  const schale = A(m.ba, m.ta, m.ra) * m.hb - A(m.bi, m.ti, m.ri) * (m.hb - m.b);
  const bodenfase = faseVolumen(m.ba, m.ta, m.ra, m.fb);
  const anbauten = 4 * (m.hb - m.b) * eckFlaeche(m);
  const domLoch = lochVolumen(pl.boden.loecher[0].segmente, m.domLoch.tiefe);
  const seite = pl.oeffnungen.filter((o) => o.eintrag.seite !== "deckel");
  const oben = pl.oeffnungen.filter((o) => o.eintrag.seite === "deckel");
  const oeffnungen = seite.reduce((s, o) => s + o.soll.ab, 0);
  const wuelste = seite.reduce((s, o) => s + o.soll.an, 0);
  const sl = pl.schlitze;
  const nSeiten = sl ? WAENDE.reduce((s, w) => s + sl.anzahl[w], 0) : 0;
  const schlitze = sl ? nSeiten * sl.flaeche * m.w : 0;
  const pla = m.platine;
  const sa = pl.saeulen;
  const saeulen = pla && sa ? 4 * (Math.PI * (pla.saeuleD / 2) ** 2 * (pla.saeuleH - pla.bund) + (pla.bund ? Math.PI * (pla.auflage! / 2) ** 2 * pla.bund : 0)) : 0;
  const saeulenLoch = pla && sa ? lochVolumen(sa.loecher[0].segmente, pla.lochTiefe) : 0;
  const boden = schale - bodenfase + anbauten - 4 * domLoch + wuelste - oeffnungen - schlitze + saeulen - 4 * saeulenLoch;
  const platte = A(m.ba, m.ta, m.ra) * m.d - bodenfase;
  const ro = radius(m.ri - m.s);
  const ring = A(m.bi - 2 * m.s, m.ti - 2 * m.s, ro) - A(m.bi - 2 * m.s - 2 * m.tl, m.ti - 2 * m.s - 2 * m.tl, radius(ro - m.tl));
  const ausklinkung = m.f * ausklinkFlaeche(m);
  const kerben = pl.oeffnungen.reduce((s, o) => s + o.soll.rand, 0);
  const rand = m.f * ring - 4 * ausklinkung - kerben;
  const deckelLoch = lochVolumen(pl.deckel.loecher[0].segmente, m.d);
  const deckelOeffnungen = oben.reduce((s, o) => s + o.soll.ab, 0);
  const deckelSchlitze = sl ? sl.anzahl.deckel * sl.deckelFlaeche * m.d : 0;
  const deckel = platte + rand - 4 * deckelLoch - deckelOeffnungen - deckelSchlitze;
  return { schale, bodenfase, anbauten, domLoch, oeffnungen, wuelste, schlitze, saeulen, saeulenLoch, boden, platte, rand, ausklinkung, deckelLoch, deckelOeffnungen, deckelSchlitze, deckel };
}

// ── Skript-Hilfe (§1.3 Nr. 6, §5.2) – rein, damit befehle/skript.ts sie ohne Kreisimport einbinden kann ──────

// Erwartung eines Beispiels mit den Startwerten (F13): Volumen beider Teile (analytisches Soll des Plans) und Hülle in
// der Welt (beide Teile stehen an der Platzierung O, der Deckel trägt seine Anordnung im Körper)
export function beispielErwartet(abweichung: Partial<GehaeuseParameter>) {
  const r = gehaeusePlan({ ...gehaeuseVorgaben(), ...abweichung });
  if (!r.ok) throw new Error(`Gehäuse-Beispiel: ${r.fehler}`);
  const { masse: m, anordnung: o, deckel } = r.plan;
  const ox = o[12], oy = o[13];
  const dx = deckel.druck[12], dy = deckel.druck[13];
  const min: Vec3 = [r6(ox - m.ba / 2), r6(oy - m.ta / 2), 0];
  const max: Vec3 = [r6(ox + dx + m.ba / 2), r6(oy + dy + m.ta / 2), r6(Math.max(m.hb, m.d + m.f))];
  return { volumen: r6(r.plan.soll.boden + r.plan.soll.deckel), min, max, plan: r.plan };
}

// Beispiel 2: Louis' Abnahme-Gehäuse (F5 §11.2) – ST-M16 hinten, 2 × Thonkiconn + Poti 9 vorne, Rechteck 10 × 5 links
// (USB-C), Seitenlüftung, Pi-Lochbild
export const BEISPIEL_OEFFNUNGEN: OeffnungEintrag[] = [
  { typ: "verschraubung", seite: "hinten", u: 0, v: 18, teil: "M16" },
  { typ: "einbauteil", seite: "vorne", u: -30, v: 18, teil: "klinke" },
  { typ: "einbauteil", seite: "vorne", u: -12, v: 18, teil: "klinke" },
  { typ: "einbauteil", seite: "vorne", u: 20, v: 18, teil: "poti9" },
  { typ: "rechteck", seite: "links", u: 0, v: 10, b: 10, h: 5 },
];
const B1 = beispielErwartet({ breite: 110, tiefe: 70 }); // ≠ Vorgabe: gleiche Werte nähme der Rahmen als Enter (anlegen)
const B2 = beispielErwartet({ breite: 110, tiefe: 70, lueftung: "seiten", lochbild: "pi", oeffnungen: oeffnungenText(BEISPIEL_OEFFNUNGEN) });
const textMasse = (m: GehaeuseMasse) => `${mm(m.bi)} × ${mm(m.ti)} × ${mm(m.hi)}`;

export const GEHAEUSE_SKRIPT: SkriptHilfe = {
  ablauf: [
    "Eine Frage in Schleife: „B T H“ (Innenmaße, mm) mit Enter übernehmen, Optionen mit „gruppe=wert“, Seitenfelder mit „feld=wert“; „fertig“ legt Boden und Deckel an",
    "Öffnungen: die ganze Liste als JSON in „oeffnungen={…}“ – oder Typ/Seite/u/v/d/ob/oh setzen (ändert die zuletzt gesetzte Öffnung) und „oeffnung=neu“ (Kopie daneben) bzw. „oeffnung=weg“",
  ],
  hinweise: [
    "Gruppen: massbezug=innen|aussen, schraube=M2.5|M3|M4, befestigung=einschmelz|eindrehen, kopf=senk|zylinder, lueftung=aus|seiten|deckel|beide, lochbild=aus|eigen|pi, gewinde=M2.5|M3, drehung=0|90",
    "Felder: wand, boden, eckradius, deckel, randhoehe, restboden, schlitzBreite, schlitzSteg, schlitzLaenge, lochB, lochT, saeule, platineX, platineY (mm) – wand/deckel/restboden/schlitzSteg/schlitzLaenge = 0 heißt automatisch; Passung: spiel (je Seite, 0,2), bodenfase (0,4, 0 = aus); Zugaben: zugabeLoch 0,2 · zugabeKopf 0,25 · zugabeEinschmelz 0,1 · zugabeKernloch 0",
    "Öffnung: {\"typ\": rund|verschraubung|einbauteil|kerbe|rechteck, \"seite\": vorne|hinten|links|rechts|deckel, \"u\": längs der Wand von außen gesehen nach rechts (0 = Mitte; Deckel: x), \"v\": Höhe der Mitte über dem Innenboden (Deckel: y), rund/kerbe \"d\", rechteck \"b\"/\"h\", verschraubung \"teil\": M12|M16|M20, einbauteil \"teil\": klinke|poti9|poti16|drehgeber|led3|led5|kipp|taster6|taster12}; Liste {\"liste\": […], \"v\": 1}",
    "Ergebnis: zwei Körper „Boden“ und „Deckel“ in einer Gruppe, in Drucklage – der Deckel liegt umgedreht rechts daneben (Abstand 6), das Paar mittig um den Ursprung",
    "Später ändern: erzeuger.setzen {id, parameter} an Boden oder Deckel – beide rechnen in einem Schritt mit",
    "Nicht genannte Werte kommen aus „zuletzt benutzt“ bzw. den Vorgaben – für feste Ergebnisse alles setzen",
  ],
  beispiele: [
    {
      antworten: ["110 70 40", "fertig"],
      ergebnis: `Gehäuse ${textMasse(B1.plan.masse)} innen, 4 × ${groesseText(B1.plan.masse.schraube.groesse)} × ${B1.plan.masse.schraube.laenge} Senkkopf in Einschmelzmuttern`,
      erwartet: { neu: 2, volumen: B1.volumen, min: B1.min, max: B1.max },
    },
    {
      antworten: ["110 70 40", "lueftung=seiten", "lochbild=pi", `oeffnungen=${oeffnungenText(BEISPIEL_OEFFNUNGEN)}`, "fertig"],
      ergebnis: `Gehäuse ${textMasse(B2.plan.masse)} innen mit Seitenlüftung, Pi-Säulen, ST-M16 hinten, 2 Klinken + Poti vorne, USB-C links`,
      erwartet: { neu: 2, volumen: B2.volumen, min: B2.min, max: B2.max },
    },
  ],
};
