// „Nächster Schritt“ in der Anordnung „Geführt“ (app/naechster.ts) in der echten App: leere Szene → „Dein erstes Teil“
// mit dem Knopf „Quader“, der den Befehl startet; nach dem Quader „Teil anklicken“ ohne Knopf; „Nicht jetzt“ blendet ihn
// aus. Der Loch-Vorschlag braucht den Befehl koerper.loch und ist bis dahin übersprungen. Nach einem Loch kommt „Fertig
// zum Drucken?“: ein abgebrochener Export (Esc) lässt ihn stehen, erst ein geschriebener nimmt ihn weg; ein weiteres Loch
// bringt ihn zurück, ebenso nach „Nicht jetzt“. Gegenprobe: in „Werkstatt“ gibt es den Block nicht. Zwei Regeln mit echtem
// Kern: eine gewählte Kugel (keine ebene Fläche) bekommt keinen Loch-Vorschlag; gibt es Teile, aber keines ist zu sehen
// (das einzige Teil ist gebohrt und ausgeblendet), schlägt „Geführt“ nichts vor – weder Speichern noch „Dein erstes Teil“.
// Dazu die Karte selbst: sie steht im Bild, wenn sie erscheint, wechselt oder die Übung endet (auch in einer nach unten gerollten
// Spalte); während der Übung gibt es keine Karte; ein Doppelklick startet nur ein Werkzeug; ein Teil, das durch ein zu breites
// Loch in lose Stücke zerfällt, bekommt einen Hinweis statt „Fertig zum Drucken?“; Löschen sagt in „Geführt“, wie Rückgängig das
// Teil zurückholt; eine offene Zeichnung bekommt „Zeichnung noch offen“, erst eine geschlossene „Zeichnung hochziehen“.
import { expect, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

test.describe.configure({ mode: "serial" });
let s: Sitzung;
type Szene = { objekte: { art: string }[]; auswahl: { objekte: string[] }; befehl: string | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const canvas = () => s.seite.locator(".ansicht2-canvas");
const vorschlag = () => s.seite.getByTestId("naechster-schritt");
const id = (t: string) => s.seite.getByTestId(t);
type V3 = [number, number, number];
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number } | null>;
async function klickAuf(p: V3) {
  const b = await bild(p);
  expect(b, `Punkt ${p} im Bild`).not.toBeNull();
  await s.seite.mouse.click(b!.x, b!.y);
}
// Mitte der Oberseite in Welt: Hülle aus dem Kern, die acht Ecken mit der Platzierung des Teils umgerechnet
async function oberseite(oid: string): Promise<V3> {
  return s.seite.evaluate(async (oid) => {
    const o = (window.__fw!.szene() as { objekte: { id: string; handle: number; platzierung: number[] }[] }).objekte.find((x) => x.id === oid)!;
    const i = (await window.__fw!.kern!.anfrage("info", { handle: o.handle })) as { min: number[]; max: number[] };
    const m = o.platzierung;
    const ecken = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => {
      const p = [j & 1 ? i.max[0] : i.min[0], j & 2 ? i.max[1] : i.min[1], j & 4 ? i.max[2] : i.min[2]];
      return [0, 1, 2].map((a) => m[a] * p[0] + m[4 + a] * p[1] + m[8 + a] * p[2] + m[12 + a]);
    });
    const lo = [0, 1, 2].map((a) => Math.min(...ecken.map((e) => e[a])));
    const hi = [0, 1, 2].map((a) => Math.max(...ecken.map((e) => e[a])));
    return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2]] as [number, number, number];
  }, oid);
}
// Ein rundes Loch von oben, `dx` mm neben der Mitte der Oberseite – über „Was möchtest du tun?“, nur mit Klicks und Zahlen
async function lochBohren(oid: string, durchmesser: number, dx: number) {
  const m = await oberseite(oid);
  await id("gf-koerper.loch").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.loch");
  await klickAuf([m[0] + dx, m[1], m[2]]);
  await expect(id("schritt")).toHaveText("Schritt 2 von 2");
  await s.seite.keyboard.type(String(durchmesser));
  await s.seite.locator(".befehlsleiste .ok").click();
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
}
const anordnung = (id: "gefuehrt" | "werkstatt") => s.seite.evaluate((x) => window.__fw!.anordnungSetzen(x), id).then(() => s.seite.locator(`.app2[data-anordnung="${id}"]`).waitFor());

async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
});
test.afterAll(async () => {
  await s?.beenden();
});

test("Leere Szene: „Dein erstes Teil“, der Knopf „Quader“ startet den Befehl", async () => {
  await anordnung("gefuehrt");
  await expect(s.seite.getByTestId("naechster-schritt-titel")).toHaveText("Dein erstes Teil");
  await expect(s.seite.getByTestId("naechster-schritt-knopf")).toHaveText("Quader");
  await s.seite.getByTestId("naechster-schritt-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  expect((await szene()).objekte.filter((o) => o.art === "koerper")).toHaveLength(1);
});

test("Nach dem Quader: „Teil anklicken“ ohne Knopf; „Nicht jetzt“ blendet ihn aus", async () => {
  await canvas().hover();
  await s.seite.keyboard.press("Escape"); // nichts gewählt
  await ruhig();
  await expect(s.seite.getByTestId("naechster-schritt-titel")).toHaveText("Teil anklicken");
  await expect(s.seite.getByTestId("naechster-schritt-knopf")).toHaveCount(0);
  await s.seite.getByTestId("naechster-schritt-weg").click();
  await expect(vorschlag()).toHaveCount(0);
  // Wegklicken hält, solange sich zuletzt und die Teilezahl nicht ändern
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await ruhig();
  await expect(vorschlag()).toHaveCount(0);
});

test("Teil gewählt: „Ein Loch hinein?“ mit dem Knopf „Rundes Loch bohren“, der den Befehl startet", async () => {
  const teil = ((await szene()) as unknown as { objekte: { id: string; art: string }[] }).objekte.find((o) => o.art === "koerper")!;
  await s.seite.getByTestId(`outliner-${teil.id}`).click();
  await expect(s.seite.getByTestId("naechster-schritt-titel")).toHaveText("Ein Loch hinein?");
  await expect(s.seite.getByTestId("naechster-schritt-knopf")).toHaveText("Rundes Loch bohren");
  await s.seite.getByTestId("naechster-schritt-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.loch");
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
});

let quaderId = "";

test("Nach einem Loch: „Fertig zum Drucken?“; Esc im Export lässt den Vorschlag stehen, erst ein geschriebener Export nimmt ihn weg", async () => {
  await anordnung("gefuehrt");
  quaderId = ((await szene()) as unknown as { objekte: { id: string; art: string }[] }).objekte.find((o) => o.art === "koerper")!.id;
  await id(`outliner-${quaderId}`).click();
  await lochBohren(quaderId, 6, 0);
  await expect(id("naechster-schritt-titel")).toHaveText("Fertig zum Drucken?");
  // abgebrochen mit Esc: nichts geschrieben, der Vorschlag bleibt
  await id("naechster-schritt-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await expect(id("naechster-schritt-titel")).toHaveText("Fertig zum Drucken?");
  // geschrieben: der Vorschlag verschwindet
  await id("naechster-schritt-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("datei.exportieren");
  await s.seite.locator("button.ok").click();
  await expect.poll(async () => (await s.seite.locator(".meldung2").textContent().catch(() => "")) ?? "").toContain("Gespeichert");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await expect(vorschlag()).toHaveCount(0);
});

test("Noch ein Loch nach dem Export: das geänderte Teil gilt wieder als nicht gespeichert; „Nicht jetzt“ hält nur bis zur nächsten Änderung", async () => {
  await lochBohren(quaderId, 4, 12);
  await expect(id("naechster-schritt-titel")).toHaveText("Fertig zum Drucken?");
  await id("naechster-schritt-weg").click();
  await expect(vorschlag()).toHaveCount(0);
  // wieder ein Loch: der weggeklickte Stand ist überholt, der Vorschlag kommt zurück
  await lochBohren(quaderId, 5, -12);
  await expect(id("naechster-schritt-titel")).toHaveText("Fertig zum Drucken?");
});

test("Gegenprobe Werkstatt: der Block „Nächster Schritt“ gibt es dort nicht", async () => {
  await anordnung("werkstatt");
  await ruhig();
  await expect(vorschlag()).toHaveCount(0);
});

// Frische App in „Geführt“ für die folgenden Fälle (die Gegenprobe oben lässt die erste in „Werkstatt“ zurück)
async function neuStarten() {
  await s.beenden();
  s = await appStarten();
  await ruhig();
  await anordnung("gefuehrt");
}
const teile = async () => ((await szene()) as unknown as { objekte: { id: string; art: string }[] }).objekte.filter((o) => o.art === "koerper");

test("Kugel gewählt (keine ebene Fläche): kein Loch-Vorschlag; ein Quader mit ebenen Flächen bekommt ihn", async () => {
  await neuStarten();
  // erst die Kugel, dann der Quader: der letzte Befehl ist „Quader“, der Loch-Vorschlag hängt also nur an der Auswahl
  await id("gf-suche").click();
  await s.seite.keyboard.type("Kugel");
  await s.seite.locator(".suche-zeile").first().click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.kugel");
  await klickAuf([60, 0, 0]);
  await s.seite.keyboard.type("8");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await id("fertig-koerper.quader").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  const ks = await teile();
  expect(ks).toHaveLength(2);
  const quader = (await szene()) as unknown as { objekte: { id: string; art: string; name: string }[]; auswahl: { objekte: string[] } };
  const quaderId = quader.auswahl.objekte[0];
  // der Quader ist gewählt: Loch wird vorgeschlagen
  await expect(id("naechster-schritt-titel")).toHaveText("Ein Loch hinein?");
  // jetzt die Kugel wählen (das andere Teil): der Befehl davor war weiter „Quader“, trotzdem kein Loch
  const kugelId = ks.find((o) => o.id !== quaderId)!.id;
  await id(`outliner-${kugelId}`).click();
  await expect.poll(async () => (await szene()).auswahl.objekte).toEqual([kugelId]);
  await ruhig();
  await expect(vorschlag()).toHaveCount(0);
  // Gegenprobe: wieder den Quader wählen, der Vorschlag kommt zurück
  await id(`outliner-${quaderId}`).click();
  await expect(id("naechster-schritt-titel")).toHaveText("Ein Loch hinein?");
});

// Ist die Karte „Nächster Schritt“ ganz zu sehen – im Fenster und innerhalb der Spalte, die sie trägt? `rollt`: so viele
// rollende Spalten umgeben sie
const kartenLage = () =>
  s.seite.evaluate(() => {
    const k = document.querySelector('[data-testid="naechster-schritt"]');
    if (!k) return null;
    const r = k.getBoundingClientRect();
    let oben = 0, unten = innerHeight, rollt = 0;
    for (let p = k.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if (o === "visible") continue;
      const b = p.getBoundingClientRect();
      oben = Math.max(oben, b.top);
      unten = Math.min(unten, b.bottom);
      if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight) rollt++;
    }
    return { sichtbar: r.top >= oben - 1 && r.bottom <= unten + 1, rollt };
  });
// Die Spalte links ganz nach unten rollen, wie nach einem Klick ganz unten oder dem Ziel der Übung
const spalteNachUnten = () =>
  s.seite.evaluate(() => {
    for (let p = document.querySelector('[data-testid="naechster-schritt"], [data-testid="was-tun"]')?.parentElement ?? null; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight) p.scrollTop = p.scrollHeight;
  });

test("Die Karte „Nächster Schritt“ ist zu sehen, wenn sie erscheint oder wechselt, und nach dem Ende der Übung – auch in einer weit nach unten gerollten Spalte", async () => {
  await neuStarten();
  await s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 700));
  await s.seite.waitForFunction(() => innerHeight <= 720);
  await ruhig();
  await expect(id("naechster-schritt-titel")).toHaveText("Dein erstes Teil");
  // Spalte ganz unten: die Karte steht oben aus dem Bild (Voraussetzung: die Spalte rollt in diesem Fenster überhaupt)
  await spalteNachUnten();
  expect((await kartenLage())?.rollt, "die linke Spalte rollt im kleinen Fenster").toBeGreaterThan(0);
  expect((await kartenLage())?.sichtbar, "ganz unten gerollt steht die Karte nicht im Bild").toBe(false);
  // Ein Teil bauen: die Karte wechselt zu „Ein Loch hinein?“ und muss zu sehen sein
  await id("fertig-koerper.quader").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  await expect(id("naechster-schritt-titel")).toHaveText("Ein Loch hinein?");
  await expect.poll(async () => (await kartenLage())?.sichtbar, "die neue Karte steht im Bild").toBe(true);
  // Wechsel ohne laufenden Befehl: abwählen („Teil anklicken“), Spalte nach unten, das Teil unten in der Liste anklicken –
  // die Karte wird zu „Ein Loch hinein?“ und muss wieder oben im Bild stehen
  await canvas().hover();
  await s.seite.keyboard.press("Escape");
  await expect(id("naechster-schritt-titel")).toHaveText("Teil anklicken");
  await spalteNachUnten();
  expect((await kartenLage())?.sichtbar).toBe(false);
  await id(`outliner-${(await teile())[0].id}`).click();
  await expect(id("naechster-schritt-titel")).toHaveText("Ein Loch hinein?");
  await expect.poll(async () => (await kartenLage())?.sichtbar, "der Wechsel der Karte bringt sie ins Bild").toBe(true);
  // Nach der Übung: ihr Ziel rollt die Spalte, beim Beenden muss die Karte wieder da sein
  await spalteNachUnten();
  expect((await kartenLage())?.sichtbar).toBe(false);
  await id("gf-hilfe").click();
  await id("hilfe-uebung").click();
  await expect(id("uebung")).toBeVisible();
  await id("uebung-beenden").click();
  await expect(id("uebung")).toHaveCount(0);
  await expect.poll(async () => (await kartenLage())?.sichtbar, "nach dem Ende der Übung steht die Karte im Bild").toBe(true);
});

test("Während der Übung führt sie allein: ein Zylinder statt des Quaders bringt keine zweite Karte („Ein Loch hinein?“) – nach dem Ende gilt „Nächster Schritt“ wieder", async () => {
  await neuStarten();
  await expect(id("naechster-schritt-titel")).toHaveText("Dein erstes Teil");
  await id("gf-hilfe").click();
  await id("hilfe-uebung").click();
  await expect(id("uebung")).toHaveAttribute("data-schritt", "0");
  // leere Szene: die Übung sagt „Quader“ – keine zweite Karte daneben, auch keine, die dasselbe sagt
  await expect(vorschlag()).toHaveCount(0);
  // Zylinder statt Quader
  await id("fertig-koerper.zylinder").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.zylinder");
  await tippen(0, 0);
  await tippen(10);
  await tippen(10);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  expect(await teile()).toHaveLength(1);
  // die Übung bleibt beim Quader, und „Nächster Schritt“ schlägt nichts anderes vor
  await expect(id("uebung")).toHaveAttribute("data-schritt", "0");
  await expect(vorschlag()).toHaveCount(0);
  // Gegenprobe: Übung beenden – die gewohnte Karte zum gewählten Zylinder ist wieder da
  await id("uebung-beenden").click();
  await expect(id("uebung")).toHaveCount(0);
  await expect(id("naechster-schritt-titel")).toHaveText("Ein Loch hinein?");
});

test("Doppelklick in der linken Spalte startet nur das Werkzeug unter dem ersten Klick – der zweite trifft nicht, was erst durch das Nachrücken unter den Zeiger kam", async () => {
  await neuStarten();
  // Der zweite Klick eines Doppelklicks (Klickzahl 2, dieselbe Stelle): der erste hat den Befehl gestartet, die Karte weggenommen
  // und die Listen hochgeschoben – darunter liegt jetzt ein anderes Werkzeug
  async function doppelklick(testid: string, erwartet: string) {
    const knopf = id(testid);
    await knopf.scrollIntoViewIfNeeded();
    const b = (await knopf.boundingBox())!;
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await s.seite.mouse.click(x, y);
    await expect.poll(async () => (await szene()).befehl).toBe(erwartet);
    await expect(vorschlag()).toHaveCount(0);
    const darunter = await s.seite.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("data-testid") ?? null, [x, y]);
    expect(darunter, `unter dem Zeiger liegt nach dem Nachrücken ein anderer Knopf (nicht ${testid})`).not.toBeNull();
    expect(darunter).not.toBe(testid);
    await s.seite.mouse.move(x, y);
    await s.seite.mouse.down({ clickCount: 2 });
    await s.seite.mouse.up({ clickCount: 2 });
    await ruhig();
    expect((await szene()).befehl, `der zweite Klick traf „${darunter}“ und startete etwas anderes`).toBe(erwartet);
    await canvas().hover();
    await s.seite.keyboard.press("Escape");
    await expect.poll(async () => (await szene()).befehl).toBeNull();
    await expect(vorschlag()).toHaveCount(1);
  }
  // Knopf der Karte „Dein erstes Teil“: darunter rückt „Was möchtest du tun?“ nach
  await doppelklick("naechster-schritt-knopf", "koerper.quader");
  // Eintrag aus „Was möchtest du tun?“: darunter rückt „Fertige Teile“ nach
  await doppelklick("gf-kurven.polylinie", "kurven.polylinie");
  // Gegenprobe: ein einzelner Klick kurz danach auf einen anderen Knopf wirkt wie immer – nur der Doppelklick wird nicht doppelt gewertet
  await id("fertig-koerper.zylinder").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.zylinder");
});

test("Teil aus mehreren losen Stücken (Loch breiter als das Teil): Hinweis mit dem Rat „Rückgängig und kleiner bohren“, und „Fertig zum Drucken?“ bleibt aus", async () => {
  await neuStarten();
  await id("fertig-koerper.quader").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(15);
  await ruhig();
  const quader = (await teile())[0].id;
  // Quader 40 × 20 × 15, Loch mit 25 mm: breiter als das Teil, die beiden Längsseiten brechen durch – zwei lose Stücke
  await lochBohren(quader, 25, 0);
  await expect(id("naechster-schritt-titel")).toHaveText("Das Teil ist zerfallen");
  await expect(id("naechster-schritt")).toContainText("2 losen Stücken – ↶ Rückgängig und kleiner bohren");
  await expect(id(`hinweis-getrennt:${quader}`)).toBeVisible();
  await expect(id("keine-hinweise")).toHaveCount(0);
  await expect(id("naechster-schritt")).not.toContainText("Fertig zum Drucken?");
  // Der Knopf nimmt den Schritt zurück: das Teil ist wieder ganz, der Hinweis weg
  await id("naechster-schritt-knopf").click();
  await expect(id(`hinweis-getrennt:${quader}`)).toHaveCount(0);
  await expect(id("keine-hinweise")).toBeVisible();
  // Gegenprobe: ein kleineres Loch lässt das Teil ganz – dann kommt wie gewohnt „Fertig zum Drucken?“
  await id(`outliner-${quader}`).click();
  await lochBohren(quader, 6, 0);
  await expect(id("naechster-schritt-titel")).toHaveText("Fertig zum Drucken?");
  await expect(id("keine-hinweise")).toBeVisible();
});

test("Teil löschen: in „Geführt“ sagt eine Meldung, dass es weg ist und dass Rückgängig es zurückholt; die Werkstatt löscht still wie bisher", async () => {
  await neuStarten();
  await id("fertig-koerper.quader").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  const quader = (await teile())[0];
  const meldungen = s.seite.locator(".meldung2");
  await canvas().hover();
  await s.seite.keyboard.press("Delete");
  await expect.poll(async () => (await teile()).length).toBe(0);
  await expect(meldungen).toContainText("gelöscht – ↶ Rückgängig holt es zurück");
  // Rückgängig holt es zurück (die Meldung nennt den Namen des Teils)
  await id("rueckgaengig").click();
  await expect.poll(async () => (await teile()).length).toBe(1);
  const name = ((await szene()) as unknown as { objekte: { id: string; name: string }[] }).objekte.find((o) => o.id === quader.id)!.name;
  await s.seite.keyboard.press("Escape");
  await id(`outliner-${quader.id}`).click();
  await canvas().hover();
  await s.seite.keyboard.press("Delete");
  await expect(meldungen).toContainText(`‚${name}‘ gelöscht – ↶ Rückgängig holt es zurück`);
  // Gegenprobe Werkstatt: dasselbe Löschen bleibt still
  await id("rueckgaengig").click();
  await expect.poll(async () => (await teile()).length).toBe(1);
  await id(`outliner-${quader.id}`).click();
  await anordnung("werkstatt");
  await ruhig();
  await canvas().hover();
  await s.seite.keyboard.press("Delete");
  await expect.poll(async () => (await teile()).length).toBe(0);
  await ruhig();
  await expect(meldungen).toHaveCount(0);
});

test("Einziges Teil gebohrt und ausgeblendet: kein Vorschlag – weder „Fertig zum Drucken?“ noch „Dein erstes Teil“", async () => {
  await neuStarten();
  await id("fertig-koerper.quader").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.quader");
  await tippen(0, 0);
  await tippen(40, 20);
  await tippen(10);
  await ruhig();
  const quaderId = (await teile())[0].id;
  await lochBohren(quaderId, 6, 0);
  await expect(id("naechster-schritt-titel")).toHaveText("Fertig zum Drucken?");
  // Teil ausblenden (H blendet das gewählte Teil aus): es gibt es noch, zu sehen ist nichts
  await canvas().hover();
  await s.seite.keyboard.press("h");
  await expect.poll(async () => ((await szene()) as unknown as { objekte: { sichtbar: boolean }[] }).objekte.every((o) => !o.sichtbar)).toBe(true);
  await ruhig();
  expect(await teile()).toHaveLength(1);
  await expect(vorschlag()).toHaveCount(0);
  // Gegenprobe: wieder eingeblendet (Alt+H) ist der Weg zum Speichern wieder da oder zumindest ein Vorschlag steht
  await s.seite.keyboard.press("Alt+h");
  await expect.poll(async () => ((await szene()) as unknown as { objekte: { sichtbar: boolean }[] }).objekte.some((o) => o.sichtbar)).toBe(true);
  await ruhig();
  await expect(vorschlag()).toHaveCount(1);
});

test("Rechteck gezeichnet, noch nicht hochgezogen: „Zeichnung hochziehen“ statt „Dein erstes Teil“ – der Knopf startet das Hochziehen", async () => {
  await neuStarten();
  await id("gf-kurven.rechteck").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await tippen(0, 0);
  await tippen(40, 20);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  // die Zeichnung ist da und zu sehen, ein Teil gibt es noch nicht
  expect((await szene()).objekte.some((o) => o.art === "skizze")).toBe(true);
  expect(await teile()).toHaveLength(0);
  await expect(id("naechster-schritt-titel")).toHaveText("Zeichnung hochziehen");
  await expect(id("naechster-schritt-knopf")).toHaveText("Fläche hochziehen");
  await id("naechster-schritt-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("koerper.hochziehen");
});

test("Offene Zeichnung (Linienzug ohne Schluss): „Zeichnung noch offen“ sagt, was fehlt; mit einem Rechteck dazu – geschlossen und offen zugleich – kommt „Zeichnung hochziehen“", async () => {
  await neuStarten();
  await id("gf-kurven.polylinie").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.polylinie");
  await tippen(0, 0);
  await klickAuf([30, 0, 0]);
  await s.seite.keyboard.press("Enter"); // beendet den Linienzug offen
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  expect((await szene()).objekte.some((o) => o.art === "skizze")).toBe(true);
  expect(await teile()).toHaveLength(0);
  await expect(id("naechster-schritt-titel")).toHaveText("Zeichnung noch offen");
  await expect(id("naechster-schritt")).toContainText("geschlossene Form");
  await expect(id("naechster-schritt-knopf")).toHaveText("Rechteck zeichnen");
  // Der Knopf startet das Rechteck; danach gibt es eine geschlossene Form, die offene Linie bleibt daneben stehen
  await id("naechster-schritt-knopf").click();
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.rechteck");
  await tippen(0, 10);
  await tippen(40, 20);
  await expect.poll(async () => (await szene()).befehl).toBeNull();
  await ruhig();
  await expect(id("naechster-schritt-titel")).toHaveText("Zeichnung hochziehen");
  await expect(id("naechster-schritt-knopf")).toHaveText("Fläche hochziehen");
});
