// Werkzeugkörper einer Bohrung als Segmente entlang der Lochachse – rein, ohne Kern.
// Lochsystem: Ursprung auf der angeklickten Fläche, Achse = −Normale (ins Material), u = Szenen-Z senkrecht
// zur Achse projiziert („oben“ = Druckrichtung, dorthin zeigen Tropfenspitze und Sechskant-Ecke), v = Achse × u.
// t ist der Abstand entlang der Achse; t < 0 liegt vor der Fläche (Überstand, damit keine Werkzeugfläche
// genau in einer Fläche des Ziels liegt). Druckhilfen: Tropfenform bei Achsen flacher als 45°, Opferschicht
// unter flachen Taschen, die zum Bett zeigen. Aus den Segmenten werden Kern-taugliche Werkzeuge
// im Koordinatensystem des Lochsystems: Welt oder – nach systemAbbilden(sys, starrInvers(M)) – Körper-lokal.

import { KOPF_TYPEN, type LochMasse, type LochTyp, zahl as mm } from "../daten/normteile.ts";
import type { Ebene, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { anwenden, einheit, kreuz, laenge, mal, minus, plus, punkt } from "./mathe.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { tr } from "../sprache/sprache.ts";

// Die Werkstatt behält ihr Wort („Flächennormale“), „Geführt“ sagt es in Alltagssprache (befehle/fassung.ts) – der
// Wächter für die Alltagssprache liest diese Konstante nicht
const WERKSTATT_TEXTE = { ohneRichtung: tr("Die Flächennormale ist 0") } as const;

export const UEBERSTAND = 0.5; // mm vor der Fläche bzw. hinter dem Austritt
export const NEIGUNG_TROPFEN = Math.SQRT1_2; // |a·Z| < 0,707: Achse flacher als 45° → Decke hängt über → Tropfen
export const BETT_SCHWELLE = 0.7; // Taschenöffnung·Z < −0,7: Tasche zeigt zum Bett → Opferschicht
export const OPFERSCHICHT_STANDARD = 0.2; // ohne eigene Angabe der Zugabe (Startwert zugabe.opferschicht)
// Der Schaft hinter einem Einsatz beginnt so weit vor dem Taschengrund: keine deckungsgleichen Flächen, und
// ein Schaft, der breiter als das Einsatzloch ist (M8 lose: 10,2 gegen 9,7), weitet die Tasche nicht auf.
// Liegt unter dem Einsatz (Tasche = Länge + 0,8), stört ihn also nicht.
export const SCHAFT_IN_TASCHE = 0.2;
const SENKRECHT = 0.999; // |a·Z| darüber: „oben“ steht (fast) auf der Achse, u kommt aus der Vorgabe

export class BohrFehler extends Error {
  code = "ungueltige_eingabe" as const;
  constructor(text: string) {
    super(text);
    this.name = "BohrFehler";
  }
}

export type Rolle = "schaft" | "kopf" | "mutter" | "einsatz" | "fase";
// von < bis entlang der Achse. kegel: r1 bei von, r2 bei bis. sechskant: drehung = Winkel der ersten Ecke
// von u nach v (0 = Ecke oben). tropfen: Kreis mit Spitze in +u (r·√2), Flanken unter 45°.
export type Segment =
  | { form: "zylinder"; r: number; von: number; bis: number; rolle: Rolle }
  | { form: "kegel"; r1: number; r2: number; von: number; bis: number; rolle: Rolle }
  | { form: "sechskant"; sw: number; von: number; bis: number; drehung: number; rolle: Rolle }
  | { form: "tropfen"; r: number; von: number; bis: number; rolle: Rolle };

// ── Querschnitte (2D in u/v) ───────────────────────────────────────────────
export type Punkt2 = [number, number];

// Umkreis R = sw/√3, Ecke k bei drehung + k·60°
export function sechseckPunkte(sw: number, drehung = 0): Punkt2[] {
  const R = sw / Math.sqrt(3);
  return Array.from({ length: 6 }, (_, k) => {
    const w = drehung + (k * Math.PI) / 3;
    return [R * Math.cos(w), R * Math.sin(w)];
  });
}

// Exakter Umriss für den Kern: Bogen durch anfang–mitte–ende (unten herum) und zwei Geraden zur Spitze
export function tropfenUmriss(r: number) {
  const c = r * Math.SQRT1_2;
  return { spitze: [r * Math.SQRT2, 0] as Punkt2, anfang: [c, c] as Punkt2, mitte: [-r, 0] as Punkt2, ende: [c, -c] as Punkt2 };
}
// Vieleck gegen den Uhrzeigersinn: Spitze, Tangentenpunkt +45°, Bogen über 180° bis −45° (n Teilstücke)
export function tropfenPunkte(r: number, n = 48): Punkt2[] {
  const p: Punkt2[] = [[r * Math.SQRT2, 0]];
  for (let i = 0; i <= n; i++) {
    const w = Math.PI / 4 + (i / n) * 1.5 * Math.PI;
    p.push([r * Math.cos(w), r * Math.sin(w)]);
  }
  return p;
}

// Analytisch, im Lochmaß (mm³) – für Tests und Volumen-Erwartungen
export function segmentVolumen(s: Segment): number {
  const h = s.bis - s.von;
  switch (s.form) {
    case "zylinder":
      return Math.PI * s.r ** 2 * h;
    case "kegel":
      return ((Math.PI * h) / 3) * (s.r1 ** 2 + s.r1 * s.r2 + s.r2 ** 2);
    case "sechskant":
      return (Math.sqrt(3) / 2) * s.sw ** 2 * h;
    case "tropfen":
      return (0.75 * Math.PI + 1) * s.r ** 2 * h; // ¾-Kreis + Drachenviereck aus zwei rechtwinkligen Dreiecken r×r
  }
}

// An der Ebene t = T/2 spiegeln: [von, bis] → [T−bis, T−von], Kegelradien tauschen. Der Querschnitt bleibt.
export function spiegeln(s: Segment, T: number): Segment {
  const von = T - s.bis;
  const bis = T - s.von;
  return s.form === "kegel" ? { ...s, von, bis, r1: s.r2, r2: s.r1 } : { ...s, von, bis };
}

// ── Segmente einer Bohrung ─────────────────────────────────────────────────
export interface LochOptionen {
  T: number; // Tiefe ab Fläche: bei durch der Austritt (strahl.ts), sonst Sacklochtiefe – in mm
  durch: boolean;
  aZ: number; // Lochachse·Szenen-Z (Achse ins Material): −1 = von oben gebohrt, 0 = waagrecht, +1 = von unten
  seite?: "hier" | "gegenueber"; // wo Kopf, Mutter bzw. Einsatz sitzen (gegenüber nur bei durch)
  tropfen?: "auto" | "an" | "aus";
  opferschicht?: boolean; // Standard an: automatisch, wenn eine flache Tasche zum Bett zeigt
  ueberstand?: number; // vor dem Eintritt
  ueberstandAustritt?: number; // hinter dem Austritt (nur durch); strahl.durchgangsTiefe liefert einen passenden
}

export interface LochAufbau {
  segmente: Segment[];
  tropfen: boolean;
  opferschicht: boolean; // ob eine Schicht über/unter einer Tasche stehen bleibt
  hinweise: string[];
}

interface Tasche {
  name: string;
  tiefe: number; // ab ihrer Fläche
  flach: boolean; // flacher Absatz zum Schaft (Opferschicht nötig, wenn er zum Bett zeigt)
  schaftDanach: boolean; // folgt hinter der Tasche noch ein Schaft
  schaftAb?: number; // Schaft erst ab dieser Tiefe (sonst ab dem Überstand vor der Fläche)
  segmente: (ueNah: number, ueFern: number) => Segment[]; // gebaut am Eintritt; die Gegenseite wird gespiegelt
}

const istKopf = (t: LochTyp) => (KOPF_TYPEN as readonly LochTyp[]).includes(t);
const mutterTasche = (sw: number, tm: number): Tasche => ({
  name: tr("Mutterfalle"), tiefe: tm, flach: true, schaftDanach: true,
  segmente: (u) => [{ form: "sechskant", sw, von: -u, bis: tm, drehung: 0, rolle: "mutter" }], // Ecke oben: stützfrei bei waagrechter Achse
});

// Segmente aus den Lochmaßen (normteile.lochMasse) und der Lage. Wirft BohrFehler, wenn die Bohrung so
// nicht in die Wand passt (Tasche tiefer als die Wand, Gegenseite ohne Durchgang …).
export function lochAufbau(m: LochMasse, o: LochOptionen): LochAufbau {
  const { T, durch } = o;
  if (!(Number.isFinite(T) && T > 0)) throw new BohrFehler(tr("Die Lochtiefe muss größer als 0 sein"));
  if (!Number.isFinite(o.aZ)) throw new BohrFehler(tr("Die Lochachse fehlt"));
  const ue = o.ueberstand ?? UEBERSTAND;
  const ueA = durch ? (o.ueberstandAustritt ?? UEBERSTAND) : 0;
  if (!(ue > 0) || (durch && !(ueA > 0))) throw new BohrFehler(tr("Der Überstand muss größer als 0 sein"));
  const E = T + ueA; // Ende des Werkzeugs (bei Sackloch genau der flache Grund)
  const seite = o.seite ?? "hier";
  const tropfen = m.typ !== "gewinde" && (o.tropfen === "an" || ((o.tropfen ?? "auto") === "auto" && Math.abs(o.aZ) < NEIGUNG_TROPFEN));
  const schicht = m.opferschicht > 0 ? m.opferschicht : OPFERSCHICHT_STANDARD;
  const rs = m.schaft.d / 2;
  const hinweise: string[] = [];
  const rund = (r: number, von: number, bis: number, rolle: Rolle): Segment =>
    tropfen ? { form: "tropfen", r, von, bis, rolle } : { form: "zylinder", r, von, bis, rolle };
  // Einführfase höchstens bis zur halben Lochtiefe, sonst schnitte sie bei sehr flachen Sacklöchern tiefer als der Grund
  const f = Math.min(m.fase, T / 2);
  const fase = (r: number, ueNah: number): Segment[] =>
    f > 0 ? [{ form: "kegel", r1: r + f + ueNah, r2: r, von: -ueNah, bis: f, rolle: "fase" }] : [];

  // Taschen der Lochart: [Tasche, liegt auf der Gegenseite]
  const taschen: [Tasche, boolean][] = [];
  const gegen = seite === "gegenueber";
  if (m.kopf && istKopf(m.typ)) {
    const rk = m.kopf.d / 2;
    if (m.kopf.form === "kegel") {
      const h = rk - rs; // 90°: Radius nimmt um die Tiefe ab
      taschen.push([{ name: tr("Kegelsenkung"), tiefe: h, flach: false, schaftDanach: true, segmente: (u) => [{ form: "kegel", r1: rk + u, r2: rs, von: -u, bis: h, rolle: "kopf" }] }, gegen]);
    } else {
      const tk = m.kopf.tiefe;
      taschen.push([{ name: tr("Kopfsenkung"), tiefe: tk, flach: true, schaftDanach: true, segmente: (u) => [rund(rk, -u, tk, "kopf")] }, gegen]);
    }
    if (m.mutter) taschen.push([mutterTasche(m.mutter.sw, m.mutter.tiefe), !gegen]); // Mutter auf der anderen Seite als der Kopf
  } else if (m.typ === "mutter" && m.mutter) {
    taschen.push([mutterTasche(m.mutter.sw, m.mutter.tiefe), gegen]);
  } else if (m.typ === "einschmelz" && m.einsatz) {
    const { d, tiefe: te, laenge } = m.einsatz;
    if (T < laenge - 1e-9) throw new BohrFehler(tr`Die Wand (${mm(T)} mm) ist kürzer als der Einsatz (${mm(laenge)} mm)`);
    const durchgehend = T <= te + 1e-9; // Wand nur knapp so dick wie die Tasche: Einsatzloch über die ganze Tiefe
    const re = d / 2;
    taschen.push([
      {
        name: tr("Einsatz"), tiefe: durchgehend ? T : te, flach: true, schaftDanach: !durchgehend, schaftAb: te - SCHAFT_IN_TASCHE,
        segmente: (u, uFern) => [...fase(re, u), rund(re, -u, durchgehend ? T + uFern : te, "einsatz")],
      },
      gegen,
    ]);
  }
  if (taschen.some(([, g]) => g) && !durch) throw new BohrFehler(tr("Taschen auf der Gegenseite gehen nur bei einer durchgehenden Bohrung"));

  let von = -ue; // Schaft
  let bis = E;
  let opferVon = -Infinity;
  let opferBis = Infinity;
  let opfer = false;
  let schaft = true;
  let tiefenSumme = 0;
  let vorne = 0; // Grund der Tasche am Eintritt bzw. Austritt (für die Restwand dazwischen)
  let hinten = 0;
  const segmente: Segment[] = [];
  for (const [t, amAustritt] of taschen) {
    if (t.schaftDanach && t.tiefe >= T - 1e-9) throw new BohrFehler(tr`${t.name} (${mm(t.tiefe)} mm) ist so tief wie die Bohrung (${mm(T)} mm) oder tiefer`);
    tiefenSumme += t.tiefe;
    if (amAustritt) hinten = Math.max(hinten, t.tiefe);
    else vorne = Math.max(vorne, t.tiefe);
    const s = amAustritt ? t.segmente(ueA, ue).map((x) => spiegeln(x, T)) : t.segmente(ue, ueA);
    segmente.push(...s);
    schaft &&= t.schaftDanach;
    if (t.schaftAb !== undefined) {
      if (amAustritt) bis = Math.min(bis, T - t.schaftAb);
      else von = Math.max(von, t.schaftAb);
    }
    // Öffnung der Tasche: am Eintritt gegen die Achse (−a), am Austritt mit ihr (+a)
    const zumBett = amAustritt ? o.aZ < -BETT_SCHWELLE : o.aZ > BETT_SCHWELLE;
    if (t.flach && t.schaftDanach && zumBett && (o.opferschicht ?? true)) {
      opfer = true;
      if (amAustritt) opferBis = Math.min(opferBis, T - t.tiefe - schicht);
      else opferVon = Math.max(opferVon, t.tiefe + schicht);
    }
  }
  if (taschen.length > 1 && tiefenSumme >= T - 1e-9) throw new BohrFehler(tr`Kopf und Mutter brauchen zusammen mehr als die Wand (${mm(T)} mm)`);
  if (opfer) {
    // Zwischen Opferschicht und Gegenseite (Wand bzw. Grund der anderen Tasche) muss noch Schaft bleiben,
    // sonst ist die Restwand selbst dünner als eine Schicht
    const [ov, ob] = [Math.max(von, opferVon), Math.min(bis, opferBis)];
    if (Math.min(ob, T - hinten) - Math.max(ov, vorne) > 1e-6) [von, bis] = [ov, ob];
    else {
      opfer = false;
      hinweise.push(tr("Opferschicht weggelassen – die Wand unter der Tasche ist dünner als eine Schicht"));
    }
  }
  if (opfer) hinweise.push(tr`Opferschicht ${mm(schicht)} mm über der Tasche – nach dem Druck durchstechen`);
  if (schaft) {
    // Gewinde- und Kernlöcher bekommen die Einführfase am Eintritt, Taschen bringen ihre eigene mit
    if (taschen.length === 0) segmente.unshift(...fase(rs, ue));
    segmente.push(rund(rs, von, bis, "schaft"));
  }
  if (tropfen) hinweise.push(tr("Tropfenform, Spitze nach oben (Szenen-Z) – druckt ohne Stützen"));
  return { segmente, tropfen, opferschicht: opfer, hinweise };
}

export const lochSegmente = (m: LochMasse, o: LochOptionen): Segment[] => lochAufbau(m, o).segmente;

// ── Lochsystem und Transformation ─────────────────────────────────────────
export interface LochSystem {
  ursprung: Vec3; // Lochmitte auf der Fläche
  achse: Vec3; // Einheitsvektor ins Material (−Normale)
  u: Vec3; // „oben“ senkrecht zur Achse
  v: Vec3; // achse × u (nach einer Spiegelung bleibt das Dreibein, wie die Abbildung es macht)
  massstab: number; // Koordinateneinheiten je mm: 1 in der Welt, 1/s im Körper mit Skalierung s
  aZ: number; // achse·Szenen-Z, beim Abbilden unverändert (gilt für die Druckrichtung)
}

// Ebene aus Punkt und Normale samt Hilfsachsen. `oben` = Szenen-Z in denselben Koordinaten wie p;
// `x` = Vorgabe für u bei senkrechter Achse (z. B. xRichtung der Kern-Ebene), sonst Welt-X bzw. -Y.
export function lochSystem(p: Vec3, normale: Vec3, optionen: { oben?: Vec3; x?: Vec3 } = {}): LochSystem {
  const achse = einheit(mal(normale, -1));
  if (laenge(achse) === 0) throw new BohrFehler(inGefuehrt() ? tr("Die Fläche hat hier keine Richtung – eine andere Stelle anklicken") : WERKSTATT_TEXTE.ohneRichtung);
  const oben = einheit(optionen.oben ?? [0, 0, 1]);
  const aZ = punkt(achse, oben);
  const senkrecht = (w: Vec3) => einheit(minus(w, mal(achse, punkt(w, achse))));
  let u: Vec3 = Math.abs(aZ) < SENKRECHT ? senkrecht(oben) : [0, 0, 0];
  if (laenge(u) === 0 && optionen.x) u = senkrecht(optionen.x);
  if (laenge(u) < 0.5) u = senkrecht(Math.abs(achse[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  return { ursprung: [...p], achse, u, v: kreuz(achse, u), massstab: 1, aZ };
}

// Punkt in Lochkoordinaten (u, v, t in mm) → Koordinaten des Systems
export const lochPunkt = (s: LochSystem, u: number, v: number, t: number): Vec3 =>
  plus(s.ursprung, mal(plus(plus(mal(s.u, u), mal(s.v, v)), mal(s.achse, t)), s.massstab));
// Kern-Ebene quer zur Achse in Tiefe t
export const lochEbene = (s: LochSystem, t: number): Ebene => ({ ursprung: lochPunkt(s, 0, 0, t), normale: s.achse, xRichtung: s.u });

// Linearer Teil einer Matrix auf eine Richtung (ohne Verschiebung)
export const richtungAnwenden = (m: Matrix4, d: Vec3): Vec3 => [
  m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
  m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
  m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
];

// Ähnlichkeitsabbildung (starr, gespiegelt, gleichmäßig skaliert)? Dann Maßstab s und Spiegelung, sonst null.
export function aehnlichkeit(m: Matrix4): { s: number; gespiegelt: boolean } | null {
  if (m.length !== 16 || !m.every(Number.isFinite)) return null;
  if (Math.abs(m[3]) > 1e-9 || Math.abs(m[7]) > 1e-9 || Math.abs(m[11]) > 1e-9 || Math.abs(m[15] - 1) > 1e-9) return null;
  const sp: Vec3[] = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  const l = sp.map(laenge);
  const s = (l[0] + l[1] + l[2]) / 3;
  if (!(s > 1e-12)) return null;
  const tol = 1e-6;
  if (l.some((x) => Math.abs(x - s) > tol * s)) return null; // ungleichmäßig skaliert
  if (Math.abs(punkt(sp[0], sp[1])) > tol * s * s || Math.abs(punkt(sp[0], sp[2])) > tol * s * s || Math.abs(punkt(sp[1], sp[2])) > tol * s * s) return null; // geschert
  return { s, gespiegelt: punkt(kreuz(sp[0], sp[1]), sp[2]) < 0 };
}

// Inverse einer Ähnlichkeitsabbildung: L⁻¹ = Lᵀ/s², Verschiebung −L⁻¹·t. Null bei ungleichmäßiger Skalierung
// oder Scherung – solche Platzierungen lehnt die Bohrung ab.
export function starrInvers(m: Matrix4): Matrix4 | null {
  const a = aehnlichkeit(m);
  if (!a) return null;
  const q = 1 / (a.s * a.s);
  // Zeile i von Lᵀ = Spalte i von L
  const r: Matrix4 = [m[0] * q, m[4] * q, m[8] * q, 0, m[1] * q, m[5] * q, m[9] * q, 0, m[2] * q, m[6] * q, m[10] * q, 0, 0, 0, 0, 1];
  const t = richtungAnwenden(r, [m[12], m[13], m[14]]);
  r[12] = -t[0];
  r[13] = -t[1];
  r[14] = -t[2];
  return r;
}

// Lochsystem mit einer Ähnlichkeitsabbildung umrechnen, z. B. Welt → Körper mit starrInvers(platzierung).
// Richtungen werden normiert, Längen in Lochmaßen (mm) bleiben; der Maßstab übernimmt die Skalierung.
export function systemAbbilden(sys: LochSystem, m: Matrix4): LochSystem {
  const a = aehnlichkeit(m);
  if (!a) throw new BohrFehler(tr("Der Körper ist ungleichmäßig skaliert oder geschert – dort kann nicht gebohrt werden"));
  const r = (d: Vec3) => mal(richtungAnwenden(m, d), 1 / a.s);
  return { ursprung: anwenden(m, sys.ursprung), achse: r(sys.achse), u: r(sys.u), v: r(sys.v), massstab: sys.massstab * a.s, aZ: sys.aZ };
}

// ── Werkzeuge für den Kern ─────────────────────────────────────────────────
// zylinder/kegel entsprechen den Kern-Primitiven (kegel: radius1 bei basis). prisma: geschlossene
// Polylinie `punkte` in `ebene` um `hoehe` entlang `richtung` hochziehen. tropfen: kurve bogen3(bogen) +
// zwei Linien zur Spitze → regionen(ebene) → hochziehen; `punkte` ist das Vieleck als Rückfall.
export type Werkzeug =
  | { art: "zylinder"; basis: Vec3; achse: Vec3; radius: number; hoehe: number; rolle: Rolle }
  | { art: "kegel"; basis: Vec3; achse: Vec3; radius1: number; radius2: number; hoehe: number; rolle: Rolle }
  | { art: "prisma"; ebene: Ebene; punkte: Vec3[]; richtung: Vec3; hoehe: number; rolle: Rolle }
  | { art: "tropfen"; ebene: Ebene; bogen: { a: Vec3; m: Vec3; b: Vec3 }; spitze: Vec3; punkte: Vec3[]; richtung: Vec3; hoehe: number; rolle: Rolle };

export function werkzeug(s: Segment, sys: LochSystem): Werkzeug {
  const k = sys.massstab;
  const hoehe = (s.bis - s.von) * k;
  if (!(hoehe > 0)) throw new BohrFehler(tr("Segment ohne Länge"));
  const basis = lochPunkt(sys, 0, 0, s.von);
  const auf = ([u, v]: Punkt2) => lochPunkt(sys, u, v, s.von);
  switch (s.form) {
    case "zylinder":
      return { art: "zylinder", basis, achse: sys.achse, radius: s.r * k, hoehe, rolle: s.rolle };
    case "kegel":
      return { art: "kegel", basis, achse: sys.achse, radius1: s.r1 * k, radius2: s.r2 * k, hoehe, rolle: s.rolle };
    case "sechskant":
      return { art: "prisma", ebene: lochEbene(sys, s.von), punkte: sechseckPunkte(s.sw, s.drehung).map(auf), richtung: sys.achse, hoehe, rolle: s.rolle };
    case "tropfen": {
      const t = tropfenUmriss(s.r);
      return {
        art: "tropfen", ebene: lochEbene(sys, s.von),
        bogen: { a: auf(t.anfang), m: auf(t.mitte), b: auf(t.ende) }, spitze: auf(t.spitze),
        punkte: tropfenPunkte(s.r).map(auf), richtung: sys.achse, hoehe, rolle: s.rolle,
      };
    }
  }
}
export const werkzeuge = (segmente: Segment[], sys: LochSystem): Werkzeug[] => segmente.map((s) => werkzeug(s, sys));
