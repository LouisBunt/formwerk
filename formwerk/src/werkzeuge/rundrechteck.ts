// Rundrechteck (Plan „Ideen 1–10“ §2.1 G5, F04 Helfer „RQ/FU/RU“; Paket W1-6): Rechteck mit gerundeten Ecken.
// Im Kern exakt: vier Strecken und vier Viertelbögen (kurve linie/bogen3) → regionen → hochziehen. Das spart gegenüber
// F04-RQ („quader + rundung der senkrechten Kanten“) die Rundung (~178 KB WASM je Prisma) und den info-Umweg für die
// Kanten-Tags, und das Volumen bleibt analytisch: (B·T − (4 − π)·r²)·H.
// FU/RU (F04): Fase bzw. Rundung aller Kanten, die in einer Ebene liegen (Kanten-Tags aus `info`). Überstandsregel:
// eine Fase s nur auf Prismen, deren Seitenflächen mindestens s + 0,5 hoch sind – sonst lehnt der Kern ab.
// Koordinaten: (u, v) in der Ebene (u längs xRichtung, v längs normale × xRichtung), Höhe längs der Normale.
// Handles: jedes neue Handle geht sofort an `belegen`; Kurven und Regionen stehen in `zwischen` (sicherFreigeben, G5).

import { type Ebene, type Handle, type Info, KernFehler, type KernV2, type KoerperErgebnis, type KurvenDef, type Tag } from "../kern2/protokoll.ts";
import { ausEbene, einheit, kreuz, laenge, mal, minus, punkt } from "./mathe.ts";

export type P2 = [number, number];
export interface Rundrechteck {
  mitte: P2; // (u, v) der Mitte in der Ebene
  breite: number; // längs u
  tiefe: number; // längs v
  radius: number; // Eckradius, 0 … min(breite, tiefe)/2
}
export interface RundquaderDef extends Rundrechteck {
  ebene: Ebene; // Grundfläche; Höhe längs der Normale
  hoehe: number; // ≠ 0, negativ = gegen die Normale
}

const TOL = 1e-9;
const fehler = (text: string) => new KernFehler({ code: "ungueltige_eingabe", text });

// Grund, warum das Rundrechteck nicht geht – oder null
export function rundrechteckPruefen(r: Rundrechteck): string | null {
  if (![r.breite, r.tiefe, r.radius, ...r.mitte].every(Number.isFinite)) return "Rundrechteck: Maße müssen endliche Zahlen sein";
  if (!(r.breite > 0 && r.tiefe > 0)) return "Rundrechteck: Breite und Tiefe müssen größer als 0 sein";
  if (r.radius < 0) return "Rundrechteck: der Eckradius darf nicht negativ sein";
  const halb = Math.min(r.breite, r.tiefe) / 2;
  if (r.radius > halb * (1 + TOL)) return `Rundrechteck: Eckradius ${r.radius} ist größer als die halbe kürzere Seite (${halb})`;
  return null;
}

// Fläche und Umfang, exakt
export const rundrechteckFlaeche = (r: Pick<Rundrechteck, "breite" | "tiefe" | "radius">) => r.breite * r.tiefe - (4 - Math.PI) * r.radius * r.radius;
export const rundrechteckUmfang = (r: Pick<Rundrechteck, "breite" | "tiefe" | "radius">) => 2 * (r.breite + r.tiefe) - (8 - 2 * Math.PI) * r.radius;

export type Stueck = { art: "linie"; a: P2; b: P2 } | { art: "bogen"; a: P2; m: P2; b: P2 };

// Kontur gegen den Uhrzeigersinn, Start unten links nach der Rundung: Strecke, Bogen, Strecke … Strecken der Länge 0
// (Radius = halbe Seite) fallen weg; die Endpunkte der Bögen sind exakt die der Strecken (geschlossen ohne Lücke).
export function rundrechteckStuecke(r: Rundrechteck): Stueck[] {
  const g = rundrechteckPruefen(r);
  if (g) throw fehler(g);
  const [cx, cy] = r.mitte;
  const rad = Math.min(r.radius, Math.min(r.breite, r.tiefe) / 2);
  const x0 = cx - r.breite / 2, x1 = cx + r.breite / 2, y0 = cy - r.tiefe / 2, y1 = cy + r.tiefe / 2;
  const xa = x0 + rad, xb = x1 - rad, ya = y0 + rad, yb = y1 - rad; // Mittelpunkte der Eckbögen
  const s = Math.SQRT1_2 * rad;
  const aus: Stueck[] = [];
  const linie = (a: P2, b: P2) => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > TOL) aus.push({ art: "linie", a, b });
  };
  const bogen = (a: P2, m: P2, b: P2) => aus.push({ art: "bogen", a, m, b });
  linie([xa, y0], [xb, y0]);
  if (rad > 0) bogen([xb, y0], [xb + s, ya - s], [x1, ya]);
  linie([x1, ya], [x1, yb]);
  if (rad > 0) bogen([x1, yb], [xb + s, yb + s], [xb, y1]);
  linie([xb, y1], [xa, y1]);
  if (rad > 0) bogen([xa, y1], [xa - s, yb + s], [x0, yb]);
  linie([x0, yb], [x0, ya]);
  if (rad > 0) bogen([x0, ya], [xa - s, ya - s], [xa, y0]);
  return aus;
}

// Vieleck der Kontur gegen den Uhrzeigersinn (Vorschau, Kontur2D): je Ecke `teile` Sehnen; ohne Radius die 4 Ecken
export function rundrechteckPunkte(r: Rundrechteck, teile = 8): P2[] {
  const g = rundrechteckPruefen(r);
  if (g) throw fehler(g);
  const [cx, cy] = r.mitte;
  const rad = Math.min(r.radius, Math.min(r.breite, r.tiefe) / 2);
  const hx = r.breite / 2 - rad, hy = r.tiefe / 2 - rad;
  const ecken: [number, number, number][] = [[cx + hx, cy - hy, -Math.PI / 2], [cx + hx, cy + hy, 0], [cx - hx, cy + hy, Math.PI / 2], [cx - hx, cy - hy, Math.PI]];
  const aus: P2[] = [];
  const dazu = (p: P2) => {
    const l = aus.at(-1);
    if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > TOL) aus.push(p);
  };
  for (const [mx, my, w0] of ecken) {
    if (rad <= TOL) dazu([mx, my]);
    else for (let i = 0; i <= teile; i++) dazu([mx + rad * Math.cos(w0 + (i / teile) * (Math.PI / 2)), my + rad * Math.sin(w0 + (i / teile) * (Math.PI / 2))]);
  }
  if (aus.length > 1 && Math.hypot(aus[0][0] - aus.at(-1)![0], aus[0][1] - aus.at(-1)![1]) <= TOL) aus.pop();
  return aus;
}

// Kern-Kurven in der Ebene: ohne Radius eine geschlossene Polylinie, als Vollkreis ein Kreis, sonst Strecken + Bögen
export function rundrechteckKurven(e: Ebene, r: Rundrechteck): KurvenDef[] {
  const n = einheit(e.normale);
  const x = einheit(minus(e.xRichtung, mal(n, punkt(e.xRichtung, n))));
  const eb: Ebene = { ursprung: e.ursprung, normale: n, xRichtung: x };
  const p = (q: P2) => ausEbene(eb, q[0], q[1]);
  const st = rundrechteckStuecke(r);
  if (r.radius <= TOL) return [{ art: "polylinie", punkte: st.map((s) => p(s.a)), geschlossen: true }];
  if (st.every((s) => s.art === "bogen")) return [{ art: "kreis", mitte: p(r.mitte), normale: n, radius: r.radius }];
  return st.map((s): KurvenDef => (s.art === "linie" ? { art: "linie", a: p(s.a), b: p(s.b) } : { art: "bogen3", a: p(s.a), m: p(s.m), b: p(s.b) }));
}

export interface RundBau {
  signal?: AbortSignal;
  belegen?: (h: Handle) => void;
}

// Rundquader: Rundrechteck in der Ebene, längs der Normale um `hoehe` hochgezogen. Ein Körper, Volumen
// rundrechteckFlaeche · |hoehe|.
export async function rundquaderBauen(kern: KernV2, w: RundquaderDef, o: RundBau = {}): Promise<{ handle: Handle; zwischen: Handle[] }> {
  if (!Number.isFinite(w.hoehe) || Math.abs(w.hoehe) < 1e-6) throw fehler("Rundquader: die Höhe darf nicht 0 sein");
  if (!(laenge(w.ebene.normale) > 0.5 && laenge(kreuz(w.ebene.normale, w.ebene.xRichtung)) > 1e-6)) throw fehler("Rundquader: die Ebene braucht Normale und X-Richtung");
  const opt = { signal: o.signal };
  const zwischen: Handle[] = [];
  const neu = (h: Handle) => {
    o.belegen?.(h);
    return h;
  };
  const kurven: Handle[] = [];
  const defs = rundrechteckKurven(w.ebene, w);
  for (const def of defs) {
    const h = neu((await kern.anfrage("kurve", { def }, opt)).kurve);
    kurven.push(h);
    zwischen.push(h);
  }
  let profil = kurven[0];
  // Eine geschlossene Polylinie zieht der Kern direkt hoch; ein Kreis ist nur eine Kante (kein Draht) – Bögen und
  // Kreis gehen darum über regionen
  if (defs[0].art !== "polylinie") {
    const n = einheit(w.ebene.normale);
    const ebene = { ursprung: w.ebene.ursprung, normale: n, xRichtung: einheit(minus(w.ebene.xRichtung, mal(n, punkt(w.ebene.xRichtung, n)))) };
    const r = (await kern.anfrage("regionen", { ebene, kurven }, opt)).regionen;
    for (const h of r) zwischen.push(neu(h));
    if (r.length !== 1) throw new KernFehler({ code: "geometrie_fehlgeschlagen", text: `Rundrechteck ergab ${r.length} Bereiche statt einem` });
    profil = r[0];
  }
  const k = await kern.anfrage("hochziehen", { profil, hoehe: w.hoehe, richtung: einheit(w.ebene.normale) }, opt);
  return { handle: neu(k.koerper), zwischen };
}

// ── FU/RU (F04): Fase bzw. Rundung der Kanten in einer Ebene ────────────────────────────────────────────────

// Überstandsregel (F04): eine Fase s nur, wenn die Seitenfläche mindestens s + 0,5 hoch ist
export const UEBERSTANDSREGEL = 0.5;
export const faseErlaubt = (seitenHoehe: number, fase: number) => seitenHoehe >= fase + UEBERSTANDSREGEL - 1e-9;

// Kanten-Tags, die ganz in der Ebene liegen (Anfang, Mitte und Ende im Abstand `hoehe` längs der Normale)
export function kantenInEbene(info: Pick<Info, "kanten">, e: Pick<Ebene, "ursprung" | "normale">, hoehe = 0, tol = 1e-6): Tag[] {
  const n = einheit(e.normale);
  const ab = (p: [number, number, number]) => punkt(minus(p, e.ursprung), n) - hoehe;
  return info.kanten.filter((k) => Math.abs(ab(k.a)) <= tol && Math.abs(ab(k.b)) <= tol && Math.abs(ab(k.mitte)) <= tol).map((k) => k.tag);
}

export interface EbenenKante extends RundBau {
  ebene: Pick<Ebene, "ursprung" | "normale">;
  hoehe?: number; // Abstand der Kantenebene längs der Normale
  seitenHoehe?: number; // Höhe der Seitenflächen (Überstandsregel prüfen, nur Fase)
}

async function inEbene(kern: KernV2, koerper: Handle, o: EbenenKante): Promise<Tag[]> {
  const kanten = kantenInEbene(await kern.anfrage("info", { handle: koerper }, { signal: o.signal }), o.ebene, o.hoehe ?? 0);
  if (!kanten.length) throw fehler("Keine Kanten in dieser Ebene");
  return kanten;
}

// FU: alle Kanten der Ebene um `breite` fasen
export async function ebenenFase(kern: KernV2, koerper: Handle, breite: number, o: EbenenKante): Promise<KoerperErgebnis> {
  if (o.seitenHoehe !== undefined && !faseErlaubt(o.seitenHoehe, breite))
    throw fehler(`Die Fase passt nicht: Seitenfläche ${o.seitenHoehe} mm < Fase ${breite} + ${UEBERSTANDSREGEL} mm (Überstandsregel)`);
  const kanten = await inEbene(kern, koerper, o);
  const r = await kern.anfrage("fase", { koerper, kanten, breite }, { signal: o.signal });
  o.belegen?.(r.koerper);
  return r;
}

// RU: alle Kanten der Ebene mit `radius` runden
export async function ebenenRundung(kern: KernV2, koerper: Handle, radius: number, o: EbenenKante): Promise<KoerperErgebnis> {
  const kanten = await inEbene(kern, koerper, o);
  const r = await kern.anfrage("rundung", { koerper, kanten, radius }, { signal: o.signal });
  o.belegen?.(r.koerper);
  return r;
}
