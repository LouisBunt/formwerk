// Lochwand – mitgeliefertes Formwerk-Plugin (Bau-Stufe 1: Platten, Stufe 2: Halter). Eine Datei,
// keine Importe: sie läuft in der Zelle des Plugins und sieht von Formwerk nur das SDK `fw` und während eines Baus den
// Kern.
//
// Arten „haken“, „becher“, „ablage“ (Stufe 2; im Register mit dem Namensraum des Plugins: „lochwand--haken“, Befehl
// „erzeuger.lochwand.haken“): Rückwand mit einer gemeinsamen Aufnahme für die Rückseite –
// system schlitz | vierkant38 | rund25 | leiste | flach, plattenstaerke, spiel – und davor der Halter. Drucklage stehend
// wie an der Wand (Arm, Becherboden, Brett auf dem Bett, Aufnahme nach hinten), ohne Stützen: in Druckschichten
// geschnitten (lochwand-test, „Stützbarkeit“) liegt neues Material höchstens 45° über der Schicht darunter. Frei
// beginnen nur die Fangkante der Widerhaken (0,6 mm + Spiel/2), der Scheitel der waagrechten Senklöcher (Ø 4,5, von
// beiden Seiten gestützt) und – als einzige längere Kante – die Unterkante der Hakenstifte:
// - schlitz: je Schlitz ein Klemmfuß aus zwei federnden Zinken 1,5 mm, deren Widerhaken 0,6 mm über die Schlitzkante
//   greift (mit dem Spiel wächst er mit), Füße im Raster 40 × 40 (das Lochbild als Maß-Fakten, siehe unten;
//   eigenes Profil, kein fremder Code); die unterste Reihe steht auf dem Bett, höhere sind unten
//   45° gefast.
// - vierkant38/rund25: oben Hakenstifte (Raute, hinten ein Steg nach oben, hinten unten 45° gefast wie der Bogen eines
//   Drahthakens), unten Stützstifte im Lochraster (oben 1 mm Luft). Die Rückwand endet auf der Mitte des
//   Hakenstift-Lochs: so lässt sich der Halter etwa 30–40° schräg einsetzen und einschwenken – geprüft per
//   Bewegungsplanung in der Seitenansicht (lochwand-test, „Einschwenken“) bis 8 mm (Vierkant) bzw. 6,35 mm (Rund, ¼-Zoll-
//   Pegboard) Plattenstärke. Die Unterkante des Hakenstifts läuft waagrecht durch die Platte: dort trägt sie und sperrt
//   (kippt der Halter unten von der Wand weg, stößt sie hinten auf die Lochunterkante – erst ab etwa 19° Schwenk kommt
//   der Steg durchs Loch, Test „Halt“). Beim Druck hängt diese eine Kante so weit frei, wie die Platte dick ist (`frei`
//   in der Aufnahme): die erste Bahn des Stifts wird etwas rau. Eine 45°-Schräge darunter ab der Rückwand druckte
//   sauber, ließe den Halter aber schon bei 5–13° Schwenk abrutschen – deshalb bleibt die Kante, und der Plan nennt das
//   Maß in der Zeile „Druck“.
// - flach: zwei Senklöcher 4 mm oben (eigene Adapter); leiste: dazu die Gegenleiste mit 45°-Fase als zweites Teil zum
//   Anschrauben – liegend gedruckt wächst ihre Fase 45° vom Bett, angeformt hinge ihr Zahn stehend in der Luft. Die
//   Senklöcher sitzen über allem, was davor liegt (Spitze, Kante, Becher), damit ein Schraubendreher gerade ansetzt.
// Haken einfach/doppelt/gabel mit Spitze und 45°-Kehle; Becher rund/eckig mit Schlitz vorn; Ablage mit Kante und
// 45°-Stützdreiecken auf dem Brett, breite Ablagen in gleichen Stücken bis kachelBreite (je Stück ein ganzer Halter,
// die Stücke im Raster nebeneinander). Spitze, Kante und Wandabstand unter 1 mm hebt der Plan auf 1 mm (kein Splitter).
// Geometrie aus Bausteinen (Profil längs X, Quader, Zylinder) in EINEM vereinen und EINEM abziehen, die Aufnahme als
// Werkzeug-Kopien (einbacken) in einem weiteren Schritt; Teil-Cache unter allen Maßen.
//
// Art „platte“ (im Register „lochwand--platte“, Befehl „Lochwand-Platte“), vier Systeme:
// - schlitz: Schlitze 5 × 15 mm (Langloch = Hülle zweier Kreise r 2,5 im Abstand 10), Spalten alle 20 mm, in einer
//   Spalte alle 40 mm, jede zweite Spalte um 20 mm versetzt; Platte 5 mm, Eckradius 8 – passt zu IKEA SKÅDIS (keine
//   Verbindung zu IKEA). Quelle: an einer Platte nachgemessen und mit einer eigenen, selbst konstruierten Platte
//   240 × 200 × 5 gegengeprüft (Dicke 5, Schlitz 5 × 15, Eckradius 8; Schlitze bei x = 20, 40 … und y = 20, 60 … bzw.
//   40, 80 …, je als Hülle zweier Kreise r 2,5 bei ±5).
// - vierkant38: Vierkantlöcher 10 × 10 mm im Raster 38 × 38 mm, die „38-mm-Lochwand“ aus Metall (Händlerangaben, z. B.
//   Güde).
// - rund25: Rundlöcher Ø 6,35 mm (¼ Zoll) im Raster 25,4 mm (1 Zoll), US-Pegboard (Händlerangaben).
// - leiste: Französische Leiste – Wandleiste mit 45°-Fase oben an der Wandseite; Halter haken mit der Gegenfase in die
//   Kerbe zwischen Fase und Wand (generisches Prinzip ohne Rechteinhaber).
// Senkschrauben 4 / 5 mm (90°-Senkkopf, Holz- oder Maschinenschraube): Durchgangsloch ISO 273 mittel 4,5 / 5,5 mm,
// Senkung ISO 15065 Ø 9,4 / 10,4 mm (https://cdn.standards.iteh.ai/samples/37365/57c8c6dac6864ac5a6f7bfa6fdd06111/ISO-15065-2005.pdf).
// Kein Multiboard/MultiBuild: dessen Lizenz verbietet abgeleitete Werke – eigene Adapter kommen in
// Stufe 2 mit dem System „flach“.
//
// Raster mittig, nur ganze Löcher, deren Mitte mindestens `rand` von der Kante liegt (unter 2 mm Steg hebt der Plan den
// Rand an und sagt es). Große Platten teilt der Plan in Kacheln bis kachelBreite × kachelHoehe: die Schnitte liegen
// mittig zwischen zwei Lochreihen, Schlitze werden nie zerschnitten. Gleiche Kacheln – auch um 180° gedrehte – sind EIN
// Körper im Teil-Cache, ihre Teile nennen ihn mehrfach. Senklöcher in den Ecken jeder Kachel und etwa alle 200 mm
// dazwischen, immer auf freien Rasterplätzen (Lücke im Schlitzraster, Mitte zwischen den Löchern); mit `abstand`
// (Vorgabe 5 mm) Abstandshalter hinten um die Senklöcher, damit Haken hinter die Platte greifen – die Halter dieses
// Plugins brauchen dahinter höchstens PLATZ_HINTEN, darunter sagt es der Plan. Die Leiste ist höchstens 200 mm hoch;
// ein Leistenstück bekommt zwei Senklöcher nur, wenn dazwischen Senkung + Steg Platz haben, sonst eins in der Mitte.
// Bauweise: Umriss aus Strecken und Eckbögen hochgezogen (+ Abstandshalter) = Rohling, dann EIN abziehen mit allen
// Löchern – je Lochart ein Werkzeug aus dem Werkzeug-Cache, Kopien per einbacken in Gruppen. Vorschau-Stufen: über
// 150 Schnitten zeigt die Vorschau nur den Rohling (glatte Platte), V oder Enter bauen voll.
// Drucklage: Vorderseite auf dem Bett (Z = 0), Rückseite oben – Senkungen unten (45°), Abstandshalter oben, ohne
// Stützen. Ursprung = Plattenmitte; X waagrecht, Y an der Wand nach oben; Kacheln an ihrem Platz.
/** @typedef {import("../formwerk").Formwerk} Formwerk */
/** @typedef {import("../formwerk").Kern} Kern */

// ── Daten ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const LOCHWAND_QUELLEN = Object.freeze({
  schlitz: "nachgemessen (Schlitz 5 × 15, Raster 40 × 40 versetzt, Platte 5 mm) und mit einer eigenen, selbst konstruierten Platte 240 × 200 × 5 gegengeprüft",
  vierkant38: "38-mm-Lochwand aus Metall: Händlerangaben (z. B. Güde)",
  rund25: "US-Pegboard: Händlerangaben (¼-Zoll-Platte mit Löchern Ø 6,35; ⅛-Zoll-Platten haben Ø 4,8)",
  leiste: "Französische Leiste: generisches Prinzip ohne Rechteinhaber",
  schrauben: "ISO 273 mittel; ISO 15065 – https://cdn.standards.iteh.ai/samples/37365/57c8c6dac6864ac5a6f7bfa6fdd06111/ISO-15065-2005.pdf",
});

// Lochmaße ohne Spiel; teilungY beim Schlitz: Reihen alle 20 mm, belegt ist jede zweite (Schachbrett, „versetzt“)
export const SYSTEME = Object.freeze({
  schlitz: Object.freeze({ name: "Schlitze", loch: "langloch", breite: 5, tiefe: 15, teilungX: 20, teilungY: 20, versetzt: true }),
  vierkant38: Object.freeze({ name: "Vierkant 38", loch: "vierkant", breite: 10, tiefe: 10, teilungX: 38, teilungY: 38, versetzt: false }),
  rund25: Object.freeze({ name: "Rund 1 Zoll", loch: "rund", breite: 6.35, tiefe: 6.35, teilungX: 25.4, teilungY: 25.4, versetzt: false }),
  leiste: Object.freeze({ name: "Französische Leiste", loch: null }),
});
// Senkschrauben (Bohrung ISO 273 mittel, Senkung ISO 15065); buchse = Ø der Abstandshalter
export const SCHRAUBEN = Object.freeze({
  m4: Object.freeze({ name: "4 mm", bohrung: 4.5, kopf: 9.4, buchse: 12 }),
  m5: Object.freeze({ name: "5 mm", bohrung: 5.5, kopf: 10.4, buchse: 13 }),
});

export const RANDSTEG = 2; // Steg zwischen Loch bzw. Senkung und Plattenkante, mindestens
export const SCHRAUBSTEG = 2; // Steg zwischen Senkung bzw. Abstandshalter und dem nächsten Loch, mindestens
export const BOHR_REST = 1; // zylindrische Bohrung unter der Senkung, mindestens (sonst wird die Senkung flacher)
export const ECKRADIUS = 8; // Außenecken der Platte (wie an der Vergleichsplatte: 8), höchstens der Rand
export const SCHRAUB_TEILUNG = 200; // Senklöcher etwa alle 200 mm
// oben: Fläche über der Fase; hoeheMax: höher ist es keine Leiste mehr (dafür gibt es die Lochplatte)
export const LEISTE = Object.freeze({ staerkeMin: 6, oben: 1, ruecken: 10, hoehe: 60, staerke: 12, hoeheMax: 200 });
// Platz hinter der Platte, den die Halter dieses Plugins brauchen (Klemmfuß: Spiel + Rampe 2; Hakenstift: Spiel + Steg,
// beim Einschwenken nicht mehr – Test „Einschwenken“), bei Spiel 0,6 aufgerundet; darunter sagt es der Plan
export const PLATZ_HINTEN = Object.freeze({ schlitz: 3, vierkant38: 4, rund25: 3 });
export const DUENN_MIN = 1; // Spitze, Kante vorn und Wandabstand: dünner (aber nicht 0) hebt der Plan auf 1 mm
export const VORSCHAU_SCHNITTE = 150; // darüber zeigt die Vorschau den Rohling (V rechnet den Körper)
export const KACHELN_MAX = 4096; // Teile je Bau (Grenze des Vermittlers für mitgelieferte Plugins)
export const PLA_DICHTE = 1.24; // g/cm³
const GRUPPE = 32; // einbacken-Anfragen gleichzeitig (der Vermittler erlaubt 64)
const TOL = 1e-9;

export const ZAHL_FELDER = Object.freeze([
  Object.freeze({ id: "breite", name: "Breite", min: 40, max: 2000 }),
  Object.freeze({ id: "hoehe", name: "Höhe", min: 40, max: 2000 }),
  Object.freeze({ id: "staerke", name: "Stärke", min: 2, max: 30 }),
  Object.freeze({ id: "rand", name: "Rand", min: 3, max: 50 }),
  Object.freeze({ id: "lochspiel", name: "Lochspiel", min: 0, max: 0.6 }),
  Object.freeze({ id: "abstand", name: "Wandabstand", min: 0, max: 40 }),
  Object.freeze({ id: "kachelBreite", name: "Kachel B", min: 60, max: 600 }),
  Object.freeze({ id: "kachelHoehe", name: "Kachel H", min: 60, max: 600 }),
]);
export const lochwandVorgaben = () => ({ system: "schlitz", breite: 240, hoehe: 200, staerke: 5, rand: 10, lochspiel: 0.2, schrauben: "m5", abstand: 5, kachelBreite: 240, kachelHoehe: 200 });

// ── Mathe ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const BETT = Object.freeze({ ursprung: Object.freeze([0, 0, 0]), normale: Object.freeze([0, 0, 1]), xRichtung: Object.freeze([1, 0, 0]) });
export const verschiebung = (d) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
// Um 180° um Z gedreht, dann verschoben (die Drucklage bleibt)
export const gedrehtVerschoben = (d) => [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
// Gerundet, damit gleiche Kacheln gleiche Schlüssel haben (−0 → 0)
const r6 = (x) => Math.round(x * 1e6) / 1e6 + 0;
// Zahl kurz und deutsch („6,35“, „25,4“, „5“)
const mm = (x) => String(Math.round(x * 100) / 100).replace(".", ",");
const nein = (fehler, feld) => ({ ok: false, fehler, ...(feld !== undefined && { feld }) });
const nachYX = (a, b) => a[1] - b[1] || a[0] - b[0];

/** Raster längs einer Achse: n Löcher mittig, Mitte mindestens `rand` von der Kante; `rand` danach = tatsächlicher Rand. */
export function achse(laenge, rand, teilung) {
  const frei = laenge - 2 * rand;
  const n = frei < -TOL ? 0 : Math.floor(frei / teilung + TOL) + 1;
  const spann = Math.max(0, n - 1) * teilung;
  return { n, teilung, erste: -spann / 2, rand: (laenge - spann) / 2, laenge };
}

/**
 * Kacheln längs einer Achse: Schnitte mittig zwischen zwei Lochreihen, jedes Stück höchstens `max` lang, so wenige wie
 * möglich und so gleich wie möglich (der Rest geht an die mittleren Stücke). Stück = { von, anzahl, a, b }: Löcher
 * von … von + anzahl − 1, Kanten a … b in Plattenkoordinaten.
 */
export function teilen(ax, max) {
  const L = ax.laenge, p = ax.teilung, n = ax.n;
  if (L <= max + TOL) return { ok: true, stuecke: [{ von: 0, anzahl: n, a: -L / 2, b: L / 2 }] };
  const innen = Math.floor(max / p + TOL); // Löcher in einem inneren Stück (Breite anzahl · Teilung)
  const aussen = Math.floor((max - ax.rand + p / 2) / p + TOL); // im Randstück (Rand + halbe Teilung)
  if (n < 2 || innen < 1 || aussen < 1) return { ok: false, mindestens: n < 2 ? L : Math.max(p, ax.rand + p / 2) };
  let k = 2;
  while (2 * aussen + (k - 2) * innen < n) k++;
  const kap = Array.from({ length: k }, (_, t) => (t === 0 || t === k - 1 ? aussen : innen));
  const anz = new Array(k).fill(0);
  const reihe = [...Array(k).keys()].sort((x, y) => Math.abs(x - (k - 1) / 2) - Math.abs(y - (k - 1) / 2) || x - y);
  for (let i = 0; i < n; i++) {
    let best = -1;
    for (const t of reihe) if (anz[t] < kap[t] && (best < 0 || anz[t] < anz[best])) best = t;
    anz[best]++;
  }
  let von = 0;
  const stuecke = anz.map((c, t) => {
    const s = { von, anzahl: c, a: t === 0 ? -L / 2 : ax.erste + (von - 0.5) * p, b: t === k - 1 ? L / 2 : ax.erste + (von + c - 0.5) * p };
    von += c;
    return s;
  });
  return { ok: true, stuecke };
}

// Belegt das Raster den Platz (i, j)? Schlitze im Schachbrett: (i + j + versatz) gerade
const belegt = (g, i, j) => i >= 0 && j >= 0 && i < g.nx && j < g.ny && (g.versatz === null || (i + j + g.versatz) % 2 === 0);
export const lochAnzahl = (g) => (g.versatz === null ? g.nx * g.ny : Math.floor((g.nx * g.ny + (g.versatz === 0 ? 1 : 0)) / 2));
/** Lochmitten eines Kachel-Rasters (Kachelkoordinaten), zeilenweise von unten. */
export function lochPositionen(g) {
  const ps = [];
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) if (belegt(g, i, j)) ps.push([r6(g.erstX + i * g.px), r6(g.erstY + j * g.py)]);
  return ps;
}

/** Abstand von (dx, dy) – relativ zur Lochmitte – bis zum Rand des Lochs (innen ≤ 0). */
export function lochAbstand(loch, dx, dy) {
  if (loch.art === "langloch") return Math.hypot(dx, Math.max(Math.abs(dy) - (loch.tiefe - loch.breite) / 2, 0)) - loch.radius;
  if (loch.art === "vierkant") {
    const ax = Math.abs(dx) - loch.breite / 2, ay = Math.abs(dy) - loch.tiefe / 2;
    return ax <= 0 && ay <= 0 ? Math.max(ax, ay) : Math.hypot(Math.max(ax, 0), Math.max(ay, 0));
  }
  return Math.hypot(dx, dy) - loch.radius;
}

export function lochFlaeche(loch) {
  if (loch.art === "langloch") return Math.PI * loch.radius ** 2 + loch.breite * (loch.tiefe - loch.breite);
  if (loch.art === "vierkant") return loch.breite * loch.tiefe;
  return Math.PI * loch.radius ** 2;
}
/** Umriss mit Eckradien [unten links, unten rechts, oben rechts, oben links]. */
export const umrissFlaeche = (b, h, radien) => b * h - radien.reduce((s, r) => s + (1 - Math.PI / 4) * r * r, 0);
/** Was ein Senkloch wegnimmt: Bohrung über `laenge`, darüber die Senkung (Kegelstumpf) an der Vorderseite. */
export function senkVolumen(schraube, laenge) {
  const r = schraube.bohrung / 2, s = schraube.senkTiefe, R = r + s;
  return Math.PI * r * r * laenge + ((Math.PI * s) / 3) * (R * R + R * r + r * r) - Math.PI * r * r * s;
}

/** Kurven des Umrisses auf dem Bett (Z = 0), gegen den Uhrzeigersinn: Strecken und Viertelbögen an den runden Ecken. */
export function umrissKurven(b, h, radien) {
  const [lu, ru, ro, lo] = radien, x0 = -b / 2, x1 = b / 2, y0 = -h / 2, y1 = h / 2, s = Math.SQRT1_2;
  const k = [];
  const linie = (a, e) => k.push({ art: "linie", a: [a[0], a[1], 0], b: [e[0], e[1], 0] });
  const bogen = (r, mx, my, a, e, wx, wy) => r > 0 && k.push({ art: "bogen3", a: [a[0], a[1], 0], m: [mx + wx * r * s, my + wy * r * s, 0], b: [e[0], e[1], 0] });
  linie([x0 + lu, y0], [x1 - ru, y0]);
  bogen(ru, x1 - ru, y0 + ru, [x1 - ru, y0], [x1, y0 + ru], 1, -1);
  linie([x1, y0 + ru], [x1, y1 - ro]);
  bogen(ro, x1 - ro, y1 - ro, [x1, y1 - ro], [x1 - ro, y1], 1, 1);
  linie([x1 - ro, y1], [x0 + lo, y1]);
  bogen(lo, x0 + lo, y1 - lo, [x0 + lo, y1], [x0, y1 - lo], -1, 1);
  linie([x0, y1 - lo], [x0, y0 + lu]);
  bogen(lu, x0 + lu, y0 + lu, [x0, y0 + lu], [x0 + lu, y0], -1, -1);
  return k;
}

// ── Senklöcher ─────────────────────────────────────────────────────────────────────────────────────────────────

// Zielstellen längs einer Achse: Enden + etwa alle 200 mm
function verteilen(lo, hi) {
  const spann = hi - lo;
  if (spann < TOL) return [(lo + hi) / 2];
  const k = Math.max(2, Math.round(spann / SCHRAUB_TEILUNG) + 1);
  return Array.from({ length: k }, (_, u) => lo + (spann * u) / (k - 1));
}

/**
 * Senklöcher einer Kachel (Plattenkoordinaten): Zielstellen in den Ecken und etwa alle 200 mm, je der nächste freie
 * Rasterplatz – im Schlitzraster die Lücken des Schachbretts; sonst zwischen zwei Lochreihen (halbe Teilung in Y, in X
 * auf der Lochspalte oder mittig zwischen vier Löchern), so liegen die Senklöcher selbst in einem Raster; nur wenn dort
 * nichts frei ist (eine einzige Lochreihe), auch zwischen zwei Löchern einer Reihe. Frei heißt: Mitte mindestens
 * `kante` von jeder Kachelkante, Senkung bzw. Abstandshalter mindestens `frei` (Radius + Steg) von jedem Loch.
 * Gleichstand: näher an der Ziel-Y (Platten- bzw. Kachelrand oben/unten), dann näher an der Kachelmitte – beides
 * ändert sich beim Drehen um 180° nicht, gedrehte Kacheln wählen also gedrehte Plätze.
 * o = { gx, gy (Achsen), versetzt, loch, x: [a, b], y: [c, d], kante, frei }
 */
export function schraubenWaehlen(o) {
  const { gx, gy, loch } = o;
  const g = { nx: gx.n, ny: gy.n, versatz: o.versetzt ? 0 : null };
  const fein = o.versetzt ? 1 : 2; // Schritte je Teilung
  const sx = gx.teilung / fein, sy = gy.teilung / fein;
  const xlo = o.x[0] + o.kante, xhi = o.x[1] - o.kante, ylo = o.y[0] + o.kante, yhi = o.y[1] - o.kante;
  if (xhi < xlo - TOL || yhi < ylo - TOL) return [];
  const suchen = (nurZwischenReihen) => {
    const ks = [];
    for (let b = Math.ceil((ylo - gy.erste) / sy - TOL); b <= Math.floor((yhi - gy.erste) / sy + TOL); b++) {
      if (nurZwischenReihen && b % 2 === 0) continue;
      for (let a = Math.ceil((xlo - gx.erste) / sx - TOL); a <= Math.floor((xhi - gx.erste) / sx + TOL); a++) {
        if (a % fein === 0 && b % fein === 0 && belegt(g, a / fein, b / fein)) continue;
        const x = gx.erste + a * sx, y = gy.erste + b * sy;
        const i0 = Math.floor((x - gx.erste) / gx.teilung), j0 = Math.floor((y - gy.erste) / gy.teilung);
        let frei = true;
        for (let j = j0 - 1; j <= j0 + 2 && frei; j++)
          for (let i = i0 - 1; i <= i0 + 2 && frei; i++)
            if (belegt(g, i, j) && lochAbstand(loch, x - (gx.erste + i * gx.teilung), y - (gy.erste + j * gy.teilung)) < o.frei - TOL) frei = false;
        if (frei) ks.push([x, y]);
      }
    }
    return ks;
  };
  let kandidaten = suchen(!o.versetzt);
  if (!kandidaten.length && !o.versetzt) kandidaten = suchen(false);
  if (!kandidaten.length) return [];
  const mx = (o.x[0] + o.x[1]) / 2, my = (o.y[0] + o.y[1]) / 2;
  const gewaehlt = new Map();
  for (const ty of verteilen(ylo, Math.max(ylo, yhi)))
    for (const tx of verteilen(xlo, Math.max(xlo, xhi))) {
      let best = kandidaten[0], wert = null;
      for (const [x, y] of kandidaten) {
        const w = [(x - tx) ** 2 + (y - ty) ** 2, Math.abs(y - ty), (x - mx) ** 2 + (y - my) ** 2, y, x];
        if (!wert || vorher(w, wert)) {
          best = [x, y];
          wert = w;
        }
      }
      gewaehlt.set(`${r6(best[0])}|${r6(best[1])}`, best);
    }
  return [...gewaehlt.values()].sort(nachYX);
}
// Lexikografisch kleiner, mit Toleranz je Stelle
function vorher(w, v) {
  for (let i = 0; i < w.length; i++) if (Math.abs(w[i] - v[i]) > 1e-7) return w[i] < v[i];
  return false;
}

// ── Pläne (rein, ohne Kern) ────────────────────────────────────────────────────────────────────────────────────

// Vorgaben + Eingabe, geprüft (Grenzen wie die Felder) – die Eingabe bleibt unberührt
function lesen(eingabe) {
  if (eingabe === null || typeof eingabe !== "object") return nein("Lochwand: Parameter fehlen");
  const v = lochwandVorgaben(), p = {};
  for (const [id, name, werte] of [["system", "System", Object.keys(SYSTEME)], ["schrauben", "Schrauben", ["keine", ...Object.keys(SCHRAUBEN)]]]) {
    const x = eingabe[id] === undefined ? v[id] : eingabe[id];
    if (!werte.includes(x)) return nein(`${name}: erlaubt sind ${werte.join(", ")}`, id);
    p[id] = x;
  }
  for (const f of ZAHL_FELDER) {
    const x = eingabe[f.id] === undefined ? v[f.id] : eingabe[f.id];
    if (typeof x !== "number" || !Number.isFinite(x)) return nein(`${f.name}: Zahl erwartet`, f.id);
    if (x < f.min - TOL) return nein(`${f.name}: mindestens ${mm(f.min)} mm`, f.id);
    if (x > f.max + TOL) return nein(`${f.name}: höchstens ${mm(f.max)} mm`, f.id);
    p[f.id] = x;
  }
  return { ok: true, p };
}

// Senkung: so tief wie der Kopf, aber mindestens BOHR_REST zylindrische Bohrung darunter
function senkung(schr, laenge, hinweise) {
  const soll = (schr.kopf - schr.bohrung) / 2;
  const tiefe = Math.max(0, Math.min(soll, laenge - BOHR_REST));
  if (tiefe < soll - TOL) hinweise.push(`Senkung auf ${mm(tiefe)} mm gekürzt – der Schraubenkopf steht ${mm(soll - tiefe)} mm vor`);
  return { name: schr.name, bohrung: schr.bohrung, kopf: schr.bohrung + 2 * tiefe, senkTiefe: tiefe };
}

const lochText = (loch) => (loch.art === "rund" ? `Ø ${mm(loch.breite)}` : `${mm(loch.breite)} × ${mm(loch.tiefe)}`);
const material = (v) => ({ name: "Material", wert: `${mm(v / 1000)} cm³ · ≈ ${Math.round((v / 1000) * PLA_DICHTE)} g PLA (voll, 1,24 g/cm³)` });
const ZUBEHOER = Object.freeze({
  schlitz: "passt zu IKEA SKÅDIS (Haken für 5 mm Plattenstärke; keine Verbindung zu IKEA) – Original-Zubehör braucht mehr Platz dahinter, die IKEA-Platte steht mit Rand etwa 2 cm vor der Wand",
  vierkant38: "Haken für 38-mm-Metall-Lochwände greifen über ≈ 1 mm Blech – Stärke prüfen",
  rund25: "US-Pegboard-Haken für Löcher Ø 6,35 sind für ¼-Zoll-Platten (6,35 mm) gemacht – Stärke danach wählen",
  leiste: "Halter mit 45°-Gegenfase haken oben in die Kerbe zwischen Fase und Wand",
});

// Beschreibung eines Körpers als Schlüssel: alle Maße, gerundet
const schluessel = (plan, k) => JSON.stringify([plan.system, plan.staerke, plan.abstand, plan.fase, plan.loch, plan.schraube, r6(k.breite), r6(k.hoehe), k.radien, k.gitter, k.schrauben]);
const rohlingSchluessel = (plan, k) => JSON.stringify([plan.system === "leiste" ? "leiste" : "platte", plan.staerke, plan.fase, r6(k.breite), r6(k.hoehe), k.radien, plan.abstand > 0 && plan.schraube ? [plan.abstand, plan.schraube.buchse, k.schrauben] : null]);
// Dieselbe Kachel um 180° gedreht (Kachelmitte bleibt): Ecken tauschen, Raster und Senklöcher gespiegelt
function gedreht(k) {
  const g = k.gitter;
  return {
    ...k,
    radien: [k.radien[2], k.radien[3], k.radien[0], k.radien[1]],
    gitter: g && { ...g, erstX: r6(-(g.erstX + (g.nx - 1) * g.px)), erstY: r6(-(g.erstY + (g.ny - 1) * g.py)), versatz: g.versatz === null ? null : (g.versatz + g.nx + g.ny) % 2 },
    schrauben: k.schrauben.map(([x, y]) => [r6(-x), r6(-y)]).sort(nachYX),
  };
}
/** Volumen eines Körpers analytisch: Rohling (Umriss bzw. Leistenprofil, Abstandshalter) und voll (minus alle Löcher). */
export function koerperVolumen(plan, k) {
  const t = plan.staerke, n = k.schrauben.length;
  if (plan.system === "leiste") {
    const rohling = k.breite * (k.hoehe * t - plan.fase ** 2 / 2);
    return { rohling, voll: rohling - (n ? n * senkVolumen(plan.schraube, t) : 0) };
  }
  const buchsen = plan.abstand > 0 && n ? n * Math.PI * (plan.schraube.buchse / 2) ** 2 * plan.abstand : 0;
  const rohling = umrissFlaeche(k.breite, k.hoehe, k.radien) * t + buchsen;
  return { rohling, voll: rohling - (k.gitter ? lochAnzahl(k.gitter) * lochFlaeche(plan.loch) * t : 0) - (n ? n * senkVolumen(plan.schraube, t + plan.abstand) : 0) };
}
const koerperEintrag = (plan, k) => {
  const v = koerperVolumen(plan, k);
  return { schluessel: schluessel(plan, k), rohling: rohlingSchluessel(plan, k), breite: k.breite, hoehe: k.hoehe, radien: k.radien, gitter: k.gitter, schrauben: k.schrauben, loecher: k.gitter ? lochAnzahl(k.gitter) : 0, volumen: v.voll, rohlingVolumen: v.rohling };
};

// Kacheln → Körper: gleiche (auch gedrehte) Kacheln bekommen denselben Körper; der Körper liegt in der Lage mit dem
// kleineren Schlüssel, die andere Lage dreht das Teil um 180°
function koerperZuordnen(plan, kacheln) {
  const koerper = [], nachSchluessel = new Map();
  for (const k of kacheln) {
    const eigen = schluessel(plan, k), d = gedreht(k), andere = schluessel(plan, d);
    const drehen = andere < eigen;
    const s = drehen ? andere : eigen;
    if (!nachSchluessel.has(s)) {
      nachSchluessel.set(s, koerper.length);
      koerper.push(koerperEintrag(plan, drehen ? d : k));
    }
    k.koerper = nachSchluessel.get(s);
    k.gedreht = drehen;
  }
  return koerper;
}

function plattePlanen(p) {
  const sys = SYSTEME[p.system], s = p.lochspiel, hinweise = [];
  const loch = sys.loch === "rund" ? { art: "rund", breite: sys.breite + s, tiefe: sys.tiefe + s, radius: (sys.breite + s) / 2 } : { art: sys.loch, breite: sys.breite + s, tiefe: sys.tiefe + s, radius: sys.loch === "langloch" ? (sys.breite + s) / 2 : 0 };
  // Rand: Lochmitte bis Kante mindestens `rand`, Steg zur Kante mindestens RANDSTEG
  const randX = Math.max(p.rand, loch.breite / 2 + RANDSTEG), randY = Math.max(p.rand, loch.tiefe / 2 + RANDSTEG);
  const hochX = randX > p.rand + TOL, hochY = randY > p.rand + TOL;
  if (hochX || hochY) {
    const wert = hochX && hochY ? (Math.abs(randX - randY) < TOL ? `${mm(randX)} mm` : `${mm(randX)} / ${mm(randY)} mm (links-rechts / oben-unten)`) : `${mm(hochX ? randX : randY)} mm`;
    hinweise.push(`Rand${hochX && hochY ? "" : hochY ? " oben/unten" : " links/rechts"} auf ${wert} angehoben – ${mm(RANDSTEG)} mm Steg zur Kante`);
  }
  const gx = achse(p.breite, randX, sys.teilungX), gy = achse(p.hoehe, randY, sys.teilungY);
  if (!gx.n) return nein(`Rand ${mm(p.rand)} mm: bei ${mm(p.breite)} mm Breite passt kein Loch – höchstens ${mm(Math.max(3, p.breite / 2))} mm`, "rand");
  if (!gy.n) return nein(`Rand ${mm(p.rand)} mm: bei ${mm(p.hoehe)} mm Höhe passt kein Loch – höchstens ${mm(Math.max(3, p.hoehe / 2))} mm`, "rand");
  // Senklöcher; Wandabstand nur mit Schrauben (dünner als 1 mm wären die Abstandshalter Splitter)
  const schr = p.schrauben === "keine" ? null : SCHRAUBEN[p.schrauben];
  let abstand = schr ? p.abstand : 0;
  if (abstand > TOL && abstand < DUENN_MIN - TOL) {
    hinweise.push(`Wandabstand auf ${mm(DUENN_MIN)} mm angehoben – dünnere Abstandshalter wären Splitter`);
    abstand = DUENN_MIN;
  }
  const hinten = PLATZ_HINTEN[p.system];
  if (schr && abstand < hinten - TOL) hinweise.push(`Wandabstand ${mm(abstand)} mm: Lochwand-Halter greifen bis ${mm(hinten)} mm hinter die Platte – mindestens ${mm(hinten)} mm Abstand oder die Platte unterlegen`);
  const schraube = schr && { ...senkung(schr, p.staerke + abstand, hinweise), buchse: abstand > 0 ? schr.buchse : 0 };
  const kante = schr ? Math.max(p.rand, schr.kopf / 2 + RANDSTEG, abstand > 0 ? schr.buchse / 2 : 0) : 0;
  const frei = schr ? SCHRAUBSTEG + Math.max(schr.kopf / 2, abstand > 0 ? schr.buchse / 2 : 0) : 0;
  // Außenecken rund, höchstens so groß wie der Rand (und der Abstand der Senklöcher zur Kante)
  const radius = Math.min(ECKRADIUS, gx.rand, gy.rand, schr ? kante : Infinity);
  // Kacheln
  const tx = teilen(gx, p.kachelBreite), ty = teilen(gy, p.kachelHoehe);
  if (!tx.ok) return nein(`Kachel B ${mm(p.kachelBreite)} mm: so lässt sich die Platte nicht im Raster teilen – mindestens ${mm(tx.mindestens)} mm`, "kachelBreite");
  if (!ty.ok) return nein(`Kachel H ${mm(p.kachelHoehe)} mm: so lässt sich die Platte nicht im Raster teilen – mindestens ${mm(ty.mindestens)} mm`, "kachelHoehe");
  const anzahl = tx.stuecke.length * ty.stuecke.length;
  if (anzahl > KACHELN_MAX) return nein(`${anzahl} Kacheln – höchstens ${KACHELN_MAX}; größere Kacheln wählen`, "kachelBreite");
  const plan = { art: "platte", system: p.system, staerke: p.staerke, abstand, fase: 0, loch, schraube, rand: [gx.rand, gy.rand], radius };
  const kacheln = [], ohneSchrauben = [];
  const mehrere = anzahl > 1;
  for (const [j, sy] of ty.stuecke.entries())
    for (const [i, sx] of tx.stuecke.entries()) {
      const cx = (sx.a + sx.b) / 2, cy = (sy.a + sy.b) / 2;
      const ecke = (x, y) => (x && y ? radius : 0);
      const ix = i === tx.stuecke.length - 1, jy = j === ty.stuecke.length - 1;
      const schrauben = schr ? schraubenWaehlen({ gx, gy, versetzt: sys.versetzt, loch, x: [sx.a, sx.b], y: [sy.a, sy.b], kante, frei }).map(([x, y]) => [r6(x - cx), r6(y - cy)]) : [];
      if (schr && !schrauben.length) ohneSchrauben.push(kacheln.length + 1);
      kacheln.push({
        rolle: `kachel-${kacheln.length + 1}`,
        name: mehrere ? "Lochwand-Kachel" : "Lochwand",
        mitte: [r6(cx), r6(cy)],
        breite: sx.b - sx.a,
        hoehe: sy.b - sy.a,
        radien: [ecke(i === 0, j === 0), ecke(ix, j === 0), ecke(ix, jy), ecke(i === 0, jy)],
        gitter: { erstX: r6(gx.erste + sx.von * gx.teilung - cx), nx: sx.anzahl, px: gx.teilung, erstY: r6(gy.erste + sy.von * gy.teilung - cy), ny: sy.anzahl, py: gy.teilung, versatz: sys.versetzt ? (sx.von + sy.von) % 2 : null },
        schrauben: schrauben.sort(nachYX),
      });
    }
  if (ohneSchrauben.length) hinweise.push(`${ohneSchrauben.length === anzahl ? "Kein Platz" : `Kachel ${ohneSchrauben.slice(0, 6).join(", ")}${ohneSchrauben.length > 6 ? " …" : ""}: kein Platz`} für Senklöcher – Rand kleiner oder Platte größer`);
  if (p.system === "schlitz" && Math.abs(p.staerke - 5) > 0.5) hinweise.push(`Stärke ${mm(p.staerke)} mm – Haken für das Schlitzraster sind für 5 mm gemacht`);
  return fertigPlanen(plan, kacheln, hinweise, { gx, gy, tx, ty, p });
}

function leistePlanen(p) {
  const t = p.staerke, H = p.hoehe, hinweise = [];
  if (t < LEISTE.staerkeMin - TOL) return nein(`Französische Leiste: Stärke mindestens ${LEISTE.staerkeMin} mm – die 45°-Fase braucht Tiefe`, "staerke");
  if (H > LEISTE.hoeheMax + TOL) return nein(`Französische Leiste: höchstens ${LEISTE.hoeheMax} mm hoch – für eine Fläche die Lochplatte nehmen`, "hoehe");
  const fase = t - LEISTE.oben;
  const schr = p.schrauben === "keine" ? null : SCHRAUBEN[p.schrauben];
  const rueckenMin = leisteRuecken(p.schrauben);
  if (H - fase < rueckenMin - TOL) return nein(`Leiste: bei ${mm(t)} mm Stärke mindestens ${mm(fase + rueckenMin)} mm hoch – unter der Fase braucht die Wandseite ${mm(rueckenMin)} mm`, "hoehe");
  const k = Math.max(1, Math.ceil(p.breite / p.kachelBreite - TOL));
  const L = p.breite / k;
  const schraube = schr && { ...senkung(schr, t, hinweise), buchse: 0 };
  let xs = [];
  if (schr) {
    // zwei (und mehr) Senklöcher nur, wenn zwischen den äußeren Senkung + Steg Platz haben – sonst eins in der Mitte
    const e = Math.max(p.rand, schr.kopf / 2 + RANDSTEG), zwei = 2 * e + schr.kopf + SCHRAUBSTEG;
    if (L >= zwei - TOL) xs = verteilen(-L / 2 + e, L / 2 - e);
    else {
      xs = [0];
      hinweise.push(`Leistenstück ${mm(L)} mm: für zwei Senklöcher ${mm(e)} mm vom Ende zu kurz (ab ${mm(zwei)} mm) – eine Schraube in der Mitte`);
    }
  }
  // Senklöcher mittig in der Wandseite unter der Fase (sie reicht von −H/2 bis H/2 − Fase)
  const schrauben = xs.map((x) => [r6(x), r6(-fase / 2)]);
  const plan = { art: "platte", system: "leiste", staerke: t, abstand: 0, fase, loch: null, schraube, rand: [0, 0], radius: 0 };
  const kacheln = Array.from({ length: k }, (_, n) => ({
    rolle: `kachel-${n + 1}`,
    name: k > 1 ? "Wandleisten-Stück" : "Wandleiste",
    mitte: [r6(-p.breite / 2 + L / 2 + n * L), 0],
    breite: L,
    hoehe: H,
    radien: [0, 0, 0, 0],
    gitter: null,
    schrauben,
  }));
  return fertigPlanen(plan, kacheln, hinweise, { p, L });
}
/** Wandseite unter der Fase der Leiste, mindestens (mit Senkschrauben: Kopf + 2 Stege). */
export const leisteRuecken = (schrauben) => (schrauben === "keine" ? LEISTE.ruecken : Math.max(LEISTE.ruecken, SCHRAUBEN[schrauben].kopf + 2 * RANDSTEG));

// Körper zuordnen, Hülle, Volumen, Vorschau-Budget und Info-Zeilen
function fertigPlanen(plan, kacheln, hinweise, z) {
  const p = z.p;
  // Leisten-Stücke sind gleich ohne Drehung (die Fase gehört nach oben) – nur Platten dürfen sich gedreht teilen
  const koerper = plan.system === "leiste" ? leisteKoerper(plan, kacheln) : koerperZuordnen(plan, kacheln);
  const mitHaltern = plan.abstand > 0 && kacheln.some((k) => k.schrauben.length);
  const hoch = plan.staerke + (mitHaltern ? plan.abstand : 0);
  const volumen = kacheln.reduce((v, k) => v + koerper[k.koerper].volumen, 0);
  const schnitte = koerper.reduce((n, k) => n + k.loecher + k.schrauben.length * (plan.schraube && plan.schraube.senkTiefe > 0 ? 2 : 1), 0);
  const schraubenGesamt = kacheln.reduce((n, k) => n + k.schrauben.length, 0);
  const lochGesamt = kacheln.reduce((n, k) => n + koerper[k.koerper].loecher, 0);
  const info = [];
  if (plan.system === "leiste") {
    info.push({ name: "Leiste", wert: `${mm(p.breite)} × ${mm(p.hoehe)} × ${mm(plan.staerke)} mm, Fase 45° ${mm(plan.fase)} mm oben an der Wandseite` });
    info.push({ name: "Stücke", wert: kacheln.length > 1 ? `${kacheln.length} gleiche à ${mm(z.L)} mm (Stück bis ${mm(p.kachelBreite)} mm), ein Körper` : "ein Stück" });
  } else {
    const sys = SYSTEME[plan.system];
    info.push({ name: "Platte", wert: `${mm(p.breite)} × ${mm(p.hoehe)} × ${mm(plan.staerke)} mm${mitHaltern ? ` + Abstandshalter ${mm(plan.abstand)} mm` : ""}` });
    info.push({
      name: "Raster",
      wert: sys.versetzt
        ? `${lochGesamt} Schlitze ${lochText(plan.loch)} in ${z.gx.n} Spalten à 20 mm, je Spalte alle 40 mm, versetzt`
        : `${z.gx.n} × ${z.gy.n} = ${lochGesamt} Löcher ${lochText(plan.loch)}, Teilung ${mm(sys.teilungX)} mm`,
    });
    info.push({ name: "Rand", wert: `Lochmitte bis Kante ${mm(z.gx.rand)} / ${mm(z.gy.rand)} mm (links-rechts / oben-unten), Ecken R ${mm(plan.radius)}` });
    info.push({
      name: "Kacheln",
      wert: kacheln.length > 1 ? `${kacheln.length} Stück (${z.tx.stuecke.length} × ${z.ty.stuecke.length}) bis ${mm(p.kachelBreite)} × ${mm(p.kachelHoehe)} mm – ${koerper.length === 1 ? "alle gleich, ein Körper" : `${koerper.length} verschiedene Körper`}` : "ein Stück",
    });
  }
  if (plan.schraube) info.push({ name: "Schrauben", wert: `${schraubenGesamt} × Senkkopf ${plan.schraube.name}: Loch Ø ${mm(plan.schraube.bohrung)}, Senkung Ø ${mm(plan.schraube.kopf)}${mitHaltern ? `, Abstandshalter Ø ${mm(plan.schraube.buchse)}` : ""}` });
  info.push({ name: "Zubehör", wert: ZUBEHOER[plan.system] });
  info.push(material(volumen));
  for (const h of hinweise) info.push({ name: "Hinweis", wert: h });
  const b = p.breite / 2, h = p.hoehe / 2;
  return {
    ok: true,
    plan: {
      ...plan,
      koerper,
      kacheln: kacheln.map((k) => ({ rolle: k.rolle, name: k.name, koerper: k.koerper, gedreht: k.gedreht, anordnung: (k.gedreht ? gedrehtVerschoben : verschiebung)([k.mitte[0], k.mitte[1], 0]) })),
      huelle: { min: [-b, -h, 0], max: [b, h, hoch] },
      volumen,
      schnitte,
      vorschau: schnitte > VORSCHAU_SCHNITTE ? "umriss" : "voll",
    },
    info,
    hinweise,
  };
}
function leisteKoerper(plan, kacheln) {
  for (const x of kacheln) {
    x.koerper = 0;
    x.gedreht = false;
  }
  return [koerperEintrag(plan, kacheln[0])];
}

/**
 * Der Plan zu den Parametern – reine Daten. { ok: true, plan, info, hinweise } oder { ok: false, fehler, feld }.
 * @param {Record<string, unknown>} eingabe
 */
export function lochwandPlanen(eingabe) {
  const r = lesen(eingabe);
  if (!r.ok) return r;
  return r.p.system === "leiste" ? leistePlanen(r.p) : plattePlanen(r.p);
}

// ── Dialog ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const PLATTE_HINWEIS = "Lochwand-Platte – „B H S“ in mm tippen, Enter übernimmt; S wechselt das System";
export const LEISTE_HINWEIS = "Französische Leiste – „Länge Höhe Stärke“ in mm tippen, Enter übernimmt; S wechselt das System";

/** Was gerade nicht gilt, ist versteckt; die Leiste benennt ihre Felder um und hebt die Untergrenzen. */
export function lochwandFragen(p) {
  if (p.system === "leiste") {
    const fase = Math.max(0, (typeof p.staerke === "number" ? p.staerke : LEISTE.staerke) - LEISTE.oben);
    const ruecken = Object.hasOwn(SCHRAUBEN, p.schrauben) || p.schrauben === "keine" ? leisteRuecken(p.schrauben) : LEISTE.ruecken;
    return {
      hinweis: LEISTE_HINWEIS,
      verstecken: ["lochspiel", "abstand", "kachelHoehe"],
      felder: {
        breite: { name: "Länge" },
        hoehe: { name: "Leistenhöhe", min: Math.max(40, r6(fase + ruecken)), max: LEISTE.hoeheMax },
        staerke: { min: LEISTE.staerkeMin },
        rand: { name: "Rand (Schraube–Ende)" },
        kachelBreite: { name: "Stück bis" },
      },
    };
  }
  return { hinweis: PLATTE_HINWEIS, verstecken: p.schrauben === "keine" ? ["abstand"] : [] };
}

// ── Geometrie über den Kern der Zelle ──────────────────────────────────────────────────────────────────────────

const DRUCK_OBEN = Object.freeze([0, 0, 1]);
const lochWerkzeug = (plan) => {
  const l = plan.loch, h = plan.staerke + 1;
  if (l.art === "rund") return { art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: l.radius, hoehe: h };
  if (l.art === "vierkant") return { art: "quader", ecke: [-l.breite / 2, -l.tiefe / 2, -0.5], groesse: [l.breite, l.tiefe, h] };
  return { art: "rundquader", ebene: { ...BETT, ursprung: [0, 0, -0.5] }, mitte: [0, 0], breite: l.breite, tiefe: l.tiefe, radius: l.radius, hoehe: h };
};
const bohrWerkzeug = (plan) => ({ art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: plan.schraube.bohrung / 2, hoehe: plan.staerke + plan.abstand + 1 });
// Senkung 90° an der Vorderseite: Kegel von 0,5 unter dem Bett (r + 0,5) bis zur Bohrung
const senkWerkzeug = (plan) => ({ art: "kegel", rolle: "fase", basis: [0, 0, -0.5], achse: [0, 0, 1], radius1: plan.schraube.kopf / 2 + 0.5, radius2: plan.schraube.bohrung / 2, hoehe: plan.schraube.senkTiefe + 0.5 });

// Kopien eines Werkzeugs an Stellen (x, y) – in Gruppen, damit nie mehr als GRUPPE Anfragen offen sind
async function kopien(kern, werkzeug, stellen, o) {
  const hs = [];
  for (let i = 0; i < stellen.length; i += GRUPPE) {
    o.signal.throwIfAborted();
    hs.push(...(await Promise.all(stellen.slice(i, i + GRUPPE).map(([x, y]) => kern.einbacken(werkzeug, verschiebung([x, y, 0]))))));
  }
  return hs;
}

// Rohling: Leiste als Prisma (Profil in der YZ-Ebene, längs X); Platte als Umriss hochgezogen, dazu die Abstandshalter
async function rohlingBauen(kern, plan, k, o) {
  const t = plan.staerke;
  if (plan.system === "leiste") {
    const x = -k.breite / 2, H = k.hoehe / 2, c = plan.fase;
    const punkte = [[x, -H, 0], [x, H, 0], [x, H, t - c], [x, H - c, t], [x, -H, t]];
    return kern.werkzeug({ art: "prisma", ebene: { ursprung: punkte[0], normale: [1, 0, 0], xRichtung: [0, 1, 0] }, punkte, richtung: [1, 0, 0], hoehe: k.breite });
  }
  const kurven = [];
  for (const def of umrissKurven(k.breite, k.hoehe, k.radien)) kurven.push(await kern.kurve(def));
  const bereiche = await kern.regionen(BETT, kurven);
  if (bereiche.length !== 1) throw new Error(`Lochwand: der Umriss ergab ${bereiche.length} Bereiche statt einem`);
  let h = await kern.hochziehen(bereiche[0], t, { richtung: [0, 0, 1] });
  await kern.freigeben([...kurven, ...bereiche]);
  if (plan.abstand > 0 && k.schrauben.length) {
    // Abstandshalter 0,01 mm in die Platte versenkt (kein deckungsgleicher Anschluss)
    const buchse = await kern.cache.werkzeug({ art: "zylinder", basis: [0, 0, t - 0.01], achse: [0, 0, 1], radius: plan.schraube.buchse / 2, hoehe: plan.abstand + 0.01 });
    const hs = await kopien(kern, buchse, k.schrauben, o);
    const neu = await kern.vereinen(h, hs);
    await kern.freigeben([h, ...hs]);
    h = neu;
  }
  return h;
}
const rohlingHolen = (kern, plan, k, o) => kern.cache.teil(`rohling|${k.rohling}`, () => rohlingBauen(kern, plan, k, o));

/** Ein Körper voll: Rohling minus alle Löcher und Senklöcher in EINEM abziehen (Teil-Cache unter allen Maßen). */
export async function koerperBauen(kern, plan, k, o) {
  const rohling = await rohlingHolen(kern, plan, k, o);
  if (!k.loecher && !k.schrauben.length) return rohling;
  return kern.cache.teil(`voll|${k.schluessel}`, async () => {
    const schnitte = [];
    if (k.gitter) schnitte.push(...(await kopien(kern, await kern.cache.werkzeug(lochWerkzeug(plan)), lochPositionen(k.gitter), o)));
    if (k.schrauben.length) {
      schnitte.push(...(await kopien(kern, await kern.cache.werkzeug(bohrWerkzeug(plan)), k.schrauben, o)));
      if (plan.schraube.senkTiefe > 0) schnitte.push(...(await kopien(kern, await kern.cache.werkzeug(senkWerkzeug(plan)), k.schrauben, o)));
    }
    o.signal.throwIfAborted();
    const h = await kern.abziehen(rohling, schnitte);
    await kern.freigeben(schnitte);
    return h;
  });
}

const teilVon = (kachel, handle) => ({ rolle: kachel.rolle, name: kachel.name, handle, anordnung: [...kachel.anordnung], druckOben: [...DRUCK_OBEN], druckbar: true });

/** Alle Teile voll gebaut: je verschiedenem Körper ein Bau, die Kacheln nennen ihn. */
export async function lochwandTeile(kern, plan, o) {
  const handles = [];
  for (const [n, k] of plan.koerper.entries()) {
    o.signal.throwIfAborted();
    if (plan.koerper.length > 1) o.fortschritt(n / plan.koerper.length, `Körper ${n + 1} von ${plan.koerper.length}`);
    handles.push(await koerperBauen(kern, plan, k, o));
  }
  return { teile: plan.kacheln.map((t) => teilVon(t, handles[t.koerper])) };
}
/** Vorschau ohne Löcher: die Rohlinge (glatte Platte, Abstandshalter; die Leiste ganz). */
export async function lochwandUmriss(kern, plan, o) {
  const handles = [];
  for (const k of plan.koerper) {
    o.signal.throwIfAborted();
    handles.push(await rohlingHolen(kern, plan, k, o));
  }
  return { teile: plan.kacheln.map((t) => teilVon(t, handles[t.koerper])) };
}

// ── Skript-Hilfe und Beispiele (jedes zugleich ein Test über den echten Befehl) ─────────────────────────────────

// Antworten in einer gültigen Reihenfolge: zuerst System und Schrauben (die Wahl blendet Felder aus bzw. koppelt die
// Stärke), danach nur Felder, die zu diesem System gehören
function beispiel(werte, ergebnis) {
  const p = { ...lochwandVorgaben(), ...werte };
  const r = lochwandPlanen(p);
  if (!r.ok) throw new Error(`Lochwand-Beispiel „${ergebnis}“: ${r.fehler}`);
  const versteckt = new Set(lochwandFragen(p).verstecken);
  const felder = Object.keys(werte).filter((k) => k !== "system" && k !== "schrauben" && !versteckt.has(k));
  return {
    antworten: [`system=${p.system}`, `schrauben=${p.schrauben}`, ...felder.map((k) => `${k}=${werte[k]}`), "fertig"],
    ergebnis,
    erwartet: { neu: r.plan.kacheln.length, volumen: r.plan.volumen, min: r.plan.huelle.min, max: r.plan.huelle.max },
  };
}
export const LOCHWAND_BEISPIELE = Object.freeze([
  beispiel(
    { system: "schlitz", breite: 240, hoehe: 200, staerke: 5, rand: 10, lochspiel: 0.2, schrauben: "m5", abstand: 5, kachelBreite: 240, kachelHoehe: 200 },
    "Schlitzplatte 240 × 200 × 5: 60 Schlitze 5,2 × 15,2 in 12 Spalten, 4 Senklöcher 5 mm mit 5 mm Abstandshaltern, ein Stück",
  ),
  beispiel(
    { system: "vierkant38", breite: 200, hoehe: 200, staerke: 4, rand: 12, lochspiel: 0, schrauben: "keine", kachelBreite: 240, kachelHoehe: 240 },
    "Vierkant-Lochwand 200 × 200 × 4 ohne Schrauben: 5 × 5 Löcher 10 × 10 im 38-mm-Raster",
  ),
  beispiel(
    { system: "rund25", breite: 520, hoehe: 200, staerke: 5, rand: 10, lochspiel: 0.2, schrauben: "m4", abstand: 10, kachelBreite: 260, kachelHoehe: 200 },
    "Rundloch-Platte 520 × 200 mit 10 mm Abstandshaltern: zwei Kacheln 260 × 200 (ein Körper, eine Kachel gedreht)",
  ),
  beispiel(
    { system: "leiste", breite: 480, hoehe: 60, staerke: 12, rand: 20, schrauben: "m5", kachelBreite: 240 },
    "Französische Leiste 480 × 60 × 12 in zwei gleichen Stücken à 240 mm, je 2 Senklöcher",
  ),
]);

export const LOCHWAND_HILFE = Object.freeze({
  ablauf: [
    "Eine Frage in Schleife: „B H S“ (Breite, Höhe, Stärke in mm) mit Enter übernehmen; system=schlitz|vierkant38|rund25|leiste und schrauben=keine|m4|m5 als Gruppen, Seitenfelder mit „feld=wert“; „fertig“ legt die Platte bzw. ihre Kacheln an",
  ],
  hinweise: [
    "Systeme: schlitz = Schlitze 5 × 15 mm, Spalten alle 20 mm, in der Spalte alle 40 mm, jede zweite Spalte um 20 versetzt – passt zu IKEA SKÅDIS (keine Verbindung zu IKEA); vierkant38 = Vierkant 10 × 10 im 38-mm-Raster; rund25 = Ø 6,35 im 1-Zoll-Raster (25,4); leiste = Französische Leiste mit 45°-Fase oben an der Wandseite",
    "Wechsel des Systems setzt die Stärke: Leiste 12 mm und Höhe 60 mm, Platten 5 mm",
    "Felder: rand (Lochmitte bis Kante mindestens, Vorgabe 10; unter 2 mm Steg wird angehoben), lochspiel (Löcher und Schlitze größer, Vorgabe 0,2), abstand (Abstandshalter hinten um die Senklöcher, Vorgabe 5 – Lochwand-Halter greifen bis 3 mm, beim Vierkant 4 mm hinter die Platte; 0 = flach an der Wand, unter 1 wird 1), kachelBreite/kachelHoehe (größte Kachel, Vorgabe 240 × 200)",
    "Raster mittig, nur ganze Löcher; große Platten in Kacheln, deren Schnitte mittig zwischen zwei Lochreihen liegen – nie durch ein Loch; gleiche, auch um 180° gedrehte Kacheln sind EIN Körper",
    "Senklöcher (schrauben=m4|m5: Loch 4,5/5,5, Senkung 90° Ø 9,4/10,4) in den Ecken jeder Kachel, große Kacheln zusätzlich etwa alle 200 mm – immer auf freien Rasterplätzen",
    "Leiste: breite = Länge (gleiche Stücke bis kachelBreite), hoehe = Leistenhöhe (bis 200), staerke = Tiefe (mindestens 6), rand = Schraubenmitte bis Stückende; die Schrauben sitzen mittig unter der Fase, ein kurzes Stück bekommt eine in der Mitte",
    "Ergebnis: je Kachel ein Teil in Drucklage – Vorderseite auf dem Bett, Rückseite oben, ohne Stützen; zusammen mittig um den Ursprung (X waagrecht, Y an der Wand nach oben)",
    "Über 150 Schnitten zeigt die Vorschau nur die glatte Platte – vorschau=rechnen (V) baut den Körper, „fertig“ baut immer",
    "Später ändern: erzeuger.setzen {id, parameter} an einer Kachel – alle Kacheln rechnen mit",
  ],
});

// ── Halter (Bau-Stufe 2): Haken, Becher, Ablage mit gemeinsamer Aufnahme ──────────────────────────────────────
//
// Wandkoordinaten: X waagrecht, Y an der Wand nach oben, Z aus der Wand heraus. Die Vorderseite der Lochplatte bzw.
// der Wandleiste liegt bei Z = 0 (die Platte bei Z ∈ [−t, 0]), die Rückwand des Halters bei Z ∈ [0, d], der Halter
// davor; Unterkante bei Y = 0. Drucklage stehend wie an der Wand (Wand-Y → Druck-Z, Wand-Z → Druck −Y): Rückwand
// senkrecht, Hakenarm, Becherboden und Ablagebrett liegen auf dem Bett, die Aufnahme zeigt nach hinten (+Y).

export const HALTER_ARTEN = Object.freeze(["haken", "becher", "ablage"]);
export const HALTER_SYSTEME = Object.freeze(["schlitz", "vierkant38", "rund25", "leiste", "flach"]);
export const HALTER_UEBERLAPP = 0.5; // Teilkörper ragen so weit in den Nachbarn (kein deckungsgleicher Anschluss)
// Klemmfuß je Schlitz: zwei federnde Zinken mit Widerhaken hinter der Platte (Zinke 1,5, Widerhaken 0,6, Fußabstand
// 40 waagrecht und senkrecht: Halteprinzip der Klemmfüße als Idee; eigenes Profil). haken = wie weit der
// Widerhaken über die Kante des Nennschlitzes greift: das Spiel macht den Fuß schmaler, der Widerhaken wächst um
// spiel/2 mit (bei einer Platte mit Lochspiel 0,6 greift er noch 0,3). 10 hoch = gerader Teil des Schlitzes 5 × 15 (die
// runden Enden bleiben frei). plattenMax: Platte + Spiel höchstens so dick, sonst wären die oberen, unten 45° gefasten
// Füße hinter der Platte zu kurz.
export const KLEMMFUSS = Object.freeze({ zinke: 1.5, haken: 0.6, rampe: 2, hoehe: 10, teilung: 40, plattenMax: 7, oben: 3 });
// Stifte für Vierkant- und Rundlöcher: Rautenquerschnitt (alle Flächen 45°). Stützstift füllt das Loch seitlich (unten
// 1 mm flach auf dem Bett, oben luft mehr Luft – sonst sperrt er das Einschwenken); Hakenstift haken · Loch groß (Rund
// kleiner: sonst geht er bei ¼-Zoll-Platten nicht durch) mit Steg hinten nach oben (Dicke 0,3 · Loch, höchstens 3; ragt
// 0,2 · Loch, höchstens 2, über die Lochoberkante), hinten unten 45° gefast (höchstens bis zur Plattenrückseite). Die
// Rückwand endet auf der Mitte des Hakenstift-Lochs. plattenMax: bis dahin schwenkt der Halter ein (Test „Einschwenken“,
// mit Reserve: Vierkant geht bis 8,5, Rund bis 7). Die Unterkante der Hakenstift-Raute bleibt in der Platte waagrecht
// (Auflage und Sperre, siehe oben) – die Fase beginnt nie vor der Plattenrückseite, auch wenn die Kante beim Druck frei hängt.
export const STIFT = Object.freeze({
  haken: Object.freeze({ vierkant38: 0.7, rund25: 0.6 }),
  steg: 0.3, stegMax: 3, ueber: 0.2, ueberMax: 2, flach: 0.5, luft: 1,
  plattenMax: Object.freeze({ vierkant38: 8, rund25: 6.35 }),
});
// Senkschrauben 4 mm für flach und leiste (Loch ISO 273 mittel 4,5, Senkung ISO 15065 Ø 9,4; Kernloch 3 in der
// Gegenleiste); zone = Streifen oben in der Rückwand, in dem die Schrauben sitzen
export const HALTER_SCHRAUBE = Object.freeze({ name: "4 mm", bohrung: 4.5, kopf: 9.4, senkTiefe: 2.45, kernloch: 3, zone: 14 });
export const RUECKWAND = Object.freeze({ min: 3, max: 6, schrauben: 3.5, breite: 30 });
export const STUETZE = Object.freeze({ max: 60, teilung: 200, min: 3 });
export const HALTER_VORSCHAU = 24; // Aufnahme-Teile; darüber zeigt die Vorschau den Rohling
export const GEGENLEISTE_ABSTAND = 10; // zwischen Halter und Gegenleiste auf dem Bett

// Zahlen je Art: Grenzen wie die Felder (Plattenstärke 2–30: bis 10 für Lochplatten, 6–30 als Leistenstärke)
export const HALTER_FELDER = Object.freeze({
  gemeinsam: Object.freeze([
    Object.freeze({ id: "plattenstaerke", name: "Plattenstärke", min: 2, max: 30 }),
    Object.freeze({ id: "spiel", name: "Spiel", min: 0, max: 0.6 }),
  ]),
  haken: Object.freeze([
    Object.freeze({ id: "laenge", name: "Länge", min: 15, max: 150 }),
    Object.freeze({ id: "breite", name: "Breite", min: 6, max: 60 }),
    Object.freeze({ id: "staerke", name: "Stärke", min: 3, max: 15 }),
    Object.freeze({ id: "lippe", name: "Lippe", min: 0, max: 40 }),
  ]),
  becher: Object.freeze([
    Object.freeze({ id: "innen", name: "Innenmaß", min: 15, max: 200 }),
    Object.freeze({ id: "tiefe", name: "Tiefe", min: 15, max: 200 }),
    Object.freeze({ id: "hoehe", name: "Höhe", min: 15, max: 250 }),
    Object.freeze({ id: "wand", name: "Wand", min: 0.8, max: 5 }),
    Object.freeze({ id: "boden", name: "Boden", min: 0.8, max: 5 }),
  ]),
  ablage: Object.freeze([
    Object.freeze({ id: "breite", name: "Breite", min: 30, max: 500 }),
    Object.freeze({ id: "tiefe", name: "Tiefe", min: 20, max: 300 }),
    Object.freeze({ id: "staerke", name: "Stärke", min: 2, max: 10 }),
    Object.freeze({ id: "lippe", name: "Lippe", min: 0, max: 40 }),
    Object.freeze({ id: "kachelBreite", name: "Stück bis", min: 60, max: 500 }),
  ]),
});
export const HALTER_FORMEN = Object.freeze({ haken: Object.freeze(["einfach", "doppelt", "gabel"]), becher: Object.freeze(["rund", "eckig"]) });
const HALTER_SCHALTER = Object.freeze({ haken: [], becher: ["schlitz"], ablage: ["stuetzen"] });
export const halterVorgaben = (art) => ({
  system: "schlitz",
  plattenstaerke: 5,
  spiel: 0.2,
  ...(art === "haken"
    ? { form: "einfach", laenge: 40, breite: 12, staerke: 5, lippe: 10 }
    : art === "becher"
      ? { form: "rund", innen: 60, tiefe: 60, hoehe: 80, wand: 1.6, boden: 1.6, schlitz: false }
      : { breite: 120, tiefe: 80, staerke: 4, lippe: 8, stuetzen: true, kachelBreite: 240 }),
});
// Plattenstärke je System (Schlitz bis 10 – genauer: Platte + Spiel bis 7 –, Stifte bis zur Einschwenk-Grenze, Leiste
// 6–30); die Wahl des Systems koppelt sie (Leiste 12 wie die Wandleiste der Art platte, sonst 5)
export const PLATTEN_GRENZEN = Object.freeze({ schlitz: [2, 10], vierkant38: [2, STIFT.plattenMax.vierkant38], rund25: [2, STIFT.plattenMax.rund25], leiste: [LEISTE.staerkeMin, 30], flach: [2, 30] });

// Vorgaben + Eingabe, geprüft – die Eingabe bleibt unberührt
function halterLesen(art, eingabe) {
  if (!HALTER_ARTEN.includes(art)) return nein(`Halter: unbekannte Art „${String(art)}“`);
  if (eingabe === null || typeof eingabe !== "object") return nein("Halter: Parameter fehlen");
  const v = halterVorgaben(art), p = {};
  const wahlen = [["system", "System", HALTER_SYSTEME], ...(HALTER_FORMEN[art] ? [["form", "Form", HALTER_FORMEN[art]]] : [])];
  for (const [id, name, werte] of wahlen) {
    const x = eingabe[id] === undefined ? v[id] : eingabe[id];
    if (!werte.includes(x)) return nein(`${name}: erlaubt sind ${werte.join(", ")}`, id);
    p[id] = x;
  }
  for (const id of HALTER_SCHALTER[art]) {
    const x = eingabe[id] === undefined ? v[id] : eingabe[id];
    if (typeof x !== "boolean") return nein(`${id === "schlitz" ? "Schlitz" : "Stützen"}: an oder aus erwartet`, id);
    p[id] = x;
  }
  for (const f of [...HALTER_FELDER.gemeinsam, ...HALTER_FELDER[art]]) {
    const x = eingabe[f.id] === undefined ? v[f.id] : eingabe[f.id];
    if (typeof x !== "number" || !Number.isFinite(x)) return nein(`${f.name}: Zahl erwartet`, f.id);
    if (x < f.min - TOL) return nein(`${f.name}: mindestens ${mm(f.min)} mm`, f.id);
    if (x > f.max + TOL) return nein(`${f.name}: höchstens ${mm(f.max)} mm`, f.id);
    p[f.id] = x;
  }
  return { ok: true, p };
}

/** Rasterweite der Aufnahme je System: Füße bzw. Stifte im Abstand x/y, Rückwand mindestens `breite` breit. */
export function halterRaster(system) {
  if (system === "schlitz") return { x: KLEMMFUSS.teilung, y: KLEMMFUSS.teilung, breite: SYSTEME.schlitz.teilungX };
  if (system === "vierkant38" || system === "rund25") return { x: SYSTEME[system].teilungX, y: SYSTEME[system].teilungY, breite: SYSTEME[system].teilungX };
  return { x: 0, y: 0, breite: RUECKWAND.breite };
}
const mittig = (n, teilung) => Array.from({ length: n }, (_, i) => r6((i - (n - 1) / 2) * teilung));

/** Volumen eines Klemmfußes hinter der Rückwand (zwei Zinken mit Widerhaken-Rampe), gefast: Unterseite 45°. */
export function klemmfussVolumen(k, gefast) {
  const { zinke: z, haken: h, rampe: r, a, laenge: L, hoehe: H } = k;
  if (!gefast) return 2 * H * (z * L + (h * r) / 2);
  // Höhe hinter der Rückwand H + Z (Z ≤ 0); Breite je Zinke z, auf der Rampe z + h · (Z + L)/r
  const vorn = z * (H * a - (a * a) / 2);
  const rampe = z * ((H - L) * r + (r * r) / 2) + h * (((H - L) * r) / 2 + (r * r) / 3);
  return 2 * (vorn + rampe);
}
/**
 * Volumen der Stifte außerhalb der Rückwand: Stützstift (Raute, unten und oben flach) und Hakenstift (Raute + Steg −
 * Fase hinten unten f³/3; dazu die Rautenspitze über der Rückwand-Oberkante = Lochmitte, die im Überlapp vor z = 0 liegt).
 */
export function stiftVolumen(s) {
  const stuetz = ((s.raute * s.raute) / 2 - s.flach * s.flach - s.luft * s.luft) * s.t;
  const steg = s.stegBreite * s.steg * (s.lochmass / 2 + s.ueber - s.hakenY) - s.steg * ((s.stegBreite * s.rauteH) / 2 - (s.stegBreite * s.stegBreite) / 4);
  const spitze = Math.max(0, s.hakenY + s.rauteH / 2) ** 2 * HALTER_UEBERLAPP;
  return { stuetz, haken: ((s.rauteH * s.rauteH) / 2) * (s.t + s.spiel + s.steg) + steg + spitze - s.fase ** 3 / 3 };
}

/**
 * Aufnahme auf der Rückseite: Füße, Stifte oder Senklöcher (Wandkoordinaten, X um die Mitte, Y ab Unterkante) und die
 * Höhe der Rückwand (mindestens `hoeheMin`, was der Halter selbst braucht). { ok, aufnahme, hoehe, hinten, oben }:
 * hinten = wie weit die Aufnahme hinter Z = 0 reicht, oben = Oberkante aller Teile der Aufnahme.
 */
export function aufnahmePlanen(p, W, d, hoeheMin) {
  const t = p.plattenstaerke, s = p.spiel, sys = p.system;
  const [tMin, tMax] = PLATTEN_GRENZEN[sys];
  const stifte = sys === "vierkant38" || sys === "rund25";
  if (sys !== "flach" && (t < tMin - TOL || t > tMax + TOL)) {
    const warum = stifte && t > tMax ? ` – dicker lässt sich der Hakenstift nicht einschwenken` : "";
    return nein(`${sys === "leiste" ? "Leistenstärke" : "Plattenstärke"} ${mm(t)} mm: ${SYSTEME[sys].name} ${mm(tMin)}–${mm(tMax)} mm${warum}`, "plattenstaerke");
  }
  if (sys === "schlitz") {
    const K = KLEMMFUSS, a = t + s;
    if (a > K.plattenMax + TOL) return nein(`Schlitze: Platte höchstens ${mm(K.plattenMax - s)} mm – dicker würden die oberen, unten 45° gefasten Klemmfüße hinter der Platte zu kurz`, "plattenstaerke");
    const breite = SYSTEME.schlitz.breite - s; // Außenmaß beider Zinken
    const haken = r6(K.haken + s / 2); // greift immer K.haken über die Kante des Nennschlitzes
    const rand = breite / 2 + haken + RANDSTEG;
    const hoehe = Math.max(hoeheMin, K.hoehe + K.teilung + K.oben);
    const reihen = Math.floor((hoehe - K.hoehe - K.oben) / K.teilung + TOL) + 1;
    const spalten = Math.max(1, Math.floor((W - 2 * rand) / K.teilung + TOL) + 1);
    const fuesse = [];
    for (let j = 0; j < reihen; j++) for (const x of mittig(spalten, K.teilung)) fuesse.push([x, r6(K.hoehe / 2 + j * K.teilung)]);
    const k = { art: "klemmfuss", zinke: K.zinke, haken, rampe: K.rampe, hoehe: K.hoehe, breite: r6(breite), spalt: r6(breite - 2 * K.zinke), a: r6(a), laenge: r6(a + K.rampe), spalten, reihen, fuesse };
    return { ok: true, aufnahme: k, hoehe, hinten: k.laenge, oben: hoehe, teile: 2 * fuesse.length, volumen: spalten * (klemmfussVolumen(k, false) + (reihen - 1) * klemmfussVolumen(k, true)) };
  }
  if (stifte) {
    const S = SYSTEME[sys], D = S.breite, teilung = S.teilungX;
    const raute = D - s, rauteH = r6(STIFT.haken[sys] * raute), steg = r6(Math.min(STIFT.stegMax, STIFT.steg * D));
    const y0 = r6(raute / 2 - STIFT.flach); // Lochmitte der unteren Reihe: der Stützstift steht unten 1 mm flach auf dem Bett
    let k = 1;
    while (y0 + k * teilung < hoeheMin - TOL) k++;
    const hoehe = r6(y0 + k * teilung); // Oberkante = Mitte des Lochs mit dem Hakenstift (darüber schwenkt der Halter ein)
    const spalten = Math.max(1, Math.floor((W - 2 * (raute / 2 + RANDSTEG)) / teilung + TOL) + 1);
    const xs = mittig(spalten, teilung);
    const hinten = r6(t + s + steg), fase = r6(Math.min(s + steg, rauteH / 2)); // Fase hinten unten am Hakenstift, nur hinter der Platte
    const st = {
      art: "stifte", loch: S.loch, lochmass: D, raute: r6(raute), rauteH, flach: STIFT.flach, luft: STIFT.luft, t, spiel: s,
      hakenY: r6(-D / 2 + s / 2 + rauteH / 2), steg, stegBreite: r6(rauteH / 2), ueber: r6(Math.min(STIFT.ueberMax, STIFT.ueber * D)),
      fase,
      frei: r6(hinten - fase), // so weit läuft die Unterkante des Hakenstifts waagrecht hinter die Rückwand – beim Druck hängt sie frei
      teilung, abstandY: r6(k * teilung), spalten, reihen: 2, stuetzen: xs.map((x) => [x, y0]), haken: xs.map((x) => [x, r6(y0 + k * teilung)]),
    };
    const v = stiftVolumen(st);
    return { ok: true, aufnahme: st, hoehe, hinten, oben: r6(hoehe + D / 2 + st.ueber), teile: 2 * spalten, volumen: spalten * (v.stuetz + v.haken) };
  }
  // flach und leiste: zwei Senklöcher 4 mm im Streifen oben (bei der Leiste in die Gegenleiste geschraubt)
  const Z = HALTER_SCHRAUBE, hoehe = hoeheMin + Z.zone, x = r6(W / 2 - (Z.kopf / 2 + RANDSTEG));
  const schrauben = { art: "schrauben", bohrung: Z.bohrung, kopf: Z.kopf, senkTiefe: Z.senkTiefe, stellen: [[-x, r6(hoehe - Z.zone / 2)], [x, r6(hoehe - Z.zone / 2)]] };
  return { ok: true, aufnahme: schrauben, hoehe, hinten: 0, oben: hoehe, teile: 4, volumen: -2 * senkVolumen(schrauben, d) };
}

// Kreissegment hinter einer Sehne im Abstand δ von der Mitte; Streifen |x| ≤ a einer Halbscheibe
const segment = (R, delta) => R * R * Math.acos(delta / R) - delta * Math.sqrt(R * R - delta * delta);
const streifen = (R, a) => a * Math.sqrt(R * R - a * a) + R * R * Math.asin(a / R);

// Körper vor der Rückwand (Wandkoordinaten) als Bausteine: „profil“ = Profil (z, y) längs X von x0 bis x1, „quader“,
// „zylinder“ (senkrecht). plus wird mit der Rückwand vereint, minus danach abgezogen; volumen = was vor der Rückwand
// (Z > d) dazukommt, analytisch. breite = Breite des Körpers (die Rückwand ist mindestens so breit).
function hakenKoerper(p, d, rasterBreite) {
  const b = p.breite, L = p.laenge, st = p.staerke, lip = p.lippe, ov = HALTER_UEBERLAPP;
  const lt = r6(Math.min(st, L / 3)); // Dicke der Spitze
  const k = r6(Math.min(st, (L - lt) / 2)); // Kehle 45° zwischen Arm und Rückwand
  // Arm auf dem Bett, Spitze vorn nach oben, Kehle oben an der Rückwand – ein Profil, längs X
  const profil = (lip > 0 ? [[d - ov, 0], [d + L, 0], [d + L, st + lip], [d + L - lt, st + lip], [d + L - lt, st]] : [[d - ov, 0], [d + L, 0], [d + L, st]]).concat([[d + k, st], [d - ov, st + k + ov]]).map(([z, y]) => [r6(z), r6(y)]);
  const flaeche = L * st + (lip > 0 ? lt * lip : 0) + (k * k) / 2;
  const breite = p.form === "einfach" ? b : 3 * b;
  const W = r6(Math.max(rasterBreite, breite));
  const plus = [], minus = [];
  let volumen = breite * flaeche, text = `Arm ${mm(L)} × ${mm(b)} × ${mm(st)} mm (Länge × Breite × Stärke)`;
  if (p.form === "doppelt") {
    const xa = W / 2 - b / 2; // zwei Arme an den Kanten der Rückwand
    for (const x of [-xa, xa]) plus.push({ art: "profil", x0: r6(x - b / 2), x1: r6(x + b / 2), punkte: profil });
    volumen = 2 * b * flaeche;
    text = `zwei Arme ${mm(L)} × ${mm(b)} × ${mm(st)} mm, Mitten ${mm(2 * xa)} mm auseinander`;
  } else {
    plus.push({ art: "profil", x0: r6(-breite / 2), x1: r6(breite / 2), punkte: profil });
    if (p.form === "gabel") {
      const rg = r6(Math.max(k + 2, L / 3)); // Schlitz von der Spitze bis rg vor die Rückwand
      minus.push({ art: "quader", min: [r6(-b / 2), -1, r6(d + rg)], max: [r6(b / 2), r6(st + lip + 1), r6(d + L + 1)] });
      volumen -= b * ((L - rg) * st + (lip > 0 ? lt * lip : 0));
      text = `Gabel ${mm(L)} × ${mm(breite)} × ${mm(st)} mm, Schlitz ${mm(b)} × ${mm(L - rg)} mm`;
    }
  }
  text += lip > 0 ? `, Spitze ${mm(lip)} mm hoch` : ", ohne Spitze";
  return { plus, minus, volumen, breite: W, vorne: r6(d + L), oben: r6(Math.max(st + lip, st + k)), hoeheMin: r6(st + k + 1), text };
}

function becherKoerper(p, d, rasterBreite) {
  const a = p.innen, w = p.wand, bd = p.boden, h = p.hoehe, ov = HALTER_UEBERLAPP;
  const ws = r6(Math.min(Math.max(a / 4, 6), 20, a / 2)); // Schlitz vorn
  const plus = [], minus = [];
  let volumen, breite, vorne, text;
  if (p.form === "rund") {
    // Mitte so, dass der Becher w/2 in die Rückwand ragt und der Innenraum w/2 davor endet
    const Ri = a / 2, Ro = Ri + w, zc = r6(d + Ri + w / 2);
    plus.push({ art: "zylinder", x: 0, z: zc, radius: r6(Ro), y0: 0, y1: h });
    minus.push({ art: "zylinder", x: 0, z: zc, radius: r6(Ri), y0: bd, y1: r6(h + 1) });
    volumen = (Math.PI * Ro * Ro - segment(Ro, zc - d)) * h - Math.PI * Ri * Ri * (h - bd);
    if (p.schlitz) {
      minus.push({ art: "quader", min: [r6(-ws / 2), bd, zc], max: [r6(ws / 2), r6(h + 1), r6(zc + Ro + 1)] });
      volumen -= (streifen(Ro, ws / 2) - streifen(Ri, ws / 2)) * (h - bd);
    }
    breite = r6(2 * Ro);
    vorne = r6(zc + Ro);
    text = `rund, innen Ø ${mm(a)} × ${mm(h - bd)} tief`;
  } else {
    const tf = p.tiefe;
    plus.push({ art: "quader", min: [r6(-a / 2 - w), 0, r6(d - ov)], max: [r6(a / 2 + w), h, r6(d + 2 * w + tf)] });
    minus.push({ art: "quader", min: [r6(-a / 2), bd, r6(d + w)], max: [r6(a / 2), r6(h + 1), r6(d + w + tf)] });
    volumen = (a + 2 * w) * (tf + 2 * w) * h - a * tf * (h - bd);
    if (p.schlitz) {
      minus.push({ art: "quader", min: [r6(-ws / 2), bd, r6(d + w + tf - ov)], max: [r6(ws / 2), r6(h + 1), r6(d + 2 * w + tf + ov)] });
      volumen -= ws * w * (h - bd);
    }
    breite = r6(a + 2 * w);
    vorne = r6(d + 2 * w + tf);
    text = `eckig, innen ${mm(a)} × ${mm(tf)} × ${mm(h - bd)} tief`;
  }
  text += `, Wand ${mm(w)}, Boden ${mm(bd)}${p.schlitz ? `, Schlitz vorn ${mm(ws)} breit` : ""}`;
  return { plus, minus, volumen, breite: r6(Math.max(rasterBreite, breite)), vorne, oben: h, hoeheMin: h, text };
}

function ablageKoerper(p, d, rasterBreite) {
  const B = p.breite, T = p.tiefe, s = p.staerke, lip = p.lippe, ov = HALTER_UEBERLAPP;
  const lt = r6(Math.min(s, T / 4)); // Dicke der Kante vorn
  const profil = (lip > 0 ? [[d - ov, 0], [d + T, 0], [d + T, s + lip], [d + T - lt, s + lip], [d + T - lt, s], [d - ov, s]] : [[d - ov, 0], [d + T, 0], [d + T, s], [d - ov, s]]).map(([z, y]) => [r6(z), r6(y)]);
  const plus = [{ art: "profil", x0: r6(-B / 2), x1: r6(B / 2), punkte: profil }];
  let volumen = B * (T * s + (lip > 0 ? lt * lip : 0)), g = 0, text = `${mm(B)} × ${mm(T)} × ${mm(s)} mm${lip > 0 ? `, Kante vorn ${mm(lip)} mm hoch` : ""}`;
  if (p.stuetzen) {
    // Stützdreiecke 45° auf dem Brett an der Rückwand: an beiden Enden und etwa alle 200 mm
    g = r6(Math.min(T - lt - 1, STUETZE.max));
    const tg = r6(Math.max(STUETZE.min, s)), n = Math.max(2, Math.ceil(B / STUETZE.teilung) + 1);
    const dreieck = [[d - ov, s - ov], [d + g + ov, s - ov], [d - ov, s + g + ov]].map(([z, y]) => [r6(z), r6(y)]);
    for (let i = 0; i < n; i++) {
      const xm = -B / 2 + tg / 2 + (i * (B - tg)) / (n - 1);
      plus.push({ art: "profil", x0: r6(xm - tg / 2), x1: r6(xm + tg / 2), punkte: dreieck });
    }
    volumen += (n * tg * g * g) / 2;
    text += `, ${n} Stützdreiecke 45° (${mm(g)} mm)`;
  }
  return { plus, minus: [], volumen, breite: r6(Math.max(rasterBreite, B)), vorne: r6(d + T), oben: r6(Math.max(s + lip, s + g)), hoeheMin: r6(s + g + 1), text };
}

const HALTER_NAMEN = Object.freeze({ haken: "Lochwand-Haken", becher: "Lochwand-Becher", ablage: "Lochwand-Ablage" });
const FORM_NAMEN = Object.freeze({ einfach: "Haken", doppelt: "Doppelhaken", gabel: "Gabelhaken", rund: "Becher", eckig: "Becher" });

function aufnahmeText(sys, A, p, d) {
  if (A.art === "klemmfuss") return `${A.fuesse.length} Klemmfüße (${A.spalten} × ${A.reihen}, Raster 40 mm) für Schlitze 5 × 15: Zinken ${mm(A.zinke)} mm, Widerhaken greift ${mm(KLEMMFUSS.haken)} mm über die Schlitzkante, ${mm(A.laenge - p.plattenstaerke)} mm hinter ${mm(p.plattenstaerke)} mm Platte – passt zu IKEA SKÅDIS (keine Verbindung zu IKEA)`;
  if (A.art === "stifte") return `${A.spalten} Hakenstift${A.spalten > 1 ? "e" : ""} oben + ${A.spalten} Stützstift${A.spalten > 1 ? "e" : ""} unten (Raute ${mm(A.raute)} mm, ${mm(A.abstandY)} mm übereinander) für ${SYSTEME[sys].name}${sys === "rund25" ? " (Löcher Ø 6,35)" : ""}, ${mm(p.plattenstaerke)} mm Platte – etwa 30–40° schräg einsetzen (unten von der Wand weg), dann einschwenken; braucht ${mm(PLATZ_HINTEN[sys])} mm Platz hinter der Platte`;
  if (sys === "leiste") return `Gegenleiste 45° als zweites Teil für die Wandleiste ${mm(p.plattenstaerke)} mm – mit 2 Senkschrauben ${HALTER_SCHRAUBE.name} × bis ${mm(Math.floor(d + p.plattenstaerke - p.spiel - 1))} mm anschrauben (Kernloch Ø ${mm(HALTER_SCHRAUBE.kernloch)})`;
  return `2 Senklöcher ${HALTER_SCHRAUBE.name} oben (Loch Ø ${mm(HALTER_SCHRAUBE.bohrung)}, Senkung 90° Ø ${mm(HALTER_SCHRAUBE.kopf)}) – für eigene Adapter`;
}
export const HALTER_DRUCK = "stehend wie an der Wand, Aufnahme nach hinten – ohne Stützen";
/** Zeile „Druck“: mit Hakenstiften dazu die eine Kante, die beim Druck frei hängt (sie trägt und sperrt in der Platte). */
export function druckText(A) {
  if (A.art !== "stifte") return HALTER_DRUCK;
  return `${HALTER_DRUCK}; nur die Unterkante ${A.spalten > 1 ? "der Hakenstifte" : "des Hakenstifts"} hängt ${mm(A.frei)} mm frei (sie trägt und sperrt in der Platte) und wird etwas rau – wer sie glatt will, druckt dort mit Stützen`;
}

/**
 * Plan eines Halters – reine Daten. { ok: true, plan, info, hinweise } oder { ok: false, fehler, feld }.
 * @param {"haken" | "becher" | "ablage"} art
 * @param {Record<string, unknown>} eingabe
 */
export function halterPlanen(art, eingabe) {
  const r = halterLesen(art, eingabe);
  if (!r.ok) return r;
  const sys = r.p.system, raster = halterRaster(sys), hinweise = [];
  const schrauben = sys === "flach" || sys === "leiste";
  // Ablage: gleiche Stücke bis kachelBreite, jedes ein ganzer Halter mit eigener Aufnahme (Formwerk kennt keinen Drucker)
  const stuecke = art === "ablage" ? Math.max(1, Math.ceil(r.p.breite / r.p.kachelBreite - TOL)) : 1;
  const p = { ...r.p, ...(stuecke > 1 && { breite: r6(r.p.breite / stuecke) }) };
  // Spitze bzw. Kante vorn unter 1 mm (aber nicht 0) wäre ein Splitter
  if (art !== "becher" && p.lippe > TOL && p.lippe < DUENN_MIN - TOL) {
    hinweise.push(`${art === "haken" ? "Spitze" : "Kante vorn"} auf ${mm(DUENN_MIN)} mm angehoben – niedriger wäre sie ein Splitter`);
    p.lippe = DUENN_MIN;
  }
  // Rückwand: so stark wie Arm, Wand bzw. Brett, 3–6 mm; mit Senkschrauben mindestens Senkung + 1 mm
  const d = r6(Math.max(Math.min(Math.max(art === "becher" ? p.wand : p.staerke, RUECKWAND.min), RUECKWAND.max), schrauben ? RUECKWAND.schrauben : 0));
  const k = art === "haken" ? hakenKoerper(p, d, raster.breite) : art === "becher" ? becherKoerper(p, d, raster.breite) : ablageKoerper(p, d, raster.breite);
  const W = k.breite;
  // Senklöcher über allem, was davor liegt (Spitze, Kante, Becher): der Schraubendreher setzt gerade an
  const a = aufnahmePlanen(p, W, d, schrauben ? Math.max(k.hoeheMin, k.oben) : k.hoeheMin);
  if (!a.ok) return a;
  const H = a.hoehe, A = a.aufnahme;
  if (sys === "schlitz" && Math.abs(p.plattenstaerke - 5) > 0.5) hinweise.push(`Klemmfüße für ${mm(p.plattenstaerke)} mm Platten gemacht – SKÅDIS-Platten sind 5 mm stark`);
  const rueckwand = { art: "quader", min: [r6(-W / 2), 0, 0], max: [r6(W / 2), H, d] };
  const rohlingVolumen = W * H * d + k.volumen;
  const volumenHalter = rohlingVolumen + a.volumen;
  // Gegenleiste (nur leiste): Profil (z, y) mit y ab Oberkante (≤ 0): vorn 1 mm flach über der Wandleiste, darunter die
  // 45°-Fase bis hinter zur Wand; zwei Kernlöcher an den Schrauben
  let gegenleiste = null;
  if (sys === "leiste") {
    const tiefe = r6(p.plattenstaerke - p.spiel), Z = HALTER_SCHRAUBE;
    const profil = [[0, 0], [0, -Z.zone], [-LEISTE.oben, -Z.zone], [-tiefe, r6(-Z.zone + LEISTE.oben - tiefe)], [-tiefe, 0]];
    const flaeche = tiefe * Z.zone + (tiefe - LEISTE.oben) ** 2 / 2;
    const loecher = A.stellen.map(([x, y]) => [x, r6(y - H)]);
    const roh = W * flaeche;
    gegenleiste = { breite: W, tiefe, zone: Z.zone, profil, loecher, kernloch: Z.kernloch, rohlingVolumen: roh, volumen: roh - loecher.length * Math.PI * (Z.kernloch / 2) ** 2 * tiefe, laenge: r6(Z.zone - LEISTE.oben + tiefe) };
  }
  // Lage auf dem Bett (Druck: x, −z, y): Halter, bei der Leiste dahinter (+Y) die Gegenleiste, zusammen mittig
  const oben = Math.max(H, k.oben, a.oben);
  const y0 = -k.vorne, y1 = a.hinten;
  const gy0 = gegenleiste ? y1 + GEGENLEISTE_ABSTAND : y1, gy1 = gegenleiste ? gy0 + gegenleiste.laenge : y1;
  const c = r6((y0 + gy1) / 2);
  // Stücke der Ablage nebeneinander, die Mitten im Raster der Aufnahme – so liegen alle Füße bzw. Stifte auf EINEM
  // Raster (ohne Raster bündig); alle Stücke sind derselbe Körper
  const abstandStuecke = stuecke > 1 && raster.x > 0 ? Math.ceil(W / raster.x - TOL) * raster.x : W;
  const xs = mittig(stuecke, abstandStuecke);
  const name = HALTER_NAMEN[art];
  const teile = [];
  for (const [i, x] of xs.entries()) {
    const nr = i > 0 ? `-${i + 1}` : ""; // das erste Stück behält die Rolle – Bearbeiten 1 ↔ mehrere Stücke behält sein Objekt
    teile.push({ rolle: `${art}${nr}`, name, koerper: "halter", anordnung: verschiebung([x, -c, 0]), volumen: volumenHalter, rohlingVolumen, huelle: { min: [r6(-W / 2), y0, 0], max: [r6(W / 2), y1, r6(oben)] } });
    if (gegenleiste) teile.push({ rolle: `gegenleiste${nr}`, name: "Gegenleiste", koerper: "gegenleiste", anordnung: verschiebung([x, r6(gy0 - c), 0]), volumen: gegenleiste.volumen, rohlingVolumen: gegenleiste.rohlingVolumen, huelle: { min: [r6(-W / 2), 0, 0], max: [r6(W / 2), gegenleiste.laenge, gegenleiste.tiefe] } });
  }
  const volumen = teile.reduce((s, t) => s + t.volumen, 0);
  const bausteine = { plus: [rueckwand, ...k.plus], minus: k.minus };
  const elemente = a.teile * stuecke;
  const plan = {
    art, system: sys, plattenstaerke: p.plattenstaerke, spiel: p.spiel, form: p.form ?? null,
    rueckwand: { breite: W, hoehe: H, staerke: d },
    bausteine, aufnahme: A, gegenleiste, teile,
    schluessel: { rohling: JSON.stringify([art, bausteine]), voll: JSON.stringify([art, bausteine, A]) },
    huelle: { min: [r6(xs[0] - W / 2), r6(y0 - c), 0], max: [r6(xs[xs.length - 1] + W / 2), r6(gy1 - c), r6(Math.max(oben, gegenleiste ? gegenleiste.tiefe : 0))] },
    volumen, elemente, vorschau: elemente > HALTER_VORSCHAU ? "umriss" : "voll",
  };
  const info = [
    { name: FORM_NAMEN[p.form] ?? "Ablage", wert: k.text },
    { name: "Rückwand", wert: `${mm(W)} × ${mm(H)} × ${mm(d)} mm` },
    { name: "Aufnahme", wert: aufnahmeText(sys, A, p, d) },
  ];
  if (stuecke > 1) info.push({ name: "Stücke", wert: `${stuecke} gleiche à ${mm(p.breite)} mm (Stück bis ${mm(r.p.kachelBreite)} mm), ein Körper – ${raster.x > 0 ? `Mitten ${mm(abstandStuecke)} mm auseinander, im Raster nebeneinander einhängen` : "bündig nebeneinander"}` });
  if (gegenleiste) info.push({ name: "Teile", wert: `${stuecke > 1 ? `je Stück Halter + Gegenleiste` : "Halter + Gegenleiste"} ${mm(W)} × ${mm(gegenleiste.laenge)} × ${mm(gegenleiste.tiefe)} mm (liegend, Fase wächst 45° vom Bett)` });
  info.push({ name: "Druck", wert: druckText(A) });
  info.push(material(volumen));
  for (const h of hinweise) info.push({ name: "Hinweis", wert: h });
  return { ok: true, plan, info, hinweise };
}

export const HALTER_HINWEISE = Object.freeze({
  haken: "Lochwand-Haken – „L B S“ in mm tippen, Enter übernimmt; S wechselt das System, F die Form",
  becher: "Lochwand-Becher – „Innen Tiefe Höhe“ in mm tippen, Enter übernimmt; S wechselt das System, F die Form",
  ablage: "Lochwand-Ablage – „B T S“ in mm tippen, Enter übernimmt; S wechselt das System",
});

/** Dialog je Werte: Plattenstärke je System (bei der Leiste die Leistenstärke, bei flach ohne), Tiefe nur eckig. */
export function halterFragen(art, p) {
  const sys = HALTER_SYSTEME.includes(p.system) ? p.system : "schlitz";
  const spiel = typeof p.spiel === "number" && Number.isFinite(p.spiel) ? Math.min(Math.max(p.spiel, 0), 0.6) : 0.2;
  const verstecken = sys === "flach" ? ["plattenstaerke", "spiel"] : []; // flach: nur Senklöcher, ohne Gegenstück
  if (art === "becher" && p.form !== "eckig") verstecken.push("tiefe");
  const [tMin, tMax] = PLATTEN_GRENZEN[sys];
  const grenze = sys === "schlitz" ? KLEMMFUSS.plattenMax - spiel : tMax; // Stifte: Einschwenk-Grenze, unabhängig vom Spiel
  const felder = {};
  if (sys !== "flach") felder.plattenstaerke = { ...(sys === "leiste" && { name: "Leistenstärke" }), min: tMin, max: r6(Math.min(tMax, grenze)) };
  if (art === "becher") felder.innen = { name: p.form === "eckig" ? "Innenbreite" : "Innen-Ø" };
  return { hinweis: HALTER_HINWEISE[art] ?? "", verstecken, felder };
}

// ── Halter: Geometrie über den Kern der Zelle ──────────────────────────────────────────────────────────────────
// Gebaut wird gleich in Drucklage: Wand (x, y, z) → Druck (x, −z, y).

const druck = (x, y, z) => [x, -z, y];
/** Baustein (Wandkoordinaten) → Werkzeug in Drucklage. */
export function halterWerkzeug(b) {
  if (b.art === "quader") return { art: "quader", ecke: [b.min[0], -b.max[2], b.min[1]], groesse: [b.max[0] - b.min[0], b.max[2] - b.min[2], b.max[1] - b.min[1]] };
  if (b.art === "zylinder") return { art: "zylinder", basis: druck(b.x, b.y0, b.z), achse: [0, 0, 1], radius: b.radius, hoehe: b.y1 - b.y0 };
  // Profil (z, y) in der Ebene x0, längs X
  if (b.art === "profil") {
    const punkte = b.punkte.map(([z, y]) => druck(b.x0, y, z));
    return { art: "prisma", ebene: { ursprung: punkte[0], normale: [1, 0, 0], xRichtung: [0, 1, 0] }, punkte, richtung: [1, 0, 0], hoehe: b.x1 - b.x0 };
  }
  // Grundriss (x, z) in der Höhe y0, nach oben bis y1
  if (b.art === "grundriss") {
    const punkte = b.punkte.map(([x, z]) => druck(x, b.y0, z));
    return { art: "prisma", ebene: { ursprung: punkte[0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, punkte, richtung: [0, 0, 1], hoehe: b.y1 - b.y0 };
  }
  // Ansicht (x, y) in der Ebene z0, nach hinten (−z) bis z1
  if (b.art === "ansicht") {
    const punkte = b.punkte.map(([x, y]) => druck(x, y, b.z0));
    return { art: "prisma", ebene: { ursprung: punkte[0], normale: [0, 1, 0], xRichtung: [1, 0, 0] }, punkte, richtung: [0, 1, 0], hoehe: b.z0 - b.z1 };
  }
  throw new Error(`Lochwand: unbekannter Baustein „${b.art}“`);
}

/** Klemmfuß um die Schlitzmitte: zwei Zinken (Grundriss, Widerhaken mit Rampe zur Spitze) und der Fasenkörper. */
export function klemmfussBausteine(k) {
  const ov = HALTER_UEBERLAPP, g = k.spalt / 2, o = k.breite / 2, a = k.a, L = k.laenge, H = k.hoehe / 2;
  const rechts = [[g, ov], [o, ov], [o, -a], [o + k.haken, -a], [o, -L], [g, -L]].map(([x, z]) => [r6(x), r6(z)]);
  const links = rechts.map(([x, z]) => [r6(-x), z]).reverse();
  const zinken = [rechts, links].map((punkte) => ({ art: "grundriss", y0: -H, y1: H, punkte }));
  // Fase: alles über y = −H − z bleibt (vor der Rückwand voll, dahinter 45° steigend)
  const xr = r6(o + k.haken + 1);
  const fase = { art: "profil", x0: -xr, x1: xr, punkte: [[1, r6(-H - 1)], [r6(-L - 1), r6(-H + L + 1)], [r6(-L - 1), r6(H + 1)], [1, r6(H + 1)]] };
  return { zinken, fase };
}
/**
 * Stifte um die Lochmitte: Stützstift (Raute, unten flach auf dem Bett, oben `luft` flach), Hakenstift (Raute) mit Steg
 * hinten nach oben und der Fase hinten unten – als Profil längs X, das alles außer der 45°-Ecke behält.
 */
export function stiftBausteine(s) {
  const ov = HALTER_UEBERLAPP, r = s.raute / 2, c = s.flach, l = s.luft, rh = s.rauteH / 2, y = s.hakenY, ende = r6(-(s.t + s.spiel + s.steg));
  const stuetz = { art: "ansicht", z0: ov, z1: -s.t, punkte: [[-c, -r + c], [c, -r + c], [r, 0], [l, r - l], [-l, r - l], [-r, 0]].map(([x, yy]) => [r6(x), r6(yy)]) };
  const raute = { art: "ansicht", z0: ov, z1: ende, punkte: [[0, y - rh], [rh, y], [0, y + rh], [-rh, y]].map(([x, yy]) => [r6(x), r6(yy)]) };
  const steg = { art: "quader", min: [r6(-s.stegBreite / 2), y, ende], max: [r6(s.stegBreite / 2), r6(s.lochmass / 2 + s.ueber), r6(-(s.t + s.spiel))] };
  // Fase: bleibt, was über der Linie (y − unten) + (z − ende) = fase liegt
  const u = y - rh, f = s.fase, oben = s.lochmass / 2 + s.ueber + 1, xr = r6(rh + 1);
  const fase = { art: "profil", x0: -xr, x1: xr, punkte: [[ov + 1, u - 1], [ende + f + 1, u - 1], [ende - 1, u + f + 1], [ende - 1, oben], [ov + 1, oben]].map(([z, yy]) => [r6(z), r6(yy)]) };
  return { stuetz, raute, steg, fase };
}
// Senkloch 4 mm durch die Rückwand (Achse Wand-Z = Druck +Y), Senkung vorn
const halterBohrung = (d) => ({ art: "zylinder", basis: [0, -d - 0.5, 0], achse: [0, 1, 0], radius: HALTER_SCHRAUBE.bohrung / 2, hoehe: d + 1 });
const halterSenkung = (d) => ({ art: "kegel", rolle: "fase", basis: [0, -d - 0.5, 0], achse: [0, 1, 0], radius1: HALTER_SCHRAUBE.kopf / 2 + 0.5, radius2: HALTER_SCHRAUBE.bohrung / 2, hoehe: HALTER_SCHRAUBE.senkTiefe + 0.5 });

// Kopien an Wandstellen (x, y) → Druck-Verschiebung (x, 0, y), in Gruppen
async function kopienWand(kern, werkzeug, stellen, o) {
  const hs = [];
  for (let i = 0; i < stellen.length; i += GRUPPE) {
    o.signal.throwIfAborted();
    hs.push(...(await Promise.all(stellen.slice(i, i + GRUPPE).map(([x, y]) => kern.einbacken(werkzeug, verschiebung([x, 0, y]))))));
  }
  return hs;
}

/** Rohling: Rückwand + Körper (ohne Aufnahme) – im Teil-Cache unter allen Maßen. */
export function halterRohling(kern, plan, o) {
  return kern.cache.teil(`halter-rohling|${plan.schluessel.rohling}`, async () => {
    const plus = [];
    for (const b of plan.bausteine.plus) plus.push(await kern.werkzeug(halterWerkzeug(b)));
    o.signal.throwIfAborted();
    let h = await kern.vereinen(plus[0], plus.slice(1));
    await kern.freigeben(plus);
    if (plan.bausteine.minus.length) {
      const minus = [];
      for (const b of plan.bausteine.minus) minus.push(await kern.werkzeug(halterWerkzeug(b)));
      o.signal.throwIfAborted();
      const n = await kern.abziehen(h, minus);
      await kern.freigeben([h, ...minus]);
      h = n;
    }
    return h;
  });
}

/** Der Halter voll: Rohling + Aufnahme (Füße/Stifte vereint bzw. Senklöcher abgezogen) in EINEM Schritt. */
export async function halterVoll(kern, plan, o) {
  const rohling = await halterRohling(kern, plan, o);
  return kern.cache.teil(`halter|${plan.schluessel.voll}`, async () => {
    const A = plan.aufnahme, plus = [], minus = [];
    if (A.art === "klemmfuss") {
      const b = klemmfussBausteine(A);
      const bett = A.fuesse.filter(([, y]) => Math.abs(y - A.hoehe / 2) < TOL), hoch = A.fuesse.filter(([, y]) => Math.abs(y - A.hoehe / 2) >= TOL);
      for (const z of b.zinken) {
        const zinke = await kern.cache.werkzeug(halterWerkzeug(z));
        plus.push(...(await kopienWand(kern, zinke, bett, o)));
        if (hoch.length) {
          const gefast = await kern.cache.teil(`klemmfuss-gefast|${JSON.stringify([z, b.fase])}`, async () => kern.schneiden(zinke, await kern.cache.werkzeug(halterWerkzeug(b.fase))));
          plus.push(...(await kopienWand(kern, gefast, hoch, o)));
        }
      }
    } else if (A.art === "stifte") {
      const b = stiftBausteine(A);
      const stuetz = await kern.cache.werkzeug(halterWerkzeug(b.stuetz));
      const haken = await kern.cache.teil(`hakenstift|${JSON.stringify([b.raute, b.steg, b.fase])}`, async () => {
        const roh = await kern.vereinen(await kern.cache.werkzeug(halterWerkzeug(b.raute)), [await kern.cache.werkzeug(halterWerkzeug(b.steg))]);
        const h = await kern.schneiden(roh, await kern.cache.werkzeug(halterWerkzeug(b.fase)));
        await kern.freigeben(roh);
        return h;
      });
      plus.push(...(await kopienWand(kern, stuetz, A.stuetzen, o)), ...(await kopienWand(kern, haken, A.haken, o)));
    } else {
      const d = plan.rueckwand.staerke;
      minus.push(...(await kopienWand(kern, await kern.cache.werkzeug(halterBohrung(d)), A.stellen, o)));
      minus.push(...(await kopienWand(kern, await kern.cache.werkzeug(halterSenkung(d)), A.stellen, o)));
    }
    o.signal.throwIfAborted();
    let h = rohling;
    if (plus.length) h = await kern.vereinen(h, plus);
    if (minus.length) {
      const n = await kern.abziehen(h, minus);
      if (h !== rohling) await kern.freigeben(h);
      h = n;
    }
    await kern.freigeben([...plus, ...minus]);
    return h;
  });
}

// Gegenleiste in Drucklage: Profil (z, y) → (x, −y, −z) – die Halterseite liegt auf dem Bett, die Fase wächst 45°
export function gegenleisteWerkzeug(g) {
  const punkte = g.profil.map(([z, y]) => [-g.breite / 2, r6(-y), r6(-z)]);
  return { art: "prisma", ebene: { ursprung: punkte[0], normale: [1, 0, 0], xRichtung: [0, 1, 0] }, punkte, richtung: [1, 0, 0], hoehe: g.breite };
}
export async function gegenleisteVoll(kern, plan, o) {
  const g = plan.gegenleiste;
  const roh = await kern.cache.werkzeug(gegenleisteWerkzeug(g));
  return kern.cache.teil(`gegenleiste|${JSON.stringify(g)}`, async () => {
    const loch = await kern.cache.werkzeug({ art: "zylinder", basis: [0, 0, -0.5], achse: [0, 0, 1], radius: g.kernloch / 2, hoehe: g.tiefe + 1 });
    const ls = await kopien(kern, loch, g.loecher.map(([x, y]) => [x, r6(-y)]), o);
    o.signal.throwIfAborted();
    const h = await kern.abziehen(roh, ls);
    await kern.freigeben(ls);
    return h;
  });
}

/** Alle Teile voll: der Halter, bei der Leiste dazu die Gegenleiste. */
export async function halterTeile(kern, plan, o) {
  const teile = [];
  for (const t of plan.teile) {
    o.signal.throwIfAborted();
    teile.push(teilVon(t, t.koerper === "gegenleiste" ? await gegenleisteVoll(kern, plan, o) : await halterVoll(kern, plan, o)));
  }
  return { teile };
}
/** Vorschau ohne Aufnahme: Rohling des Halters, die Gegenleiste ohne Kernlöcher. */
export async function halterUmriss(kern, plan, o) {
  const teile = [];
  for (const t of plan.teile) {
    o.signal.throwIfAborted();
    teile.push(teilVon(t, t.koerper === "gegenleiste" ? await kern.cache.werkzeug(gegenleisteWerkzeug(plan.gegenleiste)) : await halterRohling(kern, plan, o)));
  }
  return { teile };
}

// ── Halter: Beispiele und Skript-Hilfe ─────────────────────────────────────────────────────────────────────────

// Antworten in gültiger Reihenfolge: System zuerst (koppelt die Plattenstärke), dann die Form, dann sichtbare Felder
function halterBeispiel(art, werte, ergebnis) {
  const p = { ...halterVorgaben(art), ...werte };
  const r = halterPlanen(art, p);
  if (!r.ok) throw new Error(`Lochwand-Beispiel „${ergebnis}“: ${r.fehler}`);
  const versteckt = new Set(halterFragen(art, p).verstecken);
  const gruppen = ["system", "form"].filter((k) => Object.hasOwn(werte, k));
  const felder = Object.keys(werte).filter((k) => !gruppen.includes(k) && !versteckt.has(k));
  const text = (x) => (typeof x === "boolean" ? (x ? "an" : "aus") : String(x));
  return {
    antworten: [...gruppen.map((k) => `${k}=${werte[k]}`), ...felder.map((k) => `${k}=${text(werte[k])}`), "fertig"],
    ergebnis,
    erwartet: { neu: r.plan.teile.length, volumen: r.plan.volumen, min: r.plan.huelle.min, max: r.plan.huelle.max },
  };
}
export const HALTER_BEISPIELE = Object.freeze({
  haken: Object.freeze([
    halterBeispiel("haken", { system: "schlitz", form: "einfach", laenge: 50, breite: 12, staerke: 5, lippe: 10 }, "Haken 50 mm mit 10 mm Spitze, Rückwand 20 × 53 mit 2 Klemmfüßen für das Schlitzraster"),
    halterBeispiel("haken", { system: "vierkant38", form: "doppelt", laenge: 60, breite: 10, staerke: 6, lippe: 8 }, "Doppelhaken für die 38-mm-Lochwand: Hakenstift oben, Stützstift unten"),
    halterBeispiel("haken", { system: "rund25", form: "gabel", plattenstaerke: 6.35, laenge: 40, breite: 8, staerke: 5, lippe: 0 }, "Gabelhaken für ¼-Zoll-US-Pegboard (6,35 mm, Löcher Ø 6,35): zwei Zinken 8 mm mit Schlitz 8 mm"),
    halterBeispiel("haken", { system: "leiste", plattenstaerke: 12, form: "einfach", laenge: 30, breite: 20, staerke: 6, lippe: 6 }, "Haken für die Französische Leiste 12 mm: Halter + Gegenleiste zum Anschrauben"),
  ]),
  becher: Object.freeze([
    halterBeispiel("becher", { system: "schlitz", form: "rund", innen: 50, hoehe: 70, wand: 1.6, boden: 2 }, "Runder Becher innen Ø 50, 70 hoch, für das Schlitzraster"),
    halterBeispiel("becher", { system: "vierkant38", form: "eckig", innen: 60, tiefe: 40, hoehe: 60, wand: 2, boden: 2, schlitz: true }, "Eckiger Becher 60 × 40 × 60 mit Schlitz vorn für die 38-mm-Lochwand"),
    halterBeispiel("becher", { system: "flach", form: "rund", innen: 30, hoehe: 40, wand: 1.2, boden: 1.2 }, "Kleiner runder Becher mit glatter Rückwand und 2 Senklöchern"),
  ]),
  ablage: Object.freeze([
    halterBeispiel("ablage", { system: "schlitz", breite: 160, tiefe: 60, staerke: 4, lippe: 8, stuetzen: true }, "Ablage 160 × 60 mit Kante und Stützdreiecken, 4 × 2 Klemmfüße"),
    halterBeispiel("ablage", { system: "rund25", breite: 100, tiefe: 50, staerke: 3, lippe: 0, stuetzen: false }, "Glattes Brett 100 × 50 ohne Stützen für US-Pegboard"),
    halterBeispiel("ablage", { system: "leiste", plattenstaerke: 12, breite: 200, tiefe: 80, staerke: 5, lippe: 10, stuetzen: true }, "Regalbrett 200 × 80 an der Französischen Leiste 12 mm: Halter + Gegenleiste"),
    halterBeispiel("ablage", { system: "schlitz", breite: 480, tiefe: 80, staerke: 4, lippe: 8, stuetzen: true, kachelBreite: 240 }, "Lange Ablage 480 × 80 für das Schlitzraster in zwei gleichen Stücken à 240 mm, bündig im Raster"),
  ]),
});

const AUFNAHME_HILFE = [
  "Gemeinsam: system=schlitz|vierkant38|rund25|leiste|flach (Taste S), plattenstaerke (Lochplatte bzw. Wandleiste; Systemwechsel setzt 5 bzw. 12 mm), spiel (Aufnahme kleiner, Vorgabe 0,2)",
  "schlitz: je Schlitz ein Klemmfuß aus zwei federnden Zinken 1,5 mm, Widerhaken greift 0,6 mm über die Schlitzkante, 10 mm hoch, Füße im Raster 40 × 40 – passt zu IKEA SKÅDIS (keine Verbindung zu IKEA); Platte + Spiel höchstens 7 mm, dahinter 3 mm Platz",
  "vierkant38/rund25: oben Hakenstifte (hinter der Platte nach oben abgewinkelt), unten Stützstifte; Halter etwa 30–40° schräg (unten von der Wand weg) einsetzen, dann einschwenken; Platte höchstens 8 mm (Vierkant) bzw. 6,35 mm (Rund), dahinter 4 bzw. 3 mm Platz",
  "rund25 nur für Löcher Ø 6,35 (¼-Zoll-US-Pegboard, eigene Rundloch-Platten) – ⅛-Zoll-Pegboard hat Löcher Ø 4,8, da passen die Stifte nicht",
  "leiste: Halter mit 2 Senklöchern 4 mm oben (über Spitze, Kante bzw. Becher, damit der Schraubendreher gerade ansetzt) und die Gegenleiste 45° als zweites Teil (Kernlöcher Ø 3) – anschrauben, dann auf die Wandleiste der Art platte hängen; flach: nur die 2 Senklöcher, für eigene Adapter",
  "Drucklage: stehend wie an der Wand, Aufnahme nach hinten (+Y), ohne Stützen – höhere Klemmfüße unten 45° gefast, Stifte als Raute; nur die Unterkante der Hakenstifte hängt beim Druck frei – mindestens so weit, wie die Platte dick ist (dort trägt und sperrt sie; das genaue Maß nennt die Zeile „Druck“) und wird etwas rau; die Gegenleiste liegt mit der Halterseite auf dem Bett",
  "Rückwand mindestens eine Rasterweite breit (Schlitz 20, Vierkant 38, Rund 25,4, sonst 30), Füße bzw. Stifte mittig im Raster; ab 24 Aufnahme-Teilen zeigt die Vorschau den Rohling – vorschau=rechnen (V), „fertig“ baut immer",
];
export const HALTER_HILFE = Object.freeze({
  haken: Object.freeze({
    ablauf: ["Eine Frage in Schleife: „L B S“ (Länge, Breite, Stärke in mm) mit Enter übernehmen; form=einfach|doppelt|gabel (Taste F) und system=… als Gruppen, Seitenfelder mit „feld=wert“; „fertig“ legt den Haken an"],
    hinweise: ["Arm auf dem Bett, lippe = Spitze vorn nach oben (0 = ohne), Kehle 45° an der Rückwand; doppelt = zwei Arme an den Kanten, gabel = zwei Zinken mit Schlitz in Zinkenbreite", ...AUFNAHME_HILFE],
  }),
  becher: Object.freeze({
    ablauf: ["Eine Frage in Schleife: „Innen Tiefe Höhe“ in mm (Tiefe nur eckig) mit Enter übernehmen; form=rund|eckig (Taste F), system=…; wand, boden, schlitz=an|aus an der Seite; „fertig“ legt den Becher an"],
    hinweise: ["innen = Innen-Ø (rund) bzw. Innenbreite (eckig), hoehe = Außenhöhe mit Boden; schlitz = senkrechter Schlitz vorn bis zum Boden (für Kabel, Werkzeug)", ...AUFNAHME_HILFE],
  }),
  ablage: Object.freeze({
    ablauf: ["Eine Frage in Schleife: „B T S“ (Breite, Tiefe, Brettstärke in mm) mit Enter übernehmen; system=…; lippe (Kante vorn), stuetzen=an|aus und kachelBreite (Stück bis, Vorgabe 240) an der Seite; „fertig“ legt das Brett bzw. seine Stücke an"],
    hinweise: ["Brett auf dem Bett, Kante vorn nach oben; Stützdreiecke 45° auf dem Brett an der Rückwand (Enden und etwa alle 200 mm, Schenkel bis 60 mm); breiter als kachelBreite: gleiche Stücke, jedes ein ganzer Halter, Mitten im Raster der Aufnahme", ...AUFNAHME_HILFE],
  }),
});

// ── Anmeldung ──────────────────────────────────────────────────────────────────────────────────────────────────

// Arten im Register: mitgelieferte Plugins stehen dort ohne Namensraum – darum mit dem Plugin-Namen davor (nie umbenennen)
export const ARTEN = Object.freeze({ platte: "platte", haken: "haken", becher: "becher", ablage: "ablage" });

/** @param {Formwerk} fw */
export default function (fw) {
  const V = lochwandVorgaben();
  const zahl = (id, o) => {
    const f = ZAHL_FELDER.find((x) => x.id === id);
    return fw.mm(V[id], { name: f.name, min: f.min, max: f.max, ...o });
  };
  fw.erzeuger({
    art: ARTEN.platte,
    version: 1,
    name: "Lochwand-Platte",
    stufen: true,
    mehrteilVorschau: true,
    parameter: {
      system: fw.wahl(
        V.system,
        [
          { wert: "schlitz", name: "Schlitze", hinweis: "5 × 15 mm, Spalten alle 20 mm, in der Spalte alle 40 mm, versetzt – passt zu IKEA SKÅDIS (keine Verbindung zu IKEA)" },
          { wert: "vierkant38", name: "Vierkant 38", hinweis: "Vierkantlöcher 10 × 10 mm im 38-mm-Raster (Metall-Lochwand)" },
          { wert: "rund25", name: "Rund 1 Zoll", hinweis: "Löcher Ø 6,35 mm im 25,4-mm-Raster (US-Pegboard, ¼-Zoll-Löcher)" },
          { wert: "leiste", name: "Französische Leiste", hinweis: "Wandleiste mit 45°-Fase oben an der Wandseite, bis 200 mm hoch – Halter haken mit der Gegenfase ein" },
        ],
        { name: "System", taste: "s", ort: "leiste" },
      ),
      breite: zahl("breite", { schritt: 1 }),
      hoehe: zahl("hoehe", { schritt: 1 }),
      staerke: zahl("staerke", { schritt: 0.5 }),
      rand: zahl("rand", { name: "Rand (Lochmitte)", ort: "seite", abschnitt: "Raster", schritt: 0.5 }),
      lochspiel: zahl("lochspiel", { ort: "seite", abschnitt: "Raster", schritt: 0.05, startwert: true }),
      schrauben: fw.wahl(
        V.schrauben,
        [
          { wert: "keine", name: "keine" },
          { wert: "m4", name: "4 mm", hinweis: "Senkkopf 4 mm (M4 oder Holzschraube): Loch 4,5, Senkung 90° Ø 9,4" },
          { wert: "m5", name: "5 mm", hinweis: "Senkkopf 5 mm (M5 oder Holzschraube): Loch 5,5, Senkung 90° Ø 10,4" },
        ],
        { name: "Schrauben", ort: "seite", abschnitt: "Befestigung" },
      ),
      abstand: zahl("abstand", { ort: "seite", abschnitt: "Befestigung", schritt: 1 }),
      kachelBreite: zahl("kachelBreite", { ort: "seite", abschnitt: "Kacheln", schritt: 1 }),
      kachelHoehe: zahl("kachelHoehe", { ort: "seite", abschnitt: "Kacheln", schritt: 1 }),
    },
    hinweis: PLATTE_HINWEIS,
    info: [{ name: "Druck", wert: "Vorderseite auf dem Bett, Rückseite oben – ohne Stützen" }],
    // Start-Logik der Leiste: der Wechsel setzt eine sinnvolle Leiste (60 × 12), zurück zur Platte wieder 5 mm
    kopplung: { system: { leiste: { hoehe: LEISTE.hoehe, staerke: LEISTE.staerke }, schlitz: { staerke: 5 }, vierkant38: { staerke: 5 }, rund25: { staerke: 5 } } },
    masse: { x: { param: "breite", faktor: 1, schritt: 1 }, y: { param: "hoehe", faktor: 1, schritt: 1 } },
    katalog: {
      symbol: "▥",
      kategorie: "vorlagen",
      suchbegriffe: ["lochwand", "lochplatte", "werkzeugwand", "pegboard", "skadis", "skådis", "schlitzwand", "französische leiste", "french cleat", "wandleiste", "wandhalter", "werkstatt"],
      beschreibung: "Lochwand-Platten in Kacheln: Schlitze (passt zu IKEA SKÅDIS), Vierkant 38 mm, Rund 1 Zoll oder Französische Leiste – mit Senkschrauben und Wandabstand",
    },
    hilfe: { ablauf: [...LOCHWAND_HILFE.ablauf], hinweise: [...LOCHWAND_HILFE.hinweise] },
    beispiele: LOCHWAND_BEISPIELE.map((b) => ({ ...b, antworten: [...b.antworten] })),
    fragen: lochwandFragen,
    plan(p) {
      const r = lochwandPlanen(p);
      if (!r.ok) throw fw.fehler(r.fehler, r.feld);
      return { plan: r.plan, info: r.info, hinweise: r.hinweise, vorschau: r.plan.vorschau };
    },
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? lochwandUmriss(kern, plan, o) : lochwandTeile(kern, plan, o)),
  });

  // Halter: gemeinsame Aufnahme (System, Plattenstärke, Spiel) und je Art ihre Maße
  const aufnahme = (V) => ({
    system: fw.wahl(
      V.system,
      [
        { wert: "schlitz", name: "Schlitze", hinweis: "Klemmfüße für Schlitze 5 × 15 – passt zu IKEA SKÅDIS (keine Verbindung zu IKEA)" },
        { wert: "vierkant38", name: "Vierkant 38", hinweis: "Hakenstift + Stützstift für Vierkantlöcher 10 × 10 im 38-mm-Raster, Platte bis 8 mm" },
        { wert: "rund25", name: "Rund 1 Zoll", hinweis: "Hakenstift + Stützstift für Löcher Ø 6,35 im 25,4-mm-Raster (¼-Zoll-US-Pegboard bis 6,35 mm; ⅛-Zoll-Platten mit Ø 4,8 passen nicht)" },
        { wert: "leiste", name: "Französische Leiste", hinweis: "Gegenleiste 45° als zweites Teil zum Anschrauben" },
        { wert: "flach", name: "flach", hinweis: "glatte Rückwand mit 2 Senklöchern 4 mm – für eigene Adapter" },
      ],
      { name: "System", taste: "s", ort: "leiste" },
    ),
    plattenstaerke: fw.mm(V.plattenstaerke, { name: "Plattenstärke", min: 2, max: 30, schritt: 0.1, ort: "seite", abschnitt: "Aufnahme" }),
    spiel: fw.mm(V.spiel, { name: "Spiel", min: 0, max: 0.6, schritt: 0.05, ort: "seite", abschnitt: "Aufnahme", startwert: true }),
  });
  const zahlFeld = (art, id, V, o) => {
    const f = HALTER_FELDER[art].find((x) => x.id === id);
    return fw.mm(V[id], { name: f.name, min: f.min, max: f.max, ...o });
  };
  const KOPPLUNG = { system: { leiste: { plattenstaerke: LEISTE.staerke }, schlitz: { plattenstaerke: 5 }, vierkant38: { plattenstaerke: 5 }, rund25: { plattenstaerke: 5 } } };
  // Die Zeile „Druck“ kommt aus dem Plan (druckText): mit Hakenstiften nennt sie die frei hängende Unterkante
  const halter = (art, d) =>
    fw.erzeuger({
      art: ARTEN[art],
      version: 1,
      name: HALTER_NAMEN[art],
      stufen: true,
      mehrteilVorschau: true,
      hinweis: HALTER_HINWEISE[art],
      kopplung: KOPPLUNG,
      hilfe: { ablauf: [...HALTER_HILFE[art].ablauf], hinweise: [...HALTER_HILFE[art].hinweise] },
      beispiele: HALTER_BEISPIELE[art].map((b) => ({ ...b, antworten: [...b.antworten] })),
      fragen: (p) => halterFragen(art, p),
      plan(p) {
        const r = halterPlanen(art, p);
        if (!r.ok) throw fw.fehler(r.fehler, r.feld);
        return { plan: r.plan, info: r.info, hinweise: r.hinweise, vorschau: r.plan.vorschau };
      },
      bauen: (plan, kern, o) => (o.stufe === "umriss" ? halterUmriss(kern, plan, o) : halterTeile(kern, plan, o)),
      ...d,
    });
  const HK = halterVorgaben("haken"), BE = halterVorgaben("becher"), AB = halterVorgaben("ablage");
  halter("haken", {
    parameter: {
      laenge: zahlFeld("haken", "laenge", HK, { schritt: 1 }),
      breite: zahlFeld("haken", "breite", HK, { schritt: 1 }),
      staerke: zahlFeld("haken", "staerke", HK, { schritt: 0.5 }),
      lippe: zahlFeld("haken", "lippe", HK, { name: "Spitze", schritt: 1 }),
      form: fw.wahl(HK.form, [{ wert: "einfach", name: "einfach" }, { wert: "doppelt", name: "doppelt", hinweis: "zwei Arme an den Kanten der Rückwand" }, { wert: "gabel", name: "Gabel", hinweis: "zwei Zinken mit Schlitz in Zinkenbreite" }], { name: "Form", taste: "f", ort: "leiste" }),
      ...aufnahme(HK),
    },
    katalog: {
      symbol: "⌙",
      kategorie: "vorlagen",
      suchbegriffe: ["haken", "lochwandhaken", "werkzeughaken", "doppelhaken", "gabelhaken", "wandhaken", "lochwand", "skadis", "pegboard", "french cleat", "halter"],
      beschreibung: "Haken für die Lochwand – einfach, doppelt oder als Gabel; mit Klemmfüßen (passt zu IKEA SKÅDIS), Hakenstiften, Gegenleiste oder Senklöchern",
    },
  });
  halter("becher", {
    parameter: {
      innen: zahlFeld("becher", "innen", BE, { name: "Innen-Ø", schritt: 1 }),
      tiefe: zahlFeld("becher", "tiefe", BE, { schritt: 1 }),
      hoehe: zahlFeld("becher", "hoehe", BE, { schritt: 1 }),
      wand: zahlFeld("becher", "wand", BE, { schritt: 0.1, ort: "seite", abschnitt: "Becher" }),
      boden: zahlFeld("becher", "boden", BE, { schritt: 0.1, ort: "seite", abschnitt: "Becher" }),
      schlitz: fw.schalter(BE.schlitz, { name: "Schlitz vorn", ort: "seite", abschnitt: "Becher" }),
      form: fw.wahl(BE.form, [{ wert: "rund", name: "rund" }, { wert: "eckig", name: "eckig" }], { name: "Form", taste: "f", ort: "leiste" }),
      ...aufnahme(BE),
    },
    katalog: {
      symbol: "◡",
      kategorie: "vorlagen",
      suchbegriffe: ["becher", "stiftebecher", "köcher", "dose", "behälter", "werkzeughalter", "lochwand", "skadis", "pegboard", "french cleat"],
      beschreibung: "Becher für die Lochwand – rund oder eckig, mit Schlitz vorn; Aufnahme für Schlitze (passt zu IKEA SKÅDIS), Lochwände, Französische Leiste oder flach",
    },
  });
  halter("ablage", {
    parameter: {
      breite: zahlFeld("ablage", "breite", AB, { schritt: 1 }),
      tiefe: zahlFeld("ablage", "tiefe", AB, { schritt: 1 }),
      staerke: zahlFeld("ablage", "staerke", AB, { schritt: 0.5 }),
      lippe: zahlFeld("ablage", "lippe", AB, { name: "Kante vorn", schritt: 1 }),
      stuetzen: fw.schalter(AB.stuetzen, { name: "Stützdreiecke", ort: "seite", abschnitt: "Ablage" }),
      kachelBreite: zahlFeld("ablage", "kachelBreite", AB, { schritt: 1, ort: "seite", abschnitt: "Ablage" }),
      ...aufnahme(AB),
    },
    masse: { x: { param: "breite", faktor: 1, schritt: 1 } },
    katalog: {
      symbol: "▁",
      kategorie: "vorlagen",
      suchbegriffe: ["ablage", "regal", "regalbrett", "wandregal", "brett", "konsole", "lochwand", "skadis", "pegboard", "french cleat"],
      beschreibung: "Regalbrett für die Lochwand mit Kante vorn und 45°-Stützdreiecken; Aufnahme für Schlitze (passt zu IKEA SKÅDIS), Lochwände, Französische Leiste oder flach",
    },
  });
}
