// Rauchtest der Oberfläche 2.0 ohne Browser: rendert Befehlsleiste, rechte Spalte und die ganze
// App2 per SSR zu HTML – mit Beispiel-Anforderungen wie bei der Bohrung (Gruppen in Leiste und Seite, kompakt,
// gesperrt, Info, Platzhalter, Ablehnung, Fernsteuerung) – und prüft, was davon im HTML steht.
// Dazu Titelleiste (Rückgängig im Fernbetrieb), Fern-Anzeige der Statusleiste und app2.css (gesperrte Chips).
// Panel: Felder der Leiste nach Art (Zahl, erstes Textfeld, Regler/Schalter/Datei), Regler-Panel mit
// Abschnitten, Seitenfeldern aller Arten und Herkunft, Antworten ohne Enter (sofort bzw. vorgemerkt, während der Befehl
// rechnet), OK danach, Ablehnung, Fernbetrieb, Tasten-Konflikte der Panel-Tasten mit der Belegung.
// Aufruf aus formwerk/ (wie test:ui; der Ausgabeordner braucht node_modules darüber, z. B. .ui-test/ im Projekt):
//   vite build --ssr scripts/oberflaeche2-test.tsx --outDir .ui-test/oberflaeche2 --emptyOutDir && node .ui-test/oberflaeche2/oberflaeche2-test.js

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render } from "preact-render-to-string";
import type { Anforderung, Antwort, Feld, Kontext } from "../src/befehle/rahmen.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { SzObjekt, Zustand } from "../src/szene/szene.ts";

// Einstellungen lesen localStorage schon beim Laden – ein Speicher statt der Node-Warnung. Darum werden die
// Module erst danach geladen.
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const R = await import("../src/befehle/rahmen.ts");
const { befehlAnmelden, alleBefehle, befehl } = await import("../src/befehle/register.ts");
const { kontextWerkzeuge } = await import("../src/befehle/kontext.ts");
const { offeneListe } = await import("../src/app/tastatur.ts");
const { Befehlsleiste, tasteAnzeige, Titelleiste } = await import("../src/app/ui/Kopf.tsx");
const { feldSchluessel } = R;
const { RechteSpalte } = await import("../src/app/ui/Seiten.tsx");
const P = await import("../src/app/ui/ReglerPanel.tsx");
const { STANDARD, nachschlagen, normieren } = await import("../src/befehle/tasten.ts");
const { App2, FernStatus } = await import("../src/app/ui/App2.tsx");
const { kannVor, kannZurueck, zustand } = await import("../src/app/zustand.ts");
const { fernBelegt, fernClients, fernOffen, fernSteuert } = await import("../src/fern/verteiler.ts");
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => zustand.peek() as Zustand, uebernehmen: () => {} });

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  if (R.aktiv.value) {
    R.abbrechen("test");
    await R.naechsteAnforderung(); // bis zum Ende (null)
  }
  offeneListe.value = null;
  n++;
  console.log(`✓ ${name}`);
};
const schlaf = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const leiste = () => render(<Befehlsleiste />);
const spalte = () => render(<RechteSpalte />);
// Ein Element samt Attributen über seine data-testid (der Rest bis zum Ende des Start-Tags)
const element = (html: string, id: string) => html.match(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const teil = (html: string, id: string) => {
  const i = html.indexOf(`data-testid="${id}"`);
  return i < 0 ? "" : html.slice(i + 13, i + 4000); // ab der Id selbst
};

// ── Beispiel-Anforderung: so wird die Bohrung fragen ──────────────────────
const bohrung = (o: { groesse?: string; typ?: string; tiefe?: number } = {}): Omit<Anforderung, "beantworten"> => ({
  hinweis: "Stelle auf einem Körper anklicken – Enter übernimmt",
  punkt: true,
  fertigErlaubt: true,
  fang: ["Zentrum"],
  felder: [{ name: "Tiefe", einheit: "mm", platzhalter: "durch", ...(o.tiefe !== undefined && { wert: o.tiefe }) }],
  info: [
    { name: "Bohrung", wert: "Ø 3,6 (ISO 273 mittel 3,4 + 0,2 Druck)" },
    { name: "Senkung", wert: "Ø 7,1 × 90° (ISO 10642)" },
    { wert: "M2,5 als Einschmelzmutter: Herstellerwert ruthex" },
  ],
  gruppen: [
    {
      id: "groesse",
      name: "Größe",
      taste: "g",
      optionen: ["M2", "M2,5", "M3", "M4"].map((w) => ({ wert: w, name: w, an: w === (o.groesse ?? "M3"), ...(w === "M2" && { gesperrt: true, hinweis: "Mit 1,0-mm-Düse nicht maßhaltig" }) })),
    },
    {
      id: "typ",
      name: "Typ",
      taste: "t",
      kompakt: true,
      optionen: [
        { wert: "durchgang", name: "Durchgang", an: (o.typ ?? "senkkopf") === "durchgang" },
        { wert: "senkkopf", name: "Senkkopf", an: (o.typ ?? "senkkopf") === "senkkopf", hinweis: "ISO 10642" },
        { wert: "linsenkopf", name: "Linsenkopf", gesperrt: true, hinweis: "Herstellerwert, keine Norm" },
      ],
    },
    { id: "passung", name: "Passung", taste: "p", optionen: ["eng", "normal", "lose"].map((w) => ({ wert: w, name: w, an: w === "normal", hinweis: `ISO 273 ${w}` })) },
    { id: "ende", name: "Ende", taste: "d", ort: "seite", optionen: [{ wert: "wand", name: "Wand", an: true }, { wert: "alles", name: "alles" }] },
    { id: "tropfen", name: "Tropfen", taste: "o", ort: "seite", kompakt: true, optionen: ["auto", "an", "aus"].map((w) => ({ wert: w, name: w, an: w === "auto" })) },
  ],
  wahl: [{ wert: "zurueck", name: "Letztes entfernen", taste: "Rücktaste" }],
});

// Test-Befehl: stellt `frage`, bis Enter (fertig) kommt; nach einem Punkt rechnet er, bis `weiter()` kommt
let frage = bohrung();
const lauf: { k: Kontext | null; antworten: Antwort[] } = { k: null, antworten: [] }; // Kontext des laufenden Test-Befehls (für k.ablehnen) und was ankam
let weiter = () => {};
befehlAnmelden({
  id: "test.bohrung",
  name: "Bohrung",
  symbol: "⌀",
  gruppe: "koerper", typ: "werkzeug", kategorie: "bearbeiten",
  suchbegriffe: [],
  beschreibung: "Test",
  ausfuehren: async (k) => {
    lauf.k = k;
    for (;;) {
      const a = await k.frage(frage);
      lauf.antworten.push(a);
      if (a.art === "fertig") return;
      if (a.art === "punkt") await new Promise<void>((r) => (weiter = r));
    }
  },
});
const los = async (quelle?: "nutzer" | "fern") => {
  void R.starten("test.bohrung", { quelle });
  assert.ok(await R.naechsteAnforderung(), "keine Frage");
};

await test("Hilfsfunktionen: kbd-Text und Rücksetzschlüssel der Felder", () => {
  assert.equal(tasteAnzeige("Rücktaste"), "Rücktaste"); // nicht „RÜCKTASTE“
  assert.equal(tasteAnzeige("backspace"), "Rücktaste");
  assert.equal(tasteAnzeige("g"), "G");
  assert.equal(tasteAnzeige("Umschalt+g"), "⇧G");
  assert.equal(tasteAnzeige("Escape"), "Esc");
  const f: Anforderung = { ...bohrung(), beantworten() {} };
  const abgelehnt: Anforderung = { ...f, abgelehnt: { grund: "daneben" } };
  const durchgang: Anforderung = { ...bohrung({ typ: "durchgang" }), beantworten() {} };
  assert.equal(feldSchluessel(abgelehnt), feldSchluessel(f), "Ablehnung setzt die Felder zurück");
  assert.notEqual(feldSchluessel(durchgang), feldSchluessel(f), "Gruppenwahl setzt die Felder nicht zurück");
  // Neuer `wert` (Maus, Fern-Antwort) lässt Getipptes stehen; andere Feldart oder anderer Ort setzt zurück
  assert.equal(feldSchluessel({ ...f, felder: [{ ...f.felder[0], wert: 9 }] }), feldSchluessel(f));
  assert.notEqual(feldSchluessel({ ...f, felder: [{ ...f.felder[0], ort: "seite" }] }), feldSchluessel(f));
  assert.notEqual(feldSchluessel({ ...f, hinweis: "anders" }), feldSchluessel(f));
  assert.equal(feldSchluessel(null), "");
});

await test("Ohne Befehl: Suche und keine Gruppen", () => {
  const h = leiste();
  assert.ok(h.includes("⌕ Suche"));
  assert.ok(h.includes('data-testid="kontextleiste"'));
  assert.ok(!h.includes("gruppe-"));
  assert.ok(!spalte().includes("reiter-befehl"), "Befehls-Reiter ohne Befehl");
});

await test("Befehlsleiste: Gruppen, aktive Option, gesperrt mit Grund, kbd, Platzhalter, Info", async () => {
  frage = bohrung({ tiefe: 6 });
  await los();
  const h = leiste();
  for (const id of ["gruppe-groesse", "gruppe-typ", "gruppe-passung", "wahl-groesse-M3", "liste-typ", "feld-Tiefe", "info", "wahl-zurueck"]) assert.ok(h.includes(`data-testid="${id}"`), `${id} fehlt`);
  assert.match(element(h, "wahl-groesse-M3"), /class="chip an"/);
  assert.match(element(h, "wahl-groesse-M4"), /class="chip"/);
  const m2 = element(h, "wahl-groesse-M2");
  assert.match(m2, /gesperrt/);
  assert.match(m2, /aria-disabled="true"/);
  assert.match(m2, /title="Nicht wählbar: Mit 1,0-mm-Düse nicht maßhaltig"/);
  assert.doesNotMatch(m2, /\sdisabled/, "gesperrte Option muss klickbar bleiben (der Befehl sagt, warum nicht)");
  assert.match(teil(h, "gruppe-groesse"), /<kbd class="g-taste"[^>]*>G<\/kbd>/);
  assert.ok(h.includes("Rücktaste</kbd>") && !h.includes("RÜCKTASTE"), "Rücktaste nicht ausgeschrieben");
  assert.match(element(h, "feld-Tiefe"), /placeholder="durch"/);
  assert.match(element(h, "feld-Tiefe"), /value="6"/);
  assert.ok(teil(h, "info").includes("ISO 273 mittel"), "Info-Zeile fehlt");
  assert.match(element(h, "wahl-passung-eng"), /title="ISO 273 eng"/);
  // Seiten-Gruppen stehen nicht in der Leiste
  assert.ok(!h.includes("gruppe-ende") && !h.includes("gruppe-tropfen"), "Seiten-Gruppe in der Leiste");
  assert.ok(!h.includes("ferngesteuert") && !h.includes("abgelehnt"));
});

await test("Kompakte Gruppe: zu nur die gewählte Option ▾, offen die ganze Liste", async () => {
  frage = bohrung();
  await los();
  let h = leiste();
  const knopf = element(h, "liste-typ");
  assert.match(knopf, /aria-expanded="false"/);
  assert.match(teil(h, "liste-typ"), /^liste-typ"[^>]*>Senkkopf <span class="pfeil">▾/);
  assert.ok(!h.includes('role="listbox"') && !h.includes("wahl-typ-durchgang"));
  offeneListe.value = "typ";
  h = leiste();
  assert.match(element(h, "liste-typ"), /aria-expanded="true"/);
  assert.ok(h.includes('role="listbox"'));
  assert.match(element(h, "wahl-typ-senkkopf"), /a-zeile an/);
  assert.match(element(h, "wahl-typ-linsenkopf"), /title="Nicht wählbar: Herstellerwert, keine Norm"/);
});

await test("Tasten-Kennzeichen der Optionen haben einen Tooltip in Alltagssprache – als Chip und in der aufgeklappten Liste, auch bei gesperrten", async () => {
  const mitTaste = (wert: string, taste: string) => <T extends { wert: string }>(o: T): T => (o.wert === wert ? { ...o, taste } : o);
  const b = bohrung();
  frage = { ...b, gruppen: b.gruppen!.map((g) => (g.id === "groesse" ? { ...g, optionen: g.optionen.map(mitTaste("M3", "f")).map(mitTaste("M2", "w")) } : g.id === "typ" ? { ...g, optionen: g.optionen.map(mitTaste("durchgang", "j")).map(mitTaste("linsenkopf", "l")) } : g)) };
  await los();
  let h = leiste();
  // Chip: der Buchstabe steht groß da, der Tooltip sagt in Worten, was die Taste tut
  assert.match(teil(h, "wahl-groesse-M3"), /<kbd title="Taste F wählt „M3“">F<\/kbd>/);
  // gesperrte Option: der Tooltip sagt, dass es gerade nicht geht
  assert.match(teil(h, "wahl-groesse-M2"), /<kbd title="Taste W wählt „M2“ – geht gerade nicht">W<\/kbd>/);
  // benannte Taste ohne Buchstaben
  assert.match(teil(h, "wahl-zurueck"), /<kbd title="Taste Rücktaste wählt „Letztes entfernen“">Rücktaste<\/kbd>/);
  // aufgeklappte Liste
  offeneListe.value = "typ";
  h = leiste();
  assert.match(teil(h, "wahl-typ-durchgang"), /<kbd title="Taste J wählt „Durchgang“">J<\/kbd>/);
  assert.match(teil(h, "wahl-typ-linsenkopf"), /<kbd title="Taste L wählt „Linsenkopf“ – geht gerade nicht">L<\/kbd>/);
  // Gegenprobe: eine Option ohne Taste bekommt kein Kennzeichen
  assert.doesNotMatch(teil(h, "wahl-typ-senkkopf").split("</button>")[0], /<kbd/);
  offeneListe.value = null;
});

await test("Rechte Spalte: Reiter „Befehl“ mit Seiten-Gruppen und voller Info, bleibt beim Rechnen stehen", async () => {
  frage = bohrung();
  await los();
  let h = spalte();
  assert.match(element(h, "reiter-befehl"), /class="an"/);
  for (const id of ["befehl-panel", "gruppe-ende", "gruppe-tropfen", "wahl-ende-wand", "befehl-info"]) assert.ok(h.includes(`data-testid="${id}"`), `${id} fehlt`);
  assert.ok(!h.includes("gruppe-groesse"), "Leisten-Gruppe in der Spalte");
  assert.match(teil(h, "gruppe-ende"), /<kbd class="g-taste"[^>]*>D<\/kbd>/);
  const info = teil(h, "befehl-info");
  assert.ok(info.includes("<dt>Senkung</dt>") && info.includes("Ø 7,1 × 90° (ISO 10642)") && info.includes('class="frei"'), "Info unvollständig");
  // Zwischen zwei Fragen (Kern rechnet): Leiste „rechnet …“, Spalte bleibt mit gesperrten Knöpfen
  R.antworten({ art: "punkt", punkt: { p: [0, 0, 0] } });
  assert.equal(R.anforderung.value, null);
  assert.ok(leiste().includes("rechnet …"));
  h = spalte();
  assert.ok(h.includes("befehl-panel") && h.includes("befehl-panel wartet"), "Panel verschwindet beim Rechnen");
  // Optionen bleiben klickbar: der Klick wartet auf die nächste Frage (vorher ging er verloren)
  assert.doesNotMatch(element(h, "wahl-ende-alles"), /disabled/);
  assert.equal(P.wahlSenden("alles", "ende"), "wartet");
  assert.match(element(spalte(), "wahl-ende-alles"), /class="chip an"/, "vorgemerkte Option nicht als gewählt gezeigt");
  await schlaf(); // der Befehl hat die Antwort erst jetzt und wartet auf weiter()
  const vorher = lauf.antworten.length;
  weiter();
  await R.naechsteAnforderung();
  await schlaf(); // die vorgemerkte Wahl geht in einer Mikroaufgabe hinaus
  assert.deepEqual(lauf.antworten.slice(vorher), [{ art: "wahl", gruppe: "ende", wert: "alles" }]);
  assert.equal(P.panelStand.value.ausstehend.size, 0);
  await R.naechsteAnforderung(); // der Testbefehl fragt nach der Wahl gleich wieder
  assert.ok(!spalte().includes("befehl-panel wartet"));
});

await test("Ohne Seiten-Gruppen kein Befehls-Reiter; Info als Text", async () => {
  frage = { hinweis: "Höhe ziehen", punkt: true, fertigErlaubt: false, felder: [{ name: "Höhe", einheit: "mm", wert: 2.5 }], info: "Zeile eins\nZeile zwei" };
  await los();
  assert.ok(!spalte().includes("reiter-befehl"));
  const h = leiste();
  assert.match(element(h, "feld-Höhe"), /value="2,5"/);
  assert.ok(teil(h, "info").includes("Zeile eins") && teil(h, "info").includes("Zeile zwei"));
  assert.ok(!h.includes("placeholder="), "Platzhalter ohne Vorgabe");
});

await test("Ablehnung: roter Rand, Grund in Leiste und Spalte, Feldschlüssel bleibt", async () => {
  frage = bohrung();
  await los();
  const vorher = R.anforderung.value;
  lauf.k!.ablehnen("Kein Körper getroffen – auf eine Fläche klicken");
  const f = R.anforderung.value!;
  assert.notEqual(f, vorher);
  assert.equal(feldSchluessel(f), feldSchluessel(vorher));
  const h = leiste();
  assert.match(element(h, "befehlsleiste"), /class="befehlsleiste abgelehnt"/);
  assert.match(teil(h, "abgelehnt"), /^abgelehnt">✕ (<!-- -->)?Kein Körper getroffen/);
  assert.ok(h.includes('role="alert"'));
  const s = spalte();
  assert.ok(s.includes("p-abgelehnt") && s.includes("Kein Körper getroffen"));
  assert.match(teil(s, "reiter-befehl"), /class="badge">!/);
});

await test("Ferngesteuert: Hinweis, Knöpfe und OK gesperrt, Feld schreibgeschützt, Abbrechen bleibt", async () => {
  frage = bohrung();
  await los("fern");
  const h = leiste();
  assert.ok(h.includes('data-testid="ferngesteuert"') && h.includes("ferngesteuert"));
  assert.match(element(h, "befehlsleiste"), /befehlsleiste fern/);
  for (const id of ["wahl-groesse-M4", "wahl-zurueck", "liste-typ"]) assert.match(element(h, id), /disabled/, `${id} nicht gesperrt`);
  assert.match(element(h, "feld-Tiefe"), /readonly/i);
  assert.match(h, /<button class="ok"[^>]* disabled/);
  assert.doesNotMatch(h, /<button class="abbrechen"[^>]* disabled/);
  offeneListe.value = "typ"; // auch eine offene Liste bleibt zu
  assert.ok(!leiste().includes('role="listbox"'));
  assert.ok(spalte().includes("· ferngesteuert"));
  // Wer steuert: der Verteiler setzt fernSteuert für die ganze Dauer des Fernlaufs
  assert.doesNotMatch(leiste(), /ferngesteuert von/, "ohne fernSteuert kein Name");
  fernSteuert.value = { befehl: "test.bohrung", client: "claude-code" };
  try {
    assert.match(teil(leiste(), "ferngesteuert"), /⌁ ferngesteuert(<!-- -->)? von (<!-- -->)?claude-code/);
    assert.match(element(leiste(), "ferngesteuert"), /title="claude-code \(Terminal\/MCP\) bedient diesen Befehl\. Esc bricht ihn ab/);
    fernSteuert.value = { befehl: "anderer.befehl", client: "codex" }; // gehört zu einem anderen Lauf: kein Name
    assert.doesNotMatch(leiste(), /ferngesteuert von/);
  } finally {
    fernSteuert.value = null;
  }
});

await test("Ganze App2 rendert mit laufendem Bohrungs-Befehl", async () => {
  frage = bohrung();
  await los();
  const h = render(<App2 />);
  for (const t of ["FORMWERK", 'data-testid="befehlsleiste"', 'data-testid="gruppe-groesse"', 'data-testid="befehl-panel"', "Eigenschaften", "Raster 1 cm"]) assert.ok(h.includes(t), `${t} fehlt in App2`);
  // druckerfrei: kein Drucker mehr – rechts genau die Reiter Befehl und Eigenschaften, keine Druckerwahl
  for (const t of ["Druck-Check", "drucker-wahl", "reiter-druckcheck"]) assert.ok(!h.includes(t), `${t} gibt es nicht mehr`);
  const reiter = h.slice(h.indexOf('class="reiter2"'), h.indexOf("</nav>", h.indexOf('class="reiter2"')));
  assert.equal((reiter.match(/role="tab"/g) ?? []).length, 2, reiter);
});

await test("Taste, die sich nicht normieren lässt („+“, „Strg++“): roh im kbd, die Leiste rendert trotzdem", async () => {
  assert.equal(tasteAnzeige("+"), "+");
  assert.equal(tasteAnzeige("Strg++"), "Strg++");
  assert.equal(tasteAnzeige("Umschalt+"), "Umschalt+");
  frage = {
    hinweis: "Falsch belegt",
    punkt: true,
    fertigErlaubt: true,
    felder: [],
    wahl: [{ wert: "plus", name: "Mehr", taste: "+" }],
    gruppen: [{ id: "x", name: "X", taste: "Strg++", optionen: [{ wert: "a", name: "A", an: true, taste: "Umschalt+" }, { wert: "b", name: "B" }] }],
  };
  await los();
  const h = leiste();
  assert.ok(h.includes('data-testid="wahl-plus"') && h.includes(">+</kbd>"), "Option mit „+“ fehlt");
  assert.match(teil(h, "gruppe-x"), /<kbd class="g-taste"[^>]*>Strg\+\+<\/kbd>/);
});

await test("Titelleiste: Rückgängig/Wiederholen im Fernbetrieb gesperrt (wie Strg+Z), sonst frei", async () => {
  kannZurueck.value = true;
  kannVor.value = true;
  try {
    frage = bohrung();
    await los();
    let h = render(<Titelleiste />);
    assert.doesNotMatch(element(h, "rueckgaengig"), /\sdisabled/, "Rückgängig ohne Fernbefehl gesperrt");
    assert.doesNotMatch(element(h, "wiederholen"), /\sdisabled/);
    R.abbrechen("test");
    await R.naechsteAnforderung();
    await los("fern");
    h = render(<Titelleiste />);
    for (const id of ["rueckgaengig", "wiederholen"]) {
      assert.match(element(h, id), /\sdisabled/, `${id} im Fernbetrieb klickbar`);
      assert.match(element(h, id), /title="Gesperrt, solange ein Terminal-\/MCP-Client einen Befehl bedient – erst Esc"/);
    }
  } finally {
    kannZurueck.value = false;
    kannVor.value = false;
  }
});

await test("Statusleiste: verbundene Clients, laufender Fern-Aufruf, offener Fernbefehl mit Restfrist", () => {
  assert.equal(render(<FernStatus />), "", "ohne Client keine Anzeige");
  try {
    fernClients.value = [{ id: 1, name: "claude-code" }];
    let h = render(<FernStatus />);
    assert.match(element(h, "fern-status"), /class="s-fern"/);
    assert.match(teil(h, "fern-status"), />⌁ (<!-- -->)?claude-code verbunden<\/span>/);
    fernClients.value = [{ id: 1, name: "claude-code" }, { id: 2, name: "codex" }];
    assert.ok(render(<FernStatus />).includes("2 Clients verbunden"));
    assert.match(element(render(<FernStatus />), "fern-status"), /title="Verbunden: claude-code, codex/);
    // Ändernder Aufruf außerhalb von befehl.* (projekt.oeffnen …): hervorgehoben, mit Methode
    fernBelegt.value = { client: "codex", methode: "projekt.oeffnen" };
    h = render(<FernStatus />);
    assert.match(element(h, "fern-status"), /class="s-fern belegt"/);
    assert.ok(h.includes("codex: projekt.oeffnen …"), h);
    // Offener Fernbefehl wartet auf seinen Client: Name des Befehls und Restfrist
    fernBelegt.value = null;
    fernOffen.value = { befehl: "test.bohrung", client: "claude-code", bis: Date.now() + 90_000 };
    h = render(<FernStatus />);
    assert.ok(h.includes("claude-code: Bohrung wartet · noch 90 s"), h);
    // Auch ohne verbundene Clients (Verbindung gerade weg) zeigt der Aufruf sich, und die ganze App rendert ihn
    fernClients.value = [];
    assert.ok(render(<App2 />).includes('data-testid="fern-status"'), "Fern-Anzeige fehlt in der Statusleiste");
  } finally {
    fernClients.value = [];
    fernBelegt.value = null;
    fernOffen.value = null;
  }
  assert.ok(!render(<App2 />).includes("fern-status"));
});

await test("app2.css: Überfahren macht gesperrte Chips und Listenzeilen nicht wählbar-hell", () => {
  const css = readFileSync("src/stil/app2.css", "utf8");
  // .chip:hover (0,2,0) steht hinter .chip.gesperrt (0,2,0) und gewänne – die Hover-Regel braucht mehr Gewicht
  assert.match(css, /\.chip\.gesperrt:not\(\.an\):hover\s*\{[^}]*background:\s*transparent;[^}]*color:\s*var\(--faint\)/);
  assert.match(css, /\.a-zeile\.gesperrt:not\(\.an\):hover\s*\{[^}]*background:\s*none/);
});

// ── Panel: Felder der Leiste nach Art, Regler-Panel, Antworten ohne Enter ───────────────────────────────

// Panel-Probe: Felder aller Arten in Leiste und Seite, Abschnitte, Gruppen mit Tasten g/r/s. Der Befehl übernimmt
// jede Antwort in seinen Stand und fragt neu; mit `bremse` rechnet er danach, bis rechnen() kommt.
interface ProbeStand {
  tiefe: number;
  beschriftung: string;
  breite: number;
  hoehe?: number;
  name: string;
  schrift: string;
  wand: number;
  fase: boolean;
  rand: string;
  schicht: string;
}
const probeStart = (): ProbeStand => ({ tiefe: 5, beschriftung: "Deckel", breite: 40, name: "Formwerk", schrift: "", wand: 2, fase: true, rand: "3", schicht: "0.25" });
let probe = probeStart();
const probeLog: Antwort[] = [];
let bremse = false;
const wartend: (() => void)[] = [];
const probeFrage = (p: ProbeStand): Omit<Anforderung, "beantworten"> => ({
  hinweis: "Panel-Probe – Felder ändern, Enter übernimmt",
  punkt: false,
  fertigErlaubt: true,
  felder: [
    { name: "Tiefe", einheit: "mm", wert: p.tiefe, schritt: 1 },
    { name: "Beschriftung", id: "beschriftung", art: "text", text: p.beschriftung },
    { name: "Breite", id: "breite", einheit: "mm", wert: p.breite, ort: "seite", abschnitt: "Maße", min: 10, max: 200, schritt: 0.5 },
    { name: "Höhe", id: "hoehe", einheit: "mm", platzhalter: "auto", ort: "seite", abschnitt: "Maße", ...(p.hoehe !== undefined && { wert: p.hoehe }) },
    { name: "Name", id: "name", art: "text", text: p.name, ort: "seite", abschnitt: "Text" },
    { name: "Schrift", id: "schrift", art: "datei", text: p.schrift, endungen: [".ttf", ".otf"], ort: "seite", abschnitt: "Text" },
    { name: "Wand", id: "wand", art: "regler", einheit: "mm", wert: p.wand, min: 0.8, max: 5, schritt: 0.1, ort: "seite", abschnitt: "Wand", startwert: 2 },
    { name: "Fase", id: "fase", art: "schalter", an: p.fase, ort: "seite", abschnitt: "Wand" },
    { name: "Notiz", id: "notiz", art: "text", text: "", ort: "seite" }, // ohne Abschnitt: steht oben
  ],
  gruppen: [
    { id: "groesse", name: "Größe", taste: "g", optionen: ["M3", "M4"].map((w) => ({ wert: w, name: w, an: w === "M3" })) },
    { id: "rand", name: "Rand", taste: "r", ort: "seite", optionen: ["2", "3"].map((w) => ({ wert: w, name: `${w} mm`, an: w === p.rand })) },
    { id: "schicht", name: "Schicht", taste: "s", ort: "seite", kompakt: true, optionen: ["0.2", "0.25"].map((w) => ({ wert: w, name: w, an: w === p.schicht })) },
  ],
  info: [{ name: "Antworten", wert: String(probeLog.length) }],
});
befehlAnmelden({
  id: "test.panel",
  name: "Panel-Probe",
  symbol: "▤",
  gruppe: "erzeuger", typ: "baustein", kategorie: "vorlagen",
  suchbegriffe: [],
  beschreibung: "Test",
  ausfuehren: async (k) => {
    for (;;) {
      const a = await k.frage(probeFrage(probe));
      probeLog.push(a);
      if (a.art === "fertig") return;
      const stand = probe as unknown as Record<string, unknown>;
      if (a.art === "feld") stand[a.feld] = a.wert;
      else if (a.art === "werte") probe.tiefe = a.werte[0] ?? probe.tiefe;
      else if (a.art === "text") probe.beschriftung = a.text;
      else if (a.art === "wahl" && a.gruppe) stand[a.gruppe] = a.wert;
      // „rechnet“ bis rechnen() – ein Abbruch beendet das Warten wie eine abgebrochene Kern-Anfrage
      if (bremse)
        await new Promise<void>((r, nein) => {
          if (k.signal.aborted) return nein(k.signal.reason);
          wartend.push(r);
          k.signal.addEventListener("abort", () => nein(k.signal.reason), { once: true });
        });
    }
  },
});
const probeLos = async (quelle?: "nutzer" | "fern") => {
  probe = probeStart();
  probeLog.length = 0;
  void R.starten("test.panel", { quelle });
  assert.ok(await R.naechsteAnforderung(), "keine Frage");
};
// Der Befehl rechnet zu Ende und fragt neu; vorgemerkte Antworten gehen in einer Mikroaufgabe hinaus
const rechnen = async () => {
  await schlaf(); // erst hat der Befehl die Antwort und wartet
  wartend.shift()?.();
  await schlaf();
};
const feldVon = (id: string): Feld => R.anforderung.value!.felder.find((x) => (x.id ?? x.name) === id)!;
// Ein Element samt Inhalt bis zum Ende seines Elternteils grob: der Text ab der Id
const davor = (html: string, id: string) => html.slice(Math.max(0, html.indexOf(`data-testid="${id}"`) - 300), html.indexOf(`data-testid="${id}"`));

await test("Leiste: Zahlenfelder als .feld, erstes Textfeld und Regler/Schalter/Datei als .lfeld, Seitenfelder nicht", async () => {
  await probeLos();
  let h = leiste();
  assert.match(element(h, "feld-Tiefe"), /value="5"/);
  assert.match(davor(h, "feld-Tiefe"), /<label class="feld"[^>]*>(?:(?!<\/label>).)*$/s, "Zahlenfeld nicht in .feld");
  assert.match(element(h, "feld-beschriftung"), /value="Deckel"/);
  assert.match(davor(h, "feld-beschriftung"), /<label class="lfeld text"[^>]*>(?:(?!<\/label>).)*$/s, "Textfeld nicht als .lfeld");
  // tastatur.ts liest „.befehlsleiste .feld input“ als Zahlenfelder: genau eins
  assert.equal(h.match(/<label class="feld"/g)?.length, 1);
  for (const id of ["breite", "hoehe", "name", "schrift", "wand", "fase", "notiz"]) assert.ok(!h.includes(`data-testid="feld-${id}"`), `Seitenfeld ${id} in der Leiste`);
  assert.ok(h.includes('data-testid="gruppe-groesse"') && !h.includes('data-testid="gruppe-rand"'));
  assert.match(element(h, "feld-Tiefe").replace(/^<input/, ""), /aria-label="Tiefe"/);
  // Regler, Schalter, Datei in der Leiste: die Bedienelemente des Panels
  R.abbrechen("test");
  await R.naechsteAnforderung();
  frage = {
    hinweis: "Leiste mit allen Arten",
    punkt: false,
    fertigErlaubt: true,
    felder: [
      { name: "Stärke", id: "staerke", art: "regler", min: 0, max: 10, schritt: 1, wert: 3 },
      { name: "Hohl", id: "hohl", art: "schalter", an: false },
      { name: "Bild", id: "bild", art: "datei", text: "/tmp/a.svg", endungen: [".svg"] },
      { name: "Zweittext", id: "zweit", art: "text", text: "b" },
      { name: "Erster", id: "erster", art: "text", text: "a" },
    ],
  };
  await los();
  h = leiste();
  assert.match(element(h, "feld-staerke"), /type="range"/);
  assert.match(element(h, "feld-staerke"), /min="0"/);
  assert.match(element(h, "feld-staerke"), /max="10"/);
  assert.match(element(h, "feldzahl-staerke"), /value="3"/);
  assert.match(element(h, "feld-hohl"), /type="checkbox"/);
  assert.doesNotMatch(element(h, "feld-hohl"), /checked/);
  assert.match(element(h, "feld-bild"), /value="\/tmp\/a.svg"/);
  // Das erste Textfeld der Leiste ist „zweit“ (Reihenfolge der Felder): es baut Kopf.tsx, „erster“ das Panel
  assert.match(davor(h, "feld-zweit"), /<label class="lfeld text"[^>]*>(?:(?!<\/label>).)*$/s);
  assert.match(davor(h, "feld-erster"), /<span class="lfeld text"[^>]*><span class="feld-name">Erster<\/span><input [^>]*$/);
  assert.equal(h.match(/<label class="feld"/g), null, "keine Zahlenfelder");
});

await test("Regler-Panel: Abschnitte in Reihenfolge, Werte aller Arten, Herkunft, Bereich – Reiter auch ohne Seiten-Gruppen", async () => {
  await probeLos();
  const h = spalte();
  assert.match(element(h, "reiter-befehl"), /class="an"/);
  const reihe = ["abschnitt", "abschnitt-Maße", "abschnitt-Text", "abschnitt-Wand"].map((id) => h.indexOf(`data-testid="${id}"`));
  assert.ok(reihe.every((i) => i > 0) && reihe.every((i, j) => j === 0 || i > reihe[j - 1]), `Abschnitte: ${reihe}`);
  assert.ok(teil(h, "abschnitt-Maße").includes('<div class="p-abschnitt-titel">Maße</div>'));
  assert.match(element(h, "feld-breite"), /value="40"/);
  assert.match(element(h, "feld-breite"), /inputmode="decimal"/i);
  assert.match(element(h, "feld-hoehe"), /placeholder="auto"/);
  assert.match(element(h, "feld-hoehe"), /\svalue(="")?\s/);
  assert.match(element(h, "feld-name"), /value="Formwerk"/);
  assert.match(element(h, "feld-schrift"), /placeholder="Pfad \(\.ttf, \.otf\)"/);
  assert.match(element(h, "feld-wand"), /type="range"/);
  assert.match(element(h, "feld-wand"), /step="0.1"/);
  assert.match(element(h, "feldzahl-wand"), /value="2"/);
  assert.match(element(h, "feld-fase"), /checked/);
  assert.match(element(h, "feld-fase"), /role="switch"/);
  assert.match(element(h, "pzeile-breite"), /title="10 bis 200 mm · Schritt 0,5 \(↑\/↓, ⇧ ×10\)"/);
  // druckerfrei: „◇ Startwert 2 mm“ als Knopf (Klick setzt zurück), der Tooltip der Zeile nennt den Startwert
  assert.match(teil(h, "startwert-wand"), /^startwert-wand"[^>]*>◇ (<!-- -->)?Startwert 2 mm/);
  assert.match(element(h, "startwert-wand"), /^<button/);
  assert.match(element(h, "pzeile-wand"), /Startwert 2 mm/);
  // Gruppen der Seite (ohne Abschnitt) stehen oben, die der Leiste nicht im Panel
  assert.ok(teil(h, "abschnitt").indexOf('data-testid="gruppe-rand"') > 0 && !h.includes("gruppe-groesse"));
  for (const id of ["feld-breite", "feld-name", "feld-wand", "feld-fase"]) assert.doesNotMatch(element(h, id), /readonly|disabled/i, `${id} gesperrt`);
  // Reine Funktionen: Abschnitte und hatPanel
  assert.deepEqual(
    P.abschnitte(probeFrage(probe)).map((t) => [t.name, t.felder.map((x) => x.id), t.gruppen.map((g) => g.id)]),
    [[null, ["notiz"], ["rand", "schicht"]], ["Maße", ["breite", "hoehe"], []], ["Text", ["name", "schrift"], []], ["Wand", ["wand", "fase"], []]],
  );
  const mitAbschnitt = { felder: [], gruppen: [{ id: "deckel", name: "Deckel", ort: "seite" as const, abschnitt: "Deckel", optionen: [] }] };
  assert.deepEqual(P.abschnitte(mitAbschnitt).map((t) => t.name), ["Deckel"], "Gruppe mit Abschnitt");
  assert.equal(P.hatPanel({ felder: [{ name: "a", ort: "seite" }] }), true);
  assert.equal(P.hatPanel({ felder: [{ name: "a" }], gruppen: [{ id: "g", name: "G", optionen: [] }] }), false);
  assert.equal(P.hatPanel(null), false);
});

await test("Antworten ohne Enter: sofort; während der Befehl rechnet vorgemerkt (neueste gewinnt, eine je Frage); unverändert = keine", async () => {
  await probeLos();
  spalte(); // das Panel merkt sich die gezeigte Frage beim Zeichnen (für „rechnet …“)
  bremse = true;
  try {
    assert.equal(P.feldSenden(feldVon("breite"), 50), "gesendet");
    await schlaf(); // der Befehl hat die Antwort erst nach einer Mikroaufgabe
    assert.deepEqual(probeLog, [{ art: "feld", feld: "breite", wert: 50 }]);
    assert.equal(R.anforderung.value, null, "Frage nicht beendet");
    assert.equal(P.panelStand.value.gesendet.get("breite"), 50);
    let h = spalte();
    assert.ok(h.includes("befehl-panel wartet"));
    assert.match(element(h, "feld-breite"), /value="50"/, "„rechnet …“ zeigt den alten Wert");
    // Regler weitergezogen, Option geklickt, Schalter umgelegt – alles, während der Befehl rechnet
    const f0 = P.panelStand.value;
    const wand = probeFrage(probe).felder.find((x) => x.id === "wand")!;
    for (const v of [2.1, 2.2, 2.3]) assert.equal(P.feldSenden(wand, v), "wartet");
    assert.equal(P.wahlSenden("2", "rand"), "wartet");
    assert.notEqual(P.panelStand.value, f0);
    assert.deepEqual([...P.panelStand.value.ausstehend.keys()], ["feld:wand", "wahl:rand"]);
    h = spalte();
    assert.match(element(h, "feldzahl-wand"), /value="2,3"/);
    assert.match(element(h, "feldzahl-wand"), /class="p-eingabe wartet"/);
    assert.match(element(h, "feld-wand"), /value="2.3"/);
    assert.match(element(h, "wahl-rand-2"), /class="chip an"/);
    assert.match(element(h, "wahl-rand-3"), /class="chip"/);
    assert.equal(probeLog.length, 1, "vorgemerkte Antwort zu früh geschickt");
    // Nächste Frage: zuerst der Regler (eine Antwort je Frage), danach die Option
    await rechnen();
    assert.deepEqual(probeLog.at(-1), { art: "feld", feld: "wand", wert: 2.3 });
    assert.deepEqual([...P.panelStand.value.ausstehend.keys()], ["wahl:rand"]);
    await rechnen();
    assert.deepEqual(probeLog.at(-1), { art: "wahl", gruppe: "rand", wert: "2" });
    assert.equal(P.panelStand.value.ausstehend.size, 0);
    await rechnen();
    assert.ok(R.anforderung.value, "keine neue Frage");
    assert.equal(probeLog.length, 3);
    assert.equal(P.panelStand.value.gesendet.size, 0, "gesendet bleibt nach der neuen Frage stehen");
    h = spalte();
    assert.match(element(h, "feld-breite"), /value="50"/);
    assert.match(element(h, "wahl-rand-2"), /class="chip an"/);
    // Unverändert (Wert steht schon so da): keine Antwort, kein Rechnen
    assert.equal(P.feldSenden(feldVon("wand"), 2.3), "gleich");
    assert.equal(P.feldSenden(feldVon("fase"), true), "gleich");
    assert.equal(P.wahlSenden("2", "rand"), "gleich");
    assert.equal(probeLog.length, 3);
    // Vorgemerktes, das die nächste Frage schon zeigt bzw. nicht mehr kennt, fällt weg
    const fase = feldVon("fase");
    assert.equal(P.feldSenden(fase, false), "gesendet");
    await schlaf();
    assert.equal(P.feldSenden(fase, false), "wartet");
    assert.equal(P.zielSenden({ art: "feld", feld: "gibtsnicht", wert: 1 }), "wartet");
    await rechnen();
    assert.equal(probeLog.length, 4, "doppelte bzw. unbekannte Antwort geschickt");
    assert.equal(P.panelStand.value.ausstehend.size, 0);
  } finally {
    bremse = false;
    while (wartend.length) await rechnen();
  }
});

await test("Übernehmen: keine Zahl bleibt rot, leer ohne Vorgabe zurück, außerhalb min/max vom Rahmen abgewiesen; OK nach dem Rechnen", async () => {
  await probeLos();
  spalte();
  const hoehe = feldVon("hoehe");
  P.entwurfSetzen("hoehe", "1+");
  assert.equal(P.uebernehmen(hoehe), "falsch");
  assert.match(P.panelStand.value.falsch.get("hoehe") ?? "", /„1\+“ ist keine Zahl/);
  let h = spalte();
  assert.match(element(h, "feld-hoehe"), /value="1\+"/);
  assert.match(element(h, "feld-hoehe"), /class="p-eingabe falsch"/);
  assert.ok(teil(h, "pzeile-hoehe").includes("ist keine Zahl"));
  P.entwurfSetzen("hoehe", " ");
  assert.equal(P.uebernehmen(hoehe), "gleich", "leer ohne `leer` schickt nichts");
  assert.equal(P.panelStand.value.entwuerfe.has("hoehe"), false);
  assert.equal(P.panelStand.value.falsch.has("hoehe"), false);
  assert.equal(probeLog.length, 0);
  P.entwurfSetzen("hoehe", "25/2");
  assert.equal(P.uebernehmen(hoehe), "gesendet");
  await schlaf();
  assert.deepEqual(probeLog.at(-1), { art: "feld", feld: "hoehe", wert: 12.5 });
  await R.naechsteAnforderung();
  // 500 > max 200: der Rahmen weist ab, die Frage zeigt den Grund, das Feld behält 500 rot
  P.entwurfSetzen("breite", "500");
  assert.equal(P.uebernehmen(feldVon("breite")), "abgewiesen");
  assert.equal(probeLog.length, 1);
  assert.match(R.anforderung.value?.abgelehnt?.grund ?? "", /500 liegt über dem größten Wert 200/);
  assert.equal(P.panelStand.value.entwuerfe.get("breite"), "500");
  h = spalte();
  assert.match(element(h, "feld-breite"), /value="500"/);
  assert.match(element(h, "feld-breite"), /falsch/);
  assert.ok(h.includes("p-abgelehnt"));
  // Esc verwirft (entwurfVerwerfen), Text übernimmt ohne Umdeuten
  P.entwurfVerwerfen("breite");
  assert.match(element(spalte(), "feld-breite"), /value="40"/);
  P.entwurfSetzen("name", "gross");
  assert.equal(P.uebernehmen(feldVon("name")), "gesendet");
  await schlaf();
  assert.deepEqual(probeLog.at(-1), { art: "feld", feld: "name", wert: "gross" });
  await R.naechsteAnforderung();
  // OK, während der Befehl rechnet: erst die Antwort, dann bestätigen (Enter ohne Änderung = OK)
  const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null } }); // bestaetigen() liest die Zahlenfelder der Leiste und sucht rote Felder
  bremse = true;
  try {
    // Vorgemerktes wird abgewiesen (500 > 200): kein OK – der Grund steht am Feld, erst ändern
    const breite = feldVon("breite");
    assert.equal(P.feldSenden(breite, 55), "gesendet");
    assert.equal(P.feldSenden(breite, 500), "wartet");
    P.okDruecken();
    assert.equal(P.panelStand.value.nachher, true);
    await rechnen();
    assert.deepEqual(probeLog.at(-1), { art: "feld", feld: "breite", wert: 55 });
    assert.ok(R.anforderung.value?.abgelehnt, "Abweisung fehlt");
    assert.equal(P.panelStand.value.nachher, false);
    assert.equal(P.panelStand.value.entwuerfe.get("breite"), "500");
    P.entwurfVerwerfen("breite");
    // Jetzt richtig: Antwort, OK während des Rechnens, danach fertig
    assert.equal(P.feldSenden(feldVon("breite"), 60), "gesendet");
    P.okDruecken();
    assert.equal(P.panelStand.value.nachher, true);
    await rechnen();
    assert.deepEqual(probeLog.slice(-2), [{ art: "feld", feld: "breite", wert: 60 }, { art: "fertig" }]);
    assert.equal(await R.naechsteAnforderung(), null);
  } finally {
    bremse = false;
    while (wartend.length) await rechnen();
    if (doc) Object.defineProperty(globalThis, "document", doc);
    else delete (globalThis as { document?: unknown }).document;
  }
});

await test("Rotes Feld sperrt OK; geänderter Leistentext geht mit OK nicht verloren; neue Frage räumt Getipptes", async () => {
  const doc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null } });
  try {
    // 1) Breite 500 (> max 200) bzw. „1+“: OK beendet den Befehl nicht still mit dem alten Wert
    await probeLos();
    P.entwurfSetzen("breite", "500");
    assert.equal(P.uebernehmen(feldVon("breite")), "abgewiesen");
    assert.equal(P.feldFehler(R.anforderung.value), "breite");
    P.okDruecken();
    await schlaf();
    assert.deepEqual(probeLog, [], "OK trotz abgewiesenem Feld");
    assert.equal(P.panelStand.value.nachher, false);
    P.entwurfSetzen("breite", "1+");
    assert.equal(P.uebernehmen(feldVon("breite")), "falsch");
    P.okDruecken();
    await schlaf();
    assert.deepEqual(probeLog, [], "OK trotz unlesbarer Zahl");
    // Enter im Leistentext ohne Änderung ist OK – auch der wartet
    assert.equal(P.textUebernehmen(feldVon("beschriftung"), false), "gleich");
    P.entwurfVerwerfen("breite");
    assert.equal(P.feldFehler(R.anforderung.value), null);
    P.okDruecken();
    await schlaf();
    assert.deepEqual(probeLog, [{ art: "fertig" }]);
    // 2) Leistentext ändern, dann OK (Klick: erst verlässt der Fokus das Feld): Text geht hinaus, danach fertig
    await probeLos();
    spalte();
    bremse = true;
    P.entwurfSetzen("beschriftung", "Neu");
    assert.match(element(leiste(), "feld-beschriftung"), /value="Neu"/);
    assert.equal(P.textUebernehmen(feldVon("beschriftung"), false), "gesendet"); // Fokus weg
    P.okDruecken(); // Klick
    await rechnen();
    assert.deepEqual(probeLog, [{ art: "text", text: "Neu" }, { art: "fertig" }]);
    assert.equal(await R.naechsteAnforderung(), null);
    // Enter im Leistentext schickt immer „text“ (unverändert macht der Rahmen „fertig“ daraus)
    await probeLos();
    assert.equal(P.textUebernehmen(feldVon("beschriftung"), true), "gesendet");
    await schlaf();
    assert.deepEqual(probeLog, [{ art: "fertig" }]);
    // 3) Andere Frage (Gruppenwahl geändert) räumt, was beim Rechnen getippt wurde; dieselbe Frage lässt es stehen
    await probeLos();
    assert.equal(P.feldSenden(feldVon("breite"), 45), "gesendet");
    P.entwurfSetzen("hoehe", "33"); // getippt, während der Befehl rechnet
    await rechnen();
    assert.equal(P.panelStand.value.entwuerfe.get("hoehe"), "33", "gleiche Frage: Getipptes weg");
    assert.equal(P.wahlSenden("2", "rand"), "gesendet");
    P.entwurfSetzen("hoehe", "34");
    await rechnen();
    assert.equal(P.panelStand.value.entwuerfe.size, 0, "andere Frage: Getipptes bleibt stehen");
  } finally {
    bremse = false;
    while (wartend.length) await rechnen();
    if (R.aktiv.value) {
      R.abbrechen("test");
      await R.naechsteAnforderung();
    }
    if (doc) Object.defineProperty(globalThis, "document", doc);
    else delete (globalThis as { document?: unknown }).document;
  }
});

await test("Neuer Lauf räumt den Panel-Stand; ferngesteuert schickt die Oberfläche nichts und sperrt die Bedienelemente", async () => {
  await probeLos();
  bremse = true;
  try {
    P.feldSenden(feldVon("breite"), 70);
    P.feldSenden(probeFrage(probe).felder.find((x) => x.id === "wand")!, 3);
    P.entwurfSetzen("name", "halb getippt");
    assert.ok(P.panelStand.value.ausstehend.size && P.panelStand.value.entwuerfe.size);
    R.abbrechen("test");
    await R.naechsteAnforderung();
    const s = P.panelStand.value;
    assert.deepEqual([s.entwuerfe.size, s.falsch.size, s.ausstehend.size, s.gesendet.size, s.nachher], [0, 0, 0, 0, false]);
  } finally {
    bremse = false;
    wartend.length = 0;
  }
  await probeLos("fern");
  assert.equal(P.feldSenden(feldVon("breite"), 90), "abgewiesen");
  assert.equal(P.wahlSenden("2", "rand"), "abgewiesen");
  P.okDruecken();
  assert.equal(probeLog.length, 0);
  assert.equal(P.panelStand.value.nachher, false);
  const h = spalte();
  assert.ok(h.includes("· ferngesteuert"));
  for (const id of ["feld-breite", "feld-name", "feld-schrift", "feldzahl-wand"]) assert.match(element(h, id), /readonly/i, `${id} nicht schreibgeschützt`);
  for (const id of ["feld-wand", "feld-fase", "wahl-rand-2", "liste-schicht"]) assert.match(element(h, id), /disabled/, `${id} nicht gesperrt`);
  const l = leiste();
  assert.match(element(l, "feld-beschriftung"), /readonly/i);
  // Fern-Antwort bei offenem Panel: der neue Wert steht in Leiste und Panel (die Oberfläche merkt sich nichts)
  R.anforderung.value!.beantworten({ art: "feld", feld: "breite", wert: 120 });
  await R.naechsteAnforderung();
  await schlaf();
  R.anforderung.value!.beantworten({ art: "werte", werte: [7] });
  await R.naechsteAnforderung();
  await schlaf();
  assert.match(element(spalte(), "feld-breite"), /value="120"/);
  assert.match(element(leiste(), "feld-Tiefe"), /value="7"/);
  assert.equal(P.panelStand.value.gesendet.size + P.panelStand.value.ausstehend.size, 0);
});

await test("Schritte mit ↑/↓: Raster, ⇧ ×10, min/max, keine Gleitkomma-Reste", () => {
  const x = { min: 0.8, max: 5, schritt: 0.1 };
  assert.equal(P.schrittWert(x, 2, 1), 2.1);
  assert.equal(P.schrittWert(x, 0.2, 1), 0.8, "unter min");
  assert.equal(P.schrittWert(x, 4.95, 1, 10), 5, "über max");
  assert.equal(P.schrittWert(x, 2.3, -1, 10), 1.3);
  assert.equal(P.schrittWert({ schritt: 0.1 }, 0.2, 1), 0.3, "0,1 + 0,2 ohne Rest");
  assert.equal(P.schrittWert({}, 5, -1), 4, "ohne Schritt 1");
  assert.equal(P.zahlText(0.1 + 0.2), "0,3");
  assert.equal(P.zahlText(-2.5), "-2,5");
  assert.equal(P.bereichText({ name: "a", min: 1 }), "ab 1");
  assert.equal(P.bereichText({ name: "a", max: 9, einheit: "°" }), "bis 9 °");
  assert.equal(P.bereichText({ name: "a" }), undefined);
});

await test("Tasten-Konflikte: Panel-Tasten sind während eines Befehls genau Bestätigen/Nächstes Feld/Abbrechen, ↑/↓ frei", async () => {
  // Was das Panel in seinen Feldern selbst macht, muss zur Belegung passen – sonst täte Enter im Panel etwas anderes
  // als Enter in der Ansicht. Pfeile sind nirgends belegt (gehören dem Feld bzw. Schieber).
  assert.equal(nachschlagen(STANDARD, "Enter", true), "befehl.bestaetigen");
  assert.equal(nachschlagen(STANDARD, "Tab", true), "befehl.naechstesFeld");
  assert.equal(nachschlagen(STANDARD, "Escape", true), "befehl.abbrechen");
  for (const t of ["ArrowUp", "ArrowDown", "Umschalt+ArrowUp", "Umschalt+ArrowDown"])
    for (const laeuft of [true, false]) assert.equal(nachschlagen(STANDARD, normieren(t), laeuft), null, `${t} belegt`);
  // Buchstaben, die Gruppen der Probe schalten (g/r/s), und alle Zeichen von „gross“ starten während eines Befehls
  // keinen Befehl – sie wirken nur als Optionstasten, und die lässt tastatur.ts in Eingabefeldern weg (E2E)
  for (const c of "gross0123456789,.-") assert.equal(nachschlagen(STANDARD, normieren(c), true), null, `„${c}“ belegt`);
  await probeLos();
  const tasten = R.anforderungsTasten(R.anforderung.value!);
  assert.deepEqual([...tasten.keys()].sort(), ["Umschalt+g", "Umschalt+r", "Umschalt+s", "g", "r", "s"]);
  // Seitenfelder zählen wie Leistenfelder: Ziffern bleiben der Zahleneingabe vorbehalten
  assert.throws(() => R.anforderungsTasten({ felder: [{ name: "a", ort: "seite" }], wahl: [{ wert: "x", name: "X", taste: "5" }] }), /Zahleneingabe/);
});

await test("app2.css: Regler-Panel und Leistenfelder nur mit Tokens; .lfeld ist kein .feld", () => {
  const css = readFileSync("src/stil/app2.css", "utf8");
  const a = css.indexOf("Regler-Panel: Abschnitte");
  const b = css.indexOf("/* Greifen", a);
  assert.ok(a > 0 && b > a);
  const block = css.slice(a, b) + css.slice(css.indexOf(".lfeld {"), css.indexOf(".b-knoepfe {"));
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgba?\(/i, "feste Farbe im Panel");
  assert.match(css, /\.p-eingabe\.falsch\s*\{[^}]*var\(--danger\)/);
  assert.doesNotMatch(css, /\.lfeld[^{]*\.feld\b|\.feld\.lfeld/, ".lfeld darf nicht als .feld gelten");
});

// ══ Bearbeiten-UI (erzeuger/bearbeiten.ts): Eigenschaften, Outliner, Kontextknöpfe ═══════════════════════════════
// Logik und Kern-Abläufe prüft scripts/bearbeiten-test.ts; hier, was davon im HTML steht.
const { laden } = await import("../src/app/zustand.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { transformAnmelden } = await import("../src/werkzeuge/transform.ts");
const { erzeugerAnmelden } = await import("../src/erzeuger/registry.ts");
const { Outliner } = await import("../src/app/ui/Seiten.tsx");
const { z: zod } = await import("zod");
katalogAnmelden();
transformAnmelden(); // Vereinen/Abziehen/Schneiden und Aufs Bett haben dann eine Ausführung (Vorschläge nur mit Ausführung)
type Ko = Extract<SzObjekt, { art: "koerper" }>;
const ko = (id: string, extra: Partial<Ko> = {}): Ko => ({ id, name: id, art: "koerper", handle: 1, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [], ...extra });
erzeugerAnmelden({
  art: "ssrprobe",
  version: 1,
  befehl: "test.ssrprobe",
  name: "SSR-Probe",
  schema: zod.object({ breite: zod.number(), tiefe: zod.number() }),
  vorgaben: () => ({ breite: 30, tiefe: 20 }),
  plan: (p) => ({ ok: true, plan: p }),
  bauen: async () => {
    throw new Error("nicht im SSR");
  },
  fragen: () => ({ felder: [{ id: "breite", name: "Breite", einheit: "mm" }, { id: "tiefe", name: "Tiefe", einheit: "mm" }] }),
});
const ERZ = { art: "ssrprobe", version: 1, parameter: { breite: 30, tiefe: 20.5 } };
const zeigen = (auswahl: string[], ...os: SzObjekt[]) => laden({ szene: { objekte: new Map(os.map((o) => [o.id, o])), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: auswahl, teile: [] } });
const ohneKommentare = (h: string) => h.replace(/<!-- -->/g, "");

await test("Netzkörper-Eigenschaften: Weltmaße, Dreiecke, Volumen, dicht/offen und gesperrte Fern-Knöpfe", async () => {
  const { netzVorbereiten, netzObjekt } = await import("../src/netz/objekte.ts");
  const { Eigenschaften } = await import("../src/app/ui/Seiten.tsx");
  // Tetraeder: V = 10·20·30/6 = 1000 mm³; eine fehlende Fläche hinterlässt drei offene Kanten.
  const positionen = new Float32Array([0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0, 30]);
  const indizes = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  const { netz } = await netzVorbereiten(positionen, indizes);
  // Um 90° gedreht, Faktor 2 skaliert und verschoben: Größe 40×20×60, Volumen 8 cm³.
  const o = netzObjekt("Tetraeder", netz, { id: "netz-ssr", platzierung: [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 100, 200, 300, 1] });
  zeigen([o.id], o);
  let h = ohneKommentare(render(<Eigenschaften />));
  assert.ok(h.includes("Netzkörper"), "Art in der Werkstatt"); // „Geführt“ zeigt „STL-Teil“ (Seiten.tsx artName)
  assert.ok(!h.includes("STL-Teil"));
  assert.match(h, /data-testid="netz-groesse">40 × 20 × 60 mm/);
  assert.match(h, /data-testid="netz-dreiecke">4</);
  assert.match(h, /data-testid="netz-volumen">8 cm³</);
  assert.match(h, /data-testid="netz-zustand">dicht · 0 offene Kanten · 0 Mehrfachkanten · 0 falsche Kanten/);
  for (const id of ["netz-reparieren", "netz-schneiden"]) assert.doesNotMatch(element(h, id), /disabled/);
  const offen = await netzVorbereiten(positionen, indizes.slice(0, 9));
  zeigen([o.id], { ...o, netz: offen.netz });
  h = ohneKommentare(render(<Eigenschaften />));
  assert.match(h, /data-testid="netz-dreiecke">3</);
  assert.match(h, /offen · 3 offene Kanten · 0 Mehrfachkanten · 0 falsche Kanten/);
  assert.ok(h.includes("offen: Näherung"));
  await los("fern");
  h = render(<Eigenschaften />);
  for (const id of ["netz-reparieren", "netz-schneiden"]) {
    assert.match(element(h, id), /disabled/);
    assert.match(element(h, id), /Gesperrt, solange ein Terminal-/);
  }
  // Ohne Import-Bericht: keine erfundenen Qualitätszähler, Maße und Dreiecke bleiben verfügbar.
  zeigen([o.id], { ...o, netz: { positionen, indizes } });
  h = ohneKommentare(render(<Eigenschaften />));
  assert.match(h, /data-testid="netz-zustand">wird geprüft …/);
  assert.match(h, /data-testid="netz-dreiecke">4</);
});

await test("Bearbeiten-UI, Eigenschaften: „Erzeuger · Name · Kurzfassung“ und „Parameter ändern ⇧E“; skaliert gesperrt mit Grund", async () => {
  zeigen(["a"], ko("a", { name: "Kasten", erzeuger: ERZ }));
  let h = ohneKommentare(spalte());
  assert.match(teil(h, "e-erzeuger"), /Erzeuger<\/span> · <span class="e-wert" data-testid="erzeuger-name">SSR-Probe<\/span> · <span class="e-kurz" data-testid="erzeuger-kurz">Breite 30 · Tiefe 20,5<\/span>/);
  assert.doesNotMatch(element(h, "parameter-aendern"), /disabled/);
  assert.match(teil(h, "parameter-aendern"), /✎ Parameter ändern <kbd>⇧E<\/kbd>/);
  assert.ok(!h.includes('data-testid="erzeuger-sperre"'));
  // skaliert: Knopf aus, der Grund steht sichtbar darunter und im Tooltip
  zeigen(["a"], ko("a", { name: "Kasten", erzeuger: ERZ, platzierung: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1] }));
  h = ohneKommentare(spalte());
  assert.match(element(h, "parameter-aendern"), /disabled/);
  assert.match(teil(h, "erzeuger-sperre"), /„Kasten“ ist skaliert – Skalierung zurücksetzen oder einbacken \(macht flach\)/);
  assert.match(element(h, "parameter-aendern"), /title="„Kasten“ ist skaliert/);
  // flach: keine Erzeuger-Zeile
  zeigen(["f"], ko("f"));
  assert.ok(!spalte().includes('data-testid="e-erzeuger"'));
});

await test("Eigenschaften: Schalter „Im Export“ (Feld druckbar) an Körpern und Netzkörpern – an, aus, im Fernbetrieb gesperrt", async () => {
  zeigen(["a"], ko("a", { name: "Kasten" }));
  let h = ohneKommentare(spalte());
  assert.match(h, /<dt>Im Export<\/dt>/);
  assert.match(element(h, "im-export"), /checked/);
  assert.doesNotMatch(element(h, "im-export"), /disabled/);
  zeigen(["a"], ko("a", { name: "Kasten", druckbar: false }));
  h = ohneKommentare(spalte());
  assert.doesNotMatch(element(h, "im-export"), /checked/);
  assert.match(h, /e-schiene"><\/span>nein/);
  await los("fern");
  assert.match(element(ohneKommentare(spalte()), "im-export"), /disabled/);
});

await test("Bearbeiten-UI, Eigenschaften: verwaistes Merkmal sichtbar – „verwaist – neu platzieren oder löschen“, Löschen an, Neu platzieren ohne Funktion aus", async () => {
  const m = { id: "m1", art: "inlay-tasche", version: 1, parameter: {}, orte: [{ p: [1, 2, 3] as [number, number, number], achse: [0, 0, 1] as [number, number, number], x: [1, 0, 0] as [number, number, number] }], flaechen: [] };
  zeigen(["v"], ko("v", { name: "Deckel", basisHandle: 1, merkmale: [{ ...m, verwaist: true }, { ...m, id: "m2" }] }));
  const h = ohneKommentare(spalte());
  assert.match(teil(h, "e-merkmale"), /Merkmale<\/span> <span class="zahl">2</);
  assert.match(element(h, "merkmal-m1"), /e-merkmal verwaist/);
  assert.match(teil(h, "merkmal-m1"), /inlay-tasche.*1 Ort.*verwaist – neu platzieren oder löschen/s);
  assert.doesNotMatch(element(h, "merkmal-loeschen-m1"), /disabled/);
  assert.match(element(h, "merkmal-neu-m1"), /disabled/);
  assert.match(element(h, "merkmal-neu-m1"), /title="Neu platzieren kommt mit der Funktion für „inlay-tasche“/);
  assert.ok(!h.includes('data-testid="merkmal-loeschen-m2"'), "aktive Merkmale ohne Löschen-Knopf");
  // Outliner: Marke „!“ an der Zeile
  const o = ohneKommentare(render(<Outliner />));
  assert.match(element(o, "marke-v"), /o-marke warn/);
  assert.match(teil(o, "marke-v"), /^[^>]*>!</);
});

await test("Bearbeiten-UI, Outliner: Marken ✎ (blass, wenn gesperrt), Zeilen-Ids für den Doppelklick", async () => {
  zeigen([], ko("a", { name: "Kasten", erzeuger: ERZ }), ko("s", { name: "Groß", erzeuger: ERZ, platzierung: [3, 0, 0, 0, 0, 3, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1] }), ko("f"));
  const o = ohneKommentare(render(<Outliner />));
  for (const id of ["a", "s", "f"]) assert.ok(o.includes(`data-testid="outliner-${id}"`), id);
  assert.match(element(o, "marke-a"), /class="o-marke" title="SSR-Probe – Doppelklick: Parameter ändern"/);
  assert.match(element(o, "marke-s"), /o-marke gesperrt/);
  assert.ok(!o.includes('data-testid="marke-f"'), "flach: keine Marke");
});

await test("Kontextleiste: zwei Körper → Vereinen, Abziehen von ‚Ziel‘, Schneiden vorn, dann Anordnen nach Rang bis Auf den Boden; ein Körper → keine Booleans", async () => {
  zeigen(["b", "a"], ko("a", { name: "A" }), ko("b", { name: "B" }));
  let h = ohneKommentare(leiste());
  const reihenfolge = [...h.matchAll(/data-testid="vorschlag-([^"]+)"/g)].map((x) => x[1]);
  // gerendert in der Reihenfolge der Daten (die Rangfolge selbst prüft befehle-test.ts)
  assert.deepEqual(reihenfolge, kontextWerkzeuge({ lage: "mehrere", erzeuger: false }, alleBefehle()).map((b) => b.id));
  assert.deepEqual(reihenfolge.slice(0, 3), ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden"]);
  assert.equal(reihenfolge.at(-1), "transform.aufBett");
  assert.match(teil(h, "vorschlag-koerper.abziehen"), /Abziehen von ‚B‘/);
  assert.match(teil(h, "vorschlag-koerper.vereinen"), /Vereinen <kbd>u<\/kbd>/);
  assert.match(teil(h, "vorschlag-transform.aufBett"), /<kbd>d<\/kbd>/);
  // ein Körper: keine Boolean-Vorschläge
  zeigen(["a"], ko("a", { name: "A" }), ko("b", { name: "B" }));
  h = leiste();
  for (const id of ["koerper.vereinen", "koerper.abziehen", "koerper.schneiden", "koerper.boolean"]) assert.ok(!h.includes(`vorschlag-${id}"`), id);
  assert.ok(h.includes('data-testid="vorschlag-transform.aufBett"'));
});

await test("Anordnung: Werkzeuge (Klassisch) zeigen alle Kategorien nach Kategorien; die Anordnung kommt aus dem Fach layout", async () => {
  const { Werkzeuge } = await import("../src/app/ui/Seiten.tsx");
  const { einstellen, einstellungen } = await import("../src/zustand/einstellungen.ts");
  const { anordnungAktiv, anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { layoutFach } = await import("../src/app/ui/leisten.ts");
  const alt = einstellungen.peek().oberflaeche;
  const kategorien = (h: string) => [...h.matchAll(/data-testid="kategorie-([^"]+)"/g)].map((x) => x[1]);
  const h = render(<Werkzeuge />);
  for (const k of ["grundkoerper", "zeichnen", "formen", "kanten", "anordnen", "messen"]) assert.ok(kategorien(h).includes(k), k);
  assert.equal(anordnungAktiv.value, "werkstatt", "Standard");
  for (const v of ["klassisch", "werkbank", "gefuehrt", "werkstatt"] as const) {
    anordnungSetzen(v);
    assert.equal(anordnungAktiv.value, v);
    assert.match(render(<App2 />), new RegExp(`class="app2" data-anordnung="${v}"`), `${v} rendert`);
  }
  einstellen("oberflaeche", { ...alt, layout: { v: 1, daten: { variante: "gibt-es-nicht" } } });
  assert.equal(anordnungAktiv.value, "werkstatt");
  einstellen("oberflaeche", { ...alt, layout: layoutFach("klassisch") });
  assert.equal(anordnungAktiv.value, "klassisch");
  einstellen("oberflaeche", alt);
});

await test("„Loch“ in den Anordnungen: Werkstatt, Werkbank und Klassisch zeigen es nirgends (Band, Liste, Kontextleiste), Geführt unter „Was möchtest du tun?“", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const loch = befehl("koerper.loch")!;
  assert.ok(loch, "Katalogeintrag");
  const vorher = loch.ausfuehren;
  loch.ausfuehren = async () => {}; // als gebaut gedacht: sonst wäre es ohnehin in keiner Liste
  try {
    zeigen(["a"], ko("a", { name: "Quader 1" }));
    for (const id of ["werkstatt", "werkbank", "klassisch"] as const) {
      anordnungSetzen(id);
      const h = ohneKommentare(render(<App2 />));
      assert.match(h, new RegExp(`class="app2" data-anordnung="${id}"`));
      assert.ok(!h.includes("koerper.loch"), `${id}: „Loch“ steht in einer Leiste oder Liste`);
      if (id === "klassisch") assert.ok(h.includes("transform.aufBett"), `${id}: „Auf den Boden legen“ steht in den Vorschlägen`);
    }
    anordnungSetzen("gefuehrt");
    const g = ohneKommentare(render(<App2 />));
    assert.ok(g.includes('data-testid="gf-koerper.loch"'), "Geführt: „Was möchtest du tun?“ zeigt das Loch");
  } finally {
    loch.ausfuehren = vorher;
    anordnungSetzen("werkstatt");
  }
});

await test("Bearbeiten-UI ferngesteuert: Parameter ändern und Merkmal-Knöpfe gesperrt", async () => {
  zeigen(["a"], ko("a", { name: "Kasten", erzeuger: ERZ, basisHandle: 1, merkmale: [{ id: "m1", art: "x", version: 1, parameter: {}, orte: [{ p: [0, 0, 0], achse: [0, 0, 1], x: [1, 0, 0] }], flaechen: [], verwaist: true }] }));
  frage = bohrung();
  await los("fern"); // nach dem Laden – laden() bricht Laufendes ab
  // Der Befehls-Reiter steht vorn (Seiten-Gruppen der Bohrung) – die Eigenschaften direkt rendern
  const { Eigenschaften } = await import("../src/app/ui/Seiten.tsx");
  const h = render(<Eigenschaften />);
  for (const id of ["parameter-aendern", "merkmal-loeschen-m1"]) assert.match(element(h, id), /disabled[^>]*title="Gesperrt, solange ein Terminal-\/MCP-Client/, id);
});

await test("app2.css: Bearbeiten-Abschnitte nur mit Tokens", () => {
  const css = readFileSync("src/stil/app2.css", "utf8");
  const a = css.indexOf("/* Bearbeiten (erzeuger/bearbeiten.ts)");
  assert.ok(a > 0);
  assert.doesNotMatch(css.slice(a), /#[0-9a-f]{3,8}\b|rgba?\(/i, "feste Farbe im Bearbeiten-Abschnitt");
  assert.match(css.slice(a), /\.vorschlag:disabled\s*\{/);
});

// Woran man im HTML erkennt, dass ein Element der Anordnung gerendert wurde (leisten.ts Element)
const ELEMENT_MARKE: Record<string, RegExp> = {
  titel: /class="titel2"/, kopf: /data-testid="kopf"/, reiter: /data-testid="werkzeug-reiter"/, band: /data-testid="band"/,
  befehlsleiste: /data-testid="(kontextleiste|befehlsleiste)"/, werkzeuge: /data-testid="werkzeuge"/, outliner: /data-testid="outliner"/, szene: /class="szenenbaum outliner"/,
  "rechte-spalte": /class="reiter2"/, export: /data-testid="export-knopf"/, verlauf: /data-testid="verlauf"/, status: /class="status2/,
  modus: /aria-label="Auswahl-Modus"/, ansichten: /class="hud2 ansichten2"/,
  "kopf-insel": /data-testid="kopf-insel"/, suche: /data-testid="wb-suche"/, werkzeugleiste: /data-testid="werkzeugleiste"/, "status-chip": /data-testid="status-chip"/, maushilfe: /data-testid="maushilfe"/,
  "kontext-insel": /data-testid="kontextleiste"/, objektkarte: /data-testid="(objektkarte|wb-panel)"/,
  rezepte: /data-testid="rezept-regal"/, "kopf-gefuehrt": /data-testid="gf-kopf"/, tun: /data-testid="was-tun"/, "fertige-teile": /data-testid="fertige-teile"/, "dein-teil": /data-testid="dein-teil"/, hinweise: /data-testid="hinweise"/, "status-gefuehrt": /data-testid="gf-status"/,
};
// Elemente, die nur unter einer Bedingung erscheinen: Befehlskarte (läuft ein Befehl), Objektkarte (etwas gewählt oder ein
// Panel), Kontext-Insel (kein Befehl), Fensterknöpfe (nur in der Desktop-App), Nächster Schritt und Pins (nur mit Hinweisen),
// Befehl-Panel (Befehl mit Seitenfeldern)
const BEDINGT = new Set(["rezepte", "messen", "befehlskarte", "objektkarte", "kontext-insel", "fenster-insel", "naechster-schritt", "befehl-panel", "pins"]);
await test("Anordnungen: jede rendert in jedem Zustand (leer, Körper, Erzeuger, Befehl läuft, ferngesteuert) mit ihren Elementen – ohne Druckerwort", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { ANORDNUNGEN } = await import("../src/app/ui/leisten.ts");
  const DRUCKER = /druckzeit|druckbett|druck-check|filament|slicer|eingemessen|bereit zum drucken/i;
  // In „Geführt“ ist „Slicer“ erlaubt: „Für den Slicer speichern“ nennt nur, wohin die Datei als Nächstes geht
  const DRUCKER_GEFUEHRT = /druckzeit|druckbett|druck-check|filament|eingemessen|bereit zum drucken/i;
  const zustaende: [string, () => Promise<void> | void][] = [
    ["leer", () => laden({ szene: { objekte: new Map(), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: [], teile: [] } })],
    ["Körper", () => zeigen(["a"], ko("a", { name: "Quader 1" }))],
    ["Erzeuger", () => zeigen(["a"], ko("a", { name: "Kasten", erzeuger: ERZ, basisHandle: 1 }))],
    ["Befehl läuft", async () => {
      zeigen(["a"], ko("a", { name: "Quader 1" }));
      frage = bohrung();
      await los();
    }],
    ["ferngesteuert", async () => {
      zeigen(["a"], ko("a", { name: "Quader 1" }));
      frage = bohrung();
      await los("fern");
    }],
  ];
  for (const id of ["werkstatt", "werkbank", "gefuehrt", "klassisch"] as const) {
    anordnungSetzen(id);
    for (const [name, auf] of zustaende) {
      if (R.aktiv.value) {
        R.abbrechen("test");
        await R.naechsteAnforderung();
      }
      await auf();
      const h = ohneKommentare(render(<App2 />));
      assert.match(h, new RegExp(`class="app2" data-anordnung="${id}"`), `${id}/${name}`);
      for (const [ort, els] of Object.entries(ANORDNUNGEN[id].orte)) {
        if (!els) continue;
        assert.match(h, new RegExp(`data-ort="${ort}"`), `${id}/${name}: Ort ${ort}`);
        for (const el of els) if (!BEDINGT.has(el)) assert.match(h, ELEMENT_MARKE[el] ?? /./, `${id}/${name}: Element ${el}`);
      }
      { const m = (id === "gefuehrt" ? DRUCKER_GEFUEHRT : DRUCKER).exec(h); assert.ok(!m, `${id}/${name}: Druckerwort „${m?.[0]}“ in …${h.slice(Math.max(0, (m?.index ?? 0) - 90), (m?.index ?? 0) + 60)}`); }
      assert.ok(h.indexOf('class="ort ort-') < 0 ? ANORDNUNGEN[id].raster === null : h.indexOf('data-testid="ansicht"') < h.indexOf('class="ort ort-'), `${id}/${name}: die Ansicht kommt zuerst`);
    }
  }
  anordnungSetzen("werkstatt");
  if (R.aktiv.value) {
    R.abbrechen("test");
    await R.naechsteAnforderung();
  }
  // Werkstatt, gewählter Erzeuger: Szenenbaum zeigt Kinder, Eigenschaften das Werte-Raster und MASSE
  zeigen(["a"], ko("a", { name: "Kasten", erzeuger: ERZ, basisHandle: 1 }));
  const h = ohneKommentare(render(<App2 />));
  assert.match(h, /data-testid="sb-erzeuger-a"/);
  assert.match(h, /data-testid="eig-name">Kasten</);
  assert.match(h, /data-testid="eig-masse"/);
  // Das Kind-Zeichen der Teileliste: die Werkstatt nennt es „Erzeuger“, „Geführt“ sagt „Maße“ (und der Tooltip, was ein Doppelklick tut)
  assert.match(h, /class="sb-kind-wert leise">Erzeuger</);
  anordnungSetzen("gefuehrt");
  const g = ohneKommentare(render(<App2 />));
  assert.match(g, /data-testid="sb-erzeuger-a"/);
  assert.match(g, /class="sb-kind-wert leise">Maße</);
  assert.doesNotMatch(g, /class="sb-kind-wert leise">Erzeuger</);
  assert.match(g, /data-testid="sb-erzeuger-a" title="Maße des Teils ändern: /);
  anordnungSetzen("werkstatt");
});

await test("1.1 Panel Messen: leer ohne Platz; mit Messwert und Maß in Werkstatt, Klassisch und Geführt rechts, Punktmaß ohne Bezug mit ⚠", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const { letzterMesswert } = await import("../src/werkzeuge/messen.ts");
  anordnungSetzen("werkstatt");
  zeigen([], ko("a", { name: "Platte" }));
  letzterMesswert.value = null;
  assert.doesNotMatch(ohneKommentare(render(<App2 />)), /data-testid="messen-panel"/, "ohne Inhalt kein Panel");
  const mass = { id: "m1", name: "Maß 1", art: "mass", massArt: "abstand", ziele: [{ objekt: "a", punkt: [0, 0, 0] }, { objekt: "a", punkt: [3, 4, 0], verloren: true }], wert: 5, position: [0, 0, 0], platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], sichtbar: true, gesperrt: false } as unknown as SzObjekt;
  for (const a of ["werkstatt", "klassisch", "gefuehrt"] as const) {
    anordnungSetzen(a);
    zeigen([], ko("a", { name: "Platte" }), mass);
    letzterMesswert.value = { text: "Abstand 10 mm  ·  Punkt–Fläche", quelle: "nutzer" };
    const h = ohneKommentare(render(<App2 />));
    assert.match(h, /data-testid="messen-panel"/, a);
    assert.match(h, /data-testid="messen-wert"[^]*?Abstand 10 mm/, `${a}: Messwert`);
    assert.match(h, /data-testid="messen-mass-m1"[^]*?5 mm/, `${a}: Maß mit Wert (zwei Punkte, 3-4-5)`);
    assert.match(h, /data-testid="messen-warn-m1"/, `${a}: Bezug verloren`);
    assert.match(h, /data-dock="rechts"[^]*?data-testid="messen-panel"/, `${a}: rechts`);
  }
  // per Fern: der Client, der gemessen hat – nicht für jeden „Claude“
  anordnungSetzen("werkstatt");
  zeigen([], ko("a", { name: "Platte" }), mass);
  letzterMesswert.value = { text: "Abstand 3 mm", quelle: "fern", client: "Codex" };
  let h = ohneKommentare(render(<App2 />));
  assert.match(h, /ZULETZT GEMESSEN · Codex/);
  assert.doesNotMatch(h, /ZULETZT GEMESSEN · Claude/);
  letzterMesswert.value = { text: "Abstand 3 mm", quelle: "fern" };
  h = ohneKommentare(render(<App2 />));
  assert.match(h, /ZULETZT GEMESSEN · ferngesteuert/);
  letzterMesswert.value = { text: "Abstand 3 mm", quelle: "nutzer" };
  assert.match(ohneKommentare(render(<App2 />)), /ZULETZT GEMESSEN<\/span>/, "selbst gemessen: ohne Zusatz");
  letzterMesswert.value = null;
});

await test("Werkbank: Objektkarte, Kontext-Insel ohne Befehl, Regler-Panel statt Objektkarte beim Befehl, Gruppe zu, kein Raster", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  anordnungSetzen("werkbank");
  zeigen(["a"], ko("a", { name: "Quader 1" }));
  let h = ohneKommentare(render(<App2 />));
  assert.match(h, /data-raster="aus"/, "randlos");
  assert.match(h, /data-testid="objektkarte-name">Quader 1</);
  assert.match(h, /data-testid="kontextleiste"/, "Kontext-Insel ohne Befehl");
  assert.doesNotMatch(h, /data-testid="wb-gruppe-/, "Gruppe der Werkzeugleiste ist zu");
  assert.match(h, /data-testid="wb-reiter-bearbeiten"/);
  for (const r of ["modellieren", "bearbeiten", "anordnen", "messen", "erzeuger"]) assert.match(h, new RegExp(`data-testid="wb-reiter-${r}"`), r);
  assert.doesNotMatch(h, /class="ort ort-/, "keine Rahmenorte");
  assert.match(h, /data-testid="status-chip"/);
  // Nichts gewählt: keine Objektkarte
  laden({ szene: { objekte: new Map(), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: [], teile: [] } });
  h = ohneKommentare(render(<App2 />));
  assert.doesNotMatch(h, /data-testid="objektkarte/);
  // Befehl mit Seitenfeldern: das Regler-Panel ersetzt die Objektkarte, die Kontext-Insel weicht der Befehlskarte
  zeigen(["a"], ko("a", { name: "Quader 1" }));
  frage = bohrung();
  await los();
  h = ohneKommentare(render(<App2 />));
  assert.match(h, /data-testid="wb-panel"/);
  assert.match(h, /data-testid="befehl-panel"/);
  assert.doesNotMatch(h, /data-testid="objektkarte-name"/);
  assert.match(h, /class="befehlsleiste karte/);
  assert.doesNotMatch(h, /Passt zur Auswahl:/);
  anordnungSetzen("werkstatt");
});

await test("Geführt: große Suche, Alltagsnamen, Dein Teil, „Keine Hinweise“ – und bei einem verwaisten Merkmal Nächster Schritt, Hinweis, Pin-Quelle", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  anordnungSetzen("gefuehrt");
  zeigen(["a"], ko("a", { name: "Quader 1" }));
  let h = ohneKommentare(render(<App2 />));
  assert.match(h, /data-raster="an"/);
  assert.match(h, /placeholder="Was möchtest du machen\? Zum Beispiel „Loch für M3-Schraube“"/, "große Suche");
  assert.match(h, /data-testid="dein-teil-name">Quader 1</);
  assert.match(h, /data-testid="keine-hinweise"/);
  assert.doesNotMatch(h, /data-testid="naechster-schritt"/, "ohne Hinweis keine Karte");
  assert.match(h, /DEINE TEILE/);
  assert.match(h, />Ganze Teile</);
  assert.match(h, />Schräg</);
  assert.doesNotMatch(h, />Kurve\b/, "Kurve nur über die Taste 4");
  assert.match(h, /data-testid="fertige-teile"/);
  assert.match(h, /data-testid="export-knopf"/);
  assert.match(element(h, "export-knopf"), /title="Speichert alle sichtbaren Teile als 3MF – die Datei öffnet jeder Slicer"/, "Hinweistext des Slicer-Knopfs");
  assert.match(h, /Alles in Millimetern/);
  // Nichts gewählt
  laden({ szene: { objekte: new Map(), gruppen: [], komponenten: [], variablen: [] }, auswahl: { objekte: [], teile: [] } });
  h = ohneKommentare(render(<App2 />));
  assert.match(h, /data-testid="dein-teil-leer"/);
  // Verwaistes Merkmal: Hinweis mit Knopf, Nächster Schritt – und kein Druckerwort
  zeigen(["a"], ko("a", { name: "Quader 1", merkmale: [{ id: "m1", art: "x", version: 1, parameter: {}, orte: [{ p: [0, 0, 0], achse: [0, 0, 1], x: [1, 0, 0] }], flaechen: [], verwaist: true }] }));
  h = ohneKommentare(render(<App2 />));
  assert.match(h, /data-testid="naechster-schritt"/);
  assert.match(h, /x an ‚Quader 1‘ hat ihren Ort verloren/);
  assert.match(h, /data-testid="hinweis-merkmal:a:m1"/);
  assert.match(h, /data-testid="beheben-merkmal:a:m1"/);
  assert.doesNotMatch(h, /druckzeit|druckbett|druck-check|filament|eingemessen|bereit zum drucken/i); // „Slicer“ ist in „Geführt“ erlaubt (Knopf „Für den Slicer speichern“)
  anordnungSetzen("werkstatt");
});

await test("Geführt: eine Werkzeugzeile zeigt unter dem Alltagsnamen die Taste, den Katalognamen nur ohne Fachwort – die Werkstatt zeigt unverändert den Katalognamen", async () => {
  const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
  const zeile = (h: string, id: string) => h.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>.*?</button>`))?.[0] ?? "";
  const unter = (z: string) => z.match(/<span class="at-unter">(.*?)<\/span>/)?.[1] ?? "";
  const bearbeiten = befehl("erzeuger.bearbeiten")!, vorher = bearbeiten.ausfuehren;
  bearbeiten.ausfuehren = async () => {}; // als gebaut gedacht: sonst steht es in keiner Liste
  const loch = befehl("koerper.loch")!, vorherLoch = loch.ausfuehren;
  loch.ausfuehren = async () => {};
  zeigen(["a"], ko("a", { name: "Kasten", erzeuger: ERZ, basisHandle: 1 }));
  anordnungSetzen("gefuehrt");
  try {
    const h = ohneKommentare(render(<App2 />));
    const z = zeile(h, "gf-erzeuger.bearbeiten");
    assert.ok(z, "Zeile „Einstellungen des Teils ändern“ steht in „Was möchtest du tun?“");
    assert.match(z, /<span class="at-alltag">Einstellungen des Teils ändern<\/span>/);
    assert.equal(unter(z), "⇧+e", "darunter nur die Taste");
    assert.ok(!/Erzeuger/.test(z), "kein Erzeuger in Untertitel, Tooltip oder Beschriftung der Zeile");
    // Gegenprobe: ein Katalogname ohne Fachwort bleibt klein unter dem Alltagsnamen, vor der Taste
    zeigen(["a"], ko("a", { name: "Quader 1" }));
    const g = zeile(ohneKommentare(render(<App2 />)), "gf-koerper.loch");
    assert.match(g, /<span class="at-alltag">Rundes Loch bohren<\/span>/);
    assert.match(unter(g), /^Loch/, "„Loch“ bleibt als Name stehen");
  } finally {
    loch.ausfuehren = vorherLoch;
    bearbeiten.ausfuehren = vorher;
    anordnungSetzen("werkstatt");
  }
  // Werkstatt: der Katalogname steht unverändert in der Leiste, der Befehl heißt weiter „Erzeuger bearbeiten“
  assert.equal(befehl("erzeuger.bearbeiten")?.name, "Erzeuger bearbeiten");
});

// Seit 0.9.1: die Schrittleiste des Live-Modus hat Pause und Stopp auch zwischen zwei Aufrufen; solange ein
// Client verbunden ist, blendet sie nach 20 s Ruhe nicht aus (erst × schließt sie)
await test("Schrittleiste – Pause/Stopp zwischen zwei Aufrufen, nach 20 s Ruhe bleibt sie, solange ein Client verbunden ist", async () => {
  const { AgentLeiste } = await import("../src/app/live/Leiste.tsx");
  const L = await import("../src/fern/live.ts");
  const knoepfe = (html: string) => ({ leiste: html.includes('data-testid="agent-leiste"'), pause: html.includes('data-testid="agent-pause"'), stopp: html.includes('data-testid="agent-stopp"') });
  L.liveBuehne.value = { knopf: () => null, suche: () => null, feld: () => null, projizieren: () => null, ausfuehren: async () => {}, ende: () => {} };
  L.liveSchritte.value = [{ id: 1, client: "Claude", name: "Quader", erklaerung: "Quader", status: "ok", zustand: null, zeit: Date.now() }];
  L.liveAktivitaet.value = Date.now();
  L.liveLaeuft.value = null;
  assert.deepEqual(knoepfe(render(<AgentLeiste />)), { leiste: true, pause: true, stopp: true }, "zwischen zwei Aufrufen");
  L.liveLaeuft.value = { client: "Claude", text: "Quader" };
  assert.deepEqual(knoepfe(render(<AgentLeiste />)), { leiste: true, pause: true, stopp: true }, "während eines Aufrufs");
  L.liveLaeuft.value = null;
  // 20 s Ruhe: ohne Client aus, mit verbundenem Client bleibt sie (mit Pause/Stopp)
  L.liveAktivitaet.value = Date.now() - 60_000;
  assert.equal(knoepfe(render(<AgentLeiste />)).leiste, false);
  fernClients.value = [{ id: 1, name: "formwerk-mcp/claude-code" }];
  assert.deepEqual(knoepfe(render(<AgentLeiste />)), { leiste: true, pause: true, stopp: true });
  // nur verbunden: klein (kein Tempo, Zeiger, Schrittliste), damit sie die Ansicht-Knöpfe nicht verdeckt (magnet.spec)
  const ruhig = render(<AgentLeiste />);
  assert.ok(ruhig.includes("kompakt") && ruhig.includes("Claude verbunden") && !ruhig.includes('data-testid="agent-tempo"') && !ruhig.includes('data-testid="agent-liste-schalter"'), "kompakt");
  L.liveAktivitaet.value = 0; // × (vom Nutzer geschlossen)
  assert.equal(knoepfe(render(<AgentLeiste />)).leiste, false);
  // gestoppt: statt Pause/Stopp „Claude darf weiter“
  L.liveAktivitaet.value = Date.now();
  L.liveGestoppt.value = true;
  const h = render(<AgentLeiste />);
  assert.ok(h.includes('data-testid="agent-freigeben"') && !knoepfe(h).pause && !knoepfe(h).stopp);
  L.liveGestoppt.value = false;
  fernClients.value = [];
  L.liveSchritte.value = [];
  L.liveBuehne.value = null;
});

await schlaf();
console.log(`\nAlle ${n} Oberflächen-2.0-Tests bestanden.`);
process.exit(0);
