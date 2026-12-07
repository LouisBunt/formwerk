// Erzeuger-Register (Persistenzvertrag): art → Definition.
// Dazu die Regeln, wann ein Erzeuger bearbeitbar ist – eine Logik für Befehl, Fern (erzeuger.setzen) und Oberfläche:
// - unbekannte Art oder höhere Version: nur lesen („mit neuerer Formwerk-Version erstellt“); die Daten bleiben unverändert
//   – gehört die Art zu einem Plugin, das gerade fehlt: „Plugin ‚Vase‘ fehlt – nur lesbar“ (docs/plugins.md#fehlende-plugins)
//   und werden beim Speichern bitgleich zurückgeschrieben (schema.ts looseObject + projektPruefen)
// - ältere Version: über ErzeugerDef.migrieren, sonst nur lesen
// - skaliert oder gespiegelt platziert: gesperrt – „skaliert – Skalierung zurücksetzen oder einbacken (macht flach)“
// - mit Merkmalen: nachrechenbar (werkzeuge/merkmale.ts) – nur unbekannte oder neuere Merkmal-Arten sperren
// - ohne Erzeuger (flach) bzw. kein Körper: nichts zu bearbeiten

import { signal } from "@preact/signals";
import type { Erzeuger } from "../daten/schema.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { aehnlichkeit } from "../werkzeuge/bohrgeometrie.ts";
import { merkmaleSperre } from "../werkzeuge/merkmale.ts";
import type { BeliebigerErzeuger, ErzeugerDef, Parameter } from "./typen.ts";
import { ALT_ARTEN } from "./alt-arten.ts";
import { tr } from "../sprache/sprache.ts";

const register = new Map<string, BeliebigerErzeuger>();
// Zählt An- und Abmeldungen (wie befehleStand im Befehlsregister): wer erzeugerDef/erzeugerLesbar beim Zeichnen liest
// (Eigenschaften, Hinweise, Sperren), zeichnet neu, wenn ein Plugin lädt oder geht – „Plugin fehlt“ verschwindet sofort
export const erzeugerStand = signal(0);

// Einmal je Art (beim Anmelden des Pakets). Wirft bei doppelter Art oder unbrauchbarer Version.
export function erzeugerAnmelden<P extends Parameter, Plan>(def: ErzeugerDef<P, Plan>): void {
  if (!/^[a-z][a-z0-9-]*$/i.test(def.art)) throw new Error(tr`Erzeuger-Art „${def.art}“: nur Buchstaben, Ziffern und -`);
  if (!Number.isInteger(def.version) || def.version < 1) throw new Error(tr`Erzeuger „${def.art}“: Version muss eine ganze Zahl ≥ 1 sein`);
  if (register.has(def.art)) throw new Error(tr`Erzeuger doppelt angemeldet: ${def.art}`);
  register.set(def.art, def as unknown as BeliebigerErzeuger);
  erzeugerStand.value++;
}
export function erzeugerAbmelden(art: string): void {
  if (register.delete(art)) erzeugerStand.value++;
}
export const erzeugerDef = (art: string): BeliebigerErzeuger | undefined => (void erzeugerStand.value, register.get(art));
export const erzeugerArten = (): string[] => (void erzeugerStand.value, [...register.keys()]);

export type Sperre = "kein_erzeuger" | "kein_koerper" | "falsche_art" | "unbekannt" | "plugin_fehlt" | "neuer" | "parameter" | "skaliert" | "gespiegelt" | "merkmale";
export type Gesperrt = { ok: false; sperre: Sperre; grund: string };

export const NEUERE_VERSION = tr("mit neuerer Formwerk-Version erstellt – nur lesbar");
export const SKALIERT = tr("skaliert – Skalierung zurücksetzen oder einbacken (macht flach)");
export const GESPIEGELT = tr("gespiegelt – Spiegelung zurücksetzen oder einbacken (macht flach)");

// Ausgezogene Arten (früher eingebaut, jetzt in mitgelieferten Plugins): die Tabelle steht in alt-arten.ts
export { ALT_ARTEN } from "./alt-arten.ts";

/** Wie ein Erzeuger heißt, dessen Plugin fehlt: der Titel ausgezogener Arten, sonst die Art ohne Namensraum des Plugins. */
export function erzeugerTitel(art: string): string {
  if (Object.hasOwn(ALT_ARTEN, art) && ALT_ARTEN[art].titel) return ALT_ARTEN[art].titel!;
  const i = art.indexOf("--");
  return i < 0 ? art : art.slice(i + 2);
}

// Zu welchem Plugin gehört der Erzeuger – nach den eigenen Daten, sonst nach der Tabelle der ausgezogenen Arten
export function erzeugerPlugin(e: Pick<Erzeuger, "art" | "plugin">): { id: string; name: string } | undefined {
  if (e.plugin) return { id: e.plugin.id, name: e.plugin.name?.trim() || e.plugin.id };
  return Object.hasOwn(ALT_ARTEN, e.art) ? ALT_ARTEN[e.art] : undefined;
}

// Kennt diese Version die Art und die Version?
export function erzeugerLesbar(e: Pick<Erzeuger, "art" | "version" | "plugin">): { ok: true; def: BeliebigerErzeuger } | Gesperrt {
  const def = erzeugerDef(e.art);
  const plugin = erzeugerPlugin(e);
  if (!def) {
    if (plugin) return { ok: false, sperre: "plugin_fehlt", grund: tr`Plugin „${plugin.name}“ fehlt – nur lesbar` };
    return { ok: false, sperre: "unbekannt", grund: tr`Erzeuger „${e.art}“ ist dieser Formwerk-Version unbekannt – ${NEUERE_VERSION}` };
  }
  // Gebaut von einem anderen Plugin als dem, das die Art jetzt anmeldet (docs/plugins.md#fehlende-plugins): nie nachrechnen – auch
  // nicht von einem eingebauten Erzeuger ohne Plugin, der später unter derselben Art käme
  if (plugin && plugin.id !== def.plugin?.id) return { ok: false, sperre: "plugin_fehlt", grund: tr`Plugin „${plugin.name}“ fehlt – nur lesbar${def.plugin ? tr` (die Art „${e.art}“ gehört jetzt zu „${def.plugin.name}“)` : ""}` };
  if (e.version > def.version) return { ok: false, sperre: "neuer", grund: tr`Erzeuger „${def.name}“ v${e.version} ${NEUERE_VERSION} (diese Version kennt v${def.version})` };
  return { ok: true, def };
}

// Parameter in der aktuellen Version (migriert, geprüft). Eine Liste aus einer neueren Version (param.ts) sperrt
// wie eine neuere Erzeuger-Version.
export function parameterLesen(def: BeliebigerErzeuger, e: Pick<Erzeuger, "version" | "parameter">): { ok: true; p: Parameter; migriert: boolean } | Gesperrt {
  let roh: Parameter = e.parameter;
  const migriert = e.version < def.version;
  if (migriert) {
    if (!def.migrieren) return { ok: false, sperre: "parameter", grund: tr`Erzeuger „${def.name}“ v${e.version} lässt sich nicht nach v${def.version} umrechnen – nur lesbar` };
    try {
      roh = def.migrieren({ ...e.parameter }, e.version);
    } catch (f) {
      return { ok: false, sperre: "parameter", grund: tr`Erzeuger „${def.name}“ v${e.version} → v${def.version}: ${f instanceof Error ? f.message : String(f)}` };
    }
  }
  const r = def.schema.safeParse(roh);
  if (!r.success) {
    const neuer = r.error.issues.find((i) => (i as { params?: { nurLesen?: boolean } }).params?.nurLesen);
    const i = neuer ?? r.error.issues[0];
    return { ok: false, sperre: neuer ? "neuer" : "parameter", grund: tr`Erzeuger „${def.name}“: ${i?.path.length ? `${i.path.join(".")}: ` : ""}${i?.message ?? tr("Parameter ungültig")}` };
  }
  return { ok: true, p: r.data, migriert };
}

// Platzierung starr (nur verschoben/gedreht)? Skaliert oder gespiegelt sperrt das Bearbeiten.
export function platzierungPruefen(m: Matrix4): Gesperrt | null {
  const a = aehnlichkeit(m);
  if (!a || Math.abs(a.s - 1) > 1e-9) return { ok: false, sperre: "skaliert", grund: SKALIERT };
  if (a.gespiegelt) return { ok: false, sperre: "gespiegelt", grund: GESPIEGELT };
  return null;
}

export type Bearbeitbar = { ok: true; def: BeliebigerErzeuger; p: Parameter; migriert: boolean; erzeuger: Erzeuger } | Gesperrt;

// Lässt sich dieses Objekt über seinen Erzeuger bearbeiten? `art`: nur diese Art (Befehl eines bestimmten Erzeugers).
export function bearbeitbar(o: SzObjekt | undefined, art?: string): Bearbeitbar {
  if (!o) return { ok: false, sperre: "kein_erzeuger", grund: tr("Objekt nicht gefunden") };
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  if (!e) return { ok: false, sperre: "kein_erzeuger", grund: tr`„${o.name}“ hat keinen Erzeuger (mehr) – flach, nur direkt bearbeitbar` };
  if (o.art !== "koerper") return { ok: false, sperre: "kein_koerper", grund: tr`„${o.name}“ ist kein Körper – Erzeuger für ${o.art} kommen später` };
  if (art !== undefined && e.art !== art) return { ok: false, sperre: "falsche_art", grund: tr`„${o.name}“ stammt von „${e.art}“, nicht von „${art}“` };
  const l = erzeugerLesbar(e);
  if (!l.ok) return l;
  const merkmale = merkmaleSperre(o);
  if (merkmale) return merkmale;
  const pl = platzierungPruefen(o.platzierung);
  if (pl) return { ...pl, grund: tr`„${o.name}“ ist ${pl.grund}` };
  const p = parameterLesen(l.def, e);
  if (!p.ok) return p;
  return { ok: true, def: l.def, p: p.p, migriert: p.migriert, erzeuger: e };
}
