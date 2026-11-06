// STL → echter Körper (0.96): Netz → Kern-Körper. Rechnen im Netz-Worker (rechnen.ts), Einlesen und Prüfen im Kern:
// `importieren {format: "brep"}` prüft mit BRepCheck (WASM und fwkern gleich), dann `info` – gültig, Anzahl Solids,
// Volumen ≈ Netzvolumen innerhalb der Schranke aus brep.ts (Σ Fläche × größte Abweichung). Lehnt der Kern den Körper
// mit Zylindern ab, folgt einmal der Rückfall „nur eben“. Szene: der Körper ersetzt den Netzkörper (gleiche Id, Name,
// Lage, Gruppe, Farbe, Export-Felder) – ein Verlaufsschritt, Rückgängig bringt das Netz zurück.

import { type Handle, type Info, KernFehler, type KernV2 } from "../kern2/protokoll.ts";
import { netzDienst } from "../netz/dienst.ts";
import { NetzFehler, type NetzDaten } from "../netz/typen.ts";
import { neueId, type SzObjekt } from "../szene/szene.ts";
import { sicherFreigeben } from "../werkzeuge/werkzeugbau.ts";
import type { UmwandelnOptionen } from "./analyse.ts";
import type { UmwandelnBericht, UmwandelnErgebnis } from "./rechnen.ts";

type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;
type KoerperObjekt = Extract<SzObjekt, { art: "koerper" }>;

export interface UmwandelnKoerper {
  handles: Handle[];
  infos: Info[];
  bericht: UmwandelnBericht;
}

export async function umwandelnAnalyse(netz: NetzDaten, o: UmwandelnOptionen & { vorschau?: boolean; signal?: AbortSignal }): Promise<UmwandelnErgebnis> {
  const { signal, ...optionen } = o;
  return netzDienst().anfrage("umwandeln", { netz, optionen }, { signal });
}

// `fertig`: schon gerechnetes Ergebnis derselben Optionen (Vorschau) – spart den zweiten Lauf
export async function netzZuKoerper(kern: KernV2, netz: NetzDaten, o: UmwandelnOptionen & { signal?: AbortSignal; fertig?: UmwandelnErgebnis } = {}): Promise<UmwandelnKoerper> {
  const r = o.fertig ?? (await umwandelnAnalyse(netz, { toleranz: o.toleranz, nurEben: o.nurEben, maxDreiecke: o.maxDreiecke, signal: o.signal }));
  try {
    return await bauen(kern, r, o.signal);
  } catch (e) {
    // Jeder Fehler beim Einlesen/Prüfen (auch unerwartete) führt einmal in den Rückfall „nur eben“ – außer Abbruch
    if (r.bericht.nurEben || o.signal?.aborted || (e as { code?: string })?.code === "abgebrochen") throw e;
    const eben = await umwandelnAnalyse(netz, { toleranz: o.toleranz, nurEben: true, maxDreiecke: o.maxDreiecke, signal: o.signal });
    eben.bericht.rueckfall = e instanceof NetzFehler ? e.message : `unerwarteter Fehler (${e instanceof Error ? e.message : String(e)})`;
    return bauen(kern, eben, o.signal);
  }
}

async function bauen(kern: KernV2, r: UmwandelnErgebnis, signal?: AbortSignal): Promise<UmwandelnKoerper> {
  let handles: Handle[];
  try {
    handles = (await kern.anfrage("importieren", { format: "brep", daten: new TextEncoder().encode(r.brep) }, { signal })).koerper;
  } catch (e) {
    const code = e instanceof KernFehler ? e.code : (e as { code?: string })?.code;
    if (code === "geometrie_fehlgeschlagen" || code === "ungueltige_eingabe")
      throw new NetzFehler("unbekannt", `der Kern lehnt den Körper ab (BRepCheck: ${e instanceof Error ? e.message : String(e)})`, { reparierbar: false });
    throw e;
  }
  const infos: Info[] = [];
  try {
    for (const h of handles) infos.push(await kern.anfrage("info", { handle: h }, { signal }));
    const v = infos.reduce((s, i) => s + i.volumen, 0), solids = infos.reduce((s, i) => s + i.koerper, 0);
    const b = r.bericht;
    if (!infos.every((i) => i.gueltig && i.art === "koerper")) throw new NetzFehler("unbekannt", "der Körper ist laut BRepCheck ungültig", { reparierbar: false });
    if (solids !== b.koerper) throw new NetzFehler("unbekannt", `${solids} statt ${b.koerper} Volumenkörper – nicht geschlossen`, { reparierbar: false });
    if (!(Math.abs(v - b.volumenNetz) <= b.volumenToleranz))
      throw new NetzFehler("unbekannt", `Volumen ${v.toFixed(3)} mm³ weicht vom Netz (${b.volumenNetz.toFixed(3)} mm³) um mehr als ${b.volumenToleranz.toPrecision(2)} mm³ ab`, { reparierbar: false });
    return { handles, infos, bericht: r.bericht };
  } catch (e) {
    await sicherFreigeben(kern, handles).catch(() => []);
    throw e;
  }
}

// Körper-Objekte, die den Netzkörper ersetzen: das erste behält die Id (Auswahl, Maße, Verweise bleiben), weitere
// Solids (mehrere Teile im Netz) heißen „<Name> 2 …“. Erzeuger des Netzes (z. B. Relief) fällt weg – es ist jetzt ein
// eigenständiger Körper.
export function koerperAusNetz(o: NetzObjekt, handles: readonly Handle[]): KoerperObjekt[] {
  const { id, name, platzierung, gruppe, sichtbar, gesperrt, farbe, druckbar, druckOben, einheit, einlagen } = o;
  return handles.map((handle, i) => ({
    id: i === 0 ? id : neueId(),
    name: i === 0 ? name : `${name} ${i + 1}`,
    art: "koerper" as const,
    handle, platzierung, sichtbar, gesperrt, druckbar, flaechenFarben: [],
    ...(gruppe !== undefined && { gruppe }),
    ...(farbe !== undefined && { farbe }),
    ...(druckOben !== undefined && { druckOben }),
    ...(einheit !== undefined && { einheit }),
    ...(einlagen !== undefined && { einlagen }),
  }));
}

// Kurztext für Meldung und Info: „82 % eben · 15 % zylindrisch · 3 % facettiert“
export function anteilText(b: Pick<UmwandelnBericht, "anteile">): string {
  const p = (x: number) => `${Math.round(100 * x).toLocaleString("de-DE")} %`;
  return `${p(b.anteile.eben)} eben · ${p(b.anteile.zylinder)} zylindrisch · ${p(b.anteile.facettiert)} facettiert`;
}
export const erkannt = (b: Pick<UmwandelnBericht, "anteile">) => b.anteile.eben + b.anteile.zylinder;
export function flaechenText(b: UmwandelnBericht): string {
  const z = b.zahlen;
  const teile = [`${z.eben} eben`, `${z.zylinder} ${z.zylinder === 1 ? "Zylinder" : "Zylinder"}${z.bohrungen ? ` (${z.bohrungen} ${z.bohrungen === 1 ? "Bohrung" : "Bohrungen"})` : ""}`, `${z.facettiert} facettiert`];
  return teile.join(", ");
}
