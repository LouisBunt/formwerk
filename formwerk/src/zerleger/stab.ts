// STL-Zerleger 1.1 – Armierungsstab durch die Fugen (z. B. ein Ø-8-Stab längs in der Mittelebene). Rein,
// ohne Kern. Der Armierungs-Planer (werkzeuge/armierung-plan.ts) rechnet am ungeteilten Netz:
// 1. Achse: achseVorschlagen (Hauptachse + Pole der Unzugänglichkeit) – einmal je Netz, sie hängt weder von der
//    Mittelebene noch von den Schnitten ab. Liegt der Stab in Fugenebenen (Mittelebene, Längsfugen, siehe 4.), wird
//    sie in sie gelegt (Lage und Richtung projiziert) – der Kanal ist dann in den Teilen beiderseits eine offene Rinne,
//    der Stab wird beim Zusammenkleben eingelegt. Sonst läuft er geschlossen durch die Teile und tritt an jeder
//    Querfuge aus.
// 2. Probe: armierungPlanen mit zwei Punkten etwas vor und hinter dem Material – Stationen mit rMax (größter
//    Profilradius bei Wand ≥ w). Stab „auto“: der größte CFK-Stab aus dem Halbzeug-Katalog (steif und gerade, wie
//    die Vorgabe der Armierung), dessen Lauf mindestens die Hälfte des Materials überdeckt; sonst der gewählte.
// 3. Kanal: im längsten Lauf, an beiden Enden Endwand 5 vom Material, Profil „offen“ (Achteck – symmetrisch zur
//    Fugenebene, die flache Decke druckt ohne Stütze), ohne Fase, Luftrinne und Kegelende (der Stab wird eingelegt).
//    Er liegt auf derselben Geraden über demselben Material wie die Probe: dieselben Stationen, die Querschnitte kommen
//    aus ihrem Zwischenspeicher (ArmEinstellungen.stationen) – das Netz wird nur einmal je Gerade geschnitten.
//    Werkzeuge (Welt), Volumen analytisch, Sperrzone für die Dübel, Stablänge = Kanal − 2 · Klebekammer.
// 4. Längsfugen (Prüffund): Schnittebenen parallel zum Kanal (|a·n| < LAENGS_GRENZE, wie die Armierung)
//    sieht der Planer am ungeteilten Netz nicht. Je Zelle wird die Wand vom Kanal zu ihren inneren Grenzen gemessen;
//    bleibt weniger als w, kommt der Stab in die nächste solche Fuge (je Achse eine) und wird neu geplant. Geht das
//    nicht (schon eine Fuge dieser Achse), ist es ein Fehler.
// 5. In Fugenebenen (Mittelebene, Längsfuge) bekommt die Rinne die Längsfase (Sechseck am Rinnenmund gegen
//    den Elefantenfuß – die Hälften liegen auf der Schnittfläche), das Achteck richtet sich mit seinen Flächen nach der
//    Fuge aus. Volumen je Fuge + 2·f² je mm (zwei Dreiecke über den Seitenflächen des Achtecks).
// 6. Nachlese 1.1.1: Die Wand zur Haut rechnet den Querschnitt, der wirklich abgezogen wird – das nach der Fuge
//    ausgerichtete Achteck und die Spitzen der Längsfase (r + f in der Fugenebene, vorher fehlten bis 0,8 mm). Der
//    Planer bekommt sie als zusatzPunkte: sie zählen in Probe (rMax – ein zu großer Stab fällt weg wie sonst) und Kanal
//    (gemeldete Wand). Eine Fasenspitze gibt es nur, wo die Fuge an ihrer Seite der Achse liegt: bei versetzten Fugen
//    hat die Schicht über oder unter der Mittelebene die Längsfuge nicht – dort bleibt die Decke der Rinne ohne Kerbe
//    (Werkzeug mit nur einer Spitze, Volumen f² je mm und Seite).
// Probe, Achse und Kanal hängen nur vom Netz und ihren Eingaben ab und bleiben in `v.merker`.

import type { Halbzeug } from "../daten/halbzeuge.ts";
import { HALBZEUG_IDS, HALBZEUGE } from "../daten/halbzeuge.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { achseVorschlagen, achteckUmkreis, ARMIERUNG_START, type ArmPlan, armierungPlanen, kanalMass, type KanalMass, LAENGS_GRENZE, laengsfaseBreite, laengsfasePunkte, sperrzone, stueckWerkzeug, zahl } from "../werkzeuge/armierung-plan.ts";
import { lochSystem } from "../werkzeuge/bohrgeometrie.ts";
import { einheit, kreuz, laenge, mal, minus, plus, punkt } from "../werkzeuge/mathe.ts";
import type { Werkzeug } from "../werkzeuge/werkzeugbau.ts";
import type { Achse, Mittelebene, Sperrzone, Zelle, ZerlegerVorbereitung } from "./plan.ts";
import { tr, trMuster } from "../sprache/sprache.ts";

/** Fugenebene, in der die Stabachse liegt: x_achse = lage (Mittelebene oder Längsfuge). */
export interface StabFuge {
  achse: Achse;
  lage: number;
  mittelebene: boolean;
}

export interface ZerlegerStab {
  halbzeug: Halbzeug;
  auto: boolean; // „auto“ gewählt
  mass: KanalMass; // Kanal (Achteck, Zugabe stehend)
  mittelebene: boolean; // Rinne in der Mittelebene
  fugen: StabFuge[]; // Fugenebenen, in denen die Achse liegt (Rinne); leer = geschlossen durch die Teile
  kanalVon: Vec3;
  kanalBis: Vec3;
  start: Vec3; // Stab (Kanal ohne Klebekammern)
  ende: Vec3;
  laenge: number;
  handelslaenge: number | null;
  zuschnitt: string; // „1290 mm → 2-m-Stange“
  wand: number; // dünnste Wand am Kanal (zur Haut und zu Längsfugen außerhalb der Rinne)
  laengsfase: number; // Breite der Längsfase am Rinnenmund (0 = geschlossener Kanal)
  werkzeuge: Werkzeug[]; // Welt
  volumen: number; // analytisch, ganz im Material
  epoxidMl: number;
  sperrzone: Sperrzone;
  vorschau: Vec3[][]; // Achse und Ringe an den Kanalenden (Polylinien)
}

export const STAB_START = Object.freeze({
  endwand: ARMIERUNG_START.endwand, // 5 mm Material vor jedem Kanalende
  anteil: 0.5, // Auto: der Lauf muss mindestens die Hälfte des Materials überdecken
  probeVorlauf: 2, // mm: Probe-Achse beginnt so weit vor dem Material
});

/** Stäbe (keine Rohre, keine Gewinde) – wählbar als Stab. */
export const STAB_IDS: readonly string[] = HALBZEUG_IDS.filter((id) => HALBZEUGE[id].art === "stab");
/** Kandidaten für „auto“: CFK-Stäbe, größter Ø zuerst. */
export const STAB_AUTO_IDS: readonly string[] = STAB_IDS.filter((id) => HALBZEUGE[id].werkstoff === "cfk").sort((a, b) => HALBZEUGE[b].d - HALBZEUGE[a].d);

export const stabZaehler = { achsen: 0, proben: 0 }; // gerechnete Achsvorschläge und Proben – für Tests und Diagnose

const XYZ = ["X", "Y", "Z"] as const;
const einheitsVektor = (a: Achse): Vec3 => [a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0];
const fugeText = (f: StabFuge) => (f.mittelebene ? tr("der Mittelebene") : tr`der Fuge quer zu ${XYZ[f.achse]} bei ${zahl(f.lage)}`);

interface Probe {
  P1: Vec3;
  a: Vec3;
  plan: ArmPlan;
  stationen: Map<string, unknown>; // Querschnitte des Netzes (auch für den Kanal auf derselben Geraden)
  schluessel: string; // Fugen samt Fasenseiten und Wand – daran hängt auch der Kanal
  zusatz?: (r: number) => Vec3[]; // Querschnitt der Rinne für die Wand zur Haut (siehe rinnenPunkte)
}

const SEITE = 0.05; // mm neben der Achse: dort wird die Zelle gesucht, in der eine Fasenspitze liegt

/** t-Bereiche in [von, bis] der Geraden p + t·a, in denen sie an der Fuge `g` liegt: in einer Zelle, deren obere Grenze
 *  quer zu g.achse die Schnittebene bei g.lage ist (über ihr liegt dann die Nachbarzelle mit derselben Grenze). Wo eine
 *  Zelle über die Lage hinwegreicht – bei versetzten Fugen die andere Schicht –, gibt es die Fuge nicht. */
export function fugeBereiche(zellen: readonly Zelle[], g: Pick<StabFuge, "achse" | "lage">, p: Vec3, a: Vec3, von: number, bis: number): [number, number][] {
  const eps = 1e-6, c = g.achse;
  const stuecke: [number, number][] = [];
  for (const z of zellen) {
    if (!z.innen[c][1] || Math.abs(z.max[c] - g.lage) > eps) continue;
    let t0 = von, t1 = bis;
    for (let i = 0; i < 3 && t0 <= t1; i++) {
      if (i === c) continue;
      if (Math.abs(a[i]) < 1e-12) {
        if (p[i] < z.min[i] - eps || p[i] > z.max[i] + eps) t1 = -Infinity;
        continue;
      }
      const s0 = (z.min[i] - eps - p[i]) / a[i], s1 = (z.max[i] + eps - p[i]) / a[i];
      t0 = Math.max(t0, Math.min(s0, s1));
      t1 = Math.min(t1, Math.max(s0, s1));
    }
    if (t1 > t0) stuecke.push([t0, t1]);
  }
  stuecke.sort((x, y) => x[0] - y[0]);
  const aus: [number, number][] = [];
  for (const [t0, t1] of stuecke) {
    const l = aus[aus.length - 1];
    if (l && t0 <= l[1] + 1e-4) l[1] = Math.max(l[1], t1);
    else aus.push([t0, t1]);
  }
  return aus;
}

// Seiten der Fasenspitzen einer Fuge: +vg und −vg (vg = a × Fugennormale, liegt in der Fugenebene quer zur Achse)
const fasenSeiten = (a: Vec3, g: StabFuge): [Vec3, Vec3] => {
  const vg = kreuz(a, einheitsVektor(g.achse));
  return [vg, mal(vg, -1)];
};

/** Punkte des Querschnitts, den die Rinne in den Fugenebenen wirklich bekommt (Weltrichtungen quer zur Achse a): die
 *  Ecken des Achtecks, mit den Flächen nach der ersten Fuge ausgerichtet, und je Fuge die Spitzen der Längsfase bei
 *  r + f – nur an den Seiten, an denen die Fuge liegt (`seiten[i]`: +vg, −vg). Für die Wand zur Haut im Planer. */
export function rinnenPunkte(r: number, a: Vec3, fugen: readonly StabFuge[], seiten: readonly (readonly [boolean, boolean])[]): Vec3[] {
  const p = kanalQuerschnitt(r, a, einheitsVektor(fugen[0].achse), [], 0);
  const c = r + laengsfaseBreite(r);
  fugen.forEach((g, i) => {
    fasenSeiten(a, g).forEach((x, k) => {
      if (seiten[i][k]) p.push(mal(x, c));
    });
  });
  return p;
}

// Richtung kanonisch: größte Komponente positiv (wie der Armierungs-Planer)
function kanonisch(a: Vec3): Vec3 {
  const k = [0, 1, 2].reduce((b, i) => (Math.abs(a[i]) > Math.abs(a[b]) + 1e-9 ? i : b), 0);
  return a[k] < 0 ? mal(a, -1) : a;
}

// Achsvorschlag, einmal je Netz und Wand (Prüffund: er hing an der Mittelebene und wurde je Wahl neu gerechnet)
function achseHolen(v: ZerlegerVorbereitung, w: number, signal?: AbortSignal): { punkt: Vec3; richtung: Vec3 } | string {
  const schluessel = `stab-achse|${w}`;
  const alt = v.merker.get(schluessel) as { punkt: Vec3; richtung: Vec3 } | string | undefined;
  if (alt) return alt;
  let ergebnis: { punkt: Vec3; richtung: Vec3 } | string;
  try {
    stabZaehler.achsen++;
    const a = achseVorschlagen(v.vorb, { r: 2, w, signal });
    ergebnis = { punkt: a.punkt, richtung: a.richtung };
  } catch (e) {
    if (signal?.aborted) throw e;
    ergebnis = e instanceof Error ? e.message : String(e);
  }
  v.merker.set(schluessel, ergebnis);
  return ergebnis;
}

function probeRechnen(v: ZerlegerVorbereitung, ach: { punkt: Vec3; richtung: Vec3 }, fugen: readonly StabFuge[], zellen: readonly Zelle[], w: number, signal?: AbortSignal): Probe | string {
  // Gerade in den Fugenebenen (Lage und Richtung projiziert)
  let P = ach.punkt, a = ach.richtung;
  for (const f of fugen) {
    const n = einheitsVektor(f.achse);
    const inEbene = minus(a, mal(n, punkt(a, n)));
    if (laenge(inEbene) < 0.5) return f.mittelebene ? tr("Die Stabachse steht quer zur Mittelebene – Stab ohne Mittelebene planen") : tr`Die Stabachse steht quer zu ${fugeText(f)}`;
    a = kanonisch(einheit(inEbene));
    P = [...P] as Vec3;
    P[f.achse] = f.lage;
  }
  // Fasenspitzen: an welcher Seite der Achse liegt die Fuge irgendwo? (Der Kanal steht noch nicht fest – vorsichtig.)
  const seiten = fugen.map((g) => fasenSeiten(a, g).map((x) => fugeBereiche(zellen, g, plus(P, mal(x, SEITE)), a, -Infinity, Infinity).length > 0) as [boolean, boolean]);
  const schluessel = `stab-probe|${fugen.map((f, i) => `${f.achse}@${f.lage}:${seiten[i].map(Number).join("")}`).join(";") || "-"}|${w}`;
  const alt = v.merker.get(schluessel) as Probe | string | undefined;
  if (alt) return alt;
  let ergebnis: Probe | string;
  try {
    stabZaehler.proben++;
    // Ausdehnung des Netzes entlang der Achse (Punkte projiziert)
    const p = v.netz.positionen;
    let t0 = Infinity, t1 = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const t = (p[i] - P[0]) * a[0] + (p[i + 1] - P[1]) * a[1] + (p[i + 2] - P[2]) * a[2];
      if (t < t0) t0 = t;
      if (t > t1) t1 = t;
    }
    const P1 = plus(P, mal(a, t0 - STAB_START.probeVorlauf));
    const P2 = plus(P, mal(a, t1 + STAB_START.probeVorlauf));
    const stationen = stationenSpeicher(v);
    const richtung = a;
    const zusatz = fugen.length ? (r: number) => rinnenPunkte(r, richtung, fugen, seiten) : undefined;
    const plan = armierungPlanen(v.vorb, { halbzeug: "cfk-8", lage: "offen", w, fase: false, rinne: false, kegelende: false, achse: { von: P1, bis: P2 }, signal, stationen, zusatzPunkte: zusatz });
    ergebnis = plan.material[1] > plan.material[0] ? { P1, a, plan, stationen, schluessel, zusatz } : tr("Die Stabachse trifft das Netz nicht");
  } catch (e) {
    if (signal?.aborted) throw e;
    ergebnis = e instanceof Error ? e.message : String(e);
  }
  v.merker.set(schluessel, ergebnis);
  return ergebnis;
}

// Querschnitte je Netz (alle Proben und Kanäle teilen sie: dieselbe Gerade – etwa die Achse, die schon in der Fuge
// liegt, in die sie gelegt wird – schneidet das Netz nur einmal). Höchstens STATIONEN_MAX, dann von vorn.
const STATIONEN_MAX = 20_000;
function stationenSpeicher(v: ZerlegerVorbereitung): Map<string, unknown> {
  let m = v.merker.get("stab-stationen") as Map<string, unknown> | undefined;
  if (!m || m.size > STATIONEN_MAX) v.merker.set("stab-stationen", (m = new Map()));
  return m;
}

// Längster Lauf zusammenhängender Stationen im Material mit rMax ≥ r (t-Bereich ab P1). Ein Lauf reicht eine halbe
// Station über seine letzte gute Station hinaus – das stimmt, wo sich der Querschnitt allmählich verjüngt (dort fehlt
// höchstens etwas Wand). Springt er aber (Absatz, Stirnfläche, Spalt), läge das Kanalende hinter dem letzten geprüften
// Querschnitt in der Luft oder im dünnen Fortsatz: Passt das Profil an einer Station innerhalb der Endwand hinter dem
// Lauf nicht einmal ohne volle Wand (rMax < r − w/2: an der Haut bliebe weniger als etwa die halbe Wand), endet der
// Lauf mit der Endwand vor der letzten Station, an der es noch passt.
// Rückgabe: Kanalbereich [t0, t1] und die Länge des Laufs wie gemessen (für die Auto-Regel „halbe Länge“ – die Endwand
// vor einem Absatz soll die Stabwahl nicht ändern).
function lauf(pr: ArmPlan, r: number, w: number): [number, number, number] | null {
  const st = pr.stationen;
  if (st.length < 2) return null;
  const schritt = st[1].t - st[0].t;
  const E = STAB_START.endwand;
  const passt = (x: ArmPlan["stationen"][number]) => !x.spalt && x.rMax >= r - w / 2;
  // Laufende an Station q in Richtung d (±1): t des Endes
  const ende = (q: number, d: 1 | -1): number => {
    let letzte = q;
    for (let i = q + d; i >= 0 && i < st.length && Math.abs(st[i].t - st[q].t) <= E + 1e-9; i += d) {
      if (!passt(st[i])) return st[letzte].t - d * E; // Absatz zwischen `letzte` und i
      letzte = i;
    }
    return st[q].t + (d * schritt) / 2;
  };
  let best: [number, number, number] | null = null;
  for (let j = 0; j < st.length; ) {
    if (st[j].spalt || st[j].rMax < r) {
      j++;
      continue;
    }
    let q = j;
    while (q + 1 < st.length && !st[q + 1].spalt && st[q + 1].rMax >= r) q++;
    const t0 = Math.max(pr.material[0], ende(j, -1)), t1 = Math.min(pr.material[1], ende(q, 1));
    const gemessen = Math.min(pr.material[1], st[q].t + schritt / 2) - Math.max(pr.material[0], st[j].t - schritt / 2);
    if (t1 > t0 && (!best || t1 - t0 > best[1] - best[0])) best = [t0, t1, gemessen];
    j = q + 1;
  }
  return best;
}

// Stab und Kanalbereich aus der Probe: auto = größter CFK mit Lauf über die halbe Länge, sonst der gewählte
function stabWaehlen(probe: Probe, wahl: string, w: number): { id: string; cs: number; ce: number } | string {
  const pr = probe.plan;
  const [m0, m1] = pr.material;
  const k = ARMIERUNG_START.klebekammer;
  const bereichFuer = (id: string) => {
    const h = HALBZEUGE[id];
    const r = kanalMass(h.d, h.klebespalt, "offen").r;
    const l = lauf(pr, r, w);
    if (!l) return null;
    const cs = Math.max(l[0], m0 + STAB_START.endwand), ce = Math.min(l[1], m1 - STAB_START.endwand);
    return ce - cs > 2 * k + 1 ? { cs, ce, lauf: l[2] } : null;
  };
  if (wahl === "auto") {
    for (const x of STAB_AUTO_IDS) {
      const b = bereichFuer(x);
      if (b && b.lauf >= STAB_START.anteil * (m1 - m0)) return { id: x, cs: b.cs, ce: b.ce };
    }
    return tr`auch ${HALBZEUGE[STAB_AUTO_IDS[STAB_AUTO_IDS.length - 1]].name} hat keinen Lauf über die halbe Länge (Wand ≥ ${zahl(w)} mm) – das Teil ist zu dünn`;
  }
  const b = bereichFuer(wahl);
  return b ? { id: wahl, cs: b.cs, ce: b.ce } : tr`${HALBZEUGE[wahl].name} passt nirgends mit ${zahl(w)} mm Wand – kleineren Stab wählen`;
}

// Kanal auf der Geraden der Probe (ihre Querschnitte aus dem Zwischenspeicher)
function kanalPlanen(v: ZerlegerVorbereitung, probe: Probe, id: string, cs: number, ce: number, w: number, signal?: AbortSignal): ArmPlan {
  const von = plus(probe.P1, mal(probe.a, cs)), bis = plus(probe.P1, mal(probe.a, ce));
  const schluessel = `stab|${id}|${von.join(",")}|${bis.join(",")}|${probe.schluessel}`; // mit Fugen: an ihnen hängen die Zusatzpunkte
  let plan = v.merker.get(schluessel) as ArmPlan | undefined;
  if (!plan) {
    plan = armierungPlanen(v.vorb, { halbzeug: id, lage: "offen", w, fase: false, rinne: false, kegelende: false, achse: { von, bis }, signal, stationen: probe.stationen, zusatzPunkte: probe.zusatz });
    v.merker.set(schluessel, plan);
  }
  return plan;
}

/** Querschnitt des Kanals als Eckpunkte relativ zur Achse (Welt): Achteck (Flächen ⊥ u) und je Fuge die Längsfase. */
export function kanalQuerschnitt(r: number, a: Vec3, u0: Vec3, fugen: readonly StabFuge[], f: number): Vec3[] {
  const u = einheit(minus(u0, mal(a, punkt(u0, a)))), v = kreuz(a, u);
  const R = achteckUmkreis(r);
  const p: Vec3[] = Array.from({ length: 8 }, (_, k) => {
    const t = Math.PI / 8 + (k * Math.PI) / 4;
    return plus(mal(u, R * Math.cos(t)), mal(v, R * Math.sin(t)));
  });
  for (const g of fugen) {
    const ug = einheitsVektor(g.achse), vg = kreuz(a, ug);
    for (const [x, y] of laengsfasePunkte(r, f)) p.push(plus(mal(ug, x), mal(vg, y)));
  }
  return p;
}

/** Wand vom Kanal (von → bis, Querschnitt `profil`) zu den Längsfugen: je Zelle das Achsstück in ihr, dort der Abstand
 *  zu ihren inneren Grenzen quer zu Achsen mit |a·e| < LAENGS_GRENZE (die übrigen kreuzt der Kanal als Querfugen) –
 *  linear entlang des Stücks, also an seinen Enden am kleinsten. Fugen, in denen der Stab liegt, zählen nicht. Je Fuge
 *  die dünnste Wand (negativ: die Fuge schneidet den Kanal an) und die Zellen, an denen sie vorkommt. */
export function laengsfugenWand(zellen: readonly Zelle[], von: Vec3, bis: Vec3, profil: readonly Vec3[], fugen: readonly StabFuge[]): { achse: Achse; lage: number; wand: number; abstand: number; zellen: number[] }[] {
  const d = minus(bis, von), L = laenge(d);
  if (!(L > 0)) return [];
  const a = mal(d, 1 / L);
  const aus = new Map<string, { achse: Achse; lage: number; wand: number; abstand: number; zellen: number[] }>();
  const eps = 1e-6;
  for (const z of zellen) {
    // Achsstück in der Zelle (Strahl gegen Quader, mit Toleranz: Punkte auf einer Grenze gehören zu beiden Zellen)
    let t0 = 0, t1 = L;
    for (let i = 0; i < 3 && t0 <= t1; i++) {
      if (Math.abs(a[i]) < 1e-12) {
        if (von[i] < z.min[i] - eps || von[i] > z.max[i] + eps) t1 = -1;
        continue;
      }
      const s0 = (z.min[i] - eps - von[i]) / a[i], s1 = (z.max[i] + eps - von[i]) / a[i];
      t0 = Math.max(t0, Math.min(s0, s1));
      t1 = Math.min(t1, Math.max(s0, s1));
    }
    if (!(t1 >= t0)) continue;
    for (const c of [0, 1, 2] as const) {
      if (Math.abs(a[c]) >= LAENGS_GRENZE) continue;
      const hoch = Math.max(...profil.map((q) => q[c])), tief = Math.max(...profil.map((q) => -q[c]));
      for (const seite of [0, 1] as const) {
        if (!z.innen[c][seite]) continue;
        const lage = seite ? z.max[c] : z.min[c];
        if (fugen.some((f) => f.achse === c && Math.abs(f.lage - lage) < 1e-6)) continue;
        let wand = Infinity, abstand = Infinity;
        for (const t of [t0, t1]) {
          const x = von[c] + a[c] * t;
          wand = Math.min(wand, seite ? lage - x - hoch : x - lage - tief);
          abstand = Math.min(abstand, Math.abs(lage - x));
        }
        const k = `${c}|${lage}`;
        const alt = aus.get(k);
        if (!alt) aus.set(k, { achse: c, lage, wand, abstand, zellen: [z.index] });
        else {
          alt.wand = Math.min(alt.wand, wand);
          alt.abstand = Math.min(alt.abstand, abstand);
          if (!alt.zellen.includes(z.index)) alt.zellen.push(z.index);
        }
      }
    }
  }
  return [...aus.values()].sort((p, q) => p.wand - q.wand);
}

/** Stab planen (siehe Kopf). `wahl`: „auto“ oder eine Halbzeug-Id (Stab). Kein Stab → Warnung, stab null. */
export function stabPlanen(v: ZerlegerVorbereitung, o: { wahl: string; mittelebene: Mittelebene | null; zellen: readonly Zelle[]; w: number; signal?: AbortSignal }): { stab: ZerlegerStab | null; fehler: string[]; warnungen: string[]; hinweise: string[] } {
  const fehler: string[] = [], warnungen: string[] = [], hinweise: string[] = [];
  const nichts = (text: string) => (warnungen.push(tr`Kein Stab: ${text}`), { stab: null, fehler, warnungen, hinweise });
  const auto = o.wahl === "auto";
  if (!auto && !STAB_IDS.includes(o.wahl)) throw new Error(tr`Stab „${o.wahl}“ gibt es nicht (auto, ${STAB_IDS.join(", ")})`);
  const ach = achseHolen(v, o.w, o.signal);
  if (typeof ach === "string") return nichts(ach);
  const fl = (r: number) => laengsfaseBreite(r); // Längsfase (wie armierungPlanen)
  let fugen: StabFuge[] = o.mittelebene ? [{ achse: o.mittelebene.achse, lage: o.mittelebene.lage, mittelebene: true }] : [];
  const gerueckt: string[] = []; // Hinweise: in welche Längsfuge der Stab kam und warum
  let id = "", plan: ArmPlan | null = null, walls: ReturnType<typeof laengsfugenWand> = [];
  for (let runde = 0; ; runde++) {
    const probe = probeRechnen(v, ach, fugen, o.zellen, o.w, o.signal);
    if (typeof probe === "string") return nichts(`${probe}${gerueckt.length ? ` (${gerueckt.join("; ")})` : ""}`);
    const wahl = stabWaehlen(probe, o.wahl, o.w);
    if (typeof wahl === "string") return nichts(`${wahl}${gerueckt.length ? ` (${gerueckt.join("; ")})` : ""}`);
    id = wahl.id;
    plan = kanalPlanen(v, probe, id, wahl.cs, wahl.ce, o.w, o.signal);
    const teil = plan.teile[0];
    if (!teil) return nichts(tr("der Armierungs-Planer findet keinen Kanal"));
    const u = fugen.length ? einheitsVektor(fugen[0].achse) : teil.u;
    walls = laengsfugenWand(o.zellen, plan.kanalVon, plan.kanalBis, kanalQuerschnitt(plan.mass.r, plan.achse.richtung, u, fugen, fl(plan.mass.r)), fugen);
    // Längsfugen mit zu dünner Wand: in die nächste Fuge je freier Achse legen (höchstens zwei Achsen quer zum Stab)
    const neu = new Map<Achse, (typeof walls)[number]>();
    for (const x of walls)
      if (x.wand < o.w - 1e-9 && !fugen.some((f) => f.achse === x.achse) && (!neu.has(x.achse) || x.abstand < neu.get(x.achse)!.abstand)) neu.set(x.achse, x);
    if (!neu.size || runde >= 2) break;
    for (const x of neu.values()) {
      fugen = [...fugen, { achse: x.achse, lage: x.lage, mittelebene: false }];
      const wo = tr`in die Fuge quer zu ${XYZ[x.achse]} bei ${zahl(x.lage)} gelegt`;
      gerueckt.push(x.wand < 0 ? tr`${wo} – sonst schnitte sie den Kanal längs auf` : tr`${wo} – sonst nur ${zahl(x.wand)} mm Wand zu ihr (mindestens ${zahl(o.w)})`);
    }
  }
  const teil = plan!.teile[0];
  // Längsfugen, die bleiben: zu dünn → Fehler (in eine zweite Fuge derselben Achse kann der Stab nicht)
  for (const x of walls)
    if (x.wand < o.w - 1e-9)
      fehler.push(tr`Stab: ${x.wand < 0 ? tr`die Fuge quer zu ${XYZ[x.achse]} bei ${zahl(x.lage)} schneidet den Kanal an` : tr`nur ${zahl(x.wand)} mm Wand zur Fuge quer zu ${XYZ[x.achse]} bei ${zahl(x.lage)}`} (Zellen ${x.zellen.map((z) => z + 1).join(", ")}) – mindestens ${zahl(o.w)} mm: Schnitt verschieben oder kleineren Stab`);
  // Der Planer sieht nur das ungeteilte Netz: „geschlossen“ stimmt nicht – die Schnitte öffnen den Kanal (unten geprüft)
  const geschlossen = trMuster("Kanal in Teil „{0}“ geschlossen");
  for (const f of plan!.fehler) if (!geschlossen.test(f.text)) fehler.push(tr`Stab: ${f.text}`);
  for (const x of plan!.warnungen) warnungen.push(tr`Stab: ${x.text}`);
  // Ohne Fugenebene muss der Kanal mindestens eine Schnittfläche kreuzen – sonst wäre er im Teil eingeschlossen
  const von = plan!.kanalVon, bis = plan!.kanalBis;
  if (!fugen.length) {
    const drin = o.zellen.find((z) => [von, bis].every((p) => p.every((x, i) => x >= z.min[i] - 1e-9 && x <= z.max[i] + 1e-9)));
    if (drin) fehler.push(tr`Stab: der Kanal liegt ganz in Zelle ${drin.index + 1} und wäre geschlossen – mehr Schnitte oder Mittelebene`);
  }
  // Werkzeuge: geschlossen wie geplant; in Fugenebenen das Achteck nach der (ersten) Fuge ausgerichtet und die Längsfase
  // – je Fuge über die Stücke des Kanals, an denen sie liegt: beide Spitzen (Sechseck, 2·f² je mm) oder, wo die Schicht
  // an einer Seite die Fuge nicht hat (versetzte Fugen), nur die Spitze der anderen Seite (f² je mm)
  const r = plan!.mass.r, f = fugen.length ? fl(r) : 0;
  let werkzeuge = teil.werkzeuge, volumen = plan!.werkzeugVolumen;
  if (fugen.length) {
    const O = plan!.achse.start, a = plan!.achse.richtung;
    const sys = (n: Vec3) => lochSystem(O, mal(a, -1), { oben: n });
    const kanal = teil.stuecke.find((x) => x.form === "kanal")!;
    werkzeuge = teil.stuecke.map((x) => stueckWerkzeug(x, sys(einheitsVektor(fugen[0].achse))));
    for (const g of fugen) {
      const [plusSeite, minusSeite] = fasenSeiten(a, g).map((x) => fugeBereiche(o.zellen, g, plus(O, mal(x, SEITE)), a, kanal.von, kanal.bis));
      for (const [t0, t1, seite] of fasenStuecke(plusSeite, minusSeite)) {
        werkzeuge.push(stueckWerkzeug({ form: "laengsfase", r, f, von: t0, bis: t1, ...(seite ? { seite } : {}) }, sys(einheitsVektor(g.achse))));
        volumen += (seite ? 1 : 2) * f * f * (t1 - t0);
      }
    }
  }
  const wand = Math.min(plan!.wand.min, ...walls.map((x) => x.wand));
  const zone = sperrzone(plan!)[0];
  const stab: ZerlegerStab = {
    halbzeug: HALBZEUGE[id], auto, mass: plan!.mass, mittelebene: fugen.some((g) => g.mittelebene), fugen, kanalVon: von, kanalBis: bis,
    start: plan!.stab.start, ende: plan!.stab.ende, laenge: plan!.stab.laenge, handelslaenge: plan!.stab.handelslaenge, zuschnitt: plan!.stab.hinweis,
    wand, laengsfase: f, werkzeuge, volumen, epoxidMl: plan!.epoxidMl, sperrzone: zone,
    vorschau: [[von, bis], stabRing(von, plan!.achse.richtung, r), stabRing(bis, plan!.achse.richtung, r)],
  };
  hinweise.push(...gerueckt.map((x) => tr`Stab ${x}`));
  hinweise.push(tr`Stab ${stab.halbzeug.name} × ${zahl(stab.laenge, 0)} mm (${stab.zuschnitt}) ${stabOrt(stab)}; Kanal Ø ${zahl(stab.mass.D, 2)} achteckig${f ? tr`, Längsfase ${zahl(f, 2)}` : ""}, Wand ≥ ${zahl(stab.wand, 1)} mm, Epoxid ≈ ${zahl(stab.epoxidMl, 1)} ml`);
  return { stab, fehler, warnungen, hinweise };
}

// Stücke der Längsfase aus den Bereichen der beiden Seiten (+vg, −vg): [von, bis, Seite] – 0 beide Spitzen, ±1 nur eine
function fasenStuecke(plusSeite: readonly [number, number][], minusSeite: readonly [number, number][]): [number, number, 0 | 1 | -1][] {
  const grenzen = [...new Set([...plusSeite, ...minusSeite].flat())].sort((x, y) => x - y);
  const drin = (l: readonly [number, number][], t: number) => l.some(([t0, t1]) => t > t0 && t < t1);
  const aus: [number, number, 0 | 1 | -1][] = [];
  for (let i = 0; i + 1 < grenzen.length; i++) {
    const t0 = grenzen[i], t1 = grenzen[i + 1];
    if (t1 - t0 < 1e-6) continue;
    const p = drin(plusSeite, (t0 + t1) / 2), m = drin(minusSeite, (t0 + t1) / 2);
    if (!p && !m) continue;
    const seite = p && m ? 0 : p ? 1 : -1;
    const l = aus[aus.length - 1];
    if (l && l[2] === seite && t0 - l[1] < 1e-6) l[1] = t1;
    else aus.push([t0, t1, seite]);
  }
  return aus;
}

/** Wo der Stab liegt und wie er montiert wird (Hinweis, Info, Meldung). */
export function stabOrt(s: Pick<ZerlegerStab, "fugen">): string {
  if (!s.fugen.length) return tr("längs durch die Fugen – beim Zusammenstecken einfädeln");
  const nur = s.fugen.length === 1 && s.fugen[0].mittelebene;
  return tr`in ${s.fugen.map(fugeText).join(" und ")} – Rinne in ${nur ? tr("beiden Hälften") : tr("den Teilen beiderseits")}, beim Kleben einlegen`;
}

/** Ring um die Stabachse (Vorschau): n Punkte im Abstand r in der Ebene quer zur Achse am Punkt p. */
export function stabRing(p: Vec3, a: Vec3, r: number, n = 16): Vec3[] {
  const h: Vec3 = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = einheit(kreuz(a, h)), w = kreuz(a, u);
  return Array.from({ length: n + 1 }, (_, i) => plus(p, plus(mal(u, r * Math.cos((2 * Math.PI * i) / n)), mal(w, r * Math.sin((2 * Math.PI * i) / n)))));
}
