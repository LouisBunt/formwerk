// F4 §3.2 Vorschau-Budget über dem G1-Rahmen (Plan „Ideen 1–10“ W3-4, §1.3 Nr. 9; F04 Gutachten Nr. 1 und 7):
// - nativer Kern: der Körper als Vorschau nach jeder Antwort (der Rahmen: „neueste gewinnt“), aber nur im Budget
//   (Behälter ≤ 12 Zellen und ≤ 24 Fächer, Platte ≤ 12 Zellen);
// - WASM-Kern (Windows, Lite) und über dem Budget: nur der Umriss (ein gecachter Rundquader), Taste V („vorschau=
//   rechnen“) baut den Körper einmal, Enter baut ihn immer – nie wird ein Umriss übernommen.
// Der G1-Rahmen (ablauf.ts) baut nach jeder Antwort eine Vorschau und übernimmt sie bei Enter, wenn sie zum Stand passt.
// Ohne Eingriff in den Rahmen steuert diese Hülle das über drei Stellen, die nur dem Lauf gehören:
//   1. eine Lauf-Kopie der Definition: `plan` merkt sich den aktuellen Stand (der Rahmen nimmt jeden gelungenen Plan),
//      `bauen` baut voll oder nur den Umriss;
//   2. ein Kontext, der `frage` umschließt: in der Anforderung stehen die Gruppe „Vorschau“ (V) und die Info-Zeile
//      „nur Umriss“, solange der aktuelle Stand nicht voll gebaut wird; V bzw. Enter auf einem Umriss werden zu einer Antwort ohne Änderung (ein Feld mit seinem
//      eigenen Wert) – der Rahmen plant neu, dieser Plan ist freigegeben und wird voll gebaut; nach Enter folgt
//      sofort „fertig“, der Rahmen wartet auf den Bau und übernimmt ihn (EIN Verlaufsschritt wie sonst);
//   3. `ausfuehren` der angemeldeten Definition (Getter): so laufen auch Umschalt+E, „Parameter ändern“ und der
//      Outliner-Doppelklick (erzeuger.bearbeiten → erzeugerLauf → def.ausfuehren) durch diese Hülle. Fern
//      erzeuger.setzen rechnet ohne Dialog genau einmal – dafür fehlt `ausfuehren` für die Dauer dieses Laufs, und der
//      Rahmen nimmt seinen gewohnten Weg (setzenLauf). Befehle laufen nacheinander (rahmen.ts), darum reicht ein Merker.
// Alles andere (Vorbelegung, Übernehmen, Satz, Undo, Regler-Redo, Eigentum der Handles) bleibt beim Rahmen.

import { type Anforderung, type Antwort, type Ausfuehrung, type InfoZeile, infoZeilen, type Kontext, type WahlGruppe } from "../../befehle/rahmen.ts";
import type { KernV2 } from "../../kern2/protokoll.ts";
import { erzeugerAusfuehrung, erzeugerLauf } from "../ablauf.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef, Parameter, PlanErgebnis } from "../typen.ts";

export const VORSCHAU_GRUPPE = "vorschau";
export const VORSCHAU_RECHNEN = "rechnen";
export const VORSCHAU_TASTE = "v";

export const vorschauGruppe = (): WahlGruppe => ({
  id: VORSCHAU_GRUPPE,
  name: "Vorschau",
  optionen: [{ wert: VORSCHAU_RECHNEN, name: "Körper rechnen", taste: VORSCHAU_TASTE, hinweis: "Die Vorschau zeigt nur den Umriss (WASM-Kern bzw. großes Teil) – V baut den Körper einmal, Enter baut ihn immer" }],
});

export const UMRISS_INFO: InfoZeile = { name: "Vorschau", wert: "nur Umriss – V rechnet den Körper, Enter baut ihn" };

// Tests: Kern-Art übersteuern („wasm“ = nur Umriss bis V, „nativ“ = Budget) – null = Kern fragen (status.kern)
let erzwungen: "nativ" | "wasm" | null = null;
export const vorschauKernSetzen = (k: "nativ" | "wasm" | null): void => void (erzwungen = k);

export interface Steuerung<Plan> {
  imBudget(plan: Plan): boolean; // nativ: automatisch voll bauen
  umriss(kern: KernV2, plan: Plan, o: BauOptionen): Promise<BauErgebnis>;
}

interface Lauf {
  nativ: boolean;
  frei: WeakSet<object>; // Pläne, die voll gebaut werden dürfen (V, Enter)
  freigabe: boolean; // der nächste gelungene Plan wird frei
  fertigFolgt: boolean; // nach dem Neuplanen sofort „fertig“ (Enter auf einem Umriss)
  aktuell: object | null; // zuletzt gelungener Plan = Stand des Rahmens
  p: Parameter | null;
}

let direkt = false; // ausfuehren abgeschaltet (Lauf dieser Hülle bzw. Fern-Setzen)
async function direktLaufen<T>(f: () => Promise<T>): Promise<T> {
  const vorher = direkt;
  direkt = true;
  try {
    return await f();
  } finally {
    direkt = vorher;
  }
}

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

export interface Gesteuert<P extends Parameter, Plan> {
  def: ErzeugerDef<P, Plan>; // fürs Register (erzeugerAnmelden) – `bauen` baut immer voll
  ausfuehrung: Ausfuehrung; // für den Befehl (ausfuehrungSetzen)
}

export function vorschauGesteuert<P extends Parameter, Plan extends object>(basis: ErzeugerDef<P, Plan>, s: Steuerung<Plan>): Gesteuert<P, Plan> {
  const voll = (l: Lauf, plan: object | null) => plan !== null && (l.frei.has(plan) || (l.nativ && s.imBudget(plan as Plan)));

  // 1. Lauf-Kopie (ohne ausfuehren – der Rahmen nimmt dann seinen normalen Weg)
  function laufDef(l: Lauf): BeliebigerErzeuger {
    const { ausfuehren: _ohne, ...rest } = basis;
    void _ohne;
    const kopie: ErzeugerDef<P, Plan> = {
      ...rest,
      plan(p: P): PlanErgebnis<Plan> {
        const r = basis.plan(p);
        if (r.ok) {
          l.aktuell = r.plan;
          l.p = p;
          if (l.freigabe) {
            l.frei.add(r.plan);
            l.freigabe = false;
          }
        }
        return r;
      },
      bauen: (kern, plan, o) => (voll(l, plan) ? basis.bauen(kern, plan, o) : s.umriss(kern, plan, o)),
    };
    return kopie as unknown as BeliebigerErzeuger;
  }

  // Antwort ohne Änderung: das erste Zahlen-Parameter mit seinem eigenen Wert (der Rahmen plant dann neu)
  const ohneAenderung = (l: Lauf): Antwort | null => {
    const p = l.p;
    const name = p && Object.keys(p).find((k) => typeof p[k] === "number");
    return p && name ? { art: "feld", feld: name, wert: p[name] as number } : null;
  };

  // 2. Kontext mit umschlossener Frage
  function kontext(k: Kontext, l: Lauf): Kontext {
    return {
      get kern() {
        return k.kern;
      },
      get signal() {
        return k.signal;
      },
      get quelle() {
        return k.quelle;
      },
      get parameter() {
        return k.parameter;
      },
      zustand: () => k.zustand(),
      uebernehmen: (name, neu, o) => k.uebernehmen(name, neu, o),
      ablehnen: (grund) => k.ablehnen(grund),
      belegen: (h) => k.belegen(h),
      freigeben: (h) => k.freigeben(h),
      amEnde: (f) => k.amEnde(f),
      async frage(a: Omit<Anforderung, "beantworten">): Promise<Antwort> {
        if (l.fertigFolgt) {
          l.fertigFolgt = false;
          return { art: "fertig" };
        }
        const umriss = l.aktuell !== null && !voll(l, l.aktuell);
        const anf = umriss ? { ...a, gruppen: [...(a.gruppen ?? []), vorschauGruppe()], info: [UMRISS_INFO, ...infoZeilen(a.info)] } : a;
        for (;;) {
          const antwort = await k.frage(anf);
          const v = antwort.art === "wahl" && antwort.gruppe === VORSCHAU_GRUPPE;
          if (!v && !(antwort.art === "fertig" && umriss)) return antwort;
          const leer = ohneAenderung(l);
          if (!leer) {
            if (v) continue;
            return antwort;
          }
          l.freigabe = true;
          if (!v) l.fertigFolgt = true;
          return leer;
        }
      },
    };
  }

  async function laufen(k: Kontext, f: (k2: Kontext, def: BeliebigerErzeuger) => Promise<void>): Promise<void> {
    const nativ = erzwungen ? erzwungen === "nativ" : (await k.kern.anfrage("status", {}, { signal: k.signal })).kern === "nativ";
    const l: Lauf = { nativ, frei: new WeakSet(), freigabe: false, fertigFolgt: false, aktuell: null, p: null };
    return direktLaufen(() => f(kontext(k, l), laufDef(l)));
  }

  // 3. angemeldete Definition: ausfuehren nur außerhalb eines eigenen Laufs
  const huelle = (k: Kontext, o: { bearbeite?: string; setzen?: Parameter }): Promise<void> =>
    o.setzen !== undefined ? direktLaufen(() => erzeugerAusfuehrung(def as unknown as BeliebigerErzeuger)(k)) : laufen(k, (k2, d) => erzeugerLauf(k2, d, { ...(o.bearbeite !== undefined && { bearbeite: o.bearbeite }) }));
  const def = Object.defineProperty({ ...basis }, "ausfuehren", { enumerable: true, configurable: false, get: () => (direkt ? undefined : huelle) }) as ErzeugerDef<P, Plan>;

  const ausfuehrung: Ausfuehrung = (k) => {
    const par = k.parameter;
    // Fern erzeuger.setzen: ohne Dialog, ohne Vorschau – der Rahmen rechnet genau einmal (setzenLauf)
    if (istObjekt(par) && par.setzen !== undefined) return direktLaufen(() => erzeugerAusfuehrung(def as unknown as BeliebigerErzeuger)(k));
    return laufen(k, (k2, d) => erzeugerAusfuehrung(d)(k2));
  };
  return { def, ausfuehrung };
}
