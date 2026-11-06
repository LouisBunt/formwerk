// Erzeuger-Register (Plan „Ideen 1–10“ §2.1 G1, §2.2 Persistenzvertrag, §1.3 Nr. 14; Paket W1-6): art → Definition.
// Dazu die Regeln, wann ein Erzeuger bearbeitbar ist – eine Logik für Befehl, Fern (erzeuger.setzen) und Oberfläche:
// - unbekannte Art oder höhere Version: nur lesen („mit neuerer Formwerk-Version erstellt“); die Daten bleiben unverändert
//   und werden beim Speichern bitgleich zurückgeschrieben (schema.ts looseObject + projektPruefen)
// - ältere Version: über ErzeugerDef.migrieren, sonst nur lesen
// - skaliert oder gespiegelt platziert: gesperrt – „skaliert – Skalierung zurücksetzen oder einbacken (macht flach)“
// - mit Merkmalen (G12): nachrechenbar (werkzeuge/merkmale.ts, W2-1) – nur unbekannte oder neuere Merkmal-Arten sperren
// - ohne Erzeuger (flach) bzw. kein Körper: nichts zu bearbeiten

import type { Erzeuger } from "../daten/schema.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { aehnlichkeit } from "../werkzeuge/bohrgeometrie.ts";
import { merkmaleSperre } from "../werkzeuge/merkmale.ts";
import type { BeliebigerErzeuger, ErzeugerDef, Parameter } from "./typen.ts";

const register = new Map<string, BeliebigerErzeuger>();

// Einmal je Art (beim Anmelden des Pakets). Wirft bei doppelter Art oder unbrauchbarer Version.
export function erzeugerAnmelden<P extends Parameter, Plan>(def: ErzeugerDef<P, Plan>): void {
  if (!/^[a-z][a-z0-9-]*$/i.test(def.art)) throw new Error(`Erzeuger-Art „${def.art}“: nur Buchstaben, Ziffern und -`);
  if (!Number.isInteger(def.version) || def.version < 1) throw new Error(`Erzeuger „${def.art}“: Version muss eine ganze Zahl ≥ 1 sein`);
  if (register.has(def.art)) throw new Error(`Erzeuger doppelt angemeldet: ${def.art}`);
  register.set(def.art, def as unknown as BeliebigerErzeuger);
}
export const erzeugerAbmelden = (art: string) => void register.delete(art); // Tests
export const erzeugerDef = (art: string): BeliebigerErzeuger | undefined => register.get(art);
export const erzeugerArten = (): string[] => [...register.keys()];

export type Sperre = "kein_erzeuger" | "kein_koerper" | "falsche_art" | "unbekannt" | "neuer" | "parameter" | "skaliert" | "gespiegelt" | "merkmale";
export type Gesperrt = { ok: false; sperre: Sperre; grund: string };

export const NEUERE_VERSION = "mit neuerer Formwerk-Version erstellt – nur lesbar";
export const SKALIERT = "skaliert – Skalierung zurücksetzen oder einbacken (macht flach)";
export const GESPIEGELT = "gespiegelt – Spiegelung zurücksetzen oder einbacken (macht flach)";

// Kennt diese Version die Art und die Version?
export function erzeugerLesbar(e: Pick<Erzeuger, "art" | "version">): { ok: true; def: BeliebigerErzeuger } | Gesperrt {
  const def = register.get(e.art);
  if (!def) return { ok: false, sperre: "unbekannt", grund: `Erzeuger „${e.art}“ ist dieser Formwerk-Version unbekannt – ${NEUERE_VERSION}` };
  if (e.version > def.version) return { ok: false, sperre: "neuer", grund: `Erzeuger „${def.name}“ v${e.version} ${NEUERE_VERSION} (diese Version kennt v${def.version})` };
  return { ok: true, def };
}

// Parameter in der aktuellen Version (migriert, geprüft). Eine Liste aus einer neueren Version (param.ts) sperrt
// wie eine neuere Erzeuger-Version.
export function parameterLesen(def: BeliebigerErzeuger, e: Pick<Erzeuger, "version" | "parameter">): { ok: true; p: Parameter; migriert: boolean } | Gesperrt {
  let roh: Parameter = e.parameter;
  const migriert = e.version < def.version;
  if (migriert) {
    if (!def.migrieren) return { ok: false, sperre: "parameter", grund: `Erzeuger „${def.name}“ v${e.version} lässt sich nicht nach v${def.version} umrechnen – nur lesbar` };
    try {
      roh = def.migrieren({ ...e.parameter }, e.version);
    } catch (f) {
      return { ok: false, sperre: "parameter", grund: `Erzeuger „${def.name}“ v${e.version} → v${def.version}: ${f instanceof Error ? f.message : String(f)}` };
    }
  }
  const r = def.schema.safeParse(roh);
  if (!r.success) {
    const neuer = r.error.issues.find((i) => (i as { params?: { nurLesen?: boolean } }).params?.nurLesen);
    const i = neuer ?? r.error.issues[0];
    return { ok: false, sperre: neuer ? "neuer" : "parameter", grund: `Erzeuger „${def.name}“: ${i?.path.length ? `${i.path.join(".")}: ` : ""}${i?.message ?? "Parameter ungültig"}` };
  }
  return { ok: true, p: r.data, migriert };
}

// Platzierung starr (nur verschoben/gedreht)? Skaliert oder gespiegelt sperrt das Bearbeiten (§1.3 Nr. 14).
export function platzierungPruefen(m: Matrix4): Gesperrt | null {
  const a = aehnlichkeit(m);
  if (!a || Math.abs(a.s - 1) > 1e-9) return { ok: false, sperre: "skaliert", grund: SKALIERT };
  if (a.gespiegelt) return { ok: false, sperre: "gespiegelt", grund: GESPIEGELT };
  return null;
}

export type Bearbeitbar = { ok: true; def: BeliebigerErzeuger; p: Parameter; migriert: boolean; erzeuger: Erzeuger } | Gesperrt;

// Lässt sich dieses Objekt über seinen Erzeuger bearbeiten? `art`: nur diese Art (Befehl eines bestimmten Erzeugers).
export function bearbeitbar(o: SzObjekt | undefined, art?: string): Bearbeitbar {
  if (!o) return { ok: false, sperre: "kein_erzeuger", grund: "Objekt nicht gefunden" };
  const e = "erzeuger" in o ? o.erzeuger : undefined;
  if (!e) return { ok: false, sperre: "kein_erzeuger", grund: `„${o.name}“ hat keinen Erzeuger (mehr) – flach, nur direkt bearbeitbar` };
  if (o.art !== "koerper") return { ok: false, sperre: "kein_koerper", grund: `„${o.name}“ ist kein Körper – Erzeuger für ${o.art} kommen später` };
  if (art !== undefined && e.art !== art) return { ok: false, sperre: "falsche_art", grund: `„${o.name}“ stammt von „${e.art}“, nicht von „${art}“` };
  const l = erzeugerLesbar(e);
  if (!l.ok) return l;
  const merkmale = merkmaleSperre(o);
  if (merkmale) return merkmale;
  const pl = platzierungPruefen(o.platzierung);
  if (pl) return { ...pl, grund: `„${o.name}“ ist ${pl.grund}` };
  const p = parameterLesen(l.def, e);
  if (!p.ok) return p;
  return { ok: true, def: l.def, p: p.p, migriert: p.migriert, erzeuger: e };
}
