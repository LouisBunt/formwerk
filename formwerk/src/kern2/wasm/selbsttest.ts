// Selbsttest des WASM-Kerns beim Start: ein kleiner Körper muss sich bauen, messen, schreiben und
// wieder lesen lassen (brep-bin für den Vorrat des Ersatz-Workers, brep-text für Projekte und K6), bevor der Worker als
// bereit gilt. Schlägt etwas fehl – OpenCascade unvollständig geladen, eine Bindung fehlt, der Speicher ist beschädigt –,
// gibt es einen klaren Fehler statt eines halb funktionierenden Kerns.
// Eigene Kern-Instanz: der Kern, der danach rechnet, beginnt seine Handle- und Tag-Zähler bei 1 (K6 und die
// Wiederherstellung legen Shapes unter ihren alten Nummern ab, die nur ab dem Zähler frei sind).

import { type KernV2, KernFehler, type Vec3 } from "../protokoll.ts";
import { tr } from "../../sprache/sprache.ts";

export const SELBSTTEST_TEXT = tr("Der Rechenkern hat seinen Selbsttest nicht bestanden");

export async function selbsttest(kern: KernV2): Promise<{ ms: number }> {
  const t0 = performance.now();
  const pruefen = (ok: boolean, was: string) => {
    if (!ok) throw new Error(was);
  };
  const nahe = (a: Vec3, b: Vec3) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
  try {
    const q = (await kern.anfrage("primitiv", { def: { art: "quader", ecke: [1, 2, 3], groesse: [10, 20, 30] } })).koerper;
    const i = await kern.anfrage("info", { handle: q });
    pruefen(Math.abs(i.volumen - 6000) < 1e-6, tr`Volumen ${i.volumen} statt 6000`);
    pruefen(i.gueltig && i.flaechen.length === 6 && i.kanten.length === 12, tr`${i.flaechen.length} Flächen und ${i.kanten.length} Kanten statt 6 und 12`);
    const h = await kern.anfrage("huelle", { handle: q });
    pruefen(nahe(h.min, [1, 2, 3]) && nahe(h.max, [11, 22, 33]), tr`Hülle ${JSON.stringify(h)}`);
    const tags = (x: { flaechen: { tag: number }[]; kanten: { tag: number }[] }) => JSON.stringify([x.flaechen.map((f) => f.tag), x.kanten.map((k) => k.tag)]);
    for (const format of ["brep-bin", "brep-text"] as const) {
      const s = await kern.anfrage("schreiben", { handle: q, format });
      pruefen(s.format === format && s.daten.byteLength > 0, tr`${format}: nichts geschrieben`);
      const l = (await kern.anfrage("lesen", { daten: s.daten, format: s.format, flaechenTags: s.flaechenTags, kantenTags: s.kantenTags })).handle;
      const j = await kern.anfrage("info", { handle: l });
      pruefen(Math.abs(j.volumen - 6000) < 1e-6 && tags(j) === tags(i), tr`${format}: gelesen Volumen ${j.volumen}, Tags ${tags(j) === tags(i) ? "gleich" : "anders"}`);
    }
    await kern.anfrage("aufraeumen", { lebend: [] });
  } catch (e) {
    const grund = e instanceof Error ? e.message : String(e);
    throw new KernFehler({ code: "kern_abgestuerzt", text: `${SELBSTTEST_TEXT}: ${grund}`, details: { selbsttest: true, beschaedigt: true } });
  }
  return { ms: performance.now() - t0 };
}
