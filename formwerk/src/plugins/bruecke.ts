// Brücke Zelle → Erzeuger-Rahmen (docs/plugins.md#bausteine): aus der Beschreibung, die ein Plugin in seiner Zelle
// anmeldet (nur Daten), wird ein gewöhnlicher Erzeuger – Schema, Vorgaben, Fragen, Katalogeintrag und Skript-Hilfe
// entstehen hier, Plan und Bau laufen über die Leitung in der Zelle. Der Rahmen (erzeuger/ablauf.ts) merkt keinen
// Unterschied zu einem eingebauten Erzeuger.
//
// Der Beschreibung wird nichts geglaubt: jeder Wert wird geprüft und gekürzt, ein Fehler nennt Erzeuger und Parameter.
// Diese Datei läuft auch in Node (scripts/bruecke-test.ts) – die Zelle ist deshalb nur über ihre Form bekannt.
//
// für Gridfinity: Vorschau-Stufen (`stufen` + `vorschau` aus dem Plan → erzeuger/stufen.ts), Hinweise aus
// dem Plan, ein Dialog, der den Werten folgt (`fragen(p)` des Plugins liefert Überlagerungen: verstecken, Grenzen,
// Optionen sperren …), Gruppentasten, versteckte Parameter, Teil-Cache und geteilte Körper im Ergebnis, Fortschritt.
// Noch nicht überbrückt: Listen-Parameter, migrieren, kurz.

import { signal } from "@preact/signals";
import { z } from "zod";
import { anforderungsTasten, type Feld, type InfoZeile, meldung, type Ausfuehrung, type WahlGruppe, type WahlOption } from "../befehle/rahmen.ts";
import { alleBefehle, type Befehl } from "../befehle/register.ts";
import { tasteAnmelden } from "../befehle/tasten.ts";
import { erzeugerAusfuehrung, gleicheWerte } from "../erzeuger/ablauf.ts";
import { ALT_ARTEN } from "../erzeuger/registry.ts";
import { vorschauGesteuert, vorschauGruppe } from "../erzeuger/stufen.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef, Fragen, MassAbbildung, Parameter, TeilErgebnis } from "../erzeuger/typen.ts";
import type { SkriptAntwort, SkriptBeispiel, SkriptHilfe } from "../fern/protokoll.ts";
import type { KernV2, Vec3 } from "../kern2/protokoll.ts";
import { EINS } from "../werkzeuge/mathe.ts";
import type { TeilCache } from "../werkzeuge/werkzeugbau.ts";
import { type Abmelden, registriere } from "./anmeldung.ts";
import { konsoleSchreiben } from "./konsole.ts";
import { type Beschreibung, type PluginBau, PluginFehler, type PluginPlan } from "./leitung.ts";
import { gebiet, tr } from "../sprache/sprache.ts";
import { trPlugin } from "../sprache/plugins.ts";

/** Was ein Bau in der Zelle mitbekommt (Teilmenge der Rufoptionen der Leitung). */
export interface ZellenBauOptionen {
  kern?: KernV2;
  signal?: AbortSignal;
  stufe?: "umriss" | "voll";
  cache?: TeilCache;
  fortschritt?: (anteil: number, text?: string) => void;
}

/** Was die Brücke von einer Zelle braucht (plugins/wirt.ts Zelle passt; Tests reichen eine Attrappe). */
export interface ZellenSeite {
  // mitgeliefert: aus plugins/ im Paket – behält seine Arten; alle anderen bekommen den Namensraum ihrer Id (zellenArt)
  readonly plugin: { readonly id: string; readonly name: string; readonly version?: string; readonly mitgeliefert?: boolean };
  // Zählt Code-Tausche (Autorenschleife): Teil-Cache-Schlüssel tragen ihn, ein laufender Befehl nimmt danach keine
  // Körper des alten Codes mehr
  readonly codeStand?: number;
  beschreibungen(): Promise<readonly Beschreibung[]>;
  plan(art: string, p: unknown): Promise<PluginPlan>;
  // Nur der Dialog zu Werten (fragen(p)), ohne Plan – für Eigenschaften und Werte-Chips eines Objekts der Szene
  fragen?(art: string, p: unknown): Promise<unknown>;
  // Werte angleichen, bevor geplant wird (normalisieren(p) des Plugins)
  normalisieren?(art: string, p: unknown): Promise<unknown>;
  bauen(art: string, plan: unknown, o?: ZellenBauOptionen): Promise<PluginBau>;
}

// Zählt nachgeladene Überlagerungen: wer def.fragen() beim Zeichnen liest (Eigenschaften, Werte-Chips, Kontextmenü),
// zeichnet neu, sobald die Überlagerung seiner Werte aus der Zelle da ist
export const zellenFragenStand = signal(0);

export interface ZellenErzeuger {
  def: BeliebigerErzeuger;
  ausfuehrung: Ausfuehrung; // mit Stufen die Hülle aus erzeuger/stufen.ts, sonst der Rahmen
  katalog: Befehl;
  skript: SkriptHilfe;
  taste?: string;
}

/** Der Plan, wie ihn der Rahmen von einem Zell-Erzeuger sieht: die Daten des Plugins und sein Vorschau-Budget. */
export interface ZellPlan {
  readonly roh: unknown;
  readonly vorschau: "voll" | "umriss";
}

export const BRUECKE_GRENZEN = Object.freeze({ parameter: 100, optionen: 50, text: 1000, beispiele: 10, antworten: 50, info: 20, hilfe: 10 });
// Überlagerungen je Erzeuger (fragen(p)): Einträge, geschätzte Bytes, Pause vor einem neuen fragen-Ruf für dieselben Werte
const UEBER_MAX = 1024;
const UEBER_BYTES = 8 << 20;
const NACHLADEN_PAUSE_MS = 30_000;

// Die Art, wie ein Plugin sie nennt: beginnt mit einem Buchstaben, höchstens 48 Zeichen, kein „-“ am Ende, kein „--“
// (Trenner im Namensraum) und keine Ziffer direkt nach „-“ (die Befehls-Kennung schreibt „-x“ als „X“) – dieselbe
// Regel in der Leitung (leitung.ts) und in der Laufzeit der Zelle (electron/zelle/laufzeit.js; bruecke-test prüft das)
export const ART = /^(?!.*--)(?!.*-\d)[a-z](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const BEFEHL_MAX = 64; // wie BefehlId und EigeneTasteSchema (daten/schema.ts)
export const ART_REGEL = tr("Die Art eines Erzeugers beginnt mit einem Kleinbuchstaben, besteht aus Kleinbuchstaben, Ziffern und Bindestrichen (nicht am Ende, nicht doppelt, keine Ziffer direkt nach einem Bindestrich) und hat höchstens 48 Zeichen.");

/**
 * Unter welcher Art ein Erzeuger im Register und in Projekten steht (docs/plugins.md#namensraum): nur die Arten der
 * ausgezogenen Erzeuger (ALT_ARTEN: Vase, Gridfinity, Drehknopf – die alten Projekte kennen sie ohne Plugin-Angabe)
 * bleiben, wie ihr mitgeliefertes Plugin sie nennt. Jedes andere Plugin – auch ein neues mitgeliefertes (Deko,
 * Lochwand, Stapelboxen) – bekommt den Namensraum seiner Id: „kistenbau“ + „kiste“ → „kistenbau--kiste“. „--“
 * kommt in Ids und Arten nie vor (plugin-regal.cjs idGut, ART), die Zuordnung ist also eindeutig: zwei Plugins kommen
 * sich nie in die Quere, und keine Plugin-Art trifft eine eingebaute (Deko „kugel“ ≠ Grundkörper „kugel“).
 */
export function zellenArt(plugin: { readonly id: string; readonly mitgeliefert?: boolean }, art: string): string {
  return plugin.mitgeliefert && Object.hasOwn(ALT_ARTEN, art) && ALT_ARTEN[art].id === plugin.id ? art : `${plugin.id}--${art}`;
}
const SCHLUESSEL = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

type Daten = Record<string, unknown>;
const istObjekt = (x: unknown): x is Daten => x !== null && typeof x === "object" && !Array.isArray(x);
const istZahl = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const text = (x: unknown, max: number): string | undefined => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : undefined);
// Info-Zeilen aus einem Bau oder Plan des Plugins in der Sprache der Oberfläche
function infoUebersetzt<T extends { name?: string; wert: string }>(info: readonly T[]): T[];
function infoUebersetzt<T extends { name?: string; wert: string }>(info: readonly T[] | undefined): T[] | undefined;
function infoUebersetzt<T extends { name?: string; wert: string }>(info: readonly T[] | undefined): T[] | undefined {
  return info?.map((z) => ({ ...z, ...(z.name !== undefined && { name: trPlugin(z.name) }), wert: trPlugin(z.wert) }));
}
// Sichtbarer Text eines Plugins: in der Sprache der Oberfläche (sprache/plugins.ts), gekürzt wird vorher
const ptext = (x: unknown, max: number): string | undefined => {
  const t = text(x, max);
  return t === undefined ? undefined : trPlugin(t);
};
const zahlText = (n: number) => n.toLocaleString(gebiet(), { maximumFractionDigits: 6, useGrouping: false });

// "zahl" ist die Zahl ohne Einheit (Anteile, Faktoren)
type ZahlTyp = "zahl" | "mm" | "grad" | "anzahl";
const EINHEIT: Record<Exclude<ZahlTyp, "zahl">, "mm" | "°" | "×"> = { mm: "mm", grad: "°", anzahl: "×" };
const PARAM_ARTEN = tr("mit fw.zahl, fw.mm, fw.grad, fw.anzahl, fw.schalter, fw.text oder fw.wahl beschreiben.");

interface Gemeinsam {
  key: string;
  name: string;
  abschnitt?: string;
  ort: "leiste" | "seite";
  versteckt: boolean; // nie im Dialog (z. B. eingefrorene Maße als JSON) – nur über Fern und den Plan
}
interface ZahlParam extends Gemeinsam {
  typ: ZahlTyp;
  ohneEinheit: boolean; // einheit: false – kein „mm“/„°“/„×“ am Feld (z. B. „Breite (Zellen)“)
  start: number;
  min?: number;
  max?: number;
  schritt?: number;
  regler: boolean;
  platzhalter?: string;
  startwert: boolean; // „◇ Startwert“ am Feld (ein Klick setzt zurück)
  // Feste Auswahl: zusätzlich eine Wahl gleichen Namens, die die Zahl setzt (z. B. Passung fester/Sitz/lockerer)
  auswahl?: { wert: number; name: string; hinweis?: string }[];
  taste?: string; // nur mit Auswahl: schaltet zur nächsten
}
interface SchalterParam extends Gemeinsam {
  typ: "schalter";
  start: boolean;
  taste?: string; // mit Taste: als Wahl an/aus in der Leiste (die Taste schaltet um)
}
interface TextParam extends Gemeinsam {
  typ: "text";
  start: string;
  max: number;
}
interface WahlParam extends Gemeinsam {
  typ: "wahl";
  start: string;
  optionen: { wert: string; name: string; hinweis?: string }[];
  taste?: string; // schaltet zur nächsten Option, mit Umschalt zurück
}
type Param = ZahlParam | SchalterParam | TextParam | WahlParam;
const istZahlParam = (p: Param): p is ZahlParam => p.typ === "zahl" || p.typ === "mm" || p.typ === "grad" || p.typ === "anzahl";

// ── Parameter lesen ──

function parameterLesen(art: string, roh: Readonly<Daten>): Param[] {
  const namen = Object.keys(roh);
  if (namen.length > BRUECKE_GRENZEN.parameter) throw new PluginFehler(tr`Erzeuger „${art}“: höchstens ${BRUECKE_GRENZEN.parameter} Parameter.`);
  return namen.map((key): Param => {
    const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, Parameter „${key.slice(0, 40)}“: ${grund}`);
    if (!SCHLUESSEL.test(key)) throw falsch(tr("der Name beginnt mit einem Buchstaben und besteht aus Buchstaben, Ziffern und _."));
    const d = roh[key];
    if (!istObjekt(d)) throw falsch(PARAM_ARTEN);
    if (d.versteckt !== undefined && typeof d.versteckt !== "boolean") throw falsch(tr("versteckt ist ja (true) oder nein (false)."));
    const gemeinsam = (ort: "leiste" | "seite"): Gemeinsam => ({
      key,
      name: ptext(d.name, 60) ?? key,
      ...(ptext(d.abschnitt, 40) && { abschnitt: ptext(d.abschnitt, 40) }),
      ort: d.ort === "leiste" || d.ort === "seite" ? d.ort : ort,
      versteckt: d.versteckt === true,
    });
    // Gruppentaste: ein Kleinbuchstabe (ob sie frei ist, prüft zellenErzeuger mit dem Rahmen)
    const taste = (): { taste?: string } => {
      if (d.taste === undefined || d.taste === null) return {};
      if (typeof d.taste !== "string" || !/^[a-z]$/.test(d.taste)) throw falsch(tr("taste ist ein Kleinbuchstabe (a–z)."));
      return { taste: d.taste };
    };
    switch (d.typ) {
      case "zahl":
      case "mm":
      case "grad":
      case "anzahl": {
        const ganz = d.typ === "anzahl";
        if (!istZahl(d.start)) throw falsch(tr("der Startwert muss eine Zahl sein."));
        for (const f of ["min", "max", "schritt"] as const) if (d[f] !== undefined && !istZahl(d[f])) throw falsch(tr`${f} muss eine Zahl sein.`);
        const min = d.min as number | undefined;
        const max = d.max as number | undefined;
        const schritt = (d.schritt as number | undefined) ?? (ganz ? 1 : undefined);
        if (min !== undefined && max !== undefined && min > max) throw falsch(tr("min liegt über max."));
        if (schritt !== undefined && schritt <= 0) throw falsch(tr("schritt muss größer als 0 sein."));
        if (ganz && [d.start, min, max, schritt].some((x) => x !== undefined && !Number.isInteger(x))) throw falsch(tr("eine Anzahl kennt nur ganze Zahlen."));
        if ((min !== undefined && d.start < min) || (max !== undefined && d.start > max)) throw falsch(tr("der Startwert liegt außerhalb von min und max."));
        const regler = d.regler === true;
        if (regler && (min === undefined || max === undefined)) throw falsch(tr("ein Regler braucht min und max."));
        if (d.platzhalter !== undefined && typeof d.platzhalter !== "string") throw falsch(tr("platzhalter ist ein Text."));
        if (d.einheit !== undefined && d.einheit !== false) throw falsch(tr("einheit kennt nur false (ohne Einheit am Feld)."));
        if (d.startwert !== undefined && typeof d.startwert !== "boolean") throw falsch(tr("startwert ist ja (true) oder nein (false)."));
        const platzhalter = ptext(d.platzhalter, 40);
        let auswahl: ZahlParam["auswahl"];
        if (d.auswahl !== undefined && d.auswahl !== null) {
          if (!Array.isArray(d.auswahl) || d.auswahl.length < 1 || d.auswahl.length > 20) throw falsch(tr("auswahl ist eine Liste mit 1 bis 20 Einträgen { wert, name?, hinweis? }."));
          auswahl = (d.auswahl as unknown[]).map((s) => {
            if (!istObjekt(s) || !istZahl(s.wert)) throw falsch(tr("jeder Eintrag der Auswahl ist { wert: Zahl, name?, hinweis? }."));
            const w = s.wert as number;
            if ((min !== undefined && w < min) || (max !== undefined && w > max)) throw falsch(tr`der Auswahlwert ${zahlText(w)} liegt außerhalb von min und max.`);
            if (ganz && !Number.isInteger(w)) throw falsch(tr("eine Anzahl kennt nur ganze Auswahlwerte."));
            if (s.name !== undefined && typeof s.name !== "string") throw falsch(tr("der Name eines Auswahlwerts ist ein Text."));
            const hinweis = ptext(s.hinweis, 200);
            return { wert: w, name: ptext(s.name, 60) ?? zahlText(w), ...(hinweis && { hinweis }) };
          });
          if (new Set(auswahl.map((s) => s.wert)).size !== auswahl.length) throw falsch(tr("ein Wert steht doppelt in der Auswahl."));
        }
        const t = taste();
        if (t.taste && !auswahl) throw falsch(tr("eine Taste gibt es bei Zahlen nur mit auswahl."));
        return {
          ...gemeinsam(regler ? "seite" : "leiste"),
          ...(auswahl && { auswahl }),
          ...t,
          typ: d.typ,
          ohneEinheit: d.einheit === false,
          start: d.start,
          regler,
          startwert: d.startwert === true,
          ...(min !== undefined && { min }),
          ...(max !== undefined && { max }),
          ...(schritt !== undefined && { schritt }),
          ...(platzhalter && { platzhalter }),
        };
      }
      case "schalter": {
        if (typeof d.start !== "boolean") throw falsch(tr("der Startwert muss an (true) oder aus (false) sein."));
        const t = taste();
        return { ...gemeinsam(t.taste ? "leiste" : "seite"), typ: "schalter", start: d.start, ...t };
      }
      case "text": {
        if (typeof d.start !== "string") throw falsch(tr("der Startwert muss ein Text sein."));
        if (d.max !== undefined && (!Number.isInteger(d.max) || (d.max as number) < 1)) throw falsch(tr("max muss eine ganze Zahl ab 1 sein."));
        const max = Math.min((d.max as number | undefined) ?? BRUECKE_GRENZEN.text, BRUECKE_GRENZEN.text);
        if (d.start.length > max) throw falsch(tr("der Startwert ist länger als erlaubt."));
        return { ...gemeinsam("seite"), typ: "text", start: d.start, max };
      }
      case "wahl": {
        if (!Array.isArray(d.werte) || d.werte.length < 1 || d.werte.length > BRUECKE_GRENZEN.optionen) throw falsch(tr`eine Wahl braucht 1 bis ${BRUECKE_GRENZEN.optionen} Werte.`);
        const optionen = (d.werte as unknown[]).map((w) => {
          const wert = typeof w === "string" ? w : istObjekt(w) && typeof w.wert === "string" ? w.wert : undefined;
          if (wert === undefined || !wert || wert.length > 64) throw falsch(tr("jeder Wert ist ein Text (höchstens 64 Zeichen) oder { wert, name }."));
          const o = istObjekt(w) ? w : {};
          return { wert, name: ptext(o.name, 60) ?? wert, ...(text(o.hinweis, 200) && { hinweis: ptext(o.hinweis, 200) }) };
        });
        if (new Set(optionen.map((o) => o.wert)).size !== optionen.length) throw falsch(tr("ein Wert steht doppelt in der Wahl."));
        if (typeof d.start !== "string" || !optionen.some((o) => o.wert === d.start)) throw falsch(tr("der Startwert ist keiner der Werte."));
        return { ...gemeinsam("seite"), typ: "wahl", start: d.start, optionen, ...taste() };
      }
      case "liste":
        throw falsch(tr("Listen-Parameter gibt es für Plugins noch nicht."));
      default:
        throw falsch(PARAM_ARTEN);
    }
  });
}

// Schema eines Parameters; die Meldungen stehen hinter „<Parameter>: “ (ablauf.ts schemaFehler)
function wertSchema(p: Param): z.ZodType {
  if (p.typ === "schalter") return z.boolean(tr("an oder aus erwartet"));
  if (p.typ === "text") return z.string(tr("Text erwartet")).max(p.max, tr`höchstens ${p.max} Zeichen`);
  if (p.typ === "wahl") return z.enum(p.optionen.map((o) => o.wert) as [string, ...string[]], tr`erlaubt: ${p.optionen.map((o) => o.wert).join(", ")}`.slice(0, 300));
  let s = z.number(tr("Zahl erwartet"));
  if (p.typ === "anzahl") s = s.int(tr("ganze Zahl erwartet"));
  if (p.min !== undefined) s = s.min(p.min, tr`mindestens ${zahlText(p.min)}`);
  if (p.max !== undefined) s = s.max(p.max, tr`höchstens ${zahlText(p.max)}`);
  return s;
}

// ── Fragen (Leiste und rechte Spalte) ──

// Fester Text des Plugins über bzw. unter den Feldern (was der Plan errechnet, kommt je Aufruf dazu)
function hinweisLesen(art: string, b: Beschreibung): { hinweis?: string; info?: InfoZeile[] } {
  const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, ${grund}`);
  if (b.hinweis !== undefined && b.hinweis !== null && typeof b.hinweis !== "string") throw falsch(tr("hinweis: erwartet einen Text."));
  const hinweis = ptext(b.hinweis, 200);
  let info: InfoZeile[] | undefined;
  if (b.info !== undefined && b.info !== null) {
    if (!Array.isArray(b.info) || b.info.length > BRUECKE_GRENZEN.info) throw falsch(tr`info: erwartet eine Liste mit höchstens ${BRUECKE_GRENZEN.info} Zeilen { name?, wert }.`);
    info = (b.info as unknown[]).map((x): InfoZeile => {
      const wert = istObjekt(x) ? ptext(x.wert, 500) : undefined;
      if (!istObjekt(x) || !wert || (x.name !== undefined && typeof x.name !== "string")) throw falsch(tr("info: jede Zeile ist { name?, wert } mit Texten."));
      const name = ptext(x.name, 60);
      return name ? { name, wert } : { wert };
    });
  }
  return { ...(hinweis && { hinweis }), ...(info?.length && { info }) };
}

// ── Dialog, der den Werten folgt (fragen(p) des Plugins) ──
//
// fragen(p) liefert keine eigenen Felder, nur Überlagerungen der beschriebenen Parameter für genau diese Werte:
//   { hinweis?, verstecken?: [key], felder?: { key: { name?, min?, max?, schritt?, platzhalter? } },
//     optionen?: { key: { wert: { name?, hinweis?, gesperrt?, versteckt? } } }, info?: [{ name?, wert }] }
// So bleibt das Schema fest (der Plan prüft, was von den Werten abhängt), und der Dialog zeigt trotzdem nur, was gilt.

interface FeldUeber {
  name?: string;
  einheit?: "mm" | "°" | "×" | null; // null: ohne Einheit
  min?: number;
  max?: number;
  schritt?: number;
  platzhalter?: string;
}
interface OptionUeber {
  name?: string;
  hinweis?: string;
  gesperrt?: boolean;
  versteckt?: boolean;
}
export interface Ueberlagerung {
  hinweis?: string;
  verstecken: ReadonlySet<string>;
  felder: ReadonlyMap<string, FeldUeber>;
  optionen: ReadonlyMap<string, ReadonlyMap<string, OptionUeber>>;
  info: InfoZeile[];
}

function ueberlagerungLesen(art: string, roh: unknown, ps: readonly Param[]): Ueberlagerung {
  const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, fragen(p): ${grund}`);
  if (!istObjekt(roh)) throw falsch(tr("erwartet { hinweis, verstecken, felder, optionen, info }."));
  for (const k of Object.keys(roh)) if (!["hinweis", "verstecken", "felder", "optionen", "info"].includes(k)) throw falsch(tr`„${k.slice(0, 40)}“ kennt Formwerk nicht (hinweis, verstecken, felder, optionen, info).`);
  const param = (key: string, wozu: string): Param => {
    const d = ps.find((x) => x.key === key);
    if (!d) throw falsch(tr`${wozu}: „${key.slice(0, 40)}“ ist kein Parameter.`);
    return d;
  };
  if (roh.hinweis !== undefined && roh.hinweis !== null && typeof roh.hinweis !== "string") throw falsch(tr("hinweis ist ein Text."));
  const hinweis = ptext(roh.hinweis, 200);
  const verstecken = new Set<string>();
  if (roh.verstecken !== undefined && roh.verstecken !== null) {
    if (!Array.isArray(roh.verstecken) || roh.verstecken.length > BRUECKE_GRENZEN.parameter) throw falsch(tr("verstecken ist eine Liste von Parameter-Namen."));
    for (const k of roh.verstecken as unknown[]) {
      if (typeof k !== "string") throw falsch(tr("verstecken ist eine Liste von Parameter-Namen."));
      verstecken.add(param(k, "verstecken").key);
    }
  }
  const felder = new Map<string, FeldUeber>();
  if (roh.felder !== undefined && roh.felder !== null) {
    if (!istObjekt(roh.felder)) throw falsch(tr("felder ist { parameter: { name, min, max, schritt, platzhalter } }."));
    for (const key of Object.keys(roh.felder)) {
      const d = param(key, "felder");
      if (!istZahlParam(d)) throw falsch(tr`felder: „${key}“ ist kein Zahl-Parameter.`);
      const f = roh.felder[key];
      if (!istObjekt(f)) throw falsch(tr`felder.${key} ist { name, min, max, schritt, platzhalter }.`);
      const u: FeldUeber = {};
      for (const g of ["min", "max", "schritt"] as const) {
        if (f[g] === undefined) continue;
        if (!istZahl(f[g])) throw falsch(tr`felder.${key}.${g} ist eine Zahl.`);
        u[g] = f[g] as number;
      }
      if (u.schritt !== undefined && u.schritt <= 0) throw falsch(tr`felder.${key}.schritt ist größer als 0.`);
      if (u.min !== undefined && u.max !== undefined && u.min > u.max) throw falsch(tr`felder.${key}: min liegt über max.`);
      if (f.einheit !== undefined && f.einheit !== null && f.einheit !== "mm" && f.einheit !== "°" && f.einheit !== "×") throw falsch(tr`felder.${key}.einheit ist "mm", "°", "×" oder null.`);
      const name = ptext(f.name, 60);
      const platzhalter = ptext(f.platzhalter, 40);
      felder.set(key, { ...u, ...(name && { name }), ...(platzhalter && { platzhalter }), ...(f.einheit !== undefined && { einheit: f.einheit as FeldUeber["einheit"] }) });
    }
  }
  const optionen = new Map<string, Map<string, OptionUeber>>();
  if (roh.optionen !== undefined && roh.optionen !== null) {
    if (!istObjekt(roh.optionen)) throw falsch(tr("optionen ist { parameter: { wert: { name, hinweis, gesperrt, versteckt } } }."));
    for (const key of Object.keys(roh.optionen)) {
      const d = param(key, "optionen");
      const werte = d.typ === "wahl" ? d.optionen.map((o) => o.wert) : d.typ === "schalter" && d.taste ? ["true", "false"] : istZahlParam(d) && d.auswahl ? d.auswahl.map((s) => String(s.wert)) : null;
      if (!werte) throw falsch(tr`optionen: „${key}“ ist keine Wahl (und kein Schalter mit Taste, keine Zahl mit Auswahl).`);
      const je = roh.optionen[key];
      if (!istObjekt(je)) throw falsch(tr`optionen.${key} ist { wert: { name, hinweis, gesperrt, versteckt } }.`);
      const m = new Map<string, OptionUeber>();
      for (const wert of Object.keys(je)) {
        if (!werte.includes(wert)) throw falsch(tr`optionen.${key}: „${wert.slice(0, 40)}“ ist keiner der Werte.`);
        const o = je[wert];
        if (!istObjekt(o)) throw falsch(tr`optionen.${key}.${wert} ist { name, hinweis, gesperrt, versteckt }.`);
        for (const g of ["gesperrt", "versteckt"] as const) if (o[g] !== undefined && typeof o[g] !== "boolean") throw falsch(tr`optionen.${key}.${wert}.${g} ist ja (true) oder nein (false).`);
        const name = ptext(o.name, 60);
        const hinweis = ptext(o.hinweis, 200);
        m.set(wert, { ...(name && { name }), ...(hinweis && { hinweis }), ...(o.gesperrt === true && { gesperrt: true }), ...(o.versteckt === true && { versteckt: true }) });
      }
      optionen.set(key, m);
    }
  }
  const info = hinweisLesen(art, { info: roh.info } as unknown as Beschreibung).info ?? [];
  return { ...(hinweis && { hinweis }), verstecken, felder, optionen, info };
}

function fragenVon(ps: readonly Param[], fest: { hinweis?: string; info?: InfoZeile[] }, ueberFuer: (p: Parameter) => Ueberlagerung | null): (p: Parameter) => Fragen {
  return (p) => {
    const ueber = ueberFuer(p);
    const felder: Feld[] = [];
    const gruppen: WahlGruppe[] = [];
    for (const d of ps) {
      if (d.versteckt || ueber?.verstecken.has(d.key)) continue;
      const lage = { id: d.key, name: d.name, ort: d.ort, ...(d.abschnitt && d.ort === "seite" && { abschnitt: d.abschnitt }) };
      const w = p[d.key];
      const optionen = (liste: readonly WahlOption[], gewaehlt: string): WahlOption[] => {
        const je = ueber?.optionen.get(d.key);
        // Die gewählte Option bleibt immer sichtbar – sonst stünde die Gruppe ohne Wahl da
        return liste.flatMap((o) => {
          const u = je?.get(o.wert);
          if (u?.versteckt && o.wert !== gewaehlt) return [];
          return [{ ...o, ...(u?.name && { name: u.name }), ...(u?.hinweis && { hinweis: u.hinweis }), ...(u?.gesperrt && { gesperrt: true }), an: o.wert === gewaehlt }];
        });
      };
      if (istZahlParam(d)) {
        const u = ueber?.felder.get(d.key);
        const min = u?.min ?? d.min;
        const max = u?.max ?? d.max;
        const schritt = u?.schritt ?? d.schritt;
        const platzhalter = u?.platzhalter ?? d.platzhalter;
        const einheit = u?.einheit !== undefined ? u.einheit : d.typ === "zahl" || d.ohneEinheit ? null : EINHEIT[d.typ];
        felder.push({
          ...lage,
          ...(u?.name && { name: u.name }),
          art: d.regler ? "regler" : "zahl",
          ...(einheit && { einheit }),
          ...(min !== undefined && { min }),
          ...(max !== undefined && { max }),
          ...(schritt !== undefined && { schritt }),
          ...(platzhalter && { platzhalter }),
          ...(d.startwert && { startwert: d.start }),
          wert: typeof w === "number" ? w : d.start,
        });
        // Auswahl: dieselbe Id als Wahl – eine Option setzt die Zahl (antwortAnwenden wandelt den Text), an ist sie nur,
        // wenn die Zahl genau auf ihrem Wert steht
        if (d.auswahl) {
          const zahl = typeof w === "number" ? w : d.start;
          const gewaehlt = d.auswahl.find((s) => s.wert === zahl);
          const liste = optionen(
            d.auswahl.map((s) => ({ wert: String(s.wert), name: s.name, ...(s.hinweis && { hinweis: s.hinweis }) })),
            gewaehlt ? String(gewaehlt.wert) : "",
          );
          gruppen.push({ ...lage, ...(u?.name && { name: u.name }), optionen: liste, ...(d.taste && { taste: d.taste }), ...(liste.length > 4 && { kompakt: true }) });
        }
      } else if (d.typ === "schalter") {
        const an = typeof w === "boolean" ? w : d.start;
        if (d.taste)
          gruppen.push({
            ...lage,
            taste: d.taste,
            optionen: optionen(
              [
                { wert: "true", name: tr("an") },
                { wert: "false", name: tr("aus") },
              ],
              String(an),
            ),
          });
        else felder.push({ ...lage, art: "schalter", an });
      } else if (d.typ === "text") felder.push({ ...lage, art: "text", text: typeof w === "string" ? w : d.start });
      else {
        const liste = optionen(d.optionen, typeof w === "string" ? w : d.start);
        gruppen.push({ ...lage, optionen: liste, ...(d.taste && { taste: d.taste }), ...(liste.length > 4 && { kompakt: true }) });
      }
    }
    const hinweis = ueber?.hinweis ?? fest.hinweis;
    const info = [...(fest.info ?? []), ...(ueber?.info ?? [])];
    return { ...(hinweis && { hinweis }), felder, ...(gruppen.length > 0 && { gruppen }), ...(info.length > 0 && { info }) };
  };
}

// ── Maße, Kopplung ──

function masseLesen(art: string, roh: unknown, ps: readonly Param[]): BeliebigerErzeuger["masse"] {
  if (roh === undefined || roh === null) return undefined;
  const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, masse: ${grund}`);
  if (!istObjekt(roh)) throw falsch(tr("erwartet { x, y, z } mit je { param, faktor }."));
  const aus: Partial<Record<"x" | "y" | "z", MassAbbildung>> = {};
  for (const achse of Object.keys(roh)) {
    if (achse !== "x" && achse !== "y" && achse !== "z") throw falsch(tr`„${achse.slice(0, 20)}“ ist keine Achse (x, y, z).`);
    const m = roh[achse];
    if (!istObjekt(m) || typeof m.param !== "string") throw falsch(tr`${achse} braucht { param, faktor }.`);
    const ziel = ps.find((p) => p.key === m.param);
    if (!ziel || !istZahlParam(ziel)) throw falsch(tr`${achse}: „${m.param.slice(0, 40)}“ ist kein Zahl-Parameter.`);
    const faktor = m.faktor ?? 1;
    if (!istZahl(faktor) || faktor === 0) throw falsch(tr`${achse}: faktor muss eine Zahl ungleich 0 sein.`);
    if (m.schritt !== undefined && (!istZahl(m.schritt) || m.schritt <= 0)) throw falsch(tr`${achse}: schritt muss größer als 0 sein.`);
    aus[achse] = { param: ziel.key, faktor, ...(m.schritt !== undefined && { schritt: m.schritt as number }) };
  }
  return Object.keys(aus).length ? aus : undefined;
}

function kopplungLesen(art: string, roh: unknown, ps: readonly Param[]): BeliebigerErzeuger["kopplung"] {
  if (roh === undefined || roh === null) return undefined;
  const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, kopplung: ${grund}`);
  if (!istObjekt(roh)) throw falsch(tr("erwartet { wahl: { wert: { parameter: wert } } }."));
  const aus: Record<string, Record<string, Parameter>> = {};
  for (const gruppe of Object.keys(roh)) {
    const wahl = ps.find((p) => p.key === gruppe);
    const je = roh[gruppe];
    if (!wahl || wahl.typ !== "wahl") throw falsch(tr`„${gruppe.slice(0, 40)}“ ist keine Wahl.`);
    if (!istObjekt(je)) throw falsch(tr`${gruppe} braucht { wert: { parameter: wert } }.`);
    aus[gruppe] = {};
    for (const wert of Object.keys(je)) {
      const setzt = je[wert];
      if (!wahl.optionen.some((o) => o.wert === wert)) throw falsch(tr`${gruppe}: „${wert.slice(0, 40)}“ ist keiner der Werte.`);
      if (!istObjekt(setzt)) throw falsch(tr`${gruppe}.${wert} braucht { parameter: wert }.`);
      const satz: Parameter = {};
      for (const key of Object.keys(setzt)) {
        const ziel = ps.find((p) => p.key === key);
        if (!ziel || ziel.key === gruppe) throw falsch(tr`${gruppe}.${wert}: „${key.slice(0, 40)}“ ist kein anderer Parameter.`);
        const r = wertSchema(ziel).safeParse(setzt[key]);
        if (!r.success) throw falsch(`${gruppe}.${wert}.${key}: ${r.error.issues[0]?.message ?? tr("ungültig")}.`);
        satz[key] = r.data as Parameter[string];
      }
      aus[gruppe][wert] = satz;
    }
  }
  return Object.keys(aus).length ? aus : undefined;
}

// ── Katalog, Skript-Hilfe ──

const kamel = (s: string) => s.replace(/-+([a-z0-9])?/g, (_, z: string | undefined) => (z ?? "").toUpperCase());
/**
 * Befehls-Kennung zur Art im Register (Kennungen kennen keinen Bindestrich): „regal-kiste“ → „erzeuger.regalKiste“; im
 * Namensraum eines Plugins ein eigenes Segment – „kisten-bau--box“ → „erzeuger.kistenBau.box“.
 */
export const zellenBefehl = (art: string): string => {
  const i = art.indexOf("--");
  return i < 0 ? `erzeuger.${kamel(art)}` : `erzeuger.${kamel(art.slice(0, i))}.${kamel(art.slice(i + 2))}`;
};
/**
 * Befehls-Kennung eines Erzeugers aus einem Plugin: ein mitgeliefertes, das einen eingebauten Erzeuger ablöst, behält
 * dessen Kennung (ALT_ARTEN.befehl, z. B. „gridfinity.behaelter“) – Tasten, „zuletzt benutzt“, Rezepte und Skripte
 * finden ihn so weiter; sonst zellenBefehl.
 */
export function zellenBefehlFuer(plugin: { readonly id: string; readonly mitgeliefert?: boolean }, art: string): string {
  const a = zellenArt(plugin, art);
  const alt = plugin.mitgeliefert && Object.hasOwn(ALT_ARTEN, a) ? ALT_ARTEN[a] : undefined;
  return alt?.befehl && alt.id === plugin.id ? alt.befehl : zellenBefehl(a);
}

function katalogVon(b: Beschreibung, id: string, name: string): Befehl {
  const k = istObjekt(b.katalog) ? b.katalog : {};
  const such = Array.isArray(k.suchbegriffe) ? (k.suchbegriffe as unknown[]).map((s) => text(s, 40)?.toLowerCase()).filter((s): s is string => s !== undefined) : [];
  const symbol = text(k.symbol, 8);
  return {
    id,
    name,
    gruppe: "erzeuger",
    typ: "baustein",
    kategorie: k.kategorie === "grundkoerper" ? "grundkoerper" : "vorlagen",
    symbol: symbol ? [...symbol].slice(0, 2).join("") : "◇",
    suchbegriffe: [...new Set([name.toLowerCase(), ...such])].slice(0, 20),
    beschreibung: ptext(k.beschreibung, 200) ?? name,
  };
}

const vec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every(istZahl);

function beispieleLesen(art: string, roh: unknown): SkriptBeispiel[] {
  if (roh === undefined || roh === null) return [];
  const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, beispiele: ${grund}`);
  if (!Array.isArray(roh) || roh.length > BRUECKE_GRENZEN.beispiele) throw falsch(tr`erwartet eine Liste mit höchstens ${BRUECKE_GRENZEN.beispiele} Beispielen.`);
  return (roh as unknown[]).map((x, i): SkriptBeispiel => {
    const nr = tr`Beispiel ${i + 1}`;
    if (!istObjekt(x) || !Array.isArray(x.antworten) || x.antworten.length < 1 || x.antworten.length > BRUECKE_GRENZEN.antworten) throw falsch(tr`${nr} braucht antworten (Liste aus Texten wie "breite=40" und "fertig").`);
    const antworten = (x.antworten as unknown[]).map((a): SkriptAntwort => {
      if (istZahl(a)) return a;
      if (typeof a !== "string" || !a || a.length > 1000) throw falsch(tr`${nr}: jede Antwort ist ein Text oder eine Zahl.`);
      return a;
    });
    const ergebnis = text(x.ergebnis, 200);
    if (!ergebnis) throw falsch(tr`${nr} braucht ergebnis – in Worten, was entsteht.`);
    const bsp: SkriptBeispiel = { antworten, ergebnis };
    if (x.erwartet !== undefined) {
      const e = x.erwartet;
      if (!istObjekt(e)) throw falsch(tr`${nr}: erwartet ist { neu, volumen, min, max }.`);
      const erwartet: NonNullable<SkriptBeispiel["erwartet"]> = {};
      for (const f of ["neu", "volumen"] as const) {
        if (e[f] === undefined) continue;
        if (!istZahl(e[f]) || (e[f] as number) < 0 || (f === "neu" && !Number.isInteger(e[f]))) throw falsch(tr`${nr}: erwartet.${f} muss eine Zahl ab 0 sein.`);
        erwartet[f] = e[f] as number;
      }
      for (const f of ["min", "max"] as const) {
        if (e[f] === undefined) continue;
        const v = e[f];
        if (!vec3(v)) throw falsch(tr`${nr}: erwartet.${f} besteht aus drei Zahlen.`);
        erwartet[f] = [v[0], v[1], v[2]];
      }
      bsp.erwartet = erwartet;
    }
    return bsp;
  });
}

// Eigene Hilfe des Plugins für die Fernsteuerung: { ablauf?, hinweise? } – je eine kurze Liste von Texten
function hilfeLesen(art: string, roh: unknown): { ablauf?: string[]; hinweise?: string[] } {
  if (roh === undefined || roh === null) return {};
  const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${art}“, hilfe: ${grund}`);
  if (!istObjekt(roh)) throw falsch(tr("erwartet { ablauf, hinweise } mit Listen aus Texten."));
  const liste = (f: "ablauf" | "hinweise"): string[] | undefined => {
    const x = roh[f];
    if (x === undefined || x === null) return undefined;
    if (!Array.isArray(x) || x.length > BRUECKE_GRENZEN.hilfe || !x.every((t) => text(t, BRUECKE_GRENZEN.text) !== undefined)) throw falsch(tr`${f} ist eine Liste mit höchstens ${BRUECKE_GRENZEN.hilfe} Texten.`);
    return x.length ? (x as unknown[]).map((t) => ptext(t, BRUECKE_GRENZEN.text)!) : undefined;
  };
  const ablauf = liste("ablauf");
  const hinweise = liste("hinweise");
  return { ...(ablauf && { ablauf }), ...(hinweise && { hinweise }) };
}

function skriptVon(art: string, b: Beschreibung, ps: readonly Param[]): SkriptHilfe {
  const teile = ps.filter((p) => !p.versteckt).map((p) => {
    if (istZahlParam(p)) return `${p.key}=<${p.typ === "anzahl" ? tr("Anzahl") : p.typ === "zahl" ? tr("Zahl") : EINHEIT[p.typ]}>`;
    if (p.typ === "schalter") return `${p.key}=an|aus`;
    if (p.typ === "text") return `${p.key}=<Text>`;
    return `${p.key}=${p.optionen.map((o) => o.wert).join("|")}`.slice(0, 200);
  });
  const beispiele = beispieleLesen(art, b.beispiele);
  const hilfe = hilfeLesen(art, b.hilfe);
  return {
    ablauf: hilfe.ablauf ?? [teile.length ? tr`${teile.join(", ")} ändern; fertig übernimmt` : tr("fertig übernimmt")],
    hinweise: [...(hilfe.hinweise ?? []), tr("Erzeuger aus einem Plugin. Parameter ändern (Umschalt+E) baut ihn neu; Esc verwirft die Vorschau.")],
    beispiele,
    ...(beispiele.length === 0 && { ohneBeispiel: tr("Das Plugin liefert kein Beispiel.") }),
  };
}

function tasteFrei(taste: string, befehl: string): boolean {
  try {
    tasteAnmelden(taste, befehl)();
    return true;
  } catch {
    return false;
  }
}

// ── Die Brücke ──

/** Ein Erzeuger des Plugins als ErzeugerDef samt Katalogeintrag und Skript-Hilfe. Wirft PluginFehler bei falscher Beschreibung. */
export function zellenErzeuger(zelle: ZellenSeite, b: Beschreibung): ZellenErzeuger {
  if (!istObjekt(b) || typeof b.art !== "string" || !ART.test(b.art)) throw new PluginFehler(ART_REGEL);
  // `eigene`: so nennt das Plugin die Art (Rufe in die Zelle, Meldungen an Autoren); `art`: so steht sie im Register
  const eigene = b.art;
  const art = zellenArt(zelle.plugin, eigene);
  // Arten der ausgezogenen Erzeuger gehören ihrem mitgelieferten Plugin (alte Projekte tragen sie ohne Plugin-Angabe)
  const befehlId = zellenBefehlFuer(zelle.plugin, eigene);
  if (befehlId.length > BEFEHL_MAX) throw new PluginFehler(tr`Erzeuger „${eigene}“: Plugin-Kennung und Art ergeben einen zu langen Befehl (${befehlId}, höchstens ${BEFEHL_MAX} Zeichen).`);
  if (!Number.isInteger(b.version) || b.version < 1) throw new PluginFehler(tr`Erzeuger „${eigene}“: version muss eine ganze Zahl ab 1 sein.`);
  const name = ptext(b.name, 60);
  if (!name) throw new PluginFehler(tr`Erzeuger „${eigene}“: name fehlt.`);
  if (!istObjekt(b.parameter)) throw new PluginFehler(tr`Erzeuger „${eigene}“: parameter fehlt.`);
  const ps = parameterLesen(eigene, b.parameter);
  // Fehlt einem gespeicherten Objekt ein Schlüssel (das Plugin hat seither einen Parameter ergänzt), gilt sein Startwert –
  // sonst wäre das Objekt nur lesbar (formwerk.d.ts: „Neue Parameter mit Startwert ergänzen“)
  const schema = z.object(Object.fromEntries(ps.map((p) => [p.key, wertSchema(p).default(p.start as never)]))) as unknown as z.ZodType<Parameter>;
  const start: Parameter = Object.fromEntries(ps.map((p) => [p.key, p.start]));
  const masse = masseLesen(eigene, b.masse, ps);
  const kopplung = kopplungLesen(eigene, b.kopplung, ps);
  const mitPlan = istObjekt(b.hat) && b.hat.plan === true;
  const mitFragen = istObjekt(b.hat) && b.hat.fragen === true;
  const mitNormalisieren = istObjekt(b.hat) && b.hat.normalisieren === true;
  const stufen = b.stufen === true;
  const katalog = katalogVon(b, befehlId, name);
  const fest = hinweisLesen(eigene, b);
  tastenPruefen(eigene, ps, stufen);

  if (stufen && ps.length === 0) throw new PluginFehler(tr`Erzeuger „${eigene}“: stufen braucht mindestens einen Parameter (V und Enter auf einem Umriss rechnen über ihn neu).`);
  if (stufen && ps.some((d) => d.key === "vorschau")) throw new PluginFehler(tr`Erzeuger „${eigene}“: der Parameter „vorschau“ ist mit stufen vergeben (Gruppe „Vorschau“, Taste V).`);

  // Überlagerungen aus fragen(p), je Wertesatz – der Rahmen fragt den Dialog erst, wenn der Plan dazu steht (ablauf.ts
  // erzeugerLauf); ein älterer Plan, der später ankommt, verdrängt so nichts Falsches. Für Werte ohne Plan (ein Objekt
  // der Szene in den Eigenschaften) holt die Brücke die Überlagerung im Hintergrund nach (fragen-Ruf der Zelle).
  // Zuletzt benutzt bleibt (LRU beim Lesen), höchstens UEBER_MAX Einträge und UEBER_BYTES geschätzte Bytes je Erzeuger.
  // Was zuletzt geholt wurde, holt die Brücke eine Weile nicht wieder – bei mehr Objekten, als der Speicher hält,
  // liefe sonst eine Schleife aus Nachladen und Neuzeichnen
  const ueberlagerungen = new Map<string, { u: Ueberlagerung | null; bytes: number }>();
  let ueberBytes = 0;
  const geholt = new Map<string, number>(); // Schlüssel → Zeit des letzten fragen-Rufs
  const merkenUnter = (k: string, u: Ueberlagerung | null, bytes = 0) => {
    const alt = ueberlagerungen.get(k);
    if (alt) ueberBytes -= alt.bytes;
    ueberlagerungen.delete(k);
    ueberlagerungen.set(k, { u, bytes: bytes + k.length * 2 });
    ueberBytes += bytes + k.length * 2;
    while (ueberlagerungen.size > UEBER_MAX || (ueberBytes > UEBER_BYTES && ueberlagerungen.size > 1)) {
      const [erster, e] = ueberlagerungen.entries().next().value!;
      ueberlagerungen.delete(erster);
      ueberBytes -= e.bytes;
    }
  };
  const groesse = (roh: unknown) => {
    try {
      return JSON.stringify(roh)?.length ?? 0;
    } catch {
      return 0;
    }
  };
  // Der Schlüssel trägt den Code-Stand: nach einem Code-Tausch gilt keine Überlagerung des alten Codes mehr
  const schluesselVon = (p: Parameter, stand = zelle.codeStand ?? 0) => `${stand}|${JSON.stringify(p)}`;
  const unterwegs = new Set<string>();
  const lesenUndMerken = (k: string, roh: unknown) => {
    let u: Ueberlagerung | null = null;
    try {
      u = roh === null || roh === undefined ? null : ueberlagerungLesen(eigene, roh, ps);
    } catch (e) {
      konsoleSchreiben(zelle.plugin.id, { art: "plan", text: (e as Error).message });
    }
    merkenUnter(k, u, groesse(roh));
  };
  const nachladen = (p: Parameter, k: string) => {
    if (!mitFragen || !zelle.fragen || unterwegs.has(k) || unterwegs.size >= 8) return;
    const jetzt = Date.now();
    if (jetzt - (geholt.get(k) ?? -Infinity) < NACHLADEN_PAUSE_MS) return;
    geholt.delete(k);
    geholt.set(k, jetzt);
    while (geholt.size > 4 * UEBER_MAX) geholt.delete(geholt.keys().next().value!);
    unterwegs.add(k);
    void zelle
      .fragen(eigene, { ...p })
      .then(
        (roh) => lesenUndMerken(k, roh),
        () => merkenUnter(k, null), // Grund in der Konsole (Zelle); kein neuer Versuch für diese Werte
      )
      .finally(() => {
        unterwegs.delete(k);
        zellenFragenStand.value++;
      });
  };
  const ueberFuer = (p: Parameter): Ueberlagerung | null => {
    void zellenFragenStand.value; // Leser zeichnen neu, wenn eine nachgeladene Überlagerung ankommt
    const k = schluesselVon(p);
    const e = ueberlagerungen.get(k);
    if (e) {
      ueberlagerungen.delete(k); // zuletzt benutzt ans Ende
      ueberlagerungen.set(k, e);
      return e.u;
    }
    nachladen(p, k);
    return null;
  };

  // Ein Bau in der Zelle: Stufe, Teil-Cache (Schlüssel im Namensraum dieses Erzeugers), Fortschritt in der Meldungszeile
  // (erst nach 0,4 s, damit schnelle Vorschauen nicht flackern). o.belegen bekommt nur die eigenen Ergebnisse:
  // Zwischenstände gibt der Vermittler selbst frei, geliehene Körper gehören dem Cache.
  async function zellenBau(kern: KernV2, plan: ZellPlan, o: BauOptionen, stufe: "umriss" | "voll"): Promise<BauErgebnis> {
    // Je Bau: der Code-Stand gehört in den Schlüssel – nach einem Code-Tausch baut der neue Code seine Teile neu
    const praefix = `zelle:${zelle.plugin.id}:${zelle.codeStand ?? 0}:${eigene}|`;
    const cache: TeilCache = { werkzeug: (w) => o.cache.werkzeug(w), teil: (sch, bau) => o.cache.teil(praefix + sch, bau) };
    const seit = Date.now();
    let gezeigt: { text: string } | null = null;
    const fortschritt = (anteil: number, t?: string) => {
      if (o.signal.aborted || Date.now() - seit < 400 || anteil >= 1) return;
      gezeigt = { text: `${name}: ${Math.round(anteil * 100)} %${t ? ` – ${t}` : ""}` };
      meldung.value = { ...gezeigt, art: "info", fluechtig: true };
    };
    try {
      const bau = await zelle.bauen(eigene, plan.roh, { kern, signal: o.signal, stufe, cache, fortschritt });
      const teile = bau.teile.map((t): TeilErgebnis => {
        if (!t.geliehen) o.belegen(t.handle);
        return { rolle: t.rolle, name: trPlugin(t.name), handle: t.handle, anordnung: t.anordnung ?? [...EINS], druckbar: t.druckbar ?? true, ...(t.druckOben && { druckOben: t.druckOben }) };
      });
      return { teile, info: infoUebersetzt(bau.info), hinweise: bau.hinweise?.map(trPlugin) };
    } finally {
      const m = meldung.peek();
      if (gezeigt && m?.fluechtig && m.text === (gezeigt as { text: string }).text) meldung.value = null;
    }
  }

  const basis: ErzeugerDef<Parameter, ZellPlan> = {
    art,
    version: b.version,
    befehl: katalog.id,
    name,
    schema,
    vorgaben: () => ({ ...start }),
    fragen: fragenVon(ps, fest, ueberFuer),
    plugin: { id: zelle.plugin.id, name: zelle.plugin.name, ...(zelle.plugin.version && { version: zelle.plugin.version }) },
    ...(masse && { masse }),
    ...(kopplung && { kopplung }),
    ...(b.mehrteilVorschau === true && { mehrteilVorschau: true }),
    // normalisieren(p) der Zelle: sie liefert die geänderten Werte (oder alle); nur bekannte Schlüssel, geprüft
    // mit dem Schema. Nichts geändert → dasselbe Objekt (ablauf.ts planen, die Stufen-Hülle erkennt Wertesätze daran).
    ...(mitNormalisieren &&
      zelle.normalisieren && {
        async normalisieren(p: Parameter): Promise<Parameter> {
          const roh = await zelle.normalisieren!(eigene, { ...p });
          if (roh === null || roh === undefined) return p;
          const falsch = (grund: string) => new PluginFehler(tr`Erzeuger „${eigene}“, normalisieren(p): ${grund}`);
          if (!istObjekt(roh)) throw falsch(tr("erwartet die geänderten Werte als { parameter: wert }."));
          for (const k of Object.keys(roh)) if (!ps.some((x) => x.key === k)) throw falsch(tr`„${k.slice(0, 40)}“ ist kein Parameter.`);
          const r = schema.safeParse({ ...p, ...roh });
          if (!r.success) {
            const i = r.error.issues[0];
            throw Object.assign(falsch(`${i?.path.length ? `${i.path.join(".")}: ` : ""}${i?.message ?? tr("ungültige Werte")}`), { ...(typeof i?.path[0] === "string" && { feld: i.path[0] }) });
          }
          return gleicheWerte(r.data, p) ? p : r.data;
        },
      }),
    async plan(p) {
      if (!mitPlan && !mitFragen) return { ok: true, plan: { roh: { ...p }, vorschau: "voll" } };
      const stand = zelle.codeStand ?? 0; // vor dem Ruf: kommt der Plan nach einem Code-Tausch an, gilt er dem alten Code
      try {
        const r = await zelle.plan(eigene, { ...p });
        let u: Ueberlagerung | null = null;
        if (r.fragen !== undefined) {
          try {
            u = ueberlagerungLesen(eigene, r.fragen, ps);
          } catch (e) {
            konsoleSchreiben(zelle.plugin.id, { art: "plan", text: (e as Error).message });
            throw e;
          }
        }
        merkenUnter(schluesselVon(p, stand), u, groesse(r.fragen));
        return { ok: true, plan: { roh: mitPlan ? r.plan : { ...p }, vorschau: r.vorschau }, ...(r.info.length > 0 && { info: infoUebersetzt(r.info) }), ...(r.hinweise.length > 0 && { hinweise: r.hinweise.map(trPlugin) }) };
      } catch (e) {
        if (!(e instanceof PluginFehler)) throw e;
        // Ohne Plan kein fragen(p) im selben Ruf: den Dialog für diese Werte einzeln holen – scheitert schon der Startplan,
        // zeigt der Rahmen sonst den festen Dialog (Schublade-Werte landeten in nx/ny)
        if (mitFragen && zelle.fragen && !ueberlagerungen.has(schluesselVon(p, stand))) {
          try {
            lesenUndMerken(schluesselVon(p, stand), await zelle.fragen(eigene, { ...p }));
          } catch {}
        }
        return { ok: false, fehler: e.message, ...(e.feld !== undefined && ps.some((x) => x.key === e.feld) && { feld: e.feld }) };
      }
    },
    bauen: (kern, plan, o) => zellenBau(kern, plan, o, "voll"),
  };
  const taste = text(b.taste, 32);
  const skript = skriptVon(eigene, b, ps);
  // Stufen (erzeuger/stufen.ts): im Budget nativ voll, sonst nur der Umriss (stufe "umriss") bis V; Enter baut voll
  if (stufen) {
    const g = vorschauGesteuert(basis, { imBudget: (pl) => pl.vorschau !== "umriss", umriss: (kern, pl, o) => zellenBau(kern, pl, o, "umriss") });
    return { def: g.def as unknown as BeliebigerErzeuger, ausfuehrung: g.ausfuehrung, katalog, skript, ...(taste && { taste }) };
  }
  const def = basis as unknown as BeliebigerErzeuger;
  return { def, ausfuehrung: erzeugerAusfuehrung(def), katalog, skript, ...(taste && { taste }) };
}

// Gruppentasten prüfen wie der Rahmen (doppelt, reserviert, Zahleneingabe; mit Stufen ist V die Vorschau) – ein
// Konflikt fiele sonst erst mitten im Dialog auf
function tastenPruefen(art: string, ps: readonly Param[], stufen: boolean): void {
  const gruppen: WahlGruppe[] = ps.flatMap((d) => ("taste" in d && d.taste ? [{ id: d.key, name: d.name, taste: d.taste, optionen: [] }] : []));
  if (!gruppen.length) return;
  if (stufen) gruppen.push(vorschauGruppe());
  try {
    anforderungsTasten({ gruppen, felder: ps.some(istZahlParam) ? [{ name: tr("Zahl") }] : [] });
  } catch (e) {
    throw new PluginFehler(tr`Erzeuger „${art}“: ${(e as Error).message}.`);
  }
}

/**
 * Meldet alle Erzeuger einer laufenden Zelle beim Kern an (plugins/anmeldung.ts) – das Ergebnis meldet sie wieder ab.
 * Eine Standardtaste, die schon vergeben ist, fällt weg (der Befehl bleibt über Suche und Leiste erreichbar).
 */
export async function zellenPluginAnmelden(zelle: ZellenSeite): Promise<Abmelden> {
  const teile = (await zelle.beschreibungen()).map((b) => zellenErzeuger(zelle, b));
  // Fremde Plugins: ihr Name ist Suchbegriff; heißt ein Erzeuger wie ein schon angemeldeter Befehl (die „Kopie zum
  // Ändern“ heißt wie das Original), steht der Plugin-Name dahinter – im Katalog nie zweimal dasselbe. Mitgelieferte
  // behalten ihren Namen, gleich in welcher Reihenfolge geladen wird (sonst hieße das Original „Vase · Vase“).
  if (!zelle.plugin.mitgeliefert)
    for (const t of teile) {
      t.katalog.suchbegriffe = [...new Set([...t.katalog.suchbegriffe, zelle.plugin.name.toLowerCase()])].slice(0, 20);
      if (alleBefehle().some((x) => x.name === t.katalog.name && x.id !== t.katalog.id)) t.katalog.name = `${t.katalog.name} · ${zelle.plugin.name}`;
    }
  return registriere({
    id: zelle.plugin.id,
    name: zelle.plugin.name,
    erzeuger: teile.map((t) => t.def),
    befehle: teile.map((t) => ({
      katalog: t.katalog,
      ausfuehrung: t.ausfuehrung,
      skript: t.skript,
      ...(t.taste && tasteFrei(t.taste, t.katalog.id) && { taste: t.taste }),
    })),
  });
}
