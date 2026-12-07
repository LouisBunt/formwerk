// werkstücklokaler Bau, ein Abzug je Körper, optionale Eck-Sockel davor.
import { type Einlage, STARTWERTE } from "../../api/daten.ts";
import type { Handle, KernV2, TagHistorie, Vec3 } from "../../api/kern.ts";
import { BODEN_MIN, type MagnetPlan, SOCKEL_BODEN } from "../../werkzeuge/magnetplan.ts";
import { mal, plus } from "../../api/mathe.ts";
import type { BauOptionen } from "../../api/erzeuger.ts";
import { tr } from "../../api/sprache.ts";
export interface MagnetBau { basis: Handle; orte: Vec3[]; normale: Vec3; plan: MagnetPlan; zFlaeche: number; sockel: boolean; wand: number; innen?: boolean; paar?: string; druckOben: Vec3 }
export async function magnetBauen(kern: KernV2, e: MagnetBau, o: Pick<BauOptionen, "signal" | "belegen">) {
  if (!e.orte.length) throw new Error(tr("Mindestens einen Magnetort setzen"));
  const { plan: p } = e, n = e.normale;
  const option = { signal: o.signal }, erzeugt: Handle[] = [];
  const neu = (h: Handle) => { erzeugt.push(h); o.belegen(h); return h; };
  const zylinder = async (ort: Vec3, r: number, unten: number, oben: number) => neu((await kern.anfrage("primitiv", { def: { art: "zylinder", basis: plus(ort, mal(n, unten - e.zFlaeche)), achse: n, radius: r, hoehe: oben - unten } }, option)).koerper);
  const boden = BODEN_MIN;
  const umkreis = p.d / 2 + e.wand;
  let ziel = e.basis;
  const historien: TagHistorie[] = [];
  const materialVoll = async (ort: Vec3, handle: Handle): Promise<boolean> => {
    const probe = await zylinder(ort, umkreis, p.unten - boden, e.zFlaeche);
    const schnitt = neu((await kern.anfrage("boolean", { art: "schneiden", ziel: handle, werkzeuge: [probe] }, option)).koerper);
    const info = await kern.anfrage("info", { handle: schnitt }, option);
    const soll = Math.PI * umkreis ** 2 * (e.zFlaeche - p.unten + boden);
    return info.volumen >= soll * (1 - 1e-5) - .002;
  };
  const fehlen: Vec3[] = [];
  for (const ort of e.orte) if (!await materialVoll(ort, ziel)) fehlen.push(ort);
  if (fehlen.length && !e.sockel) throw new Error(tr("Rand oder Boden zu schmal / Hohlraum unter Magnetort – Sockel auto wählen oder Ort weiter einrücken"));
  if (fehlen.length) {
    const sockel: Handle[] = [];
    for (const ort of fehlen) {
      const unten = p.unten - SOCKEL_BODEN;
      const h = e.zFlaeche - unten;
      const spitze = STARTWERTE.magnet.sockelSpitze, kegelHoehe = umkreis - spitze;
      if (unten - kegelHoehe < -1e-6) throw new Error(tr("Sockel würde unter die vorhandene Unterkante reichen – stärkeren Körper oder offenen Sitz wählen"));
      sockel.push(await zylinder(ort, umkreis, unten, e.zFlaeche));
      sockel.push(neu((await kern.anfrage("primitiv", { def: { art: "kegel", basis: plus(ort, mal(n, -h - kegelHoehe)), achse: n, radius1: spitze, radius2: umkreis, hoehe: kegelHoehe } }, option)).koerper));
    }
    const vereint = await kern.anfrage("boolean", { art: "vereinen", ziel, werkzeuge: sockel }, option);
    ziel = neu(vereint.koerper); historien.push(vereint.historie);
    for (const ort of fehlen) if (!await materialVoll(ort, ziel)) throw new Error(tr("Sockel füllt den notwendigen Rand/Boden nicht vollständig"));
  }
  const werkzeuge: Handle[] = [];
  for (const ort of e.orte) werkzeuge.push(await zylinder(ort, p.d / 2, p.unten, p.art === "eingeschlossen" ? p.oben : e.zFlaeche + .5));
  const r = await kern.anfrage("boolean", { art: "abziehen", ziel, werkzeuge }, option); neu(r.koerper);
  const info = await kern.anfrage("info", { handle: r.koerper }, option);
  if (!info.gueltig || info.koerper !== 1) throw new Error(tr("Magnettaschen ergeben keinen gültigen zusammenhängenden Körper"));
  const vorher = await kern.anfrage("info", { handle: ziel }, option);
  const soll = e.orte.length * Math.PI * (p.d / 2) ** 2 * p.tiefe;
  if (Math.abs(vorher.volumen - info.volumen - soll) > .002 + soll * 1e-5) throw new Error(tr("Taschen überlappen oder sind unvollständig – Magnetorte weiter auseinander setzen"));
  const einlagen: Einlage[] = e.orte.map((ort, i) => ({
    id: `magnet-${i + 1}`, art: "magnet", mitte: ort, achse: n, unten: p.unten - e.zFlaeche, oben: p.oben - e.zFlaeche, radius: p.d / 2,
    eingeschlossen: p.art === "eingeschlossen", markierung: e.innen ? "innen" : "aussen", ...(e.paar && { paar: `${e.paar}-${i}` }), druckOben: e.druckOben,
    parameter: { groesse: p.magnet.id, d: p.magnet.d, h: p.magnet.h, toleranz: p.magnet.toleranz, maxTemp: p.magnet.maxTemp, dTasche: p.d, roheLichteHoehe: p.roheLichteHoehe, luft: p.luft, abdeckung: p.abdeckung, minWand: e.wand, text: tr`Magnete+Kleber ${e.orte.length}x${p.magnet.d}x${p.magnet.h}`, markierungText: e.innen ? tr("Markierung unten") : tr("Markierung oben") },
  }));
  return { handle: r.koerper, historie: r.historie, historien: [...historien, r.historie], einlagen, zwischen: erzeugt.filter(h => h !== r.koerper) };
}
