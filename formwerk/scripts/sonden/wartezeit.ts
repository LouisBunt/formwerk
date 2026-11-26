// Wartezeit-Sonde: alltägliche Abläufe auf dem Weg der App messen – Befehl → Vorschau → Kern → Vernetzung → Bindung.
// Der Kern hängt wie in der App hinter PortKern: nativ über electron/kernhost.mjs (Sitzungs-Journal), WASM über
// src/kern2/wasm/wasm.worker.ts mit dem Vorrat für den Ersatz-Worker. Die Ansicht ist eine Attrappe ohne WebGL: sie
// merkt nur, was gezeichnet wurde – alle Anfragen der Bindung (Vernetzen der Vorschau, der neuen Körper) laufen echt.
// Gezählt wird am Port: jede Anfrage an den Kern mit ihrer Art, dazu die Zeit, die Host bzw. Worker dafür melden.
//   node scripts/sonden/wartezeit.ts                       → WASM, alle Abläufe
//   node scripts/sonden/wartezeit.ts --kern=nativ          → fwkern über den Kern-Host (FW_ADDON_PATH)
//   … --ablauf=wand,kante,rundung,projekt,verschieben      → nur diese Abläufe (Vorgabe: diese fünf)
//   … --ablauf=quader,loch,slicer                          → Anfänger: Quader, Loch, „Für den Slicer speichern“
//   … --ablauf=wandviel,kante,bohrungen,boolean            → Erfahrene: Wand an einer Lochplatte ziehen, Rundung an
//                                                            32 Kanten, 64 Bohrungen abziehen (ein Klick / Dialog)
//   … --laeufe=3                                           → jeden Ablauf so oft; am Ende Median und Spanne je Schritt
//   … --ordner=<Pfad>                                      → Sitzungsordner des Kern-Hosts (Vorgabe: im Temp-Ordner);
//                                                            Repros legt der Host daneben in kern-repros ab
//   … --bilder=120 --takt=16                               → Zeigerbilder je Zug und ihr Abstand in ms
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessagePort } from "node:worker_threads";
import { K6_ZUWACHS, type KernEndpunkt, PortKern } from "../../src/kern2/client.ts";
import type { Abbruch, Anfrage, Antwort, Handle, Tag, Vec3 } from "../../src/kern2/protokoll.ts";
import { portKernStarten, wasmEndpunkt } from "../vertrag-worker-test.ts";
import { warteRuhig } from "../zeitbudget.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const kernArt = arg("kern") === "nativ" ? "nativ" : "wasm";
const ABLAEUFE = (arg("ablauf") ?? "wand,kante,rundung,projekt,verschieben").split(",");
const LAEUFE = Number(arg("laeufe") ?? 1);
const BILDER = Number(arg("bilder") ?? 120);
const TAKT = Number(arg("takt") ?? 16);

// ── Zählen am Port ────────────────────────────────────────────────────────────────────────────────────────────
interface Posten {
  anzahl: number;
  ms: number; // Zeit, die Host bzw. Worker für diese Anfragen melden
}
class Zaehler {
  je = new Map<string, Posten>();
  private offen = new Map<number, { art: string; daten: unknown }>();
  // Mithören: jede gelungene Antwort mit den Daten ihrer Anfrage (für den Verzug der Vorschau)
  beiAntwort: ((art: string, daten: unknown, ergebnis: unknown) => void) | null = null;
  gesendet(n: Anfrage | Abbruch) {
    if (!("abbrechen" in n)) this.offen.set(n.id, { art: n.art, daten: n.daten });
  }
  empfangen(a: Antwort) {
    if (!("ok" in a)) return;
    const anfrage = this.offen.get(a.id);
    if (anfrage === undefined) return;
    const { art } = anfrage;
    this.offen.delete(a.id);
    if (a.ok) this.beiAntwort?.(art, anfrage.daten, a.ergebnis);
    const p = this.je.get(art) ?? { anzahl: 0, ms: 0 };
    p.anzahl++;
    p.ms += a.ms;
    this.je.set(art, p);
  }
  get unterwegs() {
    return this.offen.size;
  }
  nehmen(): Map<string, Posten> {
    const aus = this.je;
    this.je = new Map();
    return aus;
  }
}
function zaehlend(port: MessagePort, z: Zaehler): KernEndpunkt {
  const e: KernEndpunkt & { addEventListener(typ: string, f: () => void): void } = {
    onmessage: null,
    postMessage(n) {
      z.gesendet(n);
      port.postMessage(n);
    },
    addEventListener: (typ, f) => port.addEventListener(typ, f),
    close: () => port.close(),
    terminate: () => (port as unknown as { terminate?: () => void }).terminate?.(),
  };
  port.on("message", (a: Antwort) => {
    z.empfangen(a);
    e.onmessage?.({ data: a } as MessageEvent<Antwort>);
  });
  return e;
}

// ── Kern wie in der App ───────────────────────────────────────────────────────────────────────────────────────
const zaehler = new Zaehler();
let kern: PortKern;
let kernBeenden: () => Promise<void>;
let eigenerOrdner: string | undefined;
if (kernArt === "nativ") {
  // der eigene Ordner bekommt eine Ebene darüber: so liegt auch kern-repros darin und geht am Ende mit weg
  const ordner = arg("ordner") ?? join((eigenerOrdner = mkdtempSync(join(tmpdir(), "fw-wartezeit-"))), "sitzung");
  mkdirSync(ordner, { recursive: true });
  const lauf = await portKernStarten("nativ", { ordner, endpunkt: (p) => zaehlend(p, zaehler) });
  kern = lauf.kern;
  kernBeenden = lauf.beenden;
} else {
  const erzeugen = () => zaehlend(wasmEndpunkt(), zaehler);
  kern = new PortKern(erzeugen(), { neustart: { erzeugen, zuwachs: K6_ZUWACHS }, ausfall: {} });
  await kern.startbereit();
  kernBeenden = async () => kern.ausgefallen();
}

// ── Oberfläche ohne Fenster ───────────────────────────────────────────────────────────────────────────────────
const Z = await import("../../src/app/zustand.ts");
const R = await import("../../src/befehle/rahmen.ts");
const S = await import("../../src/szene/szene.ts");
const { EINS } = await import("../../src/werkzeuge/mathe.ts");
Z.kernSetzen(kern);
(await import("../../src/befehle/katalog.ts")).katalogAnmelden();
(await import("../../src/werkzeuge/grundwerkzeuge.ts")).grundwerkzeugeAnmelden();
(await import("../../src/werkzeuge/datei.ts")).dateiAnmelden();
(await import("../../src/werkzeuge/transform.ts")).transformAnmelden();
const ZIEHEN = await import("../../src/app/ansicht/ziehen.ts");
ZIEHEN.ziehenAnmelden();
const { VERSATZ_ID, griffWert } = await import("../../src/werkzeuge/pushpull.ts");
const { kantenZiel, kantenWert } = await import("../../src/werkzeuge/kantengriff.ts");
const { LOCH_ID, lochAnmelden } = await import("../../src/werkzeuge/loch.ts");
lochAnmelden();
const EXPORT = await import("../../src/werkzeuge/export.ts");
const { wahlLesen } = await import("../../src/export/befehl.ts");
const { einstellungen } = await import("../../src/zustand/einstellungen.ts");
const P = await import("../../src/app/projekt.ts");
const B = await import("../../src/app/ansicht/bindung2.ts");

// Ansicht-Attrappe: merkt Gezeichnetes und zählt, wie oft ein Körper bzw. eine Vorschau ankam
const gezeichnet = new Set<string>();
let vorschauBilder = 0, koerperBilder = 0;
const teile: Record<string | symbol, unknown> = {
  koerperSetzen: (id: string) => (koerperBilder++, gezeichnet.add(id)),
  linienSetzen: (id: string) => gezeichnet.add(id),
  entfernen: (id: string) => gezeichnet.delete(id),
  ids: () => [...gezeichnet],
  koerperAnzahl: () => gezeichnet.size,
  vorschauSetzen: (n: unknown) => void (n && vorschauBilder++),
  vorschauListeSetzen: (l: unknown[]) => void (l.length && vorschauBilder++),
};
const ansicht = new Proxy(teile, { get: (t, p) => (p in t ? t[p] : () => {}), set: (t, p, v) => ((t[p] = v), true) });
B.ansichtBinden2(ansicht as unknown as Parameters<typeof B.ansichtBinden2>[0]);

const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const z1 = (x: number) => x.toLocaleString("de-DE", { maximumFractionDigits: 1 });
async function warteAuf<T>(f: () => T | null | undefined | false, was: string, ms = 120_000): Promise<T> {
  const ende = performance.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (performance.now() > ende) throw new Error(`Zeitüberschreitung: ${was} (Meldung: ${R.meldung.peek()?.text ?? "–"})`);
    await schlaf(1);
  }
}
// Ruhe: keine Anfrage unterwegs (auch kein Abzug des Vorrats), nichts wird gezeichnet – 80 ms lang (das Aufräumen der
// Oberfläche versucht es alle 50 ms neu). Ein Befehl darf dabei auf seine nächste Antwort warten.
const ruhe = () => warteRuhig(() => Z.offeneAnfragen() === 0 && zaehler.unterwegs === 0 && B.zeichnet.peek() === 0, 80, "Ruhe", 60_000);

type Koerper = Extract<import("../../src/szene/szene.ts").SzObjekt, { art: "koerper" }>;
const k = () => Z.k();
const quader = async (ecke: Vec3, groesse: Vec3) => (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse } })).koerper;
const zylinder = async (basis: Vec3, achse: Vec3, radius: number, hoehe: number) => (await k().anfrage("primitiv", { def: { art: "zylinder", basis, achse, radius, hoehe } })).koerper;
function inSzene(handle: Handle, name: string): Koerper {
  const o: Koerper = { id: S.neueId(), name, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] };
  const z = Z.zustand.peek();
  Z.uebernehmen(name, { szene: S.mitObjekt(z.szene, o), auswahl: { objekte: [o.id], teile: [] } });
  return o;
}
const koerperVon = (id: string) => Z.zustand.peek().szene.objekte.get(id) as Koerper;

// Winkel: Grundplatte 60 × 40 × 5 mit vier Löchern Ø 5, Wand 5 × 40 × `hoehe` mit zwei Löchern Ø 6
async function winkel(hoehe = 40, breite = 60): Promise<Handle> {
  const platte = await quader([0, 0, 0], [breite, 40, 5]), wand = await quader([0, 0, 0], [5, 40, hoehe]);
  const l = (await k().anfrage("boolean", { art: "vereinen", ziel: platte, werkzeuge: [wand] })).koerper;
  const ws: Handle[] = [];
  for (const [x, y] of [[20, 10], [20, 30], [breite - 10, 10], [breite - 10, 30]]) ws.push(await zylinder([x, y, -1], [0, 0, 1], 2.5, 7));
  for (const y of [10, 30]) ws.push(await zylinder([-1, y, hoehe - 12], [1, 0, 0], 3, 7));
  return (await k().anfrage("boolean", { art: "abziehen", ziel: l, werkzeuge: ws })).koerper;
}
// Kamm (Kühlkörper): Grundplatte 4 mm, `n` Rippen 3 × 20 im Abstand 3, 50 mm lang – 4n + 4 Flächen, die Oberkanten der
// Rippen (2 je Rippe) sind die Kanten für „Rundung an vielen Kanten“
const RIPPE = 3, LUECKE = 3, FUSS = 4, RIPPENHOEHE = 20, LAENGE = 50;
async function kamm(n: number): Promise<Handle> {
  const breite = n * RIPPE + (n - 1) * LUECKE;
  const p: Vec3[] = [[0, 0, 0], [breite, 0, 0]];
  for (let i = n - 1; i >= 0; i--) {
    const x0 = i * (RIPPE + LUECKE), x1 = x0 + RIPPE;
    p.push([x1, 0, FUSS], [x1, 0, FUSS + RIPPENHOEHE], [x0, 0, FUSS + RIPPENHOEHE], [x0, 0, FUSS]);
  }
  const kurve = (await k().anfrage("kurve", { def: { art: "polylinie", punkte: p, geschlossen: true } })).kurve;
  return (await k().anfrage("hochziehen", { profil: kurve, hoehe: LAENGE, richtung: [0, 1, 0] })).koerper;
}

// ── Messen ────────────────────────────────────────────────────────────────────────────────────────────────────
interface Messung {
  ablauf: string;
  aufbau: string;
  schritte: { name: string; ms: number; anfragen: Map<string, Posten>; notiz?: string; werte?: Record<string, number> }[];
}
const messungen: Messung[] = [];
// `werte`: benannte Zeiten in ms, die am Ende über die Läufe zusammengefasst werden
type Befund = string | { notiz: string; werte: Record<string, number> } | void;
async function schritt(m: Messung, name: string, f: () => Promise<Befund>) {
  await ruhe();
  zaehler.nehmen();
  const t0 = performance.now();
  const befund = await f();
  const ms = performance.now() - t0;
  await ruhe(); // was danach noch läuft (Abzüge, Aufräumen), zählt zu den Anfragen des Schritts, nicht zur Wartezeit
  const notiz = typeof befund === "string" ? befund : befund?.notiz;
  m.schritte.push({ name, ms, anfragen: zaehler.nehmen(), ...(notiz && { notiz }), ...(typeof befund === "object" && { werte: befund.werte }) });
}
const median = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor((x.length - 1) / 2)] ?? NaN;

// Verzug der Vorschau beim Ziehen: vom ersten Zeigerbild mit einem neuen Wert, bis das Vorschau-Netz dieses Werts vom
// Kern zurück ist (die Bindung zeichnet es gleich danach). Mitgehört wird am Port: die Rechnung nennt den Wert, ihr
// Ergebnis das Handle, die Vernetzung in Vorschau-Qualität dieses Handle. Werte, deren Vorschau nie kam (überholt,
// oder das Loslassen war schneller), zählen als ausgelassen.
function verzugMessen(rechenArt: "flaechenVersetzen" | "rundung", wertVon: (daten: never) => number) {
  const schluessel = (w: number) => Math.round(w * 1e6);
  const gesetzt = new Map<number, number>(), gezeigt = new Map<number, number>(), handleWert = new Map<Handle, number>();
  zaehler.beiAntwort = (art, daten, ergebnis) => {
    if (art === rechenArt) handleWert.set((ergebnis as { koerper: Handle }).koerper, schluessel(wertVon(daten as never)));
    else if (art === "tessellieren" && (daten as { qualitaet: string }).qualitaet === "vorschau") {
      const w = handleWert.get((daten as { handle: Handle }).handle);
      if (w !== undefined && !gezeigt.has(w)) gezeigt.set(w, performance.now());
    }
  };
  return {
    // je Zeigerbild: der Wert, den der Befehl daraus macht
    bild(w: number) {
      if (w !== 0 && !gesetzt.has(schluessel(w))) gesetzt.set(schluessel(w), performance.now());
    },
    ende() {
      zaehler.beiAntwort = null;
      const zeiten = [...gesetzt].filter(([w]) => gezeigt.has(w)).map(([w, t]) => gezeigt.get(w)! - t);
      return { werte: gesetzt.size, gezeigt: zeiten.length, median: median(zeiten), max: Math.max(...zeiten) };
    },
  };
}
const neu = async () => {
  Z.neu();
  gezeichnet.clear();
  await ruhe();
};

// ── Abläufe „Wand ziehen“: Zug am Wandpfeil, 0 → 10 mm in BILDER Zeigerbildern, Raster 1 mm ─────────────────────
// Lochplatte 120 × 120 × 5 mit 8 × 8 Löchern Ø 5 im Abstand 14 – die Oberseite hat 64 Lochränder
const LOCH_RASTER = 8, LOCH_ABSTAND = 14, LOCH_RAND = 11, PLATTE = 120, PLATTEN_DICKE = 5;
const lochOrte = () => Array.from({ length: LOCH_RASTER * LOCH_RASTER }, (_, i) => [LOCH_RAND + LOCH_ABSTAND * (i % LOCH_RASTER), LOCH_RAND + LOCH_ABSTAND * Math.floor(i / LOCH_RASTER)] as const);
async function lochplatte(): Promise<Handle> {
  const platte = await quader([0, 0, 0], [PLATTE, PLATTE, PLATTEN_DICKE]);
  const ws: Handle[] = [];
  for (const [x, y] of lochOrte()) ws.push(await zylinder([x, y, -1], [0, 0, 1], 2.5, PLATTEN_DICKE + 2));
  return (await k().anfrage("boolean", { art: "abziehen", ziel: platte, werkzeuge: ws })).koerper;
}
async function wandZug(ablauf: string, teil: string, bauen: () => Promise<Handle>, hoehe: number) {
  await neu();
  // das Raster des Wandpfeils setzt die Sonde selbst – die Zahl der Werte hängt daran
  einstellungen.value = { ...einstellungen.value, raster: 1 };
  const o = inSzene(await bauen(), teil); // erst nach `neu`: was nicht in der Szene steht, räumt die Oberfläche ab
  await ruhe();
  const info = await k().anfrage("info", { handle: o.handle });
  const oben = info.flaechen.find((f) => f.typ === "eben" && f.ebene && f.ebene.normale[2] > 0.999 && Math.abs(f.ebene.ursprung[2] - hoehe) < 1e-6);
  assert.ok(oben, "Oberseite");
  const m: Messung = { ablauf, aufbau: `${teil}, ${info.flaechen.length} Flächen; Oberseite 0 → 10 mm, Raster 1 mm, ${BILDER} Zeigerbilder im Abstand ${TAKT} ms`, schritte: [] };
  // Griff am Rand der Fläche wie in der App (die Mitte einer Lochplatte kann in einem Loch liegen)
  const basis: Vec3 = [1, 1, hoehe];
  const parameter = { flaechen: [{ objekt: o.id, art: "flaeche" as const, tag: oben.tag }], griff: true, basis, normale: [0, 0, 1] as Vec3, mitte: basis };
  const punkt = (weg: number) => ({ p: [basis[0], basis[1], basis[2] + weg] as Vec3, roh: [basis[0], basis[1], basis[2] + weg] as Vec3 });
  await schritt(m, "Ziehen und loslassen", async () => {
    const lauf = R.starten(VERSATZ_ID, { parameter });
    const f = await warteAuf(() => R.anforderung.peek()?.zug && R.anforderung.peek(), "Frage des Zugs");
    const verzug = verzugMessen("flaechenVersetzen", (d: { abstand: number }) => d.abstand);
    const t0 = performance.now();
    for (let i = 1; i <= BILDER; i++) {
      verzug.bild(griffWert((10 * i) / BILDER, { raster: 1 }));
      f.beiBewegung!(punkt((10 * i) / BILDER));
      await schlaf(TAKT);
    }
    // Loslassen gleich nach dem letzten Bild – ohne zu warten, bis der Kern ruhig ist
    const los = performance.now(), vorher = koerperVon(o.id).handle, bilder = koerperBilder;
    R.antworten({ art: "punkt", punkt: punkt(10) });
    await lauf;
    await warteAuf(() => koerperVon(o.id).handle !== vorher && koerperBilder > bilder, "neues Teil gezeichnet");
    const bis = performance.now() - los, v = verzug.ende();
    return {
      notiz: `Zug ${z1(los - t0)} ms; Vorschau ${v.gezeigt} von ${v.werte} Werten gezeigt, je Wert nach ${z1(v.median)} ms (Median, längste ${z1(v.max)} ms); vom Loslassen bis das neue Teil gezeichnet ist ${z1(bis)} ms`,
      werte: { "Loslassen bis Teil": bis, "Verzug der Vorschau (Median)": v.median, "Verzug der Vorschau (längster)": v.max, "gezeigte Werte": v.gezeigt },
    };
  });
  messungen.push(m);
}
const wandZiehen = async () => wandZug("Wand ziehen (Zug am Wandpfeil)", "Winkel mit 6 Löchern", () => winkel(), 40);
const wandVieleFlaechen = async () => wandZug("Wand ziehen an einem Teil mit vielen Flächen", `Lochplatte ${PLATTE} × ${PLATTE} × ${PLATTEN_DICKE} mit ${LOCH_RASTER * LOCH_RASTER} Löchern`, lochplatte, PLATTEN_DICKE);

// Kamm mit den Oberkanten seiner Rippen (2 je Rippe, längs)
async function kammMitKanten(n: number) {
  const o = inSzene(await kamm(n), "Kamm");
  await ruhe();
  const info = await k().anfrage("info", { handle: o.handle });
  const oben = info.kanten.filter((x) => x.typ === "linie" && Math.abs(x.a[2] - (FUSS + RIPPENHOEHE)) < 1e-6 && Math.abs(x.b[2] - (FUSS + RIPPENHOEHE)) < 1e-6 && Math.abs(x.a[1] - x.b[1]) > 1);
  assert.equal(oben.length, 2 * n, "Oberkanten der Rippen");
  return { o, info, oben };
}

// ── Ablauf „Rundung ziehen“: Zug am Kantengriff, 0 → 1,2 mm in BILDER Zeigerbildern, Raster 0,5 mm ───────────────
async function rundungZiehen() {
  await neu();
  const n = 16;
  const { o, info, oben } = await kammMitKanten(n);
  const ziel = kantenZiel(info, oben[0].tag, o.platzierung);
  assert.ok(ziel, "Raute an der ersten Kante");
  const m: Messung = { ablauf: "Rundung an vielen Kanten ziehen (Zug am Kantengriff)", aufbau: `Kamm mit ${n} Rippen, ${info.flaechen.length} Flächen; ${oben.length} Kanten; Radius 0 → 1,2 mm, Raster 0,5 mm, ${BILDER} Zeigerbilder im Abstand ${TAKT} ms`, schritte: [] };
  const parameter = { objekt: o.id, kanten: oben.map((x) => x.tag as Tag), griff: true, basis: ziel.punkt, richtung: ziel.richtung };
  const punkt = (s: number) => {
    const p: Vec3 = [ziel.punkt[0] + s * ziel.richtung[0], ziel.punkt[1] + s * ziel.richtung[1], ziel.punkt[2] + s * ziel.richtung[2]];
    return { p, roh: p };
  };
  await schritt(m, "Ziehen und loslassen", async () => {
    const lauf = R.starten("bearbeiten.rundung", { parameter });
    const f = await warteAuf(() => R.anforderung.peek()?.zug && R.anforderung.peek(), "Frage des Zugs");
    const verzug = verzugMessen("rundung", (d: { radius: number }) => d.radius);
    const t0 = performance.now();
    for (let i = 1; i <= BILDER; i++) {
      verzug.bild(kantenWert((1.2 * i) / BILDER));
      f.beiBewegung!(punkt((1.2 * i) / BILDER));
      await schlaf(TAKT);
    }
    const los = performance.now(), vorher = koerperVon(o.id).handle, bilder = koerperBilder;
    R.antworten({ art: "punkt", punkt: punkt(1.2) });
    await lauf;
    await warteAuf(() => koerperVon(o.id).handle !== vorher && koerperBilder > bilder, "neues Teil gezeichnet");
    const bis = performance.now() - los, v = verzug.ende();
    return {
      notiz: `2 verschiedene Werte (0,5 und 1); Zug ${z1(los - t0)} ms; Vorschau ${v.gezeigt} von ${v.werte} Werten gezeigt, je Wert nach ${z1(v.median)} ms (Median, längste ${z1(v.max)} ms); vom Loslassen bis das neue Teil gezeichnet ist ${z1(bis)} ms`,
      werte: { "Loslassen bis Teil": bis, "Verzug der Vorschau (Median)": v.median, "Verzug der Vorschau (längster)": v.max, "gezeigte Werte": v.gezeigt },
    };
  });
  messungen.push(m);
}

// ── Ablauf „Rundung tippen“: Rundung an vielen Kanten, Radius „1,2“ getippt ─────────────────────────────────────
async function rundungTippen() {
  await neu();
  const n = 16;
  const { o, info, oben } = await kammMitKanten(n);
  const m: Messung = { ablauf: "Rundung an vielen Kanten, Radius tippen", aufbau: `Kamm mit ${n} Rippen, ${info.flaechen.length} Flächen; ${oben.length} Kanten gewählt; Vorgabe 1 mm, getippt „1“, „1,“, „1,2“, Enter`, schritte: [] };
  Z.uebernehmen("Auswahl", { ...Z.zustand.peek(), auswahl: { objekte: [], teile: oben.map((x) => ({ objekt: o.id, art: "kante" as const, tag: x.tag as Tag })) } }, true);
  let lauf!: Promise<unknown>;
  vorschauBilder = 0;
  await schritt(m, "Befehl starten bis die Vorschau mit der Vorgabe steht", async () => {
    lauf = R.starten("bearbeiten.rundung");
    await warteAuf(() => R.anforderung.peek()?.felder.length === 1, "Frage nach dem Radius");
    await warteAuf(() => vorschauBilder >= 1, "erste Vorschau");
  });
  await schritt(m, "Tippen „1“, „1,“, „1,2“ und Enter", async () => {
    const f = R.anforderung.peek()!;
    for (const text of ["1", "1,", "1,2"]) {
      f.beiEingabe!([R.zahlLesen(text)]);
      await schlaf(250);
    }
    const enter = performance.now(), vorher = koerperVon(o.id).handle, bilder = koerperBilder;
    R.antworten({ art: "werte", werte: [1.2] });
    await lauf;
    await warteAuf(() => koerperVon(o.id).handle !== vorher && koerperBilder > bilder, "neues Teil gezeichnet");
    return `2 verschiedene Werte mit der Vorgabe; von Enter bis das neue Teil gezeichnet ist ${z1(performance.now() - enter)} ms`;
  });
  messungen.push(m);
}

// ── Ablauf „Projekt öffnen“: 40 verschiedene Körper ───────────────────────────────────────────────────────────
async function projektOeffnen() {
  await neu();
  const anzahl = 40;
  for (let i = 0; i < anzahl; i++) {
    const o = inSzene(await winkel(30 + i, 50 + i), `Winkel ${i + 1}`);
    Z.uebernehmen("Lage", { szene: S.mitObjekt(Z.zustand.peek().szene, { ...o, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (i % 8) * 80, Math.floor(i / 8) * 60, 0, 1] }), auswahl: { objekte: [], teile: [] } });
  }
  await ruhe();
  const m: Messung = { ablauf: "Projekt mit vielen Körpern", aufbau: `${anzahl} verschieden große Winkel (je 6 Löcher, 14 Flächen), nebeneinander gelegt`, schritte: [] };
  let daten!: Uint8Array;
  await schritt(m, "Speichern (Projektdatei schreiben)", async () => {
    daten = await P.projektSchreiben();
    return `${(daten.length / 1024).toFixed(0)} KB`;
  });
  await schritt(m, "Speichern noch einmal, nichts geändert", async () => {
    const zweite = await P.projektSchreiben();
    return `${(zweite.length / 1024).toFixed(0)} KB`;
  });
  await neu();
  await schritt(m, "Öffnen bis alle Teile stehen", async () => {
    const szene = await P.projektLesen(daten);
    Z.laden(P.alsZustand(szene));
    await warteAuf(() => gezeichnet.size >= anzahl, "alle Körper gezeichnet");
  });
  messungen.push(m);
}

// ── Ablauf „Verschieben“: Körper mit vielen Flächen ziehen ────────────────────────────────────────────────────
async function verschieben() {
  await neu();
  const o = inSzene(await kamm(40), "Kamm");
  await ruhe();
  const info = await k().anfrage("info", { handle: o.handle });
  const m: Messung = { ablauf: "Körper mit vielen Flächen verschieben", aufbau: `Kamm mit 40 Rippen, ${info.flaechen.length} Flächen; Zug 0 → 30 mm in ${BILDER} Zeigerbildern`, schritte: [] };
  let lauf!: Promise<unknown>;
  await schritt(m, "Ziehen", async () => {
    lauf = R.starten(ZIEHEN.ZIEHEN_ID, { parameter: { ids: [o.id], basis: [0, 0, 0] } });
    const f = await warteAuf(() => R.anforderung.peek()?.zug && R.anforderung.peek(), "Frage des Zugs");
    for (let i = 1; i <= BILDER; i++) {
      const p: Vec3 = [(30 * i) / BILDER, 0, 0];
      f.beiBewegung!({ p, roh: p });
      await schlaf(TAKT);
    }
  });
  await schritt(m, "Loslassen bis das Teil steht", async () => {
    R.antworten({ art: "punkt", punkt: { p: [30, 0, 0], roh: [30, 0, 0] } });
    await lauf;
    await warteAuf(() => koerperVon(o.id).platzierung[12] === 30, "Schritt übernommen");
    return koerperVon(o.id).handle === o.handle ? "dasselbe Handle: nur die Lage ändert sich" : "neues Handle";
  });
  messungen.push(m);
}

// ── Abläufe eines Anfängers: Quader, Loch, „Für den Slicer speichern“ ─────────────────────────────────────────
const klick = (p: Vec3, objekt?: string) => ({ art: "punkt" as const, punkt: { p, ...(objekt && { objekt }) } });
const frageDa = () => warteAuf(() => R.anforderung.peek(), "Frage");
// Antwort geben und auf die nächste Frage oder das Ende des Befehls warten
async function geben(a: Parameters<typeof R.antworten>[0]) {
  const f = await frageDa();
  if (a.art === "werte") f.beiEingabe?.(a.werte);
  R.antworten(a);
  await warteAuf(() => (R.anforderung.peek() && R.anforderung.peek() !== f) || !R.aktiv.peek(), "nächste Frage");
}
const einziger = () => [...Z.zustand.peek().szene.objekte.values()].find((x): x is Koerper => x.art === "koerper")!;
// Quader 40 × 20 × 15 über den Befehl: Ecke klicken, „40 20“, „15“
async function quaderBefehl() {
  const lauf = R.starten("koerper.quader");
  await geben(klick([0, 0, 0]));
  await geben({ art: "werte", werte: [40, 20] });
  const enter = performance.now(), bilder = koerperBilder;
  await geben({ art: "werte", werte: [15] });
  await lauf;
  await warteAuf(() => koerperBilder > bilder, "Quader gezeichnet");
  return performance.now() - enter;
}
async function quaderBauen() {
  await neu();
  const m: Messung = { ablauf: "Anfänger: Quader", aufbau: "leere Szene; Ecke klicken, „40 20“ und „15“ tippen", schritte: [] };
  await schritt(m, "Befehl bis der Quader gezeichnet ist", async () => {
    const bis = await quaderBefehl();
    return { notiz: `von Enter (Höhe) bis der Quader gezeichnet ist ${z1(bis)} ms`, werte: { "Enter bis Teil": bis } };
  });
  messungen.push(m);
}
async function lochBohren() {
  await neu();
  await quaderBefehl();
  const o = einziger();
  const m: Messung = { ablauf: "Anfänger: Loch", aufbau: "Quader 40 × 20 × 15; Klick auf die Oberseite, Vorgabe Ø 5, „Loch bohren“", schritte: [] };
  let lauf!: Promise<unknown>;
  await schritt(m, "Klick auf die Fläche bis die Vorschau steht", async () => {
    lauf = R.starten(LOCH_ID);
    await frageDa();
    const t0 = performance.now(), bilder = vorschauBilder;
    await geben(klick([20, 10, 15], o.id));
    await warteAuf(() => vorschauBilder > bilder, "Vorschau des Lochs");
    const bis = performance.now() - t0;
    return { notiz: `vom Klick bis zur Vorschau ${z1(bis)} ms`, werte: { "Klick bis Vorschau": bis } };
  });
  await schritt(m, "„Loch bohren“ bis das Teil steht", async () => {
    const vorher = koerperVon(o.id).handle, bilder = koerperBilder;
    R.antworten({ art: "fertig" });
    await lauf;
    await warteAuf(() => koerperVon(o.id).handle !== vorher && koerperBilder > bilder, "neues Teil gezeichnet");
  });
  messungen.push(m);
}
// Was „Für den Slicer speichern“ zwischen dem Klick in der Karte und dem Speichern-Dialog rechnet: 3MF aus allem
// Sichtbaren mit den gemerkten Vorgaben (export/befehl.ts) – der Dialog selbst und das Schreiben der Datei fehlen hier
async function slicerSpeichern() {
  await neu();
  await quaderBefehl();
  const o = einziger();
  const lauf = R.starten(LOCH_ID);
  await frageDa();
  await geben(klick([20, 10, 15], o.id));
  R.antworten({ art: "fertig" });
  await lauf;
  await ruhe();
  const m: Messung = { ablauf: "Anfänger: Für den Slicer speichern", aufbau: "Quader 40 × 20 × 15 mit einem Loch Ø 5; 3MF aus allem Sichtbaren", schritte: [] };
  const wahl = wahlLesen("3mf").wahl;
  const erstellen = async () => {
    const e = await EXPORT.exportErstellen("3mf", null, { flach: wahl.flach, feinheit: wahl.feinheit, umfang: "sichtbar", einheit: wahl.einheit, jeObjekt: false });
    return `${(e.daten.length / 1024).toFixed(1)} KB`;
  };
  await schritt(m, "3MF erstellen", erstellen);
  await schritt(m, "3MF noch einmal, nichts geändert", erstellen);
  messungen.push(m);
}

// ── Ablauf „Boolean mit vielen Bohrungen“: 64 Zylinder von einer Platte abziehen ──────────────────────────────
// Die Zylinder liegen wie nach dem Zylinder-Befehl: Körper am Ursprung, die Lage steht in der Platzierung
async function platteMitZylindern() {
  await neu();
  const platte = inSzene(await quader([0, 0, 0], [PLATTE, PLATTE, PLATTEN_DICKE]), "Platte");
  const ids = [platte.id];
  for (const [x, y] of lochOrte()) {
    const o = inSzene(await zylinder([0, 0, 0], [0, 0, 1], 2.5, PLATTEN_DICKE + 2), "Zylinder");
    Z.uebernehmen("Lage", { szene: S.mitObjekt(Z.zustand.peek().szene, { ...o, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, -1, 1] }), auswahl: { objekte: [], teile: [] } });
    ids.push(o.id);
  }
  Z.uebernehmen("Auswahl", { ...Z.zustand.peek(), auswahl: { objekte: ids, teile: [] } }, true);
  await ruhe();
  return platte;
}
const BOHRUNGEN_AUFBAU = `Platte ${PLATTE} × ${PLATTE} × ${PLATTEN_DICKE} und ${LOCH_RASTER * LOCH_RASTER} Zylinder Ø 5 als eigene Teile, alle gewählt (Platte zuerst)`;
async function bohrungenAbziehen() {
  const platte = await platteMitZylindern();
  const m: Messung = { ablauf: "Boolean mit vielen Bohrungen: Abziehen (ein Klick)", aufbau: BOHRUNGEN_AUFBAU, schritte: [] };
  await schritt(m, "Abziehen bis das Teil steht", async () => {
    const vorher = platte.handle, bilder = koerperBilder;
    await R.starten("koerper.abziehen");
    await warteAuf(() => koerperVon(platte.id).handle !== vorher && koerperBilder > bilder, "neues Teil gezeichnet");
  });
  messungen.push(m);
}
async function bohrungenDialog() {
  const platte = await platteMitZylindern();
  const m: Messung = { ablauf: "Boolean mit vielen Bohrungen: Dialog „Boolean“, Taste A, Enter", aufbau: BOHRUNGEN_AUFBAU, schritte: [] };
  await schritt(m, "Befehl starten, A (Abziehen) und Enter, bis das Teil steht", async () => {
    const vorher = platte.handle, bilder = koerperBilder;
    const lauf = R.starten("koerper.boolean");
    const f = await warteAuf(() => R.anforderung.peek()?.wahl?.length === 3 && R.anforderung.peek(), "Frage nach der Art");
    await schlaf(300); // die Hand braucht einen Moment bis zur Taste A
    const t0 = performance.now();
    R.antworten({ art: "wahl", wert: "abziehen" });
    await warteAuf(() => R.anforderung.peek() && R.anforderung.peek() !== f, "Frage nach dem Wechsel");
    R.antworten({ art: "fertig" });
    await lauf;
    await warteAuf(() => koerperVon(platte.id).handle !== vorher && koerperBilder > bilder, "neues Teil gezeichnet");
    const bis = performance.now() - t0;
    return { notiz: `von A und Enter bis das Teil gezeichnet ist ${z1(bis)} ms`, werte: { "A + Enter bis Teil": bis } };
  });
  messungen.push(m);
}

// ── Ausgabe (je Ablauf, sobald er fertig ist) ─────────────────────────────────────────────────────────────────
function ausgeben(m: Messung) {
  console.log(`\n${m.ablauf}\n  Aufbau: ${m.aufbau}`);
  for (const s of m.schritte) {
    const anfragen = [...s.anfragen].sort((a, b) => b[1].ms - a[1].ms);
    const summe = anfragen.reduce((x, [, p]) => ({ anzahl: x.anzahl + p.anzahl, ms: x.ms + p.ms }), { anzahl: 0, ms: 0 });
    console.log(`  ${s.name}: ${z1(s.ms)} ms Wartezeit, ${summe.anzahl} Kernanfragen (${z1(summe.ms)} ms im Kern)${s.notiz ? ` – ${s.notiz}` : ""}`);
    for (const [art, p] of anfragen) console.log(`      ${art.padEnd(18)} ${String(p.anzahl).padStart(4)} ×  ${z1(p.ms).padStart(9)} ms`);
  }
}
console.log(`Wartezeit-Sonde – Kern ${kernArt} hinter PortKern${kernArt === "nativ" ? ` (Kern-Host, Sitzungsordner ${arg("ordner") ?? "im Temp-Ordner"})` : " (Worker mit Vorrat)"}`);
const alle: Record<string, () => Promise<void>> = {
  wand: wandZiehen, kante: rundungZiehen, rundung: rundungTippen, projekt: projektOeffnen, verschieben,
  quader: quaderBauen, loch: lochBohren, slicer: slicerSpeichern, wandviel: wandVieleFlaechen, bohrungen: bohrungenAbziehen, boolean: bohrungenDialog,
};
for (const name of ABLAEUFE) {
  const f = alle[name];
  assert.ok(f, `unbekannter Ablauf „${name}“`);
  for (let lauf = 0; lauf < LAEUFE; lauf++) {
    await f();
    ausgeben(messungen.at(-1)!);
  }
}
// Mehrere Läufe: je Schritt Median und Spanne – ein einzelner Lauf sagt unter Last wenig über die Zeit
if (LAEUFE > 1) {
  const spanne = (x: number[]) => `${z1(median(x))} (${z1(Math.min(...x))}–${z1(Math.max(...x))})`;
  console.log(`\nZusammenfassung über ${LAEUFE} Läufe: Median (kleinster–größter Wert)`);
  for (const ablauf of new Set(messungen.map((m) => m.ablauf))) {
    const laeufe = messungen.filter((m) => m.ablauf === ablauf);
    console.log(`  ${ablauf}`);
    laeufe[0].schritte.forEach((s0, i) => {
      const je = laeufe.map((m) => m.schritte[i]);
      const anzahl = je.map((s) => [...s.anfragen.values()].reduce((x, p) => x + p.anzahl, 0)), imKern = je.map((s) => [...s.anfragen.values()].reduce((x, p) => x + p.ms, 0));
      console.log(`    ${s0.name}: ${spanne(je.map((s) => s.ms))} ms Wartezeit, ${spanne(anzahl)} Kernanfragen, ${spanne(imKern)} ms im Kern`);
      for (const name of Object.keys(s0.werte ?? {})) console.log(`      ${name}: ${spanne(je.map((s) => s.werte?.[name] ?? NaN))}`);
    });
  }
}
await kernBeenden();
if (eigenerOrdner) rmSync(eigenerOrdner, { recursive: true, force: true });
process.exit(0);
