// Gridfinity – mitgeliefertes Formwerk-Plugin (docs/plugins.md#alte-arten). Eine Datei, keine Importe: sie läuft
// in der Zelle des Plugins und sieht von Formwerk nur das SDK `fw` und während eines Baus den Kern. Bis 1.1 war das
// eingebauter Code (src/erzeuger/gridfinity/*, src/daten/gridfinity.ts, src/werkzeuge/gridfinitygeometrie.ts); Arten,
// Befehle (gridfinity.behaelter, gridfinity.grundplatte), Parameter (Version 2) und Geometrie sind dieselben – alte
// Projekte rechnen unverändert. Die Migration v1 → v2 (0.8-Profil-Schnappschuss) bleibt im Kern (daten/migration.ts).
//
// Gridfinity-Werkstatt (seit 0.8.0, seit 0.8.6 ohne Drucker):
// - „Gridfinity-Behälter“ (Taste Umschalt+G): Raster B × T, Höhe in u oder mm, Fächer, Stapelrand, Magnete,
//   Etikett-Leiste, Griffmulde; Maße druckfreundlich (feste Tabelle), spec-treu oder „fest“ (Maße eines 0.8-Teils).
// - „Gridfinity-Grundplatte“: Zellen oder Schubladen-Innenmaß, dünn oder mit Boden und Magneten, in Kacheln bis
//   kachelX × kachelY Zellen (je Kachel ein Körper).
// Vorschau-Stufen: im nativen Kern automatisch der Körper, aber nur im Budget (Behälter ≤ 12 Zellen und ≤ 24 Fächer,
// Platte ≤ 12 Zellen); im WASM-Kern und darüber nur der Umriss (ein Rundquader aus dem Cache) bis V. Fertige Körper
// liegen unter ihrem Plan im Teil-Cache des Laufs: zurück auf einen früheren Wert kostet keinen Kernaufruf.
// Klemmen statt Ablehnen: was sich aus anderen Werten ergibt, passt der Plan an und nennt es; abgelehnt wird
// nur, was nicht geht. Ursprung = Mitte der ersten Zelle; neue Teile mittig um den Ursprung, in Drucklage.
/** @typedef {import("../formwerk").Formwerk} Formwerk */

// ── Daten (inoffizielle Referenz, keine Maßnorm) ──────────────────────────────────────────────────────────────

export const GRIDFINITY_QUELLEN = Object.freeze({
  referenz: "https://gridfinity.xyz/specification/",
  spezifikation: "https://github.com/gridfinity-unofficial/specification",
  rebuilt: "https://github.com/kennetek/gridfinity-rebuilt-openscad",
  anpassung: "eigene Anpassung von Formwerk: druckfreundlich (feste Tabelle, anpassungMasse) oder spec-treu",
});
const profil = (liste) => Object.freeze(liste.map((s) => Object.freeze(s)));
export const GRIDFINITY_STANDARD = Object.freeze({
  id: "gridfinity-standard",
  name: "Gridfinity Standard · Design Reference v5",
  raster: 42, toleranz: 0.5, hoehenEinheit: 7, aussenRadius: 3.75, boden: 7,
  fuss: profil([{ z: 0, breite: 35.6, radius: 0.8 }, { z: 0.8, breite: 37.2, radius: 1.6 }, { z: 2.6, breite: 37.2, radius: 1.6 }, { z: 4.75, breite: 41.5, radius: 3.75 }]),
  // Referenz v5: Hals, untere Lippenfase, obere Lippenfase (Z relativ zu H)
  lippenProfil: profil([{ z: 0, breite: 36.3, radius: 1.15 }, { z: 0.7, breite: 37.7, radius: 1.85 }, { z: 2.5, breite: 37.7, radius: 1.85 }, { z: 4.4, breite: 41.5, radius: 3.75 }]),
  plattenProfil: profil([{ z: 0.35, breite: 36.3, radius: 1.15 }, { z: 1.05, breite: 37.7, radius: 1.85 }, { z: 2.85, breite: 37.7, radius: 1.85 }, { z: 5, breite: 42, radius: 4 }]),
  lippe: Object.freeze({ hoehe: 4.4, tiefe: 2.6, stuetze: 1.2, unten: 0.7, mitte: 1.8, oben: 1.9 }),
  platte: Object.freeze({ hoehe: 5, unten: 0.7, mitte: 1.8, oben: 2.15, freiraum: 0.35, radius: 4 }),
  magnetAbstand: 13, fachMinimum: 5, quelle: GRIDFINITY_QUELLEN,
});
const G = GRIDFINITY_STANDARD;
export const RASTER = G.raster; // 42
export const HOEHEN_EINHEIT = G.hoehenEinheit; // 7
export const HOEHE_MAX = 2000; // mm

// Magnetloch: 6 × 2-Magnet + Lochzugabe 0,2 + 0,3 – Vorgabe des Felds „Magnetloch“
export const MAGNETLOCH_VORGABE = 6.3 + 0.2;
// Derselbe Bereich wie die Geometrie (massePruefen): Tasche und Einführfase passen in den Fuß (vorher
// erlaubte das Feld 5–8 mm, der Plan ging durch und jeder Bau scheiterte)
export const MAGNETLOCH_BEREICH = Object.freeze([5.8, 7.2]);
const endlich = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;

// Maße je Anpassung. druckfreundlich (feste Tabelle = frühere Druckanpassung mit 0,4er-Werten): Wand 0,95 ·
// Trennwand 1 · Magnetloch 6,5 × 2,4 · Fase 0,4 · Krone 0,45 · Sockelversatz 0,05 · Kachelfase 0,4 · Taschenboden 0,8
// · Plattenboden 3,2 · Leiste 12/45°. Das Magnetloch ist einstellbar; die Einführfase lässt zum Fuß-Rand (17,8 − 13
// − d/2) mindestens 0,45 Steg, in 0,05-Schritten, höchstens 0,4.
export function anpassungMasse(art = "druckfreundlich", magnetLoch = MAGNETLOCH_VORGABE) {
  if (art === "spec") return { wand: 0.95, trennwand: 1.2, magnetDurchmesser: 6.5, magnetTiefe: 2.4, magnetFase: 0, krone: 0.6, sockelversatz: 0, kachelFase: 0, taschenboden: 0.8, plattenboden: 3.2, leistenTiefe: 15.85, leistenWinkel: 36 };
  if (art !== "druckfreundlich") throw new Error("Unbekannte Gridfinity-Anpassung");
  if (!endlich(magnetLoch, MAGNETLOCH_BEREICH[0], MAGNETLOCH_BEREICH[1])) throw new Error(`Magnetloch: ${mm(MAGNETLOCH_BEREICH[0])}–${mm(MAGNETLOCH_BEREICH[1])} mm`);
  return {
    wand: 0.95, trennwand: 1, magnetDurchmesser: magnetLoch, magnetTiefe: 2.4,
    magnetFase: Math.max(0, Math.floor((Math.min(0.4, 17.8 - 13 - magnetLoch / 2 - 0.45) + 1e-9) * 20) / 20),
    krone: 0.45, sockelversatz: 0.05, kachelFase: 0.4, taschenboden: 0.8, plattenboden: 3.2, leistenTiefe: 12, leistenWinkel: 45,
  };
}

export function rasterPruefen(nx, ny) {
  if (![nx, ny].every((x) => Number.isInteger(x) && x >= 1 && x <= 100)) throw new Error("Raster: 1–100 ganze Zellen je Achse");
}

export function behaelterPlan(a, masse) {
  rasterPruefen(a.nx, a.ny);
  const p = { lippe: true, faecherX: 1, faecherY: 1, leiste: false, mulde: true, magnete: "aus", ...a };
  if (!endlich(p.hoehe, 7, 2000)) throw new Error("Höhe: 7–2000 mm");
  if (!["aus", "alle", "ecken"].includes(p.magnete)) throw new Error("Unbekannte Magnetart");
  if (!endlich(masse.wand, 0.2, 5) || (p.lippe && masse.wand >= 2.6) || !endlich(masse.trennwand, 0.2, 4) || !endlich(masse.krone, 0, 1.5)) throw new Error("Wand, Trennwand oder Krone außerhalb des Bereichs");
  const breite = 42 * p.nx - 0.5, tiefe = 42 * p.ny - 0.5, w = masse.wand, t = masse.trennwand;
  for (const [n, mass] of [[p.faecherX, breite], [p.faecherY, tiefe]]) {
    if (!Number.isInteger(n) || n < 0 || n > Math.floor((mass - 2 * w + t) / (5 + t))) throw new Error("Fachzahl außerhalb des Bereichs (Mindestbreite 5 mm)");
  }
  if ((p.faecherX === 0) !== (p.faecherY === 0)) throw new Error("Vollblock: beide Fachzahlen müssen 0 sein");
  if (p.hoehe < 14 && p.faecherX > 0) throw new Error("Unter 2u nur Vollblock");
  const zL = p.hoehe - (p.lippe ? 1.2 : 0), zS = zL - (p.lippe ? 2.6 - w : 0);
  const fw = p.faecherX ? (breite - 2 * w - (p.faecherX - 1) * t) / p.faecherX : 0;
  const fd = p.faecherY ? (tiefe - 2 * w - (p.faecherY - 1) * t) / p.faecherY : 0;
  const rf = p.faecherX ? Math.min(3.75 - w, Math.min(fw, fd) / 2 - 0.3) : 0;
  if (p.faecherX && rf < 0) throw new Error("Wand lässt keinen Fachradius zu");
  const hinweise = [];
  let R = p.mulde && p.faecherX ? Math.min(20, (zL - 7) / 2, fd / 3) : 0;
  if (R < 3) {
    if (p.mulde && p.faecherX) hinweise.push("Mulde aus: Fach zu flach");
    R = 0;
  }
  let L = p.leiste && p.faecherX ? Math.min(masse.leistenTiefe, zL - 7 - 2.2, fd - R - 3) : 0;
  if (L < 6) {
    if (p.leiste && p.faecherX) hinweise.push("Leiste aus: Fach zu flach oder zu kurz");
    L = 0;
  }
  return {
    ...p, mulde: R > 0, leiste: L > 0, masse: { ...masse }, breite, tiefe, zL, zS,
    fachBreite: fw, fachTiefe: fd, fachRadius: rf, bodenRadius: Math.max(0, Math.min(2.8, rf - 0.25)), muldenRadius: R, leistenTiefe: L, hinweise,
  };
}

export const KEIN_RAND = Object.freeze({ links: 0, rechts: 0, vorn: 0, hinten: 0 });
// Passt eine Kachel aus nx × ny Zellen in die Kachelgröße kx × ky (Zellen, gedreht erlaubt)? Die Randstreifen der
// Schublade gehören zur Kachel und zählen nicht als Zelle.
export const kachelPasst = (nx, ny, kx, ky) => (nx <= kx && ny <= ky) || (nx <= ky && ny <= kx);
// Möglichst gleiche Stücke; erneute Teilung, bis jede Kachel höchstens kx × ky Zellen hat (statt „passt aufs
// Bett“ – der Nutzer wählt die Kachelgröße)
export function kachelung(nx, ny, rand, kx, ky) {
  rasterPruefen(nx, ny);
  if (!Object.values(rand).every((v) => endlich(v, 0, 2000))) throw new Error("Ungültiger Rand");
  if (![kx, ky].every((k) => Number.isInteger(k) && k >= 1 && k <= 100)) throw new Error("Kachelgröße: 1–100 ganze Zellen je Richtung");
  let beste;
  const teile = (n, anzahl) => Array.from({ length: anzahl }, (_, i) => Math.floor(n / anzahl) + (i < n % anzahl ? 1 : 0));
  for (let ax = 1; ax <= nx; ax++)
    for (let ay = 1; ay <= ny; ay++) {
      if (beste && ax * ay > beste.length) continue;
      const xs = teile(nx, ax), ys = teile(ny, ay), ks = [];
      let y = 0;
      for (let j = 0; j < ay; j++) {
        let x = 0;
        for (let i = 0; i < ax; i++) {
          const r = { links: i === 0 ? rand.links : 0, rechts: i === ax - 1 ? rand.rechts : 0, vorn: j === 0 ? rand.vorn : 0, hinten: j === ay - 1 ? rand.hinten : 0 };
          ks.push({ ...r, nx: xs[i], ny: ys[j], x: 42 * x, y: 42 * y, breite: 42 * xs[i] + r.links + r.rechts, tiefe: 42 * ys[j] + r.vorn + r.hinten });
          x += xs[i];
        }
        y += ys[j];
      }
      if (ks.every((k) => kachelPasst(k.nx, k.ny, kx, ky)) && (!beste || ks.length < beste.length || ks[0].nx > beste[0].nx)) beste = ks;
    }
  if (!beste) throw new Error("Keine Kachelung passt");
  return beste;
}

// Randstreifen unter der Mindestwand (zwei Linien, 0,9 mm) entfallen und gehen ins Spiel
export const RAND_MIN = 0.9;
export function schublade(breite, tiefe, kx, ky, spiel = 0.5, x = "mitte", y = "mitte") {
  if (![breite, tiefe].every((v) => endlich(v, 42, 2000)) || !endlich(spiel, 0, 3)) throw new Error("Ungültige Schubladenmaße");
  const nx = Math.floor((breite - 2 * spiel) / 42), ny = Math.floor((tiefe - 2 * spiel) / 42);
  const rest = (mass, n, lage) => {
    const r = mass - 2 * spiel - 42 * n;
    const a = lage === "mitte" ? r / 2 : ["links", "vorn"].includes(lage) ? 0 : r;
    return [a, r - a].map((v) => (v < RAND_MIN - 1e-9 ? 0 : v));
  };
  const [links, rechts] = rest(breite, nx, x), [vorn, hinten] = rest(tiefe, ny, y);
  const rand = { links, rechts, vorn, hinten };
  return { nx, ny, rand, spielX: (breite - 42 * nx - links - rechts) / 2, spielY: (tiefe - 42 * ny - vorn - hinten) / 2, kacheln: kachelung(nx, ny, rand, kx, ky) };
}

// ── Mathe ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const BETT = Object.freeze({ ursprung: Object.freeze([0, 0, 0]), normale: Object.freeze([0, 0, 1]), xRichtung: Object.freeze([1, 0, 0]) });
export const verschiebung = (d) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
// Zahl kurz und deutsch („3,6“, „7,14“, „4“)
const mm = (x) => String(Math.round(x * 100) / 100).replace(".", ",");
const fehlerText = (e) => (e instanceof Error ? e.message : String(e));

// ── Parameter (Version 2) ──────────────────────────────────────────────────────────────────────────────────────
// Gespeichert wird, was der Nutzer wählt; die abgeleiteten Maße entstehen im Plan aus der Anpassung. `hoehe` ist die
// getippte Zahl in `einheit` (u oder mm): so bleibt „45 u – meintest du mm? U“ eine reine Umdeutung ohne Umrechnen.
// „fest“: die Maße eines 0.8-Teils als JSON in `masse`, damit es unverändert neu rechnet (nur aus der Migration).

export const GRIDFINITY_VERSION = 2;
export const KACHEL_VORGABE = Object.freeze([5, 4]); // Zellen je Kachel (passt auf 250 × 210 mit Rand)
export const ANPASSUNG_NAME = Object.freeze({ druckfreundlich: "druckfreundlich", spec: "spec-treu", fest: "aus 0.8 übernommen" });
const MASSE_FELDER = ["wand", "trennwand", "magnetDurchmesser", "magnetTiefe", "magnetFase", "krone", "sockelversatz", "kachelFase", "taschenboden", "plattenboden", "leistenTiefe", "leistenWinkel"];

// Maße einer festen Anpassung (JSON) lesen – null, wenn ungültig
export function festeMasse(text) {
  try {
    const roh = JSON.parse(text);
    if (roh === null || typeof roh !== "object" || Array.isArray(roh)) return null;
    const m = {};
    for (const f of MASSE_FELDER) {
      if (typeof roh[f] !== "number" || !Number.isFinite(roh[f])) return null;
      m[f] = roh[f];
    }
    return m;
  } catch {
    return null;
  }
}
// Maße zur Anpassung (wirft bei ungültigen Werten)
export function masseVon(p) {
  if (p.anpassung !== "fest") return anpassungMasse(p.anpassung, p.magnetLoch);
  const m = festeMasse(p.masse);
  if (!m) throw new Error("Gespeicherte Maße (aus 0.8) sind ungültig – Anpassung „druckfreundlich“ oder „spec“ wählen");
  return m;
}
const masseOderNull = (p) => {
  try {
    return masseVon(p);
  } catch {
    return null;
  }
};

// Vorgaben (letzte Größe, sonst 2 × 1; keine Magnete). Die Zahlen der Skript-Beispiele weichen bewusst davon
// ab: getippte Werte gleich den angezeigten sind Enter (Gleichheitsregel).
export const behaelterVorgaben = () => ({ anpassung: "druckfreundlich", nx: 2, ny: 1, hoehe: 3, einheit: "u", lippe: true, faecherX: 1, faecherY: 1, leiste: "aus", mulde: true, magnete: "aus", magnetLoch: MAGNETLOCH_VORGABE, masse: "" });
export const platteVorgaben = () => ({
  anpassung: "druckfreundlich", modus: "zellen", nx: 2, ny: 2, breite: 400, tiefe: 300, spiel: 0.5, lageX: "mitte", lageY: "mitte", art: "duenn", magnete: false,
  teilen: "kacheln", kachelX: KACHEL_VORGABE[0], kachelY: KACHEL_VORGABE[1], magnetLoch: MAGNETLOCH_VORGABE, masse: "",
});

// ── Pläne (rein, ohne Kern) ────────────────────────────────────────────────────────────────────────────────────

// Automatische Körper-Vorschau nur im nativen Kern und nur bis 12 Zellen / 24 Fächer (Behälter) bzw. 12
// Zellen (Platte, gemessen 3 × 2 0,6 s, 5 × 4 1,9 s nativ) – darüber und im WASM-Kern rechnet V
export const VORSCHAU_ZELLEN = 12;
export const VORSCHAU_FAECHER = 24;
// Teile je Bau (Grenze des Vermittlers für mitgelieferte Plugins, src/plugins/leitung.ts MITGELIEFERT_RAHMEN)
export const KACHELN_MAX = 4096;

export const hoeheMm = (p) => (p.einheit === "u" ? HOEHEN_EINHEIT * p.hoehe : p.hoehe);
// Stapelrand über H, um die Krone gekappt (Hülle bis H + 4,4 − k)
export const aufsatz = (lippe, m) => (lippe ? G.lippe.hoehe - m.krone : 0);
// Fächer je Richtung bei Fachbreite ≥ 5 – derselbe Ausdruck wie behaelterPlan
export const faecherMax = (mass, m) => Math.max(1, Math.floor((mass - 2 * m.wand + m.trennwand) / (G.fachMinimum + m.trennwand)));
export const behaelterName = (p) => `Gridfinity ${p.nx}×${p.ny}×${p.einheit === "u" ? mm(p.hoehe) : `${mm(p.hoehe)} mm`}`;

export function behaelterPlanen(p) {
  let m;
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
  // Klemmregeln: Vollblock unter 2 u, Fächer-Obergrenze
  const klemm = [];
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
  let gf;
  try {
    gf = behaelterPlan({ nx: p.nx, ny: p.ny, hoehe: H, lippe: p.lippe, faecherX: fx, faecherY: fy, leiste: p.leiste === "voll", mulde: p.mulde, magnete: p.magnete }, m);
  } catch (e) {
    return { ok: false, fehler: fehlerText(e) };
  }
  klemm.push(...gf.hinweise);
  const auf = aufsatz(p.lippe, m);
  const info = [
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

const randText = (r) => `Rand ${mm(r.links)}/${mm(r.rechts)} · ${mm(r.vorn)}/${mm(r.hinten)}`;

export function plattePlanen(p) {
  let m;
  try {
    m = masseVon(p);
  } catch (e) {
    return { ok: false, fehler: fehlerText(e), feld: p.anpassung === "fest" ? "anpassung" : "magnetLoch" };
  }
  const klemm = [];
  const info = [];
  let nx = p.nx, ny = p.ny, rand = { ...KEIN_RAND };
  let schubladenKacheln = null;
  if (p.modus === "schublade") {
    const zx = Math.floor((p.breite - 2 * p.spiel) / RASTER + 1e-9), zy = Math.floor((p.tiefe - 2 * p.spiel) / RASTER + 1e-9);
    if (zx < 1 || zy < 1) return { ok: false, fehler: `Schublade zu klein für eine Zelle (innen mindestens ${mm(RASTER + 2 * p.spiel)} mm je Richtung)`, feld: zx < 1 ? "breite" : "tiefe" };
    if (zx > 100 || zy > 100) return { ok: false, fehler: "Schublade: höchstens 100 Zellen je Richtung", feld: zx > 100 ? "breite" : "tiefe" };
    try {
      const s = schublade(p.breite, p.tiefe, p.kachelX, p.kachelY, p.spiel, p.lageX, p.lageY);
      ({ nx, ny, rand } = s);
      schubladenKacheln = s.kacheln;
      info.push({ name: "Schublade", wert: `${mm(p.breite)} × ${mm(p.tiefe)} → ${nx} × ${ny} Zellen, ${randText(rand)}, Spiel ${mm(s.spielX)}/${mm(s.spielY)}` });
      const weg = ["links", "rechts", "vorn", "hinten"].filter((k) => rand[k] === 0);
      if (weg.length < 4 && weg.length > 0) klemm.push(`Rand unter ${mm(RAND_MIN)} mm entfällt: ${weg.join(", ")} – geht ins Spiel`);
    } catch (e) {
      return { ok: false, fehler: fehlerText(e), feld: "breite" };
    }
  }
  const hoehe = (p.art === "boden" ? m.plattenboden : 0) + G.platte.hoehe;
  let kacheln;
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
  if (kacheln.length > KACHELN_MAX) return { ok: false, fehler: `${kacheln.length} Kacheln – höchstens ${KACHELN_MAX}; größere Kacheln wählen`, feld: p.modus === "schublade" ? "breite" : "kachelX" };
  const magnete = p.magnete && p.art === "boden";
  if (p.magnete && !magnete) klemm.push("Magnete nur mit Plattenboden – Art „mit Boden“ wählen");
  // Ganze Platte mittig um den Ursprung; jede Kachel an ihrem Platz im Raster (Stoßkanten exakt im 42er-Raster)
  const gx = (RASTER * (nx - 1) + rand.rechts - rand.links) / 2, gy = (RASTER * (ny - 1) + rand.hinten - rand.vorn) / 2;
  const mehrere = kacheln.length > 1;
  const liste = kacheln.map((k, i) => ({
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
  const kachelText = (k) => `${k.nx}×${k.ny} (${mm(k.breite)} × ${mm(k.tiefe)})`;
  const liste8 = kacheln.length > 8 ? `${kacheln.slice(0, 8).map(kachelText).join(" · ")} · … (${kacheln.length - 8} weitere)` : kacheln.map(kachelText).join(" · ");
  info.push({
    name: "Kacheln",
    wert: mehrere ? `${kacheln.length} Stück, je höchstens ${p.kachelX} × ${p.kachelY} Zellen: ${liste8}` : `ein Stück ${mm(kacheln[0].breite)} × ${mm(kacheln[0].tiefe)} mm`,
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

// ── Geometrie über den Kern der Zelle ──────────────────────────────────────────────────────────────────────────
// Reine Kern-Bausteine. Ursprung = Mitte der ersten Zelle. Was ein Bau nebenbei anlegt, räumt Formwerk nach dem Ruf ab.

class Bau {
  constructor(kern) {
    this.kern = kern;
  }
  werkzeug(w) {
    return this.kern.werkzeug(w);
  }
  rq(b, d, r, z0, z1, x = 0, y = 0) {
    return this.werkzeug({ art: "rundquader", ebene: { ...BETT, ursprung: [0, 0, z0] }, mitte: [x, y], breite: b, tiefe: d, radius: r, hoehe: z1 - z0 });
  }
  boolean(art, ziel, werkzeuge) {
    return werkzeuge.length ? this.kern[art](ziel, werkzeuge) : ziel;
  }
  fase(h, z, breite) {
    return breite > 0 ? this.kern.fase(h, { ebene: BETT, hoehe: z }, breite) : h;
  }
  rundung(h, z, radius) {
    return radius > 0 ? this.kern.rundung(h, { ebene: BETT, hoehe: z }, radius) : h;
  }
  kopie(h, x, y, z = 0) {
    return this.kern.einbacken(h, verschiebung([x, y, z]));
  }
  quader(ecke, groesse) {
    return this.werkzeug({ art: "quader", ecke, groesse });
  }
}
function massePruefen(m) {
  if (!Object.values(m).every(Number.isFinite) || m.magnetDurchmesser < 5.8 || m.magnetDurchmesser > 7.2 || m.magnetTiefe < 2 || m.magnetTiefe > 3.5 || m.magnetFase < 0 || m.magnetFase > 0.5 || m.sockelversatz < 0 || m.sockelversatz > 0.4 || m.kachelFase < 0 || m.kachelFase > 1) throw new Error("Ungültige Gridfinity-Druckmaße");
}
async function taschen(b, m, positionen) {
  const hs = [];
  for (const [x, y] of positionen) {
    hs.push(await b.werkzeug({ art: "zylinder", rolle: "schaft", basis: [x, y, -0.5], achse: [0, 0, 1], radius: m.magnetDurchmesser / 2, hoehe: m.magnetTiefe + 0.5 }));
    if (m.magnetFase > 0) hs.push(await b.werkzeug({ art: "kegel", rolle: "fase", basis: [x, y, -0.5], achse: [0, 0, 1], radius1: m.magnetDurchmesser / 2 + m.magnetFase + 0.5, radius2: m.magnetDurchmesser / 2, hoehe: m.magnetFase + 0.5 }));
  }
  return hs;
}
export const MAGNET_POSITIONEN = Object.freeze([[-13, -13], [13, -13], [-13, 13], [13, 13]].map((p) => Object.freeze(p)));
async function fuss(b, m, positionen, ueberstand = 1) {
  const a = await b.fase(await b.rq(37.2, 37.2, 1.6, 0, 3.6), 0, 0.8);
  // Fasen zuerst mit ausreichender Seitenhöhe; Überstand ggf. anschließend für die reine Probe abschneiden
  const c = await b.fase(await b.rq(41.5, 41.5, 3.75, 2.6, 5.75), 2.6, 2.15);
  let f = await b.boolean("vereinen", a, [c]);
  if (ueberstand !== 1) f = await b.boolean("schneiden", f, [await b.quader([-30, -30, -1], [60, 60, 5.75 + ueberstand])]);
  return b.boolean("abziehen", f, await taschen(b, m, positionen));
}
export async function fussBauen(kern, masse, positionen = [], ueberstand = 1) {
  massePruefen(masse);
  if (ueberstand < 0 || ueberstand > 1) throw new Error("Fußüberstand: 0–1 mm");
  return fuss(new Bau(kern), masse, positionen, ueberstand);
}
// Querschnitt eines konzentrischen Rundrechteck-Profils; Radius und Halbmaße wachsen linear um denselben Versatz
export function profilVolumen(breite, tiefe, radius, hoehe, versatz = 0) {
  const a = breite * tiefe - (4 - Math.PI) * radius ** 2;
  const umfang = 2 * (breite + tiefe) - 2 * (4 - Math.PI) * radius;
  return hoehe * (a + (umfang * versatz) / 2 + (Math.PI * versatz ** 2) / 3);
}
// Exakt stückweise Integration des Fußprofils (kein aus dem Kern gelesener Sollwert)
export function fussVolumen(ueberstand = 1) {
  return profilVolumen(35.6, 35.6, 0.8, 0.8, 0.8) + profilVolumen(37.2, 37.2, 1.6, 1.8) + profilVolumen(37.2, 37.2, 1.6, 2.15, 2.15) + profilVolumen(41.5, 41.5, 3.75, ueberstand);
}
// Dünne Platte ohne Druckversatz, Rand und Fase: Zellöffnungen überlappen nur auf Maßgrenzen
export function plattenVolumen(nx, ny) {
  rasterPruefen(nx, ny);
  const a = (b, r) => b * b - (4 - Math.PI) * r * r;
  const loch = a(36.3, 1.15) * 0.35 + profilVolumen(36.3, 36.3, 1.15, 0.7, 0.7) + a(37.7, 1.85) * 1.8 + profilVolumen(37.7, 37.7, 1.85, 2.15, 2.15);
  return (42 * nx * 42 * ny - (4 - Math.PI) * 16) * 5 - nx * ny * loch;
}
// Etikett-Leiste im Fach (YZ-Profil bei x = −fw/2 − 0,5, hochgezogen längs X): Oberkante zL (+0,5 Überstand), vorn
// 1,2 dick, Unterseite unter dem Leistenwinkel bis zur Rückwand yH – und darüber hinaus 0,5 in die Wand, auf DERSELBEN
// Schräge (vorher „− tan·L − 0,5“: am 36°-Profil (spec-treu) lag die Unterseite an der Wand 0,13 mm zu tief)
export function leistenProfil(fw, yH, zL, L, winkel) {
  const x = -fw / 2 - 0.5, t = Math.tan((winkel * Math.PI) / 180);
  return [[x, yH + 0.5, zL + 0.5], [x, yH - L, zL + 0.5], [x, yH - L, zL - 1.2], [x, yH + 0.5, zL - 1.2 - t * (L + 0.5)]];
}
export async function behaelterBauen(kern, p, signal) {
  massePruefen(p.masse);
  const b = new Bau(kern), m = p.masse, w = m.wand, t = m.trennwand;
  const cx = (p.nx - 1) * 21, cy = (p.ny - 1) * 21;
  const cache = new Map(), fuesse = [];
  for (let j = 0; j < p.ny; j++)
    for (let i = 0; i < p.nx; i++) {
      signal?.throwIfAborted();
      const ps = p.magnete === "aus" ? [] : MAGNET_POSITIONEN.filter(([x, y]) => p.magnete === "alle" || ((x < 0 ? i === 0 : i === p.nx - 1) && (y < 0 ? j === 0 : j === p.ny - 1)));
      const key = JSON.stringify(ps);
      if (!cache.has(key)) cache.set(key, await fuss(b, m, ps));
      fuesse.push(await b.kopie(cache.get(key), i * 42, j * 42));
    }
  const huelle = await b.rq(p.breite, p.tiefe, 3.75, 4.75, p.hoehe + (p.lippe ? 4.4 - m.krone : 0), cx, cy);
  const k = await b.boolean("vereinen", huelle, fuesse);
  const schneider = [];
  if (p.faecherX > 0) {
    const fw = p.fachBreite, fd = p.fachTiefe, y0 = -fd / 2, yH = fd / 2, R = p.muldenRadius, L = p.leistenTiefe;
    let c = await b.rundung(await b.rq(fw, fd, p.fachRadius, 7, p.lippe ? p.zS + 0.01 : p.hoehe + 0.5), 7, p.bodenRadius);
    const ausstattung = [];
    if (L > 0) {
      const punkte = leistenProfil(fw, yH, p.zL, L, m.leistenWinkel);
      // Polylinie → hochziehen im gemeinsamen Werkzeugbau
      ausstattung.push(await b.werkzeug({ art: "prisma", rolle: "schaft", ebene: { ursprung: punkte[0], normale: [1, 0, 0], xRichtung: [0, 1, 0] }, punkte, richtung: [1, 0, 0], hoehe: fw + 1 }));
    }
    if (R > 0) {
      const q = await b.quader([-fw / 2 - 0.5, y0 - 0.5, 6.5], [fw + 1, R + 0.5, R + 0.5]);
      const z = await b.werkzeug({ art: "zylinder", rolle: "schaft", basis: [-fw / 2 - 1, y0 + R, 7 + R], achse: [1, 0, 0], radius: R, hoehe: fw + 2 });
      ausstattung.push(await b.boolean("abziehen", q, [z]));
    }
    c = await b.boolean("abziehen", c, ausstattung);
    for (let j = 0; j < p.faecherY; j++)
      for (let i = 0; i < p.faecherX; i++) {
        signal?.throwIfAborted();
        schneider.push(await b.kopie(c, -20.75 + w + fw / 2 + i * (fw + t), -20.75 + w + fd / 2 + j * (fd + t)));
      }
  }
  if (p.lippe) {
    // Auch der Vollblock erhält nur die Stapelaussparung, keine Fächer oder Übergangsöffnung
    if (p.faecherX > 0) {
      let u = await b.fase(await b.rq(p.breite - 2 * w, p.tiefe - 2 * w, 3.75 - w, p.zS - 0.5, p.zL, cx, cy), p.zL, 2.6 - w);
      const streifen = [];
      for (let i = 1; i < p.faecherX; i++) streifen.push(await b.quader([-20.75 + w + i * p.fachBreite + (i - 1) * t, -21, p.zS - 0.6], [t, p.tiefe + 1, p.zL - p.zS + 0.7]));
      for (let j = 1; j < p.faecherY; j++) streifen.push(await b.quader([-21, -20.75 + w + j * p.fachTiefe + (j - 1) * t, p.zS - 0.6], [p.breite + 1, t, p.zL - p.zS + 0.7]));
      if (p.leistenTiefe > 0)
        for (let j = 0; j < p.faecherY; j++) {
          const yh = -20.75 + w + p.fachTiefe + j * (p.fachTiefe + t);
          streifen.push(await b.quader([-21, yh - p.leistenTiefe, p.zS - 0.6], [p.breite + 1, p.leistenTiefe + 0.5, p.zL - p.zS + 0.7]));
        }
      u = await b.boolean("abziehen", u, streifen);
      schneider.push(u);
    }
    schneider.push(await b.rq(p.breite - 5.2, p.tiefe - 5.2, 1.15, p.zL - 0.01, p.hoehe + 0.71, cx, cy));
    schneider.push(await b.fase(await b.rq(p.breite - 3.8, p.tiefe - 3.8, 1.85, p.hoehe, p.hoehe + 2.51, cx, cy), p.hoehe, 0.7));
    schneider.push(await b.fase(await b.rq(p.breite, p.tiefe, 3.75, p.hoehe + 2.5, p.hoehe + 5.4, cx, cy), p.hoehe + 2.5, 1.9));
  }
  return b.boolean("abziehen", k, schneider);
}
export async function grundplatteBauen(kern, p, m, signal) {
  rasterPruefen(p.nx, p.ny);
  massePruefen(m);
  const rand = p.rand ?? KEIN_RAND;
  if (!Object.values(rand).every((x) => Number.isFinite(x) && x >= 0)) throw new Error("Ungültiger Plattenrand");
  if (p.art && !["duenn", "boden"].includes(p.art)) throw new Error("Unbekannte Plattenart");
  if (p.magnete && p.art !== "boden") throw new Error("Magnete benötigen einen Plattenboden");
  const b = new Bau(kern), h = p.art === "boden" ? m.plattenboden : 0, s = m.sockelversatz;
  const s1 = await b.rq(36.3 + 2 * s, 36.3 + 2 * s, 1.15 + s, h || -0.5, h + 0.55);
  const s2 = await b.fase(await b.rq(37.7 + 2 * s, 37.7 + 2 * s, 1.85 + s, h + 0.35, h + 3.05), h + 0.35, 0.7);
  const s3 = await b.fase(await b.rq(42 + 2 * s, 42 + 2 * s, 4 + s, h + 2.85, h + 5.5), h + 2.85, 2.15);
  const z = await b.boolean("vereinen", s1, [s2, s3]), schneider = [];
  for (let j = 0; j < p.ny; j++)
    for (let i = 0; i < p.nx; i++) {
      signal?.throwIfAborted();
      schneider.push(await b.kopie(z, i * 42, j * 42));
      if (p.magnete) for (const [x, y] of MAGNET_POSITIONEN) schneider.push(await b.werkzeug({ art: "zylinder", rolle: "schaft", basis: [i * 42 + x, j * 42 + y, m.taschenboden], achse: [0, 0, 1], radius: m.magnetDurchmesser / 2, hoehe: h + 0.5 - m.taschenboden }));
    }
  const cx = (p.nx - 1) * 21 + (rand.rechts - rand.links) / 2, cy = (p.ny - 1) * 21 + (rand.hinten - rand.vorn) / 2;
  const platte = await b.fase(await b.rq(42 * p.nx + rand.links + rand.rechts, 42 * p.ny + rand.vorn + rand.hinten, 4, 0, h + 5, cx, cy), 0, m.kachelFase);
  return b.boolean("abziehen", platte, schneider);
}

// ── Bau der Erzeuger: Teile, Teil-Cache, Umriss ────────────────────────────────────────────────────────────────
// Behälter: EIN Körper, Drucklage = Einbaulage (Füße unten, druckOben +Z). Grundplatte: je Kachel ein Körper (Satz
// „kachel-1“ …). Kein `info` auf dem Endkörper (der Boolean prüft schon; 0,7–4,9 s gespart).

export const DRUCK_OBEN = Object.freeze([0, 0, 1]);
const teil = (rolle, name, handle, anordnung) => ({ rolle, name, handle, anordnung, druckOben: [...DRUCK_OBEN], druckbar: true });

export async function behaelterTeile(kern, plan, o) {
  o.signal.throwIfAborted();
  const handle = await kern.cache.teil(`behaelter|${JSON.stringify(plan.gf)}`, () => behaelterBauen(kern, plan.gf, o.signal));
  return { teile: [teil("behaelter", plan.name, handle, plan.anordnung)] };
}
export async function platteTeile(kern, plan, o) {
  const teile = [];
  for (const k of plan.kacheln) {
    o.signal.throwIfAborted();
    const p = { nx: k.nx, ny: k.ny, rand: { links: k.links, rechts: k.rechts, vorn: k.vorn, hinten: k.hinten }, art: plan.boden ? "boden" : "duenn", magnete: plan.magnete };
    const handle = await kern.cache.teil(`platte|${JSON.stringify([p, plan.masse])}`, () => grundplatteBauen(kern, p, plan.masse, o.signal));
    teile.push(teil(k.rolle, k.name, handle, k.anordnung));
  }
  return { teile };
}
// Vorschau ohne Körper: die Hülle (Außenmaß, Außenradius) – ein Rundquader je Teil aus dem Cache. Die Info-Zeile dazu
// setzt Formwerk schon in die Frage.
const umrissHandle = (kern, u) => kern.cache.werkzeug({ art: "rundquader", ebene: BETT, mitte: u.mitte, breite: u.breite, tiefe: u.tiefe, radius: u.radius, hoehe: u.hoehe });
export async function behaelterUmriss(kern, plan, o) {
  o.signal.throwIfAborted();
  return { teile: [teil("behaelter", plan.name, await umrissHandle(kern, plan.umriss), plan.anordnung)] };
}
export async function platteUmriss(kern, plan, o) {
  const teile = [];
  for (const k of plan.kacheln) {
    o.signal.throwIfAborted();
    teile.push(teil(k.rolle, k.name, await umrissHandle(kern, k.umriss), k.anordnung));
  }
  return { teile };
}

// ── Dialog: feste Felder und Gruppen, dazu fragen(p) für alles, was von den Werten abhängt ────────────────────

const ANPASSUNG_WERTE = [
  { wert: "druckfreundlich", name: "druckfreundlich", hinweis: "Wand 0,95 · Krone 0,45 · Sockelversatz 0,05 · Kachelfase 0,4 – gut druckbar, passt in fremde Gridfinity-Teile" },
  { wert: "spec", name: "spec-treu", hinweis: "Maße der Gridfinity-Referenz v5 ohne Anpassung" },
  // nur sichtbar, solange ein 0.8-Teil seine eingefrorenen Maße trägt (fragen)
  { wert: "fest", name: "aus 0.8", hinweis: "Maße, mit denen das Teil in 0.8 gebaut wurde" },
];
const kachelHinweis = (kx, ky) => `Kacheln mit höchstens ${kx} × ${ky} Zellen (gedreht erlaubt)`;
export const BEHAELTER_HINWEIS = "Gridfinity-Behälter – „B T H“ tippen (Zellen, Zellen, Höhe), Enter übernimmt";
export const PLATTE_HINWEISE = Object.freeze({
  zellen: "Gridfinity-Grundplatte – „B T“ in Zellen tippen, Enter übernimmt; S Schubladenmaß, A Art, M Magnete, T Teilen",
  schublade: "Gridfinity-Grundplatte – Schubladen-Innenmaß „B T“ (mm) tippen, Enter übernimmt; S Zellen, A Art, M Magnete, T Teilen",
});

/** Behälter: Höhe in u oder mm, Fächer bis zur Obergrenze des Rasters, Magnetloch nur mit Magneten und der Tabelle. */
export function behaelterFragen(p) {
  const m = masseOderNull(p);
  const fx = m ? faecherMax(RASTER * p.nx - 0.5, m) : 100, fy = m ? faecherMax(RASTER * p.ny - 0.5, m) : 100;
  return {
    felder: {
      hoehe: p.einheit === "u" ? { min: 1 } : { name: "Höhe", einheit: "mm", min: 7, schritt: 0.5 },
      faecherX: { max: Math.max(1, fx), platzhalter: `max ${fx}` },
      faecherY: { max: Math.max(1, fy), platzhalter: `max ${fy}` },
    },
    verstecken: p.magnete !== "aus" && p.anpassung === "druckfreundlich" ? [] : ["magnetLoch"],
    optionen: { anpassung: { fest: { versteckt: p.anpassung !== "fest" } } },
  };
}

/** Grundplatte: Zellen oder Schublade, Kachelgröße nur beim Teilen, Magnete nur mit Boden, Magnetloch nur mit der Tabelle. */
export function platteFragen(p) {
  const zellen = p.modus === "zellen";
  const verstecken = zellen ? ["breite", "tiefe", "spiel", "lageX", "lageY"] : ["nx", "ny"];
  if (p.teilen !== "kacheln") verstecken.push("kachelX", "kachelY");
  if (!(p.magnete && p.art === "boden" && p.anpassung === "druckfreundlich")) verstecken.push("magnetLoch");
  return {
    hinweis: zellen ? PLATTE_HINWEISE.zellen : PLATTE_HINWEISE.schublade,
    verstecken,
    optionen: {
      magnete: { true: p.art === "duenn" ? { gesperrt: true, hinweis: "nur mit Plattenboden (A)" } : {} },
      teilen: { kacheln: { hinweis: kachelHinweis(p.kachelX, p.kachelY) } },
      anpassung: { fest: { versteckt: p.anpassung !== "fest" } },
    },
  };
}

// Maß-Etiketten: Breite und Tiefe am Objekt in ganzen Rasterzellen (42 mm) – +40 ergibt eine Zelle mehr
const RASTER_MASSE = { x: { param: "nx", faktor: 1 / 42, schritt: 42 }, y: { param: "ny", faktor: 1 / 42, schritt: 42 } };

// ── Skript-Hilfen (je Befehl ≥ 2 Beispiele, jedes zugleich ein Test) ──────────────────────────────────────────

// Dünne Platte spec-treu (s = 0, f = 0) aus Kacheln: Σ Kachel-Prisma (Ecken r 4) − Zellen × Zellöffnung. Die Öffnung
// stammt aus der stückweisen Integration plattenVolumen, nicht aus dem Kern.
export function duennPlatteSoll(kacheln) {
  const ecke = (4 - Math.PI) * G.platte.radius ** 2;
  const oeffnung = (RASTER * RASTER - ecke) * G.platte.hoehe - plattenVolumen(1, 1);
  return kacheln.reduce((s, k) => s + (k.breite * k.tiefe - ecke) * G.platte.hoehe - k.nx * k.ny * oeffnung, 0);
}
const hb = (nx, ny, z) => {
  const b = (RASTER * nx - G.toleranz) / 2, t = (RASTER * ny - G.toleranz) / 2;
  return { min: [-b, -t, 0], max: [b, t, z] };
};
const pl = (b, t) => ({ min: [-b / 2, -t / 2, 0], max: [b / 2, t / 2, G.platte.hoehe] });
// Schublade 300 × 120, Spiel 0,5, Kacheln bis 5 × 4 Zellen: 7 × 2 Zellen, Rand 2,5/2,5 · 17,5/17,5 → zwei Kacheln 4×2 und 3×2
const SCHUBLADE_KACHELN = [
  { nx: 4, ny: 2, breite: 4 * RASTER + 2.5, tiefe: 2 * RASTER + 35 },
  { nx: 3, ny: 2, breite: 3 * RASTER + 2.5, tiefe: 2 * RASTER + 35 },
];

export const BEHAELTER_SKRIPT = {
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
      // druckfreundlich = die frühere Druckanpassung „generisch 0,4“ (Krone 0,45): 14 532,651 mm³,
      // Höhe 21 + Lippe 4,4 − Krone 0,45
      antworten: ["1 1 3", "einheit=u", "lippe=an", "faecherX=1", "faecherY=1", "leiste=aus", "mulde=aus", "magnete=aus", "anpassung=druckfreundlich", "fertig"],
      ergebnis: "Gridfinity-Behälter 1 × 1 × 3 u mit Stapelrand, ein Fach, druckfreundlich (14 532,651 mm³)",
      erwartet: { neu: 1, volumen: 14532.651, ...hb(1, 1, 21 + 4.4 - 0.45) },
    },
    {
      // spec-treu (Krone 0,6): 14 520,216 mm³, Höhe 21 + 4,4 − 0,6
      antworten: ["1 1 3", "einheit=u", "lippe=an", "faecherX=1", "faecherY=1", "leiste=aus", "mulde=aus", "magnete=aus", "anpassung=spec", "fertig"],
      ergebnis: "Gridfinity-Behälter 1 × 1 × 3 u, spec-treu (14 520,216 mm³)",
      erwartet: { neu: 1, volumen: 14520.216, ...hb(1, 1, 21 + 4.4 - 0.6) },
    },
  ],
};

export const PLATTE_SKRIPT = {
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
      ergebnis: "Dünne Grundplatte 1 × 1, spec-treu (1379,401 mm³)",
      erwartet: { neu: 1, volumen: plattenVolumen(1, 1), ...pl(42, 42) },
    },
    {
      antworten: ["modus=zellen", "3 2", "art=duenn", "teilen=kacheln", "anpassung=spec", "fertig"],
      ergebnis: "Dünne Grundplatte 3 × 2, spec-treu (8619,772 mm³)",
      erwartet: { neu: 1, volumen: plattenVolumen(3, 2), ...pl(126, 84) },
    },
    {
      antworten: ["modus=schublade", "300 120", "spiel=0.5", "lageX=mitte", "lageY=mitte", "art=duenn", "teilen=kacheln", "kachelX=5", "kachelY=4", "anpassung=spec", "fertig"],
      ergebnis: "Schublade 300 × 120, Kacheln bis 5 × 4 Zellen: 7 × 2 Zellen in zwei Kacheln 4×2 + 3×2, Rand 2,5 · 17,5",
      erwartet: { neu: 2, volumen: duennPlatteSoll(SCHUBLADE_KACHELN), ...pl(299, 119) },
    },
  ],
};

// ── Anmeldung ──────────────────────────────────────────────────────────────────────────────────────────────────

/** @param {Formwerk} fw */
export default function (fw) {
  // Ein Plan-Ergebnis des Kerns (ok/fehler/feld) in die Sprache der Zelle: Fehler mit Feld, Budget als Vorschau-Stufe
  const planen = (r) => {
    if (!r.ok) throw fw.fehler(r.fehler, r.feld);
    return { plan: r.plan, info: r.info, hinweise: r.hinweise, vorschau: r.plan.auto ? "voll" : "umriss" };
  };
  const anpassung = (start) => fw.wahl(start, ANPASSUNG_WERTE, { name: "Maße", ort: "seite", abschnitt: "Maße" });
  const magnetLoch = () => fw.mm(MAGNETLOCH_VORGABE, { name: "Magnetloch Ø", ort: "seite", abschnitt: "Passung", min: MAGNETLOCH_BEREICH[0], max: MAGNETLOCH_BEREICH[1], schritt: 0.05, startwert: true });
  const zellen = (start, name) => fw.anzahl(start, { name, min: 1, max: 100, einheit: false });
  const B = behaelterVorgaben();
  const P = platteVorgaben();

  fw.erzeuger({
    art: "gridfinity-behaelter",
    version: GRIDFINITY_VERSION,
    name: "Gridfinity-Behälter",
    stufen: true,
    parameter: {
      nx: zellen(B.nx, "Breite (Zellen)"),
      ny: zellen(B.ny, "Tiefe (Zellen)"),
      hoehe: fw.zahl(B.hoehe, { name: "Höhe (u)", min: 0, schritt: 1 }), // Grenzen je Einheit: fragen; über 2000 mm: Plan
      faecherX: fw.anzahl(B.faecherX, { name: "Fächer X", regler: true, abschnitt: "Fächer", min: 1, max: 100, einheit: false }),
      faecherY: fw.anzahl(B.faecherY, { name: "Fächer Y", regler: true, abschnitt: "Fächer", min: 1, max: 100, einheit: false }),
      magnetLoch: magnetLoch(),
      einheit: fw.wahl(B.einheit, [{ wert: "u", name: "u", hinweis: "Höheneinheit 7 mm" }, { wert: "mm", name: "mm" }], { name: "Einheit", taste: "u", ort: "leiste" }),
      lippe: fw.schalter(B.lippe, { name: "Stapelrand", taste: "l" }),
      magnete: fw.wahl(B.magnete, [{ wert: "aus", name: "aus" }, { wert: "alle", name: "alle", hinweis: "4 je Zelle, 6 × 2 mm" }, { wert: "ecken", name: "nur Ecken", hinweis: "4 an den Außenecken" }], { name: "Magnete", taste: "m", ort: "leiste" }),
      leiste: fw.wahl(B.leiste, [{ wert: "aus", name: "aus" }, { wert: "voll", name: "voll", hinweis: "Etikett-Leiste hinten über die ganze Fachbreite" }], { name: "Leiste", taste: "b", ort: "leiste" }),
      mulde: fw.schalter(B.mulde, { name: "Griffmulde", taste: "g" }),
      anpassung: anpassung(B.anpassung),
      masse: fw.text(B.masse, { max: 2000, versteckt: true }), // JSON einer festen Anpassung (nur „fest“), sonst leer
    },
    hinweis: BEHAELTER_HINWEIS,
    masse: RASTER_MASSE,
    katalog: {
      symbol: "▦",
      kategorie: "vorlagen",
      suchbegriffe: ["gridfinity", "behälter", "bin", "sortierkasten", "fach", "fächer", "stapelbar", "organizer", "schubladeneinsatz"],
      beschreibung: "Gridfinity-Behälter im 42-mm-Raster: Höhe in u, Fächer, Stapelrand, Magnete, Etikett-Leiste, Griffmulde – normgenau, in Drucklage",
    },
    taste: "Umschalt+g", // j ist das Scharnier
    hilfe: { ablauf: BEHAELTER_SKRIPT.ablauf, hinweise: BEHAELTER_SKRIPT.hinweise },
    beispiele: BEHAELTER_SKRIPT.beispiele,
    fragen: behaelterFragen,
    plan: (p) => planen(behaelterPlanen(p)),
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? behaelterUmriss(kern, plan, o) : behaelterTeile(kern, plan, o)),
  });

  fw.erzeuger({
    art: "gridfinity-grundplatte",
    version: GRIDFINITY_VERSION,
    name: "Gridfinity-Grundplatte",
    stufen: true,
    mehrteilVorschau: true, // Vorschau-Liste: Kacheln einzeln, ohne Vereinen nur für die Vorschau
    parameter: {
      modus: fw.wahl(P.modus, [{ wert: "zellen", name: "Zellen" }, { wert: "schublade", name: "Schublade", hinweis: "Innenmaß tippen – Zellen und Rand ergeben sich" }], { name: "Größe aus", taste: "s", ort: "leiste" }),
      nx: zellen(P.nx, "Breite (Zellen)"),
      ny: zellen(P.ny, "Tiefe (Zellen)"),
      breite: fw.mm(P.breite, { name: "Schublade B", min: 42, max: 2000, schritt: 1 }),
      tiefe: fw.mm(P.tiefe, { name: "Schublade T", min: 42, max: 2000, schritt: 1 }),
      spiel: fw.mm(P.spiel, { name: "Spiel je Seite", ort: "seite", abschnitt: "Schublade", min: 0, max: 3, schritt: 0.1 }),
      art: fw.wahl(P.art, [{ wert: "duenn", name: "dünn" }, { wert: "boden", name: "mit Boden", hinweis: "Boden für Magnete, steifer" }], { name: "Art", taste: "a", ort: "leiste" }),
      magnete: fw.schalter(P.magnete, { name: "Magnete", taste: "m" }),
      teilen: fw.wahl(P.teilen, [{ wert: "kacheln", name: "in Kacheln", hinweis: kachelHinweis(KACHEL_VORGABE[0], KACHEL_VORGABE[1]) }, { wert: "ganz", name: "ein Stück" }], { name: "Teilen", taste: "t", ort: "leiste" }),
      // Wohin das Raster rückt – der Rand liegt gegenüber („links“ = Rand rechts)
      lageX: fw.wahl(P.lageX, [{ wert: "links", name: "links", hinweis: "Rand rechts" }, { wert: "mitte", name: "mittig", hinweis: "Rand beidseitig" }, { wert: "rechts", name: "rechts", hinweis: "Rand links" }], { name: "Raster X", ort: "seite", abschnitt: "Schublade" }),
      lageY: fw.wahl(P.lageY, [{ wert: "vorn", name: "vorn", hinweis: "Rand hinten" }, { wert: "mitte", name: "mittig", hinweis: "Rand beidseitig" }, { wert: "hinten", name: "hinten", hinweis: "Rand vorn" }], { name: "Raster Y", ort: "seite", abschnitt: "Schublade" }),
      kachelX: fw.anzahl(P.kachelX, { name: "Kachel X (Zellen)", ort: "seite", abschnitt: "Kacheln", min: 1, max: 100, einheit: false }),
      kachelY: fw.anzahl(P.kachelY, { name: "Kachel Y (Zellen)", ort: "seite", abschnitt: "Kacheln", min: 1, max: 100, einheit: false }),
      magnetLoch: magnetLoch(),
      anpassung: anpassung(P.anpassung),
      masse: fw.text(P.masse, { max: 2000, versteckt: true }),
    },
    hinweis: PLATTE_HINWEISE.zellen,
    masse: RASTER_MASSE, // Maß-Etiketten (im Zellen-Modus; die Höhe bleibt bei der Wand-Regel)
    katalog: {
      symbol: "▩",
      kategorie: "vorlagen",
      suchbegriffe: ["gridfinity", "grundplatte", "baseplate", "platte", "schublade", "raster", "kachel", "kacheln", "magnetplatte"],
      beschreibung: "Gridfinity-Grundplatte aus Zellen oder Schubladenmaß, in Kacheln geteilt – dünn oder mit Boden und Magneten",
    },
    hilfe: { ablauf: PLATTE_SKRIPT.ablauf, hinweise: PLATTE_SKRIPT.hinweise },
    beispiele: PLATTE_SKRIPT.beispiele,
    fragen: platteFragen,
    plan: (p) => planen(plattePlanen(p)),
    bauen: (plan, kern, o) => (o.stufe === "umriss" ? platteUmriss(kern, plan, o) : platteTeile(kern, plan, o)),
  });
}
