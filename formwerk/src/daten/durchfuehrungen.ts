// Kabelverschraubungen für Gehäusewände (Katalog des Gehäuse-Erzeugers, mit denselben Regeln wie einbauteile.ts). Rein und ohne Seiteneffekte; im Befehlscode stehen keine Maße.
//
// Regeln: jede Zeile nennt ihr Datenblatt (URL + Stelle), und jede Änderung ist im
// Schnappschuss (scripts/gehaeuse-test.ts) sichtbar. Was das Datenblatt nicht nennt, steht in `unsicher` („≈“).
//
// Vorgabe ist LAPP SKINTOP ST-M (Polyamid): Messing (MS-M) mit Gegenmutter kann PLA zerdrücken – MS-M
// fehlt darum bewusst (Maße nicht belegt). Die Bohrung nennt kein Datenblatt: „Nenn + 0,5“ ist eine gekennzeichnete
// Annahme, dazu kommt die Lochzugabe des Erzeugers. Die PA-Gegenmutter M16 (SW 22 × 5) ist eine Händlerangabe
// (nachmessen); für M12/M20 fehlen die Muttermaße – dann gibt es keinen Ringwulst, nur den Hinweis.
//
// Maße in mm. eckmass = ØA (Eckmaß des Sechskants am Körper), sw = Schlüsselweite des Körpers, gewinde.laenge = Länge
// des Anschlussgewindes (Wand + Gegenmutter müssen darauf passen).

import { NormFehler } from "../api/daten.ts";
import { tr } from "../api/sprache.ts";

export const DURCHFUEHRUNG_IDS = ["M12", "M16", "M20"] as const;
export type DurchfuehrungId = (typeof DURCHFUEHRUNG_IDS)[number];

export interface DurchfuehrungMutter {
  sw: number; // Schlüsselweite der Gegenmutter
  hoehe: number;
  material: "PA";
}
export interface Durchfuehrung {
  id: DurchfuehrungId;
  name: string; // Anzeige, z. B. „ST-M16“
  modell: string;
  nenn: number; // Gewinde-Nenn-Ø
  gewinde: { bez: string; steigung: number; laenge: number };
  sw: number;
  eckmass: number; // ØA
  klemm: readonly [number, number]; // Klemmbereich Kabel-Ø
  mutter: DurchfuehrungMutter | null; // null = Maße nicht belegt
  bohrungZuschlag: number; // auf den Nenn-Ø (Annahme, kein Datenblatt)
  quellen: readonly { url: string; stelle: string }[];
  unsicher: Readonly<Record<string, string>>;
  hinweise: readonly string[];
}

const QUELLE = {
  stm: "https://www.emas.cz/files/1900205/njZcUFN4/elkaos0700546.pdf", // LAPP DB53111000EN, Version 18 (24.01.2025)
  haendler: "https://www.elektromax24.de/100-st.-lapp-kabelverschraubung-skintop-st-m-16x1-5-schwarz",
} as const;

// Bohrung = Nenn + 0,5 (+ Lochzugabe des Erzeugers): Annahme, kein Datenblatt nennt die Bohrung
export const BOHRUNG_ZUSCHLAG = 0.5;
// Ringwulst: Wanddicke an der Verschraubung w_V = Gewindelänge − Mutterhöhe − 0,5 (ein Gang Reserve);
// Ring-Ø = max(ØA; Eckmaß der Mutter) + 4, ohne Mutterdaten ØA + 8 (Sperrzone, eben)
export const GEWINDE_RESERVE = 0.5;
export const RING_ZUSCHLAG = 4;
export const RING_OHNE_MUTTER = 8;

type Zeile = Omit<Durchfuehrung, "id">;
const ZEILEN: Readonly<Record<DurchfuehrungId, Zeile>> = {
  // DB53111000EN, Tabelle ST-M: SW / ØA / Gewindelänge / Klemmbereich je Größe
  M12: {
    name: "ST-M12", modell: tr("LAPP SKINTOP ST-M 12×1,5"), nenn: 12,
    gewinde: { bez: "M12×1,5", steigung: 1.5, laenge: 8 }, sw: 15, eckmass: 16.6, klemm: [3.5, 7],
    mutter: null, bohrungZuschlag: BOHRUNG_ZUSCHLAG,
    quellen: [{ url: QUELLE.stm, stelle: tr("DB53111000EN, Tabelle ST-M (M12×1,5)") }],
    unsicher: { mutter: tr("PA-Gegenmutter M12 nicht belegt – nachmessen"), bohrungZuschlag: tr("Annahme Nenn + 0,5, kein Datenblatt nennt die Bohrung") },
    hinweise: [tr("nur handfest anziehen"), tr("Gegenmutter-Maße fehlen – ohne Ringwulst")],
  },
  M16: {
    name: "ST-M16", modell: tr("LAPP SKINTOP ST-M 16×1,5"), nenn: 16,
    gewinde: { bez: "M16×1,5", steigung: 1.5, laenge: 8 }, sw: 19, eckmass: 21.1, klemm: [4, 10],
    mutter: { sw: 22, hoehe: 5, material: "PA" }, bohrungZuschlag: BOHRUNG_ZUSCHLAG,
    quellen: [
      { url: QUELLE.stm, stelle: tr("DB53111000EN, Tabelle ST-M (M16×1,5)") },
      { url: QUELLE.haendler, stelle: tr("Händlerangabe SW 19, Gewinde 8; PA-Gegenmutter SW 22 × 5") },
    ],
    unsicher: { "mutter.sw": tr("Händlerangabe – nachmessen"), "mutter.hoehe": tr("Händlerangabe – nachmessen"), bohrungZuschlag: tr("Annahme Nenn + 0,5, kein Datenblatt nennt die Bohrung") },
    hinweise: [tr("nur handfest anziehen")],
  },
  M20: {
    name: "ST-M20", modell: tr("LAPP SKINTOP ST-M 20×1,5"), nenn: 20,
    gewinde: { bez: "M20×1,5", steigung: 1.5, laenge: 9 }, sw: 25, eckmass: 27.6, klemm: [6, 13],
    mutter: null, bohrungZuschlag: BOHRUNG_ZUSCHLAG,
    quellen: [{ url: QUELLE.stm, stelle: tr("DB53111000EN, Tabelle ST-M (M20×1,5)") }],
    unsicher: { mutter: tr("PA-Gegenmutter M20 nicht belegt – nachmessen"), bohrungZuschlag: tr("Annahme Nenn + 0,5, kein Datenblatt nennt die Bohrung") },
    hinweise: [tr("nur handfest anziehen"), tr("Gegenmutter-Maße fehlen – ohne Ringwulst")],
  },
};

function frieren<T>(o: T): T {
  if (o && typeof o === "object") {
    for (const w of Object.values(o)) frieren(w);
    Object.freeze(o);
  }
  return o;
}

export const DURCHFUEHRUNGEN: Readonly<Record<DurchfuehrungId, Readonly<Durchfuehrung>>> = frieren(
  Object.fromEntries(DURCHFUEHRUNG_IDS.map((id) => [id, { id, ...ZEILEN[id] }])) as Record<DurchfuehrungId, Durchfuehrung>,
);

export const istDurchfuehrungId = (x: unknown): x is DurchfuehrungId => (DURCHFUEHRUNG_IDS as readonly unknown[]).includes(x);

export function durchfuehrung(id: string): Readonly<Durchfuehrung> {
  if (!istDurchfuehrungId(id)) throw new NormFehler(tr`Unbekannte Kabelverschraubung „${id}“ – erlaubt: ${DURCHFUEHRUNG_IDS.join(", ")}`);
  return DURCHFUEHRUNGEN[id];
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

// Bohrung in der Wand (Ø, wie sie ins Modell kommt): Nenn + Zuschlag + Bohrzugabe des Profils (auf den Ø)
export const verschraubungLoch = (z: Pick<Durchfuehrung, "nenn" | "bohrungZuschlag">, bohrzugabe: number): number => r6(z.nenn + z.bohrungZuschlag + bohrzugabe);

// Ringwulst und Sperrzone: Wanddicke an der Verschraubung und Ring-Ø. Ohne Mutterdaten: kein Wulst
// (wandV = null), Sperrzone ØA + 8.
export function ringwulst(z: Pick<Durchfuehrung, "gewinde" | "eckmass" | "mutter">): { wandV: number | null; ringD: number } {
  const m = z.mutter;
  if (!m) return { wandV: null, ringD: r6(z.eckmass + RING_OHNE_MUTTER) };
  return { wandV: r6(z.gewinde.laenge - m.hoehe - GEWINDE_RESERVE), ringD: r6(Math.max(z.eckmass, (m.sw * 2) / Math.sqrt(3)) + RING_ZUSCHLAG) };
}
