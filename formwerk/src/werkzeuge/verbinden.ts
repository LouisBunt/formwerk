// Vereinen, Abziehen, Schneiden mit einem Klick (aus transform.ts hierher verschoben, dazu Schneiden). Der erste gewählte Körper ist das Ziel, die übrigen sind
// die Werkzeuge und entfallen. Das Ziel behält Id, Name, Gruppe und Farbe; das Ergebnis liegt in Weltlage (Platzierung
// EINS), Flächenfarben folgen über einbacken + boolean, und das Ziel wird flach. Ein Verlaufsschritt.
// Abziehen fragt, wenn der Nutzer es bedient: fehlt ein Teil, kommt die Frage danach (Klick auf das Teil); bliebe nichts
// übrig, bietet es „Tauschen“ an. Die Fernsteuerung bekommt unverändert Fehler statt Fragen.
// Meldungen: Vereinen getrennter Körper → „berühren sich nicht – ein Objekt aus N Teilen“ (Hinweis); Schneiden ohne
// Überlappung und Abziehen, das nichts übrig lässt → Fehler, nichts geändert (für den Nutzer fragt Abziehen statt
// zu scheitern, s. o.).
// Der Dialog-Boolean (koerper.boolean, Taste Q, grundwerkzeuge.ts) nutzt dieselben Bausteine.

import { rollenLesen, rollenVereinen } from "../szene/rollen.ts";
import { mitObjekt } from "../szene/szene.ts";
import type { Kontext } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl } from "../befehle/register.ts";
import type { BooleanArt, Handle, KoerperErgebnis, TagHistorie } from "../kern2/protokoll.ts";
import { ohneObjekte, type Szene, type SzObjekt } from "../szene/szene.ts";
import { EINS, istEins } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";
import { tr } from "../sprache/sprache.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export const BOOLEAN_NAMEN: Record<BooleanArt, string> = { vereinen: tr("Vereinen"), abziehen: tr("Abziehen"), schneiden: tr("Schneiden") };

// Platzierten Körper für einen Boolean in Weltkoordinaten bringen (einbacken; das Ergebnis gehört dem Befehl). Die
// Historie bildet seine Tags auf die eingebackenen ab (frische Tags) – nötig, damit Flächenfarben folgen. Ohne
// Platzierung: das Handle selbst, Historie null.
export async function weltMitHistorie(k: Kontext, o: Koerper): Promise<{ handle: Handle; historie: TagHistorie | null }> {
  if (istEins(o.platzierung)) return { handle: o.handle, historie: null };
  const r = await k.kern.anfrage("einbacken", { handle: o.handle, matrix: o.platzierung }, { signal: k.signal });
  k.belegen(r.handle);
  return r;
}

export interface BooleanWahl {
  ziel: Koerper;
  werkzeuge: Koerper[];
  historien?: Map<string, TagHistorie | null>;
}

// Ziel und Werkzeuge aus den gewählten Ids (in Auswahl-Reihenfolge): Ziel ist der erste Körper
export function booleanWahl(s: Szene, ids: readonly string[], art?: BooleanArt): BooleanWahl {
  const koerper = ids.map((id) => s.objekte.get(id)).filter((o): o is Koerper => o?.art === "koerper");
  if (koerper.length < 2)
    throw fehler(
      art === "vereinen"
        ? tr("Zum Vereinen mindestens zwei Körper wählen (⇧-Klick)")
        : art === "abziehen"
          ? tr("Erst den Körper wählen, von dem abgezogen wird, dann mit ⇧ die abzuziehenden")
          : art === "schneiden"
            ? tr("Zum Schneiden mindestens zwei Körper wählen (⇧-Klick)")
            : tr("Mindestens zwei Körper auswählen (der erste ist das Ziel)"),
    );
  const [ziel, ...werkzeuge] = koerper;
  return { ziel, werkzeuge };
}

// Alle Beteiligten in Weltlage (einmal je Lauf – der Dialog rechnet daraus alle drei Arten)
export async function booleanWelt(k: Kontext, w: BooleanWahl): Promise<{ ziel: { handle: Handle; historie: TagHistorie | null }; werkzeuge: Handle[] }> {
  const ziel = await weltMitHistorie(k, w.ziel);
  const werkzeuge: Handle[] = [];
  w.historien = new Map();
  for (const o of w.werkzeuge) { const x = await weltMitHistorie(k, o); werkzeuge.push(x.handle); w.historien.set(o.id, x.historie); }
  return { ziel, werkzeuge };
}

// Ergebnis prüfen: Schneiden ohne Überlappung und Abziehen ohne Rest sind Fehler (nichts wird übernommen); Vereinen
// getrennter Körper ergibt einen Hinweis
export async function ergebnisPruefen(k: Kontext, art: BooleanArt, h: Handle): Promise<string[]> {
  const i = await k.kern.anfrage("info", { handle: h }, { signal: k.signal });
  if (!(i.volumen > 1e-9)) throw fehler(art === "schneiden" ? tr("Die Körper überlappen nicht – Schneiden ergäbe nichts") : art === "abziehen" ? tr("Abziehen ließe vom Ziel nichts übrig") : tr("Vereinen ergab keinen Körper"));
  if (art === "vereinen" && i.koerper > 1) return [tr`Die Körper berühren sich nicht – ein Objekt aus ${i.koerper} Teilen`];
  return [];
}

// Neue Szene: Ziel flach mit dem Ergebnis (Weltlage, Farben über einbacken + boolean), Werkzeuge entfallen.
export function booleanSzene(s: Szene, w: BooleanWahl, r: KoerperErgebnis, zielHistorie: TagHistorie | null): { szene: Szene; hinweise: string[] } {
  const g = geometrieErsetzen(s, w.ziel.id, { handle: r.koerper, historien: [zielHistorie, r.historie], platzierung: EINS });
  const o = g.szene.objekte.get(w.ziel.id);
  const szene = o?.art === "koerper" ? mitObjekt(g.szene, { ...o, rollen: rollenVereinen(o.rollen ?? [], w.werkzeuge.map((wz) => ({ rollen: rollenLesen(wz), name: wz.name, historien: [w.historien?.get(wz.id), r.historie] }))) }) : g.szene;
  return { szene: ohneObjekte(szene, w.werkzeuge.map((o) => o.id)), hinweise: g.hinweise };
}

function schrittName(art: BooleanArt, w: BooleanWahl): string {
  const n = w.werkzeuge.length;
  return art === "abziehen" ? tr`${n} Körper abziehen` : tr`${n + 1} Körper ${art === "vereinen" ? "vereinen" : "schneiden"}`;
}

// Ein Klick: sofort rechnen und übernehmen
function einKlick(art: BooleanArt) {
  return async (k: Kontext) => {
    const z = k.zustand();
    const w = booleanWahl(z.szene, z.auswahl.objekte, art);
    const welt = await booleanWelt(k, w);
    const r = await k.kern.anfrage("boolean", { art, ziel: welt.ziel.handle, werkzeuge: welt.werkzeuge }, { signal: k.signal });
    k.belegen(r.koerper);
    const hinweise = await ergebnisPruefen(k, art, r.koerper);
    const s = booleanSzene(k.zustand().szene, w, r, welt.ziel.historie);
    uebernehmenMitHinweisen(k, schrittName(art, w), { szene: s.szene, auswahl: { objekte: [w.ziel.id], teile: [] } }, [...hinweise, ...s.hinweise]);
  };
}

const sichtbarerKoerper = (z: Szene, id: string | undefined): Koerper | undefined => {
  const o = id ? z.objekte.get(id) : undefined;
  return o?.art === "koerper" && o.sichtbar ? o : undefined;
};

// Abziehen für den Nutzer. Fern: genau der Weg von einKlick (Fehler, nichts geändert).
async function abziehen(k: Kontext): Promise<void> {
  if (k.quelle === "fern") return einKlick("abziehen")(k);
  const gewaehlt = k.zustand().auswahl.objekte.filter((id) => k.zustand().szene.objekte.get(id)?.art === "koerper");
  let ids: string[] = gewaehlt;
  // Fehlende Teile erfragen: erst das Teil, von dem abgezogen wird, dann das, was weg soll. Die Frage bestimmt die Teile,
  // die Auswahl wird nicht übernommen.
  if (gewaehlt.length < 2) {
    let ziel = sichtbarerKoerper(k.zustand().szene, gewaehlt[0]);
    while (!ziel) {
      const a = await k.frage({ punkt: true, felder: [], fertigErlaubt: false, hinweis: tr("Klick auf das Teil, von dem etwas abgezogen wird") });
      if (a.art !== "punkt") continue;
      ziel = sichtbarerKoerper(k.zustand().szene, a.punkt.objekt);
      if (!ziel) k.ablehnen(tr("Dort ist kein Teil – klick das Teil an, von dem etwas abgezogen wird"));
    }
    let weg: Koerper | undefined;
    while (!weg) {
      const a = await k.frage({ punkt: true, felder: [], fertigErlaubt: false, hinweis: tr`Klick auf das Teil, das von „${ziel.name}“ abgezogen wird` });
      if (a.art !== "punkt") continue;
      if (a.punkt.objekt === ziel.id) k.ablehnen(tr("Das ist das Teil, von dem abgezogen wird – klick ein anderes an"));
      else if (!(weg = sichtbarerKoerper(k.zustand().szene, a.punkt.objekt))) k.ablehnen(tr("Dort ist kein Teil – klick das Teil an, das weg soll"));
    }
    ids = [ziel.id, weg.id];
  }
  let w = booleanWahl(k.zustand().szene, ids, "abziehen");
  let getauscht = false;
  for (;;) {
    const welt = await booleanWelt(k, w);
    const r = await k.kern.anfrage("boolean", { art: "abziehen", ziel: welt.ziel.handle, werkzeuge: welt.werkzeuge }, { signal: k.signal });
    k.belegen(r.koerper);
    const i = await k.kern.anfrage("info", { handle: r.koerper }, { signal: k.signal });
    if (i.volumen > 1e-9) {
      const s = booleanSzene(k.zustand().szene, w, r, welt.ziel.historie);
      uebernehmenMitHinweisen(k, schrittName("abziehen", w), { szene: s.szene, auswahl: { objekte: [w.ziel.id], teile: [] } }, s.hinweise);
      return;
    }
    // Es bliebe nichts übrig: das leere Ergebnis wird nicht gebraucht; fragen, ob andersherum gemeint war
    k.freigeben(r.koerper);
    if (getauscht) k.ablehnen(tr("Auch andersherum bleibt nichts übrig – Esc bricht ab"));
    const a = await k.frage({
      punkt: false,
      felder: [],
      fertigErlaubt: false,
      hinweis: tr`Abziehen ließe von „${w.ziel.name}“ nichts übrig – andersherum?`,
      wahl: [{ wert: "tauschen", name: tr("Tauschen"), taste: "t" }],
    });
    if (a.art === "wahl" && a.wert === "tauschen") {
      w = { ziel: w.werkzeuge[0]!, werkzeuge: [w.ziel, ...w.werkzeuge.slice(1)] };
      getauscht = true;
    }
  }
}

let angemeldet = false;
// Aus transformAnmelden (transform.ts) – kein eigener Einzeiler in start.tsx nötig. „koerper.schneiden“ braucht den
// Katalog-Eintrag (befehle/katalog.ts); fehlt er, bleibt Schneiden über den Dialog (Q) erreichbar.
export function verbindenAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen("koerper.vereinen", einKlick("vereinen"));
  ausfuehrungSetzen("koerper.abziehen", abziehen);
  if (befehl("koerper.schneiden")) ausfuehrungSetzen("koerper.schneiden", einKlick("schneiden"));
}
