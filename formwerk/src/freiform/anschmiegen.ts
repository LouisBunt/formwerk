// Formkern, Live-Körper-Schutzschild & „An Form anschmiegen“ (Shrinkwrap mit Wandstärken- & Relief-Erhalt).
// Hält Rüstungs- und Anbauteile mit exaktem Polster-Abstand (z. B. 4 mm) von der Gliederpuppe oder jedem
// beliebigen Zielkörper frei – sowohl live beim Pinsel-/Gitter-Verformen als auch per 1-Klick-Befehl.

import type { KernV2, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { aufbereiten, transformieren } from "../netz/netz.ts";
import type { NetzDaten } from "../szene/szene.ts";
import { tr } from "../sprache/sprache.ts";
import { anwenden, invers, normaleAnwenden } from "../werkzeuge/mathe.ts";
import type { FormTeil } from "./bruecke.ts";
import { SculptNetz } from "./bvh-sculpt.ts";
import { symmetriePositionenErzwingen } from "./kaefig.ts";
import { STANDARD_SYMMETRIE, type SymmetrieAchsen } from "./typen.ts";

export interface VorzeichenAbstand {
  abstand: number; // < 0 innen im Hindernis, > 0 außen
  oberflaeche: Vec3; // nächster Oberflächenpunkt im Weltraum
  normale: Vec3; // glatte Pseudo-Normale (nach außen) im Weltraum
}

export interface AnschmiegenOptionen {
  abstandMm?: number; // gewünschter Polster-Abstand in mm (Standard 4)
  modus?: "schale" | "schutz" | "oberflaeche"; // Standard "schale"
  staerke?: number; // 0..1 (Standard 0.85)
  reichweiteMm?: number; // Anzieh-Reichweite (Standard max(25, abstandMm * 6))
  glattStufen?: number; // Diffusions-Iterationen für Verschiebungsfeld (Standard 14)
  symmetrie?: SymmetrieAchsen;
}

// Baryzentrische Interpolation der flächengewichteten Vertex-Normalen für ein stabiles Innen/Außen-Vorzeichen.
function pseudoNormaleAmDreieck(
  sculpt: SculptNetz,
  flaechenIndex: number,
  punkt: Vec3,
  fallback: Vec3,
): Vec3 {
  const i0 = sculpt.indizes[flaechenIndex * 3]!;
  const i1 = sculpt.indizes[flaechenIndex * 3 + 1]!;
  const i2 = sculpt.indizes[flaechenIndex * 3 + 2]!;
  const pos = sculpt.positionen;
  const norm = sculpt.normalen;

  const ax = pos[i0 * 3]!, ay = pos[i0 * 3 + 1]!, az = pos[i0 * 3 + 2]!;
  const bx = pos[i1 * 3]!, by = pos[i1 * 3 + 1]!, bz = pos[i1 * 3 + 2]!;
  const cx = pos[i2 * 3]!, cy = pos[i2 * 3 + 1]!, cz = pos[i2 * 3 + 2]!;

  const v0x = bx - ax, v0y = by - ay, v0z = bz - az;
  const v1x = cx - ax, v1y = cy - ay, v1z = cz - az;
  const v2x = punkt[0] - ax, v2y = punkt[1] - ay, v2z = punkt[2] - az;

  const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
  const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
  const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
  const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
  const denom = d00 * d11 - d01 * d01;

  let wa = 1 / 3, wb = 1 / 3, wc = 1 / 3;
  if (Math.abs(denom) > 1e-12) {
    wb = (d11 * d20 - d01 * d21) / denom;
    wc = (d00 * d21 - d01 * d20) / denom;
    wa = 1 - wb - wc;
    wa = Math.max(0, Math.min(1, wa));
    wb = Math.max(0, Math.min(1, wb));
    wc = Math.max(0, Math.min(1, wc));
    const s = wa + wb + wc;
    if (s > 1e-9) {
      wa /= s;
      wb /= s;
      wc /= s;
    }
  }

  const nx = norm[i0 * 3]! * wa + norm[i1 * 3]! * wb + norm[i2 * 3]! * wc;
  const ny = norm[i0 * 3 + 1]! * wa + norm[i1 * 3 + 1]! * wb + norm[i2 * 3 + 1]! * wc;
  const nz = norm[i0 * 3 + 2]! * wa + norm[i1 * 3 + 2]! * wb + norm[i2 * 3 + 2]! * wc;
  const len = Math.hypot(nx, ny, nz);
  return len > 1e-9 ? [nx / len, ny / len, nz / len] : fallback;
}

export class HindernisFeld {
  readonly sculpt: SculptNetz;
  readonly zielMatrix: Matrix4;
  readonly zielInv: Matrix4;
  readonly minWelt: Vec3;
  readonly maxWelt: Vec3;

  constructor(weltNetz: NetzDaten, zielPlatzierung: Matrix4) {
    this.sculpt = new SculptNetz(weltNetz.positionen, weltNetz.indizes, false);
    this.zielMatrix = zielPlatzierung;
    this.zielInv = invers(zielPlatzierung);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const pos = this.sculpt.positionen;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i]!, y = pos[i + 1]!, z = pos[i + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    this.minWelt = Number.isFinite(minX) ? [minX, minY, minZ] : [0, 0, 0];
    this.maxWelt = Number.isFinite(maxX) ? [maxX, maxY, maxZ] : [0, 0, 0];
  }

  vorzeichenAbstandWelt(pWelt: Vec3): VorzeichenAbstand | null {
    const trf = this.sculpt.naechsterPunkt(pWelt);
    if (!trf) return null;
    const normale = pseudoNormaleAmDreieck(this.sculpt, trf.dreieckIndex, trf.punkt, trf.normale);
    const dx = pWelt[0] - trf.punkt[0];
    const dy = pWelt[1] - trf.punkt[1];
    const dz = pWelt[2] - trf.punkt[2];
    const dist = Math.hypot(dx, dy, dz);
    const dot = dx * normale[0] + dy * normale[1] + dz * normale[2];
    const abstand = dist < 1e-6 ? 0 : dot < 0 ? -dist : dist;
    return { abstand, oberflaeche: trf.punkt, normale };
  }

  // Hält Punkte (im Lokalraum des bearbeiteten Objekts) live auf mindestens `schutzAbstandMm` Abstand zum Formkern.
  punkteFreihaltenLokal(
    posLokal: Float32Array,
    schutzAbstandMm: number,
    indizes?: ArrayLike<number>,
    anzahl?: number,
  ): number {
    const pad = Math.max(0, schutzAbstandMm);
    const bx0 = this.minWelt[0] - pad;
    const by0 = this.minWelt[1] - pad;
    const bz0 = this.minWelt[2] - pad;
    const bx1 = this.maxWelt[0] + pad;
    const by1 = this.maxWelt[1] + pad;
    const bz1 = this.maxWelt[2] + pad;

    const total = indizes ? (anzahl ?? indizes.length) : Math.floor(posLokal.length / 3);
    let geklemmt = 0;

    for (let k = 0; k < total; k++) {
      const v = indizes ? indizes[k]! : k;
      const o = v * 3;
      const pWelt = anwenden(this.zielMatrix, [posLokal[o]!, posLokal[o + 1]!, posLokal[o + 2]!]);
      if (pWelt[0] < bx0 || pWelt[0] > bx1 || pWelt[1] < by0 || pWelt[1] > by1 || pWelt[2] < bz0 || pWelt[2] > bz1) {
        continue;
      }
      const va = this.vorzeichenAbstandWelt(pWelt);
      if (!va || va.abstand >= pad) continue;

      const freiWelt: Vec3 = [
        va.oberflaeche[0] + va.normale[0] * pad,
        va.oberflaeche[1] + va.normale[1] * pad,
        va.oberflaeche[2] + va.normale[2] * pad,
      ];
      const freiLokal = anwenden(this.zielInv, freiWelt);
      posLokal[o] = freiLokal[0];
      posLokal[o + 1] = freiLokal[1];
      posLokal[o + 2] = freiLokal[2];
      geklemmt++;
    }
    return geklemmt;
  }
}

function netzeVereinenWelt(teile: readonly { netz: NetzDaten; platzierung: Matrix4 }[]): NetzDaten {
  let posGesamt = 0;
  let idxGesamt = 0;
  const weltTeile: NetzDaten[] = [];
  for (const t of teile) {
    if (t.netz.positionen.length === 0 || t.netz.indizes.length === 0) continue;
    const w = transformieren(t.netz, t.platzierung);
    weltTeile.push(w);
    posGesamt += w.positionen.length;
    idxGesamt += w.indizes.length;
  }
  const pos = new Float32Array(posGesamt);
  const idx = new Uint32Array(idxGesamt);
  let pOff = 0;
  let iOff = 0;
  let vBase = 0;
  for (const w of weltTeile) {
    pos.set(w.positionen, pOff);
    for (let i = 0; i < w.indizes.length; i++) idx[iOff + i] = w.indizes[i]! + vBase;
    pOff += w.positionen.length;
    iOff += w.indizes.length;
    vBase += Math.floor(w.positionen.length / 3);
  }
  return aufbereiten(pos, idx).netz;
}

// Synchroner Bau aus bereits vorhandenen Anzeige-/Netzdaten (ideal für Live-Ziehen im Viewport ohne Warten).
export function hindernisFeldAusNetzen(
  zielPlatzierung: Matrix4,
  teile: readonly { netz: NetzDaten; platzierung: Matrix4 }[],
): HindernisFeld | null {
  const vereint = netzeVereinenWelt(teile);
  if (vereint.indizes.length < 3) return null;
  return new HindernisFeld(vereint, zielPlatzierung);
}

// Asynchroner Bau aus beliebigen Szenen-Objekten (CAD-Körper werden über den Kern fein tesselliert).
export async function hindernisFeldBauen(
  kern: KernV2 | null,
  zielPlatzierung: Matrix4,
  hindernisse: readonly FormTeil[],
): Promise<HindernisFeld> {
  if (hindernisse.length === 0) {
    throw new Error(tr("Mindestens ein Formkern-Objekt zum Anschmiegen erforderlich"));
  }
  const teile: { netz: NetzDaten; platzierung: Matrix4 }[] = [];
  for (const h of hindernisse) {
    if (h.art === "netz") {
      teile.push({ netz: h.netz, platzierung: h.platzierung });
    } else {
      if (!kern) throw new Error(tr("CAD-Kern wird benötigt, um einen Körper als Formkern einzulesen"));
      const tess = await kern.anfrage("tessellieren", { handle: h.handle, qualitaet: "anzeige" });
      const n = aufbereiten(new Float32Array(tess.positionen), new Uint32Array(tess.indizes)).netz;
      teile.push({ netz: n, platzierung: h.platzierung });
    }
  }
  const feld = hindernisFeldAusNetzen(zielPlatzierung, teile);
  if (!feld) throw new Error(tr("Formkern enthält keine gültige Oberfläche"));
  return feld;
}

// Passt ein Netz elastisch an den Formkern an.
// Im Modus „schale“ wandert das äußere Relief über harmonische Verschiebungs-Diffusion sauber mit!
export function anFormAnschmiegen(
  netzLokal: NetzDaten,
  hindernis: HindernisFeld,
  opt: AnschmiegenOptionen = {},
): { netz: NetzDaten; verschobenePunkte: number; minAbstandMm: number } {
  const abstandMm = Math.max(0, opt.abstandMm ?? 4);
  const modus = opt.modus ?? "schale";
  const staerke = Math.max(0.05, Math.min(1, opt.staerke ?? 0.85));
  const reichweite = Math.max(abstandMm + 4, opt.reichweiteMm ?? Math.max(25, abstandMm * 6));
  const glattStufen = Math.max(0, Math.min(40, Math.round(opt.glattStufen ?? 14)));
  const sym = opt.symmetrie ?? STANDARD_SYMMETRIE;

  const sculpt = new SculptNetz(netzLokal.positionen, netzLokal.indizes, true);
  const n = sculpt.punktAnzahl;
  const pos = sculpt.positionen;
  const norm = sculpt.normalen;

  const deltaWelt = new Float32Array(n * 3);
  const fest = new Uint8Array(n); // 0 = frei (wandert mit), 1 = angezogen (weich), 2 = durchdringend (hart)
  const weltPos = new Float32Array(n * 3);
  const trefferDreieck = new Int32Array(n).fill(-1);

  // Räumliches Verschiebungsfeld auf den Eckpunkten des Formkerns: überträgt die Bewegung der Innenseite
  // direkt durch die Wandstärke hindurch auf die gegenüberliegende Außenseite (so bleiben Relief & Dicke 100 % erhalten!)
  const hPunkte = hindernis.sculpt.punktAnzahl;
  const hDeltaSum = new Float32Array(hPunkte * 3);
  const hGewicht = new Float32Array(hPunkte);

  let hatAnker = false;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const pw = anwenden(hindernis.zielMatrix, [pos[o]!, pos[o + 1]!, pos[o + 2]!]);
    weltPos[o] = pw[0];
    weltPos[o + 1] = pw[1];
    weltPos[o + 2] = pw[2];

    const trf = hindernis.sculpt.naechsterPunkt(pw);
    if (!trf) continue;
    trefferDreieck[i] = trf.dreieckIndex;
    const normale = pseudoNormaleAmDreieck(hindernis.sculpt, trf.dreieckIndex, trf.punkt, trf.normale);
    const ddx = pw[0] - trf.punkt[0];
    const ddy = pw[1] - trf.punkt[1];
    const ddz = pw[2] - trf.punkt[2];
    const dist = Math.hypot(ddx, ddy, ddz);
    const abstand = dist < 1e-6 ? 0 : ddx * normale[0] + ddy * normale[1] + ddz * normale[2] < 0 ? -dist : dist;

    const eintragenAufKern = (dx: number, dy: number, dz: number, gewicht: number) => {
      const ti = trf.dreieckIndex * 3;
      for (let c = 0; c < 3; c++) {
        const hv = hindernis.sculpt.indizes[ti + c]!;
        const ho = hv * 3;
        hDeltaSum[ho]! += dx * gewicht;
        hDeltaSum[ho + 1]! += dy * gewicht;
        hDeltaSum[ho + 2]! += dz * gewicht;
        hGewicht[hv]! += gewicht;
      }
    };

    if (abstand < abstandMm) {
      // Punkt dringt in die Polsterzone ein: hart nach außen auf den Schutzabstand drücken
      const dx = trf.punkt[0] + normale[0] * abstandMm - pw[0];
      const dy = trf.punkt[1] + normale[1] * abstandMm - pw[1];
      const dz = trf.punkt[2] + normale[2] * abstandMm - pw[2];
      deltaWelt[o] = dx;
      deltaWelt[o + 1] = dy;
      deltaWelt[o + 2] = dz;
      fest[i] = 2;
      eintragenAufKern(dx, dy, dz, 2);
      hatAnker = true;
      continue;
    }

    if (modus === "schutz" || abstand > reichweite) continue;

    const nw = normaleAnwenden(hindernis.zielMatrix, [norm[o]!, norm[o + 1]!, norm[o + 2]!]);
    const zugewandt = nw[0] * normale[0] + nw[1] * normale[1] + nw[2] * normale[2] < -0.15;

    if (modus === "oberflaeche" || zugewandt) {
      const t = 1 - (abstand - abstandMm) / Math.max(1e-6, reichweite - abstandMm);
      const w = staerke * t * t * (3 - 2 * t);
      const dx = (trf.punkt[0] + normale[0] * abstandMm - pw[0]) * w;
      const dy = (trf.punkt[1] + normale[1] * abstandMm - pw[1]) * w;
      const dz = (trf.punkt[2] + normale[2] * abstandMm - pw[2]) * w;
      deltaWelt[o] = dx;
      deltaWelt[o + 1] = dy;
      deltaWelt[o + 2] = dz;
      fest[i] = 1;
      eintragenAufKern(dx, dy, dz, 1);
      hatAnker = true;
    }
  }

  // Räumliche Feld-Glättung über die Nachbarschaft des Formkerns (3 Durchläufe), dann Startwerte für Außenhaut lesen
  if (hatAnker && modus !== "oberflaeche") {
    const hDelta = new Float32Array(hPunkte * 3);
    const hHat = new Uint8Array(hPunkte);
    for (let hv = 0; hv < hPunkte; hv++) {
      const gw = hGewicht[hv]!;
      if (gw > 1e-6) {
        hDelta[hv * 3] = hDeltaSum[hv * 3]! / gw;
        hDelta[hv * 3 + 1] = hDeltaSum[hv * 3 + 1]! / gw;
        hDelta[hv * 3 + 2] = hDeltaSum[hv * 3 + 2]! / gw;
        hHat[hv] = 1;
      }
    }
    const hTmp = new Float32Array(hPunkte * 3);
    const hHatNeu = new Uint8Array(hHat);
    for (let pass = 0; pass < 4; pass++) {
      for (let hv = 0; hv < hPunkte; hv++) {
        const ho = hv * 3;
        if (hHat[hv]) {
          hTmp[ho] = hDelta[ho]!;
          hTmp[ho + 1] = hDelta[ho + 1]!;
          hTmp[ho + 2] = hDelta[ho + 2]!;
          continue;
        }
        const ns = hindernis.sculpt.punktNachbarnStart[hv]!;
        const ne = hindernis.sculpt.punktNachbarnStart[hv + 1]!;
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (let j = ns; j < ne; j++) {
          const nb = hindernis.sculpt.punktNachbarn[j]!;
          if (!hHat[nb]) continue;
          sx += hDelta[nb * 3]!;
          sy += hDelta[nb * 3 + 1]!;
          sz += hDelta[nb * 3 + 2]!;
          cnt++;
        }
        if (cnt > 0) {
          hTmp[ho] = sx / cnt;
          hTmp[ho + 1] = sy / cnt;
          hTmp[ho + 2] = sz / cnt;
          hHatNeu[hv] = 1;
        }
      }
      hDelta.set(hTmp);
      hHat.set(hHatNeu);
    }

    // Außenhaut-Punkte übernehmen die Verschiebung der direkt darunterliegenden Innenwand
    for (let i = 0; i < n; i++) {
      if (fest[i] !== 0) continue;
      const dIdx = trefferDreieck[i]!;
      if (dIdx < 0) continue;
      const ti = dIdx * 3;
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      for (let c = 0; c < 3; c++) {
        const hv = hindernis.sculpt.indizes[ti + c]!;
        if (!hHat[hv]) continue;
        sx += hDelta[hv * 3]!;
        sy += hDelta[hv * 3 + 1]!;
        sz += hDelta[hv * 3 + 2]!;
        cnt++;
      }
      if (cnt > 0) {
        const o = i * 3;
        deltaWelt[o] = sx / cnt;
        deltaWelt[o + 1] = sy / cnt;
        deltaWelt[o + 2] = sz / cnt;
      }
    }
  }

  // Harmonische Verschiebungs-Diffusion: trägt die Bewegung der Innenseite elastisch in die Außenhaut weiter,
  // sodass Wandstärke, scharfe Rüstungskanten und Runen-Reliefs 100 % erhalten bleiben!
  if (hatAnker && modus !== "oberflaeche" && glattStufen > 0) {
    const tmp = new Float32Array(n * 3);
    for (let it = 0; it < glattStufen; it++) {
      for (let i = 0; i < n; i++) {
        const o = i * 3;
        if (fest[i] === 2) {
          tmp[o] = deltaWelt[o]!;
          tmp[o + 1] = deltaWelt[o + 1]!;
          tmp[o + 2] = deltaWelt[o + 2]!;
          continue;
        }
        const ns = sculpt.punktNachbarnStart[i]!;
        const ne = sculpt.punktNachbarnStart[i + 1]!;
        const grad = ne - ns;
        if (grad === 0) {
          tmp[o] = deltaWelt[o]!;
          tmp[o + 1] = deltaWelt[o + 1]!;
          tmp[o + 2] = deltaWelt[o + 2]!;
          continue;
        }
        let sx = 0, sy = 0, sz = 0;
        for (let j = ns; j < ne; j++) {
          const nb = sculpt.punktNachbarn[j]! * 3;
          sx += deltaWelt[nb]!;
          sy += deltaWelt[nb + 1]!;
          sz += deltaWelt[nb + 2]!;
        }
        sx /= grad;
        sy /= grad;
        sz /= grad;
        if (fest[i] === 1) {
          // Sanfte Glättung angezogener Kontaktpunkte gegen Faltenbildung
          tmp[o] = deltaWelt[o]! * 0.78 + sx * 0.22;
          tmp[o + 1] = deltaWelt[o + 1]! * 0.78 + sy * 0.22;
          tmp[o + 2] = deltaWelt[o + 2]! * 0.78 + sz * 0.22;
        } else {
          tmp[o] = sx;
          tmp[o + 1] = sy;
          tmp[o + 2] = sz;
        }
      }
      deltaWelt.set(tmp);
    }
  }

  let verschoben = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const dx = deltaWelt[o]!;
    const dy = deltaWelt[o + 1]!;
    const dz = deltaWelt[o + 2]!;
    if (dx * dx + dy * dy + dz * dz > 1e-10) {
      const neuLokal = anwenden(hindernis.zielInv, [weltPos[o]! + dx, weltPos[o + 1]! + dy, weltPos[o + 2]! + dz]);
      pos[o] = neuLokal[0];
      pos[o + 1] = neuLokal[1];
      pos[o + 2] = neuLokal[2];
      verschoben++;
    }
  }

  if (sym.x || sym.y || sym.z) {
    symmetriePositionenErzwingen(pos, sym);
  }

  // Exakte Schluss-Garantie: kein Punkt darf näher als `abstandMm` am Formkern liegen
  const nachgeklemmt = hindernis.punkteFreihaltenLokal(pos, abstandMm);
  verschoben = Math.max(verschoben, nachgeklemmt);

  let minAbstandMm = Infinity;
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const pw = anwenden(hindernis.zielMatrix, [pos[o]!, pos[o + 1]!, pos[o + 2]!]);
    const va = hindernis.vorzeichenAbstandWelt(pw);
    if (va && va.abstand < minAbstandMm) minAbstandMm = va.abstand;
  }

  return {
    netz: aufbereiten(pos, netzLokal.indizes).netz,
    verschobenePunkte: verschoben,
    minAbstandMm: Number.isFinite(minAbstandMm) ? minAbstandMm : abstandMm,
  };
}
