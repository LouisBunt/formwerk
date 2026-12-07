// Export-Hinweise aus den Einlagen (früher Druckpause mit Slicer-XML): eingeschlossene Einlagen
// (Magnet, Mutter, Gewicht) brauchen eine Pause, Farbwechsel-Einlagen (Relief) einen Wechsel. Formwerk schreibt dafür
// nichts mehr in die Datei – die Meldung nennt je Teil die Höhe, an der der Slicer anhalten soll:
// „Platte: Pause bei Z 7,6 mm (Magnete einlegen)“. Gemessen ab der Unterkante der Einheit in Exportlage (flach gelegt
// bzw. Szenenlage). Rein, ohne Kern.

import type { Einlage } from "../daten/schema.ts";
import type { Matrix4, Vec3 } from "../kern2/protokoll.ts";
import { gebiet, tr } from "../sprache/sprache.ts";

const anwenden = (m: Matrix4, p: Vec3): Vec3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
const richtung = (m: Matrix4, d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
const laenge = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const massstab = (m: Matrix4) => Math.max(laenge([m[0], m[1], m[2]]), laenge([m[4], m[5], m[6]]), laenge([m[8], m[9], m[10]]));
const auf = (p: Vec3, a: Vec3, t: number): Vec3 => [p[0] + a[0] * t, p[1] + a[1] * t, p[2] + a[2] * t];
const glatt = (x: number) => Math.round(x * 1e9) / 1e9 + 0;
const zahl = (v: number) => v.toLocaleString(gebiet(), { maximumFractionDigits: 2 });

export interface EinlageLage {
  zUnten: number; // tiefste Stelle des Hohlraums (mit Hüllzone, falls radius)
  zOben: number; // höchste Stelle: Hohlraum-Decke bzw. bei Farbwechsel mitte + oben·achse
  achseZ: number; // z-Anteil der Achse in Exportlage (±1 = senkrecht)
  schraeg: boolean; // Achse nicht senkrecht (> 0,5°)
}
// Lage einer Einlage in Exportlage. `m` = körperlokal → Export (Platzierung, Flachlage)
export function einlageLage(e: Pick<Einlage, "mitte" | "achse" | "unten" | "oben" | "radius" | "ereignis">, m: Matrix4): EinlageLage {
  const pu = anwenden(m, auf(e.mitte, e.achse, e.unten));
  const po = anwenden(m, auf(e.mitte, e.achse, e.oben));
  const a = richtung(m, e.achse);
  const az = a[2] / (laenge(a) || 1);
  const quer = (e.radius ?? 0) * massstab(m) * Math.sqrt(Math.max(0, 1 - az * az)); // Hüllzylinder bei schräger Achse
  const farbwechsel = e.ereignis === "farbwechsel";
  return {
    zUnten: Math.min(pu[2], po[2]) - quer,
    zOben: farbwechsel ? po[2] : Math.max(pu[2], po[2]) + quer,
    achseZ: az,
    schraeg: Math.abs(az) < Math.cos((0.5 * Math.PI) / 180),
  };
}

// Braucht die Einlage einen Halt? Farbwechsel immer, Einlegen nur eingeschlossen (offene Taschen werden nach dem Druck
// bestückt)
export const brauchtHalt = (e: Pick<Einlage, "ereignis" | "eingeschlossen">): boolean => e.ereignis === "farbwechsel" || e.eingeschlossen === true;

const VORGABE_TEXT: Record<string, string> = { magnet: tr("Magnete einlegen"), mutter: tr("Mutter einlegen"), gewicht: tr("Gewicht einlegen") };
// Kurztext einer Einlage: parameter.text, sonst nach Art
export function einlageText(e: Pick<Einlage, "art" | "parameter" | "ereignis">): string {
  const t = e.parameter?.text;
  if (typeof t === "string" && t.trim()) return t.trim();
  return e.ereignis === "farbwechsel" ? "" : (VORGABE_TEXT[e.art] ?? tr`${e.art} einlegen`);
}

export interface Halt {
  art: "pause" | "farbwechsel";
  z: number; // über der Unterkante der Einheit
  texte: string[];
}
// Halte eines Teils, nach Höhe sortiert; gleiche Art und Höhe (0,01 mm) zusammengefasst
export function einlagenHalte(einlagen: readonly Einlage[], m: Matrix4, zMin: number): Halt[] {
  const halte: Halt[] = [];
  for (const e of einlagen) {
    if (!brauchtHalt(e)) continue;
    const art = e.ereignis === "farbwechsel" ? "farbwechsel" : "pause";
    const z = glatt(Math.round((einlageLage(e, m).zOben - zMin) * 100) / 100);
    const t = einlageText(e);
    const h = halte.find((x) => x.art === art && x.z === z);
    if (h) {
      if (t && !h.texte.includes(t)) h.texte.push(t);
    } else halte.push({ art, z, texte: t ? [t] : [] });
  }
  return halte.sort((a, b) => a.z - b.z || (a.art === b.art ? 0 : a.art === "pause" ? -1 : 1));
}

// Je Teil eine Zeile: „Platte: Pause bei Z 7,6 mm (Magnete einlegen) · Farbwechsel bei Z 0,6 mm“; Halte auf oder
// unter der Unterkante sind keine (davor druckt nichts) – dann „Lage prüfen“
export function einlagenHinweise(name: string, einlagen: readonly Einlage[], m: Matrix4, zMin: number): string[] {
  const halte = einlagenHalte(einlagen, m, zMin);
  if (!halte.length) return [];
  const teile = halte.map((h) =>
    h.z <= 0 ? tr`${h.art === "pause" ? tr("Einlage") : tr("Farbwechsel")} auf der Unterkante – Lage prüfen` : tr`${h.art === "pause" ? tr("Pause") : tr("Farbwechsel")} bei Z ${zahl(h.z)} mm${h.texte.length ? ` (${h.texte.join(" + ")})` : ""}`,
  );
  return [`${name}: ${teile.join(" · ")}`];
}
