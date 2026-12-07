// „Druckfertig“: Vorwahl der Richtung. Ist schon ein nennenswerter Teil der Vorlage dünner als die Mindestwand, höhlt „nach
// innen“ sie nur aus (Krümel mit Wänden um 0,001 mm) – der Dialog stellt dann „nach außen“ vor und sagt, warum und wie lange
// das Messen dauerte. Nie gegen eine ausdrückliche Wahl (Nutzer klickt zurück, Fern/Rezept sagt „richtung=…“). Mehrere
// Stücke: jedes geschlossene Stück entscheidet für sich (dünnes außen, dickes innen, unabhängig von der Auswahl-Reihenfolge);
// gemessen wird eine Stichprobe (größte Stücke im Weltmaß, dazu billige kleine, Zeitbudget), der Rest folgt dem nächsten gemessenen Nachbarn. Die Richtung
// je Stück steht im Fern-Ergebnis (daten.richtungen).
//   Sollwerte: schräge Platte 40 × 40 × 0,3 mm (Mindestwand 0,9): Vorlage ≈ 99 % dünner → außen; Platte 3 mm: 0 % → innen.
//   node scripts/netz-druckfertig-vorwahl-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { kernSetzen, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { abbrechen, aktiv, type Anforderung, anforderung, antworten, infoZeilen, meldung, starten } from "../src/befehle/rahmen.ts";
import * as druckfertigBefehl from "../src/netz/druckfertig-befehl.ts";
const { DRUCKFERTIG_BEFEHL, VORWAHL_DREIECKE_MAX } = druckfertigBefehl;
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { netzDienst, netzDienstSetzen } from "../src/netz/dienst.ts";
import { aufbereiten } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { mitObjekt, type Szene, type SzObjekt } from "../src/szene/szene.ts";
import { vorgabenLesen, vorgabenMerken } from "../src/zustand/einstellungen.ts";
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
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "netz-druckfertig-vorwahl-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 20000): Promise<T> {
  const ende = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${meldung.value?.text ?? "–"})`);
    await schlaf(2);
  }
}
const netzVon = (id: string) => (zustand.peek().szene.objekte.get(id) as Extract<SzObjekt, { art: "netz" }>).netz;

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
// Einheitswürfel mit Windung nach außen
function wuerfel(): number[] {
  const P = (x: number, y: number, z: number) => [x, y, z];
  const q = (p: number[], r: number[], s: number[], t: number[]) => [...p, ...r, ...s, ...p, ...s, ...t];
  return [
    ...q(P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)), ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)),
    ...q(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)), ...q(P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)),
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), ...q(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)),
  ];
}
// Platte a × a × d, wie in netz-druckfertig-test (10d) schräg gekippt: liegt schräg im Rechengitter
const kippen = (s: number[]) => s.map((_, i) => {
  const j = i - (i % 3), [x, y0, z0] = [s[j], s[j + 1], s[j + 2]], a = 0.35, b = 0.2;
  const y = y0 * Math.cos(a) - z0 * Math.sin(a), z1 = y0 * Math.sin(a) + z0 * Math.cos(a);
  return [x * Math.cos(b) - z1 * Math.sin(b), y, x * Math.sin(b) + z1 * Math.cos(b)][i % 3];
});
const schraeg = (a: number, d: number): NetzDaten => aufbereiten(new Float32Array(kippen(wuerfel().map((v, i) => [a * v, a * v, d * v][i % 3])))).netz;

async function anlegen(...stuecke: [string, NetzDaten][]): Promise<string[]> {
  await rufen("projekt.neu", { verwerfen: true });
  const ids: string[] = [];
  for (const [name, m] of stuecke) ids.push(await netzAnlegen(name, m.positionen, m.indizes));
  return ids;
}
const waehlen = (ids: string[]) => uebernehmen("Auswahl", { ...zustand.peek(), auswahl: { objekte: ids, teile: [] } }, true);
// Dialog als Nutzer öffnen (gewählte Teile), erste Frage zurückgeben
async function dialogOeffnen(ids: string[]): Promise<Anforderung> {
  waehlen(ids);
  void starten("netz.druckfertig");
  return warteAuf(() => anforderung.value, "erste Frage");
}
const richtungAn = (f: Anforderung) => f.gruppen?.find((g) => g.id === "richtung")?.optionen.find((o) => o.an)?.wert;
const infoText = (f: Anforderung) => infoZeilen(f.info).map((z) => `${z.name}: ${z.wert}`).join(" | ");
async function dialogSchliessen() {
  abbrechen("test");
  await warteAuf(() => !aktiv.value, "Befehl beendet");
}

await test("1. Dialog: dünne schräge Platte 0,3 mm → „nach außen“ vorgewählt, Hinweis nennt Anteil, Mindestwand und die Messzeit", async () => {
  const [a] = await anlegen(["Brust", schraeg(40, 0.3)]);
  const t0 = performance.now();
  const f = await dialogOeffnen([a]);
  const dauer = (performance.now() - t0) / 1000;
  assert.equal(richtungAn(f), "aussen");
  const t = infoText(f);
  assert.match(t, /Richtung: \d+ % der Vorlage ist dünner als 0,9 mm – nach innen bliebe sie zu dünn, darum nach außen \(gemessen in (unter )?[\d,]+ s\)/);
  assert.ok(dauer < 5, `Dialog nach ${dauer.toFixed(1)} s`);
  await dialogSchliessen();
});

await test("2. Der Nutzer kann auf „nach innen“ zurückschalten – das bleibt, auch wenn er danach das Teil neu anklickt", async () => {
  const [a] = await anlegen(["Brust", schraeg(40, 0.3)]);
  const f = await dialogOeffnen([a]);
  assert.equal(richtungAn(f), "aussen");
  antworten({ art: "wahl", gruppe: "richtung", wert: "innen" });
  const g = await warteAuf(() => anforderung.value !== f && anforderung.value, "Frage nach Umschalten");
  assert.equal(richtungAn(g), "innen");
  assert.match(infoText(g), /so wie gewählt, nach innen/);
  antworten({ art: "punkt", punkt: { p: [0, 0, 0], objekt: a } });
  const h = await warteAuf(() => anforderung.value !== g && anforderung.value, "Frage nach Klick");
  assert.equal(richtungAn(h), "innen", "nie still zurück auf außen");
  await dialogSchliessen();
});

await test("3. Dicke Platte (3 mm): keine Vorwahl, Richtung bleibt innen, kein Hinweis", async () => {
  const [a] = await anlegen(["Klotz", schraeg(40, 3)]);
  const f = await dialogOeffnen([a]);
  assert.equal(richtungAn(f), "innen");
  assert.doesNotMatch(infoText(f), /Vorlage/);
  await dialogSchliessen();
});

await test("4. Mehrere dünne Stücke: alle nach außen, ein Hinweis, nennt das dünnste Stück", async () => {
  const [a, b, c] = await anlegen(["Klein", schraeg(20, 0.3)], ["Groß", schraeg(40, 0.3)], ["Mittel", schraeg(30, 0.3)]);
  const f = await dialogOeffnen([a, b, c]);
  assert.equal(richtungAn(f), "aussen");
  const t = infoText(f);
  assert.match(t, /Alle 3 geschlossenen Stücke gehen nach außen, weil ihre Vorlage dünner als 0,9 mm ist \(am meisten „[^“]+“, \d+ %\)/);
  assert.equal((t.match(/Vorlage/g) ?? []).length, 1, "genau ein Hinweis");
  await dialogSchliessen();
});

await test("5. Fern ohne Richtung in den Antworten: vorbelegt außen (Meldung nennt es); mit ausdrücklichem „richtung=innen“ bleibt es innen", async () => {
  const [a] = await anlegen(["Brust", schraeg(40, 0.3)]);
  const vorher = netzVon(a);
  const r1 = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a] }, antworten: ["dicke=2.4", "mindest=1.2", "fertig"] });
  assert.equal(r1.status, "fertig", JSON.stringify(r1).slice(0, 400));
  assert.match(meldung.peek()?.text ?? "", /Richtung nach außen: \d+ % der Vorlage war dünner als 1,2 mm/);
  assert.doesNotMatch(meldung.peek()?.text ?? "", /nach innen verdicken macht das nicht dicker/);
  const aussen = netzVon(a);
  assert.notEqual(aussen, vorher);
  // zweiter Lauf auf dem Original: ausdrücklich innen
  const [b] = await anlegen(["Brust", schraeg(40, 0.3)]);
  const r2 = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [b] }, antworten: ["richtung=innen", "dicke=2.4", "mindest=1.2", "fertig"] });
  assert.equal(r2.status, "fertig", JSON.stringify(r2).slice(0, 400));
  const text = meldung.peek()?.text ?? "";
  assert.doesNotMatch(text, /Richtung nach außen/);
  assert.match(text, /der Vorlage ist schon dünner als 1,2 mm – nach innen verdicken macht das nicht dicker/, "wie bisher: die Meldung warnt erst danach");
  // nach außen ist die Hülle deutlich größer als nach innen (Krümel)
  const huelle = (m: NetzDaten) => {
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < m.positionen.length; i += 3) { hi = Math.max(hi, m.positionen[i]); lo = Math.min(lo, m.positionen[i]); }
    return hi - lo;
  };
  assert.ok(huelle(aussen) > huelle(netzVon(b)) + 4, `außen ${huelle(aussen)}, innen ${huelle(netzVon(b))}`);
});

await test("6. Fern, Dialog offen gelassen (ohne Antworten): zeigt „nach außen“ vorgewählt", async () => {
  const [a] = await anlegen(["Brust", schraeg(40, 0.3)]);
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a] }, antworten: [], offenLassen: true });
  const f = anforderung.peek();
  assert.ok(f, JSON.stringify(r).slice(0, 300));
  assert.equal(richtungAn(f!), "aussen");
  await rufen("befehl.abbrechen", {});
  await warteAuf(() => !aktiv.value, "Fernbefehl beendet");
});

// Geschlossene dünne Platte mit fein unterteilten Flächen (mehr Dreiecke als VORWAHL_DREIECKE_MAX)
function feinePlatte(n: number, a: number, d: number): NetzDaten {
  const t: number[] = [];
  const flaeche = (o: number[], u: number[], v: number[], nu: number, nv: number) => {
    const P = (i: number, j: number) => [0, 1, 2].map((c) => o[c] + (u[c] * i) / nu + (v[c] * j) / nv);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) t.push(...P(i, j), ...P(i + 1, j), ...P(i + 1, j + 1), ...P(i, j), ...P(i + 1, j + 1), ...P(i, j + 1));
  };
  flaeche([0, 0, 0], [0, a, 0], [a, 0, 0], n, n); // unten (Normale −z)
  flaeche([0, 0, d], [a, 0, 0], [0, a, 0], n, n); // oben
  flaeche([0, 0, 0], [a, 0, 0], [0, 0, d], n, 1); // vorn
  flaeche([0, a, 0], [0, 0, d], [a, 0, 0], 1, n); // hinten
  flaeche([0, 0, 0], [0, 0, d], [0, a, 0], 1, n); // links
  flaeche([a, 0, 0], [0, a, 0], [0, 0, d], n, 1); // rechts
  return aufbereiten(new Float32Array(t)).netz;
}
const vorgabeRichtung = () => vorgabenLesen(DRUCKFERTIG_BEFEHL).richtung;

await test("7. Merken: eine automatische Vorwahl „außen“ wird NICHT als Vorgabe gemerkt (nächste dicke Platte bleibt bei „innen“ samt Vorwahl-Logik)", async () => {
  const [a] = await anlegen(["Brust", schraeg(14, 0.3)]);
  const f = await dialogOeffnen([a]);
  assert.equal(richtungAn(f), "aussen");
  antworten({ art: "feld", feld: "dicke", wert: 2 });
  await warteAuf(() => anforderung.value !== f && anforderung.value, "Frage nach Wandstärke");
  antworten({ art: "fertig" });
  await warteAuf(() => !aktiv.value, "Befehl fertig", 60000);
  assert.equal(vorgabeRichtung(), "innen", "die Vorwahl ist keine Nutzerwahl: gemerkt wird die vorherige Richtung");
  // Gegenstück: die ausdrückliche Wahl „außen“ wird gemerkt
  const [b] = await anlegen(["Brust", schraeg(14, 0.3)]);
  const g = await dialogOeffnen([b]);
  antworten({ art: "wahl", gruppe: "richtung", wert: "innen" });
  const h = await warteAuf(() => anforderung.value !== g && anforderung.value, "Frage nach Umschalten");
  antworten({ art: "wahl", gruppe: "richtung", wert: "aussen" });
  await warteAuf(() => anforderung.value !== h && anforderung.value, "Frage nach zweitem Umschalten");
  antworten({ art: "feld", feld: "dicke", wert: 2 });
  await schlaf(20);
  antworten({ art: "fertig" });
  await warteAuf(() => !aktiv.value, "Befehl fertig", 60000);
  assert.equal(vorgabeRichtung(), "aussen", "ausdrücklich gewählt → gemerkt");
  vorgabenMerken(DRUCKFERTIG_BEFEHL, { richtung: "innen" }); // für die folgenden Prüfungen zurück auf die Ausgangslage
  assert.equal(vorgabeRichtung(), "innen");
});

await test("8. Mindestwand nachträglich geändert: es wird neu gemessen (Vorwahl, Hinweis und Zahl gehören zur neuen Mindestwand)", async () => {
  const [a] = await anlegen(["Platte", schraeg(40, 1.5)]);
  const f = await dialogOeffnen([a]);
  assert.equal(richtungAn(f), "innen", "1,5 mm ist nicht dünner als 0,9 mm");
  assert.doesNotMatch(infoText(f), /Vorlage/);
  antworten({ art: "feld", feld: "mindest", wert: 2.5 });
  const g = await warteAuf(() => anforderung.value !== f && anforderung.value, "Frage nach Mindestwand 2,5");
  assert.equal(richtungAn(g), "aussen", "bei 2,5 mm ist die Platte zu dünn");
  assert.match(infoText(g), /dünner als 2,5 mm/);
  antworten({ art: "feld", feld: "mindest", wert: 0.3 });
  const h = await warteAuf(() => anforderung.value !== g && anforderung.value, "Frage nach Mindestwand 0,3");
  assert.equal(richtungAn(h), "innen", "bei 0,3 mm ist nichts zu dünn: Vorwahl zurückgenommen");
  assert.doesNotMatch(infoText(h), /Vorlage/);
  await dialogSchliessen();
});

await test("9. Abbruch während der Vorab-Messung: der Befehl endet sauber, kein Dialog bleibt", async () => {
  const [a] = await anlegen(["Brust", schraeg(40, 0.3)]);
  waehlen([a]);
  const lauf = starten("netz.druckfertig");
  abbrechen("test"); // noch bevor die Messung dran ist
  await lauf;
  await warteAuf(() => !aktiv.value, "Befehl beendet");
  assert.equal(anforderung.peek(), null, "keine Frage mehr offen");
});

await test("10. Fern, mehrere Stücke: genau ein Hinweis im Ergebnis; gemischte Auswahl: das dünne Stück geht nach außen, das dicke bleibt innen", async () => {
  const [a, b] = await anlegen(["Klein", schraeg(12, 0.3)], ["Groß", schraeg(16, 0.3)]);
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [a, b] }, antworten: ["dicke=2", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
  assert.equal((meldung.peek()?.text.match(/Richtung nach außen/g) ?? []).length, 1, meldung.peek()?.text);
  // dünnes Stück klein, das größte ist dick: jedes Stück für sich (früher entschied das größte für alle)
  const [c, d] = await anlegen(["Dünn", schraeg(12, 0.3)], ["Dick", schraeg(30, 3)]);
  const f = await dialogOeffnen([c, d]);
  assert.equal(richtungAn(f), "innen", "gemischt: die Leiste bleibt bei der Vorgabe");
  assert.match(infoText(f), /1 von 2 geschlossenen Stücken gehen nach außen.*die übrigen 1 nach innen/);
  await dialogSchliessen();
});

await test("11. Umfang „ganze Gruppe“: die Messung nimmt dann auch das größte Stück der Gruppe", async () => {
  const [a, b] = await anlegen(["Dick klein", schraeg(12, 3)], ["Dünn groß", schraeg(40, 0.3)]);
  const z = zustand.peek();
  let szene: Szene = { ...z.szene, gruppen: [{ id: "grp1", name: "Stücke", offen: true }] };
  for (const i of [a, b]) szene = mitObjekt(szene, { ...(szene.objekte.get(i) as SzObjekt), gruppe: "grp1" });
  uebernehmen("Gruppe", { szene, auswahl: z.auswahl });
  const f = await dialogOeffnen([a]);
  assert.equal(richtungAn(f), "innen", "nur das dicke kleine Stück gewählt");
  antworten({ art: "wahl", gruppe: "umfang", wert: "gruppe" });
  const g = await warteAuf(() => anforderung.value !== f && anforderung.value, "Frage nach Umfang");
  assert.equal(richtungAn(g), "innen", "gemischt: das dünne große Stück geht nach außen, das dicke kleine nach innen");
  assert.match(infoText(g), /1 von 2 geschlossenen Stücken gehen nach außen.*„Dünn groß“/);
  antworten({ art: "wahl", gruppe: "umfang", wert: "auswahl" });
  const h = await warteAuf(() => anforderung.value !== g && anforderung.value, "Frage zurück zur Auswahl");
  assert.equal(richtungAn(h), "innen", "wieder nur das dicke Stück: Vorwahl zurückgenommen");
  assert.doesNotMatch(infoText(h), /Vorlage/);
  await dialogSchliessen();
});

await test("12. Stück über der Dreiecksgrenze wird bei der Vorwahl übergangen (bleibt innen, kein Hinweis)", async () => {
  const n = Math.ceil(Math.sqrt(VORWAHL_DREIECKE_MAX / 4)) + 5;
  const m = feinePlatte(n, 40, 0.3);
  assert.ok(m.indizes.length / 3 > VORWAHL_DREIECKE_MAX, `${m.indizes.length / 3} Dreiecke`);
  const [a] = await anlegen(["Riesig", m]);
  const f = await dialogOeffnen([a]);
  assert.equal(richtungAn(f), "innen");
  assert.doesNotMatch(infoText(f), /Vorlage/);
  await dialogSchliessen();
});

// Netz-Dienst mitschreiben: welche Anfragen der Dialog stellt (im Programm gehen sie an den Netz-Worker)
async function mitDienstProtokoll<T>(f: (arten: string[]) => Promise<T>): Promise<T> {
  const echt = netzDienst(), arten: string[] = [];
  netzDienstSetzen({ anfrage: (art, daten, o) => (arten.push(art), echt.anfrage(art, daten, o)) });
  try {
    return await f(arten);
  } finally {
    netzDienstSetzen(null);
  }
}

await test("13. Großes Stück über der alten Grenze (150 000 Dreiecke) wird jetzt gemessen – im Netz-Dienst (Programm: Worker), Fortschritt in der Meldungszeile", async () => {
  const m = feinePlatte(230, 40, 0.3); // 211 600 Dreiecke
  assert.ok(m.indizes.length / 3 > 150_000 && m.indizes.length / 3 <= VORWAHL_DREIECKE_MAX, `${m.indizes.length / 3} Dreiecke`);
  const [a] = await anlegen(["Groß", m]);
  const texte: string[] = [];
  const aus = meldung.subscribe((x) => void (x?.text && texte.push(x.text)));
  try {
    await mitDienstProtokoll(async (arten) => {
      const t0 = performance.now();
      const f = await dialogOeffnen([a]);
      console.log(`   Dialog nach ${((performance.now() - t0) / 1000).toFixed(2)} s (${(m.indizes.length / 3).toLocaleString("de-DE")} Dreiecke)`);
      assert.equal(richtungAn(f), "aussen");
      assert.match(infoText(f), /\d+ % der Vorlage ist dünner als 0,9 mm .* \(gemessen in [\d,]+ s\)/);
      assert.deepEqual(arten, ["vorlage"], "gemessen über den Netz-Dienst, nicht im Hauptthread");
    });
  } finally {
    aus();
  }
  assert.ok(texte.some((t) => /^Druckfertig „Groß“: Wand der Vorlage messen … 0 % – Esc bricht ab$/.test(t)), texte.join(" | "));
  assert.notEqual(meldung.peek()?.fluechtig, true, "der Fortschritt verschwindet nach der Messung");
  await dialogSchliessen();
});

await test("14. Esc während der Vorab-Messung greift sofort (ohne Worker: vor dem Messen), der Befehl endet ohne Vorwahl", async () => {
  const m = feinePlatte(230, 40, 0.3);
  const [a] = await anlegen(["Groß", m]);
  waehlen([a]);
  let gesehen = false, t0 = 0;
  // „Esc“, sobald die Messung ihren Fortschritt zeigt
  const aus = meldung.subscribe((x) => {
    if (!gesehen && /Wand der Vorlage messen/.test(x?.text ?? "")) (gesehen = true), (t0 = performance.now()), queueMicrotask(() => abbrechen("test"));
  });
  try {
    await starten("netz.druckfertig");
    await warteAuf(() => !aktiv.value, "Befehl beendet");
  } finally {
    aus();
  }
  const dauer = performance.now() - t0;
  assert.ok(gesehen, "Messung gestartet");
  assert.equal(anforderung.peek(), null, "keine Frage mehr offen");
  assert.ok(dauer < 300, `Befehl endete ${dauer.toFixed(0)} ms nach dem Abbruch`);
  assert.notEqual(meldung.peek()?.fluechtig, true, "kein Fortschritt bleibt stehen");
});

// ── Je Stück entscheiden (Probe 3, offener Punkt 3) ────────────────────────────────────────────────────────────
const MESS_MAX: number = ((druckfertigBefehl as Record<string, unknown>).VORWAHL_MESS_MAX as number ?? 24) + ((druckfertigBefehl as Record<string, unknown>).VORWAHL_MESS_MAX_KLEIN as number ?? 0);
type Richtungen = { name: string; richtung: string; grund: string; anteil?: number }[];
const richtungenVon = (r: BefehlErgebnis) => ((r as { daten?: { richtungen?: Richtungen } }).daten?.richtungen ?? []);
const nachName = (rs: Richtungen) => Object.fromEntries(rs.map((x) => [x.name, x]));
const huelleX = (m: NetzDaten) => {
  let hi = -Infinity, lo = Infinity;
  for (let i = 0; i < m.positionen.length; i += 3) { hi = Math.max(hi, m.positionen[i]); lo = Math.min(lo, m.positionen[i]); }
  return hi - lo;
};

await test("15. Dünnes und dickes geschlossenes Stück: dünnes außen, dickes innen – egal in welcher Reihenfolge gewählt; Richtung je Stück im Ergebnis", async () => {
  const lauf = async (umdrehen: boolean) => {
    const [d, k] = await anlegen(["Dünn", schraeg(14, 0.3)], ["Dick", schraeg(14, 3)]);
    const vorher = [netzVon(d), netzVon(k)];
    const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: umdrehen ? [k, d] : [d, k] }, antworten: ["dicke=2", "mindest=0.9", "fertig"] });
    assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
    const rs = nachName(richtungenVon(r));
    assert.equal(rs["Dünn"]?.richtung, "aussen", JSON.stringify(rs));
    assert.equal(rs["Dick"]?.richtung, "innen", JSON.stringify(rs));
    assert.equal(rs["Dünn"].grund, "gemessen");
    assert.ok((rs["Dünn"].anteil ?? 0) > 0.5, "Anteil der Vorlage mitgegeben");
    const text = meldung.peek()?.text ?? "";
    assert.match(text, /Richtung nach außen bei 1 von 2 geschlossenen Stücken, weil ihre Vorlage dünner als 0,9 mm war – die übrigen 1 nach innen/);
    // wirklich so gerechnet: nach außen wächst die Hülle, nach innen bleibt sie
    assert.ok(huelleX(netzVon(d)) > huelleX(vorher[0]) + 1, "dünnes Stück nach außen gewachsen");
    assert.ok(Math.abs(huelleX(netzVon(k)) - huelleX(vorher[1])) < 0.5, "dickes Stück nach innen: Außenmaß bleibt");
  };
  await lauf(false);
  await lauf(true);
});

await test("16. Ausdrückliche Richtung gilt für alle Stücke (innen wie außen), auch für das dicke bzw. dünne", async () => {
  for (const wahl of ["innen", "aussen"] as const) {
    const [d, k] = await anlegen(["Dünn", schraeg(14, 0.3)], ["Dick", schraeg(14, 3)]);
    const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [d, k] }, antworten: [`richtung=${wahl}`, "dicke=2", "mindest=0.9", "fertig"] });
    assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 400));
    const rs = richtungenVon(r);
    assert.equal(rs.length, 2);
    for (const x of rs) {
      assert.equal(x.richtung, wahl, JSON.stringify(rs));
      assert.equal(x.grund, "gewaehlt");
    }
    assert.doesNotMatch(meldung.peek()?.text ?? "", /Richtung nach außen bei/);
  }
});

await test("17. Dialog, dünn + dick: Reihenfolge der Auswahl ändert nichts; Nutzer-Wahl „nach innen“ gilt danach für alle", async () => {
  const [d, k] = await anlegen(["Dünn", schraeg(14, 0.3)], ["Dick", schraeg(14, 3)]);
  const f1 = await dialogOeffnen([d, k]);
  const t1 = infoText(f1);
  await dialogSchliessen();
  const f2 = await dialogOeffnen([k, d]);
  assert.equal(infoText(f2).replace(/\(in [^)]*\)/, ""), t1.replace(/\(in [^)]*\)/, ""), "gleiche Aussage unabhängig von der Reihenfolge");
  assert.match(t1, /1 von 2 geschlossenen Stücken gehen nach außen/);
  antworten({ art: "wahl", gruppe: "richtung", wert: "innen" });
  const g = await warteAuf(() => anforderung.value !== f2 && anforderung.value, "Frage nach Umschalten");
  assert.equal(richtungAn(g), "innen");
  await dialogSchliessen();
});

await test("18. 50 gleiche Stücke: höchstens VORWAHL_MESS_MAX + VORWAHL_MESS_MAX_KLEIN Messungen, Dialog in begrenzter Zeit, der Rest folgt dem Nachbarn", async () => {
  const stuecke: [string, NetzDaten][] = [];
  for (let i = 0; i < 50; i++) stuecke.push([`S${String(i + 1).padStart(2, "0")}`, schraeg(14, 0.3)]);
  const ids = await anlegen(...stuecke);
  await mitDienstProtokoll(async (arten) => {
    const t0 = performance.now();
    const f = await dialogOeffnen(ids);
    const dauer = (performance.now() - t0) / 1000;
    const messungen = arten.filter((a) => a === "vorlage").length;
    console.log(`   50 Stücke: ${messungen} Messungen, Dialog nach ${dauer.toFixed(2)} s`);
    assert.ok(messungen >= 1 && messungen <= MESS_MAX, `${messungen} Messungen (Grenze ${MESS_MAX})`);
    assert.ok(dauer < 15, `Dialog nach ${dauer.toFixed(1)} s`);
    assert.equal(richtungAn(f), "aussen", "alle dünn: alle nach außen");
    assert.match(infoText(f), new RegExp(`Alle 50 geschlossenen Stücke gehen nach außen.*${messungen} gemessen, ${50 - messungen} wie der nächste Nachbar`));
  });
  await dialogSchliessen();
});

// Stück skalieren/verschieben: Platzierung (Spaltenmatrix) setzen
function platzieren(id: string, skala: number, x = 0, y = 0, z = 0) {
  const zs = zustand.peek();
  uebernehmen("Platzierung", { szene: mitObjekt(zs.szene, { ...(zs.szene.objekte.get(id) as SzObjekt), platzierung: [skala, 0, 0, 0, 0, skala, 0, 0, 0, 0, skala, 0, x, y, z, 1] } as SzObjekt), auswahl: zs.auswahl });
}
// Netz-Dienst, dessen Messung „vorlage“ langsam ist (das Zeitbudget greift) und der die gemessenen Netze mitschreibt
async function mitLangsamerMessung<T>(ms: number, f: (gemessen: NetzDaten[]) => Promise<T>): Promise<T> {
  const echt = netzDienst(), gemessen: NetzDaten[] = [];
  netzDienstSetzen({ anfrage: async (art, daten, o) => {
    if (art === "vorlage") { gemessen.push((daten as { netz: NetzDaten }).netz); await schlaf(ms); }
    return echt.anfrage(art, daten, o);
  } });
  try {
    return await f(gemessen);
  } finally {
    netzDienstSetzen(null);
  }
}

await test("19. Kleines dünnes Stück neben einem großen dicken: wird (billig) mitgemessen und geht nach außen, das große dicke bleibt innen", async () => {
  const [gross, klein] = await anlegen(["Groß dick", schraeg(60, 5)], ["Klein dünn", schraeg(3, 0.3)]);
  const f = await dialogOeffnen([gross, klein]);
  assert.match(infoText(f), /1 von 2 geschlossenen Stücken gehen nach außen.*2 gemessen/);
  await dialogSchliessen();
  const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [gross, klein] }, antworten: ["dicke=2", "mindest=0.9", "fertig"] });
  const rs = nachName(richtungenVon(r));
  assert.equal(rs["Klein dünn"]?.richtung, "aussen", JSON.stringify(rs));
  assert.equal(rs["Klein dünn"].grund, "gemessen");
  assert.equal(rs["Groß dick"]?.richtung, "innen", JSON.stringify(rs));
});

await test("20. Zeitbudget greift wirklich: bei langsamer Messung bleibt es bei wenigen Messungen, der Dialog kommt trotzdem, der Rest folgt dem Nachbarn", async () => {
  const stuecke: [string, NetzDaten][] = [];
  for (let i = 0; i < 12; i++) stuecke.push([`T${String(i + 1).padStart(2, "0")}`, schraeg(14, 0.3)]);
  const ids = await anlegen(...stuecke);
  await mitLangsamerMessung(1600, async (gemessen) => {
    const f = await dialogOeffnen(ids);
    assert.ok(gemessen.length >= 1 && gemessen.length <= 3, `${gemessen.length} Messungen trotz Zeitbudget von 3 s bei 1,6 s je Messung`);
    assert.match(infoText(f), new RegExp(`Alle 12 geschlossenen Stücke gehen nach außen.*${gemessen.length} gemessen, ${12 - gemessen.length} wie der nächste Nachbar`));
  });
  await dialogSchliessen();
});

await test("21. Ungemessene Stücke folgen dem RÄUMLICH nächsten gemessenen: dünn links, dick rechts, je ein ungemessenes daneben", async () => {
  // zwei große gemessene Stücke (dünn links, dick rechts) und zwei kleinere, die bei langsamer Messung (nur 2 Messungen) ungemessen bleiben
  const [a, b, c, d] = await anlegen(["Dünn links", schraeg(30, 0.3)], ["Dick rechts", schraeg(29, 3)], ["Dick neben dünn", schraeg(20, 3)], ["Dünn neben dick", schraeg(19, 0.3)]);
  platzieren(a, 1, -500); platzieren(b, 1, 500); platzieren(c, 1, -480); platzieren(d, 1, 480);
  await mitLangsamerMessung(1600, async (gemessen) => {
    const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [d, c, b, a] }, antworten: ["dicke=2", "mindest=0.9", "fertig"] });
    assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 300));
    assert.equal(gemessen.length, 2, `nur die beiden größten gemessen (${gemessen.length})`);
    const rs = nachName(richtungenVon(r));
    assert.deepEqual([rs["Dünn links"].richtung, rs["Dünn links"].grund], ["aussen", "gemessen"]);
    assert.deepEqual([rs["Dick rechts"].richtung, rs["Dick rechts"].grund], ["innen", "gemessen"]);
    assert.deepEqual([rs["Dick neben dünn"].richtung, rs["Dick neben dünn"].grund], ["aussen", "nachbar"], "folgt dem linken, dünnen Nachbarn – nicht dem ersten gemessenen");
    assert.deepEqual([rs["Dünn neben dick"].richtung, rs["Dünn neben dick"].grund], ["innen", "nachbar"], "folgt dem rechten, dicken Nachbarn");
  });
});

await test("22. Rangfolge im Weltmaß: ein lokal riesiges, in der Welt winziges Stück verdrängt kein echtes großes Stück aus der Messung", async () => {
  const [winzig, echt] = await anlegen(["Winzig skaliert", schraeg(300, 300)], ["Echt dünn", schraeg(20, 0.3)]);
  platzieren(winzig, 0.01, 0, 0, 0); // lokal 300 mm, in der Welt 3 mm
  platzieren(echt, 1, 100, 0, 0);
  const netzEcht = netzVon(echt);
  await mitLangsamerMessung(3500, async (gemessen) => {
    const r = await rufen("befehl.ausfuehren", { id: "netz.druckfertig", auswahl: { objekte: [winzig, echt] }, antworten: ["dicke=2", "mindest=0.9", "fertig"] });
    assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 300));
    assert.equal(gemessen.length, 1, "Zeitbudget: nur die erste Messung");
    assert.equal(gemessen[0], netzEcht, "gemessen wurde das in der Welt größte Stück");
  });
});

console.log(`${n} Prüfungen „druckfertig Vorwahl“ bestanden.`);
process.exit(0);
