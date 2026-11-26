// Bedienung ohne Browser: die Oberflächen-Felder des Befehlsrahmens in Befehlsleiste/-karte und rechter Spalte –
// „Schritt 1 von 2“ vor dem Hinweis, die Beschriftung des OK-Knopfs aus `okText` und das Einklappen von Gruppen und
// Feldern mit `erweitert` unter „Mehr“. Eingeklappt wird nur in „Geführt“; Werkstatt und Klassisch zeigen alles.
// Aufruf aus formwerk/ (wie test:rahmen-ui):
//   vite build --ssr scripts/bedienung-ui-test.tsx --outDir .ui-test/bedienung --emptyOutDir && node .ui-test/bedienung/bedienung-ui-test.js

import assert from "node:assert/strict";
import { render } from "preact-render-to-string";
import type { Anforderung, Antwort } from "../src/befehle/rahmen.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import type { Zustand } from "../src/szene/szene.ts";

// Einstellungen lesen localStorage schon beim Laden – ein Speicher statt der Node-Warnung
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const R = await import("../src/befehle/rahmen.ts");
const { befehlAnmelden } = await import("../src/befehle/register.ts");
const { Befehlsleiste } = await import("../src/app/ui/Kopf.tsx");
const P = await import("../src/app/ui/ReglerPanel.tsx");
const { anordnungSetzen } = await import("../src/app/ui/anordnung.ts");
const { zustand } = await import("../src/app/zustand.ts");
R.rahmenEinrichten({ kern: () => ({}) as KernV2, zustand: () => zustand.peek() as Zustand, uebernehmen: () => {} });

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  if (R.aktiv.value) {
    R.abbrechen("test");
    await R.naechsteAnforderung();
  }
  anordnungSetzen("werkstatt");
  n++;
  console.log(`✓ ${name}`);
};
// Ein Element samt Attributen über seine data-testid (bis zum Ende des Start-Tags) bzw. sein Inhalt bis zum Schließen
const element = (html: string, id: string) => html.match(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const okKnopf = (html: string) => html.match(/<button class="ok"[^>]*>(.*?)<\/button>/)?.[1] ?? "";

// Eine Frage wie beim Loch: ein Feld in der Leiste, eine Gruppe in der Leiste, eine erweiterte Gruppe in der Leiste,
// dazu in der rechten Spalte ein normales und ein erweitertes Feld und eine erweiterte Gruppe
type Frage = Omit<Anforderung, "beantworten">;
const loch = (extra: Partial<Frage> = {}): Frage => ({
  hinweis: "Fläche anklicken",
  punkt: true,
  fertigErlaubt: true,
  felder: [
    { name: "Durchmesser", id: "d", einheit: "mm", wert: 6 },
    { name: "Zugabe", id: "zugabe", einheit: "mm", wert: 0.2, ort: "seite" },
    { name: "Tiefe", id: "tiefe", einheit: "mm", ort: "seite", erweitert: true },
  ],
  gruppen: [
    { id: "form", name: "Form", optionen: [{ wert: "rund", name: "rund", an: true }, { wert: "eckig", name: "eckig" }] },
    { id: "ende", name: "Ende", erweitert: true, optionen: [{ wert: "durch", name: "durch", an: true }, { wert: "wand", name: "bis zur Wand" }] },
    { id: "tropfen", name: "Tropfen", ort: "seite", erweitert: true, optionen: [{ wert: "an", name: "an", an: true }, { wert: "aus", name: "aus" }] },
  ],
  ...extra,
});

let frage = loch();
befehlAnmelden({
  id: "test.loch",
  name: "Loch",
  symbol: "○",
  gruppe: "koerper",
  typ: "werkzeug",
  kategorie: "bearbeiten",
  suchbegriffe: [],
  beschreibung: "Test",
  ausfuehren: async (k) => {
    for (;;) {
      const a: Antwort = await k.frage(frage);
      if (a.art === "fertig") return;
    }
  },
});
const los = async (f: Frage) => {
  frage = f;
  void R.starten("test.loch");
  assert.ok(await R.naechsteAnforderung(), "keine Frage");
};
const panel = () => render(<P.ReglerPanel f={R.anforderung.value!} />);

await test("okText: der OK-Knopf trägt den Text des Befehls, sonst „Anwenden“ (Karte) bzw. „OK“ (Leiste); Enter bleibt", async () => {
  await los(loch({ okText: "Loch bohren" }));
  for (const form of ["karte", "leiste"] as const) {
    const ok = okKnopf(render(<Befehlsleiste form={form} />));
    assert.match(ok, /^Loch bohren <kbd>Enter<\/kbd>$/, form);
  }
  R.abbrechen("test");
  await R.naechsteAnforderung();
  await los(loch());
  assert.match(okKnopf(render(<Befehlsleiste form="karte" />)), /^Anwenden <kbd>Enter<\/kbd>$/, "Gegenprobe: Karte ohne okText");
  assert.match(okKnopf(render(<Befehlsleiste form="leiste" />)), /^OK <kbd>Enter<\/kbd>$/, "Gegenprobe: Leiste ohne okText");
});

await test("schritt: „Schritt 1 von 2“ vor dem Hinweis, in Karte und Leiste; ohne schritt kein Element", async () => {
  await los(loch({ schritt: { nummer: 1, von: 2 } }));
  for (const form of ["karte", "leiste"] as const) {
    const h = render(<Befehlsleiste form={form} />);
    assert.match(h, /data-testid="schritt"[^>]*>Schritt 1 von 2</, form);
    assert.ok(h.indexOf('data-testid="schritt"') < h.indexOf('data-testid="hinweis"'), `${form}: Schritt steht vor dem Hinweis`);
  }
  // Beim Rechnen (keine Frage offen) bleibt die Anzeige der letzten Frage stehen
  R.antworten({ art: "punkt", punkt: { p: [0, 0, 0] } });
  assert.equal(R.anforderung.value, null);
  assert.match(render(<Befehlsleiste form="karte" />), /Schritt 1 von 2/, "bleibt beim Rechnen stehen");
  await R.naechsteAnforderung();
  R.abbrechen("test");
  await R.naechsteAnforderung();
  await los(loch());
  assert.ok(!render(<Befehlsleiste form="karte" />).includes('data-testid="schritt"'), "Gegenprobe: ohne schritt kein Element");
});

// Der Grund einer Ablehnung ist ganz lesbar: er bricht in der Leiste um (app2.css) und trägt den vollen Text als Tooltip
await test("Ablehnung: der volle Grund steht im Text und im Tooltip, in Karte und Leiste; zurückgenommen ist er weg", async () => {
  await los(loch());
  const GRUND = "Das Loch wäre größer als das Teil – nimm einen kleineren Durchmesser";
  assert.ok(R.eingabeAbweisen(GRUND));
  for (const form of ["karte", "leiste"] as const) {
    const h = render(<Befehlsleiste form={form} />);
    const span = element(h, "abgelehnt");
    assert.match(span, /class="b-abgelehnt"/, form);
    assert.ok(span.includes(`title="${GRUND}"`), `${form}: Tooltip mit dem vollen Text – ${span}`);
    assert.ok(h.includes(`✕ ${GRUND}`), `${form}: der volle Text steht da`);
  }
  R.eingabeZuruecknehmen();
  assert.ok(!render(<Befehlsleiste form="karte" />).includes('data-testid="abgelehnt"'), "zurückgenommen: keine Ablehnung mehr");
});

await test("erweitert in „Geführt“: Gruppen und Seitenfelder erst unter „Mehr“, aufgeklappt da; Zahlenfelder der Leiste bleiben", async () => {
  anordnungSetzen("gefuehrt");
  await los(loch());
  let h = render(<Befehlsleiste form="karte" />);
  assert.ok(h.includes('data-testid="gruppe-form"'), "normale Gruppe steht da");
  assert.ok(!h.includes('data-testid="gruppe-ende"'), "erweiterte Gruppe der Leiste ist eingeklappt");
  assert.ok(h.includes('data-testid="feld-Durchmesser"'), "Zahlenfeld der Leiste klappt nie ein");
  let mehr = element(h, "mehr");
  assert.match(mehr, /aria-expanded="false"/);
  assert.match(h, /data-testid="mehr"[^>]*>Mehr ▾</);
  let p = panel();
  assert.ok(p.includes("Zugabe"), "normales Seitenfeld steht da");
  assert.ok(!p.includes("Tiefe") && !p.includes('data-testid="gruppe-tropfen"'), "erweiterte Seitenfelder und -gruppen sind eingeklappt");
  assert.match(element(p, "mehr"), /aria-expanded="false"/);

  P.mehrOffen.value = true;
  h = render(<Befehlsleiste form="karte" />);
  mehr = element(h, "mehr");
  assert.match(mehr, /aria-expanded="true"/);
  assert.match(h, /data-testid="mehr"[^>]*>Weniger ▴</);
  assert.ok(h.includes('data-testid="gruppe-ende"'), "aufgeklappt: erweiterte Gruppe der Leiste da");
  p = panel();
  assert.ok(p.includes("Tiefe") && p.includes('data-testid="gruppe-tropfen"'), "aufgeklappt: Seitenfeld und -gruppe da");

  // Neuer Lauf → wieder eingeklappt
  R.abbrechen("test");
  await R.naechsteAnforderung();
  assert.equal(P.mehrOffen.value, false, "je Lauf zurück auf zu");
});

await test("Ohne erweiterte Teile kein „Mehr“-Knopf, auch in „Geführt“", async () => {
  anordnungSetzen("gefuehrt");
  const f = loch();
  await los({ ...f, felder: f.felder.filter((x) => !x.erweitert), gruppen: f.gruppen!.filter((g) => !g.erweitert) });
  assert.ok(!render(<Befehlsleiste form="karte" />).includes('data-testid="mehr"'));
  assert.ok(!panel().includes('data-testid="mehr"'));
});

await test("Werkstatt-Schutz: in Werkstatt und Klassisch steht alles da, ohne „Mehr“", async () => {
  for (const a of ["werkstatt", "klassisch"] as const) {
    anordnungSetzen(a);
    await los(loch());
    const h = render(<Befehlsleiste form={a === "werkstatt" ? "karte" : "leiste"} />);
    assert.ok(h.includes('data-testid="gruppe-form"') && h.includes('data-testid="gruppe-ende"'), `${a}: alle Gruppen der Leiste`);
    assert.ok(!h.includes('data-testid="mehr"'), `${a}: kein Mehr in der Leiste`);
    const p = panel();
    assert.ok(p.includes("Zugabe") && p.includes("Tiefe") && p.includes('data-testid="gruppe-tropfen"'), `${a}: alles in der Spalte`);
    assert.ok(!p.includes('data-testid="mehr"'), `${a}: kein Mehr in der Spalte`);
    R.abbrechen("test");
    await R.naechsteAnforderung();
  }
});

console.log(`\nAlle ${n} Bedienungs-Tests bestanden.`);
