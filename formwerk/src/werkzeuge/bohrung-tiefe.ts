// Wanddicke über einem vorhandenen Loch („Senkung nachträglich“, Fang Zentrum auf dessen Mitte) – rein.
// Die Lochachse beginnt dann über Leerraum: Der Achsstrahl trifft in der angeklickten Wand nichts mehr, sein
// erster Austritt liegt in der NÄCHSTEN Wand (Gehäuseboden), und „durch Wand“ bohrte dort still ein Zusatzloch.
// Gemessen wird deshalb neben dem Loch: n Strahlen parallel zur Achse knapp außerhalb seiner Öffnung (Kreiskanten
// um die Lochmitte in der Fläche, der kleinste zuerst; mindestens im Werkzeugradius am Austritt). Es zählen nur
// Strahlen, die im Material starten (erster Treffer ein Austritt) – über der Tropfenspitze oder neben dem Körper
// nicht. Zur angeklickten Wand gehören davon die, deren Austritt höchstens so weit hinter dem flachsten liegt, wie
// eine stetige Austrittsfläche mit ihrer Neigung über den Ringdurchmesser erlaubt; eine Rippe oder ein Zapfen
// unter dem Ring ist fremd (wie strahl.ts durchgangsTiefeRing). Die Tiefe ist der Wert einer Ebene durch diese
// Austritte an der Achse – bei ebener, auch schräger Gegenfläche genau der Achswert, den strahl.ts ohne Loch nähme.
// Der Überstand reicht bis hinter den tiefsten von ihnen, höchstens bis zur halben Lücke vor dem nächsten Eintritt
// (auch auf der Achse selbst: der Boden der Kiste bleibt heil).
// Alles in Netz-Einheiten (Körper-lokal) wie strahl.ts; sys.massstab rechnet mm um.

import type { KantenInfo, Vec3 } from "../kern2/protokoll.ts";
import type { LochSystem } from "./bohrgeometrie.ts";
import { laenge, minus, punkt } from "./mathe.ts";
import { type StrahlNetz, strahlTreffer, type Treffer } from "./strahl.ts";
import { tr } from "../sprache/sprache.ts";

// null: Die Achse beginnt im Material (der Normalfall – strahl.ts rechnet) oder trifft gar nichts (offenes Netz).
// fehler: Sie beginnt über einem Loch, die Wand daneben ließ sich aber nicht messen – lieber „Tiefe tippen“ als
// durch den ganzen Körper.
export type UeberLoch = { tiefe: number; ueberstand: number } | { fehler: string } | null;

const MITTE_MM = 0.05; // so nah muss eine Kreismitte an der Lochmitte liegen (wie AUF_EBENE_MIT_TAG)
const RAND_MM = 0.25; // Abstand der Messstrahlen vom Lochrand: Netz-Sehnen liegen innerhalb des Kreises, also sicher im Material
const STEIGUNG_MAX = 4; // wie strahl.ts: steiler gilt als streifend

const NICHT_MESSBAR = tr("Die Lochmitte liegt über einem vorhandenen Loch, die Wand daneben ließ sich nicht messen – Tiefe tippen");

export function wandUeberLoch(netz: StrahlNetz, kanten: readonly KantenInfo[], sys: LochSystem, radius: number, n = 12): UeberLoch {
  const achse = strahlTreffer(netz, sys.ursprung, sys.achse);
  if (achse.length === 0 || achse[0].austritt) return null;
  const s = sys.massstab;
  const kreise = [
    ...new Set(
      kanten
        .filter((k) => k.kreis && Math.abs(punkt(k.kreis.normale, sys.achse)) >= 0.999 * laenge(k.kreis.normale) && laenge(minus(k.kreis.mitte, sys.ursprung)) <= MITTE_MM * s)
        .map((k) => k.kreis!.radius),
    ),
  ].sort((a, b) => a - b);
  const basis = Math.min(0.2, Math.max(0.1, 3 * (netz.toleranz ?? 0.03)));
  for (const rk of kreise) {
    const r = messen(netz, sys, Math.max(radius, rk + RAND_MM * s), achse, basis, n);
    if (r) return r;
  }
  return { fehler: NICHT_MESSBAR };
}

// tan des Winkels Flächennormale ↔ Achse, gedeckelt (strahl.ts)
function neigung(h: Treffer, d: Vec3): number {
  const c = Math.abs(punkt(h.normale, d));
  const sn = Math.sqrt(Math.max(0, 1 - c * c));
  return sn >= STEIGUNG_MAX * c ? STEIGUNG_MAX : sn / c;
}

function messen(netz: StrahlNetz, sys: LochSystem, R: number, achse: Treffer[], basis: number, n: number): { tiefe: number; ueberstand: number } | null {
  const strahlen: { w: number; e: number; h: Treffer[] }[] = [];
  for (let i = 0; i < n; i++) {
    const w = (2 * Math.PI * i) / n;
    const o = [0, 1, 2].map((k) => sys.ursprung[k] + R * (Math.cos(w) * sys.u[k] + Math.sin(w) * sys.v[k])) as Vec3;
    const h = strahlTreffer(netz, o, sys.achse);
    if (h[0]?.austritt) strahlen.push({ w, e: h[0].t, h });
  }
  if (!strahlen.length) return null;
  const eMin = Math.min(...strahlen.map((x) => x.e));
  const wand = strahlen.filter((x) => x.e - eMin <= 2 * R * neigung(x.h[0], sys.achse) + basis);
  const eMax = Math.max(...wand.map((x) => x.e));
  const T = Math.min(eMax, Math.max(eMin, ebeneAnAchse(wand) ?? wand.reduce((a, x) => a + x.e, 0) / wand.length));
  let grenze = Infinity;
  for (const x of wand) {
    const weiter = x.h.find((y) => !y.austritt && y.t > x.e);
    if (weiter) grenze = Math.min(grenze, x.e + (weiter.t - x.e) / 2);
  }
  const weiterAchse = achse.find((y) => !y.austritt && y.t > T);
  if (weiterAchse) grenze = Math.min(grenze, T + (weiterAchse.t - T) / 2);
  const ueberstand = Math.min(eMax + basis, grenze) - T;
  return { tiefe: T, ueberstand: ueberstand > 1e-9 ? ueberstand : basis };
}

// Ausgleichsebene e(w) = T + a·cos w + b·sin w durch die Austritte (kleinste Quadrate) → T; null, wenn die Winkel
// sie nicht bestimmen (weniger als drei Strahlen oder alle auf einer Seite)
function ebeneAnAchse(x: { w: number; e: number }[]): number | null {
  if (x.length < 3) return null;
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b = [0, 0, 0];
  for (const { w, e } of x) {
    const z = [1, Math.cos(w), Math.sin(w)];
    for (let i = 0; i < 3; i++) {
      b[i] += z[i] * e;
      for (let j = 0; j < 3; j++) A[i][j] += z[i] * z[j];
    }
  }
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  if (!(Math.abs(D) > 1e-6 * x.length ** 3)) return null;
  return det([[b[0], A[0][1], A[0][2]], [b[1], A[1][1], A[1][2]], [b[2], A[2][1], A[2][2]]]) / D; // Cramer, erste Spalte
}
