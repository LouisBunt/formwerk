// Skelett und Hautgewichte überleben Speichern, Öffnen, Autosave-Weg und Bearbeiten (netz/haut-format.ts, NetzRef.haut,
// app/projekt.ts): Rundreise gleich, Projekte ohne Haut unverändert, kaputte Haut-Dateien lassen das Netz laden (ohne
// Haut, mit Meldung, nie eine Ausnahme), Verschieben/Spiegeln/Kopieren/Rückgängig halten die Haut, Operationen mit neuer
// Topologie (reparieren, schneiden) lassen sie bewusst weg.
//   node scripts/haut-speichern-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { alsZustand, projektLesen, projektMeldung, projektSchreiben } from "../src/app/projekt.ts";
import { k, kernSetzen, laden, rueckgaengig, uebernehmen, wiederholen, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { starten } from "../src/befehle/rahmen.ts";
import { HAUT_FORMAT, hautDekodieren, hautKodieren, hautKodierenGeteilt, hautSkelettVerweise, skelettDekodieren, skelettKodieren } from "../src/netz/haut-format.ts";
import { HAUT_JE_PUNKT, HAUT_KNOCHEN_MAX, type Haut, hautPruefen, hautSetzen, hautTransformieren, hautVon, hautZusammenfassen } from "../src/netz/haut.ts";
import { netzObjekt, netzReparieren, netzSchneiden, netzVorbereiten, reparaturText } from "../src/netz/objekte.ts";
import { leereSzene, leererZustand, mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { matrixAnwenden, transformAnmelden } from "../src/werkzeuge/transform.ts";
import { spiegelMatrix } from "../src/werkzeuge/anordnen.ts";
import { verschiebung } from "../src/werkzeuge/mathe.ts";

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
transformAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  n++;
  console.log(`✓ ${name}`);
};
type NetzObjekt = Extract<SzObjekt, { art: "netz" }>;
const sha = (d: Uint8Array) => createHash("sha256").update(d).digest("hex");

// ── Bausteine ──
// Würfel 20 mm (8 Punkte, 12 Dreiecke); Haut: drei Knochen (Wurzel, Kind, Enkel), Gewichte nach der Höhe
const WUERFEL = Float32Array.from([0, 0, 0, 20, 0, 0, 20, 20, 0, 0, 20, 0, 0, 0, 20, 20, 0, 20, 20, 20, 20, 0, 20, 20]);
const FLAECHEN = Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
const einheit = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
function hautVonWuerfel(punkte: number): Haut {
  const indizes = new Uint16Array(punkte * HAUT_JE_PUNKT);
  const gewichte = new Float32Array(punkte * HAUT_JE_PUNKT);
  for (let i = 0; i < punkte; i++) {
    const oben = i % 8 >= 4;
    indizes.set(oben ? [1, 2, 0, 0] : [0, 1, 0, 0], i * HAUT_JE_PUNKT);
    gewichte.set(oben ? [0.5, 0.25, 0.25, 0] : [0.75, 0.25, 0, 0], i * HAUT_JE_PUNKT);
  }
  return {
    knochen: [
      { name: "Wurzel_Ü", eltern: -1, bindung: einheit(0, 0, 0) },
      { name: "Arm_L", eltern: 0, bindung: einheit(10, 0.1, 5) },
      { name: "Hand ✋", eltern: 1, bindung: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10.123456789, 20, 20, 1] },
    ],
    indizes,
    gewichte,
  };
}
async function netzMitHaut(name: string, haut: Haut | null, versatz = 0): Promise<NetzObjekt> {
  const pos = versatz ? WUERFEL.map((x, i) => (i % 3 === 0 ? x + versatz : x)) : WUERFEL;
  const { netz } = await netzVorbereiten(pos, FLAECHEN);
  if (haut) hautSetzen(netz, haut);
  return netzObjekt(name, netz);
}
const szeneMit = (...os: SzObjekt[]) => os.reduce((s, o) => mitObjekt(s, o), leereSzene());
const alsNetz = (s: { objekte: ReadonlyMap<string, SzObjekt> }, id: string) => s.objekte.get(id) as NetzObjekt;
const gleicheHaut = (a: Haut | null, b: Haut | null, was: string) => {
  assert.ok(a && b, `${was}: Haut da`);
  assert.deepEqual(a.knochen, b.knochen, `${was}: Knochen`);
  assert.deepEqual([...a.indizes], [...b.indizes], `${was}: Indizes`);
  assert.deepEqual([...a.gewichte], [...b.gewichte], `${was}: Gewichte`);
};
// Datei mit anderer Haut-Datei (richtiger Hash zu den neuen Bytes) – so sieht es aus, wenn der Inhalt kaputt, aber die Datei stimmig ist
function hautErsetzen(datei: Uint8Array, neu: Uint8Array | null, mitFormat?: string): Uint8Array {
  const z = unzipSync(datei);
  const name = Object.keys(z).find((x) => x.startsWith("Formwerk/haut/"))!;
  const alt = name.slice("Formwerk/haut/".length, -4);
  const json = JSON.parse(strFromU8(z["Metadata/formwerk.json"]));
  const hash = neu ? sha(neu) : alt;
  delete z[name];
  if (neu) z[`Formwerk/haut/${hash}.bin`] = neu as Uint8Array<ArrayBuffer>;
  for (const o of json.objekte) if (o.netz?.haut?.hash === alt) (o.netz.haut.hash = hash), mitFormat && (o.netz.haut.format = mitFormat);
  z["Metadata/formwerk.json"] = strToU8(JSON.stringify(json, null, 1));
  return zipSync(z);
}
async function oeffnen(datei: Uint8Array) {
  const s = await projektLesen(datei);
  laden(alsZustand(s));
  return { szene: s, meldung: projektMeldung(s) };
}

// ══ Speicherformat ═══════════════════════════════════════════════════════════════════════════════════════════

await test("Format: Kodieren → Dekodieren ist gleich (Namen mit Umlaut und Symbol, Matrix bitgenau), gleiche Haut ⇒ gleiche Bytes", () => {
  const h = hautVonWuerfel(8);
  const d = hautKodieren(h);
  assert.deepEqual([...d.subarray(0, 4)], [..."FWH1"].map((c) => c.charCodeAt(0)));
  assert.deepEqual([...hautKodieren(hautVonWuerfel(8))], [...d]);
  const r = hautDekodieren(d, 8);
  assert.ok("haut" in r, JSON.stringify(r));
  gleicheHaut(h, r.haut, "Rundreise");
  assert.equal(HAUT_FORMAT, "haut-fwh1");
  // eingebettet in einen größeren Puffer mit ungerader Ausrichtung (wie ein Zip-Eintrag)
  const eingebettet = new Uint8Array(d.length + 5);
  eingebettet.set(d, 3);
  const r2 = hautDekodieren(eingebettet.subarray(3, 3 + d.length), 8);
  assert.ok("haut" in r2);
  gleicheHaut(h, r2.haut, "ungerade Ausrichtung");
});

await test("Format: kaputte Bytes – zu kurz, falsche Kennung, Länge, Punktzahl, Knochenzahl, Nummern, Schleife, Gewichte – nennen den Grund, werfen nie", () => {
  const h = hautVonWuerfel(8);
  const d = hautKodieren(h);
  const fehler = (b: Uint8Array, p = 8) => {
    const r = hautDekodieren(b, p);
    assert.ok("fehler" in r, "abgelehnt");
    return r.fehler;
  };
  assert.match(fehler(new Uint8Array(0)), /zu kurz/);
  assert.match(fehler(d.subarray(0, 11)), /zu kurz/);
  assert.match(fehler(d.subarray(0, d.length - 1)), /Länge|zu kurz/);
  assert.match(fehler(new Uint8Array([...d, 0])), /Länge/);
  const mit = (f: (dv: DataView, b: Uint8Array) => void) => {
    const b = Uint8Array.from(d);
    f(new DataView(b.buffer), b);
    return b;
  };
  assert.match(fehler(mit((dv) => dv.setUint32(0, 0x12345678, true))), /Kennung/);
  assert.match(fehler(mit((dv) => dv.setUint32(8, 9, true))), /Punktzahl/);
  assert.match(fehler(d, 9), /Punktzahl/);
  // Kopf verspricht 70 000 Knochen / 4 Mrd. Punkte, die Datei ist winzig: nichts Großes wird angelegt
  assert.match(fehler(mit((dv) => dv.setUint32(4, 70_000, true))), /Knochenzahl/);
  assert.match(fehler(mit((dv) => dv.setUint32(4, HAUT_KNOCHEN_MAX, true))), /zu kurz/);
  assert.match(fehler(mit((dv) => dv.setUint32(8, 0xffffffff, true)), 0xffffffff), /zu kurz/);
  assert.match(fehler(mit((dv) => dv.setUint32(4, 0, true))), /Knochenzahl/);
  // Knochennummer außerhalb: erster Index nach dem Knochenteil
  const nachKnochen = d.length - 8 * HAUT_JE_PUNKT * 6;
  assert.match(fehler(mit((dv) => dv.setUint16(nachKnochen, 3, true))), /Knochennummer/);
  // Gewicht NaN / negativ
  assert.match(fehler(mit((dv) => dv.setFloat32(d.length - 4, NaN, true))), /Gewicht/);
  assert.match(fehler(mit((dv) => dv.setFloat32(d.length - 4, -1, true))), /Gewicht/);
  // Namenslänge größer als der Rest
  assert.match(fehler(mit((dv) => dv.setUint16(12, 60_000, true))), /Knochen 0/);
  // ungültiges UTF-8 im Namen
  assert.ok(fehler(mit((_, b) => (b[14] = 0xff))).length > 0);
  // Elternknochen: außerhalb, selbst, Schleife
  const knochen = (eltern: number[]): Haut => ({ ...h, knochen: h.knochen.map((k, i) => ({ ...k, eltern: eltern[i] })) });
  assert.match(hautPruefen(knochen([-1, 0, 7]), 8)!, /Elternknochen/);
  assert.match(hautPruefen(knochen([-1, 1, 1]), 8)!, /Elternknochen/);
  assert.match(hautPruefen(knochen([2, 0, 1]), 8)!, /Schleife/);
  assert.equal(hautPruefen(knochen([-1, 0, 1]), 8), null);
  assert.throws(() => hautKodieren(knochen([2, 0, 1])), /Haut ungültig/);
  // Zufallsbytes: nie eine Ausnahme
  let zufall = 1;
  for (let i = 0; i < 300; i++) {
    const b = Uint8Array.from(d);
    for (let j = 0; j < 4; j++) {
      zufall = (Math.imul(zufall, 1103515245) + 12345) >>> 0;
      b[zufall % b.length] = zufall >>> 24;
    }
    hautDekodieren(b, 8);
  }
});

// ══ Speichern und Öffnen ═════════════════════════════════════════════════════════════════════════════════════

const haut = hautVonWuerfel(8);
let datei!: Uint8Array;
let idMit!: string;

await test("Rundreise: Netz mit Haut speichern → öffnen: Knochen (Name, Eltern, Bindung), Indizes und Gewichte gleich; Netz unverändert", async () => {
  const o = await netzMitHaut("Rüstung", haut);
  idMit = o.id;
  datei = await projektSchreiben(alsZustand(szeneMit(o)));
  const teile = unzipSync(datei);
  const namen = Object.keys(teile).filter((x) => x.startsWith("Formwerk/haut/"));
  assert.equal(namen.length, 1, "eine Haut-Datei");
  assert.match(namen[0], /^Formwerk\/haut\/[0-9a-f]{64}\.bin$/);
  const ref = JSON.parse(strFromU8(teile["Metadata/formwerk.json"])).objekte[0].netz;
  assert.deepEqual(ref.haut, { hash: sha(teile[namen[0]]), format: "haut-fwh1", knochen: 3, punkte: 8 });
  const { szene, meldung } = await oeffnen(datei);
  assert.equal(meldung, null, "keine Meldung");
  const w = alsNetz(szene, idMit);
  gleicheHaut(hautVon(w.netz), haut, "nach dem Öffnen");
  assert.deepEqual([...w.netz.positionen], [...o.netz.positionen]);
  assert.deepEqual([...w.netz.indizes], [...o.netz.indizes]);
  // und noch einmal: byte-gleich zur ersten Datei (gleiche Haut ⇒ gleicher Inhalt)
  const nochmal = unzipSync(await projektSchreiben(alsZustand(szene)));
  assert.deepEqual([...nochmal[namen[0]]], [...teile[namen[0]]]);
  const objekte = (t: Record<string, Uint8Array>) => JSON.stringify(JSON.parse(strFromU8(t["Metadata/formwerk.json"])).objekte);
  assert.equal(objekte(nochmal), objekte(teile));
});

await test("Ohne Haut: kein haut-Feld, keine Haut-Datei – die Projektdatei bleibt wie vorher", async () => {
  const o = await netzMitHaut("Block", null);
  const d = unzipSync(await projektSchreiben(alsZustand(szeneMit(o))));
  assert.equal(Object.keys(d).filter((x) => x.includes("haut")).length, 0);
  const ref = JSON.parse(strFromU8(d["Metadata/formwerk.json"])).objekte[0].netz;
  assert.deepEqual(Object.keys(ref), ["hash", "format", "punkte", "dreiecke"]);
  assert.ok(!strFromU8(d["Metadata/formwerk.json"]).includes("haut"));
  const { szene, meldung } = await oeffnen(await projektSchreiben(alsZustand(szeneMit(o))));
  assert.equal(meldung, null);
  assert.equal(hautVon(alsNetz(szene, o.id).netz), null);
});

await test("Gleiches Netz mit und ohne Haut, dazu eine Kopie: je Objekt die eigene Haut, gleiche Haut ⇒ ein Netzdaten-Objekt, eine Datei", async () => {
  const mit = await netzMitHaut("mit", haut);
  const ohne = await netzMitHaut("ohne", null);
  const kopie = { ...mit, id: "kopie", name: "kopie" } as NetzObjekt; // so legt „Duplizieren“ Kopien an (Netzdaten geteilt)
  const andere = hautVonWuerfel(8);
  andere.gewichte[0] = 0.5;
  const abweichend = await netzMitHaut("abweichend", andere);
  const d = await projektSchreiben(alsZustand(szeneMit(mit, ohne, kopie, abweichend)));
  const teile = unzipSync(d);
  assert.equal(Object.keys(teile).filter((x) => x.startsWith("Formwerk/netze/")).length, 1, "ein Netz");
  // beide Häute tragen dasselbe Skelett (gleicher Inhalt): es steht einmal im Projekt, die Häute verweisen darauf
  assert.equal(Object.keys(teile).filter((x) => x.startsWith("Formwerk/haut/")).length, 3, "zwei verschiedene Häute und ein gemeinsames Skelett");
  assert.deepEqual(JSON.parse(strFromU8(teile["Metadata/formwerk.json"])).objekte.map((o: { netz?: { haut?: { format: string } } }) => o.netz?.haut?.format ?? null).sort(), ["haut-fwh2", "haut-fwh2", "haut-fwh2", null]);
  const { szene } = await oeffnen(d);
  gleicheHaut(hautVon(alsNetz(szene, mit.id).netz), haut, "mit");
  assert.equal(hautVon(alsNetz(szene, ohne.id).netz), null, "ohne bleibt ohne");
  gleicheHaut(hautVon(alsNetz(szene, "kopie").netz), haut, "Kopie");
  assert.equal(alsNetz(szene, "kopie").netz, alsNetz(szene, mit.id).netz, "gleiche Haut: gleiche Netzdaten");
  gleicheHaut(hautVon(alsNetz(szene, abweichend.id).netz), andere, "abweichend");
  assert.notEqual(hautVon(alsNetz(szene, abweichend.id).netz)!.gewichte[0], hautVon(alsNetz(szene, mit.id).netz)!.gewichte[0]);
});

await test("Verlauf in der Datei: der Schritt davor behält seine Haut", async () => {
  const o = await netzMitHaut("V", haut);
  uebernehmen("Leeren", leererZustand());
  uebernehmen("Anlegen", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o) });
  uebernehmen("Verschieben", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...o, platzierung: verschiebung([5, 0, 0]) }) });
  const d = await projektSchreiben();
  const { szene } = await oeffnen(d);
  gleicheHaut(hautVon(alsNetz(szene, o.id).netz), haut, "jetzt");
  assert.deepEqual(alsNetz(szene, o.id).platzierung, verschiebung([5, 0, 0]));
  rueckgaengig();
  assert.deepEqual(alsNetz(zustand.value.szene, o.id).platzierung.slice(12, 15), [0, 0, 0], "Rückgängig geht in der Datei-Historie");
  gleicheHaut(hautVon(alsNetz(zustand.value.szene, o.id).netz), haut, "im Schritt davor");
});

// ══ Kaputte Haut-Datei ═══════════════════════════════════════════════════════════════════════════════════════

async function kaputtLaedt(was: string, d: Uint8Array, grund: RegExp) {
  const { szene, meldung } = await oeffnen(d);
  const w = alsNetz(szene, idMit);
  assert.equal(w.art, "netz", `${was}: Netz da`);
  assert.equal(w.netz.positionen.length, 24, `${was}: Netz vollständig`);
  assert.equal(w.netz.indizes.length, 36);
  assert.equal(hautVon(w.netz), null, `${was}: ohne Haut`);
  assert.match(meldung ?? "", /Skelett und Hautgewichte von „Rüstung“ fehlen/, `${was}: Meldung`);
  assert.match(meldung ?? "", grund, `${was}: Grund`);
}
const gut = unzipSync(datei)[Object.keys(unzipSync(datei)).find((x) => x.startsWith("Formwerk/haut/"))!];

await test("Kaputte Haut-Datei: fehlt / Prüfsumme falsch / zu kurz / zu groß gemeldet / falsche Punktzahl / Nummer außerhalb / Schleife → Netz lädt, Haut fehlt mit Meldung", async () => {
  await kaputtLaedt("fehlt", hautErsetzen(datei, null), /fehlt im Projekt/);
  // Prüfsumme: ein Byte der Datei kippt, der Hash im Projekt bleibt
  const z = unzipSync(datei);
  const nm = Object.keys(z).find((x) => x.startsWith("Formwerk/haut/"))!;
  z[nm] = Uint8Array.from(z[nm], (b, i) => (i === 40 ? b ^ 1 : b));
  await kaputtLaedt("Prüfsumme", zipSync(z), /Prüfsumme/);
  await kaputtLaedt("zu kurz", hautErsetzen(datei, gut.subarray(0, 20)), /beschädigt/);
  await kaputtLaedt("leer", hautErsetzen(datei, new Uint8Array(0)), /beschädigt \(zu kurz\)/);
  const mit = (f: (dv: DataView) => void) => {
    const b = Uint8Array.from(gut);
    f(new DataView(b.buffer));
    return b;
  };
  await kaputtLaedt("zu groß gemeldet", hautErsetzen(datei, mit((dv) => dv.setUint32(4, 0xffffffff, true))), /Knochenzahl/);
  await kaputtLaedt("Punktzahl", hautErsetzen(datei, mit((dv) => dv.setUint32(8, 1_000_000, true))), /Punktzahl/);
  await kaputtLaedt("Nummer außerhalb", hautErsetzen(datei, mit((dv) => dv.setUint16(gut.length - 8 * 6 * HAUT_JE_PUNKT, 9, true))), /Knochennummer/);
  await kaputtLaedt("zu lang", hautErsetzen(datei, new Uint8Array([...gut, 1, 2, 3])), /Länge/);
  await kaputtLaedt("fremdes Format", hautErsetzen(datei, gut, "haut-fwh9"), /Format „haut-fwh9“ kennt diese Version nicht/);
  // Schleife in der Elternkette: Elternfeld des Wurzelknochens (nach Name „Wurzel_Ü“ = 9 Byte, 2 Byte Länge) auf 2
  await kaputtLaedt("Schleife", hautErsetzen(datei, mit((dv) => dv.setInt32(12 + 2 + 9, 2, true))), /Schleife/);
  // Angaben im Projekt passen nicht zur Datei (Knochenzahl im NetzRef)
  const z2 = unzipSync(datei);
  const j = JSON.parse(strFromU8(z2["Metadata/formwerk.json"]));
  j.objekte[0].netz.haut.knochen = 2;
  z2["Metadata/formwerk.json"] = strToU8(JSON.stringify(j));
  await kaputtLaedt("Angaben", zipSync(z2), /passen nicht/);
});

await test("Haut-Angaben mit Zusatzfeld einer neueren Version: Haut wird gelesen, das Feld abgestreift (Hinweis wie bei jedem unbekannten Feld)", async () => {
  const z = unzipSync(datei);
  const j = JSON.parse(strFromU8(z["Metadata/formwerk.json"]));
  j.objekte[0].netz.haut.neu = { x: 1 };
  z["Metadata/formwerk.json"] = strToU8(JSON.stringify(j));
  const { szene } = await oeffnen(zipSync(z));
  gleicheHaut(hautVon(alsNetz(szene, idMit).netz), haut, "mit Zusatzfeld");
});

await test("Unlesbarer Haut-Verweis einer künftigen Version (anderes Format, andere Zahlen): Projekt öffnet, nur die Haut fehlt", async () => {
  const z = unzipSync(datei);
  const j = JSON.parse(strFromU8(z["Metadata/formwerk.json"]));
  j.objekte[0].netz.haut = { hash: "x", format: 2, knochen: 70_000 };
  z["Metadata/formwerk.json"] = strToU8(JSON.stringify(j));
  const { szene } = await oeffnen(zipSync(z));
  const w = alsNetz(szene, idMit);
  assert.equal(hautVon(w.netz), null, "ohne Haut");
  assert.equal(w.netz.positionen.length, 24, "Netz da");
});

await test("Ursprung (zweites Anpassen) übersteht Speichern/Öffnen bitgenau; kaputte Ursprung-Kennung nennt den Grund", async () => {
  const pos = Float32Array.from(WUERFEL, (x) => x + 0.1234567);
  const mitU: Haut = { ...haut, ursprung: { positionen: pos, knochen: haut.knochen.map((kn, i) => ({ ...kn, bindung: einheit(i, 2 * i, 0.5) })) } };
  assert.equal(hautPruefen(mitU, 8), null);
  const d = hautKodieren(mitU);
  const r = hautDekodieren(d, 8);
  assert.ok("haut" in r, "lesbar");
  assert.deepEqual([...r.haut.ursprung!.positionen], [...pos]);
  assert.deepEqual(r.haut.ursprung!.knochen, mitU.ursprung!.knochen);
  const kaputt = d.slice();
  kaputt[d.length - 4 * 24 - 128 * 3 - 4] ^= 0xff; // erstes Byte der Kennung „URS1“
  const k2 = hautDekodieren(kaputt, 8);
  assert.ok("fehler" in k2 && /Ursprung/.test(k2.fehler), "fehler" in k2 ? k2.fehler : "");
  assert.match(hautPruefen({ ...mitU, ursprung: { positionen: new Float32Array(3), knochen: mitU.knochen } }, 8) ?? "", /Ursprung/);
  const o = await netzMitHaut("U", mitU);
  const { szene } = await oeffnen(await projektSchreiben(alsZustand(szeneMit(o))));
  const w = hautVon(alsNetz(szene, o.id).netz);
  gleicheHaut(w, mitU, "mit Ursprung");
  assert.deepEqual([...w!.ursprung!.positionen], [...pos]);
});

await test("Große, starr gebundene Haut (62 500 Punkte, je Punkt ein Knochen mit Gewicht 1): ungepackt gespeichert, beim Öffnen vollständig da", async () => {
  const n = 250;
  const pos = new Float32Array(n * n * 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) pos.set([x * 2, y * 2, ((x * 7 + y * 3) % 11) * 0.1], 3 * (y * n + x));
  const tri: number[] = [];
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const a = y * n + x;
    tri.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
  }
  const { netz } = await netzVorbereiten(pos, Uint32Array.from(tri));
  const punkte = netz.positionen.length / 3;
  const indizes = new Uint16Array(punkte * HAUT_JE_PUNKT);
  const gewichte = new Float32Array(punkte * HAUT_JE_PUNKT);
  for (let i = 0; i < punkte; i++) gewichte[i * HAUT_JE_PUNKT] = 1;
  const gross: Haut = { knochen: [{ name: "Wurzel", eltern: -1, bindung: einheit(0, 0, 0) }], indizes, gewichte };
  hautSetzen(netz, gross);
  const o = netzObjekt("Groß", netz);
  const d = await projektSchreiben(alsZustand(szeneMit(o)));
  const { szene, meldung } = await oeffnen(d);
  assert.equal(meldung, null, `keine Meldung (${meldung})`);
  gleicheHaut(hautVon(alsNetz(szene, o.id).netz), gross, "große Haut");
});

// ══ Bearbeiten ═══════════════════════════════════════════════════════════════════════════════════════════════

await test("Verschieben, Drehen, Skalieren, Spiegeln ändern nur die Platzierung: Netzdaten und Haut bleiben dieselben, Rückgängig/Wiederholen ebenso", async () => {
  const o = await netzMitHaut("T", haut);
  uebernehmen("Leeren", leererZustand());
  uebernehmen("Anlegen", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o) });
  const platz = [verschiebung([30, 0, 0]), [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1], spiegelMatrix([1, 0, 0], [0, 0, 0])];
  for (const m of platz) {
    uebernehmen("Transformieren", { ...zustand.value, szene: mitObjekt(zustand.value.szene, { ...alsNetz(zustand.value.szene, o.id), platzierung: m }) });
    const jetzt = alsNetz(zustand.value.szene, o.id);
    assert.equal(jetzt.netz, o.netz, "dieselben Netzdaten");
    assert.equal(hautVon(jetzt.netz), hautVon(o.netz));
    gleicheHaut(hautVon(jetzt.netz), haut, "nach der Transformation");
  }
  // der Weg aller Befehle Verschieben/Drehen/Skalieren/Spiegeln/Muster (transform.ts matrixAnwenden): Netzpunkte bleiben
  for (const m of platz) {
    const s2 = await matrixAnwenden({ kern: k(), signal: new AbortController().signal }, zustand.value.szene, [o.id], m);
    const w = alsNetz(s2, o.id);
    assert.equal(w.netz, o.netz, "matrixAnwenden: dieselben Netzdaten");
    gleicheHaut(hautVon(w.netz), haut, "matrixAnwenden");
    assert.notDeepEqual(w.platzierung, alsNetz(zustand.value.szene, o.id).platzierung, "Platzierung geändert");
  }
  rueckgaengig();
  rueckgaengig();
  gleicheHaut(hautVon(alsNetz(zustand.value.szene, o.id).netz), haut, "Rückgängig");
  wiederholen();
  gleicheHaut(hautVon(alsNetz(zustand.value.szene, o.id).netz), haut, "Wiederholen");
  // nach dem Speichern und Öffnen mit der gespiegelten Platzierung: Haut und Platzierung zusammen
  const { szene } = await oeffnen(await projektSchreiben());
  gleicheHaut(hautVon(alsNetz(szene, o.id).netz), haut, "gespeichert");
  assert.deepEqual(alsNetz(szene, o.id).platzierung, alsNetz(zustand.value.szene, o.id).platzierung);
});

await test("Kopie (Befehl Duplizieren): hat ihre Haut, gleich der des Originals; nach Speichern/Öffnen weiterhin beide", async () => {
  const o = await netzMitHaut("D", haut);
  uebernehmen("Leeren", leererZustand());
  uebernehmen("Anlegen", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o), auswahl: { objekte: [o.id], teile: [] } });
  const e = await starten("bearbeiten.duplizieren");
  assert.equal(e.status, "fertig");
  const netze = [...zustand.value.szene.objekte.values()].filter((x): x is NetzObjekt => x.art === "netz");
  assert.equal(netze.length, 2);
  for (const x of netze) gleicheHaut(hautVon(x.netz), haut, x.name);
  const { szene } = await oeffnen(await projektSchreiben());
  const neue = [...szene.objekte.values()].filter((x): x is NetzObjekt => x.art === "netz");
  assert.equal(neue.length, 2);
  for (const x of neue) gleicheHaut(hautVon(x.netz), haut, `${x.name} nach dem Öffnen`);
});

await test("Haut mitnehmen: hautTransformieren trägt Matrix auf jede Bindepose, Gewichte und Indizes bleiben; Skelett liegt danach, wo das transformierte Netz ist", () => {
  const m = [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1]; // Drehung 90° um Z, Maßstab 2, Versatz
  const t = hautTransformieren(haut, m);
  assert.equal(t.indizes, haut.indizes);
  assert.equal(t.gewichte, haut.gewichte);
  for (const [i, k] of haut.knochen.entries()) {
    const p = [k.bindung[12], k.bindung[13], k.bindung[14]];
    const soll = [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
    for (let a = 0; a < 3; a++) assert.ok(Math.abs(t.knochen[i].bindung[12 + a] - soll[a]) < 1e-9, `Gelenk ${i}[${a}]`);
    assert.equal(t.knochen[i].name, k.name);
    assert.equal(t.knochen[i].eltern, k.eltern);
  }
  assert.equal(hautPruefen(t, 8), null);
  assert.ok("haut" in hautDekodieren(hautKodieren(t), 8));
});

await test("Reparieren: gleiche Punkte ⇒ Haut bleibt; geänderte Punkte (nah verschweißt) ⇒ ohne Haut, mit Hinweis. Netz schneiden ⇒ ohne Haut", async () => {
  const o = await netzMitHaut("R", haut);
  uebernehmen("Leeren", leererZustand());
  uebernehmen("Anlegen", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o) });
  const b0 = await netzReparieren([o.id]);
  gleicheHaut(hautVon(alsNetz(zustand.value.szene, o.id).netz), haut, "nichts zu reparieren: Haut bleibt");
  assert.ok(!b0.get(o.id)!.hautEntfernt);
  // Würfel mit einem doppelten Punkt 0,0001 mm neben Punkt 7 (an drei Dreiecken): Reparieren schweißt ihn an – Punkte ändern sich
  const pos9 = Float32Array.from([...WUERFEL, 0.0001, 20, 20]);
  const fl = Uint32Array.from(FLAECHEN, (x, i) => (x === 7 && i < 24 ? 8 : x));
  const { netz } = await netzVorbereiten(pos9, fl);
  assert.equal(netz.positionen.length, 27, "Voraussetzung: 9 Punkte");
  hautSetzen(netz, hautVonWuerfel(9));
  const o9 = netzObjekt("R9", netz);
  uebernehmen("Anlegen", { ...zustand.value, szene: mitObjekt(zustand.value.szene, o9) });
  const b = await netzReparieren([o9.id]);
  const rep = alsNetz(zustand.value.szene, o9.id);
  assert.equal(rep.netz.positionen.length, 24, "angeschweißt");
  assert.equal(hautVon(rep.netz), null, "repariert: ohne Haut");
  assert.ok(b.get(o9.id)!.hautEntfernt);
  assert.match(reparaturText("R9", b.get(o9.id)!), /Skelett und Hautgewichte sind weg/);
  assert.ok(hautVon(o9.netz), "das Original behält seine Haut");
  rueckgaengig();
  assert.ok(hautVon(alsNetz(zustand.value.szene, o9.id).netz), "Rückgängig bringt die Haut zurück");
  const ids = await netzSchneiden(o.id, { punkt: [0, 0, 10], normale: [0, 0, 1] });
  assert.equal(ids.length, 2);
  for (const id of ids) assert.equal(hautVon(alsNetz(zustand.value.szene, id).netz), null, "Hälfte ohne Haut");
});

await test("Teile zusammenfassen (FBX-Import „Teile zusammen“): je Teil umgerechnetes, gleiches Skelett ⇒ ein Skelett, alle Gewichte bleiben; fremdes Skelett wird angehängt", () => {
  const m = [0.1, 0, 0, 0, 0, 0, 0.1, 0, 0, -0.1, 0, 0, 0, 0, 0, 1]; // wie der Import: Einheit und Y-oben → Z-oben
  const a = hautTransformieren(haut, m);
  assert.equal(hautTransformieren(haut, m).knochen, a.knochen, "gleiches Skelett, gleiche Matrix: dieselbe Liste");
  // gleicher Inhalt, andere Liste (etwa aus zwei alten Dateien): wird nach Inhalt zusammengelegt
  const b: Haut = { ...a, knochen: a.knochen.map((k) => ({ ...k, bindung: [...k.bindung] })) };
  const pos = new Float32Array(24);
  const z = hautZusammenfassen([{ positionen: pos, haut: a }, { positionen: pos }, { positionen: pos, haut: b }])!;
  assert.equal(z.knochen.length, 3, "ein Skelett");
  assert.deepEqual([...z.gewichte.subarray(0, 32)], [...haut.gewichte], "Teil 1");
  assert.deepEqual([...z.gewichte.subarray(32, 64)], new Array(32).fill(0), "Teil ohne Haut");
  assert.deepEqual([...z.gewichte.subarray(64)], [...haut.gewichte], "Teil 3 behält seine Gewichte");
  assert.deepEqual([...z.indizes.subarray(64)], [...haut.indizes]);
  // fremdes Skelett: Kopf (Kind von Hals) – beide neu, Nummern und Eltern umgeschrieben
  const fremd: Haut = {
    knochen: [{ name: "Kopf", eltern: 1, bindung: einheit(0, 0, 9) }, { name: "Hals", eltern: -1, bindung: einheit(0, 0, 8) }],
    indizes: new Uint16Array(8 * HAUT_JE_PUNKT).map((_, i) => (i % 4 === 0 ? 0 : 1)),
    gewichte: new Float32Array(8 * HAUT_JE_PUNKT).map((_, i) => (i % 4 === 0 ? 0.6 : i % 4 === 1 ? 0.4 : 0)),
  };
  const y = hautZusammenfassen([{ positionen: pos, haut: a }, { positionen: pos, haut: fremd }])!;
  assert.equal(y.knochen.length, 5);
  assert.deepEqual(y.knochen.slice(3).map((k) => [k.name, k.eltern]), [["Kopf", 4], ["Hals", -1]]);
  assert.deepEqual([...y.indizes.subarray(32, 36)], [3, 4, 4, 4]);
  assert.equal(hautPruefen(y, 16), null);
});

await test("hautSetzen lehnt Unstimmiges ab (Punktzahl, Knochennummer), die Haut bleibt dann leer", async () => {
  const { netz } = await netzVorbereiten(WUERFEL, FLAECHEN);
  assert.throws(() => hautSetzen(netz, hautVonWuerfel(7)), /Punktzahl/);
  const schlecht = hautVonWuerfel(8);
  schlecht.indizes[3] = 77;
  assert.throws(() => hautSetzen(netz, schlecht), /Knochennummer/);
  assert.equal(hautVon(netz), null);
});

await test("Viele Netze mit demselben Skelett (Teile einer FBX): das Skelett steht einmal im Projekt, nach dem Öffnen teilen alle eine Knochenliste", async () => {
  const B = 500, P = 20;
  const skelett = Array.from({ length: B }, (_, i) => ({ name: `Knochen ${i}`, eltern: i - 1, bindung: einheit(i, 0, 0) }));
  const haeute: Haut[] = [];
  const os: NetzObjekt[] = [];
  for (let i = 0; i < P; i++) {
    const h = { ...hautVonWuerfel(8), knochen: skelett };
    h.indizes[4] = i; // je Teil andere Gewichte
    haeute.push(h);
    os.push(await netzMitHaut(`Teil ${i}`, h));
  }
  const d = await projektSchreiben(alsZustand(szeneMit(...os)));
  const teile = unzipSync(d);
  const haut = Object.keys(teile).filter((x) => x.startsWith("Formwerk/haut/"));
  assert.equal(haut.length, P + 1, "je Teil eine Haut, ein Skelett");
  const bytes = haut.reduce((s, x) => s + teile[x].length, 0);
  assert.ok(bytes < 2 * B * 150, `Haut-Dateien zusammen ${bytes} Byte (je Teil das ganze Skelett wären ${P * B * 150})`);
  const refs = JSON.parse(strFromU8(teile["Metadata/formwerk.json"])).objekte.map((o: { netz: { haut: { format: string; knochen: number } } }) => o.netz.haut);
  assert.ok(refs.every((r: { format: string; knochen: number }) => r.format === "haut-fwh2" && r.knochen === B));
  const { szene, meldung } = await oeffnen(d);
  assert.equal(meldung, null);
  const gelesen = os.map((o) => hautVon(alsNetz(szene, o.id).netz)!);
  gelesen.forEach((h, i) => gleicheHaut(h, haeute[i], `Teil ${i}`));
  assert.equal(new Set(gelesen.map((h) => h.knochen)).size, 1, "eine Knochenliste");

  // Projekt von vorher („haut-fwh1“, je Netz das ganze Skelett): liest weiter, gleiche Skelette werden eine Liste
  const z = unzipSync(d);
  const j = JSON.parse(strFromU8(z["Metadata/formwerk.json"]));
  for (const x of Object.keys(z)) if (x.startsWith("Formwerk/haut/")) delete z[x];
  j.objekte.forEach((o: { name: string; netz: { haut: { hash: string; format: string } } }) => {
    const alt = hautKodieren(haeute[os.findIndex((q) => q.name === o.name)]);
    z[`Formwerk/haut/${sha(alt)}.bin`] = alt as Uint8Array<ArrayBuffer>;
    o.netz.haut = { ...o.netz.haut, hash: sha(alt), format: "haut-fwh1" };
  });
  z["Metadata/formwerk.json"] = strToU8(JSON.stringify(j));
  const altDatei = zipSync(z);
  const alt = await oeffnen(altDatei);
  assert.equal(alt.meldung, null);
  const altGelesen = os.map((o) => hautVon(alsNetz(alt.szene, o.id).netz)!);
  altGelesen.forEach((h, i) => gleicheHaut(h, haeute[i], `alt ${i}`));
  assert.equal(new Set(altGelesen.map((h) => h.knochen)).size, 1, "alte Datei: eine Knochenliste");

  // Skelett-Datei fehlt / beschädigt: jedes Netz lädt, ohne Haut, mit Meldung
  const ohneSkelett = (f: (z: Record<string, Uint8Array>, name: string) => void) => {
    const q = unzipSync(d);
    const name = `Formwerk/haut/${sha(skelettKodieren(skelett))}.bin`;
    assert.ok(q[name], "Skelett-Datei unter ihrem Hash");
    f(q, name);
    return zipSync(q);
  };
  for (const [was, datei, grund] of [
    ["fehlt", ohneSkelett((q, nm) => delete q[nm]), /Skelett fehlt im Projekt/],
    ["Prüfsumme", ohneSkelett((q, nm) => (q[nm] = Uint8Array.from(q[nm], (b, i) => (i === 20 ? b ^ 1 : b)))), /Prüfsumme des Skeletts/],
  ] as const) {
    const r = await oeffnen(datei);
    for (const o of os) {
      assert.equal(alsNetz(r.szene, o.id).netz.positionen.length, 24, `${was}: Netz da`);
      assert.equal(hautVon(alsNetz(r.szene, o.id).netz), null, `${was}: ohne Haut`);
    }
    assert.match(r.meldung ?? "", grund, was);
  }
});

await test("Geteiltes Skelett nur noch im Verlauf (Teile importiert, dann Szene geleert): steht trotzdem einmal in der Datei", async () => {
  const B = 500, P = 20;
  const skelett = Array.from({ length: B }, (_, i) => ({ name: `Knochen ${i}`, eltern: i - 1, bindung: einheit(i, 0, 0) }));
  const os: NetzObjekt[] = [];
  for (let i = 0; i < P; i++) {
    const h = { ...hautVonWuerfel(8), knochen: skelett };
    h.indizes[4] = i;
    os.push(await netzMitHaut(`Verlaufteil ${i}`, h));
  }
  uebernehmen("Leeren", leererZustand());
  uebernehmen("Importieren", { ...zustand.value, szene: szeneMit(...os) });
  uebernehmen("Leeren", leererZustand());
  const d = await projektSchreiben();
  const teile = unzipSync(d);
  const haut = Object.keys(teile).filter((x) => x.startsWith("Formwerk/haut/"));
  assert.equal(haut.length, P + 1, "je Teil eine Haut, ein Skelett");
  const bytes = haut.reduce((s, x) => s + teile[x].length, 0);
  assert.ok(bytes < 2 * B * 150, `Haut-Dateien zusammen ${bytes} Byte (je Teil das ganze Skelett wären ${P * B * 150})`);
  await oeffnen(d);
  assert.equal(zustand.value.szene.objekte.size, 0);
  rueckgaengig();
  const gelesen = os.map((o) => hautVon(alsNetz(zustand.value.szene, o.id).netz)!);
  assert.ok(gelesen.every((h) => h && h.knochen.length === B), "im Schritt davor haben alle Teile ihre Haut");
  assert.equal(new Set(gelesen.map((h) => h.knochen)).size, 1, "eine Knochenliste");
});

await test("Skelett-Datei („FWS1“) und geteilte Haut („FWH2“): Rundreise, kaputte Bytes nennen den Grund statt zu werfen", () => {
  const h = hautVonWuerfel(8);
  const sd = skelettKodieren(h.knochen);
  const sk = skelettDekodieren(sd);
  assert.ok("knochen" in sk);
  assert.deepEqual(sk.knochen, h.knochen);
  const hash = sha(sd);
  const hd = hautKodierenGeteilt(h, hash);
  assert.deepEqual(hautSkelettVerweise(hd), [hash]);
  const r = hautDekodieren(hd, 8, (x) => (x === hash ? sk.knochen : undefined));
  assert.ok("haut" in r);
  assert.equal(r.haut.knochen, sk.knochen, "das gegebene Skelett, keine Kopie");
  assert.deepEqual([...r.haut.gewichte], [...h.gewichte]);
  assert.match((hautDekodieren(hd, 8) as { fehler: string }).fehler, /Skelett fehlt/);
  for (let i = 0; i < sd.length; i += 7) assert.doesNotThrow(() => skelettDekodieren(sd.subarray(0, i)));
  assert.match((skelettDekodieren(new Uint8Array([...sd, 0])) as { fehler: string }).fehler, /Länge/);
  for (let i = 0; i < hd.length; i += 5) assert.doesNotThrow(() => hautDekodieren(hd.subarray(0, i), 8, () => sk.knochen));
});

console.log(`${n} Tests grün`);
process.exit(0);
