// Willkommensschritt beim allerersten Start ohne Browser: das Fenster (SSR), das Lesen eines frischen bzw. vorhandenen
// Speichers, beide Wahlen („Ich bin neu“ → Geführt und Maus „Einfach“; „Ich kenne CAD“ → Werkstatt unverändert), wann er
// beim Start kommt (im Testmodus nur mit Schalter), die Bedienung mit Tasten und Maus in einem kleinen Nachbau des DOM
// (Fokus anfangs auf „Ich bin neu“, Tab wechselt, Enter bleibt beim Knopf, Esc und Klick daneben tun nichts), die
// Plugin-Meldung nur bei „Ich kenne CAD“, das Ende der Einführung und dass seine Texte ohne Fachwort auskommen.
// Aufruf aus formwerk/ (wie test:rahmen-ui):
//   vite build --ssr scripts/willkommen-ui-test.tsx --outDir .ui-test/willkommen --emptyOutDir && node .ui-test/willkommen/willkommen-ui-test.js

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { render } from "preact-render-to-string";
import { render as einhaengen } from "preact";

// Einstellungen lesen localStorage schon beim Laden. Ein Kindprozess bekommt seinen Speicherstand über die Umgebung
// (FW_SPEICHER: JSON-Text unter „formwerk.einstellungen“, leer = nichts gespeichert) und meldet nur, was er gelesen hat.
const speicher = new Map<string, string>();
const kind = process.env.FW_SPEICHER;
if (kind !== undefined && kind !== "") speicher.set("formwerk.einstellungen", kind);
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v), removeItem: (k: string) => void speicher.delete(k) } });
Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null, activeElement: null } });

if (kind !== undefined) {
  const E = await import("../src/zustand/einstellungen.ts");
  console.log(JSON.stringify({ willkommen: E.einstellungen.peek().willkommen, maus: E.einstellungen.peek().maus }));
  process.exit(0);
}

const S = await import("../src/daten/schema.ts");
const T = await import("../src/befehle/tasten.ts");
const E = await import("../src/zustand/einstellungen.ts");
const H = await import("../src/app/hilfe/zustand.ts");
const A = await import("../src/app/ui/anordnung.ts");
const W = await import("../src/app/ui/Willkommen.tsx");
const U = await import("../src/app/hilfe/uebung.ts");
const { meldung } = await import("../src/befehle/rahmen.ts");
const { pluginPlattform } = await import("../src/plattform.ts");
const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
const { rahmenModal } = await import("../src/app/tastatur.ts");

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
// Frischer Nutzerordner: was ein leerer Speicher ergibt
const frisch = () => {
  E.einstellungen.value = S.einstellungenLesen(null);
  H.willkommenOffen.value = false;
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ");

await test("Fenster: nur, solange willkommenOffen gilt – Titel, beide Knöpfe, Hinweis auf die Einstellungen", () => {
  frisch();
  assert.equal(render(<W.WillkommenFenster />), "", "zu: nichts");
  H.willkommenOffen.value = true;
  const html = render(<W.WillkommenFenster />);
  assert.ok(html.includes('data-testid="willkommen"'), html);
  assert.ok(html.includes('aria-modal="true"'));
  assert.ok(html.includes("Willkommen bei Formwerk"));
  assert.ok(html.includes('data-testid="willkommen-neu"') && html.includes("Ich bin neu"));
  assert.ok(html.includes('data-testid="willkommen-cad"') && html.includes("Ich kenne CAD"));
  assert.ok(html.includes("Einstellungen → Aussehen &amp; Bedienung") || html.includes("Einstellungen → Aussehen & Bedienung"));
  assert.ok(html.includes("Einstellungen → Plugins"));
  assert.ok(rahmenModal(), "modal: hinter dem Fenster wirkt keine Taste");
  H.willkommenOffen.value = false;
  assert.ok(!rahmenModal());
});

await test("Lesen beim Start: leerer Speicher = frischer Nutzer (an); vorhandene Einstellungen und kaputter Speicher = bestehender Nutzer (aus)", () => {
  const lesen = (roh: string) => {
    const p = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, FW_SPEICHER: roh }, encoding: "utf8", timeout: 60_000 });
    assert.equal(p.status, 0, p.stderr);
    return (JSON.parse(p.stdout.trim().split("\n").pop()!) as { willkommen: boolean }).willkommen;
  };
  assert.equal(lesen(""), true, "nichts gespeichert");
  assert.equal(lesen('{"version":2}'), false, "nach dem Update");
  assert.equal(lesen("{}"), false);
  assert.equal(lesen("{kaputt"), false, "kaputter Speicher");
  assert.equal(lesen('{"version":2,"willkommen":true}'), true, "Absturz vor der Wahl: er kommt wieder");
  // gespeichert, aber kein Objekt oder ein kaputtes Feld: auch das ist ein bestehender Nutzer
  for (const roh of ["null", '"text"', "42", "true", "[]", '{"willkommen":"ja"}', '{"version":2,"willkommen":null}']) assert.equal(lesen(roh), false, roh);
});

await test("Lesen beim Start: ohne Versionsfeld wird „plasticity“ zu „formwerk“ (kein Willkommen), ab Stand 2 bleibt es; ein kaputter Wert fällt einzeln zurück", () => {
  const lesen = (roh: string) => {
    const p = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, FW_SPEICHER: roh }, encoding: "utf8", timeout: 60_000 });
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout.trim().split("\n").pop()!) as { willkommen: boolean; maus: string };
  };
  assert.deepEqual(lesen('{"maus":"plasticity"}'), { willkommen: false, maus: "formwerk" }, "ohne Versionsfeld");
  assert.deepEqual(lesen('{"version":1,"maus":"plasticity"}'), { willkommen: false, maus: "formwerk" });
  assert.deepEqual(lesen('{"version":2,"maus":"plasticity"}'), { willkommen: false, maus: "plasticity" }, "bewusst gewählt");
  assert.deepEqual(lesen('{"maus":"blender"}'), { willkommen: false, maus: "blender" });
  assert.deepEqual(lesen('{"version":2,"maus":"trackball"}'), { willkommen: false, maus: "formwerk" }, "unbekannte Maus: Vorgabe");
  assert.deepEqual(lesen('{"version":2,"maus":"einfach","willkommen":false}'), { willkommen: false, maus: "einfach" });
  assert.deepEqual(lesen("{kaputt"), { willkommen: false, maus: "formwerk" }, "kaputter Speicher: bestehender Nutzer mit den Vorgaben");
  assert.deepEqual(lesen(""), { willkommen: true, maus: "formwerk" }, "leer: frischer Nutzer");
});

await test("„Ich bin neu“: Anordnung Geführt, Maus „Einfach“, Einführung und Willkommensschritt aus (ohne Regal)", async () => {
  frisch();
  assert.equal(pluginPlattform.regal, null);
  H.willkommenOffen.value = true;
  U.uebungBeenden();
  await W.willkommenWaehlen("neu");
  assert.equal(A.anordnungAktiv.value, "gefuehrt");
  assert.equal(E.einstellungen.value.maus, "einfach");
  assert.equal(U.uebungStand.value, 0, "die Übung beginnt bei Schritt 1");
  U.uebungBeenden();
  assert.equal(E.einstellungen.value.willkommen, false);
  assert.equal(E.einstellungen.value.einfuehrung, false);
  assert.equal(H.willkommenOffen.value, false);
});

await test("„Ich kenne CAD“ (Werkstatt-Schutz): Anordnung Werkstatt, Maus „Formwerk“, Tasten wie vorgegeben (Leertaste sucht)", async () => {
  frisch();
  H.willkommenOffen.value = true;
  const vorher = E.einstellungen.peek().oberflaeche;
  U.uebungBeenden();
  await W.willkommenWaehlen("cad");
  assert.equal(U.uebungStand.value, null, "keine Übung");
  assert.equal(A.anordnungAktiv.value, "werkstatt");
  assert.deepEqual(E.einstellungen.value.oberflaeche, vorher, "Oberfläche unverändert");
  assert.equal(E.einstellungen.value.maus, "formwerk");
  assert.deepEqual(E.einstellungen.value.tasten, []);
  assert.deepEqual(E.belegung.value, T.standardBelegung());
  assert.ok(E.belegung.value.some((b) => b.taste === "Leertaste" && b.befehl === "befehle.suchen"), "Leertaste öffnet die Befehlssuche");
  assert.equal(E.einstellungen.value.willkommen, false);
  assert.equal(E.einstellungen.value.einfuehrung, false);
  assert.equal(H.willkommenOffen.value, false);
});

// Ein Plugin-Regal wie in der Desktop-App, das ein mitgeliefertes, schon aktives Plugin anbietet
async function mitRegal(f: () => Promise<void>) {
  const antwort = (wert: unknown) => async () => ({ ok: true, wert });
  const regal = new Proxy({ pluginErstwahl: antwort([{ id: "probe", name: "Probe", aktiv: true }]), pluginsListe: antwort([]), pluginsOrdner: antwort("") } as Record<string, unknown>, {
    get: (z, k) => (typeof k === "string" ? (z[k] ?? antwort(undefined)) : undefined),
  });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { formwerk: regal } });
  try {
    await f();
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
}

await test("Plugins: „Ich kenne CAD“ sagt, welche an sind; „Ich bin neu“ schaltet sie still an (keine Meldung über der Übung)", async () => {
  const { erstwahl } = await import("../src/plugins/regal.ts");
  for (const wahl of ["cad", "neu"] as const) {
    frisch();
    erstwahl.value = null;
    meldung.value = null;
    await mitRegal(() => W.willkommenWaehlen(wahl));
    const m = meldung.peek() as { text: string } | null;
    if (wahl === "cad") assert.match(m?.text ?? "", /Probe an – änderbar unter Einstellungen → Plugins/, wahl);
    else assert.equal(m, null, wahl);
  }
  U.uebungBeenden();
});

// Kleiner Nachbau des DOM für preact: genug für Knöpfe, Fokus und Ereignisse – Effekte laufen hier wirklich
type Hoerer = (e: object) => void;
class Knoten {
  childNodes: Knoten[] = [];
  parentNode: Knoten | null = null;
  attributes: { name: string; value: string }[] = [];
  attr: Record<string, string> = {};
  hoerer: Record<string, Hoerer[]> = {};
  style = { setProperty: () => {}, cssText: "" };
  data = "";
  readonly localName: string;
  readonly nodeType: number;
  constructor(localName: string, nodeType = 1) {
    this.localName = localName;
    this.nodeType = nodeType;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): Knoten | null {
    const g = this.parentNode?.childNodes;
    return g ? (g[g.indexOf(this) + 1] ?? null) : null;
  }
  insertBefore(k: Knoten, vor: Knoten | null) {
    k.parentNode?.removeChild(k);
    const i = vor ? this.childNodes.indexOf(vor) : -1;
    if (i < 0) this.childNodes.push(k);
    else this.childNodes.splice(i, 0, k);
    k.parentNode = this;
    return k;
  }
  appendChild(k: Knoten) {
    return this.insertBefore(k, null);
  }
  removeChild(k: Knoten) {
    this.childNodes = this.childNodes.filter((x) => x !== k);
    k.parentNode = null;
    return k;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  setAttribute(n: string, v: unknown) {
    this.attr[n] = String(v);
  }
  removeAttribute(n: string) {
    delete this.attr[n];
  }
  addEventListener(t: string, f: Hoerer) {
    (this.hoerer[t] ??= []).push(f);
  }
  removeEventListener(t: string, f: Hoerer) {
    this.hoerer[t] = (this.hoerer[t] ?? []).filter((x) => x !== f);
  }
  focus() {
    dom.activeElement = this;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.data : this.childNodes.map((k) => k.textContent).join("");
  }
  finden(testid: string): Knoten | null {
    if (this.attr["data-testid"] === testid) return this;
    for (const k of this.childNodes) {
      const f = k.finden(testid);
      if (f) return f;
    }
    return null;
  }
}
const dom = {
  activeElement: null as Knoten | null,
  createElementNS: (_ns: string, name: string) => new Knoten(name),
  createTextNode: (text: string) => Object.assign(new Knoten("#text", 3), { data: text }),
  querySelectorAll: () => [],
  querySelector: () => null,
};
type Ereignis = { key?: string; shiftKey?: boolean; target?: Knoten; currentTarget?: Knoten; verhindert: boolean; gestoppt: boolean; preventDefault(): void; stopImmediatePropagation(): void };
const ereignis = (x: Partial<Ereignis>): Ereignis => ({ verhindert: false, gestoppt: false, preventDefault() { this.verhindert = true; }, stopImmediatePropagation() { this.gestoppt = true; }, ...x });
async function mitFenster(f: (o: { taste: (key: string, shiftKey?: boolean) => Ereignis; knopf: (id: string) => Knoten; wurzel: Knoten }) => void) {
  const fensterHoerer: Hoerer[] = [];
  const alt = globalThis.document;
  Object.defineProperty(globalThis, "document", { configurable: true, value: dom });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { addEventListener: (t: string, h: Hoerer) => t === "keydown" && fensterHoerer.push(h), removeEventListener: (_t: string, h: Hoerer) => fensterHoerer.splice(fensterHoerer.indexOf(h), 1) } });
  const wurzel = new Knoten("div");
  try {
    frisch();
    H.willkommenOffen.value = true;
    einhaengen(<W.WillkommenFenster />, wurzel as unknown as Element);
    const taste = (key: string, shiftKey = false) => {
      const e = ereignis({ key, shiftKey, target: dom.activeElement ?? undefined });
      for (const h of [...fensterHoerer]) h(e);
      return e;
    };
    const knopf = (id: string) => wurzel.finden(id)!;
    f({ taste, knopf, wurzel });
  } finally {
    einhaengen(null, wurzel as unknown as Element);
    H.willkommenOffen.value = false;
    delete (globalThis as { window?: unknown }).window;
    Object.defineProperty(globalThis, "document", { configurable: true, value: alt });
  }
}

await test("Tasten und Maus im echten Fenster: Fokus auf „Ich bin neu“, Tab wechselt, Enter bleibt beim Knopf, Esc und Klick daneben tun nichts", async () => {
  await mitFenster(({ taste, knopf, wurzel }) => {
    const neu = knopf("willkommen-neu"), cad = knopf("willkommen-cad");
    assert.ok(neu && cad, "beide Knöpfe gezeichnet");
    assert.equal(dom.activeElement, neu, "anfangs „Ich bin neu“");
    let e = taste("Tab");
    assert.equal(dom.activeElement, cad);
    assert.ok(e.verhindert && e.gestoppt, "Tab bleibt im Fenster");
    taste("Tab");
    assert.equal(dom.activeElement, neu, "Tab läuft im Kreis");
    taste("Tab", true);
    assert.equal(dom.activeElement, cad, "Umschalt+Tab");
    // Enter gehört dem Knopf mit dem Fokus (der Browser klickt ihn) – nicht verhindern
    e = taste("Enter");
    assert.ok(!e.verhindert && !e.gestoppt, "Enter wird nicht abgefangen");
    // Esc: nichts, und auch nicht an Befehle dahinter
    e = taste("Escape");
    assert.ok(e.verhindert && e.gestoppt);
    assert.equal(H.willkommenOffen.value, true, "Esc schließt nicht");
    // andere Tasten (z. B. die Leertaste der Suche) bleiben unberührt
    e = taste("a");
    assert.ok(!e.verhindert && !e.gestoppt);
    // Klick daneben: der Fokus bleibt; ein Klick im Dialog nicht
    const hinter = wurzel.childNodes[0];
    const daneben = ereignis({ target: hinter, currentTarget: hinter });
    for (const h of hinter.hoerer.mousedown ?? []) h.call(hinter, Object.assign(daneben, { type: "mousedown" }));
    assert.ok(daneben.verhindert, "Klick daneben nimmt den Fokus nicht");
    const drinnen = ereignis({ target: neu, currentTarget: hinter });
    for (const h of hinter.hoerer.mousedown ?? []) h.call(hinter, Object.assign(drinnen, { type: "mousedown" }));
    assert.ok(!drinnen.verhindert, "Klick in den Dialog bleibt normal");
  });
});

await test("Nach der Wahl wird eine wartende Wiederherstellung angeboten (Startfenster), sonst nicht", async () => {
  const P = await import("../src/app/projekt.ts");
  const K = await import("../src/app/tastatur.ts");
  const warten = { info: { name: "Sitzung", pfad: null, zeit: "2026-01-01T00:00:00Z", objekte: 2 }, daten: new Uint8Array() } as never;
  for (const wahl of ["neu", "cad"] as const) {
    frisch();
    K.startfensterOffen.value = null;
    P.wiederherstellung.value = null;
    H.willkommenOffen.value = true;
    await W.willkommenWaehlen(wahl);
    assert.equal(K.startfensterOffen.value, null, `${wahl}: nichts wartet, kein Startfenster`);
    frisch();
    P.wiederherstellung.value = warten;
    H.willkommenOffen.value = true;
    assert.equal(K.startfensterOffen.value, null);
    await W.willkommenWaehlen(wahl);
    assert.equal(K.startfensterOffen.value, "start", `${wahl}: die Wiederherstellung wird nach der Wahl angeboten`);
  }
  K.startfensterOffen.value = null;
  P.wiederherstellung.value = null;
});

await test("Fernsteuerung: der Willkommensschritt weicht, sobald ein Client arbeitet – ohne Wahl, ohne Übung, Einstellungen unberührt", async () => {
  const F = await import("../src/fern/verteiler.ts");
  const R = await import("../src/befehle/rahmen.ts");
  const stopp = W.willkommenWeichtFernsteuerung();
  try {
    frisch();
    H.willkommenOffen.value = true;
    const vorher = E.einstellungen.peek();
    R.aktiv.value = { id: "koerper.quader", name: "Quader", quelle: "nutzer" };
    assert.equal(H.willkommenOffen.value, true, "ein Befehl des Nutzers (Quelle „nutzer“) lässt das Fenster stehen");
    R.aktiv.value = null;
    F.fernBelegt.value = { client: "Claude", methode: "befehl.ausfuehren" };
    assert.equal(H.willkommenOffen.value, false, "ein Client ändert etwas: das Fenster weicht");
    assert.equal(E.einstellungen.value, vorher, "keine Wahl getroffen: nichts gespeichert");
    assert.equal(E.einstellungen.value.willkommen, true, "beim nächsten Start fragt er noch einmal");
    assert.equal(A.anordnungAktiv.value, "werkstatt");
    F.fernBelegt.value = null;
    H.willkommenOffen.value = true;
    R.aktiv.value = { id: "koerper.quader", name: "Quader", quelle: "fern" };
    assert.equal(H.willkommenOffen.value, false, "auch ein offener Fernbefehl lässt ihn weichen");
  } finally {
    stopp();
    (await import("../src/fern/verteiler.ts")).fernBelegt.value = null;
    (await import("../src/befehle/rahmen.ts")).aktiv.value = null;
    H.willkommenOffen.value = false;
  }
});

await test("Beim Start: nur solange die Einstellung an ist; im Testmodus nur mit dem Schalter", () => {
  frisch();
  assert.equal(H.willkommenBeimStart(true, false), false, "Testmodus ohne Schalter");
  assert.equal(H.willkommenBeimStart(true, true), true, "Testmodus mit Schalter");
  assert.equal(H.willkommenBeimStart(false, false), true, "normaler Start");
  E.einstellen("willkommen", false);
  assert.equal(H.willkommenBeimStart(true, false), false);
  assert.equal(H.willkommenBeimStart(true, true), false);
  assert.equal(H.willkommenBeimStart(false, false), false);
});

await test("Einführung: beim Start außerhalb des Tests, solange an; Beenden schaltet sie aus – ohne laufende Tour ändert es nichts", () => {
  frisch();
  E.einstellen("einfuehrung", true);
  assert.equal(H.einfuehrungBeimStart(false), true, "normaler Start mit Einführung an");
  H.tourSchritt.value = null;
  H.tourBeenden();
  assert.equal(E.einstellungen.value.einfuehrung, true, "keine Tour offen: nichts ändert sich");
  H.tourStarten();
  H.tourBeenden();
  assert.equal(H.tourSchritt.value, null);
  assert.equal(E.einstellungen.value.einfuehrung, false, "einmal beendet: nicht mehr beim Start");
  assert.equal(H.einfuehrungBeimStart(false), false);
});

await test("Texte ohne Fachwort", () => {
  frisch();
  H.willkommenOffen.value = true;
  const funde = fachwoerterIn(text(render(<W.WillkommenFenster />)));
  H.willkommenOffen.value = false;
  assert.deepEqual(funde, []);
});

console.log(`\n${n} Tests bestanden`);
