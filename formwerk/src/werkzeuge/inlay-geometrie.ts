// F8 Kernbau auf dem gemeinsamen Profilbau. Sämtliche erzeugten Handles werden sofort belegt;
// Freigabe und Übernahme gehören dem aufrufenden Befehl (G5), auch bei Abbruch oder Fehler.
import { type Ebene, type Handle, type KernV2, type TagHistorie } from "../kern2/protokoll.ts";
import { konturHochziehen } from "../geometrie/profilbau.ts";
import { flaeche } from "../geometrie/kontur2d.ts";
import { type InlayPlan, RESTBODEN_MIN } from "./inlay-plan.ts";
import { grenzen } from "../geometrie/kontur2d.ts";
import type { TeilCache } from "./werkzeugbau.ts";

export interface InlayBauParameter {
  basis: Handle;
  ebene: Ebene; // lokal am Grundkörper, Normale zeigt aus dem Material
  plan: InlayPlan;
  weitereWerkzeuge?: Handle[];
  cache?: TeilCache; // G5-Sitzung: hält die Werkzeuge bis zum Ende des Booleans
  signal?: AbortSignal;
  belegen?: (h: Handle) => void;
  pruefen?: boolean; // Vorschau kann die exakten Prüfungen auslassen; Übernehmen prüft immer
}
export interface InlayBauErgebnis {
  grund: Handle;
  inlays: Handle[];
  werkzeuge: Handle[];
  historie: TagHistorie;
  zwischen: Handle[];
}
const nahe = (ist: number, soll: number) => Math.abs(ist - soll) <= 1e-4 * soll + 1e-3;

export async function inlayBauen(kern: KernV2, e: InlayBauParameter): Promise<InlayBauErgebnis> {
  if (!e.plan.machbar) throw new Error(e.plan.fehler.join(" · "));
  const erzeugt = new Set<Handle>();
  const neu = (h: Handle) => { erzeugt.add(h); e.belegen?.(h); return h; };
  const { signal, plan, ebene } = e;
  const optionen = { signal };
  const verschieben = (d: number): Ebene => ({ ...ebene, ursprung: ebene.ursprung.map((x, i) => x + ebene.normale[i] * d) as Ebene["ursprung"] });
  const ziehen = (k: InlayPlan["inlay"], von: number, hoehe: number) => konturHochziehen(kern, k, { ebene: verschieben(von), hoehe, vereinen: false, signal, belegen: neu });
  // Die Tasche ragt eine volle mm über die ursprüngliche Fläche hinaus; alle Richtungen sind explizit.
  const basisInfo = await kern.anfrage("info", { handle: e.basis }, optionen);
  let werkzeuge: Handle[];
  if (e.cache) {
    // Durchgehende Prismen im G5-Cache. Änderungen der Tiefe schneiden nur mit einer neuen Schnittbox.
    let dMax = plan.tiefeModell;
    for (const x of [basisInfo.min[0], basisInfo.max[0]]) for (const y of [basisInfo.min[1], basisInfo.max[1]]) for (const z of [basisInfo.min[2], basisInfo.max[2]])
      dMax = Math.max(dMax, -([x, y, z].reduce((sum, v, i) => sum + (v - ebene.ursprung[i]) * ebene.normale[i], 0)));
    const breiteWerkzeuge: Handle[] = [];
    for (const teil of plan.tasche) {
      const schluessel = `inlay|${JSON.stringify([teil, ebene, dMax])}`;
      breiteWerkzeuge.push(await e.cache.teil(schluessel, async (hilfe) => {
        const b = await konturHochziehen(kern, [teil], { ebene: verschieben(-dMax), hoehe: dMax + 1, signal: hilfe.signal, belegen: hilfe.belegen });
        return { handle: b.koerper[0], zwischen: b.zwischen };
      }));
    }
    const g = grenzen(plan.tasche)!;
    const rechteck = [{ aussen: [[g.min[0] - 1, g.min[1] - 1], [g.max[0] + 1, g.min[1] - 1], [g.max[0] + 1, g.max[1] + 1], [g.min[0] - 1, g.max[1] + 1]] as [number, number][], loecher: [] }];
    const box = await ziehen(rechteck, -plan.tiefeModell, plan.tiefeModell + 1);
    werkzeuge = [];
    for (const h of breiteWerkzeuge) {
      const schnitt = await kern.anfrage("boolean", { art: "schneiden", ziel: h, werkzeuge: box.koerper }, optionen);
      werkzeuge.push(neu(schnitt.koerper));
    }
  } else {
    werkzeuge = (await ziehen(plan.tasche, -plan.tiefeModell, plan.tiefeModell + 1)).koerper;
  }
  const alleWerkzeuge = [...(e.weitereWerkzeuge ?? []), ...werkzeuge];

  // Alle Merkmale in genau EINEM Abzug aus basis (Merkmal-Vertrag).
  const grund = await kern.anfrage("boolean", { art: "abziehen", ziel: e.basis, werkzeuge: alleWerkzeuge }, optionen);
  neu(grund.koerper);

  if (e.pruefen !== false) {
    // Exakte Restbodenprüfung. Ein Hohlraum oder zu dünne Deckhaut verfehlt die erwartete Schnittmenge.
    const rest = RESTBODEN_MIN;
    const bodenProbe = await ziehen(plan.tasche, -plan.tiefeModell - rest, rest);
    let volumen = 0;
    for (const h of bodenProbe.koerper) {
      const schnitt = await kern.anfrage("boolean", { art: "schneiden", ziel: grund.koerper, werkzeuge: [h] }, optionen);
      neu(schnitt.koerper);
      volumen += (await kern.anfrage("info", { handle: schnitt.koerper }, optionen)).volumen;
    }
    if (volumen < flaeche(plan.tasche) * rest * (1 - 1e-4)) throw new Error("Restboden zu dünn oder Hohlraum unter der Tasche");
  }

  const einleger = await ziehen(plan.inlay, -plan.tiefeModell, plan.hoehe);
  let inlays = einleger.koerper;
  // Ein Körper mit mehreren Solids wird versucht; gültige getrennte Körper sind der definierte Rückfall.
  if (inlays.length > 1) {
    try {
      const vereint = await kern.anfrage("boolean", { art: "vereinen", ziel: inlays[0], werkzeuge: inlays.slice(1) }, optionen);
      neu(vereint.koerper);
      const info = await kern.anfrage("info", { handle: vereint.koerper }, optionen);
      if (info.gueltig) inlays = [vereint.koerper];
    } catch (fehler) {
      if (signal?.aborted) throw fehler;
      // Getrennte Inlay-Objekte behalten ihre relative Lage und ihre Zuordnung zum Merkmal.
    }
  }
  if (e.pruefen !== false) {
    const grundInfo = await kern.anfrage("info", { handle: grund.koerper }, optionen);
    if (!grundInfo.gueltig || grundInfo.koerper !== basisInfo.koerper) throw new Error("Schnitt unvollständig: Grundkörper ungültig oder zerteilt");
    const soll = flaeche(plan.tasche) * plan.tiefeModell;
    if (!(e.weitereWerkzeuge?.length)) {
      if (!nahe(basisInfo.volumen - grundInfo.volumen, soll)) throw new Error("Schnitt unvollständig: Volumenbilanz der Tasche stimmt nicht");
    } else {
      // Tasche einzeln auf Vollständigkeit prüfen, unabhängig von vorhandenen Bohrungen.
      let schnittVolumen = 0;
      for (const h of werkzeuge) {
        const schnitt = await kern.anfrage("boolean", { art: "schneiden", ziel: e.basis, werkzeuge: [h] }, optionen);
        neu(schnitt.koerper);
        schnittVolumen += (await kern.anfrage("info", { handle: schnitt.koerper }, optionen)).volumen;
      }
      if (!nahe(schnittVolumen, soll)) throw new Error("Schnitt unvollständig: Volumenbilanz der Tasche stimmt nicht");
      // Vollständigkeit ALLER Werkzeuge am tatsächlichen Ergebnis: Vereinigung + Schnitt,
      // kein zweiter Abzug vom Ziel. Überlappende Merkmale zählen damit nur einmal.
      const union = await kern.anfrage("boolean", { art: "vereinen", ziel: alleWerkzeuge[0], werkzeuge: alleWerkzeuge.slice(1) }, optionen);
      neu(union.koerper);
      const schnitt = await kern.anfrage("boolean", { art: "schneiden", ziel: e.basis, werkzeuge: [union.koerper] }, optionen);
      neu(schnitt.koerper);
      const erwartet = (await kern.anfrage("info", { handle: schnitt.koerper }, optionen)).volumen;
      if (!nahe(basisInfo.volumen - grundInfo.volumen, erwartet)) throw new Error("Schnitt unvollständig: Merkmal-Werkzeug fehlt im Grundkörper");
    }
    let v = 0;
    for (const h of inlays) {
      const info = await kern.anfrage("info", { handle: h }, optionen);
      if (!info.gueltig) throw new Error("Schnitt unvollständig: Inlay ist ungültig");
      v += info.volumen;
    }
    if (!nahe(v, flaeche(plan.inlay) * plan.hoehe)) throw new Error("Schnitt unvollständig: Volumenbilanz des Inlays stimmt nicht");
  }
  const ergebnisse = new Set([grund.koerper, ...inlays, ...werkzeuge]);
  return { grund: grund.koerper, inlays, werkzeuge, historie: grund.historie, zwischen: [...erzeugt].filter((h) => !ergebnisse.has(h)) };
}
