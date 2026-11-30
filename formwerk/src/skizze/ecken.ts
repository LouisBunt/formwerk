// Ecken abrunden/fasen und Versatz in der Skizze als reine Modell-Funktionen.
//
// Ecke: Die Löser-Hülle meldet `ecke` als „nicht unterstützt“, darum baut Formwerk die Ecke selbst –
// aber parametrisch, mit Bedingungen: Die beiden Linien enden an neuen Tangentenpunkten, der alte Eckpunkt bleibt als
// virtuelle Ecke (Hilfspunkt mit punktAufKurve an beiden Linien) und trägt weiter seine Bedingungen und Maße. Längen-
// maße der Linien werden zu Abständen zwischen ihren (virtuellen) Ecken, so bleibt ein 60×40-Rechteck 60×40.
// - Rundung: Bogen plus zweimal tangential; die erste Rundung eines Laufs bekommt ein Radius-Maß, die weiteren
//   „gleich“ zur ersten (wie Fusion). Freiheitsgrade: unverändert.
// - Fase: Linie zwischen den Tangentenpunkten, beide Schenkel als Abstand zur virtuellen Ecke bemaßt.
// - „gleich“ (Linienlänge) und „mittelpunkt“ an einer gekürzten Linie fallen weg (Meldung „n Bedingungen entfernt“).
//
// Versatz: Kette = zusammenhängende Elemente ab dem gewählten; der Löser versetzt, Formwerk legt die Ziele mit
// geteilten Ecken an und merkt sich die Kette am Maß „versatz“ (skizze/modell.ts rechnet sie nach jedem Lösen neu).

import * as G from "./geom2d.ts";
import { loesenMitBefund, type SkElement, type SkizzenModell, type SkMass, type VersatzForm, versatzRechnen } from "./modell.ts";
import { Bau, elementVon, formVon, punktLage, type UV } from "./skizze.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

const EPS = 1e-9;
const mm = (v: number) => (Math.floor(v * 1000 + 1e-9) / 1000).toLocaleString(gebiet(), { maximumFractionDigits: 3 });

export type EckErgebnis = { modell: SkizzenModell; bogen?: number; entfernt: number; hinweis?: string } | { fehler: string };

// Die beiden Elemente an einem Punkt (genau zwei Linien/Bögen enden dort), sonst null
// Gehört eines der Elemente zu den (berechneten) Zielen eines Versatzes?
const anVersatzZiel = (m: SkizzenModell, els: readonly SkElement[]) => m.masse.some((x) => x.art === "versatz" && els.some((e) => x.ziele?.includes(e.n)));

// ── Ecke an einem Versatz-Ziel (1.1) ────────────────────────────────────────────────────────────────────────────
// Ein Ziel folgt seiner Quelle – eine eigene Ecke nur am Ziel kann der Versatz nicht tragen. Rundung: Formwerk rundet die
// Quell-Ecke so, dass der versetzte Bogen genau den gewünschten Radius bekommt (konzentrisch, also r − Abstand bzw.
// r + Abstand – welches, prüft das Ergebnis selbst nach); der Versatz bleibt, die Wand bleibt überall gleich dick. Die
// Quelle bekommt dabei ihr eigenes Radius-Maß (nie „gleich“ zur ersten Rundung eines Laufs: ihr Radius ist ein anderer),
// und das Ergebnis nennt als `bogen` den Bogen am Ziel – den, der den gewünschten Radius hat; er trägt kein eigenes Maß,
// darum ist er nie die „erste“ Rundung eines Laufs (skizze/werkzeuge.ts eckeBefehl). Geht das nicht (außen ist der
// Radius kleiner als der Abstand, oder ein weiterer Versatz derselben Quelle, etwa eine Wand um eine Mittellinie, könnte
// der gerundeten Quelle nicht folgen und würde still gelöst) und bei Fasen (deren Schenkel ändern sich beim Versetzen mit
// dem Winkel), löst Formwerk nur den Versatz dieser Kette und baut die Ecke am Ziel selbst. Beides sagt der Hinweis.
interface ZielEcke {
  x: SkMass; // der Versatz
  quellPunkt: number; // Ecke der Quelle zwischen den beiden Quell-Elementen
}
function versatzZielEcke(m: SkizzenModell, an: readonly [SkElement, SkElement]): ZielEcke | null {
  for (const x of m.masse) {
    if (x.art !== "versatz" || !x.quellen || !x.ziele) continue;
    const i1 = x.ziele.indexOf(an[0].n), i2 = x.ziele.indexOf(an[1].n);
    if (i1 < 0 || i2 < 0) continue;
    const q1 = elementVon(m, x.quellen[i1]), q2 = elementVon(m, x.quellen[i2]);
    if (!q1 || !q2) continue;
    const ende = (e: SkElement) => (e.art === "linie" ? [e.p[0], e.p[1]] : e.art === "bogen" ? [e.p[1], e.p[2]] : []);
    const gemeinsam = ende(q1).filter((n) => ende(q2).includes(n));
    const p = gemeinsam.find((n) => eckElemente(m, n)?.every((e) => e.n === q1.n || e.n === q2.n));
    if (p !== undefined) return { x, quellPunkt: p };
  }
  return null;
}
// Den Versatz lösen (die Ziele bleiben als freie Elemente stehen, wo sie sind)
const versatzLoesen = (m: SkizzenModell, x: SkMass): SkizzenModell => ({ ...m, masse: m.masse.filter((y) => y.n !== x.n) });
// Das Ziel-Element von Versatz n, das zum Quell-Element `quelle` gehört, samt Radius – nur ein Bogen
function zielBogen(m: SkizzenModell, n: number, quelle: number): { n: number; r: number } | null {
  const x = m.masse.find((y) => y.n === n);
  const j = x?.quellen?.indexOf(quelle) ?? -1;
  const z = j >= 0 ? elementVon(m, x!.ziele![j]) : undefined;
  return z?.art === "bogen" ? { n: z.n, r: G.abstand(punktLage(m, z.p[0]), punktLage(m, z.p[1])) } : null;
}
const versatzNummern = (m: SkizzenModell) => m.masse.flatMap((y) => (y.art === "versatz" ? [y.n] : []));
function rundenAmVersatzZiel(m: SkizzenModell, punkt: number, an: readonly [SkElement, SkElement], r: number, erste?: number): EckErgebnis {
  const z = versatzZielEcke(m, an);
  const x = z?.x ?? m.masse.find((y) => y.art === "versatz" && an.some((e) => y.ziele?.includes(e.n)))!;
  let andererVersatz = false; // die Quelle ließe sich runden, ein weiterer Versatz könnte aber nicht folgen
  if (z) {
    const vorher = versatzNummern(m);
    for (const rq of [r - x.wert, r + x.wert]) {
      if (!(rq > 1e-9)) continue;
      const e = eckeRunden(m, z.quellPunkt, rq);
      if ("fehler" in e || e.bogen === undefined) continue;
      const zb = zielBogen(e.modell, x.n, e.bogen);
      if (!zb || Math.abs(zb.r - r) > 1e-6) continue;
      const nachher = versatzNummern(e.modell);
      if (vorher.some((n) => !nachher.includes(n))) {
        andererVersatz = true;
        continue;
      }
      return { ...e, bogen: zb.n, hinweis: tr`Ecke über die Quelle gerundet: dort R ${mm(rq)}, am Versatz R ${mm(r)} – der Versatz bleibt` };
    }
  }
  const e = eckeRunden(versatzLoesen(m, x), punkt, r, erste);
  if ("fehler" in e) return e;
  const grund = andererVersatz ? tr("ein weiterer Versatz derselben Quelle könnte dieser Rundung nicht folgen") : tr("an der Quelle gäbe es diese Rundung nicht");
  return { ...e, hinweis: tr`Versatz gelöst (${grund}) – die Ecke gilt nur hier; Strg+Z holt den Versatz zurück` };
}

export function eckElemente(m: SkizzenModell, punkt: number): [SkElement, SkElement] | null {
  const an = m.elemente.filter((e) => (e.art === "linie" ? e.p.includes(punkt) : e.art === "bogen" ? e.p[1] === punkt || e.p[2] === punkt : false));
  if (an.length !== 2) return null;
  if (m.elemente.some((e) => e.art !== "linie" && e.p[0] === punkt)) return null;
  return [an[0], an[1]];
}

// Nächster Eckpunkt eines angeklickten Elements (Endpunkt mit genau zwei Elementen)
export function eckeAm(m: SkizzenModell, element: number, p: UV): number | null {
  const e = elementVon(m, element);
  if (!e || e.art === "kreis") return null;
  const enden = e.art === "linie" ? [e.p[0], e.p[1]] : [e.p[1], e.p[2]];
  const best = enden.map((n) => ({ n, d: G.abstand(punktLage(m, n), p) })).sort((a, b) => a.d - b.d)[0];
  return best ? best.n : null;
}

// Ein Schenkel der Ecke: Linie oder Bogen, der am Eckpunkt p endet. weg = Einheitsrichtung von der Ecke weg (beim Bogen
// die Tangente), Parameter t = Abstand (Linie) bzw. Winkel (Bogen) von der Ecke aus, 0 < t ≤ tmax.
interface Schenkel {
  e: SkElement;
  ende: number; // Index des Eckpunkts in e.p
  p: G.P2;
  weg: G.P2;
  tmax: number;
  laenge?: number; // Linie
  c?: G.P2; // Bogen: Mitte, Radius, Laufsinn von der Ecke weg (true = gegen den Uhrzeigersinn)
  R?: number;
  ccw?: boolean;
}
const kr = (a: G.P2, b: G.P2) => a[0] * b[1] - a[1] * b[0];
const sk = (a: G.P2, b: G.P2) => a[0] * b[0] + a[1] * b[1];
const dreh = (v: G.P2, w: number): G.P2 => [v[0] * Math.cos(w) - v[1] * Math.sin(w), v[0] * Math.sin(w) + v[1] * Math.cos(w)];
const ZWEI_PI = 2 * Math.PI;
const modTau = (w: number) => ((w % ZWEI_PI) + ZWEI_PI) % ZWEI_PI;

function schenkel(m: SkizzenModell, e: SkElement, punkt: number): Schenkel | null {
  const p = punktLage(m, punkt);
  if (e.art === "linie") {
    const ende = e.p[0] === punkt ? 0 : 1;
    const q = punktLage(m, e.p[1 - ende]);
    const l = G.abstand(p, q);
    if (l <= EPS) return null;
    return { e, ende, p, weg: [(q[0] - p[0]) / l, (q[1] - p[1]) / l], tmax: l, laenge: l };
  }
  if (e.art !== "bogen") return null;
  const ende = e.p[1] === punkt ? 1 : 2;
  const c = punktLage(m, e.p[0]);
  const R = G.abstand(c, p);
  if (R <= EPS) return null;
  const ccw = ende === 1; // von a aus läuft der Bogen gegen den Uhrzeigersinn
  const r: G.P2 = [(p[0] - c[0]) / R, (p[1] - c[1]) / R];
  const weg: G.P2 = ccw ? [-r[1], r[0]] : [r[1], -r[0]];
  const f = formVon(m, e) as G.Bogen;
  return { e, ende, p, weg, tmax: G.sweep(f), c, R, ccw };
}
// Punkt beim Parameter t bzw. Parameter eines Punkts (auf der Kurve oder ihrer Verlängerung)
function punktBeiT(s: Schenkel, t: number): G.P2 {
  if (s.c === undefined) return [s.p[0] + s.weg[0] * t, s.p[1] + s.weg[1] * t];
  const v = dreh([s.p[0] - s.c[0], s.p[1] - s.c[1]], s.ccw ? t : -t);
  return [s.c[0] + v[0], s.c[1] + v[1]];
}
function tVon(s: Schenkel, x: G.P2): number {
  if (s.c === undefined) return sk([x[0] - s.p[0], x[1] - s.p[1]], s.weg);
  const a: G.P2 = [s.p[0] - s.c[0], s.p[1] - s.c[1]], b: G.P2 = [x[0] - s.c[0], x[1] - s.c[1]];
  const w = Math.atan2(kr(a, b), sk(a, b));
  return modTau(s.ccw ? w : -w);
}
// Ein Bogen darf nicht ganz aufgebraucht werden (seine Enden fielen zusammen, der Rest wäre ein Vollkreis); eine Linie
// bis zu ihrem Ende wie bisher
const imSchenkel = (s: Schenkel, t: number) => t > 1e-9 && (s.c === undefined ? t <= s.tmax + 1e-9 : t < s.tmax - 1e-9);

// Winkel zwischen den Schenkeln an der Ecke (0 = Spitze, π = gerade weiter); Normale je Schenkel zur Innenseite
function eckWinkel(s1: Schenkel, s2: Schenkel) {
  return Math.acos(Math.max(-1, Math.min(1, sk(s1.weg, s2.weg))));
}
function innen(s: Schenkel, zu: Schenkel): G.P2 {
  const n: G.P2 = [-s.weg[1], s.weg[0]];
  return sk(n, zu.weg) >= 0 ? n : [-n[0], -n[1]];
}

// Rundung: Mitte = Schnitt der um r nach innen versetzten Schenkel (Linie → Parallele, Bogen → Kreis R ± r), die der
// Ecke nächste Lösung, deren Tangentenpunkte auf beiden Schenkeln liegen
type Versetzt = { art: "linie"; a: G.P2; d: G.P2 } | { art: "kreis"; c: G.P2; r: number };
function versetzt(s: Schenkel, n: G.P2, r: number): Versetzt | null {
  if (s.c === undefined) return { art: "linie", a: [s.p[0] + n[0] * r, s.p[1] + n[1] * r], d: s.weg };
  const zurMitte = sk(n, [s.c[0] - s.p[0], s.c[1] - s.p[1]]) > 0;
  const rr = zurMitte ? s.R! - r : s.R! + r;
  return rr > EPS ? { art: "kreis", c: s.c, r: rr } : null;
}
function schneiden(a: Versetzt, b: Versetzt): G.P2[] {
  if (a.art === "linie" && b.art === "linie") {
    const k = kr(a.d, b.d);
    if (Math.abs(k) <= 1e-12) return [];
    const t = kr([b.a[0] - a.a[0], b.a[1] - a.a[1]], b.d) / k;
    return [[a.a[0] + a.d[0] * t, a.a[1] + a.d[1] * t]];
  }
  if (a.art === "kreis" && b.art === "linie") return schneiden(b, a);
  if (a.art === "linie" && b.art === "kreis") {
    const f: G.P2 = [a.a[0] - b.c[0], a.a[1] - b.c[1]];
    const pp = sk(f, a.d), q = sk(f, f) - b.r * b.r;
    const D = pp * pp - q;
    if (D < -1e-12) return [];
    const w = Math.sqrt(Math.max(0, D));
    return [-pp - w, -pp + w].map((t): G.P2 => [a.a[0] + a.d[0] * t, a.a[1] + a.d[1] * t]);
  }
  const k1 = a as Extract<Versetzt, { art: "kreis" }>, k2 = b as Extract<Versetzt, { art: "kreis" }>;
  const d = G.abstand(k1.c, k2.c);
  if (d <= EPS || d > k1.r + k2.r + 1e-9 || d < Math.abs(k1.r - k2.r) - 1e-9) return [];
  const x = (d * d + k1.r * k1.r - k2.r * k2.r) / (2 * d);
  const h = Math.sqrt(Math.max(0, k1.r * k1.r - x * x));
  const e: G.P2 = [(k2.c[0] - k1.c[0]) / d, (k2.c[1] - k1.c[1]) / d];
  const fuss: G.P2 = [k1.c[0] + e[0] * x, k1.c[1] + e[1] * x];
  return [[fuss[0] - e[1] * h, fuss[1] + e[0] * h], [fuss[0] + e[1] * h, fuss[1] - e[0] * h]];
}
const tangentenpunkt = (s: Schenkel, mitte: G.P2): G.P2 => {
  if (s.c === undefined) return punktBeiT(s, tVon(s, mitte));
  const l = G.abstand(s.c, mitte);
  return [s.c[0] + ((mitte[0] - s.c[0]) / l) * s.R!, s.c[1] + ((mitte[1] - s.c[1]) / l) * s.R!];
};
function rundungGeometrie(s1: Schenkel, s2: Schenkel, r: number): { mitte: G.P2; t1: G.P2; t2: G.P2 } | null {
  const o1 = versetzt(s1, innen(s1, s2), r), o2 = versetzt(s2, innen(s2, s1), r);
  if (!o1 || !o2) return null;
  let best: { mitte: G.P2; t1: G.P2; t2: G.P2; d: number } | null = null;
  for (const mitte of schneiden(o1, o2)) {
    const t1 = tangentenpunkt(s1, mitte), t2 = tangentenpunkt(s2, mitte);
    if (!imSchenkel(s1, tVon(s1, t1)) || !imSchenkel(s2, tVon(s2, t2))) continue;
    const d = G.abstand(mitte, s1.p);
    if (!best || d < best.d) best = { mitte, t1, t2, d };
  }
  return best;
}
// Fase: Punkte im Sehnenabstand s von der Ecke
function fasenPunkt(s: Schenkel, a: number): G.P2 | null {
  if (s.c === undefined) return a <= s.tmax + EPS ? punktBeiT(s, a) : null;
  if (a > 2 * s.R! + EPS) return null;
  const t = 2 * Math.asin(Math.min(1, a / (2 * s.R!)));
  return imSchenkel(s, t) ? punktBeiT(s, t) : null;
}
// Größter Wert, für den `geht` noch gilt (Halbierung auf 1 µm) – für „passt nicht (max …)“
function groesster(geht: (x: number) => boolean, bis: number): number {
  let lo = 0, hi = bis;
  for (let i = 0; i < 60 && hi - lo > 1e-6; i++) {
    const mitte = (lo + hi) / 2;
    if (geht(mitte)) lo = mitte;
    else hi = mitte;
  }
  return lo;
}

// Gemeinsamer Umbau: die Schenkel enden an t1/t2, der Eckpunkt wird virtuelle Ecke; Längenmaße → Abstand der Ecken.
// Ein Versatz, dessen Kette durch die Ecke läuft, bekommt das neue Element (`neuesElement`, nach dem Anlegen) in seine
// Kette – nachgeführt in `versatzErweitern`.
function umbauen(m: SkizzenModell, punkt: number, s1: Schenkel, s2: Schenkel, t1: G.P2, t2: G.P2): { b: Bau; p1: number; p2: number; entfernt: number } {
  const b = new Bau(m);
  const p1 = b.punkt(t1), p2 = b.punkt(t2);
  const ersetzt = new Map([
    [s1.e.n, p1],
    [s2.e.n, p2],
  ]);
  b.modell.elemente = b.modell.elemente.map((e) => {
    const neu = ersetzt.get(e.n);
    return neu === undefined ? e : { ...e, p: e.p.map((x, i) => (x === punkt && i > (e.art === "bogen" ? 0 : -1) ? neu : x)) };
  });
  b.modell.punkte = b.modell.punkte.map((p) => (p.n === punkt ? { ...p, hilfs: true as const } : p));
  let entfernt = 0;
  const gekuerzt = new Set([s1.e.n, s2.e.n]);
  b.modell.bedingungen = b.modell.bedingungen.filter((x) => {
    const weg = (x.art === "gleich" || x.art === "mittelpunkt") && x.refs.some((r) => gekuerzt.has(r) && elementVon(m, r)?.art === "linie");
    if (weg) entfernt++;
    return !weg;
  });
  // Länge einer gekürzten Linie → Abstand ihrer ursprünglichen Endpunkte (der Eckpunkt bleibt als virtuelle Ecke)
  b.modell.masse = b.modell.masse.map((x): SkMass => {
    if (x.art !== "laenge" || !gekuerzt.has(x.refs[0])) return x;
    const e = elementVon(m, x.refs[0])!;
    return { ...x, art: "abstand", refs: [e.p[0], e.p[1]] };
  });
  b.bedingung("punktAufKurve", [punkt, s1.e.n], true);
  b.bedingung("punktAufKurve", [punkt, s2.e.n], true);
  return { b, p1, p2, entfernt };
}

function eckSchenkel(m: SkizzenModell, punkt: number, erstes?: number): { s1: Schenkel; s2: Schenkel } | { fehler: string } {
  const an = eckElemente(m, punkt);
  if (!an) return { fehler: tr("keine Ecke") };
  if (erstes !== undefined && an[1].n === erstes) an.reverse();
  const s1 = schenkel(m, an[0], punkt), s2 = schenkel(m, an[1], punkt);
  if (!s1 || !s2) return { fehler: tr("keine Ecke") };
  const theta = eckWinkel(s1, s2);
  if (theta <= 1e-6 || Math.PI - theta <= 1e-6) return { fehler: tr("keine Ecke (die Kurven laufen glatt weiter)") };
  return { s1, s2 };
}

// Rundung mit Radius r am Punkt (Linie × Linie, Linie × Bogen, Bogen × Bogen). erste: Bogen der ersten Rundung dieses
// Laufs (dann „gleich“ statt Radius-Maß)
export function eckeRunden(m: SkizzenModell, punkt: number, r: number, erste?: number): EckErgebnis {
  if (!(r > 0)) return { fehler: tr("Der Radius muss größer als 0 sein") };
  const an = eckElemente(m, punkt);
  if (an && anVersatzZiel(m, an)) return rundenAmVersatzZiel(m, punkt, an, r, erste);
  const sch = eckSchenkel(m, punkt);
  if ("fehler" in sch) return sch;
  const { s1, s2 } = sch;
  const g = rundungGeometrie(s1, s2, r);
  if (!g) {
    const theta = eckWinkel(s1, s2);
    const max = s1.c === undefined && s2.c === undefined ? Math.min(s1.tmax, s2.tmax) * Math.tan(theta / 2) : groesster((x) => !!rundungGeometrie(s1, s2, x), r);
    return { fehler: tr`passt nicht (max ${mm(max)} mm)` };
  }
  const { mitte, t1, t2 } = g;
  const { b, p1, p2, entfernt } = umbauen(m, punkt, s1, s2, t1, t2);
  const pm = b.punkt(mitte);
  // der Teil des Rundungskreises, der der Ecke zugewandt ist (bei Linien der kurze Bogen)
  const zuEcke = (a: G.P2, z: G.P2) => {
    const sw = modTau(G.winkelVon(mitte, z) - G.winkelVon(mitte, a));
    const v = dreh([a[0] - mitte[0], a[1] - mitte[1]], sw / 2);
    return G.abstand([mitte[0] + v[0], mitte[1] + v[1]], s1.p);
  };
  const bogen = zuEcke(t1, t2) <= zuEcke(t2, t1) ? b.bogen(pm, p1, p2) : b.bogen(pm, p2, p1);
  b.bedingung("tangential", [s1.e.n, bogen], true);
  b.bedingung("tangential", [s2.e.n, bogen], true);
  if (erste !== undefined && elementVon(b.modell, erste)) b.bedingung("gleich", [erste, bogen]);
  else {
    const n = b.nummer();
    b.modell.masse.push({ n, art: "radius", refs: [bogen], wert: r, lage: [mitte[0], mitte[1]] });
  }
  const v = versatzErweitern(b.modell, s1.e.n, s2.e.n, bogen);
  return fertig(v.modell, bogen, entfernt + v.geloest);
}

// Fase mit Schenkeln s (am ersten Schenkel) und s2 (am zweiten, Standard s). erstes: Element des ersten Schenkels
// (angeklickt), sonst das erste der beiden im Modell
export function eckeFasen(m: SkizzenModell, punkt: number, s: number, s2 = s, erstes?: number): EckErgebnis {
  if (!(s > 0) || !(s2 > 0)) return { fehler: tr("Der Schenkel muss größer als 0 sein") };
  const an = eckElemente(m, punkt);
  if (an && anVersatzZiel(m, an)) {
    const x = m.masse.find((y) => y.art === "versatz" && an.some((e) => y.ziele?.includes(e.n)))!;
    const e = eckeFasen(versatzLoesen(m, x), punkt, s, s2, erstes);
    return "fehler" in e ? e : { ...e, hinweis: tr("Versatz gelöst (eine Fase ändert beim Versetzen ihre Schenkel) – die Fase gilt nur hier; Strg+Z holt den Versatz zurück") };
  }
  const sch = eckSchenkel(m, punkt, erstes);
  if ("fehler" in sch) return sch;
  const { s1, s2: z2 } = sch;
  const t1 = fasenPunkt(s1, s), t2 = fasenPunkt(z2, s2);
  if (!t1 || !t2) {
    const max = (x: Schenkel) => (x.c === undefined ? x.tmax : 2 * x.R! * Math.sin(Math.min(x.tmax, Math.PI) / 2));
    return { fehler: tr`passt nicht (max ${mm(!t1 ? max(s1) : max(z2))} mm)` };
  }
  const { b, p1, p2, entfernt } = umbauen(m, punkt, s1, z2, t1, t2);
  const linie = b.linie(p1, p2);
  const p = s1.p;
  for (const [q, w] of [[p1, s], [p2, s2]] as const) {
    const n = b.nummer();
    const l = punktLage(b.modell, q);
    b.modell.masse.push({ n, art: "abstand", refs: [punkt, q], wert: w, lage: [(l[0] + p[0]) / 2, (l[1] + p[1]) / 2] });
  }
  const v = versatzErweitern(b.modell, s1.e.n, z2.e.n, linie);
  return fertig(v.modell, linie, entfernt + v.geloest);
}

// Versatz durch die Ecke (Versatz und Ecke zugleich, skizze/modell.ts): Die Kette bekommt das neue Element zwischen den beiden Schenkeln, die Ziele ein
// passendes neues Element (der Löser versetzt den Rundungsbogen konzentrisch, die Fasenlinie parallel); der alte
// gemeinsame Zielpunkt fällt weg (oder bleibt als Hilfspunkt, wenn Regeln an ihm hängen). Ergibt der Versatz der neuen
// Kette nicht genau ein Ziel mehr (nach innen zu klein gerundet), löst sich der Versatz wie bisher.
// Ein Versatz eines Versatzes folgt mit: dessen Kette bekommt das neue Ziel (Warteschlange, je Versatz einmal).
function versatzErweitern(m: SkizzenModell, e1: number, e2: number, neu: number): { modell: SkizzenModell; geloest: number } {
  let akt = m;
  let geloest = 0;
  const offen: [number, number, number][] = [[e1, e2, neu]];
  const erledigt = new Set<number>();
  for (let schritt = 0; schritt < offen.length; schritt++) {
    const [s1, s2, nn] = offen[schritt];
    for (const x of akt.masse) {
      if (x.art !== "versatz" || !x.quellen || !x.ziele || erledigt.has(x.n)) continue;
      const v = einfuegen(akt, x, s1, s2, nn);
      if (v === null) continue;
      erledigt.add(x.n);
      if ("geloest" in v) {
        akt = v.geloest;
        geloest++;
        continue;
      }
      akt = v.modell;
      offen.push(v.weiter);
    }
  }
  return { modell: akt, geloest };
}
// Neues Element `neu` zwischen den Nachbarn e1/e2 der Kette von Versatz x: null = die Kette läuft nicht durch
function einfuegen(akt: SkizzenModell, x: SkMass, e1: number, e2: number, neu: number): { modell: SkizzenModell; weiter: [number, number, number] } | { geloest: SkizzenModell } | null {
  const q = x.quellen!;
  const i1 = q.indexOf(e1), i2 = q.indexOf(e2);
  if (i1 < 0 || i2 < 0) return null;
  // Einfügestelle: zwischen den Nachbarn (auch über das Ende eines Rings). Ein Ring aus zwei Elementen hat zwei
  // Stellen – es gilt die, deren versetztes neues Element dem neuen Quell-Element am nächsten liegt (Abstand ≈ wert)
  const stellen = [...new Set([(i1 + 1) % q.length === i2 ? i1 : -1, (i2 + 1) % q.length === i1 ? i2 : -1].filter((v) => v >= 0))];
  const loesen = () => ({ geloest: { ...akt, masse: akt.masse.filter((y) => y.n !== x.n) } });
  if (!stellen.length || x.ziele!.length !== q.length) return loesen();
  const neuE = elementVon(akt, neu)!;
  const art = neuE.art;
  const neuPunkte = neuE.p.map((n) => punktLage(akt, n));
  const endenVon = (f: VersatzForm) => (f.art === "linie" ? [f.p[0], f.p[1]] : [f.p[1], f.p[2]]);
  let wahl: { vorne: number; quellen: number[]; formen: VersatzForm[]; naehe: number } | null = null;
  for (const vorne of stellen) {
    const quellen = [...q.slice(0, vorne + 1), neu, ...q.slice(vorne + 1)];
    const r = versatzRechnen(akt, quellen, (x.seite ?? 1) * x.wert);
    if (!r || "fehler" in r || r.formen.length !== quellen.length || r.formen[vorne + 1].art !== art) continue;
    const naehe = Math.max(...endenVon(r.formen[vorne + 1]).map((e) => Math.min(...neuPunkte.map((p) => G.abstand(e, p)))));
    if (!wahl || naehe < wahl.naehe) wahl = { vorne, quellen, formen: r.formen, naehe };
  }
  if (!wahl) return loesen();
  const { vorne, quellen } = wahl;
  const b = new Bau(akt);
  const f = wahl.formen[vorne + 1];
  const zA = elementVon(akt, x.ziele![vorne])!, zB = elementVon(akt, x.ziele![(vorne + 1) % x.ziele!.length])!;
  const ende = (e: SkElement) => (e.art === "linie" ? [e.p[0], e.p[1]] : [e.p[1], e.p[2]]);
  const enden = endenVon(f);
  // der alte gemeinsame Zielpunkt an dieser Stelle (bei zwei gemeinsamen: der dem neuen Ziel nächste)
  const gemeinsam = ende(zA)
    .filter((n) => ende(zB).includes(n))
    .map((n) => ({ n, d: Math.min(...enden.map((e) => G.abstand(punktLage(akt, n), e))) }))
    .sort((u, w) => u.d - w.d)[0]?.n;
  if (gemeinsam === undefined) return loesen();
  // neue Endpunkte: der erste gehört an zA, der zweite an zB (nach Lage der berechneten Formen)
  const fA = wahl.formen[vorne];
  const fAenden = fA.art === "linie" ? [fA.p[0], fA.p[1]] : [fA.p[1], fA.p[2]];
  const zuA = Math.min(...fAenden.map((q2) => G.abstand(q2, enden[0]))) <= Math.min(...fAenden.map((q2) => G.abstand(q2, enden[1]))) ? 0 : 1;
  const pe = enden.map((q2) => b.punkt(q2));
  const ziel = f.art === "linie" ? b.linie(pe[0], pe[1]) : b.bogen(b.punkt(f.p[0]), pe[0], pe[1]);
  b.modell.elemente = b.modell.elemente.map((e) =>
    e.n === zA.n ? { ...e, p: e.p.map((n, i) => (n === gemeinsam && (e.art !== "bogen" || i > 0) ? pe[zuA] : n)) } : e.n === zB.n ? { ...e, p: e.p.map((n, i) => (n === gemeinsam && (e.art !== "bogen" || i > 0) ? pe[1 - zuA] : n)) } : e,
  );
  const haengt = [...b.modell.bedingungen, ...b.modell.masse].some((y) => y.refs.includes(gemeinsam)) || b.modell.elemente.some((e) => e.p.includes(gemeinsam));
  b.modell.punkte = haengt ? b.modell.punkte.map((p) => (p.n === gemeinsam ? { ...p, hilfs: true as const } : p)) : b.modell.punkte.filter((p) => p.n !== gemeinsam);
  const ziele = [...x.ziele!.slice(0, vorne + 1), ziel, ...x.ziele!.slice(vorne + 1)];
  b.modell.masse = b.modell.masse.map((y) => (y.n === x.n ? { ...y, quellen, ziele } : y));
  return { modell: b.modell, weiter: [zA.n, zB.n, ziel] };
}

// Nachlösen (exakt bleibt exakt: der Löser bewegt Erfülltes nicht über 1e-10)
function fertig(m: SkizzenModell, bogen: number, entfernt: number): EckErgebnis {
  const e = loesenMitBefund(m);
  if (e && !e.ok) return { fehler: tr`Ecke widerspricht den Bedingungen (${e.fehler ?? tr("keine Lösung")})` };
  return { modell: e?.modell ?? m, bogen, entfernt };
}

// ── Versatz ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Kette ab einem Element: über gemeinsame Endpunkte (nur Punkte mit genau zwei Elementen), in Laufreihenfolge
export function ketteAb(m: SkizzenModell, start: number): { kette: number[]; geschlossen: boolean } | null {
  const e0 = elementVon(m, start);
  if (!e0 || e0.hilfs) return null;
  if (e0.art === "kreis") return { kette: [start], geschlossen: true };
  const enden = (e: SkElement): [number, number] => (e.art === "linie" ? [e.p[0], e.p[1]] : [e.p[1], e.p[2]]);
  const an = (p: number) => m.elemente.filter((e) => e.art !== "kreis" && !e.hilfs && enden(e).includes(p));
  const weiter = (von: SkElement, p: number): SkElement | null => {
    const x = an(p);
    return x.length === 2 ? (x[0].n === von.n ? x[1] : x[0]) : null;
  };
  // rückwärts bis zum freien Anfang (bei einem Ring bis kurz vor e0); `frei` = das äußere Ende von `anfang`
  let anfang = e0;
  let frei = enden(e0)[0];
  for (let i = 0; i < m.elemente.length; i++) {
    const v = weiter(anfang, frei);
    if (!v || v.n === e0.n) break;
    const [a, b] = enden(v);
    frei = a === frei ? b : a;
    anfang = v;
  }
  // vorwärts sammeln
  const kette = [anfang.n];
  let akt = anfang;
  let q = enden(anfang)[0] === frei ? enden(anfang)[1] : enden(anfang)[0];
  let geschlossen = false;
  for (let i = 0; i < m.elemente.length; i++) {
    const v = weiter(akt, q);
    if (!v) break;
    if (v.n === anfang.n) {
      geschlossen = true;
      break;
    }
    kette.push(v.n);
    const [a, b] = enden(v);
    q = a === q ? b : a;
    akt = v;
  }
  return { kette, geschlossen };
}

// Ausdehnung (Hüllrechteck-Umfang/2) einer Kette – Seitenwahl innen/außen; Kreise und Bögen zählen mit ihrem Rand
type FormP = { art: "linie" | "bogen" | "kreis"; p: (readonly [number, number])[]; r?: number };
function randPunkte(f: FormP): (readonly [number, number])[] {
  if (f.art === "linie") return f.p;
  if (f.art === "kreis") return G.polylinie({ art: "kreis", m: f.p[0], r: f.r ?? 0 }, 16);
  const [m, a, b] = f.p;
  return G.polylinie({ art: "bogen", m, r: G.abstand(m, a), a, b }, 16);
}
const ausdehnung = (formen: readonly FormP[]) => {
  const pts = formen.flatMap(randPunkte);
  const us = pts.map((q) => q[0]), vs = pts.map((q) => q[1]);
  return Math.max(...us) - Math.min(...us) + Math.max(...vs) - Math.min(...vs);
};

// Versatz anlegen: Abstand d > 0, seite „aussen“/„innen“ (geschlossen) bzw. ±1 (Löser-Vorzeichen). Ein Schritt.
export function versatzAnlegen(m: SkizzenModell, start: number, d: number, seite: "aussen" | "innen" | 1 | -1): { modell: SkizzenModell; ziele: number[]; n: number } | { fehler: string } {
  if (!(d > 0)) return { fehler: tr("Der Abstand muss größer als 0 sein") };
  const k = ketteAb(m, start);
  if (!k) return { fehler: tr("Ein Skizzenelement wählen") };
  let vorzeichen: 1 | -1;
  let r: ReturnType<typeof versatzRechnen>;
  if (seite === 1 || seite === -1) {
    vorzeichen = seite;
    r = versatzRechnen(m, k.kette, vorzeichen * d);
  } else {
    // außen = die Seite mit der größeren Ausdehnung
    const plus = versatzRechnen(m, k.kette, d), minus = versatzRechnen(m, k.kette, -d);
    if (!plus || !minus) return { fehler: tr("Löser fehlt") };
    const quelle = ausdehnungQuelle(m, k.kette);
    let aussen: 1 | -1;
    if (!("fehler" in plus) && !("fehler" in minus)) aussen = ausdehnung(plus.formen) >= ausdehnung(minus.formen) ? 1 : -1;
    else if (!("fehler" in plus)) aussen = ausdehnung(plus.formen) >= quelle ? 1 : -1;
    else if (!("fehler" in minus)) aussen = ausdehnung(minus.formen) >= quelle ? -1 : 1;
    else return { fehler: plus.fehler };
    vorzeichen = seite === "aussen" ? aussen : aussen === 1 ? -1 : 1;
    r = vorzeichen === 1 ? plus : minus;
    if ("fehler" in r && seite === "innen") return { fehler: tr`zu groß (max ${mm(maxAbstand(m, k.kette, vorzeichen, d))} mm)` };
  }
  if (!r) return { fehler: tr("Löser fehlt") };
  if ("fehler" in r) return { fehler: r.fehler };
  const b = new Bau(m);
  const punkte: { n: number; q: readonly [number, number] }[] = [];
  const punkt = (q: readonly [number, number]) => {
    const da = punkte.find((x) => G.abstand(x.q, q) <= 1e-7);
    if (da) return da.n;
    const n = b.punkt(q);
    punkte.push({ n, q });
    return n;
  };
  const ziele = r.formen.map((f) => (f.art === "linie" ? b.linie(punkt(f.p[0]), punkt(f.p[1])) : f.art === "bogen" ? b.bogen(b.punkt(f.p[0]), punkt(f.p[1]), punkt(f.p[2])) : b.kreis(b.punkt(f.p[0]), f.r ?? 0)));
  const n = b.nummer();
  const l = punktLage(b.modell, elementVon(b.modell, ziele[0])!.p[0]);
  b.modell.masse.push({ n, art: "versatz", refs: [k.kette[0], ziele[0]], wert: d, lage: [l[0], l[1]], quellen: k.kette, ziele, seite: vorzeichen });
  return { modell: b.modell, ziele, n };
}
function ausdehnungQuelle(m: SkizzenModell, kette: readonly number[]) {
  return ausdehnung(kette.map((n) => {
    const e = elementVon(m, n)!;
    return { art: e.art, p: e.p.map((p) => punktLage(m, p)), ...(e.r !== undefined && { r: e.r }) };
  }));
}
// Größter Abstand auf einer Seite (Halbierung auf 1 µm) – für „zu groß (max …)“
function maxAbstand(m: SkizzenModell, kette: readonly number[], vorzeichen: 1 | -1, d: number): number {
  let lo = 0, hi = d;
  for (let i = 0; i < 40 && hi - lo > 1e-4; i++) {
    const mitte = (lo + hi) / 2;
    const r = versatzRechnen(m, kette, vorzeichen * mitte);
    if (r && !("fehler" in r)) lo = mitte;
    else hi = mitte;
  }
  return lo;
}
