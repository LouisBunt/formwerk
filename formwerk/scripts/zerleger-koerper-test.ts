// Zerleger an fast dichten Körpern und Fern-Antworten auf beiden Wegen (Probe 2, Spielkörper):
//  1. Ein fast dichter Körper (Löcher unter 5 % der Fläche) wird nicht still zur Fläche, aber auch keine Sackgasse mehr:
//     der Befehl fragt (Gruppe „loecher“) – „flaeche“ teilt ihn trotzdem als Fläche (Gruppe „… zerlegt“), „abbrechen“
//     ändert nichts. Zum Reparieren rät er nur, wenn „Netz reparieren“ die Löcher an einer Kopie wirklich schließt.
//     „klein“ heißen die Löcher nur, wenn sie zusammen höchstens 10 cm² haben.
//  2. Fern: Werte des jeweils anderen Wegs nimmt der Befehl still an – „wand=“ auf dem Körperweg, „kanaele=“ und Co.
//     auf dem Schalenweg, „loecher=“ auf beiden. Ein Skript muss den Weg vorher nicht kennen.
//  3. Die Wahl „Fast dicht“ gilt nur für das gewählte Teil; die Ablehnung in der Oberfläche nennt keine Skript-Schreibweise.
//   node scripts/zerleger-koerper-test.ts [--kern=nativ] [--nur=2,3]
import assert from "node:assert/strict";
import { kernSetzen, uebernehmen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { meldung, naechsteAnforderung, starten } from "../src/befehle/rahmen.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { BefehlErgebnis } from "../src/fern/protokoll.ts";
import { ausfuehren } from "../src/fern/verteiler.ts";
import { netzBefehleAnmelden } from "../src/netz/befehle.ts";
import { netzDienst, netzDienstSetzen } from "../src/netz/dienst.ts";
import { aufbereiten, pruefen } from "../src/netz/netz.ts";
import { netzAnlegen } from "../src/netz/objekte.ts";
import type { NetzDaten } from "../src/netz/typen.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { zerlegerAnmelden } from "../src/zerleger/befehl.ts";
import { fastDicht, fastDichtText, schaleVorbereiten } from "../src/zerleger/schale.ts";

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
zerlegerAnmelden();

let n = 0;
const nur = process.argv.find((a) => a.startsWith("--nur="))?.split("=")[1]?.split(","); // z. B. --nur=2,3
const test = async (name: string, f: () => Promise<void> | void) => {
  if (nur && !nur.includes(name.split(".")[0])) return;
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
const kontext = { methode: "test", signal: new AbortController().signal, client: { id: 1, name: "zerleger-koerper-test", cwd: null }, zeitlimitMs: 0 };
const rufen = async <T = BefehlErgebnis>(m: string, p: Record<string, unknown>) => (await ausfuehren(m, p, kontext)) as T;
const gruppeDa = (name: string) => zustand.peek().szene.gruppen.some((g) => g.name === name);

// ── Netze von Hand ───────────────────────────────────────────────────────────────────────────────────────────
// Offene Halbkugel-Schale (z ≥ 0, Rand in z = 0), Windung nach außen
function halbkugel(R: number, nu: number, nv: number): NetzDaten {
  const p: number[] = [0, 0, R];
  for (let j = 1; j <= nv; j++) {
    const th = ((Math.PI / 2) * j) / nv;
    for (let i = 0; i < nu; i++) {
      const ph = (2 * Math.PI * i) / nu;
      p.push(R * Math.sin(th) * Math.cos(ph), R * Math.sin(th) * Math.sin(ph), R * Math.cos(th));
    }
  }
  const ix: number[] = [];
  const ring = (j: number, i: number) => 1 + (j - 1) * nu + (i % nu);
  for (let i = 0; i < nu; i++) ix.push(0, ring(1, i), ring(1, i + 1));
  for (let j = 1; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = ring(j, i), b = ring(j, i + 1), c = ring(j + 1, i + 1), d = ring(j + 1, i);
      ix.push(a, d, c, a, c, b);
    }
  return { positionen: Float32Array.from(p), indizes: Uint32Array.from(ix) };
}
// Kugel Ø 150 (Halbkugel plus Spiegelbild, am Äquator verschweißt), ein Dreieck fehlt → 3 offene Kanten, fast dicht
const SCAN = (() => {
  const hk = halbkugel(75, 48, 12);
  const oben = Float32Array.from(hk.positionen, (x) => (Math.abs(x) < 1e-6 ? 0 : x));
  const unten = Float32Array.from(oben, (x, i) => (i % 3 === 2 && x !== 0 ? -x : x));
  const ix = [...hk.indizes];
  for (let i = 0; i < hk.indizes.length; i += 3) ix.push(hk.indizes[i] + hk.positionen.length / 3, hk.indizes[i + 2] + hk.positionen.length / 3, hk.indizes[i + 1] + hk.positionen.length / 3);
  const kugel = aufbereiten(new Float32Array([...oben, ...unten]), new Uint32Array(ix)).netz;
  assert.equal(pruefen(kugel).geschlossen, true, "die Kugel ist dicht");
  return { positionen: kugel.positionen, indizes: Uint32Array.from([...kugel.indizes.slice(0, 600), ...kugel.indizes.slice(603)]) } as NetzDaten;
})();
// Würfel (Kante a), dicht
function wuerfel(a: number): NetzDaten {
  const P = (x: number, y: number, z: number) => [x * a, y * a, z * a];
  const q = (p: number[], r: number[], s: number[], t: number[]) => [...p, ...r, ...s, ...p, ...s, ...t];
  return aufbereiten(new Float32Array([
    ...q(P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)), ...q(P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)),
    ...q(P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)), ...q(P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)),
    ...q(P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)), ...q(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)),
  ])).netz;
}

// Netz-Dienst: Reparieren an der Kopie „schließt die Löcher nicht“ (wie am Spielkörper nach „Netz reparieren“)
async function reparierenHilftNicht<T>(f: () => Promise<T>): Promise<T> {
  const echt = netzDienst();
  netzDienstSetzen({
    anfrage: (async (art: string, daten: unknown, o: unknown) => {
      const r = await (echt.anfrage as (a: string, d: unknown, o: unknown) => Promise<unknown>)(art, daten, o);
      if (art !== "reparieren") return r;
      const x = r as { bericht: { nachher: { offeneKanten: number } } };
      return { ...x, bericht: { ...x.bericht, nachher: { ...x.bericht.nachher, offeneKanten: 10, geschlossen: false } } };
    }) as typeof echt.anfrage,
  });
  try {
    return await f();
  } finally {
    netzDienstSetzen(null);
  }
}

const BETT = ["bettX=100", "bettY=100", "bettZ=100"];

await test("1. Meldungstext: „kleine Löcher“ nur bei absolut kleinen Löchern, Rat zum Reparieren nur, wenn es hilft", () => {
  const sv = schaleVorbereiten(SCAN, "Scan");
  assert.ok(fastDicht(sv) && sv.lochFlaeche < 1000, `Loch ${sv.lochFlaeche} mm²`);
  assert.match(fastDichtText(sv, true), /kleine Löcher/);
  assert.match(fastDichtText(sv, true), /„Netz reparieren“ schließt sie/);
  assert.match(fastDichtText(sv, false), /„Netz reparieren“ schließt diese Löcher nicht/);
  assert.doesNotMatch(fastDichtText(sv, false), /erst „Netz reparieren“|schließt sie –/);
  // Spielkörper aus Probe 2: 586 offene Kanten, 5 393 cm² Löcher – nicht „klein“
  const koerper = { name: "Körper", offeneKanten: 586, lochFlaeche: 539_300, flaeche: 12_000_000 };
  assert.ok(fastDicht(koerper));
  assert.doesNotMatch(fastDichtText(koerper, false), /klein/);
  assert.match(fastDichtText(koerper, false), /586 offene Kanten \(Löcher, zusammen etwa 5393 cm²\)/);
});

await test("2. Fast dichter Körper: die Wahl erscheint, „trotzdem als Fläche teilen“ ergibt die Gruppe „Scan zerlegt“", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Scan", SCAN.positionen, SCAN.indizes);
  const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: BETT, offenLassen: true });
  assert.equal(r.status, "wartet");
  const a = r.anforderung!;
  assert.match(a.hinweis, /fast geschlossen/);
  assert.match(a.hinweis, /„Netz reparieren“ schließt sie/, "die Reparatur schließt das eine fehlende Dreieck");
  const g = a.gruppen?.find((x) => x.id === "loecher");
  assert.ok(g, `Gruppe „loecher“ fehlt: ${JSON.stringify(a.gruppen?.map((x) => x.id))}`);
  assert.deepEqual(g.optionen.map((o) => o.wert), ["fragen", "flaeche", "abbrechen"]);
  // Enter ohne Wahl: abgelehnt, nichts geändert
  const nein = await rufen("befehl.antworten", { antworten: ["fertig"], offenLassen: true });
  assert.equal(nein.status, "wartet");
  assert.match(JSON.stringify(nein.anforderung?.abgelehnt ?? null), /loecher=flaeche/);
  assert.ok(zustand.peek().szene.objekte.has(id) && !gruppeDa("Scan zerlegt"));
  const w = await rufen("befehl.antworten", { antworten: ["loecher=flaeche"], offenLassen: true });
  assert.equal(w.status, "wartet");
  assert.match(w.anforderung!.hinweis, /Offene Fläche: Raster/);
  const f = await rufen("befehl.antworten", { antworten: ["fertig"] });
  assert.equal(f.status, "fertig", JSON.stringify(f).slice(0, 600));
  assert.ok(gruppeDa("Scan zerlegt"));
  assert.ok(!zustand.peek().szene.objekte.has(id), "das Original weicht den Stücken");
  assert.match(meldung.peek()?.text ?? "", /fast geschlossen und wird als Fläche \(innen hohl\) in \d+ Stück/);
});

await test("3. Reparieren schließt die Löcher nicht: kein Rat dazu, „loecher=abbrechen“ ändert nichts, „loecher=flaeche“ gleich in den Antworten teilt", async () => {
  await reparierenHilftNicht(async () => {
    await rufen("projekt.neu", { verwerfen: true });
    const id = await netzAnlegen("Scan", SCAN.positionen, SCAN.indizes);
    await assert.rejects(rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: [...BETT, "fertig"] }), (e: Error) => {
      assert.match(e.message, /fast geschlossen/);
      assert.match(e.message, /schließt diese Löcher nicht/);
      assert.doesNotMatch(e.message, /schließt sie –/);
      return true;
    });
    const ab = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: [...BETT, "loecher=abbrechen"] });
    assert.equal(ab.status, "fertig");
    assert.ok(zustand.peek().szene.objekte.has(id) && !gruppeDa("Scan zerlegt"), "abgebrochen: nichts geändert");
    assert.match(meldung.peek()?.text ?? "", /abgebrochen, nichts geändert/);
    // Die Wahl gleich vorweg (vor den Bettmaßen): wird angenommen und wirkt, sobald das Netz fast dicht ist
    const f = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["loecher=flaeche", ...BETT, "fertig"] });
    assert.equal(f.status, "fertig", JSON.stringify(f).slice(0, 600));
    assert.ok(gruppeDa("Scan zerlegt"));
  });
});

await test("4. Fern: „wand=“ und „loecher=“ auf einem geschlossenen Körper werden angenommen (Körperweg)", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = wuerfel(150);
  const id = await netzAnlegen("Block", w.positionen, w.indizes);
  const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: ["wand=3", "loecher=flaeche", ...BETT, "kanaele=keine", "fertig"] });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  assert.match(meldung.peek()?.text ?? "", /„Block“ in \d+ Teile zerlegt/);
  assert.doesNotMatch(meldung.peek()?.text ?? "", /offene Fläche/);
});

await test("5. Fern: Werte des Körperwegs auf einer offenen Fläche werden angenommen (Schalenweg, ohne Dübel)", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const s = halbkugel(90, 48, 12);
  const id = await netzAnlegen("Schale", s.positionen, s.indizes);
  const r = await rufen("befehl.ausfuehren", {
    id: "druck.zerleger", auswahl: { objekte: [id] },
    antworten: [...BETT, "kanaele=duebel", "mittelebene=auto", "fugen=durchgehend", "stab=aus", "stufen=fest", "anzahl=2", "d=6", "tiefe=10", "wand=2", "fertig"],
  });
  assert.equal(r.status, "fertig", JSON.stringify(r).slice(0, 600));
  assert.match(meldung.peek()?.text ?? "", /„Schale“ ist eine offene Fläche: in \d+ Stück/);
  assert.match(meldung.peek()?.text ?? "", /2 mm Wand/);
});

await test("6. Wahl „Fast dicht“ gilt nur für das gewählte Teil: nach „loecher=flaeche“ am Würfel fragt ein angeklicktes fast dichtes Teil wieder", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const w = wuerfel(150);
  const block = await netzAnlegen("Block", w.positionen, w.indizes);
  const scan = await netzAnlegen("Scan", SCAN.positionen, SCAN.indizes);
  const r = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [block] }, antworten: [...BETT, "loecher=flaeche", `@0,0,0|${scan}`], offenLassen: true });
  assert.equal(r.status, "wartet", JSON.stringify(r).slice(0, 600));
  assert.match(r.anforderung!.hinweis, /fast geschlossen/, "das neue Teil fragt wieder");
  const nein = await rufen("befehl.antworten", { antworten: ["fertig"], offenLassen: true });
  assert.equal(nein.status, "wartet");
  assert.ok(!gruppeDa("Scan zerlegt"), "nicht ungefragt als Fläche geteilt");
  await rufen("befehl.abbrechen", {});
  // Mit „abbrechen“ am Würfel endet das Anklicken des fast dichten Teils nicht sofort
  const ab = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [block] }, antworten: [...BETT, "loecher=abbrechen", `@0,0,0|${scan}`], offenLassen: true });
  assert.equal(ab.status, "wartet", JSON.stringify(ab).slice(0, 600));
  assert.match(ab.anforderung!.hinweis, /fast geschlossen/);
  // Eine Wahl vor dem ersten Teil gilt für dieses
  await rufen("befehl.abbrechen", {});
  const vorweg = await rufen("befehl.ausfuehren", { id: "druck.zerleger", auswahl: { objekte: [] }, antworten: [...BETT, "loecher=flaeche", `@0,0,0|${scan}`, "fertig"] });
  assert.equal(vorweg.status, "fertig", JSON.stringify(vorweg).slice(0, 600));
  assert.ok(gruppeDa("Scan zerlegt"));
});

await test("7. Oberfläche: Enter ohne Wahl lehnt ohne Skript-Schreibweise ab", async () => {
  await rufen("projekt.neu", { verwerfen: true });
  const id = await netzAnlegen("Scan", SCAN.positionen, SCAN.indizes);
  uebernehmen("Auswahl", { ...zustand.value, auswahl: { objekte: [id], teile: [] } }, true);
  const lauf = starten("druck.zerleger");
  const a = await naechsteAnforderung(null, 60_000);
  assert.ok(a, "der Befehl fragt");
  assert.match(a.hinweis, /fast geschlossen/);
  a.beantworten({ art: "fertig" });
  const b = await naechsteAnforderung(a, 60_000);
  const grund = b?.abgelehnt?.grund ?? "";
  assert.match(grund, /unter „Fast dicht“ \(Taste F\) wählen: als Fläche teilen oder abbrechen/);
  assert.doesNotMatch(grund, /loecher=|=flaeche|=abbrechen/);
  b!.beantworten({ art: "wahl", gruppe: "loecher", wert: "abbrechen" });
  assert.equal((await lauf).status, "fertig");
  assert.ok(zustand.peek().szene.objekte.has(id) && !gruppeDa("Scan zerlegt"));
});

console.log(`\n${n} Tests grün`);
process.exit(0);
