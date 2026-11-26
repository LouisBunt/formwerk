// Volumenbilanz der Booleans über viele Fälle je Kern – kein Boolean liefert still ein falsches
// Volumen. Je Fall zwei Körper A und B (Quader, Zylinder, Kugel, Prisma, Rohr; frei, innen, bündig, fast bündig,
// berührend, knapp überlappend, getrennt, deckungsgleich, fast achsparallel gedreht und „mantel“: ein Prisma radial
// durch eine Zylinder- bzw. Rohrwand mit einer um 0,0001° … 0,05° aus der Senkrechten geneigten Seite – der gemeldete
// Fall des Deko-Lampenschirms), dann
//   V(A∪B) + V(A∩B) = V(A) + V(B)   und   V(A−B) = V(A) − V(A∩B)
// innerhalb der Toleranz (unten), dazu Sollwerte, wo sie geschlossen bekannt sind (getrennt, berührend, innen,
// achsparallele Quader, Rohr ∩ Prisma über scripts/rohrschnitt.ts). Ein in sich stimmiges, aber falsches Ergebnis (der
// Kern lässt ein Werkzeug in allen drei Booleans weg) zeigen nur die Sollwerte – darum die Kategorie „mantel“ mit Sollwert.
// Ablehnen darf ein Boolean nur, wo es die feste Liste ERWARTET nennt (Fall, Operation, Fehlercode, details.werkzeug, mit
// Grund); jede andere Ablehnung, jeder Fehler beim Aufbau oder Messen und jeder andere Fehlercode ist rot (Exit 1, auch
// ohne --streng). In den alltäglichen Kategorien (ALLTAEGLICH) darf die Ergebnisprüfung nie ablehnen. „Bekannt rot“
// (nativ) sind nur die gemessenen falschen Volumen in BEKANNT_ROT_NATIV. Beide Listen gelten für den Startwert 20261116
// und werden eng gehalten: ein Eintrag, der in den gelaufenen Fällen nicht mehr auftritt, ist ebenfalls rot (streichen).
// Nicht endliche Mess- oder Sollwerte (NaN bestünde jeden Vergleich) sind rot; eine Selbstprobe vorab schleust sie ein.
//   node scripts/volumenbilanz-test.ts                 → WASM, Stichprobe (200 Fälle, für test:ci; ~10 s)
//   node scripts/volumenbilanz-test.ts --kern=nativ    → fwkern (FW_ADDON_PATH)
//   … --voll                                           → 2000 Fälle (volle Abnahme)
//   … --faelle=N · --start=S                           → N Fälle bzw. anderer Startwert (Fehlersuche; ohne Listen)
//   … --fall=I                                         → nur Fall I (mit seinen Daten)
//   … --streng                                         → auch „bekannt rot“ (nativ, siehe unten) ist ein Fehler
//   … --liste                                          → Ablehnungen und Befunde als Listeneinträge ausgeben
// Toleranz: Beide Kerne rechnen Booleans mit SetFuzzyValue(1e-5) – Abstände darunter gelten als null, jede Fläche
// eines Ergebnisses darf also bis 1e-5 mm wandern. Eine Bilanz aus zwei Ergebnissen (A∪B und A∩B bzw. A−B und A∩B)
// weicht darum höchstens um 2 · 1e-5 · (S(A) + S(B)) ab (S = Oberfläche; die Ränder beider Ergebnisse zusammen sind
// Teile der Ränder von A und B), dazu die Volumen-Integration (toleranz, unten). Fällt ein Werkzeug weg, fehlt
// mindestens V(A∩B) – bei den Fällen hier fast immer viele Größenordnungen mehr.
import assert from "node:assert/strict";
import type { Handle, KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import { rohrPrismaSchnitt } from "./rohrschnitt.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const kernArt = arg("kern") ?? "wasm";
const voll = process.argv.includes("--voll");
const START = Number(arg("start") ?? 20261116);
const FAELLE = Number(arg("faelle") ?? (voll ? 2000 : 200));
const NUR = arg("fall") === undefined ? null : Number(arg("fall"));
const FUZZY = 1e-5; // SetFuzzyValue beider Kerne (K2)

async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") {
    const pfad = new URL("../../native/kern2/index.mjs", import.meta.url).href;
    const m = (await import(pfad)) as { erzeugeNativKern(): Promise<KernV2> };
    return m.erzeugeNativKern();
  }
  const { setOC } = await import("replicad");
  const oc = await (await import("replicad-opencascadejs")).default({ print: () => {} });
  setOC(oc);
  const { WasmKern } = await import("../src/kern2/wasm/wasmkern.ts");
  return new WasmKern();
}

// ── Zufall (fest je Fall: Startwert und Index, damit --fall=I genau Fall I baut) ─────────────────────────────────
function zufall(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Körper als Daten ────────────────────────────────────────────────────────────────────────────────────────
interface Drehung {
  achse: Vec3; // Einheitsvektor
  grad: number;
  um: Vec3;
}
type Form =
  | { art: "quader"; ecke: Vec3; groesse: Vec3 }
  | { art: "zylinder"; basis: Vec3; achse: Vec3; radius: number; hoehe: number }
  | { art: "kugel"; mitte: Vec3; radius: number }
  | { art: "prisma"; punkte: Vec3[]; richtung: Vec3; hoehe: number }
  | { art: "rohr"; basis: Vec3; aussen: number; innen: number; hoehe: number }; // längs Z, aus zwei Zylindern
type Koerper = Form & { drehung?: Drehung };
interface Fall {
  i: number;
  kategorie: string;
  a: Koerper;
  b: Koerper;
  schnittSoll?: number; // V(A∩B), wenn geschlossen bekannt
}

const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mal = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const kreuz = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const punkt = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const einheit = (a: Vec3): Vec3 => mal(a, 1 / Math.hypot(...a));

// Drehmatrix (spaltenweise wie three.js) um `achse` durch `um`
function drehMatrix(d: Drehung): Matrix4 {
  const [x, y, z] = d.achse, w = (d.grad * Math.PI) / 180, c = Math.cos(w), s = Math.sin(w), t = 1 - c;
  const R = [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
  const u = d.um, v: Vec3 = [u[0] - (R[0][0] * u[0] + R[0][1] * u[1] + R[0][2] * u[2]), u[1] - (R[1][0] * u[0] + R[1][1] * u[1] + R[1][2] * u[2]), u[2] - (R[2][0] * u[0] + R[2][1] * u[1] + R[2][2] * u[2])];
  return [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, v[0], v[1], v[2], 1];
}

// Analytisches Volumen (Drehungen ändern es nicht)
function sollVolumen(k: Koerper): number {
  switch (k.art) {
    case "quader":
      return k.groesse[0] * k.groesse[1] * k.groesse[2];
    case "zylinder":
      return Math.PI * k.radius * k.radius * k.hoehe;
    case "kugel":
      return (4 / 3) * Math.PI * k.radius ** 3;
    case "rohr":
      return Math.PI * (k.aussen * k.aussen - k.innen * k.innen) * k.hoehe;
    case "prisma": {
      let s: Vec3 = [0, 0, 0];
      for (let i = 0; i < k.punkte.length; i++) s = plus(s, kreuz(k.punkte[i], k.punkte[(i + 1) % k.punkte.length]));
      return Math.abs(punkt(mal(s, 0.5), einheit(k.richtung))) * k.hoehe;
    }
  }
}

// ── Fälle ───────────────────────────────────────────────────────────────────────────────────────────────────
const KATEGORIEN = ["frei", "innen", "buendig", "fast-buendig", "beruehrt", "knapp", "getrennt", "deckungsgleich", "fast-achsparallel", "fast-achsparallel", "mantel", "mantel"] as const;
// Kleine Winkel (Grad): die gemeldeten 0,002° und ihre Nachbarschaft, dazu Winkel bis 0,05°
const KLEINE_WINKEL = [0.002, 0.0017, 0.0011, 0.0005, 0.0001, 0.003, 0.005, 0.01, 0.02, 0.05];

function fallBauen(i: number, start = START): Fall {
  const z = zufall(start * 7919 + i * 104729);
  const zw = (a: number, b: number) => a + (b - a) * z();
  const wahl = <T>(x: readonly T[]): T => x[Math.floor(z() * x.length)];
  const kategorie = KATEGORIEN[i % KATEGORIEN.length];
  // A: meist ein achsparalleler Quader (die Lage der Flächen ist dann bekannt), sonst Zylinder längs Z oder Kugel
  const ga: Vec3 = [zw(8, 40), zw(8, 40), zw(6, 30)];
  const ea: Vec3 = [zw(-20, 0), zw(-20, 0), zw(-10, 5)];
  const aArt = kategorie === "deckungsgleich" || kategorie === "buendig" || kategorie === "fast-buendig" || kategorie === "beruehrt" ? wahl(["quader", "quader", "zylinder"] as const) : wahl(["quader", "quader", "quader", "zylinder", "kugel"] as const);
  let a: Koerper;
  if (aArt === "quader") a = { art: "quader", ecke: ea, groesse: ga };
  else if (aArt === "zylinder") a = { art: "zylinder", basis: plus(ea, [ga[0] / 2, ga[1] / 2, 0]), achse: [0, 0, 1], radius: Math.min(ga[0], ga[1]) / 2, hoehe: ga[2] };
  else a = { art: "kugel", mitte: plus(ea, mal(ga, 0.5)), radius: Math.min(...ga) / 2 };
  const mitteA: Vec3 = plus(ea, mal(ga, 0.5));
  // Hülle von A (für Kugel/Zylinder die tatsächliche)
  const minA: Vec3 = a.art === "kugel" ? plus(a.mitte, [-a.radius, -a.radius, -a.radius]) : a.art === "zylinder" ? [a.basis[0] - a.radius, a.basis[1] - a.radius, a.basis[2]] : ea;
  const maxA: Vec3 = a.art === "kugel" ? plus(a.mitte, [a.radius, a.radius, a.radius]) : a.art === "zylinder" ? [a.basis[0] + a.radius, a.basis[1] + a.radius, a.basis[2] + a.hoehe] : plus(ea, ga);
  const groesseA: Vec3 = [maxA[0] - minA[0], maxA[1] - minA[1], maxA[2] - minA[2]];

  // B als Quader mit Lage relativ zu A
  const achse = Math.floor(z() * 3); // Normale der Bezugsfläche
  const seite = z() < 0.5 ? -1 : 1;
  const quer = (k: number) => k !== achse;
  const quaderB = (tiefe: number, aussen: number, abstand = 0): Koerper => {
    // tiefe: wie weit B in A hineinragt (von der Fläche achse/seite aus), aussen: wie weit B außen übersteht,
    // abstand: Lücke zwischen der Fläche und B (dann tiefe 0)
    const g: Vec3 = [0, 0, 0], e: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      if (quer(k)) {
        g[k] = zw(0.2, 0.8) * groesseA[k];
        e[k] = minA[k] + zw(0.05, 0.95 - g[k] / groesseA[k]) * groesseA[k];
      }
    }
    const flaeche = seite > 0 ? maxA[achse] : minA[achse];
    g[achse] = tiefe + aussen;
    e[achse] = seite > 0 ? flaeche - tiefe + abstand : flaeche - aussen - abstand;
    return { art: "quader", ecke: e, groesse: g };
  };
  let b: Koerper;
  let schnittSoll: number | undefined;
  const ueberlappung = (qa: { ecke: Vec3; groesse: Vec3 }, qb: { ecke: Vec3; groesse: Vec3 }) => {
    let v = 1;
    for (let k = 0; k < 3; k++) v *= Math.max(0, Math.min(qa.ecke[k] + qa.groesse[k], qb.ecke[k] + qb.groesse[k]) - Math.max(qa.ecke[k], qb.ecke[k]));
    return v;
  };
  if (kategorie === "mantel") {
    // Der gemeldete Fall (Deko, Voronoi auf niedrigem Zylinder): ein Rohr oder Zylinder längs Z, ein Prisma radial
    // durch die Wand, das Profil in der Tangentialebene mit einer fast senkrechten Seite (Kante 0,5 … 20 mm)
    const R = zw(20, 160), wand = zw(1, 6), H = zw(20, 80);
    const A: Koerper = z() < 0.7 ? { art: "rohr", basis: [0, 0, 0], aussen: R, innen: R - wand, hoehe: H } : { art: "zylinder", basis: [0, 0, 0], achse: [0, 0, 1], radius: R, hoehe: H };
    const phi = zw(0, 2 * Math.PI), n: Vec3 = [Math.cos(phi), Math.sin(phi), 0], u: Vec3 = [-n[1], n[0], 0];
    const breite = zw(1, Math.min(30, R / 3)), kante = zw(0.5, Math.min(20, H / 3)), z0 = zw(2, H - kante - breite - 2 > 2 ? H - kante - breite - 2 : 3);
    const t = Math.tan((wahl(KLEINE_WINKEL) * (z() < 0.5 ? -1 : 1) * Math.PI) / 180);
    const rho0 = A.art === "rohr" ? A.innen - zw(0.5, 3) : R - zw(1, 5), laenge = R + zw(0.5, 3) - rho0;
    const p = (du: number, zz: number): Vec3 => [n[0] * rho0 + u[0] * du, n[1] * rho0 + u[1] * du, zz];
    const B: Koerper = { art: "prisma", punkte: [p(-breite, z0), p(breite, z0), p(breite + kante * t, z0 + kante), p(0, z0 + kante + breite), p(-breite, z0 + kante)], richtung: n, hoehe: laenge };
    // Sollwert über den Rand des Profils (rohrschnitt.ts), wenn das Profil in der Höhe des Rohrs liegt und das Prisma
    // überall bis in die Wand reicht (f ≥ 0, geprüft auf 65 Stellen quer)
    const ri = A.art === "rohr" ? A.innen : 0, us = B.punkte.map((q) => q[0] * u[0] + q[1] * u[1]), zs = B.punkte.map((q) => q[2]);
    const [u0, u1] = [Math.min(...us), Math.max(...us)];
    const reicht = Array.from({ length: 65 }, (_, j) => u0 + ((u1 - u0) * j) / 64).every((x) => Math.abs(x) < R && Math.min(rho0 + laenge, Math.sqrt(R * R - x * x)) >= Math.max(rho0, Math.sqrt(Math.max(0, ri * ri - x * x))));
    const soll = Math.min(...zs) >= 0 && Math.max(...zs) <= H && reicht ? rohrPrismaSchnitt(B.punkte, n, laenge, R, ri).schnitt : undefined;
    return { i, kategorie, a: A, b: B, schnittSoll: soll };
  }
  switch (kategorie) {
    case "frei": {
      const bArt = wahl(["quader", "zylinder", "kugel", "prisma"] as const);
      const m: Vec3 = [zw(minA[0], maxA[0]), zw(minA[1], maxA[1]), zw(minA[2], maxA[2])];
      const r = zw(2, 12);
      if (bArt === "quader") b = { art: "quader", ecke: plus(m, [-r, -r * 0.7, -r * 0.5]), groesse: [2 * r, 1.4 * r, r] };
      else if (bArt === "zylinder") b = { art: "zylinder", basis: plus(m, [0, 0, -r]), achse: einheit([zw(-1, 1), zw(-1, 1), zw(-1, 1)]), radius: r * 0.5, hoehe: 2 * r };
      else if (bArt === "kugel") b = { art: "kugel", mitte: m, radius: r * 0.7 };
      else b = prismaUm(m, r, einheit([zw(-1, 1), zw(-1, 1), zw(-1, 1)]), z);
      if (z() < 0.5) b.drehung = { achse: einheit([zw(-1, 1), zw(-1, 1), zw(-1, 1)]), grad: zw(0, 90), um: m };
      break;
    }
    case "innen": {
      const r = Math.min(...groesseA) * zw(0.1, 0.3);
      const m = a.art === "kugel" ? a.mitte : mitteA;
      const bArt = wahl(["quader", "zylinder", "kugel"] as const);
      if (bArt === "quader") b = { art: "quader", ecke: plus(m, [-r / 2, -r / 2, -r / 2]), groesse: [r, r, r] };
      else if (bArt === "zylinder") b = { art: "zylinder", basis: plus(m, [0, 0, -r / 2]), achse: [0, 0, 1], radius: r / 2, hoehe: r };
      else b = { art: "kugel", mitte: m, radius: r / 2 };
      schnittSoll = sollVolumen(b);
      break;
    }
    case "buendig":
      b = quaderB(zw(0.5, 0.6) * groesseA[achse], zw(1, 5));
      break;
    case "fast-buendig": {
      // Die Fläche von B liegt 1e-7 … 1e-3 neben der von A (innen oder außen)
      const d = 10 ** zw(-7, -3) * (z() < 0.5 ? -1 : 1);
      b = quaderB(zw(0.2, 0.6) * groesseA[achse], 0);
      if (b.art === "quader") b.groesse[achse] += d;
      if (b.art === "quader" && seite < 0) b.ecke[achse] -= d;
      break;
    }
    case "beruehrt":
      b = quaderB(0, zw(1, 8));
      if (a.art === "quader") schnittSoll = 0;
      break;
    case "knapp":
      // B ragt 1e-4 … 1e-1 mm in A hinein
      b = quaderB(10 ** zw(-4, -1), zw(1, 6));
      break;
    case "getrennt":
      b = quaderB(0, zw(1, 6), zw(0.05, 3));
      schnittSoll = 0;
      break;
    case "deckungsgleich": {
      if (a.art === "zylinder") {
        // gleicher Radius und Achse, versetzt längs der Achse
        const d = zw(-0.8, 0.8) * a.hoehe;
        b = { art: "zylinder", basis: plus(a.basis, [0, 0, d]), achse: [0, 0, 1], radius: a.radius, hoehe: a.hoehe };
        schnittSoll = Math.PI * a.radius * a.radius * Math.max(0, a.hoehe - Math.abs(d));
      } else {
        // gleicher Querschnitt, längs einer Achse versetzt (bis ganz deckungsgleich)
        const d = z() < 0.2 ? 0 : zw(-0.8, 0.8) * groesseA[achse];
        const e = [...ea] as Vec3;
        e[achse] += d;
        b = { art: "quader", ecke: e, groesse: [...ga] };
      }
      break;
    }
    default: {
      // fast achsparallel: B wie bündig, knapp oder frei, dann um einen kleinen Winkel gedreht – um eine Hauptachse
      // oder eine zufällige; oder ein Prisma mit fast senkrechten Seiten (der gemeldete Fall)
      const grad = wahl(KLEINE_WINKEL) * (z() < 0.5 ? -1 : 1);
      const lage = wahl(["buendig", "knapp", "frei", "prisma"] as const);
      if (lage === "prisma") {
        b = fastSenkrechtesPrisma(minA, maxA, grad, z);
      } else {
        b = lage === "buendig" ? quaderB(zw(0.3, 0.6) * groesseA[achse], zw(0.5, 4)) : lage === "knapp" ? quaderB(10 ** zw(-3, -1), zw(1, 4)) : quaderB(zw(0.2, 0.7) * groesseA[achse], zw(0.5, 4));
        const dreh: Vec3 = z() < 0.6 ? ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[])[Math.floor(z() * 3)] : einheit([zw(-1, 1), zw(-1, 1), zw(-1, 1)]);
        if (b.art === "quader") b.drehung = { achse: dreh, grad, um: plus(b.ecke, mal(b.groesse, zw(0, 1))) };
      }
      if (z() < 0.25) a.drehung = { achse: [0, 0, 1], grad: wahl(KLEINE_WINKEL), um: mitteA };
    }
  }
  if (schnittSoll === undefined && kategorie !== "fast-achsparallel" && a.art === "quader" && b.art === "quader" && !a.drehung && !b.drehung) schnittSoll = ueberlappung(a, b);
  return { i, kategorie, a, b, schnittSoll };
}

// Prisma um m: unregelmäßiges konvexes Vieleck (3–7 Ecken) in der Ebene ⊥ n, Höhe 2r
function prismaUm(m: Vec3, r: number, n: Vec3, z: () => number): Koerper {
  const u = einheit(Math.abs(n[0]) < 0.9 ? kreuz(n, [1, 0, 0]) : kreuz(n, [0, 1, 0])), v = kreuz(n, u);
  const ecken = 3 + Math.floor(z() * 5);
  const winkel = Array.from({ length: ecken }, () => z() * 2 * Math.PI).sort((x, y) => x - y);
  const basis = plus(m, mal(n, -r));
  const punkte = winkel.map((w) => plus(basis, plus(mal(u, r * 0.8 * Math.cos(w)), mal(v, r * 0.8 * Math.sin(w)))));
  // zu nahe Ecken (Splitterkanten) vermeiden: bei weniger als 3 brauchbaren Ecken ein Dreieck
  const gut = punkte.filter((p, i) => Math.hypot(...plus(p, mal(punkte[(i + 1) % punkte.length], -1))) > 0.3);
  return { art: "prisma", punkte: gut.length >= 3 ? gut : [plus(basis, mal(u, r)), plus(basis, mal(v, r)), plus(basis, mal(u, -r))], richtung: n, hoehe: 2 * r };
}

// Der gemeldete Fall: ein Prisma quer durch A, Profil in einer senkrechten Ebene, eine Seite um `grad` aus der
// Senkrechten geneigt (Kante 0,5 … 20 mm), längs der Normale durch A hindurch
function fastSenkrechtesPrisma(minA: Vec3, maxA: Vec3, grad: number, z: () => number): Koerper {
  const zw = (a: number, b: number) => a + (b - a) * z();
  const w = zw(0, 2 * Math.PI), n: Vec3 = [Math.cos(w), Math.sin(w), 0], u: Vec3 = [-n[1], n[0], 0];
  const m: Vec3 = [zw(minA[0], maxA[0]), zw(minA[1], maxA[1]), zw(minA[2], maxA[2])];
  const breite = zw(1, 10), unten = m[2] - zw(0.5, 5), kante = zw(0.5, 20), t = Math.tan((grad * Math.PI) / 180);
  const laenge = Math.hypot(maxA[0] - minA[0], maxA[1] - minA[1]) + 2;
  const basis = plus(m, mal(n, -laenge / 2));
  const p = (du: number, zz: number): Vec3 => [basis[0] + u[0] * du, basis[1] + u[1] * du, zz];
  return { art: "prisma", punkte: [p(-breite, unten), p(breite, unten), p(breite + kante * t, unten + kante), p(0, unten + kante + breite), p(-breite, unten + kante)], richtung: n, hoehe: laenge };
}

// ── Bauen und prüfen ────────────────────────────────────────────────────────────────────────────────────────
const k = await kernLaden();
const eigene: Handle[] = [];
const neu = (h: Handle) => (eigene.push(h), h);
async function bauen(kp: Koerper): Promise<Handle> {
  let h: Handle;
  if (kp.art === "rohr") {
    const zyl = async (r: number, z0: number, hh: number) => neu((await k.anfrage("primitiv", { def: { art: "zylinder", basis: [kp.basis[0], kp.basis[1], kp.basis[2] + z0], achse: [0, 0, 1], radius: r, hoehe: hh } })).koerper);
    h = neu((await k.anfrage("boolean", { art: "abziehen", ziel: await zyl(kp.aussen, 0, kp.hoehe), werkzeuge: [await zyl(kp.innen, -1, kp.hoehe + 2)] })).koerper);
  } else if (kp.art === "prisma") {
    const kurve = neu((await k.anfrage("kurve", { def: { art: "polylinie", punkte: kp.punkte, geschlossen: true } })).kurve);
    h = neu((await k.anfrage("hochziehen", { profil: kurve, hoehe: kp.hoehe, richtung: kp.richtung })).koerper);
  } else {
    const { drehung: _d, ...def } = kp;
    h = neu((await k.anfrage("primitiv", { def: def as never })).koerper);
  }
  if (kp.drehung) h = neu((await k.anfrage("einbacken", { handle: h, matrix: drehMatrix(kp.drehung) })).handle);
  return h;
}
// Selbstprobe (unten): ein eingeschleuster nicht endlicher Messwert – Volumen der Ergebnisse oder Fläche der Eingänge
let stoerung: { rolle: "eingang" | "ergebnis"; feld: "volumen" | "flaeche" } | null = null;
const info = async (h: Handle, rolle: "eingang" | "ergebnis") => {
  const i = await k.anfrage("info", { handle: h });
  const aus = { volumen: i.volumen, flaeche: i.flaeche, gueltig: i.gueltig, koerper: i.koerper };
  if (stoerung?.rolle === rolle) aus[stoerung.feld] = Number.NaN;
  return aus;
};

// Toleranz (siehe Kopf): Fuzzy-Anteil über die Oberflächen, dazu die Volumen-Integration. Beide Kerne integrieren
// mit festem Gauss (BRepGProp::VolumeProperties ohne Eps); schneiden sich zwei gekrümmte Flächen (schräge Zylinder,
// Kugeln), sind die Schnittkanten genähert, und das feste Gauss weicht dann bis ~5e-5 relativ ab (gemessen Fall 0:
// 0,62 mm³ bei 13 005 mm³; adaptiv mit Eps 1e-10 schließt dieselbe Bilanz auf 4e-6 mm³ – die Geometrie stimmt).
const krumm = (k: Koerper) => k.art === "zylinder" || k.art === "kugel" || k.art === "rohr";
const GAUSS_REL = 1e-4;
function toleranz(f: Fall, flaechen: number, volumen: number): number {
  return 2 * FUZZY * flaechen + (krumm(f.a) && krumm(f.b) ? GAUSS_REL : 1e-9) * volumen;
}

type Art = "vereinen" | "schneiden" | "abziehen";
const ARTEN = ["vereinen", "schneiden", "abziehen"] as const;

// ── Erwartete Ablehnungen und bekannt rot (nur Startwert 20261116) ──────────────────────────────────────────────
// Alltäglich: hier rechnet OpenCascade sicher – die Ergebnisprüfung (wasmkern.ts spurPruefen) darf dort nie ablehnen
const ALLTAEGLICH: ReadonlySet<string> = new Set(["frei", "innen", "buendig", "beruehrt", "knapp", "getrennt", "deckungsgleich"]);
// Wie ein Boolean ablehnt (am Text erkannt; der Fehlercode ist immer geometrie_fehlgeschlagen, jeder andere ist sofort
// rot): „ungueltig“ – OpenCascade baut einen ungültigen Körper (BRepCheck), „ausnahme“ – OpenCascade bricht ab,
// „spur“ – die Ergebnisprüfung findet einen verlorenen oder falsch geschnittenen Operanden
const ABLEHNUNG = { ungueltig: /kein gültiger Körper|keine gültige Geometrie/, ausnahme: /konnte das nicht berechnen|Geometrie fehlgeschlagen/, spur: /Schnittkante nicht \(ganz\) gefunden|ließ sich nicht prüfen/ } as const;
type Wie = keyof typeof ABLEHNUNG;
const GRUND: Record<Wie, string> = {
  ungueltig: "OpenCascade baut hier einen ungültigen Körper (BRepCheck) – in beiden Kernen gleich, laut abgelehnt",
  ausnahme: "OpenCascade bricht hier mit einer Ausnahme ab – laut abgelehnt",
  spur: "die Ergebnisprüfung fängt ein falsches Ergebnis (verlorener oder falsch geschnittener Operand, nachgeprüft)",
};
// [Fall, Operation, wie, details.werkzeug] je Kern (gemessen über alle 2000 Fälle). In beiden Kernen gleich: OpenCascade
// baut einen ungültigen Körper – in „frei“ (384, 588, 756, 1644, 1668) jedes Mal an einer Kugel – oder bricht ab (789).
// In den alltäglichen Kategorien darf nur stehen, was so in beiden Kernen scheitert (BEIDE, nie „spur“) – siehe unten.
type Erwartet = readonly [number, Art, Wie, number?];
const BEIDE: readonly Erwartet[] = [
  [384, "vereinen", "ungueltig"], [588, "schneiden", "ungueltig"], [588, "abziehen", "ungueltig"], [756, "schneiden", "ungueltig"], [756, "abziehen", "ungueltig"], [1644, "vereinen", "ungueltig"], // frei
  [1668, "schneiden", "ungueltig"], [1668, "abziehen", "ungueltig"],
  [159, "vereinen", "ungueltig"], [339, "vereinen", "ungueltig"], [507, "vereinen", "ungueltig"], [1587, "vereinen", "ungueltig"], // fast-buendig
  [476, "vereinen", "ungueltig"], [789, "schneiden", "ausnahme"], [1352, "abziehen", "ungueltig"], // fast-achsparallel
];
const ERWARTET: Readonly<Record<string, readonly Erwartet[]>> = START !== 20261116 ? {} : {
  // WASM: dazu die Ergebnisprüfung. Nachgeprüft (ohne Prüfung gerechnet): jedes dieser WASM-Ergebnisse ist falsch – 1647
  // und „mantel“ gegen den Sollwert, 513, 1376, 1521, 1629 gegen dieselben Körper mit dem Drehwinkel × 0, 5, 10, 25 (das
  // Volumen ist darin glatt; WASM ∩ jeweils 0 statt 0,35 / 0,14 / 0,012 / 0,070). Nativ sind 1376, 1521, 1629 richtig,
  // 513 ist dort genauso falsch und wird ebenso abgelehnt
  wasm: [
    ...BEIDE,
    [476, "abziehen", "ungueltig"],
    [1647, "vereinen", "spur"], [1647, "schneiden", "spur", 1], [1647, "abziehen", "spur", 1], // fast-buendig
    [1412, "vereinen", "spur", 1], // Loch in der Prismenwand unter dem Zylinder (Wandmitte liegt nicht auf dem Ergebnis; das Volumen merkt es nicht)
    [513, "vereinen", "spur"], [513, "schneiden", "spur"], [513, "abziehen", "spur", 1], [1376, "vereinen", "spur"], [1376, "schneiden", "spur", 1], [1376, "abziehen", "spur", 1], // fast-achsparallel
    [1521, "vereinen", "spur"], [1521, "schneiden", "spur", 1], [1521, "abziehen", "spur", 1], [1629, "vereinen", "spur"], [1629, "schneiden", "spur", 1], [1629, "abziehen", "spur", 1],
    [322, "vereinen", "spur"], [322, "schneiden", "spur"], [322, "abziehen", "spur", 1], [539, "vereinen", "spur"], [539, "schneiden", "spur", 1], [539, "abziehen", "spur", 1], // mantel
    [586, "vereinen", "spur", 1], [586, "schneiden", "spur", 1], [586, "abziehen", "spur", 1], [814, "vereinen", "spur"], [814, "schneiden", "spur", 1], [814, "abziehen", "spur", 1],
    [1223, "vereinen", "spur"], [1223, "schneiden", "spur", 1], [1223, "abziehen", "spur", 1], [1234, "vereinen", "spur"], [1234, "schneiden", "spur", 1], [1234, "abziehen", "spur", 1],
    [1235, "vereinen", "spur"], [1235, "schneiden", "spur"], [1235, "abziehen", "spur", 1], [1714, "vereinen", "spur", 1], [1714, "schneiden", "spur", 1], [1714, "abziehen", "spur", 1],
    [1834, "vereinen", "spur"], [1834, "schneiden", "spur", 1], [1834, "abziehen", "spur", 1],
  ],
  // nativ: dazu die Ergebnisprüfung (native/src/fwkern/spur.cpp) – genau die 17 Fälle, die ohne sie still falsch waren
  // (Sollwert aus rohrschnitt.ts bzw. 1647 gegen die Quader), dazu 513: ohne Prüfung ∩ 0 statt ≈0,353 mm³ (15 µm dicke
  // Überlappung auf 23,1 mm², nachgerechnet), in sich stimmig und darum ohne Sollwert unentdeckt
  nativ: [
    ...BEIDE,
    [94, "vereinen", "spur"], [94, "schneiden", "spur"], [94, "abziehen", "spur", 1], // mantel
    [322, "vereinen", "spur"], [322, "schneiden", "spur"], [322, "abziehen", "spur", 1], // mantel
    [513, "vereinen", "spur"], [513, "schneiden", "spur"], [513, "abziehen", "spur", 1], // fast-achsparallel
    [539, "vereinen", "spur"], [539, "schneiden", "spur", 1], [539, "abziehen", "spur", 1], // mantel
    [575, "vereinen", "spur"], [575, "schneiden", "spur", 1], [575, "abziehen", "spur", 1], // mantel
    [586, "vereinen", "spur", 1], [586, "schneiden", "spur", 1], [586, "abziehen", "spur", 1], // mantel
    [814, "vereinen", "spur"], [814, "schneiden", "spur", 1], [814, "abziehen", "spur", 1], // mantel
    [899, "vereinen", "spur"], [899, "schneiden", "spur"], [899, "abziehen", "spur", 1], // mantel
    [1150, "vereinen", "spur"], [1150, "schneiden", "spur"], [1150, "abziehen", "spur", 1], // mantel
    [1175, "vereinen", "spur", 1], [1175, "schneiden", "spur", 1], [1175, "abziehen", "spur", 1], // mantel
    [1223, "vereinen", "spur"], [1223, "schneiden", "spur", 1], [1223, "abziehen", "spur", 1], // mantel
    [1234, "vereinen", "spur"], [1234, "schneiden", "spur", 1], [1234, "abziehen", "spur", 1], // mantel
    [1235, "vereinen", "spur"], [1235, "schneiden", "spur"], [1235, "abziehen", "spur", 1], // mantel
    [1379, "vereinen", "spur", 1], [1379, "schneiden", "spur", 1], [1379, "abziehen", "spur", 1], // mantel
    [1647, "vereinen", "spur"], [1647, "schneiden", "spur", 1], [1647, "abziehen", "spur", 1], // fast-buendig
    [1702, "vereinen", "spur", 1], [1702, "schneiden", "spur", 1], [1702, "abziehen", "spur", 1], // mantel
    [1714, "vereinen", "spur", 1], [1714, "schneiden", "spur", 1], [1714, "abziehen", "spur", 1], // mantel
    [1834, "vereinen", "spur"], [1834, "schneiden", "spur"], [1834, "abziehen", "spur", 1], // mantel
    [1412, "vereinen", "spur", 1], // fast-achsparallel: Loch in der Prismenwand unter dem Zylinder (wie WASM)
  ],
};
// Bekannt rot (nativ): gemessene falsche Volumen, deren Ursache im C++-Teil liegt – je Fall ist und soll je Operation
// [∪, ∩, −]; als bekannt gilt ein Befund nur, wenn alle drei Volumen und Sollwerte innerhalb seiner Toleranz genau diese
// sind. Seit der Ergebnisprüfung im C++-Boolean (spur.cpp) leer; mit --streng ist jeder Befund ein Fehler.
interface BekanntRot { fall: number; ist: readonly [number, number, number]; soll: readonly [number, number, number] }
const BEKANNT_ROT_NATIV: readonly BekanntRot[] = [];
// Die alltäglichen Kategorien müssen gelingen: dort steht in der Liste nur, woran OpenCascade selbst in beiden Kernen
// gleich laut scheitert (BEIDE) – nie die Ergebnisprüfung, nie eine Ablehnung nur eines Kerns
assert.ok(BEIDE.every((e) => e[2] !== "spur"), "BEIDE: nur, woran OpenCascade selbst in beiden Kernen gleich scheitert – nie die Ergebnisprüfung");
for (const [kern, liste] of Object.entries(ERWARTET))
  for (const e of liste) {
    const kat = KATEGORIEN[e[0] % KATEGORIEN.length];
    assert.ok(!ALLTAEGLICH.has(kat) || BEIDE.includes(e), `ERWARTET.${kern}: Fall ${e[0]} ${e[1]} (${kat}) ist alltäglich – dort darf nur stehen, was in beiden Kernen gleich scheitert`);
  }

interface Befund {
  fall: Fall;
  text: string;
  aufbau?: boolean; // Grundkörper falsch – nie „bekannt“
  weggelassen?: boolean; // ein Ergebnis sieht aus wie ein Operand (oder leer), obwohl es das nicht sein dürfte
  tol?: number;
  volumen?: Partial<Record<Art, number>>;
  soll?: Record<Art, number>;
}
interface Ablehnung {
  fall: Fall;
  art: Art;
  werkzeug?: number;
  text: string;
  wie?: Wie;
  erwartet?: Erwartet;
}
const befunde: Befund[] = [];
const ablehnungen: Ablehnung[] = [];
const zaehler = new Map<string, number>();
let groessteAbweichung = 0;

async function pruefen(f: Fall): Promise<void> {
  // Aufbau und Messen ohne Ausnahme: jeder Fehler hier ist rot
  const ha = await bauen(f.a), hb = await bauen(f.b);
  const ia = await info(ha, "eingang"), ib = await info(hb, "eingang");
  const va = sollVolumen(f.a), vb = sollVolumen(f.b);
  const tol = toleranz(f, ia.flaeche + ib.flaeche, va + vb);
  // Nicht endliche Mess- und Sollwerte bestünden jeden Vergleich mit < oder > (NaN) – rot wie ein falscher Grundkörper
  const unendlich = Object.entries({ "V(A)": ia.volumen, "V(B)": ib.volumen, "S(A)": ia.flaeche, "S(B)": ib.flaeche, "Soll V(A)": va, "Soll V(B)": vb, "Soll V(A∩B)": f.schnittSoll ?? 0, Toleranz: tol }).filter(([, w]) => !Number.isFinite(w));
  if (unendlich.length) {
    befunde.push({ fall: f, text: `nicht endlich: ${unendlich.map(([n, w]) => `${n} = ${w}`).join(", ")}`, aufbau: true });
    return;
  }
  const rel = (x: number, s: number) => Math.abs(x - s) / Math.max(1, Math.abs(s));
  if (rel(ia.volumen, va) > 1e-7 || rel(ib.volumen, vb) > 1e-7) {
    befunde.push({ fall: f, text: `Grundkörper: V(A) ${ia.volumen} (soll ${va}), V(B) ${ib.volumen} (soll ${vb})`, aufbau: true });
    return;
  }
  // Alle drei Booleans; eine Ablehnung (nur geometrie_fehlgeschlagen) wird gegen ERWARTET geprüft und fehlt in der
  // Bilanz, die übrigen werden geprüft, soweit es geht
  const v: Partial<Record<Art, number>> = {};
  for (const art of ARTEN) {
    let r: { koerper: Handle };
    try {
      r = await k.anfrage("boolean", { art, ziel: ha, werkzeuge: [hb] });
    } catch (e) {
      const x = e as { code?: unknown; message?: unknown; details?: { werkzeug?: unknown } } | null;
      if (x?.code !== "geometrie_fehlgeschlagen") throw e; // Absturz, Bindung, Eingabe, Abbruch: sofort rot
      const text = String(x.message), werkzeug = typeof x.details?.werkzeug === "number" ? x.details.werkzeug : undefined;
      const wie = (Object.keys(ABLEHNUNG) as Wie[]).find((w) => ABLEHNUNG[w].test(text));
      const erwartet = (ERWARTET[kernArt] ?? []).find(([fall, a, w, wz]) => fall === f.i && a === art && w === wie && wz === werkzeug);
      ablehnungen.push({ fall: f, art, werkzeug, text, wie, erwartet });
      continue;
    }
    neu(r.koerper);
    const i = await info(r.koerper, "ergebnis");
    if (!i.gueltig) befunde.push({ fall: f, text: `${art}: ungültiger Körper` });
    else if (!Number.isFinite(i.volumen)) befunde.push({ fall: f, text: `${art}: Volumen ${i.volumen} nicht endlich` });
    else v[art] = i.volumen;
  }
  const { vereinen: vu, schneiden: vi, abziehen: vd } = v;
  const fehler: string[] = [];
  const abweichung = (d: number, text: string) => {
    groessteAbweichung = Math.max(groessteAbweichung, Math.abs(d) / tol);
    if (Math.abs(d) > tol) fehler.push(`${text} = ${d.toExponential(3)}`);
  };
  if (vu !== undefined && vi !== undefined) abweichung(vu + vi - va - vb, "V(A∪B) + V(A∩B) − V(A) − V(B)");
  if (vd !== undefined && vi !== undefined) abweichung(vd - (va - vi), "V(A−B) − (V(A) − V(A∩B))");
  if (vu !== undefined && vd !== undefined && vi === undefined) abweichung(vu - vd - vb, "V(A∪B) − V(A−B) − V(B)");
  const s = f.schnittSoll;
  if (s !== undefined) {
    if (vi !== undefined && Math.abs(vi - s) > tol) fehler.push(`V(A∩B) = ${vi} statt ${s}`);
    if (vd !== undefined && Math.abs(vd - (va - s)) > tol) fehler.push(`V(A−B) = ${vd} statt ${va - s}`);
    if (vu !== undefined && Math.abs(vu - (va + vb - s)) > tol) fehler.push(`V(A∪B) = ${vu} statt ${va + vb - s}`);
  }
  if ((vi !== undefined && vi > Math.min(va, vb) + tol) || (vu !== undefined && vu < Math.max(va, vb) - tol) || (vd !== undefined && vd < -tol)) fehler.push("Volumen außerhalb der Grenzen");
  if (!fehler.length) return;
  const wie = (x: number | undefined, y: number) => x !== undefined && Math.abs(x - y) <= tol;
  befunde.push({
    fall: f,
    text: `${fehler.join("; ")} (Toleranz ${tol.toExponential(2)}; V(A) ${va.toFixed(6)}, V(B) ${vb.toFixed(6)}, ∪ ${vu?.toFixed(6) ?? "–"}, ∩ ${vi?.toFixed(6) ?? "–"}, − ${vd?.toFixed(6) ?? "–"})`,
    weggelassen: wie(vd, va) || wie(vi, 0) || wie(vu, va) || wie(vu, vb),
    tol,
    volumen: v,
    soll: s === undefined ? undefined : { vereinen: va + vb - s, schneiden: s, abziehen: va - s },
  });
}

console.log(`Volumenbilanz – Kern ${kernArt}, ${NUR === null ? `${FAELLE} Fälle` : `Fall ${NUR}`}, Startwert ${START}`);
// Selbstprobe: ein nicht endliches Volumen der Ergebnisse bzw. eine nicht endliche Fläche der Eingänge (Toleranz) ist
// rot, statt jeden Vergleich zu bestehen – zwei überlappende Quader außerhalb der Zählung
const PROBE: Fall = { i: -1, kategorie: "selbstprobe", a: { art: "quader", ecke: [0, 0, 0], groesse: [10, 10, 10] }, b: { art: "quader", ecke: [5, 5, 5], groesse: [10, 10, 10] }, schnittSoll: 125 };
for (const [rolle, feld] of [["ergebnis", "volumen"], ["eingang", "flaeche"]] as const) {
  stoerung = { rolle, feld };
  await pruefen(PROBE);
  stoerung = null;
  const gefunden = befunde.splice(0);
  assert.ok(gefunden.length > 0 && gefunden.every((b) => b.text.includes("nicht endlich")), `Selbstprobe: ${feld} NaN (${rolle}) blieb unbemerkt – ${gefunden.map((b) => b.text).join("; ") || "kein Befund"}`);
}
assert.equal(ablehnungen.length, 0, "Selbstprobe: Ablehnung zweier überlappender Quader");
const t0 = performance.now();
const liste = NUR === null ? Array.from({ length: FAELLE }, (_, i) => i) : [NUR];
for (const i of liste) {
  const f = fallBauen(i);
  zaehler.set(f.kategorie, (zaehler.get(f.kategorie) ?? 0) + 1);
  if (NUR !== null) console.log(JSON.stringify(f));
  await pruefen(f);
  if (eigene.length > 400) await k.anfrage("freigeben", { handles: eigene.splice(0) });
}
const sek = (performance.now() - t0) / 1000;
const gelaufen = new Set(liste);
const streng = process.argv.includes("--streng");
// Ablehnungen: unerwartete und ausgebliebene erwartete
const unerwartet = ablehnungen.filter((a) => !a.erwartet);
const ausgeblieben = (ERWARTET[kernArt] ?? []).filter((e) => gelaufen.has(e[0]) && !ablehnungen.some((a) => a.erwartet === e));
// Befunde: bekannt rot nur mit genau den gemessenen Volumen und Sollwerten (siehe BEKANNT_ROT_NATIV)
const bekanntFuer = (b: Befund): BekanntRot | undefined => {
  if (kernArt !== "nativ" || streng || b.aufbau || !b.soll || b.tol === undefined) return undefined;
  const e = BEKANNT_ROT_NATIV.find((x) => x.fall === b.fall.i);
  const passt = (ist: number | undefined, soll: number) => ist !== undefined && Math.abs(ist - soll) <= b.tol!;
  return e && ARTEN.every((art, j) => passt(b.volumen?.[art], e.ist[j]) && passt(b.soll![art], e.soll[j])) ? e : undefined;
};
const bekannt = befunde.filter((b) => bekanntFuer(b));
const neuFalsch = befunde.filter((b) => !bekannt.includes(b));
const bekanntWeg = kernArt === "nativ" && !streng ? BEKANNT_ROT_NATIV.filter((e) => gelaufen.has(e.fall) && !bekannt.some((b) => b.fall.i === e.fall)) : [];
const faelleAbgelehnt = new Set(ablehnungen.map((b) => b.fall.i)), faelleFalsch = new Set(befunde.map((b) => b.fall.i));
console.log(`  Kategorien: ${[...zaehler].map(([k, n]) => `${k} ${n}`).join(", ")}`);
console.log(`  Laufzeit ${sek.toFixed(1)} s (${((sek * 1000) / liste.length).toFixed(0)} ms je Fall), Speicher ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)} MB, größte Abweichung ${groessteAbweichung.toFixed(3)} × Toleranz`);
for (const a of ablehnungen) console.log(`  ${a.erwartet ? "abgelehnt" : "✗ UNERWARTET abgelehnt"} Fall ${a.fall.i} (${a.fall.kategorie}) ${a.art}${a.werkzeug ? ` [Werkzeug ${a.werkzeug}]` : ""}${a.erwartet ? ` – ${GRUND[a.erwartet[2]]}` : ""}: ${a.text}`);
for (const e of ausgeblieben) console.log(`  ✗ erwartete Ablehnung blieb aus: Fall ${e[0]} ${e[1]} (${e[2]}) – Eintrag in ERWARTET.${kernArt} streichen`);
for (const b of neuFalsch) console.log(`  ✗ Fall ${b.fall.i} (${b.fall.kategorie}): ${b.text}`);
for (const b of bekannt) console.log(`  ✗ bekannt rot Fall ${b.fall.i} (${b.fall.kategorie}${b.weggelassen ? ", Operand weggelassen" : ""} – Ursache im C++-Teil): ${b.text}`);
for (const e of bekanntWeg) console.log(`  ✗ bekannt rot Fall ${e.fall} trat so nicht auf – Eintrag in BEKANNT_ROT_NATIV streichen oder nachziehen`);
if (process.argv.includes("--liste")) {
  // Einträge für ERWARTET und BEKANNT_ROT_NATIV aus diesem Lauf (zum Nachziehen der Listen)
  console.log(`  ERWARTET.${kernArt}:`);
  for (const a of ablehnungen) console.log(`    [${a.fall.i}, "${a.art}", "${a.wie ?? "?"}"${a.werkzeug !== undefined ? `, ${a.werkzeug}` : ""}], // ${a.fall.kategorie}`);
  console.log("  BEKANNT_ROT_NATIV:");
  for (const b of befunde) if (b.soll && b.volumen) console.log(`    { fall: ${b.fall.i}, ist: [${ARTEN.map((a) => b.volumen?.[a] ?? "undefined").join(", ")}], soll: [${ARTEN.map((a) => b.soll![a]).join(", ")}] }, // ${b.fall.kategorie}`);
}
console.log(`${liste.length - new Set([...faelleAbgelehnt, ...faelleFalsch]).size} von ${liste.length} Fällen in der Bilanz, ${faelleAbgelehnt.size} mit Ablehnung (${unerwartet.length} unerwartet), ${faelleFalsch.size} falsch (${bekannt.length} davon bekannt rot)`);
if (bekannt.length) console.log(`⚠ ${bekannt.length} bekannt rot (Kern ${kernArt}, mit --streng ein Fehler)`);
assert.equal(unerwartet.length + ausgeblieben.length, 0, `${unerwartet.length} unerwartete Ablehnungen, ${ausgeblieben.length} erwartete blieben aus (Kern ${kernArt})`);
assert.equal(neuFalsch.length + bekanntWeg.length, 0, `${neuFalsch.length} Fälle mit falscher Volumenbilanz, ${bekanntWeg.length} veraltete Einträge in BEKANNT_ROT_NATIV (Kern ${kernArt})`);
process.exit(0);
