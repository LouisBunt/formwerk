// STL → echter Körper (0.96, Kegel 1.1): aus der Analyse (analyse.ts) einen B-Rep-Körper als BREP-Text (BRepTools, Format V3)
// bauen. Beide Kerne lesen ihn mit `importieren {format: "brep"}` und prüfen ihn mit BRepCheck – darum braucht es
// keine neue Kern-Operation (kein Nähen, kein MakeFace): Flächen, Kanten, Punkte, Parameterkurven und Toleranzen
// stehen fertig im Text.
//
// - Punkte am Rand zwischen Regionen rasten auf alle angrenzenden „festen“ Flächen ein (Gauß–Newton mit
//   abgeschnittener Pseudoinversen: fast parallele Flächen ziehen nicht quer weg). Einzelne Dreiecke (weich) legen
//   ihre Ebene erst danach durch die eingerasteten Ecken.
// - Drehflächen (1.1: Zylinder und Kegel, Geom_CylindricalSurface/Geom_ConicalSurface) mit u = Winkel, v = Höhe bzw.
//   Länge auf der Mantellinie. Kanten: zwischen Drehfläche und Kappen-Ebene oder zwischen zwei Drehflächen mit
//   derselben Achse (Bohrung → Senkung) ein Kreisbogen, sonst Strecken (gerade Ketten zusammengefasst). Ein voller
//   Ring (Bohrung, Bolzen, Senkung) bekommt eine Naht-Kante (Mantellinie bei u = 0) mit zwei Parameterkurven;
//   gestapelte Ringe legen ihre Naht durch denselben Punkt. Auf der Nachbarfläche liegt ein Kreis als Gerade
//   v = const mit u = φ ± t (eigener Rahmen, ggf. gegensinnige Achse).
// - Toleranzen je Kante/Punkt aus Stichproben: Abstand 3D-Kurve ↔ Fläche(Parameterkurve) – genau das prüft
//   BRepCheck (SameParameter). Exakte Eingaben (tesselierter Quader) bleiben bei 1e-7.
// - Volumen-Schranke: Σ Fläche × größte Abweichung der Netzdreiecke von ihrer Fläche (Ebene: Eckabstand,
//   Zylinder: Ecken, Kantenmitten, Schwerpunkt = Sehnenfehler, weiche Dreiecke: Einrast-Weg) – das Volumen zwischen
//   Netz und Körper ist höchstens so groß.

import { NetzFehler } from "../netz/typen.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { dreieckVon, naechste, randSchleifen, REGION_ARTEN, type Region, type RegionArt, type UmwandelnAnalyse, vorige } from "./analyse.ts";
import { add, cross, type DrehG, drehAbstand, drehNormale, dot, eigen3, len, mul, norm, punkt, senkrecht, sub, type V3 } from "./geometrie.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

const KAPPE = Math.cos(1 * (Math.PI / 180));
// Eigenwert-Grenze beim Einrasten: Flächen unter 30° gelten als parallel – ihr Schnitt läge bis Toleranz/sin(15°)
// neben dem Netzpunkt und könnte dünne Dreiecke umklappen; der Rest bleibt in der Kanten-/Punkt-Toleranz
const SCHNITT = 1 - Math.cos(30 * (Math.PI / 180));
const TOL_MIN = 1e-7;
const ZWEI_PI = 2 * Math.PI;
// Zeile der BREP-Datei (Dateiformat, kein Text für Menschen): der Körper trägt keine gespeicherten Dreiecke
const BREP_OHNE_DREIECKE = "Triangulations 0";
// Werkstatt, Werkbank und Klassisch behalten ihre Wörter („Netz“), „Geführt“ sagt „STL-Teil“ (befehle/fassung.ts). Die
// Werkstatt-Texte stehen hier gesammelt – der Wächter für die Alltagssprache liest diese Konstante nicht.
const WERKSTATT_TEXTE = {
  unendlich: tr("Umwandlung: Zahl nicht endlich – Netz zu ungewöhnlich"),
  weitDraussen: (m: string, toleranz: string) =>
    tr`Umwandlung: eine Fläche fällt zu einer Linie zusammen – wahrscheinlich, weil das Netz weit draußen liegt: es liegt etwa ${m} m vom Ursprung seiner Datei – so weit draußen sind die Punkte zu grob gerastert für Facetten, die schmaler sind als die Toleranz (${toleranz} mm). Kleinere Toleranz versuchen oder in der Quelle an den Ursprung legen und neu importieren (Verschieben in Formwerk ändert die gespeicherten Punkte nicht)`,
  innen: tr("Das Netz ist nach innen gewendet (negatives Volumen) – erst „Netz reparieren“"),
  innenAllein: tr("Ein nach innen gewendetes Teil liegt in keinem anderen – erst „Netz reparieren“"),
} as const;

export interface BrepErgebnis {
  text: string; // ganzer Körper (Compound aus Solids)
  vorschau: Partial<Record<RegionArt, string>>; // je Art ein Compound der Flächen (fehlt: keine Fläche dieser Art)
  koerper: number; // Solids
  flaechen: number;
  kanten: number;
  volumenNetz: number;
  volumenToleranz: number; // |V(Körper) − V(Netz)| höchstens so groß
  toleranzMax: number; // größte Kanten-/Punkt-Toleranz (mm)
}

// Drehfläche wie Geom_CylindricalSurface/Geom_ConicalSurface: S(u, v) = o + (r + v·sin w)(cos u·x + sin u·y) + v·cos w·a
// (Zylinder w = 0: v = Höhe; Kegel: v = Länge auf der Mantellinie, Radius r bei o); Geom_ToroidalSurface:
// S(u, v) = o + (r + rr·cos v)(cos u·x + sin u·y) + rr·sin v·a, v der Winkel im Meridian, gezählt um vMitte (Mitte
// des Bandes, damit v über die Fläche stetig bleibt)
type Dreh = { art: "dreh"; form: DrehG["form"]; o: V3; a: V3; x: V3; y: V3; r: number; w: number; rr: number; vMitte: number; ring: boolean; umgekehrt: boolean };
type Flaeche = { art: "ebene"; o: V3; n: V3; x: V3; y: V3 } | Dreh;

const hoeheAuf = (fl: Dreh, p: V3) => dot(sub(p, fl.o), fl.a); // Achsabschnitt
const abstandAuf = (fl: Dreh, p: V3) => {
  const y = sub(p, fl.o);
  return len(sub(y, mul(fl.a, dot(y, fl.a))));
};
// Radius des Kreises auf Höhe z (Torus: der Zweig näher an `nahe`)
const radiusAuf = (fl: Dreh, z: number, nahe: number) => {
  if (fl.form !== "torus") return fl.r + z * Math.tan(fl.w);
  const h = Math.sqrt(Math.max(0, fl.rr * fl.rr - z * z));
  return Math.abs(fl.r + h - nahe) <= Math.abs(fl.r - h - nahe) ? fl.r + h : fl.r - h;
};
// Flächenparameter v eines Punkts (Zylinder/Kegel aus der Höhe, Torus aus dem Meridianwinkel)
const vVon = (fl: Dreh, p: V3) => {
  const z = hoeheAuf(fl, p);
  if (fl.form !== "torus") return z / Math.cos(fl.w);
  return fl.vMitte + winkelDiff(fl.vMitte, Math.atan2(z, abstandAuf(fl, p) - fl.r));
};
const drehPunkt = (fl: Dreh, u: number, v: number): V3 => {
  const e = add(mul(fl.x, Math.cos(u)), mul(fl.y, Math.sin(u)));
  if (fl.form === "torus") return add(add(fl.o, mul(e, fl.r + fl.rr * Math.cos(v))), mul(fl.a, fl.rr * Math.sin(v)));
  const rho = fl.r + v * Math.sin(fl.w);
  return add(add(fl.o, mul(e, rho)), mul(fl.a, v * Math.cos(fl.w)));
};
const gleicheAchse = (a: Dreh, b: Dreh) => len(cross(a.a, b.a)) <= 1e-12 && len(sub(sub(b.o, a.o), mul(a.a, dot(sub(b.o, a.o), a.a)))) <= 1e-9 * (1 + len(a.o));

type PK = { art: "linie"; o: [number, number]; d: [number, number] } | { art: "kreis"; c: [number, number]; x: [number, number]; y: [number, number]; r: number };

interface Kante {
  art: "linie" | "kreis";
  v1: number;
  v2: number;
  // linie: o + t·d, t ∈ [0, L]; kreis: m + r(cos t·x + sin t·y), t ∈ [t1, t2]
  o: V3;
  d: V3;
  x: V3;
  y: V3;
  r: number;
  t1: number;
  t2: number;
  pk: Map<number, PK[]>; // Region → Parameterkurve(n) (zwei bei der Naht: vorwärts, rückwärts)
  tol: number;
}

const f = (x: number): string => {
  if (!Number.isFinite(x)) throw new NetzFehler("unbekannt", inGefuehrt() ? tr("Umwandlung: Zahl nicht endlich – das STL-Teil ist zu ungewöhnlich") : WERKSTATT_TEXTE.unendlich, { reparierbar: false });
  return Object.is(x, -0) || x === 0 ? "0" : String(x);
};

export function brepBauen(an: UmwandelnAnalyse, o: { vorschau?: boolean } = {}): BrepErgebnis {
  const { topo, region, regionen, toleranz } = an;
  const { P, T, zwilling } = topo;
  const nP = P.length / 3;
  const istRand = (h: number) => region[dreieckVon(h)] !== region[dreieckVon(zwilling[h])];

  // ── Regionen je Punkt (Fächer) ──
  const umPunkt = (v: number): number[] => {
    const h0 = topo.ausPunkt[v];
    if (h0 < 0) return [];
    const s = new Set<number>();
    let h = h0;
    do {
      s.add(region[dreieckVon(h)]);
      h = zwilling[vorige(h)];
    } while (h !== h0);
    return [...s];
  };
  const synth: { p: V3 }[] = []; // eingefügte Punkte (Naht auf einem Kreis ohne passenden Netzpunkt), Id nP + i
  const Q = Float64Array.from(P); // eingerastete Punkte
  const fest = (r: number) => !regionen[r].weich;
  for (let v = 0; v < nP; v++) {
    const rs = umPunkt(v);
    if (rs.length < 2) continue;
    const x = einrasten(punkt(P, v), rs.filter(fest).map((r) => regionen[r]));
    Q[3 * v] = x.p[0];
    Q[3 * v + 1] = x.p[1];
    Q[3 * v + 2] = x.p[2];
  }
  const q = (v: number): V3 => (v < nP ? punkt(Q, v) : synth[v - nP].p);

  // ── Flächen ──
  const flaechen: Flaeche[] = regionen.map((rg) => {
    if (rg.dreh) {
      const z = rg.dreh;
      const x = senkrecht(z.achse);
      // Torus: Mitte des Bandes im Meridian (Kreismittel der Punktwinkel)
      let vMitte = 0;
      if (z.form === "torus") {
        let c = 0, s = 0;
        for (const t of rg.dreiecke)
          for (let k = 0; k < 3; k++) {
            const y = sub(punkt(P, T[3 * t + k]), z.punkt), h = dot(y, z.achse);
            const w = Math.atan2(h, len(sub(y, mul(z.achse, h))) - z.radius);
            c += Math.cos(w);
            s += Math.sin(w);
          }
        vMitte = Math.atan2(s, c);
      }
      return { art: "dreh", form: z.form, o: z.punkt, a: z.achse, x, y: cross(z.achse, x), r: z.radius, w: z.winkel, rr: z.rohr ?? 0, vMitte, ring: false, umgekehrt: z.bohrung };
    }
    let n = rg.ebene!.normale, d = rg.ebene!.abstand;
    if (rg.weich) {
      const t = rg.dreiecke[0];
      const a = q(T[3 * t]), b = q(T[3 * t + 1]), c = q(T[3 * t + 2]);
      const nn = cross(sub(b, a), sub(c, a));
      if (len(nn) === 0) throw new NetzFehler("unbekannt", tr("Umwandlung: ein Dreieck fällt beim Einrasten zusammen"), { reparierbar: false });
      n = norm(nn);
      d = dot(n, mul(add(add(a, b), c), 1 / 3));
    }
    const x = senkrecht(n);
    return { art: "ebene", o: mul(n, d), n, x, y: cross(n, x) };
  });

  // ── Drehflächen: Ring oder Teil, Rahmen (x bei u = 0 bzw. Spannenmitte), Naht ──
  const zwischen = new Map<number, number[]>(); // kanonische Halbkante → eingefügte Punkte (in ihrer Richtung)
  const zwang = new Set<number>(); // erzwungene Ecken (Naht)
  const naht = new Map<number, { unten: number; oben: number }>(); // Ring-Region → Nahtpunkte (noch ohne unten/oben)
  const nahtPunkte = new Map<number, Set<number>>(); // Ring-Region → Punkte mit u = 0
  const kanonisch = (h: number) => (region[dreieckVon(h)] < region[dreieckVon(zwilling[h])] ? h : zwilling[h]);
  const schleifenJe = new Map<number, number[][]>();
  const schleifen = (r: number) => {
    let s = schleifenJe.get(r);
    if (!s) schleifenJe.set(r, (s = randSchleifen(topo, region, r, regionen[r].dreiecke)));
    return s;
  };
  const winkel = (fl: Dreh, p: V3) => {
    const y = sub(p, fl.o);
    return Math.atan2(dot(y, fl.y), dot(y, fl.x));
  };
  // Kreis zwischen Drehfläche zr und Nachbar kr (Ebene quer zur Achse oder Drehfläche mit derselben Achse): Höhe z
  // auf der Achse von zr und Radius. An der Ebene: Achse ∩ Ebene (bei einem einzelnen Dreieck das Mittel der
  // Kettenpunkte, dessen Ebene kippt beim Einrasten leicht); an einer Drehfläche: Mittel der eingerasteten
  // Kettenpunkte, Radius gemittelt aus beiden Flächen
  // Torus: Kreis über den mittleren Meridianwinkel v der Kettenpunkte (am Berührkreis einer auslaufenden Rundung ist
  // der Radius aus der Höhe schlecht bestimmt – dρ/dz → ∞ –, aus v gut); z auf der Achse von `fl`
  const torusKreis = (t: Dreh, fl: Dreh, ids: readonly number[]): { z: number; rho: number } => {
    let c = 0, s = 0;
    for (const v of ids) {
      const w = vVon(t, q(v));
      c += Math.cos(w);
      s += Math.sin(w);
    }
    const w = Math.atan2(s, c);
    const zt = t.rr * Math.sin(w);
    return { z: dot(sub(add(t.o, mul(t.a, zt)), fl.o), fl.a), rho: t.r + t.rr * Math.cos(w) };
  };
  const kreisVon = (zr: number, kr: number, ids: readonly number[]): { z: number; rho: number } => {
    const fl = flaechen[zr] as Dreh, kf = flaechen[kr];
    if (fl.form === "torus") return torusKreis(fl, fl, ids);
    if (kf.art === "dreh" && kf.form === "torus") return torusKreis(kf, fl, ids);
    const mittel = () => ids.reduce((s, v) => s + hoeheAuf(fl, q(v)), 0) / ids.length;
    const nahe = ids.reduce((s, v) => s + abstandAuf(fl, q(v)), 0) / ids.length; // Torus: welcher Zweig
    if (kf.art === "dreh") {
      const z = mittel();
      const z2 = hoeheAuf(kf, add(fl.o, mul(fl.a, z)));
      return { z, rho: (radiusAuf(fl, z, nahe) + radiusAuf(kf, z2, nahe)) / 2 };
    }
    const z = regionen[kr].weich ? mittel() : achsHoehe(fl, kf);
    return { z, rho: radiusAuf(fl, z, nahe) };
  };
  // Punkte einer Randschleife der Reihe nach, samt eingefügten Punkten
  const schleifenPunkte = (s: readonly number[]): number[] =>
    s.flatMap((h) => {
      const ein = zwischen.get(kanonisch(h)) ?? [];
      return [T[h], ...(kanonisch(h) === h ? ein : [...ein].reverse())];
    });
  // Punkt id auf der Halbkante h einfügen (nach Lage längs der kanonischen Richtung sortiert)
  const einfuegen = (h: number, id: number) => {
    const k = kanonisch(h);
    const a = q(T[k]), ab = sub(q(T[naechste(k)]), a);
    const t = (v: number) => dot(sub(q(v), a), ab);
    zwischen.set(k, [...(zwischen.get(k) ?? []), id].sort((x, y) => t(x) - t(y)));
  };
  regionen.forEach((rg, r) => {
    const fl = flaechen[r];
    if (fl.art !== "dreh") return;
    const sch = [...schleifen(r)];
    // zwei Ränder = Ring (die Analyse lässt nur zwei reine Kreisränder durch), einer = Teilfläche – auch bei kleiner Lücke
    if (sch.length === 2) {
      fl.ring = true;
      // Naht durch einen schon gesetzten Nahtpunkt (gestapelte Ringe, z. B. Bohrung unter Senkung: weniger Teilungen),
      // sonst durch eine Ecke der ersten Schleife
      const gesetzt = (s: readonly number[]) => schleifenPunkte(s).find((v) => zwang.has(v));
      if (gesetzt(sch[0]) === undefined && gesetzt(sch[1]) !== undefined) sch.reverse();
      const pts1 = schleifenPunkte(sch[0]);
      const s1 = gesetzt(sch[0]) ?? pts1.find((v) => v < nP && eckeOhneZwang(v)) ?? pts1[0];
      const rad = sub(q(s1), fl.o);
      fl.x = norm(sub(rad, mul(fl.a, dot(rad, fl.a))));
      fl.y = cross(fl.a, fl.x);
      zwang.add(s1);
      // zweite Schleife: Punkt mit Winkel 0, sonst ein eingefügter Punkt auf dem Kreis
      let s2 = -1, bestW = Infinity;
      for (const v of schleifenPunkte(sch[1])) {
        const w = Math.abs(winkel(fl, q(v)));
        if (w < bestW) (bestW = w), (s2 = v);
      }
      if (bestW > 1e-6) {
        // Strecke a→b (Netzkante oder Stück zwischen eingefügten Punkten), deren Winkelbereich 0 überstreicht
        let gefunden = false;
        for (const h of sch[1]) {
          const ein = zwischen.get(kanonisch(h)) ?? [];
          const kette = [T[h], ...(kanonisch(h) === h ? ein : [...ein].reverse()), T[naechste(h)]];
          for (let i = 0; i + 1 < kette.length && !gefunden; i++) {
            const wa = winkel(fl, q(kette[i])), wb = winkel(fl, q(kette[i + 1]));
            if (Math.sign(wa) === Math.sign(wb) || Math.abs(wa - wb) > Math.PI) continue;
            const kr = region[dreieckVon(zwilling[h])];
            const { z, rho } = kreisVon(r, kr, schleifenPunkte(sch[1]));
            const id = nP + synth.length;
            synth.push({ p: add(add(fl.o, mul(fl.a, z)), mul(fl.x, rho)) });
            einfuegen(h, id);
            s2 = id;
            gefunden = true;
          }
          if (gefunden) break;
        }
        if (!gefunden) throw new NetzFehler("unbekannt", tr("Umwandlung: Naht der Rundung nicht setzbar"), { reparierbar: false });
      }
      zwang.add(s2);
      naht.set(r, { unten: s1, oben: s2 });
      nahtPunkte.set(r, new Set([s1, s2]));
    } else {
      // Teilfläche: x in die Mitte der Spanne, u ∈ (−π, π)
      fl.x = winkelLueckeQ(rg, fl).mitte;
      fl.y = cross(fl.a, fl.x);
    }
  });
  function eckeOhneZwang(v: number): boolean {
    const rs = umPunkt(v);
    if (rs.length >= 3) return true;
    // genau zwei Regionen: Ecke, wenn mehr als zwei Randkanten anliegen
    let n = 0;
    const h0 = topo.ausPunkt[v];
    let h = h0;
    do {
      if (istRand(h)) n++;
      h = zwilling[vorige(h)];
    } while (h !== h0);
    return n !== 2;
  }
  // Lücke einer Teilfläche = größter Winkelbereich, den KEIN Dreieck der Fläche überdeckt. (Der größte Abstand
  // zwischen Punktwinkeln reicht nicht: ist die Lücke schmaler als eine Facette – Rippe, Schlitz –, gewinnt irgendeine
  // Facette, x liegt nicht in der Mitte der Fläche und der Schnitt u = ±π läuft durch sie; der Kern lehnt den Körper
  // dann ab.) Je Dreieck das Winkelintervall seiner Ecken (abgewickelt um die erste; Punkte auf der Achse haben keinen
  // Winkel), dann über zwei Umläufe fegen – im zweiten ist bekannt, was Intervalle über ±π hinweg überdecken.
  function winkelLueckeQ(rg: Region, fl: Dreh): { gap: number; mitte: V3 } {
    const iv: [number, number][] = [];
    const klein = 1e-9 * Math.max(1, Math.abs(fl.r));
    for (const t of rg.dreiecke) {
      const w: number[] = [];
      for (let k = 0; k < 3; k++) {
        const p = q(T[3 * t + k]);
        if (abstandAuf(fl, p) > klein) w.push(winkel(fl, p));
      }
      if (!w.length) continue;
      const d = w.map((x) => winkelDiff(w[0], x));
      iv.push([w[0] + Math.min(...d), w[0] + Math.max(...d)]);
    }
    iv.sort((x, y) => x[0] - y[0]);
    const n = iv.length;
    let gap = -Infinity, lueckeEnde = n ? iv[0][0] : 0, ende = -Infinity;
    for (let i = 0; i < 2 * n; i++) {
      const a = iv[i % n][0] + (i < n ? 0 : ZWEI_PI), b = iv[i % n][1] + (i < n ? 0 : ZWEI_PI);
      if (i >= n && a - ende > gap) (gap = a - ende), (lueckeEnde = a);
      ende = Math.max(ende, b);
    }
    if (!(gap > 0)) gap = 0; // voll überdeckt (kommt bei einer Teilfläche nicht vor): x bleibt am ersten Intervall
    const m = lueckeEnde + (ZWEI_PI - gap) / 2; // Mitte der belegten Spanne
    return { gap, mitte: norm(add(mul(fl.x, Math.cos(m)), mul(fl.y, Math.sin(m)))) };
  }

  // ── Ecken und Ketten ──
  const paar = (h: number) => {
    const a = region[dreieckVon(h)], b = region[dreieckVon(zwilling[h])];
    return a < b ? a * regionen.length + b : b * regionen.length + a;
  };
  // Randkanten je Punkt (kanonische Halbkanten)
  const randKanten = new Map<number, number[]>();
  for (let h = 0; h < T.length; h++) {
    if (!istRand(h) || kanonisch(h) !== h) continue;
    for (const v of [T[h], T[naechste(h)]]) {
      const l = randKanten.get(v);
      if (l) l.push(h);
      else randKanten.set(v, [h]);
    }
  }
  const ecke = new Uint8Array(nP);
  for (const [v, ks] of randKanten) if (ks.length !== 2 || paar(ks[0]) !== paar(ks[1]) || zwang.has(v)) ecke[v] = 1;
  const istEcke = (id: number) => id >= nP || ecke[id] === 1;

  interface Kette {
    punkte: number[]; // Punkt-Ids (Netz < nP, eingefügt ≥ nP)
    netz: { von: number; bis: number; i0: number; i1: number }[]; // Netzstrecken: Indizes in punkte
    ra: number;
    rb: number;
    geschlossen: boolean;
  }
  const ketten: Kette[] = [];
  const benutzt = new Set<number>();
  const andere = (h: number, v: number) => (T[h] === v ? T[naechste(h)] : T[h]);
  for (const [, ks] of randKanten)
    for (const h0 of ks) {
      if (benutzt.has(h0)) continue;
      // rückwärts bis zu einer Ecke
      let h = h0, v = T[h0];
      let geschlossen = false;
      for (let schutz = 0; ; schutz++) {
        if (ecke[v] || schutz > T.length) break;
        const weiter = randKanten.get(v)!.find((x) => x !== h)!;
        if (weiter === h0) {
          geschlossen = true;
          break;
        }
        h = weiter;
        v = andere(h, v);
      }
      // vorwärts sammeln: Start in v über h (bei geschlossen: Start an T[h0] über h0)
      if (geschlossen) (h = h0), (v = T[h0]);
      const punkte = [v], netz: Kette["netz"] = [];
      const ra = region[dreieckVon(h)], rb = region[dreieckVon(zwilling[h])];
      for (let schutz = 0; schutz <= T.length; schutz++) {
        benutzt.add(h);
        const w = andere(h, v);
        const ein = zwischen.get(h) ?? [];
        const i0 = punkte.length - 1;
        punkte.push(...(T[h] === v ? ein : [...ein].reverse()), w);
        netz.push({ von: v, bis: w, i0, i1: punkte.length - 1 });
        v = w;
        if (ecke[v] && !geschlossen) break;
        const weiter = randKanten.get(v)!.find((x) => x !== h)!;
        if (geschlossen && weiter === h0) break;
        if (benutzt.has(weiter)) break;
        h = weiter;
      }
      ketten.push({ punkte, netz, ra: Math.min(ra, rb), rb: Math.max(ra, rb), geschlossen });
    }

  // ── Kanten aus Ketten, Drähte, Parameterkurven, Toleranzen ──
  // Punkte, die eine fast längenlose Strecke verbindet (Netz mit Beinahe-Doppelpunkten), werden ein B-Rep-Punkt; die
  // Strecke entfällt. Ebenso Strecken kürzer als die Toleranzen ihrer Enden (die Kugeln überlappen – das lehnt
  // BRepCheck ab): dann wird alles mit den vereinten Punkten neu gebaut (höchstens ein paar Runden).
  const KURZ = Math.min(0.01 * toleranz, 1e-4);
  const eltern = new Map<number, number>();
  const wurzel = (v: number): number => {
    let x = v;
    while (eltern.has(x)) x = eltern.get(x)!;
    if (x !== v) eltern.set(v, x);
    return x;
  };
  const vereinen = (a: number, b: number) => {
    const ra = wurzel(a), rb = wurzel(b);
    if (ra !== rb) eltern.set(Math.max(ra, rb), Math.min(ra, rb));
  };
  interface Draht {
    kanten: [number, boolean][];
  }
  let kanten: Kante[] = [], draehte: Draht[][] = [], vTol = new Map<number, number>(), toleranzMax = TOL_MIN;
  for (let runde = 0; runde < 5; runde++) {
    ({ kanten, draehte, vTol, toleranzMax } = aufbauen());
    let neu = 0;
    for (const k of kanten)
      if (k.art === "linie" && k.t2 - k.t1 <= 1.2 * ((vTol.get(k.v1) ?? TOL_MIN) + (vTol.get(k.v2) ?? TOL_MIN)) && wurzel(k.v1) !== wurzel(k.v2)) {
        vereinen(k.v1, k.v2);
        neu++;
      }
    if (!neu) break;
  }
  for (const ds of draehte)
    for (const d of ds)
      if (d.kanten.length < 3 && !d.kanten.some(([id]) => kanten[id].art === "kreis")) {
        // Weit vom Ursprung der Datei sind Float32-Punkte grob gerastert (bei 30 m etwa 0,004 mm): Facetten unter
        // 50 × Rauschen gelten als hauchdünn (analyse.ts stueckeWachsen). Sind sie höher als die Toleranz, bilden sie
        // seit 1.1.1 eigene Stücke (feine Bohrung bleibt Zylinder); schmalere hängen sich weiter an Nachbarn und
        // können so eine Fläche zusammenfallen lassen. Das ist kein Fehler des Netzes selbst; die Meldung sagt, woran
        // es liegt.
        const duenn = 50 * topo.rauschen;
        if (duenn >= 0.1) {
          const m = Math.round(topo.rauschen / 2.4e-7 / 1000);
          throw new NetzFehler(
            "unbekannt",
            inGefuehrt()
              ? tr`Umwandlung: eine Fläche fällt zu einer Linie zusammen – wahrscheinlich, weil das STL-Teil weit draußen liegt: es liegt etwa ${m} m vom Ursprung seiner Datei – so weit draußen sind die Punkte zu grob gerastert für Facetten, die schmaler sind als die Toleranz (${toleranz.toLocaleString(gebiet())} mm). Kleinere Toleranz versuchen oder in der Quelle an den Ursprung legen und neu importieren (Verschieben in Formwerk ändert die gespeicherten Punkte nicht)`
              : WERKSTATT_TEXTE.weitDraussen(String(m), toleranz.toLocaleString(gebiet())),
            { reparierbar: false },
          );
        }
        throw new NetzFehler("unbekannt", tr("Umwandlung: eine Fläche fällt zu einer Linie zusammen"), { reparierbar: false });
      }
  if (toleranzMax > Math.max(4 * toleranz, 1e-3))
    throw new NetzFehler("unbekannt", tr`Umwandlung: Kanten passen nur auf ${toleranzMax.toPrecision(2)} mm zusammen (Toleranz ${toleranz} mm)`, { reparierbar: false });

  function aufbauen() {
    const kanten: Kante[] = [];
    const strecke = new Map<string, [number, boolean][]>(); // „a,b“ (Netzpunkte) → Kanten in Richtung a→b
    const geteilt: { k: Kette; bogen: boolean; zr: number; teil: number[] }[] = [];
    for (const k of ketten) {
      const fa = flaechen[k.ra], fb = flaechen[k.rb];
      // Kreisbogen: Drehfläche an einer Ebene quer zur Achse (nach der Ebene der Analyse – die Ebene eines einzelnen
      // Dreiecks kippt beim Einrasten leicht) oder an einer Drehfläche mit derselben Achse (Rahmen: die erste)
      let zr = -1;
      if (fa.art === "dreh" && fb.art === "dreh") {
        // gleiche Achse heißt noch nicht Kreis: zwei Teile derselben Rundung grenzen auch längs einer Mantellinie
        const z = k.punkte.map((v) => hoeheAuf(fa, q(v)));
        zr = gleicheAchse(fa, fb) && Math.max(...z) - Math.min(...z) <= 2 * toleranz ? k.ra : -1;
      }
      else if (fa.art === "dreh" || fb.art === "dreh") {
        const [d, e] = fa.art === "dreh" ? [k.ra, k.rb] : [k.rb, k.ra];
        if (Math.abs(dot(regionen[e].ebene!.normale, (flaechen[d] as Dreh).a)) >= KAPPE) zr = d;
      }
      const bogen = zr >= 0;
      // Teilungspunkte (Indizes in punkte)
      let teil: number[];
      const n = k.punkte.length;
      if (bogen) {
        teil = [0];
        for (let i = 1; i < n - 1; i++) if (istEcke(k.punkte[i])) teil.push(i);
        teil.push(n - 1);
      } else {
        teil = [0];
        const innen = new Set<number>();
        for (let i = 1; i < n - 1; i++) if (istEcke(k.punkte[i])) innen.add(i);
        // Douglas–Peucker zwischen festen Teilungspunkten
        const fixe = [0, ...[...innen].sort((a, b) => a - b), n - 1];
        if (k.geschlossen && fixe.length === 2) {
          // geschlossene Kette ohne Ecke: am fernsten Punkt teilen
          let best = 1, bd = -1;
          for (let i = 1; i < n - 1; i++) {
            const d = len(sub(q(k.punkte[i]), q(k.punkte[0])));
            if (d > bd) (bd = d), (best = i);
          }
          fixe.splice(1, 0, best);
        }
        for (let j = 0; j + 1 < fixe.length; j++) {
          const st = dp(fixe[j], fixe[j + 1]);
          teil.push(...st.slice(1));
        }
        // iterativ (Stapel): lange, gleichmäßig gekrümmte Ketten sprengten rekursiv den Aufrufstapel
        function dp(i0: number, j0: number): number[] {
          const aus = [i0], stapel: [number, number][] = [[i0, j0]];
          while (stapel.length) {
            const [i, j] = stapel.pop()!;
            let best = -1;
            if (j - i >= 2) {
              const a = q(k.punkte[i]), b = q(k.punkte[j]);
              const ab = sub(b, a), l = len(ab);
              let bd = 1e-6;
              for (let m = i + 1; m < j; m++) {
                const p = sub(q(k.punkte[m]), a);
                const d = l > 0 ? len(cross(p, ab)) / l : len(p);
                if (d > bd) (bd = d), (best = m);
              }
            }
            if (best < 0) aus.push(j);
            else stapel.push([best, j], [i, best]); // linke Hälfte zuerst
          }
          return aus;
        }
      }
      if (!bogen)
        for (let j = 0; j + 1 < teil.length; j++) if (len(sub(q(k.punkte[teil[j + 1]]), q(k.punkte[teil[j]]))) < KURZ) vereinen(k.punkte[teil[j]], k.punkte[teil[j + 1]]);
      geteilt.push({ k, bogen, zr, teil });
    }
    for (const { k, bogen, zr, teil } of geteilt) {
      const n = k.punkte.length;
      // Kanten bauen; je Kettenschritt merken, welche Kante ihn deckt (null: entfallene Kurzstrecke)
      const deckung: ([number, boolean] | null)[] = new Array(n - 1).fill(null);
      for (let j = 0; j + 1 < teil.length; j++) {
        const i0 = teil[j], i1 = teil[j + 1];
        if (!bogen && wurzel(k.punkte[i0]) === wurzel(k.punkte[i1])) continue;
        const id = kanten.length;
        let vorwaerts = true;
        if (bogen) {
          const fl = flaechen[zr] as Dreh;
          const kr = zr === k.ra ? k.rb : k.ra;
          const { z, rho } = kreisVon(zr, kr, k.punkte.slice(i0, i1 + 1));
          // Richtung der Kette um die Achse (Summe der Winkelschritte)
          let summe = 0;
          for (let i = i0; i < i1; i++) summe += winkelDiff(winkel(fl, q(k.punkte[i])), winkel(fl, q(k.punkte[i + 1])));
          vorwaerts = summe > 0;
          const [s, e] = vorwaerts ? [i0, i1] : [i1, i0];
          const ua = uVon(zr, q(k.punkte[s]), k.punkte[s]);
          let ub = uVon(zr, q(k.punkte[e]), k.punkte[e]);
          while (ub <= ua + 1e-12) ub += ZWEI_PI;
          if (k.punkte[s] === k.punkte[e] && Math.abs(ub - ua - ZWEI_PI) > 1e-9) ub = ua + ZWEI_PI;
          kanten.push({ art: "kreis", v1: wurzel(k.punkte[s]), v2: wurzel(k.punkte[e]), o: add(fl.o, mul(fl.a, z)), d: fl.a, x: fl.x, y: fl.y, r: rho, t1: ua, t2: ub, pk: new Map(), tol: TOL_MIN });
        } else {
          const v1 = wurzel(k.punkte[i0]), v2 = wurzel(k.punkte[i1]);
          const a = q(v1), b = q(v2);
          const l = len(sub(b, a));
          kanten.push({ art: "linie", v1, v2, o: a, d: mul(sub(b, a), 1 / l), x: [0, 0, 0], y: [0, 0, 0], r: 0, t1: 0, t2: l, pk: new Map(), tol: TOL_MIN });
        }
        for (let i = i0; i < i1; i++) deckung[i] = [id, vorwaerts];
      }
      // Netzstrecken → Kanten
      for (const s of k.netz) {
        const liste: [number, boolean][] = [];
        for (let i = s.i0; i < s.i1; i++) {
          if (!deckung[i]) continue;
          const [id, vw] = deckung[i]!;
          const l = liste[liste.length - 1];
          if (!l || l[0] !== id) liste.push([id, vw]);
        }
        strecke.set(`${s.von},${s.bis}`, liste);
        strecke.set(`${s.bis},${s.von}`, [...liste].reverse().map(([id, vw]) => [id, !vw] as [number, boolean]));
      }
    }
    // u eines Punkts auf der Drehfläche der Region zr: Ring [0, 2π) mit der Naht genau bei 0, Teilfläche (−π, π]
    function uVon(zr: number, p: V3, id: number): number {
      const fl = flaechen[zr] as Dreh;
      if (fl.ring && nahtPunkte.get(zr)?.has(id)) return 0;
      let u = winkel(fl, p);
      if (fl.ring && u < 0) u += ZWEI_PI;
      return u;
    }

    // ── Drähte je Fläche ──
    const draehte: Draht[][] = regionen.map(() => []);
    const naehte = new Map<number, number>(); // Region → Naht-Kante
    regionen.forEach((_, r) => {
      const fl = flaechen[r];
      const umgekehrt = fl.art === "dreh" && fl.umgekehrt;
      const ds: Draht[] = [];
      for (const s of schleifen(r)) {
        let seg = s.map((h) => [T[h], T[naechste(h)]] as [number, number]);
        if (umgekehrt) seg = seg.reverse().map(([a, b]) => [b, a]);
        const liste: [number, boolean][] = [];
        for (const [a, b] of seg)
          for (const e of strecke.get(`${a},${b}`) ?? fehlt(a, b)) {
            const l = liste[liste.length - 1];
            if (!l || l[0] !== e[0]) liste.push(e);
          }
        while (liste.length > 1 && liste[0][0] === liste[liste.length - 1][0]) liste.pop();
        ds.push({ kanten: liste });
      }
      if (fl.art === "dreh" && fl.ring) {
        const nt0 = naht.get(r)!;
        const nt = { unten: wurzel(nt0.unten), oben: wurzel(nt0.oben) };
        // unten = Schleife, die in +u läuft (Material links bei radialer Normale); ein Kreis im Rahmen einer
        // gegensinnigen Nachbar-Achse läuft andersherum
        const lauf = (d: Draht) => {
          let s = 0;
          for (const [id, vw] of d.kanten) {
            const k = kanten[id];
            if (k.art === "kreis") s += (vw ? 1 : -1) * Math.sign(dot(k.d, fl.a)) * (k.t2 - k.t1);
          }
          return s;
        };
        const [u, o2] = lauf(ds[0]) > 0 ? [ds[0], ds[1]] : [ds[1], ds[0]];
        if (!(lauf(u) > 0 && lauf(o2) < 0)) throw new NetzFehler("unbekannt", tr("Umwandlung: Ränder der Rundung laufen nicht gegensinnig"), { reparierbar: false });
        const start = (d: Draht, v: number) => {
          const i = d.kanten.findIndex(([id, vw]) => (vw ? kanten[id].v1 : kanten[id].v2) === v);
          if (i < 0) throw new NetzFehler("unbekannt", tr("Umwandlung: Nahtpunkt fehlt im Rand"), { reparierbar: false });
          return [...d.kanten.slice(i), ...d.kanten.slice(0, i)];
        };
        const vu = u.kanten.some(([id]) => kanten[id].v1 === nt.unten || kanten[id].v2 === nt.unten) ? nt.unten : nt.oben;
        const vo = vu === nt.unten ? nt.oben : nt.unten;
        const v0 = vVon(fl, q(vu)), v1 = vVon(fl, q(vo));
        if (!(v1 > v0)) throw new NetzFehler("unbekannt", tr("Umwandlung: Naht verkehrt"), { reparierbar: false });
        const id = kanten.length;
        if (fl.form === "torus")
          // Naht = Meridiankreis bei u = 0 um den Rohr-Mittelpunkt, v als Kurvenparameter
          kanten.push({ art: "kreis", v1: vu, v2: vo, o: add(fl.o, mul(fl.x, fl.r)), d: cross(fl.x, fl.a), x: fl.x, y: fl.a, r: fl.rr, t1: v0, t2: v1, pk: new Map(), tol: TOL_MIN });
        else {
          // Naht = Mantellinie bei u = 0: S(0, v), v als Kurvenparameter (|∂S/∂v| = 1)
          const mantel = norm(add(mul(fl.x, Math.sin(fl.w)), mul(fl.a, Math.cos(fl.w))));
          kanten.push({ art: "linie", v1: vu, v2: vo, o: add(fl.o, mul(fl.x, fl.r)), d: mantel, x: [0, 0, 0], y: [0, 0, 0], r: 0, t1: v0, t2: v1, pk: new Map(), tol: TOL_MIN });
        }
        naehte.set(r, id);
        draehte[r] = [{ kanten: [...start(u, vu), [id, true], ...start(o2, vo), [id, false]] }];
      } else draehte[r] = ds;
    });
    function fehlt(a: number, b: number): never {
      throw new NetzFehler("unbekannt", tr`Umwandlung: Randstück ${a}–${b} ohne Kante`, { reparierbar: false });
    }

    // ── Parameterkurven ──
    const flaechenVonKante = new Map<number, Set<number>>();
    draehte.forEach((ds, r) => {
      for (const d of ds)
        for (const [id] of d.kanten) {
          const s = flaechenVonKante.get(id) ?? new Set<number>();
          s.add(r);
          flaechenVonKante.set(id, s);
        }
    });
    const p2 = (fl: Extract<Flaeche, { art: "ebene" }>, p: V3): [number, number] => {
      const y = sub(p, fl.o);
      return [dot(y, fl.x), dot(y, fl.y)];
    };
    const v2 = (fl: Extract<Flaeche, { art: "ebene" }>, v: V3): [number, number] => {
      const a = dot(v, fl.x), b = dot(v, fl.y), l = Math.hypot(a, b);
      return l > 0 ? [a / l, b / l] : [1, 0];
    };
    kanten.forEach((k, id) => {
      for (const r of flaechenVonKante.get(id) ?? []) {
        const fl = flaechen[r];
        if (fl.art === "ebene") {
          if (k.art === "linie") {
            const a = p2(fl, k.o), b = p2(fl, add(k.o, mul(k.d, k.t2)));
            const dl = Math.hypot(b[0] - a[0], b[1] - a[1]);
            k.pk.set(r, [{ art: "linie", o: a, d: dl > 0 ? [(b[0] - a[0]) / dl, (b[1] - a[1]) / dl] : [1, 0] }]);
          } else k.pk.set(r, [{ art: "kreis", c: p2(fl, k.o), x: v2(fl, k.x), y: v2(fl, k.y), r: k.r }]);
        } else {
          if (naehte.get(r) === id) {
            k.pk.set(r, [{ art: "linie", o: [ZWEI_PI, 0], d: [0, 1] }, { art: "linie", o: [0, 0], d: [0, 1] }]);
          } else if (k.art === "kreis") {
            // Kreis quer zur Achse: Gerade v = const; im eigenen Rahmen u = t, im Rahmen einer koaxialen Nachbarfläche
            // u = φ ± t (gedrehtes x, ggf. gegensinnige Achse), um 2π verschoben in den Bereich der Fläche
            const s = dot(k.d, fl.a) < 0 ? -1 : 1;
            const phi = Math.atan2(dot(k.x, fl.y), dot(k.x, fl.x));
            const mitte = phi + (s * (k.t1 + k.t2)) / 2;
            const ziel = fl.ring ? Math.PI : 0;
            const u0 = phi + ZWEI_PI * Math.round((ziel - mitte) / ZWEI_PI);
            k.pk.set(r, [{ art: "linie", o: [u0, vVon(fl, add(k.o, mul(k.x, k.r)))], d: [s, 0] }]);
          } else {
            // Mantellinie: Gerade in (u, v) durch beide Enden (exakt auf der Mantellinie: u bleibt gleich)
            const a = k.o, b = add(k.o, mul(k.d, k.t2));
            let ua = winkel(fl, a);
            if (fl.ring && ua < 0) ua += ZWEI_PI;
            const ub = ua + winkelDiff(winkel(fl, a), winkel(fl, b));
            const va = vVon(fl, a), vb = vVon(fl, b);
            const dl = Math.hypot(ub - ua, vb - va);
            k.pk.set(r, [{ art: "linie", o: [ua, va], d: dl > 0 ? [(ub - ua) / dl, (vb - va) / dl] : [0, 1] }]);
          }
        }
      }
    });

    // ── Toleranzen aus Stichproben ──
    const kurve = (k: Kante, t: number): V3 => (k.art === "linie" ? add(k.o, mul(k.d, t)) : add(k.o, mul(add(mul(k.x, Math.cos(t)), mul(k.y, Math.sin(t))), k.r)));
    const aufFlaeche = (fl: Flaeche, pk: PK, t: number): V3 => {
      const uv: [number, number] = pk.art === "linie" ? [pk.o[0] + pk.d[0] * t, pk.o[1] + pk.d[1] * t] : [pk.c[0] + pk.r * (Math.cos(t) * pk.x[0] + Math.sin(t) * pk.y[0]), pk.c[1] + pk.r * (Math.cos(t) * pk.x[1] + Math.sin(t) * pk.y[1])];
      if (fl.art === "ebene") return add(fl.o, add(mul(fl.x, uv[0]), mul(fl.y, uv[1])));
      return drehPunkt(fl, uv[0], uv[1]);
    };
    const vTol = new Map<number, number>();
    const vMax = (v: number, x: number) => vTol.set(v, Math.max(vTol.get(v) ?? TOL_MIN, x));
    let toleranzMax = TOL_MIN;
    kanten.forEach((k) => {
      let m = 0;
      const S = k.art === "kreis" ? 16 : 4;
      for (let i = 0; i <= S; i++) {
        const t = k.t1 + ((k.t2 - k.t1) * i) / S;
        const c = kurve(k, t);
        for (const [r, pks] of k.pk) for (const pk of pks) m = Math.max(m, len(sub(c, aufFlaeche(flaechen[r], pk, t))));
      }
      k.tol = Math.max(TOL_MIN, 1.5 * m);
      // Punkte: Abstand zu Kurvenenden und Flächenpunkten an den Enden
      for (const [v, t] of [[k.v1, k.t1], [k.v2, k.t2]] as const) {
        let d = len(sub(q(v), kurve(k, t)));
        for (const [r, pks] of k.pk) for (const pk of pks) d = Math.max(d, len(sub(q(v), aufFlaeche(flaechen[r], pk, t))));
        vMax(v, Math.max(1.5 * d, k.tol));
      }
      toleranzMax = Math.max(toleranzMax, k.tol);
    });
    for (const x of vTol.values()) toleranzMax = Math.max(toleranzMax, x);
    return { kanten, draehte, vTol, toleranzMax };
  }

  // ── Volumen-Schranke ──
  let schranke = 0;
  const nT = T.length / 3;
  for (let t = 0; t < nT; t++) {
    const rg = regionen[region[t]];
    // Einrast-Weg der Ecken (verschiebt den Rand der Fläche) und Abstand der Netzpunkte von der Fläche
    let d = 0;
    for (let j = 0; j < 3; j++) d = Math.max(d, len(sub(q(T[3 * t + j]), punkt(P, T[3 * t + j]))));
    if (rg.weich) {
      /* Ebene durch die eingerasteten Ecken: nur der Einrast-Weg */
    }
    else if (rg.dreh) d = Math.max(d, rg.abweichung);
    else {
      const fl = flaechen[region[t]] as Extract<Flaeche, { art: "ebene" }>;
      for (let j = 0; j < 3; j++) d = Math.max(d, Math.abs(dot(fl.n, sub(punkt(P, T[3 * t + j]), fl.o))));
    }
    schranke += topo.A[t] * d;
  }

  // ── Solids: je Komponente eine Schale; negative Schalen sind Hohlräume der kleinsten umgebenden ──
  const teilVol = new Float64Array(topo.teile);
  const teilMin: V3[] = Array.from({ length: topo.teile }, () => [Infinity, Infinity, Infinity]);
  const teilMax: V3[] = Array.from({ length: topo.teile }, () => [-Infinity, -Infinity, -Infinity]);
  for (let t = 0; t < nT; t++) {
    const a = punkt(P, T[3 * t]), b = punkt(P, T[3 * t + 1]), c = punkt(P, T[3 * t + 2]);
    const i = topo.teil[t];
    teilVol[i] += dot(a, cross(b, c)) / 6;
    for (const p of [a, b, c]) for (let x = 0; x < 3; x++) (teilMin[i][x] = Math.min(teilMin[i][x], p[x])), (teilMax[i][x] = Math.max(teilMax[i][x], p[x]));
  }
  const aussen = [...teilVol.keys()].filter((i) => teilVol[i] > 0);
  if (!aussen.length) throw new NetzFehler("nicht-manifold", inGefuehrt() ? tr("Das STL-Teil ist nach innen gewendet (negatives Volumen) – erst das STL-Teil reparieren") : WERKSTATT_TEXTE.innen, { reparierbar: true });
  const solids = new Map<number, number[]>(aussen.map((i) => [i, [i]]));
  // Dreiecke je Komponente (für die Einschließungsprüfung)
  const teilDreiecke: number[][] = Array.from({ length: topo.teile }, () => []);
  for (let t = 0; t < nT; t++) teilDreiecke[topo.teil[t]].push(t);
  for (let i = 0; i < topo.teile; i++) {
    if (teilVol[i] > 0) continue;
    // Bounding-Box nur als Vorfilter, dann echte Einschließung: Windungszahl der Außenschale am Punkt des Hohlraums
    // (ein Rahmen um einen Würfel mit Hohlraum umfasst dessen Box, aber nicht den Hohlraum)
    const p = punkt(P, T[3 * teilDreiecke[i][0]]);
    const um = aussen
      .filter((j) => [0, 1, 2].every((x) => teilMin[j][x] <= teilMin[i][x] && teilMax[j][x] >= teilMax[i][x]))
      .filter((j) => windungszahl(P, T, teilDreiecke[j], p) > 0.5)
      .sort((a, b) => teilVol[a] - teilVol[b])[0];
    if (um === undefined) throw new NetzFehler("nicht-manifold", inGefuehrt() ? tr("Ein nach innen gewendetes Teil liegt in keinem anderen – erst das STL-Teil reparieren") : WERKSTATT_TEXTE.innenAllein, { reparierbar: true });
    solids.get(um)!.push(i);
  }

  // ── Schreiben ──
  const alleRegionen = [...regionen.keys()];
  const text = schreiben(alleRegionen, [...solids.values()]);
  const vorschau: BrepErgebnis["vorschau"] = {};
  if (o.vorschau)
    for (const art of REGION_ARTEN) {
      const rs = alleRegionen.filter((r) => regionen[r].art === art);
      if (rs.length) vorschau[art] = schreiben(rs, null);
    }
  let volumenNetz = 0;
  for (const v of teilVol) volumenNetz += v;
  return {
    text, vorschau, koerper: solids.size, flaechen: regionen.length, kanten: kanten.length, volumenNetz,
    volumenToleranz: 1.5 * schranke + 1e-9 * Math.abs(volumenNetz) + 1e-9, toleranzMax,
  };

  // BREP-Text: `solids` = je Solid die Komponenten (erste = Außenschale); null = Compound der Flächen (Vorschau)
  function schreiben(rs: number[], solidListe: number[][] | null): string {
    const c2: string[] = [], c3: string[] = [], su: string[] = [];
    const formen: { kopf: string; flags: string; unter: [number, string][] }[] = [];
    const neu = (kopf: string, flags: string, unter: [number, string][]) => (formen.push({ kopf, flags, unter }), formen.length);
    const vPos = new Map<number, number>(), kPos = new Map<number, number>(), fPos = new Map<number, number>();
    const drin = new Set(rs);
    const vertex = (v: number) => {
      let p = vPos.get(v);
      if (p === undefined) {
        const x = q(v);
        vPos.set(v, (p = neu(`Ve\n${f(vTol.get(v) ?? TOL_MIN)}\n${f(x[0])} ${f(x[1])} ${f(x[2])}\n0 0\n`, "0101101", [])));
      }
      return p;
    };
    const pkText = (pk: PK) => (pk.art === "linie" ? `1 ${f(pk.o[0])} ${f(pk.o[1])} ${f(pk.d[0])} ${f(pk.d[1])}` : `2 ${f(pk.c[0])} ${f(pk.c[1])} ${f(pk.x[0])} ${f(pk.x[1])} ${f(pk.y[0])} ${f(pk.y[1])} ${f(pk.r)}`);
    const sPos = new Map<number, number>();
    const flaecheGeo = (r: number) => {
      let p = sPos.get(r);
      if (p === undefined) {
        const fl = flaechen[r];
        su.push(
          fl.art === "ebene"
            ? `1 ${[...fl.o, ...fl.n, ...fl.x, ...fl.y].map(f).join(" ")}`
            : fl.form === "zylinder"
              ? `2 ${[...fl.o, ...fl.a, ...fl.x, ...fl.y].map(f).join(" ")} ${f(fl.r)}`
              : fl.form === "kegel"
                ? `3 ${[...fl.o, ...fl.a, ...fl.x, ...fl.y].map(f).join(" ")} ${f(fl.r)} ${f(fl.w)}`
                : `5 ${[...fl.o, ...fl.a, ...fl.x, ...fl.y].map(f).join(" ")} ${f(fl.r)} ${f(fl.rr)}`,
        );
        sPos.set(r, (p = su.length));
      }
      return p;
    };
    const kante = (id: number) => {
      let p = kPos.get(id);
      if (p !== undefined) return p;
      const k = kanten[id];
      c3.push(k.art === "linie" ? `1 ${[...k.o, ...k.d].map(f).join(" ")}` : `2 ${[...k.o, ...k.d, ...k.x, ...k.y].map(f).join(" ")} ${f(k.r)}`);
      const zeilen = [`1  ${c3.length} 0 ${f(k.t1)} ${f(k.t2)}`];
      for (const [r, pks] of k.pk) {
        if (!drin.has(r)) continue;
        const s = flaecheGeo(r);
        if (pks.length === 2) {
          c2.push(pkText(pks[0]), pkText(pks[1]));
          zeilen.push(`3  ${c2.length - 1} ${c2.length}CN ${s} 0 ${f(k.t1)} ${f(k.t2)}`);
        } else {
          c2.push(pkText(pks[0]));
          zeilen.push(`2  ${c2.length} ${s} 0 ${f(k.t1)} ${f(k.t2)}`);
        }
      }
      const a = vertex(k.v1), b = vertex(k.v2);
      p = neu(`Ed\n ${f(k.tol)} 1 1 0\n${zeilen.join("\n")}\n0\n`, k.v1 === k.v2 ? "0101100" : "0101000", [[a, "+"], [b, "-"]]);
      kPos.set(id, p);
      return p;
    };
    const flaeche = (r: number) => {
      let p = fPos.get(r);
      if (p !== undefined) return p;
      const ws: [number, string][] = [];
      for (const d of draehte[r]) {
        const ks: [number, string][] = d.kanten.map(([id, vw]) => [kante(id), vw ? "+" : "-"]);
        ws.push([neu("Wi\n", "0101100", ks), "+"]); // sprache: fest
      }
      p = neu(`Fa\n0  1e-07 ${flaecheGeo(r)} 0\n`, "0101000", ws); // sprache: fest
      fPos.set(r, p);
      return p;
    };
    const richtung = (r: number) => {
      const fl = flaechen[r];
      return fl.art === "dreh" && fl.umgekehrt ? "-" : "+";
    };
    let wurzel: number;
    if (solidListe) {
      const sos: [number, string][] = [];
      for (const teile of solidListe) {
        const shs: [number, string][] = [];
        for (const tl of teile) {
          const fs: [number, string][] = rs.filter((r) => regionen[r].teil === tl).map((r) => [flaeche(r), richtung(r)]);
          shs.push([neu("Sh\n", "0101100", fs), "+"]); // sprache: fest (BREP-Format)
        }
        sos.push([neu("So\n", "0100000", shs), "+"]); // sprache: fest
      }
      wurzel = neu("Co\n", "1100000", sos); // sprache: fest
    } else wurzel = neu("Co\n", "1100000", rs.map((r) => [flaeche(r), richtung(r)])); // sprache: fest
    const N = formen.length;
    const ref = (pos: number) => N - pos + 1;
    const teile: string[] = [
      "CASCADE Topology V3, (c) Open Cascade", // sprache: fest
      "Locations 0",
      `Curve2ds ${c2.length}`, ...c2,
      tr`Curves ${c3.length}`, ...c3,
      "Polygon3D 0",
      "PolygonOnTriangulations 0",
      tr`Surfaces ${su.length}`, ...su,
      BREP_OHNE_DREIECKE,
      "",
      `TShapes ${N}`,
    ];
    for (const fm of formen) teile.push(`${fm.kopf}\n${fm.flags}\n${fm.unter.map(([p, o]) => `${o}${ref(p)} 0 `).join("")}*`);
    teile.push("", `+${ref(wurzel)} 0`, "");
    return teile.join("\n");
  }
}

// Windungszahl einer geschlossenen Schale um p (Summe der Raumwinkel / 4π, Van Oosterom–Strackee): ≈ 1 innen,
// ≈ 0 außen – ohne Sonderfälle wie beim Strahltest (Strahl durch Kante oder Ecke)
function windungszahl(P: Float64Array, T: Uint32Array, dreiecke: readonly number[], p: V3): number {
  let w = 0;
  for (const t of dreiecke) {
    const a = sub(punkt(P, T[3 * t]), p), b = sub(punkt(P, T[3 * t + 1]), p), c = sub(punkt(P, T[3 * t + 2]), p);
    const la = len(a), lb = len(b), lc = len(c);
    w += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(a, c) * lb + dot(b, c) * la);
  }
  return w / (4 * Math.PI);
}

// Höhe (u-Achse v) des Schnittpunkts der Zylinderachse mit einer Ebene
function achsHoehe(fl: { o: V3; a: V3 }, e: { o: V3; n: V3 }): number {
  const na = dot(e.n, fl.a);
  return dot(e.n, sub(e.o, fl.o)) / na;
}
const winkelDiff = (a: number, b: number) => {
  let d = b - a;
  while (d > Math.PI) d -= ZWEI_PI;
  while (d < -Math.PI) d += ZWEI_PI;
  return d;
};

// Punkt auf alle Flächen ziehen (Gauß–Newton, Richtungen mit Eigenwert < SCHNITT bleiben frei)
function einrasten(p0: V3, flaechen: Region[]): { p: V3; rest: number } {
  if (!flaechen.length) return { p: p0, rest: 0 };
  let x = p0;
  const zeilen = (x: V3) => {
    const g: V3[] = [], r: number[] = [];
    for (const rg of flaechen) {
      if (rg.dreh) {
        const n = drehNormale(rg.dreh, x);
        if (!n) continue;
        g.push(n);
        r.push(drehAbstand(rg.dreh, x));
      } else {
        g.push(rg.ebene!.normale);
        r.push(dot(rg.ebene!.normale, x) - rg.ebene!.abstand);
      }
    }
    return { g, r };
  };
  for (let it = 0; it < 12; it++) {
    const { g, r } = zeilen(x);
    const M = [0, 0, 0, 0, 0, 0, 0, 0, 0], b: V3 = [0, 0, 0];
    g.forEach((gi, i) => {
      for (let a = 0; a < 3; a++) {
        for (let c = 0; c < 3; c++) M[3 * a + c] += gi[a] * gi[c];
        b[a] += gi[a] * r[i];
      }
    });
    const e = eigen3(M);
    let d: V3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) if (e.werte[i] > SCHNITT) d = add(d, mul(e.vektoren[i], -dot(e.vektoren[i], b) / e.werte[i]));
    x = add(x, d);
    if (len(d) < 1e-13) break;
  }
  const { r } = zeilen(x);
  return { p: x, rest: r.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
}

