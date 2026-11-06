// Louis' Abnahme 0.9.0 (F11 §B8) in der echten App, über die Oberfläche, gegen den Desktop-Kern (fwkern/OCCT; der
// erste Test prüft, dass er läuft – ohne natives Addon fiele die App auf WASM zurück und der Test bricht ab):
//   1. Halterplatte skizzieren: Rechteck 60×40 (Ecke fest, zwei Maße), alle Ecken R5, Bohrung als Kreis konzentrisch
//      zum Eckbogen unten links, Ø 6,4 → voll bestimmt, Statusleiste „voll bestimmt · 0 Freiheitsgrade“.
//   2. Hochziehen auf 5. Körpermaß an der Bohrung Ø 6,4 → 6,6 und an Unter-/Oberseite die Dicke 5 → 6.
//   3. Ebene mittig (z = 3) aus Unter- und Oberseite, darauf eine zweite Skizze: Linienzug mit tangentialem Bogen,
//      Querlinie, Trimmen; die rechte Region (100 + 25π mm²) nach oben abziehen.
//   4. In Skizze 1 die Bedingung „gleich“ löschen → 1 Freiheitsgrad.
// Volumen analytisch: Platte 60×40 mit vier Ecken R5 (2400 − 4·(25 − 25π/4)) minus Bohrung, mal Dicke.
// Nur WASM geht hier nichts: alle Schritte laufen im Desktop-Kern (der WASM-Kern kann Push/Pull an Bohrung und
// Planflächen ebenso – das prüfen pushpull-test und skizze-test in beiden Kernen).
//   npx vite build --outDir /tmp/…/dist-skizze && FORMWERK_DIST=/tmp/…/dist-skizze npx playwright test -c e2e/playwright.config.ts e2e/abnahme-090.spec.ts
import { expect as erwarten, test } from "@playwright/test";
import { appStarten, fw, type Sitzung } from "./app.ts";

const expect = erwarten.configure({ timeout: 30_000 }); // lange Kette, Kernaufrufe – unter Last großzügig warten

test.describe.configure({ mode: "serial", timeout: 240_000 }); // die Schritte bauen aufeinander auf; lang unter Last
let s: Sitzung;
type V3 = [number, number, number];
type Modell = { punkte: { n: number; u: number; v: number }[]; elemente: { n: number; art: string; p: number[]; r?: number }[]; bedingungen: { n: number; art: string; refs: number[] }[]; masse: { n: number; art: string; wert: number }[] };
type Obj = { id: string; art: string; name: string; sichtbar?: boolean; handle?: number | null; modell?: Modell; ebene?: { ursprung: V3; normale: V3 }; bezug?: { art: string } };
type Szene = { objekte: Obj[]; auswahl: { objekte: string[]; teile: { objekt: string; art: string; tag: number }[] }; befehl: string | null; hinweis: string | null; zeiger: { x: number; y: number; p: V3 | null; fang: { art: string; text: string } | null } | null };
const szene = () => fw(s.seite, (f) => f.szene()) as Promise<Szene>;
const ruhig = () => fw(s.seite, (f) => f.untaetig());
const bild = (p: V3) => s.seite.evaluate((p) => window.__fw!.welt2bild(p), p) as Promise<{ x: number; y: number }>;
const id = (t: string) => s.seite.getByTestId(t);
const canvas = () => s.seite.locator(".ansicht2-canvas");
// Zeiger aufs Bild, aber an den Rand: in der Mitte liegen später die Etiketten der Körpermaße
const parken = () => canvas().hover({ position: { x: 15, y: 450 } });
const von = async (art: string) => (await szene()).objekte.filter((o) => o.art === art);
const modellVon = async (oid: string) => (await szene()).objekte.find((o) => o.id === oid)!.modell!;
const info = (h: number) => s.seite.evaluate(async (h) => window.__fw!.kern!.anfrage("info", { handle: h }), h) as Promise<{ volumen: number; min: V3; max: V3 }>;
const nahe = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

const ECKEN = 4 * (25 - (25 * Math.PI) / 4);
const platte = (dicke: number, d: number) => dicke * (2400 - ECKEN - (Math.PI * d * d) / 4);

async function befehl(name: string, bid: string) {
  await parken();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type(name);
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(bid);
}
async function klickBei(p: { x: number; y: number }, taste: "" | "Shift" | "Control" | boolean = "") {
  const t = taste === true ? "Shift" : taste || "";
  if (t) await s.seite.keyboard.down(t); // Strg: ohne Fang (der rohe Punkt in der Zeichenebene)
  await s.seite.mouse.move(p.x + 3, p.y + 3);
  await s.seite.mouse.move(p.x, p.y);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  if (t) await s.seite.keyboard.up(t);
}
async function tippen(...werte: (number | string)[]) {
  for (const [i, w] of werte.entries()) {
    await s.seite.keyboard.type(String(w));
    await s.seite.keyboard.press(i === werte.length - 1 ? "Enter" : "Tab");
  }
}
async function ansicht(name: "Oben" | "Unten" | "Iso") {
  if (name === "Oben") await parken(), await s.seite.keyboard.press("Control+7");
  else if (name === "Iso") await parken(), await s.seite.keyboard.press("Control+0");
  else {
    await id("menue-ansicht").click();
    await id("menue-eintrag-standardansichten").hover();
    await id("menue-eintrag-Unten").click();
  }
  await ruhig();
}
// Unter- und Oberseite der Platte wählen (Flächenmodus): erst unten (von unten gesehen), dann oben – die zweite wandert
async function untenUndObenWaehlen(oben: number) {
  await parken();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("2");
  await ansicht("Unten");
  await klickBei(await bild([48, 32, 0]));
  await ansicht("Oben");
  await klickBei(await bild([48, 32, oben]), true);
  await expect.poll(async () => (await szene()).auswahl.teile.length).toBe(2);
}
const koerper = async () => (await von("koerper"))[0]!;

// Ohne nativen Kern (CI: FORMWERK_OHNE_NATIV=1) bricht diese Abnahme bewusst ab – dort überspringen.
test.skip(process.env.FORMWERK_OHNE_NATIV === "1", "nativer Kern nicht gebaut (FORMWERK_OHNE_NATIV=1)");

test.beforeAll(async () => {
  s = await appStarten();
  await ruhig();
  await s.seite.evaluate(() => window.__fw!.anordnungSetzen("klassisch")); // Szenenbaum mit Augen
  await s.seite.locator('.app2[data-anordnung="klassisch"]').waitFor();
  await ansicht("Oben");
});
test.afterAll(async () => {
  await s?.beenden();
});

let sk1 = "";
test("Desktop-Kern läuft (fwkern)", async () => {
  // unter Last kann der Kernprozess etwas brauchen – bis dahin rechnet der WASM-Kern
  await expect.poll(async () => (await fw(s.seite, (f) => f.kern!.anfrage("status", {}))).kern, { timeout: 60_000 }).toBe("nativ");
});

test("B8.1 Halterplatte: 60×40 fest + Maße, Ecken R5, Bohrung konzentrisch zum Eckbogen Ø 6,4 → voll bestimmt", async () => {
  await befehl("rechteck", "kurven.rechteck");
  await tippen(0, 0);
  await tippen(58, 39);
  await ruhig();
  sk1 = (await von("skizze"))[0]!.id;
  await befehl("bedingung", "skizze.bedingung");
  await s.seite.keyboard.press("f");
  await klickBei(await bild([0.3, 0, 0]));
  await s.seite.keyboard.press("Enter");
  for (const [p, q, w] of [[[29, 0, 0], [29, -8, 0], 60], [[60, 20, 0], [68, 20, 0], 40]] as [V3, V3, number][]) {
    await parken();
    await s.seite.keyboard.press("Shift+M");
    await expect.poll(async () => (await szene()).befehl).toBe("messen.mass");
    await klickBei(await bild(p));
    await klickBei(await bild(q));
    await tippen(w);
    await s.seite.keyboard.press("Enter");
    await expect.poll(async () => (await szene()).befehl).toBe(null);
  }
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
  // b → Ecken R5 im Lauf
  await parken();
  await s.seite.keyboard.press("b");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.ecke");
  await tippen(5);
  for (const p of [[0.3, 0, 0], [59.7, 0, 0], [60, 39.7, 0], [0.3, 40, 0]] as V3[]) await klickBei(await bild(p));
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await ruhig();
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
  // Bohrung: Kreis um (5, 5) r 3, dann konzentrisch (o) zum Eckbogen unten links, dann Ø 6,4 – vorher die Platte
  // bildfüllend (Pos1), sonst liegen Kreis, Eckbogen und ihre Symbole auf wenigen Pixeln
  await parken();
  await s.seite.keyboard.press("Home");
  await ruhig();
  await befehl("kreis", "kurven.kreis");
  await tippen(5, 5);
  await tippen(3);
  await ruhig();
  let m = await modellVon(sk1);
  const loch = m.elemente.find((e) => e.art === "kreis")!;
  await befehl("bedingung", "skizze.bedingung");
  await s.seite.keyboard.press("o");
  await klickBei(await bild([8, 5, 0]));
  await klickBei(await bild([5 - 5 * Math.SQRT1_2, 5 - 5 * Math.SQRT1_2, 0]));
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  m = await modellVon(sk1);
  expect(m.bedingungen.filter((b) => b.art === "konzentrisch" && b.refs.includes(loch.n))).toHaveLength(1);
  await parken();
  await s.seite.keyboard.press("Shift+M");
  await expect.poll(async () => (await szene()).befehl).toBe("messen.mass");
  await klickBei(await bild([5 + 3 * Math.SQRT1_2, 5 + 3 * Math.SQRT1_2, 0])); // neben (8, 5) steht jetzt das Symbol „konzentrisch“
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Zweites Teil");
  await klickBei(await bild([13, 13, 0]));
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Durchmesser");
  await id("feld-Durchmesser").fill("6.4"); // im Feld (vorbelegt mit dem Istwert 6)
  await id("feld-Durchmesser").press("Enter");
  await parken();
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
  await expect(id("skizzen-status")).toContainText("voll bestimmt · 0 Freiheitsgrade"); // Statusleiste
  m = await modellVon(sk1);
  expect(m.masse.find((x) => x.art === "durchmesser")?.wert).toBe(6.4);
});

test("B8.2 Hochziehen 5, Bohrung am Körpermaß Ø 6,4 → 6,6, Dicke 5 → 6", async () => {
  await befehl("hochziehen", "koerper.hochziehen");
  await klickBei(await bild([30, 20, 0]));
  await tippen(5);
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  let k = await koerper();
  let i = await info(k.handle!);
  expect(nahe(i.volumen, platte(5, 6.4), 0.05), `V ${i.volumen}`).toBe(true);
  // Bohrung: Umschalt+M, die Wand hinten in der Bohrung (in Iso sichtbar) anklicken, Enter → Ø 6,4 → 6,6
  await ansicht("Iso");
  const kam = (await fw(s.seite, (f) => f.kamera()))!;
  const h = [kam.ziel[0] - kam.position[0], kam.ziel[1] - kam.position[1]];
  const l = Math.hypot(h[0]!, h[1]!);
  const wand: V3 = [5 + (3.2 * h[0]!) / l, 5 + (3.2 * h[1]!) / l, 4.2];
  await parken();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("Shift+M");
  await expect.poll(async () => (await szene()).befehl).toBe("messen.mass");
  await klickBei(await bild(wand));
  // erst wenn die Wand gewählt ist (der Klick fragt den Kern, ob unter dem Zentrum-Fang eine Zylinderwand liegt)
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Enter: Maß an diesem Teil");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Ø 6,4");
  await tippen(6.6);
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  k = await koerper();
  i = await info(k.handle!);
  expect(nahe(i.volumen, platte(5, 6.6), 0.05), `V ${i.volumen}`).toBe(true);
  // Dicke: Unter- und Oberseite wählen, Umschalt+M → Abstand 5 → 6 (die Oberseite wandert)
  await untenUndObenWaehlen(5);
  await parken();
  await s.seite.keyboard.press("Shift+M");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("5 mm");
  await tippen(6);
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  k = await koerper();
  i = await info(k.handle!);
  expect(nahe(i.volumen, platte(6, 6.6), 0.05), `V ${i.volumen}`).toBe(true);
  expect([i.min[2], i.max[2]].map((z) => Math.round(z * 1000) / 1000)).toEqual([0, 6]);
  expect(await von("mass")).toHaveLength(2); // Ø und Dicke als Körpermaße
});

let sk2 = "";
// Ein Punkt mit geprüftem Zeiger statt blinder Pixel: „frei“ (Strg, ohne Fang) – der Zeiger muss auf 0,3 mm am Ziel
// stehen, sonst wird um die Abweichung nachgeschoben; „fang“ – der Fang muss genau auf dem Ziel liegen (Skizzenpunkt,
// Linienmitte). Erst dann wird geklickt. So fangen keine Hilfslinien zufälliger Merkpunkte den Klick weg.
async function setzen(ziel: V3, art: "frei" | "fang") {
  if (art === "frei") await s.seite.keyboard.down("Control");
  try {
    let px = await bild(ziel);
    await s.seite.mouse.move(px.x + 3, px.y + 3);
    for (let i = 0; ; i++) {
      await s.seite.mouse.move(px.x, px.y);
      // erst wenn die Ansicht diese Mausstelle ausgewertet hat (je Bild einmal), gilt der Zeiger
      const da = (z: Szene["zeiger"]) => !!z?.p && Math.abs(z.x - px.x) < 0.75 && Math.abs(z.y - px.y) < 0.75;
      await expect.poll(async () => da((await szene()).zeiger), { message: `Mausstelle ${JSON.stringify(px)} über ${await s.seite.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : "–"; }, [px.x, px.y])}` }).toBe(true);
      const z = (await szene()).zeiger!;
      const p = z.p!;
      const fehl = Math.hypot(p[0] - ziel[0], p[1] - ziel[1]);
      if (art === "fang" ? !!z.fang && fehl <= 1e-6 : fehl <= 0.3) break;
      if (i >= 4) throw new Error(`Zeiger trifft ${JSON.stringify(ziel)} nicht (${art}): ${JSON.stringify(z)}`);
      // um die Abweichung im Bild nachschieben
      const ist = await bild(p), soll = await bild(ziel);
      px = { x: px.x + (soll.x - ist.x), y: px.y + (soll.y - ist.y) };
    }
    await s.seite.mouse.down();
    await s.seite.mouse.up();
  } finally {
    if (art === "frei") await s.seite.keyboard.up("Control");
  }
}

test("B8.3 Ebene mittig, zweite Skizze mit tangentialem Bogen und Trimmen, rechte Region abgezogen", async () => {
  await untenUndObenWaehlen(6);
  // mit zwei vorgewählten Flächen entsteht die Ebene sofort (der Befehl ist gleich wieder fertig)
  await parken();
  await s.seite.keyboard.press("Space");
  await s.seite.keyboard.type("ebene mittig");
  await s.seite.keyboard.press("Enter");
  await expect.poll(async () => (await von("ebene")).length).toBe(1);
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  const ebene = (await von("ebene")).at(-1)!;
  expect(ebene.ebene!.ursprung[2]).toBeCloseTo(3, 6);
  await parken();
  await s.seite.keyboard.press("Escape");
  await s.seite.keyboard.press("1");
  // Die Platte ist beim Zeichnen ausgeblendet (sonst träfe der Strahl ihre Oberseite statt der Ebene) und kommt vor dem
  // Abziehen zurück; Skizze 1 auch (ihre Region am Boden ginge beim Klicken der Ebene vor).
  const w = (x: number, y: number): V3 => [x, y, 3];
  const k = await koerper();
  await id(`auge-${k.id}`).click();
  await id(`auge-${sk1}`).click();
  await parken();
  await s.seite.keyboard.press("Home");
  await ruhig();
  // Linienzug S(15,15) → A(35,15), a → tangentialer Bogen bis C(45,25), a → Linie nach D(15,25), Enter (offen); die
  // Schlusslinie D → S als eigener Zug mit beiden Enden auf den Skizzenpunkten (Fang geprüft) – so ist der Zug exakt zu.
  await befehl("polylinie", "kurven.polylinie");
  await setzen(w(15, 15), "frei");
  await expect.poll(async () => (await szene()).hinweis ?? "").toContain("Nächster Punkt");
  await setzen(w(35, 15), "frei");
  await parken();
  await s.seite.keyboard.press("a");
  await setzen(w(45, 25), "frei");
  await parken();
  await s.seite.keyboard.press("a");
  await setzen(w(15, 25), "frei");
  await parken();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  const s2 = (await von("skizze")).find((o) => o.id !== sk1)!;
  sk2 = s2.id;
  expect(s2.bezug?.art).toBe("ebene");
  let m = await modellVon(sk2);
  expect(m.elemente.filter((e) => e.art === "bogen")).toHaveLength(1);
  expect(m.bedingungen.some((b) => b.art === "tangential")).toBe(true);
  // nächster Skizzenpunkt zu (x, y) in Welt – Ebene mit Normale −Z: u = x, v = −y
  const ecke = (m0: Modell, x: number, y: number): V3 => {
    const p = m0.punkte.reduce((a, b) => (Math.hypot(b.u - x, -b.v - y) < Math.hypot(a.u - x, -a.v - y) ? b : a));
    return w(p.u, -p.v);
  };
  await befehl("polylinie", "kurven.polylinie");
  await setzen(ecke(m, 15, 25), "fang");
  await setzen(ecke(m, 15, 15), "fang");
  await parken();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  m = await modellVon(sk2);
  expect(m.bedingungen.filter((b) => b.art === "deckungsgleich")).toHaveLength(2); // der Zug ist zu
  // Querlinie von der Mitte von S–A (Fang „Mitte“) senkrecht nach oben bis über D–C hinaus (y = 31; weiter oben liegt im
  // Home-Blick der Skizzen-Chip über der Ansicht)
  const pkt = (m0: Modell, n: number) => m0.punkte.find((q) => q.n === n)!;
  const sa = m.elemente.find((e) => e.art === "linie" && e.p.every((n) => Math.abs(-pkt(m, n).v - 15) < 1))!; // unten, y ≈ 15
  const [pa, pb] = sa.p.map((n) => pkt(m, n));
  const mitteSA = w((pa.u + pb.u) / 2, -(pa.v + pb.v) / 2);
  await befehl("polylinie", "kurven.polylinie");
  await setzen(mitteSA, "fang");
  await setzen(w(mitteSA[0], 31), "frei");
  await parken();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  expect((await von("skizze")).filter((o) => o.id !== sk1)).toHaveLength(1);
  m = await modellVon(sk2);
  const quer = m.elemente.at(-1)!;
  expect(m.bedingungen.some((b) => b.art === "mittelpunkt" && b.refs[1] === sa.n)).toBe(true);
  const vorher = m.elemente.length;
  // Trimmen (x): das Stück der Querlinie über D–C weg
  await parken();
  await s.seite.keyboard.press("x");
  await expect.poll(async () => (await szene()).befehl).toBe("kurven.trimmen");
  const ueber = await bild(w(mitteSA[0], 28.5));
  await s.seite.mouse.move(ueber.x + 3, ueber.y + 3);
  await s.seite.mouse.move(ueber.x, ueber.y);
  await expect.poll(async () => ((await szene()) as unknown as { ansicht?: { trimm?: { stuecke: number } | null } }).ansicht?.trimm?.stuecke ?? 0).toBe(1);
  await s.seite.mouse.down();
  await s.seite.mouse.up();
  await parken();
  await s.seite.keyboard.press("Enter");
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  m = await modellVon(sk2);
  expect(m.elemente.length).toBe(vorher); // ein Stück weg, die Querlinie bleibt (bis D–C)
  // endet genau auf D–C: das obere Ende liegt per punktAufKurve auf der oberen Linie
  const q = m.elemente.find((e) => e.n === quer.n)!;
  const obenN = q.p.reduce((a, b) => (-pkt(m, b).v > -pkt(m, a).v ? b : a));
  const dc = m.elemente.find((e) => e.art === "linie" && e.n !== quer.n && e.p.every((n) => Math.abs(-pkt(m, n).v - 25) < 1))!;
  expect(m.bedingungen.some((b) => b.art === "punktAufKurve" && b.refs[0] === obenN && b.refs[1] === dc.n)).toBe(true);
  // rechte Region wählen (die Platte ist noch ausgeblendet), dann die Platte wieder einblenden und abziehen
  await parken();
  await s.seite.keyboard.press("Escape");
  await klickBei(await bild(w(40, 20))); // im Viertelkreis rechts
  await expect.poll(async () => (await szene()).auswahl.objekte.some((x) => x.startsWith("region:"))).toBe(true);
  const rid = (await szene()).auswahl.objekte.find((x) => x.startsWith("region:"))!;
  const region = ((await szene()) as unknown as { regionen: { id: string; handle: number }[] }).regionen.find((r) => r.id === rid)!;
  const flaeche = ((await s.seite.evaluate(async (h) => window.__fw!.kern!.anfrage("info", { handle: h }), region.handle)) as { flaeche: number }).flaeche;
  // rechts der Querlinie: Rechteck ~10×10 plus Viertelkreis r ~10 = 100 + 25π ≈ 178,5 (Klicks auf 0,3 mm genau)
  expect(Math.abs(flaeche - (100 + 25 * Math.PI)), `Fläche ${flaeche}`).toBeLessThan(15);
  const v0 = (await info(k.handle!)).volumen;
  await id(`auge-${k.id}`).click();
  await id(`auge-${sk1}`).click();
  await expect.poll(async () => (await von("koerper")).find((o) => o.id === k.id)?.sichtbar).toBe(true);
  expect((await szene()).auswahl.objekte).toEqual([rid]); // die Region bleibt gewählt
  await befehl("hochziehen", "koerper.hochziehen");
  await tippen(5);
  await ruhig();
  await expect.poll(async () => (await szene()).befehl).toBe(null);
  // abgezogen von z = 3 bis zur Oberseite (die Region liegt ganz in der Platte)
  const weg = 3 * flaeche;
  const i = await info((await koerper()).handle!);
  expect(nahe(v0, platte(6, 6.6), 0.05), `V vorher ${v0}`).toBe(true);
  const alle = await Promise.all((await von("koerper")).map(async (o) => `${o.name}: ${(await info(o.handle!)).volumen}`));
  expect(nahe(i.volumen, v0 - weg, 0.05), `V ${i.volumen}, soll ${v0 - weg}; Körper ${alle.join(", ")}; Meldung ${await s.seite.locator(".meldung2").allTextContents()}`).toBe(true);
});

test("B8.4 Skizze 1: Bedingung „gleich“ löschen → 1 Freiheitsgrad", async () => {
  await id(`outliner-${sk1}`).dblclick();
  await expect(id("skizzen-chip-status")).toHaveText("voll bestimmt · 0 Freiheitsgrade");
  // die Etiketten der Körpermaße liegen über den Symbolen am Eckbogen: Ansicht → Maße aus
  await id("menue-ansicht").click();
  await id("menue-eintrag-ansicht.masse").click();
  await expect(id("koerper-masse")).toHaveCount(0);
  const g = (await modellVon(sk1)).bedingungen.find((b) => b.art === "gleich")!;
  await id(`bedingung-${g.n}`).first().click();
  await expect.poll(async () => (await szene()).auswahl.teile.map((t) => t.tag)).toEqual([g.n]);
  await parken();
  await s.seite.keyboard.press("Delete");
  await expect(id("skizzen-chip-status")).toHaveText("1 Freiheitsgrad");
  expect((await modellVon(sk1)).bedingungen.some((b) => b.n === g.n)).toBe(false);
});
