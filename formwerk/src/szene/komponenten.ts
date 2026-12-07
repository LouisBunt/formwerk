// Komponenten & Instanzen: rekursive Auflösung von Instanzen in Blatt-Körper/Netze mit kombinierter Welt-Matrix.
// Rein, ohne Kern-Abhängigkeit – genutzt in Ansicht (bindung2.ts), Export (export.ts), Stückliste und Zeichnung.

import type { Werkstoff } from "../daten/schema.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import { matMal } from "../werkzeuge/mathe.ts";
import type { Szene, SzObjekt } from "./szene.ts";

export type BlattObjekt = Extract<SzObjekt, { art: "koerper" | "netz" }>;
export type InstanzObjekt = Extract<SzObjekt, { art: "instanz" }>;

export interface AufgeloestesBlatt {
  readonly objekt: BlattObjekt;
  readonly platzierung: Matrix4;
  readonly farbe?: string;
  readonly werkstoff?: Werkstoff;
  readonly quelleInstanz?: string;
}

const MAX_TIEFE = 16;

// Löst eine Instanz rekursiv in alle enthaltenen Körper/Netzkörper mit kombinierter Platzierung auf.
export function instanzBlaetter(
  szene: Szene,
  instanz: Pick<InstanzObjekt, "id" | "komponente" | "platzierung" | "farbe">,
  gesehen: ReadonlySet<string> = new Set(),
  tiefe = 0,
): AufgeloestesBlatt[] {
  if (tiefe > MAX_TIEFE || gesehen.has(instanz.komponente)) return [];
  const komp = szene.komponenten.find((k) => k.id === instanz.komponente);
  if (!komp) return [];
  const weiter = new Set(gesehen);
  weiter.add(komp.id);
  const aus: AufgeloestesBlatt[] = [];
  for (const objId of komp.objekte) {
    const o = szene.objekte.get(objId);
    if (!o) continue;
    const m = matMal(instanz.platzierung, o.platzierung);
    if (o.art === "koerper" || o.art === "netz") {
      aus.push({
        objekt: o,
        platzierung: m,
        farbe: instanz.farbe ?? o.farbe,
        werkstoff: o.werkstoff,
        quelleInstanz: instanz.id,
      });
    } else if (o.art === "instanz") {
      aus.push(
        ...instanzBlaetter(
          szene,
          { id: instanz.id, komponente: o.komponente, platzierung: m, farbe: instanz.farbe ?? o.farbe },
          weiter,
          tiefe + 1,
        ),
      );
    }
  }
  return aus;
}

// Welche Komponenten enthalten `objektId` (direkt oder über geschachtelte Instanzen)?
export function betroffeneKomponenten(szene: Szene, geaenderteIds: ReadonlySet<string>): Set<string> {
  const direkt = new Set<string>();
  for (const k of szene.komponenten) {
    if (k.objekte.some((id) => geaenderteIds.has(id))) direkt.add(k.id);
  }
  if (!direkt.size) return direkt;
  let weiter = true;
  while (weiter) {
    weiter = false;
    for (const k of szene.komponenten) {
      if (direkt.has(k.id)) continue;
      for (const id of k.objekte) {
        const o = szene.objekte.get(id);
        if (o?.art === "instanz" && direkt.has(o.komponente)) {
          direkt.add(k.id);
          weiter = true;
          break;
        }
      }
    }
  }
  return direkt;
}
