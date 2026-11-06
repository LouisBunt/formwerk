// K6-Suite (Plan §2.3, Wiederherstellungsvertrag): Speicher-Neustart des WASM-Workers über PortKern – auf demselben
// Weg wie im Renderer (die echte wasm.worker.ts in Node-Workern, siehe vertrag-worker-test.ts).
//   node scripts/k6-test.ts
// Nur WASM: K6 gibt es nur für den Worker. fwkern hat sein Journal; dass er die K6-Bausteine nicht kennt (lesen.handle
// ignoriert, zaehler abgelehnt), prüft vertrag-test.ts --kern=nativ.
//
// Vertrag Nr. 5: 300 Booleans → Neustart → Volumen und Tags gleich; zwei Neustarts hintereinander; danach kollidieren
// neue Handles und Tags nicht; Undo über den Neustart hinweg; Anfragen während des Neustarts warten (Abbruch in der
// Warteschlange inklusive); Heap danach unter der Schwelle – automatisch nach `aufraeumen`, nur zwischen Befehlen.
// Dazu Nr. 3 und 4: Rückfall auf die Umschreibtabelle, wenn der Kern Wunschnummern ignoriert; ein gescheiterter
// Wechsel lässt den alten Worker weiterrechnen und meldet „Speicher knapp – speichern und neu starten“.

import assert from "node:assert/strict";
import { EINHEIT } from "../src/daten/schema.ts";
import { K6_MELDUNG, type KernEndpunkt, type NeustartBericht, PortKern } from "../src/kern2/client.ts";
import { type Anfrage, type Handle, KernFehler, type Tag, type Vec3 } from "../src/kern2/protokoll.ts";
import { abbilden, ANFRAGE_HANDLES, Umschreibung } from "../src/kern2/umschreiben.ts";
import { leererZustand, mitObjekt, type SzObjekt, type Zustand } from "../src/szene/szene.ts";
import { Verlauf } from "../src/szene/verlauf.ts";
import { Halter, portKernStarten, wasmEndpunkt } from "./vertrag-worker-test.ts";

let bestanden = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  const t0 = performance.now();
  try {
    await f();
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
  bestanden++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const wirft = async (p: Promise<unknown>, code: KernFehler["code"]) => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof KernFehler, `kein KernFehler: ${String(e)}`);
    assert.equal(e.code, code, `falscher Fehlercode: ${e.code} – ${e.message}`);
    return e;
  }
  assert.fail(`erwartet: Fehler ${code}`);
};
const mb = (b: number | undefined) => (b === undefined ? "?" : (b / 2 ** 20).toFixed(0));

// Fingerabdruck eines Shapes: Volumen und Tag-Listen in Kern-Reihenfolge
interface Abdruck { volumen: number; flaechen: Tag[]; kanten: Tag[] }
const abdruck = async (k: PortKern, h: Handle): Promise<Abdruck> => {
  const i = await k.anfrage("info", { handle: h });
  return { volumen: i.volumen, flaechen: i.flaechen.map((f) => f.tag), kanten: i.kanten.map((e) => e.tag) };
};
const abdruecke = async (k: PortKern, hs: Handle[]) => {
  const m = new Map<Handle, Abdruck>();
  for (const h of hs) m.set(h, await abdruck(k, h));
  return m;
};
const gleicheAbdruecke = async (k: PortKern, vorher: Map<Handle, Abdruck>, nur?: (h: Handle, i: number) => boolean) => {
  let i = 0;
  for (const [h, a] of vorher) if (!nur || nur(h, i++)) assert.deepEqual(await abdruck(k, h), a, `Handle ${h} hat sich verändert`);
};
const quaderIn = async (k: PortKern, ecke: Vec3, groesse: Vec3) => (await k.anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const koerper = (id: string, handle: Handle) =>
  ({ id, name: id, art: "koerper", handle, platzierung: EINHEIT, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] }) as unknown as SzObjekt;
const mit = (z: Zustand, o: SzObjekt): Zustand => ({ ...z, szene: mitObjekt(z.szene, o) });
const handlesJetzt = (v: Verlauf) => [...v.zustand.szene.objekte.values()].map((o) => (o as { handle: Handle }).handle);

// Ein Endpunkt, der Anfragen auf dem Weg zum Kern umbaut (Fehler- und Rückfallpfade erzwingen)
const umgebaut = (e: KernEndpunkt, f: (n: Anfrage) => Anfrage): KernEndpunkt => ({
  postMessage: (n) => e.postMessage("art" in n ? f(n) : n),
  get onmessage() { return e.onmessage; },
  set onmessage(h) { e.onmessage = h; },
  start: () => e.start?.(),
  close: () => e.close?.(),
  terminate: () => e.terminate?.(),
});

// Ein neuer Worker, der nach seiner n-ten status-Antwort stirbt – als Ereignis, ohne offene Anfrage – und danach schweigt
// (Gutachten W1-4, Runde 2: der Wechsel hing dann bzw. schaltete auf den toten Worker um)
const sterbend = (e: KernEndpunkt, nachStatus: number): KernEndpunkt => {
  let tot = false, n = 0;
  let empfang: KernEndpunkt["onmessage"] = null;
  const w: KernEndpunkt = {
    postMessage: (m) => { if (!tot) e.postMessage(m); },
    get onmessage() { return empfang; },
    set onmessage(h) {
      empfang = h;
      e.onmessage = h && ((ev) => {
        if (tot) return;
        h(ev);
        const a = ev.data;
        if ("ok" in a && a.ok && "kern" in (a.ergebnis as object) && ++n === nachStatus) {
          tot = true;
          w.onmessageerror?.(ev);
        }
      });
    },
    onmessageerror: null,
    close: () => e.close?.(),
    terminate: () => e.terminate?.(),
  };
  return w;
};
const zeitlimit = <T>(p: Promise<T>, ms: number, was: string) =>
  Promise.race([p, new Promise<never>((_, nein) => setTimeout(() => nein(new Error(`${was}: hängt seit ${ms} ms`)), ms).unref())]);

// ── Rein: Umschreibtabelle ────────────────────────────────────────────────────────────────────────────────────────
await test("Umschreibtabelle (rein): Pfade, Nachsicht bei freigeben/aufraeumen, Fehlerdetails, Wunschnummer", () => {
  assert.deepEqual(abbilden({ profil: 5, hoehe: 3, boolean: { art: "vereinen", ziel: 7 } }, ANFRAGE_HANDLES.hochziehen, (h) => h * 10),
    { profil: 50, hoehe: 3, boolean: { art: "vereinen", ziel: 70 } });
  const u = new Umschreibung(100);
  u.setzen(5, 1);
  u.setzen(7, 2);
  assert.deepEqual(u.anfrage("boolean", { art: "vereinen", ziel: 5, werkzeuge: [7] }).daten, { art: "vereinen", ziel: 1, werkzeuge: [2] });
  assert.throws(() => u.anfrage("info", { handle: 6 }), (e: unknown) => e instanceof KernFehler && e.code === "nicht_gefunden" && e.details?.handle === 6);
  assert.deepEqual(u.anfrage("freigeben", { handles: [5, 6] }).daten, { handles: [1] }); // Unbekanntes fällt weg
  const t = u.anfrage("boolean", { art: "vereinen", ziel: 5, werkzeuge: [7] });
  assert.equal(u.ergebnis("boolean", { koerper: 3, historie: { abbildung: [], erzeugtAus: [] } }, t).koerper, 100, "neues Handle bekommt die nächste externe Nummer");
  assert.equal(u.internVon(100), 3);
  assert.equal(u.fehler({ code: "nicht_gefunden", text: "", details: { handle: 2 } }, t).details?.handle, 7, "Fehlerdetails zeigen interne Nummern");
  assert.throws(() => u.anfrage("lesen", { daten: new Uint8Array(), format: "brep-text", handle: 50 }), (e: unknown) => e instanceof KernFehler && e.code === "ungueltige_eingabe");
  const l = u.anfrage("lesen", { daten: new Uint8Array(), format: "brep-text", handle: 200 });
  assert.equal(l.gewuenscht, 200);
  assert.ok(!("handle" in l.daten), "die Wunschnummer geht nicht an den Kern");
  assert.equal(u.ergebnis("lesen", { handle: 4 }, l).handle, 200);
  u.nachErfolg("aufraeumen", { lebend: [5, 200] });
  assert.deepEqual([u.internVon(5), u.internVon(7), u.internVon(100), u.internVon(200)], [1, undefined, undefined, 4]);
});

await test("Ohne K6-Optionen (nativer Host): neustarten → nicht_unterstuetzt", async () => {
  const stumm: KernEndpunkt = { postMessage() {}, onmessage: null };
  await wirft(new PortKern(stumm).neustarten([]), "nicht_unterstuetzt");
});

// W2b-2: Fälligkeit über den Zuwachs (Attrappe mit gesteuertem Heap). Sollwerte aus den Regeln: fällig ab erstem Heap
// + Zuwachs (nicht erst ab der festen Schwelle); ein gescheiterter automatischer Wechsel unter der Schwelle meldet nicht
// „Speicher knapp“ und versucht es erst ab Heap + K6_NACHSCHLAG wieder; ein von Hand gestarteter meldet wie bisher.
await test("K6-Zuwachs (W2b-2, Attrappe): fällig ab Start-Heap + Zuwachs; früher Fehlschlag still, danach erst ab + Nachschlag", async () => {
  const MB = 2 ** 20;
  let heap = 100 * MB;
  const attrappe = (scheitert: boolean): KernEndpunkt => {
    const e: KernEndpunkt = {
      onmessage: null,
      postMessage(n) {
        if (!("art" in n)) return;
        const ergebnis = n.art === "status" ? { handles: 0, zaehler: { handle: 1, tag: 1 }, heap } : n.art === "aufraeumen" ? { verbleibend: 0 } : {};
        const a = scheitert ? { id: n.id, ok: false, fehler: { code: "kern_abgestuerzt", text: "startet nicht" } } : { id: n.id, ok: true, ergebnis, heap };
        queueMicrotask(() => e.onmessage?.({ data: a } as MessageEvent));
      },
    };
    return e;
  };
  const knapp: string[] = [];
  const berichte: NeustartBericht[] = [];
  const pk = new PortKern(attrappe(false), { neustart: { erzeugen: () => attrappe(true), zuwachs: 8 * MB } });
  pk.onSpeicherKnapp = (t) => knapp.push(t);
  pk.nachNeustart = (b) => berichte.push(b);
  await pk.anfrage("status", {});
  assert.equal(pk.neustartFaellig, false, "100 MB: Start-Heap");
  heap = 108 * MB - 1;
  await pk.anfrage("status", {});
  assert.equal(pk.neustartFaellig, false, "Zuwachs knapp unter 8 MB");
  heap = 108 * MB;
  await pk.anfrage("status", {});
  assert.equal(pk.neustartFaellig, true, "Zuwachs 8 MB → fällig (feste Schwelle 1 GiB weit weg)");
  await pk.anfrage("aufraeumen", { lebend: [] });
  const b = await pk.laufenderNeustart;
  assert.ok(b && !b.ok, "der neue Worker startet nicht → Fehlschlag");
  assert.deepEqual(knapp, [], "früher automatischer Fehlschlag meldet nicht „Speicher knapp“");
  heap = 108 * MB + 256 * MB - 1;
  await pk.anfrage("status", {});
  assert.equal(pk.neustartFaellig, false, "nächster Versuch erst ab Heap + Nachschlag");
  heap = 108 * MB + 256 * MB;
  await pk.anfrage("status", {});
  assert.equal(pk.neustartFaellig, true);
  const b2 = await pk.neustarten([]); // von Hand: meldet wie bisher
  assert.ok(!b2.ok);
  assert.deepEqual(knapp, [K6_MELDUNG]);
  assert.equal(berichte.length, 2);
  pk.ausgefallen();
});

// ── Über PortKern mit echten Workern ────────────────────────────────────────────────────────────────────────────
const lauf = await portKernStarten("wasm", { neustart: { erzeugen: wasmEndpunkt, automatisch: false } });
const k = lauf.kern;
const frisch = k.heap!;
console.log(`    Heap eines frischen Workers: ${mb(frisch)} MB`);
const SOLL = 60 * 60 * 4 - Math.PI * 4; // Platte 60 × 60 × 4 mit einem Loch r 1
const basis = await quaderIn(k, [0, 0, 0], [60, 60, 4]);
const ergebnisse: Handle[] = [];
const werkzeuge: Handle[] = [];
let lebend: Handle[] = [];
let vorher = new Map<Handle, Abdruck>();
let z0 = { handle: 0, tag: 0 };

await test("300 Booleans → Neustart → Volumen und Tags gleich, Freigegebenes bleibt weg", async () => {
  for (let i = 0; i < 300; i++) {
    const w = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [3 + (i % 18) * 3, 3 + Math.floor(i / 18) * 3, -1], achse: [0, 0, 1], radius: 1, hoehe: 6 } })).koerper;
    werkzeuge.push(w);
    ergebnisse.push((await k.anfrage("boolean", { art: "abziehen", ziel: basis, werkzeuge: [w] })).koerper);
  }
  lebend = [basis, ...ergebnisse];
  await k.anfrage("aufraeumen", { lebend }); // die Werkzeuge fallen weg (automatisch: aus – kein Neustart hier)
  vorher = await abdruecke(k, lebend);
  for (const h of ergebnisse) assert.ok(Math.abs(vorher.get(h)!.volumen - SOLL) < 1e-6, `Volumen ${vorher.get(h)!.volumen} statt ${SOLL}`);
  z0 = (await k.anfrage("status", {})).zaehler!;
  const b = await k.neustarten(lebend);
  console.log(`    ${b.handles} Handles in ${b.ms.toFixed(0)} ms, Heap ${mb(b.heapVorher)} → ${mb(b.heapNachher)} MB`);
  assert.ok(b.ok, `Neustart gescheitert: ${b.fehler}`);
  assert.deepEqual([b.handles, b.umschreibung], [301, false]);
  assert.equal((await k.anfrage("status", {})).handles, 301);
  await gleicheAbdruecke(k, vorher);
  for (const w of werkzeuge.filter((_, i) => i % 10 === 0)) await wirft(k.anfrage("info", { handle: w }), "nicht_gefunden");
  assert.equal(k.offen, 0);
});

await test("Zwei Neustarts hintereinander (ein zweiter Aufruf während des ersten bekommt denselben Lauf)", async () => {
  const erster = k.neustarten(lebend);
  assert.equal(k.neustarten([]), erster, "paralleler Aufruf startet einen zweiten Wechsel");
  const b1 = await erster;
  const b2 = await k.neustarten(lebend);
  assert.ok(b1.ok && b2.ok, `${b1.fehler ?? ""} ${b2.fehler ?? ""}`);
  assert.equal((await k.anfrage("status", {})).handles, 301);
  await gleicheAbdruecke(k, vorher, (_, i) => i % 15 === 0);
});

await test("Danach kollidieren neue Handles und Tags nicht (Zähler des alten Workers fortgesetzt)", async () => {
  const z = (await k.anfrage("status", {})).zaehler!;
  assert.ok(z.handle >= z0.handle && z.tag >= z0.tag, `Zähler zurückgefallen: ${JSON.stringify(z)} < ${JSON.stringify(z0)}`);
  const q = await quaderIn(k, [70, 0, 0], [5, 5, 5]);
  assert.ok(q >= z0.handle && q > Math.max(...werkzeuge), `neues Handle ${q} trifft eine schon vergebene Nummer`);
  const aq = await abdruck(k, q);
  assert.ok([...aq.flaechen, ...aq.kanten].every((t) => t >= z0.tag), "neuer Tag trifft einen schon vergebenen");
  // Eine Operation auf altem und neuem Shape: alles, was nicht geerbt ist, liegt hinter den alten Zählern
  const v = await k.anfrage("boolean", { art: "vereinen", ziel: ergebnisse[0], werkzeuge: [q] });
  assert.ok(v.koerper >= z0.handle);
  const geerbt = new Set([...vorher.get(ergebnisse[0])!.flaechen, ...vorher.get(ergebnisse[0])!.kanten, ...aq.flaechen, ...aq.kanten]);
  const av = await abdruck(k, v.koerper);
  assert.ok([...av.flaechen, ...av.kanten].every((t) => geerbt.has(t) || t >= z0.tag), "Boolean nach dem Neustart vergibt alte Tags neu");
  assert.ok(Math.abs(av.volumen - (SOLL + 125)) < 1e-6);
  await k.anfrage("freigeben", { handles: [q, v.koerper] });
});

await test("Undo über den Neustart hinweg (Verlauf mit Undo- und Redo-Ständen)", async () => {
  const v = new Verlauf(leererZustand());
  const a1 = await quaderIn(k, [0, 0, 10], [10, 10, 10]);
  v.ausfuehren("Quader", mit(v.zustand, koerper("a", a1)));
  const kante = (await abdruck(k, a1)).kanten[0];
  const a2 = (await k.anfrage("rundung", { koerper: a1, kanten: [kante], radius: 1 })).koerper;
  v.ausfuehren("Rundung", mit(v.zustand, koerper("a", a2)));
  const b1 = await quaderIn(k, [20, 0, 10], [5, 5, 5]);
  v.ausfuehren("Quader 2", mit(v.zustand, koerper("b", b1)));
  assert.ok(v.rueckgaengig()); // b1 hält jetzt nur noch der Redo-Stand, a1 nur der Undo-Stand
  const alt = await abdruecke(k, [a1, a2, b1]);
  const b = await k.neustarten(v.lebendeHandles(lebend));
  assert.ok(b.ok, b.fehler);
  assert.ok(v.rueckgaengig());
  assert.deepEqual(handlesJetzt(v), [a1]);
  assert.deepEqual(await abdruck(k, a1), alt.get(a1));
  // Weiterarbeiten am Undo-Stand im neuen Worker: dieselbe Kante, dieselbe Rundung
  const nochmal = (await k.anfrage("rundung", { koerper: a1, kanten: [kante], radius: 1 })).koerper;
  assert.ok(Math.abs((await abdruck(k, nochmal)).volumen - alt.get(a2)!.volumen) < 1e-9);
  assert.ok(v.wiederholen() && v.wiederholen());
  assert.deepEqual(handlesJetzt(v).sort(), [a2, b1].sort());
  await gleicheAbdruecke(k, alt);
  await k.anfrage("freigeben", { handles: [a1, a2, b1, nochmal] });
});

await test("Anfragen während des Neustarts warten; Abbruch in der Warteschlange; Unterwegs-Ergebnisse leben mit", async () => {
  const z = (await k.anfrage("status", {})).zaehler!;
  // Vor dem Aufruf gesendet: rechnet im alten Worker zu Ende, sein Handle überlebt, obwohl es nicht in `lebend` steht
  const unterwegs = k.anfrage("primitiv", { def: { art: "kugel", mitte: [100, 0, 0], radius: 2 } });
  let fertig = false;
  const lauf2 = k.neustarten(lebend).then((b) => ((fertig = true), b));
  assert.ok(k.laufenderNeustart, "Neustart läuft nicht");
  const p1 = k.anfrage("primitiv", { def: { art: "quader", ecke: [80, 0, 0], groesse: [2, 3, 4] } });
  const p2 = k.anfrage("info", { handle: ergebnisse[7] });
  const ac = new AbortController();
  const p3 = k.anfrage("primitiv", { def: { art: "quader", ecke: [90, 0, 0], groesse: [1, 1, 1] } }, { signal: ac.signal });
  assert.ok(k.offen >= 3, `nur ${k.offen} offene Anfragen`);
  ac.abort();
  await wirft(p3, "abgebrochen");
  assert.ok(!fertig, "Abbruch in der Warteschlange wartete auf das Ende des Neustarts");
  const kugel = (await unterwegs).koerper;
  const q = (await p1).koerper;
  assert.ok(fertig, "eine wartende Anfrage lief vor dem Ende des Neustarts");
  assert.ok(q >= z.handle && q > kugel);
  assert.ok(Math.abs((await p2).volumen - SOLL) < 1e-6);
  const b = await lauf2;
  assert.ok(b.ok, b.fehler);
  assert.equal(b.handles, lebend.length + 1, "das unterwegs entstandene Handle wurde nicht gerettet");
  assert.ok(Math.abs((await abdruck(k, kugel)).volumen - (4 / 3) * Math.PI * 8) < 1e-6);
  assert.ok(Math.abs((await abdruck(k, q)).volumen - 24) < 1e-9);
  assert.equal((await k.anfrage("status", {})).handles, lebend.length + 2, "die abgebrochene Anfrage hat ein Handle erzeugt");
  await k.anfrage("freigeben", { handles: [kugel, q] });
  assert.equal(k.offen, 0);
});

// Gutachten W1-4 (eigene Sonde 20.10.): bytegleich ist die BREP-Rundreise nur für einen Teil der Shapes – Kegel,
// Region, Fase, Drehen und jedes Einbacken kamen mit „-0“ bzw. 1 ULP anders zurück. Eine bytegenaue Prüfung ließe K6
// in echten Szenen scheitern („Speicher knapp“), darum vergleicht PortKern Wort für Wort mit Rundung (brepGleich).
await test("Alle Shape-Arten überstehen den Neustart (Kegel, Kurven, Region, eingebacken gespiegelt/skaliert, Fase, Drehen, leer)", async () => {
  const fein = async (h: Handle) => {
    const i = await k.anfrage("info", { handle: h });
    const r = (v: number) => Math.round(v * 1e9) / 1e9;
    return JSON.stringify([i.art, r(i.volumen), r(i.flaeche), i.flaechen.map((f) => [f.tag, f.typ, r(f.flaeche)]), i.kanten.map((e) => [e.tag, e.typ, r(e.laenge)])]);
  };
  const q = await quaderIn(k, [0, 0, 0], [10, 8, 6]);
  const kante = (await abdruck(k, q)).kanten[0];
  const poly = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[0, 0, 0], [20, 0, 0], [20, 10, 0], [0, 10, 0]] } })).kurve;
  const kreis = (await k.anfrage("kurve", { def: { art: "kreis", mitte: [5, 5, 0], normale: [0, 0, 1], radius: 3 } })).kurve;
  const region = (await k.anfrage("regionen", { ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, kurven: [poly, kreis] })).regionen[0];
  const loch = (await k.anfrage("primitiv", { def: { art: "zylinder", basis: [5, 4, -1], achse: [0, 0, 1], radius: 2, hoehe: 8 } })).koerper;
  const bool = (await k.anfrage("boolean", { art: "abziehen", ziel: q, werkzeuge: [loch] })).koerper;
  await k.anfrage("tessellieren", { handle: bool, qualitaet: "anzeige" }); // Dreiecksnetz hängt am Shape
  const profil = (await k.anfrage("kurve", { def: { art: "polylinie", geschlossen: true, punkte: [[5, 0, 0], [10, 0, 0], [10, 0, 10], [5, 0, 10]] } })).kurve;
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  const einbacken = async (h: Handle, matrix: number[]) => (await k.anfrage("einbacken", { handle: h, matrix })).handle;
  const kegel = (await k.anfrage("primitiv", { def: { art: "kegel", basis: [0, 0, 0], achse: [0, 0, 1], radius1: 3, radius2: 0, hoehe: 4 } })).koerper;
  const faelle: Handle[] = [
    q, poly, kreis, region, bool, kegel,
    (await k.anfrage("kurve", { def: { art: "spline", punkte: [[0, 0, 0], [3, 2, 0], [6, -1, 0], [9, 4, 0]] } })).kurve,
    (await k.anfrage("hochziehen", { profil: region, hoehe: 5 })).koerper,
    (await k.anfrage("fase", { koerper: q, kanten: [kante], breite: 1 })).koerper,
    (await k.anfrage("rundung", { koerper: q, kanten: [kante], radius: 1 })).koerper,
    await einbacken(bool, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1]),
    await einbacken(bool, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    await einbacken(bool, [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]),
    await einbacken(kegel, [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1]),
    (await k.anfrage("drehen", { profil, achse: { punkt: [0, 0, 0], richtung: [0, 0, 1] }, winkel: 90, start: 10 })).koerper,
    (await k.anfrage("boolean", { art: "schneiden", ziel: q, werkzeuge: [await quaderIn(k, [100, 0, 0], [1, 1, 1])] })).koerper,
  ];
  const alt = new Map<Handle, string>();
  for (const h of faelle) alt.set(h, await fein(h));
  const b = await k.neustarten([...lebend, ...faelle]);
  assert.ok(b.ok && b.handles === lebend.length + faelle.length, `Neustart scheitert an einer Shape-Art: ${b.fehler}`);
  for (const [h, a] of alt) assert.equal(await fein(h), a, `Handle ${h} hat sich verändert`);
  await k.anfrage("aufraeumen", { lebend });
});
await lauf.beenden();

await test("Späte Antwort im Wechsel: Abbruch nach getaner Rechnung → verworfen, nicht gerettet; alter Worker abgekoppelt", async () => {
  const hz: { h?: Halter } = {};
  const lauf2 = await portKernStarten("wasm", { endpunkt: (p) => (hz.h = new Halter(p)), neustart: { erzeugen: wasmEndpunkt, automatisch: false } });
  const k2 = lauf2.kern, h = hz.h!;
  try {
    const bleibt = await quaderIn(k2, [0, 0, 0], [2, 3, 4]);
    const ac = new AbortController();
    h.halten = true;
    const spaet = k2.anfrage("primitiv", { def: { art: "quader", ecke: [5, 0, 0], groesse: [1, 1, 1] } }, { signal: ac.signal });
    const id = h.letzteId;
    while (!h.puffer.some((a) => a.id === id && "ok" in a)) await new Promise((r) => setTimeout(r, 2)); // gerechnet, Antwort hängt
    const fertigesHandle = (h.puffer.find((a) => a.id === id && "ok" in a && a.ok) as { ergebnis: { koerper: Handle } }).ergebnis.koerper;
    const wechsel = k2.neustarten([bleibt]); // wartet auf die hängende Antwort
    ac.abort(); // der alte Worker verwirft das fertige Ergebnis
    h.freilassen();
    await wirft(spaet, "abgebrochen");
    const b = await wechsel;
    assert.ok(b.ok && b.handles === 1, `spät verworfenes Handle wurde gerettet: ${JSON.stringify(b)}`);
    assert.equal(h.onmessage, null, "der alte Worker ist nicht abgekoppelt – seine Antworten kämen noch an");
    await wirft(k2.anfrage("info", { handle: fertigesHandle }), "nicht_gefunden");
    assert.equal((await k2.anfrage("status", {})).handles, 1);
    assert.ok(Math.abs((await abdruck(k2, bleibt)).volumen - 24) < 1e-9);
    assert.ok((await quaderIn(k2, [9, 0, 0], [1, 1, 1])) > fertigesHandle, "die verworfene Nummer wurde neu vergeben");
  } finally {
    await lauf2.beenden();
  }
});

await test("Heap danach unter der Schwelle: automatisch nach aufraeumen, nur ohne offene Anfrage", async () => {
  const schwelle = frisch + 1; // jedes Wachstum über den Heap eines frischen Workers
  const berichte: unknown[] = [];
  const lauf3 = await portKernStarten("wasm", { neustart: { erzeugen: wasmEndpunkt, schwelle } });
  const k3 = lauf3.kern;
  k3.nachNeustart = (b) => berichte.push(b);
  try {
    const platte = await quaderIn(k3, [0, 0, 0], [40, 40, 4]);
    const behalten: Handle[] = [platte];
    let n = 0;
    // Heap über die Schwelle treiben – mit lebendem Speicher: Zwischenstände bleiben bis zum nächsten aufraeumen, dazu je
    // fünf Booleans eine fein tessellierte Kugel (die Triangulation hängt am Shape). Früher genügte das Leck der Booleans
    // allein (~180 KB je Stück im WASM-Build); seit Clear() vor dem Löschen (Restpunkt 0.8) wächst der Heap davon nicht mehr.
    while (!k3.neustartFaellig && n < 3000) {
      const w = (await k3.anfrage("primitiv", { def: { art: "zylinder", basis: [2 + (n % 12) * 3, 2 + Math.floor(n / 12) % 12 * 3, -1], achse: [0, 0, 1], radius: 1, hoehe: 6 } })).koerper;
      const r = (await k3.anfrage("boolean", { art: "abziehen", ziel: platte, werkzeuge: [w] })).koerper;
      if (n % 5 === 0) await k3.anfrage("tessellieren", { handle: (await k3.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 100 + n], radius: 20 + (n % 7) } })).koerper, qualitaet: "export" });
      if (n++ % 25 === 0) behalten.push(r);
    }
    assert.ok(k3.neustartFaellig, `Heap ${mb(k3.heap)} MB erreicht die Schwelle nach ${n} Booleans nicht`);
    console.log(`    Schwelle ${mb(schwelle)} MB nach ${n} Booleans erreicht (Heap ${mb(k3.heap)} MB)`);
    const alt = await abdruecke(k3, behalten);
    // Anfrage unterwegs: aufraeumen gehört dann zu einem Befehl → kein Neustart
    const offen = k3.anfrage("info", { handle: platte });
    const a1 = k3.anfrage("aufraeumen", { lebend: behalten });
    const laeuft = () => k3.laufenderNeustart; // ohne Verengung durch assert (der Getter ändert sich)
    assert.ok(!laeuft(), "Neustart trotz offener Anfrage");
    await Promise.all([offen, a1]);
    assert.equal(berichte.length, 0);
    // Zwischen zwei Befehlen: nach aufraeumen startet K6 von selbst – mit genau dieser lebenden Menge
    const a2 = k3.anfrage("aufraeumen", { lebend: behalten });
    const wechsel = laeuft();
    assert.ok(wechsel, "kein Neustart nach aufraeumen zwischen Befehlen");
    const danach = k3.anfrage("status", {}); // wartet in der Schlange, kommt vom neuen Worker
    assert.ok((await a2).verbleibend === behalten.length);
    const b = await wechsel;
    assert.ok(b.ok, b.fehler);
    console.log(`    automatisch: ${b.handles} Handles in ${b.ms.toFixed(0)} ms, Heap ${mb(b.heapVorher)} → ${mb(b.heapNachher)} MB`);
    assert.equal(b.handles, behalten.length);
    assert.ok(b.heapNachher! < schwelle && k3.heap! < schwelle, `Heap nach dem Neustart ${mb(b.heapNachher)} MB ≥ Schwelle ${mb(schwelle)} MB`);
    const st = await danach;
    assert.ok(st.heap! < schwelle && st.handles === behalten.length);
    assert.ok(!k3.neustartFaellig);
    assert.equal(berichte.length, 1);
    await gleicheAbdruecke(k3, alt);
  } finally {
    await lauf3.beenden();
  }
});

await test("Scheitert der Wechsel, rechnet der alte Worker weiter und meldet „Speicher knapp“; Rückfall Umschreibtabelle", async () => {
  let modus: "kantenTagsWeg" | "wirft" | "stirbtNachStart" | "stirbtVorUmschalten" | "ohneWunschnummer" | "normal" = "kantenTagsWeg";
  const erzeugen = (): KernEndpunkt => {
    if (modus === "wirft") throw new Error("Worker lässt sich nicht starten");
    const e = wasmEndpunkt();
    if (modus === "normal") return e;
    if (modus === "stirbtNachStart") return sterbend(e, 1);
    if (modus === "stirbtVorUmschalten") return sterbend(e, 2);
    return umgebaut(e, (n) => {
      if (n.art !== "lesen") return n;
      // kantenTagsWeg: der neue Kern vergibt frische Kanten-Tags → die Prüfung muss das merken
      // ohneWunschnummer: wie fwkern – das Feld kommt nicht an, der Kern zählt selbst
      return { ...n, daten: modus === "kantenTagsWeg" ? { ...n.daten, kantenTags: undefined } : { ...n.daten, handle: undefined } };
    });
  };
  const meldungen: string[] = [];
  const lauf4 = await portKernStarten("wasm", { neustart: { erzeugen, automatisch: false } });
  const k4 = lauf4.kern;
  k4.onSpeicherKnapp = (t) => meldungen.push(t);
  try {
    const hs: Handle[] = [];
    for (let i = 0; i < 8; i++) hs.push(await quaderIn(k4, [i * 10, 0, 0], [i + 1, 2, 3]));
    hs.push((await k4.anfrage("boolean", { art: "vereinen", ziel: hs[0], werkzeuge: [hs[1]] })).koerper);
    await k4.anfrage("freigeben", { handles: [hs[2], hs[5]] }); // Lücken in den Nummern
    const leben = hs.filter((h) => h !== hs[2] && h !== hs[5]);
    const alt = await abdruecke(k4, leben);
    const z = (await k4.anfrage("status", {})).zaehler!;

    // 1. Prüfung schlägt an: alter Worker bleibt, eine wartende Anfrage rechnet er, alles ist unverändert
    const r1 = k4.neustarten(leben);
    const wartet = k4.anfrage("info", { handle: leben[3] });
    const b1 = await r1;
    assert.ok(!b1.ok && /verändert/.test(b1.fehler ?? ""), `Prüfung hat nicht angeschlagen: ${JSON.stringify(b1)}`);
    assert.deepEqual(meldungen, [K6_MELDUNG]);
    assert.equal((await wartet).volumen, alt.get(leben[3])!.volumen);
    assert.equal((await k4.anfrage("status", {})).handles, leben.length);
    await gleicheAbdruecke(k4, alt);
    // 2. Neuer Worker startet gar nicht
    modus = "wirft";
    const b2 = await k4.neustarten(leben);
    assert.ok(!b2.ok && meldungen.length === 2);
    await gleicheAbdruecke(k4, alt);
    const nachFehler = await quaderIn(k4, [0, 50, 0], [1, 1, 1]);
    assert.ok(nachFehler >= z.handle);
    await k4.anfrage("freigeben", { handles: [nachFehler] });
    // 2b. Neuer Worker stirbt zwischen zwei Anfragen: nach dem Start bzw. kurz vor dem Umschalten
    for (const m of ["stirbtNachStart", "stirbtVorUmschalten"] as const) {
      modus = m;
      const gemeldet: number = meldungen.length;
      const b: NeustartBericht = await zeitlimit(k4.neustarten(leben), 20000, `Wechsel (${m})`);
      assert.ok(!b.ok, `${m}: umgeschaltet auf einen toten Worker`);
      assert.equal(meldungen.length, gemeldet + 1);
      await gleicheAbdruecke(k4, alt);
      assert.equal((await k4.anfrage("status", {})).handles, leben.length, `${m}: der alte Worker rechnet nicht mehr`);
    }

    // 3. Kern ignoriert die Wunschnummer → Umschreibtabelle: die Szene behält ihre Nummern
    modus = "ohneWunschnummer";
    const z3 = (await k4.anfrage("status", {})).zaehler!;
    const b3 = await k4.neustarten(leben);
    assert.ok(b3.ok && b3.umschreibung, `kein Rückfall auf die Tabelle: ${JSON.stringify(b3)}`);
    assert.equal(meldungen.length, 4);
    await gleicheAbdruecke(k4, alt);
    const st = await k4.anfrage("status", {});
    assert.equal(st.handles, leben.length);
    assert.ok(st.zaehler!.handle >= z3.handle, "externer Zähler zurückgefallen");
    const q = await quaderIn(k4, [0, 60, 0], [2, 2, 2]);
    assert.ok(q >= z3.handle && !leben.includes(q), `neue externe Nummer ${q} kollidiert`);
    assert.ok((await abdruck(k4, q)).flaechen.every((t) => t >= z3.tag), "Tag-Zähler nicht fortgesetzt");
    const v = (await k4.anfrage("boolean", { art: "vereinen", ziel: leben[0], werkzeuge: [q] })).koerper;
    assert.ok(v > q && Math.abs((await abdruck(k4, v)).volumen - (alt.get(leben[0])!.volumen + 8)) < 1e-9);
    assert.deepEqual(await k4.anfrage("freigeben", { handles: [q, 987654] }), { freigegeben: 1, verbleibend: leben.length + 1 });
    const f = await wirft(k4.anfrage("info", { handle: q }), "nicht_gefunden");
    assert.equal(f.details?.handle, q, "Fehlerdetails zeigen die interne Nummer");
    await k4.anfrage("aufraeumen", { lebend: [...leben.slice(1), v] }); // leben[0] fällt weg
    await wirft(k4.anfrage("info", { handle: leben[0] }), "nicht_gefunden");
    alt.delete(leben[0]);
    alt.set(v, await abdruck(k4, v));

    // 4. Aus dem Tabellen-Betrieb zurück zu gleichen Nummern
    modus = "normal";
    const lebendJetzt = [...alt.keys()];
    const b4 = await k4.neustarten(lebendJetzt);
    assert.ok(b4.ok && !b4.umschreibung, `zurück zu gleichen Nummern gescheitert: ${JSON.stringify(b4)}`);
    await gleicheAbdruecke(k4, alt);
    assert.equal((await k4.anfrage("status", {})).handles, lebendJetzt.length);
    const q2 = await quaderIn(k4, [0, 70, 0], [1, 1, 1]);
    assert.ok(q2 > v, `nach dem Tabellen-Betrieb vergibt der Kern ${q2} (≤ ${v})`);
    assert.equal(meldungen.length, 4);
  } finally {
    await lauf4.beenden();
  }
});

// W2b-2 (Louis 22.10.: „K6-Schwelle senken“): F2 §12 „20 Neubauten: WASM-Speicher unter +10 MB“, gemessen wie in W2-5
// (scripts/eurorack-test.ts): Heap über PortKern vor und nach 20 Bauten des Panels K2 (8 TE, 4 Klinken, 2 Potis) – hier
// wie in der App: zwischen zwei Bauten `aufraeumen` mit der lebenden Menge, K6 mit den Standardwerten (K6_ZUWACHS).
// Bis Restpunkt 0.8 verlor jeder Boolean im WASM-Build ~180 KB (je Panel ≈ 2,3 MB): der Heap sprang nach ~22 Bauten von
// 100 auf 127 MB, und erst der Zuwachs-Neustart hielt die Runden unter +10 MB. Seit Clear() vor dem Löschen der
// Algorithmen und dem Leeren der BRepCheck-Karte (wasmkern.ts) wachsen 60 Neubauten nicht mehr um K6_ZUWACHS – ganz
// ohne Neustart. Den Zuwachs-Neustart selbst prüft der Test danach mit einem echten Sprung (lebende, fein tessellierte
// Kugeln bis zum nächsten `aufraeumen`): er holt ihn zurück, das behaltene Teil und das Panel bleiben gleich.
await test("K6-Zuwachs (W2b-2): Eurorack 3 × 20 Neubauten je Runde ≤ +10 MB WASM-Heap ohne Neustart; ein echter Sprung → Neustart holt ihn zurück", async () => {
  const { eurorackTeileBauen } = await import("../src/werkzeuge/eurorack.ts");
  const { bauteileText, eurorackPlan, eurorackVorgaben } = await import("../src/werkzeuge/eurorack-layout.ts");
  const { Werkzeugbau } = await import("../src/werkzeuge/werkzeugbau.ts");
  const { K6_ZUWACHS } = await import("../src/kern2/client.ts");
  assert.ok(K6_ZUWACHS < 10 * 2 ** 20, "Zuwachs-Schwelle unter dem Budget von 10 MB");
  const B = (typ: "klinke" | "poti9", x: number, y: number) => ({ typ, x, y, drehung: 0 as const });
  const r = eurorackPlan(
    { ...eurorackVorgaben(), te: 8, rippen: "seiten", bauteile: bauteileText([B("klinke", 10.01, 21.07), B("klinke", 30.33, 21.07), B("klinke", 10.01, 36.31), B("klinke", 30.33, 36.31), B("poti9", 10.01, 89.65), B("poti9", 30.33, 89.65)]) },
  );
  assert.ok(r.ok, !r.ok ? r.fehler : "");
  const berichte: NeustartBericht[] = [];
  const lauf5 = await portKernStarten("wasm", { neustart: { erzeugen: wasmEndpunkt } });
  const k5 = lauf5.kern;
  k5.nachNeustart = (b) => berichte.push(b);
  try {
    const behalten = await quaderIn(k5, [0, 0, 0], [10, 20, 3]);
    const vorher = await abdruecke(k5, [behalten]);
    let volumen: number | null = null;
    const panelBauen = async () => {
      const wb = new Werkzeugbau(k5);
      const s = wb.sitzung();
      try {
        const h: Handle = (await eurorackTeileBauen(k5, r.plan, { cache: s })).panel;
        const v: number = (await k5.anfrage("info", { handle: h })).volumen;
        if (volumen === null) volumen = v;
        assert.equal(v, volumen, "gleiches Volumen nach jedem Bau (auch nach einem Neustart)");
      } finally {
        s.abgeben();
        await wb.leeren();
      }
      await k5.anfrage("aufraeumen", { lebend: [behalten] }); // zwischen zwei Befehlen wie zustand.ts
      await k5.laufenderNeustart;
    };
    const start = (await k5.anfrage("status", {})).heap!;
    for (let runde = 0; runde < 3; runde++) {
      const heap0 = (await k5.anfrage("status", {})).heap!;
      for (let i = 0; i < 20; i++) await panelBauen();
      const heap = (await k5.anfrage("status", {})).heap!;
      console.log(`    Runde ${runde + 1}: Heap ${mb(heap0)} → ${mb(heap)} MB (${((heap - heap0) / 2 ** 20).toFixed(1)} MB), Neustarts bisher ${berichte.length}`);
      assert.ok(heap - heap0 <= 10 * 2 ** 20, `Runde ${runde + 1}: Heap +${((heap - heap0) / 2 ** 20).toFixed(1)} MB für 20 Neubauten (F2 §12: < +10 MB)`);
    }
    const nach60 = (await k5.anfrage("status", {})).heap!;
    assert.ok(nach60 - start < K6_ZUWACHS, `60 Neubauten: Heap +${((nach60 - start) / 2 ** 20).toFixed(1)} MB – Boolean-Leck zurück?`);
    assert.equal(berichte.length, 0, "Neustart in 60 Bauten, obwohl der Heap kaum wuchs");
    // Echter Sprung: lebende, fein tessellierte Kugeln (die Triangulation hängt am Shape), frei erst beim nächsten aufraeumen
    let kugeln = 0;
    while ((await k5.anfrage("status", {})).heap! - nach60 < K6_ZUWACHS && kugeln < 400) {
      const kugel = (await k5.anfrage("primitiv", { def: { art: "kugel", mitte: [0, 0, 100 + kugeln], radius: 20 + (kugeln % 7) } })).koerper;
      await k5.anfrage("tessellieren", { handle: kugel, qualitaet: "export" });
      kugeln++;
    }
    assert.ok(k5.neustartFaellig, `Heap nach ${kugeln} Kugeln nicht um K6_ZUWACHS gewachsen`);
    await k5.anfrage("aufraeumen", { lebend: [behalten] });
    await k5.laufenderNeustart;
    assert.equal(berichte.length, 1, "kein Zuwachs-Neustart nach dem Sprung");
    for (const b of berichte) {
      assert.ok(b.ok, b.fehler);
      assert.ok(b.heapVorher! - b.heapNachher! > 10 * 2 ** 20, `Neustart holte nur ${mb(b.heapVorher! - b.heapNachher!)} MB zurück`);
      console.log(`    Sprung nach ${kugeln} Kugeln – Neustart: ${b.handles} Handle(s) in ${b.ms.toFixed(0)} ms, Heap ${mb(b.heapVorher)} → ${mb(b.heapNachher)} MB`);
    }
    await gleicheAbdruecke(k5, vorher);
    await panelBauen(); // nach dem Neustart: gleiches Volumen
  } finally {
    await lauf5.beenden();
  }
});

console.log(`\nAlle ${bestanden} K6-Tests bestanden (WASM über PortKern).`);
process.exit(0);
