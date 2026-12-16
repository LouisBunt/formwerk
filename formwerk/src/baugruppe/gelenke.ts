// Baugruppen-Gelenke & Kinematik-Löser (Etappe 3b Voll-CAD):
// Berechnet die Welt-Platzierung gekoppelter Kind-Objekte entlang von Starr-, Dreh-, Schiebe- und
// Zylindergelenken und propagiert Bewegungen zyklussicher durch die gesamte Baugruppen-Kette.

import type { Gelenk } from "../daten/schema.ts";
import type { Info, Matrix4, Tag, Vec3 } from "../kern2/protokoll.ts";
import { mitObjekt, type Szene } from "../szene/szene.ts";
import { drehung, EINS, einheit, kreuz, matMal, punkt, verschiebung } from "../werkzeuge/mathe.ts";

/** Leitet Gelenk-Ursprung und -Achse exakt aus einer gewählten Zylinder- (Bohrung/Bolzen) oder Planfläche ab. */
export function gelenkUrsprungAusFlaeche(
  info: Info,
  tag: Tag,
): { ursprung: Vec3; achse: Vec3; art: "zylinder" | "eben" } | null {
  const f = info.flaechen.find((x) => x.tag === tag);
  if (!f) return null;
  if (f.typ === "zylinder" && f.achse) {
    const dir = einheit(f.achse.richtung);
    const p0 = f.achse.punkt;
    const t =
      (f.mitte[0] - p0[0]) * dir[0] +
      (f.mitte[1] - p0[1]) * dir[1] +
      (f.mitte[2] - p0[2]) * dir[2];
    const ursprung: Vec3 = [p0[0] + t * dir[0], p0[1] + t * dir[1], p0[2] + t * dir[2]];
    return { ursprung, achse: dir, art: "zylinder" };
  }
  if (f.typ === "eben" && f.ebene) {
    return { ursprung: [...f.mitte], achse: einheit(f.ebene.normale), art: "eben" };
  }
  return null;
}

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
 * propagiert sowohl angeschlossene Kind-Gelenke als auch Bewegungskopplungen (Zahnrad-/Spindelverhältnis)
 * zyklussicher durch die gesamte Baugruppe.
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

  // Wird ein gekoppeltes Folge-Gelenk direkt bewegt, Bewegung rückwärts auf das antreibende Wurzel-Gelenk
  // umrechnen, damit die gespeicherte Übersetzung über alle beteiligten Gelenke konsistent bleibt.
  if (neuerWert !== undefined && alt.kopplung && alt.kopplung.faktor !== 0) {
    let wurzel = alt;
    let zielWert = wert;
    const gesehen = new Set<string>([alt.id]);
    while (wurzel.kopplung && wurzel.kopplung.faktor !== 0) {
      const q = liste.find((x) => x.id === wurzel.kopplung!.quelle);
      if (!q || gesehen.has(q.id)) break;
      gesehen.add(q.id);
      zielWert = (zielWert - (wurzel.kopplung.versatz ?? 0)) / wurzel.kopplung.faktor;
      wurzel = q;
    }
    if (wurzel.id !== alt.id) {
      const rueck = gelenkeNachfuehren(szene, wurzel.id, zielWert);
      if (rueck) {
        const aktualisiert = rueck.szene.gelenke?.find((x) => x.id === alt.id) ?? alt;
        return { szene: rueck.szene, bewegt: rueck.bewegt, gelenk: aktualisiert };
      }
    }
  }

  const akt: Gelenk = { ...alt, wert, versatz };

  // 1. Bewegungskopplungen zyklussicher per BFS propagieren
  const neueGelenke = liste.map((x, i) => (i === idx ? akt : x));
  const koppelWarteschlange: Gelenk[] = [akt];
  const besuchteGelenke = new Set<string>([akt.id]);
  const geaenderteGelenke: Gelenk[] = [akt];

  while (koppelWarteschlange.length > 0) {
    const quelle = koppelWarteschlange.shift()!;
    for (let i = 0; i < neueGelenke.length; i++) {
      const g = neueGelenke[i];
      if (!g.kopplung || g.kopplung.quelle !== quelle.id || besuchteGelenke.has(g.id)) continue;
      besuchteGelenke.add(g.id);
      const zielWert = gelenkKlemmen(g, quelle.wert * g.kopplung.faktor + (g.kopplung.versatz ?? 0));
      const gNeu: Gelenk = { ...g, wert: zielWert };
      neueGelenke[i] = gNeu;
      geaenderteGelenke.push(gNeu);
      koppelWarteschlange.push(gNeu);
    }
  }

  let s: Szene = { ...szene, gelenke: neueGelenke };
  const bewegt: string[] = [];
  const bewegtSet = new Set<string>();

  const ketteAnwenden = (start: Gelenk) => {
    const besucht = new Set<string>([start.a]);
    const anwenden = (g: Gelenk) => {
      if (besucht.has(g.b)) return;
      const oA = s.objekte.get(g.a);
      const oB = s.objekte.get(g.b);
      if (!oA || !oB) return;
      besucht.add(g.b);
      const mB = gelenkMatrix(oA.platzierung, g);
      s = mitObjekt(s, { ...oB, platzierung: mB });
      if (!bewegtSet.has(g.b)) {
        bewegtSet.add(g.b);
        bewegt.push(g.b);
      }
      for (const kind of neueGelenke) {
        if (kind.a === g.b) anwenden(kind);
      }
    };
    anwenden(start);
  };

  for (const g of geaenderteGelenke) ketteAnwenden(g);
  return { szene: s, bewegt, gelenk: akt };
}
