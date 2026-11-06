// F4 Gridfinity – Bau (Kern über den Teil-Cache G5; Geometrie in werkzeuge/gridfinitygeometrie.ts, F04 §6).
// - Behälter: EIN Körper, Drucklage = Einbaulage (Füße unten, druckOben +Z).
// - Grundplatte: je Kachel ein Körper (Satz „kachel-1“ …, eine Gruppe – der G1-Rahmen legt sie an).
// - Umriss: Hülle als Rundquader (ein Kernaufruf, gecacht) – die Vorschau ohne Körper im WASM-Kern bzw. über dem
//   Budget (F04 §3.2, Steuerung in vorschau.ts). Gleiche Rolle, Anordnung und Teilzahl wie der echte Bau.
// Fertige Körper liegen unter ihrem Plan-Schlüssel im Teil-Cache des Laufs: zurück auf einen früheren Wert kostet
// keinen Kernaufruf, und die Kacheln einer Schublade mit gleichem Raster und Rand entstehen nur einmal.
// Kein `info` auf dem Endkörper (F04 §6 Nr. 7: der Boolean prüft schon; 0,7–4,9 s gespart) – die Tests prüfen ihn.

import type { Handle, KernV2, Vec3 } from "../../kern2/protokoll.ts";
import { BETT } from "../../geometrie/profilbau.ts";
import { behaelterBauen, grundplatteBauen } from "../../werkzeuge/gridfinitygeometrie.ts";
import type { BauErgebnis, BauOptionen, TeilErgebnis } from "../typen.ts";
import type { BehaelterBauplan, PlattenBauplan, Umriss } from "./plan.ts";

export const DRUCK_OBEN: Vec3 = [0, 0, 1];

const schluessel = (art: string, daten: unknown) => `gridfinity:${art}|${JSON.stringify(daten)}`;

export async function behaelterTeile(kern: KernV2, plan: BehaelterBauplan, o: BauOptionen): Promise<BauErgebnis> {
  o.signal.throwIfAborted();
  const handle = await o.cache.teil(schluessel("behaelter", plan.gf), (h) => behaelterBauen(kern, plan.gf, { signal: h.signal ?? o.signal, belegen: h.belegen }));
  return { teile: [teil("behaelter", plan.name, handle, plan.anordnung)], info: [], hinweise: [] };
}

export async function platteTeile(kern: KernV2, plan: PlattenBauplan, o: BauOptionen): Promise<BauErgebnis> {
  const teile: TeilErgebnis[] = [];
  for (const k of plan.kacheln) {
    o.signal.throwIfAborted();
    const p = { nx: k.nx, ny: k.ny, rand: { links: k.links, rechts: k.rechts, vorn: k.vorn, hinten: k.hinten }, art: plan.boden ? ("boden" as const) : ("duenn" as const), magnete: plan.magnete };
    const handle = await o.cache.teil(schluessel("platte", [p, plan.masse]), (h) => grundplatteBauen(kern, p, plan.masse, { signal: h.signal ?? o.signal, belegen: h.belegen }));
    teile.push(teil(k.rolle, k.name, handle, k.anordnung));
  }
  return { teile, info: [], hinweise: [] };
}

const teil = (rolle: string, name: string, handle: Handle, anordnung: TeilErgebnis["anordnung"]): TeilErgebnis => ({ rolle, name, handle, anordnung, druckOben: [...DRUCK_OBEN], druckbar: true });

// Vorschau ohne Körper: die Hülle (Außenmaß, Außenradius) – ein Rundquader je Teil aus dem Cache. Die Info-Zeile dazu
// setzt vorschau.ts schon in die Frage (die Bau-Info käme erst mit der nächsten Frage).

async function umrissHandle(o: BauOptionen, u: Umriss): Promise<Handle> {
  return o.cache.werkzeug({ art: "rundquader", ebene: BETT, mitte: u.mitte, breite: u.breite, tiefe: u.tiefe, radius: u.radius, hoehe: u.hoehe, rolle: "umriss" });
}

export async function behaelterUmriss(_kern: KernV2, plan: BehaelterBauplan, o: BauOptionen): Promise<BauErgebnis> {
  o.signal.throwIfAborted();
  return { teile: [teil("behaelter", plan.name, await umrissHandle(o, plan.umriss), plan.anordnung)], info: [], hinweise: [] };
}

export async function platteUmriss(_kern: KernV2, plan: PlattenBauplan, o: BauOptionen): Promise<BauErgebnis> {
  const teile: TeilErgebnis[] = [];
  for (const k of plan.kacheln) {
    o.signal.throwIfAborted();
    teile.push(teil(k.rolle, k.name, await umrissHandle(o, k.umriss), k.anordnung));
  }
  return { teile, info: [], hinweise: [] };
}
