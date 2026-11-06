// F8: reiner Inlay-Plan. Seit F13 (0.8.6, druckerfrei): die Fuge je Seite ist ein Parameter (Sitz klemm/kleb/lose
// setzt 0,1/0,15/0,25, danach frei änderbar), Tiefe und Überstand gelten wie eingegeben (kein Schichtraster), die
// Machbarkeit prüft mit festen Grenzen (Steg 0,4 · Spalt 0,4 · Wand 0,9), Restboden 0,6.
import { altInlayK } from "../daten/migration.ts";
import { STARTWERTE } from "../daten/startwerte.ts";
import { abziehen, flaeche, grenzen, normalisieren, schneiden, splitterEntfernen, vereinfachen, versetzen, type Kontur2D } from "../geometrie/kontur2d.ts";
import { FESTE_GRENZEN, machbarkeit, mindestFaktor, polLabel, type MachbarkeitErgebnis } from "../geometrie/machbarkeit.ts";
import { svgLesen, svgSchreiben } from "../geometrie/svg.ts";

export type InlaySitz = "klemm" | "kleb" | "lose";
// Fuge je Seite je Sitz (Startwert = frühere 0,4er-Werte 2·k + g mit k 0,05 und g 0 / 0,05 / 0,15)
export const SITZ_SPALT: Readonly<Record<InlaySitz, number>> = Object.freeze({ klemm: 0.1, kleb: 0.15, lose: 0.25 });
export const TIEFE_VORGABE = 1; // Taschentiefe „auto“ (war max(1; 3 Schichten))
export const TIEFE_MIN = 0.4; // zwei Schichten 0,2
export const RESTBODEN_MIN = STARTWERTE.hoehe.inlayRest; // 0,6 unter der Tasche
export const RANDABSTAND = STARTWERTE.grenze.wand; // Tasche bleibt 0,9 vom Flächenrand
const glatt = (n: number) => Math.round(n * 1e9) / 1e9;
export const konturSvg = svgSchreiben;
export const konturAusSvg = svgLesen;

export interface InlayParameter {
  kontur: Kontur2D;
  flaeche: Kontur2D;
  sitz?: InlaySitz;
  spalt?: number; // Fuge je Seite; fehlt: Startwert des Sitzes
  tiefe?: number;
  ueberstand?: number;
  zFlaeche: number;
  zMinimum: number;
  unten?: boolean;
  restboden?: number; // verfügbare volle Materialdicke ab Fläche; die modellierte Tasche wird abgezogen
}
export interface InlayPlan {
  kontur: Kontur2D;
  konturSvg: string;
  tasche: Kontur2D;
  inlay: Kontur2D;
  spalt: number;
  tiefe: number;
  tiefeModell: number;
  bodenZ: number;
  hoehe: number;
  delta: number; // Inlay-Oberkante über der Fläche (= Überstand)
  unten: boolean;
  machbar: boolean;
  fehler: string[];
  warnungen: string[];
  mindestFaktor?: number | null;
  inlayPruefung: MachbarkeitErgebnis;
  stegPruefung: MachbarkeitErgebnis;
}

// Feine Rundungen sind für die analytische Bilanz absichtlich genauer als die maximale F8-Bogentoleranz.
const versatz = (k: Kontur2D, d: number) => vereinfachen(versetzen(k, d, { toleranz: 0.0001 }), 0.0001);
// Tasche samt Randabstand ganz auf der Fläche? Beim Anlegen (inlayPlan) und nach einer Erzeuger-Änderung (Merkmal-Prüfung)
export const taschePasst = (tasche: Kontur2D, auf: Kontur2D, randabstand: number): boolean => flaeche(abziehen(versatz(tasche, randabstand), auf)) <= 1e-3;
export function inlayPlan(e: InlayParameter): InlayPlan {
  const fehler: string[] = [], warnungen: string[] = [];
  const roh = normalisieren(e.kontur), kontur = splitterEntfernen(roh, { minFlaeche: 0.05 });
  if (flaeche(roh) - flaeche(kontur) > 1e-5) warnungen.push("Splitter unter 0,05 mm² wurden entfernt");
  if (!kontur.length) fehler.push("Die Inlay-Kontur ist leer");
  const sitz = e.sitz ?? "kleb", spalt = e.spalt ?? SITZ_SPALT[sitz];
  if (!(Number.isFinite(spalt) && spalt >= 0 && spalt <= 0.6)) fehler.push("Spalt muss zwischen 0 und 0,6 mm liegen");
  const s = Number.isFinite(spalt) && spalt >= 0 && spalt <= 0.6 ? spalt : 0;
  const tasche = versatz(kontur, s / 2), inlay = versatz(kontur, -s / 2);
  const inlayPruefung = machbarkeit({ steg: inlay }, FESTE_GRENZEN);
  if (!inlay.length) fehler.push("Das Inlay verschwindet beim Versatz");
  const steg = abziehen(schneiden(e.flaeche, versatz(tasche, 3)), tasche);
  const stegPruefung = machbarkeit({ steg }, FESTE_GRENZEN);
  for (const [name, pruefung] of [["Inlay", inlayPruefung], ["Grundkörper", stegPruefung]] as const)
    for (const b of pruefung.befunde) (b.stufe === "hart" ? fehler : warnungen).push(`${name}: ${b.text}`);
  if (!taschePasst(tasche, e.flaeche, RANDABSTAND)) fehler.push(`Kontur liegt außerhalb der Fläche oder des Randabstands (${String(RANDABSTAND).replace(".", ",")} mm)`);
  const tiefe = e.tiefe ?? TIEFE_VORGABE, ueberstand = e.ueberstand ?? 0;
  if (!Number.isFinite(tiefe) || !Number.isFinite(ueberstand) || !Number.isFinite(e.zFlaeche) || !Number.isFinite(e.zMinimum)) throw new Error("Inlay-Maße müssen endlich sein");
  const unten = e.unten ?? false;
  const bodenZ = glatt(unten ? e.zFlaeche + tiefe : e.zFlaeche - tiefe);
  const tiefeModell = glatt(tiefe);
  if (tiefe < TIEFE_MIN - 1e-6) fehler.push(`Tiefe muss mindestens ${String(TIEFE_MIN).replace(".", ",")} mm betragen`);
  if (ueberstand < -(tiefe - TIEFE_MIN) - 1e-6 || ueberstand > 5) fehler.push(`Überstand muss zwischen ${String(glatt(-(tiefe - TIEFE_MIN))).replace(".", ",")} und 5 mm liegen`);
  const hoehe = glatt(tiefe + ueberstand), delta = glatt(ueberstand);
  if (e.restboden !== undefined && e.restboden - tiefeModell < RESTBODEN_MIN - 1e-6) fehler.push(`Restboden zu dünn: mindestens ${String(RESTBODEN_MIN).replace(".", ",")} mm nötig`);
  if (unten && tasche.some((t) => (polLabel([t])?.radius ?? 0) * 2 > 15)) warnungen.push("Tasche unten: Brücke über 15 mm – Kleb-Sitz empfohlen");
  warnungen.push(sitz === "klemm" ? "Ohne Kleber einsetzen" : "Gel-Sekundenkleber auf den Taschenboden, nicht an die Fuge; bei hellen Farben 2K-Epoxid");
  let faktor: number | null | undefined;
  if (!inlayPruefung.machbar || !inlay.length) {
    const g = grenzen(kontur);
    if (g) {
      const m = [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2];
      const skaliert = (f: number): Kontur2D => kontur.map((t) => ({ aussen: t.aussen.map(([x, y]) => [m[0] + (x - m[0]) * f, m[1] + (y - m[1]) * f]), loecher: t.loecher.map((r) => r.map(([x, y]) => [m[0] + (x - m[0]) * f, m[1] + (y - m[1]) * f])) }));
      faktor = mindestFaktor((f) => { const k = versatz(skaliert(f), -s / 2); return k.length > 0 && machbarkeit({ steg: k }, FESTE_GRENZEN, { bahnen: false, kleinteil: false }).machbar; }, { genauigkeit: 7 / 256 });
      fehler.push(faktor ? `Druckbar ab etwa Faktor ${faktor.toFixed(2)} (${((g.max[0] - g.min[0]) * faktor).toFixed(2)} mm breit) – feine Schrift besser erhaben mit Farbwechsel (geplant)` : "Auch bei Faktor 8 nicht druckbar – feine Schrift besser erhaben mit Farbwechsel (geplant)");
    }
  }
  return { kontur, konturSvg: svgSchreiben(kontur), tasche, inlay, spalt, tiefe, tiefeModell, bodenZ, hoehe, delta, unten, machbar: fehler.length === 0, fehler, warnungen, mindestFaktor: faktor, inlayPruefung, stegPruefung };
}

// ── Migration v1 → v2 (F13 §D2) ──────────────────────────────────────────────────────────────────────────────
// 0.8 rechnete die Fuge aus den Profilen von Tasche und Inlay: k_T + k_I + g (k = passung.inlayK des Druckers, PETG
// + 0,0125; g = 0 / 0,05 / 0,15 je Sitz) und rastete Tiefe und Inlayhöhe auf das Schichtraster. Die wirksamen Werte
// stehen am Merkmal (tiefeModell, hoehe) und werden zu Tiefe und Überstand; „Inlay-Drucker auto“ zählt wie die Tasche.
const ALT_G: Readonly<Record<string, number>> = { klemm: 0, kleb: 0.05, lose: 0.15 };
export function altInlaySpalt(p: Readonly<Record<string, unknown>>): number {
  const k = altInlayK;
  const dI = p.druckerInlay === "auto" || p.druckerInlay === undefined ? p.druckerTasche : p.druckerInlay;
  return glatt(k(p.druckerTasche, p.materialTasche) + k(dI, p.materialInlay) + (ALT_G[String(p.sitz)] ?? 0.05));
}
const V1_FELDER = ["druckerTasche", "druckerInlay", "profilTasche", "profilInlay", "materialTasche", "materialInlay"] as const;
// Parameter (am Inlay-Erzeuger und am Merkmal „inlay-tasche“) v1 → v2; `merkmal`: Parameter des Merkmals mit den
// wirksamen Maßen (tiefeModell, hoehe) – fehlen sie, bleibt die eingegebene Tiefe
export function inlayParameterMigrieren(alt: Readonly<Record<string, unknown>>, merkmal?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const neu: Record<string, unknown> = { ...alt };
  for (const f of V1_FELDER) delete neu[f];
  if (typeof alt.spalt !== "number" || alt.spalt < 0) neu.spalt = altInlaySpalt(alt);
  const t = merkmal?.tiefeModell, h = merkmal?.hoehe;
  if (typeof t === "number" && t > 0 && typeof h === "number") {
    neu.tiefe = glatt(t);
    neu.ueberstand = glatt(h - t);
  } else if (typeof alt.tiefe !== "number" || alt.tiefe <= 0) neu.tiefe = TIEFE_VORGABE;
  return neu;
}
