const nativ = await (await import(new URL("../../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
const kurve = (await nativ.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[0, 0, 0], [60, 0, 0], [60, 40, 0], [0, 40, 0]] } })).kurve;
for (const [name, d] of [["ohne", undefined], ["+z", [0, 0, 1]], ["+z*2", [0, 0, 2]], ["-z", [0, 0, -1]]] as const) {
  const r = await nativ.anfrage("hochziehen", { profil: kurve, hoehe: 5, richtung: d });
  const i = await nativ.anfrage("info", { handle: r.koerper });
  console.log(name, i.volumen, i.min, i.max);
}
process.exit(0);
