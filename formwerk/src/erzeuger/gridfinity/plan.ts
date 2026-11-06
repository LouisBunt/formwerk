// F4 Gridfinity – Pläne (rein, ohne Kern): Anpassung F04 §2 (daten/gridfinity.ts), Klemmregeln §5, Lage (Teile in
// Drucklage, §1.3 Nr. 8), Info-Zeilen und Skript-Hilfen (§1.3 Nr. 6). Plan „Ideen 1–10“ W3-4; F13 D2 ohne Drucker.
//
// Klemmen statt Ablehnen (F04 §5, letzter Absatz): was sich aus anderen Werten ergibt (Fächer über der Obergrenze nach
// kleinerem Raster, Fächer unter 2 u, Mulde/Leiste zu klein, Magnete ohne Plattenboden), passt der Plan an und nennt es
// in einer Info-Zeile; der gespeicherte Parameter bleibt, wie Louis ihn gewählt hat. Abgelehnt wird nur, was nicht
// geht: zu hoch (über 2000 mm, mit dem Hinweis „meintest du mm? (U)“), Schublade ohne ganze Zelle.
// Lage: Ursprung = Mitte der ersten Zelle (F04 §6, Gutachten Nr. 10: Zelle (0,0) bleibt beim Bearbeiten liegen);
// neue Teile kommen mittig um den Ursprung – Behälter mit den Füßen auf z = 0, Platten-Kacheln zusammengesetzt wie in
// der Schublade (F04 §3.4 „in Einbaulage“ = jede Kachel liegt schon in Drucklage, nur nebeneinander statt einzeln).

import type { InfoZeile } from "../../befehle/rahmen.ts";
import { behaelterPlan, type BehaelterPlan, GRIDFINITY_STANDARD, type GridfinityMasse, type Kachel, kachelung, KEIN_RAND, RAND_MIN, type Rand, schublade } from "../../daten/gridfinity.ts";
import { zahl as mm } from "../../daten/normteile.ts";
import type { SkriptHilfe } from "../../fern/protokoll.ts";
import type { Matrix4, Vec3 } from "../../kern2/protokoll.ts";
import { plattenVolumen } from "../../werkzeuge/gridfinitygeometrie.ts";
import { verschiebung } from "../../werkzeuge/mathe.ts";
import type { PlanErgebnis } from "../typen.ts";
import { type BehaelterWerte, masseVon, type PlattenWerte } from "./parameter.ts";

const G = GRIDFINITY_STANDARD;
export const RASTER = G.raster; // 42
export const HOEHEN_EINHEIT = G.hoehenEinheit; // 7
export const HOEHE_MAX = 2000; // mm (Schema/behaelterPlan)
// F04 §3.2: automatische B-Rep-Vorschau nur im nativen Kern und nur bis 12 Zellen / 24 Fächer (Behälter) bzw. 12 Zellen
// (Platte, gemessen 3 × 2 0,6 s, 5 × 4 1,9 s nativ) – darüber und im WASM-Kern rechnet V
export const VORSCHAU_ZELLEN = 12;
export const VORSCHAU_FAECHER = 24;

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const ANPASSUNG_NAME: Readonly<Record<BehaelterWerte["anpassung"], string>> = { druckfreundlich: "druckfreundlich", spec: "spec-treu", fest: "aus 0.8 übernommen" };

// ── Behälter ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface Umriss {
  breite: number;
  tiefe: number;
  hoehe: number;
  radius: number;
  mitte: [number, number]; // im Teil (Ursprung erste Zelle)
}

export interface BehaelterBauplan {
  art: "behaelter";
  gf: BehaelterPlan; // daten/gridfinity.ts – was werkzeuge/gridfinitygeometrie.ts baut
  name: string;
  anordnung: Matrix4; // neue Teile: Grundfläche mittig um den Ursprung
  umriss: Umriss; // Hülle für die Vorschau ohne Körper (WASM bis V)
  auto: boolean; // im Vorschau-Budget (F04 §3.2)
}

export const hoeheMm = (p: Pick<BehaelterWerte, "hoehe" | "einheit">): number => (p.einheit === "u" ? HOEHEN_EINHEIT * p.hoehe : p.hoehe);
// Stapelrand über H, um die Krone gekappt (F04 §6 Hülle bis H + 4,4 − k)
export const aufsatz = (lippe: boolean, m: GridfinityMasse): number => (lippe ? G.lippe.hoehe - m.krone : 0);

// Fächer je Richtung bei Fachbreite ≥ 5 (F04 §5 Regel 3) – derselbe Ausdruck wie behaelterPlan
export const faecherMax = (mass: number, m: GridfinityMasse): number => Math.max(1, Math.floor((mass - 2 * m.wand + m.trennwand) / (G.fachMinimum + m.trennwand)));

export function behaelterName(p: Pick<BehaelterWerte, "nx" | "ny" | "hoehe" | "einheit">): string {
  return `Gridfinity ${p.nx}×${p.ny}×${p.einheit === "u" ? mm(p.hoehe) : `${mm(p.hoehe)} mm`}`;
}

export function behaelterPlanen(p: BehaelterWerte): PlanErgebnis<BehaelterBauplan> {
  let m: GridfinityMasse;
  try {
    m = masseVon(p);
  } catch (e) {
    return { ok: false, fehler: fehlerText(e), feld: p.anpassung === "fest" ? "anpassung" : "magnetLoch" };
  }
  if (p.lippe && m.wand >= G.lippe.tiefe) return { ok: false, fehler: `Wand ${mm(m.wand)} mm lässt keinen Stapelrand zu (Lippe 2,6 mm tief) – Lippe aus`, feld: "lippe" };
  const H = hoeheMm(p);
  if (H < HOEHEN_EINHEIT - 1e-9) return { ok: false, fehler: p.einheit === "u" ? "Höhe: mindestens 1 u" : "Höhe: mindestens 7 mm (1 u)", feld: "hoehe" };
  if (H > HOEHE_MAX + 1e-9) {
    const mmGemeint = p.einheit === "u" && p.hoehe >= HOEHEN_EINHEIT && p.hoehe <= HOEHE_MAX;
    return {
      ok: false,
      feld: "hoehe",
      fehler: `zu hoch (max ${Math.floor(HOEHE_MAX / HOEHEN_EINHEIT)} u = ${mm(HOEHE_MAX)} mm)${mmGemeint ? ` – meintest du ${mm(p.hoehe)} mm? Einheit mm (U), dann ${mm(p.hoehe)} tippen` : ""}`,
    };
  }
  const breite = RASTER * p.nx - G.toleranz, tiefe = RASTER * p.ny - G.toleranz;

  // Klemmregeln (F04 §5): Vollblock unter 2 u (Regel 8), Fächer-Obergrenze (Regel 3)
  const klemm: string[] = [];
  let fx = p.faecherX, fy = p.faecherY;
  const fxMax = faecherMax(breite, m), fyMax = faecherMax(tiefe, m);
  if (H < 2 * HOEHEN_EINHEIT - 1e-9) {
    fx = 0;
    fy = 0;
    klemm.push("unter 2 u nur als Vollblock – ohne Fächer, Mulde und Leiste");
  } else {
    if (fx > fxMax) klemm.push(`Fächer X auf ${(fx = fxMax)} begrenzt (Fach ≥ 5 mm)`);
    if (fy > fyMax) klemm.push(`Fächer Y auf ${(fy = fyMax)} begrenzt (Fach ≥ 5 mm)`);
  }
  let gf: BehaelterPlan;
  try {
    gf = behaelterPlan({ nx: p.nx, ny: p.ny, hoehe: H, lippe: p.lippe, faecherX: fx, faecherY: fy, leiste: p.leiste === "voll", mulde: p.mulde, magnete: p.magnete }, m);
  } catch (e) {
    return { ok: false, fehler: fehlerText(e) };
  }
  klemm.push(...gf.hinweise);

  const auf = aufsatz(p.lippe, m);
  const info: InfoZeile[] = [
    { name: "Außenmaß", wert: `${mm(breite)} × ${mm(tiefe)} × ${mm(H + auf)} mm` },
    { name: "Höhe", wert: `${p.einheit === "u" ? `${mm(p.hoehe)} u = ${mm(H)} mm` : `${mm(H)} mm = ${mm(H / HOEHEN_EINHEIT)} u`}${p.lippe ? ` + Stapelrand ${mm(auf)}` : " ohne Stapelrand"}` },
    { name: ANPASSUNG_NAME[p.anpassung], wert: `Wand ${mm(m.wand)} · Trennwand ${mm(m.trennwand)} · Krone ${mm(m.krone)} mm` },
  ];
  if (fx > 0) info.push({ name: "Fächer", wert: `${fx} × ${fy} à ${mm(gf.fachBreite)} × ${mm(gf.fachTiefe)} mm (max ${fxMax} × ${fyMax})` });
  if (gf.muldenRadius > 0) info.push({ name: "Griffmulde", wert: `R ${mm(gf.muldenRadius)} mm` });
  if (gf.leistenTiefe > 0) info.push({ name: "Leiste", wert: `${mm(gf.leistenTiefe)} mm tief, ${m.leistenWinkel}°` });
  if (p.magnete !== "aus") {
    const n = p.magnete === "alle" ? 4 * p.nx * p.ny : 4;
    info.push({ name: "Magnete", wert: `${n} × Ø ${mm(m.magnetDurchmesser)} × ${mm(m.magnetTiefe)} mm, Einführfase ${mm(m.magnetFase)} (Magnet 6 × 2)` });
  }
  for (const k of klemm) info.push({ name: "Hinweis", wert: k });
  const cx = (p.nx - 1) * (RASTER / 2), cy = (p.ny - 1) * (RASTER / 2);
  return {
    ok: true,
    plan: {
      art: "behaelter",
      gf,
      name: behaelterName(p),
      anordnung: verschiebung([-cx, -cy, 0]),
      umriss: { breite, tiefe, hoehe: H + auf, radius: G.aussenRadius, mitte: [cx, cy] },
      auto: p.nx * p.ny <= VORSCHAU_ZELLEN && fx * fy <= VORSCHAU_FAECHER,
    },
    info,
    hinweise: klemm,
  };
}

// ── Grundplatte ──────────────────────────────────────────────────────────────────────────────────────────────

export interface PlattenKachel extends Rand {
  rolle: string; // „kachel-1“ … (Satz, G1)
  name: string;
  nx: number;
  ny: number;
  anordnung: Matrix4; // Teil-Ursprung = Mitte seiner ersten Zelle
  umriss: Umriss;
}

export interface PlattenBauplan {
  art: "platte";
  masse: GridfinityMasse;
  boden: boolean;
  magnete: boolean;
  nx: number;
  ny: number;
  rand: Rand;
  hoehe: number;
  kacheln: PlattenKachel[];
  auto: boolean;
}

const randText = (r: Rand) => `Rand ${mm(r.links)}/${mm(r.rechts)} · ${mm(r.vorn)}/${mm(r.hinten)}`;

export function plattePlanen(p: PlattenWerte): PlanErgebnis<PlattenBauplan> {
  let m: GridfinityMasse;
  try {
    m = masseVon(p);
  } catch (e) {
    return { ok: false, fehler: fehlerText(e), feld: p.anpassung === "fest" ? "anpassung" : "magnetLoch" };
  }
  const klemm: string[] = [];
  const info: InfoZeile[] = [];
  let nx = p.nx, ny = p.ny, rand: Rand = { ...KEIN_RAND };
  let schubladenKacheln: Kachel[] | null = null;
  if (p.modus === "schublade") {
    const zx = Math.floor((p.breite - 2 * p.spiel) / RASTER + 1e-9), zy = Math.floor((p.tiefe - 2 * p.spiel) / RASTER + 1e-9);
    if (zx < 1 || zy < 1) return { ok: false, fehler: `Schublade zu klein für eine Zelle (innen mindestens ${mm(RASTER + 2 * p.spiel)} mm je Richtung)`, feld: zx < 1 ? "breite" : "tiefe" };
    if (zx > 100 || zy > 100) return { ok: false, fehler: "Schublade: höchstens 100 Zellen je Richtung", feld: zx > 100 ? "breite" : "tiefe" };
    try {
      const s = schublade(p.breite, p.tiefe, p.kachelX, p.kachelY, p.spiel, p.lageX, p.lageY);
      ({ nx, ny, rand } = s);
      schubladenKacheln = s.kacheln;
      info.push({ name: "Schublade", wert: `${mm(p.breite)} × ${mm(p.tiefe)} → ${nx} × ${ny} Zellen, ${randText(rand)}, Spiel ${mm(s.spielX)}/${mm(s.spielY)}` });
      const weg = (["links", "rechts", "vorn", "hinten"] as const).filter((k) => rand[k] === 0);
      if (weg.length < 4 && weg.length > 0) klemm.push(`Rand unter ${mm(RAND_MIN)} mm entfällt: ${weg.join(", ")} – geht ins Spiel`);
    } catch (e) {
      return { ok: false, fehler: fehlerText(e), feld: "breite" };
    }
  }
  const hoehe = (p.art === "boden" ? m.plattenboden : 0) + G.platte.hoehe;
  let kacheln: Kachel[];
  if (p.teilen === "ganz") {
    const b = RASTER * nx + rand.links + rand.rechts, t = RASTER * ny + rand.vorn + rand.hinten;
    kacheln = [{ ...rand, nx, ny, x: 0, y: 0, breite: b, tiefe: t }];
  } else {
    try {
      kacheln = schubladenKacheln ?? kachelung(nx, ny, KEIN_RAND, p.kachelX, p.kachelY);
    } catch (e) {
      return { ok: false, fehler: fehlerText(e), feld: "nx" };
    }
  }
  const magnete = p.magnete && p.art === "boden";
  if (p.magnete && !magnete) klemm.push("Magnete nur mit Plattenboden – Art „mit Boden“ wählen");
  // Ganze Platte mittig um den Ursprung; jede Kachel an ihrem Platz im Raster (Stoßkanten exakt im 42er-Raster)
  const gx = (RASTER * (nx - 1) + rand.rechts - rand.links) / 2, gy = (RASTER * (ny - 1) + rand.hinten - rand.vorn) / 2;
  const mehrere = kacheln.length > 1;
  const liste: PlattenKachel[] = kacheln.map((k, i) => ({
    links: k.links,
    rechts: k.rechts,
    vorn: k.vorn,
    hinten: k.hinten,
    rolle: `kachel-${i + 1}`,
    name: mehrere ? `Gridfinity-Kachel ${k.nx}×${k.ny}` : `Gridfinity-Platte ${k.nx}×${k.ny}`,
    nx: k.nx,
    ny: k.ny,
    anordnung: verschiebung([k.x - gx, k.y - gy, 0]),
    umriss: { breite: k.breite, tiefe: k.tiefe, hoehe, radius: G.platte.radius, mitte: [(RASTER * (k.nx - 1) + k.rechts - k.links) / 2, (RASTER * (k.ny - 1) + k.hinten - k.vorn) / 2] },
  }));
  if (p.modus === "zellen") info.push({ name: "Raster", wert: `${nx} × ${ny} Zellen = ${mm(RASTER * nx)} × ${mm(RASTER * ny)} mm` });
  info.push({
    name: "Kacheln",
    wert: mehrere ? `${kacheln.length} Stück, je höchstens ${p.kachelX} × ${p.kachelY} Zellen: ${kacheln.map((k) => `${k.nx}×${k.ny} (${mm(k.breite)} × ${mm(k.tiefe)})`).join(" · ")}` : `ein Stück ${mm(kacheln[0].breite)} × ${mm(kacheln[0].tiefe)} mm`,
  });
  info.push({ name: "Höhe", wert: `${mm(hoehe)} mm${p.art === "boden" ? ` (Boden ${mm(m.plattenboden)})` : " (dünn)"}` });
  info.push({ name: "Passung", wert: `Sockelversatz ${mm(m.sockelversatz)} · Kachelfase ${mm(m.kachelFase)} mm (${ANPASSUNG_NAME[p.anpassung]})` });
  if (magnete) info.push({ name: "Magnete", wert: `${4 * nx * ny} × Ø ${mm(m.magnetDurchmesser)}, Boden ${mm(m.taschenboden)} mm` });
  for (const k of klemm) info.push({ name: "Hinweis", wert: k });
  return {
    ok: true,
    plan: { art: "platte", masse: m, boden: p.art === "boden", magnete, nx, ny, rand, hoehe, kacheln: liste, auto: nx * ny <= VORSCHAU_ZELLEN },
    info,
    hinweise: klemm,
  };
}

// ── Soll-Werte (analytisch, für Skript-Beispiele und Tests) ─────────────────────────────────────────────────

// Dünne Platte spec-treu (s = 0, f = 0) aus Kacheln: Σ Kachel-Prisma (Ecken r 4) − Zellen × Zellöffnung. Die Öffnung
// stammt aus der stückweisen Integration plattenVolumen (werkzeuge/gridfinitygeometrie.ts), nicht aus dem Kern.
export function duennPlatteSoll(kacheln: readonly { breite: number; tiefe: number; nx: number; ny: number }[]): number {
  const ecke = (4 - Math.PI) * G.platte.radius ** 2;
  const oeffnung = (RASTER * RASTER - ecke) * G.platte.hoehe - plattenVolumen(1, 1);
  return kacheln.reduce((s, k) => s + (k.breite * k.tiefe - ecke) * G.platte.hoehe - k.nx * k.ny * oeffnung, 0);
}

// ── Skript-Hilfen (§1.3 Nr. 6: je Befehl ≥ 2 Beispiele, jedes zugleich ein Test) ────────────────────────────

const hb = (nx: number, ny: number, z: number): { min: Vec3; max: Vec3 } => {
  const b = (RASTER * nx - G.toleranz) / 2, t = (RASTER * ny - G.toleranz) / 2;
  return { min: [-b, -t, 0], max: [b, t, z] };
};
const pl = (b: number, t: number): { min: Vec3; max: Vec3 } => ({ min: [-b / 2, -t / 2, 0], max: [b / 2, t / 2, G.platte.hoehe] });
// Schublade 300 × 120, Spiel 0,5, Kacheln bis 5 × 4 Zellen: 7 × 2 Zellen, Rand 2,5/2,5 · 17,5/17,5 → zwei Kacheln 4×2 und 3×2
const SCHUBLADE_KACHELN = [
  { nx: 4, ny: 2, breite: 4 * RASTER + 2.5, tiefe: 2 * RASTER + 35 },
  { nx: 3, ny: 2, breite: 3 * RASTER + 2.5, tiefe: 2 * RASTER + 35 },
];

export const BEHAELTER_SKRIPT: SkriptHilfe = {
  ablauf: [
    "Eine Frage in Schleife: „B T H“ (Zellen à 42 mm, Zellen, Höhe in u à 7 mm) mit Enter übernehmen; Optionen mit „gruppe=wert“, Seitenfelder mit „feld=wert“; „fertig“ legt den Behälter an",
  ],
  hinweise: [
    "Gruppen: einheit=u|mm (Höhe umdeuten), lippe=an|aus (Stapelrand), magnete=aus|alle|ecken, leiste=aus|voll (Etikett), mulde=an|aus (Griffmulde), anpassung=druckfreundlich|spec (feste druckfreundliche Maße oder spec-treu); Feld magnetLoch (Ø, nur druckfreundlich, Vorgabe 6,5); im WASM-Kern und über 12 Zellen/24 Fächer zeigt die Vorschau nur den Umriss – vorschau=rechnen (Taste V) baut den Körper, „fertig“ baut immer",
    "Felder: faecherX, faecherY (Fächer je Richtung, Fachbreite ≥ 5 mm – darüber wird begrenzt)",
    "Klemmregeln: unter 2 u Vollblock ohne Fächer; Mulde R = min(Fachhöhe/2, Fachtiefe/3), unter 3 mm aus; Leiste = min(12, Fachhöhe − 2,2, Fachtiefe − R − 3), unter 6 mm aus",
    "Höher als 2000 mm wird abgelehnt; Höhe in mm: erst einheit=mm, dann die Zahl",
    "Ergebnis: ein Körper „Gridfinity B×T×H“ in Drucklage (Füße unten), Ursprung in der ersten Zelle, mittig um den Ursprung; der Behälter ist normgenau und passt in fremde Platten",
    "Später ändern: erzeuger.setzen {id, parameter} – Zelle (0,0) bleibt liegen",
    "Nicht genannte Werte kommen aus „zuletzt benutzt“ bzw. den Vorgaben – für feste Ergebnisse alles setzen",
  ],
  beispiele: [
    {
      // druckfreundlich = die frühere Druckanpassung „generisch 0,4“: F04 §7 Probe „generisch k 0,45“ 14 532,651 mm³,
      // Höhe 21 + Lippe 4,4 − Krone 0,45
      antworten: ["1 1 3", "einheit=u", "lippe=an", "faecherX=1", "faecherY=1", "leiste=aus", "mulde=aus", "magnete=aus", "anpassung=druckfreundlich", "fertig"],
      ergebnis: "Gridfinity-Behälter 1 × 1 × 3 u mit Stapelrand, ein Fach, druckfreundlich (F04 §7: 14 532,651 mm³)",
      erwartet: { neu: 1, volumen: 14532.651, ...hb(1, 1, 21 + 4.4 - 0.45) },
    },
    {
      // spec-treu: F04 §7 Probe „spec-treu k 0,6“ 14 520,216 mm³, Höhe 21 + 4,4 − 0,6
      antworten: ["1 1 3", "einheit=u", "lippe=an", "faecherX=1", "faecherY=1", "leiste=aus", "mulde=aus", "magnete=aus", "anpassung=spec", "fertig"],
      ergebnis: "Gridfinity-Behälter 1 × 1 × 3 u, spec-treu (F04 §7: 14 520,216 mm³)",
      erwartet: { neu: 1, volumen: 14520.216, ...hb(1, 1, 21 + 4.4 - 0.6) },
    },
  ],
};

export const PLATTE_SKRIPT: SkriptHilfe = {
  ablauf: [
    "Eine Frage in Schleife: modus=zellen → „B T“ (Zellen) bzw. modus=schublade → „B T“ (Schubladen-Innenmaß, mm); Optionen mit „gruppe=wert“, Seitenfelder mit „feld=wert“; „fertig“ legt die Platte bzw. die Kacheln an",
  ],
  hinweise: [
    "Gruppen: modus=zellen|schublade, art=duenn|boden, magnete=an|aus (nur mit Boden), teilen=kacheln|ganz (in Kacheln bis kachelX × kachelY Zellen oder ein Stück), lageX=links|mitte|rechts, lageY=vorn|mitte|hinten (wohin das Raster in der Schublade rückt – der Rand liegt gegenüber), anpassung=druckfreundlich|spec; vorschau=rechnen (Taste V) wie beim Behälter",
    "Felder: spiel (Schublade, je Seite, Vorgabe 0,5), kachelX/kachelY (Zellen je Kachel, Vorgabe 5 × 4, gedreht erlaubt; Randstreifen gehören zur Kachel), magnetLoch (Ø, Vorgabe 6,5)",
    "Schublade: Zellen = ⌊(innen − 2 · Spiel) / 42⌋, der Rest wird Rand – nur an den Außenkanten, unter 0,9 mm fällt er weg (geht ins Spiel); Stoßkanten der Kacheln liegen exakt im 42er-Raster",
    "druckfreundlich: Sockelversatz s 0,05 und Kachelfase f 0,4; spec-treu: s = f = 0",
    "Ergebnis: je Kachel ein Körper in einer Gruppe, zusammengesetzt wie in der Schublade und mittig um den Ursprung (3MF: ein Objekt je Kachel)",
    "Später ändern: erzeuger.setzen {id, parameter} an einer Kachel – alle Kacheln der Platte rechnen in einem Schritt mit",
  ],
  beispiele: [
    {
      antworten: ["modus=zellen", "1 1", "art=duenn", "teilen=kacheln", "anpassung=spec", "fertig"],
      ergebnis: "Dünne Grundplatte 1 × 1, spec-treu (F04 §7: 1379,401 mm³)",
      erwartet: { neu: 1, volumen: plattenVolumen(1, 1), ...pl(42, 42) },
    },
    {
      antworten: ["modus=zellen", "3 2", "art=duenn", "teilen=kacheln", "anpassung=spec", "fertig"],
      ergebnis: "Dünne Grundplatte 3 × 2, spec-treu (F04 §7: 8619,772 mm³)",
      erwartet: { neu: 1, volumen: plattenVolumen(3, 2), ...pl(126, 84) },
    },
    {
      antworten: ["modus=schublade", "300 120", "spiel=0.5", "lageX=mitte", "lageY=mitte", "art=duenn", "teilen=kacheln", "kachelX=5", "kachelY=4", "anpassung=spec", "fertig"],
      ergebnis: "Schublade 300 × 120, Kacheln bis 5 × 4 Zellen: 7 × 2 Zellen in zwei Kacheln 4×2 + 3×2, Rand 2,5 · 17,5",
      erwartet: { neu: 2, volumen: duennPlatteSoll(SCHUBLADE_KACHELN), ...pl(299, 119) },
    },
  ],
};
