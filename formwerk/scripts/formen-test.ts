// Tests für Etappe 1a (Drehkörper & Übergang/Loft) und Etappe 1b (Sweep & Körper teilen) gegen WASM oder fwkern:
//   1–8.  Drehkörper (360°/180°/freie Achse/Esc/versetzte Ebene) & Loft (gerade/glatt/Rechtecke)
//   9–12. Sweep (Kreis entlang Polylinie, L-Polylinie ecken=eckig vs. rund, Hohlprofil/Rohr, Esc)
//   13–17. Teilen (beide Seiten + Flächenfarben + Undo/Redo, nur unten, Konstruktionsebene, verschobener/gedrehter Körper in Einzel-Gruppe, Esc)
//   node scripts/formen-test.ts [--kern=nativ]

import assert from "node:assert/strict";
import { ebenenStarten } from "../src/app/ebenen.ts";
import { hilfslinien, vorschauKoerper } from "../src/app/hilfen.ts";
import { regionenAktuell, regionenStarten } from "../src/app/regionen.ts";
import { kernSetzen, laden, rueckgaengig, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, anforderung, antworten, type Antwort, meldung, starten } from "../src/befehle/rahmen.ts";
import type { KernV2, Vec3 } from "../src/kern2/protokoll.ts";
import { leereSzene, mitObjekt, neueId, type SzObjekt } from "../src/szene/szene.ts";
import { drehung, EINS, matMal, verschiebung } from "../src/werkzeuge/mathe.ts";
import { ebenenBefehleAnmelden } from "../src/werkzeuge/ebenen.ts";
import { DREHEN_KOERPER_ID, formenAnmelden, LOFT_ID, SWEEP_ID, TEILEN_ID } from "../src/werkzeuge/formen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}

const kern = await kernLaden();
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
formenAnmelden();
ebenenBefehleAnmelden();
regionenStarten();
ebenenStarten();

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"}, aktiv: ${aktiv.value?.id ?? "–"})`);
    await schlaf(2);
  }
}

async function bedienen(id: string, ...liste: Antwort[]): Promise<void> {
  meldung.value = null;
  const lauf = starten(id);
  for (const a of liste) {
    await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    antworten(a);
  }
  await Promise.race([
    lauf,
    schlaf(10000).then(() => {
      throw new Error(`Befehl ${id} hängt nach Antworten (Anforderung: ${anforderung.value?.hinweis ?? "–"}, Meldung: ${meldung.value?.text ?? "–"})`);
    }),
  ]);
}

const pt = (p: Vec3, objekt?: string): Antwort => ({ art: "punkt", punkt: { p, ...(objekt && { objekt }) } });
const nahe = (a: number, b: number, rel = 1e-3) => Math.abs(a - b) <= Math.max(1e-4, Math.abs(b) * rel);
const koerper = () => [...zustand.value.szene.objekte.values()].filter((o): o is Extract<SzObjekt, { art: "koerper" }> => o.art === "koerper");

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  laden({ szene: leereSzene(), auswahl: { objekte: [], teile: [] } });
  await f();
  n++;
  console.log(`✓ [${kernArt}] ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};

await test("1. Drehkörper 360° um Y: analytisches Volumen & Hülle, Undo/Redo", async () => {
  await bedienen("kurven.rechteck", pt([10, 0, 0]), { art: "werte", werte: [10, 15] });
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  await bedienen(DREHEN_KOERPER_ID, { art: "wahl", gruppe: "achse", wert: "y" }, { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 1);
  const info = await kern.anfrage("info", { handle: ks[0].handle });
  assert.ok(info.gueltig);
  const sollV = Math.PI * (20 * 20 - 10 * 10) * 15;
  assert.ok(nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
  assert.ok(nahe(info.min[0], -20) && nahe(info.max[0], 20) && nahe(info.min[1], 0) && nahe(info.max[1], 15) && nahe(info.min[2], -20) && nahe(info.max[2], 20));
  rueckgaengig();
  assert.equal(koerper().length, 0);
  wiederholen();
  assert.equal(koerper().length, 1);
});

await test("2. Drehkörper 180° um Y: halbes Volumen", async () => {
  await bedienen("kurven.rechteck", pt([10, 0, 0]), { art: "werte", werte: [10, 15] });
  await regionenAktuell();
  await bedienen(DREHEN_KOERPER_ID, { art: "wahl", gruppe: "achse", wert: "y" }, { art: "feld", feld: "winkel", wert: 180 }, { art: "fertig" });
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  const sollV = (Math.PI * (20 * 20 - 10 * 10) * 15) / 2;
  assert.ok(info.gueltig && nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
});

await test("3. Drehkörper um freie Linie (x = 5): R = 15, r = 5", async () => {
  await bedienen("kurven.polylinie", pt([5, 0, 0]), pt([5, 20, 0]), { art: "fertig" });
  const linieId = zustand.value.auswahl.objekte[0];
  await bedienen("kurven.rechteck", pt([10, 0, 0]), { art: "werte", werte: [10, 15] });
  await regionenAktuell();
  await bedienen(DREHEN_KOERPER_ID, pt([5, 10, 0], linieId), { art: "fertig" });
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  const sollV = Math.PI * (15 * 15 - 5 * 5) * 15;
  assert.ok(info.gueltig && nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
});

await test("4. Drehkörper Abbruch (Esc): keine Vorschau, keine Hilfslinien, kein Schritt", async () => {
  await bedienen("kurven.rechteck", pt([10, 0, 0]), { art: "werte", werte: [10, 15] });
  await regionenAktuell();
  const lauf = starten(DREHEN_KOERPER_ID);
  await warteAuf(() => anforderung.value, "Anforderung");
  abbrechen();
  await lauf;
  assert.equal(koerper().length, 0);
  assert.equal(vorschauKoerper.value, null);
  assert.equal(hilfslinien.value.length, 0);
});

await test("5. Loft (gerade): Kegelstumpf R=20 → R=10, h=30 analytisch", async () => {
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [20] });
  await bedienen("ebene.versetzt", pt([0, 0, 0]), { art: "werte", werte: [30] });
  const ebeneId = zustand.value.auswahl.objekte[0];
  await bedienen("kurven.kreis", pt([0, 0, 30], ebeneId), { art: "werte", werte: [10] });
  const rs = await regionenAktuell();
  assert.equal(rs.length, 2);
  laden({ szene: zustand.value.szene, auswahl: { objekte: [], teile: [] } });
  await bedienen(LOFT_ID, pt([0, 0, 0], rs[0].id), pt([0, 0, 30], rs[1].id), { art: "wahl", gruppe: "form", wert: "gerade" }, { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 1);
  const info = await kern.anfrage("info", { handle: ks[0].handle });
  const sollV = (Math.PI * 30 * (20 * 20 + 20 * 10 + 10 * 10)) / 3;
  assert.ok(info.gueltig && nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
  assert.ok(nahe(info.min[0], -20) && nahe(info.max[0], 20) && nahe(info.min[2], 0) && nahe(info.max[2], 30));
});

await test("6. Loft (glatt): drei Kreise Z=0/20/40, Undo/Redo", async () => {
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [15] });
  await bedienen("ebene.versetzt", pt([0, 0, 0]), { art: "werte", werte: [20] });
  const e1 = zustand.value.auswahl.objekte[0];
  await bedienen("kurven.kreis", pt([0, 0, 20], e1), { art: "werte", werte: [25] });
  await bedienen("ebene.versetzt", pt([0, 0, 0]), { art: "werte", werte: [40] });
  const e2 = zustand.value.auswahl.objekte[0];
  await bedienen("kurven.kreis", pt([0, 0, 40], e2), { art: "werte", werte: [10] });
  const rs = await regionenAktuell();
  assert.equal(rs.length, 3);
  laden({ szene: zustand.value.szene, auswahl: { objekte: [], teile: [] } });
  await bedienen(LOFT_ID, pt([0, 0, 0], rs[0].id), pt([0, 0, 20], rs[1].id), pt([0, 0, 40], rs[2].id), { art: "fertig" });
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(info.gueltig && info.volumen > 30_000, `Volumen ${info.volumen}`);
  rueckgaengig();
  assert.equal(koerper().length, 0);
  wiederholen();
  assert.equal(koerper().length, 1);
});

await test("7. Loft mit Rechtecken (Rand-Spline-Pfad)", async () => {
  await bedienen("kurven.rechteck", pt([-15, -10, 0]), pt([15, 10, 0]));
  await bedienen("ebene.versetzt", pt([0, 0, 0]), { art: "werte", werte: [25] });
  const e1 = zustand.value.auswahl.objekte[0];
  await bedienen("kurven.rechteck", pt([-10, -8, 25], e1), pt([10, 8, 25], e1));
  const rs = await regionenAktuell();
  assert.equal(rs.length, 2);
  laden({ szene: zustand.value.szene, auswahl: { objekte: [], teile: [] } });
  await bedienen(LOFT_ID, pt([0, 0, 0], rs[0].id), pt([0, 0, 25], rs[1].id), { art: "wahl", gruppe: "form", wert: "gerade" }, { art: "fertig" });
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(info.gueltig && info.volumen > 5000, `Volumen ${info.volumen}`);
  assert.ok(nahe(info.min[2], 0, 1e-2) && nahe(info.max[2], 25, 1e-2));
});

await test("8. Drehkörper auf versetzter Ebene (Z = 30): Achse automatisch in der Profilebene", async () => {
  await bedienen("ebene.versetzt", pt([0, 0, 0]), { art: "werte", werte: [30] });
  const ebeneId = zustand.value.auswahl.objekte[0];
  await bedienen("kurven.rechteck", pt([10, 0, 30], ebeneId), { art: "werte", werte: [10, 15] });
  await regionenAktuell();
  await bedienen(DREHEN_KOERPER_ID, { art: "wahl", gruppe: "achse", wert: "y" }, { art: "fertig" });
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  const sollV = Math.PI * (20 * 20 - 10 * 10) * 15;
  assert.ok(info.gueltig && nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
  assert.ok(nahe(info.min[2], 10) && nahe(info.max[2], 50), `Z-Hülle ${info.min[2]}..${info.max[2]}`);
});

async function pfadKurve(punkte: Vec3[]): Promise<string> {
  const { kurve } = await kern.anfrage("kurve", { def: { art: "polylinie", punkte, geschlossen: false } });
  const id = neueId();
  laden({
    szene: mitObjekt(zustand.value.szene, {
      id,
      name: "Pfad",
      art: "kurve",
      handle: kurve,
      platzierung: EINS,
      sichtbar: true,
      gesperrt: false,
    }),
    auswahl: { objekte: [], teile: [] },
  });
  return id;
}

await test("9. Sweep: Kreis R=5 entlang vertikaler Polylinie h=40 (analytisch, Undo/Redo)", async () => {
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [5] });
  const pfadId = await pfadKurve([[0, 0, 0], [0, 0, 40]]);
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  await bedienen(SWEEP_ID, pt([0, 0, 0], rs[0].id), pt([0, 0, 20], pfadId), { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 1);
  const info = await kern.anfrage("info", { handle: ks[0].handle });
  const sollV = Math.PI * 25 * 40;
  assert.ok(info.gueltig && nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
  rueckgaengig();
  assert.equal(koerper().length, 0);
  wiederholen();
  assert.equal(koerper().length, 1);
});

await test("10. Sweep: L-Polylinie ecken=eckig vs. ecken=rund", async () => {
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [4] });
  const pfadId = await pfadKurve([[0, 0, 0], [0, 0, 30], [30, 0, 30]]);
  const rs = await regionenAktuell();
  assert.equal(rs.length, 1);
  await bedienen(SWEEP_ID, pt([0, 0, 0], rs[0].id), pt([0, 0, 15], pfadId), { art: "wahl", gruppe: "ecken", wert: "eckig" }, { art: "fertig" });
  const infoEckig = await kern.anfrage("info", { handle: koerper()[0].handle });
  assert.ok(infoEckig.gueltig && infoEckig.volumen > 2500);
  await bedienen(SWEEP_ID, pt([0, 0, 0], rs[0].id), pt([0, 0, 15], pfadId), { art: "wahl", gruppe: "ecken", wert: "rund" }, { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 2);
  const infoRund = await kern.anfrage("info", { handle: ks[1].handle });
  assert.ok(infoRund.gueltig && infoRund.volumen > 2500);
  assert.ok(Math.abs(infoRund.volumen - infoEckig.volumen) > 5, `eckig=${infoEckig.volumen} vs rund=${infoRund.volumen}`);
});

await test("11. Sweep: Hohlprofil (Kreisring R=8 / r=5) entlang Pfad h=30 → Rohr", async () => {
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [8] });
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [5] });
  const pfadId = await pfadKurve([[0, 0, 0], [0, 0, 30]]);
  const rs = await regionenAktuell();
  let ring = rs[0];
  for (const r of rs) {
    const ri = await kern.anfrage("info", { handle: r.handle });
    if (nahe(ri.flaechen[0]?.flaeche ?? 0, Math.PI * (64 - 25), 1e-2)) {
      ring = r;
      break;
    }
  }
  assert.ok(ring, "Kreisring-Region erwartet");
  await bedienen(SWEEP_ID, pt([6.5, 0, 0], ring.id), pt([0, 0, 15], pfadId), { art: "fertig" });
  const info = await kern.anfrage("info", { handle: koerper()[0].handle });
  const sollV = Math.PI * (64 - 25) * 30;
  assert.ok(info.gueltig && nahe(info.volumen, sollV), `Volumen ${info.volumen} ≠ ${sollV}`);
});

await test("12. Sweep Abbruch (Esc): keine Vorschau, keine Hilfslinien, kein Schritt", async () => {
  await bedienen("kurven.kreis", pt([0, 0, 0]), { art: "werte", werte: [5] });
  const pfadId = await pfadKurve([[0, 0, 0], [0, 0, 30]]);
  const rs = await regionenAktuell();
  const lauf = starten(SWEEP_ID);
  await warteAuf(() => anforderung.value, "Profil-Anforderung");
  antworten(pt([0, 0, 0], rs[0].id));
  await warteAuf(() => anforderung.value?.hinweis.includes("Pfad"), "Pfad-Anforderung");
  antworten(pt([0, 0, 15], pfadId));
  await warteAuf(() => vorschauKoerper.value, "Sweep-Vorschau");
  abbrechen();
  await lauf;
  assert.equal(koerper().length, 0);
  assert.equal(vorschauKoerper.value, null);
  assert.equal(hilfslinien.value.length, 0);
});

await test("13. Teilen: Quader 20×20×20 quer zu Z (beide Seiten), Flächenfarben erhalten, Undo/Redo", async () => {
  await bedienen("koerper.quader", pt([0, 0, 0]), { art: "werte", werte: [20, 20] }, { art: "werte", werte: [20] });
  const orig = koerper()[0];
  const origInfo = await kern.anfrage("info", { handle: orig.handle });
  // Alle Flächen einfärben, um farbenNachfuehren zu prüfen
  const farben: [number, string][] = origInfo.flaechen.map((f) => [f.tag, "#ff5500"]);
  const gefaerbt = { ...orig, flaechenFarben: farben };
  laden({ szene: mitObjekt(zustand.value.szene, gefaerbt), auswahl: { objekte: [orig.id], teile: [] } });
  await bedienen(TEILEN_ID, { art: "wahl", gruppe: "ebene", wert: "z" }, { art: "feld", feld: "lage", wert: 6 }, { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 2);
  const i0 = await kern.anfrage("info", { handle: ks[0].handle });
  const i1 = await kern.anfrage("info", { handle: ks[1].handle });
  assert.ok(i0.gueltig && i1.gueltig);
  const vols = [i0.volumen, i1.volumen].sort((a, b) => a - b);
  assert.ok(nahe(vols[0], 2400) && nahe(vols[1], 5600), `Volumina ${vols}`);
  assert.ok(ks[0].flaechenFarben.length > 0, "Flächenfarben Seite 1");
  assert.ok(ks[1].flaechenFarben.length > 0, "Flächenfarben Seite 2");
  rueckgaengig();
  assert.equal(koerper().length, 1);
  assert.equal(koerper()[0].id, orig.id);
  wiederholen();
  assert.equal(koerper().length, 2);
});

await test("14. Teilen: Quader quer zu Z (nur unten behalten)", async () => {
  await bedienen("koerper.quader", pt([0, 0, 0]), { art: "werte", werte: [20, 20] }, { art: "werte", werte: [20] });
  await bedienen(
    TEILEN_ID,
    { art: "wahl", gruppe: "ebene", wert: "z" },
    { art: "feld", feld: "lage", wert: 5 },
    { art: "wahl", gruppe: "behalten", wert: "unten" },
    { art: "fertig" },
  );
  const ks = koerper();
  assert.equal(ks.length, 1);
  const info = await kern.anfrage("info", { handle: ks[0].handle });
  assert.ok(info.gueltig && nahe(info.volumen, 2000), `Volumen ${info.volumen} ≠ 2000`);
  assert.ok(nahe(info.max[2], 5), `max Z ${info.max[2]} ≠ 5`);
});

await test("15. Teilen: Quader an Konstruktionsebene (ebene.versetzt Z=8)", async () => {
  await bedienen("ebene.versetzt", pt([0, 0, 0]), { art: "werte", werte: [8] });
  const ebeneId = zustand.value.auswahl.objekte[0];
  laden({ szene: zustand.value.szene, auswahl: { objekte: [], teile: [] } });
  await bedienen("koerper.quader", pt([0, 0, 0]), { art: "werte", werte: [20, 20] }, { art: "werte", werte: [20] });
  const kId = koerper()[0].id;
  laden({ szene: zustand.value.szene, auswahl: { objekte: [kId], teile: [] } });
  await bedienen(TEILEN_ID, pt([10, 10, 8], ebeneId), { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 2);
  const vols = (await Promise.all(ks.map((k) => kern.anfrage("info", { handle: k.handle })))).map((i) => i.volumen).sort((a, b) => a - b);
  assert.ok(nahe(vols[0], 3200) && nahe(vols[1], 4800), `Volumina ${vols}`);
});

await test("16. Teilen: Verschobener & gedrehter Körper in Einzel-Gruppe (Gruppe bleibt erhalten)", async () => {
  await bedienen("koerper.quader", pt([0, 0, 0]), { art: "werte", werte: [20, 20] }, { art: "werte", werte: [20] });
  const orig = koerper()[0];
  const platz = matMal(verschiebung([100, 50, 10]), drehung([0, 0, 1], 45));
  const grpId = "grp_test_teilen";
  const szMitGrp = {
    ...mitObjekt(zustand.value.szene, { ...orig, platzierung: platz, gruppe: grpId }),
    gruppen: [{ id: grpId, name: "Testgruppe", sichtbar: true, gesperrt: false, offen: true }],
  };
  laden({ szene: szMitGrp, auswahl: { objekte: [orig.id], teile: [] } });
  // Quader liegt in Z von 10..30 (verschoben um +10 in Z); Schnitt bei Z=18 → 8 mm (3200) & 12 mm (4800)
  await bedienen(TEILEN_ID, { art: "wahl", gruppe: "ebene", wert: "z" }, { art: "feld", feld: "lage", wert: 18 }, { art: "fertig" });
  const ks = koerper();
  assert.equal(ks.length, 2);
  assert.equal(zustand.value.szene.gruppen.length, 1, "Einzel-Gruppe muss erhalten bleiben");
  assert.equal(ks[0].gruppe, grpId);
  assert.equal(ks[1].gruppe, grpId);
  const vols = (await Promise.all(ks.map((k) => kern.anfrage("info", { handle: k.handle })))).map((i) => i.volumen).sort((a, b) => a - b);
  assert.ok(nahe(vols[0], 3200) && nahe(vols[1], 4800), `Volumina ${vols}`);
});

await test("17. Teilen Abbruch (Esc): keine Vorschau, keine Hilfslinien, Original unverändert", async () => {
  await bedienen("koerper.quader", pt([0, 0, 0]), { art: "werte", werte: [20, 20] }, { art: "werte", werte: [20] });
  const origId = koerper()[0].id;
  const lauf = starten(TEILEN_ID);
  await warteAuf(() => anforderung.value && hilfslinien.value.length > 0, "Teilen-Anforderung + Hilfslinien");
  antworten({ art: "wahl", gruppe: "behalten", wert: "unten" });
  await warteAuf(() => vorschauKoerper.value, "Teilen-Vorschau");
  abbrechen();
  await lauf;
  assert.equal(koerper().length, 1);
  assert.equal(koerper()[0].id, origId);
  assert.equal(vorschauKoerper.value, null);
  assert.equal(hilfslinien.value.length, 0);
});

console.log(`\n${n} Formen-Tests [${kernArt}] grün`);
process.exit(0);
