// Weicher Zug (Proportional Editing wie Blender O) und Globale/Auswahl-Deformer (Biegen, Verjüngen, Verdrehen).
// Funktioniert identisch auf Kontrollkäfig-Positionen (number[]) UND dichten Sculpt-Netzen (Float32Array).

import type { Vec3 } from "../kern2/protokoll.ts";
import { mittenClippingAnwenden } from "./kaefig.ts";
import {
  falloffGewicht,
  type FalloffKurve,
  STANDARD_SYMMETRIE,
  type SymmetrieAchsen,
} from "./typen.ts";

export interface WeicherZugOptionen {
  anker?: Vec3;
  auswahlPunkte?: readonly number[];
  versatz?: Vec3;
  drehung?: { achse: "x" | "y" | "z" | Vec3; winkelGrad: number };
  skalierung?: number | Vec3;
  radius: number;
  kurve?: FalloffKurve;
  symmetrie?: SymmetrieAchsen;
}

export interface DeformerOptionen {
  art: "biegen" | "verjuengen" | "verdrehen";
  achse: "x" | "y" | "z";
  biegeRichtung?: "x" | "y" | "z"; // Richtung in die gebogen wird (Standard: senkrecht zur Hauptachse)
  winkelGrad?: number; // für biegen & verdrehen
  faktorStart?: number; // für verjuengen (Standard 1.0)
  faktorEnde?: number; // für verjuengen (Standard 0.25 – ideal für Hörner/Dornen!)
  potenz?: number; // Krümmungs-Exponent für verjuengen (Standard 1.0)
  bereich?: { min: Vec3; max: Vec3 };
  auswahlPunkte?: readonly number[];
  symmetrie?: SymmetrieAchsen;
}

function achseZuVektor(a: "x" | "y" | "z" | Vec3): Vec3 {
  if (Array.isArray(a)) {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  }
  return a === "x" ? [1, 0, 0] : a === "y" ? [0, 1, 0] : [0, 0, 1];
}

// Rodrigues-Rotation eines Vektors p um eine Einheitsachse k um winkelRad
function rotiereUmAchse(px: number, py: number, pz: number, k: Vec3, winkelRad: number): Vec3 {
  const c = Math.cos(winkelRad);
  const s = Math.sin(winkelRad);
  const dot = k[0] * px + k[1] * py + k[2] * pz;
  const cx = k[1] * pz - k[2] * py;
  const cy = k[2] * px - k[0] * pz;
  const cz = k[0] * py - k[1] * px;
  return [
    px * c + cx * s + k[0] * dot * (1 - c),
    py * c + cy * s + k[1] * dot * (1 - c),
    pz * c + cz * s + k[2] * dot * (1 - c),
  ];
}

// Wendet eine Weicher-Zug-Transformation an einem Zentrum an (in-place auf `pos`).
function weicherZugEinzeln(
  pos: number[] | Float32Array,
  orig: ArrayLike<number>,
  zentrum: Vec3,
  radius: number,
  kurve: FalloffKurve,
  versatz: Vec3 | undefined,
  drehung: { achse: Vec3; winkelRad: number } | undefined,
  skal: Vec3 | undefined,
  auswahlSet: Set<number> | null,
  sym: SymmetrieAchsen,
  ueberspringen: Set<number> | null = null,
): void {
  const n = Math.floor(orig.length / 3);
  for (let i = 0; i < n; i++) {
    if (ueberspringen?.has(i)) continue;
    const o = i * 3;
    const ox = orig[o]!;
    const oy = orig[o + 1]!;
    const oz = orig[o + 2]!;

    let w = 0;
    if (auswahlSet && auswahlSet.has(i)) {
      w = 1;
    } else {
      const d = Math.hypot(ox - zentrum[0], oy - zentrum[1], oz - zentrum[2]);
      w = falloffGewicht(d, radius, kurve);
    }
    if (w <= 0) continue;

    let rx = ox - zentrum[0];
    let ry = oy - zentrum[1];
    let rz = oz - zentrum[2];

    if (skal) {
      rx *= 1 + (skal[0] - 1) * w;
      ry *= 1 + (skal[1] - 1) * w;
      rz *= 1 + (skal[2] - 1) * w;
    }
    if (drehung && Math.abs(drehung.winkelRad) > 1e-9) {
      const rot = rotiereUmAchse(rx, ry, rz, drehung.achse, drehung.winkelRad * w);
      rx = rot[0];
      ry = rot[1];
      rz = rot[2];
    }

    let dx = zentrum[0] + rx - ox + (versatz ? versatz[0] * w : 0);
    const dy = zentrum[1] + ry - oy + (versatz ? versatz[1] * w : 0);
    const dz = zentrum[2] + rz - oz + (versatz ? versatz[2] * w : 0);

    // Bei X-Symmetrie + Mitten-Clipping bleiben Punkte auf X = 0 auf X = 0
    if (sym.x && sym.mittenClipping !== false && Math.abs(ox) < 1e-4) {
      dx = 0;
    }

    pos[o]! += dx;
    pos[o + 1]! += dy;
    pos[o + 2]! += dz;
  }
}

export function weicherZugAnwenden(
  positionen: number[] | Float32Array,
  opt: WeicherZugOptionen,
): void {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const kurve = opt.kurve ?? "glatt";
  const radius = Math.max(1e-6, opt.radius);
  const orig = positionen instanceof Float32Array ? new Float32Array(positionen) : positionen.slice();

  // Bestimme Ankerzentrum
  let zentrum: Vec3 = opt.anker ?? [0, 0, 0];
  let auswahlSet: Set<number> | null = null;
  if (opt.auswahlPunkte && opt.auswahlPunkte.length > 0) {
    auswahlSet = new Set(opt.auswahlPunkte);
    if (!opt.anker) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (const vi of opt.auswahlPunkte) {
        sx += orig[vi * 3]!;
        sy += orig[vi * 3 + 1]!;
        sz += orig[vi * 3 + 2]!;
      }
      zentrum = [sx / opt.auswahlPunkte.length, sy / opt.auswahlPunkte.length, sz / opt.auswahlPunkte.length];
    }
  }

  const skal: Vec3 | undefined =
    opt.skalierung === undefined
      ? undefined
      : typeof opt.skalierung === "number"
        ? [opt.skalierung, opt.skalierung, opt.skalierung]
        : opt.skalierung;

  const dreh = opt.drehung
    ? { achse: achseZuVektor(opt.drehung.achse), winkelRad: (opt.drehung.winkelGrad * Math.PI) / 180 }
    : undefined;

  weicherZugEinzeln(positionen, orig, zentrum, radius, kurve, opt.versatz, dreh, skal, auswahlSet, sym);

  // Bei aktiver X-Symmetrie: gespiegelte Partnerpunkte (auch bei Mehrfachauswahl ohne Weichen Zug!) + Falloff auf -X
  if (sym.x) {
    let spiegelAuswahlSet: Set<number> | null = null;
    if (auswahlSet && auswahlSet.size > 0) {
      const n = Math.floor(orig.length / 3);
      spiegelAuswahlSet = new Set<number>();
      for (const vi of auswahlSet) {
        const vx = orig[vi * 3]!;
        if (Math.abs(vx) <= 1e-4) continue;
        const tx = -vx;
        const ty = orig[vi * 3 + 1]!;
        const tz = orig[vi * 3 + 2]!;
        let best = -1;
        let bestD2 = 0.5 * 0.5;
        for (let vj = 0; vj < n; vj++) {
          if (auswahlSet.has(vj)) continue;
          const dx = orig[vj * 3]! - tx;
          const dy = orig[vj * 3 + 1]! - ty;
          const dz = orig[vj * 3 + 2]! - tz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = vj;
          }
        }
        if (best >= 0) spiegelAuswahlSet.add(best);
      }
    }
    if ((spiegelAuswahlSet && spiegelAuswahlSet.size > 0) || Math.abs(zentrum[0]) > 1e-4) {
      const spiegelZentrum: Vec3 = [-zentrum[0], zentrum[1], zentrum[2]];
      const spiegelVersatz: Vec3 | undefined = opt.versatz ? [-opt.versatz[0], opt.versatz[1], opt.versatz[2]] : undefined;
      const spiegelDreh = dreh
        ? { achse: [-dreh.achse[0], dreh.achse[1], dreh.achse[2]] as Vec3, winkelRad: -dreh.winkelRad }
        : undefined;
      weicherZugEinzeln(
        positionen,
        orig,
        spiegelZentrum,
        radius,
        kurve,
        spiegelVersatz,
        spiegelDreh,
        skal,
        spiegelAuswahlSet && spiegelAuswahlSet.size > 0 ? spiegelAuswahlSet : null,
        sym,
        auswahlSet,
      );
    }
  }

  mittenClippingAnwenden(positionen, sym, 1e-5);
}

// Globale / Auswahl-Deformer: Biegen, Verjüngen (Hörner/Dornen/Klingen), Verdrehen
export function deformerAnwenden(
  positionen: number[] | Float32Array,
  opt: DeformerOptionen,
): void {
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;
  const n = Math.floor(positionen.length / 3);
  const aIdx = opt.achse === "x" ? 0 : opt.achse === "y" ? 1 : 2;
  const bIdx = (aIdx + 1) % 3;
  const cIdx = (aIdx + 2) % 3;
  const auswahlSet = opt.auswahlPunkte && opt.auswahlPunkte.length > 0 ? new Set(opt.auswahlPunkte) : null;

  const aktiv = (i: number): boolean => {
    if (auswahlSet && !auswahlSet.has(i)) return false;
    if (opt.bereich) {
      const o = i * 3;
      const x = positionen[o]!;
      const y = positionen[o + 1]!;
      const z = positionen[o + 2]!;
      const b = opt.bereich;
      if (x < b.min[0] - 1e-4 || x > b.max[0] + 1e-4 || y < b.min[1] - 1e-4 || y > b.max[1] + 1e-4 || z < b.min[2] - 1e-4 || z > b.max[2] + 1e-4) {
        return false;
      }
    }
    return true;
  };

  // Bounding-Box & Zentrum der betroffenen Punkte bestimmen
  let minA = Infinity;
  let maxA = -Infinity;
  let sumB = 0;
  let sumC = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (!aktiv(i)) continue;
    const o = i * 3;
    const va = positionen[o + aIdx]!;
    if (va < minA) minA = va;
    if (va > maxA) maxA = va;
    sumB += positionen[o + bIdx]!;
    sumC += positionen[o + cIdx]!;
    count++;
  }
  if (count === 0 || maxA - minA < 1e-6) return;
  const spanA = maxA - minA;
  const mitteB = sumB / count;
  const mitteC = sumC / count;

  if (opt.art === "verjuengen") {
    const fStart = opt.faktorStart ?? 1;
    const fEnde = opt.faktorEnde ?? 0.25;
    const pot = opt.potenz ?? 1;
    for (let i = 0; i < n; i++) {
      if (!aktiv(i)) continue;
      const o = i * 3;
      const t = Math.max(0, Math.min(1, (positionen[o + aIdx]! - minA) / spanA));
      const f = fStart + (fEnde - fStart) * Math.pow(t, pot);
      positionen[o + bIdx] = mitteB + (positionen[o + bIdx]! - mitteB) * f;
      positionen[o + cIdx] = mitteC + (positionen[o + cIdx]! - mitteC) * f;
    }
  } else if (opt.art === "verdrehen") {
    const gesamtRad = ((opt.winkelGrad ?? 90) * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      if (!aktiv(i)) continue;
      const o = i * 3;
      const t = (positionen[o + aIdx]! - minA) / spanA;
      const phi = gesamtRad * t;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const db = positionen[o + bIdx]! - mitteB;
      const dc = positionen[o + cIdx]! - mitteC;
      positionen[o + bIdx] = mitteB + db * cp - dc * sp;
      positionen[o + cIdx] = mitteC + db * sp + dc * cp;
    }
  } else if (opt.art === "biegen") {
    const gesamtRad = ((opt.winkelGrad ?? 45) * Math.PI) / 180;
    if (Math.abs(gesamtRad) < 1e-6) return;
    // Biegerichtung (eine der beiden anderen Achsen)
    let bendIdx = bIdx;
    if (opt.biegeRichtung) {
      const rIdx = opt.biegeRichtung === "x" ? 0 : opt.biegeRichtung === "y" ? 1 : 2;
      if (rIdx !== aIdx) bendIdx = rIdx;
    }
    const bendMitte = bendIdx === bIdx ? mitteB : mitteC;
    const R = spanA / gesamtRad; // Krümmungsradius (kann positiv oder negativ sein)

    for (let i = 0; i < n; i++) {
      if (!aktiv(i)) continue;
      const o = i * 3;
      const s = positionen[o + aIdx]! - minA;
      const u = positionen[o + bendIdx]! - bendMitte;
      const theta = s / R;
      const rEff = R - u;
      positionen[o + aIdx] = minA + rEff * Math.sin(theta);
      positionen[o + bendIdx] = bendMitte + R - rEff * Math.cos(theta);
    }
  }

  mittenClippingAnwenden(positionen, sym, 1e-5);
}
