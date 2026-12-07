// Baugruppen-Gelenke & Kinematik-Löser (Etappe 3b Voll-CAD):
// Berechnet die Welt-Platzierung gekoppelter Kind-Objekte entlang von Starr-, Dreh-, Schiebe- und
// Zylindergelenken und propagiert Bewegungen zyklussicher durch die gesamte Baugruppen-Kette.

import type { Gelenk } from "../daten/schema.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type Szene } from "../szene/szene.ts";
import { drehung, EINS, einheit, kreuz, matMal, punkt, verschiebung } from "../werkzeuge/mathe.ts";

/** Klemmt einen Gelenkwert auf eventuelle [min, max]-Grenzen. */
export function gelenkKlemmen(g: Pick<Gelenk, "min" | "max">, wert: number): number {
  let w = wert;
  if (g.min !== undefined && w < g.min) w = g.min;
  if (g.max !== undefined && w > g.max) w = g.max;
  return w;
}

/** Rotationsmatrix, die Einheitsvektor `von` auf Einheitsvektor `nach` dreht (um den Ursprung). */
function achseAusrichten(von: Vec3, nach: Vec3): Matrix4 {
  const a = einheit(von);
  const b = einheit(nach);
  const c = Math.max(-1, Math.min(1, punkt(a, b)));
  if (c > 1 - 1e-9) return [...EINS];
  if (c < -1 + 1e-9) {
    // 180°-Drehung um eine beliebige Achse senkrecht zu a
    const ref: Vec3 = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    return drehung(einheit(kreuz(a, ref)), 180, [0, 0, 0]);
  }
  const k = einheit(kreuz(a, b));
  const grad = (Math.acos(c) * 180) / Math.PI;
  return drehung(k, grad, [0, 0, 0]);
}

/**
 * Berechnet die neue Welt-Platzierung des Kindobjekts `g.b` aus der Welt-Platzierung `mA` von `g.a`.
 * Kette: mB = mA · T(ursprungA) · Beweg(achseA, wert, versatz) · R_align(achseB → achseA) · T(-ursprungB)
 */
export function gelenkMatrix(mA: Matrix4, g: Gelenk): Matrix4 {
  const achseA = einheit(g.achseA);
  const achseB = einheit(g.achseB);
  const tA = verschiebung(g.ursprungA);
  const tBInv = verschiebung([-g.ursprungB[0], -g.ursprungB[1], -g.ursprungB[2]]);
  const align = achseAusrichten(achseB, achseA);

  let beweg: Matrix4 = [...EINS];
  if (g.art === "dreh") {
    beweg = drehung(achseA, g.wert, [0, 0, 0]);
  } else if (g.art === "schiebe") {
    beweg = verschiebung([achseA[0] * g.wert, achseA[1] * g.wert, achseA[2] * g.wert]);
  } else if (g.art === "zylindrisch") {
    const rot = drehung(achseA, g.wert, [0, 0, 0]);
    const schub = verschiebung([achseA[0] * g.versatz, achseA[1] * g.versatz, achseA[2] * g.versatz]);
    beweg = matMal(schub, rot);
  }

  return matMal(matMal(matMal(matMal(mA, tA), beweg), align), tBInv);
}

/** Alle Gelenke, an denen ein Objekt beteiligt ist (als Eltern oder Kind). */
export function objektGelenke(szene: Szene, objektId: string): Gelenk[] {
  return (szene.gelenke ?? []).filter((g) => g.a === objektId || g.b === objektId);
}

/**
 * Aktualisiert ein Gelenk auf `neuerWert` (und optional `neuerVersatz`), richtet `g.b` aus und
 * propagiert die neue Welt-Platzierung zyklussicher auf alle angeschlossenen Kind-Gelenke.
 */
export function gelenkeNachfuehren(
  szene: Szene,
  startGelenkId: string,
  neuerWert?: number,
  neuerVersatz?: number,
): { szene: Szene; bewegt: string[]; gelenk: Gelenk } | null {
  const liste = szene.gelenke ?? [];
  const idx = liste.findIndex((x) => x.id === startGelenkId);
  if (idx < 0) return null;

  const alt = liste[idx];
  const wert = neuerWert !== undefined ? gelenkKlemmen(alt, neuerWert) : alt.wert;
  const versatz = neuerVersatz !== undefined ? neuerVersatz : alt.versatz;
  const akt: Gelenk = { ...alt, wert, versatz };
  const neueGelenke = liste.map((x, i) => (i === idx ? akt : x));

  let s: Szene = { ...szene, gelenke: neueGelenke };
  const bewegt: string[] = [];
  const besucht = new Set<string>([akt.a]);

  const anwenden = (g: Gelenk) => {
    if (besucht.has(g.b)) return;
    const oA = s.objekte.get(g.a);
    const oB = s.objekte.get(g.b);
    if (!oA || !oB) return;
    besucht.add(g.b);
    const mB = gelenkMatrix(oA.platzierung, g);
    s = mitObjekt(s, { ...oB, platzierung: mB });
    bewegt.push(g.b);
    for (const kind of neueGelenke) {
      if (kind.a === g.b) anwenden(kind);
    }
  };

  anwenden(akt);
  return { szene: s, bewegt, gelenk: akt };
}
