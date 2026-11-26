// Anleitungen der Werkzeuge (src/befehle/anleitungen.ts): 16 Einträge, jedes Beispiel verweist auf ein geprüftes
// Beispiel (Skript-Hilfe in src/befehle/skript.ts – dort läuft es als Test), die getippten Zahlen sind genau dessen
// Zahl-Antworten, die Texte sind Alltagssprache, und die Hilfe zeigt Schritte und Beispiel.
//   node scripts/anleitungen-test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Die Einstellungen lesen localStorage schon beim Laden – ein Speicher statt der Node-Warnung; die Module danach laden
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const { ANFAENGER_WERKZEUGE, ANLEITUNGEN, anleitungFuer, zahlAntworten } = await import("../src/befehle/anleitungen.ts");
type Anleitung = (typeof ANLEITUNGEN)[number];
const { AKTION_NAMEN, hilfeSuchen, werkzeugEintraege } = await import("../src/app/hilfe/inhalt.ts");
const { ALLTAG } = await import("../src/befehle/alltag.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { alleBefehle, befehl } = await import("../src/befehle/register.ts");
const { SKRIPTE } = await import("../src/befehle/skript.ts");
const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
const { mitgelieferteAnmelden } = await import("../src/plugins/mitgeliefert.ts");

katalogAnmelden();
mitgelieferteAnmelden();
const WURZEL = fileURLToPath(new URL("..", import.meta.url)); // formwerk/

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

// Prüfungen als Funktionen, damit sich jede mit einer abgeänderten Kopie aufrufen lässt (Gegenprobe)
function beispielFehler(a: Anleitung): string | null {
  const b = a.beispiel;
  const hilfe = SKRIPTE[a.befehl];
  if (!hilfe) return `${a.befehl}: keine Skript-Hilfe`;
  if ("skript" in b) {
    if (hilfe.fern === false) return `${a.befehl}: ohne Fern-Weg – das Beispiel braucht eine „pruefung“`;
    const s = hilfe.beispiele[b.skript];
    if (!s) return `${a.befehl}: Skript-Beispiel ${b.skript} gibt es nicht`;
    if (!s.erwartet) return `${a.befehl}: Skript-Beispiel ${b.skript} prüft nichts („erwartet“ fehlt)`;
    const soll = zahlAntworten(s.antworten);
    if (JSON.stringify(soll) !== JSON.stringify(b.tippen)) return `${a.befehl}: Anleitung tippt ${JSON.stringify(b.tippen)}, Skript-Beispiel ${b.skript} ${JSON.stringify(soll)}`;
    return null;
  }
  if (hilfe.fern !== false) return `${a.befehl}: „pruefung“ nur für Befehle ohne Fern-Weg`;
  const pfad = `${WURZEL}${b.pruefung.datei}`;
  if (!existsSync(pfad)) return `${a.befehl}: Datei ${b.pruefung.datei} gibt es nicht`;
  // Der Fall ist der Anfang eines Testtitels und endet an einer Titelgrenze – ein bloßer Wortanfang („Slicer-Lauf: Karte“ statt
  // „Slicer-Lauf: Karte mit OK“) fände jeden längeren Titel
  const titel = new RegExp(`test\\("${b.pruefung.fall.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:"|,| „| \\()`);
  if (!titel.test(readFileSync(pfad, "utf8"))) return `${a.befehl}: „${b.pruefung.fall}“ steht nicht in ${b.pruefung.datei}`;
  return null;
}

const platzhalter = (t: string) => [...t.matchAll(/\{([a-zA-Z0-9]+\.[a-zA-Z0-9.]+)\}/g)].map((m) => m[1]);
// Zahlen im Fließtext („zum Beispiel „40 20““) und die getippten Zahlen des Beispiels müssen dieselben sein
const zahlenImText = (t: string) => [...t.matchAll(/zum Beispiel „(-?\d[\d, ]*)“/g)].map((m) => m[1]);
function zahlenFehler(a: Anleitung): string | null {
  const imText = a.schritte.flatMap((s) => zahlenImText(s.text));
  for (const z of imText) if (!a.beispiel.tippen.includes(z)) return `${a.befehl}: ein Schritt nennt „${z}“, das Beispiel tippt ${JSON.stringify(a.beispiel.tippen)}`;
  for (const t of a.beispiel.tippen) if (!imText.includes(t)) return `${a.befehl}: getippt wird „${t}“, kein Schritt nennt es`;
  return null;
}
// Ein Tastenverweis {befehl.achseX} gehört zur Richtung im selben Satz („X-Richtung“) und zum Namen der Taste
function tastenFehler(a: Anleitung, namen: Readonly<Record<string, string>>): string | null {
  for (const [i, s] of a.schritte.entries())
    for (const p of platzhalter(s.text)) {
      const m = /^befehl\.achse([XYZ])$/.exec(p);
      if (!m) continue;
      if (!s.text.includes(`${m[1]}-Richtung`)) return `${a.befehl} Schritt ${i + 1}: {${p}} passt nicht zu dem, was der Satz sagt – ${s.text}`;
      if (namen[p] !== `Achse ${m[1]} sperren`) return `${a.befehl} Schritt ${i + 1}: {${p}} heißt in der Hilfe „${namen[p]}“`;
    }
  return null;
}

const ohnePlatzhalter = (t: string) => t.replace(/\{[a-zA-Z0-9]+\.[a-zA-Z0-9.]+\}/g, "⌨");
const alleTexte = (a: Anleitung): string[] => [a.wozu, ...(a.vorher ? [a.vorher] : []), ...a.schritte.map((s) => ohnePlatzhalter(s.text)), a.beispiel.text];

await test("16 Anleitungen, eindeutig, in der Reihenfolge der Liste, alle Befehle im Katalog", () => {
  assert.equal(ANLEITUNGEN.length, 16);
  assert.equal(ANFAENGER_WERKZEUGE.length, 16);
  assert.deepEqual(ANLEITUNGEN.map((a) => a.befehl), [...ANFAENGER_WERKZEUGE]);
  assert.equal(new Set(ANFAENGER_WERKZEUGE).size, 16);
  const gebaut = new Map(alleBefehle().map((b) => [b.id, b]));
  for (const id of ANFAENGER_WERKZEUGE) assert.ok(gebaut.has(id), `${id} fehlt im Katalog`);
  for (const id of ANFAENGER_WERKZEUGE) assert.equal(anleitungFuer(id)?.befehl, id);
  // Gegenprobe: ein Werkzeug außerhalb der Liste hat keine
  assert.equal(anleitungFuer("transform.muster"), undefined);
  assert.equal(anleitungFuer("gibt.es.nicht"), undefined);
});

await test("Form: Satz „wozu“, mindestens zwei Schritte, jeder endet mit Punkt; Platzhalter sind Befehle oder Tasten-Aktionen", () => {
  for (const a of ANLEITUNGEN) {
    assert.ok(a.wozu.length >= 15 && a.wozu.endsWith("."), `${a.befehl}: wozu`);
    assert.ok(a.schritte.length >= 2, `${a.befehl}: mindestens zwei Schritte`);
    if (a.vorher) assert.ok(a.vorher.endsWith("."), `${a.befehl}: vorher endet mit Punkt`);
    for (const [i, s] of a.schritte.entries()) {
      assert.ok(s.text.endsWith("."), `${a.befehl} Schritt ${i + 1}: endet nicht mit „.“`);
      for (const p of platzhalter(s.text)) assert.ok(befehl(p) || p in AKTION_NAMEN, `${a.befehl} Schritt ${i + 1}: {${p}} ist weder Befehl noch Tasten-Aktion`);
    }
  }
  // Gegenprobe: ein Schritt ohne Punkt und ein unbekannter Platzhalter fallen auf
  assert.ok(!"Klick auf den Boden".endsWith("."));
  assert.ok(!(befehl("gibt.es") || "gibt.es" in AKTION_NAMEN));
});

await test("Der Name im ersten Schritt ist der Name auf dem Knopf (Alltagsname, sonst Katalogname)", () => {
  for (const a of ANLEITUNGEN) {
    const erster = a.schritte[0].text;
    if (a.befehl === "datei.exportieren") {
      assert.ok(erster.includes("„Für den Slicer speichern“"), `${a.befehl}: ${erster}`);
      continue;
    }
    const name = ALLTAG[a.befehl] ?? befehl(a.befehl)?.name;
    assert.ok(name && erster.includes(`„${name}“`), `${a.befehl}: erster Schritt nennt nicht „${name}“ – ${erster}`);
  }
});

await test("Beispiel: das Skript-Beispiel gibt es, prüft etwas, und die getippten Zahlen sind genau seine Zahl-Antworten", () => {
  for (const a of ANLEITUNGEN) assert.equal(beispielFehler(a), null);
  const quader = anleitungFuer("koerper.quader")!;
  // Gegenprobe: andere Zahlen, ein Index ohne Beispiel, ein Verweis auf den falschen Weg
  assert.match(beispielFehler({ ...quader, beispiel: { ...quader.beispiel, tippen: ["41 20", "15"] } }) ?? "", /tippt/);
  assert.match(beispielFehler({ ...quader, beispiel: { text: "x", tippen: ["40 20", "15"], skript: 99 } }) ?? "", /gibt es nicht/);
  assert.match(beispielFehler({ ...quader, beispiel: { text: "x", tippen: ["40 20", "15"], pruefung: { datei: "scripts/anleitungen-test.ts", fall: "Beispiel" } } }) ?? "", /nur für Befehle ohne Fern-Weg/);
});

await test("Zahlen im Text: jede „zum Beispiel“-Zahl der Schritte wird im Beispiel getippt und umgekehrt", () => {
  for (const a of ANLEITUNGEN) assert.equal(zahlenFehler(a), null);
  // es gibt Anleitungen mit und ohne Zahlen – sonst prüfte das nichts
  assert.ok(ANLEITUNGEN.filter((a) => a.beispiel.tippen.length > 0).length >= 10);
  const quader = anleitungFuer("koerper.quader")!;
  assert.deepEqual(quader.schritte.flatMap((s) => zahlenImText(s.text)), ["40 20", "15"]);
  // Gegenprobe: eine andere Zahl im Text, ein Schritt ohne die getippte Zahl, ein getippter Wert ohne Schritt
  const anders = (von: string, nach: string) => ({ ...quader, schritte: quader.schritte.map((s) => ({ ...s, text: s.text.replace(von, nach) })) });
  assert.match(zahlenFehler(anders("„40 20“", "„40 25“")) ?? "", /nennt „40 25“/);
  assert.match(zahlenFehler(anders("„15“", "„16“")) ?? "", /nennt „16“/);
  assert.match(zahlenFehler(anders("zum Beispiel „15“", "zum Beispiel")) ?? "", /kein Schritt nennt es/);
  assert.match(zahlenFehler({ ...quader, beispiel: { ...quader.beispiel, tippen: [...quader.beispiel.tippen, "7"] } }) ?? "", /„7“, kein Schritt/);
  const loch = anleitungFuer("koerper.loch")!;
  assert.match(zahlenFehler({ ...loch, schritte: loch.schritte.map((s) => ({ ...s, text: s.text.replace("„6“", "„7“") })) }) ?? "", /nennt „7“/);
});

await test("Tastenverweise: {befehl.achseX} steht bei „X-Richtung“ und heißt in der Hilfe „Achse X sperren“", () => {
  const mit = ANLEITUNGEN.filter((a) => a.schritte.some((s) => platzhalter(s.text).some((p) => /^befehl\.achse[XYZ]$/.test(p))));
  assert.deepEqual(mit.map((a) => a.befehl), ["transform.verschieben"]);
  for (const a of ANLEITUNGEN) assert.equal(tastenFehler(a, AKTION_NAMEN), null);
  // Gegenprobe: falsche Achse im Verweis, falsche Richtung im Satz, falscher Name in der Hilfe
  const v = anleitungFuer("transform.verschieben")!;
  const text = (von: string, nach: string) => ({ ...v, schritte: v.schritte.map((s) => ({ ...s, text: s.text.replace(von, nach) })) });
  assert.match(tastenFehler(text("{befehl.achseX}", "{befehl.achseY}"), AKTION_NAMEN) ?? "", /passt nicht/);
  assert.match(tastenFehler(text("X-Richtung", "Y-Richtung"), AKTION_NAMEN) ?? "", /passt nicht/);
  assert.match(tastenFehler(v, { ...AKTION_NAMEN, "befehl.achseX": "Achse Y sperren" }) ?? "", /heißt in der Hilfe/);
});

await test("Prüfung: nur bei Befehlen ohne Fern-Weg; die Datei gibt es und nennt den Fall", () => {
  for (const a of ANLEITUNGEN) assert.equal("pruefung" in a.beispiel, SKRIPTE[a.befehl].fern === false, `${a.befehl}: pruefung nur bei fern:false`);
  const ex = anleitungFuer("datei.exportieren")!;
  assert.ok("pruefung" in ex.beispiel);
  assert.equal(SKRIPTE["datei.exportieren"].fern, false);
  // Gegenprobe: ein Fall, den es nicht gibt, und eine fehlende Datei
  assert.match(beispielFehler({ ...ex, beispiel: { text: "x", tippen: [], pruefung: { datei: "scripts/export-slicer-test.ts", fall: "gibt es nicht" } } }) ?? "", /steht nicht in/);
  assert.match(beispielFehler({ ...ex, beispiel: { text: "x", tippen: [], pruefung: { datei: "scripts/gibt-es-nicht.ts", fall: "x" } } }) ?? "", /gibt es nicht/);
});

await test("Prüfung: der Fall ist ein ganzer Titel – ein bloßer Wortanfang genügt nicht", () => {
  const ex = anleitungFuer("datei.exportieren")!;
  assert.ok("pruefung" in ex.beispiel);
  const { datei, fall } = (ex.beispiel as { pruefung: { datei: string; fall: string } }).pruefung;
  const mit = (f: string) => beispielFehler({ ...ex, beispiel: { text: "x", tippen: [], pruefung: { datei, fall: f } } });
  assert.equal(mit(fall), null);
  assert.match(mit("Slicer-Lauf: Karte") ?? "", /steht nicht in/, "Wortanfang des Titels");
  assert.match(mit(fall.slice(0, -1)) ?? "", /steht nicht in/, "Titel ohne den letzten Buchstaben");
  assert.match(mit("Slicer-Lauf") ?? "", /steht nicht in/);
});

await test("Übung: woran jeder Schritt erkannt wird – für Quader, Loch und Speichern genau diese Reihenfolge, Befehl und Zähler stimmen", () => {
  const warten = (id: string) => anleitungFuer(id)!.schritte.map((s) => s.warten);
  assert.deepEqual(warten("koerper.quader"), [
    { art: "laeuft", befehl: "koerper.quader" },
    { art: "feld", name: "Breite" },
    { art: "feld", name: "Höhe" },
    { art: "fertig", befehl: "koerper.quader" },
  ]);
  assert.deepEqual(warten("koerper.loch"), [
    { art: "laeuft", befehl: "koerper.loch" },
    { art: "schritt", nummer: 2 },
    { art: "fertig", befehl: "koerper.loch" },
  ]);
  assert.deepEqual(warten("datei.exportieren"), [{ art: "laeuft", befehl: "datei.exportieren" }, { art: "gespeichert" }]);
  // Ein „läuft“ und ein „fertig“ meinen immer den Befehl der Anleitung selbst
  for (const a of ANLEITUNGEN) for (const s of a.schritte) if (s.warten && "befehl" in s.warten) assert.equal(s.warten.befehl, a.befehl, a.befehl);
});

await test("Übungs-Befehle (Quader, Loch, Speichern) tragen bei jedem Schritt, woran der Schritt erkannt wird", () => {
  for (const id of ["koerper.quader", "koerper.loch", "datei.exportieren"]) for (const [i, s] of anleitungFuer(id)!.schritte.entries()) assert.ok(s.warten, `${id} Schritt ${i + 1}: warten fehlt`);
  // Gegenprobe: bei den übrigen darf es fehlen
  assert.equal(anleitungFuer("kurven.kreis")!.schritte.every((s) => s.warten === undefined), true);
});

await test("Übungs-Befehle zeigen nie auf den Knopf von „Nächster Schritt“ – während der Übung gibt es ihn nicht; die übrigen Anleitungen behalten ihn als Ziel", () => {
  const naechster = (s: Anleitung["schritte"][number]) => (s.zeigt ?? []).some((z) => z.includes('data-testid="naechster-schritt-knopf"'));
  for (const id of ["koerper.quader", "koerper.loch", "datei.exportieren"]) for (const [i, s] of anleitungFuer(id)!.schritte.entries()) assert.ok(!naechster(s), `${id} Schritt ${i + 1}: ${s.zeigt?.join(" ")}`);
  // die übrigen Ziele bleiben in ihrer Reihenfolge: der Knopf in „Geführt“, dann der Knopf des Befehls
  assert.deepEqual(anleitungFuer("koerper.quader")!.schritte[0].zeigt, ['[data-testid="fertig-koerper.quader"]', '[data-befehl="koerper.quader"]']);
  assert.deepEqual(anleitungFuer("koerper.loch")!.schritte[0].zeigt, ['[data-testid="gf-koerper.loch"]', '[data-befehl="koerper.loch"]']);
  // Gegenprobe: außerhalb der Übung bleibt er ein Ziel
  for (const id of ["kurven.rechteck", "koerper.hochziehen"]) assert.ok(naechster(anleitungFuer(id)!.schritte[0]), id);
});

await test("zahlAntworten: nur Zahlen – keine Punkte, keine „name=wert“, kein „fertig“, keine Tasten", () => {
  assert.deepEqual(zahlAntworten(["@0,0,0", "40 20", "15"]), ["40 20", "15"]);
  assert.deepEqual(zahlAntworten(["groesse=M5", "@1,2,3", "fertig", "x", 90, "-3", "1,5"]), ["90", "-3", "1,5"]);
  assert.deepEqual(zahlAntworten(["bezug=mitte", "b", "@0,0,0|objekt|tag"]), []);
});

await test("zahlAntworten: auch Antworten, die mit einer Ziffer beginnen, aber ein Punkt-Objekt oder „name=wert“ sind, fallen heraus", () => {
  assert.deepEqual(zahlAntworten(["10@boden", "5=breit", ",5@x", "7"]), ["7"]);
  assert.deepEqual(zahlAntworten([" 40 20 ", 15]), ["40 20", "15"], "Leerraum am Rand zählt nicht");
});

await test("Alltagssprache: kein Fachwort in einem Text der Anleitungen", () => {
  for (const a of ANLEITUNGEN) for (const t of alleTexte(a)) assert.deepEqual(fachwoerterIn(t), [], `${a.befehl}: ${t}`);
  // Gegenprobe: der Prüfer schlägt bei einem Fachwort an
  assert.ok(fachwoerterIn("Zieh die Region hoch.").length > 0);
});

await test("Hilfe: Eintrag des Quaders hat vier Schritte und das Beispiel; Muster nicht; die Suche findet Wörter aus den Schritten", () => {
  const eintraege = werkzeugEintraege(alleBefehle(), () => []);
  const q = eintraege.find((e) => e.id === "befehl:koerper.quader")!;
  assert.equal(q.schritte?.length, 4);
  assert.equal(q.beispiel, "Quader 40 × 20 × 15 mm");
  assert.equal(q.schritte![0], anleitungFuer("koerper.quader")!.schritte[0].text);
  for (const a of ANLEITUNGEN) assert.equal(eintraege.find((e) => e.id === `befehl:${a.befehl}`)?.schritte?.length, a.schritte.length, a.befehl);
  // Gegenprobe: ein Werkzeug ohne Anleitung bekommt weder Schritte noch Beispiel
  const muster = eintraege.find((e) => e.id === "befehl:transform.muster")!;
  assert.equal(muster.schritte, undefined);
  assert.equal(muster.beispiel, undefined);
  assert.ok(hilfeSuchen(eintraege, "fertige teile").some((e) => e.id === "befehl:koerper.quader"));
  assert.ok(hilfeSuchen(eintraege, "boden").some((e) => e.id === "befehl:koerper.quader"));
  assert.ok(!hilfeSuchen(eintraege, "fertige teile").some((e) => e.id === "befehl:transform.muster"));
});

console.log(`\n${n} Tests bestanden`);
