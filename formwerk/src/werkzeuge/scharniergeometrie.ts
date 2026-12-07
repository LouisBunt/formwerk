// reiner Paarplan, exakte Tropfen-/Laschenumrisse und Kernbau. Alle Maße in mm. Seit 0.8.6 (druckerfrei):
// Spalt, Stiftloch-Zugabe, kleinster axialer Spalt und Mindestwand sind Parameter mit Startwert; die übrigen Formregeln
// kommen aus STARTWERTE.scharnier (Bestand der 0,4er).
import { STARTWERTE } from "../api/daten.ts";
import { type Handle, type Info, type KernV2, type Matrix4, sicherFreigeben, type Vec3, werkzeugBauen } from "../api/kern.ts";
import { drehung, einheit, EINS, kreuz, laenge, mal, minus, plus, punkt } from "../api/mathe.ts";
import { gebiet, komma, tr } from "../api/sprache.ts";

type P = [number, number];
export interface ScharnierQuelle { id: string; kante: { a: Vec3; b: Vec3; typ: string }; min: Vec3; max: Vec3; quader?: boolean; gesperrt?: boolean }
export interface ScharnierParameter {
  durchmesser?: number; anzahl?: number; laenge?: number; spalt?: number; bauart?: "kegel" | "stift"; stift?: number; lage?: "mittig" | "anfang" | "ende"; versatz?: number; zugabe?: number; axialMin?: number; wand?: number;
  // Testschalter: `alteLasche` baut überall die 45°-Lasche ohne Schließhüllen-Regel (früherer
  // Stand); `ohneSchliesshuelle` überspringt die 2D-Prüfung, damit die Bewegungsprüfung den Verstoß unabhängig belegt.
  alteLasche?: boolean; ohneSchliesshuelle?: boolean;
}
export interface ScharnierEingabe extends ScharnierParameter { quellen: [ScharnierQuelle, ScharnierQuelle]; situation: "S1" | "S2" }
const S = STARTWERTE.scharnier;
// Spalt je Passung (die Wahl setzt ihn, danach frei änderbar) und die übrigen Startwerte
export const PASSUNG_SPALT: Readonly<Record<"straff" | "normal" | "leicht", number>> = Object.freeze({ straff: 0.25, normal: STARTWERTE.spiel.scharnier, leicht: 0.4 });
export const SCHARNIER_START = Object.freeze({ spalt: STARTWERTE.spiel.scharnier, zugabe: STARTWERTE.zugabe.loch, axialMin: STARTWERTE.hoehe.axialMin, wand: STARTWERTE.grenze.wand, stift: S.stift });
// Knöchel-Ø „auto“: mindestens 6, sonst so groß, dass der Kegel samt Mindestwand passt
export const durchmesserAuto = (wand: number): number => Math.max(S.durchmesser, 2 * (wand + Math.max(S.kegelRadiusMin, wand)));
export interface UmrissStrecke { art: "linie"; a: P; b: P }
export interface UmrissBogen { art: "bogen"; a: P; b: P; mitte: P }
export type Umriss = (UmrissStrecke | UmrissBogen)[];
export interface ScharnierPlan {
  situation: "S1" | "S2"; bauart: "kegel" | "stift"; durchmesser: number; radius: number; kegelRadius: number; spalt: number; segmentspalt: number; segmentlaenge: number; anzahl: number; laenge: number;
  achse: Vec3; richtung: Vec3; drehsinn: number; wandspalt: number; rhoMax: number;
  // oberkante/boden: h der eigenen Oberkante bzw. der Unterseite in Druckstellung (h = z − z_a); lasche: L_X in (w, h)
  teile: { id: string; seite: Vec3; oberkante: number; boden: number; einbindung: number; steg: number | null; reichweite: number; druckMatrix: Matrix4; umriss: Umriss; lasche: P[]; bohrRadius: number }[];
  segmente: { rolle: number; von: number; bis: number }[]; sollVolumen?: [number, number]; hinweise: string[];
}
export class ScharnierFehler extends Error { code = "ungueltige_eingabe" as const; constructor(text: string) { super(text); this.name = "ScharnierFehler"; } }
const fehler = (text: string): never => { throw new ScharnierFehler(text); };
const endlich = (v: number, name: string) => Number.isFinite(v) ? v : fehler(tr`${name} muss endlich sein`);
const aufrunden = (v: number, raster: number) => Math.ceil((v - 1e-10) / raster) * raster;
const mitte = (q: ScharnierQuelle): Vec3 => mal(plus(q.min, q.max), .5);

export function scharnierPlan(e: ScharnierEingabe): ScharnierPlan {
  const [a, b] = e.quellen;
  const wand = endlich(e.wand ?? SCHARNIER_START.wand, tr("Mindestwand")), zugabe = endlich(e.zugabe ?? SCHARNIER_START.zugabe, tr("Zugabe")), axialMin = endlich(e.axialMin ?? SCHARNIER_START.axialMin, tr("Axialspalt"));
  if (wand < 0.4 || wand > 5) fehler(tr("Mindestwand muss zwischen 0,4 und 5 mm liegen"));
  if (a.id === b.id) fehler(tr("Zwei verschiedene Körper wählen"));
  if (a.gesperrt || b.gesperrt) fehler(tr("Scharnierkörper ist gesperrt"));
  for (const q of e.quellen) {
    if (q.kante.typ !== "linie") fehler(tr("Nur gerade Scharnierkanten"));
    if (![...q.kante.a, ...q.kante.b, ...q.min, ...q.max].every(Number.isFinite)) fehler(tr("Ungültige Körper- oder Kantenmaße"));
    if (laenge(minus(q.kante.b, q.kante.a)) < 1e-6) fehler(tr("Scharnierkante ist zu kurz"));
  }
  const u = einheit(minus(a.kante.b, a.kante.a)), ub = einheit(minus(b.kante.b, b.kante.a));
  const winkel = Math.PI / 180;
  if (Math.abs(punkt(u, ub)) < Math.cos(winkel)) fehler(tr("Scharnierkanten müssen parallel sein (±1°)"));
  if (Math.abs(u[2]) > Math.sin(winkel) || Math.abs(ub[2]) > Math.sin(winkel)) fehler(tr("Scharnierachse muss waagrecht sein (±1°)"));
  // Die Druckachse ist exakt waagrecht; innerhalb der Winkeltoleranz werden Kanten darauf projiziert.
  u[2] = 0; const richtung = einheit(u);
  const durchmesser = endlich(e.durchmesser ?? durchmesserAuto(wand), tr("Knöchel-Ø"));
  const radius = durchmesser / 2, rhoMax = Math.SQRT2 * radius;
  const bauart = e.bauart ?? "kegel", stift = endlich(e.stift ?? S.stift, tr("Stift"));
  if (![1.75, 3].includes(stift)) fehler(tr("Stift: Filament 1,75 oder Metall 3 mm wählen"));
  const spalt = endlich(e.spalt ?? SCHARNIER_START.spalt, tr("Spalt"));
  if (spalt < .1 || spalt > 1.5) fehler(tr("Spalt muss zwischen 0,10 und 1,50 mm liegen"));
  const bohrA = (stift + zugabe) / 2, bohrB = (stift + zugabe + S.stiftSpiel) / 2;
  const dMin = bauart === "kegel" ? 2 * (wand + Math.max(S.kegelRadiusMin, wand)) : 2 * (bohrB + wand);
  if (durchmesser < dMin - 1e-9 || durchmesser > 40) fehler(tr`Knöchel-Ø muss zwischen ${komma(dMin.toFixed(2))} und 40 mm liegen`);
  const kegelRadius = radius - wand;
  const segmentspalt = aufrunden(Math.max(spalt * Math.SQRT2, axialMin), S.axialRaster);
  const kanteA = mal(plus(a.kante.a, a.kante.b), .5), kanteB = mal(plus(b.kante.a, b.kante.b), .5);
  let seiteA = minus(mitte(a), kanteA); seiteA = minus(seiteA, mal(richtung, punkt(seiteA, richtung))); seiteA[2] = 0; seiteA = einheit(seiteA);
  if (laenge(seiteA) < .5) fehler(tr("Körperseite an der Kante ist nicht eindeutig"));
  let achse: Vec3, wandspalt: number, druckB = [...EINS], oberB: number;
  if (e.situation === "S2") {
    if (laenge(minus(kanteA, kanteB)) > .05 || a.max[2] > b.max[2] || b.min[2] < a.max[2] - .05) fehler(tr("S2 braucht Grundteil unten und eindeutige deckungsgleiche Klappenkante"));
    const versatz = endlich(e.versatz ?? rhoMax + spalt + S.versatzZugabe, tr("Versatz"));
    if (versatz < spalt + wand / 2 || versatz > 50) fehler(tr("Versatz ist zu klein oder größer als 50 mm"));
    achse = minus(kanteA, mal(seiteA, versatz)); achse[2] = (a.min[2] + b.max[2]) / 2;
    wandspalt = 2 * versatz; druckB = drehung(richtung, 180, achse); oberB = 2 * achse[2] - b.min[2];
  } else {
    const ab = minus(kanteB, kanteA); ab[2] = 0;
    wandspalt = Math.abs(punkt(ab, seiteA));
    if (punkt(ab, seiteA) >= -1e-6 || punkt(minus(mitte(b), kanteB), seiteA) >= -1e-6) fehler(tr("Körper müssen auf verschiedenen Seiten der Achse liegen"));
    achse = mal(plus(kanteA, kanteB), .5); achse[2] = (a.kante.a[2] + b.kante.a[2]) / 2; oberB = b.kante.a[2];
    // Ob über der Kante Material liegt, prüft der Befehl am Netz (Strahl). Aufbauten weiter weg von der Kante
    // (Pfosten, Griff) kennt das Lokalmodell nicht – die Bewegungsprüfung meldet dann den Anschlag.
    if ([a, b].some(q => q.kante.a[2] > q.max[2] + .05 || q.kante.a[2] < q.min[2] + 1e-6)) fehler(tr("Scharnierkante muss Oberkante zur Gegenseite sein"));
  }
  if (achse[2] < radius - 1e-9) fehler(tr("Achse liegt zu tief (z_a < R)"));
  const bereich = (q: ScharnierQuelle) => [punkt(q.kante.a, richtung), punkt(q.kante.b, richtung)].sort((x, y) => x - y);
  const aa = bereich(a), bb = bereich(b), lo = Math.max(aa[0], bb[0]), hi = Math.min(aa[1], bb[1]);
  const minSegment = bauart === "kegel" ? kegelRadius + wand : Math.max(radius, 2 * wand);
  const laengeVorgabe = Math.max(hi - lo - durchmesser, 3 * minSegment + 2 * segmentspalt);
  const L = endlich(e.laenge ?? laengeVorgabe, tr("Länge"));
  if (!(L > 0) || L > hi - lo + 1e-7) fehler(tr("Kantenüberlappung ist zu kurz"));
  let n = e.anzahl ?? Math.min(9, Math.max(3, 2 * Math.round((L / (1.5 * durchmesser) - 1) / 2) + 1));
  if (e.anzahl === undefined) while (n > 3 && (L - (n - 1) * segmentspalt) / n < minSegment) n -= 2;
  if (!Number.isInteger(n) || n < 3 || n > 15 || n % 2 !== 1) fehler(tr("Anzahl muss ungerade zwischen 3 und 15 sein"));
  const segmentlaenge = (L - (n - 1) * segmentspalt) / n;
  if (segmentlaenge < minSegment - 1e-9) fehler(tr("Knöchelsegmente sind zu kurz – Länge erhöhen oder Anzahl senken"));
  const start = e.lage === "anfang" ? lo : e.lage === "ende" ? hi - L : (lo + hi - L) / 2;
  achse = plus(achse, mal(richtung, start - punkt(achse, richtung)));
  const E = wandspalt / 2;
  const hinweise = [tr("Paar im Slicer nicht neu anordnen"), bauart === "kegel" ? tr("Nach dem Druck einmal kräftig durchbewegen") : tr("Stift einschieben; Filamentenden mit dem Lötkolben anschmelzen")];
  const teile = [a, b].map((q, i) => {
    const oberkante = (i ? oberB : a.kante.a[2]) - achse[2], seite = mal(seiteA, i ? -1 : 1);
    const boden = (i && e.situation === "S2" ? 2 * achse[2] - b.max[2] : q.min[2]) - achse[2];
    const steg = oberkante < -1e-8 && !e.alteLasche ? 2 * Math.min(E - spalt, radius / Math.SQRT2) : null;
    if (steg !== null && steg < wand - 1e-9) fehler(tr`Steg zu schmal: Wandspalt ${dezimal(wandspalt, 1)} < ${dezimal(wand + 2 * spalt, 2)} mm (s_min) – Teile weiter auseinander oder geschlossen zeichnen`);
    if (steg !== null && steg < durchmesser / 4) hinweise.push(tr("Steg dünn – Teile weiter auseinander oder geschlossen zeichnen"));
    // Rechteck-Hüllmaße sind konservativ; ein echter Materialtreffer wird vom Befehl zusätzlich per Netzstrahl geprüft.
    const einbindung = Math.min(Math.max(wand, S.einbindungMin), Math.max(wand, Math.min(q.max[0] - q.min[0], q.max[1] - q.min[1])));
    // Alte Lasche (Testschalter): 45°-Unterseite so weit verlängert, dass sie ü unter der eigenen Oberkante endet
    // (BOSL2 arm_angle 45°, fill) – sonst schwebte sie bei tiefer Oberkante über dem Körper.
    const reichweite = Math.max(Math.max(E, rhoMax + spalt) + einbindung, e.alteLasche ? -rhoMax - oberkante + einbindung : 0);
    return { id: q.id, seite, oberkante, boden, einbindung, steg, reichweite, druckMatrix: i ? druckB : [...EINS], umriss: profilUmriss(radius, reichweite, oberkante, steg), lasche: laschenVieleck(radius, reichweite, oberkante, steg), bohrRadius: i ? bohrB : bohrA };
  });
  const segmente = Array.from({ length: n }, (_, i) => ({ rolle: i % 2, von: i * (segmentlaenge + segmentspalt), bis: i * (segmentlaenge + segmentspalt) + segmentlaenge }));
  let sollVolumen: [number, number] | undefined;
  // Analytisches S2-Orakel für Quader außerhalb der Freiraumkerbe. Bei flachen
  // Höhenunterschieden läuft der exakte Umrissbau weiter, nur diese geschlossene
  // Volumenformel entfällt (Tropfen und Steg überdecken sich dann anders).
  if (e.situation === "S2" && e.quellen.every(q => q.quader) && E >= rhoMax + spalt && Math.abs(a.min[2]) < 1e-6 && teile.every(t => t.steg === null || t.oberkante <= -rhoMax)) {
    const volumen = teile.map((t, i) => {
      const q = e.quellen[i], H = q.max[2] - q.min[2], bs = (t.steg ?? 0) / 2;
      const F = t.steg === null
        ? (5 * Math.PI / 8 + .5) * radius ** 2 + rhoMax * E + E ** 2 / 2 - .5 * Math.max(0, rhoMax + E - achse[2]) ** 2
        : (3 * Math.PI / 4 - .5) * radius ** 2 - 2 * bs * t.oberkante + .5 * ((E + bs) ** 2 - Math.max(0, E + bs - H) ** 2);
      const eigene = segmente.filter(s => s.rolle === i).length;
      let v = (q.max[0] - q.min[0]) * (q.max[1] - q.min[1]) * H + eigene * segmentlaenge * F;
      if (bauart === "kegel") {
        const zapfen = segmente.filter((s, j) => s.rolle === i && j < n - 1).length;
        const aufnahmen = segmente.filter((s, j) => s.rolle === i && j > 0).length;
        v += zapfen * Math.PI / 3 * .8 * kegelRadius ** 3 * (1 + .2 + .2 ** 2) - aufnahmen * Math.PI / 3 * kegelRadius ** 3;
      } else v -= eigene * segmentlaenge * (3 * Math.PI / 4 + 1) * t.bohrRadius ** 2;
      return v;
    });
    sollVolumen = volumen as [number, number];
  }
  const plan: ScharnierPlan = { situation: e.situation, bauart, durchmesser, radius, kegelRadius, spalt, segmentspalt, segmentlaenge, anzahl: n, laenge: L, achse, richtung, drehsinn: kreuz(richtung, mal(seiteA, -1))[2] > 0 ? 1 : -1, wandspalt, rhoMax, teile, segmente, ...(sollVolumen && { sollVolumen }), hinweise };
  // 2D-Prüfung vor jedem Kernaufruf – ein Verstoß lehnt mit Ort ab, ohne dass etwas gebaut wird.
  const verstoss = e.ohneSchliesshuelle ? undefined : schliesshuelle(plan)[0];
  if (verstoss) fehler(tr`Schließhülle verletzt: Lasche ${verstoss.lasche ? tr("der Klappe") : tr("des Grundteils")} ${verstoss.lage === "geschlossen" ? tr("trifft geschlossen") : tr("liegt in Druckstellung zu nah an")} ${verstoss.lasche ? tr("das Grundteil") : tr("die Klappe")} bei x ${dezimal(verstoss.ort[0], 1)} · y ${dezimal(verstoss.ort[1], 1)} · z ${dezimal(verstoss.ort[2], 1)} (Abstand ${dezimal(verstoss.abstand, 2)} < ${dezimal(spalt, 2)} mm)`);
  return plan;
}
const dezimal = (v: number, stellen: number) => v.toLocaleString(gebiet(), { minimumFractionDigits: stellen, maximumFractionDigits: Math.max(stellen, 2) });

// Exakte Vereinigung eines Tropfens und eines Laschenpolygons. Kreis/Strecke-Schnitte werden
// analytisch gelöst; nur Randstücke außerhalb des anderen Umrisses bleiben. Keine Polygonisierung.
type Rand = { art: "linie"; a: P; b: P } | { art: "kreis"; von: number; bis: number };
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const skal = (a: P, k: number): P => [a[0] * k, a[1] * k];
const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0];
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function inPoly(p: P, poly: P[]): boolean { let drin = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) drin = !drin; } return drin; }
// Laschenvieleck L_X, gegen den Uhrzeigersinn: 45°-Lasche (0, 0), S, (w_e, −√2R − w_e), (w_e, 0) bzw. Steg
// [−b_s, b_s] × [h, 0] samt Anschluss-Dreieck mit 45°-Unterseite.
export function laschenVieleck(R: number, we: number, h: number, steg: number | null): P[] {
  const rho = R * Math.SQRT2, bs = (steg ?? 0) / 2;
  const poly: P[] = steg === null ? [[0, 0], [0, -rho], [we, -rho - we], [we, 0]] : [[-bs, 0], [-bs, h], [we, h - we - bs], [we, h], [bs, h], [bs, 0]];
  return poly.reduce((s, a, i) => s + cross(a, poly[(i + 1) % poly.length]), 0) < 0 ? poly.reverse() : poly;
}
export function profilUmriss(R: number, we: number, h: number, steg: number | null): Umriss {
  const rho = R * Math.SQRT2, c = R / Math.SQRT2;
  const poly = laschenVieleck(R, we, h, steg);
  const t: Rand[] = [{ art: "linie", a: [0, -rho], b: [c, -c] }, { art: "kreis", von: -Math.PI / 4, bis: 5 * Math.PI / 4 }, { art: "linie", a: [-c, -c], b: [0, -rho] }];
  const ls: Rand[] = poly.map((a, i) => ({ art: "linie", a, b: poly[(i + 1) % poly.length] }));
  const at = (s: Rand, k: number): P => s.art === "linie" ? add(s.a, skal(sub(s.b, s.a), k)) : [R * Math.cos(s.von + k * (s.bis - s.von)), R * Math.sin(s.von + k * (s.bis - s.von))];
  const ts = t.map(() => [0, 1]), us = ls.map(() => [0, 1]);
  t.forEach((a, i) => ls.forEach((b, j) => {
    if (b.art !== "linie") return;
    const d = sub(b.b, b.a);
    const found: [number, number][] = [];
    if (a.art === "linie") {
      const v = sub(a.b, a.a), det = cross(v, d);
      if (Math.abs(det) > 1e-12) { const q = sub(b.a, a.a); found.push([cross(q, d) / det, cross(q, v) / det]); }
      else if (Math.abs(cross(sub(b.a, a.a), v)) < 1e-8) {
        for (const k of [0, 1]) { const q = at(b, k), f = Math.abs(v[0]) > Math.abs(v[1]) ? (q[0] - a.a[0]) / v[0] : (q[1] - a.a[1]) / v[1]; found.push([f, k]); }
      }
    } else {
      const A = d[0] ** 2 + d[1] ** 2, B = 2 * (b.a[0] * d[0] + b.a[1] * d[1]), C = b.a[0] ** 2 + b.a[1] ** 2 - R ** 2, D = B ** 2 - 4 * A * C;
      if (D >= -1e-10 && A > 0) for (const k of [(-B - Math.sqrt(Math.max(0, D))) / (2 * A), (-B + Math.sqrt(Math.max(0, D))) / (2 * A)]) { const q = at(b, k); let w = Math.atan2(q[1], q[0]); if (w < a.von - 1e-10) w += 2 * Math.PI; found.push([(w - a.von) / (a.bis - a.von), k]); }
    }
    for (const [x, y] of found) if (x >= -1e-8 && x <= 1 + 1e-8 && y >= -1e-8 && y <= 1 + 1e-8) { ts[i].push(Math.max(0, Math.min(1, x))); us[j].push(Math.max(0, Math.min(1, y))); }
  }));
  const imTropfen = (p: P) => p[0] ** 2 + p[1] ** 2 < R ** 2 - 1e-9 || (p[1] <= -c && p[1] >= -rho && Math.abs(p[0]) < p[1] + rho - 1e-9);
  const result: Umriss = [];
  const teilen = (r: Rand[], params: number[][], innen: (p: P) => boolean) => r.forEach((s, i) => {
    const ks = params[i].sort((a, b) => a - b).filter((v, j, aa) => j === 0 || v - aa[j - 1] > 1e-8);
    for (let j = 0; j < ks.length - 1; j++) { const x = ks[j], y = ks[j + 1]; if (innen(at(s, (x + y) / 2))) continue; const a = at(s, x), b = at(s, y); if (dist(a, b) < 1e-7) continue; result.push(s.art === "kreis" ? { art: "bogen", a, b, mitte: at(s, (x + y) / 2) } : { art: "linie", a, b }); }
  });
  teilen(t, ts, p => inPoly(p, poly)); teilen(ls, us, imTropfen);
  const weg: Umriss = [], rest = [...result];
  while (rest.length) { const index = weg.length ? rest.findIndex(s => dist(s.a, weg[weg.length - 1].b) < 1e-6) : 0; if (index < 0) fehler(tr("Laschenumriss ist nicht geschlossen")); const s = rest.splice(index, 1)[0]; if (!weg.some(k => dist(k.a, s.a) < 1e-7 && dist(k.b, s.b) < 1e-7)) weg.push(s); }
  if (!weg.length || dist(weg[0].a, weg[weg.length - 1].b) > 1e-6) fehler(tr("Laschenumriss ist nicht geschlossen"));
  return weg;
}

// ── Schließhülle ───────────────────────────────────────────────────────────────────────────────────────
// Lokalmodell je Körper X im eigenen Querschnitt (w zur eigenen Seite, h = z − z_a): K_X = {w ≥ E, boden ≤ h ≤ ober}.
// Der Gegenkörper Y liegt in X' Koordinaten bei {w ≤ −E, boden_Y ≤ h ≤ ober_Y}, geschlossen (180° um die Achse) bei
// {w ≥ E, −ober_Y ≤ h ≤ −boden_Y}. Geprüft wird die Lasche L_X außerhalb der Gelenkzone (Radius ρ_max + g) und über
// dem Bett: in Druckstellung ≥ g zum Gegenkörper, geschlossen ≥ g für alles Laschenmaterial über der Auflageebene
// −ober_Y. Darunter liegt nur die eigene Oberseite, auf der die geschlossene Klappe aufliegt – diese Berührung ist der
// 180°-Anschlag und kein Verstoß. Alle Abstände exakt (Strecken, Bögen, Rechtecke), ohne Rasterung.
export interface SchliesshuellenVerstoss { lage: "Druckstellung" | "geschlossen"; lasche: number; abstand: number; punkt: P; ort: Vec3 }
type Rechteck = [number, number, number, number]; // w0, w1, h0, h1
const WEIT = 1e6;
const ecken = (r: Rechteck): P[] => [[r[0], r[2]], [r[0], r[3]], [r[1], r[2]], [r[1], r[3]]];
function punktRechteck(p: P, r: Rechteck) { return Math.hypot(Math.max(r[0] - p[0], 0, p[0] - r[1]), Math.max(r[2] - p[1], 0, p[1] - r[3])); }
function streckeRechteck(a: P, b: P, r: Rechteck): { d: number; p: P } {
  const d = sub(b, a); let t0 = 0, t1 = 1; // Liang–Barsky: schneidet die Strecke das Rechteck, ist der Abstand 0
  for (const [pk, qk] of [[-d[0], a[0] - r[0]], [d[0], r[1] - a[0]], [-d[1], a[1] - r[2]], [d[1], r[3] - a[1]]]) {
    if (Math.abs(pk) < 1e-15) { if (qk < 0) t0 = 2; continue; }
    if (pk < 0) t0 = Math.max(t0, qk / pk); else t1 = Math.min(t1, qk / pk);
  }
  if (t0 <= t1) return { d: 0, p: add(a, skal(d, t0)) };
  // Getrennt: der kürzeste Abstand konvexer Mengen liegt an einem Streckenende oder einer Rechteckecke.
  let best = { d: punktRechteck(a, r), p: a }; const db = punktRechteck(b, r); if (db < best.d) best = { d: db, p: b };
  const l = d[0] ** 2 + d[1] ** 2;
  for (const c of ecken(r)) { const t = l > 0 ? Math.max(0, Math.min(1, ((c[0] - a[0]) * d[0] + (c[1] - a[1]) * d[1]) / l)) : 0, f = add(a, skal(d, t)), dc = dist(c, f); if (dc < best.d) best = { d: dc, p: f }; }
  return best;
}
// Bogen des Kreises r0 um die Achse über [von, bis]: Kandidaten sind die Enden, die Achsrichtungen (Abstand zu einer
// Rechteckseite extrem), die Richtungen zu den Ecken (Abstand zur Ecke minimal) und die Übergänge der Voronoi-Bereiche.
function bogenRechteck(r0: number, von: number, bis: number, r: Rechteck): { d: number; p: P } {
  const kand = [von, bis], dazu = (w: number) => { for (let k = -2; k <= 2; k++) { const x = w + 2 * Math.PI * k; if (x > von && x < bis) kand.push(x); } };
  for (const w of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) dazu(w);
  for (const c of ecken(r)) dazu(Math.atan2(c[1], c[0]));
  for (const x of [r[0], r[1]]) if (Math.abs(x) <= r0) { const w = Math.acos(x / r0); dazu(w); dazu(-w); }
  for (const y of [r[2], r[3]]) if (Math.abs(y) <= r0) { const w = Math.asin(y / r0); dazu(w); dazu(Math.PI - w); }
  let best = { d: Infinity, p: [0, 0] as P };
  for (const w of kand) { const p: P = [r0 * Math.cos(w), r0 * Math.sin(w)], d = punktRechteck(p, r); if (d < best.d) best = { d, p }; }
  return best;
}
// Kürzester Abstand von L ∩ {h > c} außerhalb des Kreises r0 zum Rechteck: über alle Randstücke dieser Menge (Kanten
// von L, Schnittlinie h = c, Kreisbögen). Liegt das Rechteck nie ganz in der beschränkten Menge (es reicht ins Weite),
// genügt der Rand.
function laschenAbstand(poly: P[], c: number, r0: number, r: Rechteck): { d: number; p: P } {
  const kanten = poly.map((a, i) => [a, poly[(i + 1) % poly.length]] as [P, P]);
  const weite = Math.max(...poly.map(p => Math.abs(p[0]))) + r0 + 1, linie: [P, P] = [[-weite, c], [weite, c]];
  const kreisT = (a: P, b: P) => { const d = sub(b, a), A = d[0] ** 2 + d[1] ** 2, B = 2 * (a[0] * d[0] + a[1] * d[1]), C = a[0] ** 2 + a[1] ** 2 - r0 ** 2, D = B * B - 4 * A * C; return D < 0 || A === 0 ? [] : [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)].filter(t => t >= -1e-12 && t <= 1 + 1e-12); };
  const schnittT = (a: P, b: P, p: P, q: P) => { const v = sub(b, a), w = sub(q, p), det = cross(v, w); if (Math.abs(det) < 1e-15) return null; const x = sub(p, a), t = cross(x, w) / det, u = cross(x, v) / det; return u >= -1e-12 && u <= 1 + 1e-12 && t >= 0 && t <= 1 ? t : null; };
  const aussen = (m: P) => m[0] ** 2 + m[1] ** 2 > r0 ** 2;
  let best = { d: Infinity, p: [0, 0] as P };
  const zerlegen = (a: P, b: P, andere: [P, P][], behalten: (m: P) => boolean) => {
    const ts = [0, 1, ...kreisT(a, b)];
    for (const [p, q] of andere) { const t = schnittT(a, b, p, q); if (t !== null) ts.push(t); }
    ts.sort((x, y) => x - y);
    for (let i = 0; i + 1 < ts.length; i++) {
      if (ts[i + 1] - ts[i] < 1e-12) continue;
      const p = add(a, skal(sub(b, a), ts[i])), q = add(a, skal(sub(b, a), ts[i + 1]));
      if (behalten(skal(add(p, q), .5))) { const x = streckeRechteck(p, q, r); if (x.d < best.d) best = x; }
    }
  };
  for (const [a, b] of kanten) zerlegen(a, b, [linie], m => m[1] > c && aussen(m));
  zerlegen(linie[0], linie[1], kanten, m => aussen(m) && inPoly(m, poly));
  const winkel = [...kanten, linie].flatMap(([a, b]) => kreisT(a, b).map(t => { const p = add(a, skal(sub(b, a), t)); return Math.atan2(p[1], p[0]); })).sort((x, y) => x - y);
  const bogen = (von: number, bis: number) => { const m = (von + bis) / 2, p: P = [r0 * Math.cos(m), r0 * Math.sin(m)]; if (bis - von > 1e-12 && p[1] > c && inPoly(p, poly)) { const x = bogenRechteck(r0, von, bis, r); if (x.d < best.d) best = x; } };
  if (!winkel.length) bogen(0, 2 * Math.PI);
  else for (let i = 0; i < winkel.length; i++) bogen(winkel[i], i + 1 < winkel.length ? winkel[i + 1] : winkel[0] + 2 * Math.PI);
  return best;
}
export function schliesshuelle(plan: ScharnierPlan): SchliesshuellenVerstoss[] {
  const g = plan.spalt, r0 = plan.rhoMax + g, E = plan.wandspalt / 2, raus: SchliesshuellenVerstoss[] = [];
  const mitte = plus(plan.achse, mal(plan.richtung, plan.laenge / 2));
  plan.teile.forEach((t, i) => {
    const y = plan.teile[1 - i];
    const faelle: [SchliesshuellenVerstoss["lage"], number, Rechteck][] = [
      ["Druckstellung", t.boden - 1e-7, [-WEIT, -E, y.boden, y.oberkante]], // sprache: fest
      ["geschlossen", Math.max(t.boden, -y.oberkante) + 1e-7, [E, WEIT, -y.oberkante, -y.boden]],
    ];
    for (const [lage, c, r] of faelle) {
      const x = laschenAbstand(t.lasche, c, r0, r);
      if (x.d < g - 1e-7) raus.push({ lage, lasche: i, abstand: x.d, punkt: x.p, ort: plus(mitte, plus(mal(t.seite, x.p[0]), [0, 0, x.p[1]])) });
    }
  });
  return raus;
}

export interface ScharnierBauOptionen { signal?: AbortSignal; belegen?: (h: Handle) => void }
export interface ScharnierBau { koerper: [Handle, Handle]; mindestspalt: number; zwischen: Handle[]; info: [Info, Info] }
export async function scharnierBauen(kern: KernV2, plan: ScharnierPlan, basis: [Handle, Handle], o: ScharnierBauOptionen = {}): Promise<ScharnierBau> {
  const opt = { signal: o.signal }, eigene: Handle[] = [];
  const neu = (h: Handle) => { eigene.push(h); o.belegen?.(h); return h; };
  const bool = async (art: "vereinen" | "abziehen", ziel: Handle, werkzeuge: Handle[]) => werkzeuge.length ? neu((await kern.anfrage("boolean", { art, ziel, werkzeuge }, opt)).koerper) : ziel;
  const baueWerkzeug = async (w: Parameters<typeof werkzeugBauen>[1]) => (await werkzeugBauen(kern, w, { ...o, belegen: neu })).handle;
  const erg: Handle[] = [];
  try {
    for (let rolle = 0; rolle < 2; rolle++) {
      const t = plan.teile[rolle], u = plan.richtung;
      const ort = (ax: number, p: P): Vec3 => plus(plus(plan.achse, mal(u, ax)), plus(mal(t.seite, p[0]), [0, 0, p[1]]));
      let grund = basis[rolle];
      if (plan.situation === "S2" && rolle === 1) grund = neu((await kern.anfrage("einbacken", { handle: grund, matrix: t.druckMatrix }, opt)).handle);
      // Freiraum vor dem Anbau schneiden, damit eigene Knöchel und Zapfen erhalten bleiben.
      const freiR = plan.rhoMax + plan.spalt, cc = freiR / Math.SQRT2;
      const frei = await baueWerkzeug({ art: "tropfen", punkte: [], ebene: { ursprung: ort(-plan.segmentspalt, [0, 0]), normale: u, xRichtung: t.seite }, bogen: { a: ort(-plan.segmentspalt, [cc, cc]), m: ort(-plan.segmentspalt, [0, -freiR]), b: ort(-plan.segmentspalt, [-cc, cc]) }, spitze: ort(-plan.segmentspalt, [0, Math.SQRT2 * freiR]), hoehe: plan.laenge + 2 * plan.segmentspalt, richtung: u, rolle: "schaft" });
      grund = await bool("abziehen", grund, [frei]);
      const anbau: Handle[] = [], abzug: Handle[] = [];
      for (const [i, s] of plan.segmente.entries()) if (s.rolle === rolle) {
        const kurven: Handle[] = [];
        for (const r of t.umriss) kurven.push(neu((await kern.anfrage("kurve", { def: r.art === "linie" ? { art: "linie", a: ort(s.von, r.a), b: ort(s.von, r.b) } : { art: "bogen3", a: ort(s.von, r.a), m: ort(s.von, r.mitte), b: ort(s.von, r.b) } }, opt)).kurve));
        const regions = (await kern.anfrage("regionen", { ebene: { ursprung: ort(s.von, [0, 0]), normale: u, xRichtung: t.seite }, kurven }, opt)).regionen.map(neu);
        if (regions.length !== 1) fehler(tr`Knöchelumriss ergab ${regions.length} statt eines Bereichs`);
        anbau.push(neu((await kern.anfrage("hochziehen", { profil: regions[0], hoehe: s.bis - s.von, richtung: u }, opt)).koerper));
        if (plan.bauart === "kegel") {
          const rk = plan.kegelRadius;
          if (i < plan.anzahl - 1) anbau.push(await baueWerkzeug({ art: "kegel", basis: ort(s.bis - .01, [0, 0]), achse: u, radius1: rk + .01, radius2: .2 * rk, hoehe: .8 * rk + .01, rolle: "schaft" }));
          if (i > 0) abzug.push(await baueWerkzeug({ art: "kegel", basis: ort(s.von - .01, [0, 0]), achse: u, radius1: rk + .01, radius2: 0, hoehe: rk + .01, rolle: "schaft" }));
        }
      }
      grund = await bool("vereinen", grund, anbau);
      if (plan.bauart === "stift") {
        const r = t.bohrRadius, c = r / Math.SQRT2, v = -plan.segmentspalt - 1;
        abzug.push(await baueWerkzeug({ art: "tropfen", punkte: [], ebene: { ursprung: ort(v, [0, 0]), normale: u, xRichtung: t.seite }, bogen: { a: ort(v, [c, c]), m: ort(v, [0, -r]), b: ort(v, [-c, c]) }, spitze: ort(v, [0, Math.SQRT2 * r]), hoehe: plan.laenge + 2 * (plan.segmentspalt + 1), richtung: u, rolle: "schaft" }));
      }
      const inf = await kern.anfrage("info", { handle: grund }, opt);
      if (inf.min[2] < -1e-7) abzug.push(await baueWerkzeug({ art: "quader", ecke: [inf.min[0] - 1, inf.min[1] - 1, inf.min[2] - 1], groesse: [inf.max[0] - inf.min[0] + 2, inf.max[1] - inf.min[1] + 2, -inf.min[2] + 1] }));
      erg.push(await bool("abziehen", grund, abzug));
    }
    const info = await Promise.all(erg.map(handle => kern.anfrage("info", { handle }, opt))) as [Info, Info];
    for (const i of info) if (!i.gueltig || i.koerper !== 1) fehler(tr("Scharnier ergibt ungültigen oder mehrteiligen Körper – Lasche trifft den Körper nicht"));
    const messung = await kern.anfrage("messen", { a: { handle: erg[0] }, b: { handle: erg[1] } }, opt);
    if (messung.abstand < .95 * plan.spalt - 1e-6) fehler(tr`Scharnier-Mindestspalt ${komma(messung.abstand.toFixed(3))} < 0,95·g`);
    const zwischen = eigene.filter(h => !erg.includes(h)); await sicherFreigeben(kern, zwischen);
    return { koerper: erg as [Handle, Handle], mindestspalt: messung.abstand, zwischen, info };
  } catch (e) { await sicherFreigeben(kern, eigene); throw e; }
}
