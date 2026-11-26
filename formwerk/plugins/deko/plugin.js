// Deko – mitgeliefertes Formwerk-Plugin (Bau-Stufen 1 und 2: Weihnachten, Licht und Pflanzen). Eine
// Datei, keine Importe: sie läuft in der Zelle des Plugins und sieht von Formwerk nur das SDK `fw` und während eines
// Baus den Kern.
//
// Arten der Stufe 1 (Weihnachten):
// - „schneeflocke“: flache, sechszählige, spiegelgleiche Flocke aus Stäben – Arme mit Seitenästen, auf Wunsch ein
//   Mittelsechseck; Lagen, Winkel und Längen der Äste kommen aus einem eigenen kleinen Zufallsgenerator (Schlüssel
//   „seed“, im Dialog „Muster-Nr.“ wie bei Lampenschirm und Windlicht), gleiche Werte ergeben dieselbe Flocke. Spitzen
//   unter 45° auf 0,8 mm abgeflacht (Wand ≥ 0,8 bis ganz außen), Öse (Loch Ø 4) an der oberen Armspitze.
// - „stern“: flacher Stern mit 3–16 Zacken, gerundeten Spitzen (so trägt jede Spitze eine Fase, Wand ≥ 0,8 mm), Fase
//   der oberen Kanten unter 45° und Öse an der oberen Zacke.
// - „christbaumschmuck“: Drehkörper (Kugel, Tropfen, Zwiebel, Glocke) – ein Vollkörper für den Vasenmodus mit
//   ebenem Fuß und Hals; dazu eine Kappe mit querem Öhr, die mit Spiel auf den Hals kommt (geklebt – der Plan nennt
//   den Schritt), in Drucklage daneben.
// Arten der Stufe 2 (Licht und Pflanzen):
// - „lampenschirm“: Drehwand als Zylinder, Kegel oder Glocke mit echter Wand und Durchbrüchen (Waben, Rauten, Schlitze,
//   Voronoi – jedes Loch oben mit 45°-Dach), in Drucklage mit dem schmalen Ende unten; dort eine Aufnahme (Ring mit drei
//   Speichen für E27/E14/LED, Ring-Ø nachmessbar).
// - „windlicht“: Gefäß rund oder 3–12-eckig mit Boden, denselben Durchbrüchen und Zentrierring für ein LED-Teelicht.
// - „uebertopf“: Übertopf rund oder 5–12-eckig mit nach außen geneigten Wänden, Füßen, Riffeln, Ablauf und Untersetzer.
//
// Bauweise: Jeder Umriss ist exakt – Strecken und Kreisbögen als Daten („Kontur“), im Plan ohne Kern gerechnet und
// geprüft (geschlossen, ohne Selbstschnitt, keine Splitterstücke). Gebaut wird je Teil EINE Region (kurve → regionen),
// hochgezogen bzw. gedreht; Weihnachts-Teile brauchen höchstens zwei Booleans. Wände (Stufe 2) laufen als Außen- und
// Innenkante in EINEM Drehprofil um; eckige, geneigte Wände entstehen ohne Loft als Block minus geneigte Halbräume.
// Durchbrüche sind waagrechte radiale Prismen (je Reihe bzw. Zelle ein Werkzeug, die Kopien per einbacken, alle in EINEM
// abziehen); ihr Muster liegt auf runden Wänden in konformen Koordinaten (Abschnitt „Licht und Pflanzen: Rechnen“), der
// Plan prüft den Steg am Abdruck der Prismen auf der Innenfläche. Die Decke jedes Lochs steigt mit mindestens 45° (die
// Seitenflächen der Prismen sind so geneigt wie die Kanten im Profil): Gitter-Kacheln haben ein 45°-Dach, Voronoi-Zellen
// schneidet ein 45°-Dach zu, auch am oberen Bandrand. Fertige Teile liegen unter ihren Maßen im Teil-Cache; Lampenschirm
// und Windlicht zeigen über 48 Durchbrüchen als Vorschau das glatte Teil (Stufen, V rechnet).
// Volumen analytisch:
//   flach   V = A·t − P·f²/2 + K·f³/3 (Fase f unter 45°; K = Σ tan(Knick/2) + Σ Bogenwinkel/2 – Querschnitt in Tiefe d
//           ist der Versatz A − P·d + K·d², exakt bei tangentialen Bögen und spitzen Ecken), minus Loch;
//   gedreht V = 2π·∫∫ r dA (Pappus) über Vieleck und exakte Kreissegmente;
//   Durchbruch in runder Wand ∫∫ (√(R_a² − u²) − √(R_i² − u²)) du dz über das Profil (Green, Gauß-Legendre), in ebener
//           Wand Profilfläche × Wand; Stümpfe ∫ Fläche(z) dz; Rippen ∫ (Kreis außerhalb der Wand) dz über Linsenflächen.
// Druckregeln (Formwerk kennt keinen Drucker, nur Regeln): Überhang höchstens 45° (beim Christbaumschmuck auch nach
// innen, sonst trägt die Wand im Vasenmodus nicht), Wände ≥ 0,8 mm, keine Kontaktstellen mit Nullbreite, Teile flach auf
// Z = 0 in Drucklage. Der Plan klemmt mit Hinweis, wo es sinnvoll ist, sonst lehnt er mit dem passenden Feld ab – er
// wirft nur bei Programmfehlern. Jedes Teil ist ein Stück: die Ø-Grenzen sind Grenzen der Form, keine Druckergrenzen
// (wie Eurorack und Vase; geteilt wird nur, was sich kacheln lässt – Gridfinity-Platte, Lochwand).
// Quellen (Maße als Fakten): Überhänge bis 45° ohne Stütze, 0,45 mm je Wandlinie bei 0,4-mm-Düse –
// help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135; Vasenmodus mit einer Wand, ohne Deckel –
// help.prusa3d.com/article/layers-and-perimeters_1748; PLA 1,24 g/cm³ (Prusament-PLA-Datenblatt), PLA ab etwa 60 °C weich
// (help.prusa3d.com/article/pla_2062); Schneekristalle sind sechszählig (Eis Ih, hexagonal); Teelichter etwa Ø 39 mm
// (de.wikipedia.org/wiki/Teelicht); Schirmringe innen Ø 39 (E27) bzw. 28 mm (E14) – kita.de, Ratgeber Lampenschirm-
// Befestigungsring. Schneeflocken-Generatoren mit Seed gibt es als Idee (z. B. „Snowflake Machine“, CC BY-NC-SA),
// Voronoi-Lampenschirme ebenso – übernommen ist nichts; Geometrie, Zufall und Voronoi (Halbebenen-Schnitt, Lloyd) sind
// eigene Rechnung.
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {import("../formwerk").Kern} Kern */

// ── Zahlen und Texte ───────────────────────────────────────────────────────────────────────────────────────────

const GRAD = Math.PI / 180;
const TAU = 2 * Math.PI;
const WURZEL2 = Math.SQRT2;
const WURZEL3 = Math.sqrt(3);
const S45 = Math.SQRT1_2; // sin 45° = cos 45°
export const PLA_DICHTE = 1.24; // g/cm³
export const OESE_LOCH = 2; // Lochradius der Ösen von Flocke und Stern: Ø 4 für Band oder Faden

const zahl = (x, stellen = 2) => {
  const f = 10 ** stellen;
  const r = Math.round(x * f) / f;
  return String(Object.is(r, -0) ? 0 : r).replace(".", ",");
};
const mm = (x) => zahl(x, 2);
/** Volumen (mm³) als „x cm³ · y g PLA“. */
export const masseText = (v) => `${zahl(v / 1000, 2)} cm³ · ${zahl((v / 1000) * PLA_DICHTE, 1)} g PLA`;
const abrunden = (x, raster) => Math.round(Math.floor(x / raster + 1e-9) * raster * 1e6) / 1e6;
const falsch = (fehler, feld) => ({ ok: false, fehler, feld });

/**
 * Vorgaben + Eingabe, geprüft wie das Schema (Zahl, Bereich, ganze Zahl, Wahl, Schalter). Ergebnis { ok, p } oder
 * { ok: false, fehler, feld } – die Eingabe bleibt unberührt.
 */
function werteLesen(eingabe, vorgaben, felder) {
  if (eingabe === null || typeof eingabe !== "object") return falsch("Parameter fehlen");
  /** @type {Record<string, any>} */
  const p = {};
  for (const [key, f] of Object.entries(felder)) {
    const x = eingabe[key] === undefined ? vorgaben[key] : eingabe[key];
    if (f.schalter) {
      if (typeof x !== "boolean") return falsch(`${f.name}: an oder aus erwartet`, key);
    } else if (f.wahl) {
      if (!f.wahl.includes(x)) return falsch(`${f.name}: ${f.wahl.join(", ")}`, key);
    } else {
      if (typeof x !== "number" || !Number.isFinite(x)) return falsch(`${f.name}: Zahl erwartet`, key);
      if (f.ganz && !Number.isInteger(x)) return falsch(`${f.name}: ganze Zahl erwartet`, key);
      if (x < f.min - 1e-12) return falsch(`${f.name}: mindestens ${zahl(f.min)}${f.einheit ?? ""}`, key);
      if (x > f.max + 1e-12) return falsch(`${f.name}: höchstens ${zahl(f.max)}${f.einheit ?? ""}`, key);
    }
    p[key] = x;
  }
  return { ok: true, p };
}

// ── Matrizen (4 × 4, spaltenweise wie three.js) ────────────────────────────────────────────────────────────────

export const EINS = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export const verschiebung = (d) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
// cos/sin mit exakten 0 und ±1 (Vielfache von 90° ohne Rundungsrest)
const exakt = (x) => (Math.abs(x) < 1e-15 ? 0 : Math.abs(Math.abs(x) - 1) < 1e-15 ? Math.sign(x) : x);
/** Drehung um +Z (Grad, gegen den Uhrzeigersinn von oben). */
export function drehungZ(grad) {
  const w = grad * GRAD, c = exakt(Math.cos(w)), s = exakt(Math.sin(w));
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
/** Spiegelung an der senkrechten Ebene durch die Z-Achse, die mit +X den Winkel `grad` bildet. */
export function spiegelungZ(grad) {
  const w = 2 * grad * GRAD, c = exakt(Math.cos(w)), s = exakt(Math.sin(w));
  return [c, s, 0, 0, s, -c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}
export function matrixMal(a, b) {
  const m = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) m[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k];
  return m;
}
export function anwenden(m, p) {
  const z = p[2] ?? 0;
  return [m[0] * p[0] + m[4] * p[1] + m[8] * z + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * z + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * z + m[14]];
}
const flach = (m, p) => {
  const q = anwenden(m, [p[0], p[1], 0]);
  return [q[0], q[1]];
};

// ── Ebene Geometrie ────────────────────────────────────────────────────────────────────────────────────────────

const plus = (a, b) => [a[0] + b[0], a[1] + b[1]];
const minus = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mal = (a, s) => [a[0] * s, a[1] * s];
const skalar = (a, b) => a[0] * b[0] + a[1] * b[1];
const kreuz = (a, b) => a[0] * b[1] - a[1] * b[0];
const betrag = (a) => Math.hypot(a[0], a[1]);
const abstand = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const polar = (r, w) => [r * Math.cos(w), r * Math.sin(w)];
const einheit = (a) => mal(a, 1 / betrag(a));
const links = (a) => [-a[1], a[0]];
const winkelVon = (a) => Math.atan2(a[1], a[0]);

function punktStrecke(p, a, b) {
  const ab = minus(b, a), l2 = skalar(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, skalar(minus(p, a), ab) / l2)) : 0;
  return abstand(p, plus(a, mal(ab, t)));
}
/** Kleinster Abstand zweier Strecken (0, wenn sie sich schneiden). Fast kollineare Lagen (gegenüberliegende Arme der
 * Flocke liegen auf einer Geraden) entscheidet der Punktabstand, nicht das Vorzeichen eines Rundungsrests. */
export function streckenAbstand(a, b, c, d) {
  const eps = 1e-12 * (betrag(minus(b, a)) + betrag(minus(d, c)) + 1) ** 2;
  const d1 = kreuz(minus(b, a), minus(c, a)), d2 = kreuz(minus(b, a), minus(d, a));
  const d3 = kreuz(minus(d, c), minus(a, c)), d4 = kreuz(minus(d, c), minus(b, c));
  const quer = (x, y) => (x > eps && y < -eps) || (x < -eps && y > eps);
  if (quer(d1, d2) && quer(d3, d4)) return 0;
  return Math.min(punktStrecke(a, c, d), punktStrecke(b, c, d), punktStrecke(c, a, b), punktStrecke(d, a, b));
}
function innen(p, poly) {
  let drin = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) drin = !drin;
  }
  return drin;
}
/** Abstand zweier Vielecke (0, wenn sie sich berühren oder überlappen). */
export function vieleckAbstand(A, B) {
  if (A.some((p) => innen(p, B)) || B.some((p) => innen(p, A))) return 0;
  let d = Infinity;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) d = Math.min(d, streckenAbstand(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length]));
  return d;
}
function punktVieleck(p, A) {
  if (innen(p, A)) return 0;
  let d = Infinity;
  for (let i = 0; i < A.length; i++) d = Math.min(d, punktStrecke(p, A[i], A[(i + 1) % A.length]));
  return d;
}

// ── Kontur: geschlossener Umriss aus Strecken und Kreisbögen ───────────────────────────────────────────────────
// Stücke { art: "linie", a, b } und { art: "bogen", a, b, mitte, radius, ccw }; b eines Stücks ist a des nächsten
// (dasselbe Feld – so treffen sich die Kurven im Kern exakt). Gegen den Uhrzeigersinn: die Fläche liegt links.
// Die Funktionen rechnen in der Ebene (x, y); der Drehkörper nimmt x = r, y = z.

export const linie = (a, b) => ({ art: "linie", a, b });
export const bogen = (a, b, mitte, radius, ccw) => ({ art: "bogen", a, b, mitte, radius, ccw });

/** Startwinkel und Schwenk (mit Vorzeichen, ccw positiv) eines Bogens. */
export function bogenSchwenk(s) {
  const von = winkelVon(minus(s.a, s.mitte)), bis = winkelVon(minus(s.b, s.mitte));
  let d = bis - von;
  if (s.ccw) {
    while (d <= 1e-12) d += TAU;
    while (d > TAU) d -= TAU;
  } else {
    while (d >= -1e-12) d -= TAU;
    while (d < -TAU) d += TAU;
  }
  return { von, schwenk: d };
}
const stueckLaenge = (s) => (s.art === "linie" ? abstand(s.a, s.b) : s.radius * Math.abs(bogenSchwenk(s).schwenk));
function tangente(s, p) {
  if (s.art === "linie") return einheit(minus(s.b, s.a));
  const t = links(mal(minus(p, s.mitte), 1 / s.radius));
  return s.ccw ? t : mal(t, -1);
}
/** Knick (Grad im Bogenmaß, links positiv) vom Ende des Stücks s zum Anfang von t. */
export function knick(s, t) {
  const ein = tangente(s, s.b), aus = tangente(t, t.a);
  return Math.atan2(kreuz(ein, aus), skalar(ein, aus));
}
export function konturFlaeche(k) {
  let a = 0;
  for (const s of k) {
    a += kreuz(s.a, s.b) / 2;
    if (s.art === "bogen") {
      const b = bogenSchwenk(s).schwenk, x = Math.abs(b);
      a += Math.sign(b) * (s.radius ** 2 / 2) * (x - Math.sin(x));
    }
  }
  return a;
}
export const konturUmfang = (k) => k.reduce((u, s) => u + stueckLaenge(s), 0);
/** Gesamte Drehung der Tangente (2π für einen einfachen Umriss gegen den Uhrzeigersinn) – Probe für K. */
export function konturDrehung(k) {
  let d = 0;
  for (let i = 0; i < k.length; i++) {
    d += knick(k[i], k[(i + 1) % k.length]);
    if (k[i].art === "bogen") d += bogenSchwenk(k[i]).schwenk;
  }
  return d;
}
/** K der Versatzfläche A(d) = A − P·d + K·d²: Σ tan(Knick/2) an spitzen Ecken + Σ Bogenwinkel/2. */
export function konturK(k) {
  let K = 0;
  for (let i = 0; i < k.length; i++) {
    const t = knick(k[i], k[(i + 1) % k.length]);
    if (Math.abs(t) > 1e-9) K += Math.tan(t / 2);
    if (k[i].art === "bogen") K += bogenSchwenk(k[i]).schwenk / 2;
  }
  return K;
}
/** Erstes Flächenmoment ∫∫ x dA (für den Drehkörper um die y-Achse: V = 2π·M). */
export function konturMoment(k) {
  let m = 0;
  for (const s of k) {
    m += ((s.a[0] + s.b[0]) * kreuz(s.a, s.b)) / 6;
    if (s.art === "bogen") {
      const { von, schwenk } = bogenSchwenk(s), x = Math.abs(schwenk);
      if (x < 1e-6) continue;
      const flaeche = Math.sign(schwenk) * (s.radius ** 2 / 2) * (x - Math.sin(x));
      const d = (4 * s.radius * Math.sin(x / 2) ** 3) / (3 * (x - Math.sin(x)));
      m += flaeche * (s.mitte[0] + d * Math.cos(von + schwenk / 2));
    }
  }
  return m;
}
export function konturHuelle(k) {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  const nimm = (p) => {
    for (let i = 0; i < 2; i++) {
      min[i] = Math.min(min[i], p[i]);
      max[i] = Math.max(max[i], p[i]);
    }
  };
  for (const s of k) {
    nimm(s.a);
    nimm(s.b);
    if (s.art !== "bogen") continue;
    const { von, schwenk } = bogenSchwenk(s);
    for (let q = 0; q < 4; q++) {
      const w = (q * Math.PI) / 2;
      const d = (((schwenk > 0 ? w - von : von - w) % TAU) + TAU) % TAU;
      if (d < Math.abs(schwenk)) nimm(plus(s.mitte, polar(s.radius, w)));
    }
  }
  return { min, max };
}
/**
 * Punkte des Umrisses, Bögen in Stücken von höchstens `schritt` und – mit `pfeil` – so fein, dass keine Sehne weiter als
 * `pfeil` vom Bogen abweicht (ohne den Endpunkt des letzten Stücks).
 */
export function konturPunkte(k, schritt = 5 * GRAD, pfeil = Infinity) {
  const p = [];
  for (const s of k) {
    p.push(s.a);
    if (s.art !== "bogen") continue;
    const { von, schwenk } = bogenSchwenk(s);
    const w = pfeil < s.radius ? Math.min(schritt, 2 * Math.acos(1 - pfeil / s.radius)) : schritt;
    const n = Math.max(2, Math.ceil(Math.abs(schwenk) / w));
    for (let i = 1; i < n; i++) p.push(plus(s.mitte, polar(s.radius, von + (schwenk * i) / n)));
  }
  return p;
}
/** Pfeilhöhe der Sehnen in der Prüfung: weit unter der dünnsten Wand (0,8 mm) – auch flache, große Bögen (Glocke R ≈ 2000) liegen so dicht wie sie sind. */
export const PRUEF_PFEIL = 0.005;
/** null oder der Grund, warum der Umriss nicht taugt: offen, falscher Umlaufsinn, Splitterstück, Selbstschnitt/Berührung. */
export function konturPruefen(k, minStueck = 0.05) {
  if (!Array.isArray(k) || k.length < 2) return "zu wenige Stücke";
  for (let i = 0; i < k.length; i++) {
    const s = k[i];
    if (abstand(s.b, k[(i + 1) % k.length].a) > 1e-9) return `Lücke nach Stück ${i}`;
    if (!(stueckLaenge(s) >= minStueck)) return `Stück ${i} kürzer als ${minStueck} mm`;
    if (s.art === "bogen" && (Math.abs(abstand(s.a, s.mitte) - s.radius) > 1e-6 || Math.abs(abstand(s.b, s.mitte) - s.radius) > 1e-6)) return `Bogen ${i} liegt nicht auf seinem Kreis`;
  }
  if (!(konturFlaeche(k) > 0)) return "Umlaufsinn";
  // Strecken nach x sortiert, nur Paare mit überlappender Hülle genau prüfen (Nachbarn ausgenommen); Bögen nach
  // Pfeilhöhe geteilt – feste 5°-Sehnen eines großen Bogens lägen weiter innen als die Wand dick ist
  const p = konturPunkte(k, 5 * GRAD, PRUEF_PFEIL), n = p.length, eps = 1e-6;
  const seg = p.map((a, i) => {
    const b = p[(i + 1) % n];
    return { i, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) };
  });
  seg.sort((s, t) => s.x0 - t.x0);
  for (let u = 0; u < n; u++) {
    const s = seg[u];
    for (let v = u + 1; v < n && seg[v].x0 <= s.x1 + eps; v++) {
      const t = seg[v], d = Math.abs(s.i - t.i);
      if (t.y0 > s.y1 + eps || t.y1 < s.y0 - eps || d <= 1 || d === n - 1) continue;
      if (streckenAbstand(p[s.i], p[(s.i + 1) % n], p[t.i], p[(t.i + 1) % n]) < eps) return `Selbstschnitt zwischen Punkt ${Math.min(s.i, t.i)} und ${Math.max(s.i, t.i)}`;
    }
  }
  return null;
}
/** Kurven für den Kern: Strecken am Stück als Polylinie, Bögen als Bogen durch drei Punkte. */
export function konturKurven(k, nach3d) {
  const defs = [];
  let lauf = null;
  const abschliessen = () => {
    if (lauf) defs.push(lauf.length === 2 ? { art: "linie", a: lauf[0], b: lauf[1] } : { art: "polylinie", punkte: lauf, geschlossen: false });
    lauf = null;
  };
  for (const s of k) {
    if (s.art === "linie") {
      if (!lauf) lauf = [nach3d(s.a)];
      lauf.push(nach3d(s.b));
      continue;
    }
    abschliessen();
    const { von, schwenk } = bogenSchwenk(s);
    defs.push({ art: "bogen3", a: nach3d(s.a), m: nach3d(plus(s.mitte, polar(s.radius, von + schwenk / 2))), b: nach3d(s.b) });
  }
  if (lauf && defs.length === 0) {
    lauf.pop();
    return [{ art: "polylinie", punkte: lauf, geschlossen: true }];
  }
  abschliessen();
  return defs;
}
/**
 * Versatz um d nach innen – die Deckfläche nach einer 45°-Fase der Breite d: Strecken parallel, Bögen konzentrisch
 * (gegen den Uhrzeigersinn kleiner, im Uhrzeigersinn größer), spitze Ecken zwischen Strecken als Schnitt. null, wenn
 * ein Bogen verschwindet oder eine Strecke sich umkehrt.
 */
export function konturVersatz(k, d) {
  const neu = k.map((s) => {
    if (s.art === "linie") {
      const nl = mal(links(einheit(minus(s.b, s.a))), d);
      return linie(plus(s.a, nl), plus(s.b, nl));
    }
    const r = s.ccw ? s.radius - d : s.radius + d;
    const f = (p) => plus(s.mitte, mal(minus(p, s.mitte), r / s.radius));
    return bogen(f(s.a), f(s.b), s.mitte, r, s.ccw);
  });
  if (neu.some((s) => s.art === "bogen" && !(s.radius > 1e-9))) return null;
  for (let i = 0; i < neu.length; i++) {
    const s = neu[i], t = neu[(i + 1) % neu.length];
    if (abstand(s.b, t.a) < 1e-9) {
      t.a = s.b;
      continue;
    }
    if (s.art !== "linie" || t.art !== "linie") return null;
    const r = minus(s.b, s.a), q = minus(t.b, t.a), nenner = kreuz(r, q);
    if (Math.abs(nenner) < 1e-12) return null;
    const p = plus(s.a, mal(r, kreuz(minus(t.a, s.a), q) / nenner));
    s.b = p;
    t.a = p;
  }
  for (let i = 0; i < k.length; i++) if (k[i].art === "linie" && skalar(minus(neu[i].b, neu[i].a), minus(k[i].b, k[i].a)) <= 0) return null;
  return neu;
}
// Schrittweise: Punkte (doppelte fallen weg) und Bögen zum nächsten Punkt; schliessen() macht den Umriss exakt zu
function konturBau() {
  /** @type {any[]} */
  const stuecke = [];
  let erster = null, letzter = null;
  return {
    punkt(p) {
      if (!erster) erster = letzter = p;
      else if (abstand(p, letzter) > 1e-9) {
        stuecke.push(linie(letzter, p));
        letzter = p;
      }
    },
    bogen(b, mitte, radius, ccw) {
      stuecke.push(bogen(letzter, b, mitte, radius, ccw));
      letzter = b;
    },
    schliessen() {
      if (abstand(letzter, erster) < 1e-7) stuecke[stuecke.length - 1].b = erster;
      else stuecke.push(linie(letzter, erster));
      return stuecke;
    },
  };
}

// ── Zufall: eigener kleiner Generator (xorshift32 mit gemischtem Seed) ──────────────────────────────────────────

/** Gleicher Seed, gleiche Folge von Zahlen in [0, 1). */
export function zufall(seed) {
  let x = (Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) ^ 0xc2b2ae35) >>> 0 || 0x6d2b79f5;
  const weiter = () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
  for (let i = 0; i < 8; i++) weiter();
  return weiter;
}

// ── Schneeflocke ───────────────────────────────────────────────────────────────────────────────────────────────
// Jeder Arm im eigenen Rahmen: x längs des Arms, y quer; Stab der Breite w = 2h, Spitze mit 45°-Flanken, auf 0,8 mm
// abgeflacht, die Ecken der Fläche genau auf dem Kreis R. Ein Ast ist ein Stab gleicher Breite, der auf der Armachse
// (s, 0) unter dem Winkel α beginnt und ebenso endet. Die Äste der
// oberen Hälfte, an der Achse gespiegelt, ergeben die untere; sechs Drehungen um 60° die Flocke. Ein Ast taugt, wenn
// sein Teil außerhalb des Arms (y ≥ h) im Ø bleibt, zur Winkelhalbierenden zum Nachbararm (30°) mindestens h Abstand
// hält (zum Spiegelbild also ≥ Stab), zum Mittelsechseck und zur Öse ≥ Stab, und vor der Spitze Arm frei lässt.
// Benachbarte Äste laufen auseinander (außen spitzer): die engste Stelle liegt am Arm, der Abstand ihrer Austritte
// ergibt die Lücke exakt (astAbstand). Die Öse gilt für die Lagen immer – mit und ohne Öse dieselbe Flocke.

export const FLOCKE_VORGABEN = Object.freeze({ durchmesser: 80, staerke: 2.4, stab: 3, aeste: 2, seed: 7, oese: true });
export const FLOCKE_FELDER = Object.freeze({
  durchmesser: { name: "Ø", min: 30, max: 250, einheit: " mm" },
  staerke: { name: "Stärke", min: 1.2, max: 8, einheit: " mm" },
  stab: { name: "Stab", min: 1.2, max: 10, einheit: " mm" },
  aeste: { name: "Äste je Seite", min: 0, max: 5, ganz: true },
  seed: { name: "Muster-Nr.", min: 1, max: 9999, ganz: true },
  oese: { name: "Öse", schalter: true },
});
/** Stab höchstens 30 % des Radius – sonst bleibt keine Flocke. */
export const flockeStabMax = (durchmesser) => abrunden(Math.max(1.2, 0.15 * durchmesser), 0.1);
/** Öse der Flocke: Ring um die Spitze der oberen Armachse (Mitte bei R), Loch Ø 4. */
export function flockeRing(R, w) {
  const h = w / 2, wand = Math.min(3, Math.max(1.6, 0.6 * w));
  return { abstand: R, radius: Math.max(OESE_LOCH + wand, h + 1.2), loch: OESE_LOCH };
}
function flockeGrund(R, w, hexR) {
  const h = w / 2;
  return {
    R, w, h, hexR,
    hex: hexR > 0 ? Array.from({ length: 6 }, (_, j) => polar(hexR, j * 60 * GRAD)) : null,
    // wo die Armkante (y = h) die Mitte verlässt: Ecke zum Nachbararm bzw. Kante des Sechsecks (Ecken auf den Armen)
    xJ: hexR > 0 ? hexR - h / WURZEL3 : WURZEL3 * h,
    ring: flockeRing(R, w),
    ringMitte: [R, 0],
    spitze: Math.sqrt(R * R - SPITZE_HALB ** 2), // Ende der Armspitze: ihre Ecken liegen auf dem Kreis R
  };
}
/** Halbe Breite der abgeflachten Stabspitzen (Spitze 0,8 mm breit). */
export const SPITZE_HALB = 0.4;
/** Ast als Sechseck im Armrahmen (gegen den Uhrzeigersinn): Fuß rechts, Ecke außen, Ende rechts, Ende links, Ecke
 * innen, Fuß links – Länge l bis zur 0,8 mm breiten Spitze, deren Flanken unter 45° laufen. */
export function astUmriss(s, a, l, h) {
  const d = [Math.cos(a), Math.sin(a)], n = [-Math.sin(a), Math.cos(a)], B = [s, 0], k = l - h + SPITZE_HALB;
  const p = (x, y) => plus(B, plus(mal(d, x), mal(n, y)));
  return [p(0, -h), p(k, -h), p(l, -SPITZE_HALB), p(l, SPITZE_HALB), p(k, h), p(0, h)];
}
/** Teil eines Vielecks über y ≥ h (für den Ast: [Austritt außen, Ecke außen, Ende rechts, Ende links, Ecke innen, Austritt innen]). */
export function ueberKante(poly, h) {
  const aus = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    if (p[1] >= h) aus.push(p);
    if (p[1] >= h !== q[1] >= h) {
      const t = (h - p[1]) / (q[1] - p[1]);
      aus.push([p[0] + t * (q[0] - p[0]), h]);
    }
  }
  return aus;
}
/** Kürzester Ast: ragt 1,5 Stäbe über die Armkante. */
export const astMin = (a, h) => h / Math.sin(a) + 3 * h;
/** Nötiger Abstand der Fußpunkte zweier Äste (innen α1 ≥ außen α2), damit die Lücke am Arm ≥ Stab ist. */
export const astAbstand = (a1, a2, w) => w / Math.sin(a1) + (w / 2) * ((1 + Math.cos(a1)) / Math.sin(a1) + (1 - Math.cos(a2)) / Math.sin(a2));
function astGueltig(g, s, a, l) {
  const q = ueberKante(astUmriss(s, a, l, g.h), g.h);
  if (q.length !== 6) return false;
  for (const v of q) {
    if (betrag(v) > g.R + 1e-9) return false; // im Ø
    if (0.5 * v[0] - (WURZEL3 / 2) * v[1] < g.h - 1e-9) return false; // Lücke zum Spiegelbild am Nachbararm ≥ Stab
  }
  if (q[0][0] > g.spitze - g.h + SPITZE_HALB - g.w + 1e-9) return false; // vor der Spitze bleibt Arm frei
  if (g.hex && vieleckAbstand(q, g.hex) < g.w - 1e-9) return false;
  if (punktVieleck(g.ringMitte, q) < g.ring.radius + g.w - 1e-9) return false;
  return true;
}
function astUnten(g, a) {
  const l = astMin(a, g.h), schritt = 0.1 * g.w;
  for (let s = g.xJ; s <= g.R; s += schritt) {
    if (!astGueltig(g, s, a, l)) continue;
    let lo = Math.max(g.xJ, s - schritt), hi = s;
    if (s > g.xJ)
      for (let i = 0; i < 30; i++) {
        const m = (lo + hi) / 2;
        if (astGueltig(g, m, a, l)) hi = m;
        else lo = m;
      }
    return hi;
  }
  return null;
}
function astOben(g, a) {
  const l = astMin(a, g.h), schritt = 0.1 * g.w;
  for (let s = g.R; s >= g.xJ; s -= schritt) {
    if (!astGueltig(g, s, a, l)) continue;
    let lo = s, hi = Math.min(g.R, s + schritt);
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2;
      if (astGueltig(g, m, a, l)) lo = m;
      else hi = m;
    }
    return lo;
  }
  return null;
}
// So viele Äste wie gewünscht und möglich: Lagen mit Mindestabstand und zufällig verteiltem Rest, Längen zwischen dem
// kürzesten und dem längsten, der noch taugt
function flockeAeste(g, n, zz) {
  for (let k = n; k >= 1; k--) {
    const winkel = Array.from({ length: k }, (_, i) => Math.min(72, zz.winkelAussen + zz.spreizung * (k - 1 - i)) * GRAD);
    const lo = astUnten(g, winkel[0]), hi = astOben(g, winkel[k - 1]);
    if (lo === null || hi === null) continue;
    const noetig = winkel.slice(1).reduce((summe, a, i) => summe + astAbstand(winkel[i], a, g.w), 0);
    const frei = hi - lo - noetig;
    if (frei < -1e-9) continue;
    const gewicht = zz.lagen.slice(0, k + 1).map((u) => 0.15 + u);
    const summe = gewicht.reduce((x, y) => x + y, 0);
    const aeste = [];
    let s = lo + (Math.max(0, frei) * gewicht[0]) / summe;
    for (let i = 0; i < k; i++) {
      if (i > 0) s += astAbstand(winkel[i - 1], winkel[i], g.w) + (Math.max(0, frei) * gewicht[i]) / summe;
      const a = winkel[i], lMin = astMin(a, g.h);
      if (!astGueltig(g, s, a, lMin)) break;
      let l0 = lMin, l1 = 2 * g.R;
      for (let j = 0; j < 40; j++) {
        const m = (l0 + l1) / 2;
        if (astGueltig(g, s, a, m)) l0 = m;
        else l1 = m;
      }
      aeste.push({ s, winkel: a, laenge: lMin + (l0 - lMin) * (0.5 + 0.5 * zz.laengen[i]), laengeMax: l0 });
    }
    if (aeste.length === k) return aeste;
  }
  return [];
}
/** Die obere Armkante von innen nach außen: Austritt aus der Mitte, dann je Ast Austritt innen, Ecke, Spitze, Ecke, Austritt außen. */
function flockeKette(g, aeste) {
  const kette = [[g.xJ, g.h]];
  for (const a of aeste) {
    const [E, Pa, Er, El, Pi, F] = ueberKante(astUmriss(a.s, a.winkel, a.laenge, g.h), g.h);
    kette.push(F, Pi, El, Er, Pa, E);
  }
  return kette;
}
function flockeKontur(g, kette, oese) {
  const bau = konturBau();
  const unten = kette.map((p) => flach(spiegelungZ(0), p)); // an der Armachse gespiegelt
  const oben = [...kette].reverse();
  for (let k = 0; k < 6; k++) {
    const m = drehungZ(90 + 60 * k); // Arm 0 zeigt nach +Y und trägt die Öse
    const t = (p) => flach(m, p);
    for (const p of unten) bau.punkt(t(p));
    if (k === 0 && oese) {
      const xc = g.R - Math.sqrt(g.ring.radius ** 2 - g.h ** 2);
      bau.punkt(t([xc, -g.h]));
      bau.bogen(t([xc, g.h]), t(g.ringMitte), g.ring.radius, true);
    } else {
      const x = g.spitze - g.h + SPITZE_HALB;
      bau.punkt(t([x, -g.h]));
      bau.punkt(t([g.spitze, -SPITZE_HALB]));
      bau.punkt(t([g.spitze, SPITZE_HALB]));
      bau.punkt(t([x, g.h]));
    }
    for (const p of oben) bau.punkt(t(p));
  }
  return bau.schliessen();
}
/** Die Äste eines Arms im Armrahmen (für Prüfungen): je Ast das Fünfeck über der Armkante. */
export function flockeAstFlaechen(plan) {
  return plan.aesteLagen.map((a) => ueberKante(astUmriss(a.s, a.winkel, a.laenge, plan.stab / 2), plan.stab / 2));
}

export function flockePlanen(eingabe) {
  const r = werteLesen(eingabe, FLOCKE_VORGABEN, FLOCKE_FELDER);
  if (!r.ok) return r;
  const p = r.p, D = p.durchmesser, R = D / 2, t = p.staerke, hinweise = [];
  let w = p.stab;
  const wMax = flockeStabMax(D);
  if (w > wMax + 1e-9) {
    hinweise.push(`Stab auf ${mm(wMax)} mm begrenzt (höchstens 30 % des Radius)`);
    w = wMax;
  }
  // Feste Reihenfolge der Zufallszahlen: dieselbe Nummer gibt dieselbe Flocke, auch mit weniger Ästen
  const z = zufall(p.seed);
  const zz = { mitte: z(), mitteGroesse: z(), winkelAussen: 40 + 20 * z(), spreizung: 8 * z(), lagen: [z(), z(), z(), z(), z(), z()], laengen: [z(), z(), z(), z(), z()] };
  let hexR = zz.mitte < 0.3 ? 0 : Math.min(w * (1.7 + 1.3 * zz.mitteGroesse), 0.3 * R);
  if (hexR < 1.7 * w) hexR = 0;
  const g = flockeGrund(R, w, hexR);
  const aeste = flockeAeste(g, p.aeste, zz);
  if (aeste.length < p.aeste) hinweise.push(aeste.length ? `Äste auf ${aeste.length} je Seite begrenzt (Lücke ≥ Stab, im Ø)` : "Keine Äste: am Arm ist kein Platz (Lücke ≥ Stab)");
  const kontur = flockeKontur(g, flockeKette(g, aeste), p.oese);
  const grund = konturPruefen(kontur);
  if (grund) throw new Error(`Schneeflocke: Umriss ungültig (${grund})`);
  const loch = p.oese ? { mitte: flach(drehungZ(90), g.ringMitte), radius: OESE_LOCH } : null;
  const volumen = t * konturFlaeche(kontur) - (loch ? Math.PI * OESE_LOCH ** 2 * t : 0);
  const h = konturHuelle(kontur);
  const info = [
    { name: "Maße", wert: `Ø ${mm(D)} mm Spitze zu Spitze · Stärke ${mm(t)} · Stab ${mm(w)}${loch ? ` · mit Öse ${mm(h.max[1] - h.min[1])} mm hoch` : ""}` },
    { name: "Äste", wert: `${aeste.length ? `${aeste.length} je Seite, ${12 * aeste.length} gesamt` : "keine"} · ${hexR ? `Mittelsechseck Ø ${mm(2 * hexR)}` : "ohne Mittelsechseck"} · Muster-Nr. ${p.seed}` },
    { name: "Volumen", wert: masseText(volumen) },
  ];
  if (loch) info.push({ name: "Öse", wert: `Ring Ø ${mm(2 * g.ring.radius)}, Loch Ø ${mm(2 * OESE_LOCH)} an der oberen Spitze` });
  for (const x of hinweise) info.push({ name: "Hinweis", wert: x });
  return {
    ok: true,
    plan: {
      art: "schneeflocke",
      schluessel: { durchmesser: D, staerke: t, stab: w, aeste: p.aeste, seed: p.seed, oese: p.oese },
      kontur, staerke: t, stab: w, loch, volumen, hexR,
      aesteLagen: aeste.map((a) => ({ s: a.s, winkel: a.winkel, laenge: a.laenge })),
      ring: loch ? { mitte: loch.mitte, radius: g.ring.radius } : null,
      huelle: { min: [h.min[0], h.min[1], 0], max: [h.max[0], h.max[1], t] },
    },
    info,
    hinweise,
  };
}

// ── Stern ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Zacke k zeigt unter 90° + k·360°/n; zwischen zwei Zacken liegt die Innenecke auf r = innen·R. Jede Spitze ist ein
// Bogen mit Radius ρ = max(0,4; Fase + 0,3), der den Außenkreis R berührt; die Kanten sind die Tangenten von den
// Innenecken an diesen Bogen – so stimmt der Ø, die Spitze bleibt ≥ 0,8 mm breit, und die Fase findet auch an spitzen
// Zacken einen Kegel (Radius ρ − f ≥ 0,3) statt einer Nullstelle. Die Fase (45°) klemmt der Plan, bis die Seitenwand
// ≥ 25 % der Stärke bleibt und die Deckfläche (der Versatz des Umrisses um die Fase) ein gültiger Umriss bleibt.
// Auch die Innenecken sind gerundet (nach außen R ≥ Fase + 0,3, nach innen ein Bogen von mindestens 0,3 mm, fast
// gerade Ecken unter 0,006° entfallen): der Umriss ist durchweg tangentenstetig. OpenCascade legt die Fase an Ecken
// mit einem Knick unter etwa 10° nämlich nicht mehr auf Gehrung, sondern zieht sie darüber hinweg (in beiden Kernen
// gemessen, der Fehler wächst mit dem Knick) – bei Innen/Außen ≈ cos(180°/Zacken) wären das alle Innenecken. So
// entsteht ein glattes Fasenband aus Ebenen und Kegeln, und K = π.
// Öse: Ring (Loch Ø 4, Wand 1,6 + Fase) auf der oberen Zacke, mit Kehlen R 1 in die Kanten; die Lage sucht der Plan
// so, dass der Steg zwischen Ring und Zacke ≥ max(2; 2·Fase + 0,8) mm breit ist und der Ring die Nachbarzacken frei
// lässt – sonst lehnt er die Öse ab (sehr spitze oder dicht stehende Zacken).

export const STERN_VORGABEN = Object.freeze({ zacken: 5, durchmesser: 80, innen: 0.45, staerke: 4, fase: 0.8, oese: true });
export const STERN_FELDER = Object.freeze({
  zacken: { name: "Zacken", min: 3, max: 16, ganz: true },
  durchmesser: { name: "Ø", min: 20, max: 300, einheit: " mm" },
  innen: { name: "Innen/Außen", min: 0.2, max: 0.9 },
  staerke: { name: "Stärke", min: 1.2, max: 20, einheit: " mm" },
  fase: { name: "Fase", min: 0, max: 5, einheit: " mm" },
  oese: { name: "Öse", schalter: true },
});
export const sternSpitze = (f) => Math.max(0.4, f + 0.3);
export const sternSeite = (t) => Math.max(0.6, 0.25 * t);
const STERN_KEHLE = 1;

function tangentenPunkt(P, C, rho, wSpitze, seite) {
  const v = minus(P, C), d = betrag(v);
  if (!(d > 1.05 * rho + 0.1)) return null;
  const g = Math.acos(rho / d), w0 = winkelVon(v);
  const a = plus(C, polar(rho, w0 + g)), b = plus(C, polar(rho, w0 - g));
  const quer = (p) => -Math.sin(wSpitze) * (p[0] - C[0]) + Math.cos(wSpitze) * (p[1] - C[1]);
  return seite > 0 === quer(a) > quer(b) ? a : b;
}
function kreisEintritt(P, e, c, r) {
  const w = minus(P, c), b = skalar(w, e), d = b * b - (skalar(w, w) - r * r);
  return d > 0 ? -b - Math.sqrt(d) : null;
}
// Ein Versuch für die Öse: Ringmitte (0, R − δ); null, wenn eine Bedingung fehlt
function oeseVersuch(g, ra, delta, wMin) {
  const rj = STERN_KEHLE, c = [0, g.R - delta], n = g.n;
  const Pr = g.P[n - 1], Tr = g.T[0].cw;
  if (abstand(Pr, c) < ra + rj + 0.5) return null;
  // Steg: wo die Kante in den Ring tritt, und Kehle davor
  const L = abstand(Pr, Tr), e = einheit(minus(Tr, Pr));
  const sX = kreisEintritt(Pr, e, c, ra);
  if (sX === null || sX < 1 || sX > L - 0.05) return null;
  if (2 * (Pr[0] + sX * e[0]) < wMin) return null; // Steg zwischen Ring und Zacke
  const nAus = [e[1], -e[0]]; // die Fläche liegt links der Kante
  const q0 = plus(Pr, mal(nAus, rj));
  const s1 = kreisEintritt(q0, e, c, ra + rj);
  if (s1 === null || s1 < 0.5 || s1 > sX) return null;
  // die Spitze liegt ganz im Ring, die übrigen Zacken bleiben frei
  const spitze = bogen(g.T[0].cw, g.T[0].ccw, g.C[0], g.rho, true);
  for (const p of [...konturPunkte([spitze], 10 * GRAD), g.T[0].ccw]) if (abstand(p, c) > ra - 0.3) return null;
  for (const k of Array.from({ length: n - 1 }, (_, i) => (i % 2 ? n - 1 - (i >> 1) : 1 + (i >> 1)))) {
    if (punktStrecke(c, g.P[k - 1], g.T[k].cw) < ra + 2 * rj + 0.3 || punktStrecke(c, g.T[k].ccw, g.P[k]) < ra + 2 * rj + 0.3) return null;
    for (const p of konturPunkte([bogen(g.T[k].cw, g.T[k].ccw, g.C[k], g.rho, true)], 10 * GRAD)) if (abstand(p, c) < ra + 2 * rj + 0.3) return null;
  }
  const F = plus(q0, mal(e, s1)), kante = plus(Pr, mal(e, s1)), kreis = plus(c, mal(einheit(minus(F, c)), ra));
  const sp = (p) => flach(spiegelungZ(90), p); // die linke Seite: an der Achse der oberen Zacke gespiegelt
  return { delta, mitte: c, ra, rj, rechts: { kante, kreis, mitte: F }, links: { kante: sp(kante), kreis: sp(kreis), mitte: sp(F) } };
}
// Ringmitte zuerst auf der Spitze (δ = 0), dann abwechselnd tiefer (breiterer Steg) und höher (mehr Abstand zu den
// Nachbarzacken) – der erste Versuch, der alle Bedingungen erfüllt, gilt
function sternOese(g, f) {
  const ra = OESE_LOCH + 1.6 + f, wMin = Math.max(2, 2 * f + 0.8);
  const dMin = -(ra - 0.6), dMax = ra - 0.6, schritt = ra / 40;
  for (let i = 0; i <= 80; i++) {
    const d = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * schritt;
    if (d < dMin || d > dMax) continue;
    const v = oeseVersuch(g, ra, d, wMin);
    if (v) return v;
  }
  return null;
}
/** Umriss des Sterns (mit Öse oben); { ok: false, grund } wenn die Werte keinen Stern ergeben. `pruefen` = false lässt
 * die Prüfung auf Selbstschnitt weg (Suche der größten Fase – das Ergebnis prüft sternFaseMax). */
export function sternGeometrie(n, R, q, f, oese, pruefen = true) {
  const rho = sternSpitze(f), r = q * R;
  const wSpitze = (k) => Math.PI / 2 + (TAU * k) / n;
  const P = Array.from({ length: n }, (_, k) => polar(r, wSpitze(k) + Math.PI / n));
  const C = Array.from({ length: n }, (_, k) => polar(R - rho, wSpitze(k)));
  const T = [];
  for (let k = 0; k < n; k++) {
    const cw = tangentenPunkt(P[(k + n - 1) % n], C[k], rho, wSpitze(k), -1);
    const ccw = tangentenPunkt(P[k], C[k], rho, wSpitze(k), 1);
    if (!cw || !ccw || abstand(cw, P[(k + n - 1) % n]) < 0.5 || abstand(ccw, P[k]) < 0.5) return { ok: false, grund: "spitze" };
    T.push({ cw, ccw });
  }
  const o = oese ? sternOese({ n, R, P, C, T, rho }, f) : null;
  if (oese && !o) return { ok: false, grund: "oese" };
  // Kanten an der Innenecke k: von der Spitze k (bzw. der Öse) herein, zur Spitze k + 1 hinaus
  const herein = (k) => (k === 0 && o ? o.links.kante : T[k].ccw);
  const hinaus = (k) => (k === n - 1 && o ? o.rechts.kante : T[(k + 1) % n].cw);
  const ecken = [];
  for (let k = 0; k < n; k++) {
    const a = herein(k), b = hinaus(k), e1 = einheit(minus(P[k], a)), e2 = einheit(minus(b, P[k]));
    const tau = Math.atan2(kreuz(e1, e2), skalar(e1, e2));
    if (Math.abs(tau) < 1e-4) {
      ecken.push(null); // fast gerade: die Kanten laufen durch
      continue;
    }
    const tan = Math.tan(Math.abs(tau) / 2), platz = Math.min(abstand(a, P[k]), abstand(P[k], b)) - 0.3;
    let rc = tau > 0 ? Math.max(f + 0.3, 0.4, 0.3 / tau) : Math.max(0.5, 0.3 / -tau);
    if (rc * tan > platz) rc = platz / tan;
    if (!(rc > 0) || (tau > 0 && rc < f + 0.3 - 1e-9) || rc * Math.abs(tau) < 0.05) return { ok: false, grund: "ecke" };
    const T1 = minus(P[k], mal(e1, rc * tan));
    ecken.push({ T1, T2: plus(P[k], mal(e2, rc * tan)), mitte: plus(T1, mal(links(e1), tau > 0 ? rc : -rc)), rc, ccw: tau > 0 });
  }
  const bau = konturBau();
  for (let k = 0; k < n; k++) {
    if (k === 0 && o) {
      bau.punkt(o.rechts.kante);
      bau.bogen(o.rechts.kreis, o.rechts.mitte, o.rj, false);
      bau.bogen(o.links.kreis, o.mitte, o.ra, true);
      bau.bogen(o.links.kante, o.links.mitte, o.rj, false);
    } else {
      bau.punkt(T[k].cw);
      bau.bogen(T[k].ccw, C[k], rho, true);
    }
    const e = ecken[k];
    if (e) {
      bau.punkt(e.T1);
      bau.bogen(e.T2, e.mitte, e.rc, e.ccw);
    }
  }
  const kontur = bau.schliessen();
  const grund = pruefen ? konturPruefen(kontur) : null;
  if (grund) return { ok: false, grund };
  // Radius der Innenecken (ohne die an der Öse, deren Kanten kürzer sind)
  const eckRadius = (ecken[1] ?? ecken[0])?.rc ?? 0;
  return { ok: true, kontur, rho, eckRadius, oese: o, P };
}
/** Passt die Fase f (45°) zu Umriss und Stärke? Seite ≥ 25 %, Bögen nach außen behalten R ≥ 0,3, und die Deckfläche
 * (Versatz um f) ist ein gültiger Umriss ohne Splitter. */
export function sternFaseGueltig(kontur, f, t) {
  if (!(f > 0)) return true;
  if (f > t - sternSeite(t) + 1e-9) return false;
  if (kontur.some((s) => s.art === "bogen" && s.ccw && s.radius - f < 0.3 - 1e-9)) return false;
  const deck = konturVersatz(kontur, f);
  return deck !== null && konturPruefen(deck, 0.02) === null;
}
/** Größte Fase, die zu Zacken, Ø, Innen/Außen, Stärke und Öse passt (0, wenn keine). */
export function sternFaseMax(n, R, q, t, oese) {
  const gut = (f, pruefen = false) => {
    const g = sternGeometrie(n, R, q, f, oese, pruefen);
    return g.ok && sternFaseGueltig(g.kontur, f, t);
  };
  const oben = Math.min(5, t - sternSeite(t));
  if (!(oben > 0)) return 0;
  let f = oben;
  if (!gut(oben)) {
    let lo = 0, hi = oben;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (gut(m)) lo = m;
      else hi = m;
    }
    f = abrunden(lo, 0.05);
  }
  while (f > 0 && !gut(f, true)) f = abrunden(f - 0.05, 0.05);
  return f;
}
export function sternPlanen(eingabe) {
  const r = werteLesen(eingabe, STERN_VORGABEN, STERN_FELDER);
  if (!r.ok) return r;
  const p = r.p, n = p.zacken, D = p.durchmesser, R = D / 2, t = p.staerke, hinweise = [];
  const g0 = sternGeometrie(n, R, p.innen, 0, p.oese);
  if (!g0.ok) {
    if (g0.grund === "oese") return falsch("Öse passt nicht an die obere Zacke – weniger Zacken, größerer Ø, größeres Innen/Außen oder ohne Öse", "oese");
    return falsch("So ergibt sich kein Stern – größerer Ø oder anderes Innen/Außen", "innen");
  }
  // Gewünschte Fase bis zur größten machbaren; passt sie dort nicht (die Prüfung ist nicht überall monoton), in
  // 0,05-Schritten kleiner – mit Hinweis statt Absage
  let f = p.fase;
  if (f > 0) {
    const passt = (x) => {
      const g = sternGeometrie(n, R, p.innen, x, p.oese);
      return g.ok && sternFaseGueltig(g.kontur, x, t);
    };
    let x = Math.min(f, sternFaseMax(n, R, p.innen, t, p.oese));
    while (x > 0 && !passt(x)) x = abrunden(x - 0.05, 0.05);
    if (x < f - 1e-9) hinweise.push(x > 0 ? `Fase auf ${mm(x)} mm begrenzt (Spitzen, Kanten, Stärke)` : "Fase entfällt: Zacken oder Stärke lassen keine zu");
    f = x;
  }
  const g = f > 0 ? sternGeometrie(n, R, p.innen, f, p.oese) : g0;
  if (!g.ok) throw new Error("Stern: Umriss zur Fase ungültig");
  const kontur = g.kontur;
  const A = konturFlaeche(kontur), P = konturUmfang(kontur), K = konturK(kontur);
  const loch = g.oese ? { mitte: g.oese.mitte, radius: OESE_LOCH } : null;
  const volumen = t * A - (P * f * f) / 2 + (K * f ** 3) / 3 - (loch ? Math.PI * OESE_LOCH ** 2 * t : 0);
  const h = konturHuelle(kontur);
  const info = [
    { name: "Maße", wert: `Ø ${mm(D)} mm · ${n} Zacken · innen Ø ${mm(2 * p.innen * R)} · Stärke ${mm(t)}${loch ? ` · mit Öse ${mm(h.max[1] - h.min[1])} mm hoch` : ""}` },
    { name: "Kanten", wert: `${f > 0 ? `Fase ${mm(f)} mm oben` : "ohne Fase"} · Spitzen R ${mm(g.rho)}${g.eckRadius ? ` · Innenecken R ${mm(g.eckRadius)}` : ""}` },
    { name: "Volumen", wert: masseText(volumen) },
  ];
  if (loch) info.push({ name: "Öse", wert: `Ring Ø ${mm(2 * g.oese.ra)}, Loch Ø ${mm(2 * OESE_LOCH)} an der oberen Zacke` });
  for (const x of hinweise) info.push({ name: "Hinweis", wert: x });
  return {
    ok: true,
    plan: {
      art: "stern",
      schluessel: { zacken: n, durchmesser: D, innen: p.innen, staerke: t, fase: f, oese: p.oese },
      kontur, staerke: t, fase: f, spitze: g.rho, loch, volumen,
      ring: loch ? { mitte: g.oese.mitte, radius: g.oese.ra } : null,
      huelle: { min: [h.min[0], h.min[1], 0], max: [h.max[0], h.max[1], t] },
    },
    info,
    hinweise,
  };
}

// ── Christbaumschmuck (Drehkörper) ─────────────────────────────────────────────────────────────────────────────
// Profil in der (r, z)-Ebene von unten nach oben, überall höchstens 45° gegen die Senkrechte – nach außen (Überhang)
// und nach innen (im Vasenmodus hängt die Wand sonst nach innen über). Kugel-Fuß dort, wo die Kugel 45° erreicht
// (r = z_M = R/√2), danach:
// - Kugel: Kugelbogen bis +45°, Kegel unter 45° bis zum Hals.
// - Tropfen: Kugel bis zum Äquator, dann ein Spitzbogen (senkrecht am Äquator) – bis 45° und Kegel, oder bis zum
//   Hals, wenn er dort schon flacher als 45° ist.
// - Zwiebel: Kugel bis zur Breite θ ≤ 45°, dann eine Kehle, die senkrecht in den Hals läuft (Zwiebelspitze).
// - Glocke: ebener Rand R unten, Kehle von 45° zur Taille, gerade Taille, Schulter zurück auf 45°, Kegel zum Hals.
// „streckung“ ist die Höhe bis zum Hals durch den Ø; unter dem Machbaren der Form hebt der Plan sie an. Die Kappe
// (Hülse mit Bohrung r_Hals + Spiel, 45°-Dach innen und außen, Stift oben, Lasche mit Tropfen-Öhr Ø 3,5 quer) druckt
// mit der Öffnung nach unten ohne Stütze.
// Die Kappe hält nicht von selbst (glatte Bohrung mit Spiel) – der Plan nennt darum das Kleben als Montageschritt
// (KAPPE_KLEBEN). Eine Rastung trägt dieser Hals nicht: im Vasenmodus ist er ein geschlossener Ring aus einer Wand.
// Eine umlaufende Wulst müsste beim Aufdrücken um ihr Übermaß enger werden (Stauchung = Übermaß / Radius: 0,3 mm an
// Ø 14 sind 4 %, PLA gibt bis etwa 2 % elastisch nach – es bliebe ein Hinterschnitt um 0,1 mm, kleiner als die
// Drucktoleranz). Einzelne Nasen brauchten das Spiel zum Ausweichen (Hinterschnitt höchstens so groß wie das Spiel, bei
// Spiel 0 keiner), überdehnen Hälse unter Ø 10, und auf einen normal gedruckten, steifen Hals ginge die Kappe dann gar
// nicht mehr. Ein Bajonett (Nasen am Hals, Schlitze in der Kappe) hielte ohne Federn, braucht aber einen längeren Hals
// und einen Probedruck – offen.

export const KUGEL_FORMEN = Object.freeze(["kugel", "tropfen", "zwiebel", "glocke"]);
const FORM_NAME = Object.freeze({ kugel: "Christbaumkugel", tropfen: "Tropfen", zwiebel: "Zwiebel", glocke: "Glocke" });
export const KUGEL_VORGABEN = Object.freeze({ form: "kugel", durchmesser: 70, streckung: 1, hals: 14, kappe: true, spiel: 0.2 });
export const KUGEL_FELDER = Object.freeze({
  form: { name: "Form", wahl: KUGEL_FORMEN },
  durchmesser: { name: "Ø", min: 30, max: 150, einheit: " mm" },
  streckung: { name: "Höhe/Ø", min: 0.6, max: 2.5 },
  hals: { name: "Hals Ø", min: 6, max: 40, einheit: " mm" },
  kappe: { name: "Kappe", schalter: true },
  spiel: { name: "Spiel", min: 0, max: 0.8, einheit: " mm" },
});
/** Halshöhe zum Hals-Ø: 0,4·Ø + 2, zwischen 4 und 10 mm. */
export const halsHoehe = (hals) => Math.min(10, Math.max(4, 0.4 * hals + 2));
export const OEHR_RADIUS = 1.75; // Öhr der Kappe Ø 3,5
/** Montageschritt im Plan, solange die Kappe keine Rastung hat (siehe oben): am Öhr aufgehängt trägt sonst nichts den Schmuck. */
export const KAPPE_KLEBEN = "Kappe mit einem Tropfen Kleber auf dem Hals sichern – sie rastet nicht ein";

const zwiebelRadius = (R, rh, t) => (R * Math.cos(t) - rh) / (1 - Math.cos(t));
const zwiebelHoehe = (R, rh, t) => Math.sin(t) * (R + zwiebelRadius(R, rh, t));
// Kehle der Zwiebel höchstens 40 R: kleinster Breitengrad
function zwiebelMinWinkel(R, rh) {
  let lo = 0.1 * GRAD, hi = 45 * GRAD;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (zwiebelRadius(R, rh, m) > 40 * R) lo = m;
    else hi = m;
  }
  return hi;
}
const glockeMasse = (R, rh) => ({ rf: 0.22 * R, rs: 0.3 * R, lc: 0.35 * (R - rh) * WURZEL2 });
// Waagrechter und senkrechter Rest für die Taille bei Neigung a und Halshöhe z
function glockeRest(R, rh, a, z) {
  const m = glockeMasse(R, rh), c = m.rf + m.rs;
  return { x: rh - R - c * (S45 - Math.cos(a)) + S45 * m.lc, z: z - c * (S45 - Math.sin(a)) - S45 * m.lc };
}
function glockeHoehe(R, rh, a) {
  const m = glockeMasse(R, rh), c = m.rf + m.rs, x = glockeRest(R, rh, a, 0).x;
  return (-x / Math.sin(a)) * Math.cos(a) + c * (S45 - Math.sin(a)) + S45 * m.lc;
}
/** Machbare Halshöhe z (Fuß bis Halsansatz) der Form: [min, max] in mm. */
export function kugelBereich(form, R, rh) {
  const zm = R * S45;
  if (form === "kugel") return [3 * zm - rh, 3 * zm - rh];
  if (form === "tropfen") return [zm + WURZEL2 * R - rh, Infinity];
  if (form === "zwiebel") return [zm + zwiebelHoehe(R, rh, 45 * GRAD), zm + zwiebelHoehe(R, rh, zwiebelMinWinkel(R, rh))];
  return [glockeHoehe(R, rh, 40 * GRAD), Infinity];
}
// Die Stücke der Außenkante vom Fuß bis zum Halsansatz (z im Bereich)
function formStuecke(form, R, rh, z) {
  const zm = R * S45, fuss = [zm, 0];
  if (form === "kugel") {
    const a = [zm, 2 * zm];
    return { fuss, stuecke: [bogen(fuss, a, [0, zm], R, true), linie(a, [rh, 3 * zm - rh])] };
  }
  if (form === "tropfen") {
    const quer = R - rh, aeq = [R, zm];
    const unten = bogen(fuss, aeq, [0, zm], R, true);
    let top = z - zm, rho = (top - quer) / (WURZEL2 - 1);
    if (quer - rho * (1 - S45) >= 0.1) {
      const c = [R - rho, zm], q = [R - rho + rho * S45, zm + rho * S45];
      return { fuss, stuecke: [unten, bogen(aeq, q, c, rho, true), linie(q, [rh, q[1] + q[0] - rh])] };
    }
    // ohne Kegel: der Spitzbogen endet am Hals mit höchstens 45° – kürzer als (1 + √2)·quer ginge er steiler aus (der
    // Kegel davor wäre unter 0,1 mm), darum höchstens 0,15 mm höher als gewünscht
    top = Math.max(top, (1 + WURZEL2) * quer);
    rho = (top ** 2 + quer ** 2) / (2 * quer);
    return { fuss, stuecke: [unten, bogen(aeq, [rh, zm + top], [R - rho, zm], rho, true)] };
  }
  if (form === "zwiebel") {
    let lo = zwiebelMinWinkel(R, rh), hi = 45 * GRAD;
    for (let i = 0; i < 80; i++) {
      const m = (lo + hi) / 2;
      if (zm + zwiebelHoehe(R, rh, m) > z) lo = m;
      else hi = m;
    }
    const t = (lo + hi) / 2, rho = zwiebelRadius(R, rh, t);
    const p1 = [R * Math.cos(t), zm + R * Math.sin(t)], c = [(R + rho) * Math.cos(t), zm + (R + rho) * Math.sin(t)];
    return { fuss, stuecke: [bogen(fuss, p1, [0, zm], R, true), bogen(p1, [rh, c[1]], c, rho, false)] };
  }
  // Glocke: Neigung der Taille a mit atan2(−x, z) = a (Halbierung)
  const m = glockeMasse(R, rh);
  let lo = 1e-6, hi = 40 * GRAD;
  for (let i = 0; i < 80; i++) {
    const a = (lo + hi) / 2, rest = glockeRest(R, rh, a, z);
    if (Math.atan2(-rest.x, rest.z) > a) lo = a;
    else hi = a;
  }
  const a = (lo + hi) / 2, rest = glockeRest(R, rh, a, z), lw = Math.hypot(rest.x, rest.z);
  const p0 = [R, 0], cf = [R + m.rf * S45, m.rf * S45];
  const w0 = [cf[0] - m.rf * Math.cos(a), cf[1] - m.rf * Math.sin(a)];
  const w1 = plus(w0, mal([-Math.sin(a), Math.cos(a)], lw));
  const cs = plus(w1, mal([-Math.cos(a), -Math.sin(a)], m.rs));
  const s1 = plus(cs, [m.rs * S45, m.rs * S45]);
  return { fuss: p0, stuecke: [bogen(p0, w0, cf, m.rf, false), linie(w0, w1), bogen(w1, s1, cs, m.rs, true), linie(s1, [rh, s1[1] + s1[0] - rh])] };
}
/** Steilste Stelle der Außenkante: größtes |dr/dz| (≤ 1 heißt höchstens 45°) und ob z überall steigt. */
export function profilSteigung(stuecke) {
  let max = 0, steigt = true;
  for (const s of stuecke) {
    const ts = s.art === "linie" ? [tangente(s, s.a)] : konturPunkte([s], 2 * GRAD).concat([s.b]).map((p) => tangente(s, p));
    for (const t of ts) {
      if (!(t[1] > 1e-9)) steigt = false;
      else max = Math.max(max, Math.abs(t[0] / t[1]));
    }
  }
  return { max, steigt };
}
/** Kappe zum Hals (Radius rh) mit Spiel und Halshöhe hn: Profil (r, z), Lasche und Öhr (x, z), Maße. */
export function kappePlanen(rh, spiel, hn) {
  const rb = rh + spiel, wand = Math.min(3.2, Math.max(1.6, 0.3 * rh)), rk = rb + wand;
  const hb = hn + 0.4, hc = hb + (WURZEL2 - 1) * wand, zSpitze = hb + rb;
  const rl = OEHR_RADIUS, dicke = 3, breite = 2 * (rl * WURZEL2 + 1.2);
  let rFin = Math.hypot(breite / 2, dicke / 2) + 0.5;
  const kegel = rk - rFin >= 1;
  if (!kegel) rFin = rk;
  const zKegel = kegel ? hc + rk - rFin : 0;
  const zOben = Math.max(kegel ? zKegel + 1.5 : 0, zSpitze + 1.4);
  const bau = konturBau();
  for (const p of [[rb, 0], [rk, 0], ...(kegel ? [[rk, hc], [rFin, zKegel]] : []), [rFin, zOben], [0, zOben], [0, zSpitze], [rb, hb]]) bau.punkt(p);
  const profil = bau.schliessen();
  const zLoch = zOben + rl + 1.2, b2 = breite / 2, z0 = zOben - 1;
  const l = konturBau();
  l.punkt([-b2, z0]);
  l.punkt([b2, z0]);
  l.punkt([b2, zLoch]);
  l.bogen([-b2, zLoch], [0, zLoch], b2, true);
  const lasche = l.schliessen();
  const o = konturBau();
  o.punkt([-rl * S45, zLoch + rl * S45]);
  o.bogen([rl * S45, zLoch + rl * S45], [0, zLoch], rl, true);
  o.punkt([0, zLoch + rl * WURZEL2]);
  const oehr = o.schliessen();
  const volumen = TAU * konturMoment(profil) + dicke * (konturFlaeche(lasche) - breite * (zOben - z0)) - dicke * konturFlaeche(oehr);
  return { rb, rk, wand, hb, zOben, zLoch, hoehe: zLoch + b2, dicke, breite, profil, lasche, oehr, volumen };
}
export function kugelPlanen(eingabe) {
  const r = werteLesen(eingabe, KUGEL_VORGABEN, KUGEL_FELDER);
  if (!r.ok) return r;
  const p = r.p, D = p.durchmesser, R = D / 2, hinweise = [];
  let hals = p.hals;
  if (hals > D / 2 + 1e-9) {
    hals = D / 2;
    hinweise.push(`Hals auf ${mm(hals)} mm begrenzt (höchstens halber Ø)`);
  }
  const rh = hals / 2, hn = halsHoehe(hals);
  const [zLo, zHi] = kugelBereich(p.form, R, rh);
  let z = p.form === "kugel" ? zLo : p.streckung * D;
  if (p.form !== "kugel" && z < zLo) {
    z = zLo;
    hinweise.push(`Höhe/Ø auf ${zahl(zLo / D)} angehoben – sonst steiler als 45°`);
  } else if (z > zHi) {
    z = zHi;
    hinweise.push(`Höhe/Ø auf ${zahl(zHi / D)} begrenzt`);
  }
  const form = formStuecke(p.form, R, rh, z);
  const neigung = profilSteigung(form.stuecke);
  if (!neigung.steigt || neigung.max > 1 + 1e-9) throw new Error(`Schmuck: Profil steiler als 45° (${neigung.max})`);
  const zHals = form.stuecke[form.stuecke.length - 1].b[1], zTop = zHals + hn;
  const bau = konturBau();
  bau.punkt([0, 0]);
  bau.punkt(form.fuss);
  for (const s of form.stuecke) {
    if (s.art === "linie") bau.punkt(s.b);
    else bau.bogen(s.b, s.mitte, s.radius, s.ccw);
  }
  bau.punkt([rh, zTop]);
  bau.punkt([0, zTop]);
  const profil = bau.schliessen();
  const grund = konturPruefen(profil);
  if (grund) throw new Error(`Schmuck: Profil ungültig (${grund})`);
  const vSchmuck = TAU * konturMoment(profil);
  const rMax = konturHuelle(profil).max[0];
  const kappe = p.kappe ? kappePlanen(rh, p.spiel, hn) : null;
  if (kappe) hinweise.push(KAPPE_KLEBEN);
  // nebeneinander, zusammen mittig um den Ursprung
  const luecke = Math.max(6, 0.08 * D);
  const xs = kappe ? -(luecke + 2 * kappe.rk) / 2 : 0, xk = rMax + luecke / 2;
  const huelle = { min: [xs - rMax, -rMax, 0], max: [kappe ? xk + kappe.rk : xs + rMax, rMax, Math.max(zTop, kappe ? kappe.hoehe : 0)] };
  if (kappe) huelle.min[1] = Math.min(huelle.min[1], -kappe.rk);
  const volumen = vSchmuck + (kappe ? kappe.volumen : 0);
  const info = [
    { name: FORM_NAME[p.form], wert: `Ø ${mm(2 * rMax)} × ${mm(zTop)} mm · Höhe/Ø ${zahl(zHals / D)} · Hals Ø ${mm(hals)} × ${mm(hn)}` },
    { name: "Profil", wert: `überall höchstens 45° · Fuß Ø ${mm(2 * form.fuss[0])}` },
    { name: "Vollkörper", wert: `${masseText(vSchmuck)} – im Vasenmodus nur die Wand` },
  ];
  if (kappe) info.push({ name: "Kappe", wert: `Ø ${mm(2 * kappe.rk)} × ${mm(kappe.hoehe)} mm · Spiel ${mm(p.spiel)} · Öhr Ø ${mm(2 * OEHR_RADIUS)} quer · ${masseText(kappe.volumen)}` });
  for (const x of hinweise) info.push({ name: "Hinweis", wert: x });
  return {
    ok: true,
    plan: {
      art: "christbaumschmuck",
      schmuck: {
        schluessel: { form: p.form, durchmesser: D, z, hals },
        name: FORM_NAME[p.form], profil, volumen: vSchmuck, anordnung: verschiebung([xs, 0, 0]),
        huelle: { min: [-rMax, -rMax, 0], max: [rMax, rMax, zTop] }, hoehe: zTop, halsRadius: rh, halsAnsatz: zHals,
      },
      kappe: kappe && {
        schluessel: { hals, spiel: p.spiel, hn },
        profil: kappe.profil, lasche: kappe.lasche, oehr: kappe.oehr, dicke: kappe.dicke, volumen: kappe.volumen,
        anordnung: verschiebung([xk, 0, 0]), bohrung: kappe.rb, tiefe: kappe.hb,
        huelle: { min: [-kappe.rk, -kappe.rk, 0], max: [kappe.rk, kappe.rk, kappe.hoehe] },
      },
      volumen,
      huelle,
      streckung: zHals / D,
    },
    info,
    hinweise,
  };
}

// ── Licht und Pflanzen: Rechnen ────────────────────────────────────────────────────────────────────────────────

// Gauß-Legendre mit 10 Punkten (exakt für Polynome bis Grad 19)
const GL_X = [0.1488743389816312, 0.4333953941292472, 0.6794095682990244, 0.8650633666889845, 0.9739065285171717];
const GL_W = [0.2955242247147529, 0.2692667193099963, 0.219086362515982, 0.1494513491505806, 0.0666713443086881];
/** ∫ f von a bis b, in `teile` gleich langen Stücken. */
export function integral(f, a, b, teile = 1) {
  const h = (b - a) / teile;
  let s = 0;
  for (let t = 0; t < teile; t++) {
    const m = a + h * (t + 0.5);
    for (let i = 0; i < 5; i++) {
      const d = (h / 2) * GL_X[i];
      s += GL_W[i] * (f(m - d) + f(m + d));
    }
  }
  return (s * h) / 2;
}
const klemm = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Fläche eines Vielecks (gegen den Uhrzeigersinn positiv). */
export function vieleckInhalt(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) s += kreuz(p[i], p[(i + 1) % p.length]);
  return s / 2;
}
function vieleckMitte(p) {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length], k = kreuz(q, r);
    a += k;
    x += (q[0] + r[0]) * k;
    y += (q[1] + r[1]) * k;
  }
  return Math.abs(a) < 1e-300 ? p[0] : [x / (3 * a), y / (3 * a)];
}
// Konvexes Vieleck an der Halbebene n·p ≤ c abschneiden (Sutherland-Hodgman). Ecken { p, l }: l markiert die Kante zur
// nächsten Ecke – neue Kanten auf der Schnittgeraden bekommen `marke` (so findet Voronoi die Nachbarn).
function halbebene(poly, n, c, marke) {
  const aus = [], m = poly.length;
  const schnitt = (S, E, dS, dE) => {
    const t = dS / (dS - dE);
    return [S.p[0] + (E.p[0] - S.p[0]) * t, S.p[1] + (E.p[1] - S.p[1]) * t];
  };
  for (let i = 0; i < m; i++) {
    const S = poly[i], E = poly[i + 1 === m ? 0 : i + 1];
    const dS = n[0] * S.p[0] + n[1] * S.p[1] - c, dE = n[0] * E.p[0] + n[1] * E.p[1] - c;
    if (dS <= 0) {
      if (dE <= 0) aus.push(E);
      else aus.push({ p: schnitt(S, E, dS, dE), l: marke });
    } else if (dE <= 0) {
      aus.push({ p: schnitt(S, E, dS, dE), l: S.l });
      aus.push(E);
    }
  }
  // doppelte Ecken (Schnitt genau in einer Ecke) fallen weg
  return aus.filter((e, i) => {
    const q = aus[i + 1 === aus.length ? 0 : i + 1].p, dx = e.p[0] - q[0], dy = e.p[1] - q[1];
    return dx * dx + dy * dy > 1e-24;
  });
}
/** Konvexes Vieleck (gegen den Uhrzeigersinn) um d nach innen versetzt – der Schnitt der um d verschobenen Halbebenen. Leer, wenn nichts bleibt. */
export function einwaerts(p, d) {
  let q = p.map((x) => ({ p: x, l: 0 }));
  for (let i = 0; i < p.length && q.length >= 3; i++) {
    const a = p[i], e = minus(p[(i + 1) % p.length], a), l = betrag(e);
    if (l < 1e-12) continue;
    const n = [e[1] / l, -e[0] / l];
    q = halbebene(q, n, skalar(n, a) - d, 0);
  }
  const r = q.map((x) => x.p);
  return r.length >= 3 && vieleckInhalt(r) > 1e-12 ? r : [];
}
// Ecken mit kurzer Folgekante entfernen (die Ecke fällt weg, das Vieleck bleibt konvex und wird nur kleiner)
function kurzeKanten(p, min) {
  const q = [...p];
  for (let i = 0; i < q.length && q.length > 3; ) {
    if (abstand(q[i], q[(i + 1) % q.length]) < min) q.splice(i, 1);
    else i++;
  }
  return q;
}
// Vieleck auf das Band z0 ≤ y ≤ z1 beschneiden
function bandSchnitt(p, z0, z1) {
  let q = p.map((x) => ({ p: x, l: 0 }));
  q = halbebene(q, [0, -1], -z0, 0);
  if (q.length >= 3) q = halbebene(q, [0, 1], z1, 0);
  return q.length >= 3 ? q.map((x) => x.p) : [];
}
// Deckenkante eines Lochprofils (u, z) gegen den Uhrzeigersinn: läuft nach links, darüber liegt Material. Flacher als 45°
// hinge sie ohne Stütze in der Luft (die Prismen laufen waagrecht radial, ihre Seitenflächen sind so geneigt wie die
// Kante im Profil).
const deckeFlach = (a, b) => b[0] < a[0] - 1e-12 && Math.abs(b[1] - a[1]) < (a[0] - b[0]) * (1 - 1e-9);
/** Steigt jede Deckenkante des Lochprofils mit mindestens 45°? */
export const dachGut = (p) => p.every((a, i) => !deckeFlach(a, p[(i + 1) % p.length]));
/**
 * 45°-Dach: flachere Deckenkanten eines (fast) konvexen Lochprofils ersetzt ein Dach aus den Halbebenen
 * z ≤ z_F − |u − u_F|, der First F liegt auf der alten Decke – dort, wo am meisten Loch bleibt (die Restfläche hängt
 * längs der Decke eingipflig vom First ab: goldener Schnitt). Jeder First auf dem flachen Stück lässt nur steile
 * Deckenkanten übrig; das Loch wird nur kleiner, die Stege nur breiter.
 */
export function dach45(p) {
  let u0 = Infinity, u1 = -Infinity;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    if (deckeFlach(a, b)) {
      u0 = Math.min(u0, b[0]);
      u1 = Math.max(u1, a[0]);
    }
  });
  if (!(u0 <= u1)) return p;
  const oben = (u) => {
    let z = -Infinity;
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length], du = b[0] - a[0];
      if (Math.min(a[0], b[0]) - 1e-12 > u || Math.max(a[0], b[0]) + 1e-12 < u) return;
      z = Math.max(z, Math.abs(du) < 1e-12 ? Math.max(a[1], b[1]) : a[1] + ((u - a[0]) / du) * (b[1] - a[1]));
    });
    return z;
  };
  const schnitt = (u) => {
    const z = oben(u);
    let q = halbebene(p.map((x) => ({ p: x, l: 0 })), [-1, 1], z - u, 0);
    if (q.length >= 3) q = halbebene(q, [1, 1], z + u, 0);
    return q.length >= 3 ? q.map((x) => x.p) : [];
  };
  const rest = (u) => {
    const q = schnitt(u);
    return q.length ? vieleckInhalt(q) : 0;
  };
  const g = (Math.sqrt(5) - 1) / 2;
  let lo = u0, hi = u1, x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = rest(x1), f2 = rest(x2);
  while (hi - lo > 1e-6) {
    if (f1 < f2) {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + g * (hi - lo);
      f2 = rest(x2);
    } else {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - g * (hi - lo);
      f1 = rest(x1);
    }
  }
  return schnitt((lo + hi) / 2);
}
/** Kleinster Knick an einer Ecke des Lochprofils: fast gerade Ecken fallen weg. */
export const LOCH_KNICK_MIN = 2 * GRAD;
// Fast gerade Ecken entfernen: schneidet das 45°-Dach eine fast ebenso steile Kante, lägen zwei Seitenflächen des Prismas
// fast in einer Ebene (0,05° gemessen) – ihr Schnitt mit Kegel oder Zylinder ergab einen ungültigen Körper. Das Vieleck
// wird dabei nur kleiner, eine Decke aus zwei steilen Kanten bleibt steil (die Sehne liegt zwischen ihnen).
function geradeEcken(p, min = LOCH_KNICK_MIN) {
  const q = [...p];
  for (let i = 0; i < q.length && q.length > 3; ) {
    const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length];
    const e = minus(b, a), f = minus(c, b);
    if (Math.abs(Math.atan2(kreuz(e, f), skalar(e, f))) < min) {
      q.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return q;
}
/** Fast senkrechte Kanten des Lochprofils (unter so viel Neigung) stellt lochDach genau senkrecht. */
export const LOCH_SENKRECHT = 0.5 * GRAD;
const fastSenkrecht = (a, b) => {
  const du = Math.abs(b[0] - a[0]);
  return du > 0 && du <= Math.abs(b[1] - a[1]) * Math.tan(LOCH_SENKRECHT);
};
// Fast senkrechte Kanten genau senkrecht stellen, die äußere Ecke rückt nach innen (das Loch wird nur kleiner): eine um
// 0,002° geneigte Prismenfläche schneidet die Zylinderwand in einer Ellipse mit 5 km Halbachse – beide Kerne ließen das
// Loch dann ganz weg (Voronoi auf niedrigem Zylinder: die Zellen füllen das Band, Lloyd lässt ihre Seiten fast senkrecht)
function senkrechtStellen(p) {
  const q = p.map((x) => [...x]);
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length];
    if (!fastSenkrecht(a, b)) continue;
    const u = b[1] > a[1] ? Math.min(a[0], b[0]) : Math.max(a[0], b[0]); // rechts aufwärts: innen = kleineres u
    a[0] = u;
    b[0] = u;
  }
  return q;
}
// Fertig: steile Decke, keine kurze Kante, keine fast senkrechte, keine fast gerade Ecke
function lochFertig(d) {
  return (
    vieleckInhalt(d) > 0 &&
    dachGut(d) &&
    d.every((b, i) => {
      const a = d[(i + d.length - 1) % d.length], c = d[(i + 1) % d.length], e = minus(b, a), f = minus(c, b);
      return abstand(b, c) >= LOCH_KANTE_MIN && !fastSenkrecht(b, c) && Math.abs(Math.atan2(kreuz(e, f), skalar(e, f))) >= LOCH_KNICK_MIN;
    })
  );
}
/**
 * Lochprofil fertig machen: 45°-Dach, fast senkrechte Kanten genau senkrecht, keine Kante unter LOCH_KANTE_MIN, keine
 * fast gerade Ecke – bis nichts mehr zu tun ist (das Wegnehmen einer Ecke kann eine Decke wieder flacher oder eine Kante
 * fast senkrecht machen). [] wenn nichts Brauchbares bleibt.
 */
export function lochDach(p) {
  let q = p;
  for (let runde = 0; runde < 8; runde++) {
    if (q.length < 3) return [];
    const d = geradeEcken(kurzeKanten(senkrechtStellen(dach45(q)), LOCH_KANTE_MIN));
    if (d.length < 3) return [];
    if (lochFertig(d)) return d;
    q = d;
  }
  return [];
}
const spanne = (p, i) => Math.max(...p.map((q) => q[i])) - Math.min(...p.map((q) => q[i]));
// Kleinste Breite eines konvexen Vielecks (über alle Kantenrichtungen)
function vieleckBreite(p) {
  let b = Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], e = minus(p[(i + 1) % p.length], a), l = betrag(e);
    if (l < 1e-12) continue;
    const n = [-e[1] / l, e[0] / l];
    b = Math.min(b, Math.max(...p.map((q) => skalar(n, minus(q, a)))));
  }
  return b;
}

// Raum
const minus3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const skalar3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Kleinster Abstand zweier Strecken im Raum. */
export function strecken3(p1, q1, p2, q2) {
  const d1 = minus3(q1, p1), d2 = minus3(q2, p2), r = minus3(p1, p2);
  const a = skalar3(d1, d1), e = skalar3(d2, d2), f = skalar3(d2, r);
  let s = 0, t = 0;
  if (a > 1e-24 || e > 1e-24) {
    if (a <= 1e-24) t = klemm(f / e, 0, 1);
    else {
      const c = skalar3(d1, r);
      if (e <= 1e-24) s = klemm(-c / a, 0, 1);
      else {
        const b = skalar3(d1, d2), nenner = a * e - b * b;
        s = nenner > 1e-20 * a * e ? klemm((b * f - c * e) / nenner, 0, 1) : 0;
        t = (b * s + f) / e;
        if (t < 0) {
          t = 0;
          s = klemm(-c / a, 0, 1);
        } else if (t > 1) {
          t = 1;
          s = klemm((b - c) / a, 0, 1);
        }
      }
    }
  }
  const x = [p1[0] + d1[0] * s - p2[0] - d2[0] * t, p1[1] + d1[1] * s - p2[1] - d2[1] * t, p1[2] + d1[2] * s - p2[2] - d2[2] * t];
  return Math.hypot(x[0], x[1], x[2]);
}
// Strecken eines geschlossenen Linienzugs mit ihren Hüllkisten (einmal je Zug, für viele Abstände)
const zugKisten = (Z) =>
  Z.map((p, i) => {
    const q = Z[(i + 1) % Z.length];
    return [p, q, [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.min(p[2], q[2])], [Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.max(p[2], q[2])]];
  });
/** Kleinster Abstand zweier geschlossener Linienzüge im Raum. */
export const zuegeAbstand = (A, B) => kistenAbstand(zugKisten(A), zugKisten(B));
// Strecken, deren Hüllen weiter weg sind als das bisher Beste, entfallen
function kistenAbstand(a, b) {
  let best = Infinity;
  for (const [p1, q1, lo1, hi1] of a)
    for (const [p2, q2, lo2, hi2] of b) {
      let d2 = 0;
      for (let k = 0; k < 3; k++) {
        const g = Math.max(lo1[k] - hi2[k], lo2[k] - hi1[k], 0);
        d2 += g * g;
      }
      if (d2 < best * best) best = Math.min(best, strecken3(p1, q1, p2, q2));
    }
  return best;
}

// ── Drehwand (Lampenschirm, Windlicht rund) ──

/** Glocke: Bogen mit Radius mindestens H/4, dann 45° gerade – größtes Δr/H. */
export const GLOCKE_MAX = 1 - (WURZEL2 - 1) / 4;
/** Kürzeste 45°-Strecke der Glocke: darunter entfällt sie (keine Splitterflächen, die Prüfung verlangt 0,05 mm je Stück). */
export const GLOCKE_STRECKE_MIN = 0.1;
/**
 * Wand eines Drehkörpers in Drucklage (schmales Ende unten auf Z = 0, die Wand steigt nach außen): Außen- und
 * Innenkante als Stücke (r, z) von unten nach oben; die Innenkante liegt im Abstand w senkrecht zur Außenkante
 * (Strecke parallel, Bogen konzentrisch). zylinder/kegel: eine Strecke; glocke: Kreisbogen, unten senkrecht, Mitte
 * außen auf Höhe 0 – flacher als Δr ≤ (√2 − 1)·H trifft er oben ein, sonst geht er bei 45° in eine Strecke über (außen
 * (√2 + 1)·(Δr − (√2 − 1)·H) lang, innen w kürzer). Wäre eine der beiden Strecken kürzer als GLOCKE_STRECKE_MIN, rückt rw
 * um höchstens 0,042 mm nach innen (wand.rw), bis sie ganz entfällt: der Bogen endet dann genau bei 45° in H.
 */
export function drehWand(form, rn, rw, H, w) {
  let dr = rw - rn;
  if (form !== "glocke" || dr < 1e-9) {
    const c = Math.hypot(1, dr / H);
    return { form, rn, rw, H, w, aussen: [linie([rn, 0], [rw, H])], innen: [linie([rn - w * c, 0], [rw - w * c, H])] };
  }
  const dr45 = (WURZEL2 - 1) * H, lang = (x) => (WURZEL2 + 1) * (x - dr45); // Länge der äußeren 45°-Strecke
  if (dr > dr45 && lang(dr) < GLOCKE_STRECKE_MIN) dr = dr45;
  else if (lang(dr) > w && lang(dr) - w < GLOCKE_STRECKE_MIN) dr = dr45 + w / (WURZEL2 + 1);
  rw = rn + dr;
  if (dr <= dr45) {
    const rho = (H * H + dr * dr) / (2 * dr), m = [rn + rho, 0], ri = rho + w;
    return { form, rn, rw, H, w, rho, aussen: [bogen([rn, 0], [rw, H], m, rho, false)], innen: [bogen([rn - w, 0], [m[0] - Math.sqrt(ri * ri - H * H), H], m, ri, false)] };
  }
  const rho = (H - dr) / (WURZEL2 - 1), m = [rn + rho, 0], ri = rho + w, q = [m[0] - rho * S45, rho * S45], zi = ri * S45;
  const innen =
    lang(dr) - w > 1e-9
      ? [bogen([rn - w, 0], [m[0] - ri * S45, zi], m, ri, false), linie([m[0] - ri * S45, zi], [rw - w * WURZEL2, H])]
      : [bogen([rn - w, 0], [m[0] - Math.sqrt(Math.max(0, ri * ri - H * H)), H], m, ri, false)];
  return { form, rn, rw, H, w, rho, aussen: [bogen([rn, 0], q, m, rho, false), linie(q, [rw, H])], innen };
}
/** Radius einer Kante (Stücke von unten nach oben, z steigt) in der Höhe z. */
export function radiusAuf(stuecke, z) {
  for (const s of stuecke) {
    if (z > s.b[1] + 1e-12 && s !== stuecke.at(-1)) continue;
    if (s.art === "linie") {
      const h = s.b[1] - s.a[1];
      return Math.abs(h) < 1e-15 ? s.a[0] : s.a[0] + ((z - s.a[1]) / h) * (s.b[0] - s.a[0]);
    }
    const d = Math.sqrt(Math.max(0, s.radius ** 2 - (z - s.mitte[1]) ** 2));
    return s.a[0] < s.mitte[0] ? s.mitte[0] - d : s.mitte[0] + d;
  }
  throw new Error("Höhe außerhalb der Wand");
}
/** Geschlossenes Profil der Wand (r, z) zum Drehen – auf Wunsch mit Boden { ri, dicke } (Scheibe bis r = ri). */
export function wandProfil(wand, boden) {
  const bau = konturBau(), zEnde = boden ? boden.dicke : 0;
  bau.punkt(boden ? [boden.ri, 0] : wand.innen[0].a);
  bau.punkt(wand.aussen[0].a);
  for (const s of wand.aussen) {
    if (s.art === "linie") bau.punkt(s.b);
    else bau.bogen(s.b, s.mitte, s.radius, s.ccw);
  }
  bau.punkt(wand.innen.at(-1).b);
  for (const s of [...wand.innen].reverse()) {
    if (s.b[1] <= zEnde + 1e-12) break;
    const ganz = s.a[1] >= zEnde - 1e-12, ende = ganz ? s.a : [radiusAuf([s], zEnde), zEnde];
    if (s.art === "linie") bau.punkt(ende);
    else bau.bogen(ende, s.mitte, s.radius, !s.ccw);
    if (!ganz) break;
  }
  if (boden) bau.punkt([boden.ri, boden.dicke]);
  return bau.schliessen();
}
// Konforme Höhe σ(z) = ∫ dz / R_i(z) (Stützstellen + Gauß-Legendre) und ihre Umkehrung z(σ) (Newton)
function konformTafel(wand, n = 128) {
  const R = (z) => radiusAuf(wand.innen, z), f = (z) => 1 / R(z), H = wand.H;
  const zs = [0], ss = [0];
  for (let i = 1; i <= n; i++) {
    zs.push((H * i) / n);
    ss.push(ss[i - 1] + integral(f, zs[i - 1], zs[i]));
  }
  const sigma = (z) => {
    const i = klemm(Math.floor((z / H) * n), 0, n - 1);
    return ss[i] + integral(f, zs[i], z);
  };
  const zVon = (s) => {
    let lo = 0, hi = n;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (ss[m] <= s) lo = m;
      else hi = m;
    }
    let z = klemm(zs[lo] + ((s - ss[lo]) / (ss[hi] - ss[lo])) * (zs[hi] - zs[lo]), 0, H);
    for (let k = 0; k < 8; k++) {
      const d = sigma(z) - s;
      z = klemm(z - d * R(z), 0, H);
      if (Math.abs(d) < 1e-14) break;
    }
    return z;
  };
  return { R, sigma, zVon, H };
}

// ── Durchbruch-Muster ──

export const MUSTER = Object.freeze(["ohne", "waben", "rauten", "schlitze", "voronoi"]);
const MUSTER_NAME = Object.freeze({ ohne: "ohne", waben: "Waben", rauten: "Rauten", schlitze: "Schlitze", voronoi: "Voronoi" });
/**
 * Höchstens so viele Durchbrüche (darüber vergrößert der Plan die Zelle): alle in EINEM Schnitt. Nahe der Grenze braucht
 * der Bau je nach Wand 2–70 s (gemessen mit deko-test --gross, WASM / nativ: eckiges Windlicht 324 Rauten 2 s, Kegel 370
 * Waben 16 / 26–28 s, Glocke 396 Voronoi 60 / 67–69 s) – mit 800 waren es bis 2 min und 1,7 GB.
 */
export const LOECHER_MAX = 400;
/**
 * Voronoi auf einer Zylinderwand höchstens so viele: das Anzeige-Netz (BRepMesh) einer Zylinderfläche mit vielen
 * schräg geschnittenen Löchern wächst etwa mit der dritten Potenz – 136 Löcher 3 s, 306 Löcher 32 s, 792 Löcher 8 min
 * (WASM, Ø 200 × 250; 306 Löcher: vorschau 3 s, anzeige 32 s, export 67 s bei fast gleich vielen Dreiecken). Kegel,
 * Glocke und die übrigen Muster sind nicht betroffen (792 Löcher unter 3 s), ein Fast-Zylinder-Kegel auch nicht (0,7 s),
 * senkrecht gestellte Kanten helfen nicht. Mit 150 Löchern 1–2,5 s (deko-test misst es in beiden Kernen).
 */
export const VORONOI_ZYLINDER_MAX = 150;
/** Ab so vielen Durchbrüchen kündigt der Plan einen langen Bau an. */
export const LOECHER_LANG = 200;
/** Kleinste Lochbreite in mm (darunter vergrößert der Plan die Zelle bzw. lässt Voronoi-Zellen weg). */
export const LOCH_MIN = 2;
/** Die Vorschau rechnet den vollen Körper nur bis zu so vielen Durchbrüchen (sonst Umriss = glattes Teil bis V). */
export const VORSCHAU_LOECHER = 48;
const STEG_ZUGABE = 0.02; // mm über Steg/2 hinaus: die Prüfung misst Sehnen statt Bögen
const LLOYD = 5;
/** Kürzeste Kante eines Lochprofils (keine Splitterflächen im Kern). */
export const LOCH_KANTE_MIN = 0.3;

/**
 * Kachel des Gitters (Mitte 0, gegen den Uhrzeigersinn): Sechseck mit halber Breite a, Höhe L und Dachhöhe rr – jedes
 * oben mit 45°-Dach (rr = a), ohne Stütze druckbar: Waben (gleichseitig, alle sechs Kanten a·√2 – die senkrechten
 * Seiten so lang wie die Dachkanten), Rauten (ohne senkrechte Seiten) und Schlitze (dreimal so hoch wie breit). Jedes
 * mittelsymmetrische Sechseck pflastert die Ebene: Nachbarn je Reihe im Abstand 2a, die nächste Reihe um a versetzt
 * und dy = L − rr höher.
 */
export function kachel(art, a) {
  const f = art === "waben" ? { L: (2 + WURZEL2) * a, rr: a } : art === "rauten" ? { L: 2 * a, rr: a } : { L: 6 * a, rr: a };
  const h = f.L / 2 - f.rr;
  const p = h > 1e-12 ? [[0, f.L / 2], [-a, h], [-a, -h], [0, -f.L / 2], [a, -h], [a, h]] : [[0, f.L / 2], [-a, 0], [0, -f.L / 2], [a, 0]];
  return { punkte: p, L: f.L, rr: f.rr, dy: f.L - f.rr };
}
/** Abdruck eines radialen Prismas (Profil (u, z) in der Tangentialebene bei Winkel phi) auf der Fläche r = R(z): Linienzug im Raum. */
export function abdruck(profil, phi, R, teile = 6) {
  const aus = [];
  for (let i = 0; i < profil.length; i++) {
    const [u0, z0] = profil[i], [u1, z1] = profil[(i + 1) % profil.length];
    for (let j = 0; j < teile; j++) {
      const t = j / teile, u = u0 + t * (u1 - u0), z = z0 + t * (z1 - z0), r = R(z), w = phi + Math.asin(klemm(u / r, -1, 1));
      aus.push([r * Math.cos(w), r * Math.sin(w), z]);
    }
  }
  return aus;
}

// Gitter auf runder Wand: N Zellen je Reihe (Zellmaß `zelle` in mittlerer Höhe), Reihen gleichmäßig in σ und mittig im
// Band; je Reihe EIN Profil (alle Zellen der Reihe sind Drehkopien), Versatz in mm über das kleinste R_i der Zelle.
// Die Löcher wachsen mit dem Radius: Reihen am schmalen Ende mit Löchern unter LOCH_MIN fallen weg (weggelassen).
function gitterRund(k, za, zb, art, zelle, versatz) {
  const R = k.R, N = Math.max(3, Math.round((TAU * R((za + zb) / 2)) / zelle)), a = Math.PI / N, kc = kachel(art, a);
  const sa = k.sigma(za), sb = k.sigma(zb);
  const loch = (sk) => {
    const h = einwaerts(kc.punkte, versatz / R(k.zVon(sk - kc.L / 2)));
    const p = h.map(([du, dv]) => {
      const z = k.zVon(sk + dv);
      return [R(z) * Math.sin(du), z];
    });
    return p.length >= 3 && vieleckBreite(p) >= LOCH_MIN ? p : null;
  };
  for (let K = Math.floor((sb - sa) / kc.dy) + 1; K >= 1; K--) {
    const s0 = (sa + sb) / 2 - ((K - 1) / 2) * kc.dy, reihen = [];
    let passt = true, weggelassen = 0;
    for (let i = 0; i < K && passt; i++) {
      const p = loch(s0 + i * kc.dy);
      if (!p) {
        if (reihen.length) return { art, N, a, reihen: [], klein: true }; // nie: Löcher wachsen nach oben
        weggelassen++;
      } else if (p.some((q) => q[1] < za - 1e-9 || q[1] > zb + 1e-9)) passt = false;
      else reihen.push({ profil: p, phase: (i % 2) * a });
    }
    if (passt) return { art, N, a, reihen, klein: reihen.length === 0, weggelassen };
  }
  return { art, N, a, reihen: [], klein: false, weggelassen: 0 };
}
// Kleinster Steg im Gitter: je Reihe zum Nachbarn daneben, zu den beiden nächsten der Reihe darüber und zur übernächsten
function gitterSteg(g, R) {
  let d = Infinity;
  const fp = (i, phi) => abdruck(g.reihen[i].profil, phi, R);
  for (let i = 0; i < g.reihen.length; i++) {
    const ph = g.reihen[i].phase, A = fp(i, ph);
    d = Math.min(d, zuegeAbstand(A, fp(i, ph + 2 * g.a)));
    if (i + 1 < g.reihen.length) for (const s of [-g.a, g.a]) d = Math.min(d, zuegeAbstand(A, fp(i + 1, ph + s)));
    if (i + 2 < g.reihen.length) d = Math.min(d, zuegeAbstand(A, fp(i + 2, ph)));
  }
  return d;
}

/**
 * Voronoi-Zellen zu Punkten im Rechteck g = { x0, x1, y0, y1, periodisch } (periodisch: in x mit Periode x1 − x0, die
 * Zelle liegt um ihren Punkt, auch über den Rand): je Punkt das Vieleck (gegen den Uhrzeigersinn) und die Nachbarn.
 * Halbebenen-Schnitt mit Nachbarn aus einem Fächerraster, Ring für Ring, bis kein fernerer Punkt die Zelle mehr trifft.
 */
export function voronoiZellen(punkte, g) {
  const n = punkte.length, P = g.x1 - g.x0, B = g.y1 - g.y0, h = Math.sqrt((P * B) / Math.max(1, n));
  const nx = Math.max(1, Math.floor(P / h)), ny = Math.max(1, Math.floor(B / h)), bw = P / nx, bh = B / ny;
  const faecher = Array.from({ length: nx * ny }, () => []);
  const fach = (p) => [klemm(Math.floor((p[0] - g.x0) / bw), 0, nx - 1), klemm(Math.floor((p[1] - g.y0) / bh), 0, ny - 1)];
  punkte.forEach((p, i) => {
    const [a, b] = fach(p);
    faecher[b * nx + a].push(i);
  });
  return punkte.map((p, i) => {
    const rechteck = g.periodisch ? [[p[0] - P / 2, g.y0], [p[0] + P / 2, g.y0], [p[0] + P / 2, g.y1], [p[0] - P / 2, g.y1]] : [[g.x0, g.y0], [g.x1, g.y0], [g.x1, g.y1], [g.x0, g.y1]];
    let zelle = rechteck.map((q) => ({ p: q, l: -1 }));
    const [fa, fb] = fach(p), gesehen = new Set([i]);
    const schneiden = (j, q) => {
      if (Math.abs(q[0] - p[0]) < 1e-15 && Math.abs(q[1] - p[1]) < 1e-15) return;
      zelle = halbebene(zelle, minus(q, p), (skalar(q, q) - skalar(p, p)) / 2, j);
    };
    for (let r = 0; r <= Math.max(nx, ny); r++) {
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || fb + dy < 0 || fb + dy >= ny) continue;
          let a = fa + dx;
          if (g.periodisch) a = ((a % nx) + nx) % nx;
          else if (a < 0 || a >= nx) continue;
          for (const j of faecher[(fb + dy) * nx + a]) {
            if (gesehen.has(j)) continue;
            gesehen.add(j);
            const q = punkte[j];
            if (!g.periodisch) schneiden(j, q);
            else {
              const x = q[0] - P * Math.round((q[0] - p[0]) / P);
              for (const s of [-P, 0, P]) schneiden(j, [x + s, q[1]]);
            }
          }
        }
      if (zelle.length < 3) break;
      let weit = 0;
      for (const e of zelle) weit = Math.max(weit, (e.p[0] - p[0]) ** 2 + (e.p[1] - p[1]) ** 2);
      if ((r * Math.min(bw, bh)) ** 2 >= 4 * weit) break;
    }
    return { zelle: zelle.map((e) => e.p), nachbarn: [...new Set(zelle.map((e) => e.l).filter((l) => l >= 0))] };
  });
}
/** Punkte zufällig (seed-fest) im Rechteck, dann `schritte` Lloyd-Schritte (jeder Punkt in den Schwerpunkt seiner Zelle). */
export function voronoiPunkte(n, g, seed, schritte = LLOYD) {
  const z = zufall(seed), P = g.x1 - g.x0;
  let pk = Array.from({ length: n }, () => [g.x0 + P * z(), g.y0 + (g.y1 - g.y0) * z()]);
  for (let s = 0; s < schritte; s++)
    pk = voronoiZellen(pk, g).map((c, i) => {
      if (c.zelle.length < 3) return pk[i];
      const m = vieleckMitte(c.zelle);
      return g.periodisch ? [g.x0 + ((((m[0] - g.x0) % P) + P) % P), m[1]] : m;
    });
  return pk;
}
// Voronoi auf runder Wand: Punkte gleichmäßig in (φ, σ) – die Zellen wachsen mit dem Radius wie beim Gitter –, die
// Zellen um Steg/2 (in mm) nach innen versetzt, auf das Band beschnitten, oben mit 45°-Dach (auch am Bandrand, statt
// waagrecht gekappt); zu kleine Zellen fallen weg
function voronoiRund(k, za, zb, zelle, steg, seed, versatz, max) {
  const R = k.R, sLo = k.sigma(za) - steg / 2 / R(za), sHi = k.sigma(zb) + steg / 2 / R(zb);
  const n = Math.max(1, Math.round((TAU * (sHi - sLo)) / ((WURZEL3 / 2) * (zelle / R((za + zb) / 2)) ** 2)));
  if (n > max || n < 4) return { art: "voronoi", punkte: n, loecher: [] };
  const g = { x0: 0, x1: TAU, y0: sLo, y1: sHi, periodisch: true };
  const pk = voronoiPunkte(n, g, seed);
  const loecher = [];
  voronoiZellen(pk, g).forEach((c, i) => {
    if (c.zelle.length < 3) return;
    const phi = pk[i][0], rel = c.zelle.map(([x, y]) => [x - phi, y]);
    if (rel.some((q) => Math.abs(q[0]) > 1)) return;
    const h = einwaerts(rel, versatz / R(k.zVon(Math.min(...rel.map((q) => q[1])))));
    if (!h.length) return;
    const p = lochDach(
      kurzeKanten(
        bandSchnitt(
          h.map(([du, s]) => {
            const z = k.zVon(s);
            return [R(z) * Math.sin(du), z];
          }),
          za,
          zb,
        ),
        LOCH_KANTE_MIN,
      ),
    );
    if (p.length < 3 || vieleckBreite(p) < LOCH_MIN) return;
    loecher.push({ profil: p, phi, i, nachbarn: c.nachbarn });
  });
  return { art: "voronoi", punkte: n, loecher };
}
function voronoiSteg(v, R) {
  const fp = v.loecher.map((l) => zugKisten(abdruck(l.profil, l.phi, R, 3))), wo = new Map(v.loecher.map((l, j) => [l.i, j]));
  let d = Infinity;
  v.loecher.forEach((l, j) => {
    for (const q of l.nachbarn) {
      const m = wo.get(q);
      if (m !== undefined && m > j) d = Math.min(d, kistenAbstand(fp[j], fp[m]));
    }
  });
  return d;
}
// Volumen, das ein radiales Prisma (Profil (u, z)) aus der Wand R_i(z) ≤ r ≤ R_a(z) nimmt: ∫∫ (√(R_a² − u²) − √(R_i² −
// u²)) du dz, nach Green als Randintegral ∮ G dz mit G = S(u, R_a) − S(u, R_i), S(u, R) = (u·√(R² − u²) + R²·asin(u/R))/2
export function lochVolumen(profil, Ra, Ri) {
  const S = (u, r) => (u * Math.sqrt(Math.max(0, r * r - u * u)) + r * r * Math.asin(klemm(u / r, -1, 1))) / 2;
  let v = 0;
  for (let i = 0; i < profil.length; i++) {
    const [u0, z0] = profil[i], [u1, z1] = profil[(i + 1) % profil.length];
    if (Math.abs(z1 - z0) < 1e-15) continue;
    v += integral((t) => {
      const u = u0 + t * (u1 - u0), z = z0 + t * (z1 - z0);
      return S(u, Ra(z)) - S(u, Ri(z));
    }, 0, 1) * (z1 - z0);
  }
  return v;
}

/**
 * Durchbrüche einer runden Wand im Band za ≤ z ≤ zb. Ergebnis: Gruppen { profil (u, z) im Rahmen bei Winkel 0, kopien
 * [φ, 0], rho0, laenge } – EIN Prisma je Gruppe, die übrigen als Drehkopien –, Anzahl, wirksame Zelle, kleinster Steg
 * (gemessen), Grund einer Vergrößerung („anzahl“: über `max`, „klein“: Löcher unter LOCH_MIN). Wächst die Zelle nicht
 * mehr (drei Zellen je Reihe) oder findet sich kein Raster, entfällt das Muster (anzahl 0) – der Plan wirft nie.
 */
export function musterRund(wand, za, zb, art, zelle, steg, seed, max = LOECHER_MAX) {
  const k = konformTafel(wand), Ra = (z) => radiusAuf(wand.aussen, z);
  let z = zelle, versatz = steg / 2 + STEG_ZUGABE, grund = null;
  const leer = () => ({ art, gruppen: [], anzahl: 0, zelle: z, grund: null, steg: null, volumen: 0, n: 0, ab: null, max });
  for (let versuch = 0; versuch < 60; versuch++) {
    let gruppen, anzahl, gemessen, jeReihe = 0, ab = null;
    if (art === "voronoi") {
      const v = voronoiRund(k, za, zb, z, steg, seed, versatz, max);
      if (v.punkte > max) {
        z *= Math.sqrt(v.punkte / max) * 1.005;
        grund = "anzahl";
        continue;
      }
      gruppen = v.loecher.map((l) => ({ profil: l.profil, kopien: [[l.phi, 0]] }));
      anzahl = gruppen.length;
      gemessen = anzahl > 1 ? voronoiSteg(v, k.R) : Infinity;
    } else {
      const g = gitterRund(k, za, zb, art, z, versatz);
      if (g.klein) {
        if (g.N === 3) return leer(); // drei Zellen je Reihe: größer wird kein Loch
        z *= 1.06;
        grund ??= "klein";
        continue;
      }
      ab = g.weggelassen ? Math.min(...g.reihen[0].profil.map((q) => q[1])) : null;
      if (g.N * g.reihen.length > max) {
        z *= Math.sqrt((g.N * g.reihen.length) / max) * 1.005;
        grund = "anzahl";
        continue;
      }
      gruppen = g.reihen.map((r) => ({ profil: r.profil, kopien: Array.from({ length: g.N }, (_, j) => [r.phase + j * 2 * g.a, 0]) }));
      anzahl = g.N * g.reihen.length;
      gemessen = anzahl > 0 ? gitterSteg(g, k.R) : Infinity;
      jeReihe = g.N;
    }
    if (gemessen < steg - 1e-9) {
      versatz += Math.max(0.01, 0.6 * (steg - gemessen));
      continue;
    }
    let volumen = 0;
    const aus = gruppen.map((gr) => {
      const p = gr.profil;
      // Prisma von innerhalb der Innenfläche (1 mm Luft) bis 1 mm über die Außenfläche
      const rho0 = Math.min(...p.map(([u, zz]) => Math.sqrt(k.R(zz) ** 2 - u * u))) - 1;
      const laenge = Math.max(...p.map(([, zz]) => Ra(zz))) + 1 - rho0;
      volumen += lochVolumen(p, Ra, k.R) * gr.kopien.length;
      return { profil: p, kopien: gr.kopien, rho0, laenge };
    });
    return { art, gruppen: aus, anzahl, zelle: z, grund, steg: Number.isFinite(gemessen) ? gemessen : null, volumen, n: jeReihe, ab, max };
  }
  return leer();
}

/**
 * Durchbrüche einer ebenen Seite (u quer von −U bis U, z hoch): Gitter mit m = ⌊2U / Zelle⌉ Spalten (Waben und Rauten
 * in versetzten Reihen, am Rand nur ganze Zellen) oder Voronoi im Rechteck; Löcher um Steg/2 nach innen versetzt, also
 * mindestens Steg/2 vom Rand der Fläche. Gruppen { profil (u, z), versatz [du…] } – das Profil liegt bei du = 0.
 */
export function musterFlach(U, za, zb, art, zelle, steg, seed, seiten = 1) {
  let z = zelle, grund = null;
  const leer = () => ({ art, gruppen: [], anzahl: 0, zelle: z, grund: null, steg: null, max: LOECHER_MAX });
  for (let versuch = 0; versuch < 60; versuch++) {
    let gruppen = [];
    if (art === "voronoi") {
      const g = { x0: -U, x1: U, y0: za - steg / 2, y1: zb + steg / 2, periodisch: false };
      const n = Math.max(1, Math.round(((g.x1 - g.x0) * (g.y1 - g.y0)) / ((WURZEL3 / 2) * z * z)));
      if (n * seiten > LOECHER_MAX) {
        z *= Math.sqrt((n * seiten) / LOECHER_MAX) * 1.005;
        grund = "anzahl";
        continue;
      }
      const pk = voronoiPunkte(n, g, seed);
      voronoiZellen(pk, g).forEach((c, i) => {
        if (c.zelle.length < 3) return;
        const h = lochDach(kurzeKanten(bandSchnitt(einwaerts(c.zelle, steg / 2), za, zb), LOCH_KANTE_MIN));
        if (h.length >= 3 && vieleckBreite(h) >= LOCH_MIN) gruppen.push({ profil: h, versatz: [0], i, nachbarn: c.nachbarn });
      });
    } else {
      const m = Math.max(1, Math.round((2 * U) / z)), a = U / m, kc = kachel(art, a), loch = einwaerts(kc.punkte, steg / 2);
      if (!loch.length || vieleckBreite(loch) < LOCH_MIN) {
        if (m === 1) return leer(); // eine Spalte: größer wird das Loch nicht
        z *= 1.06;
        grund ??= "klein";
        continue;
      }
      const hh = Math.max(...loch.map((q) => Math.abs(q[1]))), K = Math.floor((zb - za - 2 * hh) / kc.dy + 1e-9) + 1;
      for (let i = 0; i < K; i++) {
        const zi = (za + zb) / 2 + (i - (K - 1) / 2) * kc.dy;
        const versatz = i % 2 === 0 ? Array.from({ length: m }, (_, j) => -U + a + 2 * a * j) : Array.from({ length: m - 1 }, (_, j) => -U + 2 * a * (j + 1));
        if (versatz.length) gruppen.push({ profil: loch.map(([u, v]) => [u, zi + v]), versatz });
      }
      const anzahl = gruppen.reduce((s, g) => s + g.versatz.length, 0) * seiten;
      if (anzahl > LOECHER_MAX) {
        z *= Math.sqrt(anzahl / LOECHER_MAX) * 1.005;
        grund = "anzahl";
        continue;
      }
    }
    // Steg eben gemessen (exakt) zwischen Nachbarn: Voronoi-Nachbarzellen bzw. im Gitter der Nachbar in der Reihe und die
    // zwei nächsten Löcher der Reihe darüber
    const loch = (g, du) => g.profil.map(([u, v]) => [u + du, v]);
    let gemessen = Infinity;
    if (art === "voronoi") {
      const wo = new Map(gruppen.map((g, j) => [g.i, j]));
      gruppen.forEach((g, j) => {
        for (const q of g.nachbarn) if ((wo.get(q) ?? -1) > j) gemessen = Math.min(gemessen, vieleckAbstand(g.profil, gruppen[wo.get(q)].profil));
      });
    } else
      gruppen.forEach((g, i) => {
        if (g.versatz.length > 1) gemessen = Math.min(gemessen, vieleckAbstand(loch(g, g.versatz[0]), loch(g, g.versatz[1])));
        const h = gruppen[i + 1];
        if (h) for (const du of [...h.versatz].sort((x, y) => Math.abs(x - g.versatz[0]) - Math.abs(y - g.versatz[0])).slice(0, 2)) gemessen = Math.min(gemessen, vieleckAbstand(loch(g, g.versatz[0]), loch(h, du)));
      });
    const anzahl = gruppen.reduce((s, g) => s + g.versatz.length, 0) * seiten;
    return { art, gruppen: gruppen.map((g) => ({ profil: g.profil, versatz: g.versatz })), anzahl, zelle: z, grund, steg: Number.isFinite(gemessen) ? gemessen : null, max: LOECHER_MAX };
  }
  return leer();
}
// Muster-Hinweise: vergrößerte Zelle, entfallenes Muster, langer Bau
function musterHinweise(m, steg) {
  const h = [];
  if (m.grund === "anzahl") h.push(m.max < LOECHER_MAX ? `Zelle auf ${mm(m.zelle)} mm vergrößert (Voronoi auf der Zylinderwand höchstens ${m.max} Durchbrüche – mehr rechnet die Anzeige minutenlang)` : `Zelle auf ${mm(m.zelle)} mm vergrößert (höchstens ${LOECHER_MAX} Durchbrüche)`);
  else if (m.grund === "klein") h.push(`Zelle auf ${mm(m.zelle)} mm vergrößert (Löcher mindestens ${LOCH_MIN} mm bei Steg ${mm(steg)})`);
  if (m.anzahl === 0) h.push("Muster entfällt: zwischen den Rändern ist kein Platz für ein Loch");
  else if (m.ab != null) h.push(`Muster erst ab ${mm(m.ab)} mm Höhe – darunter würden die Löcher kleiner als ${LOCH_MIN} mm`);
  if (m.anzahl >= LOECHER_LANG) h.push(`${m.anzahl} Durchbrüche in einem Schnitt: der volle Bau dauert länger (bis etwa eine Minute)`);
  return h;
}

// ── Lampenschirm ───────────────────────────────────────────────────────────────────────────────────────────────
// Drehwand (zylinder, kegel, glocke) mit echter Wand, in Drucklage: das schmale Ende mit der Aufnahme liegt unten, die
// Wand steigt nach außen – höchstens 45° (Kegel: Δr ≤ H; Glocke: Δr ≤ 0,896·H, sonst klemmt der Plan den weiten Ø). Mit
// gleichen Ø sind Kegel (KEGEL_SENKRECHT) und Glocke (Δr unter 0,5 mm) Zylinder – auch für die Voronoi-Grenze.
// Aufnahme: Boden-Scheibe am schmalen Ende (Ring um die Fassung + drei Speichen – drei Fenster zwischen den Speichen,
// innen ein 1,2-mm-Fußring an der Wand), Innen-Ø als Vorgabe: E27 40,5, E14 29, LED 30 (übliche Schirmringe E27 39,
// E14 28 mm Innen-Ø – kita.de, Ratgeber Lampenschirm-Befestigungsring); „fassung“ setzt den nachgemessenen Ring-Ø (0 =
// Vorgabe der Aufnahme). Rand oben und unten glatt (mindestens Steg; unten über dem Boden noch ein Steg). Voronoi auf der
// Zylinderwand höchstens VORONOI_ZYLINDER_MAX Durchbrüche. Nur für LED: PLA wird ab etwa 60 °C weich (Prusa, PLA).

export const AUFNAHMEN = Object.freeze({ e27: Object.freeze({ name: "E27", innen: 40.5 }), e14: Object.freeze({ name: "E14", innen: 29 }), led: Object.freeze({ name: "LED", innen: 30 }) });
export const SCHIRM_RING = Object.freeze({ breite: 6, speiche: 6, fussring: 1.2, fenster: 3 });
export const SCHIRM_VORGABEN = Object.freeze({ form: "kegel", unten: 180, oben: 120, hoehe: 160, wand: 1.6, muster: "waben", zelle: 18, steg: 2.4, rand: 10, aufnahme: "e27", fassung: 0, seed: 1 });
/** Kleinster Ring-Ø, den „fassung“ (außer 0 = Vorgabe) annimmt. */
export const FASSUNG_MIN = 10;
export const SCHIRM_FELDER = Object.freeze({
  form: { name: "Form", wahl: ["zylinder", "kegel", "glocke"] },
  unten: { name: "Ø unten", min: 40, max: 400, einheit: " mm" },
  oben: { name: "Ø oben", min: 20, max: 400, einheit: " mm" },
  hoehe: { name: "Höhe", min: 30, max: 400, einheit: " mm" },
  wand: { name: "Wand", min: 0.8, max: 5, einheit: " mm" },
  muster: { name: "Muster", wahl: MUSTER },
  zelle: { name: "Zelle", min: 8, max: 60, einheit: " mm" },
  steg: { name: "Steg", min: 1.2, max: 10, einheit: " mm" },
  rand: { name: "Rand", min: 0, max: 60, einheit: " mm" },
  aufnahme: { name: "Aufnahme", wahl: ["keine", "e27", "e14", "led"] },
  fassung: { name: "Ring Ø", min: 0, max: 80, einheit: " mm" },
  seed: { name: "Muster-Nr.", min: 1, max: 9999, ganz: true },
});
/**
 * Kegel als Zylinder: ist die Mantellinie höchstens so viel länger als der Schirm hoch (√(H² + Δr²) − H, mm), plant der
 * Schirm den Zylinder. Der Kern baut eine solche Wand ohnehin als Zylinderfläche – ab höchstens 1e-7 mm, also
 * Δr ≤ √(2e-7·H): 0,0024 mm bei H = 30, 0,0089 mm bei H = 400 (BRepPrimAPI_MakeRevol, in beiden Kernen gemessen) – und
 * zwar mit dem Radius eines Endes: der Körper wich dann bis 0,4 % vom Plan ab, und sein Anzeige-Netz ist so teuer wie
 * das jedes Zylinders (VORONOI_ZYLINDER_MAX; 395 Voronoi-Löcher auf Ø 400 × 400: 21 s WASM, 12 s nativ). Zehnfacher
 * Abstand zur Grenze des Kerns (Δr ≤ 0,0077 … 0,028 mm): darüber entsteht sicher eine Kegelfläche, und die vernetzt auch
 * fast senkrecht schnell (Δr 0,01 und 0,05 mm, 158 bzw. 249 Löcher: 1,3 und 1,7 s statt 2,5 und 11 s).
 */
export const KEGEL_SENKRECHT = 1e-6;
/** Innen-Ø des Rings: der nachgemessene (fassung) oder die Vorgabe der Aufnahme. */
export const ringInnen = (aufnahme, fassung) => (AUFNAHMEN[aufnahme] ? (fassung > 0 ? fassung : AUFNAHMEN[aufnahme].innen) : 0);
/** Dicke von Ring und Speichen zur Wand. */
export const ringDicke = (w) => klemm(2 * w, 3, 6);
/** Fenster zwischen zwei Speichen (Achsen bei 90° und 210°): Ring rRing, außen rFenster, Speichen b breit. */
export function speichenFenster(rRing, rFenster, b) {
  const u1 = [Math.cos(90 * GRAD), Math.sin(90 * GRAD)], u2 = [Math.cos(210 * GRAD), Math.sin(210 * GRAD)];
  const n1 = links(u1), n2 = links(u2), c = b / 2;
  const auf = (n, s, u, r) => plus(mal(n, s), mal(u, Math.sqrt(r * r - c * c)));
  const A = auf(n1, c, u1, rRing), B = auf(n1, c, u1, rFenster), C = auf(n2, -c, u2, rFenster), D = auf(n2, -c, u2, rRing);
  const bau = konturBau();
  bau.punkt(A);
  bau.punkt(B);
  bau.bogen(C, [0, 0], rFenster, true);
  bau.punkt(D);
  bau.bogen(A, [0, 0], rRing, false);
  return bau.schliessen();
}

/** Lampenschirm: Wand, Aufnahme, Muster und Kennzahlen – rein, ohne Kern. */
export function schirmPlanen(eingabe) {
  const r = werteLesen(eingabe, SCHIRM_VORGABEN, SCHIRM_FELDER);
  if (!r.ok) return r;
  const p = r.p, H = p.hoehe, w = p.wand, hinweise = [];
  let form = p.form;
  const dO = form === "zylinder" ? p.unten : p.oben, obenSchmal = dO <= p.unten;
  const feldWeit = form === "zylinder" ? "unten" : obenSchmal ? "unten" : "oben", feldSchmal = form === "zylinder" ? "unten" : obenSchmal ? "oben" : "unten";
  const rn = Math.min(dO, p.unten) / 2;
  let rw = Math.max(dO, p.unten) / 2;
  const name = (f) => SCHIRM_FELDER[f].name;
  if (form === "kegel" && rw - rn > H + 1e-9) {
    rw = rn + H;
    hinweise.push(`${name(feldWeit)} auf ${mm(2 * rw)} mm begrenzt (Wand höchstens 45°)`);
  } else if (form === "kegel" && Math.hypot(H, rw - rn) - H <= KEGEL_SENKRECHT) {
    form = "zylinder";
    rw = rn;
    hinweise.push("Kegel mit gleichen Ø: als Zylinder");
  } else if (form === "glocke") {
    if (rw - rn < 0.5) {
      form = "zylinder";
      rw = rn;
      hinweise.push("Glocke mit gleichen Ø: als Zylinder");
    } else if (rw - rn > GLOCKE_MAX * H + 1e-9) {
      rw = rn + abrunden(GLOCKE_MAX * H, 0.05);
      hinweise.push(`${name(feldWeit)} auf ${mm(2 * rw)} mm begrenzt (Glocke höchstens 45°)`);
    }
  }
  const wand = drehWand(form, rn, rw, H, w), ri0 = radiusAuf(wand.innen, 0);
  rw = wand.rw; // die Glocke rückt rw höchstens 0,042 mm nach innen, statt eine Splitterkante zu bauen
  let boden = null, fenster = null;
  const A = AUFNAHMEN[p.aufnahme], dRing = ringInnen(p.aufnahme, p.fassung);
  if (A && p.fassung > 0 && p.fassung < FASSUNG_MIN) return falsch(`Ring Ø: 0 für die Vorgabe (${A.name} ${mm(A.innen)} mm) oder mindestens ${FASSUNG_MIN} mm`, "fassung");
  if (A) {
    const t = ringDicke(w), rf = dRing / 2;
    if (ri0 - rf < 4 - 1e-9) return falsch(`Aufnahme ${A.name} (Ring innen Ø ${mm(dRing)}) passt nicht ins schmale Ende (innen Ø ${mm(2 * ri0)}) – dort mindestens Ø ${mm(Math.ceil(2 * (rn + rf + 4 - ri0)))} mm, kleinerer Ring oder andere Aufnahme`, feldSchmal);
    boden = { ri: rf, dicke: t };
    const rRing = rf + SCHIRM_RING.breite, rFenster = ri0 - SCHIRM_RING.fussring;
    if (rFenster - rRing >= SCHIRM_RING.fenster) fenster = { kontur: speichenFenster(rRing, rFenster, SCHIRM_RING.speiche), dicke: t, rRing, rFenster };
    else hinweise.push(`Aufnahme als volle Scheibe – für Speichen zu eng`);
  }
  const profil = wandProfil(wand, boden);
  const grund = konturPruefen(profil);
  if (grund) return falsch(`Lampenschirm: so ergibt sich keine Wand (${grund}) – Ø oder Höhe ändern`, feldWeit);
  const za = Math.max(p.rand, p.steg, boden ? boden.dicke + p.steg : 0), zb = H - Math.max(p.rand, p.steg);
  let muster = null;
  if (p.muster !== "ohne") {
    const max = wand.form === "zylinder" && p.muster === "voronoi" ? VORONOI_ZYLINDER_MAX : LOECHER_MAX;
    muster = zb - za > 1 ? musterRund(wand, za, zb, p.muster, p.zelle, p.steg, p.seed, max) : { art: p.muster, gruppen: [], anzahl: 0, zelle: p.zelle, grund: null, steg: null, volumen: 0, max };
    hinweise.push(...musterHinweise(muster, p.steg));
    if (!muster.anzahl) muster = null;
  }
  const vFenster = fenster ? 3 * konturFlaeche(fenster.kontur) * fenster.dicke : 0;
  const volumen = TAU * konturMoment(profil) - vFenster - (muster ? muster.volumen : 0);
  const winkel = Math.atan2(rw - rn, H) / GRAD;
  const info = [
    { name: "Maße", wert: `Ø ${mm(2 * rn)} → ${mm(2 * rw)} × ${mm(H)} mm · Drucklage: ${form === "zylinder" ? "Aufnahme" : `Ø ${mm(2 * rn)} (${obenSchmal ? "oben" : "unten"})`} unten` },
    { name: "Wand", wert: `${mm(w)} mm · ${form === "glocke" ? `Glocke R ${mm(wand.rho)}, ` : ""}${form === "zylinder" ? "senkrecht" : `außen bis ${zahl(form === "glocke" ? Math.min(45, Math.atan2(H, Math.sqrt(Math.max(0, wand.rho ** 2 - H * H))) / GRAD) : winkel, 1)}° geneigt`} · Rand ${mm(za)} / ${mm(H - zb)} mm` },
  ];
  if (muster) {
    const zellen = muster.n ? `${muster.n} je Reihe, ${muster.anzahl / muster.n} Reihen` : `${muster.anzahl} Zellen`;
    info.push({ name: "Muster", wert: `${MUSTER_NAME[muster.art]}: ${muster.anzahl} Durchbrüche (${zellen}), Zelle ${mm(muster.zelle)} · Steg ${mm(p.steg)} mm` });
  }
  if (A) info.push({ name: "Aufnahme", wert: `${A.name}: Ring innen Ø ${mm(dRing)}${p.fassung > 0 ? "" : " (Vorgabe – Fassung nachmessen, Ring Ø setzen)"} · ${fenster ? "3 Speichen" : "volle Scheibe"}, ${mm(boden.dicke)} mm` });
  info.push({ name: "Volumen", wert: masseText(volumen) });
  for (const x of hinweise) info.push({ name: "Hinweis", wert: x });
  const schluessel = JSON.stringify({ form, rn, rw, H, w, ring: dRing });
  return {
    ok: true,
    plan: {
      art: "lampenschirm",
      schluessel: { glatt: schluessel, voll: JSON.stringify({ glatt: schluessel, muster: p.muster, zelle: muster?.zelle ?? 0, steg: p.steg, za, zb, seed: p.muster === "voronoi" ? p.seed : 0 }) },
      wand, profil, fenster, muster, volumen, za, zb,
      volumenGlatt: TAU * konturMoment(profil) - vFenster,
      huelle: { min: [-rw, -rw, 0], max: [rw, rw, H] },
      vorschau: !muster || muster.anzahl <= VORSCHAU_LOECHER ? "voll" : "umriss",
    },
    info,
    hinweise,
  };
}

// ── Windlicht ──────────────────────────────────────────────────────────────────────────────────────────────────
// Gefäß für ein LED-Teelicht: rund (Drehprofil mit Boden und Zentrierring) oder n-eckig (Prisma minus Innenprisma,
// Ring gedreht dazu); Ø ist der Umkreis. Durchbrüche wie beim Lampenschirm (rund: dieselbe Rechnung; eckig: je Seite
// eben, mindestens Steg von der inneren Ecke). Zentrierring für ein Teelicht Ø 38,5 (Teelichter meist ≈ 39 mm,
// de.wikipedia.org/wiki/Teelicht): innen Ø 39,5, Wand 1,6, 4 mm hoch; die Durchbrüche lassen ihn stehen, auch wo breite
// Löcher auf seiner Höhe liegen (schutz in lochWerkzeuge).

export const TEELICHT = Object.freeze({ d: 38.5, luft: 0.5, wand: 1.6, hoehe: 4 });
export const WINDLICHT_VORGABEN = Object.freeze({ durchmesser: 80, hoehe: 100, seiten: 0, wand: 1.6, boden: 2, muster: "waben", zelle: 18, steg: 2.4, rand: 10, seed: 1, teelicht: true });
export const WINDLICHT_FELDER = Object.freeze({
  durchmesser: { name: "Ø", min: 50, max: 200, einheit: " mm" },
  hoehe: { name: "Höhe", min: 40, max: 250, einheit: " mm" },
  seiten: { name: "Seiten", min: 0, max: 12, ganz: true },
  wand: { name: "Wand", min: 0.8, max: 5, einheit: " mm" },
  boden: { name: "Boden", min: 1, max: 6, einheit: " mm" },
  muster: SCHIRM_FELDER.muster,
  zelle: SCHIRM_FELDER.zelle,
  steg: SCHIRM_FELDER.steg,
  rand: SCHIRM_FELDER.rand,
  seed: SCHIRM_FELDER.seed,
  teelicht: { name: "Teelicht", schalter: true },
});
// Regelmäßiges n-Eck mit Inkreis a, Seite 0 vorn (−Y): Ecken gegen den Uhrzeigersinn; Fläche n·tan(π/n)·a²
export const vieleckFlaecheN = (n, a) => n * Math.tan(Math.PI / n) * a * a;
export function vieleckEcken(n, a) {
  const R = a / Math.cos(Math.PI / n);
  return Array.from({ length: n }, (_, i) => polar(R, -Math.PI / 2 + ((2 * i - 1) * Math.PI) / n));
}
/** Normalenwinkel der Seite i (Seite 0 vorn). */
export const seitenWinkel = (n, i) => -Math.PI / 2 + (TAU * i) / n;

/** Kleinster Ø (Umkreis, auf ganze mm aufgerundet), in den das Teelicht mit Luft passt: Inkreis innen ≥ Teelicht/2 + Luft. */
export const teelichtDurchmesser = (n, wand) => Math.ceil((2 * (TEELICHT.d / 2 + TEELICHT.luft + wand)) / (n ? Math.cos(Math.PI / n) : 1) - 1e-9);
export function windlichtPlanen(eingabe) {
  const r = werteLesen(eingabe, WINDLICHT_VORGABEN, WINDLICHT_FELDER);
  if (!r.ok) return r;
  const p = r.p, R = p.durchmesser / 2, H = p.hoehe, w = p.wand, b = p.boden, hinweise = [];
  let n = p.seiten;
  if (n > 0 && n < 3) {
    n = 3;
    hinweise.push("Seiten: unter 3 geht nicht – 3 Seiten");
  }
  const rund = n === 0, ao = rund ? R : R * Math.cos(Math.PI / n), ai = ao - w;
  // Teelicht: passt es überhaupt, und bleibt zum Ring ≥ 1 mm Luft?
  const rri = TEELICHT.d / 2 + TEELICHT.luft, rra = rri + TEELICHT.wand;
  let ring = null;
  if (p.teelicht) {
    if (ai < rri - 1e-9) return falsch(`Teelicht Ø ${mm(TEELICHT.d)} braucht innen Ø ${mm(2 * rri)} (mit Luft), innen ${rund ? "Ø" : "Inkreis Ø"} ist ${mm(2 * ai)} – Ø mindestens ${mm(teelichtDurchmesser(n, w))} mm${rund ? "" : ", mehr Seiten"} oder ohne Teelicht`, "durchmesser");
    if (ai >= rra + 1 - 1e-9) ring = { ri: rri, ra: rra, hoehe: TEELICHT.hoehe };
    else hinweise.push("Zentrierring entfällt: das Teelicht sitzt in der Wand");
  }
  const za = Math.max(p.rand, p.steg, b + p.steg), zb = H - Math.max(p.rand, p.steg);
  let profil = null, wand = null, muster = null;
  if (rund) {
    wand = drehWand("zylinder", R, R, H, w);
    const bau = konturBau();
    for (const q of [[0, 0], [R, 0], [R, H], [ai, H], [ai, b], ...(ring ? [[ring.ra, b], [ring.ra, b + ring.hoehe], [ring.ri, b + ring.hoehe], [ring.ri, b]] : []), [0, b]]) bau.punkt(q);
    profil = bau.schliessen();
  }
  const si = rund ? 0 : 2 * ai * Math.tan(Math.PI / n), U = si / 2 - p.steg / 2;
  if (p.muster !== "ohne") {
    if (zb - za <= 1 || (!rund && U <= p.steg)) muster = { art: p.muster, gruppen: [], anzahl: 0, zelle: p.zelle, grund: null, steg: null, volumen: 0, max: LOECHER_MAX };
    else if (rund) muster = musterRund(wand, za, zb, p.muster, p.zelle, p.steg, p.seed, p.muster === "voronoi" ? VORONOI_ZYLINDER_MAX : LOECHER_MAX);
    else {
      const f = musterFlach(U, za, zb, p.muster, p.zelle, p.steg, p.seed, n);
      const gruppen = f.gruppen.map((g) => ({ profil: g.profil, kopien: Array.from({ length: n }, (_, i) => g.versatz.map((du) => [seitenWinkel(n, i), du])).flat(), rho0: ai - 1, laenge: w + 2 }));
      muster = { ...f, gruppen, volumen: f.gruppen.reduce((s, g) => s + vieleckInhalt(g.profil) * g.versatz.length, 0) * w * n };
    }
    hinweise.push(...musterHinweise(muster, p.steg));
    if (!muster.anzahl) muster = null;
  }
  const vRing = ring ? Math.PI * (ring.ra ** 2 - ring.ri ** 2) * ring.hoehe : 0;
  const vGlatt = rund ? TAU * konturMoment(profil) : vieleckFlaecheN(n, ao) * H - vieleckFlaecheN(n, ai) * (H - b) + vRing;
  const volumen = vGlatt - (muster ? muster.volumen : 0);
  const ecken = rund ? null : vieleckEcken(n, ao);
  const huelle = rund ? { min: [-R, -R, 0], max: [R, R, H] } : { min: [Math.min(...ecken.map((q) => q[0])), Math.min(...ecken.map((q) => q[1])), 0], max: [Math.max(...ecken.map((q) => q[0])), Math.max(...ecken.map((q) => q[1])), H] };
  const info = [
    { name: "Maße", wert: `${rund ? `Ø ${mm(2 * R)}` : `${n}-Eck, Umkreis Ø ${mm(2 * R)}, Inkreis Ø ${mm(2 * ao)}`} × ${mm(H)} mm · Wand ${mm(w)} · Boden ${mm(b)} · Rand ${mm(za)} / ${mm(H - zb)} mm` },
  ];
  if (muster) info.push({ name: "Muster", wert: `${MUSTER_NAME[muster.art]}: ${muster.anzahl} Durchbrüche${rund ? "" : ` (${muster.anzahl / n} je Seite)`}, Zelle ${mm(muster.zelle)} · Steg ${mm(p.steg)} mm` });
  if (p.teelicht) info.push({ name: "Teelicht", wert: ring ? `Zentrierring innen Ø ${mm(2 * ring.ri)} für LED-Teelicht Ø ${mm(TEELICHT.d)}` : `LED-Teelicht Ø ${mm(TEELICHT.d)} – sitzt in der Wand` });
  info.push({ name: "Volumen", wert: masseText(volumen) });
  for (const x of hinweise) info.push({ name: "Hinweis", wert: x });
  const glatt = JSON.stringify({ n, R, H, w, b, ring: !!ring });
  return {
    ok: true,
    plan: {
      art: "windlicht",
      schluessel: { glatt, voll: JSON.stringify({ glatt, muster: p.muster, zelle: muster?.zelle ?? 0, steg: p.steg, za, zb, seed: p.muster === "voronoi" ? p.seed : 0 }) },
      seiten: n, R, ao, ai, H, w, b, ring, wand, profil, muster, volumen, volumenGlatt: vGlatt, za, zb, huelle,
      vorschau: !muster || muster.anzahl <= VORSCHAU_LOECHER ? "voll" : "umriss",
    },
    info,
    hinweise,
  };
}

// ── Übertopf ───────────────────────────────────────────────────────────────────────────────────────────────────
// Rund (Drehprofil) oder n-eckig: Außen- und Innenform sind Kegel- bzw. Pyramidenstümpfe mit den Wänden um `konus`
// nach außen geneigt – eckig ohne Loft als großer Block minus n geneigte Halbraum-Quader (eigene Drehmatrizen), innen
// ebenso. Innen oben 2 mm Luft je Seite um den Kulturtopf (Ø „innen“). Ablauf: Mittelloch und ein Ring von Löchern im
// Boden. Füße: der Fuß des Topfs ist zwischen den Füßen unter 45° zurückgesetzt (Fase, h = 7 % des Fußradius, 3–8 mm
// – stützenfrei, keine Brücke); reicht die Wand dafür nicht, wird der Boden dicker. Riffel (nur rund): halbrunde
// Rippen schräg die Wand entlang, Mitte auf der Außenfläche; mit Füßen enden sie unten unter derselben 45°-Fase.
// Untersetzer: zweites Teil daneben, Rand 12 mm hoch, Wand 30° nach außen, innen 3 mm Luft um den Fuß des Topfs; sein
// Boden bleibt so dick wie gewünscht, auch wenn der des Topfs für die Füße dicker wird.

export const TOPF_SPIEL = 2;
/** Kleinste Wand zwischen der Fase der Füße und der inneren Bodenkante, senkrecht zur Fase gemessen. */
export const TOPF_KANTE = 0.8;
/** Rippen enden mit Füßen 0,5 mm über der Fase – sonst lägen ihre Unterseiten in den Kerben auf derselben Kegelfläche. */
export const RIPPE_LUFT = 0.5;
export const UNTERSETZER = Object.freeze({ hoehe: 12, luft: 3, winkel: 30 });
export const TOPF_VORGABEN = Object.freeze({ form: "rund", seiten: 6, innen: 120, hoehe: 110, wand: 2, boden: 2.4, konus: 6, ablauf: false, fuesse: 0, riffel: 0, untersetzer: false });
export const TOPF_FELDER = Object.freeze({
  form: { name: "Form", wahl: ["rund", "vieleck"] },
  seiten: { name: "Seiten", min: 5, max: 12, ganz: true },
  innen: { name: "Kulturtopf Ø", min: 40, max: 300, einheit: " mm" },
  hoehe: { name: "Höhe", min: 40, max: 300, einheit: " mm" },
  wand: { name: "Wand", min: 1.2, max: 6, einheit: " mm" },
  boden: { name: "Boden", min: 1.2, max: 6, einheit: " mm" },
  konus: { name: "Konus", min: 0, max: 20, einheit: "°" },
  ablauf: { name: "Ablauf", schalter: true },
  fuesse: { name: "Füße", min: 0, max: 6, ganz: true },
  riffel: { name: "Riffel", min: 0, max: 60, ganz: true },
  untersetzer: { name: "Untersetzer", schalter: true },
});
/** Fläche der Linsen zweier Kreise (Radien R, r, Mittenabstand d). */
export function linse(R, r, d) {
  if (d >= R + r) return 0;
  if (d <= Math.abs(R - r)) return Math.PI * Math.min(R, r) ** 2;
  const a = r * r * Math.acos(klemm((d * d + r * r - R * R) / (2 * d * r), -1, 1));
  const b = R * R * Math.acos(klemm((d * d + R * R - r * r) / (2 * d * R), -1, 1));
  return a + b - Math.sqrt(Math.max(0, (-d + r + R) * (d + r - R) * (d - r + R) * (d + r + R))) / 2;
}
// Kleinster Bodenradius innen (sonst klemmt der Konus)
const bodenMin = (rOben) => Math.max(10, 0.35 * rOben);
/** Fläche eines regelmäßigen n-Ecks mit Inkreis 1 (Seite 0 vorn) im Keil um den Winkel th mit halber Öffnung be (Spitze im Ursprung). */
export function keilAnteil(n, th, be) {
  let q = vieleckEcken(n, 1).map((p) => ({ p, l: 0 }));
  const a1 = th - be, a2 = th + be;
  q = halbebene(q, [Math.sin(a1), -Math.cos(a1)], 0, 0);
  if (q.length >= 3) q = halbebene(q, [-Math.sin(a2), Math.cos(a2)], 0, 0);
  return q.length >= 3 ? vieleckInhalt(q.map((x) => x.p)) : 0;
}

export function topfPlanen(eingabe) {
  const r = werteLesen(eingabe, TOPF_VORGABEN, TOPF_FELDER);
  if (!r.ok) return r;
  const p = r.p, H = p.hoehe, w = p.wand, rund = p.form === "rund", n = rund ? 0 : p.seiten, hinweise = [];
  let b = p.boden, konus = p.konus, fuesse = p.fuesse, riffel = rund ? p.riffel : 0;
  if (!rund && p.riffel > 0) hinweise.push("Riffel nur beim runden Übertopf");
  if (fuesse > 0 && fuesse < 3) {
    fuesse = 3;
    hinweise.push("Füße: unter 3 steht er nicht – 3 Füße");
  }
  const it = p.innen / 2 + TOPF_SPIEL; // innen oben: Radius bzw. Inkreis
  // Konus so, dass innen unten mindestens bodenMin bleibt; Füße: Fase unter 45° zwischen ihnen bis zc = h/(1 − t). Am
  // nächsten kommt sie der inneren Bodenkante (ib, b): waagrecht b·(1 − t) + wh − h, senkrecht zur Fase das durch √2 –
  // dort hält der Topf Wasser, also senkrecht ≥ 0,8 mm, sonst wird der Boden dicker (und der Konus neu geprüft)
  const konusMax = (bb) => Math.floor((Math.atan(Math.max(0, it - bodenMin(it)) / (H - bb)) / GRAD + 1e-9) * 10) / 10;
  let t = 0, wh = w, h = 0, konusGeklemmt = false, bodenDicker = false;
  for (let runde = 0; runde < 4; runde++) {
    if (konus > konusMax(b) + 1e-9) {
      konus = konusMax(b);
      konusGeklemmt = true;
    }
    t = Math.tan(konus * GRAD);
    wh = w / Math.cos(konus * GRAD);
    if (!fuesse) break;
    h = klemm(0.07 * (it - H * t + wh), 3, 8);
    const bNoetig = (h - wh + TOPF_KANTE * WURZEL2) / (1 - t);
    if (bNoetig <= b + 1e-9) break;
    b = Math.ceil(bNoetig * 20 - 1e-9) / 20;
    bodenDicker = true;
  }
  if (konusGeklemmt) hinweise.push(`Konus auf ${zahl(konus, 1)}° begrenzt (innen unten mindestens Ø ${mm(2 * bodenMin(it))})`);
  if (bodenDicker) hinweise.push(`Boden für die Füße auf ${mm(b)} mm verstärkt`);
  const fuss = fuesse > 0 ? { anzahl: fuesse, h, zc: h / (1 - t), be: Math.PI / (4 * fuesse), winkel: Array.from({ length: fuesse }, (_, i) => -Math.PI / 2 + (TAU * i) / fuesse) } : null;
  const ib = it - (H - b) * t, ob = ib - b * t + wh, ot = it + wh; // innen unten (z = b), außen unten (z = 0) und oben
  const Ro = (z) => ob + z * t;
  // Profil bzw. Volumen des glatten Topfs
  let profil = null, vTopf;
  if (rund) {
    const bau = konturBau();
    for (const q of [[0, 0], [ob, 0], [ot, H], [it, H], [ib, b], [0, b]]) bau.punkt(q);
    profil = bau.schliessen();
    vTopf = TAU * konturMoment(profil);
  } else vTopf = integral((z) => vieleckFlaecheN(n, Ro(z)), 0, H) - integral((z) => vieleckFlaecheN(n, ib + (z - b) * t), b, H);
  // Riffel: Abstand unten ≥ 0,8 zwischen den Rippen, Rippe ≤ Wand − 0,4 (nie in den Innenraum)
  let rippe = null;
  if (riffel > 0) {
    const rr = (k) => Math.min(2.5, wh - 0.4, k > 1 ? (2 * ob * Math.sin(Math.PI / k) - 0.8) / 2 : Infinity);
    let k = riffel;
    while (k > 0 && rr(k) < 0.8 - 1e-9) k--;
    if (k < riffel) hinweise.push(k > 0 ? `Riffel auf ${k} begrenzt (Rippen ≥ 1,6 mm breit, dazwischen ≥ 0,8 mm)` : "Riffel entfallen: zu eng");
    if (k > 0) rippe = { anzahl: k, r: rr(k) };
  }
  // Fase der Füße: unter 45° von r = ob − h (z = 0) bis zur Außenfläche; Volumen exakt (Pappus bzw. Keil-Anteil)
  let vKerben = 0;
  if (fuss) {
    const flaeche = rund ? (z) => Math.PI * (Ro(z) ** 2 - (ob - fuss.h + z) ** 2) : (z) => Ro(z) ** 2 - (ob - fuss.h + z) ** 2;
    const anteil = rund ? 1 - (fuss.anzahl * fuss.be) / Math.PI : vieleckFlaecheN(n, 1) - fuss.winkel.reduce((s, th) => s + keilAnteil(n, th, fuss.be), 0);
    vKerben = anteil * integral(flaeche, 0, fuss.zc);
  }
  // Rippen: Teil außerhalb der Außenfläche, mit Füßen nur über der Fase
  let vRippen = 0;
  if (rippe) {
    const aussen = (z) => {
      const R = Ro(z), rc = fuss ? ob - fuss.h + z - RIPPE_LUFT : Infinity;
      if (rc <= R) return 0;
      return (rc === Infinity ? Math.PI * rippe.r ** 2 : linse(rc, rippe.r, R)) - linse(R, rippe.r, R);
    };
    const knicke = [0, H];
    if (fuss) for (const zk of [(fuss.h + RIPPE_LUFT) / (1 - t), (fuss.h + RIPPE_LUFT + rippe.r) / (1 - t)]) if (zk > 0 && zk < H) knicke.push(zk);
    knicke.sort((x, y) => x - y);
    for (let i = 0; i + 1 < knicke.length; i++) vRippen += integral(aussen, knicke[i], knicke[i + 1], 8);
    vRippen *= rippe.anzahl;
  }
  // Ablauf: Mittelloch, bei Platz ein Ring; Löcher weg von der Fase der Füße
  let ablauf = null, vAblauf = 0;
  if (p.ablauf) {
    const rFrei = Math.min(ib - 3, fuss ? ob - fuss.h - 2 : Infinity), d = klemm(Math.round(0.12 * ib), 5, 8), loecher = [[0, 0]];
    const rk = 0.55 * rFrei;
    if (rk - d / 2 >= d / 2 + 3 && rk + d / 2 <= rFrei) {
      const m = klemm(Math.floor((TAU * rk) / (3 * d)), 3, 8);
      for (let i = 0; i < m; i++) loecher.push(polar(rk, -Math.PI / 2 + (TAU * i) / m));
    }
    ablauf = { d, loecher };
    vAblauf = loecher.length * Math.PI * (d / 2) ** 2 * b;
  }
  const volumenTopf = vTopf - vKerben + vRippen - vAblauf;
  // Untersetzer: Boden innen = Fuß des Topfs + Luft, Wand 30° nach außen. Sein Boden ist so dick wie gewünscht (boden),
  // nie wie der für die Füße verstärkte Boden des Topfs: der wird bis 12,35 mm dick und füllte die 12 mm hohe Schale
  // ganz (rund ragte er als Vollboden über den Rand, eckig blieb ein Klotz ohne Mulde, das Volumen im Plan stimmte
  // nicht). Höchstens die halbe Höhe – die Mulde bleibt mindestens so tief wie der Boden dick
  let unter = null;
  const fussR = ob + (rippe && !fuss ? rippe.r : 0);
  if (p.untersetzer) {
    const tu = Math.tan(UNTERSETZER.winkel * GRAD), whu = w / Math.cos(UNTERSETZER.winkel * GRAD), hu = UNTERSETZER.hoehe, bu = Math.min(p.boden, hu / 2);
    const fi = fussR + UNTERSETZER.luft, ub = fi - bu * tu + whu, ut = ub + hu * tu, uit = ut - whu;
    let profilU = null, vU;
    if (rund) {
      const bau = konturBau();
      for (const q of [[0, 0], [ub, 0], [ut, hu], [uit, hu], [fi, bu], [0, bu]]) bau.punkt(q);
      profilU = bau.schliessen();
      vU = TAU * konturMoment(profilU);
    } else vU = integral((z) => vieleckFlaecheN(n, ub + z * tu), 0, hu) - integral((z) => vieleckFlaecheN(n, fi + (z - bu) * tu), bu, hu);
    unter = { profil: profilU, ub, ut, fi, hu, tu, b: bu, volumen: vU };
  }
  // Hüllen je Teil teillokal (oben am weitesten; Riffel nur dort, wo eine Rippe liegt), dann Topf links, Untersetzer
  // rechts mit 10 mm Abstand, zusammen mittig
  const umriss = (a, z, rip) => {
    if (!rund) {
      const e = vieleckEcken(n, a);
      return { min: [Math.min(...e.map((q) => q[0])), Math.min(...e.map((q) => q[1])), 0], max: [Math.max(...e.map((q) => q[0])), Math.max(...e.map((q) => q[1])), z] };
    }
    const u = { min: [-a, -a, 0], max: [a, a, z] };
    for (let i = 0; rip && i < rip.anzahl; i++) {
      const c = a * Math.cos((TAU * i) / rip.anzahl), s = a * Math.sin((TAU * i) / rip.anzahl);
      u.min = [Math.min(u.min[0], c - rip.r), Math.min(u.min[1], s - rip.r), 0];
      u.max = [Math.max(u.max[0], c + rip.r), Math.max(u.max[1], s + rip.r), z];
    }
    return u;
  };
  const huelleTopf = umriss(ot, H, rippe), luecke = 10;
  let xT = 0, xU = 0, huelle = huelleTopf;
  if (unter) {
    unter.huelle = umriss(unter.ut, unter.hu, null);
    const breite = huelleTopf.max[0] - huelleTopf.min[0] + luecke + unter.huelle.max[0] - unter.huelle.min[0];
    xT = -breite / 2 - huelleTopf.min[0];
    xU = breite / 2 - unter.huelle.max[0];
    huelle = { min: [-breite / 2, Math.min(huelleTopf.min[1], unter.huelle.min[1]), 0], max: [breite / 2, Math.max(huelleTopf.max[1], unter.huelle.max[1]), H] };
  }
  const volumen = volumenTopf + (unter ? unter.volumen : 0);
  const info = [
    { name: "Übertopf", wert: `${rund ? "rund" : `${n}-Eck`} außen ${rund ? "Ø" : "Inkreis Ø"} ${mm(2 * ob)} → ${mm(2 * ot)} × ${mm(H)} mm · Konus ${zahl(konus, 1)}°` },
    { name: "Innen", wert: `oben ${rund ? "Ø" : "Inkreis Ø"} ${mm(2 * it)} für Kulturtopf Ø ${mm(p.innen)} · unten Ø ${mm(2 * ib)} · ${mm(H - b)} mm tief · Wand ${mm(w)} · Boden ${mm(b)}` },
  ];
  const extra = [];
  if (fuss) extra.push(`${fuss.anzahl} Füße (Fuß zwischen ihnen 45° zurückgesetzt, ${mm(fuss.h)} mm)`);
  if (rippe) extra.push(`${rippe.anzahl} Riffel R ${mm(rippe.r)}`);
  if (ablauf) extra.push(`Ablauf ${ablauf.loecher.length} × Ø ${mm(ablauf.d)}`);
  if (extra.length) info.push({ name: "Ausstattung", wert: extra.join(" · ") });
  if (unter) info.push({ name: "Untersetzer", wert: `Ø ${mm(2 * unter.ub)} → ${mm(2 * unter.ut)} × ${mm(unter.hu)} mm · Boden ${mm(unter.b)}, Mulde ${mm(unter.hu - unter.b)} mm tief, innen ${mm(UNTERSETZER.luft)} mm Luft · ${masseText(unter.volumen)}` });
  info.push({ name: "Volumen", wert: `${masseText(volumen)}${unter ? " (beide Teile)" : ""}` });
  for (const x of hinweise) info.push({ name: "Hinweis", wert: x });
  return {
    ok: true,
    plan: {
      art: "uebertopf",
      schluessel: JSON.stringify({ n, H, w, b, konus, it, fuss: fuss && [fuss.anzahl, fuss.h], rippe, ablauf }),
      seiten: n, H, w, b, t, wh, it, ib, ob, ot, profil, fuss, rippe, ablauf,
      volumenTopf, volumen, huelleTopf, huelle, anordnungTopf: verschiebung([xT, 0, 0]),
      untersetzer: unter && { ...unter, schluessel: JSON.stringify({ n, ub: unter.ub, fi: unter.fi, b: unter.b, w }), anordnung: verschiebung([xU, 0, 0]) },
    },
    info,
    hinweise,
  };
}

// ── Bau über den Kern ──────────────────────────────────────────────────────────────────────────────────────────

const BETT = Object.freeze({ ursprung: Object.freeze([0, 0, 0]), normale: Object.freeze([0, 0, 1]), xRichtung: Object.freeze([1, 0, 0]) });
const XZ = (y) => ({ ursprung: [0, y, 0], normale: [0, -1, 0], xRichtung: [1, 0, 0] });

// Höchstens 32 Anfragen auf einmal (Grenze der Zelle: 64)
async function gruppenweise(fabriken, n = 32) {
  const aus = [];
  for (let i = 0; i < fabriken.length; i += n) aus.push(...(await Promise.all(fabriken.slice(i, i + n).map((f) => f()))));
  return aus;
}
/** @param {Kern} kern */
async function region(kern, kontur, ebene, nach3d) {
  const kurven = await gruppenweise(konturKurven(kontur, nach3d).map((d) => () => kern.kurve(d)));
  const regionen = await kern.regionen(ebene, kurven);
  if (regionen.length !== 1) {
    await kern.freigeben([...kurven, ...regionen]);
    throw new Error(`Umriss ergab ${regionen.length} Bereiche statt einem`);
  }
  return { region: regionen[0], kurven };
}
/** @param {Kern} kern */
async function flachBauen(kern, kontur, hoehe) {
  const r = await region(kern, kontur, BETT, (p) => [p[0], p[1], 0]);
  const k = await kern.hochziehen(r.region, hoehe, { richtung: [0, 0, 1] });
  await kern.freigeben([...r.kurven, r.region]);
  return k;
}
/** @param {Kern} kern */
async function lochBohren(kern, k, loch, hoehe) {
  const z = await kern.zylinder({ basis: [loch.mitte[0], loch.mitte[1], -1], achse: [0, 0, 1], radius: loch.radius, hoehe: hoehe + 2 });
  const neu = await kern.abziehen(k, z);
  await kern.freigeben([k, z]);
  return neu;
}
/** @param {Kern} kern */
async function drehBauen(kern, profil) {
  const r = await region(kern, profil, XZ(0), (p) => [p[0], 0, p[1]]);
  const k = await kern.drehen(r.region, { punkt: [0, 0, 0], richtung: [0, 0, 1] });
  await kern.freigeben([...r.kurven, r.region]);
  return k;
}
/** @param {Kern} kern */
async function flockeKoerper(kern, plan) {
  const k = await flachBauen(kern, plan.kontur, plan.staerke);
  return plan.loch ? lochBohren(kern, k, plan.loch, plan.staerke) : k;
}
/** @param {Kern} kern */
async function sternKoerper(kern, plan) {
  let k = await flachBauen(kern, plan.kontur, plan.staerke);
  if (plan.fase > 0) {
    const g = await kern.fase(k, { ebene: BETT, hoehe: plan.staerke }, plan.fase);
    await kern.freigeben(k);
    k = g;
  }
  return plan.loch ? lochBohren(kern, k, plan.loch, plan.staerke) : k;
}
/** @param {Kern} kern */
async function kappeKoerper(kern, kp) {
  const huelse = await drehBauen(kern, kp.profil);
  const y0 = -kp.dicke / 2;
  const l = await region(kern, kp.lasche, XZ(y0), (p) => [p[0], y0, p[1]]);
  const lasche = await kern.hochziehen(l.region, kp.dicke, { richtung: [0, 1, 0] });
  const o = await region(kern, kp.oehr, XZ(y0 - 1), (p) => [p[0], y0 - 1, p[1]]);
  const oehr = await kern.hochziehen(o.region, kp.dicke + 2, { richtung: [0, 1, 0] });
  const ganz = await kern.vereinen(huelse, lasche);
  const fertig = await kern.abziehen(ganz, oehr);
  await kern.freigeben([...l.kurven, l.region, ...o.kurven, o.region, huelse, lasche, oehr, ganz]);
  return fertig;
}
const teil = (rolle, name, handle, anordnung) => ({ rolle, name, handle, ...(anordnung && { anordnung }), druckOben: [0, 0, 1], druckbar: true });

/** @param {Kern} kern */
export async function flockeTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const h = await kern.cache.teil(`flocke|${JSON.stringify(plan.schluessel)}`, () => flockeKoerper(kern, plan));
  return { teile: [teil("flocke", "Schneeflocke", h)] };
}
/** @param {Kern} kern */
export async function sternTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const h = await kern.cache.teil(`stern|${JSON.stringify(plan.schluessel)}`, () => sternKoerper(kern, plan));
  return { teile: [teil("stern", "Stern", h)] };
}
/** @param {Kern} kern */
export async function kugelTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const s = plan.schmuck;
  const hs = await kern.cache.teil(`schmuck|${JSON.stringify(s.schluessel)}`, () => drehBauen(kern, s.profil));
  const teile = [teil("schmuck", s.name, hs, s.anordnung)];
  if (plan.kappe) {
    o.signal.throwIfAborted();
    const k = plan.kappe;
    teile.push(teil("kappe", "Kappe", await kern.cache.teil(`kappe|${JSON.stringify(k.schluessel)}`, () => kappeKoerper(kern, k)), k.anordnung));
  }
  return { teile, hinweise: [plan.kappe ? "Schmuck im Vasenmodus (Spiralvase) drucken, die Kappe normal mit Füllung" : "Schmuck im Vasenmodus (Spiralvase) drucken"] };
}

// ── Licht und Pflanzen: Bau ────────────────────────────────────────────────────────────────────────────────────

const drehZRad = (w) => {
  const c = exakt(Math.cos(w)), s = exakt(Math.sin(w));
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
};
/** Lage eines Durchbruchs: im Rahmen bei Winkel 0 (Normale +X, quer +Y) um du quer verschoben, dann um phi um Z gedreht. */
export const lochLage = (phi, du) => matrixMal(drehZRad(phi), verschiebung([0, du, 0]));
const lochLageInvers = (phi, du) => matrixMal(verschiebung([0, -du, 0]), drehZRad(-phi));
/** Prisma-Werkzeug einer Gruppe an der Lage ihrer ersten Kopie: Profil in der Ebene ρ = rho0, längs der Normale hinaus. */
export function lochPrisma(g) {
  const [phi, du] = g.kopien[0], M = lochLage(phi, du);
  const punkte = g.profil.map(([u, z]) => anwenden(M, [g.rho0, u, z]));
  const n = [exakt(Math.cos(phi)), exakt(Math.sin(phi)), 0];
  return { art: "prisma", ebene: { ursprung: punkte[0], normale: n, xRichtung: [-n[1], n[0], 0] }, punkte, richtung: n, hoehe: g.laenge };
}
/**
 * Je Gruppe ein Prisma, die übrigen Kopien per einbacken (höchstens 32 Anfragen gleichzeitig). `schutz` { radius, unten,
 * oben } ist ein Ring um die Achse, den die Werkzeuge stehen lassen (Zentrierring des Windlichts): ein Prisma beginnt
 * 1 mm vor der flachsten Stelle seines Lochs in der Innenfläche, bei breiten Löchern also weit innen (drei Rauten in
 * Ø 50: bei 11,9 mm), und nähme auf seiner Höhe vom Ring weg – gemessen bis 15 % des Rings, das Volumen im Plan zählt
 * nur die Wand. Ein Werkzeug, das bis an den Ring reicht (Anfang unter radius + 0,25, Loch ab unter `oben`), verliert
 * darum alles im Zylinder radius + 0,5 bis 0,5 mm über dem Ring; die Wand liegt mindestens 1 mm weiter außen als der
 * Ring, das Loch in ihr bleibt ganz.
 * @param {Kern} kern
 */
async function lochWerkzeuge(kern, gruppen, o, schutz = null) {
  const alle = [], gesamt = gruppen.reduce((s, g) => s + g.kopien.length, 0);
  let huelse = null;
  for (const g of gruppen) {
    o.signal.throwIfAborted();
    let t = await kern.werkzeug(lochPrisma(g));
    if (schutz && g.rho0 < schutz.radius + 0.25 && g.profil.some((q) => q[1] < schutz.oben)) {
      huelse ??= await kern.werkzeug({ art: "zylinder", basis: [0, 0, schutz.unten - 1], achse: [0, 0, 1], radius: schutz.radius + 0.5, hoehe: schutz.oben - schutz.unten + 1.5 });
      const rest = await kern.abziehen(t, [huelse]);
      await kern.freigeben([t]);
      t = rest;
    }
    alle.push(t);
    if (g.kopien.length > 1) {
      const inv = lochLageInvers(...g.kopien[0]);
      alle.push(...(await gruppenweise(g.kopien.slice(1).map(([phi, du]) => () => kern.einbacken(t, matrixMal(lochLage(phi, du), inv))))));
    }
    o.fortschritt((0.6 * alle.length) / gesamt, "Durchbrüche");
  }
  if (huelse) await kern.freigeben([huelse]);
  return alle;
}
/** @param {Kern} kern – alle Durchbrüche in EINEM abziehen; `schutz` siehe lochWerkzeuge */
async function durchbrechen(kern, glatt, muster, o, schutz = null) {
  const ws = await lochWerkzeuge(kern, muster.gruppen, o, schutz);
  o.signal.throwIfAborted();
  o.fortschritt(0.65, `${muster.anzahl} Durchbrüche schneiden`);
  const k = await kern.abziehen(glatt, ws);
  await kern.freigeben(ws);
  return k;
}
const SCHIRM_HINWEIS = "Nur LED-Leuchtmittel – PLA wird ab etwa 60 °C weich";
const WINDLICHT_HINWEIS = "Nur LED-Teelichter – keine offene Flamme";

/** @param {Kern} kern – Drehwand mit Aufnahme-Scheibe, drei Fenster zwischen den Speichen */
async function schirmGlatt(kern, plan) {
  const k = await drehBauen(kern, plan.profil);
  if (!plan.fenster) return k;
  const f = plan.fenster, r = await region(kern, f.kontur, { ursprung: [0, 0, -1], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, (q) => [q[0], q[1], -1]);
  const f0 = await kern.hochziehen(r.region, f.dicke + 2, { richtung: [0, 0, 1] });
  const f1 = await kern.einbacken(f0, drehungZ(120)), f2 = await kern.einbacken(f0, drehungZ(240));
  const neu = await kern.abziehen(k, [f0, f1, f2]);
  await kern.freigeben([...r.kurven, r.region, k, f0, f1, f2]);
  return neu;
}
const schirmGlattTeil = (kern, plan) => kern.cache.teil(`schirm-glatt|${plan.schluessel.glatt}`, () => schirmGlatt(kern, plan));
/** @param {Kern} kern */
export async function schirmTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const h = plan.muster ? await kern.cache.teil(`schirm|${plan.schluessel.voll}`, async () => durchbrechen(kern, await schirmGlattTeil(kern, plan), plan.muster, o)) : await schirmGlattTeil(kern, plan);
  return { teile: [teil("schirm", "Lampenschirm", h)], hinweise: [SCHIRM_HINWEIS] };
}
/** @param {Kern} kern – Umriss: der glatte Schirm ohne Muster */
export async function schirmUmriss(kern, plan, o) {
  o.signal.throwIfAborted();
  return { teile: [teil("schirm", "Lampenschirm", await schirmGlattTeil(kern, plan))] };
}

/** @param {Kern} kern – Gefäß: rund gedreht (mit Ring im Profil), eckig Prisma minus Innenprisma plus gedrehter Ring */
async function windlichtGlatt(kern, plan) {
  if (!plan.seiten) return drehBauen(kern, plan.profil);
  const n = plan.seiten, b = plan.b;
  const a = await kern.werkzeug({ art: "prisma", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, punkte: vieleckEcken(n, plan.ao).map(([x, y]) => [x, y, 0]), richtung: [0, 0, 1], hoehe: plan.H });
  const i = await kern.werkzeug({ art: "prisma", ebene: { ursprung: [0, 0, b], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, punkte: vieleckEcken(n, plan.ai).map(([x, y]) => [x, y, b]), richtung: [0, 0, 1], hoehe: plan.H - b + 1 });
  let k = await kern.abziehen(a, [i]);
  await kern.freigeben([a, i]);
  if (plan.ring) {
    const g = plan.ring, bau = konturBau();
    for (const q of [[g.ri, b - 0.5], [g.ra, b - 0.5], [g.ra, b + g.hoehe], [g.ri, b + g.hoehe]]) bau.punkt(q);
    const r = await drehBauen(kern, bau.schliessen());
    const neu = await kern.vereinen(k, [r]);
    await kern.freigeben([k, r]);
    k = neu;
  }
  return k;
}
const windlichtGlattTeil = (kern, plan) => kern.cache.teil(`windlicht-glatt|${plan.schluessel.glatt}`, () => windlichtGlatt(kern, plan));
/** @param {Kern} kern – die Durchbrüche lassen den Zentrierring stehen (schutz) */
export async function windlichtTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const schutz = plan.ring && { radius: plan.ring.ra, unten: plan.b, oben: plan.b + plan.ring.hoehe };
  const h = plan.muster ? await kern.cache.teil(`windlicht|${plan.schluessel.voll}`, async () => durchbrechen(kern, await windlichtGlattTeil(kern, plan), plan.muster, o, schutz)) : await windlichtGlattTeil(kern, plan);
  return { teile: [teil("windlicht", "Windlicht", h)], hinweise: [WINDLICHT_HINWEIS] };
}
/** @param {Kern} kern */
export async function windlichtUmriss(kern, plan, o) {
  o.signal.throwIfAborted();
  return { teile: [teil("windlicht", "Windlicht", await windlichtGlattTeil(kern, plan))] };
}

/**
 * Pyramidenstumpf über dem n-Eck ohne Loft: großer Block minus n Halbraum-Quader, jeder um seine Seite gedreht und um k
 * nach außen geneigt (Normale nach außen und um k nach unten). Inkreis a0 in der Höhe z0, a0 + (z − z0)·tan k darüber.
 * @param {Kern} kern
 */
async function stumpfBauen(kern, n, a0, z0, z1, k, B) {
  const block = await kern.werkzeug({ art: "quader", ecke: [-B, -B, z0], groesse: [2 * B, 2 * B, z1 - z0] });
  const D = 4 * B + 2 * (z1 - z0) + 10;
  const box = await kern.werkzeug({ art: "quader", ecke: [0, -D, -D], groesse: [D, 2 * D, 2 * D] });
  const ck = Math.cos(k), sk = Math.sin(k), boxen = [];
  for (let i = 0; i < n; i++) {
    const th = seitenWinkel(n, i), d = [exakt(Math.cos(th)), exakt(Math.sin(th))];
    // Spalten: Normale (nach außen, um k nach unten), quer, längs der Seite nach oben, Ursprung auf der Seite in z0
    boxen.push(await kern.einbacken(box, [d[0] * ck, d[1] * ck, -sk, 0, -d[1], d[0], 0, 0, d[0] * sk, d[1] * sk, ck, 0, a0 * d[0], a0 * d[1], z0, 1]));
  }
  const s = await kern.abziehen(block, boxen);
  await kern.freigeben([block, box, ...boxen]);
  return s;
}
const stumpfRaum = (n, a) => a / Math.cos(Math.PI / n) + 10;
/** @param {Kern} kern */
async function topfKoerper(kern, plan) {
  const n = plan.seiten, k = Math.atan(plan.t);
  let topf;
  if (!n) topf = await drehBauen(kern, plan.profil);
  else {
    const B = stumpfRaum(n, plan.ot + 5);
    const aussen = await stumpfBauen(kern, n, plan.ob, 0, plan.H, k, B), innen_ = await stumpfBauen(kern, n, plan.ib, plan.b, plan.H + 1, k, B);
    topf = await kern.abziehen(aussen, [innen_]);
    await kern.freigeben([aussen, innen_]);
  }
  // Fase zwischen den Füßen (Ring bzw. Stumpf unter 45° um den Fuß, ohne die Keile der Füße) und Ablauflöcher: ein Schnitt
  const schnitte = [];
  let fase = null;
  if (plan.fuss) {
    const f = plan.fuss, zTop = f.zc + 2, rFase = plan.ob - f.h, X = plan.ob + zTop * plan.t + (plan.rippe ? plan.rippe.r : 0) + 4;
    if (!n) {
      const bau = konturBau();
      for (const q of [[rFase - 1, -1], [X, -1], [X, X - rFase]]) bau.punkt(q);
      fase = await drehBauen(kern, bau.schliessen());
    } else {
      const B = stumpfRaum(n, X), platte = await kern.werkzeug({ art: "quader", ecke: [-B, -B, -1], groesse: [2 * B, 2 * B, zTop + 1] });
      const kern45 = await stumpfBauen(kern, n, rFase - 2, -2, zTop + 1, Math.PI / 4, B);
      fase = await kern.abziehen(platte, [kern45]);
      await kern.freigeben([platte, kern45]);
    }
    const L = (X / Math.cos(n ? Math.PI / n : 0) + 10) / Math.cos(f.be), keile = [];
    for (const th of f.winkel)
      keile.push(await kern.werkzeug({ art: "prisma", ebene: { ursprung: [0, 0, -2], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, punkte: [[0, 0, -2], [L * Math.cos(th - f.be), L * Math.sin(th - f.be), -2], [L * Math.cos(th + f.be), L * Math.sin(th + f.be), -2]], richtung: [0, 0, 1], hoehe: zTop + 4 }));
    const kerben = await kern.abziehen(fase, keile);
    await kern.freigeben(keile);
    schnitte.push(kerben);
  }
  if (plan.ablauf) for (const [x, y] of plan.ablauf.loecher) schnitte.push(await kern.werkzeug({ art: "zylinder", basis: [x, y, -1], achse: [0, 0, 1], radius: plan.ablauf.d / 2, hoehe: plan.b + 2 }));
  if (schnitte.length) {
    const neu = await kern.abziehen(topf, schnitte);
    await kern.freigeben([topf, ...schnitte]);
    topf = neu;
  }
  if (plan.rippe) {
    const r = plan.rippe, kurve = await kern.kurve({ art: "kreis", mitte: [plan.ob, 0, 0], normale: [0, 0, 1], radius: r.r });
    const reg = await kern.regionen({ ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, [kurve]);
    let rippe = await kern.hochziehen(reg[0], plan.H / Math.cos(k), { richtung: [Math.sin(k), 0, Math.cos(k)] });
    await kern.freigeben([kurve, ...reg]);
    if (fase) {
      // unten unter 45°, RIPPE_LUFT über der Fase des Topfs
      const rF = plan.ob - plan.fuss.h - RIPPE_LUFT, X = plan.ob + (plan.fuss.zc + 2) * plan.t + r.r + 4, bau = konturBau();
      for (const q of [[rF - 1, -1], [X, -1], [X, X - rF]]) bau.punkt(q);
      const schnitt = await drehBauen(kern, bau.schliessen());
      const neu = await kern.abziehen(rippe, [schnitt]);
      await kern.freigeben([rippe, schnitt]);
      rippe = neu;
    }
    const kopien = await gruppenweise(Array.from({ length: r.anzahl - 1 }, (_, i) => () => kern.einbacken(rippe, drehZRad((TAU * (i + 1)) / r.anzahl))));
    const neu = await kern.vereinen(topf, [rippe, ...kopien]);
    await kern.freigeben([topf, rippe, ...kopien]);
    topf = neu;
  }
  if (fase) await kern.freigeben([fase]);
  return topf;
}
/** @param {Kern} kern */
async function untersetzerKoerper(kern, plan) {
  const u = plan.untersetzer, n = plan.seiten;
  if (!n) return drehBauen(kern, u.profil);
  const k = Math.atan(u.tu), B = stumpfRaum(n, u.ut + 5);
  const aussen = await stumpfBauen(kern, n, u.ub, 0, u.hu, k, B), innen_ = await stumpfBauen(kern, n, u.fi, u.b, u.hu + 1, k, B);
  const s = await kern.abziehen(aussen, [innen_]);
  await kern.freigeben([aussen, innen_]);
  return s;
}
/** @param {Kern} kern */
export async function topfTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const h = await kern.cache.teil(`topf|${plan.schluessel}`, () => topfKoerper(kern, plan));
  const teile = [teil("topf", "Übertopf", h, plan.anordnungTopf)];
  if (plan.untersetzer) {
    o.signal.throwIfAborted();
    teile.push(teil("untersetzer", "Untersetzer", await kern.cache.teil(`untersetzer|${plan.untersetzer.schluessel}`, () => untersetzerKoerper(kern, plan)), plan.untersetzer.anordnung));
  }
  return { teile };
}

// ── Dialog, Hilfe und Beispiele ────────────────────────────────────────────────────────────────────────────────

export function flockeFragen(p) {
  const max = Math.min(FLOCKE_FELDER.stab.max, flockeStabMax(typeof p.durchmesser === "number" ? p.durchmesser : FLOCKE_VORGABEN.durchmesser));
  return { felder: { stab: { max, platzhalter: `max ${mm(max)}` } } };
}
export function sternFragen(p) {
  const w = werteLesen(p, STERN_VORGABEN, STERN_FELDER);
  if (!w.ok) return {};
  const q = w.p, max = sternGeometrie(q.zacken, q.durchmesser / 2, q.innen, 0, q.oese).ok ? sternFaseMax(q.zacken, q.durchmesser / 2, q.innen, q.staerke, q.oese) : 0;
  return { felder: { fase: { max, platzhalter: `max ${mm(max)}` } }, optionen: { oese: { true: { hinweis: "Ring mit Loch Ø 4 an der oberen Zacke" } } } };
}
export function kugelFragen(p) {
  const w = werteLesen(p, KUGEL_VORGABEN, KUGEL_FELDER);
  if (!w.ok) return {};
  const q = w.p, R = q.durchmesser / 2, rh = Math.min(q.hals, R) / 2, [lo, hi] = kugelBereich(q.form, R, rh);
  const sLo = Math.max(0.6, Math.min(2.5, Math.ceil((lo / q.durchmesser) * 100 - 1e-9) / 100));
  const sHi = Math.max(sLo, Math.min(2.5, Math.floor((hi / q.durchmesser) * 100 + 1e-9) / 100));
  const verstecken = [];
  if (q.form === "kugel") verstecken.push("streckung");
  if (!q.kappe) verstecken.push("spiel");
  return {
    verstecken,
    felder: { hals: { max: Math.min(KUGEL_FELDER.hals.max, R), platzhalter: `max ${mm(Math.min(KUGEL_FELDER.hals.max, R))}` }, streckung: { min: sLo, max: sHi, platzhalter: `${zahl(sLo)}–${zahl(sHi)}` } },
  };
}

// Erwartete Werte der Beispiele aus dem Plan (analytisch: Fläche·Stärke bzw. Pappus, siehe oben)
function erwartet(planen, werte, neu) {
  const r = planen(werte);
  if (!r.ok) throw new Error(`Beispiel ungültig: ${r.fehler}`);
  return { neu, volumen: r.plan.volumen, min: [...r.plan.huelle.min], max: [...r.plan.huelle.max] };
}
export const FLOCKE_SKRIPT = {
  ablauf: ["„Ø Stärke“ in mm tippen (Leiste); stab, aeste (0–5 je Armseite) und seed (Muster-Nr. 1–9999) rechts mit „feld=wert“; oese=an|aus; „fertig“ legt die Flocke an"],
  hinweise: [
    "Sechs gleiche, spiegelgleiche Arme; seed (Muster-Nr.) wählt Lagen, Winkel und Längen der Äste und das Mittelsechseck – gleiche Werte, gleiche Flocke",
    "Klemmen: Stab höchstens 30 % des Radius; Äste nur mit Lücke ≥ Stab und im Ø – sonst weniger (Hinweis)",
    "Öse: Ring mit Loch Ø 4 um die obere Spitze, ragt über den Ø hinaus; mit und ohne Öse dieselben Äste; alle Spitzen 0,8 mm breit abgeflacht",
    "Ergebnis: ein Körper flach auf dem Bett (Z = 0 bis Stärke), Mitte im Ursprung, obere Spitze nach +Y",
  ],
  beispiele: [
    {
      antworten: ["durchmesser=60", "aeste=0", "oese=aus", "fertig"],
      ergebnis: "Flocke Ø 60 × 2,4 mm aus sechs Armen ohne Äste und ohne Öse (Fläche geschlossen: Stäbe + Mitte)",
      erwartet: erwartet(flockePlanen, { durchmesser: 60, aeste: 0, oese: false }, 1),
    },
    {
      antworten: ["durchmesser=100", "seed=42", "fertig"],
      ergebnis: "Flocke Ø 100 × 2,4 mm, Muster-Nr. 42 mit zwei Ästen je Seite und Öse",
      erwartet: erwartet(flockePlanen, { durchmesser: 100, seed: 42 }, 1),
    },
    {
      antworten: ["stab=4.5", "aeste=3", "seed=2026", "fertig"],
      ergebnis: "Kräftige Flocke Ø 80, Stab 4,5, drei Äste je Seite (sofern Platz), Muster-Nr. 2026, mit Öse",
      erwartet: erwartet(flockePlanen, { stab: 4.5, aeste: 3, seed: 2026 }, 1),
    },
  ],
};
export const STERN_SKRIPT = {
  ablauf: ["„Zacken Ø Stärke“ tippen (Leiste); innen (Innen-/Außenradius 0,2–0,9) und fase (mm) rechts mit „feld=wert“; oese=an|aus; „fertig“ legt den Stern an"],
  hinweise: [
    "Spitzen gerundet mit R = Fase + 0,3 (mindestens 0,4) – der Ø bleibt Spitze zu Spitze",
    "fase: 45° an allen oberen Kanten; der Plan begrenzt sie aufs Machbare (Seite ≥ 25 % der Stärke, Kanten und Innenecken bleiben) und sagt es",
    "Öse: Ring mit Loch Ø 4 auf der oberen Zacke, ragt über den Ø hinaus; passt sie nicht (sehr spitze oder dichte Zacken), lehnt der Plan ab",
    "Ergebnis: ein Körper flach auf dem Bett, Mitte im Ursprung, obere Zacke nach +Y",
  ],
  beispiele: [
    {
      antworten: ["6 100 3", "fase=0", "oese=aus", "fertig"],
      ergebnis: "Sechszackiger Stern Ø 100 × 3 mm ohne Fase und Öse (Fläche exakt aus Strecken und Spitzenbögen)",
      erwartet: erwartet(sternPlanen, { zacken: 6, durchmesser: 100, staerke: 3, fase: 0, oese: false }, 1),
    },
    {
      antworten: ["innen=0.38", "fertig"],
      ergebnis: "Fünfzackiger Stern Ø 80 × 4 mm, schlank (0,38), Fase 0,8 und Öse",
      erwartet: erwartet(sternPlanen, { innen: 0.38 }, 1),
    },
    {
      antworten: ["zacken=8", "durchmesser=120", "innen=0.6", "fase=1.5", "fertig"],
      ergebnis: "Achtzackiger Stern Ø 120 × 4 mm, Fase 1,5 und Öse",
      erwartet: erwartet(sternPlanen, { zacken: 8, durchmesser: 120, innen: 0.6, fase: 1.5 }, 1),
    },
  ],
};
export const KUGEL_SKRIPT = {
  ablauf: ["form=kugel|tropfen|zwiebel|glocke wählen, Ø tippen (Leiste); streckung (Höhe bis zum Hals durch Ø, nicht bei der Kugel), hals (Ø) und spiel rechts; kappe=an|aus; „fertig“ legt Schmuck und Kappe an"],
  hinweise: [
    "Profil überall höchstens 45°, auch nach innen (Vasenmodus); ebener Fuß, wo das Profil 45° erreicht – die Kugel läuft oben unter 45° in den Hals",
    "streckung unter dem Machbaren der Form hebt der Plan an (Hinweis); hals höchstens halber Ø",
    "Schmuck = Vollkörper für den Vasenmodus; die Kappe (Öhr Ø 3,5 quer) kommt mit Spiel auf den Hals und druckt normal, Öffnung unten",
    "Montage: die Kappe rastet nicht ein – mit einem Tropfen Kleber auf dem Hals sichern, sonst trägt am Öhr nichts den Schmuck (der Plan sagt es als Hinweis)",
    "Ergebnis: Schmuck und Kappe in Drucklage nebeneinander, zusammen mittig um den Ursprung",
  ],
  beispiele: [
    {
      antworten: ["kappe=aus", "fertig"],
      ergebnis: "Christbaumkugel Ø 70 mit Hals Ø 14, ohne Kappe (Volumen nach Pappus)",
      erwartet: erwartet(kugelPlanen, { kappe: false }, 1),
    },
    {
      antworten: ["form=tropfen", "streckung=1.4", "fertig"],
      ergebnis: "Tropfen Ø 70, Höhe/Ø 1,4, mit Kappe daneben",
      erwartet: erwartet(kugelPlanen, { form: "tropfen", streckung: 1.4 }, 2),
    },
    {
      antworten: ["form=glocke", "durchmesser=60", "streckung=1.1", "hals=12", "fertig"],
      ergebnis: "Glocke Ø 60, Höhe/Ø 1,1, Hals Ø 12, mit Kappe",
      erwartet: erwartet(kugelPlanen, { form: "glocke", durchmesser: 60, streckung: 1.1, hals: 12 }, 2),
    },
    {
      antworten: ["form=zwiebel", "streckung=1.6", "spiel=0.3", "fertig"],
      ergebnis: "Zwiebel Ø 70, Höhe/Ø 1,6, Kappe mit 0,3 Spiel",
      erwartet: erwartet(kugelPlanen, { form: "zwiebel", streckung: 1.6, spiel: 0.3 }, 2),
    },
  ],
};

// Licht und Pflanzen: Dialog je Werte (Felder verstecken, Grenzen zeigen)
const musterVerstecken = (m) => (m === "ohne" ? ["zelle", "steg", "rand", "seed"] : m === "voronoi" ? [] : ["seed"]);
export function schirmFragen(p) {
  const w = werteLesen(p, SCHIRM_VORGABEN, SCHIRM_FELDER);
  if (!w.ok) return {};
  const q = w.p, verstecken = musterVerstecken(q.muster), A = AUFNAHMEN[q.aufnahme];
  // Ring-Ø nur mit Aufnahme; im Namen steht, was 0 bedeutet
  const ring = A ? { fassung: { name: `Ring Ø (0 = ${mm(A.innen)})` } } : {};
  if (!A) verstecken.unshift("fassung");
  if (q.form === "zylinder") return { verstecken: ["oben", ...verstecken], felder: { unten: { name: "Ø" }, ...ring } };
  // höchstens 45°: der weite Ø höchstens um 2·H (Kegel) bzw. 2·0,896·H (Glocke) über dem schmalen
  const d = Math.floor((q.form === "kegel" ? 2 : 2 * GLOCKE_MAX) * q.hoehe), mu = Math.min(400, q.oben + d), mo = Math.min(400, q.unten + d);
  return { verstecken, felder: { unten: { max: mu, platzhalter: `max ${mm(mu)}` }, oben: { max: mo, platzhalter: `max ${mm(mo)}` }, ...ring } };
}
export function windlichtFragen(p) {
  const w = werteLesen(p, WINDLICHT_VORGABEN, WINDLICHT_FELDER);
  if (!w.ok) return {};
  const q = w.p, n = q.seiten >= 3 ? q.seiten : q.seiten > 0 ? 3 : 0;
  const felder = {};
  if (q.teelicht) {
    const min = Math.max(50, teelichtDurchmesser(n, q.wand));
    felder.durchmesser = { min, platzhalter: `ab ${mm(min)}` };
  }
  return { verstecken: musterVerstecken(q.muster), felder, optionen: { teelicht: { true: { hinweis: `Zentrierring für ein LED-Teelicht Ø ${mm(TEELICHT.d)}` } } } };
}
export function topfFragen(p) {
  const w = werteLesen(p, TOPF_VORGABEN, TOPF_FELDER);
  if (!w.ok) return {};
  const q = w.p, it = q.innen / 2 + TOPF_SPIEL;
  const kMax = Math.floor((Math.atan(Math.max(0, it - bodenMin(it)) / (q.hoehe - q.boden)) / GRAD + 1e-9) * 10) / 10;
  return { verstecken: q.form === "rund" ? ["seiten"] : ["riffel"], felder: { konus: { max: Math.min(20, kMax), platzhalter: `max ${zahl(Math.min(20, kMax), 1)}°` } } };
}

export const SCHIRM_SKRIPT = {
  ablauf: ["„Ø unten, Ø oben, Höhe“ in mm tippen (Leiste); form=zylinder|kegel|glocke, muster=ohne|waben|rauten|schlitze|voronoi, aufnahme=keine|e27|e14|led; wand, fassung (Ring-Ø, 0 = Vorgabe), rand, zelle, steg, seed rechts mit „feld=wert“; „fertig“ legt den Schirm an"],
  hinweise: [
    "Drucklage: das schmale Ende mit der Aufnahme liegt unten, die Wand steigt nach außen – höchstens 45° (Kegel: Ø-Unterschied ≤ 2·Höhe, Glocke ≤ 1,79·Höhe; sonst begrenzt der Plan den weiten Ø)",
    "Aufnahme: Ring mit drei Speichen am schmalen Ende, innen Ø E27 40,5 / E14 29 / LED 30 – Fassung nachmessen und fassung=Ø setzen (0 = Vorgabe); zylinder nutzt nur „unten“ als Ø",
    "Muster: zelle ist das Zellmaß in mittlerer Höhe (Zellen wachsen mit dem Radius), steg der kleinste Abstand der Löcher, rand der glatte Rand oben und unten; höchstens 400 Durchbrüche – sonst vergrößert der Plan die Zelle; seed wählt das Voronoi-Muster",
    "Jedes Loch hat oben ein 45°-Dach (ohne Stütze): Waben als gestreckte Sechsecke, Rauten und Schlitze mit Spitze, Voronoi-Zellen oben zugeschnitten; Voronoi auf der Zylinderwand höchstens 150 Durchbrüche – auch Kegel und Glocke mit gleichen Ø sind Zylinder",
    "Über 48 Durchbrüchen zeigt die Vorschau den glatten Schirm – vorschau=rechnen (Taste V) baut den Körper, „fertig“ baut immer; ab 200 dauert der Bau länger (Hinweis)",
    "Ergebnis: ein Körper in Drucklage, mittig um den Ursprung; nur LED-Leuchtmittel",
  ],
  beispiele: [
    {
      antworten: ["form=zylinder", "unten=100", "hoehe=80", "muster=ohne", "aufnahme=keine", "fertig"],
      ergebnis: "Glatte Röhre Ø 100 × 80 mm, Wand 1,6 – ohne Muster und Aufnahme (Volumen π·(50² − 48,4²)·80)",
      erwartet: erwartet(schirmPlanen, { form: "zylinder", unten: 100, hoehe: 80, muster: "ohne", aufnahme: "keine" }, 1),
    },
    {
      antworten: ["unten=120", "oben=80", "hoehe=100", "muster=rauten", "zelle=24", "fertig"],
      ergebnis: "Kegel Ø 80 → 120 × 100 mm mit Rauten (45°-Spitzen) und E27-Aufnahme",
      erwartet: erwartet(schirmPlanen, { unten: 120, oben: 80, hoehe: 100, muster: "rauten", zelle: 24 }, 1),
    },
    {
      antworten: ["unten=140", "oben=90", "hoehe=110", "muster=voronoi", "zelle=26", "seed=7", "aufnahme=e14", "fertig"],
      ergebnis: "Kegel Ø 90 → 140 × 110 mm, Voronoi Nr. 7, E14-Aufnahme",
      erwartet: erwartet(schirmPlanen, { unten: 140, oben: 90, hoehe: 110, muster: "voronoi", zelle: 26, seed: 7, aufnahme: "e14" }, 1),
    },
    {
      // „oben=120“ wäre gleich dem angezeigten Wert und damit Enter (Gleichheitsregel) – oben bleibt auf 120
      antworten: ["form=glocke", "unten=200", "hoehe=150", "muster=ohne", "fertig"],
      ergebnis: "Glatte Glocke Ø 120 → 200 × 150 mm mit E27-Aufnahme (Volumen nach Pappus)",
      erwartet: erwartet(schirmPlanen, { form: "glocke", unten: 200, oben: 120, hoehe: 150, muster: "ohne" }, 1),
    },
  ],
};
export const WINDLICHT_SKRIPT = {
  ablauf: ["„Ø Höhe Seiten“ tippen (Leiste; Seiten 0 = rund, sonst 3–12); muster wie beim Lampenschirm, teelicht=an|aus; wand, boden, zelle, steg, rand, seed rechts mit „feld=wert“; „fertig“ legt das Windlicht an"],
  hinweise: [
    "Ø ist der Umkreis; eckig liegen die Durchbrüche je Seite eben und mindestens einen Steg von der inneren Ecke",
    "teelicht: Zentrierring innen Ø 39,5 für ein LED-Teelicht Ø 38,5 auf dem Boden; passt es nicht hinein, lehnt der Plan ab",
    "Muster, Zellgröße und Grenzen wie beim Lampenschirm (höchstens 400 Durchbrüche, rund mit Voronoi 150; Vorschau über 48 als glattes Gefäß)",
    "Ergebnis: ein Körper, Boden auf dem Bett, mittig um den Ursprung, eine Seite nach vorn (−Y); nur LED-Teelichter",
  ],
  beispiele: [
    {
      antworten: ["muster=ohne", "fertig"],
      ergebnis: "Glattes Windlicht Ø 80 × 100 mm mit Zentrierring (Volumen nach Pappus)",
      erwartet: erwartet(windlichtPlanen, { muster: "ohne" }, 1),
    },
    {
      antworten: ["fertig"],
      ergebnis: "Rundes Windlicht Ø 80 × 100 mm mit Waben und Zentrierring",
      erwartet: erwartet(windlichtPlanen, {}, 1),
    },
    {
      antworten: ["seiten=6", "muster=rauten", "zelle=14", "fertig"],
      ergebnis: "Sechseckiges Windlicht, je Seite Rauten mit 45°-Spitzen",
      erwartet: erwartet(windlichtPlanen, { seiten: 6, muster: "rauten", zelle: 14 }, 1),
    },
  ],
};
export const TOPF_SKRIPT = {
  ablauf: ["„Kulturtopf-Ø Höhe“ in mm tippen (Leiste); form=rund|vieleck (seiten 5–12), ablauf=an|aus, untersetzer=an|aus; wand, boden, konus, fuesse (0 oder 3–6), riffel (nur rund) rechts mit „feld=wert“; „fertig“ legt Topf und Untersetzer an"],
  hinweise: [
    "innen = Ø des Kulturtopfs oben – der Übertopf ist dort innen 2 mm je Seite weiter; konus neigt die Wände nach außen (der Plan begrenzt ihn, damit innen unten Platz bleibt)",
    "Füße: der Fuß ist zwischen den Füßen unter 45° zurückgesetzt (3–8 mm, ohne Stütze); reicht die Wand nicht, wird der Boden dicker",
    "Riffel: halbrunde Rippen die Wand entlang (nur rund, Abstand ≥ 0,8 mm); Ablauf: Mittelloch und ein Ring Löcher im Boden",
    "Untersetzer: zweites Teil daneben, Rand 12 mm hoch und 30° nach außen, innen 3 mm Luft um den Fuß; sein Boden ist so dick wie eingestellt (der des Topfs kann für die Füße dicker werden)",
    "Ergebnis: Teile in Drucklage nebeneinander, zusammen mittig um den Ursprung; für Wasser PETG",
  ],
  beispiele: [
    {
      antworten: ["fertig"],
      ergebnis: "Runder Übertopf für Kulturtopf Ø 120, 110 mm hoch, Konus 6° (Volumen nach Pappus)",
      erwartet: erwartet(topfPlanen, {}, 1),
    },
    {
      antworten: ["form=vieleck", "seiten=8", "untersetzer=an", "fertig"],
      ergebnis: "Achteckiger Übertopf mit Untersetzer daneben",
      erwartet: erwartet(topfPlanen, { form: "vieleck", seiten: 8, untersetzer: true }, 2),
    },
    {
      antworten: ["innen=90", "hoehe=90", "riffel=24", "fuesse=3", "ablauf=an", "fertig"],
      ergebnis: "Runder Übertopf Ø 90 mit 24 Riffeln, drei Füßen und Ablauf",
      erwartet: erwartet(topfPlanen, { innen: 90, hoehe: 90, riffel: 24, fuesse: 3, ablauf: true }, 1),
    },
  ],
};

// ── Anmeldung ──────────────────────────────────────────────────────────────────────────────────────────────────

/** @param {Formwerk} fw */
export default function (fw) {
  const planen = (r) => {
    if (!r.ok) throw fw.fehler(r.fehler, r.feld);
    return { plan: r.plan, info: r.info, hinweise: r.hinweise };
  };
  const F = FLOCKE_VORGABEN, S = STERN_VORGABEN, K = KUGEL_VORGABEN;
  const ff = FLOCKE_FELDER, sf = STERN_FELDER, kf = KUGEL_FELDER;

  fw.erzeuger({
    art: "schneeflocke",
    version: 1,
    name: "Schneeflocke",
    parameter: {
      durchmesser: fw.mm(F.durchmesser, { name: "Ø", min: ff.durchmesser.min, max: ff.durchmesser.max, schritt: 1 }),
      staerke: fw.mm(F.staerke, { name: "Stärke", min: ff.staerke.min, max: ff.staerke.max, schritt: 0.1 }),
      stab: fw.mm(F.stab, { name: "Stab", abschnitt: "Form", regler: true, min: ff.stab.min, max: ff.stab.max, schritt: 0.1 }),
      aeste: fw.anzahl(F.aeste, { name: "Äste je Seite", abschnitt: "Form", regler: true, min: ff.aeste.min, max: ff.aeste.max, einheit: false }),
      seed: fw.anzahl(F.seed, { name: "Muster-Nr.", abschnitt: "Form", ort: "seite", min: ff.seed.min, max: ff.seed.max, einheit: false, platzhalter: "1–9999" }),
      oese: fw.schalter(F.oese, { name: "Öse", taste: "o" }),
    },
    hinweis: "Schneeflocke – „Ø Stärke“ tippen, Stab, Äste und Muster-Nr. rechts; O schaltet die Öse, Enter übernimmt",
    info: [{ name: "Muster-Nr.", wert: "jede Nummer eine andere Flocke – gleiche Werte, gleiche Flocke" }],
    katalog: {
      symbol: "❄",
      kategorie: "vorlagen",
      suchbegriffe: ["schneeflocke", "flocke", "weihnachten", "christbaumschmuck", "anhänger", "baumschmuck", "deko", "schnee", "winter"],
      beschreibung: "Flache Schneeflocke aus Stäben – sechs spiegelgleiche Arme mit Seitenästen nach Muster-Nummer, mit Öse zum Aufhängen",
    },
    masse: { y: { param: "durchmesser", faktor: 1 }, z: { param: "staerke", faktor: 1 } },
    hilfe: { ablauf: FLOCKE_SKRIPT.ablauf, hinweise: FLOCKE_SKRIPT.hinweise },
    beispiele: FLOCKE_SKRIPT.beispiele,
    fragen: flockeFragen,
    plan: (p) => planen(flockePlanen(p)),
    bauen: (plan, kern, o) => flockeTeile(kern, plan, o),
  });

  fw.erzeuger({
    art: "stern",
    version: 1,
    name: "Stern",
    parameter: {
      zacken: fw.anzahl(S.zacken, { name: "Zacken", min: sf.zacken.min, max: sf.zacken.max, einheit: false }),
      durchmesser: fw.mm(S.durchmesser, { name: "Ø", min: sf.durchmesser.min, max: sf.durchmesser.max, schritt: 1 }),
      staerke: fw.mm(S.staerke, { name: "Stärke", min: sf.staerke.min, max: sf.staerke.max, schritt: 0.1 }),
      innen: fw.zahl(S.innen, { name: "Innen/Außen", abschnitt: "Form", regler: true, min: sf.innen.min, max: sf.innen.max, schritt: 0.01 }),
      fase: fw.mm(S.fase, { name: "Fase oben", abschnitt: "Form", regler: true, min: sf.fase.min, max: sf.fase.max, schritt: 0.05, startwert: true }),
      oese: fw.schalter(S.oese, { name: "Öse", taste: "o" }),
    },
    hinweis: "Stern – „Zacken Ø Stärke“ tippen, Innen/Außen und Fase rechts; O schaltet die Öse, Enter übernimmt",
    info: [{ name: "Spitzen", wert: "gerundet mit R = Fase + 0,3 (mindestens 0,4) – Ø gilt Spitze zu Spitze" }],
    katalog: {
      symbol: "★",
      kategorie: "vorlagen",
      suchbegriffe: ["stern", "weihnachtsstern", "weihnachten", "christbaumschmuck", "anhänger", "baumschmuck", "deko", "zacken"],
      beschreibung: "Flacher Stern mit 3–16 Zacken, gerundeten Spitzen, Fase an den oberen Kanten und Öse zum Aufhängen",
    },
    masse: { z: { param: "staerke", faktor: 1 } },
    hilfe: { ablauf: STERN_SKRIPT.ablauf, hinweise: STERN_SKRIPT.hinweise },
    beispiele: STERN_SKRIPT.beispiele,
    fragen: sternFragen,
    plan: (p) => planen(sternPlanen(p)),
    bauen: (plan, kern, o) => sternTeile(kern, plan, o),
  });

  // Art „christbaumschmuck“, nicht „kugel“: so hieße schon der eingebaute Grundkörper Kugel (grundkoerper.ts) – ohne
  // Namensraum der Brücke meldete sich Deko sonst gar nicht an
  fw.erzeuger({
    art: "christbaumschmuck",
    version: 1,
    name: "Christbaumschmuck",
    parameter: {
      form: fw.wahl(
        K.form,
        [
          { wert: "kugel", name: "Kugel", hinweis: "Kugel, oben unter 45° in den Hals" },
          { wert: "tropfen", name: "Tropfen", hinweis: "unten Kugel, oben Spitzbogen" },
          { wert: "zwiebel", name: "Zwiebel", hinweis: "Kugel mit Kehle, die senkrecht in den Hals läuft" },
          { wert: "glocke", name: "Glocke", hinweis: "Rand unten, Taille, Schulter" },
        ],
        { name: "Form", taste: "f", ort: "leiste" },
      ),
      durchmesser: fw.mm(K.durchmesser, { name: "Ø", min: kf.durchmesser.min, max: kf.durchmesser.max, schritt: 1 }),
      streckung: fw.zahl(K.streckung, { name: "Höhe/Ø", abschnitt: "Form", regler: true, min: kf.streckung.min, max: kf.streckung.max, schritt: 0.01 }),
      hals: fw.mm(K.hals, { name: "Hals Ø", abschnitt: "Hals und Kappe", regler: true, min: kf.hals.min, max: kf.hals.max, schritt: 0.5 }),
      kappe: fw.schalter(K.kappe, { name: "Kappe", taste: "k" }),
      spiel: fw.mm(K.spiel, { name: "Spiel", abschnitt: "Hals und Kappe", regler: true, min: kf.spiel.min, max: kf.spiel.max, schritt: 0.05, startwert: true }),
    },
    hinweis: "Christbaumschmuck – Ø tippen, F wechselt die Form, K die Kappe; Enter übernimmt",
    info: [{ name: "Druck", wert: "Schmuck im Vasenmodus (Spiralvase), Kappe normal – Öffnung unten, ohne Stütze" }],
    katalog: {
      symbol: "◍",
      kategorie: "vorlagen",
      suchbegriffe: ["christbaumkugel", "kugel", "tropfen", "zwiebel", "glocke", "weihnachten", "christbaumschmuck", "baumschmuck", "vasenmodus", "kappe"],
      beschreibung: "Christbaumschmuck als Drehkörper für den Vasenmodus – Kugel, Tropfen, Zwiebel oder Glocke, dazu eine Kappe mit Öhr",
    },
    mehrteilVorschau: true,
    hilfe: { ablauf: KUGEL_SKRIPT.ablauf, hinweise: KUGEL_SKRIPT.hinweise },
    beispiele: KUGEL_SKRIPT.beispiele,
    fragen: kugelFragen,
    plan: (p) => planen(kugelPlanen(p)),
    bauen: (plan, kern, o) => kugelTeile(kern, plan, o),
  });
  // Licht und Pflanzen (Stufe 2): Lampenschirm und Windlicht mit Vorschau-Stufen (Umriss = glattes Teil ohne Muster)
  const stufig = (r) => {
    if (!r.ok) throw fw.fehler(r.fehler, r.feld);
    return { plan: r.plan, info: r.info, hinweise: r.hinweise, vorschau: r.plan.vorschau };
  };
  const L = SCHIRM_VORGABEN, W = WINDLICHT_VORGABEN, T = TOPF_VORGABEN;
  const lf = SCHIRM_FELDER, wf = WINDLICHT_FELDER, tf = TOPF_FELDER;
  const musterWahl = (start) =>
    fw.wahl(
      start,
      [
        { wert: "ohne", name: "ohne" },
        { wert: "waben", name: "Waben", hinweis: "Sechsecke mit 45°-Dach – ohne Stütze" },
        { wert: "rauten", name: "Rauten", hinweis: "45°-Spitzen oben – ohne Stütze" },
        { wert: "schlitze", name: "Schlitze", hinweis: "hoch, 45°-Spitzen" },
        { wert: "voronoi", name: "Voronoi", hinweis: "Zellen nach Muster-Nr., oben 45°-Dach" },
      ],
      { name: "Muster", taste: "m", ort: "leiste" },
    );
  const zahlFeld = (art, start, f, o) => fw[art](start, { name: f.name, min: f.min, max: f.max, ...o });
  const musterFelder = (V, F) => ({
    zelle: zahlFeld("mm", V.zelle, F.zelle, { abschnitt: "Muster", regler: true, schritt: 0.5 }),
    steg: zahlFeld("mm", V.steg, F.steg, { abschnitt: "Muster", regler: true, schritt: 0.1 }),
    rand: zahlFeld("mm", V.rand, F.rand, { abschnitt: "Muster", regler: true, schritt: 0.5 }),
    seed: fw.anzahl(V.seed, { name: F.seed.name, abschnitt: "Muster", ort: "seite", min: F.seed.min, max: F.seed.max, einheit: false, platzhalter: "1–9999" }),
  });

  fw.erzeuger({
    art: "lampenschirm",
    version: 1,
    name: "Lampenschirm",
    stufen: true,
    parameter: {
      unten: zahlFeld("mm", L.unten, lf.unten, { schritt: 1 }),
      oben: zahlFeld("mm", L.oben, lf.oben, { schritt: 1 }),
      hoehe: zahlFeld("mm", L.hoehe, lf.hoehe, { schritt: 1 }),
      form: fw.wahl(
        L.form,
        [
          { wert: "zylinder", name: "Zylinder", hinweis: "Ø = unten" },
          { wert: "kegel", name: "Kegel", hinweis: "Wand höchstens 45°" },
          { wert: "glocke", name: "Glocke", hinweis: "am schmalen Ende senkrecht, nach außen gebogen" },
        ],
        { name: "Form", taste: "f", ort: "leiste" },
      ),
      muster: musterWahl(L.muster),
      aufnahme: fw.wahl(
        L.aufnahme,
        [
          { wert: "keine", name: "keine" },
          { wert: "e27", name: "E27", hinweis: "Ring innen Ø 40,5 – Fassung nachmessen, sonst Ring Ø setzen" },
          { wert: "e14", name: "E14", hinweis: "Ring innen Ø 29 – Fassung nachmessen, sonst Ring Ø setzen" },
          { wert: "led", name: "LED", hinweis: "Ring innen Ø 30 – nachmessen, sonst Ring Ø setzen" },
        ],
        { name: "Aufnahme", taste: "a", ort: "leiste" },
      ),
      fassung: zahlFeld("mm", L.fassung, lf.fassung, { abschnitt: "Aufnahme", ort: "seite", schritt: 0.5, platzhalter: "0 = Vorgabe" }),
      wand: zahlFeld("mm", L.wand, lf.wand, { abschnitt: "Wand", regler: true, schritt: 0.1 }),
      ...musterFelder(L, lf),
    },
    hinweis: "Lampenschirm – „Ø unten, Ø oben, Höhe“ tippen; F Form, M Muster, A Aufnahme; Enter übernimmt",
    info: [{ name: "Druck", wert: "schmales Ende mit der Aufnahme unten, ohne Stütze · nur LED-Leuchtmittel" }],
    katalog: {
      symbol: "◭",
      kategorie: "vorlagen",
      suchbegriffe: ["lampenschirm", "lampe", "schirm", "leuchte", "e27", "e14", "waben", "voronoi", "rauten", "licht", "deko"],
      beschreibung: "Lampenschirm als Zylinder, Kegel oder Glocke mit echter Wand, Durchbrüchen (Waben, Rauten, Schlitze, Voronoi) und Aufnahme für E27/E14/LED",
    },
    masse: { z: { param: "hoehe", faktor: 1 } },
    hilfe: { ablauf: SCHIRM_SKRIPT.ablauf, hinweise: SCHIRM_SKRIPT.hinweise },
    beispiele: SCHIRM_SKRIPT.beispiele,
    fragen: schirmFragen,
    plan: (p) => stufig(schirmPlanen(p)),
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? schirmUmriss(kern, plan, o) : schirmTeile(kern, plan, o)),
  });

  fw.erzeuger({
    art: "windlicht",
    version: 1,
    name: "Windlicht",
    stufen: true,
    parameter: {
      durchmesser: zahlFeld("mm", W.durchmesser, wf.durchmesser, { schritt: 1 }),
      hoehe: zahlFeld("mm", W.hoehe, wf.hoehe, { schritt: 1 }),
      seiten: fw.anzahl(W.seiten, { name: wf.seiten.name, min: wf.seiten.min, max: wf.seiten.max, einheit: false, platzhalter: "0 = rund" }),
      muster: musterWahl(W.muster),
      teelicht: fw.schalter(W.teelicht, { name: "Teelicht", taste: "t" }),
      wand: zahlFeld("mm", W.wand, wf.wand, { abschnitt: "Gefäß", regler: true, schritt: 0.1 }),
      boden: zahlFeld("mm", W.boden, wf.boden, { abschnitt: "Gefäß", regler: true, schritt: 0.1 }),
      ...musterFelder(W, wf),
    },
    hinweis: "Windlicht – „Ø Höhe Seiten“ tippen (0 = rund); M Muster, T Teelicht-Ring; Enter übernimmt",
    info: [{ name: "Licht", wert: "für ein LED-Teelicht Ø 38,5 – keine offene Flamme" }],
    katalog: {
      symbol: "⧈",
      kategorie: "vorlagen",
      suchbegriffe: ["windlicht", "teelicht", "laterne", "led", "kerze", "waben", "voronoi", "licht", "deko"],
      beschreibung: "Windlicht für ein LED-Teelicht – rund oder eckig, mit Durchbrüchen und Zentrierring auf dem Boden",
    },
    // nur die Höhe: die Breite ist bei eckigen Windlichtern 0,71–0,97·Ø je nach Seitenzahl – kein fester Faktor
    masse: { z: { param: "hoehe", faktor: 1 } },
    hilfe: { ablauf: WINDLICHT_SKRIPT.ablauf, hinweise: WINDLICHT_SKRIPT.hinweise },
    beispiele: WINDLICHT_SKRIPT.beispiele,
    fragen: windlichtFragen,
    plan: (p) => stufig(windlichtPlanen(p)),
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? windlichtUmriss(kern, plan, o) : windlichtTeile(kern, plan, o)),
  });

  fw.erzeuger({
    art: "uebertopf",
    version: 1,
    name: "Übertopf",
    parameter: {
      innen: zahlFeld("mm", T.innen, tf.innen, { schritt: 1 }),
      hoehe: zahlFeld("mm", T.hoehe, tf.hoehe, { schritt: 1 }),
      form: fw.wahl(T.form, [{ wert: "rund", name: "rund" }, { wert: "vieleck", name: "Vieleck", hinweis: "Seiten 5–12" }], { name: "Form", taste: "f", ort: "leiste" }),
      seiten: fw.anzahl(T.seiten, { name: tf.seiten.name, min: tf.seiten.min, max: tf.seiten.max, einheit: false }),
      ablauf: fw.schalter(T.ablauf, { name: "Ablauf", taste: "a" }),
      untersetzer: fw.schalter(T.untersetzer, { name: "Untersetzer", taste: "u" }),
      wand: zahlFeld("mm", T.wand, tf.wand, { abschnitt: "Wand", regler: true, schritt: 0.1 }),
      boden: zahlFeld("mm", T.boden, tf.boden, { abschnitt: "Wand", regler: true, schritt: 0.1 }),
      konus: zahlFeld("grad", T.konus, tf.konus, { abschnitt: "Wand", regler: true, schritt: 0.5 }),
      fuesse: fw.anzahl(T.fuesse, { name: tf.fuesse.name, abschnitt: "Ausstattung", regler: true, min: tf.fuesse.min, max: tf.fuesse.max, einheit: false }),
      riffel: fw.anzahl(T.riffel, { name: tf.riffel.name, abschnitt: "Ausstattung", regler: true, min: tf.riffel.min, max: tf.riffel.max, einheit: false }),
    },
    hinweis: "Übertopf – „Kulturtopf-Ø Höhe“ tippen; F Form, A Ablauf, U Untersetzer; Enter übernimmt",
    info: [{ name: "Druck", wert: "ohne Stütze, Boden unten · für Wasser PETG" }],
    katalog: {
      symbol: "⊔",
      kategorie: "vorlagen",
      suchbegriffe: ["übertopf", "uebertopf", "blumentopf", "topf", "pflanze", "pflanztopf", "untersetzer", "kulturtopf", "deko"],
      beschreibung: "Übertopf für einen Kulturtopf – rund oder eckig, mit Konus, Füßen, Riffeln, Ablauf und Untersetzer",
    },
    mehrteilVorschau: true,
    hilfe: { ablauf: TOPF_SKRIPT.ablauf, hinweise: TOPF_SKRIPT.hinweise },
    beispiele: TOPF_SKRIPT.beispiele,
    fragen: topfFragen,
    plan: (p) => planen(topfPlanen(p)),
    bauen: (plan, kern, o) => topfTeile(kern, plan, o),
  });
}
