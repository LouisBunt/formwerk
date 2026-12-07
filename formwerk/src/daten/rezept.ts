// Rezepte: ein gespeicherter, parametrierter Stapel – Projektdaten, additiv im Projektformat 3
// (`Projekt.rezepte`, höchstens 100, je höchstens 256 KB JSON). Eigenes Modul, damit schema.ts es einbinden kann, ohne
// dass es schema.ts braucht. Die Schritte sind hier nur grob geprüft (genau eine Art je Schritt): Zahlen dürfen
// "${ausdruck}" sein, darum prüft erst das Auswerten (rezepte/auswerten.ts) jeden Schritt gegen StapelSchritt.
// Offen (looseObject): Felder einer neueren Formwerk-Version bleiben erhalten und werden bitgleich zurückgeschrieben.

import { z } from "zod";
import { tr } from "../sprache/sprache.ts";

const zahl = z.number().finite();
const utf8 = new TextEncoder();

export const REZEPT_GRENZEN = Object.freeze({
  rezepte: 100, // je Projekt
  bytes: 256 * 1024, // JSON je Rezept
  regalDateien: 500, // im Nutzerordner
  name: 80,
  parameter: 30,
  schritte: 200,
  // Je Ergebnis ein Körper plus eine Lage (16 Zahlen): ein paar KB im Rezept, das 256-KB-Limit bleibt die harte Kappe.
  // 20 war nur ein Bauchwert; eine Cosplay-Figur hat 29 Teile, ein Rezept „Louis“ soll sie ganz halten. 64 lässt Luft
  // und bleibt weit unter dem, was Abspielen, Verlauf und Szenenbaum je Rezept sinnvoll tragen.
  ergebnis: 64,
  text: 120,
  tiefe: 32, // Verschachtelung je Schritt (der Schritt selbst ist Ebene 1)
});

export const REZEPT_VERSION = 1;
// Reserviert: so heißen Felder im Erzeuger-Teil (erzeuger.parameter), die kein Rezept-Parameter sein dürfen
export const RESERVIERTE_PARAMETER: readonly string[] = Object.freeze(["rezept", "ergebnis", "lage"]);
// Name eines Rezept-Parameters: Buchstaben (a–z, A–Z), Ziffern und _, der erste ein Buchstabe – „innenbreite“, „lochD“,
// „Wand_2“. Groß und klein sind verschiedene Namen; keine Umlaute, Bindestriche oder Leerzeichen (der Name steht in
// Ausdrücken: ${lochD/2}). Früher nur Kleinbuchstaben – ältere Projekte bleiben gültig.
export const PARAMETER_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
export const PARAMETER_NAME_REGEL = tr("Buchstaben (a–z, A–Z), Ziffern und _, der erste ein Buchstabe, höchstens 40 Zeichen – z. B. „innenbreite“ oder „lochD“");
export const EINHEITEN = ["mm", "°", "×", ""] as const;

export const RezeptParameter = z
  .looseObject({
    name: z
      .string()
      .min(1)
      .max(40, { error: (i) => tr`Parametername „${String(i.input).slice(0, 20)}…“ ist zu lang – erlaubt sind ${PARAMETER_NAME_REGEL}` })
      .regex(PARAMETER_NAME, { error: (i) => tr`Parametername „${String(i.input).slice(0, 40)}“ ungültig – erlaubt sind ${PARAMETER_NAME_REGEL}` })
      .refine((n) => !RESERVIERTE_PARAMETER.includes(n.toLowerCase()), tr("Name ist reserviert")),
    wert: zahl,
    einheit: z.enum(EINHEITEN).optional(),
    min: zahl.optional(),
    max: zahl.optional(),
    schritt: zahl.positive().optional(),
    text: z.string().max(REZEPT_GRENZEN.text).optional(),
  })
  .superRefine((p, ctx) => {
    if (p.min !== undefined && p.max !== undefined && p.min > p.max) ctx.addIssue({ code: "custom", message: tr("min liegt über max"), path: ["min"] });
    if (p.min !== undefined && p.wert < p.min) ctx.addIssue({ code: "custom", message: tr`wert ${p.wert} liegt unter min ${p.min}`, path: ["wert"] });
    if (p.max !== undefined && p.wert > p.max) ctx.addIssue({ code: "custom", message: tr`wert ${p.wert} liegt über max ${p.max}`, path: ["wert"] });
  });
export type RezeptParameter = z.infer<typeof RezeptParameter>;

export const SCHRITT_ARTEN = ["befehl", "objekt", "erzeuger", "setzen", "pruefe"] as const;
// Wie tief ist ein JSON-Wert verschachtelt (iterativ, ohne Stack-Überlauf)? Ein Objekt oder Array allein ist Ebene 1.
export function jsonTiefe(x: unknown, grenze = Infinity): number {
  let max = 0;
  const offen: [unknown, number][] = [[x, 1]];
  while (offen.length) {
    const [y, t] = offen.pop()!;
    if (!y || typeof y !== "object") continue;
    if (t > max) max = t;
    if (max > grenze) break;
    for (const v of Array.isArray(y) ? y : Object.values(y)) if (v && typeof v === "object") offen.push([v, t + 1]);
  }
  return max;
}
export const RezeptSchritt = z
  .record(z.string(), z.unknown())
  .refine((s) => SCHRITT_ARTEN.filter((a) => Object.hasOwn(s, a)).length === 1, tr`Schritt braucht genau eins von: ${SCHRITT_ARTEN.join(", ")}`)
  .refine((s) => jsonTiefe(s, REZEPT_GRENZEN.tiefe) <= REZEPT_GRENZEN.tiefe, tr`Schritt zu tief verschachtelt (höchstens ${REZEPT_GRENZEN.tiefe} Ebenen)`);
export type RezeptSchritt = z.infer<typeof RezeptSchritt>;

const Matrix = z.array(zahl).length(16);
// „$halter“ – Alias eines Ergebnisobjekts (wie ALIAS_MUSTER der Fernsteuerung)
// Auch mit Satzteil („$figur.unterarm-links“): so erreicht ein Erzeuger mit vielen Teilen jedes Teil einzeln
export const ERGEBNIS_ALIAS = /^\$[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)?$/;

export const Rezept = z
  .looseObject({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(REZEPT_GRENZEN.name),
    version: z.number().int().positive(), // diese Version kennt 1; höhere sind nur lesbar (rezeptLesbar)
    parameter: z.array(RezeptParameter).max(REZEPT_GRENZEN.parameter),
    schritte: z.array(RezeptSchritt).min(1).max(REZEPT_GRENZEN.schritte),
    ergebnis: z.array(z.string().regex(ERGEBNIS_ALIAS, tr("Alias wie „$halter“"))).min(1).max(REZEPT_GRENZEN.ergebnis),
    lage: z.array(Matrix).max(REZEPT_GRENZEN.ergebnis).optional(),
    quelle: z.looseObject({ client: z.string().max(100), datum: z.iso.datetime() }),
  })
  .superRefine((r, ctx) => {
    const namen = r.parameter.map((p) => p.name);
    if (new Set(namen).size !== namen.length) ctx.addIssue({ code: "custom", message: tr("Parametername doppelt"), path: ["parameter"] });
    if (new Set(r.ergebnis).size !== r.ergebnis.length) ctx.addIssue({ code: "custom", message: tr("Ergebnis-Alias doppelt"), path: ["ergebnis"] });
    if (utf8.encode(JSON.stringify(r)).length > REZEPT_GRENZEN.bytes) ctx.addIssue({ code: "custom", message: tr`Rezept über ${REZEPT_GRENZEN.bytes / 1024} KB`, path: [] });
  });
export type Rezept = z.infer<typeof Rezept>;

// Diese Version kann ein Rezept dieser Version abspielen und ändern? (Höhere Versionen: nur lesen, bitgleich zurück.)
export const rezeptLesbar = (r: Pick<Rezept, "version">): boolean => r.version <= REZEPT_VERSION;

// Startwerte der Parameter als Name → Wert
export const startWerte = (r: Pick<Rezept, "parameter">): Record<string, number> => Object.fromEntries(r.parameter.map((p) => [p.name, p.wert]));
