// Aufrufe → Rezept-Schritte (F12 F2/F4): was ein Agent mit befehl/stapel/objekt/erzeuger tut oder Louis an einem
// Rezept-Teil bearbeitet, wird ein Schritt des Rezepts. Dazu werden Objekt-Ids und -Namen zu den Aliasen des Rezepts
// und Tags zu Rollen bzw. Abfragen (rezept-bezug.ts). Der Zustand muss noch der VOR dem Aufruf sein (die Tags stammen
// von dort).

import { rollenLesen } from "../szene/rollen.ts";
import type { SzObjekt } from "../szene/szene.ts";
import { tagsZuBezug } from "./rezept-bezug.ts";
import { objektRef } from "./methoden-szene.ts";
import { ALIAS_BEZUG, type Params, type SkriptAntwort } from "./protokoll.ts";
import { FernFehler } from "./verteiler.ts";

type Koerper = Extract<SzObjekt, { art: "koerper" }>;
type Roh = Record<string, unknown>;

export interface Umschreiber {
  // Id, Name oder $alias → Alias im Rezept (wirft, wenn das Objekt nicht zum Rezept gehört)
  alias(ref: string): string;
  warnungen: string[];
}

const REF_SCHLUESSEL = new Set(["objekt", "profil", "an"]);
const REF_LISTEN = new Set(["objekte", "ids"]);

function refAlias(u: Umschreiber, ref: string): string {
  return ALIAS_BEZUG.test(ref) ? ref : u.alias(ref);
}

// Rolle der Fläche `tag`, wenn eine Rolle genau diese Fläche meint
function rolleFuerTag(o: Koerper, tag: number): string | undefined {
  return rollenLesen(o).find((r) => r.tags.length === 1 && r.tags[0] === tag)?.name;
}

async function antwortUmschreiben(a: SkriptAntwort, u: Umschreiber): Promise<SkriptAntwort> {
  if (typeof a === "string") {
    const t = a.trim();
    if (!t.startsWith("@")) return a;
    const teile = t.split("|");
    if (teile.length < 2 || teile[1]!.trim() === "") return a;
    const ref = teile[1]!.trim();
    const alias = refAlias(u, ref);
    let dritter: string | undefined = teile[2]?.trim();
    if (dritter !== undefined && /^\d+$/.test(dritter)) {
      const o = ALIAS_BEZUG.test(ref) ? undefined : objektRef(ref);
      const rolle = o?.art === "koerper" ? rolleFuerTag(o, Number(dritter)) : undefined;
      if (!rolle) u.warnungen.push(`Fläche ${dritter} an ${alias} hat keine Rolle – der Punkt gilt nur über den Ort`);
      dritter = rolle;
    }
    return [teile[0]!, alias, ...(dritter ? [dritter] : [])].join("|");
  }
  if (a && typeof a === "object" && "punkt" in a && typeof a.objekt === "string") {
    const o = ALIAS_BEZUG.test(a.objekt) ? undefined : objektRef(a.objekt);
    const alias = refAlias(u, a.objekt);
    const { tag, ...rest } = a;
    if (tag !== undefined && o?.art === "koerper") {
      const rolle = rolleFuerTag(o, tag);
      if (rolle) return `@${a.punkt.join(",")}|${alias}|${rolle}`;
      u.warnungen.push(`Fläche ${tag} an ${alias} hat keine Rolle – der Punkt gilt nur über den Ort`);
    }
    return { ...rest, objekt: alias };
  }
  return a;
}

// Einzelne Tags desselben Objekts und derselben Art (Louis' Auswahl: ein Eintrag je Kante) zu einem Bezug mit tags
// vereinen – sonst würde jede Kante einzeln zu einer Abfrage
function teileZusammen(liste: unknown[]): unknown[] {
  const gruppen = new Map<string, { objekt: string; art: string; tags: number[] }>();
  const aus: unknown[] = [];
  for (const t of liste) {
    const e = t as Roh | null;
    if (e && typeof e.objekt === "string" && (e.art === "flaeche" || e.art === "kante") && typeof e.tag === "number") {
      const k = `${e.objekt}|${e.art}`;
      let g = gruppen.get(k);
      if (!g) {
        g = { objekt: e.objekt, art: e.art, tags: [] };
        gruppen.set(k, g);
        aus.push(g);
      }
      g.tags.push(e.tag);
    } else aus.push(t);
  }
  return aus;
}

async function tief(x: unknown, u: Umschreiber, tiefe = 0): Promise<unknown> {
  if (tiefe > 20 || !x || typeof x !== "object") return x;
  if (Array.isArray(x)) return Promise.all(x.map((y) => tief(y, u, tiefe + 1)));
  const o = x as Roh;
  // Teil mit Tags → Rolle oder Abfrage
  if (typeof o.objekt === "string" && (o.art === "flaeche" || o.art === "kante") && (typeof o.tag === "number" || Array.isArray(o.tags))) {
    const obj = ALIAS_BEZUG.test(o.objekt) ? undefined : objektRef(o.objekt);
    const alias = refAlias(u, o.objekt);
    if (!obj) throw new FernFehler("params", `Tags am Alias ${alias} lassen sich nicht in eine Abfrage umwandeln – eine Abfrage (filter) oder Rolle nehmen`, { probleme: [{ pfad: "auswahl", text: "Tags an Alias" }] });
    if (obj.art !== "koerper") throw new FernFehler("params", `„${obj.name}“ ist kein Körper – Tags lassen sich nicht umwandeln`);
    const r = await tagsZuBezug(obj, o.art, typeof o.tag === "number" ? [o.tag] : (o.tags as number[]), alias);
    if (r.warnung) u.warnungen.push(`${alias}: ${r.warnung}`);
    return r.bezug;
  }
  const aus: Roh = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string" && REF_SCHLUESSEL.has(k)) aus[k] = v === "ursprung" && k === "an" ? v : refAlias(u, v);
    // erzeuger.setzen (auch als Stapel-Schritt „setzen“): das Ziel steht unter id
    else if (k === "setzen" && v && typeof v === "object" && !Array.isArray(v) && typeof (v as Roh).id === "string") aus[k] = { ...((await tief(v, u, tiefe + 1)) as Roh), id: refAlias(u, (v as Roh).id as string) };
    else if (Array.isArray(v) && REF_LISTEN.has(k)) aus[k] = v.map((e) => (typeof e === "string" ? refAlias(u, e) : e));
    else if (k === "antworten" && Array.isArray(v)) aus[k] = await Promise.all(v.map((a) => antwortUmschreiben(a as SkriptAntwort, u)));
    else if (k === "teile" && Array.isArray(v)) aus[k] = await tief(teileZusammen(v), u, tiefe + 1);
    else aus[k] = await tief(v, u, tiefe + 1);
  }
  return aus;
}

// Ein Schritt (Form des Rezepts) aus den Params eines Aufrufs. Das Ergebnis enthält nur Aliase und Abfragen.
export async function befehlSchritt(p: Pick<Params<"befehl.ausfuehren">, "id" | "antworten" | "parameter" | "auswahl" | "name" | "als">, u: Umschreiber): Promise<Roh> {
  const s: Roh = { befehl: p.id };
  if (p.antworten?.length) s.antworten = p.antworten;
  if (p.parameter && Object.keys(p.parameter).length) s.parameter = p.parameter;
  if (p.auswahl) s.auswahl = p.auswahl;
  if (p.name) s.name = p.name;
  if (p.als) s.als = p.als;
  return (await tief(s, u)) as Roh;
}

export async function objektSchritt(p: Params<"objekt.aendern">, u: Umschreiber): Promise<Roh> {
  const { erwarteterStand: _s, notiz: _n, ausgabe: _a, ...rest } = p;
  void _s;
  void _n;
  void _a;
  return (await tief({ objekt: rest }, u)) as Roh;
}

export async function erzeugerAnlegenSchritt(p: Params<"erzeuger.anlegen">, u: Umschreiber): Promise<Roh> {
  const { pruefen: _p, ausgabe: _a, notiz: _n, ...rest } = p;
  void _p;
  void _a;
  void _n;
  return (await tief({ erzeuger: rest }, u)) as Roh;
}

export async function erzeugerSetzenSchritt(p: Params<"erzeuger.setzen">, u: Umschreiber): Promise<Roh> {
  return (await tief({ setzen: { id: p.id, parameter: p.parameter } }, u)) as Roh;
}

// Schritte eines Stapels übernehmen: die Aliase stehen schon drin; Tags und fremde Ids werden umgeschrieben
export async function stapelSchritte(p: Params<"stapel.ausfuehren">, u: Umschreiber): Promise<Roh[]> {
  return Promise.all(p.schritte.map(async (s) => (await tief(s, u)) as Roh));
}

// Alle Objektbezüge (Ids, Namen, Aliase) in den Argumenten eines Aufrufs – um zu wissen, welche Teile er anfasst
export function objektRefs(x: unknown, aus: string[] = [], tiefe = 0): string[] {
  if (tiefe > 20 || !x || typeof x !== "object") return aus;
  if (Array.isArray(x)) {
    for (const y of x) {
      if (typeof y === "string" && y.trimStart().startsWith("@") && y.split("|")[1]?.trim()) aus.push(y.split("|")[1]!.trim());
      else objektRefs(y, aus, tiefe + 1);
    }
    return aus;
  }
  for (const [k, v] of Object.entries(x as Roh)) {
    if (typeof v === "string" && REF_SCHLUESSEL.has(k) && v !== "ursprung") aus.push(v);
    else if (k === "setzen" && v && typeof v === "object" && typeof (v as Roh).id === "string") (aus.push((v as Roh).id as string), objektRefs(v, aus, tiefe + 1));
    else if (Array.isArray(v) && REF_LISTEN.has(k)) for (const e of v) typeof e === "string" && aus.push(e);
    else objektRefs(v, aus, tiefe + 1);
  }
  return aus;
}

// Enthält der Schritt Punkte in Weltkoordinaten (Kurzschrift „@x,y,z“, {punkt}, Vec3-Listen in parameter)? Dann gilt er
// nur, solange das Teil nicht aus seiner Rezept-Lage verschoben wurde.
export function hatPunkte(s: unknown, tiefe = 0): boolean {
  if (tiefe > 40) return true; // zu tief zum Prüfen: als lageabhängig werten (fail-closed)
  if (s === null || typeof s !== "object") return typeof s === "string" && s.trimStart().startsWith("@");
  if (Array.isArray(s)) return (s.length === 3 && s.every((n) => typeof n === "number")) || s.some((y) => hatPunkte(y, tiefe + 1));
  const o = s as Roh;
  if ("punkt" in o && Array.isArray(o.punkt)) return true;
  return Object.entries(o).some(([k, v]) => k !== "filter" && hatPunkte(v, tiefe + 1)) || (typeof o.filter === "object" && o.filter !== null && JSON.stringify(o.filter).includes('"naechsteZu"'));
}

// Abfragen über Richtungen (Normale, Richtung, Achse, extrem) gelten in Weltkoordinaten – an einem gedrehten Teil träfen sie
// beim Abspielen (Rezept-Koordinaten) andere Flächen. Rollen, angrenzend, Typ, Radius, Fläche und Länge sind lageunabhängig.
const RICHTUNGS_FILTER = new Set(["normale", "richtung", "achse", "extrem"]);
export function hatRichtungen(s: unknown, tiefe = 0): boolean {
  if (tiefe > 40) return true;
  if (s === null || typeof s !== "object") return false;
  if (Array.isArray(s)) return s.some((y) => hatRichtungen(y, tiefe + 1));
  const o = s as Roh;
  if (typeof o.filter === "object" && o.filter !== null && JSON.stringify(o.filter).match(/"(normale|richtung|achse|extrem)"/)) return true;
  return Object.entries(o).some(([k, v]) => !RICHTUNGS_FILTER.has(k) && hatRichtungen(v, tiefe + 1));
}
