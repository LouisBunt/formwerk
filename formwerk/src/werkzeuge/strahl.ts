// Strahl gegen Dreiecksnetz (Möller–Trumbore) – rein. Die Bohrung findet damit den Austritt einer
// durchgehenden Bohrung: Strahl ab Lochmitte entlang der Achse gegen das Anzeige-Netz des Zielkörpers
// (dieselben Koordinaten wie das Netz, also Körper-lokal; Tiefen in Netz-Einheiten → /massstab = mm).

import type { Netz, Vec3 } from "../kern2/protokoll.ts";

export type StrahlNetz = Pick<Netz, "positionen" | "indizes"> & Partial<Pick<Netz, "normalen" | "flaechen" | "toleranz">>;

export interface Treffer {
  t: number; // Abstand entlang der (normierten) Richtung
  punkt: Vec3;
  normale: Vec3; // nach außen: aus den Eckpunkt-Normalen gemittelt (glatt), sonst aus dem Umlaufsinn
  // Der Strahl verlässt hier das Material: Dreiecksnormale (Umlaufsinn)·richtung > 0. Nicht aus `normale` –
  // die glatte Normale kippt bei streifenden Treffern an gekrümmten Flächen (innerhalb eines halben
  // Facettenwinkels zur Silhouette) gegenüber dem Dreieck, das der Strahl tatsächlich schneidet.
  austritt: boolean;
  dreieck: number;
  tag?: number; // Fläche des Dreiecks (aus netz.flaechen)
}

// Möller–Trumbore für ein Dreieck: t entlang d sowie baryzentrisch u, v; null bei Verfehlen oder Parallelität.
// Kanten zählen mit (−eps), damit ein Strahl genau auf einer Netzkante nicht durchrutscht; Doppelte entfernt
// strahlTreffer.
export function dreieckSchnitt(o: Vec3, d: Vec3, a: Vec3, b: Vec3, c: Vec3, eps = 1e-9): { t: number; u: number; v: number } | null {
  const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
  const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  const flaeche = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
  if (Math.abs(det) <= 1e-12 * Math.max(flaeche, 1e-30)) return null; // Strahl liegt in der Dreiecksebene
  const inv = 1 / det;
  const sx = o[0] - a[0], sy = o[1] - a[1], sz = o[2] - a[2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < -eps || u > 1 + eps) return null;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < -eps || u + v > 1 + eps) return null;
  return { t: (e2x * qx + e2y * qy + e2z * qz) * inv, u, v };
}

// Alle Treffer mit tMin < t < tMax, nach t sortiert. Treffer auf gemeinsamen Kanten/Ecken (gleiches t,
// gleiche Richtung) zählen einmal; streift der Strahl nur eine Ecke oder Kante (rein und raus am selben
// Punkt), zählt nichts. tMin überspringt die Fläche, auf der der Strahl startet.
export function strahlTreffer(netz: StrahlNetz, ursprung: Vec3, richtung: Vec3, optionen: { tMin?: number; tMax?: number; doppelt?: number } = {}): Treffer[] {
  const l = Math.hypot(richtung[0], richtung[1], richtung[2]);
  if (!(l > 1e-12)) return [];
  const d: Vec3 = [richtung[0] / l, richtung[1] / l, richtung[2] / l];
  const { tMin = 1e-3, tMax = Infinity, doppelt = 1e-4 } = optionen;
  const P = netz.positionen;
  const N = netz.normalen && netz.normalen.length === P.length ? netz.normalen : undefined;
  const I = netz.indizes;
  const tags = netz.flaechen ? dreieckTags(netz.flaechen, I.length / 3) : undefined;
  const ecke = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const roh: Treffer[] = [];
  for (let k = 0; k + 2 < I.length; k += 3) {
    const ia = I[k], ib = I[k + 1], ic = I[k + 2];
    const a = ecke(ia), b = ecke(ib), c = ecke(ic);
    const s = dreieckSchnitt(ursprung, d, a, b, c);
    if (!s || !(s.t > tMin && s.t < tMax)) continue;
    // Dreiecksnormale aus dem Umlaufsinn: beide Kerne liefern ihn nach außen (wie Überhang- und
    // Geschlossenheitsprüfung in analyse/netz.ts voraussetzen)
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const g: Vec3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    let n: Vec3 = [0, 0, 0];
    if (N) {
      const w = 1 - s.u - s.v;
      for (let j = 0; j < 3; j++) n[j] = w * N[3 * ia + j] + s.u * N[3 * ib + j] + s.v * N[3 * ic + j];
    }
    if (Math.hypot(...n) < 1e-9) n = g;
    const nl = Math.hypot(...n);
    n = [n[0] / nl, n[1] / nl, n[2] / nl];
    roh.push({
      t: s.t,
      punkt: [ursprung[0] + d[0] * s.t, ursprung[1] + d[1] * s.t, ursprung[2] + d[2] * s.t],
      normale: n,
      austritt: g[0] * d[0] + g[1] * d[1] + g[2] * d[2] > 0,
      dreieck: k / 3,
      tag: tags?.[k / 3],
    });
  }
  roh.sort((x, y) => x.t - y.t);
  const ergebnis: Treffer[] = [];
  for (let i = 0; i < roh.length; ) {
    let j = i + 1;
    while (j < roh.length && roh[j].t - roh[i].t <= doppelt) j++;
    const gruppe = roh.slice(i, j);
    if (!(gruppe.some((h) => h.austritt) && gruppe.some((h) => !h.austritt))) ergebnis.push(gruppe[0]);
    i = j;
  }
  return ergebnis;
}

function dreieckTags(flaechen: Netz["flaechen"], anzahl: number): (number | undefined)[] {
  const tags = new Array<number | undefined>(anzahl);
  for (const f of flaechen) for (let i = f.start / 3; i < (f.start + f.anzahl) / 3; i++) tags[i] = f.tag;
  return tags;
}

// Wie tief geht „durch“? wand = bis zum ersten Austritt (Hohlkörper: nur die angeklickte Wand),
// alles = bis zum letzten Austritt. Der Überstand hinter dem Austritt deckt die Sehnenabweichung des Netzes
// (3 × Toleranz, 0,1…0,2) und reicht höchstens bis zur halben Lücke vor dem nächsten Eintritt.
// Null, wenn es keinen Austritt gibt (offenes Netz, Strahl verfehlt) – dann quaderAustritt nehmen.
export function durchgangsTiefe(treffer: Treffer[], art: "wand" | "alles", toleranz = 0.03): { tiefe: number; ueberstand: number; tag?: number } | null {
  const austritte = treffer.filter((h) => h.austritt);
  if (austritte.length === 0) return null;
  const ende = art === "wand" ? austritte[0] : austritte[austritte.length - 1];
  let ueberstand = Math.min(0.2, Math.max(0.1, 3 * toleranz));
  const naechster = treffer.find((h) => !h.austritt && h.t > ende.t);
  if (naechster) ueberstand = Math.min(ueberstand, (naechster.t - ende.t) / 2);
  return { tiefe: ende.t, ueberstand, tag: ende.tag };
}

// Steilste Flächenneigung gegen die Achse, die noch als stetige Ein- bzw. Austrittsfläche gilt (≈ 76°).
// Steiler ist ein streifender Treffer, dessen Tiefe nichts über die Wand sagt.
const STEIGUNG_MAX = 4;

// Wie durchgangsTiefe, aber mit dem Lochquerschnitt: zusätzlich n Strahlen am Rand (radius = größter
// Werkzeugradius am Austritt, in Netz-Einheiten). An schrägen oder gewölbten Austrittsflächen liegt der Rand
// tiefer als die Achse; dann wächst der Überstand um den Unterschied, sonst bliebe dort eine Restschicht.
// Die Tiefe bleibt die an der Achse (darauf beziehen sich Taschen der Gegenseite).
// Ein Randstrahl kann aber auch fremdes Material treffen: neben der Wand in der Luft starten und später
// einen anderen Teil des Körpers durchqueren, oder an einer Ecke ohne Fläche in einen Fuß weiterlaufen.
// Dessen Austritt darf den Überstand nicht verlängern, sonst fräst das Werkzeug dort eine Nut. Ein
// Randaustritt gehört deshalb nur zur angeklickten Wand, wenn
//   – das Material davor nicht erst hinter dem Achsaustritt beginnt (eine gewölbte Eintrittsfläche darf
//     um radius·Neigung tiefer liegen) und
//   – er höchstens radius·Neigung tiefer als der Achsaustritt liegt, wie es eine stetige Austrittsfläche
//     mit dieser Neigung (an Achse oder Rand) erlaubt; Neigung = tan des Winkels Normale ↔ Achse.
// Unter diesen gilt der dem Achsaustritt nächste (bei „wand“ wie „alles“). Randstrahlen ohne passenden
// Austritt verlängern nichts; ihr nächster Eintritt hinter dem Achsaustritt begrenzt das Werkzeugende
// auf die halbe Lücke, genau wie ein Eintritt hinter dem Wand-Austritt.
export function durchgangsTiefeRing(
  netz: StrahlNetz,
  loch: { ursprung: Vec3; achse: Vec3; u: Vec3; v: Vec3 },
  radius: number,
  art: "wand" | "alles",
  optionen: { toleranz?: number; n?: number } = {},
): { tiefe: number; ueberstand: number; tag?: number } | null {
  const toleranz = optionen.toleranz ?? netz.toleranz ?? 0.03;
  const mitteTreffer = strahlTreffer(netz, loch.ursprung, loch.achse);
  const mitte = durchgangsTiefe(mitteTreffer, art, toleranz);
  if (!mitte || !(radius > 0)) return mitte;
  const T = mitte.tiefe;
  const basis = Math.min(0.2, Math.max(0.1, 3 * toleranz));
  const l = Math.hypot(loch.achse[0], loch.achse[1], loch.achse[2]);
  const d: Vec3 = [loch.achse[0] / l, loch.achse[1] / l, loch.achse[2] / l];
  const neigung = (h: Treffer) => {
    const c = Math.abs(h.normale[0] * d[0] + h.normale[1] * d[1] + h.normale[2] * d[2]); // cos
    const s = Math.sqrt(Math.max(0, 1 - c * c)); // sin
    return s >= STEIGUNG_MAX * c ? STEIGUNG_MAX : s / c; // tan, gedeckelt (auch bei c = 0)
  };
  const achsAustritt = mitteTreffer.find((x) => x.austritt && x.t === T);
  const neigungAchse = achsAustritt ? neigung(achsAustritt) : 0;
  let ende = T + basis; // Werkzeugende
  const weiterMitte = mitteTreffer.find((x) => !x.austritt && x.t > T);
  let grenze = weiterMitte ? T + (weiterMitte.t - T) / 2 : Infinity; // spätestes Werkzeugende: halbe Lücke
  const n = optionen.n ?? 12;
  for (let i = 0; i < n; i++) {
    const w = (2 * Math.PI * i) / n;
    const o: Vec3 = [0, 1, 2].map((k) => loch.ursprung[k] + radius * (Math.cos(w) * loch.u[k] + Math.sin(w) * loch.v[k])) as Vec3;
    const h = strahlTreffer(netz, o, loch.achse);
    let wand: Treffer | undefined;
    let eintritt: Treffer | undefined; // letzter Eintritt vor dem betrachteten Treffer; keiner = Start im Material
    for (const x of h) {
      if (!x.austritt) {
        eintritt = x;
        continue;
      }
      if (eintritt && eintritt.t > Math.max(T, radius * neigung(eintritt)) + basis) continue; // Material erst dahinter: fremd
      if (x.t - T > radius * Math.max(neigungAchse, neigung(x)) + basis) continue; // zu tief für dieselbe Austrittsfläche
      if (!wand || Math.abs(x.t - T) < Math.abs(wand.t - T)) wand = x;
    }
    if (wand) ende = Math.max(ende, wand.t + basis);
    const ab = wand ? wand.t : T;
    const weiter = h.find((x) => !x.austritt && x.t > ab);
    if (weiter) grenze = Math.min(grenze, ab + (weiter.t - ab) / 2);
  }
  const ueberstand = Math.min(ende, grenze) - T;
  return { tiefe: T, ueberstand: ueberstand > 0 ? ueberstand : mitte.ueberstand, tag: mitte.tag };
}

// Rückfall „alles“ bei offenem Netz: Austritt des Strahls aus dem Hüllquader (Strahl startet innen)
export function quaderAustritt(min: Vec3, max: Vec3, ursprung: Vec3, richtung: Vec3): number | null {
  const l = Math.hypot(richtung[0], richtung[1], richtung[2]);
  if (!(l > 1e-12)) return null;
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const di = richtung[i] / l;
    if (Math.abs(di) < 1e-12) continue;
    t = Math.min(t, ((di > 0 ? max[i] : min[i]) - ursprung[i]) / di);
  }
  return Number.isFinite(t) && t > 0 ? t : null;
}
