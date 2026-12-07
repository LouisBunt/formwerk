// „Druckfertig für viele Stücke“ (Befehl „netz.druckfertig“ mit mehreren gewählten Teilen, druckfertig-befehl.ts):
//   EINE Frage (Wand, Richtung, Rechenweite, Mindestwand, Innenteile), dann alle Stücke nacheinander; ein Stück, das scheitert
//   (hier: Würfel 800, zu groß für die Wand), hält die Reihe nicht an. Ergebnis: EIN Verlaufsschritt mit allen fertigen Stücken.
//   Abbruch (Esc) nach dem ersten Stück: ein Schritt mit einem Stück, die Meldung nennt, was fehlt. Rückgängig holt alle zurück.
//   „ganze Gruppe“ nimmt alle Teile der Gruppe der gewählten. Ein einzelnes Stück bleibt wie bisher (netz-druckfertig-test).
//   Sollwerte wie in netz-druckfertig-test: Platte 30, Wand 2 → V = 1 992,7; Würfel 20 nach innen → V = 3 904.
//   node scripts/netz-druckfertig-alle-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { kernSetzen, rueckgaengig, schrittName, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, meldung } from "../src/befehle/rahmen.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import { alleText, dauerText } from "../src/netz/druckfertig-befehl.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { aufbereiten } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import { hautSetzen, hautVon } from "../src/netz/haut.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { mitObjekt, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden() {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
netzBefehleAnmelden();
methodenSzeneAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const nahe = (ist: number, soll: number, rel: number, was = "") => assert.ok(Math.abs(ist - soll) <= rel * Math.abs(soll), `${was}: ist ${ist}, soll ${soll} (± ${rel * 100} %)`);
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "netz-druckfertig-alle-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const objekt = (id: string) => zustand.peek().szene.objekte.get(id) as SzObjekt;
const netzVon = (id: string) => (objekt(id) as Extract<SzObjekt, { art: "netz" }>).netz;

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
// Würfel (Kante a, Ecke bei o), Windung nach außen
function wuerfel(a: number, o: [number, number, number] = [0, 0, 0]): number[] {
  const P = (x: number, y: number, z: number) => [o[0] + x * a, o[1] + y * a, o[2] + z * a];
  const q = (p: number[], r: number[], s: number[], t: number[]) => [...p, ...r, ...s, ...p, ...s, ...t];
  return [
    ...q(P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)), // unten, Normale −Z
    ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)), // oben
    ...q(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)), // vorne −Y
    ...q(P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)), // hinten +Y
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), // links −X
    ...q(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)), // rechts +X
  ];
}
const netz = (suppe: number[]): NetzDaten => aufbereiten(new Float32Array(suppe)).netz;
// Quadratische Platte a × a in z = 0, Normale +Z (offenes Netz)
const platte = (a: number) => netz([0, 0, 0, a, 0, 0, a, a, 0, 0, 0, 0, a, a, 0, 0, a, 0]);
function volumen(m: NetzDaten): number {
  const q = m.positionen, ix = m.indizes;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => [q[3 * ix[t + j]], q[3 * ix[t + j] + 1], q[3 * ix[t + j] + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}
function dicht(m: NetzDaten) {
  const kanten = new Map<string, number>(), zahl = new Map<string, number>();
  for (let i = 0; i < m.indizes.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = m.indizes[i + j], b = m.indizes[i + (j + 1) % 3], s = `${Math.min(a, b)},${Math.max(a, b)}`;
      kanten.set(s, (kanten.get(s) ?? 0) + (a < b ? 1 : -1));
      zahl.set(s, (zahl.get(s) ?? 0) + 1);
    }
  assert.ok([...zahl.values()].every((x) => x === 2), "jede Kante gehört zu genau zwei Dreiecken");
  assert.ok([...kanten.values()].every((x) => x === 0), "gegensinnig durchlaufen");
  assert.ok(volumen(m) > 0, "Windung nach außen");
}

const PLATTE_V = 1800 + 60 * Math.PI + (4 * Math.PI) / 3, WUERFEL_V = 20 ** 3 - 16 ** 3;
const ANTWORT = ["dicke=2", "fertig"]; // Rechenweite automatisch: Platte 30 und Würfel 20 → Wand/3, Würfel 800 → „zu groß“
async function dreiStuecke(): Promise<{ a: string; b: string; c: string }> {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30), w = netz(wuerfel(20)), gross = netz(wuerfel(800));
  const a = await netzAnlegen("Brust", p.positionen, p.indizes);
  const b = await netzAnlegen("Riesenstück", gross.positionen, gross.indizes);
  const c = await netzAnlegen("Kasten", w.positionen, w.indizes);
  return { a, b, c };
}

await test("1. Drei Stücke, eines zu groß: zwei fertig, EIN Schritt, Meldung nennt das gescheiterte, Rückgängig holt beide zurück", async () => {
  const { a, b, c } = await dreiStuecke();
  const vorher = zustand.peek().szene, nb = netzVon(b);
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a, b, c] }, antworten: ANTWORT });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  assert.deepEqual([...(r.geaendert ?? [])].sort(), [a, c].sort());
  dicht(netzVon(a));
  dicht(netzVon(c));
  nahe(volumen(netzVon(a)), PLATTE_V, 0.03, "Platte");
  nahe(volumen(netzVon(c)), WUERFEL_V, 0.03, "Würfel");
  assert.equal(netzVon(b), nb, "das gescheiterte Stück bleibt, wie es war");
  const m = meldung.peek();
  const text = m?.text ?? "";
  assert.match(text, /2 von 3 Stücken druckfertig mit 2 mm Wand/);
  assert.match(text, /nicht geklappt: „Riesenstück“ \(.*(zu groß|zerlegen)/);
  assert.match(text, /dünnste Wand/);
  assert.match(text, /Rechenzeit/);
  assert.match(text, /Rückgängig bringt alle Stücke zurück/);
  assert.doesNotMatch(text, /Netzkörper|Manifold|mannigfaltig/i);
  assert.equal(m?.art, "warnung");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "genau ein Schritt für beide Stücke");
});

await test("2. Abbruch nach dem ersten Stück: ein Schritt mit einem Stück, Meldung nennt, wie viele fertig sind und welche fehlen", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30), w = netz(wuerfel(20));
  const ids: string[] = [];
  for (const [name, n] of [["Eins", p], ["Zwei", w], ["Drei", p]] as const) ids.push(await netzAnlegen(name, n.positionen, n.indizes));
  const vorher = zustand.peek().szene, zwei = netzVon(ids[1]);
  let abgebrochen = false;
  const ab = zustand.subscribe((z) => {
    if (!abgebrochen && z.szene !== vorher) {
      abgebrochen = true;
      abbrechen("test"); // wie Esc, sobald das erste Stück übernommen ist
    }
  });
  meldung.value = null;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: ids }, antworten: ANTWORT });
  ab();
  assert.ok(abgebrochen, "der Abbruch kam");
  assert.notEqual(r.status, "fehler", JSON.stringify(r).slice(0, 400));
  assert.deepEqual(r.geaendert, [ids[0]], "nur das erste Stück ist fertig");
  nahe(volumen(netzVon(ids[0])), PLATTE_V, 0.03, "Stück 1");
  assert.equal(netzVon(ids[1]), zwei, "Stück 2 unberührt");
  const text = meldung.peek()?.text ?? "";
  assert.match(text, /Abgebrochen: 1 von 3 Stücken sind druckfertig/);
  assert.match(text, /es fehlen „Zwei“, „Drei“/);
  assert.equal(meldung.peek()?.art, "warnung");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "ein einziger Schritt");
});

await test("3. „ganze Gruppe“: ein gewähltes Stück zieht seine Gruppe mit (wie nach dem Zerleger), ohne die Wahl nur das eine", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = netz(wuerfel(20));
  const ids: string[] = [];
  for (const name of ["S1", "S2", "S3"]) ids.push(await netzAnlegen(name, w.positionen, w.indizes));
  const frei = await netzAnlegen("Frei", w.positionen, w.indizes);
  const z = zustand.peek();
  let szene: Szene = { ...z.szene, gruppen: [{ id: "grp1", name: "Stücke", offen: true }] };
  for (const i of ids) szene = mitObjekt(szene, { ...(szene.objekte.get(i) as SzObjekt), gruppe: "grp1" });
  uebernehmen("Gruppe", { szene, auswahl: z.auswahl });
  const vorher = zustand.peek().szene, freiVorher = netzVon(frei);
  const nur = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [ids[0]] }, antworten: ANTWORT });
  assert.equal(nur.status, "fertig", JSON.stringify(nur).slice(0, 400));
  assert.deepEqual(nur.geaendert, [ids[0]], "ohne Umfang nur das gewählte");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher);
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [ids[1]] }, antworten: ["umfang=gruppe", ...ANTWORT] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.deepEqual([...(r.geaendert ?? [])].sort(), [...ids].sort(), "alle drei, nicht das freie");
  assert.equal(netzVon(frei), freiVorher, "freies Stück unverändert");
  assert.match(meldung.peek()?.text ?? "", /3 von 3 Stücken druckfertig/);
  assert.equal(meldung.peek()?.art, "info");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher);
});

await test("4. Haut-Hinweis erscheint einmal zusammengefasst; alle zu groß → kein Schritt, der Befehl wird nicht fertig", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30);
  const ids: string[] = [];
  for (const name of ["H1", "H2"]) {
    const id = await netzAnlegen(name, p.positionen, p.indizes);
    const n = netzVon(id), punkte = n.positionen.length / 3;
    hautSetzen(n, { knochen: [{ name, eltern: -1, bindung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }], indizes: new Uint16Array(4 * punkte), gewichte: new Float32Array(4 * punkte).map((_, i) => (i % 4 === 0 ? 1 : 0)) });
    ids.push(id);
  }
  const vorher = zustand.peek().szene;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: ids }, antworten: ["dicke=2", "aufloesung=0.5", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  const text = meldung.peek()?.text ?? "";
  assert.equal(text.split("Skelett und Hautgewichte sind weg").length - 1, 1, "Hinweis genau einmal");
  assert.ok(ids.every((i) => hautVon(netzVon(i)) === null));
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher);
  assert.ok(ids.every((i) => hautVon(netzVon(i))), "Rückgängig: beide Häute wieder da");
  await rufen("projekt.neu", { verwerfen: true });
  const g = netz(wuerfel(800));
  const gs = [await netzAnlegen("G1", g.positionen, g.indizes), await netzAnlegen("G2", g.positionen, g.indizes)];
  const s0 = zustand.peek().szene;
  // Konkret: die Frage bleibt offen, die Antwort wird als „passt nicht“ abgelehnt (Fern: antwort_passt_nicht), nichts geändert
  await assert.rejects(
    rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: gs }, antworten: ANTWORT }),
    (e: { kuerzel?: string; message: string }) => {
      assert.equal(e.kuerzel, "antwort_passt_nicht");
      assert.match(e.message, /Kein Stück ist druckfertig geworden – .*zu groß/);
      return true;
    },
  );
  const m = meldung.peek();
  assert.equal(m?.art, "fehler");
  assert.match(m?.text ?? "", /^Druckfertig: 0 von 2 Stücken druckfertig mit 2 mm Wand · nicht geklappt: „G1“ \(.*zu groß.*\), „G2“ \(.*\) · .*nichts geändert$/);
  assert.equal(zustand.peek().szene, s0, "nichts geändert");
});

await test("5. Lange Listen werden gekürzt, Zeiten lesbar", () => {
  const bericht = { dicke: 2, geschlossen: true, offeneKanten: 0, teile: 1, innenteile: 0, bereinigt: 0, ueberschneidungen: 0, duennste: 1.8, gemessen: 10, stellenUnterMindest: 0, mindest: 0.9, aufloesung: 0.5, dreiecke: 10, volumen: 1, wandPerzentil1: 1.9, anteilUnterMindest: 0, duennsteStelle: [0, 0, 0] as [number, number, number], ungueltigeStellen: 0, vorlageUnterMindest: null };
  const gescheitert = Array.from({ length: 9 }, (_, i) => ({ name: `S${i}`, grund: "Teil zu groß ".repeat(30) }));
  const { text, warnung } = alleText({ gesamt: 40, fertig: [{ name: "A", bericht }], gescheitert, offen: [], abgebrochen: false, hautWeg: false, sekunden: 125 }, 0.9, 2);
  assert.match(text, /1 von 40 Stücken druckfertig/);
  assert.match(text, /„S2“ .* und 6 weitere/);
  assert.doesNotMatch(text, /S3/);
  assert.ok(text.length < 700, `Meldung bleibt kurz: ${text.length}`);
  assert.match(text, /Rechenzeit 2 min 5 s/);
  assert.ok(warnung);
  assert.equal(dauerText(3.14), "3,1 s");
  assert.equal(dauerText(42), "42 s");
});

await test("6. Platzierungsmaßstab 2: das Ergebnis liegt im lokalen Maß (Volumen gegen Soll), die Platzierung bleibt", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = netz(wuerfel(10)), p = platte(30);
  const gross = await netzAnlegen("Klein mal zwei", w.positionen, w.indizes);
  const flach = await netzAnlegen("Brust", p.positionen, p.indizes);
  const z = zustand.peek();
  const zwei = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1];
  uebernehmen("Maßstab", { szene: mitObjekt(z.szene, { ...(z.szene.objekte.get(gross) as SzObjekt), platzierung: zwei } as SzObjekt), auswahl: z.auswahl });
  const lokal = netzVon(gross);
  const vorher = zustand.peek().szene;
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [gross, flach] }, antworten: ANTWORT });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  const neuNetz = netzVon(gross);
  assert.notEqual(neuNetz, lokal, `das Stück ist gerechnet: ${meldung.peek()?.text}`);
  dicht(neuNetz);
  // Welt: Würfel 20, Wand 2 nach innen → 20³ − 16³; lokal (Maßstab 2) ein Achtel davon
  nahe(volumen(neuNetz), (20 ** 3 - 16 ** 3) / 8, 0.03, "Volumen im lokalen Maß");
  const q = neuNetz.positionen;
  let hoch = -Infinity;
  for (let i = 0; i < q.length; i++) hoch = Math.max(hoch, q[i]);
  nahe(hoch, 10, 0.02, "Außenmaß bleibt lokal 10 mm");
  assert.deepEqual([...(objekt(gross) as Extract<SzObjekt, { art: "netz" }>).platzierung], zwei, "Platzierung unverändert");
  nahe(volumen(netzVon(flach)), PLATTE_V, 0.03, "Platte im Maßstab 1");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher);
});

await test("7. Gesperrtes Stück in der Reihe: Grund steht in der Meldung, das Stück bleibt unverändert, die anderen werden fertig", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30), w = netz(wuerfel(20));
  const a = await netzAnlegen("Offen", p.positionen, p.indizes);
  const b = await netzAnlegen("Zugesperrt", w.positionen, w.indizes);
  const c = await netzAnlegen("Kasten", w.positionen, w.indizes);
  const z = zustand.peek();
  uebernehmen("Sperren", { szene: mitObjekt(z.szene, { ...(z.szene.objekte.get(b) as SzObjekt), gesperrt: true }), auswahl: z.auswahl });
  const vorher = zustand.peek().szene, gesperrt = netzVon(b);
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a, b, c] }, antworten: ANTWORT });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.deepEqual([...(r.geaendert ?? [])].sort(), [a, c].sort(), "nur die freien Stücke");
  assert.equal(netzVon(b), gesperrt, "das gesperrte Stück ist unverändert");
  const m = meldung.peek();
  assert.match(m?.text ?? "", /2 von 3 Stücken druckfertig/);
  assert.match(m?.text ?? "", /nicht geklappt: „Zugesperrt“ \(gesperrt\)/);
  assert.equal(m?.art, "warnung");
  rueckgaengig();
  assert.equal(zustand.peek().szene, vorher, "ein Schritt für beide");
});

await test("8. Abbruch, bevor ein Stück fertig ist: der Befehl endet als abgebrochen (wie beim Einzelstück), kein Schritt", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30), w = netz(wuerfel(20));
  const ids: string[] = [];
  for (const [name, x] of [["Eins", p], ["Zwei", w]] as const) ids.push(await netzAnlegen(name, x.positionen, x.indizes));
  const vorher = zustand.peek().szene;
  let abgebrochen = false;
  const ab = meldung.subscribe((m) => {
    if (!abgebrochen && m?.text.startsWith("Druckfertig – Stück 1 von 2")) {
      abgebrochen = true;
      abbrechen("test"); // Esc mitten im ersten Stück
    }
  });
  // Fern bekommt genau den Fehler „abgebrochen“ mit Ausgang „abgebrochen“ (= sicher nichts übernommen) – so meldet das
  // Fernprotokoll einen abgebrochenen Lauf (methoden-befehl.ts); weder ein „fertig“ noch ein anderer Fehler noch „unbekannt“
  const fehler = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: ids }, antworten: ANTWORT }).then(
    (r) => assert.fail(`kein Abbruch: ${JSON.stringify(r).slice(0, 300)}`),
    (e: unknown) => e as { kuerzel?: string; daten?: { ausgang?: string; durch?: string } },
  );
  ab();
  assert.ok(abgebrochen, "der Abbruch kam");
  assert.equal(fehler.kuerzel, "abgebrochen", String(fehler));
  assert.equal(fehler.daten?.ausgang, "abgebrochen", "Ausgang: sicher nichts übernommen");
  assert.equal(zustand.peek().szene, vorher, "nichts geändert");
  assert.doesNotMatch(meldung.peek()?.text ?? "", /Abgebrochen: 0 von|Rückgängig bringt alle/, "keine Erfolgsmeldung");
});

await test("9. Fremder Schritt zwischen zwei Stücken bleibt erhalten: das nächste Stück bekommt einen neuen Schritt statt ihn zu ersetzen", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30), w = netz(wuerfel(20));
  const a = await netzAnlegen("Eins", p.positionen, p.indizes);
  const b = await netzAnlegen("Zwei", w.positionen, w.indizes);
  const frei = await netzAnlegen("Frei", w.positionen, w.indizes);
  const vorher = zustand.peek().szene, eins = netzVon(a), zwei = netzVon(b);
  let fremd = false;
  // Sobald Stück 2 beginnt (Stück 1 ist übernommen), kommt ein Fremder dazwischen: er benennt ein anderes Teil um
  const ab = meldung.subscribe((m) => {
    if (!fremd && m?.text.startsWith("Druckfertig – Stück 2 von 2")) {
      fremd = true;
      const z = zustand.peek();
      uebernehmen("Fremd umbenennen", { szene: mitObjekt(z.szene, { ...(z.szene.objekte.get(frei) as SzObjekt), name: "Fremd benannt" }), auswahl: z.auswahl });
    }
  });
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a, b] }, antworten: ANTWORT });
  ab();
  assert.ok(fremd, "der fremde Schritt kam");
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.notEqual(netzVon(a), eins);
  assert.notEqual(netzVon(b), zwei);
  assert.equal(objekt(frei).name, "Fremd benannt");
  assert.match(meldung.peek()?.text ?? "", /Rückgängig nimmt die Stücke in mehreren Schritten zurück/, "die Meldung sagt, dass der Verlauf geteilt ist");
  rueckgaengig(); // Stück 2
  assert.equal(netzVon(b), zwei, "Stück 2 ist zurück");
  assert.notEqual(netzVon(a), eins, "Stück 1 bleibt fertig");
  assert.equal(objekt(frei).name, "Fremd benannt", "der fremde Schritt steckt nicht im Schritt von Stück 2");
  rueckgaengig(); // der fremde Schritt
  assert.equal(objekt(frei).name, "Frei");
  assert.notEqual(netzVon(a), eins, "Stück 1 bleibt fertig");
  rueckgaengig(); // Stück 1
  assert.equal(zustand.peek().szene, vorher);
});

await test("10. Strg+Z mitten im Lauf (nach Stück 1): nichts bleibt geändert, der Lauf endet als abgebrochen, keine Erfolgsmeldung", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30), w = netz(wuerfel(20));
  const ids: string[] = [];
  for (const [name, x] of [["Platte", p], ["Kasten", w], ["Platte2", p]] as const) ids.push(await netzAnlegen(name, x.positionen, x.indizes));
  const vorher = zustand.peek().szene, alt = ids.map(netzVon);
  let zurueck = false;
  const ab = zustand.subscribe((z) => {
    if (!zurueck && z.szene !== vorher) {
      zurueck = true;
      queueMicrotask(() => rueckgaengig()); // wie Strg+Z, während Stück 2 rechnet
    }
  });
  meldung.value = null;
  // Fern sieht den Lauf als abgebrochen (früher: „fertig“): je nach Zeitpunkt als Fehler „abgebrochen“ oder als Ergebnis
  // mit lauf.status „abgebrochen“ (der Rahmen hatte den Schritt schon gesehen)
  const aus = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: ids }, antworten: ["dicke=1", "fertig"] }).then(
    (r) => ({ status: r.lauf?.status, roh: JSON.stringify(r).slice(0, 300) }),
    (e: { kuerzel?: string }) => ({ status: e.kuerzel, roh: String(e) }),
  );
  ab();
  assert.ok(zurueck, "Strg+Z kam");
  assert.equal(aus.status, "abgebrochen", aus.roh);
  assert.deepEqual(ids.map((i) => netzVon(i) === alt[ids.indexOf(i)]), [true, true, true], "kein Netz geändert");
  assert.equal(zustand.peek().szene, vorher);
  assert.doesNotMatch(meldung.peek()?.text ?? "", /druckfertig mit|Rückgängig bringt alle/, "keine Erfolgsmeldung");
});

await test("11. Fremder Schritt nach Stück 1 von 3: der neue Schritt heißt nach seinen eigenen Stücken („2 Teile“), nicht nach dem ganzen Lauf", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const p = platte(30);
  const ids: string[] = [];
  for (const name of ["A", "B", "C"]) ids.push(await netzAnlegen(name, p.positionen, p.indizes));
  const frei = await netzAnlegen("Frei", p.positionen, p.indizes);
  let fremd = false;
  const ab = meldung.subscribe((m) => {
    if (!fremd && m?.text.startsWith("Druckfertig – Stück 2 von 3")) {
      fremd = true;
      const z = zustand.peek();
      uebernehmen("Fremd umbenennen", { szene: mitObjekt(z.szene, { ...(z.szene.objekte.get(frei) as SzObjekt), name: "Fremd" }), auswahl: z.auswahl });
    }
  });
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: ids }, antworten: ANTWORT });
  ab();
  assert.ok(fremd);
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.equal(schrittName.peek().zurueck, "2 Teile druckfertig machen", "Schritt mit Stück 2 und 3");
  rueckgaengig();
  assert.equal(schrittName.peek().zurueck, "Fremd umbenennen");
  rueckgaengig();
  assert.equal(schrittName.peek().zurueck, "1 Teil druckfertig machen");
});

await test("12. Richtung je Stück im Fern-Ergebnis: geschlossener Würfel nach innen, offene Platte „offen“ (beidseitig dick); ausdrückliche Wahl steht als „gewählt“", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = netz(wuerfel(20)), p = platte(30);
  const a = await netzAnlegen("Würfel", w.positionen, w.indizes);
  const b = await netzAnlegen("Platte", p.positionen, p.indizes);
  const lesen = (r: BefehlErgebnis) => ((r as { daten?: { richtungen?: { name: string; richtung: string; grund: string }[] } }).daten?.richtungen ?? []);
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a, b] }, antworten: ANTWORT });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  const rs = Object.fromEntries(lesen(r).map((x) => [x.name, x]));
  assert.equal(rs["Würfel"]?.richtung, "innen", JSON.stringify(rs));
  assert.equal(rs["Platte"]?.richtung, "offen", JSON.stringify(rs));
  // zweiter Lauf auf neuen Teilen, ausdrücklich außen: gilt für den Würfel, die Platte bleibt offen
  await rufen("projekt.neu", { verwerfen: true });
  const a2 = await netzAnlegen("Würfel", w.positionen, w.indizes);
  const b2 = await netzAnlegen("Platte", p.positionen, p.indizes);
  const r2 = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a2, b2] }, antworten: ["richtung=aussen", ...ANTWORT] });
  assert.equal(r2.status, "fertig", JSON.stringify(r2).slice(0, 400));
  const rs2 = Object.fromEntries(lesen(r2).map((x) => [x.name, x]));
  assert.deepEqual([rs2["Würfel"]?.richtung, rs2["Würfel"]?.grund, rs2["Platte"]?.richtung], ["aussen", "gewaehlt", "offen"], JSON.stringify(rs2));
});

console.log(`${n} Prüfungen „druckfertig für alle“ bestanden.`);
process.exit(0);
