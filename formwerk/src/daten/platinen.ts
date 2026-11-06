// Platinen-Lochbilder für Gehäuse-Säulen (F5 Gehäuse §3 „Lochbild Platine“, §4.1, §4.6; Plan „Ideen 1–10“ §2.1 G17:
// der Katalog gehört F5). Rein und ohne Seiteneffekte; jede Zeile mit Quelle, Schnappschuss-Test
// in scripts/gehaeuse-test.ts.
//
// v1: NUR das Lochbild (Rechteck) samt Platinenumriss, Auflage und Bauteilhöhe – Port-Ausschnitte macht die
// Öffnungsliste; Pi- und Uno-Vorlagen mit Ports kommen in v1.1 (F5 §5.3).
//
// Lage auf der Platine (Draufsicht, Bauteilseite oben): x längs der langen Kante, y quer; Ursprung = Mitte des
// Umrisses. `lochMitte` = Mitte des Lochbilds relativ zur Umrissmitte (beim Pi sitzen die Löcher zur GPIO-Seite hin,
// die USB-/LAN-Buchsen ragen über die andere kurze Kante).

import { NormFehler } from "./normteile.ts";

export const PLATINEN_IDS = ["pi45"] as const;
export type PlatinenId = (typeof PLATINEN_IDS)[number];

export interface Platine {
  id: PlatinenId;
  name: string;
  modell: string;
  lochbild: readonly [number, number]; // Lochmitten-Abstand x × y
  umriss: readonly [number, number]; // Platine x × y
  lochMitte: readonly [number, number]; // Mitte des Lochbilds relativ zur Umrissmitte
  lochD: number; // Platinenloch (für die Schraube)
  gewinde: "M2.5" | "M3"; // passende Schraube
  auflage: number; // Ø der Lötfreifläche um die Löcher: dort darf die Säule anliegen
  dicke: number;
  bauteilhoehe: number; // höchstes Bauteil über der Platine (USB/LAN)
  eckRadius: number;
  quellen: readonly { url: string; stelle: string }[];
  unsicher: Readonly<Record<string, string>>;
  hinweise: readonly string[];
}

// Eigenes Rechteck-Lochbild (F5 §3): Umriss = Lochbild + 2 × Rand, keine Auflage-Vorgabe, Bauteilhöhe unbekannt (0)
export const EIGEN_RAND = 3.5;
export const EIGEN_DICKE = 1.6;
// Sperrumriss (F5 §4.6): Platine + 0,5, Ecken R 3,5 – darf Dome, Zwickel und Wände nicht schneiden
export const SPERR_ZUGABE = 0.5;
export const SPERR_ECKE = 3.5;

const ZEILEN: Readonly<Record<PlatinenId, Omit<Platine, "id">>> = {
  // RPi 4 B und 5 haben dasselbe Lochbild: 58 × 49, Löcher Ø 2,7 bei 3,5 von der linken und unteren Kante, Platine
  // 85 × 56, Ecken R 3; Lötfreifläche Ø 6 um die Löcher. Bauteile bis ≈ 16 über der Platine (USB-A/LAN).
  pi45: {
    name: "Raspberry Pi 4/5", modell: "Raspberry Pi 4 Model B / Raspberry Pi 5",
    lochbild: [58, 49], umriss: [85, 56], lochMitte: [-10, 0], lochD: 2.7, gewinde: "M2.5",
    auflage: 6, dicke: 1.6, bauteilhoehe: 16, eckRadius: 3,
    quellen: [
      { url: "https://datasheets.raspberrypi.com/rpi4/raspberry-pi-4-mechanical-drawing.pdf", stelle: "Mechanical drawing, Lochbild 58 × 49, Ø 2,7, Platine 85 × 56" },
      { url: "https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-mechanical-drawing.pdf", stelle: "Mechanical drawing (gleiches Lochbild)" },
    ],
    unsicher: { bauteilhoehe: "USB-A/LAN ≈ 16 über der Platine (Zeichnung, gerundet)", auflage: "Lötfreifläche Ø 6 (Zeichnung)" },
    hinweise: ["nur Lochbild – Ports über die Öffnungsliste", "M2,5-Schrauben"],
  },
};

function frieren<T>(o: T): T {
  if (o && typeof o === "object") {
    for (const w of Object.values(o)) frieren(w);
    Object.freeze(o);
  }
  return o;
}

export const PLATINEN: Readonly<Record<PlatinenId, Readonly<Platine>>> = frieren(
  Object.fromEntries(PLATINEN_IDS.map((id) => [id, { id, ...ZEILEN[id] }])) as Record<PlatinenId, Platine>,
);

export const istPlatinenId = (x: unknown): x is PlatinenId => (PLATINEN_IDS as readonly unknown[]).includes(x);

export function platine(id: string): Readonly<Platine> {
  if (!istPlatinenId(id)) throw new NormFehler(`Unbekannte Platine „${id}“ – erlaubt: ${PLATINEN_IDS.join(", ")}`);
  return PLATINEN[id];
}

// Lochmitten relativ zur Umrissmitte (unten links, unten rechts, oben rechts, oben links), ungedreht
export function lochMitten(lochbild: readonly [number, number], lochMitte: readonly [number, number] = [0, 0]): [number, number][] {
  const [bx, by] = lochbild;
  const [mx, my] = lochMitte;
  return [
    [mx - bx / 2, my - by / 2],
    [mx + bx / 2, my - by / 2],
    [mx + bx / 2, my + by / 2],
    [mx - bx / 2, my + by / 2],
  ];
}
