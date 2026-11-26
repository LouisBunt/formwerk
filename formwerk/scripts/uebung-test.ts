// Mitmach-Übung „Dein erstes Teil“ (app/hilfe/uebung.ts) ohne Oberfläche: die 9 Schritte aus den Anleitungen, der Weg
// durch Quader, Loch und Speichern für den Slicer, der Rücksprung auf den Anfang eines Befehls bei Abbruch oder Fehler,
// kein Weiterlaufen ohne Handlung, Start und Ende – und der Beobachter mit echten Signalen in der Reihenfolge, in der der
// Befehlsrahmen sie setzt (Ende des Laufs vor dem Eintrag in „zuletzt“, abgebrochener Export, alter Eintrag in „zuletzt“).
// „Gespeichert“ erkennt die Übung allein am Erfolgssignal des Exports (export/befehl.ts exportGeschrieben), nie am Text
// einer Meldung. Der Stand folgt der Szene: fehlt das Teil oder das Loch (Rückgängig, Löschen), geht sie an den Anfang
// des Befehls zurück, der es gebaut hat; ist das gebohrte Teil zerfallen (Loch breiter als das Teil), bleibt sie beim
// Loch; geschafft ist sie nur, wenn die geschriebene Datei ein Teil mit Loch enthält. Befehle der Fernsteuerung zählen nicht.
import assert from "node:assert/strict";
import { computed, signal } from "@preact/signals";
import { ANLEITUNGEN, anleitungFuer, type Anleitung } from "../src/befehle/anleitungen.ts";
import { exportiertBei } from "../src/app/naechster.ts";
import { erfuellt, lochZerfallen, naechsterStand, schritteAus, schrittFuer, startStand, teilUndLoch, UEBUNG_BEFEHLE, type UebungLage, type UebungSzene, uebungBeenden, uebungBeobachten, uebungGrund, uebungsSchritte, uebungStand, uebungStarten, uebungWartet, weiter } from "../src/app/hilfe/uebung.ts";
import { fachwoerterIn } from "../src/befehle/woerter.ts";
import { TOUR } from "../src/app/hilfe/tour.ts";

let n = 0;
const test = async (name: string, f: () => void | Promise<void>) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};

const Q = "koerper.quader", L = "koerper.loch", X = "datei.exportieren";
const leer: UebungLage = { laeuft: null, felder: [], schritt: null, zuletzt: null, gespeichert: false, teil: false, loch: false, zerfallen: false };
const lage = (l: Partial<UebungLage>): UebungLage => ({ ...leer, ...l });
const S = uebungsSchritte();
const T = { teil: true }, TL = { teil: true, loch: true }; // in der Szene: ein Teil bzw. ein Teil mit Loch

await test("9 Schritte aus den Anleitungen: Quader 4, Loch 3, Speichern 2 – mit dem Anfang ihres Befehls; ohne `warten` wirft es", () => {
  assert.deepEqual([...UEBUNG_BEFEHLE], [Q, L, X]);
  assert.equal(S.length, 9);
  assert.deepEqual(S.map((s) => s.anfang), [0, 0, 0, 0, 4, 4, 4, 7, 7]);
  assert.deepEqual(S.map((s) => s.befehl), [Q, Q, Q, Q, L, L, L, X, X]);
  const erwartet = UEBUNG_BEFEHLE.flatMap((id) => anleitungFuer(id)!.schritte);
  assert.deepEqual(S.map((s) => s.text), erwartet.map((s) => s.text), "Texte genau aus den Anleitungen");
  assert.deepEqual(S.map((s) => s.zeigt), erwartet.map((s) => s.zeigt ?? []));
  for (const s of S) assert.deepEqual(fachwoerterIn(s.text), [], s.text);
  // Gegenprobe: eine Anleitung ohne `warten` bzw. eine fehlende Anleitung
  const quader = ANLEITUNGEN.find((a) => a.befehl === Q)!;
  const ohne: Anleitung = { ...quader, schritte: quader.schritte.map((s, i) => (i === 2 ? { text: s.text, zeigt: s.zeigt } : s)) };
  assert.throws(() => schritteAus([ohne, anleitungFuer(L)!, anleitungFuer(X)!]), /koerper\.quader/);
  assert.throws(() => schritteAus([anleitungFuer(Q)!, anleitungFuer(X)!]), /koerper\.loch/);
});

await test("Außerhalb von „Geführt“: eigene Texte, wo Knöpfe anders heißen oder fehlen – sonst der Text der Anleitung", () => {
  for (const s of S) assert.deepEqual(schrittFuer(s, "gefuehrt"), { text: s.text, zeigt: s.zeigt }, "Geführt: genau die Anleitung");
  const texte = (a: "werkstatt" | "werkbank" | "klassisch") => S.map((s) => schrittFuer(s, a).text);
  for (const a of ["werkstatt", "werkbank", "klassisch"] as const) {
    const t = texte(a);
    for (const x of t) {
      assert.ok(!/Fertige Teile|Was möchtest du tun|Für den Slicer speichern/.test(x), `${a}: ${x}`);
      assert.deepEqual(fachwoerterIn(x), [], x);
    }
    assert.match(t[0], /Quader/);
    assert.match(t[0], /Leertaste/, "Werkbank hat keinen Quader-Knopf: die Suche geht überall");
    assert.match(t[4], /Leertaste/, "„Loch“ steht nur in Geführt in einer Leiste – die Suche geht überall");
    // „Loch“ fände den Eintrag dort erst hinter allen übrigen Treffern (Enter startete etwas anderes): die Karte nennt ein
    // Wort mit genau diesem einen Treffer, Enter startet ihn (scripts/befehle-test.ts prüft das Wort an der echten Suche)
    assert.match(t[4], /tipp „[^“]+“ und drück Enter/, a);
    assert.ok(!/tipp „Loch“/.test(t[4]), `${a}: „Loch“ hat dort viele Treffer vor dem Loch`);
    assert.match(t[4], /„Rundes Loch bohren“/, "so steht der Eintrag in der Liste");
    assert.ok(!/oben steht/.test(t[4]), "die Suche ordnet nach Treffern – „Rundes Loch bohren“ steht nicht immer ganz oben");
    assert.match(t[7], /Exportieren|Strg\+E/);
    assert.match(t[8], /Anwenden/);
    // Schritte ohne eigenen Text: wie in der Anleitung
    for (const i of [1, 2, 3, 5, 6]) assert.equal(t[i], S[i].text);
  }
  // Ziele: der Quader-Knopf, sonst die Suche; beim Loch die Suche; beim Export der Knopf und die Karte
  const w = (i: number) => schrittFuer(S[i], "werkstatt").zeigt;
  assert.deepEqual(w(0), ['[data-befehl="koerper.quader"]', ".suche-eingabe", "[data-befehl-suche]"]);
  assert.deepEqual(w(4), [".suche-eingabe", "[data-befehl-suche]"]);
  assert.deepEqual(w(7), ['[data-testid="export-knopf"]', "[data-befehl-suche]"]);
  assert.deepEqual(w(8), S[8].zeigt);
});

await test("Einführung, Schritt Export: nennt den Befehl (in jeder Anordnung vorhanden) und den Namen des Knopfes in „Geführt“ – derselbe wie in der Übung", () => {
  const e = TOUR.find((t) => t.id === "export")!;
  assert.match(e.text, /\{datei\.exportieren\}/, "Taste bzw. Befehl: gilt in Werkstatt, Werkbank, Klassisch und Geführt");
  assert.match(e.text, /„Für den Slicer speichern“/, "so heißt der Knopf in „Geführt“");
  assert.ok(!/Exportieren/.test(e.text) || /Geführt/.test(e.text), "ein Knopfname gehört zu seiner Anordnung");
  assert.ok(anleitungFuer(X)!.schritte.some((s) => s.text.includes("„Für den Slicer speichern“")), "der Name stimmt mit der Anleitung überein");
  assert.ok(!/exportiert als 3MF oder STL/.test(e.text));
  assert.deepEqual(fachwoerterIn(e.text.replace(/\{[^}]+\}/g, "")), []);
});

await test("Der Weg: jede echte Handlung schiebt genau einen Schritt weiter, am Ende „geschafft“ (9)", () => {
  const weg: UebungLage[] = [
    lage({ laeuft: Q }),
    lage({ laeuft: Q, felder: ["Breite", "Tiefe"] }),
    lage({ laeuft: Q, felder: ["Höhe"] }),
    lage({ zuletzt: Q, ...T }),
    lage({ laeuft: L, schritt: 1, zuletzt: Q, ...T }),
    lage({ laeuft: L, schritt: 2, zuletzt: Q, ...T }),
    lage({ zuletzt: L, ...TL }),
    lage({ laeuft: X, ...TL }),
    lage({ gespeichert: true, ...TL }),
  ];
  let i = weiter(S, 0, leer);
  assert.equal(i, 0, "leer: nichts getan");
  const staende: number[] = [];
  for (const l of weg) staende.push((i = weiter(S, i, l)));
  assert.deepEqual(staende, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(weiter(S, 9, leer), 9, "geschafft bleibt geschafft");
});

await test("Gegenprobe Abbruch: zurück auf den Anfang des Befehls – auch ohne Speichern; ein weiterlaufender Befehl bleibt", () => {
  assert.equal(weiter(S, 2, lage({})), 0, "Esc bei der Höhe → „Klick auf Quader“");
  assert.equal(weiter(S, 8, lage({ gespeichert: false, ...TL })), 7, "Export ohne Speichern beendet");
  assert.equal(weiter(S, 5, lage({ laeuft: L, schritt: 1, ...T })), 5, "Loch fragt weiter nach der Stelle");
  assert.equal(weiter(S, 2, lage({ laeuft: "koerper.zylinder", felder: ["Radius"] })), 0, "anderer Befehl statt des Quaders");
  assert.equal(weiter(S, 6, lage({ zuletzt: Q, ...T })), 4, "Loch abgebrochen: der alte Quader zählt nicht als Loch");
  assert.equal(weiter(S, 4, lage({ ...T })), 4, "am Anfang eines Befehls bleibt es dort");
});

await test("Zustand statt Ereignis: fehlt das Teil → Anfang des Quaders, fehlt das Loch → Anfang des Lochs, mit dem Grund", () => {
  // Rückgängig oder Löschen nach dem Quader: kein Teil mehr
  for (const i of [4, 5, 6, 7, 8]) {
    assert.deepEqual(naechsterStand(S, i, lage({ laeuft: i === 8 ? X : null })), { i: 0, fehlt: { anfang: 0, was: "teil" } }, `Schritt ${i + 1}`);
  }
  // Rückgängig nach dem Loch: Teil ohne Loch
  assert.deepEqual(naechsterStand(S, 7, lage({ ...T })), { i: 4, fehlt: { anfang: 4, was: "loch" } });
  assert.deepEqual(naechsterStand(S, 8, lage({ laeuft: X, ...T })), { i: 4, fehlt: { anfang: 4, was: "loch" } });
  // nie über ein fehlendes Ergebnis hinweg: Quader „fertig“, aber kein Teil; Loch „fertig“, aber kein Loch
  assert.deepEqual(naechsterStand(S, 3, lage({ zuletzt: Q })), { i: 0, fehlt: { anfang: 0, was: "teil" } });
  assert.equal(weiter(S, 6, lage({ zuletzt: L, ...T })), 4);
  // Gegenprobe: alles da – der Stand bleibt, kein Grund; im Quader und vor dem Loch zählt kein Loch
  assert.deepEqual(naechsterStand(S, 7, lage({ ...TL })), { i: 7, fehlt: null });
  assert.deepEqual(naechsterStand(S, 4, lage({ ...T })), { i: 4, fehlt: null });
  assert.deepEqual(naechsterStand(S, 2, lage({ laeuft: Q, felder: ["Breite", "Tiefe"] })), { i: 2, fehlt: null }, "im Quader fehlt noch nichts");
  // Esc im Befehl ist kein fehlendes Ergebnis
  assert.deepEqual(naechsterStand(S, 6, lage({ ...T })), { i: 4, fehlt: null });
  // geschafft heißt: die Datei ist geschrieben – das bleibt, auch wenn danach etwas weggenommen wird
  assert.equal(weiter(S, 9, leer), 9);
});

await test("Zerfallen: das Loch gilt erst, wenn das Teil noch ein Stück ist – in Stücken zurück an den Anfang des Lochs mit dem Grund, unbekannt warten", () => {
  const STUECKE = { ...TL, zerfallen: true }, UNBEKANNT = { ...TL, zerfallen: null }, GANZ = { ...TL, zerfallen: false };
  const zumLoch = { i: 4, fehlt: { anfang: 4, was: "zerfallen" } };
  // Loch gebohrt, das Teil liegt in Stücken: nicht weiter zum Speichern, sondern an den Anfang des Lochs
  assert.deepEqual(naechsterStand(S, 6, lage({ zuletzt: L, ...STUECKE })), zumLoch);
  assert.deepEqual(naechsterStand(S, 7, lage({ ...STUECKE })), zumLoch, "Schritt 8");
  assert.deepEqual(naechsterStand(S, 8, lage({ laeuft: X, ...STUECKE })), zumLoch, "Schritt 9");
  assert.deepEqual(naechsterStand(S, 8, lage({ gespeichert: true, ...STUECKE })), zumLoch, "auch eine geschriebene Datei schafft es nicht");
  // Am Anfang des Lochs liegt das zerfallene Teil noch da (etwa nach Wiederholen): der Grund gilt dort auch – während das
  // Loch läuft und vor dem Loch nicht
  assert.deepEqual(naechsterStand(S, 4, lage({ ...STUECKE })), zumLoch);
  assert.deepEqual(naechsterStand(S, 5, lage({ laeuft: L, schritt: 1, ...STUECKE })), { i: 5, fehlt: null });
  assert.deepEqual(naechsterStand(S, 2, lage({ laeuft: Q, felder: ["Breite", "Tiefe"], ...STUECKE })), { i: 2, fehlt: null });
  // Ob es ein Stück ist, steht noch nicht fest (die Info des Kerns fehlt): die Übung bleibt stehen – weder weiter noch zurück
  assert.deepEqual(naechsterStand(S, 6, lage({ zuletzt: L, ...UNBEKANNT })), { i: 6, fehlt: null });
  assert.deepEqual(naechsterStand(S, 7, lage({ laeuft: X, ...UNBEKANNT })), { i: 7, fehlt: null });
  assert.deepEqual(naechsterStand(S, 8, lage({ gespeichert: true, ...UNBEKANNT })), { i: 8, fehlt: null });
  // bis zum letzten Schritt des Lochs geht es auch dann weiter
  assert.equal(weiter(S, 4, lage({ laeuft: L, schritt: 2, ...UNBEKANNT })), 6);
  // Gegenprobe: ein Stück – weiter wie bisher, bis „geschafft“
  assert.deepEqual(naechsterStand(S, 6, lage({ zuletzt: L, ...GANZ })), { i: 7, fehlt: null });
  assert.equal(weiter(S, 7, lage({ laeuft: X, ...GANZ })), 8);
  assert.equal(weiter(S, 8, lage({ gespeichert: true, ...GANZ })), 9);
  // fehlt das Teil ganz, sagt die Übung das (nicht „zerfallen“)
  assert.deepEqual(naechsterStand(S, 7, lage({ zerfallen: true })), { i: 0, fehlt: { anfang: 0, was: "teil" } });
});

await test("Abschluss nur, wenn die geschriebene Datei ein Teil mit Loch enthält; Loch heißt Rolle „bohrung-<n>.wand“ an einem sichtbaren Teil", () => {
  assert.equal(weiter(S, 8, lage({ gespeichert: true, ...TL })), 9);
  assert.equal(weiter(S, 8, lage({ gespeichert: false, ...TL })), 7, "Datei ohne Loch: zurück auf „Für den Slicer speichern“");
  const sz = (...o: { art: string; sichtbar?: boolean; rollen?: { name: string }[] }[]): UebungSzene => ({ objekte: new Map(o.map((x, i) => [`o${i}`, x])) });
  assert.deepEqual(teilUndLoch(null), { teil: false, loch: false });
  assert.deepEqual(teilUndLoch(sz()), { teil: false, loch: false });
  assert.deepEqual(teilUndLoch(sz({ art: "koerper" })), { teil: true, loch: false });
  assert.deepEqual(teilUndLoch(sz({ art: "koerper", rollen: [{ name: "bohrung-1.wand" }] })), { teil: true, loch: true });
  assert.deepEqual(teilUndLoch(sz({ art: "koerper" }, { art: "koerper", rollen: [{ name: "oben" }, { name: "bohrung-12.wand" }] })), { teil: true, loch: true }, "irgendein Teil mit Loch");
  // Gegenproben: verstecktes Teil, Kurve, eine andere Rolle
  assert.deepEqual(teilUndLoch(sz({ art: "koerper", sichtbar: false, rollen: [{ name: "bohrung-1.wand" }] })), { teil: false, loch: false });
  assert.deepEqual(teilUndLoch(sz({ art: "kurve" })), { teil: false, loch: false });
  assert.deepEqual(teilUndLoch(sz({ art: "koerper", rollen: [{ name: "bohrung-1.wand-alt" }, { name: "deckel" }] })), { teil: true, loch: false });
});

await test("Zerfallen erkennt die Übung an der Zahl der losen Stücke aus der Info des Kerns – nur bei sichtbaren Teilen mit gebohrtem Loch", () => {
  const sz = (...o: { art: string; handle?: number; sichtbar?: boolean; rollen?: { name: string }[] }[]): UebungSzene => ({ objekte: new Map(o.map((x, i) => [`o${i}`, x])) });
  const stuecke = (je: Record<number, number>) => (h: number) => je[h];
  const loch = (handle: number, mehr: { sichtbar?: boolean } = {}) => ({ art: "koerper", handle, rollen: [{ name: "bohrung-1.wand" }], ...mehr });
  assert.equal(lochZerfallen(sz(loch(1)), stuecke({ 1: 2 })), true, "zwei Stücke");
  assert.equal(lochZerfallen(sz(loch(1)), stuecke({ 1: 1 })), false, "ein Stück");
  assert.equal(lochZerfallen(sz(loch(1)), stuecke({})), null, "noch nicht bekannt");
  // mehrere gebohrte Teile: eines ganz genügt; sonst unbekannt vor zerfallen
  assert.equal(lochZerfallen(sz(loch(1), loch(2)), stuecke({ 1: 3, 2: 1 })), false);
  assert.equal(lochZerfallen(sz(loch(1), loch(2)), stuecke({ 1: 3 })), null);
  assert.equal(lochZerfallen(sz(loch(1), loch(2)), stuecke({ 1: 3, 2: 2 })), true);
  // Gegenproben: ohne gebohrtes Loch, versteckt oder ohne Szene ist nichts zerfallen
  assert.equal(lochZerfallen(sz({ art: "koerper", handle: 1 }), stuecke({ 1: 2 })), false, "ohne Loch zählt die Zahl nicht");
  assert.equal(lochZerfallen(sz(loch(1, { sichtbar: false })), stuecke({ 1: 2 })), false);
  assert.equal(lochZerfallen(sz({ art: "kurve", handle: 1, rollen: [{ name: "bohrung-1.wand" }] }), stuecke({ 1: 2 })), false);
  assert.equal(lochZerfallen(null, stuecke({})), false);
  assert.equal(lochZerfallen(sz({ art: "koerper", rollen: [{ name: "bohrung-1.wand" }] }), stuecke({})), false, "ohne Handle gibt es keine Info: ein Stück");
});

await test("Gleiche Lage zweimal → gleicher Stand; ein früherer Quader schiebt Schritt 1 nicht weiter", () => {
  const l = lage({ laeuft: Q, felder: ["Breite", "Tiefe"] });
  const a = weiter(S, 1, l);
  assert.equal(weiter(S, a, l), a);
  assert.equal(weiter(S, 0, lage({ zuletzt: Q })), 0);
  assert.equal(erfuellt({ art: "gespeichert" }, lage({ laeuft: X, gespeichert: true })), false, "erst wenn der Export zu Ende ist");
  assert.equal(erfuellt({ art: "fertig", befehl: Q }, lage({ laeuft: Q, zuletzt: Q })), false, "fertig erst, wenn nichts mehr läuft");
  assert.equal(erfuellt({ art: "fertig", befehl: Q }, lage({ zuletzt: Q })), true);
  assert.equal(erfuellt({ art: "schritt", nummer: 2 }, lage({ schritt: 3 })), false, "genau dieser Schritt, kein späterer");
  assert.equal(erfuellt({ art: "schritt", nummer: 2 }, lage({ schritt: 2 })), true);
});

await test("Start und Ende: Start setzt den alten Export zurück und beginnt bei 0, Ende schaltet aus", () => {
  exportiertBei.value = 7; // irgendein früherer Stand der Szene
  uebungStarten();
  assert.equal(exportiertBei.value, null);
  assert.equal(uebungStand.value, 0);
  uebungBeenden();
  assert.equal(uebungStand.value, null);
});

await test("Start sieht auf die Szene: genau ein sichtbares Teil → beim nächsten fehlenden Schritt (Loch bzw. Speichern), sonst am Anfang", () => {
  const sz = (...o: { art: string; sichtbar?: boolean; rollen?: { name: string }[] }[]): UebungSzene => ({ objekte: new Map(o.map((x, i) => [`o${i}`, x])) });
  const teil = { art: "koerper" }, loch = { art: "koerper", rollen: [{ name: "bohrung-1.wand" }] };
  assert.deepEqual(startStand(S, sz()), { i: 0, grund: null }, "keine Teile: Anfang");
  assert.deepEqual(startStand(S, null), { i: 0, grund: null });
  assert.deepEqual(startStand(S, sz(teil)), { i: 4, grund: "weiter-teil" }, "ein Teil ohne Loch: „Rundes Loch bohren“");
  assert.deepEqual(startStand(S, sz(loch)), { i: 7, grund: "weiter-loch" }, "ein Teil mit Loch: „Für den Slicer speichern“");
  // mehrere Teile: nicht zu erraten, welches gemeint ist – Anfang wie bisher, auch wenn eines davon ein Loch hat
  assert.deepEqual(startStand(S, sz(teil, teil)), { i: 0, grund: null });
  assert.deepEqual(startStand(S, sz(teil, loch)), { i: 0, grund: null });
  // Verstecktes und Kurven zählen nicht mit: ein sichtbares Teil bleibt „das eine“, nur Verstecktes ist keins
  assert.deepEqual(startStand(S, sz(teil, { art: "koerper", sichtbar: false }, { art: "kurve" })), { i: 4, grund: "weiter-teil" });
  assert.deepEqual(startStand(S, sz({ art: "koerper", sichtbar: false })), { i: 0, grund: null });
  assert.deepEqual(startStand(S, sz({ art: "kurve" })), { i: 0, grund: null });
  // der gefundene Stand ist in sich stimmig: die Szene führt nicht gleich wieder zurück
  for (const z of [sz(teil), sz(loch)]) {
    const { i } = startStand(S, z);
    const l = lage({ ...teilUndLoch(z) });
    assert.deepEqual(naechsterStand(S, i, l), { i, fehlt: null });
  }
});

// ── Beobachter mit echten Signalen ───────────────────────────────────────────────────────────────────────────────
type Anf = { felder: { name: string }[]; schritt?: { nummer: number } };
const aktiv = signal<{ id: string; quelle?: string } | null>(null);
const anforderung = signal<Anf | null>(null);
const zuletzt = signal<string[]>([]);
const meldung = signal<{ text: string; art: string } | null>(null); // nur, um zu zeigen, dass ein Meldungstext nichts zählt
type Obj = { art: string; handle?: number; sichtbar?: boolean; rollen?: readonly { name: string }[] };
const szeneAus = (...o: Obj[]): UebungSzene => ({ objekte: new Map(o.map((x, i) => [`o${i}`, x])) });
const QUADER: Obj = { art: "koerper" }, MIT_LOCH: Obj = { art: "koerper", rollen: [{ name: "bohrung-1.wand" }] };
const szene = signal<UebungSzene>(szeneAus()); // die Szene jetzt
const geschrieben = signal<UebungSzene | null>(null); // wie exportGeschrieben: die zuletzt wirklich geschriebene Szene
const schreiben = () => (geschrieben.value = szeneAus(...szene.peek().objekte.values())); // jeder Export schreibt eine andere Szene
const ruhe = () => new Promise((r) => setTimeout(r, 0));
const frage = (felder: string[], schritt?: number) => (anforderung.value = { felder: felder.map((name) => ({ name })), ...(schritt !== undefined && { schritt: { nummer: schritt } }) });
const start = (id: string, quelle = "nutzer") => (meldung.value = null, (aktiv.value = { id, quelle }));
// Ende eines Laufs wie im Befehlsrahmen: das Ergebnis in der Szene, erst Frage weg, dann Lauf aus, dann (nur mit
// Verlaufsschritt) „zuletzt“
const ende = (id: string, mitSchritt: boolean, ergebnis?: Obj) => {
  if (mitSchritt && ergebnis) szene.value = szeneAus(ergebnis);
  anforderung.value = null;
  aktiv.value = null;
  if (mitSchritt) zuletzt.value = [id, ...zuletzt.peek().filter((x) => x !== id)];
};
const stand = async () => (await ruhe(), uebungStand.value);
const quellen = { aktiv, anforderung, zuletzt, geschrieben, szene };

await test("Beobachter: der ganze Weg mit dem echten Ablauf der Signale bis „geschafft“", async () => {
  zuletzt.value = [];
  szene.value = szeneAus();
  const ab = uebungBeobachten(quellen);
  uebungStarten();
  assert.equal(await stand(), 0);
  start(Q);
  frage(["X", "Y"]);
  assert.equal(await stand(), 1);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 2);
  anforderung.value = null; // zwischen zwei Fragen
  assert.equal(await stand(), 2);
  frage(["Höhe"]);
  assert.equal(await stand(), 3);
  ende(Q, true, QUADER); // „aktiv“ ist leer, bevor „zuletzt“ den Quader nennt – das darf nicht als Abbruch zählen
  assert.equal(await stand(), 4);
  start(L);
  frage(["Durchmesser"], 1);
  assert.equal(await stand(), 5);
  frage(["Durchmesser"], 2);
  assert.equal(await stand(), 6);
  ende(L, true, MIT_LOCH);
  assert.equal(await stand(), 7);
  start(X);
  frage([]);
  assert.equal(await stand(), 8);
  schreiben();
  meldung.value = { text: "Gespeichert: teil.3mf (12 kB)", art: "info" };
  ende(X, false);
  assert.equal(await stand(), 9);
  assert.equal(uebungGrund.value, null);
  ab();
  uebungBeenden();
});

await test("Beobachter: Rückgängig nach dem Quader bzw. dem Loch führt mit Grund zurück, Wiederholen wieder hin; eine Datei ohne Loch schafft die Übung nicht", async () => {
  zuletzt.value = [];
  szene.value = szeneAus();
  const ab = uebungBeobachten(quellen);
  uebungStarten();
  const quader = async () => {
    start(Q);
    assert.equal(await stand(), 1);
    frage(["Breite", "Tiefe"]);
    assert.equal(await stand(), 2);
    frage(["Höhe"]);
    assert.equal(await stand(), 3);
    ende(Q, true, QUADER);
    assert.equal(await stand(), 4);
  };
  await quader();
  szene.value = szeneAus(); // Löschen: das Teil ist weg
  assert.equal(await stand(), 0);
  assert.equal(uebungGrund.value, "teil");
  szene.value = szeneAus(QUADER); // ↶ Rückgängig holt es zurück: weiter, wo die Übung war
  assert.equal(await stand(), 4);
  assert.equal(uebungGrund.value, null);
  szene.value = szeneAus();
  assert.equal(await stand(), 0);
  // ein anderer Befehl dazwischen (Zylinder): kein Zurückspringen mehr, aber „nicht mehr da“ stimmt dann nicht mehr
  start("koerper.zylinder");
  assert.equal(await stand(), 0);
  ende("koerper.zylinder", true, QUADER);
  assert.equal(await stand(), 0);
  assert.equal(uebungGrund.value, null);
  szene.value = szeneAus();
  assert.equal(await stand(), 0);
  assert.equal(uebungGrund.value, null, "auf Schritt 1 fehlt nichts aus früheren Schritten");
  start(Q);
  assert.equal(await stand(), 1);
  ende(Q, false);
  await stand();
  await quader();
  start(L);
  assert.equal(await stand(), 5);
  frage(["Durchmesser"], 2);
  assert.equal(await stand(), 6);
  ende(L, true, MIT_LOCH);
  assert.equal(await stand(), 7);
  szene.value = szeneAus(QUADER); // Rückgängig nimmt das Loch
  assert.equal(await stand(), 4);
  assert.equal(uebungGrund.value, "loch");
  szene.value = szeneAus(MIT_LOCH); // Wiederholen: das Loch ist zurück
  assert.equal(await stand(), 7);
  assert.equal(uebungGrund.value, null);
  // zweimal Rückgängig (Loch, dann Teil), einmal Wiederholen: das Teil ist da, das Loch fehlt noch
  szene.value = szeneAus(QUADER);
  assert.equal(await stand(), 4);
  szene.value = szeneAus();
  assert.equal(await stand(), 0);
  assert.equal(uebungGrund.value, "teil");
  szene.value = szeneAus(QUADER);
  assert.equal(await stand(), 4);
  assert.equal(uebungGrund.value, "loch");
  // Gegenprobe: hat der Nutzer seitdem etwas begonnen, springt es nicht mehr zurück
  start(L);
  assert.equal(await stand(), 5);
  ende(L, false);
  assert.equal(await stand(), 4);
  szene.value = szeneAus(MIT_LOCH);
  assert.equal(await stand(), 4, "ein neues Loch muss er selbst bohren");
  start(L);
  assert.equal(await stand(), 5);
  frage(["Durchmesser"], 2);
  assert.equal(await stand(), 6);
  ende(L, true, MIT_LOCH);
  assert.equal(await stand(), 7);
  // Die Datei hat kein Loch (z. B. nur ein anderes Teil geschrieben): nicht geschafft, zurück auf „speichern“
  start(X);
  assert.equal(await stand(), 8);
  geschrieben.value = szeneAus(QUADER);
  ende(X, false);
  assert.equal(await stand(), 7);
  start(X);
  assert.equal(await stand(), 8);
  schreiben();
  ende(X, false);
  assert.equal(await stand(), 9);
  ab();
  uebungBeenden();
});

await test("Beobachter: ein Loch, breiter als das Teil, lässt es zerfallen – die Übung bleibt beim Loch und sagt es; ↶ Rückgängig nimmt den Satz, ein Loch, nach dem das Teil ein Stück bleibt, führt weiter", async () => {
  zuletzt.value = [];
  // Lose Stücke je Handle, sobald der Kern sie meldet (in der App: app/infos.ts)
  const info = signal<ReadonlyMap<number, number>>(new Map());
  const stuecke = computed(() => {
    const je = info.value;
    return (h: number) => je.get(h);
  });
  const melden = (h: number, n: number) => (info.value = new Map([...info.peek(), [h, n]]));
  const GANZ: Obj = { ...QUADER, handle: 1 }, ZERFALLEN: Obj = { ...MIT_LOCH, handle: 2 }, KLEINES_LOCH: Obj = { ...MIT_LOCH, handle: 3 };
  szene.value = szeneAus(GANZ);
  melden(1, 1);
  const ab = uebungBeobachten({ ...quellen, stuecke });
  uebungStarten();
  assert.equal(await stand(), 4);
  const bohren = async (ergebnis: Obj) => {
    start(L);
    frage(["Durchmesser"], 1);
    assert.equal(await stand(), 5);
    frage(["Durchmesser"], 2);
    assert.equal(await stand(), 6);
    ende(L, true, ergebnis);
  };
  await bohren(ZERFALLEN);
  assert.equal(await stand(), 6, "ob das Teil noch ein Stück ist, sagt erst die Info des Kerns");
  assert.equal(uebungGrund.value, null);
  melden(2, 2);
  assert.equal(await stand(), 4, "zwei Stücke: zurück zum Loch");
  assert.equal(uebungGrund.value, "zerfallen");
  // Speichern ändert daran nichts
  start(X);
  frage([]);
  schreiben();
  ende(X, false);
  assert.equal(await stand(), 4, "mit dem zerfallenen Teil kein Abschluss");
  assert.equal(uebungGrund.value, "zerfallen");
  // ↶ Rückgängig: das Teil ist wieder ganz (ohne Loch) – der Satz geht, die Übung bleibt beim Loch
  szene.value = szeneAus(GANZ);
  assert.equal(await stand(), 4);
  assert.equal(uebungGrund.value, null);
  // Wiederholen bringt das zerfallene Teil zurück – und den Satz
  szene.value = szeneAus(ZERFALLEN);
  assert.equal(await stand(), 4);
  assert.equal(uebungGrund.value, "zerfallen");
  szene.value = szeneAus(GANZ);
  assert.equal(await stand(), 4);
  // Ein kleineres Loch: das Teil bleibt ein Stück – weiter zum Speichern, bis „geschafft“
  await bohren(KLEINES_LOCH);
  assert.equal(await stand(), 6);
  melden(3, 1);
  assert.equal(await stand(), 7);
  assert.equal(uebungGrund.value, null);
  start(X);
  assert.equal(await stand(), 8);
  schreiben();
  ende(X, false);
  assert.equal(await stand(), 9);
  ab();
  uebungBeenden();
});

await test("Beobachter: beginnt der nächste Befehl, bevor die Info des Kerns da ist, zählt das gebohrte Loch trotzdem – mit der Info weiter zum Speichern bzw. zurück zum Loch", async () => {
  zuletzt.value = [];
  const info = signal<ReadonlyMap<number, number>>(new Map());
  const stuecke = computed(() => {
    const je = info.value;
    return (h: number) => je.get(h);
  });
  const melden = (h: number, n: number) => (info.value = new Map([...info.peek(), [h, n]]));
  const GANZ: Obj = { ...QUADER, handle: 1 };
  melden(1, 1);
  const ab = uebungBeobachten({ ...quellen, stuecke });
  const bohren = async (handle: number) => {
    start(L);
    frage(["Durchmesser"], 2);
    assert.equal(await stand(), 6);
    ende(L, true, { ...MIT_LOCH, handle });
    assert.equal(await stand(), 6);
  };
  // ein Stück: der Export beginnt, ehe die Info da ist – die Übung wartet beim Loch und folgt dann dem Export
  szene.value = szeneAus(GANZ);
  uebungStarten();
  assert.equal(await stand(), 4);
  await bohren(2);
  start(X);
  frage([]);
  assert.equal(await stand(), 6, "ohne Info weder weiter noch zurück");
  melden(2, 1);
  assert.equal(await stand(), 8);
  schreiben();
  ende(X, false);
  assert.equal(await stand(), 9);
  // zerfallen: ein anderer Befehl beginnt vorher – mit der Info zurück an den Anfang des Lochs, mit dem Grund
  szene.value = szeneAus(GANZ);
  uebungStarten();
  assert.equal(await stand(), 4);
  await bohren(3);
  start("koerper.zylinder");
  assert.equal(await stand(), 6);
  melden(3, 2);
  assert.equal(await stand(), 4);
  assert.equal(uebungGrund.value, "zerfallen");
  ende("koerper.zylinder", false);
  assert.equal(await stand(), 4);
  ab();
  uebungBeenden();
});

await test("Beobachter: beim Start liegt schon ein Teil in der Szene – die Übung macht damit weiter und sagt es; mehrere oder keins: Anfang", async () => {
  zuletzt.value = [];
  const starte = async (sz: UebungSzene) => {
    szene.value = sz;
    uebungStarten();
    return stand();
  };
  const ab = uebungBeobachten(quellen);
  assert.equal(await starte(szeneAus(QUADER)), 4);
  assert.equal(uebungGrund.value, "weiter-teil");
  // es geht gewohnt weiter: Loch begonnen → Satz weg, Stand folgt dem Nutzer
  start(L);
  frage(["Durchmesser"], 1);
  assert.equal(await stand(), 5);
  assert.equal(uebungGrund.value, null);
  frage(["Durchmesser"], 2);
  assert.equal(await stand(), 6);
  ende(L, true, MIT_LOCH);
  assert.equal(await stand(), 7);
  // Teil mit Loch: gleich zum Speichern
  assert.equal(await starte(szeneAus(MIT_LOCH)), 7);
  assert.equal(uebungGrund.value, "weiter-loch");
  start(X);
  assert.equal(await stand(), 8);
  assert.equal(uebungGrund.value, null);
  ende(X, false);
  await stand();
  // Gegenproben: mehrere Teile, keins, nur Verstecktes – Anfang, kein Satz
  assert.equal(await starte(szeneAus(QUADER, MIT_LOCH)), 0);
  assert.equal(uebungGrund.value, null);
  assert.equal(await starte(szeneAus()), 0);
  assert.equal(uebungGrund.value, null);
  assert.equal(await starte(szeneAus({ art: "koerper", sichtbar: false })), 0);
  assert.equal(uebungGrund.value, null);
  // Läuft beim Start schon ein Befehl des Nutzers, gilt dieser – die Übung springt nicht darüber hinweg
  szene.value = szeneAus(QUADER);
  uebungStarten();
  start(Q);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 2);
  assert.equal(uebungGrund.value, null);
  ende(Q, false);
  await stand();
  // Das Teil verschwindet nach dem Start: wie sonst auch zurück an den Anfang, mit dem Grund
  assert.equal(await starte(szeneAus(QUADER)), 4);
  szene.value = szeneAus();
  assert.equal(await stand(), 0);
  assert.equal(uebungGrund.value, "teil");
  ab();
  uebungBeenden();
});

await test("Beobachter: Befehle der Fernsteuerung zählen nicht – die Übung wartet und springt danach nicht über Schritte", async () => {
  zuletzt.value = [];
  szene.value = szeneAus();
  const ab = uebungBeobachten(quellen);
  uebungStarten();
  start(Q, "fern");
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 0);
  assert.equal(uebungWartet.value, true);
  frage(["Höhe"]);
  ende(Q, true, QUADER);
  assert.equal(await stand(), 0, "der ferngebaute Quader ist kein Handgriff des Anfängers");
  assert.equal(uebungWartet.value, false);
  // Mitten im Quader des Nutzers übernimmt die Fernsteuerung und baut ihn fertig: das zählt nicht nachträglich
  start(Q);
  assert.equal(await stand(), 1);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 2);
  frage(["Höhe"]);
  assert.equal(await stand(), 3);
  start(Q, "fern");
  assert.equal(await stand(), 3);
  assert.equal(uebungWartet.value, true);
  ende(Q, true, QUADER);
  assert.equal(await stand(), 0);
  // Gegenprobe: derselbe Ablauf vom Nutzer schiebt weiter
  start(Q);
  assert.equal(await stand(), 1);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 2);
  frage(["Höhe"]);
  assert.equal(await stand(), 3);
  ende(Q, true, QUADER);
  assert.equal(await stand(), 4);
  ab();
  uebungBeenden();
  assert.equal(uebungWartet.value, false);
});

await test("Gegenprobe Beobachter: Esc mit einem älteren Quader in „zuletzt“ → zurück auf 0, nicht weiter", async () => {
  zuletzt.value = [Q]; // ein Quader von früher
  szene.value = szeneAus(QUADER);
  const ab = uebungBeobachten(quellen);
  uebungStarten();
  start(Q);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 2);
  frage(["Höhe"]);
  assert.equal(await stand(), 3);
  ende(Q, false); // Esc: kein Verlaufsschritt
  assert.equal(await stand(), 0);
  // ein fremder Befehl mitten im Quader
  start(Q);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), 2);
  start("koerper.zylinder");
  frage(["Radius"]);
  assert.equal(await stand(), 0);
  ende("koerper.zylinder", true);
  assert.equal(await stand(), 0);
  // ein Quader aus dieser Übung, dann noch einmal von vorn und Esc: der erste zählt nicht für den zweiten
  uebungStand.value = 3;
  start(Q);
  frage(["Höhe"]);
  assert.equal(await stand(), 3);
  ende(Q, true, QUADER);
  assert.equal(await stand(), 4);
  uebungStand.value = 3;
  start(Q);
  frage(["Höhe"]);
  assert.equal(await stand(), 3);
  ende(Q, false);
  assert.equal(await stand(), 0);
  ab();
  uebungBeenden();
});

await test("Gegenprobe Beobachter: Export ohne geschriebene Datei zählt nicht – auch nicht mit „Gespeichert …“ als Meldung", async () => {
  zuletzt.value = [L, Q];
  szene.value = szeneAus(MIT_LOCH);
  schreiben(); // ein Export von früher: das Signal steht schon, bevor dieser Export beginnt
  const ab = uebungBeobachten(quellen);
  uebungStarten();
  uebungStand.value = 7;
  // Esc im Exportdialog, Speichern-Dialog zu, Fehler – und eine Meldung, die nur so klingt
  for (const m of [null, { text: "Nichts gespeichert – dein Teil ist unverändert.", art: "info" }, { text: "Das ging nicht", art: "fehler" }, { text: "Gespeichert: teil.3mf (12 kB)", art: "info" }, { text: "2 Dateien gespeichert", art: "info" }]) {
    start(X);
    frage([]);
    assert.equal(await stand(), 8);
    meldung.value = m;
    ende(X, false);
    assert.equal(await stand(), 7, JSON.stringify(m));
  }
  // Loch scheitert mit Fehler: zurück auf „Rundes Loch bohren“
  uebungStand.value = 4;
  start(L);
  frage(["Durchmesser"], 2);
  assert.equal(await stand(), 6);
  meldung.value = { text: "Das Loch ging nicht", art: "fehler" };
  ende(L, false);
  assert.equal(await stand(), 4);
  // Ein Export in dieser Übung schreibt; der nächste wird abgebrochen – der zählt nicht mit dem vorigen
  uebungStand.value = 8;
  start(X);
  assert.equal(await stand(), 8);
  schreiben();
  ende(X, false);
  assert.equal(await stand(), 9);
  uebungStand.value = 7;
  start(X);
  assert.equal(await stand(), 8);
  ende(X, false);
  assert.equal(await stand(), 7);
  ab();
  uebungBeenden();
});

await test("Beobachter: aus heißt aus – nach „Übung beenden“ und nach dem Abmelden ändert sich nichts mehr; Neustart beginnt frisch", async () => {
  zuletzt.value = [];
  szene.value = szeneAus(MIT_LOCH);
  const ab = uebungBeobachten(quellen);
  uebungStarten();
  uebungStand.value = 8;
  start(X);
  assert.equal(await stand(), 8);
  schreiben();
  ende(X, false);
  assert.equal(await stand(), 9);
  szene.value = szeneAus();
  uebungStarten(); // neu: das alte Speichern zählt nicht
  assert.equal(await stand(), 0);
  szene.value = szeneAus(MIT_LOCH);
  await stand();
  uebungStand.value = 8; // ohne neuen Export
  assert.equal(await stand(), 7);
  // Neustart vergisst auch, wohin es nach einem Rückschritt wieder ginge
  uebungStand.value = 4;
  szene.value = szeneAus();
  assert.equal(await stand(), 0);
  uebungStarten();
  assert.equal(await stand(), 0);
  szene.value = szeneAus(QUADER);
  assert.equal(await stand(), 0);
  uebungBeenden();
  start(Q);
  frage(["Breite", "Tiefe"]);
  assert.equal(await stand(), null);
  ende(Q, false);
  ab();
  uebungStarten();
  start(Q);
  assert.equal(await stand(), 0, "abgemeldet: kein Weiterlaufen");
  ende(Q, false);
  uebungBeenden();
});

console.log(`\n${n} Fälle grün`);
