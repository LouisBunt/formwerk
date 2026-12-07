// Band „Berechnung“ und Fehlergrenze ohne Browser: die Lage der Berechnung aus beiden
// Quellen (nativer Kern-Host über Nachrichten der Seite, WASM über die Ereignisse des PortKern, „rechnet lange“ aus
// laufendSeit), das Band je Lage (SSR und als Knotenbaum, dessen Knöpfe gedrückt werden), die Auswege (Neu starten,
// Letzte Sicherung öffnen, Mit eingebautem Rechner weiterarbeiten, Teile auswählen) und der Befehl „Berechnung neu
// starten“, die Meldung, welche Objekte nach einem Neustart fehlen (verloren, journalVerloren, nie bestätigte Handles,
// WASM-Bericht), die Meldung nach dem Neuladen der Oberfläche, ein ganz gescheiterter Start – und die Fehlergrenze um
// App2 (Ersatzansicht, Notsicherung über den Autosave, Neu laden, Fehler ins Protokoll). Alle Texte in Alltagssprache.
// Aufruf aus formwerk/ (wie test:rahmen-ui):
//   vite build --ssr scripts/kernband-ui-test.tsx --outDir .ui-test/kernband --emptyOutDir && node .ui-test/kernband/kernband-ui-test.js

import assert from "node:assert/strict";
import { options, type VNode } from "preact";
import { render } from "preact-render-to-string";
import type { BeobachteterKern } from "../src/app/berechnung.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt, Zustand } from "../src/szene/szene.ts";

// Einstellungen lesen localStorage schon beim Laden, die Tastatur fragt das document – beides vor den Modulen
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v), removeItem: (k: string) => void speicher.delete(k) } });
Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null, activeElement: null } });

const S = await import("../src/daten/schema.ts");
const Sz = await import("../src/szene/szene.ts");
const R = await import("../src/befehle/rahmen.ts");
const Reg = await import("../src/befehle/register.ts");
const Z = await import("../src/app/zustand.ts");
const P = await import("../src/app/projekt.ts");
const B = await import("../src/app/berechnung.ts");
const { BerechnungsBand } = await import("../src/app/ui/BerechnungsBand.tsx");
const { UeberFenster } = await import("../src/app/ui/Menue.tsx");
const { ueberOffen } = await import("../src/app/tastatur.ts");
const { kernHinweis } = await import("../src/app/kernhinweis.ts");
const F = await import("../src/app/ui/Fehlergrenze.tsx");
const { App2 } = await import("../src/app/ui/App2.tsx");
const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
katalogAnmelden();
B.berechnungAnmelden();

let n = 0;
// Signale über Funktionen lesen: nach einem assert hielte tsc den Wert sonst für festgelegt (er ändert sich über Ereignisse)
const lage = () => Z.berechnung.value;
const verlorenNun = () => Z.verlorenGemeldet.value;
const meldungNun = () => R.meldung.value;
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
const schlafen = (ms: number) => new Promise((r) => setTimeout(r, ms));
const warte = async (bedingung: () => boolean, was: string) => {
  for (let i = 0; i < 400 && !bedingung(); i++) await schlafen(5);
  assert.ok(bedingung(), `${was}: nicht eingetreten`);
};

// ── Ersatz für Kern, Brücke und Fenster ─────────────────────────────────────────────────────────────────────────
// Kern der Oberfläche (zustand.ts k()): sichern bestätigt (oder hält an), huelle kennt die fehlenden Handles nicht
const kernAnfragen: { art: string; daten: Record<string, unknown> }[] = [];
const fehlend = new Set<number>();
let sichernHalten = false;
const gehalten: (() => void)[] = [];
Z.kernSetzen({
  anfrage: async (art: string, daten: Record<string, unknown>) => {
    kernAnfragen.push({ art, daten });
    if (art === "status") return { kern: "nativ", version: "Ersatz", handles: 0 };
    if (art === "sichern") {
      if (sichernHalten) await new Promise<void>((ok) => gehalten.push(ok));
      return { gesichert: (daten.handles as number[]).length };
    }
    if (art === "aufraeumen") return { freigegeben: 0, lebend: 0 };
    if (art === "huelle") {
      if (fehlend.has(daten.handle as number)) throw Object.assign(new Error("Handle unbekannt"), { code: "nicht_gefunden" });
      return { min: [0, 0, 0], max: [1, 1, 1] };
    }
    throw Object.assign(new Error(`Der Kern-Ersatz kennt „${art}“ nicht`), { code: "nicht_unterstuetzt" });
  },
} as unknown as KernV2);

// Brücke der Desktop-App (preload.cjs) – zählt, was die Oberfläche ruft
const gerufen: string[] = [];
let neuGeladen: unknown = null;
const dateien = new Map<string, Uint8Array>();
const geschrieben: { daten: Uint8Array; info: string }[] = [];
const bruecke = {
  kernNeustart: () => void gerufen.push("kernNeustart"),
  kernZustandAnfordern: () => void gerufen.push("kernZustandAnfordern"),
  kernEingebaut: () => void gerufen.push("kernEingebaut"),
  oberflaecheNeuGeladen: async () => {
    gerufen.push("oberflaecheNeuGeladen");
    if (neuGeladen instanceof Error) throw neuGeladen;
    return neuGeladen;
  },
  projektLesenPfad: async (pfad: string) => {
    gerufen.push(`projektLesenPfad ${pfad}`);
    const d = dateien.get(pfad);
    if (!d) throw new Error(`${pfad} existiert nicht`);
    return { name: pfad.split("/").at(-1)!, pfad, daten: d };
  },
  sitzungSchreiben: async (daten: Uint8Array, info: string) => void geschrieben.push({ daten, info }),
  sitzungLoeschen: async () => {},
};
const glob = globalThis as { window?: unknown };
const mitBruecke = () => (glob.window = { formwerk: bruecke });
const ohneBruecke = () => delete glob.window;

// Nachrichten-Fenster für den nativen Weg (preload.cjs postet an die eigene Seite)
const hoerer = new Set<(e: MessageEvent) => void>();
const FENSTER = {
  addEventListener: (_a: "message", f: (e: MessageEvent) => void) => void hoerer.add(f),
  removeEventListener: (_a: "message", f: (e: MessageEvent) => void) => void hoerer.delete(f),
  location: { origin: "app://bundle" },
};
const posten = (daten: unknown, o: { source?: unknown; origin?: string } = {}) => {
  for (const f of [...hoerer]) f({ source: o.source ?? FENSTER, origin: o.origin ?? FENSTER.location.origin, data: daten } as unknown as MessageEvent);
};

// Ein PortKern, wie berechnung.ts ihn sieht: Ereignisse, laufendSeit, vonHandNeuStarten
type Ersatz = BeobachteterKern & { laufendSeit: number | null; zustand?: "bereit" | "neustart" | "ausgefallen"; neustarts: number };
const ersatzKern = (): Ersatz => {
  const k: Ersatz = {
    laufendSeit: null,
    neustarts: 0,
    vonHandNeuStarten: async () => {
      k.neustarts++;
      return { ok: true, handles: 0, verloren: [], umschreibung: false, versuche: 1, ms: 1 };
    },
  };
  return k;
};
let uhr = 0; // die Uhr von laufendSeit (performance.now in der App)
let stopp: (() => void) | null = null;
const beobachten = (art: "nativ" | "wasm", k: Ersatz = ersatzKern(), caches?: () => void) => {
  stopp?.();
  stopp = B.berechnungStarten(k, { art, fenster: FENSTER, jetzt: () => uhr, taktMs: 5, ...(caches && { cachesLeeren: caches }) });
  return k;
};

// ── Szene ────────────────────────────────────────────────────────────────────────────────────────────────────────
const gemeinsam = { platzierung: S.EINHEIT, sichtbar: true, gesperrt: false, druckbar: true };
const koerper = (id: string, name: string, handle: number, basisHandle?: number) => ({ id, name, art: "koerper", handle, ...(basisHandle !== undefined && { basisHandle }), ...gemeinsam, flaechenFarben: [] }) as unknown as SzObjekt;
const kurve = (id: string, name: string, handle: number) => ({ id, name, art: "kurve", handle, ...gemeinsam }) as unknown as SzObjekt;
const ebene = (id: string, name: string) => ({ id, name, art: "ebene", ebene: { ursprung: [0, 0, 0], normale: [0, 0, 1], xRichtung: [1, 0, 0] }, ...gemeinsam }) as unknown as SzObjekt;
const szeneMit = (...objekte: SzObjekt[]): Zustand => ({ szene: { ...Sz.leereSzene(), objekte: new Map(objekte.map((o) => [o.id, o])) }, auswahl: Sz.LEERE_AUSWAHL });
function frisch() {
  Z.laden(Sz.leererZustand());
  P.projektPfad.value = null;
  P.projektName.value = "Neues Projekt";
  P.gespeicherterZustand.value = Z.zustand.peek();
  P.wiederherstellung.value = null;
  Z.verlorenGemeldet.value = null;
  R.meldung.value = null;
  gerufen.length = 0;
}

// ── Knotenbaum des Bands: Knöpfe finden und drücken ─────────────────────────────────────────────────────────────
type Knoten = VNode<Record<string, unknown>>;
function elemente(v: unknown, aus: Knoten[] = []): Knoten[] {
  if (Array.isArray(v)) {
    for (const x of v) elemente(x, aus);
    return aus;
  }
  if (!v || typeof v !== "object" || !("type" in v)) return aus;
  const k = v as Knoten;
  if (typeof k.type === "function") return elemente((k.type as (p: unknown) => unknown)(k.props), aus);
  aus.push(k);
  elemente(k.props.children, aus);
  return aus;
}
const band = () => elemente(BerechnungsBand());
const knoepfe = () => band().filter((e) => e.type === "button").map((e) => String(e.props["data-testid"]));
const druecken = (id: string) => {
  const k = band().find((e) => e.type === "button" && e.props["data-testid"] === id);
  assert.ok(k, `Knopf ${id} fehlt – da sind: ${knoepfe().join(", ")}`);
  (k.props.onClick as () => void)();
};
const html = () => render(<BerechnungsBand />);
const sichtbarerText = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c))).replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const titel = (h: string) => [...h.matchAll(/title="([^"]*)"/g)].map((m) => m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
// Alles, was ein Mensch im Band liest – Text und Tooltips – ohne Fachwort (src/befehle/woerter.ts)
const ohneFachwort = (h: string, wo: string) => {
  for (const t of [sichtbarerText(h), ...titel(h)]) assert.deepEqual(fachwoerterIn(t).map((f) => f.treffer), [], `${wo}: Fachwort in „${t}“`);
};

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════
await test("Lage nativ: Zustand des Kern-Hosts (bereit, startet, ausgefallen), Absturz heißt „startet neu“, fremde Nachrichten zählen nicht; der Zustand wird beim Start angefordert", async () => {
  frisch();
  mitBruecke();
  beobachten("nativ");
  assert.deepEqual(gerufen, ["kernZustandAnfordern"]);
  assert.equal(Z.berechnungArt.value, "nativ");
  posten({ formwerkKern: "zustand", zustand: "startet", generation: 1, fehlstarts: 1 });
  assert.deepEqual(lage(), { art: "startet" });
  posten({ formwerkKern: "zustand", zustand: "ausgefallen", generation: 1, fehlstarts: 3 });
  assert.deepEqual(lage(), { art: "ausgefallen" });
  posten({ formwerkKern: "abgestuerzt" });
  assert.equal(lage().art, "ausgefallen", "ein Absturz-Hinweis hebt „ausgefallen“ nicht auf");
  posten({ formwerkKern: "zustand", zustand: "bereit", generation: 2, fehlstarts: 0 });
  assert.deepEqual(lage(), { art: "bereit" });
  posten({ formwerkKern: "abgestuerzt" });
  assert.equal(lage().art, "startet", "gleich nach dem Absturz: startet neu");
  posten({ formwerkKern: "zustand", zustand: "bereit", generation: 3, fehlstarts: 1 });
  // Nur die eigene Seite: eine Zelle (anderer Rahmen) oder eine fremde Herkunft ändert nichts
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" }, { source: {} });
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" }, { origin: "app://zelle-vase" });
  posten({ formwerkKern: "zustand", zustand: "aus" });
  posten("kaputt");
  posten(null);
  assert.deepEqual(lage(), { art: "bereit" });
  // angehalten: hört nicht mehr zu
  stopp!();
  stopp = null;
  assert.equal(hoerer.size, 0);
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  assert.equal(lage().art, "bereit");
});

await test("Lage „rechnet“: die älteste offene Anfrage läuft länger als 10 s – Sekunden zählen hoch; ausgefallen oder neu startend geht vor", async () => {
  frisch();
  mitBruecke();
  const k = beobachten("nativ");
  uhr = 50_000;
  k.laufendSeit = 45_000; // seit 5 s
  await schlafen(30);
  assert.equal(lage().art, "bereit", "5 s sind noch nicht lange");
  uhr = 54_999;
  await schlafen(30);
  assert.equal(lage().art, "bereit", "9,999 s auch nicht");
  uhr = 70_400; // 25,4 s
  await warte(() => lage().art === "rechnet", "rechnet");
  assert.equal(B.lageText(lage()), "Die Berechnung läuft seit 25 s.");
  uhr = 71_000;
  await warte(() => B.lageText(lage()) === "Die Berechnung läuft seit 26 s.", "zählt hoch");
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  assert.equal(lage().art, "ausgefallen", "ausgefallen geht vor");
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  await warte(() => lage().art === "rechnet", "rechnet wieder (die Anfrage ist noch offen)");
  k.laufendSeit = null; // Antwort da
  await warte(() => lage().art === "bereit", "bereit");
  stopp!();
  stopp = null;
});

await test("Nativ: hängt der Host beim Neustart (länger als 20 s „startet“), bietet das Band „Neu starten“ und den eingebauten Rechner an – ein neuer Anlauf beginnt die Zeit von vorn; WASM hat seine Startfrist selbst", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  uhr = 1_000_000;
  beobachten("nativ");
  posten({ formwerkKern: "abgestuerzt" });
  posten({ formwerkKern: "zustand", zustand: "startet", generation: 1, fehlstarts: 1 });
  assert.deepEqual(lage(), { art: "startet" });
  uhr += 19_000;
  await schlafen(30);
  assert.deepEqual(knoepfe(), [], "19 s: noch kein Ausweg");
  uhr += 6_500; // 25,5 s
  await warte(() => lage().art === "startet" && "seitMs" in lage(), "startet lange");
  const h = html();
  assert.match(sichtbarerText(h), /^Die Berechnung startet neu – das dauert schon 25 s\. Neu starten Mit eingebautem Rechner weiterarbeiten$/);
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-eingebaut"]);
  ohneFachwort(h, "startet lange");
  // ein neuer Anlauf: die Zeit beginnt von vorn
  gerufen.length = 0;
  druecken("berechnung-neustart");
  assert.deepEqual(gerufen, ["kernNeustart"]);
  assert.deepEqual(lage(), { art: "startet" });
  await schlafen(30);
  assert.deepEqual(knoepfe(), []);
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  assert.equal(html(), "", "er kam: kein Band");
  // WASM: „neustart“ bleibt ohne Auswege, auch lange – die Startfrist des PortKern führt dort zu „ausgefallen“
  const w = beobachten("wasm");
  w.onZustand!("neustart");
  uhr += 60_000;
  await schlafen(30);
  assert.deepEqual(lage(), { art: "startet" });
  w.onZustand!("bereit");
  stopp!();
  stopp = null;
});

await test("Lage WASM: onZustand (bereit · neustart · ausgefallen) und onAusfall mit Grund; ein Kern, der schon neu startet, beginnt so", async () => {
  frisch();
  ohneBruecke();
  const k = ersatzKern();
  k.zustand = "neustart";
  beobachten("wasm", k);
  assert.equal(lage().art, "startet", "Anfangszustand des PortKern");
  assert.equal(Z.berechnungArt.value, "wasm");
  k.onZustand!("bereit");
  assert.equal(lage().art, "bereit");
  k.onAusfall!({ grund: "Der Rechenkern ist ausgefallen (Trap).", fehlstarts: 1, zustand: "neustart" });
  k.onZustand!("neustart");
  assert.equal(lage().art, "startet");
  k.onAusfall!({ grund: "Selbsttest gescheitert", fehlstarts: 3, zustand: "ausgefallen" });
  assert.deepEqual(lage(), { art: "ausgefallen", grund: "Selbsttest gescheitert" });
  k.onZustand!("ausgefallen");
  assert.deepEqual(lage(), { art: "ausgefallen", grund: "Selbsttest gescheitert" });
  k.onVorratVoll!("Die Absturz-Sicherung ist voll – bitte speichern.");
  assert.deepEqual(R.meldung.value, { text: "Die Absturz-Sicherung ist voll – bitte speichern.", art: "warnung" });
  stopp!();
  stopp = null;
  assert.equal(k.onZustand, undefined, "angehalten: die Ereignisse sind wieder frei");
});

await test("Band je Lage: nichts, solange alles läuft; „startet neu“ ohne Knöpfe; „ausgefallen“ mit Neu starten, Letzte Sicherung und (nur nativ) eingebautem Rechner; „rechnet“ mit Neu starten – alles ohne Fachwort", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  assert.equal(html(), "", "bereit: kein Band");
  posten({ formwerkKern: "zustand", zustand: "startet" });
  let h = html();
  assert.match(h, /data-testid="berechnung-band"/);
  assert.match(h, /data-lage="startet"/);
  assert.match(sichtbarerText(h), /^Die Berechnung startet neu – gleich geht es weiter\.$/);
  assert.deepEqual(knoepfe(), []);
  ohneFachwort(h, "startet");

  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  h = html();
  assert.match(h, /role="alert"/);
  assert.match(sichtbarerText(h), /Die Berechnung ist ausgefallen und startet nicht mehr von selbst\./);
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-eingebaut"], "ohne Sicherung kein „Letzte Sicherung öffnen“");
  assert.match(h, /Mit eingebautem Rechner weiterarbeiten/);
  ohneFachwort(h, "ausgefallen nativ");
  // mit gespeichertem Projekt bzw. wartender Wiederherstellung: Letzte Sicherung öffnen (Tooltip sagt, was)
  P.projektPfad.value = "/p/halter.3mf";
  P.projektName.value = "Halter";
  h = html();
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-sicherung", "berechnung-eingebaut"]);
  assert.ok(titel(h).includes("„Halter“ so öffnen, wie es zuletzt gespeichert wurde"), titel(h).join(" | "));
  P.wiederherstellung.value = { info: { name: "Deckel", pfad: null, zeit: "2026-11-21T10:00:00.000Z", objekte: 2 }, daten: new Uint8Array() };
  h = html();
  assert.ok(titel(h).includes("Den automatisch gesicherten Stand von „Deckel“ öffnen"), "eine wartende Wiederherstellung geht vor");
  ohneFachwort(h, "ausgefallen mit Sicherung");
  P.wiederherstellung.value = null;
  // ein älteres Preload ohne kernEingebaut: der Knopf fehlt
  glob.window = { formwerk: { ...bruecke, kernEingebaut: undefined } };
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-sicherung"]);
  mitBruecke();

  // „rechnet“: nur Neu starten, Text mit Sekunden
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  const k2 = beobachten("nativ");
  uhr = 125_000;
  k2.laufendSeit = 100_000;
  await warte(() => lage().art === "rechnet", "rechnet");
  h = html();
  assert.match(sichtbarerText(h), /^Die Berechnung läuft seit 25 s\. Neu starten$/);
  assert.deepEqual(knoepfe(), ["berechnung-neustart"]);
  assert.ok(titel(h)[0].startsWith("Bricht die laufende Berechnung ab"), titel(h)[0]);
  ohneFachwort(h, "rechnet");
  k2.laufendSeit = null;
  await warte(() => lage().art === "bereit", "bereit");

  // WASM: kein eingebauter Rechner zum Wechseln
  const w = beobachten("wasm");
  w.onZustand!("ausgefallen");
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-sicherung"]);
  ohneFachwort(html(), "ausgefallen WASM");

  // Beim ersten Start (Kern noch nicht übergeben) zeigt die Ansicht „startet …“ – das Band nur bei „ausgefallen“
  Z.kernBereit.value = false;
  w.onZustand!("neustart");
  assert.equal(html(), "", "erster Start: kein zweites „startet“");
  w.onZustand!("ausgefallen");
  assert.match(html(), /data-lage="ausgefallen"/);
  Z.kernBereit.value = true;
  w.onZustand!("bereit");
  stopp!();
  stopp = null;
});

await test("App2: das Band hängt in der Ansicht; scheitert schon der Start, steht statt „startet …“ das Band", async () => {
  frisch();
  ohneBruecke();
  Z.kernBereit.value = true;
  const w = beobachten("wasm");
  assert.doesNotMatch(render(<App2 />), /berechnung-band/, "bereit: kein Band");
  w.onZustand!("ausgefallen");
  let h = render(<App2 />);
  assert.match(h, /<main class="ansicht2"[^]*data-testid="berechnung-band"[^]*<\/main>/, "das Band steht in der Ansicht");
  assert.doesNotMatch(h, /(Formwerk|Kern) startet …/);
  // Statusleiste (Werkstatt, Klassisch) sagt dasselbe
  assert.match(h, /data-lage="ausgefallen"[^>]*>(<span[^>]*><\/span>)?Kern ausgefallen/);
  Z.kernBereit.value = false;
  h = render(<App2 />);
  assert.match(h, /data-testid="berechnung-band"/);
  assert.doesNotMatch(h, /(Formwerk|Kern) startet …/, "nicht „startet …“ für immer");
  w.onZustand!("neustart");
  // Werkstatt (ohne Einstellungen in diesem Test) mit ihrem Wortlaut; „Geführt“ sagt es in Alltagssprache
  assert.match(render(<App2 />), /Kern startet …/, "beim ersten Start wie bisher");
  assert.doesNotMatch(render(<App2 />), /Formwerk startet …/);
  const { gefuehrtQuelle } = await import("../src/befehle/fassung.ts");
  gefuehrtQuelle(() => true);
  try {
    assert.match(render(<App2 />), /Formwerk startet …/, "in Geführt in Alltagssprache");
  } finally {
    gefuehrtQuelle(() => false);
  }
  Z.kernBereit.value = true;
  w.onZustand!("bereit");
  stopp!();
  stopp = null;
});

await test("Auswege: Neu starten ruft nativ kern-neustart (Hauptprozess) und WASM vonHandNeuStarten, eingebauter Rechner kern-eingebaut – das Band zeigt gleich „startet neu“", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  gerufen.length = 0;
  druecken("berechnung-neustart");
  assert.deepEqual(gerufen, ["kernNeustart"]);
  assert.equal(lage().art, "startet");
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  druecken("berechnung-eingebaut");
  assert.deepEqual(gerufen, ["kernNeustart", "kernEingebaut"]);
  // „rechnet“: Neu starten bricht über denselben Weg ab
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  const k = beobachten("nativ");
  uhr = 200_000;
  k.laufendSeit = 180_000;
  await warte(() => lage().art === "rechnet", "rechnet");
  gerufen.length = 0;
  druecken("berechnung-neustart");
  assert.deepEqual(gerufen, ["kernNeustart"]);
  assert.equal(lage().art, "startet");
  k.laufendSeit = null;
  // WASM
  const w = beobachten("wasm");
  w.onZustand!("ausgefallen");
  druecken("berechnung-neustart");
  assert.equal(w.neustarts, 1);
  assert.equal(lage().art, "startet");
  assert.equal(B.mitEingebautemRechner(), false, "WASM: kein Wechsel");
  // Nimmt der Hauptprozess den Neustart nicht an (älteres Preload ohne kernNeustart), bleibt „ausgefallen“ samt Auswegen –
  // sonst stünde „startet neu“ ohne Knopf für immer da
  glob.window = { formwerk: { ...bruecke, kernNeustart: undefined } };
  beobachten("nativ");
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  druecken("berechnung-neustart");
  assert.equal(lage().art, "ausgefallen");
  assert.equal(B.neustartVonHand(), false);
  assert.ok(knoepfe().includes("berechnung-neustart"));
  mitBruecke();
  stopp!();
  stopp = null;
});

await test("Befehl „Berechnung neu starten“: in der Befehlssuche (auch über „hängt“ und „kern“), startet direkt, per Fern nicht", async () => {
  frisch();
  mitBruecke();
  beobachten("nativ");
  const b = Reg.befehl(B.NEUSTART_BEFEHL)!;
  assert.equal(b.name, "Berechnung neu starten");
  for (const q of ["berechnung neu starten", "neu starten", "hängt", "kern", "restart"]) assert.ok(Reg.suchen(q).some((x) => x.id === B.NEUSTART_BEFEHL), `Suche „${q}“`);
  assert.equal(b.direkt, B.berechnungNeuStarten);
  assert.equal(b.skript?.fern, false);
  assert.deepEqual(b.skript?.beispiele, []);
  assert.deepEqual(fachwoerterIn(`${b.name} ${b.beschreibung}`), []);
  gerufen.length = 0;
  const r = await R.starten(B.NEUSTART_BEFEHL);
  assert.equal(r.status, "fertig");
  assert.deepEqual(gerufen, ["kernNeustart"]);
  B.berechnungAnmelden(); // zweimal: kein „doppelt angemeldet“
  stopp!();
  stopp = null;
});

await test("Verloren nativ: verloren (auch über die Basis eines Körpers), journalVerloren = alle mit Shape, nie bestätigte Handles fragt die Oberfläche nach – Meldung und Band nennen die Objekte, Caches werden geleert", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  let caches = 0;
  beobachten("nativ", ersatzKern(), () => caches++);
  // Halter (5), Deckel (9, Basis 10), Rechteck 1 (12) und eine Ebene – alles gesichert und bestätigt
  Z.laden(szeneMit(koerper("o1", "Halter", 5), koerper("o2", "Deckel", 9, 10), kurve("o3", "Rechteck 1", 12), ebene("e1", "Ebene 1")));
  await warte(() => kernAnfragen.some((a) => a.art === "sichern"), "gesichert");
  await schlafen(10);
  kernAnfragen.length = 0;
  posten({ formwerkKern: "port", generation: 2, verloren: [10, 5, "x", 1.5], journalVerloren: false });
  await warte(() => verlorenNun() !== null, "gemeldet");
  assert.deepEqual(verlorenNun(), { generation: P.projektGeneration(), handles: new Set([10, 5]) }, "die toten Handles dieses Projekts");
  assert.deepEqual(B.verlorenJetzt(), [{ id: "o1", name: "Halter" }, { id: "o2", name: "Deckel" }]);
  assert.equal(caches, 1);
  assert.deepEqual(kernAnfragen.filter((a) => a.art === "huelle"), [], "alles bestätigt: keine Nachfrage");
  assert.deepEqual(R.meldung.value, { text: "Die Berechnung läuft wieder, aber 2 Teile kamen nicht zurück: „Halter“, „Deckel“.", art: "warnung" });
  let h = html();
  assert.match(h, /data-testid="berechnung-verloren"/);
  assert.match(sichtbarerText(h), /2 Teile kamen nach dem Neustart nicht zurück: „Halter“, „Deckel“\. Solange sie in der Szene sind, lässt sich nicht speichern\./);
  assert.deepEqual(knoepfe(), ["berechnung-auswaehlen", "berechnung-ausblenden"], "noch keine Sicherung");
  ohneFachwort(h, "verloren");
  P.projektPfad.value = "/p/halter.3mf";
  assert.deepEqual(knoepfe(), ["berechnung-sicherung", "berechnung-auswaehlen", "berechnung-ausblenden"]);
  // Teile auswählen: genau diese beiden
  druecken("berechnung-auswaehlen");
  assert.deepEqual(Z.zustand.peek().auswahl.objekte, ["o1", "o2"]);
  // ein Teil gelöscht: das Band nennt nur noch das andere; beide weg: das Band ist leer
  const z = Z.zustand.peek();
  Z.uebernehmen("Löschen", { szene: { ...z.szene, objekte: new Map([...z.szene.objekte].filter(([id]) => id !== "o1")) }, auswahl: Sz.LEERE_AUSWAHL });
  assert.match(sichtbarerText(html()), /^Ein Teil kam nach dem Neustart nicht zurück: „Deckel“\. Solange es in der Szene ist, lässt sich nicht speichern\./);
  assert.deepEqual(knoepfe(), ["berechnung-sicherung", "berechnung-auswaehlen", "berechnung-ausblenden"]);
  druecken("berechnung-ausblenden");
  assert.deepEqual(B.verlorenJetzt(), []);
  assert.equal(html(), "");
  assert.deepEqual(verlorenNun()?.handles, new Set([5]), "weggeklickt ist nur der gezeigte – Halter (gelöscht) brächte Rückgängig zurück");

  // Nie bestätigt: Rechteck 2 (14) kam nach der letzten Bestätigung – der Host kennt es nicht mehr, Halter 2 (15) schon
  sichernHalten = true;
  Z.laden(szeneMit(koerper("o4", "Halter 2", 15), kurve("o5", "Rechteck 2", 14), koerper("o2", "Deckel", 9, 10)));
  await warte(() => gehalten.length > 0, "sichern unterwegs");
  fehlend.add(14);
  kernAnfragen.length = 0;
  posten({ formwerkKern: "port", generation: 3, verloren: [], journalVerloren: false });
  await warte(() => verlorenNun() !== null, "gemeldet");
  assert.deepEqual(kernAnfragen.filter((a) => a.art === "huelle").map((a) => a.daten.handle).sort(), [14, 15], "nur die unbestätigten");
  assert.deepEqual(B.verlorenJetzt(), [{ id: "o5", name: "Rechteck 2" }], "Deckel (Basis 10) ist neu geladen – was im vorigen Projekt fehlte, zählt nicht");
  for (const ok of gehalten.splice(0)) ok();
  sichernHalten = false;
  fehlend.clear();

  // Journal unlesbar: alles mit Shape ist weg (die Ebene nicht); zusammen mit dem schon Gemeldeten
  posten({ formwerkKern: "port", generation: 4, verloren: [], journalVerloren: true });
  await warte(() => verlorenNun()?.alle === true, "alle");
  assert.deepEqual(B.verlorenJetzt().map((o) => o.name), ["Halter 2", "Rechteck 2", "Deckel"]);
  h = html();
  assert.match(sichtbarerText(h), /3 Teile kamen nach dem Neustart nicht zurück: „Halter 2“, „Rechteck 2“, „Deckel“\./);
  // mehr als drei: „und N weitere“
  assert.equal(B.namenText([{ name: "a" }, { name: "b" }, { name: "c" }, { name: "d" }, { name: "e" }]), "„a“, „b“, „c“ und 2 weitere");
  // ein Neustart ohne Verlust ändert nichts an der Meldung
  Z.verlorenGemeldet.value = null;
  R.meldung.value = null;
  posten({ formwerkKern: "port", generation: 5, verloren: [], journalVerloren: false });
  await schlafen(20);
  assert.equal(verlorenNun(), null);
  assert.equal(R.meldung.value, null);
  assert.equal(caches, 4, "jeder Neustart leert die Caches");
  stopp!();
  stopp = null;
});

await test("Verloren WASM: der Bericht des Ersatz-Workers nennt verlorene Handles – betroffene Objekte im Band; ohne Verlust „alle Teile sind zurück“", async () => {
  frisch();
  ohneBruecke();
  Z.kernBereit.value = true;
  let caches = 0;
  const w = beobachten("wasm", ersatzKern(), () => caches++);
  Z.laden(szeneMit(koerper("o1", "Halter", 5), koerper("o2", "Deckel", 9, 10)));
  w.onWiederhergestellt!({ ok: true, handles: 1, verloren: [9], umschreibung: false, versuche: 1, ms: 3 });
  assert.equal(caches, 1);
  assert.deepEqual(B.verlorenJetzt(), [{ id: "o2", name: "Deckel" }]);
  assert.match(sichtbarerText(html()), /Ein Teil kam nach dem Neustart nicht zurück: „Deckel“/);
  Z.verlorenGemeldet.value = null;
  w.onWiederhergestellt!({ ok: true, handles: 2, verloren: [], umschreibung: false, versuche: 1, ms: 3 });
  assert.deepEqual(R.meldung.value, { text: "Die Berechnung war ausgefallen und läuft wieder – alle Teile sind zurück.", art: "info" });
  assert.equal(verlorenNun(), null);
  stopp!();
  stopp = null;
});

// Ein Projekt aus einer Ebene (kein Shape: der Kern-Ersatz braucht nur status)
async function projektMitEbene(name: string): Promise<Uint8Array> {
  const vorher = Z.zustand.peek();
  Z.laden(szeneMit(ebene("e9", name)));
  const d = await P.projektSchreiben();
  Z.laden(vorher);
  return d;
}

await test("Letzte Sicherung öffnen: ist die Berechnung ausgefallen, startet sie erst neu; dann das gespeicherte Projekt bzw. die wartende Wiederherstellung – mit der Nachfrage bei Ungespeichertem", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  dateien.set("/p/halter.3mf", await projektMitEbene("Gespeicherte Ebene"));
  // ungespeichert, mit verlorenem Teil, Berechnung ausgefallen
  Z.laden(szeneMit(koerper("o1", "Halter", 5)));
  P.projektPfad.value = "/p/halter.3mf";
  P.projektName.value = "Halter";
  P.gespeicherterZustand.value = null;
  Z.verlorenGemeldet.value = { generation: P.projektGeneration(), handles: new Set([5]) };
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  gerufen.length = 0;
  const offen = B.letzteSicherungOeffnen();
  assert.deepEqual(gerufen, ["kernNeustart"], "erst neu starten");
  assert.equal(lage().art, "startet");
  await schlafen(20);
  assert.equal(gerufen.length, 1, "liest erst, wenn die Berechnung läuft");
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  await warte(() => P.nachfrage.value !== null, "Nachfrage");
  assert.equal(P.nachfrage.value!.was, "Öffnen");
  P.nachfrage.value!.antworten("verwerfen");
  assert.equal(await offen, true);
  assert.deepEqual(gerufen, ["kernNeustart", "projektLesenPfad /p/halter.3mf"]);
  assert.deepEqual([...Z.zustand.peek().szene.objekte.values()].map((o) => o.name), ["Gespeicherte Ebene"]);
  assert.equal(verlorenNun(), null, "die Meldung zu den fehlenden Teilen ist erledigt");

  // wartende Wiederherstellung: wiederherstellen (älterer Hauptprozess ohne Kennung – dann ohne Entscheidung im Hauptprozess)
  P.wiederherstellung.value = { info: { name: "Deckel", pfad: null, zeit: "2026-11-21T10:00:00.000Z", objekte: 1 }, daten: await projektMitEbene("Gesicherte Ebene") };
  P.gespeicherterZustand.value = Z.zustand.peek();
  assert.equal(await B.letzteSicherungOeffnen(), true);
  assert.deepEqual([...Z.zustand.peek().szene.objekte.values()].map((o) => o.name), ["Gesicherte Ebene"]);
  assert.equal(P.wiederherstellung.value, null);

  // ausgefallen, und der Neustart scheitert wieder: nichts geöffnet, sichtbar gesagt
  P.projektPfad.value = "/p/halter.3mf";
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  const p = B.letzteSicherungOeffnen();
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  assert.equal(await p, false);
  assert.match(R.meldung.value?.text ?? "", /Die Berechnung startet nicht – die Sicherung lässt sich erst öffnen, wenn sie wieder läuft\./);
  // ohne Sicherung: Hinweis statt Knopf (ein neues Projekt – die eben wiederhergestellte Sicherung war der Autosave des
  // vorigen)
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  Z.laden(szeneMit(ebene("e3", "Neue Ebene")));
  P.projektPfad.value = null;
  assert.equal(await B.letzteSicherungOeffnen(), false);
  assert.match(R.meldung.value?.text ?? "", /Es gibt noch keine Sicherung/);
  for (const t of [R.meldung.value!.text, "Die Berechnung startet nicht – die Sicherung lässt sich erst öffnen, wenn sie wieder läuft."]) assert.deepEqual(fachwoerterIn(t), [], t);
  stopp!();
  stopp = null;
});

// Ohne das Objekt `id` (ein Schritt „Löschen“ – Rückgängig bringt es zurück)
const ohne = (id: string) => {
  const z = Z.zustand.peek();
  Z.uebernehmen("Löschen", { szene: { ...z.szene, objekte: new Map([...z.szene.objekte].filter(([x]) => x !== id)) }, auswahl: Sz.LEERE_AUSWAHL });
};
const namenJetzt = () => B.verlorenJetzt().map((o) => o.name);

await test("Verloren dauerhaft: ein totes Handle, das nur noch der Verlauf kennt, zeigt das Band, sobald Rückgängig oder Wiederholen es zurückbringt – auch ein nie bestätigtes und eines aus einem unlesbaren Journal; ein neu geöffnetes Projekt mit denselben Objekt-Ids (gesunde Handles, neue Projektgeneration) zeigt nichts", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  // Halter (41) wird gelöscht – nur der Verlauf kennt ihn noch; dann startet die Berechnung neu, 41 kommt nicht zurück
  Z.laden(szeneMit(koerper("o1", "Halter", 41), ebene("e1", "Ebene 1")));
  await warte(() => kernAnfragen.some((a) => a.art === "sichern" && (a.daten.handles as number[]).includes(41)), "gesichert");
  await schlafen(10);
  ohne("o1");
  posten({ formwerkKern: "port", generation: 11, verloren: [41], journalVerloren: false });
  await warte(() => verlorenNun() !== null, "festgehalten");
  assert.deepEqual([namenJetzt(), html()], [[], ""], "in der Szene fehlt nichts");
  // Rückgängig bringt ihn zurück: das Band nennt ihn, mit seinen Auswegen; Wiederholen nimmt ihn wieder weg
  Z.rueckgaengig();
  assert.deepEqual(namenJetzt(), ["Halter"]);
  assert.match(sichtbarerText(html()), /^Ein Teil kam nach dem Neustart nicht zurück: „Halter“\. Solange es in der Szene ist, lässt sich nicht speichern\./);
  assert.deepEqual(knoepfe(), ["berechnung-auswaehlen", "berechnung-ausblenden"]);
  Z.wiederholen();
  assert.equal(html(), "");
  Z.rueckgaengig();
  assert.deepEqual(namenJetzt(), ["Halter"]);

  // Nie bestätigt und nur im Verlauf: Rechteck (42) kam, wurde gelöscht, bevor der Host die Sicherung bestätigte – er
  // kennt es nicht mehr. Die Oberfläche fragt nach allen unbestätigten Handles des Verlaufs.
  sichernHalten = true;
  Z.laden(szeneMit(kurve("o2", "Rechteck", 42)));
  await warte(() => gehalten.length > 0, "sichern unterwegs");
  ohne("o2");
  fehlend.add(42);
  kernAnfragen.length = 0;
  posten({ formwerkKern: "port", generation: 12, verloren: [], journalVerloren: false });
  await warte(() => verlorenNun()?.handles.has(42) === true, "nachgefragt");
  assert.deepEqual(kernAnfragen.filter((a) => a.art === "huelle").map((a) => a.daten.handle), [42]);
  assert.equal(html(), "");
  Z.rueckgaengig();
  assert.deepEqual(namenJetzt(), ["Rechteck"]);
  for (const ok of gehalten.splice(0)) ok();
  sichernHalten = false;
  fehlend.clear();

  // Journal unlesbar: auch was nur der Verlauf kennt, ist weg
  Z.laden(szeneMit(koerper("o3", "Deckel", 43, 44)));
  await warte(() => kernAnfragen.some((a) => a.art === "sichern" && (a.daten.handles as number[]).includes(43)), "gesichert");
  await schlafen(10);
  ohne("o3");
  posten({ formwerkKern: "port", generation: 13, verloren: [], journalVerloren: true });
  await warte(() => verlorenNun()?.alle === true, "alle");
  assert.equal(html(), "");
  Z.rueckgaengig();
  assert.deepEqual(namenJetzt(), ["Deckel"]);

  // Dasselbe Projekt neu geöffnet: gleiche Objekt-Ids, gesunde Handles, neue Projektgeneration – keine Warnung mehr
  Z.laden(szeneMit(koerper("o4", "Halter", 45)));
  posten({ formwerkKern: "port", generation: 14, verloren: [45], journalVerloren: false });
  await warte(() => namenJetzt().length === 1, "gemeldet");
  Z.laden(szeneMit(koerper("o4", "Halter", 46)));
  assert.deepEqual([namenJetzt(), html()], [[], ""], "an gesunden Objekten keine Warnung");
  stopp!();
  stopp = null;
});

await test("Letzte Sicherung öffnen, nie gespeichertes Projekt: der Autosave dieser Sitzung ist das Rettungsziel – solange er zum geladenen Projekt gehört und liegt", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  await P.sitzungPruefen(); // wie beim Start: die Brücke liest nichts (älterer Hauptprozess ohne getrennte Ablage)
  // nie gespeichert, keine wartende Wiederherstellung, automatisch gesichert
  Z.laden(szeneMit(ebene("e1", "Gesicherte Ebene")));
  P.projektName.value = "Halter";
  P.gespeicherterZustand.value = null;
  assert.equal(B.sicherungsZiel(), null, "noch nichts gesichert");
  assert.equal(await P.autosaveJetzt(), true);
  assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" });
  // danach kam ein Teil dazu, das nach dem Neustart fehlt: der Knopf ist da und öffnet den gesicherten Stand
  const z = Z.zustand.peek();
  Z.uebernehmen("Quader", { szene: { ...z.szene, objekte: new Map([...z.szene.objekte, ["o1", koerper("o1", "Quader", 51)]]) }, auswahl: Sz.LEERE_AUSWAHL });
  posten({ formwerkKern: "port", generation: 21, verloren: [51], journalVerloren: false });
  await warte(() => namenJetzt().length === 1, "gemeldet");
  assert.deepEqual(knoepfe(), ["berechnung-sicherung", "berechnung-auswaehlen", "berechnung-ausblenden"]);
  const h = html();
  assert.ok(titel(h).includes("„Halter“ so öffnen, wie es zuletzt automatisch gesichert wurde"), titel(h).join(" | "));
  ohneFachwort(h, "Autosave als Ziel");
  // und ausgefallen: auch dort
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-sicherung", "berechnung-eingebaut", "berechnung-sicherung", "berechnung-auswaehlen", "berechnung-ausblenden"]);
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  druecken("berechnung-sicherung");
  await warte(() => P.nachfrage.value !== null, "Nachfrage");
  P.nachfrage.value!.antworten("verwerfen");
  await warte(() => Z.zustand.peek().szene.objekte.size === 1, "geöffnet");
  assert.deepEqual([...Z.zustand.peek().szene.objekte.values()].map((o) => o.name), ["Gesicherte Ebene"]);
  assert.deepEqual([P.projektPfad.value, P.projektName.value, P.ungespeichert.value, B.verlorenJetzt()], [null, "Halter", true, []]);
  // dahinter wie bei jedem Öffnen der Hinweis aufs Projekt (hier: das Feld druckbar der Ersatz-Ebene kennt das Schema nicht)
  assert.match(R.meldung.value?.text ?? "", /^Automatisch gesicherter Stand geöffnet: Halter – 1 Objekte( \(Stand .+\))?\. Noch nicht gespeichert\.( · .+)?$/);
  assert.deepEqual(fachwoerterIn(R.meldung.value!.text), []);
  assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" }, "der Autosave ist weiter der des geöffneten Stands");
  // ein anderes Projekt geladen: dessen Sicherung ist es nicht
  Z.laden(szeneMit(ebene("e2", "Anderes")));
  assert.equal(B.sicherungsZiel(), null);
  // gespeichert: der Autosave räumt sich weg – danach gibt es ihn nicht mehr
  P.gespeicherterZustand.value = null;
  assert.equal(await P.autosaveJetzt(), true);
  assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" });
  P.gespeicherterZustand.value = Z.zustand.peek();
  assert.equal(await P.autosaveJetzt(), true);
  assert.equal(B.sicherungsZiel(), null);
  stopp!();
  stopp = null;
});

await test("Letzte Sicherung öffnen: wartet noch die Sicherung einer früheren Sitzung, hat diese Sitzung das Projekt aber schon automatisch gesichert, ist dieser neuere Stand das Rettungsziel – nicht der ältere", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  await P.sitzungPruefen();
  try {
    // Angeboten wird der Stand von gestern; der Nutzer schließt das Angebot und arbeitet am selben Projekt weiter
    const gestern = { info: { name: "Halter", pfad: null, zeit: "2026-11-21T10:00:00.000Z", objekte: 1 }, daten: await projektMitEbene("Ebene Gestern") };
    P.wiederherstellung.value = gestern;
    Z.laden(szeneMit(ebene("e1", "Ebene Heute")));
    P.projektName.value = "Halter";
    P.gespeicherterZustand.value = null;
    assert.equal(await P.autosaveJetzt(), true);
    assert.deepEqual(B.sicherungsZiel(), { art: "autosave", name: "Halter" }, "der Autosave dieser Sitzung ist neuer als die wartende Sicherung");
    // Ein Teil fehlt nach dem Neustart: „Letzte Sicherung öffnen“ bringt den Stand von heute, das Angebot von gestern bleibt
    const z = Z.zustand.peek();
    Z.uebernehmen("Quader", { szene: { ...z.szene, objekte: new Map([...z.szene.objekte, ["o1", koerper("o1", "Quader", 52)]]) }, auswahl: Sz.LEERE_AUSWAHL });
    const offen = B.letzteSicherungOeffnen();
    await warte(() => P.nachfrage.value !== null, "Nachfrage");
    P.nachfrage.value!.antworten("verwerfen");
    assert.equal(await offen, true);
    assert.deepEqual([...Z.zustand.peek().szene.objekte.values()].map((o) => o.name), ["Ebene Heute"]);
    assert.equal(P.wiederherstellung.value, gestern, "über die Sicherung von gestern ist nicht entschieden");
  } finally {
    P.wiederherstellung.value = null;
    stopp!();
    stopp = null;
  }
});

await test("Neu geladen: der Grund vom Hauptprozess steht sichtbar da – Absturz mit Grund und Anzahl, eingebauter Rechner; nichts zu melden heißt keine Meldung", async () => {
  frisch();
  mitBruecke();
  neuGeladen = { art: "absturz", grund: "oom", text: "zu wenig Arbeitsspeicher", mal: 1 };
  assert.deepEqual(await B.neuGeladenMelden(), neuGeladen);
  assert.deepEqual(R.meldung.value, { text: "Die Oberfläche ist ausgefallen (zu wenig Arbeitsspeicher) und wurde neu geladen. Was automatisch gesichert war, lässt sich im Startfenster wiederherstellen.", art: "warnung" });
  neuGeladen = { art: "absturz", grund: "crashed", text: "abgestürzt", mal: 3 };
  await B.neuGeladenMelden();
  assert.match(R.meldung.value!.text, /^Die Oberfläche ist ausgefallen \(abgestürzt, zum 3\. Mal in kurzer Zeit\) und wurde neu geladen\./);
  neuGeladen = { art: "eingebaut" };
  await B.neuGeladenMelden();
  assert.match(R.meldung.value!.text, /^Formwerk rechnet jetzt mit dem eingebauten Rechner – etwas langsamer, bis zum nächsten Start\./);
  for (const r of [{ art: "absturz", grund: "killed", text: "von außen beendet", mal: 2 }, { art: "eingebaut" }] as const) assert.deepEqual(fachwoerterIn(B.neuGeladenText(r)), []);
  R.meldung.value = null;
  for (const nichts of [null, { art: "fremd" }, new Error("Brücke weg")]) {
    neuGeladen = nichts;
    assert.equal(await B.neuGeladenMelden(), null);
  }
  ohneBruecke();
  assert.equal(await B.neuGeladenMelden(), null, "Browser: keine Brücke");
  assert.equal(R.meldung.value, null);
});

await test("Start ganz gescheitert: das Band sagt „ausgefallen“ (auch ohne Kern), „Neu starten“ gibt dem Start einen neuen Anlauf", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = false;
  let weiter = false;
  void B.startGescheitert(new Error("Selbsttest gescheitert")).then(() => (weiter = true));
  assert.deepEqual(lage(), { art: "ausgefallen", grund: "Selbsttest gescheitert" });
  assert.equal(Z.berechnungArt.value, null);
  assert.deepEqual(knoepfe(), ["berechnung-neustart"], "kein Kern: weder Sicherung noch Wechsel");
  druecken("berechnung-neustart");
  await schlafen(1);
  assert.equal(weiter, true);
  assert.equal(lage().art, "startet");
  assert.deepEqual(gerufen, [], "kein IPC: der Start selbst versucht es noch einmal");
  // der neue Start gelingt: berechnungStarten setzt „bereit“
  beobachten("wasm");
  assert.equal(lage().art, "bereit");
  Z.kernBereit.value = true;
  stopp!();
  stopp = null;
});

await test("Start ganz gescheitert, „Letzte Sicherung öffnen“: wartet auf den neuen Start und auf die Übergabe an die Oberfläche (kernBereit nach den Plugins) – erst dann wird geöffnet", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = false;
  P.wiederherstellung.value = { info: { name: "Deckel", pfad: null, zeit: "2026-11-21T10:00:00.000Z", objekte: 1 }, daten: await projektMitEbene("Gesicherte Ebene") };
  P.gespeicherterZustand.value = Z.zustand.peek();
  let weiter = false;
  void B.startGescheitert(new Error("Laden gescheitert")).then(() => (weiter = true));
  assert.deepEqual(knoepfe(), ["berechnung-neustart", "berechnung-sicherung"]);
  let fertig: boolean | null = null;
  void B.letzteSicherungOeffnen().then((ja) => (fertig = ja));
  await schlafen(1);
  assert.equal(weiter, true, "erst der neue Anlauf");
  beobachten("wasm"); // er gelingt: „bereit“ – übergeben wird die Berechnung erst nach den Plugins (start.tsx)
  assert.equal(lage().art, "bereit");
  await schlafen(30);
  assert.equal(fertig, null, "nicht geöffnet, solange die Oberfläche die Berechnung nicht hat");
  assert.notEqual(P.wiederherstellung.value, null);
  Z.kernBereit.value = true;
  await warte(() => fertig !== null, "geöffnet");
  assert.equal(fertig, true);
  assert.deepEqual([...Z.zustand.peek().szene.objekte.values()].map((o) => o.name), ["Gesicherte Ebene"]);
  stopp!();
  stopp = null;
});

await test("Meldung nach „Neu starten“ von Hand: „wurde neu gestartet“ statt „war abgestürzt“ (nativ – start.tsx fragt neustartVonHand) bzw. „war ausgefallen“ (WASM); von selbst wie bisher", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  beobachten("nativ");
  Z.laden(szeneMit(ebene("e1", "Ebene 1")));
  assert.equal(B.neustartVonHand(), false);
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  druecken("berechnung-neustart");
  assert.equal(B.neustartVonHand(), true, "start.tsx lässt „Der Kern war abgestürzt …“ weg");
  posten({ formwerkKern: "zustand", zustand: "bereit" });
  posten({ formwerkKern: "port", generation: 2, verloren: [], journalVerloren: false });
  await warte(() => meldungNun() !== null, "Meldung");
  assert.deepEqual(meldungNun(), { text: "Die Berechnung wurde neu gestartet – alle Teile sind zurück.", art: "info" });
  assert.deepEqual(fachwoerterIn(meldungNun()!.text), []);
  assert.equal(B.neustartVonHand(), false, "gilt nur für diesen Neustart");
  // von selbst (Absturz): keine eigene Meldung – die von start.tsx bleibt
  R.meldung.value = null;
  posten({ formwerkKern: "abgestuerzt" });
  posten({ formwerkKern: "port", generation: 3, verloren: [], journalVerloren: false });
  await schlafen(20);
  assert.equal(meldungNun(), null);
  // ein Neustart von Hand, der wieder ausfällt, gilt danach nicht mehr als von Hand
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  druecken("berechnung-neustart");
  posten({ formwerkKern: "zustand", zustand: "ausgefallen" });
  assert.equal(B.neustartVonHand(), false);
  // WASM
  const w = beobachten("wasm");
  w.onZustand!("ausgefallen");
  druecken("berechnung-neustart");
  w.onWiederhergestellt!({ ok: true, handles: 0, verloren: [], umschreibung: false, versuche: 1, ms: 1 });
  assert.deepEqual(meldungNun(), { text: "Die Berechnung wurde neu gestartet – alle Teile sind zurück.", art: "info" });
  w.onWiederhergestellt!({ ok: true, handles: 0, verloren: [], umschreibung: false, versuche: 1, ms: 1 });
  assert.equal(meldungNun()!.text, "Die Berechnung war ausgefallen und läuft wieder – alle Teile sind zurück.", "von selbst");
  stopp!();
  stopp = null;
});

// ── Fehlergrenze ─────────────────────────────────────────────────────────────────────────────────────────────────
function Kaputt(): VNode {
  throw new Error("Zeichnen kaputt (Probe)");
}
await test("Fehlergrenze: ein Renderfehler zeigt die Ersatzansicht (Notsicherung speichern, Neu laden) und geht ins Protokoll; ohne Fehler die Oberfläche selbst", async () => {
  ohneBruecke();
  const fehler: string[] = [];
  const vorher = console.error;
  console.error = (...t: unknown[]) => void fehler.push(t.join(" "));
  const vorherGrenzen = (options as { errorBoundaries?: boolean }).errorBoundaries;
  (options as { errorBoundaries?: boolean }).errorBoundaries = true; // SSR: Fehlergrenzen wie im Browser
  try {
    assert.equal(render(<F.Fehlergrenze><p>Oberfläche</p></F.Fehlergrenze>), "<p>Oberfläche</p>");
    const h = render(
      <F.Fehlergrenze>
        <Kaputt />
      </F.Fehlergrenze>,
    );
    assert.match(h, /data-testid="fehlergrenze"/);
    assert.match(h, /role="alert"/);
    assert.match(h, /data-testid="fehlergrenze-notsicherung"[^>]*>Notsicherung speichern</);
    assert.match(h, /data-testid="fehlergrenze-neu-laden"[^>]*>Neu laden</);
    assert.doesNotMatch(h, /fehlergrenze-protokoll/, "Browser: kein Protokoll");
    assert.ok(fehler.some((z) => z.startsWith("[Oberfläche] Fehler beim Zeichnen") && z.includes("Zeichnen kaputt (Probe)")), fehler.join(" | "));
    for (const t of [sichtbarerText(h), ...Object.values(F.FEHLERGRENZE_TEXT)]) assert.deepEqual(fachwoerterIn(t), [], t);
    // in der Desktop-App: Protokoll öffnen
    glob.window = { formwerk: { protokollOeffnen: async () => "/x/formwerk.log" } };
    assert.match(render(<F.Fehlergrenze><Kaputt /></F.Fehlergrenze>), /data-testid="fehlergrenze-protokoll"[^>]*>Protokoll öffnen</);
    ohneBruecke();
  } finally {
    console.error = vorher;
    (options as { errorBoundaries?: boolean }).errorBoundaries = vorherGrenzen;
  }
  assert.deepEqual(F.Fehlergrenze.getDerivedStateFromError(), { kaputt: true });
});

await test("Fehlergrenze, Knöpfe: Notsicherung ruft den Sicherungsweg und sagt das Ergebnis, Neu laden lädt neu", async () => {
  let gesichert = 0;
  let geladen = 0;
  let antwort: boolean | Error = true;
  const g = new F.Fehlergrenze({ notsicherung: async () => (gesichert++, antwort instanceof Error ? Promise.reject(antwort) : antwort), neuLaden: () => void geladen++ });
  g.state = { kaputt: true, sicherung: "offen" };
  g.setState = ((s: Partial<typeof g.state>) => void Object.assign(g.state, s)) as typeof g.setState;
  const knopf = (id: string) => elemente(g.render()).find((e) => e.props["data-testid"] === id)!.props.onClick as () => void;
  const stand = () => elemente(g.render()).find((e) => e.props["data-testid"] === "fehlergrenze-stand")?.props.children;
  assert.equal(stand(), undefined);
  P.gespeicherterZustand.value = null;
  Z.laden(szeneMit(ebene("e1", "Ebene 1"))); // ungespeichert
  knopf("fehlergrenze-notsicherung")();
  assert.equal(stand(), F.FEHLERGRENZE_TEXT.laeuft);
  knopf("fehlergrenze-notsicherung")(); // läuft schon: nicht doppelt
  await schlafen(1);
  assert.equal(gesichert, 1);
  assert.equal(stand(), F.FEHLERGRENZE_TEXT.gesichert);
  P.gespeicherterZustand.value = Z.zustand.peek(); // alles gespeichert
  g.state.sicherung = "offen";
  knopf("fehlergrenze-notsicherung")();
  await schlafen(1);
  assert.equal(stand(), F.FEHLERGRENZE_TEXT.gespeichert);
  antwort = false;
  g.state.sicherung = "offen";
  knopf("fehlergrenze-notsicherung")();
  await schlafen(1);
  assert.equal(stand(), F.FEHLERGRENZE_TEXT.gescheitert);
  antwort = new Error("Platte voll");
  g.state.sicherung = "offen";
  const vorher = console.error;
  const fehler: string[] = [];
  console.error = (...t: unknown[]) => void fehler.push(t.join(" "));
  knopf("fehlergrenze-notsicherung")();
  await schlafen(1);
  console.error = vorher;
  assert.equal(stand(), F.FEHLERGRENZE_TEXT.gescheitert);
  assert.ok(fehler.some((z) => z.includes("Notsicherung gescheitert") && z.includes("Platte voll")));
  // Neu laden: erst noch eine Notsicherung, dann neu laden
  antwort = true;
  g.state.sicherung = "offen";
  const zuvor = gesichert;
  knopf("fehlergrenze-neu-laden")();
  assert.equal(stand(), F.FEHLERGRENZE_TEXT.laeuft);
  assert.equal(geladen, 0, "nicht vor der Notsicherung");
  await warte(() => geladen === 1, "neu geladen");
  assert.equal(gesichert, zuvor + 1);
});

await test("Fehlergrenze übernimmt das Schließen: die Nachfrage der Oberfläche fehlt jetzt – der Hauptprozess fragt, die Ersatzansicht sichert (höchstens bis zur Frist) und bestätigt; „Beenden“ ebenso – erst die Notsicherung, dann über den Hauptprozess", async () => {
  // Brücke wie preload.cjs: beiSchliessenAnfrage ersetzt den Hörer der Oberfläche (removeAllListeners)
  const fang: { anfrage: (() => void) | null; freigeben: (() => void) | null } = { anfrage: null, freigeben: null };
  let bestaetigt = 0;
  const fenster: string[] = [];
  glob.window = { formwerk: { beiSchliessenAnfrage: (f: () => void) => void (fang.anfrage = f), schliessenBestaetigt: () => void bestaetigt++, fenster: (a: string) => void fenster.push(a), protokollOeffnen: async () => "/x/formwerk.log" } };
  const vorher = console.error;
  console.error = () => {};
  try {
    let gesichert = 0;
    let haengt = false;
    const g = new F.Fehlergrenze({
      notsicherung: () => (gesichert++, haengt ? new Promise<boolean>(() => {}) : new Promise<boolean>((ok) => (fang.freigeben = () => ok(true)))),
      neuLaden: () => {},
      fristMs: 60,
    });
    g.state = { kaputt: false, sicherung: "offen" };
    g.setState = ((s: Partial<typeof g.state>) => void Object.assign(g.state, s)) as typeof g.setState;
    P.gespeicherterZustand.value = null;
    Z.laden(szeneMit(ebene("e1", "Ebene 1"))); // ungespeichert: darum fragt der Hauptprozess
    g.componentDidCatch(new Error("Zeichnen kaputt (Probe)"));
    assert.ok(fang.anfrage, "das Schließen gehört jetzt der Ersatzansicht");
    const vorhin = fang.anfrage;
    g.componentDidCatch(new Error("noch einer"));
    assert.equal(fang.anfrage, vorhin, "nur einmal angemeldet");
    // Der Hauptprozess fragt: erst sichern, dann bestätigen
    fang.anfrage!();
    assert.equal(gesichert, 1);
    assert.equal(bestaetigt, 0, "nicht vor der Notsicherung");
    fang.anfrage!(); // noch einmal gefragt, während sie läuft: dieselbe Sicherung
    assert.equal(gesichert, 1);
    fang.freigeben!();
    await warte(() => bestaetigt === 2, "bestätigt");
    assert.equal(g.state.sicherung, "gesichert");
    // Hängt die Sicherung (die Berechnung antwortet nicht), schließt das Fenster nach der Frist trotzdem
    haengt = true;
    fang.anfrage!();
    await schlafen(20);
    assert.equal(bestaetigt, 2);
    await warte(() => bestaetigt === 3, "nach der Frist bestätigt");
    // In der Desktop-App: Protokoll öffnen und Beenden (✕ des Kopfs fehlt mit der Oberfläche) – Beenden wie das
    // Schließen: erst die Notsicherung (höchstens bis zur Frist), dann bestätigt; nie gleich zu
    const knopf = (id: string) => elemente(g.render()).find((e) => e.props["data-testid"] === id);
    assert.ok(knopf("fehlergrenze-protokoll"));
    (knopf("fehlergrenze-beenden")!.props.onClick as () => void)();
    await schlafen(10);
    assert.equal(bestaetigt, 3, "nicht gleich: erst die Notsicherung (die hängende von eben), höchstens bis zur Frist");
    await warte(() => bestaetigt === 4, "nach der Frist bestätigt");
    assert.deepEqual(fenster, [], "nie am Hauptprozess vorbei zu");
    assert.deepEqual(fachwoerterIn(String(knopf("fehlergrenze-beenden")!.props.title)), []);
    assert.deepEqual(fachwoerterIn(String(knopf("fehlergrenze-neu-laden")!.props.title)), []);
  } finally {
    console.error = vorher;
    ohneBruecke();
  }
  // Im Browser: weder Protokoll noch Beenden
  const b = new F.Fehlergrenze({});
  b.state = { kaputt: true, sicherung: "offen" };
  const ids = elemente(b.render()).map((e) => e.props["data-testid"]);
  assert.ok(!ids.includes("fehlergrenze-beenden") && !ids.includes("fehlergrenze-protokoll"), ids.join(", "));
});

await test("Kern passt nicht zu den Quellen (Start aus dem Quellbaum): Meldung beim Start und Hinweis unter Hilfe → Über; ohne Hinweis nichts davon", async () => {
  frisch();
  kernHinweis.value = null;
  mitBruecke();
  beobachten("nativ");
  const text = "Der native Kern passt nicht zu den Quellen (gebaut aus aaaaaaaaaaaa, Quellen bbbbbbbbbbbb).";
  const ueber = () => {
    ueberOffen.value = true;
    const h = render(<UeberFenster />);
    ueberOffen.value = false;
    return h;
  };
  // Gegenprobe: Zustand ohne Hinweis (passender Kern, gepacktes Programm) – keine Meldung, kein Eintrag im Über-Fenster
  posten({ formwerkKern: "zustand", zustand: "bereit", generation: 1, fehlstarts: 0 });
  assert.equal(meldungNun(), null);
  assert.equal(kernHinweis.value, null);
  assert.ok(!ueber().includes("ueber-kern-hinweis"));
  // Mit Hinweis: Warnung, die den Text der Prüfung trägt, und der Eintrag im Über-Fenster
  posten({ formwerkKern: "zustand", zustand: "bereit", generation: 1, fehlstarts: 0, hinweis: text });
  assert.deepEqual(meldungNun(), { text: `Achtung: ${text}`, art: "warnung" });
  assert.equal(kernHinweis.value, text);
  assert.equal(lage().art, "bereit", "die Lage der Berechnung bleibt, wie der Zustand sie nennt");
  const h = ueber();
  assert.ok(h.includes("ueber-kern-hinweis"), h);
  assert.ok(sichtbarerText(h).includes(text), sichtbarerText(h));
  // Jeder weitere Zustand trägt ihn wieder: die Meldung kommt nur einmal, der Eintrag bleibt
  R.meldung.value = null;
  posten({ formwerkKern: "zustand", zustand: "startet", generation: 2, fehlstarts: 0, hinweis: text });
  assert.equal(meldungNun(), null, "nicht bei jedem Zustand erneut melden");
  assert.ok(ueber().includes("ueber-kern-hinweis"));
  // Nur Nachrichten der eigenen Seite zählen
  kernHinweis.value = null;
  posten({ formwerkKern: "zustand", zustand: "bereit", hinweis: "fremd" }, { origin: "app://zelle-vase" });
  assert.equal(kernHinweis.value, null);
  stopp!();
  stopp = null;
});

await test("Ohne Chromium-Sandbox gestartet (preload.cjs: formwerkOhneSandbox): Hilfe → Über sagt es und was hilft; mit Sandbox kein Eintrag", async () => {
  frisch();
  const ueber = () => {
    ueberOffen.value = true;
    const h = render(<UeberFenster />);
    ueberOffen.value = false;
    return h;
  };
  mitBruecke();
  assert.ok(!ueber().includes("ueber-sandbox"), "mit Sandbox kein Eintrag");
  glob.window = { formwerk: bruecke, formwerkOhneSandbox: true };
  const h = ueber();
  assert.ok(h.includes('data-testid="ueber-sandbox"'), h);
  const t = sichtbarerText(h);
  assert.ok(t.includes("Sandbox aus"), t);
  assert.ok(t.includes("ohne Chromium-Sandbox"), t);
  assert.ok(/Nutzer-Namensräume/.test(t), "nennt, was hilft");
  mitBruecke();
});

await test("Über Formwerk: ruhige Zeile „Formwerk ist kostenlos.“ mit Quellcode und Fehler melden (keine Spendenlinks) – nur https, sicher in neuem Fenster", async () => {
  frisch();
  mitBruecke();
  ueberOffen.value = true;
  const h = render(<UeberFenster />);
  ueberOffen.value = false;
  assert.ok(h.includes('data-testid="ueber-links"'), h);
  const t = sichtbarerText(h);
  assert.ok(t.includes("Formwerk ist kostenlos."), t);
  for (const [name, url] of [
    ["Quellcode", "https://github.com/LouisBunt/formwerk"],
    ["Fehler melden", "https://github.com/LouisBunt/formwerk/issues/new/choose"],
  ]) {
    assert.ok(t.includes(name), `${name}: ${t}`);
    assert.ok(h.includes(`href="${url}"`), `${url}: ${h}`);
  }
  for (const a of h.match(/<a [^>]*ueber-link-[^>]*>/g) ?? []) {
    assert.ok(/href="https:\/\//.test(a) && /target="_blank"/.test(a) && /rel="noopener noreferrer"/.test(a), a);
  }
  assert.equal((h.match(/ueber-link-\d/g) ?? []).length, 2);
  assert.ok(!/sponsors|Unterstützen|patreon/i.test(h), "kein Spendenlink");
});

await test("Meldung des Kern-Hosts „kann nicht schreiben“ (kommt mit einem Zustand, je Störung einmal): volle Platte nennt den fehlenden Platz und sagt, was zu tun ist; andere Gründe nennen den Grund; fehlt nur der Absturz-Bericht, heißt es „rechnet weiter“; Unbekanntes und Nachrichten fremder Rahmen zeigen nichts – alles ohne Fachwort", async () => {
  frisch();
  mitBruecke();
  beobachten("nativ");
  const zustand = { formwerkKern: "zustand", zustand: "bereit", generation: 1, fehlstarts: 0 };
  const voll = "kein Platz mehr auf dem Datenträger (ENOSPC)";
  const platteVoll = "Auf dem Datenträger ist kein Platz mehr – Formwerk kann neue Teile nicht mehr gegen einen Absturz sichern. Bitte Platz schaffen und dann speichern.";
  const texte: string[] = [];
  const nach = (meldung: unknown, o: { source?: unknown; origin?: string } = {}) => {
    R.meldung.value = null;
    posten({ ...zustand, meldung }, o);
    const m = meldungNun();
    if (m) texte.push(m.text);
    return m;
  };
  assert.deepEqual(nach({ art: "sicherung", code: "ENOSPC", grund: voll }), { text: platteVoll, art: "warnung" });
  assert.deepEqual(nach({ art: "sicherung", code: "EDQUOT", grund: "das Speicherkontingent ist erschöpft (EDQUOT)" }), { text: platteVoll, art: "warnung" });
  assert.deepEqual(nach({ art: "sicherung", code: "EISDIR", grund: "unter diesem Namen liegt ein Ordner (EISDIR)" }), { text: "Die Absturz-Sicherung lässt sich nicht schreiben (unter diesem Namen liegt ein Ordner (EISDIR)) – neue Teile kämen nach einem Absturz nicht zurück. Bitte speichern.", art: "warnung" });
  assert.deepEqual(nach({ art: "diagnose", code: "ENOSPC", grund: voll }), { text: `Formwerk rechnet weiter, kann einen Absturz aber nicht aufzeichnen: ${voll}.`, art: "warnung" });
  assert.equal(lage().art, "bereit", "die Lage der Berechnung bleibt, wie der Zustand sie nennt");
  assert.equal(nach({ art: "unbekannt", code: "ENOSPC", grund: voll }), null, "unbekannte Art");
  assert.equal(nach("Text statt Meldung"), null);
  assert.equal(nach({ art: "sicherung", code: "ENOSPC", grund: voll }, { source: {} }), null, "fremde Quelle");
  assert.equal(nach({ art: "sicherung", code: "ENOSPC", grund: voll }, { origin: "app://zelle-vase" }), null, "fremder Rahmen");
  R.meldung.value = null;
  posten(zustand);
  assert.equal(meldungNun(), null, "ein Zustand ohne Meldung zeigt eine");
  assert.equal(texte.length, 4);
  for (const t of texte) assert.deepEqual(fachwoerterIn(t).map((f) => f.treffer), [], `Fachwort in „${t}“`);
  stopp!();
  stopp = null;
});

await test("Notsicherung: der vorhandene Autosave-Weg (projekt.ts autosaveJetzt) schreibt den Stand in die Sitzungsablage – ein laufender Befehl wird vorher abgebrochen", async () => {
  frisch();
  mitBruecke();
  Z.kernBereit.value = true;
  P.gespeicherterZustand.value = null;
  Z.laden(szeneMit(ebene("e1", "Notfall-Ebene")));
  P.projektName.value = "Notfall";
  // ein Befehl, der läuft, bis er abgebrochen wird
  Reg.befehlAnmelden({ id: "test.laeuft", name: "Läuft", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Probe" });
  Reg.ausfuehrungSetzen("test.laeuft", (k) => new Promise((_, nein) => k.signal.addEventListener("abort", () => nein(k.signal.reason), { once: true })));
  void R.starten("test.laeuft");
  await warte(() => R.aktiv.value?.id === "test.laeuft", "Befehl läuft");
  geschrieben.length = 0;
  assert.equal(await F.notsicherungSpeichern(), true);
  assert.equal(R.aktiv.value, null, "abgebrochen");
  assert.equal(geschrieben.length, 1);
  assert.equal(JSON.parse(geschrieben[0].info).name, "Notfall");
  assert.deepEqual([...(await P.projektLesen(geschrieben[0].daten, { verlauf: false })).objekte.values()].map((o) => o.name), ["Notfall-Ebene"]);
});

console.log(`kernband-ui-test: ${n}/${n} grün`);
process.exit(0);
