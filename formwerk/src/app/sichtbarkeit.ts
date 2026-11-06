// H und Alt+H (F13 A1): Auswahl ausblenden, alles einblenden – rein über den Zustand, die Tastatur übernimmt den
// Schritt. H blendet Körper, Netze, Kurven und Ebenen der Auswahl aus (auch die Objekte gewählter Flächen und Kanten)
// und hebt die Auswahl auf: ein Schritt „Ausblenden (2)“. Alt+H blendet alles ein: ein Schritt „Alles einblenden“ –
// keiner, wenn nichts verborgen ist. Regionen sind abgeleitet und haben kein eigenes Auge.

import { LEERE_AUSWAHL, mitObjekt, type SzObjekt, type Zustand } from "../szene/szene.ts";

export const ERST_AUSWAEHLEN = "Erst etwas auswählen";

export function auswahlAusblenden(z: Zustand): { name: string; zustand: Zustand } | { meldung: string } {
  const ids = [...new Set([...z.auswahl.objekte, ...z.auswahl.teile.map((t) => t.objekt)])].filter((id) => z.szene.objekte.has(id));
  if (ids.length === 0) return { meldung: ERST_AUSWAEHLEN };
  let s = z.szene;
  let n = 0;
  for (const id of ids) {
    const o = s.objekte.get(id)!;
    if (!o.sichtbar) continue;
    s = mitObjekt(s, { ...o, sichtbar: false } as SzObjekt);
    n++;
  }
  return { name: `Ausblenden (${n})`, zustand: { szene: s, auswahl: LEERE_AUSWAHL } };
}

export function allesEinblenden(z: Zustand): { name: string; zustand: Zustand } | null {
  let s = z.szene;
  for (const o of z.szene.objekte.values()) if (!o.sichtbar) s = mitObjekt(s, { ...o, sichtbar: true } as SzObjekt);
  return s === z.szene ? null : { name: "Alles einblenden", zustand: { ...z, szene: s } };
}
