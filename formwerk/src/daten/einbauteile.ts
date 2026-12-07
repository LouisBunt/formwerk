// Einbauteile-Katalog: Frontplatten-Bauteile für Eurorack-Panels und
// Gehäuse-Öffnungen – Klinke, Potis, Drehgeber, LEDs, Kippschalter, Taster. Ein gemeinsamer Katalog,
// damit Panel und Gehäuse dieselben Löcher, dieselbe Gewinde-Reserve-Regel (gewindeBereich) und dieselben Quellen sehen.
// Rein und ohne Seiteneffekte; im Befehlscode stehen keine Bauteilmaße.
//
// Regeln (wie alle Kataloge): jede Zeile nennt ihr Datenblatt (URL + Stelle), und jede Änderung ist im
// Schnappschuss (scripts/kataloge-test.ts) sichtbar. Was das Datenblatt nicht nennt, steht in `unsicher` (Anzeige „≈“) – geschätzt wird nur dort,
// und nur mit Begründung.
//
// Maße in mm. Lage am Bauteil (Blick auf die Front, Achse = Lochmitte): „unten“ ist die Seite, die
// `bezugUnten` nennt (meist die Anschlüsse); Winkel zählen gegen den Uhrzeigersinn ab „unten“.
// Werte aus den Datenblättern (Stand 19.10.2026; poti9, drehgeber und taster12 Feld für Feld gegengeprüft). Offen und markiert: Muttermaße der Thonkiconn, Hardware des Kippschalters, Lage
// der Nase am 16-mm-Poti.
//
// Ins Modell: lochImModell und nasenMassImModell geben das Maß samt Lochzugabe – stehend gedruckt;
// Öffnungen in einer Wand (liegend gedruckt) bekommen fest STARTWERTE.spiel.bohrungLiegend (0,1) dazu.
// Randabstand: `rand` gilt für Kanten parallel zu den Bauteilachsen (Drehung in 90°-Schritten), randFrei für jede
// Drehung. Platinenlage: platinenAbstand(z, t) – beim Taster hängt sie von der Plattendicke ab.

import { NormFehler, type Zugabe } from "./normteile.ts";
import { STARTWERTE } from "./startwerte.ts";
import { komma, tr } from "../sprache/sprache.ts";

export const EINBAUTEIL_IDS = ["klinke", "poti9", "poti16", "drehgeber", "led3", "led5", "kipp", "taster6", "taster12"] as const;
export type EinbauteilId = (typeof EINBAUTEIL_IDS)[number];
export const EINBAUTEIL_ARTEN = ["klinke", "poti", "drehgeber", "led", "kipp", "taster"] as const;
export type EinbauteilArt = (typeof EINBAUTEIL_ARTEN)[number];

// Panelloch. d = Ø (rund) bzw. Kantenlänge (quadrat) des fertigen Lochs; die Zugabe kommt noch dazu (`zugabe`
// nennt das Feld der Zugabe, `bezug` worauf es wirkt). herkunft „datenblatt“ = vom Hersteller empfohlener
// Ausschnitt; „startwert“ = Nennmaß + Spiel.
export interface EinbauLoch {
  form: "rund" | "quadrat";
  d: number;
  zugabe: "loch";
  bezug: "durchmesser" | "kante";
  herkunft: "datenblatt" | "startwert";
}
export interface EinbauGewinde {
  bez: string; // „M7×0,75“, „¼″-40 UNS“
  d: number; // Nenn-Ø
  steigung: number;
  buchse: number; // Buchsenlänge ab Auflagefläche
  laenge: number; // davon mit Gewinde (vom Buchsenende gezählt)
}
export interface EinbauMutter {
  sw: number; // Schlüsselweite (sechskant) bzw. Außen-Ø (rändel)
  hoehe: number;
  form: "sechskant" | "raendel";
}
// Was zwischen Platte und Mutter liegt (Scheibe, Sicherungsring) – zählt für die Gewinde-Reserve
export interface EinbauScheibe {
  d: number;
  dicke: number;
}
// Hüllmaß hinter der Platte bis zur Platinenebene, mit Haltebügeln und Anschlüssen (bis zur Mitte der
// äußersten Anschlussreihe): Breite quer, Ausdehnung ab Achse nach oben und nach unten
export interface EinbauKoerper {
  b: number;
  oben: number;
  unten: number;
}
// Verdrehsicherung. nase = Lasche am Bauteil, die über die Auflage vorsteht (Tasche in der Platte oder
// abbrechen); loch = Zusatzloch für die Lasche eines Sicherungsrings. abstand = Achse → Mitte der Nase bzw.
// des Lochs; breite tangential, dicke radial (beim Loch beide = Ø); hoehe = Überstand bzw. Ringdicke.
// breite/dicke sind Teil- bzw. Datenblattmaße, nicht die Öffnung: Tasche bzw. Zusatzloch = Maß + Spiel
// (herkunft „startwert“: LOCH_SPIEL, „datenblatt“: 0) + Zugabe `zugabe`, wie beim Panelloch – bezug
// „durchmesser“ (loch) auf den Ø, „kante“ (nase) auf Breite und Dicke je als volles Maß. Ohne Spiel passt die
// 0,8-Nase nicht in eine 0,8-Tasche. Die Taschentiefe (hoehe + Toleranz) setzt der Erzeuger.
export interface EinbauNase {
  art: "nase" | "loch";
  abstand: number;
  winkel: number;
  breite: number;
  dicke: number;
  hoehe: number;
  zugabe: "loch";
  bezug: "durchmesser" | "kante";
  herkunft: "datenblatt" | "startwert";
}
// Lage der Platine hinter der Platte. ab „auflage“: abstand = Auflage (Plattenrückseite) → Platine, unabhängig
// von der Plattendicke. ab „kappe“ (Taster): Omron bemaßt nur Kappe oben → Platine; hinter der Platte bleiben
// abstand − t − Überstand der Kappe (platinenAbstand). null = Platine frei (LED-Beine, Kipp-Lötösen).
export interface EinbauPlatine {
  ab: "auflage" | "kappe";
  abstand: number;
}
// Kleinster Abstand Lochmitte → Plattenrand je Richtung (Blick auf die Front, „unten“ = bezugUnten; „rechts“
// liegt 90° gegen den Uhrzeigersinn von „unten“). Gilt für Kanten parallel zu den Bauteilachsen.
export interface EinbauRand {
  oben: number;
  unten: number;
  links: number;
  rechts: number;
}
export interface EinbauQuelle {
  url: string;
  stelle: string; // Seite / Abbildung
}

export interface Einbauteil {
  id: EinbauteilId;
  art: EinbauteilArt;
  name: string; // Anzeige
  modell: string; // Herstellerbezeichnung der belegten Zeile
  nenn: number; // Bohrungs-Nennmaß
  nennArt: "gewinde" | "koerper" | "kappe"; // worauf sich nenn bezieht
  loch: EinbauLoch;
  gewinde: EinbauGewinde | null; // null = gewindelos (Platine hält das Teil)
  mutter: EinbauMutter | null;
  scheibe: EinbauScheibe | null;
  // Platzbedarf hinter der Platte: Gewindeteile Auflage → Platine, Kipp Gehäuse (Anschlüsse kommen dazu), LED nur
  // der Kragen, Taster bei t = 2 mit bündiger Kappe (≈). Die Platinenlage gibt platinenAbstand, nicht tiefe.
  tiefe: number;
  platine: EinbauPlatine | null;
  koerper: EinbauKoerper;
  bezugUnten: string;
  nase: EinbauNase | null;
  rand: EinbauRand; // aus randAus, mit in den Schnappschuss
  quellen: readonly EinbauQuelle[];
  unsicher: Readonly<Record<string, string>>; // Pfad (z. B. "mutter.sw") → warum ≈
  hinweise: readonly string[];
}

const QUELLE = {
  thonk: "https://www.thonk.co.uk/wp-content/uploads/2014/02/Thonkiconn_Jack_Datasheet.pdf",
  rd901f: "https://www.taydaelectronics.com/datasheets/files/SP26020021_RD901F-40-15R1-B10K-0CD-1.pdf",
  rv16: "https://cdn-blog.adafruit.com/uploads/2022/01/Taiwan-Alpha-16mm-pots-datasheet.pdf",
  pec11r: "https://www.bourns.com/docs/product-datasheets/pec11r.pdf",
  led3: "https://www.kingbrightusa.com/images/catalog/SPEC/WP710A10ID.pdf",
  led5: "https://www.kingbrightusa.com/images/catalog/SPEC/WP7113ID.pdf",
  eswitch: "https://configured-product-images.s3.amazonaws.com/Datasheets/100.pdf",
  dailywell: "https://www.mouser.com/datasheet/2/979/dailywell_10012019_2M_Series-1660477.pdf",
  b3f: "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf",
  b32: "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b32.pdf",
} as const;

// Spiel auf den Nenn-Ø, wo das Datenblatt kein Panelloch nennt (Gewindebuchsen, LED-Körper). Ein Startwert
// wie die Lochzugaben: FDM-Löcher sind unrund, ein Loch genau auf Nennmaß klemmt.
export const LOCH_SPIEL = 0.2;

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

// Fertige Tasche bzw. fertiges Zusatzloch ohne Zugabe: Maß + Spiel (EinbauNase)
const nasenSpiel = (n: EinbauNase) => (n.herkunft === "startwert" ? LOCH_SPIEL : 0);
const aufHundertstel = (x: number) => Math.ceil(r6(x) * 100 - 1e-6) / 100; // aufrunden: 4,6188 → 4,62
// Kreise um die Achse: Loch (quadratisch: Inkreis, die Ecken zählt randFrei), Mutter (Eckmaß – sie kann jede
// Lage haben), Scheibe/Ring
const rundRadius = (z: Pick<Einbauteil, "loch" | "mutter" | "scheibe">) => {
  const m = z.mutter;
  return Math.max(z.loch.d / 2, m ? (m.form === "sechskant" ? m.sw / Math.sqrt(3) : m.sw / 2) : 0, z.scheibe ? z.scheibe.d / 2 : 0);
};

// Randabstand je Richtung: das Größte von Loch, Mutter, Scheibe/Ring, Hüllmaß hinter der Platte und
// Verdrehsicherung (fertige Tasche bzw. fertiges Loch in seiner Lage) – bündig, ohne Steg. Den Steg zur Kante
// gibt der Erzeuger dazu (Mindestwand). Gilt NUR für Kanten parallel
// zu den Bauteilachsen, also Drehung in 90°-Schritten wie am Eurorack-Panel (Richtungen tauschen dann). randMax ist bei
// schräger Kante zu klein (die Ecken der Hülle liegen weiter außen) – bei freier Drehung randFrei nehmen.
const RICHTUNGEN = { oben: [0, 1], unten: [0, -1], links: [-1, 0], rechts: [1, 0] } as const;
export function randAus(z: Pick<Einbauteil, "loch" | "mutter" | "scheibe" | "koerper" | "nase">): EinbauRand {
  const { nase: n, koerper: k } = z;
  const rund = rundRadius(z);
  const huelle: EinbauRand = { oben: k.oben, unten: k.unten, links: k.b / 2, rechts: k.b / 2 };
  const rand = { ...huelle };
  for (const r of Object.keys(RICHTUNGEN) as (keyof EinbauRand)[]) {
    const [ex, ey] = RICHTUNGEN[r];
    let x = Math.max(rund, huelle[r]);
    if (n) {
      const w = (n.winkel * Math.PI) / 180;
      const radial = Math.sin(w) * ex - Math.cos(w) * ey; // Richtung zur Nase: winkel 0 = unten, 90 = rechts
      const tangential = Math.cos(w) * ex + Math.sin(w) * ey;
      const s = nasenSpiel(n);
      x = Math.max(x, n.abstand * radial + ((n.dicke + s) / 2) * Math.abs(radial) + ((n.breite + s) / 2) * Math.abs(tangential));
    }
    rand[r] = aufHundertstel(x);
  }
  return rand;
}
export const randMax = (z: Pick<Einbauteil, "rand">): number => Math.max(z.rand.oben, z.rand.unten, z.rand.links, z.rand.rechts);

// Randabstand bei freier Drehung (Kante unter beliebigem Winkel): größter Abstand von der Achse über die Ecken
// der Hülle, die Ecken eines quadratischen Lochs (halbe Diagonale), Mutter-/Scheibenkreis und die äußeren Ecken
// der Tasche bzw. den Rand des Zusatzlochs. Das ist das Maximum der Randabstände über alle Winkel; bei runden
// Teilen (LED-Kragen, Ø17 des Poti16) zählt die Rechteck-Hülle und überschätzt etwas – sicher, nie zu klein.
export function randFrei(z: Pick<Einbauteil, "loch" | "mutter" | "scheibe" | "koerper" | "nase">): number {
  const { nase: n, koerper: k } = z;
  let x = Math.max(rundRadius(z), Math.hypot(k.b / 2, Math.max(k.oben, k.unten)));
  if (z.loch.form === "quadrat") x = Math.max(x, z.loch.d / Math.SQRT2);
  if (n) {
    const s = nasenSpiel(n);
    x = Math.max(x, n.art === "loch" ? n.abstand + (n.dicke + s) / 2 : Math.hypot(n.abstand + (n.dicke + s) / 2, (n.breite + s) / 2));
  }
  return aufHundertstel(x);
}

type Zeile = Omit<Einbauteil, "id" | "rand">;
const ZEILEN: Readonly<Record<EinbauteilId, Zeile>> = {
  // Thonk zeichnet die Buchse als PJ301M-12 (= PJ398SM). Buchse Ø6 ragt 5,5 vor, Gewinde nur auf den vorderen
  // 4,5; Körper 9 × 10,5 (6 über, 4,5 unter der Achse), 9 tief bis zur Platine, Lötfahne 1 im Platinenbild
  // 6,48 unter der Achse (3,38 + 3,1); Toleranz ±0,15.
  klinke: {
    art: "klinke", name: tr("Klinke 3,5 mm (Thonkiconn)"), modell: tr("Thonkiconn PJ398SM (Zeichnung PJ301M-12)"),
    nenn: 6, nennArt: "gewinde",
    loch: { form: "rund", d: 6 + LOCH_SPIEL, zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: { bez: "M6×0,5", d: 6, steigung: 0.5, buchse: 5.5, laenge: 4.5 },
    mutter: { sw: 8, hoehe: 2, form: "sechskant" },
    scheibe: null,
    tiefe: 9, platine: { ab: "auflage", abstand: 9 }, koerper: { b: 9, oben: 6, unten: 6.48 }, bezugUnten: tr("Lötfahne 1 (Masse)"),
    nase: null,
    quellen: [{ url: QUELLE.thonk, stelle: tr("S. 1, Seiten- und Frontansicht") }],
    unsicher: {
      "gewinde.steigung": tr("Datenblatt nennt nur Ø6; M6×0,5 ist die übliche Händlerangabe"),
      "mutter.sw": tr("nicht im Datenblatt; Thonk liefert Sechskant- oder Rändelmuttern ≈ 8 – Lieferlos messen"),
      "mutter.hoehe": tr("nicht im Datenblatt; ≈ 2 – Lieferlos messen"),
    },
    hinweise: [tr("Gewinde erst 1,0 vor dem Körper: unter 1 mm Plattendicke greift die Mutter nicht"), tr("Keine Nase am Gehäuse")],
  },
  // Alpha RD901F-40 (9 mm, Platine parallel zur Front): Zeichnung SLH-211-414. Buchse M7×0,75 × 5,0, Körper
  // 9,5 × 11,35 (mit Haltebügeln 12,0), Anschlussreihe 7,5 unter der Achse, Auflage → Platine 10 ± 0,5;
  // Mutter SW 10 × 2,0, Scheibe Ø12 × 0,4. Nase 2 × 0,8 auf der Anschlussseite, Mittellinie 6,0 ± 0,2 ab
  // Achse (Detail X/Y), steht 0,8 ± 0,2 vor.
  poti9: {
    art: "poti", name: tr("Poti 9 mm (Alpha)"), modell: tr("Alpha RD901F-40 (M7-Buchse)"),
    nenn: 7, nennArt: "gewinde",
    loch: { form: "rund", d: 7 + LOCH_SPIEL, zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: { bez: "M7×0,75", d: 7, steigung: 0.75, buchse: 5, laenge: 5 },
    mutter: { sw: 10, hoehe: 2, form: "sechskant" },
    scheibe: { d: 12, dicke: 0.4 },
    tiefe: 10, platine: { ab: "auflage", abstand: 10 }, koerper: { b: 12, oben: 4.85, unten: 7.5 }, bezugUnten: tr("Anschlüsse 1-2-3"),
    nase: { art: "nase", abstand: 6, winkel: 0, breite: 2, dicke: 0.8, hoehe: 0.8, zugabe: "loch", bezug: "kante", herkunft: "startwert" },
    quellen: [{ url: QUELLE.rd901f, stelle: tr("S. 2, Zeichnung SLH-211-414 (Maße, Nase, Mutter, Scheibe)") }],
    unsicher: {},
    hinweise: [
      tr("Nase steht 0,8 vor: Tasche in der Platte vorsehen oder Nase abbrechen"),
      tr("Ohne Scheibe 0,4 mm mehr Gewinde-Reserve"),
      tr("Breite 12,0 mit Haltebügeln (Gehäuse 9,5); Tiefe ± 0,5"),
    ],
  },
  // Alpha RV16AF-41 (16 mm): Katalog „16mm Metal Shaft Series“. Buchse RV16A M7×0,75 × 6,5 (S. 6 „Bushing“),
  // Mutter SW 10 × 2,0 und Scheibe Ø12 × 0,4 (S. 6 „Nut, Washer“), Körper Ø16,5 (Front Ø17), 9,1 tief (S. 2);
  // Anschlüsse Typ 41: Reihe H = 16 unter der Achse, Platine D = 10,7 hinter der Auflage (S. 4 „40 Type“).
  // Die Nase ist in der Frontansicht nur grob lesbar (7,8 / 1,2 / 2,8, Seite links) – Lage und Überstand ≈.
  poti16: {
    art: "poti", name: tr("Poti 16 mm (Alpha)"), modell: tr("Alpha RV16AF-41 (M7-Buchse)"),
    nenn: 7, nennArt: "gewinde",
    loch: { form: "rund", d: 7 + LOCH_SPIEL, zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: { bez: "M7×0,75", d: 7, steigung: 0.75, buchse: 6.5, laenge: 6.5 },
    mutter: { sw: 10, hoehe: 2, form: "sechskant" },
    scheibe: { d: 12, dicke: 0.4 },
    tiefe: 10.7, platine: { ab: "auflage", abstand: 10.7 }, koerper: { b: 17, oben: 8.5, unten: 16 }, bezugUnten: tr("Anschlüsse 1-2-3"),
    nase: { art: "nase", abstand: 7.2, winkel: 270, breite: 2.8, dicke: 1.2, hoehe: 2, zugabe: "loch", bezug: "kante", herkunft: "startwert" },
    quellen: [{ url: QUELLE.rv16, stelle: tr("S. 2 Zeichnung RV16AF-41, S. 4 Terminal-Typ 40/41, S. 6 Bushing / Nut, Washer") }],
    unsicher: {
      "nase.abstand": tr("Frontansicht nur als Rasterbild: 7,8 bis Außenkante gelesen, Mitte ≈ 7,2"),
      "nase.winkel": tr("Nase links (9 Uhr) bei Anschlüssen unten – aus der Rasterzeichnung gelesen"),
      "nase.hoehe": tr("Überstand nicht eindeutig bemaßt (Seitenansicht „2“)"),
    },
    hinweise: [
      tr("Andere Anschlussformen (-20/-30/-40/-42) haben andere Reihen- und Platinenmaße"),
      tr("Gehäuse endet 9,1 hinter der Auflage, die Platine liegt bei 10,7"),
      tr("Nase: Tasche vorsehen oder abbrechen"),
    ],
  },
  // Bourns PEC11R-4xxxF (Anschlüsse nach hinten, Platine parallel zur Front): M7×0,75, Buchse LB 5 bei Welle 15,
  // LB 7 bei 20/25/30 (S. 3). Körper 12,5 × 13,4, mit Laschen 14,0, Laschen-Beine 7,5 unter der Achse;
  // Front → Rückseite (Platine) 6,5 (S. 2).
  // Mutter SW 10,0 ± 0,5 × 2,0 ± 0,2, Scheibe Ø12,0 × 0,5 (S. 3 „Hardware“). Keine Nase.
  drehgeber: {
    art: "drehgeber", name: tr("Drehgeber (Bourns PEC11R)"), modell: tr("Bourns PEC11R-4xxxF, Welle 15 (Buchse 5)"),
    nenn: 7, nennArt: "gewinde",
    loch: { form: "rund", d: 7 + LOCH_SPIEL, zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: { bez: "M7×0,75", d: 7, steigung: 0.75, buchse: 5, laenge: 5 },
    mutter: { sw: 10, hoehe: 2, form: "sechskant" },
    scheibe: { d: 12, dicke: 0.5 },
    tiefe: 6.5, platine: { ab: "auflage", abstand: 6.5 }, koerper: { b: 14, oben: 6.7, unten: 7.5 }, bezugUnten: tr("Anschlüsse A-C-B"),
    nase: null,
    quellen: [{ url: QUELLE.pec11r, stelle: tr("S. 2 PEC11R-4xxxF-N/S, S. 3 Shaft Dimensions und Hardware") }],
    unsicher: {},
    hinweise: [tr("Welle 20/25/30: Buchse 7 → 2 mm mehr Gewinde-Reserve"), tr("Breite 14,0 mit Haltelaschen (Gehäuse 12,5)")],
  },
  // Kingbright WP710A10ID (T-1, 3 mm): Linse Ø2,9, Kragen Ø3,2 und 1,0 stark, Toleranz ±0,25 (S. 1).
  // Das Loch soll den Körper durchlassen und den Kragen halten – bei nur 0,3 Unterschied knapp (≈).
  led3: {
    art: "led", name: tr("LED 3 mm"), modell: tr("Kingbright WP710A10ID (T-1)"),
    nenn: 2.9, nennArt: "koerper",
    loch: { form: "rund", d: r6(2.9 + LOCH_SPIEL), zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: null, mutter: null, scheibe: null,
    tiefe: 1, platine: null, koerper: { b: 3.2, oben: 1.6, unten: 1.6 }, bezugUnten: tr("Kathode (Abflachung)"),
    nase: null,
    quellen: [{ url: QUELLE.led3, stelle: tr("S. 1, Package Dimensions") }],
    unsicher: { "loch.d": tr("Kragen Ø3,2 ± 0,25 hält nur knapp – Presssitz an einem Ausschnitt prüfen") },
    hinweise: [tr("Andere Hersteller: Körper Ø3,0, Kragen bis Ø3,8"), tr("Tiefe = Kragen; Anschlussbeine ≥ 27 dahinter")],
  },
  // Kingbright WP7113ID (T-1¾, 5 mm): Linse Ø5, Kragen Ø5,9 und 1,0 stark, Höhe 8,6, Toleranz ±0,25 (S. 1)
  led5: {
    art: "led", name: tr("LED 5 mm"), modell: tr("Kingbright WP7113ID (T-1¾)"),
    nenn: 5, nennArt: "koerper",
    loch: { form: "rund", d: 5 + LOCH_SPIEL, zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: null, mutter: null, scheibe: null,
    tiefe: 1, platine: null, koerper: { b: 5.9, oben: 2.95, unten: 2.95 }, bezugUnten: tr("Kathode (Abflachung)"),
    nase: null,
    quellen: [{ url: QUELLE.led5, stelle: tr("S. 1, Package Dimensions") }],
    unsicher: {},
    hinweise: [tr("Tiefe = Kragen; Anschlussbeine ≥ 27 dahinter")],
  },
  // Miniatur-Kippschalter ¼″: E-Switch 100-Serie, Buchse B1 ¼″-40 UNS × 8,89 mit Nut (S. 6), SPDT-Gehäuse
  // 12,70 × 6,86 × 8,89 (S. 2), Panel: Ø6,35 + Sicherungsring-Loch Ø2,38 auf 6,10 ab Mitte (S. 7, „1/4 in.
  // Bushing“), Nut auf der Seite von Stellung 3. Muttern/Ringe nennt E-Switch nicht – Werte aus dem
  // Dailywell-2M-Katalog (gleiches Panelbild), dort nicht selbst eingesehen → ≈.
  kipp: {
    art: "kipp", name: tr("Kippschalter Mini ¼″"), modell: tr("E-Switch 100SP1T1B1 (¼″-40, Buchse B1)"),
    nenn: 6.35, nennArt: "gewinde",
    loch: { form: "rund", d: r6(6.35 + LOCH_SPIEL), zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    gewinde: { bez: "¼″-40 UNS", d: 6.35, steigung: 0.635, buchse: 8.89, laenge: 8.89 },
    mutter: { sw: 7.92, hoehe: 1.57, form: "sechskant" },
    scheibe: { d: 11.89, dicke: 0.74 },
    tiefe: 8.89, platine: null, koerper: { b: 6.86, oben: 6.35, unten: 6.35 }, bezugUnten: tr("Anschluss 1 (Stellung 1)"),
    nase: { art: "loch", abstand: 6.1, winkel: 180, breite: 2.38, dicke: 2.38, hoehe: 0.74, zugabe: "loch", bezug: "durchmesser", herkunft: "startwert" },
    quellen: [
      { url: QUELLE.eswitch, stelle: tr("S. 2 Gehäuse SPDT, S. 6 Bushing B1, S. 7 Panel Mounting ¼″") },
      { url: QUELLE.dailywell, stelle: tr("S. 6 Hardware: Mutter, Sicherungsring (Datenblatt nicht selbst eingesehen)") },
    ],
    unsicher: {
      "mutter.sw": tr("E-Switch nennt keine Hardware; Dailywell-2M-Mutter 5/16″"),
      "mutter.hoehe": tr("wie mutter.sw"),
      "scheibe.d": tr("Sicherungsring aus dem Dailywell-Katalog"),
      "scheibe.dicke": tr("wie scheibe.d"),
      "nase.hoehe": tr("Ringdicke aus dem Dailywell-Katalog"),
      "nase.winkel": tr("Nut-Seite aus der Zeichnung (S. 2, „Keyway side“ bei Stellung 3) – am Teil prüfen"),
    },
    hinweise: [
      tr("Datenblatt-Löcher Ø6,35 und Ø2,38 sind Stanzmaße für Blech; gedruckt mit +0,2 Spiel"),
      tr("Ohne Sicherungsring: Nut-Kerbe 0,85 × 0,55 am Lochrand (S. 7) oder Gegenmutter"),
      tr("Anschlüsse (Lötösen/Platine) kommen zur Tiefe dazu"),
    ],
  },
  // Omron B3F-1050 (6 × 6, vorstehender Stößel 7,3 – B32-Kappen passen laut Omron nur auf diesen „Projected
  // Plunger“, B3F S. 1/8; der B3F-1000 hat den flachen 4,3er) mit Kappe B32-2010 (rund Ø6 ± 0,1, Höhe 5,5, Bohrung
  // 2,8 tief): Ausschnitt Ø6,5 +0,05, Platte 1,0–2,0, Kappe oben 10,0 ± 0,4 über der Platine (B32 S. 2; nachgerechnet
  // 7,3 − 2,8 + 5,5 = 10,0); Schalter 6 × 6 ± 0,2, über die Beine 7,7 ± 0,5 (B3F S. 5)
  taster6: {
    art: "taster", name: tr("Taster 6 × 6 mit Kappe Ø6"), modell: tr("Omron B3F-1050 + Kappe B32-2010"),
    nenn: 6, nennArt: "kappe",
    loch: { form: "rund", d: 6.5, zugabe: "loch", bezug: "durchmesser", herkunft: "datenblatt" },
    gewinde: null, mutter: null, scheibe: null,
    tiefe: 8, platine: { ab: "kappe", abstand: 10 }, koerper: { b: 7.7, oben: 3, unten: 3 }, bezugUnten: tr("Seite ohne Beine (Beine links/rechts)"),
    nase: null,
    quellen: [
      { url: QUELLE.b32, stelle: tr("S. 2, B32-2000/2010: Panel Cutout, Reference Dimensions") },
      { url: QUELLE.b3f, stelle: tr("S. 5, B3F-1050 (Projected Plunger)") },
    ],
    unsicher: { tiefe: tr("Platzbedarf bei 2-mm-Platte und bündiger Kappe; genau: platinenAbstand(z, t) = 10 − t − Überstand") },
    hinweise: [tr("Platte laut Omron 1,0–2,0 dick"), tr("Gewindelos: die Platine hält den Taster")],
  },
  // Omron B3F-4055 (12 × 12, vorstehender Stößel 7,3) mit Kappe B32-1310 (12 × 12 ± 0,15, Höhe 5,5, Bohrung 2,8):
  // Ausschnitt 12,2 × 12,2 +0,05, Platte 1,0–2,0, Kappe oben 10,0 ± 0,4 über der Platine (B32 S. 3); Schalter 12 × 12,
  // über die Beine 13,8 ± 0,5 (B3F S. 6)
  taster12: {
    art: "taster", name: tr("Taster 12 × 12 mit Kappe"), modell: tr("Omron B3F-4055 + Kappe B32-1310"),
    nenn: 12, nennArt: "kappe",
    loch: { form: "quadrat", d: 12.2, zugabe: "loch", bezug: "kante", herkunft: "datenblatt" },
    gewinde: null, mutter: null, scheibe: null,
    tiefe: 8, platine: { ab: "kappe", abstand: 10 }, koerper: { b: 13.8, oben: 6, unten: 6 }, bezugUnten: tr("Seite ohne Beine (Beine links/rechts)"),
    nase: null,
    quellen: [
      { url: QUELLE.b32, stelle: tr("S. 3, B32-13□0: Panel Cutout, Reference Dimensions") },
      { url: QUELLE.b3f, stelle: "S. 6, B3F-4050/-4055" },
    ],
    unsicher: { tiefe: tr("Platzbedarf bei 2-mm-Platte und bündiger Kappe; genau: platinenAbstand(z, t) = 10 − t − Überstand") },
    hinweise: [
      tr("Platte laut Omron 1,0–2,0 dick"),
      tr("Quadratischer Ausschnitt: Kanten parallel zu den Schalterkanten"),
      tr("Gewindelos: die Platine hält den Taster"),
    ],
  },
};

const tiefFrieren = <T>(o: T): T => {
  if (o && typeof o === "object") for (const w of Object.values(o)) tiefFrieren(w);
  return Object.freeze(o);
};

export const EINBAUTEILE: Readonly<Record<EinbauteilId, Readonly<Einbauteil>>> = tiefFrieren(
  Object.fromEntries(
    EINBAUTEIL_IDS.map((id) => {
      const z = { id, ...ZEILEN[id] };
      return [id, { ...z, rand: randAus(z) }];
    }),
  ) as Record<EinbauteilId, Einbauteil>,
);

export const istEinbauteilId = (x: unknown): x is EinbauteilId => (EINBAUTEIL_IDS as readonly unknown[]).includes(x);

// Zeile nach Id; wirft NormFehler (Code ungueltige_eingabe), z. B. für Fern/MCP
export function einbauteil(id: EinbauteilId | string): Readonly<Einbauteil> {
  if (!istEinbauteilId(id)) throw new NormFehler(tr`Unbekanntes Einbauteil „${String(id)}“ – erlaubt: ${EINBAUTEIL_IDS.join(", ")}`);
  return EINBAUTEILE[id];
}

// Gewinde-Reserve (Eurorack-Panel und Gehäuse gleich). Die Mutter muss ganz auf dem Gewinde sitzen und oben einen Gang
// überstehen lassen: tMax = Buchse − Mutter − Scheibe/Ring − Steigung. Unten beginnt das Gewinde erst bei
// Buchse − Gewindelänge (Thonkiconn: 1,0 glatter Hals): tMin = Buchse − Gewindelänge − Scheibe/Ring.
// sicher = false, wenn eins der Eingangsmaße „≈“ ist. null bei gewindelosen Teilen.
export interface GewindeBereich {
  tMin: number;
  tMax: number;
  sicher: boolean;
}
const GEWINDE_PFADE = ["gewinde.buchse", "gewinde.laenge", "gewinde.steigung", "mutter.hoehe", "scheibe.dicke"];
export function gewindeBereich(z: Pick<Einbauteil, "gewinde" | "mutter" | "scheibe" | "unsicher">): GewindeBereich | null {
  const { gewinde: g, mutter: m } = z;
  if (!g || !m) return null;
  const s = z.scheibe?.dicke ?? 0;
  return {
    tMin: r6(Math.max(0, g.buchse - g.laenge - s)),
    tMax: r6(g.buchse - m.hoehe - s - g.steigung),
    sicher: !GEWINDE_PFADE.some((p) => Object.hasOwn(z.unsicher, p)),
  };
}
export const tMax = (z: Pick<Einbauteil, "gewinde" | "mutter" | "scheibe" | "unsicher">): number | null => gewindeBereich(z)?.tMax ?? null;
// Greift die Mutter bei Plattendicke t? null bei gewindelosen Teilen (die hält die Platine)
export function gewindeReicht(z: Pick<Einbauteil, "gewinde" | "mutter" | "scheibe" | "unsicher">, t: number): boolean | null {
  const b = gewindeBereich(z);
  return b ? t >= b.tMin - 1e-9 && t <= b.tMax + 1e-9 : null;
}

// Loch, wie es ins Modell kommt: fertiges Maß + Zugabe (Feld laut loch.zugabe, auf Ø bzw. Kante). Ohne `liegend`
// für stehend gedruckte Löcher (Achse senkrecht zum Boden: Panel, Deckel). Liegend gedruckt (Öffnung in einer
// Gehäusewand) kommt fest STARTWERTE.spiel.bohrungLiegend (0,1) auf den Ø dazu – zusätzlich, nicht statt der
// Lochzugabe: liegende Löcher hängen oben durch und fallen eher kleiner aus als stehende. Mit „Zugaben aus“
// (ohneZugaben) fällt nur die Lochzugabe weg; der Aufschlag für liegende Löcher bleibt.
const liegendPlus = (liegend: boolean) => (liegend ? STARTWERTE.spiel.bohrungLiegend : 0);
export const lochImModell = (z: Pick<Einbauteil, "loch">, zugabe: Pick<Zugabe, "loch">, liegend = false): number =>
  r6(z.loch.d + zugabe[z.loch.zugabe] + liegendPlus(liegend));

// Tasche bzw. Zusatzloch der Verdrehsicherung, wie es ins Modell kommt: Maß + Spiel (herkunft) + Zugabe
// (nase.zugabe), beim Loch auf den Ø (breite = dicke), bei der Tasche auf Breite und Dicke; liegend wie
// lochImModell. Lage: Mitte bei nase.abstand unter nase.winkel. null = keine Verdrehsicherung.
export function nasenMassImModell(z: Pick<Einbauteil, "nase">, zugabe: Pick<Zugabe, "loch">, liegend = false): { breite: number; dicke: number } | null {
  const n = z.nase;
  if (!n) return null;
  const plus = nasenSpiel(n) + zugabe[n.zugabe] + liegendPlus(liegend);
  return { breite: r6(n.breite + plus), dicke: r6(n.dicke + plus) };
}

// Plattenrückseite → Platine bei Plattendicke t (Platinen-Säulen im Gehäuse, Tiefe am Panel). Gewindeteile: fest (Auflage an
// der Rückseite). Taster: Kappe oben → Platine minus t minus Überstand der Kappe über die Front (0 = bündig).
// null = Platine frei. Wirft NormFehler bei t ≤ 0, Überstand < 0 oder wenn kein Platz mehr bleibt.
export function platinenAbstand(z: Pick<Einbauteil, "platine">, t: number, ueberstand = 0): number | null {
  if (!(Number.isFinite(t) && t > 0)) throw new NormFehler(tr`Plattendicke ${t} ungültig`);
  if (!(Number.isFinite(ueberstand) && ueberstand >= 0)) throw new NormFehler(tr`Überstand ${ueberstand} ungültig`);
  const p = z.platine;
  if (!p) return null;
  if (p.ab === "auflage") return p.abstand;
  const a = r6(p.abstand - t - ueberstand);
  if (a <= 0) throw new NormFehler(tr`Kappe ${p.abstand} über der Platine reicht nicht für Platte ${t} + Überstand ${ueberstand}`);
  return a;
}

// Wert eines Pfads ("mutter.sw") als Text, unsichere mit „≈“ – für Info-Zeilen und Hilfe
export function wertText(z: Readonly<Einbauteil>, pfad: string): string {
  let w: unknown = z;
  for (const teil of pfad.split(".")) w = w && typeof w === "object" ? (w as Record<string, unknown>)[teil] : undefined;
  if (typeof w !== "number") throw new NormFehler(tr`${z.id}: „${pfad}“ ist kein Maß`);
  const text = komma(String(Math.round(w * 1000) / 1000)); // 0,635 bleibt sichtbar
  return Object.hasOwn(z.unsicher, pfad) ? `≈${text}` : text;
}
