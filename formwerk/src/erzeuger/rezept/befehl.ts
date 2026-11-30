// Erzeuger-Art „rezept“: die Ergebnisobjekte eines Rezepts. Der Rahmen behandelt sie wie jeden Erzeuger –
// bearbeitbar, Sperrgründe (skaliert, gespiegelt, neuere Version), Umschalt+E, erzeuger.setzen –, ihre Parameter sind
// die des Rezepts (Name, Einheit, min/max, text als Tooltip). Neu berechnet wird nicht im Erzeuger-Plan, sondern durch
// das erneute Abspielen der Schritte (fern/methoden-rezept.ts); ältere Apps kennen die Art nicht und zeigen sie „nur
// lesbar“. Ein Rezept-Teil entsteht nie durch einen eigenen Befehl, sondern durch rezept.anlegen bzw. die Aufnahme.

import { z } from "zod";
import { type Antwort, type Feld, type Kontext, meldung } from "../../befehle/rahmen.ts";
import type { Rezept } from "../../daten/rezept.ts";
import { ParamWert } from "../../daten/schema.ts";
import { rezeptSetzenNutzer, rezeptVersuch, rezeptVersuchLoeschen } from "../../fern/methoden-rezept.ts";
import { instanzVon, rezepteVon, werteVon } from "../../rezepte/zugriff.ts";
import { zustand } from "../../app/zustand.ts";
import { werteBilden } from "../../rezepte/auswerten.ts";
import { bearbeitbar, erzeugerAnmelden } from "../registry.ts";
import type { ErzeugerDef, Parameter } from "../typen.ts";
import { tr } from "../../sprache/sprache.ts";

export const REZEPT_ART = "rezept";

// Rezept, Ergebnis-Alias und Lage sind intern (fern: unsichtbar); jeder andere Schlüssel ist ein Rezept-Parameter
const schema = z.object({ rezept: z.string().meta({ intern: true }), ergebnis: z.string().meta({ intern: true }), lage: z.string().meta({ intern: true }).optional() }).catchall(ParamWert) as unknown as z.ZodType<Parameter>;

// Ein Feld je Parameter: Name, Einheit, min/max, Schritt; der Startwert des Rezepts als „◇ Startwert“, text als Tooltip
export function rezeptFelder(rezept: Pick<Rezept, "name" | "parameter">, werte: Readonly<Record<string, number>>): Feld[] {
  return rezept.parameter.map((p) => ({
    id: p.name,
    name: p.name,
    ...(p.einheit && { einheit: p.einheit as "mm" | "°" | "×" }),
    wert: werte[p.name],
    ...(p.min !== undefined && { min: p.min }),
    ...(p.max !== undefined && { max: p.max }),
    ...(p.schritt !== undefined && { schritt: p.schritt }),
    startwert: p.wert,
    ort: "seite" as const,
    abschnitt: tr`Rezept ‚${rezept.name}‘`,
  }));
}

// Das Panel (Umschalt+E): ein Feld je Parameter, Enter spielt neu ab. Das Abspielen selbst läuft NACH dem Befehl (es startet
// eigene Befehle) – scheitert es, öffnet sich das Panel mit den versuchten Werten und dem Grund am Feld.
async function ausfuehren(k: Kontext, o: { bearbeite?: string; setzen?: Parameter }): Promise<void> {
  const id = o.bearbeite;
  const z = k.zustand();
  const obj = id ? z.szene.objekte.get(id) : undefined;
  if (!obj) {
    meldung.value = { text: tr("Rezept-Teile entstehen mit rezept.anlegen oder der Aufnahme – hier ist keins gewählt"), art: "info" };
    return;
  }
  const b = bearbeitbar(obj, REZEPT_ART);
  if (!b.ok) {
    meldung.value = { text: b.grund, art: "info" };
    return;
  }
  if (obj.art !== "koerper") return;
  const { rezept } = instanzVon(z.szene, obj);
  const namen = rezept.parameter.map((p) => p.name);
  const start = werteVon(obj, rezept);
  const versuch = rezeptVersuch(obj.id);
  rezeptVersuchLoeschen(obj.id);
  let werte: Record<string, number> = versuch ? { ...start, ...versuch.werte } : { ...start };
  let grund: string | null = versuch?.fehler ?? null;
  for (;;) {
    const felder = rezeptFelder(rezept, werte);
    const a: Antwort = await k.frage({
      hinweis: tr`Rezept ‚${rezept.name}‘ – Werte ändern, Enter spielt neu ab`,
      punkt: false,
      felder,
      fertigErlaubt: true,
      info: rezept.parameter.filter((p) => p.text).map((p) => ({ name: p.name, wert: p.text! })),
      ...(grund && { abgelehnt: { grund } }),
    });
    grund = null;
    if (a.art === "fertig") {
      if (namen.every((n) => werte[n] === start[n])) return; // nichts geändert – kein Schritt
      try {
        werteBilden(rezept, werte, {});
      } catch (e) {
        k.ablehnen(e instanceof Error ? e.message : String(e));
        continue;
      }
      const fertig = { ...werte };
      k.amEnde(() => setTimeout(() => void rezeptSetzenNutzer(obj.id, fertig), 0));
      return;
    }
    const neu = { ...werte };
    const setzen = (name: string, v: unknown): string | null => {
      if (!namen.includes(name)) return tr`„${name}“ ist kein Parameter von Rezept „${rezept.name}“`;
      const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
      if (!Number.isFinite(n)) return tr`„${name}“ braucht eine Zahl`;
      neu[name] = n;
      return null;
    };
    let fehler: string | null = null;
    if (a.art === "feld") fehler = setzen(a.feld, a.wert);
    else if (a.art === "werte") a.werte.forEach((w, i) => (fehler ??= w === null ? null : namen[i] ? setzen(namen[i]!, w) : null));
    else fehler = tr("Das Rezept nimmt nur Zahlen in den Feldern");
    if (fehler) {
      k.ablehnen(fehler);
      continue;
    }
    werte = neu;
  }
}

export const rezeptDef: ErzeugerDef = {
  art: REZEPT_ART,
  version: 1,
  befehl: "erzeuger.rezept",
  name: tr("Rezept"),
  schema,
  vorgaben: () => ({ rezept: "", ergebnis: "" }),
  plan: (p) => ({ ok: true, plan: p }),
  bauen: async () => {
    throw new Error(tr("Ein Rezept-Teil wird durch das erneute Abspielen seines Rezepts neu gebaut (rezept.setzen)"));
  },
  // Die Werte-Chips der Eigenschaften (Seiten.tsx erzeugerWerte): die Felder des Rezepts, wenn es im Projekt steht
  fragen(p) {
    const r = rezepteVon(zustand.peek().szene).find((x) => x.id === p.rezept);
    return { felder: r ? rezeptFelder(r, Object.fromEntries(r.parameter.map((q) => [q.name, typeof p[q.name] === "number" ? (p[q.name] as number) : q.wert]))) : [] };
  },
  ausfuehren,
};

let angemeldet = false;
export function rezeptErzeugerAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  erzeugerAnmelden(rezeptDef);
}
