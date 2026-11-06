// F12 C2: stabile Flächennamen durch Tag-Historien tragen.
import type { TagHistorie } from "../kern2/protokoll.ts";
import type { SzObjekt } from "./szene.ts";
export interface Rolle { name: string; tags: number[] }
export function rollenLesen(o: SzObjekt): Rolle[] {
  const aus = new Map<string, number[]>();
  const dazu = (name: string, tags: number[]) => aus.set(name, [...new Set([...(aus.get(name) ?? []), ...tags])]);
  if (o.art === "koerper" && !o.erzeuger) for (const r of o.rollen ?? []) dazu(r.name, r.tags);
  if ("erzeuger" in o) for (const r of o.erzeuger?.bezugsFlaechen ?? []) {
    dazu(r.rolle, [r.tag]);
    if (o.erzeuger?.art === "quader") dazu(r.rolle.replace(/^wand-/, ""), [r.tag]);
    if (o.erzeuger?.art === "zylinder") dazu(r.rolle === "unten" ? "boden" : r.rolle === "oben" ? "deckel" : r.rolle, [r.tag]);
  }
  return [...aus].map(([name, tags]) => ({ name, tags }));
}
export function rollenNachfuehren(rollen: readonly Rolle[], historien: readonly (TagHistorie | null | undefined)[]) {
  const karten = historien.filter((h) => !!h).map((h) => new Map(h.abbildung));
  const verloren: string[] = [];
  const neu = rollen.flatMap((r) => {
    let tags = [...r.tags];
    for (const m of karten) tags = [...new Set(tags.flatMap((t) => m.get(t) ?? [t]))];
    if (!tags.length) { verloren.push(r.name); return []; }
    return [{ name: r.name, tags }];
  });
  return { rollen: neu, verloren };
}
export function rollenVereinen(ziel: readonly Rolle[], werkzeuge: readonly { rollen: Rolle[]; name: string; historien: (TagHistorie | null | undefined)[] }[]): Rolle[] {
  const aus = new Map(ziel.map((r) => [r.name, [...r.tags]]));
  for (const w of werkzeuge) {
    const praefix = w.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "werkzeug";
    for (const r of rollenNachfuehren(w.rollen, w.historien).rollen) {
      const name = `${praefix}.${r.name}`;
      aus.set(name, [...new Set([...(aus.get(name) ?? []), ...r.tags])]);
    }
  }
  return [...aus].slice(0, 256).map(([name, tags]) => ({ name, tags }));
}
