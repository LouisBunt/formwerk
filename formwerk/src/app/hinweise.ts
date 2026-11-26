// Hinweise der Anordnung „Geführt“: was an der Szene nicht stimmt, in einfachen Worten, mit einem Knopf zum
// Beheben. Sie kommen nur aus vorhandenen Prüfungen – nichts davon ist druckerbezogen: ein Merkmal, das seinen Ort
// verloren hat, eine Ebene, die nichts mehr verfolgt, ein Netz, das nicht dicht ist, ein ungültiger Körper, ein Teil aus mehreren losen Stücken, gesperrte
// Erzeuger und die Hinweise eines Satzes. Rein: die Prüfungen kommen als Funktionen herein (`Quellen`), die Oberfläche
// (Gefuehrt.tsx) reicht die echten (Kern-Info je Handle, Netz-Bericht, Ebenen-Anzeige, merkmalZeilen, erzeugerZeile) hinein,
// der Test eigene. Fehlt eine Info, gibt es dazu (noch) keinen Hinweis.

import type { ErzeugerZeile, MerkmalZeile } from "../erzeuger/bearbeiten.ts";
import type { Handle } from "../kern2/protokoll.ts";
import type { NetzObjekt } from "../netz/objekte.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";

export type HinweisSchwere = "warn" | "info";
export type HinweisAktionArt = "neuPlatzieren" | "loeschen" | "neuAnhaengen" | "reparieren" | "rueckgaengig";

export interface Hinweis {
  id: string; // stabil: Art, Objekt, ggf. Merkmal
  objekt: string; // Id des betroffenen Objekts
  titel: string; // kurz („Bohrung ohne Ort“)
  text: string; // ein Satz
  schwere: HinweisSchwere;
  aktion?: { art: HinweisAktionArt; name: string; merkmal?: string };
}

export interface Quellen {
  merkmale: (o: SzObjekt) => readonly MerkmalZeile[];
  erzeuger: (szene: Szene, o: SzObjekt) => ErzeugerZeile | null;
  info: (handle: Handle) => { gueltig: boolean; stuecke?: number } | undefined; // stuecke: Zahl der getrennten Stücke, wenn bekannt
  netz: (o: NetzObjekt) => { geschlossen: boolean; offeneKanten: number } | undefined;
  ebene: (id: string) => { verwaist?: string } | undefined;
}

// Reihenfolge: Warnungen vor Infos, sonst die der Szene
export function hinweiseSammeln(szene: Szene, q: Quellen): Hinweis[] {
  const aus: Hinweis[] = [];
  for (const o of szene.objekte.values()) {
    if (o.art === "koerper") {
      for (const m of q.merkmale(o)) {
        if (!m.verwaist) continue;
        aus.push({
          id: `merkmal:${o.id}:${m.id}`,
          objekt: o.id,
          titel: `${m.name} ohne Ort`,
          text: `${m.name} an ‚${o.name}‘ hat ihren Ort verloren`,
          schwere: "warn",
          aktion: m.neuPlatzieren === null ? { art: "neuPlatzieren", name: "Neu platzieren", merkmal: m.id } : { art: "loeschen", name: "Löschen", merkmal: m.id },
        });
      }
      const info = q.info(o.handle);
      if (info && info.gueltig === false)
        aus.push({ id: `ungueltig:${o.id}`, objekt: o.id, titel: "Körper ungültig", text: "Körper ist ungültig – letzten Schritt zurücknehmen?", schwere: "warn", aktion: { art: "rueckgaengig", name: "Rückgängig" } });
      // Ein Teil aus mehreren losen Stücken (zum Beispiel ein Loch, das breiter ist als das Teil): gültig, aber so druckt man es nicht
      if (info && info.stuecke !== undefined && info.stuecke > 1)
        aus.push({
          id: `getrennt:${o.id}`,
          objekt: o.id,
          titel: "Das Teil ist zerfallen",
          text: `‚${o.name}‘ besteht aus ${info.stuecke} losen Stücken – ↶ Rückgängig und kleiner bohren`,
          schwere: "warn",
          aktion: { art: "rueckgaengig", name: "Rückgängig" },
        });
      const e = q.erzeuger(szene, o);
      if (e?.grund) aus.push({ id: `gesperrt:${o.id}`, objekt: o.id, titel: `${e.name} gesperrt`, text: e.grund, schwere: "info" });
      for (const [i, h] of (e?.satz?.hinweise ?? []).entries()) aus.push({ id: `satz:${o.id}:${i}`, objekt: o.id, titel: "Hinweis zum Satz", text: h, schwere: "info" });
    } else if (o.art === "ebene") {
      if (o.verwaist || q.ebene(o.id)?.verwaist)
        aus.push({ id: `ebene:${o.id}`, objekt: o.id, titel: "Ebene ohne Bezug", text: `‚${o.name}‘ folgt nichts mehr`, schwere: "warn", aktion: { art: "neuAnhaengen", name: "Neu anhängen" } });
    } else if (o.art === "netz") {
      const b = q.netz(o);
      if (b && !b.geschlossen)
        aus.push({
          id: `netz:${o.id}`,
          objekt: o.id,
          titel: "STL-Teil nicht dicht",
          text: `STL-Teil nicht dicht – ${b.offeneKanten} offene ${b.offeneKanten === 1 ? "Kante" : "Kanten"}`,
          schwere: "warn",
          aktion: { art: "reparieren", name: "Reparieren" },
        });
    }
  }
  return [...aus.filter((h) => h.schwere === "warn"), ...aus.filter((h) => h.schwere === "info")];
}

// „Nächster Schritt“: der erste Hinweis mit Knopf (Warnungen zuerst), sonst keiner
export const naechsterSchritt = (h: readonly Hinweis[]): Hinweis | null => h.find((x) => x.aktion) ?? null;

// Pins am Modell: höchstens 3, Warnungen zuerst (die Liste ist schon so geordnet)
export const PINS_MAX = 3;
export const pinsAuswahl = (h: readonly Hinweis[]): Hinweis[] => h.filter((x) => x.schwere === "warn").slice(0, PINS_MAX);
