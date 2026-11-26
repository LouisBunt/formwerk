// Hilfe, Tooltips, Einführung (1.0) ohne Browser: Tooltip-Inhalt und -Lage (app/hilfe/tipp.ts), Tooltip-Abdeckung aller
// Werkzeug-Knöpfe in den vier Anordnungen (SSR der ganzen App2), Tastenkürzel-Tabelle aus der wirksamen Belegung,
// Inhalt und Suche des Hilfe-Fensters, Kontext-Hilfe über F1, Leerzustand mit den gebundenen Tasten, Tour-Schritte und
// deren Ziele in jeder Anordnung, Einstellung „Einführung beim Start“ (auch im Testmodus nur auf Wunsch).
// Aufruf aus formwerk/ (wie test:rahmen-ui):
//   vite build --ssr scripts/hilfe-test.tsx --outDir .ui-test/hilfe --emptyOutDir && node .ui-test/hilfe/hilfe-test.js

import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { Zustand } from "../src/szene/szene.ts";

const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v), removeItem: (k: string) => void speicher.delete(k) } });
Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [], querySelector: () => null, activeElement: null } });

const S = await import("../src/daten/schema.ts");
const T = await import("../src/befehle/tasten.ts");
const R = await import("../src/befehle/rahmen.ts");
const Reg = await import("../src/befehle/register.ts");
const E = await import("../src/zustand/einstellungen.ts");
const Tast = await import("../src/app/tastatur.ts");
const Z = await import("../src/app/zustand.ts");
const H = await import("../src/app/hilfe/zustand.ts");
const I = await import("../src/app/hilfe/inhalt.ts");
const Tp = await import("../src/app/hilfe/tipp.ts");
const Tour = await import("../src/app/hilfe/tour.ts");
const L = await import("../src/app/ui/leisten.ts");
const { anordnungSetzen, reiterSetzen } = await import("../src/app/ui/anordnung.ts");
const { tasteAnzeige } = await import("../src/app/ui/ReglerPanel.tsx");
const { App2 } = await import("../src/app/ui/App2.tsx");
const { Titelleiste, Befehlsleiste } = await import("../src/app/ui/Kopf.tsx");
const { Outliner, Szenenbaum } = await import("../src/app/ui/Seiten.tsx");
const { HilfeFenster } = await import("../src/app/ui/Hilfe.tsx");
const { Einfuehrung, LeerHinweis } = await import("../src/app/ui/Einfuehrung.tsx");
const { tippFuer, tippTaste } = await import("../src/app/ui/Tooltip.tsx");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { NETZ_BEFEHLE } = await import("../src/netz/befehle.ts");
katalogAnmelden();
for (const b of NETZ_BEFEHLE) if (!Reg.befehl(b.id)) Reg.befehlAnmelden(b);
H.hilfeAnmelden();
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => Z.zustand.peek() as Zustand, uebernehmen: () => {} });

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const ev = (key: string, code: string, m: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; target: unknown }> = {}) =>
  ({ key, code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, target: null, preventDefault() {}, stopPropagation() {}, ...m }) as unknown as KeyboardEvent;
const zuruecksetzen = () => (E.einstellungen.value = S.einstellungenLesen({}));
const finden = Reg.befehl;

// ── SSR-HTML: Knöpfe mit Attributen ───────────────────────────────────────────────────────────────────────────────
const ENT: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&#39;": "'", "&#x27;": "'" };
const entschluesseln = (t: string) => t.replace(/&(quot|amp|lt|gt|#39|#x27);/g, (m) => ENT[m] ?? m);
const entschluesselt = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
interface Knopf {
  attr: Record<string, string>;
  text: string;
  roh: string;
}
function knoepfe(html: string): Knopf[] {
  return [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => {
    const attr: Record<string, string> = {};
    for (const a of m[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attr[a[1]] = entschluesseln(a[2] ?? "");
    return { attr, text: entschluesseln(m[2].replace(/<[^>]+>/g, "")).trim(), roh: m[0].slice(0, 160) };
  });
}
// Dieselbe Regel wie Tooltip.tsx tippFuer – nur aus den SSR-Attributen
const tippAus = (k: Knopf) => Tp.tippInhalt({ befehl: k.attr["data-befehl"], tip: k.attr["data-tip"], titel: k.attr.title, name: k.attr["data-tip-name"], taste: k.attr["data-tip-taste"] }, finden, tippTaste);

// ══ Tooltip-Inhalt ════════════════════════════════════════════════════════════════════════════════════════════════
await test("Tooltip: Katalog-Befehl zeigt Name, Taste (wirksame Belegung) und Kurzbeschreibung; ein Sperrgrund kommt dazu, die alte Titel-Kopie nicht", () => {
  const b = finden("koerper.hochziehen")!;
  const t = Tp.tippInhalt({ befehl: b.id }, finden, tippTaste)!;
  assert.equal(t.name, b.name);
  assert.equal(t.text, b.beschreibung);
  assert.equal(t.taste, "E");
  // alte title-Kopie („Name (Taste) – Beschreibung“) wird nicht doppelt gezeigt
  assert.equal(Tp.tippInhalt({ befehl: b.id, titel: `${b.name} (e) – ${b.beschreibung}` }, finden, tippTaste)!.extra, undefined);
  assert.equal(Tp.tippInhalt({ befehl: b.id, titel: "Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc" }, finden, tippTaste)!.extra, "Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc");
  // Rückgängig: Katalog + der Schritt als Zusatz
  const u = Tp.tippInhalt({ befehl: "bearbeiten.rueckgaengig", titel: "Rückgängig: Quader" }, finden, tippTaste)!;
  assert.deepEqual([u.name, u.taste, u.extra], ["Rückgängig", "Strg+Z", "Rückgängig: Quader"]);
  // Umbelegt → der Tooltip zeigt die neue Taste
  E.tastenSetzen(T.tasteSetzen([], "koerper.hochziehen", "ansicht", "Umschalt+h"));
  assert.equal(Tp.tippInhalt({ befehl: b.id }, finden, tippTaste)!.taste, "⇧H");
  zuruecksetzen();
});
await test("Tooltip: eigener Text – Taste in Klammern wird Kürzel, andere Klammern bleiben Text; leer = kein Tooltip", () => {
  assert.deepEqual(Tp.tippInhalt({ titel: "Alles zeigen (Pos1)" }, finden, tippTaste), { name: "Alles zeigen", taste: "Pos1" });
  assert.deepEqual(Tp.tippInhalt({ titel: "Körper wählen (1)" }, finden, tippTaste), { name: "Körper wählen", taste: "1" });
  assert.deepEqual(Tp.tippInhalt({ titel: "Nicht gespeichert (Strg+S)" }, finden, tippTaste), { name: "Nicht gespeichert", taste: "Strg+S" });
  assert.deepEqual(Tp.tippInhalt({ titel: "Exportieren (STL, 3MF, STEP …)" }, finden, tippTaste), { name: "Exportieren (STL, 3MF, STEP …)" });
  assert.deepEqual(Tp.tippInhalt({ titel: "Verbunden: a\nEsc bricht ab" }, finden, tippTaste), { text: "Verbunden: a\nEsc bricht ab" });
  assert.deepEqual(Tp.tippInhalt({ name: "Befehl suchen", taste: "Leertaste / Strg+K", tip: "Tippen …" }, finden, tippTaste), { name: "Befehl suchen", taste: "Leertaste / Strg+K", text: "Tippen …" });
  assert.equal(Tp.tippInhalt({ titel: "  " }, finden, tippTaste), null);
  assert.equal(Tp.tippInhalt({}, finden, tippTaste), null);
  // Interne Befehle zeigen nur den eigenen Text
  assert.deepEqual(Tp.tippInhalt({ befehl: "skizze.ziehen", titel: "Ziehen" }, finden, tippTaste), { name: "Ziehen" });
  assert.equal(Tp.TIPP_VERZOEGERUNG, 400);
});
await test("Tooltip-Lage: unter dem Knopf, unten am Rand darüber, nie aus dem Fenster (1000 Zufallslagen)", () => {
  const f = { breite: 1280, hoehe: 800 };
  const g = { breite: 240, hoehe: 60 };
  const mitte = Tp.tippLage({ left: 600, top: 100, right: 640, bottom: 124 }, g, f);
  assert.deepEqual(mitte, { x: 500, y: 132, oben: false });
  const unten = Tp.tippLage({ left: 600, top: 770, right: 640, bottom: 794 }, g, f);
  assert.equal(unten.oben, true);
  assert.equal(unten.y, 770 - 8 - 60);
  assert.equal(Tp.tippLage({ left: 0, top: 0, right: 20, bottom: 20 }, g, f).x, Tp.TIPP_RAND, "links an den Rand");
  assert.equal(Tp.tippLage({ left: 1270, top: 0, right: 1280, bottom: 20 }, g, f).x, 1280 - 240 - Tp.TIPP_RAND, "rechts an den Rand");
  let zufall = 7;
  const z = () => ((zufall = (zufall * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 1000; i++) {
    const w = 20 + z() * 200, h = 10 + z() * 60, x = z() * (f.breite - w), y = z() * (f.hoehe - h);
    const gr = { breite: 80 + z() * 220, hoehe: 24 + z() * 120 };
    const l = Tp.tippLage({ left: x, top: y, right: x + w, bottom: y + h }, gr, f);
    assert.ok(l.x >= Tp.TIPP_RAND - 0.5 && l.x + gr.breite <= f.breite - Tp.TIPP_RAND + 0.5, `x ${l.x}`);
    assert.ok(l.y >= Tp.TIPP_RAND - 0.5 && l.y + gr.hoehe <= f.hoehe - Tp.TIPP_RAND + 0.5, `y ${l.y}`);
  }
});

// ══ Abdeckung: jeder Werkzeug-Knopf hat einen Tooltip ═══════════════════════════════════════════════════════════════
await test("Abdeckung (Katalog): jedes Werkzeug jeder Leiste (Reiter, Klassisch, Kontext) hat Name und Kurzbeschreibung", () => {
  const alle = Reg.alleBefehle();
  const inLeisten = new Set<string>();
  for (const r of L.REITER) for (const a of L.reiterInhalt(r, alle)) for (const b of a.befehle) inLeisten.add(b.id);
  for (const k of L.kategorienInhalt(alle)) for (const b of k.befehle) inLeisten.add(b.id);
  for (const b of alle) if (b.kontext) inLeisten.add(b.id);
  assert.ok(inLeisten.size > 40, `nur ${inLeisten.size}`);
  for (const id of inLeisten) {
    const t = Tp.tippInhalt({ befehl: id }, finden, tippTaste);
    assert.ok(t?.name && t.text && t.text.length >= 8, `${id}: Tooltip ohne Name/Beschreibung`);
  }
});
// Knöpfe der Leisten, die immer einen Tooltip brauchen (Werkzeuge, Chips, Symbolknöpfe); Textknöpfe der Menüleiste und
// Dialoge sprechen für sich
const WERKZEUG = /\b(w-bk|wz-zeile|at-zeile|vorschlag|gf-chip|chip|wb-reiter|w-modus|hilfe-knopf|kopf-suche|suche-knopf|wb-suche|knopf-primaer)\b/;
const ANORDNUNGEN = ["werkstatt", "werkbank", "gefuehrt", "klassisch"] as const;
await test("Abdeckung (SSR): in allen vier Anordnungen hat jeder sichtbare Werkzeug- und Symbolknopf einen Tooltip-Text", () => {
  let geprueft = 0;
  const fehlt: string[] = [];
  const pruefen = (html: string, wo: string) => {
    for (const k of knoepfe(html)) {
      const werkzeug = WERKZEUG.test(k.attr.class ?? "") || "data-befehl" in k.attr;
      const symbol = k.text.length <= 2; // ↶ ↷ ☰ ? ✕ ⛶ …
      if (!werkzeug && !symbol) continue;
      geprueft++;
      const t = tippAus(k);
      if (!t || !(t.name || t.text)) fehlt.push(`${wo}: ${k.roh}`);
      if (k.attr["data-befehl"]) assert.ok(finden(k.attr["data-befehl"]), `${wo}: data-befehl „${k.attr["data-befehl"]}“ gibt es nicht`);
    }
  };
  for (const a of ANORDNUNGEN) {
    anordnungSetzen(a);
    if (a === "werkstatt") for (const r of L.REITER) (reiterSetzen(r.id), pruefen(render(<App2 />), `${a}/${r.id}`));
    else pruefen(render(<App2 />), a);
  }
  zuruecksetzen();
  assert.deepEqual(fehlt, [], `ohne Tooltip:\n${fehlt.join("\n")}`);
  assert.ok(geprueft > 80, `nur ${geprueft} Knöpfe geprüft`);
});
await test("„?“-Hilfe-Knopf steht in jedem Kopf (Werkstatt, Werkbank, Geführt, Klassisch) und trägt hilfe.zeigen", () => {
  for (const a of ANORDNUNGEN) {
    anordnungSetzen(a);
    const h = render(<App2 />);
    const k = knoepfe(h).filter((x) => "data-hilfe-knopf" in x.attr);
    assert.equal(k.length, 1, `${a}: ${k.length} Hilfe-Knöpfe`);
    assert.equal(k[0].attr["data-befehl"], "hilfe.zeigen");
    assert.equal(tippAus(k[0])!.taste, "F1", a);
  }
  zuruecksetzen();
});

// ══ Tastenkürzel aus den Bindungen ══════════════════════════════════════════════════════════════════════════════
await test("Kürzel-Tabelle: jede Standard-Bindung steht in ihrer Ebene, jeder Name ist lesbar, Reihenfolge Immer → Ansicht → Befehl", () => {
  const g = I.kuerzelTabelle(T.STANDARD, finden, tasteAnzeige);
  assert.deepEqual(g.map((x) => x.ebene), ["global", "ansicht", "befehl"]);
  assert.deepEqual(g.map((x) => x.name), ["Immer", "Ohne laufenden Befehl", "Während eines Befehls"]);
  for (const b of T.STANDARD) {
    const z = g.find((x) => x.ebene === b.ebene)!.zeilen.find((x) => x.befehl === b.befehl);
    assert.ok(z, `${b.ebene}|${b.befehl} fehlt`);
    assert.ok(z.tasten.includes(tasteAnzeige(b.taste)), `${b.befehl}: ${tasteAnzeige(b.taste)} fehlt in ${z.tasten}`);
    assert.notEqual(z.name, b.befehl, `${b.befehl}: ohne Namen`);
  }
  const zeilen = g.flatMap((x) => x.zeilen.map((z) => `${x.ebene}|${z.befehl}`));
  assert.equal(new Set(zeilen).size, zeilen.length, "je Ebene und Befehl eine Zeile");
  assert.equal(zeilen.length, new Set(T.STANDARD.map((b) => `${b.ebene}|${b.befehl}`)).size);
  const suche = g[1].zeilen.find((z) => z.befehl === "befehle.suchen")!;
  assert.deepEqual(suche.tasten, ["Leertaste", "Strg+K"], "zwei Tasten in einer Zeile");
  assert.deepEqual(g[0].zeilen.find((z) => z.befehl === "bearbeiten.wiederholen")!.tasten, ["Strg+⇧Z", "Strg+Y"]);
});
await test("Kürzel-Tabelle folgt der eigenen Belegung: umbelegt zeigt nur die neue Taste, entfernt fällt die Zeile weg", () => {
  let eigene = T.tasteSetzen([], "befehle.suchen", "ansicht", "F7");
  eigene = T.tasteSetzen(eigene, "messen.abstand", "ansicht", "");
  const g = I.kuerzelTabelle(T.zusammenfuehren(T.STANDARD, eigene), finden, tasteAnzeige);
  const ansicht = g.find((x) => x.ebene === "ansicht")!;
  assert.deepEqual(ansicht.zeilen.find((z) => z.befehl === "befehle.suchen")!.tasten, ["F7"]);
  assert.equal(ansicht.zeilen.find((z) => z.befehl === "messen.abstand"), undefined);
  // Ein Befehl ohne Standardtaste, neu belegt, erscheint
  const q = I.kuerzelTabelle(T.zusammenfuehren(T.STANDARD, T.tasteSetzen([], "koerper.quader", "ansicht", "Umschalt+q")), finden, tasteAnzeige);
  assert.deepEqual(q[1].zeilen.find((z) => z.befehl === "koerper.quader")?.tasten, ["⇧Q"]);
  // Das Hilfe-Fenster zeigt dieselbe Tabelle aus der wirksamen Belegung
  E.tastenSetzen(eigene);
  H.hilfeZeigen({ abschnitt: "tasten" });
  const h = render(<HilfeFenster />);
  const zeile = h.slice(h.indexOf('data-testid="hilfe-eintrag-taste:ansicht|befehle.suchen"'), h.indexOf('data-testid="hilfe-eintrag-taste:ansicht|befehle.suchen"') + 400);
  assert.match(zeile, /<kbd>F7<\/kbd>/);
  assert.doesNotMatch(zeile, /Leertaste/);
  assert.doesNotMatch(h, /hilfe-eintrag-taste:ansicht\|messen\.abstand/);
  H.hilfeSchliessen();
  zuruecksetzen();
});

// ══ Inhalt und Suche ═════════════════════════════════════════════════════════════════════════════════════════════
const quellen = () => ({ befehle: Reg.alleBefehle(), belegung: E.belegung.peek(), finden, anzeige: tasteAnzeige, maus: "Mitte dreht" });
await test("Hilfe-Inhalt: fünf Abschnitte, jeder gefüllt; jedes Werkzeug des Katalogs hat seinen Eintrag; Platzhalter lösen sich auf", () => {
  const alle = I.hilfeEintraege(quellen());
  assert.deepEqual(I.ABSCHNITTE.map((a) => a.name), ["Erste Schritte", "Werkzeuge", "Tastenkürzel", "Drucken", "Fernsteuerung/MCP"]);
  for (const a of I.ABSCHNITTE) assert.ok(alle.filter((e) => e.abschnitt === a.id).length >= 4, a.id);
  for (const b of Reg.alleBefehle()) assert.ok(alle.some((e) => e.id === `befehl:${b.id}` && e.text === b.beschreibung), b.id);
  assert.equal(new Set(alle.map((e) => e.id)).size, alle.length, "Ids eindeutig");
  const taste = I.platzhalterTaste(E.belegung.peek(), tasteAnzeige);
  for (const e of alle) {
    for (const m of e.text.matchAll(/\{([^}]+)\}/g)) assert.ok(finden(m[1]) || I.AKTION_NAMEN[m[1]], `${e.id}: Platzhalter {${m[1]}} unbekannt`);
    const flach = I.textFlach(e.text, taste, (id) => finden(id)?.name ?? id);
    assert.doesNotMatch(flach, /[{}]/, e.id);
  }
  // Tasten im Text sind die gebundenen: Hochziehen „E“, Suche „Leertaste“
  const erstes = alle.find((e) => e.id === "erste:suche")!;
  assert.deepEqual(I.textTeile(erstes.text, taste, () => "")[0], { taste: "Leertaste" });
  assert.deepEqual(I.textTeile("{koerper.quader} hilft", taste, (id) => finden(id)!.name), [{ befehlName: "Quader" }, { text: " hilft" }], "ohne Taste: Name über die Suche");
  // Fernsteuerung nennt die MCP-Hilfe-Themen
  assert.match(alle.find((e) => e.id === "fern:themen")!.text, /arbeitsweise.*kosten/);
});
await test("Hilfe für Einsteiger: der Export-Eintrag nennt den Knopf, wie er heißt; Maße ändern und die Buchstaben neben den Einstellungen sind erklärt; „Das erste Teil“ nennt „Fertige Teile“ und den Reiter der Werkstatt; „Erzeuger“ steht in „Erste Schritte“ und „Drucken“ nur als dieser Reiter", () => {
  const alle = I.hilfeEintraege(quellen());
  const taste = I.platzhalterTaste(E.belegung.peek(), tasteAnzeige);
  const text = (id: string) => I.textFlach(alle.find((e) => e.id === id)!.text, taste, (x) => finden(x)?.name ?? x);
  assert.equal(alle.find((e) => e.id === "drucken:export")!.titel, "Für den Slicer speichern");
  assert.match(text("drucken:export"), /heißt in „Geführt“ „Für den Slicer speichern“/);
  assert.match(text("drucken:export"), /In den anderen Anordnungen heißt er „Exportieren“/);
  assert.match(text("erste:masse-aendern"), /Klick das Teil an und drück .*oder doppelklick es in der Liste „Deine Teile“/);
  assert.match(text("erste:buchstaben"), /Buchstabe.*Abkürzung für die Tastatur.*mit Umschalt zur vorigen.*anklicken/);
  // „Das erste Teil“ gilt in jeder Anordnung: „Fertige Teile“ heißt der Bereich in „Geführt“, „Erzeuger“ der Reiter der
  // Werkstatt – genannt wie bei „Maße eines Teils später ändern“ („Deine Teile“ (Werkstatt: „Szene“))
  assert.ok(
    text("erste:erstes-teil").includes("Fertige Teile wie Quader, Gehäuse oder Gridfinity-Behälter findest du unter „Fertige Teile“ (Werkstatt: „Erzeuger“) und in der Suche."),
    text("erste:erstes-teil"),
  );
  assert.match(text("erste:masse-aendern"), /„Deine Teile“ \(Werkstatt: „Szene“\)/);
  assert.ok(L.REITER.some((x) => x.name === "Erzeuger"), "„Erzeuger“ ist der Name eines Werkstatt-Reiters");
  for (const e of alle.filter((x) => x.abschnitt === "erste-schritte" || x.abschnitt === "drucken")) assert.doesNotMatch(`${e.titel} ${text(e.id)}`.replaceAll("(Werkstatt: „Erzeuger“)", ""), /Erzeuger/, e.id);
});
await test("Hilfe: „Rückgängig und Speichern“ und der Export-Eintrag trennen das Projekt zum Weiterbearbeiten von der Datei für den Slicer", () => {
  const alle = I.hilfeEintraege(quellen());
  const taste = I.platzhalterTaste(E.belegung.peek(), tasteAnzeige);
  const text = (id: string) => I.textFlach(alle.find((e) => e.id === id)!.text, taste, (x) => finden(x)?.name ?? x);
  assert.match(text("erste:verlauf"), /speichert das Projekt.*zum Weiterbearbeiten/);
  assert.match(text("erste:verlauf"), /Die Datei für den Slicer ist etwas anderes.*Für den Slicer speichern.*sonst „Exportieren“/);
  assert.match(text("drucken:export"), /Projekt \(zum Weiterbearbeiten\) und die Datei für den Slicer \(zum Drucken\) sind zweierlei/);
  assert.match(text("drucken:export"), /sichert das Projekt, der Export schreibt die Druckdatei/);
});
await test("Hilfe-Suche: über alle Abschnitte, Titel zuerst, jedes Wort muss passen, Umlaute egal", () => {
  const alle = I.hilfeEintraege(quellen());
  const taste = I.platzhalterTaste(E.belegung.peek(), tasteAnzeige);
  const s = (q: string) => I.hilfeSuchen(alle, q, (t) => I.textFlach(t, taste, (id) => finden(id)?.name ?? id)).map((e) => e.id);
  assert.equal(s("hochziehen")[0], "befehl:koerper.hochziehen");
  assert.ok(s("slicer").includes("drucken:export"));
  assert.ok(s("fillet").includes("befehl:bearbeiten.rundung"), "englische Suchbegriffe");
  assert.ok(s("strg+z").some((id) => id === "taste:global|bearbeiten.rueckgaengig"), "Tasten");
  assert.ok(s("einfuhrung").includes("erste:tour"), "ohne Umlaut");
  assert.ok(s("claude").includes("fern:was"));
  assert.deepEqual(s("quader xyzzy"), [], "jedes Wort muss passen");
  assert.equal(s("").length, alle.length);
  assert.equal(I.eintragFuerBefehl(alle, "bearbeiten.fase")?.id, "befehl:bearbeiten.fase");
  assert.equal(I.eintragFuerBefehl(alle, null), null);
});
await test("SSR Hilfe-Fenster: Suche, Abschnitte, Werkzeug-Eintrag mit Taste, „Einführung starten“; zu = nichts", () => {
  assert.equal(render(<HilfeFenster />), "");
  H.hilfeZeigen();
  let h = render(<HilfeFenster />);
  assert.match(h, /data-testid="hilfe-fenster"[^>]*data-abschnitt="erste-schritte"/);
  for (const a of I.ABSCHNITTE) assert.match(h, new RegExp(`data-testid="hilfe-abschnitt-${a.id}"`));
  assert.match(h, /data-testid="hilfe-suche"/);
  assert.match(h, /data-testid="hilfe-tour"/);
  assert.match(h, /<kbd>Leertaste<\/kbd><span> öffnet die Befehlssuche/);
  H.hilfeZeigen({ abschnitt: "werkzeuge" });
  h = render(<HilfeFenster />);
  assert.match(h, /data-testid="hilfe-eintrag-befehl:koerper.hochziehen"/);
  assert.match(h, /class="h-gruppe">Grundkörper</);
  H.hilfeSchliessen();
});

// ══ Kontext-Hilfe (F1) ═══════════════════════════════════════════════════════════════════════════════════════════
await test("F1: ohne Werkzeug „Erste Schritte“; bei laufendem Werkzeug dessen Eintrag; über einem Werkzeug-Knopf dessen Eintrag; auch im Feld", () => {
  const offen = () => H.hilfeOffen.peek();
  H.hilfeOffen.value = null;
  Tast.tasteGedrueckt(ev("F1", "F1"));
  assert.deepEqual([offen()?.abschnitt, offen()?.eintrag], ["erste-schritte", null]);
  H.hilfeOffen.value = null;
  R.aktiv.value = { id: "bearbeiten.rundung", name: "Rundung", quelle: "nutzer" };
  // Fokus in einem Zahlenfeld: F1 gehört trotzdem der Hilfe
  Tast.tasteGedrueckt(ev("F1", "F1", { target: { tagName: "INPUT", closest: () => null } }));
  assert.deepEqual([offen()?.abschnitt, offen()?.eintrag], ["werkzeuge", "befehl:bearbeiten.rundung"]);
  R.aktiv.value = null;
  H.tippBefehl.value = "koerper.bohrung";
  Tast.tasteGedrueckt(ev("F1", "F1"));
  assert.equal(offen()?.eintrag, "befehl:koerper.bohrung");
  H.tippBefehl.value = null;
  // Umbelegt: F2 statt F1
  E.tastenSetzen(T.tasteSetzen([], "hilfe.zeigen", "global", "F2"));
  H.hilfeOffen.value = null;
  Tast.tasteGedrueckt(ev("F1", "F1"));
  assert.equal(offen(), null, "F1 ist frei");
  Tast.tasteGedrueckt(ev("F2", "F2"));
  assert.ok(offen());
  H.hilfeOffen.value = null;
  zuruecksetzen();
});
await test("Befehlssuche findet „Hilfe“ und „Einführung“ (gebaut, nicht in den Leisten); Menü Hilfe hat Hilfe, Einführung, Tastenkürzel", () => {
  assert.equal(Reg.suchen("hilfe")[0]?.id, "hilfe.zeigen");
  assert.equal(Reg.suchen("einführung")[0]?.id, "hilfe.einfuehrung");
  assert.ok(Reg.suchen("tour").some((b) => b.id === "hilfe.einfuehrung"));
  for (const id of ["hilfe.zeigen", "hilfe.einfuehrung"]) {
    const b = finden(id)!;
    assert.ok(b.direkt && b.nichtInLeiste, id);
  }
  Tast.menueOffen.value = 3;
  const m = render(<Titelleiste />);
  Tast.menueOffen.value = null;
  for (const t of ["menue-eintrag-hilfe.zeigen", "menue-eintrag-hilfe.einfuehrung", "menue-eintrag-tastenkuerzel", "menue-eintrag-tasten-aendern"]) assert.match(m, new RegExp(`data-testid="${t}"`), t);
  assert.match(m, /Einführung starten/);
  Tast.aktionAusfuehren("hilfe.zeigen");
  assert.ok(H.hilfeOffen.value);
  Tast.aktionAusfuehren("hilfe.einfuehrung");
  assert.equal(H.tourSchritt.value, 0);
  assert.equal(H.hilfeOffen.value, null, "Tour schließt die Hilfe");
  H.tourBeenden();
  zuruecksetzen();
});

// ══ Leerzustand ══════════════════════════════════════════════════════════════════════════════════════════════════
await test("Leere Szene: Hinweis nennt die gebundenen Such-Tasten (Leertaste / Strg+K), F1 und die Maus; umbelegt die neue Taste", () => {
  let h = render(<LeerHinweis />);
  assert.match(h, /<kbd>Leertaste<\/kbd><\/span><span> \/ <kbd>Strg\+K<\/kbd><\/span> Befehl suchen …/);
  assert.match(h, /<kbd>F1<\/kbd> Hilfe/);
  assert.match(h, /Mitte dreht/);
  E.tastenSetzen(T.tasteSetzen([], "befehle.suchen", "ansicht", "F7"));
  h = render(<LeerHinweis />);
  assert.match(h, /<kbd>F7<\/kbd><\/span> Befehl suchen/);
  assert.doesNotMatch(h, /Leertaste/);
  zuruecksetzen();
});

// ══ Einführung ═══════════════════════════════════════════════════════════════════════════════════════════════════
await test("Tour: 5–7 Schritte (Suche, Zeichnen, Hochziehen, Teileliste, Export, Hilfe); jeder findet in jeder Anordnung ein echtes Element", () => {
  assert.ok(Tour.TOUR.length >= 5 && Tour.TOUR.length <= 7);
  assert.deepEqual(Tour.TOUR.map((s) => s.id), ["suche", "zeichnen", "hochziehen", "szene", "export", "hilfe"]);
  // Auswahl → Attribut-Probe im SSR-HTML (nur die Formen, die die Tour benutzt)
  const passt = (html: string, sel: string) => {
    let m = /^\[([\w-]+)\]$/.exec(sel);
    if (m) return new RegExp(`\\s${m[1]}(=|\\s|>)`).test(html);
    m = /^\[([\w-]+)\^="([^"]+)"\]$/.exec(sel);
    if (m) return html.includes(`${m[1]}="${m[2]}`);
    m = /^\[([\w-]+)="([^"]+)"\]$/.exec(sel);
    if (m) return html.includes(`${m[1]}="${m[2]}"`);
    throw new Error(`Auswahl ${sel} nicht prüfbar`);
  };
  for (const a of ANORDNUNGEN) {
    anordnungSetzen(a);
    const h = render(<App2 />);
    for (const s of Tour.TOUR) assert.ok(s.ziele.some((z) => passt(h, z)), `${a}: Schritt ${s.id} ohne Ziel`);
  }
  // Werkstatt: jeder Schritt trifft sein erstes (genaues) Ziel
  anordnungSetzen("werkstatt");
  const w = render(<App2 />);
  for (const s of Tour.TOUR) assert.ok(passt(w, s.ziele[0]), `Werkstatt: ${s.id} → ${s.ziele[0]}`);
  zuruecksetzen();
});
await test("Tour-Lage: rechts neben, sonst unter/über dem Element, ohne Element mittig, immer im Fenster", () => {
  const f = { breite: 1400, hoehe: 900 };
  const k = { breite: 340, hoehe: 180 };
  assert.deepEqual(Tour.tourLage(null, k, f), { x: 530, y: 360 });
  const links = Tour.tourLage({ left: 10, top: 300, right: 250, bottom: 600 }, k, f);
  assert.equal(links.x, 250 + Tour.TOUR_ABSTAND, "rechts daneben");
  const kopf = Tour.tourLage({ left: 900, top: 6, right: 1150, bottom: 30 }, k, f);
  assert.equal(kopf.y, 30 + Tour.TOUR_ABSTAND, "flaches Element: darunter");
  const ecke = Tour.tourLage({ left: 1300, top: 860, right: 1390, bottom: 890 }, k, f);
  assert.ok(ecke.x + k.breite <= f.breite - Tour.TOUR_RAND && ecke.y + k.hoehe <= f.hoehe - Tour.TOUR_RAND && ecke.y >= Tour.TOUR_RAND);
});
await test("Tour: Karte mit Zähler und Tasten; Fertig/Überspringen speichern „nicht mehr zeigen“; modal für die Tastatur (Tasten der Karte: e2e/hilfe.spec.ts)", () => {
  zuruecksetzen();
  assert.equal(E.einstellungen.value.einfuehrung, true, "Standard: beim Start zeigen");
  let danach = 0;
  H.tourStarten({ danach: () => danach++ });
  assert.equal(H.tourSchritt.value, 0);
  assert.ok(Tast.rahmenModal(), "Tour ist modal");
  Z.sucheOffen.value = false;
  Tast.tasteGedrueckt(ev(" ", "Space"));
  assert.equal(Z.sucheOffen.value, false, "Leertaste öffnet während der Tour nicht die Suche");
  const h = render(<Einfuehrung />);
  assert.match(h, /data-testid="tour"[^>]*data-schritt="suche"/);
  assert.match(h, /Einführung · 1 \/ 6/);
  assert.match(h, /<kbd>Leertaste<\/kbd><span> öffnet die Befehlssuche/);
  assert.match(h, /data-testid="tour-ueberspringen"/);
  H.tourBeenden();
  assert.equal(H.tourSchritt.value, null);
  assert.equal(E.einstellungen.value.einfuehrung, false, "gespeichert: nicht mehr zeigen");
  assert.equal(danach, 1, "danach (Startfenster) läuft");
  assert.ok(!Tast.rahmenModal());
  // Beim Start: nur wenn eingeschaltet; im Testmodus zusätzlich nur auf Wunsch des Tests
  assert.equal(H.einfuehrungBeimStart(false), false);
  E.einstellen("einfuehrung", true);
  assert.equal(H.einfuehrungBeimStart(false), true);
  assert.equal(H.einfuehrungBeimStart(true), false, "Testmodus: aus");
  localStorage.setItem(H.EINFUEHRUNG_TEST, "an");
  assert.equal(H.einfuehrungBeimStart(true), true, "Testmodus mit Schalter: an");
  E.einstellen("einfuehrung", false);
  assert.equal(H.einfuehrungBeimStart(true), false, "einmal gesehen: auch im Test nicht wieder");
  speicher.delete(H.EINFUEHRUNG_TEST);
  // Schema: fehlt/kaputt → an
  assert.equal(S.einstellungenLesen({}).einfuehrung, true);
  assert.equal(S.einstellungenLesen({ einfuehrung: "ja" }).einfuehrung, true);
  assert.equal(S.einstellungenLesen({ einfuehrung: false }).einfuehrung, false);
  // Allgemein zurücksetzen schaltet sie wieder ein
  E.bereichZuruecksetzen("allgemein");
  assert.equal(E.einstellungen.value.einfuehrung, true);
  zuruecksetzen();
});
await test("Tooltip-Komponente liest dieselben Attribute wie der Test (data-befehl, data-tip, title, data-tip-titel)", () => {
  const el = (d: Record<string, string>, titel?: string) => ({ dataset: d, getAttribute: (k: string) => (k === "title" ? (titel ?? null) : null) }) as unknown as Element;
  assert.equal(tippFuer(el({ befehl: "bearbeiten.fase" }))!.name, "Fase");
  assert.deepEqual(tippFuer(el({}, "Alles zeigen (Pos1)")), { name: "Alles zeigen", taste: "Pos1" });
  assert.deepEqual(tippFuer(el({ tipTitel: "Ausblenden" })), { name: "Ausblenden" }, "title beim Überfahren weggenommen");
  assert.deepEqual(tippFuer(el({ tipName: "Befehl suchen", tipTaste: "Leertaste", tip: "x" })), { name: "Befehl suchen", taste: "Leertaste", text: "x" });
});

await test("Hilfe-Fenster zeigt in „Geführt“ bei Werkzeugen mit Anleitung „So geht's in „Geführt“:“ mit Schritten und Beispiel – ohne Anleitung keinen Block", () => {
  anordnungSetzen("gefuehrt");
  H.hilfeZeigen({ befehl: "koerper.quader" });
  let h = render(<HilfeFenster />);
  assert.match(h, /data-testid="hilfe-anleitung-koerper.quader"/);
  assert.match(h, /So geht's in „Geführt“:/);
  assert.match(h, /Klick unter „Fertige Teile“ auf „Quader“\./);
  assert.match(h, /Beispiel: Quader 40 × 20 × 15 mm/);
  // Gegenprobe: ein Werkzeug ohne Anleitung hat den Block nicht
  H.hilfeZeigen({ befehl: "kurven.polylinie" });
  h = render(<HilfeFenster />);
  assert.match(h, /data-testid="hilfe-eintrag-befehl:kurven.polylinie"/);
  assert.doesNotMatch(h, /data-testid="hilfe-anleitung-kurven.polylinie"/);
  H.hilfeSchliessen();
  zuruecksetzen();
});

await test("Hilfe-Fenster: in Werkstatt, Werkbank und Klassisch keine „So geht's in „Geführt“:“-Blöcke und keine Suchtreffer auf ihre Schritte und Beispiele – „Übung starten“ bleibt überall", () => {
  // Zwei Wörter, die es nur in den Anleitungen gibt: „Vierteldrehung“ nur in einem Schritt (Drehen), „angeschrägt“ nur
  // im Beispiel (Fase). Die Vorbedingung prüft der Test selbst – ändert sich ein Text, sagt er, welches Wort zu tauschen ist.
  const roh = I.hilfeEintraege(quellen());
  const taste = I.platzhalterTaste(E.belegung.peek(), tasteAnzeige);
  const flach = (t: string) => I.textFlach(t, taste, (id) => finden(id)?.name ?? id);
  const glatt = (t: string) => Reg.normal(t).replaceAll("ae", "a").replaceAll("oe", "o").replaceAll("ue", "u");
  const ohneAnleitung = (e: (typeof roh)[number]) => glatt([e.titel, e.unter ?? "", flach(e.text), ...(e.tasten ?? []), ...(e.suchbegriffe ?? []), e.befehl ?? ""].join(" "));
  const schritteVon = (e: (typeof roh)[number]) => glatt((e.schritte ?? []).map(flach).join(" "));
  const beispielVon = (e: (typeof roh)[number]) => glatt(e.beispiel ?? "");
  const proben = [
    { wort: "Vierteldrehung", eintrag: "befehl:transform.drehen", in: "Schritt" },
    { wort: "angeschrägt", eintrag: "befehl:bearbeiten.fase", in: "Beispiel" },
  ] as const;
  for (const p of proben) {
    const w = glatt(p.wort);
    const da = (e: (typeof roh)[number]) => (p.in === "Schritt" ? schritteVon(e) : beispielVon(e)).includes(w);
    const anderswo = (e: (typeof roh)[number]) => ohneAnleitung(e).includes(w) || (p.in === "Schritt" ? beispielVon(e) : schritteVon(e)).includes(w);
    assert.deepEqual(roh.filter(da).map((e) => e.id), [p.eintrag], `„${p.wort}“ steht genau in einem ${p.in} von ${p.eintrag}`);
    assert.deepEqual(roh.filter(anderswo).map((e) => e.id), [], `„${p.wort}“ steht auch außerhalb dieses ${p.in}s – ein anderes Wort wählen`);
  }
  const nurSchritt = "Klick unter „Fertige Teile“ auf „Quader“"; // steht nur in der Anleitung des Quaders
  for (const a of ["werkstatt", "werkbank", "klassisch", "gefuehrt"] as const) {
    anordnungSetzen(a);
    H.hilfeZeigen({ befehl: "koerper.quader" });
    let h = render(<HilfeFenster />);
    assert.match(h, /data-testid="hilfe-eintrag-befehl:koerper.quader"/, a);
    if (a === "gefuehrt") {
      assert.match(h, /data-testid="hilfe-anleitung-koerper.quader"/);
      assert.match(h, /So geht's in „Geführt“:/);
    } else {
      assert.doesNotMatch(h, /data-testid="hilfe-anleitung-/, `${a}: kein Anleitungsblock`);
      assert.doesNotMatch(h, /So geht's in/, a);
      assert.doesNotMatch(h, new RegExp(nurSchritt), `${a}: keine Schritte`);
    }
    H.hilfeSchliessen();
    // Die Suche des Fensters: in „Geführt“ ein Treffer je Wort (der Eintrag mit der Anleitung), sonst keiner
    for (const p of proben) {
      H.hilfeZeigen({ suche: p.wort });
      h = render(<HilfeFenster />);
      if (a === "gefuehrt") {
        assert.match(h, /data-testid="hilfe-treffer">1 Treffer</, `${a}: „${p.wort}“`);
        assert.match(h, new RegExp(`data-testid="hilfe-eintrag-${p.eintrag}"`), `${a}: „${p.wort}“ findet ${p.eintrag}`);
      } else {
        assert.match(h, new RegExp(`data-testid="hilfe-treffer">Nichts zu „${p.wort}“ gefunden`), `${a}: „${p.wort}“ findet nichts`);
        assert.doesNotMatch(h, /data-testid="hilfe-eintrag-/, `${a}: „${p.wort}“ – kein Eintrag`);
      }
      H.hilfeSchliessen();
    }
    H.hilfeZeigen({ abschnitt: "erste-schritte" });
    h = render(<HilfeFenster />);
    assert.match(h, /data-testid="hilfe-uebung"/, `${a}: Übung starten`);
    H.hilfeSchliessen();
  }
  zuruecksetzen();
});

// Entscheidung zur Alltagssprache: die Beschreibung eines Werkzeugs bleibt in Werkstatt, Werkbank und Klassisch im
// Wortlaut des Katalogs; „Geführt“ zeigt die aus befehle/alltag.ts – in der Hilfe und im Tooltip
await test("Werkzeug-Beschreibung: Werkstatt, Werkbank und Klassisch im Wortlaut des Katalogs, „Geführt“ in Alltagssprache – Hilfe-Eintrag und Tooltip", () => {
  const b = finden("koerper.hochziehen")!;
  assert.equal(b.beschreibung, "Region oder Fläche zu einem Körper ziehen, mit Auto-Boolean");
  assert.equal(b.beschreibungAlltag, "Gezeichnete Fläche oder Fläche eines Teils zu einem Körper hochziehen – berührt sie ein Teil, wird es verbunden oder abgezogen");
  const el = { dataset: { befehl: b.id }, getAttribute: () => null } as unknown as Element;
  for (const a of ["werkstatt", "werkbank", "klassisch", "gefuehrt"] as const) {
    anordnungSetzen(a);
    const erwartet: string = a === "gefuehrt" ? b.beschreibungAlltag! : b.beschreibung;
    assert.equal(tippFuer(el)!.text, erwartet, `${a}: Tooltip`);
    H.hilfeZeigen({ befehl: b.id });
    const h = render(<HilfeFenster />);
    assert.ok(h.includes(entschluesselt(erwartet)), `${a}: Hilfe-Eintrag zeigt „${erwartet}“`);
    assert.ok(!h.includes(entschluesselt(a === "gefuehrt" ? b.beschreibung : b.beschreibungAlltag!)), `${a}: nicht die andere Fassung`);
    H.hilfeSchliessen();
  }
  zuruecksetzen();
});

// „Geführt“: der Leerzustand nennt nur Strg+K (die Leertaste öffnet dort keine Suche); Werkstatt wie bisher
await test("Leerzustand in „Geführt“ nennt Strg+K statt Leertaste; zurück in der Werkstatt wieder Leertaste und Strg+K", () => {
  anordnungSetzen("gefuehrt");
  let h = render(<LeerHinweis />);
  assert.match(h, /<kbd>Strg\+K<\/kbd>/);
  assert.doesNotMatch(h, /Leertaste/);
  // Gegenprobe: zurück in der Werkstatt steht die Leertaste wieder vorn
  anordnungSetzen("werkstatt");
  h = render(<LeerHinweis />);
  assert.match(h, /<kbd>Leertaste<\/kbd><\/span><span> \/ <kbd>Strg\+K<\/kbd><\/span> Befehl suchen …/);
  zuruecksetzen();
});

// „Geführt“: auch die festen Hinweise (leere Befehlsleiste, „Suche“-Knopf, leere Teileliste) nennen die wirksame Taste
await test("Leere Befehlsleiste und leere Teileliste nennen in „Geführt“ Strg+K, nie die Leertaste; Werkstatt, Werkbank und Klassisch wie bisher", () => {
  const hinweise = () => [render(<Befehlsleiste />), render(<Outliner />), render(<Szenenbaum />)];
  anordnungSetzen("gefuehrt");
  const [leiste, outliner, baum] = hinweise();
  assert.match(leiste, /Suche <kbd>Strg\+K<\/kbd>/, "Suchknopf der leeren Befehlsleiste");
  for (const h of [leiste, outliner, baum]) assert.doesNotMatch(h, /Leertaste/);
  for (const h of [outliner, baum]) assert.match(h, /Noch leer – Strg\+K drücken und „Rechteck“ oder „Quader“ wählen\./);
  // Gegenprobe: dieselben Hinweise in den übrigen Anordnungen, Zeichen für Zeichen wie vorher
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    anordnungSetzen(a);
    const [l, o, b] = hinweise();
    if (a !== "werkbank") assert.match(l, /Suche <kbd>Leertaste<\/kbd>/, `${a}: Suchknopf`);
    for (const h of [o, b]) assert.match(h, /Noch leer – Leertaste drücken und „Rechteck“ oder „Quader“ wählen\./, `${a}: Leer-Hinweis`);
  }
  // umbelegt: der Hinweis folgt der wirksamen Belegung
  anordnungSetzen("werkstatt");
  E.tastenSetzen(T.tasteSetzen([], "befehle.suchen", "ansicht", "F7"));
  const [lu, ou] = hinweise();
  assert.match(lu, /Suche <kbd>F7<\/kbd>/);
  assert.match(ou, /Noch leer – F7 drücken/);
  zuruecksetzen();
});

// „Geführt“ sagt „gezeichnete Flächen“ und beschreibt den Zustand der Skizze in Alltagssprache; Werkstatt wie vorher
await test("Gezeichnete Flächen in der Teileliste, Zustand der Skizze: Geführt in Alltagssprache, Werkstatt unverändert", async () => {
  const { regionen } = await import("../src/app/regionen.ts");
  const { statusText, statusTextAlltag } = await import("../src/skizze/modell.ts");
  regionen.value = [{ id: "region:a", handle: 1, ebene: { ursprung: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] }, kurven: [] }] as unknown as typeof regionen.value;
  anordnungSetzen("gefuehrt");
  assert.match(render(<Szenenbaum />), /· 1 gezeichnete Flächen/);
  assert.doesNotMatch(render(<Szenenbaum />), /Region/);
  anordnungSetzen("werkstatt");
  assert.match(render(<Szenenbaum />), /· 1 Regionen/, "Gegenprobe Werkstatt");
  assert.match(render(<Outliner />), /· 1 Regionen/, "Outliner der Werkstatt");
  regionen.value = [];
  const st = (x: object) => ({ geladen: true, freiheitsgrade: 0, status: "unterbestimmt", elemente: new Map(), widerspruechlich: [], ueberzaehlig: [], ...x }) as Parameters<typeof statusText>[0];
  const faelle: [Parameters<typeof statusText>[0], string, string][] = [
    [st({ geladen: false }), "Löser fehlt", "Die Skizze lässt sich gerade nicht berechnen"],
    [st({ status: "ueberbestimmt" }), "überbestimmt", "Maße widersprechen sich"],
    [st({ freiheitsgrade: 0 }), "voll bestimmt · 0 Freiheitsgrade", "alles festgelegt"],
    [st({ freiheitsgrade: 4 }), "4 Freiheitsgrade", "noch beweglich"],
    [st({ freiheitsgrade: 1 }), "1 Freiheitsgrad", "noch beweglich"],
    [st({ status: "fehler", grenze: "Skizze zu groß für den Löser (8 Elemente und Bedingungen, höchstens 7)" }), "Skizze zu groß für den Löser (8 Elemente und Bedingungen, höchstens 7)", "Die Skizze ist zu groß zum Berechnen"],
  ];
  for (const [status, werkstatt, alltag] of faelle) {
    assert.equal(statusText(status), werkstatt);
    assert.equal(statusTextAlltag(status), alltag);
  }
});

console.log(`\n${n} Tests bestanden`);
