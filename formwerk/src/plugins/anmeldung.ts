// Eine Anmeldung für Plugins (docs/plugins.md#laden-und-anmelden): ein Aufruf meldet Erzeuger, Katalogeinträge, Ausführung,
// Skript-Hilfe und Standardtaste an; das Ergebnis meldet genau das wieder ab. Der Kern kennt Plugins nur über dieses
// Register – welche mitgeliefert sind, steht allein in plugins/mitgeliefert.ts.

import type { Ausfuehrung } from "../befehle/rahmen.ts";
import { ausfuehrungSetzen, type Befehl, befehl, befehlAbmelden, befehlAnmelden, skriptSetzen } from "../befehle/register.ts";
import { tasteAnmelden } from "../befehle/tasten.ts";
import { erzeugerAbmelden, erzeugerAnmelden, erzeugerDef } from "../erzeuger/registry.ts";
import type { BeliebigerErzeuger } from "../erzeuger/typen.ts";
import type { SkriptHilfe } from "../fern/protokoll.ts";
import { tr } from "../sprache/sprache.ts";

export type Abmelden = () => void;

export interface PluginBefehl {
  katalog: Befehl; // wie ein Eintrag in befehle/katalog.ts
  ausfuehrung?: Ausfuehrung;
  skript?: SkriptHilfe; // Antwortfolge und Beispiele für Terminal/MCP
  taste?: string; // Standardtaste ohne laufenden Befehl („k“, „Umschalt+g“) – in den Einstellungen frei umbelegbar
}

export interface PluginAnmeldung {
  id: string; // eindeutig, klein geschrieben: „vase“
  name: string;
  erzeuger?: readonly BeliebigerErzeuger[];
  befehle?: readonly PluginBefehl[];
  // Was die Anmeldung noch nicht kennt (Merkmal-Arten); das Ergebnis räumt es beim Abmelden wieder ab
  start?: () => void | Abmelden;
}

const aktiv = new Map<string, { name: string; befehle: string[]; abmelden: Abmelden }>();

// Skript-Hilfe ist nach dem Anmelden unveränderlich – wie die Tabelle des Kerns (befehle/skript.ts)
const einfrieren = <T>(x: T): T => {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x); // zuerst: ein Kreis endet hier
    for (const v of Object.values(x)) einfrieren(v);
  }
  return x;
};

// Meldet ein Plugin an. Zweimal dieselbe Id ist ein Aufruf (das erste Abmelden gilt weiter). Geht unterwegs etwas
// schief – doppelte Art, doppelter Befehl, belegte Taste –, ist danach nichts vom Plugin angemeldet.
// Einen Erzeuger oder Katalogeintrag, der als dasselbe Objekt schon angemeldet ist, lässt die Anmeldung stehen
// (auch beim Abmelden): so melden Tests einzelne Teile vorab an.
export function registriere(p: PluginAnmeldung): Abmelden {
  if (!/^[a-z][a-z0-9-]*$/.test(p.id)) throw new Error(tr`Plugin-Id „${p.id}“: nur Kleinbuchstaben, Ziffern und -`);
  const schon = aktiv.get(p.id);
  if (schon) return schon.abmelden;
  const zurueck: Abmelden[] = [];
  // Jeder Schritt läuft, auch wenn einer wirft – sonst bliebe der Rest angemeldet
  const abbauen = (): unknown[] => {
    const fehler: unknown[] = [];
    for (const f of zurueck.splice(0).reverse()) {
      try {
        f();
      } catch (e) {
        fehler.push(e);
      }
    }
    return fehler;
  };
  try {
    for (const def of p.erzeuger ?? []) {
      if (erzeugerDef(def.art) === def) continue;
      erzeugerAnmelden(def);
      zurueck.push(() => erzeugerAbmelden(def.art));
    }
    for (const b of p.befehle ?? []) {
      const k = b.katalog;
      const id = k.id;
      if (befehl(id) !== k) {
        befehlAnmelden(k);
        zurueck.push(() => befehlAbmelden(id));
      }
      if (b.ausfuehrung || b.skript) {
        // Der Katalogeintrag ist nach dem Abmelden wieder, wie er kam
        const { ausfuehren, skript } = k;
        zurueck.push(() => {
          if (ausfuehren) k.ausfuehren = ausfuehren;
          else delete k.ausfuehren;
          if (skript) k.skript = skript;
          else delete k.skript;
        });
      }
      if (b.ausfuehrung) ausfuehrungSetzen(id, b.ausfuehrung);
      if (b.skript) skriptSetzen(id, einfrieren(b.skript));
      if (b.taste) zurueck.push(tasteAnmelden(b.taste, id));
    }
    const ende = p.start?.();
    if (ende) zurueck.push(ende);
  } catch (e) {
    abbauen(); // der Grund des Scheiterns zählt, nicht ein Fehler beim Aufräumen
    throw e;
  }
  const abmelden = () => {
    if (aktiv.get(p.id)?.abmelden !== abmelden) return;
    aktiv.delete(p.id);
    const fehler = abbauen();
    if (fehler.length) throw fehler[0];
  };
  aktiv.set(p.id, { name: p.name, befehle: (p.befehle ?? []).map((b) => b.katalog.id), abmelden });
  return abmelden;
}

export const angemeldetePlugins = (): { id: string; name: string; befehle: readonly string[] }[] => [...aktiv].map(([id, p]) => ({ id, name: p.name, befehle: p.befehle }));
