// Formbaum der Referenzteile-Prüfung (erwartet.json „form“, rezept.json „eingabe.form“): derselbe Teil als CSG aus
// Grundkörpern – unabhängig von Formwerks Befehlen beschrieben. Daraus entstehen
//   1. ein feines Referenznetz über manifold-3d (eigener Netz-Kern, nicht OpenCascade) für den Formabgleich und als
//      Gegenprobe der Formeln (Netzvolumen ≈ Sollvolumen) – läuft überall, auch in der CI;
//   2. teil.scad für OpenSCAD (CGAL) als zweiten unabhängigen Kern (--scad-schreiben), Lage und Maße wie in Formwerk.
//
// Knoten (Maße in mm, Zahlen dürfen Formeln aus „werte“ sein – fall.ts rechnet sie vorher aus):
//   {quader: [x, y, z]}                       Quader ab dem Ursprung (wie OpenSCAD cube)
//   {zylinder: {r, h, r2?}}                   längs +Z ab z = 0, oben Radius r2 (Kegelstumpf, 0 = Spitze)
//   {kugel: r}                                Mitte im Ursprung
//   {torus: {R, r}}                           um Z, Rohrmitte im Abstand R
//   {prisma: {punkte: [[x, y], …], h}}        Vieleck (gegen den Uhrzeigersinn) längs +Z hochgezogen
//   {drehteil: {punkte: [[r, z], …], winkel?}} Profil (r ≥ 0) um Z gedreht, winkel ab +X gegen den Uhrzeigersinn
//   {vereinen: […]} {abziehen: [a, b, …]} {schneiden: […]} {huelle: […]}
//   {reihe: {n, schritt: [dx, dy, dz], teil}} n Kopien, je um schritt versetzt (vereint)
//   {kreismuster: {n, teil}}                  n Kopien um Z, je 360/n Grad (vereint)
// Zusätze an jedem Knoten, in dieser Reihenfolge angewandt: spiegeln [nx, ny, nz] (Ebene durch den Ursprung),
// drehen [ax, ay, az] (Grad, erst um X, dann Y, dann Z – wie OpenSCAD rotate), um [dx, dy, dz] (verschieben).

import type { FormKnoten, Vec3 } from "./fall.ts";

type ManifoldModul = Awaited<ReturnType<typeof import("manifold-3d").default>>;
type Manifold = InstanceType<ManifoldModul["Manifold"]>;

export class FormFehler extends Error {
  constructor(text: string) {
    super(text);
    this.name = "FormFehler";
  }
}

const ARTEN = ["quader", "zylinder", "kugel", "torus", "prisma", "drehteil", "vereinen", "abziehen", "schneiden", "huelle", "reihe", "kreismuster"] as const;
type Art = (typeof ARTEN)[number];
const ZUSAETZE = ["spiegeln", "drehen", "um"] as const;

function zerlegen(k: FormKnoten, wo: string): { art: Art; wert: unknown } {
  if (!k || typeof k !== "object" || Array.isArray(k)) throw new FormFehler(`${wo}: Knoten ist kein Objekt`);
  const arten = Object.keys(k).filter((s) => !(ZUSAETZE as readonly string[]).includes(s));
  if (arten.length !== 1 || !(ARTEN as readonly string[]).includes(arten[0]!)) throw new FormFehler(`${wo}: genau eine Art aus ${ARTEN.join(", ")} (gefunden: ${arten.join(", ") || "keine"})`);
  return { art: arten[0] as Art, wert: k[arten[0]!] };
}
const zahl = (x: unknown, wo: string): number => {
  if (typeof x !== "number" || !Number.isFinite(x)) throw new FormFehler(`${wo}: Zahl erwartet`);
  return x;
};
const vec3 = (x: unknown, wo: string): Vec3 => {
  if (!Array.isArray(x) || x.length !== 3) throw new FormFehler(`${wo}: [x, y, z] erwartet`);
  return x.map((v, i) => zahl(v, `${wo}[${i}]`)) as Vec3;
};
const punkte2 = (x: unknown, wo: string): [number, number][] => {
  if (!Array.isArray(x) || x.length < 3) throw new FormFehler(`${wo}: mindestens drei Punkte [x, y]`);
  return x.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 2) throw new FormFehler(`${wo}[${i}]: [x, y] erwartet`);
    return [zahl(p[0], `${wo}[${i}][0]`), zahl(p[1], `${wo}[${i}][1]`)];
  });
};
const kinder = (x: unknown, wo: string, min = 1): FormKnoten[] => {
  if (!Array.isArray(x) || x.length < min) throw new FormFehler(`${wo}: Liste mit mindestens ${min} Knoten`);
  return x as FormKnoten[];
};
const feld = (x: unknown, name: string, wo: string): unknown => {
  if (!x || typeof x !== "object") throw new FormFehler(`${wo}: Objekt erwartet`);
  return (x as Record<string, unknown>)[name];
};

// Segmente für einen Kreis vom Radius r bei höchstens `sehne` mm Sehnenfehler (Pfeilhöhe r·(1 − cos(π/n)))
export function segmenteFuer(r: number, sehne: number, min = 24, max = 720): number {
  if (!(r > sehne)) return min;
  return Math.max(min, Math.min(max, Math.ceil(Math.PI / Math.acos(1 - sehne / r))));
}
export const pfeilhoehe = (r: number, n: number) => r * (1 - Math.cos(Math.PI / n));

/** Größter Radius im Baum (Kreise, Kugeln, Tori, Drehteile) – für die Pfeilhöhe des OpenSCAD-Netzes. */
export function groessterRadius(k: FormKnoten, wo = "form"): number {
  const { art, wert } = zerlegen(k, wo);
  switch (art) {
    case "zylinder":
      return Math.max(zahl(feld(wert, "r", wo), `${wo}.r`), Number(feld(wert, "r2", wo) ?? 0));
    case "kugel":
      return zahl(wert, wo);
    case "torus":
      return zahl(feld(wert, "R", wo), `${wo}.R`) + zahl(feld(wert, "r", wo), `${wo}.r`);
    case "drehteil":
      return Math.max(...punkte2(feld(wert, "punkte", wo), `${wo}.punkte`).map((p) => p[0]));
    case "vereinen":
    case "abziehen":
    case "schneiden":
    case "huelle":
      return Math.max(0, ...kinder(wert, wo).map((c, i) => groessterRadius(c, `${wo}.${art}[${i}]`)));
    case "reihe":
    case "kreismuster":
      return groessterRadius(feld(wert, "teil", wo) as FormKnoten, `${wo}.${art}.teil`);
    default:
      return 0;
  }
}

// ── manifold-3d ──────────────────────────────────────────────────────────────────────────────────────────

let modul: Promise<ManifoldModul> | null = null;
export function manifold(): Promise<ManifoldModul> {
  modul ??= import("manifold-3d").then(async (m) => {
    const M = await m.default();
    M.setup();
    return M;
  });
  return modul;
}

export interface FormNetz {
  positionen: Float32Array;
  indizes: Uint32Array;
  volumen: number; // manifold (exakt fürs Netz)
  flaeche: number;
  pfeilhoehe: number; // größter Abstand der Netzfläche von der gemeinten Fläche (Kreise innen eingeschrieben)
  // Obere Schranke für |V(Netz) − V(genau)| in mm³ – für dieses Netz und für teil.scad ($fn = SCAD_FN), siehe unten
  schranke: number;
  schrankeScad: number;
}

// Wie weit ein Vieleck-Netz eines Grundkörpers höchstens innen von der gemeinten Fläche liegt (Spalt, mm) – bei n
// Segmenten je Kreis. Die Ecken liegen auf der Fläche (eingeschrieben): Zylinder und Kegel die Pfeilhöhe des größten
// Kreises. Kugeln liegen in zwei Richtungen zurück: OpenSCAD (Breitenkreise, Vierecke) genau 2 × Pfeilhöhe, manifold
// (geodätisch aus dem Oktaeder, ungleiche Dreiecke) gemessen bis 2,69 × – gerechnet mit 3. Tori: Rohr- plus
// Umlaufkreis (gemessen bis 1,002 × der Summe – gerechnet mit 1,05).
const spaltZylinder = (r: number, n: number) => pfeilhoehe(r, n);
const spaltKugel = (r: number, n: number, manifoldKugel: boolean) => (manifoldKugel ? 3 : 2) * pfeilhoehe(r, n);
const spaltTorus = (R: number, r: number, nRohr: number, nUm: number) => 1.05 * (pfeilhoehe(r, nRohr) + pfeilhoehe(R + r, nUm));

/** Den Baum mit manifold-3d bauen: je Kreis so viele Segmente, dass die Pfeilhöhe ≤ `sehne` bleibt (oder genau `segmente`).
 *
 *  Dazu die Schranke für den Volumenfehler der Vielecke, für dieses Netz und für teil.scad ($fn = SCAD_FN): je
 *  gekrümmtem Grundkörper Spalt × gekrümmte Fläche (Mantel, Kugel, Torus, Drehfläche; Kopien einzeln). Das Netz liegt
 *  innen an der Fläche, der Unterschied je Grundkörper ist eine Schale höchstens so dick wie der Spalt; Vereinen,
 *  Abziehen und Schneiden setzen nur Teile dieser Grundkörper zusammen, ihr Fehler ist höchstens die Summe. Eine Hülle
 *  bekommt neue Flächen (ihre Seiten liegen an den Vielecken an): dort 2 × größter Spalt der Teile × Fläche der Hülle. */
export async function formNetz(baum: FormKnoten, o: { sehne?: number; segmente?: number } = {}): Promise<FormNetz> {
  const M = await manifold();
  const weg: { delete(): void }[] = [];
  const merken = <T extends { delete(): void }>(m: T): T => (weg.push(m), m);
  // Kugeln (geodätisch aus dem Oktaeder) haben ungleiche Dreiecke: doppelt so viele Segmente
  const seg = (r: number, kugel = false) => o.segmente ?? (kugel ? 2 : 1) * segmenteFuer(r, o.sehne ?? 0.002);
  // je Knoten: das Netz, Schranke und größter Spalt – für dieses Netz und für OpenSCAD
  interface Gebaut {
    m: Manifold;
    s: number;
    sScad: number;
    spalt: number;
    spaltScad: number;
  }
  const blatt = (m: Manifold, flaeche: number, spalt: number, spaltScad: number): Gebaut => ({ m: merken(m), s: spalt * flaeche, sScad: spaltScad * flaeche, spalt, spaltScad });
  const bauen = (k: FormKnoten, wo: string): Gebaut => {
    const { art, wert } = zerlegen(k, wo);
    let g: Gebaut;
    switch (art) {
      case "quader":
        g = blatt(M.Manifold.cube(vec3(wert, wo)), 0, 0, 0);
        break;
      case "zylinder": {
        const r = zahl(feld(wert, "r", wo), `${wo}.r`), h = zahl(feld(wert, "h", wo), `${wo}.h`);
        const r2 = feld(wert, "r2", wo) === undefined ? r : zahl(feld(wert, "r2", wo), `${wo}.r2`);
        const rMax = Math.max(r, r2), n = seg(rMax);
        // Mantel des Kegelstumpfs: π (r + r2) · Mantellinie
        g = blatt(M.Manifold.cylinder(h, r, r2, n), Math.PI * (r + r2) * Math.hypot(h, r - r2), spaltZylinder(rMax, n), spaltZylinder(rMax, SCAD_FN));
        break;
      }
      case "kugel": {
        const r = zahl(wert, wo), n = seg(r, true);
        g = blatt(M.Manifold.sphere(r, n), 4 * Math.PI * r * r, spaltKugel(r, n, true), spaltKugel(r, SCAD_FN, false));
        break;
      }
      case "torus": {
        const R = zahl(feld(wert, "R", wo), `${wo}.R`), r = zahl(feld(wert, "r", wo), `${wo}.r`);
        const nRohr = seg(r), nUm = seg(R + r);
        const kreis = merken(M.CrossSection.circle(r, nRohr));
        const versetzt = merken(kreis.translate([R, 0]));
        g = blatt(M.Manifold.revolve(versetzt, nUm), 4 * Math.PI * Math.PI * R * r, spaltTorus(R, r, nRohr, nUm), spaltTorus(R, r, SCAD_FN, SCAD_FN));
        break;
      }
      case "prisma":
        g = blatt(M.Manifold.extrude([punkte2(feld(wert, "punkte", wo), `${wo}.punkte`)], zahl(feld(wert, "h", wo), `${wo}.h`)), 0, 0, 0);
        break;
      case "drehteil": {
        const p = punkte2(feld(wert, "punkte", wo), `${wo}.punkte`);
        const w = feld(wert, "winkel", wo) === undefined ? 360 : zahl(feld(wert, "winkel", wo), `${wo}.winkel`);
        const rMax = Math.max(...p.map((q) => q[0])), n = seg(rMax);
        // gekrümmt sind die Kegel und Zylinder aus Profilkanten mit Höhe; waagrechte Kanten drehen sich zu ebenen Ringen
        let flaeche = 0;
        p.forEach((a, i) => {
          const b = p[(i + 1) % p.length]!;
          if (a[1] !== b[1]) flaeche += (Math.PI * (a[0] + b[0]) * Math.hypot(b[0] - a[0], b[1] - a[1]) * w) / 360;
        });
        g = blatt(M.Manifold.revolve([p], n, w), flaeche, spaltZylinder(rMax, n), spaltZylinder(rMax, SCAD_FN));
        break;
      }
      case "vereinen":
      case "abziehen":
      case "schneiden":
      case "huelle": {
        const teile = kinder(wert, wo, art === "abziehen" ? 2 : 1).map((c, i) => bauen(c, `${wo}.${art}[${i}]`));
        const ms = teile.map((t) => t.m);
        const m = merken(art === "vereinen" ? M.Manifold.union(ms) : art === "abziehen" ? M.Manifold.difference(ms) : art === "schneiden" ? M.Manifold.intersection(ms) : M.Manifold.hull(ms));
        const spalt = Math.max(0, ...teile.map((t) => t.spalt)), spaltScad = Math.max(0, ...teile.map((t) => t.spaltScad));
        if (art === "huelle") {
          const a = m.surfaceArea();
          g = { m, s: 2 * spalt * a, sScad: 2 * spaltScad * a, spalt, spaltScad };
        } else g = { m, s: teile.reduce((x, t) => x + t.s, 0), sScad: teile.reduce((x, t) => x + t.sScad, 0), spalt, spaltScad };
        break;
      }
      case "reihe":
      case "kreismuster": {
        const n = zahl(feld(wert, "n", wo), `${wo}.n`);
        if (!Number.isInteger(n) || n < 1 || n > 500) throw new FormFehler(`${wo}.n: ganze Zahl 1 … 500`);
        const teil = bauen(feld(wert, "teil", wo) as FormKnoten, `${wo}.teil`);
        const schritt = art === "reihe" ? vec3(feld(wert, "schritt", wo), `${wo}.schritt`) : null;
        const kopien = Array.from({ length: n }, (_, i) => merken(schritt ? teil.m.translate([schritt[0] * i, schritt[1] * i, schritt[2] * i]) : teil.m.rotate([0, 0, (360 * i) / n])));
        g = { m: merken(M.Manifold.union(kopien)), s: n * teil.s, sScad: n * teil.sScad, spalt: teil.spalt, spaltScad: teil.spaltScad };
        break;
      }
    }
    if (k.spiegeln !== undefined) g.m = merken(g.m.mirror(vec3(k.spiegeln, `${wo}.spiegeln`)));
    if (k.drehen !== undefined) g.m = merken(g.m.rotate(vec3(k.drehen, `${wo}.drehen`)));
    if (k.um !== undefined) g.m = merken(g.m.translate(vec3(k.um, `${wo}.um`)));
    return g;
  };
  try {
    const g = bauen(baum, "form");
    const m = g.m;
    const mesh = m.getMesh();
    if (m.status() !== "NoError") throw new FormFehler(`form: manifold meldet ${m.status()}`);
    const np = mesh.numProp;
    const n = mesh.vertProperties.length / np;
    const positionen = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) positionen.set(mesh.vertProperties.subarray(i * np, i * np + 3), 3 * i);
    if (!mesh.triVerts.length) throw new FormFehler("form: das Ergebnis ist leer");
    return { positionen, indizes: new Uint32Array(mesh.triVerts), volumen: m.volume(), flaeche: m.surfaceArea(), pfeilhoehe: g.spalt, schranke: g.s, schrankeScad: g.sScad };
  } finally {
    for (const x of weg.reverse()) x.delete();
  }
}

// ── OpenSCAD ─────────────────────────────────────────────────────────────────────────────────────────────

export const SCAD_FN = 96; // Segmente je Kreis in teil.scad (CGAL bleibt damit in Sekunden)
const z = (v: number) => {
  const t = Number(v.toPrecision(12));
  return Object.is(t, -0) ? "0" : String(t);
};
const v3 = (v: readonly number[]) => `[${v.map(z).join(", ")}]`;

/** Den Baum als OpenSCAD-Text (teil.scad). */
export function scadText(baum: FormKnoten, kopf: string[] = []): string {
  const zeilen: string[] = [...kopf.map((k) => `// ${k}`), `$fn = ${SCAD_FN};`, ""];
  const schreiben = (k: FormKnoten, tiefe: number, wo: string) => {
    const e = "  ".repeat(tiefe);
    const { art, wert } = zerlegen(k, wo);
    let vor = "";
    if (k.um !== undefined) vor += `translate(${v3(vec3(k.um, `${wo}.um`))}) `;
    if (k.drehen !== undefined) vor += `rotate(${v3(vec3(k.drehen, `${wo}.drehen`))}) `;
    if (k.spiegeln !== undefined) vor += `mirror(${v3(vec3(k.spiegeln, `${wo}.spiegeln`))}) `;
    const blatt = (s: string) => zeilen.push(`${e}${vor}${s};`);
    const gruppe = (kopfText: string, liste: FormKnoten[]) => {
      zeilen.push(`${e}${vor}${kopfText} {`);
      liste.forEach((c, i) => schreiben(c, tiefe + 1, `${wo}.${art}[${i}]`));
      zeilen.push(`${e}}`);
    };
    switch (art) {
      case "quader":
        return blatt(`cube(${v3(vec3(wert, wo))})`);
      case "zylinder": {
        const r = zahl(feld(wert, "r", wo), `${wo}.r`), h = zahl(feld(wert, "h", wo), `${wo}.h`);
        const r2 = feld(wert, "r2", wo);
        return blatt(r2 === undefined ? `cylinder(h = ${z(h)}, r = ${z(r)})` : `cylinder(h = ${z(h)}, r1 = ${z(r)}, r2 = ${z(zahl(r2, `${wo}.r2`))})`);
      }
      case "kugel":
        return blatt(`sphere(r = ${z(zahl(wert, wo))})`);
      case "torus":
        return blatt(`rotate_extrude() translate([${z(zahl(feld(wert, "R", wo), `${wo}.R`))}, 0]) circle(r = ${z(zahl(feld(wert, "r", wo), `${wo}.r`))})`);
      case "prisma": {
        const p = punkte2(feld(wert, "punkte", wo), `${wo}.punkte`);
        return blatt(`linear_extrude(height = ${z(zahl(feld(wert, "h", wo), `${wo}.h`))}) polygon([${p.map((q) => `[${z(q[0])}, ${z(q[1])}]`).join(", ")}])`);
      }
      case "drehteil": {
        const p = punkte2(feld(wert, "punkte", wo), `${wo}.punkte`);
        const w = feld(wert, "winkel", wo);
        return blatt(`rotate_extrude(${w === undefined ? "" : `angle = ${z(zahl(w, `${wo}.winkel`))}`}) polygon([${p.map((q) => `[${z(q[0])}, ${z(q[1])}]`).join(", ")}])`);
      }
      case "vereinen":
        return gruppe("union()", kinder(wert, wo));
      case "abziehen":
        return gruppe("difference()", kinder(wert, wo, 2));
      case "schneiden":
        return gruppe("intersection()", kinder(wert, wo));
      case "huelle":
        return gruppe("hull()", kinder(wert, wo));
      case "reihe": {
        const n = zahl(feld(wert, "n", wo), `${wo}.n`), s = vec3(feld(wert, "schritt", wo), `${wo}.schritt`);
        zeilen.push(`${e}${vor}for (i = [0 : ${n - 1}]) translate(i * ${v3(s)}) {`);
        schreiben(feld(wert, "teil", wo) as FormKnoten, tiefe + 1, `${wo}.reihe.teil`);
        return void zeilen.push(`${e}}`);
      }
      case "kreismuster": {
        const n = zahl(feld(wert, "n", wo), `${wo}.n`);
        zeilen.push(`${e}${vor}for (i = [0 : ${n - 1}]) rotate([0, 0, i * 360 / ${n}]) {`);
        schreiben(feld(wert, "teil", wo) as FormKnoten, tiefe + 1, `${wo}.kreismuster.teil`);
        return void zeilen.push(`${e}}`);
      }
    }
  };
  schreiben(baum, 0, "form");
  return `${zeilen.join("\n")}\n`;
}
