// Maßbild einer Skizzenbemaßung (F11 B3, Anzeige): Maßlinie, Maßhilfslinien und Pfeile in Ebenenkoordinaten – die
// Oberfläche (app/ui/Skizze.tsx) projiziert sie und zeichnet sie in --ansicht-mass, die Zahl steht an `lage`.
//
// - Länge, Abstand (zwei Punkte schräg, waagrecht abstandX, senkrecht abstandY, Punkt–Linie): Maßlinie durch die
//   Lage, parallel zur Messrichtung, Hilfslinien von den Messpunkten zu ihr, zwei Pfeile nach außen. Liegt die Zahl
//   neben der Strecke, reicht die Maßlinie bis zu ihr.
// - Radius: vom Zentrum Richtung Zahl, ein Pfeil am Umfang; Durchmesser: quer durchs Zentrum, zwei Pfeile.
// - Winkel: Bogen um den Schnittpunkt der Linien durch die Zahl, im Winkelfeld, in dem sie steht; Pfeile an den Enden.
// - Versatz und Unbestimmbares (parallele Winkel-Linien, Längen 0): null – die Oberfläche zieht nur die Bezugslinie.

import * as G from "./geom2d.ts";
import type { SkizzenModell, SkMass } from "./modell.ts";
import { elementVon, formVon, punktLage, type UV } from "./skizze.ts";

export interface MassBild {
  linien: [UV, UV][]; // Maßlinie (ein Winkelbogen als Folge kurzer Stücke) und Maßhilfslinien
  pfeile: { spitze: UV; richtung: UV }[]; // Spitze und Einheitsrichtung, in die sie zeigt
}

const plus = (a: UV, b: UV): UV => [a[0] + b[0], a[1] + b[1]];
const minus = (a: UV, b: UV): UV => [a[0] - b[0], a[1] - b[1]];
const mal = (a: UV, s: number): UV => [a[0] * s, a[1] * s];
const skalar = (a: UV, b: UV) => a[0] * b[0] + a[1] * b[1];
const kreuz = (a: UV, b: UV) => a[0] * b[1] - a[1] * b[0];
const einheit = (a: UV): UV | null => {
  const l = Math.hypot(a[0], a[1]);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : null;
};
const BOGEN_STUECKE = 32; // je Winkelbogen

// Lineares Maß von A nach B, gemessen entlang d (Einheitsvektor)
function linear(a: UV, b: UV, d: UV, lage: UV): MassBild | null {
  const n: UV = [-d[1], d[0]];
  const a2 = plus(a, mal(n, skalar(minus(lage, a), n)));
  const b2 = plus(b, mal(n, skalar(minus(lage, b), n)));
  if (G.abstand(a2, b2) <= 1e-9) return null;
  const richtung = einheit(minus(b2, a2))!;
  const linien: [UV, UV][] = [[a2, b2]];
  if (G.abstand(a, a2) > 1e-9) linien.push([a, a2]);
  if (G.abstand(b, b2) > 1e-9) linien.push([b, b2]);
  // Zahl neben der Strecke: die Maßlinie bis zu ihr verlängern
  const t = skalar(minus(lage, a2), richtung), l = G.abstand(a2, b2);
  const fuss = plus(a2, mal(richtung, t));
  if (t < 0) linien.push([fuss, a2]);
  else if (t > l) linien.push([b2, fuss]);
  return { linien, pfeile: [{ spitze: a2, richtung: mal(richtung, -1) }, { spitze: b2, richtung }] };
}

export function massBild(m: SkizzenModell, x: SkMass): MassBild | null {
  const lage: UV = [x.lage[0], x.lage[1]];
  const e0 = elementVon(m, x.refs[0]);
  const e1 = x.refs[1] !== undefined ? elementVon(m, x.refs[1]) : undefined;
  try {
    if (x.art === "laenge" && e0?.art === "linie") {
      const a = punktLage(m, e0.p[0]), b = punktLage(m, e0.p[1]);
      const d = einheit(minus(b, a));
      return d ? linear(a, b, d, lage) : null;
    }
    if ((x.art === "abstand" || x.art === "abstandX" || x.art === "abstandY") && !e0) {
      const a = punktLage(m, x.refs[0]);
      let b: UV;
      if (e1?.art === "linie") {
        // Punkt–Linie (auch zwei parallele Linien über einen Punkt der ersten): der Lotfußpunkt auf der Geraden
        const f = formVon(m, e1) as G.Linie;
        const d = einheit(minus(f.b, f.a));
        if (!d) return null;
        b = plus(f.a, mal(d, skalar(minus(a, f.a), d)));
      }
      else if (!e1 && x.refs[1] !== undefined) b = punktLage(m, x.refs[1]);
      else return null;
      const d = x.art === "abstandX" ? ([1, 0] as UV) : x.art === "abstandY" ? ([0, 1] as UV) : einheit(minus(b, a));
      return d ? linear(a, b, d, lage) : null;
    }
    if ((x.art === "radius" || x.art === "durchmesser") && e0 && e0.art !== "linie") {
      const f = formVon(m, e0) as G.Bogen | Extract<G.Form2, { art: "kreis" }>;
      let u = einheit(minus(lage, f.m)) ?? ([1, 0] as UV);
      // Bogen: steht die Zahl außerhalb seines Winkelbereichs, zeigt der Pfeil auf das nähere Ende (nicht ins Leere)
      if (f.art === "bogen") {
        const w = G.winkelVon(f.m, plus(f.m, u)), wa = G.winkelVon(f.m, f.a), sw = G.sweep(f);
        const d = (((w - wa) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (d > sw + 1e-12) {
          const zuB = d - sw, zuA = 2 * Math.PI - d;
          u = einheit(minus(zuB < zuA ? f.b : f.a, f.m))!;
        }
      }
      const p = plus(f.m, mal(u, f.r));
      const weit = Math.max(f.r, skalar(minus(lage, f.m), u)); // bis zur Zahl, mindestens bis zum Umfang
      if (x.art === "radius") return { linien: [[f.m, plus(f.m, mal(u, weit))]], pfeile: [{ spitze: p, richtung: u }] };
      const q = minus(f.m, mal(u, f.r));
      return { linien: [[q, plus(f.m, mal(u, weit))]], pfeile: [{ spitze: p, richtung: u }, { spitze: q, richtung: mal(u, -1) }] };
    }
    if (x.art === "winkel" && e0?.art === "linie" && e1?.art === "linie") {
      const f1 = formVon(m, e0) as G.Linie, f2 = formVon(m, e1) as G.Linie;
      const d1 = einheit(minus(f1.b, f1.a)), d2 = einheit(minus(f2.b, f2.a));
      if (!d1 || !d2 || Math.abs(kreuz(d1, d2)) <= 1e-9) return null;
      const t = kreuz(minus(f2.a, f1.a), d2) / kreuz(d1, d2);
      const s = plus(f1.a, mal(d1, t)); // Schnittpunkt
      const r = G.abstand(s, lage);
      const u = einheit(minus(lage, s));
      if (!u || r <= 1e-9) return null;
      // das Winkelfeld (Strahlenpaar ±d1, ±d2), in dem die Zahl steht – unter den Feldern, deren Winkel dem Maß
      // entspricht (nach einer Wertänderung kann die alte Lage im Nachbarfeld liegen; dann das bemaßte Feld, das der
      // Zahl am nächsten ist)
      const felder: { von: UV; bis: UV; w: number; drin: boolean; naehe: number }[] = [];
      for (const a of [d1, mal(d1, -1)]) for (const b of [d2, mal(d2, -1)]) {
        const [p, q] = kreuz(a, b) > 0 ? [a, b] : [b, a]; // gegen den Uhrzeigersinn von p nach q (< 180°)
        const mitte = einheit(plus(p, q)) ?? p;
        felder.push({ von: p, bis: q, w: (Math.atan2(kreuz(p, q), skalar(p, q)) * 180) / Math.PI, drin: kreuz(p, u) >= -1e-12 && kreuz(u, q) >= -1e-12, naehe: skalar(mitte, u) });
      }
      const fehl = (f: (typeof felder)[number]) => Math.abs(f.w - x.wert);
      const bester = Math.min(...felder.map(fehl));
      const passend = felder.filter((f) => fehl(f) <= bester + 1e-6);
      const feld = passend.find((f) => f.drin) ?? passend.reduce((a, b) => (b.naehe > a.naehe ? b : a));
      const von = feld.von, bis = feld.bis;
      const w0 = Math.atan2(von[1], von[0]);
      const sweep = Math.atan2(kreuz(von, bis), skalar(von, bis));
      const punkte: UV[] = Array.from({ length: BOGEN_STUECKE + 1 }, (_, i) => {
        const w = w0 + (sweep * i) / BOGEN_STUECKE;
        return [s[0] + r * Math.cos(w), s[1] + r * Math.sin(w)];
      });
      const linien = punkte.slice(1).map((p, i): [UV, UV] => [punkte[i], p]);
      const a = punkte[0], b = punkte[BOGEN_STUECKE];
      // Pfeile tangential nach außen: am Anfang im Uhrzeigersinn, am Ende gegen ihn
      return { linien, pfeile: [{ spitze: a, richtung: [von[1], -von[0]] }, { spitze: b, richtung: [-bis[1], bis[0]] }] };
    }
  } catch {
    return null; // Teile fehlen (eben gelöscht) – nur die Zahl
  }
  return null;
}
