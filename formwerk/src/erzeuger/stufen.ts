// Vorschau-Stufen für Erzeuger (aus gridfinity/vorschau.ts in den Rahmen gezogen, damit auch Zell-Plugins sie nutzen –
// docs/plugins.md#vorschau-und-stufen). Ursprünglich das Vorschau-Budget der Gridfinity-Behälter über dem Erzeuger-Rahmen:
// - nativer Kern: der Körper als Vorschau nach jeder Antwort (der Rahmen: „neueste gewinnt“), aber nur im Budget
//   (Behälter ≤ 12 Zellen und ≤ 24 Fächer, Platte ≤ 12 Zellen);
// - WASM-Kern (Windows, Lite) und über dem Budget: nur der Umriss (ein gecachter Rundquader), Taste V („vorschau=
//   rechnen“) baut den Körper einmal, Enter baut ihn immer – nie wird ein Umriss übernommen.
// Der Erzeuger-Rahmen (ablauf.ts) baut nach jeder Antwort eine Vorschau und übernimmt sie bei Enter, wenn sie zum Stand passt.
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

import { type Anforderung, type Antwort, type Ausfuehrung, type FeldWert, type InfoZeile, infoZeilen, type Kontext, type WahlGruppe } from "../befehle/rahmen.ts";
import type { KernV2 } from "../kern2/protokoll.ts";
import { erzeugerAusfuehrung, erzeugerLauf } from "./ablauf.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef, Parameter, PlanErgebnis } from "./typen.ts";
import { tr } from "../sprache/sprache.ts";

export const VORSCHAU_GRUPPE = "vorschau";
export const VORSCHAU_RECHNEN = "rechnen";
export const VORSCHAU_TASTE = "v";

export const vorschauGruppe = (): WahlGruppe => ({
  id: VORSCHAU_GRUPPE,
  name: tr("Vorschau"),
  optionen: [{ wert: VORSCHAU_RECHNEN, name: tr("Körper rechnen"), taste: VORSCHAU_TASTE, hinweis: tr("Die Vorschau zeigt nur den Umriss (WASM-Kern bzw. großes Teil) – V baut den Körper einmal, Enter baut ihn immer") }],
});

export const UMRISS_INFO: InfoZeile = { name: tr("Vorschau"), wert: tr("nur Umriss – V rechnet den Körper, Enter baut ihn") };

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
  // Wertesätze in der Reihenfolge, in der der Rahmen ihr Planen beginnt (mit normalisieren, sonst mit plan): ein später
  // ankommender Plan eines älteren Satzes (Neuplanen nach einem Code-Tausch) setzt den Stand nicht zurück. Gleicht
  // normalisieren einen Satz an (neues Objekt), erbt der angeglichene die Nummer seiner Quelle – sonst bekäme ein alter
  // Satz, dessen Angleichen sich verspätet, die höchste Nummer, die Hülle hielte ihn für den Stand, und Enter übernähme
  // den Umriss des neueren
  nr: WeakMap<object, number>;
  zaehler: number;
  geplant: WeakSet<object>; // schon einmal geplante Sätze – und was normalisieren beim Neuplanen aus ihnen macht
  quelle: WeakMap<object, object>; // angeglichener Satz → der Satz, aus dem er wurde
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
      // Die Nummer gilt dem Planungsvorgang (ablauf.ts planen: erst normalisieren, dann plan), nicht dem Objekt
      ...(basis.normalisieren && {
        async normalisieren(p: P): Promise<P> {
          if (!l.nr.has(p)) l.nr.set(p, ++l.zaehler);
          const q = await basis.normalisieren!(p);
          if (q !== p && !l.nr.has(q)) {
            l.nr.set(q, l.nr.get(p)!);
            l.quelle.set(q, p);
            if (l.geplant.has(p)) l.geplant.add(q); // Neuplanen eines alten Satzes: kein neuer Wertesatz (keine Freigabe)
          }
          return q;
        },
      }),
      async plan(p: P): Promise<PlanErgebnis<Plan>> {
        const erstmals = !l.geplant.has(p);
        l.geplant.add(p);
        if (!l.nr.has(p)) l.nr.set(p, ++l.zaehler);
        const r = await basis.plan(p);
        if (r.ok && (l.p === null || l.nr.get(p)! >= (l.nr.get(l.p) ?? 0))) {
          // Derselbe Wertesatz neu geplant (Plugin neu geladen) – auch neu angeglichen: eine Freigabe (V) gilt für den
          // neuen Plan weiter
          const warFrei = l.p !== null && (l.p === p || l.p === l.quelle.get(p)) && l.aktuell !== null && l.frei.has(l.aktuell);
          l.aktuell = r.plan;
          l.p = p;
          if (warFrei) l.frei.add(r.plan);
          if (l.freigabe && erstmals) {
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

  // Antwort ohne Änderung: ein Parameter mit seinem eigenen Wert (der Rahmen plant dann neu) – zuerst eine Zahl, sonst
  // ein Schalter, Text oder eine Wahl ohne Kopplung (eine gekoppelte Wahl setzte andere Werte)
  const ohneAenderung = (l: Lauf): Antwort | null => {
    const p = l.p;
    if (!p) return null;
    const ks = Object.keys(p);
    const name = ks.find((k) => typeof p[k] === "number") ?? ks.find((k) => (typeof p[k] === "string" || typeof p[k] === "boolean") && !basis.kopplung?.[k]);
    return name ? { art: "feld", feld: name, wert: p[name] as FeldWert } : null;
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
          // Nur, wenn das Neuplanen gelang und der Plan jetzt voll gebaut wird – scheiterte es (Plugin gestört,
          // Wert abgelehnt), stünde sonst der Umriss zur Übernahme
          if (l.aktuell !== null && voll(l, l.aktuell)) return { art: "fertig" };
          l.freigabe = false;
        }
        const umriss = l.aktuell !== null && !voll(l, l.aktuell);
        const anf = umriss ? { ...a, gruppen: [...(a.gruppen ?? []), vorschauGruppe()], info: [UMRISS_INFO, ...infoZeilen(a.info)] } : a;
        for (;;) {
          const antwort = await k.frage(anf);
          const v = antwort.art === "wahl" && antwort.gruppe === VORSCHAU_GRUPPE;
          // Der Stand nach der Antwort zählt: ein Neuplanen während der Frage (Plugin neu geladen) kann aus dem vollen
          // Körper wieder einen Umriss machen – Enter darf ihn nie übernehmen
          const umrissJetzt = l.aktuell !== null && !voll(l, l.aktuell);
          if (!v && !(antwort.art === "fertig" && umrissJetzt)) return antwort;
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
    const l: Lauf = { nativ, frei: new WeakSet(), freigabe: false, fertigFolgt: false, aktuell: null, p: null, nr: new WeakMap(), zaehler: 0, geplant: new WeakSet(), quelle: new WeakMap() };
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
