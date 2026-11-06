// F03 Drehknopf-Fabrik – Befehle (entwurf/funktionen/F03 Endfassung §2, Plan „Ideen 1–10“ §4.4 W3-6, §1.3 Nr. 1/12/15):
// - „Drehknopf“ (bauteile.drehknopf, Taste k, Gruppe Erzeuger): Erzeuger über G1 – Vorlagen, Wellen D6/T18/T24/gemessen,
//   Rippen, Zeiger, Tasche, Lage eingebacken, Serie (N Teile mit EINEM gemeinsamen Handle, ein Satz, ein Schritt).
//   Bearbeiten: Knopf wählen, K (Einstieg a), Umschalt+E oder Fern erzeuger.setzen – die ganze Serie rechnet mit.
//   Seit F13 (0.8.6) ohne Wellenprobe: Basis = Zugabe + Sitz (Parameter mit Startwert).
// Katalog-Einträge, Taste und Anmelden in start.tsx macht der Integrator (DREHKNOPF_KATALOG, drehknopfAnmelden).

import { ausfuehrungSetzen, type Befehl, befehl, skriptSetzen } from "../../befehle/register.ts";
import type { SkriptHilfe } from "../../fern/protokoll.ts";
import type { Handle, KernV2, Vec3 } from "../../kern2/protokoll.ts";
import { knopfBauen } from "../../werkzeuge/drehknopf.ts";
import { type KnopfPlan, textZahl } from "../../werkzeuge/knopfplan.ts";
import { verschiebung } from "../../werkzeuge/mathe.ts";
import { erzeugerAusfuehrung } from "../ablauf.ts";
import { erzeugerAnmelden, erzeugerDef } from "../registry.ts";
import type { BauErgebnis, BauOptionen, BeliebigerErzeuger, ErzeugerDef } from "../typen.ts";
import { DREHKNOPF_VERSION, type DrehknopfParameter, drehknopfFragen, drehknopfMigrieren, drehknopfPlanen, DrehknopfSchema, drehknopfVorgaben } from "./parameter.ts";

export const DREHKNOPF_ART = "drehknopf";
export const DREHKNOPF_BEFEHL = "bauteile.drehknopf";
const DRUCK_OBEN: Vec3 = [0, 0, 1]; // gebaut in Drucklage (Lage eingebacken)
const mm = textZahl;

export const DREHKNOPF_KATALOG: Befehl = {
  typ: "baustein",
  kategorie: "vorlagen",
  id: DREHKNOPF_BEFEHL,
  name: "Drehknopf",
  suchbegriffe: ["drehknopf", "knopf", "knob", "poti", "potentiometer", "encoder", "regler", "rändel", "eurorack knopf", "pedal knopf"],
  gruppe: "erzeuger",
  symbol: "◉",
  beschreibung: "Knöpfe für Potis und Encoder (D 6, Rändel 18/24, gemessen): Rippen, Zeiger, Mutter-Tasche – in Drucklage, auch als Serie",
};

// ── Bauen ────────────────────────────────────────────────────────────────────────────────────────────────────

// Serienorte mittig um den Ursprung: Ort i → Verschiebung
export function serienAnordnung(orte: readonly (readonly [number, number])[]): Vec3[] {
  const xs = orte.map((o) => o[0]), ys = orte.map((o) => o[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return orte.map(([x, y]) => [x - cx, y - cy, 0]);
}

// Volumen statt Gewicht (F13 §D2): „1,6 cm³“ je Knopf
async function volumenInfo(kern: KernV2, h: Handle, o: BauOptionen) {
  const i = await kern.anfrage("info", { handle: h }, { signal: o.signal });
  return { name: "Volumen", wert: `${mm(Math.round(i.volumen / 100) / 10)} cm³ je Knopf (${mm(i.volumen)} mm³)` };
}

export async function drehknopfBauen(kern: KernV2, plan: KnopfPlan, o: BauOptionen): Promise<BauErgebnis> {
  const handle = await knopfBauen(kern, plan, { signal: o.signal, cache: o.cache, belegen: o.belegen });
  const orte = serienAnordnung(plan.serienOrte);
  const teile = orte.map((d, i) => ({ rolle: `knopf-${i + 1}`, name: "Drehknopf", handle, anordnung: verschiebung(d), druckOben: [...DRUCK_OBEN] as Vec3, druckbar: true }));
  const info = [await volumenInfo(kern, handle, o)];
  return { teile, info, hinweise: plan.parameter.anzahl > 1 ? [`Drehknopf-Serie (${plan.parameter.anzahl}): ein gemeinsamer Körper, Bearbeiten ändert alle`] : [] };
}

export const DREHKNOPF: ErzeugerDef<DrehknopfParameter, KnopfPlan> = {
  art: DREHKNOPF_ART,
  version: DREHKNOPF_VERSION,
  befehl: DREHKNOPF_BEFEHL,
  name: "Drehknopf",
  schema: DrehknopfSchema,
  // F13 A5: Breite und Tiefe sind der Durchmesser (gekoppelt), Höhe die Höhe
  masse: { x: { param: "durchmesser", faktor: 1 }, y: { param: "durchmesser", faktor: 1 }, z: { param: "hoehe", faktor: 1 } },
  vorgaben: drehknopfVorgaben,
  migrieren: drehknopfMigrieren,
  plan: drehknopfPlanen,
  bauen: drehknopfBauen,
  fragen: drehknopfFragen,
  mehrteilVorschau: true, // Serie: N Vorschaukörper mit demselben Handle (G4), beim Bearbeiten Originale ausgeblendet
};

// ── Skript-Hilfe (§1.3 Nr. 6: ≥ 2 Beispiele, jedes ein Test in drehknopf-test.ts) ────────────────────────────

// Unabhängiges Orakel (Startwerte): glatter Knopf Ø15, oben flach → Kopf unten, H 16 (kein Raster), D 6 mit Zugabe 0,2:
// Loch 6,2 / Fläche 4,7, T = 10 − 1 = 9, Einführfase 0,5, Schlüssel ab z_k = 9 − 7 + 0,2 = 2,2 mit 45°.
// V = π·7,5²·16 − (π r² T − [A_seg·(T − z_k − r) + ⅔(r² − h²)^{3/2}]) − Fasenrest (Kegelstumpf − Zylinder über 0,5).
function glatterKnopfVolumen(): number {
  const R = 7.5, H = 16, r = 6.2 / 2, h = 4.7 - r, T = 9, zk = 2.2;
  const seg = r * r * Math.acos(h / r) - h * Math.sqrt(r * r - h * h);
  const schluessel = seg * (T - zk - r) + (2 / 3) * (r * r - h * h) ** 1.5;
  const fase = (Math.PI * 0.5 / 3) * ((r + 0.5) ** 2 + (r + 0.5) * r + r * r) - Math.PI * r * r * 0.5;
  return Math.PI * R * R * H - (Math.PI * r * r * T - schluessel) - fase;
}
export const DREHKNOPF_SKRIPT: SkriptHilfe = {
  ablauf: [
    "Eine Frage in Schleife: \"Ø H\" (z. B. \"12 16\"), Optionen \"vorlage=m|s|l|pedal|frei\", \"welle=d6|t18|t24|gemessen\", \"griff=glatt|rippen\", \"zeiger=oben|schuerze|keiner\", \"oben=flach|fase|rund\", \"schuerze=keine|fase\", \"tasche=keine|rogan|m7|frei\", \"lage=auto|fuss|kopf\"; Felder \"passung=0,1\", \"zugabe=0,2\", \"rillenTiefe=0,5\", \"zeigerBreite=0,9\", \"kerbenTiefe=0,8\", \"zeigerwinkel=90\", \"anzahl=8\", \"serienAbstand=5\", \"rippen=18\" …; \"fertig\" legt an",
  ],
  hinweise: [
    "Mit genau einem gewählten Drehknopf bearbeitet der Befehl ihn (die ganze Serie rechnet mit); ohne Dialog: erzeuger.setzen.",
    "Lochmaß = Nenn + Basis + Passung; Basis = Zugabe (Startwert 0,2) + Sitz der Welle (Rändel −0,3).",
    "Serie: N Körper mit EINEM gemeinsamen Körper-Handle, ein Verlaufsschritt; mittig um den Ursprung (Spalten ⌈√(1,2·N)⌉).",
    "Analytische Beispiele gelten für die Startwerte.",
  ],
  beispiele: [
    { antworten: ["12 16", "fertig"], ergebnis: "Drehknopf Eurorack M: Ø12, Schürze Ø14,5, 18 Rippen, Kerbe oben, H 16, Fuß unten", erwartet: { neu: 1, min: [-7.25, -7.25, 0], max: [7.25, 7.25, 16] } },
    { antworten: ["anzahl=8", "fertig"], ergebnis: "Serie aus 8 Knöpfen Eurorack M im Raster 4 × 2 (Abstand 5 mm), mittig um den Ursprung", erwartet: { neu: 8, min: [-36.5, -17, 0], max: [36.5, 17, 16] } },
    { antworten: ["griff=glatt", "zeiger=keiner", "oben=flach", "schuerze=keine", "15 16", "fertig"], ergebnis: "Glatter Knopf Ø15 × 16, D 6, Kopf unten (flacher Bohrungsboden nach oben offen)", erwartet: { neu: 1, volumen: glatterKnopfVolumen(), min: [-7.5, -7.5, 0], max: [7.5, 7.5, 16] } },
  ],
};

// ── Anmelden ─────────────────────────────────────────────────────────────────────────────────────────────────

let angemeldet = false;
// Einmal nach katalogAnmelden (DREHKNOPF_KATALOG muss stehen)
export function drehknopfAnmelden(): void {
  if (angemeldet) return;
  if (!befehl(DREHKNOPF_BEFEHL)) throw new Error(`Befehl ${DREHKNOPF_BEFEHL} fehlt im Katalog (befehle/katalog.ts)`);
  angemeldet = true;
  if (!erzeugerDef(DREHKNOPF_ART)) erzeugerAnmelden(DREHKNOPF);
  ausfuehrungSetzen(DREHKNOPF_BEFEHL, erzeugerAusfuehrung(DREHKNOPF as unknown as BeliebigerErzeuger));
  skriptSetzen(DREHKNOPF_BEFEHL, DREHKNOPF_SKRIPT);
}
