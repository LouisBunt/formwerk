// Fern-Befehle (src/fern/methoden-befehl.ts) in Node gegen Rahmen, Werkzeuge und den WASM-Kern – ohne Electron. Die
// Aufrufe gehen wie vom Kleber durch den Verteiler (strenge Params, Sperre). Jedes Beispiel der Skript-Hilfe
// (src/befehle/skript.ts) läuft als Test und trifft Anzahl, Volumen, Hüllquader und Regionen; dazu die Fehlerpfade:
// antworten_fehlen (Kern-Handles danach wie vorher), antwort_passt_nicht (Form, k.ablehnen, Punkt neben der Fläche),
// belegt, Abbruch durch den Nutzer, offenLassen + befehl.antworten, Frist, Zeitlimit, Verbindung weg, Abbruch mitten im
// Kernrechnen, eine werfende Vorschau, erwarteterStand nach dem Warten, Auswahl-Vorgabe als eigener Schritt.
//   node scripts/fern-befehl-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { BETT, hilfslinien, konstruktionsEbene, vorschauErsetzt, vorschauKoerper } from "../src/app/hilfen.ts";
import { regionenStarten } from "../src/app/regionen.ts";
import { aufraeumenPlanen, k, kernBereit, kernSetzen, rueckgaengig, stand, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { startZugabe } from "../src/daten/startwerte.ts";
import { bohrungMerken } from "../src/zustand/einstellungen.ts";
import { lochMasse } from "../src/daten/normteile.ts";
import { Abbruch, abbrechen, aktiv, anforderung, belegteHandles, type LaufErgebnis, naechsteAnforderung, starten } from "../src/befehle/rahmen.ts";
import { alleBefehle, ausfuehrungSetzen, befehl, befehlAnmelden } from "../src/befehle/register.ts";
import { alleBeispiele, SKRIPTE } from "../src/befehle/skript.ts";
import { fernClientsMelden, methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenSzeneAnmelden, objektGeometrie } from "../src/fern/methoden-szene.ts";
import { type AuswahlVorgabe, type BefehlErgebnis, type Ergebnis, istMethode, type Methode, paramsPruefen, type SkriptBeispiel, type Vec3 } from "../src/fern/protokoll.ts";
import { ausfuehren, type FernKontext, fehlerBild, fernBelegt, fernOffen, fernSteuert } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { bohrungAnmelden } from "../src/werkzeuge/bohrung.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
const roh = await kernLaden(); // roh: für den Abbruch mitten im Kernrechnen (anfrage wird dort umgehängt)
kernSetzen(roh);
katalogAnmelden();
(await import("../src/netz/befehle.ts")).netzBefehleAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
(await import("../src/werkzeuge/formen.ts")).formenAnmelden();
(await import("../src/werkzeuge/export.ts")).exportAnmelden();
bohrungAnmelden();
(await import("../src/werkzeuge/loch.ts")).lochAnmelden(); // rundes Loch
(await import("../src/erzeuger/magnet/befehl.ts")).magnetAnmelden();
(await import("../src/erzeuger/bajonett/befehl.ts")).bajonettAnmelden();
(await import("../src/erzeuger/scharnier/befehl.ts")).scharnierAnmelden();
await (await import("./zellen-plugin.ts")).zellenPluginLaden("vase"); // die Vase ist ein Zell-Plugin (plugins/vase)
(await import("../src/stempel/befehl.ts")).stempelAnmelden();
(await import("../src/erzeuger/inlay/befehl.ts")).inlayAnmelden();
(await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
(await import("../src/relief/befehl.ts")).reliefAnmelden();
await (await import("./zellen-plugin.ts")).zellenPluginLaden("gridfinity"); // Zell-Plugin (plugins/gridfinity)
(await import("../src/werkzeuge/ausschnitt.ts")).ausschnittAnmelden();
(await import("../src/werkzeuge/armierung.ts")).armierungAnmelden(); // Armierung
(await import("../src/werkzeuge/ebenen.ts")).ebenenBefehleAnmelden(); // Konstruktionsebenen
(await import("../src/zerleger/befehl.ts")).zerlegerAnmelden(); // 0.95 STL-Zerleger
(await import("../src/werkzeuge/kollision.ts")).kollisionAnmelden(); // 1.1 Kollisionen prüfen
(await import("../src/skizze/befehle.ts")).skizzenBefehleAnmelden(); // Skizzenbefehle fernfähig
if (!(await (await import("../src/skizze/modell.ts")).loeserLaden())) throw new Error("Löser lädt nicht");
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void>) => {
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const nahe = (a: number, b: number, rel = 1e-4) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * rel);

// ── Aufrufe wie vom Kleber ───────────────────────────────────────────────────────────────────────────────
interface Client {
  id: number;
  name: string;
}
const CLAUDE: Client = { id: 1, name: "claude-code" };
const CODEX: Client = { id: 2, name: "codex" };
const kontext = (c: Client, signal = new AbortController().signal): FernKontext => ({ methode: "test", signal, client: { id: c.id, name: c.name, cwd: null }, zeitlimitMs: 0 });

async function rufen<M extends Methode>(m: M, p: Record<string, unknown> = {}, c: Client = CLAUDE, signal?: AbortSignal): Promise<Ergebnis<M>> {
  return (await ausfuehren(m, p, kontext(c, signal))) as Ergebnis<M>;
}
// Fehler wie ihn der Kleber bekäme (fehlerBild: auch Abbrüche) – mit Kürzel und Daten
async function fehler(m: Methode, p: Record<string, unknown>, kuerzel: string, c: Client = CLAUDE, signal?: AbortSignal) {
  try {
    const r = await rufen(m, p, c, signal);
    assert.fail(`${m}: Fehler ${kuerzel} erwartet, kam ${JSON.stringify(r).slice(0, 300)}`);
  } catch (e) {
    if (e instanceof assert.AssertionError) throw e;
    const f = fehlerBild(e);
    assert.equal(f.kuerzel, kuerzel, `${m}: erwartet ${kuerzel}, kam ${f.kuerzel}: ${f.text}`);
    return { text: f.text, daten: (f.daten ?? {}) as Record<string, any> };
  }
}
const befehlRufen = (p: Record<string, unknown>, c: Client = CLAUDE) => rufen("befehl.ausfuehren", p, c);

const neueSzene = async () => {
  await rufen("projekt.neu", { verwerfen: true });
  assert.equal(zustand.peek().szene.objekte.size, 0);
};
// Nach jedem Fernbefehl: nichts läuft, nichts hängt, keine Anzeige „ferngesteuert“
function aufgeraeumt(was: string) {
  assert.equal(aktiv.peek(), null, `${was}: Befehl läuft noch`);
  assert.equal(anforderung.peek(), null, `${was}: Anforderung steht noch`);
  assert.equal(fernSteuert.peek(), null, `${was}: fernSteuert nicht zurückgesetzt`);
  assert.equal(fernOffen.peek(), null, `${was}: fernOffen nicht zurückgesetzt`);
  assert.equal(fernBelegt.peek(), null, `${was}: fernBelegt nicht zurückgesetzt`);
  assert.deepEqual(belegteHandles(), [], `${was}: Vorschau-Handles nicht frei`);
  assert.deepEqual(hilfslinien.peek(), [], `${was}: Hilfslinien stehen noch`);
  assert.equal(vorschauKoerper.peek(), null, `${was}: Vorschau-Körper steht noch`);
  assert.equal(vorschauErsetzt.peek(), null, `${was}: ein Körper ist noch ausgeblendet (vorschauErsetzt)`);
  assert.deepEqual(konstruktionsEbene.peek(), BETT, `${was}: Konstruktionsebene nicht zurück aufs Bett`);
}
// Kern-Anfragen mitlesen, solange f läuft – der Spion sieht jede, nachdem sie abgeschickt ist (und darf eingreifen)
async function mitKernSpion<T>(spion: (art: string, daten: unknown) => void, f: () => Promise<T>): Promise<T> {
  const anfrage = roh.anfrage;
  roh.anfrage = function (this: KernV2, art, daten, optionen) {
    const p = anfrage.call(this, art, daten, optionen);
    spion(art, daten);
    return p;
  } as KernV2["anfrage"];
  try {
    return await f();
  } finally {
    roh.anfrage = anfrage;
  }
}
// Handles im Kern nach dem Aufräumen (Mark-and-Sweep in zustand.ts): was ein abgebrochener Befehl angelegt hat, ist weg
// Aufräumen wartet auf offene Kern-Antworten (Takt 50 ms) – darum bis die Zahl zweimal gleich ist
async function handleZahl(was: string): Promise<number> {
  await bisFrei(was);
  let n = -1;
  for (let i = 0; i < 40; i++) {
    aufraeumenPlanen();
    await schlaf(60);
    const m = (await k().anfrage("status", {})).handles;
    if (m === n) return m;
    n = m;
  }
  assert.fail(`${was}: Handle-Zahl im Kern kommt nicht zur Ruhe (${n})`);
}
// Bis kein Befehl mehr läuft (nach einem Abbruch räumt der Rahmen asynchron auf)
async function bisFrei(was: string) {
  for (let i = 0; i < 500 && aktiv.peek(); i++) await schlaf(2);
  assert.equal(aktiv.peek(), null, `${was}: Befehl endet nicht`);
}
async function volumen(r: BefehlErgebnis): Promise<number> {
  let v = 0;
  for (const id of [...r.neu, ...r.geaendert]) {
    const o = zustand.peek().szene.objekte.get(id)!;
    v += (await objektGeometrie(o))?.volumen ?? 0;
  }
  return v;
}
// Hüllquader über neu+geändert (Welt, mm)
async function huelle(r: BefehlErgebnis): Promise<{ min: Vec3; max: Vec3 }> {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const id of [...r.neu, ...r.geaendert]) {
    const o = zustand.peek().szene.objekte.get(id)!;
    if (o.art === "mass") continue; // ein Maß-Objekt hat keine Geometrie
    const g = await objektGeometrie(o);
    assert.ok(g, `${id}: ohne Geometrie`);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], g.min[i]);
      max[i] = Math.max(max[i], g.max[i]);
    }
  }
  return { min, max };
}
const naheVec = (a: readonly number[], b: readonly number[], tol = 1e-3) => a.every((x, i) => Math.abs(x - b[i]) <= tol);

// ── Testbefehle für Ablehnung, langsame und hängende Befehle ─────────────────────────────────────────────
function testBefehl(id: string, f: Parameters<typeof ausfuehrungSetzen>[1]) {
  befehlAnmelden({ id, name: id.slice(5), suchbegriffe: [], gruppe: "messen", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", nichtInLeiste: true });
  ausfuehrungSetzen(id, f);
}
const schritt = (k: Parameters<Parameters<typeof ausfuehrungSetzen>[1]>[0], name: string) => k.uebernehmen(name, { ...k.zustand(), auswahl: { objekte: [], teile: [] } });
const warten = (k: { signal: AbortSignal }, ms: number) =>
  new Promise<void>((ok, nein) => {
    const t = setTimeout(ok, ms);
    k.signal.addEventListener("abort", () => (clearTimeout(t), nein(k.signal.reason)), { once: true });
  });

// ══ Skript-Hilfe ═════════════════════════════════════════════════════════════════════════════════════════

await test("Skript-Hilfe: jeder gebaute Befehl hat skript oder fern:false, Beispiele passen zum Vertrag", async () => {
  for (const b of alleBefehle()) {
    if (!b.ausfuehren && !b.direkt) continue;
    assert.ok(b.skript, `${b.id}: keine Skript-Hilfe in src/befehle/skript.ts`);
    if (b.skript.fern === false) {
      assert.equal(b.skript.beispiele.length, 0, `${b.id}: fern:false ohne Beispiele`);
      if (b.skript.stattdessen) assert.ok(istMethode(b.skript.stattdessen), `${b.id}: stattdessen „${b.skript.stattdessen}“ ist keine Fern-Methode`);
    } else {
      assert.ok(b.ausfuehren, `${b.id}: nur direkt – fern:false?`);
      assert.ok(b.skript.ablauf.length >= 1 && (b.skript.beispiele.length >= 1 || !!b.skript.ohneBeispiel), `${b.id}: Ablauf und mindestens ein Beispiel (oder ohneBeispiel mit Grund)`);
    }
  }
  for (const id of Object.keys(SKRIPTE)) assert.ok(befehl(id), `Hilfe zu unbekanntem Befehl ${id}`);
  // Die Kugel misst einen Radius-Punkt in der Ebene (wie der Kreis): die Hilfe sagt das, und ein Beispiel mit
  // Punkt über der Ebene läuft als Test – mit Zahlen-Beispielen allein fiel „auf der Oberfläche“ nicht auf
  const kugel = SKRIPTE["koerper.kugel"];
  assert.match(kugel.ablauf[1], /Konstruktionsebene/);
  assert.doesNotMatch(kugel.ablauf[1], /Oberfläche/);
  const ueberEbene = (a: unknown) => typeof a === "string" && /^@.*,.*,\s*[1-9]/.test(a);
  assert.ok(kugel.beispiele.some((b) => ueberEbene(b.antworten[1])), "Kugel: Beispiel mit Radius-Punkt über der Ebene fehlt");
  // Die Bohrung hat eine einzige Frage in Schleife: die Beispiele zeigen Optionen, Orte und beide Abschlüsse
  const bohrung = SKRIPTE["koerper.bohrung"];
  assert.ok(bohrung.beispiele.length >= 3, "Bohrung: mindestens drei Beispiele");
  assert.ok(bohrung.beispiele.some((b) => b.antworten.at(-1) === "fertig") && bohrung.beispiele.some((b) => typeof b.antworten.at(-1) === "string" && /^\d/.test(b.antworten.at(-1) as string)), "Bohrung: fertig und Sacklochtiefe");
  // Der Befehl merkt sich die letzte Wahl: was das Volumen bestimmt, setzt jedes Beispiel selbst
  for (const b of bohrung.beispiele) for (const g of ["groesse", "typ", "passung", "tropfen"]) assert.ok(b.antworten.some((a) => typeof a === "string" && a.startsWith(`${g}=`)), `Bohrung: ${g} nicht ausdrücklich gesetzt`);
  for (const { id, nr, beispiel } of alleBeispiele()) {
    const name = `${id} #${nr + 1}`;
    for (const s of [...(beispiel.aufbau ?? []), { id, antworten: beispiel.antworten }]) {
      const r = paramsPruefen("befehl.ausfuehren", { id: s.id, antworten: s.antworten, ...(s.auswahl && {auswahl:s.auswahl}) });
      assert.ok(r.ok, `${name}: ${JSON.stringify(!r.ok && r.probleme)}`);
      assert.ok(befehl(s.id)?.ausfuehren, `${name}: ${s.id} ist nicht gebaut`);
    }
    if (beispiel.teile) assert.ok(paramsPruefen("teile.suchen", { objekt: "o1", art: beispiel.teile.art, filter: beispiel.teile.filter }).ok, `${name}: teile`);
    assert.ok(beispiel.ergebnis.trim(), `${name}: ergebnis in Worten fehlt`);
    assert.ok(beispiel.erwartet, `${name}: ohne erwartet ist das Beispiel kein Test`);
    // Anzahl und Volumen allein merken vertauschte Achsen, falsche Radien oder offene statt geschlossene Züge nicht
    const e = beispiel.erwartet;
    // Konstruktionsebenen haben keine Hülle – ihr Beispiel nennt Ursprung und Normale
    if ((e.neu ?? 0) > 0 || (e.geaendert ?? 0) > 0) assert.ok((e.min && e.max) || e.ebene, `${name}: erzeugt oder ändert etwas – Hüllquader (min/max) bzw. Ebene fehlt`);
    if (id.startsWith("kurven.")) assert.ok(e.regionen !== undefined, `${name}: Kurven-Beispiel ohne regionen`);
  }
  // befehle.liste reicht sie durch (methoden-szene liest Befehl.skript)
  const l = await rufen("befehle.liste", { ids: ["koerper.quader", "datei.speichern", "ansicht.leistungsHud"] });
  const q = l.befehle.find((b) => b.id === "koerper.quader")!;
  assert.equal(q.fern, true);
  assert.deepEqual(q.skript?.beispiele[0].antworten, ["@0,0,0", "60 40", "5"]);
  assert.ok(Object.isFrozen(q.skript), "Hilfe unveränderlich");
  const nach = new Map(l.befehle.map((b) => [b.id, [b.fern, b.stattdessen ?? null]]));
  assert.deepEqual(Object.fromEntries(nach), { "koerper.quader": [true, null], "datei.speichern": [false, "projekt.speichern"], "ansicht.leistungsHud": [false, null] });
  assert.equal((await rufen("befehle.liste", { ids: ["koerper.quader"], skript: false })).befehle[0].skript, undefined);
});

// Ein Beispiel wie ein Skript: frische Szene, Aufbau (neue Objekte wählen), Kanten über teile.suchen, dann der Befehl
async function beispielAusfuehren(id: string, b: SkriptBeispiel): Promise<BefehlErgebnis> {
  await neueSzene();
  const gewaehlt: string[] = [];
  let erstesNeues: string | undefined;
  for (const s of b.aufbau ?? []) {
    const r = await befehlRufen({ id: s.id, antworten: s.antworten, ...(s.auswahl && {auswahl:s.auswahl}) });
    assert.equal(r.status, "fertig", `Aufbau ${s.id}`);
    assert.deepEqual(r.warnungen, [], `Aufbau ${s.id}: ${r.warnungen.join("; ")}`);
    erstesNeues ??= r.neu[0];
    for (const id of r.entfernt) { const i = gewaehlt.indexOf(id); if (i >= 0) gewaehlt.splice(i,1); }
    if (s.auswaehlen) gewaehlt.push(...new Set([...r.neu,...r.geaendert].filter((id) => !gewaehlt.includes(id))));
  }
  let auswahl: AuswahlVorgabe | undefined;
  if (b.teile) {
    assert.ok(erstesNeues, "teile braucht ein neues Objekt im Aufbau");
    const t = await rufen("teile.suchen", { objekt: erstesNeues, art: b.teile.art, filter: b.teile.filter });
    assert.ok(t.tags.length > 0, "der Filter trifft keine Teile");
    auswahl = { teile: t.tags.map((tag) => ({ objekt: erstesNeues!, art: b.teile!.art, tag })) };
  } else if (b.aufbau?.length) auswahl = { objekte: gewaehlt };
  return befehlRufen({ id, ...(b.parameter ? { parameter: b.parameter } : { antworten: b.antworten }), ...(auswahl && { auswahl }) });
}

// Gemerkte Wahl wie nach einer früheren Bohrung im Fenster (Tropfen an, Gegenseite, M8 grob …): die Beispiele müssen
// trotzdem stimmen – sie setzen alles, was zählt, selbst
bohrungMerken({ groesse: "M8", typ: "zylinderkopf", passung: "lose", seite: "gegenueber", mutter: true, tropfen: "an", ende: "alles" });
for (const { id, nr, beispiel } of alleBeispiele()) {
  await test(`Beispiel ${id} #${nr + 1}: ${beispiel.ergebnis}`, async () => {
    const r = await beispielAusfuehren(id, beispiel);
    const e = beispiel.erwartet ?? {};
    assert.equal(r.status, "fertig");
    assert.equal(r.befehl, id);
    assert.equal(r.lauf?.status, "fertig");
    assert.deepEqual(r.warnungen, [], r.warnungen.join("; "));
    if (!beispiel.parameter) assert.equal(r.verbraucht, beispiel.antworten.length, "jede Antwort verbraucht");
    if (e.neu !== undefined) assert.equal(r.neu.length, e.neu, `neu: ${r.neu.length}`);
    if (e.geaendert !== undefined) assert.equal(r.geaendert.length, e.geaendert, `geändert: ${r.geaendert.length}`);
    if (e.entfernt !== undefined) assert.equal(r.entfernt.length, e.entfernt, `entfernt: ${r.entfernt.length}`);
    if (e.volumen !== undefined) {
      const v = await volumen(r);
      assert.ok(nahe(v, e.volumen), `Volumen ${v}, erwartet ${e.volumen}`);
    }
    if (e.meldung !== undefined) assert.ok(r.meldung?.text.includes(e.meldung), `Meldung „${r.meldung?.text}“ ohne „${e.meldung}“`);
    if (e.regionen !== undefined) assert.equal(r.regionen?.length ?? 0, e.regionen, `regionen: ${r.regionen?.length ?? 0}`);
    if (e.ebene) {
      const eb = [...r.neu, ...r.geaendert].map((id) => zustand.peek().szene.objekte.get(id)).filter((o) => o?.art === "ebene");
      assert.equal(eb.length, 1, "genau eine neue bzw. geänderte Ebene");
      const x = eb[0] as Extract<NonNullable<(typeof eb)[number]>, { art: "ebene" }>;
      assert.ok(naheVec(x.ebene.ursprung, e.ebene.ursprung, 1e-6), `Ursprung ${JSON.stringify(x.ebene.ursprung)}, erwartet ${JSON.stringify(e.ebene.ursprung)}`);
      assert.ok(naheVec(x.ebene.normale, e.ebene.normale, 1e-6), `Normale ${JSON.stringify(x.ebene.normale)}, erwartet ${JSON.stringify(e.ebene.normale)}`);
      const bild = r.objekte.find((o) => o.id === x.id);
      assert.ok(bild?.bezug && !bild.verwaist, "Ergebnis nennt den Bezug");
    }
    if (e.min || e.max) {
      const h = await huelle(r);
      if (e.min) assert.ok(naheVec(h.min, e.min), `min ${JSON.stringify(h.min)}, erwartet ${JSON.stringify(e.min)}`);
      if (e.max) assert.ok(naheVec(h.max, e.max), `max ${JSON.stringify(h.max)}, erwartet ${JSON.stringify(e.max)}`);
    }
    for (const o of r.objekte) assert.ok(zustand.peek().szene.objekte.has(o.id));
    aufgeraeumt(id);
  });
}

// Die Bohrung hat EINE Frage in Schleife: ein Ort daneben darf ein Skript nicht still mit einem Loch weniger
// durchlaufen lassen – und offen gelassen zeigt die Frage Gruppen und Maße wie die Leiste
await test("Bohrung per Fern: Ort daneben → antwort_passt_nicht (art befehl, nichts gebohrt); offen: Gruppen, Info, zurueck, fertig", async () => {
  await neueSzene();
  const platte = (await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] })).neu[0];
  const s0 = stand.peek();
  const d = await fehler("befehl.ausfuehren", { id: "koerper.bohrung", antworten: ["groesse=M3", "typ=durchgang", "@5,5,10", "@50,50,10", "fertig"] }, "antwort_passt_nicht");
  assert.deepEqual([d.daten.index, d.daten.art], [3, "befehl"]);
  assert.match(d.daten.grund, /^Daneben/);
  assert.equal(stand.peek(), s0, "kein Schritt – auch das gültige erste Loch nicht");
  aufgeraeumt("Bohrung daneben");

  const w = await befehlRufen({ id: "koerper.bohrung", antworten: ["groesse=M4", "typ=durchgang", "passung=normal", "@5,5,10", "@15,15,10"], offenLassen: true });
  assert.equal(w.status, "wartet");
  const a = w.anforderung!;
  assert.deepEqual(a.gruppen.map((g) => g.id).slice(0, 4), ["groesse", "typ", "passung", "ende"]);
  assert.equal(a.gruppen[0].optionen.find((o) => o.an)?.wert, "M4");
  assert.deepEqual(a.fang, ["Zentrum"]);
  assert.ok(a.info.some((z) => z.name === "Löcher" && z.wert === "2"), JSON.stringify(a.info));
  assert.ok(a.info.some((z) => z.name === "Bohrung" && z.wert.includes("ISO 273 mittel 4,5")), JSON.stringify(a.info));
  assert.ok(a.beispiel.includes("@x,y,z") && a.beispiel.includes("fertig") && a.beispiel.includes("zurueck"), a.beispiel.join(" | "));
  const r = await rufen("befehl.antworten", { antworten: ["zurueck", "fertig"] });
  assert.deepEqual(r.lauf?.schritte, ["Bohrung M4 Durchgang"]);
  assert.deepEqual(r.geaendert, [platte]);
  const dm = lochMasse("M4", "durchgang", { passung: "normal" }, startZugabe()).schaft.d;
  assert.ok(nahe(await volumen(r), 4000 - (Math.PI * dm * dm * 10) / 4), "ein Loch M4");
  aufgeraeumt("Bohrung offen");
});

// ══ Ergebnis ═════════════════════════════════════════════════════════════════════════════════════════════

await test("Ergebnis: Lauf, neue Objekte als Abbild, Auswahl, Stand; Regionen nur nach Kurven", async () => {
  await neueSzene();
  const r = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "60 40", "5"] });
  assert.deepEqual(r.lauf, { status: "fertig", schritte: ["Quader"] });
  assert.equal(r.neu.length, 1);
  assert.deepEqual([r.geaendert, r.entfernt, r.warnungen], [[], [], []]);
  assert.deepEqual(r.objekte.map((o) => [o.id, o.art, o.name]), [[r.neu[0], "koerper", "Quader 1"]]);
  assert.deepEqual(r.auswahl, { objekte: [r.neu[0]], teile: [] });
  assert.equal(r.stand, stand.peek());
  assert.equal(r.verbraucht, 3);
  assert.equal("regionen" in r || "meldung" in r || "anforderung" in r, false);
  assert.equal(JSON.stringify(r), JSON.stringify(structuredClone(r)), "reine Daten");
  const k = await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  assert.equal(k.regionen?.length, 1);
  assert.deepEqual(k.regionen![0].kurven, k.neu);
  assert.match(k.regionen![0].id, /^region:/);
  aufgeraeumt("Ergebnis");
});

await test("Punkt auf einer Körperfläche: Kurve liegt in der Fläche, Hochziehen vereint; Region-Id gleich nach der Kurve", async () => {
  await neueSzene();
  const q = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] });
  const platte = q.neu[0];
  const oben = await rufen("teile.suchen", { objekt: platte, art: "flaeche", filter: { extrem: "oben" } });
  const r = await befehlRufen({ id: "kurven.rechteck", antworten: [`@5,5,10|${platte}|${oben.tags[0]}`, "5 5"] });
  assert.ok(nahe(r.objekte[0].ebene!.ursprung[2], 10), "Rechteck nicht auf der Oberseite");
  const h = await befehlRufen({ id: "koerper.hochziehen", antworten: ["3"], auswahl: { objekte: r.neu } });
  // Skizze auf der Fläche: die Skizze der Oberseite folgt der neuen Geometrie (Bezug auf den Nachfolger der Fläche) und
  // zählt mit
  assert.deepEqual([h.neu, h.geaendert], [[], [platte, ...r.neu]], "auf der Fläche: mit der Platte vereint");
  assert.ok(nahe(await volumen(h), 4000 + 75));
  // Region-Id aus dem Ergebnis gleich als Punkt (ohne Auswahl fragt Hochziehen nach der Region)
  await neueSzene();
  const k = await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  const region = k.regionen![0].id;
  const z = await befehlRufen({ id: "koerper.hochziehen", antworten: [`@1,1,0|${region}`, "10"], auswahl: { objekte: [] } });
  assert.ok(nahe(await volumen(z), 8000));
  // Punkt daneben: Hochziehen fragt erneut nach der Region – die Höhe passt dann nicht (nichts geht still durch)
  const d = await fehler("befehl.ausfuehren", { id: "koerper.hochziehen", antworten: ["@100,100,0", "10"], auswahl: { objekte: [] } }, "antwort_passt_nicht");
  assert.equal(d.daten.index, 1);
  assert.match(d.daten.anforderung.hinweis, /Region/); // Werkstatt-Wort („Geführt“: „Gezeichnete Fläche“)
  aufgeraeumt("Fläche");
});

await test("Punkt mit Flächen-Tag neben ihrer Ebene → antwort_passt_nicht mit dem Punkt in der Ebene; knapp daneben wird er hineingelegt", async () => {
  await neueSzene();
  const platte = (await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] })).neu[0];
  const oben = (await rufen("teile.suchen", { objekt: platte, art: "flaeche", filter: { extrem: "oben" } })).tags[0];
  const vorne = (await rufen("teile.suchen", { objekt: platte, art: "flaeche", filter: { extrem: "vorne" } })).tags[0];
  const s0 = stand.peek();
  // Oberseiten-Tag mit z = 0: sonst Skizzenebene durch z = 0 – Hochziehen machte eine Tasche von unten
  const a = await fehler("befehl.ausfuehren", { id: "kurven.rechteck", antworten: [`@5,5,0|${platte}|${oben}`, "5 5"] }, "antwort_passt_nicht");
  assert.deepEqual([a.daten.index, a.daten.art], [0, "form"]);
  assert.match(a.daten.grund, new RegExp(`nicht auf Fläche ${oben} von „Quader 1“.* 10 mm neben ihrer Ebene; in der Ebene läge er bei @5,5,10`));
  // Vorderseite (y = 0) mit y = 50: sonst ein Zylinder frei in der Luft
  const b = await fehler("befehl.ausfuehren", { id: "koerper.zylinder", antworten: [`@10,50,5|${platte}|${vorne}`, "2", "4"] }, "antwort_passt_nicht");
  assert.match(b.daten.grund, /50 mm neben ihrer Ebene; in der Ebene läge er bei @10,0,5/);
  assert.equal(stand.peek(), s0, "nichts übernommen");
  // Gerundet (0,03 mm daneben): in die Ebene gelegt – die Skizze liegt exakt auf der Fläche
  const r = await befehlRufen({ id: "kurven.rechteck", antworten: [`@5,5,10.03|${platte}|${oben}`, "5 5"] });
  assert.equal(r.objekte[0].ebene!.ursprung[2], 10);
  assert.deepEqual(r.objekte[0].ebene!.normale, [0, 0, 1]);
  // In der Ebene, aber außerhalb der Fläche: erlaubt (teile.suchen nennt den Schwerpunkt – bei Flächen mit Loch daneben)
  const weit = await befehlRufen({ id: "kurven.kreis", antworten: [`@50,50,10|${platte}|${oben}`, "2"] });
  assert.equal(weit.objekte[0].ebene!.ursprung[2], 10);
  // Verschobener Körper: geprüft wird in Welt (Platzierung), nicht lokal
  await befehlRufen({ id: "transform.verschieben", antworten: ["_ _ 5"], auswahl: { objekte: [platte] } });
  const alt = await fehler("befehl.ausfuehren", { id: "kurven.rechteck", antworten: [`@5,5,10|${platte}|${oben}`, "5 5"] }, "antwort_passt_nicht");
  assert.match(alt.daten.grund, /5 mm neben ihrer Ebene; in der Ebene läge er bei @5,5,15/);
  const neu = await befehlRufen({ id: "kurven.rechteck", antworten: [`@5,5,15|${platte}|${oben}`, "5 5"] });
  assert.equal(neu.objekte[0].ebene!.ursprung[2], 15);
  // Kanten-Tag und JSON-Form mit eigener Normale: Ebene geprüft, Normale bleibt die gegebene
  const j = await fehler("befehl.ausfuehren", { id: "kurven.kreis", antworten: [{ punkt: [5, 5, 0], objekt: platte, tag: oben, normale: [0, 0, 1] }, "2"] }, "antwort_passt_nicht");
  assert.match(j.daten.grund, /15 mm neben ihrer Ebene/);
  aufgeraeumt("Punkt neben Fläche");
});

// ══ Fehlerpfade ══════════════════════════════════════════════════════════════════════════════════════════

await test("antworten_fehlen: Befehl abgebrochen, nichts geändert, offene Frage mit Kurzschrift", async () => {
  await neueSzene();
  const vorher = stand.peek();
  const f = await fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0"] }, "antworten_fehlen");
  assert.equal(f.daten.verbraucht, 1);
  assert.match(f.text, /wartet auf „Gegenecke/);
  assert.match(f.text, /nichts geändert/);
  assert.equal(f.daten.anforderung.befehl, "koerper.quader");
  assert.equal(f.daten.anforderung.quelle, "fern");
  assert.deepEqual(f.daten.anforderung.felder.map((x: { name: string }) => x.name), ["Breite", "Tiefe"]);
  assert.ok(f.daten.anforderung.beispiel.includes("<Breite> <Tiefe>"));
  assert.equal(stand.peek(), vorher, "kein Verlaufsschritt");
  assert.equal(zustand.peek().szene.objekte.size, 0);
  const ohne = await fehler("befehl.ausfuehren", { id: "kurven.kreis" }, "antworten_fehlen");
  assert.equal(ohne.daten.verbraucht, 0);
  aufgeraeumt("antworten_fehlen");
});

await test("antworten_fehlen mit Vorschau (Rundung rechnet vorab): Vorschau weg, Körper wieder sichtbar, Kern-Handles wie vorher", async () => {
  await neueSzene();
  const platte = (await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] })).neu[0];
  const kanten = (await rufen("teile.suchen", { objekt: platte, art: "kante", filter: { typ: "linie", z: 10, extrem: "vorne" } })).tags;
  const vorher = zustand.peek();
  const handles = await handleZahl("vorher");
  let vorschau = 0;
  const f = await mitKernSpion(
    (art) => art === "rundung" && vorschau++,
    () => fehler("befehl.ausfuehren", { id: "bearbeiten.rundung", antworten: [], auswahl: { teile: kanten.map((tag) => ({ objekt: platte, art: "kante", tag })) } }, "antworten_fehlen"),
  );
  assert.equal(vorschau, 1, "die Rundung rechnet ihre Vorschau (r = 1) gleich zu Beginn");
  assert.match(f.daten.anforderung.hinweis, /Radius/);
  assert.equal(zustand.peek().szene, vorher.szene, "Szene per Identität unverändert (nur die Auswahl)");
  aufgeraeumt("antworten_fehlen mit Vorschau");
  assert.equal(await handleZahl("nachher"), handles, "Vorschau-Handle im Kern nicht freigegeben");
});

await test("antwort_passt_nicht (Form): Index, Grund mit passender Kurzschrift; unbekanntes Objekt, unbekannter Tag", async () => {
  await neueSzene();
  const a = await fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "fertig"] }, "antwort_passt_nicht");
  assert.equal(a.daten.index, 1);
  assert.equal(a.daten.art, "form");
  assert.match(a.daten.grund, /kein „fertig“.*passend wäre: @x,y,z \| <Breite> <Tiefe>/);
  const b = await fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "hoch"] }, "antwort_passt_nicht");
  assert.equal(b.daten.index, 2);
  assert.match(b.daten.anforderung.hinweis, /Höhe/);
  const c = await fehler("befehl.ausfuehren", { id: "kurven.rechteck", antworten: ["@0,0,0|o-gibt-es-nicht", "5"] }, "antwort_passt_nicht");
  assert.match(c.daten.grund, /o-gibt-es-nicht/);
  const q = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "10", "10"] });
  const t = await fehler("befehl.ausfuehren", { id: "kurven.rechteck", antworten: [`@5,5,10|${q.neu[0]}|999`, "5"] }, "antwort_passt_nicht");
  assert.match(t.daten.grund, /Tag 999 gibt es an „Quader 1“/);
  assert.equal(zustand.peek().szene.objekte.size, 1, "nur der Quader");
  aufgeraeumt("passt nicht");
});

// Testbefehle (nach dem Regel-Test angemeldet: sie haben keine Skript-Hilfe)
testBefehl("test.treffer", async (k) => {
  for (;;) {
    const r = await k.frage({ hinweis: "Punkt mit x ≥ 0", punkt: true, felder: [], fertigErlaubt: false });
    if (r.art === "punkt" && r.punkt.p[0] >= 0) break;
    k.ablehnen("Kein Körper getroffen");
  }
  schritt(k, "Treffer");
});
testBefehl("test.ablehnenEnde", async (k) => {
  await k.frage({ hinweis: "Enter", punkt: false, felder: [], fertigErlaubt: true });
  k.ablehnen("passt nicht");
});
// Wie die Bohrung mit einem untauglichen vorausgewählten Kreis: Ablehnung vor der ersten Frage
testBefehl("test.vorauswahl", async (k) => {
  k.ablehnen("Kreis „Kreis 1“ liegt neben dem Körper");
  await k.frage({ hinweis: "Weitere Orte – Enter bohrt", punkt: true, felder: [], fertigErlaubt: true });
  schritt(k, "Vorauswahl");
});
testBefehl("test.langsam", async (k) => {
  await k.frage({ hinweis: "Los", punkt: false, felder: [], fertigErlaubt: true });
  await warten(k, 300);
  schritt(k, "Langsam");
});
// Räumt nach dem Abbruch langsam auf (1,2 s) – das eigene Zeitlimit darf den früheren Abbruchgrund nicht überschreiben
testBefehl("test.zaeh", async (k) => {
  await k.frage({ hinweis: "Los", punkt: false, felder: [], fertigErlaubt: true });
  await new Promise<void>((_ok, nein) => k.signal.addEventListener("abort", () => setTimeout(() => nein(k.signal.reason), 1200), { once: true }));
});
// Übernimmt einen Schritt und rechnet dann ewig – ein Abbruch kann ihn nicht mehr zurücknehmen
testBefehl("test.halb", async (k) => {
  await k.frage({ hinweis: "Los", punkt: false, felder: [], fertigErlaubt: true });
  schritt(k, "Halb");
  await warten(k, 3_600_000);
});
testBefehl("test.ewig", async (k) => {
  await k.frage({ hinweis: "Los", punkt: false, felder: [], fertigErlaubt: true });
  await warten(k, 3_600_000);
});
// Eine Vorschau, die beim Tippen wirft (Fehler im Werkzeug) – der Fernbefehl darf nicht ohne Frist hängen bleiben
testBefehl("test.wirft", async (k) => {
  await k.frage({
    hinweis: "Zahl",
    punkt: false,
    felder: [{ name: "A" }],
    fertigErlaubt: false,
    beiEingabe: () => {
      throw new Error("Vorschau kaputt");
    },
  });
  schritt(k, "Wirft");
});
// Mit kompakter Gruppe (Ausklappliste in der Befehlsleiste) – für Esc über die echte Tastatur
testBefehl("test.liste", async (k) => {
  await k.frage({
    hinweis: "Orte anklicken – Enter bohrt",
    punkt: true,
    felder: [],
    fertigErlaubt: true,
    gruppen: [{ id: "typ", name: "Typ", taste: "t", kompakt: true, optionen: [{ wert: "a", name: "A", an: true }, { wert: "b", name: "B" }] }],
  });
  schritt(k, "Liste");
});

await test("k.ablehnen: ohne offenLassen Abbruch mit art „befehl“ – auch wenn weitere Antworten passen würden", async () => {
  await neueSzene();
  const vorher = stand.peek();
  const a = await fehler("befehl.ausfuehren", { id: "test.treffer", antworten: ["@-5,0,0", "@5,0,0"] }, "antwort_passt_nicht");
  assert.deepEqual([a.daten.index, a.daten.art, a.daten.grund], [0, "befehl", "Kein Körper getroffen"]);
  assert.deepEqual(a.daten.anforderung.abgelehnt, { grund: "Kein Körper getroffen" });
  assert.match(a.text, /Antwort 1 abgelehnt/);
  assert.equal(stand.peek(), vorher, "kein Schritt – kein still verlorenes Loch");
  const e = await fehler("befehl.ausfuehren", { id: "test.ablehnenEnde", antworten: ["fertig"] }, "antwort_passt_nicht");
  assert.deepEqual([e.daten.index, e.daten.art, e.daten.grund], [0, "befehl", "passt nicht"]);
  assert.deepEqual(e.daten.anforderung.abgelehnt, { grund: "passt nicht" });
  const ok = await befehlRufen({ id: "test.treffer", antworten: ["@5,0,0"] });
  assert.deepEqual(ok.lauf?.schritte, ["Treffer"]);
  // Abgelehnte Vorauswahl (vor der ersten Frage): ohne offenLassen Fehler, mit offenLassen steht sie an der Frage
  const v = await fehler("befehl.ausfuehren", { id: "test.vorauswahl", antworten: ["fertig"] }, "befehl_fehler");
  assert.match(v.daten.text, /^Vorauswahl abgelehnt: Kreis „Kreis 1“ liegt neben dem Körper/);
  assert.equal(stand.peek(), vorher + 1, "nur der Treffer-Schritt");
  const w = await befehlRufen({ id: "test.vorauswahl", antworten: ["fertig"], offenLassen: true });
  assert.deepEqual([w.status, w.anforderung?.abgelehnt?.grund, w.verbraucht], ["wartet", "Kreis „Kreis 1“ liegt neben dem Körper", 0]);
  assert.match(w.warnungen.join(), /1 weitere Antwort\(en\) verworfen – die Vorauswahl wurde abgelehnt/);
  assert.deepEqual((await rufen("befehl.antworten", { antworten: ["fertig"] })).lauf?.schritte, ["Vorauswahl"], "weiter geht es bewusst");
  aufgeraeumt("ablehnen");
});

await test("Überzählige Antworten: Schritt bleibt, Warnung; befehl_fehler mit Text, Kern-Code und Index", async () => {
  await neueSzene();
  const r = await befehlRufen({ id: "kurven.kreis", antworten: ["@0,0,0", "10", "20"] });
  assert.equal(r.neu.length, 1);
  assert.equal(r.warnungen.length, 1);
  assert.match(r.warnungen[0], /1 Antwort\(en\) nicht gebraucht.*verlauf\.rueckgaengig/);
  const f = await fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10 10", "0"] }, "befehl_fehler");
  assert.deepEqual([f.daten.text, f.daten.kernCode, f.daten.index], ["Die Höhe darf nicht 0 sein", "ungueltige_eingabe", 2]);
  const b = await fehler("befehl.ausfuehren", { id: "koerper.boolean", auswahl: { objekte: [] } }, "befehl_fehler");
  assert.match(b.daten.text, /Mindestens zwei Körper/);
  assert.equal("index" in b.daten, false, "vor jeder Antwort");
  assert.equal(zustand.peek().szene.objekte.size, 1);
  aufgeraeumt("befehl_fehler");
});

await test("Unerwarteter Fehler im laufenden Befehl (Vorschau wirft): befehl_fehler, Befehl beendet, niemand bleibt gesperrt", async () => {
  await neueSzene();
  const f = await fehler("befehl.ausfuehren", { id: "test.wirft", antworten: ["5"] }, "befehl_fehler");
  assert.match(f.text, /^wirft: Interner Fehler: Vorschau kaputt – abgebrochen, nichts geändert$/);
  assert.deepEqual([f.daten.text, f.daten.index, f.daten.stand], ["Interner Fehler: Vorschau kaputt", 0, stand.peek()]);
  aufgeraeumt("wirft");
  const r = await befehlRufen({ id: "kurven.kreis", antworten: ["@0,0,0", "3"] }, CODEX);
  assert.equal(r.neu.length, 1, "ein anderer Client ist sofort wieder frei");
  await fehler("befehl.antworten", { antworten: ["5"] }, "nicht_gefunden");
  // Auch über befehl.antworten (offen gelassen, dann die werfende Antwort)
  assert.equal((await befehlRufen({ id: "test.wirft", antworten: [], offenLassen: true })).status, "wartet");
  const g = await fehler("befehl.antworten", { antworten: ["5"] }, "befehl_fehler");
  assert.match(g.text, /Vorschau kaputt – abgebrochen, nichts geändert/);
  aufgeraeumt("wirft (antworten)");
});

await test("Vorbedingungen: unbekannt (mit Vorschlag), verboten (stattdessen), nicht gebaut, Stand, Auswahl, Params", async () => {
  await neueSzene();
  const u = await fehler("befehl.ausfuehren", { id: "koerper.quadr" }, "befehl_unbekannt");
  assert.ok(u.daten.aehnlich.includes("koerper.quader"), JSON.stringify(u.daten));
  assert.equal((await fehler("befehl.ausfuehren", { id: "datei.exportieren" }, "verboten")).daten.stattdessen, "export.datei");
  assert.equal((await fehler("befehl.ausfuehren", { id: "bearbeiten.rueckgaengig" }, "verboten")).daten.stattdessen, "verlauf.rueckgaengig");
  assert.equal("stattdessen" in (await fehler("befehl.ausfuehren", { id: "ansicht.leistungsHud" }, "verboten")).daten, false);
  // Nicht gebaut: eine nur hier angemeldete Id ohne Ausführung (transform.drehen ist inzwischen gebaut)
  befehlAnmelden({ id: "test.spaeter", name: "spaeter", suchbegriffe: [], gruppe: "messen", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", nichtInLeiste: true });
  assert.equal((await fehler("befehl.ausfuehren", { id: "test.spaeter" }, "nicht_gebaut")).daten.id, "test.spaeter");
  assert.equal((await fehler("befehl.ausfuehren", { id: "koerper.quader", erwarteterStand: 1 }, "stand_veraltet")).daten.stand, stand.peek());
  assert.equal((await fehler("befehl.ausfuehren", { id: "bearbeiten.loeschen", auswahl: { objekte: ["o-weg"] } }, "nicht_gefunden")).daten.id, "o-weg");
  await fehler("befehl.ausfuehren", { id: "koerper.quader", fristMs: 5000 }, "params");
  await fehler("befehl.ausfuehren", { id: "koerper.quader", zeitlimitMs: 10 }, "params");
  await fehler("befehl.antworten", { antworten: [] }, "params");
  // Mit gültigem erwarteterStand und Auswahl (eigener Auswahl-Schritt)
  const q = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "10", "10"], erwarteterStand: stand.peek() });
  const w = await befehlRufen({ id: "bearbeiten.loeschen", auswahl: { objekte: [q.neu[0], q.neu[0]] } });
  assert.deepEqual(w.entfernt, q.neu);
  assert.deepEqual(w.auswahl, { objekte: [], teile: [] });
  aufgeraeumt("Vorbedingungen");
});

await test("erwarteterStand gilt beim Start: ändert der Nutzer die Szene, während der Aufruf auf den Kern wartet → stand_veraltet", async () => {
  await neueSzene();
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] });
  const s = stand.peek();
  kernBereit.value = false; // Kern startet gerade neu: der Aufruf wartet in kernNoetig, noch läuft kein Befehl
  const lauf = rufen("befehl.ausfuehren", { id: "koerper.zylinder", erwarteterStand: s, antworten: ["@0,0,0", "3", "5"] });
  try {
    await schlaf(20);
    assert.equal(aktiv.peek(), null, "noch nicht gestartet");
    assert.ok(rueckgaengig(), "Nutzer: Rückgängig-Knopf (kein Befehl aktiv, also kein Wächter)");
  } finally {
    kernBereit.value = true;
  }
  const f = await lauf.then(
    () => assert.fail("stand_veraltet erwartet"),
    (e: unknown) => fehlerBild(e),
  );
  assert.equal(f.kuerzel, "stand_veraltet");
  assert.equal((f.daten as { stand: number }).stand, stand.peek());
  assert.equal(zustand.peek().szene.objekte.size, 0, "kein Zylinder auf der veränderten Szene");
  aufgeraeumt("Stand beim Start");
});

await test("Auswahl-Vorgabe ist ein eigener Schritt: scheitert der Befehl danach, sagt der Fehler das und nennt den neuen Stand", async () => {
  await neueSzene();
  const q = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "10", "10"] });
  await rufen("auswahl.setzen", { modus: "leeren" });
  const s0 = stand.peek();
  const f = await fehler("befehl.ausfuehren", { id: "transform.verschieben", auswahl: { objekte: q.neu }, antworten: [], erwarteterStand: s0 }, "antworten_fehlen");
  assert.match(f.text, /abgebrochen, nichts geändert außer der Auswahl \(eigener Schritt, neuer stand\)$/);
  assert.deepEqual([f.daten.stand, stand.peek()], [s0 + 1, s0 + 1]);
  assert.deepEqual(zustand.peek().auswahl.objekte, q.neu);
  const p = await fehler("befehl.ausfuehren", { id: "transform.verschieben", auswahl: { objekte: q.neu }, antworten: ["hoch"], erwarteterStand: f.daten.stand }, "antwort_passt_nicht");
  assert.equal(p.daten.stand, s0 + 1, "Auswahl schon gesetzt: kein neuer Schritt");
  assert.doesNotMatch(p.text, /außer der Auswahl/);
  // Korrigiert mit dem gemeldeten Stand wiederholen
  const r = await befehlRufen({ id: "transform.verschieben", auswahl: { objekte: q.neu }, antworten: ["5"], erwarteterStand: f.daten.stand });
  assert.deepEqual(r.geaendert, q.neu);
  // Abbruch (Zeitlimit) nach einem Auswahl-Schritt: ebenso
  await rufen("auswahl.setzen", { modus: "leeren" });
  const z = await fehler("befehl.ausfuehren", { id: "test.ewig", auswahl: { objekte: q.neu }, antworten: ["fertig"], zeitlimitMs: 1000 }, "zeitlimit");
  assert.match(z.text, /nichts geändert außer der Auswahl/);
  assert.deepEqual([z.daten.ausgang, z.daten.stand], ["abgebrochen", stand.peek()]);
  aufgeraeumt("Auswahl-Schritt");
});

await test("Der Nutzer hat Vorrang: sein Befehl → belegt (Auswahl bleibt); laufendenAbbrechen bricht ihn mit „fern“ ab", async () => {
  await neueSzene();
  const nutzer = starten("kurven.rechteck");
  for (let i = 0; i < 100 && !anforderung.peek(); i++) await schlaf(2);
  const auswahlVorher = zustand.peek().auswahl;
  const b = await fehler("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "10", "10"], auswahl: { objekte: [] } }, "belegt");
  assert.deepEqual(b.daten.befehl, { id: "kurven.rechteck", name: "Rechteck", quelle: "nutzer" });
  assert.match(b.daten.hinweis, /laufendenAbbrechen/);
  assert.equal(aktiv.peek()?.id, "kurven.rechteck", "der Befehl des Nutzers läuft weiter");
  assert.equal(zustand.peek().auswahl, auswahlVorher, "die Auswahl-Vorgabe wird erst nach der Prüfung gesetzt");
  const r = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "10", "10"], laufendenAbbrechen: true });
  assert.equal(r.neu.length, 1);
  const n = await nutzer;
  assert.deepEqual([n.status, n.grund], ["abgebrochen", "fern"]);
  aufgeraeumt("Vorrang");
});

// ══ offenLassen ══════════════════════════════════════════════════════════════════════════════════════════

await test("offenLassen: wartet, sperrt andere (belegt), befehl.anforderung liest, befehl.antworten führt zu Ende", async () => {
  await neueSzene();
  const w = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true });
  assert.equal(w.status, "wartet");
  assert.equal(w.lauf, undefined);
  assert.match(w.anforderung!.hinweis, /Gegenecke/);
  assert.deepEqual([w.verbraucht, w.neu, w.warnungen], [1, [], []]);
  assert.deepEqual(aktiv.peek(), { id: "koerper.quader", name: "Quader", quelle: "fern" });
  assert.deepEqual(fernSteuert.peek(), { befehl: "koerper.quader", client: "claude-code" });
  assert.equal(fernOffen.peek()?.client, "claude-code");
  assert.ok(fernOffen.peek()!.bis > Date.now() + 200_000, "Standardfrist 300 s");
  assert.equal(fernBelegt.peek(), null, "kein Aufruf läuft – nur offen");

  const a = await rufen("befehl.anforderung", {}, CODEX);
  assert.deepEqual(a.befehl, { id: "koerper.quader", name: "Quader", quelle: "fern" });
  assert.match(a.anforderung!.hinweis, /Gegenecke/);
  assert.ok(a.fernOffen!.restMs > 0 && a.fernOffen!.client === "claude-code");
  const eigen = await fehler("befehl.ausfuehren", { id: "kurven.kreis" }, "belegt");
  assert.match(eigen.daten.hinweis, /befehl\.antworten oder befehl\.abbrechen/);
  const fremd = await fehler("befehl.ausfuehren", { id: "kurven.kreis", laufendenAbbrechen: true }, "belegt", CODEX);
  assert.deepEqual([fremd.daten.client, fremd.daten.befehl.quelle], ["claude-code", "fern"]);
  await fehler("auswahl.setzen", { modus: "leeren" }, "belegt", CODEX);
  await fehler("verlauf.rueckgaengig", {}, "belegt");
  assert.match((await fehler("befehl.antworten", { antworten: ["60 40"] }, "nicht_gefunden", CODEX)).text, /gehört claude-code/);

  const r = await rufen("befehl.antworten", { antworten: ["60 40", "5"] });
  assert.equal(r.status, "fertig");
  assert.deepEqual(r.lauf?.schritte, ["Quader"]);
  assert.equal(r.verbraucht, 3, "über beide Aufrufe");
  assert.equal(r.neu.length, 1, "Unterschied seit befehl.ausfuehren");
  assert.ok(nahe(await volumen(r), 12_000));
  assert.equal((await fehler("befehl.antworten", { antworten: ["5"] }, "nicht_gefunden")).daten.was, "befehl");
  aufgeraeumt("offen");
});

await test("offenLassen: passt eine Antwort nicht oder lehnt der Befehl ab → wartet mit abgelehnt, Rest verworfen", async () => {
  await neueSzene();
  const w = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "breit", "60 40"], offenLassen: true });
  assert.equal(w.status, "wartet");
  assert.equal(w.verbraucht, 1);
  assert.match(w.anforderung!.abgelehnt!.grund, /^Antwort 2: /);
  assert.match(w.warnungen.join(), /1 weitere Antwort\(en\) verworfen – Antwort 2 passte nicht/);
  assert.match((await rufen("befehl.anforderung")).anforderung!.abgelehnt!.grund, /^Antwort 2/, "steht an der offenen Frage");
  const weiter = await rufen("befehl.antworten", { antworten: ["60 40"], offenLassen: true });
  assert.equal(weiter.status, "wartet");
  assert.equal(weiter.anforderung!.abgelehnt, undefined, "neue Frage, kein alter Grund");
  assert.match(weiter.anforderung!.hinweis, /Höhe/);
  assert.equal((await rufen("befehl.antworten", { antworten: ["5"] })).status, "fertig");

  const t = await befehlRufen({ id: "test.treffer", antworten: ["@-5,0,0", "@-1,0,0"], offenLassen: true });
  assert.deepEqual(t.anforderung!.abgelehnt, { grund: "Kein Körper getroffen" });
  assert.match(t.warnungen.join(), /1 weitere Antwort\(en\) verworfen – Antwort 1 wurde abgelehnt/);
  assert.equal(t.verbraucht, 1);
  const fertig = await rufen("befehl.antworten", { antworten: ["@1,0,0"] });
  assert.deepEqual(fertig.lauf?.schritte, ["Treffer"]);
  aufgeraeumt("offen abgelehnt");
});

await test("Abbruch durch den Nutzer: Esc beendet offenen und laufenden Fernbefehl; ein neuer Befehl von ihm ebenso", async () => {
  await neueSzene();
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true });
  abbrechen("nutzer"); // Esc in tastatur.ts
  await bisFrei("Esc");
  assert.equal(fernOffen.peek(), null);
  const m = await rufen("meldungen.lesen");
  assert.ok(m.meldungen.some((x) => x.quelle === "fern" && x.text.includes("Nutzer (Esc)")), "steht in den Meldungen");
  const e = await fehler("befehl.antworten", { antworten: ["60 40", "5"] }, "abgebrochen");
  assert.deepEqual([e.daten.durch, e.daten.verbraucht], ["nutzer", 1]);
  await fehler("befehl.antworten", { antworten: ["5"] }, "nicht_gefunden"); // nur einmal gemeldet
  assert.equal(zustand.peek().szene.objekte.size, 0);

  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true });
  const nutzer = starten("kurven.kreis"); // der Nutzer startet etwas anderes
  for (let i = 0; i < 200 && aktiv.peek()?.id !== "kurven.kreis"; i++) await schlaf(2);
  assert.equal(aktiv.peek()?.quelle, "nutzer");
  assert.equal(fernSteuert.peek(), null);
  assert.equal((await fehler("befehl.antworten", { antworten: ["5"] }, "abgebrochen")).daten.durch, "neuer_befehl");
  abbrechen();
  await nutzer;

  // Während ein Aufruf läuft (Befehl rechnet)
  const lauf = rufen("befehl.ausfuehren", { id: "test.langsam", antworten: ["fertig"] });
  for (let i = 0; i < 100 && fernSteuert.peek() === null; i++) await schlaf(2);
  await schlaf(20);
  abbrechen("nutzer");
  const f = await lauf.then(
    () => assert.fail("abgebrochen erwartet"),
    (x: unknown) => fehlerBild(x),
  );
  assert.equal(f.kuerzel, "abgebrochen");
  assert.equal((f.daten as { durch: string }).durch, "nutzer");
  assert.equal(stand.peek(), (await rufen("verlauf.lesen")).stand);
  aufgeraeumt("Esc");
});

// Esc über die echte Tastatur (app/tastatur.ts) statt abbrechen() direkt. Ferngesteuert zeigt Kopf.tsx keine
// Ausklappliste; steht offeneListe noch (der Nutzer hatte sie aufgeklappt), darf das erste Esc nicht erst die
// unsichtbare Liste schließen – sonst täte es für ihn scheinbar nichts. Gegenprobe: selbst bedient schließt das
// erste Esc nur die Liste, erst das zweite bricht ab.
await test("Esc bei offener Ausklappliste: ferngesteuert bricht schon das erste ab, selbst bedient schließt es die Liste", async () => {
  const Tast = await import("../src/app/tastatur.ts");
  const esc = () => {
    const e = { key: "Escape", code: "Escape", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, target: null, verhindert: false, preventDefault() { e.verhindert = true; }, stopPropagation() {} };
    Tast.tasteGedrueckt(e as unknown as KeyboardEvent);
    return e;
  };
  // Schein-document nur für diesen Test: das zweite Esc der Gegenprobe liest die Felder der Befehlsleiste
  const vorher = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null, activeElement: null } });
  try {
    await neueSzene();
    const w = await befehlRufen({ id: "test.liste", antworten: [], offenLassen: true });
    assert.equal(w.status, "wartet");
    Tast.offeneListe.value = "typ";
    assert.equal(Tast.listeOffen(), "typ", "die Gruppe steht nicht in der Fern-Anforderung – die Liste gälte ohnehin nicht");
    assert.ok(esc().verhindert, "Esc nicht abgefangen");
    await bisFrei("erstes Esc (fern)");
    const e = await fehler("befehl.antworten", { antworten: ["fertig"] }, "abgebrochen");
    assert.equal(e.daten.durch, "nutzer");
    assert.equal(Tast.listeOffen(), null);
    Tast.offeneListe.value = null;
    aufgeraeumt("Esc mit Liste (fern)");

    const lauf = starten("test.liste");
    assert.ok(await naechsteAnforderung(), "erste Frage fehlt");
    Tast.offeneListe.value = "typ";
    assert.ok(esc().verhindert);
    assert.equal(Tast.offeneListe.value, null, "selbst bedient: Liste nach dem ersten Esc noch offen");
    assert.equal(aktiv.peek()?.id, "test.liste", "selbst bedient: das erste Esc hat schon abgebrochen");
    esc();
    const r = await lauf;
    assert.equal(r.status, "abgebrochen");
    assert.equal(r.grund, "nutzer");
    aufgeraeumt("Esc mit Liste (selbst)");
  } finally {
    Tast.offeneListe.value = null;
    if (vorher) Object.defineProperty(globalThis, "document", vorher);
    else delete (globalThis as { document?: unknown }).document;
  }
});

await test("Frist: offener Fernbefehl ohne befehl.antworten bricht nach fristMs mit „frist“ ab", async () => {
  await neueSzene();
  const w = await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true, fristMs: 1000 });
  assert.ok(fernOffen.peek()!.bis <= Date.now() + 1000);
  assert.ok(w.status === "wartet");
  await schlaf(1100);
  await bisFrei("Frist");
  const e = await fehler("befehl.antworten", { antworten: ["60 40", "5"] }, "abgebrochen");
  assert.equal(e.daten.durch, "frist");
  // befehl.antworten verlängert die Frist neu
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true, fristMs: 1000 });
  await schlaf(700);
  await rufen("befehl.antworten", { antworten: ["60 40"], offenLassen: true, fristMs: 1000 });
  await schlaf(700);
  assert.equal((await rufen("befehl.antworten", { antworten: ["5"] })).status, "fertig", "zweite Frist zählt ab dem zweiten Aufruf");
  aufgeraeumt("Frist");
});

await test("Zeitlimit des Aufrufs: Befehl sauber abgebrochen, zeitlimit {ms, verbraucht}; Abbruch des Transports → abgebrochen", async () => {
  await neueSzene();
  const z = await fehler("befehl.ausfuehren", { id: "test.ewig", antworten: ["fertig"], zeitlimitMs: 1000 }, "zeitlimit");
  assert.deepEqual([z.daten.ms, z.daten.verbraucht, z.daten.ausgang], [1000, 1, "abgebrochen"]);
  assert.match(z.text, /nichts geändert/);
  await bisFrei("Zeitlimit");
  // $/abbrechen bzw. Verbindung weg: das Signal des Aufrufs
  const ab = new AbortController();
  const lauf = rufen("befehl.ausfuehren", { id: "test.langsam", antworten: ["fertig"] }, CLAUDE, ab.signal);
  await schlaf(30);
  ab.abort(new Abbruch("client"));
  const f = await lauf.then(
    () => assert.fail("abgebrochen erwartet"),
    (x: unknown) => fehlerBild(x),
  );
  assert.equal(f.kuerzel, "abgebrochen");
  assert.equal((f.daten as { durch: string }).durch, "client");
  assert.equal(zustand.peek().szene.objekte.size, 0);
  // Transport bricht zuerst ab, das Aufräumen dauert länger als das eigene Zeitlimit: es bleibt „client“
  const ab2 = new AbortController();
  const zaeh = rufen("befehl.ausfuehren", { id: "test.zaeh", antworten: ["fertig"], zeitlimitMs: 1000 }, CLAUDE, ab2.signal);
  await schlaf(50);
  ab2.abort(new Abbruch("client"));
  const g = await zaeh.then(
    () => assert.fail("abgebrochen erwartet"),
    (x: unknown) => fehlerBild(x),
  );
  assert.deepEqual([g.kuerzel, (g.daten as { durch: string }).durch], ["abgebrochen", "client"]);
  // Schritt schon übernommen, dann Zeitlimit: Ausgang „unbekannt“ (nicht „sicher nichts übernommen“)
  const h = await fehler("befehl.ausfuehren", { id: "test.halb", antworten: ["fertig"], zeitlimitMs: 1000 }, "zeitlimit");
  assert.equal(h.daten.ausgang, "unbekannt");
  assert.match(h.text, /übernommen blieb: Halb/);
  aufgeraeumt("Zeitlimit");
});

await test("Abbruch mitten im Kernrechnen (Boolean mit 20 Zylindern): abgebrochen, Vorschau-Handles frei, nichts übernommen", async () => {
  await neueSzene();
  const platte = (await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "100 80", "10"] })).neu[0];
  const zylinder: string[] = [];
  for (let i = 0; i < 20; i++) zylinder.push((await befehlRufen({ id: "koerper.zylinder", antworten: [`@${10 + (i % 5) * 20},${10 + Math.floor(i / 5) * 20},0`, "3", "12"] })).neu[0]);
  const szene = zustand.peek().szene;
  const handles = await handleZahl("vorher");
  // Sobald der Kern das Abziehen rechnet, bricht die Verbindung ab ($/abbrechen bzw. Verbindung weg)
  const ab = new AbortController();
  let gerechnet = 0;
  const spion = (art: string, daten: unknown) => {
    if (art !== "boolean" || (daten as { art: string }).art !== "abziehen") return;
    gerechnet++;
    ab.abort(new Abbruch("client"));
  };
  const f = await mitKernSpion(spion, () => fehler("befehl.ausfuehren", { id: "koerper.boolean", antworten: ["abziehen", "fertig"], auswahl: { objekte: [platte, ...zylinder] } }, "abgebrochen", CLAUDE, ab.signal));
  assert.deepEqual([f.daten.durch, f.daten.ausgang], ["client", "abgebrochen"]);
  assert.match(f.text, /nichts geändert außer der Auswahl/);
  assert.equal(gerechnet, 1, "der Abbruch kam, während der Kern rechnete");
  assert.equal(zustand.peek().szene, szene, "nichts übernommen (Szene per Identität)");
  aufgeraeumt("Abbruch im Kernrechnen");
  assert.equal(await handleZahl("nachher"), handles, "Vorschau- und Welt-Handles im Kern nicht freigegeben");
});

await test("befehl.abbrechen: nur Fernbefehle, nie die des Nutzers; ein fremder Client erfährt es beim nächsten befehl.antworten", async () => {
  await neueSzene();
  assert.deepEqual(await rufen("befehl.abbrechen"), { abgebrochen: false, befehl: null });
  const nutzer = starten("kurven.kreis");
  for (let i = 0; i < 100 && !anforderung.peek(); i++) await schlaf(2);
  assert.deepEqual(await rufen("befehl.abbrechen"), { abgebrochen: false, befehl: { id: "kurven.kreis", name: "Kreis", quelle: "nutzer" } });
  assert.equal(aktiv.peek()?.id, "kurven.kreis");
  abbrechen();
  await nutzer;
  // eigener: still beendet
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true });
  assert.deepEqual(await rufen("befehl.abbrechen"), { abgebrochen: true, befehl: { id: "koerper.quader", name: "Quader", quelle: "fern" } });
  assert.equal(aktiv.peek(), null, "wartet das Ende ab");
  await fehler("befehl.antworten", { antworten: ["5"] }, "nicht_gefunden");
  // fremder: codex beendet den von claude-code
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true });
  assert.equal((await rufen("befehl.abbrechen", {}, CODEX)).abgebrochen, true);
  assert.equal((await fehler("befehl.antworten", { antworten: ["5"] }, "abgebrochen")).daten.durch, "fern");
  // Während ein Aufruf läuft (frei: an der Sperre vorbei)
  const lauf = rufen("befehl.ausfuehren", { id: "test.ewig", antworten: ["fertig"] });
  for (let i = 0; i < 100 && fernBelegt.peek() === null; i++) await schlaf(2);
  assert.equal((await rufen("befehl.abbrechen", {}, CODEX)).abgebrochen, true);
  const f = await lauf.then(
    () => assert.fail("abgebrochen erwartet"),
    (x: unknown) => fehlerBild(x),
  );
  assert.deepEqual([f.kuerzel, (f.daten as { durch: string }).durch], ["abgebrochen", "fern"]);
  aufgeraeumt("befehl.abbrechen");
});

await test("Verbindung weg: offener Fernbefehl endet mit ihr (auch ohne je gemeldet worden zu sein), andere sind wieder frei", async () => {
  await neueSzene();
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0"], offenLassen: true });
  fernClientsMelden([{ id: CLAUDE.id }, { id: CODEX.id }]); // beide da: nichts passiert
  fernClientsMelden([{ id: CLAUDE.id }]); // codex weg: nicht seiner
  assert.equal(aktiv.peek()?.quelle, "fern");
  fernClientsMelden([{ id: CODEX.id }]); // claude-code fehlt – gleich, ob er vorher gemeldet war
  await bisFrei("Verbindung weg");
  await fehler("befehl.antworten", { antworten: ["5"] }, "nicht_gefunden"); // niemand mehr da, dem es zu melden wäre
  const r = await befehlRufen({ id: "kurven.kreis", antworten: ["@0,0,0", "3"] }, CODEX);
  assert.equal(r.neu.length, 1);
  aufgeraeumt("Verbindung weg");
});

await test("Sperre: zwei Clients gleichzeitig – der zweite wartet, bis der erste fertig ist", async () => {
  await neueSzene();
  const reihenfolge: string[] = [];
  const a = rufen("befehl.ausfuehren", { id: "test.langsam", antworten: ["fertig"] }).then((r) => (reihenfolge.push("a"), r));
  const b = befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "10", "10"] }, CODEX).then((r) => (reihenfolge.push("b"), r));
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual(reihenfolge, ["a", "b"]);
  assert.deepEqual(ra.lauf?.schritte, ["Langsam"]);
  assert.equal(rb.neu.length, 1);
  aufgeraeumt("Sperre");
});

await test("Nutzer-Starts bleiben ohne Fern-Anzeige", async () => {
  await neueSzene();
  const r: LaufErgebnis = await starten("bearbeiten.loeschen");
  assert.equal(r.status, "fehler"); // nichts gewählt
  assert.equal(fernSteuert.peek(), null);
  aufgeraeumt("Nutzer-Start");
});


// ══ Skizzen fernfähig ════════════════════════════════════════════════════════════════════════════════════
type SkizzeKurz = { freiheitsgrade: number; status: string; text: string; anzahl: { elemente: number; bedingungen: number; masse: number }; elemente: { n: number; typ: string; a?: number[]; b?: number[]; mitte?: number[]; radius?: number }[]; konflikte?: unknown[] };
const skizzeInfo = async (ref = "Skizze 1") => ((await rufen("objekt.info", { id: ref, detail: "kurz" })) as unknown as { skizze: SkizzeKurz }).skizze;
const el = (tag: number | number[], objekt = "Skizze 1") => (Array.isArray(tag) ? { objekt, art: "element", tags: tag } : { objekt, art: "element", tag });

await test("Skizze: teile.suchen art element: Typ, extrem, naechsteZu, Länge; falsche Filter und Nummern", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  const t = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "linie" } });
  assert.deepEqual(t.tags, [5, 6, 7, 8]);
  assert.deepEqual(t.teile, [{ objekt: zustand.peek().szene.objekte.values().next().value!.id, art: "element", tags: [5, 6, 7, 8] }]);
  assert.deepEqual((await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "punkt" } })).tags, [1, 2, 3, 4]);
  assert.deepEqual((await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "linie", extrem: "vorne" } })).tags, [5]);
  assert.deepEqual((await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { naechsteZu: [40, 10.5, 0] } })).tags, [6]);
  assert.deepEqual((await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { naechsteZu: [40.2, 0.1, 0] } })).tags, [2], "an der Ecke der Punkt, nicht die Linie");
  assert.deepEqual((await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { laenge: 20 } })).tags, [6, 8]);
  const ohne = await rufen("teile.suchen", { art: "element", filter: { typ: "linie", richtung: [1, 0, 0] } });
  assert.deepEqual(ohne.treffer.map((x) => [x.tag, x.typ, x.laenge]), [[5, "linie", 40], [7, "linie", 40]]);
  assert.ok(ohne.treffer.every((x) => x.objekt), "ohne objekt: Treffer tragen ihre Skizze");
  // Richtung mit eigener Winkeltoleranz: eine um 3° geneigte Linie trifft nur mit 5°
  await befehlRufen({ id: "kurven.polylinie", antworten: ["@0,30,0", `@20,${30 + 20 * Math.tan((3 * Math.PI) / 180)},0`, "fertig"] });
  assert.equal((await rufen("teile.suchen", { art: "element", filter: { typ: "linie", richtung: [1, 0, 0], z: 0, in: { min: [-1, 29, -1], max: [21, 32, 1] } } })).anzahl, 0);
  assert.equal((await rufen("teile.suchen", { art: "element", filter: { typ: "linie", richtung: [1, 0, 0], winkelToleranz: 5, in: { min: [-1, 29, -1], max: [21, 32, 1] } } })).anzahl, 1);
  const f = await fehler("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { normale: [0, 0, 1] } }, "params");
  assert.match(f.text, /normale gilt nicht für Skizzenelemente/);
  await fehler("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "zylinder" } }, "params");
  const q = (await befehlRufen({ id: "koerper.quader", antworten: ["@50,0,0", "10 10", "10"] })).neu[0]!;
  await fehler("teile.suchen", { objekt: q, art: "element" }, "nicht_gefunden");
  // Teilbezug mit falscher Nummer, Klick auf eine Nummer, die es nicht gibt
  await fehler("auswahl.setzen", { teile: [el(99)] }, "nicht_gefunden");
  const d = await fehler("befehl.ausfuehren", { id: "skizze.bedingung", auswahl: { objekte: ["Skizze 1"] }, antworten: ["art=waagrecht", "@1,1,0|Skizze 1|99", "fertig"] }, "antwort_passt_nicht");
  assert.match(d.daten.grund, /Element 99 gibt es in „Skizze 1“/);
  aufgeraeumt("Skizze teile.suchen");
});

await test("Skizze: objekt.info einer Skizze: Status, Freiheitsgrade, Elemente in Welt; auswahl.setzen und Ergebnis zeigen Elemente", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  const s = await skizzeInfo();
  assert.equal(s.freiheitsgrade, 4, "Rechteck mit 4 automatischen Bedingungen: Lage + Breite + Höhe");
  assert.equal(s.status, "unterbestimmt");
  assert.equal(s.text, "4 Freiheitsgrade");
  assert.deepEqual(s.anzahl, { punkte: 4, elemente: 4, bedingungen: 4, masse: 0 });
  assert.deepEqual(s.elemente.map((e) => [e.n, e.typ, e.a, e.b]), [[5, "linie", [0, 0, 0], [40, 0, 0]], [6, "linie", [40, 0, 0], [40, 20, 0]], [7, "linie", [40, 20, 0], [0, 20, 0]], [8, "linie", [0, 20, 0], [0, 0, 0]]]);
  const voll = (await rufen("objekt.info", { id: "Skizze 1" })) as unknown as { skizze: SkizzeKurz & { modell: { punkte: unknown[] }; bedingungen: { art: string; auto?: true }[] } };
  assert.equal(voll.skizze.modell.punkte.length, 4);
  assert.deepEqual(voll.skizze.bedingungen.map((b) => [b.art, b.auto]), [["waagrecht", true], ["senkrecht", true], ["waagrecht", true], ["senkrecht", true]]);
  const a = await rufen("auswahl.setzen", { teile: [el([5, 6])] });
  assert.deepEqual(a.auswahl.teile.map((t) => [t.art, t.tag]), [["element", 5], ["element", 6]]);
  await rufen("auswahl.setzen", { modus: "leeren" });
  aufgeraeumt("Skizze objekt.info");
});

await test("Skizze: Halterplatte per Fern: fest + Maße (Teile, dann Wert) → voll bestimmt, Ecken R5, Bohrung konzentrisch Ø 6,4, Maß ändern, Bedingung löschen → +1", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "58 39"] });
  await befehlRufen({ id: "skizze.bedingung", parameter: { art: "fest", elemente: el(1) } });
  const l = await befehlRufen({ id: "messen.mass", auswahl: { teile: [el(5)] }, antworten: ["60"] });
  assert.deepEqual(l.lauf?.schritte, ["Maß 60 mm"]);
  await befehlRufen({ id: "messen.mass", auswahl: { teile: [el(6)] }, antworten: ["40"] });
  let s = await skizzeInfo();
  assert.equal(s.text, "voll bestimmt · 0 Freiheitsgrade");
  assert.deepEqual(s.elemente.find((e) => e.n === 6)!.b, [60, 40, 0]);
  const r = await befehlRufen({ id: "kurven.ecke", parameter: { punkte: { objekt: "Skizze 1", art: "element", filter: { typ: "punkt" } }, radius: 5 } });
  assert.equal(r.lauf?.schritte.length, 4, "eine Ecke je Schritt");
  s = await skizzeInfo();
  assert.equal(s.freiheitsgrade, 0, "nach den Rundungen weiter voll bestimmt");
  assert.equal(s.elemente.filter((e) => e.typ === "bogen").length, 4);
  // Bohrung: Kreis, dann konzentrisch zum Eckbogen unten links und Ø 6,4 – die Teile über teile.suchen
  await befehlRufen({ id: "kurven.kreis", antworten: ["@6,6,0", "3"] });
  const kreis = (await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "kreis" } })).tags;
  const bogen = (await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "bogen", in: { min: [0, 0, -1], max: [5, 5, 1] } } })).tags;
  assert.equal(kreis.length, 1);
  assert.equal(bogen.length, 1);
  await befehlRufen({ id: "skizze.bedingung", parameter: { art: "konzentrisch", elemente: el([kreis[0]!, bogen[0]!]) } });
  await befehlRufen({ id: "messen.mass", auswahl: { teile: [el(kreis[0]!)] }, antworten: ["6.4"] });
  s = await skizzeInfo();
  assert.equal(s.text, "voll bestimmt · 0 Freiheitsgrade");
  const k1 = s.elemente.find((e) => e.typ === "kreis")!;
  assert.deepEqual([k1.mitte, k1.radius], [[5, 5, 0], 3.2]);
  // Ein Klick auf eine Ecke mit „@mitte|…“: die Mitte von Linie 7 (oben) liegt bei y = 40
  const oben = (await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "linie", extrem: "hinten" } })).treffer[0]!;
  assert.deepEqual(oben.mitte, [30, 40, 0]);
  // Maß ändern: das Breitenmaß (Nummer aus objekt.info voll) gewählt, neuer Wert
  const voll = (await rufen("objekt.info", { id: "Skizze 1" })) as unknown as { skizze: { masse: { n: number; art: string; wert: number }[]; bedingungen: { n: number; art: string }[] } };
  const breite = voll.skizze.masse.find((m) => m.wert === 60)!; // nach den Ecken ein Abstand zwischen den virtuellen Ecken
  const g = await befehlRufen({ id: "messen.mass", auswahl: { teile: [el(breite.n)] }, antworten: ["70"] });
  assert.deepEqual(g.lauf?.schritte, ["Maß 60 → 70 mm"]);
  assert.deepEqual((await skizzeInfo()).elemente.find((e) => e.typ === "linie" && e.a?.[1] === 0)!.b?.[0], 65, "untere Linie endet am Eckbogen (70 − 5)");
  // Bedingung löschen (bearbeiten.loeschen mit ihrer Nummer) → ein Freiheitsgrad mehr
  const gleich = voll.skizze.bedingungen.find((b) => b.art === "gleich")!;
  await befehlRufen({ id: "bearbeiten.loeschen", auswahl: { teile: [el(gleich.n)] } });
  assert.equal((await skizzeInfo()).freiheitsgrade, 1);
  aufgeraeumt("Skizze Halterplatte");
});

await test("Skizze: Widerspruch per Fern: waagrecht an einer senkrechten Linie → befehl_fehler, Skizze unverändert; Versatz über parameter", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  const vorher = [...zustand.peek().szene.objekte.values()][0]!;
  const f = await fehler("befehl.ausfuehren", { id: "skizze.bedingung", parameter: { art: "waagrecht", elemente: el(6) } }, "befehl_fehler");
  assert.match(f.text, /widerspricht|schon bestimmt/);
  assert.equal(zustand.peek().szene.objekte.get(vorher.id), vorher, "Skizze unverändert (nur die Auswahl ist ein Schritt)");
  await fehler("befehl.ausfuehren", { id: "kurven.versatz", parameter: { element: { objekt: "Skizze 1", art: "flaeche", tag: 1 }, abstand: 2 } }, "nicht_gefunden"); // eine Skizze hat keine Flächen
  aufgeraeumt("Skizze Widerspruch");
});

await test("Skizze: Fern adressiert Skizze B, während der Nutzer Skizze A offen hat: B wird geändert, A bleibt", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] }); // Skizze 1 auf dem Boden
  const q = (await befehlRufen({ id: "koerper.quader", antworten: ["@100,0,0", "20 20", "10"] })).neu[0]!;
  const oben = (await rufen("teile.suchen", { objekt: q, art: "flaeche", filter: { extrem: "oben" } })).tags[0]!;
  await befehlRufen({ id: "kurven.polylinie", antworten: [`@102,2,10|${q}|${oben}`, "@115,6,10", "fertig"] }); // Skizze 2 auf dem Quader
  const [a, b] = [...zustand.peek().szene.objekte.values()].filter((o) => o.art === "skizze");
  const { skizzeAktiv } = await import("../src/skizze/modus.ts");
  skizzeAktiv.value = a!.id;
  try {
    await befehlRufen({ id: "skizze.bedingung", parameter: { art: "waagrecht", elemente: { objekt: b!.id, art: "element", filter: { typ: "linie" } } } });
  } finally {
    skizzeAktiv.value = null;
  }
  assert.equal(zustand.peek().szene.objekte.get(a!.id), a, "die offene Skizze bleibt");
  const s2 = (await rufen("objekt.info", { id: b!.id })) as unknown as { skizze: { bedingungen: { art: string }[] } };
  assert.deepEqual(s2.skizze.bedingungen.map((x) => x.art), ["waagrecht"]);
  aufgeraeumt("Skizze adressiert");
});

await test("messen.mass per parameter mit Elementen zweier Skizzen → params-Fehler, nichts geändert", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  const q = (await befehlRufen({ id: "koerper.quader", antworten: ["@100,0,0", "20 20", "10"] })).neu[0]!;
  const oben = (await rufen("teile.suchen", { objekt: q, art: "flaeche", filter: { extrem: "oben" } })).tags[0]!;
  await befehlRufen({ id: "kurven.polylinie", antworten: [`@102,2,10|${q}|${oben}`, "@115,6,10", "fertig"] });
  const [a, b] = [...zustand.peek().szene.objekte.values()].filter((o) => o.art === "skizze");
  const vorher = zustand.peek().szene;
  const f = await fehler("befehl.ausfuehren", { id: "messen.mass", parameter: { teile: [el(5, a!.id), { objekt: b!.id, art: "element", filter: { typ: "linie" } }], wert: 30 } }, "params");
  assert.match(f.text, /einer Skizze|derselben Skizze/);
  assert.equal(zustand.peek().szene, vorher, "nichts geändert");
  aufgeraeumt("zwei Skizzen");
});

await test("Skizze: skizze.uebernehmen per Fern: freie Dreiecks-Kurve → Skizze mit 3 Linien", async () => {
  await neueSzene();
  const h = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [30, 0, 0], [0, 20, 0]], geschlossen: true } })).kurve;
  const frei = { id: "frei1", name: "Polylinie 1", art: "kurve", handle: h, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } } as const;
  const z0 = zustand.peek();
  const neu = new Map(z0.szene.objekte);
  neu.set("frei1", frei as never);
  zustand.value = { ...z0, szene: { ...z0.szene, objekte: neu } };
  const r = await befehlRufen({ id: "skizze.uebernehmen", auswahl: { objekte: ["frei1"] } });
  assert.equal(r.neu.length, 1);
  assert.deepEqual(r.entfernt, ["frei1"]);
  const s = await skizzeInfo(r.neu[0]!);
  assert.deepEqual(s.elemente.map((e) => e.typ), ["linie", "linie", "linie"]);
  assert.equal(r.regionen?.length, 1);
  aufgeraeumt("Skizze uebernehmen");
});

await test("Zusammenspiel: teile.suchen kennzeichnet die Vorschläge von skizze.uebernehmen (vorschlag: true), wirksame Bedingungen nicht", async () => {
  await neueSzene();
  const h = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: [[0, 0, 0], [40, 0.5, 0], [40.3, 20, 0], [0, 20.2, 0]], geschlossen: true } })).kurve;
  const frei = { id: "frei1", name: "Polylinie 1", art: "kurve", handle: h, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] } } as const;
  const z0 = zustand.peek();
  const neu = new Map(z0.szene.objekte);
  neu.set("frei1", frei as never);
  zustand.value = { ...z0, szene: { ...z0.szene, objekte: neu } };
  const r = await befehlRufen({ id: "skizze.uebernehmen", auswahl: { objekte: ["frei1"] } });
  const bed = await rufen("teile.suchen", { objekt: r.neu[0]!, art: "element", filter: { typ: "bedingung" } });
  const vs = bed.treffer.filter((t) => t.vorschlag);
  assert.equal(vs.length, 4, JSON.stringify(bed.treffer.map((t) => [t.art, t.vorschlag])));
  assert.deepEqual(vs.map((t) => t.art).sort(), ["senkrecht", "senkrecht", "waagrecht", "waagrecht"]);
  const info = (await rufen("objekt.info", { id: r.neu[0]! })) as unknown as { skizze: { bedingungen: { vorschlag?: true }[] } };
  assert.equal(info.skizze.bedingungen.filter((b) => b.vorschlag).length, 4, "objekt.info voll nennt die Vorschläge");
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@100,0,0", "40 20"] });
  const fest = await rufen("teile.suchen", { art: "element", filter: { typ: "bedingung", regel: "waagrecht" } });
  assert.ok(fest.treffer.some((t) => !t.vorschlag), "Rechteck: wirksame waagrecht ohne Kennzeichen");
  aufgeraeumt("Vorschläge");
});

await test("Skizzenmaße per Fern: teile.suchen findet Bedingungen und Maße (typ, regel, naechsteZu); messen.mass mit parameter (Skizze, Körper); skizze.getrieben → +1 Freiheitsgrad", async () => {
  await neueSzene();
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@0,0,0", "40 20"] });
  // ohne typ bleibt die Suche bei Punkten und Elementen
  const alle = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element" });
  assert.ok(alle.treffer.every((t) => ["punkt", "linie"].includes(t.typ)), "ohne typ keine Bedingungen");
  const bed = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "bedingung" } });
  assert.ok(bed.treffer.length >= 4 && bed.treffer.every((t) => t.typ === "bedingung" && t.art && t.refs?.length), JSON.stringify(bed.treffer[0]));
  const ohneMass = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { nicht: { typ: "mass" } } });
  assert.ok(ohneMass.treffer.every((t) => ["punkt", "linie"].includes(t.typ)), "nicht: {typ} holt keine Bedingungen dazu");
  const waag = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "bedingung", regel: "waagrecht" } });
  assert.equal(waag.treffer.length, 2, "unten und oben waagrecht");
  // regel ohne typ bedingung/mass ist ein Fehler statt still 0 Treffer
  await fehler("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { regel: "waagrecht" } }, "params");
  await fehler("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { oder: [{ typ: "linie" }, { regel: "waagrecht" }] } }, "params");
  // Maß per parameter: Länge der unteren Linie 50, dann Ø über parameter am Körper
  const l = await befehlRufen({ id: "messen.mass", parameter: { teile: el(5), wert: 50 } });
  assert.deepEqual(l.lauf?.schritte, ["Maß 50 mm"]);
  const masse = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "mass" } });
  assert.equal(masse.treffer.length, 1);
  assert.deepEqual([masse.treffer[0]!.art, masse.treffer[0]!.wert, masse.treffer[0]!.refs], ["laenge", 50, [5]]);
  const naechst = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "mass", naechsteZu: masse.treffer[0]!.mitte } });
  assert.deepEqual(naechst.tags, masse.tags);
  // ein oder-Zweig ohne typ bedingung/mass holt keine Regeln dazu; regel unter typ gilt auch in nicht
  const oder = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { oder: [{ typ: "mass" }, { z: 0 }] } });
  assert.ok(!oder.treffer.some((t) => t.typ === "bedingung"), `oder {z} ohne Bedingungen: ${oder.treffer.map((t) => t.typ).join(",")}`);
  assert.equal(oder.treffer.filter((t) => t.typ === "mass").length, 1);
  assert.ok(oder.treffer.some((t) => t.typ === "linie"));
  assert.equal((await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "mass", nicht: { regel: "winkel" } } })).treffer.length, 1);
  await fehler("teile.suchen", { objekt: "Skizze 1", art: "flaeche", filter: { regel: "laenge" } }, "params");
  // getrieben per parameter: das Maß gibt seinen Freiheitsgrad frei, die Geometrie bleibt
  const fg = (await skizzeInfo()).freiheitsgrade;
  const g = await befehlRufen({ id: "skizze.getrieben", parameter: { mass: { objekt: "Skizze 1", art: "element", filter: { typ: "mass", regel: "laenge" } } } });
  assert.deepEqual(g.lauf?.schritte, ["Maß getrieben"]);
  assert.equal((await skizzeInfo()).freiheitsgrade, fg + 1);
  const getr = await rufen("teile.suchen", { objekt: "Skizze 1", art: "element", filter: { typ: "mass" } });
  assert.equal(getr.treffer[0]!.getrieben, true);
  await befehlRufen({ id: "skizze.getrieben", auswahl: { teile: [el(masse.tags[0]!)] } });
  assert.equal((await skizzeInfo()).freiheitsgrade, fg, "zurück auf treibend (Auswahl statt parameter)");
  await fehler("befehl.ausfuehren", { id: "skizze.getrieben", parameter: { mass: el(5) } }, "params"); // eine Linie ist kein Maß
  // Körper: Quader 20 × 20 × 10, Abstand unten/oben per parameter mit bewegt
  await neueSzene();
  await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] });
  const q = [...zustand.peek().szene.objekte.values()][0]!;
  const r = await befehlRufen({ id: "messen.mass", parameter: { teile: [{ objekt: q.id, art: "flaeche", filter: { extrem: "unten" } }, { objekt: q.id, art: "flaeche", filter: { extrem: "oben" } }], wert: 14, bewegt: "beide" } });
  assert.deepEqual(r.lauf?.schritte, ["Maß 10 → 14 mm"]);
  const h = (await objektGeometrie(zustand.peek().szene.objekte.get(q.id)!))!;
  assert.deepEqual([h.min[2], h.max[2]].map((x) => Math.round(x * 1e6) / 1e6), [-2, 12]);
  await fehler("befehl.ausfuehren", { id: "messen.mass", parameter: { teile: { objekt: q.id, art: "flaeche", filter: { typ: "eben" } }, wert: 5 } }, "params"); // sechs Flächen
  // Körperteile per parameter, während der Nutzer eine Skizze offen hat → trotzdem das Körpermaß
  await befehlRufen({ id: "kurven.rechteck", antworten: ["@40,0,0", "10 10"] });
  const sk = [...zustand.peek().szene.objekte.values()].find((o) => o.art === "skizze")!;
  const { skizzeAktiv } = await import("../src/skizze/modus.ts");
  skizzeAktiv.value = sk.id;
  try {
    const r2 = await befehlRufen({ id: "messen.mass", parameter: { teile: [{ objekt: q.id, art: "flaeche", filter: { extrem: "unten" } }, { objekt: q.id, art: "flaeche", filter: { extrem: "oben" } }], wert: 16 } });
    assert.deepEqual(r2.lauf?.schritte, ["Maß 14 → 16 mm"]);
  } finally {
    skizzeAktiv.value = null;
  }
  const h2 = (await objektGeometrie(zustand.peek().szene.objekte.get(q.id)!))!;
  assert.deepEqual([h2.min[2], h2.max[2]].map((x) => Math.round(x * 1e6) / 1e6), [-2, 14]);
  aufgeraeumt("Skizzenmaße Fern");
});

await test("Zerleger per Fern (Prüffund): Optionen in beliebiger Reihenfolge, Ablage plant nicht neu", async () => {
  const { zerlegerZaehler } = await import("../src/zerleger/plan.ts");
  const platte = async () => {
    await neueSzene();
    return (await befehlRufen({ id: "koerper.quader", antworten: ["@0,0,0", "600 100", "20"] })).neu[0];
  };
  // fugen= vor mittelebene=, stufen=/duebel= nach kanaele=keine: die Gruppen stehen immer in der Frage (gesperrt, solange
  // sie nicht wirken) – durchgehend gilt, sobald die Mittelebene an ist: beide Hälften bei x = 200 und 400 → 3 + 3 Teile
  // (versetzt wären es 3 + 4)
  const q = await platte();
  const r = await befehlRufen({ id: "druck.zerleger", auswahl: { objekte: [q] }, antworten: ["fugen=durchgehend", "mittelebene=auto", "kanaele=keine", "stufen=fest", "duebel=cfk-4", "ablage=zusammen", "fertig"] });
  assert.equal(r.neu.length, 6);
  aufgeraeumt("Zerleger Reihenfolge");
  // Ablage ändert den Plan nicht: dreimal umschalten rechnet keinen Plan mehr als einmal setzen
  const plaene = async (antworten: string[]) => {
    const id = await platte();
    const p0 = zerlegerZaehler.plaene;
    await befehlRufen({ id: "druck.zerleger", auswahl: { objekte: [id] }, antworten: [...antworten, "fertig"] });
    return zerlegerZaehler.plaene - p0;
  };
  const einmal = await plaene(["kanaele=keine", "ablage=zusammen"]);
  const oft = await plaene(["kanaele=keine", "ablage=zusammen", "ablage=drucklage", "ablage=zusammen", "ablage=drucklage", "ablage=zusammen"]);
  assert.equal(oft, einmal);
  assert.equal(einmal, 2); // Start und kanaele=keine
  aufgeraeumt("Zerleger Ablage");
});

await test("Parameter-Schema als Kurztext: Felder mit Typ, Pflicht/Vorgabe und Grenzen statt 19 k JSON-Schema; Befehle ohne Schema werden genannt", async () => {
  const { kurzfassung } = await import("../src/fern/client.ts");
  const r = (await rufen("befehle.liste", { ids: ["koerper.zylinder", "koerper.bohrung", "koerper.boolean"], detail: "schema" })) as unknown as { befehle: { id: string; parameter: unknown }[]; ohneSchema?: string[] };
  // die JSON-Antwort bleibt wie sie war (parameter = JSON-Schema); neu nur die Liste der Befehle ohne Schema
  assert.deepEqual(r.befehle.map((b) => b.id), ["koerper.zylinder", "koerper.bohrung"]);
  assert.equal(typeof r.befehle[0]!.parameter, "object");
  assert.deepEqual(r.ohneSchema, ["koerper.boolean"]);
  const text = kurzfassung("befehle.liste", r).join("\n");
  assert.ok(text.length < 2500, `kurz: ${text.length} Zeichen (JSON: ${JSON.stringify(r).length})`);
  assert.ok(JSON.stringify(r).length > 3 * text.length, "der Kurztext ist deutlich kürzer als das JSON-Schema");
  // je Feld eine Zeile: Name, Typ mit Grenzen, Pflicht/optional
  assert.match(text, /^koerper\.zylinder\b/m);
  assert.match(text, /^ +hoehe +Zahl +Pflicht/m);
  assert.match(text, /^ +radius +Zahl >0 ≤10000 +optional/m);
  assert.match(text, /^ +mitte +\[Zahl, Zahl, Zahl\] +Pflicht/m);
  assert.match(text, /^ +groesse +"M2"\|"M2\.5"\|"M3"/m, "Auswahlwerte stehen im Typ");
  assert.match(text, /^ +tiefe +"durch" \| Zahl >0 ≤10000 +optional/m);
  assert.match(text, /koerper\.boolean: kein parameter-Schema/);
  // detail hilfe nennt die Felder von „parameter“ mit (Ablauf und Parameternamen in einer Antwort)
  const h = (await rufen("befehle.liste", { ids: ["bearbeiten.fase"], detail: "hilfe" })) as unknown as { befehle: { id: string; felder?: string[] }[] };
  assert.ok(h.befehle[0]!.felder?.some((f) => /^ *kanten /.test(f)) && h.befehle[0]!.felder.some((f) => /^ *breite +Zahl >0/.test(f)), `felder: ${JSON.stringify(h.befehle[0]!.felder)}`);
  assert.match(kurzfassung("befehle.liste", h).join("\n"), /parameter \(befehl … --parameter JSON\):\n +kanten .*\n +breite +Zahl >0/);
  // ohne ids keine Liste „ohneSchema“ (bei einer Suche wären es hunderte)
  const suche = (await rufen("befehle.liste", { suche: "zylinder", detail: "schema" })) as unknown as { ohneSchema?: string[] };
  assert.equal(suche.ohneSchema, undefined);
});

console.log(`\nAlle ${n} Fern-Befehl-Tests bestanden (Kern: ${kernArt}).`);
process.exit(0);
