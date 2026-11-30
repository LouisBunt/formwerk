// Arten, die früher fest eingebaut waren und jetzt aus einem mitgelieferten Plugin kommen. Projekte von vor dem
// Auszug tragen kein `plugin` am Erzeuger – diese Tabelle sagt trotzdem, welches Plugin fehlt. Reserviert: ein
// fremdes Plugin bekommt diese Arten nicht (plugins/bruecke.ts).
// `befehl`: die Befehls-Kennung, die der Erzeuger als eingebauter hatte – Tasten, „zuletzt benutzt“, Rezepte und Skripte
// kennen ihn darunter (sonst erzeuger.<art> aus bruecke.ts zellenBefehl)
// `titel`: so heißt der Erzeuger, auch wenn das Plugin gerade fehlt (Eigenschaften, Outliner)
// Ohne Importe: auch die Einstellungen (Tasten, zustand/einstellungen.ts) lesen sie, ohne die Registry zu laden.

import { tr } from "../sprache/sprache.ts";

export const ALT_ARTEN: Readonly<Record<string, { readonly id: string; readonly name: string; readonly befehl?: string; readonly titel?: string }>> = Object.freeze({
  vase: { id: "vase", name: tr("Vase"), titel: tr("Vase") },
  "gridfinity-behaelter": { id: "gridfinity", name: tr("Gridfinity"), befehl: "gridfinity.behaelter", titel: tr("Gridfinity-Behälter") },
  "gridfinity-grundplatte": { id: "gridfinity", name: tr("Gridfinity"), befehl: "gridfinity.grundplatte", titel: tr("Gridfinity-Grundplatte") },
  drehknopf: { id: "drehknopf", name: tr("Drehknopf"), befehl: "bauteile.drehknopf", titel: tr("Drehknopf") },
});

/** Befehls-Kennungen von Plugin-Erzeugern ohne „erzeuger.“ – sie fehlen, solange ihr Plugin aus ist. */
export const ALT_BEFEHLE: ReadonlySet<string> = new Set(Object.values(ALT_ARTEN).flatMap((a) => (a.befehl ? [a.befehl] : [])));
