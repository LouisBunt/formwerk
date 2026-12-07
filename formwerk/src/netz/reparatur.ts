// Reparaturkette für Netzkörper (nach Blender „Make Manifold“ – nur die Reihenfolge und die Zahlen, kein Code): lose Teile, Innenflächen, Schweißen, Degenerate, Löcher, Normalen, Volumenvorzeichen.
// 1. Aufbereiten: exakt verschweißen, entartete/doppelte Dreiecke und lose Punkte weg (netz.ts)
// 2. Innenflächen: gegensinnige Duplikat-Paare (Doppelwand zweier sich berührender Körper) ganz entfernen
// 3. Bleiben offene Kanten: Randpunkte nach Abstand verschweißen, Toleranz RELATIV (1e-5 × Diagonale statt 1e-4 mm)
// 4. Degenerate: Dreiecke ohne Fläche auflösen – der Nachbar an der langen Kante wird am mittleren Punkt geteilt
//    (so bleibt ein dichtes Netz dicht; bloßes Löschen risse ein Loch). Ohne Nachbarn: einfach entfernen.
// 5. Windung einheitlich (Breitensuche über Kanten mit genau zwei Dreiecken) – VOR der Lochsuche, sonst finden die
//    gerichteten Randschleifen bei verdrehten Randdreiecken nicht zusammen
// 5b. Kanten auftrennen: Kanten mit mehr als zwei Dreiecken in Paare zerlegen, nur Punkte verdoppeln (kantenAuftrennen).
//    Vor der Lochsuche, sonst laufen Randschleifen über die Mehrfachkanten und die Füllung legt neue an. Danach wird
//    nicht mehr verschweißt (aufbereiten ohne Schweißen), sonst fielen die Kopien wieder zusammen.
// 6. Löcher: Randschleifen schließen (Ohrenschneiden in der Newell-Ebene, sonst Fächer um den Schwerpunkt);
//    Schleife mit Zyklusschutz über die Signatur (Punkte, Kanten, Dreiecke), wie Blender. Teile, die auch gefüllt keine
//    Dicke hätten (Platte, aufgetrennte Klinge), bleiben offen – siehe FLACH_DICKE
// 6b. Noch einmal auftrennen, falls eine Füllung eine Kante mit mehr als zwei Dreiecken angelegt hat
// 7. Windung erneut, dann Volumenvorzeichen je Teil nach Verschachtelung: außen positiv, ein Hohlraum (in einer
//    ungeraden Zahl anderer Hüllen) negativ – ein gültiger Würfel mit Hohlraum bleibt, wie er ist
// Bericht vorher/nachher.
//
// Warum Kanten mit mehr als zwei Flächen beim Reparieren früher mehr wurden (Schulterteil der Rüstung: 9 → 107):
// a) Nah verschweißen setzt Randpunkte verschiedener Teile zusammen – laufen drei Ränder (zwei Platten an einer
//    dritten) knapp nebeneinander, liegen danach drei Dreiecke an einer Kante;
// b) die Lochsuche läuft über Punkte an solchen Kanten von einem Rand in den nächsten, die Füllung legt Dreiecke auf
//    schon vorhandene Kanten. Beides belegt scripts/netz-kanten-test.ts; das Auftrennen (5b, 6b) löst beides.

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

// `auftrennen: false` lässt das Auftrennen (5b, 6b) aus – nur für Gegenproben in den Tests (ohne den Schritt vermehrten
// sich die Mehrfachkanten beim Reparieren, siehe unten).
export function reparieren(eingang: NetzDaten, o: { toleranz?: number; auftrennen?: boolean } = {}): { netz: NetzDaten; bericht: ReparaturBericht } {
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
  let umgedreht = w0.umgedreht;

  // 5b. Kanten auftrennen
  let aufgetrennt = 0;
  const trennen = o.auftrennen !== false;
  const k1 = trennen ? kantenAuftrennen(netz) : null;
  if (k1) {
    aufgetrennt += k1.kanten;
    const w = windungAngleichen(k1.netz, false); // über die neuen Paare hinweg
    netz = w.netz;
    umgedreht += w.umgedreht;
  }
  const schweissen = !k1;

  // 6. Löcher, mit Zyklusschutz
  let loecher = 0, lochDreiecke = 0, durchlaeufe = 0, flaechenOhneDicke = 0;
  const gesehen = new Set<string>();
  for (; durchlaeufe < DURCHLAEUFE_MAX; durchlaeufe++) {
    const kt = kantenTabelle(netz.indizes);
    const sig = `${netz.positionen.length / 3}|${kt.zahl}|${netz.indizes.length / 3}`;
    if (gesehen.has(sig)) break;
    gesehen.add(sig);
    const f = loecherFuellen(netz, kt, diag);
    flaechenOhneDicke = f.ohneDicke; // bleiben offen und tauchen jeden Durchlauf wieder auf: der letzte Stand zählt
    if (!f.netz) break;
    loecher += f.schleifen;
    lochDreiecke += f.dreiecke;
    const r = aufbereiten(f.netz.positionen, f.netz.indizes, { schweissen });
    netz = r.netz;
    aufbereitung = summe(aufbereitung, r.aufbereitung);
  }

  // 6b. Füllungen können neue Mehrfachkanten anlegen
  const k2 = trennen ? kantenAuftrennen(netz) : null;
  if (k2) {
    aufgetrennt += k2.kanten;
    netz = k2.netz;
  }

  // 7. Windung und Vorzeichen
  const w = windungAngleichen(netz);
  netz = w.netz;
  const nachher = pruefen(netz);
  nachher.volumen = geschlossenesVolumen(netz); // offene Teile (Flächen ohne Dicke) tragen nichts bei
  return {
    netz,
    bericht: { vorher, nachher, schritte: { aufbereitung, innenflaechen, nahGeschweisst, flach, loecher, lochDreiecke, umgedreht: umgedreht + w.umgedreht, teileGewendet: w.teileGewendet, aufgetrennt, flaechenOhneDicke }, toleranz, durchlaeufe },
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

// Dicker als FLACH_DICKE × Diagonale (mittlere Dicke 2·|V|/Fläche nach dem Füllen) muss ein Teil sein, damit seine
// Löcher gefüllt werden. Darunter ist es eine Fläche ohne Dicke (eine Platte, eine aufgetrennte Klinge): Füllen machte
// daraus ein doppelseitiges Blech mit Volumen 0, das „dicht“ hieße, aber nichts umschließt – solche Teile bleiben offen
// (Bericht: flaechenOhneDicke); „Druckfertig“ verdickt sie zur Schale.
const FLACH_DICKE = 1e-5;

// Randschleifen schließen. Die offenen Kanten laufen in Netz-Windung um das Loch; die Füllung läuft andersherum.
// Gefüllt wird je Teil nur, wenn es danach Dicke hat (FLACH_DICKE); `ohneDicke` zählt die übersprungenen Teile.
function loecherFuellen(n: NetzDaten, kt: ReturnType<typeof kantenTabelle>, diag: number): { netz: NetzDaten | null; schleifen: number; dreiecke: number; ohneDicke: number } {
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
  if (!offen) return { netz: null, schleifen: 0, dreiecke: 0, ohneDicke: 0 };
  const P = n.positionen;
  const schleifen: number[][] = [];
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
      if (ok && schleife.length >= 3) schleifen.push(schleife.reverse()); // Windung der Füllung
    }
  }
  // Volumen (×6) und Fläche (×2) je Teil, wie es nach dem Füllen (Fächer um den Schwerpunkt) wäre
  const tl = teile(n), ix = n.indizes;
  const teilVon = new Int32Array(P.length / 3).fill(-1);
  for (let d = 0; d < tl.teil.length; d++) for (let e = 0; e < 3; e++) teilVon[ix[3 * d + e]] = tl.teil[d];
  const vol = new Float64Array(tl.anzahl), fl = new Float64Array(tl.anzahl);
  const beitrag = (k: number, a: number[], b: number[], c: number[]) => {
    vol[k] += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    fl[k] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  };
  const pkt = (v: number) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
  for (let d = 0; d < tl.teil.length; d++) beitrag(tl.teil[d], pkt(ix[3 * d]), pkt(ix[3 * d + 1]), pkt(ix[3 * d + 2]));
  const mitte = (r: number[]) => [0, 1, 2].map((k) => r.reduce((s, v) => s + P[3 * v + k], 0) / r.length);
  for (const r of schleifen) {
    const c = mitte(r), k = teilVon[r[0]];
    for (let i = 0; i < r.length; i++) beitrag(k, c, pkt(r[i]), pkt(r[(i + 1) % r.length]));
  }
  // mittlere Dicke = 2·V / Fläche = (vol/6)·2 / (fl/2) = 2·vol / (3·fl)
  const ohneDicke = new Set<number>();
  for (const r of schleifen) {
    const k = teilVon[r[0]];
    if (!(fl[k] > 0) || (2 * Math.abs(vol[k])) / (3 * fl[k]) <= FLACH_DICKE * diag) ohneDicke.add(k);
  }

  const pos: number[] = Array.from(P);
  const neu: number[] = [];
  let gefuellt = 0;
  for (const rueck of schleifen) {
    if (ohneDicke.has(teilVon[rueck[0]])) continue;
    const tri = rueck.length <= OHREN_MAX ? ohrenSchneiden(rueck, pos) : null;
    if (tri) neu.push(...tri);
    else {
      // Fächer um den Schwerpunkt (neuer Punkt)
      const c = pos.length / 3;
      pos.push(...mitte(rueck));
      for (let i = 0; i < rueck.length; i++) neu.push(c, rueck[i], rueck[(i + 1) % rueck.length]);
    }
    gefuellt++;
  }
  if (!neu.length) return { netz: null, schleifen: 0, dreiecke: 0, ohneDicke: ohneDicke.size };
  const indizes = new Uint32Array(n.indizes.length + neu.length);
  indizes.set(n.indizes);
  indizes.set(neu, n.indizes.length);
  return { netz: { positionen: Float32Array.from(pos), indizes }, schleifen: gefuellt, dreiecke: neu.length / 3, ohneDicke: ohneDicke.size };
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
  const p = n.positionen;
  const { vol, dick } = teilVolumen(p, ix, tl, diagonale(huelle(p)));
  const tiefe = tl.anzahl > 1 ? verschachtelung(p, ix, tl) : new Int32Array(1);
  const wenden = new Uint8Array(tl.anzahl);
  let teileGewendet = 0;
  // Teile ohne Dicke (offene Platte, Klinge) haben kein Vorzeichen: sie bleiben, wie sie sind
  for (let i = 0; i < tl.anzahl; i++)
    if (dick[i] && vol[i] < 0 === (tiefe[i] % 2 === 0)) {
      wenden[i] = 1;
      teileGewendet++;
    }
  if (teileGewendet)
    for (let d = 0; d < t; d++) if (wenden[tl.teil[d]]) [ix[3 * d + 1], ix[3 * d + 2]] = [ix[3 * d + 2], ix[3 * d + 1]];
  return { netz: { positionen: n.positionen, indizes: ix }, umgedreht, teileGewendet };
}

// Volumen (×6) je Teil, gemessen vom Mittelpunkt der Teilhülle aus: bei offenen Teilen hängt das Signiervolumen
// sonst davon ab, auf welcher Seite des Ursprungs sie liegen. `dick`: das Teil hat Dicke im Sinn von FLACH_DICKE
// (mittlere Dicke 2·|V| / Fläche); eine offene Platte oder Klinge hat keine, ihr Vorzeichen ist bedeutungslos.
function teilVolumen(p: Float32Array, ix: Uint32Array, tl: { teil: Uint32Array; anzahl: number }, diag: number): { vol: Float64Array; dick: Uint8Array } {
  const k = tl.anzahl, t = ix.length / 3;
  const min = new Float64Array(3 * k).fill(Infinity), max = new Float64Array(3 * k).fill(-Infinity);
  for (let d = 0; d < t; d++)
    for (let e = 0; e < 3; e++) {
      const v = 3 * ix[3 * d + e], c = 3 * tl.teil[d];
      for (let a = 0; a < 3; a++) {
        if (p[v + a] < min[c + a]) min[c + a] = p[v + a];
        if (p[v + a] > max[c + a]) max[c + a] = p[v + a];
      }
    }
  const vol = new Float64Array(k), fl = new Float64Array(k);
  for (let d = 0; d < t; d++) {
    const c = 3 * tl.teil[d];
    const m = [(min[c] + max[c]) / 2, (min[c + 1] + max[c + 1]) / 2, (min[c + 2] + max[c + 2]) / 2];
    const q = [0, 1, 2].map((e) => [0, 1, 2].map((a) => p[3 * ix[3 * d + e] + a] - m[a]));
    const [A, B, C] = q;
    vol[tl.teil[d]] += A[0] * (B[1] * C[2] - B[2] * C[1]) + A[1] * (B[2] * C[0] - B[0] * C[2]) + A[2] * (B[0] * C[1] - B[1] * C[0]);
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    fl[tl.teil[d]] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  const dick = new Uint8Array(k);
  for (let i = 0; i < k; i++) dick[i] = fl[i] > 0 && (2 * Math.abs(vol[i])) / (3 * fl[i]) > FLACH_DICKE * diag ? 1 : 0;
  return { vol, dick };
}

// Volumen nur der geschlossenen Teile (keine offene Kante). Eine offene Fläche umschließt nichts; ihr Signiervolumen
// hinge nur von ihrer Lage zum Ursprung ab und verfälschte den Wert im Bericht.
function geschlossenesVolumen(n: NetzDaten): number {
  const ix = n.indizes, p = n.positionen, t = ix.length / 3;
  const kt = kantenTabelle(ix), tl = teile(n);
  const offen = new Uint8Array(tl.anzahl);
  for (let d = 0; d < t; d++)
    for (let e = 0; e < 3; e++) if (kt.anzahl[kt.platz(ix[3 * d + e], ix[3 * d + ((e + 1) % 3)])] === 1) offen[tl.teil[d]] = 1;
  let v = 0;
  for (let d = 0; d < t; d++) {
    if (offen[tl.teil[d]]) continue;
    const a = 3 * ix[3 * d], b = 3 * ix[3 * d + 1], c = 3 * ix[3 * d + 2];
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

// Verschachtelungstiefe je Teil: in wie vielen anderen Teilen liegt es? Prüfpunkt = Schwerpunkt seines ersten
// Dreiecks, Strahl in eine „schiefe“ Richtung (trifft Kanten praktisch nie), Kreuzungen zählen (ungerade = innen).
// Nur gegen Teile, deren Hülle die eigene enthält – Scans mit vielen losen Brocken bleiben so schnell.
// Liegt der Prüfpunkt auf der Fläche des anderen Teils, sagt die Parität nichts (zwei deckungsgleiche Körper, anders
// trianguliert: sonst hielte jeder den anderen für seinen Hohlraum, und beide würden nach innen gewendet). Dann wird
// mit den Schwerpunkten weiterer Dreiecke des Teils gefragt (höchstens LAGE_VERSUCHE); liegen alle auf dem anderen Teil,
// ist es deckungsgleich und zählt nicht als „darin“.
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
  // Toleranz für „liegt auf der Fläche“: relativ zur Größe des Ganzen (Float32-Rauschen, keine echte Lage)
  let diag2 = 0;
  for (let i = 0; i < k; i++) diag2 = Math.max(diag2, (max[3 * i] - min[3 * i]) ** 2 + (max[3 * i + 1] - min[3 * i + 1]) ** 2 + (max[3 * i + 2] - min[3 * i + 2]) ** 2);
  const eps = 1e-6 * Math.sqrt(diag2);
  // Dreiecke je Teil erst bei Bedarf (nur wenn ein Prüfpunkt auf einem anderen Teil lag)
  let jeTeil: number[][] | null = null;
  const dreieckeVon = (i: number): number[] => {
    if (!jeTeil) {
      jeTeil = Array.from({ length: k }, () => []);
      for (let d = 0; d < t; d++) jeTeil[tl.teil[d]].push(d);
    }
    return jeTeil[i];
  };
  for (let i = 0; i < k; i++) {
    if (!kandidaten[i].length) continue;
    let offen = new Set(kandidaten[i]); // noch ohne Antwort
    for (let versuch = 0; offen.size && versuch < LAGE_VERSUCHE; versuch++) {
      let d0 = erstes[i];
      if (versuch > 0) {
        const l = dreieckeVon(i);
        if (versuch >= l.length) break;
        d0 = l[Math.floor((versuch * l.length) / LAGE_VERSUCHE)];
      }
      const q = [0, 0, 0];
      for (let e = 0; e < 3; e++) for (let a = 0; a < 3; a++) q[a] += p[3 * ix[3 * d0 + e] + a] / 3;
      const zaehler = new Map<number, number>([...offen].map((o) => [o, 0]));
      const darauf = new Set<number>();
      for (let d = 0; d < t; d++) {
        const c = tl.teil[d];
        const z = zaehler.get(c);
        if (z === undefined) continue;
        const a = 3 * ix[3 * d], b = 3 * ix[3 * d + 1], cc = 3 * ix[3 * d + 2];
        if (!darauf.has(c) && punktAufDreieck(q, p, a, b, cc, eps)) darauf.add(c);
        if (strahlTrifft(q, R, p, a, b, cc)) zaehler.set(c, z + 1);
      }
      const weiter = new Set<number>();
      for (const [o, z] of zaehler) {
        if (darauf.has(o)) weiter.add(o);
        else if (z % 2 === 1) tiefe[i]++;
      }
      offen = weiter;
    }
  }
  return tiefe;
}
const LAGE_VERSUCHE = 8;

// Liegt q (bis auf eps) auf dem Dreieck a, b, c (Positionen ab Index a, b, c in p)?
function punktAufDreieck(q: number[], p: Float32Array, a: number, b: number, c: number, eps: number): boolean {
  const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
  const w = [q[0] - p[a], q[1] - p[a + 1], q[2] - p[a + 2]];
  const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
  const nl = Math.hypot(nx, ny, nz);
  if (nl === 0 || Math.abs(w[0] * nx + w[1] * ny + w[2] * nz) / nl > eps) return false;
  // Baryzentrisch in der Ebene, mit kleinem Rand (Kanten des Dreiecks zählen mit)
  const d11 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2], d12 = e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2], d22 = e2[0] * e2[0] + e2[1] * e2[1] + e2[2] * e2[2];
  const w1 = w[0] * e1[0] + w[1] * e1[1] + w[2] * e1[2], w2 = w[0] * e2[0] + w[1] * e2[1] + w[2] * e2[2];
  const det = d11 * d22 - d12 * d12;
  if (det <= 0) return false;
  const u = (d22 * w1 - d12 * w2) / det, v = (d11 * w2 - d12 * w1) / det;
  const rand = eps / Math.sqrt(Math.max(d11, d22));
  return u >= -rand && v >= -rand && u + v <= 1 + rand;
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

// Kanten auftrennen: an einer Kante mit mehr als zwei Dreiecken (Teile, die sich nur entlang einer Kante berühren,
// eine Klinge ohne Dicke, Doppelflächen) die Dreiecke nach ihrem Winkel um die Kante ordnen und zu Paaren mit
// gegenläufiger Windung zusammenfassen; jedes Paar bekommt danach eigene Kantenpunkte. Ein Dreieck ohne passenden
// Partner bleibt allein (seine Kante wird offen). Punkte werden nur verdoppelt, nie verschoben – Form und Volumen
// bleiben gleich. Die Kopien sind bitgleich: ein späteres aufbereiten() schweißt sie wieder zusammen.
//
// Paare: Um die Kante a → b (Achse e) läuft ein Dreieck a → b „vorwärts“, sein Stoff liegt im Uhrzeigersinn (um e)
// hinter ihm, bei einem rückwärts laufenden davor. Im Gegenuhrzeigersinn umschließen also „rückwärts, dann vorwärts“
// ein Stück Stoff – diese Paare gehören zusammen, so trennen sich zwei Körper an ihrer gemeinsamen Kante. Bei gleichem
// Winkel (Doppelfläche) kommt vorwärts zuerst: der Spalt zwischen den beiden Flächen ist leer.
// Wo die Kante danach noch mehr als zwei Dreiecke hat (eine Innenwand ohne Dicke: das Paar „Wand + Außenfläche“ hängt
// über die geschlossene Außenhaut weiter zusammen), wird an dieser Kante andersherum gepaart.
// Getrennt wird je Punkt: die Dreiecke um einen Endpunkt einer solchen Kante zerfallen in Fächer (verbunden über Kanten
// mit genau zwei Dreiecken und über die Paare); jeder weitere Fächer bekommt eine Kopie des Punkts – so lösen sich auch
// Teile, die sich danach nur noch in diesem Punkt berührten.
//
// Warum eine Kante hängen blieb (Probe 2, Schulterstück 130: vier Dreiecke, zwei vorwärts, zwei rückwärts): Schuld ist
// die Winkelsortierung, nicht die Windungsregel und nicht die Ersatz-Paarung an sich. Dort kreuzen sich zwei Flächen an
// der Kante (wie ein X): im Umlauf liegen „vorwärts, vorwärts, rückwärts, rückwärts“. Benachbarte Paare nach Winkel
// verbinden je ein Dreieck der einen mit einem der anderen Fläche, und die Ersatz-Paarung (andersherum) liefert bei
// dieser Folge genau dieselben Paare. Jede Fläche schließt aber um beide Endpunkte zu einem Ring; mit den falschen Paaren
// hängen beide Ringe zusammen, alle vier Dreiecke behalten dieselben Punkte. (Die Winkelregel setzt voraus, dass sich
// die Flächen an der Kante nur berühren, nicht durchdringen.)
// Deshalb gibt es für Kanten, die in beiden Richtungen hängen, Paare über die Fläche selbst: von jedem Dreieck der Kante
// wird um den Endpunkt herumgegangen (über Kanten mit genau zwei Dreiecken), bis wieder ein Dreieck der Kante kommt –
// das ist sein Partner, wenn beide Endpunkte dasselbe sagen (oder ein Weg offen bzw. an einer anderen Mehrfachkante
// endet) und die Windung gegenläufig ist; sonst bleibt es allein. Diese Paarung geht immer auf: Um einen Endpunkt hat
// jedes Dreieck der Kante nur zwei Verbindungen (seine zweite Kante dort und sein Paar). Ein Paar, das der Weg um diesen
// Punkt fand, schließt mit dem Weg einen Ring aus genau zwei Dreiecken der Kante; ein Dreieck ohne Paar ist ein Ende
// eines Fächers, und ein Fächer hat höchstens zwei Enden. Drei Dreiecke mit denselben Punkten an beiden Enden müssten
// also an a über den Weg um b und an b über den Weg um a gepaart sein – das schließt sich aus. Kreuzende Flächen bleiben
// dabei ganz (nichts wird geöffnet); springt die Windung an der Kante, bleibt eine verdrehte Kante mit zwei Dreiecken.
export function kantenAuftrennen(n: NetzDaten): { netz: NetzDaten; kanten: number; punkte: number; uebrig: number; gedreht: number; flaeche: number } | null {
  const ix = n.indizes, p = n.positionen, t = ix.length / 3;
  const kt = kantenTabelle(ix);
  const mehr: number[] = [];
  for (const h of kt.belegt) if (kt.anzahl[h] > 2) mehr.push(h);
  if (!mehr.length) return null;
  const anKante = new Map<number, number[]>(mehr.map((h) => [h, []]));
  for (let d = 0; d < t; d++)
    for (let e = 0; e < 3; e++) anKante.get(kt.platz(ix[3 * d + e], ix[3 * d + ((e + 1) % 3)]))?.push(d);

  // Je Kante: Dreiecke nach Winkel um die Achse a → b, bei Gleichstand (bis WINKEL_GLEICH) vorwärts zuerst
  const umlauf = new Map<number, { d: number; vor: boolean }[]>();
  for (const h of mehr) {
    const a = kt.a[h], b = kt.b[h];
    let ex = p[3 * b] - p[3 * a], ey = p[3 * b + 1] - p[3 * a + 1], ez = p[3 * b + 2] - p[3 * a + 2];
    const el = Math.hypot(ex, ey, ez);
    (ex /= el), (ey /= el), (ez /= el);
    const hilf = Math.abs(ex) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = hilf[1] * ez - hilf[2] * ey, uy = hilf[2] * ex - hilf[0] * ez, uz = hilf[0] * ey - hilf[1] * ex;
    const ul = Math.hypot(ux, uy, uz);
    (ux /= ul), (uy /= ul), (uz /= ul);
    const vx = ey * uz - ez * uy, vy = ez * ux - ex * uz, vz = ex * uy - ey * ux; // e × u, also u × v = e
    const l = anKante.get(h)!.map((d) => {
      let k = 0;
      while (ix[3 * d + k] === a || ix[3 * d + k] === b) k++;
      const c = ix[3 * d + k];
      const vor = ix[3 * d + ((k + 1) % 3)] === a; // Folge c → a → b
      const wx = p[3 * c] - p[3 * a], wy = p[3 * c + 1] - p[3 * a + 1], wz = p[3 * c + 2] - p[3 * a + 2];
      return { d, vor, w: Math.atan2(wx * vx + wy * vy + wz * vz, wx * ux + wy * uy + wz * uz) };
    });
    umlauf.set(h, umlaufOrdnen(l));
  }

  // Paare je Kante: im Umlauf benachbart, erst „rückwärts, vorwärts“ (umgekehrt: „vorwärts, rückwärts“). Das
  // wiederholte Herausnehmen benachbarter Paare ist Klammerzuordnung auf einem Kreis: „Auf“ (rückwärts bzw. vorwärts) wartet
  // auf dem Stapel, „Zu“ nimmt das jüngste wartende. Ein zweiter Lauf schließt über den Anfang hinweg – linear statt
  // quadratisch, mit denselben Paaren (das Herausnehmen ist reihenfolgeunabhängig).
  const paaren = (h: number, umgekehrt: boolean): Map<number, number> => paarenListe(umlauf.get(h)!, umgekehrt);
  const paarenListe = (l: { d: number; vor: boolean }[], umgekehrt: boolean): Map<number, number> => {
    const partner = new Map<number, number>();
    const stapel: number[] = [], offenZu: number[] = [];
    for (let i = 0; i < l.length; i++) {
      if (l[i].vor === umgekehrt) stapel.push(i);
      else if (stapel.length) {
        const j = stapel.pop()!;
        partner.set(l[j].d, l[i].d).set(l[i].d, l[j].d);
      } else offenZu.push(i);
    }
    // Über den Anfang: die übrigen „Zu“ liegen alle vor den übrigen „Auf“
    for (const i of offenZu) {
      if (!stapel.length) break;
      const j = stapel.pop()!;
      partner.set(l[j].d, l[i].d).set(l[i].d, l[j].d);
    }
    return partner;
  };

  // Dreiecke je betroffenem Punkt
  const umPunkt = new Map<number, number[]>();
  for (const h of mehr) for (const v of [kt.a[h], kt.b[h]]) umPunkt.set(v, []);
  for (let d = 0; d < t; d++) for (let e = 0; e < 3; e++) umPunkt.get(ix[3 * d + e])?.push(d);

  // Partner über die Fläche: von Dreieck d der Kante h um den Endpunkt v herum (über Kanten mit genau zwei Dreiecken),
  // bis wieder ein Dreieck der Kante kommt; endet der Weg offen oder an einer anderen Mehrfachkante: keiner
  const herum = (h: number, aufKante: Set<number>, v: number, d: number): number | undefined => {
    let cur = d, kam = v === kt.a[h] ? kt.b[h] : kt.a[h];
    for (let schritt = umPunkt.get(v)!.length; schritt > 0; schritt--) {
      let x = -1;
      for (let e = 0; e < 3; e++) if (ix[3 * cur + e] !== v && ix[3 * cur + e] !== kam) x = ix[3 * cur + e];
      if (x < 0) return undefined;
      const hx = kt.platz(v, x);
      if (kt.anzahl[hx] !== 2) return undefined;
      const weiter = kt.t1[hx] === cur ? kt.t2[hx] : kt.t1[hx];
      if (aufKante.has(weiter)) return weiter === d ? undefined : weiter;
      kam = x;
      cur = weiter;
    }
    return undefined;
  };
  const flaechenPaare = (h: number): Map<number, number> => {
    const vor = new Map(umlauf.get(h)!.map((x) => [x.d, x.vor]));
    const aufKante = new Set(anKante.get(h)!);
    const wahl = (d: number): number | undefined => {
      const x = herum(h, aufKante, kt.a[h], d), y = herum(h, aufKante, kt.b[h], d);
      if (x !== undefined && y !== undefined && x !== y) return undefined; // die Endpunkte widersprechen sich
      const w = x ?? y;
      return w !== undefined && vor.get(w) !== vor.get(d) ? w : undefined; // nur gegenläufig
    };
    const partner = new Map<number, number>();
    for (const d of anKante.get(h)!) {
      const w = wahl(d);
      if (w !== undefined && !partner.has(d) && !partner.has(w) && wahl(w) === d) partner.set(d, w).set(w, d);
    }
    return partner;
  };

  const trennen = (paare: Map<number, Map<number, number>>) => {
    const neu = new Uint32Array(ix);
    const pos: number[] = [], herkunft: number[] = []; // je Kopie der Eingabepunkt
    let naechster = p.length / 3;
    for (const [v, l] of umPunkt) {
      // Union-Find über die Plätze in l (Pfadkompression und Rang: auch große Fächer bleiben linear)
      const platzVon = new Map<number, number>();
      l.forEach((d, i) => platzVon.set(d, i));
      const eltern = Int32Array.from(l, (_, i) => i), rang = new Uint8Array(l.length);
      const wurzel = (i: number): number => {
        let r = i;
        while (eltern[r] !== r) r = eltern[r];
        while (eltern[i] !== r) {
          const weiter = eltern[i];
          eltern[i] = r;
          i = weiter;
        }
        return r;
      };
      const vereinen = (x: number, y: number) => {
        let rx = wurzel(x), ry = wurzel(y);
        if (rx === ry) return;
        if (rang[rx] < rang[ry]) [rx, ry] = [ry, rx];
        eltern[ry] = rx;
        if (rang[rx] === rang[ry]) rang[rx]++;
      };
      for (let i = 0; i < l.length; i++) {
        const d = l[i];
        for (let e = 0; e < 3; e++) {
          const x = ix[3 * d + e];
          if (x === v) continue;
          const h = kt.platz(v, x);
          const o = kt.anzahl[h] === 2 ? (kt.t1[h] === d ? kt.t2[h] : kt.t1[h]) : kt.anzahl[h] > 2 ? paare.get(h)?.get(d) : undefined;
          const j = o === undefined ? undefined : platzVon.get(o);
          if (j !== undefined) vereinen(i, j);
        }
      }
      // Der Fächer mit dem kleinsten Dreieck behält den Punkt, jeder weitere bekommt eine Kopie
      const kopie = new Map<number, number>();
      const erste = wurzel(0);
      for (let i = 0; i < l.length; i++) {
        const d = l[i], r = wurzel(i);
        if (r === erste) continue;
        let w = kopie.get(r);
        if (w === undefined) {
          kopie.set(r, (w = naechster++));
          pos.push(p[3 * v], p[3 * v + 1], p[3 * v + 2]);
          herkunft.push(v);
        }
        for (let e = 0; e < 3; e++) if (neu[3 * d + e] === v) neu[3 * d + e] = w;
      }
    }
    // Kanten, an denen danach noch mehr als zwei Dreiecke dieselben Punkte teilen
    const haengt: number[] = [];
    for (const h of mehr) {
      const zahl = new Map<string, number>();
      for (const d of anKante.get(h)!) {
        const ends: number[] = [];
        for (let e = 0; e < 3; e++) if (ix[3 * d + e] === kt.a[h] || ix[3 * d + e] === kt.b[h]) ends.push(neu[3 * d + e]);
        const s = ends.sort((x, y) => x - y).join(",");
        zahl.set(s, (zahl.get(s) ?? 0) + 1);
      }
      if ([...zahl.values()].some((z) => z > 2)) haengt.push(h);
    }
    return { neu, pos, herkunft, haengt };
  };

  const umgekehrt = new Set<number>();
  let ergebnis!: ReturnType<typeof trennen>;
  for (let runde = 0; runde < 3; runde++) {
    ergebnis = trennen(new Map(mehr.map((h) => [h, paaren(h, umgekehrt.has(h))])));
    const neuDrehen = ergebnis.haengt.filter((h) => !umgekehrt.has(h));
    if (!neuDrehen.length) break;
    for (const h of neuDrehen) umgekehrt.add(h);
  }
  // Hängt eine Kante in beiden Richtungen: Paare über die Fläche (siehe oben). Hängt danach eine andere Kante (ihre
  // Fächer hängen über die neuen Paare zusammen), bekommt auch sie Paare über die Fläche – die Menge wächst, also endet es
  const ueberFlaeche = new Map<number, Map<number, number>>();
  while (ergebnis.haengt.some((h) => !ueberFlaeche.has(h))) {
    for (const h of ergebnis.haengt) if (!ueberFlaeche.has(h)) ueberFlaeche.set(h, flaechenPaare(h));
    ergebnis = trennen(new Map(mehr.map((h) => [h, ueberFlaeche.get(h) ?? paaren(h, umgekehrt.has(h))])));
  }
  // Nachziehen: Paare über die Fläche lassen ein Dreieck allein, wenn der Weg um einen Endpunkt an einer anderen
  // Mehrfachkante endet – bei zwei gleichen Körpern übereinander ist jede Kante eine Mehrfachkante, dann bliebe jedes
  // Dreieck allein und jede Kante offen, obwohl beide Körper geschlossen sind. Die Übrigen an solchen Kanten werden
  // deshalb nachgepaart, nur gegenläufig und nur untereinander, Kante für Kante: erst Dreiecke derselben Gruppe (sie
  // hängen über Kanten mit genau zwei Dreiecken oder über Paare zusammen – dieselbe Fläche), dann die übrigen nach Winkel;
  // das in zwei Stufen (Winkel wie oben, dann andersherum). Ein Paar mehr öffnet nie etwas (es verbindet nur),
  // kann aber Fächer so verbinden, dass eine Kante wieder hängt: Dann werden die Nachträge dieser Stufe an Kanten mit
  // einem Endpunkt der hängenden Kante zurückgenommen (nur dort wirken sie) und neu getrennt, bis nichts mehr hängt.
  // Was danach allein bleibt, wird offen – gemessen an Zufallssummen gleich orientierter, sich durchdringender
  // Tetraeder (netz-kanten-test.ts, Fall 14) wird so nur noch selten etwas geöffnet (40 statt 1 144 von 3 899).
  const nachtrag = new Map<number, Map<number, number>>();
  const gruppe = Int32Array.from({ length: t }, (_, i) => i);
  const wurzel = (i: number): number => {
    while (gruppe[i] !== i) i = gruppe[i] = gruppe[gruppe[i]];
    return i;
  };
  const vereinen = (x: number, y: number) => void (gruppe[wurzel(x)] = wurzel(y));
  for (const andersherum of [false, true]) {
    if (!ueberFlaeche.size || ergebnis.haengt.length) break;
    // Gruppen aus dem festen Stand (Vorschläge einer zurückgenommenen Stufe zählen nicht mehr)
    for (let i = 0; i < t; i++) gruppe[i] = i;
    for (const h of kt.belegt) if (kt.anzahl[h] === 2) vereinen(kt.t1[h], kt.t2[h]);
    for (const h of mehr) for (const [x, y] of [...(ueberFlaeche.get(h) ?? paaren(h, umgekehrt.has(h))), ...(nachtrag.get(h) ?? [])]) vereinen(x, y);
    const neu = new Map<number, Map<number, number>>();
    for (const [h, fp] of ueberFlaeche) {
      const schon = nachtrag.get(h);
      const frei = umlauf.get(h)!.filter((x) => !fp.has(x.d) && !schon?.has(x.d));
      if (frei.length < 2) continue;
      // Die Paare zählen sofort für die Gruppen der nächsten Kanten – so passen sie reihum zusammen (bei zwei gleichen
      // Körpern: einmal willkürlich gewählt, folgen die übrigen Kanten derselben Zuordnung)
      const z = new Map<number, number>();
      const rueck = new Map<number, number[]>();
      for (const x of frei) if (!x.vor) (rueck.get(wurzel(x.d)) ?? rueck.set(wurzel(x.d), []).get(wurzel(x.d))!).push(x.d);
      for (const x of frei) {
        const y = x.vor ? rueck.get(wurzel(x.d))?.pop() : undefined;
        if (y !== undefined) z.set(x.d, y).set(y, x.d);
      }
      for (const [x, y] of paarenListe(frei.filter((x) => !z.has(x.d)), andersherum)) z.set(x, y);
      for (const [x, y] of z) vereinen(x, y);
      if (z.size) neu.set(h, z);
    }
    while (neu.size) {
      const versuch = trennen(new Map(mehr.map((h) => [h, ueberFlaeche.has(h) ? new Map([...ueberFlaeche.get(h)!, ...(nachtrag.get(h) ?? []), ...(neu.get(h) ?? [])]) : paaren(h, umgekehrt.has(h))])));
      if (!versuch.haengt.length) {
        ergebnis = versuch;
        for (const [h, z] of neu) nachtrag.set(h, new Map([...(nachtrag.get(h) ?? []), ...z]));
        break;
      }
      const ende = new Set(versuch.haengt.flatMap((h) => [kt.a[h], kt.b[h]]));
      const vorher = neu.size;
      for (const h of [...neu.keys()]) if (ende.has(kt.a[h]) || ende.has(kt.b[h])) neu.delete(h);
      if (neu.size === vorher) break; // kann nicht vorkommen (siehe oben) – sicherheitshalber ohne diese Nachträge weiter
    }
  }
  // Was danach noch allein blieb, ist offen – meist liegt das Gegenstück (ebenfalls allein) an derselben Kante: wieder
  // zusammenlegen, wo das nichts verschlechtert (siehe geoeffneteSchliessen). Ein geschlossener Eingang bleibt so
  // geschlossen (Druckfertig verdickte ihn sonst als offene Fläche, ohne innen/außen).
  let { pos } = ergebnis;
  const np = p.length / 3;
  if (!ergebnis.haengt.length) {
    let offenVorher = 0;
    for (const h of kt.belegt) if (kt.anzahl[h] === 1) offenVorher++;
    const herkunft = ergebnis.herkunft;
    if (geoeffneteSchliessen(ergebnis.neu, (v) => (v < np ? v : herkunft[v - np]), offenVorher, SCHLIESSEN_VERSUCHE) > 0) {
      // Kopien, die kein Dreieck mehr benutzt, entfallen (die übrigen rücken nach)
      const benutzt = new Uint8Array(pos.length / 3);
      for (const v of ergebnis.neu) if (v >= np) benutzt[v - np] = 1;
      const neuNr = new Int32Array(pos.length / 3);
      const rest: number[] = [];
      for (let i = 0; i < benutzt.length; i++) {
        neuNr[i] = np + rest.length / 3;
        if (benutzt[i]) rest.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      }
      for (let i = 0; i < ergebnis.neu.length; i++) if (ergebnis.neu[i] >= np) ergebnis.neu[i] = neuNr[ergebnis.neu[i] - np];
      pos = rest;
    }
  }
  const positionen = new Float32Array(p.length + pos.length);
  positionen.set(p);
  positionen.set(pos, p.length);
  return {
    netz: { positionen, indizes: ergebnis.neu },
    kanten: mehr.length - ergebnis.haengt.length,
    punkte: pos.length / 3,
    uebrig: ergebnis.haengt.length,
    gedreht: umgekehrt.size, // Kanten, an denen die erste Paarung hing und andersherum gepaart wurde
    flaeche: [...ueberFlaeche.keys()].filter((h) => !ergebnis.haengt.includes(h)).length, // davon über die Fläche gepaart
  };
}

const SCHLIESSEN_VERSUCHE = 100_000; // Obergrenze der Paarproben beim Wiederschließen (je Probe nur die Dreiecke an vier Punkten)

// Geöffnete Kanten wieder schließen (nach kantenAuftrennen): Was das Nachziehen allein ließ, hat an derselben Lage meist
// ein Gegenstück, das ebenfalls allein blieb – zwei offene Kanten gegenläufig zwischen Kopien derselben Eingabepunkte.
// Die Kopien werden wieder vereint, wenn das an den betroffenen Kanten nichts verschlechtert: keine Kante mit mehr als
// zwei Dreiecken, keine verdrehte mehr, kein entartetes Dreieck, und weniger offene Kanten. Nur Kopien aus diesem
// Auftrennen (dieselbe Eingabe-Nummer) – vorhandene getrennte Punkte bleiben, wie sie sind.
function geoeffneteSchliessen(neu: Uint32Array, quelle: (v: number) => number, offenVorher: number, grenze: number): number {
  // Runde um Runde (eine Vereinigung kann ein weiteres Paar erst passend machen), bis nichts mehr dazukommt
  let summe = 0;
  for (let runde = 0; runde < 16 && grenze > 0; runde++) {
    const r = schliessenRunde(neu, quelle, offenVorher, grenze);
    summe += r.geschlossen;
    grenze -= r.versuche;
    if (!r.geschlossen) break;
  }
  return summe;
}
function schliessenRunde(neu: Uint32Array, quelle: (v: number) => number, offenVorher: number, grenze: number): { geschlossen: number; versuche: number } {
  const t = neu.length / 3;
  const kt = kantenTabelle(neu);
  let offen = 0;
  for (const h of kt.belegt) if (kt.anzahl[h] === 1) offen++;
  if (offen <= offenVorher) return { geschlossen: 0, versuche: 0 };
  // Offene Kanten (wie das Dreieck sie läuft) nach Eingabe-Nummern, Dreiecke je Punkt an offenen Kanten
  const kanten: [number, number][] = [];
  const nachSchluessel = new Map<string, [number, number][]>();
  const um = new Map<number, number[]>();
  for (const h of kt.belegt) {
    if (kt.anzahl[h] !== 1) continue;
    const [u, v] = kt.vorwaerts[h] ? [kt.a[h], kt.b[h]] : [kt.b[h], kt.a[h]];
    kanten.push([u, v]);
    const s = `${quelle(u)},${quelle(v)}`;
    (nachSchluessel.get(s) ?? nachSchluessel.set(s, []).get(s)!).push([u, v]);
    um.set(u, []).set(v, []);
  }
  for (let d = 0; d < t; d++) for (let e = 0; e < 3; e++) um.get(neu[3 * d + e])?.push(d);
  // Kanten-Bilanz der Dreiecke `ds` an den Punkten `an` (Indizes aus `ix`): offen, mehr als zwei, verdreht, entartet
  const bilanz = (ds: Iterable<number>, ix: (d: number, e: number) => number, an: Set<number>) => {
    const z = new Map<string, { n: number; vor: number }>();
    let entartet = false;
    for (const d of ds) {
      const a = ix(d, 0), b = ix(d, 1), c = ix(d, 2);
      if (a === b || b === c || a === c) entartet = true;
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        if (!an.has(p) && !an.has(q)) continue;
        const s = p < q ? `${p},${q}` : `${q},${p}`;
        const x = z.get(s) ?? z.set(s, { n: 0, vor: 0 }).get(s)!;
        x.n++;
        x.vor += p < q ? 1 : -1;
      }
    }
    let o = 0, m = 0, f = 0;
    for (const x of z.values()) {
      if (x.n === 1) o++;
      else if (x.n > 2) m++;
      else if (x.vor !== 0) f++;
    }
    return { o, m, f, entartet };
  };
  let geschlossen = 0, versuche = 0;
  for (const [u, v] of kanten) {
    for (const [v2, u2] of nachSchluessel.get(`${quelle(v)},${quelle(u)}`) ?? []) {
      if (++versuche > grenze) return { geschlossen, versuche };
      if (u2 === u && v2 === v) continue;
      const ziel = new Map<number, number>();
      if (u2 !== u) ziel.set(u2, u);
      if (v2 !== v) ziel.set(v2, v);
      const ds = new Set<number>();
      for (const p of [u, v, u2, v2]) for (const d of um.get(p) ?? []) ds.add(d);
      const alle = new Set([u, v, u2, v2]);
      const vorher = bilanz(ds, (d, e) => neu[3 * d + e], alle);
      const nachher = bilanz(ds, (d, e) => ziel.get(neu[3 * d + e]) ?? neu[3 * d + e], new Set([u, v]));
      if (nachher.entartet || nachher.m > 0 || nachher.f > vorher.f || nachher.o >= vorher.o) continue;
      for (const d of ds) for (let e = 0; e < 3; e++) neu[3 * d + e] = ziel.get(neu[3 * d + e]) ?? neu[3 * d + e];
      for (const [von, nach] of ziel) {
        um.set(nach, [...new Set([...(um.get(nach) ?? []), ...(um.get(von) ?? [])])]);
        um.delete(von);
      }
      geschlossen++;
      break;
    }
  }
  return { geschlossen, versuche };
}

export const WINKEL_GLEICH = 1e-6; // rad: Flächen, deren Winkel um die Kante so nah beieinander liegen, gelten als gleich
/** Dreiecke um eine Kante nach Winkel ordnen; Winkel, die bis auf WINKEL_GLEICH übereinstimmen (Doppelfläche, anders
 *  trianguliert oder mit Rundungsrauschen), bilden eine Gruppe, darin vorwärts zuerst. Gruppen hängen über Ketten
 *  zusammen; die Gruppe über ±π (Anfang und Ende des Kreises) wird an den Anfang gedreht. */
export function umlaufOrdnen<T extends { w: number; vor: boolean }>(l: T[]): T[] {
  const s = l.slice().sort((x, y) => x.w - y.w);
  const k = s.length;
  if (k < 2) return s;
  // Gruppengrenzen: zwischen i − 1 und i liegt mehr als die Toleranz
  const grenze = s.map((x, i) => i > 0 && x.w - s[i - 1].w > WINKEL_GLEICH);
  // Über ±π hinweg: hängt die letzte Gruppe an der ersten, beginnt der Kreis bei der letzten Gruppengrenze
  let start = 0;
  if (s[0].w + 2 * Math.PI - s[k - 1].w <= WINKEL_GLEICH) {
    start = grenze.lastIndexOf(true);
    if (start < 0) start = 0; // alle in einer Gruppe
  }
  const r = [...s.slice(start), ...s.slice(0, start)];
  const g = [...grenze.slice(start), ...grenze.slice(0, start)];
  const aus: T[] = [];
  for (let i = 0; i < k; ) {
    let j = i + 1;
    while (j < k && !g[j]) j++;
    const gruppe = r.slice(i, j);
    aus.push(...gruppe.filter((x) => x.vor), ...gruppe.filter((x) => !x.vor));
    i = j;
  }
  return aus;
}
