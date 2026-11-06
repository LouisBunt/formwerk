// Drehen und Skalieren (F11 A3, entwurf/funktionen/F11-praezision.md „Tests“, greifen-synthese L12) ohne Oberfläche,
// gegen WASM oder fwkern – Quader 40 × 20 × 5 ab dem Ursprung (Hüllenmitte (20; 10; 2,5)), Sollwerte analytisch:
// 1. R „90“ um Z → Hülle (10,−10,0)–(30,30,5) exakt, Platzierung mit exakten 0/±1, einbacken wirft nicht; ein Schritt
//    „Drehen Z +90°“, Rückgängig/Wiederholen; Esc ohne Reste (keine Vorschau, kein Schritt)
// 2. „x“, „90“ auf dem Bett → hochkant (0; 7,5; 0)–(40; 12,5; 20), Hinweis „auf dem Boden gehalten“; „b“ + Punkt → Drehpunkt;
//    die Vorschau hält schon auf dem Boden („· auf dem Boden“), schwebend nicht
// 3. Raster: Bildwinkel 37° → 30°; fein ab dort plus 8° Maus → 30,8° → 31°; Klick übernimmt 31°; Strg → 37° exakt
// 4. Ring Z von unten gesehen (Blick +Z) → gleiche Mausdrehung, entgegengesetztes θ; Zahlenmodus (Klick am Ring) „45“
// 5. Skalieren ×2 um die Unterseite → Volumen ×8, min z bleibt; „Breite 80“ bei 40 → ×2; 150 %; 0 → „Faktor zu klein“;
//    Maus: Abstandsverhältnis 1,37 → ×1,35, fein → ×1,36, Strg → ×1,37; eine Ebene mit Bezug folgt
// 6. Erzeuger (Gehäuse): nach Drehen bearbeitbar, nach Skalieren gesperrt („skaliert“); Druckhilfe: um Z → wandert mit,
//    um X → veraltet
// 7. Kurve dreht samt Ebene (auf dem Bett gehalten); fixierte Ebene dreht um ihren Ursprung
// 8. Zeit: je Mausbewegung (nur Matrizen) p95 ≤ 4 ms ohne Kernaufruf; Tasten R/S belegt, b ohne Konflikt mit x/y/z
// Die Fern-Beispiele (befehle/skript.ts) laufen in fern-befehl-test.ts.
//   node scripts/drehen-test.ts [--kern=nativ]
import { weltHuelle } from "../src/skizze/skizze.ts";
import assert from "node:assert/strict";
import { ebenenStarten } from "../src/app/ebenen.ts";
import { anzeigeMinZSetzen, bildPunktSetzen, blickRichtungSetzen, drehSektor, vorschauBewegung, zugAnzeige } from "../src/app/hilfen.ts";
import { alsZustand } from "../src/app/projekt.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, laden, offeneAnfragen, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, type Antwort, antworten, meldung, type Punkt, starten, zahlLesen } from "../src/befehle/rahmen.ts";
import { nachschlagen, STANDARD } from "../src/befehle/tasten.ts";
import { erzeugerBearbeitenAnmelden, erzeugerMethodenAnmelden } from "../src/erzeuger/ablauf.ts";
import { GEHAEUSE_BEFEHL, gehaeuseAnmelden } from "../src/erzeuger/gehaeuse/befehl.ts";
import { bearbeitbar } from "../src/erzeuger/registry.ts";
import type { KernV2, Matrix4, Vec3 } from "../src/kern2/protokoll.ts";
import type { EbenenObjekt } from "../src/szene/ebenen.ts";
import { leereSzene, type SzObjekt } from "../src/szene/szene.ts";
import { ebeneFixieren, ebenenBefehleAnmelden } from "../src/werkzeuge/ebenen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { anwenden } from "../src/werkzeuge/mathe.ts";
import { DREHEN_ID, SKALIEREN_ID, transformAnmelden } from "../src/werkzeuge/transform.ts";
import { einstellen } from "../src/zustand/einstellungen.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
// Kernaufrufe zählen (8.: je Mausbewegung keiner)
const kern = await kernLaden();
let kernAufrufe = 0;
const anfrage = kern.anfrage.bind(kern);
kern.anfrage = ((art: never, daten: never, o?: never) => (kernAufrufe++, anfrage(art, daten, o))) as KernV2["anfrage"];
kernSetzen(kern);
katalogAnmelden();
grundwerkzeugeAnmelden();
transformAnmelden();
ebenenBefehleAnmelden();
erzeugerBearbeitenAnmelden();
erzeugerMethodenAnmelden();
gehaeuseAnmelden();
regionenStarten();
ebenenStarten();
einstellen("winkelRaster", 15);

// Ansicht als Attrappe: orthografisch von oben, 1 mm = 10 px, Welt (0, 0) bei Bildpunkt (500, 500), y nach unten
let blick: Vec3 = [0, 0, 1]; // vom Ziel zur Kamera
blickRichtungSetzen(() => blick);
bildPunktSetzen((p) => ({ x: 500 + p[0] * 10, y: 500 - p[1] * 10 }));

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ [${kernArt}] ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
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
async function bedienen(id: string, o: { parameter?: unknown } = {}, ...liste: Antwort[]): Promise<Anforderung[]> {
  meldung.value = null;
  const lauf = starten(id, o);
  const gesehen: Anforderung[] = [];
  for (const a of liste) {
    const f = await warteAuf(() => anforderung.value, `Anforderung in ${id}`);
    gesehen.push(f);
    antworten(a);
    await warteAuf(() => anforderung.value !== f || !aktiv.value, "nächster Schritt");
  }
  const r = await lauf;
  if (r.status !== "fertig") throw new Error(`${id}: ${r.status} ${r.meldung ?? ""}`);
  assert.equal(aktiv.value, null, `${id} läuft noch`);
  return gesehen;
}
const klick = (p: Vec3, extra: Partial<Punkt> = {}): Antwort => ({ art: "punkt", punkt: { p, ...extra } });
const tippen = (...werte: number[]): Antwort => ({ art: "werte", werte });
const wahl = (wert: string): Antwort => ({ art: "wahl", wert });
type K = Extract<SzObjekt, { art: "koerper" }>;
const objekte = () => [...zustand.value.szene.objekte.values()];
const neueste = <T extends SzObjekt["art"]>(art: T) => objekte().filter((o): o is Extract<SzObjekt, { art: T }> => o.art === art).at(-1)!;
const objekt = <T extends SzObjekt = K>(id: string) => zustand.value.szene.objekte.get(id) as T;
const nahe = (a: readonly number[], b: readonly number[], tol = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol);
async function ruhe() {
  await schlaf(20);
  await warteAuf(() => offeneAnfragen() === 0 && !aktiv.value, "Ruhe");
}
async function neueSzene() {
  laden(alsZustand(leereSzene()));
  await ruhe();
}
const waehlen = (...ids: string[]) => uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: ids, teile: [] } }, true);
// Quader 40 × 20 × 5 ab (x, y)
async function quader(x = 0, y = 0, b = 40, t = 20, h = 5): Promise<K> {
  await bedienen("koerper.quader", {}, klick([x, y, 0]), tippen(b, t), tippen(h));
  const q = neueste("koerper");
  waehlen(q.id);
  return q;
}
// Hülle und Volumen in Weltlage (eingebacken, wie Auf Bett legen)
async function welt(o: { handle: number; platzierung: Matrix4 }) {
  const h = (await k().anfrage("einbacken", { handle: o.handle, matrix: o.platzierung })).handle;
  return k().anfrage("info", { handle: h });
}
const istHuelle = async (o: K, min: Vec3, max: Vec3, was: string, tol = 1e-9) => {
  const i = await welt(o);
  assert.ok(nahe(i.min, min, tol) && nahe(i.max, max, tol), `${was}: Hülle ${JSON.stringify([i.min, i.max])}, erwartet ${JSON.stringify([min, max])}`);
  return i;
};
// Bildpunkt im Winkel w (Grad, gegen den Uhrzeiger) und Abstand r (px) um c
const imBild = (c: { x: number; y: number }, w: number, r = 100) => ({ x: c.x + r * Math.cos((w * Math.PI) / 180), y: c.y - r * Math.sin((w * Math.PI) / 180) });
const MITTE_BILD = { x: 700, y: 400 }; // (20, 10) im Bild
// Bewegung an die offene Frage (wie die Ansicht: Punkt mit Bildstelle, Umschalt = fein, Strg = frei)
const bewegen = (b: { x: number; y: number }, mod: { fein?: boolean; frei?: boolean } = {}) => {
  const f = anforderung.value;
  assert.ok(f?.beiBewegung, "Frage mit beiBewegung");
  f.beiBewegung({ p: [0, 0, 0], bildschirm: b, fein: !!mod.fein, frei: !!mod.frei });
};
// Winkel der Vorschau (Grad) um Z bzw. Faktor der Vorschau-Matrix
const vorschauWinkel = () => {
  const m = vorschauBewegung.value?.matrix;
  return m ? (Math.atan2(m[1], m[0]) * 180) / Math.PI : 0;
};
const vorschauFaktor = () => {
  const m = vorschauBewegung.value?.matrix;
  return m ? Math.hypot(m[0], m[1], m[2]) : 1;
};
const ohneReste = (was: string) => {
  assert.equal(vorschauBewegung.value, null, `${was}: Vorschau weg`);
  assert.equal(drehSektor.value, null, `${was}: Sektor weg`);
  assert.equal(zugAnzeige.value, null, `${was}: Anzeige weg`);
};

// ══ 1./2. Drehen per Wert ════════════════════════════════════════════════════════════════════════════════

await test("1 R „90“ um Z (Mitte (20,10)) → Hülle (10,−10,0)–(30,30,5) exakt, Einträge 0/±1, ein Schritt, Undo/Redo, Esc ohne Reste", async () => {
  await neueSzene();
  const q = await quader();
  const f = await bedienen(DREHEN_ID, {}, tippen(90));
  assert.equal(f[0].felder[0].name, "Winkel");
  assert.ok(f[0].achsen && f[0].zugEbene && f[0].punkt, "Mausfolge mit Achsen");
  assert.deepEqual(f[0].fang, [], "die Maus misst nur den Bildwinkel");
  const o = objekt(q.id);
  assert.equal(o.handle, q.handle, "nur die Platzierung");
  // Quader-Erzeuger (F13 A3): Rahmen T(20, 10, 0) an der Grundflächen-Mitte → T(c)·R·T(−c)·T(20, 10, 0) = T(20, 10, 0)·R
  assert.deepEqual(q.platzierung, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 10, 0, 1]);
  assert.deepEqual(o.platzierung, [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 20, 10, 0, 1], "T(c)·R·T(−c), 90° exakt");
  await istHuelle(o, [10, -10, 0], [30, 30, 5], "Z 90°");
  // ein Schritt mit Namen, Rückgängig/Wiederholen
  rueckgaengig();
  assert.deepEqual(objekt(q.id).platzierung, q.platzierung);
  wiederholen();
  assert.deepEqual(objekt(q.id).platzierung, o.platzierung);
  // Esc während der Vorschau: keine Reste, kein Schritt
  const vorher = zustand.value;
  const lauf = starten(DREHEN_ID, { parameter: { ids: [q.id], griff: "rz", mitte: [20, 10, 2.5], start: imBild(MITTE_BILD, 0) } });
  await warteAuf(() => anforderung.value, "Frage");
  assert.equal(anforderung.value!.zug, true, "Zug am Ring: Loslassen übernimmt");
  bewegen(imBild(MITTE_BILD, 50));
  assert.ok(vorschauBewegung.value && drehSektor.value && zugAnzeige.value, "Vorschau, Sektor, Anzeige");
  assert.equal(drehSektor.value!.achse, "z");
  abbrechen("nutzer");
  assert.equal((await lauf).status, "abgebrochen");
  ohneReste("Esc");
  assert.equal(zustand.value, vorher, "kein Schritt");
});

await test("2 „x“, „90“ auf dem Bett → hochkant (0;7,5;0)–(40;12,5;20), „auf dem Boden gehalten“; „b“ @0,0,0 → um den Ursprung", async () => {
  await neueSzene();
  const q = await quader();
  await bedienen(DREHEN_ID, {}, { art: "achse", achse: "x" }, tippen(90));
  await istHuelle(objekt(q.id), [0, 7.5, 0], [40, 12.5, 20], "X 90° gehalten");
  assert.match(meldung.value?.text ?? "", /auf dem Boden gehalten/);
  assert.equal(objekt(q.id).platzierung.filter((v, i) => i < 11 && v !== 0 && Math.abs(v) !== 1).length, 0, "Einträge exakt");
  // Schwebt die Auswahl (z = 5), bleibt sie, wo die Drehung sie hinlegt
  await neueSzene();
  const s = await quader();
  await bedienen("transform.verschieben", {}, tippen(0, 0, 5));
  await bedienen(DREHEN_ID, {}, { art: "achse", achse: "x" }, tippen(90));
  await istHuelle(objekt(s.id), [0, 7.5, -2.5], [40, 12.5, 17.5], "X 90° um die Mitte (20, 10, 7,5), nicht gehalten");
  assert.doesNotMatch(meldung.value?.text ?? "", /auf dem Boden gehalten/);
  // b wählt den Drehpunkt per Punkt
  await neueSzene();
  const u = await quader();
  await bedienen(DREHEN_ID, {}, wahl("basis"), klick([0, 0, 0]), tippen(90));
  await istHuelle(objekt(u.id), [-20, 0, 0], [0, 40, 5], "Z 90° um den Ursprung");
});

await test("2b Vorschau um X auf dem Boden: schon gehalten (Anzeige-Netz, „· auf dem Boden“), schwebend nicht; Ergebnis exakt wie 2", async () => {
  // Anzeige-Attrappe: tiefster Punkt der Quader-Ecken nach m · Platzierung (wie Ansicht2.minZ aus dem Netz); lokal liegt
  // der 40 × 20 × 5-Quader um die Grundflächen-Mitte (F13 A3)
  const ecken = (o: K) => [0, 1, 2, 3, 4, 5, 6, 7].map((i): Vec3 => [i & 1 ? 20 : -20, i & 2 ? 10 : -10, i & 4 ? 5 : 0]).map((p) => anwenden(o.platzierung, p));
  anzeigeMinZSetzen((ids, m) => Math.min(...ids.flatMap((id) => ecken(objekt(id)).map((p) => anwenden(m, p)[2]))));
  try {
    for (const schwebt of [false, true]) {
      await neueSzene();
      const q = await quader();
      if (schwebt) await bedienen("transform.verschieben", {}, tippen(0, 0, 5));
      const lauf = starten(DREHEN_ID);
      await warteAuf(() => anforderung.value, "erste Frage");
      antworten({ art: "achse", achse: "x" });
      const f = await warteAuf(() => anforderung.value?.hinweis.startsWith("Drehen um X") && anforderung.value, "Frage um X");
      f.beiEingabe!([90]);
      const m = vorschauBewegung.value!.matrix;
      const z = Math.min(...ecken(objekt(q.id)).map((p) => anwenden(m, p)[2]));
      if (schwebt) {
        assert.ok(Math.abs(z - -2.5) <= 1e-9, `schwebend: um die Mitte (z ${z})`);
        assert.doesNotMatch(zugAnzeige.value!.text, /auf dem Boden/);
      } else {
        assert.ok(Math.abs(z) <= 1e-9, `Vorschau auf dem Boden (z ${z})`);
        assert.equal(zugAnzeige.value!.text, "X +90° · auf dem Boden");
      }
      antworten(tippen(90));
      assert.equal((await lauf).status, "fertig");
      await istHuelle(objekt(q.id), schwebt ? [0, 7.5, -2.5] : [0, 7.5, 0], schwebt ? [40, 12.5, 17.5] : [40, 12.5, 20], "Ergebnis");
    }
  } finally {
    anzeigeMinZSetzen(null);
  }
});

// ══ 3./4. Mausfolge ══════════════════════════════════════════════════════════════════════════════════════

await test("3 Raster: Bildwinkel 37° → 30°; fein +8° → 31° (ohne Sprung); Klick übernimmt 31°; Strg → 37° exakt", async () => {
  await neueSzene();
  const q = await quader();
  blick = [0, 0, 1];
  const lauf = starten(DREHEN_ID, { parameter: { ids: [q.id], griff: "rz", mitte: [20, 10, 2.5], start: imBild(MITTE_BILD, 0) } });
  await warteAuf(() => anforderung.value, "Frage");
  bewegen(imBild(MITTE_BILD, 37));
  assert.ok(Math.abs(vorschauWinkel() - 30) < 1e-9, `37° → ${vorschauWinkel()}`);
  assert.equal(zugAnzeige.value?.text, "Z +30°");
  bewegen(imBild(MITTE_BILD, 37), { fein: true });
  assert.ok(Math.abs(vorschauWinkel() - 30) < 1e-9, "Umschalt ohne Mausbewegung: kein Sprung");
  bewegen(imBild(MITTE_BILD, 45), { fein: true });
  assert.ok(Math.abs(vorschauWinkel() - 31) < 1e-9, `fein: 30 + 0,8 → 31, ist ${vorschauWinkel()}`);
  assert.equal(zugAnzeige.value?.text, "Z +31° · fein");
  // Teilstriche je Rasterschritt (fein: 1°) – 31 Grad, 30 Striche, dazu Bogen und Schenkel
  assert.ok(drehSektor.value!.strecken.length > 2 * 30, "Sektor mit Teilstrichen");
  // Klick (Loslassen) mit derselben Stelle übernimmt den angezeigten Wert
  antworten(klick([0, 0, 0], { bildschirm: imBild(MITTE_BILD, 45), fein: true }));
  assert.equal((await lauf).status, "fertig");
  const m = objekt(q.id).platzierung;
  assert.ok(Math.abs((Math.atan2(m[1], m[0]) * 180) / Math.PI - 31) < 1e-9, "31° übernommen");
  ohneReste("fertig");
  // Strg = frei
  const lauf2 = starten(DREHEN_ID, { parameter: { ids: [q.id], griff: "rz", mitte: [20, 10, 2.5], start: imBild(MITTE_BILD, 0) } });
  await warteAuf(() => anforderung.value, "Frage");
  bewegen(imBild(MITTE_BILD, 37), { frei: true });
  assert.ok(Math.abs(vorschauWinkel() - 37) < 1e-9, `frei: ${vorschauWinkel()}`);
  assert.equal(zugAnzeige.value?.text, "Z +37° · frei");
  // fortlaufend über ±180°: 3 × 120° gegen den Uhrzeiger = 360°
  bewegen(imBild(MITTE_BILD, 120), { frei: true });
  bewegen(imBild(MITTE_BILD, -120), { frei: true });
  bewegen(imBild(MITTE_BILD, 0), { frei: true });
  assert.match(zugAnzeige.value?.text ?? "", /^Z \+360° · frei$/);
  abbrechen("nutzer");
  await lauf2;
  ohneReste("Esc");
});

await test("4 Ring Z von unten (Blick +Z) → entgegengesetztes θ; Zahlenmodus (Klick am Ring) „45“ → ein Schritt", async () => {
  await neueSzene();
  const q = await quader();
  const winkelBei = async (b: Vec3) => {
    blick = b;
    const lauf = starten(DREHEN_ID, { parameter: { ids: [q.id], griff: "rz", mitte: [20, 10, 2.5], start: imBild(MITTE_BILD, 0) } });
    await warteAuf(() => anforderung.value, "Frage");
    bewegen(imBild(MITTE_BILD, 37));
    const w = vorschauWinkel();
    abbrechen("nutzer");
    await lauf;
    return w;
  };
  const oben = await winkelBei([0, 0, 1]);
  const unten = await winkelBei([0, 0, -1]); // Kamera unter dem Bett: Blick nach +Z
  assert.ok(Math.abs(oben - 30) < 1e-9 && Math.abs(unten + 30) < 1e-9, `oben ${oben}, unten ${unten}`);
  blick = [0, 0, 1];
  // Zahlenmodus: keine Punkte, nur das Feld
  const f = await bedienen(DREHEN_ID, { parameter: { ids: [q.id], griff: "rz", zahl: true } }, tippen(45));
  assert.equal(f[0].punkt, false);
  assert.equal(f[0].wahl, undefined, "Zahlenmodus: Buchstaben gehören der Ansicht");
  const m = objekt(q.id).platzierung;
  assert.ok(Math.abs((Math.atan2(m[1], m[0]) * 180) / Math.PI - 45) < 1e-9);
  // Ring X: Achse aus dem Griff
  const g = await bedienen(DREHEN_ID, { parameter: { ids: [q.id], griff: "rx", zahl: true } }, tippen(0));
  assert.match(g[0].hinweis, /Drehen um X/);
  // x/y/z mitten im Zug: das Loslassen beantwortet weiter (zug bleibt, wie beim Ziehen); nach „b“ (Klick) nicht mehr
  const lauf = starten(DREHEN_ID, { parameter: { ids: [q.id], griff: "rz", mitte: [20, 10, 2.5], start: imBild(MITTE_BILD, 0) } });
  const f1 = await warteAuf(() => anforderung.value, "Frage");
  antworten({ art: "achse", achse: "x" });
  const f2 = await warteAuf(() => anforderung.value !== f1 && anforderung.value, "nach x");
  assert.ok(f2.zug && /Drehen um X/.test(f2.hinweis), f2.hinweis);
  antworten(wahl("basis"));
  const f3 = await warteAuf(() => anforderung.value !== f2 && anforderung.value, "Drehpunkt");
  assert.equal(f3.felder.length, 0);
  antworten(klick([0, 0, 0]));
  const f4 = await warteAuf(() => anforderung.value !== f3 && anforderung.value, "nach b");
  assert.equal(f4.zug, false);
  abbrechen("nutzer");
  await lauf;
  ohneReste("Esc nach b");
});

// ══ 5. Skalieren ═══════════════════════════════════════════════════════════════════════════════════════════

await test("5 Skalieren ×2 um die Unterseite → Volumen ×8, min z bleibt; Breite 80 → ×2; 150 %; 0 abgelehnt; Maus 0,05/0,01/frei; Ebene folgt", async () => {
  await neueSzene();
  const q = await quader();
  // Ebene 5 mm über der Oberseite (z = 10) – folgt dem Körper
  await bedienen("ebene.versetzt", {}, klick([10, 10, 5]), tippen(5));
  const e = neueste("ebene");
  waehlen(q.id);
  const f = await bedienen(SKALIEREN_ID, {}, tippen(2));
  assert.deepEqual(f[0].felder.map((x) => [x.name, x.wert]), [["Faktor", 1], ["Breite", 40], ["Tiefe", 20], ["Höhe", 5]]);
  const i = await istHuelle(objekt(q.id), [-20, -10, 0], [60, 30, 10], "×2");
  assert.ok(Math.abs(i.volumen - 8 * 4000) < 1e-6, `Volumen ${i.volumen}`);
  // Oberseite z = 10, Versatz 5; der Ursprung folgt dem Körper-Ursprung – beim Quader-Erzeuger (F13 A3) die Mitte der
  // Grundfläche (20, 10), und die bleibt beim Skalieren um die Unterseitenmitte stehen
  const eb = (objekt(e.id) as EbenenObjekt).ebene;
  assert.ok(nahe(eb.ursprung, [20, 10, 15], 1e-9) && nahe(eb.normale, [0, 0, 1]), `Ebene folgt der Oberseite (10 + 5): ${JSON.stringify(eb)}`);
  rueckgaengig();
  // Breite 80 bei 40 → ×2 (die übrigen Felder wie angezeigt)
  await bedienen(SKALIEREN_ID, {}, tippen(1, 80, 20, 5));
  await istHuelle(objekt(q.id), [-20, -10, 0], [60, 30, 10], "Breite 80");
  rueckgaengig();
  assert.equal(zahlLesen("150%"), 1.5);
  await bedienen(SKALIEREN_ID, {}, tippen(1.5));
  await istHuelle(objekt(q.id), [-10, -5, 0], [50, 25, 7.5], "150 %");
  rueckgaengig();
  // 0 → abgelehnt, die Frage bleibt; ×1 → kein Schritt
  const lauf = starten(SKALIEREN_ID);
  const f0 = await warteAuf(() => anforderung.value, "Frage");
  antworten(tippen(0));
  const f1 = await warteAuf(() => anforderung.value !== f0 && anforderung.value, "Ablehnung");
  assert.equal(f1.abgelehnt?.grund, "Faktor zu klein");
  const vorher = zustand.value;
  antworten({ art: "fertig" });
  assert.equal((await lauf).status, "fertig");
  assert.equal(zustand.value, vorher, "×1: kein Schritt");
  // Maus: Abstand zum Bezug (Unterseitenmitte (20, 10) → Bild (700, 400)) relativ zum Start
  const lauf2 = starten(SKALIEREN_ID, { parameter: { ids: [q.id], start: { x: 800, y: 400 } } });
  await warteAuf(() => anforderung.value?.zug, "Frage");
  bewegen({ x: 837, y: 400 });
  assert.ok(Math.abs(vorschauFaktor() - 1.35) < 1e-9, `1,37 → ${vorschauFaktor()}`);
  assert.equal(zugAnzeige.value?.text, "×1,35");
  bewegen({ x: 845, y: 400 }, { fein: true });
  assert.ok(Math.abs(vorschauFaktor() - 1.36) < 1e-9, `fein: 1,35 + 0,008 → 1,36, ist ${vorschauFaktor()}`);
  abbrechen("nutzer");
  await lauf2;
  ohneReste("Esc");
  const lauf3 = starten(SKALIEREN_ID, { parameter: { ids: [q.id], start: { x: 800, y: 400 } } });
  await warteAuf(() => anforderung.value?.zug, "Frage");
  bewegen({ x: 837, y: 400 }, { frei: true });
  assert.ok(Math.abs(vorschauFaktor() - 1.37) < 1e-9, `frei (frisch): ${vorschauFaktor()}`);
  antworten(klick([0, 0, 0], { bildschirm: { x: 900, y: 400 } })); // Loslassen bei Abstand 200 → ×2
  assert.equal((await lauf3).status, "fertig");
  await istHuelle(objekt(q.id), [-20, -10, 0], [60, 30, 10], "Maus ×2");
});

// ══ 6. Erzeuger und Druckhilfen ══════════════════════════════════════════════════════════════════════════

await test("6 Gehäuse: nach Drehen bearbeitbar, nach Skalieren gesperrt („skaliert“)", async () => {
  await neueSzene();
  await bedienen(GEHAEUSE_BEFEHL, {}, tippen(110, 70, 40), tippen(100, 60, 40), { art: "fertig" });
  const boden = objekte().find((o): o is K => o.art === "koerper" && o.erzeuger?.satz?.rolle === "boden")!;
  waehlen(boden.id);
  assert.ok(bearbeitbar(objekt(boden.id)).ok, "vorher bearbeitbar");
  await bedienen(DREHEN_ID, {}, tippen(90));
  assert.ok(bearbeitbar(objekt(boden.id)).ok, "nach Drehen bearbeitbar (Erzeuger bleibt)");
  assert.equal(objekt(boden.id).erzeuger, boden.erzeuger);
  await bedienen(SKALIEREN_ID, {}, tippen(2));
  const b = bearbeitbar(objekt(boden.id));
  assert.ok(!b.ok && b.sperre === "skaliert" && /skaliert/.test(b.grund), JSON.stringify(b));
});

// ══ 7. Kurven und Ebenen ════════════════════════════════════════════════════════════════════════════════

await test("7 Skizze um X auf dem Bett → steht bei y = 10, Ebene dreht mit, Modell bleibt; fixierte Ebene dreht um ihren Ursprung", async () => {
  await neueSzene();
  await bedienen("kurven.rechteck", {}, klick([0, 0, 0]), tippen(40, 20));
  // F11 B1: das Rechteck ist eine freie Skizze – gedreht wird ihre Ebene, die Elemente bleiben in Ebenenkoordinaten
  const r = neueste("skizze");
  waehlen(r.id);
  await bedienen(DREHEN_ID, {}, { art: "achse", achse: "x" }, tippen(90));
  const r2 = objekt<Extract<SzObjekt, { art: "skizze" }>>(r.id);
  assert.equal(r2.modell, r.modell, "Modell unverändert");
  const i = weltHuelle(r2)!;
  assert.ok(nahe(i.min, [0, 10, 0], 1e-9) && nahe(i.max, [40, 10, 20], 1e-9), JSON.stringify([i.min, i.max]));
  assert.ok(nahe(r2.ebene.normale, [0, -1, 0]) && nahe(r2.ebene.xRichtung, [1, 0, 0]) && Math.abs(r2.ebene.ursprung[1] - 10) < 1e-9, JSON.stringify(r2.ebene));
  // Fixierte Ebene (Bett −3, fixiert): dreht um ihren Ursprung
  await bedienen("ebene.versetzt", {}, klick([30, 30, 0]), tippen(-3));
  const e = neueste("ebene");
  laden({ szene: ebeneFixieren(zustand.value.szene, e.id), auswahl: { objekte: [e.id], teile: [] } });
  await bedienen(DREHEN_ID, {}, { art: "achse", achse: "x" }, tippen(90));
  const e2 = objekt<EbenenObjekt>(e.id);
  assert.ok(nahe(e2.ebene.ursprung, [0, 0, -3]) && nahe(e2.ebene.normale, [0, -1, 0]), JSON.stringify(e2.ebene));
});

// ══ 8. Zeit und Tasten ══════════════════════════════════════════════════════════════════════════════════

await test("8 je Mausbewegung nur Matrizen: p95 ≤ 4 ms, kein Kernaufruf (Drehen, Skalieren); R/S belegt, b ohne Konflikt", async () => {
  await neueSzene();
  const q = await quader();
  const zeiten = async (id: string, parameter: object, bild: (i: number) => { x: number; y: number }) => {
    const lauf = starten(id, { parameter });
    await warteAuf(() => anforderung.value?.zug, "Frage");
    await schlaf(50); // die genaue Hülle (Kern) ist da
    const vor = kernAufrufe;
    const t: number[] = [];
    for (let i = 0; i < 400; i++) {
      const t0 = performance.now();
      bewegen(bild(i), { fein: i % 50 > 40 });
      t.push(performance.now() - t0);
    }
    assert.equal(kernAufrufe, vor, `${id}: Kernaufrufe je Bewegung`);
    abbrechen("nutzer");
    await lauf;
    t.sort((a, b) => a - b);
    return t[Math.floor(t.length * 0.95)];
  };
  const p95d = await zeiten(DREHEN_ID, { ids: [q.id], griff: "rz", mitte: [20, 10, 2.5], start: imBild(MITTE_BILD, 0) }, (i) => imBild(MITTE_BILD, i * 3.3));
  const p95s = await zeiten(SKALIEREN_ID, { ids: [q.id], start: { x: 800, y: 400 } }, (i) => ({ x: 750 + (i % 100) * 2, y: 400 + (i % 7) }));
  console.log(`  p95 je Bewegung: Drehen ${p95d.toFixed(3)} ms, Skalieren ${p95s.toFixed(3)} ms`);
  assert.ok(p95d <= 4 && p95s <= 4, `p95 ${p95d} / ${p95s} ms`);
  // Tasten: R/S in der Ansicht; die Option b kollidiert nicht mit den Achsen x/y/z
  assert.equal(nachschlagen(STANDARD, "r", false), DREHEN_ID);
  assert.equal(nachschlagen(STANDARD, "s", false), SKALIEREN_ID);
  for (const id of [DREHEN_ID, SKALIEREN_ID]) {
    const lauf = starten(id);
    const f = await warteAuf(() => anforderung.value, "Frage");
    const tasten = (f.wahl ?? []).map((w) => w.taste);
    assert.deepEqual(tasten, ["b"], id);
    assert.ok(!tasten.some((t) => ["x", "y", "z"].includes(t ?? "")), `${id}: Optionstaste wie eine Achse`);
    abbrechen("nutzer");
    await lauf;
  }
});

console.log(`\n${n} Tests grün (${kernArt}).`);
process.exit(0);
