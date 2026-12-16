// Blech-Werkzeuge (Etappe 10 Voll-CAD):
// - blech.basis: Basisblech aus Maßen oder gezeichneter Region/Kurve (mit Werkstoff)
// - blech.flansch: Kanten-Flansch an einer oder mehreren geraden Blechkanten (Biegeradius, Winkel, Position, Freistich)
// - blech.abwickeln: Exakte 1:1-Abwicklung mit K-Faktor als 3D-Flachkörper und/oder Multi-Layer-DXF & 1:1-SVG

import { type Kontext, meldung } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen } from "../befehle/register.ts";
import { werkstoffVon } from "../daten/werkstoffe.ts";
import { kreisErkennen, KREIS_TOLERANZ } from "../export/skizze.ts";
import type { Ergebnisse, Handle, Vec3 } from "../kern2/protokoll.ts";
import { plattform } from "../plattform.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { mitObjekt, neueId, type Szene, type SzObjekt } from "../szene/szene.ts";
import { EINS, verschiebung } from "./mathe.ts";

function neuerName(szene: Szene, basis: string): string {
  const namen = new Set([...szene.objekte.values()].map((o) => o.name));
  if (!namen.has(basis)) return basis;
  let n = 2;
  while (namen.has(`${basis} ${n}`)) n++;
  return `${basis} ${n}`;
}
const nurDiese = (objekte: string[]) => ({ objekte, teile: [] as [] });

export const BLECH_BASIS_ID = "blech.basis";
export const BLECH_FLANSCH_ID = "blech.flansch";
export const BLECH_ABWICKELN_ID = "blech.abwickeln";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type FlanschPosition = "biegungAussen" | "innen" | "aussen";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });
const zahlKurz = (v: number) => (Math.round(v * 100) / 100).toLocaleString(gebiet(), { maximumFractionDigits: 2 });
const fNum = (v: number) => (Math.abs(v) < 1e-9 ? "0" : Number(v.toFixed(4)).toString());
const svgEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BLECH_WERKSTOFFE = ["alu", "stahl", "edelstahl", "messing", "kupfer"] as const;

export function blechAbwicklungDateien(
  erg: Ergebnisse["blechAbwickeln"],
  titel = tr("Blech-Abwicklung"),
): { dxf: string; svg: string } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const dazu = (p: readonly [number, number]) => {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  };
  for (const poly of erg.aussen) for (const p of poly) dazu(p);
  for (const poly of erg.loecher) for (const p of poly) dazu(p);
  for (const bl of erg.biegelinien) { dazu(bl.a); dazu(bl.b); }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 10; minY = 0; maxY = 10; }

  // Koordinaten ab (0, 0) für sauberen 1:1-Laser-/CNC-Zuschnitt
  const ox = minX;
  const oy = minY;
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const tx = (x: number) => x - ox;
  const ty = (y: number) => y - oy;

  // ── 1:1 Multi-Layer-DXF ──────────────────────────────────────────────────
  const dxfZeilen: string[] = [
    "0", "SECTION", "2", "HEADER",
    "9", "$INSUNITS", "70", "4", // mm
    "0", "ENDSEC",
    "0", "SECTION", "2", "TABLES",
    "0", "TABLE", "2", "LTYPE", "70", "2",
    "0", "LTYPE", "2", "CONTINUOUS", "70", "0", "3", "Solid line", "72", "65", "73", "0", "40", "0.0", // sprache: fest
    "0", "LTYPE", "2", "DASHED", "70", "0", "3", "Dashed", "72", "65", "73", "2", "40", "6.0", "49", "4.0", "49", "-2.0", // sprache: fest
    "0", "ENDTAB",
    "0", "TABLE", "2", "LAYER", "70", "5",
    "0", "LAYER", "2", "AUSSENKONTUR", "70", "0", "62", "7", "6", "CONTINUOUS",
    "0", "LAYER", "2", "INNENKONTUR", "70", "0", "62", "3", "6", "CONTINUOUS",
    "0", "LAYER", "2", "BIEGELINIE_OBEN", "70", "0", "62", "5", "6", "DASHED",
    "0", "LAYER", "2", "BIEGELINIE_UNTEN", "70", "0", "62", "1", "6", "DASHED",
    "0", "LAYER", "2", "BESCHRIFTUNG", "70", "0", "62", "2", "6", "CONTINUOUS",
    "0", "ENDTAB",
    "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES",
  ];

  const dxfPoly = (layer: string, poly: readonly [number, number][]) => {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      dxfZeilen.push(
        "0", "LINE", "8", layer,
        "10", fNum(tx(a[0])), "20", fNum(ty(a[1])), "30", "0",
        "11", fNum(tx(b[0])), "21", fNum(ty(b[1])), "31", "0",
      );
    }
  };

  for (const poly of erg.aussen) dxfPoly("AUSSENKONTUR", poly);
  for (const poly of erg.loecher) {
    const k = kreisErkennen(poly.map(([x, y]) => [tx(x), ty(y)]), KREIS_TOLERANZ);
    if (k) {
      dxfZeilen.push("0", "CIRCLE", "8", "INNENKONTUR", "10", fNum(k.mitte[0]), "20", fNum(k.mitte[1]), "30", "0", "40", fNum(k.radius));
    } else {
      dxfPoly("INNENKONTUR", poly);
    }
  }
  for (const bl of erg.biegelinien) {
    const oben = bl.winkel >= 0;
    const layer = oben ? "BIEGELINIE_OBEN" : "BIEGELINIE_UNTEN";
    dxfZeilen.push(
      "0", "LINE", "8", layer,
      "10", fNum(tx(bl.a[0])), "20", fNum(ty(bl.a[1])), "30", "0",
      "11", fNum(tx(bl.b[0])), "21", fNum(ty(bl.b[1])), "31", "0",
    );
    const mx = tx((bl.a[0] + bl.b[0]) * 0.5);
    const my = ty((bl.a[1] + bl.b[1]) * 0.5);
    const label = `${oben ? "UP" : "DOWN"} ${fNum(Math.abs(bl.winkel))} deg R${fNum(bl.radius)}`; // sprache: fest
    dxfZeilen.push("0", "TEXT", "8", "BESCHRIFTUNG", "10", fNum(mx), "20", fNum(my), "30", "0", "40", "2.5", "1", label);
  }
  const zuschnittText = `${titel} | ${fNum(erg.breite)} x ${fNum(erg.hoehe)} mm | s=${fNum(erg.dicke)} mm | K=${fNum(erg.kFaktor)}`;
  dxfZeilen.push("0", "TEXT", "8", "BESCHRIFTUNG", "10", "0", "20", fNum(-6), "30", "0", "40", "3.0", "1", zuschnittText);
  dxfZeilen.push("0", "ENDSEC", "0", "EOF");

  // ── 1:1 Millimeter-SVG ───────────────────────────────────────────────────
  const rand = 10;
  const svgW = w + rand * 2;
  const svgH = h + rand * 2 + 8;
  const sy = (y: number) => rand + (h - ty(y));
  const sx = (x: number) => rand + tx(x);
  const pathStr = (poly: readonly [number, number][]) =>
    poly.map(([x, y], i) => `${i === 0 ? "M" : "L"}${fNum(sx(x))} ${fNum(sy(y))}`).join(" ") + " Z";

  const svgAussen = erg.aussen.map((p) => `<path d="${pathStr(p)}" />`).join("\n    ");
  const svgInnen = erg.loecher.map((p) => `<path d="${pathStr(p)}" />`).join("\n    ");
  const svgBiegungen = erg.biegelinien.map((bl) => {
    const oben = bl.winkel >= 0;
    const farbe = oben ? "#2563eb" : "#dc2626";
    const mx = sx((bl.a[0] + bl.b[0]) * 0.5);
    const my = sy((bl.a[1] + bl.b[1]) * 0.5);
    const txt = `${oben ? "↑" : "↓"} ${fNum(Math.abs(bl.winkel))}° R${fNum(bl.radius)}`;
    return `<line x1="${fNum(sx(bl.a[0]))}" y1="${fNum(sy(bl.a[1]))}" x2="${fNum(sx(bl.b[0]))}" y2="${fNum(sy(bl.b[1]))}" stroke="${farbe}" stroke-width="0.3" stroke-dasharray="3,1.5" />\n    <text x="${fNum(mx)}" y="${fNum(my - 1.2)}" font-size="2.5" fill="${farbe}" text-anchor="middle">${svgEsc(txt)}</text>`;
  }).join("\n    ");

  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fNum(svgW)}mm" height="${fNum(svgH)}mm" viewBox="0 0 ${fNum(svgW)} ${fNum(svgH)}">`,
    `  <title>${svgEsc(titel)}</title>`,
    `  <g id="aussenkontur" fill="none" stroke="#111827" stroke-width="0.35">`,
    `    ${svgAussen}`,
    `  </g>`,
    `  <g id="innenkontur" fill="none" stroke="#059669" stroke-width="0.3">`,
    `    ${svgInnen}`,
    `  </g>`,
    `  <g id="biegelinien">`,
    `    ${svgBiegungen}`,
    `  </g>`,
    `  <g id="beschriftung" font-family="sans-serif" font-size="3" fill="#374151">`,
    `    <text x="${fNum(rand)}" y="${fNum(svgH - 2.5)}">${svgEsc(zuschnittText)}</text>`,
    `  </g>`,
    `</svg>`,
  ].join("\n");

  return { dxf: dxfZeilen.join("\n"), svg };
}

async function blechBasisBefehl(k: Kontext): Promise<void> {
  const par = k.parameter as { breite?: number; tiefe?: number; dicke?: number; werkstoff?: string; profil?: string } | undefined;
  let breite = typeof par?.breite === "number" && par.breite > 0 ? par.breite : 80;
  let tiefe = typeof par?.tiefe === "number" && par.tiefe > 0 ? par.tiefe : 50;
  let dicke = typeof par?.dicke === "number" && par.dicke > 0 ? par.dicke : 1.5;
  let werkstoffId = typeof par?.werkstoff === "string" && werkstoffVon(par.werkstoff) ? par.werkstoff : "alu";

  const z0 = k.zustand();
  const gewaehltesProfil = (): { handle: Handle; name?: string } | null => {
    const id = par?.profil ?? z0.auswahl.objekte[0];
    if (!id) return null;
    const o = z0.szene.objekte.get(id);
    if (o?.art === "kurve") return { handle: o.handle, name: o.name };
    return null;
  };
  const profilObj = par?.breite === undefined && par?.tiefe === undefined ? gewaehltesProfil() : null;

  const ausfuehren = async () => {
    if (!(dicke > 0.05 && dicke <= 50)) throw fehler(tr("Blechdicke muss zwischen 0,05 und 50 mm liegen."));
    const z = k.zustand();
    let handle: Handle;
    if (profilObj) {
      const erg = await k.kern.anfrage("hochziehen", { profil: profilObj.handle, hoehe: dicke }, { signal: k.signal });
      handle = erg.koerper;
    } else {
      if (!(breite > 0.5 && tiefe > 0.5)) throw fehler(tr("Breite und Tiefe müssen > 0,5 mm sein."));
      const erg = await k.kern.anfrage("primitiv", { def: { art: "quader", ecke: [0, 0, 0], groesse: [breite, tiefe, dicke] } }, { signal: k.signal });
      handle = erg.koerper;
    }
    const w = werkstoffVon(werkstoffId);
    const id = neueId("koerper");
    const obj: Koerper = {
      id,
      name: neuerName(z.szene, tr("Blech")),
      art: "koerper",
      handle,
      platzierung: EINS,
      sichtbar: true,
      gesperrt: false,
      druckbar: true,
      flaechenFarben: [],
      ...(w && { werkstoff: { id: w.id, dichte: w.dichte, name: w.name } }),
    };
    k.uebernehmen(tr`Basisblech ${zahlKurz(dicke)} mm`, { szene: mitObjekt(z.szene, obj), auswahl: nurDiese([id]) });
  };

  if (par?.breite !== undefined || par?.tiefe !== undefined || par?.dicke !== undefined || par?.werkstoff !== undefined || par?.profil !== undefined || k.quelle !== "nutzer") {
    return ausfuehren();
  }

  for (;;) {
    const r = await k.frage({
      hinweis: profilObj
        ? tr("Basisblech aus gewähltem Profil – Dicke & Werkstoff wählen, Enter erstellt")
        : tr("Basisblech erstellen – Maße, Dicke & Werkstoff wählen, Enter erstellt"),
      punkt: false,
      fertigErlaubt: true,
      felder: profilObj
        ? [{ id: "dicke", name: tr("Dicke"), einheit: "mm", wert: dicke, min: 0.1, max: 30, schritt: 0.5 }]
        : [
            { id: "breite", name: tr("Breite"), einheit: "mm", wert: breite, min: 1, max: 2000, schritt: 5 },
            { id: "tiefe", name: tr("Tiefe"), einheit: "mm", wert: tiefe, min: 1, max: 2000, schritt: 5 },
            { id: "dicke", name: tr("Dicke"), einheit: "mm", wert: dicke, min: 0.1, max: 30, schritt: 0.5 },
          ],
      gruppen: [
        {
          id: "werkstoff",
          name: tr("Werkstoff"),
          taste: "w",
          optionen: BLECH_WERKSTOFFE.map((id) => ({ wert: id, name: werkstoffVon(id)?.name ?? id, an: werkstoffId === id })),
        },
      ],
    });
    if (r.art === "feld") {
      const v = Number(r.wert);
      if (Number.isFinite(v) && v > 0) {
        if (r.feld === "breite") breite = v;
        if (r.feld === "tiefe") tiefe = v;
        if (r.feld === "dicke") dicke = v;
      }
      continue;
    }
    if (r.art === "wahl" && r.gruppe === "werkstoff") {
      if (werkstoffVon(r.wert)) werkstoffId = r.wert;
      continue;
    }
    if (r.art === "fertig") return ausfuehren();
  }
}

async function blechFlanschBefehl(k: Kontext): Promise<void> {
  const par = k.parameter as {
    koerper?: string;
    kante?: number;
    kanten?: number[];
    laenge?: number;
    winkel?: number;
    radius?: number;
    position?: FlanschPosition;
    breite?: number;
    freistich?: number;
  } | undefined;

  let laenge = typeof par?.laenge === "number" && par.laenge > 0 ? par.laenge : 25;
  let winkel = typeof par?.winkel === "number" && par.winkel !== 0 ? par.winkel : 90;
  let radius = typeof par?.radius === "number" && par.radius >= 0.05 ? par.radius : undefined;
  let position: FlanschPosition = par?.position === "innen" || par?.position === "aussen" ? par.position : "biegungAussen";
  const breite = typeof par?.breite === "number" && par.breite > 0 ? par.breite : undefined;
  const freistich = typeof par?.freistich === "number" && par.freistich >= 0 ? par.freistich : undefined;

  const z0 = k.zustand();
  const kantenAuswahl = z0.auswahl.teile.filter((t) => t.art === "kante");
  const zielId = par?.koerper ?? kantenAuswahl[0]?.objekt ?? z0.auswahl.objekte[0];
  const zielObj = zielId ? z0.szene.objekte.get(zielId) : undefined;
  if (!zielObj || zielObj.art !== "koerper") {
    throw fehler(tr("Wähle zuerst eine gerade Kante an einem Blechkörper."));
  }
  const kantenTags: number[] = par?.kanten?.length
    ? [...par.kanten]
    : par?.kante !== undefined
      ? [par.kante]
      : kantenAuswahl.filter((t) => t.objekt === zielObj.id).map((t) => t.tag);

  if (!kantenTags.length) {
    throw fehler(tr("Mindestens eine gerade Blechkante wählen (Kanten-Auswahl mit Taste 3)."));
  }

  const ausfuehren = async () => {
    const z = k.zustand();
    const o = z.szene.objekte.get(zielObj.id) as Koerper | undefined;
    if (!o || o.art !== "koerper") return;

    // Vorherige Kanten-Mittelpunkte merken für Mehrkanten-Flansche
    const infoStart = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
    const kantenMitten = kantenTags.map((tag) => {
      const ki = infoStart.kanten.find((x) => x.tag === tag);
      return ki ? { tag, mitte: ki.mitte as Vec3, laenge: ki.laenge } : { tag, mitte: null, laenge: 0 };
    });

    let aktuellesHandle = o.handle;
    const zwischen: Handle[] = [];
    let uebernommen = false;
    try {
      for (let i = 0; i < kantenMitten.length; i++) {
        let tag = kantenMitten[i].tag;
        if (i > 0 && kantenMitten[i].mitte) {
          const infoAkt = await k.kern.anfrage("info", { handle: aktuellesHandle }, { signal: k.signal });
          const m = kantenMitten[i].mitte!;
          const gefunden = infoAkt.kanten.find(
            (x) => x.typ === "linie" && Math.hypot(x.mitte[0] - m[0], x.mitte[1] - m[1], x.mitte[2] - m[2]) < 1e-3,
          );
          if (!gefunden) throw fehler(tr("Folgekante wurde nach der vorherigen Biegung nicht mehr gefunden."));
          tag = gefunden.tag;
        }
        const erg = await k.kern.anfrage("blechFlansch", {
          koerper: aktuellesHandle,
          kante: tag,
          laenge,
          winkel,
          ...(radius !== undefined && { radius }),
          position,
          ...(breite !== undefined && { breite }),
          ...(freistich !== undefined && { freistich }),
        }, { signal: k.signal });
        if (i > 0) zwischen.push(aktuellesHandle);
        aktuellesHandle = erg.koerper;
      }
      const neu: Koerper = { ...o, handle: aktuellesHandle, erzeuger: undefined };
      uebernommen = true;
      k.uebernehmen(tr`Kanten-Flansch ${zahlKurz(laenge)} mm · ${zahlKurz(winkel)}°`, {
        szene: mitObjekt(z.szene, neu),
        auswahl: nurDiese([o.id]),
      });
    } finally {
      if (!uebernommen && aktuellesHandle !== o.handle) zwischen.push(aktuellesHandle);
      if (zwischen.length) await k.kern.anfrage("freigeben", { handles: zwischen }).catch(() => {});
    }
  };

  if (par?.laenge !== undefined || par?.winkel !== undefined || par?.radius !== undefined || par?.position !== undefined || k.quelle !== "nutzer") {
    return ausfuehren();
  }

  for (;;) {
    const r = await k.frage({
      hinweis: tr("Kanten-Flansch anbiegen – Länge, Winkel, Radius & Position wählen, Enter übernimmt"),
      punkt: false,
      fertigErlaubt: true,
      felder: [
        { id: "laenge", name: tr("Schenkellänge"), einheit: "mm", wert: laenge, min: 0.5, max: 1000, schritt: 5 },
        { id: "winkel", name: tr("Winkel"), einheit: "°", wert: winkel, min: -180, max: 180, schritt: 15 },
        { id: "radius", name: tr("Biegeradius"), einheit: "mm", platzhalter: tr("= Dicke"), ...(radius !== undefined && { wert: radius }), min: 0.05, max: 100, schritt: 0.5 },
      ],
      gruppen: [
        {
          id: "position",
          name: tr("Position"),
          taste: "p",
          optionen: [
            { wert: "biegungAussen", name: tr("Biegung außen"), an: position === "biegungAussen" },
            { wert: "innen", name: tr("Innen bündig"), an: position === "innen" },
            { wert: "aussen", name: tr("Schenkel außen"), an: position === "aussen" },
          ],
        },
      ],
    });
    if (r.art === "feld") {
      const v = Number(r.wert);
      if (Number.isFinite(v)) {
        if (r.feld === "laenge" && v > 0) laenge = v;
        if (r.feld === "winkel" && Math.abs(v) >= 1 && Math.abs(v) <= 180) winkel = v;
        if (r.feld === "radius") radius = v >= 0.05 ? v : undefined;
      }
      continue;
    }
    if (r.art === "wahl" && r.gruppe === "position") {
      if (r.wert === "biegungAussen" || r.wert === "innen" || r.wert === "aussen") position = r.wert;
      continue;
    }
    if (r.art === "fertig") return ausfuehren();
  }
}

async function blechAbwickelnBefehl(k: Kontext): Promise<void> {
  const par = k.parameter as {
    koerper?: string;
    referenzFlaeche?: number;
    kFaktor?: number;
    alsKoerper?: boolean;
    format?: "dxf" | "svg";
  } | undefined;

  let kFaktor = typeof par?.kFaktor === "number" ? par.kFaktor : 0.44;
  let alsKoerper = par?.alsKoerper ?? false;
  let format: "dxf" | "svg" = par?.format === "svg" ? "svg" : "dxf";

  const z0 = k.zustand();
  const flaechenAuswahl = z0.auswahl.teile.find((t) => t.art === "flaeche");
  const zielId = par?.koerper ?? flaechenAuswahl?.objekt ?? z0.auswahl.objekte[0];
  const zielObj = zielId ? z0.szene.objekte.get(zielId) : undefined;
  if (!zielObj || zielObj.art !== "koerper") {
    throw fehler(tr("Wähle zuerst einen Blechkörper zum Abwickeln."));
  }
  const refTag = par?.referenzFlaeche ?? (flaechenAuswahl?.objekt === zielObj.id ? flaechenAuswahl.tag : undefined);

  const ausfuehren = async () => {
    const z = k.zustand();
    const o = z.szene.objekte.get(zielObj.id) as Koerper | undefined;
    if (!o || o.art !== "koerper") return;

    const erg = await k.kern.anfrage("blechAbwickeln", {
      koerper: o.handle,
      ...(refTag !== undefined && { referenzFlaeche: refTag }),
      kFaktor,
      alsKoerper,
    }, { signal: k.signal });

    const { dxf, svg } = blechAbwicklungDateien(erg, tr`${o.name} Abwicklung`);

    if (alsKoerper && erg.koerper !== undefined) {
      const infoOrig = await k.kern.anfrage("info", { handle: o.handle }, { signal: k.signal });
      const infoAbw = await k.kern.anfrage("info", { handle: erg.koerper }, { signal: k.signal });
      const versatzX = infoOrig.max[0] - infoAbw.min[0] + 20;
      const versatzY = infoOrig.min[1] - infoAbw.min[1];
      const id = neueId("koerper");
      const abwObj: Koerper = {
        id,
        name: neuerName(z.szene, tr`${o.name} (Abwicklung)`),
        art: "koerper",
        handle: erg.koerper,
        platzierung: verschiebung([versatzX, versatzY, 0]),
        sichtbar: true,
        gesperrt: false,
        druckbar: true,
        flaechenFarben: [],
        ...(o.werkstoff && { werkstoff: o.werkstoff }),
      };
      k.uebernehmen(tr`Blech abwickeln (K=${zahlKurz(kFaktor)})`, {
        szene: mitObjekt(z.szene, abwObj),
        auswahl: nurDiese([id]),
      });
    }

    const bytes = new TextEncoder().encode(format === "svg" ? svg : dxf);
    if (k.quelle === "nutzer") {
      await plattform.speichern(`${o.name.replace(/\s+/g, "_")}_abwicklung.${format}`, bytes, null);
    }
    meldung.value = {
      text: tr`Abwicklung: ${zahlKurz(erg.breite)} × ${zahlKurz(erg.hoehe)} mm (s = ${zahlKurz(erg.dicke)} mm, ${erg.biegelinien.length} Biegungen, ${erg.loecher.length} Löcher, K = ${zahlKurz(kFaktor)})`,
      art: "info",
    };
  };

  if (par?.kFaktor !== undefined || par?.alsKoerper !== undefined || par?.format !== undefined || k.quelle !== "nutzer") {
    return ausfuehren();
  }

  for (;;) {
    const r = await k.frage({
      hinweis: tr("Blech 1:1 abwickeln – K-Faktor, 3D-Körper & Exportformat wählen, Enter startet"),
      punkt: false,
      fertigErlaubt: true,
      felder: [{ id: "kFaktor", name: tr("K-Faktor"), wert: kFaktor, min: 0, max: 1, schritt: 0.02 }],
      gruppen: [
        {
          id: "format",
          name: tr("1:1-Export"),
          taste: "f",
          optionen: [
            { wert: "dxf", name: "DXF", an: format === "dxf" },
            { wert: "svg", name: "SVG", an: format === "svg" },
          ],
        },
        {
          id: "alsKoerper",
          name: tr("3D-Abwicklung"),
          taste: "k",
          optionen: [
            { wert: "aus", name: tr("nur Datei"), an: !alsKoerper },
            { wert: "an", name: tr("als Körper in Szene"), an: alsKoerper },
          ],
        },
      ],
    });
    if (r.art === "feld" && r.feld === "kFaktor") {
      const v = Number(r.wert);
      if (Number.isFinite(v) && v >= 0 && v <= 1) kFaktor = v;
      continue;
    }
    if (r.art === "wahl") {
      if (r.gruppe === "format") format = r.wert === "svg" ? "svg" : "dxf";
      if (r.gruppe === "alsKoerper") alsKoerper = r.wert === "an";
      continue;
    }
    if (r.art === "fertig") return ausfuehren();
  }
}

let angemeldet = false;
export function blechAnmelden() {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen(BLECH_BASIS_ID, blechBasisBefehl);
  ausfuehrungSetzen(BLECH_FLANSCH_ID, blechFlanschBefehl);
  ausfuehrungSetzen(BLECH_ABWICKELN_ID, blechAbwickelnBefehl);
}
