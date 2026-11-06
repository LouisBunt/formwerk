// Vereinen, Abziehen, Schneiden mit einem Klick (Gr5 = greifen-synthese §3.7 „G5“, aus transform.ts hierher verschoben,
// dazu Schneiden; Plan „Ideen 1–10“ Paket W2-1). Keine Fragen: der erste gewählte Körper ist das Ziel, die übrigen sind
// die Werkzeuge und entfallen. Das Ziel behält Id, Name, Gruppe und Farbe; das Ergebnis liegt in Weltlage (Platzierung
// EINS), Flächenfarben folgen über einbacken + boolean, und das Ziel wird flach (§1.3 Nr. 14). Ein Verlaufsschritt.
// Meldungen: Vereinen getrennter Körper → „berühren sich nicht – ein Objekt aus N Teilen“ (Hinweis); Schneiden ohne
// Überlappung und Abziehen, das nichts übrig lässt → Fehler, nichts geändert.
// Der Dialog-Boolean (koerper.boolean, Taste Q, grundwerkzeuge.ts) nutzt dieselben Bausteine.

import { rollenLesen, rollenVereinen } from "../szene/rollen.ts";
import { mitObjekt } from "../szene/szene.ts";
import type { Kontext } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, befehl } from "../befehle/register.ts";
import type { BooleanArt, Handle, KoerperErgebnis, TagHistorie } from "../kern2/protokoll.ts";
import { ohneObjekte, type Szene, type SzObjekt } from "../szene/szene.ts";
import { EINS, istEins } from "./mathe.ts";
import { geometrieErsetzen, uebernehmenMitHinweisen } from "./merkmale.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export const BOOLEAN_NAMEN: Record<BooleanArt, string> = { vereinen: "Vereinen", abziehen: "Abziehen", schneiden: "Schneiden" };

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
        ? "Zum Vereinen mindestens zwei Körper wählen (⇧-Klick)"
        : art === "abziehen"
          ? "Erst den Körper wählen, von dem abgezogen wird, dann mit ⇧ die abzuziehenden"
          : art === "schneiden"
            ? "Zum Schneiden mindestens zwei Körper wählen (⇧-Klick)"
            : "Mindestens zwei Körper auswählen (der erste ist das Ziel)",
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
  if (!(i.volumen > 1e-9)) throw fehler(art === "schneiden" ? "Die Körper überlappen nicht – Schneiden ergäbe nichts" : art === "abziehen" ? "Abziehen ließe vom Ziel nichts übrig" : "Vereinen ergab keinen Körper");
  if (art === "vereinen" && i.koerper > 1) return [`Die Körper berühren sich nicht – ein Objekt aus ${i.koerper} Teilen`];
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
  return art === "abziehen" ? `${n} Körper abziehen` : `${n + 1} Körper ${art === "vereinen" ? "vereinen" : "schneiden"}`;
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

let angemeldet = false;
// Aus transformAnmelden (transform.ts) – kein eigener Einzeiler in start.tsx nötig. „koerper.schneiden“ braucht den
// Katalog-Eintrag (Patch-Zeile für den Integrator); fehlt er, bleibt Schneiden über den Dialog (Q) erreichbar.
export function verbindenAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  ausfuehrungSetzen("koerper.vereinen", einKlick("vereinen"));
  ausfuehrungSetzen("koerper.abziehen", einKlick("abziehen"));
  if (befehl("koerper.schneiden")) ausfuehrungSetzen("koerper.schneiden", einKlick("schneiden"));
}
