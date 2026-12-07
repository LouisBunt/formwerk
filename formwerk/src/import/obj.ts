// OBJ lesen (wie Blender): „v“ Punkte, „f“ Flächen (auch v/vt/vn und negative Indizes),
// „o“ beginnt ein neues Objekt (je Objekt ein Teil). Vielecke (auch konkave) per Ohrenschneiden zerlegt. Achsen/Einheit rechnet erst
// der Import um (OBJ ist meist Y oben). Normalen, Texturen und Materialien werden nicht gebraucht.

import { type NetzTeil, vieleckDreiecke } from "./netzteile.ts";
import { tr } from "../sprache/sprache.ts";

const fehler = (text: string) => Object.assign(new Error(text), { code: "ungueltige_eingabe" });

export function objLesen(text: string, name = "OBJ"): { teile: NetzTeil[]; warnungen: string[] } {
  const v: number[] = [];
  const teile: { name: string; flaechen: number[][] }[] = [];
  let aktuell: { name: string; flaechen: number[][] } | null = null;
  let falsch = 0;
  let zeilenNr = 0;
  for (const roh of text.split(/\r?\n/)) {
    zeilenNr++;
    const z = roh.trim();
    if (!z || z[0] === "#") continue;
    const teil = z.split(/\s+/);
    const art = teil[0];
    if (art === "v") {
      const x = Number(teil[1]), y = Number(teil[2]), zz = Number(teil[3]);
      if (![x, y, zz].every(Number.isFinite)) throw fehler(tr`„${name}“, Zeile ${zeilenNr}: ungültiger Punkt`);
      v.push(x, y, zz);
    } else if (art === "o") {
      aktuell = { name: teil.slice(1).join(" ") || tr`Teil ${teile.length + 1}`, flaechen: [] };
      teile.push(aktuell);
    } else if (art === "f") {
      if (!aktuell) {
        aktuell = { name: "", flaechen: [] };
        teile.push(aktuell);
      }
      const n = v.length / 3;
      const idx: number[] = [];
      let ok = teil.length >= 4;
      for (const t of teil.slice(1)) {
        const i = parseInt(t.split("/")[0], 10);
        const j = i < 0 ? n + i : i - 1; // negativ: relativ zum bisher gelesenen Ende
        if (!Number.isInteger(i) || i === 0 || j < 0 || j >= n) {
          ok = false;
          break;
        }
        idx.push(j);
      }
      if (ok) aktuell.flaechen.push(idx);
      else falsch++;
    }
  }
  const warnungen: string[] = [];
  if (falsch) warnungen.push(tr`${falsch} Flächen mit ungültigen Punktnummern verworfen`);
  const aus: NetzTeil[] = [];
  for (const t of teile) {
    if (!t.flaechen.length) continue;
    // Eigene Punktliste je Teil (nur die benutzten Punkte)
    const neu = new Map<number, number>();
    const pos: number[] = [];
    const ind: number[] = [];
    const nr = (j: number) => {
      let k = neu.get(j);
      if (k === undefined) {
        k = pos.length / 3;
        neu.set(j, k);
        pos.push(v[3 * j], v[3 * j + 1], v[3 * j + 2]);
      }
      return k;
    };
    for (const f of t.flaechen) for (const j of vieleckDreiecke(v, f)) ind.push(nr(j)); // auch konkave Vielecke
    aus.push({ name: t.name, positionen: Float32Array.from(pos), indizes: Uint32Array.from(ind) });
  }
  if (!aus.length) throw fehler(tr`„${name}“ enthält keine Flächen${v.length ? tr` (nur ${v.length / 3} Punkte)` : ""}`);
  return { teile: aus, warnungen };
}
