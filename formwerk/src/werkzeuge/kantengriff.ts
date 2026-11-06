// Kantengriff (F13 A6), rein: wo die Raute sitzt und welchen Wert ein Zug ergibt. Die Raute steht an der Mitte der
// ersten gewählten Kante, gezogen wird entlang der Winkelhalbierenden der beiden Nachbarflächen nach innen; der
// Zugweg ist der Radius (Rundung) bzw. die Breite (Fase, Taste C). Raster 0,5, Umschalt fein 0,1 (= Raster/5 – die
// Spezifikation nennt 0,1), Strg frei. Ausgeführt wird über bearbeiten.rundung/fase (grundwerkzeuge.ts kantenBefehl).
//
// Nachbarflächen aus der Kern-Info (ohne Topologie): Flächen, auf denen Anfang, Mitte und Ende der Kante liegen –
// ebene über ihre Ebene, Zylinder über Achse und Radius. Normale am Kantenmittelpunkt: Ebene = Außennormale,
// Zylinder = radial von der Achse weg (bei einer Bohrung zeigt das ins Loch – die Halbierende der Außennormalen
// stimmt dann nur ungefähr; sie bestimmt nur die Zugrichtung, nicht die Geometrie).

import type { Info, KantenInfo, Tag, Vec3 } from "../kern2/protokoll.ts";
import { anwenden, einheit, laenge, mal, minus, plus, punkt, richtungAnwenden } from "./mathe.ts";
import { griffWert } from "./pushpull.ts";

export const KANTEN_RASTER = 0.5;
const LAGE = 1e-6;

// Zugweg (mm) → Radius bzw. Breite: Raster 0,5; fein 0,1; frei ungerundet
export const kantenWert = (roh: number, o: { fein?: boolean; frei?: boolean } = {}) =>
  o.frei ? roh + 0 : o.fein ? griffWert(roh, { raster: 1, fein: true }) : griffWert(roh, { raster: KANTEN_RASTER });

// Winkelhalbierende zweier Außennormalen, nach innen (ins Material): −(n₁ + n₂)/|n₁ + n₂|
export function halbierendeInnen(n1: Vec3, n2: Vec3): Vec3 | null {
  const s = plus(einheit(n1), einheit(n2));
  return laenge(s) < 1e-9 ? null : mal(einheit(s), -1);
}

// Außennormale einer Fläche der Info am Punkt p (lokal), wenn p auf ihr liegt (Ebene bzw. Zylindermantel)
function normaleAm(f: Info["flaechen"][number], p: Vec3): Vec3 | null {
  if (f.typ === "eben" && f.ebene) return Math.abs(punkt(minus(p, f.ebene.ursprung), f.ebene.normale)) <= LAGE ? einheit(f.ebene.normale) : null;
  if (f.typ === "zylinder" && f.achse) {
    const a = einheit(f.achse.richtung);
    const d = minus(p, f.achse.punkt);
    const radial = minus(d, mal(a, punkt(d, a)));
    return Math.abs(laenge(radial) - f.achse.radius) <= 1e-5 ? einheit(radial) : null;
  }
  return null;
}

// Normalen der Nachbarflächen einer Kante (lokal): Flächen, auf denen Anfang, Mitte und Ende liegen – je Richtung einmal
export function nachbarNormalen(info: Info, k: KantenInfo): Vec3[] {
  const aus: Vec3[] = [];
  for (const f of info.flaechen) {
    const n = normaleAm(f, k.mitte);
    if (!n || !normaleAm(f, k.a) || !normaleAm(f, k.b)) continue;
    if (!aus.some((x) => punkt(x, n) > 1 - 1e-9)) aus.push(n);
  }
  return aus;
}

// Raute einer Kante (Welt): Kantenmitte, Halbierende nach innen; null bei weniger als zwei Nachbarn
export function kantenZiel(info: Info, tag: Tag, platzierung: readonly number[]): { punkt: Vec3; richtung: Vec3 } | null {
  const k = info.kanten.find((x) => x.tag === tag);
  if (!k) return null;
  const ns = nachbarNormalen(info, k);
  if (ns.length < 2) return null;
  const h = halbierendeInnen(ns[0], ns[1]);
  if (!h) return null;
  const m = platzierung as Parameters<typeof anwenden>[0];
  return { punkt: anwenden(m, k.mitte), richtung: einheit(richtungAnwenden(m, h)) };
}
