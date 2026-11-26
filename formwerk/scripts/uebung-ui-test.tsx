// Mitmach-Übung „Dein erstes Teil“ ohne Browser (SSR): die Karte mit Zähler, Text und „Übung beenden“, der Grund, wenn
// die Übung zurückging oder wartet, der Abschluss mit „Fertig“ und dem Unterschied zwischen Slicer-Datei und Projekt,
// die Zahl der Stücke des gebohrten Teils aus einer eingespielten Anfrage beim Kern (abgewiesen: ein Stück, die Übung
// geht weiter), der Rahmen um das erste sichtbare Ziel (verdeckt → hereinrollen, sonst das nächste bzw. keins), der Knopf
// „Übung starten“ in der Hilfe unter „Erste Schritte“, der Start nach „Ich bin neu“ (nicht nach „Ich kenne CAD“) und
// Alltagssprache in allen sichtbaren Texten.
// Aufruf aus formwerk/ (wie test:rahmen-ui):
//   vite build --ssr scripts/uebung-ui-test.tsx --outDir .ui-test/uebung --emptyOutDir && node .ui-test/uebung/uebung-ui-test.js

import assert from "node:assert/strict";
import { signal } from "@preact/signals";
import { render } from "preact-render-to-string";

const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v), removeItem: (k: string) => void speicher.delete(k) } });
const OHNE_DOM = { querySelectorAll: () => [], querySelector: () => null, activeElement: null };
Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: OHNE_DOM });

const S = await import("../src/daten/schema.ts");
const E = await import("../src/zustand/einstellungen.ts");
const H = await import("../src/app/hilfe/zustand.ts");
const U = await import("../src/app/hilfe/uebung.ts");
const W = await import("../src/app/ui/Willkommen.tsx");
const { Uebung, kartePlatzieren, bedeckung, stueckeQuelle } = await import("../src/app/ui/Uebung.tsx");
const { HilfeFenster } = await import("../src/app/ui/Hilfe.tsx");
const { anleitungFuer } = await import("../src/befehle/anleitungen.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { fachwoerterIn } = await import("../src/befehle/woerter.ts");
katalogAnmelden();
H.hilfeAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ").trim();
const SCHRITTE = U.uebungsSchritte();
const anordnung = async (a: "gefuehrt" | "werkstatt") => (await import("../src/app/ui/anordnung.ts")).anordnungSetzen(a);

await test("Karte: Kopf, Zähler „3 / 9“, Text von Schritt 3, „Übung beenden“; geschafft mit „Fertig“; aus = nichts", () => {
  U.uebungStand.value = 2;
  let h = render(<Uebung />);
  assert.ok(h.includes('data-testid="uebung"') && h.includes('data-schritt="2"'), h);
  assert.ok(text(h).includes("3 / 9"), text(h));
  assert.ok(text(h).includes("Tipp Breite und Tiefe"), text(h));
  assert.ok(h.includes('data-testid="uebung-beenden"') && h.includes("Übung beenden"));
  assert.ok(h.includes("Übung · Dein erstes Teil"));
  assert.ok(!h.includes("Schritt 3 von 9"), "Zähler wie die Einführung, nicht „Schritt … von …“");
  assert.ok(!h.includes('data-testid="uebung-rahmen"'), "ohne Ziel kein Rahmen");
  U.uebungStand.value = 9;
  h = render(<Uebung />);
  assert.ok(h.includes('data-testid="uebung-geschafft"') && h.includes('data-testid="uebung-fertig"') && h.includes("Fertig"), h);
  assert.ok(text(h).includes("Geschafft! Dein Teil mit Loch ist als Datei für den Slicer gespeichert."));
  assert.ok(!h.includes('data-testid="uebung"'));
  // Slicer-Datei und Projekt sind zweierlei: das sagt der Abschluss, mit der Taste fürs Speichern
  assert.ok(h.includes('data-testid="uebung-projekt"'), h);
  assert.match(text(h), /Datei für den Slicer ist nur zum Drucken/);
  assert.match(text(h), /als Projekt: Strg\+S/);
  assert.match(text(h), /beim Schließen/);
  U.uebungStand.value = null;
  assert.equal(render(<Uebung />), "");
});

await test("Grund über dem Schritt: Teil weg bzw. Loch weg nach Rückgängig, Warten auf die Fernsteuerung – sonst keiner", () => {
  U.uebungStand.value = 0;
  assert.ok(!render(<Uebung />).includes('data-testid="uebung-grund"'), "ohne Grund kein Satz");
  U.uebungGrund.value = "teil";
  let h = render(<Uebung />);
  assert.ok(h.includes('data-testid="uebung-grund"'), h);
  assert.match(text(h), /Dein Teil ist nicht mehr da.*Rückgängig/);
  assert.ok(h.indexOf('data-testid="uebung-grund"') < h.indexOf('data-testid="uebung-text"'), "der Grund steht über dem Schritt");
  U.uebungStand.value = 4;
  U.uebungGrund.value = "loch";
  h = render(<Uebung />);
  assert.match(text(h), /kein Loch mehr/);
  assert.ok(!/nicht mehr da/.test(text(h)));
  U.uebungGrund.value = null;
  U.uebungWartet.value = true;
  assert.match(text(render(<Uebung />)), /Fernsteuerung.*wartet/);
  U.uebungBeenden();
  assert.equal(U.uebungWartet.value, false);
  assert.equal(U.uebungGrund.value, null);
});

await test("Grund „zerfallen“: über dem Loch-Schritt ein Satz – was passiert ist und was hilft (↶ Rückgängig, kleinerer Durchmesser)", async () => {
  await anordnung("gefuehrt");
  U.uebungStand.value = 4;
  U.uebungGrund.value = "zerfallen";
  const h = render(<Uebung />);
  assert.ok(h.includes('data-testid="uebung-grund"'), h);
  const satz = /data-testid="uebung-grund"[^>]*>([^<]*)</.exec(h)?.[1] ?? "";
  assert.match(satz, /zu breit/, "was passiert ist: das Loch war zu breit …");
  assert.match(satz, /Stücke/, "… und das Teil liegt in Stücken");
  assert.match(satz, /↶ Rückgängig/, "was hilft: Rückgängig …");
  assert.match(satz, /kleineren Durchmesser/, "… und ein kleinerer Durchmesser");
  assert.ok(!/[.!?]\s/.test(satz) && satz.endsWith(":"), `ein Satz, der zum Schritt führt: ${satz}`);
  assert.ok(h.indexOf('data-testid="uebung-grund"') < h.indexOf('data-testid="uebung-text"'), "der Grund steht über dem Schritt");
  assert.match(text(h), /Rundes Loch bohren/, "die Übung bleibt beim Loch");
  assert.ok(!/kein Loch mehr|nicht mehr da/.test(text(h)));
  U.uebungBeenden();
});

// Die Zahl der Stücke kommt aus der Quelle der Karte (stueckeQuelle) mit eingespielter Anfrage beim Kern; der Beobachter
// läuft mit eigenen Signalen in der Reihenfolge, in der der Befehlsrahmen sie setzt (wie in scripts/uebung-test.ts)
await test("Stückzahl-Anfrage abgewiesen (Kern neu gestartet, Teil schon freigegeben): das gebohrte Teil zählt als ein Stück – die Übung geht weiter bis „geschafft“ und bleibt nicht am Loch hängen", async () => {
  type Obj = { art: string; handle: number; rollen?: { name: string }[] };
  type Sz = { objekte: Map<string, Obj> };
  const szeneAus = (...o: Obj[]): Sz => ({ objekte: new Map(o.map((x, i) => [`o${i}`, x])) });
  const QUADER: Obj = { art: "koerper", handle: 1 };
  const gebohrt: Obj = { art: "koerper", handle: 2, rollen: [{ name: "bohrung-1.wand" }] };
  const aktiv = signal<{ id: string; quelle?: string } | null>(null);
  const anforderung = signal<{ felder: { name: string }[]; schritt?: { nummer: number } } | null>(null);
  const zuletzt = signal<string[]>([]);
  const geschrieben = signal<Sz | null>(null);
  const szene = signal<Sz>(szeneAus(QUADER));
  const stand = async () => (await new Promise((r) => setTimeout(r, 0)), U.uebungStand.value);
  // Start mit dem Quader in der Szene (die Übung macht beim Loch weiter), Loch bis zur zweiten Frage, Ende mit Verlaufsschritt
  const bisZumLoch = async (von: (h: number) => Promise<{ koerper: number }>) => {
    const stuecke = stueckeQuelle({ fertig: () => undefined, von });
    [zuletzt.value, szene.value, geschrieben.value] = [[], szeneAus(QUADER), null];
    const ab = U.uebungBeobachten({ aktiv, anforderung, zuletzt, geschrieben, szene, stuecke });
    U.uebungStarten();
    assert.equal(await stand(), 4, "mit dem Quader in der Szene beim Loch");
    aktiv.value = { id: "koerper.loch", quelle: "nutzer" };
    anforderung.value = { felder: [{ name: "Durchmesser" }], schritt: { nummer: 2 } };
    assert.equal(await stand(), 6);
    szene.value = szeneAus(gebohrt);
    anforderung.value = null;
    aktiv.value = null;
    zuletzt.value = ["koerper.loch"];
    return { ab, stuecke };
  };
  const speichern = async () => {
    aktiv.value = { id: "datei.exportieren", quelle: "nutzer" };
    anforderung.value = { felder: [] };
    assert.equal(await stand(), 8);
    geschrieben.value = szeneAus(gebohrt);
    anforderung.value = null;
    aktiv.value = null;
    assert.equal(await stand(), 9, "geschafft");
  };
  // Die Anfrage wird abgewiesen, wenn das Teil schon gebohrt ist: bis dahin wartet die Übung beim Loch, danach geht sie weiter
  const gefragt: number[] = [];
  let abweisen = () => {};
  const lauf = await bisZumLoch((h) => (gefragt.push(h), new Promise<{ koerper: number }>((_, nein) => (abweisen = () => nein(new Error("Kern neu gestartet"))))));
  assert.equal(await stand(), 6, "ob das Teil noch ein Stück ist, sagt erst die Antwort");
  assert.deepEqual(gefragt, [2], "gefragt wird nach dem gebohrten Teil");
  assert.equal(lauf.stuecke.value(2), undefined, "noch unterwegs");
  abweisen();
  assert.equal(await stand(), 7, "abgewiesen: weiter zum Speichern");
  assert.equal(lauf.stuecke.value(2), 1, "ein Stück");
  assert.equal(U.uebungGrund.value, null, "kein „zerfallen“");
  assert.deepEqual(gefragt, [2], "und nicht noch einmal gefragt");
  await speichern();
  lauf.ab();
  U.uebungBeenden();
  // Wirft die Anfrage gleich (das Teil ist schon freigegeben): ebenso ein Stück, ohne Warten
  const wirft = await bisZumLoch(() => {
    throw new Error("Teil freigegeben");
  });
  assert.equal(await stand(), 7, "geworfen: gleich weiter zum Speichern");
  assert.equal(wirft.stuecke.value(2), 1);
  await speichern();
  wirft.ab();
  U.uebungBeenden();
  // Gegenprobe: eine Antwort mit zwei Stücken zählt – zurück zum Loch mit dem Grund
  const zwei = await bisZumLoch(async () => ({ koerper: 2 }));
  assert.equal(await stand(), 4, "zwei Stücke: zurück zum Loch");
  assert.equal(U.uebungGrund.value, "zerfallen");
  assert.equal(zwei.stuecke.value(2), 2);
  zwei.ab();
  U.uebungBeenden();
});

await test("Start mit vorhandenem Teil: die Karte sagt in einem Satz, dass die Übung damit weitermacht – nur bis zum nächsten Schritt", () => {
  U.uebungStand.value = 4;
  U.uebungGrund.value = "weiter-teil";
  let h = render(<Uebung />);
  assert.ok(h.includes('data-testid="uebung-grund"'), h);
  assert.match(text(h), /Du hast schon ein Teil.*macht mit ihm weiter/);
  assert.ok(h.indexOf('data-testid="uebung-grund"') < h.indexOf('data-testid="uebung-text"'));
  assert.ok(!/nicht mehr da/.test(text(h)));
  U.uebungStand.value = 7;
  U.uebungGrund.value = "weiter-loch";
  h = render(<Uebung />);
  assert.match(text(h), /Dein Teil hat schon ein Loch.*macht mit ihm weiter/);
  assert.ok(!/Du hast schon ein Teil /.test(text(h)));
  assert.equal(fachwoerterIn(text(h)).length, 0);
  U.uebungGrund.value = null;
  assert.ok(!render(<Uebung />).includes('data-testid="uebung-grund"'), "ohne Grund kein Satz");
  U.uebungBeenden();
});

// Lage der Karte: Ansicht 282–724 × 55–610 (1024 × 640, „Geführt“), Karte 340 × 112, die Leiste des Befehls unten
const ANSICHT = { left: 282, top: 55, right: 724, bottom: 610 };
const FENSTER = { breite: 1024, hoehe: 640 };
const LEISTE = { left: 272, top: 487, right: 612, bottom: 596 };
const kasten = (l: Record<string, string>, hoehe: number, fensterHoehe = FENSTER.hoehe) => {
  const px = (x?: string) => (x === undefined ? undefined : parseFloat(x));
  const top = px(l.top) ?? fensterHoehe - px(l.bottom)! - hoehe;
  return { left: px(l.left)!, top, right: px(l.left)! + 340, bottom: top + hoehe };
};
await test("Karte bei einem Schritt mit Klick in die Ansicht: rückt aus dem Bereich, auf den geklickt wird – sonst bleibt sie links unten", () => {
  const teil = [{ x: 340, y: 270 }, { x: 430, y: 228 }, { x: 650, y: 305 }, { x: 640, y: 395 }, { x: 560, y: 440 }, { x: 345, y: 275 }]; // ein Quader von außen
  const u = (klick: { x: number; y: number }[][], hindernisse = [LEISTE]) => ({ ansicht: ANSICHT, fenster: FENSTER, hindernisse, klick });
  const unten = kartePlatzieren(112, u([]));
  assert.ok(unten.bottom !== undefined && unten.bottom !== "auto" && unten.top === undefined, "ohne Klickbereich: über der Leiste, wie bisher");
  assert.ok(kasten(unten, 112).bottom <= LEISTE.top - 12 + 0.5);
  assert.ok(bedeckung(kasten(unten, 112), [teil]) > 0.2, "Ausgangslage: dort liegt die Karte über dem Teil");
  const lage = kartePlatzieren(112, u([teil]));
  assert.ok(lage.top !== undefined && lage.bottom === "auto", "oben in der Ansicht, ohne den unteren Rand des Stils");
  assert.equal(lage.top, "67px");
  assert.equal(bedeckung(kasten(lage, 112), [teil]), 0, "und deckt das Teil nicht mehr zu");
  assert.ok(kasten(lage, 112).bottom <= ANSICHT.bottom && kasten(lage, 112).top >= ANSICHT.top);
  // Gegenproben: im großen Fenster liegt das Teil nicht unter der Karte – sie bleibt unten
  const gross = { ansicht: { left: 316, top: 55, right: 1144, bottom: 875 }, fenster: { breite: 1480, hoehe: 900 }, hindernisse: [{ left: 332, top: 775, right: 1028, bottom: 855 }] };
  const grossTeil = [{ x: 470, y: 360 }, { x: 627, y: 286 }, { x: 1008, y: 410 }, { x: 862, y: 688 }, { x: 487, y: 510 }];
  const l2 = kartePlatzieren(112, { ...gross, klick: [grossTeil] });
  assert.ok(l2.bottom !== undefined && l2.bottom !== "auto" && l2.top === undefined, "großes Fenster: bleibt links unten");
  assert.equal(bedeckung(kasten(l2, 112, 900), [grossTeil]), 0, "und sie deckt das Teil dort auch nicht zu");
  // verdeckt oben ein Hindernis den Platz (Inseln der Werkbank), bleibt sie unten: lieber das als die Insel zudecken
  const insel = { left: 290, top: 60, right: 700, bottom: 130 };
  assert.ok(kartePlatzieren(112, u([teil], [LEISTE, insel])).top === undefined);
  // Ist die Karte unten ohnehin frei vom Klickbereich (Teil klein, oben), bleibt sie unten
  const klein = [{ x: 450, y: 120 }, { x: 520, y: 120 }, { x: 520, y: 170 }, { x: 450, y: 170 }];
  assert.ok(kartePlatzieren(112, u([klein])).top === undefined);
  // Deckt sie oben wie unten, steht sie dort, wo sie weniger deckt (Teil reicht von der Mitte bis nahe an den oberen Rand)
  const hoch = [{ x: 330, y: 150 }, { x: 650, y: 150 }, { x: 650, y: 470 }, { x: 330, y: 470 }];
  assert.equal(kartePlatzieren(112, u([hoch])).top, "67px", "oben deckt sie weniger: dort liegt der Teil-Rand nur teilweise");
  const ganzTeil = [{ x: 290, y: 60 }, { x: 700, y: 60 }, { x: 700, y: 480 }, { x: 290, y: 480 }];
  assert.ok(kartePlatzieren(112, u([ganzTeil])).top === undefined, "füllt das Teil die Ansicht, bringt oben nichts: sie bleibt unten");
  // passt sie unten nicht in die Ansicht, steht sie oben (wie bisher)
  assert.equal(kartePlatzieren(112, { ...u([]), hindernisse: [{ left: 272, top: 100, right: 612, bottom: 596 }] }).top, "67px");
});

await test("bedeckung: Anteil der Karte über einem Teil – Berührung und Abstand zählen nicht, ein Dreieck neben der Ecke auch nicht", () => {
  const k = { left: 0, top: 0, right: 100, bottom: 100 };
  const ganz = [{ x: -10, y: -10 }, { x: 110, y: -10 }, { x: 110, y: 110 }, { x: -10, y: 110 }];
  assert.equal(bedeckung(k, [ganz]), 1);
  const halb = [{ x: -10, y: 50 }, { x: 110, y: 50 }, { x: 110, y: 110 }, { x: -10, y: 110 }];
  assert.ok(Math.abs(bedeckung(k, [halb]) - 0.5) < 0.05, "die untere Hälfte");
  assert.ok(Math.abs(bedeckung(k, [[...halb].reverse()]) - 0.5) < 0.05, "gleich, wie herum die Ecken stehen");
  assert.equal(bedeckung(k, [[{ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }]]), 0, "nur die Kante berührt");
  assert.equal(bedeckung(k, [[{ x: 90, y: 130 }, { x: 140, y: 80 }, { x: 140, y: 130 }]]), 0, "Dreieck dicht an der Ecke, aber daneben");
  assert.equal(bedeckung(k, []), 0);
  assert.equal(bedeckung(k, [[{ x: 10, y: 10 }, { x: 20, y: 20 }]]), 0, "zwei Punkte sind kein Teil");
});

await test("Jeder Schritt hat einen Weg heraus: „Übung beenden“ in allen 9, „Fertig“ am Ende; in „Geführt“ die Texte der Anleitungen", async () => {
  await anordnung("gefuehrt");
  for (let i = 0; i < SCHRITTE.length; i++) {
    U.uebungStand.value = i;
    const h = render(<Uebung />);
    assert.ok(h.includes('data-testid="uebung-beenden"'), `Schritt ${i + 1}`);
    assert.ok(text(h).includes(`${i + 1} / ${SCHRITTE.length}`));
    assert.ok(text(h).includes(text(SCHRITTE[i].text.replace(/\{[^}]+\}/g, ""))), SCHRITTE[i].text);
  }
  U.uebungBeenden();
});

// Ein Stück DOM für den Rahmen: Elemente je Auswahl mit Lage und Sichtbarkeit
// `oben` sagt, was an einem Punkt obenauf liegt (wie document.elementsFromPoint); `gerollt` ist die Lage nach
// scrollIntoView, `klasse` die Klasse für closest().
type Kasten = { left: number; top: number; width: number; height: number; gerollt?: { left: number; top: number }; klasse?: string };
function mitDom(elemente: Record<string, Kasten[]>, f: () => void, oben?: (x: number, y: number) => Kasten[]) {
  const da = new Map<Kasten, object>();
  const el = (k: Kasten): object => {
    if (!da.has(k)) {
      const e = {
        getBoundingClientRect: () => ({ ...k, right: k.left + k.width, bottom: k.top + k.height }),
        checkVisibility: () => k.width > 0,
        closest: (sel: string) => (k.klasse && sel.split(",").some((x) => x.trim() === `.${k.klasse}`) ? e : null),
        contains: (o: unknown) => o === e,
        scrollIntoView: () => void (k.gerollt && Object.assign(k, k.gerollt)),
      };
      da.set(k, e);
    }
    return da.get(k)!;
  };
  const dom = {
    querySelectorAll: (s: string) => (elemente[s] ?? []).map(el),
    querySelector: (s: string) => (elemente[s]?.[0] ? el(elemente[s][0]) : null),
    activeElement: null,
    ...(oben && { elementsFromPoint: (x: number, y: number) => oben(x, y).map(el) }),
  };
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { innerWidth: 1280, innerHeight: 800 } });
  globalThis.document = dom as unknown as Document;
  try {
    f();
  } finally {
    globalThis.document = OHNE_DOM as unknown as Document;
    delete (globalThis as { window?: unknown }).window;
  }
}
const rahmen = (h: string) => /data-testid="uebung-rahmen" style="left: ?(-?\d+)px; ?top: ?(-?\d+)px/.exec(h)?.slice(1).map(Number) ?? null;

await test("Zeiger: erstes sichtbares Ziel; fehlt das erste (oder hat es keine Fläche), das nächste; fehlen alle, kein Rahmen", async () => {
  await anordnung("gefuehrt");
  const [erstes, zweites] = anleitungFuer("koerper.quader")!.schritte[0].zeigt!;
  U.uebungStand.value = 0;
  mitDom({ [erstes]: [{ left: 300, top: 200, width: 90, height: 40 }], [zweites]: [{ left: 100, top: 50, width: 80, height: 30 }] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [294, 194], "das erste Ziel");
  });
  mitDom({ [zweites]: [{ left: 100, top: 50, width: 80, height: 30 }] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [94, 44], "das erste fehlt → das zweite");
  });
  mitDom({ [erstes]: [{ left: 300, top: 200, width: 0, height: 0 }], [zweites]: [{ left: 100, top: 50, width: 80, height: 30 }] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [94, 44], "das erste ohne Fläche → das zweite");
  });
  mitDom({}, () => {
    const h = render(<Uebung />);
    assert.equal(rahmen(h), null, "kein Ziel → kein Rahmen");
    assert.ok(h.includes('data-testid="uebung-beenden"'), "die Karte bleibt mit dem Weg heraus");
  });
  // Die Karte sitzt links unten in der Ansicht
  mitDom({ '[data-testid="ansicht"]': [{ left: 260, top: 60, width: 700, height: 600 }] }, () => {
    const h = render(<Uebung />);
    assert.ok(/class="uebung-karte"[^>]*style="left: ?272px; ?bottom: ?152px/.test(h), h);
  });
  U.uebungBeenden();
});

await test("Zeiger: liegt am Mittelpunkt etwas anderes obenauf, wird das Ziel in seine Spalte gerollt; hilft das nicht, das nächste Ziel", async () => {
  await anordnung("gefuehrt");
  U.uebungStand.value = 4; // „Rundes Loch bohren“
  // Ziele: die Zeile unter „Was möchtest du tun?“, sonst der Knopf des Befehls – nie der Knopf von „Nächster Schritt“:
  // die Karte gibt es während der Übung nicht (app/naechster.ts karteFuer)
  assert.deepEqual(SCHRITTE[4].zeigt, ['[data-testid="gf-koerper.loch"]', '[data-befehl="koerper.loch"]']);
  const [gf, befehl] = SCHRITTE[4].zeigt;
  const liste = { left: 0, top: 550, width: 260, height: 150 }; // „Deine Teile“ über dem unteren Teil der Werkzeugspalte
  const unter = (k: { left: number; top: number; width: number; height: number }) => (x: number, y: number) => x >= k.left && x < k.left + k.width && y >= k.top && y < k.top + k.height;
  // die Werkzeugliste lässt sich so rollen, dass der Knopf frei liegt
  const knopf: Kasten = { left: 14, top: 626, width: 221, height: 48, gerollt: { left: 14, top: 300 } };
  const anderer: Kasten = { left: 29, top: 196, width: 126, height: 30 }; // ein Knopf des Lochs an anderer Stelle
  const welt = (x: number, y: number) => (unter(liste)(x, y) ? [liste] : unter(knopf)(x, y) ? [knopf] : unter(anderer)(x, y) ? [anderer] : []);
  mitDom({ [gf]: [knopf], [befehl]: [anderer] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [8, 294], "hereingerollt: Rahmen um den Knopf an seiner neuen Stelle");
  }, welt);
  // die Liste lässt sich nicht rollen: der Knopf bleibt verdeckt → das nächste Ziel
  const fest: Kasten = { left: 14, top: 626, width: 221, height: 48 };
  mitDom({ [gf]: [fest], [befehl]: [anderer] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [23, 190]);
  }, (x, y) => (unter(liste)(x, y) ? [liste] : unter(anderer)(x, y) ? [anderer] : []));
  // Gegenprobe: der Knopf von „Nächster Schritt“ bekommt nie den Rahmen – auch nicht, wenn er gerade das Loch starten würde
  for (const naechster of ['[data-testid="naechster-schritt-knopf"]', '[data-testid="naechster-schritt-knopf"][data-vorschlag="koerper.loch"]'])
    mitDom({ [gf]: [fest], [naechster]: [anderer] }, () => {
      assert.equal(rahmen(render(<Uebung />)), null, naechster);
    }, (x, y) => (unter(liste)(x, y) ? [liste] : unter(anderer)(x, y) ? [anderer] : []));
  // Die eigenen Hinweise (Übungskarte, Tour) verdecken nichts
  const karte: Kasten = { left: 0, top: 0, width: 400, height: 400, klasse: "uebung-karte" };
  const tour: Kasten = { left: 0, top: 0, width: 1280, height: 800, klasse: "tour" };
  mitDom({ [gf]: [anderer] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [23, 190]);
  }, (x, y) => [karte, tour, ...(unter(anderer)(x, y) ? [anderer] : [])]);
  // Mittelpunkt außerhalb des Fensters: nicht sichtbar, auch wenn ein Rand hereinragt
  mitDom({ [gf]: [{ left: 1250, top: 100, width: 100, height: 40 }], [befehl]: [anderer] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [23, 190]);
  }, (x, y) => (unter(anderer)(x, y) ? [anderer] : []));
  mitDom({ [gf]: [{ left: 1250, top: 100, width: 100, height: 40 }], [befehl]: [anderer] }, () => {
    assert.deepEqual(rahmen(render(<Uebung />)), [23, 190], "auch ohne Lagebestimmung des Browsers");
  });
  U.uebungBeenden();
});

const lage = (h: string) => /class="uebung-karte"[^>]*style="([^"]*)"/.exec(h)?.[1].replace(/\s/g, "") ?? null;
await test("Lage: die Karte rückt über die Leiste des laufenden Befehls und die Inseln der Werkbank; ist darüber kein Platz, oben in die Ansicht", () => {
  const ansicht = { '[data-testid="ansicht"]': [{ left: 260, top: 60, width: 700, height: 600 }] };
  U.uebungStand.value = 1;
  // Leiste unten über die ganze Breite (Fenster 1280 × 800, Ansicht bis 660): Karte 12 px über ihr
  mitDom({ ...ansicht, ".befehlsleiste": [{ left: 272, top: 553, width: 600, height: 100 }] }, () => {
    assert.equal(lage(render(<Uebung />)), "left:272px;bottom:259px;");
  });
  // dieselbe Leiste als Karte eines Befehls (Export in der Werkstatt)
  mitDom({ ...ansicht, ".befehl-panel": [{ left: 400, top: 500, width: 500, height: 150 }] }, () => {
    assert.equal(lage(render(<Uebung />)), "left:272px;bottom:312px;");
  });
  // Gegenprobe: Leiste rechts daneben (keine Überdeckung) bzw. unsichtbar – die Karte bleibt unten
  mitDom({ ...ansicht, ".befehlsleiste": [{ left: 700, top: 553, width: 200, height: 100 }] }, () => {
    assert.equal(lage(render(<Uebung />)), "left:272px;bottom:152px;");
  });
  mitDom({ ...ansicht, ".befehlsleiste": [{ left: 272, top: 553, width: 0, height: 0 }] }, () => {
    assert.equal(lage(render(<Uebung />)), "left:272px;bottom:152px;");
  });
  // Werkbank: die Inseln über der Ansicht (Werkzeuge, Zeichnen, Status) deckt die Karte auch nicht zu
  mitDom({ ...ansicht, ".wb-status": [{ left: 270, top: 620, width: 300, height: 30 }], ".wb-insel": [{ left: 640, top: 400, width: 200, height: 100 }, { left: 20, top: 300, width: 60, height: 200 }] }, () => {
    assert.equal(lage(render(<Uebung />)), "left:272px;bottom:192px;");
  });
  // Niedrige Ansicht (60 … 360), Leiste fast ganz oben: darüber passt die Karte nicht → oben in die Ansicht
  mitDom({ '[data-testid="ansicht"]': [{ left: 260, top: 60, width: 700, height: 300 }], ".befehlsleiste": [{ left: 272, top: 150, width: 600, height: 200 }] }, () => {
    assert.equal(lage(render(<Uebung />)), "left:272px;top:72px;bottom:auto;");
  });
  U.uebungBeenden();
});

await test("Werkstatt: Texte und Ziele für diese Anordnung (Suche statt „Was möchtest du tun?“); Geführt: die Anleitung", async () => {
  await anordnung("werkstatt");
  U.uebungStand.value = 4;
  mitDom({ "[data-befehl-suche]": [{ left: 700, top: 8, width: 200, height: 24 }] }, () => {
    const h = render(<Uebung />);
    assert.match(text(h), /Leertaste/);
    assert.ok(!text(h).includes("Was möchtest du tun"), h);
    assert.deepEqual(rahmen(h), [694, 2], "Rahmen um die Suche");
  });
  U.uebungStand.value = 0;
  assert.ok(!text(render(<Uebung />)).includes("Fertige Teile"));
  await anordnung("gefuehrt");
  assert.ok(text(render(<Uebung />)).includes(text(SCHRITTE[0].text)));
  U.uebungBeenden();
});

await test("Hilfe → Erste Schritte: Eintrag „Übung: Dein erstes Teil“ mit „Übung starten“; Gegenprobe unter „Drucken“ ohne", () => {
  H.hilfeZeigen({ abschnitt: "erste-schritte" });
  let h = render(<HilfeFenster />);
  assert.ok(h.includes('data-testid="hilfe-uebung"') && h.includes("Übung starten"), "Knopf da");
  assert.ok(h.includes("Übung: Dein erstes Teil"));
  assert.ok(h.indexOf("Das erste Teil") < h.indexOf("Übung: Dein erstes Teil"), "hinter „Das erste Teil“");
  H.hilfeZeigen({ abschnitt: "drucken" });
  h = render(<HilfeFenster />);
  assert.ok(!h.includes('data-testid="hilfe-uebung"'));
  H.hilfeSchliessen();
});

await test("„Ich bin neu“ startet die Übung bei 0; Gegenprobe (Werkstatt-Schutz): „Ich kenne CAD“ startet sie nicht", async () => {
  E.einstellungen.value = S.einstellungenLesen(null);
  U.uebungBeenden();
  await W.willkommenWaehlen("neu");
  assert.equal(U.uebungStand.value, 0);
  U.uebungBeenden();
  E.einstellungen.value = S.einstellungenLesen(null);
  await W.willkommenWaehlen("cad");
  assert.equal(U.uebungStand.value, null);
});

await test("Alltagssprache: Karte, Abschluss, Gründe, Knöpfe, Tooltip und Hilfe-Eintrag ohne Fachwort", async () => {
  const texte: string[] = [];
  U.uebungStand.value = 0;
  const h = render(<Uebung />);
  texte.push(text(h), /data-tip="([^"]+)"/.exec(h)![1]);
  U.uebungStand.value = 9;
  texte.push(text(render(<Uebung />)));
  U.uebungBeenden();
  const { GRUND_TEXT } = await import("../src/app/ui/Uebung.tsx");
  texte.push(...Object.values(GRUND_TEXT));
  H.hilfeZeigen({ abschnitt: "erste-schritte" });
  const hilfe = render(<HilfeFenster />);
  const eintrag = /Übung: Dein erstes Teil[\s\S]*?Übung starten/.exec(hilfe)![0];
  texte.push(text(eintrag));
  H.hilfeSchliessen();
  for (const t of texte) assert.deepEqual(fachwoerterIn(t), [], t);
});

console.log(`\n${n} Fälle grün`);
