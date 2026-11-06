// Muster (Plan „Ideen 1–10“ §2.1 G5, F03 „G10 Muster-Helfer“; Paket W1-6): linear, Raster, Kreis und Liste als
// Platzierungen (rein), dann je Platzierung eine einbacken-Kopie des Werkzeugs – und alle zusammen in EINEN Boolean
// (Rippen, Lüftungsgitter, Gridfinity-Füße, Kabelkamm, Bajonett-Nasen). Ein Kern-Muster gibt es bewusst nicht (§2.3).
// Mit Teil-Cache (G5) ist jede Kopie ein Eintrag (Schlüssel: Handle + Matrix): eine Vorschau, die nur die Anzahl ändert,
// baut nur die neuen Kopien. Die Einheitsmatrix braucht keine Kopie – dann steht das Werkzeug selbst in der Liste.
// Kopien beginnen im Kern neue Tag-Linien (einbacken), sie tragen also nie die Tags des Originals.

import type { Handle, KernV2, KoerperErgebnis, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { drehung, EINS, istEins, istStarrOderGleichmaessig, laenge, mal, matMal, plus, verschiebung } from "./mathe.ts";
import type { TeilCache } from "./werkzeugbau.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const ganzzahl = (n: number, was: string) => {
  if (!Number.isInteger(n) || n < 1 || n > 10000) throw fehler(`${was}: ganze Zahl von 1 bis 10000 erwartet, nicht ${n}`);
};

// n Kopien im Abstand `schritt`, die erste bei `start` (Standard: an Ort und Stelle)
export function linearMuster(n: number, schritt: Vec3, start: Vec3 = [0, 0, 0]): Matrix4[] {
  ganzzahl(n, "Linearmuster");
  return Array.from({ length: n }, (_, i) => verschiebung(plus(start, mal(schritt, i))));
}

// nx × ny Kopien, Zeile für Zeile (erst längs sx)
export function rasterMuster(nx: number, ny: number, sx: Vec3, sy: Vec3, start: Vec3 = [0, 0, 0]): Matrix4[] {
  ganzzahl(nx, "Rastermuster (x)");
  ganzzahl(ny, "Rastermuster (y)");
  const aus: Matrix4[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) aus.push(verschiebung(plus(start, plus(mal(sx, i), mal(sy, j)))));
  return aus;
}

// n Kopien um die Achse (rechte Hand), die erste um `phase` Grad gedreht. Voller Kreis (winkel 360): gleichmäßig,
// Schritt 360/n; Teilbogen (winkel < 360): erste und letzte Kopie an den Enden, Schritt winkel/(n − 1).
export function kreisMuster(n: number, achse: { punkt: Vec3; richtung: Vec3 }, o: { phase?: number; winkel?: number } = {}): Matrix4[] {
  ganzzahl(n, "Kreismuster");
  if (!(laenge(achse.richtung) > 1e-12)) throw fehler("Kreismuster: die Achse hat keine Richtung");
  const winkel = o.winkel ?? 360, phase = o.phase ?? 0;
  if (!(winkel > 0 && winkel <= 360) || !Number.isFinite(phase)) throw fehler("Kreismuster: Winkel aus (0, 360], Phase endlich");
  const schritt = winkel >= 360 ? 360 / n : n > 1 ? winkel / (n - 1) : 0;
  return Array.from({ length: n }, (_, i) => drehung(achse.richtung, phase + i * schritt, achse.punkt));
}

// Beliebige Platzierungen (starr oder gleichmäßig skaliert – was einbacken annimmt); mit `grundlage` erst diese, dann m
export function listenMuster(matrizen: readonly Matrix4[], grundlage: Matrix4 = EINS): Matrix4[] {
  return matrizen.map((m, i) => {
    if (m.length !== 16 || !istStarrOderGleichmaessig(m)) throw fehler(`Muster: Platzierung ${i + 1} ist nicht starr bzw. gleichmäßig skaliert`);
    return istEins(grundlage) ? [...m] : matMal(m, grundlage);
  });
}

export interface MusterBau {
  cache?: TeilCache; // Kopien als Cache-Einträge (Schlüssel: Handle + Matrix)
  signal?: AbortSignal;
  belegen?: (h: Handle) => void; // ohne Cache: jede neue Kopie
}

// Je Platzierung eine Kopie des Werkzeugs (Einheitsmatrix: das Werkzeug selbst). Reihenfolge wie `matrizen`.
export async function musterBauen(kern: KernV2, werkzeug: Handle, matrizen: readonly Matrix4[], o: MusterBau = {}): Promise<Handle[]> {
  const kopie = async (matrix: Matrix4, belegen?: (h: Handle) => void) => {
    const h = (await kern.anfrage("einbacken", { handle: werkzeug, matrix }, { signal: o.signal })).handle;
    belegen?.(h);
    return h;
  };
  return Promise.all(
    matrizen.map((m) => {
      if (istEins(m)) return werkzeug;
      if (o.cache) return o.cache.teil(`muster|${werkzeug}|${m.join(",")}`, (h) => kopie(m, h.belegen));
      return kopie(m, o.belegen);
    }),
  );
}

// Muster vom Ziel abziehen bzw. anfügen – EIN Boolean mit allen Kopien (doppelte Kopien zählen einmal)
export async function musterAnwenden(kern: KernV2, ziel: Handle, werkzeug: Handle, matrizen: readonly Matrix4[], o: MusterBau & { art?: "abziehen" | "vereinen" } = {}): Promise<KoerperErgebnis> {
  const kopien = [...new Set(await musterBauen(kern, werkzeug, matrizen, o))];
  const r = await kern.anfrage("boolean", { art: o.art ?? "abziehen", ziel, werkzeuge: kopien }, { signal: o.signal });
  o.belegen?.(r.koerper);
  return r;
}
