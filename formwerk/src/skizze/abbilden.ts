// Freie Skizze unter einer Matrix (Verschieben, Drehen, Skalieren, Spiegeln einer Skizze ohne Bezug).
//
// Die neue Ebene kommt aus den Bildern der Ebenenachsen X = M·x und Y = M·v: Ursprung M·o, xRichtung X/|X|, Normale
// ±(X × Y)/|X × Y| (Vorzeichen von det M – so bleibt die Spiegel-Konvention: Normale = M·n bei orthogonalem M). In diesen
// Achsen wirkt M in der Ebene als obere Dreiecksmatrix A = [[a, b], [0, c]] mit a = |X| > 0.
// - c < 0 (gespiegelt): v → −v vorweg (Bögen tauschen a/b, Winkel ihre Linien, Versatz die Seite), dann c > 0.
// - Ähnlich (b ≈ 0, a ≈ c): Drehung × s – Kreise, Bögen, Maße (× s) und Bedingungen gehen mit. s ist der Maßstab in der
//   Ebene, nicht ∛|det M| (eine Skizze auf dem Bett unter „z × 3“ bleibt gleich groß).
// - Sonst (ungleichmäßig, Scherung): Punkte und Maßlagen exakt mit A, Längenmaße und Winkel neu gemessen. Abgelehnt mit
//   Meldung: Kreise und Bögen (würden Ellipsen), Versatz (der Abstand wäre nicht mehr überall gleich) und Bedingungen,
//   die danach nicht mehr gelten (rechtwinklig, gleich, waagrecht …) – statt einer stillen Näherung.

import type { Ebene, Matrix4 } from "../kern2/protokoll.ts";
import { anwenden, einheit, kreuz, laenge, mal, punkt, richtungAnwenden } from "../werkzeuge/mathe.ts";
import { BEDINGUNG_NAMEN } from "./bedingungen.ts";
import type { SkizzenModell } from "./modell.ts";
import { tr } from "../sprache/sprache.ts";

const det3 = (m: Matrix4) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
const TOL = 1e-9;

// Gleichmäßig × s: Längen (Abstand, Länge, Radius, Versatz …) und Lage × s, Winkel bleiben – sonst zöge das nächste
// Lösen die Skizze auf die alten Maße zurück
export function skizzeSkaliert(m: SkizzenModell, s: number): SkizzenModell {
  if (Math.abs(s - 1) <= 1e-12) return m;
  return {
    ...m,
    punkte: m.punkte.map((p) => ({ ...p, u: p.u * s, v: p.v * s })),
    elemente: m.elemente.map((e) => (e.r === undefined ? e : { ...e, r: e.r * s })),
    masse: m.masse.map((x) => ({ ...x, wert: x.art === "winkel" ? x.wert : x.wert * Math.abs(s), lage: [x.lage[0] * s, x.lage[1] * s] as [number, number] })),
  };
}
// Gespiegelt: v → −v. Bögen laufen dann im Uhrzeigersinn (a und b tauschen), Winkel (gegen den Uhrzeigersinn von a
// nach b) tauschen ihre Linien, ein Versatz wechselt die Seite.
export function skizzeGespiegelt(m: SkizzenModell): SkizzenModell {
  return {
    ...m,
    punkte: m.punkte.map((p) => ({ ...p, v: -p.v + 0 })),
    elemente: m.elemente.map((e) => (e.art === "bogen" ? { ...e, p: [e.p[0], e.p[2], e.p[1]] } : e)),
    masse: m.masse.map((x) => ({
      ...x,
      lage: [x.lage[0], -x.lage[1] + 0] as [number, number],
      ...(x.art === "winkel" && { refs: [x.refs[1], x.refs[0]] }),
      ...(x.art === "versatz" && { seite: (x.seite ?? 1) === 1 ? (-1 as const) : (1 as const) }),
    })),
  };
}

type P2 = readonly [number, number];
const sub = (a: P2, b: P2): [number, number] => [a[0] - b[0], a[1] - b[1]];
const kr = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const sk = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const lg = (a: P2) => Math.hypot(a[0], a[1]);

export function skizzeAbbilden(e: Ebene, modell: SkizzenModell, m: Matrix4): { ebene: Ebene; modell: SkizzenModell } | { fehler: string } {
  const y0 = kreuz(e.normale, e.xRichtung);
  const X = richtungAnwenden(m, e.xRichtung), Y = richtungAnwenden(m, y0);
  const c3 = kreuz(X, Y);
  const a = laenge(X);
  if (!(a > TOL) || !(laenge(c3) > TOL * a * laenge(Y))) return { fehler: tr("Die Skizze fällt dabei auf eine Linie zusammen") };
  const x1 = einheit(X);
  const n1 = mal(einheit(c3), Math.sign(det3(m)) || 1);
  const y1 = kreuz(n1, x1);
  const ebene: Ebene = { ursprung: anwenden(m, e.ursprung), normale: n1, xRichtung: x1 };
  let b = punkt(Y, x1), c = punkt(Y, y1);
  let mod = modell;
  if (c < 0) {
    mod = skizzeGespiegelt(mod);
    b = -b;
    c = -c;
  }
  if (Math.abs(b) <= TOL * a && Math.abs(a - c) <= TOL * a) return { ebene, modell: skizzeSkaliert(mod, (a + c) / 2) };
  const fehler = verzerrtFehler(mod, a, b, c);
  if (fehler) return { fehler };
  return { ebene, modell: verzerrt(mod, a, b, c) };
}

const ABLEHNUNG = tr("Ungleichmäßig skalieren geht hier nicht");
function verzerrtFehler(m: SkizzenModell, a: number, b: number, c: number): string | null {
  if (m.elemente.some((e) => e.art !== "linie")) return tr`${ABLEHNUNG}: Kreise und Bögen würden zu Ellipsen – nur gleichmäßig skalieren`;
  if (m.masse.some((x) => x.art === "versatz")) return tr`${ABLEHNUNG}: ein Versatz hätte danach nicht mehr überall denselben Abstand`;
  const neu = verzerrt(m, a, b, c);
  const kaputt = m.bedingungen.filter((x) => !x.vorschlag && !gilt(neu, x)); // Vorschläge wirken nicht, also prüft sie nichts
  if (kaputt.length) {
    const namen = [...new Set(kaputt.map((x) => BEDINGUNG_NAMEN[x.art]))].map((t) => `„${t}“`).join(", ");
    return tr`${ABLEHNUNG}: ${namen} gälte danach nicht mehr (${kaputt.length} Bedingung${kaputt.length === 1 ? "" : "en"}) – gleichmäßig skalieren oder die Bedingungen erst löschen`;
  }
  return null;
}

// Punkte und Maßlagen × A, Längenmaße und Winkel aus der neuen Geometrie
function verzerrt(m: SkizzenModell, a: number, b: number, c: number): SkizzenModell {
  const A = (u: number, v: number): [number, number] => [a * u + b * v + 0, c * v + 0];
  const punkte = m.punkte.map((p) => {
    const [u, v] = A(p.u, p.v);
    return { ...p, u, v };
  });
  const neu: SkizzenModell = { ...m, punkte };
  const masse = m.masse.map((x) => {
    const w = gemessen(neu, x);
    return { ...x, lage: A(x.lage[0], x.lage[1]), ...(w !== null && { wert: w }) };
  });
  return { ...neu, masse };
}

// Lage-Nachschlag je Modell einmal (gemessen/gilt laufen je Maß bzw. Bedingung – sonst O(Bedingungen × Punkte))
const lagen = new WeakMap<SkizzenModell, ReturnType<typeof lageBauen>>();
const lageIn = (m: SkizzenModell) => {
  let x = lagen.get(m);
  if (!x) lagen.set(m, (x = lageBauen(m)));
  return x;
};
const lageBauen = (m: SkizzenModell) => {
  let groesse = 1;
  for (const p of m.punkte) groesse = Math.max(groesse, Math.abs(p.u), Math.abs(p.v));
  const l = new Map(m.punkte.map((p) => [p.n, [p.u, p.v] as P2]));
  const el = new Map(m.elemente.map((e) => [e.n, e]));
  const linie = (n: number): [P2, P2] | null => {
    const e = el.get(n);
    return e?.art === "linie" ? [l.get(e.p[0])!, l.get(e.p[1])!] : null;
  };
  return { p: (n: number) => l.get(n), linie, groesse };
};

// Istwert eines Maßes (Linien und Punkte); null = unverändert lassen
function gemessen(m: SkizzenModell, x: SkizzenModell["masse"][number]): number | null {
  const q = lageIn(m);
  const r = x.refs;
  if (x.art === "laenge") {
    const l = q.linie(r[0]);
    return l && lg(sub(l[1], l[0]));
  }
  if (x.art === "abstandX" || x.art === "abstandY") {
    const p = q.p(r[0]), s = q.p(r[1]);
    if (!p || !s) return null;
    const d = Math.abs(x.art === "abstandX" ? s[0] - p[0] : s[1] - p[1]);
    return x.wert < 0 ? -d : d;
  }
  if (x.art === "abstand") {
    const [pn, ln] = q.p(r[0]) ? [r[0], r[1]] : [r[1], r[0]];
    const p = q.p(pn)!;
    const l = q.linie(ln);
    if (l) return Math.abs(kr(sub(l[1], l[0]), sub(p, l[0]))) / lg(sub(l[1], l[0]));
    const s = q.p(ln);
    return s ? lg(sub(s, p)) : null;
  }
  if (x.art === "winkel") {
    const l1 = q.linie(r[0]), l2 = q.linie(r[1]);
    if (!l1 || !l2) return null;
    let d1 = sub(l1[1], l1[0]);
    if (x.gegenrichtung) d1 = [-d1[0], -d1[1]];
    const d2 = sub(l2[1], l2[0]);
    const w = (Math.atan2(kr(d1, d2), sk(d1, d2)) * 180) / Math.PI;
    return w < 0 ? w + 360 : w;
  }
  return null;
}

// Gilt eine Bedingung in der (verzerrten) Geometrie noch? Affin erhalten bleiben deckungsgleich, Punkt auf Linie,
// parallel, kollinear, Mittelpunkt, fest – geprüft werden die übrigen.
function gilt(m: SkizzenModell, x: SkizzenModell["bedingungen"][number]): boolean {
  const q = lageIn(m);
  const r = x.refs;
  const tol = 1e-9 * q.groesse;
  const richtung = (n: number) => {
    const l = q.linie(n);
    return l ? sub(l[1], l[0]) : null;
  };
  switch (x.art) {
    case "waagrecht":
    case "senkrecht": {
      const d = richtung(r[0]);
      return !d || Math.abs(x.art === "waagrecht" ? d[1] : d[0]) <= tol;
    }
    case "waagrechtPunkte":
    case "senkrechtPunkte": {
      const p = q.p(r[0]), s = q.p(r[1]);
      return !p || !s || Math.abs(x.art === "waagrechtPunkte" ? s[1] - p[1] : s[0] - p[0]) <= tol;
    }
    case "rechtwinklig": {
      const d1 = richtung(r[0]), d2 = richtung(r[1]);
      return !d1 || !d2 || Math.abs(sk(d1, d2)) <= tol * (lg(d1) + lg(d2));
    }
    case "gleich": {
      const d1 = richtung(r[0]), d2 = richtung(r[1]);
      return !d1 || !d2 || Math.abs(lg(d1) - lg(d2)) <= tol;
    }
    case "symmetrisch": {
      const p = q.p(r[0]), s = q.p(r[1]), d = richtung(r[2]), l = q.linie(r[2]);
      if (!p || !s || !d || !l) return true;
      const mitte: P2 = [(p[0] + s[0]) / 2, (p[1] + s[1]) / 2];
      return Math.abs(sk(sub(s, p), d)) <= tol * lg(d) * (lg(sub(s, p)) + 1) && Math.abs(kr(d, sub(mitte, l[0]))) <= tol * lg(d);
    }
    default:
      return true;
  }
}
