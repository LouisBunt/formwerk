// F2 Eurorack-Panel – reiner Teil (Plan „Ideen 1–10“ §4.3 W2-5; entwurf/funktionen/F02 Endfassung §3–§6, §12):
// Rack-Maße des Pults, Parameter-Schema samt Bauteilliste (G7-JSON), Maße, Befestigung, Rippen mit
// Aussparung, Prüfregeln hart/weich, Raster, Hilfslinien, Vorlagen, Arbeitslage, Werkzeuge in Drucklage und das
// analytische Volumen für die Tests. Ohne Kern und ohne Oberfläche; eurorack.ts baut und bedient damit.
//
// Koordinaten (F2 §6.1):
// - Panel-System: x von links in der Frontansicht, y von unten, Ursprung an der linken unteren Frontecke.
// - Körper-System (Kern) = Drucklage: x' = B − x, y' = y, z' = Tiefe ab Front; Platte z' ∈ [0, t], Rippen
//   z' ∈ [t − 0,05, t + h]; die Frontfläche liegt bei z' = 0 mit Normale −Z (auf den Boden). Das ist R_y(180°) plus
//   Verschiebung um B – det +1, keine Spiegelung.
// - Arbeitslage (nur Vorschau, Front oben): A = T(B, 0, t + h) · R_y(180°), also (x', y', z') → (B − x', y', t + h − z').
//
// Bauteilmaße kommen aus dem gemeinsamen Katalog (daten/einbauteile.ts, G17, §1.3 Nr. 13) – Loch, Körper hinter der
// Platte, Mutter, Scheibe, Gewinde-Reserve. Was der Katalog nicht führt (Knopf-Ø, empfohlener Abstand), steht hier in
// FRONT mit Quelle. Wo der Katalog von den Schätzwerten der F2-Endfassung abweicht (Klinke tMax 3,0 statt 2,0, Poti 9
// mit Scheibe tMax 1,85, Körper bis zur Anschlussreihe), gilt der Katalog; die Tests nennen das.
//
// Prüfreihenfolge (hart, die erste nennt den Grund): außerhalb → Befestigung → Schienenzone → Steg → Körper überlappen
// → Mutter. Abweichung von F2 §5 (Schienenzone vor Befestigung): Die Befestigung liegt in der Schienenzone; mit der
// F2-Reihenfolge käme „Befestigung“ nie vor – ein Klick aufs Befestigungsloch soll aber genau das sagen.

import { z } from "zod";
import type { InfoZeile } from "../befehle/rahmen.ts";
import { einbauteil, type EinbauteilId, gewindeBereich, lochImModell } from "../daten/einbauteile.ts";
import { altRaster, altSchichtGrenze, altZugabe, type MigrationsKontext } from "../daten/migration.ts";
import { zahl as mm } from "../daten/normteile.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { listeAus, listenParam, listeSchreiben, type ListenDef } from "../erzeuger/param.ts";
import type { Parameter, PlanErgebnis } from "../erzeuger/typen.ts";
import type { SkriptHilfe } from "../fern/protokoll.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { lochSystem, type Segment, UEBERSTAND, werkzeuge as lochWerkzeuge } from "./bohrgeometrie.ts";
import { verschiebung } from "./mathe.ts";
import type { Werkzeug } from "./werkzeugbau.ts";

export const EURORACK_ART = "eurorack-panel";
export const EURORACK_BEFEHL = "druck.eurorack";
export const EURORACK_NAME = "Eurorack-Panel";

// ── Rack und Pult (Quellen: Doepfer A-100; Louis' eurorack_pult.py = „Pult“; sdiy.info) ─────────────────────────

export const TE = 5.08; // Doepfer A-100: 1 TE = 1 HP = 0,2″
export const PANEL_H = 128.5; // 3U-Frontplatte (Doepfer; Pult PANEL_H)
export const ABZUG_VORGABE = 0.3; // Pult blindplatte_2d: Breite TE·5,08 − 0,3 (Doepfer real 0,08–0,48)
export const LOCH_X = 7.45; // Pult: erstes Befestigungsloch 7,45 von links (Doepfer-Skizze 7,5 erst mit v1.1)
export const LOCH_RAND = 3.0; // Pult LOCH_RAND: Lochmitte 3,0 von oben bzw. unten
export const LANGLOCH = 2.4; // Pult: Langloch-Mittellinie 2,4 waagrecht (LineString ±1,2, buffer 1,6)
export const BEFESTIGUNG_D = 3.2; // Pult: M3-Durchgang 3,2 (+ Lochzugabe)
export const VIER_LOECHER_AB = 10; // Pult: ab 10 TE vier Löcher (te >= 10)
export const RUND_UNTER = 15; // F2 §6.6: unter 15 mm Breite ein rundes Loch, mittig
export const SCHIENEN_ZONE = 8.0; // Pult SCHIENE_INNEN: lichte Weite 112,5 zwischen den Schienen
export const PLATINEN_ZONE = 10.25; // sdiy.info: Platine ≤ 108 hoch – nur Warnung
export const SCHRAUBKOPF_FREI = 7.0; // DIN 7985 M3 dk 5,6 + Spiel (Erfahrungswert, nur Warnung)
export const SCHRAUBE_TEXT = "M3×8 Linsenkopf + Vierkantmutter DIN 562 (Pult)"; // Pult: KANAL_LIPPE 2,0, Mutter 5,5 × 1,8
export const RIPPE_EINZUG = 1.2; // Pult: Rippen seitlich 1,2 eingezogen
export const RIPPE_Y0 = SCHIENEN_ZONE + 1; // Pult: Rippen y ∈ [Zone + 1; H − Zone − 1] = [9,0; 119,5]
export const RIPPE_BREITE_MIN = 1.6; // Pult BLINDPLATTE_RIPPE_B; sonst minWand (2 Linien)
export const RIPPE_IN_PLATTE = 0.05; // Rippen reichen 0,05 in die Platte (keine koplanaren Flächen)
export const MITTELRIPPE_AB = 38; // F2 §6.2: Mittelrippe nur ohne Bauteile ab B ≥ 38 (= Pult-Blindplatte)
export const AUSSPARUNG = 0.5; // F2 §3: Körper-Rechteck + 0,5 je Seite schneidet die Rippe aus
export const KOERPER_UEBERLAPP_MAX = 0.2; // F2 Gutachten Fund 9: darüber hart abgelehnt
export const MUTTER_SPIEL = 0.3; // F2 Gutachten Fund 9: Mutter-Hülle = Eckmaß/2 + 0,3
export const RASTER = 2.54; // 0,1″, Ursprung Panelmitte (1 TE = 2 × 2,54)
export const DICKE_MIN = 1.6; // F2 §3: Platte nicht unter 1,6
export const MIN_WAND = STARTWERTE.grenze.wand; // 0,9 = zwei Linien (Stege, Rand, Rippen ohne Pult-Maß)
export const EURORACK_VERSION = 2;
export const BAUTEILE_MAX = 200;
export const LOCH_VORGABE = 3.2; // freies Loch: Vorgabe-Ø (F2 §4)
export const FASE_ABSTAND = 0.1; // Lochfase und Kantenfase berühren sich nie (Rand ≥ Kantenfase + 0,1)
const KREIS_TEILE = 32; // Hilfslinien

// ── Bauteile ──────────────────────────────────────────────────────────────────────────────────────────────────

export const EURORACK_TYPEN = ["klinke", "poti9", "poti16", "drehgeber", "led3", "led5", "kipp", "loch"] as const;
export type BauteilTyp = (typeof EURORACK_TYPEN)[number];
export const DREHUNGEN = [0, 90, 180, 270] as const;
export type Drehung = (typeof DREHUNGEN)[number];

// Name, Taste im Befehl (F2 §2 Schritt 2) und Katalog-Zeile (G17)
export const TYP_INFO: Readonly<Record<BauteilTyp, { name: string; taste: string; katalog: EinbauteilId | null }>> = {
  klinke: { name: "Klinke", taste: "k", katalog: "klinke" },
  poti9: { name: "Poti 9 mm", taste: "p", katalog: "poti9" },
  poti16: { name: "Poti 16 mm", taste: "Umschalt+p", katalog: "poti16" },
  drehgeber: { name: "Drehgeber", taste: "d", katalog: "drehgeber" },
  led3: { name: "LED 3 mm", taste: "l", katalog: "led3" },
  led5: { name: "LED 5 mm", taste: "Umschalt+l", katalog: "led5" },
  kipp: { name: "Kippschalter", taste: "s", katalog: "kipp" },
  loch: { name: "Freies Loch", taste: "o", katalog: null },
};

// Front-Maße, die der Katalog nicht führt (F2-Daten, Endfassung §4 – Erfahrungswerte ≈): Knopf-Ø der üblichen Knöpfe
// und der empfohlene Mittenabstand (Finger, Stecker). 0 = kein Knopf bzw. keine Empfehlung.
export const FRONT: Readonly<Record<BauteilTyp, { knopf: number; abstand: number; quelle: string }>> = {
  klinke: { knopf: 0, abstand: 12, quelle: "F2 §4: Abstand ≥ 12 empfohlen (bequem 15)" },
  poti9: { knopf: 11, abstand: 14, quelle: "F2 §4: Knopf ≈ 11, Abstand Knopf + 3" },
  poti16: { knopf: 15, abstand: 20, quelle: "F2 §4: Knopf ≈ 15, Abstand ≥ 20" },
  drehgeber: { knopf: 12, abstand: 20, quelle: "F2 §4: Knopf ≈ 12, Abstand ≥ 20" },
  led3: { knopf: 0, abstand: 5, quelle: "F2 §4: Abstand ≥ 5" },
  led5: { knopf: 0, abstand: 7, quelle: "F2 §4: Abstand ≥ 7" },
  kipp: { knopf: 0, abstand: 12, quelle: "F2 §4: Abstand 12–15" },
  loch: { knopf: 0, abstand: 0, quelle: "F2 §4: freies Loch ohne Empfehlung" },
};

// ── Parameter (Erzeuger „eurorack-panel“ v1) ────────────────────────────────────────────────────────────────

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

export const BauteilSchema = z
  .looseObject({
    typ: z.enum(EURORACK_TYPEN),
    x: z.number().finite(),
    y: z.number().finite(),
    drehung: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    d: z.number().finite().min(1).max(30).optional(), // nur freies Loch: Nenn-Ø ohne Zugabe
  })
  .refine((b) => (b.typ === "loch") === (b.d !== undefined), { message: "Ø gehört genau zum freien Loch (typ „loch“)" });
export type Bauteil = z.infer<typeof BauteilSchema>;

export const BAUTEIL_LISTE: ListenDef<{ bauteile: Bauteil[] }> = {
  version: 1,
  schema: z.object({ bauteile: z.array(BauteilSchema).max(BAUTEILE_MAX, `höchstens ${BAUTEILE_MAX} Bauteile`) }),
};
export const bauteileLesen = (text: string): Bauteil[] => listeAus(BAUTEIL_LISTE, text).bauteile;
export const bauteileText = (bauteile: readonly Bauteil[]): string => listeSchreiben(BAUTEIL_LISTE, { bauteile: bauteile.map((b) => ({ ...b })) });
export const KEINE_BAUTEILE = bauteileText([]);

export const RIPPEN_ARTEN = ["rahmen", "seiten", "aus"] as const;
export const LOCH_ARTEN = ["langloch", "rund"] as const;

export const EurorackSchema = z.object({
  te: z.number().int().min(2).max(104), // ganzes Rack (84 TE) und mehr
  abzug: z.number().min(0).max(1), // Breite = TE·5,08 − abzug
  dicke: z.number().min(DICKE_MIN).max(4), // wie eingegeben (v1: schichtgerecht auf die Schichtgrenze)
  zugabe: z.number().min(-1).max(2), // Lochzugabe auf den Ø (Befestigung, Bauteile), Startwert 0,2
  rippen: z.enum(RIPPEN_ARTEN),
  rippenHoehe: z.number().min(0).max(8),
  loecher: z.enum(LOCH_ARTEN),
  kantenFase: z.number().min(0).max(1), // 45° an den 4 Frontkanten
  lochFase: z.number().min(0).max(0.6), // 45° vorn an den Bauteil-Löchern
  bauteile: listenParam(BAUTEIL_LISTE),
});
export type EurorackParameter = z.infer<typeof EurorackSchema>;

// F2 §3: 8 TE, Dicke 2,0, Zugabe 0,2, Rahmen 5,0 hoch, Langloch, Fasen 0,4 / 0,3, keine Bauteile
export function eurorackVorgaben(): EurorackParameter {
  return { te: 8, abzug: ABZUG_VORGABE, dicke: 2, zugabe: STARTWERTE.zugabe.loch, rippen: "rahmen", rippenHoehe: 5, loecher: "langloch", kantenFase: 0.4, lochFase: 0.3, bauteile: KEINE_BAUTEILE };
}

// Migration v1 → v2 (F13 §D2): zugabe ← zugabe.bohrung „wie gebaut“; schichtgerecht → die gedruckte Dicke (nächste
// Schichtgrenze, nicht unter der Grenze über 1,6) als neue Dicke
export function eurorackMigrieren(alt: Parameter, _von: number, k?: MigrationsKontext): Parameter {
  const { schichtgerecht, ...rest } = alt;
  const neu: Parameter = { ...rest, zugabe: altZugabe(k, "bohrung", STARTWERTE.zugabe.loch) };
  const r = altRaster(k);
  if (schichtgerecht !== false && r && typeof alt.dicke === "number") {
    const u = altSchichtGrenze(alt.dicke, r, "unten"), o = altSchichtGrenze(alt.dicke, r, "oben");
    neu.dicke = r6(Math.max(alt.dicke - u <= o - alt.dicke ? u : o, altSchichtGrenze(DICKE_MIN, r, "oben")));
  }
  return neu;
}

// ── Maße ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PanelMasse {
  te: number;
  abzug: number;
  B: number; // Breite
  H: number; // Höhe 128,5
  dicke: number; // Nennmaß
  t: number; // gebaute Plattendicke (= dicke)
  h: number; // Rippenhöhe, 0 = keine Rippen
  rippen: (typeof RIPPEN_ARTEN)[number];
  rippenBreite: number;
  minWand: number; // Mindeststeg (zwei Linien 0,9)
  rand: number; // Rand Lochfase → Panelkante: max(minWand, Kantenfase + 0,1)
  zugabe: number; // Lochzugabe
  kantenFase: number;
  lochFase: number;
  befestigungD: number; // 3,2 + Zugabe
  befestigungForm: "langloch" | "rund";
}

export type Masse = { ok: true; masse: PanelMasse; hinweise: string[] } | { ok: false; fehler: string; feld: string };

// Breite TE·5,08 − Abzug (2/6/8/12/48 TE → 9,86/30,18/40,34/60,66/243,54)
export const panelBreite = (te: number, abzug = ABZUG_VORGABE): number => r6(te * TE - abzug);
export function panelMasse(p: EurorackParameter): Masse {
  const B = panelBreite(p.te, p.abzug);
  const hinweise: string[] = [];
  const h = p.rippen === "aus" || p.rippenHoehe <= 0 ? 0 : p.rippenHoehe;
  const zugabe = p.zugabe;
  return {
    ok: true,
    hinweise,
    masse: {
      te: p.te,
      abzug: p.abzug,
      B,
      H: PANEL_H,
      dicke: p.dicke,
      t: p.dicke,
      h,
      rippen: h > 0 ? p.rippen : "aus",
      rippenBreite: Math.max(RIPPE_BREITE_MIN, MIN_WAND),
      minWand: MIN_WAND,
      rand: Math.max(MIN_WAND, p.kantenFase + FASE_ABSTAND),
      zugabe,
      kantenFase: p.kantenFase,
      lochFase: p.lochFase,
      befestigungD: r6(BEFESTIGUNG_D + zugabe),
      befestigungForm: p.loecher === "rund" || B < RUND_UNTER ? "rund" : "langloch",
    },
  };
}

// ── Befestigung (Pult) ──────────────────────────────────────────────────────────────────────────────────────

export interface Befestigung {
  x: number;
  y: number;
  r: number; // Lochradius (Zugabe eingerechnet)
  laenge: number; // gerades Stück des Langlochs (waagrecht), 0 = rund
}

// 8 TE → (7,45|3) und (7,45|125,5); ab 10 TE rechts dazu x = 7,45 + (TE − 3)·5,08 (10 TE 43,01 · 12 TE 53,17);
// unter 15 mm Breite mittig und rund (2 TE: x = 4,93)
export function befestigungen(m: PanelMasse): Befestigung[] {
  const r = m.befestigungD / 2;
  const laenge = m.befestigungForm === "langloch" ? LANGLOCH : 0;
  const xs = m.B < RUND_UNTER ? [m.B / 2] : m.te >= VIER_LOECHER_AB ? [LOCH_X, LOCH_X + (m.te - 3) * TE] : [LOCH_X];
  return xs.flatMap((x) => [LOCH_RAND, m.H - LOCH_RAND].map((y) => ({ x: r6(x), y, r, laenge })));
}
export const befestigungsFlaeche = (b: Befestigung): number => Math.PI * b.r * b.r + 2 * b.r * b.laenge;

// ── Geometrie je Bauteil ────────────────────────────────────────────────────────────────────────────────────

export interface Rechteck {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface BauteilMasse {
  bauteil: Bauteil;
  name: string;
  lochD: number; // CAD-Ø (Loch + Spiel + Zugabe bzw. freies Loch + Zugabe)
  r: number; // lochD / 2
  nenn: number; // Nennmaß für die Maßhaltigkeit
  koerper: Rechteck; // hinter der Platte, gedreht, im Panel-System
  mutterR: number; // Hüllkreis von Mutter/Scheibe (+ 0,3), 0 = keine
  knopfR: number; // 0 = kein Knopf
  abstand: number; // empfohlener Mittenabstand
  gewinde: ReturnType<typeof gewindeBereich>;
  gewindeSicher: boolean;
  scheibe: number; // Scheibendicke (Hinweis „ohne Scheibe“)
}

// Rechteck b × (oben + unten) um (x, y), gedreht in 90°-Schritten gegen den Uhrzeigersinn (Frontansicht): bei 90°
// zeigt „unten“ (Anschlüsse) nach +x
export function gedrehtesRechteck(x: number, y: number, k: { b: number; oben: number; unten: number }, d: Drehung): Rechteck {
  const h = k.b / 2;
  switch (d) {
    case 0:
      return { x0: x - h, x1: x + h, y0: y - k.unten, y1: y + k.oben };
    case 90:
      return { x0: x - k.oben, x1: x + k.unten, y0: y - h, y1: y + h };
    case 180:
      return { x0: x - h, x1: x + h, y0: y - k.oben, y1: y + k.unten };
    case 270:
      return { x0: x - k.unten, x1: x + k.oben, y0: y - h, y1: y + h };
  }
}

export function bauteilMasse(b: Bauteil, m: Pick<PanelMasse, "zugabe" | "minWand">): BauteilMasse {
  const info = TYP_INFO[b.typ];
  if (b.typ === "loch") {
    const d = b.d ?? LOCH_VORGABE;
    const lochD = r6(d + m.zugabe); // ohne Spiel (F2 §4)
    const seite = lochD + 2 * m.minWand; // impliziter Körper: keine Rippen-Splitter
    return {
      bauteil: b, name: `Loch Ø ${mm(d)}`, lochD, r: lochD / 2, nenn: d,
      koerper: gedrehtesRechteck(b.x, b.y, { b: seite, oben: seite / 2, unten: seite / 2 }, b.drehung),
      mutterR: 0, knopfR: 0, abstand: 0, gewinde: null, gewindeSicher: true, scheibe: 0,
    };
  }
  const z = einbauteil(info.katalog!);
  const lochD = lochImModell(z, { loch: m.zugabe });
  const mu = z.mutter ? (z.mutter.form === "sechskant" ? z.mutter.sw / Math.sqrt(3) : z.mutter.sw / 2) : 0;
  const huelle = Math.max(mu, z.scheibe ? z.scheibe.d / 2 : 0);
  const g = gewindeBereich(z);
  return {
    bauteil: b,
    name: info.name,
    lochD,
    r: lochD / 2,
    nenn: z.nenn,
    koerper: gedrehtesRechteck(b.x, b.y, z.koerper, b.drehung),
    mutterR: huelle > 0 ? huelle + MUTTER_SPIEL : 0,
    knopfR: FRONT[b.typ].knopf / 2,
    abstand: FRONT[b.typ].abstand,
    gewinde: g,
    gewindeSicher: g?.sicher ?? true,
    scheibe: z.scheibe?.dicke ?? 0,
  };
}

// Front-Hüllkreis (Knopf bzw. Mutter/Scheibe) – Hilfslinie und Schraubkopf-Warnung
export const frontR = (b: Pick<BauteilMasse, "knopfR" | "mutterR" | "r">): number => Math.max(b.knopfR, b.mutterR, b.r);

// ── Prüfregeln (F2 §5) ──────────────────────────────────────────────────────────────────────────────────────

export type Regel = "aussen" | "befestigung" | "schiene" | "steg" | "koerper" | "mutter";
export type Pruefung = { ok: true; warnungen: string[] } | { ok: false; regel: Regel; grund: string };

const abstandPunktStrecke = (px: number, py: number, b: Befestigung) => {
  const dx = Math.max(0, Math.abs(px - b.x) - b.laenge / 2);
  return Math.hypot(dx, py - b.y);
};
const ueberlappung = (a: Rechteck, b: Rechteck) => [Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)] as const;
const nummer = (andere: readonly BauteilMasse[], i: number) => `${andere[i].name} ${i + 1}`;
const EPS = 1e-9;

// Hart (k.ablehnen): die erste zutreffende Regel. `andere` = die schon gesetzten Bauteile (ohne den Kandidaten).
export function hartPruefen(m: PanelMasse, andere: readonly BauteilMasse[], k: BauteilMasse): { regel: Regel; grund: string } | null {
  const { x, y } = k.bauteil;
  const q = m.lochFase;
  // 1. außerhalb: Loch samt Lochfase + Rand ganz im Panel (Rand ≥ minWand, und die Fasen berühren sich nicht)
  const aussen = Math.min(x - k.r - q, m.B - x - k.r - q, y - k.r - q, m.H - y - k.r - q);
  if (aussen < m.rand - EPS) return { regel: "aussen", grund: `außerhalb – ${k.name} braucht ${mm(m.rand)} mm Rand bis zur Panelkante (hat ${mm(Math.max(0, aussen))})` };
  // 2. Befestigung: Steg zum Befestigungsloch ≥ minWand
  for (const b of befestigungen(m)) {
    const steg = abstandPunktStrecke(x, y, b) - b.r - k.r;
    if (steg < m.minWand - EPS) return { regel: "befestigung", grund: `Befestigung – ${k.name} zu nah am Befestigungsloch (Steg ${mm(Math.max(0, steg))} < ${mm(m.minWand)} mm)` };
  }
  // 3. Schienenzone: Körper-Rechteck und Lochkreis bleiben in [8; H − 8]
  const unten = Math.min(k.koerper.y0, y - k.r), oben = Math.max(k.koerper.y1, y + k.r);
  if (unten < SCHIENEN_ZONE - EPS || oben > m.H - SCHIENEN_ZONE + EPS)
    return { regel: "schiene", grund: `Schienenzone – ${k.name} reicht ${unten < SCHIENEN_ZONE - EPS ? `bis y = ${mm(unten)}` : `bis y = ${mm(oben)}`} (frei ist ${mm(SCHIENEN_ZONE)} … ${mm(m.H - SCHIENEN_ZONE)})` };
  // 4. Steg zwischen zwei Löchern ≥ minWand
  for (const [i, a] of andere.entries()) {
    const steg = Math.hypot(a.bauteil.x - x, a.bauteil.y - y) - a.r - k.r;
    if (steg < m.minWand - EPS) return { regel: "steg", grund: `Steg – zwischen ${k.name} und ${nummer(andere, i)} bleiben ${mm(Math.max(0, steg))} < ${mm(m.minWand)} mm` };
  }
  // 5. Körper hinter der Platte überlappen um mehr als 0,2 in beiden Achsen
  for (const [i, a] of andere.entries()) {
    const [ux, uy] = ueberlappung(a.koerper, k.koerper);
    if (ux > KOERPER_UEBERLAPP_MAX + EPS && uy > KOERPER_UEBERLAPP_MAX + EPS) return { regel: "koerper", grund: `Körper überlappen – ${k.name} und ${nummer(andere, i)} hinter der Platte (${mm(ux)} × ${mm(uy)} mm)` };
  }
  // 6. Mutter-Hüllkreise (Eckmaß/2 bzw. Scheibe + 0,3) überlappen
  if (k.mutterR > 0)
    for (const [i, a] of andere.entries()) {
      if (a.mutterR > 0 && Math.hypot(a.bauteil.x - x, a.bauteil.y - y) < a.mutterR + k.mutterR - EPS) return { regel: "mutter", grund: `Mutter – die Muttern von ${k.name} und ${nummer(andere, i)} überlappen` };
    }
  return null;
}

// Weich (Warnung, bleibt in der Zusammenfassung)
export function weichPruefen(m: PanelMasse, andere: readonly BauteilMasse[], k: BauteilMasse): string[] {
  const w: string[] = [];
  const { x, y } = k.bauteil;
  for (const [i, a] of andere.entries()) {
    const d = Math.hypot(a.bauteil.x - x, a.bauteil.y - y);
    const empf = Math.max(a.abstand, k.abstand);
    if (empf > 0 && d < empf - EPS) w.push(`Abstand ${mm(d)} mm zu ${nummer(andere, i)} < ${mm(empf)} empfohlen`);
    if (a.knopfR > 0 && k.knopfR > 0 && d < a.knopfR + k.knopfR - EPS) w.push(`Knopf – die Knöpfe von ${k.name} und ${nummer(andere, i)} berühren sich`);
  }
  const vorn = Math.max(k.knopfR, k.mutterR);
  if (vorn > 0) for (const b of befestigungen(m)) if (Math.hypot(b.x - x, b.y - y) < vorn + SCHRAUBKOPF_FREI / 2 - EPS) w.push(`Schraubkopf – ${k.knopfR > 0 ? "Knopf" : "Mutter"} von ${k.name} ragt in den Freiraum Ø ${mm(SCHRAUBKOPF_FREI)} um die Befestigung`);
  if (k.koerper.x0 < -EPS || k.koerper.x1 > m.B + EPS) w.push(`Nachbarmodul – der Körper von ${k.name} ragt über die Seitenkante`);
  if (k.koerper.y0 < PLATINEN_ZONE - EPS || k.koerper.y1 > m.H - PLATINEN_ZONE + EPS) w.push(`Platinenzone – ${k.name} reicht in die Platinenzone (${mm(PLATINEN_ZONE)} vom Rand, Platine ≤ 108)`);
  const g = k.gewinde;
  if (g && (m.t > g.tMax + EPS || m.t < g.tMin - EPS)) {
    const ca = g.sicher ? "" : "≈";
    w.push(
      m.t > g.tMax
        ? `Gewinde-Reserve – Platte ${mm(m.t)} > ${k.name} ${ca}${mm(g.tMax)}: die Mutter fasst evtl. nicht${k.scheibe > 0 ? ` (ohne Scheibe ${ca}${mm(g.tMax + k.scheibe)})` : ""} – Dicke ≤ ${mm(g.tMax)} wählen`
        : `Gewinde-Reserve – Platte ${mm(m.t)} < ${k.name} ${ca}${mm(g.tMin)}: das Gewinde beginnt erst dahinter`,
    );
  }
  return w;
}

export function pruefen(m: PanelMasse, andere: readonly BauteilMasse[], kandidat: Bauteil): Pruefung {
  const k = bauteilMasse(kandidat, m);
  const hart = hartPruefen(m, andere, k);
  return hart ? { ok: false, ...hart } : { ok: true, warnungen: weichPruefen(m, andere, k) };
}

// Ganze Liste (Plan, Bearbeiten, Fern erzeuger.setzen): jedes Bauteil gegen die vor ihm; die Warnungen je Bauteil
export function layoutPruefen(m: PanelMasse, liste: readonly Bauteil[]): { ok: true; masse: BauteilMasse[]; warnungen: string[] } | { ok: false; index: number; regel: Regel; grund: string } {
  const masse: BauteilMasse[] = [];
  const warnungen: string[] = [];
  for (const [i, b] of liste.entries()) {
    const k = bauteilMasse(b, m);
    const hart = hartPruefen(m, masse, k);
    if (hart) return { ok: false, index: i, ...hart };
    for (const x of weichPruefen(m, masse, k)) if (!warnungen.includes(x)) warnungen.push(x);
    masse.push(k);
  }
  return { ok: true, masse, warnungen };
}

// ── Rippen mit Aussparung (F2 §6.2) ─────────────────────────────────────────────────────────────────────────

interface Balken {
  laengs: boolean; // längs y (Längsbalken) – sonst längs x (Querbalken)
  von: number;
  bis: number; // entlang des Balkens
  q0: number;
  q1: number; // quer
}

// Rahmen: Längsbalken x ∈ [1,2; 2,8] und [B − 2,8; B − 1,2], Querbalken dazwischen bei y ∈ [9,0; 10,6] und
// [117,9; 119,5]; ohne Bauteile ab B ≥ 38 eine Mittelrippe zwischen den Querbalken. Seiten: nur die Längsbalken.
// Jedes Körper-Rechteck + 0,5, das einen Balken quer überdeckt, schneidet ihn längs aus; Reste < 2·Rippenbreite
// entfallen.
export function rippenRechtecke(m: PanelMasse, bauteile: readonly Pick<BauteilMasse, "koerper">[]): { rechtecke: Rechteck[]; mittelrippe: boolean } {
  if (m.h <= 0 || m.rippen === "aus") return { rechtecke: [], mittelrippe: false };
  const rb = m.rippenBreite, e = RIPPE_EINZUG, y0 = RIPPE_Y0, y1 = m.H - RIPPE_Y0;
  const balken: Balken[] = [
    { laengs: true, von: y0, bis: y1, q0: e, q1: e + rb },
    { laengs: true, von: y0, bis: y1, q0: m.B - e - rb, q1: m.B - e },
  ];
  let mittelrippe = false;
  if (m.rippen === "rahmen") {
    balken.push({ laengs: false, von: e + rb, bis: m.B - e - rb, q0: y0, q1: y0 + rb });
    balken.push({ laengs: false, von: e + rb, bis: m.B - e - rb, q0: y1 - rb, q1: y1 });
    if (!bauteile.length && m.B >= MITTELRIPPE_AB - EPS) {
      mittelrippe = true;
      balken.push({ laengs: true, von: y0 + rb, bis: y1 - rb, q0: m.B / 2 - rb / 2, q1: m.B / 2 + rb / 2 });
    }
  }
  const rechtecke: Rechteck[] = [];
  for (const b of balken) {
    let stuecke: [number, number][] = [[b.von, b.bis]];
    for (const { koerper: k } of bauteile) {
      const [q0, q1, l0, l1] = b.laengs ? [k.x0, k.x1, k.y0, k.y1] : [k.y0, k.y1, k.x0, k.x1];
      if (!(q0 - AUSSPARUNG < b.q1 - EPS && q1 + AUSSPARUNG > b.q0 + EPS)) continue; // überdeckt den Balken quer nicht
      const a = l0 - AUSSPARUNG, z = l1 + AUSSPARUNG;
      stuecke = stuecke.flatMap(([s0, s1]): [number, number][] => (z <= s0 || a >= s1 ? [[s0, s1]] : [...(a > s0 ? [[s0, a] as [number, number]] : []), ...(z < s1 ? [[z, s1] as [number, number]] : [])]));
    }
    for (const [s0, s1] of stuecke) {
      if (s1 - s0 < 2 * rb - EPS) continue;
      rechtecke.push(b.laengs ? { x0: r6(b.q0), x1: r6(b.q1), y0: r6(s0), y1: r6(s1) } : { x0: r6(s0), x1: r6(s1), y0: r6(b.q0), y1: r6(b.q1) });
    }
  }
  return { rechtecke, mittelrippe };
}
export const flaeche = (r: Rechteck) => (r.x1 - r.x0) * (r.y1 - r.y0);
export const rippenFlaeche = (rs: readonly Rechteck[]): number => rs.reduce((s, r) => s + flaeche(r), 0);

// ── Raster (Ursprung Panelmitte) ────────────────────────────────────────────────────────────────────────────

export const RASTER_WAHL = ["2.54", "1", "aus"] as const;
export type RasterWahl = (typeof RASTER_WAHL)[number];
// Nur Klicks rasten ein – getippte Werte bleiben exakt (F2 §12)
export function rasterFang(x: number, y: number, raster: RasterWahl, m: Pick<PanelMasse, "B" | "H">): [number, number] {
  if (raster === "aus") return [x, y];
  const r = Number(raster);
  const fang = (v: number, mitte: number) => r6(mitte + Math.round((v - mitte) / r) * r);
  return [fang(x, m.B / 2), fang(y, m.H / 2)];
}

// ── Matrizen ────────────────────────────────────────────────────────────────────────────────────────────────

// Arbeitslage (Front oben): A = T(B, 0, t + h) · R_y(180°)
export const arbeitslage = (m: Pick<PanelMasse, "B" | "t" | "h">): Matrix4 => [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, m.B, 0, m.t + m.h, 1];
// Panel → Körper (Drucklage)
export const panelZuKoerper = (m: Pick<PanelMasse, "B">, x: number, y: number, z = 0): Vec3 => [m.B - x, y, z];

// ── Hilfslinien (Panel-System, 2D) ──────────────────────────────────────────────────────────────────────────

export type Linie2 = [number, number][];
export function kreisLinie(x: number, y: number, r: number, n = KREIS_TEILE): Linie2 {
  return Array.from({ length: n + 1 }, (_, i) => [x + r * Math.cos((2 * Math.PI * i) / n), y + r * Math.sin((2 * Math.PI * i) / n)] as [number, number]);
}
export const rechteckLinie = (r: Rechteck): Linie2 => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1], [r.x0, r.y0]];

// Fest gezeichnet (F2 §2): Umriss, Mittellinie, Schienenzone als Zickzack-Band, Platinenzone, Schraubkopf-Kreise Ø 7,
// TE-Teilung als 2-mm-Striche an Ober- und Unterkante; dazu die gesetzten Bauteile (Loch und Front-Hülle)
export function hilfslinienPanel(m: PanelMasse, bauteile: readonly BauteilMasse[]): Linie2[] {
  const { B, H } = m;
  const linien: Linie2[] = [rechteckLinie({ x0: 0, x1: B, y0: 0, y1: H }), [[B / 2, 0], [B / 2, H]]];
  const zickzack = (ya: number, yb: number): Linie2 => {
    const n = Math.max(2, Math.ceil(B / 3));
    return Array.from({ length: n + 1 }, (_, i) => [(B * i) / n, i % 2 ? yb : ya] as [number, number]);
  };
  linien.push(zickzack(0, SCHIENEN_ZONE), [[0, SCHIENEN_ZONE], [B, SCHIENEN_ZONE]], zickzack(H, H - SCHIENEN_ZONE), [[0, H - SCHIENEN_ZONE], [B, H - SCHIENEN_ZONE]]);
  linien.push([[0, PLATINEN_ZONE], [B, PLATINEN_ZONE]], [[0, H - PLATINEN_ZONE], [B, H - PLATINEN_ZONE]]);
  for (const b of befestigungen(m)) linien.push(kreisLinie(b.x, b.y, SCHRAUBKOPF_FREI / 2));
  for (let i = 1; i < m.te; i++) {
    const x = i * TE - m.abzug / 2;
    if (x <= 0 || x >= B) continue;
    linien.push([[x, 0], [x, 2]], [[x, H - 2], [x, H]]);
  }
  for (const b of bauteile) {
    linien.push(kreisLinie(b.bauteil.x, b.bauteil.y, b.r));
    const f = frontR(b);
    if (f > b.r + 1e-6) linien.push(kreisLinie(b.bauteil.x, b.bauteil.y, f));
  }
  return linien;
}

// Geist an der Maus (nur Hilfslinien, kein Kern): Lochkreis, Front-Ø und gedrehtes Körper-Rechteck
export function geistLinien(k: BauteilMasse): Linie2[] {
  const { x, y } = k.bauteil;
  const l: Linie2[] = [kreisLinie(x, y, k.r), rechteckLinie(k.koerper)];
  const f = frontR(k);
  if (f > k.r + 1e-6) l.push(kreisLinie(x, y, f));
  return l;
}

// ── Vorlagen (F2 §2, §13) ───────────────────────────────────────────────────────────────────────────────────

export const VORLAGEN = ["leer", "blindplatte", "probeleiste"] as const;
export type Vorlage = (typeof VORLAGEN)[number];
// Probeleiste 6 TE (F2 §13): 5 Löcher in der Mitte, von unten nach oben LED 3, LED 5, Klinke, M7 (Poti/Drehgeber),
// Kippschalter ¼″ – bestätigt Lochmaße und Breite vor dem ersten Panel
export const PROBELEISTE_Y: readonly [BauteilTyp, number][] = [["led3", 21.07], ["led5", 33.77], ["klinke", 49.01], ["poti9", 66.79], ["kipp", 87.11]];
export function vorlageAnwenden(v: Vorlage, p: EurorackParameter): EurorackParameter {
  if (v === "leer") return { ...p, bauteile: KEINE_BAUTEILE };
  if (v === "blindplatte") return { ...p, rippen: "rahmen", bauteile: KEINE_BAUTEILE };
  const te = 6;
  const x = r6(panelBreite(te, p.abzug) / 2);
  return { ...p, te, rippen: "rahmen", bauteile: bauteileText(PROBELEISTE_Y.map(([typ, y]) => ({ typ, x, y, drehung: 0 as const }))) };
}

// ── Plan ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface EurorackPlan {
  masse: PanelMasse;
  befestigungen: Befestigung[];
  bauteile: BauteilMasse[];
  rippen: Rechteck[];
  mittelrippe: boolean;
  platte: Extract<Werkzeug, { art: "quader" }>; // (0,0,0), B × H × t
  balken: Extract<Werkzeug, { art: "quader" }>[]; // Rippen in Drucklage
  werkzeuge: Werkzeug[]; // Befestigung + Bauteil-Löcher (+ Lochfase), Körper-System
  anordnung: Matrix4; // Platzierung neuer Panels (der Befehl setzt den freien Platz)
  warnungen: string[];
  soll: EurorackSoll;
}

export interface EurorackSoll {
  platte: number; // B·H·t
  kantenFase: number; // ΔV der 4 Frontkanten
  befestigung: number; // Σ Fläche · t
  loecher: number; // Σ π r² t
  lochFasen: number; // Σ Lochfase
  rippenFlaeche: number;
  rippen: number; // Fläche · h
  volumen: number;
}

// Kantenfase d an den 4 Frontkanten (Gehrung): d²/2 · 2(B + H) − 4d³/3
export const kantenFaseVolumen = (d: number, B: number, H: number): number => (d > 0 ? ((d * d) / 2) * 2 * (B + H) - (4 * d * d * d) / 3 : 0);
// Lochfase q × 45° am Loch r: πq/3 · (R² + Rr + r²) − πr²q, R = r + q
export const lochFaseVolumen = (r: number, q: number): number => (q > 0 ? ((Math.PI * q) / 3) * ((r + q) ** 2 + (r + q) * r + r * r) - Math.PI * r * r * q : 0);

// Analytisch (gültig, solange kein Loch eine Rippe oder die Kantenfase schneidet – das stellen Aussparung und
// Rand-Regel sicher): V = B·H·t − Kantenfase − Σ Befestigung·t − Σ (πr²t + Lochfase) + Rippenfläche·h
export function sollVolumen(m: PanelMasse, bef: readonly Befestigung[], bauteile: readonly BauteilMasse[], rippen: readonly Rechteck[]): EurorackSoll {
  const platte = m.B * m.H * m.t;
  const kantenFase = kantenFaseVolumen(m.kantenFase, m.B, m.H);
  const befestigung = bef.reduce((s, b) => s + befestigungsFlaeche(b) * m.t, 0);
  const loecher = bauteile.reduce((s, b) => s + Math.PI * b.r * b.r * m.t, 0);
  const lochFasen = bauteile.reduce((s, b) => s + lochFaseVolumen(b.r, m.lochFase), 0);
  const flaecheR = rippenFlaeche(rippen);
  const rippenV = flaecheR * m.h;
  return { platte, kantenFase, befestigung, loecher, lochFasen, rippenFlaeche: flaecheR, rippen: rippenV, volumen: platte - kantenFase - befestigung - loecher - lochFasen + rippenV };
}

// Werkzeuge in Drucklage (Körper-System). Überstand nur, wo ein Werkzeug austritt (§1.3 Nr. 10): 0,5 vor der Front und
// hinter der Platte bzw. Rippe; die Lochfase beginnt 0,01 vor der Front (Kegel r + q + 0,01 → r bei q).
export function lochWerkzeugeFuer(m: PanelMasse, b: Pick<BauteilMasse, "r" | "bauteil">): Werkzeug[] {
  const segmente: Segment[] = [{ form: "zylinder", r: b.r, von: -UEBERSTAND, bis: m.t + m.h + UEBERSTAND, rolle: "schaft" }];
  if (m.lochFase > 0) segmente.push({ form: "kegel", r1: b.r + m.lochFase + 0.01, r2: b.r, von: -0.01, bis: m.lochFase, rolle: "fase" });
  return lochWerkzeuge(segmente, lochSystem(panelZuKoerper(m, b.bauteil.x, b.bauteil.y), [0, 0, -1]));
}
export function befestigungsWerkzeug(m: PanelMasse, b: Befestigung): Werkzeug {
  const [x, y] = panelZuKoerper(m, b.x, b.y);
  const hoehe = m.t + 2 * UEBERSTAND;
  if (b.laenge <= 0) return { art: "zylinder", basis: [x, y, -UEBERSTAND], achse: [0, 0, 1], radius: b.r, hoehe, rolle: "schaft" };
  return { art: "rundquader", ebene: { ursprung: [0, 0, -UEBERSTAND], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, mitte: [x, y], breite: b.laenge + 2 * b.r, tiefe: 2 * b.r, radius: b.r, hoehe, rolle: "schaft" };
}

const anzahlText = (masse: readonly BauteilMasse[]) => {
  const n = new Map<string, number>();
  for (const b of masse) n.set(TYP_INFO[b.bauteil.typ].name, (n.get(TYP_INFO[b.bauteil.typ].name) ?? 0) + 1);
  return [...n].map(([name, k]) => `${k} × ${name}`).join(", ");
};
export const bauteileKurz = (masse: readonly BauteilMasse[]): string => (masse.length ? `${masse.length} – ${anzahlText(masse)}` : "keine");

export function masseInfo(m: PanelMasse): InfoZeile[] {
  const bef = befestigungen(m);
  const loch = m.befestigungForm === "langloch" ? `Langloch ${mm(m.befestigungD)} × ${mm(m.befestigungD + LANGLOCH)}` : `rund Ø ${mm(m.befestigungD)}`;
  return [
    { name: "Panel", wert: `${mm(m.B)} × ${mm(m.H)} mm (${m.te} TE)` },
    { name: "Dicke", wert: `${mm(m.t)} mm · Lochzugabe ${mm(m.zugabe)} (Befestigung Ø ${mm(m.befestigungD)})` },
    { name: "Befestigung", wert: `${bef.length} × ${loch}` },
    { name: "Schraube", wert: SCHRAUBE_TEXT },
  ];
}

// Plan: rein. Scheitert er, nennt er das Feld (te zu breit, Bauteil verletzt eine harte Regel …).
export function eurorackPlan(p: EurorackParameter): PlanErgebnis<EurorackPlan> {
  const mr = panelMasse(p);
  if (!mr.ok) return { ok: false, fehler: mr.fehler, feld: mr.feld };
  const m = mr.masse;
  let liste: Bauteil[];
  try {
    liste = bauteileLesen(p.bauteile);
  } catch (e) {
    return { ok: false, feld: "bauteile", fehler: e instanceof Error ? e.message : String(e) };
  }
  const lp = layoutPruefen(m, liste);
  if (!lp.ok) {
    const b = liste[lp.index];
    return { ok: false, feld: "bauteile", fehler: `Bauteil ${lp.index + 1} (${TYP_INFO[b.typ].name} bei ${mm(b.x)} | ${mm(b.y)}): ${lp.grund}` };
  }
  const bef = befestigungen(m);
  const { rechtecke, mittelrippe } = rippenRechtecke(m, lp.masse);
  const balken = rechtecke.map((r): Extract<Werkzeug, { art: "quader" }> => ({ art: "quader", ecke: [r6(m.B - r.x1), r.y0, r6(m.t - RIPPE_IN_PLATTE)], groesse: [r6(r.x1 - r.x0), r6(r.y1 - r.y0), r6(m.h + RIPPE_IN_PLATTE)] }));
  const werkzeuge: Werkzeug[] = [...bef.map((b) => befestigungsWerkzeug(m, b)), ...lp.masse.flatMap((b) => lochWerkzeugeFuer(m, b))];
  const info: InfoZeile[] = [
    ...masseInfo(m),
    { name: "Rippen", wert: m.h > 0 ? `${m.rippen === "rahmen" ? "Rahmen" : "Seiten"} ${mm(m.h)} hoch, ${mm(m.rippenBreite)} breit${mittelrippe ? " (mit Mittelrippe)" : ""}` : "aus" },
    { name: "Bauteile", wert: bauteileKurz(lp.masse) },
  ];
  if (lp.masse.length) info.push({ name: "Bauteilmaße", wert: "Datenblatt (≈) – bei Bedarf die Vorlage „Probeleiste“ zum Prüfen drucken" });
  for (const w of lp.warnungen) info.push({ name: "Warnung", wert: w });
  return {
    ok: true,
    info,
    hinweise: [...mr.hinweise, ...lp.warnungen],
    plan: {
      masse: m,
      befestigungen: bef,
      bauteile: lp.masse,
      rippen: rechtecke,
      mittelrippe,
      platte: { art: "quader", ecke: [0, 0, 0], groesse: [m.B, m.H, m.t] },
      balken,
      werkzeuge,
      anordnung: verschiebung([r6(-m.B / 2), r6(-m.H / 2), 0]), // ohne Szene: mittig um den Ursprung
      warnungen: lp.warnungen,
      soll: sollVolumen(m, bef, lp.masse, rechtecke),
    },
  };
}

// Kurzfassung für die Eigenschaften (R2 erzeugerKurz)
export function eurorackKurz(p: EurorackParameter): string {
  let n = 0;
  try {
    n = bauteileLesen(p.bauteile).length;
  } catch {
    n = 0;
  }
  return `${p.te} TE · ${n === 1 ? "1 Bauteil" : `${n} Bauteile`} · Rippen ${p.rippen === "rahmen" ? "Rahmen" : p.rippen === "seiten" ? "Seiten" : "aus"}`;
}

// ── Skript-Hilfe (Fern, §1.3 Nr. 6; jedes Beispiel ist ein Test in fern-befehl-test und eurorack-test) ──────────
// Volumen mit den Startwerten (F13): t 2,0, Lochzugabe 0,2 (Befestigung r 1,7), Fasen 0,4/0,3, Rahmen 5,0 hoch; das
// neue Panel liegt ohne Szene mittig um den Ursprung (Front unten, z 0 … t + h = 7,0). Rechenweg (sollVolumen):
// V = B·H·t − Kantenfase − Σ Befestigung·t − Σ (πr²t + Lochfase) + Rippenfläche·5, z. B. Blindplatte 12 TE:
// 60,66·128,5·2 − (0,16·189,16 − 4·0,4³/3) − 4·(π·1,7² + 2·1,7·2,4)·2 + 701,472·5 = 18928,8861.
export const EURORACK_SKRIPT: SkriptHilfe = {
  ablauf: [
    "Panel: TE als Zahl (dahinter Dicke, Rippenhöhe, Abzug) – Enter bzw. „fertig“ geht zu den Bauteilen; vorlage=leer|blindplatte|probeleiste (Blindplatte übernimmt mit Enter sofort), rippen=rahmen|seiten|aus, loecher=langloch|rund, Felder kantenFase=…, lochFase=…, zugabe=… (Lochzugabe auf den Ø, Start 0,2)",
    "Bauteile (Schleife): bauteil=klinke|poti9|poti16|drehgeber|led3|led5|kipp|loch, drehung=0|90|180|270, dann „X Y“ in mm von links/unten (freies Loch „X Y Ø“) – je Antwort ein Bauteil, harte Kollisionen lehnt der Befehl ab; „zurueck“ nimmt das letzte weg; „fertig“ geht zur Zusammenfassung",
    "Zusammenfassung: „fertig“ übernimmt (ein Verlaufsschritt), das Panel liegt in Drucklage (Front auf dem Boden)",
  ],
  hinweise: [
    "Klicks („@x,y,z“) gelten auf der Front in Arbeitslage – Skripte tippen besser Panel-Koordinaten",
    "Bearbeiten ohne Dialog: erzeuger.setzen {id, parameter: {te, bauteile, …}} – bauteile als JSON {\"bauteile\":[{\"typ\",\"x\",\"y\",\"drehung\"}],\"v\":1}",
  ],
  beispiele: [
    {
      antworten: ["8", "bauteil=klinke", "10,2 20", "30,2 20", "bauteil=poti9", "20,2 70", "fertig", "fertig"],
      ergebnis: "Eurorack-Panel 8 TE mit zwei Klinken und einem Poti 9 mm (F2 §2), Rahmen-Rippen, Front auf dem Boden",
      erwartet: { neu: 1, volumen: 12377.6971, min: [-20.17, -64.25, 0], max: [20.17, 64.25, 7] },
    },
    {
      antworten: ["vorlage=blindplatte", "12"],
      ergebnis: "Blindplatte 12 TE wie im Pult (Rahmen mit Mittelrippe), Enter übernimmt sofort",
      erwartet: { neu: 1, volumen: 18928.8861, min: [-30.33, -64.25, 0], max: [30.33, 64.25, 7] },
    },
    {
      antworten: ["vorlage=probeleiste", "fertig", "fertig", "fertig"],
      ergebnis: "Probeleiste 6 TE mit LED 3, LED 5, Klinke, M7 und Kippschalter zum Prüfen der Lochmaße",
      erwartet: { neu: 1, volumen: 9534.1668, min: [-15.09, -64.25, 0], max: [15.09, 64.25, 7] },
    },
  ],
};
