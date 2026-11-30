// Schnittregler: das Modell bei der Höhe Z (mm) aufschneiden und von innen ansehen. Nur eine Ansicht – nie im
// Export, im Projekt, im Vorschaubild oder im Fern-Bild. Hier steht der Zustand (Sitzung, nicht gespeichert) und alles
// Rechnerische rein: Bereich aus den Hüllen, Klemmen, Rasten, Regler-Lage, Texte, Treffer-Filter, Schließprüfung für
// Netze. Das Zeichnen (Clipping-Ebene, Stencil-Deckel) macht schnittkappe.ts in der Ansicht.

import { computed, signal } from "@preact/signals";
import type { Vec3 } from "../../kern2/protokoll.ts";
import { gebiet, tr } from "../../sprache/sprache.ts";

export interface SchnittStand {
  an: boolean;
  z: number; // Höhe der Schnittebene in mm (Welt); gilt nur mit `an`
}
export interface SchnittBereich {
  zMin: number;
  zMax: number;
}

export const EPS = 1e-6; // Treffer genau auf der Schnittebene gelten noch als unterhalb

export const schnitt = signal<SchnittStand>({ an: false, z: 0 });
// Höhenbereich aller sichtbaren Körper und Netze (null: leere Szene – der Regler ist gesperrt); setzt die Bindung
export const schnittBereich = signal<SchnittBereich | null>(null);
// Die Ebene, die die Ansicht schneidet (null = kein Schnitt)
export const schnittEbene = computed<number | null>(() => (schnitt.value.an ? schnitt.value.z : null));

// ── Bereich und Wert ────────────────────────────────────────────────────────────────────────────────────

// Bereich aus den Welt-Hüllen; leer oder ohne endliche Werte: null
export function bereichAusHuellen(huellen: readonly { min: Vec3; max: Vec3 }[]): SchnittBereich | null {
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const h of huellen) {
    if (!Number.isFinite(h.min[2]) || !Number.isFinite(h.max[2])) continue;
    zMin = Math.min(zMin, h.min[2]);
    zMax = Math.max(zMax, h.max[2]);
  }
  // Float32-Ecken der Anzeige (20,0000019) auf 0,1 µm runden, damit die Reglerenden glatt bleiben
  const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
  return zMin <= zMax ? { zMin: r(zMin), zMax: r(zMax) } : null;
}

export const gleicherBereich = (a: SchnittBereich | null, b: SchnittBereich | null) => a === b || (!!a && !!b && Math.abs(a.zMin - b.zMin) < 1e-9 && Math.abs(a.zMax - b.zMax) < 1e-9);

export const schnittKlemmen = (z: number, b: SchnittBereich): number => Math.min(b.zMax, Math.max(b.zMin, z));

// Auf den Fangschritt rasten (⇧ = 0,1 mm); ein Schritt ≤ 0 lässt den Wert stehen. Gerundet auf 1e-9 gegen Gleitkomma-Reste.
export function schnittRasten(z: number, schritt: number, fein = false): number {
  const s = fein ? 0.1 : schritt;
  if (!(s > 0)) return z;
  return Math.round(z / s) * s + 0;
}
const rund = (z: number) => Math.round(z * 1e9) / 1e9;

// Bei jeder Szenenänderung: den Stand in den neuen Bereich klemmen; leere Szene → aus. Gibt denselben Stand zurück, wenn
// nichts zu tun ist (kein neues Signal-Objekt).
export function schnittMitBereich(s: SchnittStand, b: SchnittBereich | null): SchnittStand {
  if (!s.an) return s;
  if (!b) return { an: false, z: s.z };
  const z = schnittKlemmen(s.z, b);
  if (z >= b.zMax - EPS) return { an: false, z: b.zMax }; // über allem: nichts mehr zu schneiden
  return z === s.z ? s : { an: true, z };
}

// ── Regler ──────────────────────────────────────────────────────────────────────────────────────────────
// Lage 0 = unten (zMin), 1 = oben (zMax). Ganz oben ist „aus“.

export function reglerLage(s: SchnittStand, b: SchnittBereich): number {
  if (!s.an || b.zMax - b.zMin < EPS) return 1;
  return Math.min(1, Math.max(0, (s.z - b.zMin) / (b.zMax - b.zMin)));
}

// Stand zur Reglerlage `t` (0..1): ganz oben (oder gerastet auf zMax) = aus. Ohne Spanne (alles auf einer Höhe) gibt es
// nur „aus“ und „bei dieser Höhe“.
export function reglerStand(t: number, b: SchnittBereich, schritt: number, fein = false): SchnittStand {
  const spanne = b.zMax - b.zMin;
  if (!(t < 1) || spanne < EPS) return { an: false, z: b.zMax };
  const roh = b.zMin + Math.max(0, t) * spanne;
  const z = rund(schnittKlemmen(schnittRasten(roh, schritt, fein), b));
  if (z >= b.zMax - EPS) return { an: false, z: b.zMax };
  return { an: true, z };
}

// Ein Schritt nach oben/unten (Tastatur); oben hinaus = aus, aus + runter = ein Schritt unter zMax
export function reglerSchritt(s: SchnittStand, b: SchnittBereich, richtung: 1 | -1, schritt: number, fein = false): SchnittStand {
  const st = fein ? 0.1 : schritt > 0 ? schritt : (b.zMax - b.zMin) / 20;
  if (!s.an) {
    if (richtung > 0) return s;
    const z = rund(schnittKlemmen(Math.ceil(b.zMax / st - 1) * st, b));
    return z >= b.zMax - EPS ? { an: true, z: rund(Math.max(b.zMin, b.zMax - st)) } : { an: true, z };
  }
  const neu = rund(schnittKlemmen(richtung > 0 ? Math.floor(s.z / st + 1 + 1e-9) * st : Math.ceil(s.z / st - 1 - 1e-9) * st, b));
  return neu >= b.zMax - EPS ? { an: false, z: b.zMax } : { an: true, z: neu };
}

export const schnittAus = (b: SchnittBereich | null): SchnittStand => ({ an: false, z: b?.zMax ?? 0 });

// Aus der Eingabe im Etikett („18“, „18,5“, „18.5 mm“): Zahl oder null
export function schnittEingabe(text: string): number | null {
  const t = text.trim().replace(/\s*mm$/i, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

// ── Texte ───────────────────────────────────────────────────────────────────────────────────────────────

const zahlText = (v: number, stellen = 1) => v.toLocaleString(gebiet(), { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
export const schnittWert = (z: number) => `${zahlText(z)} mm`;
export const schnittText = (z: number) => tr`Schnitt bei Z = ${schnittWert(z)}`;
// Beschriftung der Reglerenden (Ganzzahlen ohne Nachkommastellen)
export const reglerEnde = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : zahlText(v));

// ── Treffer und Griffe ──────────────────────────────────────────────────────────────────────────────────

// Liegt ein Welt-Punkt über dem Schnitt (dort ist das Modell weggeschnitten)? Ohne Schnitt nie.
export const oberhalb = (z: number | null, pz: number): boolean => z !== null && pz > z + EPS;

// Der erste Treffer unterhalb (oder auf) dem Schnitt aus einer nach Abstand sortierten Liste, sonst null
export function ersterUnterhalb<T extends { p: Vec3 }>(treffer: readonly T[], z: number | null): T | null {
  for (const t of treffer) if (!oberhalb(z, t.p[2])) return t;
  return null;
}

// Ein Griff (Gizmo, Wandpfeil, Kantengriff) oder ein Maß-Etikett an einer Welt-Höhe ist sichtbar, solange der Schnitt
// nicht darunter liegt
export const griffSichtbar = (z: number | null, hoehe: number): boolean => !oberhalb(z, hoehe);

// Strahl (Ursprung o, Richtung d) und Schnittebene z = z0: wo er sie durchstößt, wenn er von oben (d_z < 0) kommt und
// vorwärts trifft; sonst null. Für Klicks auf die Schnittfläche („Deckel“): sie ist selbst nicht treffbar, der Strahl
// meint den Körper dahinter und liefert diesen Punkt.
export function strahlAufSchnitt(o: Vec3, d: Vec3, z0: number): { t: number; p: Vec3 } | null {
  if (!(d[2] < -1e-12)) return null;
  const t = (z0 - o[2]) / d[2];
  if (!(t > 0)) return null;
  return { t, p: [o[0] + d[0] * t + 0, o[1] + d[1] * t + 0, z0] };
}

// ── Netz: ist es dicht genug für einen Deckel? ──────────────────────────────────────────────────────────

// Stencil-Deckel brauchen ein geschlossenes Netz: jede Kante gehört zu genau zwei Dreiecken (Ecken über ihre Lage
// verschweißt). Offene oder mehrfach belegte Kanten: false → nur schneiden, kein Deckel. Über `max` Dreiecken wird nicht
// geprüft (false).
export function netzGeschlossen(positionen: ArrayLike<number>, indizes: ArrayLike<number>, max = 800_000): boolean {
  const dreiecke = Math.floor(indizes.length / 3);
  if (dreiecke === 0 || dreiecke > max) return false;
  // Ecken über die quantisierte Lage verschweißen (Einzelflächen-Netze teilen keine Ecken)
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i + 2 < positionen.length; i += 3) {
    minX = Math.min(minX, positionen[i]); maxX = Math.max(maxX, positionen[i]);
    minY = Math.min(minY, positionen[i + 1]); maxY = Math.max(maxY, positionen[i + 1]);
    minZ = Math.min(minZ, positionen[i + 2]); maxZ = Math.max(maxZ, positionen[i + 2]);
  }
  const groesse = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const q = groesse > 0 ? 1e-5 * groesse : 1; // Verschweißen auf 1e-5 der Größe
  const ids = new Map<string, number>();
  const id = (v: number) => {
    const i = v * 3;
    const k = `${Math.round((positionen[i] - minX) / q)},${Math.round((positionen[i + 1] - minY) / q)},${Math.round((positionen[i + 2] - minZ) / q)}`;
    let n = ids.get(k);
    if (n === undefined) ids.set(k, (n = ids.size));
    return n;
  };
  const kanten = new Map<number, number>(); // (kleiner · N + größer) → Zähler; Richtung: +1 vorwärts, −1 rückwärts als Summe
  const abbild = (a: number, b: number): [number, number] => (a < b ? [a * 4_294_967_296 + b, 1] : [b * 4_294_967_296 + a, -1]);
  const zahl = new Map<number, number>();
  for (let t = 0; t < dreiecke; t++) {
    const ecke = [id(indizes[t * 3]), id(indizes[t * 3 + 1]), id(indizes[t * 3 + 2])];
    if (ecke[0] === ecke[1] || ecke[1] === ecke[2] || ecke[0] === ecke[2]) continue; // entartet
    for (let e = 0; e < 3; e++) {
      const [k, r] = abbild(ecke[e], ecke[(e + 1) % 3]);
      kanten.set(k, (kanten.get(k) ?? 0) + r);
      zahl.set(k, (zahl.get(k) ?? 0) + 1);
    }
  }
  if (zahl.size === 0) return false;
  for (const [k, n] of zahl) if (n !== 2 || kanten.get(k) !== 0) return false; // zwei Dreiecke, gegenläufig
  return true;
}

// Ansicht → Schnitt (Haken) und die Suche: aus ↔ an. Ein neuer Schnitt beginnt bei der letzten Höhe, wenn sie noch im
// Bereich liegt, sonst auf halber Höhe (gerastet). Ohne Bereich (leere Szene) bleibt alles aus.
export function schnittEinAus(s: SchnittStand, b: SchnittBereich | null, schritt: number): SchnittStand {
  if (s.an) return { an: false, z: s.z };
  if (!b || b.zMax - b.zMin < EPS) return s;
  const alt = s.z > b.zMin + EPS && s.z < b.zMax - EPS ? s.z : (b.zMin + b.zMax) / 2;
  const z = rund(schnittKlemmen(schnittRasten(alt, schritt), b));
  return z >= b.zMax - EPS ? { an: true, z: rund((b.zMin + b.zMax) / 2) } : { an: true, z };
}
