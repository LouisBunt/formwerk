// Netzkörper für die Ansicht (G11b): Netzdaten der Szene → aufbereitetes Anzeige-Netz (im Netz-Worker, anzeigenetz.ts)
// in der Form, die Ansicht2.koerperSetzen kennt. Gemerkt je Netz (Identität der unveränderlichen Netzdaten): Undo,
// Verschieben und Duplikate zeichnen ohne neue Rechnung.

import type { Netz } from "../../kern2/protokoll.ts";
import { netzDienst } from "../../netz/dienst.ts";
import type { NetzDaten } from "../../netz/typen.ts";

export interface NetzAnzeige {
  netz: Netz; // ohne Flächen, Kanten-Tags und Fangpunkte: ein Netzkörper ist nur als Ganzes wählbar
  kanten: Float32Array; // scharfe, offene und Mehrfach-Kanten als Strecken
  gekappt: boolean;
}

const gemerkt = new WeakMap<NetzDaten, Promise<NetzAnzeige>>();

export function netzAnzeige(n: NetzDaten): Promise<NetzAnzeige> {
  let p = gemerkt.get(n);
  if (!p) {
    p = netzDienst()
      .anfrage("anzeige", { netz: n })
      .then((a) => ({
        netz: { positionen: a.positionen, normalen: a.normalen, indizes: a.indizes, flaechen: [], kanten: [], fangpunkte: [], toleranz: 0 },
        kanten: a.kanten,
        gekappt: a.kantenGekappt,
      }));
    gemerkt.set(n, p);
    p.catch(() => gemerkt.delete(n));
  }
  return p;
}
