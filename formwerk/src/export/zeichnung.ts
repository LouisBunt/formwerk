// Technische 2D-Zeichnungsableitung (Etappe 4a Voll-CAD):
// Nutzt die Kern-Anfrage `projektion2d` (HLRBRep_Algo, sichtbare & gestrichelte verdeckte Kanten) und erzeugt
// normgerechte A4-/A3-Zeichnungsblätter (4-Tafel-Ansichten Vorne/Oben/Rechts/Iso oder Einzelansicht, automatischer
// Norm-Maßstab, Außenbemaßung B × T × H, Rahmen & Schriftfeld) als Vektor-SVG oder Multi-Layer-DXF.

import { type Kontext, meldung } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { masseInGramm, masseText } from "../daten/werkstoffe.ts";
import type { Handle, KernV2, Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { plattform } from "../plattform.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { instanzBlaetter } from "../szene/komponenten.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { weltHuelle } from "../werkzeuge/masse.ts";
import { matMal, verschiebung } from "../werkzeuge/mathe.ts";
import { erzeugePdfZeichnung, type PdfLinie, type PdfRechteck, type PdfText } from "./pdf.ts";

export const ZEICHNUNG_ID = "datei.zeichnung";

export type ZeichnungBlatt = "a4" | "a3";
export type ZeichnungAnsicht = "alle4" | "vorne" | "oben" | "rechts" | "iso";
export type ZeichnungFormat = "svg" | "dxf" | "pdf";
export type ZeichnungSchnitt = "x" | "y" | "z";

export interface ZeichnungOptionen {
  blatt?: ZeichnungBlatt;
  ansicht?: ZeichnungAnsicht;
  verdeckt?: boolean;
  masse?: boolean;
  vereinfachen?: boolean;
  schnitt?: ZeichnungSchnitt | null;
  schnittPos?: number;
  titel?: string;
  ziele?: readonly string[];
  signal?: AbortSignal;
}

export interface ZeichnungErgebnis {
  svg: string;
  dxf: string;
  pdf: Uint8Array;
  hatSchnitt: boolean;
  blattMm: [number, number];
  massstab: number;
  massstabText: string;
  ansichten: number;
  modellMasseMm: [number, number, number];
}

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const BLATT_MM: Record<ZeichnungBlatt, [number, number]> = { a4: [297, 210], a3: [420, 297] };
const NORM_MASSSTAEBE: readonly [number, string][] = [
  [5, "5:1"],
  [2, "2:1"],
  [1, "1:1"],
  [0.5, "1:2"],
  [0.2, "1:5"],
  [0.1, "1:10"],
  [0.05, "1:20"],
  [0.02, "1:50"],
  [0.01, "1:100"],
];

interface AnsichtDaten {
  id: "vorne" | "oben" | "rechts" | "iso" | "schnitt";
  titel: string;
  sichtbar: [number, number][][];
  verdeckt: [number, number][][];
  schraffur?: [number, number][][];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const SCHNITT_DEF: Record<ZeichnungSchnitt, { normale: Vec3; oben: Vec3; achseIdx: 0 | 1 | 2 }> = {
  x: { normale: [1, 0, 0], oben: [0, 0, 1], achseIdx: 0 },
  y: { normale: [0, -1, 0], oben: [0, 0, 1], achseIdx: 1 },
  z: { normale: [0, 0, 1], oben: [0, 1, 0], achseIdx: 2 },
};

// 45°-DIN-ISO-128-Schraffurlinien aus 2D-Schnittflächen-Dreiecken (exakt inkl. Innenlöchern)
function schraffurAusDreiecken(dreiecke: readonly [[number, number], [number, number], [number, number]][], abstandMm: number): [number, number][][] {
  if (!dreiecke.length || !(abstandMm > 0.05)) return [];
  let minD = Infinity, maxD = -Infinity;
  for (const tri of dreiecke) {
    for (const [x, y] of tri) {
      const d = x - y;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }
  }
  const schritt = abstandMm * Math.SQRT2;
  const erg: [number, number][][] = [];
  const start = Math.floor(minD / schritt) * schritt + schritt * 0.5;
  for (let c = start; c < maxD; c += schritt) {
    // Gerade x - y = c → parametrisiert durch t = x + y (x = (t + c)/2, y = (t - c)/2)
    const segmente: [number, number][] = [];
    for (const tri of dreiecke) {
      const ts: number[] = [];
      for (let i = 0; i < 3; i++) {
        const [x1, y1] = tri[i];
        const [x2, y2] = tri[(i + 1) % 3];
        const f1 = x1 - y1 - c;
        const f2 = x2 - y2 - c;
        if ((f1 <= 0 && f2 > 0) || (f2 <= 0 && f1 > 0)) {
          const u = f1 / (f1 - f2);
          const ix = x1 + u * (x2 - x1);
          const iy = y1 + u * (y2 - y1);
          ts.push(ix + iy);
        }
      }
      if (ts.length >= 2) {
        ts.sort((a, b) => a - b);
        const a = ts[0], b = ts[ts.length - 1];
        if (b - a > 1e-4) segmente.push([a, b]);
      }
    }
    if (!segmente.length) continue;
    segmente.sort((a, b) => a[0] - b[0]);
    const vereint: [number, number][] = [segmente[0]];
    for (let i = 1; i < segmente.length; i++) {
      const letzte = vereint[vereint.length - 1];
      if (segmente[i][0] <= letzte[1] + 1e-3) {
        if (segmente[i][1] > letzte[1]) letzte[1] = segmente[i][1];
      } else {
        vereint.push(segmente[i]);
      }
    }
    for (const [t0, t1] of vereint) {
      if (t1 - t0 > 0.2) {
        erg.push([
          [(t0 + c) / 2, (t0 - c) / 2],
          [(t1 + c) / 2, (t1 - c) / 2],
        ]);
      }
    }
  }
  return erg;
}

function kurvenBox(a: readonly [number, number][][], b: readonly [number, number][][]): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const liste of [a, b]) {
    for (const poly of liste) {
      for (const [x, y] of poly) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return Number.isFinite(minX) ? { minX, maxX, minY, maxY } : { minX: 0, maxX: 1, minY: 0, maxY: 1 };
}

const ANSICHT_DEF: Record<"vorne" | "oben" | "rechts" | "iso", { titel: string; richtung: Vec3; oben: Vec3; verdeckt: boolean }> = {
  vorne: { titel: tr("Vorne"), richtung: [0, -1, 0], oben: [0, 0, 1], verdeckt: true },
  oben: { titel: tr("Oben"), richtung: [0, 0, 1], oben: [0, 1, 0], verdeckt: true },
  rechts: { titel: tr("Rechts"), richtung: [1, 0, 0], oben: [0, 0, 1], verdeckt: true },
  iso: { titel: tr("Isometrie"), richtung: [1, -1, 1], oben: [0, 0, 1], verdeckt: false },
};

const escXml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const r2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
const fmtMm = (v: number) => (Math.round(v * 10) / 10).toLocaleString(gebiet(), { maximumFractionDigits: 1 });
const detAbs = (m: Matrix4): number =>
  Math.abs(
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
      m[4] * (m[1] * m[10] - m[2] * m[9]) +
      m[8] * (m[1] * m[6] - m[2] * m[5]),
  );

// Schneller analytischer Ersatzkörper für komplexe 3D-Gewinde/Freiform-Teile in der 2D-Projektion (DIN ISO 6410):
// Vermeidet extrem lange HLR-Berechnungen auf helikalen B-Spline-Flächen; alle erzeugten Handles wandern in `temp`.
async function ersatzFuerProjektion(
  kern: KernV2,
  info: Awaited<ReturnType<KernV2["anfrage"] & ((art: "info", p: { handle: Handle }) => Promise<never>)>> extends never ? any : any,
  temp: Handle[],
  signal?: AbortSignal,
): Promise<Handle | null> {
  const freiform = (info.flaechen as { typ: string }[]).filter((f) => f.typ === "bspline" || f.typ === "sonstige").length;
  // Nur echte helikale/Freiform-Gewindekörper (BSpline-Mantelflächen) vereinfachen – niemals analytische Gehäuse mit vielen Bohrungen
  if (!(freiform >= 2 && (info.kanten.length > 20 || freiform >= 4))) return null;

  const min = info.min as Vec3;
  const max = info.max as Vec3;
  const d: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  if (!(d[0] > 1e-4 && d[1] > 1e-4 && d[2] > 1e-4)) return null;

  const achsen: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2, Vec3][] = [
    [2, 0, 1, [0, 0, 1]],
    [1, 0, 2, [0, 1, 0]],
    [0, 1, 2, [1, 0, 0]],
  ];
  for (const [aIdx, u, v, achse] of achsen) {
    const rMaxSpan = Math.max(d[u], d[v]);
    if (rMaxSpan > 1e-3 && Math.abs(d[u] - d[v]) / rMaxSpan < 0.08) {
      const mitte: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
      const basis: Vec3 = [...mitte];
      basis[aIdx] = min[aIdx];
      const rAussen = (d[u] + d[v]) / 4;

      // Prüfe auf Stufenbolzen (z. B. M8-Gewindebolzen mit größerem zylindrischem Kopf):
      const zylKopf = (info.flaechen as { typ: string; achse?: { punkt: Vec3; richtung: Vec3; radius: number }; mitte?: Vec3 }[])
        .filter((f) => f.typ === "zylinder" && f.achse && Math.abs(f.achse.richtung[aIdx]) > 0.99 && Math.abs(f.achse.radius - rAussen) < Math.max(0.4, rAussen * 0.1));
      const kreisRadien = (info.kanten as { typ: string; kreis?: { radius: number }; a?: Vec3 }[])
        .filter((k0) => k0.typ === "kreis" && k0.kreis && k0.kreis.radius > 0.2 && k0.kreis.radius < rAussen * 0.88)
        .map((k0) => k0.kreis!.radius);
      const stufenEbenen = (info.flaechen as { typ: string; ebene?: { ursprung: Vec3; normale: Vec3 } }[])
        .filter((f) => f.typ === "eben" && f.ebene && Math.abs(f.ebene.normale[aIdx]) > 0.99 && f.ebene.ursprung[aIdx] > min[aIdx] + 0.5 && f.ebene.ursprung[aIdx] < max[aIdx] - 0.5)
        .map((f) => f.ebene!.ursprung[aIdx]);

      if (zylKopf.length > 0 && kreisRadien.length > 0 && stufenEbenen.length > 0) {
        const kopfMitteA = zylKopf[0].mitte ? zylKopf[0].mitte[aIdx] : max[aIdx];
        const stufeA = stufenEbenen.sort((p, q) => Math.abs(p - kopfMitteA) - Math.abs(q - kopfMitteA))[0];
        const rSchaft = Math.max(...kreisRadien);
        const kopfOben = kopfMitteA > stufeA;
        const b1: Vec3 = [...mitte];
        const b2: Vec3 = [...mitte];
        const h1 = kopfOben ? stufeA - min[aIdx] : max[aIdx] - stufeA;
        const h2 = kopfOben ? max[aIdx] - stufeA : stufeA - min[aIdx];
        if (h1 > 0.2 && h2 > 0.2) {
          b1[aIdx] = kopfOben ? min[aIdx] : stufeA;
          b2[aIdx] = kopfOben ? stufeA : min[aIdx];
          const schaft = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: b1, achse, radius: rSchaft, hoehe: h1 } }, { signal })).koerper;
          temp.push(schaft);
          const kopf = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis: b2, achse, radius: rAussen, hoehe: h2 } }, { signal })).koerper;
          temp.push(kopf);
          const vereint = (await kern.anfrage("boolean", { art: "vereinen", ziel: schaft, werkzeuge: [kopf] }, { signal })).koerper;
          temp.push(vereint);
          return vereint;
        }
      }

      const zyl = (await kern.anfrage("primitiv", { def: { art: "zylinder", basis, achse, radius: rAussen, hoehe: d[aIdx] } }, { signal })).koerper;
      temp.push(zyl);
      return zyl;
    }
  }

  // Nicht-rotationssymmetrische Freiformteile nicht verlustbehaftet durch einen Quader ersetzen
  return null;
}

export async function zeichnungErstellen(kern: KernV2, szene: Szene, o: ZeichnungOptionen = {}): Promise<ZeichnungErgebnis> {
  const blatt = o.blatt ?? "a4";
  const ansichtWahl = o.ansicht ?? "alle4";
  const mitVerdeckt = o.verdeckt !== false;
  const mitMasse = o.masse !== false;
  const mitVereinfachung = o.vereinfachen !== false;
  const [W, H] = BLATT_MM[blatt];

  const quelleListe = o.ziele?.length
    ? o.ziele.map((id) => szene.objekte.get(id)).filter((x): x is SzObjekt => !!x)
    : [...szene.objekte.values()].filter((x) => x.sichtbar);

  const koerper: { handle: Handle; platzierung: Matrix4; name: string; werkstoffName?: string; dichte?: number }[] = [];
  for (const obj of quelleListe) {
    if (obj.art === "koerper") {
      koerper.push({ handle: obj.handle, platzierung: obj.platzierung, name: obj.name, werkstoffName: obj.werkstoff?.name, dichte: obj.werkstoff?.dichte });
    } else if (obj.art === "instanz") {
      for (const b of instanzBlaetter(szene, obj)) {
        if (b.objekt.art === "koerper") {
          koerper.push({ handle: b.objekt.handle, platzierung: b.platzierung, name: b.objekt.name, werkstoffName: b.werkstoff?.name, dichte: b.werkstoff?.dichte });
        }
      }
    }
  }
  if (!koerper.length) throw fehler(tr("Für eine 2D-Zeichnung wird mindestens ein sichtbarer Körper benötigt"));

  // Gesamthülle + Masse aus den echten Körpern berechnen; für 2D-HLR komplexe Gewinde optional vereinfachen
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let masseG = 0;
  let hatMasse = false;
  const werkstoffe = new Set<string>();
  const ersatzHandles: Handle[] = [];
  const projHandles: Handle[] = [];
  try {
    for (const x of koerper) {
      const info = await kern.anfrage("info", { handle: x.handle }, { signal: o.signal });
      const h = weltHuelle(info, x.platzierung);
      for (let i = 0; i < 3; i++) {
        if (h.min[i] < min[i]) min[i] = h.min[i];
        if (h.max[i] > max[i]) max[i] = h.max[i];
      }
      if (x.werkstoffName) werkstoffe.add(x.werkstoffName);
      if (x.dichte && info.volumen > 0) {
        masseG += masseInGramm(info.volumen * detAbs(x.platzierung), x.dichte);
        hatMasse = true;
      }
      const ersatz = mitVereinfachung ? await ersatzFuerProjektion(kern, info, ersatzHandles, o.signal) : null;
      projHandles.push(ersatz ?? x.handle);
    }
    const modellMasseMm: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const mitte: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const zentrieren = verschiebung([-mitte[0], -mitte[1], -mitte[2]]);
    const handles = projHandles;
    const matrizen = koerper.map((x) => matMal(zentrieren, x.platzierung));

    const ansichtIds: ("vorne" | "oben" | "rechts" | "iso")[] = ansichtWahl === "alle4" ? ["vorne", "oben", "rechts", "iso"] : [ansichtWahl];
    const ansichten: AnsichtDaten[] = [];
    const exp = szene.explosion && szene.explosion.faktor > 0 ? szene.explosion : null;
    for (const id of ansichtIds) {
      const def = ANSICHT_DEF[id];
      const p = await kern.anfrage(
        "projektion2d",
        { handles, matrizen, richtung: def.richtung, oben: def.oben, verdeckt: mitVerdeckt && def.verdeckt },
        { signal: o.signal },
      );
      const verdeckt = [...p.verdeckt];
      if (exp) {
        const nl = Math.hypot(...def.richtung) || 1;
        const n: Vec3 = [def.richtung[0] / nl, def.richtung[1] / nl, def.richtung[2] / nl];
        const rx = def.oben[1] * n[2] - def.oben[2] * n[1];
        const ry = def.oben[2] * n[0] - def.oben[0] * n[2];
        const rz = def.oben[0] * n[1] - def.oben[1] * n[0];
        const rl = Math.hypot(rx, ry, rz) || 1;
        const r: Vec3 = [rx / rl, ry / rl, rz / rl];
        const u: Vec3 = [n[1] * r[2] - n[2] * r[1], n[2] * r[0] - n[0] * r[2], n[0] * r[1] - n[1] * r[0]];
        const proj = (pt: Vec3): [number, number] => {
          const dx = pt[0] - mitte[0], dy = pt[1] - mitte[1], dz = pt[2] - mitte[2];
          return [dx * r[0] + dy * r[1] + dz * r[2], dx * u[0] + dy * u[1] + dz * u[2]];
        };
        const gesehen = new Set<string>();
        for (const e of exp.eintraege) {
          if (!szene.objekte.get(e.id)?.sichtbar) continue;
          const d: Vec3 = [e.versatz[0] * exp.faktor, e.versatz[1] * exp.faktor, e.versatz[2] * exp.faktor];
          if (Math.hypot(...d) < 1) continue;
          const key = `${e.ursprung.map((v) => Math.round(v * 10)).join(",")}|${d.map((v) => Math.round(v * 10)).join(",")}`;
          if (gesehen.has(key)) continue;
          gesehen.add(key);
          const q0 = proj(e.ursprung);
          const q1 = proj([e.ursprung[0] + d[0], e.ursprung[1] + d[1], e.ursprung[2] + d[2]]);
          if (Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) > 0.5) verdeckt.push([q0, q1]);
        }
      }
      const b = kurvenBox(p.sichtbar, verdeckt);
      ansichten.push({ id, titel: def.titel, sichtbar: p.sichtbar, verdeckt, ...b });
    }

  // Optionale Schnittansicht A–A (temporäres Teilen + Projektion + 45°-Schraffur, Handles im finally freigegeben!)
  let hatSchnitt = false;
  let schnittAnsicht: AnsichtDaten | null = null;
  let schnittKoordZentriert = 0;
  if (o.schnitt) {
    const sDef = SCHNITT_DEF[o.schnitt];
    const schnittPosWelt = o.schnittPos ?? mitte[sDef.achseIdx];
    schnittKoordZentriert = schnittPosWelt - mitte[sDef.achseIdx];
    const ebenenPunkt: Vec3 = [mitte[0], mitte[1], mitte[2]];
    ebenenPunkt[sDef.achseIdx] = schnittPosWelt;
    // Schnittebene im zentrierten Modell-Koordinatensystem
    const schnittPunktZ: Vec3 = [0, 0, 0];
    schnittPunktZ[sDef.achseIdx] = schnittKoordZentriert;
    const N = sDef.normale;
    const hoch = sDef.oben;
    const rechts: Vec3 = [
      hoch[1] * N[2] - hoch[2] * N[1],
      hoch[2] * N[0] - hoch[0] * N[2],
      hoch[0] * N[1] - hoch[1] * N[0],
    ];
    const tempHandles: Handle[] = [];
    try {
      const schnittHandles: Handle[] = [];
      const schnittDreiecke: [[number, number], [number, number], [number, number]][] = [];
      for (let i = 0; i < handles.length; i++) {
        // In zentrierte Weltkoordinaten einbacken, damit die Schnittebene exakt trifft
        const gebacken = (await kern.anfrage("einbacken", { handle: handles[i], matrix: matrizen[i] }, { signal: o.signal })).handle;
        tempHandles.push(gebacken);
        try {
          const geteilt = await kern.anfrage(
            "teilen",
            { koerper: gebacken, ebene: { punkt: schnittPunktZ, normale: N } },
            { signal: o.signal },
          );
          tempHandles.push(...geteilt.koerper);
          for (let j = 0; j < geteilt.koerper.length; j++) {
            if (geteilt.seiten[j] !== "unten") continue;
            const hUnten = geteilt.koerper[j];
            schnittHandles.push(hUnten);
            // Schnittflächen-Dreiecke für 45°-Schraffur einsammeln
            const netz = await kern.anfrage("tessellieren", { handle: hUnten, qualitaet: "anzeige" }, { signal: o.signal });
            const infoUnten = await kern.anfrage("info", { handle: hUnten }, { signal: o.signal });
            const schnittTags = new Set<number>();
            for (const f of infoUnten.flaechen) {
              if (f.typ === "eben" && f.ebene) {
                const dot = Math.abs(f.ebene.normale[0] * N[0] + f.ebene.normale[1] * N[1] + f.ebene.normale[2] * N[2]);
                const dist = Math.abs(
                  (f.ebene.ursprung[0] - schnittPunktZ[0]) * N[0] +
                    (f.ebene.ursprung[1] - schnittPunktZ[1]) * N[1] +
                    (f.ebene.ursprung[2] - schnittPunktZ[2]) * N[2],
                );
                if (dot > 0.999 && dist < 1e-2) schnittTags.add(f.tag);
              }
            }
            const proj2 = (x: number, y: number, z: number): [number, number] => [
              x * rechts[0] + y * rechts[1] + z * rechts[2],
              x * hoch[0] + y * hoch[1] + z * hoch[2],
            ];
            for (const ber of netz.flaechen) {
              if (!schnittTags.has(ber.tag)) continue;
              const ende = ber.start + ber.anzahl;
              for (let k = ber.start; k < ende; k += 3) {
                const i0 = netz.indizes[k] * 3;
                const i1 = netz.indizes[k + 1] * 3;
                const i2 = netz.indizes[k + 2] * 3;
                schnittDreiecke.push([
                  proj2(netz.positionen[i0], netz.positionen[i0 + 1], netz.positionen[i0 + 2]),
                  proj2(netz.positionen[i1], netz.positionen[i1 + 1], netz.positionen[i1 + 2]),
                  proj2(netz.positionen[i2], netz.positionen[i2 + 1], netz.positionen[i2 + 2]),
                ]);
              }
            }
          }
        } catch {
          // Körper liegt vollständig hinter der Schnittebene → ganz behalten (ohne Schnittfläche)
          const hInfo = await kern.anfrage("info", { handle: gebacken }, { signal: o.signal });
          const c = [
            (hInfo.min[0] + hInfo.max[0]) / 2,
            (hInfo.min[1] + hInfo.max[1]) / 2,
            (hInfo.min[2] + hInfo.max[2]) / 2,
          ];
          const seite = (c[0] - schnittPunktZ[0]) * N[0] + (c[1] - schnittPunktZ[1]) * N[1] + (c[2] - schnittPunktZ[2]) * N[2];
          if (seite <= 0) schnittHandles.push(gebacken);
        }
      }
      if (schnittHandles.length) {
        const pSchnitt = await kern.anfrage(
          "projektion2d",
          { handles: schnittHandles, richtung: N, oben: hoch, verdeckt: false },
          { signal: o.signal },
        );
        const b = kurvenBox(pSchnitt.sichtbar, pSchnitt.verdeckt);
        const span = Math.max(1, b.maxX - b.minX, b.maxY - b.minY);
        const abstand = Math.max(0.8, Math.min(4, span / 18));
        const schraffur = schraffurAusDreiecken(schnittDreiecke, abstand);
        schnittAnsicht = { id: "schnitt", titel: tr("Schnitt A–A"), sichtbar: pSchnitt.sichtbar, verdeckt: [], schraffur, ...b };
        hatSchnitt = true;
      }
    } finally {
      if (tempHandles.length) await kern.anfrage("freigeben", { handles: tempHandles }).catch(() => {});
    }
  }

  if (schnittAnsicht) {
    if (ansichten.length === 4) ansichten[3] = schnittAnsicht; // ersetzt Iso-Quadrant durch Schnitt A–A
    else ansichten[0] = schnittAnsicht;
  }

  // Blatt-Layout (Rahmen 10 mm, Schriftfeld unten rechts 110 × 28 mm)
  const rand = 10;
  const sfW = 110, sfH = 28;
  const nutzW = W - 2 * rand - 24;
  const nutzH = H - 2 * rand - sfH - 22;
  const feldW = ansichtIds.length === 4 ? nutzW / 2 : nutzW;
  const feldH = ansichtIds.length === 4 ? nutzH / 2 : nutzH;

  let maxSpanX = 1, maxSpanY = 1;
  for (const a of ansichten) {
    maxSpanX = Math.max(maxSpanX, a.maxX - a.minX);
    maxSpanY = Math.max(maxSpanY, a.maxY - a.minY);
  }
  let massstab = NORM_MASSSTAEBE[NORM_MASSSTAEBE.length - 1][0];
  let massstabText = NORM_MASSSTAEBE[NORM_MASSSTAEBE.length - 1][1];
  for (const [m, txt] of NORM_MASSSTAEBE) {
    if (maxSpanX * m <= feldW * 0.78 && maxSpanY * m <= feldH * 0.72) {
      massstab = m;
      massstabText = txt;
      break;
    }
  }

  // Mittelpunkt je Ansicht auf dem Blatt (Blatt-Koordinaten: Ursprung oben links für SVG, Y nach oben für DXF)
  const zellen: { a: AnsichtDaten; cx: number; cy: number }[] =
    ansichten.length === 4
      ? [
          { a: ansichten[0], cx: rand + 12 + feldW * 0.5, cy: rand + 10 + feldH * 0.5 }, // Vorne (oben links)
          { a: ansichten[2], cx: rand + 12 + feldW * 1.5, cy: rand + 10 + feldH * 0.5 }, // Rechts (oben rechts)
          { a: ansichten[1], cx: rand + 12 + feldW * 0.5, cy: rand + 14 + feldH * 1.5 }, // Oben (unten links)
          { a: ansichten[3], cx: rand + 12 + feldW * 1.5, cy: rand + 14 + feldH * 1.5 }, // Iso (unten rechts)
        ]
      : [{ a: ansichten[0], cx: W / 2, cy: rand + 10 + nutzH / 2 }];

  const titel = o.titel || (koerper.length === 1 ? koerper[0].name : tr`Baugruppe (${koerper.length} Teile)`);
  const werkstoffStr = werkstoffe.size === 1 ? [...werkstoffe][0] : werkstoffe.size > 1 ? tr("Gemischt") : "—";
  const datum = new Date().toLocaleDateString(gebiet());

  // ── SVG bauen ────────────────────────────────────────────────────────────────────────────────────────────
  const svgTeile: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`,
    `<g id="rahmen" stroke="#111111" stroke-width="0.35" fill="none">`,
    `<rect x="${rand}" y="${rand}" width="${W - 2 * rand}" height="${H - 2 * rand}"/>`,
    `<rect x="${W - rand - sfW}" y="${H - rand - sfH}" width="${sfW}" height="${sfH}"/>`,
    `<line x1="${W - rand - sfW}" y1="${H - rand - sfH + 10}" x2="${W - rand}" y2="${H - rand - sfH + 10}"/>`,
    `<line x1="${W - rand - sfW}" y1="${H - rand - sfH + 19}" x2="${W - rand}" y2="${H - rand - sfH + 19}"/>`,
    `<line x1="${W - rand - 55}" y1="${H - rand - sfH + 10}" x2="${W - rand - 55}" y2="${H - rand}"/>`,
    `</g>`,
    `<g id="schriftfeld" font-family="sans-serif" fill="#111111">`,
    `<text x="${W - rand - sfW + 3}" y="${H - rand - sfH + 7}" font-size="4.2" font-weight="bold">${escXml(titel)}</text>`,
    `<text x="${W - rand - sfW + 3}" y="${H - rand - sfH + 16}" font-size="3">${escXml(tr`Maßstab: ${massstabText}`)} · ${blatt.toUpperCase()}</text>`,
    `<text x="${W - rand - 52}" y="${H - rand - sfH + 16}" font-size="3">${escXml(tr`Werkstoff: ${werkstoffStr}`)}</text>`,
    `<text x="${W - rand - sfW + 3}" y="${H - rand - 3}" font-size="2.8">${escXml(datum)} · Formwerk CAD</text>`,
    `<text x="${W - rand - 52}" y="${H - rand - 3}" font-size="2.8">${escXml(hatMasse ? tr`Masse: ${masseText(masseG)}` : `${fmtMm(modellMasseMm[0])} × ${fmtMm(modellMasseMm[1])} × ${fmtMm(modellMasseMm[2])} mm`)}</text>`,
    `</g>`,
  ];

  // ── PDF-Sammler (exakte Vektorgrafik wie SVG/DXF) ───────────────────────────────────────────────────────
  const pdfLinien: PdfLinie[] = [];
  const pdfRechtecke: PdfRechteck[] = [
    { x: rand, y: rand, w: W - 2 * rand, h: H - 2 * rand, breiteMm: 0.35 },
    { x: W - rand - sfW, y: H - rand - sfH, w: sfW, h: sfH, breiteMm: 0.35 },
  ];
  pdfLinien.push(
    { punkte: [[W - rand - sfW, H - rand - sfH + 10], [W - rand, H - rand - sfH + 10]], breiteMm: 0.3 },
    { punkte: [[W - rand - sfW, H - rand - sfH + 19], [W - rand, H - rand - sfH + 19]], breiteMm: 0.3 },
    { punkte: [[W - rand - 55, H - rand - sfH + 10], [W - rand - 55, H - rand]], breiteMm: 0.3 },
  );
  const pdfTexte: PdfText[] = [
    { x: W - rand - sfW + 3, y: H - rand - sfH + 7, text: titel, groesseMm: 4.2, fett: true },
    { x: W - rand - sfW + 3, y: H - rand - sfH + 16, text: `${tr`Maßstab: ${massstabText}`} · ${blatt.toUpperCase()}`, groesseMm: 3 },
    { x: W - rand - 52, y: H - rand - sfH + 16, text: tr`Werkstoff: ${werkstoffStr}`, groesseMm: 3 },
    { x: W - rand - sfW + 3, y: H - rand - 3, text: `${datum} · Formwerk CAD`, groesseMm: 2.8 }, // sprache: fest
    {
      x: W - rand - 52,
      y: H - rand - 3,
      text: hatMasse ? tr`Masse: ${masseText(masseG)}` : `${fmtMm(modellMasseMm[0])} × ${fmtMm(modellMasseMm[1])} × ${fmtMm(modellMasseMm[2])} mm`,
      groesseMm: 2.8,
    },
  ];

  // ── DXF-Sammler ──────────────────────────────────────────────────────────────────────────────────────────
  const dxfEnts: string[] = [];
  const dxfLine = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    dxfEnts.push(`0\nLINE\n8\n${layer}\n10\n${r2(x1)}\n20\n${r2(H - y1)}\n11\n${r2(x2)}\n21\n${r2(H - y2)}`);
  };
  const dxfText = (layer: string, x: number, y: number, h: number, txt: string) => {
    dxfEnts.push(`0\nTEXT\n8\n${layer}\n10\n${r2(x)}\n20\n${r2(H - y)}\n40\n${r2(h)}\n1\n${txt.replaceAll("\n", " ")}`);
  };
  // Rahmen in DXF
  dxfLine("RAHMEN", rand, rand, W - rand, rand);
  dxfLine("RAHMEN", W - rand, rand, W - rand, H - rand);
  dxfLine("RAHMEN", W - rand, H - rand, rand, H - rand);
  dxfLine("RAHMEN", rand, H - rand, rand, rand);
  dxfText("RAHMEN", W - rand - sfW + 3, H - rand - sfH + 7, 3.8, `${titel} (${massstabText})`);

  for (const { a, cx, cy } of zellen) {
    const mx = (a.minX + a.maxX) / 2;
    const my = (a.minY + a.maxY) / 2;
    const sx = (x: number) => cx + (x - mx) * massstab;
    const sy = (y: number) => cy - (y - my) * massstab; // SVG +Y zeigt nach unten

    const polyZuSvg = (
      liste: readonly [number, number][][],
      klass: string,
      sw: number,
      layer: "SICHTBAR" | "VERDECKT" | "SCHRAFFUR",
      farbeHex: string,
      farbeRgb: readonly [number, number, number],
      dash?: readonly number[],
    ) => {
      if (!liste.length) return;
      const dashAttr = dash ? ` stroke-dasharray="${dash.join(",")}"` : "";
      svgTeile.push(`<g class="${klass}" stroke="${farbeHex}" stroke-width="${sw}" fill="none"${dashAttr} stroke-linecap="round" stroke-linejoin="round">`);
      for (const pts of liste) {
        const d = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${r2(sx(x))} ${r2(sy(y))}`).join(" ");
        svgTeile.push(`<path d="${d}"/>`);
        pdfLinien.push({ punkte: pts.map(([x, y]) => [sx(x), sy(y)] as const), breiteMm: sw, farbeRgb, ...(dash && { strichelMm: dash }) });
        for (let i = 0; i + 1 < pts.length; i++) {
          dxfLine(layer, sx(pts[i][0]), sy(pts[i][1]), sx(pts[i + 1][0]), sy(pts[i + 1][1]));
        }
      }
      svgTeile.push(`</g>`);
    };

    if (a.schraffur?.length) polyZuSvg(a.schraffur, "schraffur", 0.16, "SCHRAFFUR", "#555555", [0.35, 0.35, 0.35]);
    polyZuSvg(a.verdeckt, "verdeckt", 0.25, "VERDECKT", "#666666", [0.4, 0.4, 0.4], [2.5, 1.5]);
    polyZuSvg(a.sichtbar, "sichtbar", 0.5, "SICHTBAR", "#111111", [0.07, 0.07, 0.07]);

    // Schnittlinie A–A in der Bezugsansicht anzeigen
    const x0 = sx(a.minX), x1 = sx(a.maxX), yTop = sy(a.maxY), yBot = sy(a.minY);
    if (hatSchnitt && o.schnitt && ((o.schnitt === "y" && a.id === "oben") || (o.schnitt === "x" && a.id === "vorne") || (o.schnitt === "z" && a.id === "vorne"))) {
      const rot: readonly [number, number, number] = [0.8, 0.15, 0.15];
      if (o.schnitt === "x") {
        const xs = sx(schnittKoordZentriert);
        svgTeile.push(`<g class="schnittlinie" stroke="#cc2626" stroke-width="0.35" stroke-dasharray="5,1.5,1,1.5"><line x1="${r2(xs)}" y1="${r2(yTop - 4)}" x2="${r2(xs)}" y2="${r2(yBot + 4)}"/></g>`);
        svgTeile.push(`<text x="${r2(xs + 1.5)}" y="${r2(yTop - 3)}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#cc2626">A</text>`);
        svgTeile.push(`<text x="${r2(xs + 1.5)}" y="${r2(yBot + 5)}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#cc2626">A</text>`);
        pdfLinien.push({ punkte: [[xs, yTop - 4], [xs, yBot + 4]], breiteMm: 0.35, farbeRgb: rot, strichelMm: [5, 1.5, 1, 1.5] });
        pdfTexte.push({ x: xs + 1.5, y: yTop - 3, text: "A", groesseMm: 3.2, fett: true, farbeRgb: rot }, { x: xs + 1.5, y: yBot + 5, text: "A", groesseMm: 3.2, fett: true, farbeRgb: rot });
        dxfLine("BEMASSUNG", xs, yTop - 4, xs, yBot + 4);
      } else {
        const ys = sy(schnittKoordZentriert);
        svgTeile.push(`<g class="schnittlinie" stroke="#cc2626" stroke-width="0.35" stroke-dasharray="5,1.5,1,1.5"><line x1="${r2(x0 - 4)}" y1="${r2(ys)}" x2="${r2(x1 + 4)}" y2="${r2(ys)}"/></g>`);
        svgTeile.push(`<text x="${r2(x0 - 6)}" y="${r2(ys - 1)}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#cc2626">A</text>`);
        svgTeile.push(`<text x="${r2(x1 + 4.5)}" y="${r2(ys - 1)}" font-family="sans-serif" font-size="3.2" font-weight="bold" fill="#cc2626">A</text>`);
        pdfLinien.push({ punkte: [[x0 - 4, ys], [x1 + 4, ys]], breiteMm: 0.35, farbeRgb: rot, strichelMm: [5, 1.5, 1, 1.5] });
        pdfTexte.push({ x: x0 - 6, y: ys - 1, text: "A", groesseMm: 3.2, fett: true, farbeRgb: rot }, { x: x1 + 4.5, y: ys - 1, text: "A", groesseMm: 3.2, fett: true, farbeRgb: rot });
        dxfLine("BEMASSUNG", x0 - 4, ys, x1 + 4, ys);
      }
    }

    // Ansichtstitel & optionale Außenmaße
    svgTeile.push(`<text x="${r2(cx)}" y="${r2(yBot + 8)}" text-anchor="middle" font-family="sans-serif" font-size="3.2" fill="#333333">${escXml(a.titel)}</text>`);
    pdfTexte.push({ x: cx, y: yBot + 8, text: a.titel, groesseMm: 3.2, ausrichtung: "mitte", farbeRgb: [0.2, 0.2, 0.2] });
    dxfText("BEMASSUNG", cx - 8, yBot + 8, 3, a.titel);

    if (mitMasse && a.id !== "iso") {
      const spanX = a.maxX - a.minX;
      const spanY = a.maxY - a.minY;
      const yDim = yTop - 5;
      const blau: readonly [number, number, number] = [0.13, 0.33, 0.67];
      svgTeile.push(`<g class="bemassung" stroke="#2255aa" stroke-width="0.22" fill="#2255aa" font-family="sans-serif" font-size="2.8">`);
      // Waagrechtes Außenmaß oben
      svgTeile.push(`<line x1="${r2(x0)}" y1="${r2(yTop - 1)}" x2="${r2(x0)}" y2="${r2(yDim - 1.5)}"/>`);
      svgTeile.push(`<line x1="${r2(x1)}" y1="${r2(yTop - 1)}" x2="${r2(x1)}" y2="${r2(yDim - 1.5)}"/>`);
      svgTeile.push(`<line x1="${r2(x0)}" y1="${r2(yDim)}" x2="${r2(x1)}" y2="${r2(yDim)}"/>`);
      svgTeile.push(`<text x="${r2((x0 + x1) / 2)}" y="${r2(yDim - 1.2)}" text-anchor="middle" stroke="none">${escXml(fmtMm(spanX))}</text>`);
      pdfLinien.push(
        { punkte: [[x0, yTop - 1], [x0, yDim - 1.5]], breiteMm: 0.22, farbeRgb: blau },
        { punkte: [[x1, yTop - 1], [x1, yDim - 1.5]], breiteMm: 0.22, farbeRgb: blau },
        { punkte: [[x0, yDim], [x1, yDim]], breiteMm: 0.22, farbeRgb: blau },
      );
      pdfTexte.push({ x: (x0 + x1) / 2, y: yDim - 1.2, text: fmtMm(spanX), groesseMm: 2.8, ausrichtung: "mitte", farbeRgb: blau });
      dxfLine("BEMASSUNG", x0, yDim, x1, yDim);
      dxfText("BEMASSUNG", (x0 + x1) / 2 - 4, yDim - 1.5, 2.5, fmtMm(spanX));
      // Senkrechtes Außenmaß rechts
      const xDim = x1 + 5;
      svgTeile.push(`<line x1="${r2(x1 + 1)}" y1="${r2(yTop)}" x2="${r2(xDim + 1.5)}" y2="${r2(yTop)}"/>`);
      svgTeile.push(`<line x1="${r2(x1 + 1)}" y1="${r2(yBot)}" x2="${r2(xDim + 1.5)}" y2="${r2(yBot)}"/>`);
      svgTeile.push(`<line x1="${r2(xDim)}" y1="${r2(yTop)}" x2="${r2(xDim)}" y2="${r2(yBot)}"/>`);
      svgTeile.push(`<text x="${r2(xDim + 1.5)}" y="${r2((yTop + yBot) / 2 + 1)}" stroke="none">${escXml(fmtMm(spanY))}</text>`);
      pdfLinien.push(
        { punkte: [[x1 + 1, yTop], [xDim + 1.5, yTop]], breiteMm: 0.22, farbeRgb: blau },
        { punkte: [[x1 + 1, yBot], [xDim + 1.5, yBot]], breiteMm: 0.22, farbeRgb: blau },
        { punkte: [[xDim, yTop], [xDim, yBot]], breiteMm: 0.22, farbeRgb: blau },
      );
      pdfTexte.push({ x: xDim + 1.5, y: (yTop + yBot) / 2 + 1, text: fmtMm(spanY), groesseMm: 2.8, farbeRgb: blau });
      dxfLine("BEMASSUNG", xDim, yTop, xDim, yBot);
      dxfText("BEMASSUNG", xDim + 1.5, (yTop + yBot) / 2, 2.5, fmtMm(spanY));
      svgTeile.push(`</g>`);
    }
  }

  svgTeile.push(`</svg>\n`);
  const svg = svgTeile.join("\n");
  const pdf = erzeugePdfZeichnung({ breiteMm: W, hoeheMm: H, linien: pdfLinien, rechtecke: pdfRechtecke, texte: pdfTexte });

  const dxf = [
    "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC",
    "0\nSECTION\n2\nTABLES",
    "0\nTABLE\n2\nLTYPE\n70\n2",
    "0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0", // sprache: fest
    "0\nLTYPE\n2\nDASHED\n70\n0\n3\nDashed\n72\n65\n73\n2\n40\n4.0\n49\n2.5\n49\n-1.5",
    "0\nENDTAB",
    "0\nTABLE\n2\nLAYER\n70\n5",
    "0\nLAYER\n2\nSICHTBAR\n70\n0\n62\n7\n6\nCONTINUOUS",
    "0\nLAYER\n2\nVERDECKT\n70\n0\n62\n8\n6\nDASHED",
    "0\nLAYER\n2\nSCHRAFFUR\n70\n0\n62\n9\n6\nCONTINUOUS",
    "0\nLAYER\n2\nBEMASSUNG\n70\n0\n62\n5\n6\nCONTINUOUS",
    "0\nLAYER\n2\nRAHMEN\n70\n0\n62\n7\n6\nCONTINUOUS",
    "0\nENDTAB\n0\nENDSEC",
    "0\nSECTION\n2\nENTITIES",
    ...dxfEnts,
    "0\nENDSEC\n0\nEOF\n",
  ].join("\n");

    return { svg, dxf, pdf, hatSchnitt, blattMm: [W, H], massstab, massstabText, ansichten: ansichten.length, modellMasseMm };
  } finally {
    if (ersatzHandles.length) await kern.anfrage("freigeben", { handles: ersatzHandles }).catch(() => {});
  }
}

// ── Befehl: Technische 2D-Zeichnung (datei.zeichnung) ────────────────────────────────────────────────────
async function zeichnungBefehl(k: Kontext) {
  const par = k.parameter as
    | {
        format?: ZeichnungFormat;
        blatt?: ZeichnungBlatt;
        ansicht?: ZeichnungAnsicht;
        verdeckt?: boolean;
        masse?: boolean;
        vereinfachen?: boolean;
        schnitt?: ZeichnungSchnitt | null;
        schnittPos?: number;
        titel?: string;
      }
    | undefined;
  let format: ZeichnungFormat = par?.format ?? "pdf";
  let blatt: ZeichnungBlatt = par?.blatt ?? "a4";
  let ansicht: ZeichnungAnsicht = par?.ansicht ?? "alle4";
  let verdeckt = par?.verdeckt !== false;
  let masse = par?.masse !== false;
  let schnitt: ZeichnungSchnitt | null = par?.schnitt ?? null;

  const ausfuehren = async () => {
    const z = k.zustand();
    const ziele = z.auswahl.objekte.length ? z.auswahl.objekte : undefined;
    const erg = await zeichnungErstellen(k.kern, z.szene, { blatt, ansicht, verdeckt, masse, vereinfachen: par?.vereinfachen, schnitt, schnittPos: par?.schnittPos, titel: par?.titel, ziele, signal: k.signal });
    const bytes = format === "pdf" ? erg.pdf : new TextEncoder().encode(format === "dxf" ? erg.dxf : erg.svg);
    if (k.quelle === "nutzer") {
      const pfad = await plattform.speichern(`zeichnung.${format}`, bytes, null);
      if (pfad) {
        meldung.value = { text: tr`2D-Zeichnung gespeichert (${blatt.toUpperCase()}, Maßstab ${erg.massstabText}, ${format.toUpperCase()})`, art: "info" };
      }
      return;
    }
    meldung.value = { text: tr`2D-Zeichnung erstellt (${blatt.toUpperCase()}, Maßstab ${erg.massstabText}, ${erg.ansichten} Ansichten)`, art: "info" };
  };

  if (par?.format || par?.blatt || par?.ansicht || par?.schnitt || k.quelle !== "nutzer") return ausfuehren();

  for (;;) {
    const r = await k.frage({
      hinweis: tr("Technische 2D-Zeichnung (HLR) – Optionen wählen, Enter speichert"),
      punkt: false,
      felder: [],
      fertigErlaubt: true,
      gruppen: [
        {
          id: "format",
          name: tr("Format"),
          taste: "f",
          optionen: [
            { wert: "pdf", name: "PDF", an: format === "pdf" },
            { wert: "svg", name: "SVG", an: format === "svg" },
            { wert: "dxf", name: "DXF", an: format === "dxf" },
          ],
        },
        {
          id: "blatt",
          name: tr("Blatt"),
          taste: "b",
          optionen: [
            { wert: "a4", name: "A4", an: blatt === "a4" },
            { wert: "a3", name: "A3", an: blatt === "a3" },
          ],
        },
        {
          id: "ansicht",
          name: tr("Ansichten"),
          taste: "a",
          optionen: [
            { wert: "alle4", name: tr("4 Ansichten"), an: ansicht === "alle4" },
            { wert: "vorne", name: tr("Vorne"), an: ansicht === "vorne" },
            { wert: "oben", name: tr("Oben"), an: ansicht === "oben" },
            { wert: "rechts", name: tr("Rechts"), an: ansicht === "rechts" },
            { wert: "iso", name: tr("Isometrie"), an: ansicht === "iso" },
          ],
        },
        {
          id: "schnitt",
          name: tr("Schnitt A–A"),
          taste: "s",
          optionen: [
            { wert: "aus", name: tr("aus"), an: schnitt === null },
            { wert: "x", name: "X", an: schnitt === "x" },
            { wert: "y", name: "Y", an: schnitt === "y" },
            { wert: "z", name: "Z", an: schnitt === "z" },
          ],
        },
        {
          id: "verdeckt",
          name: tr("Verdeckte Kanten"),
          taste: "v",
          optionen: [
            { wert: "an", name: tr("an"), an: verdeckt },
            { wert: "aus", name: tr("aus"), an: !verdeckt },
          ],
        },
        {
          id: "masse",
          name: tr("Außenmaße"),
          taste: "m",
          optionen: [
            { wert: "an", name: tr("an"), an: masse },
            { wert: "aus", name: tr("aus"), an: !masse },
          ],
        },
      ],
    });
    if (r.art === "wahl") {
      if (r.gruppe === "format") format = r.wert === "dxf" ? "dxf" : r.wert === "svg" ? "svg" : "pdf";
      if (r.gruppe === "blatt") blatt = r.wert === "a3" ? "a3" : "a4";
      if (r.gruppe === "ansicht" && ["alle4", "vorne", "oben", "rechts", "iso"].includes(r.wert)) ansicht = r.wert as ZeichnungAnsicht;
      if (r.gruppe === "schnitt") schnitt = r.wert === "x" || r.wert === "y" || r.wert === "z" ? r.wert : null;
      if (r.gruppe === "verdeckt") verdeckt = r.wert === "an";
      if (r.gruppe === "masse") masse = r.wert === "an";
      continue;
    }
    if (r.art === "fertig") return ausfuehren();
  }
}

let angemeldet = false;
export function zeichnungAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(ZEICHNUNG_ID, zeichnungBefehl);
}
