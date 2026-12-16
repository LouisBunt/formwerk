// Pläne fürs Vorspiel: aus Auswahl, Parametern und Antworten eines ändernden Aufrufs die Welt-Punkte (höchstens 3
// Stopps zeigt das Vorspiel), die zu zeigenden Teile und die Erklärung für die Schrittleiste. Nur mit Live-Modus gerufen
// (kx.live) – sonst kostet es nichts.
import { zustand } from "../app/zustand.ts";
import type { Teilauswahl } from "../szene/szene.ts";
import type { Vec3 } from "../kern2/protokoll.ts";
import { erklaerungBauen } from "./live.ts";
import { objektGeometrie } from "./methoden-szene.ts";
import { weltHuelle } from "./methoden-objekt.ts";
import type { LiveLeuchten, LiveVorspielPlan } from "./verteiler.ts";

const istVec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every((v) => typeof v === "number" && Number.isFinite(v));
// Parameter, die einen Ort in Welt-mm nennen (nicht „um“/„richtung“: das sind Verschiebungen)
const ORT_SCHLUESSEL = /^(punkt|punkte|start|ende|ursprung|mitte|position|ort|eckpunkt|ecke|p|a|b|zentrum|ziel|von|bis|bahn|anker|treffer|vonTreffer|nachTreffer)$/;

// Orte aus Parametern (Listen von [x,y,z] und Einzelpunkte unter bekannten Schlüsseln) und aus „@x,y,z…“-Antworten
export function orteAus(parameter: unknown, antworten?: readonly unknown[]): Vec3[] {
  const aus: Vec3[] = [];
  const gehen = (x: unknown, tiefe: number) => {
    if (tiefe > 3 || x === null || typeof x !== "object") return;
    if (Array.isArray(x)) return void x.forEach((y) => (istVec3(y) ? aus.push(y) : gehen(y, tiefe + 1)));
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
      if (ORT_SCHLUESSEL.test(k) && istVec3(v)) aus.push(v);
      else if (ORT_SCHLUESSEL.test(k) && Array.isArray(v)) v.forEach((y) => istVec3(y) && aus.push(y));
      else gehen(v, tiefe + 1);
    }
  };
  gehen(parameter, 0);
  for (const a of antworten ?? []) {
    const t = typeof a === "string" ? a : a && typeof a === "object" && "punkt" in a && typeof (a as { punkt: unknown }).punkt === "string" ? (a as { punkt: string }).punkt : "";
    const m = /^@\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/.exec(t);
    if (m) aus.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  }
  return aus;
}

// Mitte der Objekte und Teile einer Auswahl (Welt-mm) und was davon leuchten soll
export async function auswahlZiele(objekte: readonly string[], teile: readonly Teilauswahl[]): Promise<{ punkte: Vec3[]; hervor: LiveLeuchten; kanten: number; flaechen: number }> {
  const szene = zustand.peek().szene;
  const punkte: Vec3[] = [];
  const flaechen: [string, number[]][] = [];
  const kanten: [string, number[]][] = [];
  const nachObjekt = new Map<string, Teilauswahl[]>();
  for (const t of teile) nachObjekt.set(t.objekt, [...(nachObjekt.get(t.objekt) ?? []), t]);
  for (const [id, ts] of nachObjekt) {
    const o = szene.objekte.get(id);
    if (!o) continue;
    const g = await objektGeometrie(o, "welt", ts.some((t) => t.art === "flaeche"), ts.some((t) => t.art === "kante")).catch(() => null);
    const fl = ts.filter((t) => t.art === "flaeche").map((t) => t.tag);
    const ka = ts.filter((t) => t.art === "kante").map((t) => t.tag);
    if (fl.length) flaechen.push([id, fl]);
    if (ka.length) kanten.push([id, ka]);
    for (const t of ts) {
      const m = t.art === "flaeche" ? g?.flaechen?.find((x) => x.tag === t.tag)?.mitte : g?.kanten?.find((x) => x.tag === t.tag)?.mitte;
      if (m) punkte.push(m);
    }
  }
  for (const id of objekte) {
    const o = szene.objekte.get(id);
    const h = o ? await weltHuelle(o).catch(() => null) : null;
    if (h) punkte.push([(h.min[0] + h.max[0]) / 2, (h.min[1] + h.max[1]) / 2, (h.min[2] + h.max[2]) / 2]);
  }
  return { punkte, hervor: { objekte: [...objekte], flaechen, kanten }, kanten: kanten.reduce((n, [, t]) => n + t.length, 0), flaechen: flaechen.reduce((n, [, t]) => n + t.length, 0) };
}

export interface PlanQuelle {
  befehl: string;
  name: string;
  beschreibung?: string;
  parameter?: unknown;
  antworten?: readonly unknown[];
  auswahl?: { objekte: readonly string[]; teile: readonly Teilauswahl[] } | null;
  tippt?: boolean;
  ohneWerkzeug?: boolean;
}
export async function planBauen(q: PlanQuelle): Promise<LiveVorspielPlan> {
  const z = q.auswahl ? await auswahlZiele(q.auswahl.objekte, q.auswahl.teile) : null;
  const punkte = [...(z?.punkte ?? []), ...orteAus(q.parameter, q.antworten)];
  const erklaerung = erklaerungBauen(q.name, q.parameter, { ...(z && { kanten: z.kanten, flaechen: z.flaechen, objekte: q.auswahl!.objekte.length }) });
  const hervor = z && (z.hervor.objekte.length || z.hervor.flaechen.length || z.hervor.kanten.length) ? z.hervor : undefined;
  return { befehl: q.befehl, name: q.name, ...(q.beschreibung && { beschreibung: q.beschreibung }), erklaerung, ...(punkte.length && { punkte }), ...(hervor && { hervor }), ...(q.tippt && { tippt: true }), ...(q.ohneWerkzeug && { ohneWerkzeug: true }) };
}
