// Zugriff auf Rezepte und ihre Teile in der Szene – gemeinsam für den Stapel-Motor, die Fern-Methoden und die
// Oberfläche. Ein Rezept-Teil ist ein Körper mit Erzeuger art „rezept“ (parameter: rezept, ergebnis, lage + die Werte).

import { zustand } from "../app/zustand.ts";
import { type Rezept, REZEPT_VERSION, startWerte } from "../daten/rezept.ts";
import type { Matrix4 } from "../kern2/protokoll.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { FernFehler } from "../fern/verteiler.ts";
import { zahlText } from "./ausdruck.ts";
import { komma, tr } from "../sprache/sprache.ts";

export type Koerper = Extract<SzObjekt, { art: "koerper" }>;

export const rezepteVon = (s: Szene): readonly Rezept[] => s.rezepte ?? [];
export const istRezeptTeil = (o: SzObjekt | undefined): o is Koerper => o?.art === "koerper" && o.erzeuger?.art === "rezept";
export const rezeptIdVon = (o: Koerper): string | undefined => (typeof o.erzeuger?.parameter.rezept === "string" ? o.erzeuger.parameter.rezept : undefined);
export const ergebnisVon = (o: Koerper): string | undefined => (typeof o.erzeuger?.parameter.ergebnis === "string" ? o.erzeuger.parameter.ergebnis : undefined);

// Rezept über Id oder (eindeutigen) Namen
export function rezeptSuchen(s: Szene, ref: string): Rezept {
  const liste = rezepteVon(s);
  const nachId = liste.find((r) => r.id === ref);
  if (nachId) return nachId;
  const gleich = liste.filter((r) => r.name === ref);
  const klein = gleich.length ? gleich : liste.filter((r) => r.name.toLowerCase() === ref.toLowerCase());
  if (klein.length === 1) return klein[0]!;
  if (klein.length > 1) throw new FernFehler("mehrdeutig", tr`„${ref}“ heißen ${klein.length} Rezepte – Id nehmen: ${klein.map((r) => r.id).join(", ")}`, { name: ref, kandidaten: klein.map((r) => ({ id: r.id, name: r.name })) });
  throw new FernFehler("nicht_gefunden", tr`Rezept „${ref}“ gibt es nicht${liste.length ? tr` – vorhanden: ${liste.slice(0, 8).map((r) => r.name).join(", ")}` : tr(" (das Projekt hat noch keins)")}`, { was: "rezept", id: ref });
}

// Teile eines Rezepts in Instanzen: je Satz bzw. je Objekt eine, in der Reihenfolge von rezept.ergebnis
export interface Instanz {
  ziele: (string | undefined)[]; // Objekt-Id je Ergebnis-Alias (fehlt: undefined)
  objekte: Koerper[];
}
export function instanzen(s: Szene, r: Rezept): Instanz[] {
  const teile = [...s.objekte.values()].filter((o): o is Koerper => istRezeptTeil(o) && rezeptIdVon(o) === r.id);
  const gruppen = new Map<string, Koerper[]>();
  for (const o of teile) {
    const k = o.erzeuger?.satz?.id ?? o.id;
    gruppen.set(k, [...(gruppen.get(k) ?? []), o]);
  }
  return [...gruppen.values()].map((objekte) => ({ objekte, ziele: r.ergebnis.map((a) => objekte.find((o) => ergebnisVon(o) === a)?.id) }));
}
export function instanzVon(s: Szene, o: Koerper): { rezept: Rezept; instanz: Instanz } {
  const id = rezeptIdVon(o);
  const rezept = rezepteVon(s).find((r) => r.id === id);
  if (!rezept) throw new FernFehler("verboten", tr`„${o.name}“ gehört zu einem Rezept, das es in diesem Projekt nicht gibt – nur lesbar`, { id });
  const instanz = instanzen(s, rezept).find((i) => i.objekte.includes(o));
  if (!instanz) throw new FernFehler("intern", tr("Rezept-Teil ohne Instanz"));
  return { rezept, instanz };
}

// Aktuelle Werte eines Teils: seine gespeicherten Zahlen über den Startwerten
export function werteVon(o: Koerper, r: Pick<Rezept, "parameter">): Record<string, number> {
  const aus = startWerte(r);
  for (const p of r.parameter) {
    const v = o.erzeuger?.parameter[p.name];
    if (typeof v === "number") aus[p.name] = v;
  }
  return aus;
}

export const lageText = (m: readonly number[]) => JSON.stringify(m.map((v) => Number(v.toFixed(9)) + 0));
export function lageLesen(t: unknown): Matrix4 | null {
  if (typeof t !== "string") return null;
  try {
    const m: unknown = JSON.parse(t);
    return Array.isArray(m) && m.length === 16 && m.every((v) => typeof v === "number" && Number.isFinite(v)) ? (m as Matrix4) : null;
  } catch {
    return null;
  }
}

// „innenbreite 78 → 85, wand 3 → 4“ (höchstens drei)
export function aenderungsText(alt: Readonly<Record<string, number>>, neu: Readonly<Record<string, number>>): string {
  const z = (n: number) => komma(zahlText(n));
  const diff = Object.keys(neu)
    .filter((k) => alt[k] !== neu[k])
    .map((k) => `${k} ${alt[k] === undefined ? "–" : z(alt[k]!)} → ${z(neu[k]!)}`);
  return diff.length > 3 ? `${diff.slice(0, 3).join(", ")} +${diff.length - 3}` : diff.join(", ");
}


// erzeuger.schema für ein Rezept-Teil: die Parameter des Rezepts (Typ, Einheit, Bereich, Bedeutung)
export function rezeptSchemaBild(o: SzObjekt | undefined): { art: string; version: number; parameter: Record<string, unknown>; standard: Record<string, unknown>; rollen: string[] }[] {
  if (!istRezeptTeil(o)) throw new FernFehler("verboten", tr("erzeuger.schema für Rezepte braucht ein Rezept-Teil (id)"));
  const { rezept } = instanzVon(zustand.peek().szene, o);
  const eigenschaften = Object.fromEntries(rezept.parameter.map((p) => [p.name, { type: "number", ...(p.min !== undefined && { minimum: p.min }), ...(p.max !== undefined && { maximum: p.max }), ...(p.einheit && { unit: p.einheit }), ...(p.text && { description: p.text }) }]));
  return [{ art: "rezept", version: REZEPT_VERSION, parameter: { type: "object", properties: eigenschaften, additionalProperties: false }, standard: startWerte(rezept), rollen: [] }];
}

// Lösch-Hinweis (1.0): was beim Löschen von Rezept-Teilen verloren geht. Weg sind die Werte des Teils;
// das Rezept selbst bleibt im Projekt (REZEPTE, „＋“ holt ein neues Teil), Rückgängig holt das Teil zurück. Teile desselben
// Satzes, die nicht mitgelöscht werden, bleiben stehen. null: kein Rezept-Teil dabei.
export function loeschHinweis(s: Szene, ids: readonly string[]): string | null {
  const weg = new Set(ids);
  const teile = ids.map((id) => s.objekte.get(id)).filter(istRezeptTeil);
  if (!teile.length) return null;
  const z = (n: number) => komma(zahlText(n));
  const rezepte = [...new Set(teile.map(rezeptIdVon))].map((id) => rezepteVon(s).find((r) => r.id === id)).filter((r): r is Rezept => !!r);
  const erster = teile[0]!;
  const r0 = rezepte.find((r) => r.id === rezeptIdVon(erster));
  const werte = r0 ? werteVon(erster, r0) : {};
  const wertText = r0 ? r0.parameter.slice(0, 3).map((p) => `${p.name} ${z(werte[p.name]!)}${p.einheit && p.einheit !== "×" ? ` ${p.einheit}` : ""}`).join(", ") + (r0.parameter.length > 3 ? " …" : "") : "";
  const was = teile.length === 1 ? tr`Rezept-Teil „${erster.name}“ gelöscht – seine Werte${wertText ? ` (${wertText})` : ""} sind weg` : tr`${teile.length} Rezept-Teile gelöscht – ihre Werte sind weg`;
  const bleibt = rezepte.length === 1 ? tr`das Rezept ‚${rezepte[0]!.name}‘ bleibt im Projekt („＋“ unter REZEPTE holt ein neues Teil)` : rezepte.length ? tr`die Rezepte bleiben im Projekt` : "";
  const satz = rezepte.flatMap((r) => instanzen(s, r).filter((i) => i.objekte.some((o) => weg.has(o.id))).flatMap((i) => i.objekte.filter((o) => !weg.has(o.id))));
  const satzText = satz.length ? tr`${satz.slice(0, 2).map((o) => `„${o.name}“`).join(", ")}${satz.length > 2 ? ` +${satz.length - 2}` : ""} aus demselben Satz ${satz.length === 1 ? tr("bleibt stehen") : tr("bleiben stehen")}` : "";
  return [was, bleibt, satzText, tr("Rückgängig (Strg+Z) holt es zurück")].filter(Boolean).join(" · ");
}
