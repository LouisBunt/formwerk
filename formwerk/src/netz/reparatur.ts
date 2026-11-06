// Reparaturkette für Netzkörper (Plan §10 „Netzkörper-Reparatur“, Blender-Erkenntnis 01 §8 – nur die Reihenfolge
// und die Zahlen, kein Code): lose Teile, Innenflächen, Schweißen, Degenerate, Löcher, Normalen, Volumenvorzeichen.
// 1. Aufbereiten: exakt verschweißen, entartete/doppelte Dreiecke und lose Punkte weg (netz.ts)
// 2. Innenflächen: gegensinnige Duplikat-Paare (Doppelwand zweier sich berührender Körper) ganz entfernen
// 3. Bleiben offene Kanten: Randpunkte nach Abstand verschweißen, Toleranz RELATIV (1e-5 × Diagonale statt 1e-4 mm)
// 4. Degenerate: Dreiecke ohne Fläche auflösen – der Nachbar an der langen Kante wird am mittleren Punkt geteilt
//    (so bleibt ein dichtes Netz dicht; bloßes Löschen risse ein Loch). Ohne Nachbarn: einfach entfernen.
// 5. Windung einheitlich (Breitensuche über Kanten mit genau zwei Dreiecken) – VOR der Lochsuche, sonst finden die
//    gerichteten Randschleifen bei verdrehten Randdreiecken nicht zusammen
// 6. Löcher: Randschleifen schließen (Ohrenschneiden in der Newell-Ebene, sonst Fächer um den Schwerpunkt);
//    Schleife mit Zyklusschutz über die Signatur (Punkte, Kanten, Dreiecke), wie Blender
// 7. Windung erneut, dann Volumenvorzeichen je Teil nach Verschachtelung: außen positiv, ein Hohlraum (in einer
//    ungeraden Zahl anderer Hüllen) negativ – ein gültiger Würfel mit Hohlraum bleibt, wie er ist
// Bericht vorher/nachher. Kanten mit mehr als zwei Flächen bleiben (sie aufzutrennen ändert die Form) – sie stehen
// im Bericht, und der Boolean meldet sie weiter.

import { aufbereiten, diagonale, huelle, kantenTabelle, pruefen, teile } from "./netz.ts";
import type { Aufbereitung, NetzDaten, ReparaturBericht } from "./typen.ts";

export const REPARATUR_TOLERANZ = 1e-5; // × Diagonale der Hülle
const OHREN_MAX = 2000; // längere Randschleifen: Fächer um den Schwerpunkt (Ohrenschneiden ist O(n²))
const DURCHLAEUFE_MAX = 8;

const summe = (a: Aufbereitung, b: Aufbereitung): Aufbereitung => ({
  verschweisst: a.verschweisst + b.verschweisst,
  nichtEndlich: a.nichtEndlich + b.nichtEndlich,
  indexFehler: a.indexFehler + b.indexFehler,
  degeneriert: a.degeneriert + b.degeneriert,
  doppelt: a.doppelt + b.doppelt,
  gegensinnig: a.gegensinnig, // nur die erste Zählung: danach sind die Paare entfernt
  losePunkte: a.losePunkte + b.losePunkte,
});

export function reparieren(eingang: NetzDaten, o: { toleranz?: number } = {}): { netz: NetzDaten; bericht: ReparaturBericht } {
  const vorher = pruefen(eingang);
  let { netz, aufbereitung } = aufbereiten(eingang.positionen, eingang.indizes);
  const diag = diagonale(huelle(netz.positionen));
  const toleranz = (o.toleranz ?? REPARATUR_TOLERANZ) * diag;

  // 2. Innenflächen
  const innen = aufbereitung.gegensinnig > 0 ? innenflaechenEntfernen(netz) : null;
  let innenflaechen = 0;
  if (innen) {
    innenflaechen = innen.entfernt;
    const r = aufbereiten(innen.netz.positionen, innen.netz.indizes);
    netz = r.netz;
    aufbereitung = summe(aufbereitung, r.aufbereitung);
  }

  // 3. Nah verschweißen (nur Randpunkte)
  let nahGeschweisst = 0;
  if (toleranz > 0) {
    const nah = randNahSchweissen(netz, toleranz);
    if (nah) {
      nahGeschweisst = nah.zusammen;
      const r = aufbereiten(nah.positionen, netz.indizes);
      netz = r.netz;
      aufbereitung = summe(aufbereitung, r.aufbereitung);
    }
  }

  // 4. Flache Dreiecke
  let flach = 0;
  for (let i = 0; i < DURCHLAEUFE_MAX; i++) {
    const f = flachAufloesen(netz, diag);
    if (!f) break;
    flach += f.aufgeloest;
    const r = aufbereiten(f.netz.positionen, f.netz.indizes);
    netz = r.netz;
    aufbereitung = summe(aufbereitung, r.aufbereitung);
  }

  // 5. Windung vor der Lochsuche
  const w0 = windungAngleichen(netz, false);
  netz = w0.netz;

  // 6. Löcher, mit Zyklusschutz
  let loecher = 0, lochDreiecke = 0, durchlaeufe = 0;
  const gesehen = new Set<string>();
  for (; durchlaeufe < DURCHLAEUFE_MAX; durchlaeufe++) {
    const kt = kantenTabelle(netz.indizes);
    const sig = `${netz.positionen.length / 3}|${kt.zahl}|${netz.indizes.length / 3}`;
    if (gesehen.has(sig)) break;
    gesehen.add(sig);
    const f = loecherFuellen(netz, kt);
    if (!f) break;
    loecher += f.schleifen;
    lochDreiecke += f.dreiecke;
    const r = aufbereiten(f.netz.positionen, f.netz.indizes);
    netz = r.netz;
    aufbereitung = summe(aufbereitung, r.aufbereitung);
  }

  // 7. Windung und Vorzeichen
  const w = windungAngleichen(netz);
  netz = w.netz;
  const nachher = pruefen(netz);
  return {
    netz,
    bericht: { vorher, nachher, schritte: { aufbereitung, innenflaechen, nahGeschweisst, flach, loecher, lochDreiecke, umgedreht: w0.umgedreht + w.umgedreht, teileGewendet: w.teileGewendet }, toleranz, durchlaeufe },
  };
}

// Gegensinnige Duplikate: alle Dreiecke eines Tripels entfernen, das in beiden Windungen vorkommt
export function innenflaechenEntfernen(n: NetzDaten): { netz: NetzDaten; entfernt: number } | null {
  const ix = n.indizes, t = ix.length / 3;
  const schluessel = new Map<string, { vor: number[]; rueck: number[] }>();
  for (let d = 0; d < t; d++) {
    const a = ix[3 * d], b = ix[3 * d + 1], c = ix[3 * d + 2];
    const s = [a, b, c].sort((x, y) => x - y);
    // gerade Permutation der sortierten Folge = „vor“
    const k = s.join(",");
    const vor = (a === s[0] && b === s[1]) || (b === s[0] && c === s[1]) || (c === s[0] && a === s[1]);
    let e = schluessel.get(k);
    if (!e) schluessel.set(k, (e = { vor: [], rueck: [] }));
    (vor ? e.vor : e.rueck).push(d);
  }
  const weg = new Uint8Array(t);
  let entfernt = 0;
  for (const e of schluessel.values())
    if (e.vor.length && e.rueck.length)
      for (const d of [...e.vor, ...e.rueck]) {
        weg[d] = 1;
        entfernt++;
      }
  if (!entfernt) return null;
  const neu = new Uint32Array(3 * (t - entfernt));
  let j = 0;
  for (let d = 0; d < t; d++) if (!weg[d]) neu.set(ix.subarray(3 * d, 3 * d + 3), 3 * j++);
  return { netz: { positionen: n.positionen, indizes: neu }, entfernt };
}

// Punkte an offenen Kanten, die näher als `tol` beieinander liegen, auf den ersten von ihnen setzen (Raster mit
// Zellgröße tol, 27 Nachbarzellen). Danach verschweißt aufbereiten() sie exakt.
function randNahSchweissen(n: NetzDaten, tol: number): { positionen: Float32Array; zusammen: number } | null {
  const kt = kantenTabelle(n.indizes);
  const rand = new Set<number>();
  for (const h of kt.belegt)
    if (kt.anzahl[h] === 1) {
      rand.add(kt.a[h]);
      rand.add(kt.b[h]);
    }
  if (!rand.size) return null;
  const p = n.positionen;
  const zelle = new Map<string, number[]>();
  const z = (x: number) => Math.floor(x / tol);
  const pos = new Float32Array(p);
  let zusammen = 0;
  const tol2 = tol * tol;
  for (const v of rand) {
    const x = p[3 * v], y = p[3 * v + 1], w = p[3 * v + 2];
    const cx = z(x), cy = z(y), cz = z(w);
    let ziel = -1;
    suche: for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          for (const u of zelle.get(`${cx + i},${cy + j},${cz + k}`) ?? []) {
            const dx = p[3 * u] - x, dy = p[3 * u + 1] - y, dz = p[3 * u + 2] - w;
            if (dx * dx + dy * dy + dz * dz <= tol2) {
              ziel = u;
              break suche;
            }
          }
        }
    if (ziel >= 0) {
      pos[3 * v] = p[3 * ziel];
      pos[3 * v + 1] = p[3 * ziel + 1];
      pos[3 * v + 2] = p[3 * ziel + 2];
      zusammen++;
    } else {
      const s = `${cx},${cy},${cz}`;
      const l = zelle.get(s);
      if (l) l.push(v);
      else zelle.set(s, [v]);
    }
  }
  return zusammen ? { positionen: pos, zusammen } : null;
}

// Randschleifen schließen. Die offenen Kanten laufen in Netz-Windung um das Loch; die Füllung läuft andersherum.
function loecherFuellen(n: NetzDaten, kt: ReturnType<typeof kantenTabelle>): { netz: NetzDaten; schleifen: number; dreiecke: number } | null {
  const aus = new Map<number, number[]>(); // Punkt → Endpunkte offener Kanten (in Netz-Windung)
  let offen = 0;
  for (const h of kt.belegt) {
    if (kt.anzahl[h] !== 1) continue;
    const [p, q] = kt.vorwaerts[h] ? [kt.a[h], kt.b[h]] : [kt.b[h], kt.a[h]];
    const l = aus.get(p);
    if (l) l.push(q);
    else aus.set(p, [q]);
    offen++;
  }
  if (!offen) return null;
  const pos: number[] = Array.from(n.positionen);
  const neu: number[] = [];
  let schleifen = 0;
  for (const start of [...aus.keys()]) {
    while ((aus.get(start)?.length ?? 0) > 0) {
      const schleife = [start];
      let cur = aus.get(start)!.pop()!;
      let ok = true;
      while (cur !== start) {
        schleife.push(cur);
        const weiter = aus.get(cur);
        if (!weiter?.length || schleife.length > offen) {
          ok = false;
          break;
        }
        cur = weiter.pop()!;
      }
      if (!ok || schleife.length < 3) continue;
      const rueck = schleife.reverse(); // Windung der Füllung
      const tri = schleife.length <= OHREN_MAX ? ohrenSchneiden(rueck, pos) : null;
      if (tri) neu.push(...tri);
      else {
        // Fächer um den Schwerpunkt (neuer Punkt)
        let sx = 0, sy = 0, sz = 0;
        for (const v of rueck) (sx += pos[3 * v]), (sy += pos[3 * v + 1]), (sz += pos[3 * v + 2]);
        const c = pos.length / 3;
        pos.push(sx / rueck.length, sy / rueck.length, sz / rueck.length);
        for (let i = 0; i < rueck.length; i++) neu.push(c, rueck[i], rueck[(i + 1) % rueck.length]);
      }
      schleifen++;
    }
  }
  if (!neu.length) return null;
  const indizes = new Uint32Array(n.indizes.length + neu.length);
  indizes.set(n.indizes);
  indizes.set(neu, n.indizes.length);
  return { netz: { positionen: Float32Array.from(pos), indizes }, schleifen, dreiecke: neu.length / 3 };
}

// Ohrenschneiden eines Polygons (Punktnummern) in der Ebene seiner Newell-Normale; gegen den Uhrzeigersinn um diese
// Normale. null, wenn es hängt (verdrehte Schleife) – dann füllt der Fächer.
function ohrenSchneiden(poly: number[], pos: number[]): number[] | null {
  const k = poly.length;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < k; i++) {
    const a = 3 * poly[i], b = 3 * poly[(i + 1) % k];
    nx += (pos[a + 1] - pos[b + 1]) * (pos[a + 2] + pos[b + 2]);
    ny += (pos[a + 2] - pos[b + 2]) * (pos[a] + pos[b]);
    nz += (pos[a] - pos[b]) * (pos[a + 1] + pos[b + 1]);
  }
  const nl = Math.hypot(nx, ny, nz);
  if (!(nl > 0)) return null;
  nx /= nl, ny /= nl, nz /= nl;
  // Basis u, v mit u × v = n
  const hilf = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let ux = hilf[1] * nz - hilf[2] * ny, uy = hilf[2] * nx - hilf[0] * nz, uz = hilf[0] * ny - hilf[1] * nx;
  const ul = Math.hypot(ux, uy, uz);
  ux /= ul, uy /= ul, uz /= ul;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  const X = poly.map((v) => pos[3 * v] * ux + pos[3 * v + 1] * uy + pos[3 * v + 2] * uz);
  const Y = poly.map((v) => pos[3 * v] * vx + pos[3 * v + 1] * vy + pos[3 * v + 2] * vz);
  const kreuz = (a: number, b: number, c: number) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
  const innen = (p: number, a: number, b: number, c: number) => kreuz(a, b, p) > 0 && kreuz(b, c, p) > 0 && kreuz(c, a, p) > 0;
  const rest = poly.map((_, i) => i);
  const aus: number[] = [];
  while (rest.length > 3) {
    let gefunden = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[(i + rest.length - 1) % rest.length], b = rest[i], c = rest[(i + 1) % rest.length];
      if (!(kreuz(a, b, c) > 0)) continue;
      let frei = true;
      for (const p of rest)
        if (p !== a && p !== b && p !== c && innen(p, a, b, c)) {
          frei = false;
          break;
        }
      if (!frei) continue;
      aus.push(poly[a], poly[b], poly[c]);
      rest.splice(i, 1);
      gefunden = true;
      break;
    }
    if (!gefunden) return null;
  }
  aus.push(poly[rest[0]], poly[rest[1]], poly[rest[2]]);
  return aus;
}

// Windung je Teil einheitlich (Breitensuche, Startdreieck behält seine), dann (vorzeichen) jedes Teil nach seiner
// Verschachtelungstiefe ausrichten: außen positives Volumen, Hohlraum negativ
export function windungAngleichen(n: NetzDaten, vorzeichen = true): { netz: NetzDaten; umgedreht: number; teileGewendet: number } {
  const ix = new Uint32Array(n.indizes);
  const t = ix.length / 3;
  const kt = kantenTabelle(ix);
  const fertig = new Uint8Array(t);
  const dreh = new Uint8Array(t);
  // Läuft Dreieck d (mit Drehung) die Kante p → q?
  const laeuft = (d: number, p: number, q: number) => {
    let r = false;
    for (let e = 0; e < 3; e++) if (ix[3 * d + e] === p && ix[3 * d + ((e + 1) % 3)] === q) r = true;
    return dreh[d] ? !r : r;
  };
  const schlange = new Int32Array(t);
  let umgedreht = 0;
  for (let s = 0; s < t; s++) {
    if (fertig[s]) continue;
    fertig[s] = 1;
    let kopf = 0, ende = 0;
    schlange[ende++] = s;
    while (kopf < ende) {
      const d = schlange[kopf++];
      for (let e = 0; e < 3; e++) {
        const p = ix[3 * d + e], q = ix[3 * d + ((e + 1) % 3)];
        const h = kt.platz(p, q);
        if (h < 0 || kt.anzahl[h] !== 2) continue;
        const o = kt.t1[h] === d ? kt.t2[h] : kt.t1[h];
        if (o < 0 || fertig[o]) continue;
        // d läuft (gedreht) p→q, wenn laeuft(d,p,q); der Nachbar muss q→p laufen
        const dVor = laeuft(d, p, q);
        if (laeuft(o, p, q) === dVor) {
          dreh[o] = 1;
          umgedreht++;
        }
        fertig[o] = 1;
        schlange[ende++] = o;
      }
    }
  }
  for (let d = 0; d < t; d++) if (dreh[d]) [ix[3 * d + 1], ix[3 * d + 2]] = [ix[3 * d + 2], ix[3 * d + 1]];
  if (!vorzeichen) return { netz: { positionen: n.positionen, indizes: ix }, umgedreht, teileGewendet: 0 };
  // Vorzeichen je Teil, Soll nach Verschachtelung
  const tl = teile({ positionen: n.positionen, indizes: ix });
  const vol = new Float64Array(tl.anzahl);
  const p = n.positionen;
  for (let d = 0; d < t; d++) {
    const a = 3 * ix[3 * d], b = 3 * ix[3 * d + 1], c = 3 * ix[3 * d + 2];
    vol[tl.teil[d]] += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  const tiefe = tl.anzahl > 1 ? verschachtelung(p, ix, tl) : new Int32Array(1);
  const wenden = new Uint8Array(tl.anzahl);
  let teileGewendet = 0;
  for (let i = 0; i < tl.anzahl; i++)
    if (vol[i] !== 0 && vol[i] < 0 === (tiefe[i] % 2 === 0)) {
      wenden[i] = 1;
      teileGewendet++;
    }
  if (teileGewendet)
    for (let d = 0; d < t; d++) if (wenden[tl.teil[d]]) [ix[3 * d + 1], ix[3 * d + 2]] = [ix[3 * d + 2], ix[3 * d + 1]];
  return { netz: { positionen: n.positionen, indizes: ix }, umgedreht, teileGewendet };
}

// Verschachtelungstiefe je Teil: in wie vielen anderen Teilen liegt es? Prüfpunkt = Schwerpunkt seines ersten
// Dreiecks, Strahl in eine „schiefe“ Richtung (trifft Kanten praktisch nie), Kreuzungen zählen (ungerade = innen).
// Nur gegen Teile, deren Hülle die eigene enthält – Scans mit vielen losen Brocken bleiben so schnell.
function verschachtelung(p: Float32Array, ix: Uint32Array, tl: { teil: Uint32Array; anzahl: number }): Int32Array {
  const k = tl.anzahl;
  const min = new Float64Array(3 * k).fill(Infinity), max = new Float64Array(3 * k).fill(-Infinity);
  const erstes = new Int32Array(k).fill(-1);
  const t = ix.length / 3;
  for (let d = 0; d < t; d++) {
    const c = tl.teil[d];
    if (erstes[c] < 0) erstes[c] = d;
    for (let e = 0; e < 3; e++) {
      const v = 3 * ix[3 * d + e];
      for (let a = 0; a < 3; a++) {
        if (p[v + a] < min[3 * c + a]) min[3 * c + a] = p[v + a];
        if (p[v + a] > max[3 * c + a]) max[3 * c + a] = p[v + a];
      }
    }
  }
  const enthaelt = (o: number, i: number) => min[3 * o] <= min[3 * i] && min[3 * o + 1] <= min[3 * i + 1] && min[3 * o + 2] <= min[3 * i + 2] && max[3 * o] >= max[3 * i] && max[3 * o + 1] >= max[3 * i + 1] && max[3 * o + 2] >= max[3 * i + 2];
  const tiefe = new Int32Array(k);
  const R = [0.8660254037844386, 0.4472135954999579, 0.2236067977499790]; // schief, keine Achse
  const kandidaten: number[][] = [];
  for (let i = 0; i < k; i++) {
    const l: number[] = [];
    for (let o = 0; o < k; o++) if (o !== i && enthaelt(o, i)) l.push(o);
    kandidaten.push(l);
  }
  for (let i = 0; i < k; i++) {
    if (!kandidaten[i].length) continue;
    const d0 = erstes[i];
    const q = [0, 0, 0];
    for (let e = 0; e < 3; e++) for (let a = 0; a < 3; a++) q[a] += p[3 * ix[3 * d0 + e] + a] / 3;
    const zaehler = new Map<number, number>(kandidaten[i].map((o) => [o, 0]));
    for (let d = 0; d < t; d++) {
      const c = tl.teil[d];
      const z = zaehler.get(c);
      if (z === undefined) continue;
      if (strahlTrifft(q, R, p, 3 * ix[3 * d], 3 * ix[3 * d + 1], 3 * ix[3 * d + 2])) zaehler.set(c, z + 1);
    }
    for (const z of zaehler.values()) if (z % 2 === 1) tiefe[i]++;
  }
  return tiefe;
}

// Möller–Trumbore, nur vorwärts (t > 0)
function strahlTrifft(o: number[], r: number[], p: Float32Array, a: number, b: number, c: number): boolean {
  const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
  const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
  const hx = r[1] * e2z - r[2] * e2y, hy = r[2] * e2x - r[0] * e2z, hz = r[0] * e2y - r[1] * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-18) return false;
  const f = 1 / det;
  const sx = o[0] - p[a], sy = o[1] - p[a + 1], sz = o[2] - p[a + 2];
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return false;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = f * (r[0] * qx + r[1] * qy + r[2] * qz);
  if (v < 0 || u + v > 1) return false;
  return f * (e2x * qx + e2y * qy + e2z * qz) > 0;
}

// Flache Dreiecke (Fläche ≤ (1e-7·Diagonale)², wie pruefen „flach“) auflösen: mittleren Punkt m auf der langen
// Kante (p, q) suchen; der Nachbar (q, p, x) über diese Kante wird zu (q, m, x) + (m, p, x), das flache Dreieck fällt
// weg – die Kanten (p, m) und (m, q) behalten so je zwei Dreiecke. Ohne genau einen Nachbarn: nur entfernen. Ein
// Nachbar wird je Durchlauf höchstens einmal geteilt (der nächste Durchlauf sieht die neue Lage).
function flachAufloesen(n: NetzDaten, diag: number): { netz: NetzDaten; aufgeloest: number } | null {
  const p = n.positionen, ix = n.indizes, t = ix.length / 3;
  const eps = (1e-7 * diag) ** 2;
  const flach: number[] = [];
  for (let d = 0; d < t; d++) {
    const a = 3 * ix[3 * d], b = 3 * ix[3 * d + 1], c = 3 * ix[3 * d + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz <= eps) flach.push(d);
  }
  if (!flach.length) return null;
  const kt = kantenTabelle(ix);
  const weg = new Uint8Array(t);
  const geteilt = new Uint8Array(t);
  const neu: number[] = [];
  const l2 = (i: number, j: number) => (p[3 * i] - p[3 * j]) ** 2 + (p[3 * i + 1] - p[3 * j + 1]) ** 2 + (p[3 * i + 2] - p[3 * j + 2]) ** 2;
  let aufgeloest = 0;
  for (const d of flach) {
    if (geteilt[d]) continue; // schon als Nachbar geteilt – nächster Durchlauf
    const v = [ix[3 * d], ix[3 * d + 1], ix[3 * d + 2]];
    // lange Kante e: (v[e], v[e+1]), mittlerer Punkt v[e+2]
    let e = 0;
    for (let k = 1; k < 3; k++) if (l2(v[k], v[(k + 1) % 3]) > l2(v[e], v[(e + 1) % 3])) e = k;
    const P = v[e], Q = v[(e + 1) % 3], m = v[(e + 2) % 3];
    weg[d] = 1;
    aufgeloest++;
    const h = kt.platz(P, Q);
    if (h < 0 || kt.anzahl[h] !== 2) continue;
    const o = kt.t1[h] === d ? kt.t2[h] : kt.t1[h];
    if (o < 0 || weg[o] || geteilt[o]) continue;
    // o läuft (Q, P, x) – dritten Punkt und Lauf bestimmen
    const w = [ix[3 * o], ix[3 * o + 1], ix[3 * o + 2]];
    let k = 0;
    while (k < 3 && !(w[k] === Q && w[(k + 1) % 3] === P)) k++;
    if (k === 3) continue; // gleichsinnig (verdreht) – nicht teilen
    const x = w[(k + 2) % 3];
    weg[o] = 1;
    geteilt[o] = 1;
    neu.push(Q, m, x, m, P, x);
  }
  const rest: number[] = [];
  for (let d = 0; d < t; d++) if (!weg[d]) rest.push(ix[3 * d], ix[3 * d + 1], ix[3 * d + 2]);
  rest.push(...neu);
  return { netz: { positionen: p, indizes: Uint32Array.from(rest) }, aufgeloest };
}
