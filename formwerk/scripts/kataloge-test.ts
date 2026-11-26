// Kataloge (rein, ohne Kern): Einbauteile (Bauteilkatalog) – Schnappschuss, Katalogregeln (Quelle, ≈),
// Loch > Nennmaß, Gewindebereich, Randabstand je Richtung und bei freier Drehung, Tasche der Verdrehsicherung,
// liegende Löcher und Platinenlage mit von Hand gerechneten Sollwerten.
// Die Katalogregeln gelten für jeden künftigen Katalog (magnete.ts …) – hier mit aufnehmen. Die Wellen des Drehknopfs stehen
// im Zell-Plugin (plugins/drehknopf; Herkunft je Zeile prüft scripts/knopfplan-test.ts).
//   node scripts/kataloge-test.ts
import assert from "node:assert/strict";
import {
  EINBAUTEIL_ARTEN, EINBAUTEIL_IDS, EINBAUTEILE, einbauteil, type Einbauteil, type EinbauRand, gewindeBereich, gewindeReicht, istEinbauteilId, LOCH_SPIEL,
  lochImModell, nasenMassImModell, platinenAbstand, randAus, randFrei, randMax, tMax, wertText,
} from "../src/daten/einbauteile.ts";
import { KEINE_ZUGABE, NormFehler, ohneZugaben, type Zugabe } from "../src/daten/normteile.ts";
import { startZugabe, STARTWERTE } from "../src/daten/startwerte.ts";

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));
const nahe = (a: number, b: number, was = "") => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${was}: ${a} ≠ ${b}`);
const ZEILEN = EINBAUTEIL_IDS.map((id) => EINBAUTEILE[id]);

const wert = (o: unknown, pfad: string): unknown => {
  let w = o;
  for (const t of pfad.split(".")) w = w && typeof w === "object" ? (w as Record<string, unknown>)[t] : undefined;
  return w;
};
const tiefGefroren = (o: unknown, wo: string): void => {
  if (!o || typeof o !== "object") return;
  assert.ok(Object.isFrozen(o), `${wo} ist nicht eingefroren`);
  for (const [k, w] of Object.entries(o)) tiefGefroren(w, `${wo}.${k}`);
};

// ── Regeln für jeden Katalog ──────────────────────────────────────────────
interface KatalogZeile {
  id: string;
  quellen: readonly { url: string; stelle: string }[];
  unsicher: Readonly<Record<string, string>>;
}
function katalogRegeln(katalog: string, zeilen: readonly KatalogZeile[]) {
  assert.ok(zeilen.length > 0, `${katalog}: leer`);
  assert.equal(new Set(zeilen.map((z) => z.id)).size, zeilen.length, `${katalog}: doppelte Id`);
  for (const z of zeilen) {
    const wo = `${katalog}/${z.id}`;
    assert.ok(!("eingemessen" in z), `${wo}: „eingemessen“ gibt es seit 0.8.6 nicht mehr (kein Einmessen)`);
    assert.ok(z.quellen.length >= 1, `${wo}: ohne Quelle`);
    for (const q of z.quellen) {
      const u = new URL(q.url); // wirft bei kaputter URL
      assert.equal(u.protocol, "https:", `${wo}: ${q.url}`);
      assert.ok(/\.pdf$/i.test(u.pathname), `${wo}: Quelle ist kein Datenblatt-PDF: ${q.url}`);
      assert.ok(/S\. \d/.test(q.stelle), `${wo}: Stelle ohne Seite: „${q.stelle}“`);
    }
    for (const [pfad, grund] of Object.entries(z.unsicher)) {
      assert.equal(typeof wert(z, pfad), "number", `${wo}: unsicher „${pfad}“ ist kein Maß`);
      assert.ok(grund.length >= 10, `${wo}: unsicher „${pfad}“ ohne Begründung`);
    }
  }
}

test("Einbauteile: Katalogregeln – jede Zeile mit Datenblatt, ≈ nur mit Begründung", () => {
  katalogRegeln("einbauteile", ZEILEN);
  tiefGefroren(EINBAUTEILE, "EINBAUTEILE");
});

// ── Typen vollständig ─────────────────────────────────────────────────────
const FELDER = [
  "id", "art", "name", "modell", "nenn", "nennArt", "loch", "gewinde", "mutter", "scheibe", "tiefe", "platine", "koerper", "bezugUnten", "nase", "rand",
  "quellen", "unsicher", "hinweise",
] as const satisfies readonly (keyof Einbauteil)[];
// Fehlt in FELDER ein Feld von Einbauteil, wird ALLE_FELDER zu false und der Typcheck schlägt fehl
const ALLE_FELDER: Exclude<keyof Einbauteil, (typeof FELDER)[number]> extends never ? true : false = true;

test("Einbauteile: Typen vollständig – alle Ids, alle Arten, alle Felder, Zahlen endlich", () => {
  assert.ok(ALLE_FELDER);
  assert.deepEqual(Object.keys(EINBAUTEILE), [...EINBAUTEIL_IDS]);
  assert.deepEqual(new Set(ZEILEN.map((z) => z.art)), new Set(EINBAUTEIL_ARTEN), "jede Art kommt vor");
  for (const z of ZEILEN) {
    assert.deepEqual(Object.keys(z).sort(), [...FELDER].sort(), `${z.id}: Felder`);
    for (const f of FELDER) assert.ok(z[f] !== undefined, `${z.id}.${f} fehlt`);
    assert.ok(z.name.length > 3 && z.modell.length > 3 && z.bezugUnten.length > 3, z.id);
    const zahlen = (o: unknown, pfad: string): [string, number][] =>
      typeof o === "number" ? [[pfad, o]] : o && typeof o === "object" ? Object.entries(o).flatMap(([k, w]) => zahlen(w, pfad ? `${pfad}.${k}` : k)) : [];
    for (const [pfad, x] of zahlen(z, "")) {
      if (pfad === "nase.winkel") assert.ok(x >= 0 && x < 360, `${z.id}: Winkel ${x}`);
      else assert.ok(Number.isFinite(x) && x > 0, `${z.id}.${pfad} = ${x}`);
    }
    // Gewinde und Mutter gibt es nur zusammen; LEDs und Taster hält die Platine
    assert.equal(z.gewinde === null, z.mutter === null, `${z.id}: Gewinde ohne Mutter oder umgekehrt`);
    assert.equal(z.gewinde === null, z.art === "led" || z.art === "taster", `${z.id}: gewindelos`);
    if (z.scheibe) assert.ok(z.gewinde, `${z.id}: Scheibe ohne Gewinde`);
    if (z.gewinde) {
      assert.ok(z.gewinde.laenge <= z.gewinde.buchse, `${z.id}: Gewinde länger als die Buchse`);
      assert.equal(z.nennArt, "gewinde");
      assert.equal(z.nenn, z.gewinde.d, `${z.id}: Nennmaß = Gewinde-Ø`);
    }
    assert.equal(z.loch.zugabe, "loch");
    assert.equal(z.loch.bezug, z.loch.form === "rund" ? "durchmesser" : "kante", `${z.id}: Bezug passt nicht zur Form`);
    // Verdrehsicherung: Zusatzloch rund (breite = dicke, auf den Ø), Tasche auf beide Kanten
    if (z.nase) {
      assert.equal(z.nase.zugabe, "loch");
      assert.equal(z.nase.bezug, z.nase.art === "loch" ? "durchmesser" : "kante", `${z.id}: Nasen-Bezug`);
      if (z.nase.art === "loch") assert.equal(z.nase.breite, z.nase.dicke, `${z.id}: Zusatzloch nicht rund`);
    }
    // Platine: Gewindeteile ab Auflage (= tiefe), Taster ab Kappe, LED und Kipp frei
    const ab = z.art === "taster" ? "kappe" : z.art === "led" || z.art === "kipp" ? null : "auflage";
    assert.equal(z.platine?.ab ?? null, ab, `${z.id}: Platinenbezug`);
    if (ab === "auflage") assert.equal(z.platine!.abstand, z.tiefe, `${z.id}: Platine ≠ tiefe`);
  }
});

// ── Loch > Nennmaß ────────────────────────────────────────────────────────
test("Einbauteile: Loch > Nennmaß, Startwert = Nennmaß + Spiel, LED-Kragen hält", () => {
  for (const z of ZEILEN) {
    assert.ok(z.loch.d > z.nenn, `${z.id}: Loch ${z.loch.d} ≤ Nennmaß ${z.nenn}`);
    assert.ok(z.loch.d - z.nenn <= 0.6, `${z.id}: Spiel ${z.loch.d - z.nenn} unplausibel groß`);
    if (z.loch.herkunft === "startwert") nahe(z.loch.d, z.nenn + LOCH_SPIEL, `${z.id}: Startwert-Loch`);
    // Das Loch muss auch mit „Druckzugaben aus“ größer als das Nennmaß bleiben
    assert.ok(lochImModell(z, ohneZugaben(KEINE_ZUGABE)) > z.nenn, z.id);
    // LED: Körper durch, Kragen (= Körperbreite) als Anschlag davor
    if (z.art === "led") assert.ok(z.koerper.b > z.loch.d, `${z.id}: Kragen ${z.koerper.b} fällt durchs Loch ${z.loch.d}`);
  }
  // Datenblatt-Ausschnitte (Omron B32): Kappe 6 → Ø6,5, Kappe 12 → 12,2 quadratisch
  assert.ok(EINBAUTEILE.taster6.loch.d === 6.5 && EINBAUTEILE.taster12.loch.d === 12.2 && EINBAUTEILE.taster12.loch.form === "quadrat");
});

test("Einbauteile: Verdrehsicherung liegt außerhalb des Lochs, Gewinde-Teile haben Reserve > 0", () => {
  for (const z of ZEILEN) {
    // fertige Tasche bzw. fertiges Zusatzloch (mit Spiel) darf das Loch nicht anschneiden
    const nm = nasenMassImModell(z, KEINE_ZUGABE);
    if (z.nase) assert.ok(z.nase.abstand - nm!.dicke / 2 > z.loch.d / 2, `${z.id}: Nase schneidet das Loch`);
    const b = gewindeBereich(z);
    if (b) assert.ok(b.tMax > 0 && b.tMin <= b.tMax, `${z.id}: Gewindebereich ${b.tMin}…${b.tMax}`);
    const r = z.rand;
    assert.ok(Math.min(r.oben, r.unten, r.links, r.rechts) >= z.loch.d / 2, `${z.id}: Rand kleiner als das Loch`);
    assert.ok(r.oben >= z.koerper.oben && r.unten >= z.koerper.unten && r.links >= z.koerper.b / 2 && r.rechts >= z.koerper.b / 2, `${z.id}: Rand < Hülle`);
  }
});

// ── Hilfsfunktionen mit von Hand gerechneten Sollwerten ───────────────────
test("Gewindebereich: tMax = Buchse − Mutter − Scheibe/Ring − Steigung, tMin = Buchse − Gewinde − Scheibe (von Hand)", () => {
  const soll: Record<string, [number, number, boolean] | null> = {
    klinke: [5.5 - 4.5 - 0, 5.5 - 2 - 0 - 0.5, false], // 1,0 … 3,0; Mutter und Steigung ≈
    poti9: [0, 5 - 2 - 0.4 - 0.75, true], // … 1,85 → 2-mm-Panel gibt die Warnung „Gewinde-Reserve“
    poti16: [0, 6.5 - 2 - 0.4 - 0.75, true], // … 3,35
    drehgeber: [0, 5 - 2 - 0.5 - 0.75, true], // … 1,75
    kipp: [0, 8.89 - 1.57 - 0.74 - 0.635, false], // … 5,945; Hardware ≈
    led3: null, led5: null, taster6: null, taster12: null,
  };
  for (const z of ZEILEN) {
    const b = gewindeBereich(z);
    const s = soll[z.id];
    if (s === null) {
      assert.ok(b === null && tMax(z) === null && gewindeReicht(z, 2) === null, z.id);
      continue;
    }
    nahe(b!.tMin, s[0], `${z.id} tMin`);
    nahe(b!.tMax, s[1], `${z.id} tMax`);
    assert.equal(b!.sicher, s[2], `${z.id} sicher`);
    assert.equal(tMax(z), b!.tMax);
  }
  // Grenzen von gewindeReicht: Klinke 1,0 … 3,0
  const k = EINBAUTEILE.klinke;
  assert.deepEqual([0.9, 1, 2, 3, 3.1].map((t) => gewindeReicht(k, t)), [false, true, true, true, false]);
  assert.equal(gewindeReicht(EINBAUTEILE.poti9, 2), false, "Alpha 9 mit Scheibe: 2 mm > 1,85");
  // Varianten: PEC11R mit Welle 20/25/30 (Buchse 7) → 3,75; Alpha 9 ohne Scheibe → 2,25
  const d = EINBAUTEILE.drehgeber;
  nahe(tMax({ ...d, gewinde: { ...d.gewinde!, buchse: 7, laenge: 7 } })!, 3.75, "PEC11R LB 7");
  nahe(tMax({ ...EINBAUTEILE.poti9, scheibe: null })!, 2.25, "Alpha 9 ohne Scheibe");
  // Zu kurzes Gewinde (1 mm bei Mutter 2): tMin 4,5 > tMax 3 → keine Dicke passt
  const kurz = { ...k, gewinde: { ...k.gewinde!, laenge: 1 } };
  assert.ok(gewindeBereich(kurz)!.tMin > gewindeBereich(kurz)!.tMax);
  for (const t of [0.5, 1, 2, 3, 4.5]) assert.equal(gewindeReicht(kurz, t), false, `kurz t ${t}`);
});

test("randAus je Richtung: Loch, Mutter-Eckmaß, Scheibe, Hülle, Nase (von Hand gerechnet)", () => {
  const R = (oben: number, unten: number, links: number, rechts = links): EinbauRand => ({ oben, unten, links, rechts });
  const soll: Record<string, EinbauRand> = {
    klinke: R(6, 6.48, 4.62), // Körper oben 6, Lötfahne 6,48; seitlich Mutter-Eck 8/√3 = 4,6188 > 4,5
    poti9: R(6, 7.5, 6), // Scheibe Ø12; Anschlussreihe 7,5 (Tasche 6,0 + 1,0/2 = 6,5 liegt darunter); Bügel 12/2
    poti16: R(8.5, 16, 8.5), // Ø17; Anschlussreihe Typ 41 bei 16; Tasche links 7,2 + 1,4/2 = 7,9 < 8,5
    drehgeber: R(6.7, 7.5, 7), // Körper 13,4/2; Laschen-Beine 7,5; Laschen 14/2
    led3: R(1.6, 1.6, 1.6), // Kragen 3,2/2
    led5: R(2.95, 2.95, 2.95),
    kipp: R(7.39, 6.35, 5.95), // oben Ringloch 6,1 + (2,38 + 0,2 Spiel)/2; unten Gehäuse 12,7/2; seitlich Ring 11,89/2 = 5,945
    taster6: R(3.25, 3.25, 3.85), // Ausschnitt 6,5/2; Beine 7,7/2
    taster12: R(6.1, 6.1, 6.9), // Ausschnitt 12,2/2; Beine 13,8/2
  };
  for (const z of ZEILEN) {
    assert.deepEqual(z.rand, soll[z.id], `${z.id} rand`);
    assert.deepEqual(randAus(z), z.rand, `${z.id} randAus`);
  }
  assert.equal(randMax(EINBAUTEILE.poti16), 16);
  // Mutter maßgebend: Sechskant SW 10 → Eckradius 10/√3 = 5,7735 → aufgerundet 5,78; Rändel Ø8 → 4
  const klein = { ...EINBAUTEILE.led3, koerper: { b: 2, oben: 1, unten: 1 }, mutter: { sw: 10, hoehe: 2, form: "sechskant" as const } };
  assert.deepEqual(randAus(klein), R(5.78, 5.78, 5.78));
  assert.deepEqual(randAus({ ...klein, mutter: { sw: 8, hoehe: 2, form: "raendel" } }), R(4, 4, 4));
  // Nase dreht mit dem Winkel: 2 × 0,8 auf Mitte 6,0 → in ihrer Richtung 6,4, quer 1,0 (halbe Breite)
  const nase = { art: "nase" as const, abstand: 6, breite: 2, dicke: 0.8, hoehe: 0.8, zugabe: "loch" as const, bezug: "kante" as const, herkunft: "datenblatt" as const };
  const nur = (winkel: number) => randAus({ ...klein, mutter: null, nase: { ...nase, winkel } });
  assert.deepEqual(nur(0), R(1.55, 6.4, 1.55)); // unten
  assert.deepEqual(nur(90), R(1.55, 1.55, 1.55, 6.4)); // rechts
  assert.deepEqual(nur(180), R(6.4, 1.55, 1.55)); // oben
  assert.deepEqual(nur(270), R(1.55, 1.55, 6.4, 1.55)); // links
  // 45°: Mitte 6,0·√½ = 4,2426 + Rechteck-Ausdehnung (0,4 + 1,0)·√½ = 0,99 → 5,2326 → 5,24 nach unten und rechts
  assert.deepEqual(nur(45), R(1.55, 5.24, 1.55, 5.24));
  // Startwert-Tasche: + 0,2 Spiel auf Breite und Dicke → 6,0 + 1,0/2 = 6,5, quer 2,2/2 = 1,1
  const tasche = (winkel: number) => randAus({ ...klein, mutter: null, nase: { ...nase, winkel, herkunft: "startwert" } });
  assert.deepEqual(tasche(0), R(1.55, 6.5, 1.55));
  assert.deepEqual(tasche(90), R(1.55, 1.55, 1.55, 6.5));
});

test("lochImModell: fertiges Loch + Lochzugabe „loch“ (Startwert 0,2, frei änderbar)", () => {
  const start = startZugabe();
  assert.equal(start.loch, 0.2);
  nahe(lochImModell(EINBAUTEILE.klinke, start), 6.4, "Klinke"); // 6,0 + 0,2 Spiel + 0,2 Zugabe
  nahe(lochImModell(EINBAUTEILE.poti9, start), 7.4, "Poti 9");
  nahe(lochImModell(EINBAUTEILE.led3, start), 3.3, "LED 3");
  nahe(lochImModell(EINBAUTEILE.taster12, start), 12.4, "Taster 12 (Kante)");
  const mehr: Zugabe = { ...start, loch: 0.25 }; // ein Parameter wie jeder andere
  nahe(lochImModell(EINBAUTEILE.klinke, mehr), 6.45, "Klinke mit 0,25");
  for (const z of ZEILEN) assert.equal(lochImModell(z, ohneZugaben(start)), z.loch.d, `${z.id}: Zugaben aus`);
});

// ── Regressionstests ───────────────────────────────────────────
// Unabhängige Stützfunktion: Rand, den eine Kante unter dem Winkel grad (0 = unten, 90 = rechts) braucht – aus
// Ecken und Kreisen gerechnet, nicht aus randAus/randFrei.
const formen = (z: Readonly<Einbauteil>): [number, number, number][] => {
  const k = z.koerper;
  const h = z.loch.d / 2;
  const P: [number, number, number][] = [];
  for (const x of [-k.b / 2, k.b / 2]) for (const y of [k.oben, -k.unten]) P.push([x, y, 0]);
  if (z.loch.form === "quadrat") for (const x of [-h, h]) for (const y of [-h, h]) P.push([x, y, 0]);
  else P.push([0, 0, h]);
  if (z.mutter) P.push([0, 0, z.mutter.form === "sechskant" ? z.mutter.sw / Math.sqrt(3) : z.mutter.sw / 2]);
  if (z.scheibe) P.push([0, 0, z.scheibe.d / 2]);
  const n = z.nase;
  if (n) {
    const s = n.herkunft === "startwert" ? LOCH_SPIEL : 0;
    const w = (n.winkel * Math.PI) / 180;
    const [ux, uy, tx, ty] = [Math.sin(w), -Math.cos(w), Math.cos(w), Math.sin(w)];
    const [cx, cy] = [n.abstand * ux, n.abstand * uy];
    if (n.art === "loch") P.push([cx, cy, (n.dicke + s) / 2]);
    else for (const a of [-1, 1]) for (const b of [-1, 1]) P.push([cx + (a * (n.dicke + s) * ux + b * (n.breite + s) * tx) / 2, cy + (a * (n.dicke + s) * uy + b * (n.breite + s) * ty) / 2, 0]);
  }
  return P;
};
const stuetz = (z: Readonly<Einbauteil>, grad: number) => {
  const w = (grad * Math.PI) / 180;
  return Math.max(...formen(z).map(([x, y, r]) => x * Math.sin(w) - y * Math.cos(w) + r));
};

test("randFrei: freie Drehung – Ecken der Hülle zählen, randMax reicht schräg nicht (von Hand, 45°)", () => {
  const soll: Record<string, number> = {
    klinke: 7.89, // √(4,5² + 6,48²) = 7,8893
    poti9: 9.61, // √(6² + 7,5²) = 9,6047
    poti16: 18.12, // √(8,5² + 16²) = 18,1177 (Rechteck-Hülle um Ø17 + Anschlussreihe, sicher)
    drehgeber: 10.26, // √(7² + 7,5²) = 10,2591
    led3: 2.27, // 1,6·√2 = 2,2627
    led5: 4.18, // 2,95·√2 = 4,1719
    kipp: 7.39, // Ringloch 6,1 + 2,58/2 > Gehäuse √(3,43² + 6,35²) = 7,2172
    taster6: 4.89, // √(3,85² + 3²) = 4,8808
    taster12: 9.15, // √(6,9² + 6²) = 9,1439 > Ausschnittecke 12,2/√2 = 8,6267
  };
  for (const z of ZEILEN) assert.equal(randFrei(z), soll[z.id], `${z.id} randFrei`);
  // Quadratischer Ausschnitt größer als die Hülle: halbe Diagonale 12,2/√2 = 8,6267 → 8,63 (randMax nur 6,1);
  // Zusatzloch zählt als Kreis: 6,1 + 2,58/2 = 7,39, die Tasche mit ihrer Ecke √((6 + 0,5)² + 1,1²) = 6,5924 → 6,6
  const quadrat = { ...EINBAUTEILE.taster12, koerper: { b: 2, oben: 1, unten: 1 } };
  assert.equal(randFrei(quadrat), 8.63);
  assert.equal(randMax({ rand: randAus(quadrat) }), 6.1);
  const ohne = { ...EINBAUTEILE.led3, koerper: { b: 2, oben: 1, unten: 1 } };
  assert.equal(randFrei({ ...ohne, nase: EINBAUTEILE.kipp.nase }), 7.39);
  assert.equal(randFrei({ ...ohne, nase: EINBAUTEILE.poti9.nase }), 6.6);
  // Kante unter 45° (zwischen unten und rechts): die Ecke (b/2, −unten) ragt (b/2 + unten)/√2 weit
  const t12 = EINBAUTEILE.taster12;
  const dg = EINBAUTEILE.drehgeber;
  nahe(stuetz(t12, 45), 12.9 / Math.SQRT2, "taster12 45°"); // 9,1217
  nahe(stuetz(dg, 45), 14.5 / Math.SQRT2, "drehgeber 45°"); // 10,2530
  for (const z of [t12, dg]) {
    assert.ok(stuetz(z, 45) > randMax(z) + 2, `${z.id}: randMax wäre um > 2 mm zu klein`);
    assert.ok(stuetz(z, 45) <= randFrei(z), `${z.id}: randFrei zu klein`);
  }
  // Alle Zeilen, ganze Gradzahlen: randFrei deckt jede Richtung und ist knapp (Rundung 0,01 + Raster 1°);
  // die vier Achsrichtungen stimmen mit rand überein
  for (const z of ZEILEN) {
    let max = 0;
    for (let g = 0; g < 360; g++) {
      const h = stuetz(z, g);
      assert.ok(h <= randFrei(z) + 1e-9, `${z.id} ${g}°: ${h} > ${randFrei(z)}`);
      max = Math.max(max, h);
    }
    assert.ok(max >= randFrei(z) - 0.011, `${z.id}: randFrei ${randFrei(z)} unnötig groß (${max})`);
    const achsen: [keyof EinbauRand, number][] = [["unten", 0], ["rechts", 90], ["oben", 180], ["links", 270]];
    for (const [r, g] of achsen) assert.ok(z.rand[r] >= stuetz(z, g) - 1e-9 && z.rand[r] - stuetz(z, g) < 0.01, `${z.id} ${r}`);
  }
});

test("Taster: B32-Kappe nur auf vorstehendem Stößel, Kappe oben = Stößel − Bohrung + Kappe = 10,0 (Omron)", () => {
  // B3F S. 1: flach 4,3 (B3F-1000/-4000 …), vorstehend 7,3 (B3F-1050/-1052/-1055/-1056, -4050/-4055);
  // B32 S. 2/3: Kappen B32-2010 und B32-1310 je 5,5 hoch mit 2,8 tiefer Bohrung, oben 10,0 ± 0,4 über der Platine
  const STOESSEL: Record<string, number> = { "1000": 4.3, "4000": 4.3, "1050": 7.3, "1052": 7.3, "1055": 7.3, "1056": 7.3, "4050": 7.3, "4055": 7.3 };
  const KAPPE: Record<string, { hoehe: number; bohrung: number }> = { "2010": { hoehe: 5.5, bohrung: 2.8 }, "1310": { hoehe: 5.5, bohrung: 2.8 } };
  for (const z of ZEILEN.filter((z) => z.art === "taster")) {
    const schalter = /B3F-(\d{4})/.exec(z.modell)?.[1] ?? "";
    const kappe = /B32-(\d{4})/.exec(z.modell)?.[1] ?? "";
    assert.equal(STOESSEL[schalter], 7.3, `${z.id}: B3F-${schalter} hat keinen vorstehenden Stößel – B32-Kappe hält nicht`);
    nahe(STOESSEL[schalter] - KAPPE[kappe].bohrung + KAPPE[kappe].hoehe, z.platine!.abstand, `${z.id}: Kappe über Platine`);
    // die zitierte B3F-Zeichnung ist die des genannten Modells
    const stelle = z.quellen.find((q) => q.url.endsWith("en-b3f.pdf"))!.stelle;
    assert.ok(stelle.includes(schalter), `${z.id}: Quelle „${stelle}“ zeigt nicht auf B3F-${schalter}`);
  }
  assert.match(EINBAUTEILE.taster6.modell, /^Omron B3F-1050 \+ Kappe B32-2010$/);
});

test("nasenMassImModell: Tasche/Zusatzloch = Maß + Spiel + Lochzugabe, liegend + 0,1 (von Hand)", () => {
  const start = startZugabe();
  assert.deepEqual(nasenMassImModell(EINBAUTEILE.poti9, start), { breite: 2.4, dicke: 1.2 }); // 2 / 0,8 + 0,2 + 0,2
  assert.deepEqual(nasenMassImModell(EINBAUTEILE.poti16, start), { breite: 3.2, dicke: 1.6 }); // 2,8 / 1,2 + 0,4
  assert.deepEqual(nasenMassImModell(EINBAUTEILE.kipp, start), { breite: 2.78, dicke: 2.78 }); // Ø2,38 + 0,2 + 0,2
  assert.deepEqual(nasenMassImModell(EINBAUTEILE.kipp, start, true), { breite: 2.88, dicke: 2.88 }); // liegend + 0,1
  // Auch mit „Zugaben aus“ ist die Tasche größer als die Nase (0,8-Nase in 1,0-Tasche)
  for (const z of ZEILEN) {
    const m = nasenMassImModell(z, ohneZugaben(start));
    if (!z.nase) {
      assert.equal(m, null, z.id);
      continue;
    }
    assert.ok(m!.breite > z.nase.breite && m!.dicke > z.nase.dicke, `${z.id}: Tasche ${m!.breite}×${m!.dicke} zu klein`);
  }
  assert.deepEqual(nasenMassImModell(EINBAUTEILE.poti9, KEINE_ZUGABE), { breite: 2.2, dicke: 1 });
  // herkunft „datenblatt“ bekommt kein Spiel
  const p9 = EINBAUTEILE.poti9;
  assert.deepEqual(nasenMassImModell({ nase: { ...p9.nase!, herkunft: "datenblatt" } }, start), { breite: 2.2, dicke: 1 });
});

test("lochImModell liegend: + 0,1 (Startwert spiel.bohrungLiegend), „Zugaben aus“ lässt ihn stehen", () => {
  assert.equal(STARTWERTE.spiel.bohrungLiegend, 0.1);
  const k = EINBAUTEILE.klinke; // fertig 6,2
  const start = startZugabe();
  nahe(lochImModell(k, start), 6.4, "stehend");
  nahe(lochImModell(k, start, true), 6.5, "liegend");
  nahe(lochImModell(k, ohneZugaben(start), true), 6.3, "liegend, Zugaben aus");
  nahe(lochImModell(k, KEINE_ZUGABE, true), 6.3, "liegend, keine Zugabe");
  nahe(lochImModell(EINBAUTEILE.taster12, start, true), 12.5, "Taster 12 liegend (Kante)");
  for (const z of ZEILEN) assert.equal(lochImModell(z, start, false), lochImModell(z, start), `${z.id}: false = stehend`);
});

test("platinenAbstand: Gewindeteile fest, Taster 10 − t − Überstand, LED/Kipp frei (von Hand)", () => {
  for (const t of [1, 1.6, 2, 3]) {
    assert.equal(platinenAbstand(EINBAUTEILE.poti9, t), 10, `poti9 t ${t}`);
    assert.equal(platinenAbstand(EINBAUTEILE.drehgeber, t), 6.5);
    assert.equal(platinenAbstand(EINBAUTEILE.klinke, t), 9);
    assert.equal(platinenAbstand(EINBAUTEILE.poti16, t), 10.7);
    for (const id of ["led3", "led5", "kipp"] as const) assert.equal(platinenAbstand(EINBAUTEILE[id], t), null, id);
  }
  const t6 = EINBAUTEILE.taster6;
  nahe(platinenAbstand(t6, 1.6)!, 8.4, "1,6-mm-Platte bündig"); // nicht tiefe 8 – das war der Fehler
  nahe(platinenAbstand(t6, 1)!, 9, "1-mm-Platte");
  nahe(platinenAbstand(t6, 1.6, 0.5)!, 7.9, "Kappe 0,5 über der Front");
  for (const id of ["taster6", "taster12"] as const) assert.equal(platinenAbstand(EINBAUTEILE[id], 2), EINBAUTEILE[id].tiefe, `${id}: tiefe gilt bei t = 2`);
  for (const [t, u] of [[0, 0], [-1, 0], [Number.NaN, 0], [2, -0.1], [10, 0], [8, 2]]) assert.throws(() => platinenAbstand(t6, t, u), NormFehler, `t ${t} Ü ${u}`);
  assert.throws(() => platinenAbstand(EINBAUTEILE.led3, 0), NormFehler, "t wird auch bei freier Platine geprüft");
});

test("einbauteil(): Nachschlagen und Ablehnung unbekannter Ids (Fern)", () => {
  for (const id of EINBAUTEIL_IDS) assert.equal(einbauteil(id), EINBAUTEILE[id]);
  for (const x of ["poti", "", "KLINKE", "toString", "__proto__"]) {
    assert.ok(!istEinbauteilId(x), x);
    const passt = (e: Error) => e instanceof NormFehler && e.code === "ungueltige_eingabe" && /erlaubt: klinke/.test(e.message);
    assert.throws(() => einbauteil(x), passt);
  }
});

test("wertText: unsichere Maße mit ≈, sichere ohne", () => {
  const k = EINBAUTEILE.klinke;
  assert.equal(wertText(k, "mutter.sw"), "≈8");
  assert.equal(wertText(k, "gewinde.steigung"), "≈0,5");
  assert.equal(wertText(k, "loch.d"), "6,2");
  assert.equal(wertText(EINBAUTEILE.kipp, "gewinde.buchse"), "8,89");
  assert.equal(wertText(EINBAUTEILE.poti16, "nase.abstand"), "≈7,2");
  for (const z of ZEILEN) for (const p of Object.keys(z.unsicher)) assert.ok(wertText(z, p).startsWith("≈"), `${z.id}.${p}`);
  assert.throws(() => wertText(k, "name"), NormFehler);
  assert.throws(() => wertText(k, "nase.abstand"), NormFehler); // Klinke hat keine Nase
});

// ── Schnappschuss ─────────────────────────────────────────────────────────
// Jede Wertänderung im Katalog muss hier sichtbar nachgetragen werden – mit Quelle in einbauteile.ts.
const f = (z: Readonly<Einbauteil>, p: string) => wertText(z, p);
const komma = (x: number) => String(x).replace(".", ",");
const gewindeText = (z: Readonly<Einbauteil>) => {
  const b = gewindeBereich(z);
  return b ? `Platte ${b.sicher ? "" : "≈"}${komma(b.tMin)}…${komma(b.tMax)}` : "Platte frei";
};
const zeileText = (z: Readonly<Einbauteil>): string =>
  [
    `${z.id} (${z.art}) ${z.modell}`,
    `nenn ${f(z, "nenn")} ${z.nennArt}`,
    `loch ${z.loch.form} ${f(z, "loch.d")} +${z.loch.zugabe}/${z.loch.bezug} ${z.loch.herkunft}`,
    z.gewinde
      ? `${z.gewinde.bez} Ø${f(z, "gewinde.d")} P${f(z, "gewinde.steigung")} Buchse ${f(z, "gewinde.buchse")} Gewinde ${f(z, "gewinde.laenge")}`
      : "gewindelos",
    z.mutter ? `Mutter ${z.mutter.form} ${f(z, "mutter.sw")}×${f(z, "mutter.hoehe")}` : "ohne Mutter",
    z.scheibe ? `Scheibe Ø${f(z, "scheibe.d")}×${f(z, "scheibe.dicke")}` : "ohne Scheibe",
    `tiefe ${f(z, "tiefe")}`,
    z.platine ? `Platine ab ${z.platine.ab} ${f(z, "platine.abstand")}` : "Platine frei",
    `Körper ${f(z, "koerper.b")} ↑${f(z, "koerper.oben")} ↓${f(z, "koerper.unten")} (unten = ${z.bezugUnten})`,
    z.nase
      ? `${z.nase.art} r${f(z, "nase.abstand")} ∠${f(z, "nase.winkel")} ${f(z, "nase.breite")}×${f(z, "nase.dicke")} h${f(z, "nase.hoehe")} +${z.nase.zugabe}/${z.nase.bezug} ${z.nase.herkunft}`
      : "ohne Nase",
    `Rand ↑${f(z, "rand.oben")} ↓${f(z, "rand.unten")} ←${f(z, "rand.links")} →${f(z, "rand.rechts")} frei ${komma(randFrei(z))}`,
    gewindeText(z),
  ].join(" | ");

const SCHNAPPSCHUSS: readonly string[] = [
  "klinke (klinke) Thonkiconn PJ398SM (Zeichnung PJ301M-12) | nenn 6 gewinde | loch rund 6,2 +loch/durchmesser startwert | M6×0,5 Ø6 P≈0,5 Buchse 5,5 Gewinde 4,5 | Mutter sechskant ≈8×≈2 | ohne Scheibe | tiefe 9 | Platine ab auflage 9 | Körper 9 ↑6 ↓6,48 (unten = Lötfahne 1 (Masse)) | ohne Nase | Rand ↑6 ↓6,48 ←4,62 →4,62 frei 7,89 | Platte ≈1…3",
  "poti9 (poti) Alpha RD901F-40 (M7-Buchse) | nenn 7 gewinde | loch rund 7,2 +loch/durchmesser startwert | M7×0,75 Ø7 P0,75 Buchse 5 Gewinde 5 | Mutter sechskant 10×2 | Scheibe Ø12×0,4 | tiefe 10 | Platine ab auflage 10 | Körper 12 ↑4,85 ↓7,5 (unten = Anschlüsse 1-2-3) | nase r6 ∠0 2×0,8 h0,8 +loch/kante startwert | Rand ↑6 ↓7,5 ←6 →6 frei 9,61 | Platte 0…1,85",
  "poti16 (poti) Alpha RV16AF-41 (M7-Buchse) | nenn 7 gewinde | loch rund 7,2 +loch/durchmesser startwert | M7×0,75 Ø7 P0,75 Buchse 6,5 Gewinde 6,5 | Mutter sechskant 10×2 | Scheibe Ø12×0,4 | tiefe 10,7 | Platine ab auflage 10,7 | Körper 17 ↑8,5 ↓16 (unten = Anschlüsse 1-2-3) | nase r≈7,2 ∠≈270 2,8×1,2 h≈2 +loch/kante startwert | Rand ↑8,5 ↓16 ←8,5 →8,5 frei 18,12 | Platte 0…3,35",
  "drehgeber (drehgeber) Bourns PEC11R-4xxxF, Welle 15 (Buchse 5) | nenn 7 gewinde | loch rund 7,2 +loch/durchmesser startwert | M7×0,75 Ø7 P0,75 Buchse 5 Gewinde 5 | Mutter sechskant 10×2 | Scheibe Ø12×0,5 | tiefe 6,5 | Platine ab auflage 6,5 | Körper 14 ↑6,7 ↓7,5 (unten = Anschlüsse A-C-B) | ohne Nase | Rand ↑6,7 ↓7,5 ←7 →7 frei 10,26 | Platte 0…1,75",
  "led3 (led) Kingbright WP710A10ID (T-1) | nenn 2,9 koerper | loch rund ≈3,1 +loch/durchmesser startwert | gewindelos | ohne Mutter | ohne Scheibe | tiefe 1 | Platine frei | Körper 3,2 ↑1,6 ↓1,6 (unten = Kathode (Abflachung)) | ohne Nase | Rand ↑1,6 ↓1,6 ←1,6 →1,6 frei 2,27 | Platte frei",
  "led5 (led) Kingbright WP7113ID (T-1¾) | nenn 5 koerper | loch rund 5,2 +loch/durchmesser startwert | gewindelos | ohne Mutter | ohne Scheibe | tiefe 1 | Platine frei | Körper 5,9 ↑2,95 ↓2,95 (unten = Kathode (Abflachung)) | ohne Nase | Rand ↑2,95 ↓2,95 ←2,95 →2,95 frei 4,18 | Platte frei",
  "kipp (kipp) E-Switch 100SP1T1B1 (¼″-40, Buchse B1) | nenn 6,35 gewinde | loch rund 6,55 +loch/durchmesser startwert | ¼″-40 UNS Ø6,35 P0,635 Buchse 8,89 Gewinde 8,89 | Mutter sechskant ≈7,92×≈1,57 | Scheibe Ø≈11,89×≈0,74 | tiefe 8,89 | Platine frei | Körper 6,86 ↑6,35 ↓6,35 (unten = Anschluss 1 (Stellung 1)) | loch r6,1 ∠≈180 2,38×2,38 h≈0,74 +loch/durchmesser startwert | Rand ↑7,39 ↓6,35 ←5,95 →5,95 frei 7,39 | Platte ≈0…5,945",
  "taster6 (taster) Omron B3F-1050 + Kappe B32-2010 | nenn 6 kappe | loch rund 6,5 +loch/durchmesser datenblatt | gewindelos | ohne Mutter | ohne Scheibe | tiefe ≈8 | Platine ab kappe 10 | Körper 7,7 ↑3 ↓3 (unten = Seite ohne Beine (Beine links/rechts)) | ohne Nase | Rand ↑3,25 ↓3,25 ←3,85 →3,85 frei 4,89 | Platte frei",
  "taster12 (taster) Omron B3F-4055 + Kappe B32-1310 | nenn 12 kappe | loch quadrat 12,2 +loch/kante datenblatt | gewindelos | ohne Mutter | ohne Scheibe | tiefe ≈8 | Platine ab kappe 10 | Körper 13,8 ↑6 ↓6 (unten = Seite ohne Beine (Beine links/rechts)) | ohne Nase | Rand ↑6,1 ↓6,1 ←6,9 →6,9 frei 9,15 | Platte frei",
];

const QUELLEN_SOLL: Readonly<Record<string, readonly string[]>> = {
  klinke: ["https://www.thonk.co.uk/wp-content/uploads/2014/02/Thonkiconn_Jack_Datasheet.pdf"],
  poti9: ["https://www.taydaelectronics.com/datasheets/files/SP26020021_RD901F-40-15R1-B10K-0CD-1.pdf"],
  poti16: ["https://cdn-blog.adafruit.com/uploads/2022/01/Taiwan-Alpha-16mm-pots-datasheet.pdf"],
  drehgeber: ["https://www.bourns.com/docs/product-datasheets/pec11r.pdf"],
  led3: ["https://www.kingbrightusa.com/images/catalog/SPEC/WP710A10ID.pdf"],
  led5: ["https://www.kingbrightusa.com/images/catalog/SPEC/WP7113ID.pdf"],
  kipp: ["https://configured-product-images.s3.amazonaws.com/Datasheets/100.pdf", "https://www.mouser.com/datasheet/2/979/dailywell_10012019_2M_Series-1660477.pdf"],
  taster6: ["https://omronfs.omron.com/en_US/ecb/products/pdf/en-b32.pdf", "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf"],
  taster12: ["https://omronfs.omron.com/en_US/ecb/products/pdf/en-b32.pdf", "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf"],
};

test("Einbauteile: Schnappschuss aller Zeilen und Quellen", () => {
  const ist = ZEILEN.map(zeileText);
  if (process.argv.includes("--zeigen")) console.log(ist.map((z) => JSON.stringify(z)).join(",\n"));
  assert.deepEqual(ist, SCHNAPPSCHUSS);
  assert.deepEqual(Object.fromEntries(ZEILEN.map((z) => [z.id, z.quellen.map((q) => q.url)])), QUELLEN_SOLL);
});

console.log(`\n${n} Tests grün`);
