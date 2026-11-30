// Objekt-Sperre (1.0): ein gesperrtes Objekt lässt sich weder löschen noch bewegen – vom Nutzer
// nicht (Entf, Verschieben, Drehen, Skalieren, Ziehen) und auch nicht per Fern/MCP. Die Sperre setzt das Schloss im
// Szenenbaum, das Kontextmenü oder der Befehl „Sperren/Entsperren“ (werkzeuge/sperre.ts); Fern darf sperren, entsperren
// nur der Nutzer.
//
// Durchgesetzt wird zweifach: vorher (Befehle prüfen ihre Auswahl, bevor sie etwas rechnen – klare Meldung ohne Arbeit)
// und an der einen Stelle, durch die jede Änderung geht (app/zustand.ts uebernehmen → sperreAnwenden): verschwindet ein
// gesperrtes Objekt oder ändert sich seine Lage, wird der Schritt abgelehnt (GesperrtFehler). Verliert ein Objekt die
// Sperre nur nebenbei (ein Erzeuger baut es neu), bleibt sie stehen – entsperrt wird nur ausdrücklich (entsperren: true).
// Rein, ohne Kern.

import type { Szene, SzObjekt } from "./szene.ts";
import { mitObjekt } from "./szene.ts";
import { tr } from "../sprache/sprache.ts";

export class GesperrtFehler extends Error {
  readonly code = "gesperrt"; // Fern: verboten (fern/methoden-befehl.ts)
  readonly namen: readonly string[];
  readonly was: "loeschen" | "bewegen" | "entsperren";
  constructor(namen: readonly string[], was: "loeschen" | "bewegen" | "entsperren") {
    super(gesperrtText(namen, was));
    this.name = "GesperrtFehler";
    this.namen = namen;
    this.was = was;
  }
}

const liste = (namen: readonly string[]) => (namen.length > 3 ? `${namen.slice(0, 3).map((n) => `„${n}“`).join(", ")} +${namen.length - 3}` : namen.map((n) => `„${n}“`).join(", "));
// „„Platte“ ist gesperrt – Löschen geht erst nach dem Entsperren (Schloss im Szenenbaum)“
export function gesperrtText(namen: readonly string[], was: "loeschen" | "bewegen" | "entsperren"): string {
  const wer = tr`${liste(namen)} ${namen.length === 1 ? "ist" : "sind"} gesperrt`;
  if (was === "entsperren") return tr`${wer} – dieser Verlaufsschritt höbe die Sperre auf; entsperren kann nur der Nutzer (Schloss im Szenenbaum)`;
  return tr`${wer} – ${was === "loeschen" ? tr("Löschen") : tr("Verschieben, Drehen und Skalieren")} erst nach dem Entsperren (Schloss im Szenenbaum)`;
}

// Für Fern-Fehler: was Claude stattdessen tun soll
export const SPERRE_STATTDESSEN = tr("Den Nutzer fragen – entsperren kann nur er (Schloss im Szenenbaum)");

export const istGesperrt = (o: SzObjekt | undefined): boolean => o?.gesperrt === true;

// Die gesperrten unter den Ids (in der Reihenfolge der Ids)
export function gesperrteVon(s: Szene, ids: readonly string[]): SzObjekt[] {
  return ids.map((id) => s.objekte.get(id)).filter((o): o is SzObjekt => istGesperrt(o));
}

// Vor einem Befehl: wirft GesperrtFehler, wenn eins der Objekte gesperrt ist
export function sperrePruefen(s: Szene, ids: readonly string[], was: "loeschen" | "bewegen"): void {
  const g = gesperrteVon(s, ids);
  if (g.length) throw new GesperrtFehler(g.map((o) => o.name), was);
}

const lage = (o: SzObjekt): string => JSON.stringify([o.platzierung, "ebene" in o ? o.ebene : null]);

// Der eine Wächter (uebernehmen): alt → neu. Gibt die Szene zurück, in der verlorene Sperren wieder stehen; wirft, wenn ein
// gesperrtes Objekt fehlt oder sich bewegt hat. entsperren: dieser Schritt nimmt Sperren ausdrücklich weg (der Nutzer).
export function sperreAnwenden(alt: Szene, neu: Szene, entsperren = false): Szene {
  if (alt === neu) return neu;
  const weg: string[] = [];
  const bewegt: string[] = [];
  let s = neu;
  for (const o of alt.objekte.values()) {
    if (!istGesperrt(o)) continue;
    const n = s.objekte.get(o.id);
    if (!n) {
      weg.push(o.name);
      continue;
    }
    if (!istGesperrt(n) && entsperren) continue;
    if (n !== o && lage(n) !== lage(o)) bewegt.push(o.name);
    if (!istGesperrt(n)) s = mitObjekt(s, { ...n, gesperrt: true } as SzObjekt);
  }
  if (weg.length) throw new GesperrtFehler(weg, "loeschen");
  if (bewegt.length) throw new GesperrtFehler(bewegt, "bewegen");
  return s;
}

// Für Verlaufswege der Fernsteuerung (Rückgängig, Wiederholen, Springen – fern/methoden-szene.ts): würde der Stand `neu`
// ein jetzt gesperrtes Objekt entfernen, bewegen oder entsperren? Das eigene Rückgängig des Nutzers darf das, Fern nicht.
export function sperreVerletzung(alt: Szene, neu: Szene): GesperrtFehler | null {
  const weg: string[] = [];
  const bewegt: string[] = [];
  const frei: string[] = [];
  for (const o of alt.objekte.values()) {
    if (!istGesperrt(o)) continue;
    const n = neu.objekte.get(o.id);
    if (!n) weg.push(o.name);
    else if (!istGesperrt(n)) frei.push(o.name);
    else if (n !== o && lage(n) !== lage(o)) bewegt.push(o.name);
  }
  return weg.length ? new GesperrtFehler(weg, "loeschen") : frei.length ? new GesperrtFehler(frei, "entsperren") : bewegt.length ? new GesperrtFehler(bewegt, "bewegen") : null;
}

// Sperren bzw. entsperren: die Szene mit der neuen Sperre der Objekte (nur Körper, Netzkörper, Kurven, Ebenen, Skizzen,
// Flächen – Maße und Instanzen folgen ihren Zielen)
export const SPERRBAR = new Set<SzObjekt["art"]>(["koerper", "netz", "kurve", "ebene", "skizze", "flaeche"]);
export function mitSperre(s: Szene, ids: readonly string[], an: boolean): { szene: Szene; geaendert: SzObjekt[] } {
  let szene = s;
  const geaendert: SzObjekt[] = [];
  for (const id of ids) {
    const o = szene.objekte.get(id);
    if (!o || !SPERRBAR.has(o.art) || istGesperrt(o) === an) continue;
    szene = mitObjekt(szene, { ...o, gesperrt: an } as SzObjekt);
    geaendert.push(o);
  }
  return { szene, geaendert };
}
