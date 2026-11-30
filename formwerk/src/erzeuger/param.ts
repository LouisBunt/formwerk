// Listen-Parameter der Erzeuger. Bauteile, Öffnungen,
// Ohren-Zusätze … stehen in v1 als JSON-Text im ParamWert – das Projektschema ändert sich dafür nicht.
// Der Text ist versioniert ({"v": 1, …}), kanonisch (Schlüssel sortiert, Zahlen auf höchstens 6 Nachkommastellen) und
// höchstens 64 KB groß (schema.ts listenJson). Gleicher Inhalt ⇒ gleicher Text: Speichern bleibt bitgleich, und
// „Enter unverändert = fertig“ ist ein Textvergleich.
// Lesen: v kleiner → migrieren (ListenDef.migrieren), v größer → „nur lesbar“ (der Erzeuger lässt sich dann nicht
// bearbeiten, seine Daten bleiben unverändert und werden bitgleich zurückgeschrieben – registry.ts).
// listenParam(def) ist der zod-Baustein für ein Erzeuger-Schema: nimmt jeden gültigen JSON-Text der Liste (auch nicht
// kanonisch, auch eine ältere Version) und liefert ihn kanonisch in der aktuellen Version.

import { z } from "zod";
import { istListenJson, kanonischesJson, LISTEN_JSON_GRENZE, listenJson } from "../daten/schema.ts";
import { tr } from "../sprache/sprache.ts";

export { istListenJson, kanonischesJson, LISTEN_JSON_GRENZE };

// Inhalt einer Liste ohne `v` (das setzt listeSchreiben)
export type ListenInhalt = Record<string, unknown>;

export interface ListenDef<T extends ListenInhalt> {
  version: number; // aktuelle Version (ganze Zahl ≥ 1)
  schema: z.ZodType<T>; // prüft den Inhalt ohne `v`
  migrieren?(alt: ListenInhalt, von: number): ListenInhalt; // ältere Version → Inhalt der aktuellen
}

export type ListenLesen<T> = { ok: true; wert: T; migriert: boolean } | { ok: false; grund: string; nurLesen?: true };

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

// Kanonischer JSON-Text der Liste in der aktuellen Version. Wirft bei ungültigem Inhalt oder über 64 KB – und wenn
// erst das Runden auf 6 Nachkommastellen den Inhalt ungültig macht (r = 1e-7 > 0 wird 0): gespeichert wird nur, was
// sich auch wieder lesen lässt.
export function listeSchreiben<T extends ListenInhalt>(def: ListenDef<T>, wert: T): string {
  if (Object.hasOwn(wert, "v")) throw new Error(tr("Liste: der Inhalt darf kein eigenes „v“ haben – die Version setzt listeSchreiben"));
  const r = def.schema.safeParse(wert);
  if (!r.success) throw new Error(tr`Liste: ${r.error.issues[0]?.message ?? tr("ungültig")}`);
  const text = listenJson({ ...(r.data as ListenInhalt), v: def.version });
  const zurueck = listeLesen(def, text);
  if (!zurueck.ok) throw new Error(tr`${zurueck.grund} (nach dem Runden auf 6 Nachkommastellen)`);
  return text;
}

// JSON-Text lesen: prüfen, ältere Versionen migrieren. Eine neuere Version ist „nur lesbar“ (nurLesen).
export function listeLesen<T extends ListenInhalt>(def: ListenDef<T>, text: string): ListenLesen<T> {
  if (text.length * 3 > LISTEN_JSON_GRENZE && new TextEncoder().encode(text).length > LISTEN_JSON_GRENZE) return { ok: false, grund: tr`Liste über ${LISTEN_JSON_GRENZE / 1024} KB` };
  let roh: unknown;
  try {
    roh = JSON.parse(text);
  } catch {
    return { ok: false, grund: tr("Liste: kein gültiges JSON") };
  }
  if (!istObjekt(roh)) return { ok: false, grund: tr("Liste: JSON-Objekt {\"v\": …} erwartet") };
  const v = roh.v;
  if (!Number.isInteger(v) || (v as number) < 1) return { ok: false, grund: tr("Liste: Version v (ganze Zahl ≥ 1) fehlt") };
  const { v: _v, ...inhalt } = roh;
  void _v;
  if ((v as number) > def.version) return { ok: false, grund: tr`Liste aus einer neueren Formwerk-Version (v${v}, diese kennt v${def.version}) – nur lesbar`, nurLesen: true };
  let aktuell: ListenInhalt = inhalt;
  const migriert = (v as number) < def.version;
  if (migriert) {
    if (!def.migrieren) return { ok: false, grund: tr`Liste v${v} lässt sich nicht nach v${def.version} umrechnen` };
    try {
      aktuell = def.migrieren(inhalt, v as number);
    } catch (e) {
      return { ok: false, grund: tr`Liste v${v} → v${def.version}: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  const r = def.schema.safeParse(aktuell);
  if (!r.success) {
    const i = r.error.issues[0];
    return { ok: false, grund: tr`Liste: ${i?.path.length ? `${i.path.join(".")}: ` : ""}${i?.message ?? tr("ungültig")}` };
  }
  return { ok: true, wert: r.data, migriert };
}

// Gleicher Inhalt? (kanonisch verglichen – Reihenfolge der Schlüssel und Zahlenrauschen unter 1e-6 egal)
export function listenGleich(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return kanonischesJson(JSON.parse(a)) === kanonischesJson(JSON.parse(b));
  } catch {
    return false;
  }
}

// zod-Baustein für ein Erzeuger-Schema: Eingabe ein JSON-Text der Liste, Ausgabe kanonisch in der aktuellen Version.
// Eine neuere Version scheitert mit „nur lesbar“ (die Registry sperrt dann das Bearbeiten).
export function listenParam<T extends ListenInhalt>(def: ListenDef<T>) {
  return z.string().transform((text, ctx) => {
    const r = listeLesen(def, text);
    if (!r.ok) {
      ctx.addIssue({ code: "custom", message: r.grund, params: { nurLesen: r.nurLesen === true } });
      return z.NEVER;
    }
    try {
      return listeSchreiben(def, r.wert);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: e instanceof Error ? e.message : String(e) });
      return z.NEVER;
    }
  });
}

// Bequem im Plan: den (schon geprüften) Text eines Listen-Parameters als Inhalt. Wirft, wenn er nicht passt.
export function listeAus<T extends ListenInhalt>(def: ListenDef<T>, text: string): T {
  const r = listeLesen(def, text);
  if (!r.ok) throw new Error(r.grund);
  return r.wert;
}
