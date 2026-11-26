// Stapelboxen – mitgeliefertes Formwerk-Plugin (docs/plugins.md#mitgelieferte-plugins). Eine Datei, keine Importe:
// sie läuft in der Zelle des Plugins und sieht von Formwerk nur das SDK `fw` und während eines Baus den Kern.
//
// Arten:
// - „stapelbox“ (Stapelbox und Regalkiste in einer Art): Maß außen oder innen, frei oder im Gridfinity-Raster (innen
//   42 · n + 1 an der engsten Stelle, Ecken innen höchstens 4,5 mm rund), Wand, Boden, Eckradius; Stapelrand (unten ein
//   eingezogener Fuß mit 45°-Übergang, oben innen eine 45°-Aufnahme, auf der der Übergang der nächsten Box sitzt);
//   Deckel als zweites Teil daneben (Auflagedeckel – selbst stapelbar – oder Schiebedeckel in Leisten unter der
//   Oberkante); Grifflöcher an den Schmalseiten mit 45°-Dach, Sichtöffnung vorn, erhabenes Etikettfeld, Fächer.
// - „einsatz“ (Fach-Teiler; im Register „stapelboxen--einsatz“, Befehl „erzeuger.stapelboxen.einsatz“): aus dem
//   Innenmaß eines Regalfachs oder einer Kiste und einer Teilung nx × ny × nz
//   gleiche Stapelboxen – EIN Körper, je Box ein Teil, angeordnet wie im Fach (Lagen gestapelt).
//
// Bauweise (eine Funktion für beide Arten, boxBauen): Außen- und Innenform aus Rundquadern, innen mit Radius außen −
// Wand, damit die Wand überall gleich dick ist. 45°-Übergänge sind Fasen über {ebene, hoehe} an einfachen Rundquadern
// vor jedem Boolean – konzentrisch, wenn der Eckradius die Fase trägt, sonst „gefaste scharfe Form ∩ Rundquader“. Der
// Plan wählt den Eckradius so, dass Wände und Übergänge an den Ecken konzentrisch bleiben (oder ganz scharf), und rastet
// Abstände unter RAST zwischen Kanten ein (Fuß, Fußraum, Kanten der Öffnungen an Trennwänden) – keine Splitterflächen.
// Fächer: der Hohlraum minus gleiche Platten (ein Werkzeug, Kopien per einbacken), jedes Fach auch am Boden – wo der
// Fußraum die Fächer am Rand schmaler macht – mindestens 5 mm breit; dann EIN Abziehen mit allen Schnitten. Der Plan
// rechnet ohne Kern: Querschnittsfläche je Höhe stückweise exakt (Rundrechteck, Kreisabschnitt), über die Höhe
// integriert (Gauß-Kronrod) – Volumen, Masse und die Sollwerte der Beispiele. Teile in Drucklage auf dem Bett, mittig um
// den Ursprung. Ohne Stützen druckbar: jede Unterseite 45° (Fuß, Aufnahme, Leisten, Etikettrahmen, Dach der Grifflöcher,
// Brücke darüber höchstens 10 mm), Wände ≥ 0,8 mm und überall so dick wie eingestellt – nur in der 45°-Fase der
// Stapelaufnahme läuft die Wand oben auf die halbe Dicke aus (Einführschräge und Sitz der nächsten Box; bei der
// kleinsten Wand 0,4 mm, eine Bahn der 0,4-mm-Düse).
//
// Quellen der Maße (Fakten, kein fremder Code): Stapelprinzip und Überdeckung der Eurobehälter (VDA 4500,
// https://en.wikipedia.org/wiki/Euro_container: Fuß im Rand der unteren Box, 15 mm Überdeckung); Prusa „Modeling with
// 3D printing in mind“ (https://help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135: Überhang 45°, Spiel
// ≥ 0,3, Unterkante fasen); Spiel 0,35 je Seite und Fase unten 0,4 aus einem erprobten Probedruck (PETG); Gridfinity-Raster
// 42 mm (https://gridfinity.xyz/specification/, eine Box für n Zellen braucht innen 42 · n + 1; Zellen mit 4 mm
// Eckradius, Behälter 41,5 mm je Zelle mit 3,75 mm); Regalfach innen etwa 335 × 385 × 335 mm (Händler- und
// Forenangaben) → Vorgabe 330 × 380 × 330; PLA 1,24 g/cm³ (Prusament-Datenblatt).
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {import("../formwerk").Kern} Kern */

// ── Konstanten ──────────────────────────────────────────────────────────────────────────────────────────────────

export const FASE_UNTEN = 0.4; // gegen den Elefantenfuß, zugleich Einführhilfe des Fußes
export const RADIUS_MIN = 0.3; // kleinere Eckradien werden scharf (keine Splitterflächen)
export const RAST = 0.1; // kleinere Abstände zwischen Kanten rasten ein (keine Splitterflächen)
export const FACH_MIN = 5; // Fachbreite – auch am Boden, wo der Fußraum die Fächer am Rand schmaler macht
export const INNEN_MIN = 10; // lichte Weite am Boden
export const RASTER = 42; // Gridfinity
// Gridfinity: die Box lässt um die Zellen (42 · n, Ecken 4 mm rund) je Seite 0,5 mm Luft – um Behälter (je Seite 0,25
// kleiner, Ecken 3,75 mm) also 0,75. Ist die engste Stelle innen höchstens 4 + 0,5 rund, bleibt diese Luft auch an den
// Ecken; mit größerem Radius wären die Ecken enger als die Seiten, und Behälter oder Grundplatte stießen dort an
export const RASTER_ECKE = 4.5;
export const PLA_DICHTE = 1.24; // g/cm³
export const DECKEL_ABSTAND = 10; // Deckel neben der Box
export const BOX_ABSTAND = 1; // Einsatz: zwischen Nachbarboxen
export const KLEINSTE_BOX = 20; // Einsatz: Breite und Tiefe je Box
// Etikettfeld: Rahmen 1,2 mm erhaben, Steg 2, Grund im Fenster 0,4 (das Papier liegt 0,8 tief)
export const ETIKETT = Object.freeze({ tiefe: 1.2, steg: 2, grund: 0.4 });
// Griffloch: senkrechte Seite 8 (mindestens 3), Brücke oben höchstens 2 × 5, über dem Loch mindestens 4 mm Wand
export const GRIFF = Object.freeze({ seite: 8, seiteMin: 3, dach: 5, rand: 4 });
// Schiebedeckel: Leiste = Spiel + 1,5 (so weit greift der Deckel unter die Lippe), Lippe innen 1 hoch, Platte ≥ 1,2
export const SCHIEBE = Object.freeze({ fuehrung: 1.5, lippe: 1, deckelMin: 1.2 });

export const STAPELBOX_VORGABEN = Object.freeze({
  breite: 120, tiefe: 80, zellenX: 3, zellenY: 2, hoehe: 60, mass: "aussen", raster: "frei", stapeln: "rand", deckel: "aus", griff: "aus", front: "zu",
  oeffnung: 0.5, etikett: "aus", faecherX: 1, faecherY: 1, trennwand: 1.2, wand: 1.6, boden: 1.2, radius: 4, ueberdeckung: 4, spiel: 0.35,
});
export const EINSATZ_VORGABEN = Object.freeze({
  fachBreite: 330, fachTiefe: 380, fachHoehe: 330, nx: 2, ny: 2, nz: 2, luft: 2, griff: "aus", etikett: "aus", wand: 1.6, boden: 1.2, radius: 4, ueberdeckung: 4, spiel: 0.35,
});
// Zahlen: [min, max, ganz, Name] – dieselben Grenzen wie die Felder
export const ZAHLEN = Object.freeze({
  breite: [20, 600, false, "Breite"], tiefe: [20, 600, false, "Tiefe"], hoehe: [10, 400, false, "Höhe"], zellenX: [1, 12, true, "Zellen X"], zellenY: [1, 12, true, "Zellen Y"],
  wand: [0.8, 5, false, "Wand"], boden: [0.8, 5, false, "Boden"], radius: [0, 30, false, "Eckradius"], ueberdeckung: [2, 15, false, "Überdeckung"], spiel: [0, 1, false, "Spiel"],
  oeffnung: [0.2, 0.9, false, "Vorderwand"], faecherX: [1, 10, true, "Fächer X"], faecherY: [1, 10, true, "Fächer Y"], trennwand: [0.8, 4, false, "Trennwand"],
  fachBreite: [30, 1000, false, "Fach-Breite"], fachTiefe: [30, 1000, false, "Fach-Tiefe"], fachHoehe: [10, 600, false, "Fach-Höhe"],
  nx: [1, 10, true, "Boxen X"], ny: [1, 10, true, "Boxen Y"], nz: [1, 10, true, "Lagen"], luft: [0, 10, false, "Luft"],
});
export const WAHLEN = Object.freeze({ mass: ["aussen", "innen"], raster: ["frei", "gridfinity"], stapeln: ["aus", "rand"], deckel: ["aus", "auflage", "schiebe"], griff: ["aus", "loch"], front: ["zu", "offen"], etikett: ["aus", "feld"] });

const mm = (x) => String(Math.round(x * 100) / 100).replace(".", ",");
const masz = (...xs) => xs.map(mm).join(" × ");
const cm3 = (v) => String(Math.round(v / 100) / 10).replace(".", ",");
const gramm = (v) => String(Math.round((v / 1000) * PLA_DICHTE));
export const BETT = Object.freeze({ ursprung: Object.freeze([0, 0, 0]), normale: Object.freeze([0, 0, 1]), xRichtung: Object.freeze([1, 0, 0]) });
export const verschiebung = (d) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
const DREH180 = Object.freeze([-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); // um Z: gegenüberliegende Wand

// Absage mit Feld (die Anmeldung macht daraus fw.fehler)
class PlanFehler extends Error {
  constructor(text, feld) {
    super(text);
    this.feld = feld;
  }
}

// Vorgaben + Eingabe, geprüft (Zahl im Bereich, ganze Zahl, Wahl bekannt) – wirft PlanFehler mit Feld
function lesen(eingabe, vorgaben) {
  if (eingabe === null || typeof eingabe !== "object") throw new PlanFehler("Parameter fehlen");
  /** @type {Record<string, any>} */
  const p = {};
  for (const [k, start] of Object.entries(vorgaben)) {
    const x = eingabe[k] === undefined ? start : eingabe[k];
    if (Object.hasOwn(WAHLEN, k)) {
      if (!WAHLEN[k].includes(x)) throw new PlanFehler(`${k}: eins von ${WAHLEN[k].join(", ")}`, k);
    } else {
      const [min, max, ganz, name] = ZAHLEN[k];
      if (typeof x !== "number" || !Number.isFinite(x)) throw new PlanFehler(`${name}: Zahl erwartet`, k);
      if (ganz && !Number.isInteger(x)) throw new PlanFehler(`${name}: ganze Zahl erwartet`, k);
      if (x < min - 1e-9) throw new PlanFehler(`${name}: mindestens ${mm(min)}`, k);
      if (x > max + 1e-9) throw new PlanFehler(`${name}: höchstens ${mm(max)}`, k);
    }
    p[k] = x;
  }
  return p;
}

// ── Flächen (exakt) ─────────────────────────────────────────────────────────────────────────────────────────────

// ∫₀^u √(r² − t²) dt
function kreisStamm(u, r) {
  const q = Math.max(-1, Math.min(1, u / r));
  return (u * Math.sqrt(Math.max(0, r * r - u * u)) + r * r * Math.asin(q)) / 2;
}
// [u0, u1] × [v0, v1] ∩ Kreisscheibe (Radius r um 0), mit 0 ≤ u0 ≤ u1 ≤ r und 0 ≤ v0 ≤ v1 ≤ r
function kreisImRechteck(u0, u1, v0, v1, r) {
  const ua = Math.sqrt(Math.max(0, r * r - v1 * v1)), ub = Math.sqrt(Math.max(0, r * r - v0 * v0));
  let f = 0;
  const e = Math.min(u1, ua);
  if (e > u0) f += (v1 - v0) * (e - u0);
  const s0 = Math.max(u0, ua), s1 = Math.min(u1, ub);
  if (s1 > s0) f += kreisStamm(s1, r) - kreisStamm(s0, r) - v0 * (s1 - s0);
  return f;
}
// Rechteck [x0, x1] × [y0, y1] ∩ Rundrechteck (Halbmaße a, b, Eckradius r, Mitte im Ursprung)
function rechteckImRundrechteck(x0, x1, y0, y1, a, b, r) {
  x0 = Math.max(x0, -a);
  x1 = Math.min(x1, a);
  y0 = Math.max(y0, -b);
  y1 = Math.min(y1, b);
  if (!(x1 > x0 && y1 > y0)) return 0;
  let f = (x1 - x0) * (y1 - y0);
  if (r > 0)
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        // Ecke in eigenen Koordinaten (u, v ≥ 0 nach außen): Rechteck ∩ (Eckquadrat ohne Viertelkreis) fehlt
        const cx = sx * (a - r), cy = sy * (b - r);
        const u0 = Math.max(0, Math.min(sx * (x0 - cx), sx * (x1 - cx))), u1 = Math.min(r, Math.max(sx * (x0 - cx), sx * (x1 - cx)));
        const v0 = Math.max(0, Math.min(sy * (y0 - cy), sy * (y1 - cy))), v1 = Math.min(r, Math.max(sy * (y0 - cy), sy * (y1 - cy)));
        if (u1 > u0 && v1 > v0) f -= (u1 - u0) * (v1 - v0) - kreisImRechteck(u0, u1, v0, v1, r);
      }
  return f;
}

/**
 * Fläche eines waagrechten Umrisses ∩ Rechteck. Umriss: { a, b, r } (Rundrechteck mit Halbmaßen und Eckradius) oder
 * { a, b, rr } (scharfes Rechteck ∩ Rundrechteck rr – so baut der Kern eine Fase, die der Eckradius nicht trägt).
 */
export function umrissImRechteck(ou, x0 = -Infinity, x1 = Infinity, y0 = -Infinity, y1 = Infinity) {
  if (ou.rr) return rechteckImRundrechteck(Math.max(x0, -ou.a), Math.min(x1, ou.a), Math.max(y0, -ou.b), Math.min(y1, ou.b), ou.rr.a, ou.rr.b, ou.rr.r);
  return rechteckImRundrechteck(x0, x1, y0, y1, ou.a, ou.b, ou.r);
}
export const umrissFlaeche = (ou) => umrissImRechteck(ou);

/**
 * Wie der Kern eine 45°-Fase c an einem Rundquader (Eckradius r) baut: „rund“ konzentrisch (r ≥ c + RADIUS_MIN, der
 * Eckradius schrumpft mit), „scharf“ ohne Radius (Gehrung), „schnitt“ = gefaste scharfe Form ∩ Rundquader.
 */
export function fasenArt(r, c) {
  if (!(c > 0)) return "keine";
  if (!(r > 0)) return "scharf";
  return r >= c + RADIUS_MIN - 1e-9 ? "rund" : "schnitt";
}
/** Umriss eines Rundquaders (a, b, r) mit Fase c in der Höhe, in der die Fase um e (0…c) eingezogen ist. */
export function versetzt(a, b, r, c, e) {
  switch (fasenArt(r, c)) {
    case "rund":
      return { a: a - e, b: b - e, r: r - e };
    case "scharf":
      return { a: a - e, b: b - e, r: 0 };
    case "schnitt":
      return { a: a - e, b: b - e, rr: { a, b, r } };
    default:
      return { a, b, r };
  }
}

// ── Integral über die Höhe (adaptiv, Gauß-Kronrod 7/15) ─────────────────────────────────────────────────────────

const GK_X = [0.991455371120812639, 0.949107912342758525, 0.864864423359769073, 0.741531185599394440, 0.586087235467691130, 0.405845151377397167, 0.207784955007898468];
const GK_K = [0.022935322010529225, 0.063092092629978553, 0.104790010322250184, 0.140653259715525919, 0.169004726639267903, 0.190350578064785410, 0.204432940075298892, 0.209482141084727828];
const GK_G = [0.129484966168869693, 0.279705391489276668, 0.381830050505118945, 0.417959183673469388];
function gk15(f, a, b) {
  const m = (a + b) / 2, h = (b - a) / 2;
  const f0 = f(m);
  let k = GK_K[7] * f0, g = GK_G[3] * f0;
  for (let i = 0; i < 7; i++) {
    const d = h * GK_X[i];
    const s = f(m - d) + f(m + d);
    k += GK_K[i] * s;
    if (i & 1) g += GK_G[i >> 1] * s;
  }
  return [k * h, Math.abs((k - g) * h)];
}
/** ∫ f von a bis b; Knicke und Wurzelstellen fängt die Halbierung ab (die Stufen der Box sind Stückgrenzen). */
export function integral(f, a, b, tol = 1e-8, tiefe = 0) {
  const [v, fehler] = gk15(f, a, b);
  if (fehler <= Math.max(tol, 1e-13 * Math.abs(v)) || tiefe >= 40) return v;
  const m = (a + b) / 2;
  return integral(f, a, m, tol, tiefe + 1) + integral(f, m, b, tol, tiefe + 1);
}

// ── Box-Geometrie (rein) ────────────────────────────────────────────────────────────────────────────────────────
// Z oben, Grundfläche mittig um den Ursprung, unten Z = 0. B, T, H außen; w Wand, b Boden, R Eckradius außen.
// Stapelrand: Fuß 0…f um c = w + s eingezogen (s Spiel je Seite), 45° zurück auf die volle Breite bis f + c; innen
// eine 45°-Fase k = w/2 an der Oberkante (Aufnahme). Die obere Box sitzt mit ihrem Übergang auf dieser Fase:
// Überdeckung ü = f + s + k, Stapelschritt H − ü. Der Hohlraum folgt dem Fuß (um c + w eingezogen) und läuft
// (√2 − 1)·w höher als außen auf die volle Breite, damit auch die schräge Wand w dick ist.

/**
 * Überdeckung beim Stapeln (Wand w, Spiel s): mindestens Spiel + Fase der Aufnahme (w/2) + Fase unten. Der senkrechte
 * Teil des Fußes (f − Fase unten) ist 0 – dann laufen Fase unten und Übergang in einer Schräge – oder mindestens RAST;
 * dazwischen rastet er auf den näheren Wert. Liefert { ueb, f, angehoben }.
 */
export function stapelUeberdeckung(ueb, w, s) {
  const k = w / 2;
  let f = ueb - s - k;
  const angehoben = f < FASE_UNTEN - 1e-9;
  if (f < FASE_UNTEN + RAST - 1e-9) f = f - FASE_UNTEN < RAST / 2 ? FASE_UNTEN : FASE_UNTEN + RAST;
  return { ueb: f + s + k, f, angehoben };
}

/**
 * Höchste Fächerzahl auf der lichten Weite l (oben gemessen, Trennwand t): jedes Fach mindestens FACH_MIN breit – auch
 * am Boden, wo der Hohlraum je Seite um `unten` eingezogen ist und die beiden Fächer am Rand um so viel schmaler sind.
 */
export const fachGrenze = (l, t, unten = 0) => Math.max(1, Math.floor((l + t) / (FACH_MIN + unten + t) + 1e-9));
/** Einzug des Hohlraums am Boden je Seite: der Fußraum bzw. der Rest der Schräge, der auf dem Boden beginnt. */
export const bodenEinzug = (g) => (g.kav.fc ? g.fuss.c : g.kav.cs);

// Kante einer Öffnung (Halbmaß h): liegt eine Trennwand-Fläche näher als RAST daran, kommt die Kante auf die Fläche
function kanteRasten(h, xs, t) {
  for (const x of xs) for (const fl of [Math.abs(x - t / 2), Math.abs(x + t / 2)]) if (Math.abs(fl - h) < RAST) return fl;
  return h;
}

/**
 * Maße und Höhen einer Box (rein, ohne Kern). o: { B, T, H, w, b, R, gridfinity, stapeln, aufnahme, schiebe,
 * ueberdeckung, spiel, faecherX, faecherY, trennwand, griff, front (Anteil der Höhe oder null), etikett, hoeheFest,
 * hoeheInnen }. Klemmt mit Hinweis; wirft PlanFehler (feld breite, tiefe, hoehe oder deckel), wenn es nicht geht – mit
 * hoeheFest auch bei zu kleiner Höhe. gridfinity: B und T kommen aus dem Raster (stapelboxAussen), der Eckradius richtet
 * sich nach den Ecken der Zellen. hoeheInnen: der Hinweis zur Höhe nennt die Höhe ab Boden (Maß innen).
 */
export function boxGeometrie(o) {
  const hinweise = [];
  const { B, T, w } = o;
  const s = o.spiel;
  const fuss = !!o.stapeln, schiebe = !!o.schiebe, aufnahme = !!o.aufnahme && !schiebe;
  const c = fuss ? w + s : 0, gS = s + SCHIEBE.fuehrung;
  let R = o.R;
  // Gridfinity: die engste Stelle des Hohlraums (um den Fuß bzw. die Leisten eingezogen) ist höchstens RASTER_ECKE rund.
  // Die Stufen des Hohlraums sind konzentrisch (oder scharf), außen ist der Radius also um Wand + Einzug größer; mehr
  // machte die Ecken enger als die Seiten. Die Grenze liegt immer unter der halben Seite (21 · n + 0,5 + Wand + Einzug)
  const rasterR = o.gridfinity ? w + Math.max(c, schiebe ? gS : 0) + RASTER_ECKE : Infinity;
  if (R > rasterR + 1e-9) {
    R = Math.floor(rasterR * 20 + 1e-6) / 20;
    hinweise.push(`Eckradius auf ${mm(R)} mm begrenzt (Gridfinity: an der engsten Stelle innen höchstens ${mm(RASTER_ECKE)} mm, sonst stoßen Behälter an den Ecken an)`);
  }
  const halb = Math.min(B, T) / 2;
  if (R > halb - 0.5) {
    R = Math.max(0, Math.floor((halb - 0.5) * 20) / 20);
    hinweise.push(`Eckradius auf ${mm(R)} mm begrenzt (halbe Seite)`);
  }
  if (R > 0 && R < RADIUS_MIN) {
    R = 0;
    hinweise.push(`Eckradius unter ${mm(RADIUS_MIN)} mm: scharfe Ecken`);
  }
  if (fuss || aufnahme) {
    // Gestapelt liegt der 45°-Übergang einer Box in der Aufnahme der nächsten. Fuß, Fußraum und beide Übergänge sind nur
    // dann überall w dick, wenn alle konzentrisch sind: der Hohlraum-Radius R − w trägt die Fase Wand + Spiel, also
    // R ≥ 2 · Wand + Spiel + 0,3 – oder alles scharf. Dazwischen säße „scharf ∩ rund“ an den Ecken nicht auf, und die
    // Wand würde dort dünner.
    const minR = 2 * w + s + RADIUS_MIN;
    if (R > 0 && R < minR - 1e-9) {
      const rund = Math.ceil(minR * 20 - 1e-6) / 20;
      const zuRund = rund > rasterR + 1e-9; // Gridfinity (Auflagedeckel ohne Fuß, dicke Wand): über der Grenze der Ecken
      R = rund <= halb - 0.5 && !zuRund ? rund : 0;
      hinweise.push(`Eckradius ${R > 0 ? `auf ${mm(R)} mm angehoben` : "scharf"} – mit Stapelrand 0 oder mindestens 2 × Wand + Spiel + ${mm(RADIUS_MIN)} mm (Wand an den Ecken gleich dick)${zuRund ? " – für Gridfinity-Behälter wäre das zu rund" : ""}`);
    }
  } else if (R > w + 1e-9 && R < w + RADIUS_MIN - 1e-9) {
    // Außen rund, innen schon scharf (R − w < 0,3): die Ecke wäre dünner als die Wand. Bis Wand bleibt sie dick genug,
    // ab Wand + 0,3 ist sie konzentrisch (halbe Seite − 0,5 ≥ 9,5 mm, mehr als Wand + 0,35)
    R = Math.ceil((w + RADIUS_MIN) * 20 - 1e-6) / 20;
    hinweise.push(`Eckradius auf ${mm(R)} mm angehoben – bis Wand oder mindestens Wand + ${mm(RADIUS_MIN)} mm (Wand an den Ecken gleich dick)`);
  }
  if (fuss && schiebe) hinweise.push("Schiebedeckel: oben keine Stapelaufnahme – die nächste Box steht ohne Führung auf dem Rand, nicht auf dem Deckel");
  const k = w / 2; // Aufnahme-Fase, auch die der Box darunter (gleiche Wand)
  let ueb = o.ueberdeckung, fStapel = 0;
  if (fuss || aufnahme) {
    const u = stapelUeberdeckung(o.ueberdeckung, w, s);
    if (u.angehoben) hinweise.push(`Überdeckung auf ${mm(u.ueb)} mm angehoben (Spiel + Fase der Aufnahme + Fase unten)`);
    ueb = u.ueb;
    fStapel = u.f;
  }
  if (B - 2 * (w + c) < INNEN_MIN - 1e-9) throw new PlanFehler(`Zu schmal: innen am Boden ${mm(B - 2 * (w + c))} mm, mindestens ${INNEN_MIN} mm`, "breite");
  if (T - 2 * (w + c) < INNEN_MIN - 1e-9) throw new PlanFehler(`Zu kurz: innen am Boden ${mm(T - 2 * (w + c))} mm, mindestens ${INNEN_MIN} mm`, "tiefe");
  const Ri = R - w >= RADIUS_MIN - 1e-9 ? R - w : 0;
  const f = fuss ? fStapel : 0;
  const zt = f + (Math.SQRT2 - 1) * w;
  let b = o.b, fc = null, zs = b, cs = 0;
  if (fuss) {
    if (zt >= b + RAST - 1e-9) {
      fc = { r: fasenArt(Ri, c) === "rund" ? Ri - c : 0 };
      zs = zt;
      cs = c;
    } else if (zt > b) {
      // Ein Fußraum unter RAST wäre ein Splitter: der Boden reicht bis zum Übergang (um weniger als RAST dicker)
      b = zt;
      zs = zt;
      cs = c;
    } else {
      // Der Boden reicht schon in den Übergang: der Hohlraum beginnt auf dem Boden mit dem Rest der Schräge
      cs = c - (b - zt);
      if (cs < RAST) cs = 0;
    }
  }
  const zInnen = zs + cs, zAussen = fuss ? f + c : FASE_UNTEN, zWand = Math.max(zInnen, zAussen); // darüber: gerade Wand
  const tD = Math.max(SCHIEBE.deckelMin, b), eL = tD / 2;
  const hMin = Math.max(
    fuss ? f + c + 0.5 : FASE_UNTEN + 0.5,
    b + (aufnahme ? k : 0) + 1,
    zs + cs + 0.5 + (aufnahme ? k / 2 : 0),
    aufnahme ? ueb + zInnen + Math.max(s, 0.2) : 0, // der Fuß der oberen Box bleibt über dem Übergang der unteren
    schiebe ? zInnen + 1 + 2 * gS + eL + s + SCHIEBE.lippe : 0,
  );
  let H = o.H;
  if (H < hMin - 1e-9) {
    if (o.hoeheFest) throw new PlanFehler(`Zu niedrig: mindestens ${mm(hMin)} mm`, "hoehe");
    H = Math.ceil(hMin * 20 - 1e-6) / 20;
    const grund = schiebe ? "Schiebedeckel" : aufnahme ? "Stapelrand" : "Wand und Boden";
    hinweise.push(o.hoeheInnen ? `Höhe innen auf ${mm(H - o.b)} mm angehoben (${grund})` : `Höhe auf ${mm(H)} mm angehoben (${grund})`);
  }

  // Schiebedeckel: unten eine Leiste (Oberkante zL, 45° darunter), oben eine Lippe (Unterseite 45° ab zU) – beide
  // innen auf der Wand, die Wand bleibt ganz; vorn ist die Box über zL offen, bis hinter die Ecken und die Innenkante
  // der Lippe (sonst bliebe vorn ein freitragender Riegel stehen). Der Deckel ist um das Spiel kleiner als die Nut; an
  // den Ecken nie scharf, wenn die Nut rund ist (Radius ≥ 0,3 ≤ Nutradius: die Ecke bleibt im Nutbogen)
  let schiebeGeo = null;
  if (schiebe) {
    const yRand = Math.max(R, w + gS);
    if (T / 2 - yRand < 5) throw new PlanFehler("Schiebedeckel braucht gerade Seitenwände – kleinerer Eckradius oder tiefere Box", "deckel");
    const zL = H - SCHIEBE.lippe - gS - eL - s;
    schiebeGeo = {
      zL,
      zU: zL + eL + s,
      g: gS,
      yc: -T / 2 + yRand + 0.5,
      deckel: { a: B / 2 - w - s, b: T / 2 - w - s, r: Ri > 0 ? Math.max(Ri - s, RADIUS_MIN) : 0, dicke: tD, fase: tD - eL },
    };
  }

  let faecher = null;
  if (o.faecherX > 1 || o.faecherY > 1) {
    const t = o.trennwand, wi = B - 2 * w, ti = T - 2 * w;
    // Am Boden ist der Hohlraum je Seite eingezogen (Fußraum bzw. Rest der Schräge auf dem Boden): die Fächer am Rand
    // sind dort um diesen Einzug schmaler als oben. Die Grenze zählt ihn mit – jedes Fach ist auch am Boden FACH_MIN
    // breit, und keine Trennwand steht näher als FACH_MIN an der Wand des Fußraums (kein Splitter dazwischen)
    const unten = fc ? c : cs;
    const nx = Math.min(o.faecherX, fachGrenze(wi, t, unten)), ny = Math.min(o.faecherY, fachGrenze(ti, t, unten));
    if (nx < o.faecherX) hinweise.push(`Fächer X auf ${nx} begrenzt (Fach ≥ ${FACH_MIN} mm)`);
    if (ny < o.faecherY) hinweise.push(`Fächer Y auf ${ny} begrenzt (Fach ≥ ${FACH_MIN} mm)`);
    // Trennwände bis knapp unter die Stapelaufnahme (bzw. die Leiste des Schiebedeckels)
    const z1 = schiebeGeo ? schiebeGeo.zL - schiebeGeo.g - 0.5 : aufnahme ? H - ueb - 0.5 : H - 0.5;
    if (z1 < b + 2) hinweise.push("Fächer entfallen: Box zu niedrig für Trennwände");
    else if (nx > 1 || ny > 1) {
      const fw = (wi - (nx - 1) * t) / nx, fd = (ti - (ny - 1) * t) / ny;
      faecher = {
        nx, ny, t, z1, fw, fd,
        xs: Array.from({ length: nx - 1 }, (_, i) => -wi / 2 + (i + 1) * fw + (i + 0.5) * t),
        ys: Array.from({ length: ny - 1 }, (_, j) => -ti / 2 + (j + 1) * fd + (j + 0.5) * t),
      };
    }
  }

  // Sichtöffnung: Vorderwand bis zo abgesenkt, U mit gerundeten Ecken im geraden Teil der Vorderwand. Kanten, die
  // näher als RAST an einer Trennwand liegen (seitlich an ihrer Fläche, unten an ihrer Oberkante), rasten darauf ein
  let front = null;
  if (o.front !== null && o.front !== undefined) {
    if (schiebe) hinweise.push("Sichtöffnung entfällt mit Schiebedeckel (die Vorderwand ist schon offen)");
    else {
      const xGerade = B / 2 - Math.max(R, w) - w;
      const zMin = zWand + 2, zMax = H - (aufnahme ? k : 0) - 5;
      if (xGerade < 5 || zMax < zMin) hinweise.push("Sichtöffnung entfällt: Vorderwand zu klein");
      else {
        const xo = faecher ? kanteRasten(xGerade, faecher.xs, faecher.t) : xGerade;
        let zo = o.front * H, grund = "";
        if (zo < zMin) {
          zo = zMin;
          grund = "angehoben (über Boden und Fuß)";
        } else if (zo > zMax) {
          zo = zMax;
          grund = "begrenzt (Öffnung mindestens 5 mm)";
        }
        if (faecher?.xs.length && Math.abs(zo - faecher.z1) < RAST) zo = faecher.z1; // nur Trennwände in X stoßen an die Vorderwand
        if (grund) hinweise.push(`Vorderwand auf ${mm(zo)} mm ${grund}`);
        const ro = Math.min(8, xo / 2, (H - zo) / 2);
        front = { xo, zo, ro: ro >= RADIUS_MIN ? ro : 0 };
      }
    }
  }

  // Grifflöcher in den Schmalseiten: unten gerade, 45°-Dach bis zu einer kurzen Brücke, unter der Stapelzone; die
  // Seitenkanten rasten auf Trennwände ein, die an die Lochwand stoßen (wie bei der Sichtöffnung)
  let griff = null;
  if (o.griff) {
    const achse = T <= B ? "x" : "y";
    const L = achse === "x" ? T : B;
    const breit = L / 2 - Math.max(R, w) - w;
    const oben = schiebeGeo ? schiebeGeo.zL - schiebeGeo.g - 2 : aufnahme ? H - Math.max(ueb + 1, GRIFF.rand) : H - GRIFF.rand;
    const frei = oben - (zWand + 2);
    const hoch = frei - GRIFF.seiteMin;
    let hb = Math.min(40, 0.25 * L, breit, hoch >= 7.5 ? hoch + GRIFF.dach : hoch / 0.6);
    if (!(hb >= 8)) hinweise.push("Grifflöcher entfallen: Wand zu kurz oder Box zu niedrig");
    else {
      if (faecher) hb = kanteRasten(hb, achse === "x" ? faecher.ys : faecher.xs, faecher.t);
      const ht = Math.min(GRIFF.dach, 0.4 * hb);
      const hv = Math.min(GRIFF.seite, frei - (hb - ht));
      const z2 = oben, z1 = z2 - (hb - ht), zb = z1 - hv;
      let waende = achse === "x" ? ["rechts", "links"] : ["hinten", "vorn"];
      if (achse === "y" && front) {
        waende = ["hinten"];
        hinweise.push("Griffloch vorn entfällt – die Sichtöffnung ist der Griff");
      }
      griff = { achse, hb, ht, zb, z1, z2, waende };
    }
  }

  // Etikettfeld: erhabener Rahmen vorn, Unterseiten 45°, mittig in der freien Vorderwand
  let etikett = null;
  if (o.etikett) {
    const we = Math.min(2 * (B / 2 - Math.max(R, w) - w), Math.min(90, Math.max(30, 0.5 * B)));
    const zLo = zAussen + 1.5;
    let zHi = H - 2;
    if (front) zHi = Math.min(zHi, front.zo - 2);
    if (schiebeGeo) zHi = Math.min(zHi, schiebeGeo.zL - 2);
    if (griff && griff.waende.includes("vorn")) zHi = Math.min(zHi, griff.zb - 2);
    const he = Math.min(Math.max(12, Math.min(28, 0.35 * we)), zHi - zLo);
    if (!(we >= 20 && he >= 8)) hinweise.push("Etikettfeld entfällt: Vorderwand zu klein");
    else {
      const z0 = zLo + (zHi - zLo - he) / 2;
      etikett = { breite: we, hoehe: he, z0, z1: z0 + he, tiefe: ETIKETT.tiefe, steg: ETIKETT.steg, grund: ETIKETT.grund, einbettung: w / 2 };
    }
  }

  const geo = {
    B, T, H, w, b, R, Ri, spiel: s, ueb: fuss || aufnahme ? ueb : 0,
    fuss: fuss ? { f, c, Rf: fasenArt(R, c) === "rund" ? R - c : 0 } : null,
    // Aufnahme: Rundquader um k größer als der Hauptraum, unten um k gefast – bei scharfem Hohlraum ebenfalls scharf
    aufnahme: aufnahme ? { k, r: Ri > 0 ? Ri + k : 0 } : null,
    kav: { fc, zs, cs },
    faecher, griff, front, etikett, schiebe: schiebeGeo,
  };
  return { geo, hinweise, hMin };
}

/** Außenumriss in der Höhe z. */
export function aussenBei(g, z) {
  const P = g.B / 2, Q = g.T / 2;
  if (g.fuss) {
    const { f, c, Rf } = g.fuss;
    if (z < f) return versetzt(P - c, Q - c, Rf, FASE_UNTEN, Math.max(0, FASE_UNTEN - z));
    if (z < f + c) return versetzt(P, Q, g.R, c, c - (z - f));
    return { a: P, b: Q, r: g.R };
  }
  return versetzt(P, Q, g.R, FASE_UNTEN, Math.max(0, FASE_UNTEN - z));
}
/** Umriss des Hohlraums in der Höhe z (null unter dem Boden). */
export function hohlBei(g, z) {
  if (z < g.b) return null;
  const P = g.B / 2 - g.w, Q = g.T / 2 - g.w, Ri = g.Ri, sch = g.schiebe;
  if (sch) {
    if (z >= sch.zU) return versetzt(P, Q, Ri, sch.g, Math.min(sch.g, z - sch.zU));
    if (z >= sch.zL) return { a: P, b: Q, r: Ri };
    if (z >= sch.zL - sch.g) return versetzt(P, Q, Ri, sch.g, z - (sch.zL - sch.g));
  }
  if (g.aufnahme && z >= g.H - g.aufnahme.k) {
    const k = g.aufnahme.k;
    return versetzt(P + k, Q + k, g.aufnahme.r, k, k - (z - (g.H - k)));
  }
  const kv = g.kav;
  if (kv.fc && z < kv.zs) return { a: P - g.fuss.c, b: Q - g.fuss.c, r: kv.fc.r };
  if (kv.cs > 0 && z < kv.zs + kv.cs) return versetzt(P, Q, Ri, kv.cs, kv.cs - (z - kv.zs));
  return { a: P, b: Q, r: Ri };
}

function stegFlaeche(ho, fa) {
  const h = fa.t / 2;
  let a = 0;
  for (const x of fa.xs) a += umrissImRechteck(ho, x - h, x + h);
  for (const y of fa.ys) a += umrissImRechteck(ho, -Infinity, Infinity, y - h, y + h);
  for (const x of fa.xs) for (const y of fa.ys) a -= umrissImRechteck(ho, x - h, x + h, y - h, y + h);
  return a;
}
/** Breite eines Grifflochs in der Höhe z. */
export function griffBreite(gr, z) {
  if (z < gr.zb || z > gr.z2) return 0;
  return z <= gr.z1 ? 2 * gr.hb : 2 * (gr.hb - (z - gr.z1));
}
/** Breite der Sichtöffnung in der Höhe z. */
export function frontBreite(fr, z) {
  if (z < fr.zo) return 0;
  if (z >= fr.zo + fr.ro) return 2 * fr.xo;
  const d = fr.zo + fr.ro - z;
  return 2 * (fr.xo - fr.ro + Math.sqrt(Math.max(0, fr.ro * fr.ro - d * d)));
}
// Querschnitt des Etikettrahmens vor der Wand: Rahmen (unten 45°) minus Fenster (oben 45°)
function etikettFlaeche(e, z) {
  if (z < e.z0 || z > e.z1) return 0;
  const p = Math.min(e.tiefe, z - e.z0);
  const zw0 = e.z0 + e.steg, zw1 = e.z1 - e.steg, t = e.tiefe - e.grund;
  let weg = 0;
  if (z >= zw0 && z <= zw1) weg = t;
  else if (z > zw1 && z < zw1 + t) weg = t - (z - zw1);
  return e.breite * p - (e.breite - 2 * e.steg) * weg;
}
const vorderwand = (g, z) => (g.aufnahme && z > g.H - g.aufnahme.k ? g.w - (z - (g.H - g.aufnahme.k)) : g.w);

/** Querschnittsfläche der fertigen Box in der Höhe z (mm²) – dieselben Umrisse, die boxBauen baut. */
export function querschnitt(g, z) {
  if (!(z >= 0 && z <= g.H)) return 0;
  const au = aussenBei(g, z);
  let a = umrissFlaeche(au);
  const ho = hohlBei(g, z);
  if (ho) {
    a -= umrissFlaeche(ho);
    if (g.faecher && z <= g.faecher.z1) a += stegFlaeche(ho, g.faecher);
  }
  if (g.griff) a -= griffBreite(g.griff, z) * g.w * g.griff.waende.length;
  if (g.front) a -= frontBreite(g.front, z) * vorderwand(g, z);
  if (g.schiebe && z >= g.schiebe.zL) {
    const y = g.schiebe.yc;
    a -= umrissImRechteck(au, -Infinity, Infinity, -Infinity, y) - (ho ? umrissImRechteck(ho, -Infinity, Infinity, -Infinity, y) : 0);
  }
  if (g.etikett) a += etikettFlaeche(g.etikett, z);
  return a;
}

// Höhen, an denen sich der Querschnitt sprunghaft oder im Gesetz ändert (Stückgrenzen der Integration)
function zStufen(g) {
  const z = [0, g.H, FASE_UNTEN, g.b, g.kav.zs, g.kav.zs + g.kav.cs];
  if (g.fuss) z.push(g.fuss.f, g.fuss.f + g.fuss.c);
  if (g.aufnahme) z.push(g.H - g.aufnahme.k);
  if (g.schiebe) z.push(g.schiebe.zL - g.schiebe.g, g.schiebe.zL, g.schiebe.zU, g.schiebe.zU + g.schiebe.g);
  if (g.faecher) z.push(g.faecher.z1);
  if (g.griff) z.push(g.griff.zb, g.griff.z1, g.griff.z2);
  if (g.front) z.push(g.front.zo, g.front.zo + g.front.ro);
  if (g.etikett) {
    const e = g.etikett;
    z.push(e.z0, e.z0 + e.tiefe, e.z0 + e.steg, e.z1 - e.steg, e.z1 - e.steg + e.tiefe - e.grund, e.z1);
  }
  return [...new Set(z.filter((x) => x >= 0 && x <= g.H))].sort((x, y) => x - y);
}
function stueckweise(f, z) {
  let v = 0;
  for (let i = 1; i < z.length; i++) if (z[i] - z[i - 1] > 1e-12) v += integral(f, z[i - 1], z[i]);
  return v;
}
/** Volumen der fertigen Box (mm³). */
export const boxVolumen = (g) => stueckweise((z) => querschnitt(g, z), zStufen(g));
/** Hohlraum vom Boden bis zur Oberkante (mm³) – ohne Fächer, für den Füllgrad. */
export const innenVolumen = (g) =>
  stueckweise(
    (z) => {
      const ho = hohlBei(g, z);
      return ho ? umrissFlaeche(ho) : 0;
    },
    zStufen(g).filter((z) => z >= g.b),
  );
/** Was eine gestapelte Box mit Fuß und Übergang im Innenraum der unteren belegt (0 … Überdeckung, mm³). */
export const fussVolumen = (g) =>
  g.fuss && g.ueb > 0
    ? stueckweise((z) => umrissFlaeche(aussenBei(g, z)), [...new Set([0, FASE_UNTEN, g.fuss.f, Math.min(g.fuss.f + g.fuss.c, g.ueb), g.ueb])].filter((z) => z <= g.ueb).sort((x, y) => x - y))
    : 0;
/** Volumen des Schiebedeckels (Platte, Oberkante 45° gefast). */
export function schiebeDeckelVolumen(d) {
  const e0 = d.dicke - d.fase;
  return e0 * umrissFlaeche({ a: d.a, b: d.b, r: d.r }) + integral((z) => umrissFlaeche(versetzt(d.a, d.b, d.r, d.fase, z - e0)), e0, d.dicke);
}
/** Hülle der Box im eigenen System (das Etikett steht vorn um seine Tiefe vor). */
export const boxHuelle = (g) => ({ min: [-g.B / 2, -g.T / 2 - (g.etikett ? g.etikett.tiefe : 0), 0], max: [g.B / 2, g.T / 2, g.H] });

// ── Pläne der Erzeuger ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Engste lichte Weite gegenüber der Wand, je Seite eingezogen: mit Stapelrand am Boden um den Fuß (Wand + Spiel), mit
 * Schiebedeckel oben um die Leisten (Spiel + Führung) – das Größere zählt. { ein, wo }
 */
export function engsterEinzug(p) {
  const c = p.stapeln === "rand" ? p.wand + p.spiel : 0;
  const g = p.deckel === "schiebe" ? p.spiel + SCHIEBE.fuehrung : 0;
  return { ein: Math.max(c, g), wo: g > c ? "zwischen den Leisten" : "am Boden" };
}

/**
 * Außenmaß aus Maß (außen/innen) und Raster. Innen = lichte Weite an der engsten Stelle (am Boden, mit Stapelrand über
 * dem Fuß, mit Schiebedeckel zwischen den Leisten) – im Gridfinity-Raster 42 · n + 1, damit Behälter senkrecht
 * hineingehen; Höhe ab Boden.
 */
export function stapelboxAussen(p) {
  const rand = 2 * (p.wand + engsterEinzug(p).ein);
  let B = p.breite, T = p.tiefe;
  if (p.raster === "gridfinity") {
    B = RASTER * p.zellenX + 1 + rand;
    T = RASTER * p.zellenY + 1 + rand;
  } else if (p.mass === "innen") {
    B = p.breite + rand;
    T = p.tiefe + rand;
  }
  return { B, T, H: p.mass === "innen" ? p.hoehe + p.boden : p.hoehe };
}

const ausFehler = (e, felder) => {
  if (e instanceof PlanFehler) return { ok: false, fehler: e.message, ...(e.feld && { feld: felder[e.feld] ?? e.feld }) };
  throw e;
};
const huelleIn = (h, d) => ({ min: [h.min[0] + d[0], h.min[1] + d[1], h.min[2] + d[2]], max: [h.max[0] + d[0], h.max[1] + d[1], h.max[2] + d[2]] });
// Sollwerte eines Plans: neue Objekte, Volumen und Welthülle aller Teile
function sollVon(teile) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let volumen = 0;
  for (const t of teile) {
    volumen += t.volumen;
    const h = huelleIn(t.huelle, t.versatz);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], h.min[i]);
      max[i] = Math.max(max[i], h.max[i]);
    }
  }
  return { neu: teile.length, volumen, min, max };
}

// In der 45°-Fase der Stapelaufnahme läuft die Wand oben aus: an der Oberkante bleibt Wand − Fase stehen (halbe Wand)
const wandOben = (g) => `Wand an der Oberkante ${mm(g.w - g.aufnahme.k)} mm`;
function stapelInfo(g) {
  if (g.fuss && g.aufnahme) return `Stapelschritt ${mm(g.H - g.ueb)} mm · Überdeckung ${mm(g.ueb)} · Spiel ${mm(g.spiel)} je Seite · ${wandOben(g)}`;
  if (g.fuss) return `Fuß greift ${mm(g.ueb)} mm in Boxen mit Stapelrand · oben Schiebedeckel statt Aufnahme`;
  if (g.aufnahme) return `ohne Fuß · oben die Aufnahme für den Deckel (${mm(g.ueb)} mm tief) · ${wandOben(g)}`;
  return "ohne Stapelrand";
}
function ausstattungInfo(g) {
  const z = [];
  if (g.faecher) {
    // Am Boden sind die Fächer am Rand um den Einzug des Fußraums schmaler (ein einzelnes Fach an beiden Seiten)
    const fa = g.faecher, u = bodenEinzug(g);
    const boden = u > 0 ? ` (Randfächer am Boden ${masz(fa.fw - (fa.nx > 1 ? 1 : 2) * u, fa.fd - (fa.ny > 1 ? 1 : 2) * u)})` : "";
    z.push({ name: "Fächer", wert: `${fa.nx} × ${fa.ny} à ${masz(fa.fw, fa.fd)} mm${boden}, Trennwand ${mm(fa.t)} bis ${mm(fa.z1)} mm` });
  }
  if (g.griff) z.push({ name: "Grifflöcher", wert: `${g.griff.waende.join(" und ")}: ${masz(2 * g.griff.hb, g.griff.z2 - g.griff.zb)} mm, Dach 45°, Oberkante ${mm(g.griff.z2)} mm` });
  if (g.front) z.push({ name: "Sichtöffnung", wert: `${mm(2 * g.front.xo)} mm breit, Vorderwand ${mm(g.front.zo)} mm hoch` });
  if (g.etikett) z.push({ name: "Etikettfeld", wert: `${masz(g.etikett.breite - 2 * g.etikett.steg, g.etikett.hoehe - 2 * g.etikett.steg)} mm im Rahmen ${masz(g.etikett.breite, g.etikett.hoehe)} mm` });
  return z;
}
const innenText = (g) => {
  const c = g.fuss ? g.fuss.c : 0;
  const z = [`${masz(g.B - 2 * (g.w + c), g.T - 2 * (g.w + c), g.H - g.b)} mm${g.fuss || g.schiebe ? " am Boden" : ""}`];
  if (g.fuss) z.push(`oben ${masz(g.B - 2 * g.w, g.T - 2 * g.w)}`);
  if (g.schiebe) z.push(`zwischen den Leisten ${masz(g.B - 2 * (g.w + g.schiebe.g), g.T - 2 * (g.w + g.schiebe.g))}`);
  return z.join(" · ");
};
const umrissVon = (g) => ({ breite: g.B, tiefe: g.T, radius: g.R, hoehe: g.H });
export const boxName = (g) => `${masz(g.B, g.T, g.H)}`.replaceAll(" ", "");

// Vorschau-Budget: automatisch der volle Körper nur bis 16 Fächer; darüber zeigt die Vorschau den Umriss, bis der
// Nutzer V drückt. Gemessen (nativ/WASM über die Zelle): Vorgabe 0,26/0,29 s, 4 × 4 Fächer mit Griff,
// Sichtöffnung und Etikett 0,49/0,5 s, 6 × 6 0,7 s, 8 × 8 1,1/1,0 s, 10 × 10 1,9/1,4 s
export const VORSCHAU_FAECHER = 16;
const imBudget = (g) => (g.faecher ? g.faecher.nx * g.faecher.ny : 1) <= VORSCHAU_FAECHER;

// Werte der Stapelbox → Eingabe für boxGeometrie (Plan und Dialog rechnen mit derselben Box)
function boxEingabe(p) {
  const { B, T, H } = stapelboxAussen(p);
  return {
    B, T, H, w: p.wand, b: p.boden, R: p.radius, gridfinity: p.raster === "gridfinity", stapeln: p.stapeln === "rand", aufnahme: p.stapeln === "rand" || p.deckel === "auflage",
    schiebe: p.deckel === "schiebe", ueberdeckung: p.ueberdeckung, spiel: p.spiel, faecherX: p.faecherX, faecherY: p.faecherY, trennwand: p.trennwand, griff: p.griff === "loch",
    front: p.front === "offen" ? p.oeffnung : null, etikett: p.etikett === "feld", hoeheInnen: p.mass === "innen",
  };
}

/** Plan der Stapelbox: { ok, plan, info, hinweise } oder { ok: false, fehler, feld }. */
export function stapelboxPlanen(eingabe) {
  let gf = false;
  try {
    const p = lesen(eingabe, STAPELBOX_VORGABEN);
    gf = p.raster === "gridfinity";
    const { geo: g, hinweise } = boxGeometrie(boxEingabe(p));
    let deckel = null;
    if (p.deckel === "auflage") {
      let d;
      try {
        // Der Auflagedeckel ist die flachste stapelbare Box: Fuß unten, Boden, oben die Aufnahme
        d = boxGeometrie({ B: g.B, T: g.T, H: 0, w: g.w, b: g.b, R: g.R, stapeln: true, aufnahme: true, schiebe: false, ueberdeckung: g.ueb, spiel: g.spiel, faecherX: 1, faecherY: 1, trennwand: 1, griff: false, front: null, etikett: false }).geo;
      } catch (e) {
        if (e instanceof PlanFehler) throw new PlanFehler(`Auflagedeckel: ${e.message}`, e.feld);
        throw e;
      }
      deckel = { art: "auflage", geo: d, volumen: boxVolumen(d), huelle: boxHuelle(d), breite: d.B, umriss: umrissVon(d) };
    } else if (p.deckel === "schiebe") {
      const pl = g.schiebe.deckel;
      deckel = { art: "schiebe", platte: pl, volumen: schiebeDeckelVolumen(pl), huelle: { min: [-pl.a, -pl.b, 0], max: [pl.a, pl.b, pl.dicke] }, breite: 2 * pl.a, umriss: { breite: 2 * pl.a, tiefe: 2 * pl.b, radius: pl.r, hoehe: pl.dicke } };
    }
    const vBox = boxVolumen(g);
    const gesamt = g.B + (deckel ? DECKEL_ABSTAND + deckel.breite : 0);
    const name = `Stapelbox ${boxName(g)}`;
    const teile = [{ rolle: "box", name, bau: "box", versatz: [-gesamt / 2 + g.B / 2, 0, 0], huelle: boxHuelle(g), volumen: vBox }];
    if (deckel) {
      const dn = deckel.art === "auflage" ? `Auflagedeckel ${masz(g.B, g.T).replaceAll(" ", "")}` : `Schiebedeckel ${masz(2 * deckel.platte.a, 2 * deckel.platte.b).replaceAll(" ", "")}`;
      teile.push({ rolle: "deckel", name: dn, bau: "deckel", versatz: [gesamt / 2 - deckel.breite / 2, 0, 0], huelle: deckel.huelle, volumen: deckel.volumen });
    }
    const info = [
      { name: "Außen", wert: `${masz(g.B, g.T, g.H)} mm${g.etikett ? ` (+ ${mm(g.etikett.tiefe)} Etikettrahmen vorn)` : ""}` },
      { name: "Innen", wert: innenText(g) },
    ];
    if (gf) info.push({ name: "Gridfinity", wert: `${p.zellenX} × ${p.zellenY} Zellen: innen ${engsterEinzug(p).wo} ${masz(RASTER * p.zellenX + 1, RASTER * p.zellenY + 1)} mm` });
    info.push({ name: "Stapeln", wert: stapelInfo(g) }, ...ausstattungInfo(g));
    if (deckel?.art === "auflage") info.push({ name: "Deckel", wert: `Auflagedeckel ${masz(deckel.geo.B, deckel.geo.T, deckel.geo.H)} mm, selbst stapelbar` });
    if (deckel?.art === "schiebe")
      info.push({ name: "Deckel", wert: `Schiebedeckel ${masz(2 * deckel.platte.a, 2 * deckel.platte.b, deckel.platte.dicke)} mm, von vorn unter die Leisten (Oberkante Leiste ${mm(g.schiebe.zL)} mm)` });
    info.push({ name: "Volumen", wert: `Box ${cm3(vBox)} cm³ ≈ ${gramm(vBox)} g PLA${deckel ? ` · Deckel ${cm3(deckel.volumen)} cm³ ≈ ${gramm(deckel.volumen)} g` : ""}` });
    for (const h of hinweise) info.push({ name: "Hinweis", wert: h });
    const plan = {
      art: "stapelbox",
      box: g,
      deckel: deckel && (deckel.art === "auflage" ? { art: "auflage", geo: deckel.geo } : { art: "schiebe", platte: deckel.platte }),
      teile: teile.map((t) => ({ rolle: t.rolle, name: t.name, bau: t.bau, anordnung: verschiebung(t.versatz) })),
      umriss: [umrissVon(g), ...(deckel ? [deckel.umriss] : [])],
      soll: sollVon(teile),
      auto: imBudget(g),
    };
    return { ok: true, plan, info: info.slice(0, 20), hinweise };
  } catch (e) {
    return ausFehler(e, gf ? { breite: "zellenX", tiefe: "zellenY" } : {});
  }
}

/** Plan des Einsatzes: gleiche Boxen nx × ny × nz für ein Fach (Innenmaß), Luft gesamt je Richtung. */
export function einsatzPlanen(eingabe) {
  // Die Box-Maße folgen aus Fach und Teilung: zu schmal → nx, zu kurz → ny, zu niedrig → nz – steht die Teilung schon
  // auf 1, liegt es am Fach
  let felder = { breite: "nx", tiefe: "ny", hoehe: "nz" };
  try {
    const p = lesen(eingabe, EINSATZ_VORGABEN);
    felder = { breite: p.nx > 1 ? "nx" : "fachBreite", tiefe: p.ny > 1 ? "ny" : "fachTiefe", hoehe: p.nz > 1 ? "nz" : "fachHoehe" };
    const stapeln = p.nz > 1;
    // Dieselbe Überdeckung, die boxGeometrie baut (angehoben bzw. eingerastet) – die Lagen füllen das Fach genau
    const u = stapeln ? stapelUeberdeckung(p.ueberdeckung, p.wand, p.spiel) : null;
    const ueb = u ? u.ueb : p.ueberdeckung;
    const vorab = [];
    if (u?.angehoben) vorab.push(`Überdeckung auf ${mm(ueb)} mm angehoben (Spiel + Fase der Aufnahme + Fase unten)`);
    const breiteFrei = p.fachBreite - p.luft, tiefeFrei = p.fachTiefe - p.luft, hoeheFrei = p.fachHoehe - p.luft;
    const B = (breiteFrei - (p.nx - 1) * BOX_ABSTAND) / p.nx;
    const Tm = (tiefeFrei - (p.ny - 1) * BOX_ABSTAND) / p.ny; // Modul: Box samt Etikettrahmen
    const H = stapeln ? (hoeheFrei + (p.nz - 1) * ueb) / p.nz : hoeheFrei;
    const hoechstens = (frei) => Math.max(1, Math.floor((frei + BOX_ABSTAND) / (KLEINSTE_BOX + BOX_ABSTAND) + 1e-9));
    if (B < KLEINSTE_BOX - 1e-9) throw new PlanFehler(`Je Box nur ${mm(B)} mm breit – höchstens ${hoechstens(breiteFrei)} Boxen nebeneinander`, "nx");
    if (Tm < KLEINSTE_BOX - 1e-9) throw new PlanFehler(`Je Box nur ${mm(Tm)} mm tief – höchstens ${hoechstens(tiefeFrei)} Boxen hintereinander`, "ny");
    const geometrie = (T, etikett) => {
      try {
        return boxGeometrie({ B, T, H, w: p.wand, b: p.boden, R: p.radius, stapeln, aufnahme: stapeln, schiebe: false, ueberdeckung: ueb, spiel: p.spiel, faecherX: 1, faecherY: 1, trennwand: 1, griff: p.griff === "loch", front: null, etikett, hoeheFest: true });
      } catch (e) {
        if (e instanceof PlanFehler && e.feld === "hoehe") throw new PlanFehler(`Fach zu niedrig${stapeln ? ` für ${p.nz} Lagen` : ""}: je Box ${mm(H)} mm, ${e.message.replace("Zu niedrig: ", "")}`, "hoehe");
        throw e;
      }
    };
    // Mit Etikett ist die Box um den Rahmen kürzer; passt das Feld nicht (oder wird die Box dadurch zu kurz), entfällt
    // es, und die Box nimmt die ganze Modultiefe
    let r = null;
    if (p.etikett === "feld") {
      try {
        r = geometrie(Tm - ETIKETT.tiefe, true);
      } catch (e) {
        if (!(e instanceof PlanFehler && e.feld === "tiefe")) throw e;
      }
    }
    if (!r || !r.geo.etikett) {
      const grund = p.etikett !== "feld" ? [] : r ? r.hinweise.filter((h) => /^Etikett/.test(h)) : ["Etikettfeld entfällt: Box zu kurz für den Rahmen"];
      r = geometrie(Tm, false);
      r.hinweise.push(...grund);
    }
    const g = r.geo, hinweise = [...vorab, ...r.hinweise];
    const de = g.etikett ? g.etikett.tiefe : 0;
    const vBox = boxVolumen(g), vInnen = innenVolumen(g);
    const n = p.nx * p.ny * p.nz;
    const schritt = stapeln ? g.H - g.ueb : 0;
    const name = `Einsatzbox ${boxName(g)}`;
    const huelle = boxHuelle(g);
    const teile = [];
    for (let l = 0; l < p.nz; l++)
      for (let j = 0; j < p.ny; j++)
        for (let i = 0; i < p.nx; i++)
          teile.push({ rolle: `box-${teile.length + 1}`, name, bau: "box", versatz: [(i - (p.nx - 1) / 2) * (g.B + BOX_ABSTAND), (j - (p.ny - 1) / 2) * (Tm + BOX_ABSTAND) + de / 2, l * schritt], huelle, volumen: vBox });
    const fach = p.fachBreite * p.fachTiefe * p.fachHoehe;
    // Nutzraum: Innenraum aller Boxen ohne die Zonen, in denen der Fuß der nächsten Lage steckt
    const nutz = n * vInnen - (p.nz - 1) * p.nx * p.ny * fussVolumen(g);
    const info = [
      { name: "Fach", wert: `${masz(p.fachBreite, p.fachTiefe, p.fachHoehe)} mm, Luft ${mm(p.luft)} gesamt je Richtung` },
      { name: "Box", wert: `${masz(g.B, g.T, g.H)} mm außen${g.etikett ? ` (+ ${mm(de)} Etikettrahmen)` : ""} · innen ${innenText(g)}` },
      { name: "Anzahl", wert: `${p.nx} × ${p.ny} × ${p.nz} = ${n} Boxen${stapeln ? ` · Stapelschritt ${mm(schritt)} mm, Überdeckung ${mm(g.ueb)}, ${wandOben(g)}` : " · ohne Stapelrand"}` },
      { name: "Füllgrad", wert: `${String(Math.round((1000 * nutz) / fach) / 10).replace(".", ",")} % (nutzbarer Innenraum aller Boxen / Fach)` },
      ...ausstattungInfo(g),
      { name: "Volumen", wert: `je Box ${cm3(vBox)} cm³ ≈ ${gramm(vBox)} g PLA · alle ${cm3(n * vBox)} cm³ ≈ ${gramm(n * vBox)} g` },
      ...hinweise.map((h) => ({ name: "Hinweis", wert: h })),
    ];
    const plan = {
      art: "einsatz",
      box: g,
      teile: teile.map((t) => ({ rolle: t.rolle, name: t.name, bau: "box", anordnung: verschiebung(t.versatz) })),
      umriss: [umrissVon(g)],
      soll: sollVon(teile),
      fuellgrad: nutz / fach,
      auto: n <= 64,
    };
    return { ok: true, plan, info: info.slice(0, 20), hinweise };
  } catch (e) {
    return ausFehler(e, felder);
  }
}

// ── Dialog ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const STAPELBOX_HINWEIS = "Stapelbox – „B T H“ tippen (mm), Enter übernimmt; S Stapelrand, D Deckel, I innen/außen";
export const STAPELBOX_HINWEIS_RASTER = "Stapelbox im Gridfinity-Raster – „Zellen X, Zellen Y, Höhe“ tippen, Enter übernimmt";
export const EINSATZ_HINWEIS = "Fach-Teiler – Innenmaß des Fachs „B T H“ tippen (mm), Teilung rechts, Enter übernimmt";

/** Stapelbox: Felder je nach Raster, Stapelrand, Deckel, Front und Fächern; Fächer bis zur Grenze des Raums. */
export function stapelboxFragen(eingabe) {
  const p = { ...STAPELBOX_VORGABEN, ...eingabe };
  const gf = p.raster === "gridfinity", innen = p.mass === "innen", fuss = p.stapeln === "rand";
  const verstecken = gf ? ["breite", "tiefe"] : ["zellenX", "zellenY"];
  if (!fuss && p.deckel !== "auflage") verstecken.push("ueberdeckung");
  if (!fuss && p.deckel === "aus") verstecken.push("spiel");
  if (p.front !== "offen") verstecken.push("oeffnung");
  if (!(p.faecherX > 1 || p.faecherY > 1)) verstecken.push("trennwand");
  let fx = 10, fy = 10;
  try {
    // Dieselbe Grenze wie im Plan, aus derselben Box: am Boden zählt der Einzug des Fußraums mit
    const g = boxGeometrie({ ...boxEingabe(p), faecherX: 1, faecherY: 1 }).geo, unten = bodenEinzug(g);
    fx = Math.min(10, fachGrenze(g.B - 2 * g.w, p.trennwand, unten));
    fy = Math.min(10, fachGrenze(g.T - 2 * g.w, p.trennwand, unten));
  } catch {}
  return {
    hinweis: gf ? STAPELBOX_HINWEIS_RASTER : STAPELBOX_HINWEIS,
    verstecken,
    felder: {
      breite: { name: innen ? "Breite innen" : "Breite" },
      tiefe: { name: innen ? "Tiefe innen" : "Tiefe" },
      hoehe: { name: innen ? "Höhe innen" : "Höhe" },
      faecherX: { max: fx, platzhalter: `max ${fx}` },
      faecherY: { max: fy, platzhalter: `max ${fy}` },
    },
    ...(p.deckel === "schiebe" && { optionen: { front: { offen: { gesperrt: true, hinweis: "nicht mit Schiebedeckel" } } } }),
  };
}

/** Einsatz: Überdeckung und Spiel nur beim Stapeln (nz > 1); Teilung bis zur kleinsten Box. */
export function einsatzFragen(eingabe) {
  const p = { ...EINSATZ_VORGABEN, ...eingabe };
  const grenze = (frei) => Math.min(10, Math.max(1, Math.floor((frei + BOX_ABSTAND) / (KLEINSTE_BOX + BOX_ABSTAND) + 1e-9)));
  const nx = grenze(p.fachBreite - p.luft), ny = grenze(p.fachTiefe - p.luft);
  return {
    hinweis: EINSATZ_HINWEIS,
    verstecken: p.nz > 1 ? [] : ["ueberdeckung", "spiel"],
    felder: { nx: { max: nx, platzhalter: `max ${nx}` }, ny: { max: ny, platzhalter: `max ${ny}` } },
  };
}

// ── Kern ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Was ein Bau nebenbei anlegt, gibt er früh frei (Bau.leeren); den Rest räumt Formwerk nach dem Ruf ab.

class Bau {
  constructor(kern, signal) {
    this.kern = kern;
    this.signal = signal;
    this.weg = [];
  }
  pruefen() {
    this.signal?.throwIfAborted();
  }
  frei(...hs) {
    for (const h of hs) if (h !== undefined) this.weg.push(h);
  }
  async leeren() {
    if (this.weg.length) await this.kern.freigeben(this.weg.splice(0));
  }
  werkzeug(w) {
    this.pruefen();
    return this.kern.werkzeug(w);
  }
  rq(a, b, r, z0, z1) {
    return this.werkzeug({ art: "rundquader", ebene: { ursprung: [0, 0, z0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, mitte: [0, 0], breite: 2 * a, tiefe: 2 * b, radius: r, hoehe: z1 - z0 });
  }
  async verknuepfen(art, ziel, werkzeuge) {
    this.pruefen();
    const k = await this.kern[art](ziel, werkzeuge);
    this.frei(ziel, ...werkzeuge);
    return k;
  }
  // Rundquader z0…z1 mit 45°-Fase c unten (oder oben) – so, wie versetzt() den Umriss beschreibt
  async stufe(s) {
    const art = fasenArt(s.r, s.c);
    const roh = await this.rq(s.a, s.b, art === "schnitt" ? 0 : s.r, s.z0, s.z1);
    if (art === "keine") return roh;
    this.pruefen();
    const gefast = await this.kern.fase(roh, { ebene: BETT, hoehe: s.oben ? s.z1 : s.z0 }, s.c);
    this.frei(roh);
    if (art !== "schnitt") return gefast;
    return this.verknuepfen("schneiden", gefast, [await this.rq(s.a, s.b, s.r, s.z0 - 1, s.z1 + 1)]);
  }
}

// Außenform: Fuß (Fase unten) ∪ Rumpf mit 45°-Übergang – oder der Rumpf allein mit der Fase unten
export function aussenStuecke(g) {
  const P = g.B / 2, Q = g.T / 2;
  if (!g.fuss) return [{ a: P, b: Q, r: g.R, z0: 0, z1: g.H, c: FASE_UNTEN }];
  const { f, c, Rf } = g.fuss;
  return [{ a: P, b: Q, r: g.R, z0: f, z1: g.H, c }, { a: P - c, b: Q - c, r: Rf, z0: 0, z1: f + c, c: FASE_UNTEN }];
}
// Hohlraum: Fußraum, Hauptraum mit Übergang, Aufnahme (Fase oben) bzw. Leiste und Lippe des Schiebedeckels
export function hohlStuecke(g) {
  const P = g.B / 2 - g.w, Q = g.T / 2 - g.w, Ri = g.Ri, kv = g.kav, sch = g.schiebe, auf = g.aufnahme;
  const st = [];
  if (kv.fc) st.push({ a: P - g.fuss.c, b: Q - g.fuss.c, r: kv.fc.r, z0: g.b, z1: kv.zs + g.fuss.c / 2, c: 0 });
  st.push({ a: P, b: Q, r: Ri, z0: kv.zs, z1: sch ? sch.zL - sch.g - 0.5 : auf ? g.H - auf.k / 2 : g.H + 1, c: kv.cs });
  if (auf) st.push({ a: P + auf.k, b: Q + auf.k, r: auf.r, z0: g.H - auf.k, z1: g.H + 1, c: auf.k });
  if (sch) {
    st.push({ a: P, b: Q, r: Ri, z0: sch.zL - sch.g - 1, z1: sch.zL, c: sch.g, oben: true }); // über der Leiste
    st.push({ a: P, b: Q, r: Ri, z0: sch.zL, z1: sch.zU + sch.g, c: sch.g, oben: true }); // Nut und Unterseite der Lippe
    st.push({ a: P - sch.g, b: Q - sch.g, r: fasenArt(Ri, sch.g) === "rund" ? Ri - sch.g : 0, z0: sch.zU + sch.g - 0.5, z1: g.H + 1, c: 0 });
  }
  return st;
}

async function stege(bau, g) {
  const fa = g.faecher, P = g.B / 2, Q = g.T / 2, t = fa.t, z0 = g.b - 1, h = fa.z1 - z0;
  const hs = [];
  if (fa.xs.length) {
    const s0 = await bau.werkzeug({ art: "quader", ecke: [fa.xs[0] - t / 2, -Q - 1, z0], groesse: [t, 2 * Q + 2, h] });
    hs.push(s0);
    for (let i = 1; i < fa.xs.length; i++) {
      bau.pruefen();
      hs.push(await bau.kern.einbacken(s0, verschiebung([fa.xs[i] - fa.xs[0], 0, 0])));
    }
  }
  if (fa.ys.length) {
    const s0 = await bau.werkzeug({ art: "quader", ecke: [-P - 1, fa.ys[0] - t / 2, z0], groesse: [2 * P + 2, t, h] });
    hs.push(s0);
    for (let j = 1; j < fa.ys.length; j++) {
      bau.pruefen();
      hs.push(await bau.kern.einbacken(s0, verschiebung([0, fa.ys[j] - fa.ys[0], 0])));
    }
  }
  return hs;
}

// Grifflöcher: ein Prisma durch die Wand (innen bündig, außen 1 mm darüber), die Gegenseite gedreht
async function griffSchnitte(bau, g) {
  const gr = g.griff, w = g.w, x = gr.achse === "x";
  const ebene = x ? { ursprung: [g.B / 2 - w, 0, 0], normale: [1, 0, 0], xRichtung: [0, 1, 0] } : { ursprung: [0, g.T / 2 - w, 0], normale: [0, 1, 0], xRichtung: [1, 0, 0] };
  const profil = [[-gr.hb, gr.zb], [gr.hb, gr.zb], [gr.hb, gr.z1], [gr.ht, gr.z2], [-gr.ht, gr.z2], [-gr.hb, gr.z1]];
  const punkte = profil.map(([u, z]) => (x ? [g.B / 2 - w, u, z] : [u, g.T / 2 - w, z]));
  const eins = await bau.werkzeug({ art: "prisma", ebene, punkte, richtung: ebene.normale, hoehe: w + 1 });
  const hs = [eins];
  if (gr.waende.length > 1) {
    bau.pruefen();
    hs.push(await bau.kern.einbacken(eins, DREH180));
  }
  return hs;
}

// Sichtöffnung: U-Profil in der Ebene vor der Vorderwand, bis zur Innenseite der Wand hochgezogen
async function frontSchnitt(bau, g) {
  const { xo, zo, ro } = g.front, y = -g.T / 2 - 1, oben = g.H + 1, w = g.w;
  const p = (x, z) => [x, y, z];
  const ebene = { ursprung: [0, y, 0], normale: [0, 1, 0], xRichtung: [1, 0, 0] };
  if (!(ro > 0)) return bau.werkzeug({ art: "prisma", ebene, punkte: [p(-xo, zo), p(xo, zo), p(xo, oben), p(-xo, oben)], richtung: [0, 1, 0], hoehe: w + 1 });
  const s = ro * Math.SQRT1_2;
  const defs = [
    { art: "linie", a: p(-xo, oben), b: p(-xo, zo + ro) },
    { art: "bogen3", a: p(-xo, zo + ro), m: p(-xo + ro - s, zo + ro - s), b: p(-xo + ro, zo) },
    { art: "linie", a: p(-xo + ro, zo), b: p(xo - ro, zo) },
    { art: "bogen3", a: p(xo - ro, zo), m: p(xo - ro + s, zo + ro - s), b: p(xo, zo + ro) },
    { art: "linie", a: p(xo, zo + ro), b: p(xo, oben) },
    { art: "linie", a: p(xo, oben), b: p(-xo, oben) },
  ];
  const kurven = [];
  for (const d of defs) {
    bau.pruefen();
    kurven.push(await bau.kern.kurve(d));
  }
  const bereiche = await bau.kern.regionen(ebene, kurven);
  bau.frei(...kurven);
  if (bereiche.length !== 1) throw new Error(`Sichtöffnung ergab ${bereiche.length} Bereiche statt einem`);
  bau.pruefen();
  const k = await bau.kern.hochziehen(bereiche[0], w + 1, { richtung: [0, 1, 0] });
  bau.frei(bereiche[0]);
  return k;
}

// Etikettrahmen: Block (unten 45°, halb in die Wand eingebettet) minus Fenster (oben 45°, Grund bleibt stehen)
async function etikettKoerper(bau, g) {
  const e = g.etikett, Q = g.T / 2, te = e.tiefe, x0 = -e.breite / 2, xf = -(e.breite / 2 - e.steg);
  const quer = (x) => ({ ursprung: [x, 0, 0], normale: [1, 0, 0], xRichtung: [0, 1, 0] });
  const block = await bau.werkzeug({
    art: "prisma", ebene: quer(x0), richtung: [1, 0, 0], hoehe: e.breite,
    punkte: [[x0, -Q + e.einbettung, e.z0], [x0, -Q, e.z0], [x0, -Q - te, e.z0 + te], [x0, -Q - te, e.z1], [x0, -Q + e.einbettung, e.z1]],
  });
  const zw0 = e.z0 + e.steg, zw1 = e.z1 - e.steg, t = te - e.grund;
  const fenster = await bau.werkzeug({
    art: "prisma", ebene: quer(xf), richtung: [1, 0, 0], hoehe: -2 * xf,
    punkte: [[xf, -Q - e.grund, zw0], [xf, -Q - e.grund, zw1], [xf, -Q - te - 1, zw1 + t + 1], [xf, -Q - te - 1, zw0]],
  });
  return bau.verknuepfen("abziehen", block, [fenster]);
}

/** Die Box als EIN Körper (Stapelbox, Auflagedeckel und Einsatz). */
export async function boxBauen(kern, g, signal) {
  const bau = new Bau(kern, signal);
  const as = aussenStuecke(g);
  let aussen = await bau.stufe(as[0]);
  if (as.length > 1) aussen = await bau.verknuepfen("vereinen", aussen, [await bau.stufe(as[1])]);
  const hs = [];
  for (const s of hohlStuecke(g)) hs.push(await bau.stufe(s));
  let hohl = hs.length > 1 ? await bau.verknuepfen("vereinen", hs[0], hs.slice(1)) : hs[0];
  if (g.faecher) hohl = await bau.verknuepfen("abziehen", hohl, await stege(bau, g));
  await bau.leeren();
  const schnitte = [hohl];
  if (g.griff) schnitte.push(...(await griffSchnitte(bau, g)));
  if (g.front) schnitte.push(await frontSchnitt(bau, g));
  if (g.schiebe) schnitte.push(await bau.werkzeug({ art: "quader", ecke: [-g.B / 2 - 1, -g.T / 2 - 1, g.schiebe.zL], groesse: [g.B + 2, g.schiebe.yc + g.T / 2 + 1, g.H + 1 - g.schiebe.zL] }));
  let k = await bau.verknuepfen("abziehen", aussen, schnitte);
  if (g.etikett) k = await bau.verknuepfen("vereinen", k, [await etikettKoerper(bau, g)]);
  await bau.leeren();
  return k;
}

/** Der Schiebedeckel: Platte, Oberkante ringsum 45° (läuft unter die Lippen). */
export async function schiebeDeckelBauen(kern, d, signal) {
  const bau = new Bau(kern, signal);
  const k = await bau.stufe({ a: d.a, b: d.b, r: d.r, z0: 0, z1: d.dicke, c: d.fase, oben: true });
  await bau.leeren();
  return k;
}

// ── Teile, Teil-Cache, Umriss ───────────────────────────────────────────────────────────────────────────────────
// Der fertige Körper liegt unter seinen Maßen im Teil-Cache des Laufs (Schlüssel = alle Maße der Box). Kein info am
// Endkörper: das Volumen steht schon im Plan.

const teil = (t, handle) => ({ rolle: t.rolle, name: t.name, handle, anordnung: t.anordnung, druckOben: [0, 0, 1], druckbar: true });
const umrissKoerper = (kern, u) => kern.cache.werkzeug({ art: "rundquader", ebene: BETT, mitte: [0, 0], breite: u.breite, tiefe: u.tiefe, radius: u.radius, hoehe: u.hoehe });
const boxAusCache = (kern, g, signal) => kern.cache.teil(`box|${JSON.stringify(g)}`, () => boxBauen(kern, g, signal));

export async function stapelboxTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const box = await boxAusCache(kern, plan.box, o.signal);
  let deckel;
  const d = plan.deckel;
  if (d) deckel = await kern.cache.teil(`deckel|${JSON.stringify(d)}`, () => (d.art === "auflage" ? boxBauen(kern, d.geo, o.signal) : schiebeDeckelBauen(kern, d.platte, o.signal)));
  return { teile: plan.teile.map((t) => teil(t, t.bau === "deckel" ? deckel : box)) };
}
export async function einsatzTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const box = await boxAusCache(kern, plan.box, o.signal);
  return { teile: plan.teile.map((t) => teil(t, box)) };
}
/** Vorschau ohne Körper: je Teil die Hülle als Rundquader aus dem Cache. */
export async function umrissTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const hs = [];
  for (const u of plan.umriss) hs.push(await umrissKoerper(kern, u));
  return { teile: plan.teile.map((t) => teil(t, hs[t.bau === "deckel" ? 1 : 0])) };
}

// ── Skript-Hilfen (je Erzeuger 2–4 Beispiele, jedes zugleich ein Test über den echten Befehl) ─────────────────────
// Sollwerte aus dem Plan (Querschnitt stückweise exakt, integriert); scripts/stapelboxen-test.ts prüft sie gegen
// geschlossene Formeln und beide Kerne.

function sollAus(planen, werte) {
  const r = planen(werte);
  if (!r.ok) throw new Error(`Beispiel ungültig: ${r.fehler}`);
  return { neu: r.plan.soll.neu, volumen: r.plan.soll.volumen, min: r.plan.soll.min, max: r.plan.soll.max };
}
// Antworten: erst die Wahlen (sie blenden Felder ein und aus), dann jedes sichtbare Feld, zuletzt „fertig“. Die
// Leistenmaße weichen bewusst von den Vorgaben ab: getippte Werte gleich den angezeigten sind Enter (Gleichheitsregel)
const antwortenAus = (werte, wahlen, felder) => [...wahlen.map((k) => `${k}=${werte[k]}`), ...felder.map((k) => `${k}=${werte[k]}`), "fertig"];
const SB_WAHLEN = ["mass", "raster", "stapeln", "deckel", "griff", "front", "etikett"];
const sb = (x) => ({ ...STAPELBOX_VORGABEN, ...x });
export const STAPELBOX_BEISPIEL_WERTE = Object.freeze([
  sb({ breite: 100, tiefe: 60, hoehe: 40, stapeln: "aus" }),
  sb({ breite: 140, tiefe: 90, hoehe: 70, deckel: "auflage" }),
  sb({ breite: 150, tiefe: 220, hoehe: 120, griff: "loch", front: "offen", oeffnung: 0.5, etikett: "feld", faecherX: 2, radius: 6, ueberdeckung: 5 }),
  sb({ raster: "gridfinity", zellenX: 2, zellenY: 1, mass: "innen", hoehe: 45, stapeln: "aus", deckel: "schiebe" }),
]);
const SB_FELDER = [
  ["breite", "tiefe", "hoehe", "wand", "boden", "radius", "faecherX", "faecherY"],
  ["breite", "tiefe", "hoehe", "wand", "boden", "radius", "ueberdeckung", "spiel", "faecherX", "faecherY"],
  ["breite", "tiefe", "hoehe", "oeffnung", "faecherX", "faecherY", "trennwand", "wand", "boden", "radius", "ueberdeckung", "spiel"],
  ["zellenX", "zellenY", "hoehe", "wand", "boden", "radius", "spiel", "faecherX", "faecherY"],
];
const SB_ERGEBNIS = [
  "Box 100 × 60 × 40 mm ohne Stapelrand, Wand 1,6, Boden 1,2, Eckradius 4",
  "Stapelbox 140 × 90 × 70 mm mit Stapelrand und stapelbarem Auflagedeckel daneben (zwei Teile)",
  "Regalkiste 150 × 220 × 120 mm: Stapelrand, Sichtöffnung bis zur halben Höhe, Griffloch hinten, Etikettfeld, zwei Fächer",
  "Gridfinity-Box 2 × 1 Zellen (innen 85 × 43 mm zwischen den Leisten, 45 mm hoch) mit Schiebedeckel daneben",
];
export const STAPELBOX_SKRIPT = {
  ablauf: [
    "Eine Frage in Schleife: „B T H“ (mm) bzw. mit raster=gridfinity „Zellen X, Zellen Y, Höhe“ mit Enter übernehmen; Optionen mit „gruppe=wert“, Seitenfelder mit „feld=wert“; „fertig“ legt Box und Deckel an",
  ],
  hinweise: [
    "Gruppen: mass=aussen|innen (innen = lichte Weite an der engsten Stelle – am Boden bzw. zwischen den Leisten des Schiebedeckels –, Höhe ab Boden), raster=frei|gridfinity (innen 42 · n + 1 je Richtung an der engsten Stelle, Ecken dort höchstens 4,5 mm rund), stapeln=aus|rand, deckel=aus|auflage|schiebe, griff=aus|loch, front=zu|offen, etikett=aus|feld",
    "Felder: wand, boden, radius (senkrechte Ecken außen, innen = außen − Wand), ueberdeckung und spiel (Stapelrand, Deckel), oeffnung (Höhe der Vorderwand als Anteil, nur front=offen), faecherX, faecherY, trennwand",
    "Stapelrand: unten ein Fuß, um Wand + Spiel eingezogen, 45°-Übergang; oben innen eine 45°-Fase (halbe Wand), auf der die nächste Box sitzt – Stapelschritt = Höhe − Überdeckung; an der Oberkante bleibt die halbe Wand stehen (Info „Wand an der Oberkante“)",
    "Auflagedeckel: zweites Teil daneben, Fuß unten wie die Box, oben die Aufnahme – selbst stapelbar. Schiebedeckel: Platte mit 45°-Kante, von vorn unter Leisten an der Oberkante; vorn ist die Box über der Leiste offen. Mit Stapelrand und Schiebedeckel steht die nächste Box ohne Führung auf dem Rand, nicht auf dem Deckel",
    "Klemmen statt Ablehnen: Höhe, Überdeckung, Fächerzahl und Eckradius werden angepasst und genannt (Eckradius mit Stapelrand oder Auflagedeckel 0 oder mindestens 2 × Wand + Spiel + 0,3, sonst bis Wand oder ab Wand + 0,3 – die Wand bleibt an den Ecken gleich dick; im Gridfinity-Raster an der engsten Stelle innen höchstens 4,5 mm, damit Behälter in die Ecken passen; Fächer mindestens 5 mm breit, auch am Boden – mit Stapelrand sind die Randfächer dort um Wand + Spiel schmaler); Griff, Sichtöffnung und Etikettfeld entfallen mit Hinweis, wenn die Wand zu klein ist; Abstände unter 0,1 mm rasten ein",
    "Ergebnis: Box (und Deckel) in Drucklage, mittig um den Ursprung, ohne Stützen druckbar; Info: Außen- und Innenmaß, Stapelschritt, Volumen und Masse PLA",
    "Maße am Objekt (Breite, Tiefe, Höhe) setzen breite, tiefe und hoehe der Box. Im Gridfinity-Raster ändern Breite und Tiefe die Box nicht (zellenX, zellenY setzen); am Deckel-Teil ändert die Höhe die Box",
    "Nicht genannte Werte kommen aus „zuletzt benutzt“ bzw. den Vorgaben – für feste Ergebnisse alles setzen",
  ],
  beispiele: STAPELBOX_BEISPIEL_WERTE.map((werte, i) => ({ antworten: antwortenAus(werte, SB_WAHLEN, SB_FELDER[i]), ergebnis: SB_ERGEBNIS[i], erwartet: sollAus(stapelboxPlanen, werte) })),
};

const es = (x) => ({ ...EINSATZ_VORGABEN, ...x });
export const EINSATZ_BEISPIEL_WERTE = Object.freeze([es({ fachBreite: 335, fachTiefe: 385, fachHoehe: 335, griff: "loch", etikett: "feld" }), es({ fachBreite: 300, fachTiefe: 400, fachHoehe: 80, nx: 3, ny: 2, nz: 1, radius: 3 })]);
const ES_FELDER = [
  ["fachBreite", "fachTiefe", "fachHoehe", "nx", "ny", "nz", "luft", "wand", "boden", "radius", "spiel", "ueberdeckung"],
  ["fachBreite", "fachTiefe", "fachHoehe", "nx", "ny", "nz", "luft", "wand", "boden", "radius"],
];
const ES_ERGEBNIS = ["Regalfach 335 × 385 × 335 mm in 2 × 2 × 2 Stapelboxen mit Griffloch und Etikettfeld (acht Teile)", "Schublade 300 × 400 × 80 mm in 3 × 2 Boxen ohne Stapelrand (sechs Teile)"];
export const EINSATZ_SKRIPT = {
  ablauf: ["Eine Frage in Schleife: Innenmaß des Fachs „B T H“ (mm) mit Enter übernehmen, Teilung mit nx=…, ny=…, nz=… (Lagen), luft=…; „fertig“ legt die Boxen an"],
  hinweise: [
    `Je Box: Breite = (Fach − Luft − (nx − 1) · ${BOX_ABSTAND} mm) / nx, ebenso die Tiefe (samt Etikettrahmen); Höhe so, dass nz Lagen (Stapelschritt = Höhe − Überdeckung) genau ins Fach passen`,
    "Mit nz > 1 haben die Boxen den Stapelrand, mit nz = 1 nicht",
    "Box-Stil wie bei der Stapelbox: wand, boden, radius, griff=aus|loch, etikett=aus|feld, spiel, ueberdeckung",
    "Ergebnis: EIN Körper, je Box ein Teil, angeordnet wie im Fach (mittig um den Ursprung, Lagen gestapelt); Info: Maß je Box, Anzahl, Füllgrad (Innenraum aller Boxen / Fach)",
    `Zu kleine Boxen (unter ${KLEINSTE_BOX} mm, Fach zu niedrig für die Lagen) lehnt der Plan am Feld nx, ny bzw. nz ab – steht die Teilung auf 1, an fachBreite, fachTiefe bzw. fachHoehe`,
  ],
  beispiele: EINSATZ_BEISPIEL_WERTE.map((werte, i) => ({ antworten: antwortenAus(werte, ["griff", "etikett"], ES_FELDER[i]), ergebnis: ES_ERGEBNIS[i], erwartet: sollAus(einsatzPlanen, werte) })),
};

// ── Anmeldung ───────────────────────────────────────────────────────────────────────────────────────────────────

/** @param {Formwerk} fw */
export default function (fw) {
  const planen = (r) => {
    if (!r.ok) throw fw.fehler(r.fehler, r.feld);
    return { plan: r.plan, info: r.info, hinweise: r.hinweise, vorschau: r.plan.auto ? "voll" : "umriss" };
  };
  const zahl = (art, key, start, o) => {
    const [min, max, , name] = ZAHLEN[key];
    return fw[art](start, { name, min, max, ...o });
  };
  const S = STAPELBOX_VORGABEN, E = EINSATZ_VORGABEN;
  const stil = (V) => ({
    wand: zahl("mm", "wand", V.wand, { ort: "seite", abschnitt: "Wand", schritt: 0.05, startwert: true }),
    boden: zahl("mm", "boden", V.boden, { ort: "seite", abschnitt: "Wand", schritt: 0.05, startwert: true }),
    radius: zahl("mm", "radius", V.radius, { ort: "seite", abschnitt: "Wand", schritt: 0.5, startwert: true }),
    ueberdeckung: zahl("mm", "ueberdeckung", V.ueberdeckung, { ort: "seite", abschnitt: "Stapeln", schritt: 0.5, startwert: true }),
    spiel: zahl("mm", "spiel", V.spiel, { name: "Spiel je Seite", ort: "seite", abschnitt: "Stapeln", schritt: 0.05, startwert: true }),
  });
  const griff = (start) => fw.wahl(start, [{ wert: "aus", name: "aus" }, { wert: "loch", name: "Grifflöcher", hinweis: "an den Schmalseiten, Dach 45°" }], { name: "Griff", taste: "g", ort: "seite", abschnitt: "Ausstattung" });
  const etikett = (start) => fw.wahl(start, [{ wert: "aus", name: "aus" }, { wert: "feld", name: "Etikettfeld", hinweis: "erhabener Rahmen vorn für ein Papieretikett" }], { name: "Etikett", taste: "e", ort: "seite", abschnitt: "Ausstattung" });
  const fach = (key, start) => zahl("anzahl", key, start, { regler: true, ort: "seite", abschnitt: "Fächer", einheit: false });

  fw.erzeuger({
    art: "stapelbox",
    version: 1,
    name: "Stapelbox",
    stufen: true,
    mehrteilVorschau: true,
    parameter: {
      breite: zahl("mm", "breite", S.breite, { schritt: 1 }),
      tiefe: zahl("mm", "tiefe", S.tiefe, { schritt: 1 }),
      zellenX: zahl("anzahl", "zellenX", S.zellenX, { einheit: false }),
      zellenY: zahl("anzahl", "zellenY", S.zellenY, { einheit: false }),
      hoehe: zahl("mm", "hoehe", S.hoehe, { schritt: 1 }),
      mass: fw.wahl(S.mass, [{ wert: "aussen", name: "außen" }, { wert: "innen", name: "innen", hinweis: "lichte Weite an der engsten Stelle, Höhe ab Boden" }], { name: "Maß", taste: "i", ort: "leiste" }),
      raster: fw.wahl(S.raster, [{ wert: "frei", name: "frei" }, { wert: "gridfinity", name: "Gridfinity", hinweis: "innen 42 · n + 1 mm an der engsten Stelle" }], { name: "Raster", taste: "r", ort: "seite", abschnitt: "Maße" }),
      stapeln: fw.wahl(S.stapeln, [{ wert: "aus", name: "aus" }, { wert: "rand", name: "Stapelrand", hinweis: "Fuß unten greift in die Box darunter" }], { name: "Stapeln", taste: "s", ort: "leiste" }),
      deckel: fw.wahl(S.deckel, [{ wert: "aus", name: "aus" }, { wert: "auflage", name: "Auflagedeckel", hinweis: "zweites Teil, selbst stapelbar" }, { wert: "schiebe", name: "Schiebedeckel", hinweis: "läuft in Leisten unter der Oberkante" }], { name: "Deckel", taste: "d", ort: "leiste" }),
      griff: griff(S.griff),
      front: fw.wahl(S.front, [{ wert: "zu", name: "zu" }, { wert: "offen", name: "Sichtöffnung", hinweis: "Vorderwand abgesenkt, Ecken gerundet" }], { name: "Front", taste: "f", ort: "seite", abschnitt: "Ausstattung" }),
      oeffnung: zahl("zahl", "oeffnung", S.oeffnung, { name: "Vorderwand (Anteil der Höhe)", regler: true, schritt: 0.05, ort: "seite", abschnitt: "Ausstattung" }),
      etikett: etikett(S.etikett),
      faecherX: fach("faecherX", S.faecherX),
      faecherY: fach("faecherY", S.faecherY),
      trennwand: zahl("mm", "trennwand", S.trennwand, { schritt: 0.1, ort: "seite", abschnitt: "Fächer", startwert: true }),
      ...stil(S),
    },
    hinweis: STAPELBOX_HINWEIS,
    masse: { x: { param: "breite" }, y: { param: "tiefe" }, z: { param: "hoehe" } },
    katalog: {
      symbol: "▭",
      kategorie: "vorlagen",
      suchbegriffe: ["stapelbox", "box", "kiste", "regalkiste", "aufbewahrung", "stapelbar", "deckel", "schiebedeckel", "fächer", "sortierbox", "griffloch", "etikett", "gridfinity"],
      beschreibung: "Stapelbox oder Regalkiste: Stapelrand mit Fuß, Auflage- oder Schiebedeckel, Fächer, Grifflöcher, Sichtöffnung, Etikettfeld – ohne Stützen druckbar",
    },
    hilfe: { ablauf: STAPELBOX_SKRIPT.ablauf, hinweise: STAPELBOX_SKRIPT.hinweise },
    beispiele: STAPELBOX_SKRIPT.beispiele,
    fragen: stapelboxFragen,
    plan: (p) => planen(stapelboxPlanen(p)),
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? umrissTeile(kern, plan, o) : stapelboxTeile(kern, plan, o)),
  });

  fw.erzeuger({
    // Mitgelieferte Plugins melden ihre Arten ohne Namensraum an: der Name muss für sich eindeutig sein
    art: "einsatz",
    version: 1,
    name: "Fach-Teiler",
    stufen: true,
    mehrteilVorschau: true,
    parameter: {
      fachBreite: zahl("mm", "fachBreite", E.fachBreite, { schritt: 1 }),
      fachTiefe: zahl("mm", "fachTiefe", E.fachTiefe, { schritt: 1 }),
      fachHoehe: zahl("mm", "fachHoehe", E.fachHoehe, { schritt: 1 }),
      nx: zahl("anzahl", "nx", E.nx, { regler: true, ort: "seite", abschnitt: "Teilung", einheit: false }),
      ny: zahl("anzahl", "ny", E.ny, { regler: true, ort: "seite", abschnitt: "Teilung", einheit: false }),
      nz: zahl("anzahl", "nz", E.nz, { regler: true, ort: "seite", abschnitt: "Teilung", einheit: false }),
      luft: zahl("mm", "luft", E.luft, { name: "Luft gesamt je Richtung", schritt: 0.5, ort: "seite", abschnitt: "Teilung", startwert: true }),
      griff: griff(E.griff),
      etikett: etikett(E.etikett),
      ...stil(E),
    },
    hinweis: EINSATZ_HINWEIS,
    katalog: {
      symbol: "▤",
      kategorie: "vorlagen",
      suchbegriffe: ["fach-teiler", "einsatz", "regalfach", "regal", "kallax", "schublade", "kisteneinsatz", "teilung", "stapelboxen", "organizer"],
      beschreibung: "Teilt ein Regalfach oder eine Kiste in gleiche Stapelboxen – aus Innenmaß und Teilung, passt z. B. in KALLAX-Fächer",
    },
    hilfe: { ablauf: EINSATZ_SKRIPT.ablauf, hinweise: EINSATZ_SKRIPT.hinweise },
    beispiele: EINSATZ_SKRIPT.beispiele,
    fragen: einsatzFragen,
    plan: (p) => planen(einsatzPlanen(p)),
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? umrissTeile(kern, plan, o) : einsatzTeile(kern, plan, o)),
  });
}
