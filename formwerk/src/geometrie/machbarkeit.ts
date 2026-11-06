// Machbarkeit in 2D (Plan „Ideen 1–10“ §2.1 G9b und §3.2, Paket W2-3; Verfahren aus F8 Endfassung §4.4
// „eckentolerant“) – rein, ohne Kern. Prüft, ob schmale Stellen einer Kontur druckbar sind, GETRENNT nach Art:
//   Steg  = erhabenes Material (Einleger, erhabene Schrift, Wand um eine Tasche) gegen stegMin (0,4 – Arachne-Grenze
//           einer 0,4er-Düse): zu schmal = HART („nicht machbar“) – das Material fällt weg oder reißt.
//   Spalt = Luft, die offen bleiben soll (Gravur, Taschenfuge, Schlitz) gegen spaltMin (0,4): zu schmal = WARNUNG –
//           der Spalt schließt sich, das Teil bleibt aber druckbar.
// Dazu weich: Steg unter 2 Bahnen (minWand 0,9 = 2 Linien), Kleinteile (Fläche < 4 mm² oder Innenkreis Ø < 2 mm),
// spitze Ecken. Seit F13 (0.8.6) feste Grenzen aus daten/startwerte.ts (STARTWERTE.grenze), kein Druckerprofil.
//
// Eckentolerant (F8 §4.4, Gutachten Fund 2): Mit r = b/2 ist E = X ⊖ r (Erosion) und R = E ⊕ 1,42·r. Fehlstellen
// sind X − R. HART ist ein Teil, das in E verschwindet oder zerfällt, oder eine Fehlstelle größer als b² –
// sonst nur „spitze Ecke“. 1,42 > √2: Eine Ecke ab 90° liegt √2·r vom erodierten Eckpunkt entfernt und wird von R
// ganz gedeckt, sie erzeugt also keinen Fund (eine reine Öffnung mit r meldete jede Ecke).
// Grenzfall: Erodiert wird um r − PRAEZISION – ein Steg von genau b mm bleibt so als Rasterlinie stehen und gilt
// als machbar; ab b − 2·PRAEZISION ist er zu schmal. Alle Versätze mit Sehnentoleranz PRAEZISION, sonst fehlte an
// 90°-Ecken mehr als der Spielraum (1,42 − √2)·r.
//
// Pol der Unzugänglichkeit (polylabel, Mapbox-Verfahren: Quadtree mit Prioritätsschlange) für Innenkreise,
// Markierungsorte und Breitenangaben; mit eigener Abstandsfunktion auch für den „Freiraum“ der Armierung (F9).

import { STARTWERTE } from "../daten/startwerte.ts";
import { abziehen, grenzen, type Kontur2D, KonturFehler, normalisieren, type P2, PRAEZISION, type Teil, teilFlaeche, versetzen } from "./kontur2d.ts";

export const ECKEN_FAKTOR = 1.42; // R = E ⊕ 1,42·r (F8 §4.4)
export const KLEINTEIL = Object.freeze({ flaeche: 4, innenkreis: 2 }); // mm² bzw. Ø in mm (F8 §2, weich)
export const POL_GENAUIGKEIT = 1e-3; // mm, Standard für polLabel
const RAUSCH = 1e-6; // mm²: Erosionsreste darunter sind Rasterrauschen, kein Material
const MAX_ZELLEN = 200_000; // polylabel: Obergrenze der geprüften Zellen (lange schmale Streifen)
const MAX_START = 4096; // polylabel: höchstens so viele Startzellen
const VERSATZ = { toleranz: PRAEZISION } as const;

// ── Pol der Unzugänglichkeit (polylabel) ────────────────────────────────────
export interface Pol {
  punkt: P2;
  radius: number; // Abstand zum Rand = Radius des größten Innenkreises (negativ: Punkt liegt außen)
}

/** Vorzeichenbehafteter Randabstand einer Kontur: positiv innen, negativ außen (gerade Ringzahl = außen). */
export function randAbstand(k: Kontur2D): (p: P2) => number {
  const s: number[] = [];
  for (const t of k)
    for (const r of [t.aussen, ...t.loecher])
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) s.push(r[j][0], r[j][1], r[i][0], r[i][1]);
  const seg = Float64Array.from(s);
  return ([x, y]) => {
    let innen = false, min = Infinity;
    for (let i = 0; i < seg.length; i += 4) {
      const ax = seg[i], ay = seg[i + 1], bx = seg[i + 2], by = seg[i + 3];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) innen = !innen;
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      const qx = ax + t * dx - x, qy = ay + t * dy - y;
      const d2 = qx * qx + qy * qy;
      if (d2 < min) min = d2;
    }
    return (innen ? 1 : -1) * Math.sqrt(min);
  };
}

interface Zelle {
  x: number;
  y: number;
  hx: number; // halbe Breite
  hy: number; // halbe Höhe
  d: number; // Abstand der Mitte
  max: number; // obere Schranke in der Zelle: d + halbe Diagonale (Abstand ist 1-Lipschitz)
}

/** Pol mit beliebiger Abstandsfunktion (positiv = innen) im Rechteck `box`; Ergebnis bis auf `genauigkeit` genau
 *  und immer im Rechteck (Zellen sind Rechtecke, die `box` genau füllen). `start`: zusätzlicher Kandidat (z. B.
 *  Schwerpunkt), wird ins Rechteck geholt. Für F9: Freiraum statt Randabstand. */
export function polLabelMit(abstand: (p: P2) => number, box: { min: P2; max: P2 }, genauigkeit = POL_GENAUIGKEIT, start?: P2): Pol {
  if (!(genauigkeit > 0 && Number.isFinite(genauigkeit))) throw new KonturFehler("Die Genauigkeit muss eine Zahl größer als 0 sein");
  const [x0, y0] = box.min, [x1, y1] = box.max;
  const breite = x1 - x0, hoehe = y1 - y0;
  if (!(breite >= 0 && hoehe >= 0 && Number.isFinite(breite + hoehe))) throw new KonturFehler("Ungültiger Suchbereich");
  const zelle = (x: number, y: number, hx: number, hy: number): Zelle => {
    const d = abstand([x, y]);
    return { x, y, hx, hy, d, max: d + Math.hypot(hx, hy) };
  };
  let best = zelle(x0 + breite / 2, y0 + hoehe / 2, 0, 0);
  if (start) {
    const s = zelle(Math.min(x1, Math.max(x0, start[0])), Math.min(y1, Math.max(y0, start[1])), 0, 0);
    if (s.d > best.d) best = s;
  }
  const kurz = Math.min(breite, hoehe);
  if (kurz === 0) return { punkt: [best.x, best.y], radius: best.d };
  // Startzellen: die kürzere Seite ungeteilt, die längere in nahezu quadratische Stücke (höchstens MAX_START)
  const nx = Math.min(MAX_START, Math.max(1, Math.round(breite / kurz))), ny = Math.min(MAX_START, Math.max(1, Math.round(hoehe / kurz)));
  const hx0 = breite / nx / 2, hy0 = hoehe / ny / 2;
  const halde: Zelle[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) einfuegen(halde, zelle(x0 + (2 * i + 1) * hx0, y0 + (2 * j + 1) * hy0, hx0, hy0));
  for (let n = 0; halde.length > 0 && n < MAX_ZELLEN; n++) {
    const z = entnehmen(halde);
    if (z.d > best.d) best = z;
    if (z.max - best.d <= genauigkeit) continue;
    // teilen: lange Zellen nur quer zur langen Seite (bleiben so fast quadratisch), sonst in vier
    const { x, y, hx, hy } = z;
    if (hx > 2 * hy) {
      einfuegen(halde, zelle(x - hx / 2, y, hx / 2, hy));
      einfuegen(halde, zelle(x + hx / 2, y, hx / 2, hy));
    } else if (hy > 2 * hx) {
      einfuegen(halde, zelle(x, y - hy / 2, hx, hy / 2));
      einfuegen(halde, zelle(x, y + hy / 2, hx, hy / 2));
    } else {
      einfuegen(halde, zelle(x - hx / 2, y - hy / 2, hx / 2, hy / 2));
      einfuegen(halde, zelle(x + hx / 2, y - hy / 2, hx / 2, hy / 2));
      einfuegen(halde, zelle(x - hx / 2, y + hy / 2, hx / 2, hy / 2));
      einfuegen(halde, zelle(x + hx / 2, y + hy / 2, hx / 2, hy / 2));
    }
  }
  return { punkt: [best.x, best.y], radius: best.d };
}

/** Pol der Unzugänglichkeit einer Kontur (über alle Teile): Mitte und Radius des größten Innenkreises.
 *  null für eine leere Kontur. */
export function polLabel(k: Kontur2D, genauigkeit = POL_GENAUIGKEIT): Pol | null {
  const g = grenzen(k);
  if (!g) return null;
  return polLabelMit(randAbstand(k), g, genauigkeit, schwerpunkt(k) ?? undefined);
}

function schwerpunkt(k: Kontur2D): P2 | null {
  let a = 0, sx = 0, sy = 0;
  for (const t of k)
    for (const r of [t.aussen, ...t.loecher])
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const c = r[j][0] * r[i][1] - r[i][0] * r[j][1];
        a += c;
        sx += (r[j][0] + r[i][0]) * c;
        sy += (r[j][1] + r[i][1]) * c;
      }
  return a !== 0 ? [sx / (3 * a), sy / (3 * a)] : null;
}

// Binäre Max-Halde nach Zelle.max
function einfuegen(h: Zelle[], z: Zelle) {
  h.push(z);
  for (let i = h.length - 1; i > 0; ) {
    const p = (i - 1) >> 1;
    if (h[p].max >= h[i].max) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function entnehmen(h: Zelle[]): Zelle {
  const oben = h[0], letzte = h.pop()!;
  if (h.length > 0) {
    h[0] = letzte;
    for (let i = 0; ; ) {
      const l = 2 * i + 1, r = l + 1;
      let g = i;
      if (l < h.length && h[l].max > h[g].max) g = l;
      if (r < h.length && h[r].max > h[g].max) g = r;
      if (g === i) break;
      [h[g], h[i]] = [h[i], h[g]];
      i = g;
    }
  }
  return oben;
}

// ── Eckentolerante Breitenprüfung ───────────────────────────────────────────
export type FehlstellenGrund = "verschwindet" | "zerfaellt" | "fehlstelle" | "ecke";
export interface Fehlstelle {
  grund: FehlstellenGrund;
  hart: boolean; // verschwindet, zerfällt oder Fehlstelle > b²; „ecke“ ist weich
  teil: number; // Index des Teils in normalisieren(x)
  breite: number; // gemessen: verschwindet = 2 × Innenkreis des Teils, zerfällt = Breite der Engstelle,
  //                 sonst 2 × Innenkreis der Fehlstelle
  flaeche: number; // mm² der Fehlstelle (verschwindet: das ganze Teil)
  ort: P2; // Markierung (Pol der Fehlstelle)
  bereich: Kontur2D; // zum Einfärben (rot hart, orange weich)
}

/** Eckentolerante Prüfung auf die Mindestbreite `breite` (F8 §4.4), je Teil der Kontur. */
export function breitePruefen(x: Kontur2D, breite: number): Fehlstelle[] {
  return teilePruefen(normalisieren(x), breite);
}

function teilePruefen(teile: Teil[], breite: number): Fehlstelle[] {
  if (!(Number.isFinite(breite) && breite >= 0)) throw new KonturFehler("Die Mindestbreite muss eine Zahl ≥ 0 sein");
  const r = breite / 2, rEff = r - PRAEZISION;
  if (!(rEff >= PRAEZISION)) return []; // unter dem Raster gibt es nichts zu prüfen
  const genau = Math.min(POL_GENAUIGKEIT, breite / 100);
  const eckenRausch = Math.max(RAUSCH, 1e-3 * breite * breite);
  const aus: Fehlstelle[] = [];
  teile.forEach((t, nr) => {
    const c: Kontur2D = [t];
    const e = ohneRauschen(versetzen(c, -rEff, VERSATZ));
    if (e.length === 0) {
      const pol = polLabel(c, genau)!;
      aus.push({ grund: "verschwindet", hart: true, teil: nr, breite: 2 * Math.max(0, pol.radius), flaeche: teilFlaeche(t), ort: pol.punkt, bereich: c });
      return;
    }
    if (e.length > 1) {
      // Öffnungsrest mit r: enthält die Engstelle (das größte Stück), daneben nur Eckenreste
      const rest = ohneRauschen(abziehen(c, versetzen(e, r, VERSATZ)));
      const stueck = rest.reduce<Teil | null>((m, s) => (!m || teilFlaeche(s) > teilFlaeche(m) ? s : m), null);
      const pol = polLabel(stueck ? [stueck] : c, genau)!;
      aus.push({ grund: "zerfaellt", hart: true, teil: nr, breite: halsBreite(c, rEff), flaeche: stueck ? teilFlaeche(stueck) : 0, ort: pol.punkt, bereich: stueck ? [stueck] : c });
      return;
    }
    for (const f of abziehen(c, versetzen(e, ECKEN_FAKTOR * r, VERSATZ))) {
      const a = teilFlaeche(f);
      if (a < eckenRausch) continue;
      const pol = polLabel([f], genau)!;
      const hart = a > breite * breite;
      aus.push({ grund: hart ? "fehlstelle" : "ecke", hart, teil: nr, breite: 2 * Math.max(0, pol.radius), flaeche: a, ort: pol.punkt, bereich: [f] });
    }
  });
  return aus;
}

const ohneRauschen = (k: Kontur2D) => k.filter((t) => teilFlaeche(t) >= RAUSCH);

// Breite der Engstelle, an der ein Teil zerfällt: größtes ρ, bei dem X ⊖ ρ noch zusammenhängt (Bisektion; die
// Stücke von X ⊖ rMax bleiben für kleinere ρ getrennt, bis die Engstelle sie verbindet). Ergebnis 2·ρ.
function halsBreite(c: Kontur2D, rMax: number): number {
  let lo = 0, hi = rMax;
  while (hi - lo > PRAEZISION / 4) {
    const m = (lo + hi) / 2;
    if (ohneRauschen(versetzen(c, -m, VERSATZ)).length > 1) hi = m;
    else lo = m;
  }
  return lo + hi;
}

// ── Machbarkeit: Steg und Spalt getrennt ────────────────────────────────────
export interface MachbarkeitGrenzen {
  stegMin: number; // schmalster erhabener Steg (hart)
  spaltMin: number; // schmalster Spalt, der offen bleibt (weich)
  minWand: number; // 2 Bahnen (weich)
}
// Feste Grenzen (F13 §1.2): Steg 0,4 · Spalt 0,4 · Wand 0,9
export const FESTE_GRENZEN: Readonly<MachbarkeitGrenzen> = Object.freeze({ stegMin: STARTWERTE.grenze.steg, spaltMin: STARTWERTE.grenze.spalt, minWand: STARTWERTE.grenze.wand });
export interface MachbarkeitEingabe {
  steg?: Kontur2D; // erhabenes Material: Einleger, erhabene Schrift, Wand um eine Tasche
  spalt?: Kontur2D; // Luft, die offen bleiben soll: Gravur, Taschenfuge, Schlitz
}
export interface MachbarkeitOptionen {
  stegMin?: number; // statt grenzen.stegMin
  spaltMin?: number; // statt grenzen.spaltMin
  bahnen?: number | false; // weiche Grenze „unter 2 Bahnen“, Standard grenzen.minWand; false = ohne
  kleinteil?: { flaeche: number; innenkreis: number } | false; // Standard KLEINTEIL; false = ohne
  ecken?: boolean; // spitze Ecken (weich) melden, Standard true
}
export type BefundArt = "steg" | "spalt" | "bahnen" | "kleinteil";
export interface Befund {
  art: BefundArt;
  stufe: "hart" | "weich";
  grund: FehlstellenGrund | "flaeche" | "innenkreis";
  teil: number; // Index in normalisieren(steg) bzw. normalisieren(spalt)
  breite: number; // gemessen (kleinteil/innenkreis: Ø des Innenkreises)
  grenze: number; // geprüfte Grenze (kleinteil/flaeche: mm²)
  flaeche: number;
  ort: P2;
  bereich: Kontur2D;
  text: string;
}
export interface MachbarkeitErgebnis {
  stufe: "ok" | "warnung" | "nicht_machbar";
  machbar: boolean; // kein harter Befund
  befunde: Befund[]; // harte zuerst
  grenzen: { steg: number; spalt: number; bahnen: number | null };
}

/** Steg- und Spaltprüfung mit festen Grenzen (Standard FESTE_GRENZEN). Steg zu schmal = nicht machbar, Spalt zu
 *  schmal, unter 2 Bahnen, Kleinteil und spitze Ecke = Warnung. */
export function machbarkeit(e: MachbarkeitEingabe, p: Readonly<MachbarkeitGrenzen> = FESTE_GRENZEN, o: MachbarkeitOptionen = {}): MachbarkeitErgebnis {
  const steg = o.stegMin ?? p.stegMin, spalt = o.spaltMin ?? p.spaltMin;
  const bahnen = o.bahnen === false ? null : (o.bahnen ?? p.minWand);
  const kt = o.kleinteil === false ? null : (o.kleinteil ?? KLEINTEIL);
  for (const [n, v] of [["stegMin", steg], ["spaltMin", spalt], ["bahnen", bahnen ?? 0]] as const)
    if (!(Number.isFinite(v) && v >= 0)) throw new KonturFehler(`Machbarkeit: ${n} muss eine Zahl ≥ 0 sein`);
  const befunde: Befund[] = [];
  const neu = (art: BefundArt, stufe: Befund["stufe"], f: Fehlstelle | Omit<Befund, "art" | "stufe" | "text" | "grenze">, grenze: number, text: string) =>
    befunde.push({ art, stufe, grund: f.grund, teil: f.teil, breite: f.breite, grenze, flaeche: f.flaeche, ort: f.ort, bereich: f.bereich, text });

  if (e.steg) {
    const teile = normalisieren(e.steg);
    const hart = new Set<number>();
    for (const f of teilePruefen(teile, steg)) {
      if (f.hart) hart.add(f.teil);
      else if (o.ecken === false) continue;
      const text =
        f.grund === "verschwindet" ? `Steg zu schmal: ${mm(f.breite)} < ${mm(steg)} mm – fällt im Druck weg`
        : f.grund === "zerfaellt" ? `Steg zu schmal: Engstelle ${mm(f.breite)} < ${mm(steg)} mm – das Teil reißt dort im Druck`
        : f.grund === "fehlstelle" ? `Steg zu schmal: ${mm(f.breite)} < ${mm(steg)} mm auf ${mm(f.flaeche)} mm² – Fehlstelle im Druck`
        : `Spitze Ecke: wird im Druck abgerundet (${mm(f.flaeche)} mm² fehlen)`;
      neu("steg", f.hart ? "hart" : "weich", f, steg, text);
    }
    if (bahnen !== null && bahnen > steg) {
      // je Teil eine Meldung, mit der schmalsten Stelle
      const schmal = new Map<number, Fehlstelle>();
      for (const f of teilePruefen(teile, bahnen))
        if (f.grund !== "ecke" && !hart.has(f.teil) && !(f.breite >= (schmal.get(f.teil)?.breite ?? Infinity))) schmal.set(f.teil, f);
      for (const f of schmal.values()) neu("bahnen", "weich", f, bahnen, `Steg unter 2 Bahnen: ${mm(f.breite)} < ${mm(bahnen)} mm (2 × Linienbreite) – wenig stabil`);
    }
    if (kt)
      teile.forEach((t, nr) => {
        if (hart.has(nr)) return;
        const a = teilFlaeche(t);
        if (a < kt.flaeche) {
          const pol = polLabel([t])!;
          neu("kleinteil", "weich", { grund: "flaeche", teil: nr, breite: 2 * pol.radius, flaeche: a, ort: pol.punkt, bereich: [t] }, kt.flaeche, `Kleinteil: ${mm(a)} mm² (unter ${mm(kt.flaeche)} mm²)`);
        } else if (versetzen([t], -(kt.innenkreis / 2 - PRAEZISION), VERSATZ).length === 0) {
          // wie bei der Breite: genau Ø innenkreis gilt noch als groß genug
          const pol = polLabel([t])!;
          neu("kleinteil", "weich", { grund: "innenkreis", teil: nr, breite: 2 * pol.radius, flaeche: a, ort: pol.punkt, bereich: [t] }, kt.innenkreis, `Kleinteil: Innenkreis Ø ${mm(2 * pol.radius)} mm (unter ${mm(kt.innenkreis)} mm)`);
        }
      });
  }
  if (e.spalt) {
    for (const f of teilePruefen(normalisieren(e.spalt), spalt)) {
      if (f.grund === "ecke") continue; // spitze Spaltenden schließen sich ohnehin – kein Befund
      const text =
        f.grund === "zerfaellt" ? `Spalt zu schmal: Engstelle ${mm(f.breite)} < ${mm(spalt)} mm – der Spalt wird dort im Druck geschlossen`
        : `Spalt zu schmal: ${mm(f.breite)} < ${mm(spalt)} mm – schließt sich im Druck vermutlich`;
      neu("spalt", "weich", f, spalt, text);
    }
  }
  befunde.sort((a, b) => (a.stufe === b.stufe ? 0 : a.stufe === "hart" ? -1 : 1));
  const machbar = !befunde.some((b) => b.stufe === "hart");
  return { stufe: !machbar ? "nicht_machbar" : befunde.length > 0 ? "warnung" : "ok", machbar, befunde, grenzen: { steg, spalt, bahnen } };
}

// ── Mindestgröße ────────────────────────────────────────────────────────────
/** Kleinster Faktor f in [von, bis], bei dem `machbar(f)` gilt (Bisektion, F8 §4.4 „Mindestgröße“: K skaliert,
 *  Spalt fest). `machbar` muss in f monoton sein. null: auch bei `bis` nicht machbar. Ergebnis auf `genauigkeit`
 *  nach oben (der gelieferte Wert ist selbst machbar). */
export function mindestFaktor(machbar: (f: number) => boolean, o: { von?: number; bis?: number; genauigkeit?: number } = {}): number | null {
  const von = o.von ?? 1, bis = o.bis ?? 8, genauigkeit = o.genauigkeit ?? 0.01;
  if (!(von > 0 && bis >= von && Number.isFinite(bis) && genauigkeit > 0)) throw new KonturFehler("Mindestfaktor: ungültiger Bereich");
  if (machbar(von)) return von;
  if (!machbar(bis)) return null;
  let lo = von, hi = bis;
  while (hi - lo > genauigkeit) {
    const m = (lo + hi) / 2;
    if (machbar(m)) hi = m;
    else lo = m;
  }
  return hi;
}

// ── Texte ───────────────────────────────────────────────────────────────────
const mm = (v: number) => v.toFixed(2).replace(".", ",");
