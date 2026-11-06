// Regionen (Plasticity-Prinzip): alle ebenen Kurven einer Ebene zerlegen sich gegenseitig in geschlossene
// Bereiche. Regionen werden nicht gespeichert, sondern aus der Szene abgeleitet und je Ebene zwischengespeichert.
// Ids: „region:<Ebene>:<Nr>“ – sie leben, solange sich die Kurven dieser Ebene nicht ändern.
// Skizzen (F11 B1) gehören dazu: ihre Elemente (Kern-Kurven aus skizze/kurven.ts, je Modell und Ebene zwischen-
// gespeichert) und die freien Kurven derselben Ebene bilden die Regionen gemeinsam; `kurven` nennt dann die Skizze.

import { effect, signal } from "@preact/signals";
import type { Ebene, Handle } from "../kern2/protokoll.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { alleSkizzenKurvenVergessen, skizzenKurven, skizzenKurvenFertig } from "../skizze/kurven.ts";
import { k, kernBereit, regionenBelegen, zustand } from "./zustand.ts";

export interface Region {
  id: string;
  handle: Handle;
  ebene: Ebene;
  kurven: string[]; // Objekt-Ids der Kurven dieser Ebene
}

export const regionen = signal<Region[]>([]);
export const regionenRechnen = signal(false);

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
export function ebenenSchluessel(e: Ebene): string {
  const n = e.normale;
  const d = n[0] * e.ursprung[0] + n[1] * e.ursprung[1] + n[2] * e.ursprung[2];
  // Normale und Gegennormale sind dieselbe Ebene
  const s = n.find((v) => Math.abs(v) > 1e-9)! < 0 ? -1 : 1;
  return [n[0] * s, n[1] * s, n[2] * s, d * s].map(r6).join(",");
}

type Kurve = Extract<SzObjekt, { art: "kurve" | "skizze" }>;
// Freie Kurven und Skizzen je Ebene (Skizzen ohne Elemente zählen nicht)
export function kurvenNachEbene(s: Szene): Map<string, Kurve[]> {
  const m = new Map<string, Kurve[]>();
  for (const o of s.objekte.values()) {
    const istKurve = (o.art === "kurve" && !!o.ebene) || (o.art === "skizze" && o.modell.elemente.length > 0);
    if (!istKurve || !o.sichtbar) continue;
    const key = ebenenSchluessel(o.ebene!);
    m.set(key, [...(m.get(key) ?? []), o]);
  }
  return m;
}

const cache = new Map<string, Region[]>(); // Schlüssel: Ebene + Handles der Kurven
const skizzenHandles = new Set<Handle>(); // Element-Kurven der Skizzen (belegt wie die Regionen)
let lauf = 0;

async function aktualisieren(s: Szene) {
  const meinLauf = ++lauf;
  const gruppen = kurvenNachEbene(s);
  const neu: Region[] = [];
  regionenRechnen.value = true;
  try {
    for (const [ebene, kurven] of gruppen) {
      // Kurven-Handles: freie Kurven direkt, Skizzen über ihre Element-Kurven
      const handles: Handle[] = [];
      for (const x of kurven) {
        if (x.art === "kurve") handles.push(x.handle);
        else {
          const ks = await skizzenKurven(k(), x);
          if (meinLauf !== lauf) return;
          handles.push(...ks.values());
          for (const h of ks.values()) skizzenHandles.add(h);
        }
      }
      if (!handles.length) continue;
      const key = `${ebene}|${handles.join(",")}`;
      let rs = cache.get(key);
      if (!rs) {
        const r = await k().anfrage("regionen", { ebene: kurven[0].ebene!, kurven: handles });
        // Überholt? Dann weder Cache noch Belegung anfassen – die Handles räumt das nächste Aufräumen weg
        if (meinLauf !== lauf) return;
        rs = r.regionen.map((h, i) => ({ id: `region:${ebene}:${i}`, handle: h, ebene: kurven[0].ebene!, kurven: kurven.map((x) => x.id) }));
        cache.set(key, rs);
        // Sofort belegen (gleicher Takt wie die Antwort): sonst könnte Aufräumen sie erwischen
        regionenBelegen([...[...cache.values()].flat().map((x) => x.handle), ...skizzenHandles]);
      }
      neu.push(...rs);
    }
  } catch {
    /* Kurven, die keine Bereiche bilden, sind kein Fehler */
  }
  if (meinLauf !== lauf) return;
  // Cache auf das Gebrauchte beschränken – der Rest wird beim nächsten Aufräumen frei
  const gebraucht = new Set(neu.map((x) => x.handle));
  for (const [key, rs] of cache) if (!rs.some((x) => gebraucht.has(x.handle))) cache.delete(key);
  // Element-Kurven der Skizzen dieser Szene bleiben belegt (sie sind je Modell zwischengespeichert)
  skizzenHandles.clear();
  for (const o of s.objekte.values()) if (o.art === "skizze") for (const h of skizzenKurvenFertig(o)?.values() ?? []) skizzenHandles.add(h);
  regionenBelegen([...gebraucht, ...skizzenHandles]);
  regionen.value = neu;
  regionenRechnen.value = false;
}

let aus: (() => void) | null = null;
export function regionenStarten() {
  aus?.();
  aus = effect(() => {
    if (kernBereit.value) void aktualisieren(zustand.value.szene);
  });
}

// Nach einem Kern-Neustart: Regionen-Handles waren nicht gesichert – alles neu rechnen
export function regionenVergessen() {
  cache.clear();
  skizzenHandles.clear();
  alleSkizzenKurvenVergessen();
  regionen.value = [];
  void aktualisieren(zustand.peek().szene);
}

// Bis die laufende Rechnung fertig ist (für Befehle, die direkt nach einer Kurve eine Region brauchen)
export async function regionenAktuell(): Promise<Region[]> {
  await aktualisieren(zustand.peek().szene);
  return regionen.peek();
}
