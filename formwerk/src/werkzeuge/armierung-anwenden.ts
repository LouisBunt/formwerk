// Kanal abziehen und prüfen – der Anwender zum Armierungs-Planer. B-Rep: alle Werkzeuge eines Teils
// körperlokal bauen (werkzeugbau.ts, Teil-Cache des Laufs) und in EINEM `boolean abziehen` vom Körper nehmen. Netz:
// dieselben Werkzeuge als Polyhole-Netze (werkzeugnetz.ts) über den Netz-Kern (manifold, `netz/dienst.ts`) abziehen.
// Geprüft wird danach: gültig, Zahl der Körper unverändert (ein Durchbruch, der das Teil zerteilt, fällt so auf) und
// 0 < ΔV ≤ Σ V_Werkzeug + 1 %. Scheitert eine Prüfung, kommt ein ArmierungFehler mit dem Teilnamen – der Befehl
// übernimmt dann nichts; alle entstandenen Handles hat er über `belegen` und räumt sie am Ende ab.

import type { Handle, KernV2, Matrix4, TagHistorie } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { volumen as netzVolumen, teile as netzTeile } from "../netz/netz.ts";
import type { NetzDaten } from "../netz/typen.ts";
import { ArmierungFehler, type ArmPlan, type TeilPlan, werkzeugeJeTeil, zahl } from "./armierung-plan.ts";
import { starrInvers, systemAbbilden } from "./bohrgeometrie.ts";
import { type Werkzeug, werkzeugBauen, werkzeugVolumen } from "./werkzeugbau.ts";
import { SEHNE, werkzeugNetz } from "./werkzeugnetz.ts";
import { tr } from "../sprache/sprache.ts";

const TOLERANZ = 0.01; // ΔV ≤ Σ V_Werkzeug · (1 + 1 %)

/** Werkzeuge eines Teilplans in den Koordinaten des Körpers mit dieser Platzierung (Ähnlichkeitsabbildung). */
export function lokaleWerkzeuge(plan: ArmPlan, teil: TeilPlan, platzierung: Matrix4): Werkzeug[] {
  const inv = starrInvers(platzierung);
  if (!inv) throw new ArmierungFehler(tr`„${teil.name}“ ist ungleichmäßig skaliert oder geschert – dort geht keine Armierung`);
  return werkzeugeJeTeil(plan, teil, (s) => systemAbbilden(s, inv));
}

export interface KoerperKanal {
  handle: Handle;
  historie: TagHistorie;
  dV: number; // abgezogenes Volumen (lokal)
}

/** B-Rep: Kanal abziehen und prüfen. `bauen` (Teil-Cache) und `belegen` kommen vom Befehl; ohne sie baut die Funktion
 *  selbst (Tests). */
export async function kanalAbziehenKoerper(
  kern: KernV2,
  ziel: { handle: Handle; platzierung: Matrix4; name: string },
  plan: ArmPlan,
  teil: TeilPlan,
  o: { bauen?: (w: Werkzeug) => Promise<Handle>; belegen?: (h: Handle) => void; signal?: AbortSignal } = {},
): Promise<KoerperKanal> {
  const ws = lokaleWerkzeuge(plan, teil, ziel.platzierung);
  const opt = { signal: o.signal };
  // Ohne Teil-Cache des Befehls (Bibliothek, Tests) baut die Funktion selbst und gibt alles Eigene wieder frei:
  // Werkzeuge und Zwischenstände immer, das Ergebnis bei einem Prüffehler. Mit `bauen`/`belegen`
  // gehört alles dem Befehl (Eigentumsregel, werkzeugbau.ts).
  const eigene: Handle[] = [];
  const bauen = o.bauen ?? (async (w: Werkzeug) => {
    const g = await werkzeugBauen(kern, w, { signal: o.signal, belegen: (h) => (o.belegen ? o.belegen(h) : eigene.push(h)) });
    return g.handle;
  });
  let ergebnis: Handle | null = null;
  try {
    const hs = await Promise.all(ws.map(bauen));
    const vorher = await kern.anfrage("info", { handle: ziel.handle }, opt);
    const r = await kern.anfrage("boolean", { art: "abziehen", ziel: ziel.handle, werkzeuge: hs }, opt);
    if (o.belegen) o.belegen(r.koerper);
    else ergebnis = r.koerper;
    const nachher = await kern.anfrage("info", { handle: r.koerper }, opt);
    const sv = ws.reduce((s, w) => s + werkzeugVolumen(w), 0);
    pruefen(ziel.name, vorher.koerper, nachher.gueltig, nachher.koerper, vorher.volumen - nachher.volumen, sv);
    ergebnis = null; // geht an den Aufrufer
    return { handle: r.koerper, historie: r.historie, dV: vorher.volumen - nachher.volumen };
  } finally {
    const weg = [...eigene, ...(ergebnis !== null ? [ergebnis] : [])];
    if (weg.length) await kern.anfrage("freigeben", { handles: weg }).catch(() => {});
  }
}

/** Netz: Kanal als Polyhole-Netze abziehen (manifold) und prüfen. `netz` ist körperlokal. */
export async function kanalAbziehenNetz(ziel: { netz: NetzDaten; platzierung: Matrix4; name: string }, plan: ArmPlan, teil: TeilPlan, o: { signal?: AbortSignal } = {}): Promise<{ netz: NetzDaten; dV: number }> {
  const ws = lokaleWerkzeuge(plan, teil, ziel.platzierung);
  // je Werkzeug ein Operand: überlappende Schalen in EINEM Netz würden doppelt zählen
  // Sehnenfehler 0,01 mm in Welt-mm: körperlokal mal (lokale Einheiten je mm) – sonst wird ein skaliertes Netz zu grob
  // (8-Eck) und die Volumenprüfung lehnt einen gültigen Plan ab
  const inv = starrInvers(ziel.platzierung)!;
  const jeMm = Math.hypot(inv[0], inv[1], inv[2]);
  const werkzeuge = ws.map((w) => ({ netz: werkzeugNetz(w, { sehne: SEHNE * jeMm }) }));
  const r = await netzDienst().anfrage("boolean", { art: "abziehen", operanden: [{ netz: ziel.netz }, ...werkzeuge], koerper: [false, ...werkzeuge.map(() => false)] }, o);
  const v0 = netzVolumen(ziel.netz), v1 = netzVolumen(r.netz);
  const sv = ws.reduce((s, w) => s + werkzeugVolumen(w), 0) * 1.001; // Polyholes sind um ≤ 0,01 mm größer als r
  pruefen(ziel.name, netzTeile(ziel.netz).anzahl, r.pruefung.geschlossen, r.pruefung.teile, v0 - v1, sv);
  return { netz: r.netz, dV: v0 - v1 };
}

function pruefen(name: string, koerperVorher: number, gueltig: boolean, koerperNachher: number, dV: number, sv: number) {
  if (!gueltig) throw new ArmierungFehler(tr`Kanal in „${name}“: das Ergebnis ist ungültig`);
  if (koerperNachher !== koerperVorher) throw new ArmierungFehler(tr`Kanal in „${name}“ bricht durch – das Teil zerfällt in ${koerperNachher} Stücke`);
  if (!(dV > 0)) throw new ArmierungFehler(tr`Kanal in „${name}“ trifft kein Material`);
  if (dV > sv * (1 + TOLERANZ)) throw new ArmierungFehler(tr`Kanal in „${name}“: ${zahl(dV, 1)} mm³ abgezogen, mehr als die Werkzeuge (${zahl(sv, 1)} mm³)`);
}
